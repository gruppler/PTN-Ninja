// @ts-check
const { test, expect } = require("@playwright/test");

/**
 * The first game of an empty profile
 *
 * On a first visit the app makes a starter game. It is the current game a
 * moment before it is in the list of games, and whatever saves to the listed
 * game in that moment (the analysis selection, a little after startup) has
 * no listed game to save to yet. That must not throw, and the game must be
 * listed with what was set on it meanwhile.
 */

test("a first visit raises no error before its game is listed", async ({
  browser,
}) => {
  // A context of its own: nothing stored
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto("/");
  await page.waitForFunction(
    () => {
      const app = document.querySelector("#q-app");
      const store = app && app.__vue__ && app.__vue__.$store;
      return store && store.state.game.list.length > 0;
    },
    null,
    { timeout: 30000 }
  );
  // The saves are throttled: give the last one time to land
  await page.waitForTimeout(1000);

  expect(errors).toEqual([]);

  const listed = await page.evaluate(() => {
    const store = document.querySelector("#q-app").__vue__.$store;
    const game = store.state.game.list[0];
    return { name: game.name, analysis: Boolean(game.config.analysis) };
  });
  expect(listed).toEqual({ name: "6x6", analysis: true });

  await context.close();
});
