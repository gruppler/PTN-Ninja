// Plain functions: the easing and the paths of animated pieces. No GPU and no
// three.js in here. A placement is pieceTransforms' { id, color, kind, square,
// x, y, z, yaw }, with a `scale` (default 1) that scales the piece about its
// base, and, part-way through standing up or lying down, a `stand` from 0
// (lying) to 1 (standing). Nothing here changes a piece's scale, a solid
// thing keeps its size, but the moves within a square (liftAt): a piece drawn
// small as it is buried, or full size as it is freed, grows or shrinks as the
// 2D board's does.
import { DROP_GAP, PIECE_TRANSITION } from "../boot/sound";
import {
  CAP_DIAMETER,
  FLAT_SIZE,
  FLAT_THICKNESS,
  PIECE_HEIGHT,
  SELECTED_LIFT,
  WALL_YAW,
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

// A flattened wall's fall, in seconds, as the sound's
export const FLATTEN_TIME = 0.055;

// How high an arc rises over the straight line between its ends, at the
// least: ARC_FLOOR, and ARC_PER_SQUARE more for each square of its way; and
// how far above a stack it passes over it keeps (but those it leaves or
// lands on, and what touches them, which it only clears)
export const ARC_FLOOR = 0.35;
export const ARC_PER_SQUARE = 0.15;
export const ARC_CLEARANCE = 0.2;
// A capstone is a box half a square wide; a flat or wall is its footprint
// turned by its yaw and as far as it stands (halves)
const HALF = FLAT_SIZE / 2;
// How far two boxes may reach into each other at an instant checked, in
// squares: less than a test allows (0.005)
const TOUCH = 0.004;
// How often an arc's way is checked against what it passes, in seconds of
// the batch: a frame at 200 frames a second, three times as often as a
// display at 60 shows it
const ARC_STEP = 0.005;
// How much higher an arc rises where it passes over another moving piece:
// at its top, that far above the other where they meet at an instant
// checked, more than either closes by between two of those instants (new
// motion; the old arcs passed with none)
const PASSING_GAP = 0.02;

// How many squares apart two squares (coords, or null for the reserve) are,
// counting a diagonal step as one; 1 to or from the reserve
const squareDistance = (a, b) =>
  a && b
    ? Math.max(
        Math.abs(a.charCodeAt(0) - b.charCodeAt(0)),
        Math.abs(Number(a.slice(1)) - Number(b.slice(1)))
      )
    : 1;
// How many squares an arc spans: between its squares, or, from a piece in
// the air to a square, as far as it is from it (1 to the reserve, as any)
const arcSquares = (from, to) =>
  from.air && to.square
    ? Math.max(
        1,
        Math.round(Math.max(Math.abs(to.x - from.x), Math.abs(to.z - from.z)))
      )
    : squareDistance(from.square, to.square);

// How long a piece's arc from `from` to `to` lasts: PIECE_TRANSITION, and
// DROP_GAP more for each square beyond the first, so that it lands as the
// sound of its landing plays (boot/sound.js)
export const arcDuration = (from, to) =>
  PIECE_TRANSITION + DROP_GAP * (Math.max(1, arcSquares(from, to)) - 1);

// How far a flat or a wall stands: 0 lying, 1 standing
const standOf = (piece) =>
  piece.stand !== undefined ? piece.stand : piece.kind === "wall" ? 1 : 0;
const scaleOf = (piece) => (piece.scale === undefined ? 1 : piece.scale);

// How high the top of a flat or wall is above its base, at full size, as it
// stands `stand` of the way up (turned on its edge about its centre, resting
// on its base, as scene.js draws it)
export const standingTop = (stand) => {
  const a = (stand * Math.PI) / 2;
  return FLAT_THICKNESS * Math.cos(a) + FLAT_SIZE * Math.sin(a);
};
// How tall a placement is drawn
const heightOf = (piece) =>
  (piece.kind === "cap" ? PIECE_HEIGHT.cap : standingTop(standOf(piece))) *
  scaleOf(piece);
// Half the width and depth (along x and z) of the box round a piece of this
// kind, turned by `yaw`, standing `stand` of the way up, at `scale`: a
// capstone's disc, or a flat's footprint stood on its edge as scene.js turns
// it, then turned about the vertical
const halves = (kind, yaw, stand, scale) => {
  if (kind === "cap") {
    return [HALF * scale, HALF * scale];
  }
  const a = (stand * Math.PI) / 2;
  const across = (FLAT_SIZE * Math.cos(a) + FLAT_THICKNESS * Math.sin(a)) / 2;
  const c = Math.abs(Math.cos(yaw));
  const s = Math.abs(Math.sin(yaw));
  return [(across * c + HALF * s) * scale, (across * s + HALF * c) * scale];
};
const halvesOf = (piece) =>
  halves(piece.kind, piece.yaw || 0, standOf(piece), scaleOf(piece));

// The developer's "Old motion" (the tuning panel's, SceneTuning.vue): the
// flights, slides and lifts as they were before they took the 2D board's
// curve, to compare the two on the page. Not a user setting, and not saved.
let oldMotion = false;
export const isOldMotion = () => oldMotion;
export function setOldMotion(on) {
  oldMotion = Boolean(on);
}

// How far along its way a flight, slide or lift is, by `t` in [0, 1] of its
// time: the 2D board's own curve (ease, $transition-easing, which its pieces
// move on), so that the 3D pieces set off and come to rest as the 2D ones
// do. That curve leaves at its average pace, at once, and comes to rest
// gently.
export const progress = (t) => ease(clamp01(t));

// Each path is a curve in that progress `s`: a Bézier curve, its points'
// weights below, so that its speed changes smoothly all the way and is none
// where it lands, where the 2D curve comes to rest.
const bezierAt = (w, s) => {
  const n = w.length - 1;
  const r = 1 - s;
  let sum = 0;
  let binomial = 1;
  for (let i = 0; i <= n; i++) {
    if (w[i]) {
      sum += w[i] * binomial * s ** i * r ** (n - i);
    }
    binomial = (binomial * (n - i)) / (i + 1);
  }
  return sum;
};
// A flight's way across (seven steps): its first four points are one, so
// that it leaves from rest, however fast the curve sets off, and rises
// before it goes across, clear of a tall stack or pile beside it (as it
// must, or arch over the ceiling); it is over where it lands before the
// last of its way down.
const ACROSS = [0, 0, 0, 0.15, 0.6, 1, 1, 1];
// Its rise over its line (seven steps): one arch, round at its ends and
// nearly flat over the middle of its way, coming straight down onto where
// it lands, at FLIGHT_LAND of the arch's height an eighth of its way out.
// It leaves at a little speed upward (FLIGHT_LAUNCH): from rest, the pieces
// of a stack spread over several squares (a longer way is a longer flight)
// would rise apart, each above the one under it later than that one, and
// would arch about twice as high to clear it, where this keeps them nearly
// as low as the old arcs. At FLIGHT_LAUNCH 0.4 a flight of one square
// leaves at 4.7 squares a second, where the old one left at 13.
const FLIGHT_LAUNCH = 0.4;
const FLIGHT_LAND = 0.5;
const RISE = [0, FLIGHT_LAUNCH, 1.5, 1, 1, 1, FLIGHT_LAND, 0];
// A lift's or a slide's way along its line (five steps): from rest, a
// little way at first, and at rest at the end
const GLIDE = [0, 0, 0.3, 0.7, 1, 1];
// The arch's height, so that its top is 1
const RISE_PEAK = (() => {
  let most = 0;
  for (let i = 0; i <= 2000; i++) {
    most = Math.max(most, bezierAt(RISE, i / 2000));
  }
  return most;
})();
// How far along its line a lift or slide is, by its progress
const glide = (s) => bezierAt(GLIDE, s);

// How far a flight has gone from the height it leaves to the height it
// lands at (before its arch): one going up gets up early, so that it is up
// before it reaches what it lands on; one coming down stays up till late,
// so that it has left what it leaves before it goes lower, as a slide does
const CLIMB = [0, 0, 1, 1, 1, 1];
const DESCENT = [0, 0, 0, 0, 1, 1];

// The flight's profile, by `t` in [0, 1] of its time, for a flight going up
// (`climbs`) or not: [across, up, bump], how far across it has gone, how
// far from the height it leaves to the height it lands at, and how far up
// its arch (times the arch's height `h`). Old motion's: across on
// smoothstep, up its line and its bump (1 − |2t − 1|⁴, full height for most
// of the way) by time itself, which leaves and lands at full speed.
const arcProfile = (t, climbs = false) => {
  if (oldMotion) {
    return [smooth(t), t, 1 - Math.abs(2 * t - 1) ** 4];
  }
  const s = progress(t);
  return [
    bezierAt(ACROSS, s),
    bezierAt(climbs ? CLIMB : DESCENT, s),
    bezierAt(RISE, s) / RISE_PEAK,
  ];
};

// A motion taking over from one under way goes on at the speed the piece
// had (`carry`, that velocity times the new motion's duration: how far it
// would go in that time), turning from it onto its own path over the first
// CARRY_SPAN of its time. Its share by `t`: t (1 − t / span)², from its
// speed at t = 0 to nothing, and none from CARRY_SPAN on.
const CARRY_SPAN = 0.5;
const carryAt = (carry, t) => {
  if (!carry || t >= CARRY_SPAN || t <= 0) {
    return null;
  }
  const k = t * (1 - t / CARRY_SPAN) ** 2;
  return [carry[0] * k, carry[1] * k, carry[2] * k];
};

// A piece `e` of the way from `from` to `to`, at `place` ({ x, y, z }): `to`
// in all else, turned, standing and sized part-way, and of `from`'s kind for
// the first half of the way
const between = (from, to, e, place, air = false) => {
  const mix = (a, b) => a + (b - a) * e;
  const tips =
    from.kind !== "cap" && to.kind !== "cap" && standOf(from) !== standOf(to);
  return {
    ...to,
    x: place.x,
    y: place.y,
    z: place.z,
    kind: e < 0.5 ? from.kind : to.kind,
    yaw: mix(from.yaw || 0, to.yaw || 0),
    scale: mix(scaleOf(from), scaleOf(to)),
    stand: tips ? mix(standOf(from), standOf(to)) : undefined,
    air: air || undefined,
  };
};

// Where a flight from `from` to `to` with an arch `h` high is by `t` in
// [0, 1] of its time (arcProfile's), going on at first as `carry` says:
// { s, x, y, z }, with `s` how far across it has gone
const arcPlace = (from, to, h, t, carry) => {
  const [s, up, bump] = arcProfile(t, to.y > from.y);
  const off = carryAt(carry, t);
  return {
    s,
    x: from.x + (to.x - from.x) * s + (off ? off[0] : 0),
    y: from.y + (to.y - from.y) * up + h * bump + (off ? off[1] : 0),
    z: from.z + (to.z - from.z) * s + (off ? off[2] : 0),
  };
};

// A piece's flight from `from` to `to`, by `t` in [0, 1] of its duration
// (arcDuration's): on arcProfile's way across, up the straight line between
// their heights, plus h times its arch, going on at first at the speed it
// had (`carry`, see carryAt). It turns from `from`'s yaw and kind to `to`'s
// on the way, and is marked `air` till it lands. At t ≥ 1 it is `to`.
export function arcAt(from, to, h, t, carry = null) {
  if (t >= 1) {
    return to;
  }
  const place = arcPlace(from, to, h, Math.max(t, 0), carry);
  return between(from, to, place.s, place, true);
}

// How far a straight move is by `t` in [0, 1] of its time: along glide, on
// the 2D board's curve, leaving from rest (old motion: ease itself)
const liftShare = (t) =>
  oldMotion ? ease(Math.max(t, 0)) : glide(progress(t));

// A straight move, by `t` in [0, 1] of its duration, from `from` to `to` in
// the same square or reserve slot, by liftShare: a piece lifted or set down,
// or a stack's pieces finding their new places as one below is buried or
// freed, growing or shrinking on the way, as the 2D board's do. At t ≥ 1 it
// is `to`.
export function liftAt(from, to, t) {
  if (t >= 1) {
    return to;
  }
  const e = liftShare(t);
  const mix = (a, b) => a + (b - a) * e;
  return between(from, to, e, {
    x: mix(from.x, to.x),
    y: mix(from.y, to.y),
    z: mix(from.z, to.z),
  });
}

// A slide of the stack in hand to the next square, as PlayTak's hand moves:
// straight, never an arc, by `t` in [0, 1] of its duration, its phases
// shares of slideTime's (the 2D board's curve). It goes across and up (or
// down) to `to`, each eased over SLIDE_SHARE of the time: the
// height first and then the way across, where it rises (so that it is up
// before it reaches a taller stack), and the way across first, where it comes
// down (so that it has left a taller stack before it goes lower). With
// `drop`, the piece the hand sets down on the square it slides to: it goes
// with the hand, `drop` above `to`, and settles onto `to` over the last
// SLIDE_SETTLE of the time. At t ≥ 1 it is `to`.
// With a rise `h` (motionsFor's, where that shape would pass through
// something: a stack it crosses on its way from where a slide called off
// mid-way left it, a pile of mini pieces beside its path), it rises `h` over
// the first slideLift() of the time, crosses in the middle, its height
// following the way across, and comes down `h` over the last as long (and
// the dropped piece onto its place over the last SLIDE_RISE).
const SLIDE_SHARE = 0.75;
const SLIDE_SETTLE = 0.4;
const SLIDE_RISE = 0.25;
// Risen, it rises over the first SLIDE_LIFT of its phases, and crosses from
// SLIDE_CROSS on to as long before the end: overlapping, so that it never
// stops at a corner, its speed up dying away only as its speed across grows
// (old motion: one after another, SLIDE_RISE each way)
const SLIDE_LIFT = 0.35;
const SLIDE_CROSS = 0.15;
const slideLift = () => (oldMotion ? SLIDE_RISE : SLIDE_LIFT);
// How far through a slide's phases it is by `t` in [0, 1] of its time: on
// the 2D board's curve, as a flight (old motion: by time itself)
const slideTime = (t) => (oldMotion ? Math.max(t, 0) : progress(t));
// A slide's place by `u` in [0, 1] of its phases (slideTime's), but
// h·slideBump(u) higher
const slideBase = (from, to, u, drop, risen) => {
  const high = to.y + drop;
  let up, across, settle;
  if (risen) {
    const cross = oldMotion ? SLIDE_RISE : SLIDE_CROSS;
    across = smooth((u - cross) / (1 - 2 * cross));
    up = across;
    settle = smooth((u - (1 - SLIDE_RISE)) / SLIDE_RISE);
  } else {
    const first = smooth(u / SLIDE_SHARE);
    const then = smooth((u - (1 - SLIDE_SHARE)) / SLIDE_SHARE);
    [up, across] = high >= from.y ? [first, then] : [then, first];
    settle = smooth((u - (1 - SLIDE_SETTLE)) / SLIDE_SETTLE);
  }
  return {
    across,
    x: from.x + (to.x - from.x) * across,
    y: from.y + (high - from.y) * up - drop * settle,
    z: from.z + (to.z - from.z) * across,
  };
};
const slideBump = (u) => {
  const lift = slideLift();
  return Math.min(smooth(u / lift), 1 - smooth((u - (1 - lift)) / lift));
};
// Where a slide is by `t` in [0, 1] of its time, in its risen shape or
// not, `h` up its rise, going on at first as `carry` says (carryAt):
// { across, x, y, z }
const slidePlace = (from, to, t, drop, risen, h, carry) => {
  const u = slideTime(t);
  const place = slideBase(from, to, u, drop, risen);
  const off = carryAt(carry, t);
  if (risen) {
    place.y += h * slideBump(u);
  }
  if (off) {
    place.x += off[0];
    place.y += off[1];
    place.z += off[2];
  }
  return place;
};
export function slideAt(from, to, t, drop = 0, h = 0, carry = null) {
  if (t >= 1) {
    return to;
  }
  const place = slidePlace(from, to, Math.max(t, 0), drop, h > 0, h, carry);
  return between(from, to, place.across, place);
}

// Standing up or lying down in place (a stone cycled between flat and wall;
// a flattened wall), by `t` in [0, 1] of its duration: a straight move as
// liftAt's, the piece turning on its edge as it goes
export function tipAt(from, to, t) {
  return liftAt(from, to, t);
}

// A piece buried into its square's pile of mini pieces, or freed from it
// (`to` or `from` mini), by `t` in [0, 1]: a path round the stack and the
// pile rather than through them. Buried, it shrinks where it lies under the
// stack, slides out beside the pile, rises beside it to the pile's top and
// slides on; freed, the other way round. On ease, each leg a quarter.
const tuckAt = (from, to, t) => {
  if (t >= 1) {
    return to;
  }
  const buried = Boolean(to.mini);
  const [low, pile] = buried ? [from, to] : [to, from];
  const small = scaleOf(pile);
  // Beside the pile, clear of it, at the stack's foot
  const half = HALF * small;
  const clear =
    pile.z - low.z > 0 ? pile.z - 2 * half - 0.005 : pile.z + 2 * half + 0.005;
  const legs = [
    { x: low.x, y: low.y, z: low.z, scale: scaleOf(low) },
    { x: low.x, y: low.y, z: low.z, scale: small },
    { x: pile.x, y: low.y, z: clear, scale: small },
    { x: pile.x, y: pile.y, z: clear, scale: small },
    { x: pile.x, y: pile.y, z: pile.z, scale: small },
  ];
  if (!buried) {
    legs.reverse();
  }
  const e = ease(Math.max(t, 0)) * 4;
  const i = Math.min(Math.floor(e), 3);
  const f = e - i;
  const [a, b] = [legs[i], legs[i + 1]];
  const mix = (p, q) => p + (q - p) * f;
  return {
    ...to,
    x: mix(a.x, b.x),
    y: mix(a.y, b.y),
    z: mix(a.z, b.z),
    scale: mix(a.scale, b.scale),
  };
};

// Where a motion (motionsFor's, with its `from` and `to`) has its piece
// `elapsed` seconds after it starts: `from` while it waits, then on its
// path, then `to`. A capstone landing on a wall (`perch`) arcs onto the
// standing wall's top and rides it down as it falls; a wall flattened while
// in the air (`stood`) lands standing, and falls at `fallAt`.
export function placementAt(motion, elapsed) {
  const { from, to, kind, delay = 0, duration } = motion;
  const t = (elapsed - delay) / duration;
  if (t <= 0) {
    return from;
  }
  if (kind === "arc" && motion.perch) {
    if (t < 1) {
      return arcAt(
        from,
        { ...to, y: to.y + motion.perch },
        motion.h,
        t,
        motion.carry
      );
    }
    const fall = (elapsed - delay - duration) / FLATTEN_TIME;
    if (fall >= 1) {
      return to;
    }
    // On the falling wall's top: its base, a flat's thickness below
    const base = to.y - PIECE_HEIGHT.flat;
    return {
      ...to,
      y: base + standingTop(1 - liftShare(fall)),
      air: true,
    };
  }
  if (kind === "arc" && motion.stood) {
    if (t < 1) {
      return arcAt(from, motion.stood, motion.h, t, motion.carry);
    }
    const fall = (elapsed - motion.fallAt) / FLATTEN_TIME;
    return fall <= 0 ? motion.stood : tipAt(motion.stood, to, fall);
  }
  if (t >= 1) {
    return to;
  }
  if (kind === "arc") {
    return arcAt(from, to, motion.h, t, motion.carry);
  }
  if (kind === "slide" || kind === "drop") {
    return slideAt(from, to, t, motion.drop, motion.h, motion.carry);
  }
  return motion.tuck ? tuckAt(from, to, t) : liftAt(from, to, t);
}

// When a motion ends, in seconds from its start
export const motionEnd = (motion) =>
  motion.perch
    ? motion.delay + motion.duration + FLATTEN_TIME
    : motion.stood
    ? motion.fallAt + FLATTEN_TIME
    : (motion.delay || 0) + motion.duration;

// Whether two placements are drawn alike
const samePose = (a, b) =>
  a.x === b.x &&
  a.y === b.y &&
  a.z === b.z &&
  (a.yaw || 0) === (b.yaw || 0) &&
  a.kind === b.kind &&
  scaleOf(a) === scaleOf(b) &&
  standOf(a) === standOf(b);

// The box a placement fills: [x0, x1, y0, y1, z0, z1]
const boxOf = (p) => {
  const [hx, hz] = halvesOf(p);
  return [p.x - hx, p.x + hx, p.y, p.y + heightOf(p), p.z - hz, p.z + hz];
};

// A moving thing's boxes, sampled every ARC_STEP of the batch, made once
// and kept, with the box they all lie in: { boxes, sweep }
// The box of a plain arc (no perch, nothing stood) `elapsed` seconds in,
// worked out without making its placement; null for any other motion
const arcBoxAt = (motion, elapsed) => {
  const { from, to, h, duration } = motion;
  if (motion.kind !== "arc" || motion.perch || motion.stood) {
    return null;
  }
  const u = Math.min(
    Math.max((elapsed - (motion.delay || 0)) / duration, 0),
    1
  );
  if (u <= 0 || u >= 1) {
    return boxOf(u <= 0 ? from : to);
  }
  const { s, x, y, z } = arcPlace(from, to, h, u, motion.carry);
  const tips =
    from.kind !== "cap" && to.kind !== "cap" && standOf(from) !== standOf(to);
  const kind = s < 0.5 ? from.kind : to.kind;
  const stand = tips
    ? standOf(from) + (standOf(to) - standOf(from)) * s
    : standOf(to);
  const scale = scaleOf(from) + (scaleOf(to) - scaleOf(from)) * s;
  const [hx, hz] = halves(
    kind,
    (from.yaw || 0) + ((to.yaw || 0) - (from.yaw || 0)) * s,
    stand,
    scale
  );
  const tall =
    (kind === "cap"
      ? PIECE_HEIGHT.cap
      : standingTop(tips ? stand : standOf(to))) * scale;
  return [x - hx, x + hx, y, y + tall, z - hz, z + hz];
};

const sweepOf = (mover, steps) => {
  const boxes = [];
  const sweep = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
  for (let k = 0; k <= steps; k++) {
    const elapsed = mover.offset + k * ARC_STEP;
    const box = arcBoxAt(mover, elapsed) || boxOf(placementAt(mover, elapsed));
    boxes.push(box);
    for (let i = 0; i < 6; i += 2) {
      sweep[i] = Math.min(sweep[i], box[i]);
      sweep[i + 1] = Math.max(sweep[i + 1], box[i + 1]);
    }
  }
  return { boxes, sweep };
};
const overlaps = (a, b) =>
  a[0] < b[1] && a[1] > b[0] && a[4] < b[5] && a[5] > b[4];

// The lowest `h` that takes an arc `motion` (from, to, duration) clear of
// `columns` (still things, { box, end }: `end` if it touches where the arc
// starts or lands, so that it is only cleared, not by ARC_CLEARANCE) and of
// `movers` (sweepOf's, sampled on this batch's clock): over each, wherever
// their boxes would meet, the arc's base must be at their top
const clearance = (motion, columns, movers, carry = motion.carry) => {
  const { from, duration } = motion;
  const to = motion.perch
    ? { ...motion.to, y: motion.to.y + motion.perch }
    : motion.stood || motion.to;
  const tips =
    from.kind !== "cap" && to.kind !== "cap" && standOf(from) !== standOf(to);
  // The box round its whole way, and what lies near it
  // (and as far as it is carried on: carryAt's most is 2/27 of `carry`)
  const reach =
    HALF * Math.SQRT2 * Math.max(scaleOf(from), scaleOf(to)) +
    (carry ? Math.hypot(carry[0], carry[2]) * CARRY_SPAN * (4 / 27) : 0);
  const way = [
    Math.min(from.x, to.x) - reach,
    Math.max(from.x, to.x) + reach,
    0,
    0,
    Math.min(from.z, to.z) - reach,
    Math.max(from.z, to.z) + reach,
  ];
  const near = columns.filter(({ box }) => overlaps(box, way));
  const close = movers.filter(({ sweep }) => overlaps(sweep, way));
  let h = 0;
  for (let k = 1; k * ARC_STEP < duration; k++) {
    const u = (k * ARC_STEP) / duration;
    // Its place there, but for its arch: the line it rises over
    const { s, x, y: line, z } = arcPlace(from, to, 0, u, carry);
    const rise = arcProfile(u)[2];
    // Its footprint as it is turned and stood there (between's)
    const [hx, hz] = halves(
      s < 0.5 ? from.kind : to.kind,
      (from.yaw || 0) + ((to.yaw || 0) - (from.yaw || 0)) * s,
      tips ? standOf(from) + (standOf(to) - standOf(from)) * s : standOf(to),
      scaleOf(from) + (scaleOf(to) - scaleOf(from)) * s
    );
    for (let i = 0; i < near.length + close.length; i++) {
      const still = i < near.length;
      const box = still ? near[i].box : close[i - near.length].boxes[k];
      if (
        x - hx < box[1] - TOUCH &&
        x + hx > box[0] + TOUCH &&
        z - hz < box[5] - TOUCH &&
        z + hz > box[4] + TOUCH
      ) {
        const top = box[3] + (still && !near[i].end ? ARC_CLEARANCE : 0) - line;
        // Over a moving piece, PASSING_GAP higher, by as much of its arch as
        // it has risen (none where two leave one stack together, touching)
        const gap = still || oldMotion ? 0 : PASSING_GAP;
        const need = top / rise + gap;
        if (need > 1e-9) {
          h = Math.max(h, need);
        }
      }
    }
  }
  return h;
};

// How high the slides `sliding` (motionsFor's, one stack in hand) must rise
// (slideAt's `h`) to pass over `columns` (still boxes) and `movers`
// (sweepOf's): 0 if slideAt's own shape passes over everything, else as
// high as the risen shape needs, at the least
const slideRise = (sliding, columns, movers) => {
  // Where each slide's box meets something's, and how far its base is below
  // that thing's top there (and how much of a rise it has there)
  const meets = (risen, found) =>
    sliding.forEach(({ from, to, drop = 0, duration, carry }) => {
      for (let k = 0; k * ARC_STEP < duration; k++) {
        const u = (k * ARC_STEP) / duration;
        const place = slidePlace(from, to, u, drop, risen, 0, carry);
        const [hx, hz] = halvesOf(to);
        for (let i = 0; i < columns.length + movers.length; i++) {
          const box =
            i < columns.length
              ? columns[i]
              : movers[i - columns.length].boxes[k];
          if (
            box &&
            place.x - hx < box[1] - TOUCH &&
            place.x + hx > box[0] + TOUCH &&
            place.z - hz < box[5] - TOUCH &&
            place.z + hz > box[4] + TOUCH &&
            box[3] - place.y > TOUCH &&
            box[2] < place.y + heightOf(to)
          ) {
            found(box[3] - place.y, risen ? slideBump(slideTime(u)) : 0);
          }
        }
      }
    });
  let through = false;
  meets(false, () => (through = true));
  if (!through) {
    return 0;
  }
  let need = 1e-6;
  meets(true, (under, bump) => {
    if (bump > 1e-3) {
      need = Math.max(need, under / bump);
    }
  });
  return need;
};

// The motions that take the pieces as drawn (`shown`, placements) to their
// `targets` (pieceTransforms'), each from its drawn placement, so that a move
// arriving mid-flight goes on from where the piece is: [{ id, kind, delay,
// duration, h?, perch?, stood?, fallAt?, tuck? }], none for a piece drawn
// where it belongs, nor for one that comes or goes, nor for one in `keep`
// (by id, a motion still under way, with its `from`, `to` and `elapsed`
// seconds, which goes on as it is). Empty when !animate.
//   arc  — a piece changing square, between the reserve and the board, or
//          in the air: arcDuration's, rising `h` over its line, at least
//          ARC_FLOOR + ARC_PER_SQUARE a square, and as much higher as it
//          takes to pass over everything in its way, still or moving, never
//          through it. Pieces carried from one square to another share one
//          `h`; the lower ones go first, and those above them clear them.
//          No arc rises so far that its top passes `ceiling` (the highest a
//          piece keeps its shadows; by default no limit), unless it starts
//          or lands within its floor of it or above it, where that shadow is
//          lost already; and none rises less than its floor. One that would
//          need to rise higher, to clear what is in its way, is held there
//          and marked `capped`. With `jump` (a change of more than one ply), the arcs
//          clear only what stands still, not each other nor what else moves.
//          With `together` (a move made by taps called back, its pieces
//          returning to its own square), every arc lasts PIECE_TRANSITION,
//          however far it goes, so that all land as one sound.
//          An arc, slide or drop whose piece had a `velocity` (its drawn
//          placement's, from a motion this one takes over from) goes on
//          at that speed at first (`carry`, carryAt), where that takes it
//          no higher; else only across, or not at all.
//   slide — a piece of the stack in hand (`lifted`, layout.pieceTransforms)
//          that stays in hand and moves on to the next square: slideAt's,
//          straight, over PIECE_TRANSITION. If that shape would pass through
//          anything, still or moving (going on from where a slide called
//          off mid-way left it; a mini pile beside its way), the whole hand
//          rises `h` first, crosses as high, and comes down (slideRise).
//   drop — the piece the hand sets down on the square it moves on to, while
//          others stay in hand: slideAt's, with the hand and down onto its
//          place (`drop`, how far over it the hand goes), landing at
//          PIECE_TRANSITION, as its sound. The hand's last piece set down on
//          another square arcs; on the square the hand is over, it lifts.
//   lift — in the same square or reserve slot, its place changed:
//          PIECE_TRANSITION; in the reserve only its height eases, and a
//          piece whose slot is elsewhere (another game or size) has none. A
//          piece buried into its square's mini pile, or freed from it, goes
//          round the stack and the pile (`tuck`), in one half of the time,
//          and the stack above it moves in the other: down after it has
//          gone, up before it comes.
//   tip  — in the same place, a wall become a flat or a flat a wall:
//          PIECE_TRANSITION. A wall flattened by a capstone landing on its
//          square falls as the capstone lands, after its delay and duration,
//          over FLATTEN_TIME; the capstone lands on the standing wall's top
//          (`perch`, how far above its own place) and rides it down. A wall
//          that is in the air as it is flattened lands standing (`stood`) by
//          then, and falls at `fallAt`.
export function motionsFor(
  shown,
  targets,
  { animate, keep, ceiling = Infinity, jump = false, together = false } = {}
) {
  if (!animate) {
    return [];
  }
  const kept = keep || new Map();
  const drawn = new Map(shown.map((piece) => [piece.id, piece]));
  // The squares the stack in hand moves on to: where a piece held before and
  // after goes
  const hand = new Set();
  targets.forEach((to) => {
    const from = drawn.get(to.id);
    if (from && !from.air && from.lifted && to.lifted && to.square) {
      hand.add(to.square);
    }
  });
  const list = [];
  targets.forEach((to) => {
    const from = drawn.get(to.id);
    if (!from || kept.has(to.id) || samePose(from, to)) {
      return;
    }
    const was = from.square || null;
    const square = to.square || null;
    const motion = { id: to.id, from, to, delay: 0 };
    const held = !from.air && from.lifted && was && square && was !== square;
    if (held && to.lifted) {
      list.push({ ...motion, kind: "slide", duration: PIECE_TRANSITION });
    } else if (held && hand.has(square)) {
      list.push({
        ...motion,
        kind: "drop",
        duration: PIECE_TRANSITION,
        drop: SELECTED_LIFT,
      });
    } else if (from.air || was !== square) {
      list.push({
        ...motion,
        kind: "arc",
        duration: together ? PIECE_TRANSITION : arcDuration(from, to),
      });
    } else if (!square && (from.x !== to.x || from.z !== to.z)) {
      return;
    } else {
      const tip = from.kind !== to.kind || standOf(from) !== standOf(to);
      list.push({
        ...motion,
        kind: tip ? "tip" : "lift",
        duration: PIECE_TRANSITION,
      });
    }
  });

  // A piece buried into a mini pile goes in the first half, and its stack
  // comes down in the second; a freed one comes out in the second half, once
  // its stack has gone up
  const half = PIECE_TRANSITION / 2;
  const squares = new Map();
  list.forEach((motion) => {
    if (motion.kind === "lift" && motion.to.square) {
      const key = motion.to.square;
      squares.set(key, [...(squares.get(key) || []), motion]);
    }
  });
  squares.forEach((lifts) => {
    const tucked = lifts.filter(
      ({ from, to }) => Boolean(from.mini) !== Boolean(to.mini)
    );
    if (!tucked.length) {
      return;
    }
    const buried = Boolean(tucked[0].to.mini);
    lifts.forEach((motion) => {
      motion.duration = half;
      const tuck = tucked.includes(motion);
      if (tuck) {
        motion.tuck = true;
      }
      // Buried: it goes first, then the stack; freed: the stack first
      const second = tuck ? !buried : buried && !motion.from.mini;
      motion.delay = second ? half : 0;
    });
  });

  // A wall flattened falls as the capstone lands on it
  list.forEach((motion) => {
    const { from, to } = motion;
    if (from.kind !== "wall" || to.kind !== "flat") {
      return;
    }
    const cap = list.find(
      (other) =>
        other.kind === "arc" &&
        other.to.kind === "cap" &&
        other.to.square === to.square
    );
    if (!cap) {
      return;
    }
    cap.perch = PIECE_HEIGHT.wall - PIECE_HEIGHT.flat;
    const lands = cap.delay + cap.duration;
    if (motion.kind === "tip") {
      motion.delay = lands;
      motion.duration = FLATTEN_TIME;
    } else if (motion.kind === "arc") {
      motion.stood = {
        ...to,
        kind: "wall",
        yaw: WALL_YAW[to.color],
      };
      motion.duration = Math.min(motion.duration, lands);
      motion.fallAt = lands;
    }
  });

  // A piece in flight or in hand as this motion takes over goes on at the
  // speed it had (its placement's `velocity`, in squares a second), turning
  // onto its new way (carryAt)
  if (!oldMotion) {
    list.forEach((motion) => {
      const v = motion.from.velocity;
      if (
        v &&
        (motion.kind === "arc" ||
          motion.kind === "slide" ||
          motion.kind === "drop") &&
        Math.hypot(...v) > 1e-6
      ) {
        motion.carry = v.map((c) => c * motion.duration);
      }
    });
  }

  // What stays where it is, as columns of boxes by place
  const moving = new Set(list.map(({ id }) => id));
  const places = new Map();
  targets.forEach((p) => {
    if (moving.has(p.id) || kept.has(p.id)) {
      return;
    }
    const box = boxOf(p);
    const key = `${p.x.toFixed(4)},${p.z.toFixed(4)}`;
    const column = places.get(key);
    if (!column) {
      places.set(key, box);
    } else {
      column[2] = Math.min(column[2], box[2]);
      column[3] = Math.max(column[3], box[3]);
    }
  });
  const stillBoxes = [...places.values()];

  // What moves whatever the arcs do, as obstacles on this batch's clock,
  // sampled as long as the longest arc lasts
  const steps = Math.ceil(
    Math.max(0, ...list.map(({ duration }) => duration)) / ARC_STEP
  );
  // In a jump of more than one ply, as on the 2D board, the pieces in
  // motion pass each other freely: only what stands still is cleared
  const movers = [];
  const move = (motion, offset) => {
    if (!jump) {
      movers.push(sweepOf({ ...motion, offset }, steps));
    }
  };
  kept.forEach((motion) => move(motion, motion.elapsed));
  const sliding = list.filter(
    ({ kind }) => kind === "slide" || kind === "drop"
  );
  list.forEach((motion) => {
    if (motion.kind !== "arc" && !sliding.includes(motion)) {
      move(motion, 0);
    }
  });
  // The stack in hand, moving on as one: as high as it must rise to pass
  // over what it crosses, still or moving, if its own shape would pass
  // through any of it
  let rise = slideRise(sliding, stillBoxes, movers);
  // Carried on as it was going, only if that takes it no higher, as it
  // must not take it through anything
  if (sliding.some((motion) => motion.carry)) {
    const carried = sliding.map((motion) => motion.carry);
    sliding.forEach((motion) => delete motion.carry);
    const plain = slideRise(sliding, stillBoxes, movers);
    if (rise > plain + 1e-9) {
      rise = plain;
    } else {
      sliding.forEach((motion, i) => {
        if (carried[i]) {
          motion.carry = carried[i];
        }
      });
    }
  }
  sliding.forEach((motion) => {
    if (rise > 0) {
      motion.h = rise;
    }
    move(motion, 0);
  });

  // The arcs, by the squares they go from and to: lower ones first, and on
  // one square, what lands lower first
  const groups = new Map();
  list.forEach((motion) => {
    if (motion.kind !== "arc") {
      return;
    }
    const { from, to } = motion;
    const where = (p) => p.square || `${p.x.toFixed(4)},${p.z.toFixed(4)}`;
    const key = `${from.air ? "air " + motion.id : where(from)}>${where(to)}`;
    const group = groups.get(key) || { motions: [], to: where(to) };
    group.motions.push(motion);
    groups.set(key, group);
  });
  const order = [...groups.values()];
  order.forEach((group) => {
    group.low = Math.min(...group.motions.map(({ from }) => from.y));
    group.land = Math.min(...group.motions.map(({ to }) => to.y));
  });
  // Lowest start first; then, in the places one square's groups hold, the
  // lowest landing first
  order.sort((a, b) => a.low - b.low);
  const bySquare = new Map();
  order.forEach((group, i) => {
    bySquare.set(group.to, [...(bySquare.get(group.to) || []), i]);
  });
  bySquare.forEach((slots) => {
    const held = slots.map((i) => order[i]).sort((a, b) => a.land - b.land);
    slots.forEach((i, n) => (order[i] = held[n]));
  });
  const pad = HALF + 0.01;
  const touches = (box, p) =>
    p.x - pad < box[1] &&
    p.x + pad > box[0] &&
    p.z - pad < box[5] &&
    p.z + pad > box[4];
  order.forEach((group) => {
    // The group's floor: the highest of its arcs' own
    const floor = Math.max(
      ...group.motions.map(
        ({ from, to }) => ARC_FLOOR + ARC_PER_SQUARE * arcSquares(from, to)
      )
    );
    let need = 0;
    let most = Infinity;
    group.motions.forEach((motion) => {
      const { from, to } = motion;
      // Where it lands: on a standing wall's top, or standing itself
      const target = motion.perch
        ? { ...to, y: to.y + motion.perch }
        : motion.stood || to;
      const end = target.y;
      const columns = stillBoxes.map((box) => ({
        box,
        end: touches(box, from) || touches(box, to),
      }));
      // Carried on as it was going only where that needs it no higher (its
      // floor aside): first as it was going, then only across, else not
      let cleared = clearance(motion, columns, movers);
      if (motion.carry) {
        const plain = Math.max(floor, clearance(motion, columns, movers, null));
        if (cleared > plain + 1e-9) {
          const across = [motion.carry[0], 0, motion.carry[2]];
          const flat = clearance(motion, columns, movers, across);
          if (flat > plain + 1e-9) {
            delete motion.carry;
            cleared = plain;
          } else {
            motion.carry = across;
            cleared = flat;
          }
        }
      }
      need = Math.max(need, cleared);
      // Its top under the ceiling all the way; but one that starts or lands
      // too close under the ceiling to rise its floor, or above it, has left
      // the key lamp's shadow camera at that end already: the ceiling does
      // not hold it, and it rises as high as clearance needs
      const tall = Math.max(heightOf(from), heightOf(target));
      if (Math.max(from.y, end) + tall + floor < ceiling) {
        for (let k = 1; k * ARC_STEP < motion.duration; k++) {
          const u = (k * ARC_STEP) / motion.duration;
          const line = arcPlace(from, target, 0, u, motion.carry).y;
          most = Math.min(most, (ceiling - tall - line) / arcProfile(u)[2]);
        }
      }
    });
    // Never under the floor; as high as clearance needs, up to the ceiling
    const h = Math.max(floor, Math.min(need, most));
    group.motions.forEach((motion) => {
      motion.h = h;
      if (need > Math.max(most, floor)) {
        motion.capped = true;
      }
      move(motion, 0);
    });
  });

  return list.map(({ from, to, ...motion }) => motion);
}
