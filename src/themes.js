import Vue from "vue";
import { colors } from "quasar";
import {
  defaultsDeep,
  forEach,
  isObject,
  isFunction,
  isPlainObject,
  kebabCase,
  omit,
  pick,
} from "lodash";
import {
  minimizeThemeMaterials,
  normalizeMaterialSet,
} from "./utils/materials";
import { COLOR_FALLBACKS, pieceColor } from "./utils/pieceColors";

import {
  PTN_COLOR_KEYS,
  autoPtnColors,
  cleanSectionHarmonies,
  harmonizeColor,
  harmonyHues,
  pickPtnColors,
  withoutAutoPtnColors,
} from "./utils/ptnColors";
import { fromOklch, opaque, toOklch } from "./utils/oklch";

export const PRIMARY_COLOR_IDS = [
  "primary",
  "secondary",
  "ui",
  "player1",
  "player2",
];
export const HIDDEN_COLOR_IDS = [
  "bg",
  "player1clear",
  "player2clear",
  "player1flatOpaque",
  "player2flatOpaque",
  "panelOpaque",
  "panelOpaqueHover",
  "panelClear",
  "panelClearHover",
];

export const RING_COLOR_IDS = ["ring1", "ring2", "ring3", "ring4"];

// The theme editor's sections of colours, other than the few the rest follow
// (PRIMARY_COLOR_IDS), with the colours each shows. Each colour but the text
// colours and the shadow is left to the theme until it's set: derived from
// another, or picked; a Wall or Capstone Border follows another colour
// until it has its own (utils/pieceColors.js).
export const SECTION_COLOR_KEYS = {
  interface: ["accent", "panel", "textLight", "textDark", "umbra"],
  pieces: [1, 2].flatMap((player) =>
    ["road", "flat", "wall", "special", "border", "capborder"].map(
      (part) => `player${player}${part}`
    )
  ),
  board: ["board1", "board2", "board3"],
  rings: RING_COLOR_IDS,
  ptn: PTN_COLOR_KEYS,
};

// The section a colour is shown in
export const colorSection = (key) =>
  Object.keys(SECTION_COLOR_KEYS).find((section) =>
    SECTION_COLOR_KEYS[section].includes(key)
  ) || null;

const LIGHT = 0.6;
const MED = 0.4;
const DARK = 0.06;

export const isLightLight = function (c) {
  return colors.luminosity(c) > LIGHT;
};

export const isLight = function (c) {
  return colors.luminosity(c) > MED;
};

export const isMedium = function (c) {
  const luminosity = colors.luminosity(c);
  return luminosity > DARK && luminosity <= MED;
};

export const isDark = function (c) {
  return colors.luminosity(c) <= MED;
};

export const isDarkDark = function (c) {
  return colors.luminosity(c) <= DARK;
};

const computeRoad = (c) => colors.lighten(c, isDarkDark(c) ? 15 : 0);
const computeFlat = (c) => colors.lighten(c, isLight(c) ? -5 : 15);
const computeSpecial = (c) =>
  colors.lighten(c, isLightLight(c) ? -15 : isDarkDark(c) ? 15 : 15);
const computeStoneBorder = (c) =>
  colors.lighten(c, isDarkDark(c) ? 35 : isDark(c) ? -50 : -35);
export const COMPUTED = {
  primary: {
    primaryDark: isDark,
  },
  secondary: {
    secondaryDark: isDark,
    colors: {
      bg: (c) => colors.changeAlpha(c, 1),
      panel: (c) =>
        colors.changeAlpha(colors.lighten(c, isDark(c) ? 15 : -15), 0.8),
      board1: (c) => colors.lighten(c, isDark(c) ? 30 : -27),
      board2: (c) => colors.lighten(c, isDark(c) ? 27 : -30),
      board3: (c) => colors.lighten(c, isDark(c) ? 15 : -15),
    },
  },
  board1: {
    board1Dark: isDark,
  },
  board2: {
    board2Dark: isDark,
  },
  ui: {
    isDark,
    colors: {
      accent: (c) => colors.lighten(c, isDarkDark(c) ? 5 : -15),
    },
  },
  accent: {
    accentDark: isDark,
  },
  panel: {
    panelDark: isDark,
    colors: {
      panelOpaque: (c) => colors.changeAlpha(c, 1),
      panelOpaqueHover: (c) =>
        colors.changeAlpha(
          colors.blend(
            isDark(c) ? "rgba(255, 255, 255, 0.15)" : "rgba(0, 0, 0, 0.075)",
            c
          ),
          1
        ),
      panelClear: (c) => colors.changeAlpha(c, -1),
      panelClearHover: (c) =>
        colors.changeAlpha(
          colors.blend(
            isDark(c) ? "rgba(255, 255, 255, 0.15)" : "rgba(0, 0, 0, 0.075)",
            c
          ),
          -1
        ),
    },
  },
  player1: {
    player1Dark: isDark,
    colors: {
      player1clear: (c) => colors.changeAlpha(c, -1),
      player1road: computeRoad,
      player1flat: computeFlat,
      player1special: computeSpecial,
      player1border: computeStoneBorder,
    },
  },
  player2: {
    player2Dark: isDark,
    colors: {
      player2clear: (c) => colors.changeAlpha(c, -1),
      player2road: computeRoad,
      player2flat: computeFlat,
      player2special: computeSpecial,
      player2border: computeStoneBorder,
    },
  },
  player1flat: {
    player1FlatDark: isDark,
    colors: {
      player1flatOpaque: (c) => colors.changeAlpha(c, 1),
    },
  },
  // (a wall's text: its own colour's, else the capstone colour's)
  player1special: {
    player1SpecialDark: isDark,
    player1WallDark: (c, theme) =>
      isDark(pieceColor(theme.colors, "player1wall")),
  },
  player1wall: {
    player1WallDark: isDark,
  },
  player2flat: {
    player2FlatDark: isDark,
    colors: {
      player2flatOpaque: (c) => colors.changeAlpha(c, 1),
    },
  },
  // (a wall's text: its own colour's, else the capstone colour's)
  player2special: {
    player2SpecialDark: isDark,
    player2WallDark: (c, theme) =>
      isDark(pieceColor(theme.colors, "player2wall")),
  },
  player2wall: {
    player2WallDark: isDark,
  },
};

// A colour derived from another. One the theme editor shows also leans
// towards the colour harmonies its section follows, if there are any
// (utils/ptnColors.js); the hidden ones are their parents exactly, but for
// how opaque they are.
const deriveColor = (theme, fromKey, toKey, toVar) => {
  const value = COMPUTED[fromKey][toKey][toVar](theme.colors[fromKey], theme);
  return toKey === "colors" && !HIDDEN_COLOR_IDS.includes(toVar)
    ? harmonizeColor(theme, value, colorSection(toVar))
    : value;
};

// Each derived colour the theme editor shows, with the one it's derived from
const DERIVED_COLORS = () => {
  const derived = [];
  forEach(COMPUTED, (computed, fromKey) => {
    forEach(computed.colors, (compute, toVar) => {
      if (!HIDDEN_COLOR_IDS.includes(toVar)) {
        derived.push({ fromKey, toVar });
      }
    });
  });
  return derived;
};

// Derive the colours under `keys` again, for a theme whose harmonies or
// primary colours have changed; every derived colour, by default
export const deriveColors = (theme, keys = null) => {
  DERIVED_COLORS().forEach(({ fromKey, toVar }) => {
    if (fromKey in theme.colors && (!keys || keys.includes(toVar))) {
      theme.colors[toVar] = deriveColor(theme, fromKey, "colors", toVar);
    }
  });
  return theme;
};

// The rings left to the theme: white over a dark theme, black over a light
// one, each more opaque than the last (or less, over a light one)
const RING_DEFAULTS = {
  dark: ["#ffffff44", "#ffffff88", "#ffffffcc", "#ffffffff"],
  light: ["#000000aa", "#00000077", "#00000044", "#00000011"],
};
// How vivid a ring is tinted: enough to read as its hue, over a board, at the
// rings' opacity
const RING_CHROMA = 0.08;

// A ring tinted the hue: as light as it was, or, where a screen can't show the
// hue that vividly that light (as at white or black), as near to it as one
// can; as opaque as it was. How vivid it comes out is measured, as the gamut
// check lets through near-black colours with no chroma left.
const tintRing = (hex, h) => {
  let { l } = toOklch(opaque(hex));
  const step = l > 0.5 ? -0.01 : 0.01;
  let tint = fromOklch({ l, c: RING_CHROMA, h });
  while (toOklch(tint).c < RING_CHROMA * 0.95 && Math.abs(l - 0.5) > 0.01) {
    l += step;
    tint = fromOklch({ l, c: RING_CHROMA, h });
  }
  return tint + hex.slice(7);
};

// The rings left to the theme, by key: without harmonies of the Rings
// section's own (a theme's harmonies leave them be), the defaults; with them,
// each tinted the harmonies' hues in turn
export const autoRingColors = (theme) => {
  const hues = harmonyHues(theme, "rings");
  const rings = {};
  RING_DEFAULTS[theme.isDark ? "dark" : "light"].forEach((hex, index) => {
    rings[RING_COLOR_IDS[index]] = hues.length
      ? tintRing(hex, hues[index % hues.length])
      : hex;
  });
  return rings;
};

// Every colour the theme editor shows that's left to the theme until it's
// set, by key, as the theme would have it: derived, or picked
export const autoColors = (theme) => {
  const auto = {};
  DERIVED_COLORS().forEach(({ fromKey, toVar }) => {
    if (fromKey in theme.colors) {
      auto[toVar] = deriveColor(theme, fromKey, "colors", toVar);
    }
  });
  return { ...auto, ...autoRingColors(theme), ...autoPtnColors(theme) };
};

const sameColor = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

// The keys of the colours that are as the theme would have them: not set to
// anything else
export const autoColorKeys = (theme, auto = autoColors(theme)) => {
  return Object.keys(auto).filter(
    (key) => !theme.colors[key] || sameColor(theme.colors[key], auto[key])
  );
};

// Whether a ring is one of those the theme draws
const isDrawnRing = (theme, key) =>
  !RING_COLOR_IDS.includes(key) || Number(key.slice(4)) <= (theme.rings || 0);

// The keys of a section's colours that are set to something other than what
// the theme would have. Rings it doesn't draw don't count.
export const customColorKeys = (theme, section) => {
  const auto = autoColors(theme);
  return SECTION_COLOR_KEYS[section].filter(
    (key) =>
      key in auto &&
      theme.colors[key] &&
      isDrawnRing(theme, key) &&
      !sameColor(theme.colors[key], auto[key])
  );
};

// Set the colours under `keys` to what the theme would have them, for a
// theme whose colours or harmonies have changed; every one, by default
export const applyAutoColors = (theme, keys = null) => {
  const wanted = (key) => !keys || keys.includes(key);
  deriveColors(theme, keys);
  const rings = autoRingColors(theme);
  RING_COLOR_IDS.filter(wanted).forEach(
    (key) => (theme.colors[key] = rings[key])
  );
  // Last, as they're picked for surfaces derived above
  pickPtnColors(theme, PTN_COLOR_KEYS.filter(wanted));
  return theme;
};

export const computeFrom = (
  theme,
  fromKey,
  missingOnly = false,
  topLevelOnly = false
) => {
  forEach(COMPUTED[fromKey], (compute, toKey) => {
    if (isFunction(compute)) {
      if (fromKey in theme.colors && (!missingOnly || !(toKey in theme))) {
        theme[toKey] = compute(theme.colors[fromKey], theme);
      }
    } else if (!topLevelOnly && isObject(compute)) {
      forEach(compute, (computeVar, toVar) => {
        if (
          fromKey in theme.colors &&
          (HIDDEN_COLOR_IDS.includes(toVar) ||
            !missingOnly ||
            !(toVar in theme[toKey]))
        ) {
          theme[toKey][toVar] = deriveColor(theme, fromKey, toKey, toVar);
        }
      });
      // Auto colours: a colour that follows one computed here (a Wall, a
      // Capstone Border) follows it again, so equal to it, as computed the
      // same way
      if (!missingOnly && toKey === "colors") {
        Object.entries(COLOR_FALLBACKS).forEach(([key, source]) => {
          if (source in compute) {
            Vue.delete(theme.colors, key);
          }
        });
      }
    }
  });
};

export const computeMissing = (theme) => {
  // Only the sections and harmonies there are
  const sectionHarmonies = cleanSectionHarmonies(theme.sectionHarmonies);
  if (sectionHarmonies) {
    theme.sectionHarmonies = sectionHarmonies;
  } else {
    delete theme.sectionHarmonies;
  }
  Object.keys(COMPUTED).forEach((fromKey) => {
    computeFrom(theme, fromKey, true);
  });
  // A wall's text always from the colour that paints it now, which may be
  // another colour's (a copy of a theme carries the flag it had)
  [1, 2].forEach((n) => {
    const wall = pieceColor(theme.colors, `player${n}wall`);
    try {
      if (wall) {
        theme[`player${n}WallDark`] = isDark(wall);
      }
    } catch (error) {
      // (not a colour: the flag as it was)
    }
  });
  defaultsDeep(theme, {
    boardChecker: false,
    fromCenter: false,
    rings: 0,
    vars: { "piece-border-width": 1, "rings-opacity": 0.25, "ptn-shadow": 0.5 },
    colors: autoRingColors(theme),
  });
  // The PTN colours it doesn't set, picked for its surfaces
  pickPtnColors(theme);
  return theme;
};

export const MAX_THEME_NAME_LENGTH = 16;

// Reads theme code (JSON) into a complete theme with a name and ID that
// don't collide with `existing`. Throws an Error on anything that isn't a
// theme.
// Theme code's 3D materials repaired, or dropped if they are not a set
// (every import); returns the theme
export const normalizeThemeMaterials = (theme) => {
  if (isPlainObject(theme.materials)) {
    theme.materials = normalizeMaterialSet(theme.materials);
  } else {
    delete theme.materials;
  }
  return theme;
};

export const parseImportedTheme = (json, existing = []) => {
  let theme;
  try {
    theme = JSON.parse(json);
  } catch (error) {
    throw new Error("Invalid theme");
  }
  if (
    !isObject(theme) ||
    typeof theme.name !== "string" ||
    !theme.name.trim() ||
    !isObject(theme.colors)
  ) {
    throw new Error("Invalid theme");
  }
  const ids = existing.map((t) => t.id);
  const base = theme.name.trim().slice(0, MAX_THEME_NAME_LENGTH);
  let name = base;
  let number = 1;
  while (ids.includes(kebabCase(name))) {
    number++;
    const suffix = " " + number;
    name = base.slice(0, MAX_THEME_NAME_LENGTH - suffix.length) + suffix;
  }
  delete theme.isBuiltIn;
  normalizeThemeMaterials(theme);
  theme.name = name;
  theme.id = kebabCase(name);
  return computeMissing(theme);
};

export const boardOnly = (theme) => {
  theme = stripComputedThemeProps(theme);
  theme = pick(theme, [
    "id",
    "isBuiltIn",
    "boardStyle",
    "boardChecker",
    "fromCenter",
    "rings",
    "vars",
    "colors",
  ]);
  theme.vars = pick(theme.vars, ["piece-border-width", "rings-opacity"]);
  theme.colors = pick(theme.colors, [
    "primary",
    "secondary",
    "board1",
    "board2",
    "board3",
    "player1",
    "player1road",
    "player1flat",
    "player1wall",
    "player1special",
    "player1border",
    "player1capborder",
    "player2",
    "player2road",
    "player2flat",
    "player2wall",
    "player2special",
    "player2border",
    "player2capborder",
    "ring1",
    "ring2",
    "ring3",
    "ring4",
    "textLight",
    "textDark",
    "umbra",
  ]);
  return theme;
};

const COMPUTED_THEME_PROPS = Object.values(COMPUTED).reduce(
  (props, computedFrom) => {
    forEach(computedFrom, (compute, toKey) => {
      if (isFunction(compute) && !props.includes(toKey)) {
        props.push(toKey);
      }
    });
    return props;
  },
  []
);

export const stripComputedThemeProps = (theme) => {
  return omit(theme, COMPUTED_THEME_PROPS);
};

export const stripHiddenThemeColors = (theme) => {
  return {
    ...theme,
    colors: omit(theme.colors, HIDDEN_COLOR_IDS),
  };
};

// Without the PTN colours that would be picked anyway (utils/ptnColors.js)
export const stripAutoPtnColors = (theme) => {
  if (!theme.colors || !PTN_COLOR_KEYS.some((key) => key in theme.colors)) {
    return theme;
  }
  return { ...theme, colors: withoutAutoPtnColors(theme.colors, theme) };
};

// (its 3D materials as written out: minimizeThemeMaterials)
export const themeForExport = (theme, board = false) => {
  const sanitized = stripAutoPtnColors(
    stripHiddenThemeColors(
      stripComputedThemeProps(minimizeThemeMaterials(theme))
    )
  );
  return board ? boardOnly(sanitized) : sanitized;
};

export function parseHexRgba(hex) {
  if (typeof hex !== "string") return hex;
  hex = hex.replace(/^#/, "");
  if (hex.length === 3) {
    hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
  } else if (hex.length === 4) {
    hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2] + hex[3] + hex[3];
  }
  const num = parseInt(hex, 16);
  if (hex.length > 6) {
    return {
      r: (num >> 24) & 255,
      g: (num >> 16) & 255,
      b: (num >> 8) & 255,
      a: (num & 255) / 255,
    };
  }
  return { r: num >> 16, g: (num >> 8) & 255, b: num & 255, a: 1 };
}

export function compositeColors(bgHex, fgHex, fgOpacity) {
  const bg = parseHexRgba(bgHex);
  const fg = parseHexRgba(fgHex);
  const a = fg.a * (fgOpacity !== undefined ? fgOpacity : 1);
  const r = Math.round(fg.r * a + bg.r * (1 - a));
  const g = Math.round(fg.g * a + bg.g * (1 - a));
  const b = Math.round(fg.b * a + bg.b * (1 - a));
  return "#" + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
}

export const BOARD_STYLES = [
  "blank",
  "diamonds1",
  "diamonds2",
  "diamonds3",
  "grid1",
  "grid2",
  "grid3",
];

export const THEMES = [
  {
    id: "aaron",
    boardStyle: "grid2",
    boardChecker: false,
    fromCenter: true,
    rings: 4,
    vars: {
      "piece-border-width": 1,
      "rings-opacity": 0.42,
    },
    // Its 3D materials (utils/materials.js), Craig's of 2026-11-30: wood
    // flats for both players, their capstones Everything's wood (written
    // out with wood's piece look as it was then, so that a later look
    // leaves them as they are), a wood board whose dark squares are plain,
    // and the panel and frame plain; every wood at Contrast 0.3 (Craig,
    // 2026-11-30)
    materials: {
      all: {
        texture: "wood",
        pattern: 0.3,
        scale: 0.5,
        uniqueness: 0.5,
        roughness: 0.6,
        sheen: 0.3,
        clearcoat: 0,
        bump: 0.5,
        frost: 0,
      },
      players: {
        1: {
          flat: {
            texture: "wood",
            pattern: 0.3,
            scale: 0.5,
            uniqueness: 0.5,
            roughness: 0.6,
            sheen: 0.3,
            clearcoat: 0.2,
            bump: 0.5,
            frost: 0,
            scaleY: null,
            scaleZ: null,
            layout: "alternating",
            angle: 0,
            rings: 0,
            ringAngle: 0,
            border: "ring",
          },
        },
        sync: true,
      },
      board: {
        texture: "wood",
        pattern: 0.3,
        scale: 0.75,
        uniqueness: 0.5,
        roughness: 0.5,
        sheen: 0,
        clearcoat: 0,
        bump: 0.5,
        frost: 0,
        scaleY: 0.25,
        scaleZ: 0.5,
        layout: "alternating",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
      board2: {
        texture: "none",
        pattern: 0.5,
        scale: 0.5,
        uniqueness: 0.5,
        roughness: 0.8,
        sheen: 0,
        clearcoat: 0,
        bump: 0.5,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "seamless",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
      panel: {
        texture: "none",
        pattern: 0.5,
        scale: 0.5,
        uniqueness: 0.5,
        roughness: 0.8,
        sheen: 0,
        clearcoat: 0,
        bump: 0.5,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "alternating",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
      frame: {
        texture: "none",
        pattern: 0.5,
        scale: 0.5,
        uniqueness: 0.5,
        roughness: 0.6,
        sheen: 0,
        clearcoat: 0,
        bump: 0.5,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "seamless",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
    },
    colors: {
      primary: "#59cce3",
      secondary: "#353947",
      ui: "#363636",
      accent: "#212121",
      panel: "#727a94cc",
      board1: "#806e66",
      board2: "#2d303b",
      board3: "#4c536b",
      player1: "#ffffff",
      player1road: "#ffffff",
      player1flat: "#f2f2f2",
      player1special: "#e6e6e6",
      player1border: "#707070",
      player2: "#2f323d",
      player2road: "#1c1c1c",
      player2flat: "#4e515a",
      player2special: "#4e515a",
      player2border: "#000000",
      ring1: "#5a4256",
      ring2: "#bf917a",
      ring3: "#874837",
      ring4: "#55211a",
      textLight: "#e8e8e8cc",
      textDark: "#0a0a0acc",
      umbra: "#00000033",
    },
  },
  {
    id: "aer",
    boardStyle: "grid2",
    boardChecker: true,
    fromCenter: true,
    rings: 3,
    vars: {
      "piece-border-width": 1,
      "rings-opacity": 0.47,
    },
    // Its 3D materials (utils/materials.js), Craig's of 2026-12-04 (task 47),
    // written out in full: matte stone everywhere, the board and the frame
    // each in one piece at Scale 1
    materials: {
      all: {
        texture: "stone",
        pattern: 1,
        scale: 0.7,
        roughness: 1,
        sheen: 0,
        bump: 0,
      },
      players: {
        sync: true,
      },
      board: {
        texture: "stone",
        pattern: 0.5,
        scale: 1,
        uniqueness: 0.5,
        roughness: 1,
        sheen: 0,
        clearcoat: 0,
        bump: 0,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "seamless",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
      frame: {
        texture: "stone",
        pattern: 0.5,
        scale: 1,
        uniqueness: 0.5,
        roughness: 1,
        sheen: 0,
        clearcoat: 0,
        bump: 0,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "seamless",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
    },
    colors: {
      primary: "#edc695",
      secondary: "#cadede",
      ui: "#728185",
      accent: "#3c4447",
      panel: "#acbdbdcc",
      board1: "#b8d1d1",
      board2: "#b4cccc",
      board3: "#b6cdcf88",
      player1: "#e9ecd1",
      player1road: "#e6e6c3",
      player1flat: "#f5eec6",
      player1special: "#f7edb5",
      player1border: "#6c8481",
      player2: "#485755",
      player2road: "#526e6b",
      player2flat: "#6c8481",
      player2special: "#779995",
      player2border: "#242c2b",
      ring1: "#cadedeff",
      ring2: "#aecfcf87",
      ring3: "#cae3e3cc",
      ring4: "#ffffffff",
      textLight: "#fafafacd",
      textDark: "#212121cd",
      umbra: "#00000054",
    },
  },
  {
    id: "aether",
    boardStyle: "grid1",
    boardChecker: false,
    vars: {
      "piece-border-width": 1,
      "rings-opacity": 0.25,
    },
    // Its 3D materials (utils/materials.js), Craig's "Aether 2" of
    // 2026-12-04 (task 47), written out in full: glass pieces (their colours
    // see-through) frosted by Everything, player 1's flat and capstone
    // borders painted (opaque, over the glass), the board and the panel
    // Painted of their own; the players together
    materials: {
      all: {
        texture: "none",
        frost: 0.25,
        border: "ring",
      },
      players: {
        1: {
          flatBorder: {
            texture: "none",
            pattern: 0.5,
            scale: 0.5,
            uniqueness: 0.5,
            roughness: 0.5,
            sheen: 0,
            clearcoat: 0,
            bump: 0.5,
            frost: 0,
            scaleY: null,
            scaleZ: null,
            layout: "alternating",
            angle: 0,
            rings: 0,
            ringAngle: 0,
            border: "ring",
          },
          capBorder: {
            texture: "none",
            pattern: 0.5,
            scale: 0.5,
            uniqueness: 0.5,
            roughness: 0.5,
            sheen: 0,
            clearcoat: 0,
            bump: 0.5,
            frost: 0,
            scaleY: null,
            scaleZ: null,
            layout: "alternating",
            angle: 0,
            rings: 0,
            ringAngle: 0,
            border: "ring",
          },
        },
        sync: true,
      },
      board: {
        texture: "none",
        pattern: 0.5,
        scale: 0.5,
        uniqueness: 0.5,
        roughness: 0.8,
        sheen: 0,
        clearcoat: 0,
        bump: 0.5,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "alternating",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
      panel: {
        texture: "none",
        pattern: 0.5,
        scale: 0.5,
        uniqueness: 0.5,
        roughness: 0.8,
        sheen: 0,
        clearcoat: 0,
        bump: 0.5,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "alternating",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
    },
    colors: {
      primary: "#ffffffcc",
      secondary: "#000000",
      ui: "#000000cc",
      accent: "#303030",
      panel: "#5c5c5ccc",
      board1: "#000000",
      board2: "#333333",
      board3: "#000000",
      player1: "#ffffff",
      player1road: "#ffffffcc",
      player1flat: "#ddddddcc",
      player1special: "#e8e8e8cc",
      player1border: "#545454",
      player2: "#333333",
      player2road: "#ffffffcc",
      player2flat: "#222222cc",
      player2special: "#181818cc",
      player2border: "#fcfcfc",
      textLight: "#ffffff",
      textDark: "#000000",
      umbra: "#00000066",
    },
  },
  {
    id: "aqua",
    boardStyle: "diamonds1",
    boardChecker: true,
    rings: 4,
    vars: {
      "piece-border-width": 2,
      "rings-opacity": 0.5,
    },
    // Its 3D materials (utils/materials.js), Craig's of 2026-12-04 (task 47),
    // written out in full: matte stone everywhere, the board and the frame
    // each in one piece
    materials: {
      all: {
        texture: "stone",
        pattern: 1,
        scale: 0.75,
        roughness: 1,
        sheen: 0,
        bump: 0,
      },
      players: {
        sync: true,
      },
      board: {
        texture: "stone",
        pattern: 1,
        scale: 0.75,
        uniqueness: 0.5,
        roughness: 1,
        sheen: 0,
        clearcoat: 0,
        bump: 0,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "seamless",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
      frame: {
        texture: "stone",
        pattern: 1,
        scale: 0.75,
        uniqueness: 0.5,
        roughness: 1,
        sheen: 0,
        clearcoat: 0,
        bump: 0,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "seamless",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
    },
    colors: {
      primary: "#0a9396",
      secondary: "#001219",
      ui: "#0f2933",
      accent: "#1b343d",
      panel: "#3c6f77cc",
      board1: "#004351",
      board2: "#004f60",
      board3: "#3c6f77",
      player1: "#94d2bd",
      player1road: "#94d2bd",
      player1flat: "#8dc8b4",
      player1special: "#a4d9c7",
      player1border: "#001219",
      player2: "#0f2933",
      player2road: "#0a9396",
      player2flat: "#08858a",
      player2special: "#17979c",
      player2border: "#001219",
      ring1: "#00424fff",
      ring2: "#006275ff",
      ring3: "#2f8799ff",
      ring4: "#379cb0ff",
      textLight: "#fff5dbcc",
      textDark: "#001219cc",
      umbra: "#00000033",
    },
  },
  {
    id: "atlas",
    boardStyle: "grid2",
    boardChecker: false,
    fromCenter: true,
    rings: 4,
    vars: {
      "piece-border-width": 1,
      "rings-opacity": 0.4,
    },
    // Its 3D materials (utils/materials.js), Craig's of 2026-12-04 (task 47),
    // written out in full: player 1's pieces wood and player 2's stone, each
    // in its texture's own look, with painted borders; a polished stone board
    // in one piece (at Scale 0.4 since task 70, Craig's of 2026-12-11)
    materials: {
      players: {
        1: {
          flat: {
            texture: "wood",
            pattern: 0.5,
            scale: 0.5,
            uniqueness: 0.5,
            roughness: 0.6,
            sheen: 0.3,
            clearcoat: 0,
            bump: 0.5,
            frost: 0,
            scaleY: null,
            scaleZ: null,
            layout: "alternating",
            angle: 0,
            rings: 0,
            ringAngle: 0,
            border: "ring",
          },
          flatBorder: {
            texture: "none",
            pattern: 0.5,
            scale: 0.5,
            uniqueness: 0.5,
            roughness: 0.5,
            sheen: 0,
            clearcoat: 0,
            bump: 0.5,
            frost: 0,
            scaleY: null,
            scaleZ: null,
            layout: "alternating",
            angle: 0,
            rings: 0,
            ringAngle: 0,
            border: "ring",
          },
          cap: {
            texture: "wood",
            pattern: 0.5,
            scale: 0.5,
            uniqueness: 0.5,
            roughness: 0.6,
            sheen: 0.3,
            clearcoat: 0,
            bump: 0.5,
            frost: 0,
            scaleY: null,
            scaleZ: null,
            layout: "alternating",
            angle: 0,
            rings: 0,
            ringAngle: 0,
            border: "ring",
          },
          capBorder: {
            texture: "none",
            pattern: 0.5,
            scale: 0.5,
            uniqueness: 0.5,
            roughness: 0.5,
            sheen: 0,
            clearcoat: 0,
            bump: 0.5,
            frost: 0,
            scaleY: null,
            scaleZ: null,
            layout: "alternating",
            angle: 0,
            rings: 0,
            ringAngle: 0,
            border: "ring",
          },
        },
        2: {
          flat: {
            texture: "stone",
            pattern: 0.5,
            scale: 0.5,
            uniqueness: 1,
            roughness: 0.3,
            sheen: 0.1,
            clearcoat: 0,
            bump: 0.5,
            frost: 0,
            scaleY: null,
            scaleZ: null,
            layout: "alternating",
            angle: 0,
            rings: 0,
            ringAngle: 0,
            border: "ring",
          },
          flatBorder: {
            texture: "none",
            pattern: 0.5,
            scale: 0.5,
            uniqueness: 0.5,
            roughness: 0.5,
            sheen: 0,
            clearcoat: 0,
            bump: 0.5,
            frost: 0,
            scaleY: null,
            scaleZ: null,
            layout: "alternating",
            angle: 0,
            rings: 0,
            ringAngle: 0,
            border: "ring",
          },
          cap: {
            texture: "stone",
            pattern: 0.5,
            scale: 0.5,
            uniqueness: 1,
            roughness: 0.3,
            sheen: 0.1,
            clearcoat: 0,
            bump: 0.5,
            frost: 0,
            scaleY: null,
            scaleZ: null,
            layout: "alternating",
            angle: 0,
            rings: 0,
            ringAngle: 0,
            border: "ring",
          },
          capBorder: {
            texture: "none",
            pattern: 0.5,
            scale: 0.5,
            uniqueness: 0.5,
            roughness: 0.5,
            sheen: 0,
            clearcoat: 0,
            bump: 0.5,
            frost: 0,
            scaleY: null,
            scaleZ: null,
            layout: "alternating",
            angle: 0,
            rings: 0,
            ringAngle: 0,
            border: "ring",
          },
        },
        sync: false,
      },
      board: {
        texture: "stone",
        pattern: 0.3,
        scale: 0.4,
        uniqueness: 0.5,
        roughness: 0,
        sheen: 0,
        clearcoat: 0,
        bump: 0.7,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "seamless",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
    },
    colors: {
      primary: "#baa254",
      secondary: "#d9cfad",
      ui: "#e8e2d8",
      accent: "#537094",
      panel: "#bab2a4cc",
      board1: "#537094",
      board2: "#3d5878",
      board3: "#3d5878",
      player1: "#fff7e8",
      player1road: "#ffffff",
      player1flat: "#fff7e8",
      player1special: "#fff7e8",
      player1border: "#634831",
      player2: "#709c81",
      player2road: "#abd6bb",
      player2flat: "#709c81",
      player2special: "#709c81",
      player2border: "#112e03",
      ring1: "#00000011",
      ring2: "#00000044",
      ring3: "#00000077",
      ring4: "#000000aa",
      textLight: "#ffffffff",
      textDark: "#634831",
      umbra: "#453c3455",
    },
  },
  {
    id: "backlit",
    boardStyle: "grid2",
    boardChecker: false,
    vars: { "piece-border-width": 2 },
    colors: {
      primary: "#6a3582",
      secondary: "#777777cc",
      ui: "#888888",
      accent: "#cacaca",
      panel: "#b8b8b8cc",
      board1: "#888888",
      board2: "#777777",
      board3: "#999999",
      player1: "#eeeeee",
      player1road: "#ffffff",
      player1flat: "#999999",
      player1special: "#999999",
      player1border: "#ffffff",
      player2: "#444444",
      player2road: "#000000",
      player2flat: "#777777",
      player2special: "#777777",
      player2border: "#000000",
      textLight: "#fafafacd",
      textDark: "#212121cd",
      umbra: "#00000022",
    },
  },
  {
    id: "bubbletron",
    boardStyle: "diamonds3",
    boardChecker: false,
    rings: 4,
    vars: {
      "piece-border-width": 2,
      "rings-opacity": 0.25,
    },
    colors: {
      primary: "#1b47f5",
      secondary: "#282033",
      ui: "#202b59",
      accent: "#141d42",
      panel: "#202b59cc",
      board1: "#202b59",
      board2: "#282033",
      board3: "#282033",
      player1: "#e055c3",
      player1road: "#e055c3",
      player1flat: "#202b59cc",
      player1special: "#e055c3",
      player1border: "#e055c3",
      player2: "#50ffe1",
      player2road: "#50ffe1",
      player2flat: "#202b59cc",
      player2special: "#50ffe1",
      player2border: "#50ffe1",
      ring1: "#202b5944",
      ring2: "#9b4fff88",
      ring3: "#f7be2dcc",
      ring4: "#c0e055ff",
      textLight: "#fafafacd",
      textDark: "#282033cc",
      umbra: "#28203354",
    },
  },
  {
    id: "classic",
    boardStyle: "blank",
    boardChecker: true,
    vars: {
      "piece-border-width": 1,
    },
    colors: {
      primary: "#8bc34a",
      secondary: "#607d8b",
      ui: "#263238",
      accent: "#202a2f",
      panel: "#78909cc0",
      board1: "#90a4ae",
      board2: "#8a9faa",
      board3: "#78909c",
      player1: "#cfd8dc",
      player1road: "#cfd8dc",
      player1flat: "#cfd8dc",
      player1special: "#eceff1",
      player1border: "#546e7a",
      player2: "#263238",
      player2road: "#455a64",
      player2flat: "#546e7a",
      player2special: "#455a64",
      player2border: "#263238",
      textLight: "#fafafacd",
      textDark: "#212121cd",
      umbra: "#00000033",
    },
  },
  {
    id: "discord",
    boardStyle: "grid1",
    boardChecker: false,
    fromCenter: false,
    rings: 0,
    vars: { "piece-border-width": 2, "rings-opacity": 0.25 },
    // Its 3D materials (utils/materials.js), Craig's of 2026-12-04 (task 47),
    // written out in full: stone pieces without a border for both players, a
    // metal board in one piece up the files (which the panel takes), and a
    // plain frame
    materials: {
      all: {
        texture: "stone",
        pattern: 0.3,
        uniqueness: 1,
        roughness: 0.2,
        sheen: 0.1,
        clearcoat: 0,
        bump: 0.15,
        border: "none",
      },
      players: {
        sync: true,
      },
      board: {
        texture: "metal",
        pattern: 0.05,
        scale: 0,
        uniqueness: 0.3,
        roughness: 0.3,
        sheen: 0,
        clearcoat: 0.4,
        bump: 0.05,
        frost: 0,
        scaleY: 1,
        scaleZ: 1,
        layout: "seamless",
        angle: 90,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
      frame: {
        texture: "none",
        pattern: 0.5,
        scale: 0.5,
        uniqueness: 0.5,
        roughness: 0.6,
        sheen: 0,
        clearcoat: 0,
        bump: 0.5,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "seamless",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
    },
    colors: {
      primary: "#d1a362",
      secondary: "#313338",
      ui: "#292b2f",
      accent: "#202225",
      panel: "#40444bcc",
      board1: "#65676b",
      board2: "#5b5e63",
      board3: "#54575c",
      player1: "#d6d6d6",
      player1road: "#d6d6d6",
      player1flat: "#cbcbcb",
      player1special: "#c1c1c1",
      player1border: "#363434",
      player2: "#080808",
      player2road: "#2d2d2d",
      player2flat: "#404040",
      player2special: "#333333",
      player2border: "#000000",
      ring1: "#ffffff38",
      ring2: "#ffffff88",
      ring3: "#ffffffcc",
      ring4: "#ffffffff",
      textLight: "#fafafac0",
      textDark: "#212121cd",
      umbra: "#00000033",
    },
  },
  {
    id: "essence",
    boardStyle: "grid2",
    boardChecker: false,
    fromCenter: false,
    rings: 4,
    vars: {
      "piece-border-width": 1,
      "rings-opacity": 0.33,
    },
    // Its 3D materials (utils/materials.js), Craig's of 2026-11-30: wood
    // flats for both players, their capstones Everything's wood (written
    // out with wood's piece look as it was then, so that a later look
    // leaves them as they are), a wood board whose dark squares are plain,
    // and the panel and frame plain; every wood at Contrast 0.3 (Craig,
    // 2026-11-30)
    materials: {
      all: {
        texture: "wood",
        pattern: 0.3,
        scale: 0.5,
        uniqueness: 0.5,
        roughness: 0.6,
        sheen: 0.3,
        clearcoat: 0,
        bump: 0.5,
        frost: 0,
      },
      players: {
        1: {
          flat: {
            texture: "wood",
            pattern: 0.3,
            scale: 0.5,
            uniqueness: 0.5,
            roughness: 0.6,
            sheen: 0.3,
            clearcoat: 0.2,
            bump: 0.5,
            frost: 0,
            scaleY: null,
            scaleZ: null,
            layout: "alternating",
            angle: 0,
            rings: 0,
            ringAngle: 0,
            border: "ring",
          },
        },
        sync: true,
      },
      board: {
        texture: "wood",
        pattern: 0.3,
        scale: 0.75,
        uniqueness: 0.5,
        roughness: 0.5,
        sheen: 0,
        clearcoat: 0,
        bump: 0.5,
        frost: 0,
        scaleY: 0.25,
        scaleZ: 0.5,
        layout: "alternating",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
      board2: {
        texture: "none",
        pattern: 0.5,
        scale: 0.5,
        uniqueness: 0.5,
        roughness: 0.8,
        sheen: 0,
        clearcoat: 0,
        bump: 0.5,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "seamless",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
      panel: {
        texture: "none",
        pattern: 0.5,
        scale: 0.5,
        uniqueness: 0.5,
        roughness: 0.8,
        sheen: 0,
        clearcoat: 0,
        bump: 0.5,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "alternating",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
      frame: {
        texture: "none",
        pattern: 0.5,
        scale: 0.5,
        uniqueness: 0.5,
        roughness: 0.6,
        sheen: 0,
        clearcoat: 0,
        bump: 0.5,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "seamless",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
    },
    colors: {
      primary: "#42a0b3",
      secondary: "#61535f",
      ui: "#dbcfbd",
      accent: "#c4b59f",
      panel: "#7d6a7acc",
      board1: "#947b70",
      board2: "#cac1b0",
      board3: "#7d6a7a",
      player1: "#ffffff",
      player1road: "#ffffff",
      player1flat: "#f2f2f2",
      player1special: "#e6e6e6",
      player1border: "#707070",
      player2: "#2f323d",
      player2road: "#1c1c1c",
      player2flat: "#4e515a",
      player2special: "#4e515a",
      player2border: "#000000",
      ring1: "#5a4256",
      ring2: "#bf917a",
      ring3: "#874837",
      ring4: "#55211a",
      textLight: "#e8e8e8cc",
      textDark: "#0a0a0acc",
      umbra: "#00000033",
    },
  },
  {
    id: "fresh",
    boardStyle: "diamonds1",
    boardChecker: false,
    rings: 0,
    vars: {
      "piece-border-width": 2,
    },
    colors: {
      primary: "#37adc4",
      secondary: "#55929e",
      ui: "#eeeeee",
      accent: "#d1ebf0",
      panel: "#2b7887cc",
      board1: "#99bfc7",
      board2: "#318c9e",
      board3: "#629aa6",
      player1: "#ffffff",
      player1road: "#ffffff",
      player1flat: "#f2f2f2",
      player1special: "#e6e6e6",
      player1border: "#183136",
      player2: "#183136",
      player2road: "#448794",
      player2flat: "#37adc4",
      player2special: "#37adc4",
      player2border: "#183136",
      ring1: "#00000011",
      ring2: "#00000044",
      ring3: "#00000077",
      ring4: "#000000aa",
      textLight: "#fafafacd",
      textDark: "#183136cd",
      umbra: "#00000033",
    },
  },
  {
    id: "ignis",
    boardStyle: "diamonds1",
    boardChecker: true,
    rings: 4,
    vars: {
      "piece-border-width": 2,
      "rings-opacity": 0.4,
    },
    // Its 3D materials (utils/materials.js), Craig's of 2026-12-04 (task 47),
    // written out in full: matte stone everywhere, player 2's pieces at less
    // Contrast; the board and the frame each in one piece. (Its board and
    // panel colours are see-through, for blending: never glass)
    materials: {
      all: {
        texture: "stone",
        pattern: 1,
        scale: 0.25,
        roughness: 1,
        sheen: 0,
        bump: 0,
      },
      players: {
        2: {
          flat: {
            texture: "stone",
            pattern: 0.7,
            scale: 0.25,
            uniqueness: 1,
            roughness: 1,
            sheen: 0,
            clearcoat: 0,
            bump: 0,
            frost: 0,
            scaleY: null,
            scaleZ: null,
            layout: "alternating",
            angle: 0,
            rings: 0,
            ringAngle: 0,
            border: "ring",
          },
          cap: {
            texture: "stone",
            pattern: 0.7,
            scale: 0.25,
            uniqueness: 1,
            roughness: 1,
            sheen: 0,
            clearcoat: 0,
            bump: 0,
            frost: 0,
            scaleY: null,
            scaleZ: null,
            layout: "alternating",
            angle: 0,
            rings: 0,
            ringAngle: 0,
            border: "ring",
          },
        },
        sync: false,
      },
      board: {
        texture: "stone",
        pattern: 1,
        scale: 0.65,
        uniqueness: 0.5,
        roughness: 1,
        sheen: 0,
        clearcoat: 0,
        bump: 0,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "seamless",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
      frame: {
        texture: "stone",
        pattern: 1,
        scale: 0.65,
        uniqueness: 0.5,
        roughness: 1,
        sheen: 0,
        clearcoat: 0,
        bump: 0,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "seamless",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
    },
    colors: {
      primary: "#fedcbc",
      secondary: "#330721",
      ui: "#2c112b",
      accent: "#371d36",
      panel: "#52083345",
      board1: "#b81f34aa",
      board2: "#ab1d30aa",
      board3: "#c72a4088",
      player1: "#f0bc5b",
      player1road: "#f1ae4b",
      player1flat: "#f1ae4b",
      player1special: "#f6bd6f",
      player1border: "#14000cff",
      player2: "#210114",
      player2road: "#520833",
      player2flat: "#830f45",
      player2special: "#680132",
      player2border: "#14000cff",
      ring1: "#52083345",
      ring2: "#ff6c4087",
      ring3: "#fde577cc",
      ring4: "#fde577ff",
      textLight: "#fff7d1cc",
      textDark: "#212121cd",
      umbra: "#00000033",
    },
  },
  {
    id: "luna",
    boardStyle: "grid2",
    boardChecker: false,
    rings: 4,
    vars: {
      "piece-border-width": 1,
      "rings-opacity": 0.28,
    },
    // Its 3D materials (utils/materials.js), Craig's of 2026-12-01: stone
    // pieces without a border for both players (his default stone as it was
    // then), a smooth stone board (Bump 0.2, Contrast 0.5: his of
    // 2026-12-02), each square its own cut, its dark squares plain, and a
    // plain frame in one piece with a little sheen; the panel the board's.
    // Every field that draws it written out, rings and ring angles too, so
    // that a later default leaves it as it is
    materials: {
      all: {
        texture: "stone",
        uniqueness: 1,
        roughness: 0.3,
        sheen: 0.2,
        clearcoat: 0,
        bump: 0.5,
        border: "none",
      },
      players: {
        sync: true,
      },
      board: {
        texture: "stone",
        pattern: 0.5,
        scale: 0.5,
        uniqueness: 0.5,
        roughness: 0.3,
        sheen: 0,
        clearcoat: 0,
        bump: 0.2,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "each",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
      board2: {
        texture: "none",
        pattern: 0.5,
        scale: 0.5,
        uniqueness: 0.5,
        roughness: 0.5,
        sheen: 0,
        clearcoat: 0,
        bump: 0.5,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "each",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
      frame: {
        texture: "none",
        pattern: 0.5,
        scale: 0.5,
        uniqueness: 0.5,
        roughness: 0.5,
        sheen: 0.4,
        clearcoat: 0,
        bump: 0.5,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "seamless",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
    },
    colors: {
      primary: "#dbbd60",
      secondary: "#24292f",
      ui: "#353535",
      accent: "#2b2a2c",
      panel: "#8a95908a",
      board1: "#888888",
      board2: "#666666",
      board3: "#857f79",
      player1: "#ffffff",
      player1road: "#ffffff",
      player1flat: "#e6e4ca",
      player1special: "#e6e4ca",
      player1border: "#302923",
      player2: "#3c464b",
      player2road: "#39474d",
      player2flat: "#39474d",
      player2special: "#39474d",
      player2border: "#0f161f",
      ring1: "#000000ff",
      ring2: "#000000cc",
      ring3: "#302923cc",
      ring4: "#7a6c5dff",
      textLight: "#fafafa99",
      textDark: "#212121cd",
      umbra: "#00000066",
    },
  },
  {
    id: "paper",
    boardStyle: "grid1",
    boardChecker: false,
    vars: { "piece-border-width": 2 },
    colors: {
      primary: "#68c0e3",
      secondary: "#ffffff",
      ui: "#eeeeee",
      accent: "#cacaca",
      panel: "#8a8a8acc",
      board1: "#c8c8c8",
      board2: "#b8b8b8",
      board3: "#b8b8b8",
      player1: "#eeeeee",
      player1road: "#ffffff",
      player1flat: "#e8e8e8",
      player1special: "#ffffff",
      player1border: "#333333",
      player2: "#444444",
      player2road: "#606060",
      player2flat: "#606060",
      player2special: "#707070",
      player2border: "#000000",
      textLight: "#fafafacd",
      textDark: "#212121cd",
      umbra: "#00000022",
    },
  },
  {
    id: "retro",
    boardStyle: "grid1",
    boardChecker: false,
    vars: { "piece-border-width": 2 },
    colors: {
      primary: "#a87419",
      secondary: "#4d4d4d",
      ui: "#212121",
      accent: "#2c2c2c",
      panel: "#686868cc",
      board1: "#858585cc",
      board2: "#686868",
      board3: "#686868",
      player1: "#d1d1d1",
      player1road: "#d1d1d1",
      player1flat: "#c7c7c7",
      player1special: "#bcbcbc",
      player1border: "#424242",
      player2: "#212121",
      player2road: "#424242",
      player2flat: "#424242",
      player2special: "#373737",
      player2border: "#c7c7c7",
      textLight: "#fafafacd",
      textDark: "#212121cd",
      umbra: "#00000033",
    },
  },
  {
    id: "stealth",
    boardStyle: "blank",
    boardChecker: true,
    rings: 0,
    vars: {
      "piece-border-width": 1,
      "rings-opacity": 0.25,
    },
    // Its 3D materials (utils/materials.js), Craig's of 2026-11-30: plain,
    // matte pieces with a thin clearcoat, and a polished metal board in one
    // piece (its Contrast 0: no streaks), its light squares a little
    // rougher; the panel the board's metal, the frame Everything's
    materials: {
      all: {
        texture: "none",
        roughness: 1,
        sheen: 0,
        clearcoat: 0.1,
        border: "ring",
      },
      players: {
        sync: true,
      },
      board: {
        texture: "metal",
        pattern: 0,
        scale: 0,
        uniqueness: 0.3,
        roughness: 0.35,
        sheen: 0,
        clearcoat: 0,
        bump: 0,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "seamless",
        angle: 90,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
      board1: {
        texture: "metal",
        pattern: 0,
        scale: 0,
        uniqueness: 0.3,
        roughness: 0.45,
        sheen: 0,
        clearcoat: 0,
        bump: 0,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "seamless",
        angle: 90,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
    },
    colors: {
      primary: "#800000",
      secondary: "#111111",
      ui: "#111111",
      accent: "#0d0d0d",
      panel: "#454545cc",
      board1: "#585858",
      board2: "#515151",
      board3: "#303030",
      player1: "#ababab",
      player1road: "#ababab",
      player1flat: "#b3b3b3",
      player1special: "#a2a2a2",
      player1border: "#262626",
      player2: "#000000",
      player2road: "#262626",
      player2flat: "#363636",
      player2special: "#1a1a1a",
      player2border: "#000000",
      ring1: "#ffffff44",
      ring2: "#ffffff88",
      ring3: "#ffffffcc",
      ring4: "#ffffffff",
      textLight: "#fafafa99",
      textDark: "#212121cd",
      umbra: "#00000066",
    },
  },
  {
    id: "terra",
    boardStyle: "grid3",
    boardChecker: true,
    rings: 0,
    vars: {
      "piece-border-width": 1,
      "rings-opacity": 0.2,
    },
    // Its 3D materials (utils/materials.js), Craig's of 2026-12-04 (task 47),
    // written out in full: stone everywhere, the board and the frame each in
    // one piece, the frame polished with a deep relief
    materials: {
      all: {
        texture: "stone",
        scale: 0.65,
        bump: 0.1,
      },
      players: {
        sync: true,
      },
      board: {
        texture: "stone",
        pattern: 0.4,
        scale: 0.4,
        uniqueness: 0.5,
        roughness: 0.8,
        sheen: 0,
        clearcoat: 0,
        bump: 0.1,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "seamless",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
      frame: {
        texture: "stone",
        pattern: 0.3,
        scale: 0.5,
        uniqueness: 0.5,
        roughness: 0,
        sheen: 0,
        clearcoat: 0,
        bump: 0.8,
        frost: 0,
        scaleY: 0.5,
        scaleZ: 1,
        layout: "seamless",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
    },
    colors: {
      primary: "#edcc55",
      secondary: "#50628c",
      ui: "#5a6975",
      accent: "#4d5963",
      panel: "#6a7a9dcc",
      board1: "#95ad66",
      board2: "#88a356",
      board3: "#877863",
      player1: "#ddf0dd",
      player1road: "#ddf0dd",
      player1flat: "#d2e4d2",
      player1special: "#e1f2e1",
      player1border: "#545e54",
      player2: "#364136",
      player2road: "#545e54",
      player2flat: "#545e54",
      player2special: "#363d36",
      player2border: "#101210",
      ring1: "#00000099",
      ring2: "#00000033",
      ring3: "#ffffffaa",
      ring4: "#ffffffff",
      textLight: "#fafafacd",
      textDark: "#212121cd",
      umbra: "#00000033",
    },
  },
  {
    id: "zen",
    boardStyle: "grid3",
    boardChecker: false,
    fromCenter: false,
    rings: 0,
    vars: { "piece-border-width": 1, "rings-opacity": 0.25 },
    // Its 3D materials (utils/materials.js), Craig's of 2026-11-30: stone
    // pieces without a border for both players, a wood board in one piece
    // with its grain up the files, a wood panel, and a smooth stone frame in
    // one piece (2026-11-30, in place of the metal one); the pieces' stone
    // at Contrast 0.2, Bump 0.2 and Roughness 0.15, and the frame's at
    // Contrast 0.25 (Craig, 2026-12-11: task 70)
    materials: {
      all: {
        texture: "stone",
        pattern: 0.2,
        uniqueness: 1,
        roughness: 0.15,
        sheen: 0.2,
        clearcoat: 0,
        bump: 0.2,
        border: "none",
      },
      players: {
        sync: true,
      },
      board: {
        texture: "wood",
        pattern: 0.1,
        scale: 0.1,
        uniqueness: 0.5,
        roughness: 0.75,
        sheen: 0,
        clearcoat: 0,
        bump: 0.15,
        frost: 0,
        scaleY: 1,
        scaleZ: 1,
        layout: "seamless",
        angle: 90,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
      panel: {
        texture: "wood",
        pattern: 0.1,
        scale: 0,
        uniqueness: 0.5,
        roughness: 0.75,
        sheen: 0,
        clearcoat: 0,
        bump: 0.15,
        frost: 0,
        scaleY: 1,
        scaleZ: 1,
        layout: "alternating",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
      frame: {
        texture: "stone",
        pattern: 0.25,
        scale: 0.75,
        uniqueness: 1,
        roughness: 0.65,
        sheen: 0.2,
        clearcoat: 0,
        bump: 0,
        frost: 0,
        scaleY: null,
        scaleZ: null,
        layout: "seamless",
        angle: 0,
        rings: 0,
        ringAngle: 0,
        border: "ring",
      },
    },
    colors: {
      primary: "#6ca130",
      secondary: "#dddddd",
      ui: "#eeeeee",
      accent: "#cacaca",
      panel: "#bcbcbccc",
      board1: "#decb9e",
      board2: "#d1bc8a",
      board3: "#d1bc8a",
      player1: "#ffffff",
      player1road: "#ffffff",
      player1flat: "#f2f2f2",
      player1special: "#ffffff",
      player1border: "#c7c7c7",
      player2: "#444444",
      player2road: "#606060",
      player2flat: "#606060",
      player2special: "#454444",
      player2border: "#171717",
      textLight: "#fafafacd",
      textDark: "#212121cd",
      umbra: "#00000055",
    },
  },
].map((theme) => computeMissing({ ...theme, isBuiltIn: true }));
