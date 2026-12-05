const { Router } = require("express");
const listings = require("../services/listingService");
const reservations = require("../services/reservationService");
const stores = require("../data/stores");
const { pool } = require("../db/pool");
const { validate } = require("../middleware/validate");
const { authenticate, optionalAuth, requireRole } = require("../middleware/auth");
const { uploadImage } = require("../middleware/upload");
const s = require("../validation/schemas");

const router = Router();
const seller = [authenticate, requireRole("store")];

router.get("/", validate({ query: s.listingSearch }), async (req, res) => {
  const { store, ...filters } = req.valid.query;
  if (store) {
    const found = await stores.findByKey(pool, store);
    if (!found) return res.json({ items: [], total: 0 });
    filters.storeId = found.id;
  }
  res.json(await listings.search(filters));
});

router.get("/facets", async (_req, res) => {
  res.json(await listings.facets());
});

router.post("/import", ...seller, validate({ body: s.listingImport }), async (req, res) => {
  const result = await listings.importRows(req.user, req.valid.body.rows);
  res.status(result.created.length ? 201 : 400).json(result);
});

router.get("/:id", optionalAuth, validate({ params: s.idParam }), async (req, res) => {
  res.json(await listings.get(req.valid.params.id, req.user));
});

// Multipart (with an "image" file) or JSON.
router.post("/", ...seller, uploadImage, validate({ body: s.listingCreate }), async (req, res) => {
  res.status(201).json(await listings.create(req.user, req.valid.body, req.file));
});

router.patch(
  "/:id",
  ...seller,
  uploadImage,
  validate({ params: s.idParam, body: s.listingUpdate }),
  async (req, res) => {
    res.json(await listings.update(req.user, req.valid.params.id, req.valid.body, req.file));
  },
);

router.delete("/:id", ...seller, validate({ params: s.idParam }), async (req, res) => {
  await listings.remove(req.user, req.valid.params.id);
  res.status(204).end();
});

// Any signed-in account can place a hold.
router.post("/:id/reservations", authenticate, validate({ params: s.idParam }), async (req, res) => {
  res.status(201).json(await reservations.reserve(req.user, req.valid.params.id));
});

module.exports = router;
