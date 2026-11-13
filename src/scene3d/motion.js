// Plain functions: the easing and the paths of animated pieces. No GPU and no
// three.js in here. A placement is pieceTransforms' { id, color, kind, x, y,
// z, yaw }, with a `scale` (default 1) that scales the piece about its base.

// How long a turn or a flip of the board takes, in seconds
export const TURN_DURATION = 0.4;

// How long a change of the 3D view eases, in seconds: $transition-duration
export const VIEW_DURATION = 0.3;

// The board's CSS easing, $transition-easing: cubic-bezier(0.3, 0.3, 0.5, 1)
const X1 = 0.3;
const Y1 = 0.3;
const X2 = 0.5;
const Y2 = 1;
const bezier = (a, b, s) =>
  3 * (1 - s) * (1 - s) * s * a + 3 * (1 - s) * s * s * b + s * s * s;
const slope = (a, b, s) =>
  3 * (1 - s) * (1 - s) * a + 6 * (1 - s) * s * (b - a) + 3 * s * s * (1 - b);

export function ease(t) {
  if (t <= 0) {
    return 0;
  }
  if (t >= 1) {
    return 1;
  }
  // The curve's parameter s where its x is t: Newton's method, falling back
  // to bisection where the slope is too flat
  let s = t;
  for (let i = 0; i < 8; i++) {
    const error = bezier(X1, X2, s) - t;
    if (Math.abs(error) < 1e-7) {
      return bezier(Y1, Y2, s);
    }
    const d = slope(X1, X2, s);
    if (Math.abs(d) < 1e-6) {
      break;
    }
    s -= error / d;
  }
  let lo = 0;
  let hi = 1;
  s = t;
  for (let i = 0; i < 40; i++) {
    if (bezier(X1, X2, s) < t) {
      lo = s;
    } else {
      hi = s;
    }
    s = (lo + hi) / 2;
  }
  return bezier(Y1, Y2, s);
}

// A board piece part-way through a turn by `angle` about the board's centre:
// its [x, z] turned by α = angle · ease(t), and drawn in by 1 / (|cos α| +
// |sin α|), so that the board's contents stay inside the board. Its height,
// yaw and kind stay as they were: a turn moves pieces and never spins them.
export function turnAt(from, to, angle, t) {
  if (t >= 1) {
    return to;
  }
  const a = angle * ease(t);
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const k = 1 / (Math.abs(cos) + Math.abs(sin));
  return {
    ...from,
    x: k * (from.x * cos - from.z * sin),
    z: k * (from.x * sin + from.z * cos),
    scale: 1,
  };
}

// A board piece part-way through a flip: it slides straight toward its
// mirrored place while it shrinks about its base to nothing on the mirror
// line, then grows back to its size there. Its kind and yaw are `from`'s
// until the middle and `to`'s after.
export function flipAt(from, to, t) {
  if (t >= 1) {
    return to;
  }
  const e = ease(t);
  const scale = Math.abs(1 - 2 * e);
  const like = e < 0.5 ? from : to;
  return {
    ...like,
    x: from.x + e * (to.x - from.x),
    y: like.y * scale,
    z: from.z + e * (to.z - from.z),
    scale,
  };
}

// A view ({ rotation: [x, y], scale, x, y }, as camera.cssTransform takes it)
// part-way, by `t` in [0, 1] of VIEW_DURATION, from `from` to `to`: each
// number eased along the board's curve
export function viewAt(from, to, t) {
  if (t >= 1) {
    return to;
  }
  const e = ease(t);
  const mix = (a, b) => a + (b - a) * e;
  return {
    rotation: [
      mix(from.rotation[0], to.rotation[0]),
      mix(from.rotation[1], to.rotation[1]),
    ],
    scale: mix(from.scale, to.scale),
    x: mix(from.x, to.x),
    y: mix(from.y, to.y),
  };
}
