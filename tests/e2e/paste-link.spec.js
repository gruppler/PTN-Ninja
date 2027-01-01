const { test, expect } = require("@playwright/test");
const { openApp, loadPTN } = require("./helpers");

// Pasting a PTN Ninja link (game/IMPORT_FROM_CLIPBOARD) opens its game,
// beside the one that is open
test("a PTN Ninja link pasted opens its game", async ({ page }) => {
  await openApp(page);
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  const result = await page.evaluate(async () => {
    const { $store } = window.app;
    // (the link the app itself shares for a game)
    await $store.dispatch("game/ADD_GAME", {
      ptn: '[Size "5"]\n\n1. a1 e5 2. c3',
      name: "Linked",
    });
    const url = $store.getters["ui/url"](
      { ...$store.state.game.list[0], config: {} },
      { origin: true }
    );
    await $store.dispatch("game/REMOVE_GAME", 0);
    const { game } = window;
    // (window.game, a development aid, must not stand in for the link's)
    window.game = undefined;
    const paste = $store._actions["ui/PASTE"];
    $store._actions["ui/PASTE"] = [
      () =>
        Promise.resolve(
          "https://ptn.ninja" + new URL(url).pathname + new URL(url).search
        ),
    ];
    try {
      const loaded = await $store.dispatch("game/IMPORT_FROM_CLIPBOARD");
      return { loaded, url, size: $store.state.game.config.size };
    } finally {
      $store._actions["ui/PASTE"] = paste;
      window.game = game;
    }
  });
  expect(result.loaded, result.url).toBe(true);
  expect(result.size).toBe(5);
  await expect
    .poll(() =>
      page.evaluate(() => window.app.$store.state.game.ptn.allPlies.length)
    )
    .toBe(3);
});
