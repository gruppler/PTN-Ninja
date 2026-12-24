// @ts-check
// The 3D board in the vertical layout (portrait screens' default), where the
// unplayed pieces wait in a panel under the board
const { test, expect, loadPTN } = require("./helpers");
const {
  setUI,
  sceneQuality,
  expectFullQuality,
  resetView3D,
  useWebGLArgs,
  hasWebGL,
  choose,
  find,
  showing,
  colorMatches,
} = require("./scene-helpers");

useWebGLArgs(test);

// Software rendering can take seconds to draw a frame
test.describe.configure({ timeout: 400000 });

// Two phones' and a tall desktop window's
const PORTRAITS = [
  [390, 844],
  [412, 915],
  [700, 1000],
];
const MIDGAME =
  '[Size "6"]\n\n1. a1 f6 2. b2 e5 3. c3 Sd4 4. Cc4 b3 5. c4- d3 6. c2 e4';

// The tests that compare pixels see the scene as the app draws it
const FULL_QUALITY = [
  "from straight above, every square and the panel are the theme's colour",
  "with the large coordinates, the letters lie between the board and the panel",
  "at the defaults, Turntable draws Tilt's picture, in either layout",
];

// The tests that follow, frame by frame, the scene as it lies down for the 2D
// board or rises from it: every piece's shadow is drawn anew in each of those
// frames, so they are drawn at the Low tier, and at the slowest Animation
// Speed (slowly), for enough of them to be seen on the way
const LIES_DOWN = [
  /^the panel (under the board never jumps going into|never jumps when)/,
  /^a gap held for a scene that never shows/,
  /^a late end of an earlier ease/,
  /leaving 3D as the large coordinates/,
  /under Compact, going into 3D and out of it/,
];
const SLOWEST = 0.25;
const slowly = (page) => setUI(page, "animationSpeed", SLOWEST);

test.beforeEach(async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  const { title } = test.info();
  await sceneQuality(page, {
    full: FULL_QUALITY.includes(title),
    tier: LIES_DOWN.some((test) => test.test(title)) ? "low" : "medium",
  });
  await resetView3D(page);
  await setUI(page, "showPTN", false);
});

test.afterEach(async ({ page }) => {
  await setUI(page, "board3D", false);
  await setUI(page, "board25D", false);
  await setUI(page, "verticalLayout", true);
  await setUI(page, "verticalLayoutAuto", true);
  await setUI(page, "verticalLayoutStyle", "compact");
  await setUI(page, "unplayedPieces", true);
  await setUI(page, "perspective", 5);
  await setUI(page, "animationSpeed", 1);
  await setUI(page, "themeID", "classic");
  await page.setViewportSize({ width: 1280, height: 720 });
});

const sceneRequests = (page) =>
  page.evaluate(
    () =>
      performance
        .getEntriesByType("resource")
        .filter((entry) => /scene3d/.test(entry.name)).length
  );

// Into 3D, once the scene shows
const enter3D = async (page) => {
  await choose(page, "3d");
  await expect(showing(page)).toHaveCount(1, { timeout: 60000 });
  await find(page, "Board");
  await find(page, "BoardScene");
};

// The view, in `mode`, at `view` (a tilt, or a turntable's)
const setView = (page, mode, view) =>
  page.evaluate(
    async ([mode, view]) => {
      const { Board } = window.__vm;
      const { dispatch } = window.app.$store;
      await dispatch("ui/SET_UI", ["board3DRotation", mode]);
      if (mode === "tilt") {
        Board.boardRotation = view;
        await dispatch("ui/SET_UI", ["boardRotation", view]);
      } else {
        Board.turntable = view;
        await dispatch("ui/SET_UI", ["board3DTurntable", view]);
      }
    },
    [mode, view]
  );

// Once the view is drawn where it is going, in the space as it is, nothing
// on the board moves, and a change of layout has settled (Board.jumpView):
// the board's observer has taken its size (within the pixel it lets go),
// and the scene's measurements are the DOM's as it is now (a new board size
// changes the coordinates' em, and so the gap under the board, once more)
const atRest = (page) =>
  expect
    .poll(
      () =>
        page.evaluate(async () => {
          const { camera, layout } = await window.app.$scene3d();
          const { Board, BoardScene } = window.__vm;
          if (!BoardScene.scene || !Board.sceneTarget) return false;
          const board = document.querySelector(".board");
          const measured = layout.measure(
            document.querySelector(".board-space"),
            document.querySelector(".board-container")
          );
          if (
            Math.abs(board.offsetWidth - Board.squareSize) > 1 ||
            JSON.stringify(measured) !== JSON.stringify(Board.sceneMetrics)
          ) {
            return false;
          }
          const { width, height } = document
            .querySelector(".board-space")
            .getBoundingClientRect();
          const { space } = Board.sceneMetrics;
          const expected = camera.cameraFor({
            matrix: camera.cssMatrix(Board.sceneTarget),
            metrics: Board.sceneMetrics,
            layout: Board.sceneLayout,
            perspective: Board.scenePerspective,
          });
          const probe = document.createElement("div");
          probe.style.transform = camera.cssTransform(Board.sceneTarget);
          const stats = BoardScene.scene.stats();
          return (
            space.width === width &&
            space.height === height &&
            document.querySelector(".board-container").style.transform ===
              probe.style.transform &&
            JSON.stringify(BoardScene.camera) === JSON.stringify(expected) &&
            !stats.animating &&
            !stats.driving &&
            !Board.resizing
          );
        }),
      { timeout: 60000 }
    )
    .toBe(true);

// The page rects of the DOM board's squares, panel, container and header
const domRects = (page) =>
  page.evaluate(() => {
    const rect = (selector) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return [r.left, r.top, r.right, r.bottom];
    };
    return {
      board: rect(".board"),
      panel: rect(".unplayed-bg"),
      container: rect(".board-container"),
      header: rect(".turn-indicator"),
    };
  });

// The same, as the scene draws its squares, panel and the container's box
// (the frame's inside, less its margin)
const sceneRects = (page) =>
  page.evaluate(async () => {
    const { camera } = await window.app.$scene3d();
    const { Board, BoardScene } = window.__vm;
    const L = Board.sceneLayout;
    const s = BoardScene.$el.getBoundingClientRect();
    const box = (r) => {
      if (!r) return null;
      const pts = [
        [r.x0, 0, r.z0],
        [r.x1, 0, r.z0],
        [r.x0, 0, r.z1],
        [r.x1, 0, r.z1],
      ].map((p) => camera.project(BoardScene.camera, p));
      const xs = pts.map((p) => s.left + p[0]);
      const ys = pts.map((p) => s.top + p[1]);
      return [
        Math.min(...xs),
        Math.min(...ys),
        Math.max(...xs),
        Math.max(...ys),
      ];
    };
    const half = L.size / 2;
    return {
      board: box({ x0: -half, z0: -half, x1: half, z1: half }),
      panel: box(L.panel),
      container: box(L.bounds),
    };
  });

// A page rect of the 2D board, [left, top, right, bottom], as the scene's
// camera draws it lifted to the frame's lip, where the header rides
const lifted = (page, rect) =>
  page.evaluate(async (rect) => {
    const { camera, dimensions } = await window.app.$scene3d();
    const { Board, BoardScene } = window.__vm;
    const L = Board.sceneLayout;
    const { origin } = Board.sceneMetrics;
    const s = BoardScene.$el.getBoundingClientRect();
    const world = (x, y) => [
      (x - s.left - origin.x - L.board.x) / L.unit,
      dimensions.LIP,
      (y - s.top - origin.y - L.board.y) / L.unit,
    ];
    const pts = [world(rect[0], rect[1]), world(rect[2], rect[3])].map((p) =>
      camera.project(BoardScene.camera, p)
    );
    return [
      s.left + pts[0][0],
      s.top + pts[0][1],
      s.left + pts[1][0],
      s.top + pts[1][1],
    ];
  }, rect);

const worstOff = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

test("in a vertical layout, 3D draws the scene, not 2.5D", async ({ page }) => {
  await page.setViewportSize({ width: 500, height: 800 });
  await loadPTN(page, MIDGAME);
  await expect
    .poll(() => page.evaluate(() => window.app.$store.state.ui.isVertical), {
      timeout: 30000,
    })
    .toBe(true);
  await enter3D(page);
  expect(await sceneRequests(page)).toBeGreaterThan(0);
  await expect(page.locator(".board-container .stone")).toHaveCount(0);
  expect(
    await page.evaluate(() => window.__vm.Board.sceneLayout.vertical)
  ).toBe(true);
});

// (Under Vertical Layout Style: Full, where the 2D board is laid out as the
// 3D one; under Compact the two differ by design: Craig, 2026-12-09)
test("from straight above, the vertical board lines up with 2D", async ({
  page,
}) => {
  await setUI(page, "verticalLayoutStyle", "full");
  for (const [width, height] of PORTRAITS) {
    for (const [small, unplayed] of [
      [true, true],
      [false, true],
      [true, false],
    ]) {
      const label = `${width}x${height}, small labels ${small}, unplayed ${unplayed}`;
      await page.setViewportSize({ width, height });
      await setUI(page, "axisLabelsSmall", small);
      await setUI(page, "unplayedPieces", unplayed);
      await loadPTN(page, MIDGAME);
      await choose(page, "2d");
      await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
      await expect
        .poll(
          () => page.evaluate(() => window.app.$store.state.ui.isVertical),
          { timeout: 30000, message: label }
        )
        .toBe(true);
      await page.waitForTimeout(800); // the board's width transition
      const flat = await domRects(page);
      await enter3D(page);
      await setView(page, "tilt", [0, 0]);
      await atRest(page);
      const drawn = await sceneRects(page);
      const dom = await domRects(page);
      const L = await page.evaluate(() => window.__vm.Board.sceneLayout);
      expect(L.vertical, label).toBe(unplayed);
      expect(Boolean(L.panel), label).toBe(unplayed);
      // The scene's squares, panel and container where 2D has them
      expect(worstOff(drawn.board, flat.board), label).toBeLessThan(0.5);
      expect(worstOff(drawn.container, flat.container), label).toBeLessThan(
        0.5
      );
      if (unplayed) {
        expect(worstOff(drawn.panel, flat.panel), label).toBeLessThan(0.5);
        // The panel is under the board, as wide as it, 1.75 squares deep
        // (Full's and the scene's): joined to it with small coordinates,
        // below the large ones' line (the x-axis's row) with them
        expect(L.panel.x0, label).toBe(-3);
        expect(L.panel.x1, label).toBe(3);
        expect(L.panel.z0, label).toBeCloseTo(3 + (small ? 0 : L.gap), 9);
        expect(L.gap > 0, label).toBe(!small);
        expect(L.panel.z1 - L.panel.z0, label).toBeCloseTo(1.75, 2);
      }
      // The header, on the container the scene's transform moves, where 2D
      // has it, lifted onto the frame's lip, as the camera draws that
      expect(
        worstOff(dom.header, await lifted(page, flat.header)),
        label
      ).toBeLessThan(0.5);
      await choose(page, "2d");
    }
  }
  await setUI(page, "axisLabelsSmall", true);
});

// Craig, 2026-12-07: in the 3D board's vertical layout, the large column
// letters' gap is as tall as the row numbers' band is wide ("Grow letters'
// gap"). The numbers' band is the frame from its left edge to the squares;
// the letters' is the gap between the board and the panel under it, or,
// with no reserve, the frame from the squares to its near edge. Both in the
// scene's squares times its px per square, and the gap again as the DOM
// under the canvas has it, seen from straight above.
const bands3D = (page) =>
  page.evaluate(() => {
    const { Board } = window.__vm;
    const L = Board.sceneLayout;
    const box = (selector) => {
      const el = document.querySelector(selector);
      return el ? el.getBoundingClientRect() : null;
    };
    const panel = L.panel ? box(".unplayed-bg") : null;
    return {
      vertical: window.app.$store.state.ui.isVertical,
      numbers: (L.hole.x0 - L.frame.x0) * L.unit,
      letters: (L.panel ? L.gap : L.frame.z1 - L.hole.z1) * L.unit,
      dom: panel ? panel.top - box(".board").bottom : null,
      // The frame's edges, in px from the space's
      frame: (() => {
        const { space, origin } = Board.sceneMetrics;
        const y = (z) => origin.y + L.board.y + z * L.unit;
        const x = (v) => origin.x + L.board.x + v * L.unit;
        return [
          x(L.frame.x0),
          y(L.frame.z0),
          space.width - x(L.frame.x1),
          space.height - y(L.frame.z1),
        ];
      })(),
    };
  });

for (const [name, width, height] of [
  ["a portrait phone", 390, 844],
  ["a desktop", 1280, 720],
]) {
  test(`in 3D on ${name}, the letters' gap is as tall as the numbers' band is wide`, async ({
    page,
  }) => {
    test.setTimeout(900000);
    await page.setViewportSize({ width, height });
    await setUI(page, "verticalLayoutAuto", false);
    await setUI(page, "verticalLayout", true);
    await setUI(page, "axisLabels", true);
    await setUI(page, "axisLabelsSmall", false);
    try {
      await loadPTN(page, MIDGAME);
      await enter3D(page);
      await setView(page, "tilt", [0, 0]);
      const found = [];
      for (const reserve of [true, false]) {
        await setUI(page, "unplayedPieces", reserve);
        for (const size of [3, 4, 5, 6, 7, 8]) {
          await loadPTN(page, `[Size "${size}"]\n\n1. a1 b2`);
          await atRest(page);
          const label = `${width}x${height}, ${size}x${size}, ${
            reserve ? "with" : "without"
          } the reserve`;
          const measured = await bands3D(page);
          found.push(
            `${label}: numbers ${measured.numbers.toFixed(
              2
            )}, letters ${measured.letters.toFixed(2)}${
              reserve ? `, DOM ${measured.dom.toFixed(2)}` : ""
            }`
          );
          expect(measured.vertical, label).toBe(true);
          expect(measured.numbers, label).toBeGreaterThan(0);
          expect(
            Math.abs(measured.letters - measured.numbers),
            found.join("\n")
          ).toBeLessThan(0.5);
          if (reserve) {
            // The board under the canvas has the same gap
            expect(
              Math.abs(measured.dom - measured.letters),
              found.join("\n")
            ).toBeLessThan(0.5);
          }
          // The frame keeps inside the space
          expect(Math.min(...measured.frame), label).toBeGreaterThan(0);
        }
      }
    } finally {
      await setUI(page, "axisLabelsSmall", true);
    }
  });
}

// The space on each side of the large coordinates, by their ink, in px:
// `letters` is [text, above, below] for each file letter (from the board
// to the top of its ink, and from the foot of its ink to what lies under
// it: the panel under the board, else the frame's or the container's
// edge); `numbers` is [left, right] for the rank numbers together (from
// the frame's or the container's edge to their ink, and from it to the
// board); `gap`, the space the letters lie in. In 3D, the scene's (its
// labels as painted, labels.js ink); in 2D, the page's (each letter's
// baseline as laid out, and its ink from the font's measures).
const labelSpaces = (page) =>
  page.evaluate(() => {
    const { Board } = window.__vm;
    const box = (selector) => {
      const el = document.querySelector(selector);
      return el ? el.getBoundingClientRect() : null;
    };
    const { ui } = window.app.$store.state;
    const between = ui.isVertical && ui.unplayedPieces;
    if (Board.sceneShowing) {
      const L = Board.sceneLayout;
      const ink = Board.$refs.scene.scene.labelInk();
      const half = L.size / 2;
      const under = L.gap ? half + L.gap : L.frame.z1;
      const digits = ink.filter((l) => /\d/.test(l.text));
      return {
        vertical: ui.isVertical,
        between,
        gap: (under - half) * L.unit,
        letters: ink
          .filter((l) => /[a-h]/.test(l.text))
          .map((l) => [
            l.text,
            (l.z0 - half) * L.unit,
            (under - l.z1) * L.unit,
          ]),
        numbers: [
          (Math.min(...digits.map((l) => l.x0)) - L.frame.x0) * L.unit,
          (-half - Math.max(...digits.map((l) => l.x1))) * L.unit,
        ],
      };
    }
    const container = box(".board-container");
    const board = box(".board");
    const ctx = document.createElement("canvas").getContext("2d");
    const inkOf = (el) => {
      const style = getComputedStyle(el);
      ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const measured = ctx.measureText(el.textContent.trim());
      // (its baseline: the foot of an empty inline box set on it)
      const probe = document.createElement("span");
      probe.style.cssText =
        "display:inline-block;width:0;height:0;vertical-align:baseline";
      el.appendChild(probe);
      const baseline = probe.getBoundingClientRect().bottom;
      el.removeChild(probe);
      const range = document.createRange();
      range.selectNodeContents(el);
      const text = range.getBoundingClientRect();
      return {
        top: baseline - measured.actualBoundingBoxAscent,
        bottom: baseline + measured.actualBoundingBoxDescent,
        left: text.left - measured.actualBoundingBoxLeft,
        right: text.left + measured.actualBoundingBoxRight,
      };
    };
    const under = between ? box(".unplayed-bg").top : container.bottom;
    const digits = [...document.querySelectorAll(".y-axis > div")].map(inkOf);
    return {
      vertical: ui.isVertical,
      between,
      gap: under - board.bottom,
      em: parseFloat(
        getComputedStyle(document.querySelector(".board-container")).fontSize
      ),
      letters: [...document.querySelectorAll(".x-axis > div")].map((el) => {
        const ink = inkOf(el);
        return [
          el.textContent.trim(),
          ink.top - board.bottom,
          under - ink.bottom,
        ];
      }),
      numbers: [
        Math.min(...digits.map((l) => l.left)) - container.left,
        board.left - Math.max(...digits.map((l) => l.right)),
      ],
    };
  });

// Until nothing of the 2D board or its coordinates has changed for 30 frames
const flatStill = (page) =>
  page.evaluate(async () => {
    const shot = () =>
      JSON.stringify(
        [".board-container", ".board", ".x-axis", ".y-axis", ".unplayed-bg"]
          .map((selector) => document.querySelector(selector))
          .map((el) => el && el.getBoundingClientRect().toJSON())
      );
    let last = shot();
    for (let same = 0, i = 0; same < 30 && i < 1200; i++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const now = shot();
      same = now === last ? same + 1 : 0;
      last = now;
    }
  });

// Craig, 2026-12-09: the space round the large coordinates is even on both
// sides of the letter or number. Wherever a coordinate lies between two
// things, it is centred between them by its ink: a letter with an ascender
// (the top of "b" to its baseline) between the board and the panel under
// it, or between the board and the frame's edge; the numbers between the
// frame's edge and the board. In 3D that is every case; in 2D, the letters
// between the board and the reserve under it, whose gap is 2 em (half an
// em each side of the letters' line, as every other 2D case has between
// the letters and the board).
for (const [name, width, height] of [
  ["a portrait phone", 390, 844],
  ["a desktop", 1280, 720],
]) {
  test(`on ${name}, the large coordinates have as much space on one side as on the other`, async ({
    page,
  }) => {
    test.setTimeout(900000);
    await page.setViewportSize({ width, height });
    await setUI(page, "verticalLayoutAuto", false);
    await setUI(page, "axisLabels", true);
    await setUI(page, "axisLabelsSmall", false);
    const found = [];
    const faults = [];
    try {
      for (const vertical of [true, false]) {
        await setUI(page, "verticalLayout", vertical);
        for (const reserve of [true, false]) {
          await setUI(page, "unplayedPieces", reserve);
          await loadPTN(page, MIDGAME);
          for (const view of ["2d", "3d"]) {
            if (view === "3d") {
              await enter3D(page);
              await setView(page, "tilt", [0, 0]);
              await atRest(page);
            } else {
              await choose(page, "2d");
              await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
              await find(page, "Board");
              await flatStill(page);
            }
            const label = `${width}x${height}, ${
              vertical ? "vertical" : "horizontal"
            }, ${reserve ? "with" : "without"} the reserve, ${view}`;
            const spaces = await labelSpaces(page);
            expect(spaces.vertical, label).toBe(vertical);
            const tall = spaces.letters.filter(([text]) => /[bdf]/.test(text));
            expect(tall.length, label).toBe(3);
            const line = `${label}: gap ${spaces.gap.toFixed(1)}, letters ${tall
              .map(([text, a, b]) => `${text} ${a.toFixed(1)}/${b.toFixed(1)}`)
              .join(" ")}, numbers ${spaces.numbers
              .map((v) => v.toFixed(1))
              .join("/")}`;
            found.push(line);
            const even = [];
            if (view === "3d") {
              even.push(...tall.map(([, a, b]) => a - b));
              even.push(spaces.numbers[0] - spaces.numbers[1]);
            } else if (spaces.between) {
              even.push(...tall.map(([, a, b]) => a - b));
              if (Math.abs(spaces.gap - 2 * spaces.em) > 0.05) {
                faults.push(`${line} (gap not 2 em of ${spaces.em})`);
              }
            }
            if (even.some((by) => !(Math.abs(by) < 1))) faults.push(line);
          }
        }
      }
      expect(faults, found.join("\n")).toEqual([]);
    } finally {
      await setUI(page, "axisLabelsSmall", true);
    }
  });
}

// The gap under the board and the letters in it, as they are on screen,
// frame by frame through a run of changes of the view: `steps` is a list of
// [view, frames], each view chosen once the one before has shown for that
// many frames, or, given { past: gap } instead, once the gap has gone past
// that one; after the last, the frames go on until the gap has been at
// rest for 30 of them (`rested`: false if it never was, in a minute). The
// gap is the scene's while the scene shows, else the board's in the page;
// the letters' opacity likewise.
const viewFrames = (page, steps) =>
  page.evaluate(async (steps) => {
    const { Board } = window.__vm;
    const frame = () => new Promise((then) => requestAnimationFrame(then));
    const shown = (step) => {
      const board = document.querySelector(".board");
      const panel = document.querySelector(".unplayed-bg");
      const dom =
        panel.getBoundingClientRect().top -
        board.getBoundingClientRect().bottom;
      const scene =
        Board.sceneShowing && Board.$refs.scene && Board.$refs.scene.scene
          ? Board.$refs.scene.scene
          : null;
      const shot = scene ? scene.snapshot() : null;
      const stone = document.querySelector(".stone.unplayed:not(.ring)");
      const axis = document.querySelector(".x-axis");
      return {
        step,
        showing: Boolean(scene),
        at: performance.now(),
        dom,
        // A reserve piece of the board under the canvas, from its panel
        stone: stone
          ? stone.getBoundingClientRect().top -
            panel.getBoundingClientRect().top
          : null,
        gap: shot ? shot.gap * Board.sceneLayout.unit : dom,
        letters: shot
          ? shot.letters
            ? shot.letters.opacity
            : null
          : axis
          ? Number(getComputedStyle(axis).opacity)
          : null,
      };
    };
    const r = window.app.$settingsRegistry;
    const frames = [shown(-1)];
    let rested = true;
    for (let step = 0; step < steps.length; step++) {
      const [value, count] = steps[step];
      const showing = value === "3d";
      r.setValue(window.app.$store.dispatch, r.byId("ui:board3D"), value);
      const start = performance.now();
      if (step < steps.length - 1) {
        const { past } = count;
        const from = frames[frames.length - 1].gap;
        for (let n = 0; !(n >= count) && performance.now() - start < 60000; ) {
          await frame();
          const next = shown(step);
          frames.push(next);
          if (past !== undefined) {
            if ((next.gap - past) * (past - from) > 0) break;
          } else if (next.showing === showing) n++;
        }
        continue;
      }
      let still = 0;
      while (still < 30 && performance.now() - start < 60000) {
        await frame();
        frames.push(shown(step));
        const [a, b] = frames.slice(-2);
        still =
          b.showing === showing &&
          a.showing === b.showing &&
          Math.abs(a.gap - b.gap) < 1e-6 &&
          Math.abs(a.dom - b.dom) < 1e-6
            ? still + 1
            : 0;
      }
      rested = still >= 30;
    }
    return { frames, rested };
  }, steps);

// Craig's binding rule, nothing pops: the 3D gap under the board is taller
// than the 2D board's (the test above), so going into 3D and coming out of
// it, the panel is never shown in one place in one frame and in the other
// in the next, and the letters in the gap never go. Of the frames of
// viewFrames (`steps` its, `tall` how much taller the 3D gap is):
// - the gap came to rest;
// - the letters show at every frame, whichever board draws them;
// - where one board takes over from the other, the gap is where it was
//   (no more than SWITCH_STEP of `tall` from it: a frame of its ease);
// - between two frames of one board, it goes no more than FRAME_STEP of
//   `tall` (a frame that took over SLOW_FRAME_MS, or follows one, is not
//   held to that: the ease goes by the clock, and frames are that long
//   where the scene's programs are still being made; the takeover's own
//   step is held to SWITCH_STEP whatever the frame took);
// - it only ever goes towards the gap of the view last chosen.
const SLOW_FRAME_MS = 50;
const SWITCH_STEP = 0.25;
const FRAME_STEP = 0.6;
const expectNoPop = ({ frames, rested }, steps, tall, label) => {
  const list = `${label}: ${frames
    .map(
      (f, i) =>
        `${f.showing ? "3D" : "2D"} ${f.gap.toFixed(1)}/${f.letters}${
          i ? ` +${Math.round(f.at - frames[i - 1].at)}ms` : ""
        }`
    )
    .join(", ")}`;
  expect(rested, list).toBe(true);
  frames.slice(1).forEach((f, i) => {
    const was = frames[i];
    const step = Math.abs(f.gap - was.gap);
    if (f.showing !== was.showing) {
      expect(step, list).toBeLessThanOrEqual(SWITCH_STEP * tall);
    } else if (f.at - frames[Math.max(0, i - 1)].at <= SLOW_FRAME_MS + 20) {
      expect(step, list).toBeLessThanOrEqual(FRAME_STEP * tall);
    }
    // (from the frame a view is chosen: the scene lies down for the 2D board
    // before it is left, and the 2D board stands still until it shows)
    const [value] = steps[f.step];
    if (was.step === f.step) {
      expect(
        (f.gap - was.gap) * (value === "3d" ? 1 : -1),
        list
      ).toBeGreaterThan(-0.05);
    }
  });
  frames.forEach((f) => expect(f.letters, list).toBeGreaterThan(0.99));
  return list;
};

test("the panel under the board never jumps going into 3D or out of it", async ({
  page,
}) => {
  test.setTimeout(300000);
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", false);
  await slowly(page);
  try {
    // (once, so that the scene's module is loaded and the view set)
    await enter3D(page);
    await setView(page, "tilt", [0, 0]);
    await atRest(page);
    for (const round of ["kept", "again"]) {
      for (const value of ["2d", "3d"]) {
        const label = `${round}, to ${value}`;
        const steps = [[value, null]];
        const run = await viewFrames(page, steps);
        const gaps = run.frames.map((f) => f.gap);
        const tall = Math.abs(gaps[gaps.length - 1] - gaps[0]);
        // The two gaps differ, by the frame's reach beside the numbers,
        // and the gap is seen on its way from one to the other
        const low = Math.min(gaps[0], gaps[gaps.length - 1]);
        expect(tall, label).toBeGreaterThan(5);
        expect(
          gaps.filter((g) => g > low + 0.5 && g < low + tall - 0.5).length,
          `${label}: ${gaps.map((g) => g.toFixed(1)).join(", ")}`
        ).toBeGreaterThanOrEqual(3);
        const list = expectNoPop(run, steps, tall, label);
        // All of that way is the scene's: the 2D board has its own gap in
        // every frame it shows
        run.frames
          .filter((f) => !f.showing)
          .forEach((f) =>
            expect(Math.abs(f.gap - low), list).toBeLessThan(0.1)
          );
        // The 2D board's reserve keeps to its panel while it is what shows
        const stones = run.frames.filter((f) => !f.showing).map((f) => f.stone);
        expect(stones.length, list).toBeGreaterThan(0);
        expect(
          stones.every((v) => v !== null),
          list
        ).toBe(true);
        expect(Math.max(...stones) - Math.min(...stones), list).toBeLessThan(1);
        if (value === "3d") await atRest(page);
      }
    }
  } finally {
    await setUI(page, "axisLabelsSmall", true);
  }
});

// The same, with the view switched back while the gap is still on its way:
// whichever board shows next starts from the gap on screen, and eases to
// its own from there.
test("the panel never jumps when the view is switched back before the gap has eased", async ({
  page,
}) => {
  test.setTimeout(300000);
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", false);
  await slowly(page);
  try {
    await enter3D(page);
    await setView(page, "tilt", [0, 0]);
    await atRest(page);
    const gapShown = () =>
      page.evaluate(() => {
        const { Board } = window.__vm;
        return Board.sceneShowing
          ? Board.$refs.scene.scene.snapshot().gap * Board.sceneLayout.unit
          : document.querySelector(".unplayed-bg").getBoundingClientRect().top -
              document.querySelector(".board").getBoundingClientRect().bottom;
      });
    const in3D = await gapShown();
    const out = await viewFrames(page, [["2d", null]]);
    expect(out.rested).toBe(true);
    const in2D = await gapShown();
    const tall = in3D - in2D;
    expect(tall).toBeGreaterThan(5);
    for (const steps of [
      // Out of 3D again an eighth, then two fifths, of the way into it
      [
        ["3d", { past: in2D + tall / 8 }],
        ["2d", null],
      ],
      [
        ["3d", { past: in2D + 0.4 * tall }],
        ["2d", null],
      ],
      // Back into 3D a quarter of the way out of it
      [
        ["2d", { past: in3D - tall / 4 }],
        ["3d", null],
      ],
    ]) {
      const label = steps
        .map(([value, n]) => `${value} ${n ? n.past.toFixed(1) : ""}`)
        .join("→");
      if (steps[0][0] === "2d") {
        expect((await viewFrames(page, [["3d", null]])).rested).toBe(true);
        await atRest(page);
      }
      const run = await viewFrames(page, steps);
      const list = expectNoPop(run, steps, tall, label);
      // (switched back with the gap on its way: neither board's own)
      const last = steps.length - 1;
      const turned = run.frames.filter((f) => f.step === last - 1).pop();
      expect(turned.gap, list).toBeGreaterThan(in2D + 0.5);
      expect(turned.gap, list).toBeLessThan(in3D - 0.5);
      const end = run.frames[run.frames.length - 1];
      expect(end.gap, list).toBeCloseTo(
        steps[last][0] === "3d" ? in3D : in2D,
        1
      );
      if (steps[last][0] === "3d") await atRest(page);
    }
  } finally {
    await setUI(page, "axisLabelsSmall", true);
  }
});

// The 2D board's gap, held where it was as 3D was wanted again while it
// eased back, is not left there when 3D is given up before the scene has
// shown (a scene not ready at once: here, 2D chosen again one update
// later): it eases on to the 2D board's own. (The 2D board's gap eases back
// only where the scene could not lie down first, as while the board is being
// zoomed: zooming.)
test("a gap held for a scene that never shows eases on to the 2D board's own", async ({
  page,
}) => {
  test.setTimeout(300000);
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", false);
  await slowly(page);
  try {
    await enter3D(page);
    await setView(page, "tilt", [0, 0]);
    await atRest(page);
    const out = await viewFrames(page, [["2d", null]]);
    expect(out.rested).toBe(true);
    const in2D = out.frames[out.frames.length - 1].gap;
    const tall = out.frames[0].gap - in2D;
    expect(tall).toBeGreaterThan(5);
    expect((await viewFrames(page, [["3d", null]])).rested).toBe(true);
    await atRest(page);
    const run = await page.evaluate(async () => {
      const { Board } = window.__vm;
      const r = window.app.$settingsRegistry;
      const choose = (value) =>
        r.setValue(window.app.$store.dispatch, r.byId("ui:board3D"), value);
      const frame = () => new Promise((then) => requestAnimationFrame(then));
      const gap = () =>
        document.querySelector(".unplayed-bg").getBoundingClientRect().top -
        document.querySelector(".board").getBoundingClientRect().bottom;
      const full = Board.$refs.scene.scene.snapshot().gap;
      const from = full * Board.sceneLayout.unit;
      Board.zooming = true;
      choose("2d");
      await Board.$nextTick();
      const left = !Board.sceneShowing;
      Board.zooming = false;
      // (until the gap is seen on its way)
      const began = performance.now();
      while (gap() > from - 1 && performance.now() - began < 20000) {
        await frame();
      }
      const held = gap();
      choose("3d");
      await Board.$nextTick();
      const shown = Board.sceneShowing;
      choose("2d");
      const gaps = [];
      const start = performance.now();
      let still = 0;
      while (still < 30 && performance.now() - start < 20000) {
        await frame();
        gaps.push(gap());
        const [a, b] = gaps.slice(-2);
        still = gaps.length > 1 && Math.abs(a - b) < 1e-6 ? still + 1 : 0;
      }
      return {
        left,
        held,
        shown,
        gaps,
        showing: Board.sceneShowing,
        frame: Board.reserveGapFrame,
        owed: Board.gapSettleOwed,
        top: document.querySelector(".board-container").style.top,
      };
    });
    const list = run.gaps.map((g) => g.toFixed(1)).join(", ");
    expect(run.left, list).toBe(true);
    // (held on its way, and given up before the scene showed)
    expect(run.held, list).toBeGreaterThan(in2D + 0.5);
    expect(run.held, list).toBeLessThan(in2D + tall - 0.5);
    expect(run.shown, list).toBe(false);
    expect(run.showing, list).toBe(false);
    // It ends at the 2D board's own gap, nothing of the scene's left over
    expect(run.gaps[run.gaps.length - 1], list).toBeCloseTo(in2D, 1);
    expect(run.frame, list).toBe(0);
    expect(run.owed, list).toBe(false);
    expect(run.top, list).toBe("");
    // and gets there by easing on from where it was held, never back
    [run.held, ...run.gaps].slice(1).forEach((g, i, all) => {
      const was = i ? all[i - 1] : run.held;
      expect(was - g, list).toBeGreaterThan(-0.05);
      expect(was - g, list).toBeLessThanOrEqual(FRAME_STEP * tall);
    });
    expect(
      run.gaps.filter((g) => g > in2D + 0.5 && g < run.held - 0.5).length,
      list
    ).toBeGreaterThanOrEqual(2);
  } finally {
    await setUI(page, "axisLabelsSmall", true);
  }
});

// The end of an ease of the gap's row that has since been replaced, told
// late (its `transitionend` after the next ease began), does not end the
// ease under way: the 2D board's gap goes on easing to its own.
test("a late end of an earlier ease of the gap leaves the one under way to run", async ({
  page,
}) => {
  test.setTimeout(300000);
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", false);
  await slowly(page);
  try {
    await enter3D(page);
    await setView(page, "tilt", [0, 0]);
    await atRest(page);
    const run = await page.evaluate(async () => {
      const r = window.app.$settingsRegistry;
      const frame = () => new Promise((then) => requestAnimationFrame(then));
      const container = document.querySelector(".board-container");
      const gap = () =>
        document.querySelector(".unplayed-bg").getBoundingClientRect().top -
        document.querySelector(".board").getBoundingClientRect().bottom;
      const settling = () => container.classList.contains("gap-settling");
      // (as the board is being zoomed: the scene does not lie down first, and
      // the 2D board's gap eases back from its own)
      const { Board } = window.__vm;
      const left =
        Board.$refs.scene.scene.snapshot().gap * Board.sceneLayout.unit;
      Board.zooming = true;
      r.setValue(window.app.$store.dispatch, r.byId("ui:board3D"), "2d");
      await Board.$nextTick();
      Board.zooming = false;
      // (until its settle is seen on its way)
      const start = performance.now();
      while (performance.now() - start < 20000) {
        await frame();
        if (settling() && left - gap() > 0.2) break;
      }
      const told = { gap: gap(), settling: settling() };
      container.dispatchEvent(
        new TransitionEvent("transitionend", {
          propertyName: "--reserve-gap-row",
          elapsedTime: 0.3,
        })
      );
      const gaps = [];
      const classes = [];
      let still = 0;
      while (still < 30 && performance.now() - start < 40000) {
        await frame();
        gaps.push(gap());
        classes.push(settling());
        const [a, b] = gaps.slice(-2);
        still = gaps.length > 1 && Math.abs(a - b) < 1e-6 ? still + 1 : 0;
      }
      return { told, gaps, classes };
    });
    const list = `${run.told.gap.toFixed(1)}; ${run.gaps
      .map((g, i) => g.toFixed(1) + (run.classes[i] ? "s" : ""))
      .join(", ")}`;
    const end = run.gaps[run.gaps.length - 1];
    expect(run.told.settling, list).toBe(true);
    expect(run.told.gap - end, list).toBeGreaterThan(3);
    // Eased on from there, the class kept while it does, and then let go
    expect(run.classes[0], list).toBe(true);
    expect(run.classes[run.classes.length - 1], list).toBe(false);
    expect(
      run.gaps.filter((g) => g > end + 0.5 && g < run.told.gap - 0.2).length,
      list
    ).toBeGreaterThanOrEqual(3);
    expect(run.told.gap - run.gaps[0], list).toBeLessThan(
      (run.told.gap - end) / 2
    );
  } finally {
    await setUI(page, "axisLabelsSmall", true);
  }
});

// The centred board is moved down by half of what the 3D gap has more
// than the 2D board's, so that its top stays where 2D has it. When that gap
// goes (the reserve hidden, the layout turned horizontal), the move goes in
// the same update: the scene is never measured, or laid out, with the move
// left over. Every measurement the scene is given through the change has
// the board's centre where the board then is.
test("the scene is never measured with the taller gap's move left over", async ({
  page,
}) => {
  test.setTimeout(300000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await setUI(page, "verticalLayoutAuto", false);
  await setUI(page, "verticalLayout", true);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", false);
  try {
    await loadPTN(page, MIDGAME);
    await enter3D(page);
    await setView(page, "tilt", [0, 0]);
    for (const [key, value] of [
      ["unplayedPieces", false],
      ["verticalLayout", false],
    ]) {
      await setUI(page, "unplayedPieces", true);
      await setUI(page, "verticalLayout", true);
      await atRest(page);
      const before = await page.evaluate(() => ({
        extra: window.__vm.Board.sceneMetrics.reserveExtra,
        top: parseFloat(document.querySelector(".board-container").style.top),
      }));
      // (a centred board with the taller gap: the move is there to go)
      expect(before.extra, key).toBeGreaterThan(5);
      expect(before.top, key).toBeCloseTo(before.extra / 2, 6);
      const given = await page.evaluate(
        async ([key, value]) => {
          const { Board } = window.__vm;
          const { layout } = await window.app.$scene3d();
          const given = [];
          const unwatch = Board.$watch(
            "sceneMetrics",
            (metrics) => {
              // The board as it is at this moment, measured afresh
              const now = layout.measure(
                document.querySelector(".board-space"),
                document.querySelector(".board-container")
              );
              given.push({
                y: metrics.origin.y,
                now: now.origin.y,
                top: document.querySelector(".board-container").style.top,
              });
            },
            { sync: true }
          );
          await window.app.$store.dispatch("ui/SET_UI", [key, value]);
          for (let i = 0; i < 30; i++) {
            await new Promise((then) => requestAnimationFrame(then));
          }
          unwatch();
          return given;
        },
        [key, value]
      );
      await atRest(page);
      expect(given.length, key).toBeGreaterThan(0);
      const final = await page.evaluate(
        () => window.__vm.Board.sceneMetrics.origin.y
      );
      given.forEach((g) =>
        expect(
          Math.abs(g.y - final),
          `${key}: ${JSON.stringify(given)}`
        ).toBeLessThan(0.05)
      );
      given.forEach((g) => {
        expect(g.top, `${key}: ${JSON.stringify(given)}`).toBe("");
        expect(
          Math.abs(g.y - g.now),
          `${key}: ${JSON.stringify(given)}`
        ).toBeLessThan(0.05);
      });
    }
  } finally {
    await setUI(page, "axisLabelsSmall", true);
  }
});

// In the 2D view, and in the horizontal layout, the taller gap is not: the
// 2D board's gap is its row for the letters, 2 em (half an em each side of
// the letters' line: Craig, 2026-12-09), the board not moved, before 3D was
// ever shown and after; the 2.5D board's gap is Full's, as in 3D (Craig,
// 2026-12-10), before 3D and after; and in 3D with the
// reserve beside the board (or none), the letters' band on the frame is as
// it was, the row and as much frame past it as past the letters in it, up
// to the frame's margin.
test("the 2D board's gap and the horizontal layout's bands are as they were", async ({
  page,
}) => {
  test.setTimeout(300000);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", false);
  const flat = (label) =>
    expect
      .poll(
        () =>
          page.evaluate(() => {
            const container = document.querySelector(".board-container");
            const gap =
              document.querySelector(".unplayed-bg").getBoundingClientRect()
                .top -
              document.querySelector(".board").getBoundingClientRect().bottom;
            return [
              Math.abs(
                gap - 2 * parseFloat(getComputedStyle(container).fontSize)
              ) < 0.02,
              container.style.getPropertyValue("--reserve-gap-frame"),
              container.style.top,
            ].join(" ");
          }),
        { timeout: 30000, message: label }
      )
      .toBe("true 0px ");
  // The 2.5D board is always laid out Full (Craig, 2026-12-10): its gap is
  // the letters' 2 em and the frame's extra height, as in 3D, the board's
  // top half that extra down. Measured from the grid's row, as the tilt
  // skews the boxes on screen.
  const tilted = async (label) => {
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              document.querySelector(".board-container").getAnimations().length
          ),
        { timeout: 30000, message: label }
      )
      .toBe(0);
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const container = document.querySelector(".board-container");
            const style = getComputedStyle(container);
            const rows = style.gridTemplateRows.split(/\s+/).map(parseFloat);
            const em = parseFloat(style.fontSize);
            const frame = parseFloat(
              container.style.getPropertyValue("--reserve-gap-frame")
            );
            return [
              frame > 0,
              Math.abs(frame - window.__vm.Board.ownGapFrame) < 0.01,
              Math.abs(rows[3] - (2 * em + frame)) < 0.02,
              container.style.top === frame / 2 + "px",
            ].join(" ");
          }),
        { timeout: 30000, message: label }
      )
      .toBe("true true true true");
    return page.evaluate(() => {
      const container = document.querySelector(".board-container");
      return (
        parseFloat(container.style.getPropertyValue("--reserve-gap-frame")) /
        window.__vm.Board.squareSize
      );
    });
  };
  try {
    for (const [width, height] of [
      [390, 844],
      [1280, 720],
    ]) {
      await page.setViewportSize({ width, height });
      await setUI(page, "verticalLayoutAuto", false);
      await setUI(page, "verticalLayout", true);
      await setUI(page, "unplayedPieces", true);
      await loadPTN(page, MIDGAME);
      await find(page, "Board");
      await choose(page, "2d");
      await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
      await flat(`${width}x${height} 2D`);
      await choose(page, "2.5d");
      const before = await tilted(`${width}x${height} 2.5D`);
      await enter3D(page);
      await setView(page, "tilt", [0, 0]);
      await atRest(page);
      // (the taller gap is there in 3D, in squares as in 2.5D)
      const [reserveExtra, square3D] = await page.evaluate(() => [
        window.__vm.Board.sceneMetrics.reserveExtra,
        window.__vm.Board.squareSize,
      ]);
      expect(reserveExtra).toBeGreaterThan(5);
      const extra3D = reserveExtra / square3D;
      await choose(page, "2.5d");
      await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
      const after = await tilted(`${width}x${height} 2.5D after 3D`);
      expect(
        Math.abs(before - extra3D),
        "2.5D's extra, in squares"
      ).toBeLessThan(0.001);
      expect(Math.abs(after - extra3D), "2.5D's extra after 3D").toBeLessThan(
        0.001
      );
      await choose(page, "2d");
      await flat(`${width}x${height} 2D after 3D`);
      // Horizontal, in 3D
      await setUI(page, "verticalLayout", false);
      await enter3D(page);
      await setView(page, "tilt", [0, 0]);
      for (const reserve of [true, false]) {
        await setUI(page, "unplayedPieces", reserve);
        await atRest(page);
        const label = `${width}x${height} horizontal, reserve ${reserve}`;
        const bands = await page.evaluate(() => {
          const { Board } = window.__vm;
          const L = Board.sceneLayout;
          const { em, rankWidth, reserveExtra } = Board.sceneMetrics;
          const margin = L.margin * L.unit;
          return {
            reserveExtra,
            gap: L.gap,
            vertical: L.vertical,
            top: document.querySelector(".board-container").style.top,
            letters: (L.frame.z1 - L.hole.z1) * L.unit,
            lettersWere: 1.5 * em + Math.min(0.5 * em, margin),
            numbers: (L.hole.x0 - L.frame.x0) * L.unit,
            numbersWere: 1.5 * em + Math.min(1.5 * em - rankWidth, margin),
          };
        });
        expect(bands.reserveExtra, label).toBe(undefined);
        expect(bands.gap, label).toBe(0);
        expect(bands.vertical, label).toBe(false);
        expect(bands.top, label).toBe("");
        expect(bands.letters, label).toBeCloseTo(bands.lettersWere, 1);
        expect(bands.numbers, label).toBeCloseTo(bands.numbersWere, 1);
      }
    }
  } finally {
    await setUI(page, "axisLabelsSmall", true);
  }
});

// The scene is laid out twice for a new gap: with the gap it is going to
// have, and again once the board under the canvas has taken it (measured,
// within a hundredth of a pixel of the first). The gap's ease runs once:
// over the pieces' time from the toggle, however the second lands.
test("the gap's ease runs once though the board is measured again with the gap", async ({
  page,
}) => {
  test.setTimeout(300000);
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", true);
  await enter3D(page);
  await setView(page, "tilt", [0, 0]);
  await atRest(page);
  try {
    const run = await page.evaluate(async () => {
      const { Board, BoardScene } = window.__vm;
      const scene = BoardScene.scene;
      const { layout } = await window.app.$scene3d();
      const now = performance.now.bind(performance);
      let t = now();
      performance.now = () => t;
      const metrics = [];
      const unwatch = Board.$watch(
        "sceneMetrics",
        (m) => metrics.push(m.reserveGap),
        { sync: true }
      );
      const frames = [];
      try {
        const layouts = scene.stats().layouts;
        const target = BoardScene.layout.gap;
        await window.app.$store.dispatch("ui/SET_UI", [
          "axisLabelsSmall",
          false,
        ]);
        for (let i = 0; i < 200 && BoardScene.layout.gap === target; i++) {
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        // A frame, then the app's own flushes, on a clock a 60th on
        for (let i = 0; i < 600; i++) {
          // (and twice more on the way, a hundredth of a pixel off: as a
          // measurement with the gap lands, whenever it does)
          if (i === 6 || i === 12) {
            const to = BoardScene.layout;
            scene.setLayout(
              layout.withGap(to, to.gap + (i === 6 ? 0.01 : -0.01) / to.unit),
              { animate: true }
            );
          }
          scene.drawNow();
          const shot = scene.snapshot();
          frames.push({
            gap: shot.gap,
            layouts: scene.stats().layouts - layouts,
          });
          if (!shot.looping) break;
          t += 1000 / 60;
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      } finally {
        performance.now = now;
        unwatch();
        scene.setLayout(BoardScene.layout, { animate: false });
      }
      return {
        frames,
        metrics,
        gap: BoardScene.layout.gap,
        unit: BoardScene.layout.unit,
      };
    });
    const { frames, gap, unit, metrics } = run;
    const list = JSON.stringify({ metrics, frames });
    // Measured at least twice, a hundredth of a pixel apart at most
    expect(metrics.length, list).toBeGreaterThanOrEqual(2);
    expect(frames[frames.length - 1].layouts, list).toBeGreaterThanOrEqual(2);
    expect(Math.max(...metrics) - Math.min(...metrics), list).toBeLessThan(
      0.05
    );
    // One ease, to the gap as last measured
    const end = frames[frames.length - 1].gap;
    expect(Math.abs(end - gap) * unit, list).toBeLessThan(0.02);
    expect(gap * unit, list).toBeGreaterThan(25);
    const moving = frames.filter(
      (f) => f.gap > 1e-6 && Math.abs(f.gap - end) > 1e-6
    ).length;
    expect(moving, list).toBeGreaterThanOrEqual(Math.floor(0.3 * 60) - 3);
    expect(moving, list).toBeLessThanOrEqual(Math.ceil(0.3 * 60));
    frames
      .slice(1)
      .forEach((f, i) =>
        expect((f.gap - frames[i].gap) * unit, list).toBeGreaterThan(-0.02)
      );
  } finally {
    await setUI(page, "axisLabelsSmall", true);
  }
});

// The 2D (or 2.5D) board's order down the page: its squares, the file
// letters' line boxes, the panel and the reserve's stones, each a page rect
// [left, top, right, bottom], and the panel's corner radii
const flatOrder = (page) =>
  page.evaluate(() => {
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return [r.left, r.top, r.right, r.bottom];
    };
    const panel = document.querySelector(".unplayed-bg");
    const style = getComputedStyle(panel);
    return {
      board: box(document.querySelector(".board")),
      panel: box(panel),
      radii: [
        style.borderTopLeftRadius,
        style.borderTopRightRadius,
        style.borderBottomRightRadius,
        style.borderBottomLeftRadius,
      ].map(parseFloat),
      letters: [...document.querySelectorAll(".x-axis > div")].map(box),
      stones: [...document.querySelectorAll(".stone.unplayed:not(.ring)")].map(
        box
      ),
    };
  });

// What is wrong with `order` (flatOrder's) for the large coordinates
// between the board and the panel: each letter's line box under the board
// and over the panel, centred between them, the panel its own rounded
// rectangle, and every stone of the reserve in it
const betweenFaults = ({ board, panel, radii, letters, stones }) => {
  const faults = [];
  if (!letters.length) faults.push("no letters");
  if (!(panel[1] - board[3] > 1)) {
    faults.push(`panel ${panel[1] - board[3]}px under the board`);
  }
  letters.forEach((l, i) => {
    const above = l[1] - board[3];
    const below = panel[1] - l[3];
    if (above < -0.5 || below < -0.5 || Math.abs(above - below) > 0.5) {
      faults.push(
        `letter ${i}: ${above}px from the board, ${below}px above the panel`
      );
    }
  });
  if (!radii.every((r) => r > 0)) faults.push(`panel corners ${radii}`);
  stones.forEach((s, i) => {
    if (
      s[0] < panel[0] - 0.5 ||
      s[1] < panel[1] - 0.5 ||
      s[2] > panel[2] + 0.5 ||
      s[3] > panel[3] + 0.5
    ) {
      faults.push(`stone ${i} ${s} outside the panel ${panel}`);
    }
  });
  return faults;
};

// What is wrong with `order` where the panel stays joined to the board, as
// it was: the panel straight under it, its top corners square, and the
// letters (when there are any) under the panel
const joinedFaults = ({ board, panel, radii, letters }) => {
  const faults = [];
  if (Math.abs(panel[1] - board[3]) > 0.5) {
    faults.push(`panel ${panel[1] - board[3]}px under the board`);
  }
  if (radii[0] !== 0 || radii[1] !== 0) faults.push(`panel corners ${radii}`);
  letters.forEach((l, i) => {
    if (l[1] < panel[3] - 0.5) faults.push(`letter ${i} over the panel`);
  });
  return faults;
};

// Craig, 2026-12-05: the large coordinates move between the unplayed pieces
// and the board in vertical layout; 2026-12-06: as much space above the
// letters as below. In 2D, in 2.5D seen from straight above and in 3D from
// straight above, the file letters lie between the board's bottom edge and
// the panel's top, centred between them, the panel is its own rounded
// rectangle and the reserve lies in it. In 3D the panel, the letters and
// the reserve are where 2D has them, and between the board and the panel
// is the frame. With small coordinates the panel stays joined to the board.
test("with the large coordinates, the letters lie between the board and the panel", async ({
  page,
}) => {
  test.setTimeout(900000);
  // (Under Vertical Layout Style: Full, where the 2D board is laid out as
  // the 3D one; under Compact the two differ by design: Craig, 2026-12-09)
  await setUI(page, "verticalLayoutStyle", "full");
  for (const [width, height] of [
    [390, 844],
    [700, 1000],
  ]) {
    await page.setViewportSize({ width, height });
    for (const size of [5, 8]) {
      const label = `${width}x${height} ${size}x${size}`;
      await loadPTN(
        page,
        `[Size "${size}"]\n\n1. a1 ${"abcdefgh"[size - 1]}${size}`
      );
      await setUI(page, "axisLabels", true);
      await setUI(page, "axisLabelsSmall", false);
      for (const view of ["2d", "2.5d"]) {
        // 2.5D straight from above with no perspective, so that its tall
        // piles' tops are drawn over their bases
        await setUI(page, "perspective", view === "2.5d" ? 0 : 5);
        await choose(page, view);
        await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
        await expect
          .poll(async () => betweenFaults(await flatOrder(page)), {
            timeout: 30000,
            message: `${label} ${view}`,
          })
          .toEqual([]);
      }
      await setUI(page, "perspective", 5);
      // As it was with the small ones
      await setUI(page, "axisLabelsSmall", true);
      await expect
        .poll(async () => joinedFaults(await flatOrder(page)), {
          timeout: 30000,
          message: `${label} small`,
        })
        .toEqual([]);
      await setUI(page, "axisLabelsSmall", false);
      await choose(page, "2d");
      await expect
        .poll(async () => betweenFaults(await flatOrder(page)), {
          timeout: 30000,
          message: `${label} 2d again`,
        })
        .toEqual([]);
      // Once the gap has eased open: the same twice running
      let flat = null;
      await expect
        .poll(
          async () => {
            const was = JSON.stringify(flat);
            flat = await flatOrder(page);
            return JSON.stringify(flat) === was;
          },
          { timeout: 30000, message: `${label} 2d at rest` }
        )
        .toBe(true);

      await enter3D(page);
      await expectFullQuality(page);
      await setView(page, "tilt", [0, 0]);
      await atRest(page);
      const drawn = await page.evaluate(async () => {
        const { camera, layout, theme, dimensions } =
          await window.app.$scene3d();
        const { LIP } = dimensions;
        const { Board, BoardScene } = window.__vm;
        const L = Board.sceneLayout;
        const s = BoardScene.$el.getBoundingClientRect();
        const at = (x, y, z) => {
          const p = camera.project(BoardScene.camera, [x, y, z]);
          return [s.left + p[0], s.top + p[1]];
        };
        const files = layout
          .frameLabels(
            L,
            Board.sceneMetrics,
            layout.axisLabels({ size: L.size, transform: [0, 0] })
          )
          .slice(0, L.size);
        const colors = theme.sceneTheme(window.app.$store.state.ui.theme);
        const rgb = (hex) =>
          [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
        const half = L.size / 2;
        const gapMiddle = (half + L.panel.z0) / 2;
        return {
          size: L.size,
          panel: L.panel,
          panelBox: [
            ...at(L.panel.x0, 0, L.panel.z0),
            ...at(L.panel.x1, 0, L.panel.z1),
          ],
          // Each letter's middle, where the layout puts it (the frame lifts
          // it LIP, as it lifts the header)
          files: files.map((f) => ({
            z: f.z,
            at: at(f.x, 0, f.z),
          })),
          reserve: BoardScene.pieces
            .filter((p) => !p.square)
            .map((p) => [p.x, p.z]),
          // The frame between the board and the panel, between the letters
          strip: [1, L.size - 1].map((x) => ({
            shown: BoardScene.scene.readPixel(
              ...camera.project(BoardScene.camera, [x - half, LIP, gapMiddle])
            ),
            wanted: rgb(colors.frame),
          })),
        };
      });
      // The panel, below the board by the letters' line, where 2D has it
      expect(drawn.panel.z0, label).toBeGreaterThan(drawn.size / 2 + 0.1);
      expect(worstOff(drawn.panelBox, flat.panel), label).toBeLessThan(0.5);
      // Each letter on the frame between them, where 2D centres its line
      drawn.files.forEach((f, i) => {
        expect(f.z, label).toBeGreaterThan(drawn.size / 2);
        expect(f.z, label).toBeLessThan(drawn.panel.z0);
        const l = flat.letters[i];
        expect(Math.abs(f.at[1] - (l[1] + l[3]) / 2), label).toBeLessThan(0.5);
      });
      // The reserve on the panel
      drawn.reserve.forEach(([x, z]) => {
        expect(x, label).toBeGreaterThan(drawn.panel.x0);
        expect(x, label).toBeLessThan(drawn.panel.x1);
        expect(z, label).toBeGreaterThan(drawn.panel.z0);
        expect(z, label).toBeLessThan(drawn.panel.z1);
      });
      // The frame between the board and the panel
      drawn.strip.forEach(({ shown, wanted }) =>
        expect(
          colorMatches(shown, wanted),
          `${label}: ${shown} / ${wanted}`
        ).toBe(true)
      );
      await choose(page, "2d");
      await setUI(page, "axisLabelsSmall", true);
    }
  }
});

// Turns the large coordinates on (`small` false) or off and plays the scene
// frame by frame on a held clock, `step` seconds a frame, as shadeFrames
// does: each frame's gap and panel as drawn, and the offset of each reserve
// piece from the panel's near edge, until nothing animates or the view is
// driven. The first frame is drawn before the change reaches the scene; the
// clock does not move until it has.
const toggleFrames = (page, small, step = 1 / 60) =>
  page.evaluate(
    async ([small, step]) => {
      const { BoardScene } = window.__vm;
      const scene = BoardScene.scene;
      const now = performance.now.bind(performance);
      let t = now();
      performance.now = () => t;
      const frames = [];
      const frame = () => {
        scene.drawNow();
        const shot = scene.snapshot();
        frames.push({
          gap: shot.gap,
          z0: shot.panel.z0,
          reserve: shot.pieces
            .filter((p) => !p.square)
            .map((p) => p.z - shot.panel.z0),
          letters: shot.letters,
        });
        return shot;
      };
      try {
        frame();
        const target = BoardScene.layout.gap;
        await window.app.$store.dispatch("ui/SET_UI", [
          "axisLabelsSmall",
          small,
        ]);
        // (the app's own flushes, on a clock that stands still)
        for (let i = 0; i < 200 && BoardScene.layout.gap === target; i++) {
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        for (let i = 0; i < 600; i++) {
          if (!frame().looping) break;
          t += step * 1000;
        }
      } finally {
        performance.now = now;
      }
      return {
        frames,
        gap: BoardScene.layout.gap,
        panel: BoardScene.layout.panel,
      };
    },
    [small, step]
  );

// What is wrong with `frames` (toggleFrames's) for a gap that eases from
// `from` to `to` squares: it starts at `from`, and from the frame after
// that goes one way only, by less than half the way at once and in several
// frames, to end at `to`; and the reserve rides the panel all the while
const easeFaults = (frames, from, to) => {
  const faults = [];
  const way = to - from;
  const gaps = frames.map((f) => f.gap);
  if (Math.abs(gaps[0] - from) > 1e-9) faults.push(`starts at ${gaps[0]}`);
  if (Math.abs(gaps[gaps.length - 1] - to) > 1e-9) {
    faults.push(`ends at ${gaps[gaps.length - 1]}`);
  }
  const between = gaps.filter(
    (g) => Math.abs(g - from) > 1e-6 && Math.abs(g - to) > 1e-6
  ).length;
  if (between < 5) faults.push(`only ${between} frames between`);
  for (let i = 1; i < frames.length; i++) {
    const d = gaps[i] - gaps[i - 1];
    if (d * Math.sign(way) < -1e-9) faults.push(`back by ${d} at ${i}`);
    if (Math.abs(d) > Math.abs(way) / 2) faults.push(`jumps ${d} at ${i}`);
    if (Math.abs(frames[i].z0 - frames[i - 1].z0 - d) > 1e-9) {
      faults.push(`panel moves apart from the gap at ${i}`);
    }
    frames[i].reserve.forEach((off, j) => {
      if (Math.abs(off - frames[0].reserve[j]) > 1e-9) {
        faults.push(`reserve piece ${j} off the panel by ${off} at ${i}`);
      }
    });
  }
  return faults;
};

// The large coordinates turned on and off in 3D: the gap between the board
// and the panel eases as the 2D board's row does, over the pieces' time at
// Animation Speed, the panel and its reserve moving together, and it ends
// where 2D has the panel; with animations off, it is there at once
test("the gap under the board eases in 3D as in 2D, the reserve with the panel", async ({
  page,
}) => {
  test.setTimeout(300000);
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", true);
  await enter3D(page);
  await setView(page, "tilt", [0, 0]);
  await atRest(page);
  try {
    for (const speed of [0.5, 1]) {
      await setUI(page, "animationSpeed", speed);
      for (const small of [false, true]) {
        const label = `speed ${speed}, ${small ? "closing" : "opening"}`;
        const { frames, gap } = await toggleFrames(page, small);
        expect(gap > 0, label).toBe(!small);
        const from = frames[0].gap;
        expect(easeFaults(frames, from, gap), label).toEqual([]);
        // Over the pieces' time (0.3 s) at this speed, as the 2D row's
        // $board-transition-duration: no fewer frames than that time holds
        // (the clock moved a 60th of a second a frame)
        const moving = frames.filter(
          (f) => Math.abs(f.gap - gap) > 1e-6 && Math.abs(f.gap - from) > 1e-6
        ).length;
        expect(moving, label).toBeGreaterThanOrEqual(
          Math.floor((0.3 / speed) * 60) - 3
        );
        expect(moving, label).toBeLessThanOrEqual(
          Math.ceil((0.3 / speed) * 60)
        );
        await atRest(page);
        // Where 2D has the panel
        const flat = await domRects(page);
        const drawn = await sceneRects(page);
        expect(worstOff(drawn.panel, flat.panel), label).toBeLessThan(0.5);
      }
    }
    // Animations off: there at once
    await setUI(page, "animateBoard", false);
    for (const small of [false, true]) {
      const { frames, gap } = await toggleFrames(page, small);
      const changed = frames.findIndex((f) => f.gap !== frames[0].gap);
      expect(changed, `off, ${small}`).toBe(1);
      expect(frames[1].gap, `off, ${small}`).toBe(gap);
      frames[1].reserve.forEach((off, j) =>
        expect(off, `off, ${small}`).toBeCloseTo(frames[0].reserve[j], 9)
      );
    }
  } finally {
    await setUI(page, "animateBoard", true);
    await setUI(page, "animationSpeed", 1);
    await setUI(page, "axisLabelsSmall", true);
  }
});

// Plays the scene on real frames, the app's flushes, observers and timers
// running between them, the scene's clock held and moved on `step` seconds
// as each frame comes: `acts` is [[frame, source]], each the source of a
// function run (and awaited) before that frame. Each frame's gap and the
// panel's near edge as drawn, the letters' band in the gap (labels.js
// gapBand), and every piece as drawn, until nothing has animated for 10
// frames after the last act.
const driveFrames = (page, acts, step = 1 / 60) =>
  page.evaluate(
    async ([acts, step]) => {
      const { Board, BoardScene } = window.__vm;
      const now = performance.now.bind(performance);
      let t = now();
      performance.now = () => t;
      const last = Math.max(...acts.map(([at]) => at));
      const frames = [];
      try {
        for (let i = 0, still = 0; i < 900 && still < 10; i++) {
          for (const [at, act] of acts) {
            if (at === i) await new Function(`return (${act})()`)();
          }
          await new Promise((resolve) => requestAnimationFrame(resolve));
          const scene = BoardScene.scene;
          scene.drawNow();
          const shot = scene.snapshot();
          frames.push({
            gap: shot.gap,
            z0: shot.panel ? shot.panel.z0 : null,
            letters: shot.letters,
            pieces: Object.fromEntries(
              shot.pieces.map((p) => [
                p.id,
                { square: p.square || null, x: p.x, y: p.y, z: p.z },
              ])
            ),
          });
          still =
            i > last && !scene.stats().animating && !Board.resizing
              ? still + 1
              : 0;
          t += step * 1000;
        }
      } finally {
        performance.now = now;
      }
      return frames;
    },
    [acts, step]
  );

const LARGE_ON = `() => window.app.$store.dispatch("ui/SET_UI", ["axisLabelsSmall", false])`;
const LARGE_OFF = `() => window.app.$store.dispatch("ui/SET_UI", ["axisLabelsSmall", true])`;
const STEP_BACK = `() => window.app.$store.dispatch("game/PREV", { half: false, times: 1 })`;
const STEP_ON = `() => window.app.$store.dispatch("game/NEXT", { half: false, times: 1 })`;
const SELECT = `() => window.app.$store.dispatch("game/SELECT_PIECE", { type: "flat" })`;
const CANCEL = `() => window.app.$store.dispatch("game/CANCEL_MOVE")`;

// How far a piece (`id`) is drawn from one frame to the next, the largest
const largestStep = (frames, id) =>
  Math.max(
    ...frames.slice(1).map((f, i) => {
      const [a, b] = [frames[i].pieces[id], f.pieces[id]];
      return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    })
  );

// Plays the scene on real frames as driveFrames does (`acts`, `step`), and
// gives of each frame what the whole layout is drawn as: the board on
// screen as the scene draws it ([left, top, width, height] in px from the
// space's corner, through the camera) and as the DOM board under the canvas
// lies, the gap, and how much each band of coordinates on the frame is
// shown (labels.js shown: the letters' first)
const layoutFrames = (page, acts, step = 1 / 60) =>
  page.evaluate(
    async ([acts, step]) => {
      const { camera } = await window.app.$scene3d();
      const { Board, BoardScene } = window.__vm;
      const now = performance.now.bind(performance);
      let t = now();
      performance.now = () => t;
      const last = Math.max(...acts.map(([at]) => at));
      const frames = [];
      try {
        for (let i = 0, still = 0; i < 900 && still < 10; i++) {
          for (const [at, act] of acts) {
            if (at === i) await new Function(`return (${act})()`)();
          }
          await new Promise((resolve) => requestAnimationFrame(resolve));
          const scene = BoardScene.scene;
          scene.drawNow();
          const shot = scene.snapshot();
          const half = BoardScene.layout.size / 2;
          // (the box round its four corners: its own, from straight above)
          const corners = [
            [-half, -half],
            [half, -half],
            [-half, half],
            [half, half],
          ].map(([x, z]) => camera.project(BoardScene.camera, [x, 0, z]));
          const a = [0, 1].map((c) => Math.min(...corners.map((p) => p[c])));
          const b = [0, 1].map((c) => Math.max(...corners.map((p) => p[c])));
          const space = document
            .querySelector(".board-space")
            .getBoundingClientRect();
          const dom = document.querySelector(".board").getBoundingClientRect();
          frames.push({
            board: [a[0], a[1], b[0] - a[0], b[1] - a[1]],
            dom: [
              dom.left - space.left,
              dom.top - space.top,
              dom.width,
              dom.height,
            ],
            gap: shot.gap,
            labels: (shot.labelBands || []).map((band) => band.opacity),
          });
          const stats = scene.stats();
          still =
            i > last && !stats.animating && !stats.driving && !Board.resizing
              ? still + 1
              : 0;
          t += step * 1000;
        }
      } finally {
        performance.now = now;
      }
      return frames;
    },
    [acts, step]
  );

// What is wrong with `frames` (layoutFrames's) for a layout that eases
// whole: no part of the board's box on screen, and no band of coordinates'
// opacity, goes more than WHOLE_STEP of its way in one frame; the two bands
// of coordinates are shown as much as each other; and the DOM board under
// the canvas lies where the scene draws the board, at every frame. With
// `one` (a toggle not cut short), each also goes one way only, and is seen
// on its way in several frames.
const WHOLE_STEP = 0.25;
const wholeFaults = (frames, one = true) => {
  const faults = [];
  const parts = ["left", "top", "width", "height"];
  parts.forEach((part, c) => {
    const values = frames.map((f) => f.board[c]);
    const way = one
      ? values[values.length - 1] - values[0]
      : Math.max(...values) - Math.min(...values);
    if (Math.abs(way) < 1) return;
    let between = 0;
    values.slice(1).forEach((v, i) => {
      const d = v - values[i];
      if (Math.abs(d) > WHOLE_STEP * Math.abs(way) + 0.05) {
        faults.push(
          `${part} goes ${d.toFixed(2)} of ${way.toFixed(2)} at ${i + 1}`
        );
      }
      if (one && d * Math.sign(way) < -0.05) {
        faults.push(`${part} goes back ${d.toFixed(2)} at ${i + 1}`);
      }
      if (
        Math.abs(v - values[0]) > 0.05 &&
        Math.abs(v - values[values.length - 1]) > 0.05
      ) {
        between++;
      }
    });
    if (one && between < 5)
      faults.push(`${part}: ${between} frames on its way`);
  });
  frames.forEach((f, i) => {
    const off = Math.max(...f.board.map((v, c) => Math.abs(v - f.dom[c])));
    if (off > 0.6)
      faults.push(`the DOM board ${off.toFixed(2)} px off at ${i}`);
    if (f.labels.some((o) => Math.abs(o - f.labels[0]) > 1e-9)) {
      faults.push(`coordinates shown ${f.labels} at ${i}`);
    }
  });
  const shown = frames.map((f) => (f.labels.length ? f.labels[0] : 0));
  shown.slice(1).forEach((o, i) => {
    if (Math.abs(o - shown[i]) > WHOLE_STEP) {
      faults.push(`coordinates go from ${shown[i]} to ${o} at ${i + 1}`);
    }
    if (one && (o - shown[i]) * (shown[shown.length - 1] - shown[0]) < -1e-9) {
      faults.push(`coordinates go back from ${shown[i]} to ${o} at ${i + 1}`);
    }
  });
  return faults;
};

// Craig, 2026-12-09: in 3D the whole layout eases as the large coordinates
// are turned on or off, not the gap alone: the board's size on screen and
// its place, the frame, the gap and the coordinates, over the same time,
// the coordinates' opacity following it from its first frame (off: from
// all to none; on: from none to all); cut short, it carries on from what
// is on screen; and it ends where a toggle with animations off ends, which
// is there at once. In the vertical layout (the reserve under the board,
// top-anchored on a phone and centred on a desktop) and the horizontal.
// And from a tilted view, where the DOM board under the canvas is scaled
// and moved inside the view's own transform.
for (const [name, width, height, vertical, tilt = [0, 0]] of [
  ["a portrait phone", 390, 844, true],
  ["a desktop, vertical", 1280, 720, true],
  ["a desktop, horizontal", 1280, 720, false],
  ["a portrait phone, tilted", 390, 844, true, [0.4, 0.65]],
  ["a desktop, horizontal, tilted", 1280, 720, false, [0.4, 0.65]],
]) {
  test(`on ${name}, the whole 3D layout eases as the large coordinates are turned on or off`, async ({
    page,
  }) => {
    test.setTimeout(300000);
    await page.setViewportSize({ width, height });
    await setUI(page, "verticalLayoutAuto", false);
    await setUI(page, "verticalLayout", vertical);
    await loadPTN(page, MIDGAME);
    await setUI(page, "axisLabels", true);
    await setUI(page, "axisLabelsSmall", true);
    await enter3D(page);
    await setView(page, "tilt", tilt);
    await atRest(page);
    const list = (frames) =>
      frames
        .map(
          (f) =>
            `${f.board.map((v) => v.toFixed(1)).join(" ")} / ${f.labels
              .map((o) => o.toFixed(2))
              .join(" ")}`
        )
        .join("\n");
    try {
      const rests = {};
      for (const [on, act] of [
        [true, LARGE_ON],
        [false, LARGE_OFF],
      ]) {
        const label = `${name}, ${on ? "on" : "off"}`;
        const frames = await layoutFrames(page, [[1, act]]);
        const end = frames[frames.length - 1];
        rests[on] = end.board;
        expect(wholeFaults(frames), `${label}\n${list(frames)}`).toEqual([]);
        // (the board is drawn another size with them than without)
        expect(
          Math.abs(end.board[2] - frames[0].board[2]),
          `${label}\n${list(frames)}`
        ).toBeGreaterThan(2);
        // All the coordinates, from the first frame on; or none at the end
        const shown = frames.map((f) => f.labels);
        expect(shown[0].length, label).toBe(on ? 0 : 2);
        expect(end.labels.length, label).toBe(on ? 2 : 0);
        expect((on ? end : frames[0]).labels, label).toEqual([1, 1]);
        const changed = frames.findIndex(
          (f, i) => i && f.board[2] !== frames[0].board[2]
        );
        expect(shown[changed].length, `${label}\n${list(frames)}`).toBe(2);
        expect(shown[changed][0], `${label}\n${list(frames)}`).toBeGreaterThan(
          0
        );
        expect(shown[changed][0], `${label}\n${list(frames)}`).toBeLessThan(1);
        await atRest(page);
      }
      // Cut short: on, off 6 frames later, and on again 4 frames after
      const cut = await layoutFrames(page, [
        [1, LARGE_ON],
        [7, LARGE_OFF],
        [11, LARGE_ON],
      ]);
      expect(wholeFaults(cut, false), `cut short\n${list(cut)}`).toEqual([]);
      const cutEnd = cut[cut.length - 1];
      cutEnd.board.forEach((v, c) =>
        expect(v, `cut short\n${list(cut)}`).toBeCloseTo(rests[true][c], 1)
      );
      expect(cutEnd.labels, `cut short\n${list(cut)}`).toEqual([1, 1]);
      await atRest(page);
      // Animations off: there at once, and where the eased toggles ended
      await setUI(page, "animateBoard", false);
      for (const [on, act] of [
        [false, LARGE_OFF],
        [true, LARGE_ON],
      ]) {
        const label = `${name}, at once, ${on ? "on" : "off"}`;
        const frames = await layoutFrames(page, [[1, act]]);
        const end = frames[frames.length - 1];
        end.board.forEach((v, c) =>
          expect(v, `${label}\n${list(frames)}`).toBeCloseTo(rests[on][c], 1)
        );
        const sizes = [...new Set(frames.map((f) => f.board[2].toFixed(2)))];
        expect(sizes.length, `${label}\n${list(frames)}`).toBe(2);
        expect(
          new Set(frames.map((f) => (f.labels.length ? f.labels[0] : 0))).size,
          `${label}\n${list(frames)}`
        ).toBe(2);
        await atRest(page);
      }
    } finally {
      await setUI(page, "animateBoard", true);
      await setUI(page, "axisLabelsSmall", true);
    }
  });
}

// Plays real frames, `acts` as layoutFrames has them, and gives of each
// frame what a toggle of the large coordinates has on screen, whichever
// board shows it, sampled once the app's own frame callbacks have run: the
// board's width, its left edge and its top edge in the space, in px, the
// panel under it (`panel`: its top and bottom edges in the space, or
// null with none; the scene's as it draws it, from straight above), the
// gap under it,
// and how much the coordinates are shown (the scene's bands; the 2D
// letters' opacity or, where they open by their line, how far open that
// is, and the numbers' line); with the time its frame was
// drawn for (`t`, ms: the frame's own clock, which the 2D board's
// transitions go by)
const VIEW_2D = `() => { const r = window.app.$settingsRegistry; return r.setValue(window.app.$store.dispatch, r.byId("ui:board3D"), "2d"); }`;
const VIEW_3D = `() => { const r = window.app.$settingsRegistry; return r.setValue(window.app.$store.dispatch, r.byId("ui:board3D"), "3d"); }`;
const switchFrames = (page, acts) =>
  page.evaluate(async (acts) => {
    const { camera } = await window.app.$scene3d();
    const { Board } = window.__vm;
    // (resolved, once the frame is drawn, with the time it was drawn for)
    const frame = () =>
      new Promise((resolve) =>
        requestAnimationFrame((time) => setTimeout(() => resolve(time), 0))
      );
    // When the scene drew what it shows, by the clock it goes by: behind a
    // stall, the frame's own time, which the 2D board's transitions go by,
    // can be a hundred ms and more before it
    const drawnAt = (scene) =>
      performance.now() -
      ((scene.now() - scene.stats().clockDrawn) * 1000) /
        window.app.$store.state.ui.animationSpeed;
    // (an act is done before the frame of its number, or, given a test of
    // the last frame instead, a string, before the first frame after one
    // that passes it)
    const last = Math.max(
      0,
      ...acts.map(([at]) => at).filter((at) => typeof at === "number")
    );
    const done = new Set();
    const due = (at, i) => {
      if (typeof at === "number") return at === i;
      if (done.has(at) || !frames.length) return false;
      if (!new Function("f", `return ${at}`)(frames[frames.length - 1])) {
        return false;
      }
      done.add(at);
      return true;
    };
    const waiting = () =>
      acts.some(([at]) => typeof at !== "number" && !done.has(at));
    const frames = [];
    const openOf = (el) => {
      if (!el) return 0;
      const open = el.style.getPropertyValue("--axis-open");
      return open === "" ? 1 : Number(open);
    };
    for (let i = 0, still = 0, was = ""; i < 900 && still < 20; i++) {
      for (const [at, act] of acts) {
        if (due(at, i)) await new Function(`return (${act})()`)();
      }
      const time = await frame();
      const BoardScene = Board.$refs.scene;
      const scene =
        Board.sceneShowing && BoardScene && BoardScene.scene
          ? BoardScene.scene
          : null;
      const space = document
        .querySelector(".board-space")
        .getBoundingClientRect();
      const container = document.querySelector(".board-container");
      let shot;
      if (scene) {
        const snap = scene.snapshot();
        const half = BoardScene.layout.size / 2;
        const a = camera.project(BoardScene.camera, [-half, 0, -half]);
        const b = camera.project(BoardScene.camera, [half, 0, half]);
        const unit = (b[0] - a[0]) / BoardScene.layout.size;
        const bands = (snap.labelBands || []).map((band) => band.opacity);
        const canvas = BoardScene.$el.getBoundingClientRect();
        const drawn = scene.layoutShown();
        const edge = (z) =>
          canvas.top -
          space.top +
          camera.project(BoardScene.camera, [0, 0, z])[1];
        shot = {
          view: "3d",
          left: a[0],
          top: canvas.top - space.top + a[1],
          width: b[0] - a[0],
          panel:
            drawn && drawn.vertical && drawn.panel
              ? [edge(drawn.panel.z0), edge(drawn.panel.z1)]
              : null,
          gap: snap.gap * unit,
          letters: bands.length ? bands[0] : 0,
          numbers: bands.length ? bands[1] : 0,
        };
      } else {
        const board = document.querySelector(".board").getBoundingClientRect();
        const panel = document.querySelector(".unplayed-bg");
        const x = document.querySelector(".x-axis");
        const y = document.querySelector(".y-axis");
        const between =
          container.classList.contains("vertical") &&
          container.classList.contains("show-unplayed-pieces");
        const shelf = panel ? panel.getBoundingClientRect() : null;
        shot = {
          view: "2d",
          left: board.left - space.left,
          top: board.top - space.top,
          width: board.width,
          panel:
            between && shelf
              ? [shelf.top - space.top, shelf.bottom - space.top]
              : null,
          gap: between ? panel.getBoundingClientRect().top - board.bottom : 0,
          letters: !x
            ? 0
            : between
            ? Number(getComputedStyle(x).opacity)
            : openOf(x),
          numbers: openOf(y),
        };
      }
      const stats = scene ? scene.stats() : null;
      const key = JSON.stringify(shot);
      // (the time its frame was drawn for, in ms, and the time it was
      // sampled, `at`, which what it shows is no later than, and the
      // scene's programs so far: not part of what has to stand still)
      // (never back, where the 2D board takes over behind a stall)
      shot.t = Math.max(
        scene ? drawnAt(scene) : time,
        frames.length ? frames[frames.length - 1].t : 0
      );
      shot.at = performance.now();
      shot.programs = stats ? stats.programs : null;
      frames.push(shot);
      still =
        i > last &&
        !waiting() &&
        key === was &&
        !Board.resizing &&
        !(stats && (stats.animating || stats.driving))
          ? still + 1
          : 0;
      was = key;
    }
    return frames;
  }, acts);
// How much of its way an ease of `ease` ms on the board's curve
// (cubic-bezier(0.3, 0.3, 0.5, 1), the 2D board's transitions and the
// scene's eases: 300 ms over Animation Speed) can go in a frame that took
// `ms`: the curve's steepest is 1.6 times its mean, so no more than
// 2 * ms / ease of it, with a frame's worth of room for when the frame was
// sampled. A step is judged by this, never by the count of frames: the
// ease goes by the clock, and frames are long ones now and then. (So a
// snap inside one frame that took ease / 2 - 17 ms or more, 133 ms at
// speed 1, is not caught by it.)
const easeAllows = (ms, ease = 300) => (2 * (ms + 17)) / ease;
const listSwitch = (frames) =>
  frames
    .map(
      (f, i) =>
        `${i} ${f.view} ${f.left.toFixed(1)} ${f.width.toFixed(
          1
        )} gap ${f.gap.toFixed(1)} ${f.letters.toFixed(2)} ${f.numbers.toFixed(
          2
        )}${f.top === undefined ? "" : ` top ${f.top.toFixed(1)}`}${
          f.t === undefined ? "" : ` +${Math.round(f.t - frames[0].t)} ms`
        }`
    )
    .join("\n");

// Craig, 2026-12-09 (review I-1): the board changed (2D for 3D, or back)
// while a toggle of the large coordinates eases, the board that shows next
// carries on from what was on screen, as the gap is handed over at rest:
// the board's width and its left edge, the gap under it and how much the
// coordinates are shown are in the first frame of the new board where the
// last frame of the old one had them, on their way, and ease on to where
// that board has them at rest. (The board's top is the scene's own: the
// two boards' differ at rest.) Coordinates on their way out in 2D are
// drawn by the scene that takes over, as far shown, and go on to none
// (review I-1b, 2026-12-10), with no program made for them.
// The ease is by the clock, and the frames after a change of board are
// long ones (60 to 280 ms on the machine this was written on), so a frame
// is judged by the time it took (review I-1a): no step is larger than the
// ease allows in that time, nor is the rest reached sooner than it could
// be. A step at the takeover itself is bounded whatever the frame took.
// Known limit: a snap inside a single frame of some 133 ms or more after
// the takeover (easeAllows: the whole way is allowed by then) cannot be
// told from the ease and is not caught; the takeover's bar and the short
// frames are what catch one.
const carriesOn = async (page, from, on, style) => {
  test.setTimeout(300000);
  await page.setViewportSize({ width: 390, height: 844 });
  await setUI(page, "verticalLayoutStyle", style);
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", on);
  await enter3D(page);
  await setView(page, "tilt", [0, 0]);
  await atRest(page);
  // (the programs made behind the first frame are all made)
  await expect
    .poll(
      () =>
        page.evaluate(() => window.__vm.BoardScene.scene.stats().background),
      { timeout: 60000 }
    )
    .toBe(false);
  if (from === "3d") await slowly(page);
  try {
    if (from === "2d") {
      await choose(page, "2d");
      await switchFrames(page, [[0, "() => 0"]]);
    }
    const frames = await switchFrames(page, [
      [1, on ? LARGE_ON : LARGE_OFF],
      // (once the coordinates are a seventh of the way, however long
      // the frames are)
      [
        on ? "f.numbers > 0.15" : "f.numbers < 0.85",
        from === "3d" ? VIEW_2D : VIEW_3D,
      ],
    ]);
    const list = listSwitch(frames);
    const at = frames.findIndex((f) => f.view !== from);
    expect(at, list).toBeGreaterThan(1);
    const [left, after, end] = [
      frames[at - 1],
      frames[at],
      frames[frames.length - 1],
    ];
    // Where the way to the other board's rest starts: into 3D, the last
    // frame of the 2D board; out of it, the frame 2D is chosen after, as the
    // scene goes all of it, before the 2D board shows
    const start =
      from === "3d"
        ? frames.findIndex((f) => (on ? f.numbers > 0.15 : f.numbers < 0.85))
        : at - 1;
    const first = from === "3d" ? start : at;
    const before = frames[start];
    if (from === "3d") {
      expect(start, list).toBeGreaterThan(0);
      expect(start, list).toBeLessThan(at - 1);
      [
        ["width", 0.5],
        ["left", 0.5],
        ["top", 0.75],
        ["gap", 0.5],
        ["letters", 0.01],
        ["numbers", 0.01],
      ].forEach(([key, bar]) =>
        expect(Math.abs(left[key] - end[key]), `${list}\n${key}`).toBeLessThan(
          bar
        )
      );
    }
    // (cut short on its way)
    expect(Math.abs(before.width - frames[0].width), list).toBeGreaterThan(1);
    expect(Math.abs(before.width - end.width), list).toBeGreaterThan(1);
    // Where it was, in the first frame of the other board. (The scene's
    // first frame is drawn a frame's ease on from what it took over, and
    // the 2D board eased on until it was taken: a few px of a way of 22
    // for the width and 35 for the gap.)
    const [near, nearGap] = from === "3d" ? [1.5, 3] : [3, 5];
    expect(Math.abs(after.width - left.width), list).toBeLessThan(near);
    expect(Math.abs(after.left - left.left), list).toBeLessThan(near);
    expect(Math.abs(after.gap - left.gap), list).toBeLessThan(nearGap);
    expect(Math.abs(after.letters - left.letters), list).toBeLessThan(0.15);
    expect(Math.abs(after.numbers - left.numbers), list).toBeLessThan(0.15);
    // On from there, one way, to the rest, no faster than the ease goes
    // (easeAllows; 300 ms at speed 1, 1200 at the slowest)
    const EASE = from === "3d" ? 300 / SLOWEST : 300;
    const way = end.width - before.width;
    const ways = {
      width: [Math.abs(way), 0.5],
      gap: [Math.abs(end.gap - before.gap), 1],
      letters: [Math.abs(end.letters - before.letters), 0.03],
      numbers: [Math.abs(end.numbers - before.numbers), 0.03],
    };
    frames.slice(first).forEach((f, i) => {
      if (!i) return;
      const last = frames[first + i - 1];
      const label = `${list}\nframe ${first + i}`;
      expect((f.width - last.width) * Math.sign(way), label).toBeGreaterThan(
        -0.3
      );
      const share = easeAllows(f.t - last.t, EASE);
      Object.keys(ways).forEach((key) => {
        const [whole, slack] = ways[key];
        expect(Math.abs(f[key] - last[key]), `${label}, ${key}`).toBeLessThan(
          whole * share + slack
        );
      });
    });
    // Out of 3D the board goes to its rest as one (review m-1): its top, which its width, the coordinates' row and the gap under
    // it move, goes one way, never past where it rests
    if (from === "3d") {
      const tops = frames.slice(first).map((f) => f.top);
      const rise = Math.sign(end.top - tops[0]);
      tops.forEach((top, i) => {
        const label = `${list}\nframe ${first + i}, top`;
        expect((end.top - top) * rise, label).toBeGreaterThan(-0.75);
        if (i) {
          expect((top - tops[i - 1]) * rise, label).toBeGreaterThan(-0.75);
        }
      });
    }
    // Under Full the two boards lay the board out alike, so its top is
    // handed over too (review I-2, 2026-12-10): where it was in the first
    // frame of the other board, and on from there one way, never past where
    // it rests, no faster than the ease goes
    if (style === "full") {
      expect(Math.abs(after.top - left.top), list).toBeLessThan(near);
      const rise = Math.sign(end.top - before.top);
      const whole = Math.abs(end.top - before.top);
      frames.slice(first).forEach((f, i) => {
        const label = `${list}\nframe ${first + i}, top`;
        expect((end.top - f.top) * rise, label).toBeGreaterThan(-0.75);
        if (!i) return;
        const last = frames[first + i - 1];
        expect((f.top - last.top) * rise, label).toBeGreaterThan(-0.75);
        expect(Math.abs(f.top - last.top), label).toBeLessThan(
          whole * easeAllows(f.at - last.t, EASE) + 0.5
        );
      });
    }

    // by: on the board's curve it is then 0.55 of the way)
    const there = frames
      .slice(first)
      .find((f) => Math.abs(f.width - end.width) <= 0.5);
    expect(there.t - frames[first].t, list).toBeGreaterThan(0.4 * EASE);
    // No program is made by a scene taking over
    const made = frames
      .filter((f) => f.programs !== null)
      .map((f) => f.programs);
    expect(new Set(made).size, `${list}\n${made}`).toBe(1);
    expect(end.letters, list).toBe(on ? 1 : 0);
    expect(end.numbers, list).toBe(on ? 1 : 0);
    // (where that board has it with no toggle under way)
    await setUI(page, "axisLabelsSmall", !on);
    const rest = await switchFrames(page, [[0, on ? LARGE_ON : LARGE_OFF]]);
    const settled = rest[rest.length - 1];
    expect(end.width, list).toBeCloseTo(settled.width, 0);
    expect(end.gap, list).toBeCloseTo(settled.gap, 0);
  } finally {
    await setUI(page, "axisLabelsSmall", true);
  }
};
for (const [name, from, on] of [
  ["leaving 3D as the large coordinates come", "3d", true],
  ["leaving 3D as the large coordinates go", "3d", false],
  ["coming into 3D as the large coordinates come", "2d", true],
  ["coming into 3D as the large coordinates go", "2d", false],
]) {
  test(`${name}, the board that shows carries on from what was on screen`, async ({
    page,
  }) => carriesOn(page, from, on, "compact"));
  // (the same under Full, where the board's top is the same in both)
  test(`under Full, ${name}, the board that shows carries on, its top too`, async ({
    page,
  }) => carriesOn(page, from, on, "full"));
}

// Craig, 2026-12-09 (review I-2): in 2D the large coordinates, turned on or
// off, have one clock and one curve with all that eases with them: in
// every frame the letters and the numbers are as far on their way as each
// other, and the board's width, its top and the gap under it are where
// that share of the way puts them between their two rests; turned off and
// on again on the way, each turns back in the next frame from where it is
// (no standing, no step), and it ends where it rests with them on. A frame
// is judged by the time it took (easeAllows), and one in which nothing
// moved is no fault (two samples can fall in one frame drawn), but it
// never stands for more than two frames on its way. In the
// vertical layout (the letters between the board and the reserve, fading)
// and the horizontal (their line opening under the board).
for (const [name, width, height, vertical] of [
  ["a portrait phone", 390, 844, true],
  ["a desktop, horizontal", 1280, 720, false],
]) {
  test(`on ${name}, a 2D toggle of the large coordinates cut short goes on as one`, async ({
    page,
  }) => {
    test.setTimeout(300000);
    await page.setViewportSize({ width, height });
    await setUI(page, "verticalLayoutAuto", false);
    await setUI(page, "verticalLayout", vertical);
    await loadPTN(page, MIDGAME);
    await setUI(page, "axisLabels", true);
    await setUI(page, "axisLabelsSmall", true);
    await setUI(page, "animationSpeed", 0.25);
    await find(page, "Board");
    try {
      await boardSettled(page, vertical);
      const off = (await switchFrames(page, [[0, "() => 0"]])).pop();
      const whole = await switchFrames(page, [[1, LARGE_ON]]);
      const on = whole[whole.length - 1];
      await switchFrames(page, [[1, LARGE_OFF]]);
      // On; off once the numbers are four tenths open; on again once they
      // are a quarter open
      const { frames, offAt, onAt } = await page.evaluate(async () => {
        // (resolved, once the frame is drawn, with the time it was drawn
        // for)
        const frame = () =>
          new Promise((resolve) =>
            requestAnimationFrame((time) => setTimeout(() => resolve(time), 0))
          );
        const set = (small) =>
          window.app.$store.dispatch("ui/SET_UI", ["axisLabelsSmall", small]);
        const openOf = (el) => {
          if (!el) return 0;
          const open = el.style.getPropertyValue("--axis-open");
          return open === "" ? 1 : Number(open);
        };
        const shot = () => {
          const container = document.querySelector(".board-container");
          const space = document
            .querySelector(".board-space")
            .getBoundingClientRect();
          const board = document
            .querySelector(".board")
            .getBoundingClientRect();
          const x = document.querySelector(".x-axis");
          const between =
            container.classList.contains("vertical") &&
            container.classList.contains("show-unplayed-pieces");
          return {
            view: "2d",
            left: board.left - space.left,
            top: board.top - space.top,
            width: board.width,
            gap: between
              ? document.querySelector(".unplayed-bg").getBoundingClientRect()
                  .top - board.bottom
              : 0,
            letters: !x
              ? 0
              : between
              ? Number(getComputedStyle(x).opacity)
              : openOf(x),
            numbers: openOf(document.querySelector(".y-axis")),
          };
        };
        const frames = [{ ...shot(), t: await frame() }];
        let [offAt, onAt, still] = [null, null, 0];
        await set(false);
        for (let i = 1; i < 900 && still < 20; i++) {
          const time = await frame();
          const next = shot();
          const last = frames[frames.length - 1];
          still =
            onAt !== null &&
            JSON.stringify(next) === JSON.stringify({ ...last, t: undefined })
              ? still + 1
              : 0;
          // (the time its frame was drawn for: not part of what stands
          // still)
          next.t = time;
          frames.push(next);
          if (offAt === null && next.numbers > 0.4) {
            offAt = i;
            await set(true);
          } else if (offAt !== null && onAt === null && next.numbers < 0.25) {
            onAt = i;
            await set(false);
          }
        }
        return { frames, offAt, onAt };
      });
      const list = `${name}: off at ${offAt}, on at ${onAt}\n${listSwitch(
        frames
      )}`;
      const lerp = (key, share) => off[key] + (on[key] - off[key]) * share;
      // (the board is another size with them, and it was cut short on its
      // way, both times)
      expect(Math.abs(on.width - off.width), list).toBeGreaterThan(5);
      for (const at of [offAt, onAt]) {
        expect(frames[at].numbers, list).toBeGreaterThan(0.02);
        expect(frames[at].numbers, list).toBeLessThan(0.98);
      }
      // (300 ms over the speed of 0.25 set above)
      const EASE = 300 / 0.25;
      let stood = 0;
      frames.forEach((f, i) => {
        const label = `${list}\nframe ${i}`;
        // Together
        expect(Math.abs(f.letters - f.numbers), label).toBeLessThan(0.03);
        // All of it as far on its way
        expect(
          Math.abs(f.width - lerp("width", f.numbers)),
          label
        ).toBeLessThan(1);
        expect(Math.abs(f.top - lerp("top", f.numbers)), label).toBeLessThan(
          1.5
        );
        expect(Math.abs(f.gap - lerp("gap", f.numbers)), label).toBeLessThan(
          1.5
        );
        if (!i) return;
        // Coming until it is turned off, going from the next frame until
        // it is turned on, coming again from the next
        const step = f.numbers - frames[i - 1].numbers;
        const going = i > offAt && i <= onAt;
        // (the frame after it is turned is that turn's first: where it was)
        if (i === offAt + 1 || i === onAt + 1) {
          expect(Math.abs(step), label).toBeLessThan(0.02);
        } else if (frames[i - 1].numbers > 0 && frames[i - 1].numbers < 1) {
          expect(step * (going ? -1 : 1), label).toBeGreaterThanOrEqual(0);
        }
        // No faster than the ease goes in the time the frame took
        expect(Math.abs(step), label).toBeLessThan(
          easeAllows(f.t - frames[i - 1].t, EASE) + 0.03
        );
        // On its way it never stands for more than two frames (the turn's
        // first among them)
        const onWay = frames[i - 1].numbers > 0 && frames[i - 1].numbers < 1;
        stood = onWay && step === 0 ? stood + 1 : 0;
        expect(stood, label).toBeLessThanOrEqual(2);
      });
      const end = frames[frames.length - 1];
      expect(end.numbers, list).toBe(1);
      expect(end.width, list).toBeCloseTo(on.width, 1);
      expect(end.top, list).toBeCloseTo(on.top, 1);
    } finally {
      await setUI(page, "animationSpeed", 1);
      await setUI(page, "axisLabelsSmall", true);
    }
  });
}

// While the gap under the board eases, a piece flying into the reserve
// lands on the panel where it is drawn then, and goes on with it; and a
// reserve piece taken into the hand, or put back, lifts and settles on the
// panel as it moves. On real frames at speed 0.5, nothing jumps, and each
// ends where it rests.
test("a piece moving into or in the reserve keeps to the panel as the gap eases", async ({
  page,
}) => {
  test.setTimeout(300000);
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", true);
  await setUI(page, "animationSpeed", 0.5);
  await enter3D(page);
  await setView(page, "tilt", [0, 0]);
  await atRest(page);
  // Where every piece rests, as placed
  const resting = () =>
    page.evaluate(() =>
      Object.fromEntries(
        window.__vm.BoardScene.pieces.map((p) => [p.id, [p.x, p.y, p.z]])
      )
    );
  const endsAtRest = async (frames, label) => {
    const rest = await resting();
    const end = frames[frames.length - 1].pieces;
    Object.entries(rest).forEach(([id, [x, y, z]]) =>
      expect(
        Math.max(
          Math.abs(end[id].x - x),
          Math.abs(end[id].y - y),
          Math.abs(end[id].z - z)
        ),
        `${label}: piece ${id} rests where it is placed`
      ).toBeLessThan(1e-9)
    );
  };
  try {
    // The last piece placed, called back into the reserve: first with
    // nothing else moving, for how long it flies and how far it goes a frame
    const alone = await driveFrames(page, [[0, STEP_BACK]]);
    const first = alone[0].pieces;
    const last = alone[alone.length - 1].pieces;
    const id = Object.keys(first).find(
      (key) => first[key].square && !last[key].square
    );
    expect(id, "a piece called back into the reserve").toBeTruthy();
    const landed = alone.findIndex((f) =>
      ["x", "y", "z"].every((k) => f.pieces[id][k] === last[id][k])
    );
    const flight = largestStep(alone, id);
    await atRest(page);
    await driveFrames(page, [[0, STEP_ON]]);
    await atRest(page);
    // And with the gap open, into the panel's place there
    await driveFrames(page, [[0, LARGE_ON]]);
    await atRest(page);
    const opened = await driveFrames(page, [[0, STEP_BACK]]);
    const flightOpen = largestStep(opened, id);
    await atRest(page);
    await driveFrames(page, [
      [0, STEP_ON],
      [1, LARGE_OFF],
    ]);
    await atRest(page);
    // The most a piece on its way may be drawn further in a frame than its
    // path takes it (onPanel): the panel's step, and its share of the
    // panel's offset growing evenly over its flight (no more than the gap)
    const panelStep = (gaps, open) =>
      Math.max(...gaps.slice(1).map((g, i) => Math.abs(g - gaps[i]))) +
      open / (landed - 1);

    // Again, with the gap opening part of the way before it lands: the
    // panel's ease (0.3 s at speed 0.5) half done as it would have landed
    const ease = Math.round((0.3 / 0.5) * 60);
    const at = Math.max(1, landed - Math.round(ease / 2));
    const frames = await driveFrames(page, [
      [0, STEP_BACK],
      [at, LARGE_ON],
    ]);
    const gaps = frames.map((f) => f.gap);
    const open = gaps[gaps.length - 1];
    expect(open, "the gap opened").toBeGreaterThan(0.1);
    const down = frames.findIndex(
      (f, i) =>
        i >= at &&
        f.pieces[id].y === frames[frames.length - 1].pieces[id].y &&
        f.pieces[id].x === frames[frames.length - 1].pieces[id].x
    );
    expect(
      gaps[down] > gaps[at] + 1e-6 && gaps[down] < open - 1e-6,
      `it lands while the gap eases (frame ${down}, gap ${gaps[down]})`
    ).toBe(true);
    // From when it is down, it keeps its place on the panel
    const offset = (f) => f.pieces[id].z - f.z0;
    const rest = offset(frames[frames.length - 1]);
    frames
      .slice(down)
      .forEach((f, i) =>
        expect(
          Math.abs(offset(f) - rest),
          `landed piece off its place on the panel at frame ${down + i}`
        ).toBeLessThan(1e-9)
      );
    // And it never goes further in a frame than its flight did, and the
    // panel under it
    expect(largestStep(frames, id), "the largest step").toBeLessThanOrEqual(
      flight + panelStep(gaps, open) + 1e-9
    );
    await endsAtRest(frames, "called back");
    await atRest(page);
    await driveFrames(page, [
      [0, STEP_ON],
      [1, LARGE_OFF],
    ]);
    await atRest(page);

    // Called back a few frames after the gap starts to open: it sets off
    // from the board and comes down on the panel where it is drawn
    const later = await driveFrames(page, [
      [0, LARGE_ON],
      [3, STEP_BACK],
    ]);
    const laterGaps = later.map((f) => f.gap);
    expect(laterGaps[3] > 0 && laterGaps[3] < open).toBe(true);
    expect(
      largestStep(later, id),
      "the largest step, later"
    ).toBeLessThanOrEqual(flightOpen + panelStep(laterGaps, open) + 1e-9);
    const laterRest = offset(later[later.length - 1]);
    later.forEach((f, i) => {
      const p = f.pieces[id];
      const end = later[later.length - 1].pieces[id];
      if (i > 3 && p.x === end.x && p.y === end.y) {
        expect(
          Math.abs(offset(f) - laterRest),
          `later: landed piece off its place on the panel at frame ${i}`
        ).toBeLessThan(1e-9);
      }
    });
    await endsAtRest(later, "called back later");
    await atRest(page);
    await driveFrames(page, [
      [0, STEP_ON],
      [1, LARGE_OFF],
    ]);
    await atRest(page);

    // Called back, the gap opening as it flies, and put on again before it
    // lands, its new flight set off late (as one that would meet a moving
    // thing): it goes on meanwhile with the flight it had, as it is drawn
    // on the panel's way, and never jumps. On frames a 240th of a second
    // apart, so that a frame's step on the way is well under the gap's
    // change; the bar is the same as above, on such frames: the same
    // flights' largest step with the gap shut, first, and the panel's.
    const fine = 1 / 240;
    const k = Math.round((landed - 1) * 4 * 0.7);
    const LATE_STEP_ON = `async () => {
      const test = window.__sceneTest;
      test.lateSetOff = 0.1;
      try {
        await window.app.$store.dispatch("game/NEXT", { half: false, times: 1 });
        // (the app's own flushes, until the scene has started its motion)
        const scene = window.__vm.BoardScene.scene;
        let started = [];
        for (let i = 0; i < 200 && !started.some((m) => m.prior); i++) {
          await new Promise((resolve) => setTimeout(resolve, 0));
          started = scene.snapshot().started;
        }
        window.__lateStarted = started;
      } finally {
        delete test.lateSetOff;
      }
    }`;
    const lateStarted = async (label) => {
      const started = await page.evaluate(() => {
        const list = window.__lateStarted;
        delete window.__lateStarted;
        return list;
      });
      const late = started.find((m) => m.id === id);
      expect(
        late && late.prior && late.delay > 0,
        `${label}: taken over in flight and set off late: ${JSON.stringify(
          started
        )}`
      ).toBe(true);
    };
    const dryTaken = await driveFrames(
      page,
      [
        [0, STEP_BACK],
        [k + 8, LATE_STEP_ON],
      ],
      fine
    );
    await lateStarted("gap shut");
    await endsAtRest(dryTaken, "taken over, gap shut");
    await atRest(page);
    const taken = await driveFrames(
      page,
      [
        [0, STEP_BACK],
        [k, LARGE_ON],
        [k + 8, LATE_STEP_ON],
      ],
      fine
    );
    await lateStarted("gap opening");
    const takenGaps = taken.map((f) => f.gap);
    const takenOpen = takenGaps[takenGaps.length - 1];
    expect(
      takenGaps[k + 8] > 0 && takenGaps[k + 8] < takenOpen,
      "taken over while the gap eases"
    ).toBe(true);
    const fineStep =
      Math.max(
        ...takenGaps.slice(1).map((g, i) => Math.abs(g - takenGaps[i]))
      ) +
      takenOpen / ((landed - 1) * 4);
    expect(
      largestStep(taken, id),
      "the largest step, taken over"
    ).toBeLessThanOrEqual(largestStep(dryTaken, id) + fineStep + 1e-9);
    await endsAtRest(taken, "taken over");
    await atRest(page);
    await driveFrames(page, [[0, LARGE_OFF]]);
    await atRest(page);

    // A reserve piece taken into the hand as the gap opens, and put back
    // as it closes: on the panel, where it is drawn, all the while
    for (const [label, acts] of [
      [
        "lifted",
        [
          [0, LARGE_ON],
          [6, SELECT],
        ],
      ],
      [
        "put back",
        [
          [0, LARGE_OFF],
          [6, CANCEL],
        ],
      ],
      [
        "lifting",
        [
          [0, SELECT],
          [2, LARGE_ON],
        ],
      ],
      [
        "putting back",
        [
          [0, CANCEL],
          [2, LARGE_OFF],
        ],
      ],
    ]) {
      const frames = await driveFrames(page, acts);
      const ys = (f) =>
        Object.fromEntries(Object.entries(f.pieces).map(([k, p]) => [k, p.y]));
      const [a, b] = [ys(frames[0]), ys(frames[frames.length - 1])];
      const moved = Object.keys(a).filter((k) => a[k] !== b[k]);
      expect(moved, `${label}: one piece lifts or settles`).toHaveLength(1);
      const [lid] = moved;
      const offsets = frames.map((f) => f.pieces[lid].z - f.z0);
      offsets.forEach((o, i) =>
        expect(
          Math.abs(o - offsets[0]),
          `${label}: off the panel by ${o - offsets[0]} at frame ${i}`
        ).toBeLessThan(1e-9)
      );
      const gaps = frames.map((f) => f.gap);
      expect(
        gaps[6] !== gaps[0] && gaps[6] !== gaps[gaps.length - 1],
        `${label}: while the gap eases`
      ).toBe(true);
      await endsAtRest(frames, label);
      await atRest(page);
    }
  } finally {
    await page.evaluate(() => window.app.$store.dispatch("game/CANCEL_MOVE"));
    await page.evaluate(() =>
      window.app.$store.dispatch("game/LAST", { half: false })
    );
    await setUI(page, "animationSpeed", 1);
    await setUI(page, "axisLabelsSmall", true);
  }
});

// In 2D the gap's row alone eases, at Animation Speed; a board of another
// size changes the board's and the panel's rows at once, as it always has
test("in 2D the gap's row eases, and nothing else of the grid", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", true);
  await setUI(page, "animationSpeed", 0.5);
  // The grid's rows in each frame from the change on, until they have been
  // the same for 20 frames
  const rowFrames = (act) =>
    page.evaluate(async (act) => {
      const container = document.querySelector(".board-container");
      const rows = () =>
        getComputedStyle(container).gridTemplateRows.split(" ").map(parseFloat);
      const frames = [rows()];
      await new Function(`return (${act})()`)();
      for (let same = 0, i = 0; same < 20 && i < 600; i++) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const next = rows();
        same =
          JSON.stringify(next) === JSON.stringify(frames[frames.length - 1])
            ? same + 1
            : 0;
        frames.push(next);
      }
      return frames;
    }, act);
  try {
    await expect(page.locator(".board-container.vertical")).toHaveCount(1);
    const opening = await rowFrames(
      `() => window.app.$store.dispatch("ui/SET_UI", ["axisLabelsSmall", false])`
    );
    const gaps = opening.map((rows) => rows[3]);
    const last = gaps[gaps.length - 1];
    expect(last).toBeGreaterThan(10);
    // Several frames on its way, never back
    expect(
      gaps.filter((g) => g > 0.5 && g < last - 0.5).length
    ).toBeGreaterThan(5);
    gaps.slice(1).forEach((g, i) => expect(g).toBeGreaterThanOrEqual(gaps[i]));
    const resized = await rowFrames(
      `() => window.app.$store.dispatch("game/ADD_GAME", {
        ptn: '[Size "8"]\\n\\n1. a1 h8',
        name: "Eight",
        state: {},
      })`
    );
    // Another size: the rows go from the old board's to the new one's in
    // one frame, through nothing between
    const end = resized[resized.length - 1];
    expect(end[4]).not.toBeCloseTo(resized[0][4], 0);
    resized.forEach((rows, i) =>
      expect(
        [resized[0], end].some(
          (r) => JSON.stringify(r) === JSON.stringify(rows)
        ),
        `frame ${i}: ${rows}`
      ).toBe(true)
    );
  } finally {
    await setUI(page, "animationSpeed", 1);
    await setUI(page, "axisLabelsSmall", true);
  }
});

// In 2D, each frame as the large coordinates are turned on or off: the
// file letters come and go with the gap between the board and the panel
// (Craig, 2026-12-09), shown from its first frame, their opacity following
// its ease (on: from none to all; off: from all to none, there until it
// has shut), and only between the board and the panel, never over either
// (their line is cut to the gap); and with animations off the panel's corners are their new ones in
// the first frame, as everything else is (their radius, in the panel's em:
// the em itself follows the board's new size a frame or two later)
test("in 2D the letters keep to the gap as it opens, and the corners keep to the rest", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", true);
  await setUI(page, "animationSpeed", 0.5);
  // Each frame from the change on, until the panel's top has stayed put
  // for 20 frames: the letters' opacity and the top of the highest and the
  // bottom of the lowest of their line boxes, the board's bottom, the
  // panel's top and its top corners' radius in its em
  const frames = (small) =>
    page.evaluate(async (small) => {
      const shot = () => {
        const axis = document.querySelector(".x-axis");
        const panel = document.querySelector(".unplayed-bg");
        // (what shows of each letter's line: cut to their row where that
        // clips them)
        const row = axis ? axis.getBoundingClientRect() : null;
        const cut = axis && getComputedStyle(axis).clipPath !== "none";
        const letters = axis
          ? [...axis.children]
              .map((el) => el.getBoundingClientRect())
              .map((r) => ({
                top: cut ? Math.max(r.top, row.top) : r.top,
                bottom: cut ? Math.min(r.bottom, row.bottom) : r.bottom,
              }))
          : [];
        const style = getComputedStyle(panel);
        return {
          opacity: axis ? Number(getComputedStyle(axis).opacity) : 0,
          letters: letters.length
            ? [
                Math.min(...letters.map((r) => r.top)),
                Math.max(...letters.map((r) => r.bottom)),
              ]
            : null,
          board: document.querySelector(".board").getBoundingClientRect()
            .bottom,
          panel: panel.getBoundingClientRect().top,
          radius:
            parseFloat(style.borderTopLeftRadius) / parseFloat(style.fontSize),
        };
      };
      // (as the frame drawn last has it, and that frame's time)
      const drawn = await new Promise((resolve) =>
        requestAnimationFrame(resolve)
      );
      const list = [{ ...shot(), t: drawn }];
      await window.app.$store.dispatch("ui/SET_UI", ["axisLabelsSmall", small]);
      for (let same = 0, i = 0; same < 20 && i < 600; i++) {
        const time = await new Promise((resolve) =>
          requestAnimationFrame(resolve)
        );
        const next = shot();
        // (the time its frame was drawn for)
        next.t = time;
        same = next.panel === list[list.length - 1].panel ? same + 1 : 0;
        list.push(next);
      }
      return list;
    }, small);
  try {
    await expect(page.locator(".board-container.vertical")).toHaveCount(1);
    for (const small of [false, true]) {
      const list = await frames(small);
      const gaps = list.map((f) => f.panel - f.board);
      const open = Math.max(gaps[0], gaps[gaps.length - 1]);
      const opacities = list.map((f) => f.opacity);
      const all = `${small ? "off" : "on"}: ${opacities.map((o) =>
        o.toFixed(2)
      )} / ${gaps.map((g) => g.toFixed(1))}`;
      // (it eased over several frames)
      expect(new Set(gaps).size, all).toBeGreaterThan(5);
      expect(opacities[0], all).toBe(small ? 1 : 0);
      expect(opacities[opacities.length - 1], all).toBe(small ? 0 : 1);
      list.slice(1).forEach((f, i) => {
        const label = `${all}, frame ${i + 1}: ${JSON.stringify(f)}`;
        // Shown wherever the gap is on its way, more (or less) each frame,
        // never by more than its ease allows in the time the frame took
        // (easeAllows: 300 ms over the speed of 0.5 set above; review,
        // 2026-12-10: a frame of 82 to 189 ms is no step)
        if (gaps[i + 1] > 0.5 && gaps[i + 1] < open - 0.5) {
          expect(f.opacity, label).toBeGreaterThan(0);
          expect(f.opacity, label).toBeLessThan(1);
        }
        expect(
          (f.opacity - opacities[i]) * (small ? -1 : 1),
          label
        ).toBeGreaterThanOrEqual(-1e-6);
        expect(Math.abs(f.opacity - opacities[i]), label).toBeLessThan(
          easeAllows(f.t - list[i].t, 300 / 0.5) + 0.03
        );
        if (!f.letters || f.opacity === 0) return;
        expect(f.letters[0], label).toBeGreaterThanOrEqual(f.board - 0.5);
        expect(f.letters[1], label).toBeLessThanOrEqual(f.panel + 0.5);
      });
    }
    // Animations off: the corners round, and square again, at once
    await setUI(page, "animateBoard", false);
    for (const small of [false, true]) {
      const list = await frames(small);
      expect(list[0].radius > 0, `small ${small}`).toBe(small);
      list
        .slice(1)
        .forEach((f, i) =>
          expect(f.radius, `small ${small}, frame ${i + 1}`).toBeCloseTo(
            small ? 0 : 0.35,
            4
          )
        );
    }
  } finally {
    await setUI(page, "animateBoard", true);
    await setUI(page, "animationSpeed", 1);
    await setUI(page, "axisLabelsSmall", true);
  }
});

// A tap while the gap under the board eases is matched against the panel
// and the reserve where they are drawn: halfway open, from straight above
// with no perspective, a point just inside each pile's top on the board's
// side picks that pile, and one just inside the panel's near edge picks the
// panel or a pile on it, never the frame
test("a tap while the gap eases picks the reserve where it is drawn", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", true);
  await setUI(page, "perspective", 0);
  await enter3D(page);
  await setView(page, "tilt", [0, 0]);
  await atRest(page);
  try {
    const picks = await page.evaluate(async () => {
      const { camera, dimensions } = await window.app.$scene3d();
      const { BoardScene } = window.__vm;
      const scene = BoardScene.scene;
      const now = performance.now.bind(performance);
      let t = now();
      performance.now = () => t;
      try {
        const target = BoardScene.layout.gap;
        await window.app.$store.dispatch("ui/SET_UI", [
          "axisLabelsSmall",
          false,
        ]);
        for (let i = 0; i < 200 && BoardScene.layout.gap === target; i++) {
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        // Halfway through the ease
        const open = BoardScene.layout.gap;
        for (let i = 0; i < 600; i++) {
          scene.drawNow();
          if (scene.snapshot().gap >= open / 2) break;
          t += 1000 / 60;
        }
        const shot = scene.snapshot();
        const shift = shot.panel.z0 - BoardScene.layout.panel.z0;
        const rect = BoardScene.$el.getBoundingClientRect();
        const pick = (x, y, z) => {
          const p = camera.project(BoardScene.camera, [x, y, z]);
          return BoardScene.pickAt(rect.left + p[0], rect.top + p[1]);
        };
        const half = dimensions.FLAT_SIZE / 2;
        const panel = shot.panel;
        return {
          shift,
          piles: BoardScene.targets.reserve.map((pile) => ({
            id: pile.id,
            picked: pick(pile.x, pile.top, pile.z + shift - 0.9 * half),
          })),
          panel: pick((panel.x0 + panel.x1) / 2, 0, panel.z0 + 0.01),
        };
      } finally {
        performance.now = now;
      }
    });
    expect(Math.abs(picks.shift)).toBeGreaterThan(0.05);
    picks.piles.forEach(({ id, picked }) =>
      expect(picked, `pile ${id}`).toEqual({ piece: id })
    );
    expect(picks.panel, "the panel's near edge").not.toBeNull();
    expect(picks.panel.square, "the panel's near edge").toBeUndefined();
    await atRest(page);
  } finally {
    await setUI(page, "perspective", 5);
    await setUI(page, "axisLabelsSmall", true);
  }
});

// At a fast Animation Speed, the gap opens and shuts in one motion, in 2D
// and 3D: its target is the gap for the size the board will have, from
// the first frame (never one for the old size, then another once the
// board's observer has measured it), and it goes there one way, without
// stopping on the way. On a phone's portrait screen, where the board's
// width is the space's, and in the vertical layout on a landscape one,
// where the space's height sets it.
test("the gap under the board eases in one motion, to the board's new size", async ({
  page,
}) => {
  test.setTimeout(300000);
  const VIEWPORTS = [
    [390, 844],
    [844, 390],
  ];
  // The viewport, the vertical layout on, and the 2D board settled there
  const toViewport = async ([width, height]) => {
    await page.setViewportSize({ width, height });
    await setUI(page, "verticalLayoutAuto", width < height);
    await setUI(page, "verticalLayout", true);
    await find(page, "Board");
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const { Board } = window.__vm;
            const board = document.querySelector(".board");
            return (
              Boolean(board) &&
              window.app.$store.state.ui.isVertical &&
              !Board.resizing &&
              !Board.resizeTimer &&
              !Board.settleTimer &&
              !Board.gapEasing &&
              Math.abs(board.offsetWidth - Board.squareSize) <= 1
            );
          }),
        { timeout: 60000 }
      )
      .toBe(true);
  };
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", true);
  await setUI(page, "animationSpeed", 2);
  // Each real frame from the change on, until the gap drawn has stayed put
  // for 30 frames: the gap aimed for and the gap drawn, in px (2D: the
  // container's --reserve-gap and its row) or squares (3D: the layout's
  // and the scene's)
  const gapFrames = (small, scene) =>
    page.evaluate(
      async ([small, scene]) => {
        const container = document.querySelector(".board-container");
        const shot = () => {
          if (scene) {
            const { BoardScene } = window.__vm;
            return [BoardScene.layout.gap, BoardScene.scene.snapshot().gap];
          }
          const style = getComputedStyle(container);
          return [
            parseFloat(style.getPropertyValue("--reserve-gap")),
            parseFloat(style.getPropertyValue("--reserve-gap-row")),
          ];
        };
        const list = [shot()];
        await window.app.$store.dispatch("ui/SET_UI", [
          "axisLabelsSmall",
          small,
        ]);
        for (let same = 0, i = 0; same < 30 && i < 600; i++) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          const next = shot();
          same = next[1] === list[list.length - 1][1] ? same + 1 : 0;
          list.push(next);
        }
        return list;
      },
      [small, scene]
    );
  const faults = (list, label) => {
    const out = [];
    const targets = [...new Set(list.map(([target]) => target))];
    if (targets.length !== 2) out.push(`${label}: aims at ${targets}`);
    const drawn = list.map(([, gap]) => gap);
    const end = drawn[drawn.length - 1];
    const way = Math.sign(end - drawn[0]);
    if (Math.abs(end - targets[targets.length - 1]) > 1e-6) {
      out.push(`${label}: ends at ${end}`);
    }
    let stopped = false;
    for (let i = 1; i < drawn.length; i++) {
      const d = drawn[i] - drawn[i - 1];
      if (d * way < 0) out.push(`${label}: back by ${d} at ${i}`);
      if (d === 0 && drawn[i] !== drawn[0]) stopped = true;
      else if (d !== 0 && stopped) out.push(`${label}: starts again at ${i}`);
    }
    return out;
  };
  try {
    for (const viewport of VIEWPORTS) {
      await toViewport(viewport);
      for (const small of [false, true]) {
        const label = `${viewport.join("x")}, 2d ${small ? "shut" : "open"}`;
        expect(faults(await gapFrames(small, false), label)).toEqual([]);
        await toViewport(viewport);
      }
    }
    await enter3D(page);
    for (const viewport of VIEWPORTS) {
      await toViewport(viewport);
      await atRest(page);
      for (const small of [false, true]) {
        const label = `${viewport.join("x")}, 3d ${small ? "shut" : "open"}`;
        expect(faults(await gapFrames(small, true), label)).toEqual([]);
        await atRest(page);
      }
    }
  } finally {
    await setUI(page, "animationSpeed", 1);
    await setUI(page, "axisLabelsSmall", true);
  }
});

// The large coordinates turned on or off: the 2D board eases to its new
// size in either layout, beside the reserve or over it, never jumping
// there in a frame. Each real frame's board width, from the change until it
// has stayed put for 30 frames: it moves by more than 4 px in all, and by
// no more than 60% of that in any one frame.
test("the 2D board eases to its new size as the large coordinates are turned on or off, in either layout", async ({
  page,
}) => {
  test.setTimeout(300000);
  // (in the vertical layout, on a portrait screen the coordinates' column
  // takes the board's share of the width, and on a landscape one the
  // container's width changes, as in the horizontal layout)
  const LAYOUTS = [
    ["vertical, portrait", 390, 844, true],
    ["vertical, landscape", 844, 390, true],
    ["horizontal", 1280, 720, false],
  ];
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", true);
  const widthFrames = (small) =>
    page.evaluate(async (small) => {
      const board = document.querySelector(".board");
      const shot = () => board.getBoundingClientRect().width;
      const list = [shot()];
      await window.app.$store.dispatch("ui/SET_UI", ["axisLabelsSmall", small]);
      for (let same = 0, i = 0; same < 30 && i < 600; i++) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const next = shot();
        same = next === list[list.length - 1] ? same + 1 : 0;
        list.push(next);
      }
      return list;
    }, small);
  try {
    for (const [name, width, height, vertical] of LAYOUTS) {
      await page.setViewportSize({ width, height });
      await setUI(page, "verticalLayoutAuto", false);
      await setUI(page, "verticalLayout", vertical);
      await find(page, "Board");
      for (const small of [false, true]) {
        // (settled in the space as it is: a change of the window's size
        // still waiting to be taken would take the board there at once)
        await boardSettled(page, vertical);
        const list = await widthFrames(small);
        const label = `${name}, ${small ? "off" : "on"}`;
        const total = Math.abs(list[list.length - 1] - list[0]);
        const step = Math.max(
          ...list.slice(1).map((w, i) => Math.abs(w - list[i]))
        );
        expect(total, `${label}: ${list.join(", ")}`).toBeGreaterThan(4);
        expect(step, `${label}: ${list.join(", ")}`).toBeLessThanOrEqual(
          0.6 * total
        );
      }
    }
  } finally {
    await setUI(page, "axisLabelsSmall", true);
  }
});

// The page's animations (CSS transitions, and what Board times by the
// document's timeline) at `rate` times their speed, so that a frame is a
// small part of an ease however long this machine takes to draw one; a
// CDP session, to be set back to 1 by the caller
const slowAnimations = async (page, rate) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Animation.setPlaybackRate", { playbackRate: rate });
  return cdp;
};

// Each real frame's measures from the large coordinates turned on (`small`
// false) or off until nothing has changed for 30 frames: the coordinates'
// em (the container's font size), a piece's width, and the letters' box
// height (0 while they are not there)
const labelFrames = (page, small) =>
  page.evaluate(async (small) => {
    const container = document.querySelector(".board-container");
    const piece = container.querySelector(".piece");
    const shot = () => {
      const letters = container.querySelector(".x-axis");
      return {
        em: parseFloat(getComputedStyle(container).fontSize),
        piece: piece.getBoundingClientRect().width,
        letters: letters ? letters.getBoundingClientRect().height : 0,
      };
    };
    const list = [shot()];
    await window.app.$store.dispatch("ui/SET_UI", ["axisLabelsSmall", small]);
    for (let same = 0, i = 0; same < 30 && i < 600; i++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const next = shot();
      same =
        JSON.stringify(next) === JSON.stringify(list[list.length - 1])
          ? same + 1
          : 0;
      list.push(next);
    }
    return list;
  }, small);

// Whether a list of a measure's values, frame by frame, goes one way only
// (within 0.01 px) and by no more than `share` of its whole change in one
// frame, the whole change being more than `least`
const expectEased = (values, label, least, share = 0.3) => {
  const text = `${label}: ${values.join(", ")}`;
  const total = values[values.length - 1] - values[0];
  const way = Math.sign(total);
  const steps = values.slice(1).map((v, i) => v - values[i]);
  expect(Math.abs(total), text).toBeGreaterThan(least);
  expect(Math.min(...steps.map((s) => s * way)), text).toBeGreaterThan(-0.01);
  expect(Math.max(...steps.map(Math.abs)), text).toBeLessThanOrEqual(
    share * Math.abs(total)
  );
};

// Until the 2D board has settled in the layout given, in the space as it is
const boardSettled = (page, vertical) =>
  expect
    .poll(() =>
      page.evaluate((vertical) => {
        const { Board } = window.__vm;
        const board = document.querySelector(".board");
        const space = document.querySelector(".board-space");
        return (
          Boolean(board) &&
          window.app.$store.state.ui.isVertical === vertical &&
          Boolean(Board.space) &&
          Board.space.width === space.offsetWidth &&
          Board.space.height === space.offsetHeight &&
          !Board.spaceFrame &&
          !Board.resizing &&
          !Board.resizeTimer &&
          !Board.settleTimer &&
          !Board.gapEasing &&
          !Board.sizeHeld &&
          Math.abs(board.offsetWidth - Board.squareSize) <= 1
        );
      }, vertical)
    )
    .toBe(true);

// What is sized from the board's square size (the coordinates' em, and so
// the numbers and letters; the pieces' strokes and rings, the small
// coordinates) eases with the board as the large coordinates are turned on
// or off, never going to its end at once while the board's width eases.
// (Animations at a tenth of their speed: the ease is the same, in more
// frames.)
test("the coordinates and the pieces ease with the 2D board as the large coordinates are turned on or off", async ({
  page,
}) => {
  test.setTimeout(300000);
  const LAYOUTS = [
    ["vertical, portrait", 390, 844, true],
    ["vertical, landscape", 844, 390, true],
    ["horizontal", 1280, 720, false],
  ];
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", true);
  const cdp = await slowAnimations(page, 0.1);
  try {
    for (const [name, width, height, vertical] of LAYOUTS) {
      await page.setViewportSize({ width, height });
      await setUI(page, "verticalLayoutAuto", false);
      await setUI(page, "verticalLayout", vertical);
      await find(page, "Board");
      for (const small of [false, true]) {
        await boardSettled(page, vertical);
        const list = await labelFrames(page, small);
        const label = `${name}, ${small ? "off" : "on"}`;
        expectEased(
          list.map((f) => f.em),
          `${label}, em`,
          0.3
        );
        expectEased(
          list.map((f) => f.piece),
          `${label}, piece`,
          1
        );
      }
    }
  } finally {
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await cdp.detach();
    await setUI(page, "axisLabelsSmall", true);
  }
});

// The file letters, where they do not lie between the board and the
// reserve (the horizontal layout, or the vertical one without the reserve),
// ease in or out as the rank numbers do, and the board's height with them,
// never coming or going at once. (Animations at a tenth of their speed, as
// above.)
test("the 2D letters under the board ease in and out as the large coordinates are turned on or off", async ({
  page,
}) => {
  test.setTimeout(300000);
  const LAYOUTS = [
    ["vertical, no reserve", 390, 844, true, false],
    ["horizontal", 1280, 720, false, true],
    ["horizontal, no reserve", 1280, 720, false, false],
  ];
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", true);
  const cdp = await slowAnimations(page, 0.1);
  try {
    for (const [name, width, height, vertical, reserve] of LAYOUTS) {
      await page.setViewportSize({ width, height });
      await setUI(page, "verticalLayoutAuto", false);
      await setUI(page, "verticalLayout", vertical);
      await setUI(page, "unplayedPieces", reserve);
      await find(page, "Board");
      for (const small of [false, true]) {
        await boardSettled(page, vertical);
        const list = await labelFrames(page, small);
        const label = `${name}, ${small ? "off" : "on"}`;
        // (their row is as tall as they are)
        expectEased(
          list.map((f) => f.letters),
          `${label}, letters`,
          4
        );
      }
    }
  } finally {
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await cdp.detach();
    await setUI(page, "axisLabelsSmall", true);
    await setUI(page, "unplayedPieces", true);
  }
});

// While the board goes without a transition (resizing, rotating, switching
// to or from the scene, scrubbing) or its moves are finished at once, a
// toggle of the large coordinates takes the board, its square size and the
// rank numbers to their ends at once too, not easing beside what jumps
test("the large coordinates come and go at once while the 2D board goes at once", async ({
  page,
}) => {
  test.setTimeout(300000);
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", true);
  await find(page, "Board");
  const STATES = [
    "resizing",
    "rotating",
    "sceneSwitching",
    "scrubbing",
    "finishing",
  ];
  try {
    for (const state of STATES) {
      for (const small of [false, true]) {
        await boardSettled(page, true);
        const after = await page.evaluate(
          async ([state, small]) => {
            const { Board } = window.__vm;
            const frame = () =>
              new Promise((resolve) => requestAnimationFrame(resolve));
            // (scrubbing: the store's, as the scrub bar sets it)
            const set = (on) =>
              state === "scrubbing"
                ? window.app.$store.commit(
                    "ui/SET_SCRUBBING",
                    on ? "start" : "end"
                  )
                : (Board[state] = on);
            if (state !== "finishing") {
              await set(true);
            }
            try {
              await window.app.$store.dispatch("ui/SET_UI", [
                "axisLabelsSmall",
                small,
              ]);
              if (state === "finishing") {
                await frame();
                Board.animatedAt = performance.now();
                Board.finishAnimations(true);
              }
              await frame();
              await frame();
              const container = document.querySelector(".board-container");
              const numbers = container.querySelector(".y-axis");
              return {
                easing: Boolean(Board.labelEase),
                numbers: numbers ? numbers.getBoundingClientRect().width : 0,
                full: 1.5 * parseFloat(getComputedStyle(container).fontSize),
              };
            } finally {
              if (state !== "finishing") {
                await set(false);
              }
            }
          },
          [state, small]
        );
        const label = `${state}, ${small ? "off" : "on"}`;
        expect(after.easing, label).toBe(false);
        expect(after.numbers, label).toBeCloseTo(small ? 0 : after.full, 0);
      }
    }
  } finally {
    await setUI(page, "axisLabelsSmall", true);
  }
});

// As the 2D board eases to its new size with a toggle of the large
// coordinates, everything on it is where the board's width in that frame
// puts it: the squares and the pieces on the board in their columns and
// rows, the reserve's pieces where they lie in the panel, and the stones'
// outlines as wide, each in squares of that width (to within 0.5 px, the
// outlines 0.1 px). Every frame of a toggle on and off at a quarter of the
// speed, on a phone (Compact and Full) and a desktop window (horizontal),
// on a full 8x8 board and a game with a reserve.
const FULL_8X8 = `[Size "8"]\n[TPS "${[...Array(8)]
  .map((_, i) =>
    (i % 2 ? [2, 1, 2, 1, 2, 1, 2, 1] : [1, 2, 1, 2, 1, 2, 1, 2]).join(",")
  )
  .join("/")} 1 33"]\n\n`;
test("everything on the 2D board keeps to the board's width as it eases with the large coordinates", async ({
  page,
}) => {
  test.setTimeout(300000);
  const LAYOUTS = [
    ["phone, Compact", 390, 844, true, "compact", MIDGAME],
    ["phone, Full", 390, 844, true, "full", MIDGAME],
    ["phone, Compact, 8x8", 390, 844, true, "compact", FULL_8X8],
    ["desktop, horizontal", 1280, 720, false, "compact", MIDGAME],
    ["desktop, horizontal, 8x8", 1280, 720, false, "compact", FULL_8X8],
  ];
  try {
    for (const [name, width, height, vertical, style, ptn] of LAYOUTS) {
      await page.setViewportSize({ width, height });
      await loadPTN(page, ptn);
      await setUI(page, "axisLabels", true);
      await setUI(page, "axisLabelsSmall", true);
      await setUI(page, "verticalLayoutAuto", false);
      await setUI(page, "verticalLayout", vertical);
      await setUI(page, "verticalLayoutStyle", style);
      await find(page, "Board");
      for (const small of [false, true]) {
        await boardSettled(page, vertical);
        const cdp = await slowAnimations(page, 0.25);
        let frames;
        try {
          frames = await page.evaluate(async (small) => {
            const { Board } = window.__vm;
            const container = document.querySelector(".board-container");
            const board = container.querySelector(".board");
            const size = window.app.$store.state.game.config.size;
            const rect = (el) => el.getBoundingClientRect();
            // An outline's width as drawn: its inset shadow's spread, by
            // how much larger than laid out the stone is drawn
            const stroke = (stone) => {
              const spread = /([\d.]+)px inset/.exec(
                getComputedStyle(stone).boxShadow
              );
              return spread
                ? (parseFloat(spread[1]) * rect(stone).width) /
                    stone.offsetWidth
                : null;
            };
            const shot = () => {
              const b = rect(board);
              const panel = container.querySelector(".unplayed-bg");
              const p = panel ? rect(panel) : null;
              const stones = [
                ...board.querySelectorAll(".piece > .stone:not(.ring)"),
              ];
              return {
                unit: b.width / size,
                squares: [...board.querySelectorAll(".square")].map((el) => {
                  const r = rect(el);
                  return [r.left - b.left, r.top - b.top];
                }),
                stones: stones.map((el) => {
                  const r = rect(el);
                  // (on the board from its corner; in the reserve, under
                  // the board, from the panel's)
                  const under =
                    el.classList.contains("unplayed") && p && p.top > b.top;
                  return [
                    r.left - b.left,
                    r.top - (under ? p.top : b.top),
                    r.width,
                  ];
                }),
                strokes: stones.slice(0, 16).map(stroke),
              };
            };
            const list = [];
            const start = performance.now();
            await window.app.$store.dispatch("ui/SET_UI", [
              "axisLabelsSmall",
              small,
            ]);
            for (let i = 0; i < 600; i++) {
              await new Promise((resolve) => requestAnimationFrame(resolve));
              list.push({
                easing: Boolean(Board.labelEase),
                t: performance.now() - start,
                ...shot(),
              });
              if (!Board.labelEase && i > 2) break;
            }
            return list;
          }, small);
        } finally {
          await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
          await cdp.detach();
        }
        const label = `${name}, ${small ? "off" : "on"}`;
        const rest = frames[frames.length - 1];
        const easing = frames.filter((f) => f.easing);
        // (the ease was there to be looked at: it went on for at least half
        // its time, 0.3 s slowed to a quarter, however long its frames)
        expect(easing.length, label).toBeGreaterThan(0);
        expect(easing[easing.length - 1].t, label).toBeGreaterThan(
          0.5 * (300 / 0.25)
        );
        const faults = [];
        easing.forEach((f, i) => {
          const k = f.unit / rest.unit;
          const off = (kind, values, ends, bar) =>
            values.forEach((v, j) =>
              [].concat(v).forEach((x, n) => {
                const end = [].concat(ends[j])[n];
                if (x === null || end === null) return;
                const by = Math.abs(x - end * k);
                if (by > bar) {
                  faults.push(`frame ${i}, ${kind} ${j}: ${by.toFixed(2)}`);
                }
              })
            );
          off("square", f.squares, rest.squares, 0.5);
          off("stone", f.stones, rest.stones, 0.5);
          off("stroke", f.strokes, rest.strokes, 0.1);
        });
        expect(faults.slice(0, 5), label).toEqual([]);
      }
    }
  } finally {
    await setUI(page, "axisLabelsSmall", true);
    await setUI(page, "verticalLayoutStyle", "compact");
  }
});

// A change of the Vertical Layout Style on a desktop, where the board's
// height sets its size, eases the board's size as a toggle of the large
// coordinates does: the board drawn at the size it goes to from the start
// (every piece's em, Piece.vue's font-size, the same in every frame, so
// that no piece's style is worked out anew in a frame, and no outline's
// shadow eased after it), and scaled to the board's width in each frame,
// what is on the board keeping to it. Frames are judged by the time from
// the change (the ease was there to be looked at for at least half its
// time, slowed to a quarter), never by how many there were.
test("a change of the Vertical Layout Style draws the 2D board at its new size, scaled", async ({
  page,
}) => {
  test.setTimeout(300000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await loadPTN(page, FULL_8X8);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", false);
  await setUI(page, "verticalLayoutAuto", false);
  await setUI(page, "verticalLayout", true);
  await setUI(page, "verticalLayoutStyle", "compact");
  await find(page, "Board");
  try {
    for (const style of ["full", "compact"]) {
      await boardSettled(page, true);
      const cdp = await slowAnimations(page, 0.25);
      let frames;
      try {
        frames = await page.evaluate(async (style) => {
          const { Board } = window.__vm;
          const container = document.querySelector(".board-container");
          const board = container.querySelector(".board");
          const size = window.app.$store.state.game.config.size;
          const rect = (el) => el.getBoundingClientRect();
          const stroke = (stone) => {
            const spread = /([\d.]+)px inset/.exec(
              getComputedStyle(stone).boxShadow
            );
            return spread
              ? (parseFloat(spread[1]) * rect(stone).width) / stone.offsetWidth
              : null;
          };
          const shot = () => {
            const b = rect(board);
            const stones = [
              ...board.querySelectorAll(
                ".piece > .stone:not(.ring):not(.unplayed)"
              ),
            ];
            return {
              unit: b.width / size,
              em: parseFloat(
                getComputedStyle(board.querySelector(".piece")).fontSize
              ),
              squares: [...board.querySelectorAll(".square")].map((el) => {
                const r = rect(el);
                return [r.left - b.left, r.top - b.top];
              }),
              stones: stones.map((el) => {
                const r = rect(el);
                return [r.left - b.left, r.top - b.top, r.width];
              }),
              strokes: stones.slice(0, 16).map(stroke),
              shadows: board
                .getAnimations({ subtree: true })
                .filter((a) => a.transitionProperty === "box-shadow").length,
            };
          };
          const list = [];
          const start = performance.now();
          await window.app.$store.dispatch("ui/SET_UI", [
            "verticalLayoutStyle",
            style,
          ]);
          for (let i = 0; i < 600; i++) {
            await new Promise((resolve) => requestAnimationFrame(resolve));
            list.push({
              easing: Boolean(Board.styleSize),
              t: performance.now() - start,
              ...shot(),
            });
            if (!Board.styleSize && Board.styleFrame === null && i > 2) break;
          }
          return list;
        }, style);
      } finally {
        await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
        await cdp.detach();
      }
      const rest = frames[frames.length - 1];
      const easing = frames.filter((f) => f.easing);
      expect(easing.length, style).toBeGreaterThan(0);
      expect(easing[easing.length - 1].t, style).toBeGreaterThan(
        0.5 * (300 / 0.25)
      );
      // (the board's size changes by more than a few px)
      expect(Math.abs(easing[0].unit - rest.unit) * 8, style).toBeGreaterThan(
        5
      );
      const faults = [];
      easing.forEach((f, i) => {
        if (Math.abs(f.em - rest.em) > 0.01) {
          faults.push(`frame ${i}, em ${f.em} (at rest ${rest.em})`);
        }
        if (f.shadows) {
          faults.push(`frame ${i}, ${f.shadows} outlines eased after`);
        }
        const k = f.unit / rest.unit;
        const off = (kind, values, ends, bar) =>
          values.forEach((v, j) =>
            [].concat(v).forEach((x, n) => {
              const end = [].concat(ends[j])[n];
              if (x === null || end === null) return;
              const by = Math.abs(x - end * k);
              if (by > bar) {
                faults.push(`frame ${i}, ${kind} ${j}: ${by.toFixed(2)}`);
              }
            })
          );
        off("square", f.squares, rest.squares, 0.5);
        off("stone", f.stones, rest.stones, 0.5);
        off("stroke", f.strokes, rest.strokes, 0.1);
      });
      expect(faults.slice(0, 5), style).toEqual([]);
    }
  } finally {
    await setUI(page, "verticalLayoutStyle", "compact");
    await setUI(page, "axisLabelsSmall", true);
  }
});

// A toggle of the large coordinates in 2D is let go early only once the
// ease's time is over by the document's clock, which its transitions run
// by: frames that stop coming for longer than the ease would take at real
// speed (here 800 ms, the page's own frame callbacks held back while its
// timers run, with animations at a tenth of their speed: some 80 ms of the
// ease) do not end it. The coordinates' em goes on from where it was, never
// to its end at once while the board's width eases.
test("frames held back in a 2D toggle of the large coordinates do not end its ease", async ({
  page,
}) => {
  test.setTimeout(300000);
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", true);
  await setUI(page, "verticalLayoutAuto", false);
  await setUI(page, "verticalLayout", true);
  await find(page, "Board");
  const cdp = await slowAnimations(page, 0.1);
  try {
    for (const small of [false, true]) {
      await boardSettled(page, true);
      const { easing, ems, held } = await page.evaluate(async (small) => {
        const { Board } = window.__vm;
        const container = document.querySelector(".board-container");
        const em = () => parseFloat(getComputedStyle(container).fontSize);
        const raf = window.requestAnimationFrame;
        const frame = () => new Promise((resolve) => raf(resolve));
        const ems = [em()];
        await window.app.$store.dispatch("ui/SET_UI", [
          "axisLabelsSmall",
          small,
        ]);
        await frame();
        await frame();
        ems.push(em());
        // (the page's frame callbacks, Board's among them, held back)
        const waiting = [];
        window.requestAnimationFrame = (callback) => {
          waiting.push(callback);
          return 0;
        };
        try {
          await new Promise((resolve) => setTimeout(resolve, 800));
        } finally {
          window.requestAnimationFrame = raf;
          waiting.forEach((callback) => raf(callback));
        }
        await frame();
        const held = ems.length;
        const easing = Boolean(Board.labelEase);
        for (let same = 0, i = 0; same < 30 && i < 900; i++) {
          ems.push(em());
          await frame();
          same = ems[ems.length - 1] === ems[ems.length - 2] ? same + 1 : 0;
        }
        return { easing, ems, held };
      }, small);
      const label = `${small ? "off" : "on"}: ${ems.join(", ")}`;
      const total = ems[ems.length - 1] - ems[0];
      expect(easing, label).toBe(true);
      expect(Math.abs(total), label).toBeGreaterThan(0.3);
      // (the frame after: still well short of the end)
      expect((ems[ems.length - 1] - ems[held]) / total, label).toBeGreaterThan(
        0.3
      );
      // (and the rest eased on, one way)
      expectEased(ems.slice(held), `${label}, em`, 0.1);
    }
  } finally {
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await cdp.detach();
    await setUI(page, "axisLabelsSmall", true);
  }
});

// A move played while the 2D board eases with a toggle of the large
// coordinates runs its transitions as any move does (the piece's, and the
// last move's and the players' highlights on the squares): only what is
// sized in the square size's em (the stones' shadows) is held to the
// board's ease, frame by frame. Either layout, on and off, a move taken
// back; animations at a tenth of their speed, so the move lies well
// inside the ease.
test("a move played as the 2D board eases with the large coordinates still runs its transitions", async ({
  page,
}) => {
  test.setTimeout(300000);
  const LAYOUTS = [
    ["vertical", 390, 844, true],
    ["horizontal", 1280, 720, false],
  ];
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", true);
  const cdp = await slowAnimations(page, 0.1);
  try {
    for (const [name, width, height, vertical] of LAYOUTS) {
      await page.setViewportSize({ width, height });
      await setUI(page, "verticalLayoutAuto", false);
      await setUI(page, "verticalLayout", vertical);
      await find(page, "Board");
      for (const [small, act] of [
        [false, "PREV"],
        [true, "PREV"],
      ]) {
        await boardSettled(page, vertical);
        const { easing, running } = await page.evaluate(
          async ([small, act]) => {
            const { Board } = window.__vm;
            const frame = () =>
              new Promise((resolve) => requestAnimationFrame(resolve));
            await window.app.$store.dispatch("ui/SET_UI", [
              "axisLabelsSmall",
              small,
            ]);
            await frame();
            await frame();
            await window.app.$store.dispatch("game/" + act, {
              half: false,
              times: 1,
            });
            await frame();
            await frame();
            return {
              easing: Boolean(Board.labelEase),
              running: document
                .getAnimations()
                .filter(
                  (a) =>
                    a.transitionProperty &&
                    a.effect.target.closest(".board") &&
                    a.playState === "running"
                )
                .map(
                  (a) =>
                    `${a.effect.target.classList[0]} ${a.transitionProperty}`
                ),
            };
          },
          [small, act]
        );
        const label = `${name}, ${small ? "off" : "on"}, ${act}: ${[
          ...new Set(running),
        ].join("; ")}`;
        expect(easing, label).toBe(true);
        expect(running, label).toContain("piece transform");
        expect(running, label).toContain("hl opacity");
        expect(running, label).toContain("hl background-color");
        expect(
          running.filter((r) => /box-shadow/.test(r)),
          label
        ).toEqual([]);
        // (back where it was for the next)
        await page.evaluate(async (act) => {
          await window.app.$store.dispatch(
            "game/" + (act === "PREV" ? "NEXT" : "PREV"),
            { half: false, times: 1 }
          );
        }, act);
      }
    }
  } finally {
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await cdp.detach();
    await setUI(page, "axisLabelsSmall", true);
  }
});

// While the rank numbers' column (or the letters' row) eases open or shut,
// what is clipped of it is only what lies past its edge by the board: the
// numbers' and letters' text shadow, past their other edges, is never cut
// off, so no edge of it appears as the ease ends. Every frame of a toggle
// on and off, in either layout; animations at a tenth of their speed, as
// above.
test("the 2D coordinates' shadow is never clipped as they ease in or out", async ({
  page,
}) => {
  test.setTimeout(300000);
  const LAYOUTS = [
    ["vertical, no reserve", 390, 844, true, false],
    ["horizontal", 1280, 720, false, true],
  ];
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", true);
  const cdp = await slowAnimations(page, 0.1);
  // Each frame's coordinates' lines, from the toggle on (`small` false) or
  // off until none eases for 30 frames: those clipped on a side away from
  // the board by less than their shadow reaches (0.15 em: 0.05 down, 0.1
  // blurred), and how many frames had one easing
  const clipFrames = (small) =>
    page.evaluate(async (small) => {
      const SHADOW = 0.15;
      // A side clipped by less than the shadow reaches past it
      const clipped = (axis) => {
        const style = getComputedStyle(axis);
        const em = parseFloat(style.fontSize);
        const away = axis.classList.contains("y-axis")
          ? ["top", "bottom", "left"]
          : ["bottom", "left", "right"];
        const cut = [];
        if (style.overflowX !== "visible" || style.overflowY !== "visible") {
          cut.push(`overflow ${style.overflowX} ${style.overflowY}`);
        }
        const inset = /^inset\((.*)\)$/.exec(style.clipPath);
        if (inset) {
          const values = inset[1]
            .split(" round ")[0]
            .trim()
            .split(/\s+/)
            .map((value) =>
              value.endsWith("em")
                ? parseFloat(value) * em
                : parseFloat(value) || 0
            );
          const [top, right = top, bottom = top, left = right] = values;
          const sides = { top, right, bottom, left };
          away.forEach((side) => {
            if (sides[side] > -SHADOW * em) {
              cut.push(`${side} ${sides[side]}`);
            }
          });
        } else if (style.clipPath !== "none") {
          cut.push(style.clipPath);
        }
        return cut;
      };
      const faults = [];
      let easing = 0;
      await window.app.$store.dispatch("ui/SET_UI", ["axisLabelsSmall", small]);
      for (let still = 0, i = 0; still < 30 && i < 900; i++) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const axes = [
          ...document.querySelectorAll(
            ".board-container > .x-axis, .board-container > .y-axis"
          ),
        ];
        const moving = axes.filter((axis) =>
          axis.style.getPropertyValue("--axis-open")
        );
        still = moving.length ? 0 : still + 1;
        easing += moving.length ? 1 : 0;
        axes.forEach((axis) =>
          clipped(axis).forEach((cut) =>
            faults.push(`frame ${i}, ${axis.classList[0]}: ${cut}`)
          )
        );
      }
      return { faults, easing };
    }, small);
  try {
    for (const [name, width, height, vertical, reserve] of LAYOUTS) {
      await page.setViewportSize({ width, height });
      await setUI(page, "verticalLayoutAuto", false);
      await setUI(page, "verticalLayout", vertical);
      await setUI(page, "unplayedPieces", reserve);
      await find(page, "Board");
      for (const small of [false, true]) {
        await boardSettled(page, vertical);
        const { faults, easing } = await clipFrames(small);
        const label = `${name}, ${small ? "off" : "on"}`;
        expect(easing, label).toBeGreaterThan(5);
        expect(faults.slice(0, 5), label).toEqual([]);
      }
    }
  } finally {
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await cdp.detach();
    await setUI(page, "axisLabelsSmall", true);
    await setUI(page, "unplayedPieces", true);
  }
});

// A new space while the 2D board eases to the size the large coordinates
// give it (the window resized mid-toggle) is taken as it comes: from the
// frame after the board has the new space on, its square size is its
// width's, never the ease's for the space it had. Animations at a tenth of
// their speed, as above, so the space changes well inside the ease.
test("a space that changes as the 2D board eases is taken at once", async ({
  page,
}) => {
  test.setTimeout(300000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await loadPTN(page, MIDGAME);
  await setUI(page, "verticalLayoutAuto", false);
  await setUI(page, "verticalLayout", false);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", true);
  await find(page, "Board");
  const cdp = await slowAnimations(page, 0.1);
  try {
    for (const small of [false, true]) {
      await page.setViewportSize({ width: 1280, height: 720 });
      await boardSettled(page, false);
      const before = await page.evaluate(() => window.__vm.Board.space.width);
      await page.evaluate(async (small) => {
        await window.app.$store.dispatch("ui/SET_UI", [
          "axisLabelsSmall",
          small,
        ]);
        // (well inside the ease)
        for (let i = 0; i < 2; i++) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
        }
      }, small);
      expect(
        await page.evaluate(() => Boolean(window.__vm.Board.labelEase))
      ).toBe(true);
      await page.setViewportSize({ width: 1000, height: 720 });
      const { frames, easing } = await page.evaluate(async (before) => {
        const { Board } = window.__vm;
        const board = document.querySelector(".board");
        const list = [];
        // (whether the board still eased on the frame before the new space)
        let easing = false;
        for (let since = -1, i = 0; since < 40 && i < 600; i++) {
          if (since < 0) easing = Boolean(Board.labelEase);
          await new Promise((resolve) => requestAnimationFrame(resolve));
          if (since < 0 && Board.space.width !== before) since = 0;
          if (since >= 0) {
            since++;
            list.push([board.offsetWidth, Board.squareSize]);
          }
        }
        return { frames: list, easing };
      }, before);
      const label = small ? "off" : "on";
      expect(easing, label).toBe(true);
      expect(frames.length, label).toBeGreaterThan(30);
      // (the first frame drawn with the new space, then every one after)
      const off = frames
        .slice(1)
        .filter(([width, square]) => Math.abs(width - square) > 1);
      expect(off, `${label}: ${JSON.stringify(frames)}`).toEqual([]);
    }
  } finally {
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await cdp.detach();
    await page.setViewportSize({ width: 1280, height: 720 });
    await setUI(page, "axisLabelsSmall", true);
    await setUI(page, "verticalLayoutAuto", true);
    await setUI(page, "verticalLayout", true);
  }
});

// A 2D piece going between the reserve and the board eases its share of
// the gap under the board with its move (Piece.vue's .crossing), and only
// while that runs: with no transition to run (the board's animations off,
// as while scrubbing or finishing), it is not crossing by the second frame
// after its move, so a change of the gap then is taken at once by it too
test("a 2D piece is crossing between the reserve and the board only while its move runs", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", false);
  await find(page, "Board");
  const settled = () =>
    expect
      .poll(() =>
        page.evaluate(
          () =>
            window.app.$store.state.ui.isVertical &&
            !window.__vm.Board.gapEasing &&
            !document.querySelector(".piece.crossing") &&
            !document
              .querySelector(".board-container")
              .getAnimations({ subtree: true }).length
        )
      )
      .toBe(true);
  // A ply back (e4 to the reserve), once that has settled a ply on again
  // (e4 from the reserve), and the pieces crossing two frames after that
  const crossingAfter = async () => {
    await page.evaluate(() =>
      window.app.$store.dispatch("game/PREV", { half: false, times: 1 })
    );
    await settled();
    return page.evaluate(async () => {
      await window.app.$store.dispatch("game/NEXT", {
        half: false,
        times: 1,
      });
      for (let i = 0; i < 2; i++) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      return document.querySelectorAll(".piece.crossing").length;
    });
  };
  try {
    await settled();
    expect(await crossingAfter(), "with the move eased").toBeGreaterThan(0);
    await settled();
    await setUI(page, "animateBoard", false);
    expect(await crossingAfter(), "with no transition run").toBe(0);
  } finally {
    await setUI(page, "animateBoard", true);
    await setUI(page, "axisLabelsSmall", true);
  }
});

// A change of the gap under the board that is not the large coordinates
// turned on or off (the board's size changing as the turn indicator comes
// or goes, its coordinates' em with it) is taken at once, as 2D's row takes
// it: in 2D, the reserve's pieces go with their row, never easing after it;
// in 3D, the gap drawn is the layout's in every frame, as 2D's is
test("a change of the gap other than a toggle of the large coordinates is taken at once", async ({
  page,
}) => {
  test.setTimeout(300000);
  // The vertical layout on a landscape screen: the board's height sets its
  // size, and the turn indicator's row changes it
  const toViewport = async (width, height) => {
    await page.setViewportSize({ width, height });
    await setUI(page, "verticalLayoutAuto", false);
    await setUI(page, "verticalLayout", true);
    await find(page, "Board");
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const { Board } = window.__vm;
            const board = document.querySelector(".board");
            return (
              Boolean(board) &&
              window.app.$store.state.ui.isVertical &&
              !Board.resizing &&
              !Board.resizeTimer &&
              !Board.settleTimer &&
              !Board.gapEasing &&
              Math.abs(board.offsetWidth - Board.squareSize) <= 1
            );
          }),
        { timeout: 60000 }
      )
      .toBe(true);
  };
  // The turn indicator turned on or off, and each real frame from then
  // until what is drawn has stayed put for 30 frames: in 2D, the gap's
  // row and how far each reserve piece is below the board (its own share
  // of the gap: its box's top less its box's container's bottom, as it lies
  // one box down and then the gap); in 3D, the layout's gap and the gap
  // drawn
  const turnFrames = (shown, scene) =>
    page.evaluate(
      async ([shown, scene]) => {
        const container = document.querySelector(".board-container");
        const shot = () => {
          if (scene) {
            const { BoardScene } = window.__vm;
            return [BoardScene.layout.gap, BoardScene.scene.snapshot().gap];
          }
          const row = parseFloat(
            getComputedStyle(container).getPropertyValue("--reserve-gap-row")
          );
          const pieces = [...document.querySelectorAll(".stone.unplayed")]
            .map((stone) => stone.parentElement)
            .map(
              (piece) =>
                piece.getBoundingClientRect().top -
                piece.offsetParent.getBoundingClientRect().bottom
            );
          return [row, pieces];
        };
        const list = [shot()];
        await window.app.$store.dispatch("ui/SET_UI", ["turnIndicator", shown]);
        for (let same = 0, i = 0; same < 30 && i < 600; i++) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          const next = shot();
          same =
            JSON.stringify(next) === JSON.stringify(list[list.length - 1])
              ? same + 1
              : 0;
          list.push(next);
        }
        return list;
      },
      [shown, scene]
    );
  await page.setViewportSize({ width: 1280, height: 720 });
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", false);
  try {
    // 2D, where the coordinates' em is the board's share (not at its most)
    await toViewport(1280, 720);
    for (const shown of [false, true]) {
      const label = `2d, turn indicator ${shown ? "on" : "off"}`;
      const list = await turnFrames(shown, false);
      const [first, last] = [list[0][0], list[list.length - 1][0]];
      expect(
        Math.abs(last - first),
        `${label}: the gap changes`
      ).toBeGreaterThan(0.5);
      expect(list[0][1].length, label).toBeGreaterThan(0);
      list.forEach(([row, pieces], i) =>
        pieces.forEach((gap, j) =>
          expect(
            Math.abs(gap - row),
            `${label}: reserve piece ${j} ${
              gap - row
            }px off its row at frame ${i}`
          ).toBeLessThan(0.5)
        )
      );
      await toViewport(1280, 720);
    }
    // 3D, where the em is at its most (30px), so that the gap in squares
    // changes with the board's size; and where it is just under its most,
    // so that the coordinates' column changes by a fraction of a pixel,
    // which the board's observer does not report (the scene is measured
    // again once the new em is rendered: Board's squareSize watcher), and
    // the gap in squares by a fraction of a thousandth only (about 1.5e-4),
    // there for the scene to settle on the DOM as it is (atRest)
    await enter3D(page);
    for (const [width, height, changes] of [
      [2560, 1440, 1e-3],
      [1920, 1200, 0],
    ]) {
      await toViewport(width, height);
      await atRest(page);
      for (const shown of [false, true]) {
        const label = `3d at ${width}x${height}, turn indicator ${
          shown ? "on" : "off"
        }`;
        const list = await turnFrames(shown, true);
        const [first, last] = [list[0][0], list[list.length - 1][0]];
        expect(
          Math.abs(last - first),
          `${label}: the gap changes`
        ).toBeGreaterThan(changes);
        list.forEach(([target, drawn], i) =>
          expect(drawn, `${label}: the gap drawn at frame ${i}`).toBe(target)
        );
        await atRest(page);
      }
    }
  } finally {
    await setUI(page, "turnIndicator", true);
    await setUI(page, "axisLabelsSmall", true);
  }
});

// What is wrong with the letters' band in `frames` (toggleFrames's or
// driveFrames's) on a 6x6 board: wherever they show, they are cut to the
// gap as drawn (never over the board or the panel) and lie in its middle;
// and they never come or go by more than a quarter in one frame
const lettersFaults = (frames) => {
  const half = 6 / 2;
  const faults = [];
  const opacities = frames.map((f) => (f.letters ? f.letters.opacity : 0));
  frames.forEach((f, i) => {
    if (i && Math.abs(opacities[i] - opacities[i - 1]) > 0.25) {
      faults.push(`from ${opacities[i - 1]} to ${opacities[i]} at ${i}`);
    }
    if (!(opacities[i] > 0)) return;
    const { z0, z1 } = f.letters;
    if (z0 < half - 1e-9 || z1 > half + f.gap + 1e-9) {
      faults.push(`past the gap at ${i}: ${JSON.stringify(f)}`);
    }
    if (Math.abs((z0 + z1) / 2 - (half + f.gap / 2)) > 1e-9) {
      faults.push(`off the gap's middle at ${i}: ${JSON.stringify(f)}`);
    }
  });
  return faults;
};

// In 3D, as the large coordinates are turned on or off, the letters between
// the board and the panel come and go with the gap (Craig, 2026-12-09):
// shown from its first frame, their opacity following its ease (on: from
// none to all; off: from all to none, there until it has shut), in its
// middle and cut to it, so never over the board or the panel; with
// animations off, there at once
test("in 3D the letters come and go with the gap from its first frame, cut to it", async ({
  page,
}) => {
  test.setTimeout(300000);
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", true);
  await enter3D(page);
  await setView(page, "tilt", [0, 0]);
  await atRest(page);
  try {
    for (const speed of [0.5, 1]) {
      await setUI(page, "animationSpeed", speed);
      for (const small of [false, true]) {
        const label = `speed ${speed}, ${small ? "off" : "on"}`;
        const { frames } = await toggleFrames(page, small);
        const opacities = frames.map((f) =>
          f.letters ? f.letters.opacity : 0
        );
        const list = `${label}: ${opacities.map((o) => o.toFixed(2))}`;
        expect(lettersFaults(frames), list).toEqual([]);
        expect(opacities[0], list).toBe(small ? 1 : 0);
        expect(opacities[opacities.length - 1], list).toBe(small ? 0 : 1);
        // Shown, and not as before, in the first frame the gap has moved,
        // and wherever the gap is on its way
        const open = Math.max(frames[0].gap, frames[frames.length - 1].gap);
        const moved = frames.findIndex((f) => f.gap !== frames[0].gap);
        expect(opacities[moved], list).toBeGreaterThan(0);
        expect(opacities[moved], list).toBeLessThan(1);
        frames.forEach((f, i) => {
          if (f.gap > 1e-6 && f.gap < open - 1e-6) {
            expect(opacities[i], `${list}, frame ${i}`).toBeGreaterThan(0);
          }
        });
        // One way only, over several frames
        opacities
          .slice(1)
          .forEach((o, i) =>
            expect(
              (o - opacities[i]) * (small ? -1 : 1),
              `${list}, frame ${i + 1}`
            ).toBeGreaterThanOrEqual(0)
          );
        expect(
          opacities.filter((o) => o > 0 && o < 1).length,
          list
        ).toBeGreaterThan(4);
        await atRest(page);
      }
    }
    await setUI(page, "animateBoard", false);
    const { frames } = await toggleFrames(page, false);
    const changed = frames.findIndex((f) => f.letters);
    expect(frames[changed].letters.opacity, "off").toBe(1);
    await toggleFrames(page, true);
  } finally {
    await setUI(page, "animateBoard", true);
    await setUI(page, "animationSpeed", 1);
    await setUI(page, "axisLabelsSmall", true);
  }
});

// In 3D, the large coordinates turned on, off and on again while the gap
// still eases: the letters go on from what they show, never gone or whole
// in one frame, never shown over the board or the panel (cut to the gap as
// drawn), and end wholly shown
test("in 3D the letters go on from what they show as the gap opens again mid-shut", async ({
  page,
}) => {
  test.setTimeout(300000);
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", true);
  await setUI(page, "animationSpeed", 0.5);
  await enter3D(page);
  await setView(page, "tilt", [0, 0]);
  await atRest(page);
  try {
    const k = 6;
    const frames = await driveFrames(page, [
      [0, LARGE_ON],
      [k, LARGE_OFF],
      [k + 2, LARGE_ON],
    ]);
    const gaps = frames.map((f) => f.gap);
    const open = gaps[gaps.length - 1];
    expect(open, "the gap opened").toBeGreaterThan(0.1);
    // (opened again part of the way open)
    expect(gaps[k + 2], "opened again").toBeGreaterThan(0);
    expect(gaps[k + 2], "opened again").toBeLessThan((open * 2) / 3);
    const opacities = frames.map((f) => (f.letters ? f.letters.opacity : 0));
    const list = `${opacities.map((o) => o.toFixed(2))}`;
    expect(lettersFaults(frames), list).toEqual([]);
    // (shown, in part, where it was cut short and where it went on)
    for (const at of [k, k + 2]) {
      expect(opacities[at], list).toBeGreaterThan(0);
      expect(opacities[at], list).toBeLessThan(1);
    }
    expect(opacities[opacities.length - 1], list).toBe(1);
  } finally {
    await setUI(page, "animationSpeed", 1);
    await setUI(page, "axisLabelsSmall", true);
  }
});

// In 2D and 2.5D, with the large coordinates on, the letters stay shown,
// never blanked and faded in again, as the reserve comes on under the board
// or the layout turns vertical: the gap is there at once, as the panel is,
// and in 2D their line lies in it in every frame
test("the letters stay shown as the reserve comes on or the layout turns vertical", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", false);
  await setUI(page, "animationSpeed", 0.5);
  // Each frame from the change on, until the panel's top has stayed put
  // for 20 frames: the letters' opacity and line boxes' top and bottom,
  // the board's bottom and the panel's top
  const frames = (key, value) =>
    page.evaluate(
      async ([key, value]) => {
        const shot = () => {
          const axis = document.querySelector(".x-axis");
          const panel = document.querySelector(".unplayed-bg");
          const letters = axis
            ? [...axis.children].map((el) => el.getBoundingClientRect())
            : [];
          return {
            opacity: axis ? Number(getComputedStyle(axis).opacity) : null,
            letters: letters.length
              ? [
                  Math.min(...letters.map((r) => r.top)),
                  Math.max(...letters.map((r) => r.bottom)),
                ]
              : null,
            board: document.querySelector(".board").getBoundingClientRect()
              .bottom,
            panel: panel ? panel.getBoundingClientRect().top : null,
          };
        };
        const list = [shot()];
        await window.app.$store.dispatch("ui/SET_UI", [key, value]);
        for (let same = 0, i = 0; same < 20 && i < 600; i++) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          const next = shot();
          same = next.panel === list[list.length - 1].panel ? same + 1 : 0;
          list.push(next);
        }
        return list;
      },
      [key, value]
    );
  const faults = (list, label) => {
    const out = [];
    list.slice(1).forEach((f, i) => {
      const at = `${label}, frame ${i + 1}: ${JSON.stringify(f)}`;
      if (f.opacity !== 1) out.push(`${at}: opacity ${f.opacity}`);
      if (label.startsWith("2d") && f.panel !== null && f.letters) {
        if (f.letters[0] < f.board - 0.5 || f.letters[1] > f.panel + 0.5) {
          out.push(`${at}: letters outside the gap`);
        }
      }
    });
    return out;
  };
  try {
    for (const view of ["2d", "2.5d"]) {
      await choose(page, view);
      await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
      await setUI(page, "unplayedPieces", false);
      await expect(
        page.locator(".board-container.show-unplayed-pieces")
      ).toHaveCount(0);
      expect(
        faults(await frames("unplayedPieces", true), `${view} reserve on`)
      ).toEqual([]);
      await setUI(page, "verticalLayoutAuto", false);
      await setUI(page, "verticalLayout", false);
      await expect(page.locator(".board-container.horizontal")).toHaveCount(1);
      expect(
        faults(await frames("verticalLayout", true), `${view} vertical`)
      ).toEqual([]);
      await setUI(page, "verticalLayoutAuto", true);
    }
  } finally {
    await choose(page, "2d");
    await setUI(page, "animationSpeed", 1);
    await setUI(page, "axisLabelsSmall", true);
  }
});

test("from straight above, every square and the panel are the theme's colour", async ({
  page,
}) => {
  test.setTimeout(900000);
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, '[Size "6"]');
  await enter3D(page);
  await expectFullQuality(page);
  await setView(page, "tilt", [0, 0]);
  // The squares, `panel` false, or the panel, `panel` true, where they are
  // not the theme's colour
  const off = async (size, panel) =>
    (
      await page.evaluate(
        async ([size, panel]) => {
          const { camera, layout, theme } = await window.app.$scene3d();
          const { scene, camera: cam } = window.__vm.BoardScene;
          const { Board } = window.__vm;
          const colors = theme.sceneTheme(window.app.$store.state.ui.theme);
          const rgb = (hex) =>
            [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
          if (!panel) {
            return layout.squares({ size, transform: [0, 0] }).map((square) => {
              const ring = layout.shownRing(square.ring, size, colors.rings);
              const hex = (colors.rings.squares[ring] || colors.squares)[
                square.dark ? 1 : 0
              ];
              return {
                coord: square.coord,
                shown: scene.readPixel(
                  ...camera.project(cam, [square.x, 0, square.z])
                ),
                wanted: rgb(hex),
              };
            });
          }
          // The panel along its top, by the board, in the middle and by its
          // right end, with every piece on the board's far row: no pile on
          // the panel (its two rows of piles fill it, and shade all of it
          // the eye can see from above), and no stack's shadow, which falls
          // away from the lamps, over the squares
          const P = Board.sceneLayout.panel;
          return [
            ["panel middle", 0, P.z0 + 0.08],
            ["panel right", P.x1 - 0.08, P.z0 + 0.08],
          ].map(([coord, x, z]) => ({
            coord,
            shown: scene.readPixel(...camera.project(cam, [x, 0, z])),
            wanted: rgb(colors.panel),
          }));
        },
        [size, panel]
      )
    )
      .filter(({ shown, wanted }) => !colorMatches(shown, wanted))
      .map(
        ({ coord, shown, wanted }) =>
          `${coord}: ${shown.slice(0, 3)} / ${wanted}`
      );
  // A position with every piece on the board's far row, each player's
  // flats in turn along it, the capstones on top of the first stacks: both
  // reserves empty
  const COUNTS = {
    3: [10, 0],
    4: [15, 0],
    5: [21, 1],
    6: [30, 1],
    7: [40, 2],
    8: [50, 2],
  };
  const allPlayed = (size) => {
    const [flats, caps] = COUNTS[size];
    const stacks = Array.from({ length: size }, () => "");
    for (let i = 0; i < 2 * flats; i++) {
      stacks[i % size] += i % 2 ? "2" : "1";
    }
    for (let i = 0; i < 2 * caps; i++) {
      stacks[i] += (i % 2 ? "2" : "1") + "C";
    }
    const empty = Array(size - 1).fill(`x${size}`);
    return `[Size "${size}"]\n[TPS "${[stacks.join(","), ...empty].join(
      "/"
    )} 1 60"]`;
  };
  // Every size in classic; a light theme and a dark one at the smallest and
  // largest (each frame drawn at full quality takes seconds under software
  // rendering)
  for (const [theme, sizes] of [
    ["classic", [3, 4, 5, 6, 7, 8]],
    ["paper", [3, 8]],
    ["stealth", [3, 8]],
  ]) {
    await setUI(page, "themeID", theme);
    for (const size of sizes) {
      await loadPTN(page, `[Size "${size}"]`);
      await expect
        .poll(() =>
          page.evaluate(
            (size) => window.__vm.Board.sceneLayout.size === size,
            size
          )
        )
        .toBe(true);
      await atRest(page);
      expect(await off(size, false), `${theme} ${size}x${size}`).toEqual([]);
      await loadPTN(page, allPlayed(size));
      await expect
        .poll(() =>
          page.evaluate(
            () => window.__vm.BoardScene.pieces.filter((p) => !p.square).length
          )
        )
        .toBe(0);
      await atRest(page);
      expect(
        await off(size, true),
        `${theme} ${size}x${size}, the panel`
      ).toEqual([]);
    }
  }
});

test("at the defaults, Turntable draws Tilt's picture, in either layout", async ({
  page,
}) => {
  await loadPTN(page, MIDGAME);
  let checked = false;
  // The container's transform, the frame's corners as the camera draws
  // them, and the canvas's pixels, kept in the page
  const take = () =>
    page.evaluate(async () => {
      const { camera, dimensions } = await window.app.$scene3d();
      const { Board, BoardScene } = window.__vm;
      const f = Board.sceneLayout.frame;
      const corners = [
        [f.x0, dimensions.LIP, f.z0],
        [f.x1, dimensions.LIP, f.z0],
        [f.x0, dimensions.LIP, f.z1],
        [f.x1, dimensions.LIP, f.z1],
      ].map((p) => camera.project(BoardScene.camera, p));
      // The DOM container's corners as the browser transforms them
      const el = document.querySelector(".board-container");
      const m = new DOMMatrix(getComputedStyle(el).transform);
      const [ox, oy] = getComputedStyle(el)
        .transformOrigin.split(" ")
        .map(parseFloat);
      const css = [
        [0, 0],
        [el.offsetWidth, 0],
        [0, el.offsetHeight],
        [el.offsetWidth, el.offsetHeight],
      ].map(([x, y]) => {
        const p = m.transformPoint(new DOMPoint(x - ox, y - oy));
        return [p.x, p.y, p.z];
      });
      const { width, height } = Board.sceneMetrics.space;
      const pixels = BoardScene.scene.readPixels(0, 0, width, height);
      const last = window.__picture;
      window.__picture = pixels;
      let worst = 0;
      if (last) {
        pixels.forEach((p, i) => {
          for (let c = 0; c < 3; c++) {
            worst = Math.max(worst, Math.abs(p[c] - last[i][c]));
          }
        });
      }
      return { corners, css, worst, scale: BoardScene.shown.scale };
    });
  const sizes = [
    [1280, 800],
    [700, 1000],
    [390, 844],
  ];
  for (const [width, height] of sizes)
    for (const vertical of [true, false])
      for (const orthographic of [false, true]) {
        const label = `${width}x${height} ${
          vertical ? "vertical" : "horizontal"
        } ${orthographic ? "orthographic" : "perspective"}`;
        await page.setViewportSize({ width, height });
        await setUI(page, "verticalLayout", vertical);
        await setUI(page, "perspective", orthographic ? 0 : 5);
        await enter3D(page);
        if (!checked) {
          await expectFullQuality(page);
          checked = true;
        }
        await setView(page, "tilt", [0, 0.65]);
        await atRest(page);
        await page.evaluate(() => (window.__picture = null));
        const tilt = await take();
        await setView(page, "turntable", [0, 19.5]);
        await atRest(page);
        const turntable = await take();
        tilt.corners.forEach((p, i) =>
          expect(
            Math.hypot(
              p[0] - turntable.corners[i][0],
              p[1] - turntable.corners[i][1]
            ),
            label
          ).toBeLessThan(0.5)
        );
        tilt.css.forEach((p, i) =>
          expect(
            Math.hypot(
              p[0] - turntable.css[i][0],
              p[1] - turntable.css[i][1],
              p[2] - turntable.css[i][2]
            ),
            label
          ).toBeLessThan(0.5)
        );
        expect(turntable.worst, label).toBeLessThanOrEqual(2);
      }
});

// Records, until stopped, at the start of every frame: the scene's layouts
// so far, whether the view eases, and whether anything moves; and each time
// the view is shown (BoardScene.showView, which sets the camera the scene
// draws with): the layouts so far, and whether it is the view the scene is
// going to
const startFrames = (page) =>
  page.evaluate(() => {
    const { BoardScene } = window.__vm;
    const record = { on: true, frames: [], shown: [] };
    window.__layoutFrames = record;
    const layouts = () => BoardScene.scene.stats().layouts;
    record.showView = BoardScene.showView;
    BoardScene.showView = (view) => {
      record.shown.push({
        layouts: layouts(),
        target: JSON.stringify(view) === JSON.stringify(BoardScene.view),
      });
      return record.showView(view);
    };
    const frame = () => {
      if (!record.on) return;
      const stats = BoardScene.scene.stats();
      record.frames.push({
        layouts: stats.layouts,
        easing: Boolean(BoardScene.easing),
        moving: stats.moving,
        animating: stats.animating,
      });
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
const stopFrames = (page) =>
  page.evaluate(() => {
    const record = window.__layoutFrames;
    record.on = false;
    window.__vm.BoardScene.showView = record.showView;
    delete window.__layoutFrames;
    return { frames: record.frames, shown: record.shown };
  });
// From the first frame laid out again (more layouts than `before`): the view
// not easing and nothing moving, in every frame, and the view shown with the
// new layout already where it is going, every time
const laidOutAtOnce = ({ frames, shown }, before, label) => {
  const first = frames.findIndex((frame) => frame.layouts > before);
  expect(first, `${label}: laid out again`).toBeGreaterThanOrEqual(0);
  frames.slice(first).forEach((frame, i) => {
    const at = `${label}, frame ${i} after the layout`;
    expect(frame.easing, `${at}: easing`).toBe(false);
    expect(frame.moving, `${at}: pieces moving`).toBe(0);
    expect(frame.animating, `${at}: animating`).toBe(false);
  });
  const after = shown.filter((view) => view.layouts > before);
  expect(after.length, `${label}: the view shown again`).toBeGreaterThan(0);
  after.forEach((view, i) =>
    expect(view.target, `${label}, view ${i} after the layout`).toBe(true)
  );
};

test("a rotation of the screen keeps the scene, the view and the position", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await enter3D(page);
  await setView(page, "turntable", [30, 35]);
  await atRest(page);
  const state = () =>
    page.evaluate(() => {
      const { Board, BoardScene } = window.__vm;
      const { state } = window.app.$store;
      const stats = BoardScene.scene.stats();
      const targets = BoardScene.targets;
      const L = Board.sceneLayout;
      // Every unplayed pile's pick box in the layout's panel
      const inPanel = targets.reserve.every(
        ({ x, z }) =>
          L.panel &&
          x > L.panel.x0 &&
          x < L.panel.x1 &&
          z > L.panel.z0 &&
          z < L.panel.z1
      );
      // The scene's reserve pieces where the layout puts them
      const shot = BoardScene.scene.snapshot();
      const placed = shot.pieces
        .filter((p) => !p.square)
        .every(
          ({ x, z }) =>
            x > L.panel.x0 && x < L.panel.x1 && z > L.panel.z0 && z < L.panel.z1
        );
      return {
        mark: Boolean(BoardScene.scene.__mark),
        layouts: stats.layouts,
        lamps: stats.lampsBuilt,
        vertical: L.vertical,
        tps: state.game.position.tps,
        turntable: [...state.ui.board3DTurntable],
        panel: targets.panel,
        inPanel,
        placed,
      };
    });
  await page.evaluate(() => {
    window.__vm.BoardScene.scene.__mark = true;
    // The spaces the scene is measured in: the app's own layout can settle
    // in more than one step as the screen turns
    window.__measured = 0;
    window.__vm.Board.$watch("sceneMetrics", () => window.__measured++);
  });
  const before = await state();
  expect(before.vertical).toBe(true);
  expect(before.inPanel).toBe(true);
  expect(before.placed).toBe(true);
  for (const [width, height, vertical] of [
    [844, 390, false],
    [390, 844, true],
  ]) {
    const was = await state();
    await page.evaluate(() => (window.__measured = 0));
    await startFrames(page);
    await page.setViewportSize({ width, height });
    await atRest(page);
    await page.waitForTimeout(1000);
    await atRest(page);
    laidOutAtOnce(await stopFrames(page), was.layouts, `${width}x${height}`);
    const now = await state();
    const measured = await page.evaluate(() => window.__measured);
    const label = `${width}x${height}`;
    // The same scene, laid out once for each space it was measured in (one
    // or two: the page's own layout may take a second step), its lamps kept
    expect(now.mark, label).toBe(true);
    expect(measured, label).toBeGreaterThanOrEqual(1);
    expect(measured, label).toBeLessThanOrEqual(2);
    expect(now.layouts - was.layouts, label).toBe(measured);
    expect(now.lamps, label).toBe(before.lamps);
    expect(now.vertical, label).toBe(vertical);
    expect(now.inPanel, label).toBe(true);
    expect(now.placed, label).toBe(true);
    expect(now.tps, label).toBe(before.tps);
    expect(now.turntable, label).toEqual(before.turntable);
  }
});

test("toggling Vertical Layout re-lays the scene at once", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await enter3D(page);
  await atRest(page);
  for (const vertical of [false, true]) {
    const before = await page.evaluate(
      () => window.__vm.BoardScene.scene.stats().layouts
    );
    await startFrames(page);
    await setUI(page, "verticalLayout", vertical);
    await atRest(page);
    await page.waitForTimeout(500);
    laidOutAtOnce(await stopFrames(page), before, `vertical ${vertical}`);
    const after = await page.evaluate(() => ({
      vertical: window.__vm.Board.sceneLayout.vertical,
      layouts: window.__vm.BoardScene.scene.stats().layouts,
    }));
    expect(after.vertical).toBe(vertical);
    expect(after.layouts).toBeGreaterThan(before);
  }
});

// Toggled back within the jump's wait, it waits again from the second
// toggle: neither layout eases (the second's measured step came after the
// first toggle's 400 ms, and eased). Once the jump has ended, a view eases
// again.
test("toggling Vertical Layout twice quickly re-lays at once, and then eases again", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await enter3D(page);
  await atRest(page);
  const before = await page.evaluate(
    () => window.__vm.BoardScene.scene.stats().layouts
  );
  await startFrames(page);
  await setUI(page, "verticalLayout", false);
  await page.waitForTimeout(300);
  await setUI(page, "verticalLayout", true);
  const ended = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const start = performance.now();
        const check = () =>
          window.__vm.Board.resizing
            ? requestAnimationFrame(check)
            : resolve(performance.now() - start);
        check();
      })
  );
  await atRest(page);
  await page.waitForTimeout(500);
  laidOutAtOnce(await stopFrames(page), before, "toggled twice");
  // Ended, by the measurement or by the 400 ms cap
  expect(ended).toBeLessThan(1000);
  // A view changed now eases, as it would have before the toggle
  await setView(page, "turntable", [40, 30]);
  await expect
    .poll(() => page.evaluate(() => Boolean(window.__vm.BoardScene.easing)), {
      timeout: 5000,
      intervals: [5],
    })
    .toBe(true);
  await atRest(page);
});

// Every lamp's shadow camera holds the panel under the board and its piles,
// as high as they stand, at every size
test("the lamps' shadows reach the reserve under the board at every size", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, '[Size "6"]');
  await enter3D(page);
  for (let size = 3; size <= 8; size++) {
    await loadPTN(page, `[Size "${size}"]`);
    await expect
      .poll(() =>
        page.evaluate(
          (size) => window.__vm.Board.sceneLayout.size === size,
          size
        )
      )
      .toBe(true);
    const { missed, vertical, tallest } = await page.evaluate(async () => {
      const { lights, dimensions } = await window.app.$scene3d();
      const layout = window.__vm.Board.sceneLayout;
      // The tallest pile in the reserve, its top
      const tallest = Math.max(
        ...window.__vm.BoardScene.pieces
          .filter((p) => !p.square)
          .map((p) => p.y + dimensions.PIECE_HEIGHT[p.kind])
      );
      const group = lights.createLights(layout);
      group.updateMatrixWorld(true);
      const corners = ({ x0, z0, x1, z1 }, heights) =>
        heights.flatMap((y) => [
          [x0, y, z0],
          [x1, y, z0],
          [x1, y, z1],
          [x0, y, z1],
        ]);
      const points = [
        ...corners(layout.bounds, [0]),
        ...corners(layout.hole, [0, 1]),
        ...corners(layout.panel, [tallest]),
      ];
      const missed = [];
      group.children
        .filter((light) => light.isSpotLight)
        .forEach((light, i) => {
          light.shadow.updateMatrices(light);
          const { camera } = light.shadow;
          points.forEach(([x, y, z]) => {
            const point = light.position.clone().set(x, y, z);
            const lamp = light.position.distanceTo(point);
            const ndc = point.clone().project(camera);
            const angle = point
              .sub(light.position)
              .angleTo(light.target.position.clone().sub(light.position));
            if (
              Math.abs(ndc.x) > 1 ||
              Math.abs(ndc.y) > 1 ||
              lamp < camera.near ||
              lamp > camera.far ||
              angle > light.angle
            ) {
              missed.push(`lamp ${i} at ${[x, y, z].map((v) => v.toFixed(2))}`);
            }
          });
        });
      lights.disposeLights(group);
      return { missed, vertical: layout.vertical, tallest };
    });
    expect(vertical).toBe(true);
    expect(missed, `${size}x${size}, piles ${tallest.toFixed(2)} high`).toEqual(
      []
    );
  }
});

// The marks on the board in the vertical layout: a road, the last move's
// outline and a stack's count, where the squares they belong to are drawn
test("roads, the last move's outline and stack counts are drawn in vertical layout", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setUI(page, "showRoads", true);
  await setUI(page, "highlightPieces", true);
  await setUI(page, "stackCounts", true);
  await setUI(page, "centerStackCounts", true);
  try {
    // White's road along the bottom row, c1 a stack of three, e1 to play
    await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x5/x5/1,1,121,1,x 1 10"]');
    await enter3D(page);
    await page.evaluate(() =>
      window.app.$store.dispatch("game/INSERT_PLY", "e1")
    );
    await atRest(page);
    const shot = await page.evaluate(() => {
      const { Board, BoardScene } = window.__vm;
      const { pieces } = window.app.$store.state.game.board;
      return {
        vertical: Board.sceneLayout.vertical,
        snapshot: BoardScene.scene.snapshot(),
        e1: Object.keys(pieces).filter((id) => pieces[id].square === "e1"),
      };
    });
    expect(shot.vertical).toBe(true);
    const { snapshot } = shot;
    const square = (coord) => snapshot.squares.find((s) => s.coord === coord);
    // A road segment on each square of the row, on that square
    for (const coord of ["a1", "b1", "c1", "d1", "e1"]) {
      const { x, z } = square(coord);
      const on = snapshot.roadSegments.filter(
        (s) =>
          s.coord === coord &&
          Math.abs(s.x - x) <= 0.5 &&
          Math.abs(s.z - z) <= 0.5
      );
      expect(on.length, coord).toBeGreaterThan(0);
    }
    // The last move's flat outlined
    expect(snapshot.outlined).toEqual(shot.e1);
    // c1's count, 3, on its stack
    const c1 = square("c1");
    const count = snapshot.counts.find((c) => c.text === "3");
    expect(count).toBeTruthy();
    expect(Math.abs(count.x - c1.x)).toBeLessThan(0.5);
    expect(Math.abs(count.z - c1.z)).toBeLessThan(0.5);
  } finally {
    await setUI(page, "highlightPieces", false);
    await setUI(page, "stackCounts", false);
    await setUI(page, "centerStackCounts", false);
  }
});

// The reserve as the scene draws it, at rest: the layout's panel and gap,
// and each pile of unplayed pieces (its place, kind, pieces and their ids)
const reserveOf = (page) =>
  page.evaluate(async () => {
    const { dimensions } = await window.app.$scene3d();
    const { Board, BoardScene } = window.__vm;
    const { config } = window.app.$store.state.game;
    const L = Board.sceneLayout;
    const shot = BoardScene.scene.snapshot();
    const piles = {};
    shot.pieces
      .filter((p) => !p.square)
      .forEach((p) => {
        const key = p.x.toFixed(6) + "," + p.z.toFixed(6);
        const pile =
          piles[key] ||
          (piles[key] = { x: p.x, z: p.z, kind: p.kind, n: 0, ids: [] });
        pile.n++;
        pile.ids.push(p.id);
      });
    return {
      size: L.size,
      vertical: L.vertical,
      panel: L.panel,
      gap: L.gap,
      counts: config.pieceCounts,
      // How wide a pile is (a flat's width; a capstone's is no more)
      wide: Math.max(dimensions.FLAT_SIZE, dimensions.CAP_DIAMETER),
      piles: Object.values(piles).map((pile) => ({
        ...pile,
        ids: pile.ids.sort(),
      })),
      outlined: shot.outlined.map((id) => {
        const p = shot.pieces.find((piece) => piece.id === id);
        return { id, square: p.square, x: p.x, z: p.z };
      }),
    };
  });

// Vertical Layout on or off, once the scene is laid out for it and at rest
const layVertical = async (page, vertical, size, label) => {
  await setUI(page, "verticalLayout", vertical);
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const L = window.__vm.Board.sceneLayout;
          return [L.size, L.vertical, Boolean(L.panel)];
        }),
      { timeout: 30000, message: label }
    )
    .toEqual([size, vertical, true]);
  await atRest(page);
};

// The reserve under the board is the reserve beside it, laid over the
// diagonal through the board's near left corner, so that what lies beside
// the board lies under it, the panel's near end at its left end and its
// far end, with the capstones, at its right: the panel as deep as the
// other is wide; each player's piles in a row of their own, player 1's by
// the board and player 2's in front of it, the same gap between the two
// rows and the same margin at the panel's edges; the piles as far apart
// along their row; each pile the same pieces; both rows' capstones at the
// right end. With the large coordinates, all of it the gap further from the
// board. (The opening swap lends each player the other's first flat, which
// waits in the lender's row.) With more pieces than a board's own, and
// fewer, alike. The next piece in a reserve for a placement not yet done is
// outlined where it waits.
test("the reserve under the board is the one beside it, laid under it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, '[Size "6"]');
  await enter3D(page);
  // In squares: what the grid's rounding of a track to its layout units
  // can move a panel's edge by (a 64th of a px, on a square of 40 px or
  // more) is a tenth of this
  const HAIR = 0.005;
  const order = (piles) =>
    piles
      .map((p) => ({ ...p, x: +p.x.toFixed(6), z: +p.z.toFixed(6) }))
      .sort((a, b) => a.z - b.z || a.x - b.x);
  // A reserve beside the board, laid under it (its x and z changed
  // about, the far end to the right), `gap` further from it
  const turned = (p, gap) => ({ ...p, x: -p.z, z: p.x + gap });
  try {
    for (const small of [true, false]) {
      await setUI(page, "axisLabelsSmall", small);
      for (const [size, tags] of [
        [3, ""],
        [5, ""],
        [6, ""],
        [8, ""],
        // More than a 5x5's 21 flats and one capstone, and fewer than a
        // 6x6's 30 flats
        [5, '\n[Flats "26"]\n[Caps "2"]'],
        [6, '\n[Flats "20"]'],
      ]) {
        const label = `${size}x${size}${tags.replace(
          /\n/g,
          " "
        )}, small ${small}`;
        await loadPTN(page, `[Size "${size}"]${tags}`);
        await layVertical(page, true, size, label);
        const under = await reserveOf(page);
        await layVertical(page, false, size, label);
        const beside = await reserveOf(page);
        await setUI(page, "verticalLayout", true);

        if (tags) {
          const [, flats] = /Flats "(\d+)"/.exec(tags);
          expect(under.counts[1].flat, label).toBe(Number(flats));
        }
        expect(under.gap > 0, label).toBe(!small);
        // The panel: under the board, as wide as it, the gap below it, as
        // deep as the one beside the board is wide
        const { wide } = under;
        const U = under.panel;
        const B = beside.panel;
        expect(U.x0, label).toBe(-size / 2);
        expect(U.x1, label).toBe(size / 2);
        expect(U.z0, label).toBeCloseTo(size / 2 + under.gap, 9);
        expect(B.x0, label).toBe(size / 2);
        expect(Math.abs(U.z1 - U.z0 - (B.x1 - B.x0)), label).toBeLessThan(HAIR);
        expect(U.z1 - U.z0, label).toBeGreaterThan(1.5);
        // The piles: the ones beside the board, turned
        expect(under.piles.length, label).toBeGreaterThan(2);
        expect(order(under.piles), label).toEqual(
          order(beside.piles.map((p) => turned(p, under.gap)))
        );
        // Two rows, player 1's by the board, each its player's own pieces
        // but the first flat the other lends
        const depths = [...new Set(order(under.piles).map((p) => p.z))];
        expect(depths.length, label).toBe(2);
        const rows = depths.map((z) =>
          order(under.piles).filter((p) => p.z === z)
        );
        rows.forEach((row, i) => {
          const player = i + 1;
          const other = player === 1 ? 2 : 1;
          row.forEach((p) =>
            p.ids.forEach((id) =>
              expect(
                id.startsWith(String(player)) || id === `${other}f1`,
                `${label}, player ${player}'s row: ${id}`
              ).toBe(true)
            )
          );
          // No pile taller than a board's size of pieces, and the
          // capstones at the row's right end
          row.forEach((p) => expect(p.n, label).toBeLessThanOrEqual(size));
          const caps = row.filter((p) => p.kind === "cap");
          expect(caps.length, label).toBe(under.counts[player].cap ? 1 : 0);
          if (caps.length) {
            expect(caps[0], label).toBe(row[row.length - 1]);
            expect(caps[0].n, label).toBe(under.counts[player].cap);
          }
          // Its piles clear of each other along it
          row
            .slice(1)
            .forEach((p, k) =>
              expect(p.x - row[k].x - wide, label).toBeGreaterThan(0)
            );
        });
        // The space between the rows, and the margins at the panel's
        // edges by the board and away from it: the other layout's, and
        // there (the rows do not touch each other or the panel's edges)
        const columns = [...new Set(order(beside.piles).map((p) => p.x))].sort(
          (a, b) => a - b
        );
        expect(columns.length, label).toBe(2);
        const between = depths[1] - depths[0] - wide;
        expect(between, label).toBeCloseTo(columns[1] - columns[0] - wide, 6);
        expect(between, label).toBeGreaterThan(0.1);
        const near = depths[0] - wide / 2 - U.z0;
        expect(near, label).toBeCloseTo(columns[0] - wide / 2 - B.x0, 6);
        expect(near, label).toBeGreaterThan(0.1);
        const far = U.z1 - (depths[1] + wide / 2);
        expect(
          Math.abs(far - (B.x1 - (columns[1] + wide / 2))),
          label
        ).toBeLessThan(HAIR);
        expect(far, label).toBeGreaterThan(0.1);
        // Each row from one end of the panel to the other, as far from
        // its ends as a column is from the ends of its own
        const xs = under.piles.map((p) => p.x);
        const zs = beside.piles.map((p) => p.z);
        expect(Math.min(...xs) - U.x0, label).toBeCloseTo(
          B.z1 - Math.max(...zs),
          6
        );
        expect(U.x1 - Math.max(...xs), label).toBeCloseTo(
          Math.min(...zs) - B.z0,
          6
        );
      }
    }
    // A capstone placement selected but not done: the next capstone in its
    // reserve is outlined where it waits, at the right end of player 2's
    // row, in front: where the other layout has it, laid under the board
    await setUI(page, "axisLabelsSmall", true);
    await setUI(page, "highlightPieces", true);
    await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b2 Cc3');
    await page.evaluate(() =>
      window.app.$store.dispatch("game/GO_TO_PLY", { plyID: 3, isDone: false })
    );
    const outlined = async () =>
      (await reserveOf(page)).outlined.map(({ id, square, x, z }) => [
        id,
        square,
        +x.toFixed(6),
        +z.toFixed(6),
      ]);
    await layVertical(page, false, 6, "outline");
    await expect.poll(outlined).toHaveLength(1);
    const [[id, square, x, z]] = await outlined();
    expect([id, square]).toEqual(["2c1", null]);
    await layVertical(page, true, 6, "outline");
    const under = await reserveOf(page);
    await expect.poll(outlined).toEqual([["2c1", null, -z, x]]);
    // (the right end of the front row)
    expect(-z).toBeCloseTo(Math.max(...under.piles.map((p) => p.x)), 6);
    expect(x).toBeCloseTo(Math.max(...under.piles.map((p) => p.z)), 6);
  } finally {
    await setUI(page, "highlightPieces", false);
    await setUI(page, "axisLabelsSmall", true);
    await setUI(page, "verticalLayout", true);
  }
});

// The panel under the board is deeper in 3D than in 2D, so where the space
// bounds the board's height (a wide window with Vertical Layout always on)
// the container is narrower in 3D. Coming into 3D from 2D, the scene (kept
// from before, so shown at once) is laid out as the 2D board is, to take over
// from it, and then for its own deeper panel, easing there itself: never for
// a width between the two, read as the container's began to ease.
test("coming into 3D from 2D, the scene is laid out as the 2D board, then for its deeper panel, never between", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await setUI(page, "verticalLayoutAuto", false);
  try {
    await loadPTN(page, '[Size "5"]');
    await enter3D(page);
    await atRest(page);
    await choose(page, "2d");
    await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
    // The 2D board at rest: its container's width the same twice running
    const widthOf = () =>
      page.evaluate(() =>
        parseFloat(
          getComputedStyle(document.querySelector(".board-container")).width
        )
      );
    let flat = null;
    await expect
      .poll(
        async () => {
          const was = flat;
          flat = await widthOf();
          return flat === was;
        },
        { timeout: 30000 }
      )
      .toBe(true);
    // Every width the scene is measured at from here on
    await page.evaluate(() => {
      const widths = [];
      const stop = window.__vm.Board.$watch("sceneMetrics", (metrics) => {
        if (metrics) {
          widths.push(metrics.width);
        }
      });
      window.__entry = { widths, stop };
    });
    await enter3D(page);
    await atRest(page);
    const measured = await page.evaluate(() => {
      const { widths, stop } = window.__entry;
      stop();
      delete window.__entry;
      return [...widths];
    });
    const width = await widthOf();
    expect(flat - width).toBeGreaterThan(5);
    expect(Array.isArray(measured), JSON.stringify(measured)).toBe(true);
    expect(measured.length).toBeGreaterThan(0);
    const list = `${measured} / ${flat} to ${width}`;
    const near = (w, to) => Math.abs(w - to) < 0.5;
    expect(near(measured[0], flat), list).toBe(true);
    const own = measured.findIndex((w) => !near(w, flat));
    expect(own, list).toBeGreaterThan(0);
    measured.slice(own).forEach((w) => expect(near(w, width), list).toBe(true));
  } finally {
    await setUI(page, "verticalLayoutAuto", true);
    await choose(page, "2d");
  }
});

// Out of 3D and back within the keep-alive, in vertical layout: the same
// scene shows again at once, laid out as it was, with the position as it is
test("leaving and coming back to 3D within the keep-alive keeps the scene", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await enter3D(page);
  await atRest(page);
  const before = await page.evaluate(() => {
    const { BoardScene } = window.__vm;
    BoardScene.scene.__mark = true;
    return BoardScene.scene.stats().lampsBuilt;
  });
  await choose(page, "2.5d");
  await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
  // A move made meanwhile
  await page.evaluate(() =>
    window.app.$store.dispatch("game/INSERT_PLY", "a6")
  );
  await enter3D(page);
  await atRest(page);
  const after = await page.evaluate(() => {
    const { Board, BoardScene } = window.__vm;
    const L = Board.sceneLayout;
    const shot = BoardScene.scene.snapshot();
    const { pieces } = window.app.$store.state.game.board;
    const a6 = Object.keys(pieces).find((id) => pieces[id].square === "a6");
    return {
      mark: Boolean(BoardScene.scene.__mark),
      lamps: BoardScene.scene.stats().lampsBuilt,
      vertical: L.vertical,
      a6:
        Boolean(a6) &&
        shot.pieces.some((p) => p.id === a6 && p.square === "a6"),
      reserveInPanel: shot.pieces
        .filter((p) => !p.square)
        .every(
          ({ x, z }) =>
            x > L.panel.x0 && x < L.panel.x1 && z > L.panel.z0 && z < L.panel.z1
        ),
    };
  });
  expect(after).toEqual({
    mark: true,
    lamps: before,
    vertical: true,
    a6: true,
    reserveInPanel: true,
  });
});

// The reserve's piles under the board stand a board's size of flats high
// (8x8: 8), in two rows: what the fit keeps in the space (camera.fitPoints)
// holds their tops, at every
// tilt, low down too, so that the fit keeps them within its pad as it keeps
// the board. The turntable, at the size the default tilt is fitted at,
// keeps them in the space from the far side and low down.
test("the vertical reserve's tall piles stay in view from every side", async ({
  page,
}) => {
  const out = [];
  for (const [width, height] of PORTRAITS) {
    await page.setViewportSize({ width, height });
    await loadPTN(page, '[Size "8"]');
    await enter3D(page);
    await atRest(page);
    out.push(
      ...(await page.evaluate(async (label) => {
        const { camera, dimensions } = await window.app.$scene3d();
        const { Board, BoardScene } = window.__vm;
        const L = Board.sceneLayout;
        const args = {
          metrics: Board.sceneMetrics,
          layout: L,
          perspective: Board.scenePerspective,
        };
        const tops = BoardScene.scene
          .snapshot()
          .pieces.filter((p) => !p.square)
          .map((p) => [
            p.x,
            p.y + dimensions.PIECE_HEIGHT[p.kind] * (p.scale || 1),
            p.z,
          ]);
        const missed = [];
        for (const rotation of [
          [0, 0.65],
          [0.6, 0.8],
          [-1, 1],
          [0, 2.5],
          [1, 2.5],
          [-1, 2.5],
          [0.5, 2],
        ]) {
          const f = camera.fit({ rotation, ...args });
          const cam = camera.cameraFor({
            matrix: camera.cssMatrix({ rotation, ...f }),
            ...args,
          });
          const box = camera.fitPoints(L).map((p) => camera.project(cam, p));
          const xs = box.map((p) => p[0]);
          const ys = box.map((p) => p[1]);
          tops.forEach((top) => {
            const [x, y] = camera.project(cam, top);
            const past = Math.max(
              Math.min(...xs) - x,
              x - Math.max(...xs),
              Math.min(...ys) - y,
              y - Math.max(...ys)
            );
            if (past > 0.01) {
              missed.push(`${label} tilt ${rotation}: ${past.toFixed(2)} px`);
            }
          });
        }
        return missed;
      }, `${width}x${height}`))
    );
    for (const view of [
      [180, 75],
      [180, 45],
      [0, 75],
    ]) {
      await setView(page, "turntable", view);
      await atRest(page);
      const missed = await page.evaluate(async () => {
        const { camera, dimensions } = await window.app.$scene3d();
        const { BoardScene } = window.__vm;
        const { width, height } = BoardScene.$el.getBoundingClientRect();
        return BoardScene.scene
          .snapshot()
          .pieces.filter((p) => !p.square)
          .map((p) => {
            const top = p.y + dimensions.PIECE_HEIGHT[p.kind] * (p.scale || 1);
            return camera.project(BoardScene.camera, [p.x, top, p.z]);
          })
          .filter(([x, y]) => x < 0 || y < 0 || x > width || y > height)
          .map(([x, y]) => `${x.toFixed(1)}, ${y.toFixed(1)}`);
      });
      out.push(
        ...missed.map((m) => `${width}x${height} turntable ${view}: ${m}`)
      );
    }
    await choose(page, "2d");
  }
  expect(out).toEqual([]);
});

// As board-3d.spec's "the DOM over the canvas lines up with the scene", in
// the vertical layout: tilted, turned and zoomed in, the DOM board's box is
// where the scene draws its squares
test("the DOM over the canvas lines up with the vertical scene, tilted and zoomed", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await enter3D(page);
  try {
    for (const zoom of [1, 2]) {
      await setUI(page, "board3DZoom", zoom);
      for (const [mode, view, within] of [
        ["tilt", [0, 0.65], 0.5],
        ["tilt", [0.6, 0.8], 0.5],
        ["tilt", [1.2, 1.1], 0.5],
        ["tilt", [0, 2.5], 1],
        ["tilt", [0.5, 2], 1],
        ["turntable", [30, 40], 0.5],
        ["turntable", [180, 60], 0.5],
      ]) {
        const label = `${mode} ${view} at zoom ${zoom}`;
        await setView(page, mode, view);
        await atRest(page);
        const drawn = await sceneRects(page);
        const dom = await domRects(page);
        expect(worstOff(drawn.board, dom.board), label).toBeLessThan(within);
      }
    }
  } finally {
    await setUI(page, "board3DZoom", 1);
  }
});

// Pieces in front of the interface, in the vertical layout: a tall stack on
// the far row, tilted back, stands over the header (the turn indicator,
// which rides on the frame), and the canvas over the DOM draws it there. At
// azimuth 180 the reserve's piles (8 flats high on 8x8) stand at the top of
// the space, but the header turns with the board to its near side, the
// bottom: no pile is over it there.
test("pieces are drawn in front of the header in vertical layout", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // For each point, whether it is over the turn indicator, and the front
  // canvas's alpha there
  const over = (points) =>
    page.evaluate(async (points) => {
      const { camera } = await window.app.$scene3d();
      const { BoardScene } = window.__vm;
      const canvas = document.querySelector(".board-scene-front");
      const space = document
        .querySelector(".board-space")
        .getBoundingClientRect();
      const header = document
        .querySelector(".turn-indicator")
        .getBoundingClientRect();
      const ratio = canvas
        ? canvas.width / canvas.getBoundingClientRect().width
        : 1;
      return (points || [])
        .map((p) => camera.project(BoardScene.camera, p))
        .map(([x, y]) => ({
          over:
            space.left + x > header.left + 2 &&
            space.left + x < header.right - 2 &&
            space.top + y > header.top + 2 &&
            space.top + y < header.bottom - 2,
          alpha: canvas
            ? canvas
                .getContext("2d")
                .getImageData(
                  Math.floor(x * ratio),
                  Math.floor(y * ratio),
                  1,
                  1
                ).data[3]
            : null,
        }));
    }, points);
  // c6's ten pieces
  await loadPTN(
    page,
    '[Size "6"]\n[TPS "x2,1212121212,x3/x6/x6/x6/x6/x6 1 6"]'
  );
  await enter3D(page);
  await setView(page, "tilt", [0, 1]);
  await atRest(page);
  // Up the middle of c6's stack, by half a flat
  const stack = Array.from({ length: 19 }, (_, i) => [
    -0.5,
    ((i + 1) * 0.1875) / 2,
    -2.5,
  ]);
  await expect
    .poll(async () => (await over(stack)).some((p) => p.over), {
      timeout: 30000,
    })
    .toBe(true);
  await expect(page.locator(".board-scene-front")).toHaveCount(1, {
    timeout: 30000,
  });
  await expect
    .poll(
      async () =>
        (await over(stack)).filter((p) => p.over).every((p) => p.alpha === 255),
      { timeout: 30000 }
    )
    .toBe(true);
  // The reserve's piles at azimuth 180, tilted back
  await loadPTN(page, '[Size "8"]');
  await setView(page, "turntable", [180, 70]);
  await atRest(page);
  const piles = await page.evaluate(async () => {
    const { dimensions } = await window.app.$scene3d();
    return window.__vm.BoardScene.scene
      .snapshot()
      .pieces.filter((p) => !p.square)
      .map((p) => [
        p.x,
        p.y + dimensions.PIECE_HEIGHT[p.kind] * (p.scale || 1) - 0.02,
        p.z,
      ]);
  });
  expect(piles.length).toBeGreaterThan(0);
  expect((await over(piles)).filter((p) => p.over)).toEqual([]);
});

// How light the board is (its luminance, 0 to 255) where the shadow of the
// upper part of `stack` falls on it, and on the stack's other side
const shadowLevels = (page, stack) =>
  page.evaluate(async (stack) => {
    const { camera, lights, dimensions } = await window.app.$scene3d();
    const { Board, BoardScene } = window.__vm;
    const group = lights.createLights(Board.sceneLayout);
    const key = group.children.find((light) => light.isSpotLight).position;
    const L = [key.x, key.y, key.z];
    lights.disposeLights(group);
    const low = stack[0];
    const top = stack[stack.length - 1];
    const base = low.y;
    const height = top.y + dimensions.PIECE_HEIGHT[top.kind] - 0.4;
    // Where the lamp's light past the stack's upper part, 0.4 under its
    // top, meets the lifted board; and on the other side, clear of the
    // soft shade round the stack's own foot
    const k = (L[1] - base) / (L[1] - height);
    const S = [L[0] + (low.x - L[0]) * k, base, L[2] + (low.z - L[2]) * k];
    const away = 0.8 / Math.hypot(low.x - S[0], low.z - S[2]);
    const R = [
      low.x + (low.x - S[0]) * away,
      base,
      low.z + (low.z - S[2]) * away,
    ];
    const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const read = (p) =>
      luminance(
        BoardScene.scene.readPixel(...camera.project(BoardScene.camera, p))
      );
    return { shadow: read(S), open: read(R), S, R };
  }, stack);
// b2's pieces, the lowest first
const stackOnB2 = (page) =>
  page.evaluate(() =>
    window.__vm.BoardScene.scene
      .snapshot()
      .pieces.filter((p) => p.square === "b2")
      .sort((a, b) => a.y - b.y)
  );

// While the board turns, lifted over the reserve, the key lamp's shadow
// camera reaches as much higher: a 10-flat stack on the lifted board, which
// would rise past its ceiling on 4x4 in this layout, casts its whole
// shadow. Where the shadow of the stack's upper part falls on the board it
// is darker than the same distance on the stack's other side; and the
// raise is gone once the turn ends.
test("a tall stack keeps its shadow while the board turns", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // b2: 14 flats, whose top is under the lamps' usual reach at rest and
  // over it as the turn lifts them (ten stay under it all through)
  await loadPTN(page, '[Size "4"]\n[TPS "x4/x4/x,12121212121212,x2/x4 1 14"]');
  await enter3D(page);
  await setView(page, "tilt", [0, 0.65]);
  await atRest(page);
  try {
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0.02));
    await setUI(page, "boardTransform", [1, 0]);
    // Held still near the top of its lift, 1.125 over the reserve's piles
    // of four flats (1.875 over its piles of eight, in one row)
    await expect
      .poll(async () => (await stackOnB2(page))[0].y, {
        timeout: 60000,
        intervals: [20],
      })
      .toBeGreaterThan(1);
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0));
    expect(
      await page.evaluate(
        () => window.__vm.BoardScene.scene.stats().shadowRaise
      )
    ).toBeGreaterThan(1);
    const stack = await stackOnB2(page);
    const levels = await shadowLevels(page, stack);
    expect(levels.open - levels.shadow, JSON.stringify(levels)).toBeGreaterThan(
      10
    );
  } finally {
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
  }
  await expect
    .poll(
      () => page.evaluate(() => window.__vm.BoardScene.scene.stats().turning),
      { timeout: 60000 }
    )
    .toBe(false);
  expect(
    await page.evaluate(() => window.__vm.BoardScene.scene.stats().shadowRaise)
  ).toBe(0);
  await setUI(page, "boardTransform", [0, 0]);
  await atRest(page);
});

// Twenty flats stand over the lamps' usual reach at rest too, on 4x4: the
// reach follows the tallest stack, at rest and as the board turns
test("a stack over the lamps' usual reach keeps its shadow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const stack = "12".repeat(10);
  await loadPTN(page, `[Size "4"]\n[TPS "x4/x4/x,${stack},x2/x4 1 20"]`);
  await enter3D(page);
  await setView(page, "tilt", [0, 0.65]);
  await atRest(page);
  const darker = async (label) => {
    const levels = await shadowLevels(page, await stackOnB2(page));
    expect(
      levels.open - levels.shadow,
      `${label}: ${JSON.stringify(levels)}`
    ).toBeGreaterThan(10);
  };
  await darker("at rest");
  try {
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0.02));
    await setUI(page, "boardTransform", [1, 0]);
    await expect
      .poll(async () => (await stackOnB2(page))[0].y, {
        timeout: 60000,
        intervals: [20],
      })
      .toBeGreaterThan(1);
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0));
    await darker("turning");
  } finally {
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
  }
  await setUI(page, "boardTransform", [0, 0]);
  await atRest(page);
});

// Craig, 2026-12-09: the 2D board's vertical layout comes in two styles
// (Vertical Layout Style). Compact, the default, is the 2D board as it was:
// its panel one square deep, the reserve in one line, a 2 em gap for the
// large coordinates. Full lays the 2D board out as the 3D one, so that
// nothing moves between the two: the panel as deep as the tilted views'
// (1.75 squares), the gap as tall as the scene's (as the rank numbers' band
// on its frame is wide), each player's reserve in a line of its own.

// The 2D board at rest: its squares, panel and container, the first file
// letter's and the top rank number's line boxes, each a page rect [left,
// top, right, bottom] (null where there is none); what its container was
// given for the gap; and each reserve stone's box, by player
const flatRest = async (page) => {
  await flatStill(page);
  return page.evaluate(() => {
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return [r.left, r.top, r.right, r.bottom];
    };
    const one = (selector) => rect(document.querySelector(selector));
    const container = document.querySelector(".board-container");
    const stones = (player) =>
      [
        ...document.querySelectorAll(`.stone.unplayed.p${player}:not(.ring)`),
      ].map(rect);
    return {
      board: one(".board"),
      panel: container.classList.contains("show-unplayed-pieces")
        ? one(".unplayed-bg")
        : null,
      container: one(".board-container"),
      header: one(".turn-indicator"),
      letter: one(".x-axis > div"),
      number: one(".y-axis > div"),
      em: parseFloat(getComputedStyle(container).fontSize),
      frame: container.style.getPropertyValue("--reserve-gap-frame"),
      top: container.style.top,
      stones: [stones(1), stones(2)],
    };
  });
};
const rectsOff = (a, b) =>
  !a || !b ? (a === b ? 0 : Infinity) : worstOff(a, b);

// Compact is what the app has unless Full is chosen, and is the 2D board
// as it was before there was a choice: on the phone and the desktop's
// windows these tests use, its squares and its panel are where they were
// (measured to the hundredth of a px at cbbbd782, the commit that added
// the setting, with Compact; at the whole px they are where the 2D
// pictures taken at 816727dc, before the setting, have them:
// .superpowers/shots/task-65-{phone,desktop}-vertical-reserve-2d-after.png,
// the board's and the panel's edges read off them), the panel is a square
// deep, the gap 2 em with nothing added, and the reserve lies in one line.
test("Compact, the default Vertical Layout Style, is the 2D board as it was", async ({
  page,
}) => {
  test.setTimeout(300000);
  expect(
    await page.evaluate(() => {
      const { defaults, verticalLayoutStyle } = window.app.$store.state.ui;
      return [defaults.verticalLayoutStyle, verticalLayoutStyle];
    })
  ).toEqual(["compact", "compact"]);
  await setUI(page, "axisLabels", true);
  await setUI(page, "verticalLayoutAuto", false);
  await setUI(page, "verticalLayout", true);
  try {
    for (const [width, height, was] of [
      [
        390,
        844,
        {
          board: [41.11, 185.25, 370.5, 514.64],
          panel: [41.11, 543.45, 370.5, 598.34],
        },
      ],
      [
        1280,
        720,
        {
          board: [492.3, 130.42, 808.42, 446.55],
          panel: [492.3, 474.2, 808.42, 526.89],
        },
      ],
    ]) {
      await page.setViewportSize({ width, height });
      await loadPTN(page, MIDGAME);
      for (const small of [false, true]) {
        const label = `${width}x${height}, small coordinates ${small}`;
        await setUI(page, "axisLabelsSmall", small);
        const flat = await flatRest(page);
        const list = `${label}: ${JSON.stringify(flat)}`;
        const square = (flat.board[2] - flat.board[0]) / 6;
        expect(flat.panel[3] - flat.panel[1], list).toBeCloseTo(square, 1);
        expect(flat.panel[1] - flat.board[3], list).toBeCloseTo(
          small ? 0 : 2 * flat.em,
          1
        );
        expect(flat.frame, list).toBe("0px");
        expect(flat.top, list).toBe("");
        // One line: every stone as far down the panel
        const tops = flat.stones.flat().map((s) => (s[1] + s[3]) / 2);
        expect(tops.length, list).toBeGreaterThan(40);
        expect(Math.max(...tops) - Math.min(...tops), list).toBeLessThan(0.5);
        if (!small) {
          expect(worstOff(flat.board, was.board), list).toBeLessThan(0.02);
          expect(worstOff(flat.panel, was.panel), list).toBeLessThan(0.02);
        }
      }
    }
  } finally {
    await setUI(page, "axisLabelsSmall", true);
  }
});

// Full, from straight above: the 2D board has its squares, its panel, its
// container, its header and its coordinates' lines where the board under
// the 3D scene has them, and where the scene draws its own; its panel is
// as deep as the scene's, and each player's reserve lies in the panel
// along the line of that player's piles in the scene. With and without the
// reserve, with the large coordinates and the small, with Auto Layout
// choosing the vertical layout (the phone) and without it (the desktop's
// window, made vertical). Without the reserve the style changes nothing.
for (const [name, width, height, auto] of [
  ["a portrait phone, by Auto Layout", 390, 844, true],
  ["a desktop", 1280, 720, false],
]) {
  test(`on ${name}, Full lays the 2D board out as the 3D one from straight above`, async ({
    page,
  }) => {
    test.setTimeout(600000);
    await page.setViewportSize({ width, height });
    await setUI(page, "verticalLayoutAuto", auto);
    await setUI(page, "verticalLayout", true);
    await setUI(page, "axisLabels", true);
    const found = [];
    try {
      for (const reserve of [true, false]) {
        await setUI(page, "unplayedPieces", reserve);
        for (const small of [false, true]) {
          for (const size of reserve ? [6, 5, 8] : [6]) {
            const label = `${width}x${height} ${size}x${size}, ${
              reserve ? "with" : "without"
            } the reserve, small coordinates ${small}`;
            await setUI(page, "axisLabelsSmall", small);
            await loadPTN(
              page,
              size === 6
                ? MIDGAME
                : `[Size "${size}"]\n\n1. a1 ${"abcdefgh"[size - 1]}${size}`
            );
            await choose(page, "2d");
            await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
            await find(page, "Board");
            await setUI(page, "verticalLayoutStyle", "compact");
            const compact = await flatRest(page);
            await setUI(page, "verticalLayoutStyle", "full");
            const full = await flatRest(page);
            expect(
              await page.evaluate(() => window.app.$store.state.ui.isVertical),
              label
            ).toBe(true);
            if (!reserve) {
              // No panel: the same board in either style
              ["board", "container", "header", "letter", "number"].forEach(
                (key) =>
                  expect(
                    rectsOff(full[key], compact[key]),
                    `${label}, ${key}`
                  ).toBeLessThan(0.01)
              );
              expect(full.frame, label).toBe("0px");
              continue;
            }
            await enter3D(page);
            await setView(page, "tilt", [0, 0]);
            await atRest(page);
            const drawn = await sceneRects(page);
            const under = await page.evaluate(() => {
              const rect = (selector) => {
                const el = document.querySelector(selector);
                if (!el) return null;
                const r = el.getBoundingClientRect();
                return [r.left, r.top, r.right, r.bottom];
              };
              const { Board, BoardScene } = window.__vm;
              const L = Board.sceneLayout;
              const s = BoardScene.$el.getBoundingClientRect();
              return {
                board: rect(".board"),
                panel: rect(".unplayed-bg"),
                container: rect(".board-container"),
                letter: rect(".x-axis > div"),
                number: rect(".y-axis > div"),
                extra: Board.sceneMetrics.reserveExtra || 0,
                depth: L.panel.z1 - L.panel.z0,
                unit: L.unit,
                // Where each player's piles stand, down the page
                piles: [1, 2]
                  .map((player) => [
                    ...new Set(
                      BoardScene.pieces
                        .filter((p) => !p.square && p.color === player)
                        .map((p) => Math.round(1e4 * p.z))
                    ),
                  ])
                  .map((zs) =>
                    zs.map(
                      (z) =>
                        s.top +
                        Board.sceneMetrics.origin.y +
                        L.board.y +
                        (z / 1e4) * L.unit
                    )
                  ),
              };
            });
            found.push(
              `${label}: board ${full.board.map((v) =>
                v.toFixed(2)
              )} / ${under.board.map((v) =>
                v.toFixed(2)
              )}, panel ${full.panel.map((v) =>
                v.toFixed(2)
              )} / ${under.panel.map((v) => v.toFixed(2))} / ${drawn.panel.map(
                (v) => v.toFixed(2)
              )}, gap more ${full.frame} / ${under.extra}`
            );
            const list = found[found.length - 1];
            // Where the board under the scene is, and where the scene draws
            ["board", "panel", "container", "letter", "number"].forEach((key) =>
              expect(
                rectsOff(full[key], under[key]),
                `${list}, ${key}`
              ).toBeLessThan(0.5)
            );
            ["board", "panel", "container"].forEach((key) =>
              expect(
                worstOff(drawn[key], full[key]),
                `${list}, ${key} drawn`
              ).toBeLessThan(0.5)
            );
            // The panel as deep as the scene's, in squares
            const square = (full.board[2] - full.board[0]) / size;
            expect(under.depth, list).toBeCloseTo(1.75, 2);
            expect((full.panel[3] - full.panel[1]) / square, list).toBeCloseTo(
              1.75,
              2
            );
            // The gap: nothing more than 2 em with the panel joined to the
            // board, else what the scene's frame adds
            expect(Boolean(parseFloat(full.frame)), list).toBe(!small);
            expect(
              Math.abs(parseFloat(full.frame) - under.extra),
              list
            ).toBeLessThan(0.2);
            if (!small) {
              expect(under.extra, list).toBeGreaterThan(1);
              // (and Compact's is 2 em alone, its panel a square deep)
              expect(compact.frame, list).toBe("0px");
            }
            expect(
              (compact.panel[3] - compact.panel[1]) /
                ((compact.board[2] - compact.board[0]) / size),
              list
            ).toBeCloseTo(1, 2);
            // Each player's reserve in the panel, along its piles' line
            full.stones.forEach((stones, player) => {
              expect(stones.length, list).toBeGreaterThan(10);
              expect(under.piles[player].length, list).toBe(1);
              stones.forEach((s) => {
                expect(
                  Math.abs((s[1] + s[3]) / 2 - under.piles[player][0]),
                  `${list}, player ${player + 1}`
                ).toBeLessThan(1);
                expect(s[0], list).toBeGreaterThan(full.panel[0] - 0.5);
                expect(s[2], list).toBeLessThan(full.panel[2] + 0.5);
                expect(s[1], list).toBeGreaterThan(full.panel[1] - 0.5);
                expect(s[3], list).toBeLessThan(full.panel[3] + 0.5);
              });
            });
            await choose(page, "2d");
            await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
          }
        }
      }
    } finally {
      await setUI(page, "axisLabelsSmall", true);
    }
  });
}

// Under Full the two boards have one gap, so going into 3D and out of it
// there is nothing to hand over: the gap under the board is where it was in
// every frame, whichever board draws it (viewFrames, as the test of the
// hand-over under Compact, "the panel under the board never jumps going
// into 3D or out of it", which Compact keeps), the letters are shown all
// the while, the 2D board's reserve keeps to its panel, and the 2D board
// comes back exactly where it was.
test("under Full, going into 3D and out of it moves nothing", async ({
  page,
}) => {
  test.setTimeout(300000);
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", false);
  await setUI(page, "verticalLayoutStyle", "full");
  try {
    // (once, so that the scene's module is loaded and the view set)
    await enter3D(page);
    await setView(page, "tilt", [0, 0]);
    await atRest(page);
    await choose(page, "2d");
    await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
    const before = await flatRest(page);
    expect(parseFloat(before.frame)).toBeGreaterThan(1);
    for (const round of ["kept", "again"]) {
      for (const value of ["3d", "2d"]) {
        const label = `${round}, to ${value}`;
        const run = await viewFrames(page, [[value, null]]);
        const gaps = run.frames.map((f) => f.gap);
        const list = `${label}: ${run.frames
          .map((f) => `${f.showing ? "3D" : "2D"} ${f.gap.toFixed(2)}`)
          .join(", ")}`;
        expect(run.rested, list).toBe(true);
        expect(
          run.frames.some((f) => f.showing === (value === "3d")),
          list
        ).toBe(true);
        expect(Math.max(...gaps) - Math.min(...gaps), list).toBeLessThan(0.3);
        run.frames.forEach((f) =>
          expect(f.letters, list).toBeGreaterThan(0.99)
        );
        // No ease of the gap was begun for the 2D board to settle with
        expect(
          await page.evaluate(() => {
            const { gapSettling, gapSettleOwed, gapHeld } = window.__vm.Board;
            return [gapSettling, gapSettleOwed, gapHeld];
          }),
          list
        ).toEqual([false, false, false]);
        if (value === "3d") await atRest(page);
      }
      const after = await flatRest(page);
      ["board", "panel", "container", "letter", "number"].forEach((key) =>
        expect(
          rectsOff(after[key], before[key]),
          `${round}, ${key}`
        ).toBeLessThan(0.05)
      );
    }
  } finally {
    await setUI(page, "axisLabelsSmall", true);
  }
});

// Under Compact the 2D board lies lower than the 3D one and its panel is a
// square deep, not 1.75 (Craig, 2026-12-10: nothing pops), so going into
// 3D and out of it, at rest, the board that shows next carries on from
// where the other had it: in its first frame, the board's top, its left
// edge and its width, the panel's top and bottom edges, the gap and the
// letters are where the last frame of the other board had them (a frame's
// ease on at most), and from there each goes one way to where that board
// rests, no faster than the ease goes in the time each frame took
// (easeAllows), never past it. Coming out of 3D the scene goes all of that way
// itself, from the frame 2D is chosen, and hands over a board at rest. No program is made by the scene taking
// over. Phone (Auto Layout) and desktop (made vertical), large coordinates.
for (const [name, width, height, auto] of [
  ["a portrait phone, by Auto Layout", 390, 844, true],
  ["a desktop", 1280, 720, false],
]) {
  test(`on ${name}, under Compact, going into 3D and out of it eases the board and its panel`, async ({
    page,
  }) => {
    test.setTimeout(300000);
    await page.setViewportSize({ width, height });
    await setUI(page, "verticalLayoutAuto", auto);
    await setUI(page, "verticalLayout", true);
    await loadPTN(page, MIDGAME);
    await setUI(page, "axisLabels", true);
    await setUI(page, "axisLabelsSmall", false);
    await slowly(page);
    try {
      await enter3D(page);
      await setView(page, "tilt", [0, 0]);
      await atRest(page);
      await expect
        .poll(
          () =>
            page.evaluate(
              () => window.__vm.BoardScene.scene.stats().background
            ),
          { timeout: 60000 }
        )
        .toBe(false);
      const EASE = 300 / SLOWEST;
      for (const round of ["kept", "again"]) {
        for (const [from, act] of [
          ["3d", VIEW_2D],
          ["2d", VIEW_3D],
        ]) {
          const frames = await switchFrames(page, [[1, act]]);
          const list = `${round}, from ${from}:\n${listSwitch(frames)
            .split("\n")
            .map(
              (line, i) =>
                `${line} panel ${
                  frames[i].panel
                    ? frames[i].panel.map((v) => v.toFixed(1)).join("..")
                    : "-"
                }`
            )
            .join("\n")}`;
          const at = frames.findIndex((f) => f.view !== from);
          expect(at, list).toBeGreaterThan(0);
          const [left, after, end] = [
            frames[at - 1],
            frames[at],
            frames[frames.length - 1],
          ];
          // (out of 3D, the way starts where 2D is chosen)
          const first = from === "3d" ? 0 : at;
          const before = from === "3d" ? frames[0] : left;
          expect(end.view, list).not.toBe(from);
          const keys = {
            top: (f) => f.top,
            left: (f) => f.left,
            width: (f) => f.width,
            panelTop: (f) => f.panel[0],
            panelBottom: (f) => f.panel[1],
            gap: (f) => f.gap,
            letters: (f) => f.letters,
          };
          frames.forEach((f) => expect(f.panel, list).not.toBe(null));
          // (there is a way to go: the board lies lower in 2D (the phone)
          // or is larger (the desktop, whose window's height fits it), and
          // its panel is shallower)
          expect(
            Math.max(
              Math.abs(end.top - before.top),
              Math.abs(end.width - before.width)
            ),
            list
          ).toBeGreaterThan(5);
          expect(
            Math.abs(
              end.panel[1] - end.panel[0] - (before.panel[1] - before.panel[0])
            ),
            list
          ).toBeGreaterThan(10);
          // The takeover: where it was
          const near = from === "3d" ? 1.5 : 3;
          Object.entries(keys).forEach(([key, of]) => {
            const bar = key === "letters" ? 0.15 : key === "gap" ? 5 : near;
            expect(
              Math.abs(of(after) - of(left)),
              `${list}\n${key}`
            ).toBeLessThan(bar);
            if (from === "3d") {
              expect(
                Math.abs(of(left) - of(end)),
                `${list}\n${key}, handed over at rest`
              ).toBeLessThan(key === "letters" ? 0.01 : 0.75);
            }
          });
          // On from there, one way, to the rest, no faster than the ease
          Object.entries(keys).forEach(([key, of]) => {
            const whole = Math.abs(of(end) - of(before));
            const way = Math.sign(of(end) - of(before));
            const slack = key === "letters" ? 0.03 : 0.5;
            frames.slice(first).forEach((f, i) => {
              const label = `${list}\nframe ${first + i}, ${key}`;
              expect((of(end) - of(f)) * way, label).toBeGreaterThan(-slack);
              if (!i) return;
              const last = frames[first + i - 1];
              expect((of(f) - of(last)) * way, label).toBeGreaterThan(-slack);
              // (by the time from the frame drawn before it to when this
              // one was sampled: no less than what lay between the two)
              expect(Math.abs(of(f) - of(last)), label).toBeLessThan(
                whole * easeAllows(f.at - last.t, EASE) + slack
              );
            });
          });
          frames.forEach((f) => expect(f.letters, list).toBeGreaterThan(0.99));
          const made = frames
            .filter((f) => f.programs !== null)
            .map((f) => f.programs);
          expect(new Set(made).size, `${list}\n${made}`).toBe(1);
          if (from === "2d") await atRest(page);
        }
      }
    } finally {
      await setUI(page, "axisLabelsSmall", true);
    }
  });
}

// In 3D a toggle of the large coordinates eases the gap under the board
// with the scene's layout (Board's gapEasing, which the scene is given),
// and that ease is over when the scene's is: in no frame after the scene's
// layout has eased is the gap still taken as easing (review of Task 63,
// item 4: it stayed so till its timer, a second later).
test("in 3D the gap's ease ends with the scene's layout's", async ({
  page,
}) => {
  test.setTimeout(300000);
  await page.setViewportSize({ width: 390, height: 844 });
  await loadPTN(page, MIDGAME);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", false);
  try {
    await enter3D(page);
    await setView(page, "tilt", [0, 0]);
    await atRest(page);
    for (const small of [true, false]) {
      const run = await page.evaluate(async (small) => {
        const { Board } = window.__vm;
        const frame = () => new Promise((then) => requestAnimationFrame(then));
        await window.app.$store.dispatch("ui/SET_UI", [
          "axisLabelsSmall",
          small,
        ]);
        const states = [];
        const start = performance.now();
        // (until the scene's layout has eased, and 10 frames on)
        for (let after = 0; after < 10 && performance.now() - start < 30000; ) {
          await frame();
          states.push([Board.sceneLabelsEasing, Board.gapEasing]);
          if (!Board.sceneLabelsEasing) after++;
        }
        return states;
      }, small);
      const list = `small ${small}: ${JSON.stringify(run)}`;
      expect(
        run.some(([scene]) => scene),
        list
      ).toBe(true);
      expect(
        run.some(([, gap]) => gap),
        list
      ).toBe(true);
      run
        .filter(([scene]) => !scene)
        .forEach(([, gap]) => expect(gap, list).toBe(false));
    }
  } finally {
    await setUI(page, "axisLabelsSmall", true);
  }
});

// The 2D board frame by frame as the Vertical Layout Style is set to
// `style`, until nothing of it has moved for 20 frames: the board's place
// and width, the gap under it, the panel's depth, the container's foot,
// how much the letters show, and how far the reserve's stones reach out of
// the panel (0 where none does), each with the time its frame was drawn for
const styleFrames = (page, style) =>
  page.evaluate(async (style) => {
    const frame = () =>
      new Promise((resolve) =>
        requestAnimationFrame((time) => setTimeout(() => resolve(time), 0))
      );
    const shot = () => {
      const rect = (selector) =>
        document.querySelector(selector).getBoundingClientRect();
      const space = rect(".board-space");
      const board = rect(".board");
      const panel = rect(".unplayed-bg");
      const x = document.querySelector(".x-axis");
      return {
        top: board.top - space.top,
        left: board.left - space.left,
        width: board.width,
        gap: panel.top - board.bottom,
        depth: panel.height,
        foot: rect(".board-container").bottom - space.top,
        letters: x ? Number(getComputedStyle(x).opacity) : null,
        out: Math.max(
          0,
          ...[...document.querySelectorAll(".stone.unplayed:not(.ring)")]
            .map((el) => el.getBoundingClientRect())
            .map((s) =>
              Math.max(
                panel.top - s.top,
                s.bottom - panel.bottom,
                panel.left - s.left,
                s.right - panel.right
              )
            )
        ),
      };
    };
    const frames = [{ ...shot(), t: await frame() }];
    await window.app.$store.dispatch("ui/SET_UI", [
      "verticalLayoutStyle",
      style,
    ]);
    for (let still = 0, i = 0; i < 900 && still < 20; i++) {
      const time = await frame();
      const next = shot();
      const last = frames[frames.length - 1];
      still =
        JSON.stringify(next) === JSON.stringify({ ...last, t: undefined })
          ? still + 1
          : 0;
      next.t = time;
      frames.push(next);
    }
    return frames;
  }, style);

// Craig's binding rule, nothing pops: changing the style in 2D eases the
// board from one layout to the other. The panel's depth, the gap, the
// board's place and width and the container's foot each go one way, no
// further in a frame than the ease allows in the time that frame took
// (easeAllows), and are not there before four tenths of the ease's time;
// the letters are shown all the while, and the reserve's stones keep to
// the panel. With the board's animations off, it is there in one frame.
for (const [name, width, height] of [
  ["a portrait phone", 390, 844],
  ["a desktop", 1280, 720],
]) {
  test(`on ${name}, a change of the Vertical Layout Style eases the 2D board`, async ({
    page,
  }) => {
    test.setTimeout(300000);
    await page.setViewportSize({ width, height });
    await setUI(page, "verticalLayoutAuto", false);
    await setUI(page, "verticalLayout", true);
    await loadPTN(page, MIDGAME);
    await setUI(page, "axisLabels", true);
    await setUI(page, "axisLabelsSmall", false);
    await find(page, "Board");
    const KEYS = ["top", "left", "width", "gap", "depth", "foot"];
    const EASE = 300;
    try {
      await flatStill(page);
      const rests = {};
      for (const style of ["full", "compact", "full"]) {
        const frames = await styleFrames(page, style);
        const [start, end] = [frames[0], frames[frames.length - 1]];
        rests[style] = end;
        const list = `${name}, to ${style}\n${frames
          .map(
            (f, i) =>
              `${i} ${KEYS.map((key) => `${key} ${f[key].toFixed(1)}`).join(
                " "
              )} letters ${f.letters} out ${f.out.toFixed(1)} +${Math.round(
                f.t - frames[0].t
              )} ms`
          )
          .join("\n")}`;
        // (the panel is three quarters of a square deeper with Full, and
        // the gap taller)
        const square = end.width / 6;
        expect(end.depth / square, list).toBeCloseTo(
          style === "full" ? 1.75 : 1,
          2
        );
        expect(
          (end.depth - start.depth) * (style === "full" ? 1 : -1),
          list
        ).toBeGreaterThan(0.5 * square);
        expect(
          (end.gap - start.gap) * (style === "full" ? 1 : -1),
          list
        ).toBeGreaterThan(1);
        const moved = frames.findIndex((f) =>
          KEYS.some((key) => Math.abs(f[key] - start[key]) > 0.01)
        );
        expect(moved, list).toBeGreaterThan(0);
        KEYS.forEach((key) => {
          const way = end[key] - start[key];
          frames.forEach((f, i) => {
            if (!i) return;
            const last = frames[i - 1];
            const label = `${list}\nframe ${i}, ${key}`;
            // One way
            expect(
              (f[key] - last[key]) * Math.sign(way),
              label
            ).toBeGreaterThan(-0.5);
            // No further than the ease goes in the time the frame took
            expect(Math.abs(f[key] - last[key]), label).toBeLessThan(
              Math.abs(way) * easeAllows(f.t - last.t, EASE) + 0.75
            );
          });
        });
        // Not there before four tenths of the ease's time have gone by
        const there = frames.find((f) => Math.abs(f.depth - end.depth) <= 0.5);
        expect(there.t - frames[moved - 1].t, list).toBeGreaterThan(0.4 * EASE);
        frames.forEach((f, i) => {
          expect(f.letters, `${list}\nframe ${i}`).toBeGreaterThan(0.99);
          expect(f.out, `${list}\nframe ${i}`).toBeLessThan(1.5);
        });
      }
      // With the board's animations off: there in the frame after
      await setUI(page, "animateBoard", false);
      for (const style of ["compact", "full"]) {
        const frames = await styleFrames(page, style);
        const list = `${name}, to ${style}, animations off\n${JSON.stringify(
          frames.slice(0, 4)
        )}`;
        KEYS.forEach((key) =>
          expect(
            Math.abs(frames[1][key] - rests[style][key]),
            `${list}, ${key}`
          ).toBeLessThan(0.5)
        );
      }
    } finally {
      await setUI(page, "animateBoard", true);
      await setUI(page, "axisLabelsSmall", true);
    }
  });
}

// The 2D (or 2.5D) board as laid out, whatever the 2.5D board's transform:
// the square's size, the gap between the board and the panel and the
// panel's depth (the container's grid's, to the fraction of a px), and the
// board's top in the space (to the px); the board's and the panel's edges
// as seen on the page; and how far on its ease the tilt's transition is
// (a transition of the container's transform that changes it), or null
// with none running
const laidOut = () => {
  const container = document.querySelector(".board-container");
  const style = getComputedStyle(container);
  const px = (value) => value.split(/\s+/).map(parseFloat);
  const rows = px(style.gridTemplateRows);
  const cols = px(style.gridTemplateColumns);
  const seen = document.querySelector(".board").getBoundingClientRect();
  const panel = document.querySelector(".unplayed-bg").getBoundingClientRect();
  const tilt = container.getAnimations().find((a) => {
    if (a.transitionProperty !== "transform") return false;
    const keys = a.effect.getKeyframes();
    return keys[0].transform !== keys[keys.length - 1].transform;
  });
  return {
    tilt: tilt ? tilt.effect.getComputedTiming().progress : null,
    square: cols[1] / window.app.$store.state.game.config.size,
    gap: rows[3],
    depth: rows[4],
    top: container.offsetTop + rows[0] + rows[1],
    boardTop: seen.top,
    boardBottom: seen.bottom,
    panelTop: panel.top,
    panelBottom: panel.bottom,
  };
};

// The board laid out, frame by frame, as the view is set to `view` (once
// no tilt runs), until nothing of it has moved for 20 frames, each with the
// time its frame was drawn for
const viewLayoutFrames = (page, view) =>
  page.evaluate(
    async ([view, laidOut]) => {
      const shot = new Function(`return (${laidOut})()`);
      const frame = () =>
        new Promise((resolve) =>
          requestAnimationFrame((time) => setTimeout(() => resolve(time), 0))
        );
      for (let i = 0; i < 300 && shot().tilt !== null; i++) await frame();
      const frames = [{ ...shot(), t: await frame() }];
      const r = window.app.$settingsRegistry;
      r.setValue(window.app.$store.dispatch, r.byId("ui:board3D"), view);
      for (let still = 0, i = 0; i < 900 && still < 20; i++) {
        const time = await frame();
        const next = shot();
        const last = frames[frames.length - 1];
        still =
          JSON.stringify(next) === JSON.stringify({ ...last, t: undefined })
            ? still + 1
            : 0;
        next.t = time;
        frames.push(next);
      }
      return frames;
    },
    [view, laidOut.toString()]
  );

// Craig, 2026-12-10: the 2.5D View has the whole of Full's layout, "2.5d's
// gap should be the same as 3d's and 2d's in full mode": in 2.5D, whichever
// Vertical Layout Style is chosen, the gap between the board and the panel
// and the panel's depth are 2D Full's, in squares. 2D Full is taken going
// back from 2.5D with Full chosen there, which changes nothing in 2.5D, so
// that no ease of the style has just run (one leaves the board a
// fiftieth of a px off the size the 2.5D board and a 2D board laid out
// afresh have). With the large coordinates and the small, on a phone
// (Auto Layout) and on a desktop (made vertical).
for (const [name, width, height, auto] of [
  ["a portrait phone, by Auto Layout", 390, 844, true],
  ["a desktop", 1280, 720, false],
]) {
  test(`on ${name}, the 2.5D board's gap is 2D Full's, in squares`, async ({
    page,
  }) => {
    test.setTimeout(300000);
    await page.setViewportSize({ width, height });
    await setUI(page, "verticalLayoutAuto", auto);
    await setUI(page, "verticalLayout", true);
    await setUI(page, "axisLabels", true);
    await loadPTN(page, MIDGAME);
    await find(page, "Board");
    const found = [];
    const faults = [];
    try {
      for (const small of [false, true]) {
        await setUI(page, "axisLabelsSmall", small);
        for (const style of ["compact", "full"]) {
          await choose(page, "2d");
          await setUI(page, "verticalLayoutStyle", style);
          await choose(page, "2.5d");
          await flatStill(page);
          const tilted = await page.evaluate(laidOut);
          await setUI(page, "verticalLayoutStyle", "full");
          await choose(page, "2d");
          await flatStill(page);
          const full = await page.evaluate(laidOut);
          const label = `${width}x${height}, small coordinates ${small}, ${style}`;
          found.push(
            `${label}: 2D Full gap ${full.gap.toFixed(
              2
            )} depth ${full.depth.toFixed(2)} square ${full.square.toFixed(
              2
            )}; 2.5D gap ${tilted.gap.toFixed(2)} depth ${tilted.depth.toFixed(
              2
            )} square ${tilted.square.toFixed(2)}`
          );
          if (!small && !(full.gap > full.square / 2)) faults.push(label);
          // In squares, to a tenth of a px on 2D Full's board
          ["gap", "depth"].forEach((key) => {
            const off =
              Math.abs(tilted[key] / tilted.square - full[key] / full.square) *
              full.square;
            if (!(off < 0.1)) faults.push(`${label}: ${key} ${off}`);
          });
        }
      }
      expect(faults, found.join("\n")).toEqual([]);
    } finally {
      await choose(page, "2d");
      await setUI(page, "axisLabelsSmall", true);
    }
  });
}

// Going between 2D Full and 2.5D tilts the board, and moves neither the gap
// nor the panel: the board as laid out (its top, the gap and the panel's
// depth) is where it was in every frame. What is seen moves only while the
// tilt's transitions run: before, as it was, and after, where it rests;
// they run over four tenths of the ease's time at least. (The edges on the
// page are not judged by easeAllows: a tilt moves them far from in step
// with its ease.) Under Compact, the board's layout eases into 2.5D's
// (Full's) and back as the tilt does, one way, no further in a frame than
// the ease goes in the time that frame took (easeAllows), and not there
// before four tenths of its time. Large coordinates.
for (const [name, width, height, auto] of [
  ["a portrait phone, by Auto Layout", 390, 844, true],
  ["a desktop", 1280, 720, false],
]) {
  test(`on ${name}, going into 2.5D and out of it eases, with no step`, async ({
    page,
  }) => {
    test.setTimeout(300000);
    await page.setViewportSize({ width, height });
    await setUI(page, "verticalLayoutAuto", auto);
    await setUI(page, "verticalLayout", true);
    await setUI(page, "axisLabels", true);
    await setUI(page, "axisLabelsSmall", false);
    await loadPTN(page, MIDGAME);
    await find(page, "Board");
    const LAID = ["top", "gap", "depth"];
    const SEEN = ["boardTop", "boardBottom", "panelTop", "panelBottom"];
    const EASE = 300;
    try {
      for (const style of ["full", "compact"]) {
        await choose(page, "2d");
        await setUI(page, "verticalLayoutStyle", style);
        await flatStill(page);
        for (const view of ["2.5d", "2d", "2.5d", "2d"]) {
          const frames = await viewLayoutFrames(page, view);
          const [start, end] = [frames[0], frames[frames.length - 1]];
          const list = `${name}, ${style}, to ${view}\n${frames
            .map(
              (f, i) =>
                `${i} ${[...LAID, ...SEEN]
                  .map((key) => `${key} ${f[key].toFixed(1)}`)
                  .join(" ")} tilt ${
                  f.tilt === null ? "-" : f.tilt.toFixed(3)
                } +${Math.round(f.t - frames[0].t)} ms`
            )
            .join("\n")}`;
          expect(frames.length, list).toBeLessThan(900);
          // The layout: under Full, where it was; under Compact, easing one
          // way to where it rests
          LAID.forEach((key) => {
            const values = frames.map((f) => f[key]);
            const range = Math.max(...values) - Math.min(...values);
            if (style === "full") {
              expect(range, `${list}\n${key}`).toBeLessThan(
                key === "top" ? 1.01 : 0.3
              );
              return;
            }
            const way = end[key] - start[key];
            expect(Math.abs(way), `${list}\n${key}`).toBeGreaterThan(2);
            frames.forEach((f, i) => {
              if (!i) return;
              const last = frames[i - 1];
              const label = `${list}\nframe ${i}, ${key}`;
              expect(
                (f[key] - last[key]) * Math.sign(way),
                label
              ).toBeGreaterThan(-0.5);
              // (the board's top laid out is to the px)
              expect(Math.abs(f[key] - last[key]), label).toBeLessThan(
                Math.abs(way) * easeAllows(f.t - last.t, EASE) +
                  (key === "top" ? 1 : 0.25)
              );
            });
            // (not there before four tenths of the ease's time)
            const moved = frames.findIndex(
              (f) => Math.abs(f[key] - start[key]) > 0.01
            );
            const there = frames.find(
              (f) => Math.abs(f[key] - end[key]) <= 0.5
            );
            expect(
              there.t - frames[moved - 1].t,
              `${list}\n${key}`
            ).toBeGreaterThan(0.4 * EASE);
          });
          // The tilt eases: its transitions (the tilt's, then the 2.5D
          // board's fit to the space) run for more than four tenths of the
          // ease's time. (Their progress is the browser's own, sampled out
          // of step with the frames' times, so it is not judged frame by
          // frame.)
          const running = frames
            .map((f, i) => (f.tilt === null ? -1 : i))
            .filter((i) => i >= 0);
          expect(running.length, list).toBeGreaterThan(1);
          const [first, last] = [running[0], running[running.length - 1]];
          expect(frames[last].t - frames[first].t, list).toBeGreaterThan(
            0.4 * EASE
          );
          // What is seen moves with it only
          frames.forEach((f, i) => {
            if (i >= first && i <= last) return;
            const rest = i < first ? start : end;
            SEEN.forEach((key) =>
              expect(
                Math.abs(f[key] - rest[key]),
                `${list}\nframe ${i}, ${key}`
              ).toBeLessThan(0.5)
            );
          });
        }
      }
    } finally {
      await choose(page, "2d");
      await setUI(page, "axisLabelsSmall", true);
    }
  });
}

// Craig, 2026-12-10 (I-3): in 3D the rank numbers are centred in their band
// on the frame, from its outer edge to the squares, in every case: as much
// frame outside the widest number's line box as between it and the squares,
// to half a px. On a portrait phone at 8x8 (Auto Layout), where the band is
// about a px short of even, and on a desktop at 6x6, vertical and not.
for (const [name, width, height, size, layouts] of [
  ["a portrait phone, 8x8", 390, 844, 8, [null]],
  ["a desktop, 6x6", 1280, 720, 6, [true, false]],
]) {
  test(`on ${name}, the 3D rank numbers are centred in their band`, async ({
    page,
  }) => {
    test.setTimeout(300000);
    await page.setViewportSize({ width, height });
    await setUI(page, "axisLabels", true);
    await setUI(page, "axisLabelsSmall", false);
    const found = [];
    try {
      for (const vertical of layouts) {
        await setUI(page, "verticalLayoutAuto", vertical === null);
        if (vertical !== null) await setUI(page, "verticalLayout", vertical);
        await loadPTN(page, `[Size "${size}"]\n\n1. a1 b2`);
        await enter3D(page);
        await setView(page, "tilt", [0, 0]);
        await atRest(page);
        const band = await page.evaluate(async (size) => {
          const { layout } = await window.app.$scene3d();
          const { Board } = window.__vm;
          const L = Board.sceneLayout;
          const m = Board.sceneMetrics;
          const numbers = layout
            .frameLabels(L, m, layout.axisLabels({ size, transform: [0, 0] }))
            .filter((label) => /\d/.test(label.text));
          const x = numbers[0].x;
          return {
            vertical: window.app.$store.state.ui.isVertical,
            count: numbers.length,
            same: numbers.every((label) => label.x === x),
            outside: (x - L.frame.x0) * L.unit,
            inside: (L.hole.x0 - x) * L.unit - m.rankWidth,
          };
        }, size);
        const label = `${name}, ${
          band.vertical ? "vertical" : "horizontal"
        }: outside ${band.outside.toFixed(2)} px, inside ${band.inside.toFixed(
          2
        )} px`;
        found.push(label);
        expect(band.vertical, label).toBe(vertical !== false);
        expect(band.count, label).toBe(size);
        expect(band.same, label).toBe(true);
        expect(band.outside, label).toBeGreaterThan(0);
        expect(
          Math.abs(band.outside - band.inside),
          found.join("\n")
        ).toBeLessThan(0.5);
        await choose(page, "2d");
        await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
      }
    } finally {
      await setUI(page, "axisLabelsSmall", true);
    }
  });
}
