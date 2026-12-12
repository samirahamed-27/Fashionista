import "../src/config/env.js";
import { createPgPool, runSqlMigrations } from "../src/db/pool.js";

async function main() {
  const pool = createPgPool();
  try {
    const applied = await runSqlMigrations(pool);
    console.log("Applied migrations:", applied.join(", "));
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
