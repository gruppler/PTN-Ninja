// @ts-check
const { test, expect, loadPTN, goTo, settled } = require("./helpers");

/**
 * Drawing on the board: the arrow tool and highlighter (saved marks, shown
 * only while a drawing mode is on) and the scratch marks drawn from anywhere
 * with Shift (highlights) or Ctrl (arrows), which clear when the position
 * changes, on Esc, or on C.
 */

const PTN = '[Size "5"]\n\n1. a1 e5 2. c3 c4';

const game = (page) =>
  page.evaluate(() => {
    const g = window.app.$store.state.game;
    return {
      arrowsEnabled: g.arrowsEnabled,
      highlighterEnabled: g.highlighterEnabled,
      squares: { ...g.highlighterSquares },
      arrows: g.highlighterArrows.map(({ from, to }) => from + ">" + to),
      tempSquares: { ...g.tempHighlighterSquares },
      tempArrows: g.tempHighlighterArrows.map(
        ({ from, to }) => from + ">" + to
      ),
      plies: window.app.$game.plies.length,
      plyID: g.position.plyID,
      selected: g.selected.pieces.length,
    };
  });

const arrowsDrawn = (page) => page.locator("svg.annotation-overlay");
const square = (page, coord) => page.locator(`.square[data-coord="${coord}"]`);

async function center(page, coord) {
  const box = await square(page, coord).boundingBox();
  if (!box) throw new Error("no square " + coord);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/**
 * Wait for the board to stop moving: a drawing mode's color bar opens and
 * closes under the board, which resizes it
 */
async function steady(page) {
  // The board waits up to 200ms for its space to settle, then animates, so
  // its squares have to hold still for longer than that
  let last = null;
  let since = 0;
  await expect
    .poll(
      async () => {
        const box = JSON.stringify(
          await page.evaluate(() =>
            ["a1", "e5"].map((coord) => {
              const rect = document
                .querySelector(`.square[data-coord="${coord}"]`)
                .getBoundingClientRect();
              return [rect.x, rect.y, rect.width];
            })
          )
        );
        if (box !== last) {
          last = box;
          since = Date.now();
        }
        return Date.now() - since >= 500;
      },
      { intervals: [100] }
    )
    .toBe(true);
}

/** Press a hotkey that toggles a drawing mode, and wait for the board */
async function toggleMode(page, key) {
  await page.keyboard.press(key);
  await steady(page);
}

/** Drag with the mouse from one square to another, in steps */
async function drag(page, from, to, { button = "left" } = {}) {
  const a = await center(page, from);
  const b = await center(page, to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down({ button });
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up({ button });
}

async function withKey(page, key, fn) {
  await page.keyboard.down(key);
  try {
    await fn();
  } finally {
    await page.keyboard.up(key);
  }
}

/** A fresh game at its end, with no drawing mode on and no marks */
async function fresh(page) {
  await loadPTN(page, PTN);
  await page.evaluate(async () => {
    const store = window.app.$store;
    await store.dispatch("game/SET_ARROWS_ENABLED", false);
    await store.dispatch("game/SET_HIGHLIGHTER_ENABLED", false);
    await store.dispatch("ui/SET_UI", ["arrowColor", ""]);
    await store.dispatch("ui/SET_UI", ["highlighterColor", ""]);
    await store.dispatch("ui/SET_UI", ["arrowOpacity", 75]);
  });
  // Nothing focused, so hotkeys land on the document
  await page.evaluate(() => document.activeElement?.blur());
  await steady(page);
}

test.describe("arrow drawing", () => {
  test.beforeEach(async ({ page }) => {
    await fresh(page);
  });

  test("A turns arrow mode on; a drag draws an arrow, snapped to the file", async ({
    page,
  }) => {
    await toggleMode(page, "a");
    await expect.poll(async () => (await game(page)).arrowsEnabled).toBe(true);

    // Leaning toward the file: b4 snaps to a4
    await drag(page, "a2", "b4");
    await expect.poll(async () => (await game(page)).arrows).toEqual(["a2>a4"]);
    await expect(arrowsDrawn(page)).toHaveCount(1);

    // No move was played
    const state = await game(page);
    expect(state.plies).toBe(4);
    expect(state.selected).toBe(0);
  });

  test("overlapping arrows fan out side by side", async ({ page }) => {
    await toggleMode(page, "a");
    await drag(page, "b1", "b4");
    await drag(page, "b2", "b5");
    await expect
      .poll(async () => (await game(page)).arrows)
      .toEqual(["b1>b4", "b2>b5"]);
    await expect(arrowsDrawn(page)).toHaveCount(2);
    // Both run up file b; without lanes their shafts would share one x
    const xs = await arrowsDrawn(page).evaluateAll((svgs) =>
      svgs.map((svg) => Number(svg.querySelector("line").getAttribute("x1")))
    );
    expect(Math.abs(xs[0] - xs[1])).toBeGreaterThan(0.05);
  });

  test("drawing an arrow again in its color removes it; right-drag erases", async ({
    page,
  }) => {
    await toggleMode(page, "a");
    await drag(page, "a2", "d2");
    await drag(page, "b1", "b4");
    await expect.poll(async () => (await game(page)).arrows).toHaveLength(2);

    await drag(page, "a2", "d2");
    await expect.poll(async () => (await game(page)).arrows).toEqual(["b1>b4"]);

    // Right-button drag over the arrow erases it
    await drag(page, "b3", "b3", { button: "right" });
    await expect.poll(async () => (await game(page)).arrows).toEqual([]);
    await expect(arrowsDrawn(page)).toHaveCount(0);
  });

  test("a click without a drag highlights, in arrow mode and highlighter mode", async ({
    page,
  }) => {
    await toggleMode(page, "a");
    await square(page, "d1").click();
    await expect
      .poll(async () => Object.keys((await game(page)).squares))
      .toEqual(["d1"]);
    await expect(square(page, "d1")).toHaveClass(/highlighted/);

    // H switches to the highlighter, which turns arrow mode off
    await toggleMode(page, "h");
    await expect
      .poll(async () => (await game(page)).highlighterEnabled)
      .toBe(true);
    expect((await game(page)).arrowsEnabled).toBe(false);
    await square(page, "d2").click();
    await expect
      .poll(async () => Object.keys((await game(page)).squares).sort())
      .toEqual(["d1", "d2"]);
    expect((await game(page)).plies).toBe(4);
  });

  test("saved marks show only while a drawing mode is on", async ({ page }) => {
    await toggleMode(page, "a");
    await drag(page, "a2", "a5");
    await square(page, "e1").click();
    await expect(arrowsDrawn(page)).toHaveCount(1);
    await expect(square(page, "e1")).toHaveClass(/highlighted/);

    await toggleMode(page, "a");
    await expect.poll(async () => (await game(page)).arrowsEnabled).toBe(false);
    await expect(arrowsDrawn(page)).toHaveCount(0);
    await expect(square(page, "e1")).not.toHaveClass(/highlighted/);
    // Still saved
    const state = await game(page);
    expect(state.arrows).toEqual(["a2>a5"]);
    expect(Object.keys(state.squares)).toEqual(["e1"]);

    await toggleMode(page, "a");
    await expect(arrowsDrawn(page)).toHaveCount(1);
    await expect(square(page, "e1")).toHaveClass(/highlighted/);
  });

  test("the opacity setting applies to drawn arrows", async ({ page }) => {
    await toggleMode(page, "a");
    await drag(page, "a2", "a5");
    const opacity = () =>
      arrowsDrawn(page).locator("g").first().getAttribute("opacity");
    await expect.poll(opacity).toBe("0.75");
    await page.evaluate(() =>
      window.app.$store.dispatch("ui/SET_UI", ["arrowOpacity", 40])
    );
    await expect.poll(opacity).toBe("0.4");
  });
});

test.describe("scratch marks", () => {
  test.beforeEach(async ({ page }) => {
    await fresh(page);
  });

  test("Ctrl-drag outside a mode draws a scratch arrow and plays nothing", async ({
    page,
  }) => {
    await withKey(page, "Control", () => drag(page, "b2", "b5"));
    await expect
      .poll(async () => (await game(page)).tempArrows)
      .toEqual(["b2>b5"]);
    const state = await game(page);
    expect(state.arrows).toEqual([]);
    expect(state.plies).toBe(4);
    expect(state.selected).toBe(0);
    await expect(arrowsDrawn(page)).toHaveCount(1);
  });

  test("Shift-click highlights without playing a move", async ({ page }) => {
    const before = await game(page);
    await withKey(page, "Shift", () => square(page, "b4").click());
    await expect
      .poll(async () => Object.keys((await game(page)).tempSquares))
      .toEqual(["b4"]);
    const state = await game(page);
    expect(state.plies).toBe(before.plies);
    expect(state.plyID).toBe(before.plyID);
    expect(state.selected).toBe(0);
    expect(state.squares).toEqual({});
    // Nothing was placed on b4
    expect(
      await page.evaluate(
        () => window.app.$store.state.game.board.squares.b4?.piece
      )
    ).toBeFalsy();
  });

  test("Esc clears scratch marks", async ({ page }) => {
    await withKey(page, "Shift", () => square(page, "b4").click());
    await withKey(page, "Control", () => drag(page, "a2", "d2"));
    await expect
      .poll(async () => (await game(page)).tempArrows)
      .toHaveLength(1);
    await page.keyboard.press("Escape");
    await expect.poll(async () => (await game(page)).tempArrows).toEqual([]);
    expect((await game(page)).tempSquares).toEqual({});
  });

  test("C clears scratch marks and leaves hidden saved marks alone", async ({
    page,
  }) => {
    // A saved arrow, then out of the mode so it's hidden
    await toggleMode(page, "a");
    await drag(page, "a2", "a5");
    await toggleMode(page, "a");
    await expect(arrowsDrawn(page)).toHaveCount(0);

    await withKey(page, "Control", () => drag(page, "c1", "e1"));
    await expect
      .poll(async () => (await game(page)).tempArrows)
      .toEqual(["c1>e1"]);
    await page.keyboard.press("c");
    await expect.poll(async () => (await game(page)).tempArrows).toEqual([]);
    expect((await game(page)).arrows).toEqual(["a2>a5"]);

    // In a mode, C clears the saved marks too
    await toggleMode(page, "a");
    await expect(arrowsDrawn(page)).toHaveCount(1);
    await page.keyboard.press("c");
    await expect.poll(async () => (await game(page)).arrows).toEqual([]);
  });

  test("scratch marks clear when the position changes", async ({ page }) => {
    await withKey(page, "Control", () => drag(page, "a2", "d2"));
    await expect
      .poll(async () => (await game(page)).tempArrows)
      .toHaveLength(1);
    await goTo(page, { text: "a1" });
    await expect.poll(async () => (await game(page)).tempArrows).toEqual([]);
  });
});

test.describe("analysis beside annotations", () => {
  test("suggestions hide while a mode is on or scratch marks show", async ({
    page,
  }) => {
    await fresh(page);
    // After 1. a1 e5, white to play, with c3 as an opening move
    await goTo(page, { text: "e5" });
    await page.evaluate(async () => {
      const store = window.app.$store;
      await store.dispatch("ui/SET_UI", ["showAnalysisBoard", true]);
      store.commit("analysis/SET", ["analysisSource", "openings"]);
      const c3 = window.app.$game.plies.find((p) => p.text === "c3");
      store.commit("analysis/SET_OPENING_MOVES", [{ ply: c3 }]);
    });
    await settled(page);
    const suggestion = page.locator("svg.analysis-overlay");
    await expect(suggestion.first()).toBeAttached();

    await withKey(page, "Shift", () => square(page, "e1").click());
    await expect(suggestion).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(suggestion.first()).toBeAttached();

    await toggleMode(page, "a");
    await expect(suggestion).toHaveCount(0);
    await toggleMode(page, "a");
    await expect(suggestion.first()).toBeAttached();
  });
});

test.describe("touch", () => {
  test("a touch drag draws an arrow, and drawing it again removes it", async ({
    browser,
    baseURL,
  }) => {
    // A touch-capable page of its own (the shared page has no touch)
    const context = await browser.newContext({ hasTouch: true, baseURL });
    const page = await context.newPage();
    await page.goto("/");
    await page.waitForFunction(
      () => window.app && window.app.$store && window.app.$game,
      null,
      { timeout: 30000 }
    );
    await fresh(page);
    await page.evaluate(() =>
      window.app.$store.dispatch("game/SET_ARROWS_ENABLED", true)
    );
    await steady(page);
    const cdp = await context.newCDPSession(page);
    const touchDrag = async (from, to) => {
      const a = await center(page, from);
      const b = await center(page, to);
      const point = (p) => [{ x: p.x, y: p.y, id: 1 }];
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: point(a),
      });
      for (let i = 1; i <= 6; i++) {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: point({
            x: a.x + ((b.x - a.x) * i) / 6,
            y: a.y + ((b.y - a.y) * i) / 6,
          }),
        });
      }
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
    };

    await touchDrag("a2", "a5");
    await expect.poll(async () => (await game(page)).arrows).toEqual(["a2>a5"]);
    await touchDrag("a2", "a5");
    await expect.poll(async () => (await game(page)).arrows).toEqual([]);
    expect((await game(page)).plies).toBe(4);
    await context.close();
  });
});

test.describe("toggles and settings", () => {
  test("the board has arrow and highlighter buttons", async ({ page }) => {
    await fresh(page);
    await expect(page.locator(".mdi-arrow-top-right").first()).toBeVisible();
    await expect(
      page.locator(".mdi-format-color-highlight").first()
    ).toBeVisible();
    await page.locator(".mdi-arrow-top-right").first().click();
    await expect.poll(async () => (await game(page)).arrowsEnabled).toBe(true);
  });

  test("Arrow Annotation Opacity is in Settings, under Annotations", async ({
    page,
  }) => {
    await fresh(page);
    await page.evaluate(async () => {
      await window.app.$router.push("/settings/analysis").catch(() => {});
    });
    await expect(page.locator(".settings-dialog")).toBeVisible();
    await page.getByPlaceholder("Search Settings").fill("arrow");
    const row = page.locator(
      '.settings-results [data-setting="ui:arrowOpacity"]'
    );
    await expect(row).toBeVisible();
    await expect(row).toContainText("Arrow Annotation Opacity");
    // The slider changes the setting
    const track = row
      .locator('[role="slider"] .q-slider__track-container')
      .first();
    await track.focus();
    await expect(track).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect
      .poll(() => page.evaluate(() => window.app.$store.state.ui.arrowOpacity))
      .toBe(70);
    await page.keyboard.press("Escape");
    await page.evaluate(() => {
      window.app.$router.back();
    });
  });
});
