// three.js: glass pieces at the Medium and High Quality tiers (utils/
// quality.js QUALITY's `glass`). A piece mesh is glass when any of its
// surfaces is (looks.js pieceLooks's `glass`: its theme colour is
// see-through). At Low ("today") glass pieces are drawn as see-through pieces
// always were, in the front pass, and nothing here is used. At Medium
// ("fake") each is drawn with glassMaterial: Schlick's Fresnel at GLASS_IOR,
// its colour as deep as the path through the piece is long (traced in the
// piece's own frame: a box for flats and walls, a cylinder for capstones),
// its highlights and reflections not dimmed by its alpha, and its far inner
// faces (glassBackMaterial) drawn before it; no refraction. At every tier
// glass is drawn in the front pass, over the interface (the DOM between the
// two canvases), where see-through pieces always were, as an opaque piece
// is: its premultiplied colour and alpha (valid: no channel over its alpha)
// composited over the main canvas and the DOM by the page, as Low's
// see-through pieces are. At High ("screen") the front pass draws glass as
// Medium does, and the main pass, under the DOM, draws over each glass
// piece's footprint its patch (glassPatchMaterial): opaque, the copy of the
// frame (createFrameCopy, taken before any patch) sampled where the
// refracted ray leaves the piece, blurred by frost. Over the board the page
// composites the front's glass over the patch, glassRgb + through ·
// refracted; over the interface the DOM covers the patch, and the glass
// shows the DOM through it as at Medium, with no seam. While the board turns
// and lies in the front pass, opaque under the glass, the front pass draws
// the patches too (inFront), from a copy of its own taken before them,
// each carrying the copy's alpha (none over the interface), so that glass
// looks the same before, during and after a turn. Opaque surfaces of a
// glass piece draw opaque; faded pieces are drawn as they are at every
// tier. Ported from the spike (712d470b), without its URL options,
// bench, transmission or debug paths.
import {
  BackSide,
  BufferGeometry,
  Float32BufferAttribute,
  FramebufferTexture,
  InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  NoBlending,
  Vector2,
  Vector3,
} from "three";
import { innerLights } from "./materials";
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
    // front pass, 0 where nothing was drawn, over the interface). The frame
    // lies in the copy's corner, uGlassUv of it (createFrameCopy).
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
  #ifdef GLASS_BACK
    // The far inner faces: a faint tinted sheet and a reflection
    float glassCover = glassAlpha * 0.3;
    vec3 glassRgb = totalDiffuse * glassCover + glassSpecular * 0.15;
    float glassOut = 1.0 - (1.0 - glassCover) * (1.0 - 0.5 * glassF);
    gl_FragColor = glassAlpha >= 1.0
      ? vec4(0.0)
      : vec4(glassRgb / max(glassOut, 1e-4), glassOut);
  #else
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
// setPieceBorders on it set this too), its layers as it has them
// (setMaterialDetail sets this as a tier does)
const glassOf = (material, settings, defines, more = (shader) => shader) => {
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
  const uniforms = uniformsOf(material);
  glass.onBeforeCompile = (shader) => {
    material.onBeforeCompile(shader);
    patch(shader, uniforms);
    more(shader);
  };
  return glass;
};

// A glass material of `material` (pieceMaterial's): GLASS_FAKE, premultiplied
// and see-through, drawn in the front pass at Medium and High
export function glassMaterial(material) {
  return glassOf(
    material,
    { transparent: true, premultipliedAlpha: true, depthWrite: false },
    { GLASS_FAKE: "" }
  );
}

// A glass piece's far inner faces (BackSide), drawn before it (render order
// 0.85): a faint tinted sheet with a soft reflection, where the piece is
// see-through. No lamp's shadow falls inside (the piece's own would streak
// them).
export function glassBackMaterial(material) {
  return glassOf(
    material,
    {
      side: BackSide,
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
    },
    { GLASS_FAKE: "", GLASS_BACK: "" },
    (shader) => {
      shader.fragmentShader = replaceChunk(
        shader.fragmentShader,
        "lights_fragment_begin",
        innerLights()
      );
    }
  );
}

// High's patch of a glass piece (GLASS_SCREEN): drawn in the main pass with
// the piece's own geometry, instances and vertex shader (so exactly over the
// glass as the front pass draws it), with no blending, its depth written,
// after the frame copy (render order 0.95, among the transparent things,
// after the copy's hook): the copy sampled where the refracted ray leaves
// the piece, premultiplied by the copy's alpha (opaque in the main pass,
// whose copy is; see-through where the front pass's is, inFront)
export function glassPatchMaterial(material) {
  return glassOf(
    material,
    {
      transparent: true,
      blending: NoBlending,
      premultipliedAlpha: true,
      depthWrite: true,
    },
    { GLASS_SCREEN: "" }
  );
}

// The frame copy's hook: a mesh of one degenerate triangle, drawn (as
// nothing) at render order 0.92 in the main pass, after the opaque things,
// the board's marks and the contact shades, and before the patches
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

// High: the copy of the frame as the main pass has drawn it when its hook
// is drawn, into an RGBA8 texture (4 bytes a pixel, a third more with
// mipmaps, which frost needs), shared through `uniforms` (glassUniforms'):
// the drawing buffer's size, or, with mipmaps, that rounded up to
// copyMultiple's, the frame in its corner (uGlassUv of it, so that a
// sample of the frame's place is the same texel as unpadded) and the
// frame's last column and row stretched over the margin (clamped, as the
// texture's edge is: no black or stale texel for frost to blur in). The
// margin costs two thin copies and three blits a frame (no extra pass),
// and up to copyMultiple − 1 texels each way. Returns { hook (the mesh:
// shown in the main pass only, while a patch is), bytes () (the
// texture's, 0 without one), setMips (on), free () (lets the texture go:
// nothing is kept while no glass shows), dispose () }.
export function createFrameCopy(renderer, uniforms = glassUniforms()) {
  const geometry = hookGeometry();
  const material = hookMaterial();
  const hook = new InstancedMesh(geometry, material, 1);
  hook.frustumCulled = false;
  hook.renderOrder = 0.92;
  hook.visible = false;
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
  hook.onBeforeRender = () => {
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
    hook,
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

// The glass of a scene's pieces: what draws each piece mesh at the mode in
// use. `materials` are the solid pieces' materials, keyed as their meshes are
// ("1flat"), `uniforms` glassUniforms' (shared with them), `noShadow` what a
// mesh that casts no shadow draws into the shadow maps. At "today" nothing
// changes: see-through meshes are drawn as they always were. At "fake" and
// "screen" a glass mesh takes its glass material and its far faces are
// drawn before it. Either way a see-through mesh is drawn in the front
// pass, with its near surface (its depth, nearest first) and its opaque
// sides, and casts its shadow there (the shadow maps are drawn in the front
// pass); the main pass leaves it and its far faces out (frontOnly). At
// "screen" the main pass draws each glass mesh's patch, after the frame
// copy's hook; the front pass leaves those out (mainOnly).
// Returns { setMode (mode), mode (), update ({ meshes, nearMeshes,
// innerMeshes }, looks) (after the meshes, the theme or the mode change:
// looks is pieceLooks'), sync () (in each frame, before it is drawn),
// isGlass (key), frontOnly () (the far faces shown, which the main pass
// leaves out), mainOnly () (the patches and the hook shown, which the front
// pass leaves out), inFront (on, opaque) (the patches and the hook drawn in
// the pass that draws the glass), materials () (for applyTier), stats (),
// restore ()
// (after a context restored), dispose () }.
export function createGlassLayer(
  scene,
  renderer,
  { materials, uniforms = glassUniforms(), noShadow = null } = {}
) {
  let mode = "today";
  const front = {};
  const back = {};
  const patches = {};
  Object.entries(materials).forEach(([key, material]) => {
    front[key] = glassMaterial(material);
    back[key] = glassBackMaterial(material);
    patches[key] = glassPatchMaterial(material);
  });
  const copy = createFrameCopy(renderer, uniforms);
  scene.add(copy.hook);
  // In a pass with the glass (inFront), the hook that draws `again` once
  // more over the patches: drawn among the opaque things, before the copy,
  // they would be in it and under the patches, where the main pass's
  // composite has them straight, over its patches
  const redraw = new InstancedMesh(hookGeometry(), hookMaterial(), 1);
  redraw.frustumCulled = false;
  redraw.renderOrder = 0.83;
  redraw.visible = false;
  let again = [];
  // Each is drawn writing its colour and depth, whatever its material says
  // now (a see-through piece's sides write nothing in the opaque things:
  // scene.js drawFront). renderBufferDirect neither uploads a mesh's buffers
  // (three's projection does that, which is why each mesh is also drawn
  // among the opaque things) nor calls its onBeforeRender (no piece mesh
  // has one).
  redraw.onBeforeRender = (renderer, scene, camera) => {
    again.forEach((mesh) => {
      const { material } = mesh;
      const { colorWrite, depthWrite } = material;
      material.colorWrite = true;
      material.depthWrite = true;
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
        material.colorWrite = colorWrite;
        material.depthWrite = depthWrite;
      }
    });
  };
  scene.add(redraw);
  // By key: the mesh its far faces and patch were made for, and them
  const made = {};
  // The keys drawn as glass now
  let glassy = new Set();
  let parts = { meshes: {} };

  const drop = (key) => {
    const set = made[key];
    if (set) {
      scene.remove(set.back, set.patch);
      set.back.dispose();
      set.patch.dispose();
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
  // Its far faces and patch, for the mesh it has now
  const ensure = (key, mesh) => {
    if (made[key] && made[key].mesh === mesh) {
      return made[key];
    }
    drop(key);
    const far = twin(mesh, back[key]);
    far.receiveShadow = true;
    if (noShadow) {
      far.customDepthMaterial = noShadow;
    }
    far.renderOrder = 0.85;
    const patch = twin(mesh, patches[key]);
    patch.castShadow = false;
    patch.receiveShadow = false;
    patch.renderOrder = 0.95;
    scene.add(far, patch);
    made[key] = { mesh, back: far, patch };
    return made[key];
  };

  const solidKey = (key) => !key.endsWith(FADED) && Boolean(materials[key]);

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
          mesh.material = front[key];
        } else {
          mesh.material = materials[key];
          if (made[key]) {
            made[key].back.visible = false;
            made[key].patch.visible = false;
          }
        }
      });
      // Its far faces and patch gone with a mesh no longer there
      Object.keys(made).forEach((key) => {
        if (parts.meshes[key] !== made[key].mesh) drop(key);
      });
      copy.setMips(frosted);
      uniforms.uGlassShadow.value = mode === "today" ? 1 : GLASS_SHADOW;
    },
    sync() {
      let shown = false;
      Object.keys(made).forEach((key) => {
        const { mesh, back: far, patch } = made[key];
        const on = glassy.has(key) && mesh.visible;
        far.count = mesh.count;
        far.visible = on;
        patch.count = mesh.count;
        patch.visible = on && mode === "screen";
        shown = shown || patch.visible;
      });
      copy.hook.visible = shown;
      if (!shown) {
        copy.free();
      }
    },
    isGlass: (key) => glassy.has(key),
    frontOnly: () =>
      Object.values(made)
        .map((set) => set.back)
        .filter((far) => far.visible),
    mainOnly: () =>
      Object.values(made)
        .map((set) => set.patch)
        .concat(copy.hook)
        .filter((mesh) => mesh.visible),
    // The patches and the hook drawn in a pass with the glass (`on`), or
    // back as the main pass draws them: the copy taken after the opaque
    // things and the contact shades (0.8), the patches drawn over it
    // (0.82), and `opaque` (meshes the pass draws among the opaque things
    // which the main pass's composite has over its patches: opaque pieces
    // and see-through pieces' opaque sides) drawn once more over them
    // (0.83), all before the far faces (0.85); the patches writing no
    // depth, so that the far faces, the near surfaces and the glass draw
    // over them as they would over the main pass's
    inFront(on, opaque = []) {
      copy.hook.renderOrder = on ? 0.8 : 0.92;
      Object.values(made).forEach(
        (set) => (set.patch.renderOrder = on ? 0.82 : 0.95)
      );
      Object.values(patches).forEach((material) => {
        material.depthWrite = !on;
      });
      again = on ? opaque : [];
      redraw.visible = copy.hook.visible && again.length > 0;
    },
    materials: () => [
      ...Object.values(front),
      ...Object.values(back),
      ...Object.values(patches),
    ],
    stats() {
      return {
        mode,
        meshes: [...glassy].filter((key) => made[key] && made[key].mesh.visible)
          .length,
        copyBytes: copy.bytes(),
      };
    },
    restore() {
      copy.free();
    },
    dispose() {
      Object.keys(made).forEach(drop);
      scene.remove(copy.hook, redraw);
      redraw.geometry.dispose();
      redraw.material.dispose();
      copy.dispose();
      layer.materials().forEach((material) => material.dispose());
    },
  };
  return layer;
}
