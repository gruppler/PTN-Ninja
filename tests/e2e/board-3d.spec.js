// @ts-check
const { test, expect, openApp } = require("./helpers");

// Tests that need a WebGL context skip where there is none. Where headless
// Chromium only has software rendering, WEBGL_ARGS="--use-angle=gl" runs them
// on the GPU.
if (process.env.WEBGL_ARGS) {
  test.use({
    launchOptions: async ({ launchOptions }, use) =>
      use({
        ...launchOptions,
        args: [
          ...(launchOptions.args || []),
          ...process.env.WEBGL_ARGS.split(" "),
        ],
      }),
  });
}

const setUI = (page, key, value) =>
  page.evaluate(
    ([key, value]) => window.app.$store.dispatch("ui/SET_UI", [key, value]),
    [key, value]
  );
const sceneRequests = (page) =>
  page.evaluate(
    () =>
      performance
        .getEntriesByType("resource")
        .filter((entry) => /scene3d/.test(entry.name)).length
  );

test.afterEach(async ({ page }) => {
  await setUI(page, "board3D", false);
  await setUI(page, "board25D", false);
});

test("the scene's code isn't fetched until it's asked for", async ({
  page,
}) => {
  await setUI(page, "board3D", false);
  await openApp(page); // a fresh document, in 2D
  expect(await sceneRequests(page)).toBe(0);
  expect(
    await page.evaluate(
      async () => (await window.app.$scene3d()).THREE_REVISION
    )
  ).toBe("187");
  expect(await sceneRequests(page)).toBeGreaterThan(0);
});
