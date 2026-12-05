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

// ── Instagram connection (the token is AES-256-GCM ciphertext) ──

const IG_STATUS = `instagram_handle, instagram_token IS NOT NULL AS connected,
  instagram_token_expires_at, instagram_token_refreshed_at, instagram_synced_at,
  instagram_auto_sync, instagram_error`;

async function instagramStatus(db, id) {
  const { rows } = await db.query(`SELECT ${IG_STATUS} FROM stores WHERE id = $1`, [id]);
  const r = rows[0];
  return (
    r && {
      handle: r.instagram_handle,
      connected: r.connected,
      tokenExpiresAt: r.instagram_token_expires_at,
      tokenRefreshedAt: r.instagram_token_refreshed_at,
      syncedAt: r.instagram_synced_at,
      autoSync: r.instagram_auto_sync,
      error: r.instagram_error,
    }
  );
}

async function setInstagramConnection(db, id, { handle, token, accountIds, expiresAt }) {
  await db.query(
    `UPDATE stores SET instagram_handle = $2, instagram_token = $3, instagram_account_ids = $4,
       instagram_token_expires_at = $5, instagram_token_refreshed_at = now(), instagram_error = NULL,
       instagram_oauth_state = NULL, instagram_oauth_expires_at = NULL
     WHERE id = $1`,
    [id, handle, token, [...new Set(accountIds.filter(Boolean).map(String))], expiresAt || null],
  );
}

// Forgets the token; the public handle stays on the storefront.
async function clearInstagram(db, id) {
  await db.query(
    `UPDATE stores SET instagram_token = NULL, instagram_account_ids = '{}',
       instagram_token_expires_at = NULL, instagram_token_refreshed_at = NULL,
       instagram_auto_sync = false, instagram_error = NULL,
       instagram_oauth_state = NULL, instagram_oauth_expires_at = NULL
     WHERE id = $1`,
    [id],
  );
}

async function getInstagramToken(db, id) {
  const { rows } = await db.query(`SELECT instagram_token FROM stores WHERE id = $1`, [id]);
  return rows[0]?.instagram_token || null;
}

async function setInstagramToken(db, id, { token, expiresAt }) {
  await db.query(
    `UPDATE stores SET instagram_token = $2, instagram_token_expires_at = $3,
       instagram_token_refreshed_at = now(), instagram_error = NULL
     WHERE id = $1`,
    [id, token, expiresAt || null],
  );
}

async function setInstagramError(db, id, message) {
  await db.query(`UPDATE stores SET instagram_error = $2 WHERE id = $1`, [id, message]);
}

async function setInstagramAutoSync(db, id, on) {
  await db.query(`UPDATE stores SET instagram_auto_sync = $2 WHERE id = $1`, [id, on]);
}

async function markSynced(db, id) {
  await db.query(`UPDATE stores SET instagram_synced_at = now(), instagram_error = NULL WHERE id = $1`, [id]);
}

async function setOAuthState(db, id, stateHash, expiresAt) {
  await db.query(
    `UPDATE stores SET instagram_oauth_state = $2, instagram_oauth_expires_at = $3 WHERE id = $1`,
    [id, stateHash, expiresAt],
  );
}

// Consumes a pending OAuth state: it matches at most once, and only in time.
async function takeOAuthState(db, stateHash) {
  const { rows } = await db.query(
    // RETURNING sees the updated row, so the expiry is read from the old one.
    `UPDATE stores s SET instagram_oauth_state = NULL, instagram_oauth_expires_at = NULL
     FROM (SELECT id, instagram_oauth_expires_at FROM stores WHERE instagram_oauth_state = $1 FOR UPDATE) old
     WHERE s.id = old.id
     RETURNING s.id, s.owner_id, old.instagram_oauth_expires_at AS expires_at`,
    [stateHash],
  );
  const r = rows[0];
  return r && new Date(r.expires_at) > new Date() ? { id: r.id, ownerId: r.owner_id } : null;
}

async function findByInstagramAccount(db, accountId) {
  const { rows } = await db.query(
    `SELECT id FROM stores WHERE $1 = ANY(instagram_account_ids)`,
    [String(accountId)],
  );
  return rows.map((r) => r.id);
}

async function dismissedMedia(db, id) {
  const { rows } = await db.query(`SELECT instagram_dismissed_media FROM stores WHERE id = $1`, [id]);
  return new Set(rows[0]?.instagram_dismissed_media || []);
}

async function dismissMedia(db, id, mediaId) {
  await db.query(
    `UPDATE stores SET instagram_dismissed_media = array_append(instagram_dismissed_media, $2)
     WHERE id = $1 AND NOT ($2 = ANY(instagram_dismissed_media))`,
    [id, mediaId],
  );
}

async function clearDismissedMedia(db, id) {
  await db.query(`UPDATE stores SET instagram_dismissed_media = '{}' WHERE id = $1`, [id]);
}

// Long-lived tokens last 60 days and can be refreshed once they are a day old.
// Tokens close to expiry (or of unknown expiry) are refreshed; stores waiting
// for the seller to reconnect are left alone.
async function dueForTokenRefresh(db) {
  const { rows } = await db.query(
    `SELECT id FROM stores
     WHERE instagram_token IS NOT NULL AND instagram_error IS NULL
       AND (instagram_token_refreshed_at IS NULL OR instagram_token_refreshed_at < now() - interval '1 day')
       AND (instagram_token_expires_at IS NULL OR instagram_token_expires_at < now() + interval '10 days')`,
  );
  return rows.map((r) => r.id);
}

async function dueForSync(db, hours) {
  const { rows } = await db.query(
    `SELECT id, owner_id FROM stores
     WHERE instagram_auto_sync AND instagram_token IS NOT NULL AND instagram_error IS NULL
       AND (instagram_synced_at IS NULL OR instagram_synced_at < now() - make_interval(hours => $1))`,
    [hours],
  );
  return rows.map((r) => ({ id: r.id, ownerId: r.owner_id }));
}

module.exports = {
  create, slugTaken, findByOwner, findById, findByKey, list, update,
  setVerified, reviews,
  instagramStatus, setInstagramConnection, clearInstagram, getInstagramToken, setInstagramToken,
  setInstagramError, setInstagramAutoSync, markSynced, setOAuthState, takeOAuthState,
  findByInstagramAccount, dismissedMedia, dismissMedia, clearDismissedMedia,
  dueForTokenRefresh, dueForSync,
};
