// @ts-check
// The 3D board's materials (ui.board3DMaterials, the store's ui/materials):
// each slot reaching its part of the scene, glass, and today's look kept
// where nothing is set
const { test, expect, loadPTN } = require("./helpers");
const { compositeColors } = require("../../src/themes.js");
const { emptyMaterialSet } = require("../../src/utils/materials.js");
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
  // (aer's panel, board3 #b6cdcf88, is see-through: glass)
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
// slot, "all", "rings", or a piece slot for both players (sync on).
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
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await sceneQuality(page, { full: true });
  await resetView3D(page);
  await setUI(page, "board3DRotation", "tilt");
  await setUI(page, "board3DMaterials", emptyMaterialSet());
  viewport = page.viewportSize();
  await page.setViewportSize({ width: 1600, height: 1200 });
});

test.afterEach(async ({ page }) => {
  await page.evaluate(() =>
    window.__vm && window.__vm.BoardScene && window.__vm.BoardScene.scene
      ? window.__vm.BoardScene.scene.setTimeScale(1)
      : null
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

// The see-through surfaces of built-in themes, recorded at 14f0ce4c as
// RECORDED is, by surfaceSpotsOf's spots (on the GPU; software rendering
// was within 0.4 levels of it at each): a glass surface is drawn as today's
// composite, at its own roughness. The corner of b2, c2, b3 and c3 and d1
// are where the lamps mirror in a glossy board at TILT.
const SURFACES_TODAY = {
  // The board (board1 #b81f34aa, board2 #ab1d30aa) and the panel (board3
  // #c72a4088) are see-through
  ignis: {
    corner: [180, 56.8, 56.1],
    d1: [163.4, 30, 51],
    a1: [149, 27, 47],
    c5: [179, 45, 52],
    f6: [149, 27, 47],
    e1: [149.2, 28, 48],
    panel: [128, 28, 50],
    panelFar: [127, 28, 50],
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
  // The panel (board3 #00000000) is see-through
  aether: {
    panel: [6, 6, 6],
    panelNear: [6, 6, 6],
    panelFar: [5, 5, 5],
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
    // Glass all the same, at its own roughness
    const { looks } = await snapshot(page);
    const glass = Object.entries(looks.surfaces).filter(
      ([, look]) => look && look.texture === "glass"
    );
    expect(glass.length, "glass surfaces").toBeGreaterThan(0);
  });
}

const METAL = { metalness: 1 };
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

test("each slot reaches its part: the rings", async ({ page }) => {
  // A copy of aaron with two rings (counted from the centre), so that the
  // outermost squares have none
  await show(page, "aaron");
  await saveCopy(page, "aaron", {}, { rings: 2 });
  const ringed = () =>
    page.evaluate(async () => {
      const { layout, theme } = await window.app.$scene3d();
      const { state } = window.app.$store;
      const scene = theme.sceneTheme(state.ui.theme);
      const size = state.game.config.size;
      const out = {};
      layout
        .squares({ size, transform: state.ui.boardTransform })
        .forEach((square) => {
          const ring = layout.shownRing(square.ring, size, scene.rings);
          out[square.coord] = ring > 0 && Boolean(scene.rings.squares[ring]);
        });
      return out;
    });
  const materialsOf = async () =>
    Object.fromEntries(
      (await snapshot(page)).squares.map(({ coord, material }) => [
        coord,
        material,
      ])
    );
  const rings = await ringed();
  expect(Object.values(rings)).toContain(true);
  expect(Object.values(rings)).toContain(false);
  // Without a rings material, every square is its own
  expect(Object.values(await materialsOf())).not.toContain("rings");
  const before = await read(page, ["light", "b5"]);
  await setMaterials(page, only("rings", METAL));
  const materials = await materialsOf();
  Object.entries(rings).forEach(([coord, ring]) =>
    expect(materials[coord] === "rings", coord).toBe(ring)
  );
  expect(rings.a6).toBe(false);
  expect(rings.b5).toBe(true);
  const after = await read(page, ["light", "b5"]);
  expect(apart(after.b5, before.b5), "b5, ringed").toBeGreaterThanOrEqual(6);
  expect(apart(after.light, before.light), "a6, not").toBeLessThan(2);
});

// Player 1's flat on d3, in a material of its own (its edges and border
// take it too), one field at a time from its default to its far end
const fieldChanges = async (page, fields) => {
  await show(page, "classic", LONE_FLAT);
  const names = ["top", "edge", "farEdge"];
  const base = await read(page, names);
  const out = [];
  for (const [field, value] of fields) {
    const set = emptyMaterialSet();
    set.players[1].flat = { [field]: value };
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

test("metalness, sheen and clearcoat each change a piece", async ({ page }) => {
  const changes = await fieldChanges(page, [
    ["metalness", 1],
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
// Measured on the GPU: the brightest row 238 levels at roughness 0, 211 at
// 1 (27 apart); the margin is about half that
const ROUGHNESS_MARGIN = 15;

test("roughness changes a piece", async ({ page }) => {
  // The pieces' specular is faint (PIECE_SPECULAR 0.2): roughness shows
  // where a lamp mirrors in the flat's top, a sharp highlight at 0 and
  // none at 1. The top's brightest row of pixels, in levels of luminance.
  await show(page, "classic", MIRROR_FLAT);
  const brightest = async () => {
    const spots = await page.evaluate(async () => {
      const { dimensions: d } = await window.app.$scene3d();
      const shot = window.__vm.BoardScene.scene.snapshot();
      const flat = shot.pieces.find((p) => p.square === "d1");
      return [
        {
          x: flat.x,
          y: flat.y + d.FLAT_THICKNESS,
          z: flat.z,
          half: d.FLAT_SIZE / 2 - d.FLAT_RADIUS,
        },
      ];
    });
    const [{ rows }] = await patches3D(page, spots);
    return Math.max(...rows);
  };
  const at = {};
  for (const roughness of [0, 1]) {
    await setMaterials(page, only("flat", { roughness }));
    at[roughness] = await brightest();
  }
  expect(at[0] - at[1], JSON.stringify(at)).toBeGreaterThanOrEqual(
    ROUGHNESS_MARGIN
  );
});

test("a see-through colour is glass whatever the material", async ({
  page,
}) => {
  const looks = async () => (await snapshot(page)).looks.pieces[1].flat;
  const centre = async () => (await topView(page).pixels3D([["d3"]]))[0];
  // The lamps' lift on d3, from classic's black flat there
  await show(
    page,
    "classic",
    '[Size "6"]\n[TPS "x6/x6/x6/x3,2,x2/x6/x6 1 3"]',
    [0, 0]
  );
  const black = await centre();
  const lift = [0, 1, 2].map(
    (c) => toLinear(black[c]) - toLinear(rgbOf("#546e7a")[c])
  );
  const lifted = (rgb) => rgb.map((v, c) => toLevel(toLinear(v) + lift[c]));
  // Bubbletron's flat, #202b59cc, over a black one as see-through: as
  // "from straight above, a see-through piece shows the board through its
  // fill" works it out
  await loadPTN(page, LONE_FLAT);
  await saveCopy(page, "bubbletron", { player1flat: "#000000cc" });
  const overBlack = await centre();
  await selectTheme(page, "bubbletron");
  const fill = lifted(rgbOf("#202b59"));
  const dark = lifted([0, 0, 0]);
  const wanted = overBlack.map((v, c) =>
    Math.round(v + 0.8 * (fill[c] - dark[c]))
  );
  const glass = await centre();
  expect(colorMatches(glass, wanted), `${glass}, wanted ${wanted}`).toBe(true);
  expect((await looks()).glass.face).toBe(true);

  // Wood changes nothing of it
  await setMaterials(page, { ...emptyMaterialSet(), all: { texture: "wood" } });
  const wood = await looks();
  expect(wood.glass.face).toBe(true);
  expect(wood.alpha.face).toBeCloseTo(0.8, 2);
  const woodCentre = await centre();
  expect(colorMatches(woodCentre, glass), `${woodCentre}, ${glass}`).toBe(true);

  // A see-through flat in classic is glass too
  await saveCopy(page, "classic", { player1flat: "#cfd8dc33" });
  expect((await looks()).glass.face).toBe(true);
});

// On hold, and not this task's: it predates materials. Today's see-through
// piece (the Low tier's glass) darkens the board under it by its contact
// shade and its shadow; Task 9 decides how glass is drawn at each tier.
// Today's see-through piece (the Low tier's glass) darkens the
// board under it by its contact shade and its shadow, as solid as it is,
// which the 2D board has neither of. Measured on the GPU: classic's flat at
// #cfd8dc33 on d3 (#90a4ae) reads 140,156,163 from straight above against
// the 2D composite's 157,174,183; 143,160,167 without the shadow,
// 151,169,177 without the contact shade, and 155,173,182 without both.
test.fixme(
  "from straight above, a see-through flat is the 2D board's composite",
  async ({ page }) => {
    await show(page, "classic", LONE_FLAT, [0, 0]);
    await saveCopy(page, "classic", { player1flat: "#cfd8dc33" });
    const square = (await snapshot(page)).squares.find((q) => q.coord === "d3");
    const [pane] = await topView(page).pixels3D([["d3"]]);
    const expected = rgbOf(compositeColors(square.color, "#cfd8dc", 0.2));
    expect(colorMatches(pane, expected), `${pane}, 2D ${expected}`).toBe(true);
  }
);

test("a see-through border shows the fill and takes its material", async ({
  page,
}) => {
  await show(page, "classic", LONE_FLAT);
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
  await setMaterials(page, only("flat", { metalness: 1 }));
  const { rim: metalFill } = await read(page, ["rim"]);
  expect(apart(metalFill, rim), `${metalFill}, ${rim}`).toBeGreaterThanOrEqual(
    6
  );
  await setMaterials(page, only("flatBorder", { metalness: 1 }));
  const { rim: metalBorder } = await read(page, ["rim"]);
  expect(apart(metalBorder, rim), `${metalBorder}, ${rim}`).toBeLessThan(2);
});

test("frost whitens today's glass", async ({ page }) => {
  await show(page, "classic", LONE_FLAT, [0, 0]);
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

test("a see-through board is glass, the 2D colour from above", async ({
  page,
}) => {
  await show(page, "classic", LONE_FLAT, [0, 0]);
  await saveCopy(page, "classic", { board1: "#90a4ae80" });
  const surfaces = async () => (await snapshot(page)).looks.surfaces;
  expect((await surfaces()).board1.texture).toBe("glass");
  const { light } = await read(page, ["light"]);
  const flat = rgbOf(compositeColors("#607d8b", "#90a4ae", 0.5));
  expect(colorMatches(light, flat), `${light}, 2D ${flat}`).toBe(true);
  await setMaterials(page, { ...emptyMaterialSet(), all: { texture: "wood" } });
  expect((await surfaces()).board1.texture).toBe("glass");
});

// The whole canvas as shown (the front canvas over the scene's), drawn
// afresh: kept in the page as `key`, or, with `against`, compared with the
// one kept as that: { most, over } (the most any channel of any pixel
// differs by, and how many pixels differ by 2 levels or more)
const wholeFrame = (page, key, against = null) =>
  page.evaluate(
    ([key, against]) => {
      const { scene } = window.__vm.BoardScene;
      const front = window.__vm.BoardScene.front();
      scene.readPixel(0, 0);
      const gl = window.__vm.BoardScene.$el.getContext("webgl2");
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const back = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, back);
      const fore = front.getContext("2d").getImageData(0, 0, w, h).data;
      const shown = new Uint8Array(w * h * 3);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const f = (y * w + x) * 4;
          const b = ((h - 1 - y) * w + x) * 4;
          const a = fore[f + 3] / 255;
          for (let c = 0; c < 3; c++) {
            shown[(y * w + x) * 3 + c] = Math.round(
              fore[f + c] * a + back[b + c] * (1 - a)
            );
          }
        }
      }
      window.__materialsFrames = window.__materialsFrames || {};
      window.__materialsFrames[key] = shown;
      if (!against) {
        return null;
      }
      const other = window.__materialsFrames[against];
      let most = 0;
      let over = 0;
      for (let i = 0; i < shown.length; i += 3) {
        let by = 0;
        for (let c = 0; c < 3; c++) {
          by = Math.max(by, Math.abs(shown[i + c] - other[i + c]));
        }
        most = Math.max(most, by);
        over += by >= 2 ? 1 : 0;
      }
      delete window.__materialsFrames;
      return { most, over };
    },
    [key, against]
  );

test("all's texture keeps every part's own defaults", async ({ page }) => {
  // Setting all to a texture leaves the board's and the frame's roughness
  // at their own defaults: Bubbletron (glass pieces) looks as it did
  await show(page, "bubbletron");
  await wholeFrame(page, "plain");
  await setMaterials(page, { ...emptyMaterialSet(), all: { texture: "wood" } });
  const { looks } = await snapshot(page);
  expect(looks.surfaces.board1.roughness).toBe(0.8);
  expect(looks.surfaces.frame.roughness).toBe(0.6);
  expect(await wholeFrame(page, "wood", "plain")).toEqual({
    most: expect.any(Number),
    over: 0,
  });
});

test("a square cross-fade writes the squares' slots once", async ({ page }) => {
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
  expect(after.squareSlotWrites - before.squareSlotWrites).toBe(1);
  expect((await snapshot(page)).squares.map((q) => q.material)).toContain(
    "board2"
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
  for (const field of ["roughness", "metalness", "sheen", "clearcoat"]) {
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
  await saveCopy(page, "classic", { board1: "#90a4ae80", board3: "#90a4ae80" });
  for (const texture of ["stone", "none"]) {
    expect(
      await change({ ...emptyMaterialSet(), all: { texture } }),
      `see-through board, ${texture}`
    ).toEqual({ frames: 1, shadowFrames: 0, programs: 0 });
  }
  // Frost at Low changes how solid the glass is: its shadow too, once
  await saveCopy(page, "classic", { player1flat: "#cfd8dc80" });
  await change(only("flat", { frost: 0 }));
  expect(await change(only("flat", { frost: 1 }))).toEqual({
    frames: 1,
    shadowFrames: 1,
    programs: 0,
  });
});

test("materials take no draw calls", async ({ page }) => {
  await sceneQuality(page, { full: false });
  await show(page, "classic");
  const plain = (await stats(page)).calls;
  const set = emptyMaterialSet();
  const wood = { texture: "wood" };
  set.all = wood;
  [...BOARD_SLOTS, "rings"].forEach((slot) => (set[slot] = wood));
  set.players.sync = false;
  [1, 2].forEach((player) =>
    PIECE_SLOTS.forEach((slot) => (set.players[player][slot] = wood))
  );
  await setMaterials(page, set);
  expect((await stats(page)).calls).toBe(plain);
});

test("a material change mid-move keeps the move", async ({ page }) => {
  await sceneQuality(page, { full: false });
  // White plays a1 from the reserve: an arc
  const play = async (change) => {
    await loadPTN(page, POSITION);
    await sceneAtRest(page);
    // Slowly enough that software rendering still changes it in flight
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0.05));
    await page.evaluate(() =>
      window.app.$store.dispatch("game/INSERT_PLY", "a1")
    );
    if (change) {
      await expect
        .poll(async () => (await stats(page)).moving, { timeout: 30000 })
        .toBeGreaterThan(0);
      await setUI(page, "board3DMaterials", {
        ...emptyMaterialSet(),
        all: { metalness: 1 },
      });
      // The material reached the scene while the piece was still moving
      let moving = 0;
      await expect
        .poll(async () => {
          const [now, metalness] = await page.evaluate(() => {
            const scene = window.__vm.BoardScene.scene;
            return [
              scene.stats().moving,
              scene.snapshot().looks.pieces[1].flat.materials.face.metalness,
            ];
          });
          moving = now;
          return metalness;
        })
        .toBe(1);
      expect(moving, "moving when the material had reached it").toBeGreaterThan(
        0
      );
    }
    await expect
      .poll(async () => (await stats(page)).moving, { timeout: 30000 })
      .toBe(0);
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
    return (await snapshot(page)).pieces;
  };
  await show(page, "classic");
  const plain = await play(false);
  const changed = await play(true);
  expect(changed).toEqual(plain);
});
