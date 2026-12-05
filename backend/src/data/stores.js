const toStore = (r) =>
  r && {
    id: r.id,

    name: r.name,
    slug: r.slug,
    city: r.city,
    kind: r.kind,
    description: r.description,
    shippingPolicy: r.shipping_policy,
    whatsapp: r.whatsapp,
    offersCustomization: r.offers_customization,
    acceptsDonations: r.accepts_donations,
    instagramHandle: r.instagram_handle,
    instagramConnected: Boolean(r.instagram_token),
    instagramSyncedAt: r.instagram_synced_at,
    verified: r.verified,
    createdAt: r.created_at,
    ...(r.listing_count !== undefined && {
      stats: {
        liveListings: Number(r.listing_count),
        followers: Number(r.follower_count),
        completedSales: Number(r.completed_count),
        minPrice: r.min_price == null ? null : Number(r.min_price),
        maxPrice: r.max_price == null ? null : Number(r.max_price),
        sizes: r.sizes || [],
        rating: r.avg_rating == null ? null : Math.round(Number(r.avg_rating) * 10) / 10,
        reviews: Number(r.review_count),
      },
    }),
  };

const WITH_STATS = `
  SELECT s.*,
    (SELECT count(*) FROM listings l WHERE l.store_id = s.id AND l.status = 'live') AS listing_count,
    (SELECT count(*) FROM follows f WHERE f.kind = 'store' AND f.store_id = s.id) AS follower_count,
    (SELECT count(*) FROM reservations r JOIN listings l ON l.id = r.listing_id
      WHERE l.store_id = s.id AND r.status = 'completed') AS completed_count,
    (SELECT min(price) FROM listings l WHERE l.store_id = s.id AND l.status = 'live') AS min_price,
    (SELECT max(price) FROM listings l WHERE l.store_id = s.id AND l.status = 'live') AS max_price,
    (SELECT array_agg(DISTINCT size) FROM listings l WHERE l.store_id = s.id AND l.status = 'live') AS sizes,
    rv.avg_rating, coalesce(rv.review_count, 0) AS review_count
  FROM stores s
  LEFT JOIN LATERAL (
    SELECT avg(r.rating) AS avg_rating, count(r.rating) AS review_count
    FROM reservations r JOIN listings l ON l.id = r.listing_id
    WHERE l.store_id = s.id AND r.rating IS NOT NULL
  ) rv ON true`;

async function create(db, { ownerId, name, slug, city, description, kind }) {
  const { rows } = await db.query(
    `INSERT INTO stores (owner_id, name, slug, city, description, kind)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [ownerId, name, slug, city, description || "", kind || "thrift"],
  );
  return toStore(rows[0]);
}

async function slugTaken(db, slug) {
  const { rowCount } = await db.query(`SELECT 1 FROM stores WHERE slug = $1`, [slug]);
  return rowCount > 0;
}

async function findByOwner(db, ownerId) {
  const { rows } = await db.query(`${WITH_STATS} WHERE s.owner_id = $1`, [ownerId]);
  return toStore(rows[0]) || null;
}

async function findById(db, id) {
  const { rows } = await db.query(`${WITH_STATS} WHERE s.id = $1`, [id]);
  return toStore(rows[0]) || null;
}

// Accepts a slug, a store name (as the frontend links by name) or an id.
async function findByKey(db, key) {
  const { rows } = await db.query(
    `${WITH_STATS} WHERE s.slug = lower($1) OR lower(s.name) = lower($1) OR s.id::text = $1 LIMIT 1`,
    [key],
  );
  return toStore(rows[0]) || null;
}

async function list(db, { city, verified, q, kind, acceptsDonations, limit, offset }) {
  const { rows } = await db.query(
    `${WITH_STATS}
     WHERE ($1::text IS NULL OR s.city = $1)
       AND ($2::boolean IS NULL OR s.verified = $2)
       AND ($3::text IS NULL OR s.name ILIKE '%' || $3 || '%')
       AND ($6::text IS NULL OR s.kind = $6)
       AND ($7::boolean IS NULL OR s.accepts_donations = $7)
     ORDER BY s.verified DESC, s.name LIMIT $4 OFFSET $5`,
    [city || null, verified ?? null, q || null, limit, offset, kind || null, acceptsDonations ?? null],
  );
  return rows.map(toStore);
}

async function update(db, id, fields) {
  const { rows } = await db.query(
    `UPDATE stores SET
       name = coalesce($2, name),
       city = coalesce($3, city),
       description = coalesce($4, description),
       instagram_handle = coalesce($5, instagram_handle),
       kind = coalesce($6, kind),
       shipping_policy = coalesce($7, shipping_policy),
       whatsapp = coalesce($8, whatsapp),
       offers_customization = coalesce($9, offers_customization),
       accepts_donations = coalesce($10, accepts_donations)
     WHERE id = $1 RETURNING id`,
    [
      id,
      fields.name ?? null,
      fields.city ?? null,
      fields.description ?? null,
      fields.instagramHandle ?? null,
      fields.kind ?? null,
      fields.shippingPolicy ?? null,
      fields.whatsapp ?? null,
      fields.offersCustomization ?? null,
      fields.acceptsDonations ?? null,
    ],
  );
  return rows[0] ? findById(db, id) : null;
}

async function setVerified(db, id, verified) {
  const { rowCount } = await db.query(`UPDATE stores SET verified = $2 WHERE id = $1`, [id, verified]);
  return rowCount ? findById(db, id) : null;
}

// Verified-purchase reviews: ratings left on completed reservations.
async function reviews(db, storeId, { limit, offset }) {
  const { rows } = await db.query(
    `SELECT r.id, r.rating, r.review, r.reviewed_at, u.display_name, l.title
     FROM reservations r
     JOIN listings l ON l.id = r.listing_id
     JOIN users u ON u.id = r.buyer_id
     WHERE l.store_id = $1 AND r.rating IS NOT NULL
     ORDER BY r.reviewed_at DESC LIMIT $2 OFFSET $3`,
    [storeId, limit, offset],
  );
  return rows.map((r) => ({
    id: r.id,
    rating: r.rating,
    review: r.review,
    reviewedAt: r.reviewed_at,
    buyer: r.display_name,
    piece: r.title,
  }));
}

async function setInstagram(db, id, { handle, token }) {
  await db.query(
    `UPDATE stores SET instagram_handle = $2, instagram_token = $3 WHERE id = $1`,
    [id, handle, token],
  );
}

async function getInstagramToken(db, id) {
  const { rows } = await db.query(`SELECT instagram_token FROM stores WHERE id = $1`, [id]);
  return rows[0]?.instagram_token || null;
}

async function markSynced(db, id) {
  await db.query(`UPDATE stores SET instagram_synced_at = now() WHERE id = $1`, [id]);
}

module.exports = {
  create, slugTaken, findByOwner, findById, findByKey, list, update,
  setVerified, reviews, setInstagram, getInstagramToken, markSynced,
};
