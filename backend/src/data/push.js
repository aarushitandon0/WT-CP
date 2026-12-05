async function upsert(db, userId, { endpoint, keys }) {
  await db.query(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = $1, p256dh = $3, auth = $4`,
    [userId, endpoint, keys.p256dh, keys.auth],
  );
}

async function removeByEndpoint(db, endpoint, userId = null) {
  await db.query(
    `DELETE FROM push_subscriptions
     WHERE endpoint = $1 AND ($2::uuid IS NULL OR user_id = $2)`,
    [endpoint, userId],
  );
}

async function listForUsers(db, userIds) {
  const { rows } = await db.query(
    `SELECT user_id, endpoint, p256dh, auth FROM push_subscriptions
     WHERE user_id = ANY($1::uuid[])`,
    [userIds],
  );
  return rows.map((r) => ({
    userId: r.user_id,
    endpoint: r.endpoint,
    keys: { p256dh: r.p256dh, auth: r.auth },
  }));
}

async function countForUser(db, userId) {
  const { rows } = await db.query(
    `SELECT count(*) FROM push_subscriptions WHERE user_id = $1`,
    [userId],
  );
  return Number(rows[0].count);
}

module.exports = { upsert, removeByEndpoint, listForUsers, countForUser };
