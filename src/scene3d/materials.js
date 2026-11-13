// three.js: the scene's lit materials. Colors are `#rrggbb` (sRGB), which
// Color.set converts to the renderer's linear space.
import { Color, MeshPhysicalMaterial, Vector3 } from "three";
import {
  CAP_DIAMETER,
  CAP_HEIGHT,
  FLAT_RADIUS,
  FLAT_SIZE,
  FLAT_THICKNESS,
} from "./dimensions";

// How much of three.js's default specular (F0 0.04) a piece keeps
const PIECE_SPECULAR = 0.2;

// How much of it the board, panel, frame and table keep. The lamps' and the
// environment's white reflection is nearly all a black surface shows, so this
// keeps aether's black squares under 8 levels with room to spare. Measured
// from straight above on a 6x6 board at 1280x800 on the GPU, with LIGHT_SCALE
// (lights.js): aether's squares read 7 (40 at full specular, 6 at the default
// tilt) and its grid lines 51-52 for 51; classic's, aaron's, bubbletron's and
// terra's squares, grounds, panel and the frame's top within 6 levels of
// their colors.
const SURFACE_SPECULAR = 0.1;

// The distance from a piece's outline and faces at the middle of a 0.05
// rounded edge (0.05 * (1 - cos 45°)), where the rim begins: a width of 0
// shows none
const RIM_START = 0.0146;

// The rim: in the piece's own coordinates, the fragment's distance inward
// from the piece's outline in plan (a rounded square for flats and walls, a
// circle for capstones) and its distance to the nearer of top and base. Where
// the larger of the two is within the rim's width the surface is the rim
// color, with an edge a pixel soft. So the band keeps its width round the
// corners, as a 2D border does, and runs along the top and bottom edges.
//
// A box-shaped piece is two-toned: its broad faces (its own top and bottom)
// are `color` and `rim`, its four edge faces `edge` and `edgeRim`, blended
// by the surface's normal in the piece's own frame across the rounding
// between them, where the rim band (when its width is above 0) also lies.
const RIM_VERTEX = /* glsl */ `
  #include <begin_vertex>
  vRimPos = position;
  #ifndef RIM_CYLINDER
    vRimNormal = normal;
  #endif
`;
const RIM_FRAGMENT = /* glsl */ `
  #include <color_fragment>
  vec3 rimColor = uRimColor;
  #ifdef RIM_CYLINDER
    // uRimSize: radius, height
    float rimSide = uRimSize.x - length(vRimPos.xz);
    float rimEnds = min(vRimPos.y, uRimSize.y - vRimPos.y);
  #else
    // uRimSize: half the width, half the thickness, the corners' radius
    vec2 rimQ = abs(vRimPos.xz) - (uRimSize.x - uRimSize.z);
    float rimSide = uRimSize.z
      - length(max(rimQ, 0.0)) - min(max(rimQ.x, rimQ.y), 0.0);
    float rimEnds = uRimSize.y - abs(vRimPos.y);
    // 1 on the broad faces, 0 on the edge faces, half-way at 45°
    float rimFace = smoothstep(
      ${Math.cos((3 * Math.PI) / 8).toFixed(4)},
      ${Math.cos(Math.PI / 8).toFixed(4)},
      abs(normalize(vRimNormal).y)
    );
    diffuseColor.rgb = mix(uEdgeColor, diffuseColor.rgb, rimFace);
    rimColor = mix(uEdgeRim, uRimColor, rimFace);
  #endif
  float rimD2 = max(rimSide, rimEnds);
  float rimEdge = ${RIM_START} + uRimWidth;
  float rimSoft = fwidth(rimD2);
  // uRimOn is 0 with the piece borders off: no rim at all, not even on the
  // rounded edge, and the faces keep their two tones
  float rimAmount =
    uRimOn * (1.0 - smoothstep(rimEdge - rimSoft, rimEdge, rimD2));
  diffuseColor.rgb = mix(diffuseColor.rgb, rimColor, rimAmount);
`;

// A piece's material. `shape` is "box" (flats and walls, centered on their
// middle) or "cylinder" (capstones, base at the origin). `edge` and `edgeRim`
// color a box's edge faces, and default to `color` and `rim`; a cylinder is
// one color. Change its colors afterwards with setPieceColors, which needs no
// recompiling.
export function pieceMaterial({
  color,
  rim,
  rimWidth,
  shape,
  edge = color,
  edgeRim = rim,
}) {
  const material = new MeshPhysicalMaterial({ roughness: 0.5, metalness: 0 });
  // A faint specular, so that the lamps' highlight and the environment's
  // reflection, which are white whatever the piece, don't lift a dark color
  // away from the theme's. Settled with LIGHT_SCALE (see lights.js).
  material.specularIntensity = PIECE_SPECULAR;
  const cylinder = shape === "cylinder";
  const uniforms = {
    uRimColor: { value: new Color() },
    uEdgeColor: { value: new Color() },
    uEdgeRim: { value: new Color() },
    uRimWidth: { value: 0 },
    uRimOn: { value: 1 },
    uRimSize: {
      value: cylinder
        ? new Vector3(CAP_DIAMETER / 2, CAP_HEIGHT, 0)
        : new Vector3(FLAT_SIZE / 2, FLAT_THICKNESS / 2, FLAT_RADIUS),
    },
  };
  material.userData.uniforms = uniforms;
  if (cylinder) {
    material.defines = { RIM_CYLINDER: "" };
  }
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vRimPos;
        #ifndef RIM_CYLINDER
          varying vec3 vRimNormal;
        #endif`
      )
      .replace("#include <begin_vertex>", RIM_VERTEX);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vRimPos;
        #ifndef RIM_CYLINDER
          varying vec3 vRimNormal;
        #endif
        uniform vec3 uRimColor;
        uniform vec3 uEdgeColor;
        uniform vec3 uEdgeRim;
        uniform float uRimWidth;
        uniform float uRimOn;
        uniform vec3 uRimSize;`
      )
      .replace("#include <color_fragment>", RIM_FRAGMENT);
  };
  setPieceColors(material, { color, rim, rimWidth, edge, edgeRim });
  return material;
}

// How much of a faded piece shows: the 2.5D board's opacity for the pieces
// buried past the carry limit (Piece.vue)
export const FADED_OPACITY = 0.35;

// The faded twin of a piece's material: see-through, as the 2.5D board's
// faded pieces are. It writes no depth, so that whatever lies behind it
// shows through, and is drawn after the solid pieces, which it depth-tests
// against. It shares the material's colors and uniforms, so that
// setPieceColors and setPieceBorders on the material set it too.
export function fadedPieceMaterial(material) {
  const faded = new MeshPhysicalMaterial({
    roughness: material.roughness,
    metalness: material.metalness,
    transparent: true,
    opacity: FADED_OPACITY,
    depthWrite: false,
  });
  faded.specularIntensity = material.specularIntensity;
  faded.color = material.color;
  faded.userData.uniforms = material.userData.uniforms;
  faded.defines = { ...material.defines };
  faded.onBeforeCompile = material.onBeforeCompile;
  return faded;
}

export function setPieceColors(
  material,
  { color, rim, rimWidth, edge = color, edgeRim = rim }
) {
  const { uniforms } = material.userData;
  material.color.set(color);
  uniforms.uRimColor.value.set(rim);
  uniforms.uEdgeColor.value.set(edge);
  uniforms.uEdgeRim.value.set(edgeRim);
  uniforms.uRimWidth.value = rimWidth;
}

// Whether a piece's material draws its rim (the theme's piece border) at all
export function setPieceBorders(material, on) {
  material.userData.uniforms.uRimOn.value = on ? 1 : 0;
}

// The board, panel, frame and table
export function surfaceMaterial(color, roughness) {
  const material = new MeshPhysicalMaterial({ color, roughness, metalness: 0 });
  material.specularIntensity = SURFACE_SPECULAR;
  return material;
}
