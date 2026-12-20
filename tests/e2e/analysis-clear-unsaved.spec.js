// @ts-check
const { test, expect } = require("@playwright/test");

/**
 * Showing saved results, the analysis toolbar works with the active engine
 * whose results they are, which may not be the engine selected (a game's
 * restored selection can name both). Clearing unsaved results clears that
 * engine's: the one Analyze would run on.
 */

// A game with Tiltak's saved results, shown, with the Tinuë Solver selected;
// both engines have an unsaved result for the current position
async function setUp(page) {
  await page.goto("/");
  await page.waitForFunction(() => window.app && window.app.$game, null, {
    timeout: 60000,
  });
  await page.evaluate(async () => {
    const store = window.app.$store;
    await store.dispatch("analysis/SET", [
      "activeBots",
      ["tiltak", "tinue-solver"],
    ]);
    store.commit("analysis/SET", ["botID", "tiltak"]);
    const label = store.getters["analysis/bot"].label;
    await store.dispatch("game/ADD_GAME", {
      ptn: `[Size "6"]\n\n1. a6 {name:"${label}" +0.2/12 1000 nodes 10ms pv> f6} f1\n`,
      name: "Clear Unsaved",
    });
    await window.app.$nextTick();
    store.commit("analysis/SET", ["analysisSource", "saved"]);
    store.commit("analysis/SET", ["savedBotName", label]);
    store.commit("analysis/SET", ["botID", "tinue-solver"]);
    const tps = store.state.game.position.tps;
    for (const botID of ["tiltak", "tinue-solver"]) {
      store.commit("analysis/SET_BOT_POSITIONS", {
        botID,
        positions: { [tps]: [{ nodes: 1000, time: 10, pv: [] }] },
      });
    }
  });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const vm = toolbarVM();
        return { botID: vm.botID, resolvedBotID: vm.resolvedBotID };
      })
    )
    .toEqual({ botID: "tinue-solver", resolvedBotID: "tiltak" });
  expect(await unsavedCounts(page)).toEqual({ tiltak: 1, "tinue-solver": 1 });
}

const unsavedCounts = (page) =>
  page.evaluate(() => {
    const positions = window.app.$store.state.analysis.botPositions;
    return {
      tiltak: Object.keys(positions.tiltak || {}).length,
      "tinue-solver": Object.keys(positions["tinue-solver"] || {}).length,
    };
  });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.toolbarVM = () =>
      document.querySelector(".toolbar-analysis-container").__vue__;
  });
  await setUp(page);
});

test("with saved results shown, clearing unsaved results clears the engine they're from", async ({
  page,
}) => {
  // What the toolbar's Clear Engine's Unsaved Results calls
  await page.evaluate(() => toolbarVM().clearUnsavedResults());
  await expect
    .poll(() => unsavedCounts(page))
    .toEqual({ tiltak: 0, "tinue-solver": 1 });
});

test("with saved results shown, clearing this position's results clears the engine they're from", async ({
  page,
}) => {
  await page.evaluate(() => toolbarVM().clearCurrentPositionResults());
  await expect
    .poll(() => unsavedCounts(page))
    .toEqual({ tiltak: 0, "tinue-solver": 1 });
});

for (const [item, method, tpsArg] of [
  ["this position's results", "saveCurrentPositionToNotes", true],
  ["all results", "saveAllResultsToNotes", false],
]) {
  test(`with saved results shown, saving ${item} saves the engine they're from`, async ({
    page,
  }) => {
    const saved = await page.evaluate((method) => {
      const vm = toolbarVM();
      const saved = [];
      for (const bot of [vm.bot, vm.resolvedBot]) {
        bot.saveEvalComments = (...args) => saved.push([bot.id, args[0]]);
      }
      vm[method]();
      return { saved, tps: window.app.$store.state.game.position.tps };
    }, method);
    expect(saved.saved).toEqual([
      tpsArg ? ["tiltak", saved.tps] : ["tiltak", undefined],
    ]);
  });
}
