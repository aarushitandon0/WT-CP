// Integration tests run against a real PostgreSQL. If TEST_DATABASE_URL is set
// it is used as-is; otherwise a throwaway embedded server is started on 54329.
import fs from "fs";
import os from "os";
import path from "path";
import pg from "pg";

const SCHEMA = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, "$1")), "..", "src", "db", "schema.sql");

export default async function globalSetup() {
  let url = process.env.TEST_DATABASE_URL;
  if (!url) {
    const { default: EmbeddedPostgres } = await import("embedded-postgres");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "thryft-test-pg-"));
    const server = new EmbeddedPostgres({
      databaseDir: dir,
      user: "postgres",
      password: "postgres",
      port: 54329,
      persistent: false,
      initdbFlags: ["--encoding=UTF8", "--locale=C"],
      onLog: () => {},
    });
    await server.initialise();
    await server.start();
    await server.createDatabase("thryft_test");
    globalThis.__THRYFT_PG__ = server;
    url = "postgres://postgres:postgres@localhost:54329/thryft_test";
    process.env.TEST_DATABASE_URL = url;
  }
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query(fs.readFileSync(SCHEMA, "utf8"));
  await client.end();
}
