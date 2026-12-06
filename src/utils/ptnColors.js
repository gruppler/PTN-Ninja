// The colours of PTN: the parts of a ply that aren't its square (how many
// pieces, which stone, where it goes, how the stack drops, its marks) and a
// result's road win, flat win and loss.
//
// PTN is drawn on three surfaces: a played ply's chip in either player's
// colour, and the panel behind a ply that isn't played. A theme has one colour
// per part per surface, and each is picked for its surface unless the theme
// sets it: the part's own hue, pulled a little towards the theme's primary
// colour where they're close, as vivid as the theme's own colours, and as
// light or as dark as it takes to read on that surface.

import { colors } from "quasar";

const { hexToRgb, rgbToHex, luminosity } = colors;

// What each colour is for, with the colour it starts from on a light surface
// and on a dark one
export const PTN_ROLES = {
  count: { onLight: "#1b87c9", onDark: "#68c1cd" },
  special: { onLight: "#b57620", onDark: "#faa629" },
  drops: { onLight: "#378e43", onDark: "#9ccc65" },
  road: { onLight: "#378e43", onDark: "#9ccc65" },
  flat: { onLight: "#1b87c9", onDark: "#68c1cd" },
  loss: { onLight: "#e53a35", onDark: "#ef5451" },
};
export const PTN_ROLE_IDS = Object.keys(PTN_ROLES);

// Where PTN is drawn: the suffix of its colours' keys
export const PTN_SURFACE_IDS = ["1", "2", "Panel"];

export const ptnColorKey = (role, surface) =>
  "ptn" + role[0].toUpperCase() + role.slice(1) + surface;

export const PTN_COLOR_KEYS = PTN_SURFACE_IDS.flatMap((surface) =>
  PTN_ROLE_IDS.map((role) => ptnColorKey(role, surface))
);

// The contrast with its surface a colour is given (WCAG; body text asks for
// 4.5), and how far the theme may change how vivid it is or what hue it has
const CONTRAST = 4.5;
// The luminance at which white and black read equally well on a surface.
// Every colour on a surface goes the same way from it: lighter below this,
// darker above, which leaves each the most room, and so the most colour.
const MIDDLE = 0.179;
const VIVID_RANGE = [0.7, 1.15];
const VIVID_REFERENCE = 0.13;
const HUE_REACH = 50;
const HUE_PULL = 0.3;

//#region colour spaces

const toLinear = (c) => {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
};
const fromLinear = (c) =>
  255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

// OKLCH: lightness 0 to 1, chroma from 0, hue in degrees
const toOklch = (hex) => {
  const { r, g, b } = hexToRgb(hex);
  const [lr, lg, lb] = [r, g, b].map(toLinear);
  const l = Math.cbrt(
    0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb
  );
  const m = Math.cbrt(
    0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb
  );
  const s = Math.cbrt(
    0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb
  );
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return {
    l: L,
    c: Math.sqrt(A * A + B * B),
    h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360,
  };
};

// Linear sRGB, which is outside 0 to 1 for a colour no screen shows
const oklchToLinear = ({ l, c, h }) => {
  const A = c * Math.cos((h * Math.PI) / 180);
  const B = c * Math.sin((h * Math.PI) / 180);
  const l_ = Math.pow(l + 0.3963377774 * A + 0.2158037573 * B, 3);
  const m_ = Math.pow(l - 0.1055613458 * A - 0.0638541728 * B, 3);
  const s_ = Math.pow(l - 0.0894841775 * A - 1.291485548 * B, 3);
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
};

const inGamut = (color) =>
  oklchToLinear(color).every((c) => c >= -0.0005 && c <= 1.0005);

// The colour as hex, as vivid as a screen can show it at its lightness
const fromOklch = (color) => {
  let { c } = color;
  if (!inGamut(color)) {
    let low = 0;
    let high = c;
    for (let i = 0; i < 16; i++) {
      c = (low + high) / 2;
      if (inGamut({ ...color, c })) {
        low = c;
      } else {
        high = c;
      }
    }
    c = low;
  }
  const clamp = (v) => Math.min(1, Math.max(0, v));
  const [r, g, b] = oklchToLinear({ ...color, c }).map((v) =>
    Math.round(fromLinear(clamp(v)))
  );
  return rgbToHex({ r, g, b });
};

const opaque = (hex) => rgbToHex({ ...hexToRgb(hex), a: undefined });

// `over` drawn on `under`, as one opaque colour
const composite = (under, over) => {
  const top = hexToRgb(over);
  const bottom = hexToRgb(under);
  const a = top.a === undefined ? 1 : top.a / 100;
  const mix = (channel) =>
    Math.round(top[channel] * a + bottom[channel] * (1 - a));
  return rgbToHex({ r: mix("r"), g: mix("g"), b: mix("b") });
};

export const contrast = (a, b) => {
  const [low, high] = [luminosity(a), luminosity(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};

// The way from one hue to another, in degrees, the short way round
const hueDelta = (from, to) => ((to - from + 540) % 360) - 180;

//#endregion

// The colour a surface is, opaque: the panel shows the background through it
export const ptnSurfaceColor = (theme, surface) => {
  const { colors: themeColors } = theme;
  if (surface === "Panel") {
    return composite(
      opaque(themeColors.secondary || "#888888"),
      themeColors.panel || themeColors.secondary || "#888888"
    );
  }
  return opaque(themeColors["player" + surface] || "#888888");
};

// How vivid the theme's own colours are, against VIVID_REFERENCE
const vividness = (theme) => {
  const { colors: themeColors } = theme;
  const chroma = ["primary", "player1", "player2", "secondary"]
    .filter((key) => themeColors[key])
    .map((key) => toOklch(opaque(themeColors[key])).c);
  const most = chroma.length ? Math.max(...chroma) : VIVID_REFERENCE;
  return Math.min(
    VIVID_RANGE[1],
    Math.max(VIVID_RANGE[0], most / VIVID_REFERENCE)
  );
};

/**
 * The colour picked for a part of PTN on a surface
 *
 * @param {object} theme - with its `colors`
 * @param {string} role - one of PTN_ROLE_IDS
 * @param {string} surface - one of PTN_SURFACE_IDS
 * @returns {string} hex
 */
export const autoPtnColor = (theme, role, surface) => {
  const background = ptnSurfaceColor(theme, surface);
  const lighter = luminosity(background) <= MIDDLE;
  const seedHex = PTN_ROLES[role][lighter ? "onDark" : "onLight"];
  const seed = toOklch(seedHex);

  // The theme's part in it: how vivid, and a lean towards its primary colour
  let { h } = seed;
  const primary = theme.colors.primary
    ? toOklch(opaque(theme.colors.primary))
    : null;
  if (primary && primary.c > 0.04) {
    const delta = hueDelta(h, primary.h);
    if (Math.abs(delta) <= HUE_REACH) {
      h = (h + delta * HUE_PULL + 360) % 360;
    }
  }
  const c = seed.c * vividness(theme);

  // As light or dark as it takes to read: from where it starts, away from
  // the surface, until it does (or as near to it as it gets)
  const step = lighter ? 0.01 : -0.01;
  let best = null;
  for (let l = seed.l; l >= 0.12 && l <= 0.97; l += step) {
    const hex = fromOklch({ l, c, h });
    const ratio = contrast(hex, background);
    if (!best || ratio > best.contrast) {
      best = { hex, contrast: ratio };
    }
    if (ratio >= CONTRAST) {
      break;
    }
  }
  return best.hex;
};

// Every PTN colour as picked for the theme, by key
export const autoPtnColors = (theme) => {
  const picked = {};
  PTN_SURFACE_IDS.forEach((surface) => {
    PTN_ROLE_IDS.forEach((role) => {
      picked[ptnColorKey(role, surface)] = autoPtnColor(theme, role, surface);
    });
  });
  return picked;
};

const sameColor = (a, b) =>
  typeof a === "string" &&
  typeof b === "string" &&
  a.toLowerCase() === b.toLowerCase();

// The keys of the PTN colours the theme leaves to be picked: those it doesn't
// set, or sets to what would be picked anyway
export const autoPtnKeys = (theme) => {
  const picked = autoPtnColors(theme);
  return PTN_COLOR_KEYS.filter(
    (key) => !theme.colors[key] || sameColor(theme.colors[key], picked[key])
  );
};

// Pick the PTN colours under `keys` again, for a theme whose other colours
// have changed; every one the theme doesn't have, by default
export const pickPtnColors = (theme, keys = null) => {
  const picked = autoPtnColors(theme);
  PTN_COLOR_KEYS.forEach((key) => {
    if (keys ? keys.includes(key) : !theme.colors[key]) {
      theme.colors[key] = picked[key];
    }
  });
  return theme;
};

// The theme's colours without the PTN colours that would be picked anyway,
// for theme code that stays short and keeps up with how they're picked
export const withoutAutoPtnColors = (themeColors, theme) => {
  const picked = autoPtnColors(theme);
  const kept = { ...themeColors };
  PTN_COLOR_KEYS.forEach((key) => {
    if (key in kept && sameColor(kept[key], picked[key])) {
      delete kept[key];
    }
  });
  return kept;
};
