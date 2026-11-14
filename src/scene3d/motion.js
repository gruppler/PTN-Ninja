// Plain functions: the easing and the paths of animated pieces. No GPU and no
// three.js in here. A placement is pieceTransforms' { id, color, kind, x, y,
// z, yaw }, with a `scale` (default 1) that scales the piece about its base.
// Nothing here changes a piece's scale, a solid thing keeps its size, but
// restackAt: a piece drawn small as it is buried, or full size as it is
// freed, grows or shrinks as the 2D board's does.
import {
  CAP_DIAMETER,
  FLAT_SIZE,
  FLAT_THICKNESS,
  PIECE_HEIGHT,
} from "./dimensions";

// How long a turn of the board takes, and the shortest a flip takes, in
// seconds
export const TURN_DURATION = 0.4;

// A turn lifts the board as it turns: it rises over the first TURN_RISE of
// the turn and settles over the last as long, up to TURN_PEAK × the lift
// that clears what it sweeps, and it turns from the moment it is that high,
// while it still rises, until it comes down below it again
const TURN_RISE = 0.15;
const TURN_PEAK = 1.25;
// A turn taking over from another starts at the pace that one had, and
// comes round to its own over this share of it
const TURN_BLEND = 0.25;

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
// a turn planned by planTurn: { angle, lift, progress }. It rises from the
// plan's `start` to its `lift` over the first TURN_RISE of the turn, and
// settles from it to rest over the last; it turns by angle × ease from the
// plan's `lead` to its `trail` before the end, starting, over the first
// TURN_BLEND, at the plan's `spin` instead of ease's own pace. `progress` is
// how far it has eased, from 0 to 1.
export function bodyAt(plan, t) {
  if (t >= 1) {
    return { angle: plan.angle, lift: 0, progress: 1 };
  }
  const s = Math.max(t, 0);
  const start = plan.start || 0;
  const lift =
    s < TURN_RISE
      ? start + (plan.lift - start) * smooth(s / TURN_RISE)
      : plan.lift * smooth((1 - s) / TURN_RISE);
  const span = 1 - plan.lead - plan.trail;
  const progress = ease(clamp01((s - plan.lead) / span));
  // How far from ease's start it starts: none unless it turns at once
  const blend =
    plan.spin && !plan.lead && s < TURN_BLEND
      ? (plan.spin - plan.angle / span) * s * (1 - s / TURN_BLEND) ** 2
      : 0;
  return { angle: plan.angle * progress + blend, lift, progress };
}

// A turn of the board by `angle` (layout.boardTurn's), which must be lifted
// `lift` squares (layout.turnLift's) to turn clear of what it sweeps:
// { angle, lift, start, lead, trail, duration }, with `lead` and `trail`
// shares of the duration. `need` (layout.turnNeed's) says how high the board
// must be when turned by an angle from where it comes to rest; the turn
// starts as early, and ends as late, as that leaves it high enough at every
// moment. `start` is how high the board is to begin with, 0 at rest: a turn
// taking over from another starts where that one has the board, and stays
// at least that high until it comes down at the end, and `spin` how fast it
// is turning then, in radians a whole turn's time.
export function planTurn(angle, lift, need, start = 0, spin = 0) {
  const needs = need || ((a) => (squared(a) ? 0 : lift));
  const plan = (lead, trail) => ({
    angle,
    lift: Math.max(TURN_PEAK * lift, start),
    start,
    spin,
    lead,
    trail,
    duration: TURN_DURATION,
  });
  const STEPS = 30;
  const SAMPLES = 240;
  const clear = (candidate) => {
    const times = [candidate.lead, 1 - candidate.trail];
    for (let k = 0; k < SAMPLES; k++) {
      times.push(k / SAMPLES);
    }
    return times.every((t) => {
      const body = bodyAt(candidate, t);
      return body.lift >= needs(body.angle - angle);
    });
  };
  // The latest it could need to start: once the board is all the way up
  const latest = TURN_RISE * 0.999;
  const leads = [];
  for (let i = 0; i < STEPS; i++) {
    leads.push((latest * i) / STEPS);
  }
  // Already up, it turns on at once if it can, and waits only at the end
  if (start > 0) {
    const found = leads.find((trail) => clear(plan(0, trail)));
    if (found !== undefined) {
      return plan(0, found);
    }
  }
  const found = leads.find((lead) => clear(plan(lead, lead)));
  // Never: the last lead tried turns the board once it is nearly all the
  // way up, TURN_PEAK × the lift that clears it at every angle (or higher,
  // where a turn it takes over from had it)
  if (found === undefined) {
    throw new Error(`planTurn: no lead clears a turn by ${angle}`);
  }
  return plan(found, found);
}

// A turn taking over at `t` from the turn planned as `plan`, to turn the
// board `angle` on from where that one would have left it (with `lift` and
// `need` as planTurn's): planTurn's plan, from the board as it is at `t`,
// turned, lifted and turning, to the new end. It goes the shorter way round;
// but when it is asked to go on the way the board turns, or half a turn, it
// never turns the board back: it goes on round, and once more if it turns
// so fast that a nearer end would stop it short.
export function planTurnOn(plan, t, angle, lift, need) {
  const body = bodyAt(plan, t);
  const step = 1e-4;
  const spin =
    (bodyAt(plan, Math.min(t + step, 1 - 1e-9)).angle -
      bodyAt(plan, Math.max(t - step, 0)).angle) /
    (Math.min(t + step, 1 - 1e-9) - Math.max(t - step, 0));
  const way = Math.sign(plan.angle);
  let total = plan.angle - body.angle + angle;
  total -= 2 * Math.PI * Math.round(total / (2 * Math.PI));
  const on =
    Math.abs(Math.abs(angle) - Math.PI) < 1e-9 || Math.sign(angle) === way;
  if (on) {
    if (total * way <= 1e-9) {
      total += 2 * Math.PI * way;
    }
    // ease starts at the pace of `angle` a whole turn's time
    const further = total + 2 * Math.PI * way;
    if (Math.abs(further - spin) < Math.abs(total - spin)) {
      total = further;
    }
  }
  return planTurn(total, lift, need, body.lift, spin);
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
  // A piece not where the whole turn takes it (a mini piece, which keeps to
  // the right of its square as it is seen) makes up the difference as the
  // board turns, in the board's frame
  const endCos = Math.cos(plan.angle);
  const endSin = Math.sin(plan.angle);
  const dx = to.x - (from.x * endCos - from.z * endSin);
  const dz = to.z - (from.x * endSin + from.z * endCos);
  const back = angle - plan.angle;
  const offX = (dx * Math.cos(back) - dz * Math.sin(back)) * progress;
  const offZ = (dx * Math.sin(back) + dz * Math.cos(back)) * progress;
  return {
    ...from,
    x: from.x * cos - from.z * sin + offX,
    y: from.y + lift,
    z: from.x * sin + from.z * cos + offZ,
    yaw,
    scale: from.scale === undefined ? 1 : from.scale,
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

// A flip. Every stack off the mirror line leaves its square at the same
// moment and comes to rest on its mirrored square at the same moment, all
// eased alike. On the way it bows out a little, in the board's plane, away
// from the board's centre line across the mirror: the stacks on either side
// of it bow toward their own edge, those on it toward the viewer (or, if the
// line runs across the view, to the right), and the further out a line, the
// more its stacks bow. So the stacks of one line (a row, for a flip left to
// right) keep to one path, and those of different lines keep apart. Along
// one line, every stack is at the middle of the board half-way: stacks
// there pass over one another, each above all it passes, taller ones lower,
// rising and falling as they go, and a stack that passes nothing stays on
// the board. A flip across a diagonal goes straight across, without bowing.

// How far the stacks of the outermost line bow out, in squares, at most:
// less where that would take a piece over the frame
const FLIP_BULGE = 0.35;
// The room a stack leaves over what it passes, in squares
const FLIP_CLEARANCE = 0.02;
// How much longer than a turn a flip lasts for each square of the longest
// way across beyond the first three, and for each square the highest stack
// rises, in seconds
const FLIP_PER_SQUARE = 0.03;
const FLIP_PER_LIFT = 0.08;
// The longest a flip lasts, in seconds
export const FLIP_DURATION_MAX = 1.2;

// Whether planFlip has said that two stacks overlap along their line
let overlapSaid = false;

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

// A flip of the board's stacks: `movers` [{ from, to }] the pieces that move
// (to their mirrored places), `still` the pieces on the mirror line, on a
// board `size` squares across (by default, as far out as the pieces go).
// Gives { duration, paths }: how long it lasts, in seconds, and each moving
// piece's path by id, { bulge: [x, z], lift }, for flipAt.
export function planFlip(movers, still = [], size = 0) {
  const paths = new Map();
  if (!movers.length) {
    return { duration: 0, paths };
  }
  // The mirror's normal, the way the stacks go, and the direction along it
  const first = movers[0];
  const dx = first.to.x - first.from.x;
  const dz = first.to.z - first.from.z;
  const n = [dx / Math.hypot(dx, dz), dz / Math.hypot(dx, dz)];
  const m = [-n[1], n[0]];

  // Stacks, by square: where they are along the normal (`s`) and across it
  // (`w`), how tall they are, and how far they reach along and across it
  const key = ({ x, z }) => `${x.toFixed(4)},${z.toFixed(4)}`;
  const stacks = new Map();
  let half = size / 2;
  const add = (from, moves) => {
    const k = key(from);
    let stack = stacks.get(k);
    if (!stack) {
      stack = {
        ids: [],
        moves,
        s: from.x * n[0] + from.z * n[1],
        w: from.x * m[0] + from.z * m[1],
        top: 0,
        along: 0,
        across: 0,
        lift: 0,
      };
      stacks.set(k, stack);
    }
    stack.ids.push(from.id);
    stack.top = Math.max(stack.top, from.y + PIECE_HEIGHT[from.kind]);
    stack.along = Math.max(stack.along, extent(from, n));
    stack.across = Math.max(stack.across, extent(from, m));
    half = Math.max(half, Math.abs(from.x) + 0.5, Math.abs(from.z) + 0.5);
    return stack;
  };
  movers.forEach(({ from }) => add(from, true));
  still.forEach((p) => add(p, false));

  // How far each line bows: in proportion to how far out it is, the line on
  // the centre line as one half a square out, all scaled alike so that no
  // piece passes over the frame. Only a flip across a row or a column bows.
  const square = Math.abs(n[0]) < 1e-9 || Math.abs(n[1]) < 1e-9;
  const out = (stack) => Math.max(Math.abs(stack.w), 0.5);
  let scale = 0;
  if (square) {
    let outer = 0;
    stacks.forEach((stack) => {
      if (stack.moves) outer = Math.max(outer, out(stack));
    });
    scale = FLIP_BULGE / outer;
    stacks.forEach((stack) => {
      if (stack.moves) {
        const room = half - Math.abs(stack.w) - stack.across - 0.005;
        scale = Math.max(0, Math.min(scale, room / out(stack)));
      }
    });
  }
  // The side of the centre line a stack bows toward: its own, or, on the
  // line, the viewer's (+z), or the right (+x) if the line runs along z
  const toward = m[1] > 1e-9 || (Math.abs(m[1]) < 1e-9 && m[0] > 0) ? 1 : -1;
  const side = (stack) => (stack.w > 1e-9 ? 1 : stack.w < -1e-9 ? -1 : toward);

  // The lines, and on each, the stacks that pass over others: those that
  // stay first, then the taller first, each above all before it wherever
  // the two meet. Two stacks of a line `d` apart along it, reaching `r`
  // between them, meet while they are within `r` of each other, which is
  // while 4e(1 − e), their rise, is over 1 − (r / d)²: there, the higher
  // must be over the lower's top.
  const lines = new Map();
  stacks.forEach((stack) => {
    const line = stack.w.toFixed(3);
    const list = lines.get(line) || [];
    list.push(stack);
    lines.set(line, list);
  });
  let longest = 0;
  let highest = 0;
  lines.forEach((line) => {
    line.sort((a, b) => a.moves - b.moves || b.top - a.top);
    line.forEach((stack, i) => {
      if (!stack.moves) return;
      for (let j = 0; j < i; j++) {
        const below = line[j];
        const d = Math.abs(stack.s - below.s);
        const r = stack.along + below.along;
        // Never for two squares' stacks, a square or more apart along the
        // line, and each reaching less than half a square along it. Should
        // it happen, the pair gets no clearance (no lift could clear them),
        // and it is said once: the flip still goes ahead.
        if (d <= r) {
          if (!overlapSaid) {
            overlapSaid = true;
            console.warn(
              `planFlip: stacks ${d} apart along their line overlap (${r})`
            );
          }
          continue;
        }
        const rise = 1 - (r / d) ** 2;
        stack.lift = Math.max(
          stack.lift,
          below.lift + (below.top + FLIP_CLEARANCE) / rise
        );
      }
      const bulge = side(stack) * scale * out(stack);
      const path = { bulge: [m[0] * bulge, m[1] * bulge], lift: stack.lift };
      stack.ids.forEach((id) => paths.set(id, path));
      longest = Math.max(longest, 2 * Math.abs(stack.s));
      highest = Math.max(highest, stack.lift);
    });
  });
  // Longer for a longer way or a higher rise, but never shorter than a turn
  // or longer than FLIP_DURATION_MAX
  const duration = Math.min(
    TURN_DURATION +
      FLIP_PER_SQUARE * Math.max(0, longest - 3) +
      FLIP_PER_LIFT * highest,
    FLIP_DURATION_MAX
  );
  return { duration, paths };
}

// A board piece part-way, by `t` in [0, 1] of plan.duration, through a flip
// planned by planFlip: on its stack's path from `from` to its mirrored place
// `to`, keeping its size, kind and yaw. It goes `ease` of the way, out by
// its path's bulge and up by its lift times 4e(1 − e), and lands at `to`.
export function flipAt(from, to, plan, t) {
  const path = plan.paths.get(from.id);
  if (t >= 1 || !path) {
    return to;
  }
  const e = ease(Math.max(t, 0));
  const rise = 4 * e * (1 - e);
  return {
    ...from,
    x: from.x + (to.x - from.x) * e + path.bulge[0] * rise,
    y: from.y + path.lift * rise,
    z: from.z + (to.z - from.z) * e + path.bulge[1] * rise,
    scale: from.scale === undefined ? 1 : from.scale,
  };
}

// A view ({ rotation: [x, y], scale, x, y }, or with a turntable's
// turntable: [azimuth, elevation], as camera.cssTransform takes it) part-way,
// by `t` in [0, 1] of VIEW_DURATION, from `from` to `to`: each number eased
// along easeView, the azimuth the shorter way round. Between a tilt and a
// turntable, whose angles share no numbers, the angle is `to`'s at once and
// only the size and place ease.
export function viewAt(from, to, t) {
  if (t >= 1) {
    return to;
  }
  const e = easeView(t);
  const mix = (a, b) => a + (b - a) * e;
  if (Boolean(from.turntable) !== Boolean(to.turntable)) {
    return {
      ...to,
      scale: mix(from.scale, to.scale),
      x: mix(from.x, to.x),
      y: mix(from.y, to.y),
    };
  }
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

// How long a piece takes to find its new place in its own stack, when the
// pieces of a stack are buried or freed and drawn small beside it ("mini"):
// the 2D board's transition ($transition-duration), on ease
export const RESTACK_DURATION = 0.3;

// A piece part-way, by `t` in [0, 1] of RESTACK_DURATION, from `from` to
// `to` in its square: straight there, growing or shrinking on the way. The
// one motion that changes a piece's size, as the 2D board's does.
export function restackAt(from, to, t) {
  if (t >= 1) {
    return to;
  }
  const e = ease(Math.max(t, 0));
  const mix = (a, b) => a + (b - a) * e;
  const fromScale = from.scale === undefined ? 1 : from.scale;
  const toScale = to.scale === undefined ? 1 : to.scale;
  return {
    ...to,
    x: mix(from.x, to.x),
    y: mix(from.y, to.y),
    z: mix(from.z, to.z),
    scale: mix(fromScale, toScale),
  };
}
