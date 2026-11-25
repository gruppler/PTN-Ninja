// @ts-check
// A theme's piece colours on their own, plain code, no page: the Capstone
// colour (player{n}special), the Wall colour (player{n}wall, following the
// Capstone colour while it has none of its own) and the Capstone Border
// (player{n}capborder, following the Border)
const { test, expect } = require("@playwright/test");
const {
  COLOR_FALLBACKS,
  followsFallback,
  pieceColor,
  withPieceColors,
} = require("../../src/utils/pieceColors.js");
const {
  THEMES,
  boardOnly,
  computeFrom,
  computeMissing,
  themeForExport,
} = require("../../src/themes.js");
const {
  GLASS_COLORS,
  alphaChanges,
  slotAlpha,
  slotColorChanges,
  slotColors,
} = require("../../src/utils/materials.js");

const classic = () =>
  JSON.parse(JSON.stringify(THEMES.find((t) => t.id === "classic")));
const one = { player: 1, sync: false };

test("a wall follows the capstone colour, a capstone border the border", () => {
  expect(COLOR_FALLBACKS).toEqual({
    player1wall: "player1special",
    player1capborder: "player1border",
    player2wall: "player2special",
    player2capborder: "player2border",
  });
  const colors = { player1special: "#112233", player1border: "#445566" };
  expect(pieceColor(colors, "player1wall")).toBe("#112233");
  expect(pieceColor(colors, "player1capborder")).toBe("#445566");
  expect(followsFallback(colors, "player1wall")).toBe(true);
  expect(followsFallback(colors, "player1special")).toBe(false);
  const own = {
    ...colors,
    player1wall: "#ff0000",
    player1capborder: "#00ff00",
  };
  expect(pieceColor(own, "player1wall")).toBe("#ff0000");
  expect(pieceColor(own, "player1capborder")).toBe("#00ff00");
  expect(followsFallback(own, "player1wall")).toBe(false);
  // An empty value is none
  expect(pieceColor({ ...colors, player1wall: "" }, "player1wall")).toBe(
    "#112233"
  );
  // Filled in for reading, the given colours left alone
  const filled = withPieceColors(colors);
  expect(filled.player1wall).toBe("#112233");
  expect(filled.player1capborder).toBe("#445566");
  expect(colors).toEqual({
    player1special: "#112233",
    player1border: "#445566",
  });
  expect("player2wall" in filled).toBe(false);
});

test("a built-in theme gains no colours, read or exported", () => {
  THEMES.forEach((theme) => {
    [
      "player1wall",
      "player2wall",
      "player1capborder",
      "player2capborder",
    ].forEach((key) =>
      expect(key in theme.colors, `${theme.id} ${key}`).toBe(false)
    );
  });
  const theme = computeMissing(classic());
  ["player1wall", "player1capborder"].forEach((key) =>
    expect(key in theme.colors).toBe(false)
  );
  const exported = themeForExport(theme);
  expect("player1wall" in exported.colors).toBe(false);
  expect("player1capborder" in exported.colors).toBe(false);
  expect(themeForExport(theme, true)).toEqual(
    themeForExport(computeMissing(classic()), true)
  );
});

test("a theme's own Wall and Capstone Border are kept, a board export too", () => {
  const theme = classic();
  Object.assign(theme.colors, {
    player1wall: "#ff0000",
    player1capborder: "#00ff00",
    player2wall: "#0000ff",
    player2capborder: "#ffff00",
  });
  computeMissing(theme);
  for (const board of [false, true]) {
    const out = themeForExport(theme, board);
    expect(out.colors.player1wall).toBe("#ff0000");
    expect(out.colors.player1capborder).toBe("#00ff00");
    expect(out.colors.player2wall).toBe("#0000ff");
    expect(out.colors.player2capborder).toBe("#ffff00");
  }
  expect(boardOnly(theme).colors.player2wall).toBe("#0000ff");
});

test("a wall's text follows the wall colour", () => {
  // classic's capstone colour is light; a dark wall of its own
  const theme = classic();
  computeMissing(theme);
  expect(theme.player1SpecialDark).toBe(false);
  expect(theme.player1WallDark).toBe(false);
  expect(theme.player2WallDark).toBe(theme.player2SpecialDark);
  // (a theme as saved or shared: no computed flags)
  const own = themeForExport(classic());
  own.colors.player1wall = "#101010";
  computeMissing(own);
  expect(own.player1SpecialDark).toBe(false);
  expect(own.player1WallDark).toBe(true);
  // Computed, so never exported
  expect("player1WallDark" in themeForExport(own)).toBe(false);
  // Changed in Manual Mode, it follows
  own.colors.player1wall = "#f0f0f0";
  computeFrom(own, "player1wall", false, true);
  expect(own.player1WallDark).toBe(false);
});

test("Auto colours give the Wall the Capstone's and the Capstone Border the Border's", () => {
  const theme = computeMissing(classic());
  theme.colors.player1wall = "#ff0000";
  theme.colors.player1capborder = "#00ff00";
  theme.colors.player1 = "#3366cc";
  // Auto (not Manual Mode): the player's colours computed from it
  computeFrom(theme, "player1", false, false);
  expect("player1wall" in theme.colors).toBe(false);
  expect("player1capborder" in theme.colors).toBe(false);
  expect(pieceColor(theme.colors, "player1wall")).toBe(
    theme.colors.player1special
  );
  expect(pieceColor(theme.colors, "player1capborder")).toBe(
    theme.colors.player1border
  );
  // Manual Mode leaves them
  const manual = computeMissing(classic());
  manual.colors.player1wall = "#ff0000";
  manual.colors.player1 = "#3366cc";
  computeFrom(manual, "player1", false, true);
  expect(manual.colors.player1wall).toBe("#ff0000");
  // Filling in a theme's missing colours adds neither
  const missing = classic();
  delete missing.colors.player1special;
  computeMissing(missing);
  expect("player1special" in missing.colors).toBe(true);
  expect("player1wall" in missing.colors).toBe(false);
});

test("each piece slot's glass is its own colour's", () => {
  expect(slotColors("flatEdge", one)).toEqual(["player1wall"]);
  expect(slotColors("cap", one)).toEqual(["player1special"]);
  expect(slotColors("flatBorder", one)).toEqual(["player1border"]);
  expect(slotColors("capBorder", one)).toEqual(["player1capborder"]);
  expect(slotColors("flat", one)).toEqual(["player1flat"]);
  expect(slotColors("flatEdge")).toEqual(["player1wall", "player2wall"]);
  expect(slotColors("all")).toEqual([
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
  ]);
  [1, 2].forEach((n) =>
    ["flat", "wall", "special", "border", "capborder"].forEach((c) =>
      expect(GLASS_COLORS).toContain(`player${n}${c}`)
    )
  );

  // Read through the fallback: a see-through capstone colour with no Wall
  // of its own makes the edges see-through too, as before
  const following = { player1special: "#20304080", player1border: "#102030" };
  expect(slotAlpha(following, "flatEdge", one)).toBeCloseTo(0.502, 3);
  expect(slotAlpha(following, "cap", one)).toBeCloseTo(0.502, 3);
  expect(slotAlpha(following, "capBorder", one)).toBe(1);
  expect(
    slotAlpha({ ...following, player1wall: "#203040" }, "flatEdge", one)
  ).toBe(1);
  expect(
    slotAlpha({ player1border: "#10203080" }, "capBorder", one)
  ).toBeCloseTo(0.502, 3);
});

test("Glass on Flat Edges with no Wall of its own leaves the capstones solid", () => {
  const colors = { player1special: "#203040", player1border: "#102030" };
  // The theme gets a Wall of its own; the capstone colour is untouched
  expect(slotColorChanges(colors, "flatEdge", one, "glass")).toEqual({
    player1wall: "#20304080",
  });
  expect(slotColorChanges(colors, "capBorder", one, "glass")).toEqual({
    player1capborder: "#10203080",
  });
  // Glass on Capstones keeps the edges solid: the Wall pinned at the
  // capstone colour as it was
  expect(slotColorChanges(colors, "cap", one, "glass")).toEqual({
    player1special: "#20304080",
    player1wall: "#203040",
  });
  expect(slotColorChanges(colors, "flatBorder", one, 0.25)).toEqual({
    player1border: "#10203040",
    player1capborder: "#102030",
  });
  // A Wall of its own already: nothing pinned
  expect(
    slotColorChanges({ ...colors, player1wall: "#aabbcc" }, "cap", one, "glass")
  ).toEqual({ player1special: "#20304080" });
  // Made solid again, a pinned colour that is its fallback's once more goes
  // back to following it (null: removed)
  const pinned = { player1special: "#20304080", player1wall: "#203040" };
  expect(slotColorChanges(pinned, "cap", one, 1)).toEqual({
    player1special: "#203040",
    player1wall: null,
  });
  const ownGlass = { player1special: "#203040", player1wall: "#20304080" };
  expect(slotColorChanges(ownGlass, "flatEdge", one, 1)).toEqual({
    player1wall: null,
  });
  // Both at once (Everything): the colours that follow follow still, as
  // they come out the same
  expect(slotColorChanges(colors, "all", one, 0.5)).toEqual({
    player1special: "#20304080",
    player1border: "#10203080",
  });
  expect(
    slotColorChanges({ ...colors, player1wall: "#aabbcc" }, "all", one, 0.5)
  ).toEqual({
    player1special: "#20304080",
    player1wall: "#aabbcc80",
    player1border: "#10203080",
  });
});

test("Reset puts each part's alpha back through its fallback", () => {
  const reference = { player1special: "#203040", player1border: "#102030" };
  // Glass on Flat Edges, reset: the Wall goes back to following
  expect(
    alphaChanges({ ...reference, player1wall: "#20304080" }, reference)
  ).toEqual({ player1wall: null });
  // Glass on Capstones (the Wall pinned), reset
  expect(
    alphaChanges(
      { ...reference, player1special: "#20304080", player1wall: "#203040" },
      reference
    )
  ).toEqual({ player1special: "#203040", player1wall: null });
  // A Wall of the reference's own keeps its alpha
  expect(
    alphaChanges(
      { ...reference, player1wall: "#ff000080" },
      { ...reference, player1wall: "#ff0000" }
    )
  ).toEqual({ player1wall: "#ff0000" });
  // A Wall the user gave its own colour keeps it, its alpha put back
  expect(
    alphaChanges({ ...reference, player1wall: "#ff000080" }, reference)
  ).toEqual({ player1wall: "#ff0000" });
});

const { parseImportedTheme } = require("../../src/themes.js");
const {
  exportSettings,
  importSettings,
} = require("../../src/settings/backup.js");

const distinct = () => {
  const theme = computeMissing(classic());
  delete theme.isBuiltIn;
  theme.id = "distinct";
  theme.name = "Distinct";
  Object.assign(theme.colors, {
    player1wall: "#ff0000",
    player1capborder: "#00ff00",
    player2wall: "#0000ff",
    player2capborder: "#ffff00",
  });
  return theme;
};
const OWN = [
  "player1wall",
  "player1capborder",
  "player2wall",
  "player2capborder",
];

test("a theme code carries the Wall and Capstone Border, and only if set", () => {
  const imported = parseImportedTheme(
    JSON.stringify(themeForExport(distinct()))
  );
  OWN.forEach((key) =>
    expect(imported.colors[key]).toBe(distinct().colors[key])
  );
  // An old code, without them: none added, its walls the capstone colour
  const old = themeForExport(computeMissing(classic()));
  delete old.isBuiltIn;
  old.name = "Old";
  const plain = parseImportedTheme(JSON.stringify(old));
  OWN.forEach((key) => expect(key in plain.colors).toBe(false));
  expect(pieceColor(plain.colors, "player1wall")).toBe(
    plain.colors.player1special
  );
  // Written out again, unchanged
  expect(JSON.stringify(themeForExport(plain).colors)).toBe(
    JSON.stringify(old.colors)
  );
});

test("a backup carries the Wall and Capstone Border", () => {
  const storageOf = (map) => ({
    has: (key) => map.has(key),
    getItem: (key) => map.get(key),
    set: (key, value) => map.set(key, value),
    remove: (key) => map.delete(key),
  });
  const before = new Map([["themes", [distinct()]]]);
  const file = JSON.parse(JSON.stringify(exportSettings(storageOf(before))));
  const after = new Map();
  importSettings(storageOf(after), file);
  const [theme] = after.get("themes");
  OWN.forEach((key) =>
    expect(theme.colors[key], key).toBe(distinct().colors[key])
  );
});
