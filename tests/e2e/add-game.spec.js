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
  for (const name of ["Local", "Online"]) {
    await expect(
      dialog(page).getByRole("tab", { name }).locator(".q-icon")
    ).toBeVisible();
  }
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

  // O is for the list and Shift+O for the form: each shows its own from the
  // other's, and closes only its own
  const list = dialog(page).locator(".game-table");
  const form = dialog(page).locator(".discord-game");
  await page.keyboard.press("o");
  await expect(list).toBeVisible();
  await page.keyboard.press("Shift+O");
  await expect(form).toBeVisible();
  await expect(list).toHaveCount(0);
  await page.keyboard.press("o");
  await expect(list).toBeVisible();
  await expect(form).toHaveCount(0);
  await page.keyboard.press("o");
  await expect(dialog(page)).toHaveCount(0);

  // L: the tab used last
  await page.keyboard.press("l");
  await expect(activeTab(page)).toHaveText("Online");
  await page.keyboard.press("l");
  await expect(dialog(page)).toHaveCount(0);
});

test("signed out, the Online tab has no form buttons", async ({ page }) => {
  const button = (name) =>
    dialog(page).getByRole("button", { name, exact: true });
  await page.locator("#fab").click();
  await expect(button("More")).toBeVisible();
  for (const path of ["/add/online/discord", "/add/online/discord/new"]) {
    await go(page, path);
    await expect(
      dialog(page).locator(
        path.endsWith("new") ? ".discord-game" : ".game-table"
      )
    ).toBeVisible();
    await expect(button("More")).toHaveCount(0);
    await expect(button("Create")).toHaveCount(0);
    await expect(button("Cancel")).toBeVisible();
  }
});

const path = (page) => page.evaluate(() => window.app.$route.path);

const idField = (page) => dialog(page).getByLabel("PlayTak Game ID");

/** Nothing is asked of playtak.com */
const stubPlayTak = (page) =>
  page.routeWebSocket(
    (url) => String(url).includes("/ws"),
    () => {}
  );

async function copy(page, text) {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate((text) => navigator.clipboard.writeText(text), text);
}

/** Paste a PlayTak game ID from the Local tab, which leads to its list */
async function pastePlayTakID(page) {
  await stubPlayTak(page);
  await copy(page, "123456");
  await page.locator("#fab").click();
  await expect.poll(() => path(page)).toBe("/add/local");
  await dialog(page).locator(".add-clipboard").click();
  await expect(activeTab(page)).toHaveText("Online");
  await expect(idField(page)).toHaveValue("123456");
}

test("Back from a pasted PlayTak ID returns to Local", async ({ page }) => {
  await pastePlayTakID(page);
  await page.goBack();
  await expect(activeTab(page)).toHaveText("Local");
  await closeDialog(page);
  await expect.poll(() => path(page)).toBe("/");
});

test("a pasted PlayTak ID opens with Enter, and the dialog closes", async ({
  page,
}) => {
  await page.route("**/v1/games-history/**", (route) =>
    route.fulfill({ status: 404, body: "" })
  );
  await pastePlayTakID(page);
  await page.evaluate(() => {
    window.__opened = [];
    window.app.$store.subscribeAction(({ type, payload }) => {
      if (type === "game/ADD_PLAYTAK_GAMES") {
        window.__opened.push(payload.ids);
      }
    });
  });
  await expect(idField(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.__opened))
    .toEqual([["123456"]]);
  await expect(dialog(page)).toHaveCount(0);
  // All the way back to the board, not to the dialog's own address
  await expect.poll(() => path(page)).toBe("/");
  await page.locator("#fab").click();
  await expect(dialog(page)).toBeVisible();
});

/** + opens the dialog, from the board */
async function expectReopens(page) {
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => path(page)).toBe("/");
  await page.locator("#fab").click();
  await expect(dialog(page)).toBeVisible();
  // The tab used last, not one passed on the way back
  await expect(activeTab(page)).toHaveText("Online");
  await closeDialog(page);
}

test("a PlayTak ID pasted with Ctrl+V can be cancelled", async ({ page }) => {
  await stubPlayTak(page);
  await copy(page, "123456");
  await page.locator("#fab").click();
  await expect.poll(() => path(page)).toBe("/add/local");
  await page.keyboard.press("Control+v");
  await expect(idField(page)).toHaveValue("123456");
  await closeDialog(page);
  await expectReopens(page);
});

test("a pasted PlayTak ID can be cancelled after a reload", async ({
  page,
}) => {
  await pastePlayTakID(page);
  await page.reload();
  await expect(idField(page)).toBeVisible();
  await closeDialog(page);
  await expectReopens(page);
});

test("opened in a tab of its own, the dialog closes to the board", async ({
  page: opener,
}) => {
  await stubPlayTak(opener);
  // With nothing before it to go back to
  const opened = opener.context().waitForEvent("page");
  await opener.evaluate(() => {
    window.open("/add/online/discord");
  });
  const page = await opened;
  await expect(dialog(page).locator(".game-table")).toBeVisible({
    timeout: 30000,
  });
  expect(await page.evaluate(() => window.history.length)).toBe(1);
  await closeDialog(page);
  await expectReopens(page);
  await page.close();
});

test("typed PlayTak IDs give way only to pasted ones", async ({ page }) => {
  await pastePlayTakID(page);
  await idField(page).fill("777, 888");
  const tab = (name) => dialog(page).getByRole("tab", { name });
  await copy(page, "999");
  await tab("Local").click();
  await expect(idField(page)).toHaveCount(0);
  await tab("Online").click();
  await expect(idField(page)).toBeVisible();
  // Past the clipboard being read
  await page.waitForTimeout(500);
  await expect(idField(page)).toHaveValue("777, 888");

  // With Ctrl+V, outside the field
  await dialog(page).locator(".online-about").click();
  await idField(page).blur();
  await page.keyboard.press("Control+v");
  await expect(idField(page)).toHaveValue("999");

  // From the Clipboard row
  await idField(page).fill("777");
  await copy(page, "555");
  await tab("Local").click();
  await dialog(page).locator(".add-clipboard").click();
  await expect(idField(page)).toHaveValue("555");
});
