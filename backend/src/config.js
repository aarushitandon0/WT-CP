require("dotenv").config({ quiet: true });
const path = require("path");

const env = process.env;
const isProd = env.NODE_ENV === "production";
const isTest = env.NODE_ENV === "test";

function required(name, devFallback) {
  if (env[name]) return env[name];
  if (isProd) throw new Error(`Missing required environment variable ${name}`);
  return devFallback;
}

const config = {
  env: env.NODE_ENV || "development",
  isProd,
  isTest,
  port: Number(env.PORT || 4000),
  https: { keyFile: env.HTTPS_KEY_FILE, certFile: env.HTTPS_CERT_FILE },
  trustProxy: env.TRUST_PROXY || (isProd ? 1 : 0),
  databaseUrl: isTest
    ? env.TEST_DATABASE_URL ||
      "postgres://postgres:postgres@localhost:54329/thryft_test"
    : required(
        "DATABASE_URL",
        "postgres://postgres:postgres@localhost:54328/thryft",
      ),
  corsOrigins: (env.CORS_ORIGINS || "http://localhost:5173")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  jwt: {
    secret: required("JWT_SECRET", "dev-only-access-secret-change-me"),
    accessTtl: env.JWT_ACCESS_TTL || "15m",
    issuer: "thryft-api",
  },
  // "none" when the frontend and API are on different sites (requires HTTPS).
  cookieSameSite: env.COOKIE_SAMESITE || "strict",
  refreshTtlDays: Number(env.REFRESH_TTL_DAYS || 30),
  bcryptRounds: Number(env.BCRYPT_ROUNDS || (isTest ? 4 : 12)),
  // 32-byte key (hex) used to encrypt stored Instagram tokens.
  tokenKey: required("TOKEN_ENCRYPTION_KEY", "0".repeat(64)),
  rateLimit: {
    windowMs: 15 * 60 * 1000,
    max: Number(env.RATE_LIMIT_MAX || (isTest ? 10000 : 300)),
    authMax: Number(env.AUTH_RATE_LIMIT_MAX || (isTest ? 10000 : 20)),
  },
  uploads: {
    dir: path.resolve(env.UPLOAD_DIR || path.join(__dirname, "..", "uploads")),
    maxBytes: Number(env.UPLOAD_MAX_BYTES || 2 * 1024 * 1024),
  },
  holdMinutes: Number(env.HOLD_MINUTES || 15),
  schedulerIntervalMs: Number(env.SCHEDULER_INTERVAL_MS || 30000),
  vapid: {
    publicKey: env.VAPID_PUBLIC_KEY || "",
    privateKey: env.VAPID_PRIVATE_KEY || "",
    subject: env.VAPID_SUBJECT || "mailto:hello@thryft.example",
  },
  mail: {
    host: env.SMTP_HOST || "",
    port: Number(env.SMTP_PORT || 587),
    user: env.SMTP_USER || "",
    pass: env.SMTP_PASS || "",
    from: env.MAIL_FROM || "Thryft <drops@thryft.example>",
  },
  appUrl: env.APP_URL || "http://localhost:5173",
  instagram: {
    graphUrl: env.INSTAGRAM_GRAPH_URL || "https://graph.instagram.com/v21.0",
  },
  cities: ["Pune", "Mumbai"],
};

module.exports = config;
