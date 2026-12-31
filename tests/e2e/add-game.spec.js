// @ts-check
const { openApp, test, expect } = require("./helpers");

/**
 * The Add Game dialog: a Local tab and an Online tab, reopened on the one used
 * last.
 */

const dialog = (page) => page.locator(".add-game");
const activeTab = (page) => dialog(page).locator(".q-tab--active");
const gameCount = (page) =>
  page.evaluate(() => window.app.$store.state.game.list.length);

const go = (page, location) =>
  page.evaluate(async (location) => {
    await window.app.$router.push(location).catch(() => {});
  }, location);

async function closeDialog(page) {
  await dialog(page)
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(dialog(page)).toHaveCount(0);
}

test.beforeEach(async ({ page }) => {
  await go(page, "/");
  await expect(dialog(page)).toHaveCount(0);
  await page.evaluate(() =>
    window.app.$store.dispatch("ui/SET_UI", ["addGameTab", "local"])
  );
});

test("the button opens the dialog on the tab used last, after a reload too", async ({
  page,
}) => {
  await page.locator("#fab").click();
  await expect(activeTab(page)).toHaveText("Local");
  await dialog(page).getByRole("tab", { name: "Online" }).click();
  await expect(activeTab(page)).toHaveText("Online");
  await closeDialog(page);

  await openApp(page);
  await page.locator("#fab").click();
  await expect(activeTab(page)).toHaveText("Online");
  await expect(dialog(page).locator(".add-game-online")).toBeVisible();
});

test("Local shows Clipboard, Files and the new game form together", async ({
  page,
}) => {
  await page.locator("#fab").click();
  const local = dialog(page).locator(".add-game-local");
  await expect(local.locator(".add-clipboard")).toBeVisible();
  await expect(local.locator(".add-files")).toBeVisible();
  await expect(local.locator('input[name="player1"]')).toBeVisible();
  await expect(
    dialog(page).getByRole("button", { name: "Create", exact: true })
  ).toBeEnabled();
  await closeDialog(page);
});

test("a local game is two clicks from the board", async ({ page }) => {
  const before = await gameCount(page);
  // 1
  await page.locator("#fab").click();
  // 2
  await dialog(page)
    .getByRole("button", { name: "Create", exact: true })
    .click();
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => gameCount(page)).toBe(before + 1);
});

test("pasting a game is two clicks from the board", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() =>
    navigator.clipboard.writeText('[Size "5"]\n[Player1 "Pasted"]\n\n1. a1 e5')
  );
  // 1
  await page.locator("#fab").click();
  // 2
  await dialog(page).locator(".add-clipboard").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(() => window.app.$store.state.game.ptn.tags.player1)
    )
    .toBe("Pasted");
});

test("N opens Local and O opens Online", async ({ page }) => {
  await page.keyboard.press("o");
  await expect(activeTab(page)).toHaveText("Online");
  await page.keyboard.press("n");
  await expect(activeTab(page)).toHaveText("Local");
  await page.keyboard.press("n");
  await expect(dialog(page)).toHaveCount(0);

  await page.keyboard.press("Shift+O");
  await expect(activeTab(page)).toHaveText("Online");
  await expect(page).toHaveURL(/\/add\/online\/discord\/new$/);
  await page.keyboard.press("Shift+O");
  await expect(dialog(page)).toHaveCount(0);

  // L: the tab used last
  await page.keyboard.press("l");
  await expect(activeTab(page)).toHaveText("Online");
  await page.keyboard.press("l");
  await expect(dialog(page)).toHaveCount(0);
});
