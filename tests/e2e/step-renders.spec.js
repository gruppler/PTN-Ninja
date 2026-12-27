// @ts-check
const { test, expect, openApp, loadPTN } = require("./helpers");

/**
 * What stepping through a game renders again. Each step used to render every
 * ply of the move list and the panels of a closed drawer, which took a fast
 * computer a quarter of a second in Firefox.
 */

const PTN = `[Size "6"]

1. a1 f6
2. d3 c4
3. d4 c3
4. d5 c5
5. d2 c2
6. Cd6 Cc6
7. e4 b4
8. e3 b3
`;

// Counts the updates of every component with one of these names from now on
const count = (page, names) =>
  page.evaluate((names) => {
    window.__updates = {};
    const walk = (vm) => {
      const { name } = vm.$options;
      if (names.includes(name)) {
        window.__updates[name] = window.__updates[name] || 0;
        vm.$on("hook:updated", () => window.__updates[name]++);
      }
      vm.$children.forEach(walk);
    };
    walk(window.app);
  }, names);

const updates = (page) => page.evaluate(() => window.__updates);

const step = (page) =>
  page.evaluate(async () => {
    await window.app.$store.dispatch("game/NEXT", {});
    await window.app.$nextTick();
  });

const show = (page, open, tab) =>
  page.evaluate(
    async ([open, tab]) => {
      const { dispatch } = window.app.$store;
      await dispatch("ui/SET_UI", ["textTab", tab]);
      await dispatch("ui/SET_UI", ["showText", open]);
      await window.app.$nextTick();
    },
    [open, tab]
  );

test("a step renders only the plies it changes", async ({
  browser,
  baseURL,
}) => {
  // A page of its own: an analysis panel has plies too, and one that another
  // spec opened stays alive, behind a closed drawer too
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await openApp(page);
  await show(page, false, "notes");
  await loadPTN(page, PTN);
  await page.evaluate(() => window.app.$store.dispatch("game/FIRST"));
  await expect(page.locator("#left-drawer .ptn.ply")).toHaveCount(16);
  await step(page);
  await count(page, ["Ply", "Move"]);

  await step(page);
  // The ply left and the one reached, in the list and above the board
  const { Ply, Move } = await updates(page);
  expect(Ply).toBeGreaterThan(0);
  expect(Ply).toBeLessThanOrEqual(4);
  expect(Move).toBeLessThanOrEqual(3);

  // and they show where the game is
  const selected = page.locator("#left-drawer .ptn.ply.selected");
  await expect(selected).toHaveCount(1);
  await expect(selected).toContainText("f6");
  await expect(page.locator("#left-drawer .move.current-move")).toContainText(
    "1."
  );
  await page.evaluate(() => window.app.$store.dispatch("game/LAST"));
  await expect(selected).toContainText("b3");
  await context.close();
});

test("a closed drawer's panel waits until it is opened", async ({ page }) => {
  await openApp(page);
  await loadPTN(page, PTN);
  await page.evaluate(() => window.app.$store.dispatch("game/FIRST"));
  await show(page, true, "engines");
  await expect(page.locator(".bot-suggestions").first()).toBeVisible();
  await show(page, false, "engines");
  await count(page, ["BotSuggestions", "OpeningExplorer"]);
  await step(page);
  await step(page);
  expect(await updates(page)).toMatchObject({ BotSuggestions: 0 });
  expect((await updates(page)).OpeningExplorer || 0).toBe(0);

  await show(page, true, "engines");
  expect((await updates(page)).BotSuggestions).toBeGreaterThan(0);
  const before = (await updates(page)).BotSuggestions;
  await step(page);
  expect((await updates(page)).BotSuggestions).toBeGreaterThan(before);
});

test("the 2.5D board moves only for a refit that can be seen", async ({
  page,
}) => {
  await openApp(page);
  await loadPTN(page, PTN);
  await page.evaluate(async () => {
    const { dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", ["board3D", true]);
    await dispatch("ui/SET_UI", ["board25D", true]);
    await dispatch("ui/SET_UI", ["animateBoard", false]);
  });
  // Fits the board once it is `by` px off, and gives how far it moved
  const refit = (by) =>
    page.evaluate(async (by) => {
      const find = (vm) =>
        vm.zoomFitNow && vm.$refs.container
          ? vm
          : vm.$children.reduce((found, child) => found || find(child), null);
      const board = find(window.app);
      // (it takes a few fits to come to rest, and has no transition)
      const settle = async () => {
        for (let i = 0; i < 10; i++) {
          board.zoomFitNow();
          await board.$nextTick();
        }
        return board.x;
      };
      const fitted = await settle();
      board.x += by;
      await board.$nextTick();
      const from = board.x;
      board.zoomFitNow();
      await board.$nextTick();
      const moved = board.x - from;
      return { moved, off: (await settle()) - fitted };
    }, by);

  // What measuring it differs by from one move to the next
  expect((await refit(0.01)).moved).toBe(0);
  // A real one still fits it
  const real = await refit(20);
  expect(real.moved).toBeLessThan(-15);
  expect(Math.abs(real.off)).toBeLessThan(1);
});
