// @ts-check
const { test, expect } = require("@playwright/test");
const { compressToEncodedURIComponent: compress } = require("lz-string");
const { useWebGLArgs } = require("./scene-helpers");

// On the GPU where WEBGL_ARGS says, as the other 3D specs: under software
// rendering a 3D board's first programs take some 20 s to compile, in which
// the page (an embed's frame too) answers nothing
useWebGLArgs(test);

/**
 * The 3D button over the board, between Board Preferences and Transform
 * Board: it switches the board between 2D and the tilted view used last
 * (2.5D or 3D, by the Board View setting), as the D hotkey does. A
 * right-click or long-press switches to the other tilted view. An embed
 * shows it only with showBoard3DBtn.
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
const boardView = (root) =>
  root.evaluate(() => window.app.$store.getters["ui/boardView"]);
const setUI = (page, key, value) =>
  page.evaluate(
    ([key, value]) => window.app.$store.dispatch("ui/SET_UI", [key, value]),
    [key, value]
  );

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
  // (the board drawn: in 3D, its pieces are the scene's, not .stone)
  await frame.locator(".stone, .board-scene-canvas").first().waitFor();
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
    // Fullscreen, then the three side by side, then the highlighter
    expect(await buttonOrder(page)).toEqual([
      "other",
      "prefs",
      "3d",
      "transform",
      "other",
    ]);
  });

  test("is disabled where the Board View row is: a link that names it", async ({
    page,
  }) => {
    await page.goto("/" + compress(PTN) + "&board3D=true");
    await page.waitForSelector(".stone");
    const button = page.locator(".board-toggles .board-3d-btn");
    await expect(button).toHaveClass(/disabled/);
  });

  test("switches the board between 2D and the tilted view used last, as D does", async ({
    page,
  }) => {
    const button = page.locator(".board-toggles .board-3d-btn");
    // Never tilted: 3D, as D's
    await button.click();
    await expect.poll(() => boardView(page)).toBe("3d");
    // (the 2D board stays until the scene shows, whose first programs
    // compile slowly under software rendering)
    await expect(page.locator(".board-space.board-3D")).toHaveCount(1, {
      timeout: 240000,
    });
    await button.click();
    await expect.poll(() => boardView(page)).toBe("2d");
    // (and the scene until it lies flat)
    await expect(page.locator(".board-space.board-3D")).toHaveCount(0, {
      timeout: 60000,
    });
    // 2.5D chosen last
    await setUI(page, "board25D", true);
    await button.click();
    await expect.poll(() => boardView(page)).toBe("2.5d");
    await button.click();
    await expect.poll(() => boardView(page)).toBe("2d");
    // The hotkey still does
    // With nothing focused, as after a click elsewhere
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press("d");
    await expect.poll(() => boardView(page)).toBe("2.5d");
    await page.keyboard.press("d");
    await expect.poll(() => boardView(page)).toBe("2d");
  });

  test("its icon and hint show what it switches to, with the hotkey", async ({
    page,
  }) => {
    const button = page.locator(".board-toggles .board-3d-btn");
    const tooltip = page.locator(".q-tooltip").last();
    const hint = async (text) => {
      await page.mouse.move(600, 600);
      await expect(page.locator(".q-tooltip")).toHaveCount(0);
      await button.hover();
      await expect(tooltip).toContainText(text);
      await expect(tooltip).toContainText("Hotkey: D");
    };
    await hint("3D Board");
    await expect(button.locator(".q-icon")).toHaveClass(/mdi-rotate-3d/);
    await button.click();
    await expect.poll(() => boardView(page)).toBe("3d");
    await expect(button.locator(".q-icon")).toHaveClass(/mdi-checkerboard/);
    await hint("2D Board");
    // With 2.5D the view it goes back to
    await setUI(page, "board25D", true);
    await setUI(page, "board3D", false);
    await expect(button.locator(".q-icon")).toHaveClass(/mdi-rotate-3d/);
    await hint("2.5D Board");
    await button.click();
    await expect.poll(() => boardView(page)).toBe("2.5d");
    await expect(button.locator(".q-icon")).toHaveClass(/mdi-checkerboard/);
    await hint("2D Board");
  });

  test("a right-click switches to the other tilted view", async ({ page }) => {
    const button = page.locator(".board-toggles .board-3d-btn");
    const rightClick = () => button.click({ button: "right" });
    // From 2D: the tilted view a click wouldn't open
    await rightClick();
    await expect.poll(() => boardView(page)).toBe("2.5d");
    await expect(page.locator(".board-space.board-3D")).toHaveCount(1);
    await expect(page.locator(".board-space.board-scene")).toHaveCount(0);
    // Back and forth between the two
    await rightClick();
    await expect.poll(() => boardView(page)).toBe("3d");
    // (the scene's first programs compile slowly under software rendering)
    await expect(page.locator(".board-space.board-scene")).toHaveCount(1, {
      timeout: 240000,
    });
    await rightClick();
    await expect.poll(() => boardView(page)).toBe("2.5d");
    // A click then goes to 2D, and back to the one used last
    await button.click();
    await expect.poll(() => boardView(page)).toBe("2d");
    await button.click();
    await expect.poll(() => boardView(page)).toBe("2.5d");
    // No menu of the browser's
    expect(
      await page.evaluate(() => {
        const event = new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
        });
        document
          .querySelector(".board-toggles .board-3d-btn")
          .dispatchEvent(event);
        return event.defaultPrevented;
      })
    ).toBe(true);
  });

  test("its hint names what a right-click switches to", async ({ page }) => {
    const button = page.locator(".board-toggles .board-3d-btn");
    const tooltip = page.locator(".q-tooltip").last();
    await button.hover();
    await expect(tooltip).toContainText("Right-click: 2.5D Board");
    await page.mouse.move(600, 600);
    await expect(page.locator(".q-tooltip")).toHaveCount(0);
    await setUI(page, "board25D", true);
    await button.hover();
    await expect(tooltip).toContainText("Right-click: 3D Board");
  });

  // Where the browser can't draw the 3D scene the board shows 2.5D for 3D
  // (Board.vue sceneUnavailable), and the hint says so, from the first
  // time it shows
  test("its hint says 2.5D where the browser can't draw 3D", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
        return /webgl/.test(type) ? null : getContext.call(this, type, ...rest);
      };
    });
    await openGame(page);
    const button = page.locator(".board-toggles .board-3d-btn");
    const tooltip = page.locator(".q-tooltip").last();
    await button.hover();
    await expect(tooltip).toContainText("2.5D Board");
    await expect(tooltip).not.toContainText("3D Board");
    expect(await page.evaluate(() => window.app.$store.state.ui.webGL)).toBe(
      false
    );
    // What it switches to: the 2.5D board
    await button.click();
    await expect.poll(() => boardView(page)).toBe("3d");
    await expect(page.locator(".board-space.board-3D")).toHaveCount(1);
    await expect(page.locator(".board-space.board-scene")).toHaveCount(0);
    expect(
      await page.locator(".board-container .stone").count()
    ).toBeGreaterThan(0);
  });

  test("a right-click does nothing where the browser can't draw 3D", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
        return /webgl/.test(type) ? null : getContext.call(this, type, ...rest);
      };
    });
    await openGame(page);
    const button = page.locator(".board-toggles .board-3d-btn");
    await button.click({ button: "right" });
    await expect
      .poll(() => page.evaluate(() => window.app.$store.state.ui.webGL))
      .toBe(false);
    expect(await boardView(page)).toBe("2d");
    await button.hover();
    const tooltip = page.locator(".q-tooltip").last();
    await expect(tooltip).toContainText("2.5D Board");
    await expect(tooltip).not.toContainText("Right-click");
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
    // (once the scene shows: slowly, under software rendering)
    await expect(frame.locator(".board-space.board-3D")).toHaveCount(1, {
      timeout: 240000,
    });
  });

  test("an embed's link can open it in 3D", async ({ page }) => {
    const { frame, contentFrame } = await openEmbed(page, "&board3D=true");
    await expect(frame.locator(".board-space.board-3D")).toHaveCount(1);
    expect(await board3D(contentFrame)).toBe(true);
    expect(await boardView(contentFrame)).toBe("3d");
  });
});
