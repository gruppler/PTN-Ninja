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

// marks.squareMarks with the live store and `hover`, as BoardScene calls it
const squareMarks = (page, hover = { coord: null, valid: false }) =>
  page.evaluate(async (hover) => {
    const { marks } = await window.app.$scene3d();
    const { state, getters } = window.app.$store;
    return marks.squareMarks({
      ui: state.ui,
      game: state.game,
      hover,
      highlights: getters["game/visibleHighlighterSquares"],
    });
  }, hover);

test("square marks follow the 2D board's styles", async ({ page }) => {
  // White to move; b2 is the last ply
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5 2. c3 Sc4 3. Cd3 a2 4. d3< b2');
  const { primary, road } = await page.evaluate(() => {
    const { colors } = window.app.$store.state.ui.theme;
    return { primary: colors.primary, road: colors.player1road };
  });
  expect(primary).toBeTruthy();
  expect(road).toBeTruthy();
  const dispatch = (name, value) =>
    page.evaluate(
      ([name, value]) => window.app.$store.dispatch(name, value),
      [name, value]
    );
  const anyCurrent = (marks) =>
    Object.values(marks).some((mark) => "current" in mark);

  try {
    // (a) As loaded: the last ply's square
    expect(await squareMarks(page)).toEqual({ b2: { current: 0.75 } });

    // (b) On d3<, done: its first square faintly, its last strongly
    const plyID = await page.evaluate(
      () =>
        window.app.$store.state.game.ptn.allPlies
          .filter(Boolean)
          .find((ply) => ply.text === "d3<").id
    );
    await dispatch("game/GO_TO_PLY", { plyID, isDone: true });
    expect(await squareMarks(page)).toEqual({
      c3: { current: 0.75 },
      d3: { current: 0.4 },
    });
    await dispatch("game/LAST");
    expect(await squareMarks(page)).toEqual({ b2: { current: 0.75 } });

    // (c) Highlight Pieces on too: the squares stay marked, as on the 2D
    // board, where the two are each their own
    await setUI(page, "highlightPieces", true);
    expect(await squareMarks(page)).toEqual({ b2: { current: 0.75 } });
    await setUI(page, "highlightPieces", false);
    // (d) Highlight Squares off
    await setUI(page, "highlightSquares", false);
    expect(anyCurrent(await squareMarks(page))).toBe(false);
    await setUI(page, "highlightSquares", true);

    // (e) A selection: c3's stack, then carried on to d3
    await selectSquare(page, "c3");
    expect(await squareMarks(page)).toEqual({
      b2: { current: 0.75 },
      c3: { player: { color: road, opacity: 0.5 } },
    });
    await selectSquare(page, "d3");
    expect(await squareMarks(page)).toEqual({
      b2: { current: 0.75 },
      c3: { player: { color: road, opacity: 0.25 } },
      d3: { player: { color: road, opacity: 0.5 } },
    });

    // (f) Hover, valid or not; over a selected first square, hover wins
    expect((await squareMarks(page, { coord: "c3", valid: true })).c3).toEqual({
      player: { color: road, opacity: 0.35 },
    });
    await dispatch("game/CANCEL_MOVE");
    expect((await squareMarks(page, { coord: "a3", valid: true })).a3).toEqual({
      player: { color: road, opacity: 0.35 },
    });
    expect(
      (await squareMarks(page, { coord: "a3", valid: false })).a3
    ).toBeUndefined();

    // (g) Suggestions: the first strongly, the rest faintly
    await dispatch("game/HIGHLIGHT_SQUARES", ["a3", "a4"]);
    const suggested = await squareMarks(page);
    expect(suggested.a3).toEqual({ player: { color: road, opacity: 0.8 } });
    expect(suggested.a4).toEqual({ player: { color: road, opacity: 0.4 } });

    // (h) The highlighter: its squares only, over no last move and no
    // suggestions (still given)
    await dispatch("game/SET_HIGHLIGHTER_ENABLED", true);
    await dispatch("game/SET_POSITION_ANNOTATIONS", {
      squares: { a4: "#ff0000" },
    });
    expect(await squareMarks(page)).toEqual({
      a4: { highlighter: { color: "#ff0000", opacity: 0.75 } },
    });
  } finally {
    await page.evaluate(async () => {
      const { dispatch, state } = window.app.$store;
      await dispatch("game/HIGHLIGHT_SQUARES", []);
      await dispatch("game/SET_POSITION_ANNOTATIONS", { squares: {} });
      if (state.game.highlighterEnabled) {
        await dispatch("game/SET_HIGHLIGHTER_ENABLED", false);
      }
      await dispatch("ui/SET_UI", ["highlightPieces", false]);
      await dispatch("ui/SET_UI", ["highlightSquares", true]);
    });
  }
});

test("square marks take the colours and settings 2D's do", async ({ page }) => {
  const colors = await page.evaluate(() => {
    const { colors } = window.app.$store.state.ui.theme;
    return { p1: colors.player1road, p2: colors.player2road };
  });
  expect(colors.p1).toBeTruthy();
  expect(colors.p2).toBeTruthy();
  expect(colors.p1).not.toEqual(colors.p2);
  const dispatch = (name, value) =>
    page.evaluate(
      ([name, value]) => window.app.$store.dispatch(name, value),
      [name, value]
    );
  try {
    // The piece just placed shows in the colour of who placed it: b2 is
    // black's last ply, white to move; a3 in white's
    await loadPTN(page, '[Size "5"]\n\n1. a1 e5 2. c3 Sc4 3. Cd3 a2 4. d3< b2');
    await dispatch("game/HIGHLIGHT_SQUARES", ["b2", "a3"]);
    const placed = await squareMarks(page);
    expect(placed.b2.player).toEqual({ color: colors.p2, opacity: 0.8 });
    expect(placed.a3.player).toEqual({ color: colors.p1, opacity: 0.4 });

    // Suggestions show only with Highlight Squares
    await setUI(page, "highlightSquares", false);
    const hidden = await squareMarks(page);
    expect(hidden.b2).toBeUndefined();
    expect(hidden.a3).toBeUndefined();
    await setUI(page, "highlightSquares", true);
    await dispatch("game/HIGHLIGHT_SQUARES", []);

    // At the game's end, a square shows its top piece's colour: c3 is
    // white's, black to move
    await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/1,1,1,1,1/x5/x5 2 3"]');
    expect((await squareMarks(page, { coord: "c3", valid: true })).c3).toEqual({
      player: { color: colors.p1, opacity: 0.35 },
    });

    // A flat win marks each flat in its colour
    await setUI(page, "flatWinHighlights", true);
    await loadPTN(page, '[Size "3"]\n[TPS "1,2,1/2,1,2/1,2,1 2 5"]');
    const flats = await squareMarks(page);
    expect(flats.a1).toEqual({ player: { color: colors.p1, opacity: 0.4 } });
    expect(flats.b1).toEqual({ player: { color: colors.p2, opacity: 0.4 } });
    await setUI(page, "flatWinHighlights", false);
    const plain = await squareMarks(page);
    expect(plain.a1).toBeUndefined();
  } finally {
    await page.evaluate(async () => {
      const { dispatch } = window.app.$store;
      await dispatch("game/HIGHLIGHT_SQUARES", []);
      await dispatch("ui/SET_UI", ["highlightSquares", true]);
      await dispatch("ui/SET_UI", ["flatWinHighlights", true]);
    });
  }
});

// marks.roadMarks with the live store
const roadMarks = (page) =>
  page.evaluate(async () => {
    const { marks } = await window.app.$scene3d();
    const { state } = window.app.$store;
    return marks.roadMarks({ ui: state.ui, game: state.game });
  });

test("roads follow the 2D board's rules", async ({ page }) => {
  const road = await page.evaluate(
    () => window.app.$store.state.ui.theme.colors.player1road
  );
  expect(road).toBeTruthy();
  try {
    // Partial Roads on (off by default)
    await setUI(page, "showRoads", true);
    // Connected, no road: faint, and b3's own arm east only (its west arm
    // is a3's east arm; only west-edge squares draw their own)
    await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/1,1,1,x2/x5/x5 2 3"]');
    const connected = await roadMarks(page);
    expect(connected.b3).toEqual({
      color: road,
      center: 0.2,
      n: 0,
      e: 0.2,
      s: 0,
      w: 0,
      edges: { n: false, e: false },
      connections: true,
    });
    // a3, on the west edge, draws its arm to that edge
    expect(connected.a3).toMatchObject({ center: 0.2, w: 0.2, e: 0.2 });

    // A road: strong
    await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/1,1,1,1,1/x5/x5 2 3"]');
    const roads = await roadMarks(page);
    expect(roads.b3).toEqual({
      color: road,
      center: 0.8,
      n: 0,
      e: 0.8,
      s: 0,
      w: 0,
      edges: { n: false, e: false },
      connections: true,
    });
    // e3, on the east edge: its arm stays in its square
    expect(roads.e3).toMatchObject({ e: 0.8, edges: { n: false, e: true } });

    // Roads off, the game over: the road still shows (2D's
    // showCompletedRoadSegments), not showing its connections
    await setUI(page, "showRoads", false);
    expect((await roadMarks(page)).b3).toEqual({
      ...roads.b3,
      connections: false,
    });

    // Roads off, no road: nothing
    await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/1,1,1,x2/x5/x5 2 3"]');
    expect(await roadMarks(page)).toEqual({});
  } finally {
    await setUI(page, "showRoads", false);
  }
});
