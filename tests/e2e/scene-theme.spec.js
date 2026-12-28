// @ts-check
const { test, expect, openApp } = require("./helpers");
const { resetView3D } = require("./scene-helpers");
const { compositeColors } = require("../../src/themes.js");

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
    borderAlpha: { 1: 1, 2: 1 },
    capBorderAlpha: { 1: 1, 2: 1 },
    checker: true,
    pieces: {
      1: {
        flat: "#cfd8dc",
        special: "#eceff1",
        wall: "#eceff1",
        flatRim: "#546e7a",
        specialRim: "#546e7a",
        wallRim: "#546e7a",
        alpha: {
          flat: 1,
          special: 1,
          flatRim: 1,
          specialRim: 1,
          wall: 1,
          wallRim: 1,
        },
      },
      2: {
        flat: "#546e7a",
        special: "#455a64",
        wall: "#455a64",
        flatRim: "#263238",
        specialRim: "#263238",
        wallRim: "#263238",
        alpha: {
          flat: 1,
          special: 1,
          flatRim: 1,
          specialRim: 1,
          wall: 1,
          wallRim: 1,
        },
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
    borderAlpha: { 1: 1, 2: 1 },
    capBorderAlpha: { 1: 1, 2: 1 },
    checker: true,
    // board1 and board2 at aa, board3 at 88: the board is never glass by
    // its colour, so the scene is given no alpha for it
    pieces: {
      1: {
        flat: "#f1ae4b",
        special: "#f6bd6f",
        wall: "#f6bd6f",
        flatRim: "#14000c",
        specialRim: "#14000c",
        wallRim: "#14000c",
        alpha: {
          flat: 1,
          special: 1,
          flatRim: 1,
          specialRim: 1,
          wall: 1,
          wallRim: 1,
        },
      },
      2: {
        flat: "#830f45",
        special: "#680132",
        wall: "#680132",
        flatRim: "#14000c",
        specialRim: "#14000c",
        wallRim: "#14000c",
        alpha: {
          flat: 1,
          special: 1,
          flatRim: 1,
          specialRim: 1,
          wall: 1,
          wallRim: 1,
        },
      },
    },
  },
  // Flats the color of the board, told apart only by their borders;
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
    borderAlpha: { 1: 1, 2: 1 },
    capBorderAlpha: { 1: 1, 2: 1 },
    checker: false,
    // A face is its fill alone, see-through: both players' flats #202b59cc.
    // A border is laid over the face's fill, and both players' are opaque
    // (#e055c3, #50ffe1): each is itself
    pieces: {
      1: {
        flat: "#202b59",
        special: "#e055c3",
        wall: "#e055c3",
        flatRim: "#e055c3",
        specialRim: "#e055c3",
        wallRim: "#e055c3",
        alpha: {
          flat: 0.8,
          special: 1,
          flatRim: 1,
          specialRim: 1,
          wall: 1,
          wallRim: 1,
        },
      },
      2: {
        flat: "#202b59",
        special: "#50ffe1",
        wall: "#50ffe1",
        flatRim: "#50ffe1",
        specialRim: "#50ffe1",
        wallRim: "#50ffe1",
        alpha: {
          flat: 0.8,
          special: 1,
          flatRim: 1,
          specialRim: 1,
          wall: 1,
          wallRim: 1,
        },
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
    // The rings have tests of their own
    delete actual.rings;
    expect({ ...actual, rimWidth: 0 }, id).toEqual({
      ...expected,
      rimWidth: 0,
    });
  }
});

test("every theme's colors come out #rrggbb, and a bare one still translates", async ({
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
    ...[1, 2].flatMap((n) =>
      ["flat", "wall", "special", "flatRim", "wallRim", "specialRim"].map(
        (k) => t.pieces[n][k]
      )
    ),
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

test("a piece color's alpha is kept apart", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { theme } = await window.app.$scene3d();
    const themes = window.app.$store.getters["ui/themes"].filter(
      (t) => t.isBuiltIn
    );
    // Each built-in theme's player and color with alpha
    const seeThrough = [];
    themes.forEach((t) => {
      const { pieces } = theme.sceneTheme(t);
      [1, 2].forEach((n) =>
        Object.entries(pieces[n].alpha).forEach(([k, a]) => {
          if (a !== 1) seeThrough.push(`${t.id} ${n} ${k} ${a}`);
        })
      );
    });
    // Every piece color see-through, 3- and 8-digit
    const classic = window.app.$store.getters["ui/theme"]("classic");
    const glass = theme.sceneTheme({
      ...classic,
      colors: {
        ...classic.colors,
        player1flat: "#ff000080",
        player1special: "#00ff0040",
        player1border: "#0000ff80",
        player2flat: "#0008",
        player2special: "#000",
        player2border: "#fff0",
      },
    }).pieces;
    return { seeThrough, glass };
  });
  // Only Aether and Bubbletron have see-through pieces: all of Aether's and
  // both players' flats in Bubbletron, under opaque borders
  expect(result.seeThrough).toEqual([
    "aether 1 flat 0.8",
    "aether 1 wall 0.8",
    "aether 1 special 0.8",
    "aether 2 flat 0.8",
    "aether 2 wall 0.8",
    "aether 2 special 0.8",
    "bubbletron 1 flat 0.8",
    "bubbletron 2 flat 0.8",
  ]);
  // Each face its fill alone; the border, 128/255, over the flat's 128/255:
  // 0.7520, and over the wall's 64/255: 0.6270
  expect(result.glass[1]).toEqual({
    flat: "#ff0000",
    special: "#00ff00",
    wall: "#00ff00",
    flatRim: "#5500aa",
    specialRim: "#0033cc",
    wallRim: "#0033cc",
    alpha: {
      flat: 0.502,
      special: 0.251,
      flatRim: 0.752,
      specialRim: 0.627,
      wall: 0.251,
      wallRim: 0.627,
    },
  });
  // A border with no alpha at all leaves each face its own
  expect(result.glass[2]).toEqual({
    flat: "#000000",
    special: "#000000",
    wall: "#000000",
    flatRim: "#000000",
    specialRim: "#000000",
    wallRim: "#000000",
    alpha: {
      flat: 0.5333,
      special: 1,
      flatRim: 0.5333,
      specialRim: 1,
      wall: 1,
      wallRim: 1,
    },
  });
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
            ...[1, 2].flatMap((n) =>
              [
                "flat",
                "wall",
                "special",
                "flatRim",
                "wallRim",
                "specialRim",
              ].map((k) => r.pieces[n][k])
            ),
          ],
          // Each piece alpha a number from 0 to 1
          alphas: [1, 2].flatMap((n) => Object.values(r.pieces[n].alpha)),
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
    // (each player's flat, wall, special and their three rims)
    expect(r.alphas, name).toHaveLength(12);
    r.alphas.forEach((a) => {
      expect(a, name).toBeGreaterThanOrEqual(0);
      expect(a, name).toBeLessThanOrEqual(1);
    });
    expect(r.squares, name).toBe(2);
    expect(r.grounds, name).toBe(2);
    expect(r.same, name).toBe(false);
  }
  expect(results.constructor.shape).toBe(null);
});

// A theme's rings as the scene gets them: for each ring, the two squares'
// colours and the two grounds', the ring's colour laid over each at
// rings-opacity as Square.vue lays it (compositeColors)
test("a theme's rings tint its squares as 2D tints them", async ({ page }) => {
  const results = await page.evaluate(async () => {
    const { theme } = await window.app.$scene3d();
    const classic = window.app.$store.getters["ui/theme"]("classic");
    const with_ = (changes, colors = {}) => ({
      ...classic,
      ...changes,
      vars: { ...classic.vars, ...(changes.vars || {}) },
      colors: { ...classic.colors, ...colors },
    });
    const ringed = with_(
      { rings: 2, fromCenter: true, vars: { "rings-opacity": 0.5 } },
      { ring1: "#ff0000", ring2: "#0000ff80", ring3: "#00ff00" }
    );
    const shaped = with_(
      { boardStyle: "grid2", rings: 2, vars: { "rings-opacity": 0.5 } },
      { ring1: "#ff0000", ring2: "#0000ff80" }
    );
    const plain = theme.sceneTheme(classic);
    const plainShaped = theme.sceneTheme(with_({ boardStyle: "grid2" }));
    const out = {
      plain,
      plainShaped,
      ringed: theme.sceneTheme(ringed),
      shaped: theme.sceneTheme(shaped),
      noOpacity: theme.sceneTheme(
        with_(
          { rings: 1, vars: { "rings-opacity": undefined } },
          {
            ring1: "#ff0000",
          }
        )
      ),
      missing: theme.sceneTheme(
        with_({ rings: 2 }, { ring1: undefined, ring2: "red" })
      ),
      none: theme.sceneTheme(with_({ rings: 0 }, { ring1: "#ff0000" })),
      noCount: theme.sceneTheme(
        (() => {
          const t = with_({}, { ring1: "#ff0000" });
          delete t.rings;
          return t;
        })()
      ),
    };
    return out;
  });
  const { plain, plainShaped } = results;
  const over = (colors, ring, opacity) =>
    colors.map((c) => compositeColors(c, ring, opacity));
  const expected = {
    ringed: {
      1: over(plain.squares, "#ff0000", 0.5),
      2: over(plain.squares, "#0000ff80", 0.5),
    },
    shaped: {
      1: over(plainShaped.squares, "#ff0000", 0.5),
      2: over(plainShaped.squares, "#0000ff80", 0.5),
    },
    noOpacity: over(plain.squares, "#ff0000", 0.25),
  };

  // Blank: the ring tints the whole square, ground and all; ring3 is past
  // the count
  expect(results.ringed.rings).toEqual({
    count: 2,
    fromCenter: true,
    squares: expected.ringed,
    grounds: expected.ringed,
  });
  expect(results.ringed.squares).toEqual(plain.squares);
  expect(expected.ringed[1]).not.toEqual(plain.squares);
  // A board style: the ring tints its shape, and leaves the ground
  expect(results.shaped.rings).toEqual({
    count: 2,
    fromCenter: false,
    squares: expected.shaped,
    grounds: { 1: plainShaped.grounds, 2: plainShaped.grounds },
  });
  // No rings-opacity: 0.25
  expect(results.noOpacity.rings.squares[1]).toEqual(expected.noOpacity);
  // A ring colour missing or not a hex colour, no rings, or no count: the
  // plain squares
  for (const name of ["missing", "none", "noCount"]) {
    expect(results[name].rings.squares, name).toEqual({});
    expect(results[name].rings.grounds, name).toEqual({});
    expect(results[name].squares, name).toEqual(plain.squares);
  }
  expect(results.none.rings.count).toBe(0);
  expect(results.noCount.rings.count).toBe(0);
});

// A theme's own Wall colour paints a flat's and a wall's edges and is the
// fill under a wall's border; its own Capstone Border is a capstone's,
// laid over the Capstone colour (see-through, it shows it)
test("a theme's own Wall and Capstone Border reach the pieces", async ({
  page,
}) => {
  const pieces = await page.evaluate(async () => {
    const { theme } = await window.app.$scene3d();
    const classic = window.app.$store.getters["ui/theme"]("classic");
    return theme.sceneTheme({
      ...classic,
      colors: {
        ...classic.colors,
        player1wall: "#ff0000",
        player1capborder: "#00ff0080",
      },
    });
  });
  expect(pieces.pieces[1]).toEqual({
    flat: "#cfd8dc",
    wall: "#ff0000",
    special: "#eceff1",
    flatRim: "#546e7a",
    wallRim: "#546e7a",
    specialRim: "#76f778",
    alpha: {
      flat: 1,
      wall: 1,
      special: 1,
      flatRim: 1,
      wallRim: 1,
      specialRim: 1,
    },
  });
  expect(pieces.capBorderAlpha).toEqual({ 1: 0.502, 2: 1 });
  expect(pieces.borderAlpha).toEqual({ 1: 1, 2: 1 });
});
