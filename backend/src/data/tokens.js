async function insert(db, { userId, familyId, tokenHash, expiresAt, userAgent = null, ip = null }) {
  const { rows } = await db.query(
    `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at, user_agent, ip)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [userId, familyId, tokenHash, expiresAt, userAgent, ip],
  );
  return rows[0].id;
}

// Locks the row so two concurrent refreshes cannot both rotate the same token.
async function findByHashForUpdate(db, tokenHash) {
  const { rows } = await db.query(
    `SELECT id, user_id, family_id, expires_at, revoked_at, replaced_by, user_agent, ip
     FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE`,
    [tokenHash],
  );
  return rows[0] || null;
}

async function markRotated(db, id, replacedBy) {
  await db.query(
    `UPDATE refresh_tokens SET revoked_at = now(), replaced_by = $2 WHERE id = $1`,
    [id, replacedBy],
  );
}

async function revokeFamily(db, familyId) {
  await db.query(
    `UPDATE refresh_tokens SET revoked_at = now()
     WHERE family_id = $1 AND revoked_at IS NULL`,
    [familyId],
  );
}

// Revokes every session of a user, optionally keeping one (the current device).
async function revokeAllForUser(db, userId, exceptFamilyId = null) {
  await db.query(
    `UPDATE refresh_tokens SET revoked_at = now()
     WHERE user_id = $1 AND revoked_at IS NULL
       AND ($2::uuid IS NULL OR family_id <> $2)`,
    [userId, exceptFamilyId],
  );
}

// A session is live while its family still holds an unrevoked, unexpired token.
// Returns the user's current role, so role changes and deleted accounts take
// effect immediately instead of when the access token expires.
async function activeSessionRole(db, familyId, userId) {
  const { rows } = await db.query(
    `SELECT u.role FROM refresh_tokens t JOIN users u ON u.id = t.user_id
     WHERE t.family_id = $1 AND t.user_id = $2
       AND t.revoked_at IS NULL AND t.expires_at > now()
     LIMIT 1`,
    [familyId, userId],
  );
  return rows[0]?.role || null;
}

async function familyIsLive(db, familyId) {
  const { rowCount } = await db.query(
    `SELECT 1 FROM refresh_tokens
     WHERE family_id = $1 AND revoked_at IS NULL AND expires_at > now() LIMIT 1`,
    [familyId],
  );
  return rowCount > 0;
}

// One row per signed-in device, most recently active first.
async function listSessions(db, userId) {
  const { rows } = await db.query(
    `SELECT family_id,
            min(created_at) AS started_at,
            max(created_at) AS last_active_at,
            (array_agg(user_agent ORDER BY created_at DESC))[1] AS user_agent,
            (array_agg(ip ORDER BY created_at DESC))[1] AS ip,
            max(expires_at) AS expires_at
     FROM refresh_tokens
     WHERE user_id = $1
     GROUP BY family_id
     HAVING bool_or(revoked_at IS NULL AND expires_at > now())
     ORDER BY last_active_at DESC`,
    [userId],
  );
  return rows.map((r) => ({
    id: r.family_id,
    startedAt: r.started_at,
    lastActiveAt: r.last_active_at,
    expiresAt: r.expires_at,
    userAgent: r.user_agent,
    ip: r.ip,
  }));
}

async function familyOwner(db, familyId) {
  const { rows } = await db.query(
    `SELECT user_id FROM refresh_tokens WHERE family_id = $1 LIMIT 1`,
    [familyId],
  );
  return rows[0]?.user_id || null;
}

async function deleteExpired(db) {
  await db.query(`DELETE FROM refresh_tokens WHERE expires_at < now() - interval '1 day'`);
}

module.exports = {
  insert,
  findByHashForUpdate,
  markRotated,
  revokeFamily,
  revokeAllForUser,
  activeSessionRole,
  familyIsLive,
  listSessions,
  familyOwner,
  deleteExpired,
};
