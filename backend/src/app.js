const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const cookieParser = require("cookie-parser");
const config = require("./config");
const { pool } = require("./db/pool");
const { isAllowedOrigin } = require("./utils/origin");
const { apiLimiter } = require("./middleware/rateLimit");
const { notFoundHandler, errorHandler } = require("./middleware/error");

function createApp() {
  const app = express();
  app.set("trust proxy", config.trustProxy);
  app.disable("x-powered-by");

  // ── Request layer: security headers, CORS, parsing, rate limiting ──
  app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
  if (config.isProd)
    app.use((req, res, next) =>
      req.secure ? next() : res.redirect(308, "https://" + req.get("host") + req.originalUrl),
    );
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || isAllowedOrigin(origin)),
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      allowedHeaders: ["Content-Type", "Authorization"],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: "200kb" }));
  app.use(cookieParser());

  // Uploaded listing images, referenced from LISTING.image_filename.
  app.use(
    "/uploads",
    express.static(config.uploads.dir, { maxAge: "7d", immutable: true, index: false, dotfiles: "deny" }),
  );

  app.get("/api/health", async (_req, res) => {
    await pool.query("SELECT 1");
    res.json({ status: "ok", time: new Date().toISOString() });
  });

  app.use("/api", apiLimiter);
  app.use("/api/auth", require("./routes/auth"));
  app.use("/api/listings", require("./routes/listings"));
  app.use("/api/stores", require("./routes/stores"));
  app.use("/api/drops", require("./routes/drops"));
  app.use("/api/me", require("./routes/me"));
  app.use("/api/reservations", require("./routes/me").reservationRouter);
  app.use("/api/push", require("./routes/push"));
  app.use("/api/providers", require("./routes/providers"));
  app.use("/api/admin", require("./routes/admin"));
  app.use("/api/posts", require("./routes/posts"));
  app.use("/api/donations", require("./routes/donations"));
  app.use("/api/instagram", require("./routes/instagram"));
  app.get("/api/impact", async (_req, res) => res.json(await require("./services/impactService").platform()));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
