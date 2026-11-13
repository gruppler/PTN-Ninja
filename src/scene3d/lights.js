// three.js: the lamps over the board. They are fixed to the board, which never
// moves, so a tilt (which only moves the camera) never changes a shadow.
import { Group, HemisphereLight, SpotLight } from "three";

// The lamps' brightness. Set by measurement, with no tone mapping, the
// pieces' specular at PIECE_SPECULAR and the board's and frame's at
// SURFACE_SPECULAR 0.10 (both in materials.js), on a 6x6 board in the Soft
// rig: the tops of a classic white flat (#cfd8dc) on d3 and black flat
// (#546e7a) on f6 read (207, 216, 220) and (85, 109, 120) from straight
// above, and (207, 216, 220) and (83, 108, 119) tilted to [0, 0.65].
export const LIGHT_SCALE = 0.39;

const WHITE = "#ffffff";

// The soft rig's lamp in the middle and each lamp of the ring around it, as
// fractions of the power (see RIGS)
export const KEY_LAMP = 1.32;
export const FILL_LAMPS = 0.569;
// The hemisphere light's intensity: the shadowless fill
export const AMBIENT = 0.2;
// How far the lamps' shadow maps are blurred (VSM)
export const SHADOW_RADIUS = 4;
// How dark a cast shadow is: three.js's shadow intensity, the share of a
// lamp's light that a shadow takes away
export const SHADOW_STRENGTH = 1;

// Each lamp, as fractions of the lamp height H and the power: where it hangs
// (x and z off the board's center, and its height) and how bright it is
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

// `rig` is "single" (one lamp) or "soft" (a lamp and a ring of four around
// it, whose shadows overlap into one soft edge). The group holds the lamps,
// their targets and the fill light; `updateLights` hangs them over `layout`.
// `look` may override AMBIENT, KEY_LAMP, FILL_LAMPS, SHADOW_STRENGTH and
// SHADOW_RADIUS (as ambient, keyLamp, fillLamps, shadowStrength and
// shadowRadius): see setLightLook.
export function createLights(
  layout,
  { rig = "soft", shadowSize = 1024, look = {} } = {}
) {
  const group = new Group();
  const half = Math.max(256, shadowSize / 2);
  (RIGS[rig] || RIGS.soft).forEach((lamp) => {
    const light = new SpotLight(WHITE, 0, 0, 0.62, 1, 2);
    const mapSize = lamp.full ? shadowSize : half;
    light.castShadow = true;
    light.shadow.mapSize.set(mapSize, mapSize);
    light.shadow.radius = SHADOW_RADIUS;
    light.shadow.blurSamples = 12;
    light.shadow.bias = -0.0005;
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
// the defaults for what it leaves out. A key or fill lamp's value scales the
// rig's lamps of that kind as it scales the soft rig's.
export function setLightLook(group, look = {}) {
  const value = (key, fallback) =>
    Number.isFinite(look[key]) ? look[key] : fallback;
  const key = value("keyLamp", KEY_LAMP) / KEY_LAMP;
  const fill = value("fillLamps", FILL_LAMPS) / FILL_LAMPS;
  group.userData.scale = { key, fill };
  group.children.forEach((light) => {
    if (light.userData.ambient) {
      light.intensity = value("ambient", AMBIENT);
    } else if (light.userData.lamp) {
      light.shadow.intensity = value("shadowStrength", SHADOW_STRENGTH);
      light.shadow.radius = value("shadowRadius", SHADOW_RADIUS);
      if (light.userData.power) {
        light.intensity = lampIntensity(group, light);
      }
    }
  });
}

const lampIntensity = (group, light) => {
  const { lamp, power } = light.userData;
  const { key, fill } = group.userData.scale;
  return lamp.intensity * power * (lamp.full ? key : fill);
};

// What the lights are set to, as setLightLook takes it: read from the lights
export function lightLook(group) {
  const look = {};
  group.children.forEach((light) => {
    if (light.userData.ambient) {
      look.ambient = light.intensity;
    } else if (light.userData.lamp && light.userData.power) {
      const { lamp, power } = light.userData;
      const scale = light.intensity / (lamp.intensity * power);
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

// Hangs the lamps over `layout`'s board: their places, aims, brightness and
// shadow depth ranges. Their shadow maps are kept.
export function updateLights(group, layout) {
  const { bounds, center } = layout;
  // The prototype's board, 12 high, scaled to this one
  const H =
    (2.24 * Math.hypot(bounds.x1 - bounds.x0, bounds.z1 - bounds.z0)) / 2;
  const power = H * H * LIGHT_SCALE;
  group.children.forEach((light) => {
    const lamp = light.userData.lamp;
    if (!lamp) {
      return;
    }
    light.position.set(
      center.x + lamp.dx * H,
      lamp.height * H,
      center.z + lamp.dz * H
    );
    light.target.position.set(center.x, 0, center.z);
    light.userData.power = power;
    light.intensity = lampIntensity(group, light);
    // A depth range that only just holds the scene keeps this kind of shadow
    // map from ringing where a piece meets the board
    light.shadow.camera.near = 0.667 * H;
    light.shadow.camera.far = 1.42 * H;
    light.shadow.camera.updateProjectionMatrix();
  });
}

// Frees the lamps' shadow maps
export function disposeLights(group) {
  group.traverse((object) => {
    if (object.isLight) {
      object.dispose();
    }
  });
}
