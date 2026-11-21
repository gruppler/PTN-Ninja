// three.js: glass pieces at the Medium and High Quality tiers (utils/
// quality.js QUALITY's `glass`). A piece mesh is glass when any of its
// surfaces is (looks.js pieceLooks's `glass`: its theme colour is
// see-through). At Low ("today") glass pieces are drawn as see-through pieces
// always were, in the front pass, and nothing here is used. At Medium
// ("fake") each is drawn with glassMaterial: Schlick's Fresnel at GLASS_IOR,
// its colour as deep as the path through the piece is long (traced in the
// piece's own frame: a box for flats and walls, a cylinder for capstones),
// its highlights and reflections not dimmed by its alpha, and its far inner
// faces (glassBackMaterial) drawn before it; no refraction. At High
// ("screen"), Medium and the frame copy (createFrameCopy): what the main
// pass drew before the glass, sampled where the refracted ray leaves the
// piece, and blurred by frost. At Medium and High glass is drawn in the main
// pass, under the front canvas (so the DOM between the canvases lies over
// it), with its depth alone in the front pass (glassStandIn), so that it
// hides what it hides there. The outline stays in the front pass. Opaque
// surfaces of a glass piece draw opaque; faded pieces are drawn as they are
// at every tier. Ported from the spike (712d470b), without its URL options,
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
const DEFINE = { fake: "GLASS_FAKE", screen: "GLASS_SCREEN" };

const glsl = (value) => value.toFixed(4);

// The uniforms every glass program of a scene shares (each piece material
// holds them: materials.js pieceMaterial's `glass`): how much of a
// see-through piece casts its shadow (all that materials.js
// SEE_THROUGH_SHADOW_POWER leaves at Low, GLASS_SHADOW of that at Medium and
// High), how
// strongly glass reflects the environment, how much of its shine shows
// (glassShine, set in each frame), and High's frame copy and its size in
// pixels
export function glassUniforms() {
  return {
    uGlassShadow: { value: 1 },
    uGlassReflection: { value: GLASS_REFLECTION },
    uGlassShine: { value: 1 },
    uGlassCopy: { value: null },
    uGlassRes: { value: new Vector2(1, 1) },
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
  #endif
  uniform float uGlassReflection;
  uniform float uGlassShine;
  uniform sampler2D uGlassCopy;
  uniform vec2 uGlassRes;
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
  // The frame copy at uv, clamped to the screen's edges, in linear light;
  // blurred over frost × GLASS_BLUR of its height
  vec3 glassSample(vec2 uv, float frost) {
    uv = clamp(uv, vec2(0.0), vec2(1.0));
    float lod = log2(max(1.0, frost * ${glsl(GLASS_BLUR)} * uGlassRes.y));
    return sRGBTransferEOTF(textureLod(uGlassCopy, uv, lod)).rgb;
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
// its alpha
const COMPOSE = /* glsl */ `
  vec3 glassToEye = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(vViewPosition);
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
      #ifdef GLASS_SCREEN
        // Refraction: where the refracted ray leaves the piece, on screen
        vec3 glassRay = refract(-glassToEye, normal, 1.0 / ior);
        vec4 glassClip = projectionMatrix
          * vec4(-vViewPosition + glassRay * glassL, 1.0);
        vec2 glassUv = glassClip.xy / glassClip.w * 0.5 + 0.5;
        vec3 glassBg = glassSample(glassUv, glassFrost);
        gl_FragColor = vec4(glassRgb + glassBg * glassThrough, 1.0);
      #else
        float glassOut = 1.0 - glassThrough;
        gl_FragColor = vec4(glassRgb / max(glassOut, 1e-4), glassOut);
      #endif
    }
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
  shader.fragmentShader = replaceChunk(fragment, "opaque_fragment", COMPOSE);
};

// The uniforms of a piece material its glass needs, with the glass ones at
// their defaults where it has none (pieceVariants' stand-ins)
const uniformsOf = (material) => ({
  ...glassUniforms(),
  ...material.userData.uniforms,
});

// A glass material of `material` (pieceMaterial's) at `mode` ("fake" or
// "screen"): three.js's PHYSICAL defines kept, and GLASS_FAKE or
// GLASS_SCREEN; its colours, slots and uniforms shared with it (setPieceColors,
// setPieceMaterials and setPieceBorders on it set this too), its layers as
// it has them (setMaterialDetail sets this as a tier does)
export function glassMaterial(material, mode) {
  const glass = new MeshPhysicalMaterial({
    roughness: material.roughness,
    metalness: material.metalness,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
  });
  glass.specularIntensity = GLASS_SPECULAR;
  glass.ior = GLASS_IOR;
  glass.sheen = material.sheen;
  glass.clearcoat = material.clearcoat;
  glass.color = material.color;
  glass.userData.layered = material.userData.layered;
  glass.userData.uniforms = material.userData.uniforms;
  glass.userData.glass = mode;
  glass.defines = { ...material.defines, [DEFINE[mode]]: "" };
  const uniforms = uniformsOf(material);
  glass.onBeforeCompile = (shader) => {
    material.onBeforeCompile(shader);
    patch(shader, uniforms);
  };
  return glass;
}

// A glass piece's far inner faces (BackSide), drawn before it (render order
// 0.85): a faint tinted sheet with a soft reflection, where the piece is
// see-through. No lamp's shadow falls inside (the piece's own would streak
// them).
export function glassBackMaterial(material, mode) {
  const back = new MeshPhysicalMaterial({
    roughness: material.roughness,
    metalness: material.metalness,
    side: BackSide,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
  });
  back.specularIntensity = GLASS_SPECULAR;
  back.ior = GLASS_IOR;
  back.sheen = material.sheen;
  back.clearcoat = material.clearcoat;
  back.color = material.color;
  back.userData.layered = material.userData.layered;
  back.userData.uniforms = material.userData.uniforms;
  back.userData.glass = mode;
  back.defines = { ...material.defines, [DEFINE[mode]]: "", GLASS_BACK: "" };
  const uniforms = uniformsOf(material);
  back.onBeforeCompile = (shader) => {
    material.onBeforeCompile(shader);
    patch(shader, uniforms);
    shader.fragmentShader = replaceChunk(
      shader.fragmentShader,
      "lights_fragment_begin",
      innerLights()
    );
  };
  return back;
}

// What a glass piece's stand-in draws: its depth alone
export function standInMaterial() {
  return new MeshBasicMaterial({ colorWrite: false });
}

// A glass mesh's depth alone, drawn in the front pass in its place (render
// order −1, before everything there): the same geometry and instances. The
// shadow maps are drawn in the front pass, so it casts the mesh's shadow
// there (its customDepthMaterial, which sync gives it).
export function glassStandIn(mesh, material = standInMaterial()) {
  const standIn = new InstancedMesh(
    mesh.geometry,
    material,
    mesh.instanceMatrix.count
  );
  standIn.instanceMatrix = mesh.instanceMatrix;
  // (as the mesh has them, so that its shadow's program is the mesh's)
  standIn.instanceColor = mesh.instanceColor;
  standIn.count = mesh.count;
  standIn.frustumCulled = false;
  standIn.castShadow = mesh.castShadow;
  standIn.receiveShadow = false;
  standIn.renderOrder = -1;
  standIn.visible = false;
  return standIn;
}

// The frame copy's hook: a mesh of one degenerate triangle, drawn (as
// nothing) at render order 0.92, after the opaque things, the board's
// marks, the contact shades, the glass's far faces and the near surfaces,
// and before the glass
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

// High: the copy of the frame as the main pass has drawn it when its hook
// is drawn, into a drawing-buffer-sized RGBA8 texture (4 bytes a pixel, a
// third more with mipmaps, which frost needs), shared through `uniforms`
// (glassUniforms'). Returns { hook (the mesh: shown in the main pass only,
// while glass is), texture (), bytes () (the texture's, 0 without one),
// setMips (on), free () (lets the texture go: nothing is kept while no glass
// shows), dispose () }.
export function createFrameCopy(renderer, uniforms = glassUniforms()) {
  const geometry = hookGeometry();
  const material = hookMaterial();
  const hook = new InstancedMesh(geometry, material, 1);
  hook.frustumCulled = false;
  hook.renderOrder = 0.92;
  hook.visible = false;
  let texture = null;
  let mips = false;
  const free = () => {
    if (texture) {
      texture.dispose();
      texture = null;
      uniforms.uGlassCopy.value = null;
    }
  };
  hook.onBeforeRender = () => {
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    if (
      !texture ||
      texture.image.width !== w ||
      texture.image.height !== h ||
      texture.userData.mips !== mips
    ) {
      free();
      texture = new FramebufferTexture(w, h);
      texture.magFilter = LinearFilter;
      texture.minFilter = mips ? LinearMipmapLinearFilter : LinearFilter;
      texture.userData.mips = mips;
      uniforms.uGlassCopy.value = texture;
    }
    renderer.copyFramebufferToTexture(texture);
    if (mips) {
      const handle = renderer.properties.get(texture).__webglTexture;
      renderer.state.bindTexture(gl.TEXTURE_2D, handle, gl.TEXTURE0);
      gl.generateMipmap(gl.TEXTURE_2D);
      renderer.state.unbindTexture();
    }
    uniforms.uGlassRes.value.set(w, h);
  };
  return {
    hook,
    texture: () => texture,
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

// The faded pieces' meshes' keys end in this (scene.js's FADED)
const FADED = "faded";

// The glass of a scene's pieces: which pass draws each piece mesh at the
// mode in use, and with what. `materials` are the solid pieces' materials,
// keyed as their meshes are ("1flat"), `uniforms` glassUniforms' (shared
// with them), `noShadow` what a mesh that casts no shadow draws into the
// shadow maps. At "today" nothing changes: see-through meshes are drawn in
// the front pass as they always were. At "fake" and "screen" a glass mesh
// takes its glass material and is drawn in the main pass, its near surface
// and its opaque sides with it, its far faces before it, and its stand-in in
// the front pass in their place; at "screen", the frame copy's hook too.
// Returns { setMode (mode), mode (), update ({ meshes, nearMeshes,
// innerMeshes }, looks) (after the meshes, the theme or the mode change:
// looks is pieceLooks'), sync () (in each frame, before it is drawn),
// hiddenInMain (key) (whether a see-through mesh is drawn in front only),
// isGlass (key), standIns (), beforeFront () → after () (the front pass's
// meshes swapped in, and back), materials () (for applyTier), stats (),
// restore () (after a context restored), dispose () }.
export function createGlassLayer(
  scene,
  renderer,
  { materials, uniforms = glassUniforms(), noShadow = null } = {}
) {
  let mode = "today";
  const front = {};
  const back = {};
  ["fake", "screen"].forEach((m) => {
    front[m] = {};
    back[m] = {};
    Object.entries(materials).forEach(([key, material]) => {
      front[m][key] = glassMaterial(material, m);
      back[m][key] = glassBackMaterial(material, m);
    });
  });
  const standInShared = standInMaterial();
  const copy = createFrameCopy(renderer, uniforms);
  scene.add(copy.hook);
  // By key: the mesh each set was made for, its far faces and its stand-in
  const made = {};
  // The keys drawn as glass now
  let glassy = new Set();
  let parts = { meshes: {}, nearMeshes: {}, innerMeshes: {} };

  const drop = (key) => {
    const set = made[key];
    if (set) {
      scene.remove(set.back, set.standIn);
      set.back.dispose();
      set.standIn.dispose();
      delete made[key];
    }
  };
  // Its far faces and stand-in, for the mesh it has now
  const ensure = (key, mesh) => {
    if (made[key] && made[key].mesh === mesh) {
      return made[key];
    }
    drop(key);
    const far = new InstancedMesh(
      mesh.geometry,
      back.fake[key],
      mesh.instanceMatrix.count
    );
    far.instanceMatrix = mesh.instanceMatrix;
    far.instanceColor = mesh.instanceColor;
    far.receiveShadow = true;
    if (noShadow) {
      far.customDepthMaterial = noShadow;
    }
    far.frustumCulled = false;
    far.visible = false;
    far.renderOrder = 0.85;
    const standIn = glassStandIn(mesh, standInShared);
    scene.add(far, standIn);
    made[key] = { mesh, back: far, standIn };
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
          const set = ensure(key, mesh);
          set.back.material = back[mode][key];
          mesh.material = front[mode][key];
        } else {
          mesh.material = materials[key];
          if (made[key]) {
            made[key].back.visible = false;
          }
        }
      });
      // Its far faces and stand-in gone with a mesh no longer there
      Object.keys(made).forEach((key) => {
        if (parts.meshes[key] !== made[key].mesh) drop(key);
      });
      copy.setMips(frosted);
      uniforms.uGlassShadow.value = mode === "today" ? 1 : GLASS_SHADOW;
    },
    sync() {
      let shown = false;
      Object.keys(made).forEach((key) => {
        const { mesh, back: far, standIn } = made[key];
        const on = glassy.has(key) && mesh.visible;
        far.count = mesh.count;
        far.visible = on;
        standIn.count = mesh.count;
        standIn.visible = false;
        standIn.customDepthMaterial = mesh.customDepthMaterial;
        shown = shown || on;
      });
      copy.hook.visible = shown && mode === "screen";
      if (!copy.hook.visible) {
        copy.free();
      }
    },
    isGlass: (key) => glassy.has(key),
    hiddenInMain: (key) => !glassy.has(key),
    standIns: () => Object.values(made).map((set) => set.standIn),
    beforeFront() {
      const off = [];
      const on = [];
      glassy.forEach((key) => {
        const set = made[key];
        if (!set || !set.mesh.visible) return;
        [
          set.mesh,
          parts.nearMeshes[key],
          parts.innerMeshes[key],
          set.back,
        ].forEach((mesh) => mesh && mesh.visible && off.push(mesh));
        on.push(set.standIn);
      });
      if (copy.hook.visible) {
        off.push(copy.hook);
      }
      off.forEach((mesh) => (mesh.visible = false));
      on.forEach((mesh) => (mesh.visible = true));
      return () => {
        off.forEach((mesh) => (mesh.visible = true));
        on.forEach((mesh) => (mesh.visible = false));
      };
    },
    materials: () => [
      ...Object.values(front.fake),
      ...Object.values(front.screen),
      ...Object.values(back.fake),
      ...Object.values(back.screen),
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
      scene.remove(copy.hook);
      copy.dispose();
      standInShared.dispose();
      layer.materials().forEach((material) => material.dispose());
    },
  };
  return layer;
}
