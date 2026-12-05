const config = require("../config");

// Origins allowed to call the API with credentials. In development any
// localhost port is allowed (Vite may pick 5174, 4173…).
function isAllowedOrigin(origin) {
  return (
    config.corsOrigins.includes(origin) ||
    (!config.isProd && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin))
  );
}

module.exports = { isAllowedOrigin };
