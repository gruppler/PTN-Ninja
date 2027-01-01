// A theme's colors and square shapes, as the scene draws them: every color
// `#rrggbb`. The board and its surroundings are drawn opaque, as the 2D board
// composites them (a see-through colour there is for blending, never glass:
// looks.js surfaceLooks); a piece's colors keep their alpha apart, in
// `alpha`, as the pieces are drawn see-through.
import { cloneDeep, isObject, isString } from "lodash";
import {
  THEMES,
  compositeColors,
  computeMissing,
  isDark,
  parseHexRgba,
} from "../themes";
import { pieceColor } from "../utils/pieceColors";

// What `theme.boardStyle` insets on each square, in squares (see Square.vue)
const SQUARE_SHAPES = Object.freeze({
  diamonds1: { inset: 0, radius: 0.1 },
  diamonds2: { inset: 0, radius: 0.3 },
  diamonds3: { inset: 0, radius: 0.5 },
  grid1: { inset: 0.01, radius: 0 },
  grid2: { inset: 0.03, radius: 0.047 },
  grid3: { inset: 0.06, radius: 0.132 },
});

// Square.vue has a color for rings 1 to 4 only
const MAX_RINGS = 4;

// Piece.vue draws the border `piece-border-width` times this many squares wide
const RIM_WIDTH = 0.013;

// Expands a 3- or 4-digit hex color and drops its alpha
const opaque = (hex) => {
  hex = hex.replace(/^#/, "");
  if (hex.length <= 4) {
    hex = hex
      .split("")
      .map((c) => c + c)
      .join("");
  }
  return "#" + hex.slice(0, 6).toLowerCase();
};

// `fg` laid over `bg`, which is opaque
const over = (bg, fg) => compositeColors(bg, fg);

const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const CLASSIC = THEMES.find((t) => t.id === "classic");

// A complete copy of `theme`: what the app derives for a theme with missing
// colors (computeMissing), then the classic theme's value for any color still
// missing or not a hex color. Never throws, whatever it is given.
const complete = (theme) => {
  const copy = isObject(theme) ? cloneDeep(theme) : {};
  const colors = {};
  Object.entries(isObject(copy.colors) ? copy.colors : {}).forEach(
    ([key, value]) => {
      if (isString(value) && HEX.test(value)) colors[key] = value;
    }
  );
  copy.colors = colors;
  if (!isObject(copy.vars)) copy.vars = {};
  if (copy.secondaryDark === null) delete copy.secondaryDark;
  try {
    computeMissing(copy);
  } catch (error) {
    // Fall through to the classic values below
  }
  Object.entries(CLASSIC.colors).forEach(([key, value]) => {
    if (!isString(copy.colors[key]) || !HEX.test(copy.colors[key])) {
      copy.colors[key] = value;
    }
  });
  return copy;
};

// An alpha to 4 places: no more than a hex color's can say
const round = (alpha) => Math.round(alpha * 10000) / 10000;

// `top` laid over `under`, either of them see-through, as one color and
// its alpha, over whatever is behind them both
const layered = (top, under) => {
  const t = parseHexRgba(top);
  const u = parseHexRgba(under);
  const alpha = round(t.a + (1 - t.a) * u.a);
  if (alpha >= 1) {
    return { color: over(opaque(under), top), alpha: 1 };
  }
  if (alpha <= 0) {
    return { color: opaque(top), alpha: 0 };
  }
  const mix = (k) =>
    Math.round((t[k] * t.a + u[k] * (1 - t.a) * u.a) / alpha)
      .toString(16)
      .padStart(2, "0");
  return { color: "#" + ["r", "g", "b"].map(mix).join(""), alpha };
};

// A player's pieces' colors: the faces of a flat (`flat`), the narrow
// edges of a flat and a wall (`wall`, the Wall colour: its own, else the
// Capstone colour's) and a capstone (`special`, the Capstone colour), and
// the border on each: a flat's over its face (`flatRim`), a wall's over its
// edges (`wallRim`), both the Border; a capstone's over its face
// (`specialRim`), the Capstone Border (its own, else the Border). And how
// opaque each is, in `alpha`, keyed alike, 1 where opaque. A face is its
// fill alone: a see-through one shows what is behind the piece, as a pane
// of glass. The border is a band on the face, laid over its fill: a
// see-through border shows the fill under it, an opaque one is the border.
const piece = (c, n) => {
  const border = c[`player${n}border`];
  const capBorder = pieceColor(c, `player${n}capborder`);
  const wallFill = pieceColor(c, `player${n}wall`);
  const face = (fill) => ({
    color: opaque(fill),
    alpha: round(parseHexRgba(fill).a),
  });
  const flat = face(c[`player${n}flat`]);
  const wall = face(wallFill);
  const special = face(c[`player${n}special`]);
  const flatRim = layered(border, c[`player${n}flat`]);
  const wallRim = layered(border, wallFill);
  const specialRim = layered(capBorder, c[`player${n}special`]);
  return {
    flat: flat.color,
    wall: wall.color,
    special: special.color,
    flatRim: flatRim.color,
    wallRim: wallRim.color,
    specialRim: specialRim.color,
    alpha: {
      flat: flat.alpha,
      wall: wall.alpha,
      special: special.alpha,
      flatRim: flatRim.alpha,
      wallRim: wallRim.alpha,
      specialRim: specialRim.alpha,
    },
  };
};

// The rings Square.vue tints the squares in: `count` of them, numbered from
// the centre with `fromCenter`, and for each ring with a hex color in the
// theme, its color laid over each square's at `rings-opacity`. The tint
// covers what Square.vue's ring layer covers: the board style's shape, or
// with no style the whole square. `input` is the theme as given, before
// complete() fills in a ring color it lacks.
const ringTints = (input, theme, squares, grounds, shaped) => {
  const count = Number(theme.rings);
  const given = theme.vars["rings-opacity"];
  const opacity =
    given === undefined || given === null || !isFinite(Number(given))
      ? 0.25
      : Math.min(1, Math.max(0, Number(given)));
  const tint = (colors, ring) =>
    colors.map((color) => compositeColors(color, ring, opacity));
  const colors = isObject(input) && isObject(input.colors) ? input.colors : {};
  const rings = {
    count: isFinite(count) && count > 0 ? Math.floor(count) : 0,
    fromCenter: Boolean(theme.fromCenter),
    squares: {},
    grounds: {},
  };
  for (let n = 1; n <= Math.min(rings.count, MAX_RINGS); n++) {
    const color = colors["ring" + n];
    if (isString(color) && HEX.test(color)) {
      rings.squares[n] = tint(squares, color);
      rings.grounds[n] = shaped ? [...grounds] : tint(grounds, color);
    }
  }
  return rings;
};

// The board's side of a theme's `colors` as 2D composites them, opaque:
// the frame (the page, secondary), the light squares (board1 over the
// frame, or, on a board style that lays a shape on each square, over the
// dark ground), the dark squares (board2 over board1 over the frame) and
// the panel (board3 over the frame). The scene draws them so, and the
// materials editor's swatches show them so.
export const boardSideColors = (c, shaped = false) => {
  const frame = opaque(c.secondary);
  const base = over(frame, c.board1);
  const dark = over(base, c.board2);
  return {
    frame,
    base,
    light: shaped ? over(dark, c.board1) : base,
    dark,
    panel: over(frame, c.board3),
  };
};

export const sceneTheme = (input) => {
  const theme = complete(input);
  const c = theme.colors;
  const shape = Object.prototype.hasOwnProperty.call(
    SQUARE_SHAPES,
    theme.boardStyle
  )
    ? SQUARE_SHAPES[theme.boardStyle]
    : null;
  const squareShape = shape && { ...shape };
  const checker = Boolean(theme.boardChecker);
  const { frame, base, light, dark, panel } = boardSideColors(
    c,
    Boolean(squareShape)
  );

  let squares, grounds;
  if (!squareShape) {
    squares = [base, checker ? dark : base];
    grounds = [...squares];
  } else {
    const ground = dark;
    squares = [light, checker ? dark : light];
    grounds = [ground, checker ? base : ground];
  }

  const secondaryDark =
    theme.secondaryDark === undefined || theme.secondaryDark === null
      ? isDark(frame)
      : theme.secondaryDark;
  const width = theme.vars["piece-border-width"];
  const alphaOf = (hex) => round(parseHexRgba(hex).a);

  return {
    frame,
    // The page's background, which the table reads as beside the frame
    table: frame,
    squareShape,
    squares,
    grounds,
    rings: ringTints(input, theme, squares, grounds, Boolean(squareShape)),
    panel,
    text: over(frame, secondaryDark ? c.textLight : c.textDark),
    // The text on a dark piece, and on a light one
    textLight: opaque(c.textLight),
    textDark: opaque(c.textDark),
    pieces: { 1: piece(c, 1), 2: piece(c, 2) },
    // How opaque each player's border colour is, and their capstones':
    // a see-through one shows its fill under it, and takes its fill's
    // material (looks.js)
    borderAlpha: { 1: alphaOf(c.player1border), 2: alphaOf(c.player2border) },
    capBorderAlpha: {
      1: alphaOf(pieceColor(c, "player1capborder")),
      2: alphaOf(pieceColor(c, "player2capborder")),
    },
    // Whether the dark squares have their own colour (board2)
    checker,
    rimWidth:
      (typeof width === "number" && isFinite(width) ? width : 1) * RIM_WIDTH,
  };
};
