// @ts-check
// Glass pieces (scene3d/glass.js): a piece whose theme colour is
// see-through is glass. Low draws it as see-through pieces always were;
// Medium and High as "fake" glass (Fresnel, the path through it). At every
// tier it is drawn in the front pass, over the interface, as an opaque piece
// is. High besides draws, in the main pass under the
// interface, an opaque patch over each glass piece: the frame copy,
// refracted and blurred by frost, which the front's glass lies over.
const { test, expect, loadPTN } = require("./helpers");
const { compositeColors } = require("../../src/themes.js");
const { emptyMaterialSet } = require("../../src/utils/materials.js");
const { copyMultiple, GLASS_BLUR } = require("../../src/scene3d/glass.js");
// How much of what shows through glass frost 1 hides (textures.js)
const GLASS_FROST_COVER = 0.5;
const {
  setUI,
  sceneQuality,
  resetView3D,
  useWebGLArgs,
  hasWebGL,
  colorMatches,
  rgbOf,
  toLinear,
  toLevel,
  sceneAtRest,
  topView,
  patches3D,
  setMaterials,
  saveTheme,
  expectFullQuality,
  holdClockWhen,
  letClockGo,
  showing,
} = require("./scene-helpers");

useWebGLArgs(test);

// Software rendering can take seconds to draw a frame
test.describe.configure({ timeout: 180000 });

// The spike's position (712d470b, NOTES.md "Position"): single flats,
// stacks of 2, 4 (d5), 4 topped by a wall (d3), 6 topped by black's
// capstone (c4) and 8 on d1 (its two lowest faded as buried), white's
// capstone alone on b2, three walls
const POSITION =
  '[Size "6"]\n[TPS "x,2,1,x2,2S/1,12,x,2121,x,1/x,2,212112C,x,1S,2/21,x,1,2122S,x2/x,1C,x,2,21,x/1,x2,12121212,x,2 1 20"]';
// White's flat alone on d3
const LONE_FLAT = '[Size "6"]\n[TPS "x6/x6/x6/x3,1,x2/x6/x6 1 3"]';
// White's flat alone on d2, where the lamps' highlight lies at TILT
const LONE_D2 = '[Size "6"]\n[TPS "x6/x6/x6/x6/x3,1,x2/x6 1 3"]';
// White's flat alone on c3
const LONE_C3 = '[Size "6"]\n[TPS "x6/x6/x6/x2,1,x3/x6/x6 1 3"]';
// White's capstone alone on c3
const LONE_CAP = '[Size "6"]\n[TPS "x6/x6/x6/x2,1C,x3/x6/x6 1 3"]';
const TILT = [0, 0.65];
// The custom themes the tests save start with this
const SAVED = "glass-test";
// Classic with every piece colour at alpha 0x80: the spike's S1
const GLASS_COLORS = {
  player1flat: "#cfd8dc80",
  player2flat: "#546e7a80",
  player1special: "#cfd8dc80",
  player2special: "#546e7a80",
};
const TIERS = ["low", "medium", "high"];

// The front pass's and the main pass's draw calls of a frame drawn now,
// with no shadow maps drawn in it, on GLASS at POSITION at TILT, 1280 x 800,
// at Low: as the parent commit (a4185b7d) drew it (21 in front, 6 in the
// main pass), on the GPU
const LOW_CALLS = 27;

// The size of High's frame copy with frost (mipmaps), for a drawing buffer
// w × h: each rounded up to copyMultiple's
const paddedSize = (w, h) => {
  const m = copyMultiple(h);
  return [Math.ceil(w / m) * m, Math.ceil(h / m) * m];
};

const stats = (page) =>
  page.evaluate(() => window.__vm.BoardScene.scene.stats());
const snapshot = (page) =>
  page.evaluate(() => window.__vm.BoardScene.scene.snapshot());
// The calls of a frame drawn now, the shadow maps already drawn
const frameCalls = async (page) => {
  const s = await page.evaluate(() => {
    const scene = window.__vm.BoardScene.scene;
    scene.readPixel(0, 0);
    scene.readPixel(0, 0);
    return scene.stats();
  });
  return { calls: s.calls + s.frontCalls, glass: s.glass };
};

const view = async (page, rotation) => {
  await page.evaluate((rotation) => {
    window.__vm.Board.boardRotation = rotation;
    return window.app.$store.dispatch("ui/SET_UI", ["boardRotation", rotation]);
  }, rotation);
  await sceneAtRest(page);
};
// A theme and a position in 3D, at rest at `rotation`
const show = async (page, theme, position = POSITION, rotation = TILT) => {
  await setUI(page, "themeID", theme);
  await loadPTN(page, position);
  await topView(page).enter3D();
  await expectFullQuality(page);
  await view(page, rotation);
};
// Draws at `tier`, as chosen, once nothing is being compiled
const atTier = async (page, tier) => {
  await setUI(page, "board3DQuality", tier);
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          window.__vm.Board.sceneCompiling
            ? null
            : window.__vm.BoardScene.scene.stats().quality.tier
        ),
      { timeout: 60000 }
    )
    .toBe(tier);
  await sceneAtRest(page);
};
// A copy of a built-in theme with `colors` changed, saved and selected
const saveCopy = async (page, base, colors, more = {}) => {
  const theme = await page.evaluate((base) => {
    const t = window.app.$store.getters["ui/theme"](base);
    return JSON.parse(JSON.stringify(t));
  }, base);
  await saveTheme(page, {
    ...theme,
    ...more,
    id: `${SAVED}-${base}`,
    name: `Glass test ${base}`,
    isBuiltIn: false,
    colors: { ...theme.colors, ...colors },
  });
  await page.evaluate(() => new Promise((r) => window.app.$nextTick(r)));
  await sceneAtRest(page);
};
// A set with every slot its default but the piece slot `slot` of both
// players (sync on), which has `material`
const PIECE_SLOTS = ["flat", "flatEdge", "flatBorder", "cap", "capBorder"];
const BOARD_SLOTS = ["board", "board1", "board2", "panel", "frame"];
const only = (slot, material) => {
  const set = emptyMaterialSet();
  set.all = {};
  BOARD_SLOTS.forEach((s) => (set[s] = {}));
  PIECE_SLOTS.forEach((s) => (set.players[1][s] = {}));
  set.players[1][slot] = material;
  return set;
};
// The most two colours differ by in any channel
const apart = (a, b) =>
  Math.max(...[0, 1, 2].map((c) => Math.abs(a[c] - b[c])));
// The patch on the top of the piece on `coord` (the top of its stack),
// `half` squares round its middle (with each pixel's luminance, `grid`, if
// asked: patches3D's)
const topOf = async (page, coord, half, grid = false) => {
  const spot = await page.evaluate(
    async ([coord, half, grid]) => {
      const { dimensions: d } = await window.app.$scene3d();
      const shot = window.__vm.BoardScene.scene.snapshot();
      const stack = shot.pieces.filter((p) => p.square === coord);
      const top = stack.sort((a, b) => b.y - a.y)[0];
      const height =
        top.kind === "cap"
          ? d.CAP_HEIGHT
          : top.kind === "wall"
          ? d.FLAT_SIZE
          : d.FLAT_THICKNESS;
      return { x: top.x, y: top.y + height, z: top.z, half, grid };
    },
    [coord, half, grid]
  );
  return (await patches3D(page, [spot]))[0];
};
// The front canvas's alpha at the middle of the top of the piece on
// `coord`
const frontAlpha = (page, coord) =>
  page.evaluate(async (coord) => {
    const { camera, dimensions: d } = await window.app.$scene3d();
    const vm = window.__vm.BoardScene;
    const shot = vm.scene.snapshot();
    const piece = shot.pieces
      .filter((p) => p.square === coord)
      .sort((a, b) => b.y - a.y)[0];
    vm.scene.readPixel(0, 0);
    const front = vm.front();
    const ratio = front.width / front.getBoundingClientRect().width;
    const [x, y] = camera.project(vm.camera, [
      piece.x,
      piece.y + d.FLAT_THICKNESS,
      piece.z,
    ]);
    return front
      .getContext("2d")
      .getImageData(Math.floor(x * ratio), Math.floor(y * ratio), 1, 1).data[3];
  }, coord);

let viewport = null;
test.beforeEach(async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await sceneQuality(page, { full: true });
  await resetView3D(page);
  await setUI(page, "board3DRotation", "tilt");
  await setUI(page, "board3DMaterials", emptyMaterialSet());
  viewport = page.viewportSize();
  await page.setViewportSize({ width: 1280, height: 800 });
});

test.afterEach(async ({ page }) => {
  await letClockGo(
    page,
    1,
    "window.__vm && window.__vm.BoardScene && window.__vm.BoardScene.scene"
  );
  await setUI(page, "board3DMaterials", emptyMaterialSet());
  await setUI(page, "themeID", "classic");
  await page.evaluate(() => delete window.__padTest);
  await page.evaluate(async (saved) => {
    const { state, dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", [
      "themes",
      state.ui.themes.filter((theme) => !theme.id.startsWith(saved)),
    ]);
  }, SAVED);
  await page.evaluate(async () => {
    const { state, dispatch } = window.app.$store;
    for (const key of [
      "perspective",
      "board3DBuried",
      "board3DZoom",
      "board3DQuality",
      "highlightPieces",
      "highlightSquares",
      "unplayedPieces",
    ]) {
      await dispatch("ui/SET_UI", [key, state.ui.defaults[key]]);
    }
  });
  await setUI(page, "board3D", false);
  await setUI(page, "board25D", false);
  if (viewport) {
    await page.setViewportSize(viewport);
  }
});

test("glass draws by tier", async ({ page }) => {
  await show(page, "classic");
  await saveCopy(page, "classic", GLASS_COLORS);
  await atTier(page, "low");
  const low = await frameCalls(page);
  expect(low.glass).toMatchObject({ mode: "today", meshes: 0, copyBytes: 0 });
  expect(low.calls, "Low's calls as before").toBe(LOW_CALLS);

  await atTier(page, "medium");
  const medium = await frameCalls(page);
  expect(medium.glass.mode).toBe("fake");
  // Every kind of both players' pieces shows, and is glass
  expect(medium.glass.meshes).toBe(6);
  expect(medium.glass.copyBytes).toBe(0);
  // No more calls but the glass behind glass and the far side of each
  // glass piece (glass.js GLASS_TWIN), both in one twin of each glass mesh,
  // drawn once; the far glass's solid surfaces (its opaque faces and
  // borders), each twin drawn once more for them by one hook, itself a
  // call (glass.js SOLID_ORDER); and before the front pass, the places of
  // the nearest glass, one call each glass mesh (createGlassIds)
  expect(medium.glass.twins).toBe(6);
  expect(medium.calls).toBe(low.calls + 6 + 6 + 1);
  expect(medium.glass.idCalls).toBe(6);
  const pixels = await page.evaluate(() => {
    const gl = window.__vm.BoardScene.$el.getContext("webgl2");
    return gl.drawingBufferWidth * gl.drawingBufferHeight;
  });
  expect(medium.glass.idBytes).toBe(4 * pixels);

  await atTier(page, "high");
  const high = await frameCalls(page);
  expect(high.glass.mode).toBe("screen");
  expect(high.glass.meshes).toBe(6);
  // and the patches, one each glass mesh in each pass (the front pass's
  // cover what it draws behind the glass with their bent copy), and a hook
  // for each frame copy: the main pass's, and the front pass's before and
  // after the glass behind glass, each a texture of its own; and, as at
  // Medium, the far glass's opaque faces, each twin drawn once more for them
  // by one hook
  expect(high.glass.twins).toBe(6);
  expect(high.glass.patches).toBe(6);
  expect(high.glass.copies).toBe(3);
  expect(high.glass.idCalls).toBe(6);
  expect(high.calls).toBe(low.calls + 6 + 2 * 6 + 3 + 6 + 1);
  expect(high.glass.copyBytes).toBe(2 * 4 * pixels);
  // With frost, mipmaps, the copy rounded up to copyMultiple's each way
  // (16: 980 × 582 at 1280 × 800, a copy of 992 × 592)
  await setMaterials(page, only("flat", { frost: 0.5 }));
  const [W, H] = await page.evaluate(() => {
    const gl = window.__vm.BoardScene.$el.getContext("webgl2");
    return [gl.drawingBufferWidth, gl.drawingBufferHeight];
  });
  expect((await frameCalls(page)).glass.copyBytes).toBe(
    2 * Math.round((4 * paddedSize(W, H).reduce((a, b) => a * b) * 4) / 3)
  );
  // Nothing kept without glass
  await setUI(page, "themeID", "classic");
  await sceneAtRest(page);
  expect((await frameCalls(page)).glass).toMatchObject({
    mode: "screen",
    meshes: 0,
    copyBytes: 0,
    idBytes: 0,
  });
});

// The front pass's draw calls of each frame of a played move (`ply`) in
// which the lamps' shadow maps were drawn (every frame a piece moves in),
// the clock held and moved on 4 ms a frame: the calls most of them made
const movingFrontCalls = (page, ply) =>
  page.evaluate(async (ply) => {
    const scene = window.__vm.BoardScene.scene;
    const real = performance.now.bind(performance);
    let t = real();
    performance.now = () => t;
    const calls = {};
    try {
      scene.drawNow();
      await window.app.$store.dispatch("game/INSERT_PLY", ply);
      for (let i = 0; i < 100 && !scene.stats().moving; i++) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      for (let i = 0; i < 3000; i++) {
        t += 4;
        const before = scene.stats().shadowFrames;
        scene.drawNow();
        const s = scene.stats();
        if (s.shadowFrames > before) {
          calls[s.frontCalls] = (calls[s.frontCalls] || 0) + 1;
        }
        if (!s.moving && !s.animating) break;
      }
    } finally {
      performance.now = real;
    }
    return Number(Object.keys(calls).sort((a, b) => calls[b] - calls[a])[0]);
  }, ply);
// The far glass and the far sides (the glass meshes' twins) cast no shadow
// (the piece mesh casts the piece's), so no lamp's shadow map draws them:
// a frame in which a piece moves, whose front pass draws the five lamps'
// maps, makes as many more draw calls than a still frame at Medium and
// High, with six twins in view, as at Low, with none.
test("the lamps' shadow maps draw none of glass's twins", async ({ page }) => {
  await show(page, "classic");
  await saveCopy(page, "classic", GLASS_COLORS);
  const shadowCalls = {};
  for (const tier of TIERS) {
    await atTier(page, tier);
    await loadPTN(page, POSITION);
    await sceneAtRest(page);
    const still = await page.evaluate(() => {
      const scene = window.__vm.BoardScene.scene;
      scene.readPixel(0, 0);
      scene.readPixel(0, 0);
      return scene.stats();
    });
    expect(still.glass.twins).toBe(tier === "low" ? 0 : 6);
    shadowCalls[tier] =
      (await movingFrontCalls(page, "a1+")) - still.frontCalls;
  }
  const what = JSON.stringify(shadowCalls);
  expect(shadowCalls.low, what).toBeGreaterThan(0);
  expect(shadowCalls.medium, what).toBe(shadowCalls.low);
  expect(shadowCalls.high, what).toBe(shadowCalls.low);
});

// Task 5's parity test (board-3d.spec.js, "from straight above, a
// see-through flat's centre is the 2D board's pixel"), at every tier: a
// see-through flat on d3, from straight above, is its fill composited over
// the square, as the 2D board draws it: Bubbletron's (#202b59cc, dark and
// deep), and classic's with a light fill at alpha 0x80 (where glass's far
// faces show most). From straight above glass shows no shine (glass.js
// glassShine), so at Medium and High it is its colour and what shows
// through, as at Low. Read over a patch of most of its top, and one near its
// edge (inside its border), each pixel within colorMatches.
const PARITY = [
  ["bubbletron", {}],
  ["classic", { player1flat: "#cfd8dc80" }],
];
const parity =
  (tier, [theme, colors]) =>
  async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1200 });
    const { enter3D } = topView(page);
    await setUI(page, "themeID", theme);
    await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x3,1,x2/x6/x6 2 2"]');
    await enter3D();
    await expectFullQuality(page);
    if (Object.keys(colors).length) {
      await saveCopy(page, theme, colors);
    }
    const { square, fill } = await page.evaluate(async () => {
      const { layout, theme } = await window.app.$scene3d();
      const colors = theme.sceneTheme(window.app.$store.state.ui.theme);
      const square = layout
        .squares({ size: 6, transform: [0, 0] })
        .find((s) => s.coord === "d3");
      const ring = layout.shownRing(square.ring, 6, colors.rings);
      return {
        square: (colors.rings.squares[ring] || colors.squares)[
          square.dark ? 1 : 0
        ],
        fill: window.app.$store.state.ui.theme.colors.player1flat,
      };
    });
    const composite = rgbOf(compositeColors(square, fill));
    await atTier(page, tier);
    expect.soft((await stats(page)).glass.shine, "no shine from above").toBe(0);
    // Most of its top (inside its border), and a strip near its edge on
    // the side toward the board's middle
    const spots = await page.evaluate(async () => {
      const s = await window.app.$scene3d();
      const d = s.dimensions;
      const { rimWidth } = s.theme.sceneTheme(window.app.$store.state.ui.theme);
      const flat = window.__vm.BoardScene.scene
        .snapshot()
        .pieces.find((p) => p.square === "d3");
      const y = flat.y + d.FLAT_THICKNESS;
      // (inside its rounded edge and its border, a pixel's breadth in)
      const inner = d.FLAT_SIZE / 2 - Math.max(d.FLAT_RADIUS, rimWidth) - 0.01;
      return [
        { x: flat.x, y, z: flat.z, half: inner },
        {
          x: flat.x - Math.sign(flat.x) * (inner - 0.01),
          y,
          z: flat.z,
          halves: [0.01, inner],
        },
      ];
    });
    const patches = await patches3D(page, spots);
    // No darker band round its edge: the strip near its edge as light as
    // its top, within 3 levels of luminance
    const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    expect(
      Math.abs(lum(patches[1].mean) - lum(patches[0].mean)),
      `${tier}, ${theme} ${fill}: its top ${patches[0].mean.map((v) =>
        v.toFixed(1)
      )}, near its edge ${patches[1].mean.map((v) => v.toFixed(1))}`
    ).toBeLessThanOrEqual(3);
    patches.forEach((patch, i) => {
      const where = i ? "near its edge" : "its top";
      expect(
        colorMatches(patch.mean, composite),
        `${tier}, ${theme} ${fill}, ${where}: 3D ${patch.mean.map((v) =>
          v.toFixed(1)
        )}, composite ${composite}`
      ).toBe(true);
    });
  };
for (const tier of TIERS) {
  for (const theme of PARITY) {
    test(
      `from straight above, glass is the 2D board's colour at every tier: ${tier}, ${theme[0]}`,
      parity(tier, theme)
    );
  }
}

// Glass's shine (the lamps' highlights and the environment's reflection on
// it) shows as the camera tilts: none from straight above (in perspective
// and at Perspective 0), all of it at the default view
test("glass shines only as the view tilts", async ({ page }) => {
  await show(page, "classic", LONE_D2, [0, 0]);
  await saveCopy(page, "classic", GLASS_COLORS);
  await atTier(page, "medium");
  await sceneAtRest(page);
  expect((await stats(page)).glass.shine, "straight above").toBe(0);
  await setUI(page, "perspective", 0);
  await sceneAtRest(page);
  expect((await stats(page)).glass.shine, "Perspective 0").toBe(0);
  await page.evaluate(async () => {
    const { state, dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", ["perspective", state.ui.defaults.perspective]);
  });
  await view(page, TILT);
  expect((await stats(page)).glass.shine, "the default view").toBe(1);
  // Tilted, glass still shines: the top of d2's flat is brighter where the
  // lamps' highlight lies on it than with its shine off
  const brightest = async () => {
    const top = await topOf(page, "d2", 0.2, true);
    return Math.max(...top.grid.flat().filter((v) => v !== null));
  };
  const shining = await brightest();
  await page.evaluate(() =>
    window.__vm.BoardScene.scene.setTuning({ glassShine: 0 })
  );
  try {
    const dull = await brightest();
    expect(shining - dull, `${shining}, without shine ${dull}`).toBeGreaterThan(
      20
    );
  } finally {
    await page.evaluate(() => window.__vm.BoardScene.scene.setTuning({}));
  }
});

// The front pass's drawing buffer, read as it is copied to the front
// canvas (premultiplied, as the page composites it), over the top of d2's
// glass flat at TILT, where the lamps' highlight lies: no channel over the
// alpha, within a level, at every tier (rgb over alpha is undefined over the
// DOM, and some browsers grey it)
test("glass's highlights are valid premultiplied colour at every tier", async ({
  page,
}) => {
  await show(page, "classic", LONE_D2);
  // (clear glass, whose highlight is brighter than its alpha)
  await saveCopy(page, "classic", {
    player1flat: "#cfd8dc1a",
    player1border: "#cfd8dc1a",
  });
  for (const tier of TIERS) {
    await atTier(page, tier);
    const found = await page.evaluate(async () => {
      const { camera, dimensions: d } = await window.app.$scene3d();
      const vm = window.__vm.BoardScene;
      const flat = vm.scene.snapshot().pieces.find((p) => p.square === "d2");
      const front = vm.front();
      const ratio = front.width / front.getBoundingClientRect().width;
      const half = d.FLAT_SIZE / 2;
      const corners = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].map(([u, v]) =>
        camera
          .project(vm.camera, [
            flat.x + u * half,
            flat.y + d.FLAT_THICKNESS,
            flat.z + v * half,
          ])
          .map((value) => value * ratio)
      );
      const x0 = Math.floor(Math.min(...corners.map((p) => p[0])));
      const x1 = Math.ceil(Math.max(...corners.map((p) => p[0])));
      const y0 = Math.floor(Math.min(...corners.map((p) => p[1])));
      const y1 = Math.ceil(Math.max(...corners.map((p) => p[1])));
      const gl = vm.$el.getContext("webgl2");
      const context = front.getContext("2d");
      const drawImage = context.drawImage;
      let data = null;
      context.drawImage = function (...args) {
        data = new Uint8Array((x1 - x0) * (y1 - y0) * 4);
        gl.readPixels(
          x0,
          gl.drawingBufferHeight - y1,
          x1 - x0,
          y1 - y0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          data
        );
        return drawImage.apply(this, args);
      };
      try {
        vm.scene.readPixel(0, 0);
      } finally {
        delete context.drawImage;
      }
      let worst = { over: -Infinity };
      let brightest = 0;
      for (let i = 0; i < data.length; i += 4) {
        const top = Math.max(data[i], data[i + 1], data[i + 2]);
        brightest = Math.max(brightest, top);
        if (data[i + 3] > 0 && top - data[i + 3] > worst.over) {
          worst = { over: top - data[i + 3], pixel: [...data.slice(i, i + 4)] };
        }
      }
      return { worst, brightest };
    });
    expect(found.brightest, `${tier}: the glass is read`).toBeGreaterThan(100);
    expect(
      found.worst.over,
      `${tier}: ${JSON.stringify(found)}`
    ).toBeLessThanOrEqual(1);
  }
});

// As the view eases from the default tilt to straight above, the shine
// fades with it, frame by frame: on the top of d2's glass flat, the
// brightness the shine adds (the frame drawn as it is, against the same
// frame with glassShine 0) falls steadily to nothing, and what is shown
// changes by no step between two frames
test("glass's shine eases as the view does", async ({ page }) => {
  // (it draws many frames: software rendering takes minutes)
  test.setTimeout(360000);
  await show(page, "classic", LONE_D2);
  await saveCopy(page, "classic", GLASS_COLORS);
  await atTier(page, "medium");
  await view(page, TILT);
  const frames = await page.evaluate(async () => {
    const { camera, dimensions: d } = await window.app.$scene3d();
    const vm = window.__vm.BoardScene;
    const { scene } = vm;
    const flat = scene.snapshot().pieces.find((p) => p.square === "d2");
    const y = flat.y + d.FLAT_THICKNESS;
    const inner = d.FLAT_SIZE / 2 - d.FLAT_RADIUS;
    // The mean luminance of its top, inside its rounded edge, as this
    // frame's camera has it, drawn afresh: the front canvas (where glass
    // is drawn) over the main one
    const front = vm.front();
    const ratio = front.width / front.getBoundingClientRect().width;
    const top = () => {
      const corners = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].map(([u, v]) =>
        camera.project(vm.camera, [flat.x + u * inner, y, flat.z + v * inner])
      );
      const xs = corners.map((c) => c[0]);
      const ys = corners.map((c) => c[1]);
      // (the box inside the quad's corners: wholly on its top)
      const x0 = Math.ceil([...xs].sort((a, b) => a - b)[1]);
      const x1 = Math.floor([...xs].sort((a, b) => a - b)[2]);
      const y0 = Math.ceil([...ys].sort((a, b) => a - b)[1]);
      const y1 = Math.floor([...ys].sort((a, b) => a - b)[2]);
      const back = scene.readPixels(x0, y0, x1 - x0, y1 - y0);
      const fore = front
        .getContext("2d")
        .getImageData(
          Math.floor(x0 * ratio),
          Math.floor(y0 * ratio),
          Math.round((x1 - x0) * ratio),
          Math.round((y1 - y0) * ratio)
        ).data;
      const pixels = back.map((rgb, i) => {
        const a = fore[i * 4 + 3] / 255;
        return [0, 1, 2].map((c) => fore[i * 4 + c] * a + rgb[c] * (1 - a));
      });
      return (
        pixels.reduce(
          (sum, [r, g, b]) => sum + 0.2126 * r + 0.7152 * g + 0.0722 * b,
          0
        ) / pixels.length
      );
    };
    const real = performance.now.bind(performance);
    let t = real();
    performance.now = () => t;
    const frames = [];
    try {
      window.__vm.Board.boardRotation = [0, 0];
      await window.app.$store.dispatch("ui/SET_UI", ["boardRotation", [0, 0]]);
      await new Promise((r) => window.app.$nextTick(r));
      for (let i = 0; i < 40; i++) {
        t += 10;
        const lum = top();
        const shine = scene.stats().glass.shine;
        // (the same frame, the clock held, without the shine)
        scene.setTimeScale(0);
        scene.setTuning({ glassShine: 0 });
        const dull = top();
        scene.setTuning({});
        scene.setTimeScale(1);
        frames.push({ shine, lum, adds: lum - dull });
      }
    } finally {
      performance.now = real;
      scene.setTuning({});
    }
    return frames;
  });
  const message = frames
    .map(
      (f) => `${f.shine.toFixed(3)}:${f.lum.toFixed(1)}+${f.adds.toFixed(1)}`
    )
    .join(" ");
  expect(frames[0].shine, message).toBeGreaterThan(0.9);
  expect(frames[frames.length - 1].shine, message).toBe(0);
  const most = Math.max(...frames.map((f) => f.adds));
  expect(most, message).toBeGreaterThan(20);
  expect(Math.abs(frames[frames.length - 1].adds), message).toBeLessThan(0.5);
  const first = frames.findIndex((f) => f.adds === most);
  for (let i = 1; i < frames.length; i++) {
    // The shine never comes back
    expect(frames[i].shine, message).toBeLessThanOrEqual(frames[i - 1].shine);
    // nor what it adds, once it has begun to fade
    if (i > first) {
      expect(frames[i].adds, message).toBeLessThanOrEqual(
        frames[i - 1].adds + 0.5
      );
    }
    // and no frame changes the top by much of what the shine adds at once
    expect(Math.abs(frames[i].lum - frames[i - 1].lum), message).toBeLessThan(
      most / 2
    );
  }
});

// Task 3's border test (board-3d-materials.spec.js, "a see-through border
// shows the fill and takes its material"), at Medium and High
test("a see-through border shows the fill at every tier", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1200 });
  await show(page, "classic", LONE_FLAT);
  // The rim of d3's flat, on the side toward the camera
  const rim = async () => {
    const spot = await page.evaluate(async () => {
      const { dimensions: d } = await window.app.$scene3d();
      const vm = window.__vm.BoardScene;
      const flat = vm.scene.snapshot().pieces.find((p) => p.square === "d3");
      const eye = vm.camera.position;
      const towardZ = Math.sign(eye[2] - flat.z) || 1;
      const r = d.FLAT_RADIUS;
      const drop = r - Math.sqrt(r * r - (r - 0.005) ** 2);
      return {
        x: flat.x,
        y: flat.y + d.FLAT_THICKNESS - drop,
        z: flat.z + towardZ * (d.FLAT_SIZE / 2 - 0.005),
        half: 0,
      };
    });
    return (await patches3D(page, [spot]))[0].mean;
  };
  for (const tier of ["medium", "high"]) {
    await atTier(page, tier);
    // The border laid at 0.5 over the flat, as an opaque border
    await saveCopy(page, "classic", {
      player1border: compositeColors("#cfd8dc", "#546e7a80"),
    });
    const opaque = await rim();
    await saveCopy(page, "classic", { player1border: "#546e7a80" });
    const seeThrough = await rim();
    expect(
      colorMatches(seeThrough, opaque),
      `${tier}: ${seeThrough}, opaque ${opaque}`
    ).toBe(true);
    expect((await snapshot(page)).looks.pieces[1].flat.alpha.rim).toBe(1);
  }
});

// A glass flat's border at Medium (its material's): Ring draws the border
// round its top, Edge a band on its narrow faces too, None neither. White's flat on d3,
// glass (GLASS) with an opaque pink border; its rim toward the camera, and
// its narrow face there just under the top's rounding, in Edge's band (at
// the widest edgeBand)
test("a glass piece's border draws at Medium", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1200 });
  await show(page, "classic", LONE_FLAT);
  await atTier(page, "medium");
  await saveCopy(page, "classic", {
    ...GLASS_COLORS,
    player1border: "#e91e63",
  });
  expect((await stats(page)).glass.meshes).toBeGreaterThan(0);
  const read = async () => {
    const spots = await page.evaluate(async () => {
      const s = await window.app.$scene3d();
      const d = s.dimensions;
      const vm = window.__vm.BoardScene;
      const flat = vm.scene.snapshot().pieces.find((p) => p.square === "d3");
      const towardZ = Math.sign(vm.camera.position[2] - flat.z) || 1;
      const { rimWidth } = s.theme.sceneTheme(window.app.$store.state.ui.theme);
      const r = d.FLAT_RADIUS;
      const top = flat.y + d.FLAT_THICKNESS;
      return [
        {
          x: flat.x,
          y: top - (r - Math.sqrt(r * r - (r - 0.005) ** 2)),
          z: flat.z + towardZ * (d.FLAT_SIZE / 2 - 0.005),
          half: 0,
        },
        {
          x: flat.x,
          y: top - r - rimWidth / 2,
          z: flat.z + (towardZ * d.FLAT_SIZE) / 2,
          half: 0,
        },
      ];
    });
    return (await patches3D(page, spots)).map((p) => p.mean);
  };
  await page.evaluate(() =>
    window.__vm.BoardScene.scene.setTuning({ edgeBand: 1 })
  );
  try {
    const shown = {};
    for (const mode of ["ring", "edge", "none"]) {
      await setMaterials(page, {
        ...emptyMaterialSet(),
        all: { border: mode },
      });
      shown[mode] = await read();
    }
    const message = JSON.stringify(shown);
    // The rim: the border with Ring and Edge, not with None
    expect(apart(shown.ring[0], shown.none[0]), message).toBeGreaterThanOrEqual(
      6
    );
    expect(apart(shown.edge[0], shown.ring[0]), message).toBeLessThan(2);
    // The narrow face: the border with Edge only
    expect(apart(shown.edge[1], shown.ring[1]), message).toBeGreaterThanOrEqual(
      6
    );
    // (Ring's own band softens onto it a little)
    expect(apart(shown.none[1], shown.ring[1]), message).toBeLessThan(6);
  } finally {
    await page.evaluate(() => window.__vm.BoardScene.scene.setTuning({}));
  }
});

// (A see-through board colour was glass until task 47; it is for blending
// now, drawn opaque as 2D composites it: board-3d-materials.spec.js "a
// see-through board colour is not glass")
test("a see-through board colour looks the same at every tier", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1200 });
  await show(page, "classic", LONE_FLAT, [0, 0]);
  await saveCopy(page, "classic", { board1: "#90a4ae80" });
  expect((await snapshot(page)).looks.surfaces.board1.texture).toBe("none");
  const a6 = async () => {
    const { x, z } = (await snapshot(page)).squares.find(
      (q) => q.coord === "a6"
    );
    return (await patches3D(page, [{ x, y: 0, z, half: 0.15 }]))[0].mean;
  };
  const shown = {};
  for (const tier of TIERS) {
    await atTier(page, tier);
    shown[tier] = await a6();
  }
  ["medium", "high"].forEach((tier) =>
    expect(
      apart(shown[tier], shown.low),
      `${tier} ${shown[tier]}, low ${shown.low}`
    ).toBeLessThanOrEqual(1)
  );
});

// What is behind white's see-through flat (alpha 0x4d, its border too) on
// c3, lifted in hand, seen tilted back ([0, 1]): the board, whose squares
// are black and white, so that the line between c3 and the square beyond it
// is a sharp edge seen through the glass's top. (The board, not an opaque
// piece: an opaque piece is drawn in the front canvas too, so where one lies
// behind glass it is seen straight through it at every tier, and High's
// patch under it does not show: glass.js.) Read over the glass's top inside
// its rounded edge on its far side, with glass's shine off (no lamp
// highlight in the patch: glassShine 0) and no stack contact
// (stackStrength 0), so that only what shows through changes: frost 1
// against frost 0, at each tier
test("frost blurs what is behind at High, and only whitens at Medium and Low", async ({
  page,
}) => {
  await show(page, "classic", LONE_C3, [0, 1]);
  await saveCopy(page, "classic", {
    player1flat: "#cfd8dc4d",
    player1border: "#cfd8dc4d",
    board1: "#000000",
    board2: "#ffffff",
  });
  await page.evaluate(() =>
    window.app.$store.dispatch("game/SELECT_SQUARE", { square: "c3" })
  );
  await sceneAtRest(page);
  await page.evaluate(() =>
    window.__vm.BoardScene.scene.setTuning({ glassShine: 0, stackStrength: 0 })
  );
  const found = {};
  try {
    // (its far half, where the edge shows, clear of the count in hand on
    // its middle)
    const patch = async () => {
      const spot = await page.evaluate(async () => {
        const { dimensions: d } = await window.app.$scene3d();
        const vm = window.__vm.BoardScene;
        const flat = vm.scene.snapshot().pieces.find((p) => p.square === "c3");
        const away = -Math.sign(vm.camera.position[2] - flat.z) || -1;
        const inner = d.FLAT_SIZE / 2 - d.FLAT_RADIUS - 0.005;
        return {
          x: flat.x,
          y: flat.y + d.FLAT_THICKNESS,
          z: flat.z + away * (inner - 0.07),
          half: 0.07,
        };
      });
      return (await patches3D(page, [spot]))[0];
    };
    for (const tier of TIERS) {
      await atTier(page, tier);
      await setMaterials(page, only("flat", { frost: 0 }));
      const clear = await patch();
      await setMaterials(page, only("flat", { frost: 1 }));
      found[tier] = { clear, frosted: await patch() };
    }
  } finally {
    await page.evaluate(() => {
      window.__vm.BoardScene.scene.setTuning({});
      return window.app.$store.dispatch("game/CANCEL_MOVE");
    });
  }
  const all = TIERS.map((tier) => {
    const { clear, frosted } = found[tier];
    return `${tier}: sd ${clear.sd.toFixed(2)} to ${frosted.sd.toFixed(
      2
    )}, mean ${clear.mean.map((v) => v.toFixed(1))} to ${frosted.mean.map((v) =>
      v.toFixed(1)
    )}`;
  }).join("; ");
  for (const tier of TIERS) {
    const { clear, frosted } = found[tier];
    // Frost's raised cover hides GLASS_FROST_COVER of what shows through at
    // frost 1 (looks.js lowFrost, and the glass shaders as it), so what
    // shows through is that much less sharp at every tier
    const covered = clear.sd * (1 - GLASS_FROST_COVER);
    if (tier === "high") {
      // and at High blurred besides: well under what the cover leaves
      expect(frosted.sd, all).toBeLessThan(covered * 0.6);
    } else {
      // Not blurred: no less sharp than the cover leaves it, within a level
      expect(frosted.sd, all).toBeGreaterThanOrEqual(covered - 1);
    }
    const lum = (rgb) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    expect(lum(frosted.mean) - lum(clear.mean), all).toBeGreaterThanOrEqual(3);
  }
});

// The clock's step between the frames of a turn: a hair under a 30th of a
// second, so that the 12th frame of a turn (motion.js TURN_DURATION, 0.4 s)
// lands just short of its end: the last frame of the ride has the board
// where it ends, and the step where the board stops turning is the change
// of passes alone, as where it starts. At exactly a 30th, the 12th frame
// lands on the end itself, give or take the held clock's rounding, which
// goes with performance.now()'s magnitude (how long the page has been
// open): past the end, the ride ends a frame early and that step holds the
// turn's last 30th of motion too, which High's frost (blurring the edge
// near the spot) shows as about 6 levels against Medium's 0.5.
const TURN_STEP = 1 / 30 - 1e-7;

// White's flat alone on c3, the middle of a 5 × 5 board
const MIDDLE_C3 = '[Size "5"]\n[TPS "x5/x5/x2,1,x2/x5/x5 1 4"]';
// What the page shows on the top of the stack on c3 (its front canvas over
// its main canvas, as it composites them): the luminance's mean and
// standard deviation over a square `half` wide each way round a place on
// the top away from the viewer, `offset` of the way from its middle to
// where the square meets its rounded edge, for each of `offsets`, in each
// frame. With `transform`, in every frame from rest
// through a change of boardTransform to it and on to rest, the scene's
// clock held and stepped `step` seconds a frame, with whether the board
// turned in it; else in one frame drawn now.
const watchTop = (
  page,
  { offsets, half, transform = null, step = TURN_STEP }
) =>
  page.evaluate(
    async ([offsets, half, transform, step]) => {
      const { camera, dimensions: d } = await window.app.$scene3d();
      const vm = window.__vm.BoardScene;
      const scene = vm.scene;
      const gl = vm.$el.getContext("webgl2");
      const front = vm.front();
      const context = front.getContext("2d");
      const ratio = front.width / front.getBoundingClientRect().width;
      const id = scene
        .snapshot()
        .pieces.filter((p) => p.square === "c3")
        .sort((a, b) => b.y - a.y)[0].id;
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const read = () => {
        const data = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
        return data;
      };
      // The front pass, read as it is copied to the front canvas
      let frontPixels = null;
      const drawImage = context.drawImage;
      context.drawImage = function (...args) {
        frontPixels = read();
        return drawImage.apply(this, args);
      };
      // The spot at `offset`, on the drawing buffer (y down): its middle
      // and its half width in px
      const spotAt = (offset) => {
        const p = scene.snapshot().pieces.find((p) => p.id === id);
        const away = -Math.sign(vm.camera.position[2] - p.z) || -1;
        const inner = d.FLAT_SIZE / 2 - d.FLAT_RADIUS - half;
        const at = [p.x, p.y + d.FLAT_THICKNESS, p.z + away * offset * inner];
        const [x0, y0] = camera.project(vm.camera, at);
        const [x1] = camera.project(vm.camera, [at[0] + half, at[1], at[2]]);
        return {
          x: Math.round(x0 * ratio),
          y: Math.round(y0 * ratio),
          r: Math.max(2, Math.round(Math.abs(x1 - x0) * ratio)),
        };
      };
      const frames = [];
      const frame = () => {
        frontPixels = null;
        scene.drawNow();
        const main = read();
        const f = frontPixels;
        const spots = offsets.map((offset) => {
          const { x, y, r } = spotAt(offset);
          const values = [];
          for (let py = y - r; py <= y + r; py++) {
            for (let px = x - r; px <= x + r; px++) {
              const i = ((h - 1 - py) * w + px) * 4;
              const a = f[i + 3] / 255;
              // (premultiplied: the front's colour, and what it lets
              // through)
              const [cr, cg, cb] = [0, 1, 2].map(
                (c) => f[i + c] + (1 - a) * main[i + c]
              );
              values.push(0.2126 * cr + 0.7152 * cg + 0.0722 * cb);
            }
          }
          const mean = values.reduce((s, v) => s + v, 0) / values.length;
          const sd = Math.sqrt(
            values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length
          );
          return { mean, sd };
        });
        frames.push({ spots, turning: scene.stats().turning });
      };
      if (!window.__realNow) {
        window.__realNow = performance.now.bind(performance);
      }
      let t = window.__realNow();
      performance.now = () => t;
      try {
        scene.setTimeScale(1);
        frame();
        if (transform) {
          frame();
          await window.app.$store.dispatch("ui/SET_UI", [
            "boardTransform",
            transform,
          ]);
          for (let i = 0; i < 100 && !scene.stats().animating; i++) {
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          if (!scene.stats().animating) {
            throw new Error("nothing moved");
          }
          for (let i = 0; i < 1000 && scene.stats().animating; i++) {
            frame();
            t += step * 1000;
          }
          frame();
          frame();
        }
      } finally {
        context.drawImage = drawImage;
        performance.now = window.__realNow;
        delete window.__realNow;
      }
      return frames;
    },
    [offsets, half, transform, step]
  );

// On c2, a capstone on three flats; on c3, two flats behind them; all white's
const BEHIND_C2 = '[Size "5"]\n[TPS "x5/x5/x2,11,x2/x2,111C,x2/x5 1 5"]';
// What the page shows (its front canvas over its main canvas, as it
// composites them) round the middle of the top of the stack on `coord`, a
// square `r` px each way, in a frame drawn now: each pixel's luminance
const seenOn = (page, coord, r) =>
  page.evaluate(
    async ([coord, r]) => {
      const { camera, dimensions: d } = await window.app.$scene3d();
      const vm = window.__vm.BoardScene;
      const gl = vm.$el.getContext("webgl2");
      const front = vm.front();
      const context = front.getContext("2d");
      const ratio = front.width / front.getBoundingClientRect().width;
      const top = vm.scene
        .snapshot()
        .pieces.filter((p) => p.square === coord)
        .sort((a, b) => b.y - a.y)[0];
      const [cx, cy] = camera
        .project(vm.camera, [top.x, top.y + d.FLAT_THICKNESS, top.z])
        .map((v) => Math.round(v * ratio));
      const w = 2 * r + 1;
      const read = () => {
        const data = new Uint8Array(w * w * 4);
        gl.readPixels(
          cx - r,
          gl.drawingBufferHeight - 1 - (cy + r),
          w,
          w,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          data
        );
        return data;
      };
      let f = null;
      const drawImage = context.drawImage;
      context.drawImage = function (...args) {
        f = read();
        return drawImage.apply(this, args);
      };
      let m = null;
      try {
        vm.scene.drawNow();
        m = read();
      } finally {
        context.drawImage = drawImage;
      }
      return Array.from({ length: w * w }, (_, i) => {
        const a = f[i * 4 + 3] / 255;
        const [cr, cg, cb] = [0, 1, 2].map(
          (c) => f[i * 4 + c] + (1 - a) * m[i * 4 + c]
        );
        return 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
      });
    },
    [coord, r]
  );

// What High's frame copies hold round the middle of the top of the stack
// on `coord`, `r` px each way: the drawing buffer read just before each
// copy is taken, in a frame drawn now, or, with `transform`, in each frame
// of that board turn, the clock held and stepped `step` seconds a frame
const copiesOn = (page, { coord, r, transform = null, step = TURN_STEP }) =>
  page.evaluate(
    async ([coord, r, transform, step]) => {
      const { camera, dimensions: d } = await window.app.$scene3d();
      const vm = window.__vm.BoardScene;
      const scene = vm.scene;
      const gl = vm.$el.getContext("webgl2");
      const front = vm.front();
      const ratio = front.width / front.getBoundingClientRect().width;
      const id = scene
        .snapshot()
        .pieces.filter((p) => p.square === coord)
        .sort((a, b) => b.y - a.y)[0].id;
      const w = 2 * r + 1;
      let at = null;
      let copies = [];
      const copy = gl.copyTexSubImage2D;
      gl.copyTexSubImage2D = function (...args) {
        const data = new Uint8Array(w * w * 4);
        gl.readPixels(
          at[0] - r,
          gl.drawingBufferHeight - 1 - (at[1] + r),
          w,
          w,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          data
        );
        copies.push(Array.from(data));
        return copy.apply(this, args);
      };
      const frames = [];
      const frame = () => {
        const p = scene.snapshot().pieces.find((p) => p.id === id);
        at = camera
          .project(vm.camera, [p.x, p.y + d.FLAT_THICKNESS, p.z])
          .map((v) => Math.round(v * ratio));
        copies = [];
        scene.drawNow();
        frames.push({ copies, turning: scene.stats().turning });
      };
      if (!window.__realNow) {
        window.__realNow = performance.now.bind(performance);
      }
      let t = window.__realNow();
      performance.now = () => t;
      try {
        scene.setTimeScale(1);
        frame();
        if (transform) {
          await window.app.$store.dispatch("ui/SET_UI", [
            "boardTransform",
            transform,
          ]);
          for (let i = 0; i < 100 && !scene.stats().animating; i++) {
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          if (!scene.stats().animating) {
            throw new Error("nothing moved");
          }
          for (let i = 0; i < 1000 && scene.stats().animating; i++) {
            frame();
            t += step * 1000;
          }
          frame();
        }
      } finally {
        gl.copyTexSubImage2D = copy;
        performance.now = window.__realNow;
        delete window.__realNow;
      }
      return frames;
    },
    [coord, r, transform, step]
  );

// A stack count is never in High's frame copy: a glass stack's own count
// would show refracted under itself (a ghost), and the front pass's copy
// through a board turn has none, so the look round it would step at the
// turn's ends. The limit this costs: a count seen through glass from
// behind it is not shown through the glass at High.
test("High's frame copy holds no stack count, at rest or through a turn", async ({
  page,
}) => {
  // (four runs of frames, a read at every copy: software rendering takes
  // minutes)
  test.setTimeout(600000);
  await show(page, "classic", BEHIND_C2);
  await saveCopy(page, "classic", {
    player1flat: "#cfd8dc1a",
    player1special: "#cfd8dc1a",
    player1border: "#cfd8dc1a",
  });
  await sceneAtRest(page);
  const r = 12;
  try {
    await setUI(page, "centerStackCounts", true);
    // (the count on c2 shows, straight, over its glass)
    const seen = [];
    for (const on of [false, true]) {
      await setUI(page, "stackCounts", on);
      await sceneAtRest(page);
      seen.push(await seenOn(page, "c2", r));
    }
    const shows =
      seen[0].reduce((sum, v, i) => sum + Math.abs(seen[1][i] - v), 0) /
      seen[0].length;
    expect(shows, "the count shows").toBeGreaterThan(1.5);
    await atTier(page, "high");
    for (const transform of [null, [1, 0]]) {
      const runs = [];
      for (const on of [false, true]) {
        await setUI(page, "stackCounts", on);
        await sceneAtRest(page);
        runs.push(await copiesOn(page, { coord: "c2", r, transform }));
        await setUI(page, "boardTransform", [0, 0]);
        await sceneAtRest(page);
      }
      const [off, with_] = runs;
      const what = transform ? "through a turn" : "at rest";
      expect(with_.length, what).toBe(off.length);
      expect(
        off.some((f) => f.copies.length),
        `${what}: a copy is taken`
      ).toBe(true);
      if (transform) {
        expect(
          off.some((f) => f.turning && f.copies.length),
          `${what}: a copy is taken while it turns`
        ).toBe(true);
      }
      // The most any pixel of any copy differs with the counts shown
      let most = 0;
      off.forEach((f, i) => {
        expect(with_[i].copies.length, `${what}, frame ${i}`).toBe(
          f.copies.length
        );
        f.copies.forEach((pixels, c) =>
          pixels.forEach((v, k) => {
            most = Math.max(most, Math.abs(with_[i].copies[c][k] - v));
          })
        );
      });
      expect(most, `${what}: a count in the copy`).toBe(0);
    }
  } finally {
    await setUI(page, "stackCounts", false);
    await setUI(page, "centerStackCounts", false);
    await setUI(page, "boardTransform", [0, 0]);
  }
});

// A window whose 3D view draws at 1024 × 608 (the side panel takes 300 by
// 218): a multiple of 16 each way, so that High's frame copy needs no
// margin (glass.js copyMultiple); at the suite's 1280 × 800 it draws at
// 980 × 582, and the copy is 992 × 592, the frame in its corner.
const EVEN_VIEWPORT = { width: 1324, height: 826 };
// The drawing buffer's size, and whether High's frame copy with frost
// needs no margin (the size a multiple of copyMultiple's each way)
const evenMips = async (page) => {
  const [w, h] = await page.evaluate(() => {
    const gl = window.__vm.BoardScene.$el.getContext("webgl2");
    return [gl.drawingBufferWidth, gl.drawingBufferHeight];
  });
  const [W, H] = paddedSize(w, h);
  return { w, h, even: W === w && H === h };
};

// At rest, High's frost blurs what is behind more as frost grows: its
// sharpness against Medium's (which only whitens) the same at frost 0,
// falling with each step of frost, to well under it at frost 1. Measured
// where c3's edge shows through white's lifted flat (as the turn test
// below), at a drawing buffer a multiple of 16 each way and at the suite's
// 1280 × 800, which is not (odd, 582 px high): with the copy padded
// (glass.js copyMultiple), every renderer makes the same levels from both.
for (const [size, viewport] of [
  ["even", EVEN_VIEWPORT],
  ["odd", { width: 1280, height: 800 }],
]) {
  test(`High's frost blurs more as frost grows, at rest (${size} mips)`, async ({
    page,
  }) => {
    test.setTimeout(600000);
    await page.setViewportSize(viewport);
    await show(page, "classic", MIDDLE_C3, [0, 1]);
    expect((await evenMips(page)).even).toBe(size === "even");
    await saveCopy(page, "classic", {
      player1flat: "#cfd8dc1a",
      player1border: "#cfd8dc1a",
      board1: "#000000",
      board2: "#ffffff",
    });
    await page.evaluate(() =>
      window.app.$store.dispatch("game/SELECT_SQUARE", { square: "c3" })
    );
    await sceneAtRest(page);
    await page.evaluate(() =>
      window.__vm.BoardScene.scene.setTuning({
        glassShine: 0,
        stackStrength: 0,
      })
    );
    const frosts = [0, 0.25, 0.5, 0.75, 1];
    const sd = {};
    let offset = null;
    try {
      await atTier(page, "medium");
      await setMaterials(page, only("flat", { frost: 0 }));
      await sceneAtRest(page);
      const offsets = [0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1];
      const [{ spots }] = await watchTop(page, { offsets, half: 0.03 });
      offset =
        offsets[spots.reduce((a, b, i) => (b.sd > spots[a].sd ? i : a), 0)];
      for (const tier of ["medium", "high"]) {
        await atTier(page, tier);
        for (const frost of frosts) {
          await setMaterials(page, only("flat", { frost }));
          await sceneAtRest(page);
          const [
            {
              spots: [spot],
            },
          ] = await watchTop(page, {
            offsets: [offset],
            half: 0.03,
          });
          sd[`${tier} ${frost}`] = spot.sd;
        }
      }
    } finally {
      await page.evaluate(() => {
        window.__vm.BoardScene.scene.setTuning({});
        return window.app.$store.dispatch("game/CANCEL_MOVE");
      });
    }
    // High's sharpness over Medium's, at each frost
    const ratio = frosts.map((f) => sd[`high ${f}`] / sd[`medium ${f}`]);
    const all = `offset ${offset}; ${frosts
      .map(
        (f, i) =>
          `${f}: ${sd[`medium ${f}`].toFixed(1)}/${sd[`high ${f}`].toFixed(
            1
          )} (${ratio[i].toFixed(2)})`
      )
      .join(", ")}`;
    // the same unfrosted (the patch shows the copy unblurred)
    expect(Math.abs(ratio[0] - 1), all).toBeLessThan(0.05);
    // less sharp with every step of frost
    ratio.slice(1).forEach((r, i) => expect(r, all).toBeLessThan(ratio[i]));
    // and well blurred by half frost and full
    expect(ratio[2], all).toBeLessThan(0.85);
    expect(ratio[4], all).toBeLessThan(0.65);
  });
}

// Every white flat on a 5 × 5 board
const FULL_5 =
  '[Size "5"]\n[TPS "1,1,1,1,1/1,1,1,1,1/1,1,1,1,1/1,1,1,1,1/1,1,1,1,1 2 13"]';
// At High, heavy frost on glass at the top and right edges of the view
// blurs what is behind it without darkening it: the frame copy's margin
// (glass.js createFrameCopy) holds the frame's edge, not black. Glass flats
// over an even grey board, zoomed in so that they cross the view's top and
// right edges, at a drawing buffer (930 × 582) that is not a multiple of 16
// each way: the main canvas under the glass, within 8 px of each edge, at
// frost 1 against frost 0.
test("High's heavy frost at the view's top and right edges does not darken", async ({
  page,
}) => {
  test.setTimeout(360000);
  await page.setViewportSize({ width: 1230, height: 800 });
  await show(page, "classic", FULL_5, [0, 1]);
  await setUI(page, "board3DZoom", 3);
  await sceneAtRest(page);
  expect((await evenMips(page)).even).toBe(false);
  await saveCopy(page, "classic", {
    player1flat: "#cfd8dc1a",
    player1border: "#cfd8dc1a",
    board1: "#c0c0c0",
    board2: "#c0c0c0",
  });
  await atTier(page, "high");
  // The main canvas's luminance under the glass (the front canvas's alpha
  // over 0) within `n` px of the top edge, and of the right edge
  const edges = (n) =>
    page.evaluate((n) => {
      const vm = window.__vm.BoardScene;
      const gl = vm.$el.getContext("webgl2");
      const context = vm.front().getContext("2d");
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const read = () => {
        const data = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
        return data;
      };
      let f = null;
      const drawImage = context.drawImage;
      context.drawImage = function (...args) {
        f = read();
        return drawImage.apply(this, args);
      };
      let m = null;
      try {
        vm.scene.drawNow();
        m = read();
      } finally {
        context.drawImage = drawImage;
      }
      const top = [];
      const right = [];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          if (f[i + 3] === 0) continue;
          const lum = 0.2126 * m[i] + 0.7152 * m[i + 1] + 0.0722 * m[i + 2];
          // (GL rows: the top is the last)
          if (y >= h - n) top.push(lum);
          if (x >= w - n) right.push(lum);
        }
      }
      return { top, right };
    }, n);
  const found = {};
  for (const frost of [0, 1]) {
    await setMaterials(page, only("flat", { frost }));
    await sceneAtRest(page);
    found[frost] = await edges(8);
  }
  const mean = (values) =>
    values.reduce((sum, v) => sum + v, 0) / Math.max(1, values.length);
  for (const side of ["top", "right"]) {
    const [clear, frosted] = [found[0][side], found[1][side]];
    const what = `${side}: ${clear.length} px, ${mean(clear).toFixed(
      1
    )} unfrosted, ${mean(frosted).toFixed(1)} frosted`;
    expect(clear.length, what).toBeGreaterThan(200);
    expect(frosted.length, what).toBe(clear.length);
    // (each side checked, though the other fails)
    expect.soft(Math.abs(mean(frosted) - mean(clear)), what).toBeLessThan(2);
  }
});

// At High with frost, the frame copy's margin (glass.js createFrameCopy)
// holds this frame's own edge: each texel right of the frame its row's
// last pixel, each texel above it its column's top pixel, and the corner
// the frame's top-right pixel; not black, another row or column, or an
// earlier frame's. The copy read as frost's mipmaps are made from it
// (generateMipmap, the margin filled), as the edge test's view draws it at
// 930 × 582 (the copy 944 × 592), over a board of black and white squares
// that are then swapped: a margin from an earlier frame holds the other
// colour.
test("High's frame copy's margin holds this frame's edge", async ({ page }) => {
  await page.setViewportSize({ width: 1230, height: 800 });
  await show(page, "classic", FULL_5, [0, 1]);
  await setUI(page, "board3DZoom", 3);
  await sceneAtRest(page);
  const squares = (board1, board2) =>
    saveCopy(page, "classic", {
      player1flat: "#cfd8dc1a",
      player1border: "#cfd8dc1a",
      board1,
      board2,
    });
  await squares("#000000", "#ffffff");
  await atTier(page, "high");
  await setMaterials(page, only("flat", { frost: 1 }));
  await sceneAtRest(page);
  await squares("#ffffff", "#000000");
  // The frame copy's level 0, read as its mipmaps are made in a frame
  // drawn now, and the frame's and the copy's sizes. The frame copy is the
  // texture the whole frame is copied into from the drawing buffer
  // (createFrameCopy's copyTexSubImage2D of w × h at 0, 0); only its
  // generateMipmap is read, and how many of each there were is kept.
  const { w, h } = await evenMips(page);
  const copy = await page.evaluate(([W, H]) => {
    const vm = window.__vm.BoardScene;
    const gl = vm.$el.getContext("webgl2");
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    let texels = null;
    let frameCopy = null;
    const calls = { frameCopies: 0, mipmaps: 0, read: 0 };
    const copyTexSubImage2D = gl.copyTexSubImage2D;
    gl.copyTexSubImage2D = function (...args) {
      const [, level, xo, yo, x, y, width, height] = args;
      if (
        gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) === null &&
        [level, xo, yo, x, y].every((v) => v === 0) &&
        width === w &&
        height === h
      ) {
        frameCopy = gl.getParameter(gl.TEXTURE_BINDING_2D);
        calls.frameCopies++;
      }
      return copyTexSubImage2D.apply(this, args);
    };
    const generateMipmap = gl.generateMipmap;
    gl.generateMipmap = function (target) {
      calls.mipmaps++;
      const texture = gl.getParameter(gl.TEXTURE_BINDING_2D);
      if (!frameCopy || texture !== frameCopy) {
        return generateMipmap.call(this, target);
      }
      calls.read++;
      const read = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
      const framebuffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(
        gl.READ_FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        texture,
        0
      );
      texels = new Uint8Array(W * H * 4);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, texels);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
      gl.deleteFramebuffer(framebuffer);
      return generateMipmap.call(this, target);
    };
    try {
      vm.scene.drawNow();
    } finally {
      gl.generateMipmap = generateMipmap;
      gl.copyTexSubImage2D = copyTexSubImage2D;
    }
    const error = gl.getError();
    if (!texels) {
      return { error, calls };
    }
    // Each texel's luminance, and how many texels of the margin are not
    // the frame's edge they stand for
    const lum = (x, y) => {
      const i = (y * W + x) * 4;
      return (
        0.2126 * texels[i] + 0.7152 * texels[i + 1] + 0.0722 * texels[i + 2]
      );
    };
    const column = (x) => [...Array(h)].map((_, y) => lum(x, y));
    const row = (y) => [...Array(w)].map((_, x) => lum(x, y));
    const apart = (a, b) => Math.abs(a - b) > 1;
    let right = 0;
    let top = 0;
    let corner = 0;
    for (let x = w; x < W; x++) {
      for (let y = 0; y < h; y++) right += apart(lum(x, y), lum(w - 1, y));
    }
    for (let y = h; y < H; y++) {
      for (let x = 0; x < w; x++) top += apart(lum(x, y), lum(x, h - 1));
    }
    for (let x = w; x < W; x++) {
      for (let y = h; y < H; y++) {
        corner += apart(lum(x, y), lum(w - 1, h - 1));
      }
    }
    // (the edges dark and light along their length, and unlike the frame's
    // other side, so that a margin from the wrong row, column or frame
    // shows)
    const range = (values) => Math.max(...values) - Math.min(...values);
    const unlike = (a, b) => a.filter((v, i) => Math.abs(v - b[i]) > 50).length;
    return {
      error,
      calls,
      w,
      h,
      W,
      H,
      right,
      top,
      corner,
      rangeRight: range(column(w - 1)),
      rangeTop: range(row(h - 1)),
      unlikeRight: unlike(column(w - 1), column(0)),
      unlikeTop: unlike(row(h - 1), row(0)),
      corners: [lum(w - 1, h - 1), lum(0, h - 1), lum(w - 1, 0)],
    };
  }, paddedSize(w, h));
  const what = JSON.stringify(copy);
  expect(copy.error, what).toBe(0);
  // Three frame copies at rest (the front pass's before and after the
  // glass behind glass, then the main pass's, which is read last), each
  // with its mipmaps made once
  expect(copy.calls.frameCopies, what).toBe(3);
  expect(copy.calls.read, what).toBe(3);
  expect([copy.W > copy.w, copy.H > copy.h], what).toEqual([true, true]);
  expect(copy.rangeRight, what).toBeGreaterThan(100);
  expect(copy.rangeTop, what).toBeGreaterThan(100);
  expect(copy.unlikeRight, what).toBeGreaterThan(20);
  expect(copy.unlikeTop, what).toBeGreaterThan(20);
  const [corner, topLeft, bottomRight] = copy.corners;
  expect(Math.abs(corner - topLeft), what).toBeGreaterThan(50);
  expect(Math.abs(corner - bottomRight), what).toBeGreaterThan(50);
  expect([copy.right, copy.top, copy.corner], what).toEqual([0, 0, 0]);
});

// White's flats on c4, c3, a1 and e1, and its capstone in reserve
const FLATS_5 = '[Size "5"]\n[TPS "x5/x2,1,x2/x2,1,x2/x5/1,x3,1 1 4"]';
// At High, unfrosted glass is the same while the frame copy is padded: a
// frosted piece elsewhere (white's capstone, in reserve) turns mipmaps on,
// and at 1280 × 800's 980 × 582 the copy is padded to 992 × 592
// (glass.js copyMultiple), the frame in its corner. The flats' patches,
// sampled through uGlassUv, are then what they are with the capstone
// unfrosted (no mipmaps, no padding), to the last level: the main canvas
// under the flats' glass, away from the capstone, over a board of black
// and white squares, so that a sample a few px off shows.
test("High's unfrosted glass is unchanged while the frame copy is padded", async ({
  page,
}) => {
  await show(page, "classic", FLATS_5);
  expect((await evenMips(page)).even).toBe(false);
  await saveCopy(page, "classic", {
    player1flat: "#cfd8dc4d",
    player1special: "#cfd8dc4d",
    player1border: "#cfd8dc4d",
    board1: "#000000",
    board2: "#ffffff",
  });
  await atTier(page, "high");
  // The main canvas and the front canvas as drawn over it, kept in the
  // page as `key`; the copy's size, and the capstone's box on the canvas
  // (in the buffer's px, GL rows)
  const draw = (key) =>
    page.evaluate(async (key) => {
      const { camera, dimensions: d } = await window.app.$scene3d();
      const vm = window.__vm.BoardScene;
      const gl = vm.$el.getContext("webgl2");
      const context = vm.front().getContext("2d");
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const read = () => {
        const data = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
        return data;
      };
      let front = null;
      const drawImage = context.drawImage;
      context.drawImage = function (...args) {
        front = read();
        return drawImage.apply(this, args);
      };
      let main = null;
      try {
        vm.scene.drawNow();
        main = read();
      } finally {
        context.drawImage = drawImage;
      }
      const cap = vm.scene
        .snapshot()
        .pieces.find((p) => p.kind === "cap" && p.color === 1);
      const ratio = w / vm.$el.getBoundingClientRect().width;
      const half = d.FLAT_SIZE / 2;
      const corners = [];
      for (const dx of [-half, half]) {
        for (const dy of [0, d.CAP_HEIGHT]) {
          for (const dz of [-half, half]) {
            const [x, y] = camera.project(vm.camera, [
              cap.x + dx,
              cap.y + dy,
              cap.z + dz,
            ]);
            corners.push([x * ratio, h - y * ratio]);
          }
        }
      }
      window.__padTest = { ...window.__padTest, [key]: { main, front } };
      const xs = corners.map(([x]) => x);
      const ys = corners.map(([, y]) => y);
      return {
        w,
        h,
        bytes: vm.scene.stats().glass.copyBytes,
        cap: [
          Math.min(...xs),
          Math.min(...ys),
          Math.max(...xs),
          Math.max(...ys),
        ],
      };
    }, key);
  const capped = async (frost) => {
    const set = only("flat", { frost: 0 });
    set.players[1].cap = { frost };
    await setMaterials(page, set);
    await sceneAtRest(page);
    return draw(frost ? "padded" : "plain");
  };
  const plain = await capped(0);
  const padded = await capped(1);
  const { w, h } = plain;
  // Unpadded without frost, padded with it (to copyMultiple's 16): each of
  // the two copies' textures
  expect(plain.bytes).toBe(2 * 4 * w * h);
  const [W, H] = paddedSize(w, h);
  expect([W > w, H > h]).toEqual([true, true]);
  expect(padded.bytes).toBe(2 * Math.round((4 * W * H * 4) / 3));
  // Under the flats' glass, 4 px or more from the capstone's box
  const box = padded.cap.map((v, i) => v + (i < 2 ? -4 : 4));
  const { under, differ, most } = await page.evaluate(
    ([w, h, [x0, y0, x1, y1]]) => {
      const { plain, padded } = window.__padTest;
      delete window.__padTest;
      let under = 0;
      let differ = 0;
      let most = 0;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          if (plain.front[i + 3] === 0) continue;
          if (x >= x0 && x <= x1 && y >= y0 && y <= y1) continue;
          under++;
          let apart = 0;
          for (let c = 0; c < 3; c++) {
            apart = Math.max(
              apart,
              Math.abs(plain.main[i + c] - padded.main[i + c])
            );
          }
          if (apart) differ++;
          most = Math.max(most, apart);
        }
      }
      return { under, differ, most };
    },
    [w, h, box]
  );
  const what = `${under} px under the flats, ${differ} differ, by up to ${most}`;
  expect(under, what).toBeGreaterThan(5000);
  // (the sample's place is uv · w/W · W, not uv · w: rounding moves a few
  // pixels by a level, 1 of some 45 000 on one GPU, and a driver's 8-bit
  // weights might round more of them; a wrong uGlassUv, say (1, 1), moves
  // some 10 000 of them, by up to 27)
  expect(most, what).toBeLessThanOrEqual(1);
  expect(differ, what).toBeLessThanOrEqual(under / 100);
});

// At High, glass over the board shows it refracted and blurred by frost
// through a board turn or flip, as at rest: no step at the turn's ends
// beyond what the motion makes at Medium, and as blurred all through
test("High's glass keeps its look through a board turn and a flip", async ({
  page,
}) => {
  // (at a size a multiple of 16 each way, EVEN_VIEWPORT, as before the
  // frame copy was padded; four runs of frames, each read whole from both
  // passes: software rendering takes minutes; the step at the turn's ends
  // is asserted on every renderer: TURN_STEP)
  test.setTimeout(600000);
  await page.setViewportSize(EVEN_VIEWPORT);
  await show(page, "classic", MIDDLE_C3, [0, 1]);
  expect((await evenMips(page)).even).toBe(true);
  await saveCopy(page, "classic", {
    player1flat: "#cfd8dc1a",
    player1border: "#cfd8dc1a",
    board1: "#000000",
    board2: "#ffffff",
  });
  await setMaterials(page, only("flat", { frost: 1 }));
  // (in hand, lifted: the board seen through it from afar)
  await page.evaluate(() =>
    window.app.$store.dispatch("game/SELECT_SQUARE", { square: "c3" })
  );
  await sceneAtRest(page);
  await page.evaluate(() =>
    window.__vm.BoardScene.scene.setTuning({ glassShine: 0, stackStrength: 0 })
  );
  const half = 0.03;
  const found = {};
  let offset = null;
  try {
    await atTier(page, "medium");
    // Where on the far edge of its top c3's edge shows through it, sharpest
    // at Medium (clear of the count in hand on its middle)
    const offsets = [0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1];
    const [{ spots }] = await watchTop(page, { offsets, half });
    offset =
      offsets[spots.reduce((a, b, i) => (b.sd > spots[a].sd ? i : a), 0)];
    for (const tier of ["medium", "high"]) {
      await atTier(page, tier);
      for (const [name, transform] of [
        ["turn", [1, 0]],
        ["flip", [0, 1]],
      ]) {
        found[`${tier} ${name}`] = (
          await watchTop(page, { offsets: [offset], half, transform })
        ).map(({ spots: [spot], turning }) => ({ ...spot, turning }));
        await setUI(page, "boardTransform", [0, 0]);
        await sceneAtRest(page);
      }
    }
  } finally {
    await page.evaluate(() => {
      window.__vm.BoardScene.scene.setTuning({});
      return window.app.$store.dispatch("game/CANCEL_MOVE");
    });
    await setUI(page, "boardTransform", [0, 0]);
  }
  // The steps between frames: all of them, and those where the board
  // starts or stops turning
  const steps = (frames) =>
    frames.slice(1).map((f, i) => Math.abs(f.mean - frames[i].mean));
  const ends = (frames) =>
    frames
      .slice(1)
      .map((f, i) => (f.turning !== frames[i].turning ? i : -1))
      .filter((i) => i >= 0)
      .map((i) => steps(frames)[i]);
  for (const name of ["turn", "flip"]) {
    const medium = found[`medium ${name}`];
    const high = found[`high ${name}`];
    const all = `offset ${offset}; ${name}: ${["medium", "high"]
      .map(
        (tier) =>
          `${tier} ${found[`${tier} ${name}`]
            .map(
              (f) =>
                `${f.mean.toFixed(1)}/${f.sd.toFixed(1)}${f.turning ? "t" : ""}`
            )
            .join(" ")}`
      )
      .join("; ")}`;
    // No step where the board starts or stops turning larger than
    // Medium's there, give or take two levels
    const most = (values) => Math.max(0, ...values);
    expect(most(ends(high)), all).toBeLessThanOrEqual(most(ends(medium)) + 2);
    // A sanity bound on the whole run: Medium itself steps ~55 levels
    // mid-turn (the edge crossing the spot), so no single step says much
    // there; but all its steps added up, High's motion no more than
    // Medium's, give or take four levels
    const total = (values) => values.reduce((sum, v) => sum + v, 0);
    expect(most(steps(high)), all).toBeLessThanOrEqual(most(steps(medium)) + 2);
    expect(total(steps(high)), all).toBeLessThanOrEqual(
      total(steps(medium)) + 4
    );
    // and blurred all through: in the frames where Medium shows the edge
    // sharp, High less so, as at rest
    const blur = (frames, of) =>
      frames
        .map((f, i) => [f, medium[i]])
        .filter(([f, m]) => m && m.sd > 10 && of(f))
        .map(([f, m]) => f.sd / m.sd);
    const mean = (values) =>
      values.reduce((sum, v) => sum + v, 0) / Math.max(1, values.length);
    const atRest = blur(high, (f) => !f.turning);
    const turning = blur(high, (f) => f.turning);
    expect(atRest.length, all).toBeGreaterThan(0);
    expect(mean(atRest), all).toBeLessThan(0.75);
    if (name === "turn") {
      expect(turning.length, all).toBeGreaterThan(0);
    }
    if (turning.length) {
      expect(mean(turning), all).toBeLessThan(0.85);
    }
  }
});

// A turn that starts in the same call that makes the pieces' meshes anew
// (here, more pieces to hold: the meshes are made again, the see-through
// flats' sides with them) draws its first frames at High with those sides
// drawn again over the patches: no error, from three or from WebGL
test("a turn that brings new see-through sides draws without an error", async ({
  page,
}) => {
  await show(page, "classic", MIDDLE_C3, [0, 1]);
  await saveCopy(page, "classic", {
    player1flat: "#cfd8dc1a",
    player1border: "#cfd8dc1a",
  });
  await atTier(page, "high");
  const errors = [];
  const onError = (error) => errors.push(String(error));
  page.on("pageerror", onError);
  let result = null;
  try {
    result = await page.evaluate(async () => {
      const vm = window.__vm.BoardScene;
      const scene = vm.scene;
      const gl = vm.$el.getContext("webgl2");
      const setPieces = scene.setPieces;
      let made = false;
      scene.setPieces = function (pieces, pieceCounts, options) {
        if (options && options.turn && !made) {
          made = true;
          const more = JSON.parse(JSON.stringify(pieceCounts || {}));
          [1, 2].forEach((player) => {
            more[player] = more[player] || {};
            more[player].flat = (more[player].flat || 0) + 3;
          });
          pieceCounts = more;
        }
        return setPieces.call(this, pieces, pieceCounts, options);
      };
      const thrown = [];
      const glErrors = [];
      let turningFrames = 0;
      if (!window.__realNow) {
        window.__realNow = performance.now.bind(performance);
      }
      let t = window.__realNow();
      performance.now = () => t;
      const frame = () => {
        try {
          scene.drawNow();
        } catch (error) {
          thrown.push(String(error));
        }
        const code = gl.getError();
        if (code !== gl.NO_ERROR) {
          glErrors.push(code);
        }
        if (scene.stats().turning) {
          turningFrames++;
        }
      };
      try {
        gl.getError();
        await window.app.$store.dispatch("ui/SET_UI", [
          "boardTransform",
          [1, 0],
        ]);
        for (let i = 0; i < 100 && !scene.stats().animating; i++) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        for (let i = 0; i < 1000 && scene.stats().animating; i++) {
          frame();
          t += 1000 / 30;
        }
        frame();
      } finally {
        scene.setPieces = setPieces;
        performance.now = window.__realNow;
        delete window.__realNow;
      }
      return { made, thrown, glErrors, turningFrames };
    });
  } finally {
    page.off("pageerror", onError);
    await setUI(page, "boardTransform", [0, 0]);
    await sceneAtRest(page);
  }
  const what = JSON.stringify({ ...result, errors });
  expect(result.made, what).toBe(true);
  expect(result.turningFrames, what).toBeGreaterThan(0);
  expect(result.thrown, what).toEqual([]);
  expect(result.glErrors, what).toEqual([]);
  expect(errors, what).toEqual([]);
});

// The flat on d1, the top of its stack, the glass flat nearest the viewer
// at TILT: the room's reflection in it leaves its colour readable
test("the nearest glass flat keeps its colour", async ({ page }) => {
  await show(page, "classic");
  await saveCopy(page, "classic", GLASS_COLORS);
  for (const tier of ["medium", "high"]) {
    await atTier(page, tier);
    const spot = await page.evaluate(async () => {
      const { dimensions: d } = await window.app.$scene3d();
      const shot = window.__vm.BoardScene.scene.snapshot();
      const top = shot.pieces
        .filter((p) => p.square === "d1")
        .sort((a, b) => b.y - a.y)[0];
      return {
        color: top.color,
        square: shot.squares.find((q) => q.coord === "d1").color,
        spot: { x: top.x, y: top.y + d.FLAT_THICKNESS, z: top.z, half: 0.2 },
      };
    });
    const fill = GLASS_COLORS[`player${spot.color}flat`];
    const over = rgbOf(compositeColors(spot.square, fill));
    const [patch] = await patches3D(page, [{ ...spot.spot, grid: true }]);
    const distance = (a, b) =>
      Math.hypot(...[0, 1, 2].map((c) => toLinear(a[c]) - toLinear(b[c])));
    const message = `${tier}: ${patch.mean.map((v) =>
      v.toFixed(1)
    )}, fill over the square ${over}`;
    expect(distance(patch.mean, over), message).toBeLessThan(
      distance(patch.mean, [255, 255, 255])
    );
    // Its pixels near white: read as each pixel's channels (the grid's
    // luminance stands in for them: near white in every channel is a
    // luminance above 245)
    const lums = patch.grid.flat().filter((v) => v !== null);
    const white = lums.filter((l) => l > 245).length / lums.length;
    expect(
      white,
      `${message}, ${(white * 100).toFixed(1)}% white`
    ).toBeLessThan(0.2);
  }
});

// The shadow of a lone capstone on c3, 0.3 from its middle away from the
// key lamp (over the squares' middle), past its contact shade: how much it
// darkens the square there, and in what colour. Its glass is deep (alpha
// 0xcc): at 0x80 a see-through piece casts little of its shadow
// (materials.js SEE_THROUGH_SHADOW_POWER, so that the board seen through it
// from straight above is the 2D board's), and under VSM (to task 35) the
// shadow maps' test kept none of it there.
const DEEP = "#cfd8dccc";
test("shadows under glass are lighter, not tinted", async ({ page }) => {
  await show(page, "classic", '[Size "6"]');
  const spot = await page.evaluate(() => {
    const vm = window.__vm.BoardScene;
    const { x, z } = vm.scene.snapshot().squares.find((q) => q.coord === "c3");
    // (the lamps hang over the squares' middle, the room's origin)
    const length = Math.hypot(x, z);
    return {
      x: x + (x / length) * 0.3,
      y: 0,
      z: z + (z / length) * 0.3,
      half: 0.02,
    };
  });
  const read = async () => (await patches3D(page, [spot]))[0].mean;
  const lum = (rgb) =>
    0.2126 * toLinear(rgb[0]) +
    0.7152 * toLinear(rgb[1]) +
    0.0722 * toLinear(rgb[2]);
  const shade = {};
  for (const tier of ["low", "medium"]) {
    await atTier(page, tier);
    await setUI(page, "themeID", "classic");
    await loadPTN(page, '[Size "6"]');
    await sceneAtRest(page);
    const bare = await read();
    await loadPTN(page, LONE_CAP);
    await sceneAtRest(page);
    const opaque = await read();
    await saveCopy(page, "classic", { ...GLASS_COLORS, player1special: DEEP });
    const glass = await read();
    shade[tier] = {
      bare,
      opaque,
      glass,
      // How much each darkens the square, in linear light
      opaqueBy: lum(bare) - lum(opaque),
      glassBy: lum(bare) - lum(glass),
      // Its contact shade's darkness
      contact: (await snapshot(page)).shades[0].opacity,
    };
    // Not tinted: the square's colour, darker
    const k = lum(glass) / lum(bare);
    const untinted = bare.map((v) => toLevel(toLinear(v) * k));
    expect(
      apart(glass, untinted),
      `${tier}: shadow ${glass}, the square ${bare} darkened ${untinted}`
    ).toBeLessThanOrEqual(2);
  }
  const { low, medium } = shade;
  const message = JSON.stringify(shade);
  // The contact shade: as solid as the capstone is at Low, GLASS_SHADOW of
  // that at Medium
  expect(low.contact, message).toBeCloseTo(0xcc / 255, 3);
  expect(medium.contact / low.contact, message).toBeCloseTo(0.6, 3);
  // The cast shadow: there at both, and much lighter than the opaque
  // capstone's, as a share of it at each tier (the tiers' shadow maps
  // differ); no darker at Medium than at Low. (Under VSM its darkness was
  // not in proportion to how much of the capstone casts it, GLASS_SHADOW
  // less at Medium: 0.154 of the opaque capstone's at Low, 0.157 at
  // Medium. With PCF, the ordered dither and the sixth power (task 36) it
  // is nearer: the dither writes 4/16 at Low and 3/16 at Medium (0.8⁶ and
  // 0.6 × 0.8⁶ in sixteenths); over seven spots round this one 0.299 and
  // 0.199, at this spot alone 0.189 and 0.165.)
  expect(low.opaqueBy, "the opaque capstone's shadow").toBeGreaterThan(0);
  for (const tier of ["low", "medium"]) {
    const share = shade[tier].glassBy / shade[tier].opaqueBy;
    expect(share, `${tier}: ${message}`).toBeGreaterThan(0.05);
    expect(share, `${tier}: ${message}`).toBeLessThan(0.5);
  }
  expect(medium.glassBy / medium.opaqueBy, message).toBeLessThan(
    low.glassBy / low.opaqueBy + 0.02
  );
});

// (task 36 fix 2) A see-through piece casts its shadow in an ordered
// dither of the lamps' map texels (materials.js seeThroughShadowMaterial),
// which the shadow test's taps, at a Vogel disc's points, read unevenly by
// where a surface falls among the texels: a fixed stipple under glass that
// a moving piece's shadow slides over (task 36 fix 1, I6). Not fixed; this
// keeps it from growing unseen. A glass capstone (alpha 0xcc and 0x99) on a
// stack of five opaque flats on e5, its shadow beyond the stack's, lit by
// the key lamp alone; where the opaque capstone's shadow is whole (92% of
// its deepest or more), the share of it the glass one casts, pixel by
// pixel, in linear light: its spread from the 5th to the 95th percentile at
// each tier is no wider than measured at e57937ca (GLASS_SHADOW_SPREAD, each
// rounded up to the hundredth, and 0.01 more). Measured p5 to p95: 0xcc Low
// 0.184 to 0.313, Medium 0.128 to 0.230, High 0.126 to 0.264 (as fix 1
// measured them); 0x99 Low 0.023 to 0.092, Medium and High none cast.
const GLASS_SHADOW_SPREAD = {
  cc: { low: 0.14, medium: 0.12, high: 0.15 },
  99: { low: 0.08, medium: 0.01, high: 0.01 },
};
test("a glass piece's shadow stipples no more than it did", async ({
  page,
}) => {
  test.setTimeout(900000);
  await show(page, "classic", '[Size "6"]');
  await setUI(page, "unplayedPieces", false);
  await setUI(page, "board3DZoom", 2);
  const STACK = '[Size "6"]\n[TPS "x6/x4,22222,x/x6/x6/x6/x6 1 3"]';
  const CAPPED = '[Size "6"]\n[TPS "x6/x4,222221C,x/x6/x6/x6/x6 1 3"]';
  // Every pixel of the page, in linear light
  const frame = () =>
    page.evaluate(() => {
      const vm = window.__vm.BoardScene;
      vm.scene.readPixel(0, 0);
      const front = vm.front();
      const W = front.width;
      const H = front.height;
      const fore = front.getContext("2d").getImageData(0, 0, W, H).data;
      const gl = vm.$el.getContext("webgl2");
      const main = new Uint8Array(W * H * 4);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, main);
      const lin = (v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
      };
      const out = new Float32Array(W * H);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const k = (y * W + x) * 4;
          const m = ((H - 1 - y) * W + x) * 4;
          const a = fore[k + 3] / 255;
          const c = [0, 1, 2].map((i) =>
            lin(fore[k + i] * a + main[m + i] * (1 - a))
          );
          out[y * W + x] = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
        }
      }
      return Array.from(out);
    });
  const tune = async (values) => {
    await page.evaluate(
      (values) => window.__vm.BoardScene.scene.setTuning(values),
      values
    );
    await sceneAtRest(page);
  };
  const keyAlone = { contactStrength: 0, fillLamps: 0, ambient: 0 };
  const spreads = {};
  try {
    for (const tier of TIERS) {
      await setUI(page, "themeID", "classic");
      await atTier(page, tier);
      // (where the board shows with no piece drawn over it)
      await tune({ ...keyAlone, shadowStrength: 0 });
      await loadPTN(page, '[Size "6"]');
      await sceneAtRest(page);
      const empty = await frame();
      await loadPTN(page, CAPPED);
      await sceneAtRest(page);
      const plain = await frame();
      await tune(keyAlone);
      await loadPTN(page, STACK);
      await sceneAtRest(page);
      const bare = await frame();
      await loadPTN(page, CAPPED);
      await sceneAtRest(page);
      const opaque = await frame();
      const board = plain.map((v, i) => Math.abs(v - empty[i]) < 0.002);
      const depth = opaque.map((v, i) => bare[i] - v);
      const top = depth.reduce((a, d, i) => (board[i] ? Math.max(a, d) : a), 0);
      for (const alpha of Object.keys(GLASS_SHADOW_SPREAD)) {
        await saveCopy(page, "classic", {
          player1special: `#cfd8dc${alpha}`,
          player1border: `#cfd8dc${alpha}`,
        });
        const glass = await frame();
        const shares = glass
          .map((v, i) => (bare[i] - v) / depth[i])
          .filter((v, i) => board[i] && depth[i] > 0.92 * top)
          .sort((a, b) => a - b);
        const at = (q) => shares[Math.round(q * (shares.length - 1))];
        spreads[`${alpha} ${tier}`] = {
          pixels: shares.length,
          p5: Math.round(at(0.05) * 1000) / 1000,
          p95: Math.round(at(0.95) * 1000) / 1000,
        };
        await setUI(page, "themeID", "classic");
        await sceneAtRest(page);
      }
    }
  } finally {
    await page.evaluate(() => window.__vm.BoardScene.scene.setTuning({}));
  }
  const label = JSON.stringify(spreads);
  for (const alpha of Object.keys(GLASS_SHADOW_SPREAD)) {
    for (const tier of TIERS) {
      const { pixels, p5, p95 } = spreads[`${alpha} ${tier}`];
      expect(pixels, label).toBeGreaterThan(30);
      expect(p95 - p5, `${alpha} ${tier}: ${label}`).toBeLessThanOrEqual(
        GLASS_SHADOW_SPREAD[alpha][tier]
      );
    }
  }
});

test("glass lies over the interface at every tier", async ({ page }) => {
  await show(page, "classic", LONE_FLAT);
  for (const tier of TIERS) {
    await atTier(page, tier);
    await setUI(page, "themeID", "classic");
    await sceneAtRest(page);
    expect(await frontAlpha(page, "d3"), `${tier}: opaque`).toBeGreaterThan(0);
    await saveCopy(page, "classic", GLASS_COLORS);
    const alpha = await frontAlpha(page, "d3");
    expect(alpha, `${tier}: glass`).toBeGreaterThan(0);
    expect(alpha, `${tier}: glass, see-through`).toBeLessThan(255);
  }
});

// The user's case (2026-11-21): Bubbletron in the vertical layout on a
// phone, tilted back, a tall stack on the far row topped by a see-through
// capstone, which rises over the turn indicator. Where the capstone is over
// the indicator, the front canvas draws it, see-through: the page shows the
// indicator through the glass, tinted by it, not the indicator over it.
test("a glass capstone over the turn indicator lies over it, the indicator showing through", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setUI(page, "themeID", "bubbletron");
  // c6's five flats under white's capstone
  await loadPTN(page, '[Size "6"]\n[TPS "x2,121211C,x3/x6/x6/x6/x6/x6 1 6"]');
  await topView(page).enter3D();
  await expectFullQuality(page);
  await view(page, [0, 1]);
  // (white's capstone in black's colour, so that it tints white's bar)
  await saveCopy(page, "bubbletron", { player1special: "#50ffe199" });
  // The page's pixel at each CSS point
  const pagePixels = async (points) => {
    const out = [];
    for (const [x, y] of points) {
      const png = await page.screenshot({
        clip: { x: Math.floor(x), y: Math.floor(y), width: 1, height: 1 },
      });
      out.push(
        await page.evaluate(async (data) => {
          const image = new Image();
          image.src = "data:image/png;base64," + data;
          await image.decode();
          const canvas = document.createElement("canvas");
          canvas.width = image.width;
          canvas.height = image.height;
          const context = canvas.getContext("2d");
          context.drawImage(image, 0, 0);
          return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3));
        }, png.toString("base64"))
      );
    }
    return out;
  };
  for (const tier of TIERS) {
    await atTier(page, tier);
    // Up the middle of the capstone, at its side toward the camera: the
    // points over the indicator (inside its box by 2 px), as page points,
    // with the front canvas's alpha there
    const points = await page.evaluate(async () => {
      const { camera, dimensions: d } = await window.app.$scene3d();
      const vm = window.__vm.BoardScene;
      vm.scene.readPixel(0, 0);
      const cap = vm.scene
        .snapshot()
        .pieces.find((p) => p.square === "c6" && p.kind === "cap");
      const front = vm.front();
      const box = front.getBoundingClientRect();
      const ratio = front.width / box.width;
      const header = document
        .querySelector(".turn-indicator")
        .getBoundingClientRect();
      const towardZ = Math.sign(vm.camera.position[2] - cap.z) || 1;
      return Array.from({ length: 24 }, (_, i) =>
        camera.project(vm.camera, [
          cap.x,
          cap.y + ((i + 0.5) / 24) * d.CAP_HEIGHT,
          cap.z + towardZ * d.CAP_RADIUS * 0.9,
        ])
      )
        .map(([x, y]) => [x, y, box.left + x, box.top + y])
        .filter(
          ([, , px, py]) =>
            px > header.left + 2 &&
            px < header.right - 2 &&
            py > header.top + 2 &&
            py < header.bottom - 2
        )
        .map(([x, y, px, py]) => ({
          page: [px, py],
          alpha: front
            .getContext("2d")
            .getImageData(Math.floor(x * ratio), Math.floor(y * ratio), 1, 1)
            .data[3],
        }));
    });
    expect(points.length, `${tier}: points over it`).toBeGreaterThan(1);
    const alphas = points.map((p) => p.alpha);
    // In front everywhere; see-through but where an opaque part (the flat
    // under it, with its opaque border) lies behind it
    alphas.forEach((alpha) =>
      expect(alpha, `${tier}: ${alphas}`).toBeGreaterThan(0)
    );
    expect(
      alphas.filter((alpha) => alpha < 255).length,
      `${tier}: ${alphas}`
    ).toBeGreaterThanOrEqual(alphas.length / 2);
    // The page shows the glass over the indicator: it differs from the
    // indicator alone (the front canvas hidden) where the glass is
    const shown = await pagePixels(points.map((p) => p.page));
    await page.evaluate(
      () => (window.__vm.BoardScene.front().style.visibility = "hidden")
    );
    let under;
    try {
      under = await pagePixels(points.map((p) => p.page));
    } finally {
      await page.evaluate(
        () => (window.__vm.BoardScene.front().style.visibility = "")
      );
    }
    const tinted = shown.filter((rgb, i) => apart(rgb, under[i]) > 3).length;
    expect(
      tinted,
      `${tier}: shown ${JSON.stringify(shown)}, under ${JSON.stringify(under)}`
    ).toBe(shown.length);
  }
});

// High's patch lies exactly under the glass: the frame copy filled with
// magenta as it is taken (so the patch draws magenta wherever it lies), a
// row of pixels across the left edge of white's glass flat on d3, over the
// board, at rest and lifted in hand. At each pixel, how much of it the
// patch covers (the main canvas's way from the board, as Medium draws it
// there, to magenta) and whether the front canvas draws glass there: no
// pixel of the patch without glass (a refracted halo), none of glass
// without the patch (an unrefracted rim), but at the edge's one shared,
// antialiased pixel.
test("High's patch lies exactly under the glass", async ({ page }) => {
  await show(page, "classic", LONE_FLAT);
  await saveCopy(page, "classic", GLASS_COLORS);
  // The main canvas's pixels and the front canvas's alphas along the row
  // through the middle of d3's flat, from a little left of its left edge
  // to its middle; magenta: the frame copy filled with it
  const row = (magenta) =>
    page.evaluate(async (magenta) => {
      const { camera, dimensions: d } = await window.app.$scene3d();
      const vm = window.__vm.BoardScene;
      const flat = vm.scene.snapshot().pieces.find((p) => p.square === "d3");
      const front = vm.front();
      const ratio = front.width / front.getBoundingClientRect().width;
      const [cx, cy] = camera
        .project(vm.camera, [flat.x, flat.y + d.FLAT_THICKNESS / 2, flat.z])
        .map((v) => v * ratio);
      const [ex] = camera
        .project(vm.camera, [
          flat.x - d.FLAT_SIZE / 2,
          flat.y + d.FLAT_THICKNESS / 2,
          flat.z,
        ])
        .map((v) => v * ratio);
      const y = Math.floor(cy);
      const x0 = Math.floor(ex) - 12;
      const w = Math.floor(cx) - x0;
      const gl = vm.$el.getContext("webgl2");
      const copy = gl.copyTexSubImage2D;
      if (magenta) {
        gl.copyTexSubImage2D = function (...args) {
          copy.apply(this, args);
          const [target, level, xo, yo, , , cw, ch] = args;
          const fill = new Uint8Array(cw * ch * 4);
          for (let i = 0; i < fill.length; i += 4) {
            fill[i] = 255;
            fill[i + 2] = 255;
            fill[i + 3] = 255;
          }
          gl.texSubImage2D(
            target,
            level,
            xo,
            yo,
            cw,
            ch,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            fill
          );
        };
      }
      const main = new Uint8Array(w * 4);
      try {
        vm.scene.readPixel(0, 0);
        gl.readPixels(
          x0,
          gl.drawingBufferHeight - y - 1,
          w,
          1,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          main
        );
      } finally {
        delete gl.copyTexSubImage2D;
      }
      const alphas = Array.from(
        front.getContext("2d").getImageData(x0, y, w, 1).data
      ).filter((v, i) => i % 4 === 3);
      return {
        main: Array.from({ length: w }, (_, i) => [
          main[i * 4],
          main[i * 4 + 1],
          main[i * 4 + 2],
        ]),
        alphas,
      };
    }, magenta);
  for (const lifted of [false, true]) {
    if (lifted) {
      await page.evaluate(() =>
        window.app.$store.dispatch("game/SELECT_SQUARE", { square: "d3" })
      );
      await sceneAtRest(page);
    }
    try {
      await atTier(page, "medium");
      const board = (await row(false)).main;
      await atTier(page, "high");
      const { main, alphas } = await row(true);
      // How much of each pixel the patch covers: its green's way from the
      // board's to magenta's (0)
      const covered = main.map((rgb, i) =>
        Math.min(1, Math.max(0, 1 - rgb[1] / Math.max(1, board[i][1])))
      );
      const what = `${lifted ? "lifted" : "at rest"}: covered ${covered
        .map((c) => c.toFixed(2))
        .join(",")}; alphas ${alphas.join(",")}`;
      // The row crosses the edge: board, then glass
      expect(alphas[0], what).toBe(0);
      expect(alphas[alphas.length - 1], what).toBeGreaterThan(0);
      expect(covered[0], what).toBeLessThan(0.05);
      expect(covered[covered.length - 1], what).toBeGreaterThan(0.95);
      const odd = covered.filter(
        (c, i) => (alphas[i] > 0 && c < 0.5) || (alphas[i] === 0 && c > 0.05)
      ).length;
      expect(odd, what).toBeLessThanOrEqual(1);
    } finally {
      if (lifted) {
        await page.evaluate(() =>
          window.app.$store.dispatch("game/CANCEL_MOVE")
        );
      }
    }
  }
});

// An opaque piece behind glass shows through it: white's see-through flat
// on black's opaque flat on c3, the glass's top read at TILT, with the
// lower flat black and then white. Read from the front canvas alone (the
// opaque flat is in the main canvas too, which would show it through glass
// the front pass drew wrongly): there the glass's top, over the lower flat,
// is opaque, and it is the lower flat's colour that changes it.
test("an opaque piece behind glass shows through it at every tier", async ({
  page,
}) => {
  await show(
    page,
    "classic",
    '[Size "6"]\n[TPS "x6/x6/x6/x2,21,x3/x6/x6 1 3"]'
  );
  // The front canvas's pixels (unpremultiplied) over the glass's top,
  // inside its rounded edge: each one's alpha, and their mean colour
  const read = () =>
    page.evaluate(async () => {
      const { camera, dimensions: d } = await window.app.$scene3d();
      const vm = window.__vm.BoardScene;
      const top = vm.scene
        .snapshot()
        .pieces.filter((p) => p.square === "c3")
        .sort((a, b) => b.y - a.y)[0];
      vm.scene.readPixel(0, 0);
      const front = vm.front();
      const ratio = front.width / front.getBoundingClientRect().width;
      // (where the lower flat lies behind the glass's top as seen)
      const half = (d.FLAT_SIZE / 2 - d.FLAT_RADIUS) * 0.6;
      const context = front.getContext("2d");
      const alphas = [];
      const sum = [0, 0, 0];
      for (let i = 0; i <= 8; i++) {
        for (let j = 0; j <= 8; j++) {
          const [x, y] = camera.project(vm.camera, [
            top.x + (i / 4 - 1) * half,
            top.y + d.FLAT_THICKNESS,
            top.z + (j / 4 - 1) * half,
          ]);
          const data = context.getImageData(
            Math.floor(x * ratio),
            Math.floor(y * ratio),
            1,
            1
          ).data;
          alphas.push(data[3]);
          [0, 1, 2].forEach((c) => (sum[c] += data[c] / 81));
        }
      }
      return { alphas, mean: sum };
    });
  for (const tier of TIERS) {
    await atTier(page, tier);
    const found = [];
    for (const lower of ["#000000", "#ffffff"]) {
      await saveCopy(page, "classic", {
        player1flat: "#cfd8dc4d",
        player1border: "#cfd8dc4d",
        player2flat: lower,
        player2border: lower,
      });
      found.push(await read());
    }
    found.forEach(({ alphas }, i) =>
      expect(Math.min(...alphas), `${tier}, lower ${i}: ${alphas}`).toBe(255)
    );
    const lum = (rgb) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    expect(
      lum(found[1].mean) - lum(found[0].mean),
      `${tier}: on black ${found[0].mean}, on white ${found[1].mean}`
    ).toBeGreaterThan(60);
  }
});

// The turntable's view at `turn` ([azimuth, elevation]), at `zoom`
const turntable = async (page, turn, zoom) => {
  await page.evaluate(
    async ([turn, zoom]) => {
      const { dispatch } = window.app.$store;
      await dispatch("ui/SET_UI", ["board3DRotation", "turntable"]);
      window.__vm.Board.turntable = turn;
      await dispatch("ui/SET_UI", ["board3DTurntable", turn]);
      await dispatch("ui/SET_UI", ["board3DZoom", zoom]);
    },
    [turn, zoom]
  );
  await sceneAtRest(page);
};
// The front canvas's pixels (premultiplied, as the page composites them)
// at the points of the base of the piece on `coord` (its bottom face,
// `share` of the way to its sides), seen through the piece: each the pixel
// and its 8 neighbours
const basePixels = (page, coord, share) =>
  page.evaluate(
    async ([coord, share]) => {
      const { camera, dimensions: d } = await window.app.$scene3d();
      const vm = window.__vm.BoardScene;
      const piece = vm.scene
        .snapshot()
        .pieces.filter((p) => p.square === coord)
        .sort((a, b) => b.y - a.y)[0];
      const half =
        piece.kind === "cap"
          ? d.CAP_DIAMETER / 2 - d.CAP_FOOT
          : d.FLAT_SIZE / 2 - d.FLAT_RADIUS;
      vm.scene.readPixel(0, 0);
      const front = vm.front();
      const ratio = front.width / front.getBoundingClientRect().width;
      const context = front.getContext("2d");
      const pixels = [];
      for (let i = -4; i <= 4; i++) {
        for (let j = -4; j <= 4; j++) {
          const u = (i / 4) * share * half;
          const v = (j / 4) * share * half;
          if (piece.kind === "cap" && Math.hypot(u, v) > share * half) {
            continue;
          }
          const [x, y] = camera.project(vm.camera, [
            piece.x + u,
            piece.y,
            piece.z + v,
          ]);
          // (and its 8 neighbours after it)
          const data = context.getImageData(
            Math.floor(x * ratio) - 1,
            Math.floor(y * ratio) - 1,
            3,
            3
          ).data;
          const at = (k) => {
            const [r, g, b, a] = data.slice(k * 4, k * 4 + 4);
            return [r, g, b].map((c) => (c * a) / 255).concat(a);
          };
          pixels.push([4, 0, 1, 2, 3, 5, 6, 7, 8].map(at));
        }
      }
      return pixels;
    },
    [coord, share]
  );

// A glass piece standing on the board, or on a flat, draws nothing that
// lies in the plane it stands on, where depth can't tell which is nearer
// (on a GPU they fight, striping the piece's base as the view moves): the
// points of its base, seen through it, keep their colour as the view turns
// by a hair (but as their neighbours differ: the move shifts them by a
// fraction of a pixel). A glass capstone on the board (c3), one on an
// opaque flat (d3), and a glass flat on the board (e3), at every tier,
// close up and from low down.
test("a glass piece's base does not flicker as the view moves", async ({
  page,
}) => {
  await show(
    page,
    "classic",
    '[Size "6"]\n[TPS "x6/x6/x6/x2,1C,12C,2,x/x6/x6 1 4"]'
  );
  await saveCopy(page, "classic", {
    ...GLASS_COLORS,
    player1flat: "#cfd8dc",
    player2flat: "#546e7a80",
  });
  for (const tier of TIERS) {
    await atTier(page, tier);
    for (const [azimuth, elevation] of [
      [0, 45],
      [0, 70],
    ]) {
      const seen = [];
      for (const turn of [
        [azimuth, elevation],
        [azimuth + 0.05, elevation + 0.05],
      ]) {
        await turntable(page, turn, 2.6);
        seen.push({
          c3: await basePixels(page, "c3", 0.6),
          d3: await basePixels(page, "d3", 0.6),
          e3: await basePixels(page, "e3", 0.6),
        });
      }
      for (const coord of ["c3", "d3", "e3"]) {
        // How much each pixel changed beyond what the view's move (a
        // fraction of a pixel) explains: more than it differs from its
        // neighbours
        const apart4 = (a, b) =>
          Math.max(...a.map((c, k) => Math.abs(c - b[k])));
        const moved = seen[0][coord].map(([pixel, ...around], i) =>
          Math.round(
            apart4(pixel, seen[1][coord][i][0]) -
              Math.max(...around.map((other) => apart4(pixel, other)))
          )
        );
        const what = `${tier} at ${elevation}°, ${coord}: ${moved.join(",")}`;
        expect(Math.max(...moved), what).toBeLessThanOrEqual(8);
      }
    }
  }
});

// Solid glass hides what is behind it as deep as the glass the eye looks
// through: a glass capstone (c3, alone) hides more through its middle,
// where the eye looks through its whole width, than near its sides, where
// it looks through a sliver (a thin shell would hide more there). Read from
// the front canvas's alpha (how much of what is behind it the glass hides)
// along the row through the middle of its side, at Medium and High, close
// up and from low down: at its middle, and a fifth of its width in from
// each side.
test("a glass capstone hides more through its middle than near its sides", async ({
  page,
}) => {
  await show(page, "classic", LONE_CAP);
  await saveCopy(page, "classic", GLASS_COLORS);
  const row = () =>
    page.evaluate(async () => {
      const { camera, dimensions: d } = await window.app.$scene3d();
      const vm = window.__vm.BoardScene;
      const cap = vm.scene.snapshot().pieces.find((p) => p.square === "c3");
      vm.scene.readPixel(0, 0);
      const front = vm.front();
      const ratio = front.width / front.getBoundingClientRect().width;
      const [x, y] = camera
        .project(vm.camera, [cap.x, cap.y + d.CAP_HEIGHT / 2, cap.z])
        .map((v) => Math.floor(v * ratio));
      return Array.from(
        front.getContext("2d").getImageData(0, y, front.width, 1).data
      )
        .filter((v, i) => i % 4 === 3)
        .map((alpha, i) => ({ alpha, i }))
        .filter(({ i }) => Math.abs(i - x) < front.width / 8);
    });
  for (const tier of ["medium", "high"]) {
    await atTier(page, tier);
    for (const elevation of [45, 70]) {
      await turntable(page, [0, elevation], 2.6);
      const shown = (await row()).filter(({ alpha }) => alpha > 0);
      const left = shown[0].i;
      const right = shown[shown.length - 1].i;
      const at = (share) =>
        shown.find(({ i }) => i === Math.round(left + share * (right - left)))
          .alpha;
      const middle = at(0.5);
      const sides = [at(0.2), at(0.8)];
      const what = `${tier} at ${elevation}°: middle ${middle}, sides ${sides}`;
      sides.forEach((side) =>
        expect(middle - side, what).toBeGreaterThanOrEqual(8)
      );
    }
  }
});

// What is behind glass is seen once, bent: a black stack of three flats
// (c4) behind a glass capstone (c3), from low down, at High. Along the row
// through the stack's lowest flat, inside the capstone, the page's pixels
// (the front canvas over the main one) show the stack's left side as one
// edge, moved by the glass from where it lies, and no edge where it lies
// (the stack drawn straight over its bent copy, the doubling).
test("a piece behind a glass capstone is seen once, bent", async ({ page }) => {
  await show(
    page,
    "classic",
    '[Size "6"]\n[TPS "x6/x6/x2,222,x3/x2,1C,x3/x6/x6 1 10"]'
  );
  await saveCopy(page, "classic", {
    player1special: "#cfd8dc80",
    player2flat: "#000000",
    player2special: "#000000",
    player2border: "#000000",
  });
  await atTier(page, "high");
  await turntable(page, [0, 70], 2.6);
  const { profile, left, from } = await page.evaluate(async () => {
    const { camera, dimensions: d } = await window.app.$scene3d();
    const vm = window.__vm.BoardScene;
    const pieces = vm.scene.snapshot().pieces;
    const cap = pieces.find((p) => p.square === "c3");
    const stack = pieces
      .filter((p) => p.square === "c4")
      .sort((a, b) => a.y - b.y)[0];
    const front = vm.front();
    const ratio = front.width / front.getBoundingClientRect().width;
    const at = (point) =>
      camera.project(vm.camera, point).map((v) => v * ratio);
    // The stack's left side where it lies, at its lowest flat's middle
    const y = stack.y + d.FLAT_THICKNESS / 2;
    const h = d.FLAT_SIZE / 2;
    const corners = [
      [-h, -h],
      [-h, h],
      [h, -h],
      [h, h],
    ].map(([u, v]) => at([stack.x + u, y, stack.z + v]));
    const left = Math.min(...corners.map(([x]) => x));
    const row = Math.round(
      corners.reduce((sum, [, cy]) => sum + cy, 0) / corners.length
    );
    // The capstone across that row, a little inside its sides
    const r = d.CAP_DIAMETER / 2;
    const middle = at([cap.x, d.CAP_HEIGHT / 2, cap.z])[0];
    const half = Math.abs(at([cap.x + r, d.CAP_HEIGHT / 2, cap.z])[0] - middle);
    const from = Math.ceil(middle - 0.8 * half);
    const to = Math.floor(middle + 0.8 * half);
    vm.scene.readPixel(0, 0);
    const shown = front
      .getContext("2d")
      .getImageData(from, row, to - from, 1).data;
    const gl = vm.$el.getContext("webgl2");
    const main = new Uint8Array((to - from) * 4);
    gl.readPixels(
      from,
      gl.drawingBufferHeight - row - 1,
      to - from,
      1,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      main
    );
    // Each pixel as the page shows it, its luminance
    const profile = Array.from({ length: to - from }, (_, i) => {
      const a = shown[i * 4 + 3] / 255;
      const rgb = [0, 1, 2].map(
        (c) => shown[i * 4 + c] * a + main[i * 4 + c] * (1 - a)
      );
      return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    });
    return { profile, left, from };
  });
  // The steps across 4 pixels, and where they are steep: edges
  const step = (i) => Math.abs(profile[i + 2] - profile[i - 2]);
  const edges = [];
  for (let i = 2; i < profile.length - 2; i++) {
    if (step(i) >= 24 && step(i) >= step(i - 1) && step(i) >= step(i + 1)) {
      edges.push(from + i);
    }
  }
  const lies = Math.round(left);
  const what = `the stack's side lies at ${lies}, edges at ${edges}; ${profile
    .map((v) => v.toFixed(0))
    .join(",")}`;
  expect(lies, `${what}: its side behind the capstone`).toBeGreaterThan(
    from + 4
  );
  expect(lies, `${what}: its side behind the capstone`).toBeLessThan(
    from + profile.length - 4
  );
  expect(
    edges.filter((x) => Math.abs(x - lies) <= 2),
    `${what}: no edge where it lies`
  ).toEqual([]);
  expect(
    edges.filter((x) => Math.abs(x - lies) > 2).length,
    `${what}: one edge, where the glass bends it`
  ).toBe(1);
});

// Classic with black's pieces glass and white's black
const BLACK_AND_GLASS = {
  player1flat: "#000000",
  player1special: "#000000",
  player1border: "#000000",
  player2flat: "#546e7a80",
  player2special: "#546e7a80",
};
// The pixels of both canvases inside `box` ([x0, y0, x1, y1] in the front
// canvas's pixels): { front (RGBA, not premultiplied), main (RGB), w }
const canvases = (page, box) =>
  page.evaluate((box) => {
    const vm = window.__vm.BoardScene;
    vm.scene.readPixel(0, 0);
    const front = vm.front();
    const [x0, y0, x1, y1] = box.map(Math.round);
    const w = x1 - x0;
    const h = y1 - y0;
    const shown = front.getContext("2d").getImageData(x0, y0, w, h).data;
    const gl = vm.$el.getContext("webgl2");
    const main = new Uint8Array(w * h * 4);
    gl.readPixels(
      x0,
      gl.drawingBufferHeight - y1,
      w,
      h,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      main
    );
    // (the main canvas's rows bottom up, as the front's top down)
    const rows = [...Array(h)].map((_, j) =>
      [...Array(w)].map((_, i) => {
        const f = (j * w + i) * 4;
        const m = ((h - 1 - j) * w + i) * 4;
        return {
          front: [shown[f], shown[f + 1], shown[f + 2], shown[f + 3]],
          main: [main[m], main[m + 1], main[m + 2]],
        };
      })
    );
    return rows.flat();
  }, box);
// The box round the pieces on `coords`, in the front canvas's pixels, up
// to `top` squares above each (a capstone's height unless given)
const boxAround = (page, coords, top = null) =>
  page.evaluate(
    async ([coords, top]) => {
      const { camera, dimensions: d } = await window.app.$scene3d();
      const vm = window.__vm.BoardScene;
      const front = vm.front();
      const ratio = front.width / front.getBoundingClientRect().width;
      const points = vm.scene
        .snapshot()
        .pieces.filter((p) => coords.includes(p.square))
        .flatMap((p) =>
          [-0.3, 0.3].flatMap((u) =>
            [-0.3, 0.3].flatMap((v) =>
              [0, top === null ? d.CAP_HEIGHT : top].map((y) =>
                camera
                  .project(vm.camera, [p.x + u, p.y + y, p.z + v])
                  .map((c) => c * ratio)
              )
            )
          )
        );
      const xs = points.map(([x]) => x);
      const ys = points.map(([, y]) => y);
      return [
        Math.max(0, Math.min(...xs)),
        Math.max(0, Math.min(...ys)),
        Math.min(front.width, Math.max(...xs)),
        Math.min(front.height, Math.max(...ys)),
      ];
    },
    [coords, top]
  );
// Where glass pieces overlap on the screen, each pass shows through them
// what the nearest of them bends, so that the page (the front canvas over
// the main one) shows each thing behind once. Every frame copy filled with
// a pattern of its texels' places (red and green: stripes 4 texels wide
// across x and y), the glass all but clear: where the main canvas shows a patch (blue 0), the
// front canvas shows the same place of the pattern, from the same piece's
// patch. Two glass stacks on c2 and c3, one in front of the other from
// either side (so that the nearer is drawn first in its mesh from one of
// them), at High.
test("both passes bend what is behind glass by the nearest glass piece", async ({
  page,
}) => {
  await show(page, "classic", '[Size "6"]');
  await saveCopy(page, "classic", {
    ...BLACK_AND_GLASS,
    player2flat: "#546e7a08",
    player2special: "#546e7a08",
    player2border: "#546e7a08",
  });
  await atTier(page, "high");
  await loadPTN(
    page,
    '[Size "6"]\n[TPS "x6/x6/x6/x2,222,x3/x2,222,x3/x6 1 10"]'
  );
  for (const [azimuth, elevation] of [
    [0, 60],
    [0, 70],
    [180, 70],
  ]) {
    await turntable(page, [azimuth, elevation], 2.6);
    const box = await boxAround(page, ["c2", "c3"]);
    await page.evaluate(() => {
      const gl = window.__vm.BoardScene.$el.getContext("webgl2");
      const copy = gl.copyTexSubImage2D;
      gl.copyTexSubImage2D = function (...args) {
        copy.apply(this, args);
        const [target, level, xo, yo, , , w, h] = args;
        const fill = new Uint8Array(w * h * 4);
        for (let j = 0; j < h; j++) {
          for (let i = 0; i < w; i++) {
            const k = (j * w + i) * 4;
            fill[k] = (xo + i) & 4 ? 255 : 0;
            fill[k + 1] = (yo + j) & 4 ? 255 : 0;
            fill[k + 3] = 255;
          }
        }
        gl.texSubImage2D(
          target,
          level,
          xo,
          yo,
          w,
          h,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          fill
        );
      };
    });
    let pixels;
    try {
      pixels = await canvases(page, box);
    } finally {
      await page.evaluate(() => {
        const gl = window.__vm.BoardScene.$el.getContext("webgl2");
        delete gl.copyTexSubImage2D;
      });
    }
    // (a patch's pixel, not between the pattern's stripes)
    const clear = (v) => v < 64 || v > 192;
    const patch = pixels.filter(
      ({ main }) => main[2] === 0 && clear(main[0]) && clear(main[1])
    );
    // (a front channel read over the glass's own shine, as grey as its
    // blue, which the pattern has none of)
    const on = (c, b) => (c - b) * 2 > 255 - b;
    const odd = patch.filter(
      ({ front, main }) =>
        on(front[0], front[2]) !== main[0] > 128 ||
        on(front[1], front[2]) !== main[1] > 128
    ).length;
    const what = `at ${azimuth}°, ${elevation}°: ${odd} of ${patch.length} patch pixels differ`;
    expect(patch.length, what).toBeGreaterThan(1000);
    expect(odd, what).toBeLessThanOrEqual(0.02 * patch.length);
  }
});

// Every frame copy filled, as it is taken, with a pattern of its texels'
// places (red and green: stripes 4 texels wide across x and y), till
// plainCopies
const patternCopies = (page) =>
  page.evaluate(() => {
    const gl = window.__vm.BoardScene.$el.getContext("webgl2");
    const copy = gl.copyTexSubImage2D;
    gl.copyTexSubImage2D = function (...args) {
      copy.apply(this, args);
      const [target, level, xo, yo, , , w, h] = args;
      const fill = new Uint8Array(w * h * 4);
      for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
          const k = (j * w + i) * 4;
          fill[k] = (xo + i) & 4 ? 255 : 0;
          fill[k + 1] = (yo + j) & 4 ? 255 : 0;
          fill[k + 3] = 255;
        }
      }
      gl.texSubImage2D(
        target,
        level,
        xo,
        yo,
        w,
        h,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        fill
      );
    };
  });
const plainCopies = (page) =>
  page.evaluate(() => {
    const gl = window.__vm.BoardScene.$el.getContext("webgl2");
    delete gl.copyTexSubImage2D;
  });
// A glass piece behind another on the screen is seen through it: over the
// pixels of a glass capstone on c2 (as it shows alone), the front canvas
// hides more of what is behind it with a glass stack behind it (c3) than
// without; at Medium unbent, at High bent: with every frame copy a
// pattern, where the stack shows through the capstone the pattern shows
// there, not the stack drawn straight.
test("glass behind glass is seen through it", async ({ page }) => {
  await show(page, "classic", '[Size "6"]');
  await saveCopy(page, "classic", BLACK_AND_GLASS);
  // The front canvas's alphas round the capstone, with `tps`
  const alphas = async (tps) => {
    await loadPTN(page, `[Size "6"]\n[TPS "${tps}"]`);
    await turntable(page, [0, 66], 2.6);
    const box = await boxAround(page, ["c2"]);
    return (await canvases(page, box)).map(({ front }) => front[3]);
  };
  for (const tier of ["medium", "high"]) {
    await atTier(page, tier);
    const alone = await alphas("x6/x6/x6/x6/x2,2C,x3/x6 1 10");
    const behind = await alphas("x6/x6/x6/x2,22,x3/x2,2C,x3/x6 1 10");
    // (the capstone's own pixels: glass, not over its edge)
    const cap = alone
      .map((alpha, i) => (alpha > 0 && alpha < 250 ? i : -1))
      .filter((i) => i >= 0);
    const sum = (list) => cap.reduce((total, i) => total + list[i], 0) / 255;
    const what = `${tier}: over ${
      cap.length
    } pixels of the capstone, cover ${sum(alone).toFixed(0)} alone, ${sum(
      behind
    ).toFixed(0)} with a stack behind`;
    expect(sum(behind) - sum(alone), what).toBeGreaterThan(0.05 * sum(alone));
    if (tier === "high") {
      // (the capstone's pixels the stack shows through)
      const through = cap.filter((i) => Math.abs(behind[i] - alone[i]) > 8);
      const box = await boxAround(page, ["c2"]);
      await patternCopies(page);
      let pixels;
      try {
        pixels = await canvases(page, box);
      } finally {
        await plainCopies(page);
      }
      // (the pattern's red, green, yellow or black, under the capstone's
      // grey; the stack's own colour is bluer)
      const bent = through.filter((i) => {
        const [r, g, b] = pixels[i].front;
        return Math.max(r, g) > b + 30 || r + g + b < 120;
      }).length;
      expect(
        bent,
        `${what}; the pattern on ${bent} of the ${through.length} the stack shows through`
      ).toBeGreaterThanOrEqual(0.8 * through.length);
    }
  }
});

// (task 39) Craig's "Backlit 2" (2026-12-03): see-through flats, capstones
// and borders, opaque edges (its Wall colours), stone on Everything with
// frost 0.1, a metal flat edge, Painted borders and frame
const BACKLIT_2 = {
  id: "glass-test-backlit-2",
  boardStyle: "grid2",
  boardChecker: false,
  vars: { "piece-border-width": 2, "rings-opacity": 0.25 },
  colors: {
    primary: "#6a3582",
    secondary: "#777777cc",
    ui: "#888888",
    accent: "#cacaca",
    panel: "#b8b8b8cc",
    board1: "#888888",
    board2: "#777777",
    board3: "#999999",
    player1: "#eeeeee",
    player1road: "#ffffff",
    player1flat: "#99999988",
    player1special: "#99999980",
    player1border: "#ffffff88",
    player2: "#444444",
    player2road: "#000000",
    player2flat: "#77777788",
    player2special: "#77777780",
    player2border: "#00000088",
    textLight: "#fafafacd",
    textDark: "#212121cd",
    umbra: "#00000022",
    ring1: "#ffffff44",
    ring2: "#ffffff88",
    ring3: "#ffffffcc",
    ring4: "#ffffffff",
    player1wall: "#999999",
    player2wall: "#777777",
  },
  fromCenter: false,
  rings: 0,
  name: "Backlit 2",
  materials: {
    all: {
      texture: "stone",
      uniqueness: 1,
      roughness: 0.3,
      sheen: 0.1,
      clearcoat: 0,
      bump: 0.5,
      frost: 0.1,
      border: "ring",
    },
    players: {
      1: {
        flat: null,
        flatEdge: {
          texture: "metal",
          pattern: 0,
          scale: 1,
          uniqueness: 0.3,
          roughness: 0.5,
          sheen: 0.6,
          clearcoat: 0.25,
          bump: 0.05,
          frost: 0,
          scaleY: 1,
          scaleZ: 0,
          layout: "alternating",
          angle: 0,
          rings: 0,
          ringAngle: 0,
          border: "ring",
        },
        flatBorder: {
          texture: "none",
          pattern: 0.5,
          scale: 0.5,
          uniqueness: 0.5,
          roughness: 0.5,
          sheen: 0,
          clearcoat: 0,
          bump: 0.5,
          frost: 0,
          scaleY: null,
          scaleZ: null,
          layout: "alternating",
          angle: 0,
          rings: 0,
          ringAngle: 0,
          border: "ring",
        },
        cap: null,
        capBorder: {
          texture: "none",
          pattern: 0.5,
          scale: 0.5,
          uniqueness: 0.5,
          roughness: 0.5,
          sheen: 0,
          clearcoat: 0,
          bump: 0.5,
          frost: 0,
          scaleY: null,
          scaleZ: null,
          layout: "alternating",
          angle: 0,
          rings: 0,
          ringAngle: 0,
          border: "ring",
        },
      },
      2: {
        flat: null,
        flatEdge: null,
        flatBorder: null,
        cap: null,
        capBorder: null,
      },
      sync: true,
    },
    board: {
      texture: "stone",
      pattern: 0.25,
      scale: 0.5,
      uniqueness: 0.5,
      roughness: 0.2,
      sheen: 0,
      clearcoat: 0,
      bump: 0,
      frost: 0,
      scaleY: null,
      scaleZ: null,
      layout: "each",
      angle: 0,
      rings: 0,
      ringAngle: 0,
      border: "ring",
    },
    board1: null,
    board2: null,
    panel: null,
    frame: {
      texture: "none",
      pattern: 0.5,
      scale: 0.5,
      uniqueness: 0.5,
      roughness: 0.5,
      sheen: 0.2,
      clearcoat: 0,
      bump: 0.5,
      frost: 0,
      scaleY: null,
      scaleZ: null,
      layout: "seamless",
      angle: 0,
      rings: 0,
      ringAngle: 0,
      border: "ring",
    },
  },
};
// What is behind glass is seen only bent, never also straight: a glass
// flat (c3) and capstone (d3) of BACKLIT_2 with glass walls behind them
// (c4, d4), whose edges are opaque, at High, from low down. Every frame
// copy filled with a pattern of its texels' places (as "both passes bend
// what is behind glass" does), the patches show the pattern whatever lies
// behind: so inside the patches the page (the front canvas over the main
// one) is the same with the walls behind as without them, where anything
// of the walls drawn straight over a patch (their opaque sides, which no
// copy held) would show.
test("what is behind glass is seen only bent, on a theme with opaque edges", async ({
  page,
}) => {
  await show(page, "classic", '[Size "6"]');
  await setUI(page, "unplayedPieces", false);
  await saveTheme(page, BACKLIT_2);
  await atTier(page, "high");
  const without = "x6/x6/x6/x2,1,1C,x2/x6/x6 1 3";
  const behind = "x6/x6/x2,2S,1S,x2/x2,1,1C,x2/x6/x6 1 5";
  for (const elevation of [60, 70, 80]) {
    const seen = {};
    let box;
    for (const tps of [without, behind]) {
      await loadPTN(page, `[Size "6"]\n[TPS "${tps}"]`);
      await turntable(page, [0, elevation], 2.6);
      box = box || (await boxAround(page, ["c3", "d3"]));
      await patternCopies(page);
      try {
        seen[tps] = await canvases(page, box);
      } finally {
        await plainCopies(page);
      }
    }
    // (the page's pixel, and whether the main canvas shows a patch there:
    // the pattern, which has no blue)
    const shown = ({ front, main }) =>
      [0, 1, 2].map(
        (c) => (front[c] * front[3]) / 255 + main[c] * (1 - front[3] / 255)
      );
    const patch = seen[without]
      .map(({ main }, i) => (main[2] === 0 ? i : -1))
      .filter((i) => i >= 0);
    const straight = patch.filter(
      (i) => apart(shown(seen[without][i]), shown(seen[behind][i])) > 24
    ).length;
    const what = `at ${elevation}°: ${straight} of ${patch.length} patch pixels change with the walls behind`;
    expect(patch.length, what).toBeGreaterThan(1000);
    expect(straight, what).toBeLessThanOrEqual(0.002 * patch.length);
  }
});

// A glass piece shows its own far side through itself: the far side of
// its border (a capstone's far rim, the far edges of a flat, a wall's far
// face's ring), as a solid block of glass would. A lone glass capstone, a
// flat and a wall whose border is black, then as its fill (no border to
// see), close up, from 45° and from low down: the page's pixels round it
// that differ between the two at Medium and at High (outside those that
// differ at Low, which draws no far side: its near border, a pixel
// round), are its far side's border seen through it. At High, bent: the
// rays through a capstone's top go down through its base, and its far rim
// shows only along its outline's far edge, so far fewer pixels of a
// capstone's (its base's band, 0.013 squares high, all but lies under
// where the far side starts).
const LONE_WALL = '[Size "6"]\n[TPS "x6/x6/x6/x2,1S,x3/x6/x6 1 3"]';
// How many pixels the far side must change, by kind, tier and elevation: 70%
// of what it measures (GPU, fix round 5), counted where the page differs
// by more than `by` levels of luminance between the two borders: by 24,
// where a whole band differs from nothing and the soft edges of a band cut
// out (hairlines, as before fix round 4) hardly do; but a capstone's at
// High, which is faint (seen bent, through the patch), by 8.
// Measured, whole and (the border's band cut out again) its soft edges
// alone: a capstone at Medium 272 and 753 (90 and 57), at High 52 and 67
// (0 and 25); a flat at Medium 751 and 872 (152 and 136), at High 475 and
// 495 (17 and 28); a wall at Medium 713 and 1374 (66 and 121), at High 470
// and 515 (10 and 4).
const FAR_SIDE_SHOWS = {
  cap: {
    medium: { by: 24, 45: 190, 72: 525 },
    high: { by: 8, 45: 36, 72: 47 },
  },
  flat: {
    medium: { by: 24, 45: 525, 72: 610 },
    high: { by: 24, 45: 330, 72: 345 },
  },
  wall: {
    medium: { by: 24, 45: 500, 72: 960 },
    high: { by: 24, 45: 330, 72: 360 },
  },
};
test("a glass piece shows its far side through itself", async ({ page }) => {
  test.setTimeout(900000);
  await show(page, "classic", LONE_CAP);
  const found = [];
  for (const [kind, position] of [
    ["cap", LONE_CAP],
    ["flat", LONE_C3],
    ["wall", LONE_WALL],
  ]) {
    await loadPTN(page, position);
    for (const elevation of [45, 72]) {
      // The page's luminance round the piece, by tier and border
      const seen = {};
      for (const tier of TIERS) {
        for (const border of ["#000000", "#cfd8dc80"]) {
          await saveCopy(page, "classic", {
            ...GLASS_COLORS,
            player1border: border,
          });
          await atTier(page, tier);
          await turntable(page, [0, elevation], 3);
          const box = await boxAround(page, ["c3"]);
          seen[tier + border] = (await canvases(page, box)).map(
            ({ front, main }) => {
              const a = front[3] / 255;
              const [r, g, b] = [0, 1, 2].map(
                (c) => front[c] * a + main[c] * (1 - a)
              );
              return 0.2126 * r + 0.7152 * g + 0.0722 * b;
            }
          );
          seen.w = Math.round(box[2]) - Math.round(box[0]);
        }
      }
      const { w } = seen;
      const differ = (tier, by) =>
        seen[tier + "#000000"].map(
          (v, i) => Math.abs(v - seen[tier + "#cfd8dc80"][i]) > by
        );
      // (the near border at Low, and a pixel round it)
      const low = differ("low", 8);
      const near = low.map((on, i) =>
        [-w - 1, -w, -w + 1, -1, 0, 1, w - 1, w, w + 1].some((k) => low[i + k])
      );
      for (const tier of ["medium", "high"]) {
        const far = differ(tier, FAR_SIDE_SHOWS[kind][tier].by).filter(
          (on, i) => on && !near[i]
        ).length;
        found.push({ kind, tier, elevation, far });
      }
    }
  }
  const what = found
    .map(
      ({ kind, tier, elevation, far }) =>
        `${kind} ${tier} at ${elevation}°: ${far}`
    )
    .join(", ");
  found.forEach(({ kind, tier, elevation, far }) =>
    expect(far, what).toBeGreaterThan(FAR_SIDE_SHOWS[kind][tier][elevation])
  );
});

// The page's pixels (the front canvas over the main one) inside `box`, as
// luminance, row by row from the top: { w, h, lum }
const compositeLum = (page, box) =>
  page.evaluate((box) => {
    const vm = window.__vm.BoardScene;
    vm.scene.readPixel(0, 0);
    const front = vm.front();
    const [x0, y0, x1, y1] = box.map(Math.round);
    const w = x1 - x0;
    const h = y1 - y0;
    const shown = front.getContext("2d").getImageData(x0, y0, w, h).data;
    const gl = vm.$el.getContext("webgl2");
    const main = new Uint8Array(w * h * 4);
    gl.readPixels(
      x0,
      gl.drawingBufferHeight - y1,
      w,
      h,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      main
    );
    const lum = new Array(w * h);
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const f = (j * w + i) * 4;
        const m = ((h - 1 - j) * w + i) * 4;
        const a = shown[f + 3] / 255;
        const [r, g, b] = [0, 1, 2].map(
          (c) => shown[f + c] * a + main[m + c] * (1 - a)
        );
        lum[j * w + i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }
    }
    return { w, h, lum };
  }, box);
// How many pixels of `next` changed from `last` by more than `by` beyond
// what a move of a pixel explains: more than the pixel differs from its 8
// neighbours in `last`
const jumps = (last, next, by) => {
  const { w, h } = last;
  let count = 0;
  for (let j = 1; j < h - 1; j++) {
    for (let i = 1; i < w - 1; i++) {
      const k = j * w + i;
      let near = 0;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          near = Math.max(
            near,
            Math.abs(last.lum[k] - last.lum[k + dj * w + di])
          );
        }
      }
      if (Math.abs(next.lum[k] - last.lum[k]) - near > by) count++;
    }
  }
  return count;
};
// Glass changes nothing at once as the view turns: no glass piece's look
// switches as another starts or stops covering it on the screen. The view
// turned in steps of a tenth of a degree (a pixel's move or less) across
// views where glass pieces begin and end covering each other: five glass
// pieces in a row down a file, a glass stack behind a glass capstone, a
// glass wall beside glass flats. Between each step and the next, few
// pixels of the page round the pieces change by more than their
// neighbours differ, as with the same pieces opaque (the control): a
// switch changes a whole region at once.
const SWEEPS = [
  [
    "x6/x2,1C,x3/x2,2S,x3/x2,12,x3/x2,1,x3/x2,2C,x3 1 10",
    ["c1", "c2", "c3", "c4", "c5"],
    60,
    -24,
    -22.5,
  ],
  ["x6/x6/x2,2121,x3/x2,1C,x3/x6/x6 1 10", ["c3", "c4"], 60, -45, -43.5],
  [
    "x6/x6/x3,2,x2/x2,1,2S,1,x/x3,1,x2/x6 1 10",
    ["c3", "d3", "e3", "d2", "d4"],
    72,
    -4.5,
    -3,
  ],
];
test("glass changes nothing at once as the view turns", async ({ page }) => {
  test.setTimeout(900000);
  await show(page, "classic", '[Size "6"]');
  // (no pieces in reserve, which the views would take in)
  await setUI(page, "unplayedPieces", false);
  for (const tier of ["medium", "high"]) {
    for (const [tps, coords, elevation, from, to] of SWEEPS) {
      const most = {};
      for (const look of ["opaque", "glass"]) {
        if (look === "glass") {
          await saveCopy(page, "classic", GLASS_COLORS);
        } else {
          await setUI(page, "themeID", "classic");
        }
        await atTier(page, tier);
        await loadPTN(page, `[Size "6"]\n[TPS "${tps}"]`);
        await turntable(page, [(from + 360) % 360, elevation], 2.6);
        const box = await boxAround(page, coords);
        let last = await compositeLum(page, box);
        most[look] = [];
        for (let azimuth = from + 0.1; azimuth <= to + 1e-6; azimuth += 0.1) {
          await turntable(page, [(azimuth + 360) % 360, elevation], 2.6);
          const next = await compositeLum(page, box);
          most[look].push(jumps(last, next, 24));
          last = next;
        }
      }
      const what = `${tier}, ${tps} at ${elevation}°: opaque ${most.opaque}, glass ${most.glass}`;
      expect(Math.max(...most.glass), what).toBeLessThanOrEqual(
        2 * Math.max(...most.opaque) + 20
      );
    }
  }
});

// The jumps (as `jumps` counts them, by 24) between each frame and the next
// inside `box`, while the store's `action` plays out: the clock held, and
// moved on `step` seconds before each frame, which is drawn at once (as
// shadeFrames does), from the frame before the action till nothing moves
const motionJumps = (page, action, box, step = 0.002) =>
  page.evaluate(
    async ([action, box, step]) => {
      const scene = window.__vm.BoardScene.scene;
      const vm = window.__vm.BoardScene;
      const [x0, y0, x1, y1] = box.map(Math.round);
      const w = x1 - x0;
      const h = y1 - y0;
      const gl = vm.$el.getContext("webgl2");
      const main = new Uint8Array(w * h * 4);
      const lum = () => {
        const shown = vm
          .front()
          .getContext("2d")
          .getImageData(x0, y0, w, h).data;
        gl.readPixels(
          x0,
          gl.drawingBufferHeight - y1,
          w,
          h,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          main
        );
        const out = new Float32Array(w * h);
        for (let j = 0; j < h; j++) {
          for (let i = 0; i < w; i++) {
            const f = (j * w + i) * 4;
            const m = ((h - 1 - j) * w + i) * 4;
            const a = shown[f + 3] / 255;
            let l = 0;
            [0.2126, 0.7152, 0.0722].forEach(
              (k, c) => (l += k * (shown[f + c] * a + main[m + c] * (1 - a)))
            );
            out[j * w + i] = l;
          }
        }
        return out;
      };
      const jumps = (last, next) => {
        let count = 0;
        for (let j = 1; j < h - 1; j++) {
          for (let i = 1; i < w - 1; i++) {
            const k = j * w + i;
            let near = 0;
            for (let dj = -1; dj <= 1; dj++) {
              for (let di = -1; di <= 1; di++) {
                near = Math.max(
                  near,
                  Math.abs(last[k] - last[k + dj * w + di])
                );
              }
            }
            if (Math.abs(next[k] - last[k]) - near > 24) count++;
          }
        }
        return count;
      };
      const real = performance.now.bind(performance);
      let t = real();
      performance.now = () => t;
      const found = [];
      try {
        scene.drawNow();
        let last = lum();
        await window.app.$store.dispatch(...action);
        // (till the scene has the move)
        for (let i = 0; i < 100 && !scene.stats().moving; i++) {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        for (let i = 0; i < 3000; i++) {
          t += step * 1000;
          scene.drawNow();
          const next = lum();
          found.push(jumps(last, next));
          last = next;
          if (!scene.stats().moving && !scene.stats().animating) break;
        }
      } finally {
        performance.now = real;
      }
      return found;
    },
    [action, box, step]
  );
// The page's luminance at the middle of the top of the highest piece on
// `coord` that is not in hand (and 8 points round it), seen through the
// piece in hand over it: their mean
const seenUnderHeld = (page, coord) =>
  page.evaluate(async (coord) => {
    const { camera, dimensions: d } = await window.app.$scene3d();
    const vm = window.__vm.BoardScene;
    const top = vm.scene
      .snapshot()
      .pieces.filter((p) => p.square === coord && !p.lifted)
      .sort((a, b) => b.y - a.y)[0];
    vm.scene.readPixel(0, 0);
    const front = vm.front();
    const ratio = front.width / front.getBoundingClientRect().width;
    const context = front.getContext("2d");
    const gl = vm.$el.getContext("webgl2");
    const main = new Uint8Array(4);
    let sum = 0;
    for (const u of [-0.08, 0, 0.08]) {
      for (const v of [-0.08, 0, 0.08]) {
        const [x, y] = camera
          .project(vm.camera, [top.x + u, top.y + d.FLAT_THICKNESS, top.z + v])
          .map((c) => Math.floor(c * ratio));
        const shown = context.getImageData(x, y, 1, 1).data;
        gl.readPixels(
          x,
          gl.drawingBufferHeight - 1 - y,
          1,
          1,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          main
        );
        const a = shown[3] / 255;
        [0.2126, 0.7152, 0.0722].forEach(
          (k, c) => (sum += (k * (shown[c] * a + main[c] * (1 - a))) / 9)
        );
      }
    }
    return sum;
  }, coord);
// Glass changes nothing at once as pieces move over it or beside it: a
// clear glass flat lifted from c3, carried over the dark glass stack on d3
// and set down on it; a dark flat placed on d4, behind it; the stack
// lifted, and its bottom piece set back down under the others. Between
// each frame and the next (the clock moved on half a millisecond a frame,
// a pixel's move or less), few pixels of the page round them change by
// more than their neighbours differ, as with the same pieces opaque: what
// lies under or behind a piece in flight never vanishes or shows in one
// frame. At Medium and High, from high up (25°), where a piece carried
// over a stack covers it on the screen.
// And the top of a stack stays seen through the piece held over it,
// however tall the stack: a clear glass flat in hand over dark glass flats
// on d3, 5 of them and then 6, 7 and 8, whose lowest 1, 2 and 3 are buried
// (faded, as Buried Pieces has them by default), from above without
// perspective, so that the piece in hand covers the stack's top. Seen
// through it, the top is as dark with buried pieces under the stack as
// with none (over them the air under every piece of the stack was counted
// from the board, and the piece in hand taken for one lying on the
// stack); and with none, within TALL_SEEN of the same flats opaque seen
// through it (measured on the GPU: opaque 69; glass, which is lighter, 117
// at Medium and 123 at High; hidden, the board and the faded pieces
// through it, 172, and 159 at High while the rays that leave the piece in
// hand through its base saw no glass under it).
const TALL_SAME = 6;
const TALL_SEEN = 70;
const CLEAR_AND_DARK = {
  player1flat: "#ffffff30",
  player1special: "#ffffff30",
  player1border: "#ffffff30",
  player2flat: "#000000c0",
  player2special: "#000000c0",
  player2border: "#000000c0",
};
test("glass changes nothing at once as pieces move over it", async ({
  page,
}) => {
  test.setTimeout(900000);
  await show(page, "classic", '[Size "6"]');
  await setUI(page, "unplayedPieces", false);
  const select = (square) => ["game/SELECT_SQUARE", { square }];
  const STEPS = [
    ["lift c3", select("c3")],
    ["onto d3", select("d3")],
    ["place d4", ["game/INSERT_PLY", "d4"]],
    ["lift d3", select("d3")],
    ["set down d3", select("d3")],
  ];
  // (the same colours, opaque)
  const solid = Object.fromEntries(
    Object.entries(CLEAR_AND_DARK).map(([key, value]) => [
      key,
      value.slice(0, 7),
    ])
  );
  for (const tier of ["medium", "high"]) {
    const most = {};
    for (const look of ["opaque", "glass"]) {
      await saveCopy(
        page,
        "classic",
        look === "glass" ? CLEAR_AND_DARK : solid
      );
      await atTier(page, tier);
      await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x2,1,22,x2/x6/x6 1 5"]');
      await turntable(page, [270, 25], 2.6);
      const box = await boxAround(page, ["c3", "d3", "d4"], 1.4);
      for (const [name, action] of STEPS) {
        most[look + name] = await motionJumps(page, action, box, 0.0005);
      }
      await page.evaluate(() => window.app.$store.dispatch("game/CANCEL_MOVE"));
    }
    // The tall stacks: the dark flats opaque under none buried, then glass
    const under = {};
    await setUI(page, "perspective", 0);
    for (const look of ["opaque", "glass"]) {
      await saveCopy(
        page,
        "classic",
        look === "glass"
          ? CLEAR_AND_DARK
          : {
              ...CLEAR_AND_DARK,
              player2flat: solid.player2flat,
              player2special: solid.player2special,
              player2border: solid.player2border,
            }
      );
      await atTier(page, tier);
      for (const buried of look === "glass" ? [0, 1, 2, 3] : [0]) {
        await loadPTN(
          page,
          `[Size "6"]\n[TPS "x6/x6/x6/x3,${"2".repeat(
            5 + buried
          )}1,x2/x6/x6 1 20"]`
        );
        await turntable(page, [270, 10], 2.6);
        // (the top six in hand, then all but the top one set back down)
        for (let i = 0; i < 6; i++) {
          await page.evaluate(
            (action) => window.app.$store.dispatch(...action),
            select("d3")
          );
          await sceneAtRest(page);
        }
        const held = (await snapshot(page)).pieces.filter(
          (piece) => piece.square === "d3" && piece.lifted
        );
        expect(held.length, `${tier}, ${buried} buried: in hand`).toBe(1);
        under[look + buried] = await seenUnderHeld(page, "d3");
        await page.evaluate(() =>
          window.app.$store.dispatch("game/CANCEL_MOVE")
        );
        await sceneAtRest(page);
      }
    }
    await page.evaluate(() => {
      const { state, dispatch } = window.app.$store;
      return dispatch("ui/SET_UI", [
        "perspective",
        state.ui.defaults.perspective,
      ]);
    });
    const tall = `${tier}, a stack's top seen through the piece in hand: ${Object.entries(
      under
    )
      .map(([name, value]) => `${name} ${value.toFixed(1)}`)
      .join(", ")}`;
    expect(under.glass0, tall).toBeLessThanOrEqual(under.opaque0 + TALL_SEEN);
    for (const buried of [1, 2, 3]) {
      expect(
        Math.abs(under["glass" + buried] - under.glass0),
        tall
      ).toBeLessThanOrEqual(TALL_SAME);
    }
    for (const [name] of STEPS) {
      const glass = most["glass" + name];
      const opaque = most["opaque" + name];
      const worst = Math.max(...glass);
      const what = `${tier}, ${name}: ${
        opaque.length
      } frames; most jumps opaque ${Math.max(
        ...opaque
      )}, glass ${worst} (frame ${glass.indexOf(worst)})`;
      expect(opaque.length, what).toBeGreaterThan(20);
      expect(worst, what).toBeLessThanOrEqual(2 * Math.max(...opaque) + 20);
    }
  }
});

// (task 39 fix 1) The same, at High, with opaque edges (Glass on Flats only:
// the Wall colours, which paint a flat's edge, opaque): a clear glass flat
// lifted from c3, carried onto the dark glass stack on d3 and set down; a
// dark flat placed on d4; the stack lifted and set down again; then put
// back, and its top flat alone lifted off the glass under it. The sides of
// the pieces under the one coming down are seen through it bent while it
// is in the air and straight once it lies on them, and go from one to the
// other as it comes to lie there (or is lifted off), never in one frame.
// Bound by what the pieces' own motion changes: no frame changes more than
// twice the most any frame of the whole sequence changes with the same
// pieces opaque, and 20; for lift c3, place d4 and lift d3, which glass
// meets it at, no more than twice that step's own opaque frames' most, and
// 20 (the test above's bound); two frames with nothing moving change none.
// (Each other step's own opaque frames cannot bound it: with these dark
// edges seen through the clear piece, what it refracts follows it several
// times as fast, 155 to 164 pixels a frame for eight frames as it crosses
// over the stack; and as "set down d3" settles, the sides seen through it
// go from bent to straight in three frames about 3 ms apart, 118, 136 and
// 125, where after its first frame the opaque changes nothing of 3 pixels
// or more: the blend that replaced BASE's one frame of 718. Nor can a
// frame's nearest neighbours alone, at these 0.5 ms steps: a piece moves a
// pixel every few frames, the frames between change nothing, and each
// step's first frame (the selection shown) changes at once, opaque or
// glass; hence the window below.) Measured on the
// GPU (`--use-angle=gl`), the glass's most against the opaque's: at BASE of
// fix 1 (b7825d10) "onto d3" 3065 in one frame, "set down d3" 718, "put
// back d3" 1640, "lift d3's top" 2742; at fix 2 187, 136, 62 and 73; the
// opaque's most 148 ("lift d3"), so 316 at most.
const CLEAR_AND_DARK_EDGES = {
  ...CLEAR_AND_DARK,
  player1wall: "#888888",
  player2wall: "#222222",
};
// And no frame of a step pops: its first frame (the selection shown) changes
// no more than twice the opaque's first frame, and 20; each later frame no
// more than twice the most any other glass frame or any opaque frame
// changes within POP_NEAR frames of it (12 ms either side; the first frames
// left out), and 20. An opaque frame at the same moment counts, so the
// glass may change as much as the opaque's own pixel steps explain; and 24
// frames is the least that clears those steps' cadence ("put back d3"'s
// come exactly 20 frames apart), where 30 would let BASE's 718 in "set down
// d3" pass. At BASE (b7825d10) the four pops fail: 3065 against 24, 718
// against 20, 1640 against 24 and 2742 against 160. At fix 3 each step's
// worst frame against its bound: 102 of 224, 187 of 338, 0 of 20, 119 of
// 316, 136 of 270, 62 of 142, 73 of 164; of frames changing 20 or more the
// nearest is "set down d3" frame 250, 122 of 148. The rule's frames, each
// with its bound.
const POP_NEAR = 24;
const popBounds = (glass, opaque) =>
  glass.map((jump, i) => {
    if (i === 0) {
      return { frame: 0, jump, bound: 2 * opaque[0] + 20 };
    }
    let near = 0;
    for (let j = Math.max(1, i - POP_NEAR); j <= i + POP_NEAR; j++) {
      if (j !== i && j < glass.length) {
        near = Math.max(near, glass[j]);
      }
      if (j < opaque.length) {
        near = Math.max(near, opaque[j]);
      }
    }
    return { frame: i, jump, bound: 2 * near + 20 };
  });
// With opaque edges, a later frame may also change as much as twice the
// nearest glass frame before it or after it that changes 20 or more (its
// stride: each pixel step of the dark edges seen through the clear piece),
// and 20, however far off. Those steps' cadence is the pieces' motion, not
// a fixed count of frames: the specular lobe's widening (bfee001d) moved
// "put back d3"'s middle step from frame 103 to 76, leaving its last, 62 at
// frame 123, 40 frames from the step before it and its POP_NEAR bound 22.
// At BASE (b7825d10) the four pops still fail: 3065 against 158, 718
// against 138, 1640 against 144 and 2742 against 160. On dev at 0e096c5c
// each step's frame of 20 or more nearest its bound: "put back d3" frame
// 123 62 of 140, "set down d3" frame 250 121 of 144.
const strideBounds = (glass, opaque) =>
  popBounds(glass, opaque).map((frame) => {
    if (frame.frame === 0) {
      return frame;
    }
    const before = glass
      .slice(1, frame.frame)
      .reverse()
      .find((jump) => jump >= 20);
    const after = glass.slice(frame.frame + 1).find((jump) => jump >= 20);
    const stride = Math.max(before || 0, after || 0);
    return { ...frame, bound: Math.max(frame.bound, 2 * stride + 20) };
  });
test("glass with opaque edges changes nothing at once as a piece lands on it", async ({
  page,
}) => {
  test.setTimeout(900000);
  await show(page, "classic", '[Size "6"]');
  await setUI(page, "unplayedPieces", false);
  const select = (square, alt) => ["game/SELECT_SQUARE", { square, alt }];
  const STEPS = [
    ["lift c3", select("c3")],
    ["onto d3", select("d3")],
    ["place d4", ["game/INSERT_PLY", "d4"]],
    ["lift d3", select("d3")],
    ["set down d3", select("d3")],
    ["put back d3", ["game/CANCEL_MOVE"]],
    ["lift d3's top", select("d3", true)],
  ];
  // (the steps glass meets the motion test's bound at; for "lift d3", whose
  // opaque frames are the most of all, the same as the whole sequence's
  // bound today, kept so it still holds that step to its own opaque if
  // another step's opaque ever changes more)
  const PER_STEP = ["lift c3", "place d4", "lift d3"];
  const solid = Object.fromEntries(
    Object.entries(CLEAR_AND_DARK_EDGES).map(([key, value]) => [
      key,
      value.slice(0, 7),
    ])
  );
  const most = {};
  let still;
  for (const look of ["opaque", "glass"]) {
    await saveCopy(
      page,
      "classic",
      look === "glass" ? CLEAR_AND_DARK_EDGES : solid
    );
    await atTier(page, "high");
    await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x2,1,22,x2/x6/x6 1 5"]');
    await turntable(page, [270, 25], 2.6);
    const box = await boxAround(page, ["c3", "d3", "d4"], 1.4);
    if (look === "glass") {
      // (two frames with nothing moving)
      const last = await compositeLum(page, box);
      await page.evaluate(() => window.__vm.BoardScene.scene.drawNow());
      still = jumps(last, await compositeLum(page, box), 24);
    }
    for (const [name, action] of STEPS) {
      most[look + name] = await motionJumps(page, action, box, 0.0005);
    }
    await page.evaluate(() => window.app.$store.dispatch("game/CANCEL_MOVE"));
  }
  // (every step's worst frame, in each message)
  const worst = (found) => Math.max(...found);
  const all = STEPS.map(
    ([name]) =>
      `${name}: opaque ${worst(most["opaque" + name])}, glass ${worst(
        most["glass" + name]
      )} (frame ${most["glass" + name].indexOf(worst(most["glass" + name]))})`
  ).join("; ");
  const moving = worst(STEPS.map(([name]) => worst(most["opaque" + name])));
  expect(still, `two frames with nothing moving (${all})`).toBe(0);
  for (const [name] of STEPS) {
    const glass = most["glass" + name];
    const what = `${name}: ${most["opaque" + name].length} frames; ${all}`;
    expect(most["opaque" + name].length, what).toBeGreaterThan(20);
    expect(worst(glass), what).toBeLessThanOrEqual(2 * moving + 20);
    if (PER_STEP.includes(name)) {
      expect(worst(glass), what).toBeLessThanOrEqual(
        2 * worst(most["opaque" + name]) + 20
      );
    }
    const frames = strideBounds(glass, most["opaque" + name]);
    const tightest = frames.reduce((a, b) =>
      b.bound - b.jump < a.bound - a.jump ? b : a
    );
    expect(
      frames.filter(({ jump, bound }) => jump > bound),
      `${what}; nearest its bound: frame ${tightest.frame}, ${tightest.jump} of ${tightest.bound}`
    ).toEqual([]);
  }
});

// The same at High of an opaque face seen through other glass, from low
// down: black's flat on c3, its faces opaque and its edge glass, with a
// piece played from b3 onto it, stepped back off it and forward onto it
// again. White's flat (its base opaque), with the flat behind white's
// glass capstone on c2, and behind two of them (c2 and c1: the nearer
// one's patch reads the copy before the far glass where the farther one
// is the nearest glass); and white's glass capstone itself, through whose
// base the top it comes to stand on shows. The top a piece comes to cover,
// or to stand on, goes from or comes into what the glass bends as the
// piece comes to lie there, never in one frame while it is in the air.
const SOLID_FACES = {
  player1special: "#eceff14d",
  player2special: "#455a644d",
};
const LANDINGS = [
  ["a flat, behind a capstone", "x6/x6/x6/x,1,2,x3/x2,1C,x3/x6 1 5"],
  ["a flat, behind two capstones", "x6/x6/x6/x,1,2,x3/x2,1C,x3/x2,1C,x3 1 5"],
  ["a capstone", "x6/x6/x6/x,1C,2,x3/x6/x6 1 5"],
];
test("an opaque face seen through glass changes nothing at once as a piece lands on it", async ({
  page,
}) => {
  test.setTimeout(1500000);
  await show(page, "classic", '[Size "6"]');
  await setUI(page, "unplayedPieces", false);
  const STEPS = [
    ["played", ["game/INSERT_PLY", "b3>"]],
    ["stepped back", ["game/PREV", { half: false, times: 1 }]],
    ["stepped forward", ["game/NEXT", { half: false, times: 1 }]],
  ];
  const solid = Object.fromEntries(
    Object.entries(SOLID_FACES).map(([key, value]) => [key, value.slice(0, 7)])
  );
  const worst = (found) => Math.max(...found);
  const failed = [];
  const all = [];
  for (const [landing, tps] of LANDINGS) {
    const most = {};
    for (const look of ["opaque", "glass"]) {
      await saveCopy(page, "classic", look === "glass" ? SOLID_FACES : solid);
      await atTier(page, "high");
      await loadPTN(page, `[Size "6"]\n[TPS "${tps}"]`);
      await turntable(page, [0, 76], 2.6);
      const box = await boxAround(page, ["b3", "c3", "c2", "c1"], 1.4);
      if (look === "glass") {
        // (two frames with nothing moving)
        const last = await compositeLum(page, box);
        await page.evaluate(() => window.__vm.BoardScene.scene.drawNow());
        expect(
          jumps(last, await compositeLum(page, box), 24),
          `${landing}: two frames with nothing moving`
        ).toBe(0);
      }
      for (const [name, action] of STEPS) {
        most[look + name] = await motionJumps(page, action, box, 0.0005);
        await sceneAtRest(page);
      }
    }
    for (const [name] of STEPS) {
      const glass = most["glass" + name];
      const opaque = most["opaque" + name];
      const frames = popBounds(glass, opaque);
      const tightest = frames.reduce((a, b) =>
        b.bound - b.jump < a.bound - a.jump ? b : a
      );
      const what = `${landing}, ${name}: ${
        opaque.length
      } frames; opaque ${worst(opaque)}, glass ${worst(
        glass
      )} (frame ${glass.indexOf(worst(glass))}); nearest its bound: frame ${
        tightest.frame
      }, ${tightest.jump} of ${tightest.bound}`;
      all.push(what);
      expect(opaque.length, what).toBeGreaterThan(20);
      if (frames.some(({ jump, bound }) => jump > bound)) failed.push(what);
    }
  }
  expect(failed, all.join("\n")).toEqual([]);
});

// A glass piece's patch bends none of its own opaque faces, with other
// glass before part of it too: black's flat on c3, its faces opaque and its
// edge glass, behind white's glass capstone on c2, from low down, its faces
// black, then white. The copy before the far glass, which every patch
// reads where its ray leaves through its base or lands where another piece
// is the nearest glass (the flat's own, beside the capstone), holds none of
// the flat's top where the capstone covers it: it is the same whichever
// the faces' colour. The copy after the far glass, which only the capstone
// and its stack read there, holds it: the capstone bends it.
test("the copy every patch reads holds no opaque face of a glass piece behind other glass", async ({
  page,
}) => {
  await show(page, "classic", '[Size "6"]');
  await setUI(page, "unplayedPieces", false);
  await atTier(page, "high");
  await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x2,2,x3/x2,1C,x3/x6 1 3"]');
  await turntable(page, [0, 78], 2.6);
  const found = [];
  // (the programs made in a frame since the scene was made, after each
  // step: none, in this test or in any the worker's page ran before it)
  const made = [];
  const programs = async (step) =>
    made.push(`${step}: ${(await stats(page)).framePrograms}`);
  await programs("shown");
  for (const lower of ["#000000", "#ffffff"]) {
    await saveCopy(page, "classic", {
      ...SOLID_FACES,
      player2flat: lower,
      player2border: "#888888",
    });
    await atTier(page, "high");
    await programs(`faces ${lower}`);
    const [frame] = await copiesOn(page, { coord: "c3", r: 6 });
    // (the pass with the glass's copy before the far glass and after it,
    // then the main pass's)
    expect(frame.copies.length).toBe(3);
    found.push(frame.copies);
    await programs(`faces ${lower}, drawn`);
  }
  const most = (c) =>
    Math.max(...found[0][c].map((v, k) => Math.abs(found[1][c][k] - v)));
  expect(most(0), "before the far glass: the faces black, then white").toBe(0);
  expect(most(1), "after the far glass").toBeGreaterThan(100);
  expect(
    made.filter((step) => !step.endsWith(": 0")),
    made.join("; ")
  ).toEqual([]);
});

// The same of pieces that fly (arcs: every played move, and every step
// back and forward through the game; Undo and Redo themselves set the board
// at once), which keep only a little air over a stack they pass or land on:
// a clear glass flat played from c3 onto the dark glass stack on d3; two
// clear flats played from b3, one onto the dark stack on c3 and one over it
// to d3; each stepped back and forward again. And, with Buried Pieces
// "mini", a clear flat played onto a dark stack of eight, whose third piece
// from the bottom tucks into the pile of the two mini pieces beside it.
// As a flying piece's footprint starts to lie over another's, the air
// under it (scene.js airUnder, which tells glass how much of the glass
// under a piece its base shows, and which pieces are of one stack) may not
// change at once: between each frame and the next (the clock moved on half
// a millisecond, in which a piece flies 0.004 of a square at most) by no
// more than AIR_STEP of a square, where a floor taken at once changed it by
// its height (a flat's is 0.19, the least).
// And on the page: where the pieces' own flight (which what a piece
// refracts follows several times as fast, so that an arc's frames differ
// by more than the same pieces' opaque) leaves the measure of the test
// above its meaning, onto a stack and into a mini pile, few pixels change
// by more than their neighbours differ, as with the same pieces opaque.
const AIR_STEP = 0.1;
const ARCS = [
  [
    "onto a stack",
    "fade",
    "x6/x6/x6/x2,1,22,x2/x6/x6 1 5",
    "c3>",
    ["c3", "d3"],
    true,
  ],
  [
    "over a stack",
    "fade",
    "x6/x6/x6/x,11,22,x3/x6/x6 1 5",
    "2b3>11",
    ["b3", "c3", "d3"],
    false,
  ],
  [
    "a mini piece into its pile",
    "mini",
    "x6/x6/x6/x2,1,22222222,x2/x6/x6 1 20",
    "c3>",
    ["c3", "d3"],
    true,
  ],
];
// The most the air under any piece changed between one frame and the next
// while the store's `action` played out, the clock held and moved on
// `step` seconds a frame
const airSteps = (page, action, step = 0.0005) =>
  page.evaluate(
    async ([action, step]) => {
      const scene = window.__vm.BoardScene.scene;
      const real = performance.now.bind(performance);
      let t = real();
      performance.now = () => t;
      let most = 0;
      let frames = 0;
      let glass = 0;
      try {
        scene.drawNow();
        let last = scene.snapshot().air;
        // (the air is written only while some piece is glass)
        glass = Object.keys(last).length;
        await window.app.$store.dispatch(...action);
        for (let i = 0; i < 100 && !scene.stats().moving; i++) {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        for (let i = 0; i < 3000; i++) {
          t += step * 1000;
          scene.drawNow();
          const next = scene.snapshot().air;
          // (the first frame sets the pieces off: lifted ones are let go)
          if (i > 0) {
            Object.keys(next).forEach((id) => {
              if (id in last) {
                most = Math.max(most, Math.abs(next[id] - last[id]));
              }
            });
          }
          last = next;
          frames++;
          if (!scene.stats().moving && !scene.stats().animating) break;
        }
      } finally {
        performance.now = real;
      }
      return { most, frames, glass };
    },
    [action, step]
  );
test("glass changes nothing at once as pieces fly over it", async ({
  page,
}) => {
  test.setTimeout(1500000);
  await show(page, "classic", '[Size "6"]');
  await setUI(page, "unplayedPieces", false);
  const solid = Object.fromEntries(
    Object.entries(CLEAR_AND_DARK).map(([key, value]) => [
      key,
      value.slice(0, 7),
    ])
  );
  const STEPS = [
    ["played", (ply) => ["game/INSERT_PLY", ply]],
    ["stepped back", () => ["game/PREV", { half: false, times: 1 }]],
    ["stepped forward", () => ["game/NEXT", { half: false, times: 1 }]],
  ];
  const failed = [];
  const all = [];
  for (const tier of ["medium", "high"]) {
    for (const [name, buried, tps, ply, coords, onPage] of ARCS) {
      await setUI(page, "board3DBuried", buried);
      await saveCopy(page, "classic", CLEAR_AND_DARK);
      await atTier(page, tier);
      await loadPTN(page, `[Size "6"]\n[TPS "${tps}"]`);
      await turntable(page, [270, 25], 2.6);
      for (const [step, action] of STEPS) {
        const { most, frames, glass } = await airSteps(page, action(ply));
        await sceneAtRest(page);
        const what = `${tier}, ${name}, ${step}: ${frames} frames, ${glass} pieces of glass; the air's greatest step ${most.toFixed(
          3
        )}`;
        all.push(what);
        expect(frames, what).toBeGreaterThan(20);
        // (glass there to measure: else the air is never written and its
        // step is 0)
        expect(glass, what).toBeGreaterThan(0);
        if (most > AIR_STEP) failed.push(what);
      }
      if (!onPage) continue;
      const most = {};
      for (const look of ["opaque", "glass"]) {
        await saveCopy(
          page,
          "classic",
          look === "glass" ? CLEAR_AND_DARK : solid
        );
        await atTier(page, tier);
        await loadPTN(page, `[Size "6"]\n[TPS "${tps}"]`);
        await turntable(page, [270, 25], 2.6);
        const box = await boxAround(page, coords, 1.4);
        for (const [step, action] of STEPS) {
          most[look + step] = await motionJumps(page, action(ply), box, 0.0005);
          await sceneAtRest(page);
        }
      }
      for (const [step] of STEPS) {
        const glass = most["glass" + step];
        const opaque = most["opaque" + step];
        const worst = Math.max(...glass);
        const what = `${tier}, ${name}, ${step}: ${
          opaque.length
        } frames; most jumps opaque ${Math.max(
          ...opaque
        )}, glass ${worst} (frame ${glass.indexOf(worst)})`;
        all.push(what);
        expect(opaque.length, what).toBeGreaterThan(20);
        if (worst > 2 * Math.max(...opaque) + 20) failed.push(what);
      }
    }
  }
  expect(failed, all.join("\n")).toEqual([]);
});

// A scene of its own, at `quality`, on a canvas of its own (so with a
// renderer of its own: no program a test before it made), with a front
// canvas as the board has, showing classic on POSITION from a tilt:
// window.__glassScene ({ scene, theme (colors): shows classic with them },
// dropped by dropGlassScene)
const glassScene = (page, quality) =>
  page.evaluate(
    async ([quality, position]) => {
      const s = await window.app.$scene3d();
      const { getters } = window.app.$store;
      const canvas = document.createElement("canvas");
      canvas.style.cssText =
        "position:fixed;left:0;top:0;width:800px;height:500px;z-index:9999";
      document.body.appendChild(canvas);
      const front = document.createElement("canvas");
      const scene = s.createScene(canvas, { pixelRatio: 1, quality });
      scene.setFront(front);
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
      const parsed = window.app.$store.state.game;
      scene.setSize(800, 500);
      scene.setLayout(layout);
      const theme = (colors = {}) => {
        const classic = JSON.parse(
          JSON.stringify(getters["ui/theme"]("classic"))
        );
        classic.colors = { ...classic.colors, ...colors };
        scene.setTheme(s.theme.sceneTheme(classic));
      };
      theme();
      scene.setSquares(s.layout.squares({ size: 6, transform: [0, 0] }));
      scene.setPieces(
        s.layout.pieceTransforms({
          pieces: parsed.board.pieces,
          config: parsed.config,
          transform: [0, 0],
          showUnplayed: true,
          buried: "fade",
        }),
        parsed.config.pieceCounts
      );
      scene.setCamera(
        s.camera.cameraFor({
          matrix: s.camera.cssMatrix({ rotation: [0, 0.65] }),
          metrics,
          layout,
          perspective: 1200,
        })
      );
      window.__glassScene = { scene, canvas, theme };
      return true;
    },
    [quality, POSITION]
  );
const dropGlassScene = (page) =>
  page.evaluate(() => {
    if (!window.__glassScene) return;
    window.__glassScene.scene.dispose();
    window.__glassScene.canvas.remove();
    window.__glassScene = null;
  });
// The places of the nearest glass (glass.js createGlassIds) are drawn from
// a scene of their own: their program is the one the scene's precompile
// makes, so that the first frame with glass, at Medium and High, makes no
// program; and the lamps' state the scene's materials were last set up
// for is the same from one frame to the next (three.js sets up every lit
// material's program again where it changes: drawn through the scene
// with no lamps, the places changed it twice a frame). On a scene of its
// own (glassScene), on POSITION, classic, then GLASS_COLORS.
test("the places of the nearest glass compile with the rest and leave the lamps alone", async ({
  page,
}) => {
  await loadPTN(page, POSITION);
  try {
    for (const tier of ["medium", "high"]) {
      await glassScene(page, tier);
      const found = await page.evaluate((colors) => {
        const { scene, theme } = window.__glassScene;
        scene.precompile();
        scene.drawNow();
        scene.drawNow();
        const before = scene.stats().programs;
        theme(colors);
        scene.drawNow();
        const first = scene.stats();
        const states = [];
        for (let i = 0; i < 3; i++) {
          scene.drawNow();
          states.push(scene.stats().lightsState);
        }
        return {
          made: first.programs - before,
          idCalls: first.glass.idCalls,
          states,
        };
      }, GLASS_COLORS);
      await dropGlassScene(page);
      const what = `${tier}: ${JSON.stringify(found)}`;
      expect(found.idCalls, what).toBeGreaterThan(0);
      expect(found.made, what).toBe(0);
      expect(typeof found.states[0], what).toBe("number");
      expect(new Set(found.states).size, what).toBe(1);
    }
  } finally {
    await dropGlassScene(page);
  }
});

// Glass costs nothing while none is in view: no places of the nearest
// glass, no far glass, no frame copy, no patch on a frame where no glass
// piece lies inside the view (here, only white's pieces in reserve are
// glass, and the view is zoomed in on the board from above), and the
// textures are let go of two seconds of the scene's clock after; and
// where glass comes into view (zoomed out a little
// at a time till it does), the frames on the way change as little from one
// to the next as with every piece opaque. At Medium and High.
test("glass costs nothing while none is in view", async ({ page }) => {
  test.setTimeout(600000);
  await show(page, "classic", '[Size "6"]');
  const position = '[Size "6"]\n[TPS "x6/x6/x2,2,2,x2/x6/x6/x6 1 3"]';
  const whiteGlass = {
    player1flat: GLASS_COLORS.player1flat,
    player1special: GLASS_COLORS.player1special,
  };
  const zoomed = async (zoom) => {
    await turntable(page, [0, 0], zoom);
    return (await frameCalls(page)).glass;
  };
  const whole = () =>
    page.evaluate(() => {
      const gl = window.__vm.BoardScene.$el.getContext("webgl2");
      return [0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight];
    });
  for (const tier of ["medium", "high"]) {
    await saveCopy(page, "classic", whiteGlass);
    await atTier(page, tier);
    await loadPTN(page, position);
    const none = await zoomed(3);
    expect(none, `${tier}: none in view`).toMatchObject({
      idCalls: 0,
      copies: 0,
      twins: 0,
      patches: 0,
    });
    // The textures are kept GLASS_KEEP_MS of the scene's clock after the
    // last frame with glass in view, and let go of then: from a frame
    // with glass in view, the view zoomed in again with the clock held
    // and moved on a tenth of a second a frame; each frame, how long
    // since glass was in view and the textures' bytes
    await zoomed(1);
    const kept = await page.evaluate(async () => {
      const scene = window.__vm.BoardScene.scene;
      const real = performance.now.bind(performance);
      let t = real();
      performance.now = () => t;
      const found = [];
      try {
        scene.drawNow();
        await window.app.$store.dispatch("ui/SET_UI", ["board3DZoom", 3]);
        let since = 0;
        for (let i = 0; i < 200 && since < 2.45; i++) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          t += 100;
          scene.drawNow();
          const { meshes, idBytes, copyBytes } = scene.stats().glass;
          since = meshes ? 0 : since + 0.1;
          found.push([since, idBytes + copyBytes]);
        }
      } finally {
        performance.now = real;
      }
      return found;
    });
    const keptWhat = `${tier}: seconds out of view and bytes: ${kept
      .map(([since, bytes]) => `${since.toFixed(1)} ${bytes}`)
      .join(", ")}`;
    const within = kept.filter(([since]) => since > 0 && since < 1.85);
    const past = kept.filter(([since]) => since > 2.05);
    expect(within.length, keptWhat).toBeGreaterThan(10);
    expect(past.length, keptWhat).toBeGreaterThan(2);
    within.forEach(([, bytes]) => expect(bytes, keptWhat).toBeGreaterThan(0));
    past.forEach(([, bytes]) => expect(bytes, keptWhat).toBe(0));
    await sceneAtRest(page);
    // The zoom at which glass comes into view (between `out` and `into`,
    // to a fiftieth), and steps of 0.005 across it
    let out = 3;
    let into = 1;
    expect((await zoomed(into)).idCalls, `${tier}: in view`).toBeGreaterThan(0);
    while (out - into > 0.02) {
      const half = (out + into) / 2;
      if ((await zoomed(half)).idCalls) {
        into = half;
      } else {
        out = half;
      }
    }
    const steps = [...Array(9)].map((_, i) => out + 0.01 - 0.005 * i);
    const most = {};
    for (const look of ["glass", "opaque"]) {
      if (look === "opaque") {
        await setUI(page, "themeID", "classic");
        await atTier(page, tier);
      }
      most[look] = [];
      let last = null;
      for (const step of steps) {
        const paid = (await zoomed(step)).idCalls > 0;
        const next = await compositeLum(page, await whole());
        if (last) most[look].push(jumps(last, next, 24));
        last = next;
        if (look === "glass") most.paid = [...(most.paid || []), paid];
      }
    }
    const what = `${tier}, from zoom ${steps[0].toFixed(3)}: paid ${
      most.paid
    }; jumps opaque ${most.opaque}, glass ${most.glass}`;
    expect(most.paid[0], what).toBe(false);
    expect(most.paid[steps.length - 1], what).toBe(true);
    expect(Math.max(...most.glass), what).toBeLessThanOrEqual(
      2 * Math.max(...most.opaque) + 20
    );
  }
});

// The page's luminance and the front canvas's alpha, the whole drawing
// buffer, kept in the page as `name` (for seenOf)
const keepFrame = (page, name) =>
  page.evaluate((name) => {
    const vm = window.__vm.BoardScene;
    vm.scene.readPixel(0, 0);
    const front = vm.front();
    const w = front.width;
    const h = front.height;
    const shown = front.getContext("2d").getImageData(0, 0, w, h).data;
    const gl = vm.$el.getContext("webgl2");
    const main = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, main);
    const lum = new Float32Array(w * h);
    const alpha = new Uint8Array(w * h);
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const f = (j * w + i) * 4;
        const m = ((h - 1 - j) * w + i) * 4;
        const a = shown[f + 3] / 255;
        let l = 0;
        [0.2126, 0.7152, 0.0722].forEach(
          (k, c) => (l += k * (shown[f + c] * a + main[m + c] * (1 - a)))
        );
        lum[j * w + i] = l;
        alpha[j * w + i] = shown[f + 3];
      }
    }
    window.__glassFrames = { ...window.__glassFrames, [name]: { lum, alpha } };
  }, name);
// Of the pixels where a piece lies behind or in front of other glass (it
// shows there alone, `alone`'s alpha, and so does other glass without it,
// `without`'s), how many the page shows differently with it (`all`) than
// without it
const seenOf = (page) =>
  page.evaluate(() => {
    const { all, without, alone } = window.__glassFrames;
    delete window.__glassFrames;
    let overlap = 0;
    let seen = 0;
    alone.alpha.forEach((a, i) => {
      if (a > 8 && without.alpha[i] > 8) {
        overlap++;
        if (Math.abs(all.lum[i] - without.lum[i]) > 3) seen++;
      }
    });
    return { overlap, seen };
  });
// Glass is seen through glass down to the lowest view, however many pieces
// are in a row: five glass walls down a file (c1 to c5), from the lowest
// elevation the view allows, 75°, where each covers the next on the
// screen, and walls (glass stood on edge, the light through it bent
// little) more than any. Most pixels where a wall overlaps the others on
// the screen differ, on the page, with it and without it: it is seen
// through those in front of it, and they through it (not all: where the
// path through a wall is long, it hides nearly all behind it). At Medium
// and High.
test("glass in a row stays seen through glass from the lowest view", async ({
  page,
}) => {
  await show(page, "classic", '[Size "6"]');
  await setUI(page, "unplayedPieces", false);
  await saveCopy(page, "classic", GLASS_COLORS);
  // The position with walls on c1 to c5 of `ranks` only
  const walls = (ranks) =>
    `[Size "6"]\n[TPS "${[6, 5, 4, 3, 2, 1]
      .map((rank) => (ranks.includes(rank) ? "x2,1S,x3" : "x6"))
      .join("/")} 1 10"]`;
  const all = [1, 2, 3, 4, 5];
  for (const tier of ["medium", "high"]) {
    await atTier(page, tier);
    const found = [];
    for (const rank of all) {
      for (const [name, ranks] of [
        ["all", all],
        ["without", all.filter((r) => r !== rank)],
        ["alone", [rank]],
      ]) {
        await loadPTN(page, walls(ranks));
        await turntable(page, [0, 75], 2.2);
        await keepFrame(page, name);
      }
      found.push({ rank, ...(await seenOf(page)) });
    }
    const what = `${tier}: ${found
      .map(({ rank, overlap, seen }) => `c${rank} ${seen} of ${overlap}`)
      .join(", ")}`;
    found.forEach(({ overlap, seen }) => {
      expect(overlap, what).toBeGreaterThan(200);
      expect(seen, what).toBeGreaterThanOrEqual(0.7 * overlap);
    });
  }
});

// High's frost blurs smoothly, and moves as smoothly as what it blurs: the
// frame copies filled with an edge from black to white, upright, through
// the middle of a frosted, all but clear glass flat (LONE_C3) seen from
// straight above (where the glass bends nothing), moved across the copy a
// quarter of a pixel at a time. Along the row through the flat's middle,
// its blurred edge (the front canvas, whose patch shows the copy) has no
// kinks, as a coarse mipmap level's texels magnified show (its second
// differences small for its height and width); and where it crosses
// halfway moves as far as the edge does, by much the same at each quarter
// pixel, not lagging and catching up (a coarse level, built afresh as what
// it holds moves, changes in steps). At frost 0.25, 0.5 and 0.75.
test("High's frost blurs smoothly and moves with what it blurs", async ({
  page,
}) => {
  await show(page, "classic", LONE_C3);
  await saveCopy(page, "classic", {
    player1flat: "#cfd8dc08",
    player1border: "#cfd8dc08",
  });
  await atTier(page, "high");
  await turntable(page, [0, 0], 2.6);
  const { middle, row, half } = await page.evaluate(async () => {
    const { camera, dimensions: d } = await window.app.$scene3d();
    const vm = window.__vm.BoardScene;
    const flat = vm.scene.snapshot().pieces.find((p) => p.square === "c3");
    const front = vm.front();
    const ratio = front.width / front.getBoundingClientRect().width;
    const at = (point) =>
      camera.project(vm.camera, point).map((v) => v * ratio);
    const top = flat.y + d.FLAT_THICKNESS;
    const [x, y] = at([flat.x, top, flat.z]);
    const [x1] = at([flat.x + d.FLAT_SIZE / 2, top, flat.z]);
    return { middle: x, row: Math.round(y), half: Math.abs(x1 - x) };
  });
  const height = await page.evaluate(
    () => window.__vm.BoardScene.$el.getContext("webgl2").drawingBufferHeight
  );
  const found = [];
  for (const frost of [0.25, 0.5, 0.75]) {
    await setMaterials(page, only("flat", { frost }));
    const crossings = [];
    let worst = 0;
    for (let step = 0; step <= 8; step++) {
      const edge = middle + step / 4;
      await page.evaluate((edge) => {
        const gl = window.__vm.BoardScene.$el.getContext("webgl2");
        const copy = gl.copyTexSubImage2D;
        gl.copyTexSubImage2D = function (...args) {
          copy.apply(this, args);
          const [target, level, xo, yo, , , w, h] = args;
          const fill = new Uint8Array(w * h * 4);
          for (let j = 0; j < h; j++) {
            for (let i = 0; i < w; i++) {
              const k = (j * w + i) * 4;
              // (each texel as much white as lies right of the edge)
              const v = Math.round(
                255 * Math.min(1, Math.max(0, xo + i + 1 - edge))
              );
              fill[k] = fill[k + 1] = fill[k + 2] = v;
              fill[k + 3] = 255;
            }
          }
          gl.texSubImage2D(
            target,
            level,
            xo,
            yo,
            w,
            h,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            fill
          );
        };
      }, edge);
      let profile;
      try {
        profile = await page.evaluate(
          ([from, to, row]) => {
            const vm = window.__vm.BoardScene;
            vm.scene.readPixel(0, 0);
            const data = vm
              .front()
              .getContext("2d")
              .getImageData(from, row, to - from, 1).data;
            return Array.from(
              { length: to - from },
              (_, i) =>
                0.2126 * data[i * 4] +
                0.7152 * data[i * 4 + 1] +
                0.0722 * data[i * 4 + 2]
            );
          },
          [
            Math.round(middle - 0.6 * half),
            Math.round(middle + 0.6 * half),
            row,
          ]
        );
      } finally {
        await page.evaluate(() => {
          const gl = window.__vm.BoardScene.$el.getContext("webgl2");
          delete gl.copyTexSubImage2D;
        });
      }
      const low = Math.min(...profile);
      const high = Math.max(...profile);
      const halfway = (low + high) / 2;
      const i = profile.findIndex((v) => v >= halfway);
      crossings.push(
        i - 1 + (halfway - profile[i - 1]) / (profile[i] - profile[i - 1])
      );
      for (let k = 1; k < profile.length - 1; k++) {
        worst = Math.max(
          worst,
          Math.abs(profile[k + 1] - 2 * profile[k] + profile[k - 1]) /
            (high - low)
        );
      }
    }
    const moves = crossings.slice(1).map((x, k) => x - crossings[k]);
    const mean = moves.reduce((a, b) => a + b, 0) / moves.length;
    // (the kinks for the blur's width: its radius, in pixels)
    const radius = frost * GLASS_BLUR * height;
    found.push({
      what: `frost ${frost}: crossings ${crossings
        .map((x) => x.toFixed(2))
        .join(",")}; kinks ${(worst * radius * radius).toFixed(2)}`,
      moved: crossings[crossings.length - 1] - crossings[0],
      fastest: Math.max(...moves) / mean,
      slowest: Math.min(...moves) / mean,
      kinks: worst * radius * radius,
    });
  }
  found.forEach(({ what, moved, fastest, slowest, kinks }) => {
    // (as far as the edge moved, 2 px, and at much the same pace)
    expect(Math.abs(moved - 2), what).toBeLessThan(0.2);
    expect(fastest, what).toBeLessThan(1.5);
    expect(slowest, what).toBeGreaterThan(0.6);
    expect(kinks, what).toBeLessThan(2.5);
  });
});

test("the outline is the same round glass", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1200 });
  await setUI(page, "highlightPieces", true);
  await setUI(page, "highlightSquares", false);
  await show(page, "classic", '[Size "6"]');
  await atTier(page, "medium");
  // The points round a1's flat, just outside its outline's middle, and the
  // square there with nothing on it
  const ring = async () => {
    const spots = await page.evaluate(async () => {
      const { dimensions: d } = await window.app.$scene3d();
      const shot = window.__vm.BoardScene.scene.snapshot();
      const { x, z } = shot.squares.find((q) => q.coord === "a1");
      const r = d.FLAT_SIZE / 2 + 0.0125;
      return [
        [r, 0],
        [-r, 0],
        [0, r],
        [0, -r],
      ].map(([u, v]) => ({ x: x + u, y: 0.001, z: z + v, half: 0 }));
    });
    return (await patches3D(page, spots)).map((p) => p.mean);
  };
  const play = async () => {
    await loadPTN(page, '[Size "6"]');
    await sceneAtRest(page);
    const bare = await ring();
    await page.evaluate(() =>
      window.app.$store.dispatch("game/INSERT_PLY", "a1")
    );
    await expect
      .poll(async () => (await stats(page)).moving, { timeout: 30000 })
      .toBe(0);
    await sceneAtRest(page);
    return {
      bare,
      lined: await ring(),
      outlines: (await stats(page)).outlines,
    };
  };
  const classic = await play();
  expect(classic.outlines, "classic's outline").toBeGreaterThan(0);
  await saveCopy(page, "classic", GLASS_COLORS);
  const glass = await play();
  expect(glass.outlines).toBe(classic.outlines);
  glass.lined.forEach((rgb, i) =>
    expect(
      apart(rgb, glass.bare[i]),
      `point ${i}: ${rgb}, the square ${glass.bare[i]}`
    ).toBeGreaterThanOrEqual(6)
  );
});

test("faded and mini glass pieces", async ({ page }) => {
  // An 8-stack on b3, three of it buried
  const TALL = '[Size "5"]\n[TPS "x4,1/x5/x,12121212,x3/x3,1S,x/x5 1 10"]';
  await setUI(page, "board3DBuried", "fade");
  await show(page, "classic", TALL);
  await saveCopy(page, "classic", GLASS_COLORS);
  await atTier(page, "medium");
  expect((await stats(page)).faded).toBeGreaterThan(0);
  // The faded pieces lie in the front canvas, as today's: the lowest of the
  // stack, seen from its side toward the camera
  const faded = await page.evaluate(async () => {
    const { camera, dimensions: d } = await window.app.$scene3d();
    const vm = window.__vm.BoardScene;
    vm.scene.readPixel(0, 0);
    const piece = vm.scene
      .snapshot()
      .pieces.filter((p) => p.faded)
      .sort((a, b) => a.y - b.y)[0];
    const eye = vm.camera.position;
    const towardZ = Math.sign(eye[2] - piece.z) || 1;
    const front = vm.front();
    const ratio = front.width / front.getBoundingClientRect().width;
    const [x, y] = camera.project(vm.camera, [
      piece.x,
      piece.y + d.FLAT_THICKNESS / 2,
      piece.z + (towardZ * d.FLAT_SIZE) / 2,
    ]);
    return front
      .getContext("2d")
      .getImageData(Math.floor(x * ratio), Math.floor(y * ratio), 1, 1).data[3];
  });
  expect(faded, "a faded piece in front").toBeGreaterThan(0);

  await setUI(page, "board3DBuried", "mini");
  await sceneAtRest(page);
  const shot = await snapshot(page);
  const mini = shot.pieces.filter((p) => p.scale < 1);
  expect(mini.length, "mini pieces").toBeGreaterThan(0);
  const s = await stats(page);
  expect(s.faded).toBe(0);
  // Every mesh drawn is glass, the mini pieces' too
  const kinds = new Set(shot.pieces.map((p) => p.color + p.kind));
  expect(s.glass.meshes).toBe(kinds.size);
});

test("a part turned to glass mid-move keeps the move and compiles nothing", async ({
  page,
}) => {
  const SCENE = "window.__vm.BoardScene.scene";
  await show(page, "classic", LONE_FLAT);
  await atTier(page, "medium");
  // A custom copy of classic, as it is
  await saveCopy(page, "classic", {});
  const theme = await page.evaluate(() =>
    JSON.parse(JSON.stringify(window.app.$store.state.ui.theme))
  );
  const play = async (change) => {
    await loadPTN(page, LONE_FLAT);
    await sceneAtRest(page);
    const before = (await stats(page)).programs;
    // (with the change, the clock held from the move's first frame, as
    // holdClockWhen holds it, so that the theme reaches the scene in flight
    // however long a frame takes to draw)
    await page.evaluate(
      (k) => window.__vm.BoardScene.scene.setTimeScale(k),
      change ? 0 : 0.25
    );
    await page.evaluate(() =>
      window.app.$store.dispatch("game/INSERT_PLY", "a1")
    );
    await expect
      .poll(async () => (await stats(page)).moving, { timeout: 30000 })
      .toBeGreaterThan(0);
    if (change) {
      // (any piece: the watch is on whether anything moves)
      const id = (await snapshot(page)).pieces.find(
        (p) => p.square === "d3"
      ).id;
      expect(
        await holdClockWhen(page, id, `${SCENE}.stats().moving > 0`, {
          scene: SCENE,
          step: 0.01,
        }),
        "held with the piece moving"
      ).toBe(true);
      await page.evaluate(
        (theme) =>
          window.app.$store.dispatch("ui/SET_THEME", {
            ...theme,
            colors: { ...theme.colors, player1flat: "#cfd8dc80" },
          }),
        theme
      );
      let moving = 0;
      await expect
        .poll(
          async () => {
            const s = await stats(page);
            moving = s.moving;
            return s.glass.meshes;
          },
          { timeout: 60000 }
        )
        .toBeGreaterThan(0);
      expect(moving, "moving when it turned to glass").toBeGreaterThan(0);
      await letClockGo(page, 0.25, SCENE);
    }
    await expect
      .poll(async () => (await stats(page)).moving, { timeout: 60000 })
      .toBe(0);
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
    const after = await stats(page);
    // Put back as it was
    await page.evaluate(
      (theme) => window.app.$store.dispatch("ui/SET_THEME", theme),
      theme
    );
    return {
      pieces: (await snapshot(page)).pieces,
      programs: after.programs - before,
      movingPrograms: after.movingPrograms,
    };
  };
  const plain = await play(false);
  const changed = await play(true);
  expect(changed.pieces).toEqual(plain.pieces);
  expect(changed.programs, "programs made").toBe(0);
});

test("a restored context keeps glass", async ({ page }) => {
  await show(page, "classic", LONE_FLAT);
  await saveCopy(page, "classic", GLASS_COLORS);
  await atTier(page, "high");
  await setMaterials(page, only("flat", { frost: 0.5 }));
  const d3 = async () => (await topOf(page, "d3", 0.2)).mean;
  const before = await d3();
  const glass = (await frameCalls(page)).glass;
  expect(glass.mode).toBe("screen");
  expect(glass.copyBytes).toBeGreaterThan(0);
  const lose = await page.evaluate(() => {
    const gl = window.__vm.BoardScene.$el.getContext("webgl2");
    window.__lose = gl.getExtension("WEBGL_lose_context");
    if (window.__lose) window.__lose.loseContext();
    return Boolean(window.__lose);
  });
  test.skip(!lose, "this browser can't lose a context on request");
  await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
  await page.evaluate(() => window.__lose.restoreContext());
  await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
  await atTier(page, "high");
  expect((await frameCalls(page)).glass).toEqual(glass);
  const after = await d3();
  expect(
    apart(after, before),
    `${after}, before ${before}`
  ).toBeLessThanOrEqual(1);
});
