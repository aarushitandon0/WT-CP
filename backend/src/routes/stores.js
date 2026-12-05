const { Router } = require("express");
const storesSvc = require("../services/storeService");
const listingsSvc = require("../services/listingService");
const dropsSvc = require("../services/dropService");
const instagram = require("../services/instagramService");
const { setStateCookie } = require("./instagram");
const donationsSvc = require("../services/donationService");
const { validate } = require("../middleware/validate");
const { authenticate, requireRole } = require("../middleware/auth");
const s = require("../validation/schemas");
const { z } = require("zod");

const router = Router();
const seller = [authenticate, requireRole("store")];

router.get("/", validate({ query: s.storeList }), async (req, res) => {
  res.json(await storesSvc.list(req.valid.query));
});

// Owner workspace. Registered before /:key so "me" is not treated as a store name.
router.get("/me", ...seller, async (req, res) => res.json(await storesSvc.mine(req.user)));

router.patch("/me", ...seller, validate({ body: s.storeUpdate }), async (req, res) => {
  res.json(await storesSvc.update(req.user, req.valid.body));
});

router.get("/me/insights", ...seller, async (req, res) => res.json(await storesSvc.insights(req.user)));

router.get(
  "/me/listings",
  ...seller,
  validate({ query: z.object({ status: z.enum(["draft", "scheduled", "live", "sold"]).optional() }) }),
  async (req, res) => res.json(await listingsSvc.listMine(req.user, req.valid.query.status)),
);

router.get("/me/drops", ...seller, async (req, res) => res.json(await dropsSvc.mine(req.user)));

router.get("/me/reservations", ...seller, async (req, res) => {
  res.json(await storesSvc.storeReservations(req.user));
});

// Donation offers made to this store, optionally ?status=pending.
router.get("/me/donations", ...seller, validate({ query: s.donationList }), async (req, res) => {
  res.json(await donationsSvc.inbox(req.user, req.valid.query.status));
});

// Instagram connection: status, OAuth start, settings, import, disconnect.
router.get("/me/instagram", ...seller, async (req, res) => {
  res.json(await instagram.status(req.user));
});

router.post("/me/instagram/authorize", ...seller, async (req, res) => {
  const { url, state, expiresInMs } = await instagram.authorizeUrl(req.user);
  setStateCookie(res, state, expiresInMs);
  res.set("Cache-Control", "no-store");
  res.json({ url });
});

router.patch("/me/instagram", ...seller, validate({ body: s.instagramSettings }), async (req, res) => {
  res.json(await instagram.setAutoSync(req.user, req.valid.body));
});

// Developer fallback: connect with a pasted access token.
router.post("/me/instagram", ...seller, validate({ body: s.instagramConnect }), async (req, res) => {
  res.json(await instagram.connect(req.user, req.valid.body));
});

router.post("/me/instagram/sync", ...seller, async (req, res) => {
  res.json(await instagram.sync(req.user));
});

router.delete("/me/instagram", ...seller, async (req, res) => {
  res.json(await instagram.disconnect(req.user));
});

// Public storefront.
router.get("/:key", validate({ params: s.keyParam }), async (req, res) => {
  res.json(await storesSvc.get(req.valid.params.key));
});

router.get(
  "/:key/listings",
  validate({ params: s.keyParam, query: s.pageOnly }),
  async (req, res) => res.json(await storesSvc.publicListings(req.valid.params.key, req.valid.query)),
);

router.get("/:key/reviews", validate({ params: s.keyParam, query: s.pageOnly }), async (req, res) => {
  res.json(await storesSvc.reviews(req.valid.params.key, req.valid.query));
});

router.put("/:key/follow", authenticate, validate({ params: s.keyParam }), async (req, res) => {
  const store = await storesSvc.follow(req.user, req.valid.params.key);
  res.json({ following: true, store: { id: store.id, name: store.name, slug: store.slug } });
});

router.delete("/:key/follow", authenticate, validate({ params: s.keyParam }), async (req, res) => {
  const store = await storesSvc.unfollow(req.user, req.valid.params.key);
  res.json({ following: false, store: { id: store.id, name: store.name, slug: store.slug } });
});

module.exports = router;
