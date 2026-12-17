// @ts-check
// The 3D board's materials (ui.board3DMaterials, the store's ui/materials):
// each slot reaching its part of the scene, glass, and today's look kept
// where nothing is set
const {
  test,
  expect,
  loadPTN,
  PLAIN_THEMES,
  themeMaterials,
} = require("./helpers");
const { compositeColors } = require("../../src/themes.js");
const { packMaterial, patternScale } = require("../../src/scene3d/textures.js");
const { squarePattern } = require("../../src/scene3d/layout.js");
const {
  DEFAULTS,
  DEFAULT_CAVITY,
  LAYING_FIELDS,
  ORIENTATION_LAYINGS,
  emptyMaterialSet,
  textureDefaults,
} = require("../../src/utils/materials.js");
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
  rendererKind,
  saveTheme,
  holdClockWhen,
  letClockGo,
} = require("./scene-helpers");

useWebGLArgs(test);

// Software rendering can take seconds to draw a frame
test.describe.configure({ timeout: 180000 });

// White's flat on d3, white's wall on b2, black's capstone on c4
const POSITION = '[Size "6"]\n[TPS "x6/x6/x2,2C,x3/x3,1,x2/x,1S,x4/x6 1 5"]';
// White's flat alone on d3 (the see-through tests' position)
const LONE_FLAT = '[Size "6"]\n[TPS "x6/x6/x6/x3,1,x2/x6/x6 1 3"]';
const TILT = [0, 0.65];
// The custom themes the tests save (saveTheme) start with this
const SAVED = "materials-test";

// Today's look, recorded at 14f0ce4c (before materials reached the scene)
// at TILT, 1600 x 1200, POSITION, by spotsOf's spots: the same on the GPU and
// under software rendering
const RECORDED = {
  classic: {
    top: [206, 215, 219],
    edge: [110, 111, 112],
    wall: [93, 97, 99],
    cap: [30, 40, 45],
    light: [141, 160, 170],
    dark: [136, 156, 167],
    frame: [94, 122, 136],
    table: [97, 126, 140],
    panel: [118, 141, 153],
  },
  // (aer's panel, board3 #b6cdcf88, is see-through: drawn opaque, as 2D
  // composites it)
  aer: {
    top: [244, 237, 198],
    edge: [115, 110, 83],
    wall: [111, 107, 89],
    cap: [54, 71, 69],
    light: [187, 211, 211],
    dark: [185, 209, 209],
    frame: [197, 216, 216],
    table: [203, 223, 223],
  },
};
const TODAY = { gpu: RECORDED, software: RECORDED };

// The spots, in the room, at the view now, each a patch3D: on POSITION (or
// LONE_FLAT, which has only the flat's), the top of d3's flat 0.15 in from
// its left edge, the middle of its edge face nearest the camera, its rim
// (0.005 in from the top's outline, on that side) and its top's far
// rounding (0.02 in, on the far side); the middle of the broad face of b2's
// wall nearest the camera; the side of c4's capstone toward the camera,
// half way up; the middles of the empty a6 (light), b6 (dark) and b5; the
// frame's top left of a1; the table left of the frame, half way up it; and
// the panel beside the reserve's first column, between two of its piles
const spotsOf = (page) =>
  page.evaluate(async () => {
    const { dimensions: d } = await window.app.$scene3d();
    const vm = window.__vm.BoardScene;
    const shot = vm.scene.snapshot();
    const layout = vm.layout;
    const eye = vm.camera.position;
    const square = (coord) => {
      const { x, z } = shot.squares.find((q) => q.coord === coord);
      return { x, z };
    };
    const piece = (coord) => shot.pieces.find((p) => p.square === coord);
    // A piece's local x and z in the room, by its yaw
    const axes = (yaw) => ({
      x: [Math.cos(yaw), -Math.sin(yaw)],
      z: [Math.sin(yaw), Math.cos(yaw)],
    });
    const toCamera = (x, z, v) => v[0] * (eye[0] - x) + v[1] * (eye[2] - z);
    // Of each direction and its opposite, the one most toward the camera
    const toward = (x, z, dirs) =>
      dirs
        .flatMap((v) => [v, [-v[0], -v[1]]])
        .sort((a, b) => toCamera(x, z, b) - toCamera(x, z, a))[0];
    const at = (p, v, k) => [p.x + v[0] * k, p.z + v[1] * k];
    // How far below the top a rounded edge is, `inset` in from the outline
    const r = d.FLAT_RADIUS;
    const drop = (inset) => r - Math.sqrt(r * r - (r - inset) ** 2);
    const spots = {};
    const flat = piece("d3");
    if (flat) {
      const fa = axes(flat.yaw || 0);
      const near = toward(flat.x, flat.z, [fa.x, fa.z]);
      const far = [-near[0], -near[1]];
      const across = Math.abs(near[0]) > Math.abs(near[1]) ? fa.z : fa.x;
      const left = across[0] < 0 ? across : [-across[0], -across[1]];
      const top = flat.y + d.FLAT_THICKNESS;
      const [tx, tz] = at(flat, left, d.FLAT_SIZE / 2 - 0.15);
      const [ex, ez] = at(flat, near, d.FLAT_SIZE / 2);
      const [rx, rz] = at(flat, near, d.FLAT_SIZE / 2 - 0.005);
      const [fx, fz] = at(flat, far, d.FLAT_SIZE / 2 - 0.02);
      spots.top = { x: tx, y: top, z: tz, half: 0.03 };
      spots.edge = {
        x: ex,
        y: flat.y + d.FLAT_THICKNESS / 2,
        z: ez,
        half: 0.01,
      };
      spots.rim = { x: rx, y: top - drop(0.005), z: rz, half: 0 };
      spots.farEdge = { x: fx, y: top - drop(0.02), z: fz, half: 0 };
      spots.centre = { x: flat.x, y: top, z: flat.z, half: 0.05 };
    }
    const wall = piece("b2");
    if (wall) {
      // A wall's broad faces face its own x, turned by its yaw
      const wn = toward(wall.x, wall.z, [axes(wall.yaw || 0).x]);
      const [wx, wz] = at(wall, wn, d.FLAT_THICKNESS / 2);
      spots.wall = { x: wx, y: wall.y + d.FLAT_SIZE / 2, z: wz, half: 0.01 };
    }
    const cap = piece("c4");
    if (cap) {
      const out = [eye[0] - cap.x, eye[2] - cap.z];
      const length = Math.hypot(...out);
      const [cx, cz] = at(
        cap,
        out.map((v) => v / length),
        d.CAP_DIAMETER / 2
      );
      spots.cap = { x: cx, y: cap.y + d.CAP_HEIGHT / 2, z: cz, half: 0.01 };
    }
    spots.light = { ...square("a6"), y: 0, half: 0.15 };
    spots.dark = { ...square("b6"), y: 0, half: 0.15 };
    spots.b5 = { ...square("b5"), y: 0, half: 0.15 };
    spots.frame = {
      x: (layout.frame.x0 - layout.size / 2) / 2,
      y: d.LIP,
      z: square("a1").z,
      half: 0.04,
    };
    spots.table = {
      x: layout.frame.x0 - 0.3,
      y: d.LIP - d.FRAME_DEPTH,
      z: layout.center.z,
      half: 0.05,
    };
    if (layout.panel) {
      spots.panel = { x: layout.panel.x0 + 0.12, y: 0, z: 0, half: 0.05 };
    }
    return spots;
  });

// Each named spot's mean, as shown now
const read = async (page, names) => {
  const spots = await spotsOf(page);
  const found = names.filter((name) => spots[name]);
  const patches = await patches3D(
    page,
    found.map((name) => spots[name])
  );
  const out = {};
  found.forEach((name, i) => (out[name] = patches[i].mean));
  return out;
};
const SPOTS = Object.keys(RECORDED.classic);

// The most two colours differ by in any channel
const apart = (a, b) =>
  Math.max(...[0, 1, 2].map((c) => Math.abs(a[c] - b[c])));

// The scene's view: the tilt, Board's copy and the stored one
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
  await view(page, rotation);
};
const selectTheme = async (page, theme) => {
  await setUI(page, "themeID", theme);
  await page.evaluate(() => new Promise((r) => window.app.$nextTick(r)));
  await sceneAtRest(page);
};
// A copy of a built-in theme with `colors` changed (and `more`), saved and
// selected
const saveCopy = async (page, base, colors, more = {}) => {
  const theme = await page.evaluate((base) => {
    const t = window.app.$store.getters["ui/theme"](base);
    return JSON.parse(JSON.stringify(t));
  }, base);
  await saveTheme(page, {
    ...theme,
    ...more,
    id: `${SAVED}-${base}`,
    name: `Materials test ${base}`,
    isBuiltIn: false,
    colors: { ...theme.colors, ...colors },
  });
  await page.evaluate(() => new Promise((r) => window.app.$nextTick(r)));
  await sceneAtRest(page);
};

const PIECE_SLOTS = ["flat", "flatEdge", "flatBorder", "cap", "capBorder"];
const BOARD_SLOTS = ["board", "board1", "board2", "panel", "frame"];
// A set with every slot its default (an empty material) but `slot`, which
// has `material`: so that no slot takes it from another. `slot` is a board
// slot, "all", or a piece slot for both players (sync on).
const only = (slot, material) => {
  const set = emptyMaterialSet();
  set.all = {};
  BOARD_SLOTS.forEach((s) => (set[s] = {}));
  PIECE_SLOTS.forEach((s) => (set.players[1][s] = {}));
  if (PIECE_SLOTS.includes(slot)) {
    set.players[1][slot] = material;
  } else {
    set[slot] = material;
  }
  return set;
};

const stats = (page) =>
  page.evaluate(() => window.__vm.BoardScene.scene.stats());
const snapshot = (page) =>
  page.evaluate(() => window.__vm.BoardScene.scene.snapshot());

let viewport = null;
test.beforeEach(async ({ page }) => {
  // The opening explorer never answers: its suggestions, live data from a
  // service, would be drawn on the squares these tests measure
  await page.route(/takexplorer/, (route) => route.abort());
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await sceneQuality(page, { full: true });
  await resetView3D(page);
  await setUI(page, "board3DRotation", "tilt");
  await setUI(page, "board3DMaterials", emptyMaterialSet());
  viewport = page.viewportSize();
  await page.setViewportSize({ width: 1600, height: 1200 });
});

test.afterEach(async ({ page }) => {
  // (the page is the worker's, shared with the specs after this one: the
  // explorer answers them again)
  await page.unroute(/takexplorer/);
  // (the specs' baseline back: helpers.js PLAIN_THEMES without their
  // materials)
  for (const id of PLAIN_THEMES) {
    await themeMaterials(page, id, false);
  }
  // (a clock a failed test left held let go too)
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
  await setUI(page, "boardTransform", [0, 0]);
  await page.evaluate(async () => {
    const { state, dispatch } = window.app.$store;
    for (const key of [
      "perspective",
      "board3DBuried",
      "board3DZoom",
      "unplayedPieces",
      "board3DMyMaterials",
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

for (const theme of ["classic", "aer"]) {
  test(`with no materials the scene draws as it did: ${theme}`, async ({
    page,
  }) => {
    const today = TODAY[await rendererKind(page)][theme];
    await show(page, theme);
    const shown = await read(page, Object.keys(today));
    Object.entries(today).forEach(([spot, rgb]) =>
      expect(
        apart(shown[spot], rgb),
        `${theme} ${spot}: ${shown[spot]}, today ${rgb}`
      ).toBeLessThan(2)
    );
  });
}

// The see-through surfaces of built-in themes, recorded at 14f0ce4c (ignis
// and aether again at 55b8c103, below) as RECORDED is, by surfaceSpotsOf's
// spots (on the GPU; software rendering was within 0.4 levels of it at each):
// a see-through surface is drawn as today's composite, at its own roughness.
// (They were glass until task 47, drawn opaque all the same; a board colour
// is never glass now.) The corner of b2, c2, b3 and c3 and d1 are where the
// lamps mirror in a glossy board at TILT.
const SURFACES_TODAY = {
  // The board (board1 #b81f34aa, board2 #ab1d30aa) and the panel (board3
  // #c72a4088) are see-through. Recorded again with soft lamps (Task 5,
  // lights.js LAMP_SPREAD and LAMP_GAIN): every spot came about a level
  // darker in green and blue (e1 by 2, from 149.2,28,48), the sharp lamps'
  // lift gone.
  ignis: {
    corner: [180, 56, 55.3],
    d1: [163.1, 29, 50],
    a1: [148.9, 26, 47],
    c5: [179, 44.7, 51],
    f6: [148.9, 26, 47],
    e1: [149, 26, 47],
    panel: [127.8, 27, 50],
    panelFar: [127, 27, 49],
  },
  // The light squares (board1 #858585cc) are see-through
  retro: {
    corner: [122.1, 122.1, 122.1],
    d1: [125, 125, 125],
    c5: [126, 126, 126],
  },
  // The frame (secondary #777777cc) is see-through
  backlit: {
    frameTop: [118, 118, 118],
    frameFace: [50, 50, 50],
  },
  // The panel (board3 #b6cdcf88) is see-through
  aer: {
    panel: [187, 209, 210],
    panelNear: [186, 207.8, 208.7],
    panelFar: [186, 207.6, 208.4],
  },
  // The panel (board3 #00000000) is see-through. Recorded again with soft
  // lamps (Task 5): it came 1 to 2 levels darker (from 6, 6 and 5).
  aether: {
    panel: [4, 4, 4],
    panelNear: [4, 4, 4],
    panelFar: [4, 4, 4],
  },
};

// SURFACES_TODAY's spots, in the room, at the view now: the corner where
// b2, c2, b3 and c3 meet; the middles of d1 (most of it), a1, c5, f6 and
// e1; the frame's top 0.15 in from its near edge, and its near face 0.85 of
// the way down it; and the panel beside the reserve's first column, half
// way, by a1 and by a6
const surfaceSpotsOf = (page) =>
  page.evaluate(async () => {
    const { dimensions: d } = await window.app.$scene3d();
    const vm = window.__vm.BoardScene;
    const shot = vm.scene.snapshot();
    const layout = vm.layout;
    const eye = vm.camera.position;
    const square = (coord) => {
      const { x, z } = shot.squares.find((q) => q.coord === coord);
      return { x, z };
    };
    const b2 = square("b2");
    const c3 = square("c3");
    const f = layout.frame;
    const x = (f.x0 + f.x1) / 2;
    const near =
      Math.abs(eye[2] - f.z1) < Math.abs(eye[2] - f.z0) ? f.z1 : f.z0;
    const inward = near === f.z1 ? -1 : 1;
    const spots = {
      corner: { x: (b2.x + c3.x) / 2, y: 0, z: (b2.z + c3.z) / 2, half: 0.1 },
      d1: { ...square("d1"), y: 0, half: 0.3 },
      frameTop: { x, y: d.LIP, z: near + inward * 0.15, half: 0.05 },
      frameFace: { x, y: d.LIP - d.FRAME_DEPTH * 0.85, z: near, half: 0.004 },
    };
    ["a1", "c5", "f6", "e1"].forEach(
      (coord) => (spots[coord] = { ...square(coord), y: 0, half: 0.15 })
    );
    if (layout.panel) {
      const px = layout.panel.x0 + 0.12;
      spots.panel = { x: px, y: 0, z: 0, half: 0.05 };
      spots.panelNear = { x: px, y: 0, z: square("a1").z, half: 0.05 };
      spots.panelFar = { x: px, y: 0, z: square("a6").z, half: 0.05 };
    }
    return spots;
  });

for (const theme of Object.keys(SURFACES_TODAY)) {
  test(`a see-through surface draws as it did: ${theme}`, async ({ page }) => {
    const today = SURFACES_TODAY[theme];
    await show(page, theme);
    const spots = await surfaceSpotsOf(page);
    const names = Object.keys(today);
    const patches = await patches3D(
      page,
      names.map((name) => spots[name])
    );
    names.forEach((name, i) =>
      expect(
        apart(patches[i].mean, today[name]),
        `${theme} ${name}: ${patches[i].mean}, today ${today[name]}`
      ).toBeLessThan(2)
    );
    // None of them glass (task 47)
    const { looks } = await snapshot(page);
    const glass = Object.entries(looks.surfaces).filter(
      ([, look]) => look && look.texture === "glass"
    );
    expect(glass.length, "glass surfaces").toBe(0);
  });
}

// Metal with no pattern, no relief and no sheen: its metalness (the
// texture's, no setting of its own) alone apart from a plain part. (Metal's
// own piece look has Sheen 0.6: with the sheen layer's roughness lowered to
// 0.2 and then 0.15 (ca2c7e4f, bcf86ef8), its sheen lifted the wall's face,
// seen at a slant, from 86 to 96, next to the plain wall's 93, 97, 99, and
// the wall's change read 3 levels where it had read 12 (task 36 fix 2).)
const METAL = { texture: "metal", pattern: 0, bump: 0, sheen: 0 };
// Each case's slot's metal changes the spots it names, and every other
// spot stays
const SLOT_CASES = {
  "a piece's slots": [
    ["classic", "flat", ["top", "wall"]],
    ["classic", "flatEdge", ["edge"]],
    ["classic", "flatBorder", ["rim"]],
    ["classic", "cap", ["cap"]],
  ],
  "the frame's and the panel's slots": [
    ["classic", "frame", ["frame"]],
    ["classic", "panel", ["panel"]],
  ],
  "the squares' slots": [
    ["aer", "board1", ["light"]],
    ["aer", "board2", ["dark"]],
  ],
};
for (const [title, cases] of Object.entries(SLOT_CASES)) {
  test(`each slot reaches its part: ${title}`, async ({ page }) => {
    const names = [...SPOTS, "rim"];
    await show(page, cases[0][0]);
    const base = await read(page, names);
    for (const [id, slot, changed] of cases) {
      await setMaterials(page, only(slot, METAL));
      const shown = await read(page, names);
      Object.keys(base).forEach((spot) => {
        const by = apart(shown[spot], base[spot]);
        if (changed.includes(spot)) {
          expect(by, `${id} ${slot}: ${spot} changes`).toBeGreaterThanOrEqual(
            6
          );
        } else {
          expect(by, `${id} ${slot}: ${spot} stays`).toBeLessThan(2);
        }
      });
    }
  });
}

// What the scene writes for a square's ground and its shape (snapshot's
// squares: the ground's, and `shape`'s, null with no shape): its slot, its
// numbers and its pattern
const layersOf = async (page) =>
  Object.fromEntries(
    (await snapshot(page)).squares.map((q) => [
      q.coord,
      {
        dark: q.dark,
        ground: { material: q.material, look: [...q.numbers, ...q.pattern] },
        shape: q.shape && {
          material: q.shape.material,
          look: [...q.shape.numbers, ...q.shape.pattern],
        },
      },
    ])
  );
const WOOD_GROUND = { texture: "wood", pattern: 0.9, roughness: 0.3 };

// On a styled board each square's shape takes its square's slot and its
// ground the slot whose colour it is drawn in: under a light square Dark
// Squares', under a checkered theme's dark square Light Squares'. With no
// style the whole square is its own slot's.
test("a styled board's ground takes the slot its colour comes from", async ({
  page,
}) => {
  await sceneQuality(page, { full: false });
  // Essence: grid2, not checkered
  await show(page, "essence");
  const base = await layersOf(page);
  Object.entries(base).forEach(([coord, q]) => {
    expect(q.ground.material, `essence ${coord} ground`).toBe("board2");
    expect(q.shape.material, `essence ${coord} shape`).toBe("board1");
  });
  for (const [slot, changed, kept] of [
    ["board2", "ground", "shape"],
    ["board1", "shape", "ground"],
  ]) {
    await setMaterials(page, only(slot, WOOD_GROUND));
    const now = await layersOf(page);
    Object.entries(now).forEach(([coord, q]) => {
      expect(
        q[changed].look,
        `essence ${slot}: ${coord}'s ${changed} changes`
      ).not.toEqual(base[coord][changed].look);
      expect(q[kept].look, `essence ${slot}: ${coord}'s ${kept} stays`).toEqual(
        base[coord][kept].look
      );
    });
  }
  // Aer: grid2, checkered
  await setMaterials(page, emptyMaterialSet());
  await selectTheme(page, "aer");
  const aer = await layersOf(page);
  expect(Object.values(aer).some((q) => q.dark)).toBe(true);
  Object.entries(aer).forEach(([coord, q]) => {
    expect(q.ground.material, `aer ${coord} ground`).toBe(
      q.dark ? "board1" : "board2"
    );
    expect(q.shape.material, `aer ${coord} shape`).toBe(
      q.dark ? "board2" : "board1"
    );
  });
  await setMaterials(page, only("board1", WOOD_GROUND));
  const aerWood = await layersOf(page);
  Object.entries(aerWood).forEach(([coord, q]) => {
    // Light Squares' wood: light squares' shapes and dark squares' grounds
    const [changed, kept] = q.dark ? ["ground", "shape"] : ["shape", "ground"];
    expect(q[changed].look, `aer ${coord}'s ${changed}`).not.toEqual(
      aer[coord][changed].look
    );
    expect(q[kept].look, `aer ${coord}'s ${kept}`).toEqual(
      aer[coord][kept].look
    );
  });
  // Classic: no style, checkered; and a copy of it not checkered
  await setMaterials(page, emptyMaterialSet());
  await selectTheme(page, "classic");
  Object.entries(await layersOf(page)).forEach(([coord, q]) => {
    expect(q.shape, `classic ${coord}`).toBeNull();
    expect(q.ground.material, `classic ${coord}`).toBe(
      q.dark ? "board2" : "board1"
    );
  });
  await saveCopy(page, "classic", {}, { boardChecker: false });
  const plain = await layersOf(page);
  Object.entries(plain).forEach(([coord, q]) => {
    expect(q.shape, `plain ${coord}`).toBeNull();
    expect(q.ground.material, `plain ${coord}`).toBe("board1");
  });
  await setMaterials(page, only("board2", WOOD_GROUND));
  expect(await layersOf(page), "plain: Dark Squares draws nothing").toEqual(
    plain
  );
});

// What shows: on Essence from straight above, Dark Squares' stone at full
// Contrast and Light Squares' none, the strip of ground between two squares
// shows the pattern and a square's middle does not
test("the ground between a styled board's squares shows Dark Squares' pattern", async ({
  page,
}) => {
  await show(page, "essence", '[Size "6"]', [0, 0]);
  const spots = async () => {
    const shot = await snapshot(page);
    const at = (coord) => shot.squares.find((q) => q.coord === coord);
    const [c3, d3] = [at("c3"), at("d3")];
    return [
      // (the ground between c3 and d3: grid2's gap, 0.06 of a square, but
      // for the edges' antialiasing; along the middle half of the edge)
      { x: (c3.x + d3.x) / 2, y: 0, z: c3.z, halves: [0.012, 0.25] },
      { x: c3.x, y: 0, z: c3.z, half: 0.25 },
    ];
  };
  const read = async () => {
    const [strip, middle] = await patches3D(page, await spots());
    return { strip: strip.sd, middle: middle.sd };
  };
  const plain = await read();
  await setMaterials(page, {
    ...only("board2", { texture: "stone", pattern: 1 }),
    board1: { texture: "none" },
  });
  const stone = await read();
  expect(
    stone.strip,
    `the strip's spread: ${stone.strip}, plain ${plain.strip}`
  ).toBeGreaterThan(Math.max(1.5, 2 * plain.strip));
  expect(
    stone.middle,
    `the middle's spread: ${stone.middle}, plain ${plain.middle}`
  ).toBeLessThan(plain.middle + 0.5);
});

// Player 1's flat on d3, in a material of its own (its edges and border
// take it too), one field at a time from its default to its far end (with
// `more` beside it)
const fieldChanges = async (page, fields) => {
  await show(page, "classic", LONE_FLAT);
  const names = ["top", "edge", "farEdge"];
  const base = await read(page, names);
  const out = [];
  for (const [field, value, more = {}] of fields) {
    const set = emptyMaterialSet();
    set.players[1].flat = { [field]: value, ...more };
    await setMaterials(page, set);
    const shown = await read(page, names);
    // Sheen shows on the faces seen at a slant, not on the top
    const where = field === "sheen" ? ["edge", "farEdge"] : names;
    out.push({
      field,
      value,
      by: Math.max(...where.map((n) => apart(shown[n], base[n]))),
      shown,
    });
  }
  return out;
};

// (Metal plain, at the default roughness: its metalness alone)
test("Metal's metalness, sheen and clearcoat each change a piece", async ({
  page,
}) => {
  const changes = await fieldChanges(page, [
    ["texture", "metal", { pattern: 0, bump: 0, roughness: 0.5 }],
    ["sheen", 1],
    ["clearcoat", 1],
  ]);
  changes.forEach(({ field, value, by, shown }) =>
    expect(
      by,
      `${field} ${value}: ${JSON.stringify(shown)}`
    ).toBeGreaterThanOrEqual(3)
  );
});

// White's flat alone on d1, where a lamp's mirror point lands at TILT
const MIRROR_FLAT = '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x3,1,x2 1 3"]';
// White's flat alone on c3, the middle of a 5x5, where the key lamp's mirror
// point lands from straight above
const MIDDLE_FLAT = '[Size "5"]\n[TPS "x5/x5/x2,1,x2/x5/x5 1 3"]';
// How far apart the brightest row of MIRROR_FLAT's top reads, in levels,
// at least, between roughness 0 and 1, and 0 and 0.25. Measured on the GPU
// with the lamps lamp-sized (lights.js LAMP_SPREAD and LAMP_GAIN): 238.5,
// 215.3 and 210.6 at 0, 0.25 and 1 (27.9 and 23.2 apart). As three.js's
// points they read 238.0, 239.4 and 210.6.
const ROUGHNESS_MARGIN = { 1: 10, 0.25: 5 };

// The middle of white's flat's top on `square`, inset clear of its rounded
// edge by `inset` of what is left, as patches3D's and pixelsOf's spot
const flatTop = (page, square, inset = 0) =>
  page.evaluate(
    async ([square, inset]) => {
      const { dimensions: d } = await window.app.$scene3d();
      const shot = window.__vm.BoardScene.scene.snapshot();
      const flat = shot.pieces.find((p) => p.square === square);
      const half = (d.FLAT_SIZE / 2 - d.FLAT_RADIUS) * (1 - inset);
      return {
        x: flat.x,
        y: flat.y + d.FLAT_THICKNESS,
        z: flat.z,
        half,
        halves: [half, half],
      };
    },
    [square, inset]
  );

test("roughness changes a piece", async ({ page }) => {
  // The pieces' specular is faint (PIECE_SPECULAR 0.2): roughness shows
  // where a lamp mirrors in the flat's top, a highlight the lamp's size at
  // 0 and none at 1. The top's brightest row of pixels, in levels of
  // luminance.
  await show(page, "classic", MIRROR_FLAT);
  const brightest = async () => {
    const [{ rows }] = await patches3D(page, [await flatTop(page, "d1")]);
    return Math.max(...rows);
  };
  const at = {};
  for (const roughness of [0, 0.25, 1]) {
    await setMaterials(page, only("flat", { roughness }));
    at[roughness] = await brightest();
  }
  Object.entries(ROUGHNESS_MARGIN).forEach(([roughness, margin]) =>
    expect(
      at[0] - at[roughness],
      `0 against ${roughness}: ${JSON.stringify(at)}`
    ).toBeGreaterThanOrEqual(margin)
  );
});

// A glossy top (roughness 0) shows a lamp as a disc the lamp's size, not a
// hot dot: no pixel of white's flat's top is more than DOT levels of
// luminance over the median of the 5x5 pixels round it, and none is past
// GLOSSY_MOST, at TILT where a lamp mirrors in it (MIRROR_FLAT) and from
// straight above (MIDDLE_FLAT). As three.js's points the lamps clipped it
// to 255 at TILT, over more than 5x5 pixels (so that only the brightest
// pixel tells), and from above the key lamp's dot fell between pixels.
const DOT = 25;
const GLOSSY_MOST = 248;
test("a glossy top shows the lamp as a disc, not a dot", async ({ page }) => {
  // The most a pixel stands over its 5x5 neighbourhood's median, of those
  // whose neighbourhood is all on the top
  const mostOver = ({ w, h, lum }) => {
    let most = -Infinity;
    for (let j = 2; j < h - 2; j++) {
      for (let i = 2; i < w - 2; i++) {
        const near = [];
        for (let v = -2; v <= 2; v++) {
          for (let u = -2; u <= 2; u++) {
            near.push(lum[(j + v) * w + i + u]);
          }
        }
        near.sort((a, b) => a - b);
        most = Math.max(most, lum[j * w + i] - near[12]);
      }
    }
    return most;
  };
  const views = [
    ["tilted", MIRROR_FLAT, "d1", TILT],
    ["from above", MIDDLE_FLAT, "c3", [0, 0]],
  ];
  for (const [name, position, square, rotation] of views) {
    await show(page, "classic", position, rotation);
    await setMaterials(page, only("flat", { roughness: 0 }));
    // (inset, so that the rim's shading and the board round the top,
    // where a slanted view's patch reaches past it, are left out)
    const [pixels] = await pixelsOf(page, [await flatTop(page, square, 0.2)]);
    expect(pixels.w * pixels.h, name).toBeGreaterThan(25);
    expect(mostOver(pixels), `${name}: most over`).toBeLessThanOrEqual(DOT);
    expect(Math.max(...pixels.lum), `${name}: brightest`).toBeLessThanOrEqual(
      GLOSSY_MOST
    );
  }
});

// At Low, today's see-through drawing (Medium and High draw glass as glass:
// board-3d-glass.spec.js): Bubbletron's flat, #202b59cc, on d3 from straight
// above is the 2D board's composite of its fill over the square, as
// board-3d.spec.js's "from straight above, a see-through flat's centre is
// the 2D board's pixel" has it, with no contact shade and a lighter shadow
// under a see-through piece (contact.js CONTACT_UNDER, materials.js
// SEE_THROUGH_SHADOW_POWER).
// (On hold since soft lamps, this read the flat against a model built from
// a black see-through flat, lifted by the lamps' lift: 39,50,92 then
// against 37,44,78; now 43,59,97 against 43,49,84, the composite 41,49,87.
// The model asks 10 to 13 levels more green and blue than the 2D board, so
// it gives way to the composite, which the user's rule binds.)
test("a see-through colour is glass whatever the material", async ({
  page,
}) => {
  const looks = async () => (await snapshot(page)).looks.pieces[1].flat;
  const centre = async () => (await topView(page).pixels3D([["d3"]]))[0];
  await show(page, "bubbletron", LONE_FLAT, [0, 0]);
  await atTier(page, "low");
  // (the square's shape's colour, as the 2D board draws d3)
  const square = await page.evaluate(async () => {
    const { layout, theme } = await window.app.$scene3d();
    const colors = theme.sceneTheme(window.app.$store.state.ui.theme);
    const square = layout
      .squares({ size: 6, transform: [0, 0] })
      .find((s) => s.coord === "d3");
    const ring = layout.shownRing(square.ring, 6, colors.rings);
    return (colors.rings.squares[ring] || colors.squares)[square.dark ? 1 : 0];
  });
  const wanted = rgbOf(compositeColors(square, "#202b59cc"));
  const glass = await centre();
  expect(colorMatches(glass, wanted), `${glass}, 2D ${wanted}`).toBe(true);
  expect((await looks()).glass.face).toBe(true);

  // Wood changes nothing of it
  await setMaterials(page, {
    ...emptyMaterialSet(),
    all: { texture: "wood" },
  });
  const wood = await looks();
  expect(wood.glass.face).toBe(true);
  expect(wood.alpha.face).toBeCloseTo(0.8, 2);
  const woodCentre = await centre();
  expect(colorMatches(woodCentre, glass), `${woodCentre}, ${glass}`).toBe(true);

  // and at Medium, the default tier, where it is drawn as glass, too
  await atTier(page, "medium");
  const woodMedium = await centre();
  await setMaterials(page, emptyMaterialSet());
  const plainMedium = await centre();
  expect(
    colorMatches(woodMedium, plainMedium),
    `Medium: wood ${woodMedium}, plain ${plainMedium}`
  ).toBe(true);
  expect(
    colorMatches(plainMedium, wanted),
    `Medium: ${plainMedium}, 2D ${wanted}`
  ).toBe(true);

  // A see-through flat in classic is glass too
  await saveCopy(page, "classic", { player1flat: "#cfd8dc33" });
  expect((await looks()).glass.face).toBe(true);
});

// Today's see-through piece (the Low tier's glass) darkened the board under
// it by its contact shade and its shadow, as solid as it is, which the 2D
// board has neither of. Measured on the GPU: classic's flat at #cfd8dc33 on
// d3 (#90a4ae) read 140,156,163 from straight above against the 2D
// composite's 157,174,183; 143,160,167 without the shadow, 151,169,177
// without the contact shade, and 155,173,182 without both. Both are lighter
// under a see-through piece now (contact.js CONTACT_UNDER, materials.js
// SEE_THROUGH_SHADOW_POWER).
test("from straight above, a see-through flat is the 2D board's composite", async ({
  page,
}) => {
  await show(page, "classic", LONE_FLAT, [0, 0]);
  await atTier(page, "low");
  await saveCopy(page, "classic", { player1flat: "#cfd8dc33" });
  const square = (await snapshot(page)).squares.find((q) => q.coord === "d3");
  const [pane] = await topView(page).pixels3D([["d3"]]);
  const expected = rgbOf(compositeColors(square.color, "#cfd8dc", 0.2));
  expect(colorMatches(pane, expected), `${pane}, 2D ${expected}`).toBe(true);
});

test("a see-through border shows the fill and takes its material", async ({
  page,
}) => {
  await show(page, "classic", LONE_FLAT);
  // (at Low, today's see-through drawing: board-3d-glass.spec.js has the
  // other tiers)
  await atTier(page, "low");
  // The border laid at 0.5 over the flat, as an opaque border
  await saveCopy(page, "classic", {
    player1border: compositeColors("#cfd8dc", "#546e7a80"),
  });
  const { rim: opaque } = await read(page, ["rim"]);
  await saveCopy(page, "classic", { player1border: "#546e7a80" });
  const { rim } = await read(page, ["rim"]);
  expect(colorMatches(rim, opaque), `${rim}, opaque ${opaque}`).toBe(true);
  expect((await snapshot(page)).looks.pieces[1].flat.alpha.rim).toBe(1);

  // The fill's material, not the border's
  await setMaterials(page, only("flat", METAL));
  const { rim: metalFill } = await read(page, ["rim"]);
  expect(apart(metalFill, rim), `${metalFill}, ${rim}`).toBeGreaterThanOrEqual(
    6
  );
  await setMaterials(page, only("flatBorder", METAL));
  const { rim: metalBorder } = await read(page, ["rim"]);
  expect(apart(metalBorder, rim), `${metalBorder}, ${rim}`).toBeLessThan(2);
});

test("frost whitens today's glass", async ({ page }) => {
  await show(page, "classic", LONE_FLAT, [0, 0]);
  // (today's glass: the Low tier's)
  await atTier(page, "low");
  await saveCopy(page, "classic", { player1flat: "#cfd8dc80" });
  const centre = async () => (await topView(page).pixels3D([["d3"]]))[0];
  await setMaterials(page, only("flat", { frost: 0 }));
  const clear = await centre();
  await setMaterials(page, only("flat", { frost: 1 }));
  const frosted = await centre();
  [0, 1, 2].forEach((c) =>
    expect(
      frosted[c] - clear[c],
      `${frosted}, clear ${clear}`
    ).toBeGreaterThanOrEqual(3)
  );
  expect((await snapshot(page)).looks.pieces[1].flat.alpha.face).toBeCloseTo(
    0.75,
    2
  );
});

// (task 47) A see-through board, panel or frame colour is for blending, as
// the 2D board composites it, never glass: each is drawn opaque, its own
// slot's material, at the colour 2D shows there (within colorMatches, from
// straight above), and takes a texture as an opaque colour does. A
// see-through piece colour is still glass.
test("a see-through board colour is not glass: opaque, the 2D colour from above", async ({
  page,
}) => {
  await show(page, "classic", POSITION, [0, 0]);
  const colors = {
    secondary: "#607d8b80",
    board1: "#90a4ae80",
    board2: "#8a9faa99",
    board3: "#78909c66",
  };
  await saveCopy(page, "classic", colors);
  const surfaces = async () => (await snapshot(page)).looks.surfaces;
  const SURFACES = ["board1", "board2", "panel", "frame"];
  const textures = async () => {
    const looks = await surfaces();
    return SURFACES.map((slot) => looks[slot].texture);
  };
  expect(await textures()).toEqual(["none", "none", "none", "none"]);
  // The 2D board: the page's background (the frame's colour, drawn
  // opaque), the squares over it, the dark squares over the light, the
  // panel over the background
  const frame = "#607d8b";
  const light = compositeColors(frame, colors.board1);
  const expected = {
    frame,
    light,
    dark: compositeColors(light, colors.board2),
    panel: compositeColors(frame, colors.board3),
  };
  const shown = await read(page, Object.keys(expected));
  Object.entries(expected).forEach(([spot, hex]) =>
    expect(
      colorMatches(shown[spot], rgbOf(hex)),
      `${spot}: ${shown[spot]}, 2D ${rgbOf(hex)}`
    ).toBe(true)
  );
  // A texture on each, as on an opaque colour
  await setMaterials(page, {
    ...emptyMaterialSet(),
    all: { texture: "stone" },
  });
  expect(await textures()).toEqual(["stone", "stone", "stone", "stone"]);
  // A see-through piece colour is glass, as before
  await saveCopy(page, "classic", { ...colors, player1flat: "#cfd8dc80" });
  const { looks } = await snapshot(page);
  expect(looks.pieces[1].flat.glass.face).toBe(true);
  expect(SURFACES.map((slot) => looks.surfaces[slot].texture)).toEqual([
    "stone",
    "stone",
    "stone",
    "stone",
  ]);
});

// Whether two patches3D readings are the same to half a level: their means
// in every channel, and their spread
const samePatch = (a, b) =>
  apart(a.mean, b.mean) < 0.5 && Math.abs(a.sd - b.sd) < 0.5;

test("all's texture gives every part its own kind's look, and glass untextured", async ({
  page,
}) => {
  // Setting all to a texture gives the board and the frame that texture's
  // look for a board and a frame (textureDefaults), and leaves what is
  // glass glass, with no pattern: on Bubbletron, the flats' faces. (Ignis's
  // see-through board and panel were glass too until task 47: a board
  // colour is never glass now, and takes the texture: "a see-through board
  // colour is not glass")
  const ALL_WOOD = {
    ...emptyMaterialSet(),
    all: { texture: "wood", pattern: 1, uniqueness: 1 },
  };
  await show(page, "bubbletron");
  await setMaterials(page, ALL_WOOD);
  const { looks } = await snapshot(page);
  expect(looks.surfaces.board1.roughness).toBe(
    textureDefaults("wood", "board").roughness
  );
  expect(looks.surfaces.frame.roughness).toBe(
    textureDefaults("wood", "frame").roughness
  );
  expect(looks.pieces[1].flat.glass.face).toBe(true);
  // The flats' glass faces alone in wood: what shows through them (the
  // board, the flats' opaque sides) stays as it is
  await setMaterials(page, emptyMaterialSet());
  const pieceSpots = async () => {
    const spots = await spotsOf(page);
    return patches3D(page, [spots.top, spots.centre]);
  };
  const plainPieces = await pieceSpots();
  await setMaterials(
    page,
    only("flat", { texture: "wood", pattern: 1, uniqueness: 1 })
  );
  expect((await snapshot(page)).looks.pieces[1].flat.glass.face).toBe(true);
  const woodPieces = await pieceSpots();
  woodPieces.forEach((patch, i) =>
    expect(
      samePatch(patch, plainPieces[i]),
      `${JSON.stringify(patch)}, plain ${JSON.stringify(plainPieces[i])}`
    ).toBe(true)
  );
});

// (twice: each place's old square's held as the flip starts, its new one's
// at the cross-fade's middle, where the pattern has faded out)
test("a square cross-fade writes the squares' slots twice", async ({
  page,
}) => {
  await sceneQuality(page, { full: false });
  await show(page, "aer");
  const before = await stats(page);
  // A flip: each place's colours cross-fade, slowly enough for several
  // frames under software rendering
  await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0.05));
  await setUI(page, "boardTransform", [0, 1]);
  await expect
    .poll(async () => (await stats(page)).animating, { timeout: 30000 })
    .toBe(false);
  await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
  const after = await stats(page);
  expect(after.frames - before.frames, "frames").toBeGreaterThan(3);
  expect(after.squareSlotWrites - before.squareSlotWrites).toBe(2);
  expect((await snapshot(page)).squares.map((q) => q.material)).toContain(
    "board2"
  );
});

// The light and dark squares with numbers of their own: through a flip each
// place's roughness, metalness, sheen and clearcoat ease from its old
// square's to its new one's with its colour, never jumping at the middle
// (where its pattern changes)
test("a flip eases each place's numbers from its old square's to its new one's", async ({
  page,
}) => {
  await sceneQuality(page, { full: false });
  await show(page, "aer");
  // (metalness the texture's: Metal's 1, None's 0)
  const light = { texture: "none", roughness: 1, sheen: 0, clearcoat: 0 };
  const dark = { texture: "metal", roughness: 0.2, sheen: 1, clearcoat: 1 };
  const metalness = (m) => (m.texture === "metal" ? 1 : 0);
  await setMaterials(page, {
    ...emptyMaterialSet(),
    board1: light,
    board2: dark,
  });
  const numbers = (q) => q.numbers.map((n) => Math.round(n * 1000) / 1000);
  const before = (await snapshot(page)).squares;
  // A flip of a board of even size: every place shows the other kind
  await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0.05));
  const watch = page.evaluate(
    () =>
      new Promise((resolve) => {
        const scene = window.__vm.BoardScene.scene;
        const frames = [];
        let last = -1;
        let started = false;
        const tick = () => {
          const { frames: drawn, animating } = scene.stats();
          if (animating) started = true;
          if (drawn !== last) {
            last = drawn;
            // (by place: the squares' order changes with the flip)
            const byPlace = {};
            // (the ground's numbers, then the shape's)
            scene
              .snapshot()
              .squares.forEach(
                (q) =>
                  (byPlace[`${q.x},${q.z}`] = [
                    ...q.numbers,
                    ...q.shape.numbers,
                  ])
              );
            frames.push(byPlace);
          }
          if (started && !animating) {
            resolve(frames);
          } else {
            requestAnimationFrame(tick);
          }
        };
        tick();
      })
  );
  await setUI(page, "boardTransform", [0, 1]);
  const frames = await watch;
  await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
  const after = (await snapshot(page)).squares;
  expect(frames.length, "frames").toBeGreaterThan(10);
  // At rest, each place has its new square's numbers; it had the other's
  const of = (slot) => (slot === "board2" ? dark : light);
  const expected = (q) => {
    const m = of(q.material);
    return [m.roughness, metalness(m), m.sheen, m.clearcoat];
  };
  const place = (q) => `${q.x},${q.z}`;
  // (the ground and the shape, each by its own slot)
  const layers = (q) => [
    ["ground", q],
    ["shape", q.shape],
  ];
  before.forEach((q) => {
    const now = after.find((a) => place(a) === place(q));
    layers(q).forEach(([layer, was], k) => {
      const is = layers(now)[k][1];
      expect(numbers(was), `${q.coord} ${layer} before`).toEqual(expected(was));
      expect(is.material, `${place(q)} ${layer} changes kind`).not.toBe(
        was.material
      );
      expect(numbers(is), `${place(q)} ${layer} after`).toEqual(expected(is));
    });
  });
  // and no frame moves a number by more than a small step (a jump at the
  // middle would be half the way, 0.4 to 0.5)
  let most = 0;
  for (let f = 1; f < frames.length; f++) {
    Object.entries(frames[f]).forEach(([at, place]) =>
      place.forEach((n, c) => {
        most = Math.max(most, Math.abs(n - frames[f - 1][at][c]));
      })
    );
  }
  expect(most, `largest step in ${frames.length} frames`).toBeLessThan(0.15);
  // and a frame in the middle is part-way
  const middle = frames[Math.floor(frames.length / 2)][place(before[0])];
  expect(middle[1], "metalness at the middle").toBeGreaterThan(0.1);
  expect(middle[1], "metalness at the middle").toBeLessThan(0.9);
});

// Contrast and Scale change only the pattern, which a flip fades out at its
// middle, where each place takes its new square's slot: each place's are
// its old square's, then its new one's, changed only while its pattern is
// (nearly) gone
test("a flip changes a place's Contrast and Scale only where its pattern is faded out", async ({
  page,
}) => {
  await sceneQuality(page, { full: false });
  await show(page, "aer");
  const light = { texture: "wood", pattern: 0.2, scale: 0.1 };
  const dark = { texture: "wood", pattern: 0.9, scale: 0.9 };
  await setMaterials(page, {
    ...emptyMaterialSet(),
    board1: light,
    board2: dark,
  });
  await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0.05));
  const watch = page.evaluate(
    () =>
      new Promise((resolve) => {
        const scene = window.__vm.BoardScene.scene;
        const frames = [];
        let last = -1;
        let started = false;
        const tick = () => {
          const { frames: drawn, animating } = scene.stats();
          if (animating) started = true;
          if (drawn !== last) {
            last = drawn;
            const shot = scene.snapshot();
            const byPlace = {};
            // (the ground's pattern, then the shape's)
            shot.squares.forEach(
              (q) =>
                (byPlace[`${q.x},${q.z}`] = [...q.pattern, ...q.shape.pattern])
            );
            frames.push({ byPlace, fade: shot.squarePattern });
          }
          if (started && !animating) {
            resolve(frames);
          } else {
            requestAnimationFrame(tick);
          }
        };
        tick();
      })
  );
  await setUI(page, "boardTransform", [0, 1]);
  const frames = await watch;
  await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
  expect(frames.length, "frames").toBeGreaterThan(10);
  let changes = 0;
  let most = 0;
  for (let f = 1; f < frames.length; f++) {
    Object.entries(frames[f].byPlace).forEach(([at, now]) => {
      const was = frames[f - 1].byPlace[at];
      if (now.some((v, c) => Math.abs(v - was[c]) > 1e-6)) {
        changes++;
        // (its pattern's strength in the frame it changed in)
        most = Math.max(most, frames[f].fade, frames[f - 1].fade);
      }
    });
  }
  // every place changed, once, its pattern faded to almost nothing then
  expect(changes, "places changed").toBe(Object.keys(frames[0].byPlace).length);
  expect(most, "pattern shown where Contrast and Scale changed").toBeLessThan(
    0.25
  );
});

test("a material change draws one frame, no shadows, and compiles nothing", async ({
  page,
}) => {
  await sceneQuality(page, { full: false });
  await show(page, "classic");
  const change = async (set) => {
    const before = await stats(page);
    await setMaterials(page, set);
    const after = await stats(page);
    return {
      frames: after.frames - before.frames,
      shadowFrames: after.shadowFrames - before.shadowFrames,
      programs: after.programs - before.programs,
    };
  };
  // (metalness is the texture's: a texture is below)
  for (const field of ["roughness", "sheen", "clearcoat"]) {
    expect(
      await change({ ...emptyMaterialSet(), all: { [field]: 1 } }),
      field
    ).toEqual({ frames: 1, shadowFrames: 0, programs: 0 });
  }
  // A texture is uniforms alone too, on opaque and see-through surfaces
  expect(
    await change({ ...emptyMaterialSet(), all: { texture: "wood" } }),
    "texture"
  ).toEqual({ frames: 1, shadowFrames: 0, programs: 0 });
  // (wood's Cavity too: task 40)
  expect(
    await change({
      ...emptyMaterialSet(),
      all: { texture: "wood", cavity: 1 },
    }),
    "cavity"
  ).toEqual({ frames: 1, shadowFrames: 0, programs: 0 });
  await saveCopy(page, "classic", { board1: "#90a4ae80", board3: "#90a4ae80" });
  for (const texture of ["stone", "none"]) {
    expect(
      await change({ ...emptyMaterialSet(), all: { texture } }),
      `see-through board, ${texture}`
    ).toEqual({ frames: 1, shadowFrames: 0, programs: 0 });
  }
  // Frost at Low changes how solid the glass is: its shadow too, once
  await atTier(page, "low");
  await saveCopy(page, "classic", { player1flat: "#cfd8dc80" });
  await change(only("flat", { frost: 0 }));
  expect(await change(only("flat", { frost: 1 }))).toEqual({
    frames: 1,
    shadowFrames: 1,
    programs: 0,
  });
});

// (task 15) A piece's border is its material's: each player's flats and
// walls (flats stood on edge) draw their flat's, capstones their own, Edge on
// a capstone drawn as Ring. Read from each piece material's uRimOn (0 none,
// 1 ring, 2 edge); each change one frame, no shadows, nothing compiled.
test("each piece draws its own material's border, a change compiling nothing", async ({
  page,
}) => {
  await sceneQuality(page, { full: false });
  await show(page, "classic");
  const RIM = { none: 0, ring: 1, edge: 2 };
  const expectBorders = async (title, expected) => {
    const shot = await snapshot(page);
    for (const player of [1, 2]) {
      for (const kind of ["flat", "wall", "cap"]) {
        const border = expected[player][kind === "wall" ? "flat" : kind];
        expect(shot.borders[player + kind], `${title}: ${player}${kind}`).toBe(
          RIM[border]
        );
        expect(
          shot.looks.pieces[player][kind].border,
          `${title}: ${player}${kind}'s look`
        ).toBe(border);
      }
    }
  };
  const both = (flat, cap) => ({ 1: { flat, cap }, 2: { flat, cap } });
  const change = async (set) => {
    const before = await stats(page);
    await setMaterials(page, set);
    const after = await stats(page);
    return {
      frames: after.frames - before.frames,
      shadowFrames: after.shadowFrames - before.shadowFrames,
      programs: after.programs - before.programs,
    };
  };
  const ONE = { frames: 1, shadowFrames: 0, programs: 0 };
  await expectBorders("no materials", both("ring", "ring"));
  const cases = [
    [
      "Flats Edge, Capstones Ring",
      {
        players: {
          sync: true,
          1: { flat: { border: "edge" }, cap: { border: "ring" } },
        },
      },
      both("edge", "ring"),
    ],
    [
      "player 1 None, player 2 Ring",
      {
        players: {
          sync: false,
          1: { flat: { border: "none" }, cap: { border: "none" } },
          2: { flat: { border: "ring" }, cap: { border: "ring" } },
        },
      },
      { 1: { flat: "none", cap: "none" }, 2: { flat: "ring", cap: "ring" } },
    ],
    // (a capstone that says Edge, from Everything or its own, draws Ring)
    ["Everything Edge", { all: { border: "edge" } }, both("edge", "ring")],
    [
      "Capstones' own Edge",
      { players: { sync: true, 1: { cap: { border: "edge" } } } },
      both("ring", "ring"),
    ],
    ["Everything None", { all: { border: "none" } }, both("none", "none")],
    [
      "Everything None, Flats' own Edge on wood",
      {
        all: { border: "none" },
        players: {
          sync: true,
          1: { flat: { texture: "wood", border: "edge" } },
        },
      },
      both("edge", "none"),
    ],
  ];
  for (const [title, set, expected] of cases) {
    expect(await change({ ...emptyMaterialSet(), ...set }), title).toEqual(ONE);
    await expectBorders(title, expected);
  }
  // Glass pieces draw it too (their material shares the uniforms)
  await saveCopy(page, "classic", {
    player1flat: "#cfd8dc80",
    player1special: "#cfd8dc80",
  });
  await setMaterials(page, { ...emptyMaterialSet(), all: { border: "edge" } });
  await expectBorders("glass, Everything Edge", both("edge", "ring"));
});

// On a styled board the grounds and the shapes take different slots: a
// change to either is uniforms alone too
test("a change to a styled board's ground or shape compiles nothing", async ({
  page,
}) => {
  await sceneQuality(page, { full: false });
  await show(page, "essence");
  // (every program the squares' looks can need, compiled first)
  await setMaterials(page, only("board2", { texture: "stone" }));
  for (const slot of ["board2", "board1"]) {
    for (const material of [
      { texture: "wood", roughness: 0.2 },
      { texture: "stone", pattern: 1, clearcoat: 1 },
      {
        texture: "metal",
        sheen: 1,
        clearcoat: 1,
        layout: "seamless",
        angle: 90,
      },
      { texture: "none" },
    ]) {
      const before = await stats(page);
      await setMaterials(page, only(slot, material));
      const after = await stats(page);
      expect(
        {
          frames: after.frames - before.frames,
          shadowFrames: after.shadowFrames - before.shadowFrames,
          programs: after.programs - before.programs,
        },
        `${slot} ${JSON.stringify(material)}`
      ).toEqual({ frames: 1, shadowFrames: 0, programs: 0 });
    }
  }
});

test("materials take no draw calls", async ({ page }) => {
  await sceneQuality(page, { full: false });
  await show(page, "classic");
  const plain = (await stats(page)).calls;
  const set = emptyMaterialSet();
  const wood = { texture: "wood" };
  set.all = wood;
  BOARD_SLOTS.forEach((slot) => (set[slot] = wood));
  set.players.sync = false;
  [1, 2].forEach((player) =>
    PIECE_SLOTS.forEach((slot) => (set.players[player][slot] = wood))
  );
  await setMaterials(page, set);
  expect((await stats(page)).calls).toBe(plain);
});

test("a material change mid-move keeps the move", async ({ page }) => {
  await sceneQuality(page, { full: false });
  const SCENE = "window.__vm.BoardScene.scene";
  // White plays a1 from the reserve: an arc
  const play = async (change) => {
    await loadPTN(page, POSITION);
    await sceneAtRest(page);
    if (change) {
      // The clock held (as shadeFrames holds it) from the move's first
      // frame on, so that the material reaches the scene in flight however
      // long a frame takes to draw
      const cap = (await snapshot(page)).pieces.find((p) => p.kind === "cap");
      await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0));
      await page.evaluate(() =>
        window.app.$store.dispatch("game/INSERT_PLY", "a1")
      );
      await expect
        .poll(async () => (await stats(page)).moving, { timeout: 30000 })
        .toBeGreaterThan(0);
      const held = await holdClockWhen(
        page,
        cap.id,
        `${SCENE}.stats().moving > 0`,
        { scene: SCENE, step: 0.01 }
      );
      expect(held, "held with the piece moving").toBe(true);
      await setUI(page, "board3DMaterials", {
        ...emptyMaterialSet(),
        all: { texture: "metal" },
      });
      // The material reached the scene while the piece was still moving
      let moving = 0;
      await expect
        .poll(
          async () => {
            const [now, texture] = await page.evaluate(() => {
              const scene = window.__vm.BoardScene.scene;
              return [
                scene.stats().moving,
                scene.snapshot().looks.pieces[1].flat.materials.face.texture,
              ];
            });
            moving = now;
            return texture;
          },
          { timeout: 60000 }
        )
        .toBe("metal");
      expect(moving, "moving when the material had reached it").toBeGreaterThan(
        0
      );
      await letClockGo(page, 1, SCENE);
    } else {
      await page.evaluate(() =>
        window.app.$store.dispatch("game/INSERT_PLY", "a1")
      );
    }
    await expect
      .poll(async () => (await stats(page)).moving, { timeout: 30000 })
      .toBe(0);
    return (await snapshot(page)).pieces;
  };
  await show(page, "classic");
  const plain = await play(false);
  const changed = await play(true);
  expect(changed).toEqual(plain);
});

// Stone, wood and brushed metal (textures.js): patterns in the theme's
// colours that average to them, move with their pieces and draw no more
const TEXTURES = ["stone", "wood", "metal"];
// An old Orientation's name as the fields it reads as (task 25)
const laidAs = (orientation) =>
  orientation ? { ...ORIENTATION_LAYINGS[orientation] } : {};
// Every part in `texture`, with `fields`
// (as its own material, at today's numbers for its kind of part
// (DEFAULTS), not the texture's own look: these tests measure the pattern);
// an `orientation` among them, as the fields it reads as
const allOf = (texture, { orientation, ...fields } = {}) => {
  const set = emptyMaterialSet();
  const at = (group) => ({
    ...DEFAULTS[group],
    texture,
    ...laidAs(orientation),
    ...fields,
  });
  ["board", "panel", "frame"].forEach((slot) => (set[slot] = at(slot)));
  ["flat", "cap"].forEach((slot) => (set.players[1][slot] = at("piece")));
  return set;
};
// Metal is metal (its texture's, since task 20: no Metalness of
// its own), and a metal's colour is what it reflects: the tests that read
// a pattern's colour read it at roughness 1, without the sharp reflections
// that would move with the view and drown the pattern. (Before task 20
// they read metal's pattern on a part of metalness 0, which no material
// draws any more.)
const matte = (texture) => (texture === "metal" ? { roughness: 1 } : {});
// Colours' mean in linear light, as levels
const meanOf = (colors) =>
  [0, 1, 2].map((c) =>
    toLevel(colors.reduce((s, rgb) => s + toLinear(rgb[c]), 0) / colors.length)
  );
// The correlation of two lists of numbers (as long as the shorter)
const correlation = (a, b) => {
  const n = Math.min(a.length, b.length);
  const mean = (list) => list.slice(0, n).reduce((s, v) => s + v, 0) / n;
  const ma = mean(a);
  const mb = mean(b);
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < n; i++) {
    ab += (a[i] - ma) * (b[i] - mb);
    aa += (a[i] - ma) ** 2;
    bb += (b[i] - mb) ** 2;
  }
  return ab / Math.sqrt(aa * bb);
};
const EMPTY_8 = '[Size "8"]';
// 16 flats of each player, none beside another
const SPREAD_8 = `[Size "8"]\n[TPS "${new Array(8)
  .fill(0)
  .map((_, row) => (row % 2 ? "x,2,x,1,x,2,x,1" : "1,x,2,x,1,x,2,x"))
  .join("/")} 1 17"]`;
// White's flats on b3 and e3
const TWO_FLATS = '[Size "6"]\n[TPS "x6/x6/x6/x,1,x2,1,x/x6/x6 1 3"]';
// White's flat on c3
const C3_FLAT = '[Size "6"]\n[TPS "x6/x6/x6/x2,1,x3/x6/x6 1 3"]';
// 16 walls of each player, none beside another
const WALLS = `[Size "8"]\n[TPS "${new Array(8)
  .fill(0)
  .map((_, row) => (row % 2 ? "x,2S,x,1S,x,2S,x,1S" : "1S,x,2S,x,1S,x,2S,x"))
  .join("/")} 1 17"]`;
// An 8-stack on b3, three of it buried, white's wall on d2 and white's flat
// on e5
const TALL = '[Size "5"]\n[TPS "x4,1/x5/x,12121212,x3/x3,1S,x/x5 1 10"]';

// Straight above at Perspective 0 (orthographic), at rest
const orthographic = async (page) => {
  await setUI(page, "perspective", 0);
  await sceneAtRest(page);
};
// The patch on top of each piece (by id, or each piece if none), `half`
// squares round its middle, as drawn now
const pieceTops = async (page, half, ids = null) => {
  const spots = await page.evaluate(
    async ([half, ids]) => {
      const { dimensions: d } = await window.app.$scene3d();
      const shot = window.__vm.BoardScene.scene.snapshot();
      return shot.pieces
        .filter((p) => (ids ? ids.includes(p.id) : p.square))
        .map((p) => ({
          id: p.id,
          color: p.color,
          spot: {
            x: p.x,
            y: p.y + d.FLAT_THICKNESS * (p.scale === undefined ? 1 : p.scale),
            z: p.z,
            half,
          },
        }));
    },
    [half, ids]
  );
  const patches = await patches3D(
    page,
    spots.map(({ spot }) => spot)
  );
  return spots.map(({ id, color }, i) => ({ id, color, ...patches[i] }));
};
// A square's patch, `half` squares round its middle, as drawn now
const squarePatch = async (page, coord, half) => {
  const { x, z } = (await snapshot(page)).squares.find(
    (q) => q.coord === coord
  );
  return (await patches3D(page, [{ x, y: 0, z, half }]))[0];
};

// Each Quality tier adds up its own number of octaves (QUALITY's octaves):
// a pattern averages to its colour at each. At Medium, the tier every other
// test pins, the tests keep their names.
const TIERED = ["medium", "low", "high"];
const tierTitle = (tier) => (tier === "medium" ? "" : ` (${tier})`);
// Draws at `tier`, as chosen (sceneQuality pins Medium only for Auto)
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

// Scale and Contrast (the material's `scale` and `pattern`): the size of a
// texture's pattern and how strongly it shows, from straight above on d4,
// bump off so that only the pattern's colour is seen. Contrast 0 is one
// flat colour on every texture (wood's colour variation, Contrast's too,
// gone with it); 1 is bold, clearly more than 0.5.
const NOISE_SCALE_SQUARE = "d4";
// How much neighbouring pixels differ, on average: a finer pattern more
const roughnessOf = (grid) => {
  let sum = 0;
  let n = 0;
  grid.forEach((row) =>
    row.forEach((l, col) => {
      const next = row[col + 1];
      if (l !== null && next !== null && next !== undefined) {
        sum += Math.abs(next - l);
        n++;
      }
    })
  );
  return sum / n;
};
const d4 = async (page, fields) => {
  const { x, z } = (await snapshot(page)).squares.find(
    (q) => q.coord === NOISE_SCALE_SQUARE
  );
  return (await patches3D(page, [{ x, y: 0, z, half: 0.4, grid: true }]))[0];
};
test("Contrast and Scale set the pattern's strength and size", async ({
  page,
}) => {
  // (18 boards drawn, wood's close up: minutes under software rendering)
  test.setTimeout(600000);
  await show(page, "classic", EMPTY_8, [0, 0]);
  for (const texture of TEXTURES) {
    const at = async (fields) => {
      await setMaterials(
        page,
        allOf(texture, { bump: 0, ...matte(texture), ...fields })
      );
      return d4(page);
    };
    // Contrast 0 is the plain colour; the default shows the pattern
    const flat = await at({ pattern: 0 });
    const plain = await at({ pattern: 0.5 });
    const strong = await at({ pattern: 1 });
    const what = `${texture}: sd ${[flat, plain, strong]
      .map((p) => p.sd.toFixed(2))
      .join(", ")}`;
    expect(flat.sd, what).toBeLessThan(plain.sd * 0.3);
    // (one colour: under half a level from pixel to pixel)
    expect(flat.sd, what).toBeLessThan(0.5);
    expect(strong.sd, what).toBeGreaterThan(plain.sd * 1.3);
    // Scale: finer toward 0, larger toward 1 (each a quarter of the way,
    // twice as fine or as large: a pattern four times finer fades out its
    // finest detail where a pixel would hold it, by design). Wood's range is
    // finer (textures.js patternScale, √8 a half), so it is read close up
    // (zoom 3), from 0.5 to 1. Metal, metal, reflects its
    // surroundings beside its pattern, which at the default view hides its
    // finest scale's detail: it is read close up too, over the same range.
    const wood = texture === "wood";
    await setUI(page, "board3DZoom", wood || texture === "metal" ? 3 : 1);
    const [a, b, c] = wood ? [0.5, 0.75, 1] : [0.25, 0.5, 0.75];
    const fine = roughnessOf((await at({ pattern: 1, scale: a })).grid);
    const usual = roughnessOf((await at({ pattern: 1, scale: b })).grid);
    const large = roughnessOf((await at({ pattern: 1, scale: c })).grid);
    await setUI(page, "board3DZoom", 1);
    const sizes = `${texture}: neighbours differ ${[fine, usual, large]
      .map((v) => v.toFixed(3))
      .join(", ")}`;
    if (wood) {
      // (close up, wood's finer half reads alike from pixel to pixel: its
      // finest octave faded out at 0.5, kept at 0.75; across the half to
      // 1 it is far finer)
      expect(fine, sizes).toBeGreaterThan(large * 1.5);
      expect(usual, sizes).toBeGreaterThan(large * 1.5);
    } else {
      expect(fine, sizes).toBeGreaterThan(usual * 1.2);
      expect(usual, sizes).toBeGreaterThan(large * 1.2);
    }
  }
});

// Against the same board drawn plain at the same tier, as the capstones'
// end grain is: the lighting's own few levels (the plain board reads 2 or 3
// under its theme colour from straight above) are left out, and what is
// left is the pattern's own mean
for (const tier of TIERED)
  for (const theme of ["classic", "aer"]) {
    test(`from straight above, a textured board averages to its theme colour: ${theme}${tierTitle(
      tier
    )}`, async ({ page }) => {
      await show(page, theme, EMPTY_8, [0, 0]);
      await atTier(page, tier);
      const dark = (coord) =>
        (coord.charCodeAt(0) - 97) % 2 === (Number(coord.slice(1)) - 1) % 2;
      // The light and dark squares' mean colours as drawn now
      const means = async () => {
        const { squares } = await snapshot(page);
        const patches = await patches3D(
          page,
          squares.map(({ x, z }) => ({ x, y: 0, z, half: 0.3 }))
        );
        return [0, 1].map((kind) =>
          meanOf(
            patches
              .filter((_, i) => Number(dark(squares[i].coord)) === kind)
              .map((p) => p.mean)
          )
        );
      };
      await setMaterials(page, allOf("none"));
      const none = await means();
      for (const texture of TEXTURES) {
        // (Metal against plain metal: its metalness, the texture's
        // since task 20, changes the colour seen whatever its pattern)
        let plain = none;
        if (texture === "metal") {
          await setMaterials(
            page,
            allOf(texture, {
              pattern: 0,
              uniqueness: 1,
              cavity: 0,
              ...matte(texture),
            })
          );
          plain = await means();
        }
        for (const pattern of [0.5, 1]) {
          // (Cavity 0: this test measures the pattern's mean;
          // Cavity has its own tests)
          await setMaterials(
            page,
            allOf(texture, {
              pattern,
              uniqueness: 1,
              cavity: 0,
              ...matte(texture),
            })
          );
          const mean = await means();
          [0, 1].forEach((kind) =>
            expect(
              colorMatches(mean[kind], plain[kind]),
              `${texture} ${pattern} ${kind ? "dark" : "light"}: ${
                mean[kind]
              }, plain ${plain[kind]}`
            ).toBe(true)
          );
        }
      }
    });
  }

// Cavity keeps a face's mean (task 70, fix 1): from straight above, a
// relief board's light and dark squares at Cavity 0.5 (its default) average
// to what they do at 0, by the colour match's tolerance, for stone, wood
// and brushed metal: the cavity's height is centred on its texture's mean
// (textures.js CAVITY_MEAN), so that it darkens the low places by what it
// lightens the high ones
for (const tier of TIERED)
  test(`from straight above, Cavity keeps a relief board's mean colour${tierTitle(
    tier
  )}`, async ({ page }) => {
    await show(page, "classic", EMPTY_8, [0, 0]);
    await atTier(page, tier);
    const dark = (coord) =>
      (coord.charCodeAt(0) - 97) % 2 === (Number(coord.slice(1)) - 1) % 2;
    const means = async () => {
      const { squares } = await snapshot(page);
      const patches = await patches3D(
        page,
        squares.map(({ x, z }) => ({ x, y: 0, z, half: 0.3 }))
      );
      return [0, 1].map((kind) =>
        meanOf(
          patches
            .filter((_, i) => Number(dark(squares[i].coord)) === kind)
            .map((p) => p.mean)
        )
      );
    };
    for (const texture of TEXTURES) {
      const at = async (cavity) => {
        await setMaterials(
          page,
          allOf(texture, { uniqueness: 1, cavity, ...matte(texture) })
        );
        return means();
      };
      const off = await at(0);
      const on = await at(0.5);
      [0, 1].forEach((kind) =>
        expect(
          colorMatches(on[kind], off[kind]),
          `${texture} ${kind ? "dark" : "light"}: ${on[kind]} at 0.5, ${
            off[kind]
          } at 0`
        ).toBe(true)
      );
    }
  });

for (const tier of TIERED)
  test(`from straight above, textured pieces average to their colours${tierTitle(
    tier
  )}`, async ({ page }) => {
    await show(page, "classic", SPREAD_8, [0, 0]);
    await atTier(page, tier);
    const colours = { 1: rgbOf("#cfd8dc"), 2: rgbOf("#546e7a") };
    const meansOf = (tops) =>
      Object.fromEntries(
        [1, 2].map((player) => {
          const mine = tops.filter((top) => top.color === player);
          expect(mine.length).toBe(16);
          return [player, meanOf(mine.map((top) => top.mean))];
        })
      );
    for (const texture of TEXTURES) {
      // (Metal against its plain metal: its metalness, the
      // texture's since task 20, changes the colour seen whatever its
      // pattern)
      let wanted = colours;
      if (texture === "metal") {
        await setMaterials(page, allOf(texture, { pattern: 0, uniqueness: 1 }));
        wanted = meansOf(await pieceTops(page, 0.15));
      }
      await setMaterials(page, allOf(texture, { pattern: 1, uniqueness: 1 }));
      const means = meansOf(await pieceTops(page, 0.15));
      [1, 2].forEach((player) => {
        const mean = means[player];
        expect(
          colorMatches(mean, wanted[player]),
          `${texture} ${player}: ${mean}, ${wanted[player]}`
        ).toBe(true);
      });
    }
  });

test("pattern sets how visible the pattern is", async ({ page }) => {
  await show(page, "classic", EMPTY_8, [0, 0]);
  for (const texture of TEXTURES) {
    const sds = [];
    for (const pattern of [0, 0.25, 0.5, 1]) {
      await setMaterials(
        page,
        allOf(texture, { pattern, uniqueness: 0, bump: 0 })
      );
      sds.push((await squarePatch(page, "d4", 0.4)).sd);
    }
    const label = `${texture}: ${sds}`;
    expect(sds[0], label).toBeLessThan(1);
    for (let i = 1; i < sds.length; i++) {
      expect(sds[i], label).toBeGreaterThan(sds[i - 1]);
    }
    expect(sds[3], label).toBeGreaterThanOrEqual(4);
  }
});

test("uniqueness 0 repeats a piece, 1 varies it", async ({ page }) => {
  await show(page, "classic", TWO_FLATS, [0, 0]);
  await orthographic(page);
  const alike = {};
  for (const uniqueness of [0, 1]) {
    await setMaterials(
      page,
      only("flat", { texture: "wood", pattern: 1, uniqueness })
    );
    const [a, b] = await pieceTops(page, 0.15);
    alike[uniqueness] = correlation(a.rows, b.rows);
  }
  expect(alike[0], JSON.stringify(alike)).toBeGreaterThan(0.9);
  expect(alike[1], JSON.stringify(alike)).toBeLessThan(0.5);
});

// End grain (textures.js wood): the solid's rings, round a pith along the
// grain, where a face cuts across it; stripes along it elsewhere.
// White's capstone on b3 and white's flat on e3
const CAP_AND_FLAT = '[Size "6"]\n[TPS "x6/x6/x6/x,1C,x2,1,x/x6/x6 1 3"]';
// White's capstones on b5 and f5
// White's capstones on d4 and e5, the middle of an 8x8, close up (zoom 3):
// wood's end grain resolved at its coarsest Scale (WOOD_1's), its rings
// four times as close as its grain
const MIDDLE_CAPS =
  '[Size "8"]\n[TPS "x8/x8/x8/x4,1C,x3/x3,1C,x4/x8/x8/x8 1 3"]';
const capsClose = async (page) => {
  await show(page, "classic", MIDDLE_CAPS, [0, 0]);
  await orthographic(page);
  await setUI(page, "board3DZoom", 3);
};
// 16 capstones of each player, none beside another
const SPREAD_CAPS = `[Size "8"]\n[Caps "16"]\n[TPS "${new Array(8)
  .fill(0)
  .map((_, row) => (row % 2 ? "x,2C,x,1C,x,2C,x,1C" : "1C,x,2C,x,1C,x,2C,x"))
  .join("/")} 1 17"]`;
const varianceOf = (list) => {
  const mean = list.reduce((s, v) => s + v, 0) / list.length;
  return list.reduce((s, v) => s + (v - mean) ** 2, 0) / list.length;
};
// How much more a patch's pattern varies down it than across it: the
// variance of its rows' means over that of its columns', each less the same
// patch drawn plain (`plain`), so that the shading is left out
const downOverAcross = (patch, plain) =>
  varianceOf(patch.rows.map((v, i) => v - plain.rows[i])) /
  varianceOf(patch.cols.map((v, i) => v - plain.cols[i]));
// (at wood's default Scale, DEFAULTS': its grain resolved where a pixel
// can hold it, task 9 fix 11)
const WOOD_1 = { texture: "wood", pattern: 1, uniqueness: 0, bump: 0 };

// At the default camera (the default tilt, zoom 1, a 1280 × 800 window)
// wood's own look draws its grain on a piece: on a flat's top and on a
// capstone's (its end grain's rings), each pixel's luminance less the same
// top drawn plain varies by some levels (its standard deviation)
const grainContrast = (patch, plain) => {
  const values = [];
  patch.grid.forEach((row, j) =>
    row.forEach((v, i) => {
      const flat = plain.grid[j][i];
      if (v !== null && flat !== null) values.push(v - flat);
    })
  );
  return Math.sqrt(varianceOf(values));
};
test("wood's own look draws grain on a piece at the default camera", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await show(page, "classic", CAP_AND_FLAT, TILT);
  const tops = async () => {
    const spots = await page.evaluate(async () => {
      const { dimensions: d } = await window.app.$scene3d();
      return window.__vm.BoardScene.scene
        .snapshot()
        .pieces.filter((p) => p.square)
        .map((p) => ({
          kind: p.kind,
          x: p.x,
          y: p.y + (p.kind === "cap" ? d.CAP_HEIGHT : d.FLAT_THICKNESS),
          z: p.z,
          half: p.kind === "cap" ? 0.15 : 0.17,
          grid: true,
        }));
    });
    const patches = await patches3D(page, spots);
    return Object.fromEntries(spots.map((s, i) => [s.kind, patches[i]]));
  };
  const wood = (group) => textureDefaults("wood", group);
  const set = (look) => {
    const s = emptyMaterialSet();
    s.players[1].flat = look;
    s.players[1].cap = look;
    return s;
  };
  await setMaterials(page, set(null));
  const plain = await tops();
  await setMaterials(page, set(wood("piece")));
  const grain = await tops();
  const found = {
    flat: grainContrast(grain.flat, plain.flat),
    cap: grainContrast(grain.cap, plain.cap),
  };
  expect(found.flat, JSON.stringify(found)).toBeGreaterThan(2);
  expect(found.cap, JSON.stringify(found)).toBeGreaterThan(2);
});

// At the finest Scale and the default, a slow camera move does not make
// wood flicker: its grain too fine for a pixel faded out, not aliased. From
// the default camera (the default tilt, zoom 1, 1280 × 800), and from low
// and zoomed out, turned a little at a time, the board's pixels change from
// frame to frame by no more with wood (all parts, its own look at Scale 0
// and 0.5) than plain, but for a level
const FLICKER_STEPS = 6;
test("wood at its finest Scale does not flicker as the camera moves", async ({
  page,
}) => {
  // (36 frames drawn and read whole: minutes under software rendering)
  test.setTimeout(900000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await show(page, "classic", CAP_AND_FLAT, TILT);
  // Mean change of the whole canvas's luminance from frame to frame, the
  // view turned by a small step each frame from `tilt`
  let tilt = TILT;
  const flicker = () =>
    page.evaluate(
      async ([steps, tilt]) => {
        const vm = window.__vm.BoardScene;
        const gl = vm.$el.getContext("webgl2");
        const w = gl.drawingBufferWidth;
        const h = gl.drawingBufferHeight;
        const read = () => {
          vm.scene.drawNow();
          const data = new Uint8Array(w * h * 4);
          gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
          return data;
        };
        const frames = [];
        for (let i = 0; i < steps; i++) {
          const rotation = [tilt[0] + 0.002 * i, tilt[1] + 0.001 * i];
          // (the board's own rotation set too, as view() does, so that the
          // view is there at once rather than eased to)
          window.__vm.Board.boardRotation = rotation;
          await window.app.$store.dispatch("ui/SET_UI", [
            "boardRotation",
            rotation,
          ]);
          await new Promise((r) => requestAnimationFrame(() => r()));
          await new Promise((r) => requestAnimationFrame(() => r()));
          frames.push(read());
        }
        let sum = 0;
        let count = 0;
        for (let i = 1; i < frames.length; i++) {
          const [a, b] = [frames[i - 1], frames[i]];
          for (let k = 0; k < a.length; k += 4) {
            sum += Math.abs(
              0.2126 * (a[k] - b[k]) +
                0.7152 * (a[k + 1] - b[k + 1]) +
                0.0722 * (a[k + 2] - b[k + 2])
            );
            count++;
          }
        }
        return sum / count;
      },
      [FLICKER_STEPS, tilt]
    );
  const wood = (scale) => {
    const set = emptyMaterialSet();
    const look = (group) => ({ ...textureDefaults("wood", group), scale });
    ["board", "panel", "frame"].forEach((slot) => (set[slot] = look(slot)));
    ["flat", "cap"].forEach((slot) => (set.players[1][slot] = look("piece")));
    return set;
  };
  // At the default tilt and zoom, and low and zoomed out, where the board
  // lies at a slant and its squares are small
  const found = {};
  for (const [name, rotation, zoom] of [
    ["default", TILT, 1],
    ["low", [0, 2.2], 0.5],
  ]) {
    tilt = rotation;
    await setUI(page, "board3DZoom", zoom);
    await view(page, rotation);
    await setMaterials(page, allOf("none"));
    found[`${name} plain`] = await flicker();
    for (const scale of [0, 0.5]) {
      await view(page, rotation);
      await setMaterials(page, wood(scale));
      found[`${name} ${scale}`] = await flicker();
    }
  }
  await view(page, TILT);
  const what = JSON.stringify(found);
  for (const name of ["default", "low"]) {
    for (const scale of [0, 0.5]) {
      expect(found[`${name} ${scale}`], what).toBeLessThanOrEqual(
        found[`${name} plain`] + 1
      );
    }
  }
});

// Wood's Scale (textures.js patternScale): at 1 what 0.25 drew before (half
// the recipe's size), at 0 a quarter of what 0 drew (a sixteenth), evenly by
// ratio between; stone's and metal's as before (a quarter to four times).
// Measured as drawn, a grain's period on a flat's top does not follow its
// size: the finer octaves a pixel can hold are kept and the coarser grain's
// few bands fill the top (round 10's report), so the mapping is checked as
// numbers, and the default as drawn against before.
test("wood's Scale spans fine to medium grain, evenly by ratio", () => {
  const size = (scale, texture) => 1 / patternScale(scale, texture);
  expect(size(1, "wood")).toBeCloseTo(0.5, 6);
  expect(size(0, "wood")).toBeCloseTo(1 / 16, 6);
  expect(size(0.5, "wood") / size(0, "wood")).toBeCloseTo(Math.sqrt(8), 6);
  expect(size(1, "wood") / size(0.5, "wood")).toBeCloseTo(Math.sqrt(8), 6);
  for (const texture of ["stone", "metal"]) {
    expect(size(0, texture)).toBeCloseTo(0.25, 6);
    expect(size(0.5, texture)).toBeCloseTo(1, 6);
    expect(size(1, texture)).toBeCloseTo(4, 6);
  }
  // and what a material packs for its shaders, each texture its own
  for (const texture of ["wood", "stone", "metal"]) {
    for (const scale of [0, 0.5, 1]) {
      expect(packMaterial({ texture, scale }).c[0], `${texture} ${scale}`).toBe(
        patternScale(scale, texture)
      );
    }
  }
  expect(packMaterial({ texture: "wood", scale: 1 }).c[0]).toBeCloseTo(2, 6);
  expect(packMaterial({ texture: "stone", scale: 1 }).c[0]).toBeCloseTo(
    0.25,
    6
  );
});
// The rows of a wood flat's top at the default Scale (0.5) as drawn before
// round 10 (wood pattern 1, uniqueness 0, bump 0; straight above, zoom 3,
// orthographic): each row's luminance less the same top plain, by renderer
const WOOD_DEFAULT_ROWS_BEFORE = {
  gpu: [
    18.21, 18.41, 18.93, 19.66, 20.59, 21.71, 22.67, 23.6, 24.5, 25.26, 26,
    26.1, 26.19, 26.55, 26.56, 26.6, 26.64, 26.63, 26.62, 26.5, 26.39, 26.2,
    25.96, 25.61, 25.19, 24.63, 23.89, 23.09, 22.21, 21.31, 20.45, 19.63, 18.8,
    17.95, 17.07, 16.18, 15.26, 14.27, 13.23, 12.15, 11.03, 9.93, 8.85, 7.84,
    6.91, 6.13, 5.58, 5.26, 4.65, 3.67, 2.26, 0.69, -1.05, -2.69, -4.27, -5.74,
    -6.99, -8, -8.7, -9.09, -9.17, -9.01, -8.64, -8.1, -7.44, -6.67, -5.78,
    -4.76, -3.66, -2.46, -1.23, 0.23, 1.64, 2.82, 4.39, 5.36, 6.57, 7.34, 7.97,
    8.28, 8.36, 8.2, 7.88, 7.46, 6.97, 6.45, 5.9, 5.37, 4.83, 4.31, 3.8, 3.33,
    2.87, 2.47, 2.07, 1.67, 1.42, 1.12, 0.9, 0.58, 0.43, 0.33, 0.3, 0.2, 0.2,
    0.23, 0.35, 0.56, 0.55, 0.87, 1, 1.21, 1.43, 1.7, 1.98, 2.28, 2.62, 2.95,
    3.24, 3.49, 3.69, 3.76, 3.68, 3.43, 2.96, 2.29, 1.46, 0.4, -0.71, -1.76,
    -2.76, -3.7, -4.55, -5.25, -5.76, -6.23, -6.54, -6.8, -7, -7.14, -7.3,
    -7.48, -7.68, -7.9, -8.11, -8.32, -8.45, -8.47, -8.35, -8.13, -7.82, -7.51,
    -7.17, -6.89, -6.66, -6.64, -6.71, -7.01, -7.34, -7.83, -8.48, -9.09, -9.76,
    -10.45, -11.16, -11.75, -12.29, -12.79, -13.19, -13.51, -13.76, -13.93,
    -14.04, -14.08,
  ],
  software: [
    18.28, 18.45, 18.95, 19.72, 20.66, 21.74, 22.72, 23.67, 24.59, 25.35, 26.05,
    26.17, 26.33, 26.79, 26.75, 26.71, 26.74, 26.74, 26.7, 26.59, 26.48, 26.26,
    26.05, 25.69, 25.26, 24.69, 23.98, 23.17, 22.28, 21.38, 20.53, 19.7, 18.89,
    18.03, 17.19, 16.28, 15.34, 14.36, 13.32, 12.24, 11.14, 10.03, 8.95, 7.9,
    7.02, 6.22, 5.7, 5.31, 4.78, 3.85, 2.36, 0.76, -0.96, -2.65, -4.22, -5.67,
    -6.94, -7.95, -8.66, -9.06, -9.16, -9, -8.62, -8.09, -7.44, -6.68, -5.78,
    -4.77, -3.66, -2.48, -1.25, 0.2, 1.59, 2.82, 4.36, 5.34, 6.53, 7.31, 7.96,
    8.27, 8.36, 8.21, 7.9, 7.48, 7, 6.47, 5.93, 5.4, 4.86, 4.33, 3.84, 3.36,
    2.9, 2.5, 2.1, 1.71, 1.46, 1.12, 0.94, 0.59, 0.45, 0.36, 0.32, 0.23, 0.2,
    0.25, 0.38, 0.58, 0.57, 0.91, 1.02, 1.25, 1.46, 1.73, 2, 2.3, 2.65, 2.97,
    3.27, 3.52, 3.71, 3.76, 3.7, 3.43, 2.96, 2.29, 1.46, 0.39, -0.71, -1.76,
    -2.75, -3.69, -4.53, -5.22, -5.73, -6.2, -6.52, -6.77, -6.98, -7.11, -7.27,
    -7.44, -7.64, -7.87, -8.08, -8.3, -8.44, -8.47, -8.36, -8.13, -7.82, -7.52,
    -7.17, -6.89, -6.66, -6.63, -6.68, -6.97, -7.3, -7.78, -8.41, -9.03, -9.68,
    -10.36, -11.05, -11.69, -12.24, -12.71, -13.14, -13.47, -13.72, -13.91, -14,
    -14.05,
  ],
};
test("wood's default Scale draws a finer grain than before", async ({
  page,
}) => {
  await show(page, "classic", MIDDLE_FLAT, [0, 0]);
  await orthographic(page);
  await setUI(page, "board3DZoom", 3);
  const top = async () => (await pieceTops(page, 0.18))[0];
  await setMaterials(page, allOf("none"));
  const plain = await top();
  // (at the default Scale, DEFAULTS')
  await setMaterials(page, allOf("wood", { ...WOOD_1, scale: 0.5 }));
  const rows = (await top()).rows.map(
    (v, i) => Math.round((v - plain.rows[i]) * 100) / 100
  );
  const before = WOOD_DEFAULT_ROWS_BEFORE[await rendererKind(page)];
  const label = JSON.stringify(rows);
  expect(rows.length, label).toBe(before.length);
  const apart = Math.sqrt(
    rows.reduce((sum, v, i) => sum + (v - before[i]) ** 2, 0) / rows.length
  );
  expect(apart, label).toBeGreaterThan(3);
});

// Wood's colour variation (its Contrast's, since it has no slider of its
// own: textures.js packMaterial): the grain and its bands move the theme
// colour both ways in lightness, and in hue and chroma as much as the
// colour has of them, its mean the theme colour. Read
// from straight above, close up (zoom 3), at wood's coarsest Scale (WOOD_1),
// on the Zen theme: its board's tan (c3 of an empty 5x5) and its black
// player's grey flat (c3). Each pixel in linear light, the share of its
// light in red and in blue: a darken-only pattern scales a pixel's three
// channels alike, which leaves those shares as the plain surface's.
const ZEN_EMPTY = '[Size "5"]';
const ZEN_GREY_FLAT = '[Size "5"]\n[TPS "x5/x5/x2,2,x2/x5/x5 1 3"]';
const huesOf = (patch, plain) => {
  const pixels = [];
  patch.pixels.forEach((rgb, i) => {
    const flat = plain.pixels[i];
    if (!rgb || !flat) return;
    const lin = rgb.map(toLinear);
    const base = flat.map(toLinear);
    const sum = lin[0] + lin[1] + lin[2];
    const baseSum = base[0] + base[1] + base[2];
    pixels.push({
      lum: 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2],
      baseLum: 0.2126 * flat[0] + 0.7152 * flat[1] + 0.0722 * flat[2],
      // (the shares, less the plain surface's there)
      red: lin[0] / sum - base[0] / baseSum,
      blue: lin[2] / sum - base[2] / baseSum,
    });
  });
  const share = (test) => pixels.filter(test).length / pixels.length;
  const spread = (key) =>
    Math.sqrt(pixels.reduce((s, p) => s + p[key] ** 2, 0) / pixels.length);
  return {
    lighter: share((p) => p.lum > p.baseLum + 3),
    darker: share((p) => p.lum < p.baseLum - 3),
    hue: Math.max(spread("red"), spread("blue")),
    // (how far a darker pixel's light is redder: late wood warmer)
    warmth: correlation(
      pixels.map((p) => p.lum - p.baseLum),
      pixels.map((p) => p.red)
    ),
  };
};
// A patch's pixels as [r, g, b] (null outside it), as drawn now, read on a
// grid of n × n points
const pixelsAt = (page, spot, n = 48) =>
  page.evaluate(
    async ([spot, n]) => {
      const { camera } = await window.app.$scene3d();
      const vm = window.__vm.BoardScene;
      const gl = vm.$el.getContext("webgl2");
      vm.scene.readPixel(0, 0);
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const data = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
      const ratio = w / vm.$el.getBoundingClientRect().width;
      const pixels = [];
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const [x, y] = camera.project(vm.camera, [
            spot.x + spot.half * ((2 * i) / (n - 1) - 1),
            spot.y,
            spot.z + spot.half * ((2 * j) / (n - 1) - 1),
          ]);
          const k =
            ((h - 1 - Math.floor(y * ratio)) * w + Math.floor(x * ratio)) * 4;
          pixels.push([data[k], data[k + 1], data[k + 2]]);
        }
      }
      return { pixels };
    },
    [spot, n]
  );
// How far, at most, in levels in any channel, the mean of wood's light and
// dark alone (no colour variation) lies from the theme colour drawn plain,
// at Contrast 1 on the patches below (and at the board's own Contrast on
// the saturated boards): its pattern's own few levels over a patch, and a
// roughness not plain's. Measured before task 20 on the GPU, with Noise at
// those values and Color Variation 0, which no material draws any more;
// the test before it held wood's colour variation to within 3 levels of
// that, as these do.
const SHADE_DRIFT = { tan: 2, grey: 5, red: 4, green: 4, purple: 4 };
test("wood's colour variation moves the colour both ways, its mean the theme's", async ({
  page,
}) => {
  const read = async (
    position,
    at,
    { zoom = 3, uniqueness = 0, n, patterns = [0, 1] } = {}
  ) => {
    // (Zen's colours, the materials the test sets over the theme's own)
    await setUI(page, "board3DMyMaterials", "always");
    await show(page, "zen", position, [0, 0]);
    await orthographic(page);
    await setUI(page, "board3DZoom", zoom);
    const spot = await at();
    const draw = async (set) => {
      await setMaterials(page, set);
      const patch = await pixelsAt(page, spot, n);
      const mean = meanOf(patch.pixels);
      return { ...patch, mean };
    };
    const plain = await draw(allOf("none"));
    const found = {};
    for (const pattern of patterns) {
      found[pattern] = await draw(
        allOf("wood", { ...WOOD_1, pattern, uniqueness })
      );
    }
    return { plain, found };
  };
  // The board's tan: over the whole board, each square its own region of
  // the pattern (uniqueness 1), so that its broad grain and bands average
  // out; at Contrast 0, at 0.6 (wood's default until 2026-11-30, when it
  // became 0.5), where the top view matching the 2D board mattered most,
  // and at 1
  const board = await read(
    ZEN_EMPTY,
    async () => {
      const { x, z } = (await snapshot(page)).squares.find(
        (q) => q.coord === "c3"
      );
      return { x, y: 0, z, half: 2.4 };
    },
    { zoom: 1, uniqueness: 1, n: 120, patterns: [0, 0.6, 1] }
  );
  const tan = [0, 1].map((v) => huesOf(board.found[v], board.plain));
  const label = JSON.stringify({
    tan,
    means: [board.plain.mean, ...[0, 0.6, 1].map((v) => board.found[v].mean)],
  });
  // At Contrast 0 the shares are plain's; at 1 they move, and the surface
  // goes lighter and darker than the theme colour, its mean no further
  // from it than the light and dark's alone, and 3 levels (as it was
  // within 3 levels of wood's own without colour variation)
  expect(tan[0].hue, label).toBeLessThan(0.004);
  expect(tan[1].hue, label).toBeGreaterThan(0.01);
  // late wood (darker) the warmer: its red share up as its light goes down
  expect(tan[1].warmth, label).toBeLessThan(-0.2);
  expect(tan[1].lighter, label).toBeGreaterThan(0.1);
  expect(tan[1].darker, label).toBeGreaterThan(0.1);
  [0, 1, 2].forEach((c) => {
    expect(
      Math.abs(board.found[0].mean[c] - board.plain.mean[c]),
      label
    ).toBeLessThanOrEqual(1);
    // (at the default 0.6 and at 1 within the colour match's tolerance, 6,
    // since task 21 fix 1. The drift is systematic, not where the grain
    // happens to lie: over the whole board, in linear light (meanOf), the
    // tan's mean goes up at both, by 4 to 9% of each channel: 5 levels in
    // red and blue at 0.6, and 6 in blue at 1, on the bound. Its display
    // levels move less, 4 at most. A dark and a saturated wood hold within
    // a level in linear light (task 21 fix 2's report).)
    for (const v of [0.6, 1]) {
      expect(
        Math.abs(board.found[v].mean[c] - board.plain.mean[c]),
        label
      ).toBeLessThanOrEqual(Math.max(SHADE_DRIFT.tan + 3, 6));
    }
  });
  // A grey stays grey: the black player's grey flat (#606060), its shares
  // moving at 1 no more than a pattern of light and dark alone moves the
  // tan's (under 0.004), its mean as near the theme colour
  const grey = await read(ZEN_GREY_FLAT, () =>
    page.evaluate(async () => {
      const { dimensions: d } = await window.app.$scene3d();
      const p = window.__vm.BoardScene.scene
        .snapshot()
        .pieces.find((q) => q.square === "c3");
      return { x: p.x, y: p.y + d.FLAT_THICKNESS, z: p.z, half: 0.15 };
    })
  );
  const greys = [0, 1].map((v) => huesOf(grey.found[v], grey.plain));
  const greyLabel = JSON.stringify({
    greys,
    means: [grey.plain.mean, grey.found[0].mean, grey.found[1].mean],
  });
  expect(greys[1].hue, greyLabel).toBeLessThan(0.004);
  [0, 1, 2].forEach((c) =>
    expect(
      Math.abs(grey.found[1].mean[c] - grey.plain.mean[c]),
      greyLabel
    ).toBeLessThanOrEqual(SHADE_DRIFT.grey + 3)
  );
});

// On saturated colours too (a red, a green and a purple, the board's own),
// wood's colour variation keeps the mean the theme colour's (within 3
// levels, in each channel, of the light and dark's alone: SHADE_DRIFT) at
// the board's own Contrast and at 1; and the
// late wood (the darkest fifth of the
// pixels) keeps the theme colour's hue, within 15° in Oklab: no channel
// clipped, no hue turned into another family. Read from straight above over
// the whole board's squares, each its own region of the pattern
// (uniqueness 1), so that its bands, a few to a square, average out.
const SATURATED = { red: "#c81414", green: "#28b43c", purple: "#9628aa" };
const oklabOf = (rgb) => {
  const [r, g, b] = rgb.map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};
const hueOf = (rgb) => {
  const [, a, b] = oklabOf(rgb);
  return (Math.atan2(b, a) * 180) / Math.PI;
};
const turnBetween = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
test("wood's colour variation keeps a saturated colour's mean and hue", async ({
  page,
}) => {
  test.setTimeout(600000);
  await show(page, "classic", ZEN_EMPTY, [0, 0]);
  await orthographic(page);
  const { x, z } = (await snapshot(page)).squares.find((q) => q.coord === "c3");
  const spot = { x, y: 0, z, half: 2.4 };
  const board = (fields) => {
    const set = emptyMaterialSet();
    ["board", "board1", "board2"].forEach(
      (slot) =>
        (set[slot] = {
          ...textureDefaults("wood", "board"),
          uniqueness: 1,
          // (Cavity 0: this test measures the grain's colour;
          // Cavity has its own tests)
          cavity: 0,
          ...fields,
        })
    );
    return set;
  };
  const found = [];
  for (const [name, colour] of Object.entries(SATURATED)) {
    await saveCopy(page, "classic", { board1: colour, board2: colour });
    await setMaterials(page, emptyMaterialSet());
    const plain = await pixelsAt(page, spot, 160);
    const theme = meanOf(plain.pixels);
    for (const pattern of [textureDefaults("wood", "board").pattern, 1]) {
      await setMaterials(page, board({ pattern }));
      const { pixels } = await pixelsAt(page, spot, 160);
      const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const late = pixels
        .slice()
        .sort((a, b) => lum(a) - lum(b))
        .slice(0, Math.floor(pixels.length / 5));
      found.push({
        name,
        pattern,
        drift: Math.max(
          ...[0, 1, 2].map((c) => Math.abs(meanOf(pixels)[c] - theme[c]))
        ),
        turn: turnBetween(hueOf(meanOf(late)), hueOf(theme)),
      });
    }
  }
  const label = JSON.stringify(found);
  for (const f of found) {
    expect(f.drift, label).toBeLessThanOrEqual(SHADE_DRIFT[f.name] + 3);
    expect(f.turn, label).toBeLessThanOrEqual(15);
  }
});

test("a capstone's top is end grain, a flat's top long grain", async ({
  page,
}) => {
  await show(page, "classic", CAP_AND_FLAT, [0, 0]);
  await orthographic(page);
  const tops = async () => {
    const [cap, flat] = await pieceTops(page, 0.13);
    return { cap, flat };
  };
  await setMaterials(page, allOf("none"));
  const plain = await tops();
  await setMaterials(page, allOf("wood", WOOD_1));
  const wood = await tops();
  const cap = downOverAcross(wood.cap, plain.cap);
  const flat = downOverAcross(wood.flat, plain.flat);
  const label = `capstone ${cap}, flat ${flat}`;
  // Arcs on the capstone, as much down it as across; the flat's grain
  // along x, its stripes across the rows
  expect(cap, label).toBeLessThan(2);
  expect(cap, label).toBeGreaterThan(0.5);
  expect(flat, label).toBeGreaterThan(4);
});

for (const tier of TIERED)
  test(`from straight above, capstones' end grain averages to their colours${tierTitle(
    tier
  )}`, async ({ page }) => {
    await show(page, "classic", SPREAD_CAPS, [0, 0]);
    await atTier(page, tier);
    await orthographic(page);
    const means = async () => {
      const tops = await pieceTops(page, 0.13);
      return [1, 2].map((player) => {
        const mine = tops.filter((top) => top.color === player);
        expect(mine.length).toBe(16);
        return meanOf(mine.map((top) => top.mean));
      });
    };
    await setMaterials(page, allOf("none"));
    const plain = await means();
    await setMaterials(page, allOf("wood", { pattern: 1, uniqueness: 1 }));
    const wood = await means();
    [0, 1].forEach((i) =>
      expect(
        colorMatches(wood[i], plain[i]),
        `player ${i + 1}: ${wood[i]}, plain ${plain[i]}`
      ).toBe(true)
    );
  });

// A patch's grid (patches3D's, less `plain`'s where given), read at a point
// [x, y] in pixels from its top left corner, bilinearly; null where any
// pixel it takes is outside the patch
const gridAt = (patch, plain, [x, y]) => {
  const c = x - 0.5;
  const r = y - 0.5;
  const c0 = Math.floor(c);
  const r0 = Math.floor(r);
  let sum = 0;
  for (const [dc, dr] of [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ]) {
    const row = patch.grid[r0 + dr];
    const v = row && row[c0 + dc];
    if (v === null || v === undefined) return null;
    const less = plain ? plain.grid[r0 + dr][c0 + dc] : 0;
    if (less === null || less === undefined) return null;
    sum +=
      (v - less) * (dc ? c - c0 : 1 - (c - c0)) * (dr ? r - r0 : 1 - (r - r0));
  }
  return sum;
};
// How alike a patch is to itself turned `angle` about `centre` (its point,
// `at`, unless given), each pixel less the patch drawn plain
const turnedAlike = (patch, plain, angle, centre = patch.at) => {
  const a = [];
  const b = [];
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  patch.grid.forEach((row, r) =>
    row.forEach((_, c) => {
      const [dx, dy] = [c + 0.5 - centre[0], r + 0.5 - centre[1]];
      const here = gridAt(patch, plain, [c + 0.5, r + 0.5]);
      const there = gridAt(patch, plain, [
        centre[0] + cos * dx - sin * dy,
        centre[1] + sin * dx + cos * dy,
      ]);
      if (here !== null && there !== null) {
        a.push(here);
        b.push(there);
      }
    })
  );
  return correlation(a, b);
};

// The tops of the pieces on the board, `CAP_HALF` squares round their
// middles, with their grids
const CAP_HALF = 0.13;
const capTops = async (page) =>
  patches3D(
    page,
    (await snapshot(page)).pieces
      .filter((p) => p.square)
      .map((p) => ({ x: p.x, y: p.y, z: p.z, half: CAP_HALF, grid: true }))
  );

// Pixel by pixel, as drawn (nothing taken off): rows and columns, whose
// means are even about a centred top's middle, are alike on any two
test("uniqueness 0 repeats a capstone's end grain, 1 varies it", async ({
  page,
}) => {
  await capsClose(page);
  const alike = {};
  for (const uniqueness of [0, 1]) {
    await setMaterials(page, allOf("wood", { ...WOOD_1, uniqueness }));
    // The second top read where the first's pixels lie about its middle
    const [a, b] = await capTops(page);
    const as = [];
    const bs = [];
    a.grid.forEach((row, r) =>
      row.forEach((v, c) => {
        const there = gridAt(b, null, [
          b.at[0] + c + 0.5 - a.at[0],
          b.at[1] + r + 0.5 - a.at[1],
        ]);
        if (v !== null && there !== null) {
          as.push(v);
          bs.push(there);
        }
      })
    );
    alike[uniqueness] = correlation(as, bs);
  }
  expect(alike[0], JSON.stringify(alike)).toBeGreaterThan(0.9);
  expect(alike[1], JSON.stringify(alike)).toBeLessThan(0.5);
});

// The capstone's pith is its axis: its rings are centred on its top, at
// any uniqueness, which varies their spacing, warp and phase. At wood's
// coarsest Scale (1), where its rim's warp, a few slow waves round it,
// leaves the rings' centre plain: finer, the same warp is as many waves as
// the rings are finer, and the top is no longer alike turned half round.
test("a capstone's rings are centred on its top", async ({ page }) => {
  await capsClose(page);
  await setMaterials(page, allOf("none"));
  const plain = await capTops(page);
  const found = {};
  for (const uniqueness of [0, 1]) {
    await setMaterials(
      page,
      allOf("wood", { ...WOOD_1, uniqueness, scale: 1 })
    );
    found[uniqueness] = (await capTops(page)).map((top, i) => {
      // Where the rings' centre looks to be: the point, within 3 pixels of
      // the middle, the top is most alike to itself turned half round
      const px = top.grid.length / (2 * CAP_HALF);
      let best = { r: -2 };
      for (let dy = -6; dy <= 6; dy++) {
        for (let dx = -6; dx <= 6; dx++) {
          const centre = [top.at[0] + dx / 2, top.at[1] + dy / 2];
          const r = turnedAlike(top, plain[i], Math.PI, centre);
          if (r > best.r) best = { r, off: Math.hypot(dx, dy) / 2 / px };
        }
      }
      return {
        half: turnedAlike(top, plain[i], Math.PI),
        quarter: turnedAlike(top, plain[i], Math.PI / 2),
        // (off the middle, in squares)
        off: best.off,
      };
    });
  }
  const label = JSON.stringify(found);
  for (const uniqueness of [0, 1]) {
    for (const top of found[uniqueness]) {
      expect(top.half, label).toBeGreaterThan(0.8);
      expect(top.quarter, label).toBeGreaterThan(0.6);
      // (5 % of the face's width, CAP_DIAMETER 0.5)
      expect(top.off, label).toBeLessThanOrEqual(0.025);
    }
  }
});

// A flat's end face as drawn since task 9 fix 11 (wood pattern 1,
// uniqueness 0, bump 0, at the default Scale): its rows' luminance from the
// top, by renderer. A fingerprint from then on: first recorded before
// capstones' rings were centred, to show that centring left flats alone, it
// was recorded again when wood's Scale range changed (fix 10, no Scale draws
// the old size) and when its fade changed (fix 11), so it no longer reaches
// back to that. Recorded again for task 21 fix 1: wood's Contrast 1 now
// sharpens its grain past the room its light may take (textures.js
// WOOD_SHARPEN), on purpose; the rows moved by up to 2.2 levels on the GPU
// and 2.3 in software. The GPU's was recorded again for task 36,
// whose shadow taps round the face reached the flat's own top (1.3 to 1.9
// levels darker), and back for its fix 1, which keeps them off it: the
// rows are again exactly task 21's, on the GPU and in software (software's
// measured by this test's steps with longer waits: under software
// rendering the board takes more than enter3D's 30 s to come up here).
const FLAT_END_ROWS = {
  gpu: [
    117.15, 115.29, 117.64, 117.84, 116.18, 116.24, 117.49, 117.05, 116.24,
    115.57, 115.38, 115.96, 115.36, 115.26, 114.76, 114.38, 114.35, 115.03,
    115.62, 115.99, 116.44, 116.86, 116.82, 116.99, 116.81, 116.31, 116.34,
    116.5, 116.65, 116.62, 117.3, 117.99, 118.91, 119.49, 118.97, 118.47,
    118.51, 119.72, 119.77, 117.14, 113.39, 110.6, 109.89,
  ],
  software: [
    117.25, 115.29, 117.64, 117.84, 116.18, 116.27, 117.5, 117.08, 116.3,
    115.59, 115.41, 116.01, 115.41, 115.25, 114.78, 114.4, 114.38, 115.07,
    115.64, 116.03, 116.46, 116.91, 116.86, 117, 116.86, 116.33, 116.38, 116.51,
    116.68, 116.64, 117.34, 118.04, 118.96, 119.51, 119, 118.47, 118.57, 119.77,
    119.77, 117.15, 113.45, 110.6, 109.89,
  ],
};

test("a flat's end face is as it was", async ({ page }) => {
  await show(page, "classic", LONE_FLAT, [0, 0]);
  await orthographic(page);
  await setUI(page, "board3DZoom", 3);
  await setMaterials(page, allOf("wood", WOOD_1));
  const { rows } = await flatFace(page, [2, 2.5], "x");
  const recorded = FLAT_END_ROWS[await rendererKind(page)];
  const label = JSON.stringify(rows.map((v) => Math.round(v * 100) / 100));
  expect(rows.length, label).toBe(recorded.length);
  rows.forEach((v, i) =>
    expect(Math.abs(v - recorded[i]), label).toBeLessThanOrEqual(1)
  );
});

// The face of d3's flat across `axis` that faces the camera, from the side
// at `rotation` (a turntable's, nearly level): grain along x, its x faces
// are its end faces, its z faces its long edges
const flatFace = async (page, rotation, axis) => {
  await view(page, rotation);
  const spot = await page.evaluate(
    async ([axis]) => {
      const { dimensions: d } = await window.app.$scene3d();
      const vm = window.__vm.BoardScene;
      const eye = vm.camera.position;
      const p = vm.scene.snapshot().pieces.find((p) => p.square === "d3");
      const toward = axis === "x" ? eye[0] - p.x : eye[2] - p.z;
      const out = (Math.sign(toward) * d.FLAT_SIZE) / 2;
      return {
        x: axis === "x" ? p.x + out : p.x,
        y: p.y + d.FLAT_THICKNESS / 2,
        z: axis === "z" ? p.z + out : p.z,
        plane: axis,
        // (clear of the rounded edges)
        halves: [d.FLAT_SIZE / 2 - 0.07, d.FLAT_THICKNESS / 2 - 0.06],
      };
    },
    [axis]
  );
  return (await patches3D(page, [spot]))[0];
};

// Bump tilts wood's end grain too, at its default Scale, as on its long
// grain: close up, a capstone's top (MIDDLE_CAPS, at the default tilt) and
// a flat's end face
// (LONE_FLAT, its x face, grain along x) vary more with Bump 1 than 0 (the
// standard deviation of their luminance, Contrast 0)
test("bump tilts wood's end grain at its default Scale", async ({ page }) => {
  const wood = (bump) => allOf("wood", { pattern: 0, uniqueness: 0, bump });
  const found = {};
  await capsClose(page);
  // (its top at a slant to the view, where a tilt shows)
  await view(page, TILT);
  const capTop = await page.evaluate(async () => {
    const { dimensions: d } = await window.app.$scene3d();
    const p = window.__vm.BoardScene.scene
      .snapshot()
      .pieces.find((q) => q.kind === "cap");
    return { x: p.x, y: p.y + d.CAP_HEIGHT, z: p.z, half: 0.13 };
  });
  for (const bump of [0, 1]) {
    await setMaterials(page, wood(bump));
    found[`cap ${bump}`] = (await patches3D(page, [capTop]))[0].sd;
  }
  await show(page, "classic", LONE_FLAT, [0, 0]);
  await orthographic(page);
  await setUI(page, "board3DZoom", 3);
  for (const bump of [0, 1]) {
    await setMaterials(page, wood(bump));
    found[`end ${bump}`] = (await flatFace(page, [2, 2.5], "x")).sd;
  }
  const label = JSON.stringify(found);
  // (a capstone's top less: its rings, level under the lamps and a quarter
  // as close as they were before task 9 fix 11, tilt it less steeply; 0
  // before this fix at the default Scale, about 0.5 at every Scale since)
  expect(found["cap 1"] - found["cap 0"], label).toBeGreaterThanOrEqual(0.25);
  expect(found["end 1"] - found["end 0"], label).toBeGreaterThanOrEqual(1);
});

test("a flat's end face is end grain, its long edge long grain", async ({
  page,
}) => {
  await show(page, "classic", LONE_FLAT, [0, 0]);
  await orthographic(page);
  await setUI(page, "board3DZoom", 3);
  const both = async () => ({
    end: await flatFace(page, [2, 2.5], "x"),
    edge: await flatFace(page, [0, 2.5], "z"),
  });
  await setMaterials(page, allOf("none"));
  const plain = await both();
  await setMaterials(page, allOf("wood", WOOD_1));
  const wood = await both();
  const end = downOverAcross(wood.end, plain.end);
  const edge = downOverAcross(wood.edge, plain.edge);
  const label = `end ${end}, edge ${edge}`;
  // The long edge's stripes run along it; the end face's rings curve
  // across it, as much down it as across
  expect(edge, label).toBeGreaterThan(4);
  expect(end, label).toBeLessThan(2);
  expect(end, label).toBeGreaterThan(0.5);
});

test("a flip keeps each place's square pattern on its first frame", async ({
  page,
}) => {
  await show(page, "classic", POSITION, [0, 0]);
  await orthographic(page);
  // e1's place: empty before and after a diagonal flip
  const { x, z } = (await snapshot(page)).squares.find((q) => q.coord === "e1");
  const patch = async () => {
    const [p] = await patches3D(page, [{ x, y: 0, z, half: 0.35 }]);
    return [...p.rows, ...p.cols];
  };
  // Its pattern alone: less the place drawn plain, so that the shading is
  // left out
  const less = (a, b) => a.map((v, i) => v - b[i]);
  const stone = allOf("stone", { pattern: 1, uniqueness: 1 });
  await setMaterials(page, allOf("none"));
  const plainBefore = await patch();
  await setMaterials(page, stone);
  const before = less(await patch(), plainBefore);
  const id = (await snapshot(page)).pieces.find((p) => p.square).id;
  await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0));
  await setUI(page, "boardTransform", [1, 1]);
  const held = await holdClockWhen(page, id, "shot.squarePattern < 0.999", {
    scene: "window.__vm.BoardScene.scene",
    step: 0.01,
  });
  expect(held, "held on the flip's first frame").toBe(true);
  const first = less(await patch(), plainBefore);
  await letClockGo(page, 1, "window.__vm.BoardScene.scene");
  await expect
    .poll(async () => (await stats(page)).animating, { timeout: 30000 })
    .toBe(false);
  await sceneAtRest(page);
  const rest = await patch();
  await setMaterials(page, allOf("none"));
  const after = less(rest, await patch());
  const label = `first frame ${correlation(
    first,
    before
  )}, at rest ${correlation(after, before)}`;
  expect(correlation(first, before), label).toBeGreaterThan(0.95);
  // (the place shows another square at rest: the test can see a change)
  expect(correlation(after, before), label).toBeLessThan(0.5);
});

// Close up, wood's relief on a flat's end face, its rings, is no harsher
// than task 48 found it, and stone's is as task 48 left it: the patch's sd
// with bump 1 over that with bump 0 (pattern 0), on the same face seen the
// same way, so that how the lamps light it is left out. Until task 48 the
// test held wood gentler than stone, measured live (textures.js RECIPES:
// wood's end grain about 10°, its 23° with every ring's relief about twice
// wood's measure here): wood 13.3, stone 15.2 (22.0 until task-10 fix 3,
// when its speckle's relief, which close up drew as blocks, was faded
// sooner). Task 48 cut stone's speckle's relief to under a third
// (TEX_SPECK_RELIEF), on purpose, so that zooming in no longer darkens a
// stone top: close up stone now measures STONE_CLOSE_NOW, under wood's
// 12.9, and the old relation no longer holds. So wood's bar stays where it
// was, against stone's figure before (STONE_CLOSE_BEFORE), and stone's
// own figure is pinned.
const STONE_CLOSE_BEFORE = 15.2;
const STONE_CLOSE_NOW = 7.6;
test("close up, wood's end grain and stone's relief keep task 48's measure", async ({
  page,
}) => {
  await show(page, "classic", LONE_FLAT, [0, 0]);
  await orthographic(page);
  await setUI(page, "board3DZoom", 3);
  await view(page, [2, 2.5]);
  // d3's flat's end face toward the camera (its grain along x)
  const spot = await page.evaluate(async () => {
    const { dimensions: d } = await window.app.$scene3d();
    const vm = window.__vm.BoardScene;
    const eye = vm.camera.position;
    const p = vm.scene.snapshot().pieces.find((p) => p.square === "d3");
    return {
      x: p.x + (Math.sign(eye[0] - p.x) * d.FLAT_SIZE) / 2,
      y: p.y + d.FLAT_THICKNESS / 2,
      z: p.z,
      plane: "x",
      // (clear of the rounded edges)
      halves: [d.FLAT_SIZE / 2 - 0.07, d.FLAT_THICKNESS / 2 - 0.06],
    };
  });
  const relief = {};
  for (const texture of ["stone", "wood"]) {
    const sd = [];
    for (const bump of [0, 1]) {
      await setMaterials(
        page,
        // (Cavity 0: this test measures the bump; Cavity has its own tests)
        allOf(texture, { pattern: 0, uniqueness: 0, bump, cavity: 0 })
      );
      sd.push((await patches3D(page, [spot]))[0].sd);
    }
    relief[texture] = Math.sqrt(Math.max(0, sd[1] ** 2 - sd[0] ** 2));
  }
  const text = JSON.stringify(relief);
  expect(relief.wood / STONE_CLOSE_BEFORE, text).toBeLessThan(0.9);
  // (stone's own, as task 48 left it)
  expect(Math.abs(relief.stone / STONE_CLOSE_NOW - 1), text).toBeLessThan(0.1);
});

// The luminance of the pixels of each spot (patches3D's, on the plane y,
// seen from straight above), as drawn now: { w, h, lum } by row from the top
const pixelsOf = (page, spots) =>
  page.evaluate(async (spots) => {
    const { camera } = await window.app.$scene3d();
    const { scene, camera: cam } = window.__vm.BoardScene;
    return spots.map(({ x, y, z, halves: [a, b] }) => {
      const corners = [
        [x - a, y, z - b],
        [x + a, y, z + b],
      ].map((p) => camera.project(cam, p));
      const x0 = Math.ceil(Math.min(corners[0][0], corners[1][0]));
      const y0 = Math.ceil(Math.min(corners[0][1], corners[1][1]));
      const x1 = Math.floor(Math.max(corners[0][0], corners[1][0]));
      const y1 = Math.floor(Math.max(corners[0][1], corners[1][1]));
      const ratio = window.devicePixelRatio || 1;
      return {
        w: Math.round((x1 - x0) * ratio),
        h: Math.round((y1 - y0) * ratio),
        lum: scene
          .readPixels(x0, y0, x1 - x0, y1 - y0)
          .map(([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b),
      };
    });
  }, spots);
// How much more a pattern (`pixels` less `plain`, pixelsOf's) changes from
// pixel to pixel across the view than down it: wood's grain running down
// the view changes most across it
const acrossOverDown = (pixels, plain) => {
  const { w, h } = pixels;
  const at = (i, j) => pixels.lum[j * w + i] - plain.lum[j * w + i];
  let across = 0;
  let down = 0;
  for (let j = 0; j < h - 1; j++) {
    for (let i = 0; i < w - 1; i++) {
      across += (at(i + 1, j) - at(i, j)) ** 2;
      down += (at(i, j + 1) - at(i, j)) ** 2;
    }
  }
  return across / down;
};

// The frame is four rails, each with its grain along its own length, and
// the panel one plank along its length: from straight above, the left
// rail's and the panel's grain run down the view, the near rail's across it
test("each of the frame's rails has its grain along it", async ({ page }) => {
  await show(page, "classic", EMPTY_8, [0, 0]);
  await orthographic(page);
  const spots = await page.evaluate(async () => {
    const { dimensions: d } = await window.app.$scene3d();
    const { frame, hole, panel } = window.__vm.BoardScene.layout;
    // (clear of the bevels)
    const across = Math.min(hole.x0 - frame.x0, frame.z1 - hole.z1) / 2 - 0.05;
    const middle = (hole.z0 + hole.z1) / 2;
    return [
      {
        x: (frame.x0 + hole.x0) / 2,
        y: d.LIP,
        z: middle,
        halves: [across, 1.5],
      },
      {
        x: (hole.x0 + hole.x1) / 2,
        y: d.LIP,
        z: (hole.z1 + frame.z1) / 2,
        halves: [1.5, across],
      },
      // (beside the reserve's first column, between two of its piles)
      { x: panel.x0 + 0.12, y: 0, z: 0, halves: [0.08, 0.3] },
    ];
  });
  // (the frame laid Along the Rails: One Piece is its default since task 47)
  const railed = (set) => ({
    ...set,
    frame: { ...set.frame, layout: "rails" },
  });
  await setMaterials(page, railed(allOf("none")));
  const plain = await pixelsOf(page, spots);
  await setMaterials(page, railed(allOf("wood", WOOD_1)));
  const wood = await pixelsOf(page, spots);
  const [left, near, panel] = wood.map((pixels, i) =>
    acrossOverDown(pixels, plain[i])
  );
  const label = `left ${left}, near ${near}, panel ${panel}`;
  expect(left, label).toBeGreaterThan(2);
  expect(near, label).toBeLessThan(0.5);
  expect(panel, label).toBeGreaterThan(2);
});

// The built-in Discord and Zen carry Craig's materials (task 24): chosen,
// with 3D on and nothing of mine over them, the 3D board resolves and
// draws them; mine show over them with the switch on
const BUILT_IN_MATERIALS = {
  // (Craig's of 2026-12-04, task 47: stone pieces without a border for both
  // players; a metal board in one piece up the files, at Scale 0, which the
  // panel takes; a plain frame in one piece)
  discord: {
    board1: {
      texture: "metal",
      pattern: 0.05,
      scale: 0,
      scaleY: 1,
      scaleZ: 1,
      uniqueness: 0.3,
      roughness: 0.3,
      clearcoat: 0.4,
      bump: 0.05,
      layout: "seamless",
      angle: 90,
    },
    panel: { texture: "metal", roughness: 0.3, scale: 0 },
    frame: { texture: "none", layout: "seamless", roughness: 0.6 },
    all: {
      texture: "stone",
      pattern: 0.3,
      uniqueness: 1,
      roughness: 0.2,
      sheen: 0.1,
      clearcoat: 0,
      bump: 0.15,
      border: "none",
    },
    white: {
      flat: {
        texture: "stone",
        border: "none",
        pattern: 0.3,
        uniqueness: 1,
        roughness: 0.2,
        sheen: 0.1,
        clearcoat: 0,
        bump: 0.15,
      },
      flatEdge: { texture: "stone", uniqueness: 1, bump: 0.15 },
      cap: { texture: "stone", border: "none", roughness: 0.2 },
    },
  },
  // (Craig's Zen of 2026-11-30, task 25: stone pieces for both players,
  // a wood board in one piece up the files; task 27: a smooth stone frame
  // in one piece, its Scale Y and Z linked to its Scale; task 70: the
  // pieces' stone at Contrast 0.2, Bump 0.2 and Roughness 0.15, the
  // frame's at Contrast 0.25)
  zen: {
    all: {
      texture: "stone",
      pattern: 0.2,
      uniqueness: 1,
      roughness: 0.15,
      sheen: 0.2,
      clearcoat: 0,
      bump: 0.2,
      border: "none",
    },
    board1: {
      texture: "wood",
      pattern: 0.1,
      scale: 0.1,
      scaleY: 1,
      scaleZ: 1,
      uniqueness: 0.5,
      roughness: 0.75,
      sheen: 0,
      clearcoat: 0,
      bump: 0.15,
      layout: "seamless",
      angle: 90,
    },
    panel: {
      texture: "wood",
      pattern: 0.1,
      scale: 0,
      scaleY: 1,
      scaleZ: 1,
      roughness: 0.75,
    },
    frame: {
      texture: "stone",
      pattern: 0.25,
      scale: 0.75,
      scaleY: null,
      scaleZ: null,
      uniqueness: 1,
      roughness: 0.65,
      sheen: 0.2,
      clearcoat: 0,
      bump: 0,
      frost: 0,
      layout: "seamless",
      angle: 0,
      border: "ring",
    },
    white: {
      flat: {
        texture: "stone",
        border: "none",
        pattern: 0.2,
        uniqueness: 1,
        roughness: 0.15,
        sheen: 0.2,
        clearcoat: 0,
        bump: 0.2,
      },
      flatEdge: { texture: "stone", uniqueness: 1, roughness: 0.15 },
      cap: { texture: "stone", border: "none", sheen: 0.2 },
    },
  },
  // (Craig's of 2026-12-01, task 31: stone pieces for both players, a
  // smooth stone board, each square its own cut, its dark squares plain;
  // the panel the board's; a plain frame in one piece; task 35: the board
  // at Bump 0.2 and Contrast 0.5, the pieces as they were)
  luna: {
    all: {
      texture: "stone",
      uniqueness: 1,
      roughness: 0.3,
      sheen: 0.2,
      clearcoat: 0,
      bump: 0.5,
      border: "none",
    },
    board1: {
      texture: "stone",
      pattern: 0.5,
      scale: 0.5,
      uniqueness: 0.5,
      roughness: 0.3,
      sheen: 0,
      bump: 0.2,
      layout: "each",
      angle: 0,
    },
    board2: { texture: "none", roughness: 0.5, layout: "each" },
    panel: { texture: "stone", pattern: 0.5, roughness: 0.3, bump: 0.2 },
    frame: {
      texture: "none",
      roughness: 0.5,
      sheen: 0.4,
      layout: "seamless",
      angle: 0,
    },
    white: {
      flat: {
        texture: "stone",
        border: "none",
        uniqueness: 1,
        roughness: 0.3,
        sheen: 0.2,
      },
      flatEdge: { texture: "stone", uniqueness: 1, roughness: 0.3 },
      cap: { texture: "stone", border: "none", sheen: 0.2 },
    },
  },
  // (Craig's of 2026-12-11, task 70: every piece Everything's wood,
  // smooth and faint, at Cavity 0.25; a wood board, its dark squares plain)
  ...Object.fromEntries(
    ["essence", "aaron"].map((id) => [
      id,
      {
        all: {
          texture: "wood",
          pattern: 0.1,
          scale: 0.5,
          uniqueness: 0.5,
          roughness: 0.15,
          sheen: 0.2,
          clearcoat: 0,
          bump: 0.15,
          frost: 0,
          cavity: 0.25,
        },
        board1: {
          texture: "wood",
          pattern: 0.3,
          scale: 0.75,
          scaleY: 0.25,
          scaleZ: 0.5,
          roughness: 0.5,
          layout: "alternating",
        },
        board2: { texture: "none", roughness: 0.8 },
        panel: { texture: "none", roughness: 0.8 },
        frame: { texture: "none", layout: "seamless", roughness: 0.6 },
        white: {
          flat: {
            texture: "wood",
            pattern: 0.1,
            roughness: 0.15,
            cavity: 0.25,
          },
          flatEdge: { texture: "wood", bump: 0.15, clearcoat: 0 },
          cap: { texture: "wood", pattern: 0.1, sheen: 0.2, clearcoat: 0 },
        },
      },
    ])
  ),
  // (Craig's of 2026-11-30, made for Classic in fix round 1 and moved to
  // Stealth in fix round 3: plain matte pieces with a thin clearcoat; a
  // polished metal board in one piece, its light squares rougher, the panel
  // the board's, the frame Everything's)
  stealth: {
    all: {
      texture: "none",
      roughness: 1,
      sheen: 0,
      clearcoat: 0.1,
      border: "ring",
    },
    board1: {
      texture: "metal",
      pattern: 0,
      scale: 0,
      uniqueness: 0.3,
      roughness: 0.45,
      layout: "seamless",
      angle: 90,
    },
    board2: {
      texture: "metal",
      roughness: 0.35,
      layout: "seamless",
      angle: 90,
    },
    panel: { texture: "metal", roughness: 0.35 },
    frame: {
      texture: "none",
      layout: "seamless",
      roughness: 1,
      clearcoat: 0.1,
    },
    white: {
      flat: { texture: "none", roughness: 1, clearcoat: 0.1, border: "ring" },
      cap: { texture: "none", roughness: 1, clearcoat: 0.1 },
    },
  },
};
for (const [id, wanted] of Object.entries(BUILT_IN_MATERIALS)) {
  test(`the built-in ${id} theme carries its materials to the 3D board`, async ({
    page,
  }) => {
    // (the theme's own, as a fresh user has them: the specs' baseline
    // takes PLAIN_THEMES' away, helpers.js plainThemes)
    if (PLAIN_THEMES.includes(id)) {
      await themeMaterials(page, id, true);
    }
    await show(page, id, POSITION, [0, 0]);
    const resolved = await page.evaluate(() =>
      JSON.parse(JSON.stringify(window.app.$store.getters["ui/materials"]))
    );
    const label = JSON.stringify(resolved);
    expect(resolved.board1, label).toMatchObject(wanted.board1);
    expect(resolved.board2, label).toMatchObject(
      wanted.board2 || wanted.board1
    );
    expect(resolved.panel, label).toMatchObject(wanted.panel);
    expect(resolved.frame, label).toMatchObject(wanted.frame);
    for (const [slot, material] of Object.entries(wanted.white)) {
      expect(resolved.pieces[1][slot], slot).toMatchObject(material);
    }
    // Everything's, as the theme states it (task 25)
    const theme = await page.evaluate(() =>
      JSON.parse(JSON.stringify(window.app.$store.state.ui.theme.materials))
    );
    if (wanted.all) {
      expect(theme.all).toEqual(wanted.all);
    }
    // The theme's players are together (sync), so both draw player 1's
    // slots (utils/materials.js own), and the theme stores none of player
    // 2's, which nothing would read
    const stored = await page.evaluate(() =>
      JSON.parse(JSON.stringify(window.app.$store.state.ui.theme.materials))
    );
    // (a theme written minimized, task 47, states no players at all when
    // they are together and set nothing of their own)
    const players = stored.players || {};
    expect(players.sync === undefined || players.sync).toBe(true);
    expect(resolved.pieces[2]).toEqual(resolved.pieces[1]);
    expect(players[2]).toBeUndefined();
    // (drawn: the scene's looks are these)
    const { looks } = await snapshot(page);
    expect(looks.surfaces.board1.texture).toBe(wanted.board1.texture);
    expect(looks.surfaces.board1).toMatchObject({
      layout: wanted.board1.layout || "alternating",
      angle: wanted.board1.angle || 0,
    });
    expect(looks.surfaces.frame.texture).toBe(wanted.frame.texture);
    // Mine over the theme's, with the switch on
    await setMaterials(page, allOf("wood"));
    await setUI(page, "board3DMyMaterials", "always");
    await sceneAtRest(page);
    const mine = await page.evaluate(
      () => window.app.$store.getters["ui/materials"].board1.texture
    );
    expect(mine).toBe("wood");
  });
}

// (task 47) Each built-in theme with materials, as a fresh user has it, from
// straight above at Medium: its squares (light and dark apart), its panel
// and its pieces' tops each average, in linear light, to the theme's 2D
// colours there (the top view matches 2D), within colorMatches: each
// square's colour as the 2D board draws it (its shape's, ring tint
// included), the panel's, and each piece's flat colour composited over its
// square where it is see-through (task 44: these once read against the
// scene drawn without the materials, which is off 2D itself by the lamps'
// lift on a near-black channel). A part of metal, or with sheen or clearcoat
// above 0, is exempt, as is frosted glass (frost whitens it: a stated
// exception), as the Global Constraints have it. The panel is a mean too,
// as the squares are: of the pixels on a grid over it that show the panel
// without the materials (within PANEL_NEAR of its spot, so not a pile of
// the reserve), the same pixels with them. (One spot, 0.1 squares across,
// reads a pattern's local light or dark: Stone at Pattern 1 moves it by up
// to 9 levels, either way.) PANEL_NEAR is tight enough to leave out the
// reserve piles' soft shade on the panel too, which reads up to 9 levels
// darker than the open panel and once pulled the mean off 2D by as much.
const PANEL_NEAR = 4;
// Every built-in theme with materials of its own
const THEMES_WITH_MATERIALS = [
  "aaron",
  "aer",
  "aether",
  "aqua",
  "atlas",
  "discord",
  "essence",
  "ignis",
  "luna",
  "stealth",
  "terra",
  "zen",
];
for (const id of THEMES_WITH_MATERIALS) {
  test(`from straight above, ${id}'s materials keep its 2D colours`, async ({
    page,
  }) => {
    const plainBefore = PLAIN_THEMES.includes(id);
    const dark = (coord) =>
      (coord.charCodeAt(0) - 97) % 2 === (Number(coord.slice(1)) - 1) % 2;
    // The light and dark squares' means, the panel's, and each player's
    // pieces' tops', as drawn now
    const board = async () => {
      await loadPTN(page, EMPTY_8);
      await sceneAtRest(page);
      const { squares } = await snapshot(page);
      const patches = await patches3D(
        page,
        squares.map(({ x, z }) => ({ x, y: 0, z, half: 0.3 }))
      );
      const means = [0, 1].map((kind) =>
        meanOf(
          patches
            .filter((_, i) => Number(dark(squares[i].coord)) === kind)
            .map((p) => p.mean)
        )
      );
      const { panel } = await read(page, ["panel"]);
      const grid = await page.evaluate(() => {
        const { x0, x1, z0, z1 } = window.__vm.BoardScene.layout.panel;
        const out = [];
        for (let i = 0; i <= 20; i++) {
          for (let j = 0; j <= 40; j++) {
            out.push({
              x: x0 + ((x1 - x0) * i) / 20,
              y: 0,
              z: z0 + ((z1 - z0) * j) / 40,
              half: 0,
            });
          }
        }
        return out;
      });
      const panelGrid = (await patches3D(page, grid)).map((p) => p.mean);
      return { light: means[0], dark: means[1], panel, panelGrid };
    };
    const pieces = async () => {
      await loadPTN(page, SPREAD_8);
      await sceneAtRest(page);
      const tops = await pieceTops(page, 0.15);
      return Object.fromEntries(
        [1, 2].map((player) => [
          `pieces ${player}`,
          meanOf(tops.filter((t) => t.color === player).map((t) => t.mean)),
        ])
      );
    };
    const shown = async () => ({ ...(await board()), ...(await pieces()) });
    // The theme's 2D colours for the parts read: each square's (its
    // shape's on a styled board, its ring's tint), the panel's, and each
    // player's pieces' tops' (the flat over its square, composited where
    // see-through), meaned as the drawn parts are
    const twoD = async () => {
      const { squares, panel, flats, on } = await page.evaluate(
        async (SPREAD_8) => {
          const { layout, theme } = await window.app.$scene3d();
          const colors = theme.sceneTheme(window.app.$store.state.ui.theme);
          const squares = {};
          layout.squares({ size: 8, transform: [0, 0] }).forEach((square) => {
            const ring = layout.shownRing(square.ring, 8, colors.rings);
            squares[square.coord] = (colors.rings.squares[ring] ||
              colors.squares)[square.dark ? 1 : 0];
          });
          const on = {};
          window.__vm.BoardScene.scene
            .snapshot()
            .pieces.filter((p) => p.square)
            .forEach((p) => (on[p.id] = { square: p.square, color: p.color }));
          const flats = {};
          [1, 2].forEach(
            (n) =>
              (flats[n] = {
                color: colors.pieces[n].flat,
                alpha: colors.pieces[n].alpha.flat,
              })
          );
          return { squares, panel: colors.panel, flats, on };
        }
      );
      const coords = Object.keys(squares);
      const out = {
        light: meanOf(
          coords.filter((c) => !dark(c)).map((c) => rgbOf(squares[c]))
        ),
        dark: meanOf(
          coords.filter((c) => dark(c)).map((c) => rgbOf(squares[c]))
        ),
        panel: rgbOf(panel),
      };
      [1, 2].forEach((player) => {
        const placed = Object.values(on).filter((p) => p.color === player);
        expect(placed.length, `${id} pieces ${player}`).toBeGreaterThan(0);
        out[`pieces ${player}`] = meanOf(
          placed.map((p) =>
            rgbOf(
              compositeColors(
                squares[p.square],
                flats[player].color,
                flats[player].alpha
              )
            )
          )
        );
      });
      return out;
    };
    // (the panel's own colour, without the evaluation bar the opening
    // data may lay over it, as the 2D board's panel holds it too)
    const evalBar = await page.evaluate(
      () => window.app.$store.state.ui.boardEvalBar
    );
    try {
      await setUI(page, "boardEvalBar", false);
      await show(page, id, EMPTY_8, [0, 0]);
      await themeMaterials(page, id, false);
      await sceneAtRest(page);
      const plain = await shown();
      await themeMaterials(page, id, true);
      await sceneAtRest(page);
      const { materials, looks } = await page.evaluate(() => ({
        materials: JSON.parse(
          JSON.stringify(window.app.$store.getters["ui/materials"])
        ),
        looks: JSON.parse(
          JSON.stringify(window.__vm.BoardScene.scene.snapshot().looks)
        ),
      }));
      expect(materials, id).toBeTruthy();
      const exempt = (material, glass = false) =>
        material.texture === "metal" ||
        material.sheen > 0 ||
        material.clearcoat > 0 ||
        (glass && material.frost > 0);
      const parts = {
        light: exempt(materials.board1),
        dark: exempt(materials.board2),
        panel: exempt(materials.panel),
        "pieces 1": exempt(
          materials.pieces[1].flat,
          looks.pieces[1].flat.glass.face
        ),
        "pieces 2": exempt(
          materials.pieces[2].flat,
          looks.pieces[2].flat.glass.face
        ),
      };
      const textured = await shown();
      // (SPREAD_8 is on the board: its pieces' squares)
      const wanted = await twoD();
      // (the panel's pixels: those the plain panel shows)
      const onPanel = plain.panelGrid
        .map((color, i) => (apart(color, plain.panel) <= PANEL_NEAR ? i : -1))
        .filter((i) => i >= 0);
      expect(onPanel.length, id).toBeGreaterThan(50);
      [plain, textured].forEach((drawn) => {
        drawn.panel = meanOf(onPanel.map((i) => drawn.panelGrid[i]));
        delete drawn.panelGrid;
      });
      const checked = Object.keys(parts).filter((part) => !parts[part]);
      const label = `${id}: checked ${checked}; ${JSON.stringify({
        "2D": wanted,
        plain,
        textured,
      })}`;
      checked.forEach((part) =>
        expect(
          colorMatches(textured[part], wanted[part]),
          `${part} ${label}`
        ).toBe(true)
      );
    } finally {
      await themeMaterials(page, id, !plainBefore);
      await setUI(page, "boardEvalBar", evalBar);
    }
  });
}

// The luminance drawn at each of `points` (in the room), as drawn now
const roomLum = (page, points) =>
  page.evaluate(async (points) => {
    const { camera } = await window.app.$scene3d();
    const vm = window.__vm.BoardScene;
    const gl = vm.$el.getContext("webgl2");
    vm.scene.readPixel(0, 0);
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const data = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
    const ratio = w / vm.$el.getBoundingClientRect().width;
    return points.map((point) => {
      const [x, y] = camera.project(vm.camera, point).map((v) => v * ratio);
      const i = ((h - 1 - Math.floor(y)) * w + Math.floor(x)) * 4;
      return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    });
  }, points);
// The whole frame drawn with the material set `a`, then with `b`: how many
// pixels differ, and by how many levels at most (the first frame kept in
// the page meanwhile, and let go)
const materialsDiff = async (page, a, b) => {
  const read = async (set, compare) => {
    await setMaterials(page, set);
    return page.evaluate((compare) => {
      const vm = window.__vm.BoardScene;
      const gl = vm.$el.getContext("webgl2");
      vm.scene.readPixel(0, 0);
      const data = new Uint8Array(
        gl.drawingBufferWidth * gl.drawingBufferHeight * 4
      );
      gl.readPixels(
        0,
        0,
        gl.drawingBufferWidth,
        gl.drawingBufferHeight,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        data
      );
      if (!compare) {
        window.__materialsDiff = data;
        return null;
      }
      const one = window.__materialsDiff;
      delete window.__materialsDiff;
      let count = 0;
      let max = 0;
      for (let i = 0; i < one.length; i += 4) {
        const d = Math.max(
          Math.abs(one[i] - data[i]),
          Math.abs(one[i + 1] - data[i + 1]),
          Math.abs(one[i + 2] - data[i + 2])
        );
        if (d) {
          count++;
          max = Math.max(max, d);
        }
      }
      return { count, max };
    }, compare);
  };
  await read(a, false);
  return read(b, true);
};
// The frame alone in `texture`, laid `way` (task 24): "rails", or an old
// Seamless Orientation's name, as its new fields (task 25)
const frameOf = (texture, way, fields = {}) => ({
  ...emptyMaterialSet(),
  frame: { ...DEFAULTS.frame, texture, ...laidAs(way), ...fields },
});

// A frame laid Seamless is one pattern over the whole frame, as if cut from
// one slab: nothing meets at its corners, where Along the Rails (each rail
// its own, its grain along it) has two patterns meet at the mitre. From
// straight above, on a line along the near left mitre (from the hole's
// corner to the frame's), the pattern (the textured frame less the plain
// one) a pixel or so either side of it: its mean step from one side to the
// other, against the step between two points as far apart within one
// rail. One pattern steps no more there than anywhere (measured 1 to 1.7);
// two step several times more (6 on wood, 23 on metal).
// Along the Rails draws as a frame stored with the old Rails, pixel for
// pixel; a frame that stores no way of laying its pattern, or any old
// Orientation a frame stored before but Rails and its two Seamless
// (Alternating, unread, before task 24; or a squares' one), draws as the
// default, One Piece at 0 (task 47). Switching between them compiles
// nothing.
test("a Seamless frame runs on across its corners, Along the Rails meets at them", async ({
  page,
}) => {
  await show(page, "classic", EMPTY_8, [0, 0]);
  await orthographic(page);
  const sides = await page.evaluate(async () => {
    const { dimensions: d } = await window.app.$scene3d();
    const { frame, hole } = window.__vm.BoardScene.layout;
    const from = [hole.x0, hole.z1];
    const to = [frame.x0, frame.z1];
    const way = [to[0] - from[0], to[1] - from[1]];
    const length = Math.hypot(...way);
    // (across the mitre, a few pixels each way)
    const n = [-way[1] / length, way[0] / length];
    // (a pair either side of the mitre; and, to measure against, a pair as
    // far apart within one rail)
    const off = 0.012;
    const side = (shift) => {
      const points = [];
      for (let i = 0; i <= 80; i++) {
        const t = 0.2 + (0.6 * i) / 80;
        points.push([
          from[0] + way[0] * t + n[0] * shift,
          d.LIP,
          from[1] + way[1] * t + n[1] * shift,
        ]);
      }
      return points;
    };
    return [side(off), side(-off), side(0.06 + off), side(0.06 - off)];
  });
  const across = async (set) => {
    await setMaterials(page, set);
    return Promise.all(sides.map((points) => roomLum(page, points)));
  };
  const plain = await across(frameOf("none", "rails"));
  // (the step from one side of the mitre to the other, as a share of the
  // step between two points as far apart within one rail)
  const alike = {};
  for (const texture of ["wood", "metal"]) {
    const fields = { pattern: 1, bump: 0, scale: 1, ...matte(texture) };
    for (const orientation of [
      "rails",
      "seamlessHorizontal",
      "seamlessVertical",
    ]) {
      const [a, b, c, e] = (
        await across(frameOf(texture, orientation, fields))
      ).map((line, k) => line.map((v, i) => v - plain[k][i]));
      const step = (x, y) =>
        x.reduce((sum, v, i) => sum + Math.abs(v - y[i]), 0) / x.length;
      alike[`${texture} ${orientation}`] =
        Math.round((step(a, b) / step(c, e)) * 100) / 100;
    }
  }
  const label = JSON.stringify(alike);
  for (const texture of ["wood", "metal"]) {
    expect(alike[`${texture} rails`], label).toBeGreaterThan(4);
    for (const seamless of ["seamlessHorizontal", "seamlessVertical"]) {
      expect(alike[`${texture} ${seamless}`], label).toBeLessThan(2);
    }
  }
  // Old stored values: Rails draws as Along the Rails; a frame stored with
  // no way of laying its pattern, or with an Orientation but Rails and the
  // two Seamless, draws as the default, One Piece at 0 (task 47)
  const programs = await programsOf(page);
  const wood = { pattern: 1, scaleY: 0.2 };
  const stored = (orientation) => {
    const frame = { ...DEFAULTS.frame, texture: "wood", ...wood, orientation };
    LAYING_FIELDS.forEach((field) => delete frame[field]);
    return { ...emptyMaterialSet(), frame };
  };
  for (const [old, way] of [
    [undefined, "seamlessHorizontal"],
    ["rails", "rails"],
    ["alternating", "seamlessHorizontal"],
    ["diagonal", "seamlessHorizontal"],
    ["seamless", "seamlessHorizontal"],
  ]) {
    expect(
      await materialsDiff(page, frameOf("wood", way, wood), stored(old)),
      String(old)
    ).toEqual({ count: 0, max: 0 });
  }
  // Seamless is another picture, compiled by none
  expect(
    (
      await materialsDiff(
        page,
        frameOf("wood", "rails", wood),
        frameOf("wood", "seamlessVertical", wood)
      )
    ).count
  ).toBeGreaterThan(1000);
  expect(await programsOf(page)).toBe(programs);
});

// The frame belongs to the room (Craig, 2026-11-29: "Frame shouldn't change
// when board is transformed"): laid Seamless as along its rails, its
// pattern is fixed to the frame itself, and a turn or a flip of the board
// changes nothing of it. From straight above, with the board's labels off
// (they are drawn on the frame and change with the board), at points on
// the frame's top all round it, in the room: the same pixels before and
// after each turn and flip. And through a turn, round each of the frame's
// four corners (where the turning board never passes over it), the
// pattern's contrast (the luminance's spread over its mean) in every frame
// is what it is at rest: never faded.
test("a Seamless frame's pattern stays as it is when the board turns or flips", async ({
  page,
}) => {
  // (without the unplayed pieces' panel, the frame round the board alone)
  await setUI(page, "unplayedPieces", false);
  await setUI(page, "axisLabels", false);
  await show(page, "classic", EMPTY_8, [0, 0]);
  await orthographic(page);
  // Points on the frame's top all round it, in the room; and a patch round
  // each of its corners, as points
  const { all, corners } = await page.evaluate(async () => {
    const { dimensions: d } = await window.app.$scene3d();
    const { frame, hole } = window.__vm.BoardScene.layout;
    const lerp = (a, b, t) => a + (b - a) * t;
    const all = [];
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      for (const k of [0.25, 0.5, 0.75]) {
        all.push(
          [lerp(frame.x0, frame.x1, t), d.LIP, lerp(frame.z0, hole.z0, k)],
          [lerp(frame.x0, frame.x1, t), d.LIP, lerp(hole.z1, frame.z1, k)],
          [lerp(frame.x0, hole.x0, k), d.LIP, lerp(frame.z0, frame.z1, t)],
          [lerp(hole.x1, frame.x1, k), d.LIP, lerp(frame.z0, frame.z1, t)]
        );
      }
    }
    const corners = [];
    for (const [x0, x1] of [
      [frame.x0, hole.x0],
      [hole.x1, frame.x1],
    ]) {
      for (const [z0, z1] of [
        [frame.z0, hole.z0],
        [hole.z1, frame.z1],
      ]) {
        for (let i = 1; i < 12; i++) {
          for (let j = 1; j < 12; j++) {
            corners.push([lerp(x0, x1, i / 12), d.LIP, lerp(z0, z1, j / 12)]);
          }
        }
      }
    }
    return { all, corners };
  });
  // Through a turn to `transform`, the scene's clock held and stepped a
  // 30th of a second a frame: the corners' contrast in each frame, and
  // whether the board was turning in it
  const contrastThrough = (transform) =>
    page.evaluate(
      async ([points, transform]) => {
        const { camera } = await window.app.$scene3d();
        const vm = window.__vm.BoardScene;
        const scene = vm.scene;
        const gl = vm.$el.getContext("webgl2");
        const w = gl.drawingBufferWidth;
        const h = gl.drawingBufferHeight;
        const ratio = w / vm.$el.getBoundingClientRect().width;
        const frames = [];
        const frame = () => {
          scene.drawNow();
          const data = new Uint8Array(w * h * 4);
          gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
          const lums = points.map((point) => {
            const [x, y] = camera
              .project(vm.camera, point)
              .map((v) => v * ratio);
            const i = ((h - 1 - Math.floor(y)) * w + Math.floor(x)) * 4;
            return (
              0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
            );
          });
          const mean = lums.reduce((s, v) => s + v, 0) / lums.length;
          const sd = Math.sqrt(
            lums.reduce((s, v) => s + (v - mean) ** 2, 0) / lums.length
          );
          frames.push({ contrast: sd / mean, turning: scene.stats().turning });
        };
        if (!window.__realNow) {
          window.__realNow = performance.now.bind(performance);
        }
        let t = window.__realNow();
        performance.now = () => t;
        try {
          scene.setTimeScale(1);
          frame();
          await window.app.$store.dispatch("ui/SET_UI", [
            "boardTransform",
            transform,
          ]);
          for (let i = 0; i < 100 && !scene.stats().animating; i++) {
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          for (let i = 0; i < 1000 && scene.stats().animating; i++) {
            frame();
            t += (1 / 30 - 1e-7) * 1000;
          }
          frame();
        } finally {
          performance.now = window.__realNow;
          delete window.__realNow;
        }
        return frames;
      },
      [corners, transform]
    );
  const fields = { pattern: 1, bump: 0, scaleY: 0.2 };
  const found = {};
  for (const orientation of ["rails", "seamlessVertical"]) {
    const set = frameOf("wood", orientation, fields);
    await setUI(page, "boardTransform", [0, 0]);
    await setMaterials(page, set);
    const before = await roomLum(page, all);
    for (const transform of [
      [1, 0],
      [0, 1],
      [3, 1],
    ]) {
      await setUI(page, "boardTransform", transform);
      await sceneAtRest(page);
      const after = await roomLum(page, all);
      found[`${orientation} ${transform}`] = after.filter(
        (v, i) => v !== before[i]
      ).length;
    }
    await setUI(page, "boardTransform", [0, 0]);
    await sceneAtRest(page);
    const frames = await contrastThrough([1, 0]);
    await sceneAtRest(page);
    const rest = frames[0].contrast;
    const turning = frames.filter((f) => f.turning);
    found[`${orientation} turning frames`] = turning.length;
    found[`${orientation} contrast`] = [rest, ...turning.map((f) => f.contrast)]
      .map((c) => c.toFixed(3))
      .join(" ");
    found[`${orientation} faded`] = turning.filter(
      (f) => Math.abs(f.contrast / rest - 1) > 0.1
    ).length;
  }
  await setUI(page, "boardTransform", [0, 0]);
  await setUI(page, "unplayedPieces", true);
  await setUI(page, "axisLabels", true);
  await sceneAtRest(page);
  const label = JSON.stringify(found, null, 1);
  for (const orientation of ["rails", "seamlessVertical"]) {
    for (const transform of ["1,0", "0,1", "3,1"]) {
      expect(found[`${orientation} ${transform}`], label).toBe(0);
    }
    expect(found[`${orientation} turning frames`], label).toBeGreaterThan(3);
    expect(found[`${orientation} faded`], label).toBe(0);
  }
});

// Under the board (the vertical layout) the panel is the panel beside it
// turned a quarter turn, material and all: its grain along its length, and
// its Scale X, Y and Z, its stone, its planks and their seeds turned with
// it. On a scene of its own, the panel as wide in both layouts, from
// straight above: each point of a patch well inside the panel, in the
// panel's own frame, is drawn in the vertical layout as in the horizontal
// one (its pattern: the textured pixel over the plain one, which takes the
// lamps' light out), for wood, stone and brushed metal at unequal scales.
const PANEL_LAYOUTS = {
  horizontal: {
    space: { width: 900, height: 900 },
    origin: { x: 450, y: 450 },
    width: 465,
    height: 395.2,
    cols: [0, 360, 105],
    rows: [0, 35.2, 360, 0, 0],
    em: 15.75,
  },
  vertical: {
    space: { width: 900, height: 900 },
    origin: { x: 450, y: 450 },
    width: 360,
    height: 500.2,
    cols: [0, 360, 0],
    rows: [0, 35.2, 360, 105, 0],
    em: 15.75,
  },
};
// The patch, in the panel's own frame: x across it (from its middle line
// toward the board), z along it
const PANEL_PATCH = { x: [-0.7, -0.15], z: [-1.2, 1.2], step: 0.01 };
const panelPattern = (page, look) =>
  page.evaluate(
    async ([layouts, patch, look]) => {
      const s = await window.app.$scene3d();
      const { state, getters } = window.app.$store;
      const out = {};
      for (const [name, metrics] of Object.entries(layouts)) {
        const canvas = document.createElement("canvas");
        canvas.style.cssText =
          "position:fixed;left:0;top:0;width:900px;height:900px;z-index:9999";
        document.body.appendChild(canvas);
        const scene = s.createScene(canvas, { pixelRatio: 1, shadowSize: 256 });
        try {
          const layout = s.layout.boardLayout(metrics, { size: 6 });
          scene.setSize(900, 900);
          scene.setLayout(layout);
          scene.setTheme(s.theme.sceneTheme(getters["ui/theme"]("classic")));
          scene.setSquares(s.layout.squares({ size: 6, transform: [0, 0] }));
          scene.setPieces([], state.game.config.pieceCounts);
          const { x0, z0, x1, z1 } = layout.panel;
          const centre = [(x0 + x1) / 2, 0, (z0 + z1) / 2];
          const make = (x, y) =>
            s.camera.cameraFor({
              matrix: s.camera.cssMatrix({ rotation: [0, 0], scale: 2, x, y }),
              metrics,
              layout,
              perspective: 0,
            });
          const at = s.camera.project(make(0, 0), centre);
          const cam = make(450 - at[0], 450 - at[1]);
          scene.setCamera(cam);
          const shot = scene.snapshot();
          const yaw = shot.panelYaw || 0;
          // A point of the panel's own frame, in the room
          const room = ([u, v]) => [
            centre[0] + u * Math.cos(yaw) + v * Math.sin(yaw),
            0,
            centre[2] - u * Math.sin(yaw) + v * Math.cos(yaw),
          ];
          const points = [];
          for (let u = patch.x[0]; u <= patch.x[1] + 1e-9; u += patch.step) {
            for (let v = patch.z[0]; v <= patch.z[1] + 1e-9; v += patch.step) {
              points.push(s.camera.project(cam, room([u, v])).map(Math.floor));
            }
          }
          const read = (material) => {
            const set = JSON.parse(JSON.stringify(getters["ui/materials"]));
            set.panel = { ...set.panel, ...material };
            scene.setMaterials(set);
            const pixels = scene.readPixels(0, 0, 900, 900);
            return points.map(([x, y]) => {
              const [r, g, b] = pixels[y * 900 + x];
              return 0.2126 * r + 0.7152 * g + 0.0722 * b;
            });
          };
          const plain = read({ texture: "none" });
          const textured = read(look);
          out[name] = {
            yaw: shot.panelYaw,
            rails: shot.panelRails,
            pattern: textured.map((v, i) => v / Math.max(plain[i], 1)),
          };
        } finally {
          scene.dispose();
          canvas.remove();
        }
      }
      return out;
    },
    [PANEL_LAYOUTS, PANEL_PATCH, look]
  );
test("under the board the panel is the panel beside it turned, material and all", async ({
  page,
}) => {
  await loadPTN(page, '[Size "6"]');
  const unequal = {
    pattern: 1,
    uniqueness: 0,
    bump: 0,
    scale: 0.15,
    scaleY: 0.9,
    scaleZ: 0.9,
  };
  for (const texture of ["wood", "stone", "metal"]) {
    const { horizontal, vertical } = await panelPattern(page, {
      texture,
      ...unequal,
    });
    // The pattern: point for point the same, but for sampling
    const r = correlation(horizontal.pattern, vertical.pattern);
    expect(r, `${texture}: correlation ${r}`).toBeGreaterThan(0.9);
    // Its pattern frame: the same rails in the panel's own frame, the
    // panel turned a quarter turn (its edge beside the board, the board's)
    expect(horizontal.yaw, texture).toBe(0);
    expect(vertical.yaw, texture).toBeCloseTo(-Math.PI / 2, 6);
    ["inner", "outer"].forEach((side) =>
      Object.keys(horizontal.rails[side]).forEach((k) =>
        expect(vertical.rails[side][k], `${texture} ${side} ${k}`).toBeCloseTo(
          horizontal.rails[side][k],
          5
        )
      )
    );
  }
});

// Resized across the layouts, both ways, the panel turns with the layout
// (its rails the same in its own frame), and nothing is compiled
test("resized across the layouts, the panel turns and compiles nothing", async ({
  page,
}) => {
  await show(page, "classic", EMPTY_8, [0, 0]);
  await setMaterials(
    page,
    only("panel", {
      texture: "wood",
      pattern: 1,
      scale: 0.15,
      scaleY: 0.9,
      scaleZ: 0.9,
    })
  );
  const frame = () =>
    page.evaluate(() => {
      const { scene, layout } = window.__vm.BoardScene;
      const shot = scene.snapshot();
      const { x0, z0, x1, z1 } = layout.panel;
      return {
        vertical: layout.vertical,
        yaw: shot.panelYaw,
        rails: shot.panelRails,
        // The panel's length and width, along and across it
        along: layout.vertical ? x1 - x0 : z1 - z0,
        across: layout.vertical ? z1 - z0 : x1 - x0,
        programs: scene.stats().programs,
      };
    });
  try {
    const start = await frame();
    expect(start.vertical).toBe(false);
    for (const [vertical, size] of [
      [true, { width: 700, height: 1200 }],
      [false, { width: 1600, height: 1200 }],
      [true, { width: 700, height: 1200 }],
    ]) {
      await page.setViewportSize(size);
      await expect
        .poll(async () => (await frame()).vertical, { timeout: 30000 })
        .toBe(vertical);
      await sceneAtRest(page);
      const now = await frame();
      expect(now.yaw).toBeCloseTo(vertical ? -Math.PI / 2 : 0, 6);
      const close = (a, b) =>
        Object.keys(b).forEach((k) => expect(a[k], k).toBeCloseTo(b[k], 5));
      close(now.rails.inner, {
        x0: 0,
        z0: -now.along / 2,
        x1: 0,
        z1: now.along / 2,
      });
      close(now.rails.outer, {
        x0: -now.across / 2,
        z0: -now.along / 2,
        x1: now.across / 2,
        z1: now.along / 2,
      });
      expect(now.programs, `programs, vertical ${vertical}`).toBe(
        start.programs
      );
    }
  } finally {
    await page.setViewportSize({ width: 1600, height: 1200 });
  }
});

// Brushed metal is brushed on every face: streaks, never their ends
// (dots), wherever the face looks. Each face is read on a grid of its own
// (u along it, v across it, a pixel or so apart), the pattern less the same
// face drawn plain, and its structure tensor taken: how much the pattern
// changes along u and along v, and together. Its coherence (0 for dots,
// which change alike every way; 1 for streaks, which change only across
// themselves) and the streaks' way, in degrees from u; and from level in
// the room, where the face is not level itself.
const METAL_1 = { texture: "metal", pattern: 1, uniqueness: 0, bump: 0 };
// White's wall, and white's capstone, alone on c3, the middle of a 5x5
const MIDDLE_WALL = '[Size "5"]\n[TPS "x5/x5/x2,1S,x2/x5/x5 1 3"]';
const MIDDLE_CAP = '[Size "5"]\n[TPS "x5/x5/x2,1C,x2/x5/x5 1 3"]';
// The faces of a piece to read, each { name, center, u, v, normal, halves }
// in the piece's own frame (scene.js pieceMatrix: a box's middle at its
// origin, a capstone's base; a wall is the flat turned on its edge about
// z); a box's faces are read on whichever side faces the camera
// (`either`). A capstone's side is read straight toward the camera, and its
// top part way out, where its rings run along u. A box's rounded edges
// between its top and its x and z sides are read at their middles, along
// them; and the board's frame's near side, in the room (`room`).
const pieceFaces = (kind, d) => {
  if (kind === "cap") {
    const H = d.CAP_HEIGHT;
    return [
      { name: "side", side: true, halves: [0.05, H / 2 - 0.08] },
      {
        name: "top",
        center: [0.13, H, 0],
        u: [0, 0, 1],
        v: [1, 0, 0],
        normal: [0, 1, 0],
        halves: [0.04, 0.04],
      },
    ];
  }
  const [a, b, r] = [d.FLAT_SIZE / 2, d.FLAT_THICKNESS / 2, d.FLAT_RADIUS];
  // (clear of the rounded edges)
  const [s, t] = [a - 0.07, b - 0.06];
  const c = Math.SQRT1_2;
  const face = (name, center, u, v, halves) => ({
    name,
    center,
    u,
    v,
    normal: center.map((x) => x / Math.hypot(...center)),
    halves,
    either: true,
  });
  return [
    face("y face", [0, b, 0], [1, 0, 0], [0, 0, 1], [s, s]),
    face("x face", [a, 0, 0], [0, 0, 1], [0, 1, 0], [s, t]),
    face("z face", [0, 0, a], [1, 0, 0], [0, 1, 0], [s, t]),
    {
      name: "z bevel",
      center: [0, b - r + r * c, a - r + r * c],
      u: [1, 0, 0],
      v: [0, c, -c],
      normal: [0, c, c],
      halves: [s, r * 0.3],
      either: true,
    },
    {
      name: "x bevel",
      center: [a - r + r * c, b - r + r * c, 0],
      u: [0, 0, 1],
      v: [-c, c, 0],
      normal: [c, c, 0],
      halves: [s, r * 0.3],
      either: true,
    },
  ];
};
const ROOM_FACES = (d, frame) => [
  {
    name: "frame's side",
    room: true,
    center: [(frame.x0 + frame.x1) / 2, d.LIP - d.FRAME_DEPTH / 2, frame.z1],
    u: [1, 0, 0],
    v: [0, 1, 0],
    normal: [0, 0, 1],
    halves: [0.8, d.FRAME_DEPTH / 2 - 0.06],
  },
];
// Each face's grid (as above) of c3's piece, or the room (`faces`,
// pieceFaces's and ROOM_FACES's), as drawn now; how squarely it faces the
// camera (the cosine of its normal to the eye), and how far u is from
// level in the room (the sine of its slope)
const faceGrids = (page, faces) =>
  page.evaluate(async (faces) => {
    const { camera, dimensions: d } = await window.app.$scene3d();
    const vm = window.__vm.BoardScene;
    const gl = vm.$el.getContext("webgl2");
    const p = vm.scene.snapshot().pieces.find((q) => q.square === "c3");
    // The piece's frame in the room (scene.js pieceMatrix)
    const stand = p.kind === "wall";
    const lift =
      p.kind === "flat" ? d.FLAT_THICKNESS / 2 : stand ? d.FLAT_SIZE / 2 : 0;
    const [c, s] = [Math.cos(p.yaw || 0), Math.sin(p.yaw || 0)];
    const eye = vm.camera.position;
    vm.scene.readPixel(0, 0);
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const data = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
    const ratio = w / vm.$el.getBoundingClientRect().width;
    const lum = ([x, y]) => {
      const i = ((h - 1 - Math.floor(y)) * w + Math.floor(x)) * 4;
      return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    };
    const unit = (v) => v.map((x) => x / Math.hypot(...v));
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    return faces.map((face) => {
      // (the piece's turn, or none for the room's)
      const turn = face.room
        ? (v) => v
        : ([x, y, z]) => {
            // (on its edge about z, then the yaw about y)
            const [x1, y1] = stand ? [-y, x] : [x, y];
            return [x1 * c + z * s, y1, -x1 * s + z * c];
          };
      const place = face.room
        ? (v) => v
        : (point) => {
            const [x, y, z] = turn(point);
            return [p.x + x, p.y + lift + y, p.z + z];
          };
      const project = (point) =>
        camera.project(vm.camera, place(point)).map((v) => v * ratio);
      const toEye = (point) => unit(place(point).map((x, i) => eye[i] - x));
      let { center, u, v, normal } = face;
      const [a, b] = face.halves;
      if (face.side) {
        // A capstone's side straight toward the camera, at half its height
        const [ox, oz] = unit([eye[0] - p.x, eye[2] - p.z]);
        const R = d.CAP_DIAMETER / 2;
        center = [ox * R, d.CAP_HEIGHT / 2, oz * R];
        u = [-oz, 0, ox];
        v = [0, 1, 0];
        normal = [ox, 0, oz];
      } else if (face.either && dot(turn(normal), toEye(center)) < 0) {
        // (the side of it toward the camera)
        const flip = (vector) => vector.map((x) => -x);
        center = flip(center);
        normal = flip(normal);
        // (as seen, the same way round)
        u = flip(u);
      }
      const facing = dot(turn(normal), toEye(center));
      const slope = turn(u)[1];
      const at = (i, j) => center.map((x, k) => x + u[k] * i + v[k] * j);
      // As many points each way as the face spans pixels
      const span = (from, to) => {
        const [p0, p1] = [project(from), project(to)];
        return Math.max(
          4,
          Math.round(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]))
        );
      };
      const nu = span(at(-a, 0), at(a, 0));
      const nv = span(at(0, -b), at(0, b));
      const grid = [];
      for (let j = 0; j < nv; j++) {
        const row = [];
        for (let i = 0; i < nu; i++) {
          const point = at(
            -a + (2 * a * i) / (nu - 1),
            -b + (2 * b * j) / (nv - 1)
          );
          row.push(lum(project(point)));
        }
        grid.push(row);
      }
      // (u and v as the room has them)
      const uRoom = turn(u);
      const vRoom = turn(v);
      return { name: face.name, facing, slope, grid, uRoom, vRoom };
    });
  }, faces);
// A face's pattern (grid less plain): its coherence and its streaks' way
const brushOf = (grid, plain) => {
  let [uu, vv, uv] = [0, 0, 0];
  const at = (i, j) => grid[j][i] - plain[j][i];
  for (let j = 0; j < grid.length - 1; j++) {
    for (let i = 0; i < grid[0].length - 1; i++) {
      const du = at(i + 1, j) - at(i, j);
      const dv = at(i, j + 1) - at(i, j);
      uu += du * du;
      vv += dv * dv;
      uv += du * dv;
    }
  }
  const coherence = Math.hypot(uu - vv, 2 * uv) / (uu + vv);
  // (the way it changes most, turned a right angle; within ±90°)
  let way = (0.5 * Math.atan2(2 * uv, uu - vv) * 180) / Math.PI + 90;
  if (way > 90) way -= 180;
  return { coherence, way };
};
// How squarely a face must face the camera to be read
const SQUARELY = 0.85;
// Each piece, and the views it is read from: straight above, and from the
// side square on to it (a wall stands at 45°: and square on to its upright
// rounded edges), and at 45° down onto its rounded edges, the board as it
// is and turned a quarter
const BRUSH_VIEWS = {
  flat: [
    [0, 0],
    [0, 2.5],
    [0, 1.5],
  ],
  wall: [
    [0, 0],
    [1, 2.5],
    [-1, 2.5],
    [0, 2.5],
    [1, 1.5],
    [-1, 1.5],
  ],
  cap: [
    [0, 0],
    [0, 2.5],
  ],
};
// Faces whose streaks must run level in the room: every one but a flat's
// top and the bevel (any straight way) and a wall's narrow ends (a wall is
// the flat stood up, its ends the flat's z sides: they run up it)
const LEVEL_FACES = [
  "flat x face",
  "flat z face",
  "wall y face",
  "wall x face",
  "cap side",
  "board frame's side",
];
test("brushed metal is brushed on every face, never end on", async ({
  page,
}) => {
  // (50 frames drawn and read whole: about 15 minutes under software
  // rendering)
  test.setTimeout(1800000);
  // (the piece's sizes, dimensions.js's, as plain numbers)
  const d = await page.evaluate(async () =>
    Object.fromEntries(
      Object.entries((await window.app.$scene3d()).dimensions).filter(
        ([, value]) => typeof value === "number"
      )
    )
  );
  const found = [];
  for (const [kind, position] of [
    ["flat", MIDDLE_FLAT],
    ["wall", MIDDLE_WALL],
    ["cap", MIDDLE_CAP],
  ]) {
    await show(page, "classic", position, [0, 0]);
    await orthographic(page);
    await setUI(page, "board3DZoom", 3);
    const faces = pieceFaces(kind === "cap" ? "cap" : "flat", d);
    for (const [transform, rotation] of [0, 1].flatMap((turn) =>
      BRUSH_VIEWS[kind].map((r) => [[turn, 0], r])
    )) {
      await setUI(page, "boardTransform", transform);
      await view(page, rotation);
      await setMaterials(page, allOf("none"));
      const plain = await faceGrids(page, faces);
      await setMaterials(page, allOf("metal", METAL_1));
      const metal = await faceGrids(page, faces);
      metal.forEach(({ name, facing, slope, grid }, i) => {
        if (facing >= SQUARELY) {
          found.push({
            what: `${kind} ${name} from [${rotation}], turned ${transform[0]}`,
            face: `${kind} ${name}`,
            slope,
            ...brushOf(grid, plain[i].grid),
          });
        }
      });
    }
  }
  // The board's frame, its near side square on
  await show(page, "classic", MIDDLE_FLAT, [0, 2.5]);
  await setUI(page, "boardTransform", [0, 0]);
  await setUI(page, "board3DZoom", 1);
  await orthographic(page);
  const frame = await page.evaluate(() => ({
    ...window.__vm.BoardScene.layout.frame,
  }));
  const room = ROOM_FACES(d, frame);
  await setMaterials(page, allOf("none"));
  const plain = await faceGrids(page, room);
  await setMaterials(page, allOf("metal", METAL_1));
  (await faceGrids(page, room)).forEach(({ name, facing, slope, grid }, i) =>
    found.push({
      what: `board ${name} from [0,2.5] (facing ${facing.toFixed(2)})`,
      face: `board ${name}`,
      slope,
      ...brushOf(grid, plain[i].grid),
    })
  );
  // The streaks' way from level in the room: u's slope taken off
  found.forEach((face) => {
    let level = face.way + (Math.asin(face.slope) * 180) / Math.PI;
    if (level > 90) level -= 180;
    if (level < -90) level += 180;
    face.level = level;
  });
  const label = JSON.stringify(
    found.map(({ what, coherence, way, level }) => [
      what,
      Math.round(coherence * 100) / 100,
      Math.round(way),
      Math.round(level),
    ])
  );
  // Every face read, from one side or another
  expect([...new Set(found.map(({ face }) => face))].sort(), label).toEqual([
    "board frame's side",
    "cap side",
    "cap top",
    "flat x bevel",
    "flat x face",
    "flat y face",
    "flat z bevel",
    "flat z face",
    "wall x bevel",
    "wall x face",
    "wall y face",
    "wall z bevel",
    "wall z face",
  ]);
  for (const face of found) {
    // Streaks, not dots (on the GPU dots read 0.17 to 0.38, streaks 0.65
    // and over)
    expect(face.coherence, `${face.what}: ${label}`).toBeGreaterThan(0.5);
    // level in the room on the sides of a piece, as the piece stands
    if (LEVEL_FACES.includes(face.face)) {
      expect(Math.abs(face.level), `${face.what}: ${label}`).toBeLessThan(20);
    }
    // a capstone's top round it (along u), a bevel along its edge
    if (face.face === "cap top" || face.face.endsWith("bevel")) {
      expect(Math.abs(face.way), `${face.what}: ${label}`).toBeLessThan(20);
    }
  }
});

test("the pattern moves with its piece", async ({ page }) => {
  // (under software rendering each frame of the held turn takes seconds)
  test.setTimeout(400000);
  await show(page, "classic", C3_FLAT, [0, 0]);
  await orthographic(page);
  // The grain along the piece's own x (uniqueness 0), so that its rows show
  // it from above at yaw 0
  await setMaterials(
    page,
    only("flat", { texture: "wood", pattern: 1, uniqueness: 0, bump: 0 })
  );
  const flatId = async () =>
    (await snapshot(page)).pieces.find((p) => p.square === "c3").id;
  let id = await flatId();
  // The top's left half, clear of the count a stack in hand shows on it
  const top = async () => {
    const spot = await page.evaluate(async (id) => {
      const { dimensions: d } = await window.app.$scene3d();
      const p = window.__vm.BoardScene.scene
        .snapshot()
        .pieces.find((p) => p.id === id);
      return { x: p.x - 0.14, y: p.y + d.FLAT_THICKNESS, z: p.z, half: 0.08 };
    }, id);
    return (await patches3D(page, [spot]))[0];
  };
  const resting = await top();
  // Selected, it lifts
  await page.evaluate(() =>
    window.app.$store.dispatch("game/SELECT_SQUARE", { square: "c3" })
  );
  await sceneAtRest(page);
  expect((await snapshot(page)).pieces.find((p) => p.id === id).lifted).toBe(
    true
  );
  const lifted = await top();
  expect(correlation(lifted.rows, resting.rows), "lifted").toBeGreaterThan(
    0.98
  );

  // A quarter turn, from [1, 0] back to [0, 0]: a frame of its last moments,
  // on a held clock moved on a fixed step a frame (so the same under
  // software rendering), and the board at rest after it
  await loadPTN(page, C3_FLAT);
  await sceneAtRest(page);
  id = await flatId();
  await setUI(page, "boardTransform", [1, 0]);
  await expect
    .poll(async () => (await stats(page)).animating, { timeout: 30000 })
    .toBe(false);
  await sceneAtRest(page);
  await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0));
  await setUI(page, "boardTransform", [0, 0]);
  const held = await holdClockWhen(
    page,
    id,
    `shot.body && Math.abs(shot.body.angle) > ${(0.999 * Math.PI) / 2}`,
    {
      scene: "window.__vm.BoardScene.scene",
      step: 0.04,
      slow: [["shot.body && Math.abs(shot.body.angle) > 1.2", 0.01]],
    }
  );
  expect(held, "held in the turn's last moments").toBe(true);
  const ending = await top();
  await letClockGo(page, 1, "window.__vm.BoardScene.scene");
  await expect
    .poll(async () => (await stats(page)).animating, { timeout: 30000 })
    .toBe(false);
  await sceneAtRest(page);
  const ended = await top();
  expect(
    correlation(ended.rows, ending.rows),
    "as the turn ends"
  ).toBeGreaterThan(0.98);
});

test("a pure white piece keeps its colour under any pattern", async ({
  page,
}) => {
  await show(page, "classic", LONE_FLAT, [0, 0]);
  await saveCopy(page, "classic", { player1flat: "#ffffff" });
  await setMaterials(
    page,
    only("flat", { texture: "wood", pattern: 1, bump: 0 })
  );
  const [white] = await pieceTops(page, 0.15);
  expect(colorMatches(white.mean, [255, 255, 255]), `${white.mean}`).toBe(true);
  await saveCopy(page, "classic", { player1flat: "#f2f2f2" });
  const [grey] = await pieceTops(page, 0.15);
  expect(grey.sd, `${grey.sd}`).toBeGreaterThan(1);
});

test("faded, mini and two-toned pieces keep working with a texture", async ({
  page,
}) => {
  await show(page, "classic", TALL);
  // Every piece in the same region of the pattern (uniqueness 0)
  // (at wood's coarsest Scale, 1)
  await setMaterials(
    page,
    allOf("wood", { pattern: 1, uniqueness: 0, scale: 1 })
  );
  expect((await stats(page)).faded).toBeGreaterThan(0);
  // A buried piece's side toward the camera, half way up it
  const side = () =>
    page.evaluate(async () => {
      const { dimensions: d } = await window.app.$scene3d();
      const vm = window.__vm.BoardScene;
      const eye = vm.camera.position;
      const shot = vm.scene.snapshot();
      const p = shot.pieces.find(
        (p) => p.square === "b3" && Math.abs(p.y - d.FLAT_THICKNESS) < 1e-6
      );
      const toward = Math.sign(eye[2] - p.z);
      return {
        x: p.x,
        y: p.y + d.FLAT_THICKNESS / 2,
        z: p.z + (toward * d.FLAT_SIZE) / 2,
        half: 0.02,
      };
    });
  const [faded] = await patches3D(page, [await side()]);
  await setUI(page, "board3DBuried", "full");
  await sceneAtRest(page);
  const [opaque] = await patches3D(page, [await side()]);
  const board = rgbOf(
    (await snapshot(page)).squares.find((q) => q.coord === "b3").color
  );
  [0, 1, 2].forEach((c) => {
    const low = Math.min(opaque.mean[c], board[c]) - 6;
    const high = Math.max(opaque.mean[c], board[c]) + 6;
    expect(
      faded.mean[c] >= low && faded.mean[c] <= high,
      `faded ${faded.mean}, opaque ${opaque.mean}, board ${board}`
    ).toBe(true);
  });

  // Mini: every buried piece drawn small, from straight above; the pile's
  // top (white's) is its colour as white's flat on e5 is, over the same
  // part of its own pattern (each piece's pattern is in its own frame, and
  // a mini piece is a flat made small); and the wall's top edge the wall
  // colour
  await setUI(page, "board3DBuried", "mini");
  await view(page, [0, 0]);
  const pieces = (await snapshot(page)).pieces;
  const minis = pieces.filter((p) => p.mini);
  expect(minis.length).toBe(3);
  const pile = minis.sort((a, b) => b.y - a.y)[0];
  expect(pile.color).toBe(1);
  const half = 0.04;
  const [mini] = await pieceTops(page, half, [pile.id]);
  const e5 = pieces.find((p) => p.square === "e5");
  const [full] = await pieceTops(page, half / pile.scale, [e5.id]);
  // (within the grain's own spread over that patch: the mini top, a few
  // pixels across, holds less of its grain than the full piece does, its
  // finer octaves faded where a pixel cannot hold them, task 9 fix 11)
  const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  expect(
    Math.abs(lum(mini.mean) - lum(full.mean)),
    `${mini.mean}, ${full.mean}, sd ${full.sd}`
  ).toBeLessThanOrEqual(full.sd + 3);
  // and its hue the same: each channel's share of its light within a
  // hundredth of the full piece's (a tint, or the other slot's colour,
  // would move them)
  const shares = (rgb) => {
    const lin = rgb.map(toLinear);
    const sum = lin[0] + lin[1] + lin[2];
    return lin.map((v) => v / sum);
  };
  shares(mini.mean).forEach((v, c) =>
    expect(
      Math.abs(v - shares(full.mean)[c]),
      `${mini.mean}, ${full.mean}`
    ).toBeLessThanOrEqual(0.01)
  );
  // The walls' top edges, as drawn plain: a wall's edge is a narrow strip,
  // too little of its pattern to average out alone, so 16 walls of each
  // player, each in its own region of the pattern (and half of them, their
  // grain along their height, showing end grain there)
  await loadPTN(page, WALLS);
  const wallTops = async () => {
    const spots = await page.evaluate(async () => {
      const { dimensions: d } = await window.app.$scene3d();
      return window.__vm.BoardScene.scene
        .snapshot()
        .pieces.filter((p) => p.square)
        .map((p) => ({
          color: p.color,
          spot: { x: p.x, y: p.y + d.FLAT_SIZE, z: p.z, half: 0.03 },
        }));
    });
    expect(spots.length).toBe(32);
    const patches = await patches3D(
      page,
      spots.map(({ spot }) => spot)
    );
    return [1, 2].map((player) =>
      meanOf(
        patches
          .filter((_, i) => spots[i].color === player)
          .map((patch) => patch.mean)
      )
    );
  };
  await setMaterials(page, allOf("none"));
  const plainWalls = await wallTops();
  await setMaterials(page, allOf("wood", { pattern: 1, uniqueness: 1 }));
  const walls = await wallTops();
  [0, 1].forEach((i) =>
    expect(
      colorMatches(walls[i], plainWalls[i]),
      `walls ${i + 1}: ${walls[i]}, plain ${plainWalls[i]}`
    ).toBe(true)
  );
});

test("glass shows no pattern", async ({ page }) => {
  await show(page, "classic", LONE_FLAT, [0, 0]);
  await saveCopy(page, "classic", { player1flat: "#cfd8dc80" });
  const flat = async (material) => {
    const set = emptyMaterialSet();
    set.players[1].flat = material;
    await setMaterials(page, set);
    return (await pieceTops(page, 0.15))[0];
  };
  const wood = await flat({ texture: "wood", pattern: 1, bump: 1 });
  const plain = await flat({ texture: "none", pattern: 0, bump: 0 });
  expect(
    samePatch(wood, plain),
    `${JSON.stringify(wood)}, ${JSON.stringify(plain)}`
  ).toBe(true);
});

// POSITION with white's capstone on c4 (a light colour shows shading best)
const WHITE_CAP = '[Size "6"]\n[TPS "x6/x6/x2,1C,x3/x3,1,x2/x,1S,x4/x6 2 5"]';

// Bump at 1 tilts the surface by about 6° rms at the default view
// (textures.js RECIPES): on the white flat's edge face toward the camera at
// TILT, lit at a slant, it shows
for (const texture of TEXTURES) {
  test(`bump tilts the surface: ${texture}`, async ({ page }) => {
    await show(page, "classic", WHITE_CAP);
    // (clear of its rounded edges)
    const face = async () => {
      const spots = await spotsOf(page);
      const { dimensions: d } = await page.evaluate(() =>
        window.app.$scene3d()
      );
      return (
        await patches3D(page, [
          {
            ...spots.edge,
            plane: "z",
            halves: [d.FLAT_SIZE / 2 - 0.07, d.FLAT_THICKNESS / 2 - 0.06],
          },
        ])
      )[0];
    };
    // (wood at its coarsest Scale, 1: this edge face is a dozen pixels
    // high at this view, and the rings that cross it at their slant,
    // closer still at the default Scale, are finer than a pixel can hold:
    // its relief faded out there, as it must be)
    const grain = texture === "wood" ? { scale: 1 } : {};
    await setMaterials(page, allOf(texture, { pattern: 0, bump: 0, ...grain }));
    const smooth = await face();
    await setMaterials(page, allOf(texture, { pattern: 0, bump: 1, ...grain }));
    const bumped = await face();
    expect(
      bumped.sd - smooth.sd,
      `${bumped.sd}, ${smooth.sd}`
    ).toBeGreaterThanOrEqual(1);
  });
}

// How blocky the shading is in the middle of the scene, 600 by 400 of the
// drawing buffer's pixels, as drawn now: the mean step in luminance (levels)
// between neighbours within the GPU's 2 x 2 pixel quads (those whose
// derivatives are taken together) over the mean step between neighbours in
// quads side by side, across rows and columns alike. Shading smooth from
// pixel to pixel steps alike within quads and across them (1); shading
// drawn from derivatives a quad shares steps only across them (toward 0).
const quadSteps = (page) =>
  page.evaluate(() => {
    const vm = window.__vm.BoardScene;
    vm.scene.readPixel(0, 0);
    const gl = vm.$el.getContext("webgl2");
    const w = 600;
    const h = 400;
    // (quads start at even pixels of the drawing buffer)
    const x0 = 2 * Math.floor((gl.drawingBufferWidth - w) / 4);
    const y0 = 2 * Math.floor((gl.drawingBufferHeight - h) / 4);
    const data = new Uint8Array(w * h * 4);
    gl.readPixels(x0, y0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
    const lum = (x, y) => {
      const i = (y * w + x) * 4;
      return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    };
    const within = [0, 0];
    const across = [0, 0];
    for (let y = 0; y < h - 1; y++) {
      for (let x = 0; x < w - 1; x++) {
        [
          [x, Math.abs(lum(x + 1, y) - lum(x, y))],
          [y, Math.abs(lum(x, y + 1) - lum(x, y))],
        ].forEach(([at, step]) => {
          const sum = at % 2 ? across : within;
          sum[0] += step;
          sum[1] += 1;
        });
      }
    }
    return {
      within: within[0] / within[1],
      across: across[0] / across[1],
    };
  });

// Bump high and Roughness low on every part, close up (the most zoom, tilted
// a little), at Medium and High: the relief's shading changes pixel by
// pixel, not in blocks of the 2 x 2 pixels whose derivatives the GPU takes
// together. Measured by quadSteps: the bump from the height's screen
// derivatives drew steps within quads a tenth to a third of those across
// them, at every tier (Craig, 2026-12-01: "the bump map makes the texture
// appear pixelated"). Low keeps that bump (utils/quality.js fineBump).
for (const tier of ["medium", "high"]) {
  test(`bumps are shaded smoothly close up${tierTitle(tier)}`, async ({
    page,
  }) => {
    await loadPTN(page, LONE_FLAT);
    await topView(page).enter3D();
    await atTier(page, tier);
    await setUI(page, "board3DZoom", 3);
    await view(page, [0, 0.35]);
    const found = {};
    for (const texture of TEXTURES) {
      await setMaterials(
        page,
        allOf(texture, { pattern: 0, uniqueness: 0, bump: 1, roughness: 0.05 })
      );
      const { within, across } = await quadSteps(page);
      found[texture] = +(within / across).toFixed(3);
      // (the relief is seen, its steps across quads a third of a level or
      // more on average)
      expect(across, `${texture}: ${across}`).toBeGreaterThan(0.3);
    }
    for (const texture of TEXTURES) {
      expect(found[texture], JSON.stringify(found)).toBeGreaterThan(0.7);
    }
  });
}

// How many pixels round the flat on d3, as drawn now, stand out from all
// eight of their neighbours by more than `levels` (luminance, in levels),
// the same way: one-pixel dots. The relief, its fine detail faded out before
// it is finer than a pixel or two (texKeep), never draws one; a step in the
// height that one pixel's derivatives span draws a row of them, ticks along
// the line where it is
const dotsRound = (page, levels) =>
  page.evaluate(
    async ([levels]) => {
      const { camera, dimensions: d } = await window.app.$scene3d();
      const { scene, camera: cam } = window.__vm.BoardScene;
      const p = scene.snapshot().pieces.find((p) => p.square === "d3");
      const corners = [];
      for (const dx of [-1, 1])
        for (const dz of [-1, 1])
          for (const y of [p.y, p.y + d.FLAT_THICKNESS])
            corners.push(
              camera.project(cam, [
                p.x + (dx * d.FLAT_SIZE) / 2,
                y,
                p.z + (dz * d.FLAT_SIZE) / 2,
              ])
            );
      const x0 = Math.floor(Math.min(...corners.map((c) => c[0]))) - 4;
      const y0 = Math.floor(Math.min(...corners.map((c) => c[1]))) - 4;
      const x1 = Math.ceil(Math.max(...corners.map((c) => c[0]))) + 4;
      const y1 = Math.ceil(Math.max(...corners.map((c) => c[1]))) + 4;
      const ratio = window.devicePixelRatio || 1;
      const w = Math.round((x1 - x0) * ratio);
      const h = Math.round((y1 - y0) * ratio);
      const lum = scene
        .readPixels(x0, y0, x1 - x0, y1 - y0)
        .map(([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b);
      let dots = 0;
      for (let j = 1; j < h - 1; j++) {
        for (let i = 1; i < w - 1; i++) {
          const v = lum[j * w + i];
          let above = 0;
          let below = 0;
          for (let dj = -1; dj <= 1; dj++) {
            for (let di = -1; di <= 1; di++) {
              const n = lum[(j + dj) * w + i + di];
              above += v - n > levels ? 1 : 0;
              below += n - v > levels ? 1 : 0;
            }
          }
          dots += above === 8 || below === 8 ? 1 : 0;
        }
      }
      return dots;
    },
    [levels]
  );

// Where a piece's slots meet (its face, edge and border), the relief goes
// on smoothly where they share a look, and stops where they don't: no ticks
// of light or dark along the line. Seen from the side, close up, round a
// flat: as few dots with bump 1 as with bump 0 (none, as measured; the
// ticks a step of the height drew were 107 there), and as few again with
// the border's bump 0. (Task 35: the relief light, on by default since,
// lights the bump's relief everywhere, in dots this count takes for ticks:
// 37 round the flat at bump 1, 38 with the border's bump 0. Those counts
// are made with it off, as the lamps alone light it; with it on, a border
// of another look adds no dots to the relief's own.)
test("bump draws no ticks where a piece's slots meet", async ({ page }) => {
  await show(page, "classic", LONE_FLAT, [-1, 2]);
  await orthographic(page);
  await setUI(page, "board3DZoom", 3);
  await sceneAtRest(page);
  const dots = {};
  // (Cavity 0: this test measures the bump; Cavity has its own tests)
  const border = allOf("wood", { pattern: 0, bump: 1, cavity: 0 });
  border.players[1].flatBorder = {
    texture: "wood",
    pattern: 0,
    bump: 0,
    cavity: 0,
  };
  const count = async () => {
    await setMaterials(page, allOf("wood", { pattern: 0, bump: 0, cavity: 0 }));
    const flat = await dotsRound(page, 12);
    await setMaterials(page, allOf("wood", { pattern: 0, bump: 1, cavity: 0 }));
    const bumped = await dotsRound(page, 12);
    await setMaterials(page, border);
    const borderFlat = await dotsRound(page, 12);
    return { flat, bumped, borderFlat };
  };
  try {
    await page.evaluate(() =>
      window.__vm.BoardScene.scene.setTuning({ reliefLight: 0 })
    );
    dots.lamps = await count();
  } finally {
    await page.evaluate(() => window.__vm.BoardScene.scene.setTuning({}));
  }
  dots.relief = await count();
  const label = JSON.stringify(dots);
  expect(dots.lamps.bumped, label).toBeLessThanOrEqual(dots.lamps.flat + 2);
  expect(dots.lamps.borderFlat, label).toBeLessThanOrEqual(dots.lamps.flat + 2);
  expect(dots.relief.borderFlat, label).toBeLessThanOrEqual(
    dots.relief.bumped + 2
  );
});

test("bump keeps the colour from straight above", async ({ page }) => {
  await show(page, "classic", WHITE_CAP, [0, 0]);
  // (Cavity 0: this test measures the bump; Cavity has its own tests)
  await setMaterials(page, allOf("stone", { pattern: 0, bump: 1, cavity: 0 }));
  const spots = await spotsOf(page);
  const [top] = await patches3D(page, [{ ...spots.centre, half: 0.15 }]);
  expect(colorMatches(top.mean, rgbOf("#cfd8dc")), `${top.mean}, #cfd8dc`).toBe(
    true
  );
});

// Close up, where nothing of the relief has faded, it is steepest: a
// flat's top (long grain, for wood) and a capstone's (end grain)
test("bump keeps the colour from straight above, close up", async ({
  page,
}) => {
  await show(page, "classic", CAP_AND_FLAT, [0, 0]);
  await orthographic(page);
  await setUI(page, "board3DZoom", 3);
  await sceneAtRest(page);
  await setMaterials(page, allOf("none"));
  const none = await pieceTops(page, 0.13);
  for (const texture of TEXTURES) {
    // (Metal against its own plain metal, unbumped: its metalness,
    // the texture's since task 20, changes the colour seen whatever its
    // relief)
    let plain = none;
    if (texture === "metal") {
      await setMaterials(
        page,
        allOf(texture, { pattern: 0, bump: 0, cavity: 0, ...matte(texture) })
      );
      plain = await pieceTops(page, 0.13);
    }
    // (Cavity 0: this test measures the bump; Cavity has its own tests)
    await setMaterials(
      page,
      allOf(texture, { pattern: 0, bump: 1, cavity: 0, ...matte(texture) })
    );
    const tops = await pieceTops(page, 0.13);
    tops.forEach((top, i) =>
      expect(
        colorMatches(top.mean, plain[i].mean),
        `${texture} ${top.id}: ${top.mean}, plain ${plain[i].mean}`
      ).toBe(true)
    );
  }
});

test("textures take no programs or calls", async ({ page }) => {
  await sceneQuality(page, { full: false });
  await show(page, "classic");
  const before = await stats(page);
  for (const texture of ["none", "stone", "wood", "metal"]) {
    const material = { texture };
    const set = emptyMaterialSet();
    set.all = material;
    BOARD_SLOTS.forEach((slot) => (set[slot] = material));
    set.players.sync = false;
    [1, 2].forEach((player) =>
      PIECE_SLOTS.forEach((slot) => (set.players[player][slot] = material))
    );
    await setMaterials(page, set);
    const now = await stats(page);
    expect([now.programs, now.calls], texture).toEqual([
      before.programs,
      before.calls,
    ]);
  }
});

// (task 12) How the board's squares lay their pattern (a square slot's
// material's orientation): the frame each square's pattern is laid in, as
// the scene wrote it (snapshot squares' patternMirror and patternTurn, in
// the square's own frame, which its matrix turns by patternYaw), read back
// on the board's files and ranks: the same however the board is turned or
// flipped
const DIAGONAL = Math.PI / 4;
// The rule, by file and rank from 0: an angle from the file axis toward the
// rank axis ("/" is π/4 looking down with a1 at the bottom left)
const ORIENTED = {
  seamlessHorizontal: () => 0,
  seamlessVertical: () => Math.PI / 2,
  horizontal: () => 0,
  vertical: () => Math.PI / 2,
  alternating: (file, rank) => ((file + rank) % 2 ? Math.PI / 2 : 0),
  diagonal: () => DIAGONAL,
  framedDiagonal: (file, rank, size) => {
    const last = size - 1;
    const fileEdge = file === 0 || file === last;
    const rankEdge = rank === 0 || rank === last;
    if (fileEdge && rankEdge) {
      // "/" at the top left and the bottom right, "\" at the others
      return (file === 0) === (rank === 0) ? -DIAGONAL : DIAGONAL;
    }
    if (rankEdge) return 0;
    if (fileEdge) return Math.PI / 2;
    return DIAGONAL;
  },
};
const fileRank = (coord) => [
  coord.charCodeAt(0) - "a".charCodeAt(0),
  Number(coord.slice(1)) - 1,
];
// The board's file and rank axes in the room, from the squares' places
const boardAxes = (shot) => {
  const at = {};
  shot.squares.forEach((q) => (at[q.coord] = q));
  const way = (from, to) => {
    const x = at[to].x - at[from].x;
    const z = at[to].z - at[from].z;
    const length = Math.hypot(x, z);
    return [x / length, z / length];
  };
  return { F: way("a1", "b1"), R: way("a1", "a2") };
};
// A direction in a square's own frame, in the room: three.js's
// makeRotationY(yaw)
const inRoom = (q, [x, z]) => {
  const c = Math.cos(q.patternYaw);
  const s = Math.sin(q.patternYaw);
  return [c * x + s * z, -s * x + c * z];
};
// Each square's pattern's x on the board (an angle from its file axis
// toward its rank axis, as the squares lie in the room now), by coord:
// the shader mirrors the square's z by patternMirror, then turns it by
// patternTurn, so that the pattern's x runs along (cos t, m sin t) in the
// square's own frame
const boardAngles = (shot) => {
  const { F, R } = boardAxes(shot);
  const angles = {};
  shot.squares.forEach((q) => {
    const d = inRoom(q, [
      Math.cos(q.patternTurn),
      q.patternMirror * Math.sin(q.patternTurn),
    ]);
    angles[q.coord] = Math.atan2(
      d[0] * R[0] + d[1] * R[1],
      d[0] * F[0] + d[1] * F[1]
    );
  });
  return angles;
};
// Whether two angles lie along one line (a pattern's way either way round)
const alongOneLine = (a, b, within = 1e-4) => {
  const d = a - b;
  return Math.abs(d - Math.PI * Math.round(d / Math.PI)) < within;
};
// Ways of laying the squares the old Orientations had no name for
const LAYINGS = [
  { layout: "each", angle: 30, rings: 2, ringAngle: 45 },
  { layout: "seamless", angle: 135, rings: 1, ringAngle: 0 },
  { layout: "alternating", angle: 45, rings: 4, ringAngle: 90 },
  { layout: "seamless", angle: 60, rings: 0, ringAngle: 0 },
];
// Both squares' slots in wood, each laid by an old Orientation's name (as
// stored before task 25: read through utils/materials.js
// ORIENTATION_LAYINGS) or by Layout, Angle, Rings and Ring Angle
const orientedSet = (board1, board2 = board1, more = {}) => {
  const lay = (way) => (typeof way === "string" ? { orientation: way } : way);
  return {
    ...emptyMaterialSet(),
    board1: { texture: "wood", ...lay(board1), ...more },
    board2: { texture: "wood", ...lay(board2), ...more },
  };
};

for (const size of [5, 6]) {
  test(`each orientation lays the squares' patterns as its rule says, on a ${size}×${size} board's files and ranks`, async ({
    page,
  }) => {
    await sceneQuality(page, { full: false });
    await show(page, "classic", `[Size "${size}"]`);
    for (const transform of [
      [0, 0],
      [1, 0],
      [2, 0],
      [0, 1],
      [3, 1],
    ]) {
      await setUI(page, "boardTransform", transform);
      await sceneAtRest(page);
      // A material saved without one: Alternating
      for (const [orientation, set] of [
        ...Object.keys(ORIENTED).map((o) => [o, orientedSet(o)]),
        ["alternating", { ...emptyMaterialSet(), board: { texture: "wood" } }],
      ]) {
        await setMaterials(page, set);
        const shot = await snapshot(page);
        const angles = boardAngles(shot);
        expect(Object.keys(angles).length).toBe(size * size);
        Object.entries(angles).forEach(([coord, angle]) => {
          const [file, rank] = fileRank(coord);
          const want = ORIENTED[orientation](file, rank, size);
          expect(
            alongOneLine(angle, want),
            `${orientation} ${size}×${size} [${transform}] ${coord}: ${angle} for ${want}`
          ).toBe(true);
        });
        // Seamless alone has places on the board
        shot.squares.forEach((q) =>
          expect(q.seamless, `${orientation} ${q.coord}`).toBe(
            orientation.startsWith("seamless")
          )
        );
        if (orientation === "framedDiagonal") {
          // Its corners across the corner, its sides along their edge, the
          // rest "/"
          const n = String(size);
          const last = String.fromCharCode("a".charCodeAt(0) + size - 1);
          const named = {
            a1: -DIAGONAL,
            [last + n]: -DIAGONAL,
            ["a" + n]: DIAGONAL,
            [last + "1"]: DIAGONAL,
            c1: 0,
            ["c" + n]: 0,
            a3: Math.PI / 2,
            [last + "3"]: Math.PI / 2,
            b2: DIAGONAL,
            c3: DIAGONAL,
            [String.fromCharCode("a".charCodeAt(0) + size - 2) + (size - 1)]:
              DIAGONAL,
          };
          Object.entries(named).forEach(([coord, want]) =>
            expect(
              alongOneLine(angles[coord], want),
              `Framed Diagonal ${size}×${size} [${transform}] ${coord}`
            ).toBe(true)
          );
        }
      }
      // (task 25) Layout, Angle, Rings and Ring Angle: each square as the
      // ring rule lays it (layout.js squarePattern, its own test in
      // materials-model.spec.js), fixed to the files and ranks
      for (const laying of LAYINGS) {
        await setMaterials(page, orientedSet(laying));
        const shot = await snapshot(page);
        const angles = boardAngles(shot);
        const what = `${JSON.stringify(laying)} ${size}×${size} [${transform}]`;
        shot.squares.forEach((q) => {
          const [file, rank] = fileRank(q.coord);
          const want = squarePattern(laying, file, rank, size);
          expect(
            alongOneLine(angles[q.coord], want.angle),
            `${what} ${q.coord}: ${angles[q.coord]} for ${want.angle}`
          ).toBe(true);
          expect(q.seamless, `${what} ${q.coord}`).toBe(want.seamless);
        });
      }
    }
  });
}

test("the light and dark squares each take their own slot's orientation", async ({
  page,
}) => {
  await sceneQuality(page, { full: false });
  await show(page, "classic", '[Size "6"]');
  for (const [light, dark] of [
    ["alternating", "framedDiagonal"],
    ["diagonal", "seamlessHorizontal"],
    ["seamlessVertical", "alternating"],
    ["horizontal", "vertical"],
  ]) {
    await setMaterials(page, orientedSet(light, dark));
    const shot = await snapshot(page);
    const angles = boardAngles(shot);
    const slots = new Set();
    shot.squares.forEach((q) => {
      slots.add(q.material);
      const [file, rank] = fileRank(q.coord);
      const orientation = q.material === "board2" ? dark : light;
      expect(
        alongOneLine(angles[q.coord], ORIENTED[orientation](file, rank, 6)),
        `${light}/${dark} ${q.coord}`
      ).toBe(true);
      expect(q.seamless).toBe(orientation.startsWith("seamless"));
    });
    expect([...slots].sort()).toEqual(["board1", "board2"]);
  }
});

// On a Seamless board, each square's place in the one pattern is its place
// on the board: neighbours one square apart, along the ranks (x) and down
// the files (z), however the board is turned or flipped
test("each Seamless gives each square its place on the board, the same through turns and flips", async ({
  page,
}) => {
  await sceneQuality(page, { full: false });
  await show(page, "classic", '[Size "5"]');
  for (const transform of [
    [0, 0],
    [1, 0],
    [0, 1],
    [3, 1],
  ]) {
    await setUI(page, "boardTransform", transform);
    await sceneAtRest(page);
    for (const way of ["seamlessHorizontal", "seamlessVertical"]) {
      await setMaterials(page, orientedSet(way));
      const shot = await snapshot(page);
      const at = {};
      shot.squares.forEach((q) => (at[q.coord] = q));
      shot.squares.forEach((q) => {
        const [file, rank] = fileRank(q.coord);
        // (in the pattern's own axes: Vertical's are Horizontal's turned a
        // quarter, its x up the files)
        const place =
          way === "seamlessHorizontal"
            ? [file - 2, 2 - rank]
            : [rank - 2, file - 2];
        q.patternPlace.forEach((v, k) =>
          expect(v, `${way} [${transform}] ${q.coord} ${k}`).toBeCloseTo(
            place[k],
            9
          )
        );
      });
      // and a point on a shared edge is the same point of the pattern from
      // either square: the edge between b2 and c2 (and b2 and b3) taken in
      // each square's own frame, laid by its frame and place
      const patternOf = (q, room) => {
        // (the room point in the square's own frame: its yaw undone)
        const c = Math.cos(q.patternYaw);
        const s = Math.sin(q.patternYaw);
        const dx = room[0] - q.x;
        const dz = room[1] - q.z;
        const local = [c * dx - s * dz, s * dx + c * dz];
        const z = local[1] * q.patternMirror;
        const t = q.patternTurn;
        return [
          Math.cos(t) * local[0] + Math.sin(t) * z + q.patternPlace[0],
          -Math.sin(t) * local[0] + Math.cos(t) * z + q.patternPlace[1],
        ];
      };
      for (const [a, b] of [
        ["b2", "c2"],
        ["b2", "b3"],
      ]) {
        const edge = [(at[a].x + at[b].x) / 2, (at[a].z + at[b].z) / 2];
        const [pa, pb] = [at[a], at[b]].map((q) => patternOf(q, edge));
        expect(
          Math.hypot(pa[0] - pb[0], pa[1] - pb[1]),
          `${way} [${transform}] ${a}|${b}`
        ).toBeLessThan(1e-5);
      }
    }
    // (task 25) One Piece at any Angle, and a One Piece ring's sides: the
    // same point of the pattern from either square, at a shared edge (on
    // the inside, and along the outer ring's bottom and left sides)
    for (const laying of [
      { layout: "seamless", angle: 45 },
      { layout: "seamless", angle: 135, rings: 1 },
      { layout: "seamless", angle: 30, rings: 1, ringAngle: 45 },
    ]) {
      await setMaterials(page, orientedSet(laying));
      const at = {};
      (await snapshot(page)).squares.forEach((q) => (at[q.coord] = q));
      const patternOf = (q, room) => {
        const c = Math.cos(q.patternYaw);
        const s = Math.sin(q.patternYaw);
        const dx = room[0] - q.x;
        const dz = room[1] - q.z;
        const local = [c * dx - s * dz, s * dx + c * dz];
        const z = local[1] * q.patternMirror;
        const t = q.patternTurn;
        return [
          Math.cos(t) * local[0] + Math.sin(t) * z + q.patternPlace[0],
          -Math.sin(t) * local[0] + Math.cos(t) * z + q.patternPlace[1],
        ];
      };
      const edges = [
        ["b2", "c2"],
        ["c3", "c4"],
        ...(laying.rings
          ? [
              ["b1", "c1"],
              ["a2", "a3"],
            ]
          : []),
      ];
      for (const [a, b] of edges) {
        const edge = [(at[a].x + at[b].x) / 2, (at[a].z + at[b].z) / 2];
        const [pa, pb] = [at[a], at[b]].map((q) => patternOf(q, edge));
        expect(
          Math.hypot(pa[0] - pb[0], pa[1] - pb[1]),
          `${JSON.stringify(laying)} [${transform}] ${a}|${b}`
        ).toBeLessThan(1e-5);
      }
    }
  }
});

// What the shader draws: the grain's way in a square's middle, from the
// pixels (the structure tensor of their luminance's gradient), straight
// down with a1 at the bottom left: as an angle on the board, from the file
// axis (left to right) toward the rank axis (up), and how clearly the
// square has one way (coherence, 0 to 1)
const grainOf = async (page, coord) => {
  const { x, z } = (await snapshot(page)).squares.find(
    (q) => q.coord === coord
  );
  const [patch] = await patches3D(page, [
    { x, y: 0, z, half: 0.3, grid: true },
  ]);
  const g = patch.grid;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (let r = 1; r < g.length - 1; r++) {
    for (let c = 1; c < g[r].length - 1; c++) {
      const [l, rt, up, dn] = [
        g[r][c - 1],
        g[r][c + 1],
        g[r - 1][c],
        g[r + 1][c],
      ];
      if ([l, rt, up, dn].some((v) => v === null)) continue;
      const gx = (rt - l) / 2;
      const gy = (dn - up) / 2;
      xx += gx * gx;
      yy += gy * gy;
      xy += gx * gy;
    }
  }
  // (the gradient's way, on screen with y down; the grain across it)
  const across = 0.5 * Math.atan2(2 * xy, xx - yy);
  const grain = across + Math.PI / 2;
  return {
    angle: -grain,
    coherence: Math.hypot(xx - yy, 2 * xy) / (xx + yy),
  };
};
// Wood at its coarsest Scale and full Contrast, no relief: long straight
// grain
const GRAIN = { pattern: 1, scale: 1, bump: 0 };

test("the grain runs on screen as each orientation names it", async ({
  page,
}) => {
  await sceneQuality(page, { full: true });
  await show(page, "classic", '[Size "6"]', [0, 0]);
  const expectGrain = async (coord, want, what) => {
    const { angle, coherence } = await grainOf(page, coord);
    expect(coherence, `${what} ${coord}: one clear way`).toBeGreaterThan(0.3);
    expect(
      alongOneLine(angle, want, (15 * Math.PI) / 180),
      `${what} ${coord}: ${((angle * 180) / Math.PI).toFixed(1)}° for ${(
        (want * 180) /
        Math.PI
      ).toFixed(0)}°`
    ).toBe(true);
  };
  const cases = [
    [
      "seamlessHorizontal",
      [
        ["c3", 0],
        ["d4", 0],
      ],
    ],
    [
      "seamlessVertical",
      [
        ["c3", Math.PI / 2],
        ["d4", Math.PI / 2],
      ],
    ],
    [
      "horizontal",
      [
        ["c3", 0],
        ["d4", 0],
      ],
    ],
    [
      "vertical",
      [
        ["c3", Math.PI / 2],
        ["d4", Math.PI / 2],
      ],
    ],
    // (c3: file 2 + rank 2, even; c4 odd)
    [
      "alternating",
      [
        ["c3", 0],
        ["c4", Math.PI / 2],
      ],
    ],
    [
      "diagonal",
      [
        ["c3", DIAGONAL],
        ["d4", DIAGONAL],
      ],
    ],
    [
      "framedDiagonal",
      [
        ["a6", DIAGONAL],
        ["f6", -DIAGONAL],
        ["a1", -DIAGONAL],
        ["c1", 0],
        ["a3", Math.PI / 2],
        ["c3", DIAGONAL],
      ],
    ],
  ];
  for (const [orientation, squares] of cases) {
    await setMaterials(page, orientedSet(orientation, orientation, GRAIN));
    for (const [coord, want] of squares) {
      await expectGrain(coord, want, orientation);
    }
  }
});

// (task 25) The grain from straight above as Layout, Angle, Rings and Ring
// Angle lay it: Angle 135 is Angle 45 mirrored left to right, on squares
// each their own cut and in one piece; Alternating at 45 gives 45 and 135
// by parity; with Rings 2 on a 6×6 the second ring's bottom side runs along
// the files' way (x) and its left side up the ranks while the inside runs
// at Angle, its corners across the corner; Ring Angle 90 turns a bottom
// side's square up the ranks and a left side's along the files
test("the grain runs on screen as Angle, Rings and Ring Angle lay it", async ({
  page,
}) => {
  await sceneQuality(page, { full: true });
  await show(page, "classic", '[Size "6"]', [0, 0]);
  const expectGrain = async (coord, want, what) => {
    const { angle, coherence } = await grainOf(page, coord);
    expect(coherence, `${what} ${coord}: one clear way`).toBeGreaterThan(0.3);
    expect(
      alongOneLine(angle, want, (15 * Math.PI) / 180),
      `${what} ${coord}: ${((angle * 180) / Math.PI).toFixed(1)}° for ${(
        (want * 180) /
        Math.PI
      ).toFixed(0)}°`
    ).toBe(true);
  };
  const cases = [
    [
      { layout: "each", angle: 45 },
      [
        ["c3", DIAGONAL],
        ["d4", DIAGONAL],
      ],
    ],
    [
      { layout: "each", angle: 135 },
      [
        ["c3", -DIAGONAL],
        ["d4", -DIAGONAL],
      ],
    ],
    [
      { layout: "seamless", angle: 45 },
      [
        ["c3", DIAGONAL],
        ["d4", DIAGONAL],
      ],
    ],
    [
      { layout: "seamless", angle: 135 },
      [
        ["c3", -DIAGONAL],
        ["d4", -DIAGONAL],
      ],
    ],
    [
      { layout: "alternating", angle: 45 },
      [
        ["c3", DIAGONAL],
        ["c4", -DIAGONAL],
      ],
    ],
    [
      { layout: "each", angle: 60, rings: 2 },
      [
        ["c2", 0],
        ["d2", 0],
        ["b3", Math.PI / 2],
        ["c3", Math.PI / 3],
        ["d4", Math.PI / 3],
        ["b2", -DIAGONAL],
        ["e2", DIAGONAL],
      ],
    ],
    [
      { layout: "each", angle: 0, rings: 1, ringAngle: 90 },
      [
        ["c1", Math.PI / 2],
        ["a3", 0],
        ["c3", 0],
      ],
    ],
  ];
  for (const [laying, squares] of cases) {
    await setMaterials(page, orientedSet(laying, laying, GRAIN));
    for (const [coord, want] of squares) {
      await expectGrain(coord, want, JSON.stringify(laying));
    }
  }
});

// (task 25) What this proves, and what it does not: a material stored with
// one of the old Orientations draws exactly as the same material stored
// with the Layout, Angle, Rings and Ring Angle that utils/materials.js
// ORIENTATION_LAYINGS gives it: whole frames, wood, metal and stone with
// Scale Y apart, from straight above and tilted, the board unturned and
// flipped. Both go through the same reader, so this pins that the reader's
// result is all that reaches the scene (nothing reads `orientation`
// itself); the table's content is pinned in materials-model.spec.js
// against a literal table. That each old value draws as it did before task
// 25 is not shown here: that was shown once against frames taken at
// 61d2cfe9 (task-25-report.md). Each Square at 30° is another picture.
test("an old Orientation stored draws as the fields the reader gives it (not against the old code)", async ({
  page,
}) => {
  await sceneQuality(page, { full: true });
  await show(page, "classic", '[Size "6"]', [0, 0]);
  const differ = {};
  let sentinel = Infinity;
  // (from straight above, unturned; tilted, flipped)
  for (const [rotation, transform] of [
    [
      [0, 0],
      [0, 0],
    ],
    [TILT, [0, 1]],
  ]) {
    await view(page, rotation);
    await setUI(page, "boardTransform", transform);
    await sceneAtRest(page);
    for (const texture of ["wood", "metal", "stone"]) {
      const at = (way) => ({
        ...emptyMaterialSet(),
        board: { texture, pattern: 1, scaleY: 0.2, ...way },
      });
      for (const [orientation, laying] of Object.entries(ORIENTATION_LAYINGS)) {
        if (orientation === "rails") {
          continue;
        }
        const { count } = await materialsDiff(
          page,
          at({ orientation }),
          at(laying)
        );
        if (count) {
          differ[`${rotation} [${transform}] ${texture} ${orientation}`] =
            count;
        }
      }
      sentinel = Math.min(
        sentinel,
        (
          await materialsDiff(
            page,
            at({ orientation: "diagonal" }),
            at({ layout: "each", angle: 30 })
          )
        ).count
      );
    }
  }
  expect(differ).toEqual({});
  expect(sentinel).toBeGreaterThan(1000);
});

// (fix round 1) Texture Painted keeps its way of laying a pattern, unread:
// a Painted board and a Painted frame draw the same, pixel for pixel, with
// their laying fields at the defaults or not
// (fix round 1; Craig, 2026-11-30: "Stone should have same align options
// as wood and metal") Stone is laid as wood and metal are: with its scales
// apart, on the board's squares Layout and Angle each change the picture;
// on the frame, along its rails (each rail its own cut, as wood's, no
// longer one block), One Piece, and One Piece's Angle each change it; the
// panel is left as it was. Nothing compiles.
test("stone follows Layout and Angle on the board and the frame", async ({
  page,
}) => {
  await sceneQuality(page, { full: true });
  await show(page, "classic", '[Size "6"]', [0, 0]);
  await orthographic(page);
  const stone = {
    texture: "stone",
    pattern: 1,
    bump: 0,
    scale: 1,
    scaleY: 0.1,
  };
  const board = (laying) => ({
    ...emptyMaterialSet(),
    board: { ...stone, ...laying },
  });
  const frame = (laying) => ({
    ...emptyMaterialSet(),
    frame: { ...stone, ...laying },
  });
  const programs = await programsOf(page);
  const found = {};
  for (const [name, a, b] of [
    ["board Alternating / Each Square", board({}), board({ layout: "each" })],
    [
      "board Each 0° / 45°",
      board({ layout: "each" }),
      board({ layout: "each", angle: 45 }),
    ],
    [
      "board One Piece / Each",
      board({ layout: "seamless" }),
      board({ layout: "each" }),
    ],
    [
      "board One Piece 0° / 90°",
      board({ layout: "seamless" }),
      board({ layout: "seamless", angle: 90 }),
    ],
    [
      "frame rails / One Piece",
      frame({ layout: "rails" }),
      frame({ layout: "seamless" }),
    ],
    [
      "frame One Piece 0° / 90°",
      frame({ layout: "seamless" }),
      frame({ layout: "seamless", angle: 90 }),
    ],
  ]) {
    found[name] = (await materialsDiff(page, a, b)).count;
  }
  const label = JSON.stringify(found);
  Object.values(found).forEach((count) =>
    expect(count, label).toBeGreaterThan(1000)
  );
  expect(await programsOf(page)).toBe(programs);
});

test("texture Painted draws the same whatever way of laying it keeps", async ({
  page,
}) => {
  await sceneQuality(page, { full: true });
  await show(page, "classic", '[Size "6"]', TILT);
  const none = (board, frame) => ({
    ...emptyMaterialSet(),
    board: { texture: "none", ...board },
    frame: { texture: "none", ...frame },
  });
  expect(
    await materialsDiff(
      page,
      none({}, {}),
      none(
        { layout: "seamless", angle: 30, rings: 2, ringAngle: 45 },
        { layout: "seamless", angle: 135 }
      )
    )
  ).toEqual({ count: 0, max: 0 });
});

test("a Seamless board's pattern runs on across the squares, and Uniqueness changes nothing", async ({
  page,
}) => {
  await sceneQuality(page, { full: true });
  await show(page, "classic", '[Size "5"]', [0, 0]);
  // The luminance a little either side of the edge between two squares
  // along it, pixel pair by pixel pair: how far apart, in levels, less how
  // far apart the same pair is on the board drawn plain (two squares side
  // by side are the two board colours: that step is no seam in the
  // pattern), on average, against the patch's own spread. The plain step
  // is taken off each pair's signed difference before its absolute value,
  // so that only the pattern's own step is counted, at full strength.
  // (Two squares side by side, a column either side; one above the other,
  // a row either side: straight down, the room's x is across the screen
  // and its z down it.)
  // (`shift`: the line as far into a, in squares, instead of the edge)
  const pairs = async (a, b, shift = 0) => {
    const squares = (await snapshot(page)).squares;
    const [qa, qb] = [a, b].map((c) => squares.find((q) => q.coord === c));
    const x = (qa.x + qb.x) / 2 + (qa.x - qb.x) * shift;
    const z = (qa.z + qb.z) / 2 + (qa.z - qb.z) * shift;
    const [patch] = await patches3D(page, [
      { x, y: 0, z, half: 0.25, grid: true },
    ]);
    const g = patch.grid;
    const across = Math.abs(qa.x - qb.x) > Math.abs(qa.z - qb.z);
    const at = Math.round(patch.at[across ? 0 : 1]);
    const length = across ? g.length : g[0].length;
    const steps = [];
    for (let k = 0; k < length; k++) {
      const [l, rt] = across
        ? [g[k][at - 3], g[k][at + 3]]
        : [(g[at - 3] || [])[k], (g[at + 3] || [])[k]];
      steps.push(
        l === null || rt === null || l === undefined || rt === undefined
          ? null
          : l - rt
      );
    }
    return { steps, sd: patch.sd };
  };
  const seam = async (a, b, plain, shift = 0) => {
    const { steps, sd } = await pairs(a, b, shift);
    let sum = 0;
    let n = 0;
    steps.forEach((step, k) => {
      if (step !== null && plain[k] !== null && plain[k] !== undefined) {
        sum += Math.abs(step - plain[k]);
        n++;
      }
    });
    return sum / n / sd;
  };
  const wood = { ...GRAIN, scale: 0.5, uniqueness: 0.5 };
  // Each Seamless against its Aligned way, across the edge its grain
  // crosses (along the edge it runs beside, every column differs anyway)
  for (const [seamlessWay, alignedWay, [a, b]] of [
    ["seamlessHorizontal", "horizontal", ["b3", "c3"]],
    ["seamlessVertical", "vertical", ["b3", "b4"]],
  ]) {
    await setMaterials(page, emptyMaterialSet());
    const plain = (await pairs(a, b)).steps;
    await setMaterials(page, orientedSet(seamlessWay, seamlessWay, wood));
    const seamless = await seam(a, b, plain);
    await setMaterials(page, orientedSet(alignedWay, alignedWay, wood));
    const apart = await seam(a, b, plain);
    expect(
      seamless,
      `${seamlessWay} ${a}|${b} ${seamless}, ${alignedWay} ${apart}`
    ).toBeLessThan(apart / 2);
  }
  // (task 25) One Piece at 45° against Each Square at 45°, across the edge
  // between b3 and c3; and the squares of one side of a One Piece ring
  // against Each Square's, two neighbours on the bottom side of the outer
  // ring. A pattern across the edge at a slant steps between the two lines
  // anyway: each step taken against the same across a line a quarter of a
  // square inside the first square. One pattern steps there about as much
  // as inside; squares each their own cut step more.
  // At 45° the ratio is the mean over four edges (b3|c3, c3|d3, b2|c2,
  // c2|d2): on one edge it is one realisation of a random pattern, which
  // moved from under 1.5 to 1.52 when stone's lattice hash became exact
  // (50258326) with no seam to see (task 36 fix 2). A seam steps at every
  // edge; a realisation's noise does not.
  const each45 = { layout: "each", angle: 45 };
  const ring = { layout: "each", angle: 0, rings: 1 };
  const EDGES_45 = [
    ["b3", "c3"],
    ["c3", "d3"],
    ["b2", "c2"],
    ["c2", "d2"],
  ];
  const stepped = {};
  const ratios = {};
  for (const [name, laying, edges] of [
    ["One Piece 45°", { ...each45, layout: "seamless" }, EDGES_45],
    ["Each Square 45°", each45, EDGES_45],
    ["One Piece ring", { ...ring, layout: "seamless" }, [["b1", "c1"]]],
    ["Each Square ring", ring, [["b1", "c1"]]],
  ]) {
    ratios[name] = [];
    for (const [a, b] of edges) {
      await setMaterials(page, emptyMaterialSet());
      const plainEdge = (await pairs(a, b)).steps;
      const plainInside = (await pairs(a, b, 0.25)).steps;
      // (at its coarsest Scale, a pixel's step inside the pattern small:
      // wood along the ring, its grain across the edge; stone at 45°, whose
      // blotches, unlike wood's stripes at a slant, do not look alike
      // wherever they are cut)
      await setMaterials(
        page,
        orientedSet(laying, laying, {
          ...GRAIN,
          uniqueness: 0.5,
          texture: laying.angle ? "stone" : "wood",
        })
      );
      ratios[name].push(
        (await seam(a, b, plainEdge)) / (await seam(a, b, plainInside, 0.25))
      );
    }
    stepped[name] =
      ratios[name].reduce((sum, r) => sum + r, 0) / ratios[name].length;
  }
  const label = JSON.stringify({ stepped, ratios });
  expect(stepped["One Piece 45°"], label).toBeLessThan(1.5);
  expect(stepped["One Piece ring"], label).toBeLessThan(1.5);
  expect(stepped["Each Square 45°"], label).toBeGreaterThan(
    1.5 * stepped["One Piece 45°"]
  );
  expect(stepped["Each Square ring"], label).toBeGreaterThan(
    1.5 * stepped["One Piece ring"]
  );
  // Uniqueness: nothing drawn changes
  const drawn = async () => {
    const { x, z } = (await snapshot(page)).squares.find(
      (q) => q.coord === "c3"
    );
    return (await patches3D(page, [{ x, y: 0, z, half: 0.45, grid: true }]))[0]
      .grid;
  };
  for (const way of ["seamlessHorizontal", "seamlessVertical"]) {
    await setMaterials(page, orientedSet(way, way, wood));
    const before = await drawn();
    await setMaterials(page, orientedSet(way, way, { ...wood, uniqueness: 1 }));
    expect(await drawn(), way).toEqual(before);
    await setMaterials(page, orientedSet(way, way, { ...wood, uniqueness: 0 }));
    expect(await drawn(), way).toEqual(before);
  }
});

test("orientation and Scale Y and Z are uniforms and attributes alone: one frame, nothing compiled", async ({
  page,
}) => {
  await sceneQuality(page, { full: false });
  await show(page, "classic");
  await setMaterials(page, orientedSet("alternating"));
  const change = async (set) => {
    const before = await stats(page);
    await setMaterials(page, set);
    const after = await stats(page);
    return {
      frames: after.frames - before.frames,
      shadowFrames: after.shadowFrames - before.shadowFrames,
      programs: after.programs - before.programs,
    };
  };
  for (const orientation of Object.keys(ORIENTED)) {
    expect(await change(orientedSet(orientation)), orientation).toEqual({
      frames: 1,
      shadowFrames: 0,
      programs: 0,
    });
  }
  // (task 25) every edit of Layout, Angle, Rings and Ring Angle, and of
  // the frame's Layout and Angle
  for (const laying of [
    ...LAYINGS,
    { layout: "each", angle: 15 },
    { layout: "each", angle: 15, rings: 3 },
    { layout: "each", angle: 15, rings: 3, ringAngle: 150 },
    { layout: "alternating", angle: 15, rings: 3, ringAngle: 150 },
  ]) {
    expect(await change(orientedSet(laying)), JSON.stringify(laying)).toEqual({
      frames: 1,
      shadowFrames: 0,
      programs: 0,
    });
  }
  for (const frame of [
    { layout: "seamless", angle: 0 },
    { layout: "seamless", angle: 45 },
    { layout: "seamless", angle: 150 },
    { layout: "rails", angle: 0 },
  ]) {
    expect(
      await change(frameOf("wood", "rails", frame)),
      JSON.stringify(frame)
    ).toEqual({ frames: 1, shadowFrames: 0, programs: 0 });
  }
  for (const texture of ["wood", "metal", "stone"]) {
    for (const scales of [
      { scale: 0.2 },
      { scaleY: 0.1 },
      { scaleZ: 0.9 },
      { scaleY: 0.9, scaleZ: 0.1 },
    ]) {
      expect(
        await change({
          ...emptyMaterialSet(),
          all: { texture, ...scales },
        }),
        `${texture} ${JSON.stringify(scales)}`
      ).toEqual({ frames: 1, shadowFrames: 0, programs: 0 });
    }
  }
});

test("Scale Y and Z reach the shader; without them, Scale does", async ({
  page,
}) => {
  await sceneQuality(page, { full: false });
  await show(page, "classic");
  const scales = async (material) => {
    await setMaterials(page, { ...emptyMaterialSet(), board: material });
    // (Scale, Y and Z, as the shader takes them)
    return (await snapshot(page)).squares[0].pattern.slice(1, 4);
  };
  const s = (value) => patternScale(value, "wood");
  // Saved without them: Scale's, every way
  const linked = await scales({ texture: "wood", scale: 0.3 });
  [s(0.3), s(0.3), s(0.3)].forEach((want, i) =>
    expect(linked[i]).toBeCloseTo(want, 5)
  );
  const apart = await scales({
    texture: "wood",
    scale: 0.3,
    scaleY: 0.8,
    scaleZ: 0.1,
  });
  [s(0.3), s(0.8), s(0.1)].forEach((want, i) =>
    expect(apart[i]).toBeCloseTo(want, 5)
  );
  // Scale Y alone: Z is Scale's
  const yAlone = await scales({ texture: "wood", scale: 0.3, scaleY: 0.8 });
  [s(0.3), s(0.8), s(0.3)].forEach((want, i) =>
    expect(yAlone[i]).toBeCloseTo(want, 5)
  );
  expect(
    packMaterial({ texture: "metal", scale: 0.2, scaleY: 0.6, scaleZ: 1 }).c
  ).toEqual([
    patternScale(0.2, "metal"),
    0,
    patternScale(0.6, "metal"),
    patternScale(1, "metal"),
  ]);
});

// How fast a face's pattern (its grid less the same face drawn plain)
// changes along u and along v: its luminance's mean squared step from pixel
// to pixel each way (the structure tensor's two diagonal terms)
const stepsOf = (grid, plain) => {
  const at = (i, j) => grid[j][i] - plain[j][i];
  let [u, v, n] = [0, 0, 0];
  for (let j = 0; j < grid.length - 1; j++) {
    for (let i = 0; i < grid[0].length - 1; i++) {
      const here = at(i, j);
      u += (at(i + 1, j) - here) ** 2;
      v += (at(i, j + 1) - here) ** 2;
      n++;
    }
  }
  return { u: u / n, v: v / n };
};
// Each of Scale X, Y and Z moved alone from fine to its coarsest (several
// times larger: wood's 5, the others' 9), the other two left fine: the
// pattern is stretched that way
const SCALE_EVEN = { scale: 0.2, scaleY: 0.2, scaleZ: 0.2 };
const SCALE_ALONE = {
  X: { ...SCALE_EVEN, scale: 1 },
  Y: { ...SCALE_EVEN, scaleY: 1 },
  Z: { ...SCALE_EVEN, scaleZ: 1 },
};
// Which way a stretch runs on a face, from stepsOf's steps with one scale
// stretched (`s`) and with the three even (`e`): how many times fewer its
// steps are along u than along v than they were, as a power of ten. Well
// below 0, the pattern is stretched along u; well above, along v; near 0,
// in neither (that scale runs through the face, or changes nothing)
const stretchOf = (s, e) => Math.log10(s.u / s.v / (e.u / e.v));
// Of `faces` (faceGrids's) as drawn now, every part in `texture` with
// `fields`: each face's u and v in the room, how squarely it faces the
// camera, and which way each scale alone (SCALE_ALONE) stretches its
// pattern (stretchOf)
const scaleSteps = async (page, faces, texture, fields = {}) => {
  // (`frame`: the frame's own fields over all's)
  const { frame, ...rest } = fields;
  const look = (scales) => {
    const set = allOf(texture, {
      pattern: 1,
      bump: 0,
      uniqueness: 0,
      ...matte(texture),
      ...rest,
      ...scales,
    });
    return frame ? { ...set, frame: { ...set.frame, ...frame } } : set;
  };
  await setMaterials(page, allOf("none"));
  const plain = await faceGrids(page, faces);
  const read = async (scales) => {
    await setMaterials(page, look(scales));
    return (await faceGrids(page, faces)).map((face, i) =>
      stepsOf(face.grid, plain[i].grid)
    );
  };
  const even = await read(SCALE_EVEN);
  const out = plain.map(({ name, facing, uRoom, vRoom }, i) => ({
    name,
    facing,
    uRoom,
    vRoom,
    even: even[i],
  }));
  for (const [axis, scales] of Object.entries(SCALE_ALONE)) {
    (await read(scales)).forEach(
      (s, i) => (out[i][axis] = stretchOf(s, even[i]))
    );
  }
  return out;
};
// The board's faces to read, in the room (faceGrids's `room`), from
// straight above: the middles of `squares` (by coord), the tops of the
// frame's left rail (along the ranks) and near rail (along the files), and
// the panel beside (or under) the reserve's first column, between two of
// its piles; with `sides`, the frame's near and left outer sides instead
const boardFaces = (page, squares, sides = false) =>
  page.evaluate(
    async ([squares, sides]) => {
      const { dimensions: d } = await window.app.$scene3d();
      const vm = window.__vm.BoardScene;
      const { frame, hole, panel, vertical } = vm.layout;
      const shot = vm.scene.snapshot();
      const level = (name, center, halves) => ({
        name,
        room: true,
        center,
        u: [1, 0, 0],
        v: [0, 0, 1],
        normal: [0, 1, 0],
        halves,
      });
      if (sides) {
        const up = d.FRAME_DEPTH / 2 - 0.06;
        const y = d.LIP - d.FRAME_DEPTH / 2;
        return [
          {
            name: "frame near side",
            room: true,
            center: [(hole.x0 + hole.x1) / 2, y, frame.z1],
            u: [1, 0, 0],
            v: [0, 1, 0],
            normal: [0, 0, 1],
            halves: [0.8, up],
          },
          {
            name: "frame left side",
            room: true,
            center: [frame.x0, y, (hole.z0 + hole.z1) / 2],
            u: [0, 0, 1],
            v: [0, 1, 0],
            normal: [-1, 0, 0],
            halves: [0.8, up],
          },
        ];
      }
      const across =
        Math.min(hole.x0 - frame.x0, frame.z1 - hole.z1) / 2 - 0.05;
      const c = Math.SQRT1_2;
      const faces = squares.flatMap((coord) => {
        const { x, z } = shot.squares.find((q) => q.coord === coord);
        // (and on its diagonals: u "/" up to the right, v "\\" down to it)
        return [
          level(`square ${coord}`, [x, 0, z], [0.35, 0.35]),
          {
            ...level(`square ${coord} diagonal`, [x, 0, z], [0.3, 0.3]),
            u: [c, 0, -c],
            v: [c, 0, c],
          },
        ];
      });
      faces.push(
        level(
          "frame left rail top",
          [(frame.x0 + hole.x0) / 2, d.LIP, (hole.z0 + hole.z1) / 2],
          [across, 1]
        ),
        level(
          "frame near rail top",
          [(hole.x0 + hole.x1) / 2, d.LIP, (hole.z1 + frame.z1) / 2],
          [1, across]
        )
      );
      if (panel) {
        faces.push(
          vertical
            ? level("panel top", [0, 0, panel.z0 + 0.12], [0.3, 0.08])
            : level("panel top", [panel.x0 + 0.12, 0, 0], [0.08, 0.3])
        );
      }
      return faces;
    },
    [squares, sides]
  );

// Scale X, Y and Z follow the board (task 23): on a part at rest on the
// board, a1 at the bottom left, Scale X stretches its pattern along the
// board's columns, Scale Y along its rows and Scale Z up the stack's height.
// Each moved alone from fine to its coarsest (SCALE_ALONE), the way it
// stretches each face (stretchOf) on a brushed-metal flat close up and
// without perspective: from the side, on its face along the columns (u along
// them, v up) and on its face along the rows (the board turned a quarter, so
// that it faces the camera), Scale Z stretches the pattern up and neither
// level way, X along the columns and Y along the rows; from straight above,
// X along the columns and Y along the rows; and so too, from above, on a
// square laid Aligned Horizontal and on the top of the frame's near rail,
// along the columns, while the left rail, along the rows, has X along it
// and Y across it; a square under a turned
// Orientation carries them turned with its pattern; a Seamless Vertical
// square has them on the board's axes, on a board turned or flipped too;
// and a Seamless frame's top on the room's, however the board is turned.
// (A scale running through a face
// moves its slice through the noise, which changes the mix of its pattern
// on brushed metal's tops; that is not a stretch, and it is not asserted.)
const STRETCHED = 0.4;
test("Scale X, Y and Z follow the board's columns, rows and stack height", async ({
  page,
}) => {
  const d = await page.evaluate(async () =>
    Object.fromEntries(
      Object.entries((await window.app.$scene3d()).dimensions).filter(
        ([, value]) => typeof value === "number"
      )
    )
  );
  const faces = (names) =>
    pieceFaces("flat", d).filter((face) => names.includes(face.name));
  const found = [];
  // The face read, squarely enough, its scale `scale` stretching it along
  // `way` (u or v)
  const expectAlong = (row, scale, way) => {
    const label = `${row.what} ${
      row.name
    }, ${scale} along ${way}: ${JSON.stringify(found)}`;
    expect(row.facing, label).toBeGreaterThan(SQUARELY);
    if (way === "u") {
      expect(row[scale], label).toBeLessThan(-STRETCHED);
    } else {
      expect(row[scale], label).toBeGreaterThan(STRETCHED);
    }
  };
  const read = async (what, list, texture, fields) => {
    const rows = (await scaleSteps(page, list, texture, fields)).map((row) => ({
      what,
      ...row,
    }));
    rows.forEach(({ what, name, facing, X, Y, Z }) =>
      found.push(
        [what, name, facing, X, Y, Z].map((v) =>
          typeof v === "number" ? Math.round(v * 100) / 100 : v
        )
      )
    );
    return rows;
  };
  await show(page, "classic", MIDDLE_FLAT, [0, 2.5]);
  await orthographic(page);
  await setUI(page, "board3DZoom", 3);
  const [alongColumns] = await read("side", faces(["z face"]), "metal");
  expectAlong(alongColumns, "X", "u");
  expectAlong(alongColumns, "Z", "v");
  await setUI(page, "boardTransform", [1, 0]);
  await sceneAtRest(page);
  const [alongRows] = await read("side, turned", faces(["x face"]), "metal");
  expectAlong(alongRows, "Y", "u");
  expectAlong(alongRows, "Z", "v");
  await setUI(page, "boardTransform", [0, 0]);
  await view(page, [0, 0]);
  const [top] = await read("above", faces(["y face"]), "metal");
  expectAlong(top, "X", "u");
  expectAlong(top, "Y", "v");
  // The board from above: u along the columns, v along the rows
  await setUI(page, "board3DZoom", 1);
  await sceneAtRest(page);
  const board = await read(
    "board",
    (
      await boardFaces(page, ["b2"])
    ).filter(({ name }) => name === "square b2" || name.startsWith("frame")),
    "metal",
    // (the frame laid Along the Rails: One Piece is its default since
    // task 47)
    { orientation: "horizontal", frame: { layout: "rails" } }
  );
  expect(board.map(({ name }) => name)).toEqual([
    "square b2",
    "frame left rail top",
    "frame near rail top",
  ]);
  // (each of the frame's rails its own cut, task 24: Scale X along it, Y
  // across it; the left rail runs along the rows)
  board.forEach((row) => {
    const alongRows = row.name === "frame left rail top";
    expectAlong(row, "X", alongRows ? "v" : "u");
    expectAlong(row, "Y", alongRows ? "u" : "v");
  });
  // A Seamless frame is one slab fixed to the room (Craig, 2026-11-29:
  // "Frame shouldn't change when board is transformed"): on its top, on
  // the left rail as on the near one, Scale X stretches it left to right
  // and Y front to back, however the board is turned or flipped
  for (const transform of [
    [0, 0],
    [1, 0],
    [0, 1],
  ]) {
    await setUI(page, "boardTransform", transform);
    await sceneAtRest(page);
    const rails = await read(
      `frame ${transform}, seamless`,
      (
        await boardFaces(page, ["b2"])
      ).filter(({ name }) => name.startsWith("frame")),
      "metal",
      { orientation: "seamlessHorizontal" }
    );
    expect(rails.map(({ name }) => name)).toEqual([
      "frame left rail top",
      "frame near rail top",
    ]);
    rails.forEach((row) => {
      expectAlong(row, "X", "u");
      expectAlong(row, "Y", "v");
    });
  }
  await setUI(page, "boardTransform", [0, 0]);
  await sceneAtRest(page);
  // A square whose Orientation turns its pattern is its own cut, scaled
  // first and turned after, so the three scales turn with it: Aligned
  // Vertical is Aligned Horizontal turned a quarter, its Scale X along the
  // rows
  const [turned] = await read(
    "board, vertical",
    (await boardFaces(page, ["b2"])).filter(({ name }) => name === "square b2"),
    "metal",
    { orientation: "vertical" }
  );
  expectAlong(turned, "X", "v");
  expectAlong(turned, "Y", "u");
  // A Seamless board is one slab, its scales on the board's axes (task 24):
  // Seamless Vertical's grain runs up the files, and still Scale X
  // stretches it along the files (a → h) and Scale Y along the ranks
  // (1 → 8), however the board is turned or flipped
  for (const transform of [
    [0, 0],
    [1, 0],
    [0, 1],
  ]) {
    await setUI(page, "boardTransform", transform);
    await sceneAtRest(page);
    // (which of u, the room's x, and v, its z, the files run along now)
    const filesAlongU = await page.evaluate(() => {
      const at = {};
      window.__vm.BoardScene.scene
        .snapshot()
        .squares.forEach((q) => (at[q.coord] = q));
      return Math.abs(at.b1.x - at.a1.x) > Math.abs(at.b1.z - at.a1.z);
    });
    const [files, ranks] = filesAlongU ? ["u", "v"] : ["v", "u"];
    const [row] = await read(
      `board ${transform}, seamlessVertical`,
      (
        await boardFaces(page, ["b2"])
      ).filter(({ name }) => name === "square b2"),
      "metal",
      { orientation: "seamlessVertical" }
    );
    expectAlong(row, "X", files);
    expectAlong(row, "Y", ranks);
    // (task 24 review, Minor 10) and at a slant, where the angle's sign
    // shows (at a quarter turn it cannot): One Piece at 45°, Scale X still
    // along the files and Y along the ranks
    const [slant] = await read(
      `board ${transform}, One Piece 45°`,
      (
        await boardFaces(page, ["b2"])
      ).filter(({ name }) => name === "square b2"),
      "metal",
      { layout: "seamless", angle: 45 }
    );
    expectAlong(slant, "X", files);
    expectAlong(slant, "Y", ranks);
  }
});

// A wall smashed flat keeps its pattern on its faces through the fall,
// with the three scales apart (task 23): its pattern is fixed to the piece
// in its own frame, so nothing swims through it as it turns. Black's
// capstone on b3 flattens white's wall on c3 (the middle, where the view
// zooms about); frame by frame on a held
// clock, one of the wall's narrow faces that stays upright as it falls (the
// flat's +z side, which turns in its own plane, and which the capstone
// riding its top never covers) is read on a grid of points in the piece's
// own frame, the piece placed as each frame draws it (scene.js
// pieceMatrix), seen from the side that face looks to. Each frame's grid is
// the one before's, and the last fallen frame's the first's, but for the
// light on the turning face.
test("a wall smashed flat keeps its pattern through the fall, its scales apart", async ({
  page,
}) => {
  test.setTimeout(400000);
  const SMASH = '[Size "5"]\n[TPS "x5/x5/x,2C,1S,x2/x5/x5 2 3"]';
  await show(page, "classic", SMASH, [0, 0]);
  await orthographic(page);
  await setUI(page, "board3DZoom", 2.5);
  try {
    // The view from which the wall's +z face shows best
    const wallYaw = await page.evaluate(
      () =>
        window.__vm.BoardScene.scene
          .snapshot()
          .pieces.find((p) => p.kind === "wall").yaw
    );
    let best = null;
    for (const rotation of [
      [-1, 1.5],
      [1, 1.5],
      [-1, 2.5],
      [1, 2.5],
      [-1.5, 1],
      [1.5, 1],
    ]) {
      await view(page, rotation);
      const eye = await page.evaluate(() => {
        const vm = window.__vm.BoardScene;
        const p = vm.scene.snapshot().pieces.find((q) => q.kind === "wall");
        const e = vm.camera.position;
        const d = [e[0] - p.x, e[1] - p.y, e[2] - p.z];
        const n = Math.hypot(...d);
        return d.map((v) => v / n);
      });
      // (its +z, the flat's z yawed, the same standing or lying)
      const score = Math.sin(wallYaw) * eye[0] + Math.cos(wallYaw) * eye[2];
      if (!best || score > best.score) best = { rotation, score };
    }
    expect(best.score, JSON.stringify(best)).toBeGreaterThan(0.3);
    const fall = () =>
      page.evaluate(async () => {
        const s = await window.app.$scene3d();
        const { FLAT_SIZE, FLAT_THICKNESS } = s.dimensions;
        const vm = window.__vm.BoardScene;
        const scene = vm.scene;
        const gl = vm.$el.getContext("webgl2");
        const ratio =
          gl.drawingBufferWidth / vm.$el.getBoundingClientRect().width;
        const wallId = scene
          .snapshot()
          .pieces.find((p) => p.kind === "wall").id;
        // The grid, in the piece's own frame: on its +z face, clear of the
        // rounded edges
        const points = [];
        for (let j = 0; j < 6; j++) {
          for (let i = 0; i < 24; i++) {
            points.push([
              -0.2 + (0.25 * i) / 23,
              -0.035 + (0.07 * j) / 5,
              FLAT_SIZE / 2,
            ]);
          }
        }
        // A local point of the placement p in the room (scene.js pieceMatrix)
        const place = (p, [x, y, z]) => {
          const k = p.scale === undefined ? 1 : p.scale;
          const stand =
            p.stand !== undefined ? p.stand : p.kind === "wall" ? 1 : 0;
          const lift =
            p.stand !== undefined
              ? s.motion.standingTop(p.stand) / 2
              : p.kind === "wall"
              ? FLAT_SIZE / 2
              : FLAT_THICKNESS / 2;
          const a = (stand * Math.PI) / 2;
          const [x1, y1] = [
            (x * Math.cos(a) - y * Math.sin(a)) * k,
            (x * Math.sin(a) + y * Math.cos(a)) * k,
          ];
          const z1 = z * k;
          const c = Math.cos(p.yaw || 0);
          const sn = Math.sin(p.yaw || 0);
          return [
            p.x + x1 * c + z1 * sn,
            p.y + lift * k + y1,
            p.z - x1 * sn + z1 * c,
          ];
        };
        const w = gl.drawingBufferWidth;
        const h = gl.drawingBufferHeight;
        const data = new Uint8Array(w * h * 4);
        const read = (p) => {
          scene.drawNow();
          gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
          return points.map((point) => {
            const [px, py] = s.camera
              .project(vm.camera, place(p, point))
              .map((v) => v * ratio);
            const i = ((h - 1 - Math.floor(py)) * w + Math.floor(px)) * 4;
            return (
              0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
            );
          });
        };
        const now = performance.now.bind(performance);
        let t = now();
        performance.now = () => t;
        const out = [];
        try {
          await window.app.$store.dispatch("game/INSERT_PLY", "b3>");
          for (let n = 0; n < 4000; n++) {
            const p = scene.snapshot().pieces.find((q) => q.id === wallId);
            if (p && p.stand !== undefined && p.stand > 0 && p.stand < 1) {
              out.push({ stand: p.stand, grid: read(p) });
            } else {
              scene.drawNow();
            }
            if (out.length && !scene.stats().moving) break;
            t += 2;
          }
        } finally {
          performance.now = now;
        }
        return out;
      });
    // The fall drawn plain, then in wood with its scales apart, on the
    // same held clock: the same frames, and in each the pattern (the wood
    // over the plain, which takes out the light and the capstone's shade)
    const fallIn = async (set) => {
      await show(page, "classic", SMASH, best.rotation);
      await setMaterials(page, set);
      return fall();
    };
    const plain = await fallIn(allOf("none"));
    const wood = await fallIn(
      allOf("wood", {
        pattern: 1,
        uniqueness: 0,
        bump: 0,
        scale: 0.7,
        scaleY: 0.3,
        scaleZ: 1,
      })
    );
    // (each frame of the wood's with the plain one at its stand: the two
    // clocks start a hair apart, so a stand may be off in its last bits,
    // and a run may have one more frame at an end)
    const frames = wood
      .filter((f) => f.stand > 0.001 && f.stand < 0.999)
      .map((f) => {
        const twin = plain.reduce((a, b) =>
          Math.abs(b.stand - f.stand) < Math.abs(a.stand - f.stand) ? b : a
        );
        expect(Math.abs(twin.stand - f.stand), `stand ${f.stand}`).toBeLessThan(
          1e-6
        );
        return {
          stand: f.stand,
          grid: f.grid.map((v, j) => v / Math.max(twin.grid[j], 1)),
        };
      });
    const label = `${frames.length} frames, stands ${frames
      .map((f) => f.stand.toFixed(2))
      .join(" ")}`;
    // The whole fall, from near standing to near lying
    expect(frames.length, label).toBeGreaterThan(5);
    expect(frames[0].stand, label).toBeGreaterThan(0.8);
    expect(frames[frames.length - 1].stand, label).toBeLessThan(0.2);
    const steps = frames
      .slice(1)
      .map((f, i) => correlation(f.grid, frames[i].grid));
    const whole = correlation(frames[frames.length - 1].grid, frames[0].grid);
    const text = `${label}; frame to frame ${steps
      .map((r) => r.toFixed(3))
      .join(" ")}; first to last ${whole.toFixed(3)}`;
    steps.forEach((r) => expect(r, text).toBeGreaterThan(0.95));
    // (the face turns a quarter on screen as it falls, and is read a
    // pixel a point: on the GPU 0.7 first to last, 0.99 frame to frame)
    expect(whole, text).toBeGreaterThan(0.5);
  } finally {
    await setUI(page, "board3DZoom", 1);
  }
});

// Task 21's prototypes of how relief shows on a face lit from straight
// above, each the tuning panel's only (scene.js TUNING_DEFAULTS), off by
// default but the relief light (on since task 35): at its default each
// draws the scene exactly as it is drawn with it set to that value, and a
// change is a uniform's, compiling nothing.
// How the whole frame differs between the scene's tuning at `a` and at `b`:
// { count, max } of the pixels, read straight after each is drawn. Leaves
// the tuning at its defaults.
const tuningDiff = (page, a, b) =>
  page.evaluate(
    ([a, b]) => {
      const { scene, $el } = window.__vm.BoardScene;
      const gl = $el.getContext("webgl2");
      const read = (values) => {
        scene.setTuning(values);
        scene.readPixel(0, 0);
        const data = new Uint8Array(
          gl.drawingBufferWidth * gl.drawingBufferHeight * 4
        );
        gl.readPixels(
          0,
          0,
          gl.drawingBufferWidth,
          gl.drawingBufferHeight,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          data
        );
        return data;
      };
      const one = read(a);
      const two = read(b);
      scene.setTuning({});
      let count = 0;
      let max = 0;
      for (let i = 0; i < one.length; i += 4) {
        const d = Math.max(
          Math.abs(one[i] - two[i]),
          Math.abs(one[i + 1] - two[i + 1]),
          Math.abs(one[i + 2] - two[i + 2])
        );
        if (d) {
          count++;
          max = Math.max(max, d);
        }
      }
      return { count, max };
    },
    [a, b]
  );
// The top of white's flat on d3 (LONE_FLAT) clear of its rounded edge, with
// the scene's tuning at `values`: its mean colour, and how much its
// neighbouring pixels differ in luminance, on average (roughnessOf: the
// relief's fine detail, not the light's slow change across the top).
// Leaves the tuning at its defaults.
const topAt = async (page, values) => {
  await page.evaluate(
    (values) => window.__vm.BoardScene.scene.setTuning(values),
    values
  );
  try {
    const [patch] = await patches3D(page, [
      { ...(await flatTop(page, "d3", 0.2)), grid: true },
    ]);
    return { mean: patch.mean, detail: roughnessOf(patch.grid) };
  } finally {
    await page.evaluate(() => window.__vm.BoardScene.scene.setTuning({}));
  }
};
const programsOf = (page) =>
  page.evaluate(() => window.__vm.BoardScene.scene.stats().programs);

// A. The relief light (textures.js RELIEF_LIGHT): on (1) by default (task
// 35, Craig's of 2026-12-02), where the frame is the frame with it set to
// 1, at Medium and Low; set off (0), a plain stone top's relief shows less
// (its pixels differ from each other less) while its average colour
// stays, and its direction moves it
for (const tier of ["medium", "low"]) {
  test(`the relief light is on by default, and lights a top's relief${tierTitle(
    tier
  )}`, async ({ page }) => {
    await show(page, "classic", LONE_FLAT);
    await setMaterials(page, allOf("stone", { bump: 0.75, pattern: 0 }));
    await atTier(page, tier);
    const programs = await programsOf(page);
    expect(await tuningDiff(page, {}, { reliefLight: 1 })).toEqual({
      count: 0,
      max: 0,
    });
    const off = await topAt(page, { reliefLight: 0 });
    const on = await topAt(page, {});
    const text = JSON.stringify({ off, on });
    expect(on.detail, text).toBeGreaterThan(2 * off.detail);
    expect(apart(on.mean, off.mean), text).toBeLessThanOrEqual(2);
    const turned = await tuningDiff(page, {}, { reliefAzimuth: 225 });
    expect(turned.count, JSON.stringify(turned)).toBeGreaterThan(1000);
    const lowered = await tuningDiff(page, {}, { reliefElevation: 60 });
    expect(lowered.count, JSON.stringify(lowered)).toBeGreaterThan(1000);
    // (off and on again: a uniform's change, compiling nothing)
    await tuningDiff(page, { reliefLight: 0 }, {});
    expect(await programsOf(page)).toBe(programs);
    const tuned = await page.evaluate(() =>
      window.__vm.BoardScene.scene.tuning()
    );
    expect(tuned.reliefLight).toBe(1);
    expect(tuned.reliefElevation).toBeCloseTo(20, 4);
    expect(tuned.reliefAzimuth).toBeCloseTo(45, 4);
  });
}

// B. The cavity: a relief's own Cavity (task 70), where absent is its
// texture's default (DEFAULT_CAVITY) and an explicit 0 is kept, at Medium
// and Low. A plain stone top with no Cavity of its own is drawn as at the
// default, and its relief shows in its colour, its average colour near
// what it is at 0; at an explicit 0 the relief leaves its colour. The
// tuning panel's cavity (textures.js CAVITY) stays off (0) by default,
// where the frame is the frame with it set to 0, and adds to the
// material's: set to 0.25 on a top at 0, it shows the relief again, its
// average colour near what it was.
for (const tier of ["medium", "low"]) {
  test(`a relief's Cavity is its texture's default when absent, an explicit 0 is kept, and it darkens a top's low places${tierTitle(
    tier
  )}`, async ({ page }) => {
    await show(page, "classic", LONE_FLAT);
    await atTier(page, tier);
    const top = { bump: 0.75, pattern: 0 };
    // (a relief first: on a Painted part the panel's cavity does nothing,
    // and the frame check below would hold whatever its default)
    await setMaterials(page, allOf("stone", top));
    const programs = await programsOf(page);
    expect(await tuningDiff(page, {}, { cavity: 0 })).toEqual({
      count: 0,
      max: 0,
    });
    // (with the relief light off: on by default since task 35, it shows
    // the relief in the light as the cavity does in the colour, and the
    // top's detail is then the light's)
    const dim = { reliefLight: 0 };
    const absent = await topAt(page, dim);
    await setMaterials(
      page,
      allOf("stone", { ...top, cavity: DEFAULT_CAVITY.stone })
    );
    const atDefault = await topAt(page, dim);
    await setMaterials(page, allOf("stone", { ...top, cavity: 0 }));
    const zero = await topAt(page, dim);
    const tuned = await topAt(page, { ...dim, cavity: 0.25 });
    const text = JSON.stringify({ absent, atDefault, zero, tuned });
    expect(absent, text).toEqual(atDefault);
    expect(absent.detail, text).toBeGreaterThan(2 * zero.detail);
    expect(tuned.detail, text).toBeGreaterThan(2 * zero.detail);
    // (the mean of the height over one top is not quite 0: on this top, at
    // 0.5, 5 levels lighter)
    expect(apart(tuned.mean, zero.mean), text).toBeLessThanOrEqual(4);
    expect(await programsOf(page)).toBe(programs);
    expect(
      (await page.evaluate(() => window.__vm.BoardScene.scene.tuning())).cavity
    ).toBe(0);
  });
}

// The default Cavity keeps a piece top's average colour (task 70, fix 3):
// close up, from straight above, a lone stone flat's top and a lone
// capstone's, at stone's own piece look with no Cavity of their own
// (DEFAULT_CAVITY.stone), match their colours at an explicit 0 by the
// colour match's tolerance, at every tier; their relief shows in the colour
// at the default, as it does not at 0. (Each alone by the board's middle,
// where the close view keeps it: LONE_FLAT's, LONE_CAP's.)
for (const tier of TIERED)
  test(`close up, the default Cavity keeps a stone piece top's colour${tierTitle(
    tier
  )}`, async ({ page }) => {
    // eslint-disable-next-line no-unused-vars
    const { cavity, ...look } = textureDefaults("stone", "piece");
    for (const position of [LONE_FLAT, LONE_CAP]) {
      await show(page, "classic", position, [0, 0]);
      await atTier(page, tier);
      await orthographic(page);
      await setUI(page, "board3DZoom", 3);
      await sceneAtRest(page);
      const top = async (fields) => {
        await setMaterials(page, allOf("stone", fields));
        const [patch] = (await pieceTops(page, 0.13)).filter(
          (p) => p.color === 1
        );
        return patch;
      };
      const zero = await top({ ...look, cavity: 0 });
      const absent = await top(look);
      const text = `${absent.id}: ${absent.mean} (sd ${absent.sd}), at 0 ${zero.mean} (sd ${zero.sd})`;
      expect(colorMatches(absent.mean, zero.mean), text).toBe(true);
      expect(absent.sd, text).toBeGreaterThan(zero.sd);
    }
  });

// The sheen layer's roughness (textures.js SHEEN_ROUGHNESS, the panel's
// sheenRoughness): 0.15 by default (Craig's, task 36), and the frame is the
// frame with it set to SHEEN_ROUGHNESS, at Medium and High (Low has no
// sheen); at the default, a flat's sheen leaves its top, seen square-on,
// nearer as it is without sheen than at the old default (0.6), and still
// shows at its edge
for (const tier of ["medium", "high"]) {
  test(`the sheen layer's roughness is 0.15 by default, which keeps the sheen to the rims${tierTitle(
    tier
  )}`, async ({ page }) => {
    await show(page, "classic", LONE_FLAT);
    // (on a dark flat, where the sheen's white shows)
    await saveCopy(page, "classic", {
      player1flat: "#303438",
      player1special: "#303438",
    });
    await atTier(page, tier);
    const sheenRoughness = await page.evaluate(
      async () => (await window.app.$scene3d()).textures.SHEEN_ROUGHNESS
    );
    expect(sheenRoughness).toBe(0.15);
    const sheen = (value) => {
      const set = only("flat", { sheen: value });
      set.players[1].flatEdge = { sheen: value };
      return set;
    };
    await setMaterials(page, sheen(0.5));
    const programs = await programsOf(page);
    expect(await tuningDiff(page, {}, { sheenRoughness })).toEqual({
      count: 0,
      max: 0,
    });
    const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const at = async (values) => {
      await page.evaluate(
        (values) => window.__vm.BoardScene.scene.setTuning(values),
        values
      );
      try {
        return await read(page, ["top", "edge"]);
      } finally {
        await page.evaluate(() => window.__vm.BoardScene.scene.setTuning({}));
      }
    };
    const broad = await at({ sheenRoughness: 0.6 });
    const narrow = await at({});
    await setMaterials(page, sheen(0));
    const none = await at({});
    const lift = (shown, name) => lum(shown[name]) - lum(none[name]);
    const text = JSON.stringify({ broad, narrow, none });
    expect(lift(broad, "top"), text).toBeGreaterThan(2);
    expect(lift(narrow, "top"), text).toBeLessThan(0.5 * lift(broad, "top"));
    expect(lift(narrow, "edge"), text).toBeGreaterThan(2);
    expect(await programsOf(page)).toBe(programs);
  });
}

// (task 36) A material's Sheen draws half what it did (textures.js
// SHEEN_MAX), and the built-in themes' and texture looks' sheens were
// doubled with it: Discord (stone pieces and a plain frame, each with a
// little sheen) is drawn as it was, within a level, at Medium and High (Low
// has no sheen), at TILT by spotsOf's spots, as recorded before the change
// (bcf86ef8); and a flat's slanted edge at Sheen 1 lifts by half of what it
// did, in linear light (before: 0.0764 at Medium and High).
// Both recorded again (task 36 fix 2) at bcf86ef8 with the lamps' shadows
// off (shadowStrength 0): first recorded with them on, the edge, the wall's
// face and the capstone's side were darkened by the lamps' shadow taps
// reaching their own pieces (cap 31.34, edge 84.89 and 85.22, wall 91; the
// lift 0.0646 and 0.0639), which fix 1 removed (lights.js SHADOW_FOOT).
// With the shadows off, bcf86ef8 reads these values, and 4a6d45d2 reads
// them too with the shadows on or off, each to the hundredth: the sheen did
// not move (its lift 0.0391, half 0.0764 within 3%).
// Recorded again in task 47, when Discord took Craig's new materials
// (stone pieces without a border, a metal board, a plain frame in one
// piece): what it draws now, the same in two runs (before, at Medium: top
// 197.43, edge 85.78, wall 91.17, cap 32.84, frame 50,52,57; at High: top
// 196.79, edge 86.11, wall 91.83, cap 32.84, frame 50,52,57).
const DISCORD_BEFORE = {
  medium: {
    top: [199.79, 199.79, 199.79],
    edge: [87.89, 87.89, 87.89],
    wall: [92, 92, 92],
    cap: [31.84, 31.84, 31.84],
    frame: [49, 51, 55],
  },
  high: {
    top: [199.56, 199.56, 199.56],
    edge: [88, 88, 88],
    wall: [92, 92, 92],
    cap: [31.84, 31.84, 31.84],
    frame: [49, 51, 55],
  },
};
const SHEEN_1_BEFORE = { medium: 0.0764, high: 0.0764 };
for (const tier of ["medium", "high"]) {
  test(`a Sheen draws half what it did, and the built-in themes as they were${tierTitle(
    tier
  )}`, async ({ page }) => {
    await show(page, "discord");
    // (Cavity 0: this test measures the sheen, recorded before Discord's
    // stone took Cavity's default 0.5 in task 70; Cavity has its own
    // tests. Discord's own materials, with Everything's Cavity at an
    // explicit 0 for every part that sets none, shown as mine.)
    const discord = await page.evaluate(() =>
      JSON.parse(
        JSON.stringify(
          window.app.$store.getters["ui/theme"]("discord").materials
        )
      )
    );
    discord.all.cavity = 0;
    await setUI(page, "board3DMyMaterials", "always");
    await setMaterials(page, discord);
    await atTier(page, tier);
    const names = Object.keys(DISCORD_BEFORE[tier]);
    const shown = await read(page, names);
    for (const name of names) {
      expect(
        apart(shown[name], DISCORD_BEFORE[tier][name]),
        `${name}: ${shown[name]}, before ${DISCORD_BEFORE[tier][name]}`
      ).toBeLessThanOrEqual(1);
    }
    await show(page, "classic", LONE_FLAT);
    const lum = ([r, g, b]) =>
      0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
    const edgeAt = async (sheen) => {
      const set = emptyMaterialSet();
      set.players[1].flat = { sheen };
      await setMaterials(page, set);
      return lum((await read(page, ["edge"])).edge);
    };
    try {
      const lift = (await edgeAt(1)) - (await edgeAt(0));
      const half = SHEEN_1_BEFORE[tier] / 2;
      expect(
        Math.abs(lift - half),
        `lift ${lift.toFixed(4)}, half the old ${half.toFixed(4)}`
      ).toBeLessThanOrEqual(0.1 * half);
    } finally {
      await setMaterials(page, emptyMaterialSet());
    }
  });
}

// Lit edges as drawn now, each the brightest pixel across its rounded edge
// at every step (0.004 squares) along it: "left" and "right", the frame's
// outer bevel down its two sides (between its rounded corners), and, for
// each capstone on the board, "cap <square>", its top's rounded rim, all
// the way round. Each step's arc across the edge is walked in the room
// (the bevel's or the rim's quarter circle), projected, and read half a
// pixel apart. One frame is drawn for all of them.
const litEdges = (page) =>
  page.evaluate(async () => {
    const { camera, dimensions: d } = await window.app.$scene3d();
    const vm = window.__vm.BoardScene;
    const { scene, camera: cam, layout } = vm;
    const front = vm.front();
    const ratio = front.width / front.getBoundingClientRect().width;
    scene.readPixel(0, 0);
    const gl = vm.$el.getContext("webgl2");
    const W = gl.drawingBufferWidth;
    const H = gl.drawingBufferHeight;
    const data = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, data);
    // A pixel's luminance in levels, and in linear light (0 to 1)
    const lin = (v) =>
      v <= 10.31475 ? v / 3294.6 : Math.pow((v / 255 + 0.055) / 1.055, 2.4);
    const at = ([x, y]) => {
      x = Math.floor(x);
      y = Math.floor(y);
      if (x < 0 || y < 0 || x >= W || y >= H) return null;
      return ((H - 1 - y) * W + x) * 4;
    };
    const lum = (p) => {
      const i = at(p);
      if (i === null) return 0;
      return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    };
    const lumLinear = (p) => {
      const i = at(p);
      if (i === null) return 0;
      return (
        0.2126 * lin(data[i]) +
        0.7152 * lin(data[i + 1]) +
        0.0722 * lin(data[i + 2])
      );
    };
    const px = (p) => camera.project(cam, p).map((v) => v * ratio);
    // The brightest pixel on an arc (t from 0 to 1 to a point in the room),
    // and the mean of its pixels in linear light
    const brightest = (arc) => {
      let best = 0;
      let total = 0;
      let count = 0;
      let a = px(arc(0));
      for (let k = 1; k <= 24; k++) {
        const b = px(arc(k / 24));
        const n = Math.max(
          1,
          Math.ceil(2 * Math.hypot(b[0] - a[0], b[1] - a[1]))
        );
        for (let j = 0; j <= n; j++) {
          const t = j / n;
          const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
          best = Math.max(best, lum(p));
          total += lumLinear(p);
          count++;
        }
        a = b;
      }
      return [best, total / count];
    };
    // A line's brightest pixels, step by step, and its band's mean (every
    // arc's pixels, in linear light), in levels
    const edge = (steps) => {
      const mean = steps.reduce((sum, [, m]) => sum + m, 0) / steps.length;
      const level =
        mean <= 0.0031308
          ? mean * 12.92
          : 1.055 * Math.pow(mean, 1 / 2.4) - 0.055;
      return { line: steps.map(([best]) => best), mean: level * 255 };
    };
    const STEP = 0.004;
    const quarter = (t) => (t * Math.PI) / 2;
    const edges = {};
    const f = layout.frame;
    const corner = Math.min(
      d.FRAME_CORNER,
      (f.x1 - f.x0) / 2,
      (f.z1 - f.z0) / 2
    );
    const b = d.FRAME_BEVEL;
    const side = (x, out) => {
      const n = Math.floor((f.z1 - f.z0 - 2 * corner) / STEP);
      const line = [];
      for (let i = 0; i <= n; i++) {
        const z = f.z0 + corner + ((f.z1 - f.z0 - 2 * corner) * i) / n;
        line.push(
          brightest((t) => [
            x + out * b * Math.sin(quarter(t)),
            d.LIP - b * (1 - Math.cos(quarter(t))),
            z,
          ])
        );
      }
      return edge(line);
    };
    edges.left = side(f.x0, -1);
    edges.right = side(f.x1, 1);
    const R = d.CAP_DIAMETER / 2;
    const r = d.CAP_RADIUS;
    scene
      .snapshot()
      .pieces.filter((p) => p.square && p.kind === "cap")
      .forEach((p) => {
        const top = p.y + d.CAP_HEIGHT;
        const n = Math.floor((2 * Math.PI * R) / STEP);
        const line = [];
        for (let i = 0; i < n; i++) {
          const a = (2 * Math.PI * i) / n;
          line.push(
            brightest((t) => {
              const out = R - r + r * Math.sin(quarter(t));
              return [
                p.x + out * Math.cos(a),
                top - r * (1 - Math.cos(quarter(t))),
                p.z + out * Math.sin(a),
              ];
            })
          );
        }
        edges[`cap ${p.square}`] = edge(line);
      });
    return edges;
  });
// How much a lit edge's brightness jumps from step to step: the mean of
// how far each step lies from the middle of its two neighbours, in levels
// (a highlight's slow rise and fall along the edge counts for nothing; a
// broken, dashed line, bright on one pixel and dark on the next, much)
const jaggedness = (line) => {
  let sum = 0;
  for (let i = 1; i < line.length - 1; i++) {
    sum += Math.abs(line[i] - (line[i - 1] + line[i + 1]) / 2);
  }
  return sum / (line.length - 2);
};

// Specular antialiasing (task 38, textures.js SPECULAR_AA_*): a narrow
// highlight on a rounded edge is a continuous line, not a broken one, and
// no brighter or darker on the whole. At Medium and High (Low has no sheen
// or clearcoat, and its base lobe was already filtered by three.js), at
// TILT, on a dark frame (classic's, with a dark brown page: a frame as dark
// as Gioco's, where Craig saw it) with a clearcoat, and with a sheen, its
// two sides' outer bevels each jump by no more than CLEARCOAT_EDGE and
// SHEEN_EDGE levels a step; and on Aaron (sheen 0.2 on its wood pieces
// since task 70), its dark capstone's top rim jumps by no more than
// SHEEN_RIM in Craig's own far view (zoom 1, a flat and the capstone side
// by side mid-board: where he saw it) and close up (zoom 2.5). The sheen's
// bevels and the rims each keep their band's mean (every arc's pixels, in
// linear light) within BAND_SHIFT levels of SHEEN_BAND, its mean before
// the filter: the filter widens the sheen's lobe, and must not brighten
// it. Nothing is compiled for any of it.
//
// Jumps a step (Medium; High within a hundredth or two), before the filter
// (00f6cc9d) and with it, and, for the rims, with Aaron's sheen off (sheen
// 0, its own materials otherwise: what the rim's outline and diffuse
// shading leave, which no lobe filter touches):
//   clearcoat bevels   2.01, 1.56  ->  0.54, 0.43
//   sheen bevels       4.98, 4.07  ->  2.30, 2.02
//   rim, far view      2.30        ->  1.53        (sheen 0: 1.60)
//   rim, close up      1.44        ->  1.52        (sheen 0: 2.55)
// With the filter each rim is under its control: what is left is the
// outline and the diffuse shading, not the sheen. Close up the sheen never
// was what broke the rim (it hides the outline's steps a little, and the
// wider lobe a hundredth less), so that view only guards the rim; the far
// view is the one that tells the filter from none. Bands, before and with
// it: the bevels 67.6, 62.4 -> 67.7, 60.5; the rims 74.3, 74.9 -> 74.0,
// 74.3 (the old filter, the sheen's α² widened as GGX's, had the bevels at
// some 78 and 71).
const EDGE_POSITION =
  '[Size "6"]\n[TPS "x6/x6/x2,2C,x3/x3,2,x2/x,1S,x4/x6 1 5"]';
const FAR_POSITION = '[Size "6"]\n[TPS "x6/x6/x3,2,x2/x2,2C,x3/x6/x6 1 3"]';
const CLEARCOAT_EDGE = 0.8;
const SHEEN_EDGE = 2.5;
const SHEEN_RIM = 1.9;
const BAND_SHIFT = 4;
const SHEEN_BAND = {
  medium: { left: 67.63, right: 62.41, near: 74.28, far: 74.89 },
  high: { left: 67.53, right: 62.31, near: 74.26, far: 74.81 },
};
for (const tier of ["medium", "high"]) {
  test(`a narrow highlight on a rounded edge is a continuous line${tierTitle(
    tier
  )}`, async ({ page }) => {
    await show(page, "classic", EDGE_POSITION);
    await saveCopy(page, "classic", { secondary: "#3e322c" });
    await atTier(page, tier);
    const programs = await programsOf(page);
    const found = {};
    const bands = {};
    for (const [name, layer, most] of [
      ["clearcoat", { clearcoat: 1 }, CLEARCOAT_EDGE],
      ["sheen", { sheen: 1 }, SHEEN_EDGE],
    ]) {
      await setMaterials(
        page,
        only("frame", { texture: "none", roughness: 0.6, ...layer })
      );
      const edges = await litEdges(page);
      for (const way of ["left", "right"]) {
        found[`${name} ${way}`] = [jaggedness(edges[way].line), most];
        if (name === "sheen") {
          bands[way] = edges[way].mean;
        }
      }
    }
    await setMaterials(page, emptyMaterialSet());
    await themeMaterials(page, "aaron", true);
    await selectTheme(page, "aaron");
    const controls = {};
    for (const [view, position, zoom, cap] of [
      ["near", EDGE_POSITION, 2.5, "cap c4"],
      ["far", FAR_POSITION, 1, "cap c3"],
    ]) {
      await loadPTN(page, position);
      await setUI(page, "board3DZoom", zoom);
      await sceneAtRest(page);
      const rim = (await litEdges(page))[cap];
      found[`Aaron's capstone rim, ${view}`] = [
        jaggedness(rim.line),
        SHEEN_RIM,
      ];
      bands[view] = rim.mean;
      // (the control, for the message: Aaron's own materials, its sheen off)
      const off = await page.evaluate(() =>
        JSON.parse(
          JSON.stringify(
            window.app.$store.getters["ui/theme"]("aaron").materials
          )
        )
      );
      off.all.sheen = 0;
      await setUI(page, "board3DMyMaterials", "always");
      await setMaterials(page, off);
      controls[view] = jaggedness((await litEdges(page))[cap].line);
      await setUI(page, "board3DMyMaterials", "unset");
      await setMaterials(page, emptyMaterialSet());
    }
    const text = JSON.stringify({ found, bands, controls });
    for (const [name, [jag, most]] of Object.entries(found)) {
      expect(jag, `${name}: ${text}`).toBeLessThanOrEqual(most);
    }
    for (const [name, mean] of Object.entries(bands)) {
      expect(
        Math.abs(mean - SHEEN_BAND[tier][name]),
        `${name}'s band: ${text}`
      ).toBeLessThanOrEqual(BAND_SHIFT);
    }
    // (none of it compiled anything)
    expect(await programsOf(page)).toBe(programs);
  });
}

// A capstone's shade on the board measured as a flat's (contact.js
// CAP_SHADE, the panel's capBoardShade): at its default the frame is the
// frame with it set to 0; at 1, from straight above, the ring round the
// capstone is as it was within a hair (the capstone hides everything it
// changes, but for the chords of its outline's facets and the pixels its
// outline crosses), and from low down, under the chamfer at its foot, the
// board is darker
const LONE_CAP = '[Size "5"]\n[TPS "x5/x5/x2,1C,x2/x5/x5 1 3"]';
test("a capstone's board shade as a flat's is off by default, and from above changes only a hair", async ({
  page,
}) => {
  await show(page, "classic", LONE_CAP);
  const programs = await programsOf(page);
  expect(await tuningDiff(page, {}, { capBoardShade: 0 })).toEqual({
    count: 0,
    max: 0,
  });
  expect(
    (await page.evaluate(() => window.__vm.BoardScene.scene.tuning()))
      .capBoardShade
  ).toBe(0);
  await view(page, [0, 0]);
  await orthographic(page);
  const above = await tuningDiff(page, {}, { capBoardShade: 1 });
  // (measured: 157 pixels, by up to 2 levels, at 1600 x 1200: the chords
  // and the pixels the outline crosses)
  expect(above.max, JSON.stringify(above)).toBeLessThanOrEqual(3);
  expect(above.count, JSON.stringify(above)).toBeLessThan(400);
  await setUI(page, "perspective", 5);
  await setUI(page, "board3DZoom", 2.5);
  await view(page, [0, 1.45]);
  const low = await tuningDiff(page, {}, { capBoardShade: 1 });
  expect(low.count, JSON.stringify(low)).toBeGreaterThan(50);
  expect(low.max, JSON.stringify(low)).toBeGreaterThan(10);
  expect(await programsOf(page)).toBe(programs);
});

// D. Wood's Contrast (live, task 21): the shader takes Contrast v to colour
// variation woodContrastMax times v and light and dark woodShade times
// that (textures.js woodAmounts), by uniforms the tuning panel sets: at
// their defaults the frame is the frame with them given; 0 is flat
// whatever they are; at 1 each moves the wood, compiling nothing. And on
// a light, a dark and a saturated colour (fix 1): the pattern's spread
// rises by a clear share (a tenth) at every quarter of the slider (no
// plateau), woodContrastMax (1.5, 2.5, 3.3) sets how bold 1 is (each by
// more than 5%), and at every v the
// board's mean lies within the colour match's 6 levels of the colour (or
// no further than the old slider's top drew it: Noise 1 and Color
// Variation 1, which woodShade 1 and woodContrastMax 1 draw) and its late
// wood keeps the colour's hue (no hue flip).
const WOOD_COLOURS = { light: "#e8dcc0", dark: "#3b2c22", red: "#c0302a" };
test("wood's Contrast follows the panel's woodShade and woodContrastMax", async ({
  page,
}) => {
  test.setTimeout(600000);
  await show(page, "classic", LONE_FLAT);
  const tuned = await page.evaluate(() =>
    window.__vm.BoardScene.scene.tuning()
  );
  expect([tuned.woodShade, tuned.woodContrastMax]).toEqual([0.1, 2.5]);
  await setMaterials(page, allOf("wood", { pattern: 1 }));
  const programs = await programsOf(page);
  expect(
    await tuningDiff(page, {}, { woodShade: 0.1, woodContrastMax: 2.5 })
  ).toEqual({ count: 0, max: 0 });
  for (const values of [{ woodShade: 0.5 }, { woodContrastMax: 1 }]) {
    const moved = await tuningDiff(page, {}, values);
    expect(moved.count, JSON.stringify(values)).toBeGreaterThan(1000);
  }
  await setMaterials(page, allOf("wood", { pattern: 0 }));
  expect(
    await tuningDiff(page, {}, { woodShade: 1, woodContrastMax: 3 })
  ).toEqual({ count: 0, max: 0 });
  expect(await programsOf(page)).toBe(programs);

  await view(page, [0, 0]);
  await orthographic(page);
  // (b5's three squares round it, clear of the flat on d3)
  const { x, z } = (await snapshot(page)).squares.find((q) => q.coord === "b5");
  const spot = { x, y: 0, z, half: 0.9 };
  const found = [];
  for (const [name, colour] of Object.entries(WOOD_COLOURS)) {
    await saveCopy(page, "classic", { board1: colour, board2: colour });
    await setMaterials(page, emptyMaterialSet());
    const theme = meanOf((await pixelsAt(page, spot, 120)).pixels);
    const board = (pattern) => {
      const set = emptyMaterialSet();
      ["board", "board1", "board2"].forEach(
        (slot) =>
          (set[slot] = {
            ...textureDefaults("wood", "board"),
            uniqueness: 1,
            // (Cavity 0: this test measures the grain's colour;
            // Cavity has its own tests)
            cavity: 0,
            pattern,
          })
      );
      return set;
    };
    const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const drawn = async (pattern, values = {}) => {
      await setMaterials(page, board(pattern));
      await page.evaluate(
        (values) => window.__vm.BoardScene.scene.setTuning(values),
        values
      );
      try {
        const { pixels } = await pixelsAt(page, spot, 120);
        const lums = pixels.map(lum);
        const mean = lums.reduce((a, b) => a + b, 0) / lums.length;
        const late = pixels
          .slice()
          .sort((a, b) => lum(a) - lum(b))
          .slice(0, Math.floor(pixels.length / 5));
        return {
          drift: Math.max(
            ...[0, 1, 2].map((c) => Math.abs(meanOf(pixels)[c] - theme[c]))
          ),
          turn: turnBetween(hueOf(meanOf(late)), hueOf(theme)),
          sd: Math.sqrt(
            lums.reduce((a, b) => a + (b - mean) ** 2, 0) / lums.length
          ),
        };
      } finally {
        await page.evaluate(() => window.__vm.BoardScene.scene.setTuning({}));
      }
    };
    // (the pattern's own spread: less what the flat board's light gives
    // the patch, in quadrature)
    const flat = await drawn(0);
    const spread = (got) => Math.sqrt(Math.max(got.sd ** 2 - flat.sd ** 2, 0));
    const rise = [];
    for (const v of [0.25, 0.5, 0.75, 1]) {
      const got = await drawn(v);
      rise.push({ v, ...got, spread: spread(got) });
    }
    const tops = [];
    for (const woodContrastMax of [1.5, 3.3]) {
      tops.push(spread(await drawn(1, { woodContrastMax })));
    }
    found.push({
      name,
      rise,
      tops: [tops[0], rise[3].spread, tops[1]],
      old: await drawn(1, { woodShade: 1, woodContrastMax: 1 }),
    });
  }
  const label = JSON.stringify(found);
  for (const f of found) {
    // Every step of the slider bolder than the last, by a clear share
    for (let i = 1; i < f.rise.length; i++) {
      expect(f.rise[i].spread, `${f.name} ${label}`).toBeGreaterThan(
        1.1 * f.rise[i - 1].spread
      );
    }
    // woodContrastMax sets how bold 1 is
    expect(f.tops[1], `${f.name} ${label}`).toBeGreaterThan(1.05 * f.tops[0]);
    expect(f.tops[2], `${f.name} ${label}`).toBeGreaterThan(1.05 * f.tops[1]);
    for (const got of f.rise) {
      // The mean within the colour match's tolerance (or no further than
      // the old slider's top drew it), and the hue kept
      expect(got.drift, `${f.name} ${label}`).toBeLessThanOrEqual(
        Math.max(f.old.drift, 6)
      );
      expect(got.turn, `${f.name} ${label}`).toBeLessThanOrEqual(15);
    }
  }
});

// E. The sky light (textures.js SKY_LIGHT), a prototype: off (0) by
// default, where the frame is the frame with it set to 0; on, a Brushed
// Metal board seen from straight above reads lighter, toward its colour,
// while a matte top of another material moves by a hair, compiling nothing
test("the sky light is off by default, and on lifts a metal board toward its colour", async ({
  page,
}) => {
  await show(page, "classic", LONE_FLAT, [0, 0]);
  await orthographic(page);
  const set = emptyMaterialSet();
  set.all = { texture: "metal", pattern: 0 };
  set.players.sync = false;
  set.players[1].flat = { texture: "none" };
  await setMaterials(page, set);
  const programs = await programsOf(page);
  expect(await tuningDiff(page, {}, { skyLight: 0 })).toEqual({
    count: 0,
    max: 0,
  });
  const tuned = await page.evaluate(() =>
    window.__vm.BoardScene.scene.tuning()
  );
  expect([tuned.skyLight, tuned.skyFocus]).toEqual([0, 2]);
  const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const at = async (values) => {
    await page.evaluate(
      (values) => window.__vm.BoardScene.scene.setTuning(values),
      values
    );
    try {
      const { x, z } = (await snapshot(page)).squares.find(
        (q) => q.coord === "b5"
      );
      const [square] = await patches3D(page, [{ x, y: 0, z, half: 0.3 }]);
      const [top] = await patches3D(page, [await flatTop(page, "d3", 0.2)]);
      return { square: lum(square.mean), top: lum(top.mean) };
    } finally {
      await page.evaluate(() => window.__vm.BoardScene.scene.setTuning({}));
    }
  };
  const off = await at({});
  const on = await at({ skyLight: 0.35 });
  const text = JSON.stringify({ off, on });
  expect(on.square - off.square, text).toBeGreaterThan(10);
  expect(Math.abs(on.top - off.top), text).toBeLessThanOrEqual(3);
  expect(await programsOf(page)).toBe(programs);
});

// (task 35, C) A board of flats, each its own part of the pattern
const FULL_6 =
  '[Size "6"]\n[TPS "1,2,1,2,1,2/2,1,2,1,2,1/1,2,1,2,1,2/2,1,2,1,2,1/1,2,1,2,1,2/2,1,2,1,2,1 1 19"]';
// The lone specks on the flats' tops: pixels more than `apart` levels of
// luminance from the median of the ring round them (2 to 4 pixels out) and
// past every pixel of it by a third of that, with no more than `most` such
// within 2 pixels (so not a line or a vein), over each top clear of its
// rounded edge. [{ square, count, worst }]
const specksOn = async (page, apart = 18, most = 6) => {
  const tops = await page.evaluate(async () => {
    const { dimensions: d } = await window.app.$scene3d();
    const shot = window.__vm.BoardScene.scene.snapshot();
    return shot.pieces
      .filter((p) => p.square)
      .map((p) => ({
        x: p.x,
        y: p.y + d.FLAT_THICKNESS,
        z: p.z,
        half: d.FLAT_SIZE / 2 - d.FLAT_RADIUS - 0.02,
        grid: true,
        square: p.square,
      }));
  });
  const patches = await patches3D(page, tops);
  return patches.map(({ grid }, k) => {
    const rows = grid.length;
    const cols = grid[0].length;
    const off = grid.map((row) => row.map(() => 0));
    for (let r = 4; r < rows - 4; r++) {
      for (let c = 4; c < cols - 4; c++) {
        if (grid[r][c] === null) continue;
        const ring = [];
        for (let dr = -4; dr <= 4; dr++) {
          for (let dc = -4; dc <= 4; dc++) {
            const v = grid[r + dr][c + dc];
            if (Math.max(Math.abs(dr), Math.abs(dc)) >= 2 && v !== null) {
              ring.push(v);
            }
          }
        }
        if (ring.length < 40) continue;
        ring.sort((a, b) => a - b);
        // (and past every pixel of the ring: a line, a vein, runs through
        // it)
        const v = grid[r][c];
        const past = Math.max(ring[0] - v, v - ring[ring.length - 1]);
        if (past > apart / 3) off[r][c] = v - ring[ring.length >> 1];
      }
    }
    const flagged = (r, c) => Math.abs((off[r] || [])[c] || 0) > apart;
    let count = 0;
    let worst = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (!flagged(r, c)) continue;
        let near = 0;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            if (flagged(r + dr, c + dc)) near++;
          }
        }
        if (near <= most) {
          count++;
          if (Math.abs(off[r][c]) > Math.abs(worst)) worst = off[r][c];
        }
      }
    }
    return { square: tops[k].square, count, worst: Math.round(worst) };
  });
};
// The specks on a board of stone flats at Medium, by "relief light/
// uniqueness/bump" (and "/scale" where `scales` are given), for each of
// `uniquenesses`, `bumps` and `scales`, the relief light off and on.
// Leaves the tuning and zoom as they were.
const stoneSpecks = async (page, uniquenesses, bumps, scales = [null]) => {
  await show(page, "classic", FULL_6, [0, 0]);
  await atTier(page, "medium");
  await setUI(page, "board3DZoom", 1.2);
  const found = {};
  try {
    for (const relief of [0, 1]) {
      await page.evaluate(
        (relief) =>
          window.__vm.BoardScene.scene.setTuning({ reliefLight: relief }),
        relief
      );
      for (const uniqueness of uniquenesses) {
        for (const bump of bumps) {
          for (const scale of scales) {
            await setMaterials(
              page,
              allOf("stone", {
                uniqueness,
                bump,
                ...(scale === null ? {} : { scale }),
              })
            );
            const specks = (await specksOn(page)).filter((s) => s.count);
            if (specks.length) {
              const key = `${relief}/${uniqueness}/${bump}`;
              found[scale === null ? key : `${key}/${scale}`] = specks;
            }
          }
        }
      }
    }
  } finally {
    await page.evaluate(() => window.__vm.BoardScene.scene.setTuning({}));
    await setUI(page, "board3DZoom", 1);
  }
  return found;
};

// (task 35, C) Stone's tops showed lone dots, dark pits and bright
// points, unlike the veining round them, plainest under the relief light.
// A vein finer than a pixel (a tight bend, a small loop) had a crest as
// steep as a wide one's over a fraction of a pixel, which tilted that one
// pixel steeply. No lone specks on any of 36 stone tops, at Uniqueness
// 0.25 and 0.5, Bump 0.5, the relief light off and on.
test("stone's tops show no lone specks", async ({ page }) => {
  test.setTimeout(300000);
  expect(await stoneSpecks(page, [0.25, 0.5], [0.5])).toEqual({});
});

// (task 36, C) Far out in the pattern (Uniqueness 0.75 and 1, a part's
// offset the widest) a few lone specks were left, up to 200 levels off:
// stone's noise hashed a lattice corner from a float product of the
// corner's place, in the hundreds there, and the pixel's half-pixel steps
// (the fine bump) could hash one corner a little apart, which the hash
// turns into any value. Hashed from the corner's place in whole numbers
// (textures.js texHashCorner), the same within rounding everywhere. No lone
// specks at any Uniqueness, at Scale 0.5 to 1, Bump 0.5, the relief light
// off and on; and at Bump 1 and down to Scale 0.25, where the relief light
// shows the stone's own fine relief as dots the size of a pixel (the
// detector counts them: 9 to 150 a board, 20 to 71 levels), none as far
// off as those were (75 levels; 94 to 208 before).
test("stone's tops show no lone specks far out in the pattern, at any Scale", async ({
  page,
}) => {
  test.setTimeout(600000);
  expect(
    await stoneSpecks(page, [0.25, 0.5, 0.75, 1], [0.5], [0.5, 0.75, 1])
  ).toEqual({});
  const strong = await stoneSpecks(
    page,
    [0.25, 0.5, 0.75, 1],
    [1],
    [0.25, 0.5]
  );
  const worst = Object.values(strong)
    .flat()
    .reduce((most, { worst }) => Math.max(most, Math.abs(worst)), 0);
  expect(worst, JSON.stringify(strong)).toBeLessThanOrEqual(75);
});

// (task 48) Stone's fine speckle (textures.js surfaceAt) has relief only
// where a pixel spans little enough of it, faded in by the pixel's
// footprint: by pixels a square, not by the zoom itself. It faded in over
// one doubling of magnification (here about 200 to 400 pixels a square) at
// a weight that, once on, took over the slope the relief light shades, so
// that past a zoom the tops turned suddenly darker and pitted. A white flat
// and a black flat, each alone in the middle of a 3 × 3 board (the panel
// and the moves off, so that the zoom keeps it in view), a fixed patch of
// its top (0.24 square across, round its middle), at about 150 to 1200
// pixels a square (RELIEF_STEPS, on a 2500 × 1875 page at Medium, pixel
// ratio 1: zoom 0.5 to 3; below zoom 0.5's, the page made as much smaller
// at zoom 0.5, its view the same, so that the first step is clear of where
// the relief starts to fade in, about 200, and the test sees it if that
// moved): between two steps the patch's luminance spread
// (SD) changes by no more than RELIEF_STEP_SD of itself and its 5th
// percentile by no more than RELIEF_STEP_P5 levels, and from the widest
// step to the closest its SD grows by no more than RELIEF_RISE times; and
// from the first step to the second, up to the onset, by no more than
// RELIEF_ONSET_SD of itself (measured: up to 0.081, at Bump 1; with the
// onset moved a doubling coarser, as a probe, 0.139 and 0.107).
// Before (speckle relief 0.4, over one doubling), on the GPU, from 200: a
// step's SD changed by up to 0.24 (Bump 0.5) and 0.66 (Bump 1) of itself,
// its 5th percentile by up to 3.7 and 11.1 levels, and the SD rose 1.65 to
// 1.95 times (Bump 0.5) and 2.05 to 2.6 (Bump 1). After (0.125, over two
// doublings), from 150 (143 measured): up to 0.05 and 0.09, 0.8 and 1.0
// levels, 1.17 to 1.21 and 1.33 to 1.39 times.
const LONE_3 = (color) => `[Size "3"]\n[TPS "x3/x,${color},x/x3 1 3"]`;
const RELIEF_PAGE = { width: 2500, height: 1875 };
const RELIEF_STEPS = [150, 200, 260, 330, 420, 540, 690, 900, 1200];
const RELIEF_STEP_SD = 0.15;
const RELIEF_STEP_P5 = 2;
const RELIEF_RISE = 1.45;
const RELIEF_ONSET_SD = 0.1;
// The patch on the top of each player's flat with the material set `set`,
// at each of `steps`' pixels a square, as near as the zoom's range
// goes, and below it on a page as much smaller: [{ pixels, zoom, 1: { sd,
// p5 }, 2: { sd, p5 } }], by player. Needs RELIEF_PAGE and the panel and
// moves off; leaves the zoom at 1 and the page RELIEF_PAGE.
const reliefSweep = async (page, set, steps = RELIEF_STEPS) => {
  const perSquare = () =>
    page.evaluate(async () => {
      const { camera } = await window.app.$scene3d();
      const { scene, camera: cam } = window.__vm.BoardScene;
      const front = window.__vm.BoardScene.front();
      const ratio = front.width / front.getBoundingClientRect().width;
      const shot = scene.snapshot();
      const at = (coord) => {
        const { x, z } = shot.squares.find((q) => q.coord === coord);
        return camera.project(cam, [x, 0, z]);
      };
      const [a, b] = [at("b2"), at("c2")];
      return Math.hypot(a[0] - b[0], a[1] - b[1]) * ratio;
    });
  const top = () =>
    page.evaluate(async () => {
      const { dimensions: d } = await window.app.$scene3d();
      const p = window.__vm.BoardScene.scene
        .snapshot()
        .pieces.find((p) => p.square === "b2");
      return { x: p.x, y: p.y + d.FLAT_THICKNESS, z: p.z, half: 0.12 };
    });
  const found = steps.map(() => ({}));
  try {
    for (const color of [1, 2]) {
      await loadPTN(page, LONE_3(color));
      await setMaterials(page, set);
      await page.setViewportSize(RELIEF_PAGE);
      await setUI(page, "board3DZoom", 1);
      await sceneAtRest(page);
      const atOne = await perSquare();
      for (const [i, wanted] of steps.entries()) {
        const zoom = Math.min(3, Math.max(0.5, wanted / atOne));
        const scale = Math.min(1, wanted / (zoom * atOne));
        await page.setViewportSize({
          width: Math.round(RELIEF_PAGE.width * scale),
          height: Math.round(RELIEF_PAGE.height * scale),
        });
        await setUI(page, "board3DZoom", zoom);
        await sceneAtRest(page);
        const [patch] = await patches3D(page, [
          { ...(await top()), grid: true },
        ]);
        const values = patch.grid
          .flat()
          .filter((v) => v !== null)
          .sort((a, b) => a - b);
        found[i].pixels = Math.round(await perSquare());
        found[i].zoom = Number(zoom.toFixed(3));
        found[i][color] = {
          sd: Number(patch.sd.toFixed(2)),
          p5: Number(values[Math.floor(0.05 * values.length)].toFixed(1)),
        };
      }
    }
  } finally {
    await page.setViewportSize(RELIEF_PAGE);
    await setUI(page, "board3DZoom", 1);
  }
  return found;
};
// How a sweep's patches change: the most a step changes the SD (as a
// share) and the 5th percentile (in levels, and as a share of the SD), the
// first step's change of the SD (as a share), and the closest step's SD
// over the widest's, by player
const reliefChanges = (sweep) =>
  Object.fromEntries(
    [1, 2].map((color) => {
      let sd = 0;
      let p5 = 0;
      let p5Share = 0;
      for (let i = 1; i < sweep.length; i++) {
        const [a, b] = [sweep[i - 1][color], sweep[i][color]];
        sd = Math.max(sd, Math.abs(b.sd / a.sd - 1));
        p5 = Math.max(p5, Math.abs(b.p5 - a.p5));
        p5Share = Math.max(p5Share, Math.abs(b.p5 - a.p5) / a.sd);
      }
      const first = Math.abs(sweep[1][color].sd / sweep[0][color].sd - 1);
      const rise = sweep[sweep.length - 1][color].sd / sweep[0][color].sd;
      return [color, { sd, p5, p5Share, first, rise }];
    })
  );
// Each sweep's changes within the bars, its steps spanning the range; with
// `p5Share`, a step's 5th percentile within that share of the patch's SD
// instead of RELIEF_STEP_P5 levels
const expectSteady = (found, { p5Share = null, from = 150 } = {}) => {
  const text = JSON.stringify(found);
  for (const { changes, sweep } of Object.values(found)) {
    expect(sweep[0].pixels, text).toBeLessThanOrEqual(from + 10);
    expect(sweep[sweep.length - 1].pixels, text).toBeGreaterThanOrEqual(1180);
    for (const color of [1, 2]) {
      expect(changes[color].sd, text).toBeLessThanOrEqual(RELIEF_STEP_SD);
      if (p5Share === null) {
        expect(changes[color].p5, text).toBeLessThanOrEqual(RELIEF_STEP_P5);
      } else {
        expect(changes[color].p5Share, text).toBeLessThanOrEqual(p5Share);
      }
      expect(changes[color].rise, text).toBeLessThanOrEqual(RELIEF_RISE);
    }
  }
};
// Sweeps the camera in with each of `sets` ({ name: set }), at `steps`'
// pixels a square, on RELIEF_PAGE with the panel and moves off (put back
// after)
const reliefSweeps = async (page, sets, steps = RELIEF_STEPS) => {
  const showPTN = await page.evaluate(() => window.app.$store.state.ui.showPTN);
  await page.setViewportSize(RELIEF_PAGE);
  await setUI(page, "unplayedPieces", false);
  await setUI(page, "showPTN", false);
  const found = {};
  try {
    await show(page, "classic", LONE_3(1));
    for (const [name, set] of Object.entries(sets)) {
      const sweep = await reliefSweep(page, set, steps);
      found[name] = { changes: reliefChanges(sweep), sweep };
    }
  } finally {
    await setUI(page, "showPTN", showPTN);
  }
  if (process.env.RELIEF_LOG) console.log("RELIEF " + JSON.stringify(found));
  return found;
};
test("stone's relief keeps its look as the camera closes in", async ({
  page,
}) => {
  test.setTimeout(600000);
  const found = await reliefSweeps(page, {
    "Bump 0.5": allOf("stone", { bump: 0.5 }),
    "Bump 1": allOf("stone", { bump: 1 }),
  });
  expectSteady(found);
  // Up to the onset, still nearly flat
  const text = JSON.stringify(found);
  for (const { changes } of Object.values(found)) {
    for (const color of [1, 2]) {
      expect(changes[color].first, text).toBeLessThanOrEqual(RELIEF_ONSET_SD);
    }
  }
});

// (task 40) Wood's Cavity (the material's `cavity`, wood's alone): the
// colour darkened in the relief's low places and lifted on its high ones,
// by Bump (textures.js TEXTURE_FRAGMENT), its mean kept. A wood board at
// Bump 0.5, a wood frame and wood pieces, shadows off: the board's Cavity 1
// against 0 moves a square's mean colour by less than a level while its
// spread of light and dark rises CAVITY_RISE times or more (measured on the
// GPU: the mean 0.1 level, the SD 13.4 to 31.4, 2.35 times), and leaves the
// frame's and a flat's pixels as they were; at Bump 0, Cavity 1 changes no
// pixel. Each change compiles nothing.
const CAVITY_RISE = 2;
const woodCavity = (board, rest = {}) => {
  const set = emptyMaterialSet();
  const at = (group, fields) => ({
    ...DEFAULTS[group],
    texture: "wood",
    ...fields,
  });
  set.board = at("board", board);
  set.panel = at("panel", rest);
  set.frame = at("frame", rest);
  ["flat", "cap"].forEach((slot) => (set.players[1][slot] = at("piece", rest)));
  return set;
};
// The whole frame as drawn now, its pixels' levels
const wholeFrame = (page) =>
  page.evaluate(() => {
    const { scene, $el } = window.__vm.BoardScene;
    const gl = $el.getContext("webgl2");
    scene.readPixel(0, 0);
    const data = new Uint8Array(
      gl.drawingBufferWidth * gl.drawingBufferHeight * 4
    );
    gl.readPixels(
      0,
      0,
      gl.drawingBufferWidth,
      gl.drawingBufferHeight,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      data
    );
    return Array.from(data);
  });
const framesDiffer = (a, b) => {
  let count = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) count++;
  }
  return count;
};
test("wood's Cavity darkens the relief's low places by Bump, its mean kept, its part alone", async ({
  page,
}) => {
  await show(page, "classic");
  await page.evaluate(() =>
    window.__vm.BoardScene.scene.setTuning({ shadowStrength: 0 })
  );
  try {
    const programs = await programsOf(page);
    const read = async (board) => {
      await setMaterials(page, woodCavity(board));
      const spots = await spotsOf(page);
      const [square, frame, top] = await patches3D(page, [
        { ...spots.b5, half: 0.4 },
        { ...spots.frame, grid: true },
        { ...spots.top, grid: true },
      ]);
      return { square, frame: frame.grid, top: top.grid };
    };
    const off = await read({ bump: 0.5, cavity: 0 });
    const on = await read({ bump: 0.5, cavity: 1 });
    const text = JSON.stringify({
      off: { mean: off.square.mean, sd: off.square.sd },
      on: { mean: on.square.mean, sd: on.square.sd },
    });
    expect(apart(on.square.mean, off.square.mean), text).toBeLessThan(1);
    expect(on.square.sd, text).toBeGreaterThan(CAVITY_RISE * off.square.sd);
    // (another wood part, at its own Cavity of 0, as it was)
    expect(on.frame, "frame").toEqual(off.frame);
    expect(on.top, "flat").toEqual(off.top);
    // At Bump 0, nothing
    await setMaterials(page, woodCavity({ bump: 0, cavity: 0 }));
    const flat = await wholeFrame(page);
    await setMaterials(page, woodCavity({ bump: 0, cavity: 1 }));
    expect(framesDiffer(flat, await wholeFrame(page))).toBe(0);
    expect(await programsOf(page)).toBe(programs);
  } finally {
    await page.evaluate(() => window.__vm.BoardScene.scene.setTuning({}));
  }
});

// (task 40, with task 48) Cavity scales with Bump times the height less its
// mean, so whatever fades into wood's height as the camera closes in fades
// into its Cavity too: wood's flats at Bump 0.5, Cavity 0, 0.5 and 1, swept
// in as stone's are (reliefSweeps), within the same bars but the 5th
// percentile's: wood's spread is three to ten times stone's (an SD of 10 to
// 42 levels), and its 5th percentile is held to a fifth of the SD
// (RELIEF_WOOD_P5), not 2 levels. Wood's height fades in octave by octave
// with the footprint (texFbm2), and Cavity with it. Measured on the GPU: a
// step's SD by up to 0.03 of itself, its 5th percentile by up to 6 levels
// (0.15 of the SD, at Cavity 1, the first step), the SD rising 1.03 to
// 1.09 times from 200 to 1200 pixels a square. From 200 only: below it
// wood's own height is still fading in (at 143 pixels a square, Cavity 1's
// white 5th percentile 17 levels, 0.46 of the SD, above 199's), as it was
// before task 40's Cavity, at Cavity 0 too (2.7 levels); stone's first
// step, below 200, is there to see stone's onset.
const RELIEF_WOOD_P5 = 0.2;
const RELIEF_WOOD_STEPS = RELIEF_STEPS.filter((pixels) => pixels >= 200);
test("wood's relief and Cavity keep their look as the camera closes in", async ({
  page,
}) => {
  test.setTimeout(900000);
  expectSteady(
    await reliefSweeps(
      page,
      Object.fromEntries(
        [0, 0.5, 1].map((cavity) => [
          `Cavity ${cavity}`,
          allOf("wood", { bump: 0.5, cavity }),
        ])
      ),
      RELIEF_WOOD_STEPS
    ),
    { p5Share: RELIEF_WOOD_P5, from: 200 }
  );
});

// (task 44) Show My Materials (ui.board3DMyMaterials) decides where my
// materials show. On a theme without materials: "unset" (the default)
// shows mine, "never" none (every part Painted, the picture with no
// materials at all), "always" mine. On a theme with its own: its own, but
// "always", mine. A see-through piece colour is glass in each.
test("Show My Materials: mine, none, or mine over the theme's", async ({
  page,
}) => {
  // (the board's as the scene draws it; the flats' as the store gives
  // them to the scene)
  const textures = async () => {
    const { looks } = await snapshot(page);
    const flat = await page.evaluate(
      () => window.app.$store.getters["ui/materials"].pieces[1].flat.texture
    );
    return { board1: looks.surfaces.board1.texture, flat };
  };
  try {
    await show(page, "classic", POSITION, [0, 0]);
    // The picture with no materials at all
    await setMaterials(page, emptyMaterialSet());
    await sceneAtRest(page);
    const plain = await wholeFrame(page);
    await setMaterials(page, allOf("wood"));
    // If Theme Has None: mine, wood
    expect(await textures()).toEqual({ board1: "wood", flat: "wood" });
    // Never: none, the same picture as with no materials
    await setUI(page, "board3DMyMaterials", "never");
    await sceneAtRest(page);
    expect(await textures()).toEqual({ board1: "none", flat: "none" });
    expect(framesDiffer(plain, await wholeFrame(page))).toBe(0);
    // Always: mine
    await setUI(page, "board3DMyMaterials", "always");
    await sceneAtRest(page);
    expect(await textures()).toEqual({ board1: "wood", flat: "wood" });

    // A theme with its own stone: its own, but with Always
    await saveCopy(
      page,
      "classic",
      {},
      { materials: { ...emptyMaterialSet(), all: { texture: "stone" } } }
    );
    expect(await textures()).toEqual({ board1: "wood", flat: "wood" });
    for (const setting of ["never", "unset"]) {
      await setUI(page, "board3DMyMaterials", setting);
      await sceneAtRest(page);
      expect(await textures(), setting).toEqual({
        board1: "stone",
        flat: "stone",
      });
    }

    // A see-through piece colour is glass, whatever shows: Bubbletron has
    // no materials, and a see-through flat colour
    await selectTheme(page, "bubbletron");
    for (const setting of ["never", "unset", "always"]) {
      await setUI(page, "board3DMyMaterials", setting);
      await sceneAtRest(page);
      const { looks } = await snapshot(page);
      expect(looks.pieces[1].flat.glass.face, setting).toBe(true);
    }
  } finally {
    await setUI(page, "board3DMyMaterials", "unset");
  }
});
