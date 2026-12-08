// @ts-check
// The paths of animated pieces: plain functions, no WebGL
const { test, expect, openApp, loadPTN } = require("./helpers");

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

test("ease is the board's CSS easing", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { motion } = await window.app.$scene3d();
    // cubic-bezier(0.3, 0.3, 0.5, 1): y at the s where x(s) = t
    const bezier = (a, b, s) =>
      3 * (1 - s) * (1 - s) * s * a + 3 * (1 - s) * s * s * b + s * s * s;
    const reference = (t) => {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 60; i++) {
        const mid = (lo + hi) / 2;
        if (bezier(0.3, 0.5, mid) < t) lo = mid;
        else hi = mid;
      }
      return bezier(0.3, 1, (lo + hi) / 2);
    };
    const samples = [];
    for (let i = 0; i <= 100; i++) {
      samples.push(motion.ease(i / 100));
    }
    return {
      at0: motion.ease(0),
      at1: motion.ease(1),
      monotonic: samples.every((v, i) => i === 0 || v >= samples[i - 1]),
      errors: [0.25, 0.5, 0.75].map((t) =>
        Math.abs(motion.ease(t) - reference(t))
      ),
    };
  });
  expect(result.at0).toBe(0);
  expect(result.at1).toBe(1);
  expect(result.monotonic).toBe(true);
  result.errors.forEach((error) => expect(error).toBeLessThan(0.002));
});

// A path's Bézier curve gives its value at any length of weights, past
// the 64 it once had room for: weights all 1 give 1, and weights i/n give
// s itself (the curve's points evenly spaced)
test("a path's curve is worked out at any number of weights", async ({
  page,
}) => {
  const values = await page.evaluate(async () => {
    const { motion } = await window.app.$scene3d();
    return [8, 47, 64, 65, 100, 200].map((count) => {
      const n = count - 1;
      return [
        count,
        motion.bezierAt(Array(count).fill(1), 0.37),
        motion.bezierAt(
          Array.from({ length: count }, (_, i) => i / n),
          0.37
        ),
      ];
    });
  });
  values.forEach(([count, ones, line]) => {
    expect(ones, `${count} weights of 1`).toBeCloseTo(1, 9);
    expect(line, `${count} weights in a line`).toBeCloseTo(0.37, 9);
  });
});

test("the view eases on the board's transform transition", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { motion } = await window.app.$scene3d();
    // cubic-bezier(.25, .8, .5, 1), $generic-hover-transition: y at the s
    // where x(s) = t
    const bezier = (a, b, s) =>
      3 * (1 - s) * (1 - s) * s * a + 3 * (1 - s) * s * s * b + s * s * s;
    const reference = (t) => {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 60; i++) {
        const mid = (lo + hi) / 2;
        if (bezier(0.25, 0.5, mid) < t) lo = mid;
        else hi = mid;
      }
      return bezier(0.8, 1, (lo + hi) / 2);
    };
    const samples = [];
    for (let i = 0; i <= 100; i++) {
      samples.push(motion.easeView(i / 100));
    }
    const from = { rotation: [0, 0], scale: 1, x: 0, y: 0 };
    const to = { rotation: [0.6, 1], scale: 3, x: 40, y: -20 };
    const half = motion.viewAt(from, to, 0.5);
    const e = reference(0.5);
    return {
      at0: motion.easeView(0),
      at1: motion.easeView(1),
      monotonic: samples.every((v, i) => i === 0 || v >= samples[i - 1]),
      errors: [0.25, 0.5, 0.75].map((t) =>
        Math.abs(motion.easeView(t) - reference(t))
      ),
      // How far each number has gone of its way, against the curve
      half: [
        half.rotation[0] / 0.6,
        half.rotation[1],
        (half.scale - 1) / 2,
        half.x / 40,
        half.y / -20,
      ].map((fraction) => Math.abs(fraction - e)),
      end: motion.viewAt(from, to, 1) === to,
    };
  });
  expect(result.at0).toBe(0);
  expect(result.at1).toBe(1);
  expect(result.monotonic).toBe(true);
  result.errors.forEach((error) => expect(error).toBeLessThan(0.002));
  result.half.forEach((error) => expect(error).toBeLessThan(0.002));
  expect(result.end).toBe(true);
});

test("between a tilt and a turntable the size eases and the angle doesn't", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { motion } = await window.app.$scene3d();
    const tilt = { rotation: [0.4, 1.2], scale: 0.8, x: 6, y: -24 };
    const turntable = {
      rotation: [0, 0],
      turntable: [30, 40],
      scale: 1,
      x: 0,
      y: 0,
    };
    const e = motion.easeView(0.5);
    return [
      [tilt, turntable],
      [turntable, tilt],
    ].map(([from, to]) => {
      const half = motion.viewAt(from, to, 0.5);
      return {
        // The angle is the new one's at once
        rotation: half.rotation,
        turntable: half.turntable,
        expected: { rotation: to.rotation, turntable: to.turntable },
        // The size and place part of the way, along the curve
        errors: ["scale", "x", "y"].map((key) =>
          Math.abs(half[key] - (from[key] + (to[key] - from[key]) * e))
        ),
        moved: half.scale !== to.scale && half.scale !== from.scale,
        end: motion.viewAt(from, to, 1) === to,
      };
    });
  });
  result.forEach(({ rotation, turntable, expected, errors, moved, end }) => {
    expect({ rotation, turntable }).toEqual(expected);
    errors.forEach((error) => expect(error).toBeLessThan(1e-9));
    expect(moved).toBe(true);
    expect(end).toBe(true);
  });
});

// Run in the page: boxes of placements, and whether two of them meet. A
// piece's box is its footprint turned by its yaw (a wall is a flat stood on
// edge about z, a capstone its square of CAP_DIAMETER), from its base to its
// top.
const GEOMETRY = (dimensions) => {
  const { CAP_DIAMETER, FLAT_SIZE, FLAT_THICKNESS, PIECE_HEIGHT } = dimensions;
  const SIZES = {
    flat: [FLAT_SIZE, FLAT_SIZE],
    wall: [FLAT_THICKNESS, FLAT_SIZE],
    cap: [CAP_DIAMETER, CAP_DIAMETER],
  };
  // The footprint's corners, as three.js turns a yaw about y
  const corners = ({ kind, x, z, yaw = 0 }) => {
    const [w, d] = SIZES[kind];
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    return [
      [-w / 2, -d / 2],
      [w / 2, -d / 2],
      [w / 2, d / 2],
      [-w / 2, d / 2],
    ].map(([u, v]) => [x + u * c + v * s, z - u * s + v * c]);
  };
  // Whether two convex outlines overlap by more than `slack`
  const overlap = (a, b, slack = 1e-9) => {
    for (const shape of [a, b]) {
      for (let i = 0; i < shape.length; i++) {
        const [x0, z0] = shape[i];
        const [x1, z1] = shape[(i + 1) % shape.length];
        const axis = [z0 - z1, x1 - x0];
        const project = (points) =>
          points.map(([x, z]) => x * axis[0] + z * axis[1]);
        const pa = project(a);
        const pb = project(b);
        const length = Math.hypot(...axis);
        if (
          Math.min(...pa) >= Math.max(...pb) - slack * length ||
          Math.min(...pb) >= Math.max(...pa) - slack * length
        ) {
          return false;
        }
      }
    }
    return true;
  };
  const top = (p) => p.y + PIECE_HEIGHT[p.kind];
  // Whether two pieces' boxes meet
  const meet = (p, q) =>
    p.y < top(q) - 1e-9 &&
    q.y < top(p) - 1e-9 &&
    overlap(corners(p), corners(q));
  return { corners, overlap, top, meet };
};

// The pieces of a 6×6 game with stacks, walls and capstones, and its
// reserve: two stacks of flats as tall as each other, one where the board's
// corners sweep as it turns and one beyond them
const TURN_BOARD = (dimensions) => {
  const { FLAT_THICKNESS, WALL_YAW } = dimensions;
  const list = [];
  const stack = (id, x, z, kinds, color = 1) =>
    kinds.forEach((kind, i) =>
      list.push({
        id: `${id}${i}`,
        color,
        kind,
        x,
        y: i * FLAT_THICKNESS,
        z,
        yaw: kind === "wall" ? WALL_YAW[color] : 0,
      })
    );
  stack("a", -2.5, 2.5, ["flat"]);
  stack("b", -1.5, 1.5, ["flat", "flat", "flat", "cap"], 2);
  stack("c", 0.5, -0.5, ["flat", "wall"]);
  stack("d", 2.5, -2.5, ["wall"], 2);
  stack("e", 1.5, 2.5, ["flat", "flat"]);
  const flats = (n) => new Array(n).fill("flat");
  // 3.5 from the centre, inside the swept circle's 4.24
  stack("in", 3.5, 0, flats(8));
  // 4.25 across and 2.5 down: 4.93 from the centre, its near corner 4.58
  stack("out", 4.25, 2.5, flats(12));
  return list;
};

test("a turn carries the board as one body, lifted clear", async ({ page }) => {
  const failures = await page.evaluate(
    async ([GEOMETRY, TURN_BOARD]) => {
      const { dimensions, layout, motion } = await window.app.$scene3d();
      const { meet, top, corners, overlap } = new Function(
        `return (${GEOMETRY})`
      )()(dimensions);
      const all = new Function(`return (${TURN_BOARD})`)()(dimensions);
      const size = 6;
      const on = all.filter((p) => Math.abs(p.x) < 3 && Math.abs(p.z) < 3);
      const off = all.filter((p) => !on.includes(p));
      const lift = layout.turnLift(size, all);
      const need = layout.turnNeed(size, all);
      const failures = [];
      // The tall stack inside the circle, plus the clearance
      const expected =
        Math.max(...off.filter((p) => p.id.startsWith("in")).map(top)) +
        layout.TURN_CLEARANCE +
        dimensions.BODY_THICKNESS;
      if (!(Math.abs(lift - expected) <= 1e-9)) {
        failures.push(`lift ${lift}, not ${expected}`);
      }
      const square = (angle) =>
        [
          [-3, -3],
          [3, -3],
          [3, 3],
          [-3, 3],
        ].map(([x, z]) => [
          x * Math.cos(angle) - z * Math.sin(angle),
          x * Math.sin(angle) + z * Math.cos(angle),
        ]);
      const distance = (p, q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
      [Math.PI / 2, -Math.PI / 2, Math.PI].forEach((angle) => {
        const plan = motion.planTurn(angle, lift, need);
        if (plan.duration !== motion.TURN_DURATION) {
          failures.push(`${angle}: lasts ${plan.duration}`);
        }
        // It turns from the moment it is clear of the frame, early on, while
        // it still rises, until it starts to come down below that again near
        // the end: lifting and turning are one motion, with no long wait at
        // either end
        if (!(plan.lead > 0 && plan.lead <= 0.12)) {
          failures.push(`${angle}: starts turning at ${plan.lead}`);
        }
        const rising =
          motion.bodyAt(plan, plan.lead + 0.01).lift >
          motion.bodyAt(plan, plan.lead).lift;
        if (!rising) {
          failures.push(`${angle}: no longer rising as it starts to turn`);
        }
        const falling =
          motion.bodyAt(plan, 1 - plan.lead - 0.01).lift >
          motion.bodyAt(plan, 1 - plan.lead).lift;
        if (!falling) {
          failures.push(`${angle}: not yet coming down as it stops turning`);
        }
        let lastAngle = 0;
        let highest = 0;
        const to = on.map((p) => ({
          ...p,
          x: p.x * Math.cos(angle) - p.z * Math.sin(angle),
          z: p.x * Math.sin(angle) + p.z * Math.cos(angle),
        }));
        // Off the step of any sampling of the plan
        for (let k = 0; k <= 400; k++) {
          const t = Math.min(1, (k + 0.37) / 400);
          const label = `${angle} t ${t.toFixed(4)}`;
          const body = motion.bodyAt(plan, t);
          // Turning all the time from its lead to as long before the end
          if (t > plan.lead && t < 1 - plan.lead) {
            if (!(Math.abs(body.angle) > Math.abs(lastAngle))) {
              failures.push(`${label}: not turning`);
            }
            lastAngle = body.angle;
          }
          if (t < 1) highest = Math.max(highest, body.lift);
          const at = on.map((p, i) => motion.turnAt(p, to[i], plan, t));
          at.forEach((p, i) => {
            if ((p.scale === undefined ? 1 : p.scale) !== 1) {
              failures.push(`${label}: ${p.id} scaled`);
            }
            if (t < 1 && Math.abs(p.y - on[i].y - body.lift) > 1e-9) {
              failures.push(`${label}: ${p.id} isn't on the body`);
            }
            for (let j = i + 1; j < at.length; j++) {
              const d = distance(p, at[j]) - distance(on[i], on[j]);
              if (Math.abs(d) > 1e-9) {
                failures.push(`${label}: ${p.id} moves from ${at[j].id}`);
              }
            }
            off.forEach((q) => {
              if (meet(p, q)) failures.push(`${label}: ${p.id} meets ${q.id}`);
            });
          });
          // The body's own square, lying at its lift, and its underside
          const outline = square(body.angle);
          const under = body.lift - dimensions.BODY_THICKNESS;
          const over = outline.some(
            ([x, z]) => Math.max(Math.abs(x), Math.abs(z)) > 3 + 1e-9
          );
          if (over && under < dimensions.LIP) {
            failures.push(`${label}: the body cuts the frame`);
          }
          off.forEach((q) => {
            if (
              overlap(outline, corners(q)) &&
              under < top(q) &&
              body.lift + 1e-9 > q.y
            ) {
              failures.push(`${label}: the body cuts ${q.id}`);
            }
          });
        }
        const start = motion.bodyAt(plan, 0);
        if (start.lift !== 0 || start.angle !== 0) {
          failures.push(`${angle}: the body starts away from rest`);
        }
        const end = motion.bodyAt(plan, 1);
        if (end.lift !== 0 || end.angle !== angle) {
          failures.push(`${angle}: the body ends away from rest`);
        }
        // Highest in the middle
        if (Math.abs(motion.bodyAt(plan, 0.5).lift - highest) > 1e-9) {
          failures.push(`${angle}: not highest in the middle`);
        }
        on.forEach((p, i) => {
          if (motion.turnAt(p, to[i], plan, 1) !== to[i]) {
            failures.push(`${angle}: t 1 isn't \`to\``);
          }
        });
      });
      return failures;
    },
    [GEOMETRY.toString(), TURN_BOARD.toString()]
  );
  expect(failures).toEqual([]);
});

test("a turn takes as long whatever its lift, and turns early on", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { motion } = await window.app.$scene3d();
    return [0.1, 0.5, 1, 2, 5, 20].map((lift) => {
      const plan = motion.planTurn(Math.PI / 2, lift);
      return {
        duration: plan.duration,
        lead: plan.lead,
        start: motion.bodyAt(plan, 0).lift,
        end: motion.bodyAt(plan, 1).lift,
      };
    });
  });
  const turn = await page.evaluate(
    async () => (await window.app.$scene3d()).motion.TURN_DURATION
  );
  result.forEach(({ duration, lead, start, end }) => {
    expect(duration).toBe(turn);
    expect(lead).toBeGreaterThan(0);
    expect(lead).toBeLessThanOrEqual(0.12);
    expect(start).toBe(0);
    expect(end).toBe(0);
  });
});

test("a turn taken over mid-way carries on from where the board is", async ({
  page,
}) => {
  const failures = await page.evaluate(
    async ([TURN_BOARD]) => {
      const { dimensions, layout, motion } = await window.app.$scene3d();
      const { BODY_THICKNESS, LIP } = dimensions;
      const all = new Function(`return (${TURN_BOARD})`)()(dimensions);
      const size = 6;
      const on = all.filter((p) => Math.abs(p.x) < 3 && Math.abs(p.z) < 3);
      const lift = layout.turnLift(size, all);
      const need = layout.turnNeed(size, all);
      const turn = (p, a) => ({
        ...p,
        x: p.x * Math.cos(a) - p.z * Math.sin(a),
        z: p.x * Math.sin(a) + p.z * Math.cos(a),
      });
      // An angle within half a turn of 0
      const wrap = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
      const apart = (p, q) =>
        Math.abs(p.x - q.x) + Math.abs(p.y - q.y) + Math.abs(p.z - q.z);
      const Q = Math.PI / 2;
      // A first turn, and each turn after it asked for at `t` of the one
      // before: [angle, t]
      const CASES = {
        "before it turns": [[Q, 0.01], [Q]],
        "as it starts to turn": [[Q, 0.05], [Q]],
        "on the same way": [[Q, 0.4], [Q]],
        back: [[Q, 0.4], [-Q]],
        "half a turn more": [[-Q, 0.6], [Math.PI]],
        "near its end": [[Math.PI, 0.9], [Q]],
        // A held key: another quarter turn every tenth of a turn
        held: [[Q, 0.1], [Q, 0.1], [Q, 0.1], [Q, 0.1], [Q, 0.1], [Q, 0.1], [Q]],
      };
      const failures = [];
      Object.keys(CASES).forEach((name) => {
        const chain = CASES[name];
        let total = chain[0][0];
        let plan = motion.planTurn(total, lift, need);
        let from = on;
        let to = on.map((p) => turn(p, total));
        for (let i = 1; i < chain.length; i++) {
          const label = `${name} ${i}`;
          const t = chain[i - 1][1];
          const angle = chain[i][0];
          const body = motion.bodyAt(plan, t);
          const pose = from.map((p, k) => motion.turnAt(p, to[k], plan, t));
          const next = motion.planTurnOn(plan, t, angle, lift, need);
          total += angle;
          const nextTo = on.map((p) => turn(p, total));
          const nextFrom = pose.map((p) => ({ ...p, y: p.y - body.lift }));
          // The board and every piece on it take up where they are
          const start = motion.bodyAt(next, 0);
          if (Math.abs(start.lift - body.lift) > 1e-9) {
            failures.push(`${label}: the lift jumps`);
          }
          if (
            Math.abs(wrap(body.angle - plan.angle - angle + next.angle)) > 1e-9
          ) {
            failures.push(`${label}: the board jumps round`);
          }
          pose.forEach((p, k) => {
            const q = motion.turnAt(nextFrom[k], nextTo[k], next, 0);
            if (apart(p, q) > 1e-9 || Math.abs(p.yaw - q.yaw) > 1e-9) {
              failures.push(`${label}: ${p.id} jumps`);
            }
          });
          // At the pace it had, give or take a little, unless it must rise
          // further before it turns on: then it waits where it is
          const pace = (plan, t) =>
            (motion.bodyAt(plan, t + 1e-5).angle -
              motion.bodyAt(plan, t).angle) /
            1e-5;
          if (
            Math.abs(pace(next, 0) - (next.lead ? 0 : pace(plan, t))) > 0.05
          ) {
            failures.push(
              `${label}: from ${pace(plan, t)} a turn's time to ${pace(
                next,
                0
              )}`
            );
          }
          // Asked to go on the way it turns, it never turns back
          const onward =
            Math.sign(angle) === Math.sign(plan.angle) ||
            Math.abs(angle) === Math.PI;
          if (onward && Math.sign(next.angle) !== Math.sign(plan.angle)) {
            failures.push(`${label}: turns back`);
          }
          if (!(Math.abs(next.angle) <= 4 * Math.PI)) {
            failures.push(`${label}: turns ${next.angle}`);
          }
          let last = 0;
          // Up as high until it comes down at the end, clear of the frame
          for (let k = 0; k <= 200; k++) {
            const s = Math.min(1, (k + 0.37) / 200);
            const b = motion.bodyAt(next, s);
            if (onward && (b.angle - last) * Math.sign(next.angle) < -1e-9) {
              failures.push(`${label} t ${s}: turns back`);
            }
            last = b.angle;
            if (s < 0.85 && b.lift < body.lift - 1e-9) {
              failures.push(`${label} t ${s}: comes down early`);
            }
            const off = b.angle - next.angle;
            // As high as what it sweeps needs, at every moment
            if (b.lift < need(off) - 1e-9) {
              failures.push(
                `${label} t ${s}: lift ${b.lift} under ${need(off)}`
              );
            }
            const over = [
              [-3, -3],
              [3, -3],
              [3, 3],
              [-3, 3],
            ].some(
              ([x, z]) =>
                Math.max(
                  Math.abs(x * Math.cos(off) - z * Math.sin(off)),
                  Math.abs(x * Math.sin(off) + z * Math.cos(off))
                ) >
                3 + 1e-9
            );
            if (over && b.lift - BODY_THICKNESS < LIP) {
              failures.push(`${label} t ${s}: the body cuts the frame`);
            }
          }
          // It ends where the turns, each done in full, would
          nextFrom.forEach((p, k) => {
            if (
              apart(motion.turnAt(p, nextTo[k], next, 0.99999), nextTo[k]) >
              1e-3
            ) {
              failures.push(`${label}: ${p.id} ends away from its place`);
            }
            if (motion.turnAt(p, nextTo[k], next, 1) !== nextTo[k]) {
              failures.push(`${label}: t 1 isn't \`to\``);
            }
          });
          plan = next;
          from = nextFrom;
          to = nextTo;
        }
      });
      return failures;
    },
    [TURN_BOARD.toString()]
  );
  expect(failures).toEqual([]);
});

test("a turn always finds a plan, and one that can't be cleared says so", async ({
  page,
}) => {
  const result = await page.evaluate(
    async ([TURN_BOARD]) => {
      const { dimensions, layout, motion } = await window.app.$scene3d();
      const all = new Function(`return (${TURN_BOARD})`)()(dimensions);
      const size = 6;
      const lift = layout.turnLift(size, all);
      const need = layout.turnNeed(size, all);
      const Q = Math.PI / 2;
      const failures = [];
      let plans = 0;
      // Every turn, and every turn taken over from it every 1/40 of the way
      // by every other
      for (const first of [Q, -Q, Math.PI, -Math.PI])
        for (let k = 0; k < 40; k++)
          for (const angle of [Q, -Q, Math.PI]) {
            const t = k / 40;
            try {
              const plan = motion.planTurn(first, lift, need);
              motion.planTurnOn(plan, t, angle, lift, need);
              plans += 2;
            } catch (error) {
              failures.push(`${first} then ${angle} at ${t}: ${error.message}`);
            }
          }
      // A board that no lift can clear: no plan, said so
      let impossible = null;
      try {
        motion.planTurn(Q, lift, () => Infinity);
      } catch (error) {
        impossible = error.message;
      }
      return { failures, plans, impossible };
    },
    [TURN_BOARD.toString()]
  );
  expect(result.failures).toEqual([]);
  expect(result.plans).toBe(960);
  expect(result.impossible).toMatch(/no lead/);
});

test("a wall keeps its lean in the room through a quarter turn", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { dimensions, motion } = await window.app.$scene3d();
    const wall = {
      id: "w",
      color: 1,
      kind: "wall",
      x: 1.5,
      y: 0,
      z: 0.5,
      yaw: dimensions.WALL_YAW[1],
    };
    return [Math.PI / 2, -Math.PI / 2, Math.PI].map((angle) => {
      const to = {
        ...wall,
        x: wall.x * Math.cos(angle) - wall.z * Math.sin(angle),
        z: wall.x * Math.sin(angle) + wall.z * Math.cos(angle),
      };
      const plan = motion.planTurn(angle, 0.5);
      const yaws = [0.25, 0.5, 0.75].map(
        (t) => motion.turnAt(wall, to, plan, t).yaw
      );
      const angles = [0.25, 0.5, 0.75].map((t) => motion.bodyAt(plan, t).angle);
      return { angle, yaws, angles, start: wall.yaw };
    });
  });
  result.forEach(({ angle, yaws, angles, start }) => {
    yaws.forEach((yaw, i) => {
      // A quarter turn leaves the wall leaning the other way: it turns back
      // as the board turns, and so keeps its lean in the room. Half a turn
      // leaves it as it was: it turns with the board.
      const expected =
        Math.abs(angle) === Math.PI / 2 ? start : start - angles[i];
      expect(yaw, `${angle} ${i}`).toBeCloseTo(expected, 9);
    });
  });
});

// A full board for a flip, in the page: on every square a stack of
// `height(i, j)` pieces, all flats but its top, which is a flat, a wall or a
// capstone by `top(i, j)`
const FLIP_BOARD = (dimensions, size, height, top) => {
  const { FLAT_THICKNESS, WALL_YAW } = dimensions;
  const list = [];
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < size; j++) {
      const n = height(i, j);
      const color = ((i + j) % 2) + 1;
      for (let k = 0; k < n; k++) {
        const kind = k === n - 1 ? top(i, j) : "flat";
        list.push({
          id: `p${i}-${j}-${k}`,
          color,
          kind,
          x: i - (size - 1) / 2,
          y: k * FLAT_THICKNESS,
          z: j - (size - 1) / 2,
          yaw: kind === "wall" ? WALL_YAW[color] : 0,
        });
      }
    }
  }
  return list;
};

test("a flip moves every stack at once, on a slight arc, never through another", async ({
  page,
}) => {
  test.setTimeout(120000);
  const result = await page.evaluate(
    async ([GEOMETRY, FLIP_BOARD]) => {
      const { dimensions, motion } = await window.app.$scene3d();
      const { overlap, corners, meet } = new Function(`return (${GEOMETRY})`)()(
        dimensions
      );
      const board = new Function(`return (${FLIP_BOARD})`)();
      const { LIP, PIECE_HEIGHT } = dimensions;
      const tops = ["flat", "wall", "cap"];
      const BOARDS = {
        // Five flats on every square
        five: [8, () => 5, () => "flat"],
        // Singles, five-stacks and ten-stacks, topped by every kind
        mix: [
          8,
          (i, j) => [1, 5, 10][(i * 7 + j * 3) % 3],
          (i, j) => tops[(i + 2 * j) % 3],
        ],
        // A 6x6 game: a few short stacks and some empty squares
        game: [
          6,
          (i, j) => [0, 1, 0, 2, 1, 0, 3][(i * 5 + j * 3) % 7],
          (i, j) => tops[(i * j) % 3],
        ],
        // A 5x5 of tall stacks, with a centre row and column
        tall: [
          5,
          (i, j) => [12, 3, 20, 7][(i + 3 * j) % 4],
          (i, j) => tops[(2 * i + j) % 3],
        ],
      };
      // Each mirror, the line of a stack: across the direction of travel
      // (`w`, with the side a stack's path should bulge toward), or null
      // where paths may run straight, and the mirror's normal
      const MIRRORS = {
        // Across x = 0: a line is a row, and the lower half (+z, nearer the
        // viewer) bulges toward the lower edge, the upper half toward the
        // upper, the centre row toward the viewer
        horizontal: [(p) => ({ ...p, x: -p.x }), (p) => [p.z, 1], [1, 0]],
        // Across z = 0: the same with the axes swapped
        vertical: [(p) => ({ ...p, z: -p.z }), (p) => [p.x, 0], [0, 1]],
        // Across x = z
        diagonal: [
          (p) => ({ ...p, x: p.z, z: p.x }),
          null,
          [Math.SQRT1_2, -Math.SQRT1_2],
        ],
      };
      const failures = [];
      const durations = {};
      Object.keys(BOARDS).forEach((name) =>
        Object.keys(MIRRORS).forEach((mirrorName) => {
          const [size, height, top] = BOARDS[name];
          const label = `${size} ${name} ${mirrorName}`;
          const [mirror, lineOf, normal] = MIRRORS[mirrorName];
          const from = board(dimensions, size, height, top);
          const to = from.map(mirror);
          const movers = [];
          const still = [];
          from.forEach((p, i) => {
            if (p.x === to[i].x && p.z === to[i].z) still.push(p);
            else movers.push({ from: p, to: to[i] });
          });
          const plan = motion.planFlip(movers, still, 0, normal);
          durations[label] = plan.duration;
          if (
            !(plan.duration >= motion.TURN_DURATION) ||
            !(plan.duration <= motion.FLIP_DURATION_MAX)
          ) {
            failures.push(`${label}: lasts ${plan.duration}`);
          }
          // Stacks, by square: their pieces and their height
          const square = (p) => `${p.x},${p.z}`;
          const stacks = new Map();
          from.forEach((p) => {
            const key = square(p);
            const stack = stacks.get(key) || { pieces: [], height: 0 };
            stack.pieces.push(p);
            stack.height = Math.max(stack.height, p.y + PIECE_HEIGHT[p.kind]);
            stacks.set(key, stack);
          });
          const index = new Map(movers.map(({ from }, i) => [from.id, i]));
          const at = (p, t) =>
            index.has(p.id)
              ? motion.flipAt(p, movers[index.get(p.id)].to, plan, t)
              : p;
          // Every mover on its way from the first moment to the last
          movers.forEach(({ from, to }) => {
            const first = at(from, 0.002);
            const last = at(from, 0.998);
            if (first.x === from.x && first.z === from.z) {
              failures.push(`${label}: ${from.id} waits to start`);
            }
            if (Math.abs(last.x - to.x) + Math.abs(last.z - to.z) < 1e-12) {
              failures.push(`${label}: ${from.id} arrives early`);
            }
          });
          for (let k = 0; k <= 160; k++) {
            const t = Math.min(1, (k + 0.43) / 160);
            const boxes = [];
            stacks.forEach((stack, key) => {
              const placed = stack.pieces.map((p) => at(p, t));
              const base = placed[0];
              placed.forEach((q, i) => {
                const p = stack.pieces[i];
                if ((q.scale === undefined ? 1 : q.scale) !== 1) {
                  failures.push(`${label} t ${t}: ${q.id} scaled`);
                }
                if (
                  Math.abs(q.x - base.x) +
                    Math.abs(q.z - base.z) +
                    Math.abs(q.y - base.y - p.y) >
                  1e-9
                ) {
                  failures.push(`${label} t ${t}: ${q.id} leaves its stack`);
                }
                // Below the frame's lip, within the board's square
                if (
                  q.y < LIP &&
                  corners(q).some(
                    ([x, z]) => Math.max(Math.abs(x), Math.abs(z)) > size / 2
                  )
                ) {
                  failures.push(`${label} t ${t}: ${q.id} cuts the frame`);
                }
              });
              boxes.push({
                key,
                placed,
                y0: base.y,
                y1: base.y + stack.height,
                outline: corners({ kind: "flat", x: base.x, z: base.z }),
              });
              // Half-way, a stack that moves is off the straight line from
              // its square to the mirrored one, toward its side
              if (lineOf && t > 0.49 && t < 0.51) {
                const p = stack.pieces[0];
                const q = mirror(p);
                if (p.x !== q.x || p.z !== q.z) {
                  const [w, axis] = lineOf(p);
                  const off = axis ? base.z - p.z : base.x - p.x;
                  const side = w > 0 ? 1 : w < 0 ? -1 : 1;
                  if (!(off * side > 0.02)) {
                    failures.push(`${label}: ${key} bulges ${off}`);
                  }
                }
              }
            });
            for (let i = 0; i < boxes.length; i++) {
              for (let j = i + 1; j < boxes.length; j++) {
                const a = boxes[i];
                const b = boxes[j];
                // Where the bounds meet, piece by piece
                if (
                  a.y0 < b.y1 - 1e-9 &&
                  b.y0 < a.y1 - 1e-9 &&
                  overlap(a.outline, b.outline) &&
                  a.placed.some((p) => b.placed.some((q) => meet(p, q)))
                ) {
                  failures.push(`${label} t ${t}: ${a.key} meets ${b.key}`);
                }
              }
            }
          }
          movers.forEach(({ from, to }) => {
            if (motion.flipAt(from, to, plan, 1) !== to) {
              failures.push(`${label}: ${from.id} doesn't land on its target`);
            }
            const start = motion.flipAt(from, to, plan, 0);
            if (
              start.x !== from.x ||
              start.y !== from.y ||
              start.z !== from.z
            ) {
              failures.push(`${label}: t 0 isn't \`from\``);
            }
          });
        })
      );
      return {
        failures: failures.slice(0, 40),
        count: failures.length,
        durations,
      };
    },
    [GEOMETRY.toString(), FLIP_BOARD.toString()]
  );
  expect(result.failures).toEqual([]);
});

test("a flip of two stacks that overlap along their line still plans, and says so once", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { motion } = await window.app.$scene3d();
    // Two flats on one row, 0.3 apart: their footprints (0.5 across)
    // overlap along it, which no two squares' stacks do
    const flat = (id, x) => ({ id, color: 1, kind: "flat", x, y: 0, z: 0.5 });
    const a = flat("a", 0.15);
    const b = flat("b", 0.45);
    const movers = [
      { from: a, to: { ...a, x: -a.x } },
      { from: b, to: { ...b, x: -b.x } },
    ];
    const warn = console.warn;
    const warnings = [];
    console.warn = (...args) => warnings.push(args.join(" "));
    try {
      const plans = [
        motion.planFlip(movers, [], 6, [1, 0]),
        motion.planFlip(movers, [], 6, [1, 0]),
      ];
      return {
        warnings,
        plans: plans.map(({ duration, paths }) => ({
          duration,
          ids: [...paths.keys()].sort(),
          lifts: [...paths.values()].map((path) => path.lift),
        })),
      };
    } finally {
      console.warn = warn;
    }
  });
  expect(result.warnings).toHaveLength(1);
  expect(result.warnings[0]).toMatch(/overlap/);
  result.plans.forEach((plan) => {
    expect(plan.ids).toEqual(["a", "b"]);
    expect(Number.isFinite(plan.duration)).toBe(true);
    expect(plan.duration).toBeGreaterThan(0);
    plan.lifts.forEach((lift) => expect(Number.isFinite(lift)).toBe(true));
  });
});

test("an arc rises and lands", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { motion, dimensions } = await window.app.$scene3d();
    const piece = { id: "1f1", color: 1, kind: "flat", yaw: 0 };
    const from = { ...piece, square: "a1", x: -2, y: 0.2, z: 2 };
    const to = { ...piece, square: "c1", x: 0, y: 0, z: 2 };
    // A stack on b1, under the way: eleven flats, 2.0625 tall
    const stack = [];
    for (let i = 0; i < 11; i++) {
      stack.push({
        id: "2f" + (i + 1),
        color: 2,
        kind: "flat",
        square: "b1",
        x: -1,
        y: i * dimensions.FLAT_THICKNESS,
        z: 2,
        yaw: 0,
      });
    }
    const [bare] = motion.motionsFor([from], [to], { animate: true });
    const [over] = motion.motionsFor([from, ...stack], [to, ...stack], {
      animate: true,
    });
    // Half-way across (the curve it goes across on is not time itself)
    const half = (h) => {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 60; i++) {
        const mid = (lo + hi) / 2;
        if (motion.arcAt(from, to, h, mid).x < -1) lo = mid;
        else hi = mid;
      }
      return motion.arcAt(from, to, h, (lo + hi) / 2);
    };
    return {
      h: bare.h,
      floor: motion.ARC_FLOOR,
      top: 11 * dimensions.FLAT_THICKNESS,
      start: motion.arcAt(from, to, bare.h, 0),
      middle: half(bare.h),
      landed: motion.arcAt(from, to, bare.h, 1) === to,
      past: motion.arcAt(from, to, bare.h, 1.5) === to,
      apex: half(over.h).y,
    };
  });
  // Two squares: 0.35 + 0.15 a square
  expect(result.h).toBeCloseTo(0.65, 9);
  expect(result.start).toMatchObject({ x: -2, y: 0.2, z: 2, kind: "flat" });
  expect(result.landed).toBe(true);
  expect(result.past).toBe(true);
  expect(result.middle.x).toBeCloseTo(-1, 6);
  expect(result.middle.z).toBeCloseTo(2, 9);
  expect(result.middle.y).toBeGreaterThanOrEqual(0.2 + result.floor);
  // Over the stack by ARC_CLEARANCE
  expect(result.apex).toBeGreaterThanOrEqual(result.top + 0.2 - 1e-9);
});

const POSITION = '[Size "5"]\n\n1. a1 e5 2. c3 Sc4 3. Cd3 a2 4. d3< b2';

// The placements as the store has them, before and after `type` is
// dispatched with `payload`, without board animation
const across = (page, type, payload) =>
  page.evaluate(
    async ([type, payload]) => {
      const { layout } = await window.app.$scene3d();
      const { state, dispatch } = window.app.$store;
      const take = () =>
        layout.pieceTransforms({
          pieces: state.game.board.pieces,
          config: state.game.config,
          transform: [0, 0],
          showUnplayed: true,
          buried: "fade",
        });
      await dispatch("ui/SET_UI", ["animateBoard", false]);
      const before = take();
      await dispatch(type, payload);
      // Until the board has changed
      for (let i = 0; i < 100; i++) {
        if (JSON.stringify(take()) !== JSON.stringify(before)) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      const after = take();
      await dispatch("ui/SET_UI", ["animateBoard", true]);
      return { before, after };
    },
    [type, payload]
  );

// motionsFor's, by the square each piece ends on (or "reserve"), sorted
const motionsOf = (page, { before, after }, animate = true) =>
  page.evaluate(
    async ([before, after, animate]) => {
      const { motion } = await window.app.$scene3d();
      const where = new Map(after.map((p) => [p.id, p.square || "reserve"]));
      return motion
        .motionsFor(before, after, { animate })
        .map((m) => ({ ...m, square: where.get(m.id) }))
        .sort((a, b) => (a.square < b.square ? -1 : 1));
    },
    [before, after, animate]
  );

test("carried pieces land 90 ms apart", async ({ page }) => {
  await loadPTN(page, POSITION);
  const motions = await motionsOf(
    page,
    await across(page, "game/INSERT_PLY", "2c3<11")
  );
  expect(motions.map((m) => [m.square, m.kind, m.delay])).toEqual([
    ["a3", "arc", 0],
    ["b3", "arc", 0],
  ]);
  expect(motions[1].duration).toBeCloseTo(0.3, 6);
  expect(motions[0].duration).toBeCloseTo(0.39, 6);
});

test("a placement arcs in 0.3 s and a selection lifts", async ({ page }) => {
  await loadPTN(page, POSITION);
  const placed = await motionsOf(
    page,
    await across(page, "game/INSERT_PLY", "a3")
  );
  expect(placed.map((m) => [m.square, m.kind, m.delay])).toEqual([
    ["a3", "arc", 0],
  ]);
  expect(placed[0].duration).toBeCloseTo(0.3, 6);
  // Black's turn now: back to White's, and c3 taken in hand
  await page.evaluate(() => window.app.$store.dispatch("game/UNDO"));
  await expect
    .poll(() =>
      page.evaluate(() => window.app.$store.state.game.position.plyID)
    )
    .toBe(7);
  const held = await motionsOf(
    page,
    await across(page, "game/SELECT_SQUARE", { square: "c3" })
  );
  expect(held.map((m) => [m.square, m.kind, m.delay])).toEqual([
    ["c3", "lift", 0],
    ["c3", "lift", 0],
  ]);
  held.forEach((m) => expect(m.duration).toBeCloseTo(0.3, 6));
  await page.evaluate(() => window.app.$store.dispatch("game/CANCEL_MOVE"));
});

test("a flattened wall falls as the capstone lands", async ({ page }) => {
  await loadPTN(page, POSITION);
  const motions = await motionsOf(
    page,
    await across(page, "game/INSERT_PLY", "1c3+")
  );
  const { FLATTEN_TIME } = await page.evaluate(async () => {
    const { motion } = await window.app.$scene3d();
    return { FLATTEN_TIME: motion.FLATTEN_TIME };
  });
  expect(FLATTEN_TIME).toBe(0.11);
  expect(motions.map((m) => [m.square, m.kind])).toEqual([
    ["c4", "arc"],
    ["c4", "tip"],
  ]);
  const [cap, wall] = motions;
  expect(cap.delay).toBe(0);
  expect(cap.duration).toBeCloseTo(0.3, 6);
  expect(wall.delay).toBeCloseTo(0.3, 6);
  expect(wall.duration).toBeCloseTo(0.11, 6);
  // The capstone lands on the standing wall's top, and rides it down: on
  // its top all the way, never lower, though the top first rises a little
  const ride = await page.evaluate(async () => {
    const { motion, dimensions } = await window.app.$scene3d();
    const { FLAT_THICKNESS: t, FLAT_SIZE: s } = dimensions;
    const wallFrom = { id: "w", kind: "wall", x: 0, y: 0, z: 0, yaw: 0.7 };
    const wallTo = { id: "w", kind: "flat", x: 0, y: 0, z: 0, yaw: 0 };
    const capFrom = { id: "c", kind: "cap", x: 0, y: t, z: 1, yaw: 0 };
    const capTo = { id: "c", kind: "cap", x: 0, y: t, z: 0, yaw: 0 };
    const [cap, wall] = motion
      .motionsFor(
        [wallFrom, capFrom].map((p, i) => ({ ...p, square: ["c4", "c3"][i] })),
        [wallTo, capTo].map((p) => ({ ...p, square: "c4" })),
        { animate: true }
      )
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    const c = {
      ...cap,
      from: { ...capFrom, square: "c3" },
      to: { ...capTo, square: "c4" },
    };
    const w = {
      ...wall,
      from: { ...wallFrom, square: "c4" },
      to: { ...wallTo, square: "c4" },
    };
    const gaps = [];
    for (let k = 0; k <= 11; k++) {
      const e = cap.duration + (k * motion.FLATTEN_TIME) / 11;
      const top = (p) =>
        p.y +
        (p.kind === "cap"
          ? 0.5
          : motion.standingTop(
              p.stand !== undefined ? p.stand : p.kind === "wall" ? 1 : 0
            ));
      gaps.push(motion.placementAt(c, e).y - top(motion.placementAt(w, e)));
    }
    // How far the wall has lain down, every 1/20 of its fall
    const lain = [];
    for (let k = 0; k <= 20; k++) {
      const e = cap.duration + (k * motion.FLATTEN_TIME) / 20;
      const p = motion.placementAt(w, e);
      lain.push(
        p.stand === undefined ? (p.kind === "flat" ? 1 : 0) : 1 - p.stand
      );
    }
    return {
      perch: cap.perch,
      landed: motion.placementAt(c, cap.duration).y,
      end: motion.placementAt(c, motion.motionEnd(c) + 1e-9) === c.to,
      gaps,
      lain,
      s,
      t,
    };
  });
  expect(ride.perch).toBeCloseTo(ride.s - ride.t, 9);
  expect(ride.landed).toBeCloseTo(ride.s, 9);
  expect(ride.end).toBe(true);
  ride.gaps.forEach((gap) => expect(Math.abs(gap)).toBeLessThan(1e-9));
  // Driven down: turning at once, then faster and faster, into the board
  // at its fastest ((t + t²) / 2, not easing out as a piece set down does)
  expect(ride.lain[0]).toBe(0);
  expect(ride.lain[20]).toBe(1);
  ride.lain.forEach((x, k) =>
    expect(x).toBeCloseTo((k / 20 + (k / 20) ** 2) / 2, 9)
  );
  // The wall turns over on its base: standing, half-way, lying
  const tip = await page.evaluate(async () => {
    const { motion } = await window.app.$scene3d();
    const from = { id: "w", kind: "wall", x: 0, y: 0, z: 0, yaw: 0.7 };
    const to = { id: "w", kind: "flat", x: 0, y: 0, z: 0, yaw: 0 };
    const half = motion.tipAt(from, to, 0.5);
    return {
      start: motion.tipAt(from, to, 0),
      half: { stand: half.stand, y: half.y },
      end: motion.tipAt(from, to, 1) === to,
    };
  });
  expect(tip.start).toMatchObject({ kind: "wall", stand: 1, yaw: 0.7 });
  expect(tip.half.stand).toBeGreaterThan(0);
  expect(tip.half.stand).toBeLessThan(1);
  expect(tip.half.y).toBe(0);
  expect(tip.end).toBe(true);
});

// A wall flattened as it lands, set askew (stacking): it lands standing at
// the yaw layout gives a wall there, its askew turn and all, so it turns
// only as it falls, not round and back as it lands
test("a wall flattened in the air lands standing at its askew wall's yaw", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { motion, dimensions } = await window.app.$scene3d();
    const { FLAT_THICKNESS: t, WALL_YAW } = dimensions;
    const askew = { dx: 0.01, dz: -0.02, yaw: 0.05 };
    const wallFrom = {
      id: "w",
      color: 1,
      kind: "wall",
      square: "c3",
      x: 0,
      y: 0,
      z: 1,
      yaw: WALL_YAW[1] - 0.03,
    };
    const wallTo = {
      id: "w",
      color: 1,
      kind: "flat",
      square: "c4",
      x: askew.dx,
      y: 0,
      z: askew.dz,
      yaw: askew.yaw,
      askew,
    };
    const capFrom = { id: "c", color: 2, kind: "cap", square: "c5", x: 0 };
    const capTo = { id: "c", color: 2, kind: "cap", square: "c4", x: 0 };
    const wall = motion
      .motionsFor(
        [wallFrom, { ...capFrom, y: 0, z: -1, yaw: 0 }],
        [wallTo, { ...capTo, y: t, z: 0, yaw: 0 }],
        { animate: true }
      )
      .find((m) => m.id === "w");
    return {
      kind: wall.kind,
      stood: wall.stood && wall.stood.yaw,
      expected: WALL_YAW[1] + askew.yaw,
    };
  });
  expect(result.kind).toBe("arc");
  expect(result.stood).toBeCloseTo(result.expected, 12);
});

// Buried Pieces: Mini. A capstone lands on a wall over a stack too tall to
// keep its bottom flat, which goes into the square's mini pile as the stack
// comes down a flat: the wall comes down with its stack, standing on the
// flat under it all the way, before the capstone lands on its real top and
// rides it down; the capstone's arc is no higher for the burial. Undone,
// the wall goes up with its stack as it stands up, never sinking into it.
// So too a wall that stays a wall on such a stack.
test("a flattened wall on a stack that buries its bottom piece comes down with its stack", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { motion, dimensions } = await window.app.$scene3d();
    const { FLAT_THICKNESS: t, PIECE_HEIGHT } = dimensions;
    const at = (square, p) => ({ ...p, square, x: 0, z: 0, yaw: 0 });
    const flat = (id, y) => at("c4", { id, kind: "flat", y });
    // Where the bottom flat goes: the square's mini pile, beside the stack
    const pile = { x: 0.35, y: 0, z: 0.35, mini: true, scale: 0.2 };
    const wall = (y) => at("c4", { id: "w", kind: "wall", y, yaw: 0.7 });
    const capOn = (y) => at("c4", { id: "c", kind: "cap", y });
    const capOff = { ...at("c3", { id: "c", kind: "cap", y: t }), z: 1 };
    const topOf = (p) =>
      p.y +
      (p.kind === "cap"
        ? PIECE_HEIGHT.cap
        : motion.standingTop(
            p.stand !== undefined ? p.stand : p.kind === "wall" ? 1 : 0
          )) *
        (p.scale === undefined ? 1 : p.scale);
    // The motions from `shown` to `targets` (each given its `from` and `to`),
    // by id, with where each piece is every 5 ms of them, from 0 to the end
    // of the last
    const run = (shown, targets) => {
      const of = (list, id) => list.find((p) => p.id === id);
      const motions = motion
        .motionsFor(shown, targets, { animate: true })
        .map((m) => ({ ...m, from: of(shown, m.id), to: of(targets, m.id) }));
      const byId = Object.fromEntries(motions.map((m) => [m.id, m]));
      const end = Math.max(...motions.map(motion.motionEnd));
      const still = Object.fromEntries(targets.map((p) => [p.id, p]));
      const frames = [];
      for (let e = 0; e <= end + 0.005; e += 0.005) {
        const frame = { e };
        targets.forEach(({ id }) => {
          frame[id] = byId[id] ? motion.placementAt(byId[id], e) : still[id];
        });
        frames.push(frame);
      }
      return { byId, frames, end };
    };
    // Where the wall's base is off the top of the flat under it, by frame
    const gaps = ({ frames }) =>
      frames
        .map((f) => [f.e, f.w.y - topOf(f.f2)])
        .filter(([, gap]) => Math.abs(gap) > 1e-6)
        .map(([e, gap]) => `${e.toFixed(3)}: ${gap.toFixed(4)}`);
    const before = [flat("f1", 0), flat("f2", t), wall(2 * t), capOff];
    const after = [
      { ...flat("f1", 0), ...pile },
      flat("f2", 0),
      { ...wall(t), kind: "flat", yaw: 0 },
      capOn(2 * t),
    ];
    const smash = run(before, after);
    const { c: cap } = smash.byId;
    const lands = cap.delay + cap.duration;
    // On the wall's top from landing to the end
    const ride = smash.frames
      .filter((f) => f.e >= lands)
      .map((f) => [f.e, f.c.y - topOf(f.w)])
      .filter(([, gap]) => Math.abs(gap) > 1e-9)
      .map(([e, gap]) => `${e.toFixed(3)}: ${gap.toFixed(4)}`);
    const peak = ({ frames }) => Math.max(...frames.map((f) => f.c.y));
    // The same move with nothing buried: the stack stays as it is
    const plain = run(before, [
      flat("f1", 0),
      flat("f2", t),
      { ...wall(2 * t), kind: "flat", yaw: 0 },
      capOn(3 * t),
    ]);
    const undo = run(after, before);
    // A wall that stays a wall on the stack as it comes down, and goes up
    const standing = run(
      [flat("f1", 0), flat("f2", t), wall(2 * t)],
      [{ ...flat("f1", 0), ...pile }, flat("f2", 0), wall(t)]
    );
    const standingUndo = run(
      [{ ...flat("f1", 0), ...pile }, flat("f2", 0), wall(t)],
      [flat("f1", 0), flat("f2", t), wall(2 * t)]
    );
    return {
      lands,
      kinds: Object.values(smash.byId)
        .map((m) => [m.id, m.kind])
        .sort(),
      smash: gaps(smash),
      ride,
      peak: peak(smash),
      plainPeak: peak(plain),
      undo: gaps(undo),
      standing: gaps(standing),
      standingUndo: gaps(standingUndo),
    };
  });
  expect(result.kinds).toEqual([
    ["c", "arc"],
    ["f1", "lift"],
    ["f2", "lift"],
    ["w", "tip"],
  ]);
  expect(result.smash).toEqual([]);
  expect(result.ride).toEqual([]);
  expect(result.peak).toBeLessThanOrEqual(result.plainPeak + 0.01);
  expect(result.undo).toEqual([]);
  expect(result.standing).toEqual([]);
  expect(result.standingUndo).toEqual([]);
});

// The same smash taken over: played, called back (PREV) 0.1 s on, before
// the buried flat has left the stack, and played again (NEXT) soon after,
// before the freed flat has come out of the pile; and the other way round.
// The wall comes down or goes up with its stack whatever moves it, the
// capstone lands on its real top, and its arc is no higher for the burial.
// Without a burial nothing changes: no motion follows its stack's clock.
test("a flattened wall on a burying stack keeps to its stack through a take-over", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { motion, dimensions } = await window.app.$scene3d();
    const { FLAT_THICKNESS: t, PIECE_HEIGHT } = dimensions;
    const at = (square, p) => ({ ...p, square, x: 0, z: 0, yaw: 0 });
    const flat = (id, y) => at("c4", { id, kind: "flat", y });
    const pile = { x: 0.35, y: 0, z: 0.35, mini: true, scale: 0.2 };
    const wall = (y) => at("c4", { id: "w", kind: "wall", y, yaw: 0.7 });
    const capOn = (y) => at("c4", { id: "c", kind: "cap", y });
    const capOff = { ...at("c3", { id: "c", kind: "cap", y: t }), z: 1 };
    const topOf = (p) =>
      p.y +
      (p.kind === "cap"
        ? PIECE_HEIGHT.cap
        : motion.standingTop(
            p.stand !== undefined ? p.stand : p.kind === "wall" ? 1 : 0
          )) *
        (p.scale === undefined ? 1 : p.scale);
    const before = [flat("f1", 0), flat("f2", t), wall(2 * t), capOff];
    const after = [
      { ...flat("f1", 0), ...pile },
      flat("f2", 0),
      { ...wall(t), kind: "flat", yaw: 0 },
      capOn(2 * t),
    ];
    // The same move with nothing buried
    const plain = [
      flat("f1", 0),
      flat("f2", t),
      { ...wall(2 * t), kind: "flat", yaw: 0 },
      capOn(3 * t),
    ];
    // The motions from stages[0] at rest to each next stage, the k-th
    // starting at times[k], each taking over from the last as scene.js's
    // startMotions does (a piece whose place is unchanged goes on with its
    // motion; one under way carries its speed and that motion, `prior`):
    // every batch made, and each piece every 5 ms until all are done
    const takeOver = (stages, times) => {
      const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      let running = new Map();
      let targets = new Map(stages[0].map((p) => [p.id, p]));
      const drawnAt = (now) => {
        const drawn = new Map();
        targets.forEach((p, id) => {
          const run = running.get(id);
          const e = run && now - run.start;
          drawn.set(
            id,
            run && e < motion.motionEnd(run.m)
              ? motion.placementAt(run.m, e)
              : p
          );
        });
        return drawn;
      };
      const batches = [];
      const frames = [];
      let now = 0;
      const sampleUntil = (until) => {
        for (; now <= until + 1e-9; now += 0.005) {
          frames.push({ e: now, ...Object.fromEntries(drawnAt(now)) });
        }
      };
      stages.slice(1).forEach((stage, k) => {
        const start = times[k];
        sampleUntil(start - 1e-6);
        const drawn = drawnAt(start);
        const next = new Map(stage.map((p) => [p.id, p]));
        const keep = new Map();
        running.forEach((run, id) => {
          const e = start - run.start;
          if (
            same(next.get(id), targets.get(id)) &&
            e < motion.motionEnd(run.m)
          ) {
            keep.set(id, { ...run.m, elapsed: e });
          }
        });
        const withSpeed = (id) => {
          const p = drawn.get(id);
          const run = running.get(id);
          if (!run || keep.has(id)) return p;
          const e = start - run.start;
          const waits = run.m.prior ? 0 : run.m.delay || 0;
          if (e - 1e-3 <= waits || e >= motion.motionEnd(run.m)) return p;
          const a = motion.placementAt(run.m, e - 1e-3);
          return {
            ...p,
            velocity: [
              (p.x - a.x) / 1e-3,
              (p.y - a.y) / 1e-3,
              (p.z - a.z) / 1e-3,
            ],
            prior: { ...run.m, elapsed: e },
          };
        };
        const fresh = motion.motionsFor(
          stage.map((p) => withSpeed(p.id)),
          stage,
          { animate: true, keep }
        );
        batches.push({ start, motions: fresh });
        const kept = new Map();
        running.forEach((run, id) => keep.has(id) && kept.set(id, run));
        running = kept;
        fresh.forEach((m) => {
          running.set(m.id, {
            m: { ...m, from: drawn.get(m.id), to: next.get(m.id) },
            start,
          });
        });
        targets = next;
      });
      let end = 0;
      running.forEach((run) => {
        end = Math.max(end, run.start + motion.motionEnd(run.m));
      });
      sampleUntil(end + 0.005);
      return { batches, frames };
    };
    const off = (list) =>
      list
        .filter(([, gap]) => Math.abs(gap) > 1e-6)
        .map(([e, gap]) => `${e.toFixed(3)}: ${gap.toFixed(4)}`);
    const check = (stages, plainStages, times) => {
      const run = takeOver(stages, times);
      const last = run.batches[run.batches.length - 1];
      const cap = last.motions.find((m) => m.id === "c");
      // From the capstone's landing on the wall, if it lands on it
      const lands =
        cap && cap.perch ? last.start + cap.delay + cap.duration : Infinity;
      const peak = ({ frames }) => Math.max(...frames.map((f) => f.c.y));
      const plainRun = takeOver(plainStages, times);
      return {
        gaps: off(run.frames.map((f) => [f.e, f.w.y - topOf(f.f2)])),
        ride: off(
          run.frames
            .filter((f) => f.e >= lands - 1e-9)
            .map((f) => [f.e, f.c.y - topOf(f.w)])
        ),
        lands: lands < Infinity,
        peak: peak(run),
        plainPeak: peak(plainRun),
        // Every motion of the take-over without a burial, as made
        plain: plainRun.batches,
      };
    };
    const results = {};
    for (const d of [0.05, 0.1, 0.15, 0.25]) {
      results[`PREV, NEXT +${d}`] = check(
        [before, after, before, after],
        [before, plain, before, plain],
        [0, 0.1, 0.1 + d]
      );
      results[`NEXT, PREV +${d}`] = check(
        [after, before, after, before],
        [plain, before, plain, before],
        [0, 0.1, 0.1 + d]
      );
    }
    return results;
  });
  Object.entries(result).forEach(([name, r]) => {
    expect(r.gaps, name).toEqual([]);
    expect(r.ride, name).toEqual([]);
    expect(r.lands, name).toBe(name.startsWith("PREV"));
    expect(r.peak, name).toBeLessThanOrEqual(r.plainPeak + 0.01);
    // Nothing buried: no motion goes on its stack's clock
    r.plain.forEach(({ motions }) => {
      motions.forEach((m) => expect(m.sink, `${name} ${m.id}`).toBeFalsy());
    });
  });
});

// The tester's game (6 × 6): 4b2>121* takes the capstone onto e2's wall
const SMASH_TPS =
  '[Size "6"]\n[TPS "2,2,1,x,1,2/1,2,x,121212,1S,2/x2,1S,221,1,x/x,2S,x2,12C,1/x,11121C,2,x,121212S,x/x,2,2,1,x,1 1 32"]';
const SMASH = ["game/INSERT_PLY", "4b2>121*"];
// For each of `runs` ({ stages: indices into `stages`, times }), the
// motions from the first stage at rest to each next one, the k-th starting
// at times[k - 1], each taking over from the last as scene.js's
// startMotions does, under the scene's ceiling, sampled every 2 ms until
// all are done. Gives, for the capstone that ends on `square` and the piece
// under it there: the capstone's peak and its fastest speed, and from its
// landing there (if its last motion takes it there) to the end, the most
// it is above that piece's top (`over`) and inside it (`into`); and each
// run's first batch's motions, as made
const smashRuns = (page, stages, runs, square) =>
  page.evaluate(
    async ([stages, runs, square, metrics]) => {
      const { motion, layout, lights } = await window.app.$scene3d();
      const STEP = 0.002;
      const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      const ceiling =
        lights.shadowCeilings(
          layout.boardLayout(metrics, { size: stages[0].size })
        ).key - 0.05;
      const ending = stages.map((stage) =>
        stage.pieces
          .filter((p) => p.square === square)
          .sort((a, b) => a.y - b.y)
      );
      const last = ending.find((list) => list.some((p) => p.kind === "cap"));
      const capId = last[last.length - 1].id;
      const wallId = last[last.length - 2].id;
      const topOf = (p) =>
        p.y +
        motion.standingTop(
          p.stand !== undefined ? p.stand : p.kind === "wall" ? 1 : 0
        ) *
          (p.scale === undefined ? 1 : p.scale);
      return runs.map(({ stages: order, times }) => {
        let running = new Map();
        let targets = new Map(stages[order[0]].pieces.map((p) => [p.id, p]));
        const drawnAt = (now, id) => {
          const run = running.get(id);
          return run && now - run.start < motion.motionEnd(run.m)
            ? motion.placementAt(run.m, now - run.start)
            : targets.get(id);
        };
        const batches = [];
        let lands = Infinity;
        order.slice(1).forEach((index, k) => {
          const start = k === 0 ? 0 : times[k - 1];
          const next = new Map(stages[index].pieces.map((p) => [p.id, p]));
          const keep = new Map();
          running.forEach((run, id) => {
            const e = start - run.start;
            if (
              next.has(id) &&
              same(next.get(id), targets.get(id)) &&
              e < motion.motionEnd(run.m)
            ) {
              keep.set(id, { ...run.m, elapsed: e });
            }
          });
          const withSpeed = (id) => {
            const p = drawnAt(start, id);
            const run = running.get(id);
            if (!run || keep.has(id)) return p;
            const e = start - run.start;
            const waits = run.m.prior ? 0 : run.m.delay || 0;
            if (e - 1e-3 <= waits || e >= motion.motionEnd(run.m)) return p;
            const a = motion.placementAt(run.m, e - 1e-3);
            return {
              ...p,
              velocity: [
                (p.x - a.x) / 1e-3,
                (p.y - a.y) / 1e-3,
                (p.z - a.z) / 1e-3,
              ],
              prior: { ...run.m, elapsed: e },
            };
          };
          const drawn = new Map(
            [...next.keys()]
              .filter((id) => targets.has(id))
              .map((id) => [id, withSpeed(id)])
          );
          const fresh = motion.motionsFor(
            [...drawn.values()],
            stages[index].pieces,
            { animate: true, ceiling, keep }
          );
          batches.push(fresh);
          const kept = new Map();
          running.forEach((run, id) => keep.has(id) && kept.set(id, run));
          running = kept;
          fresh.forEach((m) => {
            if (keep.has(m.id)) return;
            running.set(m.id, {
              m: { ...m, from: drawn.get(m.id), to: next.get(m.id) },
              start,
            });
          });
          targets = next;
          const cap = fresh.find((m) => m.id === capId);
          lands =
            cap && next.get(capId).square === square
              ? start + cap.delay + cap.duration
              : Infinity;
        });
        let end = 0;
        running.forEach((run) => {
          end = Math.max(end, run.start + motion.motionEnd(run.m));
        });
        let peak = -Infinity;
        let speed = 0;
        let over = 0;
        let into = 0;
        let before = null;
        for (let k = 0; k * STEP <= end + STEP; k++) {
          const now = k * STEP;
          const cap = drawnAt(now, capId);
          peak = Math.max(peak, cap.y);
          if (before) {
            speed = Math.max(
              speed,
              Math.hypot(cap.x - before.x, cap.y - before.y, cap.z - before.z) /
                STEP
            );
          }
          before = cap;
          if (now >= lands - 1e-9) {
            const gap = cap.y - topOf(drawnAt(now, wallId));
            over = Math.max(over, gap);
            into = Math.max(into, -gap);
          }
        }
        return {
          peak,
          speed,
          lands: lands < Infinity,
          over,
          into,
          first: batches[0],
        };
      });
    },
    [stages, runs, square, motionMetrics(stages[0].size, false)]
  );

// A capstone flattening a wall that is still part-way stood up (the move
// called back and played again, or played and called back, soon after):
// in every Buried Pieces mode it goes no faster than half again the plain
// moves from rest, from its landing rides the wall's top down, and arcs no
// higher than the plain moves or the same take-over with a flat where the
// wall is, by more than the standing wall's height over the flat's (its
// perch). (A take-over arcs higher than a move from rest even with no
// wall: the plain moves' own peak alone is too low a bound.)
test("a capstone flattening a wall part-way stood up arcs as from rest and rides its top", async ({
  page,
}) => {
  const delays = [];
  for (let k = 1; k <= 15; k++) delays.push(Math.round(k * 20) / 1000);
  const sequences = [
    { stages: [0, 1], times: [] },
    { stages: [1, 0], times: [] },
    ...delays.flatMap((d) => [
      { stages: [1, 0, 1], times: [d] },
      { stages: [0, 1, 0], times: [d] },
    ]),
  ];
  const perch = await page.evaluate(async () => {
    const { PIECE_HEIGHT } = (await window.app.$scene3d()).dimensions;
    return PIECE_HEIGHT.wall - PIECE_HEIGHT.flat;
  });
  const found = [];
  for (const buried of ["fade", "full", "mini"]) {
    // 0: before the move, 1: after it
    const stages = await stagesOf(page, [SMASH_TPS, SMASH], buried);
    const [smash, undo, ...runs] = await smashRuns(
      page,
      stages,
      sequences,
      "e2"
    );
    // The same with e2's wall a flat
    const flats = (
      await smashRuns(
        page,
        await stagesOf(
          page,
          [SMASH_TPS.replace("121212S", "121212"), SMASH],
          buried
        ),
        sequences,
        "e2"
      )
    ).slice(2);
    expect(smash.lands, buried).toBe(true);
    const peak = Math.max(smash.peak, undo.peak);
    const speed = Math.max(smash.speed, undo.speed);
    runs.forEach((run, i) => {
      const name = `${buried} ${i % 2 ? "NEXT, PREV" : "PREV, NEXT"} +${
        delays[Math.floor(i / 2)]
      }`;
      const high = Math.max(peak, flats[i].peak + perch);
      const say = (what) =>
        found.push(
          `${name}: ${what} (peak ${run.peak.toFixed(3)} of ${high.toFixed(
            3
          )}, speed ${run.speed.toFixed(1)} of ${speed.toFixed(
            1
          )}, over ${run.over.toFixed(4)}, into ${run.into.toFixed(4)})`
        );
      if (run.peak > high + 0.05) say("too high");
      if (run.speed > speed * 1.5) say("too fast");
      if (run.over > 0.005) say("above the wall");
      if (run.into > 0.005) say("into the wall");
      if (i % 2 === 0 && !run.lands) say("never lands");
    });
  }
  expect(found).toEqual([]);
});

// The same move from rest, as made before a part-way stood wall was
// planned for: each motion's id, kind, delay, duration, arch, perch, by
// Buried Pieces mode
const SMASH_FROM_REST = {
  fade: [
    '{"id":"1c1","delay":0,"kind":"arc","duration":0.48,"perch":0.3125,"lead":1.6,"h":0.7999999999999999}',
    '{"id":"1f4","delay":0,"kind":"arc","duration":0.3,"h":0.5}',
    '{"id":"1f5","delay":0,"kind":"arc","duration":0.39,"lead":1.3,"h":0.6499999999999999}',
    '{"id":"2f3","delay":0,"kind":"arc","duration":0.39,"lead":1.3,"h":0.6499999999999999}',
    '{"id":"2f7","delay":0.48,"kind":"tip","duration":0.11,"flatten":true}',
  ],
  full: [
    '{"id":"1c1","delay":0,"kind":"arc","duration":0.48,"perch":0.3125,"lead":1.6,"h":0.7999999999999999}',
    '{"id":"1f4","delay":0,"kind":"arc","duration":0.3,"h":0.5}',
    '{"id":"1f5","delay":0,"kind":"arc","duration":0.39,"lead":1.3,"h":0.6499999999999999}',
    '{"id":"2f3","delay":0,"kind":"arc","duration":0.39,"lead":1.3,"h":0.6499999999999999}',
    '{"id":"2f7","delay":0.48,"kind":"tip","duration":0.11,"flatten":true}',
  ],
  mini: [
    '{"id":"1c1","delay":0,"kind":"arc","duration":0.48,"perch":0.3125,"lead":1.6,"h":0.7999999999999999}',
    '{"id":"1f4","delay":0,"kind":"arc","duration":0.3,"h":0.5}',
    '{"id":"1f5","delay":0,"kind":"arc","duration":0.39,"lead":1.3,"h":0.6499999999999999}',
    '{"id":"1f6","delay":0,"kind":"lift","duration":0.15,"tuck":true}',
    '{"id":"1f7","delay":0.15,"kind":"lift","duration":0.15}',
    '{"id":"1f8","delay":0.15,"kind":"lift","duration":0.15}',
    '{"id":"2f3","delay":0,"kind":"arc","duration":0.39,"lead":1.3,"h":0.6499999999999999}',
    '{"id":"2f5","delay":0.15,"kind":"lift","duration":0.15}',
    '{"id":"2f6","delay":0.15,"kind":"lift","duration":0.15}',
    '{"id":"2f7","delay":0.48,"kind":"tip","duration":0.11,"sink":{"delay":0.15,"duration":0.15},"flatten":true}',
  ],
};
test("a capstone flattening a standing wall from rest moves as it did", async ({
  page,
}) => {
  const made = {};
  for (const buried of ["fade", "full", "mini"]) {
    const stages = await stagesOf(page, [SMASH_TPS, SMASH], buried);
    const [{ first }] = await smashRuns(
      page,
      stages,
      [{ stages: [0, 1], times: [] }],
      "e2"
    );
    made[buried] = first.map((m) => JSON.stringify(m)).sort();
  }
  expect(made).toEqual(SMASH_FROM_REST);
});

test("a move mid-flight goes on from where the piece is", async ({ page }) => {
  await loadPTN(page, POSITION);
  const { before, after } = await across(page, "game/INSERT_PLY", "a3");
  const result = await page.evaluate(
    async ([before, after]) => {
      const { motion } = await window.app.$scene3d();
      const [first] = motion.motionsFor(before, after, { animate: true });
      const from = before.find((p) => p.id === first.id);
      const to = after.find((p) => p.id === first.id);
      const mid = motion.arcAt(from, to, first.h, 0.5);
      // Called back to the reserve half-way there
      const shown = before.map((p) => (p.id === first.id ? mid : p));
      const [back] = motion.motionsFor(shown, before, { animate: true });
      const start = motion.arcAt(mid, from, back.h, 0);
      // Sent on to where it was going after all, from the air: still an arc
      // from where it is, not a slide within "its" square
      const [on] = motion.motionsFor([mid], [to], { animate: true });
      return {
        back,
        on,
        id: first.id,
        mid: [mid.x, mid.y, mid.z],
        start: [start.x, start.y, start.z],
        risen: mid.y > Math.max(from.y, to.y),
      };
    },
    [before, after]
  );
  expect(result.risen).toBe(true);
  expect(result.back).toMatchObject({ id: result.id, kind: "arc", delay: 0 });
  expect(result.back.duration).toBeCloseTo(0.3, 6);
  result.start.forEach((v, i) => expect(v).toBeCloseTo(result.mid[i], 9));
  expect(result.on).toMatchObject({ id: result.id, kind: "arc", delay: 0 });
});

test("without animation nothing moves", async ({ page }) => {
  await loadPTN(page, POSITION);
  const change = await across(page, "game/INSERT_PLY", "2c3<11");
  expect(await motionsOf(page, change, false)).toEqual([]);
  // And nothing moves where nothing has changed
  expect(
    await motionsOf(page, { ...change, before: change.after }, true)
  ).toEqual([]);
});

// A piece in the air placed anew a hair off where it was going (Disorder
// changed: motion.nudgeOf) moves over evenly on the way, from then or from
// when it sets off, so that no frame's step is more than its own path's
// that frame and the shift spread evenly over the frames it has left; it
// doesn't move over before it sets off, and lands on its new place when it
// would have. One already down is not nudged.
test("a piece nudged in the air moves over evenly and lands on time", async ({
  page,
}) => {
  await loadPTN(page, POSITION);
  const change = await across(page, "game/INSERT_PLY", "2c3<11");
  const result = await page.evaluate(async ({ before, after }) => {
    const { motion } = await window.app.$scene3d();
    const from = new Map(before.map((p) => [p.id, p]));
    const to = new Map(after.map((p) => [p.id, p]));
    const arcs = motion
      .motionsFor(before, after, { animate: true })
      .filter((m) => m.kind === "arc")
      .map((m) => ({ ...m, from: from.get(m.id), to: to.get(m.id) }));
    const runs = [...arcs, ...arcs.map((run) => ({ ...run, delay: 0.1 }))];
    const DT = 0.005;
    const out = [];
    let checked = 0;
    runs.forEach((run) => {
      const end = motion.motionEnd(run);
      const delay = run.delay || 0;
      const moved = {
        ...run.to,
        x: run.to.x + 0.03,
        z: run.to.z - 0.02,
        yaw: (run.to.yaw || 0) + 0.07,
      };
      const label = `${run.id} (delay ${delay})`;
      [end, end + 0.003].forEach((at) => {
        if (motion.nudgeOf(run, moved, at) !== null) {
          out.push(`${label}: nudged ${at - end} s after it landed`);
        }
      });
      [0, delay / 2, delay + 0.05, end * 0.5, end - 0.004, end - 0.001]
        .filter((at) => at < end)
        .forEach((at) => {
          const nudged = motion.nudgeOf(run, moved, at);
          const label2 = `${label} at ${at.toFixed(3)}`;
          if (!nudged) {
            out.push(`${label2}: not nudged`);
            return;
          }
          if (
            motion.motionEnd(nudged) !== end ||
            motion.placementAt(nudged, end) !== moved
          ) {
            out.push(`${label2}: doesn't land on its place on time`);
          }
          const left = end - Math.max(at, delay);
          const most = {
            way: (Math.hypot(0.03, 0.02) * DT) / left,
            yaw: (0.07 * DT) / left,
          };
          let last = [
            motion.placementAt(run, at),
            motion.placementAt(nudged, at),
          ];
          for (let t = at + DT; t < end + DT; t += DT) {
            const now = [
              motion.placementAt(run, t),
              motion.placementAt(nudged, t),
            ];
            const [plain, shifted] = [0, 1].map((i) => ({
              way: Math.hypot(now[i].x - last[i].x, now[i].z - last[i].z),
              yaw: Math.abs((now[i].yaw || 0) - (last[i].yaw || 0)),
            }));
            checked++;
            ["way", "yaw"].forEach((key) => {
              if (shifted[key] > plain[key] + most[key] + 1e-9) {
                out.push(
                  `${label2}: steps ${shifted[key]} ${key} at ${t.toFixed(
                    3
                  )} (its path ${plain[key]}, most ${most[key]})`
                );
              }
            });
            if (
              t < delay &&
              (now[1].x !== now[0].x ||
                now[1].z !== now[0].z ||
                (now[1].yaw || 0) !== (now[0].yaw || 0))
            ) {
              out.push(`${label2}: moves over at ${t} before it sets off`);
            }
            last = now;
          }
        });
    });
    return {
      failures: [...new Set(out)].slice(0, 20),
      runs: runs.length,
      checked,
    };
  }, change);
  expect(result.failures).toEqual([]);
  expect(result.runs).toBe(4);
  expect(result.checked).toBeGreaterThan(200);
});

test("a flip is never shorter than a turn or longer than its cap", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { motion } = await window.app.$scene3d();
    const piece = (id, x, z) => ({ id, kind: "flat", x, y: 0, z, yaw: 0 });
    // One piece crossing a 6x6 board, and one hopping to the next square
    const far = { from: piece("a", -2.5, 0.5), to: piece("a", 2.5, 0.5) };
    const near = { from: piece("b", -0.5, 0.5), to: piece("b", 0.5, 0.5) };
    const plans = {
      far: motion.planFlip([far], [], 0, [1, 0]),
      near: motion.planFlip([near], [], 0, [1, 0]),
      none: motion.planFlip([], [], 0, [1, 0]),
    };
    const landed = (mover, plan) => {
      const half = motion.flipAt(mover.from, mover.to, plan, 0.5);
      return {
        end: motion.flipAt(mover.from, mover.to, plan, 1) === mover.to,
        // Half-way through the time played, it is on its way
        moving: half.x > mover.from.x && half.x < mover.to.x,
        // Alone on its line, it has nothing to rise over
        low: [0.1, 0.3, 0.5, 0.7, 0.9].every(
          (t) => motion.flipAt(mover.from, mover.to, plan, t).y === 0
        ),
      };
    };
    return {
      turn: motion.TURN_DURATION,
      cap: motion.FLIP_DURATION_MAX,
      far: { duration: plans.far.duration, ...landed(far, plans.far) },
      near: { duration: plans.near.duration, ...landed(near, plans.near) },
      none: plans.none.duration,
    };
  });
  for (const name of ["far", "near"]) {
    expect(result[name].duration, name).toBeGreaterThanOrEqual(result.turn);
    expect(result[name].duration, name).toBeLessThanOrEqual(result.cap);
    expect(result[name].end, name).toBe(true);
    expect(result[name].moving, name).toBe(true);
    expect(result[name].low, name).toBe(true);
  }
  expect(result.none).toBe(0);
});

// Nothing solid passes through anything. The placements after each of
// `steps` (a PTN to load, or [type, payload] to dispatch), with Buried
// Pieces `buried`, on the board as the store has it, reserve shown, beside
// the board or, `vertical`, under it: `vertical` true for the panel joined
// to the board, or "between" for the large coordinates' line between them
// (the frame, motionMetrics's gap, lying there)
const stagesOf = async (
  page,
  steps,
  buried = "full",
  vertical = false,
  stacking = 0
) => {
  const take = () =>
    page.evaluate(
      async ([buried, vertical, stacking, gaps]) => {
        const { layout } = await window.app.$scene3d();
        const { state } = window.app.$store;
        const size = state.game.config.size;
        const reserveGap = vertical === "between" ? gaps[size] : 0;
        return {
          size,
          ...(vertical ? { vertical } : {}),
          pieces: layout.pieceTransforms({
            pieces: state.game.board.pieces,
            config: state.game.config,
            transform: [0, 0],
            showUnplayed: true,
            buried,
            vertical: Boolean(vertical),
            ...(reserveGap ? { reserveGap } : {}),
            ...(stacking ? { stacking } : {}),
          }),
        };
      },
      [buried, vertical, stacking, BETWEEN_GAPS]
    );
  const stages = [];
  for (const step of steps) {
    if (typeof step === "string") {
      await loadPTN(page, step);
    } else {
      const before = JSON.stringify(await take());
      await page.evaluate(
        ([type, payload]) => window.app.$store.dispatch(type, payload),
        step
      );
      await expect
        .poll(async () => JSON.stringify(await take()) !== before)
        .toBe(true);
    }
    // A move made by taps called back: its pieces land together
    // (BoardScene's `together`)
    const together = Array.isArray(step) && step[0] === "game/CANCEL_MOVE";
    stages.push({ ...(await take()), ...(together ? { together } : {}) });
  }
  return stages;
};

// The board laid out as board-3d.spec's buildScene lays one out (the reserve
// beside it), or, `vertical`, as a portrait screen lays one out, its panel
// under it as deep as the one beside a board is wide (RESERVE_DEPTH
// squares): the metrics the motion tests take the key lamp's ceiling from
const MOTION_METRICS = {
  space: { width: 800, height: 500 },
  origin: { x: 400, y: 250 },
  width: 465,
  height: 395.2,
  cols: [0, 360, 105],
  rows: [0, 35.2, 360, 0, 0],
  em: 15.75,
};
// With the large coordinates in the vertical layout, their line (1.5 em)
// lies between the board and the panel (measure()'s reserveGap): in
// squares, for each size
const BETWEEN_PX = 1.5 * 15.75;
const BETWEEN_GAPS = Object.fromEntries(
  [3, 4, 5, 6, 7, 8].map((size) => [size, BETWEEN_PX / (360 / size)])
);
// The panel's depth under the board, in squares: the width of the one
// beside the 6x6 board of MOTION_METRICS (105 px by its 60 px squares)
const RESERVE_DEPTH = MOTION_METRICS.cols[2] / (MOTION_METRICS.cols[1] / 6);
const motionMetrics = (size, vertical) =>
  vertical
    ? {
        space: { width: 390, height: 700 },
        origin: { x: 195, y: 350 },
        width: 360,
        // (the gap's row too, between the board's and the panel's, with
        // the large coordinates between them)
        height:
          395.2 +
          (vertical === "between" ? BETWEEN_PX : 0) +
          (RESERVE_DEPTH * 360) / size,
        cols: [0, 360, 0],
        rows: [0, 35.2, 360, (RESERVE_DEPTH * 360) / size, 0],
        em: 15.75,
        ...(vertical === "between" ? { reserveGap: BETWEEN_PX } : {}),
      }
    : MOTION_METRICS;

// Where two solid things overlap as the motions from each stage to the
// next play, the next starting `times[i]` s after the first (one stage
// after another at once by default): every moving piece's box (its kind's
// real size, its footprint turned by its yaw and as far as it stands),
// sampled every 5 ms of the whole run, delays included, against every other
// piece's at that instant, moving or still, the mini piles and the
// reserve's piles too. Boxes that only touch do not count: an overlap must
// be deeper than 0.005 along every axis. Gives the first instant of each
// overlapping pair, and each arc the planner held under the scene's ceiling
// (`capped`), which may not have cleared what it passes.
const collisions = (page, stages, times = []) =>
  page.evaluate(
    async ([stages, times, metrics, gaps]) => {
      const { motion, dimensions, layout, lights } =
        await window.app.$scene3d();
      const {
        FLAT_RADIUS,
        FLAT_SIZE,
        FLAT_THICKNESS,
        PIECE_HEIGHT,
        LIP,
        FRAME_DEPTH,
      } = dimensions;
      const BETWEEN_GAPS = gaps;
      const STEP = 0.005;
      const DEPTH = 0.005;
      const scaleOf = (p) => (p.scale === undefined ? 1 : p.scale);
      const heightOf = (p) => {
        if (p.kind === "cap") return PIECE_HEIGHT.cap * scaleOf(p);
        const stand =
          p.stand !== undefined ? p.stand : p.kind === "wall" ? 1 : 0;
        const a = (stand * Math.PI) / 2;
        return (
          ((FLAT_THICKNESS - 2 * FLAT_RADIUS) * Math.cos(a) +
            (FLAT_SIZE - 2 * FLAT_RADIUS) * Math.sin(a) +
            2 * FLAT_RADIUS) *
          scaleOf(p)
        );
      };
      // A capstone's disc, or a flat's footprint stood on its edge as far
      // as it stands, then turned by its yaw
      const boxOf = (p) => {
        const k = scaleOf(p);
        let hx = (FLAT_SIZE / 2) * k;
        let hz = hx;
        if (p.kind !== "cap") {
          const stand =
            p.stand !== undefined ? p.stand : p.kind === "wall" ? 1 : 0;
          const a = (stand * Math.PI) / 2;
          const across =
            (FLAT_SIZE * Math.cos(a) + FLAT_THICKNESS * Math.sin(a)) / 2;
          const c = Math.abs(Math.cos(p.yaw || 0));
          const s = Math.abs(Math.sin(p.yaw || 0));
          hx = (across * c + (FLAT_SIZE / 2) * s) * k;
          hz = (across * s + (FLAT_SIZE / 2) * c) * k;
        }
        return [p.x - hx, p.x + hx, p.y, p.y + heightOf(p), p.z - hz, p.z + hz];
      };
      const depthOf = (a, b) =>
        Math.min(
          Math.min(a[1], b[1]) - Math.max(a[0], b[0]),
          Math.min(a[3], b[3]) - Math.max(a[2], b[2]),
          Math.min(a[5], b[5]) - Math.max(a[4], b[4])
        );
      const placementAt = (m, elapsed) => {
        if (motion.placementAt) return motion.placementAt(m, elapsed);
        const t = (elapsed - m.delay) / m.duration;
        if (t <= 0) return m.from;
        if (t >= 1) return m.to;
        if (m.kind === "arc") return motion.arcAt(m.from, m.to, m.h, t);
        return (m.kind === "tip" ? motion.tipAt : motion.liftAt)(
          m.from,
          m.to,
          t
        );
      };
      const endOf = (m) =>
        motion.motionEnd ? motion.motionEnd(m) : m.delay + m.duration;
      // The scene's ceiling for each stage's board (scene.js): the key
      // lamp's shadow near plane, less 0.05, for the board laid out as
      // motionMetrics lays it out
      const ceilingOf = (s) =>
        lights.shadowCeilings(
          layout.boardLayout(metrics[s], { size: stages[s].size })
        ).key - 0.05;
      const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

      // Each piece's motion, { m, start }, by id
      let running = new Map();
      let targets = new Map(stages[0].pieces.map((p) => [p.id, p]));
      const drawnAt = (now) => {
        const drawn = new Map();
        targets.forEach((p, id) => {
          const run = running.get(id);
          drawn.set(id, run ? placementAt(run.m, now - run.start) : p);
        });
        return drawn;
      };
      const found = new Map();
      let now = 0;
      for (let s = 1; s < stages.length; s++) {
        const start = s === 1 ? 0 : times[s - 2] || 0;
        now = start;
        const drawn = drawnAt(start);
        const next = new Map(stages[s].pieces.map((p) => [p.id, p]));
        const keep = new Map();
        running.forEach((run, id) => {
          if (
            next.has(id) &&
            same(next.get(id), targets.get(id)) &&
            start - run.start < endOf(run.m)
          ) {
            keep.set(id, { ...run.m, elapsed: start - run.start });
          }
        });
        // A piece whose motion this one takes over from goes on at the
        // speed it had, with that motion as far as it had gone, as the
        // scene gives it (scene.js's velocityOf and startMotions)
        const withSpeed = (id) => {
          const p = drawn.get(id);
          const run = running.get(id);
          if (!run || keep.has(id)) return p;
          const elapsed = start - run.start;
          const waits = run.m.prior ? 0 : run.m.delay || 0;
          if (elapsed - 1e-3 <= waits) return p;
          if (elapsed >= endOf(run.m)) return p;
          const a = placementAt(run.m, elapsed - 1e-3);
          return {
            ...p,
            velocity: [
              (p.x - a.x) / 1e-3,
              (p.y - a.y) / 1e-3,
              (p.z - a.z) / 1e-3,
            ],
            prior: { ...run.m, elapsed },
          };
        };
        const fresh = motion.motionsFor(
          [...next.keys()].filter((id) => drawn.has(id)).map(withSpeed),
          stages[s].pieces,
          {
            animate: true,
            ceiling: ceilingOf(s),
            keep,
            together: Boolean(stages[s].together),
          }
        );
        // An arc held under the ceiling may not clear what it passes
        fresh.forEach((m) => {
          if (m.capped) {
            found.set(
              `${m.id} capped`,
              `${m.id} capped at h ${m.h.toFixed(3)}`
            );
          }
        });
        const kept = new Map();
        running.forEach((run, id) => keep.has(id) && kept.set(id, run));
        running = kept;
        fresh.forEach((m) => {
          if (keep.has(m.id)) return;
          running.set(m.id, {
            m: { ...m, from: drawn.get(m.id), to: next.get(m.id) },
            start,
          });
        });
        targets = next;
        // Until the next stage, or the end of every motion
        let end = start;
        running.forEach(
          (run) => (end = Math.max(end, run.start + endOf(run.m)))
        );
        const until = s + 1 < stages.length ? times[s - 1] || start : end;
        for (let k = Math.round(start / STEP); k * STEP <= until + 1e-9; k++) {
          const t = k * STEP;
          const moving = [];
          running.forEach((run, id) => {
            if (t - run.start < endOf(run.m)) moving.push(id);
          });
          if (!moving.length) continue;
          const shown = drawnAt(t);
          const boxes = new Map();
          shown.forEach((p, id) => boxes.set(id, boxOf(p)));
          // The frame between the board and the panel, still, with the
          // large coordinates on it
          if (stages[s].vertical === "between") {
            const half = stages[s].size / 2;
            boxes.set("the frame between", [
              -half,
              half,
              -FRAME_DEPTH,
              LIP,
              half,
              half + BETWEEN_GAPS[stages[s].size],
            ]);
          }
          const checked = new Set();
          moving.forEach((a) => {
            checked.add(a);
            boxes.forEach((box, b) => {
              if (checked.has(b)) return;
              const depth = depthOf(boxes.get(a), box);
              const pair = [a, b].sort().join(" × ");
              if (depth > DEPTH && !found.has(pair)) {
                found.set(
                  pair,
                  `${pair} at ${t.toFixed(3)} s, ${depth.toFixed(3)} deep`
                );
              }
            });
          });
        }
      }
      return [...found.values()];
    },
    [
      stages,
      times,
      stages.map((stage) => motionMetrics(stage.size, stage.vertical)),
      BETWEEN_GAPS,
    ]
  );

const NEXT = ["game/NEXT", { half: false, times: 1 }];
const PREV = ["game/PREV", { half: false, times: 1 }];
const tap = (square) => ["game/SELECT_SQUARE", { square }];
const SEVEN = '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/1,2121212,x4 1 10"]';
const FIFTEEN = '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x2,212121212121211,x3 1 10"]';
const CASES = [
  // 1, and 2 with mini piles
  ...["full", "mini"].flatMap((buried) => [
    [
      `a flat onto an adjacent 7-stack (${buried})`,
      [SEVEN, ["game/INSERT_PLY", "a1>"]],
      [],
      buried,
    ],
    [
      `the top of a 15-stack to an empty neighbour (${buried})`,
      [FIFTEEN, ["game/INSERT_PLY", "c1<"]],
      [],
      buried,
    ],
    [
      `back again (${buried})`,
      [FIFTEEN, ["game/INSERT_PLY", "c1<"], PREV],
      [],
      buried,
    ],
  ]),
  // 2: a Mini stack carried whole toward its own pile, from the board
  ...[1, 4, 8].map((n) => {
    const stack = [...Array(6 + n)]
      .map((_, i) => ((6 + n - 1 - i) % 2 ? "2" : "1"))
      .join("");
    return [
      `a Mini stack with ${n} buried carried whole toward its pile`,
      [
        `[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x2,${stack},x3 1 10"]`,
        ["game/INSERT_PLY", "6c1>"],
      ],
      [],
      "mini",
    ];
  }),
  // Stacks taller than the shadows' ceiling on small boards (1.85 on 3x3,
  // 2.48 on 4x4): carried off one past another stack, and onto one
  ...[
    [3, "2121212121"],
    [4, "21212121212121"],
  ].flatMap(([size, tall]) => {
    const empty = Array(size - 1).fill(`x${size}`);
    const row = (cells) =>
      `[Size "${size}"]\n[TPS "${[...empty, cells].join("/")} 1 10"]`;
    const rest = size > 3 ? `,x${size - 3}` : "";
    return [
      [
        `off a ${tall.length}-stack on ${size}x${size}, past another`,
        [row(`${tall},12,x${rest}`), ["game/INSERT_PLY", "2a1>11"]],
      ],
      [
        `onto a ${tall.length}-stack on ${size}x${size}, past another`,
        [row(`${tall},12,21${rest}`), ["game/INSERT_PLY", "2c1<11"]],
      ],
    ];
  }),
  // 3
  [
    "a reserve arc past tall columns at either end and over one mid-path",
    [
      '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x,1111111111,x,2222222222,x,2222222222 1 10"]',
      ["game/INSERT_PLY", "a1"],
    ],
  ],
  // 4
  [
    "a spread of 5 as 3, 1, 1",
    [
      '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/1212121,x5 1 10"]',
      ["game/INSERT_PLY", "5a1>311"],
    ],
  ],
  [
    "a spread over a tall column",
    [
      '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/21,2121212121,x4 1 10"]',
      ["game/INSERT_PLY", "2a1>11"],
    ],
  ],
  // 5
  [
    "player 2's reserve piece past player 1's full piles, and back",
    ['[Size "6"]\n\n1. a1 f6', ["game/INSERT_PLY", "f1"], PREV],
  ],
  // 6
  ["a capstone flattening a wall", [POSITION, ["game/INSERT_PLY", "1c3+"]]],
  // 7
  [
    "a spread called back half-way",
    [POSITION, ["game/INSERT_PLY", "2c3<11"], PREV],
    [0.15],
  ],
  [
    "a capstone flattening a wall still in flight",
    [
      '[Size "5"]\n\n1. a1 e5 2. Cc3',
      '[Size "5"]\n\n1. a1 e5 2. Cc3 Sc4',
      '[Size "5"]\n\n1. a1 e5 2. Cc3 Sc4 3. c3+',
    ],
    [0.15],
  ],
  // A hand of four moving on by a tap: three slide, one is set down
  [
    "a stack in hand moving on to an empty square",
    ['[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x,2121,x4 1 10"]', tap("b1"), tap("c1")],
  ],
  [
    "a stack in hand moving on to a 5-stack",
    [
      '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x,2121,12121,x3 1 10"]',
      tap("b1"),
      tap("c1"),
    ],
  ],
  [
    "a stack in hand moving off a 5-stack to an empty square",
    [
      '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x,212121121,x4 1 10"]',
      tap("b1"),
      tap("b1"),
      tap("b1"),
      tap("c1"),
    ],
  ],
  // Where the way the slide leads tells: a stack ten high
  [
    "a stack in hand moving on to a 10-stack",
    [
      '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x,2121,2121212121,x3 1 10"]',
      tap("b1"),
      tap("c1"),
    ],
  ],
  [
    "a stack in hand moving off a 10-stack to an empty square",
    [
      '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x,1212121212121,x4 1 10"]',
      tap("b1"),
      tap("b1"),
      tap("b1"),
      tap("b1"),
      tap("c1"),
    ],
  ],
  // A tap on a tall stack, and on a low square beyond it before the hand
  // has got there: the hand goes on from where it is, over the tall stack
  // and the piece settling on it, not through them
  [
    "a stack in hand sent on past a tall stack before it gets there",
    [
      '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x,2121,2121212121,x3 1 10"]',
      tap("b1"),
      tap("c1"),
      tap("d1"),
    ],
    [0.4, 0.5],
  ],
  [
    "a stack in hand sent on past a tall stack a moment later",
    [
      '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x,2121,2121212121,x3 1 10"]',
      tap("b1"),
      tap("c1"),
      tap("d1"),
    ],
    [0.4, 0.55],
  ],
  // Sent on soon after its last tap, while the piece it is setting down on
  // the tall stack is still rising onto it: the hand rises clear of that
  // piece too, not just of the stack (to an empty square, and to a 4-stack)
  ...["x3", "1212,x2"].flatMap((beyond) =>
    [0.01, 0.02, 0.03, 0.05, 0.08].map((gap) => [
      `a stack in hand sent on past a tall stack ${gap} s after${
        beyond === "x3" ? "" : ", onto a 4-stack"
      }`,
      [
        `[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x,2121,2121212121,${beyond} 1 10"]`,
        tap("b1"),
        tap("c1"),
        tap("d1"),
      ],
      [0.4, 0.4 + gap],
    ])
  ),
  // The whole stack in hand, its ten buried pieces in a mini pile on its
  // right as high as the hand's base, moving on to the right, over the pile
  [
    "a stack in hand moving on past its own mini pile of 10",
    [
      '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x,2121212121212121,x4 1 10"]',
      tap("b1"),
      tap("c1"),
    ],
    [],
    "mini",
  ],
  // A hand of three moved over a tall stack and on, then called back: the
  // pieces return together, over the stack
  [
    "a stack in hand called back from two squares away",
    [
      '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x,121,2121212121,x3 1 10"]',
      tap("b1"),
      tap("c1"),
      tap("d1"),
      ["game/CANCEL_MOVE"],
    ],
  ],
  // 8
  [
    "a stack in hand, dropped by taps beside and over neighbours",
    [
      '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x,1212121212,2121,x,2121212121,x 1 10"]',
      tap("c1"),
      tap("d1"),
      tap("e1"),
      tap("e1"),
      tap("f1"),
    ],
  ],
];
// In the vertical layout, the reserve under the board: placements from each
// player's full piles to the far row and to the near row, on 6x6 and on 8x8,
// from both rows of piles, 8 flats high; an undo back to the reserve; a move past
// the piles and back
const VERTICAL_CASES = [6, 8].flatMap((size) => {
  const empty = Array(size).fill(`x${size}`).join("/");
  const last = "abcdefgh"[size - 1];
  // a1: Black's flat under White's, the rest of the board empty
  const nearRow = [...Array(size - 1).fill(`x${size}`), `21,x${size - 1}`].join(
    "/"
  );
  return [
    [
      `${size}x${size}: a stack spread along the near row, past the piles, and undone`,
      [
        `[Size "${size}"]\n[TPS "${nearRow} 1 10"]`,
        ["game/INSERT_PLY", "2a1>11"],
        PREV,
      ],
    ],
  ].concat(
    [1, 2].flatMap((player) => [
      [
        `${size}x${size}: player ${player}'s flat to the far row`,
        [
          `[Size "${size}"]\n[TPS "${empty} ${player} 2"]`,
          ["game/INSERT_PLY", `${last}${size}`],
        ],
      ],
      [
        `${size}x${size}: player ${player}'s flat to the near row`,
        [
          `[Size "${size}"]\n[TPS "${empty} ${player} 2"]`,
          ["game/INSERT_PLY", "a1"],
        ],
      ],
      [
        `${size}x${size}: player ${player}'s capstone to the near row, and undone`,
        [
          `[Size "${size}"]\n[TPS "${empty} ${player} 2"]`,
          ["game/INSERT_PLY", `C${last}1`],
          PREV,
        ],
      ],
    ])
  );
});
for (const [name, steps, times = [], buried = "full", vertical = false] of [
  ...CASES,
  ...VERTICAL_CASES.map(([name, steps]) => [
    `${name} (vertical)`,
    steps,
    [],
    "full",
    true,
  ]),
  ...VERTICAL_CASES.map(([name, steps]) => [
    `${name} (vertical, large coordinates between)`,
    steps,
    [],
    "full",
    "between",
  ]),
]) {
  test(`nothing passes through anything: ${name}`, async ({ page }) => {
    const stages = await stagesOf(page, steps, buried, vertical);
    // Each stage at once after the last unless timed: run them in pairs
    const found = [];
    if (times.length) {
      found.push(...(await collisions(page, stages, times)));
    } else {
      for (let i = 1; i < stages.length; i++) {
        found.push(...(await collisions(page, [stages[i - 1], stages[i]])));
      }
    }
    expect(found).toEqual([]);
  });
}

// The same, with every played piece askew on its stack (stacking 1): the
// planner clears each piece's box as it sits; and each motion ends when
// it does with the pieces sitting squarely, so every landing keeps its time
// (and its sound)
const motionEnds = (page, before, after, size, vertical) =>
  page.evaluate(
    async ([before, after, metrics, size]) => {
      const { layout, motion, lights } = await window.app.$scene3d();
      const ceiling =
        lights.shadowCeilings(layout.boardLayout(metrics, { size })).key - 0.05;
      const ends = {};
      motion
        .motionsFor(before, after, { animate: true, ceiling })
        .forEach((m) => {
          ends[m.id] = `${m.kind} ${motion.motionEnd(m).toFixed(6)}`;
        });
      return ends;
    },
    [before, after, motionMetrics(size, vertical), size]
  );
for (const [name, steps, times = [], buried = "full", vertical = false] of [
  ...CASES,
  ...VERTICAL_CASES.map(([name, steps]) => [
    `${name} (vertical)`,
    steps,
    [],
    "full",
    true,
  ]),
  ...VERTICAL_CASES.map(([name, steps]) => [
    `${name} (vertical, large coordinates between)`,
    steps,
    [],
    "full",
    "between",
  ]),
]) {
  test(`nothing passes through anything at stacking 1: ${name}`, async ({
    page,
  }) => {
    const stages = await stagesOf(page, steps, buried, vertical, 1);
    expect(stages.some((stage) => stage.pieces.some((p) => p.askew))).toBe(
      true
    );
    const found = [];
    if (times.length) {
      found.push(...(await collisions(page, stages, times)));
    } else {
      for (let i = 1; i < stages.length; i++) {
        found.push(...(await collisions(page, [stages[i - 1], stages[i]])));
      }
    }
    expect(found).toEqual([]);
    const square = await stagesOf(page, steps, buried, vertical);
    for (let i = 1; i < stages.length; i++) {
      const size = stages[i].size;
      expect(
        await motionEnds(
          page,
          stages[i - 1].pieces,
          stages[i].pieces,
          size,
          vertical
        ),
        `${name}: stage ${i}`
      ).toEqual(
        await motionEnds(
          page,
          square[i - 1].pieces,
          square[i].pieces,
          size,
          vertical
        )
      );
    }
  });
}

// Random boards for the flip tests: `count` boards from the seed `seed`,
// sizes 5 to 8 in turn, each square empty or holding a stack of up to
// size + 3 pieces (every other board, size + 12: tall stacks, with mini
// piles), topped by a flat, a wall or a capstone. As the store's
// board.pieces: { id: { color, type, square, x, y, z, isCapstone,
// isStanding, isImmovable, isSelected } }.
const RANDOM_BOARDS = (seed, count) => {
  const random = () =>
    (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const boards = [];
  for (let b = 0; b < count; b++) {
    const size = 5 + (b % 4);
    const most = size + (b % 2 ? 12 : 3);
    const pieces = {};
    const counts = { 1: { f: 0, c: 0 }, 2: { f: 0, c: 0 } };
    for (let x = 0; x < size; x++) {
      for (let y = 0; y < size; y++) {
        if (random() < 0.3) continue;
        const height = 1 + Math.floor(random() ** 2 * most);
        const top = random();
        for (let z = 0; z < height; z++) {
          const color = random() < 0.5 ? 1 : 2;
          const last = z === height - 1;
          const cap = last && top < 0.15 && counts[color].c < 2;
          const wall = last && !cap && top < 0.4;
          const type = cap ? "c" : "f";
          const id = `${color}${type}${++counts[color][type]}`;
          pieces[id] = {
            color,
            type: cap ? "cap" : "flat",
            square: "abcdefgh"[x] + (y + 1),
            x,
            y,
            z,
            isCapstone: cap,
            isStanding: wall,
            isImmovable: z < height - size,
            isSelected: false,
          };
        }
      }
    }
    boards.push({
      pieces,
      config: {
        size,
        pieceCounts: { 1: { flat: 80, cap: 2 }, 2: { flat: 80, cap: 2 } },
      },
    });
  }
  return boards;
};

// Every flip of a game's board and of 8 random ones (sizes 5 to 8, tall
// stacks among them), and the one flip of boards with tall stacks only on
// its mirror line, with Buried Pieces Fade, Full and Mini, at Stacking 0,
// 0.1, 0.5 and 1: every piece of one stack keeps to one path (planFlip's),
// no piece meets one of another stack, nor a mini pile its neighbours, nor
// one of its own stack going another way, by more than 0.005 on the way;
// nothing on the mirror line moves, and would go straight if it moved by a
// hair; no stack rises over the board's stacks' tops and clearances
// together, over a rise of a half (and planFlip never says it lifted for
// less); the flip lasts at most FLIP_DURATION_MAX; and every piece leaves
// from where it rests and lands on its place. A turning board lifts as high
// at Stacking 0 as at 1, the reserve sitting squarely.
test("a flip moves each stack as one, clear of the rest, at any stacking, with any buried pieces", async ({
  page,
}) => {
  test.setTimeout(240000);
  await loadPTN(
    page,
    '[Size "5"]\n[TPS "2121212,12121212121212121,12121,x2/x,1S,x,2C,x/x,1C,2121S,x2/2S,x,2,1,x/x,2212,x3 1 12"]'
  );
  const result = await page.evaluate(async (RANDOM) => {
    const { layout, motion, stacking, dimensions } =
      await window.app.$scene3d();
    const { CAP_DIAMETER, FLAT_SIZE, FLAT_THICKNESS, PIECE_HEIGHT } =
      dimensions;
    const { state } = window.app.$store;
    const boards = [
      {
        name: "game",
        pieces: state.game.board.pieces,
        config: state.game.config,
        showUnplayed: true,
      },
      ...new Function(`return (${RANDOM})`)()(7, 8).map((board, i) => ({
        ...board,
        name: `random ${i} (${board.config.size}x${board.config.size})`,
        showUnplayed: false,
      })),
    ];
    // For each flip, boards whose stacks are all on its mirror line, each
    // taller than the board (so with mini piles): no piece crosses it, and
    // none should move
    const FLIPS = [
      [0, 1],
      [1, 1],
      [2, 1],
      [3, 1],
    ];
    FLIPS.forEach((to) =>
      [5, 6].forEach((size) => {
        const config = {
          size,
          pieceCounts: { 1: { flat: 99, cap: 2 }, 2: { flat: 99, cap: 2 } },
        };
        const one = {};
        for (let x = 0; x < size; x++) {
          for (let y = 0; y < size; y++) {
            one[`${x},${y}`] = {
              color: 1,
              type: "flat",
              square: "abcdefgh"[x] + (y + 1),
              x,
              y,
              z: 0,
              isCapstone: false,
              isStanding: false,
              isImmovable: false,
              isSelected: false,
            };
          }
        }
        const at = (transform) =>
          new Map(
            layout
              .pieceTransforms({
                pieces: one,
                config,
                transform,
                showUnplayed: false,
              })
              .map((p) => [p.id, p])
          );
        const [a, b] = [at([0, 0]), at(to)];
        const line = [...a.keys()].filter(
          (key) =>
            a.get(key).x === b.get(key).x && a.get(key).z === b.get(key).z
        );
        if (!line.length) return;
        const pieces = {};
        const counts = { 1: { f: 0, c: 0 }, 2: { f: 0, c: 0 } };
        line.forEach((key, i) => {
          const [x, y] = key.split(",").map(Number);
          const height = size + 1 + ((i * 5) % 8);
          for (let z = 0; z < height; z++) {
            const color = ((z * 7 + i) % 3) % 2 ? 2 : 1;
            const last = z === height - 1;
            const cap = last && i % 3 === 1 && counts[color].c < 2;
            const wall = last && i % 3 === 2;
            const type = cap ? "c" : "f";
            const id = `${color}${type}${++counts[color][type]}`;
            pieces[id] = {
              ...one[key],
              color,
              type: cap ? "cap" : "flat",
              z,
              isCapstone: cap,
              isStanding: wall,
              isImmovable: z < height - size,
            };
          }
        });
        boards.push({
          name: `line ${to} (${size}x${size})`,
          pieces,
          config,
          showUnplayed: false,
          only: to,
        });
      })
    );
    const scaleOf = (p) => (p.scale === undefined ? 1 : p.scale);
    // [width, depth, height] before its scale
    const SIZES = {
      flat: [FLAT_SIZE, FLAT_SIZE, FLAT_THICKNESS],
      wall: [FLAT_THICKNESS, FLAT_SIZE, FLAT_SIZE],
      cap: [CAP_DIAMETER, CAP_DIAMETER, PIECE_HEIGHT.cap],
    };
    // Its footprint's corners, as three.js turns a yaw about y (a
    // capstone's disc as the square round it, which no yaw turns), and its
    // height, at its scale
    const shapeOf = (p) => {
      const k = scaleOf(p);
      const [w, d, h] = SIZES[p.kind].map((v) => v * k);
      const yaw = p.kind === "cap" ? 0 : p.yaw || 0;
      const c = Math.cos(yaw);
      const s = Math.sin(yaw);
      const corners = [
        [-w / 2, -d / 2],
        [w / 2, -d / 2],
        [w / 2, d / 2],
        [-w / 2, d / 2],
      ].map(([u, v]) => [p.x + u * c + v * s, p.z - u * s + v * c]);
      const xs = corners.map(([x]) => x);
      const zs = corners.map(([, z]) => z);
      return {
        y0: p.y,
        y1: p.y + h,
        corners,
        box: [
          Math.min(...xs),
          Math.max(...xs),
          Math.min(...zs),
          Math.max(...zs),
        ],
      };
    };
    // How deep two shapes reach into each other: the least overlap along
    // every axis that could part them (0 if one does)
    const depth = (a, b) => {
      let least = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
      if (least <= 0) return 0;
      for (const shape of [a.corners, b.corners]) {
        for (let i = 0; i < 4; i++) {
          const [x0, z0] = shape[i];
          const [x1, z1] = shape[(i + 1) % 4];
          const length = Math.hypot(z0 - z1, x1 - x0);
          const axis = [(z0 - z1) / length, (x1 - x0) / length];
          const project = (points) =>
            points.map(([x, z]) => x * axis[0] + z * axis[1]);
          const pa = project(a.corners);
          const pb = project(b.corners);
          least = Math.min(
            least,
            Math.min(Math.max(...pa), Math.max(...pb)) -
              Math.max(Math.min(...pa), Math.min(...pb))
          );
          if (least <= 0) return 0;
        }
      }
      return least;
    };
    const SLACK = 0.005;
    const out = [];
    let flips = 0;
    let checked = 0;
    let highest = 0;
    const lifts = [];
    // (planFlip says when it lifts a stack for less than its least rise)
    const warn = console.warn;
    console.warn = (...args) => out.push(`warned: ${args.join(" ")}`);
    try {
      boards.forEach((board) =>
        [0, 0.1, 0.5, 1].forEach((amount) =>
          ["fade", "full", "mini"].forEach((buried) => {
            const size = board.config.size;
            const place = (transform) =>
              layout.pieceTransforms({
                pieces: board.pieces,
                config: board.config,
                transform,
                showUnplayed: board.showUnplayed,
                buried,
                stacking: amount,
              });
            if (board.name === "game") {
              lifts.push(layout.turnLift(size, place([0, 0])));
            }
            FLIPS.forEach((to) => {
              if (board.only && String(board.only) !== String(to)) return;
              const turn = layout.boardTurn([0, 0], to);
              if (!turn || turn.kind !== "flip") return;
              flips++;
              const label = `${board.name} ${buried} ${amount} ${to}`;
              const from = place([0, 0]);
              const was = new Map(from.map((p) => [p.id, p]));
              const next = layout.carryYaws(place(to), was, turn);
              const movers = [];
              const still = [];
              next.forEach((p) => {
                const q = was.get(p.id);
                if (
                  q.x !== p.x ||
                  q.y !== p.y ||
                  q.z !== p.z ||
                  q.kind !== p.kind
                ) {
                  movers.push({ from: q, to: p });
                } else if (layout.onBoard(size, p)) {
                  still.push(p);
                }
              });
              const plan = motion.planFlip(movers, still, size, turn.normal);
              if (!(plan.duration <= motion.FLIP_DURATION_MAX)) {
                out.push(`${label}: lasts ${plan.duration}`);
              }
              // One path for each stack
              const paths = new Map();
              movers.forEach(({ from }) => {
                const key = stacking.stackKey(from);
                const path = JSON.stringify(plan.paths.get(from.id));
                if (paths.has(key) && paths.get(key) !== path) {
                  out.push(`${label}: ${from.id} leaves ${key}'s path`);
                }
                paths.set(key, path);
              });
              if (board.only) {
                // Nothing on the mirror line moves, not by a hair
                movers.forEach(({ from, to }) =>
                  out.push(
                    `${label}: ${from.id} moves ${Math.hypot(
                      to.x - from.x,
                      to.z - from.z
                    )}`
                  )
                );
                // And should a piece of it move by a hair, it goes straight
                // there, on the board, whatever way that hair goes
                [1, -1].forEach((sign) => {
                  const hairs = from
                    .filter((p) => p.square)
                    .map((p) => ({
                      from: p,
                      to: { ...p, x: p.x + sign * 1e-12, z: p.z - 2e-12 },
                    }));
                  const glide = JSON.stringify({ bulge: [0, 0], lift: 0 });
                  const hairPlan = motion.planFlip(
                    hairs,
                    [],
                    size,
                    turn.normal
                  );
                  hairs.forEach(({ from: p }) => {
                    const path = JSON.stringify(hairPlan.paths.get(p.id));
                    if (path !== glide) {
                      out.push(
                        `${label}: ${p.id} moved by a hair goes ${path}`
                      );
                    }
                  });
                });
              } else if (paths.size < 4) {
                out.push(`${label}: ${paths.size} stacks move`);
              }
              // No higher than the most stacks laid out need: each stack's
              // top, where it rests or lands, and its clearance, over a rise
              // of a half (stacks so laid out meet at rises over that; planFlip
              // allows for less, down to FLIP_RISE_FLOOR)
              const tops = new Map();
              [...from, ...next]
                .filter((p) => p.square)
                .forEach((p) => {
                  const key = stacking.stackKey(p);
                  const top = p.y + PIECE_HEIGHT[p.kind] * scaleOf(p);
                  tops.set(key, Math.max(tops.get(key) || 0, top));
                });
              let cap = 0;
              tops.forEach((top) => (cap += top + motion.FLIP_CLEARANCE));
              cap /= 0.5;
              plan.paths.forEach((path, id) => {
                highest = Math.max(highest, path.lift);
                if (!(path.lift >= 0 && path.lift <= cap)) {
                  out.push(`${label}: ${id} rises ${path.lift} (cap ${cap})`);
                }
              });
              // Leaves from where it rests, lands on its place
              movers.forEach(({ from, to }) => {
                const start = motion.flipAt(from, to, plan, 0);
                const end = motion.flipAt(from, to, plan, 1 - 1e-6);
                if (
                  Math.abs(start.x - from.x) +
                    Math.abs(start.y - from.y) +
                    Math.abs(start.z - from.z) >
                  1e-9
                ) {
                  out.push(`${label}: ${from.id} starts off its place`);
                }
                if (
                  motion.flipAt(from, to, plan, 1) !== to ||
                  Math.abs(end.x - to.x) +
                    Math.abs(end.y - to.y) +
                    Math.abs(end.z - to.z) >
                    1e-3
                ) {
                  out.push(`${label}: ${from.id} doesn't land on its place`);
                }
              });
              // Nothing meets anything of another stack on the way
              const index = new Map(movers.map((m) => [m.from.id, m]));
              const pieces = from.filter((p) => p.square);
              const keys = pieces.map(stacking.stackKey);
              // Nor a piece of its own stack, where its pieces don't all go
              // alike (one moving, another not)
              const ways = new Map();
              pieces.forEach((p, i) => {
                const set = ways.get(keys[i]) || new Set();
                set.add(JSON.stringify(plan.paths.get(p.id) || null));
                ways.set(keys[i], set);
              });
              for (let k = 0; k <= 120; k++) {
                const t = (k + 0.37) / 121;
                const shapes = pieces.map((p) =>
                  shapeOf(
                    index.has(p.id)
                      ? motion.flipAt(p, index.get(p.id).to, plan, t)
                      : p
                  )
                );
                // Each stack's bounds, to skip the pairs far apart
                const bounds = new Map();
                shapes.forEach((shape, i) => {
                  const b = bounds.get(keys[i]);
                  if (!b) {
                    bounds.set(keys[i], { box: [...shape.box], list: [i] });
                  } else {
                    b.box[0] = Math.min(b.box[0], shape.box[0]);
                    b.box[1] = Math.max(b.box[1], shape.box[1]);
                    b.box[2] = Math.min(b.box[2], shape.box[2]);
                    b.box[3] = Math.max(b.box[3], shape.box[3]);
                    b.list.push(i);
                  }
                });
                bounds.forEach(({ list }, key) => {
                  if (ways.get(key).size < 2) return;
                  list.forEach((i, a) =>
                    list.slice(a + 1).forEach((j) => {
                      checked++;
                      if (depth(shapes[i], shapes[j]) > SLACK) {
                        out.push(
                          `${label}: ${pieces[i].id} meets ${pieces[j].id} of its own stack (${key})`
                        );
                      }
                    })
                  );
                });
                const list = [...bounds.values()];
                for (let a = 0; a < list.length; a++) {
                  for (let b = a + 1; b < list.length; b++) {
                    const [A, B] = [list[a].box, list[b].box];
                    if (
                      A[0] >= B[1] - SLACK ||
                      B[0] >= A[1] - SLACK ||
                      A[2] >= B[3] - SLACK ||
                      B[2] >= A[3] - SLACK
                    ) {
                      continue;
                    }
                    list[a].list.forEach((i) =>
                      list[b].list.forEach((j) => {
                        checked++;
                        const d = depth(shapes[i], shapes[j]);
                        if (d > SLACK) {
                          out.push(
                            `${label}: ${pieces[i].id} (${keys[i]}) meets ${pieces[j].id} (${keys[j]})`
                          );
                        }
                      })
                    );
                  }
                }
              }
            });
          })
        )
      );
    } finally {
      console.warn = warn;
    }
    return {
      failures: [...new Set(out)].slice(0, 30),
      flips,
      checked,
      highest,
      lifts,
      askew: layout
        .pieceTransforms({
          pieces: state.game.board.pieces,
          config: state.game.config,
          transform: [0, 0],
          showUnplayed: true,
          stacking: 1,
        })
        .filter((p) => p.askew).length,
    };
  }, RANDOM_BOARDS.toString());
  expect(result.failures).toEqual([]);
  // 9 boards, 4 stackings, 3 kinds of buried pieces, 4 flips; and 6 boards
  // with stacks only on a flip's mirror line, each flipped that way
  expect(result.flips).toBe(432 + 72);
  expect(result.checked).toBeGreaterThan(10000);
  expect(result.askew).toBeGreaterThan(20);
  expect(new Set(result.lifts).size).toBe(1);
});

// A move made by taps, as PlayTak's hand moves: the stack in hand slides on
// to the next square, never in an arc, and the piece it sets down there goes
// with it and settles; the hand's last piece arcs to another square, and is
// set down straight on the square the hand is over. Each stage's motions,
// by kind, with the most a slide rises over the higher of its ends.
const handMotions = (page, stages) =>
  page.evaluate(async (stages) => {
    const { motion } = await window.app.$scene3d();
    return stages.slice(1).map((stage, i) => {
      const before = stages[i].pieces;
      const from = new Map(before.map((p) => [p.id, p]));
      const to = new Map(stage.pieces.map((p) => [p.id, p]));
      const list = motion.motionsFor(before, stage.pieces, { animate: true });
      let rise = -Infinity;
      let ends = true;
      list.forEach((m) => {
        const run = { ...m, from: from.get(m.id), to: to.get(m.id) };
        if (m.kind === "slide") {
          const top = Math.max(run.from.y, run.to.y);
          for (let k = 0; k <= 100; k++) {
            const p = motion.placementAt(run, (k / 100) * m.duration);
            rise = Math.max(rise, p.y - top);
          }
        }
        ends =
          ends && motion.placementAt(run, motion.motionEnd(run)) === run.to;
      });
      const kinds = {};
      list.forEach((m) => {
        const key = `${m.kind} ${m.duration.toFixed(3)}`;
        kinds[key] = (kinds[key] || 0) + 1;
      });
      return { kinds, rise, ends };
    });
  }, stages);

test("a stack in hand slides on, and its last piece arcs or is set down", async ({
  page,
}) => {
  // b1, four pieces; c1, three
  const start = '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x,2121,121,x3 1 10"]';
  const on = await handMotions(
    page,
    await stagesOf(page, [
      start,
      tap("b1"),
      tap("c1"),
      tap("c1"),
      tap("c1"),
      tap("d1"),
    ])
  );
  expect(on.map(({ kinds }) => kinds)).toEqual([
    // Taken in hand
    { "lift 0.300": 4 },
    // On to c1's stack: three slide, one is set down there on the way
    { "slide 0.300": 3, "drop 0.300": 1 },
    // Set down on c1, where the hand is: twice
    { "lift 0.300": 1 },
    { "lift 0.300": 1 },
    // The last one, to d1
    { "arc 0.300": 1 },
  ]);
  // A slide never rises over the higher of its ends
  expect(on[1].rise).toBeLessThanOrEqual(1e-6);
  on.forEach(({ ends }) => expect(ends).toBe(true));
  // The last one set down on the square the hand is over: straight down
  const down = await handMotions(
    page,
    await stagesOf(page, [
      start,
      tap("b1"),
      tap("c1"),
      tap("c1"),
      tap("c1"),
      tap("c1"),
    ])
  );
  expect(down[4].kinds).toEqual({ "lift 0.300": 1 });
});

// A jump of more than one ply: the pieces pass each other freely, as on the
// 2D board, and clear only what stands still, so no arc is held under the
// ceiling for want of room among the others. On 8x8, 60 pieces; on 5x5, 36.
for (const [size, row, rows, count, vertical] of [
  [8, "12,21,12,21,1,2,x2", 6, 60, false],
  [5, "12,21,12,21,1", 4, 36, false],
  [8, "12,21,12,21,1,2,x2", 6, 60, true],
  [5, "12,21,12,21,1", 4, 36, true],
]) {
  test(`a jump across a whole game clears what stands still (${size}x${size}${
    vertical ? ", vertical" : ""
  })`, async ({ page }) => {
    const empty = Array(size - rows).fill(`x${size}`);
    const stages = await stagesOf(
      page,
      [
        `[Size "${size}"]\n[TPS "${[...empty, ...Array(rows).fill(row)].join(
          "/"
        )} 1 31"]`,
        `[Size "${size}"]`,
      ],
      "full",
      vertical
    );
    const result = await page.evaluate(
      async ([end, start, size, metrics]) => {
        const { layout, motion, lights } = await window.app.$scene3d();
        const ceiling =
          lights.shadowCeilings(layout.boardLayout(metrics, { size })).key -
          0.05;
        const ids = new Set(start.map((p) => p.id));
        const full = end.filter((p) => ids.has(p.id));
        const plan = (from, to, jump) => {
          const list = motion
            .motionsFor(from, to, { animate: true, ceiling, jump })
            .filter((m) => m.kind === "arc");
          return {
            arcs: list.length,
            capped: list.filter((m) => m.capped).length,
          };
        };
        return {
          back: plan(full, start, true),
          forth: plan(start, full, true),
          // As one ply's, they would have to clear each other, and can't
          crowded: plan(full, start, false),
        };
      },
      [stages[0].pieces, stages[1].pieces, size, motionMetrics(size, vertical)]
    );
    expect(result.back.arcs).toBe(count);
    expect(result.back.capped).toBe(0);
    expect(result.forth.arcs).toBe(count);
    expect(result.forth.capped).toBe(0);
    expect(result.crowded.capped).toBeGreaterThan(0);
  });
}

// The fastest flights there are, the jumps across a whole 8x8 game, sampled
// every tenth of a ms (the planner checks every ARC_STEP, 5 ms): wherever a
// flight's footprint is over a still column's by more than the planner's
// TOUCH (0.004) both ways, its base is never lower than that column's top
// by more than TOUCH, between two instants the planner checks as at them.
// This guards the rule, not the margin (motion.js bendOf): on these games
// no arc comes within 0.013 square of a still column it is not landing on,
// so it passes with the margin taken out too.
for (const vertical of [false, true]) {
  test(`a jump across a whole game never dips into what stands still between two instants checked (8x8${
    vertical ? ", vertical" : ""
  })`, async ({ page }) => {
    const size = 8;
    const rows = 6;
    const row = "12,21,12,21,1,2,x2";
    const empty = Array(size - rows).fill(`x${size}`);
    const stages = await stagesOf(
      page,
      [
        `[Size "${size}"]\n[TPS "${[...empty, ...Array(rows).fill(row)].join(
          "/"
        )} 1 31"]`,
        `[Size "${size}"]`,
      ],
      "full",
      vertical
    );
    const result = await page.evaluate(
      async ([end, start, size, metrics]) => {
        const { layout, motion, lights, dimensions } =
          await window.app.$scene3d();
        const { FLAT_RADIUS, FLAT_SIZE, FLAT_THICKNESS, PIECE_HEIGHT } =
          dimensions;
        const TOUCH = 0.004;
        const scaleOf = (p) => (p.scale === undefined ? 1 : p.scale);
        const standOf = (p) =>
          p.stand !== undefined ? p.stand : p.kind === "wall" ? 1 : 0;
        const boxOf = (p) => {
          const k = scaleOf(p);
          let hx = (FLAT_SIZE / 2) * k;
          let hz = hx;
          let tall = PIECE_HEIGHT.cap * k;
          if (p.kind !== "cap") {
            const a = (standOf(p) * Math.PI) / 2;
            const across =
              (FLAT_SIZE * Math.cos(a) + FLAT_THICKNESS * Math.sin(a)) / 2;
            const c = Math.abs(Math.cos(p.yaw || 0));
            const s = Math.abs(Math.sin(p.yaw || 0));
            hx = (across * c + (FLAT_SIZE / 2) * s) * k;
            hz = (across * s + (FLAT_SIZE / 2) * c) * k;
            tall =
              ((FLAT_THICKNESS - 2 * FLAT_RADIUS) * Math.cos(a) +
                (FLAT_SIZE - 2 * FLAT_RADIUS) * Math.sin(a) +
                2 * FLAT_RADIUS) *
              k;
          }
          return [p.x - hx, p.x + hx, p.y, p.y + tall, p.z - hz, p.z + hz];
        };
        const ceiling =
          lights.shadowCeilings(layout.boardLayout(metrics, { size })).key -
          0.05;
        const ids = new Set(start.map((p) => p.id));
        const full = end.filter((p) => ids.has(p.id));
        let deepest = { depth: -Infinity };
        let arcs = 0;
        let samples = 0;
        for (const [name, from, to] of [
          ["back", full, start],
          ["forth", start, full],
        ]) {
          const list = motion.motionsFor(from, to, {
            animate: true,
            ceiling,
            jump: true,
          });
          const moving = new Set(list.map(({ id }) => id));
          // What stands still, as columns by place
          const columns = new Map();
          to.forEach((p) => {
            if (moving.has(p.id)) {
              return;
            }
            const box = boxOf(p);
            const key = `${p.x.toFixed(4)},${p.z.toFixed(4)}`;
            const column = columns.get(key);
            if (!column) {
              columns.set(key, box);
            } else {
              column[2] = Math.min(column[2], box[2]);
              column[3] = Math.max(column[3], box[3]);
            }
          });
          list
            .filter((m) => m.kind === "arc")
            .forEach((m) => {
              arcs++;
              const flight = {
                ...m,
                from: from.find((p) => p.id === m.id),
                to: to.find((p) => p.id === m.id),
              };
              const last = (m.delay || 0) + m.duration;
              for (let k = 0; k * 1e-4 <= last; k++) {
                samples++;
                const box = boxOf(motion.placementAt(flight, k * 1e-4));
                columns.forEach((column) => {
                  if (
                    box[0] < column[1] - TOUCH &&
                    box[1] > column[0] + TOUCH &&
                    box[4] < column[5] - TOUCH &&
                    box[5] > column[4] + TOUCH &&
                    // (under it, it would be in it all the way down)
                    box[3] > column[2]
                  ) {
                    const depth = column[3] - box[2];
                    if (depth > deepest.depth) {
                      deepest = {
                        depth,
                        at: `${name} ${m.id} at ${(k / 10).toFixed(1)} ms`,
                      };
                    }
                  }
                });
              }
            });
        }
        return { deepest, arcs, samples };
      },
      [stages[0].pieces, stages[1].pieces, size, motionMetrics(size, vertical)]
    );
    test.info().annotations.push({
      type: "deepest",
      description: JSON.stringify(result.deepest),
    });
    expect(result.arcs).toBe(120);
    expect(result.samples).toBeGreaterThan(120 * 2000);
    expect(result.deepest.depth, result.deepest.at).toBeLessThanOrEqual(0.004);
  });
}

// An arc whose ends lie within its own floor of the ceiling (its floor is
// ARC_FLOOR and ARC_PER_SQUARE more a square) has left the key lamp's shadow
// camera already: the ceiling does not hold it. Here the top piece of a1's
// two is carried two squares, to c1, over a 10-stack on b1, under a ceiling
// that leaves it more than ARC_FLOOR above its start but less than its floor.
test("an arc within its own floor of the ceiling is not held under it", async ({
  page,
}) => {
  const stages = await stagesOf(page, [
    '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/21,2121212121,x4 1 10"]',
    ["game/INSERT_PLY", "2a1>11"],
  ]);
  const result = await page.evaluate(
    async ([before, after]) => {
      const { motion, dimensions } = await window.app.$scene3d();
      const { ARC_FLOOR, ARC_PER_SQUARE } = motion;
      const to = after.find((p) => p.square === "c1");
      const from = before.find((p) => p.id === to.id);
      const floor = ARC_FLOOR + 2 * ARC_PER_SQUARE;
      const ceiling =
        from.y + dimensions.FLAT_THICKNESS + (ARC_FLOOR + floor) / 2;
      const arc = motion
        .motionsFor(before, after, { animate: true, ceiling })
        .find((m) => m.id === to.id);
      return { capped: Boolean(arc.capped), h: arc.h, floor };
    },
    [stages[0].pieces, stages[1].pieces]
  );
  expect(result.capped).toBe(false);
  // As high as it needs to clear the 10-stack, above its floor
  expect(result.h).toBeGreaterThan(result.floor);
});

// A board turn lifts the squares clear of the reserve (layout.turnLift),
// a board's size of flats high in either layout, at most the plan's lift
// (motion.planTurn). While it runs, the key lamp's shadow camera reaches as
// much higher (lights.raiseKeyShadow), so that a 10-flat stack on the
// lifted board stays under its ceiling, at every size, in both layouts. At
// rest it would not on 3x3 and 4x4 beside the board, nor at any size under
// it (headroom -0.69 to -1.20 without the raise, measured when the piles
// under it stood twice as high, in one row).
test("a turning board's tall stack stays under the key lamp's raised ceiling", async ({
  page,
}) => {
  const rows = [];
  for (const vertical of [false, true]) {
    for (let size = 3; size <= 8; size++) {
      const [stage] = await stagesOf(
        page,
        [`[Size "${size}"]`],
        "full",
        vertical
      );
      rows.push(
        await page.evaluate(
          async ([pieces, size, metrics, vertical]) => {
            const { layout, lights, motion, dimensions } =
              await window.app.$scene3d();
            const L = layout.boardLayout(metrics, { size });
            const plan = motion.planTurn(
              Math.PI / 2,
              layout.turnLift(size, pieces),
              layout.turnNeed(size, pieces)
            );
            const key = lights.shadowCeilings(L, "soft", plan.lift).key;
            const top = plan.lift + 10 * dimensions.FLAT_THICKNESS;
            return {
              label: `${size}x${size}${vertical ? ", vertical" : ""}`,
              lift: plan.lift,
              key,
              rest: lights.shadowCeilings(L).key,
              headroom: key - top,
            };
          },
          [stage.pieces, size, motionMetrics(size, vertical), vertical]
        )
      );
    }
  }
  test.info().annotations.push({
    type: "headroom",
    description: rows
      .map(
        ({ label, lift, key, headroom }) =>
          `${label}: lift ${lift.toFixed(2)}, ceiling ${key.toFixed(
            2
          )}, headroom ${headroom.toFixed(2)}`
      )
      .join("; "),
  });
  rows.forEach(({ label, lift, key, rest, headroom }) => {
    // Raised by just the lift
    expect(key - rest, label).toBeCloseTo(lift, 6);
    expect(headroom, label).toBeGreaterThanOrEqual(0);
  });
});

// Flights motionsFor plans (one to five squares, a capstone, onto a stack,
// off a stack and over a taller one, over a tall stack, the top of a
// spread), slides, a lift and a tuck into a mini pile, each { label, h,
// duration, speeds, launch, landing, moved, landed, peak, dip }: its speeds
// in squares a second, sampled 1 ms apart from rest before it to rest
// after, the first and last of them, how far it has moved 2 frames (33 ms)
// in, whether it ends exactly where it goes, its fastest, and how far
// (as a share) its speed falls between its first peak and the faster
// after it, if it does. Under Old motion if `old`.
const motionSpeeds = (page, old = false) =>
  page.evaluate(async (old) => {
    const { motion, dimensions } = await window.app.$scene3d();
    const FT = dimensions.FLAT_THICKNESS;
    // x = file - 2.5, z = 3.5 - rank
    const piece = (id, square, y = 0, kind = "flat") => ({
      id,
      color: 1,
      kind,
      square,
      x: square.charCodeAt(0) - 97 - 2.5,
      y,
      z: 3.5 - Number(square.slice(1)),
      yaw: 0,
    });
    const stack = (square, n) =>
      [...Array(n).keys()].map((i) => piece(`${square}${i}`, square, i * FT));
    // The top piece of a stack of n + 1 on c1 spread one to a square up
    // the c file, the bottom one staying
    const spread = (n) => {
      const shown = [...Array(n + 1).keys()].map((i) =>
        piece(i === n ? "m" : `p${i}`, "c1", i * FT)
      );
      const targets = shown.map((p, i) =>
        i ? { ...piece(p.id, `c${1 + i}`) } : p
      );
      return [shown, targets];
    };
    const flights = [
      ["a square", [piece("m", "c3")], [piece("m", "c4")]],
      ["three squares", [piece("m", "a1")], [piece("m", "d1")]],
      ["four squares", [piece("m", "a1")], [piece("m", "e1")]],
      ["five squares", [piece("m", "a1")], [piece("m", "f1")]],
      [
        "a capstone",
        [piece("m", "b2", 0, "cap")],
        [piece("m", "d4", 0, "cap")],
      ],
      [
        "onto five",
        [...stack("c3", 5), piece("m", "d3")],
        [...stack("c3", 5), piece("m", "c3", 5 * FT)],
      ],
      [
        "off four, over eight",
        [...stack("c2", 8), ...stack("c1", 3), piece("m", "c1", 3 * FT)],
        [...stack("c2", 8), ...stack("c1", 3), piece("m", "c3")],
      ],
      [
        "over an 8-stack",
        [...stack("c2", 8), piece("m", "c1")],
        [...stack("c2", 8), piece("m", "c3")],
      ],
      ["the top of a spread of 5", ...spread(5)],
    ];
    const cases = [];
    motion.setOldMotion(old);
    try {
      flights.forEach(([label, shown, targets]) => {
        const planned = motion
          .motionsFor(shown, targets, { animate: true })
          .find((m) => m.id === "m");
        cases.push({
          label,
          motion: {
            ...planned,
            from: shown.find((p) => p.id === "m"),
            to: targets.find((p) => p.id === "m"),
          },
        });
      });
      const held = piece("h", "c3", 0.3);
      cases.push({
        label: "a slide",
        motion: {
          kind: "slide",
          from: held,
          to: { ...held, square: "d3", x: 0.5, y: 0.5 },
          duration: 0.3,
        },
      });
      cases.push({
        label: "a slide on the level",
        motion: {
          kind: "slide",
          from: held,
          to: { ...held, square: "d3", x: 0.5 },
          duration: 0.3,
        },
      });
      cases.push({
        label: "a slide and drop",
        motion: {
          kind: "drop",
          drop: 0.3,
          from: held,
          to: { ...held, square: "d3", x: 0.5, y: 0 },
          duration: 0.3,
        },
      });
      cases.push({
        label: "a risen slide",
        motion: {
          kind: "slide",
          h: 0.4,
          from: held,
          to: { ...held, square: "b3", x: -1.5, y: 0.1 },
          duration: 0.3,
        },
      });
      cases.push({
        label: "a lift",
        motion: {
          kind: "lift",
          from: piece("l", "c3"),
          to: piece("l", "c3", dimensions.SELECTED_LIFT),
          duration: 0.3,
        },
      });
      // Buried into its square's mini pile, beside the stack (layout.js's
      // mini), in half a move's time
      const low = piece("t", "c3");
      cases.push({
        label: "a tuck",
        motion: {
          kind: "lift",
          tuck: true,
          from: low,
          to: {
            ...low,
            x: low.x + 0.3,
            z: low.z + 0.3,
            y: 0.1,
            scale: 0.4,
            mini: true,
          },
          duration: 0.15,
        },
      });
      return cases.map(({ label, motion: m }) => {
        const end = motion.motionEnd({ delay: 0, ...m });
        const at = (ms) => motion.placementAt({ delay: 0, ...m }, ms / 1000);
        const places = [];
        for (let ms = -2; ms <= Math.ceil(end * 1000) + 2; ms++) {
          places.push(at(ms));
        }
        const speeds = [];
        for (let i = 1; i < places.length; i++) {
          const a = places[i - 1];
          const b = places[i];
          speeds.push(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) * 1000);
        }
        // Its first peak, the lowest after it, and the fastest after that
        let i = 3;
        while (
          i < speeds.length - 1 &&
          !(speeds[i] >= speeds[i - 1] && speeds[i] > speeds[i + 1])
        ) {
          i++;
        }
        let j = i;
        while (j < speeds.length - 1 && speeds[j + 1] <= speeds[j]) j++;
        const after = Math.max(...speeds.slice(j));
        const dip =
          after > speeds[j] + 1e-6
            ? 1 - speeds[j] / Math.min(speeds[i], after)
            : 0;
        const two = at(1000 / 30);
        return {
          label,
          h: m.h,
          duration: m.duration,
          speeds,
          // The 1 ms steps that start and end it
          launch: speeds[2],
          landing: speeds[speeds.length - 3],
          moved: Math.hypot(
            two.x - m.from.x,
            two.y - m.from.y,
            two.z - m.from.z
          ),
          landed: at(end * 1000) === m.to,
          peak: Math.max(...speeds),
          dip,
        };
      });
    } finally {
      motion.setOldMotion(false);
    }
  }, old);

// The flights over a single square to five, as the 2D board's pieces would
// go: not stopping to rise and then go across
const ORDINARY = [
  "a square",
  "three squares",
  "four squares",
  "five squares",
  "a capstone",
];

// A flight, a slide, a lift and a tuck move on the 2D board's curve: from
// rest to rest, leaving gently and landing at rest, yet moving clearly by
// the second frame; an ordinary flight with no lull between rising and
// going across, and no faster across than it must. The old curves fail the
// launch, landing, lull, slide and peak bounds (checked at the end).
test("pieces move smoothly on the 2D board's curve", async ({ page }) => {
  const progress = await page.evaluate(async () => {
    const { motion } = await window.app.$scene3d();
    // cubic-bezier(0.3, 0.3, 0.5, 1), $transition-easing: y at the s where
    // x(s) = t
    const bezier = (a, b, s) =>
      3 * (1 - s) * (1 - s) * s * a + 3 * (1 - s) * s * s * b + s * s * s;
    const reference = (t) => {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 60; i++) {
        const mid = (lo + hi) / 2;
        if (bezier(0.3, 0.5, mid) < t) lo = mid;
        else hi = mid;
      }
      return bezier(0.3, 1, (lo + hi) / 2);
    };
    return [...Array(10).keys()].map((i) => {
      const t = (i + 0.5) / 10;
      return Math.abs(motion.progress(t) - reference(t));
    });
  });
  progress.forEach((error) => expect(error).toBeLessThan(1e-3));
  const problems = (results) => {
    const found = [];
    const check = (ok, what) => ok || found.push(what);
    results.forEach((result) => {
      const { label, speeds, launch, landing, moved, landed, peak, dip } =
        result;
      const straight = /slide|drop|lift|tuck/.test(label);
      // From rest: a flight rises at motion.js's LAUNCH (2.5 squares a
      // second) whatever its height (the old arcs left at 8 times their
      // height a flight's time: 13 squares a second over a square, 35 over
      // an 8-stack); a slide, lift or tuck only speeds up from rest over
      // its first ms
      check(launch < (straight ? 0.5 : 3.5), `${label} sets off at ${launch}`);
      // Coming to rest at the end
      check(landing < 0.1, `${label} lands at ${landing}`);
      // No step in speed between: from one ms to the next, its speed
      // changes by no more than 0.3 square a second beyond what its
      // changes on either side of it would make it (a fast rise changes it
      // by up to 0.8 a ms, smoothly). A guard against a corner or a step in
      // a path, which the old curves passed too inside a flight: the
      // bounds that tell the new from the old are the others here
      for (let i = 4; i < speeds.length - 3; i++) {
        const change = (k) => speeds[k] - speeds[k - 1];
        const step = Math.abs(change(i) - (change(i - 1) + change(i + 1)) / 2);
        check(step < 0.3, `${label} steps ${step} at ${i - 2} ms`);
      }
      // On its way by the second frame: a flight a twentieth of a square at
      // least; a slide (the hand) on the level, or a tuck, three
      // hundredths, a few pixels; a slide that rises first a hundredth (it
      // goes up 0.2 only, before it goes across); a lift (a tap's answer)
      // as far as the 2D board's piece then (0.075 square for
      // SELECTED_LIFT)
      const by2 = /lift/.test(label)
        ? 0.074
        : label === "a slide"
        ? 0.01
        : straight
        ? 0.03
        : 0.05;
      check(moved > by2, `${label} has moved ${moved} by 33 ms`);
      check(landed, `${label} does not end where it goes`);
      if (ORDINARY.includes(label)) {
        // No lull of more than a tenth between rising and going across
        check(dip <= 0.1, `${label} slows by ${dip} on its way`);
        // and across no faster than 17 squares a second (the old curves'
        // fastest, 13; the first round's, 22 over five squares)
        check(peak < 17, `${label} peaks at ${peak}`);
      }
    });
    return found;
  };
  expect(problems(await motionSpeeds(page))).toEqual([]);
  // The old curves fail them: a flight leaves and lands at full speed, a
  // slide and drop waits 89 ms, ordinary flights slow between rising and
  // going across
  const old = await motionSpeeds(page, true);
  const failed = problems(old).join("\n");
  ["sets off", "lands at", "slows by", "has moved"].forEach((what) =>
    expect(failed, what).toContain(what)
  );
});

// The tuning panel's Old motion: the curves as they were, which leave and
// land at full speed
test("Old motion has the old curves back", async ({ page }) => {
  const results = await motionSpeeds(page, true);
  const flight = results.find(({ label }) => label === "a square");
  expect(flight.launch).toBeGreaterThan(10);
  expect(flight.landing).toBeGreaterThan(10);
  expect(
    await page.evaluate(async () =>
      (await window.app.$scene3d()).motion.isOldMotion()
    )
  ).toBe(false);
});

// A motion taking over from one under way (a second step before the first
// has landed) leaves at exactly the velocity the piece had, and turns onto
// its new way: no stop and go, no kick. Where carrying it on would take it
// higher (a stack beside its new way), it turns onto it within a few
// frames, still leaving at the velocity it had. Without the velocity given,
// it would lose it at once.
test("a motion taking over mid-flight goes on at the velocity the piece had", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { motion, dimensions } = await window.app.$scene3d();
    const FT = dimensions.FLAT_THICKNESS;
    // On a board `size` squares across (6 by default)
    const piece = (square, y = 0, id = "m", size = 6) => ({
      id,
      color: 1,
      kind: "flat",
      square,
      x: square.charCodeAt(0) - 97 - (size - 1) / 2,
      y,
      z: (size + 1) / 2 - Number(square.slice(1)),
      yaw: 0,
    });
    // `others` stand still; the piece flies from `a` to `b`, and at `share`
    // of its way is sent on to `c` (under `ceiling`, if any)
    const handOff = (others, a, b, c, share, ceiling = Infinity) => {
      const options = { animate: true, ceiling };
      const first = {
        ...motion
          .motionsFor([...others, a], [...others, b], options)
          .find((m) => m.id === "m"),
        from: a,
        to: b,
      };
      const at = share * first.duration;
      const step = 1e-3;
      const p = motion.placementAt(first, at - step);
      const q = motion.placementAt(first, at);
      const velocity = [
        (q.x - p.x) / step,
        (q.y - p.y) / step,
        (q.z - p.z) / step,
      ];
      const plan = (drawn) => {
        const m = motion
          .motionsFor([...others, drawn], [...others, c], options)
          .find((m) => m.id === "m");
        const full = { ...m, from: drawn, to: c };
        const place = (ms) => motion.placementAt(full, ms / 1000);
        // Its velocity as it sets off, over its first 0.05 ms
        const off = place(0.05);
        const start = [
          (off.x - drawn.x) / 5e-5,
          (off.y - drawn.y) / 5e-5,
          (off.z - drawn.z) / 5e-5,
        ];
        const speeds = [];
        for (let ms = 1; ms <= Math.round(m.duration * 1000); ms++) {
          const r = place(ms - 1);
          const s = place(ms);
          speeds.push([
            (s.x - r.x) * 1000,
            (s.y - r.y) * 1000,
            (s.z - r.z) * 1000,
          ]);
        }
        // Its speed upward in each of its first six frames
        const frame = 1000 / 60;
        const frames = [...Array(6).keys()].map(
          (i) =>
            ((place((i + 1) * frame).y - place(i * frame).y) * 1000) / frame
        );
        return {
          span: m.carry ? m.carry.span : null,
          flat: Boolean(m.flat),
          capped: Boolean(m.capped),
          start,
          speeds,
          frames,
          end: place(m.duration * 1000) === c,
        };
      };
      // (and in the frame before it was sent on)
      const before = motion.placementAt(first, at - 1 / 60);
      return {
        velocity,
        upward: (q.y - before.y) * 60,
        carried: plan({ ...q, velocity }),
        still: plan(q),
      };
    };
    const stack = [...Array(5).keys()].map((i) => piece("c2", i * FT, `s${i}`));
    // On 4x4, under its ceiling (2.48), sent on over a stack of 10 too tall
    // for a round arch under it: a flight held under the ceiling, on the
    // flat arch, which has no launch
    const four = (square, y, id) => piece(square, y, id, 4);
    const tall = [...Array(10).keys()].map((i) => four("b2", i * FT, `t${i}`));
    return [
      handOff([], piece("c3"), piece("e3"), piece("c5"), 0.4),
      handOff(stack, piece("c3"), piece("c1"), piece("c4"), 0.7),
      handOff(tall, four("a2"), four("a4"), four("c1"), 0.3, 2.48),
      // (the third with no ceiling: on round arches)
      handOff(tall, four("a2"), four("a4"), four("c1"), 0.3),
    ];
  });
  const speed = (v) => Math.hypot(...v);
  const apart = (a, b) => speed([a[0] - b[0], a[1] - b[1], a[2] - b[2]]);
  result.forEach(({ velocity, carried, still }, n) => {
    expect(speed(velocity), `${n}`).toBeGreaterThan(3);
    expect(carried.span, `${n}`).not.toBe(null);
    // It sets off at the velocity it had: within 0.5 square a second over
    // its first 0.05 ms, where adding the carry to a launch its new path
    // has not got (or leaving out one it has: 2.5 upward) misses by 2.5.
    // That guards the carry at the instant it takes over, and only that: a
    // new path that pulls away hard over its first frames passes it (the
    // flat arch's old start went from 1.8 to 28.8 squares a second upward
    // from the frame before to the frame after); the frame check below
    // guards that.
    expect(apart(carried.start, velocity), `${n}`).toBeLessThan(0.5);
    // and its first ms within 0.75 (what its own path's pull adds in a ms)
    expect(apart(carried.speeds[0], velocity), `${n}`).toBeLessThan(0.75);
    // No step in its velocity after it either: from one ms to the next,
    // no change more than 0.3 square a second beyond what its changes on
    // either side of it would make it (turning onto its way within three
    // frames changes it by up to 1 a ms, smoothly)
    const { speeds } = carried;
    for (let i = 2; i < speeds.length - 1; i++) {
      const change = (k) => speeds[k].map((c, j) => c - speeds[k - 1][j]);
      const [a, b, c] = [change(i - 1), change(i), change(i + 1)];
      expect(
        speed(b.map((v, j) => v - (a[j] + c[j]) / 2)),
        `${n} at ${i} ms`
      ).toBeLessThan(0.3);
    }
    expect(carried.end, `${n}`).toBe(true);
    // Without it, it would leave at its new path's launch instead
    expect(apart(still.speeds[0], velocity), `${n}`).toBeGreaterThan(2);
  });
  // The first carried over half its time, the second (beside the stack)
  // turned onto its new way within three frames
  expect(result[0].carried.span).toBe(0.5);
  expect(result[1].carried.span).toBeLessThan(0.5);
  // The third held under the ceiling on the flat arch, the fourth not
  expect(result[2].carried.flat).toBe(true);
  expect(result[2].carried.capped).toBe(true);
  expect(result[3].carried.flat).toBe(false);
  // Frame by frame, the flat arch's speed upward changes no more, from the
  // frame before it is sent on through its first six, than the round
  // arch's does
  const most = ({ upward, carried }) => {
    const all = [upward, ...carried.frames];
    return Math.max(...all.slice(1).map((v, i) => Math.abs(v - all[i])));
  };
  expect(most(result[2])).toBeLessThanOrEqual(most(result[3]));
});

// Held under the ceiling, a flight takes a flat arch (motion.js's
// ARCH_FLAT), so that it clears what it passes as the old arcs did: on
// 3x3 and 4x4, from a1 over a stack on b1 to c1, under the scene's own
// ceiling and ceilings from 1.5 to 3 a twentieth apart, from 2 flats to
// taller than the ceiling lets any arc clear (but for stacks more than
// half a square over the ceiling), sampled every ms: clear wherever the old
// arc was, and no deeper than it where neither can be
test("a flight held under the ceiling clears what it passes as the old one did", async ({
  page,
}) => {
  const rows = await page.evaluate(
    async (metrics) => {
      const { motion, dimensions, layout, lights } =
        await window.app.$scene3d();
      const { FLAT_SIZE, FLAT_THICKNESS: FT } = dimensions;
      const boxOf = (p) => {
        const h = FLAT_SIZE / 2;
        return [p.x - h, p.x + h, p.y, p.y + FT, p.z - h, p.z + h];
      };
      const depthOf = (a, b) =>
        Math.min(
          Math.min(a[1], b[1]) - Math.max(a[0], b[0]),
          Math.min(a[3], b[3]) - Math.max(a[2], b[2]),
          Math.min(a[5], b[5]) - Math.max(a[4], b[4])
        );
      const out = [];
      const grid = [...Array(31).keys()].map((i) => 1.5 + i * 0.05);
      for (const size of [3, 4]) {
        const own =
          lights.shadowCeilings(layout.boardLayout(metrics[size], { size }))
            .key - 0.05;
        const off = (size - 1) / 2;
        const piece = (id, square, y = 0) => ({
          id,
          color: 1,
          kind: "flat",
          square,
          x: square.charCodeAt(0) - 97 - off,
          y,
          z: off - (Number(square.slice(1)) - 1),
          yaw: 0,
        });
        for (const ceiling of [own, ...grid])
          for (let n = 2; n <= 16; n++) {
            if (n * FT + FT > ceiling + 0.5) {
              continue;
            }
            const tall = [...Array(n).keys()].map((i) =>
              piece(`s${i}`, "b1", i * FT)
            );
            const from = piece("m", "a1");
            const to = piece("m", "c1");
            const into = (old) => {
              motion.setOldMotion(old);
              try {
                const m = {
                  ...motion
                    .motionsFor([...tall, from], [...tall, to], {
                      animate: true,
                      ceiling,
                    })
                    .find((m) => m.id === "m"),
                  from,
                  to,
                };
                let deepest = 0;
                for (let ms = 0; ms <= m.duration * 1000; ms++) {
                  const box = boxOf(motion.placementAt(m, ms / 1000));
                  tall.forEach((p) => {
                    deepest = Math.max(deepest, depthOf(box, boxOf(p)));
                  });
                }
                return deepest;
              } finally {
                motion.setOldMotion(false);
              }
            };
            out.push({
              size,
              n,
              ceiling,
              own: ceiling === own,
              now: into(false),
              old: into(true),
            });
          }
      }
      return out;
    },
    { 3: motionMetrics(3, false), 4: motionMetrics(4, false) }
  );
  test.info().annotations.push({
    type: "depths at the scene's ceiling",
    description: rows
      .filter(({ own }) => own)
      .map(
        ({ size, n, now, old }) =>
          `${size}x${size} ${n}: ${now.toFixed(3)} (old ${old.toFixed(3)})`
      )
      .join("; "),
  });
  const wrong = rows
    .filter(({ now, old }) =>
      // Clear where the old arc cleared; over a stack too tall for any arc
      // under the ceiling, no deeper than the old (the flat arch has no
      // launch, which held it lower: 0.171 against 0.152 for 15 flats on
      // 4x4, and 0.006 into 9 flats under 1.9 where the old was clear)
      old <= 0.005 ? now > 0.005 : now > old + 0.005
    )
    .map(
      ({ size, n, ceiling, now, old }) =>
        `${size}x${size}, ${n} flats, ceiling ${ceiling.toFixed(2)}: ` +
        `${now.toFixed(3)} (old ${old.toFixed(3)})`
    );
  expect(rows.length).toBeGreaterThan(700);
  expect(wrong).toEqual([]);
});

// A flight setting off as a moving piece crosses over where it leaves (on
// 8x8, a flat in flight from h4 to c2 passing over g3 as a capstone sets
// off from g3 to a6): it cannot rise over that piece before it has left,
// so that piece does not drive its arch up (it asked for 833 squares); it
// is as high as the rest of its way needs, as it is with no piece in the
// air at all
test("a flight that a passing piece meets as it sets off arches no higher for it", async ({
  page,
}) => {
  const { alone, crossed } = await page.evaluate(async () => {
    const { motion, dimensions } = await window.app.$scene3d();
    const FT = dimensions.FLAT_THICKNESS;
    const piece = (id, square, y = 0, kind = "flat") => ({
      id,
      color: 1,
      kind,
      square,
      x: square.charCodeAt(0) - 97 - 3.5,
      y,
      z: 3.5 - (Number(square.slice(1)) - 1),
      yaw: 0,
    });
    const tall = [0, 1].map((i) => piece(`s${i}`, "f3", i * FT));
    const [a0, a1] = [piece("A", "h4"), piece("A", "c2")];
    const [b0, b1] = [piece("B", "g3", 0, "cap"), piece("B", "a6", 0, "cap")];
    const flight = motion
      .motionsFor([...tall, a0, b0], [...tall, a1, b0], { animate: true })
      .find((m) => m.id === "A");
    const elapsed = 0.148;
    const mA = { delay: 0, ...flight, from: a0, to: a1, elapsed };
    const arcOf = (shown, keep) =>
      motion
        .motionsFor([...tall, ...shown, b0], [...tall, a1, b1], {
          animate: true,
          keep,
        })
        .find((m) => m.id === "B").h;
    return {
      alone: arcOf([], new Map()),
      crossed: arcOf([motion.placementAt(mA, elapsed)], new Map([["A", mA]])),
    };
  });
  expect(alone).toBeGreaterThan(1);
  expect(crossed).toBeLessThanOrEqual(alone + 0.05);
});

// A hand sent on mid-slide goes on at the speed it had, and turns onto its
// own way soon enough to arrive without passing its square: a hand of three
// slid from b1 to c1, sent on to d1, back to b1, or aside to c2, 0.05 to
// 0.2 s into its slide. Less than 0.01 square past its square at any time,
// and within 0.01 of it 50 ms before it lands (a carry held on its whole
// way passed it by 0.11, and was 0.05 off 50 ms before landing)
test("a hand sent on arrives without passing its square", async ({ page }) => {
  const rows = await page.evaluate(async () => {
    const { motion, dimensions } = await window.app.$scene3d();
    const FT = dimensions.FLAT_THICKNESS;
    const LIFT = 3 * FT;
    const piece = (id, square, i) => ({
      id,
      color: 1,
      kind: "flat",
      square,
      x: square.charCodeAt(0) - 97 - 2.5,
      y: i * FT + LIFT,
      z: 2.5 - (Number(square.slice(1)) - 1),
      yaw: 0,
      lifted: true,
    });
    const hand = (square) => [0, 1, 2].map((i) => piece(`h${i}`, square, i));
    const runs = (from, to, list) =>
      motion.motionsFor(from, to, { animate: true }).map((m) => ({
        delay: 0,
        ...m,
        from: list.find((p) => p.id === m.id),
        to: to.find((p) => p.id === m.id),
      }));
    const out = [];
    for (const next of ["d1", "b1", "c2"]) {
      for (const tau of [0.05, 0.1, 0.15, 0.2]) {
        const first = runs(hand("b1"), hand("c1"), hand("b1"));
        const shown = first.map((m) => {
          const p = motion.placementAt(m, tau - 1e-3);
          const q = motion.placementAt(m, tau);
          return {
            ...q,
            velocity: [
              (q.x - p.x) / 1e-3,
              (q.y - p.y) / 1e-3,
              (q.z - p.z) / 1e-3,
            ],
          };
        });
        const m = runs(shown, hand(next), shown)[0];
        const length = Math.hypot(m.to.x - m.from.x, m.to.z - m.from.z);
        const [dx, dz] = [
          (m.to.x - m.from.x) / length,
          (m.to.z - m.from.z) / length,
        ];
        let past = 0;
        for (let ms = 0; ms <= m.duration * 1000; ms++) {
          const p = motion.placementAt(m, ms / 1000);
          past = Math.max(past, (p.x - m.to.x) * dx + (p.z - m.to.z) * dz);
        }
        const late = motion.placementAt(m, m.duration - 0.05);
        out.push({
          next,
          tau,
          carried: Boolean(m.carry),
          past,
          late: Math.hypot(late.x - m.to.x, late.y - m.to.y, late.z - m.to.z),
        });
      }
    }
    return out;
  });
  rows.forEach(({ next, tau, carried, past, late }) => {
    const label = `to ${next} at ${tau} s`;
    expect(carried, label).toBe(true);
    expect(past, label).toBeLessThan(0.01);
    expect(late, label).toBeLessThan(0.01);
  });
});

// A hand sent on soon after its last tap, while the piece it set down there
// still rises under it onto a taller stack (on 6x6: a hand of 3 or 4 slid
// from b1 to c1, sent on to d1 0.01 to 0.1 s later, as the scene sends it,
// with the motion it had): rather than leap clear of that piece (up to 7.3
// squares higher than it needed, peaking 9.7 squares above the board where
// 2.44 would do), it goes on with it a while and sets off late. Its lowest
// piece peaks no more than about half a square (0.55) above what it must
// clear: the highest of its own way (as a slide from where it is drawn,
// with no rise), its two ends, and the tops of what its footprint passes
// over on its way. It lands when it would have, sets off no later than
// half its time, and touches nothing (sampled every 0.5 ms). A tap on a
// hand at rest sets off at once.
test("a hand sent on soon after its last tap sets off late rather than leaping", async ({
  page,
}) => {
  const { rows, still } = await page.evaluate(async () => {
    const { motion, dimensions } = await window.app.$scene3d();
    const FT = dimensions.FLAT_THICKNESS;
    const { FLAT_SIZE } = dimensions;
    const LIFT = 3 * FT;
    const piece = (id, square, i, lifted = false) => ({
      id,
      color: 1,
      kind: "flat",
      square,
      x: square.charCodeAt(0) - 97 - 2.5,
      y: i * FT + (lifted ? LIFT : 0),
      z: 2.5 - (Number(square.slice(1)) - 1),
      yaw: 0,
      ...(lifted ? { lifted: true } : {}),
    });
    const stackOn = (square, n) =>
      [...Array(n).keys()].map((i) => piece(`${square}s${i}`, square, i));
    const boxOf = (p) => {
      const h = FLAT_SIZE / 2;
      return [p.x - h, p.x + h, p.y, p.y + FT, p.z - h, p.z + h];
    };
    const depthOf = (a, b) =>
      Math.min(
        Math.min(a[1], b[1]) - Math.max(a[0], b[0]),
        Math.min(a[3], b[3]) - Math.max(a[2], b[2]),
        Math.min(a[5], b[5]) - Math.max(a[4], b[4])
      );
    const runs = (from, to, options) =>
      new Map(
        motion.motionsFor(from, to, { animate: true, ...options }).map((m) => [
          m.id,
          {
            delay: 0,
            ...m,
            from: from.find((p) => p.id === m.id),
            to: to.find((p) => p.id === m.id),
          },
        ])
      );
    const rows = [];
    let still = null;
    for (const k of [3, 4])
      for (const a of [0, 3])
        for (const b of [0, 6, 12])
          for (const c of [0, 6, 12])
            for (const tau of [0.01, 0.02, 0.04, 0.06, 0.08, 0.1]) {
              const stand = [
                ...stackOn("b1", a),
                ...stackOn("c1", b),
                ...stackOn("d1", c),
              ];
              const hand = [...Array(k).keys()].map((i) =>
                piece(`h${i}`, "b1", a + i, true)
              );
              // The first tap: the hand at rest, the bottom piece set down
              // on c1, the rest held over it
              const over = hand.map((p, i) =>
                i ? piece(p.id, "c1", b + i, true) : piece(p.id, "c1", b)
              );
              const first = runs([...stand, ...hand], [...stand, ...over]);
              if (!still) {
                still = [...first.values()].map(({ delay }) => delay);
              }
              // The next, `tau` later: the next piece set down on d1
              const on = over.map((p, i) =>
                i === 0
                  ? p
                  : i === 1
                  ? piece(p.id, "d1", c)
                  : piece(p.id, "d1", c + i - 1, true)
              );
              const keep = new Map();
              const shown = over.map((p) => {
                const m = first.get(p.id);
                const q = motion.placementAt(m, tau);
                if (p.id === "h0") {
                  keep.set(p.id, { ...m, elapsed: tau });
                  return q;
                }
                const r = motion.placementAt(m, tau - 1e-3);
                return {
                  ...q,
                  velocity: [
                    (q.x - r.x) / 1e-3,
                    (q.y - r.y) / 1e-3,
                    (q.z - r.z) / 1e-3,
                  ],
                  prior: { ...m, elapsed: tau },
                };
              });
              const next = runs([...stand, ...shown], [...stand, ...on], {
                keep,
              });
              const at = (id, t) =>
                id === "h0"
                  ? motion.placementAt(first.get("h0"), tau + t)
                  : next.has(id)
                  ? motion.placementAt(next.get(id), t)
                  : on.find((p) => p.id === id);
              const h1 = next.get("h1");
              // What it must clear, and how high it goes
              const plain = { ...h1, delay: 0, duration: 0.3 };
              ["h", "carry", "prior", "depart"].forEach((key) => {
                delete plain[key];
              });
              let need = Math.max(h1.from.y, h1.to.y);
              let peak = -Infinity;
              let deepest = 0;
              const end = Math.max(
                ...[...next.values()].map((m) => motion.motionEnd(m))
              );
              for (let s = 0; s * 5e-4 <= end + 1e-9; s++) {
                const t = s * 5e-4;
                const placed = on.map((p) => at(p.id, t));
                const boxes = placed.map(boxOf);
                const mine = boxes[1];
                need = Math.max(need, motion.placementAt(plain, t).y);
                peak = Math.max(peak, placed[1].y);
                // (what its footprint passes over: the piece under it, the
                // stacks)
                [boxes[0], ...stand.map(boxOf)].forEach((box) => {
                  if (
                    mine[0] < box[1] - 0.004 &&
                    mine[1] > box[0] + 0.004 &&
                    mine[4] < box[5] - 0.004 &&
                    mine[5] > box[4] + 0.004
                  ) {
                    need = Math.max(need, box[3]);
                  }
                });
                boxes.forEach((box, i) => {
                  [...boxes.slice(i + 1), ...stand.map(boxOf)].forEach(
                    (other) => {
                      deepest = Math.max(deepest, depthOf(box, other));
                    }
                  );
                });
              }
              rows.push({
                label: `${k} in hand, b1 ${a}, c1 ${b}, d1 ${c}, ${tau} s`,
                above: peak - need,
                deepest,
                delays: [...next.values()].map(({ delay }) => delay),
                lands: [...next.values()].map(
                  ({ delay, duration }) => delay + duration
                ),
              });
            }
    return { rows, still };
  });
  const late = rows.flatMap(({ delays }) => delays.filter((d) => d > 0));
  test.info().annotations.push({
    type: "late departures",
    description: `${late.length} of ${rows.reduce(
      (n, { delays }) => n + delays.length,
      0
    )} motions, the most ${late.length ? Math.max(...late).toFixed(3) : 0} s`,
  });
  expect(still.every((delay) => delay === 0)).toBe(true);
  // (the case that leapt highest: 9.73 squares up, where 2.44 would do)
  expect(
    rows.some(({ label }) => label === "3 in hand, b1 0, c1 12, d1 12, 0.02 s")
  ).toBe(true);
  const wrong = rows.flatMap(({ label, above, deepest, delays, lands }) => [
    ...(above > 0.55
      ? [`${label}: ${above.toFixed(3)} above what it clears`]
      : []),
    ...(deepest > 0.005 ? [`${label}: ${deepest.toFixed(4)} deep`] : []),
    ...(delays.some((d) => d > 0.15)
      ? [`${label}: sets off ${Math.max(...delays)} s late`]
      : []),
    ...(lands.some((t) => Math.abs(t - 0.3) > 1e-9)
      ? [`${label}: lands at ${lands}`]
      : []),
  ]);
  expect(wrong).toEqual([]);
});

// A flight setting off from under or beside a piece in flight (on 8x8, a
// flat in flight as another piece sets off; the five that touched it, 0.008
// to 0.133 deep, and 600 random draws of them): it cannot rise clear of that
// piece before it has left, so it waits till their ways part, and lands
// when it would have. Neither touches the other (sampled every 0.25 ms for
// the five, 0.5 ms for the rest), and the draws ask no more arches over 3
// squares high than before (1). So too a capstone flattening a wall, which
// still rides it down, and a spread of two from one square, which sets off
// late as one (the reviewer's draws: seed 11, 600 of each: before, 3 and 4
// touched, up to 0.19 deep, and two spreads' pieces set off apart). And the
// reviewer's later draws of those: two capstones that set off late on arches
// 111 and 146 squares high, five that the latest delay tried left touching
// (0.09 to 0.28 deep), and two that rose 384 and 60.6 squares setting off at
// once: none rises past its floor and two squares more than it would at once
// (both of those 0.5), nor past the scene's ceiling, and none touches more
// than it did at once
test("a flight setting off under a piece in flight waits for it rather than touching", async ({
  page,
}) => {
  const { rows, tall } = await page.evaluate(async (metrics) => {
    const { motion, dimensions, layout, lights } = await window.app.$scene3d();
    const FT = dimensions.FLAT_THICKNESS;
    const ceilingOf = (size) =>
      lights.shadowCeilings(layout.boardLayout(metrics, { size })).key - 0.05;
    const ceiling = ceilingOf(8);
    const piece = (id, square, y = 0, kind = "flat", size = 8) => ({
      id,
      color: 1,
      kind,
      square,
      x: square.charCodeAt(0) - 97 - (size - 1) / 2,
      y,
      z: (size - 1) / 2 - (Number(square.slice(1)) - 1),
      yaw: 0,
    });
    const depthOf = (a, b) =>
      Math.min(
        Math.min(a[1], b[1]) - Math.max(a[0], b[0]),
        Math.min(a[3], b[3]) - Math.max(a[2], b[2]),
        Math.min(a[5], b[5]) - Math.max(a[4], b[4])
      );
    const { FLAT_SIZE, PIECE_HEIGHT } = dimensions;
    const box = (p) => {
      const h = FLAT_SIZE / 2;
      const tall = p.kind === "cap" ? PIECE_HEIGHT.cap : FT;
      return [p.x - h, p.x + h, p.y, p.y + tall, p.z - h, p.z + h];
    };
    const cross = ({ a0, a1, b0, b1, kind, tallSq, tallN, e }, step, top) => {
      const stack = [...Array(tallN).keys()].map((i) =>
        piece(`s${i}`, tallSq, i * FT)
      );
      const [A0, A1] = [piece("A", a0), piece("A", a1)];
      const [B0, B1] = [piece("B", b0, 0, kind), piece("B", b1, 0, kind)];
      const options = { animate: true, ceiling: top };
      const flight = motion
        .motionsFor([...stack, A0, B0], [...stack, A1, B0], options)
        .find((m) => m.id === "A");
      const mA = { delay: 0, ...flight, from: A0, to: A1, elapsed: e };
      const mB = {
        delay: 0,
        ...motion
          .motionsFor(
            [...stack, motion.placementAt(mA, e), B0],
            [...stack, A1, B1],
            { ...options, keep: new Map([["A", mA]]) }
          )
          .find((m) => m.id === "B"),
        from: B0,
        to: B1,
      };
      let deepest = 0;
      for (let k = 0; k * step < motion.motionEnd(mB); k++) {
        const t = k * step;
        deepest = Math.max(
          deepest,
          depthOf(
            box(motion.placementAt(mA, e + t)),
            box(motion.placementAt(mB, t))
          )
        );
      }
      return {
        label: `${a0}>${a1} x ${b0}>${b1}${top < Infinity ? " (ceiling)" : ""}`,
        deepest,
        h: mB.h,
        delay: mB.delay,
        lands: mB.delay + mB.duration - motion.arcDuration(B0, B1),
      };
    };
    const rows = [];
    // The five, exactly
    [
      {
        a0: "c3",
        a1: "h4",
        b0: "h6",
        b1: "f3",
        kind: "flat",
        tallSq: "a3",
        tallN: 2,
        e: 0.20579077148437497,
      },
      {
        a0: "c7",
        a1: "b3",
        b0: "c6",
        b1: "g8",
        kind: "cap",
        tallSq: "g1",
        tallN: 0,
        e: 0.048198147296905525,
      },
      {
        a0: "d1",
        a1: "h1",
        b0: "g1",
        b1: "d7",
        kind: "cap",
        tallSq: "g4",
        tallN: 2,
        e: 0.20310827064514161,
      },
      {
        a0: "e6",
        a1: "b3",
        b0: "c4",
        b1: "f2",
        kind: "flat",
        tallSq: "d3",
        tallN: 8,
        e: 0.19550747680664063,
      },
      {
        a0: "g6",
        a1: "g2",
        b0: "g4",
        b1: "a3",
        kind: "cap",
        tallSq: "c7",
        tallN: 4,
        e: 0.1319915056228638,
      },
    ].forEach((one) => {
      rows.push(cross(one, 2.5e-4, Infinity));
      rows.push(cross(one, 2.5e-4, ceiling));
    });
    // The draws (the reviewer's: seed 7, a tall stack of up to 8 flats)
    let seed = 7;
    const rnd = () =>
      (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const square = () =>
      String.fromCharCode(97 + Math.floor(rnd() * 8)) +
      (1 + Math.floor(rnd() * 8));
    let tall = 0;
    for (let trial = 0; trial < 600; trial++) {
      const [a0, a1, b0, b1] = [square(), square(), square(), square()];
      if (new Set([a0, a1, b0, b1]).size < 4) continue;
      const kind = rnd() < 0.3 ? "cap" : "flat";
      const tallSq = square();
      const tallN = Math.floor(rnd() * 9);
      if ([a0, a1, b0, b1].includes(tallSq)) continue;
      const flight = motion
        .motionsFor([piece("A", a0)], [piece("A", a1)], { animate: true })
        .find((m) => m.id === "A");
      const e = rnd() * flight.duration * 0.8;
      const row = cross(
        { a0, a1, b0, b1, kind, tallSq, tallN, e },
        5e-4,
        Infinity
      );
      rows.push(row);
      if (row.h > 3) tall++;
    }
    // A capstone flattening a wall (`perch`), or a spread of two from one
    // square (one clock), setting off as A flies
    const several = (
      spread,
      { a0, a1, b0, b1, b2, tallSq, tallN, e, size = 8 }
    ) => {
      const at = (id, square, y = 0, kind = "flat") =>
        piece(id, square, y, kind, size);
      const stack = [...Array(tallN).keys()].map((i) =>
        at(`s${i}`, tallSq, i * FT)
      );
      const [A0, A1] = [at("A", a0), at("A", a1)];
      const [from, to] = spread
        ? [
            [at("B", b0), at("C", b0, FT)],
            [at("B", b1), at("C", b2)],
          ]
        : [
            [at("B", b0, 0, "cap"), at("W", b1, 0, "wall")],
            [at("B", b1, FT, "cap"), at("W", b1)],
          ];
      const options = { animate: true };
      const flight = motion
        .motionsFor([...stack, A0, ...from], [...stack, A1, ...from], options)
        .find((m) => m.id === "A");
      const mA = { delay: 0, ...flight, from: A0, to: A1, elapsed: e };
      const arcs = motion
        .motionsFor(
          [...stack, motion.placementAt(mA, e), ...from],
          [...stack, A1, ...to],
          { ...options, keep: new Map([["A", mA]]) }
        )
        .filter((m) => m.id !== "A" && m.kind === "arc")
        .map((m) => ({
          delay: 0,
          ...m,
          from: from.find((p) => p.id === m.id),
          to: to.find((p) => p.id === m.id),
        }));
      const end = Math.max(...arcs.map((m) => motion.motionEnd(m)));
      let deepest = 0;
      for (let k = 0; k * 5e-4 < end; k++) {
        const t = k * 5e-4;
        const a = box(motion.placementAt(mA, e + t));
        arcs.forEach((m) => {
          deepest = Math.max(
            deepest,
            depthOf(a, box(motion.placementAt(m, t)))
          );
        });
      }
      const late = arcs.map(({ delay }) => delay);
      // (how far each arc rises past its floor and two squares more)
      const squares = (m) =>
        Math.max(
          Math.abs(m.from.square.charCodeAt(0) - m.to.square.charCodeAt(0)),
          Math.abs(
            Number(m.from.square.slice(1)) - Number(m.to.square.slice(1))
          )
        );
      return {
        label: `${spread ? "spread" : "perch"} ${a0}>${a1} x ${b0}>${b1}${
          spread ? "," + b2 : ""
        }`,
        h: Math.max(...arcs.map(({ h }) => h)),
        past: Math.max(
          ...arcs.map(
            (m) =>
              m.h - (motion.ARC_FLOOR + motion.ARC_PER_SQUARE * squares(m) + 2)
          )
        ),
        deepest,
        delay: Math.max(...late),
        together: late.every((delay) => delay === late[0]),
        lands: Math.max(
          ...arcs.map(({ delay, duration, ...m }) =>
            Math.abs(delay + duration - motion.arcDuration(m.from, m.to))
          )
        ),
      };
    };
    [false, true].forEach((spread) => {
      seed = 11;
      for (let trial = 0; trial < 600; trial++) {
        const [a0, a1, b0, b1, b2] = [
          square(),
          square(),
          square(),
          square(),
          square(),
        ];
        if (new Set([a0, a1, b0, b1, b2]).size < 5) continue;
        const tallSq = square();
        const tallN = Math.floor(rnd() * 9);
        if ([a0, a1, b0, b1, b2].includes(tallSq)) continue;
        const flight = motion
          .motionsFor([piece("A", a0)], [piece("A", a1)], { animate: true })
          .find((m) => m.id === "A");
        const e = rnd() * flight.duration * 0.8;
        rows.push(several(spread, { a0, a1, b0, b1, b2, tallSq, tallN, e }));
      }
    });
    // The reviewer's later draws (fresh, on 6x6 and 8x8), with how high each
    // rose and how deep it touched setting off at once
    [
      // late, 111 and 146 squares high, touching as deep as at once
      ["perch", 6, "a1>e3 x d2>d3", 0.008321863766759635, "c1:7", 0.5, 0.166],
      ["perch", 6, "a1>e6 x c6>d5", 0.03896158939227462, "f6:5", 0.5, 0.216],
      // clear 5 to 10 ms past 0.15 s
      ["perch", 6, "b1>a6 x a5>b2", 0.23730818450823424, "a1:4", 0.8, 0],
      ["perch", 8, "g6>c1 x d2>f8", 0.21766663151979443, "e3:1", 1.25, 0],
      ["perch", 8, "d4>h1 x g2>d8", 0.15153188070841137, "a1:1", 1.25, 0],
      ["perch", 8, "h4>a5 x b5>g7", 0.3732004310265184, "b6:1", 1.1, 0],
      ["spread", 8, "h4>a5 x b5>g7,h3", 0.3732004310265184, "b6:1", 1.25, 0],
      // at once, 384 and 60.6 squares high: a mover still over where it
      // lands as it lands, which no height clears (held under the ceiling
      // only: setting off at once, as these do, they may rise as they need,
      // and they still touch)
      [
        "perch",
        8,
        "b5>h3 x f3>g3",
        0.16364279869012535,
        "g8:4",
        Infinity,
        Infinity,
      ],
      [
        "spread",
        8,
        "d2>b8 x a8>h5,b7",
        0.16330140056088568,
        "e3:0",
        Infinity,
        Infinity,
      ],
    ].forEach(([kind, size, label, e, stand, before, touched]) => {
      const [, a0, a1, b0, b1, b2] = label.match(
        /(\w+)>(\w+) x (\w+)>(\w+)(?:,(\w+))?/
      );
      const [tallSq, tallN] = stand.split(":");
      const row = several(kind === "spread", {
        a0,
        a1,
        b0,
        b1,
        b2,
        tallSq,
        tallN: Number(tallN),
        e,
        size,
      });
      rows.push({
        ...row,
        label: `${row.label} (${size}x${size})`,
        before,
        touched,
        ceiling: ceilingOf(size),
      });
    });
    return { rows, tall };
  }, motionMetrics(8, false));
  const late = rows.filter(({ delay }) => delay > 0);
  test.info().annotations.push({
    type: "late departures",
    description: `${late.length} of ${rows.length}, the most ${
      late.length ? Math.max(...late.map(({ delay }) => delay)).toFixed(3) : 0
    } s`,
  });
  expect(rows.length).toBeGreaterThan(1400);
  const wrong = rows.flatMap(
    ({
      label,
      deepest,
      lands,
      together = true,
      h,
      past,
      before = Infinity,
      touched = 0,
      ceiling = Infinity,
    }) => [
      ...(deepest > Math.max(touched, 0.005)
        ? [`${label}: ${deepest.toFixed(4)} deep`]
        : []),
      ...(past > 1e-9 && h > before + 1e-9
        ? [
            `${label}: rises ${h.toFixed(2)}, ${past.toFixed(
              2
            )} past its floor and 2`,
          ]
        : []),
      ...(h > ceiling
        ? [`${label}: rises ${h.toFixed(2)}, over the ceiling`]
        : []),
      ...(Math.abs(lands) > 1e-9 ? [`${label}: lands ${lands} s off`] : []),
      ...(together ? [] : [`${label}: sets off apart`]),
    ]
  );
  expect(wrong).toEqual([]);
  expect(
    late.filter(({ label }) => /^perch/.test(label)).length
  ).toBeGreaterThan(0);
  expect(
    late.filter(({ label }) => /^spread/.test(label)).length
  ).toBeGreaterThan(0);
  expect(tall).toBeLessThanOrEqual(1);
});

// Planning a late departure is cheap, so that a move that sets off late does
// not hold up the frames of what is in flight: it tries delays by their
// paths alone, a few steps apart and then a step at a time, and plans the
// shape once (motion.planStats counts each path sampled end to end). The
// worst crossing (d1>h1 x g1>d7, 0.12 s late) sampled 25 paths before, and
// the late hand that samples most (4 in hand, b1 0, c1 12, d1 10, sent on
// 0.01 s after its tap) 289; neither plan changes.
test("planning a late departure samples few paths", async ({ page }) => {
  const counts = await page.evaluate(async () => {
    const { motion, dimensions } = await window.app.$scene3d();
    const FT = dimensions.FLAT_THICKNESS;
    const LIFT = 3 * FT;
    const counted = (plan) => {
      motion.planStats.paths = 0;
      const planned = plan();
      return { paths: motion.planStats.paths, planned };
    };
    // The crossing, on 8x8
    const at8 = (id, square, y = 0, kind = "flat") => ({
      id,
      color: 1,
      kind,
      square,
      x: square.charCodeAt(0) - 97 - 3.5,
      y,
      z: 3.5 - (Number(square.slice(1)) - 1),
      yaw: 0,
    });
    const stack = [0, 1].map((i) => at8(`s${i}`, "g4", i * FT));
    const [A0, A1] = [at8("A", "d1"), at8("A", "h1")];
    const [B0, B1] = [at8("B", "g1", 0, "cap"), at8("B", "d7", 0, "cap")];
    const flight = motion
      .motionsFor([...stack, A0, B0], [...stack, A1, B0], { animate: true })
      .find((m) => m.id === "A");
    const e = 0.20310827064514161;
    const mA = { delay: 0, ...flight, from: A0, to: A1, elapsed: e };
    const crossing = counted(() =>
      motion
        .motionsFor(
          [...stack, motion.placementAt(mA, e), B0],
          [...stack, A1, B1],
          { animate: true, keep: new Map([["A", mA]]) }
        )
        .find((m) => m.id === "B")
    );
    // The hand, on 6x6
    const at6 = (id, square, i, lifted = false) => ({
      id,
      color: 1,
      kind: "flat",
      square,
      x: square.charCodeAt(0) - 97 - 2.5,
      y: i * FT + (lifted ? LIFT : 0),
      z: 2.5 - (Number(square.slice(1)) - 1),
      yaw: 0,
      ...(lifted ? { lifted: true } : {}),
    });
    const stackOn = (square, n) =>
      [...Array(n).keys()].map((i) => at6(`${square}s${i}`, square, i));
    const stand = [...stackOn("c1", 12), ...stackOn("d1", 10)];
    const hand = [0, 1, 2, 3].map((i) => at6(`h${i}`, "b1", i, true));
    const over = hand.map((p, i) =>
      i ? at6(p.id, "c1", 12 + i, true) : at6(p.id, "c1", 12)
    );
    const first = new Map(
      motion
        .motionsFor([...stand, ...hand], [...stand, ...over], {
          animate: true,
        })
        .map((m) => [
          m.id,
          {
            delay: 0,
            ...m,
            from: hand.find((p) => p.id === m.id),
            to: over.find((p) => p.id === m.id),
          },
        ])
    );
    const tau = 0.01;
    const on = over.map((p, i) =>
      i === 0
        ? p
        : i === 1
        ? at6(p.id, "d1", 10)
        : at6(p.id, "d1", 10 + i - 1, true)
    );
    const keep = new Map();
    const shown = over.map((p) => {
      const m = first.get(p.id);
      const q = motion.placementAt(m, tau);
      if (p.id === "h0") {
        keep.set(p.id, { ...m, elapsed: tau });
        return q;
      }
      const r = motion.placementAt(m, tau - 1e-3);
      return {
        ...q,
        velocity: [(q.x - r.x) / 1e-3, (q.y - r.y) / 1e-3, (q.z - r.z) / 1e-3],
        prior: { ...m, elapsed: tau },
      };
    });
    const sent = counted(() =>
      motion.motionsFor([...stand, ...shown], [...stand, ...on], {
        animate: true,
        keep,
      })
    );
    return {
      crossing: { paths: crossing.paths, delay: crossing.planned.delay },
      hand: {
        paths: sent.paths,
        delays: sent.planned.map(({ delay }) => delay),
      },
    };
  });
  expect(counts.crossing.delay).toBeCloseTo(0.12, 9);
  expect(counts.crossing.paths).toBeLessThanOrEqual(12);
  expect(Math.min(...counts.hand.delays)).toBeGreaterThan(0);
  expect(counts.hand.paths).toBeLessThanOrEqual(160);
});
