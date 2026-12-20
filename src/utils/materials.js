// The 3D view's materials: what each part of the board and pieces is made of.
// Plain data and pure functions; a material has no colour (colours come from
// the theme), and a piece's part is glass exactly when its theme colour is
// see-through (the board, panel and frame never are: a see-through colour
// there is for blending, as the 2D board composites it; task 47). A slot's
// material is whole (its group's defaults fill in what it lacks), except
// `all`'s, which keeps only what it sets: a part taking all's gets what all
// sets and its own defaults for the rest, so that a texture for everything
// leaves the board's and frame's roughness alone.
import { cloneDeep, isEqual, isPlainObject, pick } from "lodash";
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
// The relief's own numbers, kept only on a texture with a relief
// (RELIEF_TEXTURES: stone, wood and brushed metal): its Cavity (task 40;
// stone's and metal's since task 70), 0 to 1, how far its colour darkens in
// the relief's low places and lifts on its high ones, scaled by Bump
// (scene3d/textures.js TEXTURE_FRAGMENT). Dropped from any other texture.
// Absent, it is its texture's own (DEFAULT_CAVITY, in textureDefaults); 0
// is kept as any number is, so that a part at Cavity 0 stays at 0 when the
// default is another.
export const RELIEF_FIELDS = ["cavity"];
export const RELIEF_TEXTURES = ["stone", "wood", "metal"];
// Each relief texture's Cavity by default (task 70, Craig: "The default
// should be a reasonable value, not zero")
export const DEFAULT_CAVITY = { stone: 0.5, wood: 0.5, metal: 0.5 };

// How the board's squares lay their pattern, four fields of a material
// (scene3d/layout.js squarePattern):
// - `layout`: one unbroken pattern across the squares, as if cut from one
//   slab ("seamless"); every square its own cut, all at `angle` ("each");
//   or every square its own cut, those of odd file + rank a quarter turn on
//   ("alternating", the default)
// - `angle`: the pattern's direction on the squares inside the rings, in
//   degrees, counter-clockwise from the files' way (a to h) seen from
//   above: 0 to 165 in steps of 15
// - `rings`: how many rings of squares, counted in from the board's edge,
//   follow the edge instead: 0 to 4 (4, all, on every size)
// - `ringAngle`: a ring square's direction from its own edge: 0 along it,
//   90 toward the centre; as `angle`
export const LAYOUTS = ["seamless", "each", "alternating"];
export const DEFAULT_LAYOUT = "alternating";
export const ANGLE_STEP = 15;
export const MAX_RINGS = 4;
export const LAYING_FIELDS = ["layout", "angle", "rings", "ringAngle"];
// How the frame lays its pattern: each rail its own, along it; or one
// pattern over the whole frame, fixed to the room, at its `angle` (0 left
// to right from White's seat, 90 front to back: One Piece, the default
// since task 47, Craig: "I think frame should be one piece by default"). It
// holds no rings.
export const FRAME_LAYOUTS = ["rails", "seamless"];
export const DEFAULT_FRAME_LAYOUT = "seamless";
// Whether a layout is one pattern, unbroken across the squares (or the
// frame)
export const isSeamless = (layout) => layout === "seamless";
// The slots that draw the board's squares, which hold every way of
// laying (the frame's are FRAME_LAYOUTS and its angle; every other slot's
// are the default, and unread: a piece's pattern is turned its own way by
// Uniqueness)
export const ORIENTED_SLOTS = ["board", "board1", "board2"];

// The order the material editor shows a part's fields in, under its
// texture and a piece's border (every one that applies, at once): how the
// pattern is laid, the pattern itself, then the surface (Scale Y and Z
// with Scale; Glass shows Opacity and Frost alone; Cavity, on a texture
// with a relief alone, after Bump, which scales it: task 40). Craig's,
// 2026-11-30: one list, which the editor and its tests both read.
export const FIELD_ORDER = [
  ...LAYING_FIELDS,
  "uniqueness",
  "scale",
  "pattern",
  "bump",
  "cavity",
  "roughness",
  "clearcoat",
  "sheen",
];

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
  ...defaultLaying(),
  border: DEFAULT_BORDER,
});

// Today's look: a part with no material, or whose material lacks a number
// (and the look of "none")
export const DEFAULTS = {
  piece: material(0.5),
  board: material(0.8),
  panel: material(0.8),
  frame: { ...material(0.6), layout: DEFAULT_FRAME_LAYOUT },
};

// Each texture's own look, by group: what a part given that texture starts
// from (the editor's choice of a texture, and its Reset to the texture's
// defaults), and what a stored material of that texture lacks of its
// numbers (a relief's Cavity, DEFAULT_CAVITY, added by textureDefaults).
// Only what differs from DEFAULTS is listed (but wood's Contrast,
// Craig's 0.5 of 2026-11-30, written out), and only numbers (a
// material's fields, Scale Y and Z among them): a look never holds a
// piece's border or how the board lays its pattern (Craig, 2026-11-29: "no
// material should change settings like those"). Tuned by eye at High
// (task-10-fix2); metal's board and pieces Craig's (task 24): a metal board
// brushed along each square's pattern, fine along it and coarse across it.
export const TEXTURE_LOOKS = {
  none: {},
  stone: {
    // (Craig's default stone, 2026-11-30: clearcoat 0 and bump 0.5, the
    // defaults; its sheen 0.05, Craig's of 2026-12-02, 0.1 since task 36
    // halved what a Sheen draws: textures.js SHEEN_MAX)
    piece: { uniqueness: 1, roughness: 0.3, sheen: 0.1 },
    board: { roughness: 0.6, bump: 0.4 },
    panel: { roughness: 0.6, bump: 0.4 },
    frame: { roughness: 0.55 },
  },
  wood: {
    piece: { roughness: 0.6, sheen: 0.3, pattern: 0.5 },
    board: { roughness: 0.7, pattern: 0.5 },
    panel: { roughness: 0.7, pattern: 0.5 },
    frame: { roughness: 0.65, pattern: 0.5 },
  },
  metal: {
    piece: { roughness: 0.1, sheen: 0.6, clearcoat: 0.25, bump: 0.05 },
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

// The look a part of `group` takes with `texture`: every number (a
// relief's Cavity among them)
export function textureDefaults(texture, group = "piece") {
  texture = TEXTURES.includes(texture) ? texture : "none";
  const looks = TEXTURE_LOOKS[texture] || {};
  return {
    ...cloneDeep(DEFAULTS[group] || DEFAULTS.piece),
    ...cloneDeep(looks[group] || looks.piece || {}),
    ...(RELIEF_TEXTURES.includes(texture)
      ? { cavity: DEFAULT_CAVITY[texture] }
      : {}),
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

// An angle as stored: a number snapped to the nearest ANGLE_STEP and taken
// modulo 180 (0 to 165); anything else 0
export const snapAngle = (value) => {
  if (!isNumber(value)) {
    return 0;
  }
  const snapped = Math.round(value / ANGLE_STEP) * ANGLE_STEP;
  return ((snapped % 180) + 180) % 180;
};
// Rings as stored: an integer from 0 to MAX_RINGS; anything else 0
const ringsOf = (value) =>
  isNumber(value) ? Math.min(MAX_RINGS, Math.max(0, Math.round(value))) : 0;
const laying = (layout, angle = 0, rings = 0, ringAngle = 0) => ({
  layout,
  angle,
  rings,
  ringAngle,
});
// What the seven Orientations once stored (task 12, task 24) read as: each
// draws as it did. They are never written again.
export const ORIENTATION_LAYINGS = {
  seamlessHorizontal: laying("seamless", 0),
  // (Seamless, before it was two, ran along the ranks)
  seamless: laying("seamless", 0),
  seamlessVertical: laying("seamless", 90),
  horizontal: laying("each", 0),
  vertical: laying("each", 90),
  alternating: laying("alternating", 0),
  diagonal: laying("each", 45),
  framedDiagonal: laying("each", 45, 1),
  // (the frame's own)
  rails: laying("rails", 0),
};
// The frame's: its two Seamless and its Rails, and anything else (every
// frame stored before task 24 held Alternating, unread: it states no way
// of laying the frame's) the frame's default, One Piece since task 47.
// Seamless, before it was two, was the squares' alone: a frame never held
// it.
const FRAME_ORIENTATION_LAYINGS = {
  seamlessHorizontal: laying("seamless", 0),
  seamlessVertical: laying("seamless", 90),
  rails: laying("rails", 0),
};
const has = (object, key) =>
  typeof key === "string" && Object.prototype.hasOwnProperty.call(object, key);
// (a function, as DEFAULTS reads it before the rest is defined)
function defaultLaying(frame = false) {
  return {
    layout: frame ? DEFAULT_FRAME_LAYOUT : DEFAULT_LAYOUT,
    angle: 0,
    rings: 0,
    ringAngle: 0,
  };
}
// How a material lays its pattern, as stored: its own Layout, Angle, Rings
// and Ring Angle, when its Layout is one (`layouts`); else an old
// Orientation's, read through ORIENTATION_LAYINGS (or, for the frame,
// FRAME_ORIENTATION_LAYINGS); else the default (the frame's with
// `frameDefault`). Kept whatever the texture, as a piece's Border is:
// texture Painted has no pattern to lay, and draws them as the default
// (drawnLaying), but a texture chosen again lays it as before.
const readLaying = (input, frame = false, frameDefault = frame) => {
  const layouts = frame ? FRAME_LAYOUTS : [...LAYOUTS, ...FRAME_LAYOUTS];
  const fallback = defaultLaying(frameDefault);
  if (layouts.includes(input.layout)) {
    return laying(
      input.layout,
      snapAngle(input.angle),
      ringsOf(input.rings),
      snapAngle(input.ringAngle)
    );
  }
  const old = frame ? FRAME_ORIENTATION_LAYINGS : ORIENTATION_LAYINGS;
  if (has(old, input.orientation)) {
    return { ...old[input.orientation] };
  }
  return {
    ...fallback,
    angle: snapAngle(input.angle),
    rings: ringsOf(input.rings),
    ringAngle: snapAngle(input.ringAngle),
  };
};

// Wood's Contrast for a material stored while its Color Variation was a
// slider of its own (folded into Contrast in task 20), its Noise (stored as
// `pattern`) beside it: the mean of the two, each as a share of what it was
// by default (OLD_WOOD_NOISE, OLD_WOOD_VARIATION), times wood's Contrast
// by default as it was then (OLD_WOOD_CONTRAST: task 21, fix 1; wood's look
// is 0.5 since 2026-11-30, and a material stored before keeps the Contrast
// it was read at). Wood stored at its old defaults reads at that Contrast,
// whose look is nearest its old one; at
// both its old tops (1 and 1) it reads at 1; a wood of light and dark
// alone (Noise 1, Color Variation 0), now led by its colour variation,
// keeps about half its Contrast; one of colour variation alone, more.
// `pattern` is its Contrast as read; for all (no `group`), a Noise all
// does not set counts as its default, and the Contrast is kept, even one
// at 0.6 (fix round 2: wood's default is 0.5 now).
const OLD_WOOD_NOISE = { piece: 0.65, board: 0.7, panel: 0.7, frame: 0.7 };
const OLD_WOOD_VARIATION = 0.5;
const OLD_WOOD_CONTRAST = 0.6;
const carriedContrast = (input, pattern, group = null) => {
  if (input.texture !== "wood" || !isNumber(input.colorVariation)) {
    return pattern;
  }
  const part = group && OLD_WOOD_NOISE[group] ? group : "piece";
  const noise = isNumber(input.pattern)
    ? clamp(input.pattern) / OLD_WOOD_NOISE[part]
    : 1;
  const variation = clamp(input.colorVariation) / OLD_WOOD_VARIATION;
  const fallback = OLD_WOOD_CONTRAST;
  // (kept on Everything too, as on a part: wood's Contrast by default is
  // no longer the 0.6 it was read at)
  return clamp((fallback * (noise + variation)) / 2);
};
const isPlayer = (player) => player === 1 || player === 2;
// RELIEF_FIELDS as kept on a material of `texture`: on a relief texture,
// each that is a number (clamped, 0 among them), else its value in
// `defaults` where that has one (all's has none: it keeps only what it
// sets); on any other texture, none
const reliefFields = (input, texture, defaults = {}) => {
  const kept = {};
  if (RELIEF_TEXTURES.includes(texture)) {
    RELIEF_FIELDS.forEach((field) => {
      if (isNumber(input[field])) {
        kept[field] = clamp(input[field]);
      } else if (isNumber(defaults[field])) {
        kept[field] = defaults[field];
      }
    });
  }
  return kept;
};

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
  Object.assign(result, reliefFields(input, result.texture, defaults));
  // (how it lays its pattern, any slot's: normalizeSlot keeps each slot's
  // own; an old Orientation read as its fields, and never kept)
  Object.assign(result, readLaying(input, false, group === "frame"));
  result.border = BORDERS.includes(input.border)
    ? input.border
    : DEFAULT_BORDER;
  return result;
}

// How a part's material lays its pattern as it is drawn: its own Layout,
// Angle, Rings and Ring Angle, or, with texture Painted (no pattern to lay,
// its fields kept for when a texture is chosen again), the default (the
// frame's with `frame`)
export const drawnLaying = (material, frame = false) =>
  material && material.texture !== "none"
    ? pick(material, LAYING_FIELDS)
    : defaultLaying(frame);

// A slot's material as normalizeMaterial gives it, laid as the slot lays
// its pattern: the board's squares' as stored, the frame's by its own
// (FRAME_LAYOUTS, no rings), every other slot's the default; and its
// border unless it is a piece's
const normalizeSlot = (input, slot) => {
  const material = normalizeMaterial(input, SLOT_GROUP[slot]);
  if (material) {
    let laid = defaultLaying();
    if (slot === "frame") {
      laid = {
        ...readLaying(input, true),
        rings: 0,
        ringAngle: 0,
      };
    } else if (
      ORIENTED_SLOTS.includes(slot) &&
      LAYOUTS.includes(material.layout)
    ) {
      laid = pick(material, LAYING_FIELDS);
    }
    Object.assign(material, laid);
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
  // (Scale Y and Z as Scale is; no way of laying the pattern: all is not
  // the squares' own)
  ["scaleY", "scaleZ"].forEach((field) => {
    if (isNumber(input[field])) {
      result[field] = clamp(input[field]);
    }
  });
  Object.assign(result, reliefFields(input, result.texture));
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

// A set part as written out: its texture, and of its other fields only
// those that differ from what the part reads with its texture alone (its
// group's defaults for that texture, laid and bordered as the slot lays
// and borders, normalizeSlot's)
const minimizeSlot = (material, slot) => {
  const base = normalizeSlot({ texture: material.texture }, slot);
  const out = { texture: material.texture };
  Object.keys(material).forEach((field) => {
    if (field !== "texture" && !isEqual(material[field], base[field])) {
      out[field] = material[field];
    }
  });
  return out;
};

// The set as it is written out for a person (task 47: a theme's export,
// Copy and Share, the settings backup; never what is stored, which is
// whole: storedUI), the inverse of normalizeMaterialSet:
// normalizeMaterialSet(minimizeMaterialSet(x)) is normalizeMaterialSet(x).
// Each set part minimizeSlot's (a part set to its texture's own look alone
// is `{ texture }`, which is not the same as unset: it takes nothing from
// its parent); Everything's as it is kept (only what it sets); unset parts,
// a player with none set, `players` with neither and `sync` at its default
// (on) left out. An empty set is `{}`.
export function minimizeMaterialSet(input) {
  const set = normalizeMaterialSet(input);
  const out = {};
  if (set.all) {
    out.all = cloneDeep(set.all);
  }
  const players = {};
  [1, 2].forEach((player) => {
    const slots = {};
    PIECE_SLOTS.forEach((slot) => {
      const material = set.players[player][slot];
      if (material) {
        slots[slot] = minimizeSlot(material, slot);
      }
    });
    if (Object.keys(slots).length) {
      players[player] = slots;
    }
  });
  if (!set.players.sync) {
    players.sync = false;
  }
  if (Object.keys(players).length) {
    out.players = players;
  }
  BOARD_SLOTS.forEach((slot) => {
    if (set[slot]) {
      out[slot] = minimizeSlot(set[slot], slot);
    }
  });
  return out;
}

// A theme as written out: its materials minimizeMaterialSet's, or none at
// all where they are empty (or not a set); the theme itself untouched
export function minimizeThemeMaterials(theme) {
  if (!isPlainObject(theme) || !("materials" in theme)) {
    return theme;
  }
  const { materials, ...rest } = theme;
  const minimized = isPlainObject(materials)
    ? minimizeMaterialSet(materials)
    : {};
  return Object.keys(minimized).length
    ? { ...rest, materials: minimized }
    : rest;
}

// A theme with its materials whole (normalizeMaterialSet's), or none at all
// where they are not a set; the theme itself untouched
const wholeThemeMaterials = (theme) => {
  if (!isPlainObject(theme) || !("materials" in theme)) {
    return theme;
  }
  const { materials, ...rest } = theme;
  return isPlainObject(materials)
    ? { ...rest, materials: normalizeMaterialSet(materials) }
    : rest;
};

// A ui setting's value as stored (LocalStorage): my materials
// (`board3DMaterials`), the saved themes' (`themes`) and the shown theme's
// (`theme`) whole, so that a saved look stays as it is when a texture's
// look or a default changes later (one written out minimized, read back,
// is whole against the defaults it is read with); anything else as it is
export function storedUI(key, value) {
  switch (key) {
    case "board3DMaterials":
      return normalizeMaterialSet(value);
    case "themes":
      return Array.isArray(value) ? value.map(wholeThemeMaterials) : value;
    case "theme":
      return wholeThemeMaterials(value);
    default:
      return value;
  }
}

// A ui setting's value as written out for a person (the settings backup):
// material sets minimized, as the theme's export and Copy write them;
// anything else as it is
export function exportedUI(key, value) {
  switch (key) {
    case "board3DMaterials":
      return minimizeMaterialSet(value);
    case "themes":
      return Array.isArray(value) ? value.map(minimizeThemeMaterials) : value;
    case "theme":
      return minimizeThemeMaterials(value);
    default:
      return value;
  }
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
// material's frost (and none of a relief's own fields); else its texture,
// opaque and unfrosted
export function slotLook(material, alpha) {
  material = normalizeMaterial(material) || cloneDeep(DEFAULTS.piece);
  alpha = isNumber(alpha) ? clamp(alpha) : 1;
  if (alpha < 1) {
    const glass = { ...material, texture: "glass", alpha };
    RELIEF_FIELDS.forEach((field) => delete glass[field]);
    return glass;
  }
  return { ...material, texture: material.texture, alpha: 1, frost: 0 };
}

// Show My Materials (ui.board3DMyMaterials), where my materials show:
// "never", on no theme (a theme without materials of its own shows none,
// every part Painted); "unset", on a theme without materials of its own;
// "always", on every theme, over a theme's own
export const MY_MATERIALS = ["never", "unset", "always"];

// The setting `value` as it is held: one of MY_MATERIALS, else the old
// switch Use My Materials Over the Theme's (`overTheme`,
// ui.board3DMaterialsOverTheme) read into it: on, "always"; off or
// absent, "unset"
export function myMaterialsSetting(value, overTheme) {
  if (MY_MATERIALS.includes(value)) {
    return value;
  }
  return overTheme === true ? "always" : "unset";
}

// The set that shows: the one the Materials dialog edits while it is open
// (`editing`, "theme" or "mine"); else the one normalMaterialTarget names
export function shownMaterialSet(ui, editing = null) {
  ui = ui || {};
  switch (editing || normalMaterialTarget(ui)) {
    case "theme":
      return normalizeMaterialSet(ui.theme && ui.theme.materials);
    case "none":
      return normalizeMaterialSet(emptyMaterialSet());
    default:
      return normalizeMaterialSet(ui.board3DMaterials);
  }
}

// Whose materials show with the Materials dialog closed, by Show My
// Materials: "mine" with "always"; else "theme" when the theme has
// materials of its own; else "none" with "never", "mine" with "unset"
export function normalMaterialTarget(ui) {
  ui = ui || {};
  const setting = myMaterialsSetting(ui.board3DMyMaterials);
  if (setting === "always") {
    return "mine";
  }
  if (hasMaterials(ui.theme && ui.theme.materials)) {
    return "theme";
  }
  return setting === "never" ? "none" : "mine";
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
// (glass aside: that is the theme's colours), every piece the same border,
// and Everything's alone draws them all as they were; else as it is
export function collapse(set) {
  set = normalizeMaterialSet(set);
  const resolved = resolveMaterials(set);
  const players = set.players.sync ? [1] : [1, 2];
  // (the border compared among the pieces that hold one alone; the frame
  // laid its default way, One Piece at 0, as every other part laid its
  // default way: all holds neither)
  const unbordered = ({ border, ...material }) => material;
  const frame = unbordered(resolved.frame);
  const parts = [
    ...[
      ...players.flatMap((player) =>
        PIECE_SLOTS.map((slot) => resolved.pieces[player][slot])
      ),
      resolved.board1,
      resolved.board2,
      resolved.panel,
    ].map(unbordered),
    frame.layout === DEFAULT_FRAME_LAYOUT && frame.angle === 0
      ? { ...frame, layout: DEFAULT_LAYOUT }
      : frame,
  ];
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
  // (only when Everything's alone draws every part as before: it holds no
  // way of laying a pattern and drops a Scale Y or Z left as Scale, which a
  // texture's look may give a part, as metal's board look does)
  return isEqual(resolveMaterials(collapsed), resolved) ? collapsed : set;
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
// follows): a piece's part is glass below 1 (glassAlpha)
export function slotAlpha(colors, slot, options) {
  colors = colors || {};
  return slotColors(slot, options).reduce(
    (lowest, key) => Math.min(lowest, alphaOf(pieceColor(colors, key))),
    1
  );
}

// The parts that may be glass: the pieces' (and Everything, for them).
// The board's, the panel's and the frame's colours are for blending: a
// see-through one is drawn opaque, as the 2D board composites it (task 47)
export const GLASS_SLOTS = [...PIECE_SLOTS, "all"];

// The alpha a slot is drawn at, as slotLook takes it: a piece's part's
// slotAlpha, glass below 1; 1 for the board's, panel's and frame's parts
export function glassAlpha(colors, slot, options) {
  return GLASS_SLOTS.includes(slot) ? slotAlpha(colors, slot, options) : 1;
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

// Every colour whose alpha Glass and Opacity write (slotColorChanges'):
// the pieces' (the board's, panel's and frame's are never glass)
export const GLASS_COLORS = [
  ...[1, 2].flatMap((p) => PLAYER_COLORS.map((c) => `player${p}${c}`)),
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

// The textures a theme's materials draw, each once, in the order the theme
// list names them (task 31): the board's squares, the frame, the panel,
// then the pieces (flats, then capstones; each player's while the players
// differ). Each part as drawn (resolveMaterials: Everything's, inheritance,
// sync), "glass" where a piece's theme colour is see-through (glassAlpha,
// as slotLook decides). Dark Squares count only where they draw something (a
// checkered board's, or the ground of a styled one: `checker`, `shaped`),
// a border's part only where its piece shows a border. Painted ("none") is
// named for the board (its squares, frame and panel) only where all of it is
// Painted, and so for the pieces (their edges and borders with them): a
// texture beside it is what is named. None for a theme without materials.
const BOARD_PARTS = ["board1", "board2", "frame", "panel"];
const PIECE_PARTS = ["flat", "flatEdge", "flatBorder", "cap", "capBorder"];
export function themeTextures(theme, { checker = false, shaped = false } = {}) {
  if (!theme || !hasMaterials(theme.materials)) {
    return [];
  }
  const set = normalizeMaterialSet(theme.materials);
  const resolved = resolveMaterials(set);
  const sync = set.players.sync;
  const players = sync ? [1] : [1, 2];
  const parts = [
    ["board1", 1, resolved.board1],
    ...(checker || shaped ? [["board2", 1, resolved.board2]] : []),
    ["frame", 1, resolved.frame],
    ["panel", 1, resolved.panel],
  ];
  const shows = (piece, player) =>
    drawnBorder(resolved.pieces[player][piece].border, piece) !== "none";
  [
    ["flat", "flatEdge", "flatBorder"],
    ["cap", "capBorder"],
  ].forEach((slots) =>
    players.forEach((player) =>
      slots
        .filter((slot) => slot !== "flatBorder" || shows("flat", player))
        .filter((slot) => slot !== "capBorder" || shows("cap", player))
        .forEach((slot) =>
          parts.push([slot, player, resolved.pieces[player][slot]])
        )
    )
  );
  const textureOf = ([slot, player, material]) =>
    slotLook(
      material,
      glassAlpha(theme.colors, slot, { player, sync, checker, shaped })
    ).texture;
  const textures = [BOARD_PARTS, PIECE_PARTS].flatMap((object) => {
    const own = parts.filter(([slot]) => object.includes(slot)).map(textureOf);
    return own.some((texture) => texture !== "none")
      ? own.filter((texture) => texture !== "none")
      : own;
  });
  return textures.filter((texture, at) => textures.indexOf(texture) === at);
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
