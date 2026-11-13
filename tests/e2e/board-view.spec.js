// @ts-check
const { compressToEncodedURIComponent: compress } = require("lz-string");
const { test, expect, openApp } = require("./helpers");

/**
 * The board is shown in one of three views: 2D, 2.5D (the CSS-tilted board)
 * or 3D. They're stored as two flags, board3D and board25D, which older
 * settings and embeds already carry.
 */

const setUI = (page, key, value) =>
  page.evaluate(
    ([key, value]) => window.app.$store.dispatch("ui/SET_UI", [key, value]),
    [key, value]
  );
const flags = (page) =>
  page.evaluate(() => {
    const { board3D, board25D } = window.app.$store.state.ui;
    return { board3D, board25D };
  });
const view = (page) =>
  page.evaluate(() => window.app.$store.getters["ui/boardView"]);
// The row as the Settings UI sees it
const row = (page, id) =>
  page.evaluate((id) => {
    const r = window.app.$settingsRegistry;
    return r.entryState(
      window.app.$store.state,
      window.app.$store.getters["game/disabledOptions"],
      r.byId(id)
    );
  }, id);
const choose = (page, value) =>
  page.evaluate((value) => {
    const r = window.app.$settingsRegistry;
    return r.setValue(window.app.$store.dispatch, r.byId("ui:board3D"), value);
  }, value);

test.describe("board view", () => {
  test.afterEach(async ({ page }) => {
    // The page is shared by the worker's tests
    await setUI(page, "board3D", false);
    await setUI(page, "board25D", false);
  });

  test.beforeEach(async ({ page }) => {
    await openApp(page);
    await setUI(page, "board3D", false);
    await setUI(page, "board25D", false);
  });

  test("the flags map to views", async ({ page }) => {
    for (const [board3D, board25D, expected] of [
      [false, false, "2d"],
      [false, true, "2d"],
      [true, true, "2.5d"],
      [true, false, "3d"],
    ]) {
      await setUI(page, "board3D", board3D);
      await setUI(page, "board25D", board25D);
      expect(await view(page)).toBe(expected);
      expect((await row(page, "ui:board3D")).value).toBe(expected);
    }
  });

  test("choosing a view sets the flags", async ({ page }) => {
    await choose(page, "2.5d");
    expect(await flags(page)).toEqual({ board3D: true, board25D: true });
    await choose(page, "3d");
    expect(await flags(page)).toEqual({ board3D: true, board25D: false });
    await choose(page, "2.5d");
    await choose(page, "2d");
    // 2D leaves the tilted choice alone, so D can return to it
    expect(await flags(page)).toEqual({ board3D: false, board25D: true });
  });

  test("old settings read as 3D", async ({ page }) => {
    // What a browser that had 3D on before this change holds
    await setUI(page, "board3D", true);
    await setUI(page, "board25D", false);
    expect(await view(page)).toBe("3d");
    expect((await row(page, "ui:orthographic")).disabled).toBe(false);
    expect(await page.locator(".board-space.board-3D").count()).toBe(1);
  });

  test("the Board View row shows its hotkey", async ({ page }) => {
    await page.evaluate(async () => {
      await window.app.$router.push("/settings/board/scene3d").catch(() => {});
    });
    const row = page.locator('.settings-dialog [data-setting="ui:board3D"]');
    await expect(row).toBeVisible();
    await expect(row.locator(".setting-hotkey")).toHaveText("D");
    // It's sized and colored like the hints on toggle rows, in a dark theme
    // and a light one
    const style = (locator) =>
      locator.evaluate((el) => {
        const { fontSize, color } = getComputedStyle(el);
        return { fontSize, color };
      });
    try {
      for (const id of ["classic", "fresh"]) {
        await setUI(page, "themeID", id);
        await expect
          .poll(() => page.evaluate(() => window.app.$store.state.ui.themeID))
          .toBe(id);
        const hint = (setting) =>
          page
            .locator(`.settings-dialog [data-setting="${setting}"]`)
            .locator(".setting-hotkey");
        await expect
          .poll(
            async () =>
              (await style(hint("ui:board3D"))).color ===
                (
                  await style(hint("ui:axisLabels"))
                ).color &&
              (await style(hint("ui:board3D"))).fontSize ===
                (
                  await style(hint("ui:axisLabels"))
                ).fontSize,
            { message: id }
          )
          .toBe(true);
      }
    } finally {
      await setUI(page, "themeID", "classic");
    }
  });

  test("tilt settings are disabled in 2D", async ({ page }) => {
    await choose(page, "2d");
    expect((await row(page, "ui:orthographic")).disabled).toBe(true);
    expect((await row(page, "ui:perspective")).disabled).toBe(true);
    await choose(page, "2.5d");
    expect((await row(page, "ui:orthographic")).disabled).toBe(false);
    expect(await page.locator(".board-space.board-3D").count()).toBe(1);
  });
});

test("D returns to the tilted view used last", async ({ page }) => {
  await page.goto("/" + compress('[Size "5"]\n\n1. a1 e5'));
  await page.waitForFunction(() => window.app && window.app.$store, {
    timeout: 30000,
  });
  await page.waitForSelector(".stone");
  await setUI(page, "board3D", false);
  await setUI(page, "board25D", false);
  await page.locator(".board").click({ position: { x: 2, y: 2 } });
  await page.keyboard.press("Escape");
  await choose(page, "2.5d");
  await page.keyboard.press("d");
  await expect.poll(() => view(page)).toBe("2d");
  await page.keyboard.press("d");
  await expect.poll(() => view(page)).toBe("2.5d");
  await choose(page, "3d");
  await page.keyboard.press("d");
  await expect.poll(() => view(page)).toBe("2d");
  await page.keyboard.press("d");
  await expect.poll(() => view(page)).toBe("3d");
  await setUI(page, "board3D", false);
  await setUI(page, "board25D", false);
});

test("an embed's URL chooses the view", async ({ page }) => {
  // Three embeds, each a fresh app, slow to load under software rendering
  test.setTimeout(360000);
  for (const [params, expected] of [
    ["&board3D=true", "3d"],
    ["&board3D=true&board25D=true", "2.5d"],
    ["&board25D=true", "2d"],
  ]) {
    const host = await page.context().newPage();
    await host.route("**/embed-host", (route) =>
      route.fulfill({
        contentType: "text/html",
        body:
          '<iframe id="embed" style="width:900px;height:700px" ' +
          `src="/${compress('[Size "5"]\n\n1. a1 e5')}${params}"></iframe>`,
      })
    );
    await host.goto("/embed-host", { timeout: 120000 });
    const frame = host.frameLocator("#embed");
    await expect
      .poll(
        () =>
          frame
            .locator("body")
            .evaluate(() => window.app.$store.getters["ui/boardView"]),
        { timeout: 120000 }
      )
      .toBe(expected);
    await expect(frame.locator(".board-space.board-3D")).toHaveCount(
      expected === "2d" ? 0 : 1,
      { timeout: 30000 }
    );
    await host.close();
  }
});
