// A theme's colors and square shapes, as the scene draws them: every color
// opaque (`#rrggbb`), since the scene has no translucent surfaces.
import { colors } from "quasar";
import { compositeColors, isDark } from "../themes";

// What `theme.boardStyle` insets on each square, in squares (see Square.vue)
const SQUARE_SHAPES = {
  diamonds1: { inset: 0, radius: 0.1 },
  diamonds2: { inset: 0, radius: 0.3 },
  diamonds3: { inset: 0, radius: 0.5 },
  grid1: { inset: 0.01, radius: 0 },
  grid2: { inset: 0.03, radius: 0.047 },
  grid3: { inset: 0.06, radius: 0.132 },
};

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

export const sceneTheme = (theme) => {
  const c = theme.colors;
  const frame = opaque(c.secondary);
  const base = over(frame, c.board1);
  const squareShape = SQUARE_SHAPES[theme.boardStyle] || null;
  const checker = Boolean(theme.boardChecker);
  const dark = over(base, c.board2);

  let squares, grounds;
  if (!squareShape) {
    squares = [base, checker ? dark : base];
    grounds = squares;
  } else {
    const ground = dark;
    const light = over(ground, c.board1);
    squares = [light, checker ? dark : light];
    grounds = [ground, checker ? base : ground];
  }

  const secondaryDark =
    c.secondaryDark === undefined ? isDark(frame) : c.secondaryDark;
  const vars = theme.vars && theme.vars["piece-border-width"];

  return {
    frame,
    table: colors.lighten(frame, -35),
    squareShape,
    squares,
    grounds,
    panel: over(frame, c.board3),
    text: over(frame, secondaryDark ? c.textLight : c.textDark),
    pieces: { 1: piece(c, 1), 2: piece(c, 2) },
    rimWidth: (vars === undefined ? 1 : vars) * RIM_WIDTH,
  };
};
