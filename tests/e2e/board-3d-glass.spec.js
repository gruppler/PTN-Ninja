// @ts-check
// Glass pieces (scene3d/glass.js): a piece whose theme colour is
// see-through is glass. Low draws it as see-through pieces always were;
// Medium and High as "fake" glass (Fresnel, the path through it, its far
// faces). At every tier it is drawn in the front pass, over the interface,
// as an opaque piece is.
const { test, expect, loadPTN } = require("./helpers");
const { compositeColors } = require("../../src/themes.js");
const { emptyMaterialSet } = require("../../src/utils/materials.js");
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
      "board3DPieceBorders",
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
  expect(low.glass).toMatchObject({ mode: "today", meshes: 0 });
  expect(low.calls, "Low's calls as before").toBe(LOW_CALLS);

  // Medium and High draw glass alike (High's refraction could not lie over
  // the interface: glass.js)
  for (const tier of ["medium", "high"]) {
    await atTier(page, tier);
    const drawn = await frameCalls(page);
    expect(drawn.glass.mode, tier).toBe("fake");
    // Every kind of both players' pieces shows, and is glass
    expect(drawn.glass.meshes, tier).toBe(6);
    // Its far faces, each glass mesh: 33
    expect(drawn.calls, tier).toBe(low.calls + drawn.glass.meshes);
  }
  // None without glass
  await setUI(page, "themeID", "classic");
  await sceneAtRest(page);
  expect((await frameCalls(page)).glass).toMatchObject({
    mode: "fake",
    meshes: 0,
  });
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

// As the view eases from the default tilt to straight above, the shine
// fades with it, frame by frame: on the top of d2's glass flat, the
// brightness the shine adds (the frame drawn as it is, against the same
// frame with glassShine 0) falls steadily to nothing, and what is shown
// changes by no step between two frames
test("glass's shine eases as the view does", async ({ page }) => {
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

// Piece Borders on a glass flat at Medium: Ring draws the border round its
// top, Edge a band on its narrow faces too, None neither. White's flat on d3,
// glass (GLASS) with an opaque pink border; its rim toward the camera, and
// its narrow face there just under the top's rounding, in Edge's band (at
// the widest edgeBand)
test("Piece Borders draw on glass at Medium", async ({ page }) => {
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
      await setUI(page, "board3DPieceBorders", mode);
      await sceneAtRest(page);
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

test("glass surfaces look the same at every tier", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1200 });
  await show(page, "classic", LONE_FLAT, [0, 0]);
  await saveCopy(page, "classic", { board1: "#90a4ae80" });
  expect((await snapshot(page)).looks.surfaces.board1.texture).toBe("glass");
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
// c3, seen at TILT: black's opaque flat under it, black with a white border,
// whose border's edge is a sharp line seen through the glass's top. Read
// over the glass's top inside its rounded edge, which takes in that line,
// with glass's shine off (no lamp highlight in the patch: glassShine 0) and
// no stack contact (stackStrength 0), so that only what shows through
// changes: frost 1 against frost 0, at each tier
test("frost whitens what is behind glass at every tier, and blurs it at none", async ({
  page,
}) => {
  await show(
    page,
    "classic",
    '[Size "6"]\n[TPS "x6/x6/x6/x2,21,x3/x6/x6 1 3"]'
  );
  // (borders wide enough to reach in over the flats' tops)
  const vars = await page.evaluate(
    () => window.app.$store.getters["ui/theme"]("classic").vars
  );
  await saveCopy(
    page,
    "classic",
    {
      player1flat: "#cfd8dc4d",
      player1border: "#cfd8dc4d",
      player2flat: "#000000",
      player2border: "#ffffff",
    },
    { vars: { ...vars, "piece-border-width": 6 } }
  );
  await page.evaluate(() =>
    window.__vm.BoardScene.scene.setTuning({ glassShine: 0, stackStrength: 0 })
  );
  const found = {};
  try {
    const patch = async () => {
      const half = await page.evaluate(async () => {
        const { dimensions: d } = await window.app.$scene3d();
        return d.FLAT_SIZE / 2 - d.FLAT_RADIUS - 0.005;
      });
      return topOf(page, "c3", half);
    };
    for (const tier of TIERS) {
      await atTier(page, tier);
      await setMaterials(page, only("flat", { frost: 0 }));
      const clear = await patch();
      await setMaterials(page, only("flat", { frost: 1 }));
      found[tier] = { clear, frosted: await patch() };
    }
  } finally {
    await page.evaluate(() => window.__vm.BoardScene.scene.setTuning({}));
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
    // Not blurred: no less sharp than the cover leaves it, within a level
    expect(frosted.sd, all).toBeGreaterThanOrEqual(covered - 1);
    const lum = (rgb) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    expect(lum(frosted.mean) - lum(clear.mean), all).toBeGreaterThanOrEqual(3);
  }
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
// 0xcc): at 0x80 a see-through piece casts too little of its shadow
// (materials.js SEE_THROUGH_SHADOW_POWER, so that the board seen through it
// from straight above is the 2D board's) for the shadow maps' VSM test to
// keep any of it there.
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
  // differ); no darker at Medium than at Low. (Its darkness is not in
  // proportion to how much of the capstone casts it, GLASS_SHADOW less at
  // Medium: the shadow maps' VSM test cuts a faint shadow off. Measured on
  // the GPU: 0.154 of the opaque capstone's at Low, 0.157 at Medium.)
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

// An opaque piece behind glass shows through it: white's see-through flat
// on black's opaque flat on c3, the glass's top read at TILT, with the
// lower flat black and then white
test("an opaque piece behind glass shows through it at every tier", async ({
  page,
}) => {
  await show(
    page,
    "classic",
    '[Size "6"]\n[TPS "x6/x6/x6/x2,21,x3/x6/x6 1 3"]'
  );
  const read = async () => {
    const half = await page.evaluate(async () => {
      const { dimensions: d } = await window.app.$scene3d();
      return d.FLAT_SIZE / 2 - d.FLAT_RADIUS - 0.02;
    });
    return (await topOf(page, "c3", half)).mean;
  };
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
    const lum = (rgb) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    expect(
      lum(found[1]) - lum(found[0]),
      `${tier}: on black ${found[0]}, on white ${found[1]}`
    ).toBeGreaterThan(60);
  }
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
  expect(glass.mode).toBe("fake");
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
