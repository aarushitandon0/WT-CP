const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const config = require("../config");
const { pool, withTransaction } = require("../db/pool");
const users = require("../data/users");
const tokens = require("../data/tokens");
const stores = require("../data/stores");
const providers = require("../data/providers");
const emailTokens = require("../data/emailTokens");
const { sendEmail, escapeHtml } = require("./notificationService");
const { signAccessToken } = require("./tokenService");
const { sha256, randomToken } = require("../utils/crypto");
const { slugify } = require("../utils/slug");
const { AppError, unauthorized, conflict, badRequest, notFound } = require("../utils/errors");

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
  const result = await withTransaction(async (db) => {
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
    const session = await issueSession(db, user, { device });
    session.verifyToken = await issueEmailToken(db, user.id, VERIFY);
    return session;
  });
  const { verifyToken, ...session } = result;
  sendVerificationEmail(session.user, verifyToken);
  return session;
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

// ── Email verification and password reset ──
// Links carry a random token in the URL fragment (#/verify-email?token=...),
// so it never reaches a server log or a Referer header. The database keeps
// only its hash; each link works once and expires.

const VERIFY = "verify_email";
const RESET = "reset_password";
// A new link for the same purpose is not sent more than once a minute.
const RESEND_AFTER_MS = 60 * 1000;
const INVALID_LINK = "This link is invalid or has expired. Request a new one.";

async function issueEmailToken(db, userId, purpose) {
  const token = randomToken(32);
  const ttl =
    purpose === VERIFY
      ? config.emailTokens.verifyHours * 3600000
      : config.emailTokens.resetMinutes * 60000;
  await emailTokens.issue(db, {
    userId,
    purpose,
    tokenHash: sha256(token),
    expiresAt: new Date(Date.now() + ttl),
  });
  return token;
}

// Email never blocks or fails the request that triggered it.
function mailInBackground(message) {
  sendEmail(message).catch((error) => {
    if (!config.isTest) console.error("[mail] failed:", error.message);
  });
}

function sendVerificationEmail(user, token) {
  const link = `${config.appUrl}/#/verify-email?token=${token}`;
  const hours = config.emailTokens.verifyHours;
  mailInBackground({
    to: user.email,
    subject: "Confirm your email address for Thryft",
    text: `Hello ${user.handle},\n\nConfirm that this is your email address by opening the link below. It works once and expires in ${hours} hours.\n\n${link}\n\nIf you did not create a Thryft account, you can ignore this message.`,
    html: `<p>Hello ${escapeHtml(user.handle)},</p><p>Confirm that this is your email address. The link works once and expires in ${hours} hours.</p><p><a href="${link}">Confirm my email address</a></p><p style="color:#777">If you did not create a Thryft account, you can ignore this message.</p>`,
  });
}

function sendResetEmail(user, token) {
  const link = `${config.appUrl}/#/reset-password?token=${token}`;
  const minutes = config.emailTokens.resetMinutes;
  mailInBackground({
    to: user.email,
    subject: "Reset your Thryft password",
    text: `Hello ${user.handle},\n\nA password reset was requested for this account. Open the link below to choose a new password. It works once and expires in ${minutes} minutes.\n\n${link}\n\nIf you did not ask for this, ignore this message; your password stays the same.`,
    html: `<p>Hello ${escapeHtml(user.handle)},</p><p>A password reset was requested for this account. The link works once and expires in ${minutes} minutes.</p><p><a href="${link}">Choose a new password</a></p><p style="color:#777">If you did not ask for this, ignore this message; your password stays the same.</p>`,
  });
}

const recentlySent = (at) => at && Date.now() - new Date(at).getTime() < RESEND_AFTER_MS;

async function verifyEmail(token) {
  const outcome = await withTransaction(async (db) => {
    const row = await emailTokens.findForUpdate(db, sha256(token), VERIFY);
    if (!row) return null;
    const user = await users.findById(db, row.user_id);
    if (!user) return null;
    // Opening the same link twice is fine once the address is verified.
    if (row.used_at) return user.emailVerified ? user : null;
    if (row.expires_at <= new Date()) return null;
    await emailTokens.markUsed(db, row.id);
    await users.markEmailVerified(db, user.id);
    return user;
  });
  if (!outcome) throw badRequest(INVALID_LINK);
  return { email: outcome.email, emailVerified: true };
}

async function resendVerification(user) {
  const current = await users.findById(pool, user.id);
  if (!current) throw unauthorized("Account no longer exists.");
  if (current.emailVerified) throw conflict("This email address is already verified.");
  if (recentlySent(await emailTokens.lastIssuedAt(pool, user.id, VERIFY)))
    throw new AppError(429, "too_soon", "A link was sent less than a minute ago. Check your inbox.");
  const token = await issueEmailToken(pool, user.id, VERIFY);
  sendVerificationEmail(current, token);
}

// Always answers the same way, so it cannot be used to learn who has an account.
async function forgotPassword(email) {
  const user = await users.findByEmail(pool, email);
  if (!user || recentlySent(await emailTokens.lastIssuedAt(pool, user.id, RESET))) return;
  const token = await issueEmailToken(pool, user.id, RESET);
  sendResetEmail(user, token);
}

// A reset ends every session: whoever knew the old password is signed out.
// The link also proves the person controls the address, so it counts as verified.
async function resetPassword({ token, newPassword }) {
  const next = await bcrypt.hash(newPassword, config.bcryptRounds);
  const done = await withTransaction(async (db) => {
    const row = await emailTokens.findForUpdate(db, sha256(token), RESET);
    if (!row || row.used_at || row.expires_at <= new Date()) return false;
    await emailTokens.markUsed(db, row.id);
    await emailTokens.retireAll(db, row.user_id, RESET);
    await users.setPassword(db, row.user_id, next);
    await users.markEmailVerified(db, row.user_id);
    await tokens.revokeAllForUser(db, row.user_id, null);
    return true;
  });
  if (!done) throw badRequest(INVALID_LINK);
}

module.exports = {
  register, login, refresh, logout, me, sessions, revokeSession, revokeAll, changePassword,
  verifyEmail, resendVerification, forgotPassword, resetPassword,
};
