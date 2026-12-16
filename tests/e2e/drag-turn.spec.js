// @ts-check
// Turning the 3D and 2.5D boards with a left-button or one-finger drag,
// anywhere on them, told apart from a tap by how far the press moves
// (Board.vue's drag*, dragTurn.js)
const { devices } = require("@playwright/test");
const { test, expect, openApp, loadPTN } = require("./helpers");
const {
  setUI,
  CHEAP_SCENE,
  sceneQuality,
  resetView3D,
  useWebGLArgs,
  hasWebGL,
  choose,
  find,
  showing,
} = require("./scene-helpers");

useWebGLArgs(test);

test.describe.configure({ timeout: 240000 });

// dragTurn.js's slops, in CSS px, and how long a flick may last
const SLOP = { mouse: 5, touch: 10 };
const FLICK_MS = 150;

const GAME = '[Size "6"]\n\n1. a1 f6';

// The views the drag turns: 3D in each Rotation mode, and 2.5D
const VIEWS = ["tilt", "turntable", "2.5d"];

test.beforeEach(async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await sceneQuality(page);
  await resetView3D(page);
  await setUI(page, "showPTN", false);
  await loadPTN(page, GAME);
});

test.afterEach(async ({ page }) => {
  await resetView3D(page);
});

// Once the view is drawn where it is going, and nothing moves: the scene's
// camera where the view puts it, in 3D; the container's transform as the
// view has it, and no transition on it, in 2.5D
const atRest = (page) =>
  expect
    .poll(
      () =>
        page.evaluate(async () => {
          const { Board, BoardScene } = window.__vm;
          if (Board.rotating || Board.pinching) return false;
          const container = document.querySelector(".board-container");
          if (!Board.sceneShowing) {
            const probe = document.createElement("div");
            probe.style.transform = Board.CSS3DTransform;
            return (
              container.style.transform === probe.style.transform &&
              container.getAnimations().length === 0
            );
          }
          const { camera } = await window.app.$scene3d();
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
            !BoardScene.isTurning()
          );
        }),
      { timeout: 30000 }
    )
    .toBe(true);

// Into `view` (VIEWS), at the default tilt and turntable, at rest
const enter = async (page, view) => {
  await setUI(page, "board3DRotation", view === "turntable" ? view : "tilt");
  await choose(page, view === "2.5d" ? "2.5d" : "3d");
  await expect(showing(page)).toHaveCount(view === "2.5d" ? 0 : 1, {
    timeout: 30000,
  });
  await expect(page.locator(".board-space.board-3D")).toHaveCount(1);
  await find(page, "Board");
  if (view !== "2.5d") {
    await find(page, "BoardScene");
  }
  // The loading overlay, as it fades out, takes the pointer's events
  await expect(page.locator(".q-loading")).toHaveCount(0, { timeout: 30000 });
  await home(page);
};

// Back to the default tilt and turntable, at rest
const home = async (page) => {
  await page.evaluate(async () => {
    const { Board } = window.__vm;
    Board.boardRotation = [0, 0.65];
    Board.turntable = [0, 19.5];
    const { dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", ["boardRotation", [0, 0.65]]);
    await dispatch("ui/SET_UI", ["board3DTurntable", [0, 19.5]]);
  });
  await atRest(page);
};

// The view, shown and stored, and the game
const state = (page) =>
  page.evaluate(() => {
    const { Board } = window.__vm;
    const { game, ui } = window.app.$store.state;
    return {
      rotation: [...Board.boardRotation],
      turntable: [...Board.turntable],
      stored: [...ui.boardRotation],
      storedTurntable: [...ui.board3DTurntable],
      rotating: Board.rotating,
      pinching: Board.pinching,
      tps: game.position.tps,
      selected: game.selected.pieces.length,
    };
  });

// The view's two numbers a drag changes, for `view`: [sideways, up]
const turnOf = (view, s) => (view === "turntable" ? s.turntable : s.rotation);

// The client point at the centre of the square `coord`, as drawn
const squareAt = (page, coord) =>
  page.evaluate(async (coord) => {
    const { Board, BoardScene } = window.__vm;
    if (!Board.sceneShowing) {
      const r = document
        .querySelector(`.square[data-coord="${coord}"]`)
        .getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    const { camera } = await window.app.$scene3d();
    const { x, z } = BoardScene.scene
      .snapshot()
      .squares.find((s) => s.coord === coord);
    const rect = BoardScene.$el.getBoundingClientRect();
    const [px, py] = camera.project(BoardScene.camera, [x, 0, z]);
    return { x: rect.left + px, y: rect.top + py };
  }, coord);

// A client point on something of `kind` (square, piece: a reserve's, panel:
// what holds the reserve, space: the space around it all), well inside it,
// on the near side (below the turn's axis, where a drag turns the board
// as the near edge follows it): what is picked there in 3D, what is under
// the pointer in 2.5D, and the same 12 px either side of it
const pointOn = async (page, kind) => {
  const find = () =>
    page.evaluate((kind) => {
      const { Board } = window.__vm;
      const space = document.querySelector(".board-space");
      const s = space.getBoundingClientRect();
      const kindAt = (x, y) => {
        const el = document.elementFromPoint(x, y);
        if (!el || !space.contains(el)) return "other";
        if (Board.sceneShowing) {
          const hit = Board.scenePick(x, y);
          if (!hit) return el === space ? "space" : "other";
          if (hit.square) return "square";
          if (hit.piece) return "piece";
          return hit.panel ? "panel" : "other";
        }
        if (el === space) return "space";
        if (el.closest(".square")) return "square";
        if (el.classList.contains("unplayed")) return "piece";
        return el.classList.contains("unplayed-bg") ? "panel" : "other";
      };
      const axis = Board.turnAxis();
      // (from a whole px, as before the axis bounded it: a fractional one
      // turns the board by a hundred thousandth of a px more or less)
      const top = Math.ceil(Math.max(s.top + s.height * 0.3, axis.y + 13));
      for (let y = top; y < s.bottom - 20; y += 7) {
        for (let x = s.left + 20; x < s.right - 20; x += 7) {
          if (
            kindAt(x, y) === kind &&
            kindAt(x - 12, y) === kind &&
            kindAt(x + 12, y) === kind &&
            kindAt(x, y - 12) === kind &&
            kindAt(x, y + 12) === kind
          ) {
            return { x, y };
          }
        }
      }
      return null;
    }, kind);
  await expect.poll(find, { timeout: 30000, message: kind }).not.toBeNull();
  return find();
};

// A mouse press at `from`, moved by each [dx, dy] in turn, and let go
const mouseDrag = async (page, from, moves) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (const [dx, dy] of moves) {
    await page.mouse.move(from.x + dx, from.y + dy);
  }
  await page.mouse.up();
};

// A drag `dy` px up past the point where it turns (2 × the slop and a
// little), in steps of 10 px
const upMoves = (dy, slop = SLOP.mouse) => {
  const lead = 2 * slop + 2;
  const moves = [[0, -lead]];
  for (let d = 10; d <= dy; d += 10) moves.push([0, -lead - d]);
  return moves;
};

// What a drag of `offset` px, past where it turns, makes of the view `from`,
// by the board's own rules for a drag on the near side
const dragged = (page, view, from, offset) =>
  page.evaluate(
    ([view, from, offset]) => {
      const { Board } = window.__vm;
      return view === "turntable"
        ? Board.turntableFrom(from, offset)
        : Board.tiltFrom(from, offset, false);
    },
    [view, from, offset]
  );

// How far the view turned sideways from `a` to `b`: the turntable's azimuth
// the shorter way round, as it is kept within one turn once at rest
const sidewaysBy = (view, a, b) =>
  view === "turntable" ? ((((b - a) % 360) + 540) % 360) - 180 : b - a;

// Equal to within what a pointer's fractional client px (a hundred
// thousandth of one) makes of the view
const near = (a, b, label) =>
  a.forEach((v, i) => expect(v, label).toBeCloseTo(b[i], 6));

test("a press that drifts within the slop is a tap, and turns nothing", async ({
  page,
}) => {
  const squares = { tilt: "c3", turntable: "d3", "2.5d": "c4" };
  for (const view of VIEWS) {
    await enter(page, view);
    // On a square: the square is chosen (a flat is placed there)
    let before = await state(page);
    const at = await squareAt(page, squares[view]);
    await mouseDrag(page, at, [
      [1, 0],
      [3, 0],
    ]);
    await expect
      .poll(async () => (await state(page)).tps, { message: view })
      .not.toBe(before.tps);
    await atRest(page);
    let after = await state(page);
    expect(after.rotation, view).toEqual(before.rotation);
    expect(after.turntable, view).toEqual(before.turntable);

    // On the space around the board: nothing at all
    before = after;
    const space = await pointOn(page, "space");
    await mouseDrag(page, space, [
      [0, -1],
      [0, -3],
      [2, -3],
    ]);
    await atRest(page);
    after = await state(page);
    expect(after.rotation, view).toEqual(before.rotation);
    expect(after.turntable, view).toEqual(before.turntable);
    expect(after.stored, view).toEqual(before.stored);
    expect(after.storedTurntable, view).toEqual(before.storedTurntable);
    expect(after.tps, view).toBe(before.tps);
  }
});

test("a press that moves past the slop turns the board, from there, and chooses nothing", async ({
  page,
}) => {
  // On the near side (below the turn's axis), where a drag up tips the
  // board back
  const squares = { tilt: "c3", turntable: "d3", "2.5d": "c2" };
  for (const view of VIEWS) {
    await enter(page, view);
    const before = await state(page);
    const from = turnOf(view, before);
    const at = await squareAt(page, squares[view]);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    // Past twice the slop it turns, from where it is: by nothing yet
    await page.mouse.move(at.x, at.y - 12);
    let during = await state(page);
    expect(during.rotating, view).toBe(true);
    expect(turnOf(view, during), view).toEqual(from);
    // 20 px on, it has turned by 20 px
    await page.mouse.move(at.x, at.y - 32);
    during = await state(page);
    near(
      turnOf(view, during),
      await dragged(page, view, from, { x: 0, y: -20 }),
      view
    );
    await page.mouse.move(at.x, at.y - 52);
    await page.mouse.up();
    await atRest(page);
    const after = await state(page);
    expect(turnOf(view, after)[1], view).toBeGreaterThan(from[1]);
    expect(after.tps, view).toBe(before.tps);
    expect(after.selected, view).toBe(0);
    await home(page);
  }
});

test("a quick flick within twice the slop is a tap; held past it, nothing", async ({
  page,
}) => {
  // The press timed by the events' own time stamps (the browser takes them
  // from the protocol), however long the page takes over each
  const cdp = await page.context().newCDPSession(page);
  const flick = async (at, ms) => {
    const t = Date.now() / 1000;
    const send = (type, x, s, extra) =>
      cdp.send("Input.dispatchMouseEvent", {
        type,
        x,
        y: at.y,
        button: "left",
        clickCount: 1,
        timestamp: t + s,
        ...extra,
      });
    await send("mouseMoved", at.x, 0, { button: "none" });
    await send("mousePressed", at.x, 0.01, { buttons: 1 });
    await send("mouseMoved", at.x + 4, 0.02, { buttons: 1 });
    await send("mouseMoved", at.x + 8, 0.03, { buttons: 1 });
    await send("mouseReleased", at.x + 8, 0.01 + ms / 1000, { buttons: 0 });
  };
  for (const view of ["tilt", "2.5d"]) {
    await enter(page, view);
    // 8 px, let go well within the flick's time
    let before = await state(page);
    let at = await squareAt(page, "d4");
    await flick(at, FLICK_MS / 2);
    await expect
      .poll(async () => (await state(page)).tps, { message: view })
      .not.toBe(before.tps);
    await atRest(page);
    let after = await state(page);
    expect(after.rotation, view).toEqual(before.rotation);

    // 8 px, held past the flick's time, then let go: neither a tap nor a
    // turn
    before = after;
    at = await squareAt(page, "e4");
    await flick(at, FLICK_MS * 2);
    await atRest(page);
    after = await state(page);
    expect(after.tps, view).toBe(before.tps);
    expect(after.rotation, view).toEqual(before.rotation);
  }
});

test("a drag on a square, a piece, the panel or the space turns alike", async ({
  page,
}) => {
  for (const view of VIEWS) {
    await enter(page, view);
    const turned = {};
    for (const kind of ["square", "piece", "panel", "space"]) {
      await home(page);
      const before = await state(page);
      const at = await pointOn(page, kind);
      await mouseDrag(page, at, upMoves(40));
      await atRest(page);
      const after = await state(page);
      turned[kind] = turnOf(view, after)[1] - turnOf(view, before)[1];
      expect(after.tps, `${view} ${kind}`).toBe(before.tps);
      expect(after.selected, `${view} ${kind}`).toBe(0);
    }
    expect(turned.square, view).toBeGreaterThan(0);
    for (const kind of ["piece", "panel", "space"]) {
      expect(turned[kind], `${view} ${kind}`).toBeCloseTo(turned.square, 9);
    }
    await home(page);
  }
});

test("a drag that leaves the board keeps turning, and the window losing focus ends it", async ({
  page,
}) => {
  for (const view of ["tilt", "2.5d"]) {
    await enter(page, view);
    const at = await squareAt(page, "c3");
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x, at.y - 12);
    await page.mouse.move(at.x, at.y - 40);
    const inside = await state(page);
    // Off the space altogether, near the page's corner
    await page.mouse.move(4, 4);
    const outside = await state(page);
    expect(outside.rotating, view).toBe(true);
    expect(outside.rotation[1], view).toBeGreaterThan(inside.rotation[1]);
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    const ended = await state(page);
    expect(ended.rotating, view).toBe(false);
    // Saved as a release saves it
    await expect
      .poll(async () => (await state(page)).stored, { message: view })
      .toEqual(ended.rotation);
    // Moves from here on turn nothing
    await page.mouse.move(at.x + 30, at.y + 30);
    expect((await state(page)).rotation, view).toEqual(ended.rotation);
    await page.mouse.up();
    await atRest(page);
    await home(page);
  }
});

test("a drag on the far side turns the board the other way, and never reverses mid-drag", async ({
  page,
}) => {
  for (const view of VIEWS) {
    await enter(page, view);
    const width = await page.evaluate(() => window.__vm.Board.size.width);
    // The most a sideways px turns the view: the turntable's azimuth, in
    // degrees, or the tilt's x
    const most = view === "turntable" ? 180 / width : 3 / width;
    const sideways = async (coord) => {
      await home(page);
      const before = turnOf(view, await state(page));
      const at = await squareAt(page, coord);
      await mouseDrag(page, at, [
        [12, 0],
        [42, 0],
      ]);
      await atRest(page);
      return sidewaysBy(view, before[0], turnOf(view, await state(page))[0]);
    };
    // The near row and the far one
    const nearTurn = await sideways("c2");
    const farTurn = await sideways("d5");
    expect(Math.abs(nearTurn), view).toBeGreaterThan(0);
    expect(Math.sign(farTurn), view).toBe(-Math.sign(nearTurn));
    expect(Math.abs(farTurn), view).toBeCloseTo(Math.abs(nearTurn), 9);

    // From the near row up across the middle to the far one, and right: it
    // keeps turning the way it began, never faster than a sideways drag
    await home(page);
    const from = await squareAt(page, "c2");
    const to = await squareAt(page, "c5");
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 12, from.y);
    const seen = [turnOf(view, await state(page))[0]];
    for (let i = 1; i <= 10; i++) {
      await page.mouse.move(
        from.x + 12 + 8 * i,
        from.y + ((to.y - from.y) * i) / 10
      );
      seen.push(turnOf(view, await state(page))[0]);
    }
    await page.mouse.up();
    const steps = seen.slice(1).map((v, i) => sidewaysBy(view, seen[i], v));
    steps.forEach((step, i) => {
      expect(Math.sign(step), `${view} step ${i}`).toBe(Math.sign(nearTurn));
      expect(Math.abs(step), `${view} step ${i}`).toBeLessThanOrEqual(
        8 * most + 1e-9
      );
    });
    await atRest(page);
    await home(page);
  }
});

test("with Grab Far Side off, a drag on the far side turns the board as one on the near side does", async ({
  page,
}) => {
  await setUI(page, "board3DGrabFarSide", false);
  for (const view of VIEWS) {
    await enter(page, view);
    const sideways = async (coord) => {
      await home(page);
      const before = turnOf(view, await state(page));
      const at = await squareAt(page, coord);
      await mouseDrag(page, at, [
        [12, 0],
        [42, 0],
      ]);
      await atRest(page);
      return sidewaysBy(view, before[0], turnOf(view, await state(page))[0]);
    };
    const nearTurn = await sideways("c2");
    const farTurn = await sideways("d5");
    expect(Math.abs(nearTurn), view).toBeGreaterThan(0);
    expect(farTurn, view).toBeCloseTo(nearTurn, 9);
    await home(page);
  }
});

test("low over the table, a small drag on the far side turns the board no faster than anywhere", async ({
  page,
}) => {
  await enter(page, "turntable");
  await page.evaluate(async () => {
    window.__vm.Board.turntable = [30, 75];
    await window.app.$store.dispatch("ui/SET_UI", [
      "board3DTurntable",
      [30, 75],
    ]);
  });
  await atRest(page);
  const width = await page.evaluate(() => window.__vm.Board.size.width);
  const before = (await state(page)).turntable;
  // The far row, near the horizon
  const at = await squareAt(page, "c6");
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 12, at.y);
  await page.mouse.move(at.x + 32, at.y);
  const turned = sidewaysBy(
    "turntable",
    before[0],
    (await state(page)).turntable[0]
  );
  await page.mouse.up();
  expect(Math.abs(turned)).toBeGreaterThan(0);
  expect(Math.abs(turned)).toBeLessThanOrEqual((20 * 180) / width + 1e-9);
  await atRest(page);
});

test("by touch: a drifting tap taps, a drag turns, a second finger takes over, a cancel ends it, and two fingers turn by side", async ({
  browser,
  baseURL,
}) => {
  // A touchscreen from the start, in a page of its own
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
    await loadPTN(page, GAME);
    const touch = (type, points) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: points.map(([x, y], id) => ({ x, y, id })),
      });
    const lead = 2 * SLOP.touch + 5;

    // In 2D the page's own touch gestures are left alone
    expect(
      await page
        .locator(".board-space")
        .evaluate((el) => getComputedStyle(el).touchAction)
    ).toBe("auto");

    const squares = {
      // All on the near side, where a drag up tips the board back
      tilt: ["c3", "d3", "e3", "b3"],
      "2.5d": ["c2", "d2", "e2", "b2"],
    };
    for (const view of ["tilt", "2.5d"]) {
      await enter(page, view);
      const [tapAt, dragAt, handAt, cancelAt] = squares[view];
      // Nor scrolling nor the browser's zoom over the tilted board
      expect(
        await page
          .locator(".board-space")
          .evaluate((el) => getComputedStyle(el).touchAction),
        view
      ).toBe("none");

      // A tap drifting 3 px: the square chosen, the board unturned
      let before = await state(page);
      let at = await squareAt(page, tapAt);
      await touch("touchStart", [[at.x, at.y]]);
      await touch("touchMove", [[at.x + 1, at.y + 2]]);
      await touch("touchMove", [[at.x + 3, at.y]]);
      await touch("touchEnd", []);
      await expect
        .poll(async () => (await state(page)).tps, { message: view })
        .not.toBe(before.tps);
      await atRest(page);
      let after = await state(page);
      expect(after.rotation, view).toEqual(before.rotation);

      // A drag: turned from where it passed twice the slop, nothing chosen
      before = after;
      at = await squareAt(page, dragAt);
      await touch("touchStart", [[at.x, at.y]]);
      await touch("touchMove", [[at.x, at.y - lead]]);
      expect((await state(page)).rotation, view).toEqual(before.rotation);
      await touch("touchMove", [[at.x, at.y - lead - 40]]);
      near(
        (await state(page)).rotation,
        await dragged(page, view, before.rotation, { x: 0, y: -40 }),
        view
      );
      await touch("touchEnd", []);
      await atRest(page);
      after = await state(page);
      expect(after.tps, view).toBe(before.tps);
      expect(after.selected, view).toBe(0);
      await home(page);

      // A second finger: the turn carries on from where it is, by two
      // fingers in 3D; in 2.5D, which has no two-finger turn, it ends there
      at = await squareAt(page, handAt);
      await touch("touchStart", [[at.x, at.y]]);
      await touch("touchMove", [[at.x, at.y - lead]]);
      await touch("touchMove", [[at.x, at.y - lead - 40]]);
      const handed = await state(page);
      expect(handed.rotation[1], view).toBeGreaterThan(0.65);
      const second = [at.x + 120, at.y - lead - 40];
      await touch("touchStart", [[at.x, at.y - lead - 40], second]);
      expect((await state(page)).rotation, view).toEqual(handed.rotation);
      for (let i = 1; i <= 4; i++) {
        await touch("touchMove", [
          [at.x, at.y - lead - 40 - 10 * i],
          [second[0], second[1] - 10 * i],
        ]);
      }
      const moved = await state(page);
      if (view === "2.5d") {
        expect(moved.rotation, view).toEqual(handed.rotation);
      } else {
        expect(moved.rotation[1], view).toBeGreaterThan(handed.rotation[1]);
      }
      await touch("touchEnd", []);
      await atRest(page);
      after = await state(page);
      expect(after.rotating, view).toBe(false);
      expect(after.stored, view).toEqual(after.rotation);
      expect(after.tps, view).toBe(before.tps);
      await home(page);

      // A cancel ends the turn where it is, saved
      at = await squareAt(page, cancelAt);
      await touch("touchStart", [[at.x, at.y]]);
      await touch("touchMove", [[at.x, at.y - lead]]);
      await touch("touchMove", [[at.x, at.y - lead - 40]]);
      const cancelled = await state(page);
      expect(cancelled.rotation[1], view).toBeGreaterThan(0.65);
      await touch("touchCancel", []);
      await atRest(page);
      after = await state(page);
      expect(after.rotating, view).toBe(false);
      expect(after.stored, view).toEqual(after.rotation);
      expect(after.tps, view).toBe(before.tps);
      await home(page);
    }

    // In 3D, two fingers moved sideways across the far side turn the board
    // the other way from the same move across the near side
    for (const view of ["tilt", "turntable"]) {
      await enter(page, view);
      const twoFingers = async (coord) => {
        await home(page);
        const before = turnOf(view, await state(page));
        const at = await squareAt(page, coord);
        const from = [
          [at.x - 60, at.y],
          [at.x + 60, at.y],
        ];
        await touch("touchStart", from);
        for (let i = 1; i <= 4; i++) {
          await touch(
            "touchMove",
            from.map(([x, y]) => [x + 10 * i, y])
          );
        }
        await touch("touchEnd", []);
        await atRest(page);
        return sidewaysBy(view, before[0], turnOf(view, await state(page))[0]);
      };
      const nearTurn = await twoFingers("c2");
      const farTurn = await twoFingers("c5");
      expect(Math.abs(nearTurn), view).toBeGreaterThan(0);
      expect(Math.sign(farTurn), view).toBe(-Math.sign(nearTurn));
      await home(page);
    }
  } finally {
    await context.close();
  }
});

// Mouse events sent straight to the browser, timed by `timestamp` (s from
// the last `restart`, which each press's events begin with, so that time
// never runs back): a press's buttons as given, so that a release can go
// unseen
const cdpMouse = async (page) => {
  const cdp = await page.context().newCDPSession(page);
  let t;
  const send = (type, { x, y }, s, extra = {}) =>
    cdp.send("Input.dispatchMouseEvent", {
      type,
      x,
      y,
      button: "left",
      clickCount: 1,
      timestamp: t + s,
      ...extra,
    });
  send.restart = () => (t = Date.now() / 1000);
  send.restart();
  return send;
};

test("a press whose release goes unseen, or that a context menu ends, turns nothing, and the next tap chooses its square", async ({
  page,
}) => {
  const send = await cdpMouse(page);
  for (const view of ["tilt", "2.5d"]) {
    await enter(page, view);
    for (const menu of [true, false]) {
      const label = `${view}${menu ? ", context menu" : ""}`;
      const before = await state(page);
      const at = await pointOn(page, "space");
      send.restart();
      await send("mouseMoved", at, 0, { button: "none", buttons: 0 });
      await send("mousePressed", at, 0.01, { buttons: 1 });
      if (menu) {
        // As the native menu opens (on Linux, a right press while the left
        // one is held), or longPress.js's
        await page.evaluate(({ x, y }) => {
          document.elementFromPoint(x, y).dispatchEvent(
            new MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
              clientX: x,
              clientY: y,
              button: 2,
            })
          );
        }, at);
      }
      // The left button's release went to the menu, or nowhere: moves with
      // no button down
      for (let i = 1; i <= 5; i++) {
        await send("mouseMoved", { x: at.x, y: at.y - 10 * i }, 0.5 + i / 100, {
          button: "none",
          buttons: 0,
        });
      }
      let after = await state(page);
      expect(after.rotating, label).toBe(false);
      expect(turnOf(view, after), label).toEqual(turnOf(view, before));
      // Put the browser's own button state back
      await send("mouseReleased", { x: at.x, y: at.y - 50 }, 0.6, {
        buttons: 0,
      });
      await atRest(page);
      after = await state(page);
      expect(turnOf(view, after), label).toEqual(turnOf(view, before));

      // The next tap is a tap
      const square = await squareAt(page, menu ? "c2" : "d2");
      await page.mouse.click(square.x, square.y);
      await expect
        .poll(async () => (await state(page)).tps, { message: label })
        .not.toBe(before.tps);
      await atRest(page);
      await loadPTN(page, GAME);
      await enter(page, view);
    }
  }
});

test("only the turn's own click is swallowed, and it starts no double-click", async ({
  page,
}) => {
  // 3D: turn, let go, and tap the space again at once, which the browser
  // counts as the second click of two: the zoom stays as it is
  await enter(page, "tilt");
  await page.evaluate(() => window.__vm.Board.setZoom(1.5, true));
  await atRest(page);
  const send = await cdpMouse(page);
  const space = await pointOn(page, "space");
  await mouseDrag(page, space, upMoves(30));
  await atRest(page);
  const turned = await state(page);
  expect(turned.rotation[1]).not.toBe(0.65);
  send.restart();
  await send("mouseMoved", space, 0, { button: "none", buttons: 0 });
  await send("mousePressed", space, 0.01, { buttons: 1, clickCount: 2 });
  await send("mouseReleased", space, 0.02, { buttons: 0, clickCount: 2 });
  await atRest(page);
  expect(
    await page.evaluate(() => window.app.$store.state.ui.board3DZoom)
  ).toBe(1.5);
  // ... and a quick tap on a square after a turn chooses it
  await home(page);
  let before = await state(page);
  let at = await squareAt(page, "c2");
  await mouseDrag(page, at, upMoves(30));
  await atRest(page);
  at = await squareAt(page, "c2");
  send.restart();
  await send("mouseMoved", at, 0, { button: "none", buttons: 0 });
  await send("mousePressed", at, 0.01, { buttons: 1, clickCount: 2 });
  await send("mouseReleased", at, 0.02, { buttons: 0, clickCount: 2 });
  await expect.poll(async () => (await state(page)).tps).not.toBe(before.tps);
  await atRest(page);
  expect(
    await page.evaluate(() => window.app.$store.state.ui.board3DZoom)
  ).toBe(1.5);

  // 2.5D: a turn the window's blur ends brings no click; a click a script
  // or a key makes just after it is no turn's
  await loadPTN(page, GAME);
  await enter(page, "2.5d");
  before = await state(page);
  at = await squareAt(page, "c2");
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x, at.y - 30);
  expect((await state(page)).rotating).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.evaluate(() =>
    document.querySelector('.square[data-coord="d2"]').click()
  );
  await expect.poll(async () => (await state(page)).tps).not.toBe(before.tps);
  await page.mouse.up();
  await atRest(page);
});

test("past the slop after the flick's time, a press turns from there, without a jump", async ({
  page,
}) => {
  const send = await cdpMouse(page);
  for (const view of VIEWS) {
    await enter(page, view);
    const before = await state(page);
    const from = turnOf(view, before);
    const at = await squareAt(page, view === "turntable" ? "d2" : "c2");
    send.restart();
    await send("mouseMoved", at, 0, { button: "none", buttons: 0 });
    await send("mousePressed", at, 0.01, { buttons: 1 });
    // 7 px: past the slop, within twice it, and after the flick's time
    await send("mouseMoved", { x: at.x, y: at.y - 7 }, 0.01 + FLICK_MS / 500, {
      buttons: 1,
    });
    let during = await state(page);
    expect(during.rotating, view).toBe(true);
    expect(turnOf(view, during), view).toEqual(from);
    await send("mouseMoved", { x: at.x, y: at.y - 27 }, 0.5, { buttons: 1 });
    during = await state(page);
    near(
      turnOf(view, during),
      await dragged(page, view, from, { x: 0, y: -20 }),
      view
    );
    await send("mouseReleased", { x: at.x, y: at.y - 27 }, 0.6, {
      buttons: 0,
    });
    await atRest(page);
    expect((await state(page)).tps, view).toBe(before.tps);
    await home(page);
  }
});

test("no text selection starts while a press is within its slop", async ({
  page,
}) => {
  // Nothing in the tilted board's space can be selected (the layout is
  // non-selectable, in the app and embedded), so a press there starts no
  // selection, within its slop or past it
  for (const view of ["tilt", "2.5d"]) {
    await enter(page, view);
    const at = await pointOn(page, "space");
    const selectable = await page.evaluate(({ x, y }) => {
      const space = document.querySelector(".board-space");
      return [
        ...space.querySelectorAll("*"),
        space,
        document.elementFromPoint(x, y),
      ]
        .filter((el) => getComputedStyle(el).userSelect !== "none")
        .map((el) => el.className);
    }, at);
    expect(selectable, view).toEqual([]);
  }
});

test("a drag begun above the middle turns the turntable the other way up and down too", async ({
  page,
}) => {
  await enter(page, "turntable");
  const down = async (coord) => {
    await home(page);
    const before = (await state(page)).turntable;
    const at = await squareAt(page, coord);
    await mouseDrag(page, at, [
      [0, 12],
      [0, 32],
    ]);
    await atRest(page);
    const after = (await state(page)).turntable;
    return { before, after, by: after[1] - before[1] };
  };
  // Below the middle: as before, the board tips toward the eye
  const below = await down("c2");
  near(
    below.after,
    await dragged(page, "turntable", below.before, { x: 0, y: 20 })
  );
  expect(below.by).toBeLessThan(0);
  // Above it: the same drag tips it away, by the same amount
  const above = await down("d5");
  expect(above.by).toBeCloseTo(-below.by, 9);
  expect(above.after[0]).toBe(above.before[0]);
  await home(page);
});

// A touchscreen from the start, in a page of its own, the game loaded:
// `touch` sends touches, timed by `timestamp` (s from the last `restart`,
// which each press's touches begin with) or now
const touchScreen = async (browser, baseURL) => {
  const context = await browser.newContext({
    ...devices["Desktop Chrome"],
    hasTouch: true,
    baseURL,
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await openApp(page, { timeout: 120000 });
  await page.evaluate((options) => (window.__sceneTest = options), CHEAP_SCENE);
  await setUI(page, "showPTN", false);
  await loadPTN(page, GAME);
  let t = Date.now() / 1000;
  const restart = () => (t = Date.now() / 1000);
  const touch = (type, points, s) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map(([x, y], id) => ({ x, y, id })),
      ...(s === undefined ? {} : { timestamp: t + s }),
    });
  return { context, page, touch, restart };
};

test("by touch: a flick taps within 1.5 times the slop and turns past it, and a script's click after a turn is no turn's", async ({
  browser,
  baseURL,
}) => {
  const { context, page, touch, restart } = await touchScreen(browser, baseURL);
  try {
    for (const view of ["tilt", "2.5d"]) {
      await enter(page, view);
      // 12 px and let go at once: a tap, as the browser's own click is
      let before = await state(page);
      let at = await squareAt(page, "c2");
      restart();
      await touch("touchStart", [[at.x, at.y]], 0);
      await touch("touchMove", [[at.x, at.y - 12]], 0.02);
      await touch("touchEnd", [], 0.04);
      await expect
        .poll(async () => (await state(page)).tps, { message: view })
        .not.toBe(before.tps);
      await atRest(page);
      let after = await state(page);
      expect(after.rotation, view).toEqual(before.rotation);

      // 18 px at once, past 1.5 times the slop, where the browser makes no
      // click: a turn from there, however quick
      before = after;
      at = await squareAt(page, "d2");
      restart();
      await touch("touchStart", [[at.x, at.y]], 0);
      await touch("touchMove", [[at.x, at.y - 18]], 0.02);
      expect((await state(page)).rotating, view).toBe(true);
      await touch("touchMove", [[at.x, at.y - 58]], 0.04);
      near(
        (await state(page)).rotation,
        await dragged(page, view, before.rotation, { x: 0, y: -40 }),
        view
      );
      await touch("touchEnd", [], 0.06);
      // A click a script makes at once after a touch's turn is let go
      // (which brings no click of its own) is no turn's: 2.5D's squares
      // take a script's click, and this one chooses its square
      if (view === "2.5d") {
        await page.evaluate(() =>
          document.querySelector('.square[data-coord="e2"]').click()
        );
        await expect
          .poll(async () => (await state(page)).tps, { message: view })
          .not.toBe(before.tps);
      }
      await atRest(page);
      if (view !== "2.5d") {
        expect((await state(page)).tps, view).toBe(before.tps);
      }
      await home(page);
      await loadPTN(page, GAME);
    }
  } finally {
    await context.close();
  }
});

test("by touch: a long press, then a drag, turns nothing", async ({
  browser,
  baseURL,
}) => {
  const { context, page, touch } = await touchScreen(browser, baseURL);
  try {
    const lead = 2 * SLOP.touch + 5;
    for (const view of ["tilt", "2.5d"]) {
      await enter(page, view);
      // A long press, whose context menu opens, then a drag: no turn
      const before = await state(page);
      const space = await pointOn(page, "space");
      await touch("touchStart", [[space.x, space.y]]);
      await page.evaluate(({ x, y }) => {
        // As longPress.js sends it
        document.elementFromPoint(x, y).dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            clientX: x,
            clientY: y,
          })
        );
      }, space);
      await touch("touchMove", [[space.x, space.y - lead]]);
      await touch("touchMove", [[space.x, space.y - lead - 40]]);
      const after = await state(page);
      expect(after.rotating, view).toBe(false);
      expect(after.rotation, view).toEqual(before.rotation);
      await touch("touchEnd", []);
      await atRest(page);
      expect((await state(page)).rotation, view).toEqual(before.rotation);
    }
  } finally {
    await context.close();
  }
});

test("by touch: a second finger goes on turning the way the first one did", async ({
  browser,
  baseURL,
}) => {
  const { context, page, touch } = await touchScreen(browser, baseURL);
  try {
    const lead = 2 * SLOP.touch + 5;
    // In 3D, a second finger whose middle with the first is on the far side
    // goes on turning the way the first finger did
    await enter(page, "tilt");
    const at = await squareAt(page, "c2");
    const axis = await page.evaluate(() => window.__vm.Board.turnAxis());
    await touch("touchStart", [[at.x, at.y]]);
    await touch("touchMove", [[at.x + lead, at.y]]);
    const begun = (await state(page)).rotation[0];
    await touch("touchMove", [[at.x + lead + 40, at.y]]);
    const one = (await state(page)).rotation[0] - begun;
    expect(Math.abs(one)).toBeGreaterThan(0);
    const first = [at.x + lead + 40, at.y];
    const second = [at.x + lead + 40, 2 * axis.y - at.y - 40];
    expect(second[1]).toBeGreaterThan(0);
    await touch("touchStart", [first, second]);
    const handed = (await state(page)).rotation[0];
    for (let i = 1; i <= 4; i++) {
      await touch("touchMove", [
        [first[0] + 10 * i, first[1]],
        [second[0] + 10 * i, second[1]],
      ]);
    }
    const two = (await state(page)).rotation[0] - handed;
    expect(Math.sign(two)).toBe(Math.sign(one));
    await touch("touchEnd", []);
    await atRest(page);
  } finally {
    await context.close();
  }
});
