// @ts-check
const { clickBeside, test, expect } = require("./helpers");

/**
 * A click on the background closes a dialog, unless it's an edit dialog with
 * changes that haven't been saved.
 */

const open = async (page, path) => {
  await page.evaluate(async (path) => {
    await window.app.$router.push(path).catch(() => {});
  }, path);
  await expect(dialog(page)).toHaveCount(1);
  // Let the opening transition finish, so the click lands on the backdrop
  await page.waitForTimeout(400);
};
const dialog = (page) => page.locator(".q-dialog");
// The corner of the screen, well outside any dialog that isn't maximized
const clickBackground = (page) => page.mouse.click(5, 5);

test.describe("clicking a dialog's background", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.evaluate(async () => {
      await window.app.$router.push("/").catch(() => {});
    });
    await expect(dialog(page)).toHaveCount(0);
  });

  for (const path of ["/image", "/gif", "/embed", "/add", "/settings"]) {
    test(`closes ${path}`, async ({ page }) => {
      await open(page, path);
      await clickBackground(page);
      await expect(dialog(page)).toHaveCount(0);
    });
  }

  test("closes Edit Game until something is changed", async ({ page }) => {
    await open(page, "/info/edit");
    await clickBackground(page);
    await expect(dialog(page)).toHaveCount(0);

    await open(page, "/info/edit");
    await page.locator('.q-dialog input[name="player1"]').fill("Someone");
    await clickBackground(page);
    await page.waitForTimeout(400);
    await expect(dialog(page)).toHaveCount(1);
  });

  test("closes Edit PTN until something is changed", async ({ page }) => {
    await open(page, "/edit");
    await clickBackground(page);
    await expect(dialog(page)).toHaveCount(0);

    await open(page, "/edit");
    await page.locator(".q-dialog textarea").first().click();
    await page.keyboard.press("End");
    await page.keyboard.type(" ");
    await page.keyboard.type("{note}");
    await clickBackground(page);
    await page.waitForTimeout(400);
    await expect(dialog(page)).toHaveCount(1);
  });

  // The theme editor is seamless: it has no backdrop, and a click beside it
  // is the page's, as with no dialog open (src/utils/seamlessDialogs.js).
  // So it stays open, its theme changed or not.
  const stillOpen = async (page) => {
    // (a close would have begun on the click: two frames on, none has)
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve))
        )
    );
    await expect(dialog(page)).toHaveCount(1);
    await expect(
      page.locator('.q-dialog [class*="-leave-active"]')
    ).toHaveCount(0);
    expect(await page.evaluate(() => window.app.$route.path)).toBe("/theme");
  };

  test("leaves the theme editor open on a click beside it, unchanged", async ({
    page,
  }) => {
    await open(page, "/theme");
    expect(await clickBeside(page)).toBe(true);
    await stillOpen(page);
  });

  test("leaves the theme editor open on a click beside it, changed", async ({
    page,
  }) => {
    await open(page, "/theme");
    const editor = page.locator(".theme-config");
    await editor.getByLabel("Name", { exact: true }).fill("Changed Theme");
    expect(await clickBeside(page)).toBe(true);
    await stillOpen(page);
    // (closed, its changes discarded, for the next test)
    await editor.getByRole("button", { name: "Cancel" }).click();
    await page
      .locator(".q-dialog-plugin")
      .getByRole("button", { name: "Discard" })
      .click();
    await expect(dialog(page)).toHaveCount(0);
  });

  test("closes an engine's editor until something is changed", async ({
    page,
  }) => {
    await open(page, "/engine/tiltak");
    await clickBackground(page);
    await expect(dialog(page)).toHaveCount(0);

    await open(page, "/engine/tiltak");
    await page.locator(".q-dialog").getByLabel("Blunder (??)").fill("-30");
    await clickBackground(page);
    await page.waitForTimeout(400);
    await expect(dialog(page)).toHaveCount(1);
  });
});
