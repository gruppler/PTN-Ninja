// @ts-check
// Annotate on the 3D board: the drawn arrows, drawn as the suggestions'
// arrows are (scene3d/suggestions.js) minus their pickup's head and counts,
// the highlights, and the drag that draws an arrow.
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
    if (state.game.highlighterEnabled) {
      await dispatch("game/SET_HIGHLIGHTER_ENABLED", false);
    }
  });
  await setUI(page, "board3D", false);
});

const RED = "#ff0000";
// The scene's key for the drawn arrow from one square to another
const KEY = (from, to) => `annotation:${from}>${to}`;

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

const annotate = (page, on = true) =>
  page.evaluate(
    (on) => window.app.$store.dispatch("game/SET_HIGHLIGHTER_ENABLED", on),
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

// The drawn arrow `key`'s shape, once settled with it shown
const arrowShape = async (page, key) => {
  await expect
    .poll(async () => (await drawn(page)).state.map((s) => s.key))
    .toContain(key);
  const { shapes, state } = await settled(page);
  return {
    shape: shapes.arrows.find((arrow) => arrow.key === key),
    state: state.find((s) => s.key === key),
  };
};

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

test("a drag in Annotate draws an arrow, previewed as it goes", async ({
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
    .poll(async () => (await drawn(page)).state.map((s) => s.key))
    .toEqual([KEY("a3", "a5")]);
  expect((await store(page)).arrows).toEqual([]);
  await page.mouse.up();
  await expect.poll(async () => (await store(page)).arrows).toEqual(["a3>a5"]);
  // The same arrow, kept as it was, not faded out and in again
  const { state } = await settled(page);
  expect(state.map((s) => s.key)).toEqual([KEY("a3", "a5")]);
  const after = await store(page);
  // The view did not turn, and nothing was played
  expect(after.rotation).toEqual(before.rotation);
  expect(after.ply).toBe(before.ply);
});

test("a click highlights its square in 3D", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await enter3D(page, "low", [0, 0.65]);
  await annotate(page);
  const color = await page.evaluate(
    () =>
      window.app.$store.state.ui.highlighterColor ||
      window.app.$store.state.ui.theme.colors.primary
  );
  const b3 = await onPage(page, await squareTop(page, "b3"));
  await page.mouse.move(b3.x, b3.y);
  await page.mouse.down();
  await page.mouse.up();
  await expect
    .poll(async () => (await store(page)).highlighted)
    .toEqual(["b3"]);
  // On the 3D board's square
  await expect
    .poll(() =>
      page.evaluate(() => {
        const marks = window.__vm.BoardScene.squareMarks.b3;
        return marks && marks.highlighter && marks.highlighter.color;
      })
    )
    .toBeTruthy();
  expect(color).toBeTruthy();
  // No arrow
  expect((await drawn(page)).state).toEqual([]);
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
  const sample = (step) =>
    page.evaluate(async (step) => {
      const seen = [];
      let going = true;
      const frame = () => {
        const entry = window.__vm.BoardScene.scene
          .snapshot()
          .suggestionState.find((s) => s.key === "annotation:c2>c5");
        seen.push(entry ? entry.opacity : null);
        if (going) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
      await window.app.$store.dispatch(step, {});
      await new Promise((resolve) => setTimeout(resolve, 2500));
      going = false;
      return seen;
    }, step);
  const between = (seen) =>
    seen.filter((o) => o !== null && o > 0.01 && o < 0.74).length;
  // Away: it fades out
  const out = await sample("game/PREV");
  expect(out[out.length - 1]).toBe(null);
  expect(between(out), `${out}`).toBeGreaterThan(0);
  // And back: it fades in
  const back = await sample("game/NEXT");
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

test("arrows follow the board's turn and size, and Annotate's undo", async ({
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
    // Annotate's undo takes it away, fading; its redo brings it back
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

test("suggestions and their squares hide in Annotate in 3D", async ({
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
    .poll(async () => (await settled(page)).state.map((s) => s.key))
    .toEqual(["e3<"]);
  const marked = () =>
    page.evaluate(() => {
      const marks = window.__vm.BoardScene.squareMarks.e3;
      return Boolean(marks && marks.player);
    });
  expect(await marked()).toBe(true);
  // Annotate on, with an arrow: the suggestion goes, the arrow shows
  await annotate(page);
  await setArrows(page, [["a1", "a4", RED]]);
  await expect
    .poll(async () => (await settled(page)).state.map((s) => s.key))
    .toEqual([KEY("a1", "a4")]);
  expect(await marked()).toBe(false);
  // And off again: back as they were
  await annotate(page, false);
  await expect
    .poll(async () => (await settled(page)).state.map((s) => s.key))
    .toEqual(["e3<"]);
  expect(await marked()).toBe(true);
});
