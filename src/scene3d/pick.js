// What the pointer is over on the 3D board: the ray from the camera through a
// point of the space, and the nearest of the board's pickable parts it meets.
// Plain functions: three.js's maths, no GPU. `camera` is camera.cameraFor's,
// `targets` layout.pickTargets's.
import { Matrix4, Quaternion, Vector3 } from "three";
import { FLAT_SIZE } from "./dimensions";

// Reused in every pick, and kept past none
const scratch = {
  world: new Matrix4(),
  position: new Vector3(),
  quaternion: new Quaternion(),
  one: new Vector3(1, 1, 1),
  origin: new Vector3(),
  direction: new Vector3(),
};

// The ray through `point`, [px, py] in the space's px, as { origin,
// direction }, each [x, y, z] in the world, the direction a unit vector: what
// project() draws at `point` lies on it
export function rayAt(camera, [px, py]) {
  const { world, origin, direction } = scratch;
  world.compose(
    scratch.position.fromArray(camera.position),
    scratch.quaternion.fromArray(camera.quaternion),
    scratch.one
  );
  const half = camera.height / 2;
  // As project() has them: across, in units of half the space's height, and
  // up
  const nx = (px - camera.width / 2) / (half * camera.aspect);
  const ny = (half - py) / half;
  if (camera.orthographic) {
    origin.set(
      nx * camera.halfHeight * camera.aspect,
      ny * camera.halfHeight,
      0
    );
    direction.set(0, 0, -1);
  } else {
    const t = Math.tan((camera.fov * Math.PI) / 360);
    origin.set(0, 0, 0);
    direction.set(nx * t * camera.aspect, ny * t, -1);
  }
  origin.applyMatrix4(world);
  direction.transformDirection(world);
  return { origin: origin.toArray(), direction: direction.toArray() };
}

// Where along the ray (o + t d) it first meets the box, t ≥ 0, or null
function hitBox(o, d, min, max) {
  let near = 0;
  let far = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-12) {
      if (o[i] < min[i] || o[i] > max[i]) {
        return null;
      }
    } else {
      let t0 = (min[i] - o[i]) / d[i];
      let t1 = (max[i] - o[i]) / d[i];
      if (t0 > t1) {
        [t0, t1] = [t1, t0];
      }
      near = Math.max(near, t0);
      far = Math.min(far, t1);
      if (near > far) {
        return null;
      }
    }
  }
  return near;
}

const HALF = FLAT_SIZE / 2;
// How much nearer a surface's hit must be than a box's to win: none, so that
// a box standing on a surface wins where the two meet
const TIE = 1e-9;

// What is drawn at `point` ([px, py] in the space's px): { square: coord },
// { piece: id }, { panel: true }, or null. The nearest hit along the ray
// among the stacks' boxes (each as wide as its pieces, FLAT_SIZE but for a
// pile of mini pieces, from the board up to the top of its stack), which
// give their square; the unplayed pieces' boxes, which
// give their top piece; the board's surface, which gives the square there;
// and the side panel's. A box wins a tie with a surface.
export function pickScene(camera, point, targets) {
  if (!camera || !targets) {
    return null;
  }
  const { origin: o, direction: d } = rayAt(camera, point);
  let best = null;
  let bestT = Infinity;
  const box = (x, z, top, hit, half = HALF) => {
    const t = hitBox(o, d, [x - half, 0, z - half], [x + half, top, z + half]);
    if (t !== null && t < bestT) {
      best = hit;
      bestT = t;
    }
  };
  targets.columns.forEach(({ coord, x, z, top, half }) =>
    box(x, z, top, { square: coord }, half)
  );
  targets.reserve.forEach(({ id, x, z, top }) => box(x, z, top, { piece: id }));

  // The board and the panel lie on y = 0, seen from above only
  if (d[1] < 0 && o[1] > 0) {
    const t = -o[1] / d[1];
    if (t < bestT - TIE) {
      const x = o[0] + t * d[0];
      const z = o[2] + t * d[2];
      const half = targets.size / 2;
      if (Math.abs(x) <= half && Math.abs(z) <= half) {
        const square = targets.squares.find(
          (s) => Math.abs(x - s.x) <= 0.5 && Math.abs(z - s.z) <= 0.5
        );
        if (square) {
          best = { square: square.coord };
          bestT = t;
        }
      } else if (
        targets.panel &&
        x >= targets.panel.x0 &&
        x <= targets.panel.x1 &&
        z >= targets.panel.z0 &&
        z <= targets.panel.z1
      ) {
        best = { panel: true };
        bestT = t;
      }
    }
  }
  return best;
}
