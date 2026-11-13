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

// The stack contact: where a piece rests on another, the lower piece darkens
// in the groove between them, its top face and upper rounded edge under the
// footprint of the piece above, the deeper the darker. The lamps' shadow maps
// can't resolve a gap that thin. How much of the color is taken away at the
// top, and how far down (in squares) it fades to nothing. Settled by eye on
// two 6-high stacks seen from low down.
export const STACK_CONTACT_STRENGTH = 0.6;
export const STACK_CONTACT_REACH = 0.09;

// What can lie on a piece, as the stack contact knows it (STACK_FRAGMENT)
export const STACK_KINDS = { flat: 1, wall: 2, cap: 3 };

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
  mat4 rimModel = modelMatrix;
  #ifdef USE_INSTANCING
    rimModel = rimModel * instanceMatrix;
  #endif
  #ifndef RIM_CYLINDER
    // The room's up in the piece's own coordinates
    vRimUp = vec3(0.0, 1.0, 0.0) * mat3(rimModel);
  #endif
  // Where this is from the middle of the piece's top, in the room: a box's
  // half thickness or a cylinder's height above its origin
  vStackRel = (rimModel * vec4(position, 1.0)).xyz
    - (rimModel * vec4(0.0, uRimSize.y, 0.0, 1.0)).xyz;
`;
// The pieces have no vertex colors: the instance color, when the mesh has
// one, is what lies on each piece (STACK_FRAGMENT), not a color, so
// <color_fragment> is left out
const RIM_FRAGMENT = /* glsl */ `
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

// The stack contact. The instance color holds what lies on the piece: its
// kind (0 for nothing, else STACK_KINDS) and its yaw in the room. Within the
// footprint of that piece, widened by the depth below it (so that from
// straight above, where only what lies outside the footprint shows, nothing
// is darker), the color is darkened by uStackStrength at the top, fading to
// nothing uStackReach below it.
const glslShape = (width, depth, radius) =>
  `vec3(${[width / 2, depth / 2, radius].map((v) => v.toFixed(5)).join(", ")})`;
// Each kind's footprint on what it lies on, before its yaw: half its width
// and depth and its corners' radius (a wall is a flat stood on edge about z)
const STACK_SHAPES = {
  flat: glslShape(FLAT_SIZE, FLAT_SIZE, FLAT_RADIUS),
  wall: glslShape(FLAT_THICKNESS, FLAT_SIZE, FLAT_RADIUS),
  cap: glslShape(CAP_DIAMETER, CAP_DIAMETER, CAP_DIAMETER / 2),
};
const STACK_FRAGMENT = /* glsl */ `
  #ifdef USE_COLOR
    float stackKind = floor(vColor.r + 0.5);
    if (stackKind > 0.5) {
      vec3 stackShape = stackKind < 1.5
        ? ${STACK_SHAPES.flat}
        : stackKind < 2.5 ? ${STACK_SHAPES.wall} : ${STACK_SHAPES.cap};
      // Into the frame of the piece above, turned by its yaw
      float stackCos = cos(vColor.g);
      float stackSin = sin(vColor.g);
      vec2 stackP = vec2(
        vStackRel.x * stackCos - vStackRel.z * stackSin,
        vStackRel.x * stackSin + vStackRel.z * stackCos
      );
      float stackIn = rimInset(abs(stackP), stackShape.xy, stackShape.z);
      float stackGap = max(-vStackRel.y, 0.0);
      float stackSoft = max(fwidth(stackIn), 1e-5);
      float stackUnder = smoothstep(-stackGap, stackSoft, stackIn);
      diffuseColor.rgb *= 1.0 - uStackStrength * stackUnder
        * (1.0 - smoothstep(0.0, max(uStackReach, 1e-5), stackGap));
    }
  #endif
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
    uStackStrength: { value: STACK_CONTACT_STRENGTH },
    uStackReach: { value: STACK_CONTACT_REACH },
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
        varying vec3 vStackRel;
        uniform vec3 uRimSize;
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
        varying vec3 vStackRel;
        #ifndef RIM_CYLINDER
          varying vec3 vRimUp;
        #endif
        uniform vec3 uRimColor;
        uniform vec3 uEdgeColor;
        uniform vec3 uEdgeRim;
        uniform float uRimWidth;
        uniform float uRimOn;
        uniform vec3 uRimSize;
        uniform float uStackStrength;
        uniform float uStackReach;
        ${RIM_HEAD}`
      )
      .replace("#include <color_fragment>", RIM_FRAGMENT + STACK_FRAGMENT);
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

// How dark a piece's stack contact is and how far down it reaches
// (STACK_CONTACT_STRENGTH and STACK_CONTACT_REACH by default)
export function setStackContact(
  material,
  { strength = STACK_CONTACT_STRENGTH, reach = STACK_CONTACT_REACH }
) {
  const { uniforms } = material.userData;
  uniforms.uStackStrength.value = strength;
  uniforms.uStackReach.value = reach;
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
