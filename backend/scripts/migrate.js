const { pool, applySchema } = require("../src/db/pool");

applySchema()
  .then(() => console.log("Schema applied."))
  .catch((e) => {
    console.error("Migration failed:", e.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
