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

const appUrl = (env.APP_URL || "http://localhost:5173").replace(/\/+$/, "");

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
  appUrl,
  // Lifetimes of the single-use links sent by email.
  emailTokens: {
    verifyHours: Number(env.VERIFY_EMAIL_TTL_HOURS || 48),
    resetMinutes: Number(env.RESET_PASSWORD_TTL_MINUTES || 30),
  },
  instagram: {
    graphUrl: env.INSTAGRAM_GRAPH_URL || "https://graph.instagram.com/v21.0",
    // Instagram API with Instagram Login. Without an app id and secret the
    // OAuth button is hidden and only a pasted developer token can be used.
    appId: env.INSTAGRAM_APP_ID || "",
    appSecret: env.INSTAGRAM_APP_SECRET || "",
    // Must match a redirect URI registered for the app. The Vite dev server
    // proxies /api, so the default works locally.
    redirectUri: env.INSTAGRAM_REDIRECT_URI || appUrl + "/api/instagram/callback",
    authorizeUrl: env.INSTAGRAM_AUTHORIZE_URL || "https://www.instagram.com/oauth/authorize",
    tokenUrl: env.INSTAGRAM_TOKEN_URL || "https://api.instagram.com/oauth/access_token",
    scope: "instagram_business_basic",
    // Scheduled import for stores that turn it on, and how often the
    // token refresh and import job runs.
    syncHours: Number(env.INSTAGRAM_SYNC_HOURS || 6),
    maintenanceMs: Number(env.INSTAGRAM_MAINTENANCE_MS || 60 * 60 * 1000),
    // Pages of 25 posts read per import (the first import goes furthest back).
    maxPages: Number(env.INSTAGRAM_MAX_PAGES || 8),
  },
  cities: ["Pune", "Mumbai"],
};

module.exports = config;
