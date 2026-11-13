// @ts-check
// The developer's tuning panel for the 3D scene's light and shade: on only
// with ?tune3d (or localStorage.tune3d), and its saved values used only then.
const { test, expect } = require("@playwright/test");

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

// Software rendering can take seconds to draw a frame
test.describe.configure({ timeout: 180000 });

const OVERRIDE = { ambient: 0.55, keyLamp: 2, stackStrength: 0.25 };

// Opens the app at `path` with OVERRIDE saved as the panel's values, in 3D,
// and finds the scene's component as window.__boardScene. False without
// WebGL.
const open = async (page, path) => {
  await page.addInitScript((values) => {
    localStorage.setItem("tune3d-values", JSON.stringify(values));
  }, OVERRIDE);
  await page.goto(path, { timeout: 120000 });
  await page.waitForFunction(
    () => window.app && window.app.$store && window.app.$game,
    null,
    { timeout: 120000 }
  );
  if (
    !(await page.evaluate(() =>
      Boolean(document.createElement("canvas").getContext("webgl2"))
    ))
  ) {
    return false;
  }
  await page.evaluate(() => {
    const r = window.app.$settingsRegistry;
    return r.setValue(window.app.$store.dispatch, r.byId("ui:board3D"), "3d");
  });
  await expect(page.locator(".board-space.board-scene")).toHaveCount(1, {
    timeout: 60000,
  });
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const walk = (vm) =>
            vm.$options.name === "BoardScene"
              ? vm
              : vm.$children.map(walk).find(Boolean);
          const vm = walk(window.app);
          window.__boardScene = vm;
          return Boolean(vm && vm.scene && vm.scene.stats().frames);
        }),
      { timeout: 60000 }
    )
    .toBe(true);
  return true;
};
const tuning = (page) =>
  page.evaluate(() => window.__boardScene.scene.tuning());
const tuneChunk = (page) =>
  page.evaluate(
    () =>
      performance
        .getEntriesByType("resource")
        .filter((entry) => /tune3d/.test(entry.name)).length
  );

test("with ?tune3d the saved values light the scene, and the panel sets them", async ({
  page,
}) => {
  test.skip(!(await open(page, "/?tune3d")), "no WebGL");
  const panel = page.locator(".scene-tuning");
  await expect(panel).toBeVisible({ timeout: 30000 });
  const values = await tuning(page);
  expect(values.ambient).toBeCloseTo(0.55, 5);
  expect(values.keyLamp).toBeCloseTo(2, 5);
  expect(values.stackStrength).toBeCloseTo(0.25, 5);
  // The rest as they were
  expect(values.fillLamps).toBeCloseTo(0.569, 5);
  expect(values.shadowStrength).toBe(1);
  // The numbers shown
  await expect(panel).toContainText("0.55");
  expect(await tuneChunk(page)).toBeGreaterThan(0);

  // A slider applies at once, draws one frame, and is saved
  const frames = () =>
    page.evaluate(() => window.__boardScene.scene.stats().frames);
  await expect.poll(frames, { timeout: 30000 }).toBeGreaterThan(0);
  // At rest
  let before = await frames();
  await expect
    .poll(
      async () => {
        const now = await frames();
        const still = now === before;
        before = now;
        return still;
      },
      { timeout: 30000, intervals: [1000] }
    )
    .toBe(true);
  await panel.locator('input[name="contactStrength"]').evaluate((input) => {
    input.value = "0.2";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect((await tuning(page)).contactStrength).toBeCloseTo(0.2, 5);
  await expect.poll(frames, { timeout: 30000 }).toBe(before + 1);
  await page.waitForTimeout(1000);
  expect(await frames()).toBe(before + 1);
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem("tune3d-values")))
  ).toEqual({ ...OVERRIDE, contactStrength: 0.2 });

  // Collapsed, it keeps only its heading
  await panel.locator(".scene-tuning-toggle").click();
  await expect(panel.locator(".scene-tuning-body")).toBeHidden();

  // Reset: the defaults, and nothing saved
  await panel.locator(".scene-tuning-toggle").click();
  await panel.locator(".scene-tuning-reset").click();
  const reset = await tuning(page);
  expect(reset.ambient).toBeCloseTo(0.2, 5);
  expect(reset.contactStrength).toBeCloseTo(0.07, 5);
  expect(await page.evaluate(() => localStorage.getItem("tune3d-values"))).toBe(
    null
  );
});

test("without the flag the saved values are ignored and there is no panel", async ({
  page,
}) => {
  test.skip(!(await open(page, "/")), "no WebGL");
  const values = await tuning(page);
  expect(values.ambient).toBeCloseTo(0.2, 5);
  expect(values.keyLamp).toBeCloseTo(1.32, 5);
  expect(values.stackStrength).toBeCloseTo(0.6, 5);
  await page.waitForTimeout(1000);
  await expect(page.locator(".scene-tuning")).toHaveCount(0);
  // Its code isn't fetched
  expect(await tuneChunk(page)).toBe(0);
});
