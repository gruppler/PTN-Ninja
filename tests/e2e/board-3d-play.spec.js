// @ts-check
// Playing on the 3D board: pointer positions picked against the scene and
// handed to the 2D board's own actions
const { devices } = require("@playwright/test");
const { test, expect, openApp, loadPTN, branchLine } = require("./helpers");
const {
  setUI,
  CHEAP_SCENE,
  sceneQuality,
  expectFullQuality,
  resetView3D,
  useWebGLArgs,
  hasWebGL,
  choose,
  find,
  showing,
  holdWhen,
  shadeFrames,
  contactIn,
  contactJumps,
} = require("./scene-helpers");

useWebGLArgs(test);

// Software rendering can take seconds to draw a frame, and tests here run in
// parallel
test.describe.configure({ timeout: 180000 });

// Nothing here compares pixels: the scene is drawn cheaply
test.beforeEach(async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await sceneQuality(page);
  await resetView3D(page);
  // These tests tilt the board with boardRotation: Tilt, not the default
  // Turntable
  await setUI(page, "board3DRotation", "tilt");
  await setUI(page, "showPTN", false);
});

test.afterEach(async ({ page }) => {
  await page.evaluate(async () => {
    const { dispatch, commit, state } = window.app.$store;
    await dispatch("ui/SET_UI", ["disableBoard", false]);
    if (state.game.highlighterEnabled || state.game.arrowsEnabled) {
      await dispatch("game/SET_ANNOTATION_MODE", null);
    }
    if (state.game.editingTPS !== undefined) {
      commit("game/EDIT_TPS", undefined);
    }
  });
  await setUI(page, "board3D", false);
  await setUI(page, "board25D", false);
});

// Into 3D at `rotation`, once the view has come to rest there
const enter3D = async (page, rotation = [0, 0.65]) => {
  await choose(page, "3d");
  await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
  await find(page, "Board");
  await find(page, "BoardScene");
  // The loading overlay, as it fades out, takes the pointer's events
  await expect(page.locator(".q-loading")).toHaveCount(0, { timeout: 30000 });
  await page.evaluate(async (rotation) => {
    window.__vm.Board.boardRotation = rotation;
    await window.app.$store.dispatch("ui/SET_UI", ["boardRotation", rotation]);
  }, rotation);
  await atRest(page);
};

// Once the view is shown where it is going, nothing on the board moves, and
// nothing is still made behind the first frame: a move that needs a
// program not made yet waits for it, and frames drawn on a held clock
// (shadeFrames, smashFrames), one after another with no break, give it
// none to be made in, so that it would wait through all of them
const atRest = (page) =>
  expect
    .poll(
      () =>
        page.evaluate(async () => {
          const { camera } = await window.app.$scene3d();
          const { Board, BoardScene } = window.__vm;
          if (!BoardScene.scene || !Board.sceneTarget) return false;
          const expected = camera.cameraFor({
            matrix: camera.cssMatrix(Board.sceneTarget),
            metrics: Board.sceneMetrics,
            layout: Board.sceneLayout,
            perspective: Board.scenePerspective,
          });
          const stats = BoardScene.scene.stats();
          return (
            JSON.stringify(BoardScene.camera) === JSON.stringify(expected) &&
            !stats.animating &&
            !stats.driving &&
            !BoardScene.isTurning() &&
            !stats.background
          );
        }),
      // (as sceneAtRest: the programs behind the first frame take a while)
      { timeout: 60000 }
    )
    .toBe(true);

// Where a world point is drawn, in the page's px
const drawnAt = (page, point) =>
  page.evaluate(async (point) => {
    const { camera } = await window.app.$scene3d();
    const { BoardScene } = window.__vm;
    const rect = BoardScene.$el.getBoundingClientRect();
    const [x, y] = camera.project(BoardScene.camera, point);
    return { x: rect.left + x, y: rect.top + y };
  }, point);

// The top centre of what is on the square at `coord` (the square's centre
// if nothing is), and of the piece `id`, as the scene draws them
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
    return [square.x, top, square.z];
  }, coord);
const pieceTop = (page, id) =>
  page.evaluate(async (id) => {
    const { dimensions } = await window.app.$scene3d();
    const piece = window.__vm.BoardScene.scene
      .snapshot()
      .pieces.find((p) => p.id === id);
    return [piece.x, piece.y + dimensions.PIECE_HEIGHT[piece.kind], piece.z];
  }, id);

// The centre of a square's surface, as the scene draws it, whatever stands
// on it
const squareCentre = (page, coord) =>
  page.evaluate((coord) => {
    const shot = window.__vm.BoardScene.scene.snapshot();
    const { x, z } = shot.squares.find((s) => s.coord === coord);
    return [x, 0, z];
  }, coord);

// Clicks the centre of a square's surface (what stands on it is not picked:
// the surface under the pointer is), or the top centre of a piece, once the
// board has come to rest
const tapSquare = async (page, coord, button = "left") => {
  await atRest(page);
  const { x, y } = await drawnAt(page, await squareCentre(page, coord));
  await page.mouse.click(x, y, { button });
};
const tapPiece = async (page, id, button = "left") => {
  await atRest(page);
  const { x, y } = await drawnAt(page, await pieceTop(page, id));
  await page.mouse.click(x, y, { button });
};

const store = (page) =>
  page.evaluate(() => {
    const { state, getters } = window.app.$store;
    const { game, ui } = state;
    const annotations = getters["game/positionAnnotations"];
    return {
      ply: game.position.plyID,
      selected: game.selected.pieces.length,
      hovered: game.hoveredSquare,
      editingTPS: game.editingTPS,
      highlighted: Object.keys(annotations.squares).sort(),
      arrows: annotations.arrows.map(({ from, to }) => from + "-" + to),
      rotation: [...ui.boardRotation],
      zoom: ui.board3DZoom,
    };
  });

// A point on the space itself, by its left edge: clear of the board
// container and of the controls along that edge
const outside = async (page) => {
  const find = () =>
    page.evaluate(() => {
      const space = document.querySelector(".board-space");
      const s = space.getBoundingClientRect();
      const y = s.top + s.height / 2;
      for (let x = s.left + 5; x < s.left + s.width / 4; x += 5) {
        if (document.elementFromPoint(x, y) === space) {
          return { x, y };
        }
      }
      return null;
    });
  await expect.poll(find, { timeout: 30000 }).not.toBeNull();
  return find();
};

// The moves both games are played with: [kind, target, button]
const MOVES = [
  ["square", "a1"],
  ["square", "f6"],
  ["square", "b1"],
  ["square", "e6", "right"],
  ["square", "c3"],
  ["square", "c3"],
  ["square", "e5"],
  ["piece", "1c1"],
  ["square", "d4"],
  ["square", "e5"],
  ["square", "e4"],
  ["square", "b1"],
  ["square", "b2"],
];

test("a game played by taps in 3D is the game played in 2D", async ({
  page,
}) => {
  // In 2D, on the DOM squares and stones
  await loadPTN(page, '[Size "6"]');
  await choose(page, "2d");
  await expect(page.locator(".board-container .square")).toHaveCount(36, {
    timeout: 30000,
  });
  await find(page, "Board");
  for (const [kind, target, button = "left"] of MOVES) {
    if (kind === "square") {
      await page
        .locator(`.board-container .square[data-coord="${target}"]`)
        .click({ button });
    } else {
      const box = await page.evaluate((id) => {
        const b = window.__vm.Board.$refs[id][0].$refs.stone;
        const r = b.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }, target);
      await page.mouse.click(box.x, box.y, { button });
    }
  }
  const flat = await branchLine(page, "");

  // In 3D, from a fresh game
  await loadPTN(page, '[Size "6"]');
  await enter3D(page);
  for (const [kind, target, button = "left"] of MOVES) {
    if (kind === "square") {
      await tapSquare(page, target, button);
    } else {
      await tapPiece(page, target, button);
    }
  }
  const scene = await branchLine(page, "");
  expect(scene).toEqual(flat);
  expect(scene).toEqual([
    "a1",
    "f6",
    "b1",
    "Ce6",
    "Sc3",
    "e5",
    "Cd4",
    "e5-",
    "b1+",
  ]);
});

// Played pieces do not block the squares behind them, as in 2D: b2's tall
// stack, drawn over b3 or b4, is clicked through where it overlaps them,
// and selected by its base
test("a tall stack does not block the square behind it", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x6/x,1212121211,x4/x6 1 6"]');
  await enter3D(page);
  await atRest(page);
  const top = await drawnAt(page, await squareTop(page, "b2"));
  // Precondition: the board's surface there is b3's or b4's, empty
  const behind = await page.evaluate(async ({ x, y }) => {
    const { pick } = await window.app.$scene3d();
    const { BoardScene } = window.__vm;
    const rect = BoardScene.$el.getBoundingClientRect();
    const bare = { ...BoardScene.targets, reserve: [] };
    const hit = pick.pickScene(
      BoardScene.camera,
      [x - rect.left, y - rect.top],
      bare
    );
    return hit && hit.square;
  }, top);
  expect(["b3", "b4"]).toContain(behind);
  // Its base, on b2's surface, selects it
  const base = await drawnAt(page, await squareCentre(page, "b2"));
  await page.mouse.click(base.x, base.y);
  await expect
    .poll(() =>
      page.evaluate(
        () => window.app.$store.state.game.board.squares.b2.isSelected
      )
    )
    .toBe(true);
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await store(page)).selected).toBe(0);
  // Its top, over the square behind, places a flat there
  await page.mouse.click(top.x, top.y);
  await expect.poll(() => branchLine(page, "")).toEqual([behind]);
  expect(
    await page.evaluate(
      () => window.app.$store.state.game.board.squares.b2.isSelected
    )
  ).toBe(false);
});

test("hover follows the pointer", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await enter3D(page);
  const a3 = await drawnAt(page, await squareTop(page, "a3"));
  await page.mouse.move(a3.x, a3.y);
  const cursor = () =>
    page.evaluate(
      () => getComputedStyle(document.querySelector(".board-space")).cursor
    );
  await expect.poll(async () => (await store(page)).hovered).toBe("a3");
  await expect.poll(cursor).toBe("pointer");
  const away = await outside(page);
  await page.mouse.move(away.x, away.y);
  await expect.poll(async () => (await store(page)).hovered).toBe(null);
  await expect.poll(cursor).not.toBe("pointer");
});

// A drag of the view (a tilt, or in Turntable mode an orbit) from the space
// to over a white piece: the view moves, and nothing is selected
for (const mode of ["tilt", "turntable"]) {
  const name =
    mode === "tilt"
      ? "a tilt drag that ends over a piece selects nothing"
      : "an orbit drag that ends over a piece selects nothing";
  test(name, async ({ page }) => {
    // White's flats down the board's left, white to move
    await loadPTN(
      page,
      '[Size "6"]\n[TPS "x6/1,1,x4/1,1,x4/1,1,x4/1,1,x4/1,1,x4 1 10"]'
    );
    if (mode === "turntable") {
      await setUI(page, "board3DRotation", "turntable");
      await setUI(page, "board3DTurntable", [0, 30]);
    }
    await enter3D(page);
    const view = () =>
      page.evaluate((mode) => {
        const { ui } = window.app.$store.state;
        return mode === "tilt"
          ? [...ui.boardRotation]
          : [...ui.board3DTurntable];
      }, mode);
    const before = { ...(await store(page)), view: await view() };
    // Where a white flat (a3's) will be drawn once the drag has moved the
    // view, and the press 200 px left of it
    const shown = await page.evaluate((mode) => {
      const { Board } = window.__vm;
      const key = mode === "tilt" ? "boardRotation" : "turntable";
      const from = [...Board[key]];
      Board[key] =
        mode === "tilt"
          ? Board.tiltFrom(Board.shownTilt(), { x: 200, y: 0 }, false)
          : Board.turntableFrom(from, { x: 200, y: 0 });
      return from;
    }, mode);
    await atRest(page);
    const a3 = await drawnAt(page, await squareTop(page, "a3"));
    await page.evaluate(
      ([mode, from]) => {
        window.__vm.Board[mode === "tilt" ? "boardRotation" : "turntable"] =
          from;
      },
      [mode, shown]
    );
    await atRest(page);
    const start = { x: a3.x - 200, y: a3.y };
    expect(
      await page.evaluate(
        ({ x, y }) =>
          document.elementFromPoint(x, y) ===
          document.querySelector(".board-space"),
        start
      ),
      "the press is on the space"
    ).toBe(true);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) {
      await page.mouse.move(start.x + 20 * i, start.y);
    }
    // Precondition: let go of over a white piece, the board drawn as moved
    // by now
    await atRest(page);
    const over = await page.evaluate(
      ([x, y]) => {
        const hit = window.__vm.BoardScene.pickAt(x, y);
        const { board } = window.app.$store.state.game;
        const square = hit && hit.square ? board.squares[hit.square] : null;
        const piece =
          square && square.piece ? board.pieces[square.piece] : null;
        return piece ? piece.color : null;
      },
      [start.x + 200, start.y]
    );
    if (over !== 1) {
      await page.mouse.up();
    }
    expect(over).toBe(1);
    await page.mouse.up();
    // The drag's end is told a moment after the release, and saved
    await expect.poll(view, { timeout: 30000 }).not.toEqual(before.view);
    await atRest(page);
    const after = await store(page);
    expect(after.selected).toBe(0);
    expect(after.ply).toBe(before.ply);
  });
}

// Two fingers on the board turn and zoom the view: nothing is hovered while
// they do, and nothing after (a touch leaves nothing to hover), though the
// mouse hovered a square before
test("two fingers on the board hover nothing", async ({ browser, baseURL }) => {
  const context = await browser.newContext({
    ...devices["Desktop Chrome"],
    hasTouch: true,
    baseURL,
  });
  const page = await context.newPage();
  try {
    const cdp = await context.newCDPSession(page);
    await openApp(page, { timeout: 120000 });
    await page.evaluate(
      (options) => (window.__sceneTest = options),
      CHEAP_SCENE
    );
    await setUI(page, "showPTN", false);
    await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b1 e6');
    await enter3D(page);
    const hovered = () =>
      page.evaluate(() => ({
        store: window.app.$store.state.game.hoveredSquare,
        scene: window.__vm.Board.sceneHoverState.coord,
        cursor: window.__vm.Board.sceneCursor,
      }));
    const c3 = await drawnAt(page, await squareCentre(page, "c3"));
    await page.mouse.move(c3.x, c3.y);
    await expect.poll(async () => (await hovered()).store).toBe("c3");
    const touch = (type, points) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: points.map(([x, y], id) => ({ x, y, id })),
      });
    const nothing = { store: null, scene: null, cursor: null };
    await touch("touchStart", [[c3.x, c3.y]]);
    await touch("touchStart", [
      [c3.x, c3.y],
      [c3.x + 100, c3.y],
    ]);
    const seen = [];
    for (let i = 1; i <= 5; i++) {
      await touch("touchMove", [
        [c3.x - 10 * i, c3.y + 6 * i],
        [c3.x + 100 + 10 * i, c3.y + 6 * i],
      ]);
      seen.push(await hovered());
    }
    seen.forEach((state, i) => expect(state, `move ${i}`).toEqual(nothing));
    await touch("touchEnd", []);
    await atRest(page);
    expect(await hovered()).toEqual(nothing);
  } finally {
    await context.close();
  }
});

test("a pinch on a stack selects nothing", async ({ browser, baseURL }) => {
  // A touchscreen from the start, in a page of its own: Quasar's
  // v-touch-pan listens for touches only where the page found one when it
  // loaded
  const context = await browser.newContext({
    ...devices["Desktop Chrome"],
    hasTouch: true,
    baseURL,
  });
  const page = await context.newPage();
  try {
    const cdp = await context.newCDPSession(page);
    await openApp(page, { timeout: 120000 });
    await page.evaluate(
      (options) => (window.__sceneTest = options),
      CHEAP_SCENE
    );
    await setUI(page, "showPTN", false);
    await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b1 e6');
    await enter3D(page);
    const before = await store(page);
    const b1 = await drawnAt(page, await squareTop(page, "b1"));
    const touch = (type, points) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: points.map(([x, y], id) => ({ x, y, id })),
      });
    await touch("touchStart", [[b1.x, b1.y]]);
    await touch("touchStart", [
      [b1.x, b1.y],
      [b1.x + 100, b1.y],
    ]);
    for (let i = 1; i <= 5; i++) {
      await touch("touchMove", [
        [b1.x - 10 * i, b1.y],
        [b1.x + 100 + 10 * i, b1.y],
      ]);
    }
    await touch("touchEnd", []);
    await expect
      .poll(async () => (await store(page)).zoom, { timeout: 30000 })
      .not.toBe(before.zoom);
    await atRest(page);
    const after = await store(page);
    expect(after.selected).toBe(0);
    expect(after.ply).toBe(before.ply);
  } finally {
    await context.close();
  }
});

test("keyboard play works in 3D", async ({ page }) => {
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5 2. c3 Sc4 3. Cd3 a2 4. d3< b2');
  await enter3D(page);
  const c3 = await drawnAt(page, await squareCentre(page, "c3"));
  await page.mouse.move(c3.x, c3.y);
  await expect.poll(async () => (await store(page)).hovered).toBe("c3");
  await page.keyboard.press("2");
  await expect.poll(async () => (await store(page)).selected).toBe(2);
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await store(page)).selected).toBe(0);
});

test("TPS editing places pieces in 3D", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b1 e6');
  await enter3D(page);
  const first = await page.evaluate(async () => {
    await window.app.$store.dispatch(
      "game/EDIT_TPS",
      window.app.$game.board.tps
    );
    return window.app.$store.state.game.editingTPS;
  });
  expect(first).toBeTruthy();
  await tapSquare(page, "a3");
  await expect.poll(async () => (await store(page)).editingTPS).not.toBe(first);
  await tapSquare(page, "a3", "right");
  await expect.poll(async () => (await store(page)).editingTPS).toBe(first);
});

// Arrows on the 3D board, as on the 2D: a click highlights a square (a
// second clears it), a drag draws an arrow, the right button erases both
test("Arrows highlights and draws arrows in 3D", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await enter3D(page);
  await page.evaluate(() =>
    window.app.$store.dispatch("game/SET_ARROWS_ENABLED", true)
  );
  const at = async (coord) => drawnAt(page, await squareTop(page, coord));
  const [a3, a4, a5] = [await at("a3"), await at("a4"), await at("a5")];
  const { ply } = await store(page);
  const frame = () =>
    page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(resolve))
    );
  const stroke = async (from, to, button) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down({ button });
    // A frame apart, as a hand moves
    await page.mouse.move(to.x, to.y, { steps: 4 });
    await frame();
    await page.mouse.up({ button });
  };
  const click = async (p) => {
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.up();
  };
  await click(a3);
  await expect
    .poll(async () => (await store(page)).highlighted)
    .toEqual(["a3"]);
  await click(a4);
  await expect
    .poll(async () => (await store(page)).highlighted)
    .toEqual(["a3", "a4"]);
  // A second click clears the square's highlight
  await click(a3);
  await expect
    .poll(async () => (await store(page)).highlighted)
    .toEqual(["a4"]);
  await stroke(a3, a5, "left");
  await expect.poll(async () => (await store(page)).arrows).toEqual(["a3-a5"]);
  // The right button erases the highlight and the arrow over a4
  await stroke(a4, { x: a4.x + 1, y: a4.y }, "right");
  await expect
    .poll(async () => {
      const { highlighted, arrows } = await store(page);
      return { highlighted, arrows };
    })
    .toEqual({ highlighted: [], arrows: [] });
  // Nothing played
  expect((await store(page)).ply).toBe(ply);
});

// A finger annotates as the mouse does
test("Arrows and the Highlighter work in 3D by touch", async ({
  browser,
  baseURL,
}) => {
  // A touchscreen from the start, as the pinch's
  const context = await browser.newContext({
    ...devices["Desktop Chrome"],
    hasTouch: true,
    baseURL,
  });
  const page = await context.newPage();
  try {
    const cdp = await context.newCDPSession(page);
    await openApp(page, { timeout: 120000 });
    await page.evaluate(
      (options) => (window.__sceneTest = options),
      CHEAP_SCENE
    );
    await setUI(page, "showPTN", false);
    await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
    await enter3D(page);
    await page.evaluate(() =>
      window.app.$store.dispatch("game/SET_ARROWS_ENABLED", true)
    );
    const at = async (coord) => drawnAt(page, await squareTop(page, coord));
    const [a3, a4, a5] = [await at("a3"), await at("a4"), await at("a5")];
    const touch = (type, points) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: points.map(([x, y], id) => ({ x, y, id })),
      });
    // A tap highlights
    await touch("touchStart", [[a4.x, a4.y]]);
    await touch("touchEnd", []);
    await expect
      .poll(async () => (await store(page)).highlighted)
      .toEqual(["a4"]);
    // A drag along the squares given, a frame apart, as a finger moves
    const drag = async (...squares) => {
      await touch("touchStart", [[squares[0].x, squares[0].y]]);
      for (let s = 1; s < squares.length; s++) {
        const [p, q] = [squares[s - 1], squares[s]];
        for (let i = 1; i <= 4; i++) {
          await touch("touchMove", [
            [p.x + ((q.x - p.x) * i) / 4, p.y + ((q.y - p.y) * i) / 4],
          ]);
          await page.evaluate(
            () => new Promise((resolve) => requestAnimationFrame(resolve))
          );
        }
      }
      await touch("touchEnd", []);
    };
    // A drag draws an arrow
    await drag(a3, a4, a5);
    await expect
      .poll(async () => {
        const { highlighted, arrows } = await store(page);
        return { highlighted, arrows };
      })
      .toEqual({ highlighted: ["a4"], arrows: ["a3-a5"] });
    // With the Highlighter, a drag paints the squares it passes
    await page.evaluate(() =>
      window.app.$store.dispatch("game/SET_HIGHLIGHTER_ENABLED", true)
    );
    const [b3, b4, b5] = [await at("b3"), await at("b4"), await at("b5")];
    await drag(b3, b4, b5);
    await expect
      .poll(async () => {
        const { highlighted, arrows } = await store(page);
        return { highlighted, arrows };
      })
      .toEqual({ highlighted: ["a4", "b3", "b4", "b5"], arrows: ["a3-a5"] });
  } finally {
    await context.close();
  }
});

test("a disabled board takes no taps", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await enter3D(page);
  await setUI(page, "disableBoard", true);
  const before = await store(page);
  // Each click the board space has had (its own listener having run before
  // this one), and each square selected
  await page.evaluate(() => {
    window.__clicks = 0;
    window.__selects = 0;
    document
      .querySelector(".board-space")
      .addEventListener("click", () => window.__clicks++);
    window.__unsubscribe = window.app.$store.subscribeAction((action) => {
      if (action.type === "game/SELECT_SQUARE") window.__selects++;
    });
  });
  await tapSquare(page, "a3");
  await expect.poll(() => page.evaluate(() => window.__clicks)).toBe(1);
  expect(await page.evaluate(() => window.__selects)).toBe(0);
  expect((await store(page)).ply).toBe(before.ply);
  // And enabled again, the same tap places a stone
  await setUI(page, "disableBoard", false);
  await tapSquare(page, "a3");
  await expect.poll(() => page.evaluate(() => window.__selects)).toBe(1);
  await page.evaluate(() => window.__unsubscribe());
});

test("taps pick what is drawn in Turntable mode too", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b1 e6');
  await setUI(page, "board3DRotation", "turntable");
  await setUI(page, "board3DTurntable", [200, 60]);
  await enter3D(page);
  // A press on a piece starts no orbit, and the tap selects it
  const before = await store(page);
  await tapSquare(page, "b1");
  await expect.poll(async () => (await store(page)).selected).toBe(1);
  expect((await store(page)).rotation).toEqual(before.rotation);
  expect(
    await page.evaluate(() => [...window.app.$store.state.ui.board3DTurntable])
  ).toEqual([200, 60]);
  await tapSquare(page, "b2");
  await expect
    .poll(() => branchLine(page, ""))
    .toEqual(["a1", "f6", "b1", "e6", "b1+"]);
});

test("taps and hover wait for a turn to end", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await enter3D(page);
  const a3 = await drawnAt(page, await squareTop(page, "a3"));
  await page.mouse.move(a3.x, a3.y);
  await expect.poll(async () => (await store(page)).hovered).toBe("a3");
  // The board turned a quarter, slowly: what was a3 is drawn where a3 was
  // until the turn ends
  const before = await store(page);
  await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0.001));
  try {
    await setUI(page, "boardTransform", [1, 0]);
    await expect
      .poll(() => page.evaluate(() => window.__vm.BoardScene.isTurning()))
      .toBe(true);
    await page.mouse.click(a3.x, a3.y);
    await page.mouse.move(a3.x + 1, a3.y);
    expect((await store(page)).ply).toBe(before.ply);
    expect((await store(page)).hovered).toBe("a3");
  } finally {
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
  }
  await atRest(page);
  // Settled, the pointer's next move finds another square there, and a tap
  // plays there
  await page.mouse.move(a3.x, a3.y);
  await expect.poll(async () => (await store(page)).hovered).not.toBe("a3");
  const hovered = (await store(page)).hovered;
  expect(hovered).toBeTruthy();
  await page.mouse.click(a3.x, a3.y);
  await expect.poll(() => branchLine(page, "")).toEqual(["a1", "f6", hovered]);
});

// A move during a turn jumps the turn to its end, and the pieces then arc:
// the board is still, so taps, hover and the frame's labels wait no longer
test("a move that cuts a turn short lets taps through at once", async ({
  page,
}) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await enter3D(page);
  await timeScale(page, 0.02);
  try {
    await setUI(page, "boardTransform", [1, 0]);
    await expect
      .poll(() => page.evaluate(() => window.__vm.BoardScene.isTurning()))
      .toBe(true);
    const now = await page.evaluate(async () => {
      await window.app.$store.dispatch("game/INSERT_PLY", "c3");
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const { BoardScene } = window.__vm;
      return {
        turning: BoardScene.isTurning(),
        moving: BoardScene.scene.stats().moving,
        body: BoardScene.scene.snapshot().body || null,
      };
    });
    expect(now.moving).toBeGreaterThan(0);
    expect(now.body).toBeNull();
    expect(now.turning).toBe(false);
  } finally {
    await timeScale(page, 1);
  }
});

// While pieces fly, a tap acts on the position as the store has it, as on
// the 2D board: a piece in the air is already where it is going
test("a tap while pieces fly acts on the position", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await enter3D(page);
  const b1 = await drawnAt(page, await squareCentre(page, "b1"));
  const c1 = await drawnAt(page, await squareCentre(page, "c1"));
  await timeScale(page, 0.02);
  try {
    await page.evaluate(() =>
      window.app.$store.dispatch("game/INSERT_PLY", "b1")
    );
    await expect
      .poll(async () => (await sceneStats(page)).moving, { timeout: 30000 })
      .toBeGreaterThan(0);
    // A tap on the stone just played, still on its way to b1, stands it up,
    // as a tap on it does on the 2D board
    await page.mouse.click(b1.x, b1.y);
    await expect.poll(() => branchLine(page, "")).toEqual(["a1", "f6", "Sb1"]);
    expect((await store(page)).selected).toBe(0);
    // A tap on c1 plays there, the first stone still in the air
    await page.mouse.click(c1.x, c1.y);
    await expect
      .poll(() => branchLine(page, ""))
      .toEqual(["a1", "f6", "Sb1", "c1"]);
    expect((await sceneStats(page)).moving).toBeGreaterThan(0);
  } finally {
    await timeScale(page, 1);
  }
  await atRest(page);
  await expectAtPosition(page);
});

test("hover follows a turn of the board under a still mouse", async ({
  page,
}) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await enter3D(page);
  const a3 = await drawnAt(page, await squareTop(page, "a3"));
  await page.mouse.move(a3.x, a3.y);
  await expect.poll(async () => (await store(page)).hovered).toBe("a3");
  await setUI(page, "boardTransform", [1, 0]);
  await atRest(page);
  // With no further move, the square now drawn under the mouse
  const under = await page.evaluate(
    ({ x, y }) => window.__vm.BoardScene.pickAt(x, y),
    a3
  );
  expect(under && under.square).toBeTruthy();
  expect(under.square).not.toBe("a3");
  await expect.poll(async () => (await store(page)).hovered).toBe(under.square);
});

// Buried pieces drawn mini, as the 2D board draws them: a stack of 8 on c1,
// its bottom two buried, white's on top, white to move
const MINI_STACK = '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x2,21212121,x3 1 10"]';
// The mini pieces as the scene draws them now, bottom up
const minis = (page) =>
  page.evaluate(() =>
    window.__vm.BoardScene.scene
      .snapshot()
      .pieces.filter((p) => p.mini)
      .sort((a, b) => a.y - b.y)
  );

test.describe("mini buried pieces", () => {
  test("a tap on the mini pile selects its square", async ({ page }) => {
    await loadPTN(page, MINI_STACK);
    await setUI(page, "board3DBuried", "mini");
    await enter3D(page);
    const pile = await minis(page);
    expect(pile).toHaveLength(2);
    const { dimensions } = { dimensions: { FLAT_THICKNESS: 0.1875 } };
    const top = pile[1];
    const at = await drawnAt(page, [
      top.x,
      top.y + dimensions.FLAT_THICKNESS * top.scale,
      top.z,
    ]);
    // Picked as its square, though the square's middle is elsewhere
    expect(
      await page.evaluate(({ x, y }) => window.__vm.BoardScene.pickAt(x, y), at)
    ).toEqual({ square: "c1" });
    await page.mouse.click(at.x, at.y);
    await expect
      .poll(async () => (await store(page)).selected, { timeout: 30000 })
      .toBe(6);
  });

  test("from straight above, the mini pile is where 2D draws its lowest piece", async ({
    page,
  }) => {
    // c1: black's buried on top of the mini pile, white's on top of the
    // stack, so that the pile stands out from the stack and the square
    await loadPTN(
      page,
      '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x2,12121211,x3 1 10"]'
    );
    await setUI(page, "board3DBuried", "mini");
    // In 2D: the lowest buried piece's left and right, in squares from c1's
    // left edge, once it has come to rest
    await choose(page, "2d");
    const bar = () =>
      page.evaluate(() => {
        const square = document
          .querySelector('.board-container .square[data-coord="c1"]')
          .getBoundingClientRect();
        const bars = [...document.querySelectorAll(".stone.immovable")].map(
          (el) => el.getBoundingClientRect()
        );
        if (bars.length !== 2) return null;
        const lowest = bars.sort((a, b) => b.bottom - a.bottom)[0];
        return {
          left: (lowest.left - square.left) / square.width,
          right: (lowest.right - square.left) / square.width,
          px: square.width,
        };
      });
    let last = null;
    await expect
      .poll(
        async () => {
          const now = await bar();
          const same = JSON.stringify(now) === JSON.stringify(last);
          last = now;
          return Boolean(now) && same;
        },
        { timeout: 30000 }
      )
      .toBe(true);
    const flat = last;
    // In 3D, straight above, orthographic, so that nothing leans: the dark
    // run across the square's right half through the pile's middle
    await setUI(page, "perspective", 0);
    try {
      await enter3D(page, [0, 0]);
      const shown = await page.evaluate(async () => {
        const { camera, dimensions } = await window.app.$scene3d();
        const { scene, camera: cam } = window.__vm.BoardScene;
        const shot = scene.snapshot();
        const square = shot.squares.find((q) => q.coord === "c1");
        const pile = shot.pieces
          .filter((p) => p.mini)
          .sort((a, b) => b.y - a.y)[0];
        const top = pile.y + dimensions.FLAT_THICKNESS * pile.scale;
        const [x0, y] = camera.project(cam, [square.x - 0.5, top, pile.z]);
        const [x1] = camera.project(cam, [square.x + 0.5, top, pile.z]);
        const unit = x1 - x0;
        const from = Math.round(x0 + unit * 0.6);
        const to = Math.round(x0 + unit * 0.98);
        const dark = scene
          .readPixels(from, Math.round(y), to - from, 1)
          .map(([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b < 120);
        // The last dark run: the pile, the rightmost thing there
        const right = dark.lastIndexOf(true);
        let left = right;
        while (left > 0 && dark[left - 1]) left--;
        return {
          left: (from + left - x0) / unit,
          right: (from + right + 1 - x0) / unit,
          px: unit,
        };
      });
      // Within two pixels of the 2D board's, at either's size
      const slack = 2 / Math.min(flat.px, shown.px);
      expect(
        Math.abs(shown.left - flat.left),
        JSON.stringify({ flat, shown })
      ).toBeLessThan(slack);
      expect(
        Math.abs(shown.right - flat.right),
        JSON.stringify({ flat, shown })
      ).toBeLessThan(slack);
    } finally {
      await setUI(page, "perspective", 5);
    }
  });

  test("a buried or freed piece moves and resizes as 2D's, or jumps", async ({
    page,
  }) => {
    // c1 holds six, white's b1 flat joins them: the bottom one is buried
    await loadPTN(
      page,
      '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x,1,212121,x3 1 10"]'
    );
    await setUI(page, "board3DBuried", "mini");
    await enter3D(page);
    expect(await minis(page)).toHaveLength(0);
    // The bottom piece, which is buried
    const bottomId = await page.evaluate(
      () =>
        window.__vm.BoardScene.scene
          .snapshot()
          .pieces.filter((p) => p.square === "c1")
          .sort((a, b) => a.y - b.y)[0].id
    );
    // Slowed, so that a frame in the middle of its shrinking, the first
    // quarter of the half of the time it has, can be seen, even under
    // software rendering
    await page.evaluate(() => {
      window.__vm.BoardScene.scene.setTimeScale(0.005);
      return window.app.$store.dispatch("game/APPEND_PLY", "b1>");
    });
    await expect
      .poll(
        async () => {
          const bottom = await page.evaluate(
            (id) =>
              window.__vm.BoardScene.scene
                .snapshot()
                .pieces.find((p) => p.id === id),
            bottomId
          );
          return bottom.scale > 0.35 && bottom.scale < 0.95;
        },
        { timeout: 30000 }
      )
      .toBe(true);
    expect(
      await page.evaluate(() => window.__vm.BoardScene.scene.stats().moving)
    ).toBeGreaterThan(0);
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
    await atRest(page);
    let pile = await minis(page);
    expect(pile).toHaveLength(1);
    expect(pile[0].scale).toBeCloseTo(0.3, 10);
    // Back, with board animation off: freed at once
    await setUI(page, "animateBoard", false);
    try {
      await page.evaluate(() => window.app.$store.dispatch("game/UNDO"));
      await expect.poll(() => minis(page), { timeout: 30000 }).toEqual([]);
      const stats = await page.evaluate(() =>
        window.__vm.BoardScene.scene.stats()
      );
      expect(stats.animating).toBe(false);
      expect(stats.moving).toBe(0);
    } finally {
      await setUI(page, "animateBoard", true);
    }
  });

  test("a turn of the board leaves the pile at its square's right", async ({
    page,
  }) => {
    await loadPTN(page, MINI_STACK);
    await setUI(page, "board3DBuried", "mini");
    await enter3D(page);
    try {
      for (const transform of [
        [1, 0],
        [2, 0],
        [2, 1],
      ]) {
        await setUI(page, "boardTransform", transform);
        await atRest(page);
        const offsets = await page.evaluate(() => {
          const shot = window.__vm.BoardScene.scene.snapshot();
          const square = shot.squares.find((q) => q.coord === "c1");
          return shot.pieces
            .filter((p) => p.mini)
            .map((p) => [
              Math.round((p.x - square.x) * 1000) / 1000,
              Math.round((p.z - square.z) * 1000) / 1000,
            ]);
        });
        expect(offsets, String(transform)).toEqual([
          [0.325, 0.21],
          [0.325, 0.21],
        ]);
      }
    } finally {
      await setUI(page, "boardTransform", [0, 0]);
    }
  });

  // b2's capstone smashes e2's wall, on top of six: seven is over the carry
  // limit, so e2's bottom flat goes into its mini pile as the capstone comes,
  // and the stack comes down a flat under the wall. Frame by frame, played
  // and undone, no piece passes into another (as "a step by the hotkey
  // before a move has landed" checks: deeper than 0.005), and the wall's
  // base stays on the flat under it.
  test("a wall smashed on a stack that buries a piece comes down with it", async ({
    page,
  }) => {
    test.setTimeout(480000);
    await loadPTN(
      page,
      '[Size "6"]\n[TPS "x6/x6/x6/x6/x,1121C,x2,121212S,x/x6 1 10"]'
    );
    await setUI(page, "board3DBuried", "mini");
    await enter3D(page);
    const dims = await page.evaluate(
      async () => (await window.app.$scene3d()).dimensions
    );
    const {
      FLAT_RADIUS,
      FLAT_SIZE,
      FLAT_THICKNESS,
      PIECE_HEIGHT,
      SELECTED_LIFT,
    } = dims;
    const { cap, wall, ids } = await page.evaluate(() => {
      const pieces = Object.values(window.app.$store.state.game.board.pieces);
      const on = (square) => pieces.filter((p) => p.square === square);
      return {
        cap: on("b2").find((p) => p.isCapstone).id,
        wall: on("e2").find((p) => p.isStanding).id,
        ids: window.__vm.BoardScene.scene.snapshot().pieces.map((p) => p.id),
      };
    });
    const scaleOf = (p) => (p.scale === undefined ? 1 : p.scale);
    // A capstone's disc, or a flat's footprint stood on its edge as far as
    // it stands, then turned by its yaw
    const boxOf = (p) => {
      const k = scaleOf(p);
      const stand = p.stand !== undefined ? p.stand : p.kind === "wall" ? 1 : 0;
      const a = (stand * Math.PI) / 2;
      const height =
        p.kind === "cap"
          ? PIECE_HEIGHT.cap * k
          : ((FLAT_THICKNESS - 2 * FLAT_RADIUS) * Math.cos(a) +
              (FLAT_SIZE - 2 * FLAT_RADIUS) * Math.sin(a) +
              2 * FLAT_RADIUS) *
            k;
      let hx = (FLAT_SIZE / 2) * k;
      let hz = hx;
      if (p.kind !== "cap") {
        const across =
          (FLAT_SIZE * Math.cos(a) + FLAT_THICKNESS * Math.sin(a)) / 2;
        const c = Math.abs(Math.cos(p.yaw || 0));
        const s = Math.abs(Math.sin(p.yaw || 0));
        hx = (across * c + (FLAT_SIZE / 2) * s) * k;
        hz = (across * s + (FLAT_SIZE / 2) * c) * k;
      }
      return [p.x - hx, p.x + hx, p.y, p.y + height, p.z - hz, p.z + hz];
    };
    const depthOf = (a, b) =>
      Math.min(
        Math.min(a[1], b[1]) - Math.max(a[0], b[0]),
        Math.min(a[3], b[3]) - Math.max(a[2], b[2]),
        Math.min(a[5], b[5]) - Math.max(a[4], b[4])
      );
    // The pairs of pieces passing into each other, with the first frame
    // each does, and the frames at which the wall's base is off the top of
    // the full-size piece under it
    const faults = (frames) => {
      const found = new Map();
      const off = [];
      frames.forEach(({ others }, i) => {
        const shown = Object.values(others).filter((p) => p && !p.faded);
        const boxes = shown.map(boxOf);
        for (let j = 0; j < shown.length; j++) {
          for (let k = j + 1; k < shown.length; k++) {
            const depth = depthOf(boxes[j], boxes[k]);
            const pair = [shown[j].id, shown[k].id].sort().join(" ");
            if (depth > 0.005 && !found.has(pair)) {
              found.set(pair, `frame ${i}: ${depth.toFixed(4)}`);
            }
          }
        }
        const w = others[wall];
        const under = shown
          .filter(
            (p) =>
              p.id !== wall &&
              !p.mini &&
              Math.abs(p.x - w.x) < 1e-6 &&
              Math.abs(p.z - w.z) < 1e-6 &&
              p.y < w.y
          )
          .sort((a, b) => b.y - a.y)[0];
        const gap = w.y - (under.y + FLAT_THICKNESS * scaleOf(under));
        if (Math.abs(gap) > 1e-6) {
          off.push(`frame ${i}: ${gap.toFixed(4)}`);
        }
      });
      return { overlaps: Object.fromEntries(found), off };
    };
    const smash = await playFrames(
      page,
      cap,
      [["true", `"game/INSERT_PLY", "4b2>121*"`]],
      SELECTED_LIFT,
      ids
    );
    expect(smash.done).toBe(1);
    const flattened = smash.frames[smash.frames.length - 1].others[wall];
    expect(flattened.kind).toBe("flat");
    expect(faults(smash.frames)).toEqual({ overlaps: {}, off: [] });
    await atRest(page);
    const undone = await playFrames(
      page,
      cap,
      [["true", `"game/PREV", { half: false, times: 1 }`]],
      SELECTED_LIFT,
      ids
    );
    expect(undone.done).toBe(1);
    expect(undone.frames[undone.frames.length - 1].others[wall].kind).toBe(
      "wall"
    );
    expect(faults(undone.frames)).toEqual({ overlaps: {}, off: [] });
  });
});

// A smash, frame by frame on the scene's clock, from the first of `acts`
// (store actions, as playFrames's, each dispatched once the one before it
// is and `when` holds of the drawn wall, `w`) until nothing moves: every 2
// ms, and every 0.25 ms while the wall falls part-way stood on its own
// (`riding`). For each frame, its time in ms, the capstone `cap` and the
// wall `wall` as placed, where each is drawn (drawnExtent's lowest and
// highest points of its mesh as posed), whether the capstone rides the wall
// (`riding`: the wall standing part-way, not in the air, and the two in one
// place, give or take how far Stacking may set two pieces apart), whether
// their footprints overlap (`near`: the capstone's disc and the wall's
// footprint stood on its edge as far as it stands and turned by its yaw,
// each as a box), and the index of the act dispatched at it, if one was
const smashFrames = (page, cap, wall, acts) =>
  page.evaluate(
    async ([cap, wall, acts]) => {
      const { dimensions, stacking } = await window.app.$scene3d();
      const { FLAT_SIZE, FLAT_THICKNESS, CAP_DIAMETER } = dimensions;
      const scene = window.__vm.BoardScene.scene;
      const steps = acts.map(([when, act]) => [
        new Function("w", `return Boolean(${when})`),
        new Function(`return window.app.$store.dispatch(${act})`),
      ]);
      const standOf = (p) =>
        p.stand !== undefined ? p.stand : p.kind === "wall" ? 1 : 0;
      const near = (c, w) => {
        const a = (standOf(w) * Math.PI) / 2;
        const across =
          (FLAT_SIZE * Math.cos(a) + FLAT_THICKNESS * Math.sin(a)) / 2;
        const cos = Math.abs(Math.cos(w.yaw || 0));
        const sin = Math.abs(Math.sin(w.yaw || 0));
        const k = w.scale === undefined ? 1 : w.scale;
        const hx = (across * cos + (FLAT_SIZE / 2) * sin) * k;
        const hz = (across * sin + (FLAT_SIZE / 2) * cos) * k;
        const r = (CAP_DIAMETER / 2) * (c.scale === undefined ? 1 : c.scale);
        return Math.abs(c.x - w.x) < hx + r && Math.abs(c.z - w.z) < hz + r;
      };
      const riding = (c, w) =>
        !w.air &&
        w.stand !== undefined &&
        w.stand > 0 &&
        w.stand < 1 &&
        Math.hypot(c.x - w.x, c.z - w.z) <= 2 * stacking.JITTER_OFFSET + 1e-6;
      const now = performance.now.bind(performance);
      const t0 = now();
      let t = t0;
      performance.now = () => t;
      const frames = [];
      let done = 0;
      try {
        for (let i = 0; i < 6000; i++) {
          scene.drawNow();
          const pieces = scene.snapshot().pieces;
          const c = pieces.find((p) => p.id === cap);
          const w = pieces.find((p) => p.id === wall);
          const frame = {
            t: t - t0,
            c,
            w,
            cap: scene.drawnExtent(cap),
            wall: scene.drawnExtent(wall),
            riding: riding(c, w),
            near: near(c, w),
          };
          frames.push(frame);
          if (done < steps.length && steps[done][0](w)) {
            frame.act = done;
            await steps[done][1]();
            done++;
            await new Promise((resolve) => setTimeout(resolve, 50));
          } else if (done >= steps.length && !scene.stats().moving) {
            break;
          }
          t += frame.riding ? 0.25 : 2;
        }
      } finally {
        performance.now = now;
      }
      return { frames, done };
    },
    [cap, wall, acts]
  );

// Where a capstone and a wall it flattens pass into each other or part, as
// drawn, in smashFrames's frames. The capstone is never tilted, so nothing
// of it is lower than its base: wherever their footprints overlap (`near`),
// its base no lower than the wall's highest point (give or take HAIR, the
// most a corner of the drawn rounding is below the round it follows) means
// they do not meet. With `ride`, in each frame it rides the wall down, its
// base also no more than HAIR above that highest point, and the wall's
// lowest point on its own base: pressed onto it, not hovering. (That
// highest point is the wall's top edge, at one height all along it; it
// passes under the capstone's foot for most of the fall, and late in it,
// and with the pieces set askew, its ends reach out past the capstone's
// rim, at the height of its base.)
const HAIR = 0.002;
const smashFaults = (frames, ride = true) =>
  frames.flatMap(({ t, w, cap, wall, riding, near }) => {
    const gap = cap.bottom - wall.top;
    const at = `${t.toFixed(2)} ms`;
    const faults = [];
    if (near && gap < -HAIR) {
      faults.push(`${at}: capstone ${(-gap).toFixed(4)} into the wall`);
    }
    if (ride && riding) {
      const stand = `${at}, stand ${w.stand.toFixed(3)}`;
      if (gap > HAIR) {
        faults.push(`${stand}: capstone ${gap.toFixed(4)} over the wall`);
      }
      if (Math.abs(wall.bottom - w.y) > HAIR) {
        const off = (wall.bottom - w.y).toFixed(4);
        faults.push(`${stand}: wall ${off} over its base`);
      }
    }
    return faults;
  });

// A capstone on c3 and a wall on d3 (5×5), or b2's capstone on top of
// four and e2's wall on six, seven being over the carry limit (6×6), the
// capstone's player to move; each with the smash and a ply after it
const SMASHES = {
  bare: {
    tps: '[Size "5"]\n[TPS "x5/x5/x2,1C,2S,x/x5/x5 1 3"]',
    cap: "c3",
    plies: ["c3>", "a1"],
  },
  stack: {
    tps: '[Size "6"]\n[TPS "x6/x6/x6/x6/x,1121C,x2,121212S,x/x6 1 10"]',
    cap: "b2",
    plies: ["4b2>121*", "a1"],
  },
};
// Loads `smash` (SMASHES's) at the position before it, with Stacking at
// `stacking` and Buried Pieces mini, in 3D: the ids of its capstone and
// wall, and FLATTEN_TIME
const loadSmash = async (page, { tps, cap, plies }, stacking = 0) => {
  await loadPTN(page, tps);
  await setUI(page, "board3DBuried", "mini");
  await setUI(page, "board3DStacking", stacking);
  const ids = await page.evaluate(async (capAt) => {
    const pieces = Object.values(window.app.$store.state.game.board.pieces);
    const { motion } = await window.app.$scene3d();
    return {
      cap: pieces.find((p) => p.square === capAt && p.type === "cap").id,
      wall: pieces.find((p) => p.isStanding).id,
      FLATTEN_TIME: motion.FLATTEN_TIME,
    };
  }, cap);
  await page.evaluate(async (plies) => {
    const { dispatch } = window.app.$store;
    for (const ply of plies) {
      await dispatch("game/INSERT_PLY", ply);
    }
    await dispatch("game/FIRST");
  }, plies);
  await enter3D(page);
  return ids;
};
const unloadSmash = async (page) => {
  await setUI(page, "board3DBuried", "fade");
  await setUI(page, "board3DStacking", 0);
};
const NEXT = `"game/NEXT", { half: false, times: 1 }`;
const PREV = `"game/PREV", { half: false, times: 1 }`;

// The capstone flattening a wall rides it down on its top as drawn, never
// in it nor over it, the wall's corner on its base: on a bare square, on a
// stack that buries a piece as it comes, and for a wall flattened as it
// lands; squarely and set askew (Stacking 1); and undone, the wall stands
// up again under the capstone leaving without passing into it. The fall
// takes FLATTEN_TIME.
for (const stacking of [0, 1]) {
  for (const name of ["on a bare square", "on a stack", "as it lands"]) {
    test(`a capstone rides the wall it flattens down ${name} at Stacking ${stacking}`, async ({
      page,
    }) => {
      test.setTimeout(480000);
      const stood = name === "as it lands";
      try {
        let ids, acts;
        if (stood) {
          // Its wall played, and the smash while the wall is coming down
          // through the air to its square
          await loadPTN(page, '[Size "5"]\n\n1. a1 e5 2. Cc3 Sd3 3. c3>');
          await setUI(page, "board3DBuried", "mini");
          await setUI(page, "board3DStacking", stacking);
          await page.evaluate(() =>
            window.app.$store.dispatch("game/GO_TO_PLY", {
              plyID: 3,
              isDone: true,
            })
          );
          await enter3D(page);
          ids = await page.evaluate(async () => {
            const pieces = Object.values(
              window.app.$store.state.game.board.pieces
            );
            const { motion } = await window.app.$scene3d();
            return {
              cap: pieces.find((p) => p.square === "c3").id,
              wall: pieces.find((p) => p.isStanding).id,
              FLATTEN_TIME: motion.FLATTEN_TIME,
            };
          });
          await page.evaluate(() =>
            window.app.$store.dispatch("game/GO_TO_PLY", {
              plyID: 3,
              isDone: false,
            })
          );
          acts = [
            ["true", NEXT],
            ["w.air && w.y < 0.3", NEXT],
          ];
        } else {
          ids = await loadSmash(
            page,
            SMASHES[name === "on a stack" ? "stack" : "bare"],
            stacking
          );
          acts = [["true", NEXT]];
        }
        await atRest(page);
        const { cap, wall, FLATTEN_TIME } = ids;
        const smash = await smashFrames(page, cap, wall, acts);
        expect(smash.done).toBe(acts.length);
        expect(smashFaults(smash.frames)).toEqual([]);
        // It falls over FLATTEN_TIME, as the smash's slap is that long
        // after its first knock (sound/clack.js)
        const falling = smash.frames.filter((frame) => frame.riding);
        expect(falling.length).toBeGreaterThan(100);
        // (from the last frame before it to the first after it)
        const last = smash.frames.indexOf(falling[falling.length - 1]);
        const span = smash.frames[last + 1].t - falling[0].t;
        expect(Math.abs(span / 1000 - FLATTEN_TIME)).toBeLessThanOrEqual(
          0.0021
        );
        expect(smash.frames[smash.frames.length - 1].w.kind).toBe("flat");
        await atRest(page);
        if (!stood) {
          const undone = await smashFrames(page, cap, wall, [["true", PREV]]);
          expect(undone.done).toBe(1);
          expect(smashFaults(undone.frames, false)).toEqual([]);
          expect(undone.frames[undone.frames.length - 1].w.kind).toBe("wall");
          await atRest(page);
        }
      } finally {
        await unloadSmash(page);
      }
    });
  }
}

// A smash taken back, or stepped past, while its wall is still falling, at
// several points of its fall down to its last ms (the last 20 ms are past
// stand 0.25): played on, every frame from then on, the capstone never in
// the wall, whatever speed it had when the move was called back or the
// next one came
for (const which of ["bare", "stack"]) {
  for (const [step, act] of [
    ["undone", PREV],
    ["stepped past", NEXT],
  ]) {
    test(`a smash ${step} as its wall falls never takes the capstone into it (${which})`, async ({
      page,
    }) => {
      test.setTimeout(480000);
      try {
        const { cap, wall } = await loadSmash(page, SMASHES[which]);
        for (const stand of [0.8, 0.4, 0.15, 0.05, 0.01]) {
          await atRest(page);
          const run = await smashFrames(page, cap, wall, [
            ["true", NEXT],
            [`w.stand !== undefined && w.stand < ${stand}`, act],
          ]);
          expect(run.done, `at stand ${stand}`).toBe(2);
          const at = run.frames.find((frame) => frame.act === 1);
          expect(at.riding, `at stand ${stand}`).toBe(true);
          expect(smashFaults(run.frames, false), `at stand ${stand}`).toEqual(
            []
          );
          await atRest(page);
          await page.evaluate(() => window.app.$store.dispatch("game/FIRST"));
        }
      } finally {
        await unloadSmash(page);
      }
    });
  }
}

test("a touch forgets where the mouse was", async ({ browser, baseURL }) => {
  // A touchscreen with a mouse, from the start, as the pinch's
  const context = await browser.newContext({
    ...devices["Desktop Chrome"],
    hasTouch: true,
    baseURL,
  });
  const page = await context.newPage();
  try {
    const cdp = await context.newCDPSession(page);
    await openApp(page, { timeout: 120000 });
    await page.evaluate(
      (options) => (window.__sceneTest = options),
      CHEAP_SCENE
    );
    await setUI(page, "showPTN", false);
    await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
    await enter3D(page);
    // The mouse rests on a3
    const a3 = await drawnAt(page, await squareTop(page, "a3"));
    await page.mouse.move(a3.x, a3.y);
    await expect.poll(async () => (await store(page)).hovered).toBe("a3");
    const before = await store(page);
    // Every square the hover is set to from here on
    await page.evaluate(() => {
      window.__hovered = [];
      window.app.$store.watch(
        (state) => state.game.hoveredSquare,
        (coord) => window.__hovered.push(coord)
      );
    });
    // A tap on d4 plays a flat there
    const d4 = await drawnAt(page, await squareTop(page, "d4"));
    const touch = (type, points) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: points.map(([x, y], id) => ({ x, y, id })),
      });
    await touch("touchStart", [[d4.x, d4.y]]);
    await touch("touchEnd", []);
    await expect
      .poll(async () => (await store(page)).ply, { timeout: 30000 })
      .not.toBe(before.ply);
    await atRest(page);
    // The move changed what can be picked: the hover is not looked for
    // again at the mouse's old place
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(resolve))
    );
    const hovered = await page.evaluate(() => window.__hovered);
    expect(hovered).not.toContain("a3");
    expect((await store(page)).hovered).not.toBe("a3");
  } finally {
    await context.close();
  }
});

// Hovering over b2's tall stack where it is drawn over b3 or b4 hovers the
// square behind, as the board's surface lies, and a move of the stack under
// the still mouse leaves it there
test("a stack does not block hover over the square behind it", async ({
  page,
}) => {
  await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x6/x,1212121211,x4/x6 1 6"]');
  await enter3D(page);
  const top = await drawnAt(page, await squareTop(page, "b2"));
  // The square under that point with no pieces to pick
  const behind = await page.evaluate(async ({ x, y }) => {
    const { pick } = await window.app.$scene3d();
    const { BoardScene } = window.__vm;
    const rect = BoardScene.$el.getBoundingClientRect();
    const bare = { ...BoardScene.targets, reserve: [] };
    const hit = pick.pickScene(
      BoardScene.camera,
      [x - rect.left, y - rect.top],
      bare
    );
    return hit && hit.square;
  }, top);
  expect(["b3", "b4"]).toContain(behind);
  await page.mouse.move(top.x, top.y);
  await expect.poll(async () => (await store(page)).hovered).toBe(behind);
  // Six of the stack carried off and back: the same square throughout
  await page.evaluate(() =>
    window.app.$store.dispatch("game/INSERT_PLY", "6b2>")
  );
  await atRest(page);
  expect((await store(page)).hovered).toBe(behind);
  await page.evaluate(() =>
    window.app.$store.dispatch("game/PREV", { half: false, times: 1 })
  );
  await atRest(page);
  expect((await store(page)).hovered).toBe(behind);
});

// The reserve is still picked, and changes with a move: a mouse held still
// over white's flats, white to move, shows the pointer; once white has
// moved, it does not. Unanimated, so that no animation's end (`settled`)
// looks again: BoardScene's `targets` event does
test("the cursor follows a move under a still mouse over the reserve", async ({
  page,
}) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await enter3D(page);
  // The top of white's pile of flats
  const id = await page.evaluate(() => {
    const { BoardScene } = window.__vm;
    const { pieces } = window.app.$store.state.game.board;
    const top = {};
    BoardScene.targets.reserve.forEach((stack) => (top[stack.id] = true));
    return Object.keys(top).find(
      (id) => pieces[id].color === 1 && !pieces[id].isCapstone
    );
  });
  expect(id).toBeTruthy();
  const at = await drawnAt(page, await pieceTop(page, id));
  const cursor = () =>
    page.evaluate(
      () => getComputedStyle(document.querySelector(".board-space")).cursor
    );
  await page.mouse.move(at.x, at.y);
  await expect.poll(cursor).toBe("pointer");
  await setUI(page, "animateBoard", false);
  try {
    await page.evaluate(() =>
      window.app.$store.dispatch("game/INSERT_PLY", "c3")
    );
    await atRest(page);
    await expect.poll(cursor).not.toBe("pointer");
  } finally {
    await setUI(page, "animateBoard", true);
  }
});

test("the last move is marked on the board", async ({ page }) => {
  // Pixels are compared: the scene as the app draws it
  await sceneQuality(page, { full: true });
  await resetView3D(page);
  // These tests tilt the board with boardRotation: Tilt, not the default
  // Turntable
  await setUI(page, "board3DRotation", "tilt");
  await setUI(page, "showPTN", false);
  // b2 is the last ply; d4 is a square of b2's colour with nothing on it
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5 2. c3 Sc4 3. Cd3 a2 4. d3< b2');
  await enter3D(page);
  await expect
    .poll(() =>
      page.evaluate(
        () => window.__vm.BoardScene.scene.snapshot().squareMarks.b2
      )
    )
    .toEqual({ current: 0.75 });
  const result = await page.evaluate(async () => {
    const { camera } = await window.app.$scene3d();
    const { BoardScene } = window.__vm;
    const { scene } = BoardScene;
    const shot = scene.snapshot();
    const corner = (coord) => {
      const square = shot.squares.find((s) => s.coord === coord);
      return scene.readPixel(
        ...camera.project(BoardScene.camera, [
          square.x - 0.4,
          0,
          square.z + 0.4,
        ])
      );
    };
    const same =
      shot.squares.find((s) => s.coord === "b2").color ===
      shot.squares.find((s) => s.coord === "d4").color;
    const hex = window.app.$store.state.ui.theme.colors.primary;
    const n = parseInt(hex.slice(1, 7), 16);
    return {
      same,
      primary: [(n >> 16) & 255, (n >> 8) & 255, n & 255],
      marked: corner("b2"),
      plain: corner("d4"),
    };
  });
  expect(result.same, "b2 and d4 the same colour").toBe(true);
  const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
  const marked = distance(result.marked, result.primary);
  const plain = distance(result.plain, result.primary);
  expect(
    plain - marked,
    `b2 ${result.marked}, d4 ${result.plain}`
  ).toBeGreaterThanOrEqual(10);
});

test("a flip fades the squares' marks by place", async ({ page }) => {
  await loadPTN(page, '[Size "5"]');
  await enter3D(page);
  const stats = () => page.evaluate(() => window.__vm.BoardScene.scene.stats());
  try {
    await page.evaluate(async () => {
      const { dispatch } = window.app.$store;
      await dispatch("game/SET_HIGHLIGHTER_ENABLED", true);
      await dispatch("game/SET_POSITION_ANNOTATIONS", {
        squares: { a4: "#ff0000" },
      });
    });
    await expect
      .poll(async () => {
        const { animating, highlights } = await stats();
        return !animating && highlights;
      })
      .toBe(1);
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0.1));
    await setUI(page, "boardTransform", [0, 1]);
    // The a4 place fading out and the e4 place, where a4 now is, fading in
    await expect
      .poll(async () => {
        const { animating, highlights } = await stats();
        return animating ? highlights : "at rest";
      })
      .toBe(2);
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
    await expect
      .poll(async () => {
        const { animating, highlights } = await stats();
        return !animating && highlights;
      })
      .toBe(1);
  } finally {
    await page.evaluate(async () => {
      const { dispatch } = window.app.$store;
      const { BoardScene } = window.__vm;
      if (BoardScene.scene) BoardScene.scene.setTimeScale(1);
      await dispatch("game/SET_POSITION_ANNOTATIONS", { squares: {} });
    });
    await setUI(page, "boardTransform", [0, 0]);
  }
});

test("roads are drawn on the 3D board, through turns and flips", async ({
  page,
}) => {
  // Partial Roads on (off by default), for the connections
  await setUI(page, "showRoads", true);
  // A road across rank 3: five centres, five east arms (e3's to the edge)
  // and a3's west arm; and a2 below a3: its centre, and its north arm up to a3
  await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/1,1,1,1,1/1,x4/x5 2 3"]');
  await enter3D(page);
  const shown = () =>
    page.evaluate(async () => {
      const { marks } = await window.app.$scene3d();
      const { state } = window.app.$store;
      const { scene } = window.__vm.BoardScene;
      const { animating, roads } = scene.stats();
      return {
        given:
          JSON.stringify(scene.snapshot().roads) ===
          JSON.stringify(marks.roadMarks({ ui: state.ui, game: state.game })),
        roads: animating ? "animating" : roads,
      };
    });
  // Where segments are drawn, against the squares as drawn: with E the step
  // from b3 to c3 and N its quarter turn toward rank 4, b3's east arm runs
  // from b3's centre + E/6 to c3's centre - E/6, a third wide; e3's, on the
  // east edge, from e3's centre + E/6 to the edge; a3's west arm from the
  // west edge to a3's centre - E/6
  const placed = () =>
    page.evaluate(() => {
      const shot = window.__vm.BoardScene.scene.snapshot();
      const at = (coord) => shot.squares.find((s) => s.coord === coord);
      const b3 = at("b3");
      const c3 = at("c3");
      const b4 = at("b4");
      const E = [c3.x - b3.x, c3.z - b3.z];
      const N = [b4.x - b3.x, b4.z - b3.z];
      // A rectangle from u0 to u1 along E and v0 to v1 along N of `coord`
      const rect = (coord, u0, u1, v0, v1) => {
        const { x, z } = at(coord);
        const u = (u0 + u1) / 2;
        const v = (v0 + v1) / 2;
        const size = (axis) =>
          Math.abs(E[axis]) * (u1 - u0) + Math.abs(N[axis]) * (v1 - v0);
        return {
          x: x + u * E[0] + v * N[0],
          z: z + u * E[1] + v * N[1],
          sx: size(0),
          sz: size(1),
        };
      };
      const segment = (coord, part) => {
        const found = shot.roadSegments.find(
          (s) => s.coord === coord && s.part === part
        );
        return found && { x: found.x, z: found.z, sx: found.sx, sz: found.sz };
      };
      const round = (r) =>
        r &&
        Object.fromEntries(
          Object.entries(r).map(([k, n]) => [
            k,
            Math.round(n * 1000) / 1000 || 0,
          ])
        );
      return [
        ["b3", "e", rect("b3", 1 / 6, 5 / 6, -1 / 6, 1 / 6)],
        ["e3", "e", rect("e3", 1 / 6, 1 / 2, -1 / 6, 1 / 6)],
        ["a3", "w", rect("a3", -1 / 2, -1 / 6, -1 / 6, 1 / 6)],
        ["a2", "n", rect("a2", -1 / 6, 1 / 6, 1 / 6, 5 / 6)],
      ].map(([coord, part, want]) => ({
        coord,
        part,
        got: round(segment(coord, part)),
        want: round(want),
      }));
    });
  const expectPlaced = async (transform) =>
    (await placed()).forEach(({ coord, part, got, want }) =>
      expect(got, `${coord} ${part} at ${transform}`).toEqual(want)
    );
  try {
    await expect.poll(shown).toEqual({ given: true, roads: 14 });
    await expectPlaced([0, 0]);
    for (const transform of [
      [1, 0],
      [2, 0],
      [3, 0],
      [0, 1],
      [1, 1],
      [2, 1],
      [3, 1],
    ]) {
      await setUI(page, "boardTransform", transform);
      // A turn takes seconds under software rendering
      await expect
        .poll(shown, { timeout: 30000 })
        .toEqual({ given: true, roads: 14 });
      await expectPlaced(transform);
    }
    // Roads off, the game over: the road stays
    // (the winning road's 11 segments, not a2's)
    await setUI(page, "showRoads", false);
    await expect.poll(shown).toEqual({ given: true, roads: 11 });
    // No road, roads off: none
    await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/1,1,1,x2/x5/x5 2 3"]');
    await expect.poll(shown).toEqual({ given: true, roads: 0 });
  } finally {
    await setUI(page, "showRoads", false);
    await setUI(page, "boardTransform", [0, 0]);
  }
});

// As Square.vue's rules: a segment fades in on the road-in curve, slow to
// start, where the square shows its connections (Road Connections on); a
// completed road shown with them off fades in on road-out, quick to start.
// e3, empty before 5. e3 completes the road, with the fade slowed to 30 s.
test("a road's segments fade in on 2D's curves", async ({ page }) => {
  await loadPTN(
    page,
    '[Size "5"]\n[TPS "x5/x5/1,1,1,1,x/x5/2,2,2,2,x 1 5"]\n\n5. e3'
  );
  await enter3D(page);
  // e3's centre, as drawn, while the fade runs
  const e3 = () =>
    page.evaluate(() => {
      const { scene } = window.__vm.BoardScene;
      const found = scene
        .snapshot()
        .roadSegments.find((s) => s.coord === "e3" && s.part === "center");
      return {
        animating: scene.stats().animating,
        opacity: found ? found.opacity : 0,
      };
    });
  const fadeIn = async (showRoads) => {
    await setUI(page, "showRoads", showRoads);
    await page.evaluate(() =>
      window.app.$store.dispatch("game/PREV", { half: false, times: 1 })
    );
    await atRest(page);
    expect((await e3()).opacity).toBe(0);
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0.01));
    await page.evaluate(() => window.app.$store.dispatch("game/LAST"));
  };
  try {
    // Road-out: past 0.15 of its way within the first percent of its time
    await fadeIn(false);
    await expect
      .poll(async () => {
        const { animating, opacity } = await e3();
        return animating && opacity > 0.15 * 0.8;
      })
      .toBe(true);
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
    // Road-in: still under a hundredth of its way at a twentieth of its time
    await fadeIn(true);
    await page.waitForTimeout(1500);
    const { animating, opacity } = await e3();
    expect(animating).toBe(true);
    expect(opacity).toBeLessThan(0.01 * 0.8);
  } finally {
    await page.evaluate(() => {
      const { scene } = window.__vm.BoardScene;
      if (scene) scene.setTimeScale(1);
    });
    await setUI(page, "showRoads", false);
  }
});

test("hovering and highlighting leave the board at rest", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await enter3D(page);
  const frames = () =>
    page.evaluate(() => window.__vm.BoardScene.scene.stats().frames);
  // Once nothing animates, no frame is drawn for a second
  const rests = async () => {
    await expect
      .poll(
        () =>
          page.evaluate(() => window.__vm.BoardScene.scene.stats().animating),
        { timeout: 30000 }
      )
      .toBe(false);
    await expect
      .poll(
        async () => {
          const before = await frames();
          await page.waitForTimeout(1000);
          return (await frames()) - before;
        },
        { timeout: 30000 }
      )
      .toBe(0);
  };
  const a3 = await drawnAt(page, await squareTop(page, "a3"));
  await page.mouse.move(a3.x, a3.y);
  await expect
    .poll(() =>
      page.evaluate(
        () => window.__vm.BoardScene.scene.snapshot().squareMarks.a3
      )
    )
    .toBeTruthy();
  await rests();
  await page.evaluate(async () => {
    const { dispatch } = window.app.$store;
    await dispatch("game/SET_HIGHLIGHTER_ENABLED", true);
    await dispatch("game/SET_POSITION_ANNOTATIONS", {
      squares: { b4: "#ff0000" },
    });
  });
  await expect
    .poll(() =>
      page.evaluate(
        () => window.__vm.BoardScene.scene.snapshot().squareMarks.b4
      )
    )
    .toBeTruthy();
  await rests();
  await page.evaluate(() =>
    window.app.$store.dispatch("game/SET_POSITION_ANNOTATIONS", { squares: {} })
  );
});

// Each piece drawn on the board, by square, bottom up: [id, y, lifted]
const drawnStacks = (page) =>
  page.evaluate(() => {
    const shot = window.__vm.BoardScene.scene.snapshot();
    const stacks = {};
    shot.pieces
      .filter((p) => p.square)
      .sort((a, b) => a.y - b.y)
      .forEach((p) =>
        (stacks[p.square] = stacks[p.square] || []).push([
          p.id,
          Math.round(p.y * 1e6) / 1e6,
          Boolean(p.lifted),
        ])
      );
    return stacks;
  });

// Where the store says each piece on the board is drawn: at its level, and
// lifted while it is selected
const expectedStacks = (page) =>
  page.evaluate(async () => {
    const { dimensions } = await window.app.$scene3d();
    const { pieces } = window.app.$store.state.game.board;
    const stacks = {};
    Object.values(pieces)
      .filter((p) => p.square)
      .sort((a, b) => a.z - b.z)
      .forEach((p) =>
        (stacks[p.square] = stacks[p.square] || []).push([
          p.id,
          Math.round(
            (p.z * dimensions.FLAT_THICKNESS +
              (p.isSelected ? dimensions.SELECTED_LIFT : 0)) *
              1e6
          ) / 1e6,
          Boolean(p.isSelected),
        ])
      );
    return stacks;
  });

// The stack counts on the pieces, by square: [text, y], with the drawn top
// of the square's pieces
const countsOn = (page) =>
  page.evaluate(async () => {
    const { dimensions } = await window.app.$scene3d();
    const shot = window.__vm.BoardScene.scene.snapshot();
    const result = {};
    shot.counts.forEach(({ pieceId, text, y }) => {
      const piece = shot.pieces.find((p) => p.id === pieceId);
      const top = Math.max(
        ...shot.pieces
          .filter((p) => p.square === piece.square)
          .map((p) => p.y + dimensions.PIECE_HEIGHT[p.kind])
      );
      result[piece.square] = { text, above: Math.round((y - top) * 1e4) };
    });
    return result;
  });

test("a stack in hand is lifted and counted", async ({ page }) => {
  await setUI(page, "stackCounts", false);
  await setUI(page, "centerStackCounts", true);
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5 2. c3 Sc4 3. Cd3 a2 4. d3< b2');
  await enter3D(page);
  const resting = await expectedStacks(page);
  expect(await drawnStacks(page)).toEqual(resting);
  expect(await countsOn(page)).toEqual({});

  // c3's flat and capstone rise, counted on the capstone's lifted top
  await tapSquare(page, "c3");
  await expect.poll(() => expectedStacks(page)).not.toEqual(resting);
  const held = await expectedStacks(page);
  expect(held.c3.map(([, , lifted]) => lifted)).toEqual([true, true]);
  await expect.poll(() => drawnStacks(page), { timeout: 30000 }).toEqual(held);
  await expect
    .poll(() => countsOn(page), { timeout: 30000 })
    .toEqual({ c3: { text: "2", above: 20 } });

  // One dropped on d3; the other, still in hand, lifted over d3
  await tapSquare(page, "d3");
  await expect
    .poll(() =>
      page.evaluate(() => window.app.$store.state.game.selected.squares.length)
    )
    .toBe(2);
  const moving = await expectedStacks(page);
  expect(moving.d3.map(([, , lifted]) => lifted)).toEqual([false, true]);
  await expect
    .poll(() => drawnStacks(page), { timeout: 30000 })
    .toEqual(moving);
  await expect
    .poll(() => countsOn(page), { timeout: 30000 })
    .toEqual({ d3: { text: "1", above: 20 } });

  // Escape: everything back where it was, nothing lifted
  await page.keyboard.press("Escape");
  await expect
    .poll(() => drawnStacks(page), { timeout: 30000 })
    .toEqual(resting);

  // The reserve's piece chosen is lifted, and let go with Escape
  const liftedIds = () =>
    page.evaluate(() =>
      window.__vm.BoardScene.scene
        .snapshot()
        .pieces.filter((p) => p.lifted)
        .map((p) => p.id)
    );
  await page.evaluate(() =>
    window.app.$store.dispatch("game/SELECT_PIECE", { type: "flat" })
  );
  await expect.poll(liftedIds, { timeout: 30000 }).toHaveLength(1);
  await page.keyboard.press("Escape");
  await expect.poll(liftedIds, { timeout: 30000 }).toEqual([]);
  await atRest(page);
  expect(await drawnStacks(page)).toEqual(resting);
  await setUI(page, "centerStackCounts", false);
});

test("the lift eases, and snaps without Board Animation", async ({ page }) => {
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5');
  await enter3D(page);
  const next = await page.evaluate(() => {
    const { pieces } = window.app.$store.state.game.board;
    // White's next flat: the unplayed one of the lowest index
    return Object.values(pieces)
      .filter((p) => !p.square && p.color === 1 && p.type === "flat")
      .sort((a, b) => a.index - b.index)[0].id;
  });
  const drawnY = () =>
    page.evaluate(
      (id) =>
        window.__vm.BoardScene.scene.snapshot().pieces.find((p) => p.id === id)
          .y,
      next
    );
  const { rest, lift } = await page.evaluate(async (id) => {
    const { dimensions } = await window.app.$scene3d();
    const shot = window.__vm.BoardScene.scene.snapshot();
    return {
      rest: shot.pieces.find((p) => p.id === id).y,
      lift: dimensions.SELECTED_LIFT,
    };
  }, next);
  // A slow clock: the lift is caught on its way up
  await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0.01));
  try {
    await page.evaluate(() =>
      window.app.$store.dispatch("game/SELECT_PIECE", { type: "flat" })
    );
    await expect
      .poll(
        async () => {
          const y = await drawnY();
          return y > rest + 1e-6 && y < rest + lift - 1e-6;
        },
        { timeout: 30000 }
      )
      .toBe(true);
  } finally {
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
  }
  await expect.poll(drawnY, { timeout: 30000 }).toBeCloseTo(rest + lift, 6);
  // Without Board Animation it drops back at once, however slow the clock
  await setUI(page, "animateBoard", false);
  await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0.001));
  try {
    await page.evaluate(() => window.app.$store.dispatch("game/CANCEL_MOVE"));
    await expect.poll(drawnY, { timeout: 30000 }).toBeCloseTo(rest, 6);
    expect(
      await page.evaluate(() => window.__vm.BoardScene.scene.stats().animating)
    ).toBe(false);
  } finally {
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
    await setUI(page, "animateBoard", true);
  }
});

const POSITION = '[Size "5"]\n\n1. a1 e5 2. c3 Sc4 3. Cd3 a2 4. d3< b2';

// The scene's stats now
const sceneStats = (page) =>
  page.evaluate(() => window.__vm.BoardScene.scene.stats());

// Runs the scene's clock k times as fast
const timeScale = (page, k) =>
  page.evaluate((k) => window.__vm.BoardScene.scene.setTimeScale(k), k);

// The pieces as drawn, and as the store places them (with the scale the
// snapshot reports, 1 by default)
// (A flat or capstone keeps its own yaw, a quarter turn's multiple, which
// its shape doesn't show: layout.carryYaws. Where the one drawn is such,
// it is the one placed.)
const drawnAndPlaced = (page) =>
  page.evaluate(async () => {
    const { layout } = await window.app.$scene3d();
    const { state } = window.app.$store;
    const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const drawn = window.__vm.BoardScene.scene.snapshot().pieces;
    const quarters = (yaw) => (2 * yaw) / Math.PI;
    const ownYaw = (p) => {
      const shown = drawn.find((q) => q.id === p.id);
      return shown &&
        p.kind !== "wall" &&
        Math.abs(quarters(shown.yaw) - Math.round(quarters(shown.yaw))) < 1e-9
        ? shown.yaw
        : p.yaw;
    };
    return {
      drawn,
      placed: layout
        .pieceTransforms({
          pieces: state.game.board.pieces,
          config: state.game.config,
          transform: state.ui.boardTransform,
          showUnplayed: state.ui.unplayedPieces,
          buried: state.ui.board3DBuried,
        })
        .map((p) => ({
          ...p,
          yaw: ownYaw(p),
          scale: p.scale === undefined ? 1 : p.scale,
        }))
        .sort(byId),
    };
  });
const expectAtPosition = async (page) => {
  const { drawn, placed } = await drawnAndPlaced(page);
  expect(drawn).toEqual(placed);
};

// `action` ([type, payload]) dispatched, and done with once the pieces have
// been drawn moving and have come to rest
const moves = async (page, [type, payload]) => {
  // Slowed, so that the motion is seen under way
  await timeScale(page, 0.2);
  try {
    await page.evaluate(
      ([type, payload]) => window.app.$store.dispatch(type, payload),
      [type, payload]
    );
    await expect
      .poll(async () => (await sceneStats(page)).moving, { timeout: 30000 })
      .toBeGreaterThan(0);
  } finally {
    await timeScale(page, 1);
  }
  await expect
    .poll(async () => (await sceneStats(page)).animating, { timeout: 30000 })
    .toBe(false);
};

// `action` dispatched on a stopped clock: the pieces must be where they
// belong at once, nothing moving
const jumps = async (page, [type, payload]) => {
  await timeScale(page, 0);
  try {
    const before = JSON.stringify((await drawnAndPlaced(page)).placed);
    await page.evaluate(
      ([type, payload]) => window.app.$store.dispatch(type, payload),
      [type, payload]
    );
    await expect
      .poll(
        async () => {
          const { drawn, placed } = await drawnAndPlaced(page);
          return (
            JSON.stringify(placed) !== before &&
            JSON.stringify(drawn) === JSON.stringify(placed)
          );
        },
        { timeout: 30000 }
      )
      .toBe(true);
    expect((await sceneStats(page)).moving).toBe(0);
  } finally {
    await timeScale(page, 1);
  }
};

test("every motion ends at the position", async ({ page }) => {
  await loadPTN(page, POSITION);
  await enter3D(page);
  const cases = [
    [["game/INSERT_PLY", "e1"]],
    [["game/INSERT_PLY", "2c3<11"]],
    [["game/INSERT_PLY", "1c3+"]],
    [["game/PREV", { half: false, times: 1 }]],
    [
      ["game/PREV", { half: false, times: 1 }],
      ["game/NEXT", { half: false, times: 1 }],
    ],
  ];
  for (const actions of cases) {
    await loadPTN(page, POSITION);
    await atRest(page);
    await expectAtPosition(page);
    for (const action of actions) {
      await moves(page, action);
      await expectAtPosition(page);
    }
  }
  // An undo runs without board animation, as on the 2D board: it jumps
  await loadPTN(page, POSITION);
  await atRest(page);
  await moves(page, ["game/INSERT_PLY", "e1"]);
  await jumps(page, ["game/UNDO"]);
  await expectAtPosition(page);
});

test("landings agree with the sounds", async ({ page }) => {
  await loadPTN(page, POSITION);
  await enter3D(page);
  const sound = await page.evaluate(() => {
    const { ui } = window.app.$store.state;
    return [ui.sound, ui.soundVolume];
  });
  await page.evaluate(() => window.app.$sound.player.setContextFactory(null));
  await setUI(page, "sound", "moves");
  await setUI(page, "soundVolume", 80);
  try {
    await page.evaluate(() => (window.app.$sound.player.history.length = 0));
    await page.evaluate(() =>
      window.app.$store.dispatch("game/INSERT_PLY", "2c3<11")
    );
    await expect
      .poll(
        () => page.evaluate(() => window.app.$sound.player.history.length),
        { timeout: 30000 }
      )
      .toBe(2);
    const heard = await page.evaluate(() =>
      window.app.$sound.player.history.map(({ at }) => at.toFixed(2))
    );
    expect(heard).toEqual(["0.30", "0.39"]);
    await expect
      .poll(
        () => page.evaluate(() => window.__vm.BoardScene.scene.landings()),
        { timeout: 30000 }
      )
      .toHaveLength(2);
    const landings = await page.evaluate(() =>
      window.__vm.BoardScene.scene.landings()
    );
    expect(landings[0]).toBeCloseTo(0.3, 6);
    expect(landings[1]).toBeCloseTo(0.39, 6);
  } finally {
    await setUI(page, "sound", sound[0]);
    await setUI(page, "soundVolume", sound[1]);
  }
});

// The pieces in hand (lifted) as drawn now, by id: [x, y, z]
const heldDrawn = (page, ids) =>
  page.evaluate((ids) => {
    const shot = window.__vm.BoardScene.scene.snapshot();
    return {
      moving: shot.moving,
      held: ids.map((id) => {
        const p = shot.pieces.find((p) => p.id === id);
        return [p.x, p.y, p.z];
      }),
    };
  }, ids);
const liftedIds = (page) =>
  page.evaluate(() =>
    window.__vm.BoardScene.scene
      .snapshot()
      .pieces.filter((p) => p.lifted)
      .map((p) => p.id)
  );
const tapTo = (page, square) =>
  page.evaluate(
    (square) => window.app.$store.dispatch("game/SELECT_SQUARE", { square }),
    square
  );

test("a stack in hand slides on to the next square, never hopping", async ({
  page,
}) => {
  // b1, three pieces; c1, two
  await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x5/x5/x,121,12,x2 1 10"]');
  await enter3D(page);
  await tapTo(page, "b1");
  await atRest(page);
  const ids = await liftedIds(page);
  expect(ids).toHaveLength(3);
  const start = (await heldDrawn(page, ids)).held;
  // Slowed: it takes 30 s, however slowly frames come
  await timeScale(page, 0.01);
  const samples = [];
  try {
    await tapTo(page, "c1");
    for (let i = 0; i < 400; i++) {
      const { moving, held } = await heldDrawn(page, ids);
      if (!moving && samples.length) break;
      if (moving) samples.push(held);
      await page.waitForTimeout(100);
    }
  } finally {
    await timeScale(page, 1);
  }
  await expect
    .poll(async () => (await sceneStats(page)).animating, { timeout: 30000 })
    .toBe(false);
  await expectAtPosition(page);
  // Two stay in hand, over c1; one is set down on c1
  const still = await liftedIds(page);
  expect(still).toHaveLength(2);
  const end = (await heldDrawn(page, ids)).held;
  // Seen on the way, and each held piece's height between where it started
  // and where it ends, at every moment
  const between = samples.filter((held) =>
    held.some(([x], i) => x > start[i][0] + 0.2 && x < end[i][0] - 0.2)
  );
  expect(between.length).toBeGreaterThan(0);
  samples.forEach((held) =>
    still.forEach((id) => {
      const i = ids.indexOf(id);
      const [low, high] = [start[i][1], end[i][1]].sort((a, b) => a - b);
      expect(held[i][1]).toBeGreaterThanOrEqual(low - 1e-6);
      expect(held[i][1]).toBeLessThanOrEqual(high + 1e-6);
    })
  );
  await page.evaluate(() => window.app.$store.dispatch("game/CANCEL_MOVE"));
});

test("landings agree with the sounds for a move made by taps", async ({
  page,
}) => {
  await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x5/x5/x,121,12,x2 1 10"]');
  await enter3D(page);
  const sound = await page.evaluate(() => {
    const { ui } = window.app.$store.state;
    return [ui.sound, ui.soundVolume];
  });
  await page.evaluate(() => window.app.$sound.player.setContextFactory(null));
  await setUI(page, "sound", "moves");
  await setUI(page, "soundVolume", 80);
  try {
    await tapTo(page, "b1");
    await atRest(page);
    // On to c1, setting one down there; on to d1, the same; the last to e1
    for (const square of ["c1", "d1", "e1"]) {
      await page.evaluate(() => (window.app.$sound.player.history.length = 0));
      await tapTo(page, square);
      await expect
        .poll(
          () => page.evaluate(() => window.app.$sound.player.history.length),
          { timeout: 30000 }
        )
        .toBe(1);
      const heard = await page.evaluate(() =>
        window.app.$sound.player.history.map(({ at }) => at.toFixed(2))
      );
      expect(heard, square).toEqual(["0.30"]);
      const landings = await page.evaluate(() =>
        window.__vm.BoardScene.scene.landings()
      );
      expect(landings, square).toHaveLength(1);
      expect(landings[0], square).toBeCloseTo(0.3, 6);
      await atRest(page);
    }
    // Called back from two squares away: the pieces set down on c1 and d1,
    // and the one over d1, return to b1 together, as one sound
    await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x5/x5/x,121,12,x2 1 10"]');
    await atRest(page);
    for (const square of ["b1", "c1", "d1"]) {
      await tapTo(page, square);
      await atRest(page);
    }
    await page.evaluate(() => (window.app.$sound.player.history.length = 0));
    await page.evaluate(() => window.app.$store.dispatch("game/CANCEL_MOVE"));
    await expect
      .poll(
        () => page.evaluate(() => window.app.$sound.player.history.length),
        { timeout: 30000 }
      )
      .toBe(1);
    expect(
      await page.evaluate(() =>
        window.app.$sound.player.history.map(({ at }) => at.toFixed(2))
      )
    ).toEqual(["0.30"]);
    const back = await page.evaluate(() =>
      window.__vm.BoardScene.scene.landings()
    );
    expect(back).toHaveLength(1);
    expect(back[0]).toBeCloseTo(0.3, 6);
    await atRest(page);
    await expectAtPosition(page);
  } finally {
    await setUI(page, "sound", sound[0]);
    await setUI(page, "soundVolume", sound[1]);
  }
});

// The same as a move made by taps, with the move hotkeys: the number keys
// set pieces down on the hovered square, then on the next one along
test("landings agree with the sounds for a move made by hotkeys", async ({
  page,
}) => {
  await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x5/x5/x,121,12,x2 1 10"]');
  await enter3D(page);
  const sound = await page.evaluate(() => {
    const { ui } = window.app.$store.state;
    return [ui.sound, ui.soundVolume];
  });
  // A key press is a gesture that starts audio, and the page is shared: a
  // context that never starts keeps the first touch for the specs after
  // this one (piece-sounds' "the first touch starts audio"); the requests
  // are recorded all the same
  await page.evaluate(() =>
    window.app.$sound.player.setContextFactory(() => ({
      state: "suspended",
      currentTime: 0,
      destination: {},
      resume: () => new Promise(() => {}),
      close: () => Promise.resolve(),
      createBuffer: () => ({ copyToChannel() {} }),
      createGain: () => ({ gain: {}, connect() {} }),
      createBufferSource: () => ({ connect() {}, start() {} }),
    }))
  );
  await setUI(page, "sound", "moves");
  await setUI(page, "soundVolume", 80);
  const key = async (square, name) => {
    if (square) {
      await page.evaluate(
        (square) => window.app.$store.dispatch("game/HOVER_SQUARE", square),
        square
      );
    }
    await page.keyboard.press(name);
  };
  try {
    await key("b1", "3");
    await expect.poll(async () => (await store(page)).selected).toBe(3);
    await atRest(page);
    // One set down on c1, then one on d1, then the last on e1
    for (const [square, name] of [
      ["c1", "1"],
      [null, "1"],
      [null, "1"],
    ]) {
      await page.evaluate(() => (window.app.$sound.player.history.length = 0));
      await key(square, name);
      await expect
        .poll(
          () => page.evaluate(() => window.app.$sound.player.history.length),
          { timeout: 30000 }
        )
        .toBe(1);
      expect(
        await page.evaluate(() =>
          window.app.$sound.player.history.map(({ at }) => at.toFixed(2))
        )
      ).toEqual(["0.30"]);
      const landings = await page.evaluate(() =>
        window.__vm.BoardScene.scene.landings()
      );
      expect(landings).toHaveLength(1);
      expect(landings[0]).toBeCloseTo(0.3, 6);
      await atRest(page);
    }
    expect(
      await page.evaluate(() => window.app.$store.state.game.position.ply.text)
    ).toBe("3b1>111");
    await expectAtPosition(page);
  } finally {
    await page.evaluate(() => window.app.$sound.player.setContextFactory(null));
    await setUI(page, "sound", sound[0]);
    await setUI(page, "soundVolume", sound[1]);
  }
});

// Pieces set back down on the stack's own square by the move hotkeys sound
// as they land there, once: each set down, and the rest as Escape lets them
// go
test("pieces set down in place by hotkeys sound as they land, once", async ({
  page,
}) => {
  await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x5/x5/x,121,12,x2 1 10"]');
  await enter3D(page);
  const sound = await page.evaluate(() => {
    const { ui } = window.app.$store.state;
    return [ui.sound, ui.soundVolume];
  });
  // As in the test above: a context that never starts, its requests
  // recorded all the same
  await page.evaluate(() =>
    window.app.$sound.player.setContextFactory(() => ({
      state: "suspended",
      currentTime: 0,
      destination: {},
      resume: () => new Promise(() => {}),
      close: () => Promise.resolve(),
      createBuffer: () => ({ copyToChannel() {} }),
      createGain: () => ({ gain: {}, connect() {} }),
      createBufferSource: () => ({ connect() {}, start() {} }),
    }))
  );
  await setUI(page, "sound", "moves");
  await setUI(page, "soundVolume", 80);
  const heard = () =>
    page.evaluate(() =>
      window.app.$sound.player.history.map(({ at }) => at.toFixed(2))
    );
  const clear = () =>
    page.evaluate(() => (window.app.$sound.player.history.length = 0));
  // b1's pieces, bottom first
  const ids = await page.evaluate(() =>
    Object.values(window.app.$store.state.game.board.pieces)
      .filter((p) => p.square === "b1")
      .sort((a, b) => a.z - b.z)
      .map((p) => p.id)
  );
  expect(ids).toHaveLength(3);
  try {
    await page.evaluate(() =>
      window.app.$store.dispatch("game/HOVER_SQUARE", "b1")
    );
    await page.keyboard.press("3");
    await expect.poll(async () => (await store(page)).selected).toBe(3);
    await atRest(page);

    // The bottom one set back down: it lands on the board when its sound
    // plays, and only it sounds
    await clear();
    await timeScale(page, 0);
    let landed;
    let start;
    try {
      await page.keyboard.press("1");
      await expect
        .poll(async () => (await sceneStats(page)).moving, { timeout: 30000 })
        .toBeGreaterThan(0);
      start = await page.evaluate(() => window.__vm.BoardScene.scene.now());
      landed = await holdShade(page, ids[0], "p.y <= 1e-6");
      landed.at = await page.evaluate(() => window.__vm.BoardScene.scene.now());
    } finally {
      await timeScale(page, 1);
    }
    expect(landed).not.toBe(null);
    expect(landed.at - start).toBeCloseTo(0.3, 1);
    await atRest(page);
    expect(await heard()).toEqual(["0.30"]);
    expect(await store(page)).toMatchObject({ selected: 2 });

    // Escape: the two still in hand come down on it together, as one sound
    await clear();
    await page.keyboard.press("Escape");
    await expect.poll(heard, { timeout: 30000 }).toEqual(["0.30"]);
    await atRest(page);
    expect(await heard()).toEqual(["0.30"]);
    expect(
      await page.evaluate(() =>
        window.app.$sound.player.history.map(({ name }) => name)
      )
    ).toEqual(["flatStack"]);
    expect(await store(page)).toMatchObject({ selected: 0 });
    await expectAtPosition(page);
  } finally {
    await page.evaluate(() => window.app.$sound.player.setContextFactory(null));
    await setUI(page, "sound", sound[0]);
    await setUI(page, "soundVolume", sound[1]);
  }
});

test("without animation, and while the scrub bar is dragged, pieces jump", async ({
  page,
}) => {
  await loadPTN(page, POSITION);
  await enter3D(page);
  await page.evaluate(() => window.app.$store.dispatch("game/FIRST"));
  await atRest(page);
  await setUI(page, "animateBoard", false);
  try {
    await jumps(page, ["game/NEXT", { half: false, times: 1 }]);
  } finally {
    await setUI(page, "animateBoard", true);
  }
  // As the scrub bar marks its drag
  await page.evaluate(() =>
    window.app.$store.commit("ui/SET_SCRUBBING", "start")
  );
  try {
    await jumps(page, ["game/NEXT", { half: false, times: 1 }]);
  } finally {
    await page.evaluate(() =>
      window.app.$store.commit("ui/SET_SCRUBBING", "end")
    );
  }
  await expectAtPosition(page);
});

test("scrolling with the wheel animates each step, and of several at once only the last", async ({
  page,
}) => {
  await setUI(page, "scrollNavigation", true);
  await setUI(page, "scrollThreshold", 100);
  await loadPTN(page, POSITION);
  await enter3D(page);
  await page.evaluate(() => window.app.$store.dispatch("game/FIRST"));
  await atRest(page);
  // Whether each change of the pieces from now on is a jump
  await page.evaluate(() => {
    const scene = window.__vm.BoardScene.scene;
    // The scene's own, not a wrapper left by an earlier test on this
    // page (shared by the tests of a worker)
    const setPieces = (scene.ownSetPieces =
      scene.ownSetPieces || scene.setPieces);
    window.__given = [];
    scene.setPieces = (pieces, counts, options = {}) => {
      // and whether the wheel scrubs as it is given
      window.__given.push([
        Boolean(options.jump),
        window.app.$store.state.ui.scrubbing,
      ]);
      return setPieces(pieces, counts, options);
    };
  });
  // How many plies in the board is
  const plies = () =>
    page.evaluate(() => {
      const { plyIndex, plyIsDone } = window.app.$store.state.game.position;
      return plyIndex + (plyIsDone ? 1 : 0);
    });
  const box = await page.locator(".board-container").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  // Slowed, so that each step is seen moving
  await timeScale(page, 0.02);
  try {
    for (let step = 1; step <= 3; step++) {
      const was = await plies();
      await page.evaluate(() => (window.__given.length = 0));
      await page.mouse.wheel(0, 100);
      await expect.poll(plies).toBeGreaterThan(was);
      expect((await sceneStats(page)).moving, `step ${step}`).toBeGreaterThan(
        0
      );
      expect(await page.evaluate(() => window.__given)).toEqual([
        [false, true],
      ]);
    }
    // Three plies by one wheel event: the first two a jump, drawn at once,
    // then the last animated as a step of one
    const was = await plies();
    await page.evaluate(() => (window.__given.length = 0));
    await page.mouse.wheel(0, 300);
    await expect.poll(plies).toBe(was + 3);
    expect((await sceneStats(page)).moving).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.__given)).toEqual([
      [true, true],
      [false, true],
    ]);
  } finally {
    await timeScale(page, 1);
  }
  await expect
    .poll(() => page.evaluate(() => window.app.$store.state.ui.scrubbing))
    .toBe(false);
  await atRest(page);
  await expectAtPosition(page);
});

// The pieces placed now, as drawnAndPlaced's, by id, in the page
const PLACED_NOW = `(async () => {
  const { layout } = await window.app.$scene3d();
  const { state } = window.app.$store;
  const placed = {};
  layout
    .pieceTransforms({
      pieces: state.game.board.pieces,
      config: state.game.config,
      transform: state.ui.boardTransform,
      showUnplayed: state.ui.unplayedPieces,
      buried: state.ui.board3DBuried,
    })
    .forEach((p) => {
      placed[p.id] = { ...p, scale: p.scale === undefined ? 1 : p.scale };
    });
  return placed;
})()`;

test("a step by the wheel before a move has landed lands it at once, then moves the next", async ({
  page,
}) => {
  await setUI(page, "highlightPieces", true);
  await setUI(page, "scrollNavigation", true);
  await setUI(page, "scrollThreshold", 100);
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5 2. c3 c4');
  await enter3D(page);
  await page.evaluate(() => window.app.$store.dispatch("game/FIRST"));
  await atRest(page);
  await timeScale(page, 0.02);
  try {
    const seen = await page.evaluate(async (PLACED_NOW) => {
      const placedNow = () => eval(PLACED_NOW);
      const frames = () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve))
        );
      const scene = window.__vm.BoardScene.scene;
      const drawn = (id) => scene.snapshot().pieces.find((p) => p.id === id);
      const changed = (a, b) =>
        Object.keys(b).filter(
          (id) => JSON.stringify(a[id]) !== JSON.stringify(b[id])
        );
      // A step by the wheel over the board, as Board takes it
      const { wrapper } = window.__vm.Board.$refs;
      const wheel = () =>
        wrapper.dispatchEvent(
          new WheelEvent("wheel", { deltaY: 100, bubbles: true })
        );
      const p0 = await placedNow();
      wheel();
      await frames();
      const p1 = await placedNow();
      const [first] = changed(p0, p1);
      const firstMoving = scene.stats().moving;
      const firstDrawn = drawn(first);
      const started = performance.now();
      wheel();
      await frames();
      const gap = performance.now() - started;
      const p2 = await placedNow();
      const second = changed(p1, p2);
      const shot = scene.snapshot();
      return {
        first,
        firstMoving,
        firstInFlight: JSON.stringify(firstDrawn) !== JSON.stringify(p1[first]),
        firstThen: shot.pieces.find((p) => p.id === first),
        firstTarget: p2[first],
        second,
        secondDrawn: shot.pieces.find((p) => p.id === second[0]),
        secondTarget: p2[second[0]],
        moving: shot.moving,
        outlined: shot.outlined,
        gap,
      };
    }, PLACED_NOW);
    // The first move was on its way, and stepped on well within its time
    expect(seen.firstMoving).toBe(1);
    expect(seen.firstInFlight).toBe(true);
    // (well within the first arc's 0.3 s, slowed 50 times)
    expect(seen.gap).toBeLessThan(15000);
    // In the next frame drawn, the first move's piece is where it was going,
    // and only the second move's is moving
    expect(seen.second).toHaveLength(1);
    expect(seen.firstThen).toEqual(seen.firstTarget);
    expect(seen.moving).toBe(1);
    expect(seen.secondDrawn).not.toEqual(seen.secondTarget);
    // ...and the outline is the second move's, at once
    expect(seen.outlined).toEqual(seen.second);
  } finally {
    await timeScale(page, 1);
  }
  await expect
    .poll(() => page.evaluate(() => window.app.$store.state.ui.scrubbing))
    .toBe(false);
  await atRest(page);
  await expectAtPosition(page);
});

// One wheel event worth three plies: the first two are drawn at once, and
// only the third's piece moves, as a step of one ply would: one arc, one
// landing (one sound's worth). The same backwards: only the piece of the
// last ply undone moves back.
for (const [name, ply, plies, mover] of [
  ["forwards", 1, 3, "e4"],
  ["backwards", 6, -3, "e4"],
]) {
  test(`a step by the wheel of several plies moves only the last ply's pieces: ${name}`, async ({
    page,
  }) => {
    await setUI(page, "scrollNavigation", true);
    await setUI(page, "scrollThreshold", 100);
    await loadPTN(page, '[Size "5"]\n\n1. a1 e5 2. c3 e4 3. b2 d4');
    await enter3D(page);
    // The pieces by the squares they are on at the end
    const ids = await page.evaluate(() => {
      const ids = {};
      Object.values(window.app.$store.state.game.board.pieces).forEach(
        (piece) => {
          if (piece.square) ids[piece.square] = piece.id;
        }
      );
      return ids;
    });
    await page.evaluate(async (ply) => {
      const { dispatch } = window.app.$store;
      await dispatch("game/FIRST");
      for (let i = 0; i < ply; i++) {
        await dispatch("game/NEXT", { half: false, times: 1 });
      }
    }, ply);
    await atRest(page);
    await page.evaluate(() => {
      const scene = window.__vm.BoardScene.scene;
      // The scene's own, not a wrapper left by an earlier test on this
      // page (shared by the tests of a worker)
      const setPieces = (scene.ownSetPieces =
        scene.ownSetPieces || scene.setPieces);
      window.__given = [];
      scene.setPieces = (pieces, counts, options = {}) => {
        window.__given.push(Boolean(options.animate));
        return setPieces(pieces, counts, options);
      };
    });
    await timeScale(page, 0.02);
    try {
      const seen = await page.evaluate(
        async ([PLACED_NOW, plies]) => {
          const frames = () =>
            new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve))
            );
          const scene = window.__vm.BoardScene.scene;
          const { wrapper } = window.__vm.Board.$refs;
          const plyBefore = window.app.$store.state.game.position.plyID;
          wrapper.dispatchEvent(
            new WheelEvent("wheel", { deltaY: 100 * plies, bubbles: true })
          );
          await frames();
          const placed = await eval(PLACED_NOW);
          const shot = scene.snapshot();
          const drawn = {};
          shot.pieces.forEach((p) => (drawn[p.id] = p));
          return {
            plies: window.app.$store.state.game.position.plyID - plyBefore,
            away: Object.keys(placed).filter(
              (id) => JSON.stringify(drawn[id]) !== JSON.stringify(placed[id])
            ),
            moving: shot.moving,
            landings: scene.landings(),
          };
        },
        [PLACED_NOW, plies]
      );
      expect(seen.plies).toBe(plies);
      // Only the last ply's piece is anywhere but its place: the others the
      // step passed over are on theirs, not in the air
      expect(seen.away, JSON.stringify(seen)).toEqual([ids[mover]]);
      expect(seen.moving).toBe(1);
      // One arc, landing as a ply's one sound would
      expect(seen.landings).toHaveLength(plies > 0 ? 1 : 0);
      // The plies before it given at once, then the last animated
      expect(await page.evaluate(() => window.__given)).toEqual([false, true]);
    } finally {
      await timeScale(page, 1);
    }
    await expect
      .poll(() => page.evaluate(() => window.app.$store.state.ui.scrubbing))
      .toBe(false);
    await atRest(page);
    await expectAtPosition(page);
  });
}

// Any other step on (here the next-ply hotkey, pressed twice in quick
// succession) leaves what moves to go on from where it is drawn, as it did
// before steps finished: the first piece is not put where it was going, and
// nothing passes through anything on the way. Once with the same piece moved
// on, once with a piece moved onto the square the first is arcing to.
for (const [name, ptn, from] of [
  ["the same piece moved on", '[Size "5"]\n\n1. a1 e5 2. e5-', 1],
  ["a stack moved onto its square", '[Size "5"]\n\n1. a1 e5 2. b1 a1>', 2],
]) {
  test(`a step by the hotkey before a move has landed goes on from where it is drawn: ${name}`, async ({
    page,
  }) => {
    await loadPTN(page, ptn);
    await enter3D(page);
    await page.evaluate(async (from) => {
      await window.app.$store.dispatch("game/FIRST");
      for (let ply = 0; ply < from; ply++) {
        await window.app.$store.dispatch("game/NEXT", {
          half: false,
          times: 1,
        });
      }
    }, from);
    await atRest(page);
    // Whether each change of the pieces from now on ends what moves first
    await page.evaluate(() => {
      const scene = window.__vm.BoardScene.scene;
      // The scene's own, not a wrapper left by an earlier test on this
      // page (shared by the tests of a worker)
      const setPieces = (scene.ownSetPieces =
        scene.ownSetPieces || scene.setPieces);
      window.__given = [];
      scene.setPieces = (pieces, counts, options = {}) => {
        window.__given.push(Boolean(options.finish));
        return setPieces(pieces, counts, options);
      };
    });
    const plies = () =>
      page.evaluate(() => {
        const { plyIndex, plyIsDone } = window.app.$store.state.game.position;
        return plyIndex + (plyIsDone ? 1 : 0);
      });
    const shot = () =>
      page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() =>
                resolve(window.__vm.BoardScene.scene.snapshot())
              )
            )
          )
      );
    const rest = await shot();
    const at = (p) => [p.x, p.y, p.z];
    await timeScale(page, 0.02);
    try {
      await page.keyboard.press("ArrowRight");
      await expect.poll(plies).toBe(from + 1);
      await expect
        .poll(async () => (await sceneStats(page)).moving, { timeout: 30000 })
        .toBeGreaterThan(0);
      // On its way (0.3 s slowed 50 times), then held there
      await page.waitForTimeout(500);
      await timeScale(page, 0);
      const mid = await shot();
      const first = mid.pieces.find(
        (p, i) => JSON.stringify(at(p)) !== JSON.stringify(at(rest.pieces[i]))
      );
      expect(first).toBeTruthy();
      await page.keyboard.press("ArrowRight");
      await expect.poll(plies).toBe(from + 2);
      const then = await shot();
      // On the stopped clock, the first piece is where it was drawn, not
      // where it was going, and moves on from there
      const firstThen = then.pieces.find((p) => p.id === first.id);
      at(firstThen).forEach((v, k) =>
        expect(v, "xyz"[k]).toBeCloseTo(at(first)[k], 9)
      );
      expect(then.moving).toBeGreaterThan(0);
      const given = await page.evaluate(() => window.__given);
      expect([...new Set(given)], JSON.stringify(given)).toEqual([false]);
      // Run on, slowed, frame by frame: no two pieces overlap. Sampled
      // finer than the motions are planned (motion.js's ARC_STEP), two
      // pieces in the air could graze between the instants planned, but
      // wherever an arc meets another at one it is kept over it at the
      // instants either side too (motion.js's clearance): as scene-motion's
      // collisions, anything deeper than 0.005 overlaps
      const overlaps = await page.evaluate(async () => {
        const GRAZE = 0.005;
        const { dimensions } = await window.app.$scene3d();
        const { FLAT_RADIUS, FLAT_SIZE, FLAT_THICKNESS, PIECE_HEIGHT } =
          dimensions;
        const scene = window.__vm.BoardScene.scene;
        const scaleOf = (p) => (p.scale === undefined ? 1 : p.scale);
        // A capstone's disc, or a flat's footprint stood on its edge as
        // far as it stands, then turned by its yaw (as scene-motion's
        // collisions has it)
        const boxOf = (p) => {
          const k = scaleOf(p);
          const stand =
            p.stand !== undefined ? p.stand : p.kind === "wall" ? 1 : 0;
          const a = (stand * Math.PI) / 2;
          const height =
            p.kind === "cap"
              ? PIECE_HEIGHT.cap * k
              : ((FLAT_THICKNESS - 2 * FLAT_RADIUS) * Math.cos(a) +
                  (FLAT_SIZE - 2 * FLAT_RADIUS) * Math.sin(a) +
                  2 * FLAT_RADIUS) *
                k;
          let hx = (FLAT_SIZE / 2) * k;
          let hz = hx;
          if (p.kind !== "cap") {
            const across =
              (FLAT_SIZE * Math.cos(a) + FLAT_THICKNESS * Math.sin(a)) / 2;
            const c = Math.abs(Math.cos(p.yaw || 0));
            const s = Math.abs(Math.sin(p.yaw || 0));
            hx = (across * c + (FLAT_SIZE / 2) * s) * k;
            hz = (across * s + (FLAT_SIZE / 2) * c) * k;
          }
          return [p.x - hx, p.x + hx, p.y, p.y + height, p.z - hz, p.z + hz];
        };
        const depthOf = (a, b) =>
          Math.min(
            Math.min(a[1], b[1]) - Math.max(a[0], b[0]),
            Math.min(a[3], b[3]) - Math.max(a[2], b[2]),
            Math.min(a[5], b[5]) - Math.max(a[4], b[4])
          );
        const found = new Set();
        scene.setTimeScale(0.1);
        const started = performance.now();
        for (;;) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          const { pieces, moving } = scene.snapshot();
          const shown = pieces.filter((p) => !p.faded);
          const boxes = shown.map(boxOf);
          for (let i = 0; i < shown.length; i++) {
            for (let j = i + 1; j < shown.length; j++) {
              if (depthOf(boxes[i], boxes[j]) > GRAZE) {
                found.add([shown[i].id, shown[j].id].sort().join(" "));
              }
            }
          }
          if (!moving || performance.now() - started > 60000) break;
        }
        return [...found];
      });
      expect(overlaps).toEqual([]);
    } finally {
      await timeScale(page, 1);
    }
    // ...and it ends at the position
    await atRest(page);
    await expectAtPosition(page);
  });
}

// A step by the hotkey while a piece is in flight: the scene passes the
// piece's velocity on (scene.js's velocityOf), and its new flight leaves at
// exactly that velocity, measured on the scene's own clock as it draws
test("a step by the hotkey mid-flight leaves at the velocity the piece had", async ({
  page,
}) => {
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5 2. e5-');
  await enter3D(page);
  await page.evaluate(async () => {
    await window.app.$store.dispatch("game/FIRST");
    await window.app.$store.dispatch("game/NEXT", { half: false, times: 1 });
  });
  await atRest(page);
  // The piece's velocity on the scene's clock, from two frames drawn a
  // quarter of a millisecond of its motion apart
  const velocity = (id) =>
    page.evaluate(async (id) => {
      const scene = window.__vm.BoardScene.scene;
      // (each drawn with the clock held still, so that the place drawn is
      // the place at the time read, and the clock run between them in one
      // go, with no frame drawn meanwhile, however long frames take)
      const sample = () => {
        scene.setTimeScale(0);
        const now = scene.now();
        scene.drawNow();
        return [now, scene.snapshot().pieces.find((p) => p.id === id)];
      };
      const [t0, a] = sample();
      scene.setTimeScale(0.1);
      const begun = performance.now();
      while (performance.now() - begun < 2.5) {
        // (2.5 ms at a tenth of the pace)
      }
      const [t1, b] = sample();
      const dt = t1 - t0;
      return {
        at: t1,
        dt,
        air: Boolean(b.air),
        v: [(b.x - a.x) / dt, (b.y - a.y) / dt, (b.z - a.z) / dt],
      };
    }, id);
  try {
    await timeScale(page, 0);
    await page.keyboard.press("ArrowRight");
    const id = await page.evaluate(() => {
      const { pieces } = window.app.$store.state.game.board;
      return Object.keys(pieces).find((id) => pieces[id].square === "e5");
    });
    await expect
      .poll(async () => (await sceneStats(page)).moving, { timeout: 30000 })
      .toBeGreaterThan(0);
    // On its way, 0.1 s of its 0.3 s flight in (the clock was held still
    // as it started), going fast: run on, each frame moving it on by 5 ms
    // of its motion however long the frames take (under software rendering
    // they can take a second), watched in the page and held still there
    expect(
      await page.evaluate(
        (id) =>
          new Promise((resolve) => {
            const scene = window.__vm.BoardScene.scene;
            const start = scene.now();
            let last = null;
            const watch = (now) => {
              const p = scene.snapshot().pieces.find((p) => p.id === id);
              if (p.air && scene.now() - start > 0.1) {
                scene.setTimeScale(0);
                resolve(scene.now() - start < 0.11);
              } else if (!scene.stats().moving) {
                resolve(false);
              } else {
                scene.setTimeScale(
                  last === null
                    ? 0
                    : 0.005 / Math.max((now - last) / 1000, 0.001)
                );
                last = now;
                requestAnimationFrame(watch);
              }
            };
            requestAnimationFrame(watch);
          }),
        id
      ),
      "caught in flight"
    ).toBe(true);
    const before = await velocity(id);
    expect(before.air).toBe(true);
    expect(Math.hypot(...before.v)).toBeGreaterThan(2);
    // (once the scene has the new position: the wrapper is taken off at
    // once, as the page is shared by the worker's tests)
    await page.evaluate(() => {
      const scene = window.__vm.BoardScene.scene;
      const own = scene.setPieces;
      window.__handed = null;
      scene.setPieces = (...args) => {
        scene.setPieces = own;
        window.__handed = {
          now: scene.now(),
          finish: Boolean((args[2] || {}).finish),
        };
        return own(...args);
      };
    });
    await page.keyboard.press("ArrowRight");
    await expect
      .poll(() => page.evaluate(() => window.__handed), { timeout: 30000 })
      .not.toBe(null);
    const handed = await page.evaluate(() => window.__handed);
    const after = await velocity(id);
    expect(after.dt).toBeGreaterThan(0);
    // The same velocity, within a quarter of a square a second (each is
    // taken over a quarter of a ms, the one before and the other after the
    // step, as the piece speeds up or slows): without it the flight would
    // leave at its launch (2.5 upward) instead
    const off = Math.hypot(...after.v.map((c, i) => c - before.v[i]));
    expect(handed.finish).toBe(false);
    expect(handed.now - before.at, "the clock held still between").toBeLessThan(
      1e-6
    );
    expect(
      off,
      `before ${before.v.map((c) => c.toFixed(2))}, after ${after.v.map((c) =>
        c.toFixed(2)
      )}`
    ).toBeLessThan(0.25);
  } finally {
    await timeScale(page, 1);
  }
  await atRest(page);
});

test("a move made by taps goes on from where its hand is drawn, to its end", async ({
  page,
}) => {
  // c1, two pieces
  await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x5/x5/x2,21,x2 1 10"]');
  await enter3D(page);
  // Whether each change of the pieces from now on ends what moves first
  await page.evaluate(() => {
    const scene = window.__vm.BoardScene.scene;
    // The scene's own, not a wrapper left by an earlier test on this
    // page (shared by the tests of a worker)
    const setPieces = (scene.ownSetPieces =
      scene.ownSetPieces || scene.setPieces);
    window.__given = [];
    scene.setPieces = (pieces, counts, options = {}) => {
      window.__given.push(Boolean(options.finish));
      return setPieces(pieces, counts, options);
    };
  });
  await tapTo(page, "c1");
  await atRest(page);
  const ids = await liftedIds(page);
  expect(ids).toHaveLength(2);
  await page.evaluate(() => (window.__given.length = 0));
  await timeScale(page, 0.02);
  try {
    // On to d1, one set down there and one held over it, slowly
    await tapTo(page, "d1");
    await expect
      .poll(async () => (await sceneStats(page)).moving, { timeout: 30000 })
      .toBeGreaterThan(0);
    await page.waitForTimeout(300);
    await timeScale(page, 0);
    const frames = () =>
      page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve))
          )
      );
    await frames();
    const mid = await heldDrawn(page, ids);
    expect(mid.moving).toBeGreaterThan(0);
    // The last piece to e1 while the hand is still on its way: the ply the
    // move completes, a new position. Even while the wheel scrolls (a tap
    // within its 300 ms), when any other new position would finish what
    // moves, this one goes on from where it is drawn.
    await page.evaluate(() => (window.__vm.Board.isWheelScrubbing = true));
    await tapTo(page, "e1");
    await expect.poll(() => branchLine(page, "")).toEqual(["2c1>11"]);
    await frames();
    const then = await heldDrawn(page, ids);
    // On the stopped clock, nothing has jumped: the piece set down on d1
    // and the one arcing on to e1 go on from where they were drawn
    then.held.forEach((xyz, i) =>
      xyz.forEach((v, k) => expect(v).toBeCloseTo(mid.held[i][k], 9))
    );
    expect(then.moving).toBeGreaterThan(0);
    expect(await page.evaluate(() => [...new Set(window.__given)])).toEqual([
      false,
    ]);
  } finally {
    await page.evaluate(() => (window.__vm.Board.isWheelScrubbing = false));
    await timeScale(page, 1);
  }
  await atRest(page);
  await expectAtPosition(page);
  // A step back from there by other than the wheel ends nothing either
  await page.evaluate(() => (window.__given.length = 0));
  await moves(page, ["game/PREV", { half: false, times: 1 }]);
  expect(await page.evaluate(() => [...new Set(window.__given)])).toEqual([
    false,
  ]);
});

// A hand held, and another ply played instead (entered as text, as a live
// move would arrive): not a step by the wheel, so what moves goes on from
// where it is drawn, as for the ply the hand completes
test("another ply played while a hand is held goes on from where it is drawn", async ({
  page,
}) => {
  await loadPTN(page, POSITION);
  await enter3D(page);
  await page.evaluate(() => {
    const scene = window.__vm.BoardScene.scene;
    // The scene's own, not a wrapper left by an earlier test on this
    // page (shared by the tests of a worker)
    const setPieces = (scene.ownSetPieces =
      scene.ownSetPieces || scene.setPieces);
    window.__given = [];
    scene.setPieces = (pieces, counts, options = {}) => {
      window.__given.push(Boolean(options.finish));
      return setPieces(pieces, counts, options);
    };
  });
  // c3's two taken in hand, on their own square
  await tapTo(page, "c3");
  await atRest(page);
  await page.evaluate(() => (window.__given.length = 0));
  await page.evaluate(() =>
    window.app.$store.dispatch("game/INSERT_PLY", "e1")
  );
  await expect
    .poll(() =>
      page.evaluate(() => window.app.$store.state.game.position.ply.text)
    )
    .toBe("e1");
  const given = await page.evaluate(() => window.__given);
  expect([...new Set(given)], JSON.stringify(given)).toEqual([false]);
  await atRest(page);
  await expectAtPosition(page);
});

// A new position stepped to by the wheel ends the square highlights' fades
// under way, as the 2D board's finishAnimations snaps its transitions; the
// new position's own marks then fade from there. Here c3's highlight for the
// stack taken in hand is part-way in when e1 is played instead: on the
// stopped clock it is drawn at its end, not where it was. While the wheel
// scrolls (Board's isWheelScrubbing, given to the scene as `scrolling`), and
// not otherwise, when it stays where it was.
for (const scrolling of [true, false]) {
  test(`a new position ${
    scrolling ? "ends" : "while not scrolling leaves"
  } the highlights' fades under way`, async ({ page }) => {
    await setUI(page, "highlightPieces", false);
    await setUI(page, "highlightSquares", true);
    await loadPTN(page, POSITION);
    await enter3D(page);
    await atRest(page);
    // By c3's corner, clear of its stack
    const corner = await page.evaluate(() => {
      const { x, z } = window.__vm.BoardScene.scene
        .snapshot()
        .squares.find((s) => s.coord === "c3");
      return [x + 0.42, 0, z + 0.42];
    });
    const level = () =>
      page.evaluate(async (point) => {
        const { camera } = await window.app.$scene3d();
        const { BoardScene } = window.__vm;
        const [r, g, b] = BoardScene.scene.readPixel(
          ...camera.project(BoardScene.camera, point)
        );
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }, corner);
    const base = await level();
    await tapTo(page, "c3");
    await atRest(page);
    const full = await level();
    expect(Math.abs(full - base)).toBeGreaterThan(6);
    await page.evaluate(() => window.app.$store.dispatch("game/CANCEL_MOVE"));
    await atRest(page);
    // Slow enough to catch part-way however slowly frames come
    await timeScale(page, 0.003);
    try {
      await tapTo(page, "c3");
      // Part-way in, then held there
      await expect
        .poll(
          async () => {
            const now = await level();
            return (now - base) / (full - base);
          },
          { timeout: 30000, intervals: [20] }
        )
        .toBeGreaterThan(0.2);
      await timeScale(page, 0);
      const partway = ((await level()) - base) / (full - base);
      expect(partway).toBeLessThan(0.8);
      await page.evaluate((scrolling) => {
        window.__vm.Board.isWheelScrubbing = scrolling;
        return window.app.$store.dispatch("game/INSERT_PLY", "e1");
      }, scrolling);
      await expect
        .poll(() =>
          page.evaluate(() => window.app.$store.state.game.position.ply.text)
        )
        .toBe("e1");
      const after = ((await level()) - base) / (full - base);
      if (scrolling) {
        expect(after, `part-way ${partway.toFixed(2)}`).toBeGreaterThan(0.9);
      } else {
        expect(after).toBeCloseTo(partway, 1);
      }
    } finally {
      await page.evaluate(() => (window.__vm.Board.isWheelScrubbing = false));
      await timeScale(page, 1);
    }
    await atRest(page);
    await expectAtPosition(page);
  });
}

test("the last frame of a motion has its shadows", async ({ page }) => {
  await loadPTN(page, POSITION);
  await enter3D(page);
  const shadowsBefore = (await sceneStats(page)).shadowFrames;
  await moves(page, ["game/INSERT_PLY", "2c3<11"]);
  const stats = await sceneStats(page);
  // Redrawn as the pieces moved, and in the frame they came to rest
  expect(stats.shadowFrames).toBeGreaterThan(shadowsBefore + 1);
  expect(stats.lastShadowFrame).toBe(stats.frames);
  // ...and then nothing is drawn
  await page.waitForTimeout(1000);
  expect((await sceneStats(page)).frames).toBe(stats.frames);
});

// Frames drawn one at a time, `ms` apart on a clock the page doesn't run on
// its own: performance.now is held, and the frame loop waits, so that only
// the test draws (window.__frames.next(), then a frame), as a device that
// draws a frame every `ms` would. The frames asked for meanwhile are held,
// and restore() asks for them again, so that the loop goes on.
const stepFrames = (page, ms) =>
  page.evaluate((ms) => {
    const now = performance.now.bind(performance);
    const raf = window.requestAnimationFrame;
    const caf = window.cancelAnimationFrame;
    let t = now();
    let id = 0;
    const held = new Map();
    performance.now = () => t;
    window.requestAnimationFrame = (callback) => {
      held.set(++id, callback);
      return id;
    };
    window.cancelAnimationFrame = (id) => held.delete(id);
    window.__frames = {
      next: () => (t += ms),
      restore: () => {
        performance.now = now;
        window.requestAnimationFrame = raf;
        window.cancelAnimationFrame = caf;
        delete window.__frames;
        held.forEach((callback) => raf(callback));
        held.clear();
      },
    };
  }, ms);

// A frame asked for while frames are stepped is drawn once they are no
// longer: the frame loop goes on as it would have
test("the frame loop runs again after stepped frames", async ({ page }) => {
  await loadPTN(page, POSITION);
  await enter3D(page);
  await stepFrames(page, 30);
  try {
    // Lifted: an animation, which asks for a frame
    await page.evaluate(() =>
      window.app.$store.dispatch("game/SELECT_SQUARE", { square: "c3" })
    );
    await expect
      .poll(async () => (await sceneStats(page)).animating)
      .toBe(true);
  } finally {
    await page.evaluate(() => window.__frames && window.__frames.restore());
  }
  const before = (await sceneStats(page)).frames;
  await expect
    .poll(async () => (await sceneStats(page)).frames, { timeout: 10000 })
    .toBeGreaterThan(before);
  await atRest(page);
  await page.evaluate(() => window.app.$store.dispatch("game/CANCEL_MOVE"));
  await atRest(page);
});

test("a stack let go comes down without its own shadow on it, at any frame rate", async ({
  page,
}) => {
  // The pixels of the capstone's top are compared: drawn as the app draws it
  await sceneQuality(page, { full: true });
  await resetView3D(page);
  // These tests tilt the board with boardRotation: Tilt, not the default
  // Turntable
  await setUI(page, "board3DRotation", "tilt");
  await setUI(page, "showPTN", false);
  // c3: white's flat under white's capstone
  await loadPTN(page, POSITION);
  await enter3D(page);
  await expectFullQuality(page);
  // Lifted, then let go: both come down
  await tapSquare(page, "c3");
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          window.__vm.BoardScene.scene
            .snapshot()
            .pieces.filter((p) => p.square === "c3" && p.lifted)
            .map((p) => p.id)
        ),
      { timeout: 30000 }
    )
    .toHaveLength(2);
  await atRest(page);
  // A frame every 30 ms: slow enough for the shadows to have been redrawn in
  // only every second frame
  await stepFrames(page, 30);
  let frames;
  try {
    await page.keyboard.press("Escape");
    frames = await page.evaluate(async () => {
      const { camera, dimensions } = await window.app.$scene3d();
      const { scene } = window.__vm.BoardScene;
      const camera0 = window.__vm.BoardScene.camera;
      const canvas = document.querySelector(".board-scene-canvas");
      const out = [];
      for (let i = 0; i < 60; i++) {
        window.__frames.next();
        scene.drawNow();
        const cap = scene
          .snapshot()
          .pieces.find((p) => p.square === "c3" && p.kind === "cap");
        const top = cap.y + dimensions.PIECE_HEIGHT.cap * cap.scale;
        const [x, y] = camera.project(camera0, [cap.x, top, cap.z]);
        // The middle of the top, 5 px square, as this frame drew it: read
        // from the frame just drawn, not drawn again
        const gl = canvas.getContext("webgl2");
        const ratio = canvas.width / canvas.clientWidth;
        const patch = new Uint8Array(5 * 5 * 4);
        gl.readPixels(
          Math.round(x * ratio) - 2,
          gl.drawingBufferHeight - Math.round(y * ratio) - 3,
          5,
          5,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          patch
        );
        let level = 0;
        for (let p = 0; p < patch.length; p += 4) {
          level +=
            (0.2126 * patch[p] +
              0.7152 * patch[p + 1] +
              0.0722 * patch[p + 2]) /
            25;
        }
        const stats = scene.stats();
        out.push({ y: cap.y, level, moving: stats.moving });
        if (!stats.moving && !stats.animating) break;
      }
      return out;
    });
  } finally {
    await page.evaluate(() => window.__frames && window.__frames.restore());
  }
  const coming = frames.filter((f) => f.moving > 0);
  // It came down over several frames, and landed
  expect(coming.length).toBeGreaterThan(5);
  expect(coming[coming.length - 1].y).toBeLessThan(coming[0].y);
  // Its top in the open light all the way down: as bright as once it has
  // landed, give or take what the light's angle changes. Its stale shadow, in
  // a frame that kept the last frame's shadows, darkens it by 60 or more.
  const landed = frames[frames.length - 1].level;
  coming.forEach(({ y, level }) =>
    expect(
      Math.abs(level - landed),
      `the top at y ${y.toFixed(3)}`
    ).toBeLessThan(12)
  );
});

// The app's scene, for holdWhen
const APP_SCENE = "window.__vm.BoardScene.scene";
// The piece `id` and its contact shade (null if it has none), as drawn now
const drawnWithShade = (page, id) =>
  page.evaluate((id) => {
    const shot = window.__vm.BoardScene.scene.snapshot();
    return {
      piece: shot.pieces.find((p) => p.id === id),
      shade: shot.shades.find((s) => s.id === id) || null,
    };
  }, id);
// Holds the app's scene where the piece `id` passes `when` (holdWhen's),
// its motion moved on 0.01 s a frame from its start: the piece and its
// contact shade as drawn there, or null if it came to rest first
const holdShade = async (page, id, when) =>
  (await holdWhen(page, id, when, [["true", 0.01]], APP_SCENE))
    ? drawnWithShade(page, id)
    : null;

// White's next flat lies alone at the bottom of its pile on the table, with
// its contact shade under it
const PILE_BOTTOM =
  '[Size "5"]\n\n1. a1 e5 2. b1 d5 3. c1 c5 4. d1 b5 5. e1 a4';

// Where the piece `id` rests in the position shown
const restOf = (page, id) =>
  page.evaluate(async (id) => {
    const { layout } = await window.app.$scene3d();
    const { state } = window.app.$store;
    return layout
      .pieceTransforms({
        pieces: state.game.board.pieces,
        config: state.game.config,
        transform: state.ui.boardTransform,
        showUnplayed: state.ui.unplayedPieces,
        buried: state.ui.board3DBuried,
      })
      .find((p) => p.id === id);
  }, id);

// Plays `ply` with the scene's clock held still, and holds the piece `id`
// at each of `holds` in turn ([name, expression of `p`, `from` and `to`,
// where it rested and will rest]), its motion moved on 0.005 s a frame:
// resolves to { from, to, held: { [name]: { piece, shot } or null } }
const flightHeld = async (page, id, ply, holds) => {
  const from = await restOf(page, id);
  const held = {};
  let to;
  await timeScale(page, 0);
  try {
    await page.evaluate(
      (ply) => window.app.$store.dispatch("game/INSERT_PLY", ply),
      ply
    );
    to = await restOf(page, id);
    for (const [name, when] of holds) {
      held[name] = (await holdWhen(
        page,
        id,
        `(${when})(p, ${JSON.stringify(from)}, ${JSON.stringify(to)})`,
        [["true", 0.005]],
        APP_SCENE
      ))
        ? await page.evaluate((id) => {
            const shot = window.__vm.BoardScene.scene.snapshot();
            return { piece: shot.pieces.find((p) => p.id === id), shot };
          }, id)
        : null;
    }
  } finally {
    await timeScale(page, 1);
  }
  await atRest(page);
  return { from, to, held };
};
// (holdWhen expressions: whether `p` is drawn over the place `q`, their
// footprints overlapping)
const OVER = "Math.abs(p.x - q.x) < 0.5 && Math.abs(p.z - q.z) < 0.5";
const over = (q) => OVER.replace(/q\./g, `${q}.`);

// A piece's contact shade grows as it comes down over where it lands, from
// none SELECTED_LIFT above it to whole on it, and fades likewise as it takes
// off over where it lay; it has none in between, away from both
test("a piece in flight is shaded as near as it is to where it rests", async ({
  page,
}) => {
  // White's next flat, alone on the table, to a3, on the board
  await loadPTN(page, PILE_BOTTOM);
  await enter3D(page);
  const id = await page.evaluate(
    () =>
      Object.values(window.app.$store.state.game.board.pieces)
        .filter((p) => !p.square && p.color === 1 && p.type === "flat")
        .sort((a, b) => a.index - b.index)[0].id
  );
  const { SELECTED_LIFT } = await page.evaluate(
    async () => (await window.app.$scene3d()).dimensions
  );
  const shadeOf = ({ shot }) => shot.shades.find((s) => s.id === id) || null;
  const { from, to, held } = await flightHeld(page, id, "a3", [
    ["taking off", `(p, from) => p.air && ${over("from")} && p.y > 0.1`],
    [
      "away",
      `(p, from, to) => p.air && !(${over("from")}) && !(${over("to")})`,
    ],
    [
      "half way down",
      `(p, from, to) => ${over("to")} && p.y < ${SELECTED_LIFT / 2}`,
    ],
    [
      "nearly down",
      `(p, from, to) => ${over("to")} && p.y < ${SELECTED_LIFT / 5}`,
    ],
  ]);
  expect(from.y).toBe(0);
  expect(to.y).toBe(0);
  for (const name of ["taking off", "half way down", "nearly down"]) {
    expect(held[name], `caught ${name}`).not.toBe(null);
    const { piece } = held[name];
    const shade = shadeOf(held[name]);
    expect(shade, `${name}: a shade at y ${piece.y}`).not.toBe(null);
    expect(shade.opacity, name).toBeCloseTo(1 - piece.y / SELECTED_LIFT, 6);
    expect(shade.opacity, name).toBeLessThan(1);
  }
  expect(held.away, "caught away from both").not.toBe(null);
  expect(shadeOf(held.away)).toBe(null);
  expect(shadeOf(held["nearly down"]).opacity).toBeGreaterThan(
    shadeOf(held["half way down"]).opacity
  );
  const shot = await page.evaluate(() =>
    window.__vm.BoardScene.scene.snapshot()
  );
  expect(shadeOf({ shot }).opacity).toBe(1);
});

// So is the stack contact of the piece it lands on: b1's flat onto a1's
test("a piece landing on another darkens it as near as it is", async ({
  page,
}) => {
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5 2. b1 d5');
  await enter3D(page);
  const [id, lower] = await page.evaluate(() =>
    ["b1", "a1"].map(
      (square) =>
        Object.values(window.app.$store.state.game.board.pieces).find(
          (p) => p.square === square
        ).id
    )
  );
  const { SELECTED_LIFT, PIECE_HEIGHT } = await page.evaluate(
    async () => (await window.app.$scene3d()).dimensions
  );
  const contactOf = ({ shot }) =>
    shot.stackContacts.find((c) => c.id === lower) || null;
  const { to, held } = await flightHeld(page, id, "b1<", [
    ["taking off", `(p, from) => p.air && ${over("from")} && p.y > 0.1`],
    [
      "half way down",
      `(p, from, to) => ${over("to")} && p.y < to.y + ${SELECTED_LIFT / 2}`,
    ],
    [
      "nearly down",
      `(p, from, to) => ${over("to")} && p.y < to.y + ${SELECTED_LIFT / 5}`,
    ],
  ]);
  expect(to.y).toBe(PIECE_HEIGHT.flat);
  // Its own shade on the board fades as it takes off from b1
  expect(held["taking off"], "caught taking off").not.toBe(null);
  const leaving = held["taking off"];
  expect(leaving.shot.shades.find((s) => s.id === id).opacity).toBeCloseTo(
    1 - leaving.piece.y / SELECTED_LIFT,
    6
  );
  expect(contactOf(leaving)).toBe(null);
  let previous = 0;
  for (const name of ["half way down", "nearly down"]) {
    expect(held[name], `caught ${name}`).not.toBe(null);
    const { piece } = held[name];
    const contact = contactOf(held[name]);
    expect(contact, `${name}: a contact at y ${piece.y}`).not.toBe(null);
    expect(contact.upper).toBe(id);
    expect(contact.opacity, name).toBeCloseTo(
      1 - (piece.y - to.y) / SELECTED_LIFT,
      6
    );
    expect(contact.opacity, name).toBeGreaterThan(previous);
    expect(contact.opacity, name).toBeLessThan(1);
    previous = contact.opacity;
  }
  const shot = await page.evaluate(() =>
    window.__vm.BoardScene.scene.snapshot()
  );
  expect(contactOf({ shot })).toEqual({ id: lower, upper: id, opacity: 1 });
  expect(shot.shades.find((s) => s.id === id)).toBe(undefined);
});

// shadeFrames on the app's scene: `steps` of store actions ([when, act],
// `act` the code to run), with SELECTED_LIFT as `SL` in `when`
const playFrames = (page, id, steps, SL, others = []) =>
  shadeFrames(
    page,
    id,
    steps.map(([when, act]) => [
      when.replace(/\bSL\b/g, String(SL)),
      `return window.app.$store.dispatch(${act})`,
    ]),
    { scene: APP_SCENE, others }
  );
// How near its shade says each frame's piece is to resting: its contact
// shade's opacity on the board, or the stack contact's it makes
const nearOf = ({ shade, contact }) => shade + contact;
// The frames in a row, each with the piece drawn over the place `q`, at
// which its shade changes by more than it does from one frame to the next
// on its own way there: by more than its height changes, over
// SELECTED_LIFT (as it is 1 − its height over what it rests on, over
// SELECTED_LIFT), give or take 1e-6
const jumpsOver = (frames, q, SL) =>
  frames.slice(1).flatMap((b, i) => {
    const a = frames[i];
    const over = (p) => Math.abs(p.x - q.x) < 0.5 && Math.abs(p.z - q.z) < 0.5;
    const change = Math.abs(nearOf(b) - nearOf(a));
    return over(a.p) &&
      over(b.p) &&
      change > Math.abs(b.p.y - a.p.y) / SL + 1e-6
      ? [
          `frame ${i + 1}: ${nearOf(a).toFixed(3)} at y ${a.p.y.toFixed(
            3
          )} to ${nearOf(b).toFixed(3)} at y ${b.p.y.toFixed(3)}`,
        ]
      : [];
  });
// The place of the square `coord` as drawn
const squareOf = (page, coord) =>
  page.evaluate(
    (coord) =>
      window.__vm.BoardScene.scene
        .snapshot()
        .squares.find((s) => s.coord === coord),
    coord
  );

// A piece taken over on its way, called back or chosen or let go again,
// goes on shaded as near as it is to where it rested: from one frame to the
// next its shade changes no more than its height does over SELECTED_LIFT,
// as on its own way, across the take-over too; and is graded on the way
// after it, not dropped. Each motion is taken over once its piece is over
// the place it is near (`place`, or the piece's own resting place).
for (const [name, ptn, pieceOf, place, steps] of [
  [
    "an arc called back just before it lands",
    PILE_BOTTOM,
    "reserve",
    "a3",
    [
      ["true", `"game/INSERT_PLY", "a3"`],
      [
        `${over("q")} && p.y < SL / 3`,
        `"game/PREV", { half: false, times: 1 }`,
      ],
    ],
  ],
  [
    "a piece chosen, let go mid-way up",
    PILE_BOTTOM,
    "c1",
    null,
    [
      ["true", `"game/SELECT_SQUARE", { square: "c1" }`],
      ["p.y > SL / 2", `"game/CANCEL_MOVE"`],
    ],
  ],
  [
    "a piece let go, chosen again mid-way down, and let go again mid-way up",
    PILE_BOTTOM,
    "c1",
    null,
    [
      ["true", `"game/SELECT_SQUARE", { square: "c1" }`],
      ["p.y >= SL - 1e-9", `"game/CANCEL_MOVE"`],
      ["p.y < SL / 2", `"game/SELECT_SQUARE", { square: "c1" }`],
      ["p.y > SL * 0.75", `"game/CANCEL_MOVE"`],
    ],
  ],
  [
    "a reserve wall let go mid-way through standing up",
    PILE_BOTTOM,
    "reserve",
    null,
    [
      ["true", `"game/SELECT_PIECE", { type: "flat" }`],
      ["p.y >= SL - 1e-9", `"game/SELECT_PIECE", { type: "flat", alt: true }`],
      ["p.stand > 0.5", `"game/SELECT_PIECE", { type: "cap" }`],
    ],
  ],
  [
    "a piece set down from the hand, called back just before it lands",
    '[Size "5"]\n\n1. a1 e5 2. b1 d5 3. b1< c5',
    "a1",
    "b1",
    [
      ["true", `"game/SELECT_SQUARE", { square: "a1" }`],
      ["p.y >= SL - 1e-9", `"game/SELECT_SQUARE", { square: "b1" }`],
      [`${over("q")} && p.y < SL / 3`, `"game/CANCEL_MOVE"`],
    ],
  ],
]) {
  test(`a piece taken over in flight is shaded as near as it is: ${name}`, async ({
    page,
  }) => {
    // (each frame drawn and looked at in turn)
    test.setTimeout(480000);
    await loadPTN(page, ptn);
    await enter3D(page);
    const id = await page.evaluate((pieceOf) => {
      const { pieces } = window.app.$store.state.game.board;
      if (pieceOf === "reserve") {
        return Object.values(pieces)
          .filter((p) => !p.square && p.color === 1 && p.type === "flat")
          .sort((a, b) => a.index - b.index)[0].id;
      }
      // (the lowest on the square)
      return Object.values(pieces)
        .filter((p) => p.square === pieceOf)
        .sort((a, b) => a.z - b.z)[0].id;
    }, pieceOf);
    const { SELECTED_LIFT } = await page.evaluate(
      async () => (await window.app.$scene3d()).dimensions
    );
    const rest = await restOf(page, id);
    const q = place ? await squareOf(page, place) : rest;
    const { frames, done } = await playFrames(
      page,
      id,
      steps.map(([when, act]) => [
        when.replace(/\bq\./g, `(${JSON.stringify(q)}).`),
        act,
      ]),
      SELECTED_LIFT
    );
    expect(done, "every step taken").toBe(steps.length);
    // Shaded where it is taken over, and on the frames after
    expect(jumpsOver(frames, q, SELECTED_LIFT)).toEqual([]);
    // Back at rest, wholly shaded
    const last = frames[frames.length - 1];
    expect(nearOf(last)).toBe(1);
  });
}

// How far a flat or wall (a drawn piece) stands: 0 lying, 1 standing
const standOf = (p) =>
  p.stand !== undefined ? p.stand : p.kind === "wall" ? 1 : 0;

// Pieces carried together keep their contact whole all the way; the one
// carried lowest parts from the piece left under it, and comes down onto
// the stack it lands on, its contact with each graded by the gap between
// them, nothing popping
test("pieces carried together stay in contact all the way", async ({
  page,
}) => {
  // (each frame drawn and looked at in turn)
  test.setTimeout(480000);
  // c3: three white flats; d3: a black flat; 2c3> carries the top two
  await loadPTN(
    page,
    '[Size "5"]\n\n1. a1 e5 2. c3 d3 3. c2 b3 4. c2+ b4 5. c2 b5 6. c2+ a5'
  );
  await enter3D(page);
  const [left, carried, top, onto] = await page.evaluate(() => {
    const pieces = Object.values(window.app.$store.state.game.board.pieces);
    const stack = pieces
      .filter((p) => p.square === "c3")
      .sort((a, b) => a.z - b.z)
      .map((p) => p.id);
    return [...stack, pieces.find((p) => p.square === "d3").id];
  });
  const dims = await page.evaluate(
    async () => (await window.app.$scene3d()).dimensions
  );
  const { SELECTED_LIFT } = dims;
  const { frames, done } = await playFrames(
    page,
    carried,
    [["true", `"game/INSERT_PLY", "2c3>"`]],
    SELECTED_LIFT,
    [left, carried, top, onto]
  );
  expect(done).toBe(1);
  // It flew
  expect(Math.max(...frames.map(({ p }) => p.y))).toBeGreaterThan(
    SELECTED_LIFT
  );
  const parted = frames.flatMap((frame, i) => {
    const contact = contactIn(frame, carried, top);
    return contact < 0.98 ? [`frame ${i}: ${contact.toFixed(3)}`] : [];
  });
  expect(parted, "the carried pair's contact").toEqual([]);
  expect(
    contactJumps(frames, left, carried, dims),
    "with the piece left behind"
  ).toEqual([]);
  expect(
    contactJumps(frames, onto, carried, dims),
    "with the stack it lands on"
  ).toEqual([]);
  // Graded on the way down onto d3, not only at rest
  expect(
    frames.some(({ contacts }) => {
      const c = contacts.find((c) => c.id === onto);
      return c && c.opacity > 0 && c.opacity < 1;
    }),
    "graded onto d3"
  ).toBe(true);
  const last = frames[frames.length - 1];
  expect(contactIn(last, carried, top)).toBe(1);
  expect(contactIn(last, onto, carried)).toBe(1);
});

// A capstone flattening a wall: the wall has no stack contact while it
// stands, and gets one as it lies down under the capstone, graded by how
// flat it lies and how near the capstone is, whole once both rest; called
// back, it loses it likewise as the capstone rises and the wall stands up,
// none once it stands; nothing popping either way
test("a capstone crushing a wall darkens it only once it lies flat", async ({
  page,
}) => {
  test.setTimeout(480000);
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5 2. Cc3 Sd3');
  await enter3D(page);
  const [cap, wall] = await page.evaluate(() =>
    ["c3", "d3"].map(
      (square) =>
        Object.values(window.app.$store.state.game.board.pieces).find(
          (p) => p.square === square
        ).id
    )
  );
  const dims = await page.evaluate(
    async () => (await window.app.$scene3d()).dimensions
  );
  const { SELECTED_LIFT } = dims;
  const d3 = await squareOf(page, "d3");
  const lying = (p) => p.kind === "flat" && p.stand === undefined;
  // No contact while it stands
  const wrong = (frames) =>
    frames.flatMap(({ p, contacts, others }, i) => {
      const contact = contacts.find((c) => c.id === wall);
      return contact && standOf(others[wall]) >= 1
        ? [
            `frame ${i}: ${contact.opacity.toFixed(3)} on the wall, ${
              others[wall].kind
            } stand ${others[wall].stand}, cap y ${p.y.toFixed(3)}`,
          ]
        : [];
    });
  // Over the wall, on it or coming down to it, while it stands
  const overWall = (frames) =>
    frames.filter(
      ({ p, others }) =>
        Math.abs(p.x - d3.x) < 0.5 &&
        Math.abs(p.z - d3.z) < 0.5 &&
        !lying(others[wall])
    ).length;
  const crush = await playFrames(
    page,
    cap,
    [["true", `"game/INSERT_PLY", "c3>"`]],
    SELECTED_LIFT,
    [wall, cap]
  );
  expect(crush.done).toBe(1);
  expect(overWall(crush.frames)).toBeGreaterThan(2);
  expect(wrong(crush.frames)).toEqual([]);
  expect(contactJumps(crush.frames, wall, cap, dims)).toEqual([]);
  const crushed = crush.frames[crush.frames.length - 1];
  expect(lying(crushed.others[wall])).toBe(true);
  expect(crushed.contacts).toContainEqual({
    id: wall,
    upper: cap,
    opacity: 1,
  });
  await atRest(page);
  const undone = await playFrames(
    page,
    cap,
    [["true", `"game/PREV", { half: false, times: 1 }`]],
    SELECTED_LIFT,
    [wall, cap]
  );
  expect(undone.done).toBe(1);
  expect(wrong(undone.frames)).toEqual([]);
  expect(contactJumps(undone.frames, wall, cap, dims)).toEqual([]);
  // Graded as it goes, not dropped at once
  expect(
    undone.frames.some(({ contacts }) => {
      const c = contacts.find((c) => c.id === wall);
      return c && c.opacity > 0 && c.opacity < 1;
    }),
    "graded as the capstone leaves"
  ).toBe(true);
  const stood = undone.frames[undone.frames.length - 1];
  expect(stood.others[wall].kind).toBe("wall");
  expect(stood.contacts.find((c) => c.id === wall)).toBe(undefined);
});

// A piece lifted, or chosen from the reserve, has no contact shade; put
// back, its shade grows as it comes down, whole once it lies where it rests,
// and is as wide as the piece stands: by every way it is put back
for (const [name, setup, putBack, alone] of [
  [
    "a reserve wall let go by a tap on the panel",
    [["game/SELECT_PIECE", { type: "flat" }], ["toggle"]],
    ["drop"],
  ],
  [
    "a reserve wall let go for the capstone",
    [["game/SELECT_PIECE", { type: "flat" }], ["toggle"]],
    ["game/SELECT_PIECE", { type: "cap" }],
  ],
  // Lies back down in its pile as a flat, not left standing there
  [
    "a reserve wall let go by Escape",
    [["game/SELECT_PIECE", { type: "flat" }], ["toggle"]],
    ["Escape"],
  ],
  [
    "a reserve flat let go for the capstone",
    [["game/SELECT_PIECE", { type: "flat" }]],
    ["game/SELECT_PIECE", { type: "cap" }],
  ],
  [
    "a reserve flat let go by a tap on the panel",
    [["game/SELECT_PIECE", { type: "flat" }]],
    ["drop"],
  ],
  [
    "a flat on the board put back",
    [["game/SELECT_SQUARE", { square: "c1" }]],
    ["game/CANCEL_MOVE"],
    "c1",
  ],
]) {
  test(`the contact shade follows the piece down: ${name}`, async ({
    page,
  }) => {
    await loadPTN(page, PILE_BOTTOM);
    await enter3D(page);
    const run = (action) =>
      action[0] === "Escape"
        ? page.keyboard.press("Escape")
        : page.evaluate(([type, payload]) => {
            if (type === "drop") {
              return window.__vm.Board.dropPiece();
            }
            if (type === "toggle") {
              // As a second tap on the chosen reserve piece does
              return window.app.$store.dispatch("game/SELECT_PIECE", {
                type: "flat",
                alt: true,
              });
            }
            return window.app.$store.dispatch(type, payload);
          }, action);
    const id = await page.evaluate((square) => {
      const { pieces } = window.app.$store.state.game.board;
      if (square) {
        return Object.values(pieces).find((p) => p.square === square).id;
      }
      return Object.values(pieces)
        .filter((p) => !p.square && p.color === 1 && p.type === "flat")
        .sort((a, b) => a.index - b.index)[0].id;
    }, alone);
    const drawn = () =>
      page.evaluate((id) => {
        const shot = window.__vm.BoardScene.scene.snapshot();
        return {
          piece: shot.pieces.find((p) => p.id === id),
          shade: shot.shades.find((s) => s.id === id) || null,
        };
      }, id);
    const resting = await drawn();
    expect(resting.piece.y).toBe(0);
    expect(resting.shade.opacity).toBe(1);
    const { SELECTED_LIFT, FLAT_SIZE, FLAT_THICKNESS } = await page.evaluate(
      async () => (await window.app.$scene3d()).dimensions
    );
    for (const action of setup) {
      await run(action);
      await atRest(page);
    }
    // Chosen: lifted, with no shade, and a wall if it was stood up
    const lifted = await drawn();
    expect(lifted.piece.y).toBeCloseTo(SELECTED_LIFT, 6);
    expect(lifted.shade).toBe(null);
    const wall = lifted.piece.kind === "wall";
    expect(wall).toBe(setup.length > 1);
    await timeScale(page, 0);
    let held;
    try {
      await run(putBack);
      // A quarter, half and three quarters of the way down
      held = [];
      for (const share of [0.75, 0.5, 0.25]) {
        held.push(await holdShade(page, id, `p.y < ${SELECTED_LIFT * share}`));
      }
    } finally {
      await timeScale(page, 1);
    }
    let previous = 0;
    held.forEach((at, i) => {
      expect(at, `held ${i}`).not.toBe(null);
      const { piece, shade } = at;
      // Neither the lifted piece's (none) nor the resting one's (whole), and
      // darker the lower it is
      expect(shade, `shade at y ${piece.y}`).not.toBe(null);
      expect(shade.opacity).toBeGreaterThan(previous);
      expect(shade.opacity).toBeLessThan(1);
      previous = shade.opacity;
      if (wall) {
        // Lying down, and as wide as it is drawn standing (turned on its
        // edge, so wider than a wall's)
        expect(piece.stand).toBeGreaterThan(0);
        expect(piece.stand).toBeLessThan(1);
        const a = (piece.stand * Math.PI) / 2;
        expect(shade.width).toBeCloseTo(
          FLAT_SIZE * Math.cos(a) + FLAT_THICKNESS * Math.sin(a),
          6
        );
        expect(shade.width).toBeGreaterThan(FLAT_THICKNESS + 1e-3);
      }
    });
    await atRest(page);
    expect(await drawn()).toEqual(resting);
  });
}

// A reserve piece stood up or laid down while chosen stays lifted, with no
// contact shade all the while
test("a chosen reserve piece turned has no contact shade", async ({ page }) => {
  await loadPTN(page, PILE_BOTTOM);
  await enter3D(page);
  await page.evaluate(() =>
    window.app.$store.dispatch("game/SELECT_PIECE", { type: "flat" })
  );
  await atRest(page);
  const id = await page.evaluate(
    () => window.app.$store.state.game.selected.pieces[0].id
  );
  for (const stand of ["p.stand > 0.5", "p.stand < 0.5"]) {
    await timeScale(page, 0);
    let held;
    try {
      await page.evaluate(() =>
        window.app.$store.dispatch("game/SELECT_PIECE", {
          type: "flat",
          alt: true,
        })
      );
      held = await holdShade(page, id, `p.stand !== undefined && ${stand}`);
    } finally {
      await timeScale(page, 1);
    }
    expect(held).not.toBe(null);
    expect(held.shade).toBe(null);
    await atRest(page);
  }
});

// A jump of many plies (the first and last buttons): a wall going back to
// its reserve pile lies down on the way, and a flat going from it to stand
// as a wall stands up on the way, as a wall placed does, each wall held half
// way across in turn; with a capstone in the game too, flying back with
// them, which flies to its own place in the reserve, not to one over it (a
// capstone landing on a wall it flattens is aimed at the wall's top)
for (const [name, ptn] of [
  ["with a capstone", '[Size "5"]\n\n1. a1 e5 2. Sc3 Sc4 3. Cd3 b2'],
  ["without a capstone", '[Size "5"]\n\n1. a1 e5 2. Sc3 Sc4 3. d3 b2'],
]) {
  test(`walls turn on the way in a jump to either end (${name})`, async ({
    page,
  }) => {
    await loadPTN(page, ptn);
    await enter3D(page);
    const { walls, caps } = await page.evaluate(() => {
      const pieces = Object.values(window.app.$store.state.game.board.pieces);
      return {
        walls: pieces.filter((p) => p.square && p.isStanding).map((p) => p.id),
        caps: pieces
          .filter((p) => p.square && p.type === "cap")
          .map((p) => p.id),
      };
    });
    expect(walls).toHaveLength(2);
    expect(caps).toHaveLength(name === "with a capstone" ? 1 : 0);
    const drawn = (id) =>
      page.evaluate(
        (id) =>
          window.__vm.BoardScene.scene
            .snapshot()
            .pieces.find((p) => p.id === id),
        id
      );
    // Where the piece `id` rests in the position shown
    const target = (id) =>
      page.evaluate(async (id) => {
        const { layout } = await window.app.$scene3d();
        const { state } = window.app.$store;
        return layout
          .pieceTransforms({
            pieces: state.game.board.pieces,
            config: state.game.config,
            transform: state.ui.boardTransform,
            showUnplayed: state.ui.unplayedPieces,
            buried: state.ui.board3DBuried,
          })
          .find((p) => p.id === id);
      }, id);
    // Jumps by `action`, holding the piece `id` once it passes `when` (an
    // expression of `p` and `to`, where it will rest): it as held, or null
    const jump = async (action, id, when) => {
      const from = await drawn(id);
      await timeScale(page, 0);
      let held;
      let to;
      try {
        await page.evaluate(
          (action) => window.app.$store.dispatch(action),
          action
        );
        to = await target(id);
        held = (await holdWhen(
          page,
          id,
          `(${when})(p, ${JSON.stringify(to)}, ${JSON.stringify(from)})`,
          [["true", 0.01]],
          APP_SCENE
        ))
          ? await drawn(id)
          : null;
      } finally {
        await timeScale(page, 1);
      }
      await atRest(page);
      return { held, to };
    };
    // Each wall, half way across in the air
    const halfWay =
      "(p, to, from) => p.air && (p.x - (from.x + to.x) / 2) * Math.sign(to.x - from.x) > 0";
    for (const id of walls) {
      for (const [action, kind] of [
        ["game/FIRST", "flat"],
        ["game/LAST", "wall"],
      ]) {
        const { held, to } = await jump(action, id, halfWay);
        expect(to.kind).toBe(kind);
        expect(held, `${action}: ${id} caught half way`).not.toBe(null);
        // Turning: neither standing nor lying
        expect(held.stand, `${action}: ${id}`).toBeGreaterThan(0.05);
        expect(held.stand, `${action}: ${id}`).toBeLessThan(0.95);
        for (const wall of walls) {
          const piece = await drawn(wall);
          expect(piece.kind, `${action}: ${wall}`).toBe(kind);
          expect(piece.stand, `${action}: ${wall}`).toBe(undefined);
        }
      }
    }
    // The capstone over its place in the reserve: come down nearly to it,
    // not still a wall's height above it; then where it rests
    const { PIECE_HEIGHT } = await page.evaluate(
      async () => (await window.app.$scene3d()).dimensions
    );
    const perch = PIECE_HEIGHT.wall - PIECE_HEIGHT.flat;
    for (const id of caps) {
      const { held, to } = await jump(
        "game/FIRST",
        id,
        "(p, to) => p.air && Math.hypot(p.x - to.x, p.z - to.z) < 0.02"
      );
      expect(held, `${id} caught over its place`).not.toBe(null);
      expect(held.y - to.y, `${id} over its place`).toBeLessThan(perch / 2);
      const piece = await drawn(id);
      expect([piece.x, piece.y, piece.z]).toEqual([to.x, to.y, to.z]);
      await jump("game/LAST", id, "() => false");
    }
  });
}

for (const buried of ["fade", "mini"]) {
  test(`a move that buries a piece ends at the position (${buried})`, async ({
    page,
  }) => {
    // c1 holds five, white's b1 flat joins them: the bottom one is buried
    await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x5/x5/x,1,21212,x2 1 10"]');
    await setUI(page, "board3DBuried", buried);
    try {
      await enter3D(page);
      await moves(page, ["game/INSERT_PLY", "b1>"]);
      await expectAtPosition(page);
      const shot = await page.evaluate(
        () => window.__vm.BoardScene.scene.snapshot().pieces
      );
      const c1 = shot.filter((p) => p.square === "c1");
      expect(c1).toHaveLength(6);
      expect(c1.filter((p) => p.faded || p.mini)).toHaveLength(1);
      await moves(page, ["game/PREV", { half: false, times: 1 }]);
      await expectAtPosition(page);
    } finally {
      await setUI(page, "board3DBuried", "fade");
    }
  });
}

test("a move called back mid-flight goes back from where it is", async ({
  page,
}) => {
  await loadPTN(page, POSITION);
  await enter3D(page);
  // The piece e1 will take, as drawn
  const id = await page.evaluate(() => {
    const { pieces } = window.app.$store.state.game.board;
    return Object.values(pieces)
      .filter((p) => !p.square && p.color === 1 && p.type === "flat")
      .sort((a, b) => a.index - b.index)[0].id;
  });
  const drawn = () =>
    page.evaluate(
      (id) =>
        window.__vm.BoardScene.scene.snapshot().pieces.find((p) => p.id === id),
      id
    );
  const rest = await drawn();
  await timeScale(page, 0.02);
  try {
    await page.evaluate(() =>
      window.app.$store.dispatch("game/INSERT_PLY", "e1")
    );
    // How far across it is from where it rested
    const away = (p) => Math.hypot(p.x - rest.x, p.z - rest.z);
    // Well on its way, and high
    await expect
      .poll(
        async () => {
          const p = await drawn();
          return p.y > rest.y + 0.3 && away(p) > 0.3;
        },
        { timeout: 30000 }
      )
      .toBe(true);
    await timeScale(page, 0);
    // As drawn on the stopped clock
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve))
        )
    );
    const mid = await drawn();
    await page.evaluate(() =>
      window.app.$store.dispatch("game/PREV", { half: false, times: 1 })
    );
    await expect
      .poll(() =>
        page.evaluate(
          (id) => window.app.$store.state.game.board.pieces[id].square,
          id
        )
      )
      .toBe(null);
    // A frame on: on the stopped clock it is still where it was, turned
    // back, not jumped
    const back = await page.evaluate(
      (id) =>
        new Promise((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() =>
              resolve(
                window.__vm.BoardScene.scene
                  .snapshot()
                  .pieces.find((p) => p.id === id)
              )
            )
          )
        ),
      id
    );
    for (const key of ["x", "y", "z"]) {
      expect(back[key], key).toBeCloseTo(mid[key], 9);
    }
    expect((await sceneStats(page)).moving).toBeGreaterThan(0);
    // ...and from there it goes back toward the reserve, in the air
    await timeScale(page, 0.02);
    const heights = [];
    const air = [];
    await expect
      .poll(
        async () => {
          const p = await drawn();
          heights.push(p.y);
          air.push(Boolean(p.air));
          return away(p) < away(mid) - 0.05;
        },
        { timeout: 30000 }
      )
      .toBe(true);
    // An arc: in the air on its way, not sliding
    expect(air).toContain(true);
    // ...in the air: above where it rested, all the way
    heights.forEach((y) => expect(y).toBeGreaterThan(rest.y));
  } finally {
    await timeScale(page, 1);
  }
  await atRest(page);
  await expectAtPosition(page);
});

test("a move called back and forth mid-flight rises no higher than one hop", async ({
  page,
}) => {
  await loadPTN(page, POSITION);
  await enter3D(page);
  // The piece e1 will take, and, each frame, how high it is drawn, the
  // highest so far, and whether it is coming down
  await page.evaluate(() => {
    const { pieces } = window.app.$store.state.game.board;
    const id = Object.values(pieces)
      .filter((p) => !p.square && p.color === 1 && p.type === "flat")
      .sort((a, b) => a.index - b.index)[0].id;
    const track = (window.__track = { top: -Infinity, falling: false });
    let last = null;
    const frame = () => {
      const p = window.__vm.BoardScene.scene
        .snapshot()
        .pieces.find((piece) => piece.id === id);
      track.top = Math.max(track.top, p.y);
      track.falling = last !== null && p.y < last - 1e-6;
      last = p.y;
      track.raf = requestAnimationFrame(frame);
    };
    frame();
  });
  const track = () =>
    page.evaluate(() => ({
      top: window.__track.top,
      falling: window.__track.falling,
    }));
  const step = (name) =>
    page.evaluate(
      (name) => window.app.$store.dispatch(name, { half: false, times: 1 }),
      name
    );
  await timeScale(page, 0.1);
  try {
    // One hop on its own, to its top
    await page.evaluate(() =>
      window.app.$store.dispatch("game/INSERT_PLY", "e1")
    );
    await atRest(page);
    const hop = (await track()).top;
    await step("game/PREV");
    await atRest(page);
    // Called back each time it comes down (from the top of its arch, if it
    // rises), a few frames on at the least
    for (let i = 0; i < 8; i++) {
      await step(i % 2 ? "game/PREV" : "game/NEXT");
      await page.evaluate(
        () =>
          new Promise((resolve) => {
            let n = 4;
            const next = () => (--n ? requestAnimationFrame(next) : resolve());
            requestAnimationFrame(next);
          })
      );
      await expect
        .poll(async () => (await track()).falling, { timeout: 30000 })
        .toBe(true);
    }
    await atRest(page);
    // Taking it over in the air adds no arch above where it already is
    expect((await track()).top).toBeLessThan(hop + 0.2);
  } finally {
    await timeScale(page, 1);
    await page.evaluate(() => cancelAnimationFrame(window.__track.raf));
  }
  await expectAtPosition(page);
});

test("a buried piece fades as its burier lands", async ({ page }) => {
  // c1 holds five, white's b1 flat joins them: the bottom one is buried
  await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x5/x5/x,1,21212,x2 1 10"]');
  await enter3D(page);
  const faded = async () => (await sceneStats(page)).faded;
  const before = await faded();
  await timeScale(page, 0.02);
  try {
    await page.evaluate(() =>
      window.app.$store.dispatch("game/INSERT_PLY", "b1>")
    );
    await expect
      .poll(async () => (await sceneStats(page)).moving, { timeout: 30000 })
      .toBeGreaterThan(0);
    // In flight: nothing faded yet
    await page.evaluate(() => window.__vm.BoardScene.scene.render());
    expect(await faded()).toBe(before);
  } finally {
    await timeScale(page, 1);
  }
  await atRest(page);
  expect(await faded()).toBe(before + 1);
});

test("a change of more than one ply lets the pieces pass each other", async ({
  page,
}) => {
  await loadPTN(page, POSITION);
  await enter3D(page);
  // What the pieces are given with, from now on
  await page.evaluate(() => {
    const scene = window.__vm.BoardScene.scene;
    // The scene's own, not a wrapper left by an earlier test on this
    // page (shared by the tests of a worker)
    const setPieces = (scene.ownSetPieces =
      scene.ownSetPieces || scene.setPieces);
    window.__given = [];
    scene.setPieces = (pieces, counts, options = {}) => {
      window.__given.push(Boolean(options.jump));
      return setPieces(pieces, counts, options);
    };
  });
  const jumps = async (action) => {
    await page.evaluate(() => (window.__given.length = 0));
    await page.evaluate(
      ([type, payload]) => window.app.$store.dispatch(type, payload),
      action
    );
    await expect
      .poll(() => page.evaluate(() => window.__given.length))
      .toBeGreaterThan(0);
    await atRest(page);
    return page.evaluate(() => [...new Set(window.__given)]);
  };
  // One ply, either way, and a move played
  expect(await jumps(["game/PREV", { half: false, times: 1 }])).toEqual([
    false,
  ]);
  expect(await jumps(["game/NEXT", { half: false, times: 1 }])).toEqual([
    false,
  ]);
  expect(await jumps(["game/INSERT_PLY", "e1"])).toEqual([false]);
  // To the start and back to the end: many at once
  expect(await jumps(["game/FIRST"])).toEqual([true]);
  expect(await jumps(["game/LAST"])).toEqual([true]);
  expect(await jumps(["game/PREV", { half: false, times: 3 }])).toEqual([true]);
  // To the end, a ply back, and another ply played there instead of e1: one
  // ply each. Then over to e1, its sibling: the board takes e2 back and plays
  // e1, two plies' change, so a jump
  expect(await jumps(["game/LAST"])).toEqual([true]);
  expect(await jumps(["game/PREV", { half: false, times: 1 }])).toEqual([
    false,
  ]);
  expect(await jumps(["game/INSERT_PLY", "e2"])).toEqual([false]);
  const e1 = await page.evaluate(
    () =>
      Object.values(window.app.$store.state.game.ptn.allPlies).find(
        (ply) => ply.text === "e1"
      ).id
  );
  expect(await jumps(["game/GO_TO_PLY", { plyID: e1, isDone: true }])).toEqual([
    true,
  ]);
});

test("the ply a step is measured from follows the position", async ({
  page,
}) => {
  await loadPTN(page, POSITION);
  await enter3D(page);
  await page.evaluate(() => {
    const scene = window.__vm.BoardScene.scene;
    // The scene's own, not a wrapper left by an earlier test on this
    // page (shared by the tests of a worker)
    const setPieces = (scene.ownSetPieces =
      scene.ownSetPieces || scene.setPieces);
    window.__given = [];
    scene.setPieces = (pieces, counts, options = {}) => {
      window.__given.push(Boolean(options.jump));
      return setPieces(pieces, counts, options);
    };
  });
  const step = (action) =>
    page.evaluate(
      ([type, payload]) => window.app.$store.dispatch(type, payload),
      action
    );
  await step(["game/FIRST"]);
  await atRest(page);
  // Two plies on, with the pieces not given meanwhile, as when a change of
  // position leaves the pieces as they were
  await page.evaluate(() => {
    const vm = window.__vm.BoardScene;
    window.__givePieces = vm.givePieces;
    vm.givePieces = () => {};
  });
  try {
    await step(["game/NEXT", { half: false, times: 1 }]);
    await step(["game/NEXT", { half: false, times: 1 }]);
  } finally {
    // Once the steps' watchers have run, not before: a frame or two on
    await page.evaluate(async () => {
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve))
      );
      const vm = window.__vm.BoardScene;
      vm.givePieces = window.__givePieces;
    });
  }
  // The next ply is one from where the board is, not three from where the
  // pieces were last given
  await page.evaluate(() => (window.__given.length = 0));
  await step(["game/NEXT", { half: false, times: 1 }]);
  await expect
    .poll(() => page.evaluate(() => window.__given.length))
    .toBeGreaterThan(0);
  await atRest(page);
  expect(await page.evaluate(() => [...new Set(window.__given)])).toEqual([
    false,
  ]);
});

// A turn or flip that starts while pieces are in the air first puts them
// where they land (and fades what they bury), as a move during a turn
// first ends the turn: nothing rides the board in the air
test("a turn during a move starts from where the pieces land", async ({
  page,
}) => {
  // c1 holds five, white's b1 flat joins them: the bottom one is buried
  await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x5/x5/x,1,21212,x2 1 10"]');
  await enter3D(page);
  const faded = async () => (await sceneStats(page)).faded;
  const before = await faded();
  // Each ply, the board's transform as it flies, and how many more pieces
  // are faded than at first once it has landed
  for (const [ply, transform, buried] of [
    ["b1>", [1, 0], 1],
    // From the reserve, and a flip
    ["e5", [1, 1], 1],
  ]) {
    await timeScale(page, 0.02);
    try {
      await page.evaluate(
        (ply) => window.app.$store.dispatch("game/INSERT_PLY", ply),
        ply
      );
      await expect
        .poll(async () => (await sceneStats(page)).moving, { timeout: 30000 })
        .toBeGreaterThan(0);
      // Well on the way
      await page.evaluate(() =>
        window.__vm.BoardScene.scene.setTimeScale(0.002)
      );
      const shot = await page.evaluate(async (transform) => {
        const { layout } = await window.app.$scene3d();
        const { state, dispatch } = window.app.$store;
        await dispatch("ui/SET_UI", ["boardTransform", transform]);
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const scene = window.__vm.BoardScene.scene;
        const shot = scene.snapshot();
        const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
        const size = state.game.config.size;
        return {
          body: shot.body || null,
          drawn: shot.pieces,
          placed: layout
            .pieceTransforms({
              pieces: state.game.board.pieces,
              config: state.game.config,
              transform: state.ui.boardTransform,
              showUnplayed: state.ui.unplayedPieces,
              buried: state.ui.board3DBuried,
            })
            .sort(byId)
            .map((p) => ({ ...p, on: layout.onBoard(size, p) })),
          faded: scene.stats().faded,
        };
      }, transform);
      // At rest on the board as it starts to turn: each piece on it as high
      // above the board as where it lands, the rest where they land
      const lift = shot.body ? shot.body.lift : 0;
      const off = shot.placed
        .map((to) => {
          const from = shot.drawn.find((p) => p.id === to.id);
          const y = to.on ? from.y - lift : from.y;
          return Math.abs(y - to.y) > 1e-3 ? `${to.id} ${y} not ${to.y}` : null;
        })
        .filter(Boolean);
      expect(off, `${ply}: not at rest`).toEqual([]);
      expect(shot.faded, `${ply}: faded`).toBe(before + buried);
    } finally {
      await timeScale(page, 1);
    }
    await atRest(page);
    await expectAtPosition(page);
  }
});

// On a portrait screen, the vertical layout: the reserve in a panel under
// the board
test.describe("in the vertical layout", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(() => page.evaluate(() => window.app.$store.state.ui.isVertical), {
        timeout: 30000,
      })
      .toBe(true);
  });
  test.afterEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  test("a game played by taps in 3D is the game played in 2D", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]');
    await choose(page, "2d");
    await expect(page.locator(".board-container .square")).toHaveCount(36, {
      timeout: 30000,
    });
    await find(page, "Board");
    for (const [kind, target, button = "left"] of MOVES) {
      if (kind === "square") {
        await page
          .locator(`.board-container .square[data-coord="${target}"]`)
          .click({ button });
      } else {
        const box = await page.evaluate((id) => {
          const b = window.__vm.Board.$refs[id][0].$refs.stone;
          const r = b.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }, target);
        await page.mouse.click(box.x, box.y, { button });
      }
    }
    const flat = await branchLine(page, "");
    for (const mode of ["tilt", "turntable"]) {
      await loadPTN(page, '[Size "6"]');
      await setUI(page, "board3DRotation", mode);
      await enter3D(page);
      expect(
        await page.evaluate(() => window.__vm.Board.sceneLayout.vertical)
      ).toBe(true);
      for (const [kind, target, button = "left"] of MOVES) {
        if (kind === "square") {
          await tapSquare(page, target, button);
        } else {
          await tapPiece(page, target, button);
        }
      }
      expect(await branchLine(page, ""), mode).toEqual(flat);
    }
  });

  test("a tap on a reserve pile chooses its piece, and on the panel lets it go", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
    await setUI(page, "board3DRotation", "turntable");
    await enter3D(page);
    // White's capstone, on its own at the panel's left end
    const cap = await page.evaluate(() => {
      const { pieces } = window.app.$store.state.game.board;
      return window.__vm.BoardScene.targets.reserve
        .map((stack) => stack.id)
        .find((id) => pieces[id].color === 1 && pieces[id].isCapstone);
    });
    expect(cap).toBeTruthy();
    await tapPiece(page, cap);
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.app.$store.state.game.selected.pieces.map((p) => p.type)
        )
      )
      .toEqual(["cap"]);
    // The panel, between the two players' piles, by the board: lets it go,
    // as a click on the 2D board's panel does
    const panel = await page.evaluate(() => {
      const P = window.__vm.Board.sceneLayout.panel;
      return [0, 0, P.z0 + 0.1];
    });
    await atRest(page);
    const at = await drawnAt(page, panel);
    await page.mouse.click(at.x, at.y);
    await expect
      .poll(() =>
        page.evaluate(() => window.app.$store.state.game.selected.pieces.length)
      )
      .toBe(0);
    // Chosen again, and played on c3
    await tapPiece(page, cap);
    await tapSquare(page, "c3");
    await expect.poll(() => branchLine(page, "")).toEqual(["a1", "f6", "Cc3"]);
  });

  test("hover follows the pointer, over the squares and the reserve", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
    await enter3D(page);
    const cursor = () =>
      page.evaluate(
        () => getComputedStyle(document.querySelector(".board-space")).cursor
      );
    // The square nearest the panel, then white's top flat in it
    const a1 = await drawnAt(page, await squareTop(page, "b1"));
    await page.mouse.move(a1.x, a1.y);
    await expect.poll(async () => (await store(page)).hovered).toBe("b1");
    await expect.poll(cursor).toBe("pointer");
    const flat = await page.evaluate(() => {
      const { pieces } = window.app.$store.state.game.board;
      return window.__vm.BoardScene.targets.reserve
        .map((stack) => stack.id)
        .find((id) => pieces[id].color === 1 && !pieces[id].isCapstone);
    });
    const top = await drawnAt(page, await pieceTop(page, flat));
    await page.mouse.move(top.x, top.y);
    await expect.poll(async () => (await store(page)).hovered).toBe(null);
    await expect.poll(cursor).toBe("pointer");
    const away = await outside(page);
    await page.mouse.move(away.x, away.y);
    await expect.poll(cursor).not.toBe("pointer");
  });
});

// A vertical drag in 3D, in Tilt and Turntable, tilts half as far again for
// each pixel as 2.5D's; a sideways drag is as it was in each
test("a vertical drag in 3D is half again as sensitive as 2.5D's", async ({
  page,
}) => {
  const drags = () =>
    page.evaluate(() => {
      const { Board } = window.__vm;
      const width = Board.size.width;
      const tilt = Board.tiltFrom([0.2, 0.3], { x: 0, y: -10 }, false);
      const across = Board.tiltFrom([0.2, 0.3], { x: 10, y: 0 }, false);
      const turntable = Board.turntableFrom([10, 30], { x: 0, y: -10 });
      const round = Board.turntableFrom([10, 30], { x: -10, y: 0 });
      return {
        // In degrees for 100 px across a board 1000 px wide, from 10 px
        // (well within the limits, where a drag is linear)
        tilt: ((tilt[1] - 0.3) * 30 * width) / 100,
        across: ((across[0] - 0.2) * 30 * width) / 100,
        elevation: ((turntable[1] - 30) * width) / 100,
        azimuth: ((round[0] - 10) * width) / 100,
        still: [tilt[0], across[1], turntable[0], round[1]],
      };
    });
  await enter3D(page);
  const scene = await drags();
  expect(scene.tilt).toBeCloseTo(13.5, 6);
  expect(scene.elevation).toBeCloseTo(13.5, 6);
  expect(scene.across).toBeCloseTo(9, 6);
  expect(scene.azimuth).toBeCloseTo(18, 6);
  expect(scene.still).toEqual([0.2, 0.3, 10, 30]);
  await choose(page, "2.5d");
  await expect
    .poll(() => page.evaluate(() => window.__vm.Board.sceneShowing))
    .toBe(false);
  const css = await drags();
  expect(css.tilt).toBeCloseTo(9, 6);
  expect(css.across).toBeCloseTo(9, 6);
  // The same drag, half as far again in 3D
  expect(scene.tilt / css.tilt).toBeCloseTo(1.5, 6);
  expect(scene.elevation / css.tilt).toBeCloseTo(1.5, 6);
});

// A piece waiting out its motion's start is drawn where it was: no frame
// redraws the shadows for it. With the clock held, a move's pieces wait.
test("pieces waiting to move redraw no shadows", async ({ page }) => {
  await loadPTN(page, POSITION);
  await enter3D(page);
  await timeScale(page, 0);
  try {
    await page.evaluate(() =>
      window.app.$store.dispatch("game/INSERT_PLY", "2c3<11")
    );
    await expect
      .poll(async () => (await sceneStats(page)).moving)
      .toBeGreaterThan(0);
    const before = await sceneStats(page);
    // A few frames, however slowly they come
    await expect
      .poll(async () => (await sceneStats(page)).frames, { timeout: 60000 })
      .toBeGreaterThan(before.frames + 5);
    const after = await sceneStats(page);
    expect(after.shadowFrames - before.shadowFrames).toBe(0);
  } finally {
    await timeScale(page, 1);
  }
  await atRest(page);
  await expectAtPosition(page);
});

// While the view is turned or zoomed, by any gesture, nothing is hovered:
// not the store's square, not the scene's, and no pointer cursor; once it
// ends, what is under the mouse is hovered again
test.describe("hover while the view turns or zooms", () => {
  const hoverState = (page) =>
    page.evaluate(() => ({
      store: window.app.$store.state.game.hoveredSquare,
      scene: window.__vm.Board.sceneHoverState.coord,
      cursor: window.__vm.Board.sceneCursor,
    }));
  // What the scene picks under a page point now
  const pickedAt = (page, { x, y }) =>
    page.evaluate(
      ([x, y]) => {
        const hit = window.__vm.BoardScene.pickAt(x, y);
        return hit && hit.square ? hit.square : null;
      },
      [x, y]
    );
  const hoverC3 = async (page) => {
    const c3 = await drawnAt(page, await squareCentre(page, "c3"));
    await page.mouse.move(c3.x, c3.y);
    await expect.poll(async () => (await hoverState(page)).store).toBe("c3");
    await expect.poll(async () => (await hoverState(page)).scene).toBe("c3");
    return c3;
  };
  // The hover after each of `steps` pointer moves, a frame or two apart
  const during = async (page, steps) => {
    const seen = [];
    for (const { x, y } of steps) {
      await page.mouse.move(x, y);
      await page.waitForTimeout(50);
      seen.push(await hoverState(page));
    }
    return seen;
  };
  const nothing = { store: null, scene: null, cursor: null };
  // Once the view has come to rest where the gesture left it (it may go on
  // after the release: a turn let go of past its limits eases back, and a
  // slow device shows the last move a frame or more late), the square the
  // scene picks under `point` is hovered, in the store and in the scene
  const hoveredUnder = (page, point) =>
    expect
      .poll(
        async () => {
          const under = await pickedAt(page, point);
          const { store, scene } = await hoverState(page);
          return Boolean(under) && store === under && scene === under;
        },
        { timeout: 30000 }
      )
      .toBe(true);

  test.beforeEach(async ({ page }) => {
    await loadPTN(page, POSITION);
    await enter3D(page);
  });

  test("a middle-button drag over the board hovers nothing until let go", async ({
    page,
  }) => {
    const c3 = await hoverC3(page);
    await page.mouse.down({ button: "middle" });
    const seen = await during(
      page,
      [1, 2, 3, 4, 5, 6].map((i) => ({ x: c3.x - 12 * i, y: c3.y + 4 * i }))
    );
    seen.forEach((state, i) => expect(state, `move ${i}`).toEqual(nothing));
    await page.mouse.up({ button: "middle" });
    await atRest(page);
    await hoveredUnder(page, { x: c3.x - 72, y: c3.y + 24 });
    await resetView3D(page);
  });

  // As a left-button drag: the grabbing hand all the way, and nothing off
  // the board reacts to the pointer (no ply preview) until it is let go
  test("a middle-button drag over the PTN panel previews no ply until let go", async ({
    page,
  }) => {
    await setUI(page, "showPTN", true);
    const ply = page.locator(".q-drawer .ptn.ply[data-tps-after]").first();
    await ply.waitFor();
    // (once the panel has slid open)
    let box = null;
    await expect
      .poll(async () => {
        const was = box;
        box = await ply.boundingBox();
        return JSON.stringify(was) === JSON.stringify(box);
      })
      .toBe(true);
    const target = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const preview = page.locator(".ply-preview-tooltip");
    const cursorAt = ({ x, y }) =>
      page.evaluate(
        ([x, y]) => {
          const under = document.elementFromPoint(x, y);
          return under ? getComputedStyle(under).cursor : null;
        },
        [x, y]
      );
    // (hovered, it shows its preview)
    await page.mouse.move(target.x, target.y);
    await expect(preview).toHaveCount(1);
    const c3 = await hoverC3(page);
    await expect(preview).toHaveCount(0);
    await page.mouse.down({ button: "middle" });
    for (let i = 1; i <= 8; i++) {
      await page.mouse.move(
        c3.x + ((target.x - c3.x) * i) / 8,
        c3.y + ((target.y - c3.y) * i) / 8
      );
      await page.waitForTimeout(50);
    }
    await page.waitForTimeout(300);
    expect(await preview.count(), "no preview while dragging").toBe(0);
    expect(await cursorAt(target)).toBe("grabbing");
    await page.mouse.up({ button: "middle" });
    await atRest(page);
    expect(await cursorAt(target)).not.toBe("grabbing");
    // Hovered again, the ply shows its preview
    await page.mouse.move(target.x, target.y + 60);
    await page.mouse.move(target.x, target.y);
    await expect(preview).toHaveCount(1);
    await resetView3D(page);
  });

  test("a drag from the space across the board hovers nothing until let go", async ({
    page,
  }) => {
    const c3 = await hoverC3(page);
    const start = await outside(page);
    await page.mouse.move(start.x, start.y);
    await expect.poll(async () => (await hoverState(page)).store).toBe(null);
    await page.mouse.down();
    // Across the board, left to right, past c3
    const seen = await during(
      page,
      [1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({
        x: start.x + ((c3.x + 60 - start.x) * i) / 8,
        y: start.y + ((c3.y - start.y) * i) / 8,
      }))
    );
    seen.forEach((state, i) => expect(state, `move ${i}`).toEqual(nothing));
    await page.mouse.up();
    await atRest(page);
    await hoveredUnder(page, { x: c3.x + 60, y: c3.y });
    await resetView3D(page);
  });

  // A trackpad's pinch (Safari's gesture events) whose gestureend never
  // comes, focus lost: the zoom ends, and hover comes back
  test("a zoom left unfinished by a lost focus ends, and hovers again", async ({
    page,
  }) => {
    const c3 = await hoverC3(page);
    await page.evaluate(() => {
      const event = { preventDefault() {}, scale: 1.2 };
      window.__vm.Board.gestureStart(event);
      window.__vm.Board.gestureChange(event);
    });
    await expect.poll(async () => (await hoverState(page)).store).toBe(null);
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    expect(await page.evaluate(() => window.__vm.Board.zooming)).toBe(false);
    await atRest(page);
    const under = await pickedAt(page, c3);
    expect(under).not.toBeNull();
    await expect.poll(async () => (await hoverState(page)).store).toBe(under);
    await resetView3D(page);
  });

  test("a wheel zoom hovers nothing until it ends", async ({ page }) => {
    const c3 = await hoverC3(page);
    await page.keyboard.down("Control");
    const seen = [];
    try {
      for (let i = 0; i < 4; i++) {
        await page.mouse.wheel(0, -60);
        await page.waitForTimeout(50);
        seen.push(await hoverState(page));
      }
    } finally {
      await page.keyboard.up("Control");
    }
    seen.forEach((state, i) => expect(state, `wheel ${i}`).toEqual(nothing));
    await expect
      .poll(() => page.evaluate(() => window.__vm.Board.zooming))
      .toBe(false);
    await atRest(page);
    await hoveredUnder(page, c3);
    await resetView3D(page);
  });
});

// The tuning panel's Slow Motion (2x): every 3D animation takes twice as
// long, and the sounds of a move wait as long for its landings
test("slow motion doubles a move's landings and its sounds' delays", async ({
  page,
}) => {
  await loadPTN(page, POSITION);
  await enter3D(page);
  const sound = await page.evaluate(() => {
    const { ui } = window.app.$store.state;
    return [ui.sound, ui.soundVolume];
  });
  await page.evaluate(() => window.app.$sound.player.setContextFactory(null));
  await setUI(page, "sound", "moves");
  await setUI(page, "soundVolume", 80);
  const slow = (on) =>
    page.evaluate(async (on) => {
      const { slowMotion } = await window.app.$scene3d();
      slowMotion.setSlowMotion(on);
    }, on);
  // The spread's sounds' delays and its landings, then undone
  const spread = async () => {
    await page.evaluate(() => (window.app.$sound.player.history.length = 0));
    await page.evaluate(() =>
      window.app.$store.dispatch("game/INSERT_PLY", "2c3<11")
    );
    await expect
      .poll(
        () => page.evaluate(() => window.app.$sound.player.history.length),
        { timeout: 30000 }
      )
      .toBe(2);
    const heard = await page.evaluate(() =>
      window.app.$sound.player.history.map(({ at }) => at.toFixed(2))
    );
    const landings = await page.evaluate(() =>
      window.__vm.BoardScene.scene.landings().map((t) => t.toFixed(2))
    );
    await atRest(page);
    await page.evaluate(() => window.app.$store.dispatch("game/UNDO"));
    await atRest(page);
    return { heard, landings };
  };
  try {
    expect(await spread()).toEqual({
      heard: ["0.30", "0.39"],
      landings: ["0.30", "0.39"],
    });
    // (slowed, each sound comes as long after its piece looks landed as at
    // 1×: boot/sound.js landingStretch)
    await slow(true);
    expect(await spread()).toEqual({
      heard: ["0.58", "0.76"],
      landings: ["0.60", "0.78"],
    });
    // A test's time scale, set back to 1, leaves it on
    await timeScale(page, 1);
    expect(await spread()).toEqual({
      heard: ["0.58", "0.76"],
      landings: ["0.60", "0.78"],
    });
    // Not in 2.5D, where no scene shows: its CSS transitions are as ever
    await choose(page, "2.5d");
    await expect
      .poll(() => page.evaluate(() => window.__vm.Board.sceneShowing))
      .toBe(false);
    await page.evaluate(() => (window.app.$sound.player.history.length = 0));
    await page.evaluate(() =>
      window.app.$store.dispatch("game/INSERT_PLY", "2c3<11")
    );
    await expect
      .poll(() => page.evaluate(() => window.app.$sound.player.history.length))
      .toBe(2);
    expect(
      await page.evaluate(() =>
        window.app.$sound.player.history.map(({ at }) => at.toFixed(2))
      )
    ).toEqual(["0.30", "0.39"]);
    await page.evaluate(() => window.app.$store.dispatch("game/UNDO"));
    await enter3D(page);
    await slow(false);
    expect(await spread()).toEqual({
      heard: ["0.30", "0.39"],
      landings: ["0.30", "0.39"],
    });
  } finally {
    await slow(false);
    await setUI(page, "sound", sound[0]);
    await setUI(page, "soundVolume", sound[1]);
  }
});

// Animation Speed (ui.animationSpeed): every 3D animation runs that many
// times as fast, and the sounds of a move wait as long for its landings; it
// multiplies with the developer's slow motion
test.describe("Animation Speed", () => {
  test.beforeEach(async ({ page }) => {
    await page.evaluate(() => window.app.$sound.player.setContextFactory(null));
    await loadPTN(page, POSITION);
    await enter3D(page);
    await setUI(page, "sound", "moves");
    await setUI(page, "soundVolume", 80);
  });

  test.afterEach(async ({ page }) => {
    await page.evaluate(async () => {
      const { slowMotion } = await window.app.$scene3d();
      slowMotion.setSlowMotion(false);
      window.app.$sound.player.setContextFactory(null);
    });
    await setUI(page, "animationSpeed", 1);
    await timeScale(page, 1);
    await setUI(page, "sound", "off");
  });

  const slow = (page, on) =>
    page.evaluate(async (on) => {
      const { slowMotion } = await window.app.$scene3d();
      slowMotion.setSlowMotion(on);
    }, on);

  // The spread's sounds' delays and its landings, in seconds, then undone
  const spread = async (page) => {
    await page.evaluate(() => (window.app.$sound.player.history.length = 0));
    await page.evaluate(() =>
      window.app.$store.dispatch("game/INSERT_PLY", "2c3<11")
    );
    await expect
      .poll(
        () => page.evaluate(() => window.app.$sound.player.history.length),
        { timeout: 30000 }
      )
      .toBe(2);
    const result = await page.evaluate(() => ({
      heard: window.app.$sound.player.history.map(({ at }) => at),
      landings: window.__vm.BoardScene.scene.landings(),
    }));
    await atRest(page);
    await page.evaluate(() => window.app.$store.dispatch("game/UNDO"));
    await atRest(page);
    return result;
  };
  // (`heard`, where slowed, each sound as long after its piece looks landed
  // as at 1×, not at the landing's end: boot/sound.js landingStretch)
  const expectTimes = (times, expected, heard = expected) => {
    expect(times.heard).toHaveLength(expected.length);
    expect(times.landings).toHaveLength(expected.length);
    expected.forEach((t, i) => {
      expect(times.heard[i]).toBeCloseTo(heard[i], 9);
      expect(times.landings[i]).toBeCloseTo(t, 9);
    });
  };

  test("scales a move's landings and its sounds' delays", async ({ page }) => {
    // At 1×, exactly as ever
    const ever = await spread(page);
    expect(ever.heard).toEqual([0.3, 0.3 + 0.09]);
    expect(ever.landings.map((t) => t.toFixed(2))).toEqual(["0.30", "0.39"]);
    await setUI(page, "animationSpeed", 2);
    expectTimes(await spread(page), [0.15, 0.195]);
    await setUI(page, "animationSpeed", 0.5);
    expectTimes(await spread(page), [0.6, 0.78], [0.585, 0.7605]);
    // Times the developer's slow motion
    await slow(page, true);
    expectTimes(await spread(page), [1.2, 1.56], [1.155, 1.5015]);
    await setUI(page, "animationSpeed", 2);
    expectTimes(await spread(page), [0.3, 0.39]);
    await slow(page, false);
    await setUI(page, "animationSpeed", 1);
    expectTimes(await spread(page), [0.3, 0.39]);
  });

  // The scene's clock changes its rate where it is, so that a piece in the
  // air goes on from where it is drawn, faster; and the sound of its
  // landing, scheduled already, moves with it
  test("a change mid-arc carries on from where the piece is, its sound with it", async ({
    page,
  }) => {
    // A clock that stands still at 0 for the sounds: window.__starts has
    // each start() time, window.__stops each source's stopped before it
    // started
    const fakeContext = () =>
      page.evaluate(() => {
        window.__starts = [];
        window.__stops = [];
        window.app.$sound.player.setContextFactory(() => ({
          state: "running",
          currentTime: 0,
          destination: {},
          resume: () => Promise.resolve(),
          close: () => Promise.resolve(),
          createBuffer: () => ({ copyToChannel() {} }),
          createGain: () => ({ gain: {}, connect() {} }),
          createBufferSource: () => {
            let start = null;
            return {
              connect() {},
              start(time) {
                start = time;
                window.__starts.push(time);
              },
              stop() {
                window.__stops.push(start);
              },
            };
          },
        }));
      });
    await fakeContext();
    // A tenth of the speed, for the test to catch the piece in the air
    await timeScale(page, 0.1);
    await page.evaluate(() =>
      window.app.$store.dispatch("game/INSERT_PLY", "a3")
    );
    await expect
      .poll(() => page.evaluate(() => window.__starts), { timeout: 30000 })
      .toEqual([0.3]);
    const result = await page.evaluate(async () => {
      const { BoardScene } = window.__vm;
      const { scene } = BoardScene;
      const { state, dispatch } = window.app.$store;
      const { id } = Object.values(state.game.board.pieces).find(
        (piece) => piece.square === "a3"
      );
      const frame = () =>
        new Promise((resolve) => requestAnimationFrame(resolve));
      // A piece's place as drawn, and the clock, now
      const sample = () => {
        scene.drawNow();
        const piece = scene.snapshot().pieces.find((p) => p.id === id);
        return {
          clock: scene.now(),
          real: performance.now(),
          at: [piece.x, piece.y, piece.z],
        };
      };
      // Into the arc
      for (let i = 0; i < 3; i++) await frame();
      const before = [sample()];
      await frame();
      before.push(sample());
      await dispatch("ui/SET_UI", ["animationSpeed", 2]);
      await BoardScene.$nextTick();
      const after = [sample()];
      await frame();
      after.push(sample());
      const rate = ([a, b]) => (b.clock - a.clock) / ((b.real - a.real) / 1000);
      const dist = (a, b) => Math.hypot(...a.at.map((v, i) => v - b.at[i]));
      const speed = ([a, b]) => dist(a, b) / (b.clock - a.clock);
      const acrossClock = after[0].clock - before[1].clock;
      return {
        rates: [rate(before), rate(after)],
        // The step across the change, and as far as the arc's speed on
        // either side (per second of the clock) goes in its clock time
        step: dist(before[1], after[0]),
        bound: Math.max(speed(before), speed(after)) * acrossClock,
        acrossClock,
        acrossReal: (after[0].real - before[1].real) / 1000,
        flying: scene.stats().animating,
        moved: dist(before[0], after[1]) > 0,
      };
    });
    // Still in the air throughout, and moving
    expect(result.flying).toBe(true);
    expect(result.moved).toBe(true);
    // Twice the rate after
    expect(result.rates[0]).toBeCloseTo(0.1, 3);
    expect(result.rates[1]).toBeCloseTo(0.2, 3);
    // The clock ran on across the change, no faster than its new rate
    expect(result.acrossClock).toBeGreaterThanOrEqual(0);
    expect(result.acrossClock).toBeLessThanOrEqual(
      result.acrossReal * 0.2 + 1e-9
    );
    // No jump: the step across the change no longer than the arc goes in
    // that time (twice, for its curve)
    expect(result.step).toBeLessThanOrEqual(2 * result.bound + 1e-6);
    // The sound waits half as long from now (the context's clock is still at
    // 0): its old source stopped, a new one at its new time
    await expect
      .poll(() => page.evaluate(() => window.__starts))
      .toEqual([0.3, 0.15]);
    expect(await page.evaluate(() => window.__stops)).toEqual([0.3]);
    await timeScale(page, 1);
    await atRest(page);
    // Slow motion moves it as well (a new context: this one's clock never
    // reached the last sound)
    await fakeContext();
    await page.evaluate(() => window.app.$store.dispatch("game/UNDO"));
    await atRest(page);
    await timeScale(page, 0.1);
    await page.evaluate(() =>
      window.app.$store.dispatch("game/INSERT_PLY", "a3")
    );
    await expect
      .poll(() => page.evaluate(() => window.__starts), { timeout: 30000 })
      .toEqual([0.15]);
    await slow(page, true);
    await expect
      .poll(() => page.evaluate(() => window.__starts))
      .toEqual([0.15, 0.3]);
    expect(await page.evaluate(() => window.__stops)).toEqual([0.15]);
    await timeScale(page, 1);
    await atRest(page);
    await page.evaluate(() => window.app.$store.dispatch("game/UNDO"));
    await atRest(page);
  });

  // Steps coming faster than the pieces' slides end carry on from where the
  // pieces are drawn: at 0.25× the board still comes to rest an arc's time
  // after the last step, not a queue of them
  test("at 0.25× quick steps carry on, and nothing queues up", async ({
    page,
  }) => {
    await setUI(page, "animationSpeed", 0.25);
    await page.evaluate(() => window.app.$store.dispatch("game/FIRST"));
    await atRest(page);
    const last = await page.evaluate(async () => {
      const { dispatch } = window.app.$store;
      for (let i = 0; i < 8; i++) {
        await dispatch("game/NEXT", { half: false, times: 1 });
      }
      return window.__vm.BoardScene.scene.now();
    });
    await atRest(page);
    // Well under the eight steps' arcs in a row (2.4 s of the clock)
    const settled = await page.evaluate(() =>
      window.__vm.BoardScene.scene.now()
    );
    expect(settled - last).toBeLessThan(1.2);
  });
});
