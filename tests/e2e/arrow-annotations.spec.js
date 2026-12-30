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
  // (a test of the toolbar on a phone leaves it narrow)
  await page.setViewportSize({ width: 1280, height: 720 });
  await loadPTN(page, PTN);
  await page.evaluate(async () => {
    const store = window.app.$store;
    await store.dispatch("game/SET_ANNOTATION_MODE", null);
    await store.dispatch("ui/SET_UI", ["highlighterSwatch", 2]);
    await store.dispatch("ui/SET_UI", ["arrowSwatch", 2]);
    await store.dispatch("ui/SET_UI", ["annotationColors", []]);
    await store.dispatch("ui/SET_UI", ["lastAnnotationMode", "highlight"]);
    await store.dispatch("ui/SET_UI", ["arrowOpacity", 75]);
  });
  // Nothing focused, so hotkeys land on the document
  await page.evaluate(() => document.activeElement?.blur());
  await steady(page);
}

/** Both modes start on the third swatch: give it `color` */
const setColor = (page, color) =>
  page.evaluate(
    (color) =>
      window.app.$store.dispatch("ui/SET_UI", [
        "annotationColors",
        ["", "", color, "", "", ""],
      ]),
    color
  );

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

  test("a see-through color fades the whole arrow, its outline with it", async ({
    page,
  }) => {
    await setColor(page, "#785a3c29");
    await toggleMode(page);
    await drag(page, "a2", "a5");
    await expect(arrowsDrawn(page)).toHaveCount(1);
    const group = arrowsDrawn(page).locator("g").first();
    // (0x29 is 16%)
    await expect
      .poll(async () => Number(await group.getAttribute("opacity")))
      .toBeCloseTo(0.75 * 0.16, 2);
    const colors = await group.evaluate((el) =>
      [...el.querySelectorAll("*")].flatMap((part) =>
        ["fill", "stroke"]
          .map((name) => part.getAttribute(name))
          .filter((color) => color && color.startsWith("#"))
      )
    );
    expect(colors).toContain("#785a3c");
    colors.forEach((color) => expect(color).toMatch(/^#[0-9a-f]{6}$/i));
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
    await setColor(page, "#ff0000");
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

test.describe("the Annotate button", () => {
  test.beforeEach(({ page }) => fresh(page));

  test("a right-click switches modes, and its icon shows the mode", async ({
    page,
  }) => {
    const button = page.locator(".annotate-btn");
    const arrows = button.locator(".mdi-arrow-top-right");
    const highlighter = button.locator(".mdi-format-color-highlight");
    const mode = () =>
      page.evaluate(() => window.app.$store.getters["game/annotationMode"]);
    await expect(highlighter).toHaveCount(1);

    // With none on, it opens the other than a click would
    await button.click({ button: "right" });
    await expect.poll(mode).toBe("arrow");
    await expect(arrows).toHaveCount(1);
    await button.click({ button: "right" });
    await expect.poll(mode).toBe("highlight");
    await expect(highlighter).toHaveCount(1);

    // Closed, it shows the mode a click opens
    await button.click({ button: "right" });
    await expect.poll(mode).toBe("arrow");
    await button.click();
    await expect.poll(mode).toBe(null);
    await expect(arrows).toHaveCount(1);
    await button.click();
    await expect.poll(mode).toBe("arrow");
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
    await toggleMode(page, "h");
    await setColor(page, "#ff0000");
    await square(page, "d1").click();
    await expect
      .poll(async () => (await game(page)).squares)
      .toEqual({
        d1: "#ff0000",
      });
    await setColor(page, "#00ff00");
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

  test("each mode keeps its own color", async ({ page }) => {
    const ui = () =>
      page.evaluate(() => {
        const { getters, state } = window.app.$store;
        return {
          highlighterColor: getters["ui/highlighterColor"],
          arrowColor: getters["ui/arrowColor"],
          player1: state.ui.theme.colors.player1,
          player2: state.ui.theme.colors.player2,
        };
      });
    const hex = (color) => color.slice(0, 7).toLowerCase();
    // The swatches' hotkeys: 1 for the first (player 1's), 2 for the second
    // (player 2's)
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

    // Choosing one in the Highlighter leaves Arrows' alone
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

test.describe("the toolbar", () => {
  test.beforeEach(async ({ page }) => {
    await fresh(page);
  });

  const swatches = (page) => page.locator(".highlighter > .q-btn--round");
  // Each swatch's color, as rgb(), and whether it's marked selected
  const shown = (page) =>
    swatches(page).evaluateAll((buttons) =>
      buttons.map((button) => ({
        color: getComputedStyle(button).backgroundColor,
        selected: button.classList.contains("selected"),
      }))
    );
  // Colors as rgb(), as the page computes them
  const rgb = (page, colors) =>
    page.evaluate((colors) => {
      const probe = document.createElement("div");
      document.body.appendChild(probe);
      const out = colors.map((color) => {
        probe.style.backgroundColor = color;
        return getComputedStyle(probe).backgroundColor;
      });
      probe.remove();
      return out;
    }, colors);
  // The swatches' own colors: the theme's player 1, player 2 and primary, then
  // positive and negative, then Classic's secondary
  const themeColors = (page) =>
    page.evaluate(() => {
      const { colors } = window.app.$store.state.ui.theme;
      const css = getComputedStyle(document.body);
      return [
        colors.player1,
        colors.player2,
        colors.primary,
        css.getPropertyValue("--q-color-positive").trim(),
        css.getPropertyValue("--q-color-negative").trim(),
        colors.secondary,
      ];
    });
  const ui = (page, key) =>
    page.evaluate((key) => window.app.$store.state.ui[key], key);
  // Only the Nth of the six swatches selected
  const only = (n) => [0, 1, 2, 3, 4, 5].map((i) => i === n);
  // Chooses a color in the picker, by its hex field, and closes it
  const pick = async (page, color) => {
    await page.locator(".highlighter .q-btn:has(.mdi-pencil)").click();
    const field = page.locator(".color-picker .oklch-hex input");
    await expect(field).toBeVisible();
    await field.fill(color);
    // Closed by a click outside it, on the page's header
    await page.mouse.click(5, 5);
    await expect(field).toHaveCount(0);
  };

  test("the swatches start with the theme's colors, and mark the selected one", async ({
    page,
  }) => {
    await toggleMode(page, "h");
    const theme = await rgb(page, await themeColors(page));
    const swatchesShown = await shown(page);
    expect(swatchesShown.map((s) => s.color)).toEqual(theme);
    // The Highlighter starts on the theme's primary
    expect(swatchesShown.map((s) => s.selected)).toEqual(only(2));
    await swatches(page).nth(0).click();
    await expect
      .poll(async () => (await shown(page)).map((s) => s.selected))
      .toEqual(only(0));
  });

  test("the picker offers the theme's distinct colors, then green and red", async ({
    page,
  }) => {
    await toggleMode(page, "h");
    await page.locator(".highlighter .q-btn:has(.mdi-pencil)").click();
    const offered = page.locator(".color-picker .oklch-palette button");
    // Classic's players, primary, secondary, accent and a piece detail;
    // the rest look like one of those
    await expect(offered).toHaveCount(8);
    const labels = await offered.evaluateAll((buttons) =>
      buttons.map((b) => b.getAttribute("aria-label").toLowerCase())
    );
    const shownColors = await rgb(page, labels);
    const [player1, player2, primary, positive, negative] = await rgb(
      page,
      await themeColors(page)
    );
    const [secondary] = await rgb(
      page,
      await page.evaluate(() => [
        window.app.$store.state.ui.theme.colors.secondary,
      ])
    );
    expect(shownColors.slice(0, 4)).toEqual([
      player1,
      player2,
      primary,
      secondary,
    ]);
    expect(shownColors.slice(-2)).toEqual([positive, negative]);
    expect(new Set(shownColors).size).toBe(shownColors.length);
  });

  test("the picker edits the selected swatch, in its place", async ({
    page,
  }) => {
    await toggleMode(page, "h");
    const theme = await rgb(page, await themeColors(page));
    const [blue, brown] = await rgb(page, ["#123456", "#654321"]);
    const colors = async () => (await shown(page)).map((s) => s.color);
    await pick(page, "#123456");
    const edited = [...theme];
    edited[2] = blue;
    await expect.poll(colors).toEqual(edited);
    // Again: the same one, and no other
    await swatches(page).nth(5).click();
    await pick(page, "#abcdef");
    await pick(page, "#654321");
    edited[5] = brown;
    await expect
      .poll(() => shown(page))
      .toEqual(edited.map((color, i) => ({ color, selected: i === 5 })));
    // Both modes share them, and Arrows is still on its own
    await toggleMode(page, "a");
    expect(await shown(page)).toEqual(
      edited.map((color, i) => ({ color, selected: i === 2 }))
    );
  });

  test("an edited swatch leaves what's drawn alone", async ({ page }) => {
    await toggleMode(page, "h");
    await square(page, "e1").click();
    await expect.poll(async () => (await game(page)).squares.e1).toBeTruthy();
    const drawn = (await game(page)).squares.e1;
    await pick(page, "#123456");
    await square(page, "d1").click();
    await expect
      .poll(async () => (await game(page)).squares)
      .toEqual({ e1: drawn, d1: "#123456" });
  });

  test("a swatch follows the theme until it's edited, and again given its own color", async ({
    page,
  }) => {
    const setTheme = (id) =>
      page.evaluate(
        (id) => window.app.$store.dispatch("ui/SET_UI", ["themeID", id]),
        id
      );
    const colors = async () => (await shown(page)).map((s) => s.color);
    const original = await ui(page, "themeID");
    await toggleMode(page, "h");
    const [player1] = await themeColors(page);
    await swatches(page).nth(1).click();
    await pick(page, "#123456");
    const [blue] = await rgb(page, ["#123456"]);
    try {
      const other = await page.evaluate(() => {
        const { getters, state } = window.app.$store;
        const now = state.ui.theme.colors;
        return getters["ui/themes"].find(
          ({ colors }) =>
            colors.player1 !== now.player1 && colors.primary !== now.primary
        ).id;
      });
      await setTheme(other);
      const theme = await rgb(page, await themeColors(page));
      await expect
        .poll(async () => (await colors()).slice(0, 5))
        .toEqual([theme[0], blue, ...theme.slice(2, 5)]);
    } finally {
      await setTheme(original);
    }
    await swatches(page).first().click();
    await pick(page, "#abcdef");
    await expect
      .poll(() => ui(page, "annotationColors"))
      .toEqual(["#abcdef", "#123456", "", "", "", ""]);
    await pick(page, player1);
    await expect
      .poll(() => ui(page, "annotationColors"))
      .toEqual(["", "#123456", "", "", "", ""]);
  });

  test("a swatch selects its color for the mode, and moves nothing", async ({
    page,
  }) => {
    await toggleMode(page, "a");
    const before = (await shown(page)).map((s) => s.color);
    await swatches(page).nth(3).click();
    await expect
      .poll(async () => (await shown(page)).map((s) => s.selected))
      .toEqual(only(3));
    expect((await shown(page)).map((s) => s.color)).toEqual(before);
    expect(await ui(page, "arrowSwatch")).toBe(3);
    // The Highlighter's own is untouched
    expect(await ui(page, "highlighterSwatch")).toBe(2);
  });

  test("hotkeys 1 to 6 choose the swatches in order", async ({ page }) => {
    await toggleMode(page, "h");
    for (const n of [1, 2, 3, 4, 5, 6]) {
      await page.keyboard.press(String(n));
      await expect
        .poll(async () => (await shown(page)).map((s) => s.selected))
        .toEqual(only(n - 1));
    }
  });

  test("the mode switch turns the other mode on, and the board's button opens the last", async ({
    page,
  }) => {
    const button = page.locator(".board-toggles .annotate-btn");
    const modeSwitch = page.locator(".highlighter .annotation-mode-switch");
    // One annotation button over the board
    await expect(button).toHaveCount(1);
    await expect(
      page.locator(".board-toggles .mdi-arrow-top-right")
    ).toHaveCount(0);
    // The first time, the Highlighter
    await button.click();
    await expect.poll(async () => (await game(page)).mode).toBe("highlight");
    await steady(page);
    await expect(modeSwitch.locator(".mdi-format-color-highlight")).toHaveCount(
      1
    );
    await modeSwitch.click();
    await expect.poll(async () => (await game(page)).mode).toBe("arrow");
    await expect(modeSwitch.locator(".mdi-arrow-top-right")).toHaveCount(1);
    // Closed, and opened again: Arrows, as last
    await button.click();
    await expect.poll(async () => (await game(page)).annotating).toBe(false);
    await steady(page);
    await button.click();
    await expect.poll(async () => (await game(page)).mode).toBe("arrow");
    await steady(page);
    await modeSwitch.click();
    await expect.poll(async () => (await game(page)).mode).toBe("highlight");
  });

  test("H and A open their mode, switch from the other, and close their own", async ({
    page,
  }) => {
    await toggleMode(page, "a");
    expect((await game(page)).mode).toBe("arrow");
    await toggleMode(page, "h");
    expect((await game(page)).mode).toBe("highlight");
    await toggleMode(page, "a");
    expect((await game(page)).mode).toBe("arrow");
    await toggleMode(page, "a");
    expect((await game(page)).annotating).toBe(false);
    await toggleMode(page, "h");
    expect((await game(page)).mode).toBe("highlight");
    await toggleMode(page, "h");
    expect((await game(page)).annotating).toBe(false);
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

  // Every control inside the toolbar, and none over the next, once the layout
  // has settled for a new size
  const expectFits = (page, what) =>
    expect
      .poll(
        () =>
          page.evaluate(() => {
            const toolbar = document
              .querySelector(".footer-toolbar .highlighter")
              .getBoundingClientRect();
            const buttons = [
              ...document.querySelectorAll(
                ".footer-toolbar .highlighter > .q-btn"
              ),
            ].map((b) => b.getBoundingClientRect());
            const problems = [];
            buttons.forEach((box, i) => {
              if (!box.width) problems.push(`${i} has no width`);
              if (box.left < toolbar.left - 0.5)
                problems.push(`${i} sticks out left`);
              if (box.right > toolbar.right + 0.5)
                problems.push(`${i} sticks out right`);
              if (i && box.left < buttons[i - 1].right - 0.5) {
                problems.push(`${i} overlaps ${i - 1}`);
              }
            });
            return problems;
          }),
        what
      )
      .toEqual([]);

  test("on a phone, the toolbar keeps its swatches beside every other control", async ({
    page,
  }) => {
    const swatches = page.locator(".highlighter > .q-btn--round");
    await toggleMode(page);
    await expect(swatches).toHaveCount(6);
    await page.setViewportSize({ width: 360, height: 740 });
    await expect(swatches).toHaveCount(3);
    const controls = page.locator(".footer-toolbar .highlighter > .q-btn");
    // The mode switch, the picker, three swatches, undo, redo, save, clear
    await expect(controls).toHaveCount(9);
    await expectFits(page, "360");
    for (const icon of ["undo", "redo", "content-save"]) {
      await expect(
        page.locator(`.highlighter .q-btn:has(.mdi-${icon})`)
      ).toBeVisible();
    }
  });

  test("the toolbar fits beside an open drawer, and has every swatch with room", async ({
    page,
  }) => {
    const swatches = page.locator(".highlighter > .q-btn--round");
    const showText = (show) =>
      page.evaluate(
        (show) => window.app.$store.dispatch("ui/SET_UI", ["showText", show]),
        show
      );
    await page.evaluate(() =>
      window.app.$store.dispatch("ui/SET_UI", ["showPTN", false])
    );
    await toggleMode(page);
    for (const width of [620, 700, 800, 1000]) {
      await showText(false);
      await page.setViewportSize({ width, height: 740 });
      await expectFits(page, `${width}`);
      await expect(swatches).toHaveCount(6);
      await showText(true);
      // (the drawer beside the toolbar, not over it)
      await expect
        .poll(() =>
          page
            .locator(".footer-toolbar .highlighter")
            .evaluate((el) => el.clientWidth)
        )
        .toBeLessThan(width - 200);
      await expectFits(page, `${width}, drawer open`);
    }
  });

  test("the selected color always has a swatch", async ({ page }) => {
    const swatches = page.locator(".highlighter > .q-btn--round");
    // The swatches' colors, and which are marked selected
    const shown = () =>
      swatches.evaluateAll((buttons) =>
        buttons.map(
          (b) =>
            getComputedStyle(b).backgroundColor +
            (b.classList.contains("selected") ? " selected" : "")
        )
      );
    await page.evaluate(() =>
      window.app.$store.dispatch("ui/SET_UI", [
        "annotationColors",
        ["#010101", "#020202", "#030303", "#040404", "#050505", "#060606"],
      ])
    );
    await toggleMode(page);
    await page.setViewportSize({ width: 360, height: 740 });
    const [one, two, three, five] = [1, 2, 3, 5].map(
      (n) => `rgb(${n}, ${n}, ${n})`
    );
    // One of the first three: they stay as they are
    await swatches.nth(1).click();
    await expect.poll(shown).toEqual([one, `${two} selected`, three]);
    // A later one takes the last one's place, until another is selected; its
    // hotkey stays its own
    for (let i = 0; i < 2; i++) {
      await page.keyboard.press("5");
      await expect.poll(shown).toEqual([one, two, `${five} selected`]);
    }
    await swatches.first().click();
    await expect.poll(shown).toEqual([`${one} selected`, two, three]);
    // With room for all six, each is in its own place
    await page.keyboard.press("5");
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(swatches).toHaveCount(6);
    expect((await shown())[4]).toBe(`${five} selected`);
  });

  test("a Custom Color from before is the last swatch", async ({ page }) => {
    await page.evaluate(() => {
      localStorage.removeItem("annotationColors");
      localStorage.removeItem("highlighterSwatch");
      localStorage.setItem("highlighterCustomColor", "__q_strn|#13579b");
      localStorage.setItem("highlighterColor", "__q_strn|#13579b");
    });
    await page.reload();
    await page.waitForFunction(
      () => window.app && window.app.$store && window.app.$game
    );
    expect(
      await page.evaluate(() => ({
        colors: window.app.$store.state.ui.annotationColors,
        swatch: window.app.$store.state.ui.highlighterSwatch,
        old: [
          localStorage.getItem("highlighterCustomColor"),
          localStorage.getItem("highlighterColor"),
        ],
      }))
    ).toEqual({
      colors: ["", "", "", "", "", "#13579b"],
      swatch: 5,
      old: [null, null],
    });
    await page.evaluate(() => document.activeElement?.blur());
    await toggleMode(page, "h");
    const last = page.locator(".highlighter > .q-btn--round").nth(5);
    await expect(last).toHaveClass(/selected/);
    await expect(last).toHaveCSS("background-color", "rgb(19, 87, 155)");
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
