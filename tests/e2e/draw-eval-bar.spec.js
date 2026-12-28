// @ts-check
const { test, expect, openApp, loadPTN } = require("./helpers");

/**
 * The move that ends a game has an evaluation bar made from the result, if
 * the position before it has been analyzed. A draw's is all draw: it used to
 * be as many wins for each player.
 */

const game = (moves) => `[Size "3"]\n[Komi "0"]\n\n${moves}\n`;
// Player 1 places the last piece on a full board, each with four flats
const DRAW = game("1. a1 b1\n2. c1 a2\n3. Sb2 c2\n4. a3 b3\n5. c3 1/2-1/2");

// The widths of the last ply's segments, in %, or null with no bar
const lastBar = async (page, ptn) => {
  await loadPTN(page, ptn);
  return page.evaluate(async () => {
    const store = window.app.$store;
    const plies = store.state.game.ptn.allPlies.filter(Boolean);
    const last = plies[plies.length - 1];
    store.commit("analysis/SET", ["analysisSource", "engines"]);
    store.commit("analysis/SET", ["preferSavedResults", false]);
    store.commit("analysis/SET_BOT_POSITION", {
      botID: store.state.analysis.botID,
      tps: last.tpsBefore,
      suggestions: [
        {
          ply: last,
          evaluation: 20,
          wdl: { player1: 40, draw: 40, player2: 20 },
        },
      ],
    });
    await window.app.$nextTick();
    const find = (vm) =>
      vm.$options.name === "Move" && vm.ply1 && vm.ply1.id === last.id
        ? vm
        : vm.$children.reduce((found, child) => found || find(child), null);
    const bar = find(window.app).getEvalBar(last);
    return bar;
  });
};

test("a drawn game's last bar is all draw", async ({ page }) => {
  await openApp(page);
  const bar = await lastBar(page, DRAW);
  expect(bar).not.toBeNull();
  expect(bar.evaluation).toBe(0);
  expect(bar.wdl).toEqual({ player1: 0, draw: 100, player2: 0 });
});
