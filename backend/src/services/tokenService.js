const jwt = require("jsonwebtoken");
const config = require("../config");
const { unauthorized } = require("../utils/errors");

// `sid` is the session (refresh-token family) the access token belongs to, so
// revoking a session also stops its outstanding access tokens.
function signAccessToken(user, sessionId) {
  return jwt.sign({ role: user.role, ...(sessionId && { sid: sessionId }) }, config.jwt.secret, {
    subject: user.id,
    expiresIn: config.jwt.accessTtl,
    issuer: config.jwt.issuer,
    algorithm: "HS256",
  });
}

function verifyAccessToken(token) {
  try {
    const payload = jwt.verify(token, config.jwt.secret, {
      issuer: config.jwt.issuer,
      algorithms: ["HS256"],
    });
    return { id: payload.sub, role: payload.role, ...(payload.sid && { sid: payload.sid }) };
  } catch (error) {
    throw unauthorized(
      error.name === "TokenExpiredError"
        ? "Access token expired."
        : "Invalid access token.",
    );
  }
}

module.exports = { signAccessToken, verifyAccessToken };
