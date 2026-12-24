// three.js: a material's look in the shaders. A Look (utils/materials.js
// slotLook's) reaches a shader as two vec4 uniforms per slot, set without
// recompiling; the shader picks its slot (MAT_SLOT, which the material
// defines) and applies the texture to the colour, the roughness and
// metalness to three.js's, and sheen and clearcoat to its layers. Stone, wood
// and brushed metal are drawn in the theme's colours (TEXTURE_HEAD).
import {
  DEFAULTS,
  DEFAULT_CAVITY,
  RELIEF_TEXTURES,
  textureMetalness,
} from "../utils/materials";
import { CAP_DIAMETER } from "./dimensions";

export const TEXTURE_INDEX = { none: 0, stone: 1, wood: 2, metal: 3, glass: 4 };

// Glass's gloss, and how much rougher its frost makes it
export const GLASS_ROUGHNESS = 0.06;
export const GLASS_FROST_ROUGHNESS = 0.45;
export const glassRoughness = (frost) =>
  GLASS_ROUGHNESS + GLASS_FROST_ROUGHNESS * frost;
// How frost whitens see-through glass's colour and raises its alpha
// (looks.js lowFrost, and the shaders that draw it in its place)
export const GLASS_FROST_WHITE = 0.2;
export const GLASS_FROST_COVER = 0.5;

// The roughness of the sheen's and the clearcoat's layers. The sheen's is
// a uniform (uSheenRoughness), which the tuning panel sets (task 21's
// prototype: a lower one keeps the sheen to the rims, where a broad lobe
// lifts whole faces), at this by default: Craig's 0.15 (task 36; it was
// 0.6, the literal the uniform replaced, then 0.2). Once Craig settles on
// a value, that value goes back in as a literal.
export const SHEEN_ROUGHNESS = 0.15;
// How strong the sheen is at a material's Sheen 1: half of three.js's
// sheen colour of 1, which Craig found twice too strong (task 36). The
// built-in themes' and texture looks' sheens were doubled with it, so that
// they look as they did.
export const SHEEN_MAX = 0.5;
export const CLEARCOAT_ROUGHNESS = 0.15;

// The relief light (task 21's prototype, tuned in the tuning panel only): a
// fixed raking light that lights only the difference the bump makes, so
// that a face lit from straight above, where the lamps' light changes as
// the cosine of the bump's small tilt, shows its relief too. It adds
// RELIEF_LIGHT × (n·R − n₀·R) × the surface's colour to the diffuse light,
// n the bumped normal and n₀ the surface's own, R the light's direction:
// nothing where there is no bump, and about nothing on average over a
// patch, so a face's average colour stays. R lies RELIEF_ELEVATION degrees
// over the board, RELIEF_AZIMUTH degrees round from the front (the default
// view's side, +z) toward the left (−x): the left front, where the room's
// brightest reflection comes from. On (1) by default (task 35, Craig's of
// 2026-12-02); a uniform, the same program at any strength.
export const RELIEF_LIGHT = 1;
export const RELIEF_ELEVATION = 20;
export const RELIEF_AZIMUTH = 45;
// The sky light (a prototype, the tuning panel's only, task 21): a soft,
// broad light overhead that a surface reflects, so that a metal, which has
// no diffuse light, reads its colour from straight above as a diffuse face
// looking up does (the lights are set for those: lights.js lightNormal).
// Added to the reflection, as the room's environment is, in the shader
// (not the environment's map): its radiance SKY_LIGHT, in the level a
// diffuse face looking up reads at, times max(r·up, 0)^SKY_FOCUS, r the
// reflected view, times three.js's EnvironmentBRDF for the surface (so a
// rougher surface reflects it as it does the room); and for a clearcoat,
// on the clearcoat's own normal and F0. A uniform: no map to make again,
// no recompile. Off (0) by default.
export const SKY_LIGHT = 0;
export const SKY_FOCUS = 2;

// The cavity (a prototype, the tuning panel's, task 21; and the material's
// Cavity added to it, wood's since task 40, stone's and metal's since task
// 70): the colour darkened in the relief's low places and lifted on its
// high ones by the height itself, plus the colour before its pattern times
// CAVITY × Bump × (h − its mean), h the height surfaceAt gives (about −1
// to 1), so that a face's average colour stays (TEXTURE_FRAGMENT). Off (0)
// by default.
export const CAVITY = 0;
// Each relief's height's mean, as measured (task 70, fix 1), beside the
// part of it known in closed form (stone's veins' crests, −0.3 of
// PROC_VEINS). Measured as the cavity's lift of a classic board seen from
// straight above, at Bump 0.5 and Cavity 0.5, over 30 noise offsets
// (Uniqueness 0.1 to 1, Scale 0.3, 0.5 and 0.7) at Medium: its mean over
// those, divided by Cavity × Bump. Only stone's is firm: 0.032 above 0,
// where one face differs from the next by 0.012. Wood's (0.017 below) and
// metal's (0.028 above) lie well inside their faces' own spread (0.04 and
// 0.06), estimates that move a face by under a level either way; metal's
// was taken again with its first value (0.037) in place, which overshot,
// a metal's colour being its reflection's, not quite in step with the
// centre. No constant takes that spread away. Without it Cavity lifted a
// stone face by its bias times Cavity × Bump: at Cavity 0.5, a stone board
// 2 levels lighter.
export const CAVITY_MEAN = { stone: 0.032, wood: -0.017, metal: 0.028 };
// The relief light's direction in the room, toward the light, from its
// elevation and azimuth in degrees
export const reliefDirection = (elevation, azimuth) => {
  const e = (elevation * Math.PI) / 180;
  const a = (azimuth * Math.PI) / 180;
  return [-Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)];
};

const unit = (value, otherwise) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : otherwise;

// How much finer a material's pattern is drawn for its Scale (0..1), evenly
// by ratio along the slider: stone's and metal's their recipe's size at
// 0.5, four times larger at 1, a quarter at 0; wood's from WOOD_SCALE_FINEST
// times finer at 0 to WOOD_SCALE_COARSEST at 1 (a sixteenth of its recipe's
// size to a half: its grain fine to medium, where Scale 0.25 to 1 drew it
// from a half to four times, broad bands on a piece)
export const PATTERN_SCALE_RANGE = 4;
export const WOOD_SCALE_FINEST = 16;
export const WOOD_SCALE_COARSEST = 2;
export const patternScale = (scale, texture) => {
  const s = unit(scale, 0.5);
  return texture === "wood"
    ? WOOD_SCALE_FINEST * (WOOD_SCALE_COARSEST / WOOD_SCALE_FINEST) ** s
    : PATTERN_SCALE_RANGE ** (1 - 2 * s);
};

// Wood's Contrast v (the material's `pattern`, its one slider for both
// since task 20) sets its colour variation (texVary) at WOOD_CONTRAST_MAX
// times v, past 1 at the slider's top so that 1 is bold, and its light and
// dark at WOOD_SHADE times that: Craig's ratio, the grain led by its colour
// variation with a little light and dark (task 21). Both are uniforms
// (uWood), which the tuning panel sets (woodShade, woodContrastMax), so that
// Craig can tune them; these are what the scene draws with when nothing is
// stored. WOOD_CONTRAST_MAX stays under 1 / WOOD_VARY_C, where a band's
// chroma would turn through grey to the opposite hue. It sets how bold
// Contrast 1 is: past the room texVary's light may take, the rest sharpens
// the grain (WOOD_SHARPEN). At 2.5, Contrast 1 is clearly bolder than wood
// was before task 20 on a light, a dark and a saturated colour, and its
// default (0.6, utils/materials.js) draws nearest that old look.
export const WOOD_SHADE = 0.1;
export const WOOD_CONTRAST_MAX = 2.5;
// What the shader makes of wood's Contrast v: { variation, shade }, its
// colour variation and its light and dark (each as the shader's other
// textures' Contrast is: 1 the old slider's top)
export const woodAmounts = (
  v,
  { shade = WOOD_SHADE, max = WOOD_CONTRAST_MAX } = {}
) => ({ variation: max * v, shade: shade * max * v });

// A Look as four vec4s: a = [texture index, its light and dark (Contrast;
// wood's Contrast, which the shader takes to its light and dark by uWood:
// woodAmounts), uniqueness, bump], b = [roughness, metalness,
// sheen, clearcoat] (metalness the texture's: textureMetalness), c = [how
// much finer its pattern is along the board's columns (patternScale of
// Scale: its X), wood's colour variation (its Contrast, which the shader
// takes to its colour variation by uWood; 0 for any other texture), along
// the board's rows (of Scale Y), up the stack's height (of Scale Z)], Y
// and Z Scale's where it has none of its own: TEXTURE_FRAGMENT lays them on
// the part's x, z and y; d = [its Cavity, a relief texture's
// (utils/materials.js RELIEF_TEXTURES; its DEFAULT_CAVITY where it has
// none), 0 for any other texture, 0, 0, 0]. Glass is its gloss and frost
// alone; with `lowGlass`, a glass piece drawn as today's see-through piece,
// in the default piece material. Glass has no Cavity. (A surface, the
// board, panel or frame, is never glass: looks.js surfaceLooks.)
export function packMaterial(look, { lowGlass = false } = {}) {
  look = look || {};
  if (look.texture === "glass") {
    return lowGlass
      ? {
          a: [0, 0, 0, 0],
          b: [DEFAULTS.piece.roughness, 0, 0, 0],
          c: [1, 0, 1, 1],
          d: [0, 0, 0, 0],
        }
      : {
          a: [TEXTURE_INDEX.glass, 0, 0, 0],
          b: [glassRoughness(unit(look.frost, 0)), 0, 0, 0],
          c: [1, 0, 1, 1],
          d: [0, 0, 0, 0],
        };
  }
  const piece = DEFAULTS.piece;
  const field = (name) => unit(look[name], piece[name]);
  const wood = look.texture === "wood";
  const relief = RELIEF_TEXTURES.includes(look.texture);
  const contrast = field("pattern");
  return {
    a: [
      TEXTURE_INDEX[look.texture] || 0,
      contrast,
      field("uniqueness"),
      field("bump"),
    ],
    b: [
      field("roughness"),
      textureMetalness(look.texture),
      field("sheen"),
      field("clearcoat"),
    ],
    c: [
      patternScale(field("scale"), look.texture),
      wood ? contrast : 0,
      patternScale(unit(look.scaleY, field("scale")), look.texture),
      patternScale(unit(look.scaleZ, field("scale")), look.texture),
    ],
    d: [relief ? unit(look.cavity, DEFAULT_CAVITY[look.texture]) : 0, 0, 0, 0],
  };
}

// `source` with three.js's `chunk` (an #include line) followed by `text`:
// throws if three.js no longer has the chunk, which would leave the
// material's look out unseen
export function afterChunk(source, chunk, text) {
  const include = `#include <${chunk}>`;
  if (!source.includes(include)) {
    throw new Error(`scene3d: the shader has no ${include} to add to`);
  }
  return source.replace(include, `${include}\n${text}`);
}

// As afterChunk, but in the chunk's place
export function replaceChunk(source, chunk, text) {
  const include = `#include <${chunk}>`;
  if (!source.includes(include)) {
    throw new Error(`scene3d: the shader has no ${include} to replace`);
  }
  return source.replace(include, text);
}

// How many octaves of noise the textures add up: the PROC_OCTAVES define
// (materials.js), Medium's; each Quality tier sets its own
// (utils/quality.js QUALITY's octaves, tiers.js)
export const OCTAVES = 3;
// Whether a texture's bump is shaded from its height taken again in each
// pixel (TEX_FINE_BUMP), Medium's; each Quality tier sets its own
// (utils/quality.js QUALITY's fineBump)
export const FINE_BUMP = true;

// Each texture's recipe: its colour's contrast at pattern 0.5 (at pattern p
// the colour is multiplied by 1 + 2·p·contrast·d), its roughness's
// variation (likewise), its height at bump 1, in squares, how many of its
// features a square holds, and its fBm's gain. Wood is Craig's Blender
// recipe: fBm stretched `stretch` to 1 along the grain (by group), its coordinates
// warped by a second fBm `distortion` times over, through a colour ramp of
// five stops, odd about the noise's middle so that its mean is zero. It is
// a solid, one function of the point, cut from a log: the fBm's coordinates
// are how far along the grain, how far out from the pith and how far round
// it, the last stretched as the first, so that a face along the grain shows
// the recipe's long grain and a face across it the growth rings, arcs about
// the pith, the same bands meeting at their edges. Stone
// and metal follow the spike's (prototype/photoreal-3d procSurface):
// stone's clouds, veins and speckle, metal's slow blotches and fine streaks.
// Stone's veins lie on one side of the colour; `veins` is their mean, which
// is taken off them, by the number of octaves (it changes with them, and a
// mean left in would move stone's colour off the theme's). Measured: the
// veins' mean at 400,000 random points of the noise ported to JavaScript,
// at 2, 3 and 4 octaves (stone's own noise, texStoneNoise: re-measured with
// it in task-10 fix 3, from 0.309, 0.343 and 0.36).
// Each `bump` is set so that bump 1 tilts the surface by about 6° rms at
// the default view, about 67 pixels a square (TILT, a 1280 × 720 window).
// Measured on the heights ported to JavaScript and Python (finite
// differences, the fwidth fade included): stone 1.06° at its first height
// (0.003), metal's blotches with a quarter of its streaks 0.85° at 0.002,
// so 0.017 and 0.014; wood, the solid cut from its log, at 0.011, 4.5° on a
// flat's top (long grain) and 5.8° on its end faces, whose rings lie
// closer. Close up, with nothing faded, they come to about 15° (metal)
// and 12° (wood's long grain), stone's below; wood's end grain, its relief no
// finer than at the default view (RECIPES.wood.endPixels), to 10° (23° with
// every ring's relief). Stone's relief since task-10 fix 3 (its own noise,
// its veins' crests rounded, its speckle's relief faded at twice the span:
// texStoneNoise, TEX_VEIN_ROUND, TEX_RELIEF_FADE), by one forward
// difference a pixel on a plane, as ported to JavaScript: 4.9° at the
// default view at 0.02, as the old relief at 0.017 by the same measure
// (the crests' spikes gone took off a sixth). Close up, since task 48 its
// speckle's relief weighs 0.125 (TEX_SPECK_RELIEF; it was 0.4, when
// close up came to 16° with nothing faded), and on screen it measures
// half what it did (a flat's end face at zoom 3: 7.6 against 15.2, the
// materials spec's end-grain test); the default view, where the
// speckle's relief is faded out, is as it was. Wood's figures were
// measured at its pattern's recipe size (patternScale 1, the old Scale
// 0.5); since task 9 fix 10 its Scale draws it 2 to 16 times finer, its
// relief as much shallower (the same slope, TEXTURE_FRAGMENT), and at the
// default Scale (5.66 times finer) the default view holds only part of its
// base octave: its tilt there is well under these, close up the same.
export const RECIPES = {
  stone: {
    contrast: 0.25,
    rough: 0.2,
    bump: 0.02,
    scale: 4,
    gain: 0.5,
    veins: { 2: 0.286, 3: 0.32, 4: 0.337 },
  },
  wood: {
    contrast: 0.35,
    rough: 0.15,
    bump: 0.011,
    scale: 5,
    gain: 0.75,
    // By group (GROUP_SCALE's): a piece's grain is Craig's 18 to 1; on the
    // board, panel and frame, where a square holds two of the noise's
    // features, 18 ran one of them over nine squares, unbroken streaks like
    // brushed vinyl, and 7 breaks them up as a plank's grain is
    stretch: { piece: 18, board: 7, panel: 7, frame: 7 },
    distortion: 2,
    ramp: [-1, -0.45, 0, 0.45, 1],
    // The log the wood is cut from: its pith, the axis its rings go round,
    // runs along the grain `pith` from the part's middle (but a capstone's,
    // below), in squares times GROUP_SCALE: outside the part, so that no
    // ring closes on it. Across the grain it lies `pithTurn` round from
    // straight below, and the rings, which cross a face along the grain at
    // that slant, lie `rings` times as close as the recipe's stripes, so
    // that they cross such a face as far apart as the stripes did.
    pith: 0.4,
    pithTurn: Math.PI / 4,
    rings: Math.SQRT2,
    // A capstone is turned from its log's middle: its pith is its axis, its
    // rings centred on its top, `capRings` times as close as other parts'
    // (no face of it crosses them at a slant). It was 3, so many showing as
    // end grain, not a target, when wood's Scale drew its grain at its
    // recipe's size; since task 9 fix 10 its default draws it 5.66 times
    // finer, and rings 3 times as close again were finer than the default
    // camera holds, the top drawn plain: 0.75 keeps a few of them showing
    // there (task 9 fix 11). Uniqueness spaces them up to `capSpacing`
    // closer or further apart (and moves their phase and warp, as every
    // part's); their warp varies `capWarp` times as slowly across the grain
    // as the fBm's, a few waves round the rim, and fades in toward the
    // middle with the square of the radius, so that the rings stay centred.
    capRings: 0.75,
    capSpacing: 0.4,
    capWarp: 0.4,
    // On a face across the grain the rings' relief keeps no finer detail
    // than this many pixels a square show (the default view's), however
    // close it is seen: their slope there is then the long grain's (see
    // the bump's measures above), where its finest rings were twice as
    // steep. The colour keeps every ring.
    endPixels: 67,
  },
  metal: { contrast: 0.12, rough: 0.35, bump: 0.014, scale: 3, gain: 0.5 },
};

// The mean of stone's veins at `octaves` octaves (RECIPES.stone.veins): the
// PROC_VEINS define (materials.js)
export const veinsMean = (octaves) =>
  RECIPES.stone.veins[octaves] === undefined
    ? RECIPES.stone.veins[OCTAVES]
    : RECIPES.stone.veins[octaves];

// The widest plank of a rail (the frame's, the panel's), in squares: a
// wider rail is cut as planks no wider, each its own, so that its wood is
// cut as a square's (its pith under its middle, RECIPES.wood.pith below)
// and its stripes are as wide as the squares'
export const RAIL_PLANK = 1;

// Brushed metal's streaks (surfaceAt): a point's coordinates times
// METAL_ALONG along them and METAL_ACROSS across, so that they run long
// and fine. A face is brushed in its own plane: a flat's faces up and down
// along z, the axis it stands about (scene.js pieceMatrix), so that a
// standing piece's broad faces run level; a board part's along x (its
// length, as a rail is laid); every side level round its part; a capstone
// round its axis as on a lathe. A rounded edge is brushed as the sides are,
// along it whichever way it runs, but for its last few degrees toward the
// face: where a surface faces up or down by between METAL_SIDE and
// METAL_FACE (the y of its normal) the two are blended, which along an edge
// across the face's streaks crosses them in that thin strip only.
export const METAL_ALONG = 0.6;
export const METAL_ACROSS = 14;
export const METAL_SIDE = 0.9;
export const METAL_FACE = 0.99;

// Wood's colour variation (TEXTURE_FRAGMENT's texVary; its Contrast's): at
// 1, its grain
// scales the colour's light by up to WOOD_VARY_L either way (late wood
// darker, early lighter), and its bands (WOOD_BANDS times as slow across
// the grain as it) by WOOD_BAND_L; in Oklab, late wood is WOOD_VARY_C more
// saturated and turned up to WOOD_VARY_HUE radians toward WOOD_WARM (wood's
// orange-brown, about 55°), early wood the other way, each band by up to
// WOOD_BAND_HUE: a few degrees, and only for hues near enough to it to stay
// in their family (none for a green, a blue or a purple). Each is a shift
// about the colour, both ways, whose mean is the colour, sized for the
// material so that no channel leaves 0..1 (texVary).
export const WOOD_BANDS = 0.3;
export const WOOD_VARY_L = 0.25;
export const WOOD_BAND_L = 0.15;
export const WOOD_VARY_C = 0.3;
export const WOOD_VARY_HUE = 0.08;
export const WOOD_BAND_HUE = 0.06;
export const WOOD_WARM = 0.96;
// How much of the room a colour leaves below white and above black (beside
// the light and dark) wood's colour variation may take in light (texVary):
// the rest is left to its hue and chroma. A half until task 21, where the
// colour variation went past 1 to make Contrast 1 bold, and the half held it
// back: at Contrast 0.5 and 1 a dark wood read alike.
export const WOOD_LIGHT_SHARE = 0.8;
// What wood's colour variation does past that room (task 21, fix 1): where
// its colour variation g times passes the room its light may take
// (texVary's reach, at most WOOD_LIGHT_SHARE of it), its grain d is
// sharpened, to tanh(s·d) / tanh(s), s = WOOD_SHARPEN · p / (p +
// WOOD_SHARPEN_KNEE), p = g − 1: an odd curve, so that its mean is kept
// (as far as the grain is even about its mean), and within ±1, as d is, so
// that texVary's guards (sized for d at ±1) still hold; it moves more of
// the grain toward the light and dark ends the room allows. Below the room
// (g ≤ 1) d is as it was. s grows quickly past the room (a dark or a
// saturated colour, with much room, passes it only near the slider's top)
// and levels at WOOD_SHARPEN (a light colour, with little room, passes it
// early): there, sharper, a light warm colour's mean moved past the colour
// match's tolerance. So Contrast keeps rising to 1 on every colour, and
// woodContrastMax sets how bold 1 is. Without it Contrast stopped where
// the room ran out.
export const WOOD_SHARPEN = 2;
export const WOOD_SHARPEN_KNEE = 0.4;

// How much finer a group's pattern is than its recipe's scale: a board,
// panel or frame part is far larger than a piece
export const GROUP_SCALE = { piece: 1, board: 0.4, panel: 0.4, frame: 0.4 };

// How far either side of its middle the fBm's values mostly lie, at OCTAVES
// octaves: what is taken as its whole range, from -1 to 1, before a ramp or
// a mix
const NOISE_SPAN = 0.2;

// The fBm's spread (its standard deviation, as a share of one octave's) at
// `octaves` octaves of gain `gain`: each octave's weight over their sum,
// added in quadrature
const fbmSpread = (octaves, gain) => {
  let sum = 0;
  let squares = 0;
  for (let i = 0; i < octaves; i++) {
    sum += gain ** i;
    squares += gain ** (2 * i);
  }
  return Math.sqrt(squares) / sum;
};
// NOISE_SPAN for a texture's fBm (its recipe's gain) at `octaves` octaves:
// as much wider or narrower as the fBm's spread is, so that a tier of more
// or fewer octaves (tiers.js) draws the same contrast, with the same share
// of the noise clamped at its ends: the PROC_SPAN_* defines (materials.js)
export const noiseSpan = (octaves, kind) =>
  octaves === OCTAVES
    ? NOISE_SPAN
    : (NOISE_SPAN * fbmSpread(octaves, RECIPES[kind].gain)) /
      fbmSpread(OCTAVES, RECIPES[kind].gain);

const glslFloat = (value) => {
  const text = String(value);
  return /[.e]/.test(text) ? text : `${text}.0`;
};
// (brushed metal's coordinates, along and across its streaks; and round a
// side, along it both ways level and across it up)
const METAL_STRETCH = `vec3(${glslFloat(METAL_ALONG)}, ${glslFloat(
  METAL_ACROSS
)}, ${glslFloat(METAL_ACROSS)})`;
const METAL_ROUND = `vec3(${glslFloat(METAL_ALONG)}, ${glslFloat(
  METAL_ACROSS
)}, ${glslFloat(METAL_ALONG)})`;
// A recipe's field for each texture index, as a GLSL const array: none
// first, glass last, both 0
const byKind = (field) =>
  `float[5](0.0, ${["stone", "wood", "metal"]
    .map((name) => glslFloat(RECIPES[name][field]))
    .join(", ")}, 0.0)`;

// Stone's turn (texStoneNoise): a rotation of 0.83 rad about (1, 2, 3), so
// that no lattice of its noise lines up with a part's axes, as GLSL's mat3
// takes it (column by column)
const STONE_TURN = (() => {
  const axis = [1, 2, 3].map((v) => v / Math.sqrt(14));
  const t = 0.83;
  const c = Math.cos(t);
  const s = Math.sin(t);
  const [x, y, z] = axis;
  const rows = [
    [c + x * x * (1 - c), x * y * (1 - c) - z * s, x * z * (1 - c) + y * s],
    [y * x * (1 - c) + z * s, c + y * y * (1 - c), y * z * (1 - c) - x * s],
    [z * x * (1 - c) - y * s, z * y * (1 - c) + x * s, c + z * z * (1 - c)],
  ];
  return [0, 1, 2]
    .flatMap((col) => rows.map((row) => row[col].toFixed(6)))
    .join(", ");
})();

// The uniforms, three slots of each, and the textures. surfaceAt gives, at
// a point p (object space, in squares, times GROUP_SCALE), for a material's
// a (uMatA: texture index, pattern, uniqueness, bump), its pattern's
// scale (uMatC's x: how much finer, patternScale) and the part's seed
// (layout.pieceSeed), its colour's zero-mean change d, in [-1, 1], its
// height h (for the bump, unscaled) and its roughness's change r (pattern
// applied). Textures "none" and "glass" give d = h = r = 0. Fine detail fades
// out, by fwidth, before it is finer than a pixel, where it would shimmer.
// (Not `texture`, which is GLSL's own function's name.)
export const TEXTURE_HEAD = /* glsl */ `
  uniform vec4 uMatA[3];
  uniform vec4 uMatB[3];
  uniform vec4 uMatC[3];
  // (a relief's Cavity, and room for more)
  uniform vec4 uMatD[3];
  uniform float uMatFade;
  // The relief light: its direction in the room, and its strength (w)
  uniform vec4 uReliefLight;
  // The cavity's strength (CAVITY)
  uniform float uCavity;
  // Wood's light and dark as a share of its colour variation, and its
  // colour variation at Contrast 1 (WOOD_SHADE, WOOD_CONTRAST_MAX)
  uniform vec2 uWood;
  // The sheen layer's roughness (SHEEN_ROUGHNESS)
  uniform float uSheenRoughness;
  // The sky light's radiance and how tight its lobe is (SKY_LIGHT,
  // SKY_FOCUS)
  uniform vec2 uSky;
  // How plain every material is drawn, from 0 (as it is) to 1 (matte paint)
  uniform float uMatPlain;
  varying float vMatSeed;
  const float TEX_SCALE[5] = ${byKind("scale")};
  const float TEX_CONTRAST[5] = ${byKind("contrast")};
  const float TEX_ROUGH[5] = ${byKind("rough")};
  const float TEX_BUMP[5] = ${byKind("bump")};
  const float TEX_CAVITY_MEAN[5] = float[5](0.0, ${["stone", "wood", "metal"]
    .map((name) => glslFloat(CAVITY_MEAN[name]))
    .join(", ")}, 0.0);
  const float WOOD_RAMP[5] = float[5](${RECIPES.wood.ramp
    .map(glslFloat)
    .join(", ")});
  struct Surface {
    float d;
    float h;
    float r;
    float v;
    // (what its relief's depth is divided by: wood's, TEXTURE_FRAGMENT)
    float relief;
    // (stone's: where across its veins, 2v − 1, 0 on a vein's crest; its
    // veins' relief is added to h after (texVeinRelief), once the pixel's
    // span of it is known)
    float vein;
  };
  float texHash11(float p) {
    p = fract(p * 0.1031);
    p *= p + 33.33;
    p *= p + p;
    return fract(p);
  }
  float texHash13(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }
  // Value noise, in [0, 1], its mean 0.5
  float texNoise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(
        mix(texHash13(i), texHash13(i + vec3(1, 0, 0)), f.x),
        mix(texHash13(i + vec3(0, 1, 0)), texHash13(i + vec3(1, 1, 0)), f.x),
        f.y
      ),
      mix(
        mix(texHash13(i + vec3(0, 0, 1)), texHash13(i + vec3(1, 0, 1)), f.x),
        mix(texHash13(i + vec3(0, 1, 1)), texHash13(i + vec3(1, 1, 1)), f.x),
        f.y
      ),
      f.z
    );
  }
  // Stone's relief keeps its speckle only where a pixel spans half what
  // its colour's would (texReliefKeep at TEX_RELIEF_FADE times fw): the bump
  // lights the height's slope, as steep as the speckle is fine, and where a
  // feature spans 2 to 4 pixels the pixels' derivatives (taken over pairs
  // of them) light it as blocks. Its veins' crests are rounded TEX_VEIN_ROUND
  // across (the colour's keep their edge): a crease, lit, is a line a pixel
  // wide, stepped as the pixels are.
  // The speckle's relief is weighed TEX_SPECK_RELIEF against the clouds'
  // 0.3 (task 48): at 0.4, eight times finer than the clouds, it took over
  // the slope once it faded in, and close up a top's spread of light and
  // dark doubled (Bump 0.5) or more as the camera came in; at 0.125 it rises
  // by about a quarter (1.15 to 1.31 times, white and black, Bump 0.5 and 1:
  // board-3d-materials.spec.js), adding detail, and it fades in over two
  // doublings of magnification, not one (texReliefKeep).
  const float TEX_RELIEF_FADE = 2.0;
  const float TEX_SPECK_RELIEF = 0.125;
  const float TEX_VEIN_ROUND = 0.08;
  // Stone's veins' relief (−0.3 × their crest's height), its crest rounded
  // TEX_VEIN_ROUND across, and where a pixel spans more of the vein (span,
  // of 2v − 1) than TEX_VEIN_PIXEL, as much more as twice the excess: a
  // vein finer than a pixel (a tight bend, a small loop where the clouds
  // turn it) had a crest as steep as a wide one's within a fraction of a
  // pixel, which tilted that one pixel steeply, and the lamps and the
  // relief light lit it as a lone dot (task 35). A vein a pixel wide or
  // more is as it was (the whole frame within a level at the default
  // view). Not on other textures (their vein is 1, past every crest).
  const float TEX_VEIN_PIXEL = 0.1;
  float texVeinRelief(float vein, float span) {
    float past = 2.0 * max(span - TEX_VEIN_PIXEL, 0.0);
    float rounding = sqrt(TEX_VEIN_ROUND * TEX_VEIN_ROUND + past * past);
    return -0.3
      * pow(max(1.0 - sqrt(vein * vein + rounding * rounding), 0.0), 7.0);
  }
  // Whether the bump is shaded from the height taken again in each pixel
  // (1), or from its screen derivatives (0), and how far on it is taken,
  // in pixels (TEXTURE_FRAGMENT)
  #ifndef TEX_FINE_BUMP
    #define TEX_FINE_BUMP 0
  #endif
  const float TEX_BUMP_STEP = 0.5;
  // Stone's noise: as texNoise, of the point turned (STONE_TURN), eased
  // by a quintic, whose slope is smooth across the lattice's cells. Value
  // noise eased by a cubic has creases in its slope on each cell's faces,
  // which the bump lights as facets along the part's axes where the
  // pattern is fine (a low Scale), plainest on a capstone's curved side.
  // Turned, its lattice lies along no face of a part.
  const mat3 TEX_STONE_TURN = mat3(${STONE_TURN});
  // texHash13 of a lattice corner (a whole number in each axis), its first
  // step, fract(c × 0.1031), taken exactly in whole numbers (c × 1031
  // mod 10000, over 10000): the same value within float rounding, so the
  // pattern is as it was. In floats, far out in the pattern (c in the
  // hundreds or thousands: a part's offset by Uniqueness, the octaves'
  // doubling), one corner reached from two cells, or from the pixel and
  // its half-pixel steps (the fine bump), could be hashed a little apart
  // where the compiler folded each copy's arithmetic its own way, and the
  // rest of the hash turns that into any value: a lone speck where the
  // bump compared them (task 36). Stone's noise only; texNoise (wood's,
  // metal's) keeps texHash13.
  float texHashCorner(vec3 c) {
    // (% of a negative number is undefined: a whole multiple of 10000
    // first, past any corner's product, as the offset and octaves keep
    // corners within ±10^5)
    ivec3 k = (ivec3(c) * 1031 + 110000000) % 10000;
    vec3 p = vec3(k) / 10000.0;
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }
  float texStoneNoise(vec3 p) {
    p = TEX_STONE_TURN * p;
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(
      mix(
        mix(texHashCorner(i), texHashCorner(i + vec3(1, 0, 0)), f.x),
        mix(texHashCorner(i + vec3(0, 1, 0)), texHashCorner(i + vec3(1, 1, 0)), f.x),
        f.y
      ),
      mix(
        mix(texHashCorner(i + vec3(0, 0, 1)), texHashCorner(i + vec3(1, 0, 1)), f.x),
        mix(texHashCorner(i + vec3(0, 1, 1)), texHashCorner(i + vec3(1, 1, 1)), f.x),
        f.y
      ),
      f.z
    );
  }
  // How much of a noise of frequency f (per unit of p) to keep where a
  // pixel spans fw of p: all of it to a quarter of a feature, none from half
  float texKeep(float fw, float f) {
    return clamp(2.0 - 4.0 * fw * f, 0.0, 1.0);
  }
  // As texKeep, for stone's speckle's relief: none from half a feature, as
  // texKeep, but all of it only from an eighth, two doublings of
  // magnification on, and eased at both ends (smoothstep of log2 of the
  // span), so that the relief comes in with no kink
  float texReliefKeep(float fw, float f) {
    float doublings = -1.0 - log2(max(fw * f, 1e-6));
    return smoothstep(0.0, 2.0, doublings);
  }
  // As texFbm, and in y the same fBm faded as if a pixel spanned fw2 of p
  // (fw2 ≥ fw: less of its fine detail), from the same noise
  vec2 texFbm2(vec3 p, float gain, float fw, float fw2) {
    float a = 1.0;
    float f = 1.0;
    vec2 sum = vec2(0.0);
    float norm = 0.0;
    for (int i = 0; i < PROC_OCTAVES; i++) {
      sum += a * (texNoise(p) - 0.5) * vec2(texKeep(fw, f), texKeep(fw2, f));
      norm += a;
      p = p * 2.0 + 17.1;
      a *= gain;
      f *= 2.0;
    }
    return 0.5 + sum / norm;
  }
  // fBm, lacunarity 2: PROC_OCTAVES octaves of value noise, each weighed
  // gain times the last, fading out by texKeep (to its mean); in [0, 1]
  float texFbm(vec3 p, float gain, float fw) {
    float a = 1.0;
    float f = 1.0;
    float sum = 0.0;
    float norm = 0.0;
    for (int i = 0; i < PROC_OCTAVES; i++) {
      sum += a * mix(0.5, texNoise(p), texKeep(fw, f));
      norm += a;
      p = p * 2.0 + 17.1;
      a *= gain;
      f *= 2.0;
    }
    return sum / norm;
  }
  // As texFbm, of stone's noise: each octave turned again
  float texStoneFbm(vec3 p, float gain, float fw) {
    float a = 1.0;
    float f = 1.0;
    float sum = 0.0;
    float norm = 0.0;
    for (int i = 0; i < PROC_OCTAVES; i++) {
      sum += a * mix(0.5, texStoneNoise(p), texKeep(fw, f));
      norm += a;
      p = TEX_STONE_TURN * p * 2.0 + 17.1;
      a *= gain;
      f *= 2.0;
    }
    return sum / norm;
  }
  // The fBm's value from -1 to 1 (span, noiseSpan's, either side of its
  // middle)
  float texSigned(float n, float span) {
    return clamp((n - 0.5) / span, -1.0, 1.0);
  }
  // Oklab (Björn Ottosson's) of a linear sRGB colour, and back
  vec3 texOklab(vec3 c) {
    vec3 lms = mat3(
      0.4122214708, 0.2119034982, 0.0883024619,
      0.5363325363, 0.6806995451, 0.2817188376,
      0.0514459929, 0.1073969566, 0.6299787005
    ) * max(c, 0.0);
    return mat3(
      0.2104542553, 1.9779984951, 0.0259040371,
      0.7936177850, -2.4285922050, 0.7827717662,
      -0.0040720468, 0.4505937099, -0.8086757660
    ) * pow(lms, vec3(1.0 / 3.0));
  }
  vec3 texFromOklab(vec3 lab) {
    vec3 lms = mat3(
      1.0, 1.0, 1.0,
      0.3963377774, -0.1055613458, -0.0894841775,
      0.2158037573, -0.0638541728, -1.2914855480
    ) * lab;
    return mat3(
      4.0767416621, -1.2684380046, -0.0041960863,
      -3.3077115913, 2.6097574011, -0.7034186147,
      0.2309699292, -0.3413193965, 1.7076147010
    ) * (lms * lms * lms);
  }
  // The most of wood's colour variation its light may take on a colour whose
  // top channel is top, the pattern taking pattern of it either way: within
  // WOOD_LIGHT_SHARE of the room the pattern leaves below white and above
  // black. texVary's reach is capped by it, and wood's grain is sharpened
  // past it (WOOD_SHARPEN), both by this one expression.
  float woodRoomOf(float top, float pattern) {
    return ${glslFloat(WOOD_LIGHT_SHARE)} * min(
      max(1.0 / max(top, 1e-4) - 1.0 - pattern, 0.0),
      max(1.0 - pattern, 0.0)
    ) / ${glslFloat(Number((WOOD_VARY_L + WOOD_BAND_L).toFixed(4)))};
  }
  // Wood's colour variation (WOOD_VARY_L and the rest): the linear colour
  // rgb (base, as it was before the pattern, by amount, darkened or
  // lightened it; that by up to pattern of base either way) moved about
  // itself by the grain d and the band v, at amount. Every shift is odd in
  // d and v, so that, as theirs, its mean is none: the light a factor on
  // base added to the pattern's; hue and chroma the half difference of base
  // moved in Oklab one way and the other (their curve's bend cancelling).
  // Each is sized for the material, not the point, so that it stays odd:
  // the light within WOOD_LIGHT_SHARE of the room base leaves below white
  // and above black beside the pattern's, the hue and chroma shrunk till
  // their largest (d and v at their ends) keeps every channel at or above 0
  // at the darkest the light can reach: none is ever clipped there. (Above, a
  // light colour's top channel may pass 1, as the pattern leaves it no
  // room: by up to about 7% for a cream or a pink at colour variation 0.5,
  // 14% at 1 (more past it, task 21), where a lit top already at white
  // clips and its mean falls a few levels; Zen's tan and near-whites stay
  // under 1.) Late wood is more saturated, by base's own chroma (a grey
  // stays grey), and turned toward wood's warm hue
  // (WOOD_WARM), as far as its hue lies near enough that this keeps its
  // family; a hue further round (a green, a blue, a purple) varies in
  // lightness and chroma alone.
  vec3 texVary(
    vec3 rgb,
    vec3 base,
    float d,
    float v,
    float amount,
    float pattern
  ) {
    float top = max(max(base.r, base.g), base.b);
    // (the light takes no more than WOOD_LIGHT_SHARE of the room, leaving
    // the rest to the hue and chroma)
    float reach = min(amount, woodRoomOf(top, pattern));
    // (the bands' light no further than at colour variation 1: they are
    // broad, a few to a board, so that over a board they need not average
    // to none, and past 1 they moved its mean by several levels)
    float light = reach * ${glslFloat(WOOD_VARY_L)} * d
      + min(reach, 1.0) * ${glslFloat(WOOD_BAND_L)} * v;
    vec3 lab0 = texOklab(base);
    float hue = atan(lab0.z, lab0.y);
    float toWarm = clamp(
      2.0 * sin(${glslFloat(WOOD_WARM)} - hue),
      -1.0,
      1.0
    ) * max(cos(hue - ${glslFloat(WOOD_WARM)}), 0.0);
    // (the shift in Oklab at d and v, before it is sized)
    #define TEX_VARY_SHIFT(d, v) vec3(0.0, \
      -amount * ${glslFloat(WOOD_VARY_C)} * (d) * lab0.yz \
        + amount * toWarm * ( \
          -${glslFloat(WOOD_VARY_HUE)} * (d) + ${glslFloat(
  WOOD_BAND_HUE
)} * (v) \
        ) * vec2(-lab0.z, lab0.y))
    #define TEX_VARY_HUE(s) \
      (0.5 * (texFromOklab(lab0 + (s)) - texFromOklab(lab0 - (s))))
    // (its largest, at the ends of d and v, either way round)
    vec3 most = max(
      abs(TEX_VARY_HUE(TEX_VARY_SHIFT(1.0, 1.0))),
      abs(TEX_VARY_HUE(TEX_VARY_SHIFT(1.0, -1.0)))
    );
    float span = pattern + reach
      * ${glslFloat(Number((WOOD_VARY_L + WOOD_BAND_L).toFixed(4)))};
    vec3 fits = base * (1.0 - span) / max(most, vec3(1e-6));
    float size = clamp(min(min(fits.r, fits.g), fits.b), 0.0, 1.0);
    vec3 shift = TEX_VARY_HUE(TEX_VARY_SHIFT(d, v)) * size;
    #undef TEX_VARY_SHIFT
    #undef TEX_VARY_HUE
    return max(rgb + base * light + shift, 0.0);
  }
  // Wood's ramp of five stops, at -1, -0.5, 0, 0.5 and 1
  float texWoodRamp(float u) {
    float x = (clamp(u, -1.0, 1.0) + 1.0) * 2.0;
    int i = int(min(floor(x), 3.0));
    return mix(WOOD_RAMP[i], WOOD_RAMP[i + 1], x - float(i));
  }
  #ifdef MAT_SURFACE
    // The frame's, the board's sides' and the panel's rails: two
    // rectangles (x0, z0, x1, z1), the inside and outside of the rails
    // round it, in the part's own position, or none (the inside's x0 past
    // its x1)
    uniform vec4 uMatRails[2];
    // The frame laid Seamless (materials.js setSurfaceSeamless): [a yaw
    // its point is turned by (0: the frame's pattern fixed to the room, the
    // board's sides' to the body), its mirror (−1 or 1; 0 along the rails),
    // its turn and the angle its pattern runs at, as an unturned board's
    // Seamless square's (layout.js patternFrame)]
    uniform vec4 uMatSeamless;
    // Whether each rail carries its own scales (1: Scale X along its
    // length, Y across it, the frame's), or keeps the board's (0: the
    // panel's)
    uniform float uMatRailScales;
    // A point of the part (its own position) as its rail has it: along the
    // rail in x, across it from the middle of its plank in z (a rail wider
    // than RAIL_PLANK squares is cut as planks no wider, alike), and which
    // plank of which rail it is in w (rails 1 and 2 along x, the nearer and
    // farther; 3 and 4 along z, the left and right; plus 4 for each plank
    // further out), the corners mitred; or the point as it is and 0, with
    // no rails, or for stone on a part whose rails keep the board's scales
    // (the panel's), cut as one block. Stone on the frame and the board's
    // sides is laid along its rails as wood and metal are (Craig,
    // 2026-11-30: "Stone should have same align options as wood and
    // metal"). A rail without width (a box's sides round its top) is one
    // plank, its middle at its edge.
    vec4 texRailOf(vec3 p, int kind) {
      vec4 inner = uMatRails[0];
      vec4 outer = uMatRails[1];
      if ((kind == 1 && uMatRailScales < 0.5) || inner.x > inner.z) {
        return vec4(p, 0.0);
      }
      float dx = max(inner.x - p.x, p.x - inner.z);
      float dz = max(inner.y - p.z, p.z - inner.w);
      bool alongZ = dx > dz;
      // (on the low side, the left or the near; how far out from the inside
      // and how wide the rail is)
      float low = alongZ
        ? step(p.x, 0.5 * (inner.x + inner.z))
        : step(p.z, 0.5 * (inner.y + inner.w));
      float outward = alongZ
        ? mix(p.x - inner.z, inner.x - p.x, low)
        : mix(p.z - inner.w, inner.y - p.z, low);
      float width = alongZ
        ? mix(outer.z - inner.z, inner.x - outer.x, low)
        : mix(outer.w - inner.w, inner.y - outer.y, low);
      float planks = max(1.0, ceil(width / ${glslFloat(RAIL_PLANK)} - 1e-3));
      float plankWidth = width / planks;
      float plank = plankWidth > 1e-4
        ? clamp(floor(outward / plankWidth), 0.0, planks - 1.0)
        : 0.0;
      float rail = (alongZ ? 4.0 : 2.0) - low + 4.0 * plank;
      float across = outward - (plank + 0.5) * plankWidth;
      return alongZ
        ? vec4(p.z, p.y, across, rail)
        : vec4(p.x, p.y, across, rail);
    }
  #endif
  // Where wood's pith lies from a part's middle, across its grain (in its
  // height and its z), turned its own way by uniqueness
  vec2 texToPith(float seed, float uniqueness) {
    float pithTurn = ${glslFloat(RECIPES.wood.pithTurn)}
      * mix(1.0, 2.0 * texHash11(seed + 7.7) - 1.0, uniqueness);
    return ${glslFloat(RECIPES.wood.pith)}
      * vec2(-cos(pithTurn), sin(pithTurn));
  }
  // (laid: its grain already laid along x, a rail's: not turned by
  // uniqueness; nrm: the surface's normal in the part, as p is, which only
  // brushed metal reads; patternScales: how much finer its pattern is along
  // the part's own x, y (its height) and z: Scale X's, Z's and Y's, uMatC's
  // x, w and z; a square's
  // turn, in x-z from x toward z, and its frame: [z mirrored (−1) or not
  // (1), where its middle lies in a One Piece pattern, One Piece (1) or
  // not], scene.js slotSquares, and the angle by which its scales are laid
  // on the board's axes (layout.js squarePattern's boardAngle: a One Piece
  // inside's angle, else 0, its scales turned with its pattern); turn,
  // frame and angle read on the board's squares, and on the frame and the
  // board's sides laid One Piece (uMatSeamless), unread elsewhere; dpx and
  // dpy: a pixel's step in p across the screen and down it, its screen
  // derivatives, which the caller takes, so that it may take the surface
  // where a branch has chosen to)
  Surface surfaceAt(
    int kind,
    vec3 p,
    vec3 dpx,
    vec3 dpy,
    vec3 nrm,
    float seed,
    vec4 a,
    vec3 patternScales,
    bool isSquare,
    float turn,
    vec4 frame,
    float angle,
    float variation,
    bool laid
  ) {
    // How much of p a pixel spans (as fwidth(p)), and the way across the
    // surface in p (its normal in p); and a pixel's step in p each way on
    // screen, for wood's own footprint
    float fw = length(abs(dpx) + abs(dpy));
    vec3 across = cross(dpx, dpy);
    Surface s = Surface(0.0, 0.0, 0.0, 0.0, 1.0, 1.0);
    if (kind < 1 || kind > 3) {
      return s;
    }
    // Uniqueness moves each piece (or square) to its own region of the
    // pattern, and turns a piece's wood grain one way or the other; a
    // square is turned by its layout's angle instead (and mirrored as the
    // board is, so that its pattern is fixed to the board's files and
    // ranks), and a One Piece square moved to its place in the one pattern,
    // Uniqueness unread
    float uniqueness = a.z;
    vec3 g = patternScales;
    // (what wood's relief is made as deep as, where a square's scales are
    // laid on the board's axes: none elsewhere)
    float reliefScale = 0.0;
    if (isSquare) {
      p.z *= frame.x;
      dpx.z *= frame.x;
      dpy.z *= frame.x;
      float c = cos(turn);
      float sn = sin(turn);
      mat3 toPattern = mat3(c, 0.0, -sn, 0.0, 1.0, 0.0, sn, 0.0, c);
      p = toPattern * p;
      dpx = toPattern * dpx;
      dpy = toPattern * dpy;
      across = cross(dpx, dpy);
      if (frame.w > 0.5) {
        p += vec3(frame.y, 0.0, frame.z) * MAT_GROUP_SCALE;
        uniqueness = 0.0;
      }
      // A Seamless square is one slab: its Scale X, Y and Z lie on the
      // board's axes (the files, the stack's height and the ranks),
      // whatever way its grain runs: the point turned back onto the board's
      // axes by the angle the pattern runs at there, scaled there, turned
      // again, and its scales then one, X's (so that a grain at an angle
      // would lean toward a stretched axis). Wood is scaled about its pith,
      // which stays where it is; its relief is as deep as the steepest way
      // the scaled point draws it (along the grain stretched, as below). A
      // pattern not turned is scaled on the board's axes already, and three
      // scales alike scale it alike every way: both left as they are. Every
      // other square, and each square of a One Piece ring's strip (given
      // angle 0: layout.js squarePattern), is its own cut: scaled first,
      // then turned, its scales turned with its pattern.
      if (
        frame.w > 0.5 && angle != 0.0 && !(g.x == g.y && g.y == g.z)
      ) {
        float ca = cos(angle);
        float sa = sin(angle);
        mat3 toBoard = mat3(ca, 0.0, -sa, 0.0, 1.0, 0.0, sa, 0.0, ca);
        mat3 fromBoard = transpose(toBoard);
        vec3 k = g / g.x;
        vec3 pith = kind == 2
          ? vec3(0.0, texToPith(seed, uniqueness))
          : vec3(0.0);
        p = fromBoard * (k * (toBoard * (p - pith))) + pith;
        dpx = fromBoard * (k * (toBoard * dpx));
        dpy = fromBoard * (k * (toBoard * dpy));
        across = cross(dpx, dpy);
        // (the scaled point's steps in x-z for a step along x and along z,
        // in g.x's units, x's along the grain stretched; its largest
        // singular value)
        float m11 = (g.x * ca * ca + g.z * sa * sa) / MAT_WOOD_STRETCH;
        float m13 = (g.x - g.z) * ca * sa / MAT_WOOD_STRETCH;
        float m31 = (g.x - g.z) * ca * sa;
        float m33 = g.x * sa * sa + g.z * ca * ca;
        float sum = m11 * m11 + m13 * m13 + m31 * m31 + m33 * m33;
        float det = m11 * m33 - m13 * m31;
        float steepest = sqrt(
          0.5 * (sum + sqrt(max(sum * sum - 4.0 * det * det, 0.0)))
        );
        reliefScale = max(g.y, steepest);
        g = vec3(g.x);
      }
    } else if (
      kind == 2 && !laid && uniqueness > 0.001 && texHash11(seed + 5.3) > 0.5
    ) {
      p = p.zyx;
      across = across.zyx;
      dpx = dpx.zyx;
      dpy = dpy.zyx;
      // (its scales stay on the part's own axes)
      g = g.zyx;
    }
    vec3 offset = (vec3(
      texHash11(seed),
      texHash11(seed + 3.7),
      texHash11(seed + 9.1)
    ) - 0.5) * 37.0 * uniqueness;
    // (as it is in the part, before the texture's scale)
    vec3 o = p;
    // Its scale along each of the part's axes (Scale X, Y and Z): the
    // point, and its footprint, scaled before the texture reads it
    float scale = TEX_SCALE[kind] * g.x;
    vec3 sv = TEX_SCALE[kind] * g;
    bool even = g.x == g.y && g.y == g.z;
    p = p * sv + offset;
    // (a pixel's span of the scaled point: of a part's own point, as before
    // where the three are one; a square's always from its turned steps, so
    // that it is continuous as one scale passes another)
    fw = even && !isSquare ? fw * scale : length((abs(dpx) + abs(dpy)) * sv);
    float rd;
    if (kind == 1) {
      // Stone: clouds, veins that follow them, and fine speckle
      float n = texStoneFbm(
        p * 1.4,
        ${glslFloat(RECIPES.stone.gain)},
        fw * 1.4
      );
      float v = texStoneFbm(
        p * 0.9 + n * 1.8 + 11.0,
        ${glslFloat(RECIPES.stone.gain)},
        fw * 0.9
      );
      float veins = pow(1.0 - abs(2.0 * v - 1.0), 7.0)
        - PROC_VEINS;
      float speck = (texStoneNoise(p * 8.0) - 0.5) * 2.0 * texKeep(fw, 8.0);
      float clouds = texSigned(n, PROC_SPAN_STONE);
      s.d = 0.55 * clouds - 0.35 * veins + 0.1 * speck;
      s.vein = 2.0 * v - 1.0;
      s.h = 0.3 * clouds
        + TEX_SPECK_RELIEF * speck * texReliefKeep(fw * TEX_RELIEF_FADE, 8.0);
      rd = 0.5 * clouds - 0.5 * veins;
    } else if (kind == 2) {
      // Wood: a log whose grain runs along x (a capstone's up its height),
      // its pith below the part (a capstone's on its axis), each part's
      // turned its own way by uniqueness; fBm of how far along the grain,
      // out from the pith and round it, stretched along the grain and round
      // the rings, warped, through the ramp
      #ifdef MAT_GRAIN_UP
        o = o.yxz;
        across = across.yxz;
        dpx = dpx.yxz;
        dpy = dpy.yxz;
        g = g.yxz;
        sv = sv.yxz;
        // (the rings' spacing, its own by uniqueness; how far out from the
        // axis, and round it the way across the top, which does not wrap)
        float ringSpacing = ${glslFloat(
          RECIPES.wood.rings * RECIPES.wood.capRings
        )} * mix(
          1.0,
          1.0 + ${glslFloat(RECIPES.wood.capSpacing)}
            * (2.0 * texHash11(seed + 7.7) - 1.0),
          uniqueness
        );
        // (across the axis, the point scaled by the part's two ways
        // across, as a share of the first: 1 where they are one)
        vec2 ratio = sv.yz / sv.y;
        vec2 oa = o.yz * ratio;
        float ringOut = length(oa);
        vec3 w = vec3(o.x, ringOut * ringSpacing, oa.y) * sv.xyy + offset;
        vec3 q = vec3(w.x / MAT_WOOD_STRETCH, w.y, w.z / MAT_WOOD_STRETCH);
        // (a pixel's step in q, the larger of the screen's two ways: out
        // across the rings, then along them, stretched)
        vec2 outward = ringOut > 1e-6 ? oa / ringOut : vec2(0.0);
        float along = sv.x / sv.y;
        float wfw = sv.y * max(
          length(vec3(
            dpx.x * along / MAT_WOOD_STRETCH,
            dot(outward, dpx.yz * ratio) * ringSpacing,
            dpx.z * ratio.y / MAT_WOOD_STRETCH
          )),
          length(vec3(
            dpy.x * along / MAT_WOOD_STRETCH,
            dot(outward, dpy.yz * ratio) * ringSpacing,
            dpy.z * ratio.y / MAT_WOOD_STRETCH
          ))
        );
        // The warp, of the point itself, slow round the rings, moves the
        // rings out or in by as much as the other parts' do at the rim
        // (RECIPES.wood.capWarp), less toward the middle, so that the rings
        // stay centred on it
        vec3 wq = vec3(
          o.x * sv.x / MAT_WOOD_STRETCH,
          o.yz * sv.yz * ${glslFloat(RECIPES.wood.capWarp)}
        ) + offset;
        float warp = texFbm(wq * 1.3 + 4.1, ${glslFloat(
          RECIPES.wood.gain
        )}, fw * 1.3 * ${glslFloat(RECIPES.wood.capWarp)}) - 0.5;
        vec3 warped = q + vec3(
          0.0,
          ${glslFloat(RECIPES.wood.distortion)} * warp
            * pow(min(ringOut / ${glslFloat(CAP_DIAMETER / 2)}, 1.0), 2.0),
          0.0
        );
      #else
        float pithReach = ${glslFloat(RECIPES.wood.pith)};
        // (where it is across the grain, from the pith; and the way from
        // the pith to the part's middle, round from which the angle is
        // taken, so that it never wraps on the part)
        // (the pith where it is in the part, whatever the scales: what is
        // scaled is the way from it, each way across the grain as a share
        // of the part's height's, 1 where they are one)
        vec2 toPith = texToPith(seed, uniqueness);
        vec2 ratio = sv.yz / sv.y;
        vec2 fromPith = (o.yz - toPith) * ratio;
        vec2 inward = -toPith / pithReach * ratio;
        float ringOut = length(fromPith);
        float ringRound = atan(
          inward.x * fromPith.y - inward.y * fromPith.x,
          dot(inward, fromPith)
        ) * ringOut;
        float ringSpacing = ${glslFloat(RECIPES.wood.rings)};
        vec3 w = vec3(o.x, ringOut * ringSpacing, ringRound) * sv.xyy
          + offset;
        vec3 q = vec3(w.x / MAT_WOOD_STRETCH, w.y, w.z / MAT_WOOD_STRETCH);
        // A pixel's step in q, the larger of the screen's two ways: across
        // the grain (out from the pith, the rings RECIPES.wood.rings as close
        // as p) it is what fades the grain; along it, and round the rings,
        // stretched, it is small. (Not the whole point's footprint: that
        // would fade the grain by its long way, where it does not change.)
        vec2 outward = ringOut > 1e-6 ? fromPith / ringOut : vec2(0.0);
        vec2 roundWay = vec2(-outward.y, outward.x);
        float along = sv.x / sv.y;
        float wfw = sv.y * max(
          length(vec3(
            dpx.x * along / MAT_WOOD_STRETCH,
            dot(outward, dpx.yz * ratio) * ringSpacing,
            dot(roundWay, dpx.yz * ratio) / MAT_WOOD_STRETCH
          )),
          length(vec3(
            dpy.x * along / MAT_WOOD_STRETCH,
            dot(outward, dpy.yz * ratio) * ringSpacing,
            dot(roundWay, dpy.yz * ratio) / MAT_WOOD_STRETCH
          ))
        );
        float warp = texFbm(q * 1.3 + 4.1, ${glslFloat(
          RECIPES.wood.gain
        )}, wfw * 1.3) - 0.5;
        vec3 warped = q + ${glslFloat(RECIPES.wood.distortion)} * warp;
      #endif
      // (how far the surface faces along the grain: 1 on an end face, 0
      // along it; there the relief's fine rings fade out as at
      // RECIPES.wood.endPixels pixels a square, the colour's don't: a square
      // of the pattern at its recipe's size, whatever its Scale, so that the
      // same octaves keep their relief at every Scale, as its depth keeps
      // their slope, TEXTURE_FRAGMENT)
      // (in the scaled point: its face's way, where the scales differ)
      vec3 acrossScaled = even ? across : cross(dpx * sv, dpy * sv);
      float endward = dot(acrossScaled, acrossScaled) > 0.0
        ? abs(normalize(acrossScaled).x)
        : 0.0;
      float hfw = max(
        wfw,
        endward * ${glslFloat(
          Number((Math.SQRT2 / RECIPES.wood.endPixels).toFixed(6))
        )} * MAT_GROUP_SCALE * TEX_SCALE[kind] * ringSpacing
      );
      vec2 n = texFbm2(
        warped,
        ${glslFloat(RECIPES.wood.gain)},
        wfw,
        hfw
      );
      s.d = texWoodRamp(texSigned(n.x, PROC_SPAN_WOOD));
      s.h = texWoodRamp(texSigned(n.y, PROC_SPAN_WOOD));
      // Its relief as deep as its pattern is large (TEXTURE_FRAGMENT): by
      // the steepest way its scales draw it, across the grain (the part's
      // two ways there) or along it, stretched; where the three are one,
      // that one (a square's scales on the board's axes: surfaceAt's
      // reliefScale)
      s.relief = reliefScale > 0.0
        ? reliefScale
        : max(max(g.y, g.z), g.x / MAT_WOOD_STRETCH);
      rd = s.d;
      // With colour variation, its bands' tones: slow across the grain
      // (its rings' and round them, unwarped), even along it, each band
      // (board) of the wood its own, from -1 to 1
      if (variation > 0.0) {
        s.v = texSigned(texFbm(
          vec3(0.0, q.y, q.z) * ${glslFloat(WOOD_BANDS)} + 5.3,
          ${glslFloat(RECIPES.wood.gain)},
          wfw * ${glslFloat(WOOD_BANDS)}
        ), PROC_SPAN_WOOD);
      }
    } else {
      // Brushed metal: fine streaks over slow blotches, brushed in the plane
      // of each face, so that no face shows their ends (dots): the streaks
      // run along the first of a point's coordinates (stretched), and
      // across the other two (squeezed)
      // Every way sampled at the point as the part's axes scale it (p), and
      // so filtered by the footprint taken from it (fw)
      vec3 blotchAt = p;
      #ifdef MAT_GRAIN_UP
        // A capstone, turned on a lathe: rings round its axis, up its side
        // and out across its top (how high it is, at Scale Z, and how far
        // out, at X and Y)
        vec2 radial = o.xz * (sv.xz / sv.x);
        vec3 brushed = vec3(0.0, o.y * sv.y, length(radial) * sv.x) + offset;
        float streak = texSigned(texFbm(
          brushed * ${METAL_STRETCH},
          ${glslFloat(RECIPES.metal.gain)},
          fw * ${glslFloat(METAL_ACROSS)}
        ), PROC_SPAN_METAL);
      #else
        // Its faces up and down brushed straight (a piece's along z, a board
        // part's along x); its sides level round it: squeezed only up, so
        // that along a side, flat or rounded, the streaks run on at the
        // surface's own pace; between them (a bevel), the two blended by
        // how far the surface faces up or down
        vec3 n = dot(nrm, nrm) > 0.0 ? normalize(nrm) : vec3(0.0, 1.0, 0.0);
        float facingUp = smoothstep(
          ${glslFloat(METAL_SIDE)},
          ${glslFloat(METAL_FACE)},
          abs(n.y)
        );
        float face = 0.0;
        float side = 0.0;
        if (facingUp > 0.0) {
          #ifdef MAT_SURFACE
            vec3 straight = p;
          #else
            vec3 straight = p.zxy;
          #endif
          face = texSigned(texFbm(
            straight * ${METAL_STRETCH},
            ${glslFloat(RECIPES.metal.gain)},
            fw * ${glslFloat(METAL_ACROSS)}
          ), PROC_SPAN_METAL);
        }
        if (facingUp < 1.0) {
          side = texSigned(texFbm(
            p * ${METAL_ROUND},
            ${glslFloat(RECIPES.metal.gain)},
            fw * ${glslFloat(METAL_ACROSS)}
          ), PROC_SPAN_METAL);
        }
        float streak = mix(side, face, facingUp);
      #endif
      float blotch = texSigned(texFbm(
        blotchAt * 1.2,
        ${glslFloat(RECIPES.metal.gain)},
        fw * 1.2
      ), PROC_SPAN_METAL);
      s.d = 0.5 * blotch + 0.5 * streak;
      // (the streaks fade out at the default view: the blotches are the
      // relief that is still seen there)
      s.h = blotch + 0.25 * streak;
      rd = 0.75 * streak + 0.25 * blotch;
    }
    s.r = 2.0 * a.y * TEX_ROUGH[kind] * rd;
    return s;
  }
  // The normal tilted by a height (in squares) over the surface at pos (the
  // view), by how much the height changes a pixel across the screen and a
  // pixel down it (dh); on a back face (a DoubleSide material's), the other
  // way, as three.js's own bump map does
  vec3 texBump(vec3 pos, vec3 nrm, vec2 dh) {
    vec3 sx = dFdx(pos);
    vec3 sy = dFdy(pos);
    vec3 r1 = cross(sy, nrm);
    vec3 r2 = cross(nrm, sx);
    float det = dot(sx, r1) * (gl_FrontFacing ? 1.0 : -1.0);
    vec3 grad = sign(det) * (dh.x * r1 + dh.y * r2);
    vec3 bumped = abs(det) * nrm - grad;
    return dot(bumped, bumped) > 0.0 ? normalize(bumped) : nrm;
  }
`;

// The slot's material (MAT_SLOT, an int the material defines) and its
// texture on diffuseColor, at MAT_POS (the material's object-space
// position) times MAT_GROUP_SCALE, wood's grain stretched MAT_WOOD_STRETCH
// to 1 (all three the material's defines). The
// colour is multiplied by 1 + amount·d in linear light, the amount never
// letting a channel pass 1 (nor 0, as |d| ≤ 1 and amount ≤ 1).
export const TEXTURE_FRAGMENT = /* glsl */ `
  vec4 matA = uMatA[MAT_SLOT];
  vec4 matB = uMatB[MAT_SLOT];
  // (its pattern's scale: its slot's, as the pattern is, never eased; a
  // flip changes a square's slot at its cross-fade's middle, where the
  // pattern is faded out)
  vec4 matC = uMatC[MAT_SLOT];
  vec4 matD = uMatD[MAT_SLOT];
  // (a square's numbers eased toward another slot's, through a flip)
  #ifdef MAT_SLOT_BLEND
    matB = mix(matB, uMatB[MAT_SLOT_BLEND], uMatBlend);
  #endif
  // (a piece's numbers blended between its slots, and its pattern faded
  // where its slot changes to one of another look: MAT_B_OF and
  // MAT_TEX_WEIGHT, pieceMaterial's)
  #ifdef MAT_B_OF
    matB = MAT_B_OF;
  #endif
  float texFade = uMatFade;
  #ifdef MAT_TEX_WEIGHT
    texFade *= MAT_TEX_WEIGHT;
  #endif
  int texKind = int(matA.x + 0.5);
  // (on its way to or from the 2D or 2.5D board, which has no materials: the
  // pattern and relief gone, no metal, sheen or clearcoat, and matte; glass
  // stays clear, without its frost)
  texFade *= 1.0 - uMatPlain;
  matB = mix(
    matB,
    vec4(texKind == 4 ? ${glslFloat(GLASS_ROUGHNESS)} : 1.0, 0.0, 0.0, 0.0),
    uMatPlain
  );
  // (wood's Contrast v to its colour variation and its light and dark:
  // woodAmounts)
  if (texKind == 2) {
    matC.y *= uWood.y;
    matA.y = uWood.x * matC.y;
  }
  // (on a rail, as its rail has it, each rail its own plank; the frame laid
  // Seamless one block, turned by uMatSeamless's yaw)
  vec4 texRail = vec4(MAT_POS, 0.0);
  #if defined(MAT_SURFACE) && !defined(MAT_SQUARES)
    bool texSeamless = uMatSeamless.y != 0.0;
    if (texSeamless) {
      float texYawC = cos(uMatSeamless.x);
      float texYawS = sin(uMatSeamless.x);
      texRail.xyz = mat3(
        texYawC, 0.0, texYawS,
        0.0, 1.0, 0.0,
        -texYawS, 0.0, texYawC
      ) * MAT_POS;
    } else {
      texRail = texRailOf(MAT_POS, texKind);
    }
  #elif defined(MAT_SURFACE)
    texRail = texRailOf(MAT_POS, texKind);
  #endif
  // (its normal in the part, as the point: on a rail along z, turned as
  // texRailOf turns the point)
  vec3 texNormal = MAT_NORMAL;
  #ifdef MAT_SURFACE
    if (texRail.w > 0.0 && mod(texRail.w - 1.0, 4.0) >= 2.0) {
      texNormal = texNormal.zyx;
    }
  #endif
  // (its scales on the part's x, y (its height) and z, as the board's
  // columns, stack height and rows run on a part at rest: Scale X along x,
  // Scale Z up y, Scale Y along z (uMatC's x, w and z). A rail is its own
  // cut: on the frame's, Scale X along its length and Y across it, on the
  // left and right rails as on the near and far; on the panel's, along z,
  // turned as texRailOf turns the point, so that they stay on the board's)
  vec3 texScales = matC.xwz;
  #ifdef MAT_SURFACE
    if (
      texRail.w > 0.0 && mod(texRail.w - 1.0, 4.0) >= 2.0
        && uMatRailScales < 0.5
    ) {
      texScales = texScales.zyx;
    }
  #endif
  // (a square's turn, frame and angle, by its material's layout:
  // scene.js slotSquares; the frame laid Seamless as a Seamless square,
  // the whole frame one block; every other part's turned by its seed)
  #ifdef MAT_SQUARES
    bool texSquare = true;
    float texTurn = vMatTurn;
    vec4 texFrame = vMatFrame;
    float texAngle = vMatAngle;
  #else
    bool texSquare = false;
    float texTurn = 0.0;
    vec4 texFrame = vec4(1.0, 0.0, 0.0, 0.0);
    float texAngle = 0.0;
    #ifdef MAT_SURFACE
      if (texSeamless) {
        texSquare = true;
        texTurn = uMatSeamless.z;
        texFrame = vec4(uMatSeamless.y, 0.0, 0.0, 1.0);
        texAngle = uMatSeamless.w;
      }
    #endif
  #endif
  // (its point, and a pixel's step in it across the screen and down it,
  // taken before anything branches)
  vec3 texP = texRail.xyz * MAT_GROUP_SCALE;
  vec3 texDpx = dFdx(texP);
  vec3 texDpy = dFdy(texP);
  #define TEX_SURFACE(p) surfaceAt( \
    texKind, \
    p, \
    texDpx, \
    texDpy, \
    texNormal, \
    vMatSeed + 7.31 * texRail.w, \
    matA, \
    texScales, \
    texSquare, \
    texTurn, \
    texFrame, \
    texAngle, \
    matC.y, \
    texRail.w > 0.0 \
  )
  // The surface at the pixel, and with TEX_FINE_BUMP (below), where the
  // part has a bump, again TEX_BUMP_STEP of a pixel across and down: all
  // from one call of surfaceAt in a loop, as it is the biggest part of the
  // shader by far, and each call of it written out again more than doubled
  // the time the GPU takes to compile it (not where the part is faded to
  // plain)
  Surface texS[3];
  int texN = TEX_FINE_BUMP != 0
    && matA.w > 0.0 && texKind >= 1 && texKind <= 3 && texFade > 0.0
    ? 3 : 1;
  for (int k = 0; k < texN; k++) {
    texS[k] = TEX_SURFACE(
      texP + (k == 0 ? vec3(0.0) : TEX_BUMP_STEP * (k == 1 ? texDpx : texDpy))
    );
  }
  Surface tex = texS[0];
  // (how much of stone's veins a pixel spans: from the screen's
  // derivatives, or, with the fine bump, from the heights taken again)
  float texVeinSpan = fwidth(tex.vein);
  // The height's change a pixel across the screen and a pixel down it, for
  // the bump. From the height's own screen derivatives, which the GPU takes
  // once for each 2 x 2 pixels, the bump was shaded in blocks of 2 x 2
  // pixels, plain close up where the relief is fine (task 32): with
  // TEX_FINE_BUMP, from the height taken again TEX_BUMP_STEP of a pixel on
  // each way, in each pixel, where the part has a bump
  vec2 texDh = vec2(0.0);
  #if TEX_FINE_BUMP
    if (texN == 3) {
      Surface texX = texS[1];
      Surface texY = texS[2];
      texVeinSpan = (abs(texX.vein - tex.vein) + abs(texY.vein - tex.vein))
        / TEX_BUMP_STEP;
      texDh = (vec2(
        texX.h + texVeinRelief(texX.vein, texVeinSpan),
        texY.h + texVeinRelief(texY.vein, texVeinSpan)
      ) - tex.h - texVeinRelief(tex.vein, texVeinSpan)) / TEX_BUMP_STEP;
    }
  #endif
  tex.h += texVeinRelief(tex.vein, texVeinSpan);
  #undef TEX_SURFACE
  // (faded out by uMatFade, to plain at 0; the grain d after wood's
  // sharpening, below, so that it fades in step with the bands)
  tex.h *= texFade;
  texDh *= texFade;
  tex.r *= texFade;
  tex.v *= texFade;
  float texTop = max(max(diffuseColor.r, diffuseColor.g), diffuseColor.b);
  float texAmount = clamp(min(
    2.0 * matA.y * TEX_CONTRAST[texKind],
    1.0 / max(texTop, 1e-4) - 1.0
  ), 0.0, 1.0);
  vec3 texBase = diffuseColor.rgb;
  // (wood's grain sharpened past the room its light may take: WOOD_SHARPEN)
  if (texKind == 2 && matC.y > 0.0) {
    float woodRoom = woodRoomOf(texTop, texAmount);
    float woodPast = max(matC.y / max(woodRoom, 1e-3), 1.0) - 1.0;
    float woodSharp = ${glslFloat(WOOD_SHARPEN)} * woodPast
      / (woodPast + ${glslFloat(WOOD_SHARPEN_KNEE)});
    if (woodSharp > 1e-3) {
      tex.d = tanh(woodSharp * tex.d) / tanh(woodSharp);
    }
  }
  tex.d *= texFade;
  diffuseColor.rgb *= 1.0 + texAmount * tex.d;
  // Wood's colour variation (matC.y, its Contrast): the colour moved about
  // itself as well (texVary); at 0, as it was
  if (texKind == 2 && matC.y > 0.0) {
    diffuseColor.rgb = texVary(
      diffuseColor.rgb,
      texBase,
      tex.d,
      tex.v,
      matC.y,
      texAmount
    );
  }
  // The cavity (CAVITY): on stone, wood and brushed metal, by the height
  // less its mean (CAVITY_MEAN, and stone's veins' crests, −0.3 of
  // PROC_VEINS on average), faded by uMatFade as the height is, so that a
  // face's mean stays where it was at every fade; never past 1 nor below
  // 0. Its strength is the tuning panel's (uCavity), and the material's
  // Cavity (matD.x: task 40, wood's; task 70, stone's and metal's too)
  // added to it: the colour plus the colour before its pattern times
  // (uCavity + Cavity) × Bump × (h − its mean). Added to, not multiplied:
  // the height follows the pattern's light and dark (wood's is the same
  // fBm, stone's clouds are in both), and a product of the two lifted the
  // face's mean (a wood board 4 levels at Cavity 1, Bump 0.5). At 0 it is
  // never applied.
  float texCavity = uCavity + matD.x;
  if (texCavity > 0.0 && texKind >= 1 && texKind <= 3) {
    float texHMean = texFade * (
      TEX_CAVITY_MEAN[texKind] + (texKind == 1 ? -0.3 * PROC_VEINS : 0.0)
    );
    diffuseColor.rgb = clamp(
      diffuseColor.rgb
        + texBase * texCavity * matA.w * (tex.h - texHMean),
      0.0,
      1.0
    );
  }
  float texR = tex.r;
  // The height, in the view's units: times the part's own scale (a mini
  // piece's), as the view's derivatives are
  float texHScale = matA.w * TEX_BUMP[texKind]
    * length(dFdx(vViewPosition)) / max(length(dFdx(MAT_POS)), 1e-6);
  // (wood's relief as deep as its pattern is large, so that a Bump tilts it
  // alike at every Scale: its range is finer than its recipe's size, where
  // TEX_BUMP's tilt was set; with the scales apart, by the steepest way they
  // draw it, surfaceAt's relief, so that no way tilts more than one Scale
  // would)
  if (texKind == 2) {
    texHScale /= max(tex.relief, 1e-4);
  }
  float texH = tex.h * texHScale;
  #if TEX_FINE_BUMP
    texDh *= texHScale;
  #else
    texDh = vec2(dFdx(texH), dFdy(texH));
  #endif
  // Whether the look changes between this pixel and a neighbour its
  // derivatives take (a piece's slots, whose looks may differ, meet within
  // its triangles): there the height can step from one look's relief to the
  // other's, and its derivatives would tilt the surface steeply in one
  // pixel, a seam, so the bump is left out there. Where the slots share a
  // look the height goes on smoothly across them, and so does the bump.
  // So too where two rails meet, each its own plank.
  bool texSeam = fwidth(matA.x) + fwidth(matA.z) + fwidth(matA.w)
    + fwidth(matC.x) + fwidth(matC.z) + fwidth(matC.w)
    + fwidth(texRail.w) > 0.0;
`;

// After <normal_fragment_maps>: the bump, but on a seam (taken outside the
// branch, as derivatives must be)
export const TEXTURE_NORMAL = /* glsl */ `
  vec3 texPlainNormal = normal;
  vec3 texBumped = texBump(-vViewPosition, normal, texDh);
  normal = texSeam ? normal : texBumped;
`;

// After <lights_fragment_end>: the relief light (RELIEF_LIGHT), on stone,
// wood and brushed metal only (glass and plain have no relief), by the
// colour before metalness takes the diffuse away, so that metal shows it
// too. It is weighted by how far the surface faces up (n₀·up, none on a
// side or underneath): a side, lit by the lamps at a slant, already shows
// its relief, and lit twice it streaks where the relief is steep (a
// stone's veins). It never takes the light, diffuse and specular, direct
// and indirect together, below none (a metal has no diffuse light: floored
// there, its darker half was lost, and a metal top lightened). At strength
// 0 it is never added.
export const TEXTURE_RELIEF = /* glsl */ `
  if (uReliefLight.w > 0.0 && texKind >= 1 && texKind <= 3) {
    vec3 reliefTo = normalize((viewMatrix * vec4(uReliefLight.xyz, 0.0)).xyz);
    vec3 reliefUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
    vec3 relief = uReliefLight.w
      * max(dot(texPlainNormal, reliefUp), 0.0)
      * (dot(normal, reliefTo) - dot(texPlainNormal, reliefTo))
      * diffuseColor.rgb;
    reflectedLight.directDiffuse += max(
      relief,
      -(reflectedLight.directDiffuse + reflectedLight.indirectDiffuse
        + reflectedLight.directSpecular + reflectedLight.indirectSpecular)
    );
  }
`;

// After <lights_fragment_end>: the sky light (SKY_LIGHT), on every
// textured surface, glass too; at radiance 0 it is never added
export const TEXTURE_SKY = /* glsl */ `
  if (uSky.x > 0.0) {
    vec3 skyUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
    float skyLobe = pow(
      max(dot(reflect(-geometryViewDir, normal), skyUp), 0.0),
      uSky.y
    );
    reflectedLight.indirectSpecular += uSky.x * skyLobe * EnvironmentBRDF(
      normal,
      geometryViewDir,
      material.specularColorBlended,
      material.specularF90,
      material.roughness
    );
    #ifdef USE_CLEARCOAT
      float skyCoatLobe = pow(
        max(dot(reflect(-geometryViewDir, geometryClearcoatNormal), skyUp), 0.0),
        uSky.y
      );
      clearcoatSpecularIndirect += uSky.x * skyCoatLobe * EnvironmentBRDF(
        geometryClearcoatNormal,
        geometryViewDir,
        material.clearcoatF0,
        material.clearcoatF90,
        material.clearcoatRoughness
      );
    #endif
  }
`;

// After <roughnessmap_fragment> and <metalnessmap_fragment>
export const TEXTURE_ROUGHNESS = /* glsl */ `
  roughnessFactor = clamp(matB.x + texR, 0.0, 1.0);
`;
export const TEXTURE_METALNESS = /* glsl */ `
  metalnessFactor = matB.y;
`;

// Specular antialiasing (task 38): Tokuyoshi and Kaplanyan's filter
// ("Improved Geometric Specular Antialiasing", 2019). Where the surface's
// own normal (three.js's nonPerturbedNormal, before the bump) turns across
// a pixel, as on a bevel or a piece's rounded rim, a narrow highlight is
// under a pixel wide and the shader, run once a pixel, catches it on some
// and misses it on others: a broken, dashed line that crawls as the view
// turns (multisampling smooths only the outlines). The filter widens each
// lobe by that turn: the variance SPECULAR_AA_VARIANCE (the paper's σ²,
// 1/2π) times the normal's change across the pixel, squared, both ways,
// added to the lobe's α² (α is three.js's roughness squared), at most
// SPECULAR_AA_MAX (the paper's κ). On a flat face
// the normal does not turn, and nothing changes. three.js widens the base
// lobe by the normal's change already (lights_physical_fragment's
// geometryRoughness, roughly as much), but not the sheen, and the
// clearcoat's widening is lost as TEXTURE_LAYERS sets its roughness: the
// sheen's narrow lobe (SHEEN_ROUGHNESS) on pieces' rims and the clearcoat
// on bevels were the jagged highlights. Each of the three takes the
// filter, the base lobe the wider of three.js's and this.
//
// The sheen's lobe (three.js's Charlie) is not GGX's: near its peak it
// spreads as its α (sheenRoughness squared), not α², so the kernel is
// added to α itself; added to α², as for the others, it widened the sheen
// far more and brightened a sheen-1 bevel's band by some ten levels. A
// wider Charlie lobe also reflects more in all (three.js's IBLSheenBRDF,
// its albedo, rises with roughness), so the sheen's strength is scaled by
// the narrow lobe's albedo over the wide one's, to the power
// SHEEN_AA_ALBEDO. On that bevel (task 38's test), at 1 the band fell some
// six levels under its unfiltered mean, at 0 it rose some seven over (and
// stayed broken), where the scene drawn at twice the resolution lies some
// three over; at 0.5 it keeps its mean within two levels, and the line is
// whole. The pair (the whole kernel on α, the albedo at 0.5) is chosen by
// measurement, not derived: a variance-matched widening would add half the
// kernel to α with the albedo at 1, which measured a little more broken.
//
// Out of scope: the bump and the reliefs (their normal maps), whose own
// aliasing this neither sees (the kernel is from the normal before the
// bump) nor smooths.
export const SPECULAR_AA_VARIANCE = 0.15915494;
export const SPECULAR_AA_MAX = 0.18;
export const SHEEN_AA_ALBEDO = 0.5;

// After <lights_physical_fragment>: the sheen's and the clearcoat's layers,
// where the material has them (pieceMaterial's and surfaceMaterial's
// `layers`), at their strengths (the sheen's to SHEEN_MAX); at 0 each adds
// nothing. Each lobe filtered for specular antialiasing (SPECULAR_AA_*).
export const TEXTURE_LAYERS = /* glsl */ `
  vec3 aaDx = dFdx(nonPerturbedNormal);
  vec3 aaDy = dFdy(nonPerturbedNormal);
  float aaKernel = min(
    2.0 * ${SPECULAR_AA_VARIANCE.toFixed(
      8
    )} * (dot(aaDx, aaDx) + dot(aaDy, aaDy)),
    ${SPECULAR_AA_MAX.toFixed(4)}
  );
  // (a roughness, filtered: its α² widened by the kernel)
  #define AA_ROUGHNESS(r) sqrt(sqrt(min(pow2(pow2(r)) + aaKernel, 1.0)))
  material.roughness = max(
    material.roughness,
    AA_ROUGHNESS(max(roughnessFactor, 0.045))
  );
  #ifdef USE_SHEEN
    // (the kernel added to the Charlie lobe's α, and its strength kept)
    material.sheenRoughness = sqrt(
      min(pow2(uSheenRoughness) + aaKernel, 1.0)
    );
    vec3 aaView = isOrthographic
      ? vec3(0.0, 0.0, 1.0)
      : normalize(vViewPosition);
    material.sheenColor = vec3(matB.z * ${SHEEN_MAX.toFixed(4)}) * pow(
      IBLSheenBRDF(normal, aaView, uSheenRoughness) /
        max(IBLSheenBRDF(normal, aaView, material.sheenRoughness), 1e-4),
      ${SHEEN_AA_ALBEDO.toFixed(4)}
    );
  #endif
  #ifdef USE_CLEARCOAT
    material.clearcoat = matB.w;
    material.clearcoatRoughness = AA_ROUGHNESS(${CLEARCOAT_ROUGHNESS.toFixed(
      4
    )});
  #endif
  #undef AA_ROUGHNESS
`;
