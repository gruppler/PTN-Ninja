// @ts-check
// The readout of the measures that size the page against the on-screen
// keyboard (components/general/ViewportDebug.vue): shown with ?vvdebug only.
const { test, expect } = require("@playwright/test");

const open = async (page, path) => {
  await page.goto(path, { timeout: 120000 });
  await page.waitForFunction(
    () => window.app && window.app.$store && window.app.$game,
    null,
    { timeout: 120000 }
  );
};

test("the viewport readout is absent without ?vvdebug", async ({ page }) => {
  await open(page, "/");
  await expect(page.locator('[data-test="vvdebug"]')).toHaveCount(0);
});

test("the viewport readout shows the viewport's measures with ?vvdebug", async ({
  page,
}) => {
  await open(page, "/?vvdebug");
  const readout = page.locator('[data-test="vvdebug"]');
  await expect(readout).toHaveCount(1);
  await expect(readout).toContainText(
    `innerHeight: ${await page.evaluate(() => window.innerHeight)}px`
  );
  await expect(readout).toContainText("100dvh:");
  await expect(readout).toContainText("dialog inner: none");
  // Over everything, and never in the way
  expect(
    await readout.evaluate((el) => {
      const style = getComputedStyle(el);
      return [style.position, style.pointerEvents];
    })
  ).toEqual(["fixed", "none"]);
  // A change of the window's size is read
  await page.setViewportSize({ width: 800, height: 500 });
  await expect(readout).toContainText("innerHeight: 500px");
});
