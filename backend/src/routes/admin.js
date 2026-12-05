const { Router } = require("express");
const { pool } = require("../db/pool");
const stores = require("../data/stores");
const users = require("../data/users");
const { validate } = require("../middleware/validate");
const { authenticate, requireRole } = require("../middleware/auth");
const { notFound } = require("../utils/errors");
const s = require("../validation/schemas");

const router = Router();
router.use(authenticate, requireRole("admin"));

router.get("/stores", validate({ query: s.storeList }), async (req, res) => {
  res.json(await stores.list(pool, req.valid.query));
});

// Credibility: grant or remove the verified badge.
router.patch("/stores/:id", validate({ params: s.idParam, body: s.adminVerify }), async (req, res) => {
  const store = await stores.setVerified(pool, req.valid.params.id, req.valid.body.verified);
  if (!store) throw notFound("Store");
  res.json(store);
});

router.get("/users", validate({ query: s.adminUsers }), async (req, res) => {
  res.json(await users.list(pool, req.valid.query));
});

router.patch("/users/:id", validate({ params: s.idParam, body: s.adminRole }), async (req, res) => {
  const user = await users.setRole(pool, req.valid.params.id, req.valid.body.role);
  if (!user) throw notFound("User");
  res.json(user);
});

module.exports = router;
