const { pool, withTransaction } = require("../db/pool");
const listings = require("../data/listings");
const stores = require("../data/stores");
const reservations = require("../data/reservations");
const { notifyAlertMatchesInBackground } = require("./notificationService");
const { deleteUpload } = require("../middleware/upload");
const { REQUIRED_LISTING_FIELDS } = require("../constants");
const { badRequest, forbidden, notFound, conflict } = require("../utils/errors");
const { listingRowSchema } = require("../validation/schemas");

async function requireStore(db, user) {
  const store = await stores.findByOwner(db, user.id);
  if (!store) throw forbidden("Open a store before managing listings.");
  return store;
}

async function ownedListing(db, user, id, opts) {
  const listing = await listings.findById(db, id, opts);
  if (!listing) throw notFound("Listing");
  if (user.role !== "admin") {
    const store = await requireStore(db, user);
    if (store.id !== listing.storeId) throw forbidden("That listing belongs to another store.");
  }
  return listing;
}

function missingFields(listing) {
  return REQUIRED_LISTING_FIELDS.filter((k) => listing[k] == null || listing[k] === "");
}

function assertPublishable(listing) {
  const missing = missingFields(listing);
  if (missing.length)
    throw badRequest(
      "Complete the listing template before publishing.",
      missing.map((field) => ({ field, message: "Required for a public listing." })),
    );
}

const search = (filters) => listings.search(pool, filters);
const facets = () => listings.facets(pool);

async function get(id, viewer) {
  const listing = await listings.findById(pool, id);
  if (!listing) throw notFound("Listing");
  let isOwner = viewer?.role === "admin";
  if (viewer && !isOwner) {
    const store = await stores.findByOwner(pool, viewer.id);
    isOwner = store?.id === listing.storeId;
  }
  if (listing.status === "draft" && !isOwner) throw notFound("Listing");
  if (!isOwner) await listings.incrementViews(pool, id);
  await reservations.expireStale(pool, id);
  const hold = await reservations.findOpenForListing(pool, id);
  const { rows } = await pool.query(
    `SELECT count(*) FILTER (WHERE true) AS saves,
            count(*) FILTER (WHERE user_id = $2) AS mine
     FROM follows WHERE kind = 'listing' AND listing_id = $1`,
    [id, viewer?.id || null],
  );
  return {
    ...listing,
    saves: Number(rows[0].saves),
    saved: Number(rows[0].mine) > 0,
    hold: hold && {
      status: hold.status,
      expiresAt: hold.expiresAt,
      mine: Boolean(viewer && viewer.id === hold.buyerId),
    },
  };
}

async function create(user, data, file) {
  const store = await requireStore(pool, user);
  const values = { ...data, imageFilename: file?.filename ?? null, source: "manual" };
  if (values.status !== "draft") assertPublishable(values);
  let created;
  try {
    created = await listings.create(pool, store.id, store.city, values);
  } catch (e) {
    if (file) deleteUpload(file.filename);
    throw e;
  }
  if (created.status === "live") await notifyAlertMatchesInBackground([created.id]);
  return created;
}

async function update(user, id, data, file) {
  let wentLive = false;
  const updated = await withTransaction(async (db) => {
    const current = await ownedListing(db, user, id, { forUpdate: true });
    if (current.status === "scheduled" && data.status && data.status !== "scheduled")
      throw conflict("This piece is part of an upcoming drop. Remove it from the drop first.");
    if (data.status === "draft" || data.status === "sold") {
      await reservations.expireStale(db, id);
      const hold = await reservations.findOpenForListing(db, id);
      if (hold?.status === "active") throw conflict("This piece has an active hold.");
    }
    const next = { ...current, ...data };
    if (file) next.imageFilename = file.filename;
    if (next.status !== "draft") assertPublishable(next);
    const updated = await listings.update(db, id, {
      ...data,
      ...(file && { imageFilename: file.filename }),
    });
    if (file && current.imageFilename) deleteUpload(current.imageFilename);
    wentLive = current.status !== "live" && updated.status === "live";
    return updated;
  }).catch((e) => {
    if (file) deleteUpload(file.filename);
    throw e;
  });
  if (wentLive) await notifyAlertMatchesInBackground([updated.id]);
  return updated;
}

async function remove(user, id) {
  const removed = await withTransaction(async (db) => {
    const listing = await ownedListing(db, user, id, { forUpdate: true });
    const row = await listings.remove(db, listing.id);
    // A deleted Instagram import is not brought back by the next sync.
    if (row?.instagram_media_id) await stores.dismissMedia(db, row.store_id, row.instagram_media_id);
    return row;
  });
  deleteUpload(removed?.image_filename);
  for (const f of removed?.gallery || []) deleteUpload(f);
}

async function listMine(user, status) {
  const store = await requireStore(pool, user);
  return listings.listForStore(pool, store.id, { status });
}

// Each spreadsheet row is validated on its own; good rows become drafts.
async function importRows(user, rows, source = "csv") {
  const store = await requireStore(pool, user);
  const created = [];
  const errors = [];
  await withTransaction(async (db) => {
    for (const [index, row] of rows.entries()) {
      const parsed = listingRowSchema.safeParse(row);
      if (!parsed.success) {
        errors.push({
          row: index + 2, // +1 for the header row, +1 for 1-based numbering
          message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
        });
        continue;
      }
      created.push(
        await listings.create(db, store.id, store.city, { ...parsed.data, status: "draft", source }),
      );
    }
  });
  return { created, errors };
}

module.exports = {
  search, facets, get, create, update, remove, listMine, importRows,
  requireStore, missingFields, assertPublishable,
};
