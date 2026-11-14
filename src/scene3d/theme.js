// A theme's colors and square shapes, as the scene draws them: every color
// opaque (`#rrggbb`), since the scene has no translucent surfaces.
import { cloneDeep, isObject, isString } from "lodash";
import { THEMES, compositeColors, computeMissing, isDark } from "../themes";

// What `theme.boardStyle` insets on each square, in squares (see Square.vue)
const SQUARE_SHAPES = Object.freeze({
  diamonds1: { inset: 0, radius: 0.1 },
  diamonds2: { inset: 0, radius: 0.3 },
  diamonds3: { inset: 0, radius: 0.5 },
  grid1: { inset: 0.01, radius: 0 },
  grid2: { inset: 0.03, radius: 0.047 },
  grid3: { inset: 0.06, radius: 0.132 },
});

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

const piece = (c, n) => {
  const flat = opaque(c[`player${n}flat`]);
  const special = opaque(c[`player${n}special`]);
  const border = c[`player${n}border`];
  return {
    flat,
    special,
    flatRim: over(flat, border),
    specialRim: over(special, border),
  };
};

export const sceneTheme = (input) => {
  const theme = complete(input);
  const c = theme.colors;
  const frame = opaque(c.secondary);
  const base = over(frame, c.board1);
  const shape = Object.prototype.hasOwnProperty.call(
    SQUARE_SHAPES,
    theme.boardStyle
  )
    ? SQUARE_SHAPES[theme.boardStyle]
    : null;
  const squareShape = shape && { ...shape };
  const checker = Boolean(theme.boardChecker);
  const dark = over(base, c.board2);

  let squares, grounds;
  if (!squareShape) {
    squares = [base, checker ? dark : base];
    grounds = [...squares];
  } else {
    const ground = dark;
    const light = over(ground, c.board1);
    squares = [light, checker ? dark : light];
    grounds = [ground, checker ? base : ground];
  }

  const secondaryDark =
    theme.secondaryDark === undefined || theme.secondaryDark === null
      ? isDark(frame)
      : theme.secondaryDark;
  const width = theme.vars["piece-border-width"];

  return {
    frame,
    // The page's background, which the table reads as beside the frame
    table: frame,
    squareShape,
    squares,
    grounds,
    panel: over(frame, c.board3),
    text: over(frame, secondaryDark ? c.textLight : c.textDark),
    // The text on a dark piece, and on a light one
    textLight: opaque(c.textLight),
    textDark: opaque(c.textDark),
    pieces: { 1: piece(c, 1), 2: piece(c, 2) },
    rimWidth:
      (typeof width === "number" && isFinite(width) ? width : 1) * RIM_WIDTH,
  };
};
