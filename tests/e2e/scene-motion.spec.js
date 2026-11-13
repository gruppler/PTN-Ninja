// @ts-check
// The paths of animated pieces: plain functions, no WebGL
const { test, expect, openApp } = require("./helpers");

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

test("a flip hops the pieces of each line in turn, never piled up", async ({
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
      const { PIECE_HEIGHT } = dimensions;
      const tops = ["flat", "wall", "cap"];
      const BOARDS = {
        // Five flats on every square
        five: [() => 5, () => "flat"],
        // Singles, five-stacks and ten-stacks, topped by every kind
        mix: [
          (i, j) => [1, 5, 10][(i * 7 + j * 3) % 3],
          (i, j) => tops[(i + 2 * j) % 3],
        ],
      };
      const MIRRORS = {
        // Across x = 0: a line is a row, z
        horizontal: [(p) => ({ ...p, x: -p.x }), (p) => p.z],
        // Across x = z: a line runs along x + z
        diagonal: [(p) => ({ ...p, x: p.z, z: p.x }), (p) => p.x + p.z],
      };
      const failures = [];
      const durations = {};
      [6, 8].forEach((size) =>
        Object.keys(BOARDS).forEach((name) =>
          Object.keys(MIRRORS).forEach((mirrorName) => {
            const label = `${size} ${name} ${mirrorName}`;
            const [mirror, lineOf] = MIRRORS[mirrorName];
            const from = board(dimensions, size, ...BOARDS[name]);
            const to = from.map(mirror);
            const movers = [];
            const still = [];
            from.forEach((p, i) => {
              if (p.x === to[i].x && p.z === to[i].z) still.push(p);
              else movers.push({ from: p, to: to[i] });
            });
            if (mirrorName === "diagonal" && !still.length) {
              failures.push(`${label}: nothing on the mirror line`);
            }
            const plan = motion.planFlip(movers, still);
            durations[label] = plan.duration;
            // Stacks, by square: their pieces, their height, their line
            const square = (p) => `${p.x},${p.z}`;
            const stacks = new Map();
            from.forEach((p) => {
              const key = square(p);
              const stack = stacks.get(key) || { pieces: [], height: 0 };
              stack.pieces.push(p);
              stack.height = Math.max(stack.height, p.y + PIECE_HEIGHT[p.kind]);
              stack.line = lineOf(p).toFixed(4);
              stacks.set(key, stack);
            });
            const tallest = {};
            stacks.forEach(({ line, height }) => {
              tallest[line] = Math.max(tallest[line] || 0, height);
            });
            const index = new Map(movers.map(({ from }, i) => [from.id, i]));
            const peak = new Map();
            for (let k = 0; k <= 160; k++) {
              const t = Math.min(1, (k + 0.43) / 160);
              const at = (p) =>
                index.has(p.id)
                  ? motion.flipAt(p, movers[index.get(p.id)].to, plan, t)
                  : p;
              const boxes = [];
              stacks.forEach((stack, key) => {
                const placed = stack.pieces.map(at);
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
                });
                peak.set(key, Math.max(peak.get(key) || 0, base.y));
                // The stack's bounds: a flat's square holds every piece's
                // footprint
                boxes.push({
                  key,
                  placed,
                  y0: base.y,
                  y1: base.y + stack.height,
                  outline: corners({ kind: "flat", x: base.x, z: base.z }),
                });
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
            stacks.forEach((stack, key) => {
              const bound = motion.ARC_CEILING + tallest[stack.line];
              if (peak.get(key) > bound + 1e-9) {
                failures.push(
                  `${label}: ${key} peaks at ${peak
                    .get(key)
                    .toFixed(2)}, over ${bound.toFixed(2)}`
                );
              }
            });
            movers.forEach(({ from, to }) => {
              if (motion.flipAt(from, to, plan, 1) !== to) {
                failures.push(
                  `${label}: ${from.id} doesn't land on its target`
                );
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
        )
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

test("an arc rises with the distance, between a floor and a ceiling", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { motion } = await window.app.$scene3d();
    const from = { x: 0, y: 0.2, z: 0 };
    const to = { x: 3, y: 0.6, z: 4 };
    const peak = motion.arcHeight(5);
    return {
      heights: [0, 0.5, 1, 2, 3, 4, 5, 6, 7, 10].map(motion.arcHeight),
      floor: motion.ARC_FLOOR,
      ceiling: motion.ARC_CEILING,
      start: motion.arcAt(from, to, peak, 0),
      middle: motion.arcAt(from, to, peak, 0.5),
      end: motion.arcAt(from, to, peak, 1),
      peak,
    };
  });
  const { heights, floor, ceiling } = result;
  heights.forEach((h, i) => {
    expect(h).toBeGreaterThanOrEqual(floor);
    expect(h).toBeLessThanOrEqual(ceiling);
    if (i) expect(h).toBeGreaterThanOrEqual(heights[i - 1]);
  });
  // A one-square hop is the floor; one of three rises above it; one across
  // the board stops at the ceiling
  expect(heights[2]).toBe(floor);
  expect(heights[4]).toBeGreaterThan(floor);
  expect(heights[9]).toBe(ceiling);
  expect(result.start).toEqual({ x: 0, y: 0.2, z: 0 });
  expect(result.end).toEqual({ x: 3, y: 0.6, z: 4 });
  expect(result.middle.x).toBeCloseTo(1.5, 9);
  expect(result.middle.z).toBeCloseTo(2, 9);
  expect(result.middle.y).toBeCloseTo(0.4 + result.peak, 9);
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
      far: motion.planFlip([far]),
      near: motion.planFlip([near]),
      none: motion.planFlip([]),
    };
    const landed = (mover, plan) => {
      const half = motion.flipAt(mover.from, mover.to, plan, 0.5);
      return {
        end: motion.flipAt(mover.from, mover.to, plan, 1) === mover.to,
        // Half-way through the time played, it is on its way
        moving: half.x > mover.from.x && half.x < mover.to.x,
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
  }
  expect(result.none).toBe(0);
});
