// @ts-check
const { test, expect } = require("@playwright/test");
const { openApp, loadPTN } = require("./helpers");

/**
 * The plies of an engine's line that match its line for the position before
 * are ringed, for its live results as for saved ones.
 */

const PTN = '[Size "5"]\n\n1. a1 e5\n2. c3\n';

// Shows the position after c3 in the Suggestion Bar, with these live results
// by engine: { botID: { before, now } }, each a line for the position before
// c3 and for the one shown
const showLines = (page, lines) =>
  page.evaluate(async (lines) => {
    const { state, commit, dispatch } = window.app.$store;
    await dispatch("game/LAST");
    await dispatch("ui/SET_UI", ["showToolbarAnalysis", true]);
    commit("analysis/SET", ["botID", "tiltak"]);
    await dispatch("analysis/SET", ["analysisSource", "engines"]);
    const Ply = new window.Game({ ptn: '[Size "5"]\n\n1. a1' }).plies[0]
      .constructor;
    // A line's plies, `player` to move first
    const parse = (line, player) =>
      line.split(" ").map((ptn, i) => {
        const turn = i % 2 ? 3 - player : player;
        return new Ply(ptn, { id: null, player: turn, color: turn });
      });
    const give = (botID, tps, line, player) => {
      const [ply, ...followingPlies] = parse(line, player);
      commit("analysis/SET_BOT_POSITION", {
        botID,
        tps,
        suggestions: [
          { ply, followingPlies, evaluation: 20, nodes: 1000, depth: 5 },
        ],
      });
    };
    const { ply, tps } = state.game.position;
    for (const [botID, { before, now }] of Object.entries(lines)) {
      if (before) give(botID, ply.tpsBefore, before, 1);
      if (now) give(botID, tps, now, 2);
    }
    await window.app.$nextTick();
  }, lines);

// The line shown in the Suggestion Bar, and those of its plies ringed
const shown = (page) =>
  page.locator(".toolbar-analysis").evaluate((item) => {
    const texts = (selector) =>
      [...item.querySelectorAll(selector)].map((ply) => ply.textContent.trim());
    return { line: texts(".ptn.ply"), ringed: texts(".ptn.ply.selected") };
  });

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await loadPTN(page, PTN);
});

test("a live line is ringed as far as it follows the last one", async ({
  page,
}) => {
  await showLines(page, { tiltak: { before: "c3 d4 b2 e1", now: "d4 b2 a5" } });
  await expect
    .poll(() => shown(page))
    .toEqual({ line: ["d4", "b2", "a5"], ringed: ["d4", "b2"] });
});

test("a live line isn't compared with another engine's", async ({ page }) => {
  await showLines(page, {
    tiltak: { before: "c3 a4 b2", now: "d4 b2 a5" },
    topaz: { before: "c3 d4 b2" },
  });
  await expect
    .poll(() => shown(page))
    .toEqual({ line: ["d4", "b2", "a5"], ringed: [] });
});
