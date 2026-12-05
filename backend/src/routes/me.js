const { Router } = require("express");
const stores = require("../services/storeService");
const reservations = require("../services/reservationService");
const watch = require("../services/watchService");
const donationsSvc = require("../services/donationService");
const { validate } = require("../middleware/validate");
const { authenticate } = require("../middleware/auth");
const s = require("../validation/schemas");

const router = Router();
router.use(authenticate);

router.get("/follows", async (req, res) => res.json(await stores.following(req.user)));

router.get("/reservations", async (req, res) => res.json(await reservations.mine(req.user)));

// Donations this account has offered.
router.get("/donations", async (req, res) => res.json(await donationsSvc.mine(req.user)));

// Wishlist
router.get("/saved", async (req, res) => res.json(await watch.saved(req.user)));
router.put("/saved/:id", validate({ params: s.idParam }), async (req, res) => {
  res.json(await watch.save(req.user, req.valid.params.id));
});
router.delete("/saved/:id", validate({ params: s.idParam }), async (req, res) => {
  res.json(await watch.unsave(req.user, req.valid.params.id));
});

// Saved-search alerts
router.get("/alerts", async (req, res) => res.json(await watch.alerts(req.user)));
router.post("/alerts", validate({ body: s.alertCreate }), async (req, res) => {
  res.status(201).json(await watch.createAlert(req.user, req.valid.body));
});
router.delete("/alerts/:id", validate({ params: s.idParam }), async (req, res) => {
  await watch.removeAlert(req.user, req.valid.params.id);
  res.status(204).end();
});

module.exports = router;

// Reservation actions live under /api/reservations.
const reservationRouter = Router();
reservationRouter.use(authenticate);
reservationRouter.post("/:id/complete", validate({ params: s.idParam }), async (req, res) => {
  res.json(await reservations.complete(req.user, req.valid.params.id));
});
reservationRouter.post("/:id/cancel", validate({ params: s.idParam }), async (req, res) => {
  res.json(await reservations.cancel(req.user, req.valid.params.id));
});
reservationRouter.post("/:id/review", validate({ params: s.idParam, body: s.review }), async (req, res) => {
  res.json(await reservations.review(req.user, req.valid.params.id, req.valid.body));
});
module.exports.reservationRouter = reservationRouter;
