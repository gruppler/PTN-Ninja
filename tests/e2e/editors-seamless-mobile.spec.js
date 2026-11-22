// @ts-check
// On a phone the materials editor is a sheet at the foot of the screen and
// the board above it stays playable; the theme editor keeps its layout,
// seamless, and leaves the board around it playable.
const { test, expect, devices } = require("@playwright/test");

test.use({ ...devices["Pixel 5"] });

const lastPly = (page) =>
  page.evaluate(() => {
    const { position } = window.app.$store.state.game;
    return position.ply && position.ply.text;
  });

// The app at its 2D board, a game of a few moves on it
const openApp = async (page) => {
  await page.goto("/");
  await page.waitForFunction(() => window.app && window.app.$game);
  await page.evaluate(async () => {
    const { dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", ["board3D", false]);
    await dispatch("ui/SET_UI", ["board25D", false]);
    await dispatch("game/ADD_GAME", {
      ptn: '[Size "5"]\n\n1. a1 e5 2. c3 e4',
      name: "Phone Game",
    });
  });
  await expect.poll(() => lastPly(page)).toBe("e4");
};
const open = async (page, route, selector) => {
  await page.evaluate(async (route) => {
    await window.app.$router.push(route).catch(() => {});
  }, route);
  const card = page.locator(selector);
  await expect(card).toBeVisible();
  await expect(page.locator('.q-dialog [class*="-enter-active"]')).toHaveCount(
    0
  );
  return card;
};

// The board's squares no card covers, by their centres
const reachable = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".board-container .square[data-coord]")]
      .filter((square) => {
        const rect = square.getBoundingClientRect();
        const hit = document.elementFromPoint(
          rect.left + rect.width / 2,
          rect.top + rect.height / 2
        );
        return hit && !hit.closest(".q-dialog");
      })
      .map((square) => square.dataset.coord)
      .sort()
  );

test("on a phone, the board above the materials sheet is playable", async ({
  page,
}) => {
  await openApp(page);
  const card = await open(
    page,
    "/materials",
    ".materials-config .dialog-content"
  );
  const sheet = await card.boundingBox();
  const viewport = page.viewportSize();
  // A sheet over the foot of the screen, no taller than 60% of it
  expect(sheet.y + sheet.height).toBeCloseTo(viewport.height, 0);
  expect(sheet.height).toBeLessThanOrEqual(viewport.height * 0.6 + 1);
  // The board's top row is above it, and plays
  const square = page.locator('.square[data-coord="a5"]');
  const box = await square.boundingBox();
  expect(box.y + box.height).toBeLessThanOrEqual(sheet.y);
  expect(await reachable(page)).toContain("a5");
  await square.tap({ timeout: 5000 });
  await expect.poll(() => lastPly(page)).toBe("a5");
  await expect(card).toBeVisible();
});

test("on a phone, the theme editor is seamless", async ({ page }) => {
  await openApp(page);
  const card = await open(page, "/theme", ".theme-config .dialog-content");
  await expect(page.locator(".q-dialog__backdrop")).toHaveCount(0);
  // What it leaves uncovered takes taps: the PTN panel's button
  const before = await page.evaluate(() => window.app.$store.state.ui.showPTN);
  await page.locator(".q-header .q-btn").first().tap({ timeout: 5000 });
  await expect
    .poll(() => page.evaluate(() => window.app.$store.state.ui.showPTN))
    .toBe(!before);
  await expect(card).toBeVisible();
});

test("on a phone, the other editor opens in the editor's place", async ({
  page,
}) => {
  await openApp(page);
  const materials = await open(
    page,
    "/materials",
    ".materials-config .dialog-content"
  );
  await materials.locator("[data-editor-other]").tap();
  const theme = page.locator(".theme-config .dialog-content");
  await expect(theme).toBeVisible();
  await expect(materials).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.app.$route.path))
    .toBe("/theme");
  // One at a time: back the other way, then out to where it began
  await theme.locator("[data-editor-other]").tap();
  await expect(materials).toBeVisible();
  await expect(theme).toHaveCount(0);
  await materials.getByRole("button", { name: "Close" }).tap();
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.app.$route.path))
    .toBe("/");
});
