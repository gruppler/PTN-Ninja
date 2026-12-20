// @ts-check
const { test, expect } = require("@playwright/test");

/**
 * Auto-tak marks a road threat on every board size, 3x3 and 8x8 included,
 * and counts a game's own piece counts when deciding what can be placed.
 */

async function ready(page) {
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
  await page.evaluate(() =>
    window.app.$store.dispatch("ui/SET_UI", ["autoAnnotateTak", true])
  );
}

// Play `move` at the end of `ptn` and give the game's PTN afterwards
const play = (page, ptn, move) =>
  page.evaluate(
    async ({ ptn, move }) => {
      const store = window.app.$store;
      await store.dispatch("game/ADD_GAME", { ptn, name: "Tak " + ptn.length });
      await store.dispatch("game/LAST");
      await store.dispatch("game/INSERT_PLY", move);
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return window.app.$game.toString({ skipCache: true });
    },
    { ptn, move }
  );

test("a road threat is marked on a 3x3 board", async ({ page }) => {
  await ready(page);
  // White has c3; c2 leaves c1 to finish the file
  const ptn = await play(page, '[Size "3"]\n\n1. a1 c3\n', "c2");
  expect(ptn).toContain("c2'");
});

test("a road threat is marked on an 8x8 board", async ({ page }) => {
  await ready(page);
  const tps = "x8/x8/x8/x8/x8/2,2,2,2,2,x3/x8/1,1,1,1,1,1,x2 1 12";
  const ptn = await play(page, `[Size "8"]\n[TPS "${tps}"]\n\n`, "g1");
  expect(ptn).toContain("g1'");
});

test("a player with no pieces left to place threatens nothing by placing", async ({
  page,
}) => {
  await ready(page);
  // The same 3x3 threat, in a game that gives each player two flats: white's
  // are both on the board after c2
  const ptn = await play(
    page,
    '[Size "3"]\n[Flats "2"]\n[Caps "0"]\n\n1. a1 c3\n',
    "c2"
  );
  expect(ptn).toContain("c2");
  expect(ptn).not.toContain("c2'");
});
