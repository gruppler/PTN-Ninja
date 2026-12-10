// @ts-check
const { test, expect } = require("@playwright/test");
const { compressToEncodedURIComponent: compress } = require("lz-string");

/**
 * The 3D button over the board, between Board Preferences and Transform
 * Board: it switches the board between 2D and 3D, as the 3D Board row and
 * the D hotkey do. An embed shows it only with showBoard3DBtn.
 */

const PTN = '[Size "5"]\n\n1. a1 e5 2. c3 d4';

const openGame = async (page) => {
  await page.goto("/" + compress(PTN));
  await page.waitForFunction(() => window.app && window.app.$store, null, {
    timeout: 30000,
  });
  await page.waitForSelector(".stone");
  await page.evaluate(() =>
    window.app.$store.dispatch("ui/SET_UI", ["board3D", false])
  );
};

const board3D = (root) =>
  root.evaluate(() => window.app.$store.state.ui.board3D);

// The board toggles' buttons, by a class each has or by its icon
const buttonOrder = (root) =>
  root.evaluate(() =>
    [...document.querySelectorAll(".board-toggles > .q-btn")].map((btn) =>
      btn.classList.contains("board-prefs-btn")
        ? "prefs"
        : btn.classList.contains("board-3d-btn")
        ? "3d"
        : btn.classList.contains("board-transform-btn")
        ? "transform"
        : "other"
    )
  );

// A page embedding the app at the size given, the way a parent site would
const openEmbed = async (page, params, size = [900, 700]) => {
  await page.route("**/embed-host", (route) =>
    route.fulfill({
      contentType: "text/html",
      body:
        '<style>body{margin:0}</style><iframe id="embed" ' +
        `style="width:${size[0]}px;height:${size[1]}px;border:0" ` +
        `src="/${compress(PTN)}${params}" allowfullscreen></iframe>`,
    })
  );
  await page.goto("/embed-host");
  const frame = page.frameLocator("#embed");
  await frame.locator(".stone").first().waitFor();
  const handle = await page.locator("#embed").elementHandle();
  const contentFrame = await handle.contentFrame();
  await contentFrame.waitForFunction(() => window.app && window.app.$store);
  return { frame, contentFrame };
};

test.describe("3D button", () => {
  test.beforeEach(async ({ page }) => {
    await openGame(page);
  });

  test("sits between Board Preferences and Transform Board", async ({
    page,
  }) => {
    // Fullscreen, then the three side by side, then the highlighter and
    // the arrow tool
    expect(await buttonOrder(page)).toEqual([
      "other",
      "prefs",
      "3d",
      "transform",
      "other",
      "other",
    ]);
  });

  test("is disabled where the 3D Board row is: a link that names it", async ({
    page,
  }) => {
    await page.goto("/" + compress(PTN) + "&board3D=true");
    await page.waitForSelector(".stone");
    const button = page.locator(".board-toggles .board-3d-btn");
    await expect(button).toHaveClass(/disabled/);
  });

  test("switches the board between 2D and 3D, as D does", async ({ page }) => {
    const button = page.locator(".board-toggles .board-3d-btn");
    await button.click();
    await expect.poll(() => board3D(page)).toBe(true);
    await expect(page.locator(".board-space.board-3D")).toHaveCount(1);
    await button.click();
    await expect.poll(() => board3D(page)).toBe(false);
    await expect(page.locator(".board-space.board-3D")).toHaveCount(0);
    // The hotkey still does
    // With nothing focused, as after a click elsewhere
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press("d");
    await expect.poll(() => board3D(page)).toBe(true);
    await page.keyboard.press("d");
    await expect.poll(() => board3D(page)).toBe(false);
  });

  test("its icon and hint show what it switches to, with the hotkey", async ({
    page,
  }) => {
    const button = page.locator(".board-toggles .board-3d-btn");
    await button.hover();
    await expect(page.locator(".q-tooltip")).toContainText("3D Board");
    await expect(page.locator(".q-tooltip")).toContainText("Hotkey: D");
    await expect(button.locator(".q-icon")).toHaveClass(/mdi-rotate-3d/);
    await button.click();
    await expect.poll(() => board3D(page)).toBe(true);
    await expect(button.locator(".q-icon")).toHaveClass(/mdi-checkerboard/);
    await page.mouse.move(600, 600);
    await button.hover();
    await expect(page.locator(".q-tooltip").last()).toContainText("2D Board");
  });
});

test.describe("3D button in an embed", () => {
  test("is hidden unless showBoard3DBtn, and shown with it", async ({
    page,
  }) => {
    let { frame } = await openEmbed(page, "&showBoardPrefsBtn=true");
    await expect(frame.locator(".board-toggles .board-prefs-btn")).toHaveCount(
      1
    );
    await expect(frame.locator(".board-toggles .board-3d-btn")).toHaveCount(0);

    ({ frame } = await openEmbed(page, "&showBoard3DBtn=true"));
    const button = frame.locator(".board-toggles .board-3d-btn");
    await expect(button).toHaveCount(1);
    await button.click();
    await expect(frame.locator(".board-space.board-3D")).toHaveCount(1);
  });

  test("an embed's link can open it in 3D", async ({ page }) => {
    const { frame, contentFrame } = await openEmbed(page, "&board3D=true");
    await expect(frame.locator(".board-space.board-3D")).toHaveCount(1);
    expect(await board3D(contentFrame)).toBe(true);
  });
});
