const { pool } = require("../db/pool");
const stores = require("../data/stores");
const follows = require("../data/follows");
const listings = require("../data/listings");
const reservations = require("../data/reservations");
const impact = require("./impactService");
const { notFound, forbidden, conflict } = require("../utils/errors");

const list = (filters) => stores.list(pool, filters);

async function get(key) {
  const store = await stores.findByKey(pool, key);
  if (!store) throw notFound("Store");
  return store;
}

async function mine(user) {
  const store = await stores.findByOwner(pool, user.id);
  if (!store) throw forbidden("This account does not have a store.");
  return store;
}

async function update(user, fields) {
  const store = await mine(user);
  if (fields.instagramHandle) fields.instagramHandle = fields.instagramHandle.replace(/^@/, "");
  try {
    return await stores.update(pool, store.id, fields);
  } catch (e) {
    if (e.code === "23505") throw conflict("A store with that name already exists.");
    throw e;
  }
}

// Numbers sellers never get from Instagram.
async function insights(user) {
  const store = await mine(user);
  const { rows } = await pool.query(
    `SELECT
       count(*) FILTER (WHERE status <> 'draft') AS catalogue,
       count(*) FILTER (WHERE status = 'draft') AS drafts,
       count(*) FILTER (WHERE status = 'sold') AS sold,
       coalesce(sum(view_count), 0) AS views
     FROM listings WHERE store_id = $1`,
    [store.id],
  );
  const { rows: top } = await pool.query(
    `SELECT id, title, view_count FROM listings
     WHERE store_id = $1 AND status <> 'draft' ORDER BY view_count DESC LIMIT 5`,
    [store.id],
  );
  const { rows: holds } = await pool.query(
    `SELECT r.status, count(*) FROM reservations r JOIN listings l ON l.id = r.listing_id
     WHERE l.store_id = $1 GROUP BY r.status`,
    [store.id],
  );
  const byStatus = Object.fromEntries(holds.map((h) => [h.status, Number(h.count)]));
  const { rows: saves } = await pool.query(
    `SELECT count(*) FROM follows f JOIN listings l ON l.id = f.listing_id
     WHERE f.kind = 'listing' AND l.store_id = $1`,
    [store.id],
  );
  // Demand signal: sizes buyers save from this store plus sizes they set
  // alerts for in this store's city.
  const { rows: wanted } = await pool.query(
    `SELECT size, count(*) AS demand FROM (
       SELECT l.size FROM follows f JOIN listings l ON l.id = f.listing_id
       WHERE f.kind = 'listing' AND l.store_id = $1
       UNION ALL
       SELECT f.criteria->>'size' FROM follows f
       WHERE f.kind = 'search' AND f.criteria ? 'size'
         AND (f.criteria->>'city' IS NULL OR f.criteria->>'city' = $2)
     ) d WHERE size IS NOT NULL GROUP BY size ORDER BY demand DESC, size LIMIT 6`,
    [store.id, store.city],
  );
  const { rows: wantedCategories } = await pool.query(
    `SELECT category, count(*) AS demand FROM (
       SELECT l.category FROM follows f JOIN listings l ON l.id = f.listing_id
       WHERE f.kind = 'listing' AND l.store_id = $1
       UNION ALL
       SELECT f.criteria->>'category' FROM follows f
       WHERE f.kind = 'search' AND f.criteria ? 'category'
         AND (f.criteria->>'city' IS NULL OR f.criteria->>'city' = $2)
     ) d WHERE category IS NOT NULL GROUP BY category ORDER BY demand DESC LIMIT 6`,
    [store.id, store.city],
  );
  const { rows: growth } = await pool.query(
    `SELECT to_char(w, 'YYYY-MM-DD') AS week,
            (SELECT count(*) FROM follows f
             WHERE f.kind = 'store' AND f.store_id = $1 AND f.created_at < w + interval '7 days') AS followers
     FROM generate_series(date_trunc('week', now()) - interval '7 weeks', date_trunc('week', now()), interval '1 week') AS w`,
    [store.id],
  );
  return {
    catalogueSize: Number(rows[0].catalogue),
    drafts: Number(rows[0].drafts),
    sold: Number(rows[0].sold),
    views: Number(rows[0].views),
    subscribers: store.stats.followers,
    reservations: {
      active: byStatus.active || 0,
      completed: byStatus.completed || 0,
      expired: byStatus.expired || 0,
      cancelled: byStatus.cancelled || 0,
    },
    saves: Number(saves[0].count),
    mostViewed: top.map((t) => ({ id: t.id, title: t.title, views: t.view_count })),
    mostWantedSizes: wanted.map((w) => ({ size: w.size, demand: Number(w.demand) })),
    mostWantedCategories: wantedCategories.map((w) => ({ category: w.category, demand: Number(w.demand) })),
    followerGrowth: growth.map((g) => ({ week: g.week, followers: Number(g.followers) })),
    rating: store.stats.rating,
    reviews: store.stats.reviews,
    impact: await impact.forStore(store.id),
  };
}

async function follow(user, key) {
  const store = await get(key);
  await follows.addStore(pool, user.id, store.id);
  return store;
}

async function unfollow(user, key) {
  const store = await get(key);
  await follows.removeStore(pool, user.id, store.id);
  return store;
}

const following = (user) => follows.listForUser(pool, user.id);

async function storeReservations(user) {
  const store = await mine(user);
  await reservations.expireStale(pool);
  return reservations.listForStore(pool, store.id);
}

async function publicListings(key, page) {
  const store = await get(key);
  return listings.search(pool, { storeId: store.id, ...page });
}

async function reviews(key, page) {
  const store = await get(key);
  return stores.reviews(pool, store.id, page);
}

module.exports = {
  reviews,
  list, get, mine, update, insights, follow, unfollow, following, storeReservations, publicListings,
};
