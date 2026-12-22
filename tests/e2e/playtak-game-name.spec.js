// @ts-check
const { test, expect } = require("./helpers");

/**
 * A PlayTak game's default name ends in its ID, however the game is added, and
 * follows the ID as Game Info's fields change, as it does the other tags.
 */

const ID = "869820";
const TAGS = `[Date "2024.03.05"]
[Time "12:34:56"]
[Player1 "alice"]
[Player2 "bob"]
[Result "R-0"]
[Size "5"]`;
const BASE = "alice vs bob 5x5 R-0 2024.03.05-12.34.56";
const PTN = `${TAGS}\n\n1. a1 e5\n`;

// Add a game as importing its PTN does, and return its name. Each test uses an
// ID of its own: the page is shared, and a name already taken gets a suffix.
const importPTN = (page, ptn) =>
  page.evaluate(async (ptn) => {
    const { dispatch, state } = window.app.$store;
    const Game = window.app.$game.constructor;
    await dispatch("game/ADD_GAMES", { games: [new Game({ ptn })] });
    return state.game.name;
  }, ptn);

test("the default name has the PlayTak ID only when there is one", async ({
  page,
}) => {
  expect(await importPTN(page, PTN)).toBe(BASE);
  expect(await importPTN(page, `[PlayTakID "${ID}"]\n${PTN}`)).toBe(
    `${BASE} #${ID}`
  );
});

test("a game downloaded from PlayTak has its ID in its name", async ({
  page,
}) => {
  // The API's PTN has no ID of its own
  await page.route(/playtak/i, (route) =>
    route.fulfill({
      contentType: "text/plain",
      headers: { "access-control-allow-origin": "*" },
      body: PTN,
    })
  );
  const name = await page.evaluate(async (id) => {
    const game = await window.app.$store.dispatch("game/FETCH_PLAYTAK_GAME", {
      id,
    });
    return game.name;
  }, ID);
  await page.unroute(/playtak/i);
  expect(name).toBe(`${BASE} #${ID}`);
});

test("changing the ID in Game Info changes a default name", async ({
  page,
}) => {
  await importPTN(page, `[PlayTakID "456"]\n${PTN}`);
  await page.evaluate(async () => {
    await window.app.$router.push({ name: "info-edit" });
  });
  const id = page.locator('input[name="playtakid"]');
  const name = page.locator('input[name="name"]');
  await expect(name).toHaveValue(`${BASE} #456`);
  await id.fill("123");
  await expect(name).toHaveValue(`${BASE} #123`);
  await id.fill("");
  await expect(name).toHaveValue(BASE);
});
