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
