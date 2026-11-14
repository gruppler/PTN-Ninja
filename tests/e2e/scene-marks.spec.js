// @ts-check
const { test, expect, openApp, loadPTN } = require("./helpers");
const { setUI, resetView3D } = require("./scene-helpers");

test.beforeEach(async ({ page }) => {
  await openApp(page); // in 2D
  await resetView3D(page);
});

test.afterEach(async ({ page }) => {
  await setUI(page, "stackCounts", false);
  await setUI(page, "centerStackCounts", false);
  await setUI(page, "axisLabelsSmall", true);
});

// marks.stackCounts with the live store
const stackCounts = (page) =>
  page.evaluate(async () => {
    const { marks } = await window.app.$scene3d();
    const { state, getters } = window.app.$store;
    return marks.stackCounts({
      ui: state.ui,
      game: state.game,
      disabled: getters["game/disabledOptions"],
    });
  });

const selectSquare = (page, coord) =>
  page.evaluate(
    (coord) =>
      window.app.$store.dispatch("game/SELECT_SQUARE", {
        square: window.app.$store.state.game.board.squares[coord],
        alt: false,
        selectedPiece: window.app.$store.state.ui.selectedPiece,
      }),
    coord
  );

test("stack counts follow the 2D board's rules", async ({ page }) => {
  // c3 ends as white's flat under white's capstone; white to move
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5 2. c3 Sc4 3. Cd3 a2 4. d3< b2');
  const { top, dark } = await page.evaluate(() => {
    const { state } = window.app.$store;
    const pieces = state.game.board.squares.c3.pieces;
    return {
      top: pieces[pieces.length - 1],
      dark: state.ui.theme.player1SpecialDark,
    };
  });

  // (a) The defaults: no counts
  expect(await stackCounts(page)).toEqual({ centered: [], corner: [] });

  // (b) Counts on, coordinates on the frame: in the corner
  await setUI(page, "stackCounts", true);
  await setUI(page, "axisLabelsSmall", false);
  expect(await stackCounts(page)).toEqual({
    centered: [],
    corner: [{ coord: "c3", text: "2" }],
  });

  // (c) Centred
  await setUI(page, "centerStackCounts", true);
  expect(await stackCounts(page)).toEqual({
    centered: [{ coord: "c3", pieceId: top, text: "2", dark }],
    corner: [],
  });

  // (d) The defaults, so centred by the small coordinates: on the hovered
  // square only
  await setUI(page, "stackCounts", false);
  await setUI(page, "centerStackCounts", false);
  await setUI(page, "axisLabelsSmall", true);
  await page.evaluate(() =>
    window.app.$store.dispatch("game/HOVER_SQUARE", "c3")
  );
  expect(await stackCounts(page)).toEqual({
    centered: [{ coord: "c3", pieceId: top, text: "2", dark }],
    corner: [],
  });
  await page.evaluate(() =>
    window.app.$store.dispatch("game/HOVER_SQUARE", null)
  );
  expect(await stackCounts(page)).toEqual({ centered: [], corner: [] });

  // (e) The count in hand: both pieces picked up from c3
  await selectSquare(page, "c3");
  const first = await stackCounts(page);
  expect(first.corner).toEqual([]);
  expect(first.centered.map(({ coord, text }) => ({ coord, text }))).toEqual([
    { coord: "c3", text: "2" },
  ]);
  // One dropped on d3, one still in hand
  await selectSquare(page, "d3");
  const second = await stackCounts(page);
  expect(second.corner).toEqual([]);
  expect(second.centered.map(({ coord, text }) => ({ coord, text }))).toEqual([
    { coord: "d3", text: "1" },
  ]);
});
