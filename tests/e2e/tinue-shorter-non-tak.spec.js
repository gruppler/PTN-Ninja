// @ts-check
const { test, expect } = require("@playwright/test");

/**
 * With Find Non-Tak Tinuës on, a tak-chain tinuë is followed by a search over
 * every move for a shorter win, since a quiet move mid-line can save plies.
 *
 * This five-ply tinuë has none shorter, which the search confirms: the
 * result stays the exact one it was.
 */
const PTN = `[Size "5"]
[TPS "1,1,1,1,2/1,12,2C,2,2/2,12S,121C,2,x/x,1,1,x,x/2,x,1,x,x 1 15"]

15. e3
`;

const analyze = (page, findNonTakTinue) =>
  page.evaluate(
    async ({ ptn, findNonTakTinue }) => {
      const store = window.app.$store;
      await store.dispatch("game/ADD_GAME", { ptn, name: "Five Plies" });
      store.commit("analysis/SET", ["botID", "tinue-solver"]);
      const bot = store.getters["analysis/bot"];
      bot.settings.findNonTakTinue = findNonTakTinue;
      const first = window.app.$game.plies.find((ply) => ply);
      await store.dispatch("game/GO_TO_PLY", {
        plyID: first.id,
        isDone: false,
      });
      const asked = [];
      const onSend = bot.onSend.bind(bot);
      bot.onSend = (request) => {
        asked.push(
          [request.kind, request.scope, request.within]
            .filter((part) => part)
            .join(":")
        );
        return onSend(request);
      };
      await bot.analyzeCurrentPosition();
      const tps = store.state.game.position.tps;
      const listed =
        (store.state.analysis.botPositions[bot.id] || {})[tps] || [];
      return {
        asked,
        verdict: bot.state.tinueVerdict,
        scores: [...new Set(listed.map((s) => s.scoreText))],
      };
    },
    { ptn: PTN, findNonTakTinue }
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

test("on, a tak-chain tinuë is checked for a shorter win over every move", async ({
  page,
}) => {
  const found = await analyze(page, true);
  expect(found.asked.slice(0, 2)).toEqual(["stream:tak-chain", "prove:full:3"]);
  expect(found.verdict.tinue).toBe(true);
  expect(found.scores).toEqual(["R3"]);
});

test("off, a tak-chain tinuë is the answer as it stands", async ({ page }) => {
  const found = await analyze(page, false);
  expect(found.asked).not.toContain("prove:full:3");
  expect(found.verdict.tinue).toBe(true);
  expect(found.scores).toEqual(["R3"]);
});
