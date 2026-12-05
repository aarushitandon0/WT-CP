const { rateLimit } = require("express-rate-limit");
const config = require("../config");

const handler = (_req, res) =>
  res.status(429).json({
    error: { code: "rate_limited", message: "Too many requests. Try again shortly." },
  });

const apiLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  limit: config.rateLimit.max,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler,
});

// Stricter limit on sign-in / registration / refresh to slow credential stuffing.
const authLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  limit: config.rateLimit.authMax,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler,
});

module.exports = { apiLimiter, authLimiter };
