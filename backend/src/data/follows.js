const { toListing } = require("./listings");

// ── kind = 'store': follow a store's drops ──
async function addStore(db, userId, storeId) {
  await db.query(
    `INSERT INTO follows (user_id, kind, store_id) VALUES ($1, 'store', $2)
     ON CONFLICT (user_id, store_id) WHERE kind = 'store' DO NOTHING`,
    [userId, storeId],
  );
}

async function removeStore(db, userId, storeId) {
  await db.query(
    `DELETE FROM follows WHERE user_id = $1 AND kind = 'store' AND store_id = $2`,
    [userId, storeId],
  );
}

async function listForUser(db, userId) {
  const { rows } = await db.query(
    `SELECT s.id, s.name, s.slug, s.city, s.verified, f.created_at AS followed_at
     FROM follows f JOIN stores s ON s.id = f.store_id
     WHERE f.user_id = $1 AND f.kind = 'store' ORDER BY f.created_at DESC`,
    [userId],
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    slug: r.slug,
    city: r.city,
    verified: r.verified,
    followedAt: r.followed_at,
  }));
}

async function followersOf(db, storeId) {
  const { rows } = await db.query(
    `SELECT u.id, u.email, u.display_name FROM follows f JOIN users u ON u.id = f.user_id
     WHERE f.kind = 'store' AND f.store_id = $1`,
    [storeId],
  );
  return rows.map((r) => ({ id: r.id, email: r.email, name: r.display_name }));
}

// ── kind = 'listing': wishlist ──
async function saveListing(db, userId, listingId) {
  await db.query(
    `INSERT INTO follows (user_id, kind, listing_id) VALUES ($1, 'listing', $2)
     ON CONFLICT (user_id, listing_id) WHERE kind = 'listing' DO NOTHING`,
    [userId, listingId],
  );
}

async function unsaveListing(db, userId, listingId) {
  await db.query(
    `DELETE FROM follows WHERE user_id = $1 AND kind = 'listing' AND listing_id = $2`,
    [userId, listingId],
  );
}

async function savedListings(db, userId) {
  const { rows } = await db.query(
    `SELECT l.*, s.name AS store_name, s.slug AS store_slug, s.verified AS store_verified
     FROM follows f
     JOIN listings l ON l.id = f.listing_id
     JOIN stores s ON s.id = l.store_id
     WHERE f.user_id = $1 AND f.kind = 'listing' AND l.status <> 'draft'
     ORDER BY f.created_at DESC`,
    [userId],
  );
  return rows.map(toListing);
}

// ── kind = 'search': saved-search alerts ──
const toAlert = (r) => ({ id: r.id, criteria: r.criteria, createdAt: r.created_at });

async function addAlert(db, userId, criteria) {
  const { rows } = await db.query(
    `INSERT INTO follows (user_id, kind, criteria) VALUES ($1, 'search', $2)
     RETURNING id, criteria, created_at`,
    [userId, criteria],
  );
  return toAlert(rows[0]);
}

async function removeAlert(db, userId, id) {
  const { rowCount } = await db.query(
    `DELETE FROM follows WHERE id = $1 AND user_id = $2 AND kind = 'search'`,
    [id, userId],
  );
  return rowCount > 0;
}

async function alertsForUser(db, userId) {
  const { rows } = await db.query(
    `SELECT id, criteria, created_at FROM follows
     WHERE user_id = $1 AND kind = 'search' ORDER BY created_at DESC`,
    [userId],
  );
  return rows.map(toAlert);
}

async function countAlerts(db, userId) {
  const { rows } = await db.query(
    `SELECT count(*) FROM follows WHERE user_id = $1 AND kind = 'search'`,
    [userId],
  );
  return Number(rows[0].count);
}

// Which saved searches match these newly live listings? Criteria keys are
// all optional; "tsq" is a sanitised prefix query built when the alert was saved.
async function alertMatches(db, listingIds) {
  if (!listingIds.length) return [];
  const { rows } = await db.query(
    `SELECT f.id AS alert_id, u.id AS user_id, u.email, l.id AS listing_id, l.title, l.price,
            l.size, l.city, s.name AS store_name
     FROM follows f
     JOIN users u ON u.id = f.user_id
     JOIN listings l ON l.id = ANY($1::uuid[]) AND l.status = 'live'
     JOIN stores s ON s.id = l.store_id
     WHERE f.kind = 'search'
       AND s.owner_id <> f.user_id
       AND (f.criteria->>'city' IS NULL OR f.criteria->>'city' = l.city)
       AND (f.criteria->>'size' IS NULL OR f.criteria->>'size' = l.size)
       AND (f.criteria->>'category' IS NULL OR lower(f.criteria->>'category') = lower(l.category))
       AND (f.criteria->>'condition' IS NULL OR f.criteria->>'condition' = l.condition)
       AND (f.criteria->>'maxPrice' IS NULL OR l.price <= (f.criteria->>'maxPrice')::int)
       AND (f.criteria->>'minPrice' IS NULL OR l.price >= (f.criteria->>'minPrice')::int)
       AND (f.criteria->>'tsq' IS NULL OR l.search @@ to_tsquery('english', f.criteria->>'tsq'))`,
    [listingIds],
  );
  return rows.map((r) => ({
    alertId: r.alert_id,
    userId: r.user_id,
    email: r.email,
    listing: { id: r.listing_id, title: r.title, price: r.price, size: r.size, city: r.city, store: r.store_name },
  }));
}

module.exports = {
  addStore, removeStore, listForUser, followersOf,
  saveListing, unsaveListing, savedListings,
  addAlert, removeAlert, alertsForUser, countAlerts, alertMatches,
};
