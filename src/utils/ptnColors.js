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
//
// A theme can name a colour harmony (`theme.harmonies`, a list of one): the
// hues that stand in that relationship to its primary colour, or the colour
// it names as their base (`theme.harmonyBase`). Each part's hue is then drawn
// towards the nearest of them instead, as is the hue of every colour the
// theme derives from another (themes.js). A section of the theme editor can
// name a harmony of its own (`theme.sectionHarmonies`), which stands in for
// the theme's for the colours of that section left to the theme.

import { colors } from "quasar";
import {
  alphaOf,
  composite,
  fromOklch,
  hueDelta,
  opaque,
  toOklch,
} from "./oklch";

const { luminosity } = colors;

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

// The contrast with its surface a colour is given (WCAG's ratio; body text
// asks for 4.5), and how far the theme may change how vivid it is or what hue
// it has. The panel takes a lower target, by choice: it is often a middle
// tone, where 4.5 leaves only colours near black or white. 3 is WCAG's bar
// for large text, which a ply usually isn't.
const CONTRAST = { 1: 4.5, 2: 4.5, Panel: 3 };
// The luminance at which white and black read equally well on a surface.
// Every colour on a surface goes the same way from it: lighter below this,
// darker above, which leaves each the most room, and so the most colour.
const MIDDLE = 0.179;
const VIVID_RANGE = [0.7, 1.15];
const VIVID_REFERENCE = 0.13;
const HUE_REACH = 50;
const HUE_PULL = 0.3;

// The hues of each harmony, as degrees round from the theme's own
export const HARMONIES = {
  monochromatic: [0],
  analogous: [-30, 0, 30],
  complementary: [0, 180],
  splitComplementary: [0, 150, 210],
  triadic: [0, 120, 240],
  tetradic: [0, 90, 180, 270],
};
export const HARMONY_IDS = Object.keys(HARMONIES);
// The theme editor's sections with harmonies of their own
export const THEME_SECTION_IDS = [
  "interface",
  "pieces",
  "board",
  "rings",
  "ptn",
];
// How far a part's hue goes towards the nearest of them: not all the way,
// so that parts stay apart, and a loss stays nearer red than a road
const HARMONY_PULL = 0.65;
// Less chroma than this has no hue to speak of
const GREY = 0.04;

// The colours a theme's harmonies can be based on (`theme.harmonyBase`):
// the five of the theme editor's Colors. Without one, the primary colour.
export const HARMONY_BASE_IDS = [
  "primary",
  "secondary",
  "ui",
  "player1",
  "player2",
];
const DEFAULT_HARMONY_BASE = "primary";

// The colour a theme's harmonies are based on, by key
export const harmonyBase = (theme) =>
  HARMONY_BASE_IDS.includes(theme.harmonyBase) &&
  theme.colors &&
  theme.colors[theme.harmonyBase]
    ? theme.harmonyBase
    : DEFAULT_HARMONY_BASE;

// The hue the theme's harmonies turn on: their base colour's, or, if that's
// grey, its most vivid other colour's; null if they're all grey
const themeHue = (theme) => {
  const base = harmonyBase(theme);
  const candidates = [base, "primary", "player1", "player2", "secondary"]
    .filter((key, index, all) => all.indexOf(key) === index)
    .filter((key) => theme.colors[key])
    .map((key) => toOklch(opaque(theme.colors[key])));
  if (!candidates.length) {
    return null;
  }
  if (candidates[0].c > GREY && theme.colors[base]) {
    return candidates[0].h;
  }
  const most = candidates.reduce((a, b) => (b.c > a.c ? b : a));
  return most.c > GREY ? most.h : null;
};

// A list of harmonies as stored, with the one there is: a theme or section
// follows one harmony at a time, the first it names (one saved while several
// could be chosen keeps its first)
const harmonyList = (ids) =>
  Array.isArray(ids) ? ids.filter((id) => id in HARMONIES).slice(0, 1) : [];

// The theme's harmonies, as stored, with only the one it follows; null if
// there's none
export const cleanHarmonies = (ids) => {
  const list = harmonyList(ids);
  return list.length ? list : null;
};

// The sections whose colours follow only harmonies of their own, never the
// theme's: the rings, which a theme's harmonies left as they were
const OWN_HARMONY_SECTIONS = ["rings"];

// The harmonies a section's colours follow: its own, or, without any, the
// theme's (but for the rings)
export const sectionHarmonyIds = (theme, section = null) => {
  const own =
    section && theme.sectionHarmonies
      ? harmonyList(theme.sectionHarmonies[section])
      : [];
  return own.length || OWN_HARMONY_SECTIONS.includes(section)
    ? own
    : harmonyList(theme.harmonies);
};

// A theme's section harmonies with only the sections and harmonies there are,
// one each; null if that leaves none
export const cleanSectionHarmonies = (sectionHarmonies) => {
  if (!sectionHarmonies || typeof sectionHarmonies !== "object") {
    return null;
  }
  const clean = {};
  THEME_SECTION_IDS.forEach((section) => {
    const ids = harmonyList(sectionHarmonies[section]);
    if (ids.length) {
      clean[section] = ids;
    }
  });
  return Object.keys(clean).length ? clean : null;
};

// The hues of the harmonies a section's colours follow (sectionHarmonyIds),
// in degrees, each once
export const harmonyHues = (theme, section = null) => {
  const ids = sectionHarmonyIds(theme, section);
  if (!ids.length) {
    return [];
  }
  const base = themeHue(theme);
  if (base === null) {
    return [];
  }
  const hues = [];
  ids.forEach((id) => {
    HARMONIES[id].forEach((turn) => {
      const hue = Math.round((base + turn + 360) % 360);
      if (!hues.includes(hue)) {
        hues.push(hue);
      }
    });
  });
  return hues;
};

// The colours a harmony offers a theme: its base colour turned to each of
// the harmony's hues, to show what choosing it would bring
export const harmonyPreview = (theme, id) => {
  const base = themeHue(theme);
  const from = theme.colors && theme.colors[harmonyBase(theme)];
  if (base === null || typeof from !== "string" || !(id in HARMONIES)) {
    return [];
  }
  const color = toOklch(opaque(from));
  // A grey base colour has no hue to show: the previews are vivid instead
  if (color.c <= GREY) {
    color.c = VIVID_REFERENCE;
  }
  return HARMONIES[id].map((turn) =>
    fromOklch({ ...color, h: (base + turn + 360) % 360 })
  );
};

// The colours of the harmony a section's colours follow (sectionHarmonyIds),
// as its option shows them (harmonyPreview), for the colour pickers
export const harmonyColors = (theme, section = null) => {
  const ids = sectionHarmonyIds(theme, section);
  return ids.length ? harmonyPreview(theme, ids[0]) : [];
};

// A hue drawn towards the nearest of the theme's harmony hues
const harmonizeHue = (h, anchors) => {
  const delta = anchors
    .map((anchor) => hueDelta(h, anchor))
    .reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));
  return { h: (h + delta * HARMONY_PULL + 360) % 360, delta };
};

// A colour the theme derives from another, with its hue drawn towards the
// nearest of the hues of the harmonies its section follows: as light, as
// vivid (if a screen shows it) and as opaque as it was. A grey is left as it
// is, as is every colour without harmonies to follow.
export const harmonizeColor = (theme, hex, section = null) => {
  const anchors = harmonyHues(theme, section);
  if (!anchors.length || typeof hex !== "string") {
    return hex;
  }
  const color = toOklch(opaque(hex));
  if (color.c < 0.01) {
    return hex;
  }
  const { h, delta } = harmonizeHue(color.h, anchors);
  if (Math.abs(delta) < 0.5) {
    return hex;
  }
  return fromOklch({ ...color, h }, alphaOf(hex));
};

export const contrast = (a, b) => {
  const [low, high] = [luminosity(a), luminosity(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};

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

  // The theme's part in it: how vivid, and a lean towards the nearest hue of
  // its harmonies, or, without any, towards its primary colour if that's near
  let { h } = seed;
  const anchors = harmonyHues(theme, "ptn");
  if (anchors.length) {
    ({ h } = harmonizeHue(h, anchors));
  } else {
    const primary = theme.colors.primary
      ? toOklch(opaque(theme.colors.primary))
      : null;
    if (primary && primary.c > GREY) {
      const delta = hueDelta(h, primary.h);
      if (Math.abs(delta) <= HUE_REACH) {
        h = (h + delta * HUE_PULL + 360) % 360;
      }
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
    if (ratio >= CONTRAST[surface]) {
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
