import { colors, Platform } from "quasar";
import { coordToXY, xyToCoord } from "./boardTransform";
import { isDark, isDarkDark } from "../themes";
import {
  RECENT_ANNOTATION_COLORS,
  seedRecentAnnotationColors,
} from "./recentColors";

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

// The annotation toolbar's swatches: the colors last chosen in its picker
// (stored, newest first), then the theme's own (themeAnnotationColors), as
// many of them as there are swatches. Picking a swatch reorders nothing, so
// nothing moves under the pointer.
export { RECENT_ANNOTATION_COLORS, seedRecentAnnotationColors };

const sameColor = (a, b) => toHexColor(a) === toHexColor(b);

const uniqueColors = (list) =>
  list.reduce(
    (kept, color) =>
      color && !kept.some((other) => sameColor(other, color))
        ? kept.concat(color)
        : kept,
    []
  );

// The theme colors the picker offers, and the swatches start with
export function themeAnnotationColors(themeColors) {
  return uniqueColors([
    themeColors.player1,
    themeColors.player2,
    themeColors.primary,
    colors.getBrand("positive"),
    colors.getBrand("negative"),
  ]);
}

export function recentAnnotationColors(stored, themeColors) {
  return uniqueColors((stored || []).concat(themeColors)).slice(
    0,
    RECENT_ANNOTATION_COLORS
  );
}

// The stored list once `color` is chosen in the picker: unchanged if it's
// among the swatches already, otherwise with it first, and the oldest gone
export function addRecentAnnotationColor(stored, themeColors, color) {
  const shown = recentAnnotationColors(stored, themeColors);
  if (!color || shown.some((other) => sameColor(other, color))) {
    return stored || [];
  }
  return seedRecentAnnotationColors(stored, [color]);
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
