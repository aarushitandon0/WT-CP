// The pickup address and donor contact are visible only to the donor and the
// receiving store; routes enforce that before these rows are returned.
const toDonation = (r) =>
  r && {
    id: r.id,
    status: r.status,
    items: r.items,
    itemCount: r.item_count,
    method: r.method,
    pickupAddress: r.pickup_address,
    // "YYYY-MM-DD" text: a JS Date would shift the day by the server's time zone.
    preferredDate: r.preferred_date_text,
    storeNote: r.store_note,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    receivedAt: r.received_at,
    store: {
      id: r.store_id,
      name: r.store_name,
      slug: r.store_slug,
      city: r.store_city,
      whatsapp: r.store_whatsapp,
      ownerId: r.store_owner_id,
    },
    donor: { id: r.donor_id, name: r.donor_name, email: r.donor_email },
  };

const SELECT = `
  SELECT d.*, to_char(d.preferred_date, 'YYYY-MM-DD') AS preferred_date_text,
    s.name AS store_name, s.slug AS store_slug, s.city AS store_city,
    s.whatsapp AS store_whatsapp, s.owner_id AS store_owner_id,
    u.display_name AS donor_name, u.email AS donor_email
  FROM donations d
  JOIN stores s ON s.id = d.store_id
  JOIN users u ON u.id = d.donor_id`;

async function create(db, { donorId, storeId, items, itemCount, method, pickupAddress, preferredDate }) {
  const { rows } = await db.query(
    `INSERT INTO donations (donor_id, store_id, items, item_count, method, pickup_address, preferred_date)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [donorId, storeId, items, itemCount, method, pickupAddress || null, preferredDate || null],
  );
  return findById(db, rows[0].id);
}

async function findById(db, id, { forUpdate = false } = {}) {
  const { rows } = await db.query(
    `${SELECT} WHERE d.id = $1${forUpdate ? " FOR UPDATE OF d" : ""}`,
    [id],
  );
  return toDonation(rows[0]) || null;
}

async function listForDonor(db, donorId) {
  const { rows } = await db.query(`${SELECT} WHERE d.donor_id = $1 ORDER BY d.created_at DESC`, [donorId]);
  return rows.map(toDonation);
}

async function listForStore(db, storeId, status) {
  const { rows } = await db.query(
    `${SELECT} WHERE d.store_id = $1 AND ($2::text IS NULL OR d.status = $2)
     ORDER BY d.created_at DESC`,
    [storeId, status || null],
  );
  return rows.map(toDonation);
}

async function setStatus(db, id, status, note) {
  await db.query(
    `UPDATE donations SET status = $2,
       store_note = coalesce($3, store_note),
       received_at = CASE WHEN $2 = 'received' THEN now() ELSE NULL END,
       updated_at = now()
     WHERE id = $1`,
    [id, status, note ?? null],
  );
  return findById(db, id);
}

// Pieces received as donations, for the impact tracker.
async function receivedCount(db, storeId = null) {
  const { rows } = await db.query(
    `SELECT coalesce(sum(item_count), 0) AS items FROM donations
     WHERE status = 'received' AND ($1::uuid IS NULL OR store_id = $1)`,
    [storeId],
  );
  return Number(rows[0].items);
}

module.exports = { create, findById, listForDonor, listForStore, setStatus, receivedCount };
