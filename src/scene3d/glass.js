// three.js: glass pieces at the Medium and High Quality tiers (utils/
// quality.js QUALITY's `glass`). A piece mesh is glass when any of its
// surfaces is (looks.js pieceLooks's `glass`: its theme colour is
// see-through). At Low ("today") glass pieces are drawn as see-through pieces
// always were, in the front pass, and nothing here is used. At Medium
// ("fake") each is drawn with glassMaterial: Schlick's Fresnel at GLASS_IOR,
// its colour as deep as the path through the piece is long (traced in the
// piece's own frame: a box for flats and walls, a cylinder for capstones),
// its highlights and reflections not dimmed by its alpha, and its far inner
// faces (glassBackMaterial) drawn before it; no refraction. High draws glass
// as Medium does. At every tier glass is drawn in the front pass, over the
// interface (the DOM between the two canvases), where see-through pieces
// always were, as an opaque piece is: its premultiplied colour and alpha
// composited over the main canvas and the DOM by the page, as Low's
// see-through pieces are. (High's refraction, a copy of the frame sampled
// where the refracted ray leaves the piece, was dropped (fix round 2 of task
// 9, 2026-11-21): over the interface what lies behind the glass is the DOM,
// which no copy holds, and the main canvas, opaque everywhere, cannot tell
// the glass where the DOM lies; drawn opaque, it hid the interface.) Opaque
// surfaces of a glass piece draw opaque; faded pieces are drawn as they are
// at every tier. Ported from the spike (712d470b), without its URL options,
// bench, transmission or debug paths.
import { BackSide, InstancedMesh, MeshPhysicalMaterial, Vector3 } from "three";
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
export const GLASS_MODES = ["today", "fake"];
const DEFINE = { fake: "GLASS_FAKE" };

const glsl = (value) => value.toFixed(4);

// The uniforms every glass program of a scene shares (each piece material
// holds them: materials.js pieceMaterial's `glass`): how much of a
// see-through piece casts its shadow (all that materials.js
// SEE_THROUGH_SHADOW_POWER leaves at Low, GLASS_SHADOW of that at Medium and
// High), how strongly glass reflects the environment, and how much of its
// shine shows (glassShine, set in each frame)
export function glassUniforms() {
  return {
    uGlassShadow: { value: 1 },
    uGlassReflection: { value: GLASS_REFLECTION },
    uGlassShine: { value: 1 },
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
      float glassOut = 1.0 - glassThrough;
      gl_FragColor = vec4(glassRgb / max(glassOut, 1e-4), glassOut);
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

// A glass material of `material` (pieceMaterial's) at `mode` ("fake"):
// three.js's PHYSICAL defines kept, and GLASS_FAKE; its colours, slots and uniforms shared with it (setPieceColors,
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

// The faded pieces' meshes' keys end in this (scene.js's FADED)
const FADED = "faded";

// The glass of a scene's pieces: what draws each piece mesh at the mode in
// use. `materials` are the solid pieces' materials, keyed as their meshes are
// ("1flat"), `uniforms` glassUniforms' (shared with them), `noShadow` what a
// mesh that casts no shadow draws into the shadow maps. At "today" nothing
// changes: see-through meshes are drawn as they always were. At "fake" a
// glass mesh takes its glass material and its far faces are drawn before it.
// Either way a see-through mesh is drawn in the front pass, with its near
// surface (its depth, nearest first) and its opaque sides, and casts its
// shadow there (the shadow maps are drawn in the front pass); the main pass
// leaves it and its far faces out (frontOnly).
// Returns { setMode (mode), mode (), update ({ meshes, nearMeshes,
// innerMeshes }, looks) (after the meshes, the theme or the mode change:
// looks is pieceLooks'), sync () (in each frame, before it is drawn),
// isGlass (key), frontOnly () (the far faces shown, which the main pass
// leaves out), materials () (for applyTier), stats (), dispose () }.
export function createGlassLayer(
  scene,
  { materials, uniforms = glassUniforms(), noShadow = null } = {}
) {
  let mode = "today";
  const front = {};
  const back = {};
  Object.entries(materials).forEach(([key, material]) => {
    front[key] = glassMaterial(material, "fake");
    back[key] = glassBackMaterial(material, "fake");
  });
  // By key: the mesh its far faces were made for, and them
  const made = {};
  // The keys drawn as glass now
  let glassy = new Set();
  let parts = { meshes: {} };

  const drop = (key) => {
    const set = made[key];
    if (set) {
      scene.remove(set.back);
      set.back.dispose();
      delete made[key];
    }
  };
  // Its far faces, for the mesh it has now
  const ensure = (key, mesh) => {
    if (made[key] && made[key].mesh === mesh) {
      return made[key];
    }
    drop(key);
    const far = new InstancedMesh(
      mesh.geometry,
      back[key],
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
    scene.add(far);
    made[key] = { mesh, back: far };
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
          ensure(key, mesh);
          mesh.material = front[key];
        } else {
          mesh.material = materials[key];
          if (made[key]) {
            made[key].back.visible = false;
          }
        }
      });
      // Its far faces gone with a mesh no longer there
      Object.keys(made).forEach((key) => {
        if (parts.meshes[key] !== made[key].mesh) drop(key);
      });
      uniforms.uGlassShadow.value = mode === "today" ? 1 : GLASS_SHADOW;
    },
    sync() {
      Object.keys(made).forEach((key) => {
        const { mesh, back: far } = made[key];
        far.count = mesh.count;
        far.visible = glassy.has(key) && mesh.visible;
      });
    },
    isGlass: (key) => glassy.has(key),
    frontOnly: () =>
      Object.values(made)
        .map((set) => set.back)
        .filter((far) => far.visible),
    materials: () => [...Object.values(front), ...Object.values(back)],
    stats() {
      return {
        mode,
        meshes: [...glassy].filter((key) => made[key] && made[key].mesh.visible)
          .length,
      };
    },
    dispose() {
      Object.keys(made).forEach(drop);
      layer.materials().forEach((material) => material.dispose());
    },
  };
  return layer;
}
