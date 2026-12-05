// Runs a real PostgreSQL server for local development without installing it.
// Data persists in backend/.pgdata. Leave this running in its own terminal.
const path = require("path");
const fs = require("fs");

const PORT = Number(process.env.LOCAL_PG_PORT || 54328);
const DIR = path.join(__dirname, "..", ".pgdata");

async function main() {
  const { default: EmbeddedPostgres } = await import("embedded-postgres");
  const fresh = !fs.existsSync(path.join(DIR, "PG_VERSION"));
  const pg = new EmbeddedPostgres({
    databaseDir: DIR,
    user: "postgres",
    password: "postgres",
    port: PORT,
    persistent: true,
    // Windows defaults to a legacy codepage; listings need UTF-8 (₹, accents).
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    onLog: () => {},
  });
  if (fresh) await pg.initialise();
  await pg.start();
  if (fresh) await pg.createDatabase("thryft");
  console.log(`PostgreSQL running: postgres://postgres:postgres@localhost:${PORT}/thryft`);
  console.log("Press Ctrl+C to stop.");
  const stop = async () => {
    await pg.stop();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
