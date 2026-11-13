// Plain functions: the easing and the paths of animated pieces. No GPU and no
// three.js in here. A placement is pieceTransforms' { id, color, kind, x, y,
// z, yaw }, with a `scale` (default 1) that scales the piece about its base.

// How long a turn or a flip of the board takes, in seconds
export const TURN_DURATION = 0.4;

// How long a change of the 3D view eases, in seconds: the duration of
// $generic-hover-transition, the 2.5D board's transform transition
export const VIEW_DURATION = 0.3;

// The CSS timing function cubic-bezier(x1, y1, x2, y2), as a function of t
const cubicBezier = (x1, y1, x2, y2) => {
  const bezier = (a, b, s) =>
    3 * (1 - s) * (1 - s) * s * a + 3 * (1 - s) * s * s * b + s * s * s;
  const slope = (a, b, s) =>
    3 * (1 - s) * (1 - s) * a + 6 * (1 - s) * s * (b - a) + 3 * s * s * (1 - b);
  return (t) => {
    if (t <= 0) {
      return 0;
    }
    if (t >= 1) {
      return 1;
    }
    // The curve's parameter s where its x is t: Newton's method, falling
    // back to bisection where the slope is too flat
    let s = t;
    for (let i = 0; i < 8; i++) {
      const error = bezier(x1, x2, s) - t;
      if (Math.abs(error) < 1e-7) {
        return bezier(y1, y2, s);
      }
      const d = slope(x1, x2, s);
      if (Math.abs(d) < 1e-6) {
        break;
      }
      s -= error / d;
    }
    let lo = 0;
    let hi = 1;
    s = t;
    for (let i = 0; i < 40; i++) {
      if (bezier(x1, x2, s) < t) {
        lo = s;
      } else {
        hi = s;
      }
      s = (lo + hi) / 2;
    }
    return bezier(y1, y2, s);
  };
};

// The board's CSS easing, $transition-easing: cubic-bezier(0.3, 0.3, 0.5, 1).
// Turns and flips take it.
export const ease = cubicBezier(0.3, 0.3, 0.5, 1);

// The easing of the 2.5D board's transform transition,
// $generic-hover-transition: cubic-bezier(.25, .8, .5, 1). The 3D view takes
// it.
export const easeView = cubicBezier(0.25, 0.8, 0.5, 1);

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
// number eased along easeView
export function viewAt(from, to, t) {
  if (t >= 1) {
    return to;
  }
  const e = easeView(t);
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
