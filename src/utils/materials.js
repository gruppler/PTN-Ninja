// The 3D view's materials: what each part of the board and pieces is made of.
// Plain data and pure functions; a material has no colour (colours come from
// the theme), and a part is glass exactly when its theme colour is
// see-through. A slot's material is whole (its group's defaults fill in what
// it lacks), except `all`'s, which keeps only what it sets: a part taking
// all's gets what all sets and its own defaults for the rest, so that a
// texture for everything leaves the board's and frame's roughness alone.
import { cloneDeep, isEqual, isPlainObject } from "lodash";
import {
  COLOR_FALLBACKS,
  followsFallback,
  hasOwnColor,
  pieceColor,
} from "./pieceColors";

// The textures a material stores
export const TEXTURES = ["none", "stone", "wood", "metal"];
// A material's numbers, each 0..1; frost is glass's. "pattern" is how
// strongly the texture's pattern shows (the editor's Contrast: none at 0,
// bold at 1; on wood both its light and dark and how far its grain moves
// its colour about itself, scene3d/textures.js packMaterial), "scale" the
// size of its pattern (0.5 as drawn before it: scene3d/textures.js
// patternScale)
export const FIELDS = [
  "pattern",
  "scale",
  "uniqueness",
  "roughness",
  "sheen",
  "clearcoat",
  "bump",
  "frost",
];

// How the board's squares lay their pattern (a material's `orientation`;
// scene3d/layout.js orientationAngle): unbroken across them, as if cut from
// one slab, along the ranks or up the files; each square along the ranks,
// or up the files; a quarter turn apart like a checkerboard (the default);
// all at 45°; or a diagonal framed by the outer ring
export const ORIENTATIONS = [
  "seamlessHorizontal",
  "seamlessVertical",
  "horizontal",
  "vertical",
  "alternating",
  "diagonal",
  "framedDiagonal",
];
export const DEFAULT_ORIENTATION = "alternating";
// The orientations whose squares are one pattern, unbroken across them
export const SEAMLESS_ORIENTATIONS = ["seamlessHorizontal", "seamlessVertical"];
export const isSeamless = (orientation) =>
  SEAMLESS_ORIENTATIONS.includes(orientation);
// How the frame lays its pattern (its material's `orientation`;
// scene3d/textures.js): each rail its own, along it (the default); or one
// pattern over the whole frame, as if cut from one slab, its grain or its
// streaks left to right or front to back, fixed to the room: the frame
// never changes as the board turns or flips. Any other value a frame holds (every frame stored
// before had Alternating, unread) reads as Along the Rails.
export const FRAME_ORIENTATIONS = [
  "rails",
  "seamlessHorizontal",
  "seamlessVertical",
];
export const DEFAULT_FRAME_ORIENTATION = "rails";
// Orientations once stored, by what they draw now: Seamless, before it was
// two, ran along the ranks
const ORIENTATIONS_RENAMED = { seamless: "seamlessHorizontal" };
// The slots that draw the board's squares, whose orientation is one of
// ORIENTATIONS (the frame's is one of FRAME_ORIENTATIONS; every other
// slot's is the default, and unread: a piece's pattern is turned its own
// way by Uniqueness)
export const ORIENTED_SLOTS = ["board", "board1", "board2"];

// How a piece shows the theme's piece border (a material's `border`;
// scene3d/materials.js uRimOn): round each of its broad faces, as the 2D
// board draws it seen face on (the default); along every edge of the piece;
// or not at all. A piece's own: Everything's, the flats' (and so the walls',
// flats stood on edge) and the capstones' hold one, each player's while the
// players differ; every other slot's is the default, and unread.
export const BORDERS = ["ring", "edge", "none"];
export const DEFAULT_BORDER = "ring";
export const BORDERED_SLOTS = ["all", "flat", "cap"];
// The borders a capstone holds: it has no Edge (a capstone slot given Edge,
// stored, inherited from Everything or copied in, holds Ring; Everything
// itself may say Edge, for the flats)
export const CAP_BORDERS = ["ring", "none"];
export const drawnBorder = (border, slot) => {
  border = BORDERS.includes(border) ? border : DEFAULT_BORDER;
  return slot === "cap" && !CAP_BORDERS.includes(border)
    ? DEFAULT_BORDER
    : border;
};
// The border a slot holds: a piece's as it draws it (a capstone's Edge is
// Ring), the default on every slot that holds none
const slotBorder = (border, slot) =>
  BORDERED_SLOTS.includes(slot) ? drawnBorder(border, slot) : DEFAULT_BORDER;

export const PIECE_SLOTS = [
  "flat",
  "flatEdge",
  "flatBorder",
  "cap",
  "capBorder",
];
export const BOARD_SLOTS = ["board", "board1", "board2", "panel", "frame"];

// Where a slot without its own material takes one from
export const SLOT_PARENT = {
  flat: "all",
  flatEdge: "flat",
  flatBorder: "flat",
  cap: "all",
  capBorder: "cap",
  board: "all",
  board1: "board",
  board2: "board",
  panel: "board",
  frame: "all",
};

// Which defaults a slot's missing numbers take
export const SLOT_GROUP = {
  flat: "piece",
  flatEdge: "piece",
  flatBorder: "piece",
  cap: "piece",
  capBorder: "piece",
  board: "board",
  board1: "board",
  board2: "board",
  panel: "panel",
  frame: "frame",
  all: "piece",
};

const material = (roughness) => ({
  texture: "none",
  pattern: 0.5,
  scale: 0.5,
  uniqueness: 0.5,
  roughness,
  sheen: 0,
  clearcoat: 0,
  bump: 0.5,
  frost: 0,
  // Scale along the board's rows (Y) and up the stack's height (Z); Scale
  // is along the board's columns (X). Null for the same as Scale.
  scaleY: null,
  scaleZ: null,
  orientation: DEFAULT_ORIENTATION,
  border: DEFAULT_BORDER,
});

// Today's look: a part with no material, or whose material lacks a number
// (and the look of "none")
export const DEFAULTS = {
  piece: material(0.5),
  board: material(0.8),
  panel: material(0.8),
  frame: { ...material(0.6), orientation: DEFAULT_FRAME_ORIENTATION },
};

// Each texture's own look, by group: what a part given that texture starts
// from (the editor's choice of a texture, and its Reset to the texture's
// defaults), and what a stored material of that texture lacks of its
// numbers. Only what differs from DEFAULTS is listed, and only numbers (a
// material's fields, Scale Y and Z among them): a look never holds a
// piece's border or how the board lays its pattern (Craig, 2026-11-29: "no
// material should change settings like those"). Tuned by eye at High
// (task-10-fix2); metal's board and pieces Craig's (task 24): a metal board
// brushed along each square's pattern, fine along it and coarse across it.
export const TEXTURE_LOOKS = {
  none: {},
  stone: {
    piece: { roughness: 0.45, clearcoat: 0.15 },
    board: { roughness: 0.6, bump: 0.4 },
    panel: { roughness: 0.6, bump: 0.4 },
    frame: { roughness: 0.55 },
  },
  wood: {
    piece: { roughness: 0.6, sheen: 0.15, pattern: 0.6 },
    board: { roughness: 0.7, pattern: 0.6 },
    panel: { roughness: 0.7, pattern: 0.6 },
    frame: { roughness: 0.65, pattern: 0.6 },
  },
  metal: {
    piece: { roughness: 0.1, sheen: 0.3, clearcoat: 0.25, bump: 0.05 },
    board: {
      pattern: 0.05,
      scale: 0.95,
      scaleY: 0.1,
      scaleZ: 1,
      uniqueness: 0.3,
      roughness: 0.35,
      clearcoat: 0.4,
      bump: 0.1,
    },
    panel: { roughness: 0.5, pattern: 0.4 },
    frame: { roughness: 0.4 },
  },
};

// How metal a texture is: Metal fully, every other not at all.
// Decided by the texture alone (since task 20 no setting of a material's:
// a stored metalness is dropped on read); scene3d/textures.js packMaterial
// gives it to the shader.
export const textureMetalness = (texture) => (texture === "metal" ? 1 : 0);

// The look a part of `group` takes with `texture`: every number
export function textureDefaults(texture, group = "piece") {
  texture = TEXTURES.includes(texture) ? texture : "none";
  const looks = TEXTURE_LOOKS[texture] || {};
  return {
    ...cloneDeep(DEFAULTS[group] || DEFAULTS.piece),
    ...cloneDeep(looks[group] || looks.piece || {}),
    texture,
  };
}

const emptyPlayer = () => {
  const player = {};
  PIECE_SLOTS.forEach((slot) => (player[slot] = null));
  return player;
};

export function emptyMaterialSet() {
  const set = {
    all: null,
    players: { sync: true, 1: emptyPlayer(), 2: emptyPlayer() },
  };
  BOARD_SLOTS.forEach((slot) => (set[slot] = null));
  return set;
}

const clamp = (value) => Math.min(1, Math.max(0, value));
const isNumber = (value) => typeof value === "number" && !Number.isNaN(value);

// Wood's Contrast for a material stored while its Color Variation was a
// slider of its own (folded into Contrast in task 20), its Noise (stored as
// `pattern`) beside it: the mean of the two, each as a share of what it was
// by default (OLD_WOOD_NOISE, OLD_WOOD_VARIATION), times the part's
// Contrast by default (task 21, fix 1). Wood stored at its old defaults
// reads at its default Contrast, whose look is nearest its old one; at
// both its old tops (1 and 1) it reads at 1; a wood of light and dark
// alone (Noise 1, Color Variation 0), now led by its colour variation,
// keeps about half its Contrast; one of colour variation alone, more.
// `pattern` is its Contrast as read; for all (no `group`), a Noise all
// does not set counts as its default, and a Contrast that comes out at the
// default is dropped, each part keeping its own.
const OLD_WOOD_NOISE = { piece: 0.65, board: 0.7, panel: 0.7, frame: 0.7 };
const OLD_WOOD_VARIATION = 0.5;
const carriedContrast = (input, pattern, group = null) => {
  if (input.texture !== "wood" || !isNumber(input.colorVariation)) {
    return pattern;
  }
  const part = group && OLD_WOOD_NOISE[group] ? group : "piece";
  const noise = isNumber(input.pattern)
    ? clamp(input.pattern) / OLD_WOOD_NOISE[part]
    : 1;
  const variation = clamp(input.colorVariation) / OLD_WOOD_VARIATION;
  const fallback = TEXTURE_LOOKS.wood[part].pattern;
  const carried = clamp((fallback * (noise + variation)) / 2);
  return !group && !isNumber(input.pattern) && carried === fallback
    ? undefined
    : carried;
};
const isPlayer = (player) => player === 1 || player === 2;

export function normalizeMaterial(input, group = "piece") {
  if (!isPlainObject(input)) {
    return null;
  }
  const result = {
    texture: TEXTURES.includes(input.texture) ? input.texture : "none",
  };
  const defaults = textureDefaults(result.texture, group);
  FIELDS.forEach((field) => {
    const value = input[field];
    result[field] =
      typeof value === "number" && !Number.isNaN(value)
        ? clamp(value)
        : defaults[field];
  });
  result.pattern = carriedContrast(input, result.pattern, group);
  result.scaleY = isNumber(input.scaleY) ? clamp(input.scaleY) : null;
  result.scaleZ = isNumber(input.scaleZ) ? clamp(input.scaleZ) : null;
  // (none has no pattern to lay; Random and Aligned, no longer offered,
  // are the default; Seamless is Seamless Horizontal. The frame's own are
  // kept too: normalizeSlot keeps each slot's.)
  const orientation = Object.prototype.hasOwnProperty.call(
    ORIENTATIONS_RENAMED,
    input.orientation
  )
    ? ORIENTATIONS_RENAMED[input.orientation]
    : input.orientation;
  result.orientation =
    result.texture !== "none" &&
    (ORIENTATIONS.includes(orientation) ||
      FRAME_ORIENTATIONS.includes(orientation))
      ? orientation
      : (DEFAULTS[group] || DEFAULTS.piece).orientation;
  result.border = BORDERS.includes(input.border)
    ? input.border
    : DEFAULT_BORDER;
  return result;
}

// A slot's material as normalizeMaterial gives it: its orientation one the
// slot holds (the board's squares' one of ORIENTATIONS, the frame's one of
// FRAME_ORIENTATIONS), else the slot's default; and its border unless it is
// a piece's
const slotOrientation = (orientation, slot) => {
  if (slot === "frame") {
    return FRAME_ORIENTATIONS.includes(orientation)
      ? orientation
      : DEFAULT_FRAME_ORIENTATION;
  }
  return ORIENTED_SLOTS.includes(slot) && ORIENTATIONS.includes(orientation)
    ? orientation
    : DEFAULT_ORIENTATION;
};
const normalizeSlot = (input, slot) => {
  const material = normalizeMaterial(input, SLOT_GROUP[slot]);
  if (material) {
    // (the frame's as stored: Seamless, once the squares' only, is not one
    // a frame ever held)
    material.orientation = slotOrientation(
      slot === "frame" && material.texture !== "none"
        ? input.orientation
        : material.orientation,
      slot
    );
  }
  if (material) {
    material.border = slotBorder(material.border, slot);
  }
  return material;
};

// all's material: only the numbers it sets (each clamped), and its texture
// ("none" unless one is set)
const normalizeAll = (input) => {
  if (!isPlainObject(input)) {
    return null;
  }
  const result = {
    texture: TEXTURES.includes(input.texture) ? input.texture : "none",
  };
  FIELDS.forEach((field) => {
    if (isNumber(input[field])) {
      result[field] = clamp(input[field]);
    }
  });
  const pattern = carriedContrast(input, result.pattern);
  if (pattern !== undefined) {
    result.pattern = pattern;
  }
  // (Scale Y and Z as Scale is; no orientation: all is not the squares'
  // own)
  ["scaleY", "scaleZ"].forEach((field) => {
    if (isNumber(input[field])) {
      result[field] = clamp(input[field]);
    }
  });
  // (its border, when it sets one, reaches the pieces)
  if (BORDERS.includes(input.border)) {
    result.border = input.border;
  }
  return result;
};

export function normalizeMaterialSet(input) {
  const set = emptyMaterialSet();
  if (!isPlainObject(input)) {
    return set;
  }
  set.all = normalizeAll(input.all);
  BOARD_SLOTS.forEach((slot) => {
    set[slot] = normalizeSlot(input[slot], slot);
  });
  const players = input.players;
  if (isPlainObject(players)) {
    if (typeof players.sync === "boolean") {
      set.players.sync = players.sync;
    }
    [1, 2].forEach((player) => {
      const slots = players[player];
      if (isPlainObject(slots)) {
        PIECE_SLOTS.forEach((slot) => {
          set.players[player][slot] = normalizeSlot(slots[slot], slot);
        });
      }
    });
  }
  return set;
}

// Any slot that shows has a material; with sync on, player 2's slots are
// hidden and do not count
export function hasMaterials(set) {
  set = normalizeMaterialSet(set);
  const players = set.players.sync ? [1] : [1, 2];
  return (
    !!set.all ||
    BOARD_SLOTS.some((slot) => !!set[slot]) ||
    players.some((player) =>
      PIECE_SLOTS.some((slot) => !!set.players[player][slot])
    )
  );
}

// A slot's own material in a normalised set, or null. With sync on, both
// players read player 1's; a player other than 1 or 2 has none.
const own = (set, slot, player) => {
  if (PIECE_SLOTS.includes(slot)) {
    const slots = set.players[set.players.sync ? 1 : player];
    return (isPlayer(player) || set.players.sync) && slots ? slots[slot] : null;
  }
  return set[slot] || null;
};

// The slot a slot's material comes from, by its own and its parents', or
// null when none has one
const sourceSlot = (set, slot, player) => {
  for (let at = slot; at; at = SLOT_PARENT[at]) {
    if (own(set, at, player)) {
      return at;
    }
  }
  return null;
};

// A slot's material: its own or its nearest parent's; all's over the
// slot's own defaults. A slot that holds no border takes none from its
// parent (a Flat Border is drawn with its flat's material, not its border).
const resolveSlot = (set, slot, player) => {
  const from = sourceSlot(set, slot, player);
  let material;
  if (from === "all") {
    material = {
      ...textureDefaults(set.all.texture, SLOT_GROUP[slot]),
      ...cloneDeep(set.all),
    };
  } else {
    material = from
      ? cloneDeep(own(set, from, player))
      : cloneDeep(DEFAULTS[SLOT_GROUP[slot]]);
  }
  material.border = slotBorder(material.border, slot);
  return material;
};

// A slot's material as it is drawn (resolveSlot), from any set
export function slotMaterial(set, slot, player = 1) {
  return resolveSlot(normalizeMaterialSet(set), slot, player);
}

export function resolveMaterials(set) {
  set = normalizeMaterialSet(set);
  const pieces = {};
  [1, 2].forEach((player) => {
    pieces[player] = {};
    PIECE_SLOTS.forEach((slot) => {
      pieces[player][slot] = resolveSlot(set, slot, player);
    });
  });
  return {
    pieces,
    board1: resolveSlot(set, "board1"),
    board2: resolveSlot(set, "board2"),
    panel: resolveSlot(set, "panel"),
    frame: resolveSlot(set, "frame"),
  };
}

// What a part shows: glass below an alpha of 1, at that alpha and the
// material's frost; else its texture, opaque and unfrosted
export function slotLook(material, alpha) {
  material = normalizeMaterial(material) || cloneDeep(DEFAULTS.piece);
  alpha = isNumber(alpha) ? clamp(alpha) : 1;
  if (alpha < 1) {
    return { ...material, texture: "glass", alpha, frost: material.frost };
  }
  return { ...material, texture: material.texture, alpha: 1, frost: 0 };
}

// The set that shows: the one the Materials dialog edits while it is open
// (`editing`, "theme" or "mine"); else the theme's when it has materials
// and the switch is off, else the global one
export function shownMaterialSet(ui, editing = null) {
  ui = ui || {};
  return (editing || normalMaterialTarget(ui)) === "theme"
    ? normalizeMaterialSet(ui.theme && ui.theme.materials)
    : normalizeMaterialSet(ui.board3DMaterials);
}

// Whose materials show with the Materials dialog closed: "theme" or "mine"
export function normalMaterialTarget(ui) {
  ui = ui || {};
  return hasMaterials(ui.theme && ui.theme.materials) &&
    !ui.board3DMaterialsOverTheme
    ? "theme"
    : "mine";
}

// For the editor: "own", a parent slot id, "all" or "default"
export function slotSource(set, slot, player = 1) {
  set = normalizeMaterialSet(set);
  const from = sourceSlot(set, slot, player);
  if (from === slot) {
    return "own";
  }
  return from || "default";
}

// Pure edits, each a new set. A player other than 1 or 2 changes nothing
// (with sync on, a piece slot ignores `player` and writes player 1's).
export function setSlot(set, slot, player, material) {
  set = normalizeMaterialSet(cloneDeep(set));
  material =
    slot === "all" ? normalizeAll(material) : normalizeSlot(material, slot);
  if (PIECE_SLOTS.includes(slot)) {
    if (set.players.sync) {
      set.players[1][slot] = material;
    } else if (isPlayer(player)) {
      set.players[player][slot] = material;
    }
  } else if (slot === "all" || BOARD_SLOTS.includes(slot)) {
    set[slot] = material;
  }
  return set;
}

// The set as Everything's alone when every part shows the same material
// (glass aside: that is the theme's colours), and every piece the same
// border, else as it is
export function collapse(set) {
  set = normalizeMaterialSet(set);
  const resolved = resolveMaterials(set);
  const players = set.players.sync ? [1] : [1, 2];
  // (the border compared among the pieces that hold one alone; the frame
  // along its rails as every other part laid its default way: all holds
  // neither)
  const unbordered = ({ border, ...material }) =>
    material.orientation === DEFAULT_FRAME_ORIENTATION
      ? { ...material, orientation: DEFAULT_ORIENTATION }
      : material;
  const parts = [
    ...players.flatMap((player) =>
      PIECE_SLOTS.map((slot) => resolved.pieces[player][slot])
    ),
    resolved.board1,
    resolved.board2,
    resolved.panel,
    resolved.frame,
  ].map(unbordered);
  // (Everything's border is the flats'; the capstones must hold what it
  // gives them: the same, or Ring for Edge)
  const border = resolved.pieces[players[0]].flat.border;
  const pieces = players.flatMap((player) => [
    resolved.pieces[player].flat.border === border,
    resolved.pieces[player].cap.border === drawnBorder(border, "cap"),
  ]);
  if (
    !parts.every((part) => isEqual(part, parts[0])) ||
    pieces.includes(false)
  ) {
    return set;
  }
  const collapsed = emptyMaterialSet();
  collapsed.players.sync = set.players.sync;
  collapsed.all = { ...cloneDeep(parts[0]), border };
  return collapsed;
}

export function setSync(set, on) {
  set = normalizeMaterialSet(cloneDeep(set));
  if (!on) {
    set.players[2] = cloneDeep(set.players[1]);
  }
  set.players.sync = !!on;
  return set;
}

export function copyPlayer(set, from, to) {
  set = normalizeMaterialSet(cloneDeep(set));
  if (isPlayer(from) && isPlayer(to)) {
    set.players[to] = cloneDeep(set.players[from]);
  }
  return set;
}

// Which of a player's colours a slot is drawn in: a flat's (and a wall's
// broad faces'), the Wall colour on their edges, the Capstone colour, the
// Border and the Capstone Border
const PIECE_COLOR = {
  flat: "flat",
  flatEdge: "wall",
  cap: "special",
  flatBorder: "border",
  capBorder: "capborder",
};
// A player's piece colours, in that order
const PLAYER_COLORS = ["flat", "wall", "special", "border", "capborder"];

// The theme colour keys a slot's opacity lives in. `slot` is a slot id or
// "all"; options that are given but not an object give none.
export function slotColors(slot, options = {}) {
  if (!isPlainObject(options)) {
    return [];
  }
  const { player = 1, sync = true, checker = false, shaped = false } = options;
  if (slot === "all") {
    const keys = [];
    [1, 2].forEach((p) =>
      PLAYER_COLORS.forEach((c) => keys.push(`player${p}${c}`))
    );
    return keys;
  }
  if (PIECE_COLOR[slot]) {
    if (!sync && !isPlayer(player)) {
      return [];
    }
    const players = sync ? [1, 2] : [player];
    return players.map((p) => `player${p}${PIECE_COLOR[slot]}`);
  }
  switch (slot) {
    case "board":
      // (the dark squares' colour is drawn on a checkered board, and on a
      // styled one as the ground between the squares)
      return checker || shaped ? ["board1", "board2"] : ["board1"];
    case "board1":
      return ["board1"];
    case "board2":
      return ["board2"];
    case "panel":
      return ["board3"];
    case "frame":
      return ["secondary"];
    default:
      return [];
  }
}

// A hex colour as [rrggbb, alpha], or null if it isn't one
const parseHex = (hex) => {
  if (typeof hex !== "string") {
    return null;
  }
  let digits = hex.trim().replace(/^#/, "").toLowerCase();
  if (!/^[0-9a-f]+$/.test(digits)) {
    return null;
  }
  if (digits.length === 3 || digits.length === 4) {
    digits = digits
      .split("")
      .map((d) => d + d)
      .join("");
  }
  if (digits.length !== 6 && digits.length !== 8) {
    return null;
  }
  const alpha = digits.length === 8 ? parseInt(digits.slice(6), 16) / 255 : 1;
  return [digits.slice(0, 6), alpha];
};

const alphaOf = (hex) => {
  const parsed = parseHex(hex);
  return parsed ? parsed[1] : 1;
};

// The lowest alpha among a slot's colours (1 for none), each the colour
// that paints it (a Wall or Capstone Border of its own, else the one it
// follows): the part is glass below 1
export function slotAlpha(colors, slot, options) {
  colors = colors || {};
  return slotColors(slot, options).reduce(
    (lowest, key) => Math.min(lowest, alphaOf(pieceColor(colors, key))),
    1
  );
}

// `hex` at `alpha`: #rrggbb when opaque, else #rrggbbaa. A colour that isn't
// hex, or an alpha that isn't a number, comes back as it is.
export function withAlpha(hex, alpha) {
  const parsed = parseHex(hex);
  if (!parsed || !isNumber(alpha)) {
    return hex;
  }
  const byte = Math.round(clamp(alpha) * 255);
  if (byte >= 255) {
    return "#" + parsed[0];
  }
  return "#" + parsed[0] + byte.toString(16).padStart(2, "0");
}

// Whether a Wall or Capstone Border follows the colour it falls back to is
// the theme's own state, never read from the colours being equal: its key
// absent, it follows; present, it is a colour of its own, even one equal
// to the colour it would follow. A Glass or Opacity write gives one its own
// colour only to keep it as it is drawn (pinColors); only Reset (to a
// reference theme in which it follows) or the theme editor's link takes
// one away.

// `changes` (a slot's, whose colours are `keys`) with each colour that
// follows one these change, and isn't one of the slot's own, given its own
// colour: the one it showed before (so Glass on Capstones leaves the edges
// as they were)
const pinColors = (colors, changes, keys) => {
  Object.entries(COLOR_FALLBACKS).forEach(([key, source]) => {
    if (!hasOwnColor(colors, key) && !keys.includes(key) && source in changes) {
      const parsed = parseHex(colors[source]);
      if (parsed) {
        changes[key] = withAlpha(colors[source], parsed[1]);
      }
    }
  });
  return changes;
};

// The colour writes for a slot, only those that change: `alpha` a number
// sets each of its colours to it; "glass" leaves see-through colours as they
// are and gives opaque ones 0.5. Each colour is read as it paints the part
// (a Wall or Capstone Border with none of its own, the colour it follows),
// and written as its own, unless it follows another colour this slot
// writes too (Everything), which it goes on following; a colour that
// follows one written here, and isn't written, is kept as it was
// (pinColors).
export function slotColorChanges(colors, slot, options, alpha) {
  return partsColorChanges(colors, [[slot, options]], alpha);
}

// The colour writes for one edit to several parts at once (the editor's
// open part and the parts linked to it), each `[slot, options]`: each
// part's own writes as slotColorChanges gives them, then the pins for the
// whole edit together, so that a colour one of its parts writes is never
// pinned back by another's change (Flat Edges and Capstones together: the
// Wall written with the Capstone colour, not pinned at its old one).
export function partsColorChanges(colors, parts, alpha) {
  colors = colors || {};
  const changes = {};
  if (alpha !== "glass" && !isNumber(alpha)) {
    return changes;
  }
  const written = [];
  parts.forEach(([slot, options]) => {
    const keys = slotColors(slot, options);
    written.push(...keys);
    keys.forEach((key) => {
      // (one that follows a colour this part writes goes on following it)
      if (followsFallback(colors, key) && keys.includes(COLOR_FALLBACKS[key])) {
        return;
      }
      const color = pieceColor(colors, key);
      const parsed = parseHex(color);
      if (!parsed) {
        return;
      }
      const current = withAlpha(color, parsed[1]);
      let next;
      if (alpha === "glass") {
        next = parsed[1] < 1 ? current : withAlpha(color, 0.5);
      } else {
        next = withAlpha(color, alpha);
      }
      if (next !== current) {
        changes[key] = next;
      }
    });
  });
  return pinColors(colors, changes, written);
}

// Every colour whose alpha Glass and Opacity write (slotColorChanges')
export const GLASS_COLORS = [
  ...[1, 2].flatMap((p) => PLAYER_COLORS.map((c) => `player${p}${c}`)),
  "board1",
  "board2",
  "board3",
  "secondary",
];

// The colour writes that put back `reference`'s alpha on each of
// GLASS_COLORS that differs from it, its colour kept, each read as it
// paints its part (slotColorChanges'); and each Wall and Capstone Border
// following, or not, as in `reference`: one that follows there and has a
// colour of its own here is taken away (null), one that has its own there
// and follows here is given its own colour back, as drawn, at that alpha.
// Applied, the theme's piece colours are `reference`'s alphas and its
// state, key for key.
export function alphaChanges(colors, reference) {
  colors = colors || {};
  reference = reference || {};
  const changes = {};
  GLASS_COLORS.forEach((key) => {
    if (key in COLOR_FALLBACKS && !hasOwnColor(reference, key)) {
      if (hasOwnColor(colors, key)) {
        changes[key] = null;
      }
      return;
    }
    const color = pieceColor(colors, key);
    const parsed = parseHex(color);
    const wanted = pieceColor(reference, key);
    if (parsed && parseHex(wanted)) {
      const alpha = alphaOf(wanted);
      if (
        Math.round(alpha * 255) !== Math.round(parsed[1] * 255) ||
        !hasOwnColor(colors, key)
      ) {
        changes[key] = withAlpha(color, alpha);
      }
    }
  });
  return changes;
}

// The look a landing piece sounds, as the scene draws it: a flat or a wall
// (a flat stood on edge) its flat slot at the flat colour's alpha; a
// capstone its cap slot at the Capstone colour's (`alphas.special`). A
// player other than 1 or 2 sounds the default material.
export function soundMaterial(resolved, player, kind, alphas) {
  alphas = alphas || {};
  const pieces =
    (resolved &&
      resolved.pieces &&
      isPlayer(player) &&
      resolved.pieces[player]) ||
    {};
  if (kind === "cap") {
    return slotLook(pieces.cap, alphas.special).texture;
  }
  return slotLook(pieces.flat, alphas.flat).texture;
}
