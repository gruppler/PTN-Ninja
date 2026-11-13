// three.js: the scene's lit materials. Colors are `#rrggbb` (sRGB), which
// Color.set converts to the renderer's linear space.
import { Color, MeshPhysicalMaterial, Vector3 } from "three";
import {
  CAP_DIAMETER,
  CAP_HEIGHT,
  CAP_RADIUS,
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

// The rim (the theme's piece border) is drawn as the 2D board draws its
// border, as seen along the axis of the piece that points up in the room
// (a flat's top, a wall's edge, a capstone's top): a band `uRimWidth` wide
// inward from the piece's outline in plan, so from straight above its inner
// outline is 2D's, and its inner corners have 2D's radius, the outer one less
// the width (as CSS draws a border's inner corners). The band lies on the
// rounded edge (and past it, for a width above the rounding).
//
// In the piece's own coordinates every surface point is near one or more
// pairs of faces: within the rounding's radius of them. Near the up pair
// (that cap: the faces and their rounded edges), the band is measured in the
// up axis's plan; else, near a box's broad faces, in their plan (so a wall's
// broad faces, seen face on, have the same border); else in the plan of the
// face it is on. A capstone is a cylinder: its top's cap, then its side.
//
// A box-shaped piece is two-toned: its broad faces (its own top and bottom)
// are `color` and `rim`, its four edge faces `edge` and `edgeRim`; each
// colors the cap it decides, its rounded edges included, so that from above
// a piece is one color inside its border, as in 2D.
const RIM_HEAD = /* glsl */ `
  // 1 below edge, 0 past it, over a pixel
  float rimUnder(float d, float edge) {
    float soft = max(fwidth(d), 1e-5);
    return 1.0 - smoothstep(edge - soft, edge, d);
  }
  // How far p (made positive) is inward from the outline of a rounded
  // rectangle of half sizes size and corner radius radius
  float rimInset(vec2 p, vec2 size, float radius) {
    vec2 q = p - (size - radius);
    return radius - length(max(q, 0.0)) - min(max(q.x, q.y), 0.0);
  }
`;
const RIM_VERTEX = /* glsl */ `
  #include <begin_vertex>
  vRimPos = position;
  #ifndef RIM_CYLINDER
    // The room's up in the piece's own coordinates
    mat3 rimFrame = mat3(modelMatrix);
    #ifdef USE_INSTANCING
      rimFrame = rimFrame * mat3(instanceMatrix);
    #endif
    vRimUp = vec3(0.0, 1.0, 0.0) * rimFrame;
  #endif
`;
const RIM_FRAGMENT = /* glsl */ `
  #include <color_fragment>
  float rimBand;
  #ifdef RIM_CYLINDER
    // uRimSize: radius, height, the top's rounding
    float rimTop = uRimSize.y - vRimPos.y;
    float rimInTop = rimUnder(rimTop, uRimSize.z);
    rimBand = mix(
      rimUnder(min(vRimPos.y, rimTop), uRimWidth),
      rimUnder(uRimSize.x - length(vRimPos.xz), uRimWidth),
      rimInTop
    );
    vec3 rimColor = uRimColor;
  #else
    // uRimSize: half the width, half the thickness, the corners' radius
    vec3 rimHalf = uRimSize.xyx;
    float rimRadius = uRimSize.z;
    vec3 rimA = abs(vRimPos);
    // Distances to each pair of faces, and inward from the outline of the
    // plan along each axis
    vec3 rimE = rimHalf - rimA;
    vec3 rimD = vec3(
      rimInset(rimA.yz, rimHalf.yz, rimRadius),
      rimInset(rimA.xz, rimHalf.xz, rimRadius),
      rimInset(rimA.xy, rimHalf.xy, rimRadius)
    );
    vec3 rimUp = abs(vRimUp);
    vec3 rimU = rimUp.y >= max(rimUp.x, rimUp.z)
      ? vec3(0.0, 1.0, 0.0)
      : rimUp.x >= rimUp.z ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0);
    vec3 rimF = rimE.y <= min(rimE.x, rimE.z)
      ? vec3(0.0, 1.0, 0.0)
      : rimE.x <= rimE.z ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0);
    float rimInU = rimUnder(dot(rimE, rimU), rimRadius);
    float rimInY = (1.0 - rimInU) * rimUnder(rimE.y, rimRadius);
    float rimInF = 1.0 - rimInU - rimInY;
    rimBand = rimInU * rimUnder(dot(rimD, rimU), uRimWidth)
      + rimInY * rimUnder(rimD.y, uRimWidth)
      + rimInF * rimUnder(dot(rimD, rimF), uRimWidth);
    // 1 where the broad faces' colors are, 0 where the edge faces' are
    float rimFace = rimInU * rimU.y + rimInY + rimInF * rimF.y;
    diffuseColor.rgb = mix(uEdgeColor, diffuseColor.rgb, rimFace);
    vec3 rimColor = mix(uEdgeRim, uRimColor, rimFace);
  #endif
  // uRimOn is 0 with the piece borders off, and a width of 0 draws none
  float rimAmount = uRimOn * step(1e-6, uRimWidth) * rimBand;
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
        ? new Vector3(CAP_DIAMETER / 2, CAP_HEIGHT, CAP_RADIUS)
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
          varying vec3 vRimUp;
        #endif`
      )
      .replace("#include <begin_vertex>", RIM_VERTEX);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vRimPos;
        #ifndef RIM_CYLINDER
          varying vec3 vRimUp;
        #endif
        uniform vec3 uRimColor;
        uniform vec3 uEdgeColor;
        uniform vec3 uEdgeRim;
        uniform float uRimWidth;
        uniform float uRimOn;
        uniform vec3 uRimSize;
        ${RIM_HEAD}`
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
