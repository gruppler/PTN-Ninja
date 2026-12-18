// @ts-check
// Annotating on the 3D board: the drawn arrows, drawn as the suggestions'
// arrows are (scene3d/suggestions.js) minus their pickup's head and counts,
// the highlights, the drag that draws an arrow in Arrows, and the
// Highlighter's drag that paints squares.
const { test, expect, openApp, loadPTN } = require("./helpers");
const {
  setUI,
  resetView3D,
  useWebGLArgs,
  hasWebGL,
  choose,
  find,
  showing,
  sceneQuality,
  sceneAtRest,
  colorMatches,
  rgbOf,
} = require("./scene-helpers");
const { seedSuggestions, STACKS_PTN } = require("./analysis-helpers");

useWebGLArgs(test);
test.describe.configure({ timeout: 120000 });

test.beforeEach(async ({ page }) => {
  await openApp(page); // in 2D
  test.skip(!(await hasWebGL(page)), "no WebGL here");
  await resetView3D(page);
  await setUI(page, "board3DRotation", "tilt");
  await setUI(page, "showPTN", false);
});

test.afterEach(async ({ page }) => {
  await page.evaluate(async () => {
    const { dispatch, state } = window.app.$store;
    await dispatch("ui/SET_UI", ["arrowOpacity", 75]);
    await dispatch("ui/SET_UI", ["highlighterColor", ""]);
    await dispatch("ui/SET_UI", ["arrowColor", ""]);
    if (state.game.highlighterEnabled || state.game.arrowsEnabled) {
      await dispatch("game/SET_ANNOTATION_MODE", null);
    }
  });
  await setUI(page, "board3D", false);
});

const RED = "#ff0000";
// The scene's id for the drawn arrow from one square to another; its key
// is that, then what it looks like after a "#"
const KEY = (from, to) => `annotation:${from}>${to}`;
const idOf = (key) => key.split("#")[0];

// Into 3D at `tier`, at rest, seen from `rotation` (straight above: [0, 0])
const enter3D = async (page, tier = "high", rotation = [0, 0]) => {
  await sceneQuality(page, { tier });
  await choose(page, "3d");
  await expect(showing(page)).toHaveCount(1, { timeout: 60000 });
  await find(page, "Board");
  await find(page, "BoardScene");
  await expect
    .poll(() => page.evaluate(() => Boolean(window.__vm.BoardScene.scene)), {
      timeout: 60000,
    })
    .toBe(true);
  // The loading overlay, as it fades out, takes the pointer's events
  await expect(page.locator(".q-loading")).toHaveCount(0, { timeout: 30000 });
  await page.evaluate(async (rotation) => {
    window.__vm.Board.boardRotation = rotation;
    await window.app.$store.dispatch("ui/SET_UI", ["boardRotation", rotation]);
  }, rotation);
  await sceneAtRest(page);
};

// Arrows on (or off)
const annotate = (page, on = true) =>
  page.evaluate(
    (on) => window.app.$store.dispatch("game/SET_ARROWS_ENABLED", on),
    on
  );

// Sets the position's arrows: [[from, to, color?], ...]
const setArrows = (page, arrows, squares = {}) =>
  page.evaluate(
    ({ arrows, squares }) =>
      window.app.$store.dispatch("game/SET_POSITION_ANNOTATIONS", {
        squares,
        arrows: arrows.map(([from, to, color]) => ({ from, to, color })),
      }),
    { arrows, squares }
  );

// What the scene holds of its arrows and suggestions: the shapes last
// given, each one's opacity now and where it is going, whether shapes given
// wait for the next frame, how many it draws, and the programs made so far
const drawn = (page) =>
  page.evaluate(() => {
    const { scene } = window.__vm.BoardScene;
    const shot = scene.snapshot();
    const stats = scene.stats();
    return JSON.parse(
      JSON.stringify({
        shapes: shot.suggestions,
        state: shot.suggestionState,
        waiting: shot.suggestionsWaiting,
        count: stats.suggestions,
        programs: stats.programs,
        calls: stats.calls + (stats.frontCalls || 0),
      })
    );
  });

// Once every one is where it is going, none waiting
const settled = async (page) => {
  let shown = null;
  await expect
    .poll(
      async () => {
        shown = await drawn(page);
        return (
          !shown.waiting &&
          shown.state.every(({ opacity, target }) => opacity === target)
        );
      },
      { timeout: 30000 }
    )
    .toBe(true);
  return shown;
};

// The ids of what the scene holds
const idsOf = (state) => state.map((s) => idOf(s.key));

// The drawn arrow `id`'s shape, once settled with it shown
const arrowShape = async (page, id) => {
  await expect.poll(async () => idsOf((await drawn(page)).state)).toContain(id);
  const { shapes, state } = await settled(page);
  return {
    shape: shapes.arrows.find((arrow) => idOf(arrow.key) === id),
    state: state.find((s) => idOf(s.key) === id),
  };
};

// Records, every frame, each drawn arrow's id and opacity in the scene,
// until `recorded` returns them: [[{ id, opacity }]]
const record = (page) =>
  page.evaluate(() => {
    window.__frames = [];
    window.__recording = true;
    const frame = () => {
      const { suggestionState } = window.__vm.BoardScene.scene.snapshot();
      window.__frames.push(
        suggestionState.map((s) => ({
          id: s.key.split("#")[0],
          opacity: s.opacity,
        }))
      );
      if (window.__recording) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
const recorded = (page) =>
  page.evaluate(() => {
    window.__recording = false;
    return window.__frames;
  });
// Whether an opacity is between none and `full`, as a fade's is
const fading = (opacity, full = 0.75) =>
  opacity > 0.01 && opacity < full - 0.01;
// A frame apart
const frame = (page) =>
  page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));

// Where a point of the board's space is drawn, on the page
const onPage = (page, point) =>
  page.evaluate(async (point) => {
    const { camera } = await window.app.$scene3d();
    const { BoardScene } = window.__vm;
    const rect = BoardScene.$el.getBoundingClientRect();
    const [x, y] = camera.project(BoardScene.camera, [
      point.x,
      point.y,
      point.z,
    ]);
    return { x: rect.left + x, y: rect.top + y };
  }, point);

// The middle of a square's top, as the scene draws it
const squareTop = (page, coord) =>
  page.evaluate(async (coord) => {
    const { dimensions } = await window.app.$scene3d();
    const shot = window.__vm.BoardScene.scene.snapshot();
    const square = shot.squares.find((s) => s.coord === coord);
    let top = 0;
    shot.pieces
      .filter((p) => p.square === coord)
      .forEach(
        (p) => (top = Math.max(top, p.y + dimensions.PIECE_HEIGHT[p.kind]))
      );
    return { x: square.x, y: top, z: square.z };
  }, coord);

// The colour shown at a point of the board's space: the front canvas over
// the scene's
const shownAt = (page, point) =>
  page.evaluate(async (point) => {
    const { camera } = await window.app.$scene3d();
    const { scene, camera: cam } = window.__vm.BoardScene;
    const front = window.__vm.BoardScene.front();
    const ratio = front.width / front.getBoundingClientRect().width;
    const [x, y] = camera.project(cam, [point.x, point.y, point.z]);
    const back = scene.readPixel(x, y);
    const f = front
      .getContext("2d")
      .getImageData(Math.floor(x * ratio), Math.floor(y * ratio), 1, 1).data;
    const a = f[3] / 255;
    return [0, 1, 2].map((c) => Math.round(f[c] * a + back[c] * (1 - a)));
  }, point);

const arcMiddle = (page, arc, t = 0.5) =>
  page.evaluate(
    async ({ arc, t }) => {
      const { suggestionShapes } = await window.app.$scene3d();
      return suggestionShapes.arcAt(arc, t);
    },
    { arc, t }
  );

const store = (page) =>
  page.evaluate(() => {
    const { state, getters } = window.app.$store;
    const annotations = getters["game/positionAnnotations"];
    return {
      ply: state.game.position.plyID,
      highlighted: Object.keys(annotations.squares).sort(),
      arrows: annotations.arrows.map(({ from, to }) => from + ">" + to),
      rotation: [...state.ui.boardRotation],
    };
  });

test("an arrow drawn in 2D lies where the 2D arrow does, seen from above", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1200 });
  await loadPTN(page, STACKS_PTN);
  await annotate(page);
  await setArrows(page, [["e3", "b3", RED]]);
  // In 2D: where its line starts and its head's tip is, on the page
  await expect(
    page.locator("svg.annotation-overlay line").first()
  ).toBeAttached();
  const flat = await page.evaluate(() => {
    const size = window.app.$store.state.game.config.size;
    const board = document.querySelector(".board").getBoundingClientRect();
    const svg = document.querySelector("svg.annotation-overlay");
    const line = svg.querySelector("line");
    const head = svg.querySelector("polygon");
    const at = (x, y) => [
      board.left + (Number(x) / size) * board.width,
      board.top + (Number(y) / size) * board.height,
    ];
    const [tipX, tipY] = head.getAttribute("points").split(/[\s,]+/);
    return {
      square: board.width / size,
      start: at(line.getAttribute("x1"), line.getAttribute("y1")),
      tip: at(tipX, tipY),
    };
  });
  await enter3D(page, "high", [0, 0]);
  const { shape, state } = await arrowShape(page, KEY("e3", "b3"));
  // Its opacity the setting's, with no pickup head and no counts
  expect(state.opacity).toBeCloseTo(0.75, 6);
  expect(shape.tail).toBe(null);
  expect(shape.badges).toEqual([]);
  // Over each square's stack it passes, as a suggestion's
  expect(shape.arcs.length).toBe(3);
  const start = await onPage(page, shape.arcs[0].from);
  const tip = await onPage(page, shape.head.tip);
  const apart = (a, b) => Math.hypot(a.x - b[0], a.y - b[1]) / flat.square;
  expect(apart(start, flat.start), "start").toBeLessThan(0.1);
  expect(apart(tip, flat.tip), "tip").toBeLessThan(0.1);
  // In its own colour
  await setUI(page, "arrowOpacity", 100);
  await settled(page);
  const middle = await arcMiddle(page, shape.arcs[1]);
  const shown = await shownAt(page, middle);
  expect(colorMatches(shown, rgbOf(RED)), `${shown}`).toBe(true);
});

test("a drag in Arrows draws an arrow, previewed as it goes", async ({
  page,
}) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await enter3D(page, "low", [0, 0.65]);
  await annotate(page);
  const before = await store(page);
  const [a3, b5] = [
    await onPage(page, await squareTop(page, "a3")),
    await onPage(page, await squareTop(page, "b5")),
  ];
  await page.mouse.move(a3.x, a3.y);
  await page.mouse.down();
  // Leaning toward the file: b5 snaps to a5
  await page.mouse.move(b5.x, b5.y, { steps: 8 });
  // Shown before it is let go, and not yet saved
  await expect
    .poll(async () => idsOf((await drawn(page)).state))
    .toEqual([KEY("a3", "a5")]);
  expect((await store(page)).arrows).toEqual([]);
  // Let go: the same arrow, kept as it was in every frame, not faded out
  // and in again
  await record(page);
  await page.mouse.up();
  await expect.poll(async () => (await store(page)).arrows).toEqual(["a3>a5"]);
  await settled(page);
  await frame(page);
  const frames = await recorded(page);
  expect(frames.length).toBeGreaterThan(1);
  frames.forEach((shown, i) => {
    expect(shown.length, `frame ${i}`).toBe(1);
    expect(shown[0].id, `frame ${i}`).toBe(KEY("a3", "a5"));
    expect(shown[0].opacity, `frame ${i}`).toBeCloseTo(0.75, 6);
  });
  const after = await store(page);
  // The view did not turn, and nothing was played
  expect(after.rotation).toEqual(before.rotation);
  expect(after.ply).toBe(before.ply);
});

test("the arrow being drawn follows the pointer at once", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await enter3D(page, "low", [0, 0]);
  await annotate(page);
  const at = async (coord) => onPage(page, await squareTop(page, coord));
  const [b2, b3, b4, b5] = [
    await at("b2"),
    await at("b3"),
    await at("b4"),
    await at("b5"),
  ];
  await page.mouse.move(b2.x, b2.y);
  await page.mouse.down();
  await record(page);
  // Up the file, a square every few frames, as a quick hand
  for (const p of [b3, b4, b5]) {
    await page.mouse.move(p.x, p.y, { steps: 2 });
    await frame(page);
    await frame(page);
  }
  await expect
    .poll(async () => idsOf((await drawn(page)).state))
    .toEqual([KEY("b2", "b5")]);
  await frame(page);
  // Given up (the right button pressed too): gone at once
  await page.mouse.down({ button: "right" });
  await expect.poll(async () => (await drawn(page)).state).toEqual([]);
  await frame(page);
  const frames = await recorded(page);
  await page.mouse.up({ button: "right" });
  await page.mouse.up();
  // In every frame, the one arrow where the pointer is, whole: none fading
  // in, and none left behind fading out
  const seen = new Set();
  frames.forEach((shown, i) => {
    expect(shown.length, `frame ${i}: ${JSON.stringify(shown)}`).toBeLessThan(
      2
    );
    shown.forEach(({ id, opacity }) => {
      seen.add(id);
      expect(opacity, `frame ${i}: ${id}`).toBeCloseTo(0.75, 6);
    });
  });
  expect(seen.has(KEY("b2", "b5"))).toBe(true);
  expect((await store(page)).arrows).toEqual([]);
});

test("drawing an arrow again dims it while drawn over, then takes it away at once", async ({
  page,
}) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await enter3D(page, "low", [0, 0]);
  // Drawing in red
  await setUI(page, "arrowColor", RED);
  await annotate(page);
  await setArrows(page, [["b2", "b5", RED]]);
  await arrowShape(page, KEY("b2", "b5"));
  const [b2, b5] = [
    await onPage(page, await squareTop(page, "b2")),
    await onPage(page, await squareTop(page, "b5")),
  ];
  await record(page);
  await page.mouse.move(b2.x, b2.y);
  await page.mouse.down();
  await page.mouse.move(b5.x, b5.y, { steps: 4 });
  // Drawn over, the one arrow there is the saved one, dimmed
  const dimmed = 0.75 * 0.35;
  await expect
    .poll(async () =>
      (await drawn(page)).state
        .filter((s) => idOf(s.key) === KEY("b2", "b5"))
        .map((s) => Math.round(s.opacity * 1000) / 1000)
    )
    .toEqual([Math.round(dimmed * 1000) / 1000]);
  await frame(page);
  await page.mouse.up();
  await expect.poll(async () => (await store(page)).arrows).toEqual([]);
  await expect.poll(async () => (await drawn(page)).state).toEqual([]);
  const frames = await recorded(page);
  // On the way to b5 the arrow being drawn may move the saved one aside, as
  // any arrow beside it does. From the frame it is dimmed it stays so, then,
  // let go, is gone at once: never fading out
  const ours = frames.map((shown) =>
    shown.filter(({ id }) => id === KEY("b2", "b5")).map((s) => s.opacity)
  );
  const first = ours.findIndex(
    (seen) => seen.length === 1 && Math.abs(seen[0] - dimmed) < 1e-6
  );
  expect(first, JSON.stringify(ours)).toBeGreaterThanOrEqual(0);
  const after = ours.slice(first);
  const gone = after.findIndex((seen) => !seen.length);
  expect(gone, JSON.stringify(after)).toBeGreaterThan(0);
  after.forEach((seen, i) =>
    expect(seen, `frame ${first + i}`).toEqual(
      i < gone ? [expect.closeTo(dimmed, 6)] : []
    )
  );
});

test("an arrow drawn over and left comes back whole at once", async ({
  page,
}) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await enter3D(page, "low", [0, 0]);
  await setUI(page, "arrowColor", RED);
  await annotate(page);
  await setArrows(page, [["b2", "b5", RED]]);
  await arrowShape(page, KEY("b2", "b5"));
  const at = async (coord) => onPage(page, await squareTop(page, coord));
  const [b2, b4, b5] = [await at("b2"), await at("b4"), await at("b5")];
  await page.mouse.move(b2.x, b2.y);
  await page.mouse.down();
  await page.mouse.move(b5.x, b5.y, { steps: 4 });
  const opacityOf = async (id) =>
    (await drawn(page)).state
      .filter((s) => idOf(s.key) === id)
      .map((s) => Math.round(s.opacity * 1000) / 1000);
  await expect
    .poll(() => opacityOf(KEY("b2", "b5")))
    .toEqual([Math.round(0.75 * 0.35 * 1000) / 1000]);
  await record(page);
  // Off it, to b4: the saved one whole again, beside the one being drawn
  await page.mouse.move(b4.x, b4.y, { steps: 2 });
  await expect.poll(() => opacityOf(KEY("b2", "b4"))).toEqual([0.75]);
  await frame(page);
  const frames = await recorded(page);
  frames.forEach((shown, i) =>
    shown
      .filter(({ id }) => id === KEY("b2", "b5"))
      .forEach(({ opacity }) =>
        expect(
          Math.abs(opacity - 0.75) < 1e-6 ||
            Math.abs(opacity - 0.75 * 0.35) < 1e-6,
          `frame ${i}: ${opacity}`
        ).toBe(true)
      )
  );
  expect(await opacityOf(KEY("b2", "b5"))).toEqual([0.75]);
  // Let go there, both are saved
  await page.mouse.up();
  await expect
    .poll(async () => (await store(page)).arrows.sort())
    .toEqual(["b2>b4", "b2>b5"]);
});

test("where two arrows cross, the newer lies over the older", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1200 });
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await enter3D(page, "high", [0, 0]);
  await setUI(page, "arrowOpacity", 100);
  await annotate(page);
  const GREEN = "#00ff00";
  // b1 up to b4, then a2 across to d2: they cross over b2
  await setArrows(page, [
    ["b1", "b4", RED],
    ["a2", "d2", GREEN],
  ]);
  const { shape } = await arrowShape(page, KEY("b1", "b4"));
  // (b2 is where its first arc ends)
  const point = shape.arcs[0].to;
  const shown = await shownAt(page, point);
  expect(colorMatches(shown, rgbOf(GREEN)), `${shown}`).toBe(true);
  // And the other way round, once the order is
  await setArrows(page, [
    ["a2", "d2", GREEN],
    ["b1", "b4", RED],
  ]);
  await settled(page);
  await sceneAtRest(page);
  const swapped = await shownAt(page, point);
  expect(colorMatches(swapped, rgbOf(RED)), `${swapped}`).toBe(true);
});

test("an arrow's colour change fades, and keeps the colour's alpha", async ({
  page,
}) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await enter3D(page, "low");
  await setUI(page, "arrowOpacity", 100);
  await annotate(page);
  await setArrows(page, [["b2", "b5", RED]]);
  expect((await arrowShape(page, KEY("b2", "b5"))).state.opacity).toBe(1);
  await record(page);
  await setArrows(page, [["b2", "b5", "#00ff0080"]]);
  await expect.poll(async () => (await settled(page)).state.length).toBe(1);
  await frame(page);
  const frames = await recorded(page);
  // The red one fading out as the green one fades in
  expect(
    frames.some(
      (shown) =>
        shown.length === 2 && shown.every(({ opacity }) => fading(opacity, 1))
    ),
    JSON.stringify(frames)
  ).toBe(true);
  // At half its strength: its colour's alpha
  const { state, shape } = await arrowShape(page, KEY("b2", "b5"));
  expect(shape.fill).toBe("#00ff0080");
  expect(state.opacity).toBeCloseTo(128 / 255, 6);
});

test("a click highlights its square in 3D", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await enter3D(page, "low", [0, 0.65]);
  await annotate(page);
  // The colour chosen, as the store keeps it (lower case hex)
  const color = await page.evaluate(() =>
    (
      window.app.$store.state.ui.arrowColor ||
      window.app.$store.state.ui.theme.colors.primary
    )
      .slice(0, 7)
      .toLowerCase()
  );
  const b3 = await onPage(page, await squareTop(page, "b3"));
  await page.mouse.move(b3.x, b3.y);
  await page.mouse.down();
  await page.mouse.up();
  await expect
    .poll(async () => (await store(page)).highlighted)
    .toEqual(["b3"]);
  const saved = await page.evaluate(
    () => window.app.$store.getters["game/positionAnnotations"].squares.b3
  );
  expect(saved.slice(0, 7)).toBe(color);
  // On the 3D board's square, in that colour
  await expect
    .poll(() =>
      page.evaluate(() => {
        const marks = window.__vm.BoardScene.squareMarks.b3;
        return marks && marks.highlighter && marks.highlighter.color;
      })
    )
    .toBe(saved);
  // No arrow
  expect((await drawn(page)).state).toEqual([]);
});

test("a Highlighter drag paints each square it passes in 3D", async ({
  page,
}) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await enter3D(page, "low", [0, 0.65]);
  await setUI(page, "highlighterColor", RED);
  await page.evaluate(() =>
    window.app.$store.dispatch("game/SET_HIGHLIGHTER_ENABLED", true)
  );
  const before = await store(page);
  const at = async (coord) => onPage(page, await squareTop(page, coord));
  const [b2, b5, e5] = [await at("b2"), await at("b5"), await at("e5")];
  await page.mouse.move(b2.x, b2.y);
  await page.mouse.down();
  // Up the file and along the rank
  await page.mouse.move(b5.x, b5.y, { steps: 6 });
  await page.mouse.move(e5.x, e5.y, { steps: 6 });
  // Painted as it goes, before it is let go
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(
          window.app.$store.getters["game/visibleHighlighterSquares"]
        ).sort()
      )
    )
    .toEqual(["b2", "b3", "b4", "b5", "c5", "d5", "e5"]);
  await page.mouse.up();
  await expect
    .poll(async () => (await store(page)).highlighted)
    .toEqual(["b2", "b3", "b4", "b5", "c5", "d5", "e5"]);
  // On the 3D board's squares, in red; no arrow drawn, nothing played and
  // the view not turned
  await expect
    .poll(() =>
      page.evaluate(() => {
        const marks = window.__vm.BoardScene.squareMarks.c5;
        return marks && marks.highlighter && marks.highlighter.color;
      })
    )
    .toBe(RED);
  const after = await store(page);
  expect(after.arrows).toEqual([]);
  expect((await drawn(page)).state).toEqual([]);
  expect(after.ply).toBe(before.ply);
  expect(after.rotation).toEqual(before.rotation);
});

test("the C key clears the arrows in 3D", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await enter3D(page, "low");
  await annotate(page);
  await setArrows(page, [["b2", "b5", RED]]);
  await arrowShape(page, KEY("b2", "b5"));
  await page.keyboard.press("c");
  await expect.poll(async () => (await store(page)).arrows).toEqual([]);
  await expect.poll(async () => (await drawn(page)).state).toEqual([]);
});

test("its opacity follows Arrow Annotation Opacity", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await enter3D(page, "low");
  await annotate(page);
  await setArrows(page, [["b2", "b5", RED]]);
  expect((await arrowShape(page, KEY("b2", "b5"))).state.opacity).toBeCloseTo(
    0.75,
    6
  );
  await setUI(page, "arrowOpacity", 40);
  expect((await arrowShape(page, KEY("b2", "b5"))).state.opacity).toBeCloseTo(
    0.4,
    6
  );
});

test("arrows fade with the position, rather than pop", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. a2 f5');
  await enter3D(page, "low");
  await annotate(page);
  await setArrows(page, [["c2", "c5", RED]]);
  await arrowShape(page, KEY("c2", "c5"));
  // Each frame's opacity of the arrow, while the position changes
  // (until it is where it is going: gone, or whole)
  const sample = (step, end) =>
    page.evaluate(
      ({ step, end }) =>
        new Promise((resolve, reject) => {
          const seen = [];
          let frames = 0;
          const frame = () => {
            const shot = window.__vm.BoardScene.scene.snapshot();
            const entry = shot.suggestionState.find((s) =>
              s.key.startsWith("annotation:c2>c5#")
            );
            seen.push(entry ? entry.opacity : null);
            const done =
              !shot.suggestionsWaiting &&
              (end === null
                ? !entry
                : entry &&
                  entry.opacity === entry.target &&
                  entry.opacity === end);
            if (done && frames > 1) {
              resolve(seen);
            } else if (++frames > 2000) {
              reject(new Error(`never settled: ${seen}`));
            } else {
              requestAnimationFrame(frame);
            }
          };
          window.app.$store.dispatch(step, {});
          requestAnimationFrame(frame);
        }),
      { step, end }
    );
  const between = (seen) => seen.filter((o) => o !== null && fading(o)).length;
  // Away: it fades out
  const out = await sample("game/PREV", null);
  expect(out[out.length - 1]).toBe(null);
  expect(between(out), `${out}`).toBeGreaterThan(0);
  // And back: it fades in
  const back = await sample("game/NEXT", 0.75);
  expect(back[back.length - 1]).toBeCloseTo(0.75, 6);
  expect(between(back), `${back}`).toBeGreaterThan(0);
});

test("drawing an arrow compiles nothing", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await enter3D(page, "high");
  await annotate(page);
  await sceneAtRest(page);
  const before = await drawn(page);
  expect(before.programs).toBeGreaterThan(0);
  await setArrows(page, [["b2", "b5", RED]]);
  await arrowShape(page, KEY("b2", "b5"));
  await sceneAtRest(page);
  const one = await drawn(page);
  expect(one.programs).toBe(before.programs);
  await setArrows(page, [
    ["b2", "b5", RED],
    ["e1", "e4", "#00ff00"],
  ]);
  await arrowShape(page, KEY("e1", "e4"));
  await sceneAtRest(page);
  const two = await drawn(page);
  expect(two.programs).toBe(before.programs);
  // eslint-disable-next-line no-console
  console.log(
    `draw calls: none ${before.calls}, one arrow ${one.calls}, two ${two.calls}`
  );
});

test("a piece in front covers a drawn arrow", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1200 });
  // c2 holds nine flats; the arrow runs along rank 3, behind it from the
  // front
  await loadPTN(
    page,
    '[Size "5"]\n[TPS "x5/x5/x5/x,1,121212121,1,x/x5 1 12"]\n\n'
  );
  await enter3D(page, "high", [0, 0]);
  await setUI(page, "arrowOpacity", 100);
  await annotate(page);
  await setArrows(page, [["e3", "a3", RED]]);
  const { shape } = await arrowShape(page, KEY("e3", "a3"));
  // Over c3
  const point = await arcMiddle(page, shape.arcs[2], 0.05);
  const above = await shownAt(page, point);
  expect(colorMatches(above, rgbOf(RED)), `from above ${above}`).toBe(true);
  // From low in front, the stack on c2 stands before it
  await page.evaluate(() => (window.__vm.Board.boardRotation = [0, 1.5]));
  await sceneAtRest(page);
  const low = await shownAt(page, point);
  expect(colorMatches(low, rgbOf(RED)), `from low ${low}`).toBe(false);
  // (and the stack is what shows there: the same with no arrow)
  await setArrows(page, []);
  await expect.poll(async () => (await drawn(page)).state.length).toBe(0);
  expect(await shownAt(page, point)).toEqual(low);
});

test("arrows follow the board's turn and size, and the annotation undo", async ({
  page,
}) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await enter3D(page, "low");
  await annotate(page);
  await setArrows(page, [["b2", "b5", RED]]);
  // Its start and its tip by the scene's squares of its ends
  const lined = async () => {
    const { shape } = await arrowShape(page, KEY("b2", "b5"));
    const from = await squareTop(page, "b2");
    const to = await squareTop(page, "b5");
    const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
    return {
      start: Math.round(flat(shape.arcs[0].from, from) * 100) / 100,
      tip: Math.round(flat(shape.head.tip, to) * 100) / 100,
    };
  };
  const ends = { start: 0.35, tip: 0.15 };
  expect(await lined()).toEqual(ends);
  try {
    // A quarter turn: it turns with its squares
    await setUI(page, "boardTransform", [1, 0]);
    await sceneAtRest(page);
    expect(await lined()).toEqual(ends);
    // Another size of board: it lies on its squares there
    await setUI(page, "boardTransform", [0, 0]);
    await loadPTN(page, '[Size "5"]\n\n1. a1 e5');
    await annotate(page);
    await setArrows(page, [["b2", "b5", RED]]);
    await sceneAtRest(page);
    expect(await lined()).toEqual(ends);
    // The annotation undo takes it away, fading; its redo brings it back
    await page.evaluate(() =>
      window.app.$store.dispatch("game/UNDO_ANNOTATION")
    );
    await expect.poll(async () => (await drawn(page)).state).toEqual([]);
    await page.evaluate(() =>
      window.app.$store.dispatch("game/REDO_ANNOTATION")
    );
    expect(await lined()).toEqual(ends);
  } finally {
    await setUI(page, "boardTransform", [0, 0]);
  }
});

test("suggestions and their squares hide while annotating in 3D", async ({
  page,
}) => {
  await loadPTN(page, STACKS_PTN);
  await setUI(page, "showAnalysisBoard", true);
  await enter3D(page, "low");
  await seedSuggestions(page, [{ ptn: "e3<", evaluation: 30 }]);
  await page.evaluate(() =>
    window.app.$store.dispatch("game/HIGHLIGHT_SQUARES", ["e3", "d3"])
  );
  await expect
    .poll(async () => idsOf((await settled(page)).state))
    .toEqual(["e3<"]);
  const marked = () =>
    page.evaluate(() => {
      const marks = window.__vm.BoardScene.squareMarks.e3;
      return Boolean(marks && marks.player);
    });
  expect(await marked()).toBe(true);
  // Arrows on, with an arrow: the suggestion goes, the arrow shows
  await annotate(page);
  await setArrows(page, [["a1", "a4", RED]]);
  await expect
    .poll(async () => idsOf((await settled(page)).state))
    .toEqual([KEY("a1", "a4")]);
  expect(await marked()).toBe(false);
  // And off again: back as they were
  await annotate(page, false);
  await expect
    .poll(async () => idsOf((await settled(page)).state))
    .toEqual(["e3<"]);
  expect(await marked()).toBe(true);
});
