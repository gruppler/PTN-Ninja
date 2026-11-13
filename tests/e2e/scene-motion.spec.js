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

// A full 6×6 board, one flat per square, run in the page: the placements
// `from` and the ones `to` that `map` gives each [x, z]
const BOARD = () => {
  const list = [];
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 6; j++) {
      list.push({
        id: `p${i}${j}`,
        kind: "flat",
        x: i - 2.5,
        y: 0,
        z: j - 2.5,
        yaw: 0,
      });
    }
  }
  return list;
};

test("a turn keeps the pieces on the board and apart", async ({ page }) => {
  const failures = await page.evaluate(async (BOARD) => {
    const { motion } = await window.app.$scene3d();
    const board = new Function(`return (${BOARD})()`)();
    const failures = [];
    [Math.PI / 2, -Math.PI / 2, Math.PI].forEach((angle) => {
      const to = board.map((p) => ({
        ...p,
        x: p.x * Math.cos(angle) - p.z * Math.sin(angle),
        z: p.x * Math.sin(angle) + p.z * Math.cos(angle),
      }));
      for (let k = 0; k <= 20; k++) {
        const t = k / 20;
        const at = board.map((p, i) => motion.turnAt(p, to[i], angle, t));
        at.forEach((p, i) => {
          if (Math.abs(p.x) + 0.25 > 3 || Math.abs(p.z) + 0.25 > 3) {
            failures.push(`${angle} t ${t}: ${p.id} off the board`);
          }
          for (let j = i + 1; j < at.length; j++) {
            const q = at[j];
            const apart = Math.max(
              Math.abs(p.x - q.x) - 0.5,
              Math.abs(p.z - q.z) - 0.5
            );
            if (!(apart > 1e-9)) {
              failures.push(`${angle} t ${t}: ${p.id} meets ${q.id}`);
            }
          }
        });
      }
      board.forEach((p, i) => {
        if (motion.turnAt(p, to[i], angle, 1) !== to[i]) {
          failures.push(`${angle}: t 1 isn't \`to\``);
        }
      });
    });
    return failures;
  }, BOARD.toString());
  expect(failures).toEqual([]);
});

test("a flip folds onto the mirror line", async ({ page }) => {
  const failures = await page.evaluate(async (BOARD) => {
    const { motion } = await window.app.$scene3d();
    const board = new Function(`return (${BOARD})()`)();
    // The flip's middle: where ease(t) is a half
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (motion.ease(mid) < 0.5) lo = mid;
      else hi = mid;
    }
    const half = (lo + hi) / 2;
    const failures = [];
    [
      // Across x: the mirror line is x = 0
      ["x", (p) => ({ ...p, x: -p.x }), (p) => Math.abs(p.x)],
      // Across the diagonal x = z
      [
        "diagonal",
        (p) => ({ ...p, x: p.z, z: p.x }),
        (p) => Math.abs(p.x - p.z),
      ],
    ].forEach(([name, mirror, offLine]) => {
      const to = board.map(mirror);
      board.forEach((p, i) => {
        const mid = motion.flipAt(p, to[i], half);
        if (Math.abs(mid.scale) > 1e-6) {
          failures.push(
            `${name}: ${p.id} has scale ${mid.scale} at the middle`
          );
        }
        if (offLine(mid) > 1e-6) {
          failures.push(`${name}: ${p.id} off the line at the middle`);
        }
      });
      for (let k = 0; k <= 20; k++) {
        const t = k / 20;
        const at = board.map((p, i) => motion.flipAt(p, to[i], t));
        at.forEach((p, i) => {
          for (let j = i + 1; j < at.length; j++) {
            const q = at[j];
            const scale = (r) => (r.scale === undefined ? 1 : r.scale);
            const reach = 0.25 * scale(p) + 0.25 * scale(q);
            const apart = Math.max(
              Math.abs(p.x - q.x) - reach,
              Math.abs(p.z - q.z) - reach
            );
            if (!(apart > 1e-9)) {
              failures.push(`${name} t ${t}: ${p.id} meets ${q.id}`);
            }
          }
        });
      }
      board.forEach((p, i) => {
        if (motion.flipAt(p, to[i], 1) !== to[i]) {
          failures.push(`${name}: t 1 isn't \`to\``);
        }
      });
    });
    return failures;
  }, BOARD.toString());
  expect(failures).toEqual([]);
});
