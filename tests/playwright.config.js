// @ts-check
const { defineConfig, devices } = require("@playwright/test");

/**
 * @see https://playwright.dev/docs/test-configuration
 */
module.exports = defineConfig({
  testDir: "./e2e",
  testIgnore: "**/e2e-online/**",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: "html",
  use: {
    baseURL: process.env.BASE_URL || "http://localhost:8081",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    // Draw with the graphics card. By default the browser draws in software,
    // which is too slow for some of the 3D board's tests on a busy computer.
    ...(process.env.GPU
      ? {
          launchOptions: {
            args: ["--use-angle=gl", "--ignore-gpu-blocklist"],
          },
        }
      : {}),
  },

  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],

  webServer: {
    command: "yarn dev",
    url: process.env.BASE_URL || "http://localhost:8081",
    reuseExistingServer: !process.env.CI,
    timeout: 120 * 1000,
    cwd: "..",
  },
});
