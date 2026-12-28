// @ts-check
const { test, expect } = require("@playwright/test");

/**
 * A branch from the game's very first ply has its branch point on the ply
 * whose ID is 0. In inline branches mode, collapsing and expanding it (by the
 * parent ply's toggle or the branch's close button) must work there as at any
 * other branch point, including after the branch is made main, which puts
 * the other line in a new branch from that same ply, and after undoing that.
 */

const PTN = `[Size "5"]
[Opening "swap"]

1. a1 e5
2. c3 Sc4
3. Cd3 a2
4. d3< b2
5. 2c3<11 b2+
6. a3> c4-
7. 1b3>* a2+
8. Sd1 e1
9. d1> a4
10. 2c3>11

{1w1}
1. b1 c2
2. b2 c3
3. Cb3 Cd3
4. Sb4 Sd4
5. b3+* d3+*
`;

// Plies only one line has: Sb4 in the branch, a4 on the main line
const BRANCH_PLY = "Sb4";
const MAIN_PLY = "a4";

async function setup(page) {
  await page.goto("/");
  await page.waitForFunction(() => window.app && window.app.$store, {
    timeout: 60000,
  });
  await page.evaluate(async (ptn) => {
    const store = window.app.$store;
    store.dispatch("ui/SET_UI", ["showPTN", true]);
    store.dispatch("ui/SET_UI", ["showAllBranches", true]);
    store.dispatch("ui/SET_UI", ["inlineBranches", true]);
    await store.dispatch("game/ADD_GAME", { ptn, name: "First Ply Branch" });
  }, PTN);
  await page.waitForFunction(
    () => {
      const game = window.app && window.app.$game;
      return game && game.branches && game.branches["1w1"];
    },
    { timeout: 10000 }
  );
}

// Go to the last ply of the line that has `text`
async function goTo(page, text) {
  await page.evaluate(async (text) => {
    const store = window.app.$store;
    const ply = Object.values(store.state.game.ptn.allPlies).find(
      (ply) => ply.text === text
    );
    await store.dispatch("game/GO_TO_PLY", { plyID: ply.id, isDone: true });
  }, text);
}

// The PTN panel's plies, as shown
const panel = (page) => page.locator(".full-ptn");
const plies = (page) => panel(page).locator(".ptn.ply");
const shows = (page, text) =>
  expect(plies(page).filter({ hasText: new RegExp(`^${text}`) })).toHaveCount(
    1
  );
const hides = (page, text) =>
  expect(plies(page).filter({ hasText: new RegExp(`^${text}`) })).toHaveCount(
    0
  );

// A branch point's toggle, on the ply starting with `text`
const toggleOf = (page, text) =>
  plies(page)
    .filter({ hasText: new RegExp(`^${text}`) })
    .locator(".q-btn");

test.beforeEach(async ({ page }) => {
  await setup(page);
});

test("the branch's close button collapses it", async ({ page }) => {
  await goTo(page, BRANCH_PLY);
  await shows(page, BRANCH_PLY);
  // The branch's header: its menu, then its close button
  await panel(page)
    .locator(".ptn.linenum.fullWidth", { hasText: "1w1" })
    .locator(".q-btn")
    .last()
    .click();
  await hides(page, BRANCH_PLY);
  await shows(page, MAIN_PLY);
});

test("the first ply's toggle expands and collapses its branch", async ({
  page,
}) => {
  await goTo(page, MAIN_PLY);
  await hides(page, BRANCH_PLY);
  await toggleOf(page, "a1").click();
  await shows(page, BRANCH_PLY);
  await toggleOf(page, "a1").click();
  await hides(page, BRANCH_PLY);
});

test("after the branch is made main, the toggle shows the old main line", async ({
  page,
}) => {
  await goTo(page, BRANCH_PLY);
  await page.evaluate(() =>
    window.app.$store.dispatch("game/MAKE_BRANCH_MAIN", "1w1")
  );
  await shows(page, BRANCH_PLY);
  await hides(page, MAIN_PLY);
  await toggleOf(page, "b1").click();
  await shows(page, MAIN_PLY);
  await toggleOf(page, "b1").click();
  await hides(page, MAIN_PLY);
});

test("undoing Make Main shows the branch we're on", async ({ page }) => {
  await goTo(page, BRANCH_PLY);
  await page.evaluate(() =>
    window.app.$store.dispatch("game/MAKE_BRANCH_MAIN", "1w1")
  );
  await shows(page, BRANCH_PLY);
  await page.evaluate(() => window.app.$store.dispatch("game/UNDO"));
  await expect
    .poll(() =>
      page.evaluate(() => window.app.$store.state.game.position.ply.branch)
    )
    .toBe("1w1");
  await shows(page, BRANCH_PLY);
  await shows(page, MAIN_PLY);
});
