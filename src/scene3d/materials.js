// three.js: the scene's lit materials. Colors are `#rrggbb` (sRGB), which
// Color.set converts to the renderer's linear space.
import {
  Color,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Vector3,
} from "three";
import {
  CAP_DIAMETER,
  CAP_HEIGHT,
  FLAT_RADIUS,
  FLAT_SIZE,
  FLAT_THICKNESS,
} from "./dimensions";

// How much of three.js's default specular (F0 0.04) a piece keeps
const PIECE_SPECULAR = 0.2;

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
const RIM_VERTEX = /* glsl */ `
  #include <begin_vertex>
  vRimPos = position;
`;
const RIM_FRAGMENT = /* glsl */ `
  #include <color_fragment>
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
  #endif
  float rimD2 = max(rimSide, rimEnds);
  float rimEdge = ${RIM_START} + uRimWidth;
  float rimSoft = fwidth(rimD2);
  float rimAmount = 1.0 - smoothstep(rimEdge - rimSoft, rimEdge, rimD2);
  diffuseColor.rgb = mix(diffuseColor.rgb, uRimColor, rimAmount);
`;

// A piece's material. `shape` is "box" (flats and walls, centered on their
// middle) or "cylinder" (capstones, base at the origin). Change its colors
// afterwards with setPieceColors, which needs no recompiling.
export function pieceMaterial({ color, rim, rimWidth, shape }) {
  const material = new MeshPhysicalMaterial({ roughness: 0.5, metalness: 0 });
  // A faint specular, so that the lamps' highlight and the environment's
  // reflection, which are white whatever the piece, don't lift a dark color
  // away from the theme's. Settled with LIGHT_SCALE (see lights.js).
  material.specularIntensity = PIECE_SPECULAR;
  const cylinder = shape === "cylinder";
  const uniforms = {
    uRimColor: { value: new Color() },
    uRimWidth: { value: 0 },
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
      .replace("#include <common>", "#include <common>\nvarying vec3 vRimPos;")
      .replace("#include <begin_vertex>", RIM_VERTEX);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vRimPos;
        uniform vec3 uRimColor;
        uniform float uRimWidth;
        uniform vec3 uRimSize;`
      )
      .replace("#include <color_fragment>", RIM_FRAGMENT);
  };
  setPieceColors(material, { color, rim, rimWidth });
  return material;
}

export function setPieceColors(material, { color, rim, rimWidth }) {
  const { uniforms } = material.userData;
  material.color.set(color);
  uniforms.uRimColor.value.set(rim);
  uniforms.uRimWidth.value = rimWidth;
}

// The board, panel, frame and table
export function surfaceMaterial(color, roughness) {
  return new MeshStandardMaterial({ color, roughness, metalness: 0 });
}
