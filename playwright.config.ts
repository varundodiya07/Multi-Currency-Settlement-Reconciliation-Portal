import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 360_000,
  expect: {
    timeout: 15_000,
  },
  use: {
    baseURL: "http://127.0.0.1:3100",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    channel: "chrome",
    headless: true,
  },
  projects: [
    {
      name: "chromium-desktop",
      use: {
        ...devices["Desktop Chrome"],
        channel: "chrome",
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
  webServer: {
    command: "node tests/e2e/start-server.mjs",
    url: "http://127.0.0.1:3100/setup",
    timeout: 120_000,
    reuseExistingServer: false,
    env: {
      NEXT_DIST_DIR: ".next-e2e",
      LOCAL_DEV_DB: "1",
      LOCAL_DB_DIR: ".local-data/e2e-pgdata",
      LOCAL_STORAGE_DIR: ".local-data/e2e-storage",
      LOCAL_AUTH_SECRET: "playwright-local-test-secret-at-least-32-chars",
      APP_DEFAULT_TIMEZONE: "Asia/Kolkata",
      NEXT_PUBLIC_RUNTIME_MODE: "local",
      INITIAL_SETUP_TOKEN: "",
    },
  },
});
