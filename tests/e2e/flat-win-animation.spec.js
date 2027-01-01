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
 * A flat win's squares light up in a ripple from the last move, once its
 * piece is down, each flashing brighter before it settles, and fade together
 * when the move is taken back: the same on the 2D board and in 3D
 * (utils/flatWinOrder.js).
 */

useWebGLArgs(test);

// c1 fills the board
const PTN = `[Size "3"]
[TPS "1,2,1/2,1,2/1,2,x 2 5"]

5. -- c1
`;
// Ever further from c1
const LINE = ["c1", "b1", "a2", "a3"];

const drawn = (page, in3D) =>
  page.evaluate(([in3D, line]) => window.__flats(in3D, line), [in3D, LINE]);

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await setUI(page, "animateBoard", true);
  await setUI(page, "flatWinHighlights", true);
  await setUI(page, "animationSpeed", 0.5);
  await page.evaluate(() => {
    // The opacity of each square's player layer, as drawn
    window.__flats = (in3D, line) => {
      if (in3D) {
        const marks = window.__vm.BoardScene.scene.snapshot().squareMarksDrawn;
        return line.map((coord) => (marks[coord] || {}).player || 0);
      }
      return line.map((coord) =>
        Number(
          getComputedStyle(
            document.querySelector(`.square[data-coord="${coord}"] .hl.player`)
          ).opacity
        )
      );
    };
  });
  await loadPTN(page, PTN);
  await page.evaluate(() => window.app.$store.dispatch("game/LAST"));
  await page.evaluate(() => window.app.$store.dispatch("game/PREV", {}));
  await expect.poll(() => drawn(page, false)).toEqual([0, 0, 0, 0]);
});

test.afterEach(async ({ page }) => {
  await setUI(page, "animationSpeed", 1);
  await resetView3D(page);
});

// Steps by `action` and gives, for each square of LINE, when it was first
// lit (ms from the step) and how bright it got, and what the first frame and
// the last showed
const follow = (page, action, in3D) =>
  page.evaluate(
    async ([action, in3D, line]) => {
      const frames = [];
      const start = performance.now();
      await window.app.$store.dispatch(action, {});
      while (performance.now() - start < 3200) {
        await new Promise((then) => requestAnimationFrame(then));
        frames.push({
          t: performance.now() - start,
          at: window.__flats(in3D, line),
        });
      }
      return {
        lit: line.map((_, i) => {
          const frame = frames.find(({ at }) => at[i] > 0.1);
          return frame ? frame.t : null;
        }),
        peak: line.map((_, i) => Math.max(...frames.map(({ at }) => at[i]))),
        early: frames[0].at,
        end: frames[frames.length - 1].at,
      };
    },
    [action, in3D, LINE]
  );

for (const in3D of [false, true]) {
  test(`a flat win ripples out from the last move: ${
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

    const { lit, peak, early, end } = await follow(page, "game/NEXT", in3D);
    expect(early).toEqual([0, 0, 0, 0]);
    end.forEach((opacity) => expect(opacity).toBeCloseTo(0.4, 2));
    // Not before the piece is down (0.3 s at 1x, and this is half that)
    expect(lit[0]).toBeGreaterThan(500);
    lit.slice(1).forEach((at, i) => expect(at).toBeGreaterThan(lit[i] + 50));
    peak.forEach((opacity) => expect(opacity).toBeGreaterThan(0.55));

    // Taken back, they fade together, with no flash
    const back = await follow(page, "game/PREV", in3D);
    back.early.forEach((opacity) => expect(opacity).toBeGreaterThan(0.2));
    back.peak.forEach((opacity) => expect(opacity).toBeLessThan(0.41));
    back.end.forEach((opacity) => expect(opacity).toBe(0));
  });
}

test("with the board's animations off, a flat win is lit at once", async ({
  page,
}) => {
  await setUI(page, "animateBoard", false);
  const { early, peak } = await follow(page, "game/NEXT", false);
  early.forEach((opacity) => expect(opacity).toBeCloseTo(0.4, 2));
  peak.forEach((opacity) => expect(opacity).toBeCloseTo(0.4, 2));
});
