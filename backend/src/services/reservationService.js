const config = require("../config");
const { pool, withTransaction } = require("../db/pool");
const listings = require("../data/listings");
const stores = require("../data/stores");
const reservations = require("../data/reservations");
const providers = require("../data/providers");
const { notFound, forbidden, conflict } = require("../utils/errors");

// Exclusive hold: the listing row is locked, stale holds are expired, and the
// partial unique index guarantees two buyers can never both hold one piece.
async function reserve(user, listingId) {
  try {
    const hold = await withTransaction(async (db) => {
      const listing = await listings.findById(db, listingId, { forUpdate: true });
      if (!listing || listing.status === "draft") throw notFound("Listing");
      if (listing.status !== "live")
        throw conflict(
          listing.status === "scheduled"
            ? "This piece drops soon. Reserve it once the drop goes live."
            : "This piece has already sold.",
        );
      const store = await stores.findByOwner(db, user.id);
      if (store?.id === listing.storeId) throw forbidden("You cannot reserve your own piece.");
      await reservations.expireStale(db, listingId);
      const open = await reservations.findOpenForListing(db, listingId);
      if (open)
        throw conflict(
          open.buyerId === user.id
            ? "You already hold this piece."
            : "Someone else is holding this piece right now.",
        );
      return reservations.create(db, { listingId, buyerId: user.id, minutes: config.holdMinutes });
    });
    // "Need this altered?" — nearby tailors / upcyclers in the piece's city.
    const nearby = await providers.list(pool, {
      city: hold.listing.city,
      type: "Alterations",
      limit: 3,
      offset: 0,
    });
    return { ...hold, suggestedProviders: nearby };
  } catch (e) {
    if (e.code === "23505") throw conflict("Someone else is holding this piece right now.");
    throw e;
  }
}

async function mine(user) {
  await reservations.expireStale(pool);
  return reservations.listForBuyer(pool, user.id);
}

async function complete(user, id) {
  return withTransaction(async (db) => {
    const r = await reservations.findById(db, id, { forUpdate: true });
    if (!r) throw notFound("Reservation");
    if (user.role !== "admin" && r.ownerId !== user.id)
      throw forbidden("Only the store can complete this reservation.");
    if (r.status !== "active" || new Date(r.expiresAt) <= new Date())
      throw conflict("Only an active hold can be completed.");
    await reservations.setStatus(db, id, "completed");
    await listings.setStatusMany(db, [r.listingId], "sold");
    return reservations.findById(db, id);
  });
}

async function cancel(user, id) {
  return withTransaction(async (db) => {
    const r = await reservations.findById(db, id, { forUpdate: true });
    if (!r) throw notFound("Reservation");
    const allowed = user.role === "admin" || r.buyerId === user.id || r.ownerId === user.id;
    if (!allowed) throw forbidden();
    if (r.status !== "active") throw conflict("This hold is no longer active.");
    await reservations.setStatus(db, id, "cancelled");
    return reservations.findById(db, id);
  });
}

// Verified-purchase review: only the buyer, only after the sale completed, once.
async function review(user, id, { rating, review: text }) {
  return withTransaction(async (db) => {
    const r = await reservations.findById(db, id, { forUpdate: true });
    if (!r) throw notFound("Reservation");
    if (r.buyerId !== user.id) throw forbidden("Only the buyer can review this purchase.");
    if (r.status !== "completed") throw conflict("You can review a store once the sale is completed.");
    if (r.rating) throw conflict("You already reviewed this purchase.");
    await reservations.setReview(db, id, { rating, review: text });
    return reservations.findById(db, id);
  });
}

module.exports = { reserve, mine, complete, cancel, review };
