// @ts-check
const { test, expect } = require("@playwright/test");

/**
 * One Auto-save setting covers a search that completes as well as each
 * position of an interactive one. It used to take a second setting.
 */
const PTN = `[Size "5"]
[TPS "1S,1,2,22211S,1S/2,1,1S,x,1S/1,1S,1C,1,x/x,22,211,121,x/2C,221,x,21,21 1 56"]

56. c3<
`;

// Analyze the position with the Tinuë Solver and count the notes saved
const analyze = (page, autoSave) =>
  page.evaluate(
    async ({ ptn, autoSave }) => {
      const store = window.app.$store;
      await store.dispatch("analysis/SET", ["autoSaveEachPosition", autoSave]);
      await store.dispatch("game/ADD_GAME", { ptn, name: "Save " + autoSave });
      store.commit("analysis/SET", ["botID", "tinue-solver"]);
      const bot = store.getters["analysis/bot"];
      const first = window.app.$game.plies.find((ply) => ply);
      await store.dispatch("game/GO_TO_PLY", {
        plyID: first.id,
        isDone: false,
      });
      await bot.analyzeCurrentPosition();
      await new Promise((resolve) => setTimeout(resolve, 500));
      return window.app.$game.toString({ skipCache: true });
    },
    { ptn: PTN, autoSave }
  );

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(
    () =>
      window.app &&
      window.app.$store &&
      window.app.$game &&
      window.app.$store.state.game.list.length > 0,
    null,
    { timeout: 30000 }
  );
});

test("on, a completed search is saved", async ({ page }) => {
  expect(await analyze(page, true)).toContain("Tinuë Solver");
});

test("off, it is not", async ({ page }) => {
  expect(await analyze(page, false)).not.toContain("Tinuë Solver");
});

test("the older on-completion setting turns Auto-save on", async ({ page }) => {
  await page.evaluate(() => {
    localStorage.removeItem("autoSaveEachPosition");
    localStorage.setItem("autoSaveOnSearchComplete", "__q_bool|1");
  });
  await page.reload();
  await page.waitForFunction(() => window.app && window.app.$store);
  expect(
    await page.evaluate(() => ({
      on: window.app.$store.state.analysis.autoSaveEachPosition,
      old: localStorage.getItem("autoSaveOnSearchComplete"),
    }))
  ).toEqual({ on: true, old: null });
});
