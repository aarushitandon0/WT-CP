const { Router } = require("express");
const donationsSvc = require("../services/donationService");
const { validate } = require("../middleware/validate");
const { authenticate } = require("../middleware/auth");
const s = require("../validation/schemas");

// Donor side lives here; the store's inbox is GET /api/stores/me/donations and
// the donor's list is GET /api/me/donations.
const router = Router();
router.use(authenticate);

router.post("/", validate({ body: s.donationCreate }), async (req, res) => {
  res.status(201).json(await donationsSvc.create(req.user, req.valid.body));
});

router.post("/:id/cancel", validate({ params: s.idParam }), async (req, res) => {
  res.json(await donationsSvc.cancel(req.user, req.valid.params.id));
});

// Store actions.
router.post("/:id/respond", validate({ params: s.idParam, body: s.donationRespond }), async (req, res) => {
  res.json(await donationsSvc.respond(req.user, req.valid.params.id, req.valid.body));
});

router.post("/:id/received", validate({ params: s.idParam }), async (req, res) => {
  res.json(await donationsSvc.markReceived(req.user, req.valid.params.id));
});

module.exports = router;
