// three.js: the lamps over the board. They are fixed to the board, which never
// moves, so a tilt (which only moves the camera) never changes a shadow.
import { Group, HemisphereLight, SpotLight } from "three";

// The lamps' brightness. Set by measurement, with no tone mapping: the top of
// a classic white flat (#cfd8dc) on d3 of a 6x6 board, seen from straight
// above in the Soft rig, reads (208, 216, 220); 0.34 reads (207, 215, 218)
// and 0.36 (209, 217, 221).
export const LIGHT_SCALE = 0.35;

const WHITE = "#ffffff";

// `rig` is "single" (one lamp) or "soft" (a lamp and a ring of four around
// it, whose shadows overlap into one soft edge). The group holds the lamps,
// their targets and the fill light.
export function createLights(layout, { rig = "soft", shadowSize = 1024 } = {}) {
  const group = new Group();
  const { bounds, center } = layout;
  // The prototype's board, 12 high, scaled to this one
  const H =
    (2.24 * Math.hypot(bounds.x1 - bounds.x0, bounds.z1 - bounds.z0)) / 2;
  const power = H * H * LIGHT_SCALE;

  const add = (dx, height, dz, intensity, mapSize) => {
    const light = new SpotLight(WHITE, intensity, 0, 0.62, 1, 2);
    light.position.set(center.x + dx, height, center.z + dz);
    light.target.position.set(center.x, 0, center.z);
    light.castShadow = true;
    light.shadow.mapSize.set(mapSize, mapSize);
    // A depth range that only just holds the scene keeps this kind of shadow
    // map from ringing where a piece meets the board
    light.shadow.camera.near = 0.667 * H;
    light.shadow.camera.far = 1.42 * H;
    light.shadow.radius = 4;
    light.shadow.blurSamples = 12;
    light.shadow.bias = -0.0005;
    group.add(light, light.target);
  };

  if (rig === "single") {
    add(0, H, 0, 3.47 * power, shadowSize);
  } else {
    add(0, H, 0, 1.32 * power, shadowSize);
    const ring = 0.217 * H;
    const half = Math.max(256, shadowSize / 2);
    [
      [1, 1],
      [-1, 1],
      [-1, -1],
      [1, -1],
    ].forEach(([sx, sz]) =>
      add(sx * ring, 0.958 * H, sz * ring, 0.569 * power, half)
    );
  }
  group.add(new HemisphereLight(WHITE, "#444444", 0.2));
  return group;
}

// Frees the lamps' shadow maps
export function disposeLights(group) {
  group.traverse((object) => {
    if (object.isLight) {
      object.dispose();
    }
  });
}
