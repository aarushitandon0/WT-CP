const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const config = require("../config");
const { pool, withTransaction } = require("../db/pool");
const users = require("../data/users");
const tokens = require("../data/tokens");
const stores = require("../data/stores");
const providers = require("../data/providers");
const { signAccessToken } = require("./tokenService");
const { sha256, randomToken } = require("../utils/crypto");
const { slugify } = require("../utils/slug");
const { unauthorized, conflict, badRequest, notFound } = require("../utils/errors");

// Two tabs (or a double-click) can refresh with the same cookie at once. The
// second request then presents a token that was rotated a moment ago. Within
// this window that is treated as a race, not theft, as long as the session
// itself is still live; outside it, reuse revokes the whole session.
const REUSE_GRACE_MS = 30 * 1000;

// Compared against when the email is unknown, so response time does not reveal it.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 4);

async function uniqueSlug(db, name) {
  const base = slugify(name);
  for (let i = 1; ; i++) {
    const candidate = i === 1 ? base : `${base}-${i}`;
    if (!(await stores.slugTaken(db, candidate))) return candidate;
  }
}

// `device` = { userAgent, ip } of the request, shown in the sessions list.
async function issueSession(db, user, { familyId = crypto.randomUUID(), device = {}, expiresAt } = {}) {
  const refreshToken = randomToken();
  // A new login gets the full lifetime; rotation keeps the session's original
  // expiry, so a session cannot be stretched forever by refreshing.
  const refreshExpiresAt = expiresAt || new Date(Date.now() + config.refreshTtlDays * 86400000);
  const id = await tokens.insert(db, {
    userId: user.id,
    familyId,
    tokenHash: sha256(refreshToken),
    expiresAt: refreshExpiresAt,
    userAgent: device.userAgent?.slice(0, 300) || null,
    ip: device.ip || null,
  });
  return {
    user,
    sessionId: familyId,
    accessToken: signAccessToken(user, familyId),
    refreshToken,
    refreshExpiresAt,
    tokenId: id,
  };
}

async function register({ email, password, role, handle, city, description, storeKind }, device) {
  const passwordHash = await bcrypt.hash(password, config.bcryptRounds);
  return withTransaction(async (db) => {
    let user;
    try {
      user = await users.create(db, { email, passwordHash, role, displayName: handle, city });
    } catch (e) {
      if (e.code === "23505") throw conflict("An account with that email already exists.");
      throw e;
    }
    if (role === "store") {
      try {
        await stores.create(db, {
          ownerId: user.id,
          name: handle,
          slug: await uniqueSlug(db, handle),
          city,
          description,
          kind: storeKind,
        });
      } catch (e) {
        if (e.code === "23505") throw conflict("A store with that name already exists.");
        throw e;
      }
    } else if (role === "provider") {
      await providers.upsert(db, user.id, {
        name: handle,
        city,
        type: "Alterations / Upcycling",
        services: [],
        contact: "",
      });
    }
    return issueSession(db, user, { device });
  });
}

async function login({ email, password }, device) {
  const found = await users.findByEmailWithHash(pool, email);
  const ok = await bcrypt.compare(password, found?.passwordHash || DUMMY_HASH);
  if (!found || !ok) throw unauthorized("Email or password did not match.");
  const { passwordHash, ...user } = found;
  return issueSession(pool, user, { device });
}

// Rotation: each refresh token works once. Presenting a used token means it
// was stolen or replayed, so the whole login family is revoked.
async function refresh(refreshToken, device = {}) {
  if (!refreshToken) throw unauthorized("Missing refresh token.");
  const result = await withTransaction(async (db) => {
    const row = await tokens.findByHashForUpdate(db, sha256(refreshToken));
    if (!row) return { error: "Invalid refresh token." };
    if (row.expires_at <= new Date()) return { error: "Session expired. Please sign in again." };
    if (row.revoked_at) {
      const race =
        row.replaced_by &&
        Date.now() - new Date(row.revoked_at).getTime() < REUSE_GRACE_MS &&
        (await tokens.familyIsLive(db, row.family_id));
      if (!race) {
        await tokens.revokeFamily(db, row.family_id);
        return { error: "Refresh token was already used. Please sign in again." };
      }
    }
    const user = await users.findById(db, row.user_id);
    if (!user) return { error: "Account no longer exists." };
    const session = await issueSession(db, user, {
      familyId: row.family_id,
      expiresAt: row.expires_at,
      device: { userAgent: device.userAgent || row.user_agent, ip: device.ip || row.ip },
    });
    if (!row.revoked_at) await tokens.markRotated(db, row.id, session.tokenId);
    return session;
  });
  // Thrown after COMMIT so a detected reuse still revokes the family.
  if (result.error) throw unauthorized(result.error);
  return result;
}

async function logout(refreshToken) {
  if (!refreshToken) return;
  await withTransaction(async (db) => {
    const row = await tokens.findByHashForUpdate(db, sha256(refreshToken));
    if (row) await tokens.revokeFamily(db, row.family_id);
  });
}

async function me(userId) {
  const user = await users.findById(pool, userId);
  if (!user) throw unauthorized("Account no longer exists.");
  const [store, provider] = await Promise.all([
    user.role === "store" ? stores.findByOwner(pool, user.id) : null,
    user.role === "provider" ? providers.findByUser(pool, user.id) : null,
  ]);
  return { ...user, store, provider };
}

async function sessions(user) {
  const list = await tokens.listSessions(pool, user.id);
  return list.map((s) => ({ ...s, current: s.id === user.sid }));
}

async function revokeSession(user, sessionId) {
  if ((await tokens.familyOwner(pool, sessionId)) !== user.id) throw notFound("Session");
  await tokens.revokeFamily(pool, sessionId);
  return { current: sessionId === user.sid };
}

// Signs out every device, or every device but this one.
async function revokeAll(user, { keepCurrent = false } = {}) {
  await tokens.revokeAllForUser(pool, user.id, keepCurrent ? user.sid : null);
}

// Changing the password ends every other session; this device stays signed in.
async function changePassword(user, { currentPassword, newPassword }) {
  const hash = await users.passwordHash(pool, user.id);
  if (!hash || !(await bcrypt.compare(currentPassword, hash)))
    throw badRequest("Current password is not correct.", [
      { field: "currentPassword", message: "Current password is not correct." },
    ]);
  if (currentPassword === newPassword)
    throw badRequest("Choose a new password that differs from the current one.");
  const next = await bcrypt.hash(newPassword, config.bcryptRounds);
  await withTransaction(async (db) => {
    await users.setPassword(db, user.id, next);
    await tokens.revokeAllForUser(db, user.id, user.sid);
  });
}

module.exports = { register, login, refresh, logout, me, sessions, revokeSession, revokeAll, changePassword };
