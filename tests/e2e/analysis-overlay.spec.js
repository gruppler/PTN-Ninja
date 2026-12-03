// @ts-check
// The 2D board's analysis overlay (AnalysisOverlay.vue): what it draws for
// the suggestions the store holds.
const fs = require("fs");
const path = require("path");
const { test, expect, openApp, loadPTN } = require("./helpers");
const { setUI } = require("./scene-helpers");
const {
  seedSuggestions,
  overlayElements,
  STACKS_PTN,
} = require("./analysis-helpers");

const BASELINE = path.join(__dirname, "analysis-overlay.baseline.json");
const baseline = fs.existsSync(BASELINE)
  ? JSON.parse(fs.readFileSync(BASELINE, "utf8"))
  : {};

const setTransform = (page, transform) =>
  page.evaluate(
    (transform) =>
      window.app.$store.dispatch("ui/SET_UI", ["boardTransform", transform]),
    transform
  );

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await setUI(page, "board3D", false);
  await setUI(page, "showAnalysisBoard", true);
  await setTransform(page, [0, 0]);
});

test.afterEach(async ({ page }) => {
  await setTransform(page, [0, 0]);
});

// What each named case shows
const CASES = {
  // A flat, a wall and a capstone on one square, and a flat on another
  placements: async (page) => {
    await loadPTN(page, '[Size "5"]\n\n1. a1 e5');
    await seedSuggestions(page, [
      { ptn: "c3", evaluation: 30 },
      { ptn: "Sc3", evaluation: 20 },
      { ptn: "Cc3", evaluation: 10 },
      { ptn: "b4", evaluation: 0 },
    ]);
  },
  // A stack move dropping 1, 1, 2 beside a second arrow that shares its
  // first edge, and one along a rank
  "stack-moves": async (page) => {
    await loadPTN(page, STACKS_PTN);
    await seedSuggestions(page, [
      { ptn: "4c2+112", evaluation: 30 },
      { ptn: "c2+", evaluation: 10 },
      { ptn: "e3<", evaluation: -10 },
    ]);
  },
  // The same, on a board turned and flipped
  transformed: async (page) => {
    await loadPTN(page, STACKS_PTN);
    await setTransform(page, [1, 1]);
    await seedSuggestions(page, [
      { ptn: "4c2+112", evaluation: 30 },
      { ptn: "c2+", evaluation: 10 },
      { ptn: "e3<", evaluation: -10 },
    ]);
  },
};

for (const name of Object.keys(CASES)) {
  test(`2D overlay is unchanged: ${name}`, async ({ page }) => {
    await CASES[name](page);
    await expect(page.locator("svg.analysis-overlay").first()).toBeAttached();
    const drawn = await overlayElements(page);
    expect(drawn.length).toBeGreaterThan(0);
    if (process.env.WRITE_BASELINE) {
      baseline[name] = drawn;
      fs.writeFileSync(BASELINE, JSON.stringify(baseline, null, 2) + "\n");
    }
    expect(drawn).toEqual(baseline[name]);
  });
}
