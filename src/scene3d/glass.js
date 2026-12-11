// three.js: glass pieces at the Medium and High Quality tiers (utils/
// quality.js QUALITY's `glass`). A piece mesh is glass when any of its
// surfaces is (looks.js pieceLooks's `glass`: its theme colour is
// see-through). At Low ("today") glass pieces are drawn as see-through pieces
// always were, in the front pass, and nothing here is used. At Medium
// ("fake") each is drawn with glassMaterial: Schlick's Fresnel at GLASS_IOR,
// its colour as deep as the path through the piece is long (traced in the
// piece's own frame: a box for flats and walls, a cylinder for capstones),
// its highlights and reflections not dimmed by its alpha; no refraction.
// Its far inner faces are not drawn: one would lie in the plane the piece
// stands on, where depth can't tell it from what is under it (they fought,
// striping its base), and they showed the solid as a thin shell. At every
// tier glass is drawn in the front pass, over the interface (the DOM
// between the two canvases), where see-through pieces always were, as an
// opaque piece is: its premultiplied colour and alpha (valid: no channel
// over its alpha) composited over the main canvas and the DOM by the page,
// as Low's see-through pieces are. At High ("screen") each pass draws, over
// each glass piece's footprint, its patch (glassPatchMaterial): a copy of
// the pass's frame (createFrameCopy, taken before the patch) sampled where
// the refracted ray leaves the piece, blurred by frost. Glass behind glass
// is drawn first, on each pixel all but the nearest (GLASS_TWIN,
// createGlassLayer), so that the front pass's copy after it holds it. The
// main pass's,
// under the DOM, is opaque: the board (and the pieces) refracted. The front
// pass's (inFront) carries its copy's alpha: the pieces that pass draws
// (and the board while it turns, when it is in front) refracted, and
// nothing where it drew nothing. So what is behind glass is seen once,
// bent: the front pass's straight pieces are covered by its patch, not
// composited over the main pass's bent ones. Over the board the page
// composites the front's glass and patch over the main pass's patch; over
// the interface the DOM covers the main pass's patch, and the glass shows
// the DOM through it as at Medium, and the pieces behind it bent, with no
// seam. Opaque surfaces of a glass piece draw opaque, and those behind
// another glass surface are drawn before the far glass, hiding what lies
// behind them (SOLID_ORDER; at High in the copy after the far glass, bent
// by the nearest glass, and the top a glass piece lies on in the copy
// before it too: GLASS_SOLID_UNDER); faded pieces are drawn as they are at
// every tier. Ported from the spike (712d470b),
// without its URL options, bench, transmission or debug paths.
import {
  BufferGeometry,
  Float32BufferAttribute,
  FramebufferTexture,
  Frustum,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  AlwaysStencilFunc,
  Color,
  DepthTexture,
  DoubleSide,
  EqualStencilFunc,
  FrontSide,
  KeepStencilOp,
  NearestFilter,
  NoBlending,
  NotEqualStencilFunc,
  ReplaceStencilOp,
  Scene,
  ShaderMaterial,
  Sphere,
  Vector2,
  Vector3,
  WebGLRenderTarget,
} from "three";
import { SELECTED_LIFT } from "./dimensions";
import { STACK_OUTLINES, STACK_SOLID } from "./materials";
import {
  GLASS_FROST_COVER,
  GLASS_FROST_ROUGHNESS,
  GLASS_FROST_WHITE,
  GLASS_ROUGHNESS,
  afterChunk,
  replaceChunk,
} from "./textures";

export const GLASS_IOR = 1.5;
// The specular intensity of glass pieces (other pieces' is 0.2)
export const GLASS_SPECULAR = 0.5;
// How dark the see-through shadow and the contact shade under glass are, as
// a share of Low's: the contact shade's opacity, and how much of the piece
// casts the shadow (materials.js SEE_THROUGH_SHADOW_POWER; whose darkness,
// written into the shadow maps as a dither of sixteenths, goes by its
// steps, not in proportion to it)
export const GLASS_SHADOW = 0.6;
// High: frost 1 blurs what is behind over this share of the drawing
// buffer's height
export const GLASS_BLUR = 0.02;
// High: how many taps frost's blur takes (glassSample), how far apart
// they lie on average as a share of its radius (√(π / taps): the mipmap
// level each reads), and the angle between one tap and the next
const FROST_TAPS = 16;
// how far its taps reach, as a share of the blur's radius (a Gaussian's
// as broad as one mipmap level's texels magnified, to GLASS_BLUR)
const FROST_REACH = 1.5;
const FROST_SPACING = Math.sqrt(Math.PI / FROST_TAPS);
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

// Which glass a glass material draws (uGlassPass): 0, the nearest; or
// (GLASS_TWIN) a glass mesh's twin (createGlassLayer), one draw of both its
// sides: its front faces the far glass, all but the nearest glass on each
// pixel, and its back faces the far side of every glass piece, seen from
// inside it (but those facing down: its base, which lies in the plane it
// stands on, where depth can't tell it from what is under it)
export const GLASS_TWIN = 1;
// (what a fragment of a twin draws: glassPass in its shader)
const GLASS_FAR = 1;
const GLASS_FAR_SIDE = 2;
// How far up from the piece's base its far side starts, in squares: its
// base's edge, which meets what it stands on, left out with the base
const GLASS_FAR_LIFT = 0.01;
// How much of what the far side reflects back into the piece shows
const GLASS_FAR_SHINE = 0.5;
// How strongly glass reflects the room's environment, as a share of
// three.js's: the tuning panel's glassReflection. The largest value, in
// steps of 0.5, at which the nearest glass flat keeps its colour with some
// margin (board-3d-glass.spec.js; glass from straight above shows no
// shine, glassShine, so the top-view parity no longer depends on it).
// Measured on the GPU, GLASS on the spike's position at [0, 0.65], 1280 x
// 800, d1's flat, the mean's linear distance to its fill over its square
// against to white: at High 0.654 / 0.670 at 2, 0.659 / 0.665 at 2.5,
// 0.664 / 0.660 at 3 (fails); at Medium 0.603 / 0.720 at 2, 0.613 / 0.710
// at 3. No pixel near white at any.
export const GLASS_REFLECTION = 2;
// How far the camera is tilted from straight above, in degrees, where glass's
// shine (the lamps' highlights and the environment's reflection on it) starts
// to show, and where it is whole: none from straight above, so that glass
// there is the 2D board's composite (its gloss, GLASS_ROUGHNESS, puts the
// key lamp's mirror point on the middle squares), easing in smoothly with
// the camera's tilt, whole well before the default view's (ui/state.js's
// boardRotation [0, 0.65], 19.5°)
export const GLASS_SHINE_FROM = 2;
export const GLASS_SHINE_TO = 12;

const DEGREES = 180 / Math.PI;
const forward = new Vector3();
// How much of glass's shine shows from `camera`: 0 at GLASS_SHINE_FROM° or
// less from straight above (and at Perspective 0's top view), 1 from
// GLASS_SHINE_TO° on, smoothly between. One value for the whole frame, from
// the camera's tilt alone: it changes only as the camera does.
export function glassShine(camera) {
  forward.set(0, 0, -1).applyQuaternion(camera.quaternion);
  const tilt = Math.acos(Math.min(1, Math.max(-1, -forward.y))) * DEGREES;
  const t = Math.min(
    1,
    Math.max(0, (tilt - GLASS_SHINE_FROM) / (GLASS_SHINE_TO - GLASS_SHINE_FROM))
  );
  return t * t * (3 - 2 * t);
}

// The glass modes, QUALITY's `glass`
export const GLASS_MODES = ["today", "fake", "screen"];

const glsl = (value) => value.toFixed(4);

// Which of see-through pieces' opaque sides (innerSideMaterial) a draw of
// them draws (uGlassSides): all; those seen through the nearest glass on
// the pixel straight, as much as they are (GLASS_SIDES_OWN: as much as
// they are of its stack, glassMate, eased from SIDES_BENT to
// SIDES_STRAIGHT; all where no glass is nearest), drawn at that much
// alpha; or those seen through it bent, from the copy after the far glass
// (GLASS_SIDES_FAR: at as much alpha as they are not straight, till they
// lie on its stack, GLASS_SELF), which lie behind it
const GLASS_SIDES_ALL = 0;
const GLASS_SIDES_OWN = 1;
const GLASS_SIDES_FAR = 2;

// The uniforms every glass program of a scene shares (each piece material
// holds them: materials.js pieceMaterial's `glass`): how much of a
// see-through piece casts its shadow (all that materials.js
// SEE_THROUGH_SHADOW_POWER leaves at Low, GLASS_SHADOW of that at Medium and
// High), how strongly glass reflects the environment, how much of its
// shine shows (glassShine, set in each frame), and High's frame copy and its
// size in pixels
export function glassUniforms() {
  return {
    uGlassShadow: { value: 1 },
    uGlassReflection: { value: GLASS_REFLECTION },
    uGlassShine: { value: 1 },
    uGlassCopy: { value: null },
    uGlassFarCopy: { value: null },
    uGlassFarOn: { value: 0 },
    uGlassRes: { value: new Vector2(1, 1) },
    uGlassUv: { value: new Vector2(1, 1) },
    uGlassIds: { value: null },
    uGlassDepth: { value: null },
    uGlassSides: { value: GLASS_SIDES_ALL },
    uGlassMarked: { value: 0 },
    uGlassSolid: { value: 0 },
  };
}

// Which of the far glass's solid surfaces (a glass piece's opaque faces
// and border) a draw of them draws (uGlassSolid; 0: none, the twin drawn as
// the far glass): all of them (Medium); at High only those that lie behind
// the nearest glass surface on the pixel (GLASS_SOLID_BEHIND), by more
// than SOLID_BEHIND squares in the view's depth (the places' depth and the
// twin's are not the same to the last bit, and one piece's surfaces meet
// along its edges); or, of those, only a top under a piece lying on it
// whose base is glass (GLASS_SOLID_UNDER), as much as that is near to
// lying on it, whole from SOLID_UNDER_EASE of the way
const GLASS_SOLID = 1;
const GLASS_SOLID_BEHIND = 2;
const GLASS_SOLID_UNDER = 3;
const SOLID_BEHIND = 0.004;
const SOLID_UNDER_EASE = 0.25;

const VERTEX_HEAD = /* glsl */ `
  // The air under the piece, and how near what lies on it is to lying on
  // it (scene.js airUnder; 1 at rest)
  attribute vec2 aGlassStack;
  varying vec2 vGlassStack;
  varying vec3 vGlassDir;
  // Where the piece stands, in the room (createGlassIds), and how far up the
  // surface here faces
  varying vec2 vGlassAt;
  varying float vGlassUp;
  varying float vGlassAbove;
`;
// After <project_vertex> (RIM_VERTEX's rimModel is in scope): the view ray
// in the piece's own frame, for the path through it
const VERTEX = /* glsl */ `
  mat4 glassInv = inverse(rimModel);
  if (isOrthographic) {
    vec3 glassFwd = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
    vGlassDir = mat3(glassInv) * glassFwd;
  } else {
    vGlassDir = position - (glassInv * vec4(cameraPosition, 1.0)).xyz;
  }
  vGlassAt = rimModel[3].xz;
  vGlassStack = aGlassStack;
  vGlassUp = normalize(mat3(rimModel) * objectNormal).y;
  // How high this point is above the piece's lowest (a capstone's base, a
  // box's lowest corner), in the room
  #ifdef RIM_CYLINDER
    float glassLowest = rimModel[3].y;
  #else
    float glassLowest = rimModel[3].y - dot(
      abs(vec3(rimModel[0].y, rimModel[1].y, rimModel[2].y)),
      vec3(uRimSize.x, uRimSize.y, uRimSize.x)
    );
  #endif
  vGlassAbove = (rimModel * vec4(position, 1.0)).y - glassLowest;
`;

// The places of the nearest glass (createGlassIds): x and z in the room,
// each in 12 bits over GLASS_IDS_RANGE (from − half of it to + half), and
// the air under it (scene.js airUnder) in 8 over SELECTED_LIFT; how near
// another piece's place must be to be of its stack, in squares, eased over
// SAME_STACK_SOFT either side; and the air between them at which it is of
// it no longer, SELECTED_LIFT (as the stack contact fades)
const GLASS_IDS_RANGE = 32;
const SAME_STACK = 0.3;
const SAME_STACK_SOFT = 0.05;
// How much of the nearest glass's stack (glassMate) a see-through piece
// must be for its opaque sides to be seen through it straight: none below
// SIDES_BENT, all above SIDES_STRAIGHT, eased between, as a piece comes
// down to lie on a stack, or is lifted off it (a piece in hand over a
// stack a flat higher than the one it came from is two thirds of it: its
// sides' change follows its fall onto it, not its crossing over it); and
// how much a patch's piece must be of the nearest glass to be it
// (GLASS_SELF: the same place and air, in the places' bits), above
// SIDES_STRAIGHT, so that wherever the sides are not all straight one patch
// alone is the nearest's
const SIDES_BENT = 0.7;
const SIDES_STRAIGHT = 0.97;
const GLASS_SELF = 0.999;
const IDS_DECODE = /* glsl */ `
  vec3 glassIdAt(vec4 id) {
    id = floor(id * 255.0 + 0.5);
    vec2 at = vec2(
      id.r * 16.0 + floor(id.g / 16.0),
      mod(id.g, 16.0) * 256.0 + id.b
    );
    return vec3(
      (at / 4095.0 - 0.5) * ${glsl(GLASS_IDS_RANGE)},
      id.a / 255.0 * ${glsl(SELECTED_LIFT)}
    );
  }
  // How much the nearest glass on a pixel (its place, \`id\`) is of this
  // piece's stack: as near in place (SAME_STACK, eased), and as near in the
  // air under it (none SELECTED_LIFT apart). So a piece carried, lifted or
  // coming down over a stack is of it only as it comes to lie on it.
  float glassMate(vec4 id) {
    vec3 at = glassIdAt(id);
    float near = 1.0 - smoothstep(
      ${glsl(SAME_STACK - SAME_STACK_SOFT)},
      ${glsl(SAME_STACK + SAME_STACK_SOFT)},
      length(at.xy - vGlassAt)
    );
    // (this piece's air as the places hold it: clamped, in 8 bits)
    float air = floor(
      clamp(vGlassStack.x / ${glsl(SELECTED_LIFT)}, 0.0, 1.0) * 255.0 + 0.5
    ) / 255.0 * ${glsl(SELECTED_LIFT)};
    return near * (1.0 - abs(at.z - air) / ${glsl(SELECTED_LIFT)});
  }
`;
// A twin's fragment (GLASS_TWIN), first in the fragment's main: the far
// glass on a front face (GLASS_FAR), the far side on a back face
// (GLASS_FAR_SIDE). Of the far glass, nothing where
// the piece is the nearest glass on the pixel (none is at the pixel's
// middle: the piece's own outline crosses the pixel), as much less as the
// nearest is of its stack (glassMate), and, where its top lies under the
// piece on it (inside a stack, which reads as one block of glass), as much
// less as that is near to lying on it (glassKeep, which the colour is
// multiplied by: VALID); and of the far side (GLASS_FAR_SIDE), nothing
// facing down or within GLASS_FAR_LIFT of the base
const glslShape = ({ width, depth, radius }) =>
  `vec3(${[width / 2, depth / 2, radius].map(glsl).join(", ")})`;
const FAR = /* glsl */ `
  #ifdef GLASS_SCREEN
    // (the patch's second draw, over the pixels of see-through pieces'
    // opaque sides: only that of the nearest glass itself, as its first
    // draw is there, so that no two patches overlap in it)
    if (uGlassMarked > 0.5) {
      vec4 glassNearest = texelFetch(uGlassIds, ivec2(gl_FragCoord.xy), 0);
      if (
        glassNearest == vec4(0.0)
        || glassMate(glassNearest) < ${glsl(GLASS_SELF)}
      ) discard;
    }
  #endif
  #ifndef GLASS_SCREEN
    float glassKeep = 1.0;
    float glassPass = uGlassPass < 0.5
      ? 0.0
      : gl_FrontFacing
      ? ${glsl(GLASS_FAR)}
      : ${glsl(GLASS_FAR_SIDE)};
    // (the far glass's solid surfaces, uGlassSolid: its front faces alone)
    if (uGlassSolid > 0.5 && glassPass > 1.5) discard;
    // (GLASS_SOLID_BEHIND and GLASS_SOLID_UNDER: only those behind the
    // nearest glass surface on the pixel, by more than SOLID_BEHIND in the
    // view's depth; so never a piece's own nearest surface, a piece being
    // convex: none of a piece with no other glass before it)
    if (uGlassSolid > 1.5) {
      float glassNdc = 2.0
        * texelFetch(uGlassDepth, ivec2(gl_FragCoord.xy), 0).r - 1.0;
      float glassFront = (projectionMatrix[3][2]
        - glassNdc * projectionMatrix[3][3])
        / (glassNdc * projectionMatrix[2][3] - projectionMatrix[2][2]);
      if (vViewPosition.z < -glassFront + ${glsl(SOLID_BEHIND)}) discard;
    }
    if (
      glassPass > 1.5
      && (vGlassUp < -0.5 || vGlassAbove < ${glsl(GLASS_FAR_LIFT)})
    ) discard;
    if (glassPass > 0.5 && glassPass < 1.5) {
      vec4 glassNearest = texelFetch(uGlassIds, ivec2(gl_FragCoord.xy), 0);
      if (glassNearest == vec4(0.0)) discard;
      // (a solid surface is drawn whatever glass is nearest: it is no
      // glass, even where it lies in the nearest's stack)
      glassKeep = uGlassSolid > 0.5 ? 1.0 : 1.0 - glassMate(glassNearest);
      // (whether this is a top under a piece whose base is glass)
      bool glassUnder = false;
      #ifdef USE_COLOR
        // (the kind of what lies on it, its outline's shape)
        float glassOn = floor(vColor.r + 0.5);
        if (glassOn > 0.5 && vGlassUp > 0.5 && vStackRel.y > -1e-3) {
          float glassScale = vColor.b > 0.0 ? vColor.b : 1.0;
          vec3 glassShape = glassScale * (glassOn < 1.5
            ? ${glslShape(STACK_OUTLINES.flat)}
            : glassOn < 2.5
            ? ${glslShape(STACK_OUTLINES.wall)}
            : ${glslShape(STACK_OUTLINES.cap)});
          vec2 glassRel = vStackRel.xz - vStackOff;
          float glassCos = cos(vColor.g);
          float glassSin = sin(vColor.g);
          vec2 glassP = vec2(
            glassRel.x * glassCos - glassRel.y * glassSin,
            glassRel.x * glassSin + glassRel.y * glassCos
          );
          if (rimInset(abs(glassP), glassShape.xy, glassShape.z) > 0.0) {
            if (uGlassSolid > 0.5) {
              // (a solid top is hidden only by a piece whose base is
              // solid lying on it: how solid that is, the instance colour's
              // solidity, materials.js STACK_SOLID, less the contact)
              float glassUpper = (
                1.0 - (glassOn - vColor.r) / ${glsl(STACK_SOLID)}
              ) / max(vGlassStack.y, 1e-3);
              if (vGlassStack.y > 1e-3 && glassUpper > 0.999) discard;
              // (GLASS_SOLID_UNDER: under a glass base, as much as that is
              // near to lying on it, so that it comes and goes by degrees)
              glassUnder = true;
              if (uGlassSolid > 2.5) {
                glassKeep = smoothstep(
                  0.0,
                  ${glsl(SOLID_UNDER_EASE)},
                  vGlassStack.y
                );
              }
            } else {
              glassKeep *= 1.0 - vGlassStack.y;
            }
          }
        }
      #endif
      if (uGlassSolid > 2.5 && !glassUnder) discard;
      if (glassKeep < 0.002) discard;
    }
  #endif
`;

// After the fragment's last declarations (uRimSize is declared before)
const FRAGMENT_HEAD = /* glsl */ `
  uniform mat4 projectionMatrix;
  #ifdef GLASS_SCREEN
    uniform sampler2D uGlassCopy;
    uniform sampler2D uGlassFarCopy;
    uniform float uGlassFarOn;
    uniform vec2 uGlassRes;
    uniform vec2 uGlassUv;
    uniform float uGlassMarked;
  #endif
  uniform float uGlassReflection;
  uniform float uGlassShine;
  // Whether this draws the far glass's solid surfaces alone
  // (createGlassLayer's SOLID_ORDER: GLASS_SOLID, GLASS_SOLID_BEHIND or
  // GLASS_SOLID_UNDER)
  uniform float uGlassSolid;
  // Which glass this draws (GLASS_TWIN, 0 the nearest), and the places of
  // the nearest glass and its depth (createGlassIds)
  uniform float uGlassPass;
  uniform sampler2D uGlassIds;
  uniform sampler2D uGlassDepth;
  varying vec3 vGlassDir;
  varying vec2 vGlassAt;
  varying vec2 vGlassStack;
  varying float vGlassUp;
  varying float vGlassAbove;
  ${IDS_DECODE}
  #ifdef GLASS_SCREEN
    // How much the copy after the far glass holds, at uv (on the frame),
    // what lies behind this piece: where it is the nearest glass (or its
    // stack is: glassMate), or no glass is (createGlassIds). Elsewhere
    // another piece is the nearest glass: that copy has it left out, and
    // has this one there among the far glass, if it lies behind that one.
    float glassBehind(vec2 uv) {
      ivec2 at = clamp(
        ivec2(uv * uGlassRes),
        ivec2(0),
        ivec2(uGlassRes) - 1
      );
      vec4 id = texelFetch(uGlassIds, at, 0);
      return id == vec4(0.0) ? 1.0 : glassMate(id);
    }
    // The frame copy at uv (on the frame), clamped to the screen's edges,
    // at level lod of its mipmaps, premultiplied: its copy after the far
    // glass where that holds what lies behind this piece (in the pass with
    // the glass: glassBehind), as much as far has it (1: the ray leaves
    // through the piece's side or top, behind which the far glass and its
    // own far side lie), else its copy before; the change eased over a
    // pixel either side (\`ease\`, 4 reads of the places), so that the place
    // seen moving by a hair changes it by no more. The frame lies in the
    // copy's corner, uGlassUv of it (createFrameCopy).
    vec4 glassTap(vec2 uv, float lod, float far, bool ease) {
      uv = clamp(uv, vec2(0.0), vec2(1.0));
      if (uGlassFarOn < 0.5) {
        far = 0.0;
      } else if (ease) {
        vec2 px = 0.75 / uGlassRes;
        far *= 0.25 * (
          glassBehind(uv + vec2(-px.x, -px.y))
          + glassBehind(uv + vec2(px.x, -px.y))
          + glassBehind(uv + vec2(-px.x, px.y))
          + glassBehind(uv + vec2(px.x, px.y))
        );
      } else {
        far *= glassBehind(uv);
      }
      // (one read where one copy is all of it: the main pass's, always)
      if (far <= 0.0) return textureLod(uGlassCopy, uv * uGlassUv, lod);
      if (far >= 1.0) return textureLod(uGlassFarCopy, uv * uGlassUv, lod);
      return mix(
        textureLod(uGlassCopy, uv * uGlassUv, lod),
        textureLod(uGlassFarCopy, uv * uGlassUv, lod),
        far
      );
    }
    // What the frame copy shows at uv (glassTap), blurred over frost ×
    // GLASS_BLUR of its height: its colour in linear light, not
    // premultiplied, and its alpha (1 in the main pass; in the front pass,
    // 0 where nothing was drawn: over the board and the interface).
    // Blurred by FROST_TAPS taps over a disc (Vogel's spiral, the same at
    // every pixel), weighted as a Gaussian, each from the mipmap level as
    // coarse as the taps lie apart: smooth at every frost, where one
    // coarse level's texels magnified show as blocks, and moving smoothly
    // with what it blurs, where a coarse level, made afresh from what
    // moves under it, changes in steps.
    vec4 glassSample(vec2 uv, float frost, float far) {
      float radius = frost * ${glsl(FROST_REACH * GLASS_BLUR)} * uGlassRes.y;
      vec4 seen;
      if (radius < 0.5) {
        seen = glassTap(uv, 0.0, far, true);
      } else {
        float lod = log2(max(1.0, radius * ${glsl(FROST_SPACING)}));
        seen = vec4(0.0);
        float total = 0.0;
        for (int i = 0; i < ${FROST_TAPS}; i++) {
          float r = sqrt((float(i) + 0.5) / ${glsl(FROST_TAPS)});
          float a = float(i) * ${glsl(GOLDEN_ANGLE)};
          float w = exp(-2.0 * r * r);
          seen += w * glassTap(
            uv + vec2(cos(a), sin(a)) * r * radius / uGlassRes,
            lod,
            far,
            false
          );
          total += w;
        }
        seen /= total;
      }
      vec3 rgb = seen.a > 0.0 ? seen.rgb / seen.a : vec3(0.0);
      return vec4(sRGBTransferEOTF(vec4(rgb, 1.0)).rgb, seen.a);
    }
  #endif
  // How far the ray d from p (in the piece's frame) runs inside the piece
  float glassPath(vec3 p, vec3 d) {
    #ifdef RIM_CYLINDER
      float h = uRimSize.y;
      float r = uRimSize.x;
      float ty = d.y > 1e-5 ? (h - p.y) / d.y : d.y < -1e-5 ? -p.y / d.y : 1e3;
      float a = dot(d.xz, d.xz);
      float b = dot(p.xz, d.xz);
      float c = dot(p.xz, p.xz) - r * r;
      float ts = a > 1e-6 ? (-b + sqrt(max(b * b - a * c, 0.0))) / a : 1e3;
      return max(min(ty, ts), 0.0);
    #else
      vec3 h = vec3(uRimSize.x, uRimSize.y, uRimSize.x);
      vec3 t = (h - sign(d) * p) / max(abs(d), vec3(1e-5));
      return max(min(t.x, min(t.y, t.z)), 0.0);
    #endif
  }
  // The thickness a theme's alpha is for: a flat face on, a capstone's
  // height
  float glassRef() {
    #ifdef RIM_CYLINDER
      return uRimSize.y;
    #else
      return 2.0 * uRimSize.y;
    #endif
  }
`;

// After <alphamap_fragment>, past the piece's colour and its slot
// (TEXTURE_FRAGMENT's texKind and matB): how much of what is behind the
// surface hides (its alpha, the material's opacity being 1), its frost (from
// a glass slot's roughness, textures.js glassRoughness), and its colour
// whitened by frost as lowFrost does, in sRGB
const FROST = /* glsl */ `
  float glassAlpha = clamp(diffuseColor.a, 0.0, 1.0);
  #ifndef GLASS_SCREEN
    if (uGlassSolid > 0.5 && glassAlpha < 1.0) discard;
  #endif
  float glassFrost = texKind == 4
    ? clamp((matB.x - ${glsl(GLASS_ROUGHNESS)}) / ${glsl(
  GLASS_FROST_ROUGHNESS
)}, 0.0, 1.0)
    : 0.0;
  float glassK = (1.0 - glassAlpha) * glassFrost;
  diffuseColor.rgb = sRGBTransferEOTF(vec4(mix(
    sRGBTransferOETF(vec4(diffuseColor.rgb, 1.0)).rgb,
    vec3(1.0),
    ${glsl(GLASS_FROST_WHITE)} * glassK
  ), 1.0)).rgb;
`;

// In <opaque_fragment>'s place: the glass's colour, premultiplied (the
// material's premultipliedAlpha), so that what it reflects is not dimmed by
// its alpha; or, High's patch (GLASS_SCREEN), what lies behind the glass,
// refracted, with the copy's alpha (no glass colour, no highlights: the
// front pass draws those over it)
const COMPOSE = /* glsl */ `
  vec3 glassToEye = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(vViewPosition);
  #ifdef GLASS_SCREEN
    float glassL = glassPath(vRimPos, normalize(vGlassDir));
    vec3 glassRay = refract(-glassToEye, normal, 1.0 / ior);
    vec4 glassClip = projectionMatrix
      * vec4(-vViewPosition + glassRay * glassL, 1.0);
    vec2 glassUv = glassClip.xy / glassClip.w * 0.5 + 0.5;
    // How high above the piece's base the ray leaves it: through its base
    // (none), it sees what lies under the piece, not the glass behind it
    // nor its own far side (the copy before them); but as much as there
    // is air under the piece (lifted, carried, coming down), where the
    // glass under it is behind it as any other
    float glassExit = vGlassAbove
      + (vec4(glassRay, 0.0) * viewMatrix).y * glassL;
    gl_FragColor = glassSample(
      glassUv,
      glassFrost,
      max(
        smoothstep(0.0, ${glsl(2 * GLASS_FAR_LIFT)}, glassExit),
        clamp(vGlassStack.x / ${glsl(SELECTED_LIFT)}, 0.0, 1.0)
      )
    );
  #else
  float glassNdotV = clamp(abs(dot(normal, glassToEye)), 0.0, 1.0);
  float glassF0 = pow((ior - 1.0) / (ior + 1.0), 2.0);
  // What the surface reflects rather than lets through
  float glassF = glassF0 + (1.0 - glassF0) * pow(1.0 - glassNdotV, 5.0);
  // The environment's reflection scaled (uGlassReflection), and the whole
  // shine as much as the camera's tilt shows it (uGlassShine)
  vec3 glassSpecular = (reflectedLight.directSpecular
    + reflectedLight.indirectSpecular * uGlassReflection) * uGlassShine;
    if (glassPass > 1.5) {
      // The far side (GLASS_FAR_SIDE), seen from inside the piece: no
      // colour of its own where it is plain glass (the near surface's
      // absorption is the whole path's), but its border, as much more
      // solid than its fill as it is (whole where it is opaque: cut out
      // there, only its soft edges would be drawn, hairlines that shimmer
      // as the view moves), and what it reflects back in (glass to air:
      // Fresnel's, whole past the critical angle), GLASS_FAR_SHINE of it.
      // Its opaque faces and edges are the opaque sides'
      // (innerSideMaterial).
      if (pieceAlpha >= 1.0) discard;
      float glassSin2 = ior * ior * (1.0 - glassNdotV * glassNdotV);
      float glassIn = glassSin2 >= 1.0
        ? 1.0
        : glassF0 + (1.0 - glassF0) * pow(1.0 - sqrt(1.0 - glassSin2), 5.0);
      float glassBand = rimAmount * clamp(
        (uRimAlpha - pieceAlpha) / max(1.0 - pieceAlpha, 1e-3),
        0.0,
        1.0
      );
      // (both faded out where the far side is seen edge on, at the
      // piece's outline: there they are lines thinner than a pixel, which
      // shimmer as the view moves; and where it turns to face down, round
      // to its base, which is left out (FAR): cut off there at once, a
      // border's band on that rounding ends in a hard edge, which moves a
      // row of pixels at a time, and a thin one's is a dotted line)
      float glassFace = smoothstep(0.15, 0.4, glassNdotV) * smoothstep(
        -0.5,
        -0.5 + max(0.25, 2.0 * fwidth(vGlassUp)),
        vGlassUp
      );
      glassBand *= glassFace;
      vec3 glassRgb = (totalDiffuse + totalEmissiveRadiance) * glassBand
        + glassSpecular * glassIn * glassFace * ${glsl(GLASS_FAR_SHINE)};
      float glassOut = clamp(
        max(glassBand, max(glassRgb.r, max(glassRgb.g, glassRgb.b))),
        1e-4,
        1.0
      );
      gl_FragColor = vec4(glassRgb / glassOut, glassOut);
    } else if (glassAlpha >= 1.0) {
      // An opaque surface of a glass piece, as an opaque piece's
      gl_FragColor = vec4(outgoingLight, 1.0);
    } else {
      // Absorption: the longer the path through the piece, the deeper;
      // frost raises the cover as lowFrost does
      float glassL = glassPath(vRimPos, normalize(vGlassDir));
      float glassT = pow(1.0 - glassAlpha, clamp(glassL / glassRef(), 0.6, 6.0));
      float glassCover = mix(1.0 - glassT, 1.0, ${glsl(
        GLASS_FROST_COVER
      )} * glassFrost);
      float glassThrough = (1.0 - glassCover) * (1.0 - glassF);
      vec3 glassRgb = totalDiffuse * glassCover * (1.0 - glassF)
        + glassSpecular + totalEmissiveRadiance;
      float glassOut = 1.0 - glassThrough;
      gl_FragColor = vec4(glassRgb / max(glassOut, 1e-4), glassOut);
    }
  #endif
`;

// At the shader's end, past three.js's premultiplying: no channel over the
// alpha (a highlight brighter than the glass is solid), so that the colour
// is valid premultiplied colour, which the page composites over the DOM
// (rgb over alpha is undefined there: some browsers clamp it to grey); and
// the far glass as much as it is kept (FAR's glassKeep)
const VALID = /* glsl */ `
  #ifndef GLASS_SCREEN
    gl_FragColor.a = min(1.0, max(gl_FragColor.a,
      max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b))));
    gl_FragColor *= glassKeep;
  #endif
`;

const SIDES_VERTEX_HEAD = /* glsl */ `
  attribute vec2 aGlassStack;
  varying vec2 vGlassStack;
  varying vec2 vGlassAt;
`;
const SIDES_VERTEX = /* glsl */ `
  vGlassAt = rimModel[3].xz;
  vGlassStack = aGlassStack;
`;
const SIDES_FRAGMENT_HEAD = /* glsl */ `
  uniform sampler2D uGlassIds;
  uniform float uGlassSides;
  varying vec2 vGlassStack;
  varying vec2 vGlassAt;
  ${IDS_DECODE}
`;
const SIDES_FRAGMENT = /* glsl */ `
  float glassStraight = 1.0;
  if (uGlassSides > ${glsl(GLASS_SIDES_ALL + 0.5)}) {
    vec4 glassNearest = texelFetch(uGlassIds, ivec2(gl_FragCoord.xy), 0);
    float glassOf = glassNearest == vec4(0.0) ? 1.0 : glassMate(glassNearest);
    glassStraight = smoothstep(
      ${glsl(SIDES_BENT)},
      ${glsl(SIDES_STRAIGHT)},
      glassOf
    );
    if (uGlassSides > ${glsl(GLASS_SIDES_OWN + 0.5)}) {
      // (bent: as much as they are not straight, in the copy till they lie
      // on the nearest's stack)
      if (glassOf >= ${glsl(GLASS_SELF)}) discard;
      glassStraight = 1.0 - glassStraight;
    } else if (glassStraight <= 0.0) discard;
  }
`;
// (at the end: the sides at as much alpha as they are straight, or bent)
const SIDES_ALPHA = /* glsl */ `
  gl_FragColor.a *= glassStraight;
`;
// A see-through piece's opaque sides' material (materials.js
// innerSideMaterial) drawn as its pass (uGlassSides) has it: in the pass
// with the glass at High, its sides behind the nearest glass among the far
// glass, and its own over its patch (createGlassLayer); else all of them
export function glassSides(inner) {
  const own = inner.onBeforeCompile;
  inner.onBeforeCompile = (shader) => {
    own(shader);
    shader.vertexShader = afterChunk(
      afterChunk(shader.vertexShader, "common", SIDES_VERTEX_HEAD),
      "project_vertex",
      SIDES_VERTEX
    );
    shader.fragmentShader = afterChunk(
      afterChunk(
        shader.fragmentShader,
        "clipping_planes_pars_fragment",
        SIDES_FRAGMENT_HEAD
      ),
      "clipping_planes_fragment",
      SIDES_FRAGMENT
    );
    shader.fragmentShader = afterChunk(
      shader.fragmentShader,
      "dithering_fragment",
      SIDES_ALPHA
    );
  };
  return inner;
}

// The glass patch on a piece material's shader (after its own)
const patch = (shader, uniforms) => {
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = afterChunk(
    afterChunk(shader.vertexShader, "common", VERTEX_HEAD),
    "project_vertex",
    VERTEX
  );
  let fragment = afterChunk(
    shader.fragmentShader,
    "clipping_planes_pars_fragment",
    FRAGMENT_HEAD
  );
  fragment = afterChunk(fragment, "clipping_planes_fragment", FAR);
  fragment = afterChunk(fragment, "alphamap_fragment", FROST);
  fragment = replaceChunk(fragment, "opaque_fragment", COMPOSE);
  shader.fragmentShader = afterChunk(fragment, "dithering_fragment", VALID);
};

// The uniforms of a piece material its glass needs, with the glass ones at
// their defaults where it has none
const uniformsOf = (material) => ({
  ...glassUniforms(),
  ...material.userData.uniforms,
});

// A material of `material` (pieceMaterial's) patched as glass, with
// `settings` and `defines` (three.js's PHYSICAL defines kept): its colours,
// slots and uniforms shared with it (setPieceColors, setPieceMaterials and
// setPieceBorder on it set this too), its layers as it has them
// (setMaterialDetail sets this as a tier does)
const glassOf = (material, settings, defines, own = {}) => {
  const glass = new MeshPhysicalMaterial({
    roughness: material.roughness,
    metalness: material.metalness,
    ...settings,
  });
  glass.specularIntensity = GLASS_SPECULAR;
  glass.ior = GLASS_IOR;
  glass.sheen = material.sheen;
  glass.clearcoat = material.clearcoat;
  glass.color = material.color;
  glass.userData.layered = material.userData.layered;
  glass.userData.uniforms = material.userData.uniforms;
  glass.defines = { ...material.defines, ...defines };
  const uniforms = { ...uniformsOf(material), ...own };
  glass.onBeforeCompile = (shader) => {
    material.onBeforeCompile(shader);
    patch(shader, uniforms);
  };
  return glass;
};

// A glass material of `material` (pieceMaterial's): GLASS_FAKE, premultiplied
// and see-through, drawn in the front pass at Medium and High, as the
// nearest glass, or as `pass` has it (GLASS_TWIN: both its sides, in one
// draw; three.js would draw a see-through material's two sides one after
// the other, but for forceSinglePass). The twin's program is the nearest
// glass's but for its two sides.
export function glassMaterial(material, pass = 0) {
  const twin = pass === GLASS_TWIN;
  return glassOf(
    material,
    {
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
      side: twin ? DoubleSide : FrontSide,
      forceSinglePass: twin,
      // (the twin pushed back by a hair: where the far side meets what the
      // piece stands on, along its base's edge, the surface there wins)
      polygonOffset: twin,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    },
    { GLASS_FAKE: "" },
    { uGlassPass: { value: pass } }
  );
}

// High's patch of a glass piece (GLASS_SCREEN): drawn in each pass with the
// piece's own geometry, instances and vertex shader (so exactly over the
// glass as the front pass draws it), with no blending, after the pass's
// frame copy (among the transparent things, after the copy's hook:
// createGlassLayer's orders), the copy sampled where the refracted ray
// leaves the piece, premultiplied by the copy's alpha (opaque in the main
// pass, whose copy is; see-through in the front pass, where its copy is).
// It writes its depth, pushed back by a hair (polygon offset), so that the
// nearest patch wins where two overlap, and the piece's own near surface,
// glass and opaque sides, at the same depth, still draw over it. It leaves
// alone the pixels a glass piece's opaque sides are drawn on (the
// stencil's MARK, createGlassLayer).
export function glassPatchMaterial(material) {
  const patch = glassOf(
    material,
    {
      transparent: true,
      blending: NoBlending,
      premultipliedAlpha: true,
      depthWrite: true,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    },
    { GLASS_SCREEN: "" },
    { uGlassPass: { value: 0 } }
  );
  patch.stencilWrite = true;
  patch.stencilWriteMask = 0;
  patch.stencilFunc = NotEqualStencilFunc;
  patch.stencilRef = MARK;
  patch.stencilFail = KeepStencilOp;
  patch.stencilZFail = KeepStencilOp;
  patch.stencilZPass = KeepStencilOp;
  return patch;
}

// The stencil's mark of the pixels a glass piece's opaque sides are drawn
// on, which no patch covers
const MARK = 1;

// A frame copy's hook: a mesh of one degenerate triangle, drawn (as
// nothing) among the transparent things, after the opaque things, the
// board's marks and the contact shades, and before the patches that sample
// its copy
export function hookMaterial() {
  return new MeshBasicMaterial({
    colorWrite: false,
    depthWrite: false,
    depthTest: false,
    transparent: true,
  });
}
export function hookGeometry() {
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3)
  );
  return geometry;
}

// The multiple of which High's frame copy is made, for a frame `height` px
// high, with mipmaps (createFrameCopy). Frost samples the copy's levels to
// lod log2(FROST_REACH · FROST_SPACING · GLASS_BLUR · height) at frost 1
// (glassSample), trilinearly, less than log2(GLASS_BLUR · height): so down
// to level D, the floor of that, plus one at most. Each level from 1 to D
// is made from the one above it, and how a level made from an odd-sized one is
// filtered is the implementation's choice (OpenGL ES 3.0 §3.8.10: a plain
// box on some, which drops the odd row and under-blurs; weighted on
// others), so that frost would blur differently from one GPU to the next.
// With the copy a multiple of 2^D each way, levels 0 to D − 1 are all even
// sized, and every level frost samples is an exact 2 × 2 box everywhere
// (at 1280 × 800's 980 × 582, D is 4: a multiple of 16).
export function copyMultiple(height) {
  const most = GLASS_BLUR * height;
  return most >= 1 ? 2 ** (Math.floor(Math.log2(most)) + 1) : 1;
}

// High: copies of the frame as a pass has drawn it when a hook of it is
// drawn, into one RGBA8 texture (4 bytes a pixel, a third more with
// mipmaps, which frost needs), shared through `uniforms` (glassUniforms'):
// the drawing buffer's size, or, with mipmaps, that rounded up to
// copyMultiple's, the frame in its corner (uGlassUv of it, so that a
// sample of the frame's place is the same texel as unpadded) and the
// frame's last column and row stretched over the margin (clamped, as the
// texture's edge is: no black or stale texel for frost to blur in). The
// margin costs two thin copies and three blits a frame (no extra pass),
// and up to copyMultiple − 1 texels each way. Returns { hook () (a hook
// mesh: drawn, it takes a copy), bytes () (the texture's, 0 without one),
// setMips (on), taken () (the copies taken since newFrame ()), newFrame (),
// free () (lets the texture go: nothing is kept while no glass shows),
// dispose () }.
export function createFrameCopy(
  renderer,
  uniforms = glassUniforms(),
  name = "uGlassCopy"
) {
  const geometry = hookGeometry();
  const material = hookMaterial();
  let texture = null;
  let mips = false;
  // The copies taken since newFrame
  let taken = 0;
  // The margin's GL objects, for the frame size and texture they were made
  // for: the frame's last column and last row (each a texture of its own,
  // filled by a copy), framebuffers to blit from them, and one onto the
  // copy's level 0
  let margin = null;
  // (those of a context lost since are let go, not deleted: deleting them
  // would be an error)
  const freeMargin = () => {
    if (margin) {
      const gl = renderer.getContext();
      [margin.column, margin.row]
        .filter((t) => gl.isTexture(t))
        .forEach((t) => gl.deleteTexture(t));
      [margin.fromColumn, margin.fromRow, margin.onto]
        .filter((f) => gl.isFramebuffer(f))
        .forEach((f) => gl.deleteFramebuffer(f));
      margin = null;
    }
  };
  const free = () => {
    freeMargin();
    if (texture) {
      texture.dispose();
      texture = null;
      uniforms[name].value = null;
    }
  };
  const makeMargin = (gl, w, h, handle) => {
    const strip = (width, height) => {
      const t = gl.createTexture();
      renderer.state.bindTexture(gl.TEXTURE_2D, t, gl.TEXTURE0);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
      return t;
    };
    const framebuffer = (t) => {
      const f = gl.createFramebuffer();
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, f);
      gl.framebufferTexture2D(
        gl.READ_FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        t,
        0
      );
      return f;
    };
    const read = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    const column = strip(1, h);
    const row = strip(w, 1);
    renderer.state.unbindTexture();
    margin = {
      w,
      h,
      handle,
      column,
      row,
      fromColumn: framebuffer(column),
      fromRow: framebuffer(row),
      onto: framebuffer(handle),
    };
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
  };
  // The frame's last column and row over the copy's margin, right and top
  // (and their corner the frame's corner), from the framebuffer being read
  const fillMargin = (gl, w, h, W, H, handle) => {
    if (W === w && H === h) {
      return;
    }
    if (
      !margin ||
      margin.w !== w ||
      margin.h !== h ||
      margin.handle !== handle
    ) {
      freeMargin();
      makeMargin(gl, w, h, handle);
    }
    renderer.state.bindTexture(gl.TEXTURE_2D, margin.column, gl.TEXTURE0);
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w - 1, 0, 1, h);
    renderer.state.bindTexture(gl.TEXTURE_2D, margin.row, gl.TEXTURE0);
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, h - 1, w, 1);
    renderer.state.unbindTexture();
    // (a blit is clipped by the scissor; the strips are single-sampled, so
    // they may be stretched, which the multisampled frame may not be)
    const read = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    const draw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
    const scissor = gl.isEnabled(gl.SCISSOR_TEST);
    if (scissor) gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, margin.onto);
    const blit = (from, x0, y0, x1, y1, X0, Y0, X1, Y1) => {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from);
      gl.blitFramebuffer(
        x0,
        y0,
        x1,
        y1,
        X0,
        Y0,
        X1,
        Y1,
        gl.COLOR_BUFFER_BIT,
        gl.NEAREST
      );
    };
    if (W > w) blit(margin.fromColumn, 0, 0, 1, h, w, 0, W, h);
    if (H > h) blit(margin.fromRow, 0, 0, w, 1, 0, h, w, H);
    if (W > w && H > h) blit(margin.fromRow, w - 1, 0, w, 1, w, h, W, H);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
    if (scissor) gl.enable(gl.SCISSOR_TEST);
  };
  // A copy of the frame as drawn so far
  const take = () => {
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const m = mips ? copyMultiple(h) : 1;
    const W = Math.ceil(w / m) * m;
    const H = Math.ceil(h / m) * m;
    if (
      !texture ||
      texture.image.width !== W ||
      texture.image.height !== H ||
      texture.userData.mips !== mips
    ) {
      free();
      texture = new FramebufferTexture(W, H);
      texture.magFilter = LinearFilter;
      texture.minFilter = mips ? LinearMipmapLinearFilter : LinearFilter;
      texture.userData.mips = mips;
      uniforms[name].value = texture;
    }
    // (the frame alone: three's copyFramebufferToTexture copies the
    // texture's whole size; initTexture allocates it the first time)
    renderer.initTexture(texture);
    const handle = renderer.properties.get(texture).__webglTexture;
    renderer.state.bindTexture(gl.TEXTURE_2D, handle, gl.TEXTURE0);
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, w, h);
    renderer.state.unbindTexture();
    if (mips) {
      fillMargin(gl, w, h, W, H, handle);
      renderer.state.bindTexture(gl.TEXTURE_2D, handle, gl.TEXTURE0);
      gl.generateMipmap(gl.TEXTURE_2D);
      renderer.state.unbindTexture();
    }
    uniforms.uGlassRes.value.set(w, h);
    uniforms.uGlassUv.value.set(w / W, h / H);
    taken++;
  };
  return {
    hook() {
      const made = new InstancedMesh(geometry, material, 1);
      made.frustumCulled = false;
      made.visible = false;
      made.onBeforeRender = take;
      return made;
    },
    bytes: () =>
      texture
        ? Math.round(
            texture.image.width *
              texture.image.height *
              4 *
              (texture.userData.mips ? 4 / 3 : 1)
          )
        : 0,
    setMips(on) {
      mips = Boolean(on);
    },
    taken: () => taken,
    // (counts the copies taken from none again)
    newFrame() {
      taken = 0;
    },
    free,
    dispose() {
      free();
      geometry.dispose();
      material.dispose();
    },
  };
}

// The places of the nearest glass on each pixel, at Medium and High: a
// render target of the drawing buffer's size (RGBA8, 4 bytes a pixel, and
// a depth buffer), into which, before the pass with the glass, the glass
// meshes' twins (`add`ed, with `material`, which these make) draw where
// each piece stands in the room (x and z, GLASS_IDS_RANGE) and the air
// under it, the nearest winning, over nothing (0: a place far off the
// board). The far glass (GLASS_TWIN) reads it, shared through `uniforms`
// (glassUniforms'), and its depth buffer, a texture (uGlassDepth: the
// nearest glass surface's depth, for GLASS_SOLID_BEHIND: DEPTH_COMPONENT24,
// as the depth renderbuffer it stands in for was). The twins are drawn
// from a scene of their own, with no lamps: so their program is the one
// `compile` makes, and three.js's state of the lamps, which it keeps for
// each scene, is the scene's own (drawn through the scene with no lamps,
// it changed twice a frame, and every lit material's program was set up
// again with it). Returns { material, add (mesh), remove (mesh), draw
// (camera) (its draw calls), compile (camera), prepare (camera) (compile's
// program, made but not waited for: → the materials it was made for),
// bytes (), free (), dispose () }.
const IDS_VERTEX = /* glsl */ `
  attribute vec2 aGlassStack;
  varying vec2 vGlassAt;
  varying float vGlassAir;
  void main() {
    mat4 glassModel = modelMatrix;
    #ifdef USE_INSTANCING
      glassModel = glassModel * instanceMatrix;
    #endif
    vGlassAt = glassModel[3].xz;
    vGlassAir = aGlassStack.x;
    gl_Position = projectionMatrix * viewMatrix * glassModel
      * vec4(position, 1.0);
  }
`;
const IDS_FRAGMENT = /* glsl */ `
  varying vec2 vGlassAt;
  varying float vGlassAir;
  void main() {
    vec2 at = floor(
      clamp(vGlassAt / ${glsl(GLASS_IDS_RANGE)} + 0.5, 0.0, 1.0) * 4095.0
        + 0.5
    );
    float air = floor(
      clamp(vGlassAir / ${glsl(SELECTED_LIFT)}, 0.0, 1.0) * 255.0 + 0.5
    );
    gl_FragColor = vec4(
      floor(at.x / 16.0),
      mod(at.x, 16.0) * 16.0 + floor(at.y / 256.0),
      mod(at.y, 256.0),
      air
    ) / 255.0;
  }
`;
// (A place's 12 bits are more than a medium float holds exactly: they need
// high precision where they are written, here, and where they are read,
// in the glass's fragment shaders. Every program has it: three.js draws
// with WebGL 2 alone, whose fragment shaders (GLSL ES 3.00) must support
// highp floats, and the renderer asks for it by default; a material's own
// `precision` could only lower it.)
export function glassIdsMaterial() {
  return new ShaderMaterial({
    vertexShader: IDS_VERTEX,
    fragmentShader: IDS_FRAGMENT,
  });
}
export function createGlassIds(renderer, uniforms = glassUniforms()) {
  const material = glassIdsMaterial();
  const places = new Scene();
  let target = null;
  const clear = new Color();
  const free = () => {
    if (target) {
      target.dispose();
      target = null;
      uniforms.uGlassIds.value = null;
      uniforms.uGlassDepth.value = null;
    }
  };
  // `render` into `made`, the clear colour none, the shadow maps left
  // alone
  const into = (made, render) => {
    const saved = {
      target: renderer.getRenderTarget(),
      alpha: renderer.getClearAlpha(),
      shadows: renderer.shadowMap.needsUpdate,
    };
    renderer.getClearColor(clear);
    renderer.shadowMap.needsUpdate = false;
    renderer.setRenderTarget(made);
    renderer.setClearColor(0x000000, 0);
    try {
      return render();
    } finally {
      renderer.setClearColor(clear, saved.alpha);
      renderer.setRenderTarget(saved.target);
      renderer.shadowMap.needsUpdate = saved.shadows;
    }
  };
  return {
    material,
    add: (mesh) => places.add(mesh),
    remove: (mesh) => places.remove(mesh),
    draw(camera) {
      const gl = renderer.getContext();
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      if (!target || target.width !== w || target.height !== h) {
        free();
        target = new WebGLRenderTarget(w, h, {
          minFilter: NearestFilter,
          magFilter: NearestFilter,
          generateMipmaps: false,
          depthBuffer: true,
          stencilBuffer: false,
          // (its depth a texture: the nearest glass surface's, which the
          // far glass's solid surfaces are tested against at High,
          // GLASS_SOLID_BEHIND; the depth buffer it would have anyway)
          depthTexture: new DepthTexture(w, h),
        });
        uniforms.uGlassIds.value = target.texture;
        uniforms.uGlassDepth.value = target.depthTexture;
      }
      return into(target, () => {
        renderer.clear();
        renderer.render(places, camera);
        return renderer.info.render.calls;
      });
    },
    // Its program, made now as `draw` draws with it: a mesh of one
    // degenerate triangle drawn from the places' scene into a target of
    // its own (a pixel: any render target keys a program alike). Gives the
    // materials it drew with.
    compile(camera) {
      const geometry = hookGeometry();
      const mesh = new InstancedMesh(geometry, material, 1);
      mesh.frustumCulled = false;
      const pixel = new WebGLRenderTarget(1, 1);
      places.add(mesh);
      try {
        into(pixel, () => renderer.render(places, camera));
        return new Set([material]);
      } finally {
        places.remove(mesh);
        mesh.dispose();
        geometry.dispose();
        pixel.dispose();
      }
    },
    // The material it draws with
    materials: () => new Set([material]),
    // Its program, made now as `compile` makes it, but not waited for
    // (renderer.compile: off the page's thread where the browser compiles
    // in parallel): the materials it was made for
    prepare(camera) {
      const geometry = hookGeometry();
      const mesh = new InstancedMesh(geometry, material, 1);
      const pixel = new WebGLRenderTarget(1, 1);
      places.add(mesh);
      try {
        return into(pixel, () => renderer.compile(places, camera));
      } finally {
        places.remove(mesh);
        mesh.dispose();
        geometry.dispose();
        pixel.dispose();
      }
    },
    bytes: () => (target ? target.width * target.height * 4 : 0),
    free,
    dispose() {
      free();
      material.dispose();
    },
  };
}

// The faded pieces' meshes' keys end in this (scene.js uses it)
export const FADED = "faded";

// How long (ms, of the scene's clock) the textures glass draws with are
// kept once no glass is in view (createGlassLayer): long enough that glass
// coming in and out of view at the view's edge does not make them again
// and again
export const GLASS_KEEP_MS = 2000;

// Whether any piece of `mesh` (an instanced mesh) may show from `camera`:
// its bounding sphere, as each piece has it, inside the camera's frustum
const frustum = new Frustum();
const viewProjection = new Matrix4();
const pieceMatrix = new Matrix4();
const sphere = new Sphere();
const inView = (mesh, camera) => {
  const { geometry } = mesh;
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  mesh.updateWorldMatrix(true, false);
  camera.updateWorldMatrix(true, false);
  frustum.setFromProjectionMatrix(
    viewProjection.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse
    )
  );
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, pieceMatrix);
    sphere
      .copy(geometry.boundingSphere)
      .applyMatrix4(pieceMatrix)
      .applyMatrix4(mesh.matrixWorld);
    if (frustum.intersectsSphere(sphere)) return true;
  }
  return false;
};

// Glass behind glass (at Medium and High), per pixel: in the pass with the
// glass, before it, each pixel takes the place on the board of the nearest
// glass piece drawn there (its stack's: createGlassIds). Then
// every glass piece is drawn once among the far glass (glassMaterial at
// GLASS_TWIN: its front faces), but where it is the nearest glass, or of
// the nearest's stack,
// and where its top lies under the piece on it: so each pixel holds, over
// the opaque things, all the glass behind its nearest glass, as Medium
// draws glass (unbent), in the order of their meshes. At High the pass
// copies its frame before the far glass and after it, so that the nearest
// glass's patch bends the glass behind it, and what lies behind that: from
// the copy after, where its refracted ray is seen on pixels where it (or
// its stack) is the nearest glass, or no glass is; from the copy before
// where another piece is the nearest glass (the copy after has that one
// left out, and this one among the far glass, if it lies behind that one,
// which it would see as a ghost of itself). Then the nearest glass is
// drawn as before (its near surface, then the glass). Nothing depends on
// which pieces cover which, so nothing changes at once as the view or a
// piece moves: whatever glass is behind glass, however many, is seen
// through it, bent by the nearest (at High), not by its own.

// The render orders in the pass with the glass (the front pass): after the
// contact shades (0.75), at High the copy's hook before the far glass, the
// far glass and far sides (the twins), the copy's hook after them and the
// nearest glass's patches;
// before the near surfaces (0.9) and the nearest glass (the piece mesh
// itself, 1)
const FRONT_HOOK = 0.8;
const FAR_ORDER = 0.81;
// Each glass mesh's twin a step after the one before it, by key, so that
// their order is fixed by the mesh alone: with one order for all, three.js
// sorted them by their bounding spheres' depth in the view, which swaps two
// of them at some angles of an orbit or a board turn
const FAR_KEY_STEP = 0.001;
const FAR_HOOK = 0.85;
const FRONT_PATCH = 0.86;
// In the main pass: the copy's hook, after the board's marks and the
// contact shades, and the patches
const MAIN_HOOK = 0.92;
const MAIN_PATCH = 0.95;
// In the pass with the glass: see-through pieces' opaque sides seen
// straight through the nearest glass (of its stack, as much as they are:
// GLASS_SIDES_OWN), marked (MARK) before any copy, the nearest glass's
// patch drawn a second time over them, and they drawn over that at as much
// alpha as they are straight, before the near surfaces; and those seen
// bent, among the far glass (before it: what lies behind them, drawn after
// them, fails their depth), so that the copy after it holds them
const MARK_SIDES = 0.79;
const FAR_SIDES = 0.805;
const MARKED_PATCH = 0.865;
const DRAW_SIDES = 0.87;
// At Medium, in the pass with the glass, before the far glass: its solid
// surfaces (a glass piece's opaque faces or border), opaque, writing their
// depth, so that, as an opaque piece's, they hide what lies behind them
// (the far glass after them, the far side of their own piece) and show
// through the nearest glass even where it lies on them (a glass capstone
// on a flat whose faces are opaque). Drawn only among the far glass, the
// far glass composites in its meshes' order, writing no depth: an opaque
// face hid nothing behind it and was painted over by what was drawn after
// it, and the stack's rule (FAR's glassMate: a glass stack reads as one
// block) left out what lies under the nearest glass.
// At High the same, there, but only those behind another glass surface
// (GLASS_SOLID_BEHIND): so the copy after the far glass holds them, and
// the nearest glass's patch bends them. A piece's own nearest surfaces are
// in no copy, and a patch reads that copy only where its own piece or
// stack is the nearest glass (glassBehind): so a piece bends none of its
// own faces, unless a piece of its own stack lies before them (a lower
// flat's rim under the flat on it). As at Medium the far glass after them
// composites a top a piece is coming down on, till it lies there.
const SOLID_ORDER = 0.807;
// And at High, before both of the pass's copies (at MARK_SIDES, through
// its hook, before the sides are marked): the top under a piece whose base
// is glass (GLASS_SOLID_UNDER: the top of the flat a glass capstone stands
// on), blended, writing no depth, as much as the piece is near to lying on
// it. A ray through that piece's base reads the copy before the far glass,
// which would hold none of it. Nothing else is drawn so early: that copy
// is read by every patch whose ray leaves through its base or lands where
// another piece is the nearest glass, a piece's own among them, which
// would bend its own faces from it. Only the flats' meshes that carry such
// a piece are drawn (their `userData.glassUnder`, as the scene writes its
// pieces): none where no glass lies on a flat.

// The glass of a scene's pieces: what draws each piece mesh at the mode in
// use. `materials` are the solid pieces' materials, keyed as their meshes are
// ("1flat"), `uniforms` glassUniforms' (shared with them). At "today" nothing
// changes: see-through meshes are drawn as they always were. At "fake" and
// "screen" a glass mesh takes its glass material, and the far glass and
// the far sides (a twin of it at GLASS_TWIN) and the places of the nearest
// (createGlassIds) are drawn with it. Either way a see-through mesh is
// drawn in the pass with the glass (the front pass), with its near surface
// (its depth, nearest
// first) and its opaque sides, and casts its shadow there (the shadow maps
// are drawn in the front pass); the main pass leaves it out. At "screen"
// the main pass takes one copy of its frame, the pass with the glass two
// (before the far glass and after it, each a texture of its own), and
// each draws the patches from them. While no glass piece is in view,
// none of that is drawn or copied (no pass, target or copy is paid for),
// and the textures are let go of GLASS_KEEP_MS after (at once if the theme
// has no glass), by the scene's clock: `clock` () is its time in seconds,
// and `later` (at, then) calls `then` once it has reached `at` (one at a
// time; none with null), so that a scene drawing no frame lets go of them
// too. A glass mesh none of whose pieces is in view draws no twins.
//
// Returns { setMode (mode), mode (), update ({ meshes, nearMeshes,
// innerMeshes }, looks) (after the meshes, the theme or the mode change:
// looks is pieceLooks'; → whether which meshes are glass changed), sync
// (camera) (in each frame, before it is drawn from `camera`), drawIds
// (camera) (before the pass with the glass), precompile (camera) (with
// the scene's: the places' program), prepare (camera) (that program,
// made but not waited for, as the scene's prepare: → the materials it was
// made for), isGlass (key), hasGlass (),
// patchesShown () (the patches shown), frontOnly () (what the main pass
// leaves out: the far glass), inFront (on, opaque) (`on`: the hook and
// patches as the pass with the glass draws them, `opaque` marked and drawn
// over them; else as the main pass does), materials () (for applyTier),
// stats (), restore () (after a context restored), dispose () }.
export function createGlassLayer(
  scene,
  renderer,
  {
    materials,
    uniforms = glassUniforms(),
    clock = () => performance.now() / 1000,
    later = () => {},
  } = {}
) {
  let mode = "today";
  // By key: the nearest glass (the piece mesh's own), the far glass, and
  // the patch
  const glassOfKey = {};
  const farOfKey = {};
  const patchOfKey = {};
  Object.entries(materials).forEach(([key, material]) => {
    glassOfKey[key] = glassMaterial(material);
    farOfKey[key] = glassMaterial(material, GLASS_TWIN);
    patchOfKey[key] = glassPatchMaterial(material);
  });
  // Each pass's frame copy before the far glass, and the pass with the
  // glass's after it
  const copy = createFrameCopy(renderer, uniforms);
  const farCopy = createFrameCopy(renderer, uniforms, "uGlassFarCopy");
  const copies = [copy, farCopy];
  const ids = createGlassIds(renderer, uniforms);
  // The main pass's hook, and the pass with the glass's
  const mainHook = copy.hook();
  mainHook.renderOrder = MAIN_HOOK;
  const frontHook = copy.hook();
  frontHook.renderOrder = FRONT_HOOK;
  const farHook = farCopy.hook();
  farHook.renderOrder = FAR_HOOK;
  const hooks = [mainHook, frontHook, farHook];
  scene.add(...hooks);
  // In the pass with the glass, see-through pieces' opaque sides (`sides`,
  // which it draws among the opaque things writing nothing: scene.js
  // drawFront), by hooks, each drawing those of them glassSides' pass
  // names. Those seen straight through the nearest glass (of its stack, as
  // much as they are): one marking where they show (MARK, the stencil
  // alone: they write no colour there, so that no copy holds them, and no
  // depth, so that what lies behind them is drawn), which every patch
  // leaves alone; the nearest glass's patch drawn a second time over the
  // pixels marked (`markedPatches`), and they drawn over that, writing
  // their colour and depth, at as much alpha as they are straight, as a
  // glass piece's own sides are seen through its top straight, not
  // refracted. Those seen bent: drawn among the far glass, colour and
  // depth, at as much alpha as they are not straight, so that the copy
  // after it holds them and the nearest's patch bends them (drawn straight
  // over it, they showed through it with their bent image round them). So
  // as a piece comes down to lie on a stack, or is lifted off it, the sides
  // under it go from bent to straight, or back, by degrees, never at once.
  // renderBufferDirect neither uploads a mesh's buffers (three's
  // projection does that, which is why each is also drawn among the
  // opaque things) nor calls its onBeforeRender (no piece mesh has one).
  let sides = [];
  // (a hook mesh, drawn among the transparent things at `order`, which
  // draws `meshes` () as `state` has them, with `values` of the glass
  // uniforms, then puts their materials and the uniforms back)
  const drawHook = (order, meshes, state, values, fresh = false, first) => {
    const hook = new InstancedMesh(hookGeometry(), hookMaterial(), 1);
    hook.frustumCulled = false;
    hook.visible = false;
    hook.renderOrder = order;
    const reset = () => {
      uniforms.uGlassSides.value = GLASS_SIDES_ALL;
      uniforms.uGlassMarked.value = 0;
      uniforms.uGlassSolid.value = 0;
    };
    const draw = (renderer, scene, camera, list, state, values) => {
      Object.entries(values).forEach(
        ([name, value]) => (uniforms[name].value = value)
      );
      list.forEach((mesh) => {
        const { material } = mesh;
        const saved = {};
        Object.keys(state).forEach((key) => (saved[key] = material[key]));
        Object.assign(material, state);
        mesh.modelViewMatrix.multiplyMatrices(
          camera.matrixWorldInverse,
          mesh.matrixWorld
        );
        mesh.normalMatrix.getNormalMatrix(mesh.modelViewMatrix);
        try {
          renderer.renderBufferDirect(
            camera,
            scene,
            mesh.geometry,
            material,
            mesh,
            null
          );
        } finally {
          Object.assign(material, saved);
        }
      });
      reset();
    };
    hook.onBeforeRender = (renderer, scene, camera) => {
      // (`first`: { meshes, state, values }, drawn before the hook's own,
      // where two draws lie next to each other in the order: one hook, and
      // so one draw of nothing, for both)
      if (first) {
        draw(
          renderer,
          scene,
          camera,
          first.meshes(),
          first.state,
          first.values
        );
      }
      const list = meshes();
      // (`fresh`: the hook's own material drawn first, as nothing, so that
      // three.js uploads the uniforms of a material it drew last, which it
      // skips while one material follows itself)
      if (fresh && list.length) {
        renderer.renderBufferDirect(
          camera,
          scene,
          hook.geometry,
          hook.material,
          hook,
          null
        );
      }
      draw(renderer, scene, camera, list, state, values);
    };
    scene.add(hook);
    return hook;
  };
  // (marked: the stencil alone; drawn: colour and depth, and the straight
  // ones blended, which changes no program: three.js chooses a program by
  // `transparent` only as it makes one, and makes the sides' among the
  // opaque things, where they are drawn first in each frame)
  const sidesOf = () => sides;
  // (and before the marks, the tops under glass, GLASS_SOLID_UNDER: the
  // far glass of the flats that carry a piece whose base is glass; nothing
  // lies on a wall or a capstone)
  const underShown = () =>
    Object.keys(made)
      .filter(
        (key) =>
          key.endsWith("flat") &&
          made[key].far.visible &&
          made[key].mesh.userData.glassUnder
      )
      .map((key) => made[key].far);
  const markSides = drawHook(
    MARK_SIDES,
    sidesOf,
    {
      colorWrite: false,
      depthWrite: false,
      stencilWrite: true,
      stencilFunc: AlwaysStencilFunc,
      stencilRef: MARK,
      stencilZPass: ReplaceStencilOp,
    },
    { uGlassSides: GLASS_SIDES_OWN },
    false,
    {
      meshes: underShown,
      state: {},
      values: { uGlassSolid: GLASS_SOLID_UNDER },
    }
  );
  const drawn = { colorWrite: true, depthWrite: true, stencilWrite: false };
  const farSides = drawHook(
    FAR_SIDES,
    sidesOf,
    { ...drawn, transparent: true },
    {
      uGlassSides: GLASS_SIDES_FAR,
    }
  );
  const markedPatches = drawHook(
    MARKED_PATCH,
    () => (sides.length ? layer.patchesShown() : []),
    { depthWrite: false, stencilFunc: EqualStencilFunc },
    { uGlassMarked: 1 },
    true
  );
  const drawSides = drawHook(
    DRAW_SIDES,
    sidesOf,
    { ...drawn, transparent: true },
    { uGlassSides: GLASS_SIDES_OWN }
  );
  const sideHooks = [markSides, farSides, markedPatches, drawSides];
  // (Medium: the far glass's solid surfaces, SOLID_ORDER, drawn by their
  // twins writing depth, as uGlassSolid has them; not `fresh`: what is
  // drawn before them, the opaque things and the contact shades, is never
  // a twin, so three.js uploads each twin's uniforms)
  const solidGlass = drawHook(
    SOLID_ORDER,
    () => layer.frontOnly(),
    { depthWrite: true },
    { uGlassSolid: GLASS_SOLID }
  );
  // (High: those behind another glass surface, there too)
  const solidBehind = drawHook(
    SOLID_ORDER,
    () => layer.frontOnly(),
    { depthWrite: true },
    { uGlassSolid: GLASS_SOLID_BEHIND }
  );
  const ownHooks = [...sideHooks, solidGlass, solidBehind];
  // By key: the mesh its twins were made for, and they: its far glass and
  // far side (one twin), its patch and its places (createGlassIds)
  const made = {};
  // The keys drawn as glass now
  let glassy = new Set();
  let parts = { meshes: {} };
  // Whether the hooks and patches are as the pass with the glass draws them
  let withGlass = false;
  // The draw calls of the last drawing of the places (drawIds)
  let idCalls = 0;

  const twinsOf = (set) => [set.far, set.patch, set.ids];
  const drop = (key) => {
    const set = made[key];
    if (set) {
      twinsOf(set).forEach((mesh) => {
        scene.remove(mesh);
        ids.remove(mesh);
        // (its instances' buffers are the mesh's: three deletes those of
        // an instanced mesh disposed, so it lets go of them first)
        mesh.instanceMatrix = new InstancedBufferAttribute(
          new Float32Array(16),
          16
        );
        mesh.instanceColor = null;
        mesh.dispose();
      });
      delete made[key];
    }
  };
  // A mesh drawn over `mesh`'s pieces, as it has them, with `material`
  // (made with none: its instances are the mesh's)
  const twin = (mesh, material) => {
    const made = new InstancedMesh(mesh.geometry, material, 0);
    made.instanceMatrix = mesh.instanceMatrix;
    made.instanceColor = mesh.instanceColor;
    made.frustumCulled = false;
    made.visible = false;
    return made;
  };
  // Its twins, for the mesh it has now
  const ensure = (key, mesh) => {
    if (made[key] && made[key].mesh === mesh) {
      return made[key];
    }
    drop(key);
    const patch = twin(mesh, patchOfKey[key]);
    patch.castShadow = false;
    patch.receiveShadow = false;
    // (the far glass and far side take the lamps' shadows as the mesh
    // does, and cast none: the mesh casts the piece's. So no shadow map
    // draws them: they draw what casts alone.)
    const far = twin(mesh, farOfKey[key]);
    far.castShadow = false;
    far.receiveShadow = true;
    far.renderOrder =
      FAR_ORDER + FAR_KEY_STEP * Object.keys(farOfKey).indexOf(key);
    const places = twin(mesh, ids.material);
    places.instanceColor = null;
    places.castShadow = false;
    places.receiveShadow = false;
    scene.add(patch, far);
    ids.add(places);
    made[key] = { mesh, patch, far, ids: places };
    return made[key];
  };

  const solidKey = (key) => !key.endsWith(FADED) && Boolean(materials[key]);
  // The keys of the glass meshes in view, as the last sync found them
  let shown = [];
  const shownGlass = () => shown;
  // When glass was last in view, by the clock; and whether the textures
  // wait to be let go of (GLASS_KEEP_MS after)
  let seen = -Infinity;
  let keeping = false;
  const freeAll = () => {
    copies.forEach((made) => made.free());
    ids.free();
  };
  const stopKeep = () => {
    if (keeping) later(null);
    keeping = false;
  };
  const expire = () => {
    keeping = false;
    if (!shown.length) freeAll();
  };

  const layer = {
    setMode(next) {
      mode = GLASS_MODES.includes(next) ? next : "today";
    },
    mode: () => mode,
    update(next, looks) {
      parts = next;
      const last = glassy;
      glassy = new Set();
      let frosted = false;
      Object.keys(parts.meshes).forEach((key) => {
        if (!solidKey(key)) return;
        const mesh = parts.meshes[key];
        const look = looks && looks[key[0]] && looks[key[0]][key.slice(1)];
        const glass =
          mode !== "today" &&
          Boolean(look) &&
          Object.values(look.glass).some(Boolean);
        if (glass) {
          glassy.add(key);
          Object.entries(look.glass).forEach(([part, on]) => {
            if (on && look.frost[part] > 0) frosted = true;
          });
          ensure(key, mesh);
          mesh.material = glassOfKey[key];
        } else {
          mesh.material = materials[key];
          if (made[key]) {
            twinsOf(made[key]).forEach((mesh) => (mesh.visible = false));
          }
        }
      });
      // Its twins gone with a mesh no longer there
      Object.keys(made).forEach((key) => {
        if (parts.meshes[key] !== made[key].mesh) drop(key);
      });
      copies.forEach((made) => made.setMips(frosted));
      uniforms.uGlassShadow.value = mode === "today" ? 1 : GLASS_SHADOW;
      return (
        glassy.size !== last.size || [...glassy].some((key) => !last.has(key))
      );
    },
    sync(camera) {
      copies.forEach((made) => made.newFrame());
      shown = [];
      Object.keys(made).forEach((key) => {
        const set = made[key];
        const on =
          glassy.has(key) && set.mesh.visible && inView(set.mesh, camera);
        if (on) shown.push(key);
        twinsOf(set).forEach((mesh) => (mesh.count = set.mesh.count));
        set.far.visible = on;
        set.ids.visible = on;
        set.patch.visible = on && mode === "screen";
      });
      layer.inFront(withGlass, sides);
      // The textures kept while glass is in view, and GLASS_KEEP_MS after;
      // none while the theme has none
      const now = clock();
      if (shown.length) {
        seen = now;
        stopKeep();
      } else if (!glassy.size || now - seen >= GLASS_KEEP_MS / 1000) {
        stopKeep();
        freeAll();
      } else if (!keeping) {
        keeping = true;
        later(seen + GLASS_KEEP_MS / 1000, expire);
      }
    },
    // The places of the nearest glass on each pixel, from `camera`
    // (createGlassIds), before the pass with the glass is drawn
    drawIds(camera) {
      idCalls = shownGlass().length ? ids.draw(camera) : 0;
    },
    // The places' program, made now (createGlassIds compile), at Medium and
    // High, so that the first frame with glass makes none: the materials
    // drawn with
    precompile(camera) {
      return mode !== "today" ? ids.compile(camera) : new Set();
    },
    // The materials the places are drawn with (none at Low)
    idMaterials: () => (mode !== "today" ? ids.materials() : new Set()),
    // The same program, made but not waited for (createGlassIds prepare):
    // the materials it was made for, none at Low. And, where a part is glass,
    // the hooks' own (one program, hookMaterial's): a hook shows only
    // within the frame that draws through it, so nothing that looks for
    // what a frame will draw finds it, and the first frame to draw through
    // one would make it. (With no glass, it is made with the rest of the
    // scene's, behind the first frame.)
    prepare(camera) {
      const prepared = mode !== "today" ? ids.prepare(camera) : new Set();
      if (mode === "today" || !glassy.size) return prepared;
      const target = renderer.getRenderTarget();
      try {
        renderer.setRenderTarget(null);
        [...hooks, ...ownHooks].forEach((hook) =>
          renderer
            .compile(hook, camera, scene)
            .forEach((material) => prepared.add(material))
        );
      } finally {
        renderer.setRenderTarget(target);
      }
      return prepared;
    },
    // What drawIds will draw, as the last sync found it: the places'
    // meshes of the glass in view, each with its program made as drawIds
    // makes it (in the places' scene, into a target)
    // (none at Low, which draws none)
    passObjects: (camera) =>
      (mode !== "today" ? shown : []).map((key) => ({
        object: made[key].ids,
        compile: () => ids.prepare(camera),
      })),
    isGlass: (key) => glassy.has(key),
    hasGlass: () => glassy.size > 0,
    patchesShown: () =>
      Object.values(made)
        .map((set) => set.patch)
        .filter((mesh) => mesh.visible),
    frontOnly: () =>
      Object.values(made)
        .map((set) => set.far)
        .filter((mesh) => mesh.visible),
    // The hooks and patches drawn as the pass with the glass draws them
    // (`on`: the far glass, its hook, then the patches; and `opaque`,
    // see-through pieces' opaque sides, marked before them and drawn after
    // them), or as the main pass does (its hook, then the patches)
    inFront(on, opaque = []) {
      const shown = layer.patchesShown().length > 0;
      withGlass = on;
      sides = on && shown ? opaque : [];
      sideHooks.forEach((hook) => (hook.visible = sides.length > 0));
      // (the marks' hook draws the tops under glass too, at High)
      markSides.visible =
        sides.length > 0 ||
        (on && shown && mode === "screen" && underShown().length > 0);
      solidGlass.visible =
        on && mode === "fake" && layer.frontOnly().length > 0;
      solidBehind.visible = on && shown && layer.frontOnly().length > 0;
      mainHook.visible = !on && shown;
      frontHook.visible = on && shown;
      farHook.visible = on && shown;
      uniforms.uGlassFarOn.value = on ? 1 : 0;
      Object.values(made).forEach(
        (set) => (set.patch.renderOrder = on ? FRONT_PATCH : MAIN_PATCH)
      );
    },
    materials: () => [
      ...Object.values(glassOfKey),
      ...Object.values(farOfKey),
      ...Object.values(patchOfKey),
    ],
    // (twins: the far glass and far sides' meshes shown, one a glass mesh,
    // drawn in the pass with the glass;
    // patches: the patch meshes shown, drawn in each pass; copies: the
    // copies the last frame took, in both passes; idCalls: the draw calls
    // of the places drawn before the pass with the glass)
    stats() {
      const patches = layer.patchesShown().length;
      return {
        mode,
        meshes: shownGlass().length,
        copyBytes: copy.bytes() + farCopy.bytes(),
        idBytes: ids.bytes(),
        twins: layer.frontOnly().length,
        patches,
        copies: copy.taken() + farCopy.taken(),
        idCalls,
      };
    },
    restore() {
      freeAll();
    },
    dispose() {
      stopKeep();
      Object.keys(made).forEach(drop);
      scene.remove(...hooks, ...ownHooks);
      ownHooks.forEach((hook) => {
        hook.geometry.dispose();
        hook.material.dispose();
      });
      copies.forEach((made) => made.dispose());
      ids.dispose();
      layer.materials().forEach((material) => material.dispose());
    },
  };
  return layer;
}
