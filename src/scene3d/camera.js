// The 3D board's camera is the 2.5D board's CSS transform, found again as a
// perspective (or orthographic) camera. Plain functions: three.js's maths, no
// GPU. See layout.js for the world's coordinates; a Camera is
// { position, quaternion, orthographic, fov, aspect, halfHeight, near, far,
//   width, height }.
import { Matrix4, Quaternion, Vector3 } from "three";
import { FLAT_THICKNESS, FRAME_DEPTH, LIP } from "./dimensions";

// Degrees of tilt per unit of rotation (the 2.5D board's limit, 1 unit, and
// the 3D view's, are Board.vue's)
const MAX_ANGLE = 30;
const DEGREES = 180 / Math.PI;
// Where the 3D view's tilt turns into a turntable's view, in y: from the
// 2.5D board's limit, so that every tilt the 2.5D board can show is the same
// in 3D, to half a unit past it
const BLEND_START = 1;
const BLEND_END = 1.5;
// The most any view is drawn from straight above, in degrees. Views rest
// within 75°, but a drag past a limit goes on a third as far until it is
// released, and that is drawn up to here and no further: never edge-on, never
// from under the table.
const HELD_ANGLE = 80;

// How far in front of the screen CSS puts the eye, in px (Board.vue)
export function perspectiveDistance({
  screenHeight,
  perspective,
  orthographic,
}) {
  return orthographic ? 0 : screenHeight * Math.pow(3, 1 - perspective / 10);
}

// How near to the 2D board's look (`flat`, 0 to 1) a view is orthographic:
// the eye would be too far off to tell
const FLAT_ENOUGH = 0.98;

// The eye's distance for a view `flat` of the way to the 2D board's, which
// has no perspective: `perspective` in the 3D view, further off the flatter
// it is, so that the perspective goes evenly, and 0 (orthographic) at last
export function flatPerspective(perspective, flat = 0) {
  return flat >= FLAT_ENOUGH ? 0 : perspective / (1 - flat);
}

// The turn about the screen's normal, in degrees, and the tilt's angle: the
// 2.5D board's -x·y·45°. Only tilts up to y = 1 come here (plainTilt); past
// it, tiltRotation hands the view over to the turntable's.
function tiltParts([rx, ry]) {
  const spin = -rx * ry * 45;
  return { rx, ry, spin, angle: Math.hypot(rx, ry) * MAX_ANGLE };
}

// A turntable's view, [azimuth, elevation] in degrees: the board spun by the
// azimuth about its vertical axis, then tilted back by the elevation from
// straight above, about the screen's horizontal axis, so that it never rolls.
// An azimuth of 0 is the 2D board's way up; a positive one turns the board
// clockwise on the screen, its near edge to the left.
function turntableRotation([azimuth, rawElevation]) {
  // (A view that isn't a number stays one, for the fit to refuse)
  const elevation = Number.isFinite(rawElevation)
    ? Math.max(-HELD_ANGLE, Math.min(HELD_ANGLE, rawElevation))
    : rawElevation;
  return {
    css: `rotateX(${elevation}deg) rotateZ(${azimuth}deg)`,
    matrix: new Matrix4()
      .makeRotationX(elevation / DEGREES)
      .multiply(new Matrix4().makeRotationZ(azimuth / DEGREES)),
  };
}

// A tilt [x, y] tilted no more than HELD_ANGLE: past it, the pair scaled back
// to it, keeping its direction
function heldTilt([rx, ry]) {
  const angle = Math.hypot(rx, ry) * MAX_ANGLE;
  if (!(angle > HELD_ANGLE) || !Number.isFinite(angle)) {
    return [rx, ry];
  }
  const k = HELD_ANGLE / angle;
  return [rx * k, ry * k];
}

// The 2.5D board's tilt, as the 3D view had it up to y = 1, held at
// HELD_ANGLE (which only a sideways drag far past the limit reaches). Chromium
// keeps rotate3d's axis as 32-bit floats, so it is rounded the same way here.
function plainTilt(rotation) {
  const { rx, ry, spin, angle } = tiltParts(heldTilt(rotation));
  const matrix = new Matrix4().makeRotationZ(spin / DEGREES);
  if (angle) {
    const axis = new Vector3(Math.fround(ry), Math.fround(rx), 0).normalize();
    matrix.multiply(new Matrix4().makeRotationAxis(axis, angle / DEGREES));
  }
  return {
    css: `rotateZ(${spin}deg) rotate3d(${ry}, ${rx}, 0, ${angle}deg)`,
    matrix,
  };
}

// The turntable's view the 3D view's tilt [x, y] is from BLEND_END on: y
// sets the elevation, 30° a unit, and x the azimuth, the 2.5D board's spin of
// 45° a unit
export function tiltTurntable([x, y]) {
  return [-45 * x, MAX_ANGLE * y];
}

// A rotation `matrix` as rotateZ(roll) rotateX(elevation) rotateZ(azimuth),
// in degrees: a turntable's view, rolled about the screen's normal. The
// elevation is in (0°, 180°), which a tilt off straight above always is.
function turntableAngles(matrix) {
  // Column-major: e[column * 4 + row]
  const e = matrix.elements;
  return {
    roll: Math.atan2(e[8], -e[9]) * DEGREES,
    elevation: Math.acos(Math.max(-1, Math.min(1, e[10]))) * DEGREES,
    azimuth: Math.atan2(e[2], e[6]) * DEGREES,
  };
}

// The 3D view's tilt: the 2.5D board's up to BLEND_START, where a sideways
// drag spins the board about the screen's normal; a turntable's view from
// BLEND_END, where it turns the board about its own vertical axis and never
// rolls it; and between them, from the tilt as BLEND_START has it to the
// turntable's view as BLEND_END has it, each angle on its own, so that each
// only ever goes one way as y does: the azimuth to the turntable's, eased;
// the roll to none and the elevation, evenly (a roll eased would lag the
// elevation, and tip the screen's level line further over before it came
// back). A blend of the two views at each y swung the board's heading and
// elevation past where they end and back, wherever x isn't 0: past
// BLEND_START the tilt's azimuth goes on turning, and its elevation, 30° a
// unit of x and y together, is over the turntable's, 30° a unit of y.
function tiltRotation(rotation) {
  const [x, y] = rotation;
  const w = smoothstep(BLEND_START, BLEND_END, y);
  if (!(w > 0)) {
    return plainTilt(rotation);
  }
  if (w >= 1) {
    return turntableRotation(tiltTurntable(rotation));
  }
  const from = turntableAngles(plainTilt([x, BLEND_START]).matrix);
  const [azimuth, elevation] = tiltTurntable([x, BLEND_END]);
  // The turntable's azimuth the same way round as the tilt's
  const to = azimuth + 360 * Math.round((from.azimuth - azimuth) / 360);
  const t = (y - BLEND_START) / (BLEND_END - BLEND_START);
  const roll = from.roll * (1 - t);
  const tilt = from.elevation + (elevation - from.elevation) * t;
  const spin = from.azimuth + (to - from.azimuth) * w;
  return {
    css: `rotateZ(${roll}deg) rotateX(${tilt}deg) rotateZ(${spin}deg)`,
    matrix: new Matrix4()
      .makeRotationZ(roll / DEGREES)
      .multiply(new Matrix4().makeRotationX(tilt / DEGREES))
      .multiply(new Matrix4().makeRotationZ(spin / DEGREES)),
  };
}

// The view's rotation: the tilt's `rotation`, or the turntable's
// `turntable` where it has one
const rotationOf = ({ rotation, turntable }) =>
  turntable ? turntableRotation(turntable) : tiltRotation(rotation);

// The container's transform, as Board.vue writes it (with scale3d)
export function cssTransform({ rotation, turntable, scale = 1, x = 0, y = 0 }) {
  return `translate(${x}px, ${y}px) scale3d(${scale}, ${scale}, ${scale}) ${
    rotationOf({ rotation, turntable }).css
  }`;
}

// Reused by cssMatrix and cameraFor, which run in every frame the view moves,
// and keep none of them past their return
const scratch = {
  css: new Matrix4(),
  cssScale: new Matrix4(),
  matrix: new Matrix4(),
  board: new Matrix4(),
  view: new Matrix4(),
  flip: new Matrix4(),
  shift: new Matrix4(),
  position: new Vector3(),
  quaternion: new Quaternion(),
  scale: new Vector3(),
};

// The same transform as a column-major matrix in CSS's space. Chromium keeps
// scale3d's factors as 32-bit floats, so they are rounded the same way here
// to agree with it to rounding error.
export function cssMatrix({ rotation, turntable, scale = 1, x = 0, y = 0 }) {
  const m = scratch.css.makeTranslation(x, y, 0);
  m.multiply(
    scratch.cssScale.makeScale(
      Math.fround(scale),
      Math.fround(scale),
      Math.fround(scale)
    )
  );
  m.multiply(rotationOf({ rotation, turntable }).matrix);
  return m.toArray();
}

// The point the view turns, tilts and scales about: the centre of the whole
// board, the container with everything on it (squares, side panel, header),
// so that the whole board turns about its own middle and no part of it
// swings wide. In the world it is layout.center, on the squares' plane. The
// container's CSS transform-origin, where cameraFor puts it too: in px from
// its corner as `metrics` measured it, never a percentage, so that the pivot
// moves only when it is set, with the transform and the camera, not when the
// container's size changes before them.
export function transformOrigin(metrics) {
  return `${metrics.width / 2}px ${metrics.height / 2}px`;
}

// The pivot (transformOrigin) as a world point
export function pivot(layout) {
  return [layout.center.x, 0, layout.center.z];
}

// `matrix` (cssMatrix's) applied about the container's transform-origin
export function cameraFor({ matrix, metrics, layout, perspective }) {
  const { space, origin } = metrics;
  const M = scratch.matrix.fromArray(matrix);
  const orthographic = !perspective;
  const unit = layout.unit;
  const k = unit * Math.hypot(matrix[0], matrix[1], matrix[2]);
  const D = orthographic ? 100 * k : perspective;
  const B = scratch.board.set(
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
  const view = scratch.view
    .makeScale(1 / k, 1 / k, 1 / k)
    .multiply(scratch.flip.makeScale(1, -1, 1))
    .multiply(
      scratch.shift.makeTranslation(
        origin.x - space.width / 2,
        origin.y - space.height / 2,
        -D
      )
    )
    .multiply(M)
    .multiply(B);
  const world = view.invert();
  const { position, quaternion } = scratch;
  world.decompose(position, quaternion, scratch.scale);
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
    // (an eye far off, as the perspective goes, keeps the depths it tells
    // apart to those round the board)
    near: orthographic ? 1 : Math.max(0.5, d / 20, d - 100),
    far: orthographic ? 400 : d + Math.min(11 * d + 50, 1200),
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

// What the fit must keep inside the space: the frame, and as high as a
// board's size of flats over the hole, which holds the panel and the
// reserve's piles of as many (layout.js's unplayedPlace), beside the board
// or under it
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

// How far a tilt is from straight above, from 0 (there) to 1 (0.3 or more
// away), by which the fit moves the board from the 2D position to its own
function fitWeight(rotation) {
  return smoothstep(0, 0.3, Math.hypot(...rotation));
}

// The tilt the store starts with (ui/state.js's boardRotation), whose fit a
// turntable takes its size from; Board.vue passes the store's own
export const HOME_TILT = [0, 0.65];

// How far up or down a turntable at `elevation`, at `scale`, must be moved
// for the middle of the board's box, unturned, to be drawn in the middle of
// the space, in px: as a tilt's fit centres it
function centring({ elevation, scale, metrics, layout, perspective }) {
  const { space } = metrics;
  const points = fitPoints(layout);
  // How far the middle of the board's box, drawn moved by y, is from the
  // space's, in px
  const miss = (y) => {
    const cam = cameraFor({
      matrix: cssMatrix({ turntable: [0, elevation], scale, y }),
      metrics,
      layout,
      perspective,
    });
    const ys = points.map((p) => project(cam, p)[1]);
    return space.height / 2 - (Math.min(...ys) + Math.max(...ys)) / 2;
  };
  // Newton's method: a move of y moves the board's box by about as much,
  // a little more or less under perspective
  const SMALL = 0.01;
  let y = 0;
  let m = miss(y);
  for (let i = 0; i < 20 && Math.abs(m) >= 0.01; i++) {
    const slope = (miss(y + SMALL) - m) / SMALL;
    if (!Number.isFinite(slope) || Math.abs(slope) < 1e-6) {
      break;
    }
    y -= m / slope;
    m = miss(y);
  }
  return y;
}

// The last fit turntableFit took from a tilt's, and what for
let homeFit = null;

// What a turntable takes from the tilt `home`'s fit, for this space, board
// and perspective: its size, at every azimuth and elevation, and how far its
// centring is from the tilt's at the tilt's elevation, which each settles
// only to within a few hundredths of a px. A tilt straight back is a
// turntable's view at azimuth 0; moved by that much more at every elevation,
// the turntable is the tilt's picture there to the bit.
function fromHome({ home, metrics, layout, perspective }) {
  if (
    !homeFit ||
    homeFit.metrics !== metrics ||
    homeFit.layout !== layout ||
    homeFit.perspective !== perspective ||
    homeFit.home[0] !== home[0] ||
    homeFit.home[1] !== home[1]
  ) {
    const tilt = fit({ rotation: home, metrics, layout, perspective });
    const elevation = Math.hypot(...home) * MAX_ANGLE;
    const w = smoothstep(0, 0.3 * MAX_ANGLE, elevation);
    const offset =
      home[0] === 0 && w === 1
        ? tilt.y -
          centring({
            elevation,
            scale: tilt.scale,
            metrics,
            layout,
            perspective,
          })
        : 0;
    homeFit = {
      metrics,
      layout,
      perspective,
      home: [home[0], home[1]],
      scale: tilt.scale,
      offset: Number.isFinite(offset) ? offset : 0,
    };
  }
  return homeFit;
}

// The turntable's transform: the size the default tilt (`home`, the store's
// default boardRotation, never the tilt in use) is fitted at, from every
// side, so that the board doesn't grow and shrink as it turns, and at the
// default view the turntable is the tilt's default picture; only the space,
// the board and the perspective change that size. From straight above it is
// that size too, and so not the 2D board's. It turns about the whole board's
// centre (transformOrigin), drawn in the middle of the space across, and so
// in the middle of the board's box across, but for what perspective makes of
// a board that isn't square. Looked at from lower down, the board's near
// side is drawn larger than its far side, and its frame stands up from the
// table, so that with its centre held in the middle of the space it would
// sit low: it is moved up or down by as much as centres the board, unturned,
// seen from that elevation, as a tilt's fit centres it (which also brings a
// board drawn at the top of its space to the middle), and by the home
// tilt's offset (fromHome). The move depends on the elevation alone, so the
// board turns in place, its centre drawn at one point from every side; from
// straight above it is none, and it comes in over the first 9°, as a tilt's
// fit does over its first 0.3.
function turntableFit({
  turntable,
  metrics,
  layout,
  perspective,
  home = HOME_TILT,
}) {
  const [azimuth, elevation] = turntable;
  if (!Number.isFinite(azimuth) || !Number.isFinite(elevation)) {
    return { scale: 1, x: 0, y: 0 };
  }
  const { scale, offset } = fromHome({ home, metrics, layout, perspective });
  const still = { scale, x: 0, y: 0 };
  const w = smoothstep(0, 0.3 * MAX_ANGLE, elevation);
  // Straight above, and below it (an elevation under 0, never shown), none
  if (w === 0) {
    return still;
  }
  const y =
    centring({ elevation, scale, metrics, layout, perspective }) + offset;
  return Number.isFinite(y) ? { scale, x: 0, y: y * w } : still;
}

// The transform that fits the board into the space. A tilt is fitted at
// every angle, the board filling the space as it tilts. A turntable keeps
// the size the default tilt, `home`, is fitted at (turntableFit). The zoom
// multiplies either. Both turn about the whole board's centre
// (transformOrigin), which is drawn where the 2D board has it moved by the
// fit's x, y alone; a tilt's fit moves and scales the board anew at every
// angle to fill the space, so as a tilt turns, that centre moves with the
// fit, not the turn.
export function fit({
  rotation,
  turntable,
  metrics,
  layout,
  perspective,
  home,
}) {
  if (turntable) {
    return turntableFit({ turntable, metrics, layout, perspective, home });
  }
  const { space } = metrics;
  const w = fitWeight(rotation);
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
      matrix: cssMatrix({
        rotation,
        scale: Math.exp(logScale),
        x,
        y,
      }),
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

// `base` (fit()'s transform) zoomed by `zoom` about the whole board's
// centre: the scale times `zoom`, and x, y such that that centre (pivot) is
// drawn where `base` draws it. It is the view's pivot, which no scale moves,
// so the first guess, base's x, y, is it; each step would move it by what
// is left.
export function zoomed({
  base,
  zoom,
  rotation,
  turntable,
  metrics,
  layout,
  perspective,
}) {
  if (zoom === 1) {
    return base;
  }
  const centre = (transform) =>
    project(
      cameraFor({
        matrix: cssMatrix({ rotation, turntable, ...transform }),
        metrics,
        layout,
        perspective,
      }),
      pivot(layout)
    );
  const target = centre(base);
  const scale = base.scale * zoom;
  let x = base.x,
    y = base.y;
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
