// @ts-check
const { compressToEncodedURIComponent: compress } = require("lz-string");
const { devices } = require("@playwright/test");
const { test, expect, openApp, loadPTN } = require("./helpers");
const { compositeColors } = require("../../src/themes.js");
const { resolveMaterials } = require("../../src/utils/materials.js");
const { QUALITY } = require("../../src/utils/quality.js");
const {
  setUI,
  sceneQuality,
  CHEAP_SCENE,
  expectFullQuality,
  resetView3D,
  useWebGLArgs,
  hasWebGL,
  choose,
  find,
  showing,
  channelMatches,
  colorMatches,
  rgbOf,
  toLinear,
  toLevel,
  sceneAtRest,
  firstFrameDrawn,
  topView,
  holdWhen,
  shadeFrames,
  contactJumps,
  rendererKind,
} = require("./scene-helpers");

useWebGLArgs(test);

// Software rendering can take seconds to draw a frame, and tests here run in
// parallel, so no test may count on finishing within the default 30 s
test.describe.configure({ timeout: 180000 });

const sceneRequests = (page) =>
  page.evaluate(
    () =>
      performance
        .getEntriesByType("resource")
        .filter((entry) => /scene3d/.test(entry.name)).length
  );

// The tests that measure the scene's shadows or exact levels, and see it as
// the app draws it; the others see it drawn cheaply (sceneQuality)
const FULL_QUALITY = [
  "a piece's shadow falls on the marks on the board",
  "the table is close to the page's background",
  "the frame's lip hides the marks behind it at a low angle",
  "from straight above, a ringed board is the 2D board's colours",
  "from straight above, every square is the theme's colour",
  "from straight above, a highlighted square is the 2D board's colour",
  "from straight above, a see-through piece shows the board through its fill",
  "from straight above, an opaque flat's top is its colour",
  "from straight above, an opaque capstone's top is its colour",
  "from straight above, a see-through flat's centre is the 2D board's pixel",
  "softness 0 brings back the lamp's lift",
];

test("a top view's colour match allows only the sheen near black", () => {
  // Near black, the sheen's few levels pass; more than that doesn't
  expect(channelMatches(7, 0)).toBe(true);
  expect(channelMatches(0, 7)).toBe(true);
  // 9 levels from black is the most (0.0027 linear); 10 (0.0030) is past it
  expect(channelMatches(0, 9)).toBe(true);
  expect(channelMatches(9, 0)).toBe(true);
  expect(channelMatches(0, 10)).toBe(false);
  expect(channelMatches(10, 0)).toBe(false);
  expect(channelMatches(0, 12)).toBe(false);
  expect(channelMatches(12, 0)).toBe(false);
  expect(channelMatches(30, 0)).toBe(false);
  expect(channelMatches(0, 30)).toBe(false);
  // Only when both are near black
  expect(channelMatches(40, 10)).toBe(false);
  expect(channelMatches(10, 40)).toBe(false);
  // Elsewhere, 6 levels and no more
  expect(channelMatches(106, 100)).toBe(true);
  expect(channelMatches(107, 100)).toBe(false);
  expect(channelMatches(100, 107)).toBe(false);
  expect(colorMatches([7, 88, 106], [0, 88, 107])).toBe(true);
  expect(colorMatches([7, 88, 114], [0, 88, 107])).toBe(false);
});

// The page is shared by the worker's tests: each starts from the view a
// fresh app has, whatever ran before it
test.beforeEach(async ({ page }) => {
  await sceneQuality(page, { full: FULL_QUALITY.includes(test.info().title) });
  await resetView3D(page);
  // These tests tilt the board with boardRotation: Tilt, not the default
  // Turntable
  await setUI(page, "board3DRotation", "tilt");
});

test.afterEach(async ({ page }) => {
  await setUI(page, "board3D", false);
  await setUI(page, "board25D", false);
});

test("the scene's code isn't fetched until it's asked for", async ({
  page,
}) => {
  await setUI(page, "board3D", false);
  await openApp(page, { timeout: 120000 }); // a fresh document, in 2D
  expect(await sceneRequests(page)).toBe(0);
  expect(
    await page.evaluate(
      async () => (await window.app.$scene3d()).THREE_REVISION
    )
  ).toBe("187");
  expect(await sceneRequests(page)).toBeGreaterThan(0);
});

// Run in a page before it loads, so that no WebGL context can be made there
const blockWebGL = () => {
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    return /webgl/.test(type) ? null : getContext.call(this, type, ...rest);
  };
};
// Draws at Quality tier `tier`, chosen as the setting is, once nothing is
// being compiled (resetView3D sets it back)
const pinTier = async (page, tier) => {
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

// The softness that blurs the shadows at Low as 6.5 does at Medium: Low's
// key map is 512 against tiers.js's SOFTNESS_SIZE 1024, so applyTier halves
// the softness there; twice 6.5, but no more than lights.js's
// SHADOW_RADIUS_MAX (12), a blur of 6
const AT_LOW_65 = Math.min(6.5 * (1024 / 512), 12);

// Builds a scene on a canvas of its own, 800 x 500, showing the current game
// from above and a little tilted. Leaves it at window.__scene with what was
// given to it, for the test to probe. Its shadow maps are small (256), unless
// `shadowSize` says otherwise; in the `theme` named (classic by default),
// with Buried Pieces `buried` ("full" by default), multisampled unless
// `antialias` is false.
const buildScene = (page, options = {}) =>
  page.evaluate(async (options) => {
    const {
      shadowSize = 256,
      theme = "classic",
      buried = "full",
      antialias,
      quality,
    } = options;
    const s = await window.app.$scene3d();
    const { state, getters } = window.app.$store;
    const canvas = document.createElement("canvas");
    canvas.style.cssText =
      "position:fixed;left:0;top:0;width:800px;height:500px;z-index:9999";
    document.body.appendChild(canvas);
    const scene = s.createScene(canvas, {
      pixelRatio: 1,
      shadowSize,
      ...(antialias === undefined ? {} : { antialias }),
      // (the Quality tier: Medium unless given; "low" for today's
      // see-through pieces, which Medium and High draw as glass)
      ...(quality === undefined ? {} : { quality }),
    });
    if (!scene) return false;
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
    // `perspective` 0 gives the orthographic camera; `rotation` a tilt, or
    // a view as cssMatrix takes it ({ rotation, scale, x, y })
    const camera = (rotation, perspective = 1200) =>
      s.camera.cameraFor({
        matrix: s.camera.cssMatrix(
          Array.isArray(rotation) ? { rotation } : rotation
        ),
        metrics,
        layout,
        perspective,
      });
    const pieces = () =>
      s.layout.pieceTransforms({
        pieces: state.game.board.pieces,
        config: state.game.config,
        transform: [0, 0],
        showUnplayed: true,
        buried,
      });
    scene.setSize(800, 500);
    scene.setLayout(layout);
    scene.setTheme(s.theme.sceneTheme(getters["ui/theme"](theme)));
    scene.setSquares(s.layout.squares({ size: 6, transform: [0, 0] }));
    scene.setPieces(pieces(), state.game.config.pieceCounts);
    scene.setCamera(camera([0, 0.3]));
    window.__scene = {
      scene,
      canvas,
      camera,
      pieces,
      project: (rotation, p, perspective) =>
        s.camera.project(camera(rotation, perspective), p),
    };
    return true;
  }, options);
const dropScene = (page) =>
  page.evaluate(() => {
    if (!window.__scene) return;
    window.__scene.scene.dispose();
    window.__scene.canvas.remove();
    window.__scene = null;
  });
const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
// classic with another board style and a board2 far from board1
const styled = (page, boardStyle) =>
  page.evaluate(async (boardStyle) => {
    const classic = window.app.$store.getters["ui/theme"]("classic");
    return {
      ...classic,
      id: "styled",
      boardStyle,
      boardChecker: false,
      colors: { ...classic.colors, board2: "#263238" },
    };
  }, boardStyle);

test("without WebGL there is no scene, and no error", async ({ page }) => {
  const fresh = await page.context().newPage();
  const errors = [];
  fresh.on("pageerror", (error) => errors.push(error.message));
  await fresh.addInitScript(blockWebGL);
  await openApp(fresh, { timeout: 120000 });
  expect(
    await fresh.evaluate(async () => {
      const { createScene } = await window.app.$scene3d();
      return createScene(document.createElement("canvas"));
    })
  ).toBe(null);
  expect(errors.filter((message) => !/Game not found/.test(message))).toEqual(
    []
  );
  await fresh.close();
});

test("a position is drawn in the theme's colors", async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  // After the swap a1 is black's and f6 white's; then white's b1, black's e6
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b1 e6');
  expect(await buildScene(page)).toBe(true);
  const at = (point) =>
    page.evaluate((point) => {
      const { scene, project } = window.__scene;
      return scene.readPixel(...project([0, 0.3], point));
    }, point);
  // Each piece against the bare square beside it, on the side nearer the
  // lamp, where the light is the same and no shadow falls
  const whiteFlat = luminance(await at([-1.5, 0.19, 2.5])); // on top of b1
  const byWhite = luminance(await at([-0.5, 0, 2.5])); // c1
  const blackFlat = luminance(await at([1.5, 0.19, -2.5])); // on top of e6
  const byBlack = luminance(await at([0.5, 0, -2.5])); // d6
  const table = luminance(await at([-3.9, -0.25, 3.4])); // beyond the frame
  expect(whiteFlat).toBeGreaterThan(byWhite + 10);
  expect(byBlack).toBeGreaterThan(blackFlat + 10);
  expect(byWhite).toBeGreaterThan(table + 10);
  await dropScene(page);
});

test("a piece whose material's border is None draws none", async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  // White's flat on b1
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b1 e6');
  expect(await buildScene(page)).toBe(true);
  // Close up on b1, orthographic, seen at 45°: the rounded edges along the
  // top and the bottom of its face toward the viewer, each across the middle
  // of the rim (half the rim's width in from the outline in plan), and the
  // middle of that face, where there is no rim
  const read = () =>
    page.evaluate(async () => {
      const s = await window.app.$scene3d();
      const { scene } = window.__scene;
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
      const make = (x, y) =>
        s.camera.cameraFor({
          matrix: s.camera.cssMatrix({ rotation: [0, 1.5], scale: 8, x, y }),
          metrics,
          layout,
          perspective: 0,
        });
      const centre = [-1.5, 0.09, 2.5];
      const at = s.camera.project(make(0, 0), centre);
      const cam = make(400 - at[0], 250 - at[1]);
      scene.setCamera(cam);
      const d = 0.013 / 2;
      // How far the rounded edge is from the top (or the base) there
      const drop = 0.05 - Math.sqrt(0.05 ** 2 - (0.05 - d) ** 2);
      const points = {
        top: [-1.5, 0.1875 - drop, 2.75 - d],
        bottom: [-1.5, drop, 2.75 - d],
        side: [-1.5, 0.1875 / 2, 2.75],
      };
      const out = {};
      for (const [name, p] of Object.entries(points)) {
        out[name] = scene.readPixel(...s.camera.project(cam, p));
      }
      return out;
    });
  // classic, or with no border at all: none wide
  const theme = (bare) =>
    page.evaluate(async (bare) => {
      const s = await window.app.$scene3d();
      const classic = window.app.$store.getters["ui/theme"]("classic");
      const vars = { ...classic.vars };
      if (bare) vars["piece-border-width"] = 0;
      window.__scene.scene.setTheme(s.theme.sceneTheme({ ...classic, vars }));
    }, bare);
  // Every piece's material's border Ring, or None
  const borders = (on) =>
    page.evaluate(
      (resolved) => window.__scene.scene.setMaterials(resolved),
      resolveMaterials({ all: { border: on ? "ring" : "none" } })
    );
  try {
    await theme(false);
    const on = await read();
    const before = await page.evaluate(() => window.__scene.scene.stats());
    await borders(false);
    const after = await page.evaluate(() => window.__scene.scene.stats());
    const off = await read();
    // The faces as they are without a rim: a border that isn't there
    await borders(true);
    await theme(true);
    const bare = await read();
    for (const face of ["top", "bottom", "side"]) {
      // On: the border's colour on the rounded edges, none mid-face
      if (face === "side") {
        on[face].forEach((v, i) =>
          expect(Math.abs(v - bare[face][i]), `on ${i}`).toBeLessThanOrEqual(3)
        );
      } else {
        expect(
          luminance(bare[face]) - luminance(on[face]),
          face
        ).toBeGreaterThan(20);
      }
      // Off: the face's own colour, flat on its top and bottom and special
      // on its side
      off[face].forEach((v, i) =>
        expect(Math.abs(v - bare[face][i]), `${face} ${i}`).toBeLessThanOrEqual(
          3
        )
      );
    }
    // Turning them off is a frame, not new shadows
    expect(after.shadowFrames).toBe(before.shadowFrames);
  } finally {
    await dropScene(page);
  }
});

test("a piece's border is where 2D draws it, and a wall's is a flat's", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  // A wide-border theme. White's flat on a1, wall on c1, capstone on e1.
  // From straight above, the flat's and the capstone's borders are 2D's; a
  // wall, a flat stood on edge, has a flat's border on its broad faces.
  await setUI(page, "themeID", "paper");
  try {
    await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/1,x,1S,x,1C,x 2 2"]');
    // 2D's border, from its CSS, in squares: a stone is half a square wide.
    // The browser draws a border a whole number of pixels wide, so its width
    // comes from the rule (Piece.vue's --stroke-width), not from the box.
    const css = await page.evaluate(() => {
      const stone = document.querySelector(
        ".stone.p1:not(.S):not(.C):not(.ring):not(.immovable)"
      );
      const style = getComputedStyle(stone);
      const size = stone.getBoundingClientRect().width;
      const em = parseFloat(style.fontSize);
      const width = parseFloat(style.getPropertyValue("--piece-border-width"));
      const radius = style.borderTopLeftRadius;
      return {
        border: ((width * 0.013 * em) / size) * 0.5,
        radius: /%$/.test(radius)
          ? (parseFloat(radius) / 100) * 0.5
          : (parseFloat(radius) / size) * 0.5,
      };
    });
    // paper's 2 * 0.013, and 10% of the stone
    expect(css.border).toBeCloseTo(0.026, 3);
    expect(css.radius).toBeCloseTo(0.05, 3);
    expect(await buildScene(page)).toBe(true);
    // Just inside and just outside the inner outline of 2D's border: within
    // a pixel of a 600 px board (a square about 85 px)
    const near = 0.008;
    const inner = 0.25 - css.border;
    // Its corners have CSS's radius, the outer one less the border's width,
    // and cross the diagonal this far from the centre
    const corner =
      inner * Math.SQRT2 -
      Math.max(0, css.radius - css.border) * (Math.SQRT2 - 1);
    const diagonal = [Math.SQRT1_2, 0, -Math.SQRT1_2];
    // A wall is a flat stood on its edge: seen face on, its broad face has
    // the border a flat has from above. Player 1's wall runs along x = z
    // (WALL_YAW); its broad faces face along x = -z (seen from the -x side,
    // away from the reserve), and its middle is a quarter of a square up.
    const wall = [-0.5, 0.25, 2.5];
    const along = [Math.SQRT1_2, 0, Math.SQRT1_2];
    const up = [0, 1, 0];
    const slant = [0.5, Math.SQRT1_2, 0.5];
    const facing = [-Math.SQRT1_2, Math.SQRT1_2];
    // [name, view (null: straight above; else the horizontal normal the
    // camera looks back along), centre, direction, distance of 2D's inner
    // outline from the centre]
    const probes = [
      ["flat side", null, [-2.5, 0.2, 2.5], [1, 0, 0], inner],
      ["flat corner", null, [-2.5, 0.2, 2.5], diagonal, corner],
      ["capstone side", null, [1.5, 0.6, 2.5], [1, 0, 0], inner],
      ["wall face's end", facing, wall, along, inner],
      ["wall face's top", facing, wall, up, inner],
      ["wall face's corner", facing, wall, slant, corner],
    ];
    // Points with no border: the middle of the wall's broad face, and of a
    // flat's narrow side, seen face on
    const plain = [
      ["wall face's middle", facing, wall],
      ["flat's narrow side", [0, 1], [-2.5, 0.1875 / 2, 2.75]],
    ];
    const read = () =>
      page.evaluate(
        ([probes, plain, near]) => {
          const { scene } = window.__scene;
          return window.app.$scene3d().then((lib) => {
            const metrics = {
              space: { width: 800, height: 500 },
              origin: { x: 400, y: 250 },
              width: 465,
              height: 395.2,
              cols: [0, 360, 105],
              rows: [0, 35.2, 360, 0, 0],
              em: 15.75,
            };
            const layout = lib.layout.boardLayout(metrics, { size: 6 });
            // Orthographic, 600 px a square: straight above, or level,
            // looking back along a horizontal normal at `centre`
            const camera = (view, centre) => {
              if (!view) {
                const make = (x, y) =>
                  lib.camera.cameraFor({
                    matrix: lib.camera.cssMatrix({
                      rotation: [0, 0],
                      scale: 10,
                      x,
                      y,
                    }),
                    metrics,
                    layout,
                    perspective: 0,
                  });
                const at = lib.camera.project(make(0, 0), centre);
                return make(400 - at[0], 250 - at[1]);
              }
              const [nx, nz] = view;
              const turn = Math.atan2(nx, nz);
              return {
                position: [centre[0] + nx * 10, centre[1], centre[2] + nz * 10],
                quaternion: [0, Math.sin(turn / 2), 0, Math.cos(turn / 2)],
                orthographic: true,
                fov: 0,
                aspect: 800 / 500,
                halfHeight: 250 / 600,
                near: 1,
                far: 30,
                width: 800,
                height: 500,
              };
            };
            const out = {};
            for (const [name, view, c, u, t] of probes) {
              const cam = camera(view, c);
              scene.setCamera(cam);
              const pixel = (t) =>
                scene.readPixel(
                  ...lib.camera.project(
                    cam,
                    c.map((v, i) => v + u[i] * t)
                  )
                );
              out[name] = { border: pixel(t + near), face: pixel(t - near) };
            }
            for (const [name, view, c] of plain) {
              const cam = camera(view, c);
              scene.setCamera(cam);
              out[name] = scene.readPixel(...lib.camera.project(cam, c));
            }
            return out;
          });
        },
        [probes, plain, near]
      );
    // paper with `changes` to its colors, or with no border at all: none
    // wide
    const theme = (changes, bare = false) =>
      page.evaluate(
        async ([changes, bare]) => {
          const s = await window.app.$scene3d();
          const paper = window.app.$store.getters["ui/theme"]("paper");
          const colors = { ...paper.colors, ...changes };
          const vars = { ...paper.vars };
          if (bare) vars["piece-border-width"] = 0;
          window.__scene.scene.setTheme(
            s.theme.sceneTheme({ ...paper, colors, vars })
          );
        },
        [changes, bare]
      );
    await theme({});
    const on = await read();
    // The same with a border that isn't there
    await theme({}, true);
    const bare = await read();
    // And with a red wall color: the narrow faces' color
    await theme({ player1special: "#ff0000" });
    const red = await read();
    // And with a red border round a blue flat and wall; and with that border
    // see-through: laid over the piece's own fill, as 2D's outline band is
    // drawn over the stone's fill
    await theme({
      player1flat: "#0000ff",
      player1special: "#0000ff",
      player1border: "#ff0000",
    });
    const tinted = await read();
    await theme({
      player1flat: "#0000ff",
      player1special: "#0000ff",
      player1border: "#ff000080",
    });
    const glassy = await read();
    for (const [name] of plain) {
      on[name].forEach((v, i) =>
        expect(Math.abs(v - bare[name][i]), `${name} ${i}`).toBeLessThanOrEqual(
          4
        )
      );
    }
    // The wall's broad face is the flat color, its narrow sides the wall's
    const [r, g] = red["flat's narrow side"];
    expect(r - g, "flat's narrow side in the wall color").toBeGreaterThan(60);
    const [wr, wg] = red["wall face's middle"];
    expect(Math.abs(wr - wg), "wall face in the flat color").toBeLessThan(10);
    // Each piece's border in its border color, the flat's and the wall's,
    // and the face inside it the piece's
    for (const name of [
      "flat side",
      "flat corner",
      "wall face's end",
      "wall face's top",
    ]) {
      const [r, , b] = tinted[name].border;
      expect(r - b, `${name}: the border`).toBeGreaterThan(30);
      const [fr, , fb] = tinted[name].face;
      expect(fb - fr, `${name}: the face`).toBeGreaterThan(30);
    }
    // Seen from above, the see-through border is half red over the blue
    // flat: red and blue alike, where the opaque border is red
    for (const name of ["flat side", "flat corner"]) {
      const [r, , b] = glassy[name].border;
      const [tr, , tb] = tinted[name].border;
      expect(
        Math.abs(r - b),
        `${name}: the see-through border ${glassy[name].border}`
      ).toBeLessThan(0.25 * (tr - tb));
      expect(b - tb, `${name}: the fill under the border`).toBeGreaterThan(30);
    }
    for (const [name] of probes) {
      // Just outside the inner outline, the border; just inside, the face
      expect(
        luminance(bare[name].border) - luminance(on[name].border),
        `${name}: border`
      ).toBeGreaterThan(40);
      on[name].face.forEach((v, i) =>
        expect(
          Math.abs(v - bare[name].face[i]),
          `${name}: face ${i}`
        ).toBeLessThanOrEqual(4)
      );
    }
  } finally {
    await dropScene(page);
    await setUI(page, "themeID", "classic");
  }
});

test("Edge borders every edge of a flat, and from above is Ring; a capstone draws Ring", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  // White's flat on a1, wall on c1, capstone on e1, as above
  await setUI(page, "themeID", "paper");
  try {
    await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/1,x,1S,x,1C,x 2 2"]');
    expect(await buildScene(page)).toBe(true);
    // The tuning's edgeBand by default (materials.js EDGE_BAND), and the one
    // the probes below are at: at the default, the band at width 1 is under
    // a pixel even at 600 px a square, too thin to probe inside it
    const DEFAULT_BAND = 0.05;
    const PROBED = 0.35;
    // The band Edge adds at a theme's border width and the tuning's
    // edgeBand (`factor`, PROBED unless given): `e` on a narrow
    // face from where a rounding meets it, no more than a third of the
    // flat's narrow face (0.0875 between its roundings); and at a narrow
    // face's ends, as wide from the outline as the long edges' border shows
    // seen face on (`s`: the ring's part of the rounding, then `e`)
    const band = (width, factor = PROBED) => {
      const w = 0.013 * width;
      const e = Math.min(factor * w, 0.0875 / 3);
      const t = 1 - Math.min(w / 0.05, 1);
      return { e, s: 0.05 * Math.sqrt(1 - t * t) + e };
    };
    // How far past a band's inner edge the edge's own colour is probed
    const gap = 0.006;
    // How far in from its inner edge a band fades: RIM_SOFT (materials.js),
    // 1.5 px at 600 px a square. The probes that reach toward it stay clear.
    const fade = 1.5 / 600;
    // The wall's broad faces face along x = -z, so across its thickness
    const across = [-Math.SQRT1_2, 0, Math.SQRT1_2];
    const wallTop = [-0.5, 0.5, 2.5];
    const side = 0.1875 / 2;
    // [name, view (null: straight above; else the horizontal normal the
    // camera looks back along), point, in the band]: on a flat's narrow face
    // toward +z, seen face on, in the band along its top and bottom and at
    // its ends, just past each, and its middle; on the wall's narrow top,
    // seen from above, likewise along its long edge; on the capstone's
    // side, below its top's rounding, and its middle (its band up from its
    // base, Ring's too, is behind the frame seen level)
    const probesFor = ({ e, s }) => {
      const top = 0.1875 - 0.05;
      const wallIn = (d) => wallTop.map((v, i) => v + across[i] * d);
      return [
        ["flat side's top", [0, 1], [-2.5, top - (e - fade) / 2, 2.75], true],
        ["flat side under its top", [0, 1], [-2.5, top - e - gap, 2.75], false],
        ["flat side's bottom", [0, 1], [-2.5, 0.05 + e / 2, 2.75], true],
        [
          "flat side over its bottom",
          [0, 1],
          [-2.5, 0.05 + e + gap, 2.75],
          false,
        ],
        ["flat side's left end", [0, 1], [-2.75 + s / 2, side, 2.75], true],
        [
          "flat side in from its left end",
          [0, 1],
          [-2.75 + s + gap, side, 2.75],
          false,
        ],
        ["flat side's right end", [0, 1], [-2.25 - s / 2, side, 2.75], true],
        [
          "flat side in from its right end",
          [0, 1],
          [-2.25 - s - gap, side, 2.75],
          false,
        ],
        ["flat side's middle", [0, 1], [-2.5, side, 2.75], false],
        ["wall top's edge", null, wallIn(side - 0.05 - (e - fade) / 2), true],
        [
          "wall top in from its edge",
          null,
          wallIn(side - 0.05 - e - gap),
          false,
        ],
        ["wall top's middle", null, wallTop, false],
        // (a capstone has no Edge: a material that says Edge draws Ring
        // there, no band on its side)
        ["capstone side's top", [0, 1], [1.5, 0.45 - e / 2, 2.75], false],
        [
          "capstone side under its top",
          [0, 1],
          [1.5, 0.45 - e - gap, 2.75],
          false,
        ],
        ["capstone side's middle", [0, 1], [1.5, 0.25, 2.75], false],
      ];
    };
    // Every piece's material's border `mode`
    const view = (mode, probes, { edgeBand, above = false } = {}) =>
      page.evaluate(
        async ([probes, resolved, edgeBand, above]) => {
          const lib = await window.app.$scene3d();
          const { scene } = window.__scene;
          scene.setMaterials(resolved);
          scene.setTuning(edgeBand ? { edgeBand } : {});
          const metrics = {
            space: { width: 800, height: 500 },
            origin: { x: 400, y: 250 },
            width: 465,
            height: 395.2,
            cols: [0, 360, 105],
            rows: [0, 35.2, 360, 0, 0],
            em: 15.75,
          };
          const layout = lib.layout.boardLayout(metrics, { size: 6 });
          // Orthographic, 600 px a square
          const camera = (view, centre) => {
            if (!view) {
              const make = (x, y) =>
                lib.camera.cameraFor({
                  matrix: lib.camera.cssMatrix({
                    rotation: [0, 0],
                    scale: 10,
                    x,
                    y,
                  }),
                  metrics,
                  layout,
                  perspective: 0,
                });
              const at = lib.camera.project(make(0, 0), centre);
              return make(400 - at[0], 250 - at[1]);
            }
            const [nx, nz] = view;
            const turn = Math.atan2(nx, nz);
            return {
              position: [centre[0] + nx * 10, centre[1], centre[2] + nz * 10],
              quaternion: [0, Math.sin(turn / 2), 0, Math.cos(turn / 2)],
              orthographic: true,
              fov: 0,
              aspect: 800 / 500,
              halfHeight: 250 / 600,
              near: 1,
              far: 30,
              width: 800,
              height: 500,
            };
          };
          const points = {};
          for (const [name, view, p] of probes) {
            const cam = camera(view, p);
            scene.setCamera(cam);
            points[name] = scene.readPixel(...lib.camera.project(cam, p));
          }
          // From straight above, the flat and the capstone whole (each 300
          // px across, on a 340 px square)
          const seen = {};
          if (above) {
            for (const [name, centre] of [
              ["flat", [-2.5, 0.1875, 2.5]],
              ["capstone", [1.5, 0.5, 2.5]],
            ]) {
              const cam = camera(null, centre);
              scene.setCamera(cam);
              const [x, y] = lib.camera.project(cam, centre);
              seen[name] = scene
                .readPixels(Math.round(x) - 170, Math.round(y) - 170, 340, 340)
                .flatMap(([r, g, b]) => [r, g, b]);
            }
          }
          scene.setTuning({});
          return { points, above: seen };
        },
        [
          probes,
          resolveMaterials({ all: { border: mode } }),
          edgeBand || null,
          above,
        ]
      );
    // A blue piece with a red border `width` wide (the theme's
    // piece-border-width): where the border is, and isn't
    const theme = (width) =>
      page.evaluate(async (width) => {
        const s = await window.app.$scene3d();
        const paper = window.app.$store.getters["ui/theme"]("paper");
        const colors = {
          ...paper.colors,
          player1flat: "#0000ff",
          player1special: "#0000ff",
          player1border: "#ff0000",
        };
        const vars = { ...paper.vars, "piece-border-width": width };
        window.__scene.scene.setTheme(
          s.theme.sceneTheme({ ...paper, colors, vars })
        );
      }, width);
    const red = ([r, , b]) => r - b > 30;
    const blue = ([r, , b]) => b - r > 30;
    // Edge: a thin border along every edge, the edge's own colour between,
    // at every border width the theme editor offers; Ring: only round the
    // broad faces, out of sight of these; None: no border anywhere
    for (const width of [1, 2, 3, 4]) {
      await theme(width);
      const probes = probesFor(band(width));
      const edge = await view("edge", probes, { edgeBand: PROBED });
      const ring = await view("ring", probes, { edgeBand: PROBED });
      const none = await view("none", probes, { edgeBand: PROBED });
      for (const [name, , , inEdge] of probes) {
        const at = `width ${width}, ${name}`;
        expect(
          red(edge.points[name]),
          `edge, ${at}: ${edge.points[name]}`
        ).toBe(inEdge);
        expect(
          blue(edge.points[name]),
          `edge, ${at}: ${edge.points[name]}`
        ).toBe(!inEdge);
        expect(
          blue(ring.points[name]),
          `ring, ${at}: ${ring.points[name]}`
        ).toBe(true);
        expect(
          blue(none.points[name]),
          `none, ${at}: ${none.points[name]}`
        ).toBe(true);
      }
    }
    // The tuning's edgeBand scales it: at width 2, a point on the flat's
    // narrow face between the band at 0.35 and at 0.6, between 0.2 and
    // 0.35, and between the default's and 0.2 (and on the capstone's side,
    // where there is none)
    await theme(2);
    // Halfway between the narrower band (drawn no thinner than its fade) and
    // where the wider one starts to fade, less the half pixel below a point
    // that its pixel is read at
    const between = (a, b) =>
      (Math.max(band(2, a).e, fade) + band(2, b).e - fade) / 2 - 0.5 / 600;
    const scaled = (d) => [
      ["flat side", [0, 1], [-2.5, 0.1375 - d, 2.75]],
      ["capstone side", [0, 1], [1.5, 0.45 - d, 2.75]],
    ];
    for (const [low, high] of [
      [0.35, 0.6],
      [0.2, 0.35],
      [DEFAULT_BAND, 0.2],
    ]) {
      const probes = scaled(between(low, high));
      // (the default's as the scene draws it with no tuning given)
      const thin = await view("edge", probes, {
        edgeBand: low === DEFAULT_BAND ? null : low,
      });
      const wide = await view("edge", probes, { edgeBand: high });
      for (const [name] of probes) {
        const at = `${name} between ${low} and ${high}`;
        expect(blue(thin.points[name]), `${at}: ${thin.points[name]}`).toBe(
          true
        );
        expect(
          (name === "flat side" ? red : blue)(wide.points[name]),
          `${at}: ${wide.points[name]}`
        ).toBe(true);
      }
    }
    // The pixels (each [x, y] from the middle) where two reads differ by
    // more than `tolerance` in any channel
    const differing = (a, b, tolerance) => {
      const pixels = [];
      for (let i = 0; i < a.length; i += 3) {
        if ([0, 1, 2].some((c) => Math.abs(a[i + c] - b[i + c]) > tolerance)) {
          const n = i / 3;
          pixels.push([(n % 340) - 169.5, Math.floor(n / 340) - 169.5]);
        }
      }
      return pixels;
    };
    // How far a pixel is in from the outline in plan, in px (600 a square):
    // a flat's rounded square, 300 px with corners of 30, or a capstone's
    // circle
    const inset = {
      flat: ([x, y]) => {
        const qx = Math.abs(x) - 120;
        const qy = Math.abs(y) - 120;
        return (
          30 -
          Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) -
          Math.min(Math.max(qx, qy), 0)
        );
      },
      capstone: ([x, y]) => 150 - Math.hypot(x, y),
    };
    // From straight above, at paper's width (2), and at the widest edgeBand
    for (const edgeBand of [null, 1]) {
      const options = { above: true, edgeBand };
      const ring = await view("ring", [], options);
      const edge = await view("edge", [], options);
      const none = await view("none", [], options);
      for (const name of ["flat", "capstone"]) {
        // Edge is Ring, but at the outline's last pixels, where the narrow
        // faces' rounding shows edge on (the border is 15.6 px wide)
        const edgeOnly = differing(edge.above[name], ring.above[name], 4);
        expect(
          edgeOnly.filter((p) => inset[name](p) > 3),
          `${name}, edgeBand ${edgeBand}: Edge unlike Ring inside the outline`
        ).toEqual([]);
        // And Ring is a border there
        expect(
          differing(ring.above[name], none.above[name], 4).length,
          name
        ).toBeGreaterThan(1000);
      }
    }
  } finally {
    await dropScene(page);
    await setUI(page, "themeID", "classic");
  }
});

test("buried pieces fade, in front as on the canvas", async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  // A stack of 8 on c1, two past the carry limit, its bottom two black
  await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x2,22121212,x3 1 10"]');
  expect(await buildScene(page)).toBe(true);
  // Close up on the side of c1's bottom piece, toward the viewer, at 45°,
  // orthographic: an 8 px square there, as the canvas and the front canvas
  // over it show it together
  const read = (placements, withFront) =>
    page.evaluate(
      async ([placements, withFront]) => {
        const s = await window.app.$scene3d();
        const { FLAT_SIZE, FLAT_THICKNESS } = s.dimensions;
        const { scene, pieces } = window.__scene;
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
        const make = (x, y) =>
          s.camera.cameraFor({
            matrix: s.camera.cssMatrix({ rotation: [0, 1.5], scale: 3, x, y }),
            metrics,
            layout,
            perspective: 0,
          });
        const side = [-0.5, FLAT_THICKNESS / 2, 2.5 + FLAT_SIZE / 2];
        const at = s.camera.project(make(0, 0), side);
        scene.setCamera(make(400 - at[0], 250 - at[1]));
        scene.setFront(withFront ? window.__front : null);
        // At 0.35, which this test's shares are for, not the default
        scene.setFadedOpacity(0.35);
        const list =
          placements === "without"
            ? // Without the two, the rest left where they are, casting the
              // same shadow
              pieces().filter((p) => p.x !== -0.5 || p.z !== 2.5 || p.y > 0.3)
            : window.__fade(placements === "faded");
        scene.setPieces(list, window.app.$store.state.game.config.pieceCounts);
        const canvas = scene.readPixels(396, 246, 8, 8);
        const front = withFront
          ? window.__front.getContext("2d").getImageData(396, 246, 8, 8).data
          : null;
        // The front canvas's pixel over the canvas's
        const shown = canvas.map((p, i) => {
          if (!front) return p.slice(0, 3);
          const a = front[i * 4 + 3] / 255;
          return [0, 1, 2].map((c) => front[i * 4 + c] * a + p[c] * (1 - a));
        });
        const { pieces: drawn, contacts } = scene.snapshot();
        return {
          shown,
          alpha: front ? canvas.map((_, i) => front[i * 4 + 3]) : null,
          faded: drawn
            .filter((p) => p.faded)
            .map((p) => p.y)
            .sort((a, b) => a - b),
          drawn: scene.stats().faded,
          contacts,
        };
      },
      [placements, withFront]
    );
  try {
    await page.evaluate(async () => {
      const s = await window.app.$scene3d();
      const { state } = window.app.$store;
      window.__fade = (fade) =>
        s.layout.pieceTransforms({
          pieces: state.game.board.pieces,
          config: state.game.config,
          transform: [0, 0],
          showUnplayed: true,
          buried: fade ? "fade" : "full",
        });
      const front = document.createElement("canvas");
      front.style.cssText =
        "position:fixed;left:0;top:0;width:800px;height:500px;z-index:10000";
      document.body.appendChild(front);
      window.__front = front;
    });
    const solid = await read("solid", true);
    const faded = await read("faded", true);
    const alone = await read("faded", false);
    const bare = await read("without", false);
    // The bottom two are faded, with the setting; none without
    expect(solid.faded).toEqual([]);
    expect(faded.faded).toEqual([0, 0.1875]);
    expect(faded.drawn).toBe(2);
    expect(solid.drawn).toBe(0);
    // The bottom one has no shade (and only a stack's bottom piece has one)
    expect(solid.contacts - faded.contacts).toBe(1);
    // Through the side of the faded piece: between the piece and what is
    // behind it
    const mean = (patch) =>
      patch.reduce((sum, p) => sum + luminance(p), 0) / patch.length;
    const [piece, through, behind] = [solid, faded, bare].map((r) =>
      mean(r.shown)
    );
    expect(Math.abs(behind - piece)).toBeGreaterThan(40);
    const share = (through - piece) / (behind - piece);
    expect(share).toBeGreaterThan(0.5);
    expect(share).toBeLessThan(0.8);
    // In front, it is drawn there only, see-through: shown the same as on
    // the canvas without a front canvas, not twice as strong
    expect(Math.abs(mean(alone.shown) - through)).toBeLessThan(3);
    faded.alpha.forEach((a, i) => {
      expect(a, `${i}`).toBeGreaterThan(255 * 0.25);
      expect(a, `${i}`).toBeLessThan(255 * 0.5);
    });
    // Solid, the piece is opaque in front
    expect(solid.alpha.every((a) => a === 255)).toBe(true);
  } finally {
    await page.evaluate(() => {
      if (window.__front) window.__front.remove();
      window.__front = null;
    });
    await dropScene(page);
  }
});

test("a faded piece shows as much as Buried Piece Opacity says", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  // A stack of 8 on c1, two past the carry limit, its bottom two black
  await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x2,22121212,x3 1 10"]');
  expect(await buildScene(page)).toBe(true);
  try {
    // Close up on the side of c1's bottom piece, as "buried pieces fade, in
    // front as on the canvas" looks at it, faded or solid
    await page.evaluate(async () => {
      const s = await window.app.$scene3d();
      const { FLAT_SIZE, FLAT_THICKNESS } = s.dimensions;
      const { scene } = window.__scene;
      const { state } = window.app.$store;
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
      const make = (x, y) =>
        s.camera.cameraFor({
          matrix: s.camera.cssMatrix({ rotation: [0, 1.5], scale: 3, x, y }),
          metrics,
          layout,
          perspective: 0,
        });
      const side = [-0.5, FLAT_THICKNESS / 2, 2.5 + FLAT_SIZE / 2];
      const at = s.camera.project(make(0, 0), side);
      scene.setCamera(make(400 - at[0], 250 - at[1]));
      window.__fade = (fade) =>
        s.layout.pieceTransforms({
          pieces: state.game.board.pieces,
          config: state.game.config,
          transform: [0, 0],
          showUnplayed: true,
          buried: fade ? "fade" : "full",
        });
    });
    // The pieces faded or not
    const place = (fade) =>
      page.evaluate((fade) => {
        window.__scene.scene.setPieces(
          window.__fade(fade),
          window.app.$store.state.game.config.pieceCounts
        );
      }, fade);
    // The mean luminance of an 8 px square there, at an opacity, or as it is
    const read = (opacity = null) =>
      page.evaluate((opacity) => {
        const { scene } = window.__scene;
        if (opacity !== null) scene.setFadedOpacity(opacity);
        const patch = scene.readPixels(396, 246, 8, 8);
        return (
          patch.reduce(
            (sum, [r, g, b]) => sum + 0.2126 * r + 0.7152 * g + 0.0722 * b,
            0
          ) / patch.length
        );
      }, opacity);
    const stats = () => page.evaluate(() => window.__scene.scene.stats());
    await place(false);
    const solid = await read();
    // Faded at the default, then at others: as setting the opacity changes
    // no piece and no light, it draws no shadows and makes nothing again
    await place(true);
    const first = await read();
    expect((await stats()).fadedOpacity).toBe(0.6);
    const before = await stats();
    const levels = [];
    for (const opacity of [0.15, 0.6, 0.8, 0.95]) {
      levels.push(await read(opacity));
      expect((await stats()).fadedOpacity).toBe(opacity);
    }
    const after = await stats();
    expect(after.shadowFrames).toBe(before.shadowFrames);
    expect(after.layouts).toBe(before.layouts);
    expect(after.faded).toBe(2);
    // The default's level, at the default
    expect(Math.abs(levels[1] - first)).toBeLessThan(3);
    // The more opaque, the nearer the piece's own colour: each step a part
    // of the way there, in order
    for (let i = 1; i < levels.length; i++) {
      expect(Math.abs(levels[i] - solid)).toBeLessThan(
        Math.abs(levels[i - 1] - solid)
      );
    }
    expect(Math.abs(levels[3] - solid)).toBeLessThan(
      Math.abs(levels[0] - solid) * 0.15
    );
  } finally {
    await page.evaluate(() => {
      if (window.__scene) window.__scene.scene.setFadedOpacity(0.6);
    });
    await dropScene(page);
  }
});

test("a see-through stack shows the opaque piece behind it, all the way round", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]');
  expect(await buildScene(page, { quality: "low" })).toBe(true);
  try {
    // White's pieces see-through red (#ff000040 over a #ff000040 border),
    // black's opaque black
    const seeThrough = await page.evaluate(async () => {
      const s = await window.app.$scene3d();
      const classic = window.app.$store.getters["ui/theme"]("classic");
      const glass = "#ff000040";
      window.__scene.scene.setTheme(
        s.theme.sceneTheme({
          ...classic,
          colors: {
            ...classic.colors,
            player1flat: glass,
            player1special: glass,
            player1border: glass,
            player2flat: "#000000",
            player2special: "#000000",
            player2border: "#000000",
          },
        })
      );
      return window.__scene.scene.stats().seeThrough;
    });
    expect(seeThrough).toBe(3);
    // Black's flat on c3; four of white's on c2, beside it
    const flat = (id, color, x, z, level) => ({
      id,
      color,
      kind: "flat",
      square: null,
      x,
      y: level * 0.1875,
      z,
      yaw: 0,
    });
    const opaque = [flat("2f1", 2, -0.5, 0.5, 0)];
    const stack = [0, 1, 2, 3].map((level) =>
      flat("1f" + (level + 1), 1, -0.5, 1.5, level)
    );
    // At each of 8 turns of the turntable, low enough that the stack hides
    // the black flat's middle from one side: that pixel with both, with the
    // stack alone and with the black flat alone
    const shots = await page.evaluate(
      async ({ opaque, stack }) => {
        const s = await window.app.$scene3d();
        const { scene } = window.__scene;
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
        const counts = { 1: { flat: 30, cap: 1 }, 2: { flat: 30, cap: 1 } };
        const out = [];
        for (let step = 0; step < 8; step++) {
          const camera = s.camera.cameraFor({
            matrix: s.camera.cssMatrix({
              rotation: [0, 0],
              turntable: [step * 45, 65],
            }),
            metrics,
            layout,
            perspective: 1200,
          });
          scene.setCamera(camera);
          const at = s.camera.project(camera, [-0.5, 0.1875, 0.5]);
          const read = (pieces) => {
            scene.setPieces(pieces, counts);
            return scene.readPixel(...at);
          };
          out.push({
            both: read([...opaque, ...stack]),
            stack: read(stack),
            opaque: read(opaque),
          });
        }
        return out;
      },
      { opaque, stack }
    );
    const distance = (a, b) =>
      Math.max(...[0, 1, 2].map((c) => Math.abs(a[c] - b[c])));
    // From every side, the black flat shows: unlike the stack alone
    shots.forEach((shot, step) =>
      expect(
        distance(shot.both, shot.stack),
        `${step * 45}°: ${JSON.stringify(shot)}`
      ).toBeGreaterThan(15)
    );
    // and from some, through the stack: unlike the black flat alone
    expect(shots.some((shot) => distance(shot.both, shot.opaque) > 15)).toBe(
      true
    );
  } finally {
    await dropScene(page);
  }
});

test("see-through pieces of every kind keep their order all the way round", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]');
  expect(await buildScene(page, { quality: "low" })).toBe(true);
  try {
    // Bubbletron: white's flats, walls and capstones are see-through
    await page.evaluate(async () => {
      const s = await window.app.$scene3d();
      const { scene } = window.__scene;
      scene.setTheme(
        s.theme.sceneTheme(window.app.$store.getters["ui/theme"]("bubbletron"))
      );
      // The faded pieces near solid, so that what is behind them is told
      // from them
      scene.setFadedOpacity(0.95);
    });
    const piece = (id, color, kind, x, z, level, faded = false) => ({
      id,
      color,
      kind,
      square: null,
      x,
      y: level * 0.1875,
      z,
      yaw: 0,
      ...(faded ? { faded: true } : {}),
    });
    // Two groups of pieces on c3 and c2, each with the point of it whose
    // pixel is looked for: a white capstone and a stack of four white flats;
    // and a stack of six whose bottom two (black's) are faded, and three
    // white flats
    const cases = {
      "a capstone and a stack": [
        {
          pieces: [piece("1c1", 1, "cap", -0.5, 0.5, 0)],
          point: [-0.5, 0.25, 0.5],
        },
        {
          pieces: [0, 1, 2, 3].map((level) =>
            piece("1f" + (level + 1), 1, "flat", -0.5, 1.5, level)
          ),
          point: [-0.5, 0.375, 1.5],
        },
      ],
      "a faded piece and flats": [
        {
          pieces: [0, 1, 2].map((level) =>
            piece("1f" + (level + 1), 1, "flat", -0.5, 0.5, level)
          ),
          point: [-0.5, 0.28, 0.5],
        },
        {
          pieces: [0, 1, 2, 3, 4, 5].map((level) =>
            level < 2
              ? piece("2f" + (level + 1), 2, "flat", -0.5, 1.5, level, true)
              : piece("1f" + (level + 2), 1, "flat", -0.5, 1.5, level)
          ),
          point: [-0.5, 0.19, 1.5],
        },
      ],
    };
    const results = await page.evaluate(async (cases) => {
      const s = await window.app.$scene3d();
      const { scene } = window.__scene;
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
      const counts = { 1: { flat: 30, cap: 1 }, 2: { flat: 30, cap: 1 } };
      const out = {};
      for (const [name, groups] of Object.entries(cases)) {
        out[name] = [];
        for (let step = 0; step < 8; step++) {
          const camera = s.camera.cameraFor({
            matrix: s.camera.cssMatrix({
              rotation: [0, 0],
              turntable: [step * 45, 70],
            }),
            metrics,
            layout,
            perspective: 1200,
          });
          scene.setCamera(camera);
          // The nearer group, and the pixels between its point and the
          // other's, as drawn with both, each alone and neither
          const distance = (p) =>
            Math.hypot(...p.map((v, i) => v - camera.position[i]));
          const [near, far] = [...groups].sort(
            (a, b) => distance(a.point) - distance(b.point)
          );
          const a = s.camera.project(camera, near.point);
          const b = s.camera.project(camera, far.point);
          const x0 = Math.floor(Math.min(a[0], b[0]));
          const y0 = Math.floor(Math.min(a[1], b[1]));
          const w = Math.ceil(Math.abs(a[0] - b[0])) + 1;
          const h = Math.ceil(Math.abs(a[1] - b[1])) + 1;
          const read = (pieces) => {
            scene.setPieces(pieces, counts);
            return scene.readPixels(x0, y0, w, h);
          };
          const both = read([...near.pieces, ...far.pieces]);
          const nearOnly = read(near.pieces);
          const farOnly = read(far.pieces);
          const none = read([]);
          // Along the line from one point to the other, the pixels both
          // groups cover, each [both, near alone, far alone]
          const shared = [];
          for (let k = 0; k <= 20; k++) {
            const x = Math.round(a[0] + ((b[0] - a[0]) * k) / 20) - x0;
            const y = Math.round(a[1] + ((b[1] - a[1]) * k) / 20) - y0;
            const i = Math.min(y, h - 1) * w + Math.min(x, w - 1);
            const differ = (p, q) =>
              Math.max(...[0, 1, 2].map((c) => Math.abs(p[c] - q[c])));
            // (and where the two can be told apart)
            if (
              differ(nearOnly[i], none[i]) > 20 &&
              differ(farOnly[i], none[i]) > 20 &&
              differ(nearOnly[i], farOnly[i]) > 12
            ) {
              shared.push(
                [both[i], nearOnly[i], farOnly[i]].map((p) => p.slice(0, 3))
              );
            }
          }
          out[name].push(shared);
        }
      }
      return out;
    }, cases);
    const differ = (p, q) =>
      Math.max(...[0, 1, 2].map((c) => Math.abs(p[c] - q[c])));
    for (const [name, steps] of Object.entries(results)) {
      // Where the two overlap, at every step, what is drawn is the nearer
      // group over the farther: nearer to the nearer alone than to the other
      steps.forEach((shared, step) =>
        shared.forEach(([both, near, far]) =>
          expect(
            differ(both, near),
            `${name}, ${step * 45}°: ${both} with ${near} in front of ${far}`
          ).toBeLessThan(differ(both, far))
        )
      );
      // and they overlap from some sides
      expect(
        steps.filter((shared) => shared.length).length,
        name
      ).toBeGreaterThan(1);
    }
  } finally {
    await page.evaluate(() => {
      if (window.__scene) window.__scene.scene.setFadedOpacity(0.6);
    });
    await dropScene(page);
  }
});

test("a faded pile shows each piece's near side, all the way round", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]');
  expect(await buildScene(page)).toBe(true);
  try {
    // A stack of seven on c3, white and black in turn from the bottom, its
    // lowest four faded (at the default opacity)
    const T = 0.1875;
    const stack = [0, 1, 2, 3, 4, 5, 6].map((level) => ({
      id: (level % 2 ? "2f" : "1f") + (level + 1),
      color: level % 2 ? 2 : 1,
      kind: "flat",
      square: null,
      x: -0.5,
      y: level * T,
      z: 0.5,
      yaw: 0,
      ...(level < 4 ? { faded: true } : {}),
    }));
    // At each of 8 turns of the turntable, low down (25° above the table, as
    // a phone held at the board shows it), the middle of each faded piece's
    // side toward the viewer: as the pile draws it, and as that piece alone
    // among the faded ones draws it, over the same board and under the same
    // solid pieces (the faded ones cast no shadow)
    const shots = await page.evaluate(
      async ({ stack, T }) => {
        const s = await window.app.$scene3d();
        const { FLAT_SIZE } = s.dimensions;
        const { scene } = window.__scene;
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
        const counts = { 1: { flat: 30, cap: 1 }, 2: { flat: 30, cap: 1 } };
        const solid = stack.filter((p) => !p.faded);
        const faded = stack.filter((p) => p.faded);
        const out = [];
        for (let step = 0; step < 8; step++) {
          const camera = s.camera.cameraFor({
            matrix: s.camera.cssMatrix({
              rotation: [0, 0],
              turntable: [step * 45 + 20, 65],
            }),
            metrics,
            layout,
            perspective: 1200,
          });
          scene.setCamera(camera);
          // The side whose face is turned most toward the viewer
          const dx = camera.position[0] - -0.5;
          const dz = camera.position[2] - 0.5;
          const side =
            Math.abs(dx) > Math.abs(dz)
              ? [Math.sign(dx) * (FLAT_SIZE / 2) * 0.98, 0]
              : [0, Math.sign(dz) * (FLAT_SIZE / 2) * 0.98];
          const points = faded.map((p) =>
            s.camera
              .project(camera, [p.x + side[0], p.y + T / 2, p.z + side[1]])
              .map(Math.round)
          );
          const read = (pieces) => {
            scene.setPieces(pieces, counts);
            return points.map((at) => scene.readPixel(...at).slice(0, 3));
          };
          const pile = read(stack);
          // white's and black's faded pieces, each near surface first
          const near = scene.stats().nearSurfaces;
          const alone = faded.map((p, i) => read([...solid, p])[i]);
          const none = read(solid);
          out.push({ pile, alone, none, near });
        }
        return out;
      },
      { stack, T }
    );
    const differ = (p, q) =>
      Math.max(...[0, 1, 2].map((c) => Math.abs(p[c] - q[c])));
    shots.forEach(({ near }) => expect(near).toBe(2));
    shots.forEach(({ pile, alone, none }, step) =>
      pile.forEach((shown, level) => {
        const label = `${step * 45 + 20}°, faded piece ${level + 1}`;
        // The piece shows there
        expect(differ(alone[level], none[level]), label).toBeGreaterThan(10);
        // as itself over what is behind the stack, never another faded
        // piece's faces through it
        expect(
          differ(shown, alone[level]),
          `${label}: ${shown} in the pile, ${alone[level]} alone`
        ).toBeLessThanOrEqual(4);
      })
    );
  } finally {
    await dropScene(page);
  }
});

test("pieces darken the board where they touch it", async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b1 e6');
  expect(await buildScene(page)).toBe(true);
  // Just past b1's edge (0.25 from its middle), on the side toward the
  // lamps, inside the contact shade's spread, and a quarter square further on
  const NEAR = [-1.5 + 0.265, 0, 2.5];
  const FAR = [-1.5 + 0.55, 0, 2.5];
  const read = () =>
    page.evaluate(
      ([near, far]) => {
        const { scene, project } = window.__scene;
        return [near, far].map((p) => scene.readPixel(...project([0, 0.3], p)));
      },
      [NEAR, FAR]
    );
  const [nearWith, farWith] = (await read()).map(luminance);
  const given = await page.evaluate(() => {
    const { scene, pieces } = window.__scene;
    const all = pieces();
    const { pieces: drawn, contacts } = scene.snapshot();
    return {
      given: all.length,
      // Only the pieces on the board or the table have a shade
      bottom: all.filter((p) => p.y === 0).length,
      contacts: scene.stats().contacts,
      snapshot: {
        contacts,
        ids: drawn.map((p) => p.id),
        expected: all.map((p) => p.id).sort(),
        scales: [...new Set(drawn.map((p) => p.scale))],
      },
    };
  });
  await page.evaluate(() => {
    const { scene, pieces } = window.__scene;
    const board = window.app.$store.state.game.board.pieces;
    const b1 = Object.keys(board).find((id) => board[id].square === "b1");
    scene.setPieces(
      pieces().filter((p) => p.id !== b1),
      window.app.$store.state.game.config.pieceCounts
    );
    scene.render();
  });
  const [nearWithout, farWithout] = (await read()).map(luminance);
  // Tracks the tuned defaults (contact strength 0.5, softness 4): the
  // lamps' shadow alone darkens it by 23.6 on the GPU and 20.6 under
  // software rendering, and with the contact shade it reads 28.4 and 25.4,
  // so a bound of 24 still needs the contact shade
  expect(nearWithout - nearWith).toBeGreaterThanOrEqual(24);
  expect(Math.abs(farWithout - farWith)).toBeLessThanOrEqual(4);
  expect(given.bottom).toBeLessThan(given.given);
  expect(given.contacts).toBe(given.bottom);
  // snapshot() has every piece given, sorted by id, at its full size
  expect(given.snapshot.contacts).toBe(given.bottom);
  expect(given.snapshot.ids).toEqual(given.snapshot.expected);
  expect(given.snapshot.scales).toEqual([1]);
  await dropScene(page);
});

// The squares' marks lie on the board under what is printed and shaded on
// it: a label on a highlighted square is the label's colour, and a contact
// shade darkens a marked square by as much as an unmarked one
test("a square's marks are drawn under the board's labels and contact shades", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b1 e6');
  expect(await buildScene(page)).toBe(true);
  try {
    // A white label in the middle of c3, empty
    const showLabel = async () => {
      await page.evaluate(() =>
        window.__scene.scene.setMarks(
          [{ coord: "c3", text: "4", x: -0.5, z: 0.5, color: "#ffffff" }],
          { font: "sans-serif", size: 0.3 }
        )
      );
      await expect
        .poll(() =>
          page.evaluate(() => {
            const { scene } = window.__scene;
            scene.drawNow();
            return scene.stats().marks;
          })
        )
        .toBeGreaterThan(0);
    };
    await showLabel();
    const box = () =>
      page.evaluate(() => {
        const { scene, project } = window.__scene;
        const pts = [
          [-0.75, 0.25],
          [-0.25, 0.25],
          [-0.75, 0.75],
          [-0.25, 0.75],
        ].map(([x, z]) => project([0, 0.3], [x, 0.002, z]));
        const left = Math.floor(Math.min(...pts.map((p) => p[0])));
        const top = Math.floor(Math.min(...pts.map((p) => p[1])));
        const width = Math.ceil(Math.max(...pts.map((p) => p[0]))) - left;
        const height = Math.ceil(Math.max(...pts.map((p) => p[1]))) - top;
        return scene.readPixels(left, top, width, height);
      });
    const setMarks = (marks) =>
      page.evaluate((marks) => {
        window.__scene.scene.setSquareMarks(marks, { primary: "#2196f3" });
      }, marks);
    const distance = (a, b) =>
      Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const label = await box();
    await page.evaluate(() =>
      window.__scene.scene.setMarks([], { font: "sans-serif", size: 0.3 })
    );
    const bare = await box();
    await setMarks({
      c3: { highlighter: { color: "#ff0000", opacity: 0.75 } },
    });
    const highlight = await box();
    await showLabel();
    const both = await box();
    // The label's core: the pixels it changes most on the bare square
    const change = label.map((p, i) => distance(p, bare[i]));
    const most = Math.max(...change);
    const core = change
      .map((d, i) => [d, i])
      .filter(([d]) => d > 0.8 * most)
      .map(([, i]) => i);
    expect(core.length).toBeGreaterThan(3);
    // There, the label shows as on the bare square (to within its soft
    // edges, the median of its core), far from the highlight beside it; a
    // highlight over it would take it three quarters of the way there
    const median = (list) => list.sort((a, b) => a - b)[list.length >> 1];
    const sameAsLabel = median(core.map((i) => distance(both[i], label[i])));
    const fromHighlight = median(
      core.map((i) => distance(both[i], highlight[i]))
    );
    const labelDetail = `${core.length} core pixels: from the label ${sameAsLabel}, from the highlight ${fromHighlight}`;
    expect(sameAsLabel, labelDetail).toBeLessThan(20);
    expect(fromHighlight, labelDetail).toBeGreaterThan(100);

    // b1's contact shade, just past its piece's edge (as above), as a share
    // of the square's colour there with no contact shade
    await page.evaluate(() =>
      window.__scene.scene.setMarks([], { font: "sans-serif", size: 0.1 })
    );
    const NEAR = [-1.5 + 0.265, 0, 2.5];
    const shade = () =>
      page.evaluate((near) => {
        const { scene, project } = window.__scene;
        const read = () => scene.readPixel(...project([0, 0.3], near));
        scene.setTuning({});
        const shaded = read();
        scene.setTuning({ contactStrength: 0 });
        const unshaded = read();
        scene.setTuning({});
        return { shaded, unshaded };
      }, NEAR);
    const share = ({ shaded, unshaded }) =>
      1 - luminance(shaded) / luminance(unshaded);
    await setMarks({});
    const plain = await shade();
    await setMarks({ b1: { current: 0.75 } });
    const marked = await shade();
    const plainShare = share(plain);
    const markedShare = share(marked);
    const detail = `plain ${JSON.stringify(plain)}, marked ${JSON.stringify(
      marked
    )}`;
    // About 0.034 on the GPU; a highlight drawn over the shade leaves a
    // quarter of it
    expect(plainShare, detail).toBeGreaterThan(0.02);
    expect(markedShare, detail).toBeGreaterThan(0.75 * plainShare);
    expect(markedShare, detail).toBeLessThan(1.25 * plainShare);
  } finally {
    await dropScene(page);
  }
});

test("a piece on another darkens the groove between them", async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  // b1: white's flat under black's
  await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x,12,x4 1 2"]');
  expect(await buildScene(page)).toBe(true);
  // Close up on b1, orthographic, seen at 45°: the white flat's upper
  // rounded edge toward the viewer, 0.008 below its top (inside its border,
  // and in the groove under the black flat), and the middle of its side
  const read = () =>
    page.evaluate(async () => {
      const s = await window.app.$scene3d();
      const { scene } = window.__scene;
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
      const make = (x, y) =>
        s.camera.cameraFor({
          matrix: s.camera.cssMatrix({ rotation: [0, 1.5], scale: 8, x, y }),
          metrics,
          layout,
          perspective: 0,
        });
      const gap = 0.008;
      const sin = 1 - gap / 0.05;
      const inward = 0.05 * (1 - Math.sqrt(1 - sin * sin));
      const points = {
        groove: [-1.5, 0.1875 - gap, 2.75 - inward],
        side: [-1.5, 0.1875 / 2, 2.75],
      };
      const at = s.camera.project(make(0, 0), points.groove);
      const cam = make(400 - at[0], 250 - at[1]);
      scene.setCamera(cam);
      const out = {};
      for (const [name, p] of Object.entries(points)) {
        out[name] = luminance(scene.readPixel(...s.camera.project(cam, p)));
      }
      return out;
      function luminance([r, g, b]) {
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }
    });
  try {
    const stacked = await read();
    await page.evaluate(() => {
      const { scene, pieces } = window.__scene;
      const board = window.app.$store.state.game.board.pieces;
      const upper = Object.keys(board).find((id) => board[id].z === 1);
      scene.setPieces(
        pieces().filter((p) => p.id !== upper),
        window.app.$store.state.game.config.pieceCounts
      );
    });
    const alone = await read();
    // The lamps' shadow maps alone darken the groove by about 14
    expect(alone.groove - stacked.groove).toBeGreaterThan(25);
    // The side, below the reach, is as it was
    expect(Math.abs(alone.side - stacked.side)).toBeLessThanOrEqual(4);
  } finally {
    await dropScene(page);
  }
});

test("a faded piece takes no stack contact, and gives none", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  // A stack of 8 on c1, two past the carry limit: bottom up, white, black
  // (both buried), then white, black, ...
  await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x2,12121212,x3 1 10"]');
  expect(await buildScene(page)).toBe(true);
  // Close up on c1, orthographic, seen at 45°, as "a piece on another
  // darkens the groove between them" looks: the upper rounded edge toward
  // the viewer, 0.008 below the top, of the bottom piece (faded, under a
  // faded one), of the second (faded, under the lowest solid piece) and of
  // the third (solid, under a solid one); and the lower rounded edge of the
  // third, the lowest solid piece, 0.008 above its base on the faded pile.
  // `buried` "fade" or "full", `without` leaves the faded pieces out, so
  // that the third sits on nothing (they cast no shadow, so the light is
  // the same).
  const read = (buried, { without = false, strength } = {}) =>
    page.evaluate(
      async ([buried, without, strength]) => {
        const s = await window.app.$scene3d();
        const { FLAT_SIZE, FLAT_THICKNESS: t } = s.dimensions;
        const { scene } = window.__scene;
        const { state } = window.app.$store;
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
        const make = (x, y) =>
          s.camera.cameraFor({
            matrix: s.camera.cssMatrix({ rotation: [0, 1.5], scale: 6, x, y }),
            metrics,
            layout,
            perspective: 0,
          });
        const gap = 0.008;
        const sin = 1 - gap / 0.05;
        const inward = 0.05 * (1 - Math.sqrt(1 - sin * sin));
        const front = 2.5 + FLAT_SIZE / 2 - inward;
        const points = {
          bottom: [-0.5, t - gap, front],
          second: [-0.5, 2 * t - gap, front],
          third: [-0.5, 3 * t - gap, front],
          base: [-0.5, 2 * t + gap, front],
        };
        const at = s.camera.project(make(0, 0), [-0.5, 2 * t, 2.5]);
        const cam = make(400 - at[0], 250 - at[1]);
        scene.setCamera(cam);
        scene.setFadedOpacity(0.95);
        scene.setTuning(strength === null ? {} : { stackStrength: strength });
        const list = s.layout.pieceTransforms({
          pieces: state.game.board.pieces,
          config: state.game.config,
          transform: [0, 0],
          showUnplayed: true,
          buried,
        });
        scene.setPieces(
          without ? list.filter((p) => !p.faded) : list,
          state.game.config.pieceCounts
        );
        const out = {};
        for (const [name, p] of Object.entries(points)) {
          const [r, g, b] = scene.readPixel(...s.camera.project(cam, p));
          out[name] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        }
        // The pieces drawn faded in the frame read
        out.faded = scene.stats().faded;
        return out;
      },
      [buried, without, strength === undefined ? null : strength]
    );
  try {
    const faded = await read("fade");
    const fadedPlain = await read("fade", { strength: 0 });
    const alone = await read("fade", { without: true });
    const full = await read("full");
    const fullPlain = await read("full", { strength: 0 });
    expect(faded.faded).toBe(2);
    expect(alone.faded).toBe(0);
    expect(full.faded).toBe(0);
    // Full size, every piece under another has its groove darkened
    for (const name of ["bottom", "second", "third"]) {
      expect(fullPlain[name] - full[name], name).toBeGreaterThan(15);
    }
    // Faded, the two faded pieces have no band at all: as with no stack
    // contact anywhere
    for (const name of ["bottom", "second"]) {
      expect(Math.abs(fadedPlain[name] - faded[name]), name).toBeLessThan(2);
    }
    // ...while the solid pieces above them still shade each other
    expect(fadedPlain.third - faded.third).toBeGreaterThan(15);
    // The lowest solid piece's lower edge is a lone piece's
    expect(Math.abs(alone.base - faded.base)).toBeLessThan(2);
  } finally {
    await page.evaluate(() => {
      if (!window.__scene) return;
      window.__scene.scene.setTuning({});
      window.__scene.scene.setFadedOpacity(0.6);
    });
    await dropScene(page);
  }
});

test("a lifted stack leaves its stack contact behind, and keeps its own", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  // A stack of 8 on c1, white's on top, white to move: the top six are
  // carried, two stay
  await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x2,21212121,x3 1 10"]');
  expect(await buildScene(page)).toBe(true);
  // Close up on c1, orthographic, seen at 45°, as "a faded piece takes no
  // stack contact" looks: the upper rounded edge toward the viewer, 0.008
  // below the top, of the second piece (the top of what stays) and of the
  // third (the lowest piece in hand, under another in hand), as drawn. With
  // `mid`, on a stopped clock, as the lift starts: the pieces in hand still
  // where they rested, on their way up.
  const read = (strength, mid = false) =>
    page.evaluate(
      async ([strength, mid]) => {
        const s = await window.app.$scene3d();
        const { FLAT_SIZE, FLAT_THICKNESS: t, SELECTED_LIFT } = s.dimensions;
        const { scene } = window.__scene;
        const { state } = window.app.$store;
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
        const make = (x, y) =>
          s.camera.cameraFor({
            matrix: s.camera.cssMatrix({ rotation: [0, 1.5], scale: 6, x, y }),
            metrics,
            layout,
            perspective: 0,
          });
        const list = s.layout.pieceTransforms({
          pieces: state.game.board.pieces,
          config: state.game.config,
          transform: [0, 0],
          showUnplayed: true,
          buried: "full",
        });
        const lift = list.some((p) => p.lifted) && !mid ? SELECTED_LIFT : 0;
        const gap = 0.008;
        const sin = 1 - gap / 0.05;
        const inward = 0.05 * (1 - Math.sqrt(1 - sin * sin));
        const front = 2.5 + FLAT_SIZE / 2 - inward;
        const points = {
          second: [-0.5, 2 * t - gap, front],
          third: [-0.5, 3 * t - gap + lift, front],
        };
        const at = s.camera.project(make(0, 0), [
          -0.5,
          2.5 * t + lift / 2,
          2.5,
        ]);
        const cam = make(400 - at[0], 250 - at[1]);
        scene.setCamera(cam);
        scene.setTuning(strength === null ? {} : { stackStrength: strength });
        const counts = state.game.config.pieceCounts;
        if (mid) {
          // From the pieces at rest, to the lift, which the stopped clock
          // holds at its start
          const resting = list.map(({ lifted, ...p }) =>
            lifted ? { ...p, y: p.y - SELECTED_LIFT } : p
          );
          scene.setPieces(resting, counts);
          scene.setTimeScale(0);
          scene.setPieces(list, counts, { animate: true });
        } else {
          scene.setPieces(list, counts);
        }
        const out = {};
        try {
          for (const [name, p] of Object.entries(points)) {
            const [r, g, b] = scene.readPixel(...s.camera.project(cam, p));
            out[name] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          }
          // How high the lowest piece in hand is drawn
          const held = new Set(list.filter((p) => p.lifted).map((p) => p.id));
          const hand = scene
            .snapshot()
            .pieces.filter((p) => held.has(p.id))
            .map((p) => p.y);
          out.hand = hand.length ? Math.min(...hand) : null;
        } finally {
          scene.setTimeScale(1);
        }
        out.lifted = list.filter((p) => p.lifted).length;
        out.contacts = scene.snapshot().contacts;
        return out;
      },
      [strength, mid]
    );
  try {
    const rest = await read(null);
    const restPlain = await read(0);
    await page.evaluate(() =>
      window.app.$store.dispatch("game/SELECT_SQUARE", { square: "c1" })
    );
    const held = await read(null);
    const heldPlain = await read(0);
    const mid = await read(null, true);
    const midPlain = await read(0, true);
    expect(rest.lifted).toBe(0);
    expect(held.lifted).toBe(6);
    // At rest, the second piece's groove is darkened by the third on it
    expect(restPlain.second - rest.second).toBeGreaterThan(15);
    // Lifted, it is not: nothing lies on it now
    expect(Math.abs(heldPlain.second - held.second)).toBeLessThan(2);
    // ...while the pieces in hand still shade each other
    expect(heldPlain.third - held.third).toBeGreaterThan(15);
    // The stack's bottom piece stays, with its contact shade on the board
    expect(held.contacts).toBe(rest.contacts);
    // As the lift starts, the hand still where it rested, the piece it
    // leaves has no stack contact already (both lifted or neither), and the
    // pieces in hand shade each other
    expect(mid.hand).toBeCloseTo(2 * 0.1875, 6);
    expect(Math.abs(midPlain.second - mid.second)).toBeLessThan(2);
    expect(midPlain.third - mid.third).toBeGreaterThan(15);
  } finally {
    await page.evaluate(() => {
      window.app.$store.dispatch("game/CANCEL_MOVE");
      if (window.__scene) window.__scene.scene.setTuning({});
    });
    await dropScene(page);
  }
});

test("a see-through piece darkens the board as much as it is solid", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]');
  expect(await buildScene(page, { quality: "low" })).toBe(true);
  // At the softness this was measured at (6.5, at Medium's blur: AT_LOW_65
  // here at Low), the tuned default till then: at today's 4 the lone flat's shadow is sharper, and just past
  // its edge (board 2) the solid flat darkens the board by 36 levels but a
  // see-through one at 0.3 by only 3, its contact shade's share: its cast
  // shadow does not show there (task 16's report)
  await page.evaluate(
    (radius) => window.__scene.scene.setTuning({ shadowRadius: radius }),
    AT_LOW_65
  );
  try {
    // White's flat alone on c3, and white's flat on black's on b3; white's
    // red, faces and sides, as solid as `alpha`. Around the lone flat, just past its edge, on
    // the board (in its contact shade, and on the side its shadow falls):
    // and on the groove of black's flat under white's, seen from the side.
    const read = (alpha) =>
      page.evaluate(async (alpha) => {
        const s = await window.app.$scene3d();
        const { FLAT_SIZE: size, FLAT_THICKNESS: t } = s.dimensions;
        const { scene } = window.__scene;
        const classic = window.app.$store.getters["ui/theme"]("classic");
        const red =
          "#ff0000" +
          Math.round(alpha * 255)
            .toString(16)
            .padStart(2, "0");
        scene.setTheme(
          s.theme.sceneTheme({
            ...classic,
            colors: {
              ...classic.colors,
              player1flat: red,
              player1special: red,
              player1border: red,
            },
          })
        );
        const flat = (id, color, x, y) => ({
          id,
          color,
          kind: "flat",
          square: null,
          x,
          y,
          z: 0.5,
          yaw: 0,
        });
        scene.setPieces(
          [
            flat("1f1", 1, -0.5, 0),
            flat("2f1", 2, -1.5, 0),
            flat("1f2", 1, -1.5, t),
          ],
          { 1: { flat: 30, cap: 1 }, 2: { flat: 30, cap: 1 } }
        );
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
        const view = (rotation, scale, centre) => {
          const make = (x, y) =>
            s.camera.cameraFor({
              matrix: s.camera.cssMatrix({ rotation, scale, x, y }),
              metrics,
              layout,
              perspective: 0,
            });
          const at = s.camera.project(make(0, 0), centre);
          const camera = make(400 - at[0], 250 - at[1]);
          scene.setCamera(camera);
          return (p) => {
            const [r, g, b] = scene.readPixel(...s.camera.project(camera, p));
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          };
        };
        const out = {};
        let pixel = view([0, 0.6], 5, [-0.5, 0, 0.5]);
        const edge = size / 2 + 0.01;
        [
          [edge, 0],
          [0, edge],
          [-edge, 0],
          [0, -edge],
        ].forEach(
          ([u, v], i) => (out["board " + i] = pixel([-0.5 + u, 0.001, 0.5 + v]))
        );
        out.bare = pixel([-0.5 + 0.45, 0.001, 0.5]);
        const gap = 0.008;
        const sin = 1 - gap / 0.05;
        const inward = 0.05 * (1 - Math.sqrt(1 - sin * sin));
        const groove = [-1.5, t - gap, 0.5 + size / 2 - inward];
        pixel = view([0, 1.5], 8, groove);
        out.groove = pixel(groove);
        return out;
      }, alpha);
    const solid = await read(1);
    const none = await read(0);
    for (const alpha of [0.3, 0.6]) {
      const part = await read(alpha);
      for (const name of Object.keys(solid).filter((n) => n !== "bare")) {
        const full = none[name] - solid[name];
        // Each is darkened somewhere, by the shade or the shadow
        expect(full, name).toBeGreaterThan(5);
        const message = `${name} at ${alpha}: ${part[name]}, solid ${solid[name]}, none ${none[name]}`;
        // Never darker than as solid as it is
        expect(none[name] - part[name], message).toBeLessThan(
          alpha * full + 0.15 * full + 2
        );
        // Where its contact shade or stack contact darkens it (board 3, on
        // the side away from the shadow, and the groove), as much as it is
        // solid. Just past its other edges, where its cast shadow darkens
        // the board, lighter: a see-through piece casts its shadow from
        // its alpha to the sixth (materials.js SEE_THROUGH_SHADOW_POWER;
        // the fourth, under VSM, whose test cut a faint shadow off), so that
        // the board seen through it from straight above is the 2D board's
        // colour: at 0.3 and 0.6 next to none of it shows
        if (name === "board 3" || name === "groove") {
          expect(none[name] - part[name], message).toBeGreaterThan(
            alpha * full - 0.15 * full - 2
          );
        } else {
          expect(none[name] - part[name], message).toBeGreaterThanOrEqual(0);
        }
      }
    }
    // Wholly see-through, nothing darkens the board: as bare as far away
    for (let i = 0; i < 4; i++) {
      expect(
        Math.abs(none["board " + i] - none.bare),
        `board ${i}`
      ).toBeLessThanOrEqual(3);
    }
  } finally {
    await dropScene(page);
  }
});

test("a see-through piece's faces and sides each show as much as their colours let them", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]');
  expect(await buildScene(page, { quality: "low" })).toBe(true);
  // At the softness this was measured at (6.5, at Medium's blur: AT_LOW_65
  // here at Low), the tuned default till then: at today's 4, a third-solid side shows the flats behind it 16
  // levels where its share would be over 20 (task 16's report)
  await page.evaluate(
    (radius) => window.__scene.scene.setTuning({ shadowRadius: radius }),
    AT_LOW_65
  );
  try {
    // White's flat or capstone on c3, its faces red and see-through, its
    // sides (the wall colour) as `special` says; and, as `behind` says, a
    // stack of four white opaque flats right behind it, touching it. Read: the middle of the
    // piece's near side, seen from 10° above the table, so that
    // the line of sight leaves through its far side; and through its top,
    // near its far edge, from 40° above, where the inside of its far side
    // lies.
    const read = ({ special, kind = "flat", behind = false }) =>
      page.evaluate(
        async ([special, kind, behind]) => {
          const s = await window.app.$scene3d();
          const {
            FLAT_SIZE: size,
            FLAT_THICKNESS: t,
            CAP_HEIGHT: h,
            CAP_DIAMETER: d,
          } = s.dimensions;
          const { scene } = window.__scene;
          const classic = window.app.$store.getters["ui/theme"]("classic");
          scene.setTheme(
            s.theme.sceneTheme({
              ...classic,
              colors: {
                ...classic.colors,
                player1flat: "#ff00004d",
                player1border: "#ff00004d",
                player1special: special,
                player2flat: "#ffffff",
                player2special: "#ffffff",
                player2border: "#ffffff",
              },
            })
          );
          const piece = (id, color, kind, z) => ({
            id,
            color,
            kind,
            square: null,
            x: -0.5,
            y: 0,
            z,
            yaw: 0,
          });
          scene.setPieces(
            [
              piece(kind === "cap" ? "1c1" : "1f1", 1, kind, 0.5),
              ...(behind
                ? [0, 1, 2, 3].map((level) => ({
                    ...piece("2f" + (level + 1), 2, "flat", 0),
                    y: level * t,
                  }))
                : []),
            ],
            { 1: { flat: 30, cap: 1 }, 2: { flat: 30, cap: 1 } }
          );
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
          const look = (elevation, point) => {
            const make = (x, y) =>
              s.camera.cameraFor({
                matrix: s.camera.cssMatrix({
                  turntable: [0, elevation],
                  scale: 6,
                  x,
                  y,
                }),
                metrics,
                layout,
                perspective: 0,
              });
            const at = s.camera.project(make(0, 0), point);
            const camera = make(400 - at[0], 250 - at[1]);
            scene.setCamera(camera);
            return scene
              .readPixel(...s.camera.project(camera, point))
              .slice(0, 3);
          };
          const radius = kind === "cap" ? d / 2 : size / 2;
          const height = kind === "cap" ? h : t;
          return {
            side: look(80, [-0.5, height / 2, 0.5 + radius]),
            inside: look(50, [-0.5, t, 0.5 - size / 2 + 0.07]),
          };
        },
        [special, kind, behind]
      );
    const differ = (p, q) =>
      Math.max(...[0, 1, 2].map((c) => Math.abs(p[c] - q[c])));
    // Opaque sides: what is behind never shows through the near one, and
    // through the top, the inside of the far one shows, in its colour
    const solid = await read({ special: "#ffffff" });
    const solidBehind = await read({ special: "#ffffff", behind: true });
    expect(
      differ(solid.side, solidBehind.side),
      `the near side ${solid.side}, with a flat behind ${solidBehind.side}`
    ).toBeLessThanOrEqual(3);
    const green = await read({ special: "#00ff00" });
    expect(
      differ(solid.inside, green.inside),
      `through the top: ${solid.inside} with white sides, ${green.inside} with green`
    ).toBeGreaterThan(30);
    // See-through sides, a third solid: what is behind shows through the
    // near side, two thirds as much as with nothing in front of it
    const glass = await read({ special: "#ffffff55" });
    const glassBehind = await read({ special: "#ffffff55", behind: true });
    const bare = await read({ special: "#ffffff00" });
    const bareBehind = await read({ special: "#ffffff00", behind: true });
    const shown = differ(glass.side, glassBehind.side);
    const through = differ(bare.side, bareBehind.side);
    expect(through).toBeGreaterThan(15);
    expect(
      shown,
      `the near side: ${glass.side}, ${glassBehind.side} with a flat behind`
    ).toBeGreaterThan((1 - 0x55 / 255) * through * 0.8);
    expect(shown).toBeLessThan((1 - 0x55 / 255) * through * 1.2 + 3);
    // and a capstone of that colour shows the board, and the flat, behind it
    const cap = await read({ special: "#ffffff55", kind: "cap" });
    const capBehind = await read({
      special: "#ffffff55",
      kind: "cap",
      behind: true,
    });
    const bareCap = await read({ special: "#ffffff00", kind: "cap" });
    const bareCapBehind = await read({
      special: "#ffffff00",
      kind: "cap",
      behind: true,
    });
    const capThrough = differ(bareCap.side, bareCapBehind.side);
    expect(capThrough).toBeGreaterThan(15);
    expect(differ(cap.side, capBehind.side)).toBeGreaterThan(
      (1 - 0x55 / 255) * capThrough * 0.8
    );
    expect(differ(cap.side, capBehind.side)).toBeLessThan(
      (1 - 0x55 / 255) * capThrough * 1.2 + 3
    );
    const solidCap = await read({ special: "#ffffff", kind: "cap" });
    const solidCapBehind = await read({
      special: "#ffffff",
      kind: "cap",
      behind: true,
    });
    expect(differ(solidCap.side, solidCapBehind.side)).toBeLessThanOrEqual(3);
  } finally {
    await dropScene(page);
  }
});

test("a see-through piece behind a see-through wall shows its near side", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]');
  expect(await buildScene(page, { quality: "low" })).toBe(true);
  try {
    // Bubbletron as shipped: see-through faces in opaque sides. White's flat
    // on c4, and, as `wall` says, black's wall on c3 right in front of it,
    // its broad faces towards the camera, black's colours overridden by
    // `colors`. Read: the middle of the flat's near side, seen from 15°
    // above the table, through the wall's broad faces where there is one.
    const read = ({ flat = true, wall = false, colors = {} }) =>
      page.evaluate(
        async ([flat, wall, colors]) => {
          const s = await window.app.$scene3d();
          const { FLAT_SIZE: size, FLAT_THICKNESS: t } = s.dimensions;
          const { scene } = window.__scene;
          const theme = window.app.$store.getters["ui/theme"]("bubbletron");
          scene.setTheme(
            s.theme.sceneTheme({
              ...theme,
              colors: { ...theme.colors, ...colors },
            })
          );
          const piece = (id, color, kind, z, yaw = 0) => ({
            id,
            color,
            kind,
            square: null,
            x: -0.5,
            y: 0,
            z,
            yaw,
          });
          scene.setPieces(
            [
              ...(flat ? [piece("1f1", 1, "flat", -0.5)] : []),
              ...(wall ? [piece("2f1", 2, "wall", 0.5, Math.PI / 2)] : []),
            ],
            { 1: { flat: 30, cap: 1 }, 2: { flat: 30, cap: 1 } }
          );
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
          const point = [-0.5, t / 2, -0.5 + size / 2];
          const make = (x, y) =>
            s.camera.cameraFor({
              matrix: s.camera.cssMatrix({
                turntable: [0, 75],
                scale: 6,
                x,
                y,
              }),
              metrics,
              layout,
              perspective: 0,
            });
          const at = s.camera.project(make(0, 0), point);
          const camera = make(400 - at[0], 250 - at[1]);
          scene.setCamera(camera);
          return scene
            .readPixel(...s.camera.project(camera, point))
            .slice(0, 3);
        },
        [flat, wall, colors]
      );
    const differ = (p, q) =>
      Math.max(...[0, 1, 2].map((c) => Math.abs(p[c] - q[c])));
    const { colors } = await page.evaluate(() =>
      window.app.$store.getters["ui/theme"]("bubbletron")
    );
    // Its alpha, as shipped (0.8)
    const faceAlpha = parseInt(colors.player2flat.slice(7, 9), 16) / 255;
    expect(faceAlpha).toBeLessThan(1);
    // The flat's near side, outside, with nothing in front of it
    const alone = await read({});
    // The wall's broad face, opaque, with nothing behind it
    const face = await read({
      flat: false,
      wall: true,
      colors: { player2flat: colors.player2flat.slice(0, 7) },
    });
    // Through the wall as shipped: its face over the flat's near side
    const through = await read({ wall: true });
    const wanted = [0, 1, 2].map(
      (c) => faceAlpha * face[c] + (1 - faceAlpha) * alone[c]
    );
    expect(
      differ(through, wanted),
      `through the wall: ${through}, wanted ${wanted.map(Math.round)} ` +
        `(the flat's near side ${alone}, the wall's face ${face})`
    ).toBeLessThanOrEqual(3);
    // and a wall wholly see-through hides nothing, even a flat whose sides
    // are see-through too (and so drawn by its near surface only)
    const glassSides = { player1special: "#e055c399" };
    const glassAlone = await read({ colors: glassSides });
    const clear = await read({
      wall: true,
      colors: {
        ...glassSides,
        player2flat: "#00000000",
        player2special: "#00000000",
        player2border: "#00000000",
      },
    });
    expect(
      differ(clear, glassAlone),
      `through an invisible wall: ${clear}, alone ${glassAlone}`
    ).toBeLessThanOrEqual(3);
  } finally {
    await dropScene(page);
  }
});

// The draw calls of classic's frames below: the one that draws the shadow
// maps, and a still one. As at 9d949a20, before see-through colours were
// drawn as glass, but for the shadow maps with Fade, which no longer draw the
// near surfaces (89 then); and since task 36 (PCF) the shadow maps draw only
// what casts a shadow, with no blur passes (65 and 79 under VSM).
const CLASSIC_CALLS = {
  "full 0,0": { first: 40, still: 10 },
  "full 0.3,0.9": { first: 10, still: 10 },
  "fade 0,0": { first: 44, still: 14 },
  "fade 0.3,0.9": { first: 14, still: 14 },
};
test("an opaque theme takes none of the see-through pieces' extra passes", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  // A mid-game position with a stack taller than the carry limit, so that
  // Fade has pieces to fade
  await loadPTN(
    page,
    '[Size "6"]\n[TPS "x2,2,x3/x,1,21,2S,x2/x,12,1C,x,2,x/2,x,121,2C,1,x/x,1,x,2,x2/1,x,21212121,x3 1 14"]'
  );
  expect(await buildScene(page, { quality: "low" })).toBe(true);
  try {
    // classic, Full Size and Fade, from above and tilted: the frame that
    // draws the shadow maps, and one that doesn't
    const frames = await page.evaluate(async () => {
      const s = await window.app.$scene3d();
      const { state, getters } = window.app.$store;
      const { scene, camera } = window.__scene;
      scene.setTheme(s.theme.sceneTheme(getters["ui/theme"]("classic")));
      const out = {};
      for (const buried of ["full", "fade"]) {
        scene.setPieces(
          s.layout.pieceTransforms({
            pieces: state.game.board.pieces,
            config: state.game.config,
            transform: [0, 0],
            showUnplayed: true,
            buried,
          }),
          state.game.config.pieceCounts
        );
        for (const rotation of [
          [0, 0],
          [0.3, 0.9],
        ]) {
          scene.setCamera(camera(rotation));
          const stats = () => {
            const {
              faded,
              seeThrough,
              nearSurfaces,
              innerSides,
              seeThroughShadows,
              calls,
            } = scene.stats();
            return {
              faded,
              seeThrough,
              nearSurfaces,
              innerSides,
              seeThroughShadows,
              calls,
            };
          };
          scene.readPixel(1, 1);
          const first = stats();
          scene.setCamera(camera([rotation[0], rotation[1] + 0.001]));
          scene.readPixel(1, 1);
          out[`${buried} ${rotation}`] = { first, still: stats() };
        }
      }
      return out;
    });
    // No solid piece's material is see-through, so none has its near
    // surface, its opaque sides or its see-through shadow drawn: only the
    // faded pieces' near surfaces, one for each faded mesh (white's and
    // black's flats: two pieces buried in the tall stack).
    const pinned = (faded) => ({
      faded: faded ? 2 : 0,
      seeThrough: 0,
      nearSurfaces: faded ? 2 : 0,
      innerSides: 0,
      seeThroughShadows: 0,
    });
    for (const [name, { first, still }] of Object.entries(frames)) {
      const faded = name.startsWith("fade");
      const { calls: firstCalls, ...firstRest } = first;
      const { calls: stillCalls, ...stillRest } = still;
      expect(firstRest, name).toEqual(pinned(faded));
      expect(stillRest, name).toEqual(pinned(faded));
      expect({ first: firstCalls, still: stillCalls }, name).toEqual(
        CLASSIC_CALLS[name]
      );
    }
  } finally {
    await dropScene(page);
  }
});

test("a faded pile casts no shadow", async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]');
  expect(await buildScene(page)).toBe(true);
  try {
    // Six faded white flats piled on c3, or none: the board round the
    // pile, just past its edge on every side from above, and on the near
    // half, which the pile doesn't cover, tilted
    const read = (pile) =>
      page.evaluate(async (pile) => {
        const s = await window.app.$scene3d();
        const { FLAT_SIZE: size, FLAT_THICKNESS: t } = s.dimensions;
        const { scene, project } = window.__scene;
        const classic = window.app.$store.getters["ui/theme"]("classic");
        scene.setTheme(s.theme.sceneTheme(classic));
        scene.setPieces(
          pile
            ? [0, 1, 2, 3, 4, 5].map((level) => ({
                id: "1f" + (level + 1),
                color: 1,
                kind: "flat",
                square: null,
                x: -0.5,
                y: level * t,
                z: 0.5,
                yaw: 0,
                faded: true,
              }))
            : [],
          { 1: { flat: 30, cap: 1 }, 2: { flat: 30, cap: 1 } }
        );
        const out = [];
        for (const rotation of [
          [0, 0],
          [0, 0.6],
        ]) {
          // (orthographic, so that the pile's top covers no more of the
          // board than its base)
          scene.setCamera(window.__scene.camera(rotation, 0));
          for (let i = 0; i < 8; i++) {
            const angle = (i / 8) * 2 * Math.PI;
            if (rotation[1] && Math.sin(angle) < 0) continue;
            const reach = size / 2 + 0.08 + 0.15 * (i % 2);
            const [r, g, b] = scene.readPixel(
              ...project(
                rotation,
                [
                  -0.5 + reach * Math.cos(angle),
                  0.001,
                  0.5 + reach * Math.sin(angle),
                ],
                0
              )
            );
            out.push(0.2126 * r + 0.7152 * g + 0.0722 * b);
          }
        }
        return out;
      }, pile);
    const bare = await read(false);
    const piled = await read(true);
    piled.forEach((level, i) =>
      expect(
        Math.abs(level - bare[i]),
        `beside the pile ${i}: ${level.toFixed(1)}, bare ${bare[i].toFixed(1)}`
      ).toBeLessThanOrEqual(2)
    );
  } finally {
    await dropScene(page);
  }
});

// A capstone's stack contact reaches as far past it as a wall's does past
// its foot. Black's wall (b3) and black's capstone (d3), each on a white
// flat, seen low and close from in front and a little to the left, as in
// Craig's screenshot: down each column across the middle of each one's
// base, the flat from where it shows below the piece is darkened as much
// under the capstone as under the wall, at Disorder 0 and 1. And what each
// flat is given of what lies on it: its own outline, and its reach over
// the flat's rounded edge, lying FLAT_RADIUS past where the piece touches
// the flat for both (a wall's rounded foot, a capstone's chamfered base).
// That is the overhang's rule, measured without task 27's softening and
// fading (stackSoften 0, stackFade 0). With them, as drawn: the capstone's
// dark, which lies farther below it than a wall's under its foot, is
// fainter than that, but still clearly dark, and the wall's, in its
// groove, much as without. (Measured under software rendering, as the
// share of the light taken: the capstone's 0.28 against 0.42 without at
// Disorder 0, 0.28 against 0.53 at Disorder 1; the wall's 0.46 against
// 0.47.)
test("a capstone's stack contact reaches past it as a wall's does", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x,12S,x,12C,x2/x6/x6 1 3"]');
  expect(await buildScene(page, { shadowSize: 1024 })).toBe(true);
  try {
    for (const stacking of [0, 1]) {
      const result = await page.evaluate(async (stacking) => {
        const s = await window.app.$scene3d();
        const { scene } = window.__scene;
        const { state } = window.app.$store;
        scene.setPieces(
          s.layout.pieceTransforms({
            pieces: state.game.board.pieces,
            config: state.game.config,
            transform: [0, 0],
            showUnplayed: false,
            buried: "full",
            stacking,
          }),
          state.game.config.pieceCounts
        );
        const shot = scene.snapshot();
        const sub = (a, b) => a.map((v, i) => v - b[i]);
        const unit = (a) => a.map((v) => v / Math.hypot(...a));
        const cross = (a, b) => [
          a[1] * b[2] - a[2] * b[1],
          a[2] * b[0] - a[0] * b[2],
          a[0] * b[1] - a[1] * b[0],
        ];
        const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
        // Seen from `eye` toward `target`, at 30°, on the 800 x 500 canvas
        const view = (eye, target) => {
          const z = unit(sub(eye, target));
          const x = unit(cross([0, 1, 0], z));
          const y = cross(z, x);
          const k = Math.sqrt(x[0] + y[1] + z[2] + 1) * 2;
          const f = 1 / Math.tan(Math.PI / 12);
          return {
            camera: {
              fov: 30,
              aspect: 1.6,
              near: 0.02,
              far: 100,
              position: eye,
              quaternion: [
                (y[2] - z[1]) / k,
                (z[0] - x[2]) / k,
                (x[1] - y[0]) / k,
                0.25 * k,
              ],
            },
            project: (p) => {
              const r = sub(p, eye);
              const depth = -dot(r, z);
              return [
                400 + (dot(r, x) / depth) * f * 250,
                250 - (dot(r, y) / depth) * f * 250,
              ];
            },
          };
        };
        const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const out = { footprints: shot.stackFootprints || [] };
        for (const kind of ["wall", "cap"]) {
          const upper = shot.pieces.find((p) => p.kind === kind);
          const eye = [upper.x - 0.25, 0.42, upper.z + 0.9];
          const { camera, project } = view(eye, [
            upper.x - 0.05,
            0.2,
            upper.z + 0.1,
          ]);
          scene.setCamera(camera);
          const read = () => scene.readPixels(0, 0, 800, 500).map(lum);
          const on = read();
          scene.setTuning({ stackSoften: 0, stackFade: 0 });
          const plain = read();
          scene.setTuning({ stackStrength: 0 });
          const off = read();
          scene.setTuning({});
          // Its base's middle, and a little way up it, on screen
          const base = project([upper.x, upper.y + 0.03, upper.z]);
          const [, up] = project([upper.x, upper.y + 0.15, upper.z]);
          const [left] = project([upper.x - 0.12, upper.y, upper.z]);
          const [right] = project([upper.x + 0.12, upper.y, upper.z]);
          // How many pixels down the reach runs there
          const [, reach] = project([upper.x, upper.y, upper.z + 0.03]);
          const band = Math.max(4, Math.round(Math.abs(reach - base[1])));
          const columns = [];
          for (let x = Math.round(left); x <= Math.round(right); x += 4) {
            // Down from the piece to the first pixel of the white flat
            let y = Math.round(up);
            while (y < 499 && off[y * 800 + x] < 100) y++;
            let sum = 0;
            let plainSum = 0;
            for (let k = 1; k <= band; k++) {
              const i = (y + k) * 800 + x;
              sum += 1 - on[i] / off[i];
              plainSum += 1 - plain[i] / off[i];
            }
            columns.push([sum / band, plainSum / band]);
          }
          const mean = (j) =>
            columns.reduce((a, c) => a + c[j], 0) / columns.length;
          out[kind] = {
            columns: columns.length,
            band,
            dark: mean(0),
            plain: mean(1),
          };
        }
        return out;
      }, stacking);
      const label = `Disorder ${stacking}: ${JSON.stringify(result)}`;
      expect(result.wall.columns, label).toBeGreaterThan(10);
      expect(result.cap.columns, label).toBeGreaterThan(10);
      expect(result.wall.plain, label).toBeGreaterThan(0.2);
      expect(
        Math.abs(result.cap.plain - result.wall.plain) / result.wall.plain,
        label
      ).toBeLessThan(0.25);
      // As drawn: the capstone's fainter, still clearly dark; the wall's
      // much as without. (Measured: the capstone's 0.67 of its plain at
      // Disorder 0, 0.53 at Disorder 1; the wall's 0.98. Each bound about
      // 0.08 outside the nearest measurement; soften 0 and fade 0 give 1.)
      expect(result.cap.dark, label).toBeLessThan(0.75 * result.cap.plain);
      expect(result.cap.dark, label).toBeGreaterThan(0.45 * result.cap.plain);
      expect(result.wall.dark, label).toBeGreaterThan(0.9 * result.wall.plain);
      // What each flat is given: the outline its top's shade is measured
      // from, the piece's own (a wall 0.1875 by 0.5, rounded 0.05; a
      // capstone a circle of 0.25); and its reach over the flat's rounded
      // edge, FLAT_RADIUS (0.05) past where it touches: the wall's own
      // outline, the capstone's 0.25 - 0.02 + 0.05
      const byKind = (kind) =>
        result.footprints.find((f) => f.kind === kind) || {};
      const wall = byKind("wall");
      const cap = byKind("cap");
      const shape = (f) => f && [f.width, f.depth, f.radius];
      expect(shape(wall.outline), label).toEqual([0.1875, 0.5, 0.05]);
      expect(shape(wall.reach), label).toEqual([0.1875, 0.5, 0.05]);
      expect(shape(cap.outline), label).toEqual([0.5, 0.5, 0.25]);
      shape(cap.reach).forEach((v, i) =>
        expect(v, label).toBeCloseTo([0.56, 0.56, 0.28][i], 9)
      );
    }
  } finally {
    await page.evaluate(
      () => window.__scene && window.__scene.scene.setTuning({})
    );
    await dropScene(page);
  }
});

// The stack contact softens and fades the farther below the piece on it it
// lies (task 27, Craig's screenshot: a capstone on a flat, its shade on the
// flat as crisp where it wraps over the flat's rounded edge as on its top),
// within a bounded reach. White's flat under black's capstone (c3), and
// white's flat under black's flat (d3), each path seen close: how much the
// contact leaves of the light (drawn with it over drawn without it, the
// board's and the stack's contact both off), point by point along the
// flat's surface. Near: on the flat's top, out from under the capstone
// toward the flat's corner. Far: from the flat's top straight out over its
// rounded edge and down its side, at the middle of a side and 10° off it,
// where the capstone's round base overhangs the edge. Joint: the same down
// the flat under the flat. How wide each edge is: how far along the
// surface the shade rises from 10% to 90% of the way from its darkest to
// none; and how deep below the upper piece's base it reaches (still 2%
// dark). Measured under software rendering (SwiftShader, Medium; Low and
// High alike for the near and far widths; not yet on a GPU), in squares:
// near 0.018 before and after; far 0.009-0.010 before (the overhang's ease
// cut it short: crisper than near), 0.037-0.040 after; the capstone's
// reach 0.028-0.030 before, 0.051 after; the joint's reach 0.025 before,
// 0.024 after, nowhere darker than before.
test("the stack contact softens down a flat's edge, and stays tight on its top", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x2,12C,12,x2/x6/x6 1 3"]');
  expect(await buildScene(page, { shadowSize: 1024 })).toBe(true);
  try {
    const profiles = await page.evaluate(async () => {
      const s = await window.app.$scene3d();
      const { scene } = window.__scene;
      const { state } = window.app.$store;
      scene.setPieces(
        s.layout.pieceTransforms({
          pieces: state.game.board.pieces,
          config: state.game.config,
          transform: [0, 0],
          showUnplayed: false,
          buried: "full",
          stacking: 0,
        }),
        state.game.config.pieceCounts
      );
      const { pieces } = scene.snapshot();
      const cap = pieces.find((p) => p.kind === "cap");
      // (the upper flat on d3)
      const flat = pieces
        .filter((p) => p.kind === "flat" && Math.abs(p.x - cap.x) > 0.5)
        .sort((a, b) => b.y - a.y)[0];
      const sub = (a, b) => a.map((v, i) => v - b[i]);
      const unit = (a) => a.map((v) => v / Math.hypot(...a));
      const cross = (a, b) => [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
      ];
      const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      // Seen from `eye` toward `target`, at 30°, on the 800 x 500 canvas
      const view = (eye, target) => {
        const z = unit(sub(eye, target));
        const x = unit(cross([0, 1, 0], z));
        const y = cross(z, x);
        const k = Math.sqrt(x[0] + y[1] + z[2] + 1) * 2;
        const f = 1 / Math.tan(Math.PI / 12);
        return {
          camera: {
            fov: 30,
            aspect: 1.6,
            near: 0.02,
            far: 100,
            position: eye,
            quaternion: [
              (y[2] - z[1]) / k,
              (z[0] - x[2]) / k,
              (x[1] - y[0]) / k,
              0.25 * k,
            ],
          },
          project: (p) => {
            const r = sub(p, eye);
            const depth = -dot(r, z);
            return [
              400 + (dot(r, x) / depth) * f * 250,
              250 - (dot(r, y) / depth) * f * 250,
            ];
          },
        };
      };
      const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
      let { x: cx, y: top, z: cz } = cap;
      // The point `along` the flat's surface from its middle, in the
      // direction `angle` from +z: across its top, round its rounding
      // (0.05, from 0.2 out at a side's middle), then down its side
      const surface = (angle, along) => {
        const ux = Math.sin(angle);
        const uz = Math.cos(angle);
        const flatTop = 0.2 / Math.max(Math.abs(ux), Math.abs(uz));
        if (along <= flatTop) {
          return [cx + ux * along, top, cz + uz * along];
        }
        const a = along - flatTop;
        const quarter = (0.05 * Math.PI) / 2;
        const phi = Math.min(a, quarter) / 0.05;
        const r = flatTop + 0.05 * Math.sin(phi);
        const y = top - 0.05 + 0.05 * Math.cos(phi) - Math.max(0, a - quarter);
        return [cx + ux * r, y, cz + uz * r];
      };
      const paths = {
        near: {
          angle: Math.PI / 4,
          from: 0.235,
          length: 0.07,
          eye: [cx + 0.7, top + 0.7, cz + 0.7],
          target: [cx + 0.2, top, cz + 0.2],
        },
        far: {
          angle: 0,
          from: 0.2,
          length: 0.12,
          eye: [cx + 0.15, top + 0.15, cz + 0.95],
          target: [cx, top - 0.05, cz + 0.25],
        },
        far10: {
          angle: 0.17,
          from: 0.2,
          length: 0.12,
          eye: [cx + 0.3, top + 0.15, cz + 0.95],
          target: [cx + 0.04, top - 0.05, cz + 0.25],
        },
      };
      paths.joint = { angle: 0, from: 0.2, length: 0.16, under: flat };
      const out = {};
      for (const [name, path] of Object.entries(paths)) {
        if (path.under) {
          ({ x: cx, y: top, z: cz } = path.under);
          path.eye = [cx + 0.15, top + 0.1, cz + 0.95];
          path.target = [cx, top - 0.06, cz + 0.25];
        }
        const { camera, project } = view(path.eye, path.target);
        scene.setCamera(camera);
        scene.setTuning({});
        const on = scene.readPixels(0, 0, 800, 500).map(lum);
        // (as before task 27: no softening, no fading)
        scene.setTuning({ stackSoften: 0, stackFade: 0 });
        const before = scene.readPixels(0, 0, 800, 500).map(lum);
        scene.setTuning({ stackStrength: 0, contactStrength: 0 });
        const off = scene.readPixels(0, 0, 800, 500).map(lum);
        scene.setTuning({});
        const rows = [];
        for (let k = 0; k <= Math.round(path.length * 1000); k++) {
          const along = k / 1000;
          const [x, y] = project(surface(path.angle, path.from + along));
          const i = Math.round(y) * 800 + Math.round(x);
          // (the white flat, not the black piece in front of it)
          if (off[i] > 40) {
            rows.push([along, on[i] / off[i], before[i] / off[i]]);
          }
        }
        out[name] = rows;
      }
      return out;
    });
    // From its darkest, how far along it rises 10% and 90% of the way to
    // none; and how dark that is
    const edge = (rows) => {
      let darkest = 0;
      rows.forEach(([, v], i) => {
        if (v < rows[darkest][1]) darkest = i;
      });
      const low = rows[darkest][1];
      const at = (share) =>
        rows.slice(darkest).find(([, v]) => v >= low + share * (1 - low));
      const [from] = at(0.1) || [NaN];
      const [to] = at(0.9) || [NaN];
      // How deep below the upper piece's base the last point 2% dark lies
      // (`along` from the side's top, round the 0.05 rounding, then down)
      const dark = rows.filter(([, v]) => v < 0.98);
      const last = dark.length ? dark[dark.length - 1][0] : 0;
      const quarter = (0.05 * Math.PI) / 2;
      const reach =
        0.05 * (1 - Math.cos(Math.min(last, quarter) / 0.05)) +
        Math.max(0, last - quarter);
      // How much darker than before task 27 it is anywhere
      const darker = Math.max(...rows.map(([, v, was]) => was - v));
      return { low, width: to - from, reach, darker };
    };
    const near = edge(profiles.near);
    const far = edge(profiles.far);
    const far10 = edge(profiles.far10);
    const joint = edge(profiles.joint);
    const label = JSON.stringify({ near, far, far10, joint });
    // Tight and dark where the capstone stands on the flat, as before
    expect(near.low, label).toBeLessThan(0.45);
    expect(near.width, label).toBeGreaterThan(0.01);
    expect(near.width, label).toBeLessThanOrEqual(0.022);
    expect(near.darker, label).toBeLessThan(0.01);
    // Softer where it wraps over the edge: 1.8 times as wide at least (2.0
    // to 2.2 measured), and lighter at its darkest
    expect(far.width, label).toBeGreaterThanOrEqual(1.8 * near.width);
    expect(far10.width, label).toBeGreaterThanOrEqual(1.8 * near.width);
    expect(far.low, label).toBeGreaterThan(near.low + 0.02);
    // Its reach bounded: under the capstone's overhang to 0.06 at most
    // (0.049-0.051 measured: the bound guards against the unbounded growth
    // of fix round 1's first version, 0.09, not against a few thousandths;
    // the 2% point moves by a sample, 0.001-0.003, between renderers), and
    // at a flat on a flat no deeper than before (0.03; 0.020 measured, 0.025
    // before) and nowhere more than a trace darker (0.02; about 0.01
    // measured, at the end of its ramp, which eases out over
    // STACK_CONTACT_SPILL, 0.005)
    expect(far.reach, label).toBeLessThanOrEqual(0.06);
    expect(joint.reach, label).toBeLessThanOrEqual(0.03);
    expect(joint.darker, label).toBeLessThan(0.02);
  } finally {
    await page.evaluate(
      () => window.__scene && window.__scene.scene.setTuning({})
    );
    await dropScene(page);
  }
});

// A stack of flats set askew (Stacking 1) keeps the stack contact at each
// joint bounded (task 27, fix round 2): the upper flat sits off by up to
// 0.06 and overhangs on some sides, where its dark goes as far down as the
// overhang carries it, as before task 27, and no further: softening widens
// it only below a capstone's lip (materials.js STACK_SPILL_OVER).
// Measured (GPU, Medium, each side seen from the stack's corners, the
// lamps' shadows off: task 36 fix 2): reach at most 0.0455 (0.057 before
// task 27), mean 0.021, never more than 0.0006 deeper than before at any
// side, at most 0.012 darker. (Squarely stacked read 0.022, 0.025 before
// task 27, with the shadows on, in software; not measured with them off.)
// The lamps' shadows off in every frame (shadowStrength 0), so that only
// the contact shades are measured
const ISOLATED = { shadowStrength: 0 };
test("a stack of flats set askew keeps each joint's stack contact bounded", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  // Nine two-flat stacks, a white flat under a black one: each of the lower
  // flat's four sides, two at a time from its corners, down from its top
  // at the side's middle
  await loadPTN(
    page,
    '[Size "6"]\n[TPS "x6/12,x,12,x,12,x/x6/12,x,12,x,12,x/x6/12,x,12,x,12,x 1 3"]'
  );
  expect(await buildScene(page, { shadowSize: 1024 })).toBe(true);
  try {
    const askew = await page.evaluate(async (ISOLATED) => {
      const s = await window.app.$scene3d();
      const { scene } = window.__scene;
      const { state } = window.app.$store;
      const sub = (a, b) => a.map((v, i) => v - b[i]);
      const unit = (a) => a.map((v) => v / Math.hypot(...a));
      const cross = (a, b) => [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
      ];
      const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      const view = (eye, target) => {
        const z = unit(sub(eye, target));
        const x = unit(cross([0, 1, 0], z));
        const y = cross(z, x);
        const k = Math.sqrt(x[0] + y[1] + z[2] + 1) * 2;
        const f = 1 / Math.tan(Math.PI / 12);
        return {
          camera: {
            fov: 30,
            aspect: 1.6,
            near: 0.02,
            far: 100,
            position: eye,
            quaternion: [
              (y[2] - z[1]) / k,
              (z[0] - x[2]) / k,
              (x[1] - y[0]) / k,
              0.25 * k,
            ],
          },
          project: (p) => {
            const r = sub(p, eye);
            const depth = -dot(r, z);
            return [
              400 + (dot(r, x) / depth) * f * 250,
              250 - (dot(r, y) / depth) * f * 250,
            ];
          },
        };
      };
      const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const quarter = (0.05 * Math.PI) / 2;
      const out = {};
      for (const stacking of [1]) {
        scene.setPieces(
          s.layout.pieceTransforms({
            pieces: state.game.board.pieces,
            config: state.game.config,
            transform: [0, 0],
            showUnplayed: false,
            buried: "full",
            stacking,
          }),
          state.game.config.pieceCounts
        );
        const flats = scene.snapshot().pieces.filter((p) => p.kind === "flat");
        const sides = [];
        for (const lower of flats.filter((p) => p.y < 0.01)) {
          const upper = flats.find(
            (p) =>
              p.y > 0.1 &&
              Math.abs(p.x - lower.x) < 0.2 &&
              Math.abs(p.z - lower.z) < 0.2
          );
          for (const corner of [0, 2]) {
            const c = (lower.yaw || 0) + ((corner + 0.5) * Math.PI) / 2;
            const centre = [lower.x, upper.y - 0.06, lower.z];
            const { camera, project } = view(
              [
                centre[0] + Math.sin(c) * 1.1,
                centre[1] + 0.25,
                centre[2] + Math.cos(c) * 1.1,
              ],
              centre
            );
            scene.setCamera(camera);
            scene.setTuning(ISOLATED);
            const on = scene.readPixels(0, 0, 800, 500).map(lum);
            scene.setTuning({ ...ISOLATED, stackSoften: 0, stackFade: 0 });
            const before = scene.readPixels(0, 0, 800, 500).map(lum);
            scene.setTuning({
              ...ISOLATED,
              stackStrength: 0,
              contactStrength: 0,
            });
            const off = scene.readPixels(0, 0, 800, 500).map(lum);
            scene.setTuning({});
            for (const side of [corner, corner + 1]) {
              const a = (lower.yaw || 0) + (side * Math.PI) / 2;
              const n = [Math.sin(a), 0, Math.cos(a)];
              // `along` the lower flat's surface from where its top's flat
              // part ends: round its rounding, then down its side
              const at = (along) => {
                const phi = Math.min(along, quarter) / 0.05;
                const r = 0.2 + 0.05 * Math.sin(phi);
                const y =
                  upper.y -
                  0.05 +
                  0.05 * Math.cos(phi) -
                  Math.max(0, along - quarter);
                return [lower.x + n[0] * r, y, lower.z + n[2] * r];
              };
              const rows = [];
              for (let k = 0; k <= 180; k++) {
                const along = k / 1000;
                const [x, y] = project(at(along)).map(Math.round);
                const i = y * 800 + x;
                if (off[i] > 40) {
                  const depth =
                    0.05 * (1 - Math.cos(Math.min(along, quarter) / 0.05)) +
                    Math.max(0, along - quarter);
                  rows.push([depth, on[i] / off[i], before[i] / off[i]]);
                }
              }
              // How deep the last point 2% dark lies, now and before
              const reachOf = (j) => {
                const dark = rows.filter((r) => r[j] < 0.98);
                return dark.length ? dark[dark.length - 1][0] : 0;
              };
              sides.push({
                rows: rows.length,
                reach: reachOf(1),
                before: reachOf(2),
                darker: Math.max(0, ...rows.map((r) => r[2] - r[1])),
              });
            }
          }
        }
        out[stacking] = sides;
      }
      return out;
    }, ISOLATED);
    const summary = (sides) => ({
      sides: sides.length,
      rows: Math.min(...sides.map((x) => x.rows)),
      reach: Math.max(...sides.map((x) => x.reach)),
      mean: sides.reduce((a, x) => a + x.reach, 0) / sides.length,
      before: Math.max(...sides.map((x) => x.before)),
      deeper: Math.max(...sides.map((x) => x.reach - x.before)),
      darker: Math.max(...sides.map((x) => x.darker)),
    });
    const disordered = summary(askew[1]);
    const label = JSON.stringify(disordered);
    expect(disordered.sides, label).toBe(36);
    expect(disordered.rows, label).toBeGreaterThan(60);
    // Bounded in reach, and never deeper than before task 27 by more than a
    // few samples (0.001 measured).
    // Measured with the lamps' shadows off (ISOLATED, task 36 fix 2): the
    // contact as Craig approved it (b01ae27f) reaches 0.0455 there, the same
    // to 7 digits as at 07b0ed44 and 4a6d45d2. The 0.036 to 0.0425 measured
    // before with the shadows on was the lamps' self-shading of the lower
    // flat's side (VSM's, then PCF's), which darkened the frame the reach is
    // taken against and held the ratio down; PCF's taps no longer reach the
    // side (lights.js SHADOW_FOOT), so it read the contact's own 0.0455
    // against a bar set under that artefact. Bounded at 0.047: 0.0015, a
    // sample and a half, over the approved build's.
    expect(disordered.reach, label).toBeLessThanOrEqual(0.047);
    expect(disordered.deeper, label).toBeLessThanOrEqual(0.004);
    expect(disordered.darker, label).toBeLessThan(0.02);
  } finally {
    await page.evaluate(
      () => window.__scene && window.__scene.scene.setTuning({})
    );
    await dropScene(page);
  }
});

// The contact shades take the shine with them: a surface a piece stands
// on, hidden from the light, reflects neither the lamps nor the room. A
// glossy white flat (Clearcoat 1, Roughness 0.1) under black's wall (b3)
// and under black's capstone (d3), and a glossy board under a lone flat
// (f3), each seen low and close, at Quality Low, Medium and High. For each
// pixel, how much the contact leaves of its light is read from the same
// scene drawn matte (no shine: the light left there with the contact over
// the light there without it, in linear light); drawn glossy, no pixel in
// the shade is brighter than that share of what it is without the
// contact, as the diffuse light is.
test("the contact shades take the shine with them", async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x,12S,x,12C,x,1/x6/x6 1 3"]');
  for (const quality of ["low", "medium", "high"]) {
    expect(await buildScene(page, { shadowSize: 1024, quality })).toBe(true);
    try {
      const result = await page.evaluate(async () => {
        const { scene } = window.__scene;
        const { getters } = window.app.$store;
        const sub = (a, b) => a.map((v, i) => v - b[i]);
        const unit = (a) => a.map((v) => v / Math.hypot(...a));
        const cross = (a, b) => [
          a[1] * b[2] - a[2] * b[1],
          a[2] * b[0] - a[0] * b[2],
          a[0] * b[1] - a[1] * b[0],
        ];
        const look = (eye, target) => {
          const z = unit(sub(eye, target));
          const x = unit(cross([0, 1, 0], z));
          const y = cross(z, x);
          const k = Math.sqrt(x[0] + y[1] + z[2] + 1) * 2;
          return {
            fov: 30,
            aspect: 1.6,
            near: 0.02,
            far: 100,
            position: eye,
            quaternion: [
              (y[2] - z[1]) / k,
              (z[0] - x[2]) / k,
              (x[1] - y[0]) / k,
              0.25 * k,
            ],
          };
        };
        const linear = (c) => {
          const v = c / 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        };
        const lum = ([r, g, b]) =>
          0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
        const materials = (gloss) => {
          const set = JSON.parse(JSON.stringify(getters["ui/materials"]));
          const look = gloss
            ? { texture: "none", roughness: 0.1, clearcoat: 1 }
            : { texture: "none", roughness: 1, clearcoat: 0 };
          set.pieces[1].flat = { ...set.pieces[1].flat, ...look };
          set.board1 = { ...set.board1, ...look };
          set.board2 = { ...set.board2, ...look };
          return set;
        };
        const read = () => scene.readPixels(0, 0, 800, 500).map(lum);
        const views = [
          ["wall", look([-1.75, 0.42, 1.4], [-1.55, 0.2, 0.6])],
          ["capstone", look([0.25, 0.42, 1.4], [0.45, 0.2, 0.6])],
          ["board", look([2.3, 0.55, 1.55], [2.45, 0.0, 0.8])],
        ];
        const out = [];
        for (const [name, camera] of views) {
          scene.setCamera(camera);
          const shots = {};
          for (const gloss of [false, true]) {
            scene.setMaterials(materials(gloss));
            scene.setTuning({});
            const on = read();
            scene.setTuning({ stackStrength: 0, contactStrength: 0 });
            const off = read();
            shots[gloss ? "gloss" : "matte"] = { on, off };
          }
          scene.setTuning({});
          // The pixels the contact shades (30% or more of their light
          // taken, read from the matte scene), each with the same all round
          // it, so that no edge between two surfaces is read; and none the
          // glossy scene saturates without the contact
          const { matte, gloss } = shots;
          const left = matte.on.map((v, i) =>
            matte.off[i] < 0.02 ? 2 : v / matte.off[i]
          );
          let band = 0;
          let worst = 0;
          for (let y = 2; y < 498; y++) {
            for (let x = 2; x < 798; x++) {
              const i = y * 800 + x;
              if (left[i] >= 0.7 || gloss.off[i] >= 0.98) continue;
              let inside = true;
              for (let dy = -2; dy <= 2 && inside; dy++) {
                for (let dx = -2; dx <= 2; dx++) {
                  if (left[i + dy * 800 + dx] >= 0.7) {
                    inside = false;
                    break;
                  }
                }
              }
              if (!inside) continue;
              band++;
              // How far over the share the contact leaves it is, as a
              // share of what it is without the contact
              worst = Math.max(
                worst,
                (gloss.on[i] - left[i] * gloss.off[i]) / gloss.off[i]
              );
            }
          }
          out.push({ name, band, worst });
        }
        scene.setMaterials(null);
        return out;
      });
      result.forEach(({ name, band, worst }) => {
        const label = `${quality}, ${name}: ${band} shaded pixels, worst ${worst}`;
        expect(band, label).toBeGreaterThan(100);
        expect.soft(worst, label).toBeLessThan(0.05);
      });
    } finally {
      await page.evaluate(
        () => window.__scene && window.__scene.scene.setTuning({})
      );
      await dropScene(page);
    }
  }
});

// The stack contact's overhang (materials.js STACK_FRAGMENT) acts only
// under the outline of the piece on top, which hides it from above: from
// straight above, every pixel is as it was before the overhang was drawn,
// round a capstone, a wall and a flat each on a flat, at Disorder 0 and 1.
// Compared with the same scene drawn with the overhang off
// (setStackOverhang(false)), which is the contact as it was before it: the
// only term the overhang adds is multiplied by that switch, and the
// outline the top's shade is measured from is the same in both. The four
// corners of the flat showing round the capstone are read on their own as
// well. And a flat squarely on a flat, at Disorder 0, from the low view
// and the default view, is as it was too: no overhang there at all.
const overhangDiff = (page, views) =>
  page.evaluate(async (views) => {
    const { scene } = window.__scene;
    const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const out = [];
    for (const view of views) {
      scene.setCamera(view.camera);
      const read = () => scene.readPixels(0, 0, 800, 500).map(lum);
      scene.setStackOverhang(true);
      const on = read();
      scene.setStackOverhang(false);
      const off = read();
      scene.setStackOverhang(true);
      let max = 0;
      let count = 0;
      on.forEach((v, i) => {
        const d = Math.abs(v - off[i]);
        max = Math.max(max, d);
        if (d > 0) count++;
      });
      out.push({
        name: view.name,
        max,
        count,
        spots: (view.spots || []).map(([x, y]) => [
          Math.round(on[Math.floor(y) * 800 + Math.floor(x)]),
          Math.round(off[Math.floor(y) * 800 + Math.floor(x)]),
        ]),
      });
    }
    return out;
  }, views);
test("from straight above the stack contact's overhang changes nothing", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  // b3 black's wall, d3 black's capstone, f3 black's flat, each on white
  await loadPTN(
    page,
    '[Size "6"]\n[TPS "x6/x6/x6/x,12S,x,12C,x,12/x6/x6 1 3"]'
  );
  expect(await buildScene(page, { shadowSize: 1024 })).toBe(true);
  try {
    for (const stacking of [0, 1]) {
      const views = await page.evaluate(async (stacking) => {
        const s = await window.app.$scene3d();
        const { scene } = window.__scene;
        const { state } = window.app.$store;
        scene.setPieces(
          s.layout.pieceTransforms({
            pieces: state.game.board.pieces,
            config: state.game.config,
            transform: [0, 0],
            showUnplayed: false,
            buried: "full",
            stacking,
          }),
          state.game.config.pieceCounts
        );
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
        const shot = scene.snapshot().pieces;
        return ["b3", "d3", "f3"].map((square) => {
          const lower = shot.find((p) => p.square === square && p.y === 0);
          const make = (x, y) =>
            s.camera.cameraFor({
              matrix: s.camera.cssMatrix({
                rotation: [0, 0],
                scale: 6,
                x,
                y,
              }),
              metrics,
              layout,
              perspective: 0,
            });
          const centre = [lower.x, 0.1875, lower.z];
          const at = s.camera.project(make(0, 0), centre);
          const camera = make(400 - at[0], 250 - at[1]);
          // The flat's four corners, just inside its rounding
          const c = Math.cos(lower.yaw || 0);
          const n = Math.sin(lower.yaw || 0);
          const spots = [
            [1, 1],
            [1, -1],
            [-1, 1],
            [-1, -1],
          ].map(([u, v]) => {
            const k = 0.21;
            const x = u * k * c + v * k * n;
            const z = -u * k * n + v * k * c;
            return s.camera.project(camera, [lower.x + x, 0.1875, lower.z + z]);
          });
          return { name: `${square} from above`, camera, spots };
        });
      }, stacking);
      const result = await overhangDiff(page, views);
      result.forEach(({ name, max, count, spots }) => {
        const label = `Disorder ${stacking}, ${name}: ${count} pixels differ, by up to ${max}; corners ${JSON.stringify(
          spots
        )}`;
        expect(max, label).toBe(0);
        spots.forEach(([on, off]) => expect(on, label).toBe(off));
      });
    }
    // And the capstone's ring across the flat's top is measured from its
    // own outline, 0.25, as a wall's is from its: from straight above, at
    // Disorder 0, on the flat's diagonals, dark just past the outline and
    // clear past it by more than the reach (against the same pixels with
    // no stack contact)
    const ring = await page.evaluate(async () => {
      const s = await window.app.$scene3d();
      const { scene } = window.__scene;
      const { state } = window.app.$store;
      scene.setPieces(
        s.layout.pieceTransforms({
          pieces: state.game.board.pieces,
          config: state.game.config,
          transform: [0, 0],
          showUnplayed: false,
          buried: "full",
          stacking: 0,
        }),
        state.game.config.pieceCounts
      );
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
      const cap = scene.snapshot().pieces.find((p) => p.kind === "cap");
      const make = (x, y) =>
        s.camera.cameraFor({
          matrix: s.camera.cssMatrix({ rotation: [0, 0], scale: 10, x, y }),
          metrics,
          layout,
          perspective: 0,
        });
      const at = s.camera.project(make(0, 0), [cap.x, 0.1875, cap.z]);
      const camera = make(400 - at[0], 250 - at[1]);
      scene.setCamera(camera);
      const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const read = (r) =>
        [1, 3, 5, 7].map((k) => {
          const a = (k * Math.PI) / 4;
          return lum(
            scene.readPixel(
              ...s.camera.project(camera, [
                cap.x + r * Math.cos(a),
                0.1875,
                cap.z + r * Math.sin(a),
              ])
            )
          );
        });
      const shaded = { near: read(0.255), past: read(0.29) };
      scene.setTuning({ stackStrength: 0 });
      const plain = { near: read(0.255), past: read(0.29) };
      scene.setTuning({});
      return { shaded, plain };
    });
    ring.plain.near.forEach((plain, i) =>
      expect(plain - ring.shaded.near[i], JSON.stringify(ring)).toBeGreaterThan(
        20
      )
    );
    ring.plain.past.forEach((plain, i) =>
      expect(
        Math.abs(plain - ring.shaded.past[i]),
        JSON.stringify(ring)
      ).toBeLessThanOrEqual(1)
    );
    // A flat squarely on a flat, from low and close and from the default
    // view: no overhang anywhere
    const flatViews = await page.evaluate(async () => {
      const s = await window.app.$scene3d();
      const { scene, camera } = window.__scene;
      const { state } = window.app.$store;
      scene.setPieces(
        s.layout.pieceTransforms({
          pieces: state.game.board.pieces,
          config: state.game.config,
          transform: [0, 0],
          showUnplayed: false,
          buried: "full",
          stacking: 0,
        }),
        state.game.config.pieceCounts
      );
      const sub = (a, b) => a.map((v, i) => v - b[i]);
      const unit = (a) => a.map((v) => v / Math.hypot(...a));
      const cross = (a, b) => [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
      ];
      const eye = [2.25, 0.42, 1.4];
      const z = unit(sub(eye, [2.45, 0.2, 0.6]));
      const x = unit(cross([0, 1, 0], z));
      const y = cross(z, x);
      const k = Math.sqrt(x[0] + y[1] + z[2] + 1) * 2;
      return [
        {
          name: "flat on flat, low",
          camera: {
            fov: 30,
            aspect: 1.6,
            near: 0.02,
            far: 100,
            position: eye,
            quaternion: [
              (y[2] - z[1]) / k,
              (z[0] - x[2]) / k,
              (x[1] - y[0]) / k,
              0.25 * k,
            ],
          },
        },
        { name: "flat on flat, default view", camera: camera([0, 0.3]) },
      ];
    });
    const flat = await overhangDiff(page, flatViews);
    flat.forEach(({ name, max, count }) =>
      expect(max, `${name}: ${count} pixels differ, by up to ${max}`).toBe(0)
    );
  } finally {
    await page.evaluate(
      () => window.__scene && window.__scene.scene.setStackOverhang(true)
    );
    await dropScene(page);
  }
});

test("the stack contact spreads round a wall on a flat as round a flat", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  // b1: black's wall on white's flat. From straight above, orthographic, 600
  // px a square: the flat's top just beside the wall, and past the reach.
  await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x,12S,x4 1 2"]');
  expect(await buildScene(page)).toBe(true);
  const read = () =>
    page.evaluate(async () => {
      const s = await window.app.$scene3d();
      const { scene } = window.__scene;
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
      const make = (x, y) =>
        s.camera.cameraFor({
          matrix: s.camera.cssMatrix({ rotation: [0, 0], scale: 10, x, y }),
          metrics,
          layout,
          perspective: 0,
        });
      const centre = [-1.5, 0.1875, 2.5];
      const at = s.camera.project(make(0, 0), centre);
      const cam = make(400 - at[0], 250 - at[1]);
      scene.setCamera(cam);
      // Player 2's wall runs along x = -z (WALL_YAW): across it, from its
      // side, half a flat's thickness from its middle
      const half = s.dimensions.FLAT_THICKNESS / 2;
      const reach = scene.tuning().stackReach;
      const at45 = (t) => [
        centre[0] + t * Math.SQRT1_2,
        centre[1],
        centre[2] + t * Math.SQRT1_2,
      ];
      const pixel = (t) =>
        luminance(scene.readPixel(...s.camera.project(cam, at45(t))));
      // A quarter of the reach out, well within its ramp
      return {
        near: pixel(half + reach / 4),
        past: pixel(half + reach + 0.02),
      };
      function luminance([r, g, b]) {
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }
    });
  try {
    const shaded = await read();
    await page.evaluate(() =>
      window.__scene.scene.setTuning({ stackStrength: 0 })
    );
    const plain = await read();
    expect(plain.near - shaded.near).toBeGreaterThan(15);
    expect(Math.abs(plain.past - shaded.past)).toBeLessThanOrEqual(2);
  } finally {
    await dropScene(page);
  }
});

// Luminance along a line from `centre` in direction `u` (both in the room),
// from straight above, orthographic at 600 px a square, at each of `ts`
const lineFromAbove = (page, centre, u, ts) =>
  page.evaluate(
    async ([centre, u, ts]) => {
      const s = await window.app.$scene3d();
      const { scene } = window.__scene;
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
      const make = (x, y) =>
        s.camera.cameraFor({
          matrix: s.camera.cssMatrix({ rotation: [0, 0], scale: 10, x, y }),
          metrics,
          layout,
          perspective: 0,
        });
      const at = s.camera.project(make(0, 0), centre);
      const cam = make(400 - at[0], 250 - at[1]);
      scene.setCamera(cam);
      // One frame for the whole line: the box round its points, read at once
      const points = ts.map((t) =>
        s.camera
          .project(
            cam,
            centre.map((v, i) => v + u[i] * t)
          )
          .map(Math.floor)
      );
      const x0 = Math.min(...points.map((p) => p[0]));
      const y0 = Math.min(...points.map((p) => p[1]));
      const w = Math.max(...points.map((p) => p[0])) - x0 + 1;
      const h = Math.max(...points.map((p) => p[1])) - y0 + 1;
      const box = scene.readPixels(x0, y0, w, h);
      return points.map(([x, y]) => {
        const [r, g, b] = box[(y - y0) * w + (x - x0)];
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      });
    },
    [centre, u, ts]
  );

test("the room's light from above is what the lights count it as", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  // The hemisphere light gives what the room environment gave a face looking
  // up (lights.js's ROOM_UP), which no lit material takes from the room any
  // more: measured again, the room alone against the hemisphere alone
  await loadPTN(page, '[Size "6"]');
  expect(await buildScene(page)).toBe(true);
  const { measured, assumed } = await page.evaluate(() =>
    window.__scene.scene.roomUp()
  );
  expect(Math.abs(measured / assumed - 1)).toBeLessThan(0.02);
  await dropScene(page);
});

test("a stack's faces are lit from the lamp that casts its shadow", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  // A tall stack on b2, alone: each of its four sides seen face on, from
  // the default tilt's angle, turned round to it
  await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x6/x,12121212,x4/x6 1 6"]');
  expect(await buildScene(page)).toBe(true);
  const result = await page.evaluate(async () => {
    const s = await window.app.$scene3d();
    const { scene } = window.__scene;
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
    const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const [x, z] = [-1.5, 1.5];
    // The middle of the fifth flat's edge
    const y = 4.5 * s.dimensions.FLAT_THICKNESS;
    const half = s.dimensions.FLAT_SIZE / 2;
    // The lamps hang over the middle of the squares, the origin: the shadow
    // falls away from it
    const center = { x: 0, z: 0 };
    const length = Math.hypot(x - center.x, z - center.z);
    const away = [(x - center.x) / length, (z - center.z) / length];
    const view = (azimuth) =>
      s.camera.cameraFor({
        matrix: s.camera.cssMatrix({ turntable: [azimuth, 20] }),
        metrics,
        layout,
        perspective: 1200,
      });
    const views = [0, 90, 180, 270].map(view);
    const faces = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ].map(([nx, nz]) => {
      const point = [x + nx * half, y, z + nz * half];
      // The view that sees it most face on
      const cam = views
        .map((v) => {
          const [cx, , cz] = v.position;
          const dx = cx - point[0];
          const dz = cz - point[2];
          return { v, facing: (nx * dx + nz * dz) / Math.hypot(dx, dz) };
        })
        .sort((a, b) => b.facing - a.facing)[0].v;
      scene.setCamera(cam);
      return {
        toShadow: nx * away[0] + nz * away[1],
        lum: lum(scene.readPixel(...s.camera.project(cam, point))),
      };
    });
    // The shadow on the board, from straight above: out from the stack, and
    // across from it as far
    const top = s.camera.cameraFor({
      matrix: s.camera.cssMatrix({ rotation: [0, 0] }),
      metrics,
      layout,
      perspective: 0,
    });
    scene.setCamera(top);
    const board = ([ux, uz]) =>
      lum(
        scene.readPixel(
          ...s.camera.project(top, [x + ux * 0.45, 0, z + uz * 0.45])
        )
      );
    return {
      faces: faces.sort((a, b) => a.toShadow - b.toShadow),
      shadow: board(away),
      across: board([away[1], -away[0]]),
    };
  });
  // The shadow falls away from the lamps
  expect(result.across - result.shadow).toBeGreaterThan(10);
  // Every face turned from the shadow (toward the lamps) is brighter than
  // every face turned to it, by 3 levels at least. Faces turned to it equally (the stack is on a
  // diagonal, so they come in pairs) are not ordered: each pair within a
  // level and a half
  const message = JSON.stringify(result.faces);
  const lit = result.faces.filter((face) => face.toShadow < 0);
  const dark = result.faces.filter((face) => face.toShadow > 0);
  expect(lit.length, message).toBeGreaterThan(0);
  expect(dark.length, message).toBeGreaterThan(0);
  expect(
    Math.min(...lit.map((face) => face.lum)),
    message
  ).toBeGreaterThanOrEqual(Math.max(...dark.map((face) => face.lum)) + 3);
  result.faces.forEach((a) =>
    result.faces.forEach((b) => {
      if (Math.abs(a.toShadow - b.toShadow) < 1e-6) {
        expect(Math.abs(a.lum - b.lum), message).toBeLessThanOrEqual(1.5);
      }
    })
  );
  await dropScene(page);
});

test("the board's contact shade fades out smoothly round a corner, and feather doesn't move its edge", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  // White's flat on b2, alone
  await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x6/x,1,x4/x6 2 2"]');
  expect(await buildScene(page)).toBe(true);
  // Out from the flat's corner, along the diagonal away from the lamps:
  // the footprint's outline crosses it 0.3329 from the middle
  const outline = 0.25 * Math.SQRT2 - 0.05 * (Math.SQRT2 - 1);
  const centre = [-1.5, 0, 1.5];
  const u = [-Math.SQRT1_2, 0, Math.SQRT1_2];
  const ts = [...Array(60).keys()].map((i) => outline + 0.002 + i * 0.002);
  const shade = async (values) => {
    await page.evaluate(
      (values) => window.__scene.scene.setTuning(values),
      values
    );
    const shaded = await lineFromAbove(page, centre, u, ts);
    await page.evaluate(
      (values) =>
        window.__scene.scene.setTuning({ ...values, contactStrength: 0 }),
      values
    );
    const bare = await lineFromAbove(page, centre, u, ts);
    // How much the shade takes away at each point
    return bare.map((v, i) => v - shaded[i]);
  };
  try {
    for (const values of [
      // Strong and short; the defaults (Craig's tuning: a feather wider
      // than the spread); the first defaults; and a short feather on those
      { contactStrength: 0.44, contactSpread: 0.015, contactFeather: 0.015 },
      {},
      { contactStrength: 0.07, contactSpread: 0.08, contactFeather: 0.08 },
      { contactStrength: 0.3, contactSpread: 0.08, contactFeather: 0.02 },
    ]) {
      const taken = await shade({ shadowRadius: 5.5, ...values });
      const label = JSON.stringify(values);
      const spread = values.contactSpread || 0.03;
      // Falls all the way, never rising again (a level for rounding)
      taken.forEach((v, i) => {
        if (i) {
          expect(v, `${label} at ${i}`).toBeLessThanOrEqual(taken[i - 1] + 1);
        }
      });
      // and is nothing past the spread
      ts.forEach((t, i) => {
        if (t > outline + spread + 0.004) {
          expect(
            Math.abs(taken[i]),
            `${label} past at ${i}`
          ).toBeLessThanOrEqual(1);
        }
      });
      expect(taken[0], label).toBeGreaterThan(3);
      if (values.contactFeather === 0.02) {
        // Full strength until the feather begins: the edge stays put
        const inside = ts.findIndex((t) => t > outline + 0.04);
        expect(taken[inside], label).toBeGreaterThan(0.8 * taken[0]);
      }
    }
  } finally {
    await dropScene(page);
  }
});

test("a soft cast shadow fades out with no edge", async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  // White's wall on c3, alone, at a softness of 5.5, with no contact shade,
  // on paper's light board
  await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x2,1S,x3/x6/x6 2 2"]');
  // The app's shadow maps
  expect(await buildScene(page, { shadowSize: 1024 })).toBe(true);
  try {
    // On a light board, with its squares' shapes
    await page.evaluate(async () => {
      const s = await window.app.$scene3d();
      const { scene } = window.__scene;
      scene.setTheme(
        s.theme.sceneTheme(window.app.$store.getters["ui/theme"]("paper"))
      );
      scene.setTuning({ shadowRadius: 5.5, contactStrength: 0 });
    });
    // Out from the wall every 45°, from just past it to clear of its shadow
    const ts = [...Array(52).keys()].map((i) => 0.27 + i * 0.0025);
    const lines = [];
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      lines.push(
        await lineFromAbove(
          page,
          [-0.5, 0, 0.5],
          [Math.cos(a), 0, Math.sin(a)],
          ts
        )
      );
    }
    // The shadow's depth: the clear board less its darkest. A step may be
    // as large a share of it as 2.5 levels were of the 22 it was under the
    // first tuned defaults (31 under today's, so 3.5)
    const all = lines.flat();
    const depth = Math.max(...all) - Math.min(...all);
    const step = (2.5 * depth) / 22;
    lines.forEach((line, k) => {
      // Lighter and lighter (a level or so for rounding) in small steps. A
      // bias too small for the VSM map's half floats drew a dip and a step
      // of 4 here, under lighter lamps.
      line.forEach((v, i) => {
        if (i) {
          expect(v, `${k * 45}° at ${i}`).toBeGreaterThanOrEqual(
            line[i - 1] - 1.5
          );
          expect(
            v - line[i - 1],
            `${k * 45}° at ${i} (depth ${depth})`
          ).toBeLessThanOrEqual(step);
        }
      });
    });
  } finally {
    await dropScene(page);
  }
});

// From straight above, how much lighter `both` piles' shadows make the
// surface round them than the darker of `first`'s and `second`'s alone (ids
// of the scene's pieces, each list drawn alone), over the points within
// `reach` squares of the piles' middle and outside both footprints: the
// most, in levels of luminance, and where (relative to `second`'s middle)
const shadowsCombined = (page, first, second, reach = 0.7) =>
  page.evaluate(
    async ([first, second, reach]) => {
      const s = await window.app.$scene3d();
      const { scene, pieces } = window.__scene;
      const all = pieces();
      const pick = (ids) => all.filter((piece) => ids.includes(piece.id));
      const middle = (list) => [list[0].x, list[0].z];
      const [x1, z1] = middle(pick(first));
      const [x2, z2] = middle(pick(second));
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
      const make = (x, y) =>
        s.camera.cameraFor({
          matrix: s.camera.cssMatrix({ rotation: [0, 0], scale: 5, x, y }),
          metrics,
          layout,
          perspective: 0,
        });
      const centre = [(x1 + x2) / 2, 0, (z1 + z2) / 2];
      const at = s.camera.project(make(0, 0), centre);
      const cam = make(400 - at[0], 250 - at[1]);
      // A flat's footprint is 0.5 wide: a little more is left out
      const outside = (x, z, [cx, cz]) =>
        Math.abs(x - cx) > 0.27 || Math.abs(z - cz) > 0.27;
      const points = [];
      for (let x = centre[0] - reach; x <= centre[0] + reach; x += 0.01) {
        for (let z = centre[2] - reach; z <= centre[2] + reach; z += 0.01) {
          if (outside(x, z, [x1, z1]) && outside(x, z, [x2, z2])) {
            points.push([
              x,
              z,
              s.camera.project(cam, [x, 0, z]).map(Math.floor),
            ]);
          }
        }
      }
      const shown = (list) => {
        scene.setPieces(list, window.app.$store.state.game.config.pieceCounts);
        scene.setCamera(cam);
        const box = scene.readPixels(0, 0, 800, 500);
        return points.map(([, , [u, v]]) => {
          const [r, g, b] = box[v * 800 + u];
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        });
      };
      const both = shown(pick([...first, ...second]));
      const one = shown(pick(first));
      const two = shown(pick(second));
      let most = 0;
      let where = null;
      points.forEach(([x, z], i) => {
        const lighter = both[i] - Math.min(one[i], two[i]);
        if (lighter > most) {
          most = lighter;
          where = [x - x2, z - z2].map((v) => +v.toFixed(2));
        }
      });
      return { most: +most.toFixed(2), where };
    },
    [first, second, reach]
  );

test("shadows of a tall pile and a short one beside it only darken each other", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  // Six white flats on e3 and a black flat on f3; in the reserves, white's
  // first pile of six with black's beside it down to its last flat (the
  // panel as Craig saw it, 2026-12-01)
  await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x4,111111,2/x6/x6 1 2"]');
  const ids = await page.evaluate(() => {
    const { pieces } = window.app.$store.state.game.board;
    const list = Object.keys(pieces).map((id) => ({ id, ...pieces[id] }));
    const on = (square) =>
      list.filter((piece) => piece.square === square).map((piece) => piece.id);
    return { tall: on("e3"), short: on("f3") };
  });
  for (const [quality, shadowSize] of [
    ...["low", "medium", "high"].map((tier) => [
      tier,
      QUALITY[tier].shadowSize,
    ]),
  ]) {
    expect(await buildScene(page, { quality, shadowSize })).toBe(true);
    try {
      const reserve = await page.evaluate(() => {
        const all = window.__scene.pieces();
        const flats = (color) =>
          all.filter(
            (piece) =>
              !piece.square && piece.color === color && piece.kind === "flat"
          );
        // White's pile nearest the board's bottom, and black's flat at the
        // bottom of the pile beside it
        const z = Math.max(...flats(1).map((piece) => piece.z));
        return {
          tall: flats(1)
            .filter((piece) => piece.z === z)
            .map((piece) => piece.id),
          short: flats(2)
            .filter((piece) => piece.z === z && piece.y === 0)
            .map((piece) => piece.id),
        };
      });
      expect(reserve.tall.length).toBe(6);
      expect(reserve.short.length).toBe(1);
      // Never lighter than either alone, but for a level or so of rounding.
      // Under VSM's two moments the tall pile's soft edge, far nearer the
      // lamps, read as light through the flat's shadow: 6 to 10 levels.
      for (const [where, { tall, short }] of [
        ["on the panel", reserve],
        ["on the board", ids],
      ]) {
        const { most, where: at } = await shadowsCombined(page, tall, short);
        expect
          .soft(most, `${quality}, ${where}, at ${at}`)
          .toBeLessThanOrEqual(1.5);
      }
    } finally {
      await dropScene(page);
    }
  }
});

test("from straight above, the shade darkens the board style's shapes too", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b1 e6');
  expect(await buildScene(page)).toBe(true);
  const theme = await styled(page, "grid1");
  // The first whole pixel past b1's edge (0.25 from its middle), on b1's
  // inset shape, from straight above in each camera, closed in on the edge
  // (8 times, some 600 px a square) to resolve where the shade is darkest.
  // Its ramp runs from `spread - feather` to `spread` from the footprint, so
  // with the feather wider than the spread it peaks at the footprint's edge.
  // The pixel's far side, in squares from the edge, sets the least it may
  // take.
  const read = (without) =>
    page.evaluate(
      async ([theme, without]) => {
        const s = await window.app.$scene3d();
        const { scene, pieces } = window.__scene;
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
        const make = (perspective, x = 0, y = 0) =>
          s.camera.cameraFor({
            matrix: s.camera.cssMatrix({ rotation: [0, 0], scale: 8, x, y }),
            metrics,
            layout,
            perspective,
          });
        // Closed in on the edge, in the middle of the canvas
        const camera = (perspective) => {
          const at = s.camera.project(make(perspective), [-1.25, 0, 2.5]);
          return make(perspective, 400 - at[0], 250 - at[1]);
        };
        scene.setTheme(s.theme.sceneTheme(theme));
        const board = window.app.$store.state.game.board.pieces;
        const b1 = Object.keys(board).find((id) => board[id].square === "b1");
        scene.setPieces(
          pieces().filter((p) => !without || p.id !== b1),
          window.app.$store.state.game.config.pieceCounts
        );
        return [1200, 0].map((perspective) => {
          const cam = camera(perspective);
          scene.setCamera(cam);
          const [edge, y] = s.camera.project(cam, [-1.25, 0, 2.5]);
          const perSquare =
            (s.camera.project(cam, [-1.15, 0, 2.5])[0] - edge) / 0.1;
          const x = Math.ceil(edge);
          return {
            pixel: scene.readPixel(x + 0.5, y),
            far: (x + 1 - edge) / perSquare,
          };
        });
      },
      [theme, without]
    );
  expect(
    await page.evaluate(() =>
      [1200, 0].map((p) => window.__scene.camera([0, 0], p).orthographic)
    )
  ).toEqual([false, true]);
  const withPiece = await read(false);
  const without = await read(true);
  // and the same with no contact shade: what the shade alone takes away
  const look = await page.evaluate(() => window.__scene.scene.tuning());
  await page.evaluate(() =>
    window.__scene.scene.setTuning({ contactStrength: 0 })
  );
  const unshaded = await read(false);
  // What the shade takes away at `d` squares from the footprint: it
  // multiplies the sRGB values beneath it
  const taken = (d) => {
    const { contactStrength, contactSpread, contactFeather } = look;
    const t = Math.min(
      Math.max((d - (contactSpread - contactFeather)) / contactFeather, 0),
      1
    );
    return contactStrength * (1 - t * t * (3 - 2 * t));
  };
  ["perspective", "orthographic"].forEach((camera, i) => {
    const lum = (reading) => luminance(reading[i].pixel);
    // The lamps' shadow and the shade together
    expect
      .soft(lum(without) - lum(withPiece), camera)
      .toBeGreaterThanOrEqual(15);
    // The shade alone: at least what it takes at the pixel's far side, less
    // a level for rounding
    expect
      .soft(lum(unshaded) - lum(withPiece), camera)
      .toBeGreaterThanOrEqual(lum(unshaded) * taken(withPiece[i].far) - 1);
  });
  await dropScene(page);
});

test("frames are drawn on demand, and shadows only when the scene changes", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b1 e6');
  expect(await buildScene(page)).toBe(true);
  const stats = () => page.evaluate(() => window.__scene.scene.stats());
  // All of buildScene's setters made one frame between them
  await expect
    .poll(async () => (await stats()).frames, { timeout: 30000 })
    .toBe(1);
  expect((await stats()).shadowFrames).toBe(1);
  await page.waitForTimeout(600);
  expect((await stats()).frames).toBe(1); // at rest, nothing is drawn
  await page.evaluate(() => {
    const { scene, camera } = window.__scene;
    scene.setCamera(camera([0.4, 0.8]));
    scene.render();
  });
  expect(await stats()).toMatchObject({ frames: 2, shadowFrames: 1 }); // a tilt
  await page.evaluate(() => {
    const { scene, pieces } = window.__scene;
    scene.setPieces(
      pieces().slice(2),
      window.app.$store.state.game.config.pieceCounts
    );
    scene.render();
  });
  expect(await stats()).toMatchObject({ frames: 3, shadowFrames: 2 }); // a move
  await page.evaluate(() => {
    const { scene } = window.__scene;
    scene.setPaused(true);
    scene.invalidate();
  });
  await page.waitForTimeout(300);
  expect((await stats()).frames).toBe(3);
  await dropScene(page);
});

test("a scene can let its context go when it is disposed", async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  const result = await page.evaluate(async () => {
    const s = await window.app.$scene3d();
    const canvas = document.createElement("canvas");
    let lost = 0;
    const kept = s.createScene(canvas, { onContextLost: () => lost++ });
    kept.dispose();
    const keptLost = canvas.getContext("webgl2").isContextLost();
    const other = document.createElement("canvas");
    const released = s.createScene(other, { onContextLost: () => lost++ });
    released.dispose({ releaseContext: true });
    // The context-lost event is dispatched after a task
    await new Promise((resolve) => setTimeout(resolve, 100));
    return {
      keptLost,
      releasedLost: other.getContext("webgl2").isContextLost(),
      lost,
    };
  });
  expect(result).toEqual({ keptLost: false, releasedLost: true, lost: 0 });
});

test("more pieces don't cost more draws", async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b1 e6 3. Cc3 Cd4 4. Sb2 Se5');
  expect(await buildScene(page)).toBe(true);
  // Every kind of piece is on the board either way; `fewer` leaves only the
  // bottom piece of each reserve stack
  const calls = (fewer) =>
    page.evaluate((fewer) => {
      const { scene, pieces } = window.__scene;
      const all = pieces();
      scene.setPieces(
        fewer ? all.filter((p) => p.y === 0 || p.x < 3) : all,
        window.app.$store.state.game.config.pieceCounts
      );
      scene.render();
      return scene.stats().calls;
    }, fewer);
  expect(await calls(false)).toBe(await calls(true));
  await dropScene(page);
});

test("each square shows its theme's shape", async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b1 e6');
  expect(await buildScene(page)).toBe(true);
  expect(await page.evaluate(() => window.__scene.scene.stats().insets)).toBe(
    0
  ); // classic is blank
  const show = (theme) =>
    page.evaluate(async (theme) => {
      const s = await window.app.$scene3d();
      const { scene } = window.__scene;
      scene.setTheme(s.theme.sceneTheme(theme));
      scene.render();
      return scene.stats().insets;
    }, theme);
  const at = (point) =>
    page.evaluate((point) => {
      const { scene, project } = window.__scene;
      return scene.readPixel(...project([0, 0.3], point));
    }, point);
  // d3 is bare, and spans 0 to 1 in x and z
  const middle = [0.5, 0, 0.5];
  expect(await show(await styled(page, "diamonds3"))).toBe(36);
  // A circle: light in the middle, the dark ground in the corner
  expect(luminance(await at(middle))).toBeGreaterThan(
    luminance(await at([0.04, 0, 0.04])) + 10
  );
  expect(await show(await styled(page, "grid3"))).toBe(36);
  // A rounded square 0.06 in from each edge
  expect(luminance(await at(middle))).toBeGreaterThan(
    luminance(await at([0.5, 0, 0.02])) + 10
  );
  expect(luminance(await at([0.5, 0, 0.1]))).toBeGreaterThan(
    luminance(await at([0.5, 0, 0.02])) + 10
  );
  expect(await show(await styled(page, "blank"))).toBe(0);
  await dropScene(page);
});

test("dark board colours stay dark", async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]');
  expect(await buildScene(page)).toBe(true);
  // From straight above: the centres of c4 (a light square) and d4 (a dark
  // one), with what the theme gives for each
  const squares = (theme) =>
    page.evaluate(async (theme) => {
      const s = await window.app.$scene3d();
      const { scene, project } = window.__scene;
      const colors = s.theme.sceneTheme(
        window.app.$store.getters["ui/theme"](theme)
      );
      scene.setTheme(colors);
      const hex = (color) =>
        [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
      return {
        light: scene.readPixel(...project([0, 0], [-0.5, 0, -0.5])),
        dark: scene.readPixel(...project([0, 0], [0.5, 0, -0.5])),
        expected: colors.squares.map(hex),
      };
    }, theme);
  const off = (color, expected) =>
    Math.max(...color.map((value, i) => Math.abs(value - expected[i])));
  await page.evaluate(() => {
    const { scene, camera } = window.__scene;
    scene.setCamera(camera([0, 0]));
  });
  const aether = await squares("aether");
  expect(aether.expected).toEqual([
    [0, 0, 0],
    [0, 0, 0],
  ]);
  expect(Math.max(...aether.light)).toBeLessThanOrEqual(8);
  expect(Math.max(...aether.dark)).toBeLessThanOrEqual(8);
  const classic = await squares("classic");
  expect(off(classic.light, classic.expected[0])).toBeLessThanOrEqual(6);
  expect(off(classic.dark, classic.expected[1])).toBeLessThanOrEqual(6);
  // The two are only a few levels apart, so check they aren't swapped
  const sum = (color) => color[0] + color[1] + color[2];
  expect(sum(classic.light)).toBeGreaterThan(sum(classic.dark));
  await dropScene(page);
});

const NOTICE = /can't draw the 3D board/;

test("choosing 3D is what loads the scene", async ({ page }) => {
  await setUI(page, "board3D", false);
  await openApp(page, { timeout: 120000 });
  await choose(page, "2.5d");
  await page.waitForTimeout(500);
  expect(await sceneRequests(page)).toBe(0);
  await choose(page, "3d");
  // Drawing the first frame keeps the page busy, for seconds where WebGL is
  // software
  await expect
    .poll(() => sceneRequests(page), { timeout: 30000 })
    .toBeGreaterThan(0);
});

test("without WebGL the 2.5D board shows, and says so once", async ({
  page,
}) => {
  const fresh = await page.context().newPage();
  const errors = [];
  fresh.on("pageerror", (error) => errors.push(error.message));
  await fresh.addInitScript(blockWebGL);
  await openApp(fresh, { timeout: 120000 });
  // Count the notices as they appear: one that has timed out still counts
  await fresh.evaluate((source) => {
    window.__notices = 0;
    new MutationObserver((records) =>
      records.forEach((record) =>
        record.addedNodes.forEach((node) => {
          if (node.nodeType === 1 && new RegExp(source).test(node.textContent))
            window.__notices++;
        })
      )
    ).observe(document.body, { childList: true, subtree: true });
  }, NOTICE.source);
  const notices = () => fresh.evaluate(() => window.__notices);
  await choose(fresh, "3d");
  await expect.poll(notices).toBe(1);
  await expect(
    fresh.locator(".q-notification", { hasText: NOTICE })
  ).toHaveCount(1);
  // No spinner left over the 2.5D board
  await expect(fresh.locator(".board-scene-loading")).toHaveCount(0);
  await expect(fresh.locator(".board-space.board-3D")).toHaveCount(1);
  await expect(showing(fresh)).toHaveCount(0);
  expect(
    await fresh.locator(".board-container .stone").count()
  ).toBeGreaterThan(0);
  expect(
    await fresh.locator(".board-container").evaluate((el) => el.style.transform)
  ).toContain("scale(");
  await choose(fresh, "2d");
  await choose(fresh, "3d");
  await fresh.waitForTimeout(500);
  expect(await notices()).toBe(1);
  expect(errors.filter((message) => !/Game not found/.test(message))).toEqual(
    []
  );
  await choose(fresh, "2d");
  await fresh.close();
});

test("a scene that loads after 3D was left isn't made", async ({ page }) => {
  const fresh = await page.context().newPage();
  const errors = [];
  fresh.on("pageerror", (error) => errors.push(error.message));
  await fresh.addInitScript(blockWebGL);
  // Hold the scene's chunk until the view has gone back to 2D
  let release;
  const held = new Promise((resolve) => (release = resolve));
  let requested = false;
  await fresh.route(/scene3d/, async (route) => {
    requested = true;
    await held;
    await route.continue();
  });
  await openApp(fresh, { timeout: 120000 });
  await fresh.evaluate((source) => {
    window.__notices = 0;
    new MutationObserver((records) =>
      records.forEach((record) =>
        record.addedNodes.forEach((node) => {
          if (node.nodeType === 1 && new RegExp(source).test(node.textContent))
            window.__notices++;
        })
      )
    ).observe(document.body, { childList: true, subtree: true });
  }, NOTICE.source);
  const notices = () => fresh.evaluate(() => window.__notices);
  await choose(fresh, "3d");
  await expect.poll(() => requested).toBe(true);
  await choose(fresh, "2d");
  const finished = fresh.waitForEvent("requestfinished", (request) =>
    /scene3d/.test(request.url())
  );
  release();
  await finished;
  // The chunk has run, and Board has had its answer and a frame to show it
  await expect
    .poll(() => sceneRequests(fresh), { timeout: 30000 })
    .toBeGreaterThan(0);
  await fresh.evaluate(async () => {
    await window.app.$scene3d();
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve))
    );
  });
  expect(await notices()).toBe(0);
  await expect(fresh.locator(".board-scene-canvas")).toHaveCount(0);
  // Asked for again, it is made, and says it can't draw
  await choose(fresh, "3d");
  await expect.poll(notices, { timeout: 30000 }).toBe(1);
  await expect(fresh.locator(".board-space.board-3D")).toHaveCount(1);
  await expect(showing(fresh)).toHaveCount(0);
  await expect(fresh.locator(".board-container .stone").first()).toBeVisible();
  expect(errors.filter((message) => !/Game not found/.test(message))).toEqual(
    []
  );
  await choose(fresh, "2d");
  await fresh.close();
});

// Run in a page before it loads: a WebGL2 context is made, but the renderer
// throws as it sets itself up on it, as on a blocklisted GPU
const breakWebGL = () => {
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    const context = getContext.call(this, type, ...rest);
    if (context && type === "webgl2") {
      context.getParameter = () => {
        throw new Error("a broken GPU");
      };
    }
    return context;
  };
};

test("a scene that throws as it is made gives 2.5D, and says so once", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  const fresh = await page.context().newPage();
  const errors = [];
  fresh.on("pageerror", (error) => errors.push(error.message));
  await fresh.addInitScript(breakWebGL);
  await openApp(fresh, { timeout: 120000 });
  await fresh.evaluate((source) => {
    window.__notices = 0;
    new MutationObserver((records) =>
      records.forEach((record) =>
        record.addedNodes.forEach((node) => {
          if (node.nodeType === 1 && new RegExp(source).test(node.textContent))
            window.__notices++;
        })
      )
    ).observe(document.body, { childList: true, subtree: true });
  }, NOTICE.source);
  const notices = () => fresh.evaluate(() => window.__notices);
  await choose(fresh, "3d");
  await expect.poll(notices, { timeout: 30000 }).toBe(1);
  await find(fresh, "Board");
  expect(await fresh.evaluate(() => window.__vm.Board.sceneState)).toBe(
    "failed"
  );
  await expect(fresh.locator(".board-scene-loading")).toHaveCount(0);
  await expect(fresh.locator(".board-space.board-3D")).toHaveCount(1);
  await expect(showing(fresh)).toHaveCount(0);
  await expect(fresh.locator(".board-container .stone").first()).toBeVisible();
  expect(
    await fresh.locator(".board-container").evaluate((el) => el.style.transform)
  ).toContain("scale(");
  await choose(fresh, "2d");
  await choose(fresh, "3d");
  await fresh.waitForTimeout(500);
  expect(await notices()).toBe(1);
  expect(errors.filter((message) => !/Game not found/.test(message))).toEqual(
    []
  );
  await choose(fresh, "2d");
  await fresh.close();
});

test("a scene that fails to load is tried again the next time", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  const fresh = await page.context().newPage();
  const errors = [];
  fresh.on("pageerror", (error) => errors.push(error.message));
  let failed = 0;
  await fresh.route(/scene3d/, (route) => {
    failed++;
    return route.abort();
  });
  await openApp(fresh, { timeout: 120000 });
  await fresh.evaluate((source) => {
    window.__notices = 0;
    new MutationObserver((records) =>
      records.forEach((record) =>
        record.addedNodes.forEach((node) => {
          if (node.nodeType === 1 && new RegExp(source).test(node.textContent))
            window.__notices++;
        })
      )
    ).observe(document.body, { childList: true, subtree: true });
  }, NOTICE.source);
  await choose(fresh, "3d");
  await expect.poll(() => failed).toBeGreaterThan(0);
  // The import has failed, and Board has had its answer
  await find(fresh, "Board");
  await expect
    .poll(() => fresh.evaluate(() => window.__vm.Board.sceneState), {
      timeout: 30000,
    })
    .not.toBe("loading");
  await expect(fresh.locator(".board-space.board-3D")).toHaveCount(1);
  await expect(showing(fresh)).toHaveCount(0);
  await expect(fresh.locator(".board-container .stone").first()).toBeVisible();
  await choose(fresh, "2d");
  await fresh.unroute(/scene3d/);
  await choose(fresh, "3d");
  await expect(showing(fresh)).toHaveCount(1, { timeout: 30000 });
  await expect(fresh.locator(".board-scene-canvas")).toBeVisible();
  expect(await fresh.evaluate(() => window.__notices)).toBe(0);
  expect(errors.filter((message) => !/Game not found/.test(message))).toEqual(
    []
  );
  await choose(fresh, "2d");
  await fresh.close();
});

// Run in a page before it loads: keeps every WebGL context made, as
// window.__contexts, and the listeners on the window and the document, as
// window.__listeners
const trackScene = () => {
  window.__contexts = [];
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    const context = getContext.call(this, type, ...rest);
    if (context && /webgl/.test(type) && !window.__contexts.includes(context)) {
      window.__contexts.push(context);
    }
    return context;
  };
  window.__listeners = new Set();
  const key = (target, type, listener, options) => [
    target,
    type,
    listener,
    Boolean(options && (options.capture || options === true)),
  ];
  const keys = new Map();
  const find = (k) =>
    [...keys.values()].find((other) => other.every((v, i) => v === k[i]));
  const add = EventTarget.prototype.addEventListener;
  const remove = EventTarget.prototype.removeEventListener;
  EventTarget.prototype.addEventListener = function (...args) {
    if (this === window || this === document) {
      const k = key(this, ...args);
      if (!find(k)) {
        keys.set(k, k);
        window.__listeners.add(k);
      }
    }
    return add.apply(this, args);
  };
  EventTarget.prototype.removeEventListener = function (...args) {
    if (this === window || this === document) {
      const k = find(key(this, ...args));
      if (k) {
        keys.delete(k);
        window.__listeners.delete(k);
      }
    }
    return remove.apply(this, args);
  };
};

// The scene let go as soon as 3D is left (window.__sceneTest.releaseDelay),
// not a minute later, as the app does
test("leaving 3D lets the scene go, however often", async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  const fresh = await page.context().newPage();
  const errors = [];
  fresh.on("pageerror", (error) => errors.push(error.message));
  await fresh.addInitScript(trackScene);
  await openApp(fresh, { timeout: 120000 });
  await fresh.evaluate((options) => (window.__sceneTest = options), {
    ...CHEAP_SCENE,
    releaseDelay: 0,
  });
  await fresh.evaluate(() => window.app.$scene3d());
  const live = () =>
    fresh.evaluate(
      () =>
        window.__contexts.filter((context) => !context.isContextLost()).length
    );
  const listeners = () => fresh.evaluate(() => window.__listeners.size);
  const roundTrip = async () => {
    await choose(fresh, "3d");
    await expect(showing(fresh)).toHaveCount(1, { timeout: 30000 });
    expect(await live()).toBe(1);
    await choose(fresh, "2d");
    // Once the hand-over is over, the canvas and its context are gone
    await expect(fresh.locator(".board-scene-canvas")).toHaveCount(0, {
      timeout: 10000,
    });
    expect(await live()).toBe(0);
  };
  await roundTrip();
  const first = await listeners();
  for (let i = 1; i < 10; i++) {
    await roundTrip();
  }
  expect(await listeners()).toBe(first);
  expect(
    await fresh.evaluate(() => window.__contexts.length),
    "a context for each time in 3D"
  ).toBe(10);
  expect(errors.filter((message) => !/Game not found/.test(message))).toEqual(
    []
  );
  await fresh.close();
});

// Left, the scene and its context are kept, paused, for a while (a minute),
// so that a return to 3D shows at once; then they are let go
test("the scene is kept a while after 3D is left, then let go", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  const fresh = await page.context().newPage();
  const errors = [];
  fresh.on("pageerror", (error) => errors.push(error.message));
  await fresh.addInitScript(trackScene);
  await openApp(fresh, { timeout: 120000 });
  await fresh.evaluate(
    (options) => (window.__sceneTest = options),
    CHEAP_SCENE
  );
  await fresh.evaluate(() => window.app.$scene3d());
  const live = () =>
    fresh.evaluate(
      () =>
        window.__contexts.filter((context) => !context.isContextLost()).length
    );
  const frames = () =>
    fresh.evaluate(() => window.__vm.BoardScene.scene.stats().frames);
  await choose(fresh, "3d");
  await expect(showing(fresh)).toHaveCount(1, { timeout: 30000 });
  await find(fresh, "BoardScene");
  await choose(fresh, "2d");
  // Past the second it used to be kept: still there, drawing nothing
  await fresh.waitForTimeout(1000);
  const drawn = await frames();
  await fresh.waitForTimeout(1500);
  await expect(fresh.locator(".board-scene-canvas")).toHaveCount(1);
  expect(await live()).toBe(1);
  expect(await frames()).toBe(drawn);
  // Back in 3D, the same scene and context
  await choose(fresh, "3d");
  await expect(showing(fresh)).toHaveCount(1, { timeout: 30000 });
  expect(await fresh.evaluate(() => window.__contexts.length)).toBe(1);
  // Left again, with the minute cut short, it is let go
  await fresh.evaluate(() => (window.__sceneTest.releaseDelay = 300));
  await choose(fresh, "2d");
  await expect(fresh.locator(".board-scene-canvas")).toHaveCount(0, {
    timeout: 10000,
  });
  expect(await live()).toBe(0);
  expect(errors.filter((message) => !/Game not found/.test(message))).toEqual(
    []
  );
  await fresh.close();
});

// Run in a page before it loads, whose WebGL compiles nothing in parallel
// (KHR_parallel_shader_compile hidden: making the scene holds the page up,
// and the spinner shows at once): records, on the page's clock, when the
// spinner over the board is put in (window.__spinnerAt, each time), when
// the scene starts to be made (window.__madeAt: the last WebGL context
// asked for before its first shader is compiled, createScene's, again once
// set to null) with the spinner's opacity then (window.__opacityAtMaking),
// and every frame (window.__frames)
const trackSpinner = () => {
  window.__spinnerAt = [];
  window.__madeAt = null;
  window.__opacityAtMaking = [];
  window.__frames = [];
  // Each context asked for since the scene was last made: [when, the
  // spinner's opacity then]
  let asked = [];
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    if (/webgl/.test(type)) {
      const spinner = document.querySelector(".board-scene-loading");
      asked.push([
        performance.now(),
        spinner ? getComputedStyle(spinner).opacity : null,
      ]);
    }
    return getContext.call(this, type, ...rest);
  };
  const proto = WebGL2RenderingContext.prototype;
  const getExtension = proto.getExtension;
  proto.getExtension = function (name) {
    return name === "KHR_parallel_shader_compile"
      ? null
      : getExtension.call(this, name);
  };
  const compileShader = proto.compileShader;
  proto.compileShader = function (shader) {
    if (window.__madeAt === null && asked.length) {
      const [at, opacity] = asked[asked.length - 1];
      window.__madeAt = at;
      window.__opacityAtMaking.push(opacity);
      asked = [];
    }
    return compileShader.call(this, shader);
  };
  const frame = () => {
    window.__frames.push(performance.now());
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  document.addEventListener("DOMContentLoaded", () =>
    new MutationObserver((records) =>
      records.forEach((record) =>
        record.addedNodes.forEach((node) => {
          if (
            node.nodeType === 1 &&
            (node.matches(".board-scene-loading") ||
              node.querySelector(".board-scene-loading"))
          ) {
            window.__spinnerAt.push(performance.now());
          }
        })
      )
    ).observe(document.body, { childList: true, subtree: true })
  );
};

// Where the browser compiles nothing in parallel, the spinner is fully
// opaque when the scene starts to be made, also on an entry after the scene
// was let go (the code cached): no fade-in under the blocking work
test("the spinner is opaque as the scene is made again", async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  const fresh = await page.context().newPage();
  const errors = [];
  fresh.on("pageerror", (error) => errors.push(error.message));
  await fresh.addInitScript(trackSpinner);
  await openApp(fresh, { timeout: 120000 });
  await fresh.evaluate((options) => (window.__sceneTest = options), {
    ...CHEAP_SCENE,
    releaseDelay: 0,
  });
  // The scene's code is loaded and cached
  await fresh.evaluate(() => window.app.$scene3d());
  await find(fresh, "Board");
  await choose(fresh, "3d");
  await expect(showing(fresh)).toHaveCount(1, { timeout: 30000 });
  await choose(fresh, "2d");
  await expect(fresh.locator(".board-scene-canvas")).toHaveCount(0, {
    timeout: 10000,
  });
  await fresh.evaluate(() => {
    window.__madeAt = null;
    window.__opacityAtMaking = [];
  });
  await choose(fresh, "3d");
  await expect(showing(fresh)).toHaveCount(1, { timeout: 30000 });
  const opacities = await fresh.evaluate(() => window.__opacityAtMaking);
  expect(opacities).toEqual(["1"]);
  expect(errors.filter((message) => !/Game not found/.test(message))).toEqual(
    []
  );
  await choose(fresh, "2d");
  await fresh.close();
});

// Where the browser compiles nothing in parallel, from choosing 3D until the
// first frame, a spinner over the board, painted before the scene is made
// (which holds the page up); none for a return to the scene kept
test("a spinner shows while the scene is made, not for a return to it", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  const fresh = await page.context().newPage();
  const errors = [];
  fresh.on("pageerror", (error) => errors.push(error.message));
  await fresh.addInitScript(trackSpinner);
  await openApp(fresh, { timeout: 120000 });
  await fresh.evaluate(
    (options) => (window.__sceneTest = options),
    CHEAP_SCENE
  );
  await find(fresh, "Board");
  const spinner = fresh.locator(".board-scene-loading");
  await expect(spinner).toHaveCount(0);
  await choose(fresh, "3d");
  await expect(showing(fresh)).toHaveCount(1, { timeout: 30000 });
  const first = await fresh.evaluate(() => ({
    spinnerAt: window.__spinnerAt,
    madeAt: window.__madeAt,
    frames: window.__frames,
    loading: window.__vm.Board.sceneLoading,
  }));
  expect(first.spinnerAt).toHaveLength(1);
  expect(first.madeAt).not.toBeNull();
  // Two frames, the first of them painting it, between the spinner and the
  // scene
  expect(
    first.frames.filter((t) => t > first.spinnerAt[0] && t < first.madeAt)
      .length
  ).toBeGreaterThanOrEqual(2);
  // Gone with the first frame
  expect(first.loading).toBe(false);
  await expect(spinner).toHaveCount(0);
  // Out and back, to the scene kept: none
  await choose(fresh, "2d");
  await fresh.waitForTimeout(300);
  await choose(fresh, "3d");
  await expect(showing(fresh)).toHaveCount(1, { timeout: 30000 });
  await fresh.waitForTimeout(300);
  expect(await fresh.evaluate(() => window.__spinnerAt)).toHaveLength(1);
  expect(errors.filter((message) => !/Game not found/.test(message))).toEqual(
    []
  );
  await choose(fresh, "2d");
  await fresh.close();
});

test("an embed without WebGL shows 2.5D", async ({ page }) => {
  const host = await page.context().newPage();
  const errors = [];
  host.on("pageerror", (error) => errors.push(error.message));
  await host.addInitScript(blockWebGL); // runs in the frame too
  await host.route("**/embed-host", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<iframe id="embed" style="width:900px;height:700px" src="/${compress(
        '[Size "5"]\n\n1. a1 e5'
      )}&board3D=true"></iframe>`,
    })
  );
  await host.goto("/embed-host");
  const frame = host.frameLocator("#embed");
  await expect(frame.locator(".board-space.board-3D")).toHaveCount(1);
  await expect(frame.locator(".board-container .stone").first()).toBeVisible();
  await expect(frame.locator(".board-space.board-scene")).toHaveCount(0);
  expect(errors.filter((message) => !/Game not found/.test(message))).toEqual(
    []
  );
  await host.close();
});

test("outside 3D the wheel is as it was", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b1 e6 3. b2 Sd3');
  await choose(page, "2.5d");
  const zoom = await page.evaluate(
    () => window.app.$store.state.ui.board3DZoom
  );
  const box = await page.locator(".board").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -200);
  await page.keyboard.up("Control");
  await page.waitForTimeout(500);
  expect(
    await page.evaluate(() => window.app.$store.state.ui.board3DZoom)
  ).toBe(zoom);
  expect(
    await page.locator(".board-container").evaluate((el) => el.style.transform)
  ).not.toContain("scale3d");
});

// How far apart, in px, the DOM board (.board) and the board as the scene's
// camera draws it are now: the worst of its four edges. Run in the page.
const misalignment = async () => {
  const { camera } = await window.app.$scene3d();
  const s = document.querySelector(".board-space").getBoundingClientRect();
  const b = document.querySelector(".board").getBoundingClientRect();
  const pts = [
    [-3, -3],
    [3, -3],
    [-3, 3],
    [3, 3],
  ].map(([x, z]) => camera.project(window.__vm.BoardScene.camera, [x, 0, z]));
  const xs = pts.map((p) => s.left + p[0]),
    ys = pts.map((p) => s.top + p[1]);
  return Math.max(
    Math.abs(Math.min(...xs) - b.left),
    Math.abs(Math.max(...xs) - b.right),
    Math.abs(Math.min(...ys) - b.top),
    Math.abs(Math.max(...ys) - b.bottom)
  );
};
// Samples the misalignment at the start of every frame until stopped: what
// the DOM board shows then against the camera the scene last drew with.
// Started before the view changes, so that its frame callback runs before
// any the change makes.
const startSampling = (page) =>
  page.evaluate(async (source) => {
    const measure = eval(`(${source})`);
    await measure(); // the module is loaded before the first frame
    const sampling = {
      worst: 0,
      samples: 0,
      moved: 0,
      on: true,
      last: null,
      first: null,
      seen: new Set(),
    };
    window.__sampling = sampling;
    const frame = async () => {
      if (!sampling.on) return;
      const now = await measure();
      const transform = getComputedStyle(
        document.querySelector(".board-container")
      ).transform;
      sampling.samples++;
      if (sampling.last !== null && transform !== sampling.last) {
        sampling.moved++;
      }
      sampling.last = transform;
      if (sampling.first === null) sampling.first = transform;
      sampling.seen.add(transform);
      sampling.worst = Math.max(sampling.worst, now);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, misalignment.toString());
const stopSampling = (page) =>
  page.evaluate(() => {
    const sampling = window.__sampling;
    sampling.on = false;
    const { worst, samples, moved, first, seen } = sampling;
    const end = getComputedStyle(
      document.querySelector(".board-container")
    ).transform;
    // The views sampled on the way: neither where it began nor where it ended
    const midway = [...seen].filter((t) => t !== first && t !== end).length;
    return { worst, samples, moved, midway };
  });
// Whether, at rest, the container's transform and the scene's camera are
// exactly the settled view's
const settled = (page) =>
  page.evaluate(async () => {
    const { camera } = await window.app.$scene3d();
    const { Board, BoardScene } = window.__vm;
    const view = Board.sceneTarget;
    const expected = camera.cameraFor({
      matrix: camera.cssMatrix(view),
      metrics: Board.sceneMetrics,
      layout: Board.sceneLayout,
      perspective: Board.scenePerspective,
    });
    // As the browser writes it back
    const probe = document.createElement("div");
    probe.style.transform = camera.cssTransform(view);
    return {
      transform:
        document.querySelector(".board-container").style.transform ===
        probe.style.transform,
      camera: JSON.stringify(BoardScene.camera) === JSON.stringify(expected),
    };
  });
// A point of the empty space beside the board, low down and left of it,
// where nothing (a move shown at the corner, a toggle) lies over the space
const emptySpace = async (page) => {
  const find = () =>
    page.evaluate(() => {
      const space = document
        .querySelector(".board-space")
        .getBoundingClientRect();
      for (const fy of [0.8, 0.7, 0.6, 0.5]) {
        for (const dx of [40, 80, 120]) {
          const x = space.left + dx;
          const y = space.top + space.height * fy;
          const at = document.elementFromPoint(x, y);
          if (at && at.classList.contains("board-space")) {
            return [x, y];
          }
        }
      }
      return null;
    });
  // Until whatever lies over it for a moment (a tooltip, a drag's end) goes
  await expect.poll(find, { timeout: 30000 }).not.toBe(null);
  return find();
};
// The view's easing slowed k times (1 restores it)
const slowView = (page, k) =>
  page.evaluate((k) => window.__vm.BoardScene.scene.setTimeScale(k), k);
// Holds the view's easing nearly still until five frames have been sampled
// on the way, however long each takes to draw, then lets it go on
const SLOW = 0.001;
const sampleOnTheWay = async (page) => {
  await expect
    .poll(() => page.evaluate(() => window.__sampling.seen.size - 1), {
      timeout: 120000,
    })
    .toBeGreaterThanOrEqual(5);
  await slowView(page, 1);
};

// Records, until stopped, whether each middle-button press on the board kept
// the page's own default, as the board itself, where it is pressed, sees it
// (the board container stops it from going further)
const probeMiddle = (page) =>
  page.evaluate(() => {
    window.__middle = [];
    window.__middleProbe = (event) => {
      if (event.button === 1) window.__middle.push(event.defaultPrevented);
    };
    document
      .querySelector(".board")
      .addEventListener("mousedown", window.__middleProbe);
  });
const stopProbingMiddle = (page) =>
  page.evaluate(() => {
    document
      .querySelector(".board")
      .removeEventListener("mousedown", window.__middleProbe);
    return window.__middle;
  });

// Records each "settled" BoardScene says from now, until stopSettles: how
// many turns had been asked for by then, and whether the scene still
// animated. The listener goes with stopSettles, so that it can't count for a
// later test on the same page.
const recordSettles = (page) =>
  page.evaluate(() => {
    const vm = window.__vm.BoardScene;
    window.__turns = 0;
    window.__settles = [];
    window.__onSettled = () =>
      window.__settles.push({
        turns: window.__turns,
        animating: vm.scene.stats().animating,
      });
    vm.$on("settled", window.__onSettled);
  });
const stopSettles = (page) =>
  page.evaluate(() => {
    window.__vm.BoardScene.$off("settled", window.__onSettled);
    return window.__settles;
  });
// Asks for a turn, counted for recordSettles
const turnRight = () => {
  window.__turns++;
  return window.app.$store.dispatch("ui/ROTATE_RIGHT");
};

// The marks on the board drawn in the scene's last frame
const marksDrawn = (page) =>
  page.evaluate(() => window.__vm.BoardScene.scene.stats().marks);
// Whether nothing animates and the marks on the board are drawn, in a frame
// drawn now
const atRestWithMarks = (page) =>
  page.evaluate(() => {
    const { scene } = window.__vm.BoardScene;
    if (scene.stats().animating) return false;
    scene.drawNow();
    return scene.stats().marks > 0;
  });

// A flat's or capstone's pattern turns with it, and its shape looks the
// same a quarter turn round: each keeps its yaw (layout.carryYaws) but for
// the turns of the board it rides, so its pattern never spins or jumps.
// Plays what `act` (code run in the page, which may give a promise) starts
// on buildScene's scene, frame by frame on a held clock moved on `step`
// seconds a frame (as shadeFrames'), until nothing animates: each frame's
// yaw of every piece drawn, by id, and the squares' pattern strength.
const yawFrames = (page, act, step = 0.01) =>
  page.evaluate(
    async ([act, step]) => {
      const { scene } = window.__scene;
      const now = performance.now.bind(performance);
      let t = now();
      performance.now = () => t;
      const frames = [];
      try {
        scene.setTimeScale(1);
        const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
        await new AsyncFunction(act)();
        for (let i = 0; i < 3000; i++) {
          scene.drawNow();
          const shot = scene.snapshot();
          frames.push({
            yaws: Object.fromEntries(
              shot.pieces.map((p) => [p.id, p.yaw || 0])
            ),
            squarePattern: shot.squarePattern,
            // Each place's square pattern as written: "x,z" to [seed, yaw]
            squares: Object.fromEntries(
              shot.squares.map((q) => [
                `${q.x.toFixed(3)},${q.z.toFixed(3)}`,
                [q.patternSeed, q.patternYaw],
              ])
            ),
          });
          if (!scene.stats().animating) {
            break;
          }
          t += step * 1000;
        }
      } finally {
        scene.setTimeScale(0);
        performance.now = now;
        scene.setTimeScale(1);
      }
      return frames;
    },
    [act, step]
  );
// Whether two yaws are the same turn
const sameYaw = (a, b) => {
  const d = (a - b) / (2 * Math.PI);
  return Math.abs(d - Math.round(d)) < 1e-9;
};
// The yaws that change from frame to frame, as "frame: id a to b"
const yawJumps = (frames) =>
  frames.slice(1).flatMap((frame, i) =>
    Object.keys(frame.yaws)
      .filter((id) => !sameYaw(frame.yaws[id], frames[i].yaws[id]))
      .map(
        (id) =>
          `frame ${i + 1}: ${id} ${frames[i].yaws[id]} to ${frame.yaws[id]}`
      )
  );
// In the page: buildScene's scene shown at `transform`, the board turned or
// flipped there from where it was (`from`), animated or at once
const SHOW_AT = `
  window.__showAt = async (from, to, animate) => {
    const s = await window.app.$scene3d();
    const { state } = window.app.$store;
    const { scene } = window.__scene;
    const turn = s.layout.boardTurn(from, to);
    scene.setSquares(s.layout.squares({ size: state.game.config.size, transform: to }), { turn, animate });
    scene.setPieces(
      s.layout.pieceTransforms({
        pieces: state.game.board.pieces,
        config: state.game.config,
        transform: to,
        showUnplayed: true,
      }),
      state.game.config.pieceCounts,
      { turn, animate }
    );
  };
`;

test("a flat placed from the reserve on a turned board never spins", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x2,1,x3/x6/x6 2 3"]');
  expect(await buildScene(page)).toBe(true);
  try {
    // The board turned a quarter, at once; then black's flat placed on d4,
    // from the reserve, as it flies
    await page.evaluate(new Function(SHOW_AT));
    await page.evaluate(() => window.__showAt([0, 0], [1, 0], false));
    const placed = await page.evaluate(async () => {
      await window.app.$store.dispatch("game/INSERT_PLY", "d4");
      const { state } = window.app.$store;
      return Object.keys(state.game.board.pieces).find(
        (id) => state.game.board.pieces[id].square === "d4"
      );
    });
    const frames = await yawFrames(
      page,
      `const s = await window.app.$scene3d();
      const { state } = window.app.$store;
      window.__scene.scene.setPieces(
        s.layout.pieceTransforms({
          pieces: state.game.board.pieces,
          config: state.game.config,
          transform: [1, 0],
          showUnplayed: true,
        }),
        state.game.config.pieceCounts,
        { animate: true }
      );`
    );
    expect(frames.length).toBeGreaterThan(10);
    expect(yawJumps(frames)).toEqual([]);
    // It lands with the yaw it had in the reserve
    expect(frames[frames.length - 1].yaws[placed]).toBe(0);
  } finally {
    await dropScene(page);
  }
});

test("a flip turns no piece's pattern, and fades the squares' through it", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  // On a 5 × 5 board: white's flat on c3, on every mirror line; white's
  // flat on e4, capstone on a2 and wall on d1, on none
  await loadPTN(page, '[Size "5"]\n[TPS "x5/x4,1/x2,1,x2/1C,x4/x3,1S,x 2 5"]');
  expect(await buildScene(page)).toBe(true);
  try {
    await page.evaluate(new Function(SHOW_AT));
    // (buildScene's squares are 6 × 6)
    await page.evaluate(() => window.__showAt([0, 0], [0, 0], false));
    // Each of the four mirrors, from [0, 0]
    for (const to of [
      [0, 1],
      [1, 1],
      [2, 1],
      [3, 1],
    ]) {
      const before = await page.evaluate(() =>
        Object.fromEntries(
          window.__scene.scene.snapshot().pieces.map((p) => [p.id, p.yaw || 0])
        )
      );
      const frames = await yawFrames(
        page,
        `return window.__showAt([0, 0], ${JSON.stringify(to)}, true);`
      );
      const label = `to ${to}`;
      expect(frames.length, label).toBeGreaterThan(10);
      expect(yawJumps(frames), label).toEqual([]);
      const after = frames[frames.length - 1].yaws;
      Object.keys(before).forEach((id) =>
        expect(sameYaw(after[id], before[id]), `${label}: ${id}`).toBe(true)
      );
      // The squares' patterns gone at the cross-fade's middle, back at rest
      const strengths = frames.map((frame) => frame.squarePattern);
      expect(Math.min(...strengths), label).toBeLessThan(0.05);
      expect(strengths[0], label).toBe(1);
      expect(strengths[strengths.length - 1], label).toBe(1);
      // Back at once
      await page.evaluate((to) => window.__showAt(to, [0, 0], false), to);
    }
  } finally {
    await dropScene(page);
  }
});

test("a flip changes each place's square pattern only at its middle", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "5"]\n[TPS "x5/x4,1/x2,1,x2/1C,x4/x3,1S,x 2 5"]');
  expect(await buildScene(page)).toBe(true);
  try {
    await page.evaluate(new Function(SHOW_AT));
    await page.evaluate(() => window.__showAt([0, 0], [0, 0], false));
    for (const to of [
      [0, 1],
      [1, 1],
    ]) {
      const label = `to ${to}`;
      const frames = await yawFrames(
        page,
        `return window.__showAt([0, 0], ${JSON.stringify(to)}, true);`
      );
      // The patterns before (as the flip starts, before its first frame
      // draws a change) and after it, at rest
      const before = await page.evaluate(async (to) => {
        await window.__showAt(to, [0, 0], false);
        return window.__scene.scene.snapshot().squares;
      }, to);
      const placeOf = (q) => `${q.x.toFixed(3)},${q.z.toFixed(3)}`;
      const was = Object.fromEntries(
        before.map((q) => [placeOf(q), [q.patternSeed, q.patternYaw]])
      );
      const now = frames[frames.length - 1].squares;
      // Some place's pattern changes, or the test shows nothing
      expect(
        Object.keys(now).some((place) => now[place][0] !== was[place][0]),
        label
      ).toBe(true);
      const least = frames.reduce(
        (k, frame, i) =>
          frame.squarePattern < frames[k].squarePattern ? i : k,
        0
      );
      expect(frames[least].squarePattern, label).toBeLessThan(0.05);
      const wrong = [];
      frames.forEach((frame, i) => {
        if (frame.squarePattern <= 0.05) {
          return;
        }
        const want = i < least ? was : now;
        Object.keys(frame.squares).forEach((place) => {
          const [seed, yaw] = frame.squares[place];
          if (seed !== want[place][0] || !sameYaw(yaw, want[place][1])) {
            wrong.push(
              `frame ${i} (${frame.squarePattern.toFixed(2)}): ${place}`
            );
          }
        });
      });
      expect(wrong.slice(0, 8), label).toEqual([]);
    }
  } finally {
    await dropScene(page);
  }
});

test("a ply played while a turn waits for a flip spins no piece's pattern", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "5"]\n[TPS "x5/x4,1/x2,1,x2/1C,x4/x3,1S,x 2 5"]');
  expect(await buildScene(page)).toBe(true);
  try {
    await page.evaluate(new Function(SHOW_AT));
    await page.evaluate(() => window.__showAt([0, 0], [0, 0], false));
    const before = await page.evaluate(() =>
      Object.fromEntries(
        window.__scene.scene
          .snapshot()
          .pieces.filter((p) => p.square && p.kind !== "wall")
          .map((p) => [p.id, p.yaw || 0])
      )
    );
    // A flip under way, a quarter turn given during it (it waits), then a
    // ply played before the flip ends: the turn ends at once, and the ply's
    // flat flies from the reserve
    const frames = await yawFrames(
      page,
      `await window.__showAt([0, 0], [0, 1], true);
      await window.__showAt([0, 1], [1, 1], true);
      await window.app.$store.dispatch("game/INSERT_PLY", "a5");
      const s = await window.app.$scene3d();
      const { state } = window.app.$store;
      window.__scene.scene.setPieces(
        s.layout.pieceTransforms({
          pieces: state.game.board.pieces,
          config: state.game.config,
          transform: [1, 1],
          showUnplayed: true,
        }),
        state.game.config.pieceCounts,
        { animate: true }
      );`
    );
    expect(frames.length).toBeGreaterThan(10);
    expect(yawJumps(frames)).toEqual([]);
    // Each rode the turn: its yaw less the turn's angle
    const { angle } = await page.evaluate(async () =>
      (await window.app.$scene3d()).layout.boardTurn([0, 1], [1, 1])
    );
    const after = frames[frames.length - 1].yaws;
    Object.keys(before).forEach((id) =>
      expect(
        sameYaw(after[id], before[id] - angle),
        `${id}: ${before[id]} to ${after[id]}, angle ${angle}`
      ).toBe(true)
    );
  } finally {
    await dropScene(page);
  }
});

test("a turn, a move and the turn undone leave the moved flat's pattern as it was", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x2,1,x3/x6/x6 2 3"]');
  expect(await buildScene(page)).toBe(true);
  try {
    await page.evaluate(new Function(SHOW_AT));
    const yawOf = () =>
      page.evaluate(() => {
        const { state } = window.app.$store;
        const id = Object.keys(state.game.board.pieces).find(
          (id) =>
            state.game.board.pieces[id].color === 1 &&
            state.game.board.pieces[id].square
        );
        return window.__scene.scene.snapshot().pieces.find((p) => p.id === id)
          .yaw;
      });
    const start = await yawOf();
    // A quarter turn, ridden
    await yawFrames(page, "return window.__showAt([0, 0], [1, 0], true);");
    const turned = await yawOf();
    // White's flat moved from c3 to d3 on the board as it lies turned
    await page.evaluate(async () => {
      await window.app.$store.dispatch("game/INSERT_PLY", "e5");
      await window.app.$store.dispatch("game/INSERT_PLY", "c3>");
    });
    await yawFrames(page, "return window.__showAt([1, 0], [1, 0], true);");
    const moved = await yawOf();
    // The turn undone
    await yawFrames(page, "return window.__showAt([1, 0], [0, 0], true);");
    const back = await yawOf();
    const label = `${start}, ${turned}, ${moved}, ${back}`;
    // It rode the turn, kept its yaw through the move, and rode back: the
    // yaw it started with
    expect(
      sameYaw(turned, start - Math.PI / 2) ||
        sameYaw(turned, start + Math.PI / 2),
      label
    ).toBe(true);
    expect(sameYaw(moved, turned), label).toBe(true);
    expect(sameYaw(back, start), label).toBe(true);
  } finally {
    await dropScene(page);
  }
});

test.describe("with WebGL", () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!(await hasWebGL(page)), "no WebGL");
    await setUI(page, "showPTN", false);
    await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b1 e6 3. b2 Sd3');
    await choose(page, "3d");
    await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
    await find(page, "Board");
    await find(page, "BoardScene");
    // The loading overlay, as it fades out, takes the pointer's events
    await expect(page.locator(".q-loading")).toHaveCount(0, {
      timeout: 30000,
    });
  });

  test("3D shows the scene in place of the DOM board", async ({ page }) => {
    await expect(page.locator(".board-scene-canvas")).toBeVisible({
      timeout: 30000,
    });
    await expect(page.locator(".board-container .stone")).toHaveCount(0, {
      timeout: 30000,
    });
    await expect(page.locator(".board-container .square")).toHaveCount(0, {
      timeout: 30000,
    });
    await expect(page.locator(".turn-indicator")).toBeVisible({
      timeout: 30000,
    });
    await expect(page.locator(".board-space.board-3D")).toHaveCount(1, {
      timeout: 30000,
    });
    expect(
      await page
        .locator(".board-container")
        .evaluate((el) => el.style.transform)
    ).toContain("scale3d(");
    expect(
      await page.evaluate(() => window.__vm.BoardScene.scene.stats().frames)
    ).toBeGreaterThan(0);
    // The canvas fills the space
    const box = (selector) =>
      page.locator(selector).evaluate((el) => {
        const b = el.getBoundingClientRect();
        return [b.left, b.top, b.width, b.height];
      });
    expect(await box(".board-scene-canvas")).toEqual(await box(".board-space"));
  });

  test("the DOM over the canvas lines up with the scene", async ({ page }) => {
    const worst = () =>
      page.evaluate(async () => {
        const { camera } = await window.app.$scene3d();
        const s = document
          .querySelector(".board-space")
          .getBoundingClientRect();
        const b = document.querySelector(".board").getBoundingClientRect();
        const pts = [
          [-3, -3],
          [3, -3],
          [-3, 3],
          [3, 3],
        ].map(([x, z]) =>
          camera.project(window.__vm.BoardScene.camera, [x, 0, z])
        );
        const xs = pts.map((p) => s.left + p[0]),
          ys = pts.map((p) => s.top + p[1]);
        return Math.max(
          Math.abs(Math.min(...xs) - b.left),
          Math.abs(Math.max(...xs) - b.right),
          Math.abs(Math.min(...ys) - b.top),
          Math.abs(Math.max(...ys) - b.bottom)
        );
      });
    const tilts = async (zoom) => {
      // Last, the 3D view's own tilts, past the 2.5D board's limit, where
      // the board is seen nearly edge-on and its box is less exact
      for (const [rotation, within] of [
        [[0, 0.65], 0.5],
        [[0.6, 0.8], 0.5],
        [[1.2, 1.1], 0.5],
        [[0, 0], 0.5],
        [[0, 2.5], 1],
        [[0.5, 2], 1],
      ]) {
        await page.evaluate(
          (rotation) => (window.__vm.Board.boardRotation = rotation),
          rotation
        );
        // The tilt eases; the camera follows it to the end
        await expect
          .poll(worst, {
            timeout: 30000,
            message: `${rotation} at zoom ${zoom}`,
          })
          .toBeLessThan(within);
      }
    };
    await tilts(1);
    // Zoomed in, too
    await setUI(page, "board3DZoom", 2);
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const { sceneView, sceneFit } = window.__vm.Board;
            return sceneView.scale / sceneFit.scale;
          }),
        { timeout: 30000 }
      )
      .toBeCloseTo(2, 6);
    await tilts(2);
    await setUI(page, "board3DZoom", 1);
    await page.evaluate(() => (window.__vm.Board.boardRotation = [0, 0]));
    const board = () =>
      page.locator(".board").evaluate((el) => {
        const b = el.getBoundingClientRect();
        return [b.left, b.top, b.width];
      });
    // After a resize, too: the drawer slides open, and the board moves until
    // it has come to rest
    const before = await board();
    await setUI(page, "showPTN", true);
    let last = null;
    await expect
      .poll(
        async () => {
          const now = await board();
          const moved = now.some((v, i) => v !== before[i]);
          const still = last && now.every((v, i) => v === last[i]);
          last = now;
          return moved && still && (await worst()) < 0.5;
        },
        { timeout: 30000, intervals: [500] }
      )
      .toBe(true);
    // At no tilt the board is where the 2D board is
    const scene = await board();
    await choose(page, "2d");
    const flat = await board();
    flat.forEach((v, i) => expect(Math.abs(v - scene[i])).toBeLessThan(0.5));
    await page.evaluate(() => (window.__vm.Board.boardRotation = [0, 0.65]));
  });

  test("the board sits in the middle of its space, and from straight above where 2D has it", async ({
    page,
  }) => {
    test.setTimeout(400000);
    // The space above and below a box of world points as the scene draws
    // them, in px of the board space: what the fit keeps in the space (the
    // frame, its lip and the hole's floor), or the squares
    const drawn = (which) =>
      page.evaluate(async (which) => {
        const { camera } = await window.app.$scene3d();
        const { Board, BoardScene } = window.__vm;
        const half = Board.sceneLayout.size / 2;
        const points =
          which === "fit"
            ? camera.fitPoints(Board.sceneLayout)
            : [
                [-half, 0, -half],
                [half, 0, half],
              ];
        const ys = points.map((p) => camera.project(BoardScene.camera, p)[1]);
        const space = document
          .querySelector(".board-space")
          .getBoundingClientRect();
        const canvas = document
          .querySelector(".board-scene-canvas")
          .getBoundingClientRect();
        const top = canvas.top - space.top;
        return {
          above: top + Math.min(...ys),
          below: space.height - top - Math.max(...ys),
          // The view's scale, and where its pivot is, from the space's top
          scale: BoardScene.shown.scale,
          pivot: top + Board.sceneMetrics.origin.y,
          height: space.height,
        };
      }, which);
    // The space above and below the 2D board's squares
    const flat = () =>
      page.evaluate(() => {
        const space = document
          .querySelector(".board-space")
          .getBoundingClientRect();
        const board = document.querySelector(".board").getBoundingClientRect();
        return {
          above: board.top - space.top,
          below: space.bottom - board.bottom,
        };
      });
    const view = (mode, top) =>
      page.evaluate(
        ([mode, top]) => {
          const { Board } = window.__vm;
          if (mode === "tilt") {
            Board.boardRotation = top ? [0, 0] : [0, 0.65];
          } else {
            const turntable = top ? [0, 0] : [0, 19.5];
            Board.turntable = turntable;
            return window.app.$store.dispatch("ui/SET_UI", [
              "board3DTurntable",
              turntable,
            ]);
          }
        },
        [mode, top]
      );
    // Drawn as the view and the space it was measured in say
    const rested = async (label) => {
      await expect
        .poll(
          () =>
            page.evaluate(() => {
              const { width, height } = document
                .querySelector(".board-space")
                .getBoundingClientRect();
              const { space } = window.__vm.Board.sceneMetrics;
              return space.width === width && space.height === height;
            }),
          { timeout: 30000, message: label }
        )
        .toBe(true);
      await expect
        .poll(() => settled(page), { timeout: 30000, message: label })
        .toEqual({ transform: true, camera: true });
    };
    // A portrait window keeps the horizontal layout, where 3D is drawn
    await setUI(page, "verticalLayout", false);
    try {
      // The board in the middle of the space, and at its top, under the
      // toggles
      for (const [width, height] of [
        [1280, 720],
        [650, 720],
        // Portrait, and a phone's
        [800, 1000],
        [450, 1000],
      ]) {
        await page.setViewportSize({ width, height });
        for (const mode of ["tilt", "turntable"]) {
          await setUI(page, "board3DRotation", mode);
          for (const orthographic of [false, true]) {
            await setUI(page, "perspective", orthographic ? 0 : 5);
            const label = `${width}x${height} ${mode} ${
              orthographic ? "orthographic" : "perspective"
            }`;
            // The default view: in the middle of the space
            await view(mode, false);
            await rested(label);
            const fit = await drawn("fit");
            expect(Math.abs(fit.above - fit.below), label).toBeLessThan(2);
            // Straight above: where the 2D board is
            await view(mode, true);
            await rested(label);
            const scene = await drawn("squares");
            await choose(page, "2d");
            await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
            const board = await flat();
            await choose(page, "3d");
            await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
            await find(page, "Board");
            await find(page, "BoardScene");
            // The turntable at the default tilt's size, about the pivot
            const k = mode === "tilt" ? 1 : scene.scale;
            if (mode === "tilt") {
              expect(scene.scale, label).toBe(1);
            }
            const above = scene.pivot - k * (scene.pivot - board.above);
            const below =
              scene.height -
              scene.pivot -
              k * (scene.height - board.below - scene.pivot);
            expect(Math.abs(scene.above - above), label).toBeLessThan(2);
            expect(Math.abs(scene.below - below), label).toBeLessThan(2);
          }
        }
      }
    } finally {
      await page.setViewportSize({ width: 1280, height: 720 });
      await setUI(page, "verticalLayout", true);
      await setUI(page, "perspective", 5);
      await setUI(page, "board3DRotation", "tilt");
      await view("turntable", false);
      await view("tilt", false);
    }
  });

  test("the board's pivot changes in the frame its transform does", async ({
    page,
  }) => {
    test.setTimeout(400000);
    // The container's transform-origin and transform as drawn, in every frame
    // until stopped
    const startFrames = () =>
      page.evaluate(() => {
        const sampling = { on: true, frames: [] };
        window.__frames = sampling;
        const frame = () => {
          if (!sampling.on) return;
          const style = getComputedStyle(
            document.querySelector(".board-container")
          );
          sampling.frames.push([style.transformOrigin, style.transform]);
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      });
    const stopFrames = () =>
      page.evaluate(() => {
        window.__frames.on = false;
        return window.__frames.frames;
      });
    // The frames in which the pivot changed but not the transform, and those
    // in which the transform first changed before the pivot did
    const apart = (frames) => {
      const alone = frames.filter(
        ([origin, transform], i) =>
          i > 0 && origin !== frames[i - 1][0] && transform === frames[i - 1][1]
      );
      const first = (k) =>
        frames.findIndex((f, i) => i > 0 && f[k] !== frames[i - 1][k]);
      return { alone, origin: first(0), transform: first(1) };
    };
    // Drawn for the space as it is, and still
    const rested = async () => {
      await expect
        .poll(
          () =>
            page.evaluate(() => {
              const { space } = window.__vm.Board.sceneMetrics;
              return (
                space.width ===
                document.querySelector(".board-space").offsetWidth
              );
            }),
          { timeout: 30000 }
        )
        .toBe(true);
      await expect
        .poll(() => settled(page), { timeout: 30000 })
        .toEqual({ transform: true, camera: true });
      await sceneAtRest(page);
    };
    await page.setViewportSize({ width: 900, height: 720 });
    try {
      // A resize that changes the layout: the PTN drawer opening
      await rested();
      await startFrames();
      await setUI(page, "showPTN", true);
      await page.waitForTimeout(500);
      await rested();
      let found = apart(await stopFrames());
      expect(found.origin, "the pivot changes").toBeGreaterThan(0);
      expect(found.alone).toEqual([]);
      expect(found.transform).toBe(found.origin);
      // A layout change without a resize: the side panel going
      await rested();
      await startFrames();
      await setUI(page, "unplayedPieces", false);
      await expect
        .poll(() => page.evaluate(() => !window.__vm.Board.sceneLayout.panel), {
          timeout: 30000,
        })
        .toBe(true);
      await sceneAtRest(page);
      found = apart(await stopFrames());
      expect(found.origin, "the pivot changes").toBeGreaterThan(0);
      expect(found.alone).toEqual([]);
      expect(found.transform).toBe(found.origin);
      // 2.5D turns about the container's centre, as it did
      await choose(page, "2.5d");
      await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
      expect(
        await page
          .locator(".board-container")
          .evaluate((el) => el.style.transformOrigin)
      ).toBe("");
      await choose(page, "3d");
      await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
      await find(page, "Board");
      await find(page, "BoardScene");
    } finally {
      await setUI(page, "unplayedPieces", true);
      await setUI(page, "showPTN", false);
      await page.setViewportSize({ width: 1280, height: 720 });
    }
  });

  test("a tilt dragged past its limit comes to rest with the scene", async ({
    page,
  }) => {
    test.setTimeout(400000);
    const [x, y] = await emptySpace(page);
    // Released at once, and after holding still past the limit: in 3D,
    // SCENE_MAX_TILT (2.5)
    for (const hold of [false, true]) {
      await page.evaluate(() => (window.__vm.Board.boardRotation = [0, 1.5]));
      await sceneAtRest(page);
      await page.mouse.move(x, y);
      await page.mouse.down();
      for (let i = 1; i <= 7; i++) {
        await page.mouse.move(x, y - i * 50);
      }
      expect(
        await page.evaluate(() => window.__vm.Board.boardRotation[1])
      ).toBeGreaterThan(2.5);
      if (hold) {
        await sceneAtRest(page);
      }
      await slowView(page, SLOW);
      await startSampling(page);
      await page.mouse.up();
      await expect
        .poll(() => page.evaluate(() => window.__vm.Board.boardRotation[1]), {
          timeout: 30000,
        })
        .toBe(2.5);
      await sampleOnTheWay(page);
      await sceneAtRest(page);
      const sampled = await stopSampling(page);
      const label = hold ? "held, then released" : "released";
      // On its way back and at rest, the scene is where the DOM is
      expect(
        sampled.midway,
        `${label}, frames on the way`
      ).toBeGreaterThanOrEqual(5);
      expect(sampled.worst, `${label}, on the way`).toBeLessThan(1.5);
      expect(await settled(page), `${label}, settled`).toEqual({
        transform: true,
        camera: true,
      });
      expect(
        await page.evaluate(misalignment),
        `${label}, at rest`
      ).toBeLessThan(0.5);
    }
    await page.evaluate(() => (window.__vm.Board.boardRotation = [0, 0.65]));
  });

  test("3D tilts closer to the table than 2.5D", async ({ page }) => {
    // The container's transform as the browser writes it back, and what
    // cssTransform gives for the view the scene is to show
    const shown = () =>
      page.evaluate(async () => {
        const { camera } = await window.app.$scene3d();
        const { Board } = window.__vm;
        const probe = document.createElement("div");
        probe.style.transform = camera.cssTransform({
          rotation: [...Board.boardRotation],
          ...Board.sceneView,
        });
        const style =
          document.querySelector(".board-container").style.transform;
        // Past the blend, a turntable's: tilted from straight above, then
        // turned about the board's vertical axis
        const turntable =
          /rotateX\(([-\d.e]+)deg\) rotateZ\(([-\d.e]+)deg\)/.exec(style);
        return {
          same: style === probe.style.transform,
          turntable: turntable && [Number(turntable[1]), Number(turntable[2])],
        };
      });
    const set = (rotation) =>
      page.evaluate((rotation) => {
        window.__vm.Board.boardRotation = rotation;
        return window.app.$store.dispatch("ui/SET_UI", [
          "boardRotation",
          rotation,
        ]);
      }, rotation);
    const stored = () =>
      page.evaluate(() => [...window.app.$store.state.ui.boardRotation]);
    try {
      // Straight up to 75°
      await set([0, 2.5]);
      await expect
        .poll(shown, { timeout: 30000 })
        .toEqual({ same: true, turntable: [75, 0] });
      // In a corner, 75° too, turned 45° round
      await set([1, 2.5]);
      await expect
        .poll(shown, { timeout: 30000 })
        .toEqual({ same: true, turntable: [75, -45] });

      // A drag upward from a tilt of 1 goes past it, and is saved there
      await set([0, 1]);
      await sceneAtRest(page);
      const [x, y] = await emptySpace(page);
      await page.mouse.move(x, y);
      await page.mouse.down();
      for (let i = 1; i <= 3; i++) {
        await page.mouse.move(x, y - i * 30);
      }
      await page.mouse.up();
      await expect
        .poll(async () => (await stored())[1], { timeout: 30000 })
        .toBeGreaterThan(1.2);
      expect((await stored())[1]).toBeLessThan(2.5);

      // 2.5D shows a stored tilt past its limit at its limit, and leaves it
      // stored
      await set([0, 2.5]);
      await choose(page, "2.5d");
      await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
      await expect
        .poll(
          () =>
            page
              .locator(".board-container")
              .evaluate((el) => el.style.transform),
          { timeout: 30000 }
        )
        .toContain("rotate3d(1, 0, 0, 30deg)");
      expect(await stored()).toEqual([0, 2.5]);
      await choose(page, "3d");
      await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
      await expect
        .poll(shown, { timeout: 30000 })
        .toEqual({ same: true, turntable: [75, 0] });

      // A right-click on the space returns to the default tilt
      const defaultRotation = await page.evaluate(
        () => window.app.$store.state.ui.defaults.boardRotation
      );
      const at = await emptySpace(page);
      await page.mouse.click(at[0], at[1], { button: "right" });
      await expect.poll(stored, { timeout: 30000 }).toEqual(defaultRotation);
      await expect
        .poll(async () => (await shown()).same, { timeout: 30000 })
        .toBe(true);
    } finally {
      await set([0, 0.65]);
    }
  });

  test("a middle-button drag tilts, over the board too", async ({ page }) => {
    const state = () =>
      page.evaluate(() => {
        const { ui, game } = window.app.$store.state;
        return {
          rotation: [...ui.boardRotation],
          zoom: ui.board3DZoom,
          ply: game.position.plyID,
          selected: JSON.stringify(game.selected),
          text: String(window.getSelection()),
        };
      });
    await page.evaluate(() => (window.__vm.Board.boardRotation = [0, 0.65]));
    await probeMiddle(page);
    await sceneAtRest(page);
    const box = await page.locator(".board").boundingBox();
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const before = await state();
    const drag = async (button) => {
      await page.mouse.move(cx, cy);
      await page.mouse.down({ button });
      for (let dy = 20; dy <= 100; dy += 20) {
        await page.mouse.move(cx, cy - dy);
      }
      await page.mouse.up({ button });
    };
    // The left button there tilts it too (past its slop, Board.vue's
    // dragDown), and chooses nothing
    await drag("left");
    await expect
      .poll(async () => (await state()).rotation[1], { timeout: 30000 })
      .toBeGreaterThan(before.rotation[1] + 0.2);
    const left = await state();
    expect(left.ply).toBe(before.ply);
    expect(left.selected).toBe(before.selected);
    await page.evaluate(() => {
      window.__vm.Board.boardRotation = [0, 0.65];
      return window.app.$store.dispatch("ui/SET_UI", [
        "boardRotation",
        [0, 0.65],
      ]);
    });
    await sceneAtRest(page);
    // The middle one tilts, and does nothing else
    await drag("middle");
    await expect
      .poll(async () => (await state()).rotation[1], { timeout: 30000 })
      .toBeGreaterThan(before.rotation[1] + 0.2);
    const after = await state();
    expect(after.zoom).toBe(before.zoom);
    expect(after.ply).toBe(before.ply);
    expect(after.selected).toBe(before.selected);
    expect(after.text).toBe("");
    expect(await stopProbingMiddle(page)).toEqual([true]);
    await page.evaluate(() => {
      window.__vm.Board.boardRotation = [0, 0.65];
      return window.app.$store.dispatch("ui/SET_UI", [
        "boardRotation",
        [0, 0.65],
      ]);
    });
  });

  test("a middle drag whose release is lost ends", async ({ page }) => {
    const board = () =>
      page.evaluate(() => {
        const { Board } = window.__vm;
        return {
          rotation: [...Board.boardRotation],
          rotating: Board.rotating,
          stored: [...window.app.$store.state.ui.boardRotation],
        };
      });
    // Once the view has settled, and nothing (the loading overlay as it
    // fades) lies over the board's centre but the space's own content
    await sceneAtRest(page);
    const box = await page.locator(".board").boundingBox();
    await expect
      .poll(
        () =>
          page.evaluate(
            ([x, y]) =>
              document
                .querySelector(".board-space")
                .contains(document.elementFromPoint(x, y)),
            [box.x + box.width / 2, box.y + box.height / 2]
          ),
        { timeout: 30000 }
      )
      .toBe(true);
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    // The release lost to the window losing focus, and to the button let go
    // where the page didn't see it (the next move has no button held)
    const losses = {
      blur: () => page.evaluate(() => window.dispatchEvent(new Event("blur"))),
      "no button": () =>
        page.evaluate(
          ([x, y]) =>
            window.dispatchEvent(
              new MouseEvent("mousemove", {
                clientX: x,
                clientY: y,
                buttons: 0,
              })
            ),
          [cx, cy - 60]
        ),
    };
    try {
      for (const [name, lose] of Object.entries(losses)) {
        await page.evaluate(() => {
          window.__vm.Board.boardRotation = [0, 0.65];
          return window.app.$store.dispatch("ui/SET_UI", [
            "boardRotation",
            [0, 0.65],
          ]);
        });
        await page.mouse.move(cx, cy);
        await page.mouse.down({ button: "middle" });
        for (let dy = 20; dy <= 60; dy += 20) {
          await page.mouse.move(cx, cy - dy);
        }
        await lose();
        const ended = await board();
        expect(ended.rotating, name).toBe(false);
        // Saved as a release saves it
        expect(ended.stored, name).toEqual(ended.rotation);
        expect(ended.rotation[1], name).toBeGreaterThan(0.65);
        // Moves from here on tilt nothing
        for (let dy = 80; dy <= 160; dy += 40) {
          await page.mouse.move(cx, cy - dy);
        }
        expect((await board()).rotation, name).toEqual(ended.rotation);
        await page.mouse.up({ button: "middle" });
        // The next middle press is the page's again
        await probeMiddle(page);
        await page.mouse.move(cx, cy);
        await page.mouse.down({ button: "middle" });
        await page.mouse.up({ button: "middle" });
        expect(await stopProbingMiddle(page), name).toEqual([true]);
      }
    } finally {
      await page.evaluate(() => {
        window.__vm.Board.boardRotation = [0, 0.65];
        return window.app.$store.dispatch("ui/SET_UI", [
          "boardRotation",
          [0, 0.65],
        ]);
      });
    }
  });

  test("a stored tilt is shown within the limits", async ({ page }) => {
    // The container's transform as the browser writes it back, and as
    // cssTransform gives it for `rotation` in the view as it is
    const shown = (rotation) =>
      page.evaluate(async (rotation) => {
        const { camera } = await window.app.$scene3d();
        const { Board } = window.__vm;
        const probe = document.createElement("div");
        probe.style.transform = camera.cssTransform({
          rotation,
          ...Board.sceneView,
        });
        return {
          tilt: [...Board.boardRotation],
          same:
            document.querySelector(".board-container").style.transform ===
            probe.style.transform,
          finite: Object.values(Board.sceneView).every(Number.isFinite),
        };
      }, rotation);
    const defaultRotation = await page.evaluate(
      () => window.app.$store.state.ui.defaults.boardRotation
    );
    try {
      for (const [stored, expected] of [
        [
          [0, 3],
          [0, 2.5],
        ],
        [
          [0, -1],
          [0, 0],
        ],
        [
          [2, 1],
          [1, 1],
        ],
        [["a", null], defaultRotation],
      ]) {
        await setUI(page, "boardRotation", stored);
        await expect
          .poll(() => shown(expected), {
            timeout: 30000,
            message: JSON.stringify(stored),
          })
          .toEqual({ tilt: expected, same: true, finite: true });
        // Read, not rewritten
        expect(
          await page.evaluate(() => window.app.$store.state.ui.boardRotation)
        ).toEqual(stored);
      }
    } finally {
      await setUI(page, "boardRotation", [0, 0.65]);
    }
  });

  test("the DOM and the scene ease together, on a slow machine too", async ({
    page,
  }) => {
    test.setTimeout(400000);
    const cdp = await page.context().newCDPSession(page);
    const [x, y] = await emptySpace(page);
    const changes = {
      tilt: () =>
        page.evaluate(() => (window.__vm.Board.boardRotation = [0, 1])),
      // A right click on the empty space
      reset: () => page.mouse.click(x, y, { button: "right" }),
      zoom: () => setUI(page, "board3DZoom", 2),
    };
    const starts = { tilt: [0, 0], reset: [0.6, 1], zoom: [0, 0.65] };
    try {
      for (const name of Object.keys(changes)) {
        await setUI(page, "board3DZoom", 1);
        await page.evaluate(
          (rotation) => (window.__vm.Board.boardRotation = rotation),
          starts[name]
        );
        await sceneAtRest(page);
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
        await slowView(page, SLOW);
        await startSampling(page);
        await changes[name]();
        await sampleOnTheWay(page);
        await sceneAtRest(page);
        const sampled = await stopSampling(page);
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
        // Frames drawn on the way, and DOM and scene agreed in every one, and
        // at rest
        expect(
          sampled.midway,
          `${name}, frames on the way`
        ).toBeGreaterThanOrEqual(5);
        expect(sampled.worst, `${name}, on the way`).toBeLessThan(1.5);
        expect(await settled(page), `${name}, settled`).toEqual({
          transform: true,
          camera: true,
        });
        expect(
          await page.evaluate(misalignment),
          `${name}, at rest`
        ).toBeLessThan(0.5);
      }
    } finally {
      await slowView(page, 1);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      await cdp.detach();
      await setUI(page, "board3DZoom", 1);
      await page.evaluate(() => (window.__vm.Board.boardRotation = [0, 0.65]));
    }
  });

  test("the scene follows the position", async ({ page }) => {
    // On top of b2, where white's third flat lands
    const b2 = () =>
      page.evaluate(async () => {
        const { camera } = await window.app.$scene3d();
        const { scene, camera: cam } = window.__vm.BoardScene;
        const [r, g, b] = scene.readPixel(
          ...camera.project(cam, [-1.5, 0.19, 1.5])
        );
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      });
    const withFlat = await b2();
    await page.evaluate(() => window.app.$store.dispatch("game/FIRST"));
    await expect
      .poll(async () => withFlat - (await b2()), { timeout: 30000 })
      .toBeGreaterThan(10);
    await page.evaluate(() => window.app.$store.dispatch("game/LAST"));
    await expect
      .poll(async () => Math.abs(withFlat - (await b2())), { timeout: 30000 })
      .toBeLessThan(3);
    // Another game, another size: the scene has that board, and nothing throws
    await loadPTN(page, '[Size "8"]\n\n1. a1 h8 2. Cd4');
    await expect
      .poll(() => page.evaluate(() => window.__vm.Board.sceneLayout.size), {
        timeout: 30000,
      })
      .toBe(8);
    await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
  });

  // The top of c6's stack and the middle of e2, each as the canvas over the
  // DOM has it: whether the point is over the turn indicator, and its alpha
  const front = (page) =>
    page.evaluate(async () => {
      const { camera } = await window.app.$scene3d();
      const canvas = document.querySelector(".board-scene-front");
      const space = document
        .querySelector(".board-space")
        .getBoundingClientRect();
      const header = document
        .querySelector(".turn-indicator")
        .getBoundingClientRect();
      const cam = window.__vm.BoardScene.camera;
      const top = camera.project(cam, [-0.5, 10 * 0.1875, -2.5]);
      const e2 = camera.project(cam, [1.5, 0, 1.5]);
      const alpha = ([x, y]) => {
        if (!canvas) return null;
        const ratio = canvas.width / canvas.getBoundingClientRect().width;
        return canvas
          .getContext("2d")
          .getImageData(Math.floor(x * ratio), Math.floor(y * ratio), 1, 1)
          .data[3];
      };
      const [x, y] = [space.left + top[0], space.top + top[1]];
      return {
        overHeader:
          x > header.left &&
          x < header.right &&
          y > header.top &&
          y < header.bottom,
        top: alpha(top),
        e2: alpha(e2),
      };
    });
  const TALL = '[Size "6"]\n[TPS "x2,1212121212,x3/x6/x6/x6/x6/x6 1 6"]';

  test("pieces are drawn in front of the interface", async ({ page }) => {
    await loadPTN(page, TALL);
    await page.evaluate(() => (window.__vm.Board.boardRotation = [0, 1]));
    await expect
      .poll(async () => (await front(page)).overHeader, { timeout: 30000 })
      .toBe(true);
    await expect(page.locator(".board-scene-front")).toHaveCount(1, {
      timeout: 30000,
    });
    await expect
      .poll(
        async () => {
          const { top, e2 } = await front(page);
          return [top, e2];
        },
        { timeout: 30000 }
      )
      .toEqual([255, 0]);
    expect(
      await page.evaluate(() => window.__vm.BoardScene.scene.stats().frontCalls)
    ).toBeGreaterThan(0);
    // No second WebGL context
    expect(
      await page.evaluate(
        () =>
          [...document.querySelectorAll(".board-space canvas")].filter(
            (canvas) => canvas.getContext("webgl2") !== null
          ).length
      )
    ).toBe(1);
    await page.evaluate(() => (window.__vm.Board.boardRotation = [0, 0.65]));
  });

  test("coming back to 3D gives the scene each part once, and shadows once", async ({
    page,
  }) => {
    const stats = () =>
      page.evaluate(() => window.__vm.BoardScene.scene.stats());
    await sceneAtRest(page);
    // Counts what the scene is given, from here on
    await page.evaluate(() => {
      const scene = window.__vm.BoardScene.scene;
      window.__given = { setTheme: 0, setSquares: 0, setPieces: 0 };
      // The frames drawn by the time the first is shown
      window.__vm.BoardScene.$once("ready", () => {
        window.__readyFrames = scene.stats().frames;
      });
      Object.keys(window.__given).forEach((name) => {
        const set = scene[name];
        scene[name] = (...args) => {
          window.__given[name]++;
          return set(...args);
        };
      });
    });
    const before = await stats();
    // Out to 2.5D and back, while the scene is kept (once 3D is left: the
    // scene shows on while its materials fade)
    const choose = (value) =>
      page.evaluate((value) => {
        const r = window.app.$settingsRegistry;
        return r.setValue(
          window.app.$store.dispatch,
          r.byId("ui:board3D"),
          value
        );
      }, value);
    await choose("2.5d");
    await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
    const left = await stats();
    await choose("3d");
    await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
    await sceneAtRest(page);
    const after = await stats();
    expect(await page.evaluate(() => window.__given)).toEqual({
      setTheme: 1,
      setSquares: 1,
      setPieces: 1,
    });
    // Nothing drawn into the hidden canvas before the first frame
    expect(
      (await page.evaluate(() => window.__readyFrames)) - left.frames
    ).toBe(1);
    // The view may ease into 3D's, frame by frame, but the shadows are
    // drawn once
    expect(after.shadowFrames - left.shadowFrames).toBe(1);
    // Nor with each frame of the fade out, no piece being askew
    expect(left.frames - before.frames).toBeGreaterThan(2);
    expect(left.shadowFrames - before.shadowFrames).toBeLessThanOrEqual(1);
  });

  test("Buried Piece Opacity draws one frame and no shadows", async ({
    page,
  }) => {
    await loadPTN(
      page,
      '[Size "6"]\n[TPS "x6/x6/x6/x6/x6/x2,22121212,x3 1 10"]'
    );
    await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
    await find(page, "BoardScene");
    const stats = () =>
      page.evaluate(() => window.__vm.BoardScene.scene.stats());
    await sceneAtRest(page);
    const before = await stats();
    expect(before.fadedOpacity).toBe(0.6);
    expect(before.faded).toBe(2);
    try {
      await setUI(page, "board3DFadeBuriedOpacity", 0.8);
      await expect
        .poll(async () => (await stats()).fadedOpacity, { timeout: 30000 })
        .toBe(0.8);
      await sceneAtRest(page);
      const after = await stats();
      expect(after.frames).toBe(before.frames + 1);
      expect(after.shadowFrames).toBe(before.shadowFrames);
      expect(after.layouts).toBe(before.layouts);
      expect(after.faded).toBe(2);
    } finally {
      await setUI(page, "board3DFadeBuriedOpacity", 0.6);
    }
  });

  test("buried pieces fade with the setting, through a move, a turn and a flip", async ({
    page,
  }) => {
    test.setTimeout(400000);
    // A stack of 8 on c1, and one of 6 on d1 with white's flat on d2 to move
    // onto it
    await loadPTN(
      page,
      '[Size "6"]\n[TPS "x6/x6/x6/x6/x3,1,x2/x2,22121212,212121,x2 1 12"]'
    );
    await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
    await find(page, "BoardScene");
    const stats = () =>
      page.evaluate(() => window.__vm.BoardScene.scene.stats());
    // The faded pieces' ids, and the shades, as drawn now
    const faded = () =>
      page.evaluate(() => {
        const { scene } = window.__vm.BoardScene;
        const { pieces, contacts } = scene.snapshot();
        return {
          ids: pieces
            .filter((p) => p.faded)
            .map((p) => p.id)
            .sort(),
          drawn: scene.stats().faded,
          contacts,
        };
      });
    // The pieces the 2.5D board fades
    const immovable = () =>
      page.evaluate(() => {
        const { pieces } = window.app.$store.state.game.board;
        return Object.keys(pieces)
          .filter((id) => pieces[id].square && pieces[id].isImmovable)
          .sort();
      });
    try {
      // On by default: the bottom two of c1 faded
      await sceneAtRest(page);
      expect(
        await page.evaluate(() => window.app.$store.state.ui.board3DBuried)
      ).toBe("fade");
      expect((await faded()).ids).toEqual(await immovable());
      expect((await faded()).drawn).toBe(2);
      // Turned off: every piece solid
      await setUI(page, "board3DBuried", "full");
      await expect
        .poll(async () => (await faded()).drawn, { timeout: 30000 })
        .toBe(0);
      await sceneAtRest(page);
      const solid = await faded();
      expect(solid.ids).toEqual([]);
      // Turned on: one frame, the bottom two of c1 faded
      let before = await stats();
      await setUI(page, "board3DBuried", "fade");
      await expect
        .poll(async () => (await faded()).drawn, { timeout: 30000 })
        .toBe(2);
      await sceneAtRest(page);
      let after = await stats();
      expect(after.frames).toBe(before.frames + 1);
      const on = await faded();
      expect(on.ids).toEqual(await immovable());
      expect(on.ids).toHaveLength(2);
      // The bottom piece's shade is gone (only a stack's bottom has one)
      expect(solid.contacts - on.contacts).toBe(1);
      // d1 crosses the limit: its bottom piece fades too
      await page.evaluate(() =>
        window.app.$store.dispatch("game/APPEND_PLY", "d2-")
      );
      await expect
        .poll(async () => (await faded()).drawn, { timeout: 30000 })
        .toBe(3);
      expect((await faded()).ids).toEqual(await immovable());
      await page.evaluate(() => window.app.$store.dispatch("game/UNDO"));
      await expect
        .poll(async () => (await faded()).drawn, { timeout: 30000 })
        .toBe(2);
      await sceneAtRest(page);
      // Mid-way through a turn and a flip, still the same two, and their
      // shades still gone
      for (const action of ["ui/ROTATE_RIGHT", "ui/FLIP_HORIZONTAL"]) {
        const start = (await stats()).frames;
        await page.evaluate(async (action) => {
          const { scene } = window.__vm.BoardScene;
          scene.setTimeScale(0.001);
          window.app.$store.dispatch(action);
          await window.app.$nextTick();
        }, action);
        await expect
          .poll(async () => (await stats()).frames, {
            timeout: 30000,
            message: action,
          })
          .toBeGreaterThan(start + 1);
        const mid = await faded();
        expect((await stats()).moving, action).toBeGreaterThan(0);
        expect(mid.ids, action).toEqual(on.ids);
        expect(mid.drawn, action).toBe(2);
        // A turn carries the shades with the board; a flip leaves out those
        // of the pieces on their way
        if (action === "ui/ROTATE_RIGHT") {
          expect(mid.contacts, action).toBe(on.contacts);
        } else {
          expect(mid.contacts, action).toBeLessThan(on.contacts);
        }
        await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
        await expect
          .poll(async () => (await stats()).animating, {
            timeout: 30000,
            message: action,
          })
          .toBe(false);
        const end = await faded();
        expect(end.ids, action).toEqual(on.ids);
        expect(end.contacts, action).toBe(on.contacts);
      }
      // Turned off: one frame, every piece solid
      await sceneAtRest(page);
      before = await stats();
      await setUI(page, "board3DBuried", "full");
      await expect
        .poll(async () => (await faded()).drawn, { timeout: 30000 })
        .toBe(0);
      await sceneAtRest(page);
      after = await stats();
      expect(after.frames).toBe(before.frames + 1);
      expect((await faded()).ids).toEqual([]);
    } finally {
      await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
      await setUI(page, "board3DBuried", "fade");
      await setUI(page, "boardTransform", [0, 0]);
    }
  });

  test("page controls stay over the pieces in front, orthographic too", async ({
    page,
  }) => {
    // A notice at the page's top left is in a page-sticky container, like the
    // board toggles and the add-game button; at this tilt it reaches over the
    // top of c6's stack
    await loadPTN(page, TALL);
    await setUI(page, "perspective", 0);
    await page.evaluate(() => {
      window.__dismiss = window.app.$q.notify({
        message:
          "A notice long enough to reach over the board, from the left " +
          "side of the page to its middle and beyond",
        position: "top-left",
        timeout: 0,
      });
      window.__vm.Board.boardRotation = [0, 1];
    });
    // What is painted at the stack's top, topmost first, as far as the front
    // canvas and the notice go
    const order = () =>
      page.evaluate(async () => {
        const { camera } = await window.app.$scene3d();
        const canvas = document.querySelector(".board-scene-front");
        const notice = document.querySelector(".q-notification");
        if (!canvas || !notice) return null;
        const space = document
          .querySelector(".board-space")
          .getBoundingClientRect();
        const [px, py] = camera.project(window.__vm.BoardScene.camera, [
          -0.5,
          10 * 0.1875,
          -2.5,
        ]);
        const [x, y] = [space.left + px, space.top + py];
        const box = notice.getBoundingClientRect();
        const ratio = canvas.width / canvas.getBoundingClientRect().width;
        const alpha = canvas
          .getContext("2d")
          .getImageData(Math.floor(px * ratio), Math.floor(py * ratio), 1, 1)
          .data[3];
        // The canvas lets pointers through, which hides it from
        // elementsFromPoint: let them reach it for a moment
        canvas.style.pointerEvents = "auto";
        const stack = document.elementsFromPoint(x, y);
        canvas.style.pointerEvents = "";
        const first = stack.findIndex(
          (el) => el === canvas || notice.contains(el)
        );
        return {
          inNotice:
            notice.closest(".q-page-sticky") !== null &&
            x > box.left &&
            x < box.right &&
            y > box.top &&
            y < box.bottom,
          alpha,
          top: first < 0 ? null : stack[first] === canvas ? "pieces" : "notice",
        };
      });
    try {
      await expect
        .poll(
          async () => {
            const now = await order();
            return now && [now.inNotice, now.alpha];
          },
          { timeout: 30000 }
        )
        .toEqual([true, 255]);
      expect((await order()).top).toBe("notice");
    } finally {
      await page.evaluate(() => {
        window.__dismiss();
        window.__vm.Board.boardRotation = [0, 0.65];
      });
      await setUI(page, "perspective", 5);
    }
  });

  test("a board at rest draws nothing, and a tilt or zoom leaves the shadows alone", async ({
    page,
  }) => {
    const stats = () =>
      page.evaluate(() => window.__vm.BoardScene.scene.stats());
    // Wait for it to come to rest: the same frame count half a second apart
    const rest = async () => {
      let last = -1;
      await expect
        .poll(
          async () => {
            const { frames } = await stats();
            const same = frames === last;
            last = frames;
            return same;
          },
          { timeout: 30000, intervals: [500] }
        )
        .toBe(true);
    };
    await rest();
    const before = await stats();
    await page.waitForTimeout(800);
    expect((await stats()).frames).toBe(before.frames);
    expect((await stats()).frontFrames).toBe(before.frontFrames);
    await page.evaluate(() => (window.__vm.Board.boardRotation = [0.3, 0.9]));
    await expect
      .poll(async () => (await stats()).frames, { timeout: 30000 })
      .toBeGreaterThan(before.frames);
    expect((await stats()).shadowFrames).toBe(before.shadowFrames);
    // Every frame drawn with the pieces in front, the front pass too
    const after = await stats();
    expect(after.frontFrames - before.frontFrames).toBe(
      after.frames - before.frames
    );
    // A zoom leaves them alone too
    await rest();
    const tilted = await stats();
    await setUI(page, "board3DZoom", 2);
    await expect
      .poll(async () => (await stats()).frames, { timeout: 30000 })
      .toBeGreaterThan(tilted.frames);
    expect((await stats()).shadowFrames).toBe(before.shadowFrames);
    await setUI(page, "board3DZoom", 1);
    await page.evaluate(() => window.app.$store.dispatch("game/PREV", {}));
    await expect
      .poll(async () => (await stats()).shadowFrames, { timeout: 30000 })
      .toBeGreaterThan(before.shadowFrames);
    // After a turn the frame loop stops: once it has settled, no frame is
    // drawn for a second
    await page.evaluate(() => window.app.$store.dispatch("ui/ROTATE_RIGHT"));
    await expect
      .poll(async () => (await stats()).animating, { timeout: 30000 })
      .toBe(false);
    let last = -1;
    let still = 0;
    await expect
      .poll(
        async () => {
          const { frames } = await stats();
          still = frames === last ? still + 1 : 0;
          last = frames;
          return still >= 2;
        },
        { timeout: 30000, intervals: [500] }
      )
      .toBe(true);
    await setUI(page, "boardTransform", [0, 0]);
    await page.evaluate(() => (window.__vm.Board.boardRotation = [0, 0.65]));
  });

  test("every turn ends where an unanimated turn would", async ({ page }) => {
    // Six turns, each seconds long under software rendering in parallel
    test.setTimeout(400000);
    await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b2 e5 3. Cc3 Sd4 4. c3> e4');
    await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
    await find(page, "BoardScene");
    // (from its first frame, whatever is still made behind it)
    await firstFrameDrawn(page);
    const stats = () =>
      page.evaluate(() => window.__vm.BoardScene.scene.stats());
    const snapshot = () =>
      page.evaluate(() => window.__vm.BoardScene.scene.snapshot());
    const CASES = [
      ["ui/ROTATE_RIGHT", [0, 0]],
      ["ui/ROTATE_LEFT", [0, 0]],
      ["ui/ROTATE_180", [0, 0]],
      ["ui/FLIP_HORIZONTAL", [0, 0]],
      ["ui/FLIP_VERTICAL", [0, 0]],
      ["ui/ROTATE_RIGHT", [0, 1]],
    ];
    for (const [action, from] of CASES) {
      const label = `${action} from ${from}`;
      await setUI(page, "animateBoard", false);
      await setUI(page, "boardTransform", from);
      await setUI(page, "animateBoard", true);
      await expect
        .poll(async () => (await stats()).animating, { timeout: 30000 })
        .toBe(false);
      // The turn starts in the flush that gives the pieces
      const moving = await page.evaluate(async (action) => {
        const { scene } = window.__vm.BoardScene;
        scene.setTimeScale(0.1);
        window.app.$store.dispatch(action);
        await window.app.$nextTick();
        return scene.stats().moving;
      }, action);
      expect(moving, label).toBeGreaterThan(0);
      await expect
        .poll(async () => (await stats()).animating, {
          timeout: 30000,
          message: label,
        })
        .toBe(false);
      const animated = await snapshot();
      await setUI(page, "animateBoard", false);
      await setUI(page, "boardTransform", from);
      const unanimated = await page.evaluate(async (action) => {
        const { scene } = window.__vm.BoardScene;
        window.app.$store.dispatch(action);
        await window.app.$nextTick();
        return scene.stats().moving;
      }, action);
      expect(unanimated, label).toBe(0);
      expect(await snapshot(), label).toEqual(animated);
    }
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
    await setUI(page, "boardTransform", [0, 0]);
    await setUI(page, "animateBoard", true);
  });

  test("a turn lifts the board and turns it with its pieces", async ({
    page,
  }) => {
    const stats = () =>
      page.evaluate(() => window.__vm.BoardScene.scene.stats());
    const snapshot = () =>
      page.evaluate(() => window.__vm.BoardScene.scene.snapshot());
    await expect
      .poll(async () => (await stats()).animating, { timeout: 30000 })
      .toBe(false);
    await sceneAtRest(page);
    const before = await snapshot();
    const calls = (await stats()).calls;
    expect(before.body).toBe(undefined);
    // Slow enough that, however long a frame takes, some are drawn mid-way
    await page.evaluate(() => {
      window.__vm.BoardScene.scene.setTimeScale(0.02);
      window.app.$store.dispatch("ui/ROTATE_RIGHT");
    });
    // The front canvas's alpha where c4, an empty square, is drawn: lying at
    // `lift`, turned by `angle` from where it lay before the turn
    const c4 = before.squares.find((square) => square.coord === "c4");
    const frontAlpha = (page, square, angle, lift) =>
      page.evaluate(
        async ([square, angle, lift]) => {
          const { camera } = await window.app.$scene3d();
          const canvas = document.querySelector(".board-scene-front");
          const x = square.x * Math.cos(angle) - square.z * Math.sin(angle);
          const z = square.x * Math.sin(angle) + square.z * Math.cos(angle);
          const [px, py] = camera.project(window.__vm.BoardScene.camera, [
            x,
            lift,
            z,
          ]);
          const ratio = canvas.width / canvas.getBoundingClientRect().width;
          return canvas
            .getContext("2d")
            .getImageData(Math.floor(px * ratio), Math.floor(py * ratio), 1, 1)
            .data[3];
        },
        [square, angle, lift]
      );
    let mid = null;
    let alpha = null;
    await expect
      .poll(
        async () => {
          // The snapshot and the front canvas, from the same frame
          [mid, alpha] = await page.evaluate(
            async ([square]) => {
              const { camera } = await window.app.$scene3d();
              const snapshot = window.__vm.BoardScene.scene.snapshot();
              const { body } = snapshot;
              if (!body) return [snapshot, null];
              const canvas = document.querySelector(".board-scene-front");
              const { angle, lift } = body;
              const x = square.x * Math.cos(angle) - square.z * Math.sin(angle);
              const z = square.x * Math.sin(angle) + square.z * Math.cos(angle);
              const [px, py] = camera.project(window.__vm.BoardScene.camera, [
                x,
                lift,
                z,
              ]);
              const ratio = canvas.width / canvas.getBoundingClientRect().width;
              const pixel = canvas
                .getContext("2d")
                .getImageData(
                  Math.floor(px * ratio),
                  Math.floor(py * ratio),
                  1,
                  1
                ).data;
              return [snapshot, pixel[3]];
            },
            [c4]
          );
          const { body } = mid;
          return Boolean(
            body &&
              body.lift > 0.5 &&
              Math.abs(body.angle) > 0.2 &&
              Math.abs(body.angle) < Math.PI / 2 - 0.2
          );
        },
        { timeout: 120000 }
      )
      .toBe(true);
    // The lifted body is drawn in front of the interface, its squares too
    expect(alpha).toBe(255);
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
    const { angle, lift } = mid.body;
    const onBoard = (p) => Math.abs(p.x) < 3 && Math.abs(p.z) < 3;
    const old = new Map(before.pieces.map((p) => [p.id, p]));
    mid.pieces.forEach((p) => {
      const q = old.get(p.id);
      expect(p.scale, p.id).toBe(1);
      if (!onBoard(q)) {
        // The reserve stays where it is
        expect(p, p.id).toEqual(q);
        return;
      }
      // On the body: turned about the centre and lifted with it
      const x = q.x * Math.cos(angle) - q.z * Math.sin(angle);
      const z = q.x * Math.sin(angle) + q.z * Math.cos(angle);
      expect(p.x, p.id).toBeCloseTo(x, 6);
      expect(p.z, p.id).toBeCloseTo(z, 6);
      expect(p.y, p.id).toBeCloseTo(q.y + lift, 6);
    });
    // Every shade still lies under its piece, on the body too
    expect(mid.contacts).toBe(before.contacts);
    await expect
      .poll(async () => (await stats()).animating, { timeout: 30000 })
      .toBe(false);
    await sceneAtRest(page);
    const after = await snapshot();
    expect(after.body).toBe(undefined);
    expect(after.contacts).toBe(before.contacts);
    // At rest the scene draws as it did before, and only the pieces in front
    expect((await stats()).calls).toBe(calls);
    const c4After = after.squares.find((square) => square.coord === "c4");
    expect(await frontAlpha(page, c4After, 0, 0)).toBe(0);
    await setUI(page, "boardTransform", [0, 0]);
  });

  test("a flip leaves the pieces on the mirror line where they are", async ({
    page,
  }) => {
    // a1 and b2 lie on a diagonal, which [1, 1] may mirror the board across;
    // which pieces lie on the mirror line is worked out below
    await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b2 e5 3. Cc3 Sd4 4. c3> e4');
    await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
    await find(page, "BoardScene");
    await setUI(page, "boardTransform", [0, 0]);
    await expect
      .poll(
        () =>
          page.evaluate(() => window.__vm.BoardScene.scene.stats().animating),
        { timeout: 30000 }
      )
      .toBe(false);
    const result = await page.evaluate(async () => {
      const { layout } = await window.app.$scene3d();
      const { scene } = window.__vm.BoardScene;
      const { state } = window.app.$store;
      const place = (transform) =>
        layout.pieceTransforms({
          pieces: state.game.board.pieces,
          config: state.game.config,
          transform,
          showUnplayed: true,
        });
      const before = place([0, 0]);
      const after = place([1, 1]);
      const onLine = after
        .filter((p, i) => p.x === before[i].x && p.z === before[i].z)
        .filter((p) => Math.abs(p.x) < 3 && Math.abs(p.z) < 3)
        .map((p) => p.id);
      const changed = after.filter(
        (p, i) => p.x !== before[i].x || p.z !== before[i].z
      ).length;
      scene.setTimeScale(0.1);
      window.app.$store.dispatch("ui/SET_UI", ["boardTransform", [1, 1]]);
      await window.app.$nextTick();
      const snapshot = scene.snapshot();
      const shown = new Map(snapshot.pieces.map((p) => [p.id, p]));
      const target = new Map(after.map((p) => [p.id, p]));
      return {
        kind: layout.boardTurn([0, 0], [1, 1]).kind,
        onLine,
        changed,
        moving: snapshot.moving,
        // Each piece on the line, drawn exactly where it rests
        still: onLine.every((id) => {
          const { x, y, z } = shown.get(id);
          const p = target.get(id);
          return x === p.x && y === p.y && z === p.z;
        }),
      };
    });
    expect(result.kind).toBe("flip");
    expect(result.onLine.length).toBeGreaterThan(0);
    expect(result.moving).toBe(result.changed);
    expect(result.still).toBe(true);
    await expect
      .poll(
        () =>
          page.evaluate(() => window.__vm.BoardScene.scene.stats().animating),
        { timeout: 60000 }
      )
      .toBe(false);
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
    await setUI(page, "boardTransform", [0, 0]);
  });

  test("the in-board labels are hidden while the board turns", async ({
    page,
  }) => {
    await setUI(page, "axisLabelsSmall", true);
    await expect
      .poll(() => marksDrawn(page), { timeout: 30000 })
      .toBeGreaterThan(0);
    const turning = await page.evaluate(async () => {
      const { scene } = window.__vm.BoardScene;
      scene.setTimeScale(0.1);
      window.app.$store.dispatch("ui/ROTATE_180");
      await window.app.$nextTick();
      // The next frame drawn, mid-turn
      scene.drawNow();
      return { marks: scene.stats().marks, animating: scene.stats().animating };
    });
    expect(turning).toEqual({ marks: 0, animating: true });
    // A flip too
    await expect
      .poll(() => atRestWithMarks(page), { timeout: 60000 })
      .toBe(true);
    const flipping = await page.evaluate(async () => {
      const { scene } = window.__vm.BoardScene;
      window.app.$store.dispatch("ui/FLIP_HORIZONTAL");
      await window.app.$nextTick();
      scene.drawNow();
      return { marks: scene.stats().marks, animating: scene.stats().animating };
    });
    expect(flipping).toEqual({ marks: 0, animating: true });
    await expect
      .poll(() => atRestWithMarks(page), { timeout: 60000 })
      .toBe(true);
    // A turn cut short by a second one settles once, and the labels return
    await recordSettles(page);
    await page.evaluate(async (turnRight) => {
      const turn = new Function(`return (${turnRight})`)();
      turn();
      await window.app.$nextTick();
      turn();
      await window.app.$nextTick();
    }, turnRight.toString());
    await expect
      .poll(() => atRestWithMarks(page), { timeout: 60000 })
      .toBe(true);
    expect(await stopSettles(page)).toEqual([{ turns: 2, animating: false }]);
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
    await setUI(page, "boardTransform", [0, 0]);
  });

  test("the transform set to what it is leaves the labels shown", async ({
    page,
  }) => {
    await setUI(page, "axisLabelsSmall", true);
    const stats = () =>
      page.evaluate(() => window.__vm.BoardScene.scene.stats());
    const atRest = async () => {
      await expect
        .poll(async () => (await stats()).animating, { timeout: 30000 })
        .toBe(false);
    };
    // Whether the marks are hidden, in a frame drawn now
    const turning = () =>
      page.evaluate(() => {
        const { scene } = window.__vm.BoardScene;
        scene.drawNow();
        return scene.stats().marks === 0;
      });
    await setUI(page, "boardTransform", [0, 0]);
    await atRest();
    // Already at [0, 0]
    await page.evaluate(() => window.app.$store.dispatch("ui/RESET_TRANSFORM"));
    await atRest();
    expect(await turning()).toBe(false);
    // After a real turn has settled, the same transform again
    await page.evaluate(() => window.app.$store.dispatch("ui/ROTATE_RIGHT"));
    await atRest();
    await expect.poll(turning, { timeout: 30000 }).toBe(false);
    await page.evaluate(() =>
      window.app.$store.dispatch("ui/SET_UI", [
        "boardTransform",
        window.app.$store.state.ui.boardTransform,
      ])
    );
    await atRest();
    expect(await turning()).toBe(false);
    await setUI(page, "boardTransform", [0, 0]);
  });

  test("a second turn carries on from the first, and the labels come back once", async ({
    page,
  }) => {
    await setUI(page, "axisLabelsSmall", true);
    await setUI(page, "boardTransform", [0, 0]);
    const stats = () =>
      page.evaluate(() => window.__vm.BoardScene.scene.stats());
    await expect
      .poll(async () => (await stats()).animating, { timeout: 30000 })
      .toBe(false);
    // Two presses 150 ms apart: the second comes while the first turns
    await recordSettles(page);
    const during = await page.evaluate(async (turnRight) => {
      const vm = window.__vm.BoardScene;
      const turn = new Function(`return (${turnRight})`)();
      turn();
      await new Promise((resolve) => setTimeout(resolve, 150));
      turn();
      await window.app.$nextTick();
      return {
        animating: vm.scene.stats().animating,
        body: Boolean(vm.scene.snapshot().body),
      };
    }, turnRight.toString());
    // Not snapped to the end: the board still turns, lifted
    expect(during).toEqual({ animating: true, body: true });
    await expect
      .poll(async () => (await stats()).animating, { timeout: 60000 })
      .toBe(false);
    const animated = await page.evaluate(() =>
      window.__vm.BoardScene.scene.snapshot()
    );
    expect(animated.body).toBe(undefined);
    expect(
      await page.evaluate(() => window.app.$store.state.ui.boardTransform)
    ).toEqual([2, 0]);
    // The labels are shown at rest. The scene says it has settled only once
    // nothing animates, and last after the second turn. Where frames are
    // slow (software rendering), the first turn can end before the second
    // press is seen: the second is then a turn of its own, and each settles.
    await expect
      .poll(() => atRestWithMarks(page), { timeout: 30000 })
      .toBe(true);
    const settles = await stopSettles(page);
    expect(settles.length).toBeGreaterThanOrEqual(1);
    expect(settles.length).toBeLessThanOrEqual(2);
    settles.forEach((settle) => expect(settle.animating).toBe(false));
    expect(settles[settles.length - 1].turns).toBe(2);
    expect(settles.filter((settle) => settle.turns === 2)).toHaveLength(1);
    // Where a half turn at once leaves the board
    await setUI(page, "animateBoard", false);
    await setUI(page, "boardTransform", [0, 0]);
    await setUI(page, "boardTransform", [2, 0]);
    const unanimated = await page.evaluate(() =>
      window.__vm.BoardScene.scene.snapshot()
    );
    expect(animated).toEqual(unanimated);
    await setUI(page, "boardTransform", [0, 0]);
    await setUI(page, "animateBoard", true);
  });

  test("however a turn is interrupted, nothing is left turning", async ({
    page,
  }) => {
    await setUI(page, "axisLabelsSmall", true);
    await setUI(page, "boardTransform", [0, 0]);
    const stats = () =>
      page.evaluate(() => window.__vm.BoardScene.scene.stats());
    const atRest = async (label) => {
      await expect
        .poll(() => atRestWithMarks(page), { timeout: 60000, message: label })
        .toBe(true);
    };
    await atRest("before");
    // Slow, so that each change comes mid-way
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0.1));

    // The same transform again, mid-turn: the turn goes on
    const same = await page.evaluate(async () => {
      const { scene } = window.__vm.BoardScene;
      window.app.$store.dispatch("ui/ROTATE_RIGHT");
      await window.app.$nextTick();
      window.app.$store.dispatch("ui/SET_UI", [
        "boardTransform",
        [...window.app.$store.state.ui.boardTransform],
      ]);
      await window.app.$nextTick();
      return {
        animating: scene.stats().animating,
        body: Boolean(scene.snapshot().body),
      };
    });
    expect(same).toEqual({ animating: true, body: true });
    await atRest("the same transform");
    expect(
      await page.evaluate(() => window.app.$store.state.ui.boardTransform)
    ).toEqual([1, 0]);

    // Three changes, a flip among them, each in its own flush within one
    // frame: the board ends where the last puts it
    await page.evaluate(async () => {
      const { $store } = window.app;
      $store.dispatch("ui/ROTATE_RIGHT");
      await window.app.$nextTick();
      $store.dispatch("ui/FLIP_HORIZONTAL");
      await window.app.$nextTick();
      $store.dispatch("ui/ROTATE_LEFT");
      await window.app.$nextTick();
    });
    expect((await stats()).animating).toBe(true);
    await atRest("three changes");
    const animated = await page.evaluate(() =>
      window.__vm.BoardScene.scene.snapshot()
    );
    const transform = await page.evaluate(
      () => window.app.$store.state.ui.boardTransform
    );
    await setUI(page, "animateBoard", false);
    await setUI(page, "boardTransform", [0, 0]);
    await setUI(page, "boardTransform", transform);
    expect(animated).toEqual(
      await page.evaluate(() => window.__vm.BoardScene.scene.snapshot())
    );
    await setUI(page, "animateBoard", true);

    // 3D left mid-turn, and chosen again
    await page.evaluate(async () => {
      window.app.$store.dispatch("ui/ROTATE_RIGHT");
      await window.app.$nextTick();
    });
    expect((await stats()).animating).toBe(true);
    await choose(page, "2.5d");
    await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
    await choose(page, "3d");
    await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
    await find(page, "Board");
    await find(page, "BoardScene");
    await atRest("3D left");

    // The board's size changed mid-turn
    await page.evaluate(async () => {
      window.__vm.BoardScene.scene.setTimeScale(0.1);
      window.app.$store.dispatch("ui/ROTATE_RIGHT");
      await window.app.$nextTick();
    });
    expect((await stats()).animating).toBe(true);
    await loadPTN(page, '[Size "5"]\n\n1. a1 e5 2. b2');
    await find(page, "Board");
    await find(page, "BoardScene");
    await atRest("a new size");
    const squares = await page.evaluate(
      () => window.__vm.BoardScene.scene.snapshot().squares.length
    );
    expect(squares).toBe(25);
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
    await setUI(page, "boardTransform", [0, 0]);
  });

  // Where the scene's camera draws the whole board's centre, the view's
  // pivot, and how far apart it draws the board's left and right edges
  const centre = (page) =>
    page.evaluate(async () => {
      const { camera } = await window.app.$scene3d();
      const cam = window.__vm.BoardScene.camera;
      const { center } = window.__vm.Board.sceneLayout;
      const [l, r] = [-3, 3].map((x) => camera.project(cam, [x, 0, 0]));
      return {
        at: camera.project(cam, [center.x, 0, center.z]),
        span: Math.hypot(r[0] - l[0], r[1] - l[1]),
      };
    });
  // The centre once the camera has come to rest: two equal readings half a
  // second apart
  const settledCentre = async (page) => {
    let last = null;
    await expect
      .poll(
        async () => {
          const now = await centre(page);
          const same =
            last &&
            now.span === last.span &&
            now.at.every((v, i) => v === last.at[i]);
          last = now;
          return Boolean(same);
        },
        { timeout: 30000, intervals: [500] }
      )
      .toBe(true);
    return last;
  };
  const ui = (page) =>
    page.evaluate(() => {
      const { ui, game } = window.app.$store.state;
      return {
        zoom: ui.board3DZoom,
        rotation: ui.boardRotation,
        ply: game.position.plyID,
      };
    });
  // A point on the space itself, by its left edge: clear of the board
  // container, zoomed in to 2 or not, of the controls along that edge, and
  // of the loading overlay as it fades out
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
  const tilt = (page, rotation) =>
    page.evaluate((rotation) => {
      window.__vm.Board.boardRotation = rotation;
      return window.app.$store.dispatch("ui/SET_UI", [
        "boardRotation",
        rotation,
      ]);
    }, rotation);

  test("zoom keeps the board's centre", async ({ page }) => {
    await tilt(page, [0, 0.65]);
    const before = await settledCentre(page);
    await setUI(page, "board3DZoom", 2);
    await expect
      .poll(
        async () => {
          const { at, span } = await centre(page);
          return (
            // Zoomed (not quite twice as wide, under perspective)
            span / before.span > 1.9 &&
            Math.hypot(at[0] - before.at[0], at[1] - before.at[1])
          );
        },
        { timeout: 30000 }
      )
      .toBeLessThan(0.5);
    // Flat, the DOM board doubles
    await setUI(page, "board3DZoom", 1);
    await tilt(page, [0, 0]);
    await settledCentre(page);
    const width = () =>
      page.locator(".board").evaluate((el) => el.getBoundingClientRect().width);
    const flat = await width();
    await setUI(page, "board3DZoom", 2);
    await expect
      .poll(async () => Math.abs((await width()) - 2 * flat), {
        timeout: 30000,
      })
      .toBeLessThan(2);
    await setUI(page, "board3DZoom", 1);
    await tilt(page, [0, 0.65]);
  });

  test("two fingers zoom and tilt", async ({ browser, baseURL }) => {
    // A second app loaded beside the worker's own
    test.setTimeout(400000);
    // A touchscreen from the start, in a page of its own: Quasar's
    // v-touch-pan listens for touches only where the page found one when it
    // loaded. The browser keeps its launch args (WebGL, web security).
    const context = await browser.newContext({
      ...devices["Desktop Chrome"],
      hasTouch: true,
      baseURL,
    });
    const page = await context.newPage();
    try {
      const cdp = await context.newCDPSession(page);
      await openApp(page, { timeout: 120000 });
      // Drawn cheaply: the test measures the view, not the picture
      await page.evaluate(
        (options) => (window.__sceneTest = options),
        CHEAP_SCENE
      );
      await setUI(page, "showPTN", false);
      // Two fingers tilt the board: Tilt, not the default Turntable
      await setUI(page, "board3DRotation", "tilt");
      await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b1 e6 3. b2 Sd3');
      await choose(page, "3d");
      await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
      await find(page, "Board");
      await find(page, "BoardScene");
      expect(await page.evaluate(() => window.app.$q.platform.has.touch)).toBe(
        true
      );
      await settledCentre(page);
      const touch = (type, points) =>
        cdp.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: points.map(([x, y], id) => ({ x, y, id })),
        });
      // Two fingers from `from` to `to`, each [[x, y], [x, y]], in five steps
      const fingers = async (from, to) => {
        await touch("touchStart", from);
        for (let i = 1; i <= 5; i++) {
          await touch(
            "touchMove",
            from.map(([x, y], f) => [
              x + ((to[f][0] - x) * i) / 5,
              y + ((to[f][1] - y) * i) / 5,
            ])
          );
        }
        await touch("touchEnd", []);
      };
      const near = (a, b) =>
        a.every((v, i) => Math.abs(v - b[i]) < 0.02) || `${a} vs ${b}`;
      // Once the gesture is saved: the zoom and tilt stored, and the tilt
      // shown the one stored
      const saved = async () => {
        await expect
          .poll(
            () =>
              page.evaluate(() => {
                const { Board } = window.__vm;
                const { ui } = window.app.$store.state;
                return (
                  !Board.pinching &&
                  Board.zoom === ui.board3DZoom &&
                  Board.boardRotation.every((v, i) => v === ui.boardRotation[i])
                );
              }),
            { timeout: 30000 }
          )
          .toBe(true);
        return ui(page);
      };
      const reset = async () => {
        await tilt(page, [0, 0.65]);
        await setUI(page, "board3DZoom", 1);
        await settledCentre(page);
        return ui(page);
      };
      const box = await page.locator(".board").boundingBox();
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;

      // Fingers moving apart about a still midpoint zoom, and tilt nothing
      let before = await reset();
      await fingers(
        [
          [cx - 50, cy],
          [cx + 50, cy],
        ],
        [
          [cx - 100, cy],
          [cx + 100, cy],
        ]
      );
      let after = await saved();
      expect(Math.abs(after.zoom - 2)).toBeLessThan(0.05);
      expect(near(after.rotation, before.rotation)).toBe(true);
      expect(after.ply).toBe(before.ply);

      // Out in the space too, pinching in up and down, which one finger
      // would tilt by
      const start = await outside(page);
      before = after;
      await fingers(
        [
          [start.x, start.y - 100],
          [start.x, start.y + 100],
        ],
        [
          [start.x, start.y - 50],
          [start.x, start.y + 50],
        ]
      );
      after = await saved();
      expect(Math.abs(after.zoom - 1)).toBeLessThan(0.05);
      expect(near(after.rotation, before.rotation)).toBe(true);

      // One finger 100 px up the space, past where it began to turn (30 px
      // up: past twice its slop, Board.vue's dragDown), tilts the board
      before = await reset();
      await touch("touchStart", [[start.x, start.y]]);
      for (let dy = 30; dy <= 130; dy += 20) {
        await touch("touchMove", [[start.x, start.y - dy]]);
      }
      await touch("touchEnd", []);
      after = await saved();
      const oneFinger = after.rotation[1] - before.rotation[1];
      expect(oneFinger).toBeGreaterThan(0.2);

      // Two fingers 100 px up, as far apart as they began, tilt it as far,
      // and zoom nothing
      before = await reset();
      await fingers(
        [
          [cx - 60, cy],
          [cx + 60, cy],
        ],
        [
          [cx - 60, cy - 100],
          [cx + 60, cy - 100],
        ]
      );
      after = await saved();
      expect(
        Math.abs(after.rotation[1] - before.rotation[1] - oneFinger)
      ).toBeLessThan(0.02);
      expect(Math.abs(after.rotation[0] - before.rotation[0])).toBeLessThan(
        0.02
      );
      expect(Math.abs(after.zoom - before.zoom)).toBeLessThan(0.02);
      expect(after.ply).toBe(before.ply);

      // Both at once: apart and up
      before = await reset();
      await fingers(
        [
          [cx - 50, cy],
          [cx + 50, cy],
        ],
        [
          [cx - 100, cy - 100],
          [cx + 100, cy - 100],
        ]
      );
      after = await saved();
      expect(Math.abs(after.zoom - 2)).toBeLessThan(0.05);
      expect(
        Math.abs(after.rotation[1] - before.rotation[1] - oneFinger)
      ).toBeLessThan(0.02);

      // In turntable mode, two fingers turn the turntable: up, the
      // elevation; sideways, the azimuth; and the tilt not at all
      await reset();
      await setUI(page, "board3DRotation", "turntable");
      const turntable = () =>
        page.evaluate(() => [...window.app.$store.state.ui.board3DTurntable]);
      const turnedFrom = await turntable();
      await fingers(
        [
          [cx - 60, cy],
          [cx + 60, cy],
        ],
        [
          [cx - 60, cy - 100],
          [cx + 60, cy - 100],
        ]
      );
      await expect
        .poll(async () => (await turntable())[1], { timeout: 30000 })
        .toBeGreaterThan(turnedFrom[1] + 5);
      expect((await turntable())[0]).toBe(turnedFrom[0]);
      const raised = await turntable();
      await fingers(
        [
          [cx - 60, cy],
          [cx + 60, cy],
        ],
        [
          [cx + 40, cy],
          [cx + 160, cy],
        ]
      );
      await expect
        .poll(async () => (await turntable())[0], { timeout: 30000 })
        .not.toBe(raised[0]);
      expect((await turntable())[1]).toBe(raised[1]);
      expect((await ui(page)).rotation).toEqual([0, 0.65]);
      await setUI(page, "board3DRotation", "tilt");
    } finally {
      await context.close();
    }
  });

  test("a saved zoom out of range is brought into it", async ({ page }) => {
    // The container's transform and the scene's camera for a zoom, as the
    // given one would make them, and as they are
    const view = (zoom) =>
      page.evaluate(async (zoom) => {
        const { camera } = await window.app.$scene3d();
        const B = window.__vm.Board;
        const rotation = B.boardRotation;
        const transform = {
          rotation,
          ...camera.zoomed({
            base: B.sceneFit,
            zoom,
            rotation,
            metrics: B.sceneMetrics,
            layout: B.sceneLayout,
            perspective: B.scenePerspective,
          }),
        };
        const expected = camera.cameraFor({
          matrix: camera.cssMatrix(transform),
          metrics: B.sceneMetrics,
          layout: B.sceneLayout,
          perspective: B.scenePerspective,
        });
        const actual = window.__vm.BoardScene.camera;
        const points = [
          [-3, 0, -3],
          [3, 0, 3],
        ];
        // As the browser writes it back
        const probe = document.createElement("div");
        probe.style.transform = camera.cssTransform(transform);
        return {
          css: probe.style.transform,
          style: document.querySelector(".board-container").style.transform,
          worst: Math.max(
            ...points.flatMap((p) => {
              const a = camera.project(actual, p);
              const e = camera.project(expected, p);
              return [Math.abs(a[0] - e[0]), Math.abs(a[1] - e[1])];
            })
          ),
        };
      }, zoom);
    try {
      for (const [saved, zoom] of [
        [0, 0.5],
        [10, 3],
        ["big", 1],
      ]) {
        await setUI(page, "board3DZoom", 2);
        await setUI(page, "board3DZoom", saved);
        await expect
          .poll(
            async () => {
              const { css, style, worst } = await view(zoom);
              return css === style && worst < 0.5;
            },
            { timeout: 30000, message: `${saved} as ${zoom}` }
          )
          .toBe(true);
      }
    } finally {
      await setUI(page, "board3DZoom", 1);
    }
  });

  test("Ctrl+wheel zooms and the wheel navigates", async ({ page }) => {
    await setUI(page, "scrollNavigation", true);
    // Mid-game, where a step forward is a new ply
    await page.evaluate(() =>
      window.app.$store.dispatch("game/GO_TO_PLY", { plyID: 2, isDone: true })
    );
    const before = await ui(page);
    const box = await page.locator(".board").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -200);
    await page.keyboard.up("Control");
    await expect
      .poll(async () => (await ui(page)).zoom, { timeout: 30000 })
      .toBeGreaterThan(1.1);
    expect((await ui(page)).ply).toBe(before.ply);
    const zoomed = (await ui(page)).zoom;
    // However far one event scrolls, it zooms by about 10%
    expect(zoomed).toBeLessThan(1.15);
    await page.mouse.wheel(0, 300);
    await expect
      .poll(async () => (await ui(page)).ply, { timeout: 30000 })
      .not.toBe(before.ply);
    expect((await ui(page)).zoom).toBe(zoomed);
    await setUI(page, "board3DZoom", 1);
  });

  test("zoom is reset and remembered", async ({ page }) => {
    const defaultRotation = await page.evaluate(
      () => window.app.$store.state.ui.defaults.boardRotation
    );
    // A right-click resets the zoom and the tilt
    await tilt(page, [0.3, 0.9]);
    await setUI(page, "board3DZoom", 2);
    await expect
      .poll(() => page.evaluate(() => window.__vm.Board.zoom), {
        timeout: 30000,
      })
      .toBe(2);
    let at = await outside(page);
    await page.mouse.click(at.x, at.y, { button: "right" });
    await expect
      .poll(async () => (await ui(page)).zoom, { timeout: 30000 })
      .toBe(1);
    expect((await ui(page)).rotation).toEqual(defaultRotation);
    // A double-click, the zoom alone
    await tilt(page, [0.3, 0.9]);
    await setUI(page, "board3DZoom", 2);
    await expect
      .poll(() => page.evaluate(() => window.__vm.Board.zoom), {
        timeout: 30000,
      })
      .toBe(2);
    at = await outside(page);
    await page.mouse.dblclick(at.x, at.y);
    await expect
      .poll(async () => (await ui(page)).zoom, { timeout: 30000 })
      .toBe(1);
    expect((await ui(page)).rotation).toEqual([0.3, 0.9]);
    await tilt(page, [0, 0.65]);
    // Kept across a reload
    await setUI(page, "board3DZoom", 1.5);
    await openApp(page, { timeout: 120000 });
    await choose(page, "3d");
    await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
    expect((await ui(page)).zoom).toBe(1.5);
    await setUI(page, "board3DZoom", 1);
  });

  test("a resize keeps the lamps, and draws the coordinates once", async ({
    page,
  }) => {
    const stats = () =>
      page.evaluate(() => window.__vm.BoardScene.scene.stats());
    await setUI(page, "axisLabelsSmall", false);
    await expect
      .poll(async () => (await stats()).labels, { timeout: 30000 })
      .toBe(12);
    const before = await stats();
    const viewport = page.viewportSize();
    try {
      // Smaller each time, so that the board, and its coordinates, shrink
      for (const scale of [0.9, 0.8]) {
        const layouts = (await stats()).layouts;
        await page.setViewportSize({
          width: Math.round(viewport.width * scale),
          height: Math.round(viewport.height * scale),
        });
        await expect
          .poll(async () => (await stats()).layouts, { timeout: 30000 })
          .toBeGreaterThan(layouts);
      }
      // Come to rest: the same layout count half a second apart
      let last = -1;
      await expect
        .poll(
          async () => {
            const { layouts } = await stats();
            const same = layouts === last;
            last = layouts;
            return same;
          },
          { timeout: 30000, intervals: [500] }
        )
        .toBe(true);
      const after = await stats();
      expect(after.lampsBuilt).toBe(1);
      expect(after.labels).toBe(12);
      // Each new size drew them anew, but no layout drew them twice
      const builds = after.labelBuilds - before.labelBuilds;
      expect(builds).toBeGreaterThanOrEqual(2);
      expect(builds).toBeLessThanOrEqual(after.layouts - before.layouts);
    } finally {
      await page.setViewportSize(viewport);
      await setUI(page, "axisLabelsSmall", true);
    }
  });

  test("a resize never stretches the canvas or parts the DOM from the scene", async ({
    page,
  }) => {
    // Samples, at the start of every frame until stopped, how far the
    // canvas's box is from its drawing buffer's aspect (in px of its height),
    // and how far the DOM board is from the board as the canvas shows it
    // (the camera's picture, where the canvas is and at the size it is shown)
    const start = () =>
      page.evaluate(async () => {
        const { camera } = await window.app.$scene3d();
        const { Board, BoardScene } = window.__vm;
        const sampling = { on: true, stretch: 0, apart: 0, samples: 0 };
        window.__resizing = sampling;
        const frame = () => {
          if (!sampling.on) return;
          const canvas = document.querySelector(".board-scene-canvas");
          const c = canvas.getBoundingClientRect();
          const ratio = Math.min(window.devicePixelRatio, 1.5);
          const bw = canvas.width / ratio;
          const bh = canvas.height / ratio;
          sampling.stretch = Math.max(
            sampling.stretch,
            Math.abs(c.width / c.height - bw / bh) * c.height
          );
          const b = document.querySelector(".board").getBoundingClientRect();
          const n = Board.config.size / 2;
          const pts = [
            [-n, -n],
            [n, -n],
            [-n, n],
            [n, n],
          ].map(([x, z]) => camera.project(BoardScene.camera, [x, 0, z]));
          const xs = pts.map((p) => c.left + (p[0] * c.width) / bw);
          const ys = pts.map((p) => c.top + (p[1] * c.height) / bh);
          const apart = Math.max(
            Math.abs(Math.min(...xs) - b.left),
            Math.abs(Math.max(...xs) - b.right),
            Math.abs(Math.min(...ys) - b.top),
            Math.abs(Math.max(...ys) - b.bottom)
          );
          if (apart > sampling.apart) {
            // The worst frame, to say what was apart
            const s = canvas.parentNode.getBoundingClientRect();
            sampling.worst = JSON.stringify({
              space: [s.left, s.top, s.width, s.height],
              canvas: [c.left, c.top, c.width, c.height],
              board: [b.left, b.top, b.width, b.height],
              scene: [Math.min(...xs), Math.min(...ys)],
            });
          }
          sampling.apart = Math.max(sampling.apart, apart);
          sampling.samples++;
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      });
    const stop = () =>
      page.evaluate(() => {
        window.__resizing.on = false;
        const { stretch, apart, samples, worst } = window.__resizing;
        return { stretch, apart, samples, worst };
      });
    // Until the board has stayed where it is for a second
    const still = async () => {
      let last = null;
      let same = 0;
      await expect
        .poll(
          async () => {
            const now = await page
              .locator(".board")
              .evaluate((el) => JSON.stringify(el.getBoundingClientRect()));
            same = now === last ? same + 1 : 0;
            last = now;
            return same >= 2;
          },
          { timeout: 30000, intervals: [500] }
        )
        .toBe(true);
    };
    const viewport = page.viewportSize();
    try {
      // Where the drawer leaves the board less width, so that it shrinks
      await page.setViewportSize({ width: 900, height: 720 });
      await still();
      for (const step of ["open", "close", "window"]) {
        await start();
        if (step === "window") {
          // The window dragged smaller, a step every frame or so
          for (let i = 1; i <= 6; i++) {
            await page.setViewportSize({
              width: 900 - 30 * i,
              height: 720 - 20 * i,
            });
          }
        } else {
          await setUI(page, "showPTN", step === "open");
        }
        await still();
        const { stretch, apart, samples, worst } = await stop();
        expect(samples, step).toBeGreaterThan(5);
        expect(stretch, step).toBeLessThanOrEqual(1);
        expect(apart, `${step}: ${worst}`).toBeLessThanOrEqual(1.5);
      }
    } finally {
      await setUI(page, "showPTN", false);
      await page.setViewportSize(viewport);
    }
  });

  test("a lost context falls back and comes back", async ({ page }) => {
    const lose = await page.evaluate(() => {
      const gl = window.__vm.BoardScene.$el.getContext("webgl2");
      window.__lose = gl.getExtension("WEBGL_lose_context");
      if (window.__lose) window.__lose.loseContext();
      return Boolean(window.__lose);
    });
    test.skip(!lose, "this browser can't lose a context on request");
    await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
    await expect(page.locator(".board-container .stone").first()).toBeVisible({
      timeout: 30000,
    });
    await expect(page.locator(".board-scene-front")).toHaveCount(0, {
      timeout: 30000,
    });
    await page.evaluate(() => window.__lose.restoreContext());
    await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
    await expect(page.locator(".board-container .stone")).toHaveCount(0, {
      timeout: 30000,
    });
    await expect(page.locator(".board-scene-front")).toHaveCount(1, {
      timeout: 30000,
    });
  });

  // A context lost while the scene is kept out of sight is not waited for:
  // back in 3D, the scene is made again
  test("a context lost while 3D is left is made again on return", async ({
    page,
  }) => {
    // Kept, as the app keeps it, for the minute
    await page.evaluate(() =>
      Object.assign(window.__sceneTest, { releaseDelay: 60000 })
    );
    try {
      await choose(page, "2d");
      await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
      const lose = await page.evaluate(() => {
        const gl = window.__vm.BoardScene.$el.getContext("webgl2");
        const lose = gl.getExtension("WEBGL_lose_context");
        if (lose) lose.loseContext();
        return Boolean(lose);
      });
      test.skip(!lose, "this browser can't lose a context on request");
      await expect
        .poll(() => page.evaluate(() => window.__vm.Board.sceneState))
        .toBe("lost");
      await choose(page, "3d");
      await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
      await find(page, "BoardScene");
      expect(
        await page.evaluate(() =>
          window.__vm.BoardScene.$el.getContext("webgl2").isContextLost()
        )
      ).toBe(false);
    } finally {
      await page.evaluate(() => delete window.__sceneTest.releaseDelay);
    }
  });

  test("leaving 3D gives the 2.5D board back", async ({ page }) => {
    await choose(page, "2.5d");
    await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
    await expect(page.locator(".board-scene-canvas")).toBeHidden({
      timeout: 30000,
    });
    expect(
      await page.locator(".board-container .stone").count()
    ).toBeGreaterThan(0);
    await expect
      .poll(
        () =>
          page.locator(".board-container").evaluate((el) => el.style.transform),
        { timeout: 30000 }
      )
      .toContain("scale(");
    const frames = await page.evaluate(
      () => window.__vm.BoardScene.scene.stats().frames
    );
    await page.evaluate(() => window.app.$store.dispatch("game/PREV", {}));
    await page.waitForTimeout(600);
    expect(
      await page.evaluate(() => window.__vm.BoardScene.scene.stats().frames)
    ).toBe(frames);
  });

  test("back in 3D, the scene shows the position as it is now", async ({
    page,
  }) => {
    // Only the pieces on the board, so that a count tells positions apart
    await setUI(page, "unplayedPieces", false);
    const stats = () =>
      page.evaluate(() => window.__vm.BoardScene.scene.stats());
    await expect
      .poll(async () => (await stats()).pieces, { timeout: 30000 })
      .toBe(6);
    const viewport = page.viewportSize();
    try {
      await choose(page, "2d");
      await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
      // Back to after 1. a1 f6, at another size
      for (let i = 0; i < 4; i++) {
        await page.evaluate(() => window.app.$store.dispatch("game/PREV", {}));
      }
      await page.setViewportSize({
        width: Math.round(viewport.width * 0.85),
        height: Math.round(viewport.height * 0.85),
      });
      // The 2D board has taken up the new size
      await expect
        .poll(
          () =>
            page.evaluate(() => {
              const { space } = window.__vm.Board;
              const el = document.querySelector(".board-space");
              return (
                space.width === el.offsetWidth &&
                space.height === el.offsetHeight
              );
            }),
          { timeout: 30000 }
        )
        .toBe(true);
      // What the scene has drawn, the moment it shows
      await page.evaluate(() => {
        const space = document.querySelector(".board-space");
        window.__shown = null;
        const observer = new MutationObserver(() => {
          if (space.classList.contains("board-scene")) {
            observer.disconnect();
            // The scene made again on the way back: the one left in 2D is
            // let go
            const walk = (vm) =>
              vm.$options.name === "BoardScene"
                ? vm
                : vm.$children.map(walk).find(Boolean);
            const BoardScene = walk(window.app);
            window.__shown = {
              pieces: BoardScene.scene.stats().pieces,
              // The space the scene was drawn and fitted for
              space: BoardScene.metrics && BoardScene.metrics.space,
            };
          }
        });
        observer.observe(space, {
          attributes: true,
          attributeFilter: ["class"],
        });
      });
      await choose(page, "3d");
      await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
      const shown = await page.evaluate(() => window.__shown);
      expect(shown.pieces).toBe(2);
      // Fitted to the space as it is now, not as it was before 2D
      await expect
        .poll(() => page.evaluate(() => window.__vm.Board.sceneMetrics.space), {
          timeout: 30000,
        })
        .toEqual(shown.space);
    } finally {
      await page.setViewportSize(viewport);
      await setUI(page, "unplayedPieces", true);
    }
  });

  test("out of 3D nothing is measured or followed for the scene", async ({
    page,
  }) => {
    for (const view of ["2.5d", "2d"]) {
      await choose(page, view);
      await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
      await page.evaluate(() => {
        const { Board, BoardScene } = window.__vm;
        window.__before = {
          metrics: Board.sceneMetrics,
          camera: BoardScene.camera,
        };
      });
      // A resize, a tilt and a move: in 3D each would measure or follow
      await setUI(page, "showPTN", true);
      await page.evaluate(() => (window.__vm.Board.boardRotation = [0.3, 0.9]));
      await page.evaluate(() => window.app.$store.dispatch("game/PREV", {}));
      await page.waitForTimeout(800);
      expect(
        await page.evaluate(() => {
          const { Board, BoardScene } = window.__vm;
          return [
            Board.sceneMetrics === window.__before.metrics, // measure never ran
            BoardScene.camera === window.__before.camera, // nothing followed
            Board.sceneLayout,
            Board.scenePerspective,
          ];
        }),
        view
      ).toEqual([true, true, null, 0]);
      await setUI(page, "showPTN", false);
      await page.evaluate(() => (window.__vm.Board.boardRotation = [0, 0.65]));
    }
  });

  test("counts and coordinates are printed on the scene's board", async ({
    page,
  }) => {
    // b2 ends three high: white's flat, black's flat, black's wall
    await loadPTN(
      page,
      '[Size "6"]\n\n1. a1 f6 2. b2 c2 3. b1 c2< 4. a2 Sc2 5. a3 c2<'
    );
    await setUI(page, "stackCounts", true);
    const unit = await page.evaluate(() => window.__vm.Board.sceneLayout.unit);
    const z = (locator) =>
      locator.evaluate(
        (el) => new DOMMatrix(getComputedStyle(el).transform).m43
      );
    // In the board (the default): the count lies on top of the stack, in the
    // scene
    const b2Top = await page.evaluate(() => {
      const pieces = window.app.$store.state.game.board.squares.b2.pieces;
      return pieces[pieces.length - 1];
    });
    await expect
      .poll(
        () =>
          page.evaluate(() =>
            window.__vm.BoardScene.scene
              .snapshot()
              .counts.map(({ pieceId, text }) => ({ pieceId, text }))
          ),
        { timeout: 30000 }
      )
      .toEqual([{ pieceId: b2Top, text: "3" }]);
    const [placed] = await page.evaluate(
      () => window.__vm.BoardScene.scene.snapshot().counts
    );
    expect(placed.x).toBeCloseTo(-1.5, 2);
    expect(placed.z).toBeCloseTo(1.5, 2);
    expect(placed.y).toBeCloseTo(2 * 0.1875 + 0.5, 2);
    // The coordinates are printed on the board, in the scene: each file's
    // letter at the bottom right of its square in the bottom row, each
    // rank's number at the top left of its square in the left column, the
    // middle of a box 1.5 of their ems wide in that corner
    const em = Math.min(0.15, 15 / unit);
    const marks = () =>
      page.evaluate(() => window.__vm.BoardScene.scene.snapshot().marks);
    await expect
      .poll(async () => (await marks()).length, { timeout: 30000 })
      .toBe(12);
    const inBoard = await marks();
    const of = (kind) => inBoard.filter((mark) => mark.kind === kind);
    expect(of("col").map((mark) => mark.text)).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
      "f",
    ]);
    expect(of("row").map((mark) => mark.text)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
    ]);
    const a1 = inBoard.find(
      (mark) => mark.coord === "a1" && mark.kind === "col"
    );
    expect(a1.x).toBeCloseTo(-2.5 + 0.5 - 0.75 * em, 4);
    expect(a1.z).toBeCloseTo(2.5 + 0.5 - 0.75 * em, 4);
    const a2 = inBoard.find((mark) => mark.coord === "a2");
    expect(a2.kind).toBe("row");
    expect(a2.x).toBeCloseTo(-2.5 - 0.5 + 0.75 * em, 4);
    expect(a2.z).toBeCloseTo(1.5 - 0.5 + 0.75 * em, 4);
    // Drawn, and nothing of them is DOM: the header is all there is over
    // the canvas
    expect(await marksDrawn(page)).toBe(12);
    await expect(page.locator(".scene-overlay")).toHaveCount(0);
    await expect(page.locator(".board-container .axis-label")).toHaveCount(0);
    // On the frame: coordinates move into the scene's frame, counts to the
    // corner, printed on the board
    await setUI(page, "axisLabelsSmall", false);
    await expect
      .poll(
        async () =>
          (
            await marks()
          ).map(({ coord, kind, text }) => ({
            coord,
            kind,
            text,
          })),
        { timeout: 30000 }
      )
      .toEqual([{ coord: "b2", kind: "count", text: "3" }]);
    const [count] = await marks();
    expect(count.x).toBeCloseTo(-1.5 + 0.5 - 0.75 * em, 4);
    expect(count.z).toBeCloseTo(1.5 + 0.5 - 0.75 * em, 4);
    await expect
      .poll(
        () => page.evaluate(() => window.__vm.BoardScene.scene.stats().labels),
        { timeout: 30000 }
      )
      .toBe(12);
    expect(
      await page
        .locator(".x-axis")
        .evaluate((el) => [
          getComputedStyle(el).visibility,
          el.getBoundingClientRect().height > 0,
        ])
    ).toEqual(["hidden", true]);
    // The header rides on the frame
    expect(await z(page.locator(".turn-indicator"))).toBeCloseTo(
      0.05 * unit,
      0
    );
    await setUI(page, "stackCounts", false);
    await setUI(page, "axisLabelsSmall", true);
  });

  // From straight above, the coordinates on the frame have as much frame
  // outside them as between them and the squares: "1" across the band
  // beside the board, "a" down the band under it
  test("from straight above, the frame is as wide outside a coordinate as inside it", async ({
    page,
  }) => {
    const tilt = await page.evaluate(() => window.__vm.Board.boardRotation);
    try {
      await page.evaluate(() => {
        window.__vm.Board.boardRotation = [0, 0];
      });
      await setUI(page, "axisLabelsSmall", false);
      await expect
        .poll(
          () =>
            page.evaluate(() => window.__vm.BoardScene.scene.stats().labels),
          { timeout: 30000 }
        )
        .toBe(12);
      await sceneAtRest(page);
      // In px of the canvas, across the band from the squares' edge to the
      // frame's outer edge (its top's, where it rounds over) on the label's
      // line: where the squares and the frame end, and where the label's
      // ink starts and ends, where it is half as strong as at its
      // strongest
      const across = (which) =>
        page.evaluate(async (which) => {
          const { camera, dimensions } = await window.app.$scene3d();
          const { LIP } = dimensions;
          const { scene, camera: cam } = window.__vm.BoardScene;
          const L = window.__vm.Board.sceneLayout;
          const half = L.size / 2;
          const rank = which === "rank";
          // The label's line: "1" on the bottom row, "a" on the left column
          const at = (u) =>
            camera.project(
              cam,
              rank
                ? [u, u === -half ? 0 : LIP, half - 0.5]
                : [-half + 0.5, u === L.hole.z1 ? 0 : LIP, u]
            );
          const squares = at(rank ? -half : L.hole.z1);
          const edge = at(rank ? L.frame.x0 : L.frame.z1);
          const i = rank ? 0 : 1;
          const lo = Math.floor(Math.min(squares[i], edge[i])) - 2;
          const hi = Math.ceil(Math.max(squares[i], edge[i])) + 2;
          const n = hi - lo;
          // A third of a square either side of the line
          const side = Math.round(L.unit / 3);
          const strip = rank
            ? scene.readPixels(lo, Math.round(squares[1]) - side, n, 2 * side)
            : scene.readPixels(Math.round(squares[0]) - side, lo, 2 * side, n);
          // The frame's colour, beside the squares
          const frame = rank
            ? strip[side * n + (Math.round(squares[0]) - lo - 3)]
            : strip[(Math.round(squares[1]) - lo + 3) * 2 * side + side];
          // At each px along, the most a px across differs from the frame
          const ink = [];
          for (let k = 0; k < n; k++) {
            let most = 0;
            for (let j = 0; j < 2 * side; j++) {
              const p = rank ? strip[j * n + k] : strip[k * 2 * side + j];
              most = Math.max(
                most,
                ...[0, 1, 2].map((c) => Math.abs(p[c] - frame[c]))
              );
            }
            ink.push(most);
          }
          // Only between the squares and the frame's edge
          const from = Math.min(squares[i], edge[i]) - lo + 1;
          const to = Math.max(squares[i], edge[i]) - lo - 1;
          const inner = ink.map((v, k) => (k > from && k < to ? v : 0));
          const strongest = Math.max(...inner);
          const crossing = (k0, k1) =>
            // px k's middle is lo + k + 0.5
            lo +
            k0 +
            0.5 +
            ((strongest / 2 - inner[k0]) / (inner[k1] - inner[k0])) * (k1 - k0);
          const start = inner.findIndex((v) => v >= strongest / 2);
          let end = inner.length - 1;
          while (inner[end] < strongest / 2) end--;
          // How far the label's box lies past its ink, outward and inward,
          // in px, from the glyph's own measures in the font it is drawn
          // in: the rank's line box, as the 2D board lays it out (as wide
          // as its text, from the band's left); the file's, the ink of a
          // letter with an ascender on its line ("b": from its top to the
          // baseline), which is what is centred in the band (Craig,
          // 2026-12-09)
          const em = window.__vm.Board.sceneMetrics.em;
          const ctx = document.createElement("canvas").getContext("2d");
          ctx.font = `400 ${em}px ${
            getComputedStyle(document.querySelector(".board-container"))
              .fontFamily
          }`;
          ctx.textBaseline = "alphabetic";
          const glyph = ctx.measureText(rank ? "1" : "a");
          const tall = ctx.measureText("b");
          const box = rank
            ? [
                -glyph.actualBoundingBoxLeft,
                glyph.width - glyph.actualBoundingBoxRight,
              ]
            : [
                -glyph.actualBoundingBoxDescent,
                tall.actualBoundingBoxAscent - glyph.actualBoundingBoxAscent,
              ];
          // Outward first: the rank's ink runs left to right, the file's
          // top to bottom
          const ends = [crossing(start - 1, start), crossing(end, end + 1)];
          const [outer, inner_] = rank ? ends : [ends[1], ends[0]];
          return {
            // Ink to the squares and to the frame's edge
            ink: [Math.abs(squares[i] - inner_), Math.abs(outer - edge[i])],
            box,
          };
        }, which);
      for (const which of ["rank", "file"]) {
        const { ink, box } = await across(which);
        // The box's: the ink's less what the box takes of it
        const inside = ink[0] - box[1];
        const outside = ink[1] - box[0];
        expect(
          Math.abs(outside - inside),
          `${which}: box ${inside.toFixed(1)}px inside, ${outside.toFixed(
            1
          )}px outside; ink ${ink[0].toFixed(1)}px inside, ${ink[1].toFixed(
            1
          )}px outside`
        ).toBeLessThan(1);
      }
    } finally {
      await setUI(page, "axisLabelsSmall", true);
      await page.evaluate((tilt) => {
        window.__vm.Board.boardRotation = tilt;
      }, tilt);
    }
  });

  // The frame is laid out from the 2D board's own layout, never from how a
  // view shows it: measured again under any tilt, zoom or turntable, or
  // first measured under the 2.5D board's tilt, it is the same, and the
  // coordinates stay on it. A measure that changes nothing, or a resize
  // that leaves the board its size, leaves a turn under way to go on.
  test("the frame is the same whatever view it is measured in", async ({
    page,
  }) => {
    test.setTimeout(300000);
    // Board's measures taken now, and the frame laid out from them
    const measured = () =>
      page.evaluate(() => {
        const { Board } = window.__vm;
        Board.measureScene();
        return {
          metrics: JSON.parse(JSON.stringify(Board.sceneMetrics)),
          frame: { ...Board.sceneLayout.frame },
        };
      });
    const view = async ({ rotation = [0, 0], zoom = 1, turntable = null }) => {
      await setUI(page, "board3DZoom", zoom);
      await setUI(page, "board3DRotation", turntable ? "turntable" : "tilt");
      await page.evaluate(
        ([rotation, turntable]) => {
          const { Board } = window.__vm;
          if (turntable) {
            Board.turntable = turntable;
            return window.app.$store.dispatch("ui/SET_UI", [
              "board3DTurntable",
              turntable,
            ]);
          }
          Board.boardRotation = rotation;
        },
        [rotation, turntable]
      );
      await sceneAtRest(page);
    };
    const labels = () =>
      page.evaluate(() => window.__vm.BoardScene.scene.stats().labels);
    try {
      await setUI(page, "axisLabelsSmall", false);
      await view({});
      await expect.poll(labels, { timeout: 30000 }).toBe(12);
      // Once the board's width has ended its transition
      let last = null;
      await expect
        .poll(
          async () => {
            const now = JSON.stringify(await measured());
            const same = now === last;
            last = now;
            return same;
          },
          { timeout: 30000, intervals: [500] }
        )
        .toBe(true);
      const reference = await measured();
      expect(reference.metrics.rankWidth).toBeGreaterThan(0);
      for (const options of [
        { rotation: [0, 0.65] },
        { zoom: 2 },
        { rotation: [0.6, 0.8], zoom: 3 },
        { rotation: [0, 2.5], zoom: 0.5 },
        { turntable: [30, 40], zoom: 1.5 },
      ]) {
        await view(options);
        const label = JSON.stringify(options);
        expect(await measured(), label).toEqual(reference);
        // The rank numbers too, however near the view comes
        expect(await labels(), label).toBe(12);
      }

      // A measure that changes nothing, mid-turn: the turn goes on
      await view({ rotation: [0, 0.65], zoom: 1.5 });
      const turn = await page.evaluate(async () => {
        const { Board, BoardScene } = window.__vm;
        const { scene } = BoardScene;
        const layouts = scene.stats().layouts;
        scene.setTimeScale(0.02);
        await window.app.$store.dispatch("ui/ROTATE_RIGHT");
        await window.app.$nextTick();
        scene.drawNow();
        const started = scene.stats().turning;
        Board.measureScene();
        await window.app.$nextTick();
        await window.app.$nextTick();
        return {
          started,
          turning: scene.stats().turning,
          layouts: scene.stats().layouts - layouts,
        };
      });
      expect(turn).toEqual({ started: true, turning: true, layouts: 0 });
      await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
      await setUI(page, "boardTransform", [0, 0]);
      await view({ rotation: [0.6, 0.8], zoom: 2 });

      // The window resized and back, in a view near and tilted
      await page.setViewportSize({ width: 1000, height: 720 });
      await expect
        .poll(async () => (await measured()).metrics.space.width, {
          timeout: 30000,
        })
        .not.toBe(reference.metrics.space.width);
      await page.setViewportSize({ width: 1280, height: 720 });
      await expect
        .poll(async () => (await measured()).metrics.space.width, {
          timeout: 30000,
        })
        .toBe(reference.metrics.space.width);
      await sceneAtRest(page);
      // The 2D board can come back a hair from where it was (its square
      // size from boardSize.js, not from its observer): the frame measured
      // in this view is the one measured from straight above
      const resized = await measured();
      await view({});
      expect(await measured()).toEqual(resized);

      // A wider window, where the board and its frame stay as they are,
      // mid-turn: the turn goes on
      await view({ rotation: [0, 0.65], zoom: 1.5 });
      await page.evaluate(async () => {
        const { scene } = window.__vm.BoardScene;
        scene.setTimeScale(0.02);
        await window.app.$store.dispatch("ui/ROTATE_LEFT");
      });
      await page.setViewportSize({ width: 1320, height: 720 });
      await expect
        .poll(
          () => page.evaluate(() => window.__vm.Board.sceneMetrics.space.width),
          { timeout: 30000 }
        )
        .toBe(1320);
      await page.evaluate(async () => {
        await window.app.$nextTick();
      });
      expect(
        await page.evaluate(() => ({
          turning: window.__vm.BoardScene.scene.stats().turning,
          frame: { ...window.__vm.Board.sceneLayout.frame },
        }))
      ).toEqual({ turning: true, frame: resized.frame });
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));

      // First measured under the 2.5D board's tilt, on the way into 3D
      await choose(page, "2.5d");
      await page.evaluate(() => (window.__vm.Board.boardRotation = [0.6, 0.8]));
      // Once the 2.5D board's tilt has eased to its end
      let shown = null;
      await expect
        .poll(
          async () => {
            const now = await page.evaluate(
              () =>
                getComputedStyle(document.querySelector(".board-container"))
                  .transform
            );
            const same = now === shown && now !== "none";
            shown = now;
            return same;
          },
          { timeout: 30000, intervals: [300] }
        )
        .toBe(true);
      const tilted = await page.evaluate(async () => {
        const { layout } = await window.app.$scene3d();
        return JSON.parse(
          JSON.stringify(
            layout.measure(
              document.querySelector(".board-space"),
              document.querySelector(".board-container")
            )
          )
        );
      });
      expect(tilted).toEqual(resized.metrics);
      await choose(page, "3d");
      await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
      await sceneAtRest(page);
      expect(
        await page.evaluate(() => ({ ...window.__vm.Board.sceneLayout.frame }))
      ).toEqual(resized.frame);
    } finally {
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
      await setUI(page, "boardTransform", [0, 0]);
      await setUI(page, "axisLabelsSmall", true);
    }
  });

  // The pixels of the scene's canvas over the projection of a box on the
  // board, x0..x1 by z0..z1 at height y, with the marks on the board and
  // without them, and the front pass's draw calls each way
  const markPixels = (page, { x0, x1, z0, z1, y = 0.002 }) =>
    page.evaluate(
      async ({ x0, x1, z0, z1, y }) => {
        const { camera } = await window.app.$scene3d();
        const vm = window.__vm.BoardScene;
        const { scene } = vm;
        const pts = [
          [x0, z0],
          [x1, z0],
          [x0, z1],
          [x1, z1],
        ].map(([x, z]) => camera.project(vm.camera, [x, y, z]));
        const left = Math.floor(Math.min(...pts.map((p) => p[0])));
        const top = Math.floor(Math.min(...pts.map((p) => p[1])));
        const width = Math.ceil(Math.max(...pts.map((p) => p[0]))) - left;
        const height = Math.ceil(Math.max(...pts.map((p) => p[1]))) - top;
        const read = () => scene.readPixels(left, top, width, height);
        const withMarks = read();
        const frontWith = scene.stats().frontCalls;
        scene.setMarks([], { font: "sans-serif", size: 0.1 });
        const without = read();
        const frontWithout = scene.stats().frontCalls;
        vm.giveMarks(vm.marks);
        scene.drawNow();
        return { withMarks, without, frontWith, frontWithout };
      },
      { x0, x1, z0, z1, y }
    );

  test("the table is close to the page's background", async ({ page }) => {
    await expectFullQuality(page);
    // The table's reading beside the frame, past its shadow, and at the
    // canvas's left edge level with it, against the page's background (the
    // theme's secondary), from straight above and at the default tilt
    const read = () =>
      page.evaluate(async () => {
        const { camera, dimensions } = await window.app.$scene3d();
        const { Board, BoardScene } = window.__vm;
        const L = Board.sceneLayout;
        const y = dimensions.LIP - dimensions.FRAME_DEPTH;
        const z = (L.frame.z0 + L.frame.z1) / 2;
        const near = camera.project(BoardScene.camera, [
          L.frame.x0 - 0.6,
          y,
          z,
        ]);
        const hex = window.app.$store.state.ui.theme.colors.secondary;
        return {
          page: [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)),
          near: BoardScene.scene.readPixel(...near),
          edge: BoardScene.scene.readPixel(2, near[1]),
        };
      });
    const tilt = await page.evaluate(() => window.__vm.Board.boardRotation);
    try {
      for (const theme of ["classic", "paper", "aether"]) {
        await setUI(page, "themeID", theme);
        for (const rotation of [
          [0, 0],
          [0, 0.65],
        ]) {
          await page.evaluate((rotation) => {
            window.__vm.Board.boardRotation = rotation;
          }, rotation);
          await sceneAtRest(page);
          const label = `${theme} ${rotation}`;
          const { page: bg, near, edge } = await read();
          [0, 1, 2].forEach((i) => {
            expect(
              Math.abs(near[i] - bg[i]),
              `${label} near`
            ).toBeLessThanOrEqual(10);
            expect(bg[i] - edge[i], `${label} edge`).toBeLessThanOrEqual(25);
            // A gentle gradient: darker toward the edge, never lighter
            expect(edge[i], `${label} edge`).toBeLessThanOrEqual(near[i] + 1);
          });
        }
      }
    } finally {
      await setUI(page, "themeID", "classic");
      await page.evaluate((tilt) => {
        window.__vm.Board.boardRotation = tilt;
        return window.app.$store.dispatch("ui/SET_UI", ["boardRotation", tilt]);
      }, tilt);
    }
  });

  test("a piece's shadow falls on the marks on the board", async ({ page }) => {
    await expectFullQuality(page);
    // Dark squares, for light marks: a shadow shows on them
    const original = await page.evaluate(() =>
      JSON.parse(JSON.stringify(window.app.$store.state.ui.theme))
    );
    const theme = await styled(page, "blank");
    theme.colors = { ...theme.colors, board1: "#37474f", board2: "#37474f" };
    await page.evaluate(
      (theme) => window.app.$store.dispatch("ui/SET_THEME", theme),
      theme
    );
    try {
      await setUI(page, "axisLabelsSmall", true);
      await expect
        .poll(() => marksDrawn(page), { timeout: 30000 })
        .toBeGreaterThan(0);
      // a1's letter, and the box it is drawn in
      const mark = await page.evaluate(() =>
        window.__vm.BoardScene.scene
          .snapshot()
          .marks.find((m) => m.coord === "a1" && m.kind === "col")
      );
      const em = await page.evaluate(() =>
        Math.min(0.15, 15 / window.__vm.Board.sceneLayout.unit)
      );
      const box = {
        x0: mark.x - 0.75 * em,
        x1: mark.x + 0.75 * em,
        z0: mark.z - 0.75 * em,
        z1: mark.z + 0.75 * em,
      };
      const lit = await markPixels(page, box);
      // The front pass draws no marks: they belong to the board
      expect(lit.frontWith).toBe(lit.frontWithout);
      // The mark's pixels: those it makes much lighter
      const ink = lit.withMarks
        .map((p, i) => [luminance(p) - luminance(lit.without[i]), i])
        .filter(([d]) => d > 30)
        .map(([, i]) => i);
      expect(ink.length).toBeGreaterThan(3);
      // A tall stack on the mark's side away from the lamp, which hangs over
      // the squares' middle (the origin), throws its shadow over the mark
      await page.evaluate((mark) => {
        const { scene } = window.__vm.BoardScene;
        const center = { x: 0, z: 0 };
        const dx = mark.x - center.x;
        const dz = mark.z - center.z;
        const d = Math.hypot(dx, dz);
        const x = mark.x - (0.4 * dx) / d;
        const z = mark.z - (0.4 * dz) / d;
        const pieces = scene.snapshot().pieces;
        for (let i = 0; i < 12; i++) {
          pieces.push({
            id: "zz" + i,
            color: 1 + (i % 2),
            kind: "flat",
            x,
            y: i * 0.1875,
            z,
            yaw: 0,
          });
        }
        scene.setPieces(
          pieces,
          window.app.$store.state.game.config.pieceCounts
        );
      }, mark);
      const shaded = await markPixels(page, box);
      const darker = ink.map(
        (i) => luminance(lit.withMarks[i]) - luminance(shaded.withMarks[i])
      );
      expect(Math.min(...darker)).toBeGreaterThan(10);
    } finally {
      await page.evaluate(() => {
        const vm = window.__vm.BoardScene;
        vm.givePieces(vm.pieces);
      });
      await page.evaluate(
        (theme) => window.app.$store.dispatch("ui/SET_THEME", theme),
        original
      );
    }
  });

  test("the frame's lip hides the marks behind it at a low angle", async ({
    page,
  }) => {
    await expectFullQuality(page);
    await setUI(page, "axisLabelsSmall", true);
    await expect
      .poll(() => marksDrawn(page), { timeout: 30000 })
      .toBeGreaterThan(0);
    const em = await page.evaluate(() =>
      Math.min(0.15, 15 / window.__vm.Board.sceneLayout.unit)
    );
    // The near half of c1's letter, nearest the near frame
    const mark = await page.evaluate(() =>
      window.__vm.BoardScene.scene
        .snapshot()
        .marks.find((m) => m.coord === "c1" && m.kind === "col")
    );
    const box = {
      x0: mark.x - 0.5 * em,
      x1: mark.x + 0.5 * em,
      z0: mark.z,
      z1: mark.z + 0.5 * em,
    };
    const diff = ({ withMarks, without }) =>
      Math.max(
        ...withMarks.map((p, i) =>
          Math.max(...[0, 1, 2].map((c) => Math.abs(p[c] - without[i][c])))
        )
      );
    // From the default tilt the mark shows there
    expect(diff(await markPixels(page, box))).toBeGreaterThan(20);
    const tilt = await page.evaluate(() => window.__vm.Board.boardRotation);
    try {
      await page.evaluate(() => {
        window.__vm.Board.boardRotation = [0, 2.5];
      });
      await expect
        .poll(() => page.evaluate(() => !window.__vm.BoardScene.easing), {
          timeout: 30000,
        })
        .toBe(true);
      await sceneAtRest(page);
      // Seen low, it is behind the lip: the pixels are the frame's
      expect(diff(await markPixels(page, box))).toBeLessThanOrEqual(3);
    } finally {
      await page.evaluate((tilt) => {
        window.__vm.Board.boardRotation = tilt;
        return window.app.$store.dispatch("ui/SET_UI", ["boardRotation", tilt]);
      }, tilt);
    }
  });

  test("in-board labels keep clear of the board style", async ({ page }) => {
    // b2 ends two high, for a count in its corner
    await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b2 c2 3. b1 c2<');
    const original = await page.evaluate(() =>
      JSON.parse(JSON.stringify(window.app.$store.state.ui.theme))
    );
    // A mark in the scene, { coord, kind }, and how far in from its corner
    // its 1.5 em box sits, in its ems, across and down
    const em = await page.evaluate(() =>
      Math.min(0.15, 15 / window.__vm.Board.sceneLayout.unit)
    );
    const markOf = ([coord, kind]) =>
      page.evaluate(
        ([coord, kind]) =>
          window.__vm.BoardScene.scene
            .snapshot()
            .marks.find((mark) => mark.coord === coord && mark.kind === kind),
        [coord, kind]
      );
    const SQUARES = { a2: [-2.5, 1.5], b1: [-1.5, 2.5], b2: [-1.5, 1.5] };
    const shift = async (which) => {
      const mark = await markOf(which);
      if (!mark) return [NaN, NaN];
      const [x, z] = SQUARES[which[0]];
      const sign = which[1] === "row" ? -1 : 1;
      return [
        (0.5 - sign * (mark.x - x)) / em - 0.75,
        (0.5 - sign * (mark.z - z)) / em - 0.75,
      ];
    };
    // The theme's text colour for a mark, by its name in sceneTheme
    const color = async (which) => (await markOf(which)).color;
    const named = (text) =>
      page.evaluate(
        async (text) =>
          (await window.app.$scene3d()).theme.sceneTheme(
            window.app.$store.state.ui.theme
          )[text],
        text
      );
    // Each style, how far it moves labels and corner counts in, and the text
    // color of its labels: with board1 light, the shapes are light on a dark
    // ground, and diamonds3's labels sit on the ground, outside its circle
    const STYLES = [
      ["blank", 0, "textDark"],
      ["diamonds1", 0, "textDark"],
      ["diamonds2", 0.5, "textDark"],
      ["diamonds3", 0, "textLight"],
      ["grid1", 0, "textDark"],
      ["grid2", 0.25, "textDark"],
      ["grid3", 0.5, "textDark"],
    ];
    const setStyle = async (boardStyle) => {
      const theme = await styled(page, boardStyle);
      theme.colors = { ...theme.colors, board1: "#eceff1" };
      await page.evaluate(
        (theme) => window.app.$store.dispatch("ui/SET_THEME", theme),
        theme
      );
    };
    const col = ["b1", "col"];
    const row = ["a2", "row"];
    try {
      for (const [boardStyle, expected, text] of STYLES) {
        await setStyle(boardStyle);
        await expect
          .poll(async () => (await shift(col))[0], {
            timeout: 30000,
            message: boardStyle,
          })
          .toBeCloseTo(expected, 2);
        expect((await shift(col))[1], boardStyle).toBeCloseTo(expected, 2);
        const [left, top] = await shift(row);
        expect(left, boardStyle).toBeCloseTo(expected, 2);
        expect(top, boardStyle).toBeCloseTo(expected, 2);
        expect(await color(col), boardStyle).toBe(await named(text));
        expect(await color(row), boardStyle).toBe(await named(text));
        await expect
          .poll(
            () =>
              page.evaluate(() => window.__vm.BoardScene.scene.stats().insets),
            { timeout: 30000, message: boardStyle }
          )
          .toBe(boardStyle === "blank" ? 0 : 36);
      }
      // Counts in the corner, with the coordinates on the frame
      await setUI(page, "stackCounts", true);
      await setUI(page, "axisLabelsSmall", false);
      const corner = ["b2", "count"];
      for (const [boardStyle, expected, text] of STYLES) {
        await setStyle(boardStyle);
        await expect
          .poll(async () => (await shift(corner))[0], {
            timeout: 30000,
            message: boardStyle,
          })
          .toBeCloseTo(expected, 2);
        expect((await shift(corner))[1], boardStyle).toBeCloseTo(expected, 2);
        expect(await color(corner), boardStyle).toBe(await named(text));
      }
    } finally {
      await setUI(page, "stackCounts", false);
      await setUI(page, "axisLabelsSmall", true);
      await page.evaluate(
        (theme) => window.app.$store.dispatch("ui/SET_THEME", theme),
        original
      );
    }
  });

  test("the header stays on the scene as the tilt turns into a turntable", async ({
    page,
  }) => {
    test.setTimeout(400000);
    try {
      await tilt(page, [1, 0.65]);
      await sceneAtRest(page);
      // Eased all the way through the blend, from y = 1 to 1.5
      await slowView(page, SLOW);
      await startSampling(page);
      await tilt(page, [1, 2.5]);
      await sampleOnTheWay(page);
      await sceneAtRest(page);
      const sampled = await stopSampling(page);
      expect(sampled.midway).toBeGreaterThanOrEqual(5);
      expect(sampled.worst).toBeLessThan(1.5);
      expect(await settled(page)).toEqual({ transform: true, camera: true });
      // And at rest at points along it
      for (const y of [1, 1.15, 1.3, 1.5, 2]) {
        await tilt(page, [1, y]);
        await expect
          .poll(() => page.evaluate(misalignment), {
            timeout: 30000,
            message: `${y}`,
          })
          .toBeLessThan(0.5);
      }
    } finally {
      await tilt(page, [0, 0.65]);
    }
  });

  test("turned to the side high up and lowered, the tilt is the turntable's 45°", async ({
    page,
  }) => {
    const shown = () =>
      page.evaluate(async () => {
        const { camera } = await window.app.$scene3d();
        const { Board } = window.__vm;
        const probe = document.createElement("div");
        probe.style.transform = camera.cssTransform({
          turntable: [-45, 75],
          ...Board.sceneView,
        });
        return (
          document.querySelector(".board-container").style.transform ===
          probe.style.transform
        );
      });
    try {
      await tilt(page, [0, 0.65]);
      await sceneAtRest(page);
      const [x, y] = await emptySpace(page);
      const drag = async (dx, dy) => {
        await page.mouse.move(x, y);
        await page.mouse.down();
        for (let i = 1; i <= 6; i++) {
          await page.mouse.move(x + (dx * i) / 6, y + (dy * i) / 6);
        }
        await page.mouse.up();
      };
      // Sideways as far as it goes, then down to the limit
      await drag(600, 0);
      await expect
        .poll(async () => (await ui(page)).rotation[0], { timeout: 30000 })
        .toBe(1);
      await drag(0, -500);
      await expect
        .poll(async () => (await ui(page)).rotation, { timeout: 30000 })
        .toEqual([1, 2.5]);
      await expect.poll(shown, { timeout: 30000 }).toBe(true);
    } finally {
      await tilt(page, [0, 0.65]);
    }
  });

  test("a drag past the limit is never drawn lower than 80°, and rests at the limit", async ({
    page,
  }) => {
    // How far from straight above the view is drawn: by the DOM board's
    // transform, and by the scene's camera
    const drawn = () =>
      page.evaluate(() => {
        const m = new DOMMatrix(
          getComputedStyle(document.querySelector(".board-container")).transform
        );
        const dom = Math.hypot(m.m31, m.m32, m.m33);
        const [x, y, z, w] = window.__vm.BoardScene.camera.quaternion;
        const back = 2 * (y * z - w * x);
        const degrees = (c) =>
          (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
        return {
          dom: degrees(m.m33 / dom),
          scene: degrees(back),
        };
      });
    const shown = () =>
      page.evaluate(() => {
        const { Board } = window.__vm;
        return Board.sceneTurntable
          ? Board.sceneTurntable[1]
          : Board.boardRotation[1] * 30;
      });
    const stored = () =>
      page.evaluate(() => {
        const { ui } = window.app.$store.state;
        return ui.board3DRotation === "turntable"
          ? ui.board3DTurntable[1]
          : ui.boardRotation[1] * 30;
      });
    try {
      for (const mode of ["tilt", "turntable"]) {
        await setUI(page, "board3DRotation", mode);
        if (mode === "tilt") {
          await tilt(page, [0, 2.5]);
        } else {
          await page.evaluate(() => {
            window.__vm.Board.turntable = [0, 75];
            return window.app.$store.dispatch("ui/SET_UI", [
              "board3DTurntable",
              [0, 75],
            ]);
          });
        }
        await expect
          .poll(() => settled(page), { timeout: 30000, message: mode })
          .toEqual({ transform: true, camera: true });
        const [x, y] = await emptySpace(page);
        const height = await page.evaluate(
          () =>
            document.querySelector(".board-space").getBoundingClientRect()
              .height
        );
        // A full space-height further up, and held there
        await page.mouse.move(x, y);
        await page.mouse.down();
        for (let i = 1; i <= 8; i++) {
          await page.mouse.move(x, y - (height * i) / 8);
        }
        await expect
          .poll(shown, { timeout: 30000, message: mode })
          .toBeGreaterThan(85);
        await expect
          .poll(() => settled(page), { timeout: 30000, message: mode })
          .toEqual({ transform: true, camera: true });
        const mid = await drawn();
        expect(mid.dom, mode).toBeLessThanOrEqual(80.001);
        expect(mid.scene, mode).toBeLessThanOrEqual(80.001);
        // Held at the most, not short of it
        expect(mid.dom, mode).toBeGreaterThan(79.99);
        await page.mouse.up();
        // Let go of: brought back to the limit, and saved there
        await expect
          .poll(shown, { timeout: 30000, message: mode })
          .toBeCloseTo(75, 9);
        expect(await stored(), mode).toBeCloseTo(75, 9);
        await expect
          .poll(() => settled(page), { timeout: 30000, message: mode })
          .toEqual({ transform: true, camera: true });
        const rest = await drawn();
        expect(rest.dom, mode).toBeCloseTo(75, 3);
        expect(rest.scene, mode).toBeCloseTo(75, 3);
        await expect
          .poll(() => page.evaluate(misalignment), {
            timeout: 30000,
            message: mode,
          })
          .toBeLessThan(0.5);
      }
    } finally {
      await page.evaluate(() => {
        window.__vm.Board.turntable = [0, 19.5];
        return window.app.$store.dispatch("ui/SET_UI", [
          "board3DTurntable",
          [0, 19.5],
        ]);
      });
      await setUI(page, "board3DRotation", "tilt");
      await tilt(page, [0, 0.65]);
    }
  });

  // Two squares in each ring of a 6x6 board, a dark one and a light one, on
  // the near-left side and again on the far-right: a1 a2 and f6 f5 ring 1,
  // b2 b3 and e5 e4 ring 2, c3 c4 and d4 d3 ring 3
  const RING_SQUARES = [
    ...["a1", "a2", "b2", "b3", "c3", "c4"],
    ...["f6", "f5", "e5", "e4", "d4", "d3"],
  ];
  // The 2D board's colour at the middle of each of RING_SQUARES, as the page
  // shows it
  const ringSquares2D = async (page) => {
    const centres = await page.evaluate((coords) => {
      return coords.map((coord) => {
        const box = document
          .querySelector(`.board-container .square[data-coord="${coord}"]`)
          .getBoundingClientRect();
        return [box.left + box.width / 2, box.top + box.height / 2];
      });
    }, RING_SQUARES);
    const colors = [];
    for (const [x, y] of centres) {
      const png = await page.screenshot({
        clip: { x: Math.round(x), y: Math.round(y), width: 1, height: 1 },
      });
      colors.push(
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
    return colors;
  };
  // The scene's colour at the middle of each of RING_SQUARES
  const ringSquares3D = (page) =>
    page.evaluate(async (coords) => {
      const { camera, layout } = await window.app.$scene3d();
      const { scene, camera: cam } = window.__vm.BoardScene;
      const squares = layout.squares({ size: 6, transform: [0, 0] });
      return coords.map((coord) => {
        const { x, z } = squares.find((square) => square.coord === coord);
        return scene.readPixel(...camera.project(cam, [x, 0, z]));
      });
    }, RING_SQUARES);

  test("from straight above, a ringed board is the 2D board's colours", async ({
    page,
  }) => {
    await expectFullQuality(page);
    await loadPTN(page, '[Size "6"]');
    const tilt = await page.evaluate(() => window.__vm.Board.boardRotation);
    try {
      // essence counts its rings from the edge, aaron from the centre; aqua
      // is checkered
      for (const theme of ["essence", "aaron", "aqua"]) {
        await setUI(page, "themeID", theme);
        await choose(page, "2d");
        await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
        await expect(
          page.locator(".board-container .square[data-coord='a1']")
        ).toHaveCount(1, { timeout: 30000 });
        // The ring layers' fade in
        await page.waitForFunction(
          () =>
            !document
              .querySelector(".board-container")
              .getAnimations({ subtree: true }).length
        );
        const twoD = await ringSquares2D(page);
        await choose(page, "3d");
        await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
        await find(page, "Board");
        await find(page, "BoardScene");
        await expect
          .poll(
            () => page.evaluate(() => Boolean(window.__vm.BoardScene.scene)),
            {
              timeout: 30000,
            }
          )
          .toBe(true);
        await page.evaluate(() => {
          window.__vm.Board.boardRotation = [0, 0];
        });
        await sceneAtRest(page);
        const threeD = await ringSquares3D(page);
        RING_SQUARES.forEach((coord, i) => {
          expect(
            colorMatches(threeD[i], twoD[i]),
            `${theme} ${coord}: 3D ${threeD[i]}, 2D ${twoD[i]}`
          ).toBe(true);
        });
        // The rings are there to see: rings 1 and 3 differ, a1 and c3 on
        // the near-left side and f6 and d4 on the far-right
        [
          [0, 4],
          [6, 10],
        ].forEach(([outer, inner]) =>
          expect(
            Math.max(
              ...[0, 1, 2].map((c) => Math.abs(twoD[outer][c] - twoD[inner][c]))
            ),
            `${theme} ${RING_SQUARES[outer]} ${RING_SQUARES[inner]}`
          ).toBeGreaterThan(10)
        );
      }
    } finally {
      await setUI(page, "themeID", "classic");
      await page.evaluate((tilt) => {
        window.__vm.Board.boardRotation = tilt;
        return window.app.$store.dispatch("ui/SET_UI", ["boardRotation", tilt]);
      }, tilt);
    }
  });

  // From straight above, every square of an empty board of each size is
  // its theme's colour, within the 6 levels of "dark board colours stay
  // dark": in classic, a light theme (paper) and a dark one (stealth)
  test("from straight above, every square is the theme's colour", async ({
    page,
  }) => {
    await expectFullQuality(page);
    const tilt = await page.evaluate(() => window.__vm.Board.boardRotation);
    // Each square's scene colour against the theme's, as "coord: 3D / theme"
    // for each one that doesn't match (colorMatches)
    const off = async (size) =>
      (
        await page.evaluate(async (size) => {
          const { camera, layout, theme } = await window.app.$scene3d();
          const { scene, camera: cam } = window.__vm.BoardScene;
          const colors = theme.sceneTheme(window.app.$store.state.ui.theme);
          return layout.squares({ size, transform: [0, 0] }).map((square) => {
            const ring = layout.shownRing(square.ring, size, colors.rings);
            const hex = (colors.rings.squares[ring] || colors.squares)[
              square.dark ? 1 : 0
            ];
            const wanted = [1, 3, 5].map((i) =>
              parseInt(hex.slice(i, i + 2), 16)
            );
            const shown = scene.readPixel(
              ...camera.project(cam, [square.x, 0, square.z])
            );
            return { coord: square.coord, shown, wanted };
          });
        }, size)
      )
        .filter(({ shown, wanted }) => !colorMatches(shown, wanted))
        .map(
          ({ coord, shown, wanted }) =>
            `${coord}: ${shown.slice(0, 3)} / ${wanted}`
        );
    try {
      await page.evaluate(() => {
        window.__vm.Board.boardRotation = [0, 0];
      });
      for (const theme of ["classic", "paper", "stealth"]) {
        await setUI(page, "themeID", theme);
        for (let size = 3; size <= 8; size++) {
          await loadPTN(page, `[Size "${size}"]`);
          await expect
            .poll(() =>
              page.evaluate(
                (size) => window.__vm.Board.sceneLayout.size === size,
                size
              )
            )
            .toBe(true);
          await sceneAtRest(page);
          expect(await off(size), `${theme} ${size}x${size}`).toEqual([]);
        }
      }
    } finally {
      await setUI(page, "themeID", "classic");
      await page.evaluate((tilt) => {
        window.__vm.Board.boardRotation = tilt;
        return window.app.$store.dispatch("ui/SET_UI", ["boardRotation", tilt]);
      }, tilt);
    }
  });

  // A highlighter mark over the square's colour, as 2D composites it
  test("from straight above, a highlighted square is the 2D board's colour", async ({
    page,
  }) => {
    await expectFullQuality(page);
    const tilt = await page.evaluate(() => window.__vm.Board.boardRotation);
    try {
      await page.evaluate(() => {
        window.__vm.Board.boardRotation = [0, 0];
      });
      await loadPTN(page, '[Size "5"]');
      await page.evaluate(async () => {
        const { dispatch } = window.app.$store;
        await dispatch("game/SET_HIGHLIGHTER_ENABLED", true);
        await dispatch("game/SET_POSITION_ANNOTATIONS", {
          squares: { c3: "#ff0000" },
        });
      });
      await expect
        .poll(() =>
          page.evaluate(
            () => window.__vm.BoardScene.scene.snapshot().squareMarks.c3
          )
        )
        .toEqual({ highlighter: { color: "#ff0000", opacity: 0.75 } });
      await sceneAtRest(page);
      const { shown, square } = await page.evaluate(async () => {
        const { camera, layout, theme } = await window.app.$scene3d();
        const { scene, camera: cam } = window.__vm.BoardScene;
        const colors = theme.sceneTheme(window.app.$store.state.ui.theme);
        const square = layout
          .squares({ size: 5, transform: [0, 0] })
          .find((s) => s.coord === "c3");
        const ring = layout.shownRing(square.ring, 5, colors.rings);
        return {
          square: (colors.rings.squares[ring] || colors.squares)[
            square.dark ? 1 : 0
          ],
          shown: scene.readPixel(
            ...camera.project(cam, [square.x, 0, square.z])
          ),
        };
      });
      const hex = compositeColors(square, "#ff0000", 0.75);
      const wanted = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      expect(colorMatches(shown, wanted), `${shown} / ${wanted}`).toBe(true);
    } finally {
      await page.evaluate(async (tilt) => {
        const { dispatch } = window.app.$store;
        await dispatch("game/SET_POSITION_ANNOTATIONS", { squares: {} });
        await dispatch("game/SET_HIGHLIGHTER_ENABLED", false);
        window.__vm.Board.boardRotation = tilt;
        return dispatch("ui/SET_UI", ["boardRotation", tilt]);
      }, tilt);
    }
  });

  // The lamps hang over the squares, but every lamp's shadow camera still
  // sees the whole board, and its squares and reserves up to a square above
  // them, at every size, where its cone lights them
  test("the lamps' shadows reach the reserves at every size", async ({
    page,
  }) => {
    for (let size = 3; size <= 8; size++) {
      await loadPTN(page, `[Size "${size}"]`);
      await expect
        .poll(() =>
          page.evaluate(
            (size) => window.__vm.Board.sceneLayout.size === size,
            size
          )
        )
        .toBe(true);
      const missed = await page.evaluate(async () => {
        const { lights } = await window.app.$scene3d();
        const layout = window.__vm.Board.sceneLayout;
        const group = lights.createLights(layout);
        group.updateMatrixWorld(true);
        // The corners of the whole board on the table, and of the squares
        // and reserves (layout.hole) up to a square above them
        const corners = ({ x0, z0, x1, z1 }, heights) =>
          heights.flatMap((y) => [
            [x0, y, z0],
            [x1, y, z0],
            [x1, y, z1],
            [x0, y, z1],
          ]);
        const points = [
          ...corners(layout.bounds, [0]),
          ...corners(layout.hole, [0, 1]),
        ];
        const missed = [];
        group.children
          .filter((light) => light.isSpotLight)
          .forEach((light, i) => {
            light.shadow.updateMatrices(light);
            const { camera } = light.shadow;
            points.forEach(([x, y, z]) => {
              const point = light.position.clone().set(x, y, z);
              const lamp = light.position.distanceTo(point);
              const ndc = point.clone().project(camera);
              const angle = point
                .sub(light.position)
                .angleTo(light.target.position.clone().sub(light.position));
              if (
                Math.abs(ndc.x) > 1 ||
                Math.abs(ndc.y) > 1 ||
                lamp < camera.near ||
                lamp > camera.far ||
                angle > light.angle
              ) {
                missed.push(
                  `lamp ${i} at ${[x, y, z].map((v) => v.toFixed(2))}`
                );
              }
            });
          });
        lights.disposeLights(group);
        return missed;
      });
      expect(missed, `${size}x${size}`).toEqual([]);
    }
  });

  test("the rings come and go with the theme", async ({ page }) => {
    await loadPTN(page, '[Size "6"]');
    const tilt = await page.evaluate(() => window.__vm.Board.boardRotation);
    // Each of RING_SQUARES whose scene colour at its middle doesn't match
    // the theme's for that square (colorMatches), from straight above
    const off = async () => {
      const shown = await ringSquares3D(page);
      const wanted = await page.evaluate(async (coords) => {
        const { layout, theme } = await window.app.$scene3d();
        const colors = theme.sceneTheme(window.app.$store.state.ui.theme);
        const squares = layout.squares({ size: 6, transform: [0, 0] });
        return coords.map((coord) => {
          const square = squares.find((square) => square.coord === coord);
          const ring = layout.shownRing(square.ring, 6, colors.rings);
          const hex = (colors.rings.squares[ring] || colors.squares)[
            square.dark ? 1 : 0
          ];
          return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
        });
      }, RING_SQUARES);
      return RING_SQUARES.map((coord, i) =>
        colorMatches(shown[i], wanted[i])
          ? null
          : `${coord}: ${shown[i]} / ${wanted[i]}`
      ).filter(Boolean);
    };
    // How far apart a1 and c3 are, rings 1 and 3, both dark squares
    const apart = async () => {
      const colors = await ringSquares3D(page);
      return Math.max(
        ...[0, 1, 2].map((c) => Math.abs(colors[0][c] - colors[4][c]))
      );
    };
    try {
      await page.evaluate(() => {
        window.__vm.Board.boardRotation = [0, 0];
      });
      await sceneAtRest(page);
      const plain = await apart();
      expect(await off()).toEqual([]);
      await setUI(page, "themeID", "essence");
      await expect.poll(off, { timeout: 30000 }).toEqual([]);
      // essence's squares are all alike but for their rings
      expect(await apart()).toBeGreaterThan(plain + 10);
      await setUI(page, "themeID", "classic");
      await expect.poll(off, { timeout: 30000 }).toEqual([]);
      expect(await apart()).toBe(plain);
    } finally {
      await setUI(page, "themeID", "classic");
      await page.evaluate((tilt) => {
        window.__vm.Board.boardRotation = tilt;
        return window.app.$store.dispatch("ui/SET_UI", ["boardRotation", tilt]);
      }, tilt);
    }
  });

  const hexOf = (rgb) =>
    "#" + rgb.map((c) => c.toString(16).padStart(2, "0")).join("");

  // What the lamps' reflection lifts a flat's top by in the middle of the
  // board, in linear light, per channel: `shown` less `base`. With the
  // lamps' highlight as sharp as three.js draws it (lampSoftness 0) it lay
  // in LAMP_LIFT; lamp-sized (lights.js LAMP_SPREAD and LAMP_GAIN), under
  // SOFT_LIFT.
  const LAMP_LIFT = { min: 0.008, max: 0.025 };
  const SOFT_LIFT = 0.006;
  const liftOf = (shown, base) =>
    [0, 1, 2].map((c) => toLinear(shown[c]) - toLinear(base[c]));

  // An opaque flat's top is its theme colour: classic's white flat on d3 and
  // black flat on f6, where lights.js measured them. The lamps' reflection
  // lifts every piece's top a little, the same on any piece, and most in the
  // middle of the board: soft lamps keep that under SOFT_LIFT in linear
  // light, so that even classic's black flat on d3, in the middle, is its
  // colour (sharp lamps lifted it about 7 levels). A see-through flat's top:
  // "from straight above, a see-through piece shows the board through its
  // fill".
  test("from straight above, an opaque flat's top is its colour", async ({
    page,
  }) => {
    await expectFullQuality(page);
    const tilt = await page.evaluate(() => window.__vm.Board.boardRotation);
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: 1600, height: 1200 });
    const { enter3D, pixels3D } = topView(page);
    try {
      // classic: white's flat on d3, black's on f6
      await setUI(page, "themeID", "classic");
      await loadPTN(page, '[Size "6"]\n[TPS "x5,2/x6/x6/x3,1,x2/x6/x6 1 3"]');
      await enter3D();
      const [white, black] = await pixels3D([["d3"], ["f6"]]);
      expect(
        colorMatches(white, rgbOf("#cfd8dc")),
        `classic white ${white}`
      ).toBe(true);
      expect(
        colorMatches(black, rgbOf("#546e7a")),
        `classic black ${black}`
      ).toBe(true);
      // and black's flat on d3, in the middle of the board
      await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x3,2,x2/x6/x6 1 3"]');
      await sceneAtRest(page);
      const [blackD3] = await pixels3D([["d3"]]);
      expect(
        colorMatches(blackD3, rgbOf("#546e7a")),
        `classic black on d3 ${blackD3}`
      ).toBe(true);
      liftOf(blackD3, rgbOf("#546e7a")).forEach((v, c) => {
        expect(v, `lift on d3 ${c}: ${blackD3}`).toBeLessThan(SOFT_LIFT);
      });
    } finally {
      await page.setViewportSize(viewport);
      await setUI(page, "themeID", "classic");
      await page.evaluate((tilt) => {
        window.__vm.Board.boardRotation = tilt;
        return window.app.$store.dispatch("ui/SET_UI", ["boardRotation", tilt]);
      }, tilt);
    }
  });

  // A capstone's top is its colour as a flat's is, with the same faint
  // specular: classic's white capstone on d3 and black one on f6, and the
  // lamps' lift on black's capstone on d3 under SOFT_LIFT, as a flat's there
  test("from straight above, an opaque capstone's top is its colour", async ({
    page,
  }) => {
    await expectFullQuality(page);
    const tilt = await page.evaluate(() => window.__vm.Board.boardRotation);
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: 1600, height: 1200 });
    const { enter3D } = topView(page);
    // The middle of the top of the capstone on each square
    const caps = (coords) =>
      page.evaluate(async (coords) => {
        const { camera, dimensions } = await window.app.$scene3d();
        const { scene, camera: cam } = window.__vm.BoardScene;
        const shot = scene.snapshot();
        return coords.map((coord) => {
          const cap = shot.pieces.find(
            (p) => p.square === coord && p.kind === "cap"
          );
          const top = cap.y + dimensions.PIECE_HEIGHT.cap * cap.scale;
          return scene.readPixel(...camera.project(cam, [cap.x, top, cap.z]));
        });
      }, coords);
    try {
      await setUI(page, "themeID", "classic");
      await loadPTN(page, '[Size "6"]\n[TPS "x5,2C/x6/x6/x3,1C,x2/x6/x6 1 3"]');
      await enter3D();
      const [white, black] = await caps(["d3", "f6"]);
      expect(
        colorMatches(white, rgbOf("#eceff1")),
        `classic white ${white}`
      ).toBe(true);
      expect(
        colorMatches(black, rgbOf("#455a64")),
        `classic black ${black}`
      ).toBe(true);
      await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x3,2C,x2/x6/x6 1 3"]');
      await sceneAtRest(page);
      const [blackD3] = await caps(["d3"]);
      liftOf(blackD3, rgbOf("#455a64")).forEach((v, c) => {
        expect(v, `lift on d3 ${c}: ${blackD3}`).toBeLessThan(SOFT_LIFT);
      });
      // Bubbletron's capstones are its bright, opaque special colours: the
      // cyan one on f6 is its colour, and the pink one on d3 no more than
      // the lamps' lift over it (its green, the one dark channel, shows it).
      // With full-strength specular they read 14 and 33 levels over.
      await setUI(page, "themeID", "bubbletron");
      await loadPTN(page, '[Size "6"]\n[TPS "x5,2C/x6/x6/x3,1C,x2/x6/x6 1 3"]');
      await sceneAtRest(page);
      const [pink, cyan] = await caps(["d3", "f6"]);
      expect(
        colorMatches(cyan, rgbOf("#50ffe1")),
        `bubbletron cyan ${cyan}`
      ).toBe(true);
      liftOf(pink, rgbOf("#e055c3")).forEach((v, c) => {
        expect(v, `bubbletron pink ${c}: ${pink}`).toBeLessThan(LAMP_LIFT.max);
        expect(
          channelMatches(pink[c], rgbOf("#e055c3")[c]) || v > 0,
          `bubbletron pink ${c}: ${pink}`
        ).toBe(true);
      });
    } finally {
      await page.setViewportSize(viewport);
      await setUI(page, "themeID", "classic");
      await page.evaluate((tilt) => {
        window.__vm.Board.boardRotation = tilt;
        return window.app.$store.dispatch("ui/SET_UI", ["boardRotation", tilt]);
      }, tilt);
    }
  });

  // With the lamps' softness at 0, their highlight is as sharp as three.js
  // draws it: classic's black flat on d3 is lifted in LAMP_LIFT, as it was
  // before the lamps were softened
  test("softness 0 brings back the lamp's lift", async ({ page }) => {
    await expectFullQuality(page);
    const tilt = await page.evaluate(() => window.__vm.Board.boardRotation);
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: 1600, height: 1200 });
    const { enter3D, pixels3D } = topView(page);
    try {
      await setUI(page, "themeID", "classic");
      await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x3,2,x2/x6/x6 1 3"]');
      await enter3D();
      await page.evaluate(() =>
        window.__vm.BoardScene.scene.setTuning({ lampSoftness: 0 })
      );
      await sceneAtRest(page);
      const [blackD3] = await pixels3D([["d3"]]);
      liftOf(blackD3, rgbOf("#546e7a")).forEach((v, c) => {
        expect(v, `lift on d3 ${c}: ${blackD3}`).toBeGreaterThan(LAMP_LIFT.min);
        expect(v, `lift on d3 ${c}: ${blackD3}`).toBeLessThan(LAMP_LIFT.max);
      });
    } finally {
      await page.evaluate(() => {
        const vm = window.__vm.BoardScene;
        if (vm && vm.scene) {
          vm.scene.setTuning({});
        }
      });
      await page.setViewportSize(viewport);
      await setUI(page, "themeID", "classic");
      await page.evaluate((tilt) => {
        window.__vm.Board.boardRotation = tilt;
        return window.app.$store.dispatch("ui/SET_UI", ["boardRotation", tilt]);
      }, tilt);
    }
  });

  // Bubbletron's see-through flat on d3, from straight above: the middle of
  // its top is its fill composited over the square, as the 2D board draws it
  // (the 2D outline, Piece.vue, an inset shadow, leaves a see-through
  // stone's middle to its fill). The 3D board is checked against that
  // composite on every renderer; the 2D board only under software
  // rendering, where its pixel is the composite (41,48,87): on the GPU the
  // 2D board draws it 35,40,73, which is not.
  // At Low (Medium and High draw it as glass: board-3d-glass.spec.js). With
  // soft lamps the flat's contact shade and cast shadow darkened the board
  // seen through it (37,44,78); under a see-through piece there is no
  // contact shade and a lighter shadow (contact.js CONTACT_UNDER,
  // materials.js SEE_THROUGH_SHADOW_POWER).
  test("from straight above, a see-through flat's centre is the 2D board's pixel", async ({
    page,
  }) => {
    await expectFullQuality(page);
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: 1600, height: 1200 });
    const { enter3D, pixels3D } = topView(page);
    try {
      await setUI(page, "themeID", "bubbletron");
      await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x3,1,x2/x6/x6 2 2"]');
      await choose(page, "2d");
      const stone = page
        .locator(".board .stone:not(.unplayed):not(.outline)")
        .first();
      const box = await stone.boundingBox();
      const shot = await page.screenshot({
        clip: {
          x: box.x + box.width / 2,
          y: box.y + box.height / 2,
          width: 1,
          height: 1,
        },
      });
      const flat2D = await page.evaluate(async (data) => {
        const image = new Image();
        image.src = "data:image/png;base64," + data;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const context = canvas.getContext("2d");
        context.drawImage(image, 0, 0);
        return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
      }, shot.toString("base64"));
      // The flat's fill over d3's square, as the scene's theme has them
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
      await enter3D();
      await pinTier(page, "low");
      const [flat3D] = await pixels3D([["d3"]]);
      expect(
        colorMatches(flat3D, composite),
        `3D ${flat3D}, composite ${composite}`
      ).toBe(true);
      if ((await rendererKind(page)) === "software") {
        expect(
          colorMatches(flat2D, composite),
          `2D ${flat2D}, composite ${composite}`
        ).toBe(true);
      } else {
        test.info().annotations.push({
          type: "skipped",
          description: `2D against the composite on the GPU: 2D ${flat2D}, 3D ${flat3D}, composite ${composite}`,
        });
      }
    } finally {
      await page.setViewportSize(viewport);
      await setUI(page, "themeID", "classic");
    }
  });

  // A see-through flat is a pane: its fill over what is behind it, and its
  // border a band laid over the fill. White's flat on d3 in Bubbletron with
  // a see-through amber fill (so that it can be told from the navy square
  // and the pink border), from straight above: its middle is its fill, lit
  // as a flat's top is there, over the board as the scene draws it under the
  // flat; its border is what an opaque flat's border painted the border over
  // the fill over the square is; and the border's colour, at the same alpha,
  // changes nothing in its middle, from above or tilted.
  test("from straight above, a see-through piece shows the board through its fill", async ({
    page,
  }) => {
    await expectFullQuality(page);
    const tilt = await page.evaluate(() => window.__vm.Board.boardRotation);
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: 1600, height: 1200 });
    const { enter3D, pixels3D } = topView(page);
    // A theme of Bubbletron's, saved by SET_THEME as the current one: taken
    // out again, whatever happens
    const GLASS = "bubbletron-glass";
    const FILL = "#ffc1074d";
    const BORDER = "#e055c3cc";
    const square = "#202b59";
    const useTheme = (flat, border) =>
      page.evaluate(
        ([id, flat, border]) => {
          const theme = window.app.$store.getters["ui/theme"]("bubbletron");
          return window.app.$store.dispatch("ui/SET_THEME", {
            ...theme,
            id,
            name: "Bubbletron Glass",
            isBuiltIn: false,
            colors: {
              ...theme.colors,
              player1flat: flat,
              player1border: border,
            },
          });
        },
        [GLASS, flat, border]
      );
    // The theme set, then given to the scene and drawn
    const themed = async (flat, border) => {
      await useTheme(flat, border);
      await page.evaluate(() => new Promise((r) => window.app.$nextTick(r)));
      await sceneAtRest(page);
    };
    try {
      // The lamps' lift on d3, from classic's black flat there
      await setUI(page, "themeID", "classic");
      await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x3,2,x2/x6/x6 1 3"]');
      await enter3D();
      // (today's see-through drawing, which Low keeps)
      await pinTier(page, "low");
      const [blackD3] = await pixels3D([["d3"]]);
      const lift = [0, 1, 2].map(
        (c) => toLinear(blackD3[c]) - toLinear(rgbOf("#546e7a")[c])
      );
      const lifted = (rgb) => rgb.map((v, c) => toLevel(toLinear(v) + lift[c]));

      // White's flat on d3: first with a black fill as see-through as the
      // amber one, then amber. Each middle is its fill, lit as a flat's top
      // is there, over the same board under the flat (in the flat's shadow
      // and contact shade, as light as the flat is see-through): so the two
      // differ by the fills' difference, as much as the fill is solid.
      await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x3,1,x2/x6/x6 1 3"]');
      const alpha = parseInt(FILL.slice(7), 16) / 255;
      await themed("#000000" + FILL.slice(7), BORDER);
      const [overBlack] = await pixels3D([["d3"]]);
      await themed(FILL, BORDER);
      // The middle of the border band, in from the flat's left edge
      const { FLAT_SIZE } = await page.evaluate(
        async () => (await window.app.$scene3d()).dimensions
      );
      const rimWidth = await page.evaluate(
        async () =>
          (
            await window.app.$scene3d()
          ).theme.sceneTheme(window.app.$store.state.ui.theme).rimWidth
      );
      const spots = [["d3"], ["d3", FLAT_SIZE / 2 - rimWidth / 2]];
      const [middle, border] = await pixels3D(spots);
      const fill = lifted(rgbOf(FILL.slice(0, 7)));
      const black = lifted([0, 0, 0]);
      const wanted = overBlack.map((v, c) =>
        Math.round(v + alpha * (fill[c] - black[c]))
      );
      expect(
        colorMatches(middle, wanted),
        `middle ${middle}, wanted ${wanted} (black's ${overBlack})`
      ).toBe(true);
      // Its border: as an opaque flat's border painted the border over the
      // fill over the square, where the scene's light falls alike
      const middleColor = compositeColors(square, FILL);
      await themed(middleColor, compositeColors(middleColor, BORDER));
      const [, solidBorder] = await pixels3D(spots);
      expect(
        colorMatches(border, solidBorder),
        `border: see-through ${border}, opaque ${solidBorder}`
      ).toBe(true);

      // Another border colour, as see-through, leaves the middle as it was,
      // from above and tilted
      const middles = async () => {
        const out = [];
        for (const rotation of [
          [0, 0],
          [0.3, 0.8],
        ]) {
          await page.evaluate((rotation) => {
            window.__vm.Board.boardRotation = rotation;
          }, rotation);
          await sceneAtRest(page);
          out.push((await pixels3D([["d3"]]))[0]);
        }
        return out;
      };
      await themed(FILL, BORDER);
      const pink = await middles();
      await themed(FILL, "#50ffe1cc");
      const cyan = await middles();
      pink.forEach((p, i) =>
        expect(
          Math.max(...[0, 1, 2].map((c) => Math.abs(p[c] - cyan[i][c]))),
          `${i ? "tilted" : "from above"}: ${p} with a pink border, ` +
            `${cyan[i]} with a cyan one`
        ).toBeLessThanOrEqual(3)
      );
    } finally {
      await page.setViewportSize(viewport);
      await setUI(page, "themeID", "classic");
      await page.evaluate((id) => {
        const { state, dispatch } = window.app.$store;
        if (state.ui.themes.some((theme) => theme.id === id)) {
          return dispatch("ui/SET_UI", [
            "themes",
            state.ui.themes.filter((theme) => theme.id !== id),
          ]);
        }
      }, GLASS);
      await page.evaluate((tilt) => {
        window.__vm.Board.boardRotation = tilt;
        return window.app.$store.dispatch("ui/SET_UI", ["boardRotation", tilt]);
      }, tilt);
    }
    // Nothing of it is left: not current, not saved, not stored
    expect(
      await page.evaluate((id) => {
        const { state, getters } = window.app.$store;
        return {
          current: state.ui.theme.id,
          themeID: state.ui.themeID,
          saved: getters["ui/themes"].some((theme) => theme.id === id),
          stored: ["theme", "themeID"].some((key) =>
            String(localStorage.getItem(key)).includes(id)
          ),
        };
      }, GLASS)
    ).toEqual({
      current: "classic",
      themeID: "classic",
      saved: false,
      stored: false,
    });
  });

  test("an opaque theme's pieces are opaque, and drawn once", async ({
    page,
  }) => {
    // classic, with no piece buried: nothing see-through, whatever the view,
    // so no piece's near surface drawn before it
    await sceneAtRest(page);
    const before = await page.evaluate(() =>
      window.__vm.BoardScene.scene.stats()
    );
    expect(before.seeThrough).toBe(0);
    await setUI(page, "board3DRotation", "turntable");
    try {
      for (const azimuth of [45, 135, 225]) {
        await setUI(page, "board3DTurntable", [azimuth, 50]);
        await sceneAtRest(page);
      }
      const after = await page.evaluate(() =>
        window.__vm.BoardScene.scene.stats()
      );
      expect(after.frames).toBeGreaterThan(before.frames);
      expect(after.seeThrough).toBe(0);
      expect(after.nearSurfaces).toBe(0);
      expect(after.innerSides).toBe(0);
      expect(after.calls).toBe(before.calls);
    } finally {
      await setUI(page, "board3DRotation", "tilt");
    }
  });

  test.describe("turntable", () => {
    // The view as the scene shows it, and as stored
    const turntable = (page) =>
      page.evaluate(() => ({
        shown: [...window.__vm.Board.turntable],
        stored: [...window.app.$store.state.ui.board3DTurntable],
        rotation: [...window.app.$store.state.ui.boardRotation],
      }));
    const turn = (page, view) =>
      page.evaluate((view) => {
        window.__vm.Board.turntable = view;
        return window.app.$store.dispatch("ui/SET_UI", [
          "board3DTurntable",
          view,
        ]);
      }, view);
    const turnedBy = (a, b) => ((((b - a) % 360) + 540) % 360) - 180;

    test.beforeEach(async ({ page }) => {
      await setUI(page, "board3DRotation", "turntable");
      await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
    });
    test.afterEach(async ({ page }) => {
      await turn(page, [0, 19.5]);
      await setUI(page, "board3DRotation", "tilt");
    });

    test("the DOM over the canvas lines up with the turntable's scene", async ({
      page,
    }) => {
      for (const view of [
        [0, 50],
        [90, 50],
        [135, 50],
        [180, 50],
        [225, 75],
      ]) {
        await turn(page, view);
        await expect
          .poll(() => page.evaluate(misalignment), {
            timeout: 30000,
            message: `${view}`,
          })
          .toBeLessThan(0.5);
        await expect
          .poll(() => settled(page), { timeout: 30000, message: `${view}` })
          .toEqual({ transform: true, camera: true });
      }
    });

    test("the board keeps the default tilt's size as it turns, and eases to and from Tilt's", async ({
      page,
    }) => {
      test.setTimeout(400000);
      // The view as drawn: its scale, how far the camera is from the whole
      // board's centre, the view's pivot (or the frustum's half height),
      // where that centre is drawn against where the 2D board has it moved
      // by the view's offset (none from straight above; lower down, as much
      // as centres the board), and that offset
      const drawn = () =>
        page.evaluate(async () => {
          const { camera } = await window.app.$scene3d();
          const { Board, BoardScene } = window.__vm;
          const cam = BoardScene.camera;
          const { center } = Board.sceneLayout;
          const centre = [center.x, 0, center.z];
          const at = camera.project(cam, centre);
          const { space, origin } = Board.sceneMetrics;
          const { x, y } = BoardScene.shown;
          // The default tilt's fit, whose size the turntable keeps
          const home = camera.fit({
            rotation: window.app.$store.state.ui.defaults.boardRotation,
            metrics: Board.sceneMetrics,
            layout: Board.sceneLayout,
            perspective: Board.scenePerspective,
          });
          return {
            scale: BoardScene.shown.scale,
            home: home.scale,
            reach: cam.orthographic
              ? cam.halfHeight
              : Math.hypot(...cam.position.map((v, i) => v - centre[i])),
            off: Math.hypot(at[0] - origin.x - x, at[1] - origin.y - y),
            offset: [x, y],
            middle: Math.hypot(
              origin.x - space.width / 2,
              origin.y - space.height / 2
            ),
          };
        });
      const views = [];
      for (const view of [
        [0, 0],
        [90, 40],
        [200, 75],
        [315, 20],
      ]) {
        await turn(page, view);
        await expect
          .poll(() => settled(page), { timeout: 30000, message: `${view}` })
          .toEqual({ transform: true, camera: true });
        views.push({ view, ...(await drawn()) });
      }
      // From straight above, the default tilt's size, at the 2D board's
      // place
      expect(views[0].scale).toBe(views[0].home);
      expect(views[0].home).not.toBe(1);
      expect(views[0].offset).toEqual([0, 0]);
      views.forEach(({ view, scale, off, offset, middle }) => {
        expect(scale, `${view}`).toBe(views[0].scale);
        // Moved up or down only
        expect(offset[0], `${view}`).toBe(0);
        // The whole board's centre is drawn where the 2D board has it,
        // moved by the offset; it is the space's middle
        expect(off, `${view}`).toBeLessThan(0.01);
        expect(middle, `${view}`).toBeLessThan(0.5);
      });
      // Turned at the same elevation, the camera is as far from the board's
      // centre, and the board as far up or down: it keeps its size and
      // place as it turns
      const [first, second] = [
        [30, 40],
        [250, 40],
      ];
      const turned = [];
      for (const view of [first, second]) {
        await turn(page, view);
        await expect
          .poll(() => settled(page), { timeout: 30000, message: `${view}` })
          .toEqual({ transform: true, camera: true });
        turned.push(await drawn());
      }
      expect(turned[1].reach / turned[0].reach).toBeCloseTo(1, 6);
      expect(turned[1].offset).toEqual(turned[0].offset);
      // From [315, 20], to Tilt and back: the size eases, DOM and scene
      // together
      await setUI(page, "boardRotation", [0.6, 1]);
      for (const mode of ["tilt", "turntable"]) {
        await sceneAtRest(page);
        const from = (await drawn()).scale;
        await slowView(page, SLOW);
        await startSampling(page);
        await setUI(page, "board3DRotation", mode);
        await expect
          .poll(() => page.evaluate(() => window.__sampling.seen.size - 1), {
            timeout: 120000,
            message: mode,
          })
          .toBeGreaterThanOrEqual(5);
        const mid = (await drawn()).scale;
        const to = await page.evaluate(
          () => window.__vm.Board.sceneTarget.scale
        );
        await slowView(page, 1);
        await sceneAtRest(page);
        const sampled = await stopSampling(page);
        expect(Math.abs(to - from), mode).toBeGreaterThan(0.05);
        expect(Math.abs(mid - from), mode).toBeGreaterThan(0);
        expect(Math.abs(mid - from), mode).toBeLessThan(Math.abs(to - from));
        expect(Math.sign(mid - from), mode).toBe(Math.sign(to - from));
        expect(sampled.worst, mode).toBeLessThan(1.5);
        expect((await drawn()).scale, mode).toBe(to);
      }
      // At their defaults, Tilt and Turntable are one view: switching from
      // one to the other moves nothing
      await setUI(page, "boardRotation", [0, 0.65]);
      await turn(page, [0, 19.5]);
      for (const mode of ["tilt", "turntable", "tilt", "turntable"]) {
        await sceneAtRest(page);
        const before = await page.evaluate(() =>
          window.__vm.BoardScene.camera.position.slice()
        );
        await slowView(page, SLOW);
        await startSampling(page);
        await setUI(page, "board3DRotation", mode);
        await page.evaluate(
          () =>
            new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve))
            )
        );
        await slowView(page, 1);
        await sceneAtRest(page);
        // How far apart the container's transforms drawn were, in px at its
        // corners (a matrix's entries less its translation, by the
        // container's size)
        const spread = await page.evaluate(() => {
          const size = Math.max(
            window.__vm.Board.sceneMetrics.width,
            window.__vm.Board.sceneMetrics.height
          );
          const all = [...window.__sampling.seen].map((t) =>
            new DOMMatrix(t).toFloat64Array()
          );
          let worst = 0;
          all.forEach((m) =>
            m.forEach((v, i) => {
              const k = i === 12 || i === 13 || i === 14 ? 1 : size;
              worst = Math.max(worst, Math.abs(v - all[0][i]) * k);
            })
          );
          return worst;
        });
        const sampled = await stopSampling(page);
        const after = await page.evaluate(() =>
          window.__vm.BoardScene.camera.position.slice()
        );
        expect(spread, mode).toBeLessThan(0.5);
        expect(sampled.worst, mode).toBeLessThan(1.5);
        after.forEach((v, i) =>
          expect(Math.abs(v - before[i]), mode).toBeLessThan(0.01)
        );
      }
    });

    test("a drag turns the turntable: sideways round, up and down to the limits", async ({
      page,
    }) => {
      await turn(page, [30, 40]);
      await sceneAtRest(page);
      const [x, y] = await emptySpace(page);
      const drag = async (dx, dy, button = "left") => {
        await page.mouse.move(x, y);
        await page.mouse.down({ button });
        for (let i = 1; i <= 5; i++) {
          await page.mouse.move(x + (dx * i) / 5, y + (dy * i) / 5);
        }
        await page.mouse.up({ button });
      };
      // Sideways: the azimuth alone, the near edge following the pointer
      // Saved as it comes to rest
      const rested = async () => {
        await expect
          .poll(
            async () => {
              const { stored, shown } = await turntable(page);
              return stored.every((v, i) => v === shown[i]);
            },
            { timeout: 30000 }
          )
          .toBe(true);
        return turntable(page);
      };
      await drag(100, 0);
      let after = await rested();
      expect(turnedBy(30, after.stored[0])).toBeLessThan(-5);
      expect(after.stored[1]).toBe(40);
      // Up: the elevation alone
      let before = after;
      await drag(0, -80);
      after = await rested();
      expect(after.stored[0]).toBe(before.stored[0]);
      expect(after.stored[1]).toBeGreaterThan(45);
      // Past the limits, brought back to them: 75° and straight above
      await drag(0, -600);
      await expect
        .poll(async () => (await turntable(page)).stored[1], {
          timeout: 30000,
        })
        .toBe(75);
      await drag(0, 900);
      await expect
        .poll(async () => (await turntable(page)).stored[1], {
          timeout: 30000,
        })
        .toBe(0);
      // The middle button turns it too, over the board: from its near side
      // as the left button does there, and from its far side, above the
      // axis it turns about, the other way, as a turntable turned by hand
      // (Board.vue's turnSignAt)
      const box = await page.locator(".board").boundingBox();
      for (const [side, way] of [
        [0.8, 1],
        [0.2, -1],
      ]) {
        await turn(page, [30, 40]);
        await sceneAtRest(page);
        const y = box.y + box.height * side;
        await page.mouse.move(box.x + box.width / 2, y);
        await page.mouse.down({ button: "middle" });
        await page.mouse.move(box.x + box.width / 2 - 100, y);
        await page.mouse.up({ button: "middle" });
        after = await rested();
        expect(way * turnedBy(30, after.stored[0]), `${side}`).toBeGreaterThan(
          5
        );
        expect(after.stored[1]).toBe(40);
      }
      // None of it touched the tilt
      expect(after.rotation).toEqual([0, 0.65]);
    });

    test("more than a full turn wraps round without a jump", async ({
      page,
    }) => {
      test.setTimeout(400000);
      await turn(page, [10, 50]);
      await sceneAtRest(page);
      const [x, y] = await emptySpace(page);
      const width = await page.evaluate(() => window.__vm.Board.size.width);
      // The azimuth shown in every frame, until stopped
      await page.evaluate(() => {
        window.__azimuths = [];
        const frame = () => {
          if (!window.__azimuths) return;
          const shown = window.__vm.BoardScene.shown;
          window.__azimuths.push(shown.turntable[0]);
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      });
      // Two drags, each most of the way across the space, the same way
      for (let i = 0; i < 2; i++) {
        const before = (await turntable(page)).stored[0];
        await page.mouse.move(x, y);
        await page.mouse.down();
        for (let step = 1; step <= 20; step++) {
          await page.mouse.move(x + (width * 1.1 * step) / 20, y);
        }
        await page.mouse.up();
        await expect
          .poll(async () => (await turntable(page)).stored[0], {
            timeout: 30000,
          })
          .not.toBe(before);
        const after = (await turntable(page)).stored[0];
        expect(after).toBeGreaterThanOrEqual(0);
        expect(after).toBeLessThan(360);
      }
      await sceneAtRest(page);
      const azimuths = await page.evaluate(() => {
        const a = window.__azimuths;
        window.__azimuths = null;
        return a;
      });
      // Round more than once, and never a frame more than a step apart
      // from the last, mod 360
      const steps = azimuths
        .slice(1)
        .map((a, i) => Math.abs(turnedBy(azimuths[i], a)));
      const travelled = azimuths
        .slice(1)
        .reduce((sum, a, i) => sum + turnedBy(azimuths[i], a), 0);
      expect(Math.abs(travelled)).toBeGreaterThan(360);
      expect(Math.max(...steps)).toBeLessThan(60);
      expect(await settled(page)).toEqual({ transform: true, camera: true });
      expect(await page.evaluate(misalignment)).toBeLessThan(0.5);
    });

    test("each rotation keeps its own view, 2.5D always tilts, and a right-click resets", async ({
      page,
    }) => {
      await turn(page, [100, 40]);
      await tilt(page, [0.3, 0.9]);
      await expect
        .poll(() => page.evaluate(misalignment), { timeout: 30000 })
        .toBeLessThan(0.5);
      // Tilt shows the tilt; back to the turntable, its own view
      await setUI(page, "board3DRotation", "tilt");
      await expect
        .poll(
          () =>
            page.evaluate(() => {
              const t = window.__vm.Board.sceneTarget;
              return [t.turntable || null, t.rotation];
            }),
          { timeout: 30000 }
        )
        .toEqual([null, [0.3, 0.9]]);
      await setUI(page, "board3DRotation", "turntable");
      await expect
        .poll(
          () => page.evaluate(() => window.__vm.Board.sceneTarget.turntable),
          { timeout: 30000 }
        )
        .toEqual([100, 40]);
      expect((await turntable(page)).stored).toEqual([100, 40]);
      await expect
        .poll(() => page.evaluate(misalignment), { timeout: 30000 })
        .toBeLessThan(0.5);
      // In 2.5D the setting changes nothing
      await choose(page, "2.5d");
      await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
      const transform = () =>
        page.locator(".board-container").evaluate((el) => el.style.transform);
      // Once the 2.5D board has been fitted and is still
      let turned = null;
      await expect
        .poll(
          async () => {
            const now = await transform();
            const still = now === turned && now.includes("rotate3d(");
            turned = now;
            return still;
          },
          { timeout: 30000, intervals: [500] }
        )
        .toBe(true);
      await setUI(page, "board3DRotation", "tilt");
      // Nothing changes over the next few frames
      const frames = await page.evaluate(
        () =>
          new Promise((resolve) => {
            const seen = [];
            const frame = () => {
              seen.push(
                document.querySelector(".board-container").style.transform
              );
              if (seen.length >= 6) resolve(seen);
              else requestAnimationFrame(frame);
            };
            requestAnimationFrame(frame);
          })
      );
      expect(frames).toEqual(Array(6).fill(turned));
      await setUI(page, "board3DRotation", "turntable");
      await choose(page, "3d");
      await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
      // A right-click on the space: the default view, and zoom 1
      await setUI(page, "board3DZoom", 2);
      await expect
        .poll(() => page.evaluate(() => window.__vm.Board.zoom), {
          timeout: 30000,
        })
        .toBe(2);
      const at = await outside(page);
      await page.mouse.click(at.x, at.y, { button: "right" });
      await expect
        .poll(async () => (await turntable(page)).stored, { timeout: 30000 })
        .toEqual(
          await page.evaluate(
            () => window.app.$store.state.ui.defaults.board3DTurntable
          )
        );
      expect((await ui(page)).zoom).toBe(1);
      expect((await turntable(page)).rotation).toEqual([0.3, 0.9]);
      await tilt(page, [0, 0.65]);
    });
  });
});

// The last move's outline (outline.js), with Highlight Last Move set to
// Pieces: drawn in buildScene's scene in a colour no piece of these themes
// has, so that each of its pixels can be told
test.describe("the last move's outline", () => {
  const PRIMARY = "#ff00ff";
  const isPrimary = ([r, g, b]) => r >= 250 && g <= 5 && b >= 250;
  const TILT = [0, 0.6];

  test.beforeEach(async ({ page }) => {
    test.skip(!(await hasWebGL(page)), "no WebGL");
  });
  test.afterEach(async ({ page }) => {
    await dropScene(page);
  });

  // buildScene's scene seen from `rotation`
  const look = (page, rotation) =>
    page.evaluate((rotation) => {
      const { scene, camera } = window.__scene;
      scene.setCamera(camera(rotation));
    }, rotation);
  // Outlines the pieces `ids` in PRIMARY
  const outline = (page, ids) =>
    page.evaluate(
      ([ids, primary]) => window.__scene.scene.setOutlined(ids, { primary }),
      [ids, PRIMARY]
    );
  // The pieces drawn on `square`, bottom to top
  const piecesOn = (page, square) =>
    page.evaluate(
      (square) =>
        window.__scene.scene
          .snapshot()
          .pieces.filter((p) => p.square === square)
          .sort((a, b) => a.y - b.y),
      square
    );
  // The corners of the box round a piece, `pad` wider on every side
  const cornersOf = ({ x, y, z, kind }, pad = 0.06) => {
    const height = { flat: 0.1875, wall: 0.5, cap: 0.5 }[kind];
    const corners = [];
    for (const dx of [-1, 1]) {
      for (const dz of [-1, 1]) {
        for (const top of [y - pad, y + height + pad]) {
          corners.push([x + dx * (0.25 + pad), top, z + dz * (0.25 + pad)]);
        }
      }
    }
    return corners;
  };
  // The pixels of the box round world points `points` as drawn now from
  // `rotation`, `pad` px wider: a fixed region, read afresh each time
  const regionOf = async (page, rotation, points, pad = 4) => {
    const box = await page.evaluate(
      ([rotation, points, pad]) => {
        const { project } = window.__scene;
        const xy = points.map((p) => project(rotation, p));
        const x = Math.floor(Math.min(...xy.map(([x]) => x))) - pad;
        const y = Math.floor(Math.min(...xy.map(([, y]) => y))) - pad;
        return {
          x,
          y,
          width: Math.ceil(Math.max(...xy.map(([x]) => x))) + pad - x,
          height: Math.ceil(Math.max(...xy.map(([, y]) => y))) + pad - y,
        };
      },
      [rotation, points, pad]
    );
    return { ...box, read: () => readRegion(page, box) };
  };
  const readRegion = (page, { x, y, width, height }) =>
    page.evaluate(
      ([x, y, width, height]) =>
        window.__scene.scene.readPixels(x, y, width, height),
      [x, y, width, height]
    );
  // How two readings of one region differ: how many pixels changed, how
  // many of those are not PRIMARY, the most any of those moved by, and how
  // many pixels are PRIMARY in each
  const compare = (before, after) => {
    let changed = 0;
    let other = 0;
    let most = 0;
    after.forEach((pixel, i) => {
      const delta = Math.max(
        ...[0, 1, 2].map((c) => Math.abs(pixel[c] - before[i][c]))
      );
      if (delta > 1) {
        changed++;
        if (!isPrimary(pixel)) {
          other++;
          most = Math.max(most, delta);
        }
      }
    });
    return {
      changed,
      other,
      most,
      primaryBefore: before.filter(isPrimary).length,
      primaryAfter: after.filter(isPrimary).length,
    };
  };

  test("a flat of the last move is outlined just outside it, tilted", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x2,1,x,2,x/x6/x6 1 10"]');
    expect(await buildScene(page, { antialias: false })).toBe(true);
    await look(page, TILT);
    const [marked] = await piecesOn(page, "c3");
    const [plain] = await piecesOn(page, "e3");
    const around = await regionOf(page, TILT, cornersOf(marked));
    const aside = await regionOf(page, TILT, cornersOf(plain));
    // The middle of its top face
    const top = await regionOf(
      page,
      TILT,
      [[marked.x, marked.y + 0.1875, marked.z]],
      3
    );
    const before = [await around.read(), await aside.read(), await top.read()];
    await outline(page, [marked.id]);
    const after = [await around.read(), await aside.read(), await top.read()];
    const outlined = compare(before[0], after[0]);
    // A line round it, in the primary colour, and nothing else changed
    expect(outlined.primaryBefore).toBe(0);
    expect(outlined.primaryAfter).toBeGreaterThan(40);
    expect(outlined.other).toBe(0);
    // The other flat is as it was
    expect(compare(before[1], after[1])).toMatchObject({
      changed: 0,
      primaryAfter: 0,
    });
    // Its top is its own: not one level changed
    expect(compare(before[2], after[2]).changed).toBe(0);
    // Primary only outside the piece: every primary pixel was the board's
    // ground before, never the piece's top
    const topColor = before[2][Math.floor(before[2].length / 2)];
    after[0].forEach((pixel, i) => {
      if (isPrimary(pixel)) {
        const was = before[0][i];
        const distance = Math.max(
          ...[0, 1, 2].map((c) => Math.abs(was[c] - topColor[c]))
        );
        expect(distance).toBeGreaterThan(6);
      }
    });
    // None again: as before
    await outline(page, []);
    expect(compare(before[0], await around.read()).changed).toBe(0);
  });

  test("a stack's outline is closed over the piece under it, and between its own", async ({
    page,
  }) => {
    // c3: player 1's flat under player 2's; d3 the same, both outlined
    await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x2,12,12,x2/x6/x6 1 10"]');
    expect(await buildScene(page, { antialias: false })).toBe(true);
    await look(page, TILT);
    const [low, high] = await piecesOn(page, "c3");
    const both = await piecesOn(page, "d3");
    // The lower piece's near side just under its top edge, where the upper
    // one's line lies over it; and, on d3, the same place between two
    // outlined pieces
    const under = (piece) => {
      const points = [];
      for (let dx = -0.2; dx <= 0.2001; dx += 0.05) {
        for (const dy of [0.006, 0.012, 0.018]) {
          points.push([piece.x + dx, piece.y + 0.1875 - dy, piece.z + 0.25]);
        }
      }
      return points;
    };
    const pixelsAt = (points) =>
      page.evaluate(
        ([rotation, points]) => {
          const { scene, project } = window.__scene;
          return points.map((p) => scene.readPixel(...project(rotation, p)));
        },
        [TILT, points]
      );
    const around = await regionOf(page, TILT, [
      ...cornersOf(low),
      ...cornersOf(high),
    ]);
    await outline(page, [high.id, ...both.map((p) => p.id)]);
    // The outline is there, round the upper piece
    expect((await around.read()).filter(isPrimary).length).toBeGreaterThan(40);
    // closed along its bottom, over the top of the unoutlined piece's side
    // under it, the whole way across
    expect(
      (await pixelsAt(under(low))).filter(isPrimary).length
    ).toBeGreaterThan(9);
    // and between the two outlined ones, as round each in 2D
    expect(
      (await pixelsAt(under(both[0]))).filter(isPrimary).length
    ).toBeGreaterThan(9);
  });

  // Close up, tilted low, a single dark flat on the board (the user's
  // screenshot, 2026-11-18): the line round it is as wide down its sides to
  // the board and along its bottom as anywhere, and in the primary colour
  // where it lies over the board's contact shade round the flat. Before, the
  // board hid the hull round the flat's foot: the line thinned to nothing
  // down the sides, and there was none along the bottom.
  // Also orthographic, from straight above, and on bubbletron at the
  // lowest view, 75° from straight above, where its flat is see-through and
  // the board's circles (its style's shapes, INSET_LIFT over the squares)
  // lie under the line: a line drawn too close over the board was hidden by
  // them there.
  for (const [label, theme, rotation, perspective] of [
    ["tilted", "classic", [0, 1.2], 1200],
    ["tilted, orthographic", "classic", [0, 1.2], 0],
    ["from straight above", "classic", [0, 0], 1200],
    [
      "at 75°, see-through, over the board's circles",
      "bubbletron",
      [0, 2.5],
      1200,
    ],
  ])
    test(`a flat's outline is as wide all the way round, over the contact shade (${label})`, async ({
      page,
    }) => {
      await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x2,2,x3/x6/x6 1 10"]');
      expect(await buildScene(page, { antialias: false, theme })).toBe(true);
      await page.evaluate(
        ([rotation, perspective]) => {
          const { scene, camera } = window.__scene;
          scene.setCamera(camera({ rotation, scale: 3 }, perspective));
        },
        [rotation, perspective]
      );
      const [flat] = await piecesOn(page, "c3");
      await outline(page, [flat.id]);
      const all = { x: 0, y: 0, width: 800, height: 500 };
      const pixels = await readRegion(page, all);
      const at = (x, y) => pixels[y * 800 + x];
      const primary = (x, y) => isPrimary(at(x, y));
      // The runs of primary pixels along a row or a column
      const runsOf = (cells) => {
        const runs = [];
        cells.forEach((on, i) => {
          if (on && (i === 0 || !cells[i - 1]))
            runs.push({ start: i, length: 0 });
          if (on) runs[runs.length - 1].length++;
        });
        return runs;
      };
      const rows = [];
      const cols = [];
      for (let y = 0; y < 500; y++) {
        if (
          Array.from({ length: 800 }, (_, x) => primary(x, y)).some(Boolean)
        ) {
          rows.push(y);
        }
      }
      for (let x = 0; x < 800; x++) {
        if (
          Array.from({ length: 500 }, (_, y) => primary(x, y)).some(Boolean)
        ) {
          cols.push(x);
        }
      }
      const [top, bottom] = [rows[0], rows[rows.length - 1]];
      const [left, right] = [cols[0], cols[cols.length - 1]];
      // Down the sides: each row from a fifth of the way down to within a
      // sixth of the bottom (clear of the rounded corners), the line's width
      // at either end
      // A run across a slanted edge is longer than the line is wide: each is
      // taken across the edge, by the slope of its outer end over the runs two
      // either side
      const across = (list) =>
        list.map(({ length }, i) => {
          const lo = Math.max(0, i - 2);
          const hi = Math.min(list.length - 1, i + 2);
          const slope = hi > lo ? (list[hi].end - list[lo].end) / (hi - lo) : 0;
          return Math.round(length / Math.hypot(1, slope));
        });
      const sides = { left: [], right: [] };
      for (
        let y = Math.round(top + (bottom - top) * 0.2);
        y <= bottom - (bottom - top) * 0.15;
        y++
      ) {
        const runs = runsOf(
          Array.from({ length: 800 }, (_, x) => primary(x, y))
        );
        const first = runs[0] || { start: 0, length: 0 };
        const last = runs[runs.length - 1] || { start: 0, length: 0 };
        sides.left.push({ length: first.length, end: first.start });
        sides.right.push({
          length: last.length,
          end: last.start + last.length,
        });
      }
      // Along the bottom: each column of the middle half, the lowest run
      const lows = [];
      for (
        let x = Math.round(left + (right - left) * 0.25);
        x <= right - (right - left) * 0.25;
        x++
      ) {
        const runs = runsOf(
          Array.from({ length: 500 }, (_, y) => primary(x, y))
        );
        const low =
          runs.length > 1 ? runs[runs.length - 1] : { start: 0, length: 0 };
        lows.push({ length: low.length, end: low.start + low.length });
      }
      sides.left = across(sides.left);
      sides.right = across(sides.right);
      const along = across(lows);
      const spread = (list) => Math.max(...list) - Math.min(...list);
      const middle = (list) =>
        [...list].sort((a, b) => a - b)[list.length >> 1];
      const widths = { left: sides.left, right: sides.right, bottom: along };
      // Each within a pixel of the edge's own (a slanted edge's run is a
      // pixel longer or shorter here and there)
      Object.entries(widths).forEach(([edge, list]) => {
        expect(Math.min(...list), `${edge}: ${list}`).toBeGreaterThan(2);
        list.forEach((width) =>
          expect(
            Math.abs(width - middle(list)),
            `${edge}: ${list}`
          ).toBeLessThanOrEqual(1)
        );
      });
      // The same width on every side, within a pixel
      expect(
        spread([middle(sides.left), middle(sides.right), middle(along)]),
        JSON.stringify(Object.values(widths).map(middle))
      ).toBeLessThanOrEqual(1);
      // Under the bottom line, over the contact shade: nothing tinted near the
      // primary colour, as a line darkened by the shade would be
      const tinted = [];
      for (let x = left; x <= right; x++) {
        for (let y = bottom - 12; y <= bottom; y++) {
          const [r, g, b] = at(x, y);
          if (!isPrimary([r, g, b]) && r > 120 && b > 120 && g < 90) {
            tinted.push([x, y, r, g, b]);
          }
        }
      }
      expect(tinted).toEqual([]);
    });

  // The hull of a flat's and a capstone's own geometry (outline.js hullOf),
  // corner by corner, over every copy of the corner (along a capstone's
  // seam, and where the shading differs), which are pushed alike so that the
  // hull has no crack. Every face at a corner lies out by the width at
  // least, and by no more than 1% over it. Where three faces or fewer meet,
  // they lie out by the same, however many triangles each has there (a
  // capstone's foot has two of its bottom's and three of its chamfer's):
  // the shortest push meets them all. Where more meet (a flat's rounded
  // corner has up to six), the shortest push can meet three and clear the
  // rest by a little (the flat's furthest is 0.0023 of the width over).
  test("a hull lies out by the width from every face, and is closed", async ({
    page,
  }) => {
    const shapes = await page.evaluate(async () => {
      const s = await window.app.$scene3d();
      const check = (geometry) => {
        const hull = s.outline.hullOf(geometry);
        const position = hull.getAttribute("position");
        const push = hull.getAttribute("push");
        const index = hull.getIndex();
        const count = index ? index.count : position.count;
        const at = (i) => (index ? index.getX(i) : i);
        const vec = (attribute, i) => [
          attribute.getX(i),
          attribute.getY(i),
          attribute.getZ(i),
        ];
        const sub = (u, v) => u.map((x, k) => x - v[k]);
        const dot = (u, v) => u.reduce((sum, x, k) => sum + x * v[k], 0);
        const cross = ([a, b, c], [d, e, f]) => [
          b * f - c * e,
          c * d - a * f,
          a * e - b * d,
        ];
        // Copies of a vertex: the most their pushes differ by
        const seen = new Map();
        let apart = 0;
        for (let i = 0; i < position.count; i++) {
          const place = vec(position, i)
            .map((x) => Math.round(x * 1e6) || 0)
            .join();
          const p = vec(push, i);
          if (seen.has(place)) {
            const q = seen.get(place);
            apart = Math.max(apart, Math.hypot(...sub(p, q)));
          } else {
            seen.set(place, p);
          }
        }
        // How far out each face lies at each corner, in widths, over every
        // copy of the corner, by the face's direction
        const out = new Map();
        for (let i = 0; i < count; i += 3) {
          const [a, b, c] = [at(i), at(i + 1), at(i + 2)].map((j) => [
            j,
            vec(position, j),
          ]);
          const face = cross(sub(c[1], b[1]), sub(a[1], b[1]));
          const length = Math.hypot(...face);
          if (length < 1e-7) continue;
          const normal = face.map((x) => x / length);
          [a, b, c].forEach(([j, place]) => {
            const key = place.map((x) => Math.round(x * 1e6) || 0).join();
            const faces = out.get(key) || [];
            if (!faces.some(([n]) => dot(n, normal) > 1 - 1e-6)) {
              faces.push([normal, dot(vec(push, j), normal)]);
            }
            out.set(key, faces);
          });
        }
        let least = Infinity;
        let most = 0;
        // Where three faces or fewer meet: the most they differ by
        let spread = 0;
        out.forEach((faces) => {
          const offsets = faces.map(([, offset]) => offset);
          least = Math.min(least, ...offsets);
          most = Math.max(most, ...offsets);
          if (faces.length <= 3) {
            spread = Math.max(
              spread,
              Math.max(...offsets) - Math.min(...offsets)
            );
          }
        });
        return { apart, least, most, spread };
      };
      return {
        flat: check(s.geometry.flatGeometry()),
        cap: check(s.geometry.capGeometry()),
      };
    });
    Object.entries(shapes).forEach(
      ([shape, { apart, least, most, spread }]) => {
        expect
          .soft(apart, `${shape}: copies of a corner apart`)
          .toBeLessThan(1e-6);
        expect.soft(least, `${shape}: nearest face`).toBeGreaterThan(1 - 1e-4);
        expect.soft(most, `${shape}: furthest face`).toBeLessThan(1.01);
        expect
          .soft(spread, `${shape}: three faces or fewer at a corner`)
          .toBeLessThan(1e-3);
      }
    );
  });

  // Every outlined piece is outlined whole, as the 2D board rings each
  // piece: all the way round what shows of it, its bottom too, on the board,
  // on an unoutlined piece or on another outlined one. Close up (scale 3),
  // from straight above to the lowest view (75°) and the 80° held while a
  // drag goes past it, at three turns, and at some of Tilt's views, in
  // perspective and orthographic.
  // Each piece's silhouette is worked out here (the hull of its surface as
  // drawn) and the line measured across it, outwards, every 1.5 px: where it
  // lies on what is round the column ("outer") and, for a piece standing on
  // another, where it lies over the piece under it ("seam"), the line between
  // them. Each is there at least 95% of the way (no dashes), and as wide as
  // the line round the column within a pixel.
  // The line round the pieces `ids` (one column, any order) seen from each
  // of `views` ({ where, view, above }, a view as cssMatrix takes it,
  // centred on the column at scale 3), measured where each of those at
  // `marked` (indices, bottom to top) shows: for each view, the line's width
  // round the column (`line`, the middle of `outer`'s), and every 1.5 px
  // along each marked piece's silhouette, the line's width there and
  // whether its middle is there, round the column (`outer`) and over the
  // piece under it (`seam`)
  const measureOutlines = (page, views, perspective, ids, marked) =>
    page.evaluate(
      async ([views, perspective, ids, marked]) => {
        const s = await window.app.$scene3d();
        const { scene, camera } = window.__scene;
        const isPrimary = ([r, g, b]) => r >= 250 && g <= 5 && b >= 250;
        const column = scene
          .snapshot()
          .pieces.filter((p) => ids.includes(p.id))
          .sort((a, b) => a.y - b.y);
        // Points on a piece's surface, in the world: a flat or a wall is
        // a box rounded by 0.05 (geometry.js flatGeometry), a capstone
        // its lathe (capGeometry)
        const surface = ({ kind, x, y, z, yaw = 0 }) => {
          const local = [];
          if (kind === "cap") {
            const profile = [
              [0.23, 0],
              [0.25, 0.02],
              ...[...Array(9).keys()].map((i) => {
                const t = (i / 8) * (Math.PI / 2);
                return [0.2 + Math.cos(t) * 0.05, 0.45 + Math.sin(t) * 0.05];
              }),
            ];
            for (let i = 0; i < 96; i++) {
              const a = (i / 96) * 2 * Math.PI;
              profile.forEach(([r, h]) =>
                local.push([r * Math.cos(a), h, r * Math.sin(a)])
              );
            }
          } else {
            const half = [0.2, 0.04375, 0.2];
            for (const sx of [-1, 1])
              for (const sy of [-1, 1])
                for (const sz of [-1, 1])
                  for (let i = 0; i <= 12; i++)
                    for (let j = 0; j < 24; j++) {
                      const u = (i / 12) * Math.PI;
                      const v = (j / 24) * 2 * Math.PI;
                      local.push([
                        sx * half[0] + 0.05 * Math.sin(u) * Math.cos(v),
                        sy * half[1] + 0.05 * Math.cos(u),
                        sz * half[2] + 0.05 * Math.sin(u) * Math.sin(v),
                      ]);
                    }
          }
          return local.map(([lx, ly, lz]) => {
            // A wall: a flat on its edge (turned about z), then turned by
            // its yaw
            if (kind === "wall") [lx, ly] = [-ly, lx];
            const c = Math.cos(yaw);
            const sn = Math.sin(yaw);
            return [
              x + lx * c + lz * sn,
              y + ly + (kind === "flat" ? 0.09375 : kind === "wall" ? 0.25 : 0),
              z - lx * sn + lz * c,
            ];
          });
        };
        // The convex hull of screen points, each turn to the left in
        // these coordinates (so clockwise as seen, y being down): the
        // left of each edge inside, its right (outwards) out
        const hull = (points) => {
          const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
          const cross = (o, a, b) =>
            (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
          const half = (list) => {
            const out = [];
            list.forEach((p) => {
              while (
                out.length >= 2 &&
                cross(out[out.length - 2], out[out.length - 1], p) <= 0
              )
                out.pop();
              out.push(p);
            });
            return out.slice(0, -1);
          };
          return half(sorted).concat(half([...sorted].reverse()));
        };
        // How far `p` is inside the convex polygon (negative outside)
        const inside = (polygon, p) =>
          Math.min(
            ...polygon.map((a, i) => {
              const b = polygon[(i + 1) % polygon.length];
              const ex = b[0] - a[0];
              const ey = b[1] - a[1];
              const length = Math.hypot(ex, ey) || 1;
              // To the edge's left
              return ((p[0] - a[0]) * -ey + (p[1] - a[1]) * ex) / length;
            })
          );
        const results = [];
        for (const { where, view: turn, above: top } of views) {
          const middle = [
            column[0].x,
            (column[column.length - 1].y + 0.3) / 2,
            column[0].z,
          ];
          let view = { ...turn, scale: 3 };
          const at = s.camera.project(camera(view, perspective), middle);
          view = { ...view, x: 400 - at[0], y: 250 - at[1] };
          const cam = camera(view, perspective);
          scene.setCamera(cam);
          const pixels = scene.readPixels(0, 0, 800, 500);
          const primary = (x, y) => {
            const i = Math.floor(y) * 800 + Math.floor(x);
            return (
              x >= 0 && y >= 0 && x < 800 && y < 500 && isPrimary(pixels[i])
            );
          };
          const polygons = column.map((piece) =>
            hull(surface(piece).map((p) => s.camera.project(cam, p)))
          );
          // A piece wholly behind those above it shows nothing
          const hidden = polygons.map((polygon, j) =>
            polygon.every((v) =>
              polygons.some((q, i) => i > j && inside(q, v) > -2)
            )
          );
          const samples = { outer: [], seam: [] };
          column.forEach((piece, k) => {
            if (!marked.includes(k) || hidden[k]) return;
            const polygon = polygons[k];
            const above = polygons.filter((_, j) => j > k);
            const below = polygons.filter((_, j) => j < k && !hidden[j]);
            // Its sharp corners (where a capstone's side meets its foot,
            // seen low down), round which a stretch of the line is
            // wider than the line
            const sharp = polygon.filter((v, i) => {
              const u = polygon[(i + polygon.length - 1) % polygon.length];
              const w = polygon[(i + 1) % polygon.length];
              const turn =
                Math.atan2(w[1] - v[1], w[0] - v[0]) -
                Math.atan2(v[1] - u[1], v[0] - u[0]);
              return Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) > 0.4;
            });
            polygon.forEach((a, i) => {
              const b = polygon[(i + 1) % polygon.length];
              const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
              // Along the edge, and outwards: its right
              const e = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
              const n = [e[1], -e[0]];
              for (let d = 0; d < length; d += 1.5) {
                const p = [a[0] + e[0] * d, a[1] + e[1] * d];
                if (sharp.some((v) => Math.hypot(v[0] - p[0], v[1] - p[1]) < 6))
                  continue;
                // The stretch measured, and round it: 3 px either way
                // along the edge, from 1.5 px inside it to 10.5 px out
                const probe = [];
                for (const along of [-3, 0, 3])
                  for (let t = -1.5; t <= 10.5; t += 0.5)
                    probe.push([
                      p[0] + e[0] * along + n[0] * t,
                      p[1] + e[1] * along + n[1] * t,
                      t,
                    ]);
                // Clear of the pieces above it and their line (which
                // lies up to 7 px out), and of the place where its own
                // meets the line of the one under it: round the column
                // ("outer"), the piece under it and its line as far off;
                // between ("seam"), over the piece under it the whole way
                // across the line (to 9 px out)
                if (above.some((q) => probe.some((r) => inside(q, r) > -7)))
                  continue;
                let kind = null;
                if (probe.every((r) => below.every((q) => inside(q, r) < -7)))
                  kind = "outer";
                else if (
                  probe.every(
                    (r) =>
                      r[2] < 0 ||
                      r[2] > 9 ||
                      below.some((q) => inside(q, r) > 1.5)
                  )
                )
                  kind = "seam";
                if (!kind) continue;
                // The line's width there: how far across the edge it
                // lies (from 1 px inside it to 9 px out), on each of six
                // lines 1 px apart along a stretch of the edge 6 px long,
                // sampled every quarter pixel, on average. Across an edge
                // along the pixels' rows or columns that is the line's
                // width in whole pixels; across a slanted one, the steps
                // of its edges averaged out
                let count = 0;
                for (let along = -2.5; along <= 2.5; along += 1)
                  for (let across = -1; across < 9; across += 0.25)
                    count += primary(
                      p[0] + e[0] * along + n[0] * (across + 0.125),
                      p[1] + e[1] * along + n[1] * (across + 0.125)
                    )
                      ? 0.25
                      : 0;
                samples[kind].push({
                  width: count / 6,
                  p,
                  n,
                });
              }
            });
          });
          // The middle of the line round the column
          const all = samples.outer
            .map(({ width }) => width)
            .sort((a, b) => a - b);
          const line = all[all.length >> 1] || 0;
          const report = (list) =>
            list.map(({ width, p, n }) => ({
              width: Math.round(width * 10) / 10,
              there: primary(
                p[0] + (n[0] * line) / 2,
                p[1] + (n[1] * line) / 2
              ),
            }));
          results.push({
            where,
            top,
            line,
            outer: report(samples.outer),
            seam: report(samples.seam),
          });
        }
        return results;
      },
      [views, perspective, ids, marked]
    );
  // That the line measureOutlines found is whole in each view: there round
  // the column, between a piece and the one under it (`stacked`, or a
  // `capstone` on a flat seen from straight above too), and as wide all the
  // way
  const expectWhole = (views, { stacked, capstone, perspective }) =>
    views.forEach(({ where, top, line, outer, seam }) => {
      const widths = (list) => list.map(({ width }) => width).join(" ");
      expect(outer.length, where).toBeGreaterThan(30);
      expect(line, `${where}: ${widths(outer)}`).toBeGreaterThan(2.5);
      // Between a piece and the one under it, wherever that shows: from
      // straight above, round a capstone (in perspective, whose top is
      // nearer and so drawn wider than its foot, only by the flat's
      // corners)
      if (stacked && !top) {
        expect(seam.length, `${where}, between`).toBeGreaterThan(10);
      } else if (capstone) {
        expect(seam.length, `${where}, between`).toBeGreaterThan(
          perspective ? 3 : 10
        );
      }
      // Round the column and between its pieces: there at least 95% of
      // the way, and as wide all the way
      [
        ["round it", outer],
        ["between", seam],
      ].forEach(([part, list]) => {
        if (!list.length) return;
        const there = list.filter((sample) => sample.there).length;
        expect(
          there / list.length,
          `${where}, ${part}: ${list.map((s) => (s.there ? 1 : 0)).join("")}`
        ).toBeGreaterThanOrEqual(0.95);
        // The bound is 1.5 px on the measured width. A line 4.5 px wide is
        // 4 rows of pixels in one place and 5 in another, so across an
        // edge along the pixels' rows or columns, where a sample and the
        // middle are each whole pixels, a widening shows as much as a pixel
        // less than it is: this catches one for certain only above about
        // 2.5 px there. Across a slanted edge, where the six lines measured
        // average the steps, it catches one from about 1.8 px.
        const most = 1.5;
        list.forEach(({ width }) =>
          expect(
            Math.abs(width - line),
            `${where}, ${part} (${line} round it): ${widths(list)}`
          ).toBeLessThanOrEqual(most)
        );
      });
    });
  const OUTLINE_CASES = [
    ["a flat", "x2,2,x3", [0]],
    ["a flat on an unoutlined flat", "x2,12,x3", [1]],
    ["two outlined flats, one on the other", "x2,12,x3", [0, 1]],
    ["a capstone on an outlined flat", "x2,12C,x3", [0, 1]],
    ["a wall", "x2,2S,x3", [0]],
    ["a wall on an outlined flat", "x2,12S,x3", [0, 1]],
  ];
  // Turntable's views, and some of Tilt's at the same elevations (30° a
  // unit of y; x turns the board as it tilts)
  const OUTLINE_VIEWS = [
    ...[0, 30, 60, 75, 80].flatMap((elevation) =>
      [0, 45, 135].map((azimuth) => ({
        where: `${azimuth}°, ${elevation}°`,
        view: { turntable: [azimuth, elevation] },
        above: elevation === 0,
      }))
    ),
    ...[
      [0.4, 1],
      [-0.6, 2],
      [0.3, 2.5],
      [-1, 2.5],
    ].map((rotation) => ({
      where: `tilt [${rotation}]`,
      view: { rotation },
      above: false,
    })),
  ];
  for (const [label, row, marked] of OUTLINE_CASES)
    for (const [projection, perspective] of [
      ["perspective", 1200],
      ["orthographic", 0],
    ])
      test(`${label} is outlined whole, from every angle (${projection})`, async ({
        page,
      }) => {
        await loadPTN(page, `[Size "6"]\n[TPS "x6/x6/x6/${row}/x6/x6 1 10"]`);
        expect(await buildScene(page, { antialias: false })).toBe(true);
        const column = await piecesOn(page, "c3");
        await outline(
          page,
          marked.map((i) => column[i].id)
        );
        const views = await measureOutlines(
          page,
          OUTLINE_VIEWS,
          perspective,
          column.map((piece) => piece.id),
          marked
        );
        expectWhole(views, {
          stacked: marked.length > 1 || label.includes("unoutlined"),
          capstone: label.includes("capstone"),
          perspective,
        });
      });

  // While the board turns, its squares, their inset shapes and the pieces on
  // them are lifted together (scene.js startTurn, motion.js turnAt): a piece
  // on the board is still on the board, its line round its foot drawn
  // BASE_LIFT over it, clear of the shapes INSET_LIFT over the squares,
  // not PIECE_LIFT as on a piece, which lies in their plane. Held still part
  // way through a quarter turn, high up, on a board style with shapes over
  // nearly the whole square (grid1), the flat's line is whole.
  test("a flat on the board is outlined whole while the board turns", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x2,2,x3/x6/x6 1 10"]');
    expect(await buildScene(page, { antialias: false })).toBe(true);
    const theme = await styled(page, "grid1");
    const [flat] = await piecesOn(page, "c3");
    await outline(page, [flat.id]);
    await page.evaluate(async (theme) => {
      const s = await window.app.$scene3d();
      const { state } = window.app.$store;
      const { scene } = window.__scene;
      scene.setTheme(s.theme.sceneTheme(theme));
      const transform = [1, 0];
      const turn = s.layout.boardTurn([0, 0], transform);
      // (with the clock held still: holdWhen takes it on)
      scene.setTimeScale(0);
      scene.setSquares(s.layout.squares({ size: 6, transform }), {
        turn,
        animate: true,
      });
      scene.setPieces(
        s.layout.pieceTransforms({
          pieces: state.game.board.pieces,
          config: state.game.config,
          transform,
          showUnplayed: true,
          buried: "full",
        }),
        state.game.config.pieceCounts,
        { turn, animate: true }
      );
    }, theme);
    expect(
      await holdWhen(page, flat.id, "p.y > 0.12", [["true", 0.01]]),
      "caught high up in the turn"
    ).toBe(true);
    const views = await measureOutlines(
      page,
      [
        [20, 60],
        [0, 75],
        [135, 80],
      ].map((turntable) => ({
        where: `mid-turn, ${turntable}`,
        view: { turntable },
        above: false,
      })),
      1200,
      [flat.id],
      [0]
    );
    expectWhole(views, { stacked: false, capstone: false, perspective: 1200 });
  });

  test("a flying piece carries its outline", async ({ page }) => {
    await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
    expect(await buildScene(page, { antialias: false })).toBe(true);
    await look(page, TILT);
    await page.evaluate(() =>
      window.app.$store.dispatch("game/INSERT_PLY", "c3")
    );
    const id = await page.evaluate(() => {
      const { pieces } = window.app.$store.state.game.board;
      return Object.keys(pieces).find((id) => pieces[id].square === "c3");
    });
    // On its way from the reserve to c3, slowed, then held still in the air
    await page.evaluate(
      ([id, primary]) => {
        const { scene, pieces } = window.__scene;
        scene.setTimeScale(0.05);
        scene.setPieces(
          pieces(),
          window.app.$store.state.game.config.pieceCounts,
          {
            animate: true,
          }
        );
        scene.setOutlined([id], { primary });
      },
      [id, PRIMARY]
    );
    // Well away from both ends: the reserve at x 3.5, c3 at -0.5
    expect(
      await holdWhen(page, id, "p.x > 1 && p.x < 2.5"),
      "caught on its way"
    ).toBe(true);
    const flying = await page.evaluate(
      (id) => window.__scene.scene.snapshot().pieces.find((p) => p.id === id),
      id
    );
    // Where it will rest: c3's middle
    const rest = await page.evaluate(() =>
      window.__scene.scene.snapshot().squares.find((s) => s.coord === "c3")
    );
    expect(flying.air).toBe(true);
    // Round the piece where it is drawn, and not where it will rest
    const there = await regionOf(page, TILT, cornersOf(flying));
    const after = await regionOf(
      page,
      TILT,
      cornersOf({ ...flying, x: rest.x, y: 0, z: rest.z })
    );
    expect((await there.read()).filter(isPrimary).length).toBeGreaterThan(40);
    expect((await after.read()).filter(isPrimary)).toEqual([]);
    expect(
      await page.evaluate(() => window.__scene.scene.snapshot().outlined)
    ).toEqual([id]);
  });

  // As the 2D board's ring does (Piece.vue): the outline is drawn round the
  // piece as drawn, so it stands up with it
  test("a reserve flat played as a wall is outlined in its shape on the way", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
    expect(await buildScene(page, { antialias: false })).toBe(true);
    await look(page, TILT);
    await page.evaluate(() =>
      window.app.$store.dispatch("game/INSERT_PLY", "Sc3")
    );
    const id = await page.evaluate(() => {
      const { pieces } = window.app.$store.state.game.board;
      return Object.keys(pieces).find((id) => pieces[id].square === "c3");
    });
    await page.evaluate(
      ([id, primary]) => {
        const { scene, pieces } = window.__scene;
        scene.setTimeScale(0.05);
        scene.setPieces(
          pieces(),
          window.app.$store.state.game.config.pieceCounts,
          { animate: true }
        );
        scene.setOutlined([id], { primary });
      },
      [id, PRIMARY]
    );
    // Half stood up, then held still
    expect(
      await holdWhen(page, id, "p.stand > 0.3 && p.stand < 0.7"),
      "caught half stood up"
    ).toBe(true);
    const shot = await page.evaluate(() => window.__scene.scene.snapshot());
    const drawn = shot.pieces.find((p) => p.id === id);
    expect(drawn.stand).toBeGreaterThan(0.3);
    expect(drawn.stand).toBeLessThan(0.7);
    expect(shot.outlined).toEqual([id]);
    // Round the piece where it is drawn, part-way up
    const there = await regionOf(page, TILT, cornersOf(drawn));
    expect((await there.read()).filter(isPrimary).length).toBeGreaterThan(40);
    // Seen from low down, the line goes round it higher than a flat's would
    // reach (its height and the line's width): in its shape, standing up
    const LOW = [0, 2.5];
    await look(page, LOW);
    const high = await regionOf(
      page,
      LOW,
      [
        [drawn.x - 0.35, drawn.y + 0.1875 + 0.05, drawn.z],
        [drawn.x + 0.35, drawn.y + 0.45, drawn.z],
      ],
      0
    );
    expect((await high.read()).filter(isPrimary).length).toBeGreaterThan(10);
  });

  // In its last frames, a piece coming down onto the board already has the
  // line along its bottom it will have at rest, where its hull's foot is
  // under the board
  test("a landing piece's outline is closed at the bottom as it lands", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
    expect(await buildScene(page, { antialias: false })).toBe(true);
    // Close, as the line is a pixel wide at the board's own size
    const view = { rotation: TILT, scale: 3 };
    await look(page, view);
    await page.evaluate(() =>
      window.app.$store.dispatch("game/INSERT_PLY", "c3")
    );
    const id = await page.evaluate(() => {
      const { pieces } = window.app.$store.state.game.board;
      return Object.keys(pieces).find((id) => pieces[id].square === "c3");
    });
    await page.evaluate(
      ([id, primary]) => {
        const { scene, pieces } = window.__scene;
        scene.setTimeScale(0.01);
        scene.setPieces(
          pieces(),
          window.app.$store.state.game.config.pieceCounts,
          { animate: true }
        );
        scene.setOutlined([id], { primary });
      },
      [id, PRIMARY]
    );
    // Held still just over c3, most of its foot under the board's surface,
    // the clock slowed as it nears it
    expect(
      await holdWhen(page, id, "p.air && p.y > 0.0005 && p.y < 0.006", [
        // (it comes down at up to 7 squares a second, 3.6 by 0.1 over the
        // board and 1.8 by 0.03, coming to rest: a step of 0.001 s is
        // 0.0018 of the 0.0055 caught, three times over if a frame takes
        // three times the one before; few frames all told, as a frame under
        // software rendering can take a second)
        ["p.air && p.y < 0.5", 0.01],
        ["p.air && p.y < 0.1", 0.003],
        ["p.air && p.y < 0.03", 0.001],
      ]),
      "caught just over the board"
    ).toBe(true);
    const piece = await page.evaluate(
      (id) => window.__scene.scene.snapshot().pieces.find((p) => p.id === id),
      id
    );
    expect(piece.air).toBe(true);
    expect(piece.y).toBeGreaterThan(0.0005);
    expect(piece.y).toBeLessThan(0.006);
    // Along its near edge, where its line lies on the board: as much of it
    // as there will be once it rests
    const strip = await regionOf(
      page,
      view,
      [
        [piece.x - 0.2, 0, piece.z + 0.24],
        [piece.x + 0.2, 0, piece.z + 0.3],
      ],
      0
    );
    const landing = (await strip.read()).filter(isPrimary).length;
    await page.evaluate(() => window.__scene.scene.setTimeScale(1));
    await expect
      .poll(() => page.evaluate(() => window.__scene.scene.stats().moving))
      .toBe(0);
    const resting = (await strip.read()).filter(isPrimary).length;
    expect(resting).toBeGreaterThan(10);
    expect(landing).toBeGreaterThanOrEqual(resting * 0.8);
  });

  // Starts the stack move `ply` from c3 in buildScene's scene, every piece
  // of c3 outlined, with the clock held still (holdWhen takes it on):
  // resolves to c3's pieces' ids, lowest first, and the squares' x along
  // row 3
  const startStackMove = async (page, ply) => {
    const ids = (await piecesOn(page, "c3")).map((p) => p.id);
    await outline(page, ids);
    const xs = await page.evaluate(() =>
      Object.fromEntries(
        window.__scene.scene
          .snapshot()
          .squares.filter((s) => s.coord.endsWith("3"))
          .map((s) => [s.coord, s.x])
      )
    );
    await page.evaluate(async (ply) => {
      const { state, dispatch } = window.app.$store;
      await dispatch("game/INSERT_PLY", ply);
      const { scene, pieces } = window.__scene;
      scene.setTimeScale(0);
      scene.setPieces(pieces(), state.game.config.pieceCounts, {
        animate: true,
      });
    }, ply);
    return { ids, xs };
  };

  // Each outlined piece as drawn now, with where its hull is brought up to
  // (snapshot's outlineBases) and whether its base lies within the line's
  // width (outline.js OUTLINE_WIDTH, 0.025) over the top of another piece
  // its footprint overlaps (`onPiece`)
  const outlineBases = (page) =>
    page.evaluate(async () => {
      const { dimensions } = await window.app.$scene3d();
      const shot = window.__scene.scene.snapshot();
      const topOf = (q) => q.y + dimensions.PIECE_HEIGHT[q.kind] * q.scale;
      return shot.outlineBases.map(({ id, base, lift }) => {
        const p = shot.pieces.find((q) => q.id === id);
        const under = shot.pieces.find(
          (q) =>
            q.id !== id &&
            Math.abs(q.x - p.x) < 0.5 &&
            Math.abs(q.z - p.z) < 0.5 &&
            p.y - topOf(q) > -0.01 &&
            p.y - topOf(q) <= 0.025
        );
        return {
          id,
          y: p.y,
          air: Boolean(p.air),
          base,
          lift,
          onPiece: Boolean(under),
          pieceLift: dimensions.INSET_LIFT,
        };
      });
    });
  // Every outlined piece whole: one on another piece outlined from its own
  // base, just over it; any other from no higher than its base
  const expectBasesWhole = (bases, where) =>
    bases.forEach(({ id, y, base, lift, onPiece, pieceLift }) => {
      expect(base, `${where}: ${id} has a base`).not.toBe(null);
      if (onPiece) {
        expect(base, `${where}: ${id} on a piece`).toBeCloseTo(y, 9);
        expect(lift, `${where}: ${id} on a piece`).toBe(pieceLift);
      } else {
        expect(base, `${where}: ${id} unclipped`).toBeLessThanOrEqual(y + 1e-9);
      }
    });

  // A stack moved from c3 so that its last square gets a piece with others
  // carried on it, every piece outlined: held at points on the way, each
  // piece's hull brought up to its own base, so it is outlined whole, a
  // carried one just over the piece it is carried on, as at rest
  for (const [label, stack, ply, carried] of [
    ["a wall carried on a flat", "21S", "2c3>", 1],
    ["a capstone carried on a flat", "21C", "2c3>", 1],
    ["a three-square spread", "121S", "3c3>12", 1],
    ["a wall carried on two flats", "2121S", "4c3>13", 2],
  ])
    test(`${label} is outlined whole on the way`, async ({ page }) => {
      await loadPTN(
        page,
        `[Size "6"]\n[TPS "x6/x6/x6/x2,${stack},x3/x6/x6 1 10"]`
      );
      expect(await buildScene(page)).toBe(true);
      const { ids, xs } = await startStackMove(page, ply);
      const top = ids[ids.length - 1];
      const last = ply.length > 4 ? "e3" : "d3";
      for (const share of [0.1, 0.25, 0.5, 0.75, 0.9]) {
        const x = xs.c3 + (xs[last] - xs.c3) * share;
        const where = `${share} of the way`;
        expect(
          await holdWhen(page, top, `p.x > ${x}`, [["true", 0.004]]),
          `caught ${where}`
        ).toBe(true);
        const bases = await outlineBases(page);
        expect(bases.map((b) => b.id).sort()).toEqual([...ids].sort());
        expect(bases.find((b) => b.id === top).air, where).toBe(true);
        expect(
          bases.filter((b) => b.air && b.onPiece).length,
          `${where}: carried`
        ).toBeGreaterThanOrEqual(carried);
        expectBasesWhole(bases, where);
      }
    });

  // Pieces leaving the piece under them in a spread, as they set off: held
  // where the one leaving is a little over the top of the flat it leaves,
  // more than the stack's tolerance but less than the line's width, every
  // piece is still outlined whole, the one leaving from its own base
  for (const [label, stack, ply, leaving] of [
    ["the pair leaving the flat it lay on", "121S", "3c3>12", 1],
    ["a capstone leaving its flat", "121C", "3c3>21", 2],
  ])
    test(`${label} in a spread is outlined whole as it sets off`, async ({
      page,
    }) => {
      await loadPTN(
        page,
        `[Size "6"]\n[TPS "x6/x6/x6/x2,${stack},x3/x6/x6 1 10"]`
      );
      expect(await buildScene(page)).toBe(true);
      const { ids } = await startStackMove(page, ply);
      const [id, under] = [ids[leaving], ids[leaving - 1]];
      const gap = `(p.y - shot.pieces.find((q) => q.id === "${under}").y - 0.1875)`;
      expect(
        await holdWhen(page, id, `p.air && ${gap} > 0.0101 && ${gap} < 0.024`, [
          ["true", 0.0005],
        ]),
        "caught setting off"
      ).toBe(true);
      const bases = await outlineBases(page);
      expect(bases.find((b) => b.id === id).onPiece).toBe(true);
      expectBasesWhole(bases, "setting off");
    });

  // The same, by its pixels, at one point on the way: the wall's outline
  // closed at the bottom too, over the flat it is carried on
  test("a wall carried on a flat is drawn outlined whole on the way", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x2,21S,x3/x6/x6 1 10"]');
    expect(await buildScene(page, { antialias: false })).toBe(true);
    const { ids, xs } = await startStackMove(page, "2c3>");
    const [flat, wall] = ids;
    const x = (xs.c3 + xs.d3) / 2;
    expect(
      await holdWhen(page, wall, `p.x > ${x}`, [["true", 0.004]]),
      "caught half way"
    ).toBe(true);
    const [low, high] = await page.evaluate(
      (ids) =>
        ids.map((id) =>
          window.__scene.scene.snapshot().pieces.find((p) => p.id === id)
        ),
      [flat, wall]
    );
    // In the air, carried on the flat: its base on the flat's top
    expect(high.air).toBe(true);
    expect(high.x).toBeCloseTo(low.x, 6);
    expect(high.z).toBeCloseTo(low.z, 6);
    expect(high.y).toBeCloseTo(low.y + 0.1875, 6);
    const views = await measureOutlines(
      page,
      OUTLINE_VIEWS.filter((v) => !v.above).slice(0, 3),
      1200,
      ids,
      [0, 1]
    );
    expectWhole(views, { stacked: true, perspective: 1200 });
  });

  test("a piece taken in hand keeps the line under it as it rises off its stack", async ({
    page,
  }) => {
    // c3: player 1's flat under player 2's, the upper one outlined and
    // lifted off it, slowly
    await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x2,12,x3/x6/x6 1 10"]');
    expect(await buildScene(page, { antialias: false })).toBe(true);
    await look(page, TILT);
    const [low, high] = await piecesOn(page, "c3");
    await outline(page, [high.id]);
    await page.evaluate((id) => {
      const { scene, pieces } = window.__scene;
      // Lifted as a stack in hand is: SELECTED_LIFT, 0.5625
      const lifted = pieces().map((p) =>
        p.id === id ? { ...p, y: p.y + 0.5625, lifted: true } : p
      );
      // (with the clock held still: holdWhen takes it on)
      scene.setTimeScale(0);
      scene.setPieces(lifted, window.app.$store.state.game.config.pieceCounts, {
        animate: true,
      });
    }, high.id);
    // Held still just after it has left: its base a little over the lower
    // piece's top, the hull's width not yet clear of it
    expect(
      await holdWhen(
        page,
        high.id,
        "p.y > 0.1875 + 0.004 && p.y < 0.1875 + 0.015",
        [["true", 0.001]]
      ),
      "caught just after it has left"
    ).toBe(true);
    // The lower piece's near side just under its top edge
    const points = [];
    for (let dx = -0.2; dx <= 0.2001; dx += 0.05) {
      for (const dy of [0.006, 0.012, 0.018]) {
        points.push([low.x + dx, low.y + 0.1875 - dy, low.z + 0.25]);
      }
    }
    const pixels = await page.evaluate(
      ([rotation, points]) => {
        const { scene, project } = window.__scene;
        return points.map((p) => scene.readPixel(...project(rotation, p)));
      },
      [TILT, points]
    );
    // Closed along its bottom as it was at rest: the line under it, over
    // the top of the piece's side it leaves
    expect(pixels.filter(isPrimary).length).toBeGreaterThan(9);
    // The outline is there, round the rising piece
    const around = await regionOf(page, TILT, cornersOf(high, 0.1));
    expect((await around.read()).filter(isPrimary).length).toBeGreaterThan(40);
  });

  test("a faded piece behind the line is hidden by it", async ({ page }) => {
    // c3, four high, its top piece outlined; and, as no position has one
    // there, a faded piece lower down just behind it, where the line round
    // the top piece's far edge is seen in front of it
    await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x2,2121,x3/x6/x6 1 10"]');
    expect(await buildScene(page, { antialias: false })).toBe(true);
    await look(page, TILT);
    const marked = (await piecesOn(page, "c3"))[3];
    await page.evaluate((marked) => {
      const { scene, pieces } = window.__scene;
      const list = pieces();
      const spare = list.find((p) => !p.square && p.kind === "flat");
      Object.assign(spare, {
        square: "c4",
        x: marked.x,
        y: 0.35,
        z: marked.z - 0.6,
        faded: true,
      });
      scene.setPieces(list, window.app.$store.state.game.config.pieceCounts);
    }, marked);
    // (counted as the next frame draws it)
    await expect
      .poll(() =>
        page.evaluate(() => {
          window.__scene.scene.drawNow();
          return window.__scene.scene.stats().faded;
        })
      )
      .toBe(1);
    const all = { x: 0, y: 0, width: 800, height: 500 };
    const before = await readRegion(page, all);
    await outline(page, [marked.id]);
    const after = compare(before, await readRegion(page, all));
    // A line round it, none of it dimmed by the faded piece behind it
    expect(after.primaryAfter).toBeGreaterThan(40);
    expect(after).toMatchObject({ other: 0, primaryBefore: 0 });
  });

  test("see-through pieces and a faded pile draw as before beside it", async ({
    page,
  }) => {
    // c3, the last move's flat; c4, behind it, a pile of 9 whose lowest 3
    // are faded; both see-through, in bubbletron
    await loadPTN(
      page,
      '[Size "6"]\n[TPS "x6/x6/x2,121212121,x3/x2,1,x3/x6/x6 1 10"]'
    );
    expect(
      await buildScene(page, {
        antialias: false,
        theme: "bubbletron",
        buried: "fade",
        quality: "low",
      })
    ).toBe(true);
    await look(page, TILT);
    expect(
      await page.evaluate(() => window.__scene.scene.stats().seeThrough)
    ).toBeGreaterThan(0);
    const [marked] = await piecesOn(page, "c3");
    const pile = await piecesOn(page, "c4");
    expect(pile.filter((p) => p.faded)).toHaveLength(3);
    const all = { x: 0, y: 0, width: 800, height: 500 };
    const top = await regionOf(
      page,
      TILT,
      [[marked.x, marked.y + 0.1875, marked.z]],
      3
    );
    const before = [await readRegion(page, all), await top.read()];
    await outline(page, [marked.id]);
    const after = [await readRegion(page, all), await top.read()];
    const whole = compare(before[0], after[0]);
    // The line round it, and not one other pixel changed: not the pile
    // behind it, nor its own see-through faces, which it does not fill
    expect(whole.primaryAfter).toBeGreaterThan(40);
    expect(whole).toMatchObject({ other: 0, primaryBefore: 0 });
    expect(compare(before[1], after[1]).changed).toBe(0);
  });

  test("it costs a draw call a shape outlined, and none with none", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x2,1,1C,x2/x6/x6 1 10"]');
    expect(await buildScene(page)).toBe(true);
    const flat = (await piecesOn(page, "c3"))[0].id;
    const cap = (await piecesOn(page, "d3"))[0].id;
    const calls = (ids) =>
      page.evaluate(
        ([ids, primary]) => {
          const { scene } = window.__scene;
          if (ids) scene.setOutlined(ids, { primary });
          scene.drawNow();
          const { calls, outlines } = scene.stats();
          return { calls, outlines };
        },
        [ids, PRIMARY]
      );
    const today = await calls(null);
    expect(today.outlines).toBe(0);
    expect(await calls([])).toEqual(today);
    expect(await calls([flat])).toEqual({
      calls: today.calls + 1,
      outlines: 1,
    });
    expect(await calls([flat, cap])).toEqual({
      calls: today.calls + 2,
      outlines: 2,
    });
    expect(await calls([])).toEqual(today);
  });

  test("with the pieces in front, it is drawn in front with them", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x2,1,x3/x6/x6 1 10"]');
    expect(await buildScene(page)).toBe(true);
    const id = (await piecesOn(page, "c3"))[0].id;
    const calls = (ids) =>
      page.evaluate(
        ([ids, primary]) => {
          const { scene } = window.__scene;
          scene.setOutlined(ids, { primary });
          scene.drawNow();
          const { calls, frontCalls } = scene.stats();
          return { calls, frontCalls };
        },
        [ids, PRIMARY]
      );
    await page.evaluate(() => {
      const front = document.createElement("canvas");
      window.__scene.front = front;
      window.__scene.scene.setFront(front);
    });
    const none = await calls([]);
    expect(none.frontCalls).toBeGreaterThan(0);
    // Once, in the front pass, which lies over the whole frame
    expect(await calls([id])).toEqual({
      calls: none.calls,
      frontCalls: none.frontCalls + 1,
    });
    await page.evaluate(() => window.__scene.scene.setFront(null));
  });

  // Through the app: the pieces outlined in 3D, as "<square> z<index in
  // stack>", and those the 2D board rings
  const outlinedIn3D = (page) =>
    page.evaluate(() => {
      const { pieces } = window.app.$store.state.game.board;
      return window.__vm.BoardScene.scene
        .snapshot()
        .outlined.map((id) => pieces[id])
        .sort((a, b) => a.square.localeCompare(b.square) || a.z - b.z)
        .map((piece) => piece.square + " z" + piece.z);
    });
  const ringedIn2D = (page) =>
    page.evaluate(() =>
      [...document.querySelectorAll(".piece")]
        .filter((el) => el.querySelector(".stone.ring:not(.ring-hidden)"))
        .map((el) => el.__vue__.piece)
        .sort((a, b) => a.square.localeCompare(b.square) || a.z - b.z)
        .map((piece) => piece.square + " z" + piece.z)
    );
  // (the 2D board's pieces are not drawn while the scene shows)
  const expectOutlined = async (page, expected) => {
    await expect.poll(() => outlinedIn3D(page)).toEqual(expected);
  };

  test("the pieces the 2D board rings are outlined, and only with Pieces", async ({
    page,
  }) => {
    await setUI(page, "highlightPieces", true);
    await setUI(page, "showPTN", false);
    await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x5/x5/2,x,121,2S,1C 1 10"]');
    await choose(page, "3d");
    await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
    await find(page, "BoardScene");
    const play = (ply) =>
      page.evaluate(
        (ply) => window.app.$store.dispatch("game/INSERT_PLY", ply),
        ply
      );
    // Nothing played yet
    await expectOutlined(page, []);
    // A spread: one onto the empty b1, two onto a1's stack
    await play("3c1<12");
    await expectOutlined(page, ["a1 z1", "a1 z2", "b1 z0"]);
    // Undone: the pieces about to move, back on c1
    await page.evaluate(() =>
      window.app.$store.dispatch("game/PREV", { half: true })
    );
    await expectOutlined(page, ["c1 z0", "c1 z1", "c1 z2"]);
    await page.evaluate(() =>
      window.app.$store.dispatch("game/NEXT", { half: true })
    );
    await expectOutlined(page, ["a1 z1", "a1 z2", "b1 z0"]);
    // A placement
    await play("c3");
    await expectOutlined(page, ["c3 z0"]);
    // The capstone flattening the wall: the capstone alone
    await play("1e1<*");
    await expectOutlined(page, ["d1 z1"]);
    // Squares, or None: none
    await setUI(page, "highlightSquares", true);
    await setUI(page, "highlightPieces", false);
    await expectOutlined(page, []);
    await setUI(page, "highlightSquares", false);
    await expectOutlined(page, []);
    // Out of 3D and back, after a move made meanwhile: the scene kept, and
    // given what is outlined now
    await setUI(page, "highlightPieces", true);
    await expectOutlined(page, ["d1 z1"]);
    await choose(page, "2d");
    await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
    await play("e1");
    await expect.poll(() => ringedIn2D(page)).toEqual(["e1 z0"]);
    await choose(page, "3d");
    await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
    await expectOutlined(page, ["e1 z0"]);
  });

  // As the 2D board rings it (highlight-pieces.spec.js): a placement selected
  // and not yet played outlines the next piece in its reserve, of its colour
  // and kind, which is the piece it then places. A flat from each side to
  // open, then a flat, a capstone, a wall and a move: plies 0 to 5.
  test("a placement selected and not played outlines the next piece in its reserve", async ({
    page,
  }) => {
    await setUI(page, "highlightPieces", true);
    await setUI(page, "unplayedPieces", true);
    await setUI(page, "showPTN", false);
    await loadPTN(page, '[Size "5"]\n\n1. a1 e5 2. b2 Cc3 3. Sd4 c3<');
    // The ids outlined in 3D now
    const outlined = () =>
      page.evaluate(() => window.__vm.BoardScene.scene.snapshot().outlined);
    // The next piece of `color` and `type` to come from its reserve
    const nextInReserve = (color, type) =>
      page.evaluate(
        ([color, type]) => {
          const { pieces, piecesPlayed } = window.app.$store.state.game.board;
          const id = Object.keys(pieces).find(
            (id) =>
              pieces[id].color === color &&
              pieces[id].type === type &&
              pieces[id].index === piecesPlayed[color][type]
          );
          return { id, square: pieces[id].square };
        },
        [color, type]
      );
    const goTo = (plyID, isDone) =>
      page.evaluate(
        ([plyID, isDone]) =>
          window.app.$store.dispatch("game/GO_TO_PLY", { plyID, isDone }),
        [plyID, isDone]
      );
    try {
      for (const [width, height, vertical] of [
        [1280, 720, false],
        [390, 844, true],
      ]) {
        await page.setViewportSize({ width, height });
        await choose(page, "3d");
        await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
        await find(page, "Board");
        await find(page, "BoardScene");
        expect(
          await page.evaluate(() => window.__vm.Board.sceneLayout.vertical)
        ).toBe(vertical);
        for (const [plyID, square, color, type] of [
          [0, "a1", 2, "flat"],
          [2, "b2", 1, "flat"],
          [3, "c3", 2, "cap"],
          [4, "d4", 1, "flat"],
        ]) {
          const label = `ply ${plyID}, ${vertical ? "vertical" : "beside"}`;
          await goTo(plyID, false);
          const next = await nextInReserve(color, type);
          expect(next.square, label).toBeFalsy();
          // The next in its reserve, and nothing on the board
          await expect.poll(outlined, { message: label }).toEqual([next.id]);
          // (drawn once it rests there: a piece going back to its reserve
          // is drawn where it set off from until its motion begins, which a
          // move waiting for its programs, just in 3D, puts off)
          await sceneAtRest(page);
          const drawn = await page.evaluate(
            (id) =>
              window.__vm.BoardScene.scene
                .snapshot()
                .pieces.find((p) => p.id === id),
            next.id
          );
          expect(drawn.kind, label).toBe(type === "cap" ? "cap" : "flat");
          expect(drawn.square, label).toBeFalsy();
          // Played, the outline stays on that piece, now on its square
          await goTo(plyID, true);
          await expect.poll(outlined, { message: label }).toEqual([next.id]);
          expect(
            await page.evaluate(
              (id) => window.app.$store.state.game.board.pieces[id].square,
              next.id
            ),
            label
          ).toBe(square);
        }
        // A move selected and not done outlines no reserve piece: only the
        // capstone about to move
        await goTo(5, false);
        await expect
          .poll(outlined)
          .toEqual(
            await page.evaluate(() =>
              Object.keys(window.app.$store.state.game.board.pieces).filter(
                (id) =>
                  window.app.$store.state.game.board.pieces[id].square === "c3"
              )
            )
          );
        // With the setting off, and with the reserves hidden: none; and once
        // a played ply is chosen, only its piece on the board
        await goTo(2, false);
        await expect.poll(outlined).toHaveLength(1);
        await setUI(page, "highlightPieces", false);
        await expect.poll(outlined).toEqual([]);
        await setUI(page, "highlightPieces", true);
        await expect.poll(outlined).toHaveLength(1);
        await setUI(page, "unplayedPieces", false);
        await expect.poll(outlined).toEqual([]);
        await setUI(page, "unplayedPieces", true);
        await goTo(1, true);
        await expect.poll(outlined).toHaveLength(1);
        await choose(page, "2d");
        await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
      }
    } finally {
      await page.setViewportSize({ width: 1280, height: 720 });
      await setUI(page, "highlightPieces", false);
      await setUI(page, "unplayedPieces", true);
    }
  });
});

// A hand sent on soon after its last tap may set off late, going on a while
// with the motion it had (scene-motion.spec.js): the piece it sets down
// next is shaded as near as it is to where it rests all the way, by the
// place it was going to (lifted over c1) and then by where it lands (on
// d1's stack): from one frame to the next, over either, its shade changes
// no more than its height does over SELECTED_LIFT
test("a piece setting off late is shaded as near as it is all the way", async ({
  page,
}) => {
  test.setTimeout(480000);
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]');
  expect(await buildScene(page)).toBe(true);
  // The first of the grid's hands, stacks and taps whose next piece sets
  // off late, and the pieces before, at and after the first tap
  const plan = await page.evaluate(async () => {
    const { motion, dimensions } = await window.app.$scene3d();
    const FT = dimensions.FLAT_THICKNESS;
    const LIFT = dimensions.SELECTED_LIFT;
    const piece = (id, square, i, lifted = false) => ({
      id,
      color: 1,
      kind: "flat",
      square,
      x: square.charCodeAt(0) - 97 - 2.5,
      y: i * FT + (lifted ? LIFT : 0),
      z: 2.5 - (Number(square.slice(1)) - 1),
      yaw: 0,
      ...(lifted ? { lifted: true } : {}),
    });
    const stackOn = (square, n) =>
      [...Array(n).keys()].map((i) => piece(`${square}s${i}`, square, i));
    const runs = (from, to, options) =>
      new Map(
        motion.motionsFor(from, to, { animate: true, ...options }).map((m) => [
          m.id,
          {
            delay: 0,
            ...m,
            from: from.find((p) => p.id === m.id),
            to: to.find((p) => p.id === m.id),
          },
        ])
      );
    for (const k of [3, 4])
      for (const b of [6, 12])
        for (const c of [6, 12])
          for (const tau of [0.02, 0.04, 0.06]) {
            const stand = [...stackOn("c1", b), ...stackOn("d1", c)];
            const hand = [...Array(k).keys()].map((i) =>
              piece(`h${i}`, "b1", i, true)
            );
            const over = hand.map((p, i) =>
              i ? piece(p.id, "c1", b + i, true) : piece(p.id, "c1", b)
            );
            const on = over.map((p, i) =>
              i === 0
                ? p
                : i === 1
                ? piece(p.id, "d1", c)
                : piece(p.id, "d1", c + i - 1, true)
            );
            const first = runs([...stand, ...hand], [...stand, ...over]);
            const keep = new Map();
            const shown = over.map((p) => {
              const m = first.get(p.id);
              const q = motion.placementAt(m, tau);
              if (p.id === "h0") {
                keep.set(p.id, { ...m, elapsed: tau });
                return q;
              }
              const r = motion.placementAt(m, tau - 1e-3);
              return {
                ...q,
                velocity: [
                  (q.x - r.x) / 1e-3,
                  (q.y - r.y) / 1e-3,
                  (q.z - r.z) / 1e-3,
                ],
                prior: { ...m, elapsed: tau },
              };
            });
            const next = runs([...stand, ...shown], [...stand, ...on], {
              keep,
            });
            const h1 = next.get("h1");
            if (h1 && h1.prior && h1.delay > 0) {
              return {
                label: `${k} in hand, c1 ${b}, d1 ${c}, ${tau} s`,
                tau,
                lists: [
                  [...stand, ...hand],
                  [...stand, ...over],
                  [...stand, ...on],
                ],
                c1: { x: over[1].x, z: over[1].z },
                d1: { x: on[1].x, z: on[1].z },
                lands: on[1].y,
              };
            }
          }
    return null;
  });
  expect(plan, "a hand that sets off late").not.toBe(null);
  test
    .info()
    .annotations.push({ type: "late departure", description: plan.label });
  await page.evaluate((lists) => {
    window.__late = lists;
    const { scene } = window.__scene;
    scene.setPieces(lists[0], window.app.$store.state.game.config.pieceCounts);
  }, plan.lists);
  const dims = await page.evaluate(
    async () => (await window.app.$scene3d()).dimensions
  );
  const { SELECTED_LIFT } = dims;
  const set = (i) =>
    `window.__lateAt = performance.now(); window.__scene.scene.setPieces(window.__late[${i}], window.app.$store.state.game.config.pieceCounts, { animate: true })`;
  const { frames, done } = await shadeFrames(
    page,
    "h1",
    [
      ["true", set(1)],
      [
        `performance.now() - window.__lateAt >= ${plan.tau * 1000 - 1e-3}`,
        set(2),
      ],
    ],
    { step: 0.005, others: plan.lists[2].map(({ id }) => id) }
  );
  await dropScene(page);
  expect(done).toBe(2);
  const near = ({ shade, contact }) => shade + contact;
  // Its shade on the board, as it changes from frame to frame over `q`, by
  // no more than its height does over SELECTED_LIFT
  const jumps = (q) =>
    frames.slice(1).flatMap((b, i) => {
      const a = frames[i];
      const over = (p) =>
        Math.abs(p.x - q.x) < 0.5 && Math.abs(p.z - q.z) < 0.5;
      const change = Math.abs(b.shade - a.shade);
      return over(a.p) &&
        over(b.p) &&
        change > Math.abs(b.p.y - a.p.y) / SELECTED_LIFT + 1e-6
        ? [
            `frame ${i + 1}: ${a.shade.toFixed(3)} at y ${a.p.y.toFixed(
              3
            )} to ${b.shade.toFixed(3)} at y ${b.p.y.toFixed(3)}`,
          ]
        : [];
    });
  expect(jumps(plan.c1), "over c1").toEqual([]);
  expect(jumps(plan.d1), "over d1").toEqual([]);
  // And its stack contact on each piece it is over, by no more than the gap
  // between them (as it slides off the piece it rode on, or comes down onto
  // d1's stack)
  const lowers = new Set(
    frames.flatMap(({ contacts }) =>
      contacts.filter((c) => c.upper === "h1").map((c) => c.id)
    )
  );
  expect(lowers.size).toBeGreaterThan(0);
  lowers.forEach((lower) =>
    expect(contactJumps(frames, lower, "h1", dims), `on ${lower}`).toEqual([])
  );
  // Shaded as it comes down onto d1's stack, and whole there
  const last = frames[frames.length - 1];
  expect(last.p.y).toBeCloseTo(plan.lands, 9);
  expect(near(last)).toBe(1);
  expect(
    frames.some(
      ({ p, contact }) => contact > 0 && contact < 1 && p.y > plan.lands
    )
  ).toBe(true);
});

// (task 35, F1) The shadow a flat floating a little over another casts on
// that one's top, `height` squares over the board (each of `heights`): from
// in front and low (orthographic), over the part of the lower flat's top
// that the upper one's shadow covers and the camera sees past it, the mean
// luminance with the lower flat alone (`alone`) and how much darker the
// upper one makes it (`shade`). With `turning`, each drawn with a half
// turn of the board just begun and its clock held there (the pieces still
// where they were, the lamps' shadow cameras reaching as much higher as the
// turn will lift the board: lights.raiseKeyShadow), the reserve's other
// pieces beside the board, which it lifts the board over; else the two
// flats alone, at rest. The two are buildScene's reserve flats.
const shadeOnHighTop = (page, heights, turning = false) =>
  page.evaluate(
    async ([heights, turning]) => {
      const s = await window.app.$scene3d();
      const { scene, pieces } = window.__scene;
      const all = pieces();
      const [low, high] = all.filter((p) => !p.square && p.kind === "flat");
      const rest = turning
        ? all.filter((p) => p.id !== low.id && p.id !== high.id)
        : [];
      const counts = window.app.$store.state.game.config.pieceCounts;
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
      const make = (x, y) =>
        s.camera.cameraFor({
          matrix: s.camera.cssMatrix({ rotation: [0, 1], scale: 4, x, y }),
          metrics,
          layout,
          perspective: 0,
        });
      const flatSquares = s.layout.squares({ size: 6, transform: [0, 0] });
      const turn = s.layout.boardTurn([0, 0], [2, 0]);
      const turned = s.layout.squares({ size: 6, transform: [2, 0] });
      // The upper flat 0.35 over the lower one's foot and 0.35 behind it:
      // its shadow on the lower one's back half, which a camera from in
      // front and low sees under it
      const X = 0.5;
      const Z = 0.5;
      const out = [];
      for (const h of heights) {
        const lower = { ...low, x: X, y: h, z: Z };
        const upper = { ...high, x: X, y: h + 0.35, z: Z - 0.35 };
        const top = h + 0.1875;
        const at = s.camera.project(make(0, 0), [X, top, Z]);
        const cam = make(400 - at[0], 250 - at[1]);
        const points = [];
        for (let x = X - 0.15; x <= X + 0.151; x += 0.01) {
          for (let z = Z - 0.22; z <= Z - 0.119; z += 0.01) {
            points.push(s.camera.project(cam, [x, top, z]).map(Math.floor));
          }
        }
        let raise = 0;
        const shown = (list) => {
          list = [...list, ...rest];
          scene.setSquares(flatSquares);
          scene.setPieces(list, counts);
          scene.setCamera(cam);
          if (turning) {
            // (the half turn's end places, as the turn's start shows them
            // where they are now)
            scene.setTimeScale(0);
            scene.setSquares(turned, { turn, animate: true });
            scene.setPieces(
              list.map((p) => ({
                ...p,
                x: -p.x,
                z: -p.z,
                yaw: (p.yaw || 0) + Math.PI,
              })),
              counts,
              { turn, animate: true }
            );
            scene.drawNow();
            raise = scene.stats().shadowRaise;
          }
          const box = scene.readPixels(0, 0, 800, 500);
          if (turning) {
            scene.setTimeScale(1);
            scene.setSquares(flatSquares);
            scene.setPieces(list, counts);
          }
          const levels = points.map(([u, v]) => {
            const [r, g, b] = box[v * 800 + u];
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          });
          return levels.reduce((a, b) => a + b, 0) / levels.length;
        };
        const alone = shown([lower]);
        const both = shown([lower, upper]);
        out.push({
          height: h,
          raise: +raise.toFixed(2),
          alone: +alone.toFixed(1),
          shade: +(alone - both).toFixed(1),
        });
      }
      return out;
    },
    [heights, turning]
  );

// (task 35, F1) The shadow maps hold a warped height (task 32), which
// falls fast with height: three's VSM test floored the variance at a fixed
// 1e-7, which up there is more than the whole spread of heights, and read
// a covered surface from 2 squares up as lit; and the half floats the maps
// keep run out of precision there. So a tall stack's top under a taller
// neighbour's shadow, or a stack on the board as a turn lifts it, lost its
// shadow. A flat's shadow on one just under it is as dark at every height
// a piece's top can reach, at rest (the 2D board's tallest stacks, to the
// lamps' shadow ceiling) and as a turn lifts the board (to 4.8 squares),
// at every tier, and the lower flat alone is lit as at the board (no acne).
// (Since task 36 the maps hold plain depths, compared tap by tap (PCF), with
// no warp, floor or half floats: the same bars hold.)
test("a shadow on a piece high over the board is as dark as at the board", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]');
  for (const [quality, shadowSize] of [
    ...["low", "medium", "high"].map((tier) => [
      tier,
      QUALITY[tier].shadowSize,
    ]),
  ]) {
    expect(await buildScene(page, { quality, shadowSize })).toBe(true);
    try {
      const still = await shadeOnHighTop(page, [0, 1, 2, 2.5, 3, 3.2]);
      const turning = await shadeOnHighTop(page, [0, 3.5, 4, 4.5, 4.8], true);
      const text = `${quality}: ${JSON.stringify({ still, turning })}`;
      for (const list of [still, turning]) {
        const [board] = list;
        expect(board.shade, text).toBeGreaterThan(40);
        for (const { height, alone, shade } of list.slice(1)) {
          expect
            .soft(shade, `${height}, ${text}`)
            .toBeGreaterThan(0.85 * board.shade);
          expect
            .soft(alone, `${height}, ${text}`)
            .toBeGreaterThan(board.alone - 6);
        }
      }
      expect(turning[0].raise, text).toBeGreaterThan(1.5);
    } finally {
      await dropScene(page);
    }
  }
});

// (task 36) The shadow test's taps (lights.js pcfShadows) patch three.js's
// shader text. Again, as a hot reload that evaluates lights.js again does,
// it finds that text changed and changes nothing (a scene made after draws
// the same frame); on a three.js without the code it changes, it changes
// nothing, warns, and gives false (three.js's own PCF taps are used)
// rather than throwing, which would lose the 3D board
test("the shadow test's taps are made once, and a three.js it cannot change is left as it is", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x2,1212C,1,x2/x6/x6 1 6"]');
  // (the frame kept in the page; then the most any channel of the next
  // differs from it)
  const frame = () =>
    page.evaluate(() => {
      const now = window.__scene.scene.readPixels(0, 0, 800, 500).flat();
      const kept = window.__tapsFrame;
      window.__tapsFrame = now;
      return kept
        ? now.reduce((most, v, i) => Math.max(most, Math.abs(v - kept[i])), 0)
        : null;
    });
  const warnings = [];
  const listen = (message) => {
    if (message.type() === "warning") warnings.push(message.text());
  };
  page.on("console", listen);
  try {
    expect(await buildScene(page)).toBe(true);
    await frame();
    await dropScene(page);
    const result = await page.evaluate(async () => {
      const { lights } = await window.app.$scene3d();
      const tapped = lights.shadowsTapped();
      const again = [lights.pcfShadows(), lights.pcfShadows()];
      // (a three.js whose shadow test lacks what it changes)
      const made = () => ({ shadowmap_pars_fragment: "e" });
      const other = made();
      const tappedOther = lights.pcfShadows({ chunks: other });
      return {
        tapped,
        again,
        other: tappedOther,
        untouched: JSON.stringify(other) === JSON.stringify(made()),
      };
    });
    expect(result).toEqual({
      tapped: true,
      again: [true, true],
      other: false,
      untouched: true,
    });
    await expect
      .poll(() => warnings.some((text) => text.includes("PCF shadow test")))
      .toBe(true);
    expect(await buildScene(page)).toBe(true);
    expect(await frame()).toBe(0);
  } finally {
    page.off("console", listen);
    await page.evaluate(() => delete window.__tapsFrame);
    await dropScene(page);
  }
});

// (task 35, A) How much a flat floating `gap` squares over the top of a
// flat `height` squares up shades that top, against how much it shades the
// board with the same gap: from in front and low (orthographic), at each
// point of the top's flat middle, the share of the light the upper flat
// takes there (in percent of the top's light alone), less the share it
// takes at the same point of the board. { mean, most } of that, in
// percentage points, by height.
const shadeOnTopAndBoard = (page, heights, gap = 0.8125) =>
  page.evaluate(
    async ([heights, gap]) => {
      const s = await window.app.$scene3d();
      const { scene, pieces } = window.__scene;
      const [low, high] = pieces().filter(
        (p) => !p.square && p.kind === "flat"
      );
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
      const counts = window.app.$store.state.game.config.pieceCounts;
      const X = 0.5;
      const Z = 0.5;
      // The share of the light `upper` takes at each point of the plane
      // `top` high over the top's middle
      const shares = (top, list, upper) => {
        const make = (x, y) =>
          s.camera.cameraFor({
            matrix: s.camera.cssMatrix({ rotation: [0, 1], scale: 8, x, y }),
            metrics,
            layout,
            perspective: 0,
          });
        const at = s.camera.project(make(0, 0), [X, top, Z]);
        const cam = make(400 - at[0], 250 - at[1]);
        scene.setCamera(cam);
        const points = [];
        for (let x = X - 0.18; x <= X + 0.181; x += 0.01) {
          for (let z = Z - 0.18; z <= Z + 0.181; z += 0.01) {
            points.push(s.camera.project(cam, [x, top, z]).map(Math.floor));
          }
        }
        const read = (list) => {
          scene.setPieces(list, counts);
          const box = scene.readPixels(0, 0, 800, 500);
          return points.map(([u, v]) => {
            const [r, g, b] = box[v * 800 + u];
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          });
        };
        const alone = read(list);
        const both = read([...list, upper]);
        return alone.map((l, i) => (100 * (l - both[i])) / l);
      };
      const board = shares(0, [], { ...high, x: X, y: gap, z: Z - 0.35 });
      const out = {};
      for (const h of heights) {
        const top = h + 0.1875;
        const on = shares(top, [{ ...low, x: X, y: h, z: Z }], {
          ...high,
          x: X,
          y: top + gap,
          z: Z - 0.35,
        });
        let sum = 0;
        let most = 0;
        on.forEach((v, i) => {
          const d = Math.abs(v - board[i]);
          sum += d;
          most = Math.max(most, d);
        });
        out[h] = {
          mean: +(sum / on.length).toFixed(2),
          most: +most.toFixed(1),
        };
      }
      return out;
    },
    [heights, gap]
  );

// (task 35, A; task 36) A lamp's shadow on a piece's top was hard and
// stepped where the board was within the lamp's blur round the top's edge
// (a stack's top, a flat under a capstone), while the same shadow on the
// board was soft. Under VSM (to task 35) the maps kept only the mean and
// spread of the depths round a point, and a little of the board far below
// a raised top read as light. With depth compares (PCF, task 36) each tap
// is shaded by what lies between it and the lamp. A shadow on a flat's
// top, on the board and up a stack, is the same shadow as on the board at
// the same distance from its caster: at every tier, within 1.5 points of
// the light it takes on average over the top (VSM: up to 2.44 at Low, 2.05
// at Medium; PCF at most 1.26 and 1.14).
test("a lamp's shadow on a piece's top is as soft as on the board", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]');
  for (const [quality, shadowSize] of [
    ...["low", "medium", "high"].map((tier) => [
      tier,
      QUALITY[tier].shadowSize,
    ]),
  ]) {
    expect(await buildScene(page, { quality, shadowSize })).toBe(true);
    try {
      const apart = await shadeOnTopAndBoard(page, [0, 0.5, 1]);
      for (const [height, { mean }] of Object.entries(apart)) {
        expect
          .soft(mean, `${quality}, ${height}: ${JSON.stringify(apart)}`)
          .toBeLessThanOrEqual(1.5);
      }
    } finally {
      await dropScene(page);
    }
  }
});
