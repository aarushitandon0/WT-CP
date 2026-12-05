// Single-use links sent by email (verify an address, reset a password).
// Only a SHA-256 hash of each token is stored.

// Issuing a new link retires any earlier unused link for the same purpose.
async function issue(db, { userId, purpose, tokenHash, expiresAt }) {
  await db.query(
    `UPDATE email_tokens SET used_at = now()
     WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL`,
    [userId, purpose],
  );
  await db.query(
    `INSERT INTO email_tokens (user_id, purpose, token_hash, expires_at) VALUES ($1, $2, $3, $4)`,
    [userId, purpose, tokenHash, expiresAt],
  );
}

async function findForUpdate(db, tokenHash, purpose) {
  const { rows } = await db.query(
    `SELECT id, user_id, expires_at, used_at FROM email_tokens
     WHERE token_hash = $1 AND purpose = $2 FOR UPDATE`,
    [tokenHash, purpose],
  );
  return rows[0] || null;
}

async function markUsed(db, id) {
  await db.query(`UPDATE email_tokens SET used_at = now() WHERE id = $1`, [id]);
}

async function retireAll(db, userId, purpose) {
  await db.query(
    `UPDATE email_tokens SET used_at = now() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL`,
    [userId, purpose],
  );
}

// When the last link for this purpose was sent, to throttle repeat requests.
async function lastIssuedAt(db, userId, purpose) {
  const { rows } = await db.query(
    `SELECT max(created_at) AS at FROM email_tokens WHERE user_id = $1 AND purpose = $2`,
    [userId, purpose],
  );
  return rows[0]?.at || null;
}

// Housekeeping: links expired for a day are of no further use.
async function deleteExpired(db) {
  await db.query(`DELETE FROM email_tokens WHERE expires_at < now() - interval '1 day'`);
}

module.exports = { issue, findForUpdate, markUsed, retireAll, lastIssuedAt, deleteExpired };
