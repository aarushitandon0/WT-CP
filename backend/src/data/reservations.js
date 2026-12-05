const toReservation = (r) =>
  r && {
    id: r.id,
    listingId: r.listing_id,
    buyerId: r.buyer_id,
    status: r.status,
    expiresAt: r.expires_at,
    rating: r.rating,
    review: r.review,
    reviewedAt: r.reviewed_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    ...(r.title !== undefined && {
      listing: {
        id: r.listing_id,
        title: r.title,
        price: r.price,
        size: r.size,
        image: r.image_filename ? "/uploads/" + r.image_filename : null,
        store: r.store_name,
        storeId: r.store_id,
        city: r.store_city,
      },
      // Where to finish the deal: the seller keeps using Instagram / WhatsApp.
      contact: {
        instagram: r.instagram_handle ? `https://instagram.com/${r.instagram_handle}` : null,
        whatsapp: r.whatsapp ? `https://wa.me/${r.whatsapp.replace(/\D/g, "")}` : null,
      },
    }),
    ...(r.buyer_name !== undefined && {
      buyer: { name: r.buyer_name, email: r.buyer_email },
    }),
  };

const SELECT = `
  SELECT r.*, l.title, l.price, l.size, l.image_filename, l.store_id,
         s.name AS store_name, s.owner_id, s.city AS store_city, s.instagram_handle, s.whatsapp, u.display_name AS buyer_name, u.email AS buyer_email
  FROM reservations r
  JOIN listings l ON l.id = r.listing_id
  JOIN stores s ON s.id = l.store_id
  JOIN users u ON u.id = r.buyer_id`;

// Flip lapsed holds to 'expired' so the partial unique index frees the listing.
async function expireStale(db, listingId = null) {
  const { rowCount } = await db.query(
    `UPDATE reservations SET status = 'expired', updated_at = now()
     WHERE status = 'active' AND expires_at <= now()
       AND ($1::uuid IS NULL OR listing_id = $1)`,
    [listingId],
  );
  return rowCount;
}

async function findOpenForListing(db, listingId) {
  const { rows } = await db.query(
    `SELECT * FROM reservations WHERE listing_id = $1 AND status IN ('active', 'completed')`,
    [listingId],
  );
  return toReservation(rows[0]) || null;
}

async function create(db, { listingId, buyerId, minutes }) {
  const { rows } = await db.query(
    `INSERT INTO reservations (listing_id, buyer_id, expires_at)
     VALUES ($1, $2, now() + make_interval(mins => $3)) RETURNING id`,
    [listingId, buyerId, minutes],
  );
  return findById(db, rows[0].id);
}

async function findById(db, id, { forUpdate = false } = {}) {
  const { rows } = await db.query(
    `${SELECT} WHERE r.id = $1 ${forUpdate ? "FOR UPDATE OF r" : ""}`,
    [id],
  );
  return rows[0] ? { ...toReservation(rows[0]), ownerId: rows[0].owner_id } : null;
}

async function listForBuyer(db, buyerId) {
  const { rows } = await db.query(
    `${SELECT} WHERE r.buyer_id = $1 ORDER BY r.created_at DESC`,
    [buyerId],
  );
  return rows.map(toReservation);
}

async function listForStore(db, storeId) {
  const { rows } = await db.query(
    `${SELECT} WHERE l.store_id = $1 ORDER BY r.created_at DESC`,
    [storeId],
  );
  return rows.map(toReservation);
}

async function setStatus(db, id, status) {
  await db.query(
    `UPDATE reservations SET status = $2, updated_at = now() WHERE id = $1`,
    [id, status],
  );
}

async function setReview(db, id, { rating, review }) {
  await db.query(
    `UPDATE reservations SET rating = $2, review = $3, reviewed_at = now(), updated_at = now()
     WHERE id = $1`,
    [id, rating, review || null],
  );
}

module.exports = {
  setReview,
  toReservation, expireStale, findOpenForListing, create, findById,
  listForBuyer, listForStore, setStatus,
};
