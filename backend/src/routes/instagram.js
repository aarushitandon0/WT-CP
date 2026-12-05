const express = require("express");
const config = require("../config");
const instagram = require("../services/instagramService");
const { authLimiter } = require("../middleware/rateLimit");
const { AppError } = require("../utils/errors");

// Public endpoints that Instagram (not the SPA) calls:
//   GET  /callback       the seller's browser returns here after approving access
//   POST /deauthorize    the seller removed the app on Instagram
//   POST /data-deletion  the seller asked for their Instagram data to be deleted
//   GET  /data-deletion  status page for a deletion confirmation code
const router = express.Router();
router.use(express.urlencoded({ extended: false, limit: "20kb" }));

const STATE_COOKIE = "thryft_igs";
// Lax, so the cookie comes back on the top-level redirect from instagram.com.
const stateCookieOptions = () => ({
  httpOnly: true,
  secure: config.isProd || config.cookieSameSite === "none",
  sameSite: config.cookieSameSite === "none" ? "none" : "lax",
  path: "/api/instagram",
});

function setStateCookie(res, state, maxAge) {
  res.cookie(STATE_COOKIE, state, { ...stateCookieOptions(), maxAge });
}

// Where the browser lands afterwards: the seller's store settings page.
function backToApp(res, params) {
  res.redirect(303, `${config.appUrl}/#/storefront?${new URLSearchParams(params)}`);
}

router.get("/callback", authLimiter, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const cookieState = req.cookies?.[STATE_COOKIE];
  res.clearCookie(STATE_COOKIE, stateCookieOptions());
  const q = req.query;
  const text = (v, max) => (typeof v === "string" ? v.slice(0, max) : undefined);
  // The seller pressed "Cancel" on Instagram.
  if (q.error)
    return backToApp(res, {
      instagram: "error",
      message: text(q.error_description, 200) || "Instagram access was not granted.",
    });
  try {
    const { handle } = await instagram.completeAuthorization({
      code: text(q.code, 2000),
      state: text(q.state, 200),
      cookieState,
    });
    backToApp(res, { instagram: "connected", handle: handle || "" });
  } catch (error) {
    // Only messages written for people are shown; anything else is logged.
    if (!(error instanceof AppError) && !config.isTest) console.error("[instagram] callback failed:", error);
    backToApp(res, {
      instagram: "error",
      message: error instanceof AppError ? error.message : "Instagram could not be connected. Try again.",
    });
  }
});

router.post("/deauthorize", async (req, res) => {
  await instagram.deauthorize(req.body?.signed_request);
  res.json({ success: true });
});

router.post("/data-deletion", async (req, res) => {
  res.json(await instagram.deleteData(req.body?.signed_request));
});

router.get("/data-deletion", (req, res) => {
  const result = instagram.deletionStatus(typeof req.query.code === "string" ? req.query.code : "");
  if (!result)
    return res.status(404).json({ error: { code: "not_found", message: "Unknown confirmation code." } });
  res.json({ confirmationCode: req.query.code, ...result });
});

module.exports = router;
module.exports.setStateCookie = setStateCookie;
