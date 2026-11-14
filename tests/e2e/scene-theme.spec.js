// @ts-check
const { test, expect, openApp, resetView3D } = require("./helpers");

test.beforeEach(async ({ page }) => {
  await openApp(page); // in 2D
  await resetView3D(page);
});

const EXPECTED = {
  classic: {
    frame: "#607d8b",
    table: "#607d8b",
    squares: ["#90a4ae", "#8a9faa"],
    grounds: ["#90a4ae", "#8a9faa"],
    squareShape: null,
    panel: "#78909c",
    text: "#dce1e4",
    textLight: "#fafafa",
    textDark: "#212121",
    rimWidth: 0.013,
    pieces: {
      1: {
        flat: "#cfd8dc",
        special: "#eceff1",
        flatRim: "#546e7a",
        specialRim: "#546e7a",
      },
      2: {
        flat: "#546e7a",
        special: "#455a64",
        flatRim: "#263238",
        specialRim: "#263238",
      },
    },
  },
  // board1 #b81f34aa, board2 #ab1d30aa, board3 #c72a4088 over #330721;
  // diamonds1 with the checker on
  ignis: {
    frame: "#330721",
    table: "#330721",
    squares: ["#b01e32", "#a11b2f"],
    grounds: ["#a11b2f", "#8c172e"],
    squareShape: { inset: 0, radius: 0.1 },
    panel: "#821a32",
    text: "#d6c7ae",
    textLight: "#fff7d1",
    textDark: "#212121",
    rimWidth: 0.026,
    pieces: {
      1: {
        flat: "#f1ae4b",
        special: "#f6bd6f",
        flatRim: "#14000c",
        specialRim: "#14000c",
      },
      2: {
        flat: "#830f45",
        special: "#680132",
        flatRim: "#14000c",
        specialRim: "#14000c",
      },
    },
  },
  // Flats the color of the board, told apart only by a translucent border;
  // diamonds3 with no checker, so every square is the same circle
  bubbletron: {
    frame: "#282033",
    table: "#282033",
    squares: ["#202b59", "#202b59"],
    grounds: ["#282033", "#282033"],
    squareShape: { inset: 0, radius: 0.5 },
    panel: "#282033",
    text: "#d1cfd3",
    textLight: "#fafafa",
    textDark: "#282033",
    rimWidth: 0.026,
    pieces: {
      1: {
        flat: "#202b59",
        special: "#e055c3",
        flatRim: "#ba4dae",
        specialRim: "#e055c3",
      },
      2: {
        flat: "#202b59",
        special: "#50ffe1",
        flatRim: "#50ffe1",
        specialRim: "#50ffe1",
      },
    },
  },
};

test("themes translate to the scene's colors", async ({ page }) => {
  for (const [id, expected] of Object.entries(EXPECTED)) {
    const actual = await page.evaluate(async (id) => {
      const { theme } = await window.app.$scene3d();
      return theme.sceneTheme(window.app.$store.getters["ui/theme"](id));
    }, id);
    expect(actual.rimWidth, id).toBeCloseTo(expected.rimWidth, 6);
    expect({ ...actual, rimWidth: 0 }, id).toEqual({
      ...expected,
      rimWidth: 0,
    });
  }
});

test("every theme comes out opaque, and a bare one still translates", async ({
  page,
}) => {
  const all = await page.evaluate(async () => {
    const { theme } = await window.app.$scene3d();
    const bare = {
      colors: {
        secondary: "#fff",
        board1: "#ccc",
        board2: "#bbb",
        board3: "#aaa",
        textLight: "#fafafacd",
        textDark: "#212121cd",
        player1flat: "#eee",
        player1special: "#ddd",
        player1border: "#666",
        player2flat: "#333",
        player2special: "#222",
        player2border: "#000",
      },
    };
    return [...window.app.$store.getters["ui/themes"], bare].map((t) =>
      theme.sceneTheme(t)
    );
  });
  const flat = (t) => [
    t.frame,
    t.table,
    ...t.squares,
    ...t.grounds,
    t.panel,
    t.text,
    ...Object.values(t.pieces[1]),
    ...Object.values(t.pieces[2]),
  ];
  all.forEach((t) =>
    flat(t).forEach((c) => expect(c).toMatch(/^#[0-9a-f]{6}$/))
  );
  const bare = all[all.length - 1];
  expect(bare.rimWidth).toBeCloseTo(0.013, 6);
  expect(bare.squares).toEqual(["#cccccc", "#cccccc"]); // no checker
  expect(bare.grounds).toEqual(bare.squares); // no style
  expect(bare.squareShape).toBe(null);
  expect(bare.text).toBe("#4d4d4d"); // textDark, #212121cd, over white
});

const RED = "#ff0000",
  BLUE = "#0000ff";
const SHAPES = {
  blank: null,
  diamonds1: { inset: 0, radius: 0.1 },
  diamonds2: { inset: 0, radius: 0.3 },
  diamonds3: { inset: 0, radius: 0.5 },
  grid1: { inset: 0.01, radius: 0 },
  grid2: { inset: 0.03, radius: 0.047 },
  grid3: { inset: 0.06, radius: 0.132 },
};

test("each board style is the 2D board's", async ({ page }) => {
  // board1 red and board2 blue, so that the result says which went where
  const of = (boardStyle, boardChecker) =>
    page.evaluate(
      async ([boardStyle, boardChecker, RED, BLUE]) => {
        const { theme } = await window.app.$scene3d();
        const classic = window.app.$store.getters["ui/theme"]("classic");
        const { squares, grounds, squareShape } = theme.sceneTheme({
          ...classic,
          boardStyle,
          boardChecker,
          colors: { ...classic.colors, board1: RED, board2: BLUE },
        });
        return { squares, grounds, squareShape };
      },
      [boardStyle, boardChecker, RED, BLUE]
    );
  for (const [style, squareShape] of Object.entries(SHAPES)) {
    const styled = style !== "blank";
    expect(await of(style, false), style).toEqual({
      squares: [RED, RED],
      grounds: styled ? [BLUE, BLUE] : [RED, RED],
      squareShape,
    });
    expect(await of(style, true), style + ", checker").toEqual({
      squares: [RED, BLUE],
      grounds: styled ? [BLUE, RED] : [RED, BLUE],
      squareShape,
    });
  }
  expect((await of("no such style", false)).squareShape).toBe(null);
});

test("every built-in theme's squares can be told apart", async ({ page }) => {
  const all = await page.evaluate(async () => {
    const { theme } = await window.app.$scene3d();
    return window.app.$store.getters["ui/themes"]
      .filter((t) => t.isBuiltIn)
      .map((t) => ({ id: t.id, style: t.boardStyle, ...theme.sceneTheme(t) }));
  });
  expect(all).toHaveLength(18);
  for (const t of all) {
    // Neighbors differ in color, or each square shows a shape on its ground
    const checkered = t.squares[0] !== t.squares[1];
    const shaped =
      Boolean(t.squareShape) &&
      t.squares.every((color, i) => color !== t.grounds[i]);
    expect(checkered || shaped, t.id).toBe(true);
    expect(Boolean(t.squareShape), t.id).toBe(t.style !== "blank");
  }
});

test("an incomplete or odd theme still yields colors", async ({ page }) => {
  const results = await page.evaluate(async () => {
    const { theme } = await window.app.$scene3d();
    const classic = window.app.$store.getters["ui/theme"]("classic");
    const keys = [
      "secondary",
      "board1",
      "board2",
      "board3",
      "textLight",
      "textDark",
      "player1flat",
      "player1special",
      "player1border",
      "player2flat",
      "player2special",
      "player2border",
    ];
    const without = (key) => {
      const colors = { ...classic.colors };
      delete colors[key];
      return { ...classic, colors };
    };
    const cases = {
      empty: {},
      "no colors": { colors: {} },
      "null colors": { colors: null },
      undefined: undefined,
      "rgb color": {
        ...classic,
        colors: { ...classic.colors, board1: "rgb(255, 0, 0)" },
      },
      "named color": {
        ...classic,
        colors: { ...classic.colors, secondary: "red", player1flat: 5 },
      },
      constructor: { ...classic, boardStyle: "constructor" },
      "null secondaryDark": {
        ...classic,
        colors: { ...classic.colors, secondaryDark: null },
      },
    };
    keys.forEach((key) => (cases["no " + key] = without(key)));
    const out = {};
    for (const [name, t] of Object.entries(cases)) {
      try {
        const r = theme.sceneTheme(t);
        out[name] = {
          colors: [
            r.frame,
            r.table,
            ...r.squares,
            ...r.grounds,
            r.panel,
            r.text,
            ...Object.values(r.pieces[1]),
            ...Object.values(r.pieces[2]),
          ],
          squares: r.squares.length,
          grounds: r.grounds.length,
          same: r.squares === r.grounds,
          shape: r.squareShape,
        };
      } catch (e) {
        out[name] = { error: String(e) };
      }
    }
    return out;
  });
  for (const [name, r] of Object.entries(results)) {
    expect(r.error, name).toBeUndefined();
    r.colors.forEach((c) => expect(c, name).toMatch(/^#[0-9a-f]{6}$/));
    expect(r.squares, name).toBe(2);
    expect(r.grounds, name).toBe(2);
    expect(r.same, name).toBe(false);
  }
  expect(results.constructor.shape).toBe(null);
});
