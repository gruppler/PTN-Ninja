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
// The light and shade Craig tuned with this panel (2026-11-25), as its Copy
// gives them: the scene's defaults
const TUNED = {
  ambient: 0.7,
  environment: 0.3,
  keyLamp: 8,
  fillLamps: 1,
  lampSoftness: 1,
  shadowStrength: 1,
  shadowRadius: 4,
  contactStrength: 1,
  contactSpread: 0.04,
  contactFeather: 0.15,
  stackStrength: 1,
  stackReach: 0.03,
  stackFeather: 0.04,
  edgeBand: 0.05,
  glassReflection: 2,
  glassShine: 1,
  // Task 21's prototypes, each off
  reliefLight: 0,
  reliefElevation: 20,
  reliefAzimuth: 45,
  cavity: 0,
  // (a uniform at the old literal's value: within 1 level on at most 4
  // pixels a frame of the literal, not bit-identical; baked back in as a
  // literal once Craig picks a value)
  sheenRoughness: 0.6,
  capBoardShade: 0,
  // Wood's Contrast, live
  woodShade: 0.1,
  woodContrastMax: 2.5,
  // Task 21's sky light, off
  skyLight: 0,
  skyFocus: 2,
  // Task 23's squares' scales on their pattern's axes, not the board's
  squareScalesFollowBoard: 0,
};
// The scene's tuning is TUNED, key for key (environment is read back through
// the lights' scale, so to 5 places)
const expectTuned = (values) => {
  expect(Object.keys(values).sort()).toEqual(Object.keys(TUNED).sort());
  Object.keys(TUNED).forEach((key) =>
    expect(values[key], key).toBeCloseTo(TUNED[key], 5)
  );
};

// Opens the app at `path` with `values` (OVERRIDE unless given; null for
// none) saved as the panel's values, in 3D, and finds the scene's component
// as window.__boardScene. False without WebGL. With `auto`, the scene runs
// Auto (helpers.js pins Medium on every page it opens).
const open = async (page, path, { auto = false, values = OVERRIDE } = {}) => {
  await page.addInitScript((values) => {
    if (values) {
      localStorage.setItem("tune3d-values", JSON.stringify(values));
    } else {
      localStorage.removeItem("tune3d-values");
    }
  }, values);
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
  if (auto) {
    await page.evaluate(() => (window.__sceneTest = null));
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
  expect(values.fillLamps).toBeCloseTo(1, 5);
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
  expectTuned(await tuning(page));
  expect(await page.evaluate(() => localStorage.getItem("tune3d-values"))).toBe(
    null
  );
});

// The lamps' softness (lights.js LAMP_SOFTNESS) is one of the panel's
// values: at 0 the lamps' highlight is as sharp as three.js draws it
test("the panel sets the lamps' softness", async ({ page }) => {
  test.skip(!(await open(page, "/?tune3d")), "no WebGL");
  const panel = page.locator(".scene-tuning");
  await expect(panel).toBeVisible({ timeout: 30000 });
  await expect(panel).toContainText("Lamp softness");
  const softness = await page.evaluate(
    async () => (await window.app.$scene3d()).lights.LAMP_SOFTNESS
  );
  expect(softness).toBeGreaterThan(0);
  expect((await tuning(page)).lampSoftness).toBe(softness);
  try {
    await panel.locator('input[name="lampSoftness"]').evaluate((input) => {
      input.value = "0";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect((await tuning(page)).lampSoftness).toBe(0);
  } finally {
    await panel.locator(".scene-tuning-reset").click();
  }
  expect((await tuning(page)).lampSoftness).toBe(softness);
});

// How wide the band a border of Edge (a flat's material's) adds to a
// flat's narrow faces is, as a share of the ring's (materials.js
// EDGE_BAND), is one of the panel's values: a uniform, so a change compiles
// nothing
test("the panel sets the width of Edge's border", async ({ page }) => {
  test.skip(!(await open(page, "/?tune3d")), "no WebGL");
  const panel = page.locator(".scene-tuning");
  await expect(panel).toBeVisible({ timeout: 30000 });
  await expect(panel).toContainText("Edge border width");
  const slider = panel.locator('input[name="edgeBand"]');
  expect(
    await slider.evaluate((input) => [input.min, input.max, input.step])
  ).toEqual(["0.05", "1", "0.05"]);
  const band = TUNED.edgeBand;
  expect((await tuning(page)).edgeBand).toBe(band);
  const programs = () =>
    page.evaluate(() => window.__boardScene.scene.stats().programs);
  const before = await programs();
  try {
    await slider.evaluate((input) => {
      input.value = "0.6";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect((await tuning(page)).edgeBand).toBe(0.6);
    expect(await programs()).toBe(before);
    expect(
      await page.evaluate(() =>
        JSON.parse(localStorage.getItem("tune3d-values"))
      )
    ).toEqual({ ...OVERRIDE, edgeBand: 0.6 });
  } finally {
    await panel.locator(".scene-tuning-reset").click();
  }
  expect((await tuning(page)).edgeBand).toBe(band);
});

// Square scales follow the board (task 23): off at first; checked, the
// scene's switch is on and saved with the panel's values, compiling
// nothing; Reset turns it off
test("the panel switches the squares' scales to the board's axes", async ({
  page,
}) => {
  test.skip(!(await open(page, "/?tune3d")), "no WebGL");
  const panel = page.locator(".scene-tuning");
  await expect(panel).toBeVisible({ timeout: 30000 });
  await expect(panel).toContainText("Square scales follow the board");
  const box = panel.locator('input[name="squareScalesFollowBoard"]');
  await expect(box).not.toBeChecked();
  expect((await tuning(page)).squareScalesFollowBoard).toBe(0);
  const programs = () =>
    page.evaluate(() => window.__boardScene.scene.stats().programs);
  const before = await programs();
  try {
    await box.check();
    expect((await tuning(page)).squareScalesFollowBoard).toBe(1);
    expect(await programs()).toBe(before);
    expect(
      await page.evaluate(() =>
        JSON.parse(localStorage.getItem("tune3d-values"))
      )
    ).toEqual({ ...OVERRIDE, squareScalesFollowBoard: 1 });
  } finally {
    await panel.locator(".scene-tuning-reset").click();
  }
  await expect(box).not.toBeChecked();
  expect((await tuning(page)).squareScalesFollowBoard).toBe(0);
});

// Slow motion (2x): off at first; on, every 3D animation takes twice as
// long (board-3d-play's "slow motion doubles ..."), and nothing is saved
test("the panel's Slow motion doubles the animations for the page only", async ({
  page,
}) => {
  test.skip(!(await open(page, "/?tune3d")), "no WebGL");
  const panel = page.locator(".scene-tuning");
  await expect(panel).toBeVisible({ timeout: 30000 });
  const box = panel.locator('input[name="slowMotion"]');
  await expect(panel).toContainText("Slow motion (2x)");
  await expect(box).not.toBeChecked();
  const factor = () =>
    page.evaluate(async () =>
      (await window.app.$scene3d()).slowMotion.motionFactor()
    );
  expect(await factor()).toBe(1);
  await box.check();
  expect(await factor()).toBe(2);
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem("tune3d-values")))
  ).toEqual(OVERRIDE);
  await box.uncheck();
  expect(await factor()).toBe(1);
});

// Old motion: off at first; on, the pieces move as they did before they
// took the 2D board's curve (scene-motion's "Old motion ..."), and nothing
// is saved
test("the panel's Old motion brings back the old curves for the page only", async ({
  page,
}) => {
  test.skip(!(await open(page, "/?tune3d")), "no WebGL");
  const panel = page.locator(".scene-tuning");
  await expect(panel).toBeVisible({ timeout: 30000 });
  const box = panel.locator('input[name="oldMotion"]');
  await expect(panel).toContainText("Old motion");
  await expect(box).not.toBeChecked();
  const old = () =>
    page.evaluate(async () =>
      (await window.app.$scene3d()).motion.isOldMotion()
    );
  expect(await old()).toBe(false);
  await box.check();
  expect(await old()).toBe(true);
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem("tune3d-values")))
  ).toEqual(OVERRIDE);
  await box.uncheck();
  expect(await old()).toBe(false);
});

// Quality: the panel reads out the tier in use and Auto's last check of the
// moving frames (in ms); and "Fill shadows while moving", after Old motion,
// is on at first, and sets the scene's switch for the page only
test("the panel reads out the quality, and switches the fill shadows", async ({
  page,
}) => {
  test.skip(!(await open(page, "/?tune3d", { auto: true })), "no WebGL");
  const panel = page.locator(".scene-tuning");
  await expect(panel).toBeVisible({ timeout: 30000 });
  expect(await page.evaluate(() => window.__boardScene.autoOn)).toBe(true);
  const checks = panel.locator('input[type="checkbox"]');
  expect(
    await checks.evaluateAll((inputs) => inputs.map((input) => input.name))
  ).toEqual([
    "slowMotion",
    "oldMotion",
    "fillShadowsMoving",
    "squareScalesFollowBoard",
  ]);
  const box = panel.locator('input[name="fillShadowsMoving"]');
  await expect(panel).toContainText("Fill shadows while moving");
  await expect(box).toBeChecked();
  const fill = () =>
    page.evaluate(() => window.__boardScene.scene.fillShadowsMoving());
  expect(await fill()).toBe(true);
  await box.uncheck();
  expect(await fill()).toBe(false);
  await box.check();
  expect(await fill()).toBe(true);

  const readout = panel.locator(".scene-tuning-quality");
  // The tier asked for, and the tier drawn
  await expect(readout).toContainText(
    /^Quality (low|medium|high), drawn (low|medium|high) · /
  );
  // Moves from the reserve, until a check has measured them
  for (const ply of ["a1", "e5", "a2", "e4", "a3", "e3"]) {
    await page.evaluate(
      (ply) => window.app.$store.dispatch("game/INSERT_PLY", ply),
      ply
    );
    await expect
      .poll(
        () => page.evaluate(() => window.__boardScene.scene.stats().moving),
        { timeout: 30000 }
      )
      .toBe(0);
    if (/median \d/.test(await readout.innerText())) break;
  }
  await expect(readout).toHaveText(
    /^Quality (low|medium|high), drawn (low|medium|high) · moving median \d+\.\d, p75 \d+\.\d, period \d+\.\d · /,
    { timeout: 30000 }
  );
});

test("without the flag the saved values are ignored and there is no panel", async ({
  page,
}) => {
  test.skip(!(await open(page, "/")), "no WebGL");
  expectTuned(await tuning(page));
  await page.waitForTimeout(1000);
  await expect(page.locator(".scene-tuning")).toHaveCount(0);
  // Its code isn't fetched
  expect(await tuneChunk(page)).toBe(0);
});

// With nothing saved, the scene draws with the values Craig tuned, exactly as
// the panel does with them imported: Import of them changes nothing and
// saves nothing, and Reset comes back to them
test("with nothing saved the scene is lit as the panel's tuned values", async ({
  page,
}) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: "http://localhost:8083",
  });
  test.skip(!(await open(page, "/?tune3d", { values: null })), "no WebGL");
  const panel = page.locator(".scene-tuning");
  await expect(panel).toBeVisible({ timeout: 30000 });
  const stored = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem("tune3d-values")));
  expectTuned(await tuning(page));
  expect(await stored()).toBe(null);

  await page.evaluate(
    (values) => navigator.clipboard.writeText(JSON.stringify(values)),
    TUNED
  );
  await panel.locator(".scene-tuning-import").click();
  await expect(panel.locator(".scene-tuning-message")).toContainText(
    `Imported ${Object.keys(TUNED).length} values`
  );
  expectTuned(await tuning(page));
  // Nothing differs from the defaults, so nothing is kept
  expect(await stored()).toBe(null);
  // Copy gives every value, the prototypes' among them
  await panel.locator(".scene-tuning-copy").click();
  await expect(panel.locator(".scene-tuning-copy")).toHaveText("Copied");
  expectTuned(
    JSON.parse(await page.evaluate(() => navigator.clipboard.readText()))
  );

  await panel.locator('input[name="contactStrength"]').evaluate((input) => {
    input.value = "0.2";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(await stored()).toEqual({ contactStrength: 0.2 });
  await panel.locator(".scene-tuning-reset").click();
  expectTuned(await tuning(page));
  expect(await stored()).toBe(null);
});

test("Import takes values from the clipboard, or from a pasted box", async ({
  page,
}) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: "http://localhost:8083",
  });
  test.skip(!(await open(page, "/?tune3d")), "no WebGL");
  const panel = page.locator(".scene-tuning");
  await expect(panel).toBeVisible({ timeout: 30000 });
  const stored = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem("tune3d-values")));

  // From the clipboard: unknown keys left out, numbers kept to each slider
  await page.evaluate(() =>
    navigator.clipboard.writeText(
      JSON.stringify({ ambient: 0.4, keyLamp: 99, shadowRadius: -2, x: 1 })
    )
  );
  await panel.locator(".scene-tuning-import").click();
  await expect(panel.locator(".scene-tuning-message")).toContainText(
    "Imported 3 values"
  );
  let values = await tuning(page);
  expect(values.ambient).toBeCloseTo(0.4, 5);
  expect(values.keyLamp).toBeCloseTo(16, 5);
  expect(values.shadowRadius).toBe(0);
  expect(values.stackStrength).toBeCloseTo(0.25, 5);
  expect(await stored()).toEqual({
    ambient: 0.4,
    keyLamp: 16,
    shadowRadius: 0,
    stackStrength: 0.25,
  });

  // Where the clipboard can't be read, a box to paste into
  await page.evaluate(() => {
    navigator.clipboard.readText = () =>
      Promise.reject(new Error("not allowed"));
  });
  await panel.locator(".scene-tuning-import").click();
  const box = panel.locator(".scene-tuning-paste textarea");
  await expect(box).toBeVisible();
  // Bad JSON says so and changes nothing
  await box.fill("{ambient: 1");
  await panel.locator(".scene-tuning-apply").click();
  await expect(panel.locator(".scene-tuning-message")).toContainText(
    "Not tuning values"
  );
  expect((await tuning(page)).ambient).toBeCloseTo(0.4, 5);
  await box.fill(JSON.stringify({ ambient: 0.75 }));
  await panel.locator(".scene-tuning-apply").click();
  await expect(box).toHaveCount(0);
  values = await tuning(page);
  expect(values.ambient).toBeCloseTo(0.75, 5);
  expect((await stored()).ambient).toBe(0.75);
});

test("presses, wheels and keys in the panel don't reach the board", async ({
  page,
}) => {
  test.skip(!(await open(page, "/?tune3d")), "no WebGL");
  const panel = page.locator(".scene-tuning");
  await expect(panel).toBeVisible({ timeout: 30000 });
  const reached = await page.evaluate(() => {
    const seen = [];
    // As the board listens: on an ancestor of the panel, capturing
    const space = document.querySelector(".board-space").parentNode;
    const types = ["pointerdown", "mousedown", "touchstart", "wheel"];
    types.forEach((type) =>
      space.addEventListener(type, () => seen.push(type), { capture: true })
    );
    const target = document.querySelector(
      '.scene-tuning input[name="ambient"]'
    );
    target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    target.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
    // Outside the panel, it does
    document
      .querySelector(".board-space")
      .dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    return seen;
  });
  expect(reached).toEqual(["mousedown"]);
});

test("on a phone the panel's heading is above the board's buttons, and folds it", async ({
  page,
}) => {
  const size = page.viewportSize();
  let drawers = null;
  await page.setViewportSize({ width: 412, height: 839 });
  try {
    test.skip(!(await open(page, "/?tune3d")), "no WebGL");
    const panel = page.locator(".scene-tuning");
    await expect(panel).toBeVisible({ timeout: 30000 });
    // (the side panels lie over the whole page at this width)
    drawers = await page.evaluate(async () => {
      const { state, dispatch } = window.app.$store;
      const was = { showPTN: state.ui.showPTN, showText: state.ui.showText };
      await dispatch("ui/SET_UI", ["showPTN", false]);
      await dispatch("ui/SET_UI", ["showText", false]);
      return was;
    });
    await expect
      .poll(() =>
        page.evaluate(() => {
          const box = document
            .querySelector(".scene-tuning-toggle")
            .getBoundingClientRect();
          const found = document.elementFromPoint(
            box.left + box.width / 2,
            box.top + box.height / 2
          );
          return Boolean(found && found.closest(".q-drawer-container"));
        })
      )
      .toBe(false);
    const toggle = panel.locator(".scene-tuning-toggle");
    const body = panel.locator(".scene-tuning-body");
    await expect(body).toBeVisible();
    // The panel is as wide as the screen here, so its heading lies where the
    // board's own buttons float: nothing of theirs is over it
    const over = await page.evaluate(() => {
      const button = document.querySelector(".scene-tuning-toggle");
      const box = button.getBoundingClientRect();
      const buttons = document.querySelector(".board-toggles");
      const theirs = buttons && buttons.getBoundingClientRect();
      const found = [0.1, 0.5, 0.9].map((share) =>
        document.elementFromPoint(
          box.left + box.width * share,
          box.top + box.height / 2
        )
      );
      return {
        overlap: Boolean(
          theirs && theirs.right > box.left && theirs.bottom > box.top
        ),
        own: found.every((element) => element === button),
      };
    });
    expect(over.overlap).toBe(true);
    expect(over.own).toBe(true);
    await toggle.click({ timeout: 5000 });
    await expect(body).toBeHidden();
    await toggle.click({ timeout: 5000 });
    await expect(body).toBeVisible();
  } finally {
    if (drawers) {
      await page.evaluate(async (was) => {
        const { dispatch } = window.app.$store;
        await dispatch("ui/SET_UI", ["showPTN", was.showPTN]);
        await dispatch("ui/SET_UI", ["showText", was.showText]);
      }, drawers);
    }
    await page.setViewportSize(size);
  }
});
