const { Router } = require("express");
const config = require("../config");
const auth = require("../services/authService");
const { validate } = require("../middleware/validate");
const { authenticate } = require("../middleware/auth");
const { authLimiter } = require("../middleware/rateLimit");
const { isAllowedOrigin } = require("../utils/origin");
const { forbidden } = require("../utils/errors");
const s = require("../validation/schemas");
const { z } = require("zod");

const router = Router();
const COOKIE = "thryft_rt";

// The refresh token lives in an httpOnly cookie scoped to /api/auth, so page
// scripts cannot read it and it is never sent to the rest of the API. It is
// also returned in the body for API clients such as Postman that do not keep
// cookies. The access token is short-lived and kept in memory by the SPA.
const cookieOptions = () => ({
  httpOnly: true,
  secure: config.isProd || config.cookieSameSite === "none",
  sameSite: config.cookieSameSite,
  path: "/api/auth",
});

function sendSession(res, session, status = 200) {
  res.cookie(COOKIE, session.refreshToken, { ...cookieOptions(), expires: session.refreshExpiresAt });
  res.status(status).json({
    user: session.user,
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    sessionId: session.sessionId,
    refreshExpiresAt: session.refreshExpiresAt,
  });
}

const clearSession = (res) => res.clearCookie(COOKIE, cookieOptions());

// Responses here carry credentials; never let a proxy or the browser cache them.
router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

// CSRF defence for endpoints that act on the cookie alone. Browsers always
// send Origin on cross-origin POSTs; a request from a site that is not on the
// allow-list is refused before the cookie is used. (Non-browser clients such
// as Postman send no Origin and are unaffected.)
function sameOriginOnly(req, _res, next) {
  const origin = req.get("origin");
  if (origin && !isAllowedOrigin(origin)) return next(forbidden("Request origin not allowed."));
  next();
}

const device = (req) => ({ userAgent: req.get("user-agent") || null, ip: req.ip || null });

// An explicitly sent token wins over the cookie.
const presented = (req) => req.valid?.body?.refreshToken || req.cookies?.[COOKIE];

router.post("/register", authLimiter, sameOriginOnly, validate({ body: s.register }), async (req, res) => {
  sendSession(res, await auth.register(req.valid.body, device(req)), 201);
});

router.post("/login", authLimiter, sameOriginOnly, validate({ body: s.login }), async (req, res) => {
  sendSession(res, await auth.login(req.valid.body, device(req)));
});

router.post("/refresh", authLimiter, sameOriginOnly, validate({ body: s.refresh }), async (req, res) => {
  try {
    sendSession(res, await auth.refresh(presented(req), device(req)));
  } catch (error) {
    clearSession(res);
    throw error;
  }
});

router.post("/logout", sameOriginOnly, validate({ body: s.refresh }), async (req, res) => {
  await auth.logout(presented(req));
  clearSession(res);
  res.status(204).end();
});

router.get("/me", authenticate, async (req, res) => {
  res.json({ user: await auth.me(req.user.id) });
});

// ── Session management: one entry per signed-in device ──
router.get("/sessions", authenticate, async (req, res) => {
  res.json(await auth.sessions(req.user));
});

router.delete(
  "/sessions/:id",
  authenticate,
  validate({ params: z.object({ id: z.uuid() }) }),
  async (req, res) => {
    const { current } = await auth.revokeSession(req.user, req.valid.params.id);
    if (current) clearSession(res);
    res.status(204).end();
  },
);

// Sign out everywhere ({ keepCurrent: true } = everywhere else).
router.post("/logout-all", authenticate, validate({ body: s.logoutAll }), async (req, res) => {
  await auth.revokeAll(req.user, req.valid.body);
  if (!req.valid.body.keepCurrent) clearSession(res);
  res.status(204).end();
});

router.post("/password", authLimiter, authenticate, validate({ body: s.passwordChange }), async (req, res) => {
  await auth.changePassword(req.user, req.valid.body);
  res.status(204).end();
});

// ── Email verification and password reset ──
router.post("/verify-email", authLimiter, sameOriginOnly, validate({ body: s.emailToken }), async (req, res) => {
  res.json(await auth.verifyEmail(req.valid.body.token));
});

router.post("/verify-email/resend", authLimiter, authenticate, async (req, res) => {
  await auth.resendVerification(req.user);
  res.status(202).json({ sent: true });
});

// Same answer whether or not the address has an account.
router.post("/password/forgot", authLimiter, sameOriginOnly, validate({ body: s.passwordForgot }), async (req, res) => {
  await auth.forgotPassword(req.valid.body.email);
  res.status(202).json({ sent: true });
});

router.post("/password/reset", authLimiter, sameOriginOnly, validate({ body: s.passwordReset }), async (req, res) => {
  await auth.resetPassword(req.valid.body);
  clearSession(res);
  res.status(204).end();
});

module.exports = router;
