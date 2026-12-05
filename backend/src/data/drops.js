const toDrop = (r) =>
  r && {
    id: r.id,
    storeId: r.store_id,
    store: r.store_name,
    storeSlug: r.store_slug,
    city: r.city,
    name: r.name,
    description: r.description,
    scheduledAt: r.scheduled_at,
    publishedAt: r.published_at,
    notifiedAt: r.notified_at,
    items: r.items || [],
    createdAt: r.created_at,
  };

const SELECT = `
  SELECT d.*, s.name AS store_name, s.slug AS store_slug, s.city,
    coalesce((SELECT array_agg(di.listing_id ORDER BY di.position)
              FROM drop_items di WHERE di.drop_id = d.id), '{}') AS items
  FROM drops d JOIN stores s ON s.id = d.store_id`;

async function create(db, { storeId, name, description, scheduledAt }) {
  const { rows } = await db.query(
    `INSERT INTO drops (store_id, name, description, scheduled_at)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [storeId, name, description || "", scheduledAt],
  );
  return rows[0].id;
}

async function addItems(db, dropId, listingIds) {
  await db.query(
    `INSERT INTO drop_items (drop_id, listing_id, position)
     SELECT $1, id, ord FROM unnest($2::uuid[]) WITH ORDINALITY AS t(id, ord)`,
    [dropId, listingIds],
  );
}

async function findById(db, id) {
  const { rows } = await db.query(`${SELECT} WHERE d.id = $1`, [id]);
  return toDrop(rows[0]) || null;
}

async function list(db, { city, storeId, followerId, upcoming, limit, offset }) {
  const { rows } = await db.query(
    `${SELECT}
     WHERE ($1::text IS NULL OR s.city = $1)
       AND ($2::uuid IS NULL OR d.store_id = $2)
       AND ($3::uuid IS NULL OR EXISTS (
             SELECT 1 FROM follows f WHERE f.store_id = d.store_id AND f.user_id = $3))
       -- "upcoming" also keeps drops released in the last 3 days, shown as live.
       AND (NOT $4::boolean OR d.scheduled_at > now() - interval '3 days')
     ORDER BY d.scheduled_at ${upcoming ? "ASC" : "DESC"}
     LIMIT $5 OFFSET $6`,
    [city || null, storeId || null, followerId || null, Boolean(upcoming), limit, offset],
  );
  return rows.map(toDrop);
}

// Claims due drops. SKIP LOCKED lets several API instances run the scheduler safely.
async function lockDue(db, limit = 20) {
  const { rows } = await db.query(
    `SELECT id FROM drops
     WHERE published_at IS NULL AND scheduled_at <= now()
     ORDER BY scheduled_at LIMIT $1 FOR UPDATE SKIP LOCKED`,
    [limit],
  );
  return rows.map((r) => r.id);
}

// Pieces held back for the drop go live together.
async function publishItems(db, dropId) {
  await db.query(
    `UPDATE listings SET status = 'live', updated_at = now()
     WHERE status = 'scheduled'
       AND id IN (SELECT listing_id FROM drop_items WHERE drop_id = $1)`,
    [dropId],
  );
}

// Revert held-back pieces to drafts when a drop is cancelled.
async function unscheduleItems(db, dropId) {
  await db.query(
    `UPDATE listings SET status = 'draft', updated_at = now()
     WHERE status = 'scheduled'
       AND id IN (SELECT listing_id FROM drop_items WHERE drop_id = $1)`,
    [dropId],
  );
}

// Atomically claims published drops that still need notifying, so each drop
// is announced once even with several API instances.
async function claimNotifications(db, limit = 20) {
  const { rows } = await db.query(
    `UPDATE drops SET notified_at = now()
     WHERE id IN (SELECT id FROM drops
                  WHERE published_at IS NOT NULL AND notified_at IS NULL
                  ORDER BY published_at LIMIT $1 FOR UPDATE SKIP LOCKED)
     RETURNING id`,
    [limit],
  );
  return rows.map((r) => r.id);
}

async function markPublished(db, id) {
  await db.query(`UPDATE drops SET published_at = now() WHERE id = $1`, [id]);
}

async function remove(db, id) {
  await db.query(`DELETE FROM drops WHERE id = $1`, [id]);
}

// Listings that already sit in another drop that has not been published yet.
async function pendingListingIds(db, listingIds) {
  const { rows } = await db.query(
    `SELECT DISTINCT di.listing_id FROM drop_items di JOIN drops d ON d.id = di.drop_id
     WHERE d.published_at IS NULL AND di.listing_id = ANY($1::uuid[])`,
    [listingIds],
  );
  return rows.map((r) => r.listing_id);
}

module.exports = {
  create, addItems, findById, list, lockDue, publishItems, unscheduleItems, claimNotifications, markPublished, remove, pendingListingIds,
};
