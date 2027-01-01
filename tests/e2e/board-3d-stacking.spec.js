// @ts-check
// Stacking (ui.board3DStacking, scene3d/stacking.js): the 3D board's played
// pieces sit a little askew on their stacks, as if set down by hand. The
// stack contact and the last move's outline follow each piece where it
// sits, and it costs nothing to draw.
const { test, expect, loadPTN } = require("./helpers");
const {
  setUI,
  sceneQuality,
  resetView3D,
  useWebGLArgs,
  hasWebGL,
  sceneAtRest,
  shadeFrames,
  topView,
} = require("./scene-helpers");

useWebGLArgs(test);

// Software rendering can take seconds to draw a frame
test.describe.configure({ timeout: 180000 });

let viewport = null;
test.beforeEach(async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await sceneQuality(page);
  await resetView3D(page);
  viewport = page.viewportSize();
  await page.setViewportSize({ width: 1600, height: 1200 });
});

test.afterEach(async ({ page }) => {
  await page.evaluate(() => {
    if (window.__stackScene) {
      window.__stackScene.scene.dispose();
      window.__stackScene.canvas.remove();
      window.__stackScene = null;
    }
  });
  await setUI(page, "board3DStacking", 0);
  await setUI(page, "highlightPieces", false);
  await page.evaluate(async () => {
    const { state, dispatch } = window.app.$store;
    await dispatch("game/CANCEL_MOVE");
    await dispatch("ui/SET_UI", ["perspective", state.ui.defaults.perspective]);
  });
  await setUI(page, "board3D", false);
  await setUI(page, "board25D", false);
  if (viewport) {
    await page.setViewportSize(viewport);
  }
});

const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

test("the stack contact follows a piece set off its stack", async ({
  page,
}) => {
  // A scene of its own, as the app draws it (full quality): white's flat on
  // c3 at the square's middle, black's on it 0.03 to the right. From
  // straight above, orthographic, 600 px a square: the lower flat's top in
  // the strip the upper leaves bare at its left, 0.005 and 0.025 from the
  // upper's edge, darkened by the stack contact (measured against the same
  // pixels with it off)
  await loadPTN(page, '[Size "6"]');
  const read = (strength) =>
    page.evaluate(async (strength) => {
      const s = await window.app.$scene3d();
      if (!window.__stackScene) {
        const { getters } = window.app.$store;
        const canvas = document.createElement("canvas");
        canvas.style.cssText =
          "position:fixed;left:0;top:0;width:800px;height:500px;z-index:9999";
        document.body.appendChild(canvas);
        const scene = s.createScene(canvas, { pixelRatio: 1 });
        window.__stackScene = { scene, canvas };
        const metrics = {
          space: { width: 800, height: 500 },
          origin: { x: 400, y: 250 },
          width: 465,
          height: 395.2,
          cols: [0, 360, 105],
          rows: [0, 35.2, 360, 0, 0],
          em: 15.75,
        };
        const layout = s.layout.boardLayout(metrics, { size: 6 });
        scene.setSize(800, 500);
        scene.setLayout(layout);
        scene.setTheme(s.theme.sceneTheme(getters["ui/theme"]("classic")));
        scene.setSquares(s.layout.squares({ size: 6, transform: [0, 0] }));
        const c3 = s.layout
          .squares({ size: 6, transform: [0, 0] })
          .find((q) => q.coord === "c3");
        const flat = (id, color, dx, y) => ({
          id,
          color,
          kind: "flat",
          square: "c3",
          x: c3.x + dx,
          y,
          z: c3.z,
          yaw: 0,
        });
        scene.setPieces(
          [
            flat("1f1", 1, 0, 0),
            flat("2f1", 2, 0.03, s.dimensions.FLAT_THICKNESS),
          ],
          { 1: { flat: 30, cap: 1 }, 2: { flat: 30, cap: 1 } }
        );
        const make = (x, y) =>
          s.camera.cameraFor({
            matrix: s.camera.cssMatrix({ rotation: [0, 0], scale: 10, x, y }),
            metrics,
            layout,
            perspective: 0,
          });
        const centre = [c3.x, s.dimensions.FLAT_THICKNESS, c3.z];
        const at = s.camera.project(make(0, 0), centre);
        const cam = make(400 - at[0], 250 - at[1]);
        scene.setCamera(cam);
        window.__stackScene.cam = cam;
        window.__stackScene.edge = c3.x + 0.03 - s.dimensions.FLAT_SIZE / 2;
        window.__stackScene.c3 = c3;
      }
      const { scene, cam, edge, c3 } = window.__stackScene;
      scene.setTuning(strength === null ? {} : { stackStrength: strength });
      const pixel = (inset) =>
        scene.readPixel(
          ...s.camera.project(cam, [
            edge - inset,
            s.dimensions.FLAT_THICKNESS,
            c3.z,
          ])
        );
      return {
        near: pixel(0.005),
        far: pixel(0.025),
        contacts: scene.snapshot().stackContacts,
      };
    }, strength);
  const shaded = await read(null);
  const plain = await read(0);
  expect(shaded.contacts).toEqual([{ id: "1f1", upper: "2f1", opacity: 1 }]);
  const darkened = (key) => luminance(plain[key]) - luminance(shaded[key]);
  expect(darkened("near") - darkened("far")).toBeGreaterThanOrEqual(3);
});

// White's four on a1, spread one, two and one to b1, c1 and d1: the last
// move is shown on all four, each its own stack's top but c1's lower one
const SPREAD = '[Size "5"]\n[TPS "x5/x5/x5/x5/2121,x4 1 10"]';
const SPREAD_PLY = "4a1>121";

// Straight above, orthographic, in the app; the scene at rest
// (with the last move shown on its pieces, outlined)
const fromAbove = async (page) => {
  // (topView's straight above is the tilt's: a turntable keeps its own)
  await setUI(page, "board3DRotation", "tilt");
  await setUI(page, "perspective", 0);
  await setUI(page, "highlightPieces", true);
  const { enter3D } = topView(page);
  await enter3D();
};
const snapshot = (page) =>
  page.evaluate(() => window.__vm.BoardScene.scene.snapshot());
const stats = (page) =>
  page.evaluate(() => window.__vm.BoardScene.scene.stats());
// Sets Stacking and waits for every piece to reach its place
const stackingOf = async (page, value) => {
  await setUI(page, "board3DStacking", value);
  await expect
    .poll(async () => (await stats(page)).animating, { timeout: 30000 })
    .toBe(false);
  await sceneAtRest(page);
};

test("the outline hugs every piece of a jittered stack", async ({ page }) => {
  await loadPTN(page, SPREAD);
  await fromAbove(page);
  await page.evaluate(
    (ply) => window.app.$store.dispatch("game/INSERT_PLY", ply),
    SPREAD_PLY
  );
  await sceneAtRest(page);
  const square = (await snapshot(page)).outlined;
  expect(square.length).toBe(4);
  await stackingOf(page, 1);
  const shot = await snapshot(page);
  expect(shot.outlined).toEqual(square);
  // Every piece sits askew: none at its square's middle
  const middle = new Map(shot.squares.map((q) => [q.coord, q]));
  const outlined = shot.pieces.filter((p) => square.includes(p.id));
  outlined.forEach((p) => {
    const at = middle.get(p.square);
    expect(Math.hypot(p.x - at.x, p.z - at.z), p.id).toBeGreaterThan(0);
  });
  // The top of each square's stack: 0.0125 outside the middle of each of
  // its edges, the outline, not the square under it
  const tops = ["b1", "c1", "d1"].map(
    (coord) =>
      outlined.filter((p) => p.square === coord).sort((a, b) => b.y - a.y)[0]
  );
  const result = await page.evaluate(async (tops) => {
    const { camera, dimensions } = await window.app.$scene3d();
    const { scene, camera: cam } = window.__vm.BoardScene;
    const reach = dimensions.FLAT_SIZE / 2 + 0.0125;
    // (as shown: the front canvas, where the pieces and their outlines are
    // drawn, over the scene's)
    const front = window.__vm.BoardScene.front();
    const ratio = front.width / front.getBoundingClientRect().width;
    const read = (p) => {
      const [x, y] = camera.project(cam, p);
      const back = scene.readPixel(x, y);
      const f = front
        .getContext("2d")
        .getImageData(Math.floor(x * ratio), Math.floor(y * ratio), 1, 1).data;
      const a = f[3] / 255;
      return [0, 1, 2].map((c) => Math.round(f[c] * a + back[c] * (1 - a)));
    };
    return tops.map((p) => {
      const top = p.y + dimensions.PIECE_HEIGHT[p.kind];
      const cos = Math.cos(p.yaw);
      const sin = Math.sin(p.yaw);
      // (a turn about the vertical by yaw: three.js's)
      const edge = ([u, v]) => [
        p.x + reach * (u * cos + v * sin),
        top,
        p.z + reach * (-u * sin + v * cos),
      ];
      return {
        id: p.id,
        edges: [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ].map((d) => read(edge(d))),
      };
    });
  }, tops);
  // In the theme's primary colour (a shadow beside the piece also differs
  // from the square's ground)
  const primary = await page.evaluate(() => {
    const hex = window.app.$store.state.ui.theme.colors.primary;
    return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  });
  result.forEach(({ id, edges }) =>
    edges.forEach((pixel, i) =>
      expect(
        Math.max(...[0, 1, 2].map((c) => Math.abs(pixel[c] - primary[c]))),
        `${id} edge ${i}: ${pixel}, not ${primary}`
      ).toBeLessThanOrEqual(6)
    )
  );
  // The stack on c1 in hand, lifted: outlined as at stacking 0
  const select = () =>
    page.evaluate(() =>
      window.app.$store.dispatch("game/SELECT_SQUARE", { square: "c1" })
    );
  await select();
  await sceneAtRest(page);
  const held = (await snapshot(page)).outlined;
  await page.evaluate(() => window.app.$store.dispatch("game/CANCEL_MOVE"));
  await stackingOf(page, 0);
  await select();
  await sceneAtRest(page);
  expect(held).toEqual((await snapshot(page)).outlined);
  expect(held.length).toBeGreaterThan(0);
});

// Disorder (Stacking) changed while a piece is in the air: it lands where
// the setting now puts it, when it would have (with its sound, heard once),
// moving over smoothly on the way
test("a piece in the air when Disorder changes lands with its sound, on its new place", async ({
  page,
}) => {
  await loadPTN(page, SPREAD);
  await fromAbove(page);
  // The piece e1 is played with
  const id = await page.evaluate(async () => {
    const { dispatch, state } = window.app.$store;
    await dispatch("game/INSERT_PLY", "e1");
    const [played] = Object.keys(state.game.board.pieces).filter(
      (key) => state.game.board.pieces[key].square === "e1"
    );
    await dispatch("game/UNDO");
    return played;
  });
  await sceneAtRest(page);
  const sound = await page.evaluate(() => {
    const { ui } = window.app.$store.state;
    return [ui.sound, ui.soundVolume];
  });
  await page.evaluate(() => window.app.$sound.player.setContextFactory(null));
  await setUI(page, "sound", "moves");
  await setUI(page, "soundVolume", 80);
  // The frames of e1 played, at 5 ms a frame, Stacking set to `change` as
  // the piece is half-way up its arc (or left as it is)
  const play = (change) =>
    shadeFrames(
      page,
      id,
      [
        [
          "true",
          `window.app.$sound.player.history.length = 0;
          return window.app.$store.dispatch("game/INSERT_PLY", "e1")`,
        ],
        ...(change === null
          ? []
          : [
              [
                "p.square === 'e1' && p.y > 0.3",
                `return window.app.$store.dispatch("ui/SET_UI", ["board3DStacking", ${change}])`,
              ],
            ]),
      ],
      { scene: "window.__vm.BoardScene.scene", step: 0.005 }
    );
  // From the frame the ply is played, the first frame at which the piece
  // is where it ends
  const landing = ({ frames }) => {
    const start = frames.findIndex((f) => f.p.square === "e1");
    const end = frames[frames.length - 1].p;
    const at = frames.findIndex(
      (f, i) =>
        i >= start &&
        frames
          .slice(i)
          .every(
            ({ p }) =>
              Math.abs(p.x - end.x) +
                Math.abs(p.y - end.y) +
                Math.abs(p.z - end.z) <
              1e-9
          )
    );
    return { at: at - start, end };
  };
  // The largest change in a frame's step across the board, as it goes
  const jerk = ({ frames }) => {
    let most = 0;
    for (let i = 2; i < frames.length; i++) {
      const [a, b, c] = frames.slice(i - 2, i + 1).map(({ p }) => p);
      most = Math.max(
        most,
        Math.hypot(c.x - 2 * b.x + a.x, c.z - 2 * b.z + a.z)
      );
    }
    return most;
  };
  const heard = () =>
    page.evaluate(() => window.app.$sound.player.history.length);
  try {
    const plain = await play(null);
    const plainHeard = await heard();
    await page.evaluate(() => window.app.$store.dispatch("game/UNDO"));
    await sceneAtRest(page);
    const changed = await play(1);
    const changedHeard = await heard();
    expect(changed.done).toBe(2);
    const placed = await page.evaluate(
      async ([id]) => {
        const { layout } = await window.app.$scene3d();
        const { state } = window.app.$store;
        return layout
          .pieceTransforms({
            pieces: state.game.board.pieces,
            config: state.game.config,
            transform: state.ui.boardTransform,
            showUnplayed: state.ui.unplayedPieces,
            buried: state.ui.board3DBuried,
            stacking: 1,
          })
          .find((p) => p.id === id);
      },
      [id]
    );
    const a = landing(plain);
    const b = landing(changed);
    // Lands on the same frame, on its place at Stacking 1
    expect(b.at).toBe(a.at);
    expect(b.end.x).toBeCloseTo(placed.x, 9);
    expect(b.end.z).toBeCloseTo(placed.z, 9);
    expect(Math.hypot(placed.x - a.end.x, placed.z - a.end.z)).toBeGreaterThan(
      0.001
    );
    // Heard once, as without the change
    expect(plainHeard).toBe(1);
    expect(changedHeard).toBe(1);
    // No sudden turn of its way across the board
    expect(jerk(changed)).toBeLessThan(2 * jerk(plain) + 0.002);
  } finally {
    await page.evaluate(() => window.app.$store.dispatch("game/UNDO"));
    await setUI(page, "sound", sound[0]);
    await setUI(page, "soundVolume", sound[1]);
  }
});

test("stacking takes no draw calls or programs", async ({ page }) => {
  await loadPTN(page, SPREAD);
  await fromAbove(page);
  await page.evaluate(
    (ply) => window.app.$store.dispatch("game/INSERT_PLY", ply),
    SPREAD_PLY
  );
  await sceneAtRest(page);
  const square = await stats(page);
  await stackingOf(page, 1);
  const askew = await stats(page);
  expect([askew.calls, askew.programs]).toEqual([
    square.calls,
    square.programs,
  ]);
});

// (final m6) Disorder from storage, a backup or an embed's URL is used
// only within its range, 0 to 1: more puts pieces through their neighbours
test("Disorder out of its range is drawn at the nearest end", async ({
  page,
}) => {
  await loadPTN(page, SPREAD);
  await fromAbove(page);
  const placed = async (value) => {
    await stackingOf(page, value);
    return (await snapshot(page)).pieces
      .filter((p) => p.square)
      .map(({ id, x, z, yaw }) => ({ id, x, z, yaw }));
  };
  const most = await placed(1);
  const none = await placed(0);
  expect(most).not.toEqual(none);
  expect(await placed(50)).toEqual(most);
  expect(await placed(-3)).toEqual(none);
  expect(await placed("a lot")).toEqual(none);
});
