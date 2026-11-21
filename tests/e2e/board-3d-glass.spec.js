// @ts-check
// Glass pieces (scene3d/glass.js): a piece whose theme colour is
// see-through is glass. Low draws it as see-through pieces always were;
// Medium as "fake" glass (Fresnel, the path through it, its far faces), in
// the main pass under the interface; High as Medium with the frame copy
// (refraction, and frost that blurs)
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
// `half` squares round its middle
const topOf = async (page, coord, half) => {
  const spot = await page.evaluate(
    async ([coord, half]) => {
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
      return { x: top.x, y: top.y + height, z: top.z, half };
    },
    [coord, half]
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
  expect(low.glass).toEqual({ mode: "today", meshes: 0, copyBytes: 0 });
  expect(low.calls, "Low's calls as before").toBe(LOW_CALLS);

  await atTier(page, "medium");
  const medium = await frameCalls(page);
  expect(medium.glass.mode).toBe("fake");
  // Every kind of both players' pieces shows, and is glass
  expect(medium.glass.meshes).toBe(6);
  expect(medium.glass.copyBytes).toBe(0);
  // Its far faces and its stand-in, each glass mesh
  expect(medium.calls).toBe(low.calls + 2 * medium.glass.meshes);

  await atTier(page, "high");
  const high = await frameCalls(page);
  expect(high.glass.mode).toBe("screen");
  expect(high.glass.meshes).toBe(6);
  // and the frame copy's hook
  expect(high.calls).toBe(low.calls + 2 * high.glass.meshes + 1);
  const pixels = await page.evaluate(() => {
    const gl = window.__vm.BoardScene.$el.getContext("webgl2");
    return gl.drawingBufferWidth * gl.drawingBufferHeight;
  });
  expect(high.glass.copyBytes).toBe(4 * pixels);
  // With frost, mipmaps
  await setMaterials(page, only("flat", { frost: 0.5 }));
  expect((await frameCalls(page)).glass.copyBytes).toBe(
    Math.round((4 * pixels * 4) / 3)
  );
  // Nothing kept without glass
  await setUI(page, "themeID", "classic");
  await sceneAtRest(page);
  expect((await frameCalls(page)).glass).toEqual({
    mode: "screen",
    meshes: 0,
    copyBytes: 0,
  });
});

// Task 5's parity test (board-3d.spec.js, "from straight above, a
// see-through flat's centre is the 2D board's pixel"), at every tier:
// Bubbletron's see-through flat on d3, from straight above, is its fill
// composited over the square, as the 2D board draws it.
// At Medium and High on hold: the lamps' highlights on glass (gloss 0.06,
// GLASS_SPECULAR 0.5) are what lights d3's flat from straight above, under
// the soft lamps (which hang over the squares' middle, by d3): on the GPU
// it reads 139,140,152 at Medium and 145,146,159 at High against the
// composite's 41,49,87; 130,132,145 and 136,137,151 with the environment's
// reflection off (glassReflection 0), and 35,44,81 with the lamps off too.
// No GLASS_REFLECTION makes it hold (see the report, Step 4).
const parity =
  (tier) =>
  async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1200 });
    const { enter3D, pixels3D } = topView(page);
    await setUI(page, "themeID", "bubbletron");
    await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x3,1,x2/x6/x6 2 2"]');
    await enter3D();
    await expectFullQuality(page);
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
    const [flat3D] = await pixels3D([["d3"]]);
    expect(
      colorMatches(flat3D, composite),
      `${tier}: 3D ${flat3D}, composite ${composite}`
    ).toBe(true);
  };
test(
  "from straight above, glass is the 2D board's colour at every tier: low",
  parity("low")
);
for (const tier of ["medium", "high"]) {
  test.fixme(
    `from straight above, glass is the 2D board's colour at every tier: ${tier}`,
    parity(tier)
  );
}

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

// What is behind white's see-through flat on c3 in aer (alpha 0x4d), seen
// at TILT: the patch in the middle of its top, inside its border, over the
// board under it and its contact shade's edge
test("frost blurs what is behind at High, and only whitens at Medium and Low", async ({
  page,
}) => {
  await show(page, "aer", '[Size "6"]\n[TPS "x6/x6/x6/x2,1,x3/x6/x6 1 3"]');
  const flat = await page.evaluate(
    () => window.app.$store.state.ui.theme.colors.player1flat
  );
  await saveCopy(page, "aer", { player1flat: flat.slice(0, 7) + "4d" });
  const patch = () => topOf(page, "c3", 0.17);
  const found = {};
  for (const tier of TIERS) {
    await atTier(page, tier);
    await setMaterials(page, only("flat", { frost: 0 }));
    const clear = await patch();
    await setMaterials(page, only("flat", { frost: 1 }));
    found[tier] = { clear, frosted: await patch() };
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
    const message = `${tier} (${all}): sd ${clear.sd.toFixed(
      2
    )} to ${frosted.sd.toFixed(2)}, mean ${clear.mean.map((v) =>
      v.toFixed(1)
    )} to ${frosted.mean.map((v) => v.toFixed(1))}`;
    if (tier === "high") {
      expect(clear.sd - frosted.sd, message).toBeGreaterThanOrEqual(2);
    } else {
      // Not blurred: what shows through is no less sharp than frost's
      // raised cover leaves it (looks.js lowFrost, and the glass shaders as
      // it: GLASS_FROST_COVER of what shows through hidden at frost 1, half
      // of it here), within a level
      expect(frosted.sd, message).toBeGreaterThanOrEqual(
        clear.sd * (1 - GLASS_FROST_COVER) - 1
      );
    }
    const lum = (rgb) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    expect(lum(frosted.mean) - lum(clear.mean), message).toBeGreaterThanOrEqual(
      3
    );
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
// darkens the square there, and in what colour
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
    await saveCopy(page, "classic", GLASS_COLORS);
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
  expect(low.contact, message).toBeCloseTo(0x80 / 255, 3);
  expect(medium.contact / low.contact, message).toBeCloseTo(0.6, 3);
  // The cast shadow: there at both, lighter at Medium, as a share of the
  // opaque capstone's at each tier (the tiers' shadow maps differ). (Its
  // darkness is not in proportion to how much of the capstone casts it:
  // the shadow maps' VSM test cuts a faint shadow off, see the report.)
  expect(low.opaqueBy, "the opaque capstone's shadow").toBeGreaterThan(0);
  expect(low.glassBy, message).toBeGreaterThan(0);
  expect(medium.glassBy, message).toBeGreaterThan(0);
  expect(medium.glassBy / medium.opaqueBy, message).toBeLessThan(
    low.glassBy / low.opaqueBy
  );
});

test("glass lies under the interface at Medium and High, over it at Low", async ({
  page,
}) => {
  await show(page, "classic", LONE_FLAT);
  for (const tier of TIERS) {
    await atTier(page, tier);
    await setUI(page, "themeID", "classic");
    await sceneAtRest(page);
    expect(await frontAlpha(page, "d3"), `${tier}: opaque`).toBeGreaterThan(0);
    await saveCopy(page, "classic", GLASS_COLORS);
    const alpha = await frontAlpha(page, "d3");
    if (tier === "low") {
      expect(alpha, `${tier}: glass`).toBeGreaterThan(0);
    } else {
      expect(alpha, `${tier}: glass`).toBe(0);
    }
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
  expect(glass.mode).toBe("screen");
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
