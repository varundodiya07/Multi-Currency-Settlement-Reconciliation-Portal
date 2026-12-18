import fs from "node:fs";
import path from "node:path";
import { getLocalPg } from "../src/lib/server/local-pg";

async function main() {
  process.env.LOCAL_DEV_DB = "1";
  const db = await getLocalPg();
  const seedSql = fs.readFileSync(path.join(process.cwd(), "supabase/seed_dev.sql"), "utf8");
  await db.exec(seedSql);
  console.log("Synthetic development seed applied to local PostgreSQL.");
  await db.close();
}

main().catch((err) => {
  console.error("Failed to seed local database:", err);
  process.exit(1);
});
