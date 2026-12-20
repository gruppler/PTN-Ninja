// @ts-check
const { test, expect } = require("@playwright/test");

/**
 * Find Origin names the blunder that began the win that ended the game.
 *
 * Both sides throw a forced win away here. Black has one after 6. d4 and
 * misses it with 6... c4, which hands white one; white misses that with
 * 7. d3, and black takes the win it hands back. The win black finished
 * with began at 7. d3, not at 6. d4.
 */
const PTN = `[Size "6"]
[Opening "swap"]

1. a1 f6
2. e5 b2
3. e4 b3
4. e3 b4
5. e2 b5
6. d4 c4
7. d3 b6
8. Cb1 a2 0-R
`;

test("a win thrown away and handed back starts at the later blunder", async ({
  page,
}) => {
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
  const origin = await page.evaluate(async (ptn) => {
    const store = window.app.$store;
    await store.dispatch("game/ADD_GAME", { ptn, name: "Tinue Origin" });
    store.commit("analysis/SET", ["botID", "tinue-solver"]);
    const bot = store.getters["analysis/bot"];
    const plies = window.app.$game.plies.filter((ply) => ply);
    // Asked from each of black's last two turns, and from white's between
    const from = (text) => plies.find((ply) => ply.text === text).id;
    const blunder = plies.find((ply) => ply.text === "d3");
    const found = [];
    for (const text of ["b6", "Cb1", "a2"]) {
      const result = await bot.findOrigin(from(text));
      // The origin is a position, named by the move on one side of it
      const tps =
        result &&
        (result.originPlyIsDone
          ? result.originPly.tpsAfter
          : result.originPly.tpsBefore);
      found.push(
        result && {
          status: result.status,
          ply: result.originPly.text,
          atBlunder: tps === blunder.tpsAfter,
        }
      );
    }
    return found;
  }, PTN);

  // Black took the win, so the origin is named by the move that began it:
  // 7... b6, played from the position 7. d3 left
  for (const result of origin) {
    expect(result).toEqual({ status: "found", ply: "b6", atBlunder: true });
  }
});
