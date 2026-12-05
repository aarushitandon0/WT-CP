import fs from "fs";
import path from "path";

export default async function globalTeardown() {
  if (globalThis.__THRYFT_PG__) await globalThis.__THRYFT_PG__.stop();
  const uploads = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, "$1")), ".uploads");
  fs.rmSync(uploads, { recursive: true, force: true });
}
