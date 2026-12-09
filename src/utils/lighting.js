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
export const DEFAULT_SPOTLIGHT = 0;

// `value` as an amount of spotlight: within the range, or none
export const spotlightAmount = (value) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(SPOTLIGHT_MAX, Math.max(SPOTLIGHT_MIN, value))
    : DEFAULT_SPOTLIGHT;

// The pool of light (scene3d/lights.js, which says what it is): how much of
// it there is (none by default; the Spotlight setting is this), its radius
// as a share of half the board's width, its power, what is left of the
// light far out, and how much of it the table takes (all: the table goes on
// dimming outward from the board as the board does toward its edges).
// The floor is the room's fill light: at the fit's 0.1 the dark pieces
// waiting in the reserves sank into the panel (Craig, 2026-12-09).
export const FALLOFF = 0;
export const FALLOFF_RADIUS = 1;
export const FALLOFF_POWER = 3;
export const FALLOFF_FLOOR = 0.2;
export const FALLOFF_TABLE = 1;

// What `amount` of the pool of light leaves of the table's light `r` from
// the middle of the squares (in half board widths; Infinity: far out),
// dimmed to `dim` of that: the scene's own arithmetic (lights.js
// pooledLight)
export const poolOnTable = (amount, r, dim = 1) => {
  const left =
    FALLOFF_FLOOR +
    (1 - FALLOFF_FLOOR) *
      Math.exp(-Math.pow(r / FALLOFF_RADIUS, FALLOFF_POWER));
  return (1 - Math.min(1, amount * FALLOFF_TABLE) * (1 - left)) * dim;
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

// The nearest the middle of the squares that anything the page lays over
// the table is taken to lie, in half board widths: just outside the frame,
// at the middle of a side, where the table in the pool is brightest
export const OVERLAY_NEAR = 1.15;
// The contrast what is laid over the scene must have against the table
export const OVERLAY_CONTRAST = 4.5;

// How the page's surroundings in the 3D scene are under `amount` of
// spotlight (null or 0: none, or no scene shown), for `theme`:
// - `dark`: whether what the page lays over the scene (the board's buttons,
//   the move's chip, the move number, the clocks) is light, as on a dark
//   background. The theme's own answer (secondaryDark) with no spotlight,
//   and always for a theme whose own answer is light things: the spotlight
//   only darkens what is under them. For a light theme, dark things stay
//   only while they keep OVERLAY_CONTRAST against the table even where the
//   pool leaves it darkest (far out); past that, light ones take their
//   place.
// - `dim`: how much of the pool's light the table is left with (1: all of
//   it), so that it never rests at a brightness in between, where neither
//   light nor dark things would do: where light things take a light theme's
//   dark ones' place and lack OVERLAY_CONTRAST against the table where it
//   is brightest under them (OVERLAY_NEAR), it is dimmed, by hundredths,
//   until they have it. The table alone, and from the frame's outer edge
//   outward as a falling off (scene3d/lights.js TABLE_BAND): the frame,
//   the panel and the unplayed pieces keep the pool's own light. So at the
//   amount where a light theme's overlays change, its table steps darker
//   (the scene eases it: scene.js setSpotlight).
// - `table`: the table's colour as drawn at OVERLAY_NEAR.
export const surroundings = (theme, amount) => {
  const ground = opaque(theme.colors.secondary);
  if (!amount || amount * FALLOFF_TABLE <= 0) {
    return { dark: Boolean(theme.secondaryDark), dim: 1, table: ground };
  }
  const { textLight, textDark } = theme.colors;
  const at = (dim) => dimmed(ground, poolOnTable(amount, OVERLAY_NEAR, dim));
  if (theme.secondaryDark) {
    return { dark: true, dim: 1, table: at(1) };
  }
  if (
    contrastOver(textDark, dimmed(ground, poolOnTable(amount, Infinity))) >=
    OVERLAY_CONTRAST
  ) {
    return { dark: false, dim: 1, table: at(1) };
  }
  let dim = 100;
  while (dim > 0 && contrastOver(textLight, at(dim / 100)) < OVERLAY_CONTRAST) {
    dim -= 2;
  }
  return { dark: true, dim: dim / 100, table: at(dim / 100) };
};
