const { Router } = require("express");
const providers = require("../services/providerService");
const { validate } = require("../middleware/validate");
const { authenticate, requireRole } = require("../middleware/auth");
const s = require("../validation/schemas");

const router = Router();
const provider = [authenticate, requireRole("provider")];

// Tailor / upcycler directory, e.g. ?city=Pune&type=Alterations
router.get("/", validate({ query: s.providerList }), async (req, res) => {
  res.json(await providers.list(req.valid.query));
});

router.get("/me", ...provider, async (req, res) => res.json(await providers.mine(req.user)));

router.put("/me", ...provider, validate({ body: s.providerProfile }), async (req, res) => {
  res.json(await providers.save(req.user, req.valid.body));
});

router.get("/:id", validate({ params: s.idParam }), async (req, res) => {
  res.json(await providers.get(req.valid.params.id));
});

module.exports = router;
