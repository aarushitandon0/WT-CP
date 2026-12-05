const { pool, withTransaction } = require("../db/pool");
const drops = require("../data/drops");
const stores = require("../data/stores");
const listings = require("../data/listings");
const { notifyDropFollowers, notifyAlertMatchesInBackground } = require("./notificationService");
const { assertPublishable } = require("./listingService");
const { badRequest, forbidden, notFound, conflict, unauthorized } = require("../utils/errors");

// Attach full listing objects so clients can render drop previews,
// including pieces that are held back until the drop goes live.
async function expand(list) {
  const ids = [...new Set(list.flatMap((d) => d.items))];
  const found = await listings.findPublicByIds(pool, ids);
  const byId = new Map(found.map((l) => [l.id, l]));
  return list.map((d) => ({
    ...d,
    live: Boolean(d.publishedAt),
    listings: d.items.map((id) => byId.get(id)).filter(Boolean),
  }));
}

async function list(filters, viewer) {
  if (filters.following && !viewer) throw unauthorized("Sign in to see drops from stores you follow.");
  let storeId = null;
  if (filters.store) {
    const store = await stores.findByKey(pool, filters.store);
    if (!store) return [];
    storeId = store.id;
  }
  const rows = await drops.list(pool, {
    city: filters.city,
    storeId,
    followerId: filters.following ? viewer.id : null,
    upcoming: filters.upcoming,
    limit: filters.limit,
    offset: filters.offset,
  });
  return expand(rows);
}

async function get(id) {
  const drop = await drops.findById(pool, id);
  if (!drop) throw notFound("Drop");
  return (await expand([drop]))[0];
}

async function mine(user) {
  const store = await stores.findByOwner(pool, user.id);
  if (!store) throw forbidden("This account does not have a store.");
  return expand(await drops.list(pool, { storeId: store.id, upcoming: false, limit: 100, offset: 0 }));
}

async function create(user, { name, description, scheduledAt, publishNow, listingIds }) {
  const when = publishNow ? new Date() : new Date(scheduledAt);
  if (!publishNow && when <= new Date()) throw badRequest("Choose a time in the future.");
  const ids = [...new Set(listingIds)];

  const dropId = await withTransaction(async (db) => {
    const store = await stores.findByOwner(db, user.id);
    if (!store) throw forbidden("Open a store before planning drops.");
    const owned = await listings.findManyForStore(db, store.id, ids);
    if (owned.length !== ids.length) throw badRequest("Some pieces were not found in your store.");
    const sold = owned.filter((l) => l.status === "sold");
    if (sold.length) throw conflict(`Already sold: ${sold.map((l) => l.title).join(", ")}.`);
    const pending = await drops.pendingListingIds(db, ids);
    if (pending.length) throw conflict("Some pieces are already in another upcoming drop.");
    owned.filter((l) => l.status === "draft").forEach(assertPublishable);

    const id = await drops.create(db, { storeId: store.id, name, description, scheduledAt: when });
    await drops.addItems(db, id, ids);
    // Drafts are held back as "scheduled" and go live when the drop publishes.
    await listings.setStatusMany(db, ids, "scheduled", { onlyFrom: ["draft"] });
    return id;
  });

  if (publishNow) await publishDueDrops();
  return get(dropId);
}

async function cancel(user, id) {
  await withTransaction(async (db) => {
    const drop = await drops.findById(db, id);
    if (!drop) throw notFound("Drop");
    const store = await stores.findByOwner(db, user.id);
    if (user.role !== "admin" && store?.id !== drop.storeId) throw forbidden();
    if (drop.publishedAt) throw conflict("This drop is already live.");
    await drops.unscheduleItems(db, id);
    await drops.remove(db, id);
  });
}

// Run by the scheduler: publish due drops, then notify followers once.
async function publishDueDrops() {
  const published = await withTransaction(async (db) => {
    const ids = await drops.lockDue(db);
    for (const id of ids) {
      await drops.publishItems(db, id);
      await drops.markPublished(db, id);
    }
    return ids;
  });
  const toNotify = await drops.claimNotifications(pool);
  const results = [];
  for (const id of toNotify) {
    const drop = await drops.findById(pool, id);
    results.push({ dropId: id, ...(await notifyDropFollowers(drop)) });
    await notifyAlertMatchesInBackground(drop.items);
  }
  return { published, notified: results };
}

module.exports = { list, get, mine, create, cancel, publishDueDrops };
