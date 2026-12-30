import { colors, Platform } from "quasar";
import { coordToXY, xyToCoord } from "./boardTransform";
import { isDark, isDarkDark } from "../themes";
import { opaque, toOklch } from "./oklch";

// How opaque drawn arrows are, in percent, where Arrow Annotation Opacity
// is not set
export const DEFAULT_ARROW_OPACITY = 75;

// Drawing an arrow over one already there in its colour takes that one away
// when let go; until then it shows at this share of its opacity
export const REMOVING_ARROW_OPACITY = 0.35;

// A drawn arrow is identified by its start/end pair, so any number of arrows
// may share a starting square as long as they end on different ones.
export function arrowKey(from, to) {
  return from + ">" + to;
}

export function findArrow(arrows, from, to) {
  const key = arrowKey(from, to);
  return arrows.findIndex((a) => arrowKey(a.from, a.to) === key);
}

// Tak has no diagonal movement, so a drawn arrow is snapped onto the rank or
// file of its starting square — whichever axis the drag leaned toward. The
// preview shows the snapped result, so the arrow is never a surprise.
// Returns null when the drag never left its starting square.
export function snapToOrthogonal(from, to) {
  const a = coordToXY(from);
  const b = coordToXY(to);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (!dx && !dy) {
    return null;
  }
  return Math.abs(dx) >= Math.abs(dy)
    ? xyToCoord(b.x, a.y)
    : xyToCoord(a.x, b.y);
}

// Whether an arrow runs along a rank rather than a file
export function isHorizontalArrow(from, to) {
  const a = coordToXY(from);
  const b = coordToXY(to);
  return Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
}

// A color as the #rrggbb (or #rrggbbaa) hex an annotation note keeps
export function toHexColor(color) {
  try {
    return colors.rgbToHex(colors.textToRgb(color)).toLowerCase();
  } catch (error) {
    return "#000000";
  }
}

// How many swatches the annotation toolbar has. Each keeps its place: the
// picker edits the selected one, and one that hasn't been edited follows the
// theme.
export const ANNOTATION_SWATCHES = 6;

const sameColor = (a, b) => toHexColor(a) === toHexColor(b);

// The theme colors worth drawing with, in the order the picker offers them:
// the players' and the interface's own, then the pieces' details and the
// rings. Backgrounds, text and the board are left out: they're what an
// annotation is drawn over.
const PICKER_COLOR_KEYS = [
  "player1",
  "player2",
  "primary",
  "secondary",
  "accent",
  "player1border",
  "player2border",
  "player1capborder",
  "player2capborder",
  "player1special",
  "player2special",
  "ring1",
  "ring2",
  "ring3",
  "ring4",
];
// How many the picker's row holds
export const PICKER_ANNOTATION_COLORS = 12;
// Two colors closer than this in OKLab look alike, and only the first is
// offered
const DISTINCT_OKLAB = 0.06;

const toOklab = (color) => {
  const { l, c, h } = toOklch(opaque(toHexColor(color)));
  const rad = (h * Math.PI) / 180;
  return [l, c * Math.cos(rad), c * Math.sin(rad)];
};

const looksAlike = (a, b) => {
  const [l1, a1, b1] = toOklab(a);
  const [l2, a2, b2] = toOklab(b);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2) < DISTINCT_OKLAB;
};

const distinctColors = (list, kept = []) =>
  list
    .filter(Boolean)
    .map((color) => opaque(toHexColor(color)))
    .reduce(
      (kept, color) =>
        kept.some((other) => looksAlike(other, color))
          ? kept
          : kept.concat(color),
      kept
    );

// The theme colors the picker offers: each one that doesn't look like one
// before it, then the app's green and red unless one of those looks the same
export function pickerAnnotationColors(themeColors) {
  const brand = [colors.getBrand("positive"), colors.getBrand("negative")];
  const theme = distinctColors(
    PICKER_COLOR_KEYS.map((key) => themeColors[key])
  ).slice(0, PICKER_ANNOTATION_COLORS - brand.length);
  return distinctColors(brand, theme);
}

// Colors for the last swatch in a theme with too few of its own
const SPARE_COLORS = ["#ff9800", "#2196f3", "#9c27b0"];

// The swatches' own colors, before any is edited: the players', the
// interface's, the app's green and red, and the first of the theme's others
// that doesn't look like one of those
export function defaultAnnotationColors(themeColors) {
  const first = [
    themeColors.player1,
    themeColors.player2,
    themeColors.primary,
    colors.getBrand("positive"),
    colors.getBrand("negative"),
  ];
  const others = PICKER_COLOR_KEYS.map((key) => themeColors[key]);
  return distinctColors(others.concat(SPARE_COLORS), first).slice(
    0,
    ANNOTATION_SWATCHES
  );
}

// The swatches' colors: those edited (`stored`, by place), and the theme's
// for the rest
export function annotationSwatchColors(stored, themeColors) {
  return defaultAnnotationColors(themeColors).map(
    (color, i) => (stored && stored[i]) || color
  );
}

// `stored` with the swatch at `index` edited; given no color, or its own from
// the theme, it goes back to following the theme
export function editAnnotationColor(stored, themeColors, index, color) {
  const own = defaultAnnotationColors(themeColors);
  return own.map((ownColor, i) =>
    i !== index
      ? (stored && stored[i]) || ""
      : color && !sameColor(color, ownColor)
      ? color
      : ""
  );
}

// The places of the swatches to show where there's room for `count`: the
// first of them, the last giving way to the selected one if it's further on
export function shownSwatches(selected, count) {
  const shown = Array.from({ length: count }, (_, i) => i);
  if (selected >= count) {
    shown[count - 1] = selected;
  }
  return shown;
}

export function isSameColor(a, b) {
  return Boolean(a && b && sameColor(a, b));
}

// On macOS, Ctrl+click stands in for a right-click
export function isSecondaryClick(event) {
  return Boolean(
    event &&
      (event.button === 2 ||
        (Platform.is.mac && event.ctrlKey && event.button === 0))
  );
}

const segmentCache = {};

// Every square the straight segment between two square centers passes over,
// including both endpoints. Used for erasing ("right-click anywhere on an
// arrow") and for lifting arrows above tall stacks in 3D.
export function squaresOnSegment(from, to, size) {
  const cacheKey = `${from}>${to}@${size}`;
  if (cacheKey in segmentCache) {
    return segmentCache[cacheKey];
  }
  const coords = computeSquaresOnSegment(from, to, size);
  segmentCache[cacheKey] = coords;
  return coords;
}

export function arrowTouchesSquare(arrow, coord, size) {
  if (arrow.from === coord || arrow.to === coord) {
    return true;
  }
  return squaresOnSegment(arrow.from, arrow.to, size).includes(coord);
}

function computeSquaresOnSegment(from, to, size) {
  const a = coordToXY(from);
  const b = coordToXY(to);
  const x1 = a.x + 0.5;
  const y1 = a.y + 0.5;
  const x2 = b.x + 0.5;
  const y2 = b.y + 0.5;
  const dist = Math.hypot(x2 - x1, y2 - y1);
  const steps = Math.max(2, Math.ceil(dist * 64));
  const coords = [];
  const seen = {};
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = Math.min(size - 1, Math.max(0, Math.floor(x1 + (x2 - x1) * t)));
    const y = Math.min(size - 1, Math.max(0, Math.floor(y1 + (y2 - y1) * t)));
    const coord = xyToCoord(x, y);
    if (!seen[coord]) {
      seen[coord] = true;
      coords.push(coord);
    }
  }
  return coords;
}

// Mirrors the theme's stone-border derivation so drawn arrows are outlined
// the same way the move-visualization arrows are.
export function annotationBorderColor(color) {
  try {
    return colors.lighten(
      color,
      isDarkDark(color) ? 35 : isDark(color) ? -50 : -35
    );
  } catch (error) {
    return "#000000";
  }
}
