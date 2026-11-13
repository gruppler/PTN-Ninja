// Plain functions: the easing and the paths of animated pieces. No GPU and no
// three.js in here. A placement is pieceTransforms' { id, color, kind, x, y,
// z, yaw }, with a `scale` (default 1) that scales the piece about its base.
// Nothing here changes a piece's scale: a solid thing keeps its size.
import {
  CAP_DIAMETER,
  FLAT_SIZE,
  FLAT_THICKNESS,
  PIECE_HEIGHT,
} from "./dimensions";

// How long a flip of the board takes, and the turning part of a turn, in
// seconds
export const TURN_DURATION = 0.4;

// A turn lifts the board before it turns and sets it down after: the lift
// takes RISE_BASE + RISE_PER_SQUARE × its height in seconds, at most
// RISE_MAX, and the turn starts as soon as the board is clear of what it
// would sweep, so a turn lasts TURN_DURATION + 2 × the lead, at most this
const RISE_BASE = 0.08;
const RISE_PER_SQUARE = 0.12;
const RISE_MAX = 0.22;
export const TURN_DURATION_MAX = TURN_DURATION + 2 * RISE_MAX;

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

// 0 to 1 with no jolt at either end, for x from 0 to 1
const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const clamp01 = (x) => Math.min(Math.max(x, 0), 1);

// Whether an angle leaves the board's squares in their hole: a whole number
// of quarter turns
const squared = (angle) => Math.abs(Math.sin(2 * angle)) < 1e-9;

// The board as a body part-way, by `t` in [0, 1] of plan.duration, through
// a turn planned by planTurn: { angle, lift, progress }. It rises over the
// plan's `rise` from the start and settles over as long to the end; it turns
// by angle × ease over TURN_DURATION from the plan's `lead`. `progress` is
// how far it has turned, from 0 to 1.
export function bodyAt(plan, t) {
  if (t >= 1) {
    return { angle: plan.angle, lift: 0, progress: 1 };
  }
  const s = Math.max(t, 0) * plan.duration;
  const up =
    plan.rise > 0
      ? Math.min(smooth(s / plan.rise), smooth((plan.duration - s) / plan.rise))
      : 1;
  const progress = ease(clamp01((s - plan.lead) / TURN_DURATION));
  return { angle: plan.angle * progress, lift: plan.lift * up, progress };
}

// A turn of the board by `angle` (layout.boardTurn's), lifted `lift`
// squares (layout.turnLift's): { angle, lift, rise, lead, duration }, in
// seconds. `need` (layout.turnNeed's) says how high the board must be when
// turned by an angle; the turn starts as early as it leaves the board that
// high at every moment, so that the board rises while it starts to turn and
// settles as it finishes, and at the latest once it is all the way up.
export function planTurn(angle, lift, need) {
  const needs = need || ((a) => (squared(a) ? 0 : lift));
  const rise = Math.min(RISE_BASE + RISE_PER_SQUARE * lift, RISE_MAX);
  const plan = (lead) => ({
    angle,
    lift,
    rise,
    lead,
    duration: TURN_DURATION + 2 * lead,
  });
  const STEPS = 20;
  const SAMPLES = 240;
  for (let i = 0; i < STEPS; i++) {
    const candidate = plan((rise * i) / STEPS);
    let clear = true;
    for (let k = 0; k <= SAMPLES && clear; k++) {
      const body = bodyAt(candidate, k / SAMPLES);
      clear = body.lift >= needs(body.angle);
    }
    if (clear) {
      return candidate;
    }
  }
  return plan(rise);
}

// How far a wall must turn back by the end of a turn by `angle` to lean as
// it did: a wall's lean belongs to the room, not the board. A wall looks the
// same half a turn round, so this is within a quarter turn either way, and a
// quarter turn goes back the way the board went.
const wallReturn = (from, to, angle) => {
  const off = to.yaw - (from.yaw - angle);
  const back = off - Math.PI * Math.round(off / Math.PI);
  return Math.abs(Math.abs(back) - Math.PI / 2) < 1e-9
    ? (Math.sign(angle) * Math.PI) / 2
    : back;
};

// A board piece riding the board through a turn planned by planTurn, by `t`
// in [0, 1] of plan.duration: `from` turned with the board about its centre
// and lifted with it. [x, z] turned by a is [x cos a − z sin a, x sin a +
// z cos a], which is three.js's yaw of −a. A wall turns back as it goes, to
// lean at the end as it leaned at the start.
export function turnAt(from, to, plan, t) {
  if (t >= 1) {
    return to;
  }
  const { angle, lift, progress } = bodyAt(plan, t);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  let yaw = (from.yaw || 0) - angle;
  if (from.kind === "wall") {
    yaw += wallReturn(from, to, plan.angle) * progress;
  }
  return {
    ...from,
    x: from.x * cos - from.z * sin,
    y: from.y + lift,
    z: from.x * sin + from.z * cos,
    yaw,
    scale: 1,
  };
}

// How high a piece's arc rises over its way, for a way `distance` squares
// long: ARC_PER_SQUARE a square, but no lower than ARC_FLOOR, so that a
// one-square hop is seen, and no higher than ARC_CEILING, so that a long one
// stays in view
export const ARC_FLOOR = 0.35;
export const ARC_PER_SQUARE = 0.3;
export const ARC_CEILING = 1.5;
export const arcHeight = (distance) =>
  Math.min(Math.max(ARC_PER_SQUARE * distance, ARC_FLOOR), ARC_CEILING);

// Where an arc from `from` to `to` ({ x, y, z }) is when `e` of the way
// along it: straight across, and up by `peak` at the middle on a parabola
// over the straight line between their heights
export function arcAt(from, to, peak, e) {
  const mix = (a, b) => a * (1 - e) + b * e;
  return {
    x: mix(from.x, to.x),
    y: mix(from.y, to.y) + 4 * peak * e * (1 - e),
    z: mix(from.z, to.z),
  };
}

// How far a piece's footprint reaches from its centre, whatever its yaw
const REACH = {
  flat: Math.hypot(FLAT_SIZE, FLAT_SIZE) / 2,
  wall: Math.hypot(FLAT_THICKNESS, FLAT_SIZE) / 2,
  cap: Math.hypot(CAP_DIAMETER, CAP_DIAMETER) / 2,
};
// The room a hop leaves between a piece and one it passes over
const HOP_CLEARANCE = 0.02;
const HOP_SAMPLES = 400;

// The peak of each piece's arc in a flip, by id: `movers` [{ from, to }] the
// board's pieces that move, `still` the placements that stay (on the mirror
// line). A stack travels as one, at one peak. Each starts at arcHeight of
// its way; shorter ways are settled first, and a longer one rises above any
// it would meet on its way, at whatever height that takes. All of them
// travel together, `e` of the way at once.
export function hopPeaks(movers, still = []) {
  const key = ({ x, z }) => `${x.toFixed(4)},${z.toFixed(4)}`;
  const stacks = new Map();
  const add = (from, to) => {
    const k = key(from);
    let stack = stacks.get(k);
    if (!stack) {
      stack = {
        ids: [],
        from: { x: from.x, z: from.z },
        to: { x: to.x, z: to.z },
        base: Infinity,
        top: -Infinity,
        reach: 0,
        peak: 0,
      };
      stacks.set(k, stack);
    }
    stack.ids.push(from.id);
    stack.base = Math.min(stack.base, from.y);
    stack.top = Math.max(stack.top, from.y + PIECE_HEIGHT[from.kind]);
    stack.reach = Math.max(stack.reach, REACH[from.kind]);
    return stack;
  };
  const moving = [...new Set(movers.map(({ from, to }) => add(from, to)))].map(
    (stack) => {
      stack.length = Math.hypot(
        stack.to.x - stack.from.x,
        stack.to.z - stack.from.z
      );
      stack.peak = arcHeight(stack.length);
      return stack;
    }
  );
  const done = [...new Set(still.map((p) => add(p, p)))];
  moving.sort((a, b) => a.length - b.length || (a.ids[0] < b.ids[0] ? -1 : 1));

  const at = (stack, e) => [
    stack.from.x + (stack.to.x - stack.from.x) * e,
    stack.from.z + (stack.to.z - stack.from.z) * e,
  ];
  const bump = (e) => 4 * e * (1 - e);
  // How close the centres of `a` and `b` come between e0 and e1: each goes
  // straight, so the line between them moves straight too
  const closest = (a, b, e0, e1) => {
    const [ax0, az0] = at(a, e0);
    const [ax1, az1] = at(a, e1);
    const [bx0, bz0] = at(b, e0);
    const [bx1, bz1] = at(b, e1);
    const rx = ax0 - bx0;
    const rz = az0 - bz0;
    const dx = ax1 - bx1 - rx;
    const dz = az1 - bz1 - rz;
    const dd = dx * dx + dz * dz;
    const s = dd > 0 ? clamp01(-(rx * dx + rz * dz) / dd) : 0;
    return Math.hypot(rx + s * dx, rz + s * dz);
  };
  // The least peak `a` needs to pass over `b` where they meet, or its own
  // if they don't
  const over = (a, b) => {
    let peak = a.peak;
    if (closest(a, b, 0, 1) >= a.reach + b.reach) {
      return peak;
    }
    for (let k = 0; k < HOP_SAMPLES; k++) {
      const e0 = k / HOP_SAMPLES;
      const e1 = (k + 1) / HOP_SAMPLES;
      if (closest(a, b, e0, e1) >= a.reach + b.reach) {
        continue;
      }
      // A parabola is lowest at an end of a step, and highest at its
      // middle if the step holds it
      const low = Math.min(bump(e0), bump(e1));
      const high = e0 <= 0.5 && e1 >= 0.5 ? 1 : Math.max(bump(e0), bump(e1));
      const aBottom = a.base + peak * low;
      const aTop = a.top + peak * high;
      const bBottom = b.base + b.peak * low;
      const bTop = b.top + b.peak * high;
      if (aBottom >= bTop + HOP_CLEARANCE || bBottom >= aTop + HOP_CLEARANCE) {
        continue;
      }
      peak = Math.max(
        peak,
        (bTop + HOP_CLEARANCE - a.base) / Math.max(low, 1e-6)
      );
    }
    return peak;
  };
  moving.forEach((a) => {
    let raised = true;
    while (raised) {
      raised = false;
      done.forEach((b) => {
        const peak = over(a, b);
        if (peak > a.peak) {
          a.peak = peak;
          raised = true;
        }
      });
    }
    done.push(a);
  });
  const peaks = new Map();
  moving.forEach((stack) =>
    stack.ids.forEach((id) => peaks.set(id, stack.peak))
  );
  return peaks;
}

// A board piece part-way through a flip: it hops from `from` to its
// mirrored place `to` on an arc rising `peak` (hopPeaks'), `ease(t)` of the
// way along it, and keeps its size, kind and yaw
export function flipAt(from, to, peak, t) {
  if (t >= 1) {
    return to;
  }
  return { ...from, ...arcAt(from, to, peak, ease(t)), scale: 1 };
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
