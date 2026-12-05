const { Router } = require("express");
const config = require("../config");
const { pool } = require("../db/pool");
const push = require("../data/push");
const { pushEnabled } = require("../services/notificationService");
const { validate } = require("../middleware/validate");
const { authenticate } = require("../middleware/auth");
const s = require("../validation/schemas");

const router = Router();

// The browser needs this key to create a PushSubscription.
router.get("/public-key", (_req, res) => {
  res.json({ enabled: pushEnabled(), publicKey: config.vapid.publicKey || null });
});

router.post("/subscriptions", authenticate, validate({ body: s.pushSubscription }), async (req, res) => {
  await push.upsert(pool, req.user.id, req.valid.body);
  res.status(201).json({ subscribed: true });
});

router.delete("/subscriptions", authenticate, validate({ body: s.pushUnsubscribe }), async (req, res) => {
  await push.removeByEndpoint(pool, req.valid.body.endpoint, req.user.id);
  res.status(204).end();
});

module.exports = router;
