// Wishlist (saved pieces) and saved-search alerts. Both live in FOLLOW.
const { pool } = require("../db/pool");
const follows = require("../data/follows");
const listings = require("../data/listings");
const { notFound, badRequest } = require("../utils/errors");

const MAX_ALERTS = 20;

async function save(user, listingId) {
  const listing = await listings.findById(pool, listingId);
  if (!listing || listing.status === "draft") throw notFound("Listing");
  await follows.saveListing(pool, user.id, listingId);
  return { saved: true };
}

async function unsave(user, listingId) {
  await follows.unsaveListing(pool, user.id, listingId);
  return { saved: false };
}

const saved = (user) => follows.savedListings(pool, user.id);

// Stores the readable criteria plus a pre-sanitised tsquery for matching.
async function createAlert(user, criteria) {
  if ((await follows.countAlerts(pool, user.id)) >= MAX_ALERTS)
    throw badRequest(`You can keep up to ${MAX_ALERTS} alerts. Remove one first.`);
  const stored = Object.fromEntries(Object.entries(criteria).filter(([, v]) => v !== undefined));
  if (criteria.q) {
    const tsq = listings.toPrefixQuery(criteria.q);
    if (tsq) stored.tsq = tsq;
  }
  const alert = await follows.addAlert(pool, user.id, stored);
  return publicAlert(alert);
}

async function removeAlert(user, id) {
  if (!(await follows.removeAlert(pool, user.id, id))) throw notFound("Alert");
}

const publicAlert = ({ criteria: { tsq, ...criteria }, ...rest }) => ({ ...rest, criteria });

async function alerts(user) {
  return (await follows.alertsForUser(pool, user.id)).map(publicAlert);
}

module.exports = { save, unsave, saved, createAlert, removeAlert, alerts };
