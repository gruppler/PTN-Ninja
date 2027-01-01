// @ts-check
// The round buttons over the board are md (42 px) wherever a line of them at
// md fits, on a phone held upright too, in 2D and 3D alike: they are sm only
// where md cannot fit. The 2D board makes room above itself for the row.
const { test, expect, loadPTN } = require("./helpers");
const {
  setUI,
  useWebGLArgs,
  hasWebGL,
  choose,
  showing,
  resetView3D,
} = require("./scene-helpers");

useWebGLArgs(test);

test.describe.configure({ timeout: 180000 });

const PTN = '[Size "6"]\n\n1. a1 f6 2. c3 d4';

test.afterEach(async ({ page }) => {
  await choose(page, "2d");
  await setUI(page, "board3D", false);
  await page.setViewportSize({ width: 1280, height: 720 });
});

// Each shown button's box, and the board container's, once none of it has
// changed for 30 frames (the footer, the drawers and the board's own
// observers settle at their own pace)
const measure = (page) =>
  page.evaluate(async () => {
    const rect = (el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    const shot = () => ({
      buttons: [...document.querySelectorAll(".board-toggles > .q-btn")].map(
        (btn) => {
          const r = btn.getBoundingClientRect();
          return [r.width, r.height];
        }
      ),
      buttonRects: [
        ...document.querySelectorAll(".board-toggles > .q-btn"),
      ].map(rect),
      board: rect(document.querySelector(".board-container")),
      space: rect(document.querySelector(".board-space")),
    });
    let last = JSON.stringify(shot());
    for (let same = 0, i = 0; same < 30 && i < 1200; i++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const now = JSON.stringify(shot());
      same = now === last ? same + 1 : 0;
      last = now;
    }
    return JSON.parse(last);
  });

// What of the board each button covers
const overBoard = ({ buttonRects, board }) =>
  buttonRects
    .filter(
      (b) =>
        b.left < board.right - 0.5 &&
        board.left < b.right - 0.5 &&
        b.top < board.bottom - 0.5 &&
        board.top < b.bottom - 0.5
    )
    .map((b) => `button at ${b.left},${b.top} over the board`);

const square = (px) => Array(5).fill([px, px]);

for (const [width, height] of [
  [360, 740],
  [360, 560],
]) {
  test(`${width}x${height}, 2D: the buttons are md, and the board clears their row`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await loadPTN(page, PTN);
    await setUI(page, "showPTN", false);
    await choose(page, "2d");
    const layout = await measure(page);
    expect(layout.buttons, `${width}x${height} 2D`).toEqual(square(42));
    expect(overBoard(layout), `${width}x${height} 2D`).toEqual([]);
  });

  test(`${width}x${height}, 3D: the buttons are md`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await loadPTN(page, PTN);
    test.skip(!(await hasWebGL(page)), "no WebGL");
    await resetView3D(page);
    await setUI(page, "showPTN", false);
    await choose(page, "3d");
    await expect(showing(page)).toHaveCount(1, { timeout: 60000 });
    const layout = await measure(page);
    expect(layout.buttons, `${width}x${height} 3D`).toEqual(square(42));
  });
}

test("where five md buttons cannot fit in a row, they are sm", async ({
  page,
}) => {
  // Five md buttons and their gutters take 258 px
  await page.setViewportSize({ width: 240, height: 740 });
  await loadPTN(page, PTN);
  await setUI(page, "showPTN", false);
  await choose(page, "2d");
  const layout = await measure(page);
  expect(layout.buttons, "240x740 2D").toEqual(square(30));
  expect(overBoard(layout), "240x740 2D").toEqual([]);
});
