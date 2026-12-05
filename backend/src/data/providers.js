const toProvider = (r) =>
  r && {
    id: r.id,
    userId: r.user_id,
    name: r.name,
    city: r.city,
    type: r.service_type,
    services: r.services,
    contact: r.contact,
    updatedAt: r.updated_at,
  };

async function upsert(db, userId, { name, city, type, services, contact }) {
  const { rows } = await db.query(
    `INSERT INTO service_providers (user_id, name, city, service_type, services, contact)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (user_id) DO UPDATE SET name = $2, city = $3, service_type = $4,
       services = $5, contact = $6, updated_at = now()
     RETURNING *`,
    [userId, name, city, type, services, contact || ""],
  );
  return toProvider(rows[0]);
}

async function findByUser(db, userId) {
  const { rows } = await db.query(
    `SELECT * FROM service_providers WHERE user_id = $1`,
    [userId],
  );
  return toProvider(rows[0]) || null;
}

async function findById(db, id) {
  const { rows } = await db.query(`SELECT * FROM service_providers WHERE id = $1`, [id]);
  return toProvider(rows[0]) || null;
}

// "Alterations" also matches studios offering "Alterations / Upcycling".
async function list(db, { city, type, limit, offset }) {
  const { rows } = await db.query(
    `SELECT * FROM service_providers
     WHERE ($1::text IS NULL OR city = $1)
       AND ($2::text IS NULL OR service_type = $2 OR service_type = 'Alterations / Upcycling')
     ORDER BY name LIMIT $3 OFFSET $4`,
    [city || null, type || null, limit, offset],
  );
  return rows.map(toProvider);
}

module.exports = { upsert, findByUser, findById, list };
