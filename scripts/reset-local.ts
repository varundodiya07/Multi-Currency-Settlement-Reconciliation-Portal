import fs from "node:fs";
import path from "node:path";
import { getLocalPg, resetLocalPgForTests } from "../src/lib/server/local-pg";

async function main() {
  process.env.LOCAL_DEV_DB = "1";
  await resetLocalPgForTests();
  const storageDir = process.env.LOCAL_STORAGE_DIR || ".local-data/storage";
  const resolvedStorage = path.isAbsolute(storageDir)
    ? storageDir
    : path.join(process.cwd(), storageDir);
  if (fs.existsSync(resolvedStorage)) {
    fs.rmSync(resolvedStorage, { recursive: true, force: true });
  }
  const db = await getLocalPg();
  const seedSql = fs.readFileSync(path.join(process.cwd(), "supabase/seed_dev.sql"), "utf8");
  await db.exec(seedSql);
  console.log("Local PostgreSQL reset and synthetic dev seed applied.");
  await db.close();
}

main().catch((err) => {
  console.error("Failed to reset local database:", err);
  process.exit(1);
});
