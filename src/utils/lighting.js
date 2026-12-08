// The 3D board's lighting presets (the Lighting setting, and a theme's
// `lighting`). Plain: no three.js, so that the settings and the themes can
// name them without loading the scene.
//
// A preset is a bundle of the scene's own tuning values (scene3d/scene.js
// TUNING_DEFAULTS, which is Indoor): what it leaves out stays Indoor's. The
// scene eases from one to another (scene.js setLighting), and the
// developer's tuning panel (`?tune3d`) edits lie over whichever is chosen.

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

export const LIGHTING = Object.freeze({
  // Daylight: one sun for the key lamp, far off to the front left (where
  // the room's brightest reflection and the relief light already come from,
  // so the pieces are lit from the side they were), KEY_ELEVATION 55 degrees
  // up, so that a shadow is 0.7 of its piece's height long, toward the back
  // right; no fill lamps (one sun, one shadow), a crisp shadow edge, and a
  // strong sky (the hemisphere) that leaves a shadow about half as bright
  // as the sunlit board beside it. The sun is a little warm and the sky as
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
    ambient: 1.3,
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
  // the table darker still (scene3d/lights.js FALLOFF): the look of Craig's Playtak
  // board renders
  spot: Object.freeze({
    falloff: 1,
  }),
});
