import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  workers: 1,
  timeout: 90000,
  expect: { timeout: 30000 },
  use: { permissions: ["clipboard-read", "clipboard-write"] },
  webServer: [
    {
      command: "node server/index.js",
      url: "http://127.0.0.1:4391",
      env: {
        PORT: "4391",
        DATABASE_URL: "",
        QUERYLENS_DATA_DIR: "test-results/server",
      },
    },
    {
      command:
        "npx --no-install vite preview --mode demo --host 127.0.0.1 --port 4392 --strictPort",
      url: "http://127.0.0.1:4392",
    },
  ],
  projects: [
    { name: "local", use: { baseURL: "http://127.0.0.1:4391" } },
    { name: "static", use: { baseURL: "http://127.0.0.1:4392" } },
  ],
});
