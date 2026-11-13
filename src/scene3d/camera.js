// The 3D board's camera is the 2.5D board's CSS transform, found again as a
// perspective (or orthographic) camera. Plain functions: three.js's maths, no
// GPU. See layout.js for the world's coordinates; a Camera is
// { position, quaternion, orthographic, fov, aspect, halfHeight, near, far,
//   width, height }.
import { Matrix4, Quaternion, Vector3 } from "three";
import { FLAT_THICKNESS, FRAME_DEPTH, LIP } from "./dimensions";

const MAX_ANGLE = 30;

// How far in front of the screen CSS puts the eye, in px (Board.vue)
export function perspectiveDistance({
  screenHeight,
  perspective,
  orthographic,
}) {
  return orthographic ? 0 : screenHeight * Math.pow(3, 1 - perspective / 10);
}

// The container's transform, as Board.vue writes it (with scale3d)
export function cssTransform({ rotation: [rx, ry], scale = 1, x = 0, y = 0 }) {
  return `translate(${x}px, ${y}px) scale3d(${scale}, ${scale}, ${scale}) rotateZ(${
    -rx * ry * 45
  }deg) rotate3d(${ry}, ${rx}, 0, ${Math.hypot(rx, ry) * MAX_ANGLE}deg)`;
}

// The same transform as a column-major matrix in CSS's space. Chromium keeps
// scale3d's factors and rotate3d's axis as 32-bit floats, so they are rounded
// the same way here to agree with it to rounding error.
export function cssMatrix({ rotation: [rx, ry], scale = 1, x = 0, y = 0 }) {
  const angle = (Math.hypot(rx, ry) * (MAX_ANGLE * Math.PI)) / 180;
  const m = new Matrix4().makeTranslation(x, y, 0);
  m.multiply(
    new Matrix4().makeScale(
      Math.fround(scale),
      Math.fround(scale),
      Math.fround(scale)
    )
  );
  m.multiply(new Matrix4().makeRotationZ((-rx * ry * 45 * Math.PI) / 180));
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

export function fit({ rotation, metrics, layout, perspective }) {
  const { space } = metrics;
  const w = smoothstep(0, 0.3, Math.hypot(...rotation));
  if (w === 0) {
    return { scale: 1, x: 0, y: 0 };
  }
  const pad = Math.min(space.width, space.height) * 0.1;
  const points = fitPoints(layout);
  let scale = 1,
    x = 0,
    y = 0;
  for (let i = 0; i < 20; i++) {
    const cam = cameraFor({
      matrix: cssMatrix({ rotation, scale, x, y }),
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
    const k = Math.min(
      (space.width - pad) / (x1 - x0),
      (space.height - pad) / (y1 - y0)
    );
    const dx = space.width / 2 - (x0 + x1) / 2;
    const dy = space.height / 2 - (y0 + y1) / 2;
    if (Math.abs(k - 1) < 1e-4 && Math.abs(dx) < 0.05 && Math.abs(dy) < 0.05) {
      break;
    }
    scale *= k;
    x = (x + dx) * k;
    y = (y + dy) * k;
  }
  return { scale: 1 + (scale - 1) * w, x: x * w, y: y * w };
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
