// @ts-check
const { test, expect } = require("@playwright/test");

/**
 * Showing saved results, the analysis toolbar works with the active engine
 * whose results they are, which may not be the engine selected (a game's
 * restored selection can name both). Clearing unsaved results clears that
 * engine's: the one Analyze would run on.
 */

test("with saved results shown, clearing unsaved results clears the engine they're from", async ({
  page,
}) => {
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
    // A game with Tiltak's saved results
    await store.dispatch("game/ADD_GAME", {
      ptn: `[Size "6"]\n\n1. a6 {name:"${label}" +0.2/12 1000 nodes 10ms pv> f6} f1\n`,
      name: "Clear Unsaved",
    });
    await window.app.$nextTick();
    // Showing them, with the other engine selected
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
  const toolbar = () =>
    page.evaluate(() => {
      const vm = document.querySelector(".toolbar-analysis-container").__vue__;
      return { botID: vm.botID, resolvedBotID: vm.resolvedBotID };
    });
  await expect
    .poll(toolbar)
    .toEqual({ botID: "tinue-solver", resolvedBotID: "tiltak" });
  const unsavedCounts = () =>
    page.evaluate(() => {
      const positions = window.app.$store.state.analysis.botPositions;
      return {
        tiltak: Object.keys(positions.tiltak || {}).length,
        "tinue-solver": Object.keys(positions["tinue-solver"] || {}).length,
      };
    });
  expect(await unsavedCounts()).toEqual({ tiltak: 1, "tinue-solver": 1 });

  // What the toolbar's Clear Engine's Unsaved Results calls
  await page.evaluate(() =>
    document
      .querySelector(".toolbar-analysis-container")
      .__vue__.clearUnsavedResults()
  );
  await expect.poll(unsavedCounts).toEqual({ tiltak: 0, "tinue-solver": 1 });
});
