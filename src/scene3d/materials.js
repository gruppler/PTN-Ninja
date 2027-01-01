// three.js: the scene's lit materials. Colors are `#rrggbb` (sRGB), which
// Color.set converts to the renderer's linear space.
import {
  BufferGeometry,
  Color,
  DoubleSide,
  MeshDepthMaterial,
  MeshPhysicalMaterial,
  ShaderChunk,
  Vector2,
  Vector3,
  Vector4,
} from "three";
import { litShader } from "./lights";
import { DEFAULTS } from "../utils/materials";
import {
  GLASS_FROST_COVER,
  GLASS_FROST_ROUGHNESS,
  GLASS_FROST_WHITE,
  GLASS_ROUGHNESS,
  GROUP_SCALE,
  FINE_BUMP,
  OCTAVES,
  RECIPES,
  TEXTURE_FRAGMENT,
  TEXTURE_HEAD,
  TEXTURE_INDEX,
  TEXTURE_LAYERS,
  TEXTURE_METALNESS,
  TEXTURE_NORMAL,
  TEXTURE_RELIEF,
  TEXTURE_SKY,
  TEXTURE_ROUGHNESS,
  RELIEF_AZIMUTH,
  RELIEF_ELEVATION,
  RELIEF_LIGHT,
  CAVITY,
  SHEEN_ROUGHNESS,
  SKY_FOCUS,
  SKY_LIGHT,
  WOOD_CONTRAST_MAX,
  WOOD_SHADE,
  afterChunk,
  packMaterial,
  noiseSpan,
  reliefDirection,
  replaceChunk,
  veinsMean,
} from "./textures";
import {
  CAP_DIAMETER,
  CAP_FOOT,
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
// near the footprint of the piece on it: under it, in the groove between
// them, the deeper the darker, and on its top face around a narrower piece
// (a wall or a capstone), the further the lighter, as the board's contact
// shade does round a piece on the board. The lamps' shadow maps can't
// resolve a gap that thin. How much of the color is taken away at the
// footprint, and how far from it (in squares) it fades to nothing. Craig's
// tuning, on two 6-high stacks seen from low down (feather 2026-11-25).
export const STACK_CONTACT_STRENGTH = 1;
export const STACK_CONTACT_REACH = 0.03;
// How wide the soft ramp at its outer boundary is, inward from it: 0 is a
// hard edge; the reach, a ramp from the footprint; wider, one that starts
// under it
export const STACK_CONTACT_FEATHER = 0.04;
// How the stack contact changes the farther below the piece on it the
// darkened point lies (Craig, 2026-11-30: "Stack contact shadows should get
// more blurry the farther they get from the obstruction"; fix round 1:
// "something like 10"). On the lower piece's top, where the piece rests,
// nothing changes: tight and dark, as before. Below it, where the contact
// runs into the groove, or wraps over the lower piece's rounded edge and
// down its side under an overhang, by the depth's share g = d² / (d² + reach²), which
// starts at 0 with no slope and nears 1 well below:
// - Softening: its ramp grows by this many times its width, g of it, half
//   inward and half outward; and the overhang's ease under the upper piece's
//   outline (STACK_OVER_SOFT) widens by the same factor, 1 + this × g, so
//   that the whole outline of the dark softens, its sides as well as its
//   lower edge. At 0, everything is as before task 27.
// - Fading: its strength falls by STACK_CONTACT_FADE of itself, g of it.
// - Bounded: the ramp's outward half is eased under a ceiling, how far past
//   the reach the shade may go: STACK_CONTACT_SPILL, plus STACK_SPILL_OVER
//   times the lip of the piece on it here: how far its reach
//   (STACK_FOOTPRINTS) lies past its own outline (STACK_OUTLINES), where
//   that overhangs the lower piece (before the overhang's ease under its
//   outline, so that the shade spreads on round the lower piece's edge
//   past where the overhang's own dark ends). Only a capstone has a lip,
//   its chamfered base's; a flat's or a wall's reach is its outline, so a
//   flat or a wall set off its stack sideways (Stacking) overhangs with no
//   lip, and its dark goes down the side as far as the overhang carries it
//   (as before task 27), and no further. On the lower piece's top, where
//   the depth is 0, the spill is not reached. So the flats of a stack,
//   squarely stacked or askew, keep their dark within today's reach,
//   lighter and softer, and grow no stripe down each piece's side; under a
//   capstone's overhang it spreads further down, faint.
// (A test pins it: the edge's 10-90% width down a flat's rounded edge under
// a capstone against on its top, and how far each joint's dark reaches.)
export const STACK_CONTACT_SOFTEN = 10;
export const STACK_CONTACT_FADE = 0.5;
// (0.005 and 3: at Stacking 1 a joint of flats reaches 0.036 at most, 0.058
// before task 27; a capstone's overhang on a flat 0.05)
const STACK_CONTACT_SPILL = 0.005;
const STACK_SPILL_OVER = 3;

// How wide the band a border of Edge (a flat's material's: utils/
// materials.js BORDERS) adds to a flat's narrow faces is, as a share of the
// ring's width: the tuning panel's edgeBand. A capstone has no Edge. pieceMaterial's `edgeBand` is the uniform holding it, which
// every piece material of a scene shares.
export const EDGE_BAND = 0.05;

// What can lie on a piece, as the stack contact knows it (STACK_FRAGMENT)
export const STACK_KINDS = { flat: 1, wall: 2, cap: 3 };

// The rim (the theme's piece border). A flat and a wall are one object, a
// flat stood on its edge, with one pattern. The border is the rim of each of
// its two broad faces, as the 2D board draws its border seen face on: a band
// `uRimWidth` wide inward from the outline in their plan, so that a flat from
// straight above has 2D's inner outline, and inner corners of 2D's radius,
// the outer one less the width (as CSS draws a border's inner corners). It
// lies on the rounding of the broad face and goes no further than the
// rounding goes (or onto the face, for a width above the rounding): the four
// narrow faces between are the edge color. A capstone is a cylinder: the band
// on the rim of its top seen from above, and one at its base (its base's
// disc and the band of its side `uRimWidth` up from it).
//
// That is a border of "ring" (uRimOn 1: utils/materials.js BORDERS, the
// piece's material's). "edge" (uRimOn 2) draws a band along every edge of a
// flat or wall, on each face that meets there. On a
// box, the ring as it is (which already lies on the rounding of the edges
// round the broad faces, where seen from the side it shows as a band too),
// and on the narrow faces, past the broad faces' rounding, a thinner band
// from where each rounding meets the face: `uEdgeBand` times the ring's
// width, no more than a third of a flat's narrow face, and faded rather
// than drawn thinner than a pixel. At a narrow face's ends, the band is as
// wide, seen face on, as the border along its long edges is (the ring's
// part of the rounding and the thinner band): it lies across the rounding
// to the next narrow face, from each face's side of it, so that it runs on
// round the corner. From straight above a flat, the narrow faces are out of
// sight: Edge is Ring. A capstone has no Edge: it draws Ring. Each lies in
// the piece's own frame, and is drawn with the border's slot, as the ring
// is.
//
// A box-shaped piece is two-toned: its broad faces are `color`, its narrow
// faces `edge`, blended across the outer half of the rounding between them,
// where the border lies when it is drawn; the border is `rim`.
//
// The shader draws these edges itself, once a pixel, so multisampling,
// which smooths only outlines, never reaches them. On an opaque piece the
// border fades straight across RIM_SOFT pixels up to its edge: over one
// pixel, and eased (smoothstep), a long, nearly level edge of a metal
// border (Atelune's gold) showed as stairs, its one blended pixel a row
// lighter or darker than both sides as it hopped from row to row. A
// see-through piece's border keeps the one eased pixel: wider, it hides
// more of the far side seen through the piece, and changes more at once
// as the piece moves.
const RIM_SOFT = 1.5;
const RIM_HEAD = /* glsl */ `
  // 1 on an opaque piece, 0 on a see-through one (setPieceColors)
  float rimWide() {
    return step(1.0, min(min(uFaceAlpha, uEdgeAlpha), uRimAlpha));
  }
  // A fade at t, 0 at its far end and 1 at its near one: straight on an
  // opaque piece, eased on a see-through one
  float rimFade(float t) {
    t = clamp(t, 0.0, 1.0);
    return mix(t * t * (3.0 - 2.0 * t), t, rimWide());
  }
  // How many units of d a fade spans: RIM_SOFT pixels, or one
  float rimSoft(float d) {
    return max(mix(1.0, ${RIM_SOFT.toFixed(2)}, rimWide()) * fwidth(d), 1e-5);
  }
  // 1 below edge, 0 past it, fading across the rimSoft before it
  float rimUnder(float d, float edge) {
    return rimFade((edge - d) / rimSoft(d));
  }
  // 1 below 0, and a band from 0 to width: as rimUnder, but no thinner
  // than its fade, and as much fainter as it is thinner than that
  float rimThin(float d, float width) {
    float soft = rimSoft(d);
    float wide = max(width, soft);
    float cover = min(width / soft, 1.0);
    return rimFade((wide - d) / soft)
      * mix(1.0, cover, smoothstep(-soft, 0.0, d));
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
  vMatNormal = normal;
  // The piece's seed, for its texture (aPiece, instancedGeometry's)
  vMatSeed = aPiece.x;
  mat4 rimModel = modelMatrix;
  #ifdef USE_INSTANCING
    rimModel = rimModel * instanceMatrix;
  #endif
  // Where this is from the middle of the piece's top, in the room: a box's
  // half thickness or a cylinder's height above its origin
  vStackRel = (rimModel * vec4(position, 1.0)).xyz
    - (rimModel * vec4(0.0, uRimSize.y, 0.0, 1.0)).xyz;
  // How far what lies on it is off its middle, in the room
  vStackOff = aPiece.yz;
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
    // On the side, up from its base (a capstone has no Edge: Ring alone)
    rimBand = mix(
      rimThin(min(vRimPos.y, rimTop), uRimWidth),
      rimThin(uRimSize.x - length(vRimPos.xz), uRimWidth),
      rimInTop
    );
    // 1 on the top's disc and the base, the faces, 0 on the round wall
    // and the top's rounding, its side
    float rimFace = max(
      1.0 - smoothstep(0.5 * uRimSize.z, uRimSize.z, rimTop),
      step(vRimPos.y, 1e-4)
    );
    diffuseColor.rgb = mix(uEdgeColor, diffuseColor.rgb, rimFace);
    vec3 rimColor = uRimColor;
    float pieceAlpha = mix(uEdgeAlpha, uFaceAlpha, rimFace);
  #else
    // uRimSize: half the width, half the thickness, the corners' radius
    // (1 with a border of Edge, 0 with Ring or None)
    float rimEdge = step(1.5, uRimOn);
    float rimRadius = uRimSize.z;
    vec3 rimA = abs(vRimPos);
    // How far from the nearer broad face's plane, and inward from the
    // outline in that plane
    float rimE = uRimSize.y - rimA.y;
    float rimD = rimInset(rimA.xz, uRimSize.xx, rimRadius);
    rimBand = rimUnder(rimE, rimRadius) * rimThin(rimD, uRimWidth);
    // With Edge, the thinner band, no more than a third of a flat's narrow
    // face (between its roundings); and how far the ring's part of the
    // broad faces' rounding reaches down a narrow face, seen face on
    float rimEdgeWidth = min(
      uEdgeBand * uRimWidth,
      (uRimSize.y - rimRadius) * 2.0 / 3.0
    );
    float rimOut = 1.0 - min(uRimWidth / rimRadius, 1.0);
    float rimRise = rimRadius * sqrt(max(1.0 - rimOut * rimOut, 0.0));
    // With Edge, on the narrow faces: the thinner band past the broad faces'
    // rounding, from where it ends; and at each end, a band as wide, seen
    // face on, as that and the ring's part of the rounding together, in from
    // the outline (on a narrow face or the rounding to the next, the nearer
    // of the two narrow faces' outlines is the one it is seen from)
    float rimSide = max(
      rimThin(rimE - rimRadius, rimEdgeWidth),
      rimUnder(uRimSize.x - min(rimA.x, rimA.z), rimRise + rimEdgeWidth)
    );
    // On the broad faces' rounding, only where the ring lies (so that,
    // from straight above, it is the ring): it fills the ring's own
    // softening there, where the narrow face shows edge on, and the two
    // meet with no seam
    rimSide *= mix(rimThin(rimD, uRimWidth), 1.0, step(rimRadius, rimE));
    rimBand = max(rimBand, rimEdge * rimSide);
    // 1 where the broad faces' color is, 0 where the edge's
    float rimFace = 1.0 - smoothstep(0.5 * rimRadius, rimRadius, rimE);
    diffuseColor.rgb = mix(uEdgeColor, diffuseColor.rgb, rimFace);
    vec3 rimColor = uRimColor;
    float pieceAlpha = mix(uEdgeAlpha, uFaceAlpha, rimFace);
  #endif
  // The inside of a see-through piece's sides (innerSideMaterial): its
  // faces are left to the piece itself
  #ifdef INNER_SIDE
    if (rimFace > 0.5) discard;
  #endif
  // uRimOn is 0 with a border of None, and a width of 0 draws none
  float rimAmount = step(0.5, uRimOn) * step(1e-6, uRimWidth) * rimBand;
  diffuseColor.rgb = mix(diffuseColor.rgb, rimColor, rimAmount);
  // How much of what is behind shows through: none, but for a see-through
  // material, each part as its colour's alpha has it, times the material's
  // opacity (a faded piece's)
  diffuseColor.a *= mix(pieceAlpha, uRimAlpha, rimAmount);
`;

// The stack contact. The instance color holds what lies on the piece: its
// kind (0 for nothing, else STACK_KINDS), less STACK_SOLID times how
// see-through it is (1 less its fill's alpha: 0 for an opaque piece, whose
// contact is whole), its yaw in the room and its scale
// (0 for 1: a mini piece's, layout.MINI_SCALE, which scales its footprint
// and the contact's reach alike). The color
// is darkened by uStackStrength at that piece's footprint, where it rests,
// fading to nothing uStackReach away from it, over the last uStackFeather of
// that (softer and fainter below it: uStackSoften, uStackFade), measured
// in the room: across
// the top face beyond the footprint, and down the rounded edge below it.
// Each kind's outline on what it lies on, before its yaw: its width, depth
// and corners' radius (a wall is a flat stood on edge about z). Across the
// lower piece's top the stack contact is measured from it.
export const STACK_OUTLINES = {
  flat: { width: FLAT_SIZE, depth: FLAT_SIZE, radius: FLAT_RADIUS },
  wall: { width: FLAT_THICKNESS, depth: FLAT_SIZE, radius: FLAT_RADIUS },
  cap: { width: CAP_DIAMETER, depth: CAP_DIAMETER, radius: CAP_DIAMETER / 2 },
};
// And how far each reaches out over the lower piece's rounded edge, for
// the overhang (STACK_FRAGMENT): the outline lying FLAT_RADIUS past where
// the piece touches. A flat's and a wall's is their own outline, whose
// edges are rounded by FLAT_RADIUS; a capstone's base touches CAP_FOOT
// inside its outline, so its reach is grown to match: under it the dark goes
// as far down the lower piece's rounded edge as under a wall's rounded foot
// (most of a wall's dark lies under that rounding, seen from low down; a
// capstone's chamfer hides next to none). From above it changes nothing:
// it acts only under the outline, which the piece itself hides.
const CAP_STACK_REACH = CAP_DIAMETER / 2 - CAP_FOOT + FLAT_RADIUS;
export const STACK_FOOTPRINTS = {
  ...STACK_OUTLINES,
  cap: {
    width: 2 * CAP_STACK_REACH,
    depth: 2 * CAP_STACK_REACH,
    radius: CAP_STACK_REACH,
  },
};
const glslShape = ({ width, depth, radius }) =>
  `vec3(${[width / 2, depth / 2, radius].map((v) => v.toFixed(5)).join(", ")})`;
const STACK_SHAPES = {
  flat: glslShape(STACK_OUTLINES.flat),
  wall: glslShape(STACK_OUTLINES.wall),
  cap: glslShape(STACK_OUTLINES.cap),
};
const STACK_REACHES = {
  flat: glslShape(STACK_FOOTPRINTS.flat),
  wall: glslShape(STACK_FOOTPRINTS.wall),
  cap: glslShape(STACK_FOOTPRINTS.cap),
};
export const STACK_SOLID = 0.45;
// How wide the start of an overhang is eased over, in squares (a fifth of
// a flat's rounding: small enough that the overhang a capstone makes,
// FLAT_RADIUS - CAP_FOOT, still reaches well down a flat's rounded edge;
// wide enough that no crease shows where an overhang begins)
const STACK_OVER_SOFT = FLAT_RADIUS / 5;
// How far an overhang reaches, from x, how far the footprint lies past the
// piece's own outline: none where it doesn't (x at or below 0), and with no
// crease where it begins: x²/(4 soft) up to 2 soft, then x less soft
const STACK_HEAD = /* glsl */ `
  float stackReachOver(float x, float soft) {
    return x <= 0.0 ? 0.0 : x < 2.0 * soft ? x * x / (4.0 * soft) : x - soft;
  }
`;
const STACK_FRAGMENT = /* glsl */ `
  // How much of the light it reflects the stack contact leaves this point:
  // its colour here, its shine after the lights (STACK_SHINE)
  float stackShade = 1.0;
  #ifdef USE_COLOR
    float stackKind = floor(vColor.r + 0.5);
    if (stackKind > 0.5) {
      // As dark as the piece on it is solid
      float stackSolid = 1.0 - (stackKind - vColor.r) / ${STACK_SOLID.toFixed(
        2
      )};
      float stackScale = vColor.b > 0.0 ? vColor.b : 1.0;
      vec3 stackShape = stackScale * (stackKind < 1.5
        ? ${STACK_SHAPES.flat}
        : stackKind < 2.5 ? ${STACK_SHAPES.wall} : ${STACK_SHAPES.cap});
      vec3 stackReachShape = stackScale * (stackKind < 1.5
        ? ${STACK_REACHES.flat}
        : stackKind < 2.5 ? ${STACK_REACHES.wall} : ${STACK_REACHES.cap});
      // Into the frame of the piece above: moved to its middle (aPiece.yz,
      // where it lies off this one's), then turned by its yaw
      vec2 stackRel = vStackRel.xz - vStackOff;
      float stackCos = cos(vColor.g);
      float stackSin = sin(vColor.g);
      vec2 stackP = vec2(
        stackRel.x * stackCos - stackRel.y * stackSin,
        stackRel.x * stackSin + stackRel.y * stackCos
      );
      // How far inside its outline in plan (outside, negative), and below
      // it
      float stackIn = rimInset(abs(stackP), stackShape.xy, stackShape.z);
      float stackGap = max(-vStackRel.y, 0.0);
      // How far its reach (STACK_FOOTPRINTS) lies out past this piece's
      // own outline, here: an overhang, where the piece on it sits off it
      // or is wider (none for a flat squarely on a flat). Under its outline
      // the dark goes as much deeper, down the rounded edge and the side;
      // eased in under the outline, so that none of it shows beyond it.
      // (This piece's own outline: a capstone's is a circle, where one
      // stands on another in the reserve. A wall is read here as if it
      // lay flat, wrongly while it stands, when nothing lies on it but a
      // capstone flattening it, whose contact is then faint: standOf.)
      #ifdef RIM_CYLINDER
        float stackOwn = uRimSize.x - length(vRimPos.xz);
      #else
        float stackOwn = rimInset(abs(vRimPos.xz), uRimSize.xx, uRimSize.z);
      #endif
      float stackSoft = ${STACK_OVER_SOFT.toFixed(4)} * stackScale;
      float stackReach = uStackReach * stackScale;
      // How deep below the piece on it this point lies, as a share
      // (STACK_CONTACT_SOFTEN): 0 on the lower piece's top, nearing 1 well
      // below it (and 0, not NaN, at a reach of 0 on the top)
      float stackDeep = min(
        stackGap * stackGap
          / max(stackGap * stackGap + stackReach * stackReach, 1e-4),
        1.0
      );
      float stackWiden = 1.0 + uStackSoften * stackDeep;
      // How far the piece on it overhangs here, before its ease
      float stackReachIn =
        rimInset(abs(stackP), stackReachShape.xy, stackReachShape.z);
      float stackOverRaw = stackReachOver(
        stackReachIn - stackOwn * stackScale,
        stackSoft
      );
      // (from a pixel in, so that a pixel the outline crosses, shaded at
      // its middle, takes none either; wider the deeper it lies)
      float stackPixel = fwidth(stackIn);
      float stackOver = uStackOverhang
        * smoothstep(stackPixel, stackPixel + stackSoft * stackWiden, stackIn)
        * stackOverRaw;
      float stackDistance = length(vec2(
        max(-stackIn, 0.0),
        max(stackGap - stackOver, 0.0)
      ));
      float stackRamp = max(
        uStackFeather * stackScale,
        fwidth(stackDistance) + 1e-5
      );
      // The ramp wider the deeper this point lies, about the middle it has
      // at the top; its outward half eased under a ceiling, the spill
      // (STACK_CONTACT_SOFTEN)
      float stackGrow = 0.5 * stackRamp * (stackWiden - 1.0);
      // (only the overhang its reach makes past its own outline, the lip of
      // its base past where it touches: a capstone's chamfer; none for a
      // flat or a wall, whose reach is their outline, set off sideways or
      // not: STACK_SPILL_OVER)
      float stackLip = max(stackReachIn - stackIn, 0.0);
      float stackSpill = stackScale * ${STACK_CONTACT_SPILL.toFixed(4)}
        + ${STACK_SPILL_OVER.toFixed(4)} * min(stackOverRaw, stackLip);
      stackShade = 1.0 - uStackStrength * stackSolid
        * (1.0 - uStackFade * stackDeep)
        * (1.0 - smoothstep(
          stackReach - stackRamp - stackGrow,
          stackReach + stackSpill * (1.0 - exp(-stackGrow / stackSpill)),
          stackDistance
        ));
      diffuseColor.rgb *= stackShade;
    }
  #endif
`;
// After the lights: the stack contact takes the shine as it takes the
// colour, by the same share (stackShade, STACK_FRAGMENT): a surface hidden
// from the light by the piece on it reflects neither the lamps nor the
// room. Every specular term three.js adds up is here, before it is
// composed: the base layer's lamps and room, the clearcoat's and the
// sheen's (glass composes from the same, glass.js). Where nothing lies
// near, stackShade is 1 and nothing changes.
const STACK_SHINE = /* glsl */ `
  reflectedLight.directSpecular *= stackShade;
  reflectedLight.indirectSpecular *= stackShade;
  #ifdef USE_CLEARCOAT
    clearcoatSpecularDirect *= stackShade;
    clearcoatSpecularIndirect *= stackShade;
  #endif
  #ifdef USE_SHEEN
    sheenSpecularDirect *= stackShade;
    sheenSpecularIndirect *= stackShade;
  #endif
`;

// A glass slot (textures.js packMaterial's, at Medium and High) of a
// material not drawn as glass (glass.js): a faded piece's. Drawn as Low draws
// it, as today's see-through piece: its frost (from its roughness,
// glassRoughness) whitening its colour and raising its alpha as looks.js
// lowFrost does, at the default piece roughness.
const LOW_GLASS_FRAGMENT = /* glsl */ `
  #if !defined(GLASS_FAKE) && !defined(GLASS_SCREEN)
    if (texKind == ${TEXTURE_INDEX.glass}) {
      float lowFrost = clamp((matB.x - ${GLASS_ROUGHNESS.toFixed(
        4
      )}) / ${GLASS_FROST_ROUGHNESS.toFixed(4)}, 0.0, 1.0);
      float lowAlpha = clamp(mix(pieceAlpha, uRimAlpha, rimAmount), 0.0, 1.0);
      float lowK = (1.0 - lowAlpha) * lowFrost;
      diffuseColor.rgb = sRGBTransferEOTF(vec4(mix(
        sRGBTransferOETF(vec4(diffuseColor.rgb, 1.0)).rgb,
        vec3(1.0),
        ${GLASS_FROST_WHITE.toFixed(4)} * lowK
      ), 1.0)).rgb;
      diffuseColor.a *= lowAlpha > 0.0
        ? (lowAlpha + ${GLASS_FROST_COVER.toFixed(4)} * lowK) / lowAlpha
        : 1.0;
      matB = vec4(${DEFAULTS.piece.roughness.toFixed(4)}, 0.0, 0.0, 0.0);
    }
  #endif
`;

// The tuning panel's prototypes of how a textured material draws its
// relief (task 21), at their defaults, which change nothing but the relief
// light's (on since task 35): one set, which every textured material of a
// scene shares (pieceMaterial's and surfaceMaterial's `look`), so that
// setLookTuning sets them all at once.
// The relief light (textures.js RELIEF_LIGHT): its direction in the room
// (toward it) and its strength. The cavity's strength (CAVITY). The sheen
// layer's roughness (SHEEN_ROUGHNESS). And, not a prototype but live,
// wood's light and dark as a share of its colour variation and its colour
// variation at Contrast 1 (textures.js WOOD_SHADE, WOOD_CONTRAST_MAX).
// The sky light's radiance and how tight its lobe is (SKY_LIGHT,
// SKY_FOCUS: a prototype again).
export function lookTuning() {
  return {
    uReliefLight: {
      value: new Vector4(
        ...reliefDirection(RELIEF_ELEVATION, RELIEF_AZIMUTH),
        RELIEF_LIGHT
      ),
    },
    uCavity: { value: CAVITY },
    uSheenRoughness: { value: SHEEN_ROUGHNESS },
    uWood: { value: new Vector2(WOOD_SHADE, WOOD_CONTRAST_MAX) },
    uSky: { value: new Vector2(SKY_LIGHT, SKY_FOCUS) },
    // How plain every material is drawn, from 0 (as it is) to 1 (matte
    // paint, as the 2D and 2.5D boards': scene.js setPlain)
    uMatPlain: { value: 0 },
  };
}
export function setLookTuning(
  look,
  {
    reliefLight = RELIEF_LIGHT,
    reliefElevation = RELIEF_ELEVATION,
    reliefAzimuth = RELIEF_AZIMUTH,
    cavity = CAVITY,
    sheenRoughness = SHEEN_ROUGHNESS,
    woodShade = WOOD_SHADE,
    woodContrastMax = WOOD_CONTRAST_MAX,
    skyLight = SKY_LIGHT,
    skyFocus = SKY_FOCUS,
  }
) {
  look.uReliefLight.value.set(
    ...reliefDirection(reliefElevation, reliefAzimuth),
    reliefLight
  );
  look.uCavity.value = cavity;
  look.uSheenRoughness.value = sheenRoughness;
  look.uWood.value.set(woodShade, woodContrastMax);
  look.uSky.value.set(skyLight, skyFocus);
}

// The uniforms of a material's three slots (TEXTURE_HEAD), each the default
// piece material until set (setPieceMaterials, setSurfaceMaterials), and
// the scene's `look` (lookTuning)
const materialUniforms = (roughness, look) => {
  const { a, b, c, d } = packMaterial(
    roughness === undefined ? {} : { roughness }
  );
  const slots = (values) =>
    [0, 1, 2].map(() => new Vector4().fromArray(values));
  return {
    uMatA: { value: slots(a) },
    uMatB: { value: slots(b) },
    uMatC: { value: slots(c) },
    uMatD: { value: slots(d) },
    // How strongly its pattern shows (TEXTURE_FRAGMENT): 1, but for the
    // squares' through a flip (scene.js colorSquares)
    uMatFade: { value: 1 },
    ...look,
  };
};

// Writes Looks into a material's slots
const setSlots = (material, looks, options) => {
  const { uMatA, uMatB, uMatC, uMatD } = material.userData.uniforms;
  looks.slice(0, 3).forEach((look, i) => {
    const { a, b, c, d } = packMaterial(look, options);
    uMatA.value[i].fromArray(a);
    uMatB.value[i].fromArray(b);
    uMatC.value[i].fromArray(c);
    uMatD.value[i].fromArray(d);
  });
};

// Whether a material has the sheen's and clearcoat's layers
const setLayers = (material, on) => {
  material.sheen = on ? 1 : 0;
  material.clearcoat = on ? 1 : 0;
};
const copyLayers = (to, from) => {
  to.sheen = from.sheen;
  to.clearcoat = from.clearcoat;
  to.userData.layered = from.userData.layered;
};

// A lit fragment shader with its slot's roughness, metalness, bump, sheen
// and clearcoat (after TEXTURE_FRAGMENT)
const withLook = (fragment) => {
  fragment = afterChunk(fragment, "roughnessmap_fragment", TEXTURE_ROUGHNESS);
  fragment = afterChunk(fragment, "metalnessmap_fragment", TEXTURE_METALNESS);
  fragment = afterChunk(fragment, "normal_fragment_maps", TEXTURE_NORMAL);
  // (each goes right after the include, so the sky, put in last, runs
  // first, and the relief's floor at "no light" counts the sky's)
  fragment = afterChunk(fragment, "lights_fragment_end", TEXTURE_RELIEF);
  fragment = afterChunk(fragment, "lights_fragment_end", TEXTURE_SKY);
  return afterChunk(fragment, "lights_physical_fragment", TEXTURE_LAYERS);
};

// The defines that set how many octaves a textured material's noise adds
// up, the mean of stone's veins at that many (textures.js veinsMean), and
// each texture's span of the noise (textures.js noiseSpan)
const octaveDefines = (octaves) => ({
  PROC_OCTAVES: octaves,
  PROC_VEINS: veinsMean(octaves).toFixed(4),
  PROC_SPAN_STONE: noiseSpan(octaves, "stone").toFixed(4),
  PROC_SPAN_WOOD: noiseSpan(octaves, "wood").toFixed(4),
  PROC_SPAN_METAL: noiseSpan(octaves, "metal").toFixed(4),
});

// The defines a textured material's shaders need: how many octaves its
// noise adds up (octaveDefines), how much finer its group's pattern is
// (GROUP_SCALE), and how far its wood's grain is stretched
// (RECIPES.wood.stretch). Defines, so that each group's programs are its own
// (the board, panel and frame, alike in both, share theirs).
const textureDefines = (group) => ({
  ...octaveDefines(OCTAVES),
  TEX_FINE_BUMP: FINE_BUMP ? 1 : 0,
  MAT_GROUP_SCALE: GROUP_SCALE[group].toFixed(4),
  MAT_WOOD_STRETCH: RECIPES.wood.stretch[group].toFixed(4),
});

// Sets how finely a material draws its texture, for a Quality tier
// (tiers.js): `octaves` of noise and its bump `fineBump` or not
// (textures.js TEX_FINE_BUMP), where it has a texture (and so its
// defines: its near surface's, faded twin's, inner sides' and shadow's too,
// which copy them), and with `layers` the sheen's and clearcoat's layers
// compiled in, where it has them at all (made with `layers`, or a twin of
// one). Recompiles it if anything changed; returns whether it did.
export function setMaterialDetail(material, { octaves, layers, fineBump }) {
  let changed = false;
  if (material.defines && "PROC_OCTAVES" in material.defines) {
    const next = octaveDefines(octaves);
    if (material.defines.PROC_OCTAVES !== next.PROC_OCTAVES) {
      Object.assign(material.defines, next);
      changed = true;
    }
    const fine = fineBump ? 1 : 0;
    if (material.defines.TEX_FINE_BUMP !== fine) {
      material.defines.TEX_FINE_BUMP = fine;
      changed = true;
    }
  }
  if (material.userData.layered && material.sheen > 0 !== layers) {
    setLayers(material, layers);
    changed = true;
  }
  if (changed) {
    material.needsUpdate = true;
  }
  return changed;
}

// A piece's material. `shape` is "box" (flats and walls, centered on their
// middle) or "cylinder" (capstones, base at the origin). `edge` colors the
// sides, and defaults to `color`: a box's edge faces, a cylinder's round
// wall; `color` its faces, a box's two broad faces, a cylinder's top and
// base. Change its colors afterwards with setPieceColors, which needs no
// recompiling.
// The stack contact's uniforms, at their defaults: one set, which every
// piece material of a scene shares (pieceMaterial's `stack`), so that
// setStackContact sets them all at once
export function stackContact() {
  return {
    uStackStrength: { value: STACK_CONTACT_STRENGTH },
    uStackReach: { value: STACK_CONTACT_REACH },
    uStackFeather: { value: STACK_CONTACT_FEATHER },
    uStackSoften: { value: STACK_CONTACT_SOFTEN },
    uStackFade: { value: STACK_CONTACT_FADE },
    // Whether the overhang (STACK_FRAGMENT) is drawn: 1, but for a test
    // comparing with the contact as it was without it
    uStackOverhang: { value: 1 },
  };
}

export function pieceMaterial({
  color,
  rim,
  rimWidth,
  shape,
  edge = color,
  stack = stackContact(),
  edgeBand = { value: EDGE_BAND },
  glass = {},
  look = lookTuning(),
  layers = true,
}) {
  const material = new MeshPhysicalMaterial({ roughness: 0.5, metalness: 0 });
  // The sheen's and clearcoat's layers compiled in (USE_SHEEN, USE_CLEARCOAT),
  // their strengths each slot's (TEXTURE_LAYERS), so that a material's
  // change is a uniform's
  setLayers(material, layers);
  // (its layers follow the Quality tier: setMaterialDetail)
  material.userData.layered = true;
  // A faint specular, so that the lamps' highlight and the environment's
  // reflection, which are white whatever the piece, don't lift a dark color
  // away from the theme's. Settled with LIGHT_SCALE (see lights.js).
  material.specularIntensity = PIECE_SPECULAR;
  const cylinder = shape === "cylinder";
  const uniforms = {
    uRimColor: { value: new Color() },
    uEdgeColor: { value: new Color() },
    uFaceAlpha: { value: 1 },
    uEdgeAlpha: { value: 1 },
    uRimAlpha: { value: 1 },
    uRimWidth: { value: 0 },
    uRimOn: { value: 1 },
    uEdgeBand: edgeBand,
    ...materialUniforms(undefined, look),
    ...stack,
    // The glass's uniforms (glass.js glassUniforms), shared by every piece
    // material of a scene
    ...glass,
    uRimSize: {
      value: cylinder
        ? new Vector3(CAP_DIAMETER / 2, CAP_HEIGHT, CAP_RADIUS)
        : new Vector3(FLAT_SIZE / 2, FLAT_THICKNESS / 2, FLAT_RADIUS),
    },
  };
  material.userData.uniforms = uniforms;
  // Defines added to three.js's own (STANDARD, PHYSICAL), without which the
  // shader ignores specularIntensity, and a capstone shines at full strength
  material.defines = { ...material.defines, ...textureDefines("piece") };
  if (cylinder) {
    material.defines.RIM_CYLINDER = "";
    // A capstone's wood grain runs up it (textures.js)
    material.defines.MAT_GRAIN_UP = "";
  }
  material.onBeforeCompile = (shader) => {
    litShader(shader);
    Object.assign(shader.uniforms, uniforms);
    const vertex = afterChunk(
      shader.vertexShader,
      "common",
      `// The same position to the last bit in every program built from
      // this, as the near-surface pass's depth needs (nearSurfaceMaterial)
      invariant gl_Position;
      varying vec3 vRimPos;
      varying vec3 vMatNormal;
      varying vec3 vStackRel;
      varying vec2 vStackOff;
      varying float vMatSeed;
      attribute vec3 aPiece;
      uniform vec3 uRimSize;`
    );
    shader.vertexShader = replaceChunk(vertex, "begin_vertex", RIM_VERTEX);
    let fragment = afterChunk(
      shader.fragmentShader,
      "common",
      `varying vec3 vRimPos;
      varying vec3 vMatNormal;
      varying vec3 vStackRel;
      varying vec2 vStackOff;
      uniform vec3 uRimColor;
      uniform vec3 uEdgeColor;
      uniform float uFaceAlpha;
      uniform float uEdgeAlpha;
      uniform float uRimAlpha;
      uniform float uRimWidth;
      uniform float uRimOn;
      uniform float uEdgeBand;
      uniform vec3 uRimSize;
      uniform float uStackStrength;
      uniform float uStackReach;
      uniform float uStackFeather;
      uniform float uStackSoften;
      uniform float uStackFade;
      uniform float uStackOverhang;
      ${RIM_HEAD}
      ${STACK_HEAD}
      ${TEXTURE_HEAD}
      // A piece's slots: 0 its faces, 1 its edges, 2 its border, as
      // RIM_FRAGMENT tells them apart (its colours blend between them); its
      // texture lies in its own frame, before the instance's matrix, so it
      // moves and turns with it
      #define MAT_SLOT (rimAmount > 0.5 ? 2 : rimFace > 0.5 ? 0 : 1)
      // Its numbers (roughness, metalness, sheen, clearcoat) blended as its
      // colours are, so that a border of another material (a metal one on
      // wood) has no stepped edge where the slot changes, a pixel at a
      // time, but only over the middle of that edge: light answers these
      // far more than it does a colour, and a border's faint tail would
      // tint the face beside it; and where the border's look differs from
      // the slot beside it, its pattern and relief faded out at the edge
      // between them, where the slot changes (1 inside either, 0 at their
      // edge)
      #define MAT_B_OF mix( \
        mix(uMatB[1], uMatB[0], smoothstep(0.3, 0.7, rimFace)), \
        uMatB[2], smoothstep(0.3, 0.7, rimAmount))
      #define MAT_SLOT_BESIDE (rimFace > 0.5 ? 0 : 1)
      #define MAT_TEX_WEIGHT ( \
        all(equal(uMatA[MAT_SLOT_BESIDE], uMatA[2])) \
          && all(equal(uMatC[MAT_SLOT_BESIDE], uMatC[2])) \
          ? 1.0 : abs(2.0 * rimAmount - 1.0))
      #define MAT_POS vRimPos
      #define MAT_NORMAL vMatNormal`
    );
    fragment = replaceChunk(
      fragment,
      "color_fragment",
      RIM_FRAGMENT + STACK_FRAGMENT + TEXTURE_FRAGMENT + LOW_GLASS_FRAGMENT
    );
    fragment = afterChunk(fragment, "lights_fragment_end", STACK_SHINE);
    shader.fragmentShader = withLook(fragment);
  };
  setPieceColors(material, { color, rim, rimWidth, edge });
  return material;
}

// How much of a faded piece shows by default: the default of Buried Piece
// Opacity (ui.board3DFadeBuriedOpacity), which the 2.5D board's pieces
// buried past the carry limit take too (Piece.vue). The scene's
// setFadedOpacity sets it.
export const FADED_OPACITY = 0.6;

// The sides of a see-through piece whose sides are opaque, outside and in:
// its material drawn on both sides of its sides, opaque, with the opaque
// things, so that they are in the depth buffer as any opaque surface is.
// Seen through a nearer see-through surface, the near side shows from
// outside, and through the piece's own faces, its far sides show from within
// (lit as facing inward: three.js turns the normal of a back face). Outside,
// the piece itself draws the same colour over it again; inside, no lamp's
// shadow falls (that of the piece itself, or of a neighbour, would fall on
// its outside). Its faces are left out (the board shows through a
// see-through underside). It shares the material's colors and uniforms.
// Throws, as afterChunk does, if three.js's chunk no longer reads
// receiveShadow, which would leave the insides shadowed unseen
export const innerLights = () => {
  const chunk = ShaderChunk.lights_fragment_begin;
  if (!/receiveShadow/.test(chunk)) {
    throw new Error(
      "scene3d: three.js's lights_fragment_begin has no receiveShadow to replace"
    );
  }
  return chunk.replace(/receiveShadow/g, "( receiveShadow && gl_FrontFacing )");
};
export function innerSideMaterial(material) {
  const inner = new MeshPhysicalMaterial({
    roughness: material.roughness,
    metalness: material.metalness,
    side: DoubleSide,
  });
  inner.specularIntensity = material.specularIntensity;
  copyLayers(inner, material);
  inner.color = material.color;
  inner.userData.uniforms = material.userData.uniforms;
  inner.defines = { ...material.defines, INNER_SIDE: "" };
  inner.onBeforeCompile = (shader) => {
    material.onBeforeCompile(shader);
    shader.fragmentShader = replaceChunk(
      shader.fragmentShader,
      "lights_fragment_begin",
      innerLights()
    );
  };
  return inner;
}

// The faded twin of a piece's material: see-through, as the 2.5D board's
// faded pieces are. It writes no depth (its near surface, drawn just before
// it, does: nearSurfaceMaterial), and is drawn after the solid pieces, which
// it depth-tests against. It shares the material's colors and uniforms, so that
// setPieceColors and setPieceBorder on the material set it too.
export function fadedPieceMaterial(material) {
  const faded = new MeshPhysicalMaterial({
    roughness: material.roughness,
    metalness: material.metalness,
    transparent: true,
    opacity: FADED_OPACITY,
    depthWrite: false,
  });
  faded.specularIntensity = material.specularIntensity;
  copyLayers(faded, material);
  faded.color = material.color;
  faded.userData.uniforms = material.userData.uniforms;
  faded.defines = { ...material.defines };
  faded.onBeforeCompile = material.onBeforeCompile;
  return faded;
}

// The depth of a see-through piece's material (a faded one, or one of a
// see-through theme color) and nothing else: no color written. Drawn before
// the material itself, it leaves the depth of the nearest see-through surface
// at each pixel, so that the material, depth-tested against it, blends that
// surface alone over what is behind: never a see-through piece behind it, in
// whatever order they are drawn. A surface of alpha 0 is left out, as it
// would hide what is behind it unseen. Its vertex shader is the material's,
// whose position is invariant, so its depth is the material's to the last
// bit; its fragment shader works out only the alpha (RIM_FRAGMENT's).
const NEAR_FRAGMENT = /* glsl */ `
  varying vec3 vRimPos;
  uniform vec3 uRimColor;
  uniform vec3 uEdgeColor;
  uniform float uFaceAlpha;
  uniform float uEdgeAlpha;
  uniform float uRimAlpha;
  uniform float uRimWidth;
  uniform float uRimOn;
  uniform float uEdgeBand;
  uniform vec3 uRimSize;
  ${RIM_HEAD}
  void main() {
    vec4 diffuseColor = vec4(1.0);
    ${RIM_FRAGMENT}
    if (diffuseColor.a <= 0.0) discard;
    // (no color is written, but a draw needs its output)
    gl_FragColor = vec4(0.0);
  }
`;
export function nearSurfaceMaterial(material) {
  const near = new MeshPhysicalMaterial({
    roughness: material.roughness,
    metalness: material.metalness,
    transparent: true,
    colorWrite: false,
  });
  near.specularIntensity = material.specularIntensity;
  copyLayers(near, material);
  near.color = material.color;
  near.userData.uniforms = material.userData.uniforms;
  near.defines = { ...material.defines };
  near.onBeforeCompile = (shader) => {
    material.onBeforeCompile(shader);
    shader.fragmentShader = NEAR_FRAGMENT;
  };
  return near;
}

// What a piece that casts no shadow draws into the lamps' shadow maps:
// nothing. (Under VSM, three.js drew every mesh that received a shadow
// into the maps too; under PCF only what casts one, and the meshes that
// take this cast none, so it is kept for a mesh that would.)
export function noShadowMaterial() {
  const depth = new MeshDepthMaterial();
  depth.onBeforeCompile = (shader) => {
    // (a draw needs its output, though none is left)
    shader.fragmentShader =
      "void main() { gl_FragColor = vec4(0.0); discard; }";
  };
  return depth;
}

// What a see-through piece (of a see-through theme color) draws into the
// lamps' shadow maps: its depth in the share of the map's texels that the
// alpha of the surface there gives (a face's or a side's, as the piece's
// material has them), and nothing in the rest, so that the shadow test's
// taps (lights.js pcfShadows) turn it into a shadow as dark as the piece is
// solid. Which texels: an ordered dither (a 4 x 4 Bayer matrix) in the
// map's own texels, so that any 4 x 4 of them holds the share exactly and
// the few taps of a shadow test read it evenly. (Until task 36 a hash of
// the point in the piece's frame chose them, each texel at random, which
// VSM's wide blur evened out; read by a few taps it was a grain: a spot
// of a glass capstone's shadow 0.04 across read 0.10 of the opaque one's
// at Low and 0.41 at Medium, where seven spots round it read 0.24 and
// 0.28.) The map is the lamp's, fixed to the board, so the shadow
// doesn't change with the view, and at rest doesn't change at all.
// How much of a see-through surface casts its dithered shadow: its alpha to
// this power, so that a faint piece casts next to none, a deep one most of
// its own, and an opaque one its whole, with no step between them. From
// straight above the board seen through a see-through piece is the 2D
// board's composite, which has no shadow, and the key lamp hangs over the
// board's middle, so the shadow lies under the piece. Under VSM (to task
// 35) it was 4: the maps' test cut the faint shadow of a sixteenth off. The
// shadow test's taps (PCF, task 36) keep any share the dither writes, and
// the dither writes sixteenths, the first from 1/32: at 6 a piece at alpha
// 0.5 casts none (1/64), at 0.6 a sixteenth, and at 0.8 a quarter.
export const SEE_THROUGH_SHADOW_POWER = 6;
export function seeThroughShadowMaterial(material) {
  const depth = new MeshDepthMaterial();
  depth.defines = { ...material.defines };
  const { uFaceAlpha, uEdgeAlpha, uRimSize } = material.userData.uniforms;
  // How dark it is, as a share of what SEE_THROUGH_SHADOW_POWER leaves it
  // (glass.js glassUniforms' uGlassShadow, shared by a scene's piece
  // materials: less under glass at Medium and High)
  const uGlassShadow = material.userData.uniforms.uGlassShadow || {
    value: 1,
  };
  depth.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uFaceAlpha,
      uEdgeAlpha,
      uRimSize,
      uGlassShadow,
    });
    shader.vertexShader = afterChunk(
      afterChunk(shader.vertexShader, "common", "varying vec3 vHashPos;"),
      "begin_vertex",
      "vHashPos = position;"
    );
    shader.fragmentShader = afterChunk(
      afterChunk(
        shader.fragmentShader,
        "common",
        `varying vec3 vHashPos;
        uniform float uFaceAlpha;
        uniform float uEdgeAlpha;
        uniform float uGlassShadow;
        uniform vec3 uRimSize;
        const float SHADOW_ORDER[16] = float[16](
          0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0,
          3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0
        );`
      ),
      "clipping_planes_fragment",
      `ivec2 cell = ivec2(gl_FragCoord.xy) & 3;
        float order = SHADOW_ORDER[cell.x + 4 * cell.y];
        // A face or a side, as the material tells them apart (RIM_FRAGMENT)
        #ifdef RIM_CYLINDER
          float hashFace = max(
            1.0 - smoothstep(0.5 * uRimSize.z, uRimSize.z, uRimSize.y - vHashPos.y),
            step(vHashPos.y, 1e-4)
          );
        #else
          float hashFace = 1.0 - smoothstep(
            0.5 * uRimSize.z, uRimSize.z, uRimSize.y - abs(vHashPos.y)
          );
        #endif
        float hashAlpha = mix(uEdgeAlpha, uFaceAlpha, hashFace);
        // (an opaque surface's whole)
        hashAlpha = hashAlpha >= 1.0
          ? 1.0
          : uGlassShadow * pow(hashAlpha, ${SEE_THROUGH_SHADOW_POWER.toFixed(
            1
          )});
        if ((order + 0.5) / 16.0 >= hashAlpha) discard;`
    );
  };
  return depth;
}

// A piece's colors, and how opaque each is (`alpha`: { face, edge, rim }, 1
// where left out). A material with any of them below 1 is see-through: drawn
// after the opaque things, blending over what is behind it, its near
// surface alone (nearSurfaceMaterial).
export function setPieceColors(
  material,
  { color, rim, rimWidth, edge = color, alpha = {} }
) {
  const { uniforms } = material.userData;
  material.color.set(color);
  uniforms.uRimColor.value.set(rim);
  uniforms.uEdgeColor.value.set(edge);
  uniforms.uRimWidth.value = rimWidth;
  const face = alpha.face === undefined ? 1 : alpha.face;
  const edgeAlpha = alpha.edge === undefined ? face : alpha.edge;
  const rimAlpha = alpha.rim === undefined ? 1 : alpha.rim;
  uniforms.uFaceAlpha.value = face;
  uniforms.uEdgeAlpha.value = edgeAlpha;
  uniforms.uRimAlpha.value = rimAlpha;
  const seeThrough = Math.min(face, edgeAlpha, rimAlpha) < 1;
  if (material.transparent !== seeThrough) {
    material.transparent = seeThrough;
    material.needsUpdate = true;
  }
  // A see-through material's depth is its near surface's (which leaves out
  // a surface of alpha 0, as this would not)
  material.depthWrite = !seeThrough;
}

// How dark the stack contact is, how far it reaches, how soft its edge is,
// and how much softer and fainter it grows below the piece on it
// (STACK_CONTACT_STRENGTH, STACK_CONTACT_REACH, STACK_CONTACT_FEATHER,
// STACK_CONTACT_SOFTEN and STACK_CONTACT_FADE by default), in `stack`,
// stackContact's uniforms
export function setStackContact(
  stack,
  {
    strength = STACK_CONTACT_STRENGTH,
    reach = STACK_CONTACT_REACH,
    feather = STACK_CONTACT_FEATHER,
    soften = STACK_CONTACT_SOFTEN,
    fade = STACK_CONTACT_FADE,
  }
) {
  stack.uStackStrength.value = strength;
  stack.uStackReach.value = reach;
  stack.uStackFeather.value = feather;
  stack.uStackSoften.value = soften;
  stack.uStackFade.value = Math.min(fade, 1);
}

// A piece's material's slots (TEXTURE_HEAD): its faces', its edges' and its
// border's Looks (utils/materials.js slotLook's), as uniforms alone. With
// `lowGlass`, a glass one is drawn as today's see-through piece.
export function setPieceMaterials(
  material,
  { face, edge, border },
  { lowGlass = true } = {}
) {
  setSlots(material, [face, edge, border], { lowGlass });
}

// How a piece's material draws its rim (the theme's piece border): its
// material's border as drawn (utils/materials.js drawnBorder), "ring",
// "edge" or "none"; anything else is "ring". A uniform alone: no recompile.
const RIM_ON = { none: 0, ring: 1, edge: 2 };
export function setPieceBorder(material, border) {
  material.userData.uniforms.uRimOn.value =
    Object.prototype.hasOwnProperty.call(RIM_ON, border)
      ? RIM_ON[border]
      : RIM_ON.ring;
}

// The board, panel, frame and table, and the squares' highlights. One
// `textured` takes its look from its slots (setSurfaceMaterials), `slots` of
// them: with more than one, each instance's slot is its aSquare's (vec4: its
// seed, its slot, the slot whose roughness, metalness, sheen and clearcoat
// it eases toward by uMatBlend, through a flip, and the angle its pattern
// runs at, textures.js surfaceAt's turn), its aSquareFrame (surfaceAt's
// frame: its mirror, and its place in a One Piece pattern) and its
// aSquareAngle (surfaceAt's angle: on a One Piece inside, the way its
// pattern runs on the board, by which its scales are laid on the board's
// axes; 0 on every other square, whose scales turn with its pattern), as
// the board's squares have it. Its texture is at its
// `group`'s scale (textures.js GROUP_SCALE). With `layers`, the sheen's and
// clearcoat's layers are compiled in. With `railScales`, each of its rails
// carries its own Scale X along it and Y across it (the frame's), else
// they keep the board's (setSurfaceRails).
export function surfaceMaterial(
  color,
  roughness,
  {
    textured = false,
    layers = false,
    slots = 1,
    group = "board",
    look = lookTuning(),
    railScales = false,
  } = {}
) {
  const material = new MeshPhysicalMaterial({ color, roughness, metalness: 0 });
  material.specularIntensity = SURFACE_SPECULAR;
  if (!textured) {
    material.onBeforeCompile = litShader;
    return material;
  }
  setLayers(material, layers);
  // (its layers follow the Quality tier from here: setMaterialDetail)
  material.userData.layered = true;
  const uniforms = {
    ...materialUniforms(roughness, look),
    // Its rails (setSurfaceRails): none until set
    uMatRails: { value: [new Vector4(1, 0, -1, 0), new Vector4()] },
    // Laid Seamless (setSurfaceSeamless): not until set
    uMatSeamless: { value: new Vector4() },
    // Its rails' scales: each its own (the frame's, `railScales`) or the
    // board's (textures.js TEXTURE_FRAGMENT)
    uMatRailScales: { value: railScales ? 1 : 0 },
  };
  material.userData.uniforms = uniforms;
  material.defines = {
    ...material.defines,
    ...textureDefines(group),
    MAT_SURFACE: "",
  };
  if (slots > 1) {
    material.defines.MAT_SQUARES = "";
    // How far each square's numbers are its aSquare's third slot's: 0 but
    // through a flip (scene.js colorSquares)
    uniforms.uMatBlend = { value: 0 };
  }
  material.onBeforeCompile = (shader) => {
    litShader(shader);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = afterChunk(
      afterChunk(
        shader.vertexShader,
        "common",
        `varying float vMatSeed;
        varying float vMatSlot;
        varying vec3 vMatPos;
        varying vec3 vMatNormal;
        #ifdef MAT_SQUARES
          attribute vec4 aSquare;
          attribute vec4 aSquareFrame;
          attribute float aSquareAngle;
          varying float vMatSlotBlend;
          varying float vMatTurn;
          varying vec4 vMatFrame;
          varying float vMatAngle;
        #endif`
      ),
      "begin_vertex",
      `vMatPos = position;
      vMatNormal = normal;
      #ifdef MAT_SQUARES
        vMatSeed = aSquare.x;
        vMatSlot = aSquare.y;
        vMatSlotBlend = aSquare.z;
        vMatTurn = aSquare.w;
        vMatFrame = aSquareFrame;
        vMatAngle = aSquareAngle;
      #else
        vMatSeed = 0.0;
        vMatSlot = 0.0;
      #endif`
    );
    const fragment = afterChunk(
      afterChunk(
        shader.fragmentShader,
        "common",
        `varying float vMatSlot;
        varying vec3 vMatPos;
        varying vec3 vMatNormal;
        ${TEXTURE_HEAD}
        #define MAT_SLOT int(vMatSlot + 0.5)
        #ifdef MAT_SQUARES
          varying float vMatSlotBlend;
          varying float vMatTurn;
          varying vec4 vMatFrame;
          varying float vMatAngle;
          uniform float uMatBlend;
          #define MAT_SLOT_BLEND int(vMatSlotBlend + 0.5)
        #endif
        #define MAT_POS vMatPos
        #define MAT_NORMAL vMatNormal`
      ),
      "color_fragment",
      TEXTURE_FRAGMENT
    );
    shader.fragmentShader = withLook(fragment);
  };
  return material;
}

// Lays a textured surface's wood (and brushed metal) as rails, each with
// its grain along its length (textures.js texRailOf): those between the
// rectangles `inner` and `outer` ({ x0, z0, x1, z1 }, in the part's own
// position), mitred at the corners, each no wider than RAIL_PLANK or cut
// as planks; `inner` a line, the rails each side of it. Without `outer`,
// rails with no width: the sides of a box `inner` is the top of. null for
// none.
export function setSurfaceRails(material, inner, outer = inner) {
  const [a, b] = material.userData.uniforms.uMatRails.value;
  if (!inner) {
    a.set(1, 0, -1, 0);
    return;
  }
  a.set(inner.x0, inner.z0, inner.x1, inner.z1);
  b.set(outer.x0, outer.z0, outer.x1, outer.z1);
}

// Lays a textured surface's pattern (the frame's, the board's sides')
// Seamless: one block, in the part's own frame turned by `yaw`, laid as a
// Seamless square's (textures.js surfaceAt), from `seamless` ({ yaw,
// mirror, turn, angle }: the mirror and turn of an unturned board's square
// for the angle the pattern runs at, layout.js patternFrame; scene.js
// gives yaw 0, so that the frame's pattern is fixed to the room and the
// sides' to the board's body); null for its rails (setSurfaceRails). A
// uniform: nothing compiles.
export function setSurfaceSeamless(material, seamless) {
  const { uMatSeamless } = material.userData.uniforms;
  if (!seamless) {
    uMatSeamless.value.set(0, 0, 0, 0);
    return;
  }
  const { yaw, mirror, turn, angle } = seamless;
  uMatSeamless.value.set(yaw, mirror, turn, angle);
}

// A textured surface's slots, from up to three Looks (never glass: a
// board-side part is drawn opaque at the colour 2D shows there, looks.js
// surfaceLooks)
export function setSurfaceMaterials(material, looks) {
  setSlots(material, looks);
}

// A geometry for an instanced mesh: `base`'s index, groups and attributes,
// shared, and `attributes` ({ name: InstancedBufferAttribute }) of its own:
// aPiece (vec3: the piece's seed, and the dx and dz of the piece lying on
// it, in the room) for a piece's. Never dispose it as it is: that would free
// the GL buffers it shares with `base`, the other meshes made from it and
// the last move's outline (outline.js hullOf). freeInstancedGeometry frees
// what is its own.
export function instancedGeometry(base, attributes) {
  const geometry = new BufferGeometry();
  geometry.setIndex(base.index);
  Object.entries(base.attributes).forEach(([name, attribute]) =>
    geometry.setAttribute(name, attribute)
  );
  Object.entries(attributes).forEach(([name, attribute]) =>
    geometry.setAttribute(name, attribute)
  );
  base.groups.forEach(({ start, count, materialIndex }) =>
    geometry.addGroup(start, count, materialIndex)
  );
  if (base.boundingSphere) {
    geometry.boundingSphere = base.boundingSphere.clone();
  }
  if (base.boundingBox) {
    geometry.boundingBox = base.boundingBox.clone();
  }
  geometry.userData.own = Object.keys(attributes);
  return geometry;
}

// Frees what of an instancedGeometry's is its own, the attributes named in
// `own` (by default all it was made with), and its binding state, and none
// of what it shares: those are taken off it first. Afterwards it has none.
export function freeInstancedGeometry(
  geometry,
  own = geometry.userData.own || []
) {
  geometry.setIndex(null);
  Object.keys(geometry.attributes).forEach((name) => {
    if (!own.includes(name)) {
      geometry.deleteAttribute(name);
    }
  });
  geometry.dispose();
}
