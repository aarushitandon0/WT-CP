const { Router } = require("express");
const drops = require("../services/dropService");
const { validate } = require("../middleware/validate");
const { authenticate, optionalAuth, requireRole } = require("../middleware/auth");
const s = require("../validation/schemas");

const router = Router();

router.get("/", optionalAuth, validate({ query: s.dropList }), async (req, res) => {
  res.json(await drops.list(req.valid.query, req.user));
});

router.get("/:id", validate({ params: s.idParam }), async (req, res) => {
  res.json(await drops.get(req.valid.params.id));
});

router.post("/", authenticate, requireRole("store"), validate({ body: s.dropCreate }), async (req, res) => {
  res.status(201).json(await drops.create(req.user, req.valid.body));
});

router.delete("/:id", authenticate, requireRole("store"), validate({ params: s.idParam }), async (req, res) => {
  await drops.cancel(req.user, req.valid.params.id);
  res.status(204).end();
});

module.exports = router;
