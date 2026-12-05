const COLUMNS = "id, email, role, display_name, city, created_at";

const toUser = (r) =>
  r && { id: r.id, email: r.email, role: r.role, handle: r.display_name, city: r.city, createdAt: r.created_at };

async function create(db, { email, passwordHash, role, displayName, city }) {
  const { rows } = await db.query(
    `INSERT INTO users (email, password_hash, role, display_name, city)
     VALUES ($1, $2, $3, $4, $5) RETURNING ${COLUMNS}`,
    [email, passwordHash, role, displayName, city || null],
  );
  return toUser(rows[0]);
}

async function findByEmailWithHash(db, email) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS}, password_hash FROM users WHERE email = $1`,
    [email],
  );
  return rows[0] ? { ...toUser(rows[0]), passwordHash: rows[0].password_hash } : null;
}

async function findById(db, id) {
  const { rows } = await db.query(`SELECT ${COLUMNS} FROM users WHERE id = $1`, [id]);
  return toUser(rows[0]) || null;
}

async function list(db, { role, limit, offset }) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS} FROM users
     WHERE ($1::text IS NULL OR role = $1)
     ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
    [role || null, limit, offset],
  );
  return rows.map(toUser);
}

async function setRole(db, id, role) {
  const { rows } = await db.query(
    `UPDATE users SET role = $2 WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, role],
  );
  return toUser(rows[0]) || null;
}

async function passwordHash(db, id) {
  const { rows } = await db.query(`SELECT password_hash FROM users WHERE id = $1`, [id]);
  return rows[0]?.password_hash || null;
}

async function setPassword(db, id, hash) {
  await db.query(`UPDATE users SET password_hash = $2 WHERE id = $1`, [id, hash]);
}

module.exports = { create, findByEmailWithHash, findById, list, setRole, passwordHash, setPassword };
