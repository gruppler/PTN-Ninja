// The 3D board's lighting presets (the Lighting setting, and a theme's
// `lighting`). Plain: no three.js, so that the settings and the themes can
// name them without loading the scene.
//
// A preset is a bundle of the scene's own tuning values (scene3d/scene.js
// TUNING_DEFAULTS, which is Indoor): what it leaves out stays Indoor's. The
// scene eases from one to another (scene.js setLighting), and the
// developer's tuning panel (`?tune3d`) edits lie over whichever is chosen.

import { colors } from "quasar";
import { composite, opaque } from "./oklch";

// As the setting lists them
export const LIGHTING_PRESETS = Object.freeze(["outdoor", "indoor", "spot"]);
export const DEFAULT_LIGHTING = "indoor";
// Each preset's name (an i18n key)
export const LIGHTING_LABELS = Object.freeze({
  outdoor: "Outdoor",
  indoor: "Indoor",
  spot: "Spot",
});

// `value` if it names a preset, else `fallback`
export const lightingPreset = (value, fallback = null) =>
  LIGHTING_PRESETS.includes(value) ? value : fallback;

// The preset in use for the Lighting setting's `choice` ("theme", or a
// preset, which overrides every theme) and the theme shown: the theme's own
// under "theme", or Indoor where it names none
export const lightingInUse = (choice, theme) =>
  lightingPreset(choice) ||
  lightingPreset(theme && theme.lighting, DEFAULT_LIGHTING);

// The pool of light (scene3d/lights.js, which says what it is): how much of
// it there is (none: Indoor), its radius as a share of half the board's
// width, its power, what is left of the light far out, and how much of it
// the table takes (all: the table goes on dimming outward from the board as
// the board does toward its edges)
export const FALLOFF = 0;
export const FALLOFF_RADIUS = 1;
export const FALLOFF_POWER = 3;
export const FALLOFF_FLOOR = 0.1;
export const FALLOFF_TABLE = 1;

export const LIGHTING = Object.freeze({
  // Daylight: one sun for the key lamp, far off to the front left (where
  // the room's brightest reflection and the relief light already come from,
  // so the pieces are lit from the side they were), KEY_ELEVATION 55 degrees
  // up, so that a shadow is 0.7 of its piece's height long, toward the back
  // right; no fill lamps (one sun, one shadow), a crisp shadow edge, and a
  // strong sky (the hemisphere) that leaves a piece's shadow about two
  // thirds as bright as the sunlit board beside it: open, lighter than a
  // shadow under Indoor's lamps, with the least sky that does it (more
  // flattens the sun). The sun is a little warm and the sky as
  // much cooler as keeps the board's own colours from above (scene3d/lights.js
  // KEY_WARMTH). The sky light (scene3d/textures.js SKY_LIGHT: a broad light
  // overhead that surfaces reflect, so a metal reads its colour from
  // above) is on.
  outdoor: Object.freeze({
    keyElevation: 55,
    keyAzimuth: 45,
    keyDistance: 6,
    keyWarmth: 0.5,
    fillLamps: 0,
    ambient: 3,
    shadowRadius: 1.5,
    lampSoftness: 2,
    skyLight: 0.35,
    skyFocus: 2,
  }),
  // Today's lighting: a lamp over the middle of the squares and four round
  // it, every square in their full light
  indoor: Object.freeze({}),
  // Indoor's lamps, in a pool of light over the middle of the squares that
  // falls off toward the board's edges and corners, the frame, the panel and
  // the table darker still (scene3d/lights.js FALLOFF): the look of Craig's
  // Playtak board renders. A lit board in a dim room, whatever the theme:
  // what the page lays over the scene is light or dark by `surroundings`.
  // Its floor is the room's fill light: at the fit's 0.1 the dark pieces
  // waiting in the reserves sank into the panel (Craig, 2026-12-09)
  spot: Object.freeze({
    falloff: 1,
    falloffFloor: 0.2,
  }),
});

// The light and shade of `preset` (a LIGHTING key), as far as the pool of
// light goes
const poolOf = (preset) => ({
  falloff: FALLOFF,
  falloffRadius: FALLOFF_RADIUS,
  falloffPower: FALLOFF_POWER,
  falloffFloor: FALLOFF_FLOOR,
  falloffTable: FALLOFF_TABLE,
  ...LIGHTING[lightingPreset(preset, DEFAULT_LIGHTING)],
});

// What the pool of light `look` leaves of the table's light `r` from the
// middle of the squares (in half board widths; Infinity: far out), dimmed
// `dim` further: the scene's own arithmetic (lights.js pooledLight)
export const poolOnTable = (look, r, dim = 1) => {
  const amount = Math.min(1, look.falloff * look.falloffTable);
  const left =
    look.falloffFloor +
    (1 - look.falloffFloor) *
      Math.exp(-Math.pow(r / look.falloffRadius, look.falloffPower));
  return 1 - amount * (1 - left * dim);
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

// How the page's surroundings in the 3D scene are under the lighting
// `preset` (null: no scene shown), for `theme`:
// - `dark`: whether what the page lays over the scene (the board's buttons,
//   the move's chip, the move number, the clocks) is light, as on a dark
//   background. The theme's own answer (secondaryDark) where the table is
//   not dimmed. Where it is, by the table as the pool leaves it: dark things
//   stay only if they keep OVERLAY_CONTRAST against it even where it is
//   darkest (far out); otherwise light ones take their place.
// - `dim`: how much further than the pool the table is dimmed (1: no
//   further; and with it all else outside the squares: the frame, the
//   panel and the unplayed pieces, scene3d/lights.js), so that it never rests at a brightness in between, where
//   neither would do: if light things lack OVERLAY_CONTRAST against the
//   table where it is brightest under them (OVERLAY_NEAR), it is dimmed, by
//   hundredths of its light there, until they have it.
// - `table`: the table's colour as drawn at OVERLAY_NEAR.
export const surroundings = (theme, preset) => {
  const ground = opaque(theme.colors.secondary);
  const look = preset ? poolOf(preset) : null;
  if (!look || look.falloff * look.falloffTable <= 0) {
    return { dark: Boolean(theme.secondaryDark), dim: 1, table: ground };
  }
  const { textLight, textDark } = theme.colors;
  const at = (dim) => dimmed(ground, poolOnTable(look, OVERLAY_NEAR, dim));
  if (
    !theme.secondaryDark &&
    contrastOver(textDark, dimmed(ground, poolOnTable(look, Infinity))) >=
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
