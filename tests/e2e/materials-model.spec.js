// @ts-check
// The 3D material model on its own: plain code, no page
const { test, expect } = require("@playwright/test");
const {
  BOARD_SLOTS,
  BORDERED_SLOTS,
  BORDERS,
  DEFAULTS,
  FIELDS,
  FRAME_LAYOUTS,
  LAYING_FIELDS,
  LAYOUTS,
  ORIENTED_SLOTS,
  PIECE_SLOTS,
  SLOT_GROUP,
  collapse,
  copyPlayer,
  drawnBorder,
  drawnLaying,
  emptyMaterialSet,
  hasMaterials,
  isSeamless,
  MY_MATERIALS,
  minimizeMaterialSet,
  myMaterialsSetting,
  normalMaterialTarget,
  normalizeMaterial,
  normalizeMaterialSet,
  resolveMaterials,
  setSlot,
  setSync,
  shownMaterialSet,
  slotAlpha,
  slotColorChanges,
  slotColors,
  slotLook,
  slotMaterial,
  slotSource,
  soundMaterial,
  textureDefaults,
  textureMetalness,
  TEXTURE_LOOKS,
  TEXTURES,
  DEFAULT_CAVITY,
  RELIEF_FIELDS,
  RELIEF_TEXTURES,
  withAlpha,
} = require("../../src/utils/materials.js");
const {
  WOOD_CONTRAST_MAX,
  WOOD_SHADE,
  WOOD_VARY_C,
  packMaterial,
  patternScale,
  woodAmounts,
} = require("../../src/scene3d/textures.js");
const { parseImportedTheme } = require("../../src/themes.js");
const { squarePattern } = require("../../src/scene3d/layout.js");
const { pick, pickBy } = require("lodash");

const PIECE = {
  texture: "none",
  pattern: 0.5,
  scale: 0.5,
  uniqueness: 0.5,
  roughness: 0.5,
  sheen: 0,
  clearcoat: 0,
  bump: 0.5,
  frost: 0,
  scaleY: null,
  scaleZ: null,
  layout: "alternating",
  angle: 0,
  rings: 0,
  ringAngle: 0,
  border: "ring",
};
// (each a relief's, whole: its Cavity its texture's own, task 70)
const CAVITY = { cavity: 0.5 };
const W = { ...PIECE, texture: "wood", roughness: 0.3, ...CAVITY };
const S = { ...PIECE, texture: "stone", roughness: 0.7, ...CAVITY };
const X = { ...PIECE, texture: "metal", ...CAVITY };
const B = { ...PIECE, texture: "wood", roughness: 0.9, ...CAVITY };
const D = { ...PIECE, texture: "stone", roughness: 0.2, ...CAVITY };
const R = { ...PIECE, texture: "metal", roughness: 0.4, ...CAVITY };

const withSlots = (edits) => {
  let set = emptyMaterialSet();
  for (const [slot, player, material] of edits) {
    set = setSlot(set, slot, player, material);
  }
  return set;
};

test("an empty set resolves to today's look", () => {
  const r = resolveMaterials(emptyMaterialSet());
  expect(r.pieces[1].flat).toEqual(PIECE);
  for (const player of [1, 2]) {
    for (const slot of PIECE_SLOTS) {
      expect(r.pieces[player][slot]).toEqual(PIECE);
    }
  }
  expect(r.board1.roughness).toBe(0.8);
  expect(r.board2.roughness).toBe(0.8);
  expect(r.panel.roughness).toBe(0.8);
  expect(r.frame.roughness).toBe(0.6);
  expect(r.board1).toEqual({ ...PIECE, roughness: 0.8 });
  expect(r.frame).toEqual({ ...PIECE, roughness: 0.6, layout: "seamless" });
  expect(r).not.toHaveProperty("rings");
  expect(r).not.toHaveProperty("table");
  expect(DEFAULTS.piece).toEqual(PIECE);
  expect(BOARD_SLOTS).toEqual(["board", "board1", "board2", "panel", "frame"]);
});

test("all reaches every slot without its own", () => {
  const r = resolveMaterials(withSlots([["all", 1, W]]));
  for (const player of [1, 2]) {
    for (const slot of PIECE_SLOTS) {
      expect(r.pieces[player][slot]).toEqual(W);
    }
  }
  for (const key of ["board1", "board2", "panel"]) {
    expect(r[key]).toEqual(W);
  }
  // (the frame laid One Piece, its default since task 47, as everything
  // taking all's)
  expect(r.frame).toEqual({ ...W, layout: "seamless" });
  expect(r).not.toHaveProperty("rings");
});

test("all gives only what it sets: the rest are each part's defaults", () => {
  const sets = [
    normalizeMaterialSet({ all: { texture: "wood" } }),
    withSlots([["all", 1, { texture: "wood" }]]),
  ];
  for (const set of sets) {
    expect(set.all).toEqual({ texture: "wood" });
    const r = resolveMaterials(set);
    // Each part's own look for wood (TEXTURE_LOOKS), not all's
    expect(r.pieces[1].flat).toEqual({
      ...PIECE,
      texture: "wood",
      roughness: 0.6,
      sheen: 0.3,
      pattern: 0.5,
      ...CAVITY,
    });
    expect(r.board1).toEqual({
      ...PIECE,
      texture: "wood",
      roughness: 0.7,
      pattern: 0.5,
      ...CAVITY,
    });
    expect(r.board2.roughness).toBe(0.7);
    expect(r.panel.roughness).toBe(0.7);
    expect(r.frame).toEqual({
      ...PIECE,
      texture: "wood",
      roughness: 0.65,
      pattern: 0.5,
      layout: "seamless",
      ...CAVITY,
    });
  }
  // What all sets reaches every part; a part's own still beats it
  let set = withSlots([["all", 1, { texture: "wood", roughness: 0.3 }]]);
  expect(resolveMaterials(set).board1.roughness).toBe(0.3);
  expect(resolveMaterials(set).frame.roughness).toBe(0.3);
  set = setSlot(set, "frame", 1, { sheen: 1 });
  expect(resolveMaterials(set).frame).toEqual({
    ...PIECE,
    roughness: 0.6,
    sheen: 1,
    layout: "seamless",
  });
  expect(hasMaterials(normalizeMaterialSet({ all: {} }))).toBe(true);
});

test("a slot's own beats its parent", () => {
  let set = emptyMaterialSet();
  set.players.sync = false;
  set = setSlot(set, "flat", 1, S);
  let r = resolveMaterials(set);
  expect(r.pieces[1].flat).toEqual(S);
  expect(r.pieces[1].flatEdge).toEqual(S);
  expect(r.pieces[1].flatBorder).toEqual(S);
  expect(r.pieces[1].cap).toEqual(PIECE);
  expect(r.pieces[2].flat).toEqual(PIECE);

  set = setSlot(set, "board", 1, B);
  r = resolveMaterials(set);
  expect(r.board1).toEqual(B);
  expect(r.board2).toEqual(B);
  expect(r.panel).toEqual(B);
  expect(r.frame).toEqual({ ...PIECE, roughness: 0.6, layout: "seamless" });

  set = setSlot(set, "board2", 1, D);
  r = resolveMaterials(set);
  expect(r.board2).toEqual(D);
  expect(r.board1).toEqual(B);

  // There is no Rings slot: setting one changes nothing
  expect(setSlot(set, "rings", 1, R)).toEqual(set);
});

// A set stored, coded in a theme or backed up before the Rings material
// went: its rings are dropped without error, and nothing else changes
test("a stored rings material is dropped, and nothing else", () => {
  const stored = {
    all: { texture: "wood" },
    board2: { texture: "stone", roughness: 0.2 },
    rings: { texture: "metal", roughness: 0.4 },
    frame: { sheen: 1 },
    players: { sync: true, 1: { flat: { texture: "metal" } } },
  };
  const { rings, ...rest } = stored;
  expect(rings).toBeTruthy();
  const set = normalizeMaterialSet(stored);
  expect(set).not.toHaveProperty("rings");
  expect(set).toEqual(normalizeMaterialSet(rest));
  expect(resolveMaterials(stored)).toEqual(resolveMaterials(rest));
  expect(hasMaterials({ rings: { texture: "metal" } })).toBe(false);
  // and from a theme's code
  const theme = parseImportedTheme(
    JSON.stringify({
      name: "Ringed",
      colors: { primary: "#336699", secondary: "#996633" },
      materials: stored,
    })
  );
  expect(theme.materials).toEqual(normalizeMaterialSet(rest));
});

test("a part is glass exactly when its colour is see-through", () => {
  expect(slotLook(PIECE, 0.5)).toMatchObject({
    texture: "glass",
    alpha: 0.5,
    frost: 0,
  });
  expect(slotLook({ ...W, frost: 0.4 }, 0.3)).toMatchObject({
    texture: "glass",
    alpha: 0.3,
    frost: 0.4,
  });
  expect(slotLook({ ...W, frost: 0.4 }, 1)).toEqual({
    ...W,
    texture: "wood",
    alpha: 1,
    frost: 0,
  });
  expect(slotLook(W, 1)).toMatchObject({
    texture: "wood",
    alpha: 1,
    frost: 0,
  });
  expect(slotLook(PIECE, 1)).toMatchObject({ texture: "none", alpha: 1 });
});

test("each slot has its colours", () => {
  expect(slotColors("flat", { player: 1, sync: false })).toEqual([
    "player1flat",
  ]);
  expect(slotColors("flat", { player: 1, sync: true })).toEqual([
    "player1flat",
    "player2flat",
  ]);
  expect(slotColors("flatEdge", { player: 2, sync: false })).toEqual([
    "player2wall",
  ]);
  expect(slotColors("cap", { player: 2, sync: false })).toEqual([
    "player2special",
  ]);
  expect(slotColors("flatBorder", { player: 2, sync: false })).toEqual([
    "player2border",
  ]);
  expect(slotColors("capBorder", { player: 2, sync: false })).toEqual([
    "player2capborder",
  ]);
  expect(slotColors("board")).toEqual(["board1"]);
  expect(slotColors("board", { checker: true })).toEqual(["board1", "board2"]);
  // On a styled board the ground between the squares is Dark Squares'
  expect(slotColors("board", { shaped: true })).toEqual(["board1", "board2"]);
  expect(slotColors("board2")).toEqual(["board2"]);
  expect(slotColors("panel")).toEqual(["board3"]);
  expect(slotColors("frame")).toEqual(["secondary"]);
  expect(slotColors("rings")).toEqual([]);
  expect([...slotColors("all")].sort()).toEqual(
    [
      "player1flat",
      "player1wall",
      "player1special",
      "player1border",
      "player1capborder",
      "player2flat",
      "player2wall",
      "player2special",
      "player2border",
      "player2capborder",
    ].sort()
  );
});

test("glass writes the colour", () => {
  expect(withAlpha("#cfd8dc", 0.5)).toBe("#cfd8dc80");
  expect(withAlpha("#202b59cc", 1)).toBe("#202b59");
  expect(withAlpha("#fff", 0.3)).toBe("#ffffff4d");
  const colors = { player1flat: "#cfd8dc", player2flat: "#202b59cc" };
  expect(slotColorChanges(colors, "flat", { sync: true }, "glass")).toEqual({
    player1flat: "#cfd8dc80",
  });
  expect(slotColorChanges(colors, "flat", { sync: true }, 1)).toEqual({
    player2flat: "#202b59",
  });
  expect(slotColorChanges(colors, "flat", { sync: true }, 0.3)).toEqual({
    player1flat: "#cfd8dc4d",
    player2flat: "#202b594d",
  });
  expect(
    slotAlpha({ board1: "#90a4ae", board2: "#90a4ae80" }, "board", {
      checker: true,
    })
  ).toBeCloseTo(0.502, 3);
});

test("a bad alpha or colour writes nothing garbled", () => {
  for (const alpha of [undefined, null, "Glass", NaN, {}]) {
    expect(withAlpha("#cfd8dc", alpha)).toBe("#cfd8dc");
    expect(withAlpha("#cfd8dc80", alpha)).toBe("#cfd8dc80");
  }
  expect(withAlpha("#cfd8dc80", 0.999)).toBe("#cfd8dc");
  expect(withAlpha("#fff", 2)).toBe("#ffffff");
  expect(withAlpha("#fff", Infinity)).toBe("#ffffff");
  expect(withAlpha("red", 0.5)).toBe("red");
  expect(withAlpha("#12345", 0.5)).toBe("#12345");
  expect(withAlpha(null, 0.5)).toBeNull();
  expect(withAlpha(undefined, 0.5)).toBeUndefined();

  const colors = { player1flat: "#cfd8dc", player2flat: "#202b59cc" };
  for (const alpha of [undefined, null, "Glass", NaN, {}]) {
    expect(slotColorChanges(colors, "flat", { sync: true }, alpha)).toEqual({});
  }
  expect(slotColorChanges(colors, "flat", { sync: true }, 0.999)).toEqual({
    player2flat: "#202b59",
  });
});

test("bad arguments never throw or add keys", () => {
  let set = setSlot(emptyMaterialSet(), "all", 1, W);
  set = setSync(set, false);
  set = setSlot(set, "flat", 2, S);
  const before = JSON.stringify(set);
  for (const player of [0, 3, undefined, null, "1", "x"]) {
    expect(setSlot(set, "flat", player, X)).toEqual(set);
    expect(slotSource(set, "flat", player)).toBe("all");
    expect(slotSource(emptyMaterialSet(), "cap", player)).toBe("default");
    expect(copyPlayer(set, 1, player)).toEqual(set);
    expect(copyPlayer(set, player, 1)).toEqual(set);
    expect(Object.keys(copyPlayer(set, 1, player).players).sort()).toEqual([
      "1",
      "2",
      "sync",
    ]);
    const r = resolveMaterials(set);
    expect(soundMaterial(r, player, "flat", { flat: 1 })).toBe("none");
    expect(soundMaterial(r, player, "wall", { flat: 0.5 })).toBe("glass");
    expect(soundMaterial(r, player, "cap", { special: 1 })).toBe("none");
    // An omitted player is player 1, as the options' default says
    expect(slotColors("flat", { player, sync: false })).toEqual(
      player === undefined ? ["player1flat"] : []
    );
  }
  expect(JSON.stringify(set)).toBe(before);
  expect(soundMaterial(null, 1, "flat")).toBe("none");
  expect(soundMaterial(undefined, 1, "cap", null)).toBe("none");

  const colors = { player1flat: "#cfd8dc", board1: "#90a4ae" };
  for (const slot of ["flat", "board", "all"]) {
    expect(slotColors(slot, null)).toEqual([]);
    expect(slotColorChanges(colors, slot, null, 0.5)).toEqual({});
    expect(slotAlpha(colors, slot, null)).toBe(1);
  }
});

test("sync gives player 2 player 1's", () => {
  const set = emptyMaterialSet();
  set.players[1].flat = S;
  set.players[2].flat = X;
  expect(resolveMaterials(set).pieces[2].flat).toEqual(S);
  set.players.sync = false;
  expect(resolveMaterials(set).pieces[2].flat).toEqual(X);
});

test("edits are pure and follow sync", () => {
  const set = emptyMaterialSet();
  const before = JSON.stringify(set);
  const edited = setSlot(set, "flat", 2, W);
  expect(edited.players[1].flat).toEqual(W);
  expect(edited.players[2].flat).toBeNull();
  expect(JSON.stringify(set)).toBe(before);

  const unsynced = setSync(edited, false);
  expect(unsynced.players.sync).toBe(false);
  expect(unsynced.players[2]).toEqual(unsynced.players[1]);
  expect(edited.players.sync).toBe(true);

  const two = setSlot(unsynced, "cap", 2, S);
  expect(two.players[2].cap).toEqual(S);
  expect(two.players[1].cap).toBeNull();
  const copied = copyPlayer(two, 2, 1);
  expect(copied.players[1]).toEqual(copied.players[2]);
  expect(two.players[1].cap).toBeNull();
});

test("normalising repairs anything and never throws", () => {
  for (const input of [undefined, null, [], "x", 42, { players: null }]) {
    expect(normalizeMaterialSet(input)).toEqual(emptyMaterialSet());
  }
  const set = normalizeMaterialSet({
    all: {
      texture: "plastic",
      roughness: 7,
      pattern: "x",
      opacity: 0.3,
      extra: 1,
    },
    players: { sync: "yes", 1: { flat: 5, hat: {} } },
    table: {},
    junk: true,
  });
  // all keeps only what it sets (each part fills in its own defaults)
  expect(set.all).toEqual({ texture: "none", roughness: 1 });
  expect(set.all).not.toHaveProperty("opacity");
  expect(set.players.sync).toBe(true);
  expect(set.players[1].flat).toBeNull();
  expect(set.players[1]).not.toHaveProperty("hat");
  expect(set).not.toHaveProperty("table");
  expect(set).not.toHaveProperty("junk");

  expect(normalizeMaterialSet({ frame: { roughness: -1 } }).frame).toEqual({
    ...PIECE,
    roughness: 0,
    layout: "seamless",
  });
  expect(normalizeMaterialSet({ board: { roughness: "x" } }).board).toEqual({
    ...PIECE,
    roughness: 0.8,
  });
  expect(
    normalizeMaterialSet({ all: { texture: "glass", frost: 2 } }).all
  ).toMatchObject({ texture: "none", frost: 1 });
  for (const input of [undefined, null, [], "x", 42]) {
    expect(normalizeMaterial(input)).toBeNull();
  }
});

// Show My Materials (ui.board3DMyMaterials): "never", a theme without
// materials shows none (every part Painted); "unset" (the default), mine
// show on a theme without materials of its own; "always", mine on every
// theme. A theme with materials shows its own but with "always".
test("the set shown follows the theme and Show My Materials", () => {
  expect(MY_MATERIALS).toEqual(["never", "unset", "always"]);
  const mine = withSlots([["all", 1, S]]);
  const own = { materials: { all: { texture: "wood" } } };
  const theirs = normalizeMaterialSet(own.materials);
  const none = normalizeMaterialSet(emptyMaterialSet());
  const without = [{}, { materials: emptyMaterialSet() }];
  // setting → [theme with materials, theme without]: [target, set]
  const table = {
    never: [
      ["theme", theirs],
      ["none", none],
    ],
    unset: [
      ["theme", theirs],
      ["mine", mine],
    ],
    always: [
      ["mine", mine],
      ["mine", mine],
    ],
  };
  Object.entries(table).forEach(([setting, [withOwn, withNone]]) => {
    const ui = (theme) => ({
      theme,
      board3DMaterials: mine,
      board3DMyMaterials: setting,
    });
    expect(normalMaterialTarget(ui(own)), setting).toBe(withOwn[0]);
    expect(shownMaterialSet(ui(own)), setting).toEqual(withOwn[1]);
    without.forEach((theme) => {
      expect(normalMaterialTarget(ui(theme)), setting).toBe(withNone[0]);
      expect(shownMaterialSet(ui(theme)), setting).toEqual(withNone[1]);
    });
  });
  // Absent or unknown: as "unset"
  for (const setting of [undefined, null, "x", true]) {
    const ui = { theme: {}, board3DMaterials: mine };
    if (setting !== undefined) ui.board3DMyMaterials = setting;
    expect(normalMaterialTarget(ui), String(setting)).toBe("mine");
    expect(normalMaterialTarget({ ...ui, theme: own })).toBe("theme");
  }
  // The set the Materials dialog edits shows while it is open, whatever
  // the setting
  for (const setting of MY_MATERIALS) {
    for (const theme of [own, {}]) {
      const ui = { theme, board3DMaterials: mine, board3DMyMaterials: setting };
      expect(shownMaterialSet(ui, "mine")).toEqual(mine);
      expect(shownMaterialSet(ui, "theme")).toEqual(
        normalizeMaterialSet(theme.materials)
      );
    }
  }
});

// The old switch, Use My Materials Over the Theme's
// (board3DMaterialsOverTheme), read into the setting once: on, "always";
// off or absent, "unset"; a setting stored already is kept
test("Show My Materials takes the old switch's place", () => {
  expect(myMaterialsSetting(undefined, true)).toBe("always");
  expect(myMaterialsSetting(undefined, false)).toBe("unset");
  expect(myMaterialsSetting(undefined, undefined)).toBe("unset");
  expect(myMaterialsSetting("x", true)).toBe("always");
  for (const setting of MY_MATERIALS) {
    for (const old of [undefined, false, true]) {
      expect(myMaterialsSetting(setting, old)).toBe(setting);
    }
  }
});

test("hasMaterials", () => {
  expect(hasMaterials(emptyMaterialSet())).toBe(false);
  expect(hasMaterials(withSlots([["all", 1, W]]))).toBe(true);
  expect(hasMaterials(withSlots([["capBorder", 1, W]]))).toBe(true);
  expect(hasMaterials(withSlots([["frame", 1, W]]))).toBe(true);
  // With sync on, player 2's slots are hidden and do not count
  const hidden = emptyMaterialSet();
  hidden.players[2].flat = W;
  expect(hasMaterials(hidden)).toBe(false);
  hidden.players.sync = false;
  expect(hasMaterials(hidden)).toBe(true);
});

test("slotSource names where a slot's material comes from", () => {
  const empty = emptyMaterialSet();
  expect(slotSource(empty, "flat", 1)).toBe("default");
  expect(slotSource(empty, "board2", 1)).toBe("default");
  const all = withSlots([["all", 1, W]]);
  expect(slotSource(all, "flat", 1)).toBe("all");
  expect(slotSource(all, "flatEdge", 1)).toBe("all");
  const flat = setSlot(all, "flat", 1, S);
  expect(slotSource(flat, "flatEdge", 1)).toBe("flat");
  expect(slotSource(flat, "flat", 1)).toBe("own");
  expect(slotSource(setSlot(flat, "flat", 1, null), "flat", 1)).toBe("all");
});

test("soundMaterial takes the face, as the scene draws it", () => {
  // A wall is a flat stood on edge: its broad faces are the flat slot in the
  // flat colour, so it sounds as the flat does
  const r = resolveMaterials(
    withSlots([
      ["flat", 1, W],
      ["flatEdge", 1, { ...PIECE, texture: "metal" }],
      ["cap", 1, S],
    ])
  );
  const one = { player: 1, sync: false };
  const alphasOf = (colors) => ({
    flat: slotAlpha(colors, "flat", one),
    special: slotAlpha(colors, "cap", one),
  });

  const opaque = alphasOf({
    player1flat: "#cfd8dc",
    player1special: "#202b59",
  });
  expect(opaque).toEqual({ flat: 1, special: 1 });
  expect(soundMaterial(r, 1, "flat", opaque)).toBe("wood");
  expect(soundMaterial(r, 1, "wall", opaque)).toBe("wood");
  expect(soundMaterial(r, 1, "cap", opaque)).toBe("stone");

  // Flat colour see-through, special opaque: the wall is glass, as the flat
  const flatGlass = alphasOf({
    player1flat: "#cfd8dc80",
    player1special: "#202b59",
  });
  expect(flatGlass.flat).toBeCloseTo(0.502, 3);
  expect(flatGlass.special).toBe(1);
  expect(soundMaterial(r, 1, "flat", flatGlass)).toBe("glass");
  expect(soundMaterial(r, 1, "wall", flatGlass)).toBe("glass");
  expect(soundMaterial(r, 1, "cap", flatGlass)).toBe("stone");

  // Flat colour opaque, special see-through: the wall is wood, as the flat
  const specialGlass = alphasOf({
    player1flat: "#cfd8dc",
    player1special: "#202b5980",
  });
  expect(specialGlass.flat).toBe(1);
  expect(specialGlass.special).toBeCloseTo(0.502, 3);
  expect(soundMaterial(r, 1, "flat", specialGlass)).toBe("wood");
  expect(soundMaterial(r, 1, "wall", specialGlass)).toBe("wood");
  expect(soundMaterial(r, 1, "cap", specialGlass)).toBe("glass");

  // A flat slot saved as Glass falls back to "none" where the flat is opaque
  const e = resolveMaterials(
    normalizeMaterialSet({ players: { 1: { flat: { texture: "glass" } } } })
  );
  expect(soundMaterial(e, 1, "wall", flatGlass)).toBe("glass");
  expect(soundMaterial(e, 1, "wall", specialGlass)).toBe("none");
  expect(soundMaterial(e, 1, "flat", specialGlass)).toBe("none");

  // "wall" is no slot: it has no colours
  for (const options of [undefined, { player: 2, sync: false }]) {
    expect(slotColors("wall", options)).toEqual([]);
    expect(slotAlpha({ player1special: "#202b5980" }, "wall", options)).toBe(1);
    expect(
      slotColorChanges({ player1special: "#202b59" }, "wall", options, 0.5)
    ).toEqual({});
  }
});

test("importing a theme repairs its materials", () => {
  const theme = parseImportedTheme(
    JSON.stringify({
      name: "T",
      colors: { primary: "#fff" },
      materials: { all: { texture: "wood", roughness: 2 } },
    })
  );
  // all keeps only what it sets
  expect(theme.materials.all).toEqual({ texture: "wood", roughness: 1 });
  const bad = parseImportedTheme(
    JSON.stringify({ name: "T", colors: { primary: "#fff" }, materials: "bad" })
  );
  expect(bad).not.toHaveProperty("materials");
});

// Contrast (the stored `pattern`) is wood's one slider: its colour
// variation is no setting of its own (the shader takes it from Contrast,
// packMaterial), and a wood material stored with a Color Variation (its
// Noise as `pattern`) reads as the mean of the two, each as a share of its
// old default (Noise 0.65 a piece's, 0.7 a board's; Color Variation 0.5),
// times wood's Contrast by default (task 21, fix 1); every other texture
// drops it
test("wood's Contrast takes in a stored Color Variation", () => {
  expect(FIELDS).not.toContain("colorVariation");
  for (const texture of ["none", "stone", "wood", "metal"]) {
    expect(textureDefaults(texture)).not.toHaveProperty("colorVariation");
  }
  // (wood's own Contrast, the same for every group: Craig's 0.5 of
  // 2026-11-30)
  for (const group of ["piece", "board", "panel", "frame"]) {
    expect(textureDefaults("wood", group).pattern).toBe(0.5);
  }
  // A material stored with a Color Variation is read at the Contrast wood
  // had by default then, 0.6, so that it draws as it did
  const carried = (noise, variation, old = 0.65) =>
    Math.min(1, (0.6 * (noise / old + variation / 0.5)) / 2);
  const wood = (stored) => normalizeMaterial({ texture: "wood", ...stored });
  // (the old defaults read at the default)
  expect(wood({ pattern: 0.65, colorVariation: 0.5 }).pattern).toBe(0.6);
  expect(
    normalizeMaterial(
      { texture: "wood", pattern: 0.7, colorVariation: 0.5 },
      "board"
    ).pattern
  ).toBe(0.6);
  // (the old tops at 1)
  expect(wood({ pattern: 1, colorVariation: 1 }).pattern).toBe(1);
  for (const [noise, variation] of [
    [0.3, 0.8],
    [0.7, 0.5],
    [0, 0.5],
    [1, 0],
  ]) {
    expect(
      wood({ pattern: noise, colorVariation: variation }).pattern,
      `${noise}, ${variation}`
    ).toBeCloseTo(carried(noise, variation), 6);
  }
  // (no Noise stored: its default's share, 1)
  expect(wood({ colorVariation: 0.9 }).pattern).toBeCloseTo(
    carried(0.65, 0.9),
    6
  );
  expect(wood({ colorVariation: 0.2 }).pattern).toBeCloseTo(
    carried(0.65, 0.2),
    6
  );
  expect(wood({ pattern: 0.4, colorVariation: 2 }).pattern).toBeCloseTo(
    carried(0.4, 1),
    6
  );
  expect(wood({ pattern: 0.4, colorVariation: "x" }).pattern).toBe(0.4);
  expect(wood({ pattern: 0.3, colorVariation: 0.8 })).not.toHaveProperty(
    "colorVariation"
  );
  // (read again, the same: nothing left to carry)
  const once = wood({ pattern: 0.3, colorVariation: 0.8 });
  expect(normalizeMaterial(once)).toEqual(once);
  // Another texture's Contrast is its own, a Color Variation dropped
  for (const texture of ["none", "stone", "metal"]) {
    const read = normalizeMaterial({
      texture,
      pattern: 0.3,
      colorVariation: 0.8,
    });
    expect(read.pattern).toBe(0.3);
    expect(read).not.toHaveProperty("colorVariation");
  }
  // All keeps only what it sets: a Color Variation becomes its Contrast
  // as above (a Noise it does not set counting as its default)
  const all = (stored) => normalizeMaterialSet({ all: stored }).all;
  expect(all({ texture: "wood", colorVariation: 0.8 }).pattern).toBeCloseTo(
    carried(0.65, 0.8),
    6
  );
  // (at its old defaults it reads at the 0.6 wood's Contrast was then,
  // kept on Everything as on a part: fix round 2; a wood Everything with
  // no Color Variation and no Contrast follows today's default, 0.5)
  expect(all({ texture: "wood", colorVariation: 0.5 })).toEqual({
    texture: "wood",
    pattern: 0.6,
  });
  expect(all({ texture: "wood" })).toEqual({ texture: "wood" });
  expect(resolveMaterials({ all: { texture: "wood" } }).board1.pattern).toBe(
    0.5
  );
  expect(
    all({ texture: "wood", pattern: 0.2, colorVariation: 0.6 }).pattern
  ).toBeCloseTo(carried(0.2, 0.6), 6);
  expect(all({ texture: "stone", colorVariation: 0.8 })).toEqual({
    texture: "stone",
  });
  expect(all({ colorVariation: 0.8 })).toEqual({ texture: "none" });
  // A whole set, coded in a theme or backed up: the same, and its wood
  // draws its colour variation from Contrast
  const stored = {
    board: { texture: "wood", pattern: 0.2, colorVariation: 0.9 },
    players: {
      sync: true,
      1: { flat: { texture: "stone", pattern: 0.4, colorVariation: 0.5 } },
    },
  };
  const r = resolveMaterials(stored);
  expect(r.board1.pattern).toBeCloseTo(carried(0.2, 0.9, 0.7), 6);
  expect(r.board1).not.toHaveProperty("colorVariation");
  expect(r.pieces[1].flat.pattern).toBe(0.4);
  expect(JSON.stringify(normalizeMaterialSet(stored))).not.toContain(
    "colorVariation"
  );
});

// What the shader gets for wood at Contrast v: v twice, which it takes
// (by the scene's uWood, the tuning panel's woodShade and woodContrastMax)
// to its colour variation, WOOD_CONTRAST_MAX times v, and its light and
// dark, WOOD_SHADE times that (task 21: Craig's ratio, 0.1, and 1 bold);
// another texture's light and dark is its Contrast, and it has no colour
// variation
test("wood's Contrast packs its colour variation and its light and dark", () => {
  expect(WOOD_SHADE).toBe(0.1);
  expect(WOOD_CONTRAST_MAX).toBe(2.5);
  // (under where a band's chroma would turn through grey)
  expect(WOOD_CONTRAST_MAX * WOOD_VARY_C).toBeLessThan(1);
  [
    [0, 0, 0],
    [0.5, 1.25, 0.125],
    [1, 2.5, 0.25],
  ].forEach(([v, variation, shade]) => {
    const got = woodAmounts(v);
    expect(got.variation, `${v}`).toBeCloseTo(variation, 6);
    expect(got.shade, `${v}`).toBeCloseTo(shade, 6);
  });
  expect(woodAmounts(1, { shade: 0.3, max: 1.5 })).toEqual({
    variation: 1.5,
    shade: expect.closeTo(0.45, 6),
  });
  for (const v of [0, 0.25, 0.5, 0.75, 1]) {
    const wood = packMaterial({ texture: "wood", pattern: v });
    expect(wood.c[1], `wood ${v}`).toBeCloseTo(v, 6);
    expect(wood.a[1], `wood ${v}`).toBeCloseTo(v, 6);
    for (const texture of ["none", "stone", "metal"]) {
      const packed = packMaterial({ texture, pattern: v });
      expect(packed.a[1], `${texture} ${v}`).toBe(v);
      expect(packed.c[1], `${texture} ${v}`).toBe(0);
    }
  }
  // (a Color Variation given beside it is not read)
  expect(
    packMaterial({ texture: "wood", pattern: 0.2, colorVariation: 1 }).c[1]
  ).toBeCloseTo(0.2, 6);
});

// (task 40, task 70) Cavity (`cavity`, 0 to 1) is a relief's: stone's,
// wood's and brushed metal's. It darkens the relief's low places and lifts
// its high ones (textures.js TEXTURE_FRAGMENT, by Bump), kept on those
// textures, clamped, dropped from any other, in a part and in all. Absent,
// it is the texture's own (DEFAULT_CAVITY: 0.5); 0 is kept as any number
// is, and written out where the default is another, so that a part at 0
// stays at 0. The shader gets it in d[0]: 0 for any other texture and for
// glass.
test("Cavity is a relief's: stone's, wood's and metal's", () => {
  expect(FIELDS).not.toContain("cavity");
  expect(RELIEF_FIELDS).toEqual(["cavity"]);
  expect(RELIEF_TEXTURES).toEqual(["stone", "wood", "metal"]);
  for (const texture of RELIEF_TEXTURES) {
    const at = DEFAULT_CAVITY[texture];
    expect(at, texture).toBeGreaterThan(0);
    expect(normalizeMaterial({ texture, cavity: 0.4 }).cavity).toBe(0.4);
    expect(normalizeMaterial({ texture, cavity: 2 }).cavity).toBe(1);
    expect(normalizeMaterial({ texture, cavity: -1 }).cavity).toBe(0);
    // (0 kept: not the default)
    expect(normalizeMaterial({ texture, cavity: 0 }).cavity).toBe(0);
    for (const cavity of ["x", null, undefined]) {
      expect(
        normalizeMaterial({ texture, cavity }).cavity,
        `${texture} ${cavity}`
      ).toBe(at);
    }
    // (its look's own, in every group)
    for (const group of ["piece", "board", "panel", "frame"]) {
      expect(textureDefaults(texture, group).cavity, group).toBe(at);
    }
  }
  expect(textureDefaults("none")).not.toHaveProperty("cavity");
  for (const texture of ["none", undefined]) {
    expect(
      normalizeMaterial({ texture, cavity: 0.5 }),
      String(texture)
    ).not.toHaveProperty("cavity");
  }
  // (all's: only on a relief, as a part's, and only what it sets, 0 too)
  const set = normalizeMaterialSet({
    all: { texture: "wood", cavity: 0.3 },
    board: { texture: "stone" },
    frame: { texture: "wood", cavity: 0 },
    panel: { texture: "none", cavity: 0.4 },
    players: { sync: true, 1: { cap: { texture: "metal", cavity: 1 } } },
  });
  expect(set.all).toEqual({ texture: "wood", cavity: 0.3 });
  expect(set.board.cavity).toBe(DEFAULT_CAVITY.stone);
  expect(set.frame.cavity).toBe(0);
  expect(set.panel).not.toHaveProperty("cavity");
  expect(set.players[1].cap.cavity).toBe(1);
  expect(
    normalizeMaterialSet({ all: { texture: "none", cavity: 1 } }).all
  ).toEqual({ texture: "none" });
  expect(
    normalizeMaterialSet({ all: { texture: "stone", cavity: 0 } }).all
  ).toEqual({ texture: "stone", cavity: 0 });
  expect(normalizeMaterialSet({ all: { texture: "stone" } }).all).toEqual({
    texture: "stone",
  });
  const r = resolveMaterials(set);
  expect(r.pieces[1].flat.cavity).toBe(0.3);
  expect(r.pieces[1].cap.cavity).toBe(1);
  expect(r.board1.cavity).toBe(DEFAULT_CAVITY.stone);
  expect(r.panel).not.toHaveProperty("cavity");
  expect(r.frame.cavity).toBe(0);
  // (a part taking all's with none set: its texture's own)
  expect(
    resolveMaterials({ all: { texture: "metal" } }).pieces[1].flat.cavity
  ).toBe(DEFAULT_CAVITY.metal);
  // Written out and read back: the default left out, 0 written
  const min = minimizeMaterialSet(set);
  expect(min.board).toEqual({ texture: "stone" });
  expect(min.frame.cavity).toBe(0);
  expect(min.all).toEqual({ texture: "wood", cavity: 0.3 });
  expect(normalizeMaterialSet(min)).toEqual(set);
  expect(
    minimizeMaterialSet({ board: { texture: "wood", cavity: 0 } }).board
  ).toEqual({ texture: "wood", cavity: 0 });
  expect(
    normalizeMaterialSet(
      JSON.parse(
        JSON.stringify(
          minimizeMaterialSet({ board: { texture: "wood", cavity: 0 } })
        )
      )
    ).board.cavity
  ).toBe(0);
  // What the shader gets
  for (const texture of RELIEF_TEXTURES) {
    expect(packMaterial({ texture, cavity: 0.6 }).d, texture).toEqual([
      0.6, 0, 0, 0,
    ]);
    expect(packMaterial({ texture, cavity: 0 }).d, texture).toEqual([
      0, 0, 0, 0,
    ]);
    expect(packMaterial({ texture }).d, texture).toEqual([
      DEFAULT_CAVITY[texture],
      0,
      0,
      0,
    ]);
  }
  expect(packMaterial({ texture: "none", cavity: 0.6 }).d).toEqual([
    0, 0, 0, 0,
  ]);
  // (glass: dropped, and none in the shader, at every tier's way of
  // drawing it)
  const glass = slotLook({ texture: "wood", cavity: 0.6 }, 0.5);
  expect(glass.texture).toBe("glass");
  expect(glass).not.toHaveProperty("cavity");
  for (const options of [{}, { lowGlass: true }]) {
    expect(
      packMaterial({ texture: "glass", cavity: 0.6 }, options).d,
      JSON.stringify(options)
    ).toEqual([0, 0, 0, 0]);
  }
  // (and kept on a relief part drawn opaque, 0 among them)
  expect(slotLook({ texture: "wood", cavity: 0.6 }, 1).cavity).toBe(0.6);
  expect(slotLook({ texture: "stone", cavity: 0 }, 1).cavity).toBe(0);
});

// Metalness is no setting: Metal is metal and every other texture
// is not, decided by the texture alone (the shader's number, packMaterial's
// b[1], from textureMetalness). A stored metalness, on any material, in a
// slot or in all, is dropped on read without error, and never written.
test("Metalness follows the texture: metal for Metal alone", () => {
  expect(FIELDS).not.toContain("metalness");
  for (const texture of TEXTURES) {
    for (const group of ["piece", "board", "panel", "frame"]) {
      expect(
        textureDefaults(texture, group),
        `${texture} ${group}`
      ).not.toHaveProperty("metalness");
    }
    expect(textureMetalness(texture), texture).toBe(
      texture === "metal" ? 1 : 0
    );
  }
  expect(textureMetalness("glass")).toBe(0);
  expect(textureMetalness(undefined)).toBe(0);
  // Metal saved at 0.3 is fully metal; Wood saved at 1 is not
  const metal = normalizeMaterial({ texture: "metal", metalness: 0.3 });
  const wood = normalizeMaterial({ texture: "wood", metalness: 1 });
  expect(metal).not.toHaveProperty("metalness");
  expect(wood).not.toHaveProperty("metalness");
  expect(metal).toEqual(normalizeMaterial({ texture: "metal" }));
  expect(wood).toEqual(normalizeMaterial({ texture: "wood" }));
  for (const [texture, metalness] of [
    ["none", 0],
    ["stone", 0],
    ["wood", 0],
    ["metal", 1],
  ]) {
    for (const stored of [0, 0.3, 1]) {
      const look = slotLook(
        normalizeMaterial({ texture, metalness: stored }),
        1
      );
      expect(packMaterial(look).b[1], `${texture} at ${stored}`).toBe(
        metalness
      );
    }
    // (on the board's squares too)
    const board = normalizeMaterial({ texture }, "board");
    expect(packMaterial(slotLook(board, 1)).b[1], texture).toBe(metalness);
  }
  // Glass, as before: no metalness, whatever the texture under it
  expect(packMaterial(slotLook(metal, 0.5)).b[1]).toBe(0);
  expect(packMaterial(slotLook(metal, 0.5), { lowGlass: true }).b[1]).toBe(0);
  // In all, in a set, from a theme's code or a backup: dropped, and never
  // written out
  expect(
    normalizeMaterialSet({ all: { texture: "stone", metalness: 1 } }).all
  ).toEqual({ texture: "stone" });
  const stored = {
    all: { metalness: 1 },
    frame: { texture: "metal", metalness: 0.2 },
    players: { sync: true, 1: { cap: { texture: "wood", metalness: 1 } } },
  };
  expect(JSON.stringify(normalizeMaterialSet(stored))).not.toContain(
    "metalness"
  );
  const theme = parseImportedTheme(
    JSON.stringify({
      name: "Metal",
      colors: { primary: "#336699", secondary: "#996633" },
      materials: stored,
    })
  );
  expect(JSON.stringify(theme.materials)).not.toContain("metalness");
});

// (final m12) The editor's rule for a part's material is the scene's
test("slotMaterial is the material resolveMaterials draws", () => {
  const set = normalizeMaterialSet({
    all: { texture: "wood", roughness: 0.3 },
    frame: { texture: "metal" },
    players: {
      sync: false,
      1: { flat: { texture: "stone" } },
      2: { cap: { texture: "metal", sheen: 0.5 } },
    },
  });
  const resolved = resolveMaterials(set);
  [1, 2].forEach((player) =>
    PIECE_SLOTS.forEach((slot) =>
      expect(slotMaterial(set, slot, player), `${slot}:${player}`).toEqual(
        resolved.pieces[player][slot]
      )
    )
  );
  ["board1", "board2", "panel", "frame"].forEach((slot) =>
    expect(slotMaterial(set, slot), slot).toEqual(resolved[slot])
  );
});

// (task 12) Scale Y and Z: whole in a slot, "as Scale" (null) unless set
const theme = () =>
  parseImportedTheme(
    JSON.stringify({
      name: "T",
      colors: { primary: "#fff" },
      materials: {
        board2: { texture: "wood", scaleY: 0.7, scaleZ: 0.2 },
      },
    })
  ).materials;
test("Scale Y and Z are stored as the other fields", () => {
  for (const texture of ["none", "stone", "wood"]) {
    expect(textureDefaults(texture).scaleY).toBeNull();
    expect(textureDefaults(texture).scaleZ).toBeNull();
  }
  // Scale Y and Z: a number clamped, else null (as Scale)
  for (const field of ["scaleY", "scaleZ"]) {
    expect(normalizeMaterial({ texture: "wood", [field]: 0.2 })[field]).toBe(
      0.2
    );
    expect(normalizeMaterial({ texture: "wood", [field]: 3 })[field]).toBe(1);
    expect(normalizeMaterial({ texture: "wood", [field]: -1 })[field]).toBe(0);
    for (const value of [null, undefined, "0.2", NaN, {}]) {
      expect(
        normalizeMaterial({ texture: "wood", [field]: value })[field]
      ).toBeNull();
    }
  }
  // Scale Y alone (as this task's first round stored it): Z reads as Scale
  const yAlone = normalizeMaterial({
    texture: "metal",
    scale: 0.3,
    scaleY: 0.8,
  });
  expect(yAlone.scaleZ).toBeNull();
  expect(packMaterial(yAlone).c).toEqual([
    patternScale(0.3, "metal"),
    0,
    patternScale(0.8, "metal"),
    patternScale(0.3, "metal"),
  ]);
  // Linked: the three one
  const linked = packMaterial(
    normalizeMaterial({ texture: "wood", scale: 0.3 })
  );
  expect(linked.c[2]).toBe(linked.c[0]);
  expect(linked.c[3]).toBe(linked.c[0]);

  // A material saved before them: Alternating, linked
  const old = normalizeMaterialSet({
    board: { texture: "wood", scale: 0.3 },
    players: { 1: { flat: { texture: "metal" } } },
  });
  expect(resolveMaterials(old).board1).toMatchObject({
    scale: 0.3,
    scaleY: null,
    scaleZ: null,
    layout: "alternating",
  });

  // Scale Y and Z are every slot's, as Scale is; all keeps them
  const apart = { texture: "wood", scaleY: 0.25, scaleZ: 0.75 };
  const set = normalizeMaterialSet({
    all: apart,
    panel: apart,
    frame: apart,
    players: { sync: false, 1: { flat: apart } },
  });
  for (const slot of ["panel", "frame"]) {
    expect(set[slot].scaleZ, slot).toBe(0.75);
  }
  expect(set.players[1].flat.scaleY).toBe(0.25);
  expect(set.all).toEqual(apart);
  for (const slot of [...BOARD_SLOTS, "flat", "cap"]) {
    const edited = setSlot(emptyMaterialSet(), slot, 1, apart);
    const own = BOARD_SLOTS.includes(slot)
      ? edited[slot]
      : edited.players[1][slot];
    expect(own.scaleZ, slot).toBe(0.75);
  }
  const resolved = resolveMaterials(
    withSlots([["all", 1, { texture: "wood", scaleZ: 0.1 }]])
  );
  expect(resolved.frame.scaleZ).toBe(0.1);
  expect(resolved.pieces[1].flat.scaleZ).toBe(0.1);
  expect(theme().board2).toMatchObject({ scaleY: 0.7, scaleZ: 0.2 });
});

// (task 25) How the board's squares lay their pattern: Layout, Angle,
// Rings and Ring Angle, each a field of its own, in place of the seven
// Orientations, which read through this table (and are never written
// again)
const READ = {
  seamlessHorizontal: ["seamless", 0, 0, 0],
  seamless: ["seamless", 0, 0, 0],
  seamlessVertical: ["seamless", 90, 0, 0],
  horizontal: ["each", 0, 0, 0],
  vertical: ["each", 90, 0, 0],
  alternating: ["alternating", 0, 0, 0],
  diagonal: ["each", 45, 0, 0],
  framedDiagonal: ["each", 45, 1, 0],
};
const laid = ([layout, angle, rings, ringAngle]) => ({
  layout,
  angle,
  rings,
  ringAngle,
});
test("Layout, Angle, Rings and Ring Angle lay the squares, and old Orientations read as them", () => {
  expect(LAYOUTS).toEqual(["seamless", "each", "alternating"]);
  expect(LAYING_FIELDS).toEqual(["layout", "angle", "rings", "ringAngle"]);
  expect(ORIENTED_SLOTS).toEqual(["board", "board1", "board2"]);
  for (const texture of ["none", "stone", "wood", "metal"]) {
    for (const group of ["piece", "board", "panel"]) {
      expect(
        pick(textureDefaults(texture, group), LAYING_FIELDS),
        `${texture} ${group}`
      ).toEqual(laid(["alternating", 0, 0, 0]));
    }
  }
  const board = (input) => normalizeMaterialSet({ board: input }).board;
  // The table, through a slot and through normalizeMaterial; missing:
  // Alternating
  for (const [orientation, want] of Object.entries(READ)) {
    for (const read of [
      board({ texture: "wood", orientation }),
      normalizeMaterial({ texture: "wood", orientation }),
    ]) {
      expect(pick(read, LAYING_FIELDS), orientation).toEqual(laid(want));
      expect(read, orientation).not.toHaveProperty("orientation");
    }
  }
  for (const orientation of ["random", "aligned", "rails", "", 3, null, {}]) {
    expect(
      pick(board({ texture: "wood", orientation }), LAYING_FIELDS),
      String(orientation)
    ).toEqual(laid(["alternating", 0, 0, 0]));
  }
  expect(pick(board({ texture: "wood" }), LAYING_FIELDS)).toEqual(
    laid(["alternating", 0, 0, 0])
  );
  // None has no pattern to lay, but keeps its way of laying one, as a
  // piece's Border is kept: a texture chosen again lays it as before (fix
  // round 1). It draws as the default (drawnLaying).
  const none = board({
    texture: "none",
    layout: "seamless",
    angle: 30,
    rings: 2,
  });
  expect(pick(none, LAYING_FIELDS)).toEqual(laid(["seamless", 30, 2, 0]));
  expect(
    pick(board({ texture: "none", orientation: "diagonal" }), LAYING_FIELDS)
  ).toEqual(laid(READ.diagonal));
  expect(drawnLaying(none)).toEqual(laid(["alternating", 0, 0, 0]));
  expect(drawnLaying({ ...none, texture: "wood" })).toEqual(
    laid(["seamless", 30, 2, 0])
  );
  expect(
    pick(
      setSlot(emptyMaterialSet(), "board", 1, { ...none, texture: "wood" })
        .board,
      LAYING_FIELDS
    )
  ).toEqual(laid(["seamless", 30, 2, 0]));
  // The new fields win over an old Orientation stored beside them
  expect(
    pick(
      board({
        texture: "wood",
        orientation: "framedDiagonal",
        layout: "each",
        angle: 30,
      }),
      LAYING_FIELDS
    )
  ).toEqual(laid(["each", 30, 0, 0]));
  // Each layout kept; any other Alternating
  for (const layout of LAYOUTS) {
    expect(board({ texture: "wood", layout }).layout).toBe(layout);
  }
  for (const layout of ["rails", "Seamless", "", 1, null]) {
    expect(board({ texture: "wood", layout }).layout, String(layout)).toBe(
      "alternating"
    );
  }
  // Angles: 0 to 165 in steps of 15, a number outside snapped to the
  // nearest 15 and taken modulo 180; anything else 0
  for (const field of ["angle", "ringAngle"]) {
    for (const [value, want] of [
      [0, 0],
      [15, 15],
      [165, 165],
      [20, 15],
      [23, 30],
      [172, 165],
      [176, 0],
      [180, 0],
      [195, 15],
      [-15, 165],
      [-100, 75],
      [405, 45],
      ["45", 0],
      [NaN, 0],
      [null, 0],
    ]) {
      expect(
        board({ texture: "wood", layout: "each", [field]: value })[field],
        `${field} ${value}`
      ).toBe(want);
    }
  }
  // Rings: an integer, 0 to 4
  for (const [value, want] of [
    [0, 0],
    [1, 1],
    [4, 4],
    [2.4, 2],
    [2.6, 3],
    [9, 4],
    [-1, 0],
    ["2", 0],
    [null, 0],
  ]) {
    expect(
      board({ texture: "wood", layout: "each", rings: value }).rings,
      String(value)
    ).toBe(want);
  }
  // A material written holds the four and no Orientation: an edit, a set,
  // a theme's code
  const edited = setSlot(emptyMaterialSet(), "board1", 1, {
    texture: "wood",
    orientation: "vertical",
  });
  expect(edited.board1).not.toHaveProperty("orientation");
  expect(pick(edited.board1, LAYING_FIELDS)).toEqual(laid(READ.vertical));
  const theme = parseImportedTheme(
    JSON.stringify({
      name: "T",
      colors: { primary: "#fff" },
      materials: {
        board2: { texture: "wood", orientation: "framedDiagonal" },
        board1: { texture: "wood", layout: "seamless", angle: 135, rings: 2 },
        frame: { texture: "wood", orientation: "seamlessVertical" },
      },
    })
  );
  expect(theme.materials.board2).not.toHaveProperty("orientation");
  expect(pick(theme.materials.board2, LAYING_FIELDS)).toEqual(
    laid(READ.framedDiagonal)
  );
  expect(pick(theme.materials.board1, LAYING_FIELDS)).toEqual(
    laid(["seamless", 135, 2, 0])
  );
  expect(theme.materials.frame).toMatchObject({
    layout: "seamless",
    angle: 90,
  });
  expect(theme.materials.frame).not.toHaveProperty("orientation");
  // Only the squares' slots lay their pattern so: every other slot (but
  // the frame: below) keeps the defaults; all holds none
  const ringed = { texture: "wood", layout: "each", angle: 45, rings: 2 };
  const set = normalizeMaterialSet({
    all: ringed,
    board: ringed,
    board1: ringed,
    board2: ringed,
    panel: ringed,
    players: { sync: false, 1: { flat: ringed }, 2: { cap: ringed } },
  });
  for (const slot of ORIENTED_SLOTS) {
    expect(pick(set[slot], LAYING_FIELDS), slot).toEqual(
      laid(["each", 45, 2, 0])
    );
  }
  for (const material of [set.panel, set.players[1].flat, set.players[2].cap]) {
    expect(pick(material, LAYING_FIELDS)).toEqual(
      laid(["alternating", 0, 0, 0])
    );
  }
  expect(set.all).toEqual({ texture: "wood" });
  // The squares draw their slot's, as looked
  const resolved = resolveMaterials({ board2: ringed });
  expect(resolved.board2).toMatchObject({ layout: "each", rings: 2 });
  expect(slotLook(resolved.board2, 1)).toMatchObject({
    layout: "each",
    angle: 45,
    rings: 2,
  });
  expect(isSeamless("seamless")).toBe(true);
  expect(isSeamless("each")).toBe(false);
});

// (task 25) Where each square's pattern runs, by the ring rule: degrees
// modulo 180, from the files' way toward the ranks', of squarePattern's
// angle
const degreesOf = ({ angle }) =>
  Math.round((((angle * 180) / Math.PI) % 180) + 180) % 180;
const patternAt = (laying, size) => {
  const out = {};
  for (let rank = 0; rank < size; rank++) {
    for (let file = 0; file < size; file++) {
      out[`${file},${rank}`] = squarePattern(laying, file, rank, size);
    }
  }
  return out;
};
test("the ring rule lays each square's pattern", () => {
  for (const size of [3, 5, 6, 8]) {
    const last = size - 1;
    for (const rings of [0, 1, 2, 4]) {
      for (const ringAngle of [0, 45, 90]) {
        for (const layout of ["each", "alternating", "seamless"]) {
          const angle = 30;
          const laying = { layout, angle, rings, ringAngle };
          const drawn = Math.min(rings, Math.ceil(size / 2));
          Object.entries(patternAt(laying, size)).forEach(([at, got]) => {
            const [file, rank] = at.split(",").map(Number);
            const what = `${size}×${size} ${JSON.stringify(laying)} ${at}`;
            const k = Math.min(file, rank, last - file, last - rank);
            const centre = size % 2 === 1 && k === last / 2;
            let want;
            let seamless = layout === "seamless";
            if (k < drawn && !centre) {
              const across = rank === k || rank === last - k;
              const along = file === k || file === last - k;
              if (across && along) {
                // (corners across the corner: "\" bottom left and top
                // right, "/" the others)
                const backslash =
                  (rank === k && file === k) ||
                  (rank === last - k && file === last - k);
                want = (backslash ? 135 : 45) + ringAngle;
                seamless = false;
              } else {
                want = (across ? 0 : 90) + ringAngle;
              }
              // (a ring square's scales go with its pattern: none on the
              // board's axes)
              expect(got.boardAngle, what).toBe(0);
            } else {
              want =
                angle +
                (layout === "alternating" && (file + rank) % 2 ? 90 : 0);
              expect(got.boardAngle, what).toBe(seamless ? got.angle : 0);
            }
            expect(degreesOf(got), what).toBe(want % 180);
            expect(got.seamless, what).toBe(seamless);
            // (within (−90°, 90°], as the old orientations drew theirs)
            expect(got.angle, what).toBeGreaterThan(-Math.PI / 2);
            expect(got.angle, what).toBeLessThanOrEqual(Math.PI / 2);
          });
        }
      }
    }
  }
  // By name: on a 6×6 at Rings 2, Ring Angle 0, each square at 45°: the
  // second ring's bottom side along the files, its left up the ranks, its
  // corners across them; the inside's 2×2 at 45°
  const six = patternAt({ layout: "each", angle: 45, rings: 2 }, 6);
  const at = (file, rank) => degreesOf(six[`${file},${rank}`]);
  expect([at(2, 1), at(3, 1), at(1, 2), at(4, 3)]).toEqual([0, 0, 90, 90]);
  expect([at(1, 1), at(4, 4), at(4, 1), at(1, 4)]).toEqual([135, 135, 45, 45]);
  expect([at(2, 2), at(3, 3), at(2, 3)]).toEqual([45, 45, 45]);
  // The innermost ring of an even board is its 2×2, all corners: on a 6×6
  // at All, c3 and d4 "\", d3 and c4 "/"
  const all = patternAt({ layout: "each", rings: 4 }, 6);
  expect(
    ["2,2", "3,3", "3,2", "2,3"].map((key) => degreesOf(all[key]))
  ).toEqual([135, 135, 45, 45]);
  // The centre of an odd board follows the inside at any Rings
  for (const size of [3, 5]) {
    const middle = (size - 1) / 2;
    const got = patternAt({ layout: "each", angle: 60, rings: 4 }, size)[
      `${middle},${middle}`
    ];
    expect(degreesOf(got), String(size)).toBe(60);
  }
  // Ring Angle 90: a bottom side's square up the ranks; 45 on a left side
  const turned = patternAt({ layout: "each", rings: 1, ringAngle: 90 }, 6);
  expect(degreesOf(turned["2,0"])).toBe(90);
  expect(degreesOf(turned["0,2"])).toBe(0);
  // Alternating at 45: 45 and 135 by parity
  const alternating = patternAt({ layout: "alternating", angle: 45 }, 6);
  expect(degreesOf(alternating["0,0"])).toBe(45);
  expect(degreesOf(alternating["1,0"])).toBe(135);
  expect(degreesOf(alternating["1,1"])).toBe(45);
  // The old orientations' angles, exactly (the binding: as BASE drew
  // them): a corner "\" is −π/4, not 3π/4
  const framed = patternAt({ layout: "each", angle: 45, rings: 1 }, 6);
  expect(framed["0,0"].angle).toBe(-Math.PI / 4);
  expect(framed["5,0"].angle).toBe(Math.PI / 4);
  expect(framed["2,0"].angle).toBe(0);
  expect(framed["0,2"].angle).toBe(Math.PI / 2);
  expect(framed["2,2"].angle).toBe(Math.PI / 4);
  // and none given: Alternating at 0
  expect(squarePattern(null, 1, 0, 6)).toEqual({
    angle: Math.PI / 2,
    seamless: false,
    boardAngle: 0,
  });
});

// (task 24) Metal's and stone's own looks, Craig's: a metal board brushed
// along each square's pattern (Scale X 0.95), coarse across it (Scale Y
// 0.1); polished metal pieces. A texture's look gives numbers alone (Craig,
// 2026-11-29: "no material should change settings like those"): never a
// piece's Border, never how the board lays its pattern. What a part given
// the texture starts from, and what a stored material of it lacks of its
// numbers
test("metal's and stone's own looks", () => {
  expect(textureDefaults("metal", "board")).toEqual({
    ...PIECE,
    texture: "metal",
    cavity: DEFAULT_CAVITY.metal,
    pattern: 0.05,
    scale: 0.95,
    scaleY: 0.1,
    scaleZ: 1,
    uniqueness: 0.3,
    roughness: 0.35,
    sheen: 0,
    clearcoat: 0.4,
    bump: 0.1,
  });
  expect(textureDefaults("metal", "piece")).toEqual({
    ...PIECE,
    texture: "metal",
    cavity: DEFAULT_CAVITY.metal,
    roughness: 0.1,
    sheen: 0.6,
    clearcoat: 0.25,
    bump: 0.05,
  });
  // (Craig's default stone pieces, 2026-11-30: no border of their own;
  // their sheen 0.05 since 2026-12-02, task 31; 0.1 since task 36 halved
  // what a Sheen draws, textures.js SHEEN_MAX)
  expect(textureDefaults("stone", "piece")).toEqual({
    ...PIECE,
    texture: "stone",
    cavity: DEFAULT_CAVITY.stone,
    uniqueness: 1,
    roughness: 0.3,
    sheen: 0.1,
    clearcoat: 0,
    bump: 0.5,
  });
  // (no look holds a border or a way of laying its pattern)
  for (const [texture, looks] of Object.entries(TEXTURE_LOOKS)) {
    for (const [group, look] of Object.entries(looks)) {
      expect(look, `${texture} ${group}`).not.toHaveProperty("border");
      expect(look, `${texture} ${group}`).not.toHaveProperty("orientation");
      LAYING_FIELDS.forEach((field) =>
        expect(look, `${texture} ${group}`).not.toHaveProperty(field)
      );
    }
  }
  // (the panel's and frame's metal, and stone's board, panel and frame, as
  // they were)
  expect(textureDefaults("metal", "panel")).toEqual({
    ...PIECE,
    texture: "metal",
    cavity: DEFAULT_CAVITY.metal,
    roughness: 0.5,
    pattern: 0.4,
  });
  expect(textureDefaults("metal", "frame")).toEqual({
    ...PIECE,
    texture: "metal",
    cavity: DEFAULT_CAVITY.metal,
    roughness: 0.4,
    layout: "seamless",
  });
  expect(textureDefaults("stone", "board")).toEqual({
    ...PIECE,
    texture: "stone",
    cavity: DEFAULT_CAVITY.stone,
    roughness: 0.6,
    bump: 0.4,
  });
  // A stored metal board lacking numbers takes them from the look; its
  // Scale Y and Z, stored as null (as Scale), and how it lays its
  // pattern, stay
  const stored = normalizeMaterialSet({
    board: { texture: "metal", scaleY: null, layout: "each", angle: 45 },
    players: { 1: { flat: { texture: "stone" } } },
  });
  expect(stored.board).toMatchObject({
    pattern: 0.05,
    scale: 0.95,
    scaleY: null,
    scaleZ: null,
    roughness: 0.35,
    layout: "each",
    angle: 45,
  });
  // (and a stone flat stored without a border keeps Ring)
  expect(stored.players[1].flat.border).toBe("ring");
  // Everything in metal: each part its own kind's look
  const all = resolveMaterials({ all: { texture: "metal" } });
  expect(all.board1).toEqual(textureDefaults("metal", "board"));
  expect(all.pieces[1].flat).toEqual(textureDefaults("metal", "piece"));
  // Everything in stone: the pieces keep Ring
  const stone = resolveMaterials({ all: { texture: "stone" } });
  expect(stone.pieces[1].flat.border).toBe("ring");
  expect(stone.pieces[2].cap.border).toBe("ring");
  expect(stone.board1.border).toBe("ring");
});

// (task 24, task 25) The frame's own Layout: Along the Rails (each rail
// its own pattern, along it), or One Piece over the whole frame at its
// Angle (task 47: the default, and what any other stored value reads as);
// the old Seamless Horizontal and Seamless Vertical read as One Piece at 0
// and 90, the old Rails as Along the Rails. It holds no rings.
test("the frame lays its pattern One Piece at an angle, or along its rails", () => {
  expect(FRAME_LAYOUTS).toEqual(["rails", "seamless"]);
  expect(DEFAULTS.frame).toMatchObject({ layout: "seamless", angle: 0 });
  for (const texture of ["none", "stone", "wood", "metal"]) {
    expect(textureDefaults(texture, "frame").layout, texture).toBe("seamless");
  }
  const frameOf = (input) => {
    const frame = normalizeMaterialSet({ frame: input }).frame;
    expect(frame).not.toHaveProperty("orientation");
    expect(frame).toMatchObject({ rings: 0, ringAngle: 0 });
    return pick(frame, ["layout", "angle"]);
  };
  // The old values
  for (const [orientation, want] of [
    ["rails", { layout: "rails", angle: 0 }],
    ["seamlessHorizontal", { layout: "seamless", angle: 0 }],
    ["seamlessVertical", { layout: "seamless", angle: 90 }],
  ]) {
    expect(frameOf({ texture: "wood", orientation }), orientation).toEqual(
      want
    );
  }
  // Every frame stored before (Alternating, unread) and anything else: One
  // Piece, the default since task 47, as a frame that states no way of
  // laying its own (Seamless, before it was two, was the squares' alone: a
  // frame never held it)
  for (const orientation of [
    "alternating",
    "horizontal",
    "vertical",
    "diagonal",
    "framedDiagonal",
    "seamless",
    "random",
    "",
    null,
    undefined,
    3,
  ]) {
    expect(
      frameOf({ texture: "wood", orientation }),
      String(orientation)
    ).toEqual({ layout: "seamless", angle: 0 });
  }
  // The new fields: its two layouts, an angle as the squares' (snapped);
  // the squares' own layouts and rings are not the frame's
  expect(frameOf({ texture: "wood", layout: "seamless", angle: 50 })).toEqual({
    layout: "seamless",
    angle: 45,
  });
  for (const layout of ["each", "alternating", "x"]) {
    expect(frameOf({ texture: "wood", layout }).layout, layout).toBe(
      "seamless"
    );
  }
  // and Along the Rails kept where it is stated
  for (const angle of [0, 30]) {
    expect(frameOf({ texture: "wood", layout: "rails", angle })).toEqual({
      layout: "rails",
      angle,
    });
  }
  frameOf({ texture: "wood", layout: "seamless", rings: 3, ringAngle: 30 });
  // (None has no pattern to lay: it keeps its layout and angle, and draws
  // the default, One Piece at 0)
  expect(frameOf({ texture: "none", layout: "rails", angle: 30 })).toEqual({
    layout: "rails",
    angle: 30,
  });
  expect(
    drawnLaying(
      normalizeMaterialSet({
        frame: { texture: "none", layout: "rails", angle: 30 },
      }).frame,
      true
    )
  ).toEqual({ layout: "seamless", angle: 0, rings: 0, ringAngle: 0 });
  // Only the frame's: no other slot holds Along the Rails
  const rails = { texture: "wood", layout: "rails" };
  const set = normalizeMaterialSet({
    board: rails,
    board1: rails,
    panel: rails,
    players: { 1: { flat: rails } },
  });
  expect(set.board.layout).toBe("alternating");
  expect(set.board1.layout).toBe("alternating");
  expect(set.panel.layout).toBe("alternating");
  expect(set.players[1].flat.layout).toBe("alternating");
  // Resolved: its own, or One Piece from all
  expect(resolveMaterials({ all: { texture: "wood" } }).frame.layout).toBe(
    "seamless"
  );
  expect(
    resolveMaterials({
      frame: { texture: "metal", layout: "seamless", angle: 135 },
    }).frame
  ).toMatchObject({ layout: "seamless", angle: 135 });
  // As it is drawn
  expect(
    slotLook({ texture: "wood", layout: "seamless", angle: 90 }, 1)
  ).toMatchObject({ layout: "seamless", angle: 90 });
  expect(slotLook({ texture: "wood", layout: "rails" }, 1).layout).toBe(
    "rails"
  );
  // One material everywhere, the frame One Piece at 0, is Everything's
  // alone; a frame along its rails, or One Piece at another angle, is not
  // all's to hold
  const wood = textureDefaults("wood");
  const pieces = {};
  PIECE_SLOTS.forEach((slot) => (pieces[slot] = wood));
  const everywhere = {
    board: wood,
    panel: wood,
    frame: wood,
    players: { 1: pieces },
  };
  expect(collapse(everywhere).all).toMatchObject({ texture: "wood" });
  expect(collapse(everywhere).frame).toBeNull();
  expect(
    collapse({
      ...everywhere,
      frame: { ...wood, layout: "seamless", angle: 90 },
    }).frame
  ).toMatchObject({ layout: "seamless", angle: 90 });
  expect(
    collapse({ ...everywhere, frame: { ...wood, layout: "rails" } }).frame
  ).toMatchObject({ layout: "rails", angle: 0 });
  // (a board One Piece beside it is the board's own, never all's)
  expect(
    collapse({ ...everywhere, board: { ...wood, layout: "seamless" } }).board
  ).toMatchObject({ layout: "seamless" });
});

// (task 24 review, Minor 3) Everything holds no way of laying a pattern
// and drops a Scale Y or Z left as Scale, while a texture's look may give
// them (metal's board): a set collapses into Everything's alone only when
// that draws every part as before. All metal, alike in every number, the
// board Alternating with Scale Y and Z as Scale: metal's board look gives
// its own Scale Y and Z, so it stays as it is
test("parts collapse into Everything's only when that draws them the same", () => {
  const metal = { ...textureDefaults("metal", "piece") };
  const pieces = {};
  PIECE_SLOTS.forEach((slot) => (pieces[slot] = metal));
  const set = {
    board: { ...metal, layout: "alternating" },
    panel: metal,
    frame: metal,
    players: { 1: pieces },
  };
  expect(set.board.scaleY).toBeNull();
  const collapsed = collapse(set);
  expect(collapsed.all).toBeNull();
  expect(resolveMaterials(collapsed)).toEqual(resolveMaterials(set));
  // (wood, whose looks give no scales: Everything's)
  const wood = { ...textureDefaults("wood") };
  const woods = {};
  PIECE_SLOTS.forEach((slot) => (woods[slot] = wood));
  const both = collapse({
    board: wood,
    panel: wood,
    frame: wood,
    players: { 1: woods },
  });
  expect(both.all).toMatchObject({ texture: "wood" });
  expect(both.board).toBeNull();
});

// Every number of wood's own look, a piece's, written out: so that every
// part, board and frame included, takes the same from Everything
const same0 = () => ({ ...textureDefaults("wood") });

// (task 15) A piece's border is its material's: Ring, Edge or None (Ring by
// default), held by Everything, Flats and Capstones, inherited as the other
// fields, and dropped where it does not belong
test("Border is the pieces' own field, inherited and dropped elsewhere", () => {
  expect(BORDERS).toEqual(["ring", "edge", "none"]);
  expect(BORDERED_SLOTS).toEqual(["all", "flat", "cap"]);
  for (const texture of ["none", "stone", "wood", "metal"]) {
    expect(textureDefaults(texture).border).toBe("ring");
  }
  for (const border of BORDERS) {
    expect(normalizeMaterial({ texture: "wood", border }).border).toBe(border);
    // (on any texture, None and Glass too: a border is drawn on any piece)
    expect(normalizeMaterial({ border }).border).toBe(border);
  }
  for (const junk of ["Ring", "", 3, null, undefined, {}, true, false]) {
    expect(normalizeMaterial({ border: junk }).border).toBe("ring");
  }
  // all keeps it only when it sets one
  expect(normalizeMaterialSet({ all: { border: "edge" } }).all).toEqual({
    texture: "none",
    border: "edge",
  });
  expect(normalizeMaterialSet({ all: { border: "junk" } }).all).toEqual({
    texture: "none",
  });

  // Everything reaches Flats and Capstones (and so walls) and no other part
  let resolved = resolveMaterials({ all: { texture: "wood", border: "none" } });
  for (const player of [1, 2]) {
    expect(resolved.pieces[player].flat.border).toBe("none");
    expect(resolved.pieces[player].cap.border).toBe("none");
    for (const slot of ["flatEdge", "flatBorder", "capBorder"]) {
      expect(resolved.pieces[player][slot].border, slot).toBe("ring");
    }
  }
  for (const slot of ["board1", "board2", "panel", "frame"]) {
    expect(resolved[slot].border, slot).toBe("ring");
  }

  // A slot with its own material carries its own; the players apart, each
  // their own
  const apart = normalizeMaterialSet({
    all: { border: "edge" },
    players: {
      sync: false,
      1: { flat: { texture: "stone", border: "none" } },
      2: { cap: { texture: "metal" } },
    },
  });
  resolved = resolveMaterials(apart);
  expect(resolved.pieces[1].flat.border).toBe("none");
  // (a capstone holds no Edge: Everything's Edge reaches it as Ring)
  expect(resolved.pieces[1].cap.border).toBe("ring");
  expect(resolved.pieces[2].flat.border).toBe("edge");
  expect(resolved.pieces[2].cap.border).toBe("ring");
  for (const player of [1, 2]) {
    for (const slot of PIECE_SLOTS) {
      expect(slotMaterial(apart, slot, player)).toEqual(
        resolved.pieces[player][slot]
      );
    }
  }
  expect(slotMaterial(apart, "all").border).toBe("edge");

  // Dropped where it does not belong: the border parts, the edges, the
  // board's and the frame
  const everywhere = normalizeMaterialSet({
    board: { texture: "wood", border: "none" },
    board1: { border: "edge" },
    board2: { border: "none" },
    panel: { border: "none" },
    frame: { border: "edge" },
    players: {
      sync: true,
      1: {
        flat: { border: "edge" },
        flatEdge: { border: "none" },
        flatBorder: { border: "none" },
        cap: { border: "none" },
        capBorder: { border: "edge" },
      },
    },
  });
  for (const slot of BOARD_SLOTS) {
    expect(everywhere[slot].border, slot).toBe("ring");
  }
  expect(everywhere.players[1].flat.border).toBe("edge");
  expect(everywhere.players[1].cap.border).toBe("none");
  for (const slot of ["flatEdge", "flatBorder", "capBorder"]) {
    expect(everywhere.players[1][slot].border, slot).toBe("ring");
    expect(
      setSlot(emptyMaterialSet(), slot, 1, { border: "none" }).players[1][slot]
        .border,
      slot
    ).toBe("ring");
  }
  // (a border part takes its piece's material, but not its border)
  expect(resolveMaterials(everywhere).pieces[1].flatBorder.border).toBe("ring");

  // Capstones have no Edge: a capstone slot never stores or resolves it,
  // stored, set, inherited or copied; Everything may say it
  expect(drawnBorder("edge", "cap")).toBe("ring");
  const capEdge = normalizeMaterialSet({
    all: { border: "edge" },
    players: { sync: false, 1: { cap: { border: "edge" } }, 2: {} },
  });
  expect(capEdge.all.border).toBe("edge");
  expect(capEdge.players[1].cap.border).toBe("ring");
  expect(
    setSlot(emptyMaterialSet(), "cap", 1, { border: "edge" }).players[1].cap
      .border
  ).toBe("ring");
  for (const player of [1, 2]) {
    expect(resolveMaterials(capEdge).pieces[player].cap.border).toBe("ring");
    expect(slotMaterial(capEdge, "cap", player).border).toBe("ring");
    expect(resolveMaterials(capEdge).pieces[player].flat.border).toBe("edge");
  }
  expect(copyPlayer(capEdge, 1, 2).players[2].cap.border).toBe("ring");
  // so a set whose flats draw Edge and capstones Ring folds into
  // Everything Edge
  const folding = setSlot(
    setSlot(normalizeMaterialSet({ all: same0() }), "flat", 1, {
      ...same0(),
      border: "edge",
    }),
    "cap",
    1,
    { ...same0(), border: "edge" }
  );
  expect(folding.players[1].cap.border).toBe("ring");
  expect(normalizeMaterialSet(collapse(folding))).toEqual(
    normalizeMaterialSet({ all: { ...same0(), border: "edge" } })
  );
  expect(drawnBorder("none", "cap")).toBe("none");
  expect(drawnBorder("ring", "cap")).toBe("ring");
  for (const border of BORDERS) {
    expect(drawnBorder(border, "flat")).toBe(border);
  }
  expect(drawnBorder("junk", "flat")).toBe("ring");

  // Copying a player, and sync off, copy it whole
  expect(copyPlayer(apart, 1, 2).players[2].flat.border).toBe("none");
  const synced = normalizeMaterialSet({
    players: { sync: true, 1: { cap: { border: "none" } } },
  });
  expect(setSync(synced, false).players[2].cap.border).toBe("none");

  // Everything alone again when every part is the same, its border kept
  const same = { ...textureDefaults("wood"), border: "none" };
  let set = setSlot(normalizeMaterialSet({ all: same }), "flat", 1, same);
  expect(normalizeMaterialSet(collapse(set))).toEqual(
    normalizeMaterialSet({ all: same })
  );
  // but not when the pieces' borders differ
  set = setSlot(set, "cap", 1, { ...same, border: "ring" });
  expect(collapse(set)).toEqual(set);

  // Through a theme's code, as the other fields
  const theme = parseImportedTheme(
    JSON.stringify({
      name: "T",
      colors: { primary: "#fff" },
      materials: {
        all: { border: "none" },
        frame: { border: "none" },
        players: {
          sync: false,
          1: { flat: { texture: "wood", border: "edge" } },
          2: { cap: { border: "junk" } },
        },
      },
    })
  );
  expect(theme.materials.all).toEqual({ texture: "none", border: "none" });
  expect(theme.materials.frame.border).toBe("ring");
  expect(theme.materials.players[1].flat.border).toBe("edge");
  expect(theme.materials.players[2].cap.border).toBe("ring");
  expect(
    normalizeMaterialSet(JSON.parse(JSON.stringify(theme.materials)))
  ).toEqual(theme.materials);
});

// (task 15 fix 1) A stored Piece Borders other than Ring is carried into
// Everything and into every Flats and Capstones material of one's own (each
// player's) that says no border, so that every piece draws as it did: sets
// stored before the field, synced and with the players apart
test("the old Piece Borders reaches every piece through the migration", () => {
  const { migratePieceBorders } = require("../../src/utils/pieceBorders.js");
  // As stored before the field: own Flats and Capstones, no border anywhere
  const synced = {
    ...emptyMaterialSet(),
    all: { texture: "stone" },
    players: {
      sync: true,
      1: {
        ...emptyMaterialSet().players[1],
        flat: { ...textureDefaults("wood"), border: undefined },
        cap: { texture: "metal", roughness: 0.2 },
      },
      2: emptyMaterialSet().players[2],
    },
  };
  delete synced.players[1].flat.border;
  const apart = {
    ...emptyMaterialSet(),
    players: {
      sync: false,
      1: { ...emptyMaterialSet().players[1], cap: { texture: "wood" } },
      2: { ...emptyMaterialSet().players[2], flat: { texture: "stone" } },
    },
  };
  const drawn = (set) => {
    const resolved = resolveMaterials(set);
    return [1, 2].map((player) => [
      drawnBorder(resolved.pieces[player].flat.border, "flat"),
      drawnBorder(resolved.pieces[player].cap.border, "cap"),
    ]);
  };
  // (before: Ring everywhere, whatever Piece Borders said)
  expect(drawn(synced)).toEqual([
    ["ring", "ring"],
    ["ring", "ring"],
  ]);
  for (const [stored, flat, cap] of [
    ["none", "none", "none"],
    [false, "none", "none"],
    ["edge", "edge", "ring"],
  ]) {
    for (const [name, set] of [
      ["synced", synced],
      ["apart", apart],
    ]) {
      const migrated = migratePieceBorders(stored, set);
      const title = `${stored} ${name}`;
      expect(drawn(migrated), title).toEqual([
        [flat, cap],
        [flat, cap],
      ]);
      // (flats and walls take the flats': the scene's looks read the flat)
      // Everything says it too, and nothing else changed
      expect(migrated.all.border, title).toBe(
        stored === false ? "none" : stored
      );
      const strip = (s) =>
        JSON.parse(
          JSON.stringify(s, (key, value) =>
            key === "border" ? undefined : value
          )
        );
      expect(strip(migrated), title).toEqual(
        strip({ ...set, all: set.all || {} })
      );
      // Once: a border already said is kept
      expect(migratePieceBorders("none", migrated), title).toBeNull();
    }
  }
  // Ring, or the switch on, changes nothing
  expect(migratePieceBorders("ring", synced)).toBeNull();
  expect(migratePieceBorders(true, apart)).toBeNull();
  // A border one's own material says already is kept, the rest carried
  const said = JSON.parse(JSON.stringify(synced));
  said.players[1].cap.border = "ring";
  const kept = migratePieceBorders("none", said);
  expect(kept.players[1].cap.border).toBe("ring");
  expect(kept.players[1].flat.border).toBe("none");
  expect(kept.all.border).toBe("none");
  // Nothing stored: Everything alone
  expect(normalizeMaterialSet(migratePieceBorders("edge", null))).toEqual(
    normalizeMaterialSet({ all: { border: "edge" } })
  );
});

// The pattern's slider is Contrast everywhere it is named: no string in
// the app or its Help says Noise or Color Variation
test("no UI string names Noise or Color Variation", () => {
  const fs = require("fs");
  const path = require("path");
  for (const file of ["index.js", "usage.md"]) {
    const text = fs.readFileSync(
      path.join(__dirname, "../../src/i18n/en-us", file),
      "utf8"
    );
    expect(text, file).not.toMatch(/\bNoise\b|Color Variation/);
  }
});

// (task 31) Built-in Luna's materials: Craig's export of 2026-12-01,
// verbatim but for the board's Bump and Contrast (task 35, Craig's of
// 2026-12-02: the board, not the pieces, Bump 0.2 and Contrast 0.5), as the
// theme stores them (compact: no empty slots, the players together),
// normalising to it and drawing as it
const LUNA_EXPORT = {
  all: {
    texture: "stone",
    uniqueness: 1,
    roughness: 0.3,
    sheen: 0.2,
    clearcoat: 0,
    bump: 0.5,
    border: "none",
  },
  players: {
    1: {
      flat: null,
      flatEdge: null,
      flatBorder: null,
      cap: null,
      capBorder: null,
    },
    2: {
      flat: null,
      flatEdge: null,
      flatBorder: null,
      cap: null,
      capBorder: null,
    },
    sync: true,
  },
  board: {
    texture: "stone",
    pattern: 0.5,
    scale: 0.5,
    uniqueness: 0.5,
    roughness: 0.3,
    sheen: 0,
    clearcoat: 0,
    bump: 0.2,
    frost: 0,
    scaleY: null,
    scaleZ: null,
    layout: "each",
    angle: 0,
    rings: 0,
    ringAngle: 0,
    border: "ring",
  },
  board1: null,
  board2: {
    texture: "none",
    pattern: 0.5,
    scale: 0.5,
    uniqueness: 0.5,
    roughness: 0.5,
    sheen: 0,
    clearcoat: 0,
    bump: 0.5,
    frost: 0,
    scaleY: null,
    scaleZ: null,
    layout: "each",
    angle: 0,
    rings: 0,
    ringAngle: 0,
    border: "ring",
  },
  panel: null,
  frame: {
    texture: "none",
    pattern: 0.5,
    scale: 0.5,
    uniqueness: 0.5,
    roughness: 0.5,
    sheen: 0.4,
    clearcoat: 0,
    bump: 0.5,
    frost: 0,
    scaleY: null,
    scaleZ: null,
    layout: "seamless",
    angle: 0,
    rings: 0,
    ringAngle: 0,
    border: "ring",
  },
};
// (task 70) A set pasted or exported while a missing Cavity was 0, as the
// built-ins keep it: each wood part without one at 0, as it read then
// (absent is wood's own since, DEFAULT_CAVITY), and each of the parts
// `kept` (Atlas's polished stone board) too; every other stone or metal part
// takes its texture's own
const asPasted = (input, kept = []) => {
  const materials = JSON.parse(JSON.stringify(input));
  const pinned = (material, slot) =>
    material &&
    (material.texture === "wood" ||
      (kept.includes(slot) && RELIEF_TEXTURES.includes(material.texture))) &&
    !("cavity" in material)
      ? { ...material, cavity: 0 }
      : material;
  ["all", ...BOARD_SLOTS].forEach((slot) => {
    if (materials[slot]) {
      materials[slot] = pinned(materials[slot], slot);
    }
  });
  [1, 2].forEach((player) =>
    PIECE_SLOTS.forEach((slot) => {
      const slots = materials.players && materials.players[player];
      if (slots && slots[slot]) {
        slots[slot] = pinned(slots[slot]);
      }
    })
  );
  return materials;
};
test("built-in Luna's materials are Craig's", () => {
  const { THEMES } = require("../../src/themes.js");
  const luna = THEMES.find((theme) => theme.id === "luna");
  expect(luna.materials).toBeTruthy();
  const exported = asPasted(LUNA_EXPORT);
  expect(normalizeMaterialSet(luna.materials)).toEqual(
    normalizeMaterialSet(exported)
  );
  expect(resolveMaterials(luna.materials)).toEqual(resolveMaterials(exported));
  // Stored compact, as the other built-ins: no empty slots, the players
  // together and storing none of their own
  expect(luna.materials.players).toEqual({ sync: true });
  Object.values(luna.materials).forEach((slot) => expect(slot).not.toBeNull());
  // Every number that draws it written out, so a later look or default
  // leaves it as it is: each stored slot holds every field of the export
  // that is not null, its border aside on the board's parts (rings and
  // ring angles included: task 32)
  for (const slot of ["board", "board2", "frame"]) {
    const wanted = Object.entries(LUNA_EXPORT[slot]).filter(
      ([key, value]) => value !== null && key !== "border"
    );
    for (const [key, value] of wanted) {
      expect(luna.materials[slot][key], `${slot} ${key}`).toBe(value);
    }
  }
  expect(luna.materials.all).toEqual(exported.all);
});

// (task 31) The textures a theme's materials draw, each once, for the theme
// list's subtitle: the board's squares, the frame, the panel, then the
// pieces (flats, then capstones), each as drawn (all, inheritance, sync),
// Glass where its colour is see-through; none for a theme without
test("themeTextures names what a theme's materials draw, each once", () => {
  const { THEMES } = require("../../src/themes.js");
  const { themeTextures } = require("../../src/utils/materials.js");
  const of = (id, options) =>
    themeTextures(
      THEMES.find((theme) => theme.id === id),
      options
    );
  // Zen: a wood board and panel, a stone frame, stone pieces
  expect(of("zen", { shaped: true })).toEqual(["wood", "stone"]);
  // Classic has none
  expect(of("classic", { shaped: true })).toEqual([]);
  // Luna: a stone board, its dark squares (the ground of its styled board)
  // and its frame plain, which a texture beside them leaves unnamed (task
  // 39)
  expect(of("luna", { shaped: true })).toEqual(["stone"]);
  const colors = THEMES.find((theme) => theme.id === "classic").colors;
  const theme = (materials, more = {}) => ({
    colors: { ...colors, ...more },
    materials,
  });
  // Everything's reaches every part without its own; a part's own first
  // where it comes first
  expect(
    themeTextures(
      theme({ all: { texture: "metal" }, board: { texture: "wood" } })
    )
  ).toEqual(["wood", "metal"]);
  // The pieces after the board, flats before capstones
  expect(
    themeTextures(
      theme({
        board: { texture: "stone" },
        frame: { texture: "stone" },
        players: {
          1: { cap: { texture: "metal" }, flat: { texture: "wood" } },
        },
      })
    )
  ).toEqual(["stone", "wood", "metal"]);
  // Glass where a part's colour is see-through, whatever its texture
  expect(
    themeTextures(
      theme({ all: { texture: "metal" } }, { player1flat: "#ff000080" })
    )
  ).toEqual(["metal", "glass"]);
  // Dark Squares count only where they draw something
  const dark = { board: { texture: "wood" }, board2: { texture: "stone" } };
  expect(themeTextures(theme(dark))).toEqual(["wood", "none"]);
  expect(themeTextures(theme(dark), { checker: true })).toEqual([
    "wood",
    "stone",
    "none",
  ]);
  // A border's part counts only where its piece shows a border
  const border = (flatBorder) =>
    themeTextures(
      theme({
        all: { texture: "wood" },
        players: {
          1: {
            flat: { texture: "wood", border: flatBorder },
            flatBorder: { texture: "metal" },
          },
          sync: true,
        },
        board: { texture: "wood" },
        frame: { texture: "wood" },
      })
    );
  expect(border("ring")).toEqual(["wood", "metal"]);
  expect(border("none")).toEqual(["wood"]);
  // Players apart: each player's pieces count
  expect(
    themeTextures(
      theme({
        all: { texture: "wood" },
        players: { sync: false, 2: { cap: { texture: "metal" } } },
      })
    )
  ).toEqual(["wood", "metal"]);
  // Set apart, player 2's are read only while the players differ
  expect(
    themeTextures(
      theme({
        all: { texture: "wood" },
        players: { sync: true, 2: { cap: { texture: "metal" } } },
      })
    )
  ).toEqual(["wood"]);
  // No materials, or an empty set: none
  expect(themeTextures(theme(undefined))).toEqual([]);
  expect(themeTextures(theme({}))).toEqual([]);
  expect(themeTextures(null)).toEqual([]);
});

// (task 39) Painted is named for the board (its squares, frame and panel)
// only where all of it is Painted, and so for the pieces (their edges and
// borders with them): beside a texture, an object's Painted parts are left
// out; the board and the pieces each on their own, the board's first
test("themeTextures names Painted only where all of the board or the pieces is", () => {
  const { THEMES } = require("../../src/themes.js");
  const { themeTextures } = require("../../src/utils/materials.js");
  const colors = THEMES.find((theme) => theme.id === "classic").colors;
  const of = (materials, options) =>
    themeTextures({ colors, materials }, options);
  const painted = { texture: "none" };
  const stone = { texture: "stone" };
  // The board all Painted, the pieces stone
  expect(
    of({
      board: painted,
      frame: painted,
      panel: painted,
      players: { 1: { flat: stone, cap: stone }, sync: true },
    })
  ).toEqual(["none", "stone"]);
  // The board stone, the pieces all Painted
  expect(of({ board: stone, frame: stone, panel: stone })).toEqual([
    "stone",
    "none",
  ]);
  // A stone board with a Painted frame, stone pieces with Painted borders
  expect(
    of({
      board: stone,
      frame: painted,
      panel: stone,
      players: {
        1: { flat: stone, flatBorder: painted, cap: stone, capBorder: painted },
        sync: true,
      },
    })
  ).toEqual(["stone"]);
  // The pieces' Painted edges left out beside their wood; the board's
  // Painted Dark Squares beside its stone
  expect(
    of(
      {
        board: stone,
        board2: painted,
        frame: stone,
        panel: stone,
        players: { 1: { flat: { texture: "wood" }, flatEdge: painted } },
      },
      { checker: true }
    )
  ).toEqual(["stone", "wood"]);
  // (task 39 fix 1) A see-through (glass) part counts as a texture: the
  // pieces all Painted but their glass Flats read Glass alone; a stone board
  // with its Painted frame see-through (Backlit 2's) reads Stone (task 47:
  // a board colour is never glass) beside the flats' Glass
  const clear = {
    ...colors,
    player1flat: "#99999988",
    player2flat: "#77777788",
    secondary: "#ffffff88",
  };
  expect(
    themeTextures({
      colors: clear,
      materials: { board: stone, frame: painted, panel: stone },
    })
  ).toEqual(["stone", "glass"]);
  // (task 47) and with opaque pieces, Stone and the pieces' Painted: the
  // see-through frame is not glass
  expect(
    themeTextures({
      colors: { ...colors, secondary: "#ffffff88" },
      materials: { board: stone, frame: painted, panel: stone },
    })
  ).toEqual(["stone", "none"]);
});

// (task 47) The set as written out (a theme's export, Copy and Share, the
// settings backup, what is stored): minimizeMaterialSet, the inverse of
// normalizeMaterialSet. Craig's "Aether 2" as pasted (2026-12-04), in the
// verbose form every export wrote before: each set part whole, null for
// each unset one.
const AETHER_PASTE = {
  all: { texture: "none", frost: 0.25, border: "ring" },
  players: {
    1: {
      flat: null,
      flatEdge: null,
      flatBorder: {
        texture: "none",
        pattern: 0.5,
        scale: 0.5,
        uniqueness: 0.5,
        roughness: 0.5,
        sheen: 0,
        clearcoat: 0,
        bump: 0.5,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "alternating",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
      cap: null,
      capBorder: {
        texture: "none",
        pattern: 0.5,
        scale: 0.5,
        uniqueness: 0.5,
        roughness: 0.5,
        sheen: 0,
        clearcoat: 0,
        bump: 0.5,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "alternating",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
    },
    2: {
      flat: null,
      flatEdge: null,
      flatBorder: null,
      cap: null,
      capBorder: null,
    },
    sync: true,
  },
  board: {
    texture: "none",
    pattern: 0.5,
    scale: 0.5,
    uniqueness: 0.5,
    roughness: 0.8,
    sheen: 0,
    clearcoat: 0,
    bump: 0.5,
    frost: 0,
    scaleY: null,
    scaleZ: null,
    layout: "alternating",
    angle: 0,
    rings: 0,
    ringAngle: 0,
    border: "ring",
  },
  board1: null,
  board2: null,
  panel: {
    texture: "none",
    pattern: 0.5,
    scale: 0.5,
    uniqueness: 0.5,
    roughness: 0.8,
    sheen: 0,
    clearcoat: 0,
    bump: 0.5,
    frost: 0,
    scaleY: null,
    scaleZ: null,
    layout: "alternating",
    angle: 0,
    rings: 0,
    ringAngle: 0,
    border: "ring",
  },
  frame: null,
};

// Minimized, it reads back as the set it was (normalized, deep-equal), is
// its own minimized form, and survives JSON
const roundTrips = (input, label) => {
  const min = minimizeMaterialSet(input);
  expect(normalizeMaterialSet(min), label).toEqual(normalizeMaterialSet(input));
  expect(minimizeMaterialSet(min), label).toEqual(min);
  expect(JSON.parse(JSON.stringify(min)), label).toEqual(min);
  return min;
};

// A random number from a seed, the same every run
const seeded = (seed) => () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};

test("a minimized set reads back as the set it was", () => {
  const { THEMES } = require("../../src/themes.js");
  THEMES.forEach((theme) => roundTrips(theme.materials, theme.id));
  roundTrips(AETHER_PASTE, "the paste");
  // Empty: nothing at all
  expect(roundTrips(emptyMaterialSet(), "empty")).toEqual({});
  expect(roundTrips(undefined, "none")).toEqual({});
  expect(roundTrips({}, "{}")).toEqual({});
  // Each texture on each part, alone: the part as its texture alone, which
  // is not the same as unset (it stops what it would take from its parent)
  const SLOTS = ["all", ...BOARD_SLOTS, ...PIECE_SLOTS];
  for (const texture of TEXTURES) {
    for (const slot of SLOTS) {
      const set = setSlot(emptyMaterialSet(), slot, 1, { texture });
      const min = roundTrips(set, `${slot} ${texture}`);
      const part = PIECE_SLOTS.includes(slot)
        ? min.players[1][slot]
        : min[slot];
      expect(part, `${slot} ${texture}`).toEqual({ texture });
      expect(Object.keys(min), `${slot} ${texture}`).toEqual([
        PIECE_SLOTS.includes(slot) ? "players" : slot,
      ]);
      // and under all of another texture, still its own
      const under = setSlot(set, "all", 1, { texture: "wood", roughness: 0.1 });
      if (slot !== "all") {
        expect(
          slotMaterial(minimizeMaterialSet(under), slot).texture,
          `${slot} ${texture} under all`
        ).toBe(texture);
        roundTrips(under, `${slot} ${texture} under all`);
      }
    }
  }
  // Every field at a value of its own, one at a time, on each part and
  // texture; and at exactly its default, which is left out
  const values = (field, at) => {
    if (LAYING_FIELDS.includes(field)) {
      return {
        layout: [...LAYOUTS, ...FRAME_LAYOUTS],
        angle: [0, 15, 90, 165],
        rings: [0, 1, 4],
        ringAngle: [0, 45, 90],
      }[field];
    }
    if (field === "border") {
      return BORDERS;
    }
    return [0, 0.05, 0.3, at, 1].filter((value) => value !== undefined);
  };
  const OWN = [...FIELDS, "scaleY", "scaleZ", ...RELIEF_FIELDS];
  for (const texture of TEXTURES) {
    for (const slot of SLOTS) {
      for (const field of [...OWN, ...LAYING_FIELDS, "border"]) {
        const look =
          slot === "all" ? {} : textureDefaults(texture, SLOT_GROUP[slot]);
        for (const value of values(field, look[field])) {
          const set = setSlot(emptyMaterialSet(), slot, 1, {
            texture,
            [field]: value,
          });
          const min = roundTrips(set, `${slot} ${texture} ${field} ${value}`);
          if (slot === "all") {
            continue;
          }
          const part = PIECE_SLOTS.includes(slot)
            ? min.players[1][slot]
            : min[slot];
          const read = PIECE_SLOTS.includes(slot)
            ? set.players[1][slot]
            : set[slot];
          const base = PIECE_SLOTS.includes(slot)
            ? setSlot(emptyMaterialSet(), slot, 1, { texture }).players[1][slot]
            : setSlot(emptyMaterialSet(), slot, 1, { texture })[slot];
          // (the field as read, against the texture's own for the part)
          expect(
            field in part,
            `${slot} ${texture} ${field} ${value}: ${JSON.stringify(part)}`
          ).toBe(read[field] !== base[field]);
        }
      }
    }
  }
  // Players together and apart, player 2's kept under sync (it is stored)
  const stone = { texture: "stone", roughness: 0.2 };
  let set = setSync(setSlot(emptyMaterialSet(), "flat", 1, stone), false);
  set = setSlot(set, "cap", 2, { texture: "metal" });
  let min = roundTrips(set, "apart");
  expect(min.players.sync).toBe(false);
  expect(min.players[2]).toEqual({
    flat: { texture: "stone", roughness: 0.2 },
    cap: { texture: "metal" },
  });
  min = roundTrips(setSync(set, true), "together again");
  expect(min.players).not.toHaveProperty("sync");
  expect(min.players[2]).toHaveProperty("cap");
  expect(
    roundTrips(setSync(emptyMaterialSet(), false), "apart, empty")
  ).toEqual({ players: { sync: false } });
  // Glass's frost, on a part and on all
  roundTrips(
    {
      all: { frost: 0.4 },
      players: { 1: { flat: { texture: "wood", frost: 0.7 } } },
    },
    "frost"
  );
  // The old verbose form, nulls and all, and old stored shapes
  roundTrips(
    {
      ...emptyMaterialSet(),
      board: { texture: "wood", orientation: "framedDiagonal" },
      frame: { texture: "wood", orientation: "seamlessVertical" },
      players: {
        sync: true,
        1: { flat: { texture: "wood", colorVariation: 1, pattern: 0.3 } },
      },
    },
    "old shapes"
  );
  // A few hundred random sets, junk among their values
  const random = seeded(47);
  const pickOf = (list) => list[Math.floor(random() * list.length)];
  const JUNK = [null, "x", -1, 2, NaN, {}, undefined];
  const randomMaterial = () => {
    const material = {};
    if (random() < 0.9) {
      material.texture = pickOf(TEXTURES);
    }
    [...OWN, ...LAYING_FIELDS, "border"].forEach((field) => {
      if (random() < 0.4) {
        material[field] =
          random() < 0.1
            ? pickOf(JUNK)
            : pickOf(values(field, Math.round(random() * 20) / 20));
      }
    });
    return material;
  };
  for (let n = 0; n < 400; n++) {
    const input = { players: {} };
    if (random() < 0.5) input.all = randomMaterial();
    BOARD_SLOTS.forEach((slot) => {
      const r = random();
      input[slot] = r < 0.4 ? randomMaterial() : r < 0.6 ? null : undefined;
    });
    [1, 2].forEach((player) => {
      input.players[player] = {};
      PIECE_SLOTS.forEach((slot) => {
        if (random() < 0.4) input.players[player][slot] = randomMaterial();
      });
    });
    if (random() < 0.5) input.players.sync = random() < 0.5;
    roundTrips(input, `random ${n}: ${JSON.stringify(input)}`);
  }
});

test("a minimized set writes only what differs from each part's own", () => {
  const min = minimizeMaterialSet(AETHER_PASTE);
  expect(min).toEqual({
    all: { texture: "none", frost: 0.25, border: "ring" },
    players: {
      1: { flatBorder: { texture: "none" }, capBorder: { texture: "none" } },
    },
    board: { texture: "none" },
    panel: { texture: "none" },
  });
  // (the sizes, as the report gives them)
  expect(JSON.stringify(min).length).toBeLessThan(
    JSON.stringify(AETHER_PASTE).length / 5
  );
  // A field whose default is the texture's own: metal's board roughness
  // 0.35 is metal's, left out; 0.8 (Painted's) is not
  expect(
    minimizeMaterialSet({ board: { texture: "metal", roughness: 0.35 } })
  ).toEqual({ board: { texture: "metal" } });
  expect(
    minimizeMaterialSet({ board: { texture: "metal", roughness: 0.8 } })
  ).toEqual({ board: { texture: "metal", roughness: 0.8 } });
  // Scale Y and Z read as Scale when absent, whatever the texture's look
  // says: a metal board's own 0.1 is written
  expect(
    minimizeMaterialSet({ board: { texture: "metal", scaleY: 0.1 } })
  ).toEqual({ board: { texture: "metal", scaleY: 0.1 } });
});

// (task 47) Craig's materials for the built-in themes, as pasted
// (2026-12-04), in the verbose form an export wrote then: each built-in's
// set, normalized, is the paste's
const PASTED_MATERIALS = {
  aether:
    '{"all":{"texture":"none","frost":0.25,"border":"ring"},"players":{"1":{"flat":null,"flatEdge":null,"flatBorder":{"texture":"none","pattern":0.5,"scale":0.5,"uniqueness":0.5,"roughness":0.5,"sheen":0,"clearcoat":0,"bump":0.5,"frost":0,"scaleY":null,"scaleZ":null,"layout":"alternating","angle":0,"rings":0,"ringAngle":0,"border":"ring"},"cap":null,"capBorder":{"texture":"none","pattern":0.5,"scale":0.5,"uniqueness":0.5,"roughness":0.5,"sheen":0,"clearcoat":0,"bump":0.5,"frost":0,"scaleY":null,"scaleZ":null,"layout":"alternating","angle":0,"rings":0,"ringAngle":0,"border":"ring"}},"2":{"flat":null,"flatEdge":null,"flatBorder":null,"cap":null,"capBorder":null},"sync":true},"board":{"texture":"none","pattern":0.5,"scale":0.5,"uniqueness":0.5,"roughness":0.8,"sheen":0,"clearcoat":0,"bump":0.5,"frost":0,"scaleY":null,"scaleZ":null,"layout":"alternating","angle":0,"rings":0,"ringAngle":0,"border":"ring"},"board1":null,"board2":null,"panel":{"texture":"none","pattern":0.5,"scale":0.5,"uniqueness":0.5,"roughness":0.8,"sheen":0,"clearcoat":0,"bump":0.5,"frost":0,"scaleY":null,"scaleZ":null,"layout":"alternating","angle":0,"rings":0,"ringAngle":0,"border":"ring"},"frame":null}',
  atlas:
    '{"all":null,"players":{"1":{"flat":{"texture":"wood","pattern":0.5,"scale":0.5,"uniqueness":0.5,"roughness":0.6,"sheen":0.3,"clearcoat":0,"bump":0.5,"frost":0,"scaleY":null,"scaleZ":null,"layout":"alternating","angle":0,"rings":0,"ringAngle":0,"border":"ring"},"flatEdge":null,"flatBorder":{"texture":"none","pattern":0.5,"scale":0.5,"uniqueness":0.5,"roughness":0.5,"sheen":0,"clearcoat":0,"bump":0.5,"frost":0,"scaleY":null,"scaleZ":null,"layout":"alternating","angle":0,"rings":0,"ringAngle":0,"border":"ring"},"cap":{"texture":"wood","pattern":0.5,"scale":0.5,"uniqueness":0.5,"roughness":0.6,"sheen":0.3,"clearcoat":0,"bump":0.5,"frost":0,"scaleY":null,"scaleZ":null,"layout":"alternating","angle":0,"rings":0,"ringAngle":0,"border":"ring"},"capBorder":{"texture":"none","pattern":0.5,"scale":0.5,"uniqueness":0.5,"roughness":0.5,"sheen":0,"clearcoat":0,"bump":0.5,"frost":0,"scaleY":null,"scaleZ":null,"layout":"alternating","angle":0,"rings":0,"ringAngle":0,"border":"ring"}},"2":{"flat":{"texture":"stone","pattern":0.5,"scale":0.5,"uniqueness":1,"roughness":0.3,"sheen":0.1,"clearcoat":0,"bump":0.5,"frost":0,"scaleY":null,"scaleZ":null,"layout":"alternating","angle":0,"rings":0,"ringAngle":0,"border":"ring"},"flatEdge":null,"flatBorder":{"texture":"none","pattern":0.5,"scale":0.5,"uniqueness":0.5,"roughness":0.5,"sheen":0,"clearcoat":0,"bump":0.5,"frost":0,"scaleY":null,"scaleZ":null,"layout":"alternating","angle":0,"rings":0,"ringAngle":0,"border":"ring"},"cap":{"texture":"stone","pattern":0.5,"scale":0.5,"uniqueness":1,"roughness":0.3,"sheen":0.1,"clearcoat":0,"bump":0.5,"frost":0,"scaleY":null,"scaleZ":null,"layout":"alternating","angle":0,"rings":0,"ringAngle":0,"border":"ring"},"capBorder":{"texture":"none","pattern":0.5,"scale":0.5,"uniqueness":0.5,"roughness":0.5,"sheen":0,"clearcoat":0,"bump":0.5,"frost":0,"scaleY":null,"scaleZ":null,"layout":"alternating","angle":0,"rings":0,"ringAngle":0,"border":"ring"}},"sync":false},"board":{"texture":"stone","pattern":0.3,"scale":0.5,"uniqueness":0.5,"roughness":0,"sheen":0,"clearcoat":0,"bump":0.7,"frost":0,"scaleY":null,"scaleZ":null,"layout":"seamless","angle":0,"rings":0,"ringAngle":0,"border":"ring"},"board1":null,"board2":null,"panel":null,"frame":null}',
  ignis:
    '{"all":{"texture":"stone","pattern":1,"scale":0.25,"roughness":1,"sheen":0,"bump":0},"players":{"1":{"flat":null,"flatEdge":null,"flatBorder":null,"cap":null,"capBorder":null},"2":{"flat":{"texture":"stone","pattern":0.7,"scale":0.25,"uniqueness":1,"roughness":1,"sheen":0,"clearcoat":0,"bump":0,"frost":0,"scaleY":null,"scaleZ":null,"layout":"alternating","angle":0,"rings":0,"ringAngle":0,"border":"ring"},"flatEdge":null,"flatBorder":null,"cap":{"texture":"stone","pattern":0.7,"scale":0.25,"uniqueness":1,"roughness":1,"sheen":0,"clearcoat":0,"bump":0,"frost":0,"scaleY":null,"scaleZ":null,"layout":"alternating","angle":0,"rings":0,"ringAngle":0,"border":"ring"},"capBorder":null},"sync":false},"board":{"texture":"stone","pattern":1,"scale":0.65,"uniqueness":0.5,"roughness":1,"sheen":0,"clearcoat":0,"bump":0,"frost":0,"scaleY":null,"scaleZ":null,"layout":"seamless","angle":0,"rings":0,"ringAngle":0,"border":"ring"},"board1":null,"board2":null,"panel":null,"frame":{"texture":"stone","pattern":1,"scale":0.65,"uniqueness":0.5,"roughness":1,"sheen":0,"clearcoat":0,"bump":0,"frost":0,"scaleY":null,"scaleZ":null,"layout":"seamless","angle":0,"rings":0,"ringAngle":0,"border":"ring"}}',
  aer: '{"all":{"texture":"stone","pattern":1,"scale":0.7,"roughness":1,"sheen":0,"bump":0},"players":{"1":{"flat":null,"flatEdge":null,"flatBorder":null,"cap":null,"capBorder":null},"2":{"flat":null,"flatEdge":null,"flatBorder":null,"cap":null,"capBorder":null},"sync":true},"board":{"texture":"stone","pattern":0.5,"scale":1,"uniqueness":0.5,"roughness":1,"sheen":0,"clearcoat":0,"bump":0,"frost":0,"scaleY":null,"scaleZ":null,"layout":"seamless","angle":0,"rings":0,"ringAngle":0,"border":"ring"},"board1":null,"board2":null,"panel":null,"frame":{"texture":"stone","pattern":0.5,"scale":1,"uniqueness":0.5,"roughness":1,"sheen":0,"clearcoat":0,"bump":0,"frost":0,"scaleY":null,"scaleZ":null,"layout":"seamless","angle":0,"rings":0,"ringAngle":0,"border":"ring"}}',
  aqua: '{"all":{"texture":"stone","pattern":1,"scale":0.75,"roughness":1,"sheen":0,"bump":0},"players":{"1":{"flat":null,"flatEdge":null,"flatBorder":null,"cap":null,"capBorder":null},"2":{"flat":null,"flatEdge":null,"flatBorder":null,"cap":null,"capBorder":null},"sync":true},"board":{"texture":"stone","pattern":1,"scale":0.75,"uniqueness":0.5,"roughness":1,"sheen":0,"clearcoat":0,"bump":0,"frost":0,"scaleY":null,"scaleZ":null,"layout":"seamless","angle":0,"rings":0,"ringAngle":0,"border":"ring"},"board1":null,"board2":null,"panel":null,"frame":{"texture":"stone","pattern":1,"scale":0.75,"uniqueness":0.5,"roughness":1,"sheen":0,"clearcoat":0,"bump":0,"frost":0,"scaleY":null,"scaleZ":null,"layout":"seamless","angle":0,"rings":0,"ringAngle":0,"border":"ring"}}',
  terra:
    '{"all":{"texture":"stone","scale":0.65,"bump":0.1},"players":{"1":{"flat":null,"flatEdge":null,"flatBorder":null,"cap":null,"capBorder":null},"2":{"flat":null,"flatEdge":null,"flatBorder":null,"cap":null,"capBorder":null},"sync":true},"board":{"texture":"stone","pattern":0.4,"scale":0.4,"uniqueness":0.5,"roughness":0.8,"sheen":0,"clearcoat":0,"bump":0.1,"frost":0,"scaleY":null,"scaleZ":null,"layout":"seamless","angle":0,"rings":0,"ringAngle":0,"border":"ring"},"board1":null,"board2":null,"panel":null,"frame":{"texture":"stone","pattern":0.3,"scale":0.5,"uniqueness":0.5,"roughness":0,"sheen":0,"clearcoat":0,"bump":0.8,"frost":0,"scaleY":0.5,"scaleZ":1,"layout":"seamless","angle":0,"rings":0,"ringAngle":0,"border":"ring"}}',
  discord:
    '{"all":{"texture":"stone","pattern":0.3,"uniqueness":1,"roughness":0.2,"sheen":0.1,"clearcoat":0,"bump":0.15,"border":"none"},"players":{"1":{"flat":null,"flatEdge":null,"flatBorder":null,"cap":null,"capBorder":null},"2":{"flat":null,"flatEdge":null,"flatBorder":null,"cap":null,"capBorder":null},"sync":true},"board":{"texture":"metal","pattern":0.05,"scale":0,"uniqueness":0.3,"roughness":0.3,"sheen":0,"clearcoat":0.4,"bump":0.05,"frost":0,"scaleY":1,"scaleZ":1,"layout":"seamless","angle":90,"rings":0,"ringAngle":0,"border":"ring"},"board1":null,"board2":null,"panel":null,"frame":{"texture":"none","pattern":0.5,"scale":0.5,"uniqueness":0.5,"roughness":0.6,"sheen":0,"clearcoat":0,"bump":0.5,"frost":0,"scaleY":null,"scaleZ":null,"layout":"seamless","angle":0,"rings":0,"ringAngle":0,"border":"ring"}}',
};

// Craig's changes since, to the paste: Atlas's board at Scale 0.4
// (task 70); and Aaron's and Essence's wood boards at Cavity 0.25, as their
// pieces (2026-12-12)
const SINCE_PASTED = {
  atlas: (materials) => {
    materials.board.scale = 0.4;
  },
  aaron: (materials) => {
    materials.board.cavity = 0.25;
  },
  essence: (materials) => {
    materials.board.cavity = 0.25;
  },
};
// (task 70) Craig's materials for Aaron and Essence, as pasted
// (2026-12-11), as an export writes them
const PASTED_TASK_70 =
  '{"all":{"texture":"wood","pattern":0.1,"scale":0.5,"uniqueness":0.5,"roughness":0.15,"sheen":0.2,"clearcoat":0,"bump":0.15,"frost":0,"cavity":0.25},"board":{"texture":"wood","pattern":0.3,"scale":0.75,"roughness":0.5,"scaleY":0.25,"scaleZ":0.5},"board2":{"texture":"none","layout":"seamless"},"panel":{"texture":"none"},"frame":{"texture":"none"}}';
// (task 70) The stone and metal parts a built-in keeps at Cavity 0
const KEPT_AT_ZERO = { atlas: ["board"] };
const pastedOf = (id) => {
  const materials = JSON.parse(PASTED_MATERIALS[id] || PASTED_TASK_70);
  (SINCE_PASTED[id] || (() => {}))(materials);
  return asPasted(materials, KEPT_AT_ZERO[id]);
};

test("the built-in themes carry Craig's materials as pasted", () => {
  const { THEMES } = require("../../src/themes.js");
  for (const id of [...Object.keys(PASTED_MATERIALS), "aaron", "essence"]) {
    const theme = THEMES.find((theme) => theme.id === id);
    expect(normalizeMaterialSet(theme.materials), id).toEqual(
      normalizeMaterialSet(pastedOf(id))
    );
    // (written out in full)
    expect(theme.materials, id).toEqual(whole(pastedOf(id)));
  }
});

// (task 47 fix 1) A set as a built-in writes it: whole, every part it sets
// with every field (normalizeMaterialSet's), its unset parts left out
const whole = (materials) => {
  const set = normalizeMaterialSet(materials);
  const out = {};
  if (set.all) {
    out.all = set.all;
  }
  out.players = { sync: set.players.sync };
  [1, 2].forEach((player) => {
    const slots = pickBy(set.players[player], Boolean);
    if (Object.keys(slots).length) {
      out.players[player] = slots;
    }
  });
  BOARD_SLOTS.forEach((slot) => {
    if (set[slot]) {
      out[slot] = set[slot];
    }
  });
  return out;
};

// (task 47 fix 1) Every built-in's set is written out whole, as it reads
// today, so that a later change to a texture's look or a default leaves it
// as it is: none is partial
test("every built-in theme's materials are written out whole", () => {
  const { THEMES } = require("../../src/themes.js");
  const built = THEMES.filter((theme) => theme.materials);
  expect(built.length).toBeGreaterThanOrEqual(12);
  built.forEach((theme) =>
    expect(theme.materials, theme.id).toEqual(whole(theme.materials))
  );
});

// (task 47) Aether is Craig's "Aether 2" as pasted (its colours, vars and
// board), the materials above: exported, it reads back as the paste; and
// its pieces are glass, the rest Painted
const AETHER_2 = {
  id: "aether-2",
  boardStyle: "grid1",
  boardChecker: false,
  vars: { "piece-border-width": 1, "rings-opacity": 0.25 },
  colors: {
    primary: "#ffffffcc",
    secondary: "#000000",
    ui: "#000000cc",
    accent: "#303030",
    panel: "#5c5c5ccc",
    board1: "#000000",
    board2: "#333333",
    board3: "#000000",
    player1: "#ffffff",
    player1road: "#ffffffcc",
    player1flat: "#ddddddcc",
    player1special: "#e8e8e8cc",
    player1border: "#545454",
    player2: "#333333",
    player2road: "#ffffffcc",
    player2flat: "#222222cc",
    player2special: "#181818cc",
    player2border: "#fcfcfc",
    textLight: "#ffffff",
    textDark: "#000000",
    umbra: "#00000066",
    ring1: "#ffffff44",
    ring2: "#ffffff88",
    ring3: "#ffffffcc",
    ring4: "#ffffffff",
    player1capborder: "#545454",
    player2capborder: "#fcfcfc",
  },
  fromCenter: false,
  rings: 0,
  name: "Aether 2",
};

test("Aether exports as Craig's paste and reads back as it", () => {
  const {
    THEMES,
    parseImportedTheme,
    themeForExport,
  } = require("../../src/themes.js");
  const { pieceColor } = require("../../src/utils/pieceColors.js");
  const { themeTextures } = require("../../src/utils/materials.js");
  const aether = THEMES.find((theme) => theme.id === "aether");
  const paste = {
    ...AETHER_2,
    // (the text shadow on its unplayed plies came after the paste)
    vars: { ...AETHER_2.vars, "ptn-shadow": 0.5 },
    materials: JSON.parse(PASTED_MATERIALS.aether),
  };
  const code = themeForExport(aether);
  expect(code.materials).toEqual(minimizeMaterialSet(paste.materials));
  // (a built-in's name is the app's to give: the paste's, here)
  const back = parseImportedTheme(
    JSON.stringify({ ...code, name: paste.name })
  );
  for (const [key, color] of Object.entries(paste.colors)) {
    expect(pieceColor(back.colors, key), key).toBe(color);
  }
  for (const key of [
    "boardStyle",
    "boardChecker",
    "vars",
    "rings",
    "fromCenter",
  ]) {
    expect(back[key], key).toEqual(paste[key]);
  }
  expect(normalizeMaterialSet(back.materials)).toEqual(
    normalizeMaterialSet(paste.materials)
  );
  expect(themeTextures(aether)).toEqual(["none", "glass"]);
});
