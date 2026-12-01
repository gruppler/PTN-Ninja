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
// is drawn first, in layers (GLASS_LAYERS, createGlassLayer), so that the
// copy a nearer piece's patch samples holds it. The main pass's,
// under the DOM, is opaque: the board (and the pieces) refracted. The front
// pass's (inFront) carries its copy's alpha: the pieces that pass draws
// (and the board while it turns, when it is in front) refracted, and
// nothing where it drew nothing. So what is behind glass is seen once,
// bent: the front pass's straight pieces are covered by its patch, not
// composited over the main pass's bent ones. Over the board the page
// composites the front's glass and patch over the main pass's patch; over
// the interface the DOM covers the main pass's patch, and the glass shows
// the DOM through it as at Medium, and the pieces behind it bent, with no
// seam. Opaque surfaces of a glass piece draw opaque; faded pieces are
// drawn as they are at every tier. Ported from the spike (712d470b),
// without its URL options, bench, transmission or debug paths.
import {
  BufferGeometry,
  Float32BufferAttribute,
  FramebufferTexture,
  InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  Box3,
  AlwaysStencilFunc,
  KeepStencilOp,
  Matrix4,
  NoBlending,
  NotEqualStencilFunc,
  ReplaceStencilOp,
  Vector2,
  Vector3,
  Vector4,
} from "three";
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
// through the shadow maps' VSM test, is not in proportion to it)
export const GLASS_SHADOW = 0.6;
// High: frost 1 blurs what is behind over this share of the drawing
// buffer's height
export const GLASS_BLUR = 0.02;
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
    uGlassRes: { value: new Vector2(1, 1) },
    uGlassUv: { value: new Vector2(1, 1) },
  };
}

const VERTEX_HEAD = /* glsl */ `
  varying vec3 vGlassDir;
  // Each piece's layer (GLASS_LAYERS), and the one this material draws
  attribute float aGlassLayer;
  uniform float uGlassLayer;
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
  // A piece of another layer is drawn by that layer's material: here, as
  // nothing (past the far plane)
  if (abs(aGlassLayer - uGlassLayer) > 0.5) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
  }
`;

// After the fragment's last declarations (uRimSize is declared before)
const FRAGMENT_HEAD = /* glsl */ `
  #ifdef GLASS_SCREEN
    uniform mat4 projectionMatrix;
    uniform sampler2D uGlassCopy;
    uniform vec2 uGlassRes;
    uniform vec2 uGlassUv;
    // The frame copy at uv (on the frame), clamped to the screen's edges,
    // blurred over frost × GLASS_BLUR of its height: its colour in linear
    // light, not premultiplied, and its alpha (1 in the main pass; in the
    // front pass, 0 where nothing was drawn: over the board and the
    // interface). The frame lies in the copy's corner, uGlassUv of it
    // (createFrameCopy).
    vec4 glassSample(vec2 uv, float frost) {
      uv = clamp(uv, vec2(0.0), vec2(1.0)) * uGlassUv;
      float lod = log2(max(1.0, frost * ${glsl(GLASS_BLUR)} * uGlassRes.y));
      vec4 seen = textureLod(uGlassCopy, uv, lod);
      vec3 rgb = seen.a > 0.0 ? seen.rgb / seen.a : vec3(0.0);
      return vec4(sRGBTransferEOTF(vec4(rgb, 1.0)).rgb, seen.a);
    }
  #endif
  uniform float uGlassReflection;
  uniform float uGlassShine;
  varying vec3 vGlassDir;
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
    gl_FragColor = glassSample(glassUv, glassFrost);
  #else
  float glassNdotV = clamp(abs(dot(normal, glassToEye)), 0.0, 1.0);
  float glassF0 = pow((ior - 1.0) / (ior + 1.0), 2.0);
  // What the surface reflects rather than lets through
  float glassF = glassF0 + (1.0 - glassF0) * pow(1.0 - glassNdotV, 5.0);
  // The environment's reflection scaled (uGlassReflection), and the whole
  // shine as much as the camera's tilt shows it (uGlassShine)
  vec3 glassSpecular = (reflectedLight.directSpecular
    + reflectedLight.indirectSpecular * uGlassReflection) * uGlassShine;
    if (glassAlpha >= 1.0) {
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
// (rgb over alpha is undefined there: some browsers clamp it to grey)
const VALID = /* glsl */ `
  #ifndef GLASS_SCREEN
    gl_FragColor.a = min(1.0, max(gl_FragColor.a,
      max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b))));
  #endif
`;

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

// The uniforms of a glass material of the layer `layer` (GLASS_LAYERS):
// which of a mesh's pieces it draws (aGlassLayer)
const layerUniforms = (layer) => ({ uGlassLayer: { value: layer } });

// A glass material of `material` (pieceMaterial's): GLASS_FAKE, premultiplied
// and see-through, drawn in the front pass at Medium and High, for the
// pieces of the layer `layer`. Every layer's is the same program.
export function glassMaterial(material, layer = 0) {
  return glassOf(
    material,
    { transparent: true, premultipliedAlpha: true, depthWrite: false },
    { GLASS_FAKE: "" },
    layerUniforms(layer)
  );
}

// High's patch of a glass piece (GLASS_SCREEN), for the pieces of the layer
// `layer`: drawn in each pass with the piece's own geometry, instances and
// vertex shader (so exactly over the glass as the front pass draws it),
// with no blending, after a frame copy (among the transparent things, after
// a copy's hook: createGlassLayer's orders), the copy sampled where the refracted ray leaves the piece, premultiplied
// by the copy's alpha (opaque in the main pass, whose copy is; see-through
// in the front pass, where its copy is). It writes its depth, pushed back
// by a hair (polygon offset), so that the nearest patch wins where two
// overlap, and the piece's own near surface, glass and opaque sides, at the
// same depth, still draw over it. It leaves alone the pixels a glass
// piece's opaque sides are drawn on (the stencil's MARK, createGlassLayer).
export function glassPatchMaterial(material, layer = 0) {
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
    layerUniforms(layer)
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
// lod log2(GLASS_BLUR · height) at frost 1 (glassSample), trilinearly: so
// down to level D = floor of that, plus one. Each level from 1 to D is made
// from the one above it, and how a level made from an odd-sized one is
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
// setMips (on), free () (lets the texture go: nothing is kept while no
// glass shows), dispose () }.
export function createFrameCopy(renderer, uniforms = glassUniforms()) {
  const geometry = hookGeometry();
  const material = hookMaterial();
  let texture = null;
  let mips = false;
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
      uniforms.uGlassCopy.value = null;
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
      uniforms.uGlassCopy.value = texture;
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
    free,
    dispose() {
      free();
      geometry.dispose();
      material.dispose();
    },
  };
}

// The faded pieces' meshes' keys end in this (scene.js uses it)
export const FADED = "faded";

// How many glass pieces, one behind another on the screen, are each seen
// through the next (layers): a piece is drawn after every glass piece
// behind it that it covers on the screen, so that at High the copy its
// patch samples holds them (each layer one more frame copy, in the front
// pass), and at Medium they are drawn under it. A piece behind more than
// GLASS_LAYERS − 1 others is drawn with the farthest layer, and is not seen
// through the pieces of that layer in front of it.
export const GLASS_LAYERS = 3;

// The render orders of a layer's hook, patches and glass in the pass that
// draws the glass (the front pass), the farthest layer first: after the
// contact shades (0.75), before the near surfaces (0.9) and the nearest
// layer's glass (the piece mesh itself, 1)
const layerOrder = (layer) => 0.8 + 0.015 * (GLASS_LAYERS - 1 - layer);
// In the main pass: the copy's hook, after the board's marks and the
// contact shades, and every layer's patches, nearest first by depth
const MAIN_HOOK = 0.92;
const MAIN_PATCH = 0.95;
// In the pass with the glass: see-through pieces' opaque sides, which no
// copy holds, marked (MARK) before any copy, and drawn over every layer's
// patches and glass behind, before the near surfaces
const MARK_SIDES = 0.79;
const DRAW_SIDES = layerOrder(0) + 0.007;

// How near two pieces' middles are, each way across the board, in squares,
// in one stack
const SAME_STACK = 0.3;

const corner = new Vector4();
const toClip = new Matrix4();
const instance = new Matrix4();
const centre = new Vector3();
const boxOf = new WeakMap();
// The box of `geometry` in the piece's own frame
const pieceBox = (geometry) => {
  if (!boxOf.has(geometry)) {
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    boxOf.set(geometry, geometry.boundingBox.clone());
  }
  return boxOf.get(geometry);
};

// The glass of a scene's pieces: what draws each piece mesh at the mode in
// use. `materials` are the solid pieces' materials, keyed as their meshes are
// ("1flat"), `uniforms` glassUniforms' (shared with them), `noShadow` what a
// mesh that casts no shadow draws into the shadow maps. At "today" nothing
// changes: see-through meshes are drawn as they always were. At "fake" and
// "screen" a glass mesh takes its glass material. Either way a see-through
// mesh is drawn in the pass with the glass (the front pass), with its near
// surface (its depth, nearest first) and its opaque sides, and casts its
// shadow there (the shadow maps are drawn in the front pass); the main pass
// leaves it out.
//
// Layers (GLASS_LAYERS): in each frame (sync) each glass piece in view
// takes the layer one past the farthest of those of the glass pieces in
// front of it that cover it on the screen (by their boxes), but those of
// its own stack, 0 for none
// (the piece mesh's aGlassLayer); a glass mesh's own material draws layer
// 0, and a twin of it the pieces of each layer behind (at Medium and High).
// At "screen" each layer has its patches, and, in the pass with the glass,
// its own copy of the frame, taken before them: the farthest layer's
// first, holding the opaque things, then each nearer one's, holding the
// farther layers' glass as well. The main pass takes one copy, and draws
// every layer's patches from it. Nothing is copied while no glass is in
// view (a layer's copy, while none of its pieces is).
//
// Returns { setMode (mode), mode (), update ({ meshes, nearMeshes,
// innerMeshes }, looks) (after the meshes, the theme or the mode change:
// looks is pieceLooks'), sync (camera) (in each frame, before it is
// drawn), isGlass (key), patchesShown () (the patches shown),
// frontOnly () (what the main pass leaves out: the farther layers' glass),
// inFront (on, opaque) (`on`: the hooks and patches as the pass with the
// glass draws them, `opaque` marked and drawn over them; else as the main
// pass does), materials () (for applyTier),
// stats (), restore () (after a context restored), dispose () }.
export function createGlassLayer(
  scene,
  renderer,
  { materials, uniforms = glassUniforms(), noShadow = null } = {}
) {
  let mode = "today";
  const layers = [...Array(GLASS_LAYERS).keys()];
  // By key, by layer: the glass (layer 0's the piece mesh's own) and the
  // patches
  const glassOfKey = {};
  const patchesOfKey = {};
  Object.entries(materials).forEach(([key, material]) => {
    glassOfKey[key] = layers.map((layer) => glassMaterial(material, layer));
    patchesOfKey[key] = layers.map((layer) =>
      glassPatchMaterial(material, layer)
    );
  });
  const copy = createFrameCopy(renderer, uniforms);
  // The main pass's hook, its copy for every layer
  const mainHook = copy.hook();
  mainHook.renderOrder = MAIN_HOOK;
  // The pass with the glass: each layer's
  const layerHooks = layers.map((layer) => {
    const hook = copy.hook();
    hook.renderOrder = layerOrder(layer);
    return hook;
  });
  scene.add(mainHook, ...layerHooks);
  // In the pass with the glass, see-through pieces' opaque sides (`sides`,
  // which it draws among the opaque things writing nothing: scene.js
  // drawFront), by two hooks: one marking where they show (MARK, the
  // stencil alone: they write no colour there, so that no copy holds them,
  // and no depth, so that what lies behind them is drawn), which every
  // patch leaves alone; and one drawing them, over the patches, writing
  // their colour and depth: as a glass piece's own sides are seen through
  // its top straight, not refracted (and a far glass piece's sides through
  // a nearer one too). renderBufferDirect neither uploads a mesh's buffers
  // (three's projection does that, which is why each is also drawn among
  // the opaque things) nor calls its onBeforeRender (no piece mesh has one).
  let sides = [];
  const sidesHook = (draw) => {
    const hook = new InstancedMesh(hookGeometry(), hookMaterial(), 1);
    hook.frustumCulled = false;
    hook.visible = false;
    hook.onBeforeRender = (renderer, scene, camera) => {
      sides.forEach((mesh) => {
        const { material } = mesh;
        const saved = {
          colorWrite: material.colorWrite,
          depthWrite: material.depthWrite,
          stencilWrite: material.stencilWrite,
          stencilFunc: material.stencilFunc,
          stencilRef: material.stencilRef,
          stencilZPass: material.stencilZPass,
        };
        Object.assign(
          material,
          draw
            ? { colorWrite: true, depthWrite: true, stencilWrite: false }
            : {
                colorWrite: false,
                depthWrite: false,
                stencilWrite: true,
                stencilFunc: AlwaysStencilFunc,
                stencilRef: MARK,
                stencilZPass: ReplaceStencilOp,
              }
        );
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
    };
    scene.add(hook);
    return hook;
  };
  const markSides = sidesHook(false);
  markSides.renderOrder = MARK_SIDES;
  const drawSides = sidesHook(true);
  drawSides.renderOrder = DRAW_SIDES;
  // By key: the mesh its twins were made for, and they: by layer, its
  // patches, and its glass (but layer 0's, which the mesh draws)
  const made = {};
  // The keys drawn as glass now
  let glassy = new Set();
  let parts = { meshes: {} };
  // In the last frame synced: by key, the layers its pieces in view take;
  // and the layers any piece in view takes
  let layersOf = {};
  let inView = new Set();
  // Whether the hooks and patches are as the pass with the glass draws them
  let withGlass = false;

  const drop = (key) => {
    const set = made[key];
    if (set) {
      [...set.patches, ...set.glass].filter(Boolean).forEach((mesh) => {
        scene.remove(mesh);
        mesh.dispose();
      });
      delete made[key];
    }
  };
  // A mesh drawn over `mesh`'s pieces, as it has them, with `material`
  const twin = (mesh, material) => {
    const made = new InstancedMesh(
      mesh.geometry,
      material,
      mesh.instanceMatrix.count
    );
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
    const patches = patchesOfKey[key].map((material, layer) => {
      const patch = twin(mesh, material);
      patch.castShadow = false;
      patch.receiveShadow = false;
      patch.userData.layer = layer;
      return patch;
    });
    // (the farther layers' glass takes the lamps' shadows as the mesh does,
    // and casts none: the mesh casts the piece's)
    const glass = glassOfKey[key].map((material, layer) => {
      if (layer === 0) return null;
      const far = twin(mesh, material);
      far.castShadow = false;
      far.receiveShadow = true;
      if (noShadow) far.customDepthMaterial = noShadow;
      far.renderOrder = layerOrder(layer) + 0.01;
      return far;
    });
    scene.add(...patches, ...glass.filter(Boolean));
    made[key] = { mesh, patches, glass };
    return made[key];
  };

  const solidKey = (key) => !key.endsWith(FADED) && Boolean(materials[key]);

  // Each glass piece's layer, and which are in view, from `camera`: each
  // piece's box on the screen (NDC), and its distance; nearest first, each
  // takes one past the farthest layer of those before it whose boxes meet
  // its own
  const layOut = (camera) => {
    camera.updateMatrixWorld();
    toClip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const pieces = [];
    glassy.forEach((key) => {
      const mesh = parts.meshes[key];
      if (!mesh || !mesh.visible) return;
      mesh.updateWorldMatrix(true, false);
      const box = pieceBox(mesh.geometry);
      for (let i = 0; i < mesh.count; i++) {
        instance.fromArray(mesh.instanceMatrix.array, i * 16);
        instance.premultiply(mesh.matrixWorld);
        let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
        let behind = false;
        for (let c = 0; c < 8; c++) {
          corner
            .set(
              c & 1 ? box.max.x : box.min.x,
              c & 2 ? box.max.y : box.min.y,
              c & 4 ? box.max.z : box.min.z,
              1
            )
            .applyMatrix4(instance)
            .applyMatrix4(toClip);
          if (corner.w <= 1e-6) {
            behind = true;
            break;
          }
          const x = corner.x / corner.w;
          const y = corner.y / corner.w;
          x0 = Math.min(x0, x);
          x1 = Math.max(x1, x);
          y0 = Math.min(y0, y);
          y1 = Math.max(y1, y);
        }
        if (behind) {
          [x0, y0, x1, y1] = [-1, -1, 1, 1];
        }
        if (x1 < -1 || x0 > 1 || y1 < -1 || y0 > 1) continue;
        box.getCenter(centre).applyMatrix4(instance);
        pieces.push({
          key,
          i,
          rect: [x0, y0, x1, y1],
          distance: centre.distanceTo(camera.position),
          x: centre.x,
          z: centre.z,
          layer: 0,
        });
      }
    });
    pieces.sort((a, b) => a.distance - b.distance);
    pieces.forEach((piece, n) => {
      const [x0, y0, x1, y1] = piece.rect;
      for (let m = 0; m < n; m++) {
        const other = pieces[m];
        const [a0, b0, a1, b1] = other.rect;
        // (a piece of its own stack, which lies on it or under it, is not
        // seen through it: the stack is one block of glass)
        const stacked =
          Math.abs(other.x - piece.x) < SAME_STACK &&
          Math.abs(other.z - piece.z) < SAME_STACK;
        if (!stacked && a0 < x1 && x0 < a1 && b0 < y1 && y0 < b1) {
          piece.layer = Math.max(piece.layer, other.layer + 1);
        }
      }
      piece.layer = Math.min(piece.layer, GLASS_LAYERS - 1);
    });
    return pieces;
  };

  const layer = {
    setMode(next) {
      mode = GLASS_MODES.includes(next) ? next : "today";
    },
    mode: () => mode,
    update(next, looks) {
      parts = next;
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
          mesh.material = glassOfKey[key][0];
        } else {
          mesh.material = materials[key];
          if (made[key]) {
            [...made[key].patches, ...made[key].glass]
              .filter(Boolean)
              .forEach((mesh) => (mesh.visible = false));
          }
        }
      });
      // Its twins gone with a mesh no longer there
      Object.keys(made).forEach((key) => {
        if (parts.meshes[key] !== made[key].mesh) drop(key);
      });
      copy.setMips(frosted);
      uniforms.uGlassShadow.value = mode === "today" ? 1 : GLASS_SHADOW;
    },
    sync(camera) {
      const pieces = camera && glassy.size ? layOut(camera) : [];
      layersOf = {};
      inView = new Set();
      // Each piece's layer, written where it changed
      const written = new Set();
      pieces.forEach(({ key, i, layer: at }) => {
        const attribute =
          parts.meshes[key].geometry.getAttribute("aGlassLayer");
        if (attribute && attribute.getX(i) !== at) {
          attribute.setX(i, at);
          written.add(attribute);
        }
        (layersOf[key] = layersOf[key] || new Set()).add(at);
        inView.add(at);
      });
      written.forEach((attribute) => (attribute.needsUpdate = true));
      let shown = false;
      Object.keys(made).forEach((key) => {
        const { mesh, patches, glass } = made[key];
        const on = glassy.has(key) && mesh.visible;
        const present = layersOf[key] || new Set();
        patches.forEach((patch, at) => {
          patch.count = mesh.count;
          patch.visible = on && mode === "screen" && present.has(at);
          shown = shown || patch.visible;
        });
        glass.forEach((far, at) => {
          if (!far) return;
          far.count = mesh.count;
          far.visible = on && present.has(at);
        });
      });
      layer.inFront(withGlass, sides, shown);
      // (the texture kept while glass is shown, if out of view)
      if (![...glassy].some((key) => parts.meshes[key].visible)) {
        copy.free();
      }
    },
    isGlass: (key) => glassy.has(key),
    patchesShown: () =>
      Object.values(made)
        .flatMap((set) => set.patches)
        .filter((mesh) => mesh.visible),
    frontOnly: () =>
      Object.values(made)
        .flatMap((set) => set.glass)
        .filter((mesh) => mesh && mesh.visible),
    // The hooks and patches drawn as the pass with the glass draws them
    // (`on`: each layer's hook, then its patches, then its glass, farthest
    // first, layerOrder; and `opaque`, see-through pieces' opaque sides,
    // marked before them and drawn after them), or as the main pass does
    // (its one hook, then every layer's patches)
    inFront(on, opaque = [], shown = layer.patchesShown().length > 0) {
      withGlass = on;
      sides = on && shown ? opaque : [];
      markSides.visible = sides.length > 0;
      drawSides.visible = sides.length > 0;
      mainHook.visible = !on && shown;
      layerHooks.forEach(
        (hook, at) => (hook.visible = on && shown && inView.has(at))
      );
      Object.values(made).forEach((set) =>
        set.patches.forEach(
          (patch, at) =>
            (patch.renderOrder = on ? layerOrder(at) + 0.005 : MAIN_PATCH)
        )
      );
    },
    materials: () => [
      ...Object.values(glassOfKey).flat(),
      ...Object.values(patchesOfKey).flat(),
    ],
    // (twins: the farther layers' glass meshes shown; patches: the patch
    // meshes shown, drawn in each pass; copies: the copies a frame takes,
    // in both passes)
    stats() {
      const shown = layer.patchesShown().length;
      return {
        mode,
        meshes: [...glassy].filter((key) => made[key] && made[key].mesh.visible)
          .length,
        copyBytes: copy.bytes(),
        twins: layer.frontOnly().length,
        patches: shown,
        copies: shown ? 1 + inView.size : 0,
      };
    },
    restore() {
      copy.free();
    },
    dispose() {
      Object.keys(made).forEach(drop);
      scene.remove(mainHook, ...layerHooks, markSides, drawSides);
      [markSides, drawSides].forEach((hook) => {
        hook.geometry.dispose();
        hook.material.dispose();
      });
      copy.dispose();
      layer.materials().forEach((material) => material.dispose());
    },
  };
  return layer;
}
