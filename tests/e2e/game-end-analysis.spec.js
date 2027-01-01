// @ts-check
const { test, expect } = require("@playwright/test");

/**
 * At the end of a finished game there is no position to analyze, but the
 * branch and the game still can be, and interactive mode can be turned on to
 * wait for a position to search.
 */

// White finishes a road along row 1 (the first moves are swapped)
const PTN = `[Size "5"]

1. a5 e1
2. a1 e2
3. b1 e3
4. c1 e4
5. d1
`;

async function open(page, source = "engines") {
  await page.goto("/");
  await page.waitForFunction(
    () => window.app && window.app.$store && window.app.$game
  );
  await page.evaluate(
    async ([ptn, source]) => {
      const store = window.app.$store;
      await store.dispatch("game/ADD_GAME", { ptn, name: "Finished" });
      await store.dispatch("ui/SET_UI", ["showToolbarAnalysis", true]);
      store.commit("analysis/SET", ["botID", "tiltak"]);
      store.commit("analysis/SET", ["analysisSource", source]);
      await store.dispatch("game/LAST", {});
    },
    [PTN, source]
  );
  await page.waitForFunction(() => {
    const store = window.app.$store;
    return (
      store.state.game.position.isGameEnd &&
      store.getters["analysis/bot"].state.isReady
    );
  });
}

const bar = (page) => page.locator(".toolbar-analysis-container");
const button = (page, name) =>
  bar(page).locator(".q-btn-group").getByRole("button", { name });
const botState = (page) =>
  page.evaluate(() => {
    const { isInteractiveEnabled, isRunning, tps, error } =
      window.app.$store.getters["analysis/bot"].state;
    return { isInteractiveEnabled, isRunning, tps, error };
  });

test("the branch and game can be analyzed from the game's end", async ({
  page,
}) => {
  await open(page);
  await expect(button(page, "Analyze Position")).toBeDisabled();
  await expect(button(page, "Analyze Branch")).toBeEnabled();
  await expect(button(page, "Interactive Analysis")).toBeEnabled();
  await button(page, "Analyze Game").click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          Object.keys(window.app.$store.getters["analysis/bot"].positions)
            .length
      )
    )
    .toBeGreaterThan(0);
  expect((await botState(page)).error).toBeFalsy();
  await page.evaluate(() =>
    window.app.$store.getters["analysis/bot"].terminate()
  );
});

test("interactive mode turned on at the game's end waits for a position", async ({
  page,
}) => {
  await open(page);
  await button(page, "Interactive Analysis").click();
  await expect
    .poll(() => botState(page))
    .toMatchObject({ isInteractiveEnabled: true, isRunning: false });
  await expect(bar(page)).toContainText("Game Over");

  // Stepping back starts it on the position there
  await page.evaluate(() => window.app.$store.dispatch("game/PREV", {}));
  await expect
    .poll(() => botState(page))
    .toMatchObject({ isInteractiveEnabled: true, isRunning: true });
  expect((await botState(page)).error).toBeFalsy();
  await page.evaluate(() => {
    window.app.$store.getters["analysis/bot"].isInteractiveEnabled = false;
  });
  expect((await botState(page)).isInteractiveEnabled).toBe(false);
});

test("the openings still say the game is over", async ({ page }) => {
  await open(page, "openings");
  await expect(bar(page)).toContainText("Game Over");
});
