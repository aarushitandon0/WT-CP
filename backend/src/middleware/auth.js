const { pool } = require("../db/pool");
const tokens = require("../data/tokens");
const { verifyAccessToken } = require("../services/tokenService");
const { unauthorized, forbidden } = require("../utils/errors");

function bearer(req) {
  const header = req.get("authorization") || "";
  const [scheme, token] = header.split(" ");
  return scheme?.toLowerCase() === "bearer" && token ? token : null;
}

// A valid signature is not enough: the session the token was issued for must
// still be live (not signed out or revoked from another device). The role is
// read fresh from the database so admin role changes apply immediately.
async function resolve(token) {
  const claims = verifyAccessToken(token);
  if (!claims.sid) throw unauthorized("Session expired. Please sign in again.");
  const role = await tokens.activeSessionRole(pool, claims.sid, claims.id);
  if (!role) throw unauthorized("Session ended. Please sign in again.");
  return { ...claims, role };
}

// Requires a valid access token; sets req.user = { id, role, sid }.
async function authenticate(req, _res, next) {
  const token = bearer(req);
  if (!token) return next(unauthorized());
  try {
    req.user = await resolve(token);
    next();
  } catch (error) {
    next(error);
  }
}

// Uses the token when present, but lets anonymous requests through.
async function optionalAuth(req, _res, next) {
  const token = bearer(req);
  if (!token) return next();
  try {
    req.user = await resolve(token);
    next();
  } catch (error) {
    next(error);
  }
}

// Role-based access control. Admins pass every role check.
function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    if (req.user.role !== "admin" && !roles.includes(req.user.role))
      return next(forbidden(`This action needs a ${roles.join(" or ")} account.`));
    next();
  };
}

module.exports = { authenticate, optionalAuth, requireRole };
