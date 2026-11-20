// three.js: a material's look in the shaders. A Look (utils/materials.js
// slotLook's) reaches a shader as two vec4 uniforms per slot, set without
// recompiling; the shader picks its slot (MAT_SLOT, which the material
// defines) and applies the texture to the colour, the roughness and
// metalness to three.js's, and sheen and clearcoat to its layers. No texture
// is drawn yet: every texture, as "none", changes nothing.
import { DEFAULTS } from "../utils/materials";

export const TEXTURE_INDEX = { none: 0, stone: 1, wood: 2, metal: 3, glass: 4 };

// Glass's gloss, and how much rougher its frost makes it
export const GLASS_ROUGHNESS = 0.06;
export const GLASS_FROST_ROUGHNESS = 0.45;
export const glassRoughness = (frost) =>
  GLASS_ROUGHNESS + GLASS_FROST_ROUGHNESS * frost;

// The roughness of the sheen's and the clearcoat's layers
export const SHEEN_ROUGHNESS = 0.6;
export const CLEARCOAT_ROUGHNESS = 0.15;

const unit = (value, otherwise) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : otherwise;

// A Look as two vec4s: a = [texture index, pattern, uniqueness, bump],
// b = [roughness, metalness, sheen, clearcoat]. Glass is its gloss and frost
// alone; with `lowGlass`, a glass piece drawn as today's see-through piece,
// in the default piece material. With `surface`, a glass surface (board,
// panel, frame) drawn as today's composite: at the slot's own roughness,
// a = [4, 0, 0, 0], b = [roughness, 0, 0, 0].
export function packMaterial(look, { lowGlass = false, surface = false } = {}) {
  look = look || {};
  if (look.texture === "glass" && surface) {
    return {
      a: [TEXTURE_INDEX.glass, 0, 0, 0],
      b: [unit(look.roughness, DEFAULTS.piece.roughness), 0, 0, 0],
    };
  }
  if (look.texture === "glass") {
    return lowGlass
      ? { a: [0, 0, 0, 0], b: [DEFAULTS.piece.roughness, 0, 0, 0] }
      : {
          a: [TEXTURE_INDEX.glass, 0, 0, 0],
          b: [glassRoughness(unit(look.frost, 0)), 0, 0, 0],
        };
  }
  const piece = DEFAULTS.piece;
  const field = (name) => unit(look[name], piece[name]);
  return {
    a: [
      TEXTURE_INDEX[look.texture] || 0,
      field("pattern"),
      field("uniqueness"),
      field("bump"),
    ],
    b: [
      field("roughness"),
      field("metalness"),
      field("sheen"),
      field("clearcoat"),
    ],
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

// The uniforms, three slots of each, and the textures: each gives, at a
// point, its colour's zero-mean change d (the colour times 1 + d), its
// height h (for the bump) and its roughness's change r. Texture 0 (none) is
// the only one here: d = h = r = 0.
export const TEXTURE_HEAD = /* glsl */ `
  uniform vec4 uMatA[3];
  uniform vec4 uMatB[3];
  varying float vMatSeed;
  void textureAt(vec4 matA, float seed, out float d, out float h, out float r) {
    d = 0.0;
    h = 0.0;
    r = 0.0;
  }
`;

// The slot's material (MAT_SLOT, an int the material defines) and its
// texture on diffuseColor
export const TEXTURE_FRAGMENT = /* glsl */ `
  vec4 matA = uMatA[MAT_SLOT];
  vec4 matB = uMatB[MAT_SLOT];
  float texD;
  float texH;
  float texR;
  textureAt(matA, vMatSeed, texD, texH, texR);
  diffuseColor.rgb *= 1.0 + texD;
`;

// After <roughnessmap_fragment> and <metalnessmap_fragment>
export const TEXTURE_ROUGHNESS = /* glsl */ `
  roughnessFactor = clamp(matB.x + texR, 0.0, 1.0);
`;
export const TEXTURE_METALNESS = /* glsl */ `
  metalnessFactor = matB.y;
`;

// After <lights_physical_fragment>: the sheen's and the clearcoat's layers,
// where the material has them (pieceMaterial's and surfaceMaterial's
// `layers`), at their strengths; at 0 each adds nothing
export const TEXTURE_LAYERS = /* glsl */ `
  #ifdef USE_SHEEN
    material.sheenColor = vec3(matB.z);
    material.sheenRoughness = ${SHEEN_ROUGHNESS.toFixed(4)};
  #endif
  #ifdef USE_CLEARCOAT
    material.clearcoat = matB.w;
    material.clearcoatRoughness = ${CLEARCOAT_ROUGHNESS.toFixed(4)};
  #endif
`;
