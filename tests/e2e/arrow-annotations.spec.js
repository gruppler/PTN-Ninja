// @ts-check
const { test, expect, loadPTN, goTo, settled } = require("./helpers");

/**
 * The two annotation modes, one on at a time, each in its own color. In
 * Arrows (A) a drag draws an arrow and a click highlights a square; with
 * the Highlighter (H) a click or a drag paints the squares it passes. What's
 * drawn belongs to the position on the board and is saved with the game,
 * not in its PTN, so drawing isn't a change to the game's undo history: in
 * a mode, undo and redo work on strokes instead. "Save All Annotations to
 * Notes" writes them into the PTN as notes ({draw: ...}), which a game
 * loaded from that PTN starts with. Once a PTN has them, closing the mode
 * keeps them in step, as one change to the game. Annotations show on the
 * board while a mode is on, and always in the position's preview in the
 * PTN panel, whose ply carries the notes indicator.
 */

const PTN = '[Size "5"]\n\n1. a1 e5 2. c3 c4';

const game = (page) =>
  page.evaluate(() => {
    const store = window.app.$store;
    const g = store.state.game;
    const { squares, arrows } = store.getters["game/positionAnnotations"];
    return {
      annotating: g.highlighterEnabled || g.arrowsEnabled,
      mode: store.getters["game/annotationMode"],
      squares: { ...squares },
      arrows: arrows.map(({ from, to }) => from + ">" + to),
      plyID: store.getters["game/positionPlyID"],
      plies: window.app.$game.plies.length,
      ptn: window.app.$game.ptn,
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
 * Wait for the board to stop moving: the mode's color bar opens and closes
 * under the board, which resizes it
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

/** Press a key that turns the mode on or off, and wait for the board */
async function toggleMode(page, key = "a") {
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

/** A fresh game at its end, with the mode off */
async function fresh(page) {
  await loadPTN(page, PTN);
  await page.evaluate(async () => {
    const store = window.app.$store;
    await store.dispatch("game/SET_ANNOTATION_MODE", null);
    await store.dispatch("ui/SET_UI", ["highlighterColor", ""]);
    await store.dispatch("ui/SET_UI", ["arrowColor", ""]);
    await store.dispatch("ui/SET_UI", ["arrowOpacity", 75]);
  });
  // Nothing focused, so hotkeys land on the document
  await page.evaluate(() => document.activeElement?.blur());
  await steady(page);
}

test.describe("drawing", () => {
  test.beforeEach(async ({ page }) => {
    await fresh(page);
  });

  test("A turns Arrows on; a drag draws an arrow, snapped to the file", async ({
    page,
  }) => {
    await toggleMode(page);
    await expect.poll(async () => (await game(page)).mode).toBe("arrow");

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
    await toggleMode(page);
    await drag(page, "b1", "b4");
    await drag(page, "b2", "b5");
    await expect
      .poll(async () => (await game(page)).arrows)
      .toEqual(["b1>b4", "b2>b5"]);
    await expect(arrowsDrawn(page)).toHaveCount(2);
    const xs = await arrowsDrawn(page).evaluateAll((svgs) =>
      svgs.map((svg) => Number(svg.querySelector("line").getAttribute("x1")))
    );
    expect(Math.abs(xs[0] - xs[1])).toBeGreaterThan(0.05);
  });

  test("drawing an arrow again in its color removes it; right-drag erases", async ({
    page,
  }) => {
    await toggleMode(page);
    await drag(page, "a2", "d2");
    await drag(page, "b1", "b4");
    await expect.poll(async () => (await game(page)).arrows).toHaveLength(2);

    await drag(page, "a2", "d2");
    await expect.poll(async () => (await game(page)).arrows).toEqual(["b1>b4"]);

    await drag(page, "b3", "b3", { button: "right" });
    await expect.poll(async () => (await game(page)).arrows).toEqual([]);
    await expect(arrowsDrawn(page)).toHaveCount(0);
  });

  test("a click highlights a square, and a click in its color removes it", async ({
    page,
  }) => {
    await toggleMode(page);
    await square(page, "d1").click();
    await expect
      .poll(async () => Object.keys((await game(page)).squares))
      .toEqual(["d1"]);
    await expect(square(page, "d1")).toHaveClass(/highlighted/);
    await square(page, "d2").click();
    await expect
      .poll(async () => Object.keys((await game(page)).squares).sort())
      .toEqual(["d1", "d2"]);
    await square(page, "d1").click();
    await expect
      .poll(async () => Object.keys((await game(page)).squares))
      .toEqual(["d2"]);
    expect((await game(page)).plies).toBe(4);
  });

  test("the opacity setting applies to drawn arrows", async ({ page }) => {
    await toggleMode(page);
    await drag(page, "a2", "a5");
    const opacity = () =>
      arrowsDrawn(page).locator("g").first().getAttribute("opacity");
    await expect.poll(opacity).toBe("0.75");
    await page.evaluate(() =>
      window.app.$store.dispatch("ui/SET_UI", ["arrowOpacity", 40])
    );
    await expect.poll(opacity).toBe("0.4");
  });

  test("dragging over an arrow in its color dims it, and releasing removes it at once", async ({
    page,
  }) => {
    await toggleMode(page);
    await drag(page, "a2", "d2");
    await expect(arrowsDrawn(page)).toHaveCount(1);
    const opacity = async () =>
      Number(
        await arrowsDrawn(page).locator("g").first().getAttribute("opacity")
      );
    const a = await center(page, "a2");
    const b = await center(page, "d2");
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 4 });
    // Still one arrow, the existing one, dimmed: no preview beside it
    await expect(arrowsDrawn(page)).toHaveCount(1);
    await expect.poll(opacity).toBeCloseTo(0.75 * 0.35, 3);
    await page.mouse.up();
    await expect(arrowsDrawn(page)).toHaveCount(0);
    expect((await game(page)).arrows).toEqual([]);
  });

  test("dragging over an arrow in another color previews the new color at full opacity", async ({
    page,
  }) => {
    await toggleMode(page);
    await drag(page, "a2", "d2");
    const before = await arrowsDrawn(page)
      .locator("polygon")
      .first()
      .getAttribute("fill");
    await page.evaluate(() =>
      window.app.$store.dispatch("ui/SET_UI", ["arrowColor", "#ff0000"])
    );
    const a = await center(page, "a2");
    const b = await center(page, "d2");
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 4 });
    await expect(arrowsDrawn(page)).toHaveCount(1);
    await expect
      .poll(() =>
        arrowsDrawn(page).locator("polygon").first().getAttribute("fill")
      )
      .not.toBe(before);
    await expect
      .poll(() =>
        arrowsDrawn(page).locator("g").first().getAttribute("opacity")
      )
      .toBe("0.75");
    await page.mouse.up();
    await expect(arrowsDrawn(page)).toHaveCount(1);
  });
});

test.describe("the Highlighter", () => {
  test.beforeEach(async ({ page }) => {
    await fresh(page);
  });

  const highlighted = async (page) =>
    Object.keys((await game(page)).squares).sort();

  test("H turns it on; a drag paints each square it passes, and draws no arrow", async ({
    page,
  }) => {
    await toggleMode(page, "h");
    await expect.poll(async () => (await game(page)).mode).toBe("highlight");
    await drag(page, "a1", "a4");
    await expect
      .poll(() => highlighted(page))
      .toEqual(["a1", "a2", "a3", "a4"]);
    // Along a rank too, and in one quick move: no square skipped
    const b = await center(page, "b5");
    const e = await center(page, "e5");
    await page.mouse.move(b.x, b.y);
    await page.mouse.down();
    await page.mouse.move(e.x, e.y);
    await page.mouse.up();
    await expect
      .poll(() => highlighted(page))
      .toEqual(["a1", "a2", "a3", "a4", "b5", "c5", "d5", "e5"]);
    const state = await game(page);
    expect(state.arrows).toEqual([]);
    await expect(arrowsDrawn(page)).toHaveCount(0);
    // In the Highlighter's color, and no move was played
    const color = await page.evaluate(() =>
      window.app.$store.state.ui.theme.colors.primary.slice(0, 7).toLowerCase()
    );
    expect(state.squares.a2.slice(0, 7)).toBe(color);
    expect(state.plies).toBe(4);
    expect(state.selected).toBe(0);
  });

  test("a click on a highlight in its color removes it, and in another recolors it", async ({
    page,
  }) => {
    const setColor = (color) =>
      page.evaluate(
        (color) =>
          window.app.$store.dispatch("ui/SET_UI", ["highlighterColor", color]),
        color
      );
    await toggleMode(page, "h");
    await setColor("#ff0000");
    await square(page, "d1").click();
    await expect
      .poll(async () => (await game(page)).squares)
      .toEqual({
        d1: "#ff0000",
      });
    await setColor("#00ff00");
    await square(page, "d1").click();
    await expect
      .poll(async () => (await game(page)).squares)
      .toEqual({
        d1: "#00ff00",
      });
    await square(page, "d1").click();
    await expect.poll(async () => (await game(page)).squares).toEqual({});
  });

  test("its right-drag erases highlights, and leaves arrows", async ({
    page,
  }) => {
    await toggleMode(page);
    await drag(page, "a2", "a5");
    await expect.poll(async () => (await game(page)).arrows).toEqual(["a2>a5"]);
    await toggleMode(page, "h");
    await drag(page, "b2", "d2");
    await square(page, "a2").click();
    await expect
      .poll(() => highlighted(page))
      .toEqual(["a2", "b2", "c2", "d2"]);
    await drag(page, "a2", "c2", { button: "right" });
    await expect.poll(() => highlighted(page)).toEqual(["d2"]);
    expect((await game(page)).arrows).toEqual(["a2>a5"]);
    await expect(arrowsDrawn(page)).toHaveCount(1);
  });

  test("turning one mode on turns the other off, and keeps the undo history", async ({
    page,
  }) => {
    await toggleMode(page, "h");
    await square(page, "d1").click();
    await expect.poll(() => highlighted(page)).toEqual(["d1"]);
    await toggleMode(page, "a");
    let state = await game(page);
    expect(state.mode).toBe("arrow");
    expect(
      await page.evaluate(() => window.app.$store.state.game.highlighterEnabled)
    ).toBe(false);
    // What the Highlighter drew stays, and its stroke is still undone here
    expect(state.squares).toHaveProperty("d1");
    await page.keyboard.press("Control+z");
    await expect.poll(() => highlighted(page)).toEqual([]);
    await toggleMode(page, "h");
    state = await game(page);
    expect(state.mode).toBe("highlight");
    expect(
      await page.evaluate(() => window.app.$store.state.game.arrowsEnabled)
    ).toBe(false);
    await page.keyboard.press("Control+Shift+z");
    await expect.poll(() => highlighted(page)).toEqual(["d1"]);
    // Annotating is not a change to the game
    expect(state.ptn).not.toContain("draw:");
    // H again turns it off
    await toggleMode(page, "h");
    expect((await game(page)).annotating).toBe(false);
  });

  test("each mode keeps its own color, which the toolbar shows and sets", async ({
    page,
  }) => {
    const ui = () =>
      page.evaluate(() => {
        const { highlighterColor, arrowColor, theme } =
          window.app.$store.state.ui;
        return {
          highlighterColor,
          arrowColor,
          player1: theme.colors.player1,
          player2: theme.colors.player2,
        };
      });
    const hex = (color) => color.slice(0, 7).toLowerCase();
    // The swatches' hotkeys: 1 for player 1's color, 2 for player 2's
    await toggleMode(page, "h");
    await page.keyboard.press("1");
    await toggleMode(page, "a");
    await page.keyboard.press("2");
    const colors = await ui();
    expect(colors.highlighterColor).toBe(colors.player1);
    expect(colors.arrowColor).toBe(colors.player2);

    // Each draws in its own
    await drag(page, "a2", "a5");
    await toggleMode(page, "h");
    await square(page, "e1").click();
    await expect.poll(() => highlighted(page)).toEqual(["e1"]);
    const drawn = await page.evaluate(() => {
      const { squares, arrows } =
        window.app.$store.getters["game/positionAnnotations"];
      return { square: squares.e1, arrow: arrows[0].color };
    });
    expect(hex(drawn.square)).toBe(hex(colors.player1));
    expect(hex(drawn.arrow)).toBe(hex(colors.player2));

    // The toolbar's color is the mode's: picking one in the Highlighter
    // leaves Arrows' alone
    await page.keyboard.press("2");
    const after = await ui();
    expect(after.highlighterColor).toBe(colors.player2);
    expect(after.arrowColor).toBe(colors.player2);
    await toggleMode(page, "a");
    await page.keyboard.press("1");
    const last = await ui();
    expect(last.arrowColor).toBe(colors.player1);
    expect(last.highlighterColor).toBe(colors.player2);
  });
});

test.describe("annotations belong to the position", () => {
  test.beforeEach(async ({ page }) => {
    await fresh(page);
  });

  test("they're saved with the game, not in its PTN or undo history", async ({
    page,
  }) => {
    const before = await page.evaluate(
      () => window.app.$store.state.game.historyIndex
    );
    await toggleMode(page);
    await drag(page, "a2", "a4");
    await square(page, "e1").click();
    await expect
      .poll(async () => (await game(page)).squares)
      .toHaveProperty("e1");
    expect((await game(page)).ptn).not.toContain("{draw:");
    expect(
      await page.evaluate(() => window.app.$store.state.game.historyIndex)
    ).toBe(before);
    // Stored by the moves leading to the position
    const stored = await page.evaluate(
      () => window.app.$store.state.game.list[0].annotations
    );
    expect(Object.keys(stored)).toEqual(["a1 e5 c3 c4"]);
    expect(stored["a1 e5 c3 c4"].arrows).toEqual([
      expect.objectContaining({ from: "a2", to: "a4" }),
    ]);
  });

  test("they come back after a reload", async ({ page }) => {
    await goTo(page, { text: "e5" });
    await toggleMode(page);
    await drag(page, "b1", "b4");
    await expect.poll(async () => (await game(page)).arrows).toEqual(["b1>b4"]);
    await page.reload();
    await page.waitForFunction(
      () => window.app && window.app.$store && window.app.$game
    );
    await settled(page);
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.app.$store.getters["game/plyAnnotations"](1).arrows.map(
            ({ from, to }) => from + ">" + to
          )
        )
      )
      .toEqual(["b1>b4"]);
  });

  test("they show with their position, only in the mode", async ({ page }) => {
    await toggleMode(page);
    await drag(page, "a2", "a5");
    await square(page, "e1").click();
    await expect(arrowsDrawn(page)).toHaveCount(1);
    await expect(square(page, "e1")).toHaveClass(/highlighted/);

    // Hidden with the mode off, and still saved
    await toggleMode(page);
    expect((await game(page)).annotating).toBe(false);
    await expect(arrowsDrawn(page)).toHaveCount(0);
    await expect(square(page, "e1")).not.toHaveClass(/highlighted/);
    expect((await game(page)).arrows).toEqual(["a2>a5"]);

    // Another position has none
    await toggleMode(page);
    await goTo(page, { text: "e5" });
    await expect(arrowsDrawn(page)).toHaveCount(0);
    await expect(square(page, "e1")).not.toHaveClass(/highlighted/);

    // Back to it, and there they are
    await goTo(page, { text: "c4" });
    await expect(arrowsDrawn(page)).toHaveCount(1);
    await expect(square(page, "e1")).toHaveClass(/highlighted/);
  });

  test("the position before an unplayed ply has the previous ply's", async ({
    page,
  }) => {
    await goTo(page, { text: "e5" });
    await toggleMode(page);
    await drag(page, "b1", "b3");
    await expect.poll(async () => (await game(page)).arrows).toEqual(["b1>b3"]);
    const e5 = await page.evaluate(
      () => window.app.$store.state.game.position.plyID
    );
    // The same position, as the one before c3 (not played yet)
    await goTo(page, { text: "c3" }, false);
    expect((await game(page)).plyID).toBe(e5);
    await expect(arrowsDrawn(page)).toHaveCount(1);
  });

  test("in the mode, undo and redo work on strokes, and leave the game alone", async ({
    page,
  }) => {
    const history = () =>
      page.evaluate(() => window.app.$store.state.game.historyIndex);
    const before = await history();
    await toggleMode(page);
    await drag(page, "a2", "d2");
    await square(page, "e1").click();
    await expect.poll(async () => (await game(page)).arrows).toEqual(["a2>d2"]);
    await expect
      .poll(async () => Object.keys((await game(page)).squares))
      .toEqual(["e1"]);
    await page.keyboard.press("Control+z");
    // The click's highlight goes, the arrow stays
    await expect
      .poll(async () => Object.keys((await game(page)).squares))
      .toEqual([]);
    expect((await game(page)).arrows).toEqual(["a2>d2"]);
    await page.keyboard.press("Control+Shift+z");
    await expect
      .poll(async () => Object.keys((await game(page)).squares))
      .toEqual(["e1"]);
    expect(await history()).toBe(before);
    expect((await game(page)).plies).toBe(4);
  });

  test("the toolbar's undo and redo buttons work on strokes", async ({
    page,
  }) => {
    const undo = page.locator(".highlighter .q-btn:has(.mdi-undo)");
    const redo = page.locator(".highlighter .q-btn:has(.mdi-redo)");
    await toggleMode(page);
    await expect(undo).toBeDisabled();
    await expect(redo).toBeDisabled();
    await drag(page, "a2", "d2");
    await expect.poll(async () => (await game(page)).arrows).toEqual(["a2>d2"]);
    await undo.click();
    await expect.poll(async () => (await game(page)).arrows).toEqual([]);
    await expect(undo).toBeDisabled();
    await redo.click();
    await expect.poll(async () => (await game(page)).arrows).toEqual(["a2>d2"]);
    await expect(redo).toBeDisabled();
    expect((await game(page)).plies).toBe(4);
  });

  test("on a phone, the toolbar keeps three swatches beside undo and redo", async ({
    page,
  }) => {
    const swatches = page.locator(".highlighter > .q-btn--round");
    await toggleMode(page);
    await expect(swatches).toHaveCount(6);
    await page.setViewportSize({ width: 360, height: 740 });
    await expect(swatches).toHaveCount(3);
    const toolbar = await page
      .locator(".footer-toolbar .highlighter")
      .boundingBox();
    for (const icon of ["undo", "redo", "content-save"]) {
      const button = page.locator(`.highlighter .q-btn:has(.mdi-${icon})`);
      await expect(button).toBeVisible();
      const box = await button.boundingBox();
      expect(box.x + box.width).toBeLessThanOrEqual(toolbar.x + toolbar.width);
    }
  });

  test("undoing a stroke on another position goes back to it", async ({
    page,
  }) => {
    await toggleMode(page);
    await drag(page, "a2", "a4");
    await expect.poll(async () => (await game(page)).arrows).toHaveLength(1);
    await goTo(page, { text: "e5" });
    await page.keyboard.press("Control+z");
    await expect.poll(async () => (await game(page)).plyID).toBe(3);
    await expect.poll(async () => (await game(page)).arrows).toEqual([]);
  });

  test("turning the mode off ends its undo history", async ({ page }) => {
    await toggleMode(page);
    await drag(page, "a2", "a4");
    await expect.poll(async () => (await game(page)).arrows).toHaveLength(1);
    await toggleMode(page);
    await toggleMode(page);
    const canUndo = await page.evaluate(
      () => window.app.$store.getters["game/canUndoAnnotation"]
    );
    expect(canUndo).toBe(false);
    expect((await game(page)).arrows).toEqual(["a2>a4"]);
  });

  test("outside the mode, undo is the game's", async ({ page }) => {
    await toggleMode(page);
    await drag(page, "a2", "a4");
    await expect.poll(async () => (await game(page)).arrows).toHaveLength(1);
    await toggleMode(page);
    await page.evaluate(() =>
      window.app.$store.dispatch(
        "game/DELETE_PLY",
        window.app.$game.plies[3].id
      )
    );
    await expect.poll(async () => (await game(page)).ptn).not.toContain("c4");
    await page.keyboard.press("Control+z");
    await expect.poll(async () => (await game(page)).ptn).toContain("c4");
    // The ply comes back with its annotations
    await goTo(page, { text: "c4" });
    expect((await game(page)).arrows).toEqual(["a2>a4"]);
  });

  test("closing the mode keeps a PTN with annotation notes in step", async ({
    page,
  }) => {
    const history = () =>
      page.evaluate(() => window.app.$store.state.game.historyIndex);
    await toggleMode(page);
    await drag(page, "a2", "a4");
    await expect.poll(async () => (await game(page)).arrows).toHaveLength(1);
    await page.evaluate(() =>
      window.app.$store.dispatch("game/SAVE_ANNOTATIONS_TO_NOTES")
    );
    await expect.poll(async () => (await game(page)).ptn).toContain("a2+2");
    const saved = await history();

    // A session: change this position, and draw on another
    await drag(page, "a2", "a4");
    await square(page, "c1").click();
    await goTo(page, { text: "e5" });
    await drag(page, "b1", "b3");
    await expect.poll(async () => (await game(page)).arrows).toEqual(["b1>b3"]);
    expect((await game(page)).ptn).toContain("a2+2");
    await toggleMode(page);
    // One change to the game, with the PTN in step
    await expect.poll(history).toBe(saved + 1);
    const ptn = (await game(page)).ptn;
    expect(ptn).not.toContain("a2+2");
    expect(ptn).toMatch(/c4 \{draw: c1=#[0-9a-f]{6,8}\}/);
    expect(ptn).toMatch(/e5 \{draw: b1\+2=#[0-9a-f]{6,8}\}/);

    // Undoing it opens the mode it was made in, on the session's starting
    // annotations
    await page.keyboard.press("Control+z");
    await expect.poll(async () => (await game(page)).mode).toBe("arrow");
    await steady(page);
    expect((await game(page)).arrows).toEqual([]);
    await goTo(page, { text: "c4" });
    expect((await game(page)).arrows).toEqual(["a2>a4"]);
    expect((await game(page)).squares).toEqual({});
    expect((await game(page)).ptn).not.toContain("b1+2");

    // Closing again changes nothing, and redo brings the session back
    await toggleMode(page);
    expect(await history()).toBe(saved);
    await page.keyboard.press("Control+Shift+z");
    await expect.poll(async () => (await game(page)).ptn).toContain("b1+2");
    expect((await game(page)).annotating).toBe(false);
    expect(await history()).toBe(saved + 1);
  });

  test("clearing the last annotations and closing the mode removes their notes", async ({
    page,
  }) => {
    await toggleMode(page);
    await drag(page, "a2", "a4");
    await expect.poll(async () => (await game(page)).arrows).toHaveLength(1);
    await page.evaluate(() =>
      window.app.$store.dispatch("game/SAVE_ANNOTATIONS_TO_NOTES")
    );
    await expect.poll(async () => (await game(page)).ptn).toContain("draw:");
    await page.keyboard.press("c");
    await expect.poll(async () => (await game(page)).arrows).toEqual([]);
    await toggleMode(page);
    await expect
      .poll(async () => (await game(page)).ptn)
      .not.toContain("draw:");
  });

  test("closing the mode leaves a PTN without annotation notes alone", async ({
    page,
  }) => {
    const before = await page.evaluate(
      () => window.app.$store.state.game.historyIndex
    );
    await toggleMode(page);
    await drag(page, "a2", "a4");
    await expect.poll(async () => (await game(page)).arrows).toHaveLength(1);
    await toggleMode(page);
    expect((await game(page)).ptn).not.toContain("draw:");
    expect(
      await page.evaluate(() => window.app.$store.state.game.historyIndex)
    ).toBe(before);
  });

  test("Save Annotations to Notes writes them into the PTN", async ({
    page,
  }) => {
    await toggleMode(page);
    await drag(page, "a2", "a4");
    await square(page, "e1").click();
    await goTo(page, { text: "e5" });
    await drag(page, "b1", "b3");
    await expect.poll(async () => (await game(page)).arrows).toEqual(["b1>b3"]);
    const button = page.locator(".highlighter .q-btn:has(.mdi-content-save)");
    // Primary while the PTN is out of date, and disabled once it isn't
    await expect(button).toHaveClass(/text-primary/);
    await button.click();
    await expect(button).toBeDisabled();
    await expect(button).not.toHaveClass(/text-primary/);
    await expect
      .poll(async () => (await game(page)).ptn)
      .toMatch(/2\. c3 c4 \{draw: e1=#[0-9a-f]{6,8} a2\+2=#[0-9a-f]{6,8}\}/);
    expect((await game(page)).ptn).toMatch(/e5 \{draw: b1\+2=#[0-9a-f]{6,8}\}/);
    // Not a note: the Notes list leaves them out
    const listed = await page.evaluate(
      () =>
        Object.values(window.app.$store.state.game.comments.notes)
          .flat()
          .filter((note) => !note.annotation).length
    );
    expect(listed).toBe(0);

    // One change to the game, undone from its notification
    await page.getByRole("button", { name: "Undo" }).last().click();
    await expect
      .poll(async () => (await game(page)).ptn)
      .not.toContain("draw:");
    expect((await game(page)).arrows).toEqual(["b1>b3"]);
  });

  test("a game loaded from PTN with annotation notes starts with them", async ({
    page,
  }) => {
    await loadPTN(
      page,
      '[Size "5"]\n\n1. a1 e5 2. c3 c4 {draw: e1=#ff0000 a2+2=#0000ff}',
      { name: "Copied" }
    );
    await goTo(page, { text: "c4" });
    await page.evaluate(() =>
      window.app.$store.dispatch("game/SET_HIGHLIGHTER_ENABLED", true)
    );
    await expect.poll(async () => (await game(page)).arrows).toEqual(["a2>a4"]);
    expect((await game(page)).squares).toEqual({ e1: "#ff0000" });
    await expect(arrowsDrawn(page)).toHaveCount(1);
  });

  test("annotation notes write arrows like stack moves, and turn with the PTN", async ({
    page,
  }) => {
    await loadPTN(
      page,
      '[Size "5"]\n\n1. a1 e5 {draw: a2=#ff0000 a2+2=#0000ff d3<3=#00ff00 b5-4=#ffffff}'
    );
    await goTo(page, { text: "e5" });
    await page.evaluate(() =>
      window.app.$store.dispatch("game/SET_HIGHLIGHTER_ENABLED", true)
    );
    await expect
      .poll(async () => (await game(page)).arrows)
      .toEqual(["a2>a4", "d3>a3", "b5>b1"]);
    const turned = await page.evaluate(() =>
      window.app.$game.toString({ transform: [2, 0] })
    );
    // Half way round, a2 is e4, d3 is b3 and b5 is d1
    expect(turned).toContain(
      "{draw: e4=#ff0000 e4-2=#0000ff b3>3=#00ff00 d1+4=#ffffff}"
    );
  });

  test("a turned game turns its annotations", async ({ page }) => {
    await goTo(page, { text: "e5" });
    await toggleMode(page);
    await square(page, "a2").click();
    await drag(page, "a2", "a4");
    await expect.poll(async () => (await game(page)).arrows).toEqual(["a2>a4"]);
    await page.evaluate(() =>
      window.app.$store.dispatch("game/APPLY_TRANSFORM", [2, 0])
    );
    // Half way round, a2 is e4 and a4 is e2, and e5 is a1
    await expect
      .poll(() =>
        page.evaluate(() => window.app.$store.state.game.list[0].annotations)
      )
      .toEqual({
        "e5 a1": {
          squares: { e4: expect.any(String) },
          arrows: [expect.objectContaining({ from: "e4", to: "e2" })],
        },
      });
    expect((await game(page)).arrows).toEqual(["e4>e2"]);
  });

  test("undoing a turn turns the annotations back, with any drawn since", async ({
    page,
  }) => {
    const stored = () =>
      page.evaluate(() => window.app.$store.state.game.list[0].annotations);
    await goTo(page, { text: "e5" });
    await toggleMode(page);
    await drag(page, "a2", "a4");
    await expect.poll(async () => (await game(page)).arrows).toEqual(["a2>a4"]);
    await page.evaluate(() =>
      window.app.$store.dispatch("game/APPLY_TRANSFORM", [2, 0])
    );
    await expect.poll(async () => (await game(page)).arrows).toEqual(["e4>e2"]);
    // Drawn on the turned board: b1 is d5 turned back
    await square(page, "b1").click();
    await expect
      .poll(async () => Object.keys((await game(page)).squares))
      .toEqual(["b1"]);

    await page.evaluate(() => window.app.$store.dispatch("game/UNDO"));
    await expect.poll(stored).toEqual({
      "a1 e5": {
        squares: { d5: expect.any(String) },
        arrows: [expect.objectContaining({ from: "a2", to: "a4" })],
      },
    });
    await page.evaluate(() => window.app.$store.dispatch("game/REDO"));
    await expect.poll(stored).toEqual({
      "e5 a1": {
        squares: { b1: expect.any(String) },
        arrows: [expect.objectContaining({ from: "e4", to: "e2" })],
      },
    });
  });

  test("editing an annotation note in the PTN changes the annotations", async ({
    page,
  }) => {
    await toggleMode(page);
    await drag(page, "a2", "a4");
    await expect.poll(async () => (await game(page)).arrows).toEqual(["a2>a4"]);
    await page.evaluate(() =>
      window.app.$store.dispatch("game/SAVE_ANNOTATIONS_TO_NOTES")
    );
    // Drawn after saving, on another position, so not in the notes
    await goTo(page, { text: "e5" });
    await drag(page, "b1", "b3");
    await expect.poll(async () => (await game(page)).arrows).toEqual(["b1>b3"]);

    const edit = (from, to) =>
      page.evaluate(
        ({ from, to }) =>
          window.app.$store.dispatch(
            "game/SET_CURRENT_PTN",
            window.app.$game.ptn.replace(from, to)
          ),
        { from, to }
      );
    // An edit elsewhere leaves the annotations alone
    await edit('[Size "5"]', '[Size "5"]\n[Player1 "Someone"]');
    const at = (plyID) =>
      page.evaluate(
        (plyID) =>
          window.app.$store.getters["game/plyAnnotations"](plyID).arrows.map(
            ({ from, to }) => from + ">" + to
          ),
        plyID
      );
    expect(await at(1)).toEqual(["b1>b3"]);
    expect(await at(3)).toEqual(["a2>a4"]);

    // Changing the note changes its position's annotations, undoably
    await edit("a2+2=", "a2+3=");
    await expect.poll(() => at(3)).toEqual(["a2>a5"]);
    expect(await at(1)).toEqual(["b1>b3"]);
    await page.evaluate(() => window.app.$store.dispatch("game/UNDO"));
    await expect.poll(() => at(3)).toEqual(["a2>a4"]);
    await page.evaluate(() => window.app.$store.dispatch("game/REDO"));
    await expect.poll(() => at(3)).toEqual(["a2>a5"]);

    // Removing the note removes them
    await edit(/ ?\{draw:[^}]*\}/, "");
    await expect.poll(() => at(3)).toEqual([]);
    expect(await at(1)).toEqual(["b1>b3"]);
  });

  test("highlights saved for a whole game move to its position", async ({
    page,
  }) => {
    // As an old game record has them, for the whole game
    await page.evaluate(async (ptn) => {
      await window.app.$store.dispatch("game/ADD_GAME", {
        ptn,
        name: "Old Game",
        highlighterSquares: { c3: "#ff0000" },
      });
    }, PTN);
    await settled(page);
    await expect
      .poll(async () => Object.keys((await game(page)).squares))
      .toEqual(["c3"]);
    expect((await game(page)).ptn).not.toContain("{draw:");
  });
});

test.describe("keys", () => {
  test.beforeEach(async ({ page }) => {
    await fresh(page);
  });

  test("Shift-click and Ctrl-drag don't draw", async ({ page }) => {
    await goTo(page, { text: "e5" });
    await withKey(page, "Control", () => drag(page, "b2", "b5"));
    await withKey(page, "Shift", () => square(page, "d2").click());
    const state = await game(page);
    expect(state.arrows).toEqual([]);
    expect(state.squares).toEqual({});
    await expect(arrowsDrawn(page)).toHaveCount(0);
  });

  test("Esc clears the position's annotations, then closes the mode", async ({
    page,
  }) => {
    await toggleMode(page);
    await drag(page, "a2", "a5");
    await expect.poll(async () => (await game(page)).arrows).toHaveLength(1);
    await page.keyboard.press("Escape");
    await expect.poll(async () => (await game(page)).arrows).toEqual([]);
    await toggleMode(page, "Escape");
    expect((await game(page)).annotating).toBe(false);
  });

  test("C clears the position's annotations in the mode, and nothing outside it", async ({
    page,
  }) => {
    await toggleMode(page);
    await drag(page, "a2", "a5");
    await expect.poll(async () => (await game(page)).arrows).toHaveLength(1);
    await toggleMode(page);
    await page.keyboard.press("c");
    // Outside the mode, C leaves the hidden annotations alone
    expect((await game(page)).arrows).toEqual(["a2>a5"]);

    await toggleMode(page);
    await page.keyboard.press("c");
    await expect.poll(async () => (await game(page)).arrows).toEqual([]);
    // With nothing left, C closes the mode
    await toggleMode(page, "c");
    expect((await game(page)).annotating).toBe(false);
  });

  test("Shift+A shows and hides the Suggestion Bar", async ({ page }) => {
    const bar = () =>
      page.evaluate(() => window.app.$store.state.ui.showToolbarAnalysis);
    const before = await bar();
    await page.keyboard.press("Shift+A");
    await expect.poll(bar).toBe(!before);
    await page.keyboard.press("Shift+A");
    await expect.poll(bar).toBe(before);
    expect((await game(page)).annotating).toBe(false);
  });

  test("undoing a stroke keeps the mode on", async ({ page }) => {
    await toggleMode(page);
    await drag(page, "a2", "a5");
    await expect.poll(async () => (await game(page)).arrows).toHaveLength(1);
    await page.keyboard.press("Control+z");
    await expect.poll(async () => (await game(page)).arrows).toEqual([]);
    expect((await game(page)).mode).toBe("arrow");
    await expect(page.locator(".footer-toolbar .highlighter")).toBeVisible();
    await page.keyboard.press("Control+Shift+z");
    await expect.poll(async () => (await game(page)).arrows).toEqual(["a2>a5"]);
    expect((await game(page)).annotating).toBe(true);
  });
});

test.describe("the PTN panel", () => {
  test("an annotated ply has the notes indicator, and its preview draws the annotations", async ({
    page,
  }) => {
    await fresh(page);
    await toggleMode(page);
    await drag(page, "a2", "a4");
    await expect.poll(async () => (await game(page)).arrows).toHaveLength(1);
    // The preview shows them with the mode off too
    await toggleMode(page);
    await page.evaluate(() =>
      window.app.$store.dispatch("ui/SET_UI", ["showPTN", true])
    );

    const c4 = page.locator('.ptn.ply[data-ply-text="c4"]').first();
    await expect(c4.locator(".note-badge")).toHaveCount(1);
    await expect(
      page.locator('.ptn.ply[data-ply-text="c3"] .note-badge')
    ).toHaveCount(0);

    await c4.hover();
    const config = () =>
      page.evaluate(() => {
        const find = (vm) =>
          vm.$options.name === "PlyTooltipProvider"
            ? vm
            : vm.$children.map(find).find(Boolean);
        const vm = find(window.app);
        return vm && vm.activePreview
          ? JSON.parse(JSON.stringify(vm.previewConfig))
          : null;
      });
    await expect
      .poll(async () => {
        const c = await config();
        return c && c.arrows && c.arrows.map((a) => a.from + ">" + a.to);
      })
      .toEqual(["a2>a4"]);
    expect((await config()).arrowOpacity).toBe(75);
  });
});

test.describe("analysis beside annotations", () => {
  test("suggestions hide only in the mode", async ({ page }) => {
    await fresh(page);
    await goTo(page, { text: "e5" });
    await page.evaluate(async () => {
      const store = window.app.$store;
      await store.dispatch("ui/SET_UI", ["showAnalysisBoard", true]);
      store.commit("analysis/SET", ["analysisSource", "openings"]);
      const c3 = window.app.$game.plies.find((p) => p.text === "c3");
      store.commit("analysis/SET_OPENING_MOVES", [{ ply: c3 }]);
      // Annotations on the position don't hide them outside the mode
      await store.dispatch("game/SET_POSITION_ANNOTATIONS", {
        squares: { e1: "#ff0000" },
      });
    });
    await settled(page);
    const suggestion = page.locator("svg.analysis-overlay");
    await expect(suggestion.first()).toBeAttached();

    await toggleMode(page);
    await expect(suggestion).toHaveCount(0);
    await toggleMode(page);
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
  test("the board has a Highlighter and an Arrows button, one on at a time", async ({
    page,
  }) => {
    await fresh(page);
    const highlighter = page.locator(".mdi-format-color-highlight").first();
    const arrows = page.locator(".board-toggles .mdi-arrow-top-right").first();
    await expect(highlighter).toBeVisible();
    await expect(arrows).toBeVisible();
    await highlighter.click();
    await expect.poll(async () => (await game(page)).mode).toBe("highlight");
    await steady(page);
    await arrows.click();
    await expect.poll(async () => (await game(page)).mode).toBe("arrow");
    await steady(page);
    await arrows.click();
    await expect.poll(async () => (await game(page)).annotating).toBe(false);
    await steady(page);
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
