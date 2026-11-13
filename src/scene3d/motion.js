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

// A flip. Every stack off the mirror line goes to its mirrored square along
// the line through it across the mirror, and the lines are independent: no
// piece on one line comes near a piece on the next. On a line, its pairs
// (a stack and the one on its mirrored square) go in turn, outermost first,
// each starting as early as it meets nothing. In a pair, the taller stack A
// rises, goes over to the other's square and comes down there; the other, B,
// first slides along the board just out of A's way, under it, then rises
// over to A's empty square once A is past. A stack on its own goes the same
// way as A. So a stack in the air only ever passes over stacks standing on
// the board (B among them, while it slides), never over another in the air,
// and it rises just clear of the tallest of them, or by arcHeight of its way
// if that is higher: never more than ARC_CEILING above the tallest stack on
// its line.

// The room a stack in the air leaves over what it passes, in squares
const FLIP_CLEARANCE = 0.02;
// How long, in seconds, a stack takes to rise to `height` (and to come down
// from it), to go `distance` squares across, and to slide out of the way
const riseTime = (height) => 0.04 + 0.04 * height;
const carryTime = (distance) => 0.06 + 0.03 * distance;
const SLIDE_TIME = 0.06;
// The steps, in seconds, that a flip is planned and checked in, and how far
// a pair's start is put off at a time when it would meet something
const FLIP_STEP = 0.004;
const DELAY_STEPS = 5;
const DELAY_MAX = 20;
// The longest a flip lasts, in seconds: a longer plan is played faster, all
// of it alike, which keeps every piece clear of every other
export const FLIP_DURATION_MAX = 1.2;

// x in [0, 1] where smooth(x) is y
const smoothInverse = (y) => 0.5 - Math.sin(Math.asin(1 - 2 * clamp01(y)) / 3);

// A piece's footprint before its yaw, as layout.contactShades has it
const FOOTPRINT = {
  flat: [FLAT_SIZE, FLAT_SIZE],
  wall: [FLAT_THICKNESS, FLAT_SIZE],
  cap: [CAP_DIAMETER, CAP_DIAMETER],
};
// How far a piece's footprint reaches from its centre along [nx, nz]
const extent = ({ kind, yaw = 0 }, [nx, nz]) => {
  const [w, d] = FOOTPRINT[kind];
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return (
    (w / 2) * Math.abs(c * nx - s * nz) + (d / 2) * Math.abs(s * nx + c * nz)
  );
};

// 0 before `phase` [start, end], 1 after it, and smooth between
const across = ([start, end], time) =>
  end > start ? smooth((time - start) / (end - start)) : time >= end ? 1 : 0;

// Where a stack is along its way at `time`: how far it has gone, and how
// high its base is
const hopAt = (hop, time) => ({
  d:
    hop.slide * across(hop.sliding, time) +
    (hop.length - hop.slide) * across(hop.carrying, time),
  y: hop.height * (across(hop.rising, time) - across(hop.falling, time)),
});

// A flip of the board's stacks: `movers` [{ from, to }] the pieces that move
// (to their mirrored places), `still` the pieces on the mirror line. Gives
// { duration, hops }: how long it lasts, in seconds, and each moving piece's
// hop by id, for flipAt.
export function planFlip(movers, still = []) {
  const hops = new Map();
  if (!movers.length) {
    return { duration: 0, pace: 1, hops };
  }
  // The mirror's normal, and the direction along it
  const first = movers[0];
  const dx = first.to.x - first.from.x;
  const dz = first.to.z - first.from.z;
  const n = [dx / Math.hypot(dx, dz), dz / Math.hypot(dx, dz)];
  const m = [-n[1], n[0]];

  // Stacks, by square: where along the normal they start and end, how tall
  // they are and how far they reach along it
  const key = ({ x, z }) => `${x.toFixed(4)},${z.toFixed(4)}`;
  const stacks = new Map();
  const add = (from, to) => {
    const k = key(from);
    let stack = stacks.get(k);
    if (!stack) {
      stack = {
        ids: [],
        line: (from.x * m[0] + from.z * m[1]).toFixed(3),
        start: from.x * n[0] + from.z * n[1],
        end: to.x * n[0] + to.z * n[1],
        top: 0,
        reach: 0,
        hop: null,
      };
      stacks.set(k, stack);
    }
    stack.ids.push(from.id);
    stack.top = Math.max(stack.top, from.y + PIECE_HEIGHT[from.kind]);
    stack.reach = Math.max(stack.reach, extent(from, n));
    return stack;
  };
  movers.forEach(({ from, to }) => add(from, to));
  still.forEach((p) => add(p, p));
  const lines = new Map();
  stacks.forEach((stack) => {
    stack.moves = Math.abs(stack.end - stack.start) > 1e-9;
    const line = lines.get(stack.line) || [];
    line.push(stack);
    lines.set(stack.line, line);
  });

  // Where a stack is along the normal at `time`, and its base's height
  const track = (stack, time) => {
    if (!stack.hop) {
      return { s: stack.start, y: 0 };
    }
    const { d, y } = hopAt(stack.hop, time);
    return { s: stack.start + Math.sign(stack.end - stack.start) * d, y };
  };
  // Whether two stacks on a line meet between two moments, given where each
  // is at both ({ s, y }): they overlap along it and either both are up or
  // their heights overlap
  const meet = (a, a0, a1, b, b0, b1) => {
    const g0 = a0.s - b0.s;
    const g1 = a1.s - b1.s;
    const gap = g0 * g1 <= 0 ? 0 : Math.min(Math.abs(g0), Math.abs(g1));
    if (gap >= a.reach + b.reach - 1e-9) {
      return false;
    }
    if ((a0.y > 1e-9 || a1.y > 1e-9) && (b0.y > 1e-9 || b1.y > 1e-9)) {
      return true;
    }
    const aLow = Math.min(a0.y, a1.y);
    const bLow = Math.min(b0.y, b1.y);
    const aHigh = Math.max(a0.y, a1.y) + a.top;
    const bHigh = Math.max(b0.y, b1.y) + b.top;
    return aLow < bHigh - 1e-9 && bLow < aHigh - 1e-9;
  };
  // Where each stack is at each step, once its hop is settled
  const memo = new Map();
  const pointAt = (stack, i) => {
    let list = memo.get(stack);
    if (!list) {
      list = [];
      memo.set(stack, list);
    }
    return list[i] || (list[i] = track(stack, i * FLIP_STEP));
  };

  // The tallest stack of `line` but `skip` at a place strictly between `p`
  // and `q`, where it starts or ends
  const tallestBetween = (line, skip, p, q) => {
    const lo = Math.min(p, q) + 1e-9;
    const hi = Math.max(p, q) - 1e-9;
    let top = 0;
    line.forEach((other) => {
      if (skip.includes(other)) return;
      if (
        (other.start > lo && other.start < hi) ||
        (other.end > lo && other.end < hi)
      ) {
        top = Math.max(top, other.top);
      }
    });
    return top;
  };
  // How far a stack going from `p` to `q` along the normal can go before it
  // comes over a place in `places` ([{ s, reach }]), and how far from `q` it
  // may be once it is past all of them
  const room = (reach, p, q, places) => {
    const dir = Math.sign(q - p);
    const length = Math.abs(q - p);
    let start = length;
    let end = length;
    places.forEach(({ s, reach: other }) => {
      const ahead = (s - p) * dir;
      const behind = (q - s) * dir;
      if (ahead > 0 && behind > -(reach + other)) {
        start = Math.min(start, Math.max(0, ahead - reach - other));
      }
      if (behind > 0 && ahead > -(reach + other)) {
        end = Math.min(end, Math.max(0, behind - reach - other));
      }
    });
    return { start, end, length };
  };
  // The places of `line`'s stacks but `skip`: where each starts and ends
  const places = (line, skip) => {
    const list = [];
    line.forEach((other) => {
      if (skip.includes(other)) return;
      list.push({ s: other.start, reach: other.reach });
      if (other.moves) list.push({ s: other.end, reach: other.reach });
    });
    return list;
  };
  // A hop from `p` to `q` (along the normal) rising `height`, starting at
  // `t0` and lifting only once past what is near its start and coming down
  // only once past what is near its end (`free`, room's); `slide` is how far
  // it has slid before, between `slid` [start, end]
  const hop = (t0, height, free, slide = 0, slid = [0, 0]) => {
    const rise = riseTime(height);
    const across = free.length - slide;
    const carry = carryTime(across);
    const rising = [t0, t0 + rise];
    const lift = across > 0 ? clamp01(free.start / across) : 1;
    // A step to spare where one motion must be over before the next starts
    const c0 =
      lift > 0
        ? Math.max(t0, t0 + rise - carry * smoothInverse(lift))
        : t0 + rise + 2 * FLIP_STEP;
    const carrying = [c0, c0 + carry];
    const land = across > 0 ? clamp01(1 - free.end / across) : 0;
    const f0 = Math.max(
      t0 + rise,
      c0 + carry - rise,
      land < 1 ? c0 + carry * smoothInverse(land) : c0 + carry + 2 * FLIP_STEP
    );
    return {
      length: free.length,
      height,
      slide,
      sliding: slid,
      rising,
      carrying,
      falling: [f0, f0 + rise],
      end: Math.max(f0 + rise, carrying[1]),
    };
  };

  let duration = 0;
  lines.forEach((line) => {
    // The pairs, outermost first
    const moving = line
      .filter((stack) => stack.moves)
      .sort(
        (a, b) => Math.abs(b.start) - Math.abs(a.start) || a.start - b.start
      );
    const pairs = [];
    const paired = new Set();
    moving.forEach((stack) => {
      if (paired.has(stack)) return;
      const partner = moving.find(
        (other) => other !== stack && Math.abs(other.start - stack.end) < 1e-6
      );
      paired.add(stack);
      if (partner) paired.add(partner);
      pairs.push(
        !partner || stack.top >= partner.top
          ? [stack, partner]
          : [partner, stack]
      );
    });
    pairs.forEach(([a, b]) => {
      // A: over the other stacks between, and B, to B's square
      const aOver = Math.max(
        tallestBetween(line, [a, b], a.start, a.end),
        b ? b.top : 0
      );
      const aHeight = Math.max(
        arcHeight(Math.abs(a.end - a.start)),
        aOver + FLIP_CLEARANCE
      );
      const aPlaces = places(line, [a, b]);
      let bSlide = 0;
      let bFrom = 0;
      if (b) {
        // B slides toward A's square until A clears it
        bSlide = a.reach + b.reach;
        bFrom = b.start + Math.sign(b.end - b.start) * bSlide;
        aPlaces.push({ s: bFrom, reach: b.reach });
      }
      const plan = (delay) => {
        a.hop = hop(delay, aHeight, room(a.reach, a.start, a.end, aPlaces));
        if (b) {
          const bPlaces = places(line, [a, b]);
          const bHeight = Math.max(
            arcHeight(Math.abs(b.end - b.start)),
            tallestBetween(line, [a, b], bFrom, b.end) + FLIP_CLEARANCE
          );
          const free = room(b.reach, bFrom, b.end, bPlaces);
          // B rises once A is over its square
          b.hop = hop(
            Math.max(delay + SLIDE_TIME, a.hop.carrying[1] + 2 * FLIP_STEP),
            bHeight,
            { ...free, length: free.length + bSlide },
            bSlide,
            [delay, delay + SLIDE_TIME]
          );
        }
      };
      const mine = b ? [a, b] : [a];
      // Where along the line each of the others can ever be
      const span = (stack) => [
        Math.min(stack.start, stack.end) - stack.reach,
        Math.max(stack.start, stack.end) + stack.reach,
      ];
      const lo = Math.min(...mine.map((stack) => span(stack)[0]));
      const hi = Math.max(...mine.map((stack) => span(stack)[1]));
      const others = line.filter((other) => {
        const [p, q] = span(other);
        return q > lo && p < hi;
      });
      const clear = (delay) => {
        plan(delay * FLIP_STEP);
        // Until the last of the line's hops so far has ended: one that ends
        // later may come over these where they land
        const end = Math.ceil(
          Math.max(...line.map((stack) => (stack.hop ? stack.hop.end : 0))) /
            FLIP_STEP
        );
        const points = mine.map(() => []);
        const point = (k, i) =>
          points[k][i] || (points[k][i] = track(mine[k], i * FLIP_STEP));
        for (let i = delay; i < end; i++) {
          for (let k = 0; k < mine.length; k++) {
            const stack = mine[k];
            for (const other of others) {
              if (other === stack) continue;
              const j = mine.indexOf(other);
              const [o0, o1] =
                j < 0
                  ? [pointAt(other, i), pointAt(other, i + 1)]
                  : [point(j, i), point(j, i + 1)];
              if (meet(stack, point(k, i), point(k, i + 1), other, o0, o1)) {
                return false;
              }
            }
          }
        }
        return true;
      };
      let delay = 0;
      while (!clear(delay) && delay * FLIP_STEP < DELAY_MAX) {
        delay += DELAY_STEPS;
      }
      mine.forEach((stack) => memo.delete(stack));
      mine.forEach((stack) => {
        duration = Math.max(duration, stack.hop.end);
        stack.ids.forEach((id) => hops.set(id, stack.hop));
      });
    });
  });
  // A flip never plays shorter than a turn or longer than FLIP_DURATION_MAX,
  // however few or many pieces there are to cross
  const played = Math.min(Math.max(duration, TURN_DURATION), FLIP_DURATION_MAX);
  return {
    duration: played,
    // How much faster (or, under 1, slower) than planned it plays
    pace: duration / played,
    hops,
  };
}

// A board piece part-way, by `t` in [0, 1] of plan.duration, through a flip
// planned by planFlip: on its stack's hop from `from` to its mirrored place
// `to`, keeping its size, kind and yaw
export function flipAt(from, to, plan, t) {
  const hop = plan.hops.get(from.id);
  if (t >= 1 || !hop) {
    return to;
  }
  const { d, y } = hopAt(hop, Math.max(t, 0) * plan.duration * plan.pace);
  const k = hop.length > 0 ? d / hop.length : 1;
  return {
    ...from,
    x: from.x + (to.x - from.x) * k,
    y: from.y + y,
    z: from.z + (to.z - from.z) * k,
    scale: 1,
  };
}

// A view ({ rotation: [x, y], scale, x, y }, or with a turntable's
// turntable: [azimuth, elevation], as camera.cssTransform takes it) part-way,
// by `t` in [0, 1] of VIEW_DURATION, from `from` to `to`: each number eased
// along easeView, the azimuth the shorter way round. Between a tilt and a
// turntable, which share no numbers, it is `to` at once.
export function viewAt(from, to, t) {
  if (t >= 1 || Boolean(from.turntable) !== Boolean(to.turntable)) {
    return to;
  }
  const e = easeView(t);
  const mix = (a, b) => a + (b - a) * e;
  const view = {
    rotation: [
      mix(from.rotation[0], to.rotation[0]),
      mix(from.rotation[1], to.rotation[1]),
    ],
    scale: mix(from.scale, to.scale),
    x: mix(from.x, to.x),
    y: mix(from.y, to.y),
  };
  if (to.turntable) {
    const [a, elevation] = from.turntable;
    const [b] = to.turntable;
    // From `a` to the `b` within half a turn of it
    const turn = ((((b - a) % 360) + 540) % 360) - 180;
    view.turntable = [a + turn * e, mix(elevation, to.turntable[1])];
  }
  return view;
}
