// three.js: the lamps over the board. They are fixed to the board, which never
// moves, so a tilt (which only moves the camera) never changes a shadow.
//
// Only the lamps and the hemisphere light light a surface: the room
// environment (scene.js) only reflects. Its light comes from fixed places
// round the room, brightest from the left and the front, while the lamps
// hang over the board: lighting by it, a stack's face turned to its own
// shadow could be its brightest. What it gave a face looking up, the
// hemisphere gives instead, from above, evenly round every piece. Each lit
// material of the scene takes withoutRoomLight in its onBeforeCompile.
import {
  Group,
  HemisphereLight,
  Mesh,
  MeshPhysicalMaterial,
  OrthographicCamera,
  PlaneGeometry,
  FloatType,
  Scene,
  ShaderChunk,
  SpotLight,
  WebGLRenderTarget,
} from "three";

const MAPS_INCLUDE = "#include <lights_fragment_maps>";
const ROOM_DIFFUSE = "iblIrradiance += getIBLIrradiance( geometryNormal );";

// A lit material's shader (onBeforeCompile's) without the room
// environment's diffuse light: its reflections stay. Throws if three.js no
// longer has the code this takes out, which would bring that light back.
export function withoutRoomLight(shader) {
  const chunk = ShaderChunk.lights_fragment_maps;
  if (!shader.fragmentShader.includes(MAPS_INCLUDE)) {
    throw new Error(
      `scene3d: the lit material's shader has no ${MAPS_INCLUDE} to take the room's diffuse light out of`
    );
  }
  if (!chunk.includes(ROOM_DIFFUSE)) {
    throw new Error(
      `scene3d: three.js's lights_fragment_maps no longer has "${ROOM_DIFFUSE}"`
    );
  }
  shader.fragmentShader = shader.fragmentShader.replace(
    MAPS_INCLUDE,
    chunk.replace(ROOM_DIFFUSE, "")
  );
}

// The lamps' brightness. Set by measurement, with no tone mapping, the
// pieces' specular at PIECE_SPECULAR and the board's and frame's at
// SURFACE_SPECULAR 0.10 (both in materials.js), on a 6x6 board in the Soft
// rig: the tops of a classic white flat (#cfd8dc) on d3 and black flat
// (#546e7a) on f6 read (207, 216, 220) and (85, 109, 120) from straight
// above, and (207, 216, 220) and (83, 108, 119) tilted to [0, 0.65].
export const LIGHT_SCALE = 0.39;

const WHITE = "#ffffff";

// The soft rig's lamp in the middle and each lamp of the ring around it, as
// fractions of the power (see RIGS), before the light is normalised (see
// lightNormal): Craig's tuning
export const KEY_LAMP = 8;
export const FILL_LAMPS = 1;
// The hemisphere light's intensity: the shadowless fill, to which the
// environment's light from above is added (see setLightLook)
export const AMBIENT = 0.7;
// How far the lamps' shadow maps are blurred (VSM), in texels of each map
export const SHADOW_RADIUS = 6.5;
// The most it may be blurred: the tuning panel's limit
export const SHADOW_RADIUS_MAX = 12;
// How far a surface's depth is taken nearer the lamp before its shadow test.
// A VSM map holds depths as half floats, about 0.0005 apart at the far end
// of a lamp's range: a bias no larger left a bare board under each lamp
// faintly shadowed by its own rounding, except where a piece's blurred
// shadow raised the variance, so that a soft shadow ended in a hard outline
// (sharpest at a softness of 5 or more) and a piece's top showed a faint
// square. Three of those steps leave neither, and lift no shadow visibly off
// the piece casting it.
const SHADOW_BIAS = -0.0015;

// How many samples the VSM blur takes across its width: a texel apart or
// closer, so that a wide blur shows no bands, and never fewer than three.js's
// default for this rig (12)
const blurSamples = (radius) => Math.max(12, Math.ceil(2 * radius) + 1);
// How dark a cast shadow is: three.js's shadow intensity, the share of a
// lamp's light that a shadow takes away
export const SHADOW_STRENGTH = 1;

// The lamps' cone: its half-angle, which also sets the field of each lamp's
// shadow camera, and how far inside its edge the squares must lie, so that
// every square is in each lamp's full light (see updateLights)
const LAMP_ANGLE = 0.62;
const LAMP_EDGE = 0.02;

// Each lamp, as fractions of the lamp height H and the power: where it hangs
// (x and z off the squares' center, and its height) and how bright it is
const RIGS = {
  single: [{ dx: 0, dz: 0, height: 1, intensity: 3.47, full: true }],
  soft: [
    { dx: 0, dz: 0, height: 1, intensity: KEY_LAMP, full: true },
    ...[
      [1, 1],
      [-1, 1],
      [-1, -1],
      [1, -1],
    ].map(([sx, sz]) => ({
      dx: sx * 0.217,
      dz: sz * 0.217,
      height: 0.958,
      intensity: FILL_LAMPS,
      full: false,
    })),
  ],
};

// The light the theme's colours were measured under (see LIGHT_SCALE): the
// level that every look is brought to (lightNormal)
const REFERENCE_LOOK = Object.freeze({
  ambient: 0.2,
  environment: 0.3,
  keyLamp: 1.32,
  fillLamps: 0.569,
});
// The room environment's (scene.js) light on a face looking up, per unit of
// its intensity, in the hemisphere light's units: measureRoomUp's, a grey
// square with no specular in the environment alone against the hemisphere
// alone (5.10 on the GPU, 5.12 in software). A test measures it again.
export const ROOM_UP = 5.1;

const lookValue = (look, key, fallback) =>
  look && Number.isFinite(look[key]) ? look[key] : fallback;

// The light on a face looking up at the board's middle, in the hemisphere
// light's units, for `look` (as setLightLook takes it, with `environment`
// the environment's intensity): each lamp's intensity over the square of its
// distance, by the cosine of its angle from straight above (each lamp aims
// at the middle, so its cone takes nothing there), the hemisphere's sky and
// the room's light from above. The lamps' light does not fall with distance
// (see updateLights): each gives every face looking up what it gives the
// middle, by the cosine of its angle, so the middle stands for the board.
export function lightLevel(look = {}, rig = "soft") {
  const key = lookValue(look, "keyLamp", KEY_LAMP) / KEY_LAMP;
  const fill = lookValue(look, "fillLamps", FILL_LAMPS) / FILL_LAMPS;
  const lamps = (RIGS[rig] || RIGS.soft).reduce((sum, lamp) => {
    const d2 = lamp.dx * lamp.dx + lamp.dz * lamp.dz + lamp.height ** 2;
    const reach = (LIGHT_SCALE * lamp.height) / Math.pow(d2, 1.5);
    return sum + lamp.intensity * (lamp.full ? key : fill) * reach;
  }, 0);
  return (
    lamps +
    lookValue(look, "ambient", AMBIENT) +
    lookValue(look, "environment", 0) * ROOM_UP
  );
}

// What every light of `look` is scaled by, so that a face looking up and
// lit by everything reads as under REFERENCE_LOOK: the values set the
// lights' balance and the shadows' contrast, never the level from above.
// The level is always the soft rig's under REFERENCE_LOOK, whatever `rig`
// is: the single rig is brought to it too, as its lamp was set to match.
export function lightNormal(look = {}, rig = "soft") {
  const level = lightLevel(look, rig);
  return level > 0 ? lightLevel(REFERENCE_LOOK, "soft") / level : 1;
}

// `rig` is "single" (one lamp) or "soft" (a lamp and a ring of four around
// it, whose shadows overlap into one soft edge). The group holds the lamps,
// their targets and the fill light; `updateLights` hangs them over `layout`.
// `look` may override AMBIENT, KEY_LAMP, FILL_LAMPS, SHADOW_STRENGTH and
// SHADOW_RADIUS (as ambient, keyLamp, fillLamps, shadowStrength and
// shadowRadius), and give the environment's intensity (environment), which
// the level counts: see setLightLook. `shadowSamples`, for tests only, takes
// that many samples across the blur, in place of blurSamples's.
export function createLights(
  layout,
  { rig = "soft", shadowSize = 1024, look = {}, shadowSamples = null } = {}
) {
  const group = new Group();
  group.userData.rig = rig;
  group.userData.samples = shadowSamples;
  const half = Math.max(256, shadowSize / 2);
  (RIGS[rig] || RIGS.soft).forEach((lamp) => {
    // No decay: see updateLights
    const light = new SpotLight(WHITE, 0, 0, LAMP_ANGLE, 1, 0);
    const mapSize = lamp.full ? shadowSize : half;
    light.castShadow = true;
    light.shadow.mapSize.set(mapSize, mapSize);
    light.shadow.radius = SHADOW_RADIUS;
    light.shadow.blurSamples = shadowSamples || blurSamples(SHADOW_RADIUS);
    light.shadow.bias = SHADOW_BIAS;
    light.userData.lamp = lamp;
    group.add(light, light.target);
  });
  const hemisphere = new HemisphereLight(WHITE, "#444444", AMBIENT);
  hemisphere.userData.ambient = true;
  group.add(hemisphere);
  setLightLook(group, look);
  updateLights(group, layout);
  return group;
}

// Sets the lights' brightness and shadows from `look` (see createLights),
// the defaults for what it leaves out, every light scaled by lightNormal. A
// key or fill lamp's value scales the rig's lamps of that kind as it scales
// the soft rig's.
export function setLightLook(group, look = {}) {
  const value = (key, fallback) => lookValue(look, key, fallback);
  const key = value("keyLamp", KEY_LAMP) / KEY_LAMP;
  const fill = value("fillLamps", FILL_LAMPS) / FILL_LAMPS;
  const normal = lightNormal(look, group.userData.rig);
  group.userData.scale = { key, fill, normal };
  group.children.forEach((light) => {
    if (light.userData.ambient) {
      // With what the environment no longer lights (see above)
      light.intensity =
        (value("ambient", AMBIENT) + value("environment", 0) * ROOM_UP) *
        normal;
      group.userData.ambient = value("ambient", AMBIENT);
    } else if (light.userData.lamp) {
      light.shadow.intensity = value("shadowStrength", SHADOW_STRENGTH);
      const radius = Math.min(
        value("shadowRadius", SHADOW_RADIUS),
        SHADOW_RADIUS_MAX
      );
      light.shadow.radius = radius;
      light.shadow.blurSamples = group.userData.samples || blurSamples(radius);
      if (light.userData.power) {
        light.intensity = lampIntensity(group, light);
      }
    }
  });
}

const lampIntensity = (group, light) => {
  const { lamp, power } = light.userData;
  const { key, fill, normal } = group.userData.scale;
  return lamp.intensity * power * (lamp.full ? key : fill) * normal;
};

// What every light is scaled by now: lightNormal of the look last set
export const lightScale = (group) => group.userData.scale.normal;

// What the lights are set to, as setLightLook takes it: read from the
// lights, less the scale they share
export function lightLook(group) {
  const look = {};
  const normal = lightScale(group);
  group.children.forEach((light) => {
    if (light.userData.ambient) {
      look.ambient = group.userData.ambient;
    } else if (light.userData.lamp && light.userData.power) {
      const { lamp, power } = light.userData;
      const scale = light.intensity / (lamp.intensity * power * normal);
      if (lamp.full) {
        look.keyLamp = KEY_LAMP * scale;
        look.shadowStrength = light.shadow.intensity;
        look.shadowRadius = light.shadow.radius;
      } else {
        look.fillLamps = FILL_LAMPS * scale;
      }
    }
  });
  return look;
}

// The widest angle, from the axis of a lamp at `position` aimed at the
// squares' middle, to a corner of the squares of a board of `size`. The
// squares are inside a cone round that axis if their corners are.
const widestAngle = (position, size) => {
  const [px, py, pz] = position;
  const axis = Math.hypot(px, py, pz);
  const half = size / 2;
  return Math.max(
    ...[
      [-half, -half],
      [half, -half],
      [half, half],
      [-half, half],
    ].map(([x, z]) => {
      const dx = x - px;
      const dz = z - pz;
      const d = Math.hypot(dx, py, dz);
      const cos = (-px * dx + py * py - pz * dz) / (axis * d);
      return Math.acos(Math.min(1, cos));
    })
  );
};

// Hangs the lamps over `layout`'s board: their places, aims, cones,
// brightness and shadow depth ranges. Their shadow maps are kept.
//
// The 2D board is flat colour, and from straight above each square of the
// 3D board must be its theme's colour too, wherever it is. So the lamps hang
// over the squares' middle (the origin), not over the middle of the whole
// board (layout.center, the view's pivot), which the reserves and the header
// pull to the right and up. Their light falls toward the board's edges only
// by the cosine of its angle: each lamp's cone gives all the squares its full
// light, and fades only past them, over the frame and the table, and the
// lamps' light does not fall with distance (decay 0), each lamp's intensity
// being what it gave the middle at its distance. Across a board, falling
// with distance took as much again as the angle does.
// The height the lamps are measured by, H, for a layout: the prototype's
// board, 12 high, scaled to this one
const lampScale = ({ bounds }) =>
  (2.24 * Math.hypot(bounds.x1 - bounds.x0, bounds.z1 - bounds.z0)) / 2;
// Each lamp's shadow camera's depth range, in H: one that only just holds
// the scene keeps this kind of shadow map from ringing where a piece meets
// the board
const SHADOW_NEAR = 0.667;
const SHADOW_FAR = 1.42;
// Where a lamp hangs over a board measured by H
const lampPosition = (lamp, H) => [lamp.dx * H, lamp.height * H, lamp.dz * H];

// The key lamp: the rig's first
const keyLamp = (group) => (RIGS[group.userData.rig] || RIGS.soft)[0];

// How far the key lamp's shadow camera's near plane is from the lamp, in
// squares, with its ceiling (shadowCeilings) `raise` higher: the plane lies
// across the lamp's aim, so it rises as it comes nearer by its aim's slope
const keyNear = (lamp, H, raise) => {
  const p = lampPosition(lamp, H);
  const down = p[1] / Math.hypot(...p);
  return Math.max(0.05 * H, SHADOW_NEAR * H - raise * down);
};

export function updateLights(group, layout) {
  const { size } = layout;
  const H = lampScale(layout);
  const key = keyLamp(group);
  const raise = group.userData.raise || 0;
  group.children.forEach((light) => {
    const lamp = light.userData.lamp;
    if (!lamp) {
      return;
    }
    const position = lampPosition(lamp, H);
    light.position.set(...position);
    light.target.position.set(0, 0, 0);
    light.penumbra = Math.min(
      1,
      Math.max(0, 1 - (widestAngle(position, size) + LAMP_EDGE) / light.angle)
    );
    light.userData.power =
      LIGHT_SCALE / (lamp.dx * lamp.dx + lamp.dz * lamp.dz + lamp.height ** 2);
    light.intensity = lampIntensity(group, light);
    light.shadow.camera.near =
      lamp === key ? keyNear(lamp, H, raise) : SHADOW_NEAR * H;
    light.shadow.camera.far = SHADOW_FAR * H;
    light.shadow.camera.updateProjectionMatrix();
  });
}

// The height, in squares, under which anything over `layout`'s squares and
// reserve still lies beyond the near planes of the lamps' shadow cameras
// (updateLights' depth ranges), and so casts their shadows: the lowest
// those planes come over that area, for the key lamp and for every lamp of
// the rig. Each plane lies across its lamp's aim, `near` from the lamp. With
// `raise`, the key lamp's raised by that much (raiseKeyShadow).
export function shadowCeilings(layout, rig = "soft", raise = 0) {
  const { hole } = layout;
  const H = lampScale(layout);
  const corners = [
    [hole.x0, hole.z0],
    [hole.x1, hole.z0],
    [hole.x0, hole.z1],
    [hole.x1, hole.z1],
  ];
  const under = (lamp, near = SHADOW_NEAR * H) => {
    const p = lampPosition(lamp, H);
    const length = Math.hypot(...p);
    const a = p.map((v) => -v / length);
    // Where the plane (q − p)·a = near crosses the vertical through (x, z)
    return Math.min(
      ...corners.map(
        ([x, z]) => p[1] + (near - (x - p[0]) * a[0] - (z - p[2]) * a[2]) / a[1]
      )
    );
  };
  const lamps = RIGS[rig] || RIGS.soft;
  return {
    key: under(lamps[0], keyNear(lamps[0], H, raise)),
    all: Math.min(...lamps.map(under)),
  };
}

// Raises the key lamp's shadow camera's ceiling (shadowCeilings's key) by
// `raise` squares, or brings it back with 0: while the board turns or flips
// lifted, so that a tall stack on it stays in its shadow camera. Its depth
// range is then a little deeper, only for so long.
export function raiseKeyShadow(group, layout, raise = 0) {
  if ((group.userData.raise || 0) === raise) {
    return false;
  }
  group.userData.raise = raise;
  updateLights(group, layout);
  return true;
}

// Frees the lamps' shadow maps
export function disposeLights(group) {
  group.traverse((object) => {
    if (object.isLight) {
      object.dispose();
    }
  });
}

// The light the lamps and the hemisphere put on a face looking up at
// `point` ([x, y, z]), unshadowed, as three.js lights it: each lamp's
// intensity over its distance to the power of its decay, by the cosine of
// its angle from straight above and its cone's falloff, and the hemisphere's
// sky
export function lightOn(group, [x, y, z]) {
  let sum = 0;
  group.children.forEach((light) => {
    if (light.userData.ambient) {
      sum += light.intensity;
    } else if (light.isSpotLight) {
      const lx = light.position.x - x;
      const ly = light.position.y - y;
      const lz = light.position.z - z;
      const d = Math.hypot(lx, ly, lz);
      const ax = light.position.x - light.target.position.x;
      const ay = light.position.y - light.target.position.y;
      const az = light.position.z - light.target.position.z;
      const angle =
        (lx * ax + ly * ay + lz * az) / (d * Math.hypot(ax, ay, az));
      const cone = Math.cos(light.angle);
      const inner = Math.cos(light.angle * (1 - light.penumbra));
      const t = Math.min(Math.max((angle - cone) / (inner - cone), 0), 1);
      const spot = t * t * (3 - 2 * t);
      sum +=
        (light.intensity * spot * Math.max(ly / d, 0)) /
        Math.pow(d, light.decay);
    }
  });
  return sum;
}

// The room environment's light on a face looking up, against the
// hemisphere light's at intensity 1: what ROOM_UP holds, measured by
// `renderer` on a grey square with no specular, lit by `environment` (a
// PMREM texture) alone and then by the hemisphere alone. For tests.
export function measureRoomUp(renderer, environment) {
  const target = new WebGLRenderTarget(1, 1, { type: FloatType });
  const scene = new Scene();
  const material = new MeshPhysicalMaterial({
    color: "#808080",
    roughness: 1,
    metalness: 0,
  });
  material.specularIntensity = 0;
  const plane = new Mesh(
    new PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    material
  );
  scene.add(plane);
  const camera = new OrthographicCamera(-0.1, 0.1, 0.1, -0.1, 0.1, 10);
  camera.position.set(0, 1, 0);
  camera.lookAt(0, 0, 0);
  const pixel = new Float32Array(4);
  const read = () => {
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, 1, 1, pixel);
    renderer.setRenderTarget(previous);
    return pixel[0];
  };
  scene.environment = environment;
  scene.environmentIntensity = 1;
  const room = read();
  scene.environment = null;
  const hemisphere = new HemisphereLight("#ffffff", "#000000", 1);
  scene.add(hemisphere);
  const sky = read();
  hemisphere.dispose();
  plane.geometry.dispose();
  material.dispose();
  target.dispose();
  return room / sky;
}
