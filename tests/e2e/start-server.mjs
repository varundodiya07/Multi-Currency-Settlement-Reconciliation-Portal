import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

for (const rel of [".local-data/e2e-pgdata", ".local-data/e2e-storage"]) {
  const full = path.join(process.cwd(), rel);
  if (fs.existsSync(full)) {
    fs.rmSync(full, { recursive: true, force: true });
  }
}

const child = spawn(
  process.execPath,
  ["node_modules/next/dist/bin/next", "start", "-p", "3100", "-H", "127.0.0.1"],
  { stdio: "inherit", env: process.env }
);

const shutdown = (sig) => {
  if (!child.killed) {
    child.kill(sig);
  }
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

child.on("exit", (code) => {
  process.exit(code ?? 0);
});
