// @ts-check
const { test, expect } = require("@playwright/test");

/**
 * A tak-chain tinuë too deep for the Depth and Nodes limits is still found,
 * by the proof search that follows a search the limits cut short.
 *
 * Boris's Puzzle 4: white's shortest tak-chain tinuë is 15 plies, past the
 * default Depth of 11, and deepening to it takes minutes.
 */
const PTN = `[Size "6"]
[TPS "x,12,x,2,2,1/1,1221,11,x,2S,2/x,2,22C,x2,2/2,x,221,x,1211C,x/2,12S,1,1,1,11/2,2,x2,1,x 1 25"]

25. 4b5+
`;

test("Analyze Position proves a tak-chain tinuë beyond its limits", async ({
  page,
}) => {
  test.setTimeout(180000);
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
  const found = await page.evaluate(async (ptn) => {
    const store = window.app.$store;
    await store.dispatch("game/ADD_GAME", { ptn, name: "Deep Tak Chain" });
    store.commit("analysis/SET", ["botID", "tinue-solver"]);
    const bot = store.getters["analysis/bot"];
    const first = window.app.$game.plies.find((ply) => ply);
    await store.dispatch("game/GO_TO_PLY", { plyID: first.id, isDone: false });
    // Fewer nodes than the default, so the test doesn't wait on a search
    // that the limit is going to stop anyway
    bot.settings.nodes = 5000;

    const asked = [];
    const onSend = bot.onSend.bind(bot);
    bot.onSend = (request) => {
      asked.push(request.kind + ":" + request.scope);
      return onSend(request);
    };
    await bot.analyzeCurrentPosition();
    const tps = store.state.game.position.tps;
    const listed = (store.state.analysis.botPositions[bot.id] || {})[tps] || [];
    return {
      asked,
      verdict: bot.state.tinueVerdict,
      scores: listed.map((s) => s.scoreText),
      lines: listed.map((s) =>
        [s.ply, ...(s.followingPlies || [])].map((ply) =>
          String((ply && ply.text) || ply)
        )
      ),
    };
  }, PTN);

  expect(found.asked.slice(0, 2)).toEqual([
    "stream:tak-chain",
    "prove:tak-chain",
  ]);
  expect(found.verdict.tinue).toBe(true);
  expect(found.verdict.scope).toBe("tak-chain");
  // A bound, not the exact length: 15 plies is 8 moves
  expect(found.scores).toEqual(["R≤8"]);
  expect(found.lines[0][0]).toBe("4b5+");
  expect(found.lines[0].length).toBeGreaterThanOrEqual(15);
  expect(found.lines[0].length % 2).toBe(1);
});
