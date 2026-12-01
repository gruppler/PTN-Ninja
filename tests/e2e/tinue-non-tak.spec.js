// @ts-check
const { test, expect } = require("@playwright/test");

/**
 * Find Non-Tak Tinuës: a non-tak tinuë is a forced road win whose first move
 * threatens nothing, so the tak-chain search, which only follows road threats,
 * can't find it. 3b3+ here is one, five plies long.
 */
const PTN = `[Size "5"]
[TPS "2,2,x,x,1/2,2,x,1,x/x,212,1,x,x/x,1,1,x,x/1,x,x,x,x 2 8"]

8. -- a2
`;

async function open(page, findNonTakTinue) {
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
  await page.evaluate(
    async ({ ptn, findNonTakTinue }) => {
      const store = window.app.$store;
      await store.dispatch("game/ADD_GAME", { ptn, name: "Non-Tak Tinue" });
      store.commit("analysis/SET", ["botID", "tinue-solver"]);
      const bot = store.getters["analysis/bot"];
      bot.settings.findNonTakTinue = findNonTakTinue;
    },
    { ptn: PTN, findNonTakTinue }
  );
  await page.waitForFunction(
    () => window.app.$store.getters["analysis/bot"].id === "tinue-solver"
  );
}

// Analyze the starting position and give the solver's verdict on it, the
// kinds of search it asked its worker for, and the score of its suggestion
const analyze = (page, depth) =>
  page.evaluate(async (depth) => {
    const store = window.app.$store;
    const first = window.app.$game.plies.find((ply) => ply);
    await store.dispatch("game/GO_TO_PLY", { plyID: first.id, isDone: false });
    const bot = store.getters["analysis/bot"];
    if (depth) {
      bot.settings.depth = depth;
    }
    const asked = [];
    const onSend = bot.onSend.bind(bot);
    bot.onSend = (request) => {
      asked.push(request.kind + (request.scope ? ":" + request.scope : ""));
      return onSend(request);
    };
    await bot.analyzeCurrentPosition();
    const { tinue, scope, aborted } = bot.state.tinueVerdict;
    const tps = store.state.game.position.tps;
    const found = (store.state.analysis.botPositions[bot.id] || {})[tps] || [];
    return {
      tinue,
      scope,
      aborted,
      asked,
      scores: found.map((suggestion) => suggestion.scoreText),
      firstMoves: found.map((suggestion) =>
        String((suggestion.ply && suggestion.ply.text) || suggestion.ply)
      ),
      lineLengths: found.map(
        (suggestion) => 1 + (suggestion.followingPlies || []).length
      ),
    };
  }, depth);

test.describe("Tinue solver: Find Non-Tak Tinuës", () => {
  test("off, a non-tak tinuë is not found, and the verdict says only that no tak-chain one was", async ({
    page,
  }) => {
    await open(page, false);
    const verdict = await analyze(page);
    expect(verdict.tinue).toBe(false);
    expect(verdict.aborted).toBe(false);
    expect(verdict.scope).not.toBe("full");
  });

  test("on, the same search goes on to every move and finds it", async ({
    page,
  }) => {
    await open(page, true);
    const verdict = await analyze(page);
    expect(verdict.tinue).toBe(true);
    expect(verdict.scope).toBe("full");
    // Tak chains first, to the limits and then by proof; then whether the
    // opponent has one; then a proof that a win exists over every move, its
    // shortest line, and the other winning first moves
    expect(verdict.asked).toEqual([
      "stream:tak-chain",
      "prove:tak-chain",
      "defenses:tak-chain",
      "prove:full",
      "stream:full",
      "winners:full",
    ]);
    // Three moves: the five plies it is known to take
    expect(verdict.scores).toContain("R3");
    expect(verdict.firstMoves).toContain("3b3+");
  });

  test("on, with too little Depth for the shortest line, the proof is the answer", async ({
    page,
  }) => {
    await open(page, true);
    // The shortest line is five plies; the search for it may only go to three
    const verdict = await analyze(page, 3);
    expect(verdict.tinue).toBe(true);
    expect(verdict.scope).toBe("full");
    expect(verdict.scores.length).toBe(1);
    expect(verdict.scores[0]).toMatch(/^R≤\d+$/);
    expect(verdict.firstMoves).toEqual(["3b3+"]);
    // The proof comes with its line, played out to the road
    const bound = Number(verdict.scores[0].slice(2));
    expect(verdict.lineLengths[0]).toBeGreaterThanOrEqual(5);
    expect(verdict.lineLengths[0]).toBeLessThanOrEqual(bound * 2 - 1);
    expect(verdict.lineLengths[0] % 2).toBe(1);
  });

  // A Nodes limit this small stops the tak-chain search before it completes
  const cutShort = (page, interactive) =>
    page.evaluate((interactive) => {
      const bot = window.app.$store.getters["analysis/bot"];
      bot.settings.nodes = 1;
      if (interactive) {
        bot.isInteractiveSearch = () => true;
      }
    }, interactive);

  test("on, Analyze Position stops where the Nodes limit cuts the tak-chain search short", async ({
    page,
  }) => {
    await open(page, true);
    await cutShort(page, false);
    const verdict = await analyze(page);
    expect(verdict.aborted).toBe(true);
    expect(verdict.asked).not.toContain("prove:full");
  });

  test("on, interactive mode searches every move even after the Nodes limit cuts the tak-chain search short", async ({
    page,
  }) => {
    await open(page, true);
    await cutShort(page, true);
    const verdict = await analyze(page);
    expect(verdict.asked.slice(0, 4)).toEqual([
      "stream:tak-chain",
      "prove:tak-chain",
      "defenses:tak-chain",
      "prove:full",
    ]);
    expect(verdict.tinue).toBe(true);
    expect(verdict.scope).toBe("full");
    expect(verdict.firstMoves).toContain("3b3+");
  });
});
