const fs = require("fs");
const http = require("http");
const https = require("https");
const config = require("./config");
const { createApp } = require("./app");
const { pool, applySchema } = require("./db/pool");
const scheduler = require("./jobs/scheduler");

async function main() {
  await applySchema();
  const app = createApp();

  // Serve HTTPS directly when a key/cert pair is configured. In production on
  // Render/Railway, TLS is terminated by the platform and TRUST_PROXY is set.
  const { keyFile, certFile } = config.https;
  const server =
    keyFile && certFile
      ? https.createServer({ key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) }, app)
      : http.createServer(app);

  server.listen(config.port, () => {
    const scheme = keyFile && certFile ? "https" : "http";
    console.log(`Thryft API listening on ${scheme}://localhost:${config.port}`);
  });
  const stopScheduler = scheduler.start();

  const shutdown = () => {
    stopScheduler();
    server.close(() => pool.end().then(() => process.exit(0)));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  console.error("Failed to start:", error.message);
  process.exit(1);
});
