// The 3D board's spotlight (the Spotlight setting): how much of a pool of
// light the scene's lamps are gathered into, from none (0: the lighting as
// it has always been, every square in the lamps' full light) to all of it
// (1: a lit board in a dim room). Plain: no three.js, so that the settings
// and the store can work with it without loading the scene.

import { colors } from "quasar";
import { composite, opaque } from "./oklch";

// The setting's range and step
export const SPOTLIGHT_MIN = 0;
export const SPOTLIGHT_MAX = 1;
export const SPOTLIGHT_STEP = 0.05;
export const DEFAULT_SPOTLIGHT = 0.5;

// `value` as an amount of spotlight: within the range, or the
// default where it is no number
export const spotlightAmount = (value) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(SPOTLIGHT_MAX, Math.max(SPOTLIGHT_MIN, value))
    : DEFAULT_SPOTLIGHT;

// The pool of light (scene3d/lights.js, which says what it is): how much of
// it there is (none here; the Spotlight setting is this), its radius
// as a share of half the board's width, its power, and what is left of the
// light far out. Round, and the same for every theme; the table takes it as
// the board does.
// The floor is the room's fill light: at the fit's 0.1 the dark pieces
// waiting in the reserves sank into the panel (Craig, 2026-12-09).
export const FALLOFF = 0;
export const FALLOFF_RADIUS = 1;
export const FALLOFF_POWER = 3;
export const FALLOFF_FLOOR = 0.2;

// What `amount` of the pool of light leaves of the light `r` from the
// middle of the squares (in half board widths; Infinity: far out): the
// scene's own arithmetic (lights.js POOL)
export const poolAt = (amount, r) => {
  const left =
    FALLOFF_FLOOR +
    (1 - FALLOFF_FLOOR) *
      Math.exp(-Math.pow(r / FALLOFF_RADIUS, FALLOFF_POWER));
  return 1 - Math.min(1, Math.max(0, amount)) * (1 - left);
};

// `hex` with `share` of its light (of its linear value, as the scene dims)
const toLinear = (c) =>
  c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
const toSRGB = (c) =>
  c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
export const dimmed = (hex, share) => {
  const { r, g, b } = colors.hexToRgb(opaque(hex));
  const dim = (c) => Math.round(toSRGB(toLinear(c / 255) * share) * 255);
  return colors.rgbToHex({ r: dim(r), g: dim(g), b: dim(b) });
};

// The contrast of `ink` (which may be see-through) laid over `ground`
export const contrastOver = (ink, ground) => {
  const [low, high] = [
    colors.luminosity(composite(ground, ink)),
    colors.luminosity(ground),
  ].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
};

// How the table in the 3D scene is under `amount` of spotlight (null or 0:
// none, or no scene shown), for `theme`:
// - `dark`: whether the controls the page floats over the table are light,
//   as on a dark background. The theme's own answer (secondaryDark) with no
//   spotlight, and always for a theme whose own answer is light things: the
//   spotlight only darkens what is under them. For a light theme, whichever
//   of its two inks has the higher contrast against the table as drawn
//   under them: dark while the table is light, light from the one amount
//   where the pool has darkened it enough. They lie out where the pool has
//   all but reached its floor, on any screen (measured: the table behind
//   them is at the floor's share of its light, beside a phone's board
//   too), so the table is taken there.
// - `table`: the table's colour as drawn there.
// What lies on the board's own frame (the move number, the clocks) is not
// this: it keeps the theme's own colours at any amount.
export const surroundings = (theme, amount) => {
  const ground = opaque(theme.colors.secondary);
  if (!amount || amount <= 0) {
    return { dark: Boolean(theme.secondaryDark), table: ground };
  }
  const table = dimmed(ground, poolAt(amount, Infinity));
  if (theme.secondaryDark) {
    return { dark: true, table };
  }
  const { textLight, textDark } = theme.colors;
  return {
    dark:
      contrastOver(opaque(textLight), table) >
      contrastOver(opaque(textDark), table),
    table,
  };
};
