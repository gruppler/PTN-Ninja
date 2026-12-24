// Plain functions: the easing and the paths of animated pieces. No GPU and no
// three.js in here. A placement is pieceTransforms' { id, color, kind, square,
// x, y, z, yaw }, with a `scale` (default 1) that scales the piece about its
// base, and, part-way through standing up or lying down, a `stand` from 0
// (lying) to 1 (standing). Nothing here changes a piece's scale, a solid
// thing keeps its size, but the moves within a square (liftAt): a piece drawn
// small as it is buried, or full size as it is freed, grows or shrinks as the
// 2D board's does.
import { DROP_GAP, PIECE_TRANSITION } from "../boot/sound";
import { FLATTEN_TIME, flattenTime } from "../sound/clack";
import {
  FLAT_RADIUS,
  FLAT_SIZE,
  FLAT_THICKNESS,
  PIECE_HEIGHT,
  SELECTED_LIFT,
  WALL_YAW,
} from "./dimensions";
import { FOOTPRINTS, MINI_OFFSET } from "./layout";
import { stackKey, unjittered } from "./stacking";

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
// The same, with no jolt either (its pace changes smoothly too)
const smoother = (x) =>
  x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (x * (6 * x - 15) + 10);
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
export const FLIP_CLEARANCE = 0.02;
// The least rise (4e(1 − e)) planFlip lifts a stack for: two stacks that
// would meet only lower, so near the start or the end of the flip, are
// lifted as if they met at this rise, and it is said once (never so, as
// stacks are laid out, whose meetings are at rises over 0.5). So no stack
// rises more than (the top of each stack it passes + FLIP_CLEARANCE) /
// FLIP_RISE_FLOOR over the one below, and none more than the board's
// stacks' (top + FLIP_CLEARANCE)s together over FLIP_RISE_FLOOR in all
// (flipLiftCap): each passes a stack at most once, in a chain lower first.
export const FLIP_RISE_FLOOR = 0.25;
// How much longer than a turn a flip lasts for each square of the longest
// way across beyond the first three, and for each square the highest stack
// rises, in seconds
const FLIP_PER_SQUARE = 0.03;
const FLIP_PER_LIFT = 0.08;
// The longest a flip lasts, in seconds
export const FLIP_DURATION_MAX = 1.2;

// Whether planFlip has said that two stacks overlap along their line, or
// meet below FLIP_RISE_FLOOR
let overlapSaid = false;
let floorSaid = false;

// How far a piece's footprint (layout.FOOTPRINTS, as contactShades has it,
// turned by its yaw, at its scale) reaches from its centre along [nx, nz]
const extent = ({ kind, yaw = 0, scale = 1 }, [nx, nz]) => {
  const w = FOOTPRINTS[kind].width * scale;
  const d = FOOTPRINTS[kind].depth * scale;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return (
    (w / 2) * Math.abs(c * nx - s * nz) + (d / 2) * Math.abs(s * nx + c * nz)
  );
};

// How far a placement's footprint (layout.FOOTPRINTS, turned by its yaw as
// three.js turns it, at its scale) reaches along the unit [ax, az] from its
// centre
const reachAlong = ({ kind, yaw = 0, scale = 1 }, [ax, az]) => {
  const { width, depth } = FOOTPRINTS[kind];
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  // (its own axes in the room: across its width, and along its depth)
  return (
    ((width * scale) / 2) * Math.abs(ax * c - az * s) +
    ((depth * scale) / 2) * Math.abs(ax * s + az * c)
  );
};
// Where, on [-1, 1], the quadratic c2·u² + c1·u + c0 is below 0: a list
// of [lo, hi]
const below0 = (c2, c1, c0) => {
  const all = [[-1, 1]];
  if (Math.abs(c2) < 1e-12) {
    if (Math.abs(c1) < 1e-12) return c0 < 0 ? all : [];
    const root = -c0 / c1;
    return clip(c1 > 0 ? [[-Infinity, root]] : [[root, Infinity]]);
  }
  const disc = c1 * c1 - 4 * c2 * c0;
  if (disc <= 0) return c2 < 0 ? all : [];
  const q = Math.sqrt(disc);
  const r0 = Math.min((-c1 - q) / (2 * c2), (-c1 + q) / (2 * c2));
  const r1 = Math.max((-c1 - q) / (2 * c2), (-c1 + q) / (2 * c2));
  return clip(
    c2 > 0
      ? [[r0, r1]]
      : [
          [-Infinity, r0],
          [r1, Infinity],
        ]
  );
};
const clip = (list) =>
  list
    .map(([lo, hi]) => [Math.max(lo, -1), Math.min(hi, 1)])
    .filter(([lo, hi]) => lo < hi);
// Where two lists of [lo, hi] overlap
const both = (a, b) =>
  a.flatMap(([lo, hi]) =>
    b
      .map(([lo2, hi2]) => [Math.max(lo, lo2), Math.min(hi, hi2)])
      .filter(([l, h]) => l < h)
  );

// Where the moving stack `a` and the stack `b` meet, as u = 1 − 2e goes
// from 1 to −1 through a flip along the unit `n` (across it, `m`): a piece
// of each overlapping one of the other by more than FLIP_TOUCH, checked on
// every side of both footprints. From where both rest, `a` moves by
// (u − 1)·v along n and by (1 − u²)·dm across it, relative to `b`. A list
// of [lo, hi] in u.
const FLIP_TOUCH = 0.001;
const meetings = (a, b, n, m, v, dm) => {
  const out = [];
  a.pieces.forEach((p) =>
    b.pieces.forEach((q) => {
      let where = [[-1, 1]];
      const axes = [p, q].flatMap(({ yaw = 0 }) => [
        [Math.cos(yaw), -Math.sin(yaw)],
        [Math.sin(yaw), Math.cos(yaw)],
      ]);
      for (const axis of axes) {
        const gap = (q.x - p.x) * axis[0] + (q.z - p.z) * axis[1];
        const room = reachAlong(p, axis) + reachAlong(q, axis) - FLIP_TOUCH;
        const k = (n[0] * axis[0] + n[1] * axis[1]) * v;
        const j = (m[0] * axis[0] + m[1] * axis[1]) * dm;
        // The gap along it, less a's move, is j·u² − k·u + (gap + k − j):
        // overlapping while that is within room either way
        const c0 = gap + k - j;
        where = both(
          where,
          both(below0(j, -k, c0 - room), below0(-j, k, -c0 - room))
        );
        if (!where.length) return;
      }
      out.push(...where);
    })
  );
  return out;
};
// The least rise (4e(1 − e) = 1 − u²) at which the moving stack `a` meets
// the stack `b` as they flip along the unit `n`, or null if they never meet
// (or overlap where they rest or land, which no rise can help). Each
// stack's middle goes from `s` to −s along n (or stays, `b`'s, if it does
// not move), and out by its bulge across it, 0 at rest and at most at the
// rise's height.
const crossRise = (a, b, n, m) => {
  const v = a.s - (b.moves ? b.s : 0);
  const dm = a.bulge - (b.moves ? b.bulge : 0);
  if (Math.abs(v) < 1e-9 && Math.abs(dm) < 1e-9) {
    return null;
  }
  const where = meetings(a, b, n, m, v, dm);
  if (!where.length) {
    return null;
  }
  const most = Math.max(...where.map(([lo, hi]) => Math.max(-lo, hi)));
  if (most >= 1 - 1e-9) {
    return null;
  }
  return 1 - most * most;
};

// The most planFlip lifts any stack, in squares, for the stacks [{ top }]
// (each the height of its top over the board, in squares): see
// FLIP_RISE_FLOOR
export const flipLiftCap = (stacks) =>
  stacks.reduce((sum, { top }) => sum + top + FLIP_CLEARANCE, 0) /
  FLIP_RISE_FLOOR;

// How far across the board a piece moves in a flip, at most, for planFlip to
// take it as not moving: it goes straight there, on the board, with its stack
const FLIP_HAIR = 1e-6;

// A flip of the board's stacks: `movers` [{ from, to }] the pieces that move
// (to their mirrored places), `still` the pieces on the mirror line, on a
// board `size` squares across (0: as far out as the pieces go), across the
// mirror whose unit normal is `normal` ([x, z], layout.boardTurn's). Gives
// { duration, paths }: how long it lasts, in seconds, and each moving
// piece's path by id, { bulge: [x, z], lift }, for flipAt.
export function planFlip(movers, still, size, normal) {
  const paths = new Map();
  if (!movers.length) {
    return { duration: 0, paths };
  }
  // The way the stacks go: the mirror's normal (either way along it), and
  // across it
  const n = normal;
  const m = [-n[1], n[0]];
  // A piece moving no more than a hair across the board (one of a stack on
  // the mirror line, say) moves with its stack, as if it stayed
  const hairs = movers.filter(
    ({ from, to }) => Math.hypot(to.x - from.x, to.z - from.z) <= FLIP_HAIR
  );
  if (hairs.length) {
    movers = movers.filter((mover) => !hairs.includes(mover));
    still = [...still, ...hairs.map(({ from }) => from)];
  }

  // Stacks, by square (stacking.stackKey): where they are along the normal
  // (`s`) and across it (`w`), the middle of their square (a piece set
  // askew, `askew`, off it, and a mini pile, `pile`, beside it, as
  // layout.MINI_OFFSET puts it: in a flip, it goes to the pile beside the
  // mirrored square), how tall they are, and how far they reach along and
  // across it, each piece as far as it is off that middle too
  const stacks = new Map();
  let half = size / 2;
  const add = (from, moves) => {
    const k = stackKey(from);
    let stack = stacks.get(k);
    if (!stack) {
      const middle = from.mini
        ? { x: from.x - MINI_OFFSET.x, z: from.z - MINI_OFFSET.z }
        : unjittered(from);
      const along = middle.x * n[0] + middle.z * n[1];
      stack = {
        ids: [],
        // (a stack on the mirror line stays: should a piece of it move
        // within its square, it goes straight there, `glides`, on the board)
        moves: moves && Math.abs(along) > 1e-6,
        glides: [],
        s: along,
        w: middle.x * m[0] + middle.z * m[1],
        top: 0,
        along: 0,
        across: 0,
        lift: 0,
        pieces: [],
        askew: false,
        pile: Boolean(from.mini),
      };
      stacks.set(k, stack);
    }
    // (none off it at stacking 0, but a mini pile)
    const off = Boolean(from.askew || from.mini);
    const offS = from.x * n[0] + from.z * n[1] - stack.s;
    const offW = from.x * m[0] + from.z * m[1] - stack.w;
    stack.ids.push(from.id);
    stack.pieces.push(from);
    stack.askew = stack.askew || Boolean(from.askew);
    stack.top = Math.max(
      stack.top,
      from.y +
        PIECE_HEIGHT[from.kind] * (from.scale === undefined ? 1 : from.scale)
    );
    stack.along = Math.max(
      stack.along,
      extent(from, n) + (off ? Math.abs(offS) : 0)
    );
    stack.across = Math.max(
      stack.across,
      extent(from, m) + (off ? Math.abs(offW) : 0)
    );
    half = Math.max(half, Math.abs(from.x) + 0.5, Math.abs(from.z) + 0.5);
    return stack;
  };
  movers.forEach(({ from, to }) => {
    const stack = add(from, true);
    if (!stack.moves) {
      // Where it goes is part of the stack too
      stack.glides.push(from.id);
      stack.pieces.push(to);
      stack.top = Math.max(
        stack.top,
        to.y + PIECE_HEIGHT[to.kind] * (to.scale === undefined ? 1 : to.scale)
      );
    }
  });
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
  stacks.forEach((stack) => {
    stack.bulge = stack.moves ? side(stack) * scale * out(stack) : 0;
  });

  // The lines, and on each, the stacks that pass over others: those that
  // stay first, then the taller first, each above all before it wherever
  // the two meet. Two stacks of a line `d` apart along it, reaching `r`
  // between them, meet while they are within `r` of each other, which is
  // while 4e(1 − e), their rise, is over 1 − (r / d)²: there, the higher
  // must be over the lower's top.
  const lines = new Map();
  stacks.forEach((stack) => {
    // (to a thousandth, −0 as 0: a line through the middle may come out a
    // hair either side of it)
    const line = Math.round(stack.w * 1000) || 0;
    const list = lines.get(line) || [];
    list.push(stack);
    lines.set(line, list);
  });
  // And a stack set askew (stacking) may reach past its line to graze a
  // stack of the next one as they pass, in a flip across a diagonal, where
  // squares' stacks pass corner to corner, and a mini pile reaches past its
  // square's middle on every flip: it passes over that one too (crossRise),
  // in one order for all, each line's as before.
  const order = (a, b) => a.moves - b.moves || b.top - a.top;
  let longest = 0;
  let highest = 0;
  lines.forEach((line, key) => {
    line.sort(order);
    line.forEach((stack) => (stack.line = key));
  });
  const all = [...stacks.values()].sort(order);
  const cap = flipLiftCap(all);
  // `stack` passes over `below`, which it meets while their rise is over
  // `rise`
  const raise = (stack, below, rise) => {
    if (rise < FLIP_RISE_FLOOR) {
      if (!floorSaid) {
        floorSaid = true;
        console.warn(`planFlip: stacks meet at a rise of ${rise}`);
      }
    }
    stack.lift = Math.min(
      Math.max(
        stack.lift,
        below.lift +
          (below.top + FLIP_CLEARANCE) / Math.max(rise, FLIP_RISE_FLOOR)
      ),
      cap
    );
  };
  all.forEach((stack, i) => {
    if (!stack.moves) return;
    for (let j = 0; j < i; j++) {
      const below = all[j];
      // A mini pile is beside its square's middle, not on it: whatever it
      // meets, on its line or another, is found exactly (and its own stack,
      // going along beside it, never)
      const pile = stack.pile || below.pile;
      if (pile || below.line !== stack.line) {
        const rise =
          pile || stack.askew || below.askew
            ? crossRise(stack, below, n, m)
            : null;
        if (rise) {
          raise(stack, below, rise);
        }
        continue;
      }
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
      raise(stack, below, 1 - (r / d) ** 2);
    }
    const { bulge } = stack;
    const path = { bulge: [m[0] * bulge, m[1] * bulge], lift: stack.lift };
    stack.ids.forEach((id) => paths.set(id, path));
    longest = Math.max(longest, 2 * Math.abs(stack.s));
    highest = Math.max(highest, stack.lift);
  });
  stacks.forEach(({ glides }) =>
    glides.forEach((id) => paths.set(id, { bulge: [0, 0], lift: 0 }))
  );
  hairs.forEach(({ from }) => paths.set(from.id, { bulge: [0, 0], lift: 0 }));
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
// along easeView, the azimuth the shorter way round, and how far it is from
// the 3D view to the 2D board's (`flat`, 0 or absent to 1) and how plain its
// materials are (`plain`, likewise). Between a tilt and a
// turntable, whose angles share no numbers, the angle is `to`'s at once and
// only the size and place ease.
export function viewAt(from, to, t) {
  if (t >= 1) {
    return to;
  }
  const e = easeView(t);
  const mix = (a, b) => a + (b - a) * e;
  const flat = mix(from.flat || 0, to.flat || 0);
  const plain = mix(from.plain || 0, to.plain || 0);
  if (Boolean(from.turntable) !== Boolean(to.turntable)) {
    return {
      ...to,
      flat,
      plain,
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
    flat,
    plain,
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

// A flattened wall's fall, in seconds: the smash's, which times its slap
// by it (sound/clack.js)
export { FLATTEN_TIME };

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
// on its base, as scene.js draws it): the piece as drawn, its edges rounded
// by FLAT_RADIUS, so that a part-stood one's lowest corner is on its base
// and what lies on it is on its highest, neither a hair off (the corners of
// a box as sharp stand up to 2 (√2 − 1) FLAT_RADIUS higher, half way)
export const standingTop = (stand) => {
  const a = (stand * Math.PI) / 2;
  return (
    (FLAT_THICKNESS - 2 * FLAT_RADIUS) * Math.cos(a) +
    (FLAT_SIZE - 2 * FLAT_RADIUS) * Math.sin(a) +
    2 * FLAT_RADIUS
  );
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

// OLD MOTION (temporary, for comparison; remove with the tuning switch)
// The developer's "Old motion" (the tuning panel's, SceneTuning.vue): the
// flights, slides, lifts and tucks as they were before they took the 2D
// board's curve, to compare the two on the page. Not a user setting, and
// not saved. Each shape asks `oldMotion` in one place only (arcProfile,
// launchOf, liftShare, slideShape, tuckShare, bansOf's check of the
// instants either side and of corners, its passing under and what it
// cannot clear, and motionsFor's carry, shared rise, capped shapes and late
// departures; slideMeets' and slideRise's checks of the instants either
// side and of its risen way), each marked as this is, so that removing it
// is removing those branches.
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

// The length of a frame at 60 frames a second, in seconds
const FRAME = 1 / 60;

// The 2D board's curve, but from rest: eased in over the first two frames
// (of a motion `duration` seconds long, by smootherstep, so that it eases
// in with no jolt as it joins the curve), then the curve
// itself, so that it has gone as far by the end of the second frame as the
// 2D board's piece has (catching up, it goes at up to 1.5 times the curve's
// speed meanwhile). 0 to 1 for t from 0 to 1.
const answer = (t, duration) => {
  const e = progress(t);
  const lead = Math.min((2 * FRAME) / duration, 0.5);
  return t < lead ? e * smoother(t / lead) : e;
};

// Each path is a curve in that progress `s`: a Bézier curve, its points'
// weights below, so that its speed changes smoothly all the way and is none
// where it lands, where the 2D curve comes to rest.
// (Planning tries thousands of points a move: each curve's weights are
// kept times their binomial coefficients, and the powers are multiplied
// up rather than raised, one at a time.)
const weighted = new Map();
// (`powers` grows to the longest curve asked for: one with more weights
// than it holds would read past its end, as NaN)
let powers = new Float64Array(64);
export const bezierAt = (w, s) => {
  let c = weighted.get(w);
  if (!c) {
    const n = w.length - 1;
    let binomial = 1;
    c = w.map((weight, i) => {
      const term = weight * binomial;
      binomial = (binomial * (n - i)) / (i + 1);
      return term;
    });
    weighted.set(w, c);
  }
  const n = c.length - 1;
  if (n >= powers.length) {
    powers = new Float64Array(n + 1);
  }
  const r = 1 - s;
  powers[0] = 1;
  for (let i = 1; i <= n; i++) {
    powers[i] = powers[i - 1] * r;
  }
  let sum = 0;
  let up = 1;
  for (let i = 0; i <= n; i++) {
    if (c[i]) {
      sum += c[i] * up * powers[n - i];
    }
    up *= s;
  }
  return sum;
};
// The highest a Bézier curve with these weights goes, for s in [0, 1]
const peakOf = (w) => {
  let most = 0;
  for (let i = 0; i <= 2000; i++) {
    most = Math.max(most, bezierAt(w, i / 2000));
  }
  return most;
};
// A flight's way across (seven steps): its first two points are one, so
// that it leaves from rest, however fast the curve sets off; then evenly,
// so that it goes across no faster than it must (the 2D curve already
// leaves fast); and it is over where it lands before the last of its way
// down. A flat arch held under the ceiling and rising quick (`quick`, all
// of a group alike) takes ACROSS_LATE (eight steps, its first three one):
// it waits a little longer to go across, so
// that it has risen further by the time it is over what stands beside where
// it leaves, and needs to rise less quickly to clear it.
const ACROSS = [0, 0, 0.2, 0.4, 0.6, 0.8, 1, 1];
const ACROSS_LATE = [0, 0, 0, 0.2, 0.4, 0.6, 0.8, 1, 1];
// Its arch over its line (seven steps), its top at 1: from rest, round at
// its ends and nearly flat over the middle of its way, coming straight down
// onto where it lands, at FLIGHT_LAND of its height an eighth of its way
// out. A flight the ceiling would hold under what it must clear may take
// the flatter ARCH_FLAT instead (23 steps, at its top from the sixth to the
// two at its end), as high nearly all the way, as the old arcs were. Its
// first steps climb evenly to its top, so that it gets up no more abruptly
// than the round arch does (a quick climb from rest is a kick upward, in
// its first frames, at the speed this one gets up to).
const FLIGHT_LAND = 0.5;
const ARCH = [0, 0, 1.5, 1, 1, 1, FLIGHT_LAND, 0];
const ARCH_PEAK = peakOf(ARCH);
const ARCH_FLAT = [
  0,
  0,
  0.2,
  0.4,
  0.6,
  0.8,
  ...Array(16).fill(1),
  FLIGHT_LAND,
  0,
];
const ARCH_FLAT_PEAK = peakOf(ARCH_FLAT);
// Flatter still (ARCH_FLATTER, `flat` 2), tried last: at its top for all
// but the last few hundredths of its way, coming down onto where it lands
// in that much less of its way. For a flight that lands beside a tall pile
// further than the ceiling lets ARCH_FLAT clear it from: the reserve under
// the board, below the large coordinates (layout.js's gap), lies further
// from the board, and ARCH_FLAT's way down, a share of the flight's way,
// begins that much further out, over the pile. It climbs to its top over
// as much of its way as ARCH_FLAT does, but, with twice its points, starts
// up about twice as hard (its second derivative at the start is 46 * 45 *
// 0.1, about 207, against ARCH_FLAT's 23 * 22 * 0.2, about 101: within what
// ARCH_FLAT's quick variants ask, up to four times), and comes down onto
// where it lands twice as steeply in its way. In time it still lands with
// no speed down; it falls over about a quarter of the flight's time
// (ARCH_FLAT about a third), at most about 1.4 times ARCH_FLAT's fastest.
const ARCH_FLATTER = [
  0,
  0,
  ...Array.from({ length: 9 }, (_, i) => (i + 1) / 10),
  ...Array(34).fill(1),
  FLIGHT_LAND,
  0,
];
const ARCH_FLATTER_PEAK = peakOf(ARCH_FLATTER);
// The arches tried, in turn, for a flight the ceiling would hold under what
// it must clear: [flat, how many times as quick to rise]. After the flat
// one and the round one twice as quick, the flat one, each a little
// quicker than the last, so that it rises no quicker than it must (from
// rest, a quick rise is a kick upward over its first frames); last, the
// flatter one (ARCH_FLATTER), as quick, then a little quicker.
const CAPPED_SHAPES = [
  [true, 1],
  [false, 2],
  [true, 1.25],
  [true, 1.5],
  [true, 1.75],
  [true, 2],
  [true, 2.25],
  [true, 2.5],
  [true, 2.75],
  [true, 3],
  [true, 3.5],
  [true, 4],
  [2, 1],
  [2, 1.5],
  [2, 2],
];
// It leaves rising at LAUNCH squares a second, whatever its height: from
// rest, two pieces leaving one stack together would rise apart (the one
// with the longer way is on a longer clock), and the upper would have to
// arch twice as high to keep over the lower; at the same speed upward they
// leave together. Its own lift, over its first steps, a seventh of its
// time times LAUNCH, about 0.05 square at most (launchOf). Not on the flat
// arch (ARCH_FLAT, a flight held under the ceiling), which leaves from
// rest: there the launch's lift, near the arch's top already, would hold
// the arch that much lower under the ceiling, deeper into what it passes.
const LAUNCH = 2.5;
// The launch's own rise by its progress `s`, for a flight `duration`
// seconds long: the Bézier basis of the curve's second point, which leaves
// at 7 / duration a second and dies away by its middle
const launchOf = (s, duration) => {
  // OLD MOTION (temporary, for comparison; remove with the tuning switch)
  if (oldMotion) {
    return 0;
  }
  return LAUNCH * duration * s * (1 - s) ** 6;
};

// How far a flight has gone from the height it leaves to the height it
// lands at (before its arch): one going up gets up early, so that it is up
// before it reaches what it lands on; one coming down stays up till late,
// so that it has left what it leaves before it goes lower, as a slide does
const CLIMB = [0, 0, 1, 1, 1, 1];
const DESCENT = [0, 0, 0, 0, 1, 1];

// The flight's profile, by `t` in [0, 1] of its time, for a flight going up
// (`climbs`) or not, round or `flat` (ARCH_FLAT), its arch `lead` times as
// quick to rise (of which `quick`, a shape held under the ceiling: a flat
// one then goes across on ACROSS_LATE): [across, up, bump, s], how far
// across it has gone, how far from the height it leaves to the height it
// lands at, how far up its arch (times the arch's height `h`), and its
// progress. Pieces leaving one
// stack together (a spread) rise on one clock, the shortest flight's: a
// flight `lead` times as long runs its arch on t + (lead − 1) t (1 − t)⁴,
// which at first goes `lead` times as fast as t and comes back to t by the
// end, so that at first each is as far up its arch as the one under it,
// and the upper ones need arch no higher to keep over the lower. Old motion's: across on smoothstep, up its line and
// its bump (1 − |2t − 1|⁴, full height for most of the way) by time itself,
// which leaves and lands at full speed.
const arcProfile = (t, climbs = false, flat = false, lead = 1, quick = 1) => {
  // OLD MOTION (temporary, for comparison; remove with the tuning switch)
  if (oldMotion) {
    return [smooth(t), t, 1 - Math.abs(2 * t - 1) ** 4, t];
  }
  const s = progress(t);
  const a = lead > 1 ? progress(t + (lead - 1) * t * (1 - clamp01(t)) ** 4) : s;
  return [
    bezierAt(flat && quick > 1 ? ACROSS_LATE : ACROSS, s),
    bezierAt(climbs ? CLIMB : DESCENT, s),
    flat === 2
      ? bezierAt(ARCH_FLATTER, a) / ARCH_FLATTER_PEAK
      : flat
      ? bezierAt(ARCH_FLAT, a) / ARCH_FLAT_PEAK
      : bezierAt(ARCH, a) / ARCH_PEAK,
    s,
  ];
};

// A motion taking over from one under way goes on at the speed the piece
// had: `carry` is how far the difference between that velocity and the
// new path's own at its start would take it in the motion's time, so that
// the two together leave at exactly the speed the piece had. It turns onto
// its own path over the first `span` of its time (CARRY_SPAN; or three
// frames, carryBrief, where carrying it longer would need a higher arch or
// rise), so that it is on its own path well before it lands and does not
// pass its square: its share by `t` is t (1 − t / span)², from the
// difference at t = 0 to nothing.
const CARRY_SPAN = 0.5;
// Three frames, as a share of a motion `duration` seconds long
const carryBrief = (duration) => Math.min((3 * FRAME) / duration, CARRY_SPAN);
const carryAt = (carry, t) => {
  if (!carry || t >= carry.span || t <= 0) {
    return null;
  }
  const k = t * (1 - t / carry.span) ** 2;
  return [carry.by[0] * k, carry.by[1] * k, carry.by[2] * k];
};
// The farthest a carry takes a piece off its path, across: 4/27 of its span
const carryReach = (carry) =>
  carry ? Math.hypot(carry.by[0], carry.by[2]) * carry.span * (4 / 27) : 0;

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
// [0, 1] of its time (arcProfile's): `way` is { duration, flat, carry }
// (the flight's time, its arch, and going on at first as `carry` says).
// { s, x, y, z, bump }, with `s` how far across it has gone and `bump` how
// far up its arch it is (arcProfile's).
const arcPlace = (from, to, h, t, way) => {
  const {
    duration = arcDuration(from, to),
    flat = false,
    carry = null,
    lead = 1,
    quick = 1,
  } = way || {};
  const [s, up, bump, e] = arcProfile(t, to.y > from.y, flat, lead, quick);
  const off = carryAt(carry, t);
  return {
    s,
    bump,
    x: from.x + (to.x - from.x) * s + (off ? off[0] : 0),
    y:
      from.y +
      (to.y - from.y) * up +
      h * bump +
      (flat ? 0 : launchOf(e, duration)) +
      (off ? off[1] : 0),
    z: from.z + (to.z - from.z) * s + (off ? off[2] : 0),
  };
};

// A piece's flight from `from` to `to`, by `t` in [0, 1] of its duration:
// on arcProfile's way across, up the straight line between their heights,
// plus h times its arch and (a round one) its launch (launchOf), going on
// at first at the speed it had (`carry`, see carryAt). `way` is
// { duration, flat, carry } (by default arcDuration's, round, none). It turns from `from`'s yaw and
// kind to `to`'s on the way, and is marked `air` till it lands. At t ≥ 1 it
// is `to`.
export function arcAt(from, to, h, t, way = null) {
  if (t >= 1) {
    return to;
  }
  const place = arcPlace(from, to, h, Math.max(t, 0), way);
  return between(from, to, place.s, place, true);
}

// How far a straight move `duration` seconds long is by `t` in [0, 1] of
// its time: the 2D board's curve, eased in over its first two frames
// (answer), so that a tap is answered at once, as far by the second frame
// as the 2D board's piece, yet it leaves from rest (old motion: ease
// itself)
// OLD MOTION (temporary, for comparison; remove with the tuning switch)
const liftShare = (t, duration) =>
  oldMotion ? ease(Math.max(t, 0)) : answer(t, duration);

// How far a wall a capstone flattens has fallen by `t` in [0, 1] of
// FLATTEN_TIME: (t + t²) / 2, turning at once, at half its average speed,
// as if struck as the capstone lands, then faster and faster as the
// capstone drives it down, into the board at 1.5 times its average speed,
// where its slap sounds. A fall that eases out would read as a wall laid
// down, not one pushed over; one from rest would hold the capstone where it
// landed for its first frames. (The capstone lands at rest: as the wall
// first turns, its top hardly moves, so its sudden start is not seen in
// the capstone.) (Old motion: liftShare's.)
// OLD MOTION (temporary, for comparison; remove with the tuning switch)
const fallShare = (t) => {
  if (oldMotion) {
    return liftShare(t, flattenTime());
  }
  const x = clamp01(t);
  return (x + x * x) / 2;
};

// A wall a capstone flattens falling over in place, by `t` in [0, 1] of
// FLATTEN_TIME (fallShare's), turning on its edge as tipAt's. At t ≥ 1 it is
// `to`.
const flattenAt = (from, to, t) => {
  if (t >= 1) {
    return to;
  }
  const e = fallShare(t);
  const mix = (a, b) => a + (b - a) * e;
  return between(from, to, e, {
    x: mix(from.x, to.x),
    y: mix(from.y, to.y),
    z: mix(from.z, to.z),
  });
};

// A straight move, by `t` in [0, 1] of its `duration` (PIECE_TRANSITION by
// default), from `from` to `to` in the same square or reserve slot, by
// liftShare: a piece lifted or set down, or a stack's pieces finding their
// new places as one below is buried or freed, growing or shrinking on the
// way, as the 2D board's do. At t ≥ 1 it is `to`.
export function liftAt(from, to, t, duration = PIECE_TRANSITION) {
  if (t >= 1) {
    return to;
  }
  const e = liftShare(t, duration);
  const mix = (a, b) => a + (b - a) * e;
  return between(from, to, e, {
    x: mix(from.x, to.x),
    y: mix(from.y, to.y),
    z: mix(from.z, to.z),
  });
}

// A slide of the stack in hand to the next square, as PlayTak's hand moves:
// straight, never an arc, by `t` in [0, 1] of its duration, its phases
// shares of its progress (the 2D board's curve). It goes across and up (or
// down) to `to`, each eased over SLIDE_SHARE of the time: the height first
// and then the way across, where it rises (so that it is up before it
// reaches a taller stack), and the way across first, where it comes down
// (so that it has left a taller stack before it goes lower); the one waits
// for the other only as long as the height it has to change takes (none,
// on the level: both set off at once). With `drop`, the piece the hand
// sets down on the square it slides to: it goes with the hand, `drop`
// above `to`, and settles onto `to` over the last SLIDE_SETTLE of the time.
// At t ≥ 1 it is `to`.
// With a rise `h` (motionsFor's, where that shape would pass through
// something: a stack it crosses on its way from where a slide called off
// mid-way left it, a pile of mini pieces beside its path), it rises `h` over
// the first `lift` of the time, crosses from `cross` to as long before the
// end, its height following the way across, and comes down `h` over the
// last `lift` (and the dropped piece onto its place over the last
// SLIDE_RISE).
const SLIDE_SHARE = 0.75;
const SLIDE_SETTLE = 0.4;
const SLIDE_RISE = 0.25;
// How much height (in squares) makes the one wait for the other the whole
// 1 − SLIDE_SHARE: less, in proportion, so that on the level (a slide and
// drop, a hand moved along a row of equal stacks) neither waits; any real
// change of height waits as ever, as the pieces of one hand, set down or
// carried on, must not pass through each other
const SLIDE_WAIT_HEIGHT = 0.02;
// Risen, it rises over the first SLIDE_LIFT of its phases, and crosses from
// SLIDE_CROSS on to as long before the end: overlapping, so that it never
// stops at a corner, its speed up dying away only as its speed across grows
const SLIDE_LIFT = 0.35;
const SLIDE_CROSS = 0.15;
// A slide's shape: { time(t), lift, cross, rise(x), wait(dy) }: how far
// through its phases it is by `t` in [0, 1] of its time (answer's: the 2D
// curve, from rest over its first two frames), its risen shape's phases
// and how far up its rise is `x` of the way through it (1 − (1 − x)²: off
// at once, since its time leaves from rest, so that a hand sent on off a
// piece it is setting down on a taller stack gets up clear of it), and how
// long its way across or up waits for the other for a change of height
// `dy`. Old motion's: by time itself, one phase after another, smoothstep,
// always waiting.
// OLD MOTION (temporary, for comparison; remove with the tuning switch)
const SLIDE_SHAPE_OLD = {
  time: (t) => Math.max(t, 0),
  rise: smooth,
  lift: SLIDE_RISE,
  cross: SLIDE_RISE,
  wait: () => 1 - SLIDE_SHARE,
};
const SLIDE_SHAPE = {
  time: (t) => answer(t, PIECE_TRANSITION),
  rise: (x) => 1 - (1 - clamp01(x)) ** 2,
  lift: SLIDE_LIFT,
  cross: SLIDE_CROSS,
  wait: (dy) =>
    (1 - SLIDE_SHARE) * Math.min(Math.abs(dy) / SLIDE_WAIT_HEIGHT, 1),
};
const slideShape = () => (oldMotion ? SLIDE_SHAPE_OLD : SLIDE_SHAPE);
// A slide's place by `u` in [0, 1] of its phases, but h·slideBump(u) higher
const slideBase = (from, to, u, drop, risen) => {
  const shape = slideShape();
  const high = to.y + drop;
  let up, across, settle;
  if (risen) {
    across = smooth((u - shape.cross) / (1 - 2 * shape.cross));
    up = across;
    settle = smooth((u - (1 - SLIDE_RISE)) / SLIDE_RISE);
  } else {
    const wait = shape.wait(high - from.y);
    const share = 1 - wait;
    const first = smooth(u / share);
    const then = wait > 0 ? smooth((u - wait) / share) : first;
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
  const { lift, rise } = slideShape();
  return Math.min(rise(u / lift), 1 - smooth((u - (1 - lift)) / lift));
};
// Where a slide is by `t` in [0, 1] of its time, in its risen shape or
// not, `h` up its rise, going on at first as `carry` says (carryAt):
// { across, x, y, z }
const slidePlace = (from, to, t, drop, risen, h, carry) => {
  const u = slideShape().time(t);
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
// a flattened wall), by `t` in [0, 1] of its `duration`: a straight move as
// liftAt's, the piece turning on its edge as it goes
export function tipAt(from, to, t, duration = PIECE_TRANSITION) {
  return liftAt(from, to, t, duration);
}

// How far along its three legs a tuck `duration` seconds long is by `t`:
// [leg, share of it]. Each leg in turn, a third of its progress (answer's),
// smootherstep along it, so that its speed comes to rest at each corner,
// with no jolt, rather than turning there at speed. Old motion's: four legs (the first
// only shrinking it) on ease, each at its own speed.
const tuckShare = (t, duration) => {
  // OLD MOTION (temporary, for comparison; remove with the tuning switch)
  if (oldMotion) {
    const e = ease(Math.max(t, 0)) * 4;
    const i = Math.min(Math.floor(e), 3);
    return [i, e - i, true];
  }
  const e = answer(t, duration) * 3;
  const i = Math.min(Math.floor(e), 2);
  return [i, smoother(e - i), false];
};

// A piece buried into its square's pile of mini pieces, or freed from it
// (`to` or `from` mini), by `t` in [0, 1] of its `duration`: a path round
// the stack and the pile rather than through them. Buried, it slides out
// from under the stack to beside the pile, shrinking as it starts, rises
// beside it to the pile's top and slides on; freed, the other way round.
const tuckAt = (from, to, t, duration = PIECE_TRANSITION) => {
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
  const [leg, f, four] = tuckShare(t, duration);
  const legs = [
    { x: low.x, y: low.y, z: low.z, scale: scaleOf(low) },
    ...(four ? [{ x: low.x, y: low.y, z: low.z, scale: small }] : []),
    { x: pile.x, y: low.y, z: clear, scale: small },
    { x: pile.x, y: pile.y, z: clear, scale: small },
    { x: pile.x, y: pile.y, z: pile.z, scale: small },
  ];
  if (!buried) {
    legs.reverse();
  }
  const [a, b] = [legs[leg], legs[leg + 1]];
  const mix = (p, q) => p + (q - p) * f;
  // (shrinking over the first quarter of the leg out from under the stack,
  // or growing over the last quarter of the leg back under it, while it is
  // under it)
  const sized = four ? f : buried ? Math.min(f * 4, 1) : Math.max(f * 4 - 3, 0);
  return {
    ...to,
    x: mix(a.x, b.x),
    y: mix(a.y, b.y),
    z: mix(a.z, b.z),
    scale: a.scale + (b.scale - a.scale) * sized,
  };
};

// Where a motion (motionsFor's, with its `from` and `to`) has its piece
// `elapsed` seconds after it starts: `from` while it waits, then on its
// path, then `to`. One that waits going on with the motion it takes over
// from (`prior`, with its `elapsed` as this one started) is on that one's
// way while it waits, and sets off from where that has it then (`depart`).
// A capstone landing on a wall (`perch`) arcs onto the
// standing wall's top and rides it down as it falls; a wall flattened while
// in the air (`stood`) lands standing, and falls at `fallAt`. A piece
// changing stance on a stack that comes down or goes up as a piece below is
// buried or freed (`sink`, { delay, duration }: its stack's clock) goes down
// or up with its stack on that clock, and changes stance on its own. One
// placed anew a hair off where it was going (`nudge`) lands there in time.
export function placementAt(motion, elapsed) {
  if (motion.nudge && motion.nudge.panel) {
    // Placed anew only as far off as the gap under the board changed, on
    // the way to the reserve (`nudge.panel`): on that one's way, moved over
    // by its share of the panel's offset (panelShare), so that it is drawn
    // where it was as the panel's offset changes with the gap, and lands
    // on its new place
    const { base } = motion.nudge;
    const { to } = motion;
    if (elapsed >= motionEnd(base)) {
      return to;
    }
    const placed = placementAt(base, elapsed);
    const s = panelShare(base, elapsed);
    return s ? { ...placed, z: placed.z + (to.z - base.to.z) * s } : placed;
  }
  if (motion.nudge) {
    // Placed anew a hair off where it was going before it landed (`nudge`,
    // { base, at }: the motion as it was, and when, in seconds of it): on
    // that one's way, moved over to its new place evenly from then, or from
    // when it sets off if it has yet to, to the end, so that it lands on it
    // when that one would have, never moving over faster at the last
    const { base, at } = motion.nudge;
    const { to } = motion;
    const end = motionEnd(base);
    if (elapsed >= end) {
      return to;
    }
    const placed = placementAt(base, elapsed);
    const from = Math.max(at, base.delay || 0);
    const s = Math.min(1, (elapsed - from) / (end - from));
    if (!(s > 0)) {
      return placed;
    }
    return {
      ...placed,
      x: placed.x + (to.x - base.to.x) * s,
      z: placed.z + (to.z - base.to.z) * s,
      yaw: (placed.yaw || 0) + ((to.yaw || 0) - (base.to.yaw || 0)) * s,
    };
  }
  if (motion.sink) {
    // (only a tip has one, and a tip never sets off late: no `prior` nor
    // `depart` to go on from)
    const { sink, from, to } = motion;
    const placed = placementAt({ ...motion, sink: null }, elapsed);
    const s = (elapsed - sink.delay) / sink.duration;
    if (s >= 1 && placed === to) {
      return to;
    }
    const y =
      s <= 0
        ? from.y
        : s >= 1
        ? to.y
        : liftAt(from, { ...from, y: to.y }, s, sink.duration).y;
    return placed.y === y ? placed : { ...placed, y };
  }
  const { to, kind, delay = 0, duration, prior } = motion;
  const from = motion.depart || motion.from;
  const t = (elapsed - delay) / duration;
  if (t <= 0) {
    return prior ? placementAt(prior, prior.elapsed + elapsed) : from;
  }
  const way = {
    duration,
    flat: motion.flat,
    carry: motion.carry,
    lead: motion.lead,
    quick: motion.quick,
  };
  if (kind === "arc" && motion.perch) {
    if (t < 1) {
      return arcAt(from, { ...to, y: to.y + motion.perch }, motion.h, t, way);
    }
    const fall = (elapsed - delay - duration) / flattenTime();
    if (fall >= 1) {
      return to;
    }
    // On the falling wall's top: its base, a flat's thickness below, as
    // far as it stood when the move was planned (`perchStand`, standing
    // fully unless said), falling by the same share as its tip
    const base = to.y - PIECE_HEIGHT.flat;
    const stand = motion.perchStand === undefined ? 1 : motion.perchStand;
    return {
      ...to,
      y: base + standingTop(stand * (1 - fallShare(fall))),
      air: true,
    };
  }
  if (kind === "arc" && motion.stood) {
    if (t < 1) {
      return arcAt(from, motion.stood, motion.h, t, way);
    }
    const fall = (elapsed - motion.fallAt) / flattenTime();
    return fall <= 0 ? motion.stood : flattenAt(motion.stood, to, fall);
  }
  if (t >= 1) {
    return to;
  }
  if (kind === "arc") {
    return arcAt(from, to, motion.h, t, way);
  }
  if (kind === "slide" || kind === "drop") {
    return slideAt(from, to, t, motion.drop, motion.h, motion.carry);
  }
  return motion.flatten
    ? flattenAt(from, to, t)
    : motion.tuck
    ? tuckAt(from, to, t, duration)
    : liftAt(from, to, t, duration);
}

// The motion `motion` placed anew at `to`, a hair off where it was going,
// `at` seconds into it (see placementAt), or null if it has already landed.
// With `panel`, placed anew only as far off as the gap under the board
// changed, moved over by its share of the panel's offset (panelShare).
export const nudgeOf = (motion, to, at, panel = false) =>
  at < motionEnd(motion)
    ? {
        ...motion,
        to,
        nudge: panel ? { base: motion, at, panel } : { base: motion, at },
      }
    : null;

// The share of the panel's offset from where the layout has it (while the
// gap under the board eases) that a motion's piece takes, `elapsed` seconds
// into it: what it took where it set off (`panel.from`: all of it from the
// reserve, none from the board), going over to all of it if it ends in the
// reserve, or to none if it ends on the board, by the share of its time
// gone by
export const panelShare = (motion, elapsed) => {
  const from = motion.panel ? motion.panel.from : 0;
  const delay = motion.prior ? 0 : motion.delay || 0;
  const span = motionEnd(motion) - delay;
  const s = span > 0 ? Math.min(Math.max((elapsed - delay) / span, 0), 1) : 1;
  return motion.to.square ? from * (1 - s) : from + (1 - from) * s;
};

// When a motion ends, in seconds from its start
export const motionEnd = (motion) =>
  motion.perch
    ? motion.delay + motion.duration + flattenTime()
    : motion.stood
    ? motion.fallAt + flattenTime()
    : Math.max(
        (motion.delay || 0) + motion.duration,
        motion.sink ? motion.sink.delay + motion.sink.duration : 0
      );

// Whether two placements are drawn alike
export const samePose = (a, b) =>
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
  const { to, h, duration } = motion;
  const from = motion.depart || motion.from;
  if (motion.kind !== "arc" || motion.perch || motion.stood) {
    return null;
  }
  const u = Math.min(
    Math.max((elapsed - (motion.delay || 0)) / duration, 0),
    1
  );
  if (u <= 0 && motion.prior) {
    return null;
  }
  if (u <= 0 || u >= 1) {
    return boxOf(u <= 0 ? from : to);
  }
  const { s, x, y, z } = arcPlace(from, to, h, u, motion);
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
// How far two boxes reach into each other (the least, along any axis), or
// how far apart they are (negative)
const contact = (a, b) =>
  Math.min(
    a[1] - b[0],
    b[1] - a[0],
    a[3] - b[2],
    b[3] - a[2],
    a[5] - b[4],
    b[5] - a[4]
  );

// Whether a footprint ([x, z, and its halves]) going straight from `a` to
// `b` is over `box`, by more than TOUCH both ways, anywhere between them
const crosses = (a, b, box) => {
  let from = 0;
  let to = 1;
  for (const [axis, low, high] of [
    [0, box[0], box[1]],
    [1, box[4], box[5]],
  ]) {
    const half = Math.max(a[axis + 2], b[axis + 2]) - TOUCH;
    const step = b[axis] - a[axis];
    const enter = low - half - a[axis];
    const leave = high + half - a[axis];
    if (Math.abs(step) < 1e-12) {
      if (enter >= 0 || leave <= 0) return false;
      continue;
    }
    from = Math.max(from, Math.min(enter / step, leave / step));
    to = Math.min(to, Math.max(enter / step, leave / step));
  }
  return from < to;
};

// A test hook: how many times a path has been sampled from end to end
// (bansOf, slideSamples), since it was last set to 0
export const planStats = { paths: 0 };

// The heights `h` that would take an arc `motion` (from, to, duration,
// flat) into `columns` (still things, { box, end }: `end` if it touches
// where the arc starts or lands, so that it is only cleared, not by
// ARC_CLEARANCE) or `movers` (sweepOf's, sampled on this batch's clock), as
// [low, high] bans: wherever their boxes would meet, the arc's base must be
// at their top (h at least `high`), or, under a moving thing, its top under
// that thing's base (h at most `low`; never under what stands still).
// Carried on as `carry` says (the motion's own by default). With
// `onlyStuck`, only whether it is `stuck` (below) is sure: it stops looking
// once it is.
// Two footprints can begin to overlap between two instants checked, while
// the arc is still lower than it is at the next: so wherever they meet at
// an instant, the arc must be over (or under) the other at the instants on
// either side too, and any gap between them can close only by the bend of
// their paths between two instants. On the fastest flights there are, the
// jumps across a whole 8x8 game (vertical: 0.3 s, arches up to about 4.3
// squares high), where a footprint has moved a fifth of a square or more
// from either end of its way, that bend is at most about 0.008 square up
// or down (the quick ARCH_FLAT; ARCH_FLAT 0.0065, ARCH_FLATTER 0.006, the
// round arch 0.0036) and 0.004 across; rising straight off its square,
// before its footprint moves, a quick arch bends up to about 0.055. So
// what stands still an arc clears at each instant by as much more as its
// path, bent upward there, sags under the chord between two instants
// (bendOf: an eighth of the second difference of its sampled heights),
// and does not reach into what it only clears (an `end` column) between
// them. (Not so for moving things, whose own paths bend too.)
// A moving thing whose footprint the arc meets before its arch has risen
// RISE_FLOOR of its height, not under the arc there (its base as high as
// the arc's, or higher) and with its top higher than the arc's floor `low`
// would lift it by then, the arc cannot rise clear of by any sensible
// height (it would have to be up before it has left: an arch tens or
// hundreds of squares high), nor keep under all the while it is overhead:
// such a meeting, from there till their footprints part, bans no height,
// and the arc is as low as all else lets it be.
// So too, for an arc in `landsFree` (a capstone landing on a wall, a
// spread's), coming down onto such a thing that is still over where it
// lands as it lands: no height clears that meeting once its arch has fallen
// under RISE_FLOOR of its height (it would have to be up till it has
// landed), so from there it bans none. Nor is it `stuck`, as setting off
// late does not move its landing.
const RISE_FLOOR = 0.25;
const landsFree = new WeakSet();
const bansOf = (
  motion,
  columns,
  movers,
  carry = motion.carry,
  keep = ARC_CLEARANCE,
  low = 0,
  onlyStuck = false
) => {
  planStats.paths++;
  const { duration, flat, lead, quick, delay = 0, prior } = motion;
  const from = motion.depart || motion.from;
  const to = motion.perch
    ? { ...motion.to, y: motion.to.y + motion.perch }
    : motion.stood || motion.to;
  const way = { duration, flat, carry, lead, quick };
  const bans = [];
  // While it waits to set off (its `delay`), where it is, or on the way it
  // had (`prior`), it may meet a moving thing, which no height clears
  for (let k = 0; k * ARC_STEP < delay; k++) {
    const box = boxOf(prior ? priorAt(motion, k) : from);
    if (
      movers.some(({ boxes }) => boxes[k] && contact(box, boxes[k]) > TOUCH)
    ) {
      bans.stuck = true;
    }
  }
  if (onlyStuck && bans.stuck) {
    return bans;
  }
  const tips =
    from.kind !== "cap" && to.kind !== "cap" && standOf(from) !== standOf(to);
  // The box round its whole way, and what lies near it (and as far as it
  // is carried on)
  const reach =
    HALF * Math.SQRT2 * Math.max(scaleOf(from), scaleOf(to)) +
    carryReach(carry);
  const around = [
    Math.min(from.x, to.x) - reach,
    Math.max(from.x, to.x) + reach,
    0,
    0,
    Math.min(from.z, to.z) - reach,
    Math.max(from.z, to.z) + reach,
  ];
  const near = columns.filter(({ box }) => overlaps(box, around));
  const close = movers.filter(({ sweep }) => overlaps(sweep, around));
  const count = near.length + close.length;
  const boxAt = (i, k) =>
    i < near.length ? near[i].box : close[i - near.length].boxes[k];
  // At each instant, the line it rises over, how far up its arch it is, and
  // which of the things near it it meets
  const steps = [];
  for (let k = 1; k * ARC_STEP < delay + duration; k++) {
    const u = (k * ARC_STEP - delay) / duration;
    if (u <= 0) {
      continue;
    }
    const { s, x, y: line, z, bump } = arcPlace(from, to, 0, u, way);
    // Its footprint as it is turned and stood there (between's)
    const [hx, hz] = halves(
      s < 0.5 ? from.kind : to.kind,
      (from.yaw || 0) + ((to.yaw || 0) - (from.yaw || 0)) * s,
      tips ? standOf(from) + (standOf(to) - standOf(from)) * s : standOf(to),
      scaleOf(from) + (scaleOf(to) - scaleOf(from)) * s
    );
    const meets = [];
    const acrossX = [];
    const acrossZ = [];
    for (let i = 0; i < count; i++) {
      const box = boxAt(i, k);
      acrossX.push(x - hx < box[1] - TOUCH && x + hx > box[0] + TOUCH);
      acrossZ.push(z - hz < box[5] - TOUCH && z + hz > box[4] + TOUCH);
      meets.push(acrossX[i] && acrossZ[i]);
    }
    // (and how tall it is there)
    const tall = heightOf(between(from, to, s, { x, y: line, z }));
    steps.push({
      k,
      line,
      tall,
      rise: bump,
      meets,
      acrossX,
      acrossZ,
      place: [x, z, hx, hz],
    });
  }
  // Passing corner to corner, its footprint and a moving thing's may meet
  // between two instants where neither does: over one another one way at
  // the first, the other way at the next. Both instants count as meeting.
  // OLD MOTION (temporary, for comparison; remove with the tuning switch)
  if (!oldMotion) {
    const corners = steps.map(({ meets }) => [...meets]);
    for (let j = 0; j + 1 < steps.length; j++) {
      const [a, b] = [steps[j], steps[j + 1]];
      // (what stands still, only where its way between them crosses it)
      for (let i = 0; i < near.length; i++) {
        if (
          !a.meets[i] &&
          !b.meets[i] &&
          crosses(a.place, b.place, near[i].box)
        ) {
          corners[j][i] = true;
          corners[j + 1][i] = true;
        }
      }
      for (let i = near.length; i < count; i++) {
        if (
          !a.meets[i] &&
          !b.meets[i] &&
          (a.acrossX[i] || b.acrossX[i]) &&
          (a.acrossZ[i] || b.acrossZ[i])
        ) {
          corners[j][i] = true;
          corners[j + 1][i] = true;
        }
      }
    }
    steps.forEach((step, j) => (step.meets = corners[j]));
  }
  // (for each thing, whether the meeting under way is one it cannot clear;
  // and for a moving one, the step from which it meets it till it lands)
  const hopeless = [];
  const tillLanding = [];
  // OLD MOTION (temporary, for comparison; remove with the tuning switch)
  if (!oldMotion && landsFree.has(motion)) {
    for (let i = near.length; i < count; i++) {
      let j = steps.length;
      while (j > 0 && steps[j - 1].meets[i]) {
        j--;
      }
      tillLanding[i] = j;
    }
  }
  // How far, at most, its base may sag under the chord between two instants
  // checked next to step j, for a height h: (bend.line + h · bend.rise),
  // an eighth of the second difference of its sampled heights where its
  // path is bent upward (from the nearest step with a step on either side).
  // What stands still it clears by that much more.
  const bendOf = (j) => {
    const n = Math.min(Math.max(j, 1), steps.length - 2);
    if (n < 1) {
      return { line: 0, rise: 0 };
    }
    const [a, b, c] = [steps[n - 1], steps[n], steps[n + 1]];
    return {
      line: Math.max(0, a.line - 2 * b.line + c.line) / 8,
      rise: Math.max(0, a.rise - 2 * b.rise + c.rise) / 8,
    };
  };
  steps.forEach(({ k, line, tall, rise }, j) => {
    const bend = bendOf(j);
    for (let i = 0; i < count && !(onlyStuck && bans.stuck); i++) {
      const meets = (n) => steps[n] && steps[n].meets[i];
      // OLD MOTION (temporary, for comparison; remove with the tuning switch)
      if (!(meets(j) || (!oldMotion && (meets(j - 1) || meets(j + 1))))) {
        hopeless[i] = undefined;
        continue;
      }
      const still = i < near.length;
      if (hopeless[i] === undefined) {
        // (where a meeting begins)
        const box = boxAt(i, k);
        hopeless[i] =
          !oldMotion &&
          !still &&
          rise < RISE_FLOOR &&
          box[2] > line - TOUCH &&
          box[3] - line > low * rise;
      }
      if (hopeless[i]) {
        bans.stuck = true;
        continue;
      }
      const box = boxAt(i, k);
      if (
        j >= tillLanding[i] &&
        j > 0 &&
        rise < RISE_FLOOR &&
        rise < steps[j - 1].rise &&
        box[2] > line - TOUCH &&
        box[3] - line > low * rise
      ) {
        continue;
      }
      // OLD MOTION (temporary, for comparison; remove with the tuning switch)
      const sag = still && !oldMotion ? bend : { line: 0, rise: 0 };
      const top = box[3] + (still && !near[i].end ? keep : 0) - line + sag.line;
      if (top > 1e-9) {
        // OLD MOTION (temporary, for comparison; remove with the tuning switch)
        const under =
          still || oldMotion ? -Infinity : (box[2] - line - tall) / rise;
        // (The floor of rise / 2 keeps a small rise from dividing by about
        // nothing, or less. It covers the rise's bend only where that is at
        // most half the rise: not always near take-off, where a quick arch
        // bends up to about 0.055 while its rise is still small, so the
        // margin there can fall short of the bend.)
        bans.push([under, top / Math.max(rise - sag.rise, rise / 2)]);
      }
    }
  });
  return bans;
};
// The lowest `h`, `low` or more, in none of `bans` (bansOf's)
const lowest = (bans, low = 0) => {
  const sorted = [...bans].sort((a, b) => a[1] - b[1]);
  let h = low;
  for (let moved = true; moved; ) {
    moved = false;
    for (const [under, over] of sorted) {
      if (h > under + 1e-9 && h < over) {
        h = over;
        moved = true;
      }
    }
  }
  return h;
};

// Where the slides `sliding` (motionsFor's, one stack in hand), `h` up
// their rise (`risen`, slideAt's), meet `columns` (still boxes) or `movers`
// (sweepOf's), on this batch's clock: `found(under, bump)` for each, with
// how far its base is below that thing's top there and how much of a rise
// it has there (none while it waits, on the way it had or where it was:
// no rise clears that). As for an arc (bansOf), two footprints can begin to
// overlap between two instants checked: wherever they meet at an instant,
// the slide must be over the other's top at the instants on either side
// too. (`found`'s third argument: that thing's top there.)
// (sampled once, by slideSamples, and then tried at any `h`, by meetsOf)
const slideMeets = (sliding, columns, movers, risen, found, h = 0) =>
  meetsOf(slideSamples(sliding, columns, movers, risen), h, found);
// (where in its phases a slide `delay` late and `duration` long is at each
// step, and how much of its rise it has there: the same for every piece of
// a hand, and every way tried for it; the last few kept)
const slideClocks = [new Map(), new Map()];
const slideClockOf = (delay, duration) => {
  const byDelay = slideClocks[oldMotion ? 1 : 0];
  let byDuration = byDelay.get(delay);
  if (!byDuration) {
    if (byDelay.size > 32) {
      byDelay.clear();
    }
    byDuration = new Map();
    byDelay.set(delay, byDuration);
  }
  let clock = byDuration.get(duration);
  if (!clock) {
    clock = { u: [], time: [], bump: [] };
    for (let k = 0; k * ARC_STEP < delay + duration; k++) {
      const u = (k * ARC_STEP - delay) / duration;
      const time = u > 0 ? slideShape().time(u) : 0;
      clock.u.push(u);
      clock.time.push(time);
      clock.bump.push(u > 0 ? slideBump(time) : 0);
    }
    if (byDuration.size > 32) {
      byDuration.clear();
    }
    byDuration.set(duration, clock);
  }
  return clock;
};
// The slides `sliding` sampled on this batch's clock, in their risen shape
// or not, for slideMeets: at each instant where one meets a thing (or does
// at an instant either side), the thing's box, the slide's height there as
// its own shape has it (`y`), how much of its rise it has there (`bump`,
// none while it waits), what its carry adds (`off`), and its height. Only
// the height a rise adds changes with `h`, so a rise can be tried at any
// `h` without sampling its way again (meetsOf).
const slideSamples = (sliding, columns, movers, risen) => {
  const found = [];
  sliding.forEach((motion) => {
    planStats.paths++;
    const { to, drop = 0, duration, carry, delay = 0, prior } = motion;
    const from = motion.depart || motion.from;
    const [hx, hz] = halvesOf(to);
    const tall = heightOf(to);
    const clock = slideClockOf(delay, duration);
    const places = [];
    let [left, right, back, front] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let k = 0; k < clock.u.length; k++) {
      const u = clock.u[k];
      let place;
      if (u > 0) {
        // (as slidePlace has it, its rise apart)
        const base = slideBase(from, to, clock.time[k], drop, risen);
        const off = carryAt(carry, u);
        place = {
          x: off ? base.x + off[0] : base.x,
          y: base.y,
          z: off ? base.z + off[2] : base.z,
          bump: risen ? clock.bump[k] : 0,
          off: off ? off[1] : null,
          risen,
        };
      } else {
        const at = prior ? priorAt(motion, k) : from;
        place = { x: at.x, y: at.y, z: at.z, bump: 0, off: null, risen: false };
      }
      places.push(place);
      left = Math.min(left, place.x - hx);
      right = Math.max(right, place.x + hx);
      back = Math.min(back, place.z - hz);
      front = Math.max(front, place.z + hz);
    }
    // (only what lies within its way's reach can meet it)
    const near = (box) =>
      box[0] < right && box[1] > left && box[4] < front && box[5] > back;
    const over = [];
    const meet = (box, k) => {
      const place = places[k];
      return Boolean(
        box &&
          place.x - hx < box[1] - TOUCH &&
          place.x + hx > box[0] + TOUCH &&
          place.z - hz < box[5] - TOUCH &&
          place.z + hz > box[4] + TOUCH
      );
    };
    const pass = (boxAt) => {
      for (let k = 0; k < places.length; k++) {
        over[k] = meet(boxAt(k), k);
      }
      for (let k = 0; k < places.length; k++) {
        const box = boxAt(k);
        if (
          box &&
          (over[k] ||
            // OLD MOTION (temporary, for comparison; remove with the tuning switch)
            (!oldMotion && (over[k - 1] || over[k + 1])))
        ) {
          found.push({ box, place: places[k], tall });
        }
      }
    };
    columns.forEach((box) => near(box) && pass(() => box));
    movers.forEach(({ boxes, sweep }) => near(sweep) && pass((k) => boxes[k]));
  });
  return found;
};
// Where the samples (slideSamples') meet what they pass, risen `h`:
// `found(under, bump, top)`, as slideMeets has it
const meetsOf = (samples, h, found) =>
  samples.forEach(({ box, place, tall }) => {
    let y = place.y;
    if (place.risen) {
      y += h * place.bump;
    }
    if (place.off !== null) {
      y += place.off;
    }
    if (box[3] - y > TOUCH && box[2] < y + tall) {
      found(box[3] - y, place.bump, box[3]);
    }
  });

// How high the slides `sliding` must rise (slideAt's `h`) to pass over
// `columns` and `movers` (slideMeets'): 0 if slideAt's own shape passes
// over everything, else as high as the risen shape needs, at the least;
// and, in `out`, whether at that it meets nothing at all (`clear`)
const slideRise = (sliding, columns, movers, out = {}) => {
  let through = false;
  slideMeets(sliding, columns, movers, false, () => (through = true));
  out.clear = !through;
  if (!through) {
    return 0;
  }
  const samples = slideSamples(sliding, columns, movers, true);
  const meets = (risen, found, h) => meetsOf(samples, h, found);
  let need = 1e-6;
  meets(true, (under, bump) => {
    if (bump > 1e-3) {
      need = Math.max(need, under / bump);
    }
  });
  // Risen that high, it may meet what lay over its lower way (a piece under
  // the hand, still rising onto a taller stack): higher again, till it
  // meets nothing a rise can clear
  // OLD MOTION (temporary, for comparison; remove with the tuning switch)
  for (let n = 0; n < (oldMotion ? 0 : SLIDE_RECHECKS); n++) {
    let more = 0;
    meets(
      true,
      (under, bump) => {
        if (bump > 1e-3) {
          more = Math.max(more, under / bump);
        }
      },
      need
    );
    if (more <= 1e-9) {
      break;
    }
    need += more;
  }
  out.clear = true;
  meetsOf(samples, need, () => (out.clear = false));
  return need;
};
const SLIDE_RECHECKS = 20;
// The highest the top of any of the slides `sliding` goes, risen `h` (or,
// `base`, their bases)
const slideTop = (sliding, h, base = false) => {
  let top = -Infinity;
  const risen = h > 0;
  sliding.forEach((motion) => {
    const { to, drop = 0, duration, carry } = motion;
    const from = motion.depart || motion.from;
    const tall = base ? 0 : heightOf(to);
    // (as slidePlace has it, on its own clock)
    const clock = slideClockOf(0, duration);
    for (let k = 1; k < clock.u.length; k++) {
      let y = slideBase(from, to, clock.time[k], drop, risen).y;
      if (risen) {
        y += h * clock.bump[k];
      }
      const off = carryAt(carry, clock.u[k]);
      if (off) {
        y += off[1];
      }
      top = Math.max(top, y + tall);
    }
  });
  return top;
};

// The ways a motion `duration` seconds long whose piece had the velocity
// `v` may be carried on (carryAt), in the order tried: all of it, less its
// path's own upward start `launch`, over CARRY_SPAN, then over three frames
// (carryBrief), then only across, likewise; null if it differs from its
// path's own by nothing
const carryWays = (v, duration, launch = 0) => {
  const by = [v[0] * duration, (v[1] - launch) * duration, v[2] * duration];
  if (Math.hypot(...by) < 1e-6 * duration) {
    return null;
  }
  const across = [by[0], 0, by[2]];
  return [
    { by, span: CARRY_SPAN },
    { by, span: carryBrief(duration) },
    { by: across, span: CARRY_SPAN },
    { by: across, span: carryBrief(duration) },
  ];
};

// The latest, as a share of its time and in seconds, a flight may set off
// (motionsFor's): a capstone landing on a wall, or a spread, a little later
// than any other (which never needs as late); and how many steps apart it
// tries delays first
const ARC_DELAY_MOST = 0.5;
const ARC_DELAY_LATEST = 0.15;
const ARC_DELAY_LATEST_SHARED = 0.2;
// How much higher than its floor a capstone landing on a wall set off late
// may rise, where setting off at once needs it no higher (motionsFor's)
const PERCH_ROOM = 2;
const ARC_DELAY_COARSE = 4;

// How much higher than what its own way needs a hand sent on may take its
// lowest piece rather than set off late (motionsFor's), the latest it may
// set off, the steps it tries between, and how many steps apart it tries
// them first
const SLIDE_ROOM = 0.35;
const SLIDE_DELAY_MOST = PIECE_TRANSITION / 2;
const SLIDE_DELAY_STEP = 2 * ARC_STEP;
const SLIDE_DELAY_COARSE = 3;
// Setting off late, it takes the least delay by which it goes no more than
// this much higher than the least high any delay lets it go
const SLIDE_SPARE = 0.1;

// Where a motion (motionsFor's) that waits on the motion its piece had
// (`prior`, setOff's) is `k` steps (ARC_STEP) into this batch: that one's
// place then, as placementAt has it, kept by the piece's own prior (the
// same whatever delay is tried)
const priorPlaces = new WeakMap();
const priorAt = (motion, k) => {
  const key = motion.from.prior || motion.prior;
  let places = priorPlaces.get(key);
  if (!places) {
    places = [];
    priorPlaces.set(key, places);
  }
  if (!places[k]) {
    places[k] = placementAt(motion.prior, motion.prior.elapsed + k * ARC_STEP);
  }
  return places[k];
};

// Sets `motion` (motionsFor's, its piece drawn at `from`) off `d` seconds
// late, landing when it would have: going on meanwhile with the motion its
// piece had (`from.prior`, if any, as far as it had gone, `elapsed`), from
// where that has it then (`depart`), at the velocity it has then (in
// `leaving`, by motion); or waiting where it is. With `d` 0, at once. (Its
// landing is kept from the first time it is set off, so that its time is
// the same whatever delays were tried before.)
const landings = new WeakMap();
const setOff = (motion, d, leaving) => {
  if (!landings.has(motion)) {
    landings.set(motion, (motion.delay || 0) + motion.duration);
  }
  const end = landings.get(motion);
  delete motion.depart;
  delete motion.prior;
  leaving.delete(motion);
  motion.delay = d;
  motion.duration = end - d;
  if (!d || !motion.from.prior) {
    return;
  }
  // (what it had taken over from itself matters no more, once that is over)
  const { prior: before, ...prior } = motion.from.prior;
  motion.prior =
    before && prior.elapsed < (prior.delay || 0) ? motion.from.prior : prior;
  const at = motion.prior.elapsed + d;
  const a = placementAt(motion.prior, at - 1e-3);
  const b = placementAt(motion.prior, at);
  motion.depart = b;
  leaving.set(motion, [
    (b.x - a.x) / 1e-3,
    (b.y - a.y) / 1e-3,
    (b.z - a.z) / 1e-3,
  ]);
};

// The motions that take the pieces as drawn (`shown`, placements) to their
// `targets` (pieceTransforms'), each from its drawn placement, so that a move
// arriving mid-flight goes on from where the piece is: [{ id, kind, delay,
// duration, h?, perch?, stood?, fallAt?, flatten?, tuck?, sink? }], none for
// a piece
// drawn where it belongs, nor for one that comes or goes, nor for one in `keep`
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
//          no higher; else only across, or not at all. One that would meet
//          a moving thing no height clears sets off late (`delay`), landing
//          when it would have: waiting where it is or, its piece drawn with
//          the motion it had (`prior`, with its `elapsed`), going on with
//          that one meanwhile, and setting off from where it has it then
//          (`depart`). Pieces leaving one place together (a spread) set
//          off late together, on their one clock. A late departure needs
//          that running motion: a piece given only its `velocity`, with no
//          `prior`, never sets off late. Its flight sets off at once, and
//          a hand of such pieces does not wait either; it rises as high as
//          it must to clear what it is sent on over, however high that is
//          (the leap that waiting avoids). A flight from rest, with neither,
//          may still wait where it is.
//   slide — a piece of the stack in hand (`lifted`, layout.pieceTransforms)
//          that stays in hand and moves on to the next square: slideAt's,
//          straight, over PIECE_TRANSITION. If that shape would pass through
//          anything, still or moving (going on from where a slide called
//          off mid-way left it; a mini pile beside its way), the whole hand
//          rises `h` first, crosses as high, and comes down (slideRise).
//          Sent on while the piece it sets down still rises under it, it
//          goes on with the piece a while, and sets off late (see below).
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
//          PIECE_TRANSITION. On a stack that comes down or goes up (as a
//          piece below is buried or freed, or taking over from that), it
//          does so with the stack, on the clock of the piece under it
//          (`sink`), and changes stance on its own. A
//          wall flattened by a capstone landing on its
//          square falls as the capstone lands, after its delay and duration,
//          over FLATTEN_TIME, faster and faster (`flatten`, fallShare's);
//          the capstone lands on the standing wall's top
//          (`perch`, how far above its own place; a wall drawn part-way
//          stood up, at `perchStand`) and rides it down. A wall
//          that is in the air as it is flattened lands standing (`stood`) by
//          then, and falls at `fallAt`.
// For tests only: with `late` (seconds), every arc that takes over a motion
// in flight (its piece's `prior`) and could set off late sets off that late,
// as one that meets a moving thing does.
export function motionsFor(
  shown,
  targets,
  {
    animate,
    keep,
    ceiling = Infinity,
    jump = false,
    together = false,
    late = 0,
  } = {}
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
  // its stack has gone up. A piece of the stack changing stance (a wall a
  // capstone flattens, or one standing up again as that is undone) goes
  // down or up with it on that clock (`sink`), keeping its own for its
  // stance.
  const half = PIECE_TRANSITION / 2;
  const squares = new Map();
  list.forEach((motion) => {
    if ((motion.kind === "lift" || motion.kind === "tip") && motion.to.square) {
      const key = motion.to.square;
      squares.set(key, [...(squares.get(key) || []), motion]);
    }
  });
  squares.forEach((lifts) => {
    const tucked = lifts.filter(
      ({ kind, from, to }) =>
        kind === "lift" && Boolean(from.mini) !== Boolean(to.mini)
    );
    if (!tucked.length) {
      return;
    }
    const buried = Boolean(tucked[0].to.mini);
    lifts.forEach((motion) => {
      const tuck = tucked.includes(motion);
      // Buried: it goes first, then the stack; freed: the stack first
      const second = tuck ? !buried : buried && !motion.from.mini;
      const delay = second ? half : 0;
      if (motion.kind === "tip") {
        motion.sink = { delay, duration: half };
        return;
      }
      motion.duration = half;
      if (tuck) {
        motion.tuck = true;
      }
      motion.delay = delay;
    });
  });
  // A piece changing stance on a stack that comes down or goes up for any
  // other reason (taking over from a burial or freeing whose piece has not
  // yet gone or come: no piece changes size in this batch) goes down or up
  // with the piece under it, on its clock
  squares.forEach((lifts) => {
    lifts.forEach((motion) => {
      const { kind, from, to } = motion;
      if (kind !== "tip" || motion.sink || from.y === to.y) {
        return;
      }
      let under = null;
      lifts.forEach((other) => {
        if (
          other.kind === "lift" &&
          !other.to.mini &&
          other.to.y < to.y &&
          (!under || other.to.y > under.to.y)
        ) {
          under = other;
        }
      });
      if (under) {
        motion.sink = { delay: under.delay, duration: under.duration };
      }
    });
  });

  // A wall flattened falls as the capstone lands on it. Only on a square: a
  // wall going back to the reserve lies down on its way, as any piece
  // changing stance does, and the capstone going back is not landing on it.
  list.forEach((motion) => {
    const { from, to } = motion;
    if (from.kind !== "wall" || to.kind !== "flat" || !to.square) {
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
    // A wall drawn part-way stood up (called back and played again before
    // it had stood) falls from where it is drawn: the capstone lands on its
    // top as drawn, which a part-stood wall's box may pass a standing one's
    if (motion.kind === "tip" && standOf(from) < 1) {
      cap.perchStand = standOf(from);
      cap.perch = standingTop(cap.perchStand) - PIECE_HEIGHT.flat;
    }
    const lands = cap.delay + cap.duration;
    if (motion.kind === "tip") {
      motion.delay = lands;
      motion.duration = flattenTime();
      motion.flatten = true;
    } else if (motion.kind === "arc") {
      // (at the yaw layout gives a wall there, its askew turn too)
      motion.stood = {
        ...to,
        kind: "wall",
        yaw: WALL_YAW[to.color] + (to.askew ? to.askew.yaw : 0),
      };
      motion.duration = Math.min(motion.duration, lands);
      motion.fallAt = lands;
    }
  });

  // A piece in flight or in hand as this motion takes over goes on at the
  // speed it had (its placement's `velocity`, in squares a second): the
  // difference between that and its new path's own at its start (a round
  // arch's LAUNCH upward, a flat arch's or a slide's none), turning onto
  // its new way (carryAt). The ways it may be carried, in the order tried:
  // all of it over CARRY_SPAN, then over three frames (carryBrief), then
  // only across, likewise (each where it needs no higher arch or rise than
  // none; see below)
  const carries = new Map();
  // (the velocity a motion set off late has as it sets off, by motion)
  const leaving = new Map();
  // OLD MOTION (temporary, for comparison; remove with the tuning switch)
  if (!oldMotion) {
    list.forEach((motion) => {
      const v = motion.from.velocity;
      const flies = motion.kind === "arc";
      if (!v || !(flies || motion.kind === "slide" || motion.kind === "drop")) {
        return;
      }
      // (by the arch the flight takes: a flat one has no launch; and set
      // off late, by the speed it has then)
      const waysFor = (flat) => {
        const leaves = leaving.has(motion) ? leaving.get(motion) : v;
        return leaves
          ? carryWays(leaves, motion.duration, flies && !flat ? LAUNCH : 0)
          : null;
      };
      carries.set(motion, waysFor);
      const ways = waysFor(false);
      if (ways) {
        motion.carry = ways[0];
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
  // through any of it. Carried on as it was going, only if that takes it no
  // higher, as it must not take it through anything: the first of its ways
  // that does
  // (and, in `out`, whether it then meets nothing at all: slideRise's)
  const riseOf = (out = {}) => {
    const ways = sliding.map(
      (motion) => (carries.get(motion) || (() => null))(false) || []
    );
    sliding.forEach((motion) => delete motion.carry);
    const plain = slideRise(sliding, stillBoxes, movers, out);
    const { clear } = out;
    const most = Math.max(0, ...ways.map((list) => list.length));
    for (let n = 0; n < most; n++) {
      sliding.forEach((motion, i) => {
        if (ways[i][n]) {
          motion.carry = ways[i][n];
        }
      });
      const carried = slideRise(sliding, stillBoxes, movers, out);
      if (carried <= plain + 1e-9) {
        return carried;
      }
      sliding.forEach((motion) => delete motion.carry);
    }
    out.clear = clear;
    return plain;
  };
  // (how high its lowest piece must go: as high as its own way goes, or
  // over the tops of what that way meets)
  const bottom = sliding.reduce(
    (low, motion) => (!low || motion.from.y < low.from.y ? motion : low),
    null
  );
  let reach = bottom ? slideTop([bottom], 0, true) : 0;
  if (bottom) {
    const { carry } = bottom;
    delete bottom.carry;
    slideMeets([bottom], stillBoxes, movers, false, (under, bump, top) => {
      reach = Math.max(reach, top);
    });
    if (carry) {
      bottom.carry = carry;
    }
  }
  const first = {};
  let rise = riseOf(first);
  // A hand sent on while the piece it is setting down still rises under it
  // would have to leap clear of it, many squares high. Rather, it goes on
  // as it was going (its `prior` motion, the one it takes over from), with
  // the piece under it, and sets off late. Where the rise it would take
  // leaves something met, or takes its lowest piece more than SLIDE_ROOM
  // over what its own way needs (`reach`), it looks among the delays a
  // step (SLIDE_DELAY_STEP) apart, up to SLIDE_DELAY_MOST or the first that
  // needs no rise, with the rise each needs, for the least that meets
  // nothing, under the ceiling (unless its own way passes it), and takes
  // its lowest piece within SLIDE_SPARE of as low as any does: trying
  // every SLIDE_DELAY_COARSE-th step first, to learn how low that is, and
  // then, a step at a time, those before the first of them that takes. It
  // lands when it would have, its time shortened by its delay, so that its
  // sound is still on time.
  // OLD MOTION (temporary, for comparison; remove with the tuning switch)
  const under = (h) =>
    slideTop(sliding, h) <= ceiling || slideTop(sliding, 0) > ceiling;
  if (
    !oldMotion &&
    sliding.length &&
    sliding.some(({ from }) => from.prior) &&
    sliding.every(({ from }) => from.prior || !from.velocity) &&
    !(
      slideTop([bottom], rise, true) <= reach + SLIDE_ROOM + 1e-9 &&
      first.clear &&
      under(rise)
    )
  ) {
    const carried = sliding.map((motion) => motion.carry);
    const delays = [];
    for (let d = 0; d <= SLIDE_DELAY_MOST + 1e-9; d += SLIDE_DELAY_STEP) {
      delays.push(d);
    }
    // Each delay tried (by its step): where it meets nothing and keeps
    // under the ceiling, with the rise it needs, null where not
    const tried = [];
    const tryAt = (i) => {
      if (tried[i] === undefined) {
        const out = i ? {} : first;
        let h = rise;
        if (i) {
          sliding.forEach((motion) => setOff(motion, delays[i], leaving));
          h = riseOf(out);
        }
        tried[i] =
          out.clear && under(h)
            ? {
                d: delays[i],
                h,
                peak: slideTop([bottom], h, true),
                carries: i ? sliding.map((motion) => motion.carry) : carried,
              }
            : null;
      }
      return tried[i];
    };
    // (set off late enough to need no rise, it only rides higher on the way
    // it had the later it sets off: none later is looked at)
    let last = delays.length;
    const scan = (from, to, by) => {
      for (let i = from; i < Math.min(to, last); i += by) {
        const option = tryAt(i);
        if (option && option.h <= 0) {
          last = i + 1;
        }
      }
    };
    const optionsOf = () => tried.slice(0, last).filter(Boolean);
    const lowestOf = (options) =>
      options.reduce((low, next) => (next.peak < low.peak ? next : low));
    scan(0, delays.length, SLIDE_DELAY_COARSE);
    // (as low as those let it go, and the steps either side of the lowest,
    // and then the first step that goes within SLIDE_SPARE of that)
    let options = optionsOf();
    if (options.length) {
      const at = delays.indexOf(lowestOf(options).d);
      scan(Math.max(0, at - SLIDE_DELAY_COARSE + 1), at, 1);
      scan(at + 1, at + SLIDE_DELAY_COARSE, 1);
      options = optionsOf();
    }
    const least = options.length ? lowestOf(options).peak : Infinity;
    const fine = (option) => option && option.peak <= least + SLIDE_SPARE;
    let chosen = options.find(fine);
    for (let i = 1; chosen && i < delays.indexOf(chosen.d); i++) {
      if (fine(tryAt(i))) {
        chosen = tried[i];
      } else if (tried[i] && tried[i].h <= 0) {
        break;
      }
    }
    sliding.forEach((motion, i) => {
      setOff(motion, chosen ? chosen.d : 0, leaving);
      motion.carry = chosen ? chosen.carries[i] : carried[i];
      if (!motion.carry) {
        delete motion.carry;
      }
    });
    if (chosen) {
      rise = chosen.h;
    }
  }
  sliding.forEach((motion) => {
    if (rise > 0) {
      motion.h = rise;
    }
    move(motion, 0);
  });

  // Arcs leaving one place together rise on the shortest one's clock
  // (arcProfile's `lead`): those leaving each place, and by motion, those
  // on one clock with others that go elsewhere (below)
  const clocks = new Map();
  const clockOf = new Map();
  // OLD MOTION (temporary, for comparison; remove with the tuning switch)
  if (!oldMotion) {
    const shortest = new Map();
    // (a stack's pieces, each set askew on it, leave its middle)
    const place = (p) => {
      const { x, z } = unjittered(p);
      return `${x.toFixed(4)},${z.toFixed(4)}`;
    };
    list.forEach((motion) => {
      if (motion.kind === "arc" && !motion.from.air) {
        const key = place(motion.from);
        shortest.set(
          key,
          Math.min(shortest.get(key) || Infinity, motion.duration)
        );
      }
    });
    list.forEach((motion) => {
      if (motion.kind === "arc" && !motion.from.air) {
        const lead = motion.duration / shortest.get(place(motion.from));
        if (lead > 1 + 1e-9) {
          motion.lead = lead;
        }
        const key = place(motion.from);
        clocks.set(key, [...(clocks.get(key) || []), motion]);
      }
    });
  }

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
  // A group's floor: the highest of its arcs' own. One taken over in the
  // air already stands above where it lands; its arch counts that height
  // toward its own, rising no higher than the floor above its landing (or
  // than it is), or each quick step back and forth would lift it a floor
  // higher than the last
  const floorOf = (group) =>
    Math.max(
      ...group.motions.map(({ from, to }) =>
        Math.max(
          0,
          ARC_FLOOR +
            ARC_PER_SQUARE * arcSquares(from, to) -
            (from.air ? Math.max(0, from.y - to.y) : 0)
        )
      )
    );
  const groupOf = new Map();
  order.forEach((group) => {
    group.motions.forEach((motion) => groupOf.set(motion, group));
  });
  // (a clock all of one group is set off late as the group is, below)
  clocks.forEach((clock) => {
    if (new Set(clock.map((motion) => groupOf.get(motion))).size > 1) {
      clock.forEach((motion) => clockOf.set(motion, clock));
    }
  });
  // (a capstone landing on a wall, and a spread, come down onto where they
  // land however high they rise: bansOf's `landsFree`)
  list.forEach((motion) => {
    if (motion.kind === "arc" && (motion.perch || clockOf.has(motion))) {
      landsFree.add(motion);
    }
  });
  // What stands still, as an arc's bansOf takes it
  const columnsOf = (motion) => {
    const from = motion.depart || motion.from;
    return stillBoxes.map((box) => ({
      box,
      end: touches(box, from) || touches(box, motion.to),
    }));
  };
  // Whether an arc, on its round arch (on its clock's `lead`, if it is on
  // one, not a quicker one), and not carried on, meets a moving thing no
  // height clears (bansOf's `stuck`): its path alone, a test far cheaper
  // than its plan
  const stuckOf = (motion) => {
    motion.flat = undefined;
    motion.quick = undefined;
    if (!clockOf.has(motion)) {
      motion.lead = undefined;
    }
    const floor = floorOf(groupOf.get(motion));
    return Boolean(
      bansOf(motion, columnsOf(motion), movers, null, undefined, floor, true)
        .stuck
    );
  };
  // The least delay, a step (ARC_STEP) at a time, up to ARC_DELAY_MOST of
  // the shortest one's time and to `latest` seconds, by which `motions`,
  // set off that late together (setOff, then `settle`), are `clear` (a
  // test of their paths), and then `fit` (their plan, a dearer one, made
  // only where they are clear; its result, null to go on looking, or false
  // to look no further): trying every ARC_DELAY_COARSE-th step first, and
  // then those since the last of them that was not clear. Null if none is,
  // and they set off at once again.
  const lateOf = (motions, settle, clear, fit, latest = ARC_DELAY_LATEST) => {
    const most = Math.min(
      ARC_DELAY_MOST * Math.min(...motions.map(({ duration }) => duration)),
      latest
    );
    const delays = [];
    for (let d = ARC_STEP; d <= most + 1e-9; d += ARC_STEP) {
      delays.push(d);
    }
    const setAt = (i) => {
      motions.forEach((motion) =>
        setOff(motion, i < 0 ? 0 : delays[i], leaving)
      );
      settle();
    };
    const clears = [];
    const clearAt = (i) => {
      if (clears[i] === undefined) {
        setAt(i);
        clears[i] = clear();
      }
      return clears[i];
    };
    let below = -1;
    let first = -1;
    for (
      let i = ARC_DELAY_COARSE - 1;
      first < 0 && below < delays.length - 1;
      i += ARC_DELAY_COARSE
    ) {
      const at = Math.min(i, delays.length - 1);
      if (!clearAt(at)) {
        below = at;
        continue;
      }
      first = at;
      for (let j = below + 1; j < at; j++) {
        if (clearAt(j)) {
          first = j;
          break;
        }
      }
    }
    for (let j = Math.max(first, 0); first >= 0 && j < delays.length; j++) {
      if (clearAt(j)) {
        setAt(j);
        const result = fit();
        if (result) {
          return result;
        }
        if (result === false) {
          break;
        }
      }
    }
    setAt(-1);
    return null;
  };
  // Those leaving one place on one clock set off late together, as one:
  // where any of them would meet a moving thing no height clears, the
  // least delay by which none does, each landing when it would have, their
  // clock (`lead`) the shortest one's still. Not in a jump, nor where any
  // lands standing (`stood`) or was carried on without the motion it had.
  // OLD MOTION (temporary, for comparison; remove with the tuning switch)
  const timed = new Set();
  const timeClock = (clock) => {
    timed.add(clock);
    if (
      oldMotion ||
      jump ||
      !clock.every(
        (motion) =>
          !motion.stood && (motion.from.prior || !motion.from.velocity)
      ) ||
      !clock.some(stuckOf)
    ) {
      return;
    }
    const settle = () => {
      const shortest = Math.min(...clock.map(({ duration }) => duration));
      clock.forEach((motion) => {
        const lead = motion.duration / shortest;
        if (lead > 1 + 1e-9) {
          motion.lead = lead;
        } else {
          delete motion.lead;
        }
      });
    };
    lateOf(
      clock,
      settle,
      () => !clock.some(stuckOf),
      () => true,
      ARC_DELAY_LATEST_SHARED
    );
  };
  order.forEach((group) => {
    const clock = clockOf.get(group.motions[0]);
    if (clock && !timed.has(clock)) {
      timeClock(clock);
    }
    const floor = floorOf(group);
    // How high its arch must be to clear everything (`need`), and may be
    // under the ceiling (`most`), with a round arch or a `flat` one, rising
    // `quick` times as fast as its own (arcProfile's `lead`)
    const leads = group.motions.map((motion) => motion.lead || 1);
    const plan = (flat, quick = 1, held = false) => {
      // The heights that would take any of them into something (bansOf's)
      const bans = [];
      // (and, `held` under the ceiling, that would touch anything at all)
      const touching = [];
      let most = Infinity;
      // (and whether any meets something no height clears)
      let stuck = false;
      group.motions.forEach((motion, i) => {
        const { to } = motion;
        const from = motion.depart || motion.from;
        motion.flat = flat || undefined;
        motion.lead = leads[i] * quick > 1 ? leads[i] * quick : undefined;
        motion.quick = quick > 1 ? quick : undefined;
        // Where it lands: on a standing wall's top, or standing itself
        const target = motion.perch
          ? { ...to, y: to.y + motion.perch }
          : motion.stood || to;
        const end = target.y;
        const columns = stillBoxes.map((box) => ({
          box,
          end: touches(box, from) || touches(box, to),
        }));
        // Carried on as it was going only where that needs it no higher
        // (its floor aside): the first of its ways that does, else not
        let cleared = bansOf(motion, columns, movers, null, undefined, floor);
        const ways = (carries.get(motion) || (() => null))(flat);
        delete motion.carry;
        if (ways) {
          const plain = lowest(cleared, floor);
          const found = ways
            .map((way) => [
              way,
              bansOf(motion, columns, movers, way, undefined, floor),
            ])
            .find(([, found]) => lowest(found, floor) <= plain + 1e-9);
          if (found) {
            [motion.carry, cleared] = found;
          }
        }
        bans.push(...cleared);
        stuck = stuck || Boolean(cleared.stuck);
        if (held) {
          touching.push(
            ...bansOf(motion, columns, movers, motion.carry, 0, floor)
          );
        }
        // Its top under the ceiling all the way; but one that starts or
        // lands too close under the ceiling to rise its floor, or above it,
        // has left the key lamp's shadow camera at that end already: the
        // ceiling does not hold it, and it rises as high as clearance needs
        const tall = Math.max(heightOf(from), heightOf(target));
        if (Math.max(from.y, end) + tall + floor < ceiling) {
          const way = {
            duration: motion.duration,
            flat,
            carry: motion.carry,
            lead: motion.lead,
            quick: motion.quick,
          };
          for (let k = 1; k * ARC_STEP < motion.duration; k++) {
            const u = (k * ARC_STEP) / motion.duration;
            const { y: line, bump } = arcPlace(from, target, 0, u, way);
            most = Math.min(most, (ceiling - tall - line) / bump);
          }
        }
      });
      const need = lowest(bans, floor);
      const bare = held ? lowest(touching, floor) : 0;
      return {
        flat,
        quick,
        need,
        most,
        stuck,
        over: need - Math.max(most, floor),
        into: bare - Math.max(most, floor),
      };
    };
    // A round arch; but one the ceiling would hold under what it must
    // clear takes the first of SHAPES that clears it under the ceiling (a
    // flat arch clears more at the same height, and one that rises quicker
    // clears what stands beside where it leaves), and meets nothing no
    // height clears (`stuck`: that meeting bans no height, so it would
    // seem to clear it low), else the first that clears it; if none does,
    // the one that reaches least far into what it passes
    // OLD MOTION (temporary, for comparison; remove with the tuning switch)
    const choose = () => {
      let chosen = plan(false);
      if (!oldMotion && chosen.over > 1e-9) {
        const tried = [plan(false, 1, true)];
        for (const [flat, quick] of CAPPED_SHAPES) {
          tried.push(plan(flat, quick, true));
          const { over, stuck } = tried[tried.length - 1];
          if (over <= 1e-9 && !stuck) {
            break;
          }
        }
        const clear =
          tried.find(({ over, stuck }) => over <= 1e-9 && !stuck) ||
          tried.find(({ over }) => over <= 1e-9);
        chosen =
          clear ||
          tried.reduce((best, next) => (next.into < best.into ? next : best));
        chosen = { ...plan(chosen.flat, chosen.quick), over: chosen.over };
      }
      return chosen;
    };
    let chosen = choose();
    // (for tests: set off `late`, as below)
    if (
      late > 0 &&
      !jump &&
      group.motions.every(
        (motion) =>
          motion.from.prior &&
          !motion.stood &&
          !clockOf.has(motion) &&
          late < motion.duration
      )
    ) {
      group.motions.forEach((motion) => setOff(motion, late, leaving));
      chosen = choose();
    }
    // One that meets a moving thing no height clears (one setting off from
    // under or beside a piece in flight, bansOf's RISE_FLOOR) sets off late
    // instead (lateOf): by the least delay by which its round arch meets
    // nothing it cannot clear, while waiting or on its way, and its plan
    // (`choose`, made once it is clear) meets nothing it cannot clear and is
    // held under the ceiling no more than it was. It lands when it would
    // have, its time shortened by its delay, so that its sound is still on
    // time; one landing on a wall's top (`perch`) rides it down as before.
    // Not one that lands standing (`stood`), nor one on a clock with others
    // (set off as they are, above), nor in a jump, where pieces pass freely.
    // OLD MOTION (temporary, for comparison; remove with the tuning switch)
    if (
      !oldMotion &&
      !jump &&
      chosen.stuck &&
      group.motions.every(
        (motion) =>
          !motion.stood &&
          !clockOf.has(motion) &&
          (motion.from.prior || !motion.from.velocity)
      )
    ) {
      // (a capstone landing on a wall rises no higher than it would at
      // once, or than PERCH_ROOM over its floor: the first plan clear of
      // what no height clears that needs higher ends the search, and it
      // sets off at once)
      const perch = group.motions.some((motion) => motion.perch);
      const late = lateOf(
        group.motions,
        () => {},
        () => !group.motions.some(stuckOf),
        () => {
          const next = choose();
          if (next.stuck) {
            return null;
          }
          if (perch && next.need > Math.max(chosen.need, floor + PERCH_ROOM)) {
            return false;
          }
          return next.over <= 1e-9 || chosen.over > 1e-9 ? next : null;
        },
        perch ? ARC_DELAY_LATEST_SHARED : ARC_DELAY_LATEST
      );
      chosen = late || choose();
    }
    const { need, most, over } = chosen;
    // Never under the floor; as high as clearance needs, up to the ceiling
    const h = Math.max(floor, Math.min(need, most));
    group.motions.forEach((motion) => {
      motion.h = h;
      if (over > 1e-9) {
        motion.capped = true;
      }
      move(motion, 0);
    });
  });

  return list.map(({ from, to, ...motion }) => motion);
}
