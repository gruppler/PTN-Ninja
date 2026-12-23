// What a landing piece lands on, as the 3D board would show it: the material
// its sound is made with beside the piece's own (clack.js's `surface`).
// Plain: no three.js.
import { parseHexRgba } from "../themes";
import {
  resolveMaterials,
  shownMaterialSet,
  slotLook,
  soundMaterial,
} from "../utils/materials";

// The alpha of a theme colour, 1 if it has none
const alphaOf = (color) => {
  const rgba = parseHexRgba(color);
  return rgba && typeof rgba.a === "number" && !Number.isNaN(rgba.a)
    ? rgba.a
    : 1;
};

// Whether a square is a light one (Game/Board/Square.js's isLight): a1 is
// dark
const isLight = (coord) =>
  ("abcdefgh".indexOf(coord[0]) + Number(coord.slice(1)) - 1) % 2 === 1;

// The materials the board shows now
const resolved = (state) =>
  resolveMaterials(
    shownMaterialSet(
      state.ui,
      state.themeEditor && state.themeEditor.materialsTarget
    )
  );

/**
 * The look a player's piece of `kind` ("flat", "wall" or "cap") sounds, as
 * 3D would show it now, in every board view: its material, or glass if its
 * colour is see-through (a wall sounds as a flat of the same player)
 */
export const pieceMaterial = (state, player, kind = "flat") => {
  const colors = (state.ui.theme && state.ui.theme.colors) || {};
  return soundMaterial(resolved(state), player, kind, {
    flat: alphaOf(colors[`player${player}flat`]),
    special: alphaOf(colors[`player${player}special`]),
  });
};

// The look of the squares of one kind: "board1", the light squares (and
// every square of a board that isn't checkered), or "board2", the dark ones
const squareLook = (state, slot) => {
  const colors = (state.ui.theme && state.ui.theme.colors) || {};
  return slotLook(resolved(state)[slot], alphaOf(colors[slot])).texture;
};

// The kind of square a coordinate is, as the board draws it: dark squares
// are drawn only on a checkered board
const slotOf = (state, coord) =>
  state.ui.theme && state.ui.theme.boardChecker && coord && !isLight(coord)
    ? "board2"
    : "board1";

/**
 * The look of the square at `coord`, as 3D would show it, in every board
 * view: its material, or glass if its colour is see-through
 */
export const squareMaterial = (state, coord) =>
  squareLook(state, slotOf(state, coord));

/**
 * The looks a theme gives the 3D board, whatever view shows now: `piece`,
 * the first player's flats; `other`, the second's; `board`, the light
 * squares'. `ui` is the settings with that theme as their `theme`;
 * `editing` as shownMaterialSet's.
 */
export const themeLooks = (ui, editing = null) => {
  const colors = (ui && ui.theme && ui.theme.colors) || {};
  const set = resolveMaterials(shownMaterialSet(ui, editing));
  const flat = (player) =>
    soundMaterial(set, player, "flat", {
      flat: alphaOf(colors[`player${player}flat`]),
    });
  return {
    piece: flat(1),
    other: flat(2),
    board: slotLook(set.board1, alphaOf(colors.board1)).texture,
  };
};

/**
 * What one of landingsOf's landings lands on: `surface`, the look of the
 * piece under it or of its square; and for a smash `beneath`, the look of
 * what lies under the wall. A piece beneath sounds as its owner's flat (a
 * wall is a flat stood on edge).
 */
export const surfaceOf = (state, landing) => {
  const lookOf = (piece) =>
    piece
      ? pieceMaterial(state, piece.player, "flat")
      : squareMaterial(state, landing.square);
  const surface = { surface: lookOf(landing.under) };
  if (landing.below !== undefined) {
    surface.beneath = lookOf(landing.below);
  }
  return surface;
};

/**
 * The looks in use now, each without repeats: both players' flats (their
 * walls with them) and capstones, and the squares'
 */
export const looksInUse = (state) => {
  const unique = (looks) => [...new Set(looks)];
  const boards =
    state.ui.theme && state.ui.theme.boardChecker
      ? [squareLook(state, "board1"), squareLook(state, "board2")]
      : [squareLook(state, "board1")];
  return {
    flats: unique([1, 2].map((player) => pieceMaterial(state, player, "flat"))),
    caps: unique([1, 2].map((player) => pieceMaterial(state, player, "cap"))),
    boards: unique(boards),
  };
};
