// The 3D board's camera is the 2.5D board's CSS transform, found again as a
// perspective (or orthographic) camera. Plain functions: three.js's maths, no
// GPU. See layout.js for the world's coordinates; a Camera is
// { position, quaternion, orthographic, fov, aspect, halfHeight, near, far,
//   width, height }.
import { Matrix4, Quaternion, Vector3 } from "three";
import { FLAT_THICKNESS, FRAME_DEPTH, LIP } from "./dimensions";

// Degrees of tilt per unit of rotation, and the most the 3D view tilts (the
// 2.5D board's limit, 1 unit, is Board.vue's)
const MAX_ANGLE = 30;
export const HELD_ANGLE = 80;
const DEGREES = 180 / Math.PI;

// How far in front of the screen CSS puts the eye, in px (Board.vue)
export function perspectiveDistance({
  screenHeight,
  perspective,
  orthographic,
}) {
  return orthographic ? 0 : screenHeight * Math.pow(3, 1 - perspective / 10);
}

// A rotation [x, y] as the 3D view tilts by it: past HELD_ANGLE from straight
// above, the pair scaled back to it, keeping its direction
export function heldTilt([rx, ry]) {
  const angle = Math.hypot(rx, ry) * MAX_ANGLE;
  if (angle <= HELD_ANGLE) {
    return [rx, ry];
  }
  const k = HELD_ANGLE / angle;
  return [rx * k, ry * k];
}

// The turn about the screen's normal, in degrees, and the tilt's angle. Up to
// y = 1 the turn is the 2.5D board's -x·y·45°. Past it, that product would
// spin the board onto its side; instead the tilt's axis stays where y = 1 put
// it on the screen (within 4° of level), and only the angle grows.
function tiltParts(rotation) {
  const [rx, ry] = heldTilt(rotation);
  const spin =
    ry <= 1
      ? -rx * ry * 45
      : -rx * 45 + (Math.atan2(rx, 1) - Math.atan2(rx, ry)) * DEGREES;
  return { rx, ry, spin, angle: Math.hypot(rx, ry) * MAX_ANGLE };
}

// The container's transform, as Board.vue writes it (with scale3d)
export function cssTransform({ rotation, scale = 1, x = 0, y = 0 }) {
  const { rx, ry, spin, angle } = tiltParts(rotation);
  return `translate(${x}px, ${y}px) scale3d(${scale}, ${scale}, ${scale}) rotateZ(${spin}deg) rotate3d(${ry}, ${rx}, 0, ${angle}deg)`;
}

// The same transform as a column-major matrix in CSS's space. Chromium keeps
// scale3d's factors and rotate3d's axis as 32-bit floats, so they are rounded
// the same way here to agree with it to rounding error.
export function cssMatrix({ rotation, scale = 1, x = 0, y = 0 }) {
  const parts = tiltParts(rotation);
  const { rx, ry } = parts;
  const angle = parts.angle / DEGREES;
  const m = new Matrix4().makeTranslation(x, y, 0);
  m.multiply(
    new Matrix4().makeScale(
      Math.fround(scale),
      Math.fround(scale),
      Math.fround(scale)
    )
  );
  m.multiply(new Matrix4().makeRotationZ(parts.spin / DEGREES));
  if (angle) {
    const axis = new Vector3(Math.fround(ry), Math.fround(rx), 0).normalize();
    m.multiply(new Matrix4().makeRotationAxis(axis, angle));
  }
  return m.toArray();
}

export function cameraFor({ matrix, metrics, layout, perspective }) {
  const { space, origin } = metrics;
  const M = new Matrix4().fromArray(matrix);
  const orthographic = !perspective;
  const unit = layout.unit;
  const k = unit * Math.hypot(matrix[0], matrix[1], matrix[2]);
  const D = orthographic ? 100 * k : perspective;
  const B = new Matrix4().set(
    unit,
    0,
    0,
    layout.board.x,
    0,
    0,
    unit,
    layout.board.y,
    0,
    unit,
    0,
    0,
    0,
    0,
    0,
    1
  );
  const view = new Matrix4()
    .makeScale(1 / k, 1 / k, 1 / k)
    .multiply(new Matrix4().makeScale(1, -1, 1))
    .multiply(
      new Matrix4().makeTranslation(
        origin.x - space.width / 2,
        origin.y - space.height / 2,
        -D
      )
    )
    .multiply(M)
    .multiply(B);
  const world = view.invert();
  const position = new Vector3();
  const quaternion = new Quaternion();
  world.decompose(position, quaternion, new Vector3());
  const d = D / k;
  return {
    position: position.toArray(),
    quaternion: quaternion.toArray(),
    orthographic,
    fov: orthographic
      ? 0
      : (2 * Math.atan(space.height / 2 / perspective) * 180) / Math.PI,
    aspect: space.width / space.height,
    halfHeight: space.height / 2 / k,
    near: orthographic ? 1 : Math.max(0.5, d / 20),
    far: orthographic ? 400 : 12 * d + 50,
    width: space.width,
    height: space.height,
  };
}

// Where a world point is drawn, in px from the space's top-left
export function project(camera, point) {
  const world = new Matrix4().compose(
    new Vector3(...camera.position),
    new Quaternion(...camera.quaternion),
    new Vector3(1, 1, 1)
  );
  const p = new Vector3(...point).applyMatrix4(world.invert());
  const half = camera.height / 2;
  let nx, ny;
  if (camera.orthographic) {
    nx = p.x / (camera.halfHeight * camera.aspect);
    ny = p.y / camera.halfHeight;
  } else {
    const t = Math.tan((camera.fov * Math.PI) / 360);
    nx = p.x / (-p.z * t * camera.aspect);
    ny = p.y / (-p.z * t);
  }
  return [camera.width / 2 + nx * half * camera.aspect, half - ny * half];
}

// What the fit must keep inside the space
export function fitPoints(layout) {
  const { frame, hole } = layout;
  const corners = (r, y) => [
    [r.x0, y, r.z0],
    [r.x1, y, r.z0],
    [r.x0, y, r.z1],
    [r.x1, y, r.z1],
  ];
  return [
    ...corners(frame, LIP),
    ...corners(frame, LIP - FRAME_DEPTH),
    ...corners(hole, layout.size * FLAT_THICKNESS),
  ];
}

const smoothstep = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// x such that A x = b, for a 3 x 3 A, by Cramer's rule; null if A is singular
function solve3(A, b) {
  const det = (M) =>
    M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) -
    M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) +
    M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
  const d = det(A);
  if (!Number.isFinite(d) || Math.abs(d) < 1e-12) {
    return null;
  }
  return [0, 1, 2].map(
    (c) => det(A.map((row, r) => row.map((v, k) => (k === c ? b[r] : v)))) / d
  );
}

export function fit({ rotation, metrics, layout, perspective }) {
  const { space } = metrics;
  const w = smoothstep(0, 0.3, Math.hypot(...rotation));
  if (w === 0) {
    return { scale: 1, x: 0, y: 0 };
  }
  const pad = Math.min(space.width, space.height) * 0.1;
  const points = fitPoints(layout);
  // How far the box of the points drawn with a transform is from fitting:
  // the logarithm of the scale that would fit it, and the move that would
  // centre it, in px
  const miss = ([logScale, x, y]) => {
    const cam = cameraFor({
      matrix: cssMatrix({ rotation, scale: Math.exp(logScale), x, y }),
      metrics,
      layout,
      perspective,
    });
    const projected = points.map((p) => project(cam, p));
    const xs = projected.map((p) => p[0]);
    const ys = projected.map((p) => p[1]);
    const x0 = Math.min(...xs),
      x1 = Math.max(...xs),
      y0 = Math.min(...ys),
      y1 = Math.max(...ys);
    return [
      Math.log(
        Math.min(
          (space.width - pad) / (x1 - x0),
          (space.height - pad) / (y1 - y0)
        )
      ),
      space.width / 2 - (x0 + x1) / 2,
      space.height / 2 - (y0 + y1) / 2,
    ];
  };
  // One number for how far, a scale's logarithm weighed as px across the
  // space
  const far = (m) => Math.hypot(m[0] * space.height, m[1], m[2]);
  const done = (m) =>
    Math.abs(m[0]) < 1e-4 && Math.abs(m[1]) < 0.05 && Math.abs(m[2]) < 0.05;
  // Newton's method, with the slopes measured by small steps, and each step
  // halved until it brings the fit nearer. Under perspective, scaling or
  // moving the board also brings parts of it nearer the eye, the more so the
  // lower the view, so that scaling by the shortfall and moving by the
  // offset overshoot until, low down, they no longer settle.
  const SMALL = [1e-4, 0.01, 0.01];
  let at = [0, 0, 0];
  let m = miss(at);
  for (let i = 0; i < 20 && !done(m); i++) {
    // J[r][c]: how residual r changes with unknown c
    const J = [[], [], []];
    SMALL.forEach((h, c) => {
      const moved = at.slice();
      moved[c] += h;
      const n = miss(moved);
      n.forEach((v, r) => (J[r][c] = (v - m[r]) / h));
    });
    const step = solve3(
      J,
      m.map((v) => -v)
    );
    if (!step) {
      break;
    }
    let t = 1;
    let next, n;
    for (let j = 0; j < 8; j++, t /= 2) {
      next = at.map((v, c) => v + step[c] * t);
      n = miss(next);
      if (far(n) < far(m)) {
        break;
      }
    }
    // Stalled short of done: no step brings it nearer. Every step taken
    // brought it nearer, so `at` is the best found yet, and that is the
    // fit, not quite settled.
    if (!(far(n) < far(m))) {
      break;
    }
    at = next;
    m = n;
  }
  const scale = Math.exp(at[0]);
  const [, x, y] = at;
  const result = { scale: 1 + (scale - 1) * w, x: x * w, y: y * w };
  // Never a transform that can't be drawn: the starting guess instead
  return Object.values(result).every(Number.isFinite) && result.scale > 0
    ? result
    : { scale: 1, x: 0, y: 0 };
}

// `base` (fit()'s transform) zoomed by `zoom` about the board's centre: the
// scale times `zoom`, and x, y moved so that world [0, 0, 0] is drawn where
// `base` draws it. The first guess scales x, y with it; perspective puts that
// slightly off, and each step moves it by what is left.
export function zoomed({ base, zoom, rotation, metrics, layout, perspective }) {
  if (zoom === 1) {
    return base;
  }
  const centre = (transform) =>
    project(
      cameraFor({
        matrix: cssMatrix({ rotation, ...transform }),
        metrics,
        layout,
        perspective,
      }),
      [0, 0, 0]
    );
  const target = centre(base);
  const scale = base.scale * zoom;
  let x = base.x * zoom,
    y = base.y * zoom;
  for (let i = 0; i < 20; i++) {
    const [px, py] = centre({ scale, x, y });
    const dx = target[0] - px,
      dy = target[1] - py;
    if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) {
      break;
    }
    x += dx;
    y += dy;
  }
  return { scale, x, y };
}
