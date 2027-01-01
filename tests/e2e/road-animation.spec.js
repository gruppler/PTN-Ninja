// @ts-check
const { test, expect, openApp, loadPTN } = require("./helpers");
const {
  useWebGLArgs,
  choose,
  find,
  showing,
  hasWebGL,
  setUI,
  resetView3D,
} = require("./scene-helpers");

/**
 * A completed road lights up from the square that completed it out to its
 * ends, once the piece is down, and fades when the move is taken back: the
 * same on the 2D board and in 3D (utils/roadOrder.js).
 */

useWebGLArgs(test);

// White's c-file, but for c3, which completes it from the middle
const PTN = `[Size "5"]

1. a5 c1
2. c2 a4
3. c4 a3
4. c5 e4
5. c3
`;
const FILE = ["c1", "c2", "c3", "c4", "c5"];

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await setUI(page, "showRoads", false);
  await setUI(page, "animateBoard", true);
  await setUI(page, "animationSpeed", 0.5);
  await loadPTN(page, PTN);
  await page.evaluate(() => window.app.$store.dispatch("game/LAST"));
  await page.evaluate(() => window.app.$store.dispatch("game/PREV", {}));
  // (the road it leaves fades first)
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...document.querySelectorAll(".square .road > div")].every(
          (el) => getComputedStyle(el).opacity === "0"
        )
      )
    )
    .toBe(true);
});

test.afterEach(async ({ page }) => {
  await setUI(page, "animationSpeed", 1);
  await resetView3D(page);
});

// Steps by `action` and gives, for each square, when its centre was first
// seen above half its opacity and when under it (ms from the step), and the
// road's opacities at the first frame and the last
const follow = (page, action, in3D) =>
  page.evaluate(
    async ([action, in3D, file]) => {
      const read = () => {
        if (in3D) {
          const roads = window.__vm.BoardScene.scene.snapshot().roadSegments;
          return file.map((coord) => {
            const segment = roads.find(
              (s) => s.coord === coord && s.part === "center"
            );
            return segment ? segment.opacity : 0;
          });
        }
        return file.map((coord) =>
          Number(
            getComputedStyle(
              document.querySelector(
                `.square[data-coord="${coord}"] .road .center`
              )
            ).opacity
          )
        );
      };
      const frames = [];
      const start = performance.now();
      await window.app.$store.dispatch(action, {});
      while (performance.now() - start < 2500) {
        await new Promise((then) => requestAnimationFrame(then));
        frames.push({ t: performance.now() - start, at: read() });
      }
      const first = (test) =>
        file.map((_, i) => {
          const frame = frames.find(({ at }) => test(at[i]));
          return frame ? frame.t : null;
        });
      return {
        lit: first((opacity) => opacity > 0.4),
        dim: first((opacity) => opacity < 0.4),
        early: frames[0].at,
        end: frames[frames.length - 1].at,
      };
    },
    [action, in3D, FILE]
  );

for (const in3D of [false, true]) {
  test(`a road lights up outward from the move that completed it: ${
    in3D ? "3D" : "2D"
  }`, async ({ page }) => {
    test.setTimeout(120000);
    if (in3D) {
      test.skip(!(await hasWebGL(page)), "no WebGL");
      await choose(page, "3d");
      await expect(showing(page)).toHaveCount(1, { timeout: 60000 });
      await find(page, "BoardScene");
      await expect
        .poll(
          () =>
            page.evaluate(() => {
              const vm = window.__vm.BoardScene;
              return vm.scene.stats().background || vm.viewEasing();
            }),
          { timeout: 60000 }
        )
        .toBe(false);
    }

    const { lit, early, end } = await follow(page, "game/NEXT", in3D);
    expect(early).toEqual([0, 0, 0, 0, 0]);
    end.forEach((opacity) => expect(opacity).toBeCloseTo(0.8, 2));
    const [c1, c2, c3, c4, c5] = lit;
    // Not before the piece is down (0.3 s at 1x, and this is half that)
    expect(c3).toBeGreaterThan(500);
    [c2, c4].forEach((at) => expect(at).toBeGreaterThan(c3 + 50));
    expect(c1).toBeGreaterThan(c2 + 50);
    expect(c5).toBeGreaterThan(c4 + 50);

    // Taken back, it fades, all of it together
    const back = await follow(page, "game/PREV", in3D);
    back.early.forEach((opacity) => expect(opacity).toBeGreaterThan(0.4));
    back.end.forEach((opacity) => expect(opacity).toBe(0));
    const dims = back.dim;
    expect(Math.max(...dims) - Math.min(...dims)).toBeLessThan(40);
  });
}

test("with the board's animations off, a road is there at once", async ({
  page,
}) => {
  await setUI(page, "animateBoard", false);
  const { early } = await follow(page, "game/NEXT", false);
  early.forEach((opacity) => expect(opacity).toBeCloseTo(0.8, 2));
});
