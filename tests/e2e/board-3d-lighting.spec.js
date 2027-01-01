// @ts-check
// Spotlight (ui.board3DSpotlight, utils/lighting.js): how much the 3D
// board's lamps are gathered into a pool of light that falls off toward the
// board's edges (scene3d/lights.js FALLOFF). 0 is the lighting as it was
// before there was one ("Indoor" in what follows); 1 is a lit board in a
// dim room ("Spot"). The pool is round and the same for every theme. The
// scene follows the setting directly, and no value compiles anything. The
// controls the page floats over the table take whichever of the theme's two
// inks reads better against it; what lies on the board's frame (the move
// number, the clocks) keeps the theme's own colours.
const { test, expect, loadPTN, openApp } = require("./helpers");
const {
  setUI,
  sceneQuality,
  expectFullQuality,
  resetView3D,
  useWebGLArgs,
  hasWebGL,
  sceneAtRest,
  topView,
  patches3D,
  toLinear,
} = require("./scene-helpers");
const {
  FALLOFF_FLOOR,
  spotlightAmount,
  surroundings,
} = require("../../src/utils/lighting.js");

useWebGLArgs(test);

// Software rendering can take seconds to draw a frame
test.describe.configure({ timeout: 180000 });

const OWN = "lit-theme";

let viewport = null;
test.beforeEach(async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  // (as the app draws it: every test here compares what is drawn)
  await sceneQuality(page, { full: true });
  await resetView3D(page);
  await setUI(page, "board3DRotation", "tilt");
  viewport = page.viewportSize();
  await page.setViewportSize({ width: 1600, height: 1200 });
});

test.afterEach(async ({ page }) => {
  await page.evaluate(async (own) => {
    const { state, dispatch } = window.app.$store;
    const router = window.app.$router;
    if (router.currentRoute.path !== "/") {
      await router.push("/").catch(() => {});
    }
    const vm = window.__vm && window.__vm.BoardScene;
    if (vm && vm.scene) {
      vm.scene.setTimeScale(1);
      vm.scene.setTuning({});
    }
    if (window.__vm && window.__vm.Board) {
      window.__vm.Board.zoom = 1;
    }
    await dispatch("ui/SET_UI", ["board3DSpotlight", 0]);
    await dispatch("ui/SET_UI", ["board3DBuried", "fade"]);
    await dispatch("ui/SET_UI", ["animateBoard", true]);
    await dispatch("ui/SET_UI", ["perspective", state.ui.defaults.perspective]);
    if (state.ui.themeID !== "classic") {
      await dispatch("ui/SET_UI", ["themeID", "classic"]);
    }
    await dispatch("ui/SET_UI", [
      "themes",
      state.ui.themes.filter((theme) => theme.id !== own),
    ]);
    await dispatch("ui/SET_UI", ["board3D", false]);
    await dispatch("ui/SET_UI", ["board25D", false]);
  }, OWN);
  if (viewport) {
    await page.setViewportSize(viewport);
  }
});

const luminance = ([r, g, b]) =>
  0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);

// The scene's spotlight, its light and shade, and what it has made
const sceneState = (page) =>
  page.evaluate(() => {
    const { scene } = window.__vm.BoardScene;
    const stats = scene.stats();
    return {
      spotlight: scene.spotlight(),
      tuning: scene.tuning(),
      programs: stats.programs,
      lightsState: stats.lightsState,
      lamps: stats.lamps,
      pool: stats.pool,
    };
  });

// The Spotlight setting at `amount` (0, none: "Indoor", the lighting as it
// was; 1, all: "Spot"), and the scene at rest in it
const light = async (page, amount) => {
  await setUI(page, "board3DSpotlight", amount);
  await sceneAtRest(page);
};

// Each of `coords`' squares from above: its middle's mean colour over a
// patch 0.6 of a square wide (sRGB levels) and its luminance in linear light
const squaresShown = async (page, coords) => {
  const squares = await page.evaluate(
    (coords) =>
      window.__vm.BoardScene.scene
        .snapshot()
        .squares.filter((q) => coords.includes(q.coord))
        .map(({ coord, x, z }) => ({ coord, x, z })),
    coords
  );
  const patches = await patches3D(
    page,
    squares.map(({ x, z }) => ({ x, y: 0, z, half: 0.3 }))
  );
  return Object.fromEntries(
    squares.map(({ coord }, i) => [
      coord,
      { mean: patches[i].mean, lum: luminance(patches[i].mean) },
    ])
  );
};

// The top of the highest piece on `coord`, from above: a patch 0.3 of a
// square wide round its middle
const topShown = async (page, coord) => {
  const spot = await page.evaluate(async (coord) => {
    const { dimensions } = await window.app.$scene3d();
    const pieces = window.__vm.BoardScene.scene
      .snapshot()
      .pieces.filter((piece) => piece.square === coord);
    const top = pieces.reduce((a, b) => (b.y > a.y ? b : a));
    return {
      x: top.x,
      y: top.y + dimensions.FLAT_THICKNESS,
      z: top.z,
      half: 0.15,
    };
  }, coord);
  const [patch] = await patches3D(page, [spot]);
  return { mean: patch.mean, lum: luminance(patch.mean) };
};

test.describe("the spotlight's amount", () => {
  test("is a number from 0 to 1, and anything else the default", () => {
    expect(spotlightAmount(0)).toBe(0);
    expect(spotlightAmount(0.35)).toBe(0.35);
    expect(spotlightAmount(1)).toBe(1);
    expect(spotlightAmount(7)).toBe(1);
    expect(spotlightAmount(-1)).toBe(0);
    ["spot", "theme", null, undefined, NaN, Infinity, {}, true].forEach(
      (value) => expect(spotlightAmount(value)).toBe(0.5)
    );
  });

  test("with no spotlight, the surroundings are the theme's own", () => {
    const theme = (secondaryDark) => ({
      secondaryDark,
      colors: {
        secondary: secondaryDark ? "#303030" : "#e0e0e0",
        textLight: "#fafafacd",
        textDark: "#212121cd",
      },
    });
    [0, null, undefined].forEach((amount) => {
      expect(surroundings(theme(false), amount).dark).toBe(false);
      expect(surroundings(theme(true), amount).dark).toBe(true);
    });
    // Nothing is dimmed for a theme: the table takes the pool alone
    expect("dim" in surroundings(theme(false), 1)).toBe(false);
    // A dark theme's controls are light at every amount: the spotlight
    // only darkens what is under them
    for (let step = 1; step <= 20; step += 1) {
      expect(surroundings(theme(true), step / 20).dark).toBe(true);
    }
    // A light theme's change once, from dark to light, as the amount rises
    let flips = 0;
    let before = false;
    for (let step = 1; step <= 20; step += 1) {
      const { dark } = surroundings(theme(false), step / 20);
      if (dark !== before) flips += 1;
      before = dark;
    }
    expect(flips).toBe(1);
    expect(before).toBe(true);
  });
});

test.describe("the scene's lighting", () => {
  test("with no spotlight the lighting is as it was, and a fresh user has half", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]');
    await topView(page).enter3D();
    await expectFullQuality(page);
    // A fresh user: half (none here: helpers.js plainScene)
    expect(
      await page.evaluate(() => {
        const { ui } = window.app.$store.state;
        return [ui.board3DSpotlight, ui.defaults.board3DSpotlight, ui.themeID];
      })
    ).toEqual([0, 0.5, "classic"]);
    const state = await sceneState(page);
    expect(state.spotlight).toBe(0);
    // The lamps as they hung, and no pool: the scene's own values (the
    // constants every lighting test before this measured under)
    const defaults = await page.evaluate(async () => {
      const { lights } = await window.app.$scene3d();
      return {
        keyLamp: lights.KEY_LAMP,
        fillLamps: lights.FILL_LAMPS,
        ambient: lights.AMBIENT,
        shadowRadius: lights.SHADOW_RADIUS,
        lampSoftness: lights.LAMP_SOFTNESS,
      };
    });
    expect(defaults).toEqual({
      keyLamp: 8,
      fillLamps: 1,
      ambient: 0.7,
      shadowRadius: 4,
      lampSoftness: 1,
    });
    Object.entries({
      ...defaults,
      falloff: 0,
      skyLight: 0,
    }).forEach(([key, value]) =>
      expect(state.tuning[key], key).toBeCloseTo(value, 6)
    );
    // Every value of the light and shade is the constant it was before
    // there was a spotlight (scene-tuning.spec.js's TUNED as it stood then,
    // which the tuning panel copied 2026-11-25), and the pool's are new: no
    // pool (its floor 0.2 since 2026-12-09, and the one
    // floor there is now; with no pool it changes nothing)
    const INDOOR = {
      ambient: 0.7,
      environment: 0.3,
      keyLamp: 8,
      fillLamps: 1,
      lampSoftness: 1,
      shadowStrength: 1,
      shadowRadius: 4,
      contactStrength: 1,
      contactSpread: 0.04,
      contactFeather: 0.15,
      stackStrength: 1,
      stackReach: 0.03,
      stackFeather: 0.04,
      stackSoften: 10,
      stackFade: 0.5,
      edgeBand: 0.05,
      glassReflection: 2,
      glassShine: 1,
      reliefLight: 1,
      reliefElevation: 20,
      reliefAzimuth: 45,
      cavity: 0,
      sheenRoughness: 0.15,
      capBoardShade: 0,
      woodShade: 0.1,
      woodContrastMax: 2.5,
      skyLight: 0,
      skyFocus: 2,
      falloff: 0,
      falloffRadius: 1,
      falloffPower: 3,
      falloffFloor: 0.2,
    };
    expect(Object.keys(state.tuning).sort()).toEqual(
      Object.keys(INDOOR).sort()
    );
    Object.entries(INDOOR).forEach(([key, value]) =>
      expect(state.tuning[key], key).toBeCloseTo(value, 5)
    );
    // The uniforms the shaders read: no pool at all. With the amount 0 the
    // pool's factor, mix(1, x, 0), is 1 exactly for any finite x: nothing
    // is multiplied.
    expect(state.pool.fall[0]).toBe(0);
    expect(Object.keys(state.pool)).toEqual(["fall"]);
    expect(FALLOFF_FLOOR).toBe(0.2);
    const [amount, inverseRadius, power, floor] = state.pool.fall;
    [0, 1, 3, 40].forEach((r) => {
      const x =
        floor + (1 - floor) * Math.exp(-Math.pow(r * inverseRadius, power));
      expect(Number.isFinite(x)).toBe(true);
      expect(1 * (1 - amount) + x * amount).toBe(1);
    });
    // With no pool (falloff 0), nothing of the pool's shape reaches the
    // picture: the squares read the same whatever its radius, power and
    // floor are (the factor is 1 exactly)
    const coords = ["a1", "c1", "c3", "f6"];
    const before = await squaresShown(page, coords);
    await page.evaluate(() =>
      window.__vm.BoardScene.scene.setTuning({
        falloffRadius: 0.3,
        falloffPower: 1,
        falloffFloor: 0,
      })
    );
    await sceneAtRest(page);
    const shaped = await squaresShown(page, coords);
    coords.forEach((coord) =>
      shaped[coord].mean.forEach((level, c) =>
        expect(
          Math.abs(level - before[coord].mean[c]),
          `${coord} channel ${c} with the pool's shape changed and no pool`
        ).toBeLessThan(0.01)
      )
    );
    await page.evaluate(() => window.__vm.BoardScene.scene.setTuning({}));
    // The setting given 0 again changes nothing: nothing to draw
    await setUI(page, "board3DSpotlight", 0);
    expect(
      await page.evaluate(() => window.__vm.BoardScene.scene.stats().animating)
    ).toBe(false);
    expect((await sceneState(page)).spotlight).toBe(0);
  });

  // What Spot leaves of Indoor's light on a square (its luminance in linear
  // light over Indoor's), from above. Expected, from the pool's own curve
  // (0.2 + 0.8 × exp(−(r / half)³), r the square's middle from the board's;
  // the floor 0.1 until 2026-12-09, when Craig asked for more fill):
  // 6x6 c3 0.989, c1 0.633, a1 0.356; 3x3 b2 1, b1 0.795, a1 0.546.
  [
    {
      size: 6,
      centre: "c3",
      edge: "c1",
      corner: "a1",
      bounds: {
        centre: [0.96, 1.01],
        edge: [0.58, 0.69],
        corner: [0.3, 0.41],
      },
    },
    {
      size: 3,
      centre: "b2",
      edge: "b1",
      corner: "a1",
      bounds: { centre: [0.98, 1.01], edge: [0.73, 0.86], corner: [0.49, 0.6] },
    },
  ].forEach(({ size, centre, edge, corner, bounds }) =>
    test(`Spot: a pool of light over the middle of a ${size}x${size} board`, async ({
      page,
    }) => {
      await loadPTN(page, `[Size "${size}"]`);
      await topView(page).enter3D();
      await expectFullQuality(page);
      const coords = [centre, edge, corner];
      const indoor = await squaresShown(page, coords);
      await light(page, 1);
      expect((await sceneState(page)).spotlight).toBe(1);
      const spot = await squaresShown(page, coords);
      const left = Object.fromEntries(
        coords.map((coord) => [coord, spot[coord].lum / indoor[coord].lum])
      );
      const report = JSON.stringify(left);
      expect(left[centre], report).toBeGreaterThan(bounds.centre[0]);
      expect(left[centre], report).toBeLessThan(bounds.centre[1]);
      expect(left[edge], report).toBeGreaterThan(bounds.edge[0]);
      expect(left[edge], report).toBeLessThan(bounds.edge[1]);
      expect(left[corner], report).toBeGreaterThan(bounds.corner[0]);
      expect(left[corner], report).toBeLessThan(bounds.corner[1]);
      // The mid-edge square clearly darker than the centre, the corner
      // clearly darker than the mid-edge
      expect(left[edge], report).toBeLessThan(left[centre] - 0.15);
      expect(left[corner], report).toBeLessThan(left[edge] - 0.15);
    })
  );

  test("Spot: a piece dims with the square it stands on, however high", async ({
    page,
  }) => {
    // White's flat on a1, a stack of ten with white's flat on top on f6 (the
    // far corner), and a flat on c3 near the middle; buried pieces drawn
    // whole. What Spot leaves of each top's light is what it leaves of its
    // square's, measured on the bare board first.
    await setUI(page, "board3DBuried", "full");
    await loadPTN(page, '[Size "6"]');
    await topView(page).enter3D();
    await expectFullQuality(page);
    const coords = ["a1", "f6", "c3"];
    const bare = { indoor: await squaresShown(page, coords) };
    await light(page, 1);
    bare.spot = await squaresShown(page, coords);
    await light(page, 0);
    await loadPTN(
      page,
      '[Size "6"]\n[TPS "x5,2121212121/x6/x6/x2,1,x3/x6/1,x5 1 20"]'
    );
    await sceneAtRest(page);
    const tops = { indoor: {}, spot: {} };
    for (const coord of coords) {
      tops.indoor[coord] = await topShown(page, coord);
    }
    await light(page, 1);
    for (const coord of coords) {
      tops.spot[coord] = await topShown(page, coord);
    }
    const left = Object.fromEntries(
      coords.map((coord) => [
        coord,
        {
          square: bare.spot[coord].lum / bare.indoor[coord].lum,
          top: tops.spot[coord].lum / tops.indoor[coord].lum,
        },
      ])
    );
    const report = JSON.stringify(left);
    // (measured 2026-12-07 at the floor 0.1, GPU, square / top: a1 0.277 / 0.276, f6 0.277 /
    // 0.275 on a stack 1.9 squares high, c3 0.986 / 0.988)
    coords.forEach((coord) =>
      expect(
        Math.abs(left[coord].top - left[coord].square),
        `${coord}: ${report}`
      ).toBeLessThan(0.03)
    );
    // And the corner pieces are clearly dimmer than the one in the middle
    expect(left.a1.top, report).toBeLessThan(left.c3.top - 0.5);
    expect(left.f6.top, report).toBeLessThan(left.c3.top - 0.5);
  });

  test("half the spotlight: a corner square between none and all of it", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]');
    await topView(page).enter3D();
    await expectFullQuality(page);
    const coords = ["c3", "a1"];
    const none = await squaresShown(page, coords);
    await light(page, 0.5);
    const state = await sceneState(page);
    expect(state.spotlight).toBe(0.5);
    // The pool's amount is the setting's value
    expect(state.pool.fall[0]).toBe(0.5);
    expect(state.tuning.falloff).toBe(0.5);
    const half = await squaresShown(page, coords);
    await light(page, 1);
    const all = await squaresShown(page, coords);
    const left = {
      half: half.a1.lum / none.a1.lum,
      all: all.a1.lum / none.a1.lum,
      middle: half.c3.lum / none.c3.lum,
    };
    const report = JSON.stringify(left);
    // Half the pool leaves the corner half way between all its light and
    // what all the pool leaves (the pool's curve: 1 − 0.5 × (1 − 0.356) =
    // 0.678)
    expect(left.half, report).toBeGreaterThan(0.62);
    expect(left.half, report).toBeLessThan(0.74);
    expect(left.half, report).toBeGreaterThan(left.all + 0.2);
    expect(left.half, report).toBeLessThan(1 - 0.2);
    expect(Math.abs(left.half - (1 + left.all) / 2), report).toBeLessThan(0.03);
    // And the middle of the board as it was
    expect(left.middle, report).toBeGreaterThan(0.96);
    expect(left.middle, report).toBeLessThan(1.01);
  });

  test("drawn from none to all and back: the scene follows, and compiles nothing", async ({
    page,
  }) => {
    await loadPTN(
      page,
      '[Size "6"]\n[TPS "x6/x4,2S,x/x2,121C,x3/x,1,212,x3/x,2,x,1S,x2/1,x4,2C 1 10"]'
    );
    await topView(page).enter3D();
    await expectFullQuality(page);
    const before = await sceneState(page);
    const made = () =>
      page.evaluate(() => window.__vm.BoardScene.scene.stats().framePrograms);
    const madeBefore = await made();
    // The setting stepped through every value it has, as a hand on the
    // slider gives them, a frame each: the pool's amount as the scene has
    // it in that frame, and the corner square a1's pixel
    const draw = (values) =>
      page.evaluate(async (values) => {
        const { camera } = await window.app.$scene3d();
        const { scene, camera: cam } = window.__vm.BoardScene;
        const a1 = scene.snapshot().squares.find((q) => q.coord === "a1");
        const at = camera.project(cam, [a1.x - 0.3, 0, a1.z + 0.3]);
        const frames = [];
        for (const value of values) {
          await window.app.$store.dispatch("ui/SET_UI", [
            "board3DSpotlight",
            value,
          ]);
          await new Promise((resolve) => requestAnimationFrame(resolve));
          frames.push({
            value,
            falloff: scene.tuning().falloff,
            uniform: scene.stats().pool.fall[0],
            animating: scene.stats().animating,
            pixel: scene.readPixel(at[0], at[1]),
          });
        }
        return frames;
      }, values);
    const level = (frame) =>
      (frame.pixel[0] + frame.pixel[1] + frame.pixel[2]) / 3;
    const up = Array.from({ length: 20 }, (_, i) => (i + 1) / 20);
    const rising = await draw(up);
    rising.forEach(({ value, falloff, uniform, animating }) => {
      // In the very frame: nothing eased, nothing left running
      expect(falloff).toBe(value);
      expect(uniform).toBeCloseTo(value, 6);
      expect(animating).toBe(false);
    });
    // The corner darkens with it, a little at each step
    const levels = rising.map(level);
    expect(levels[levels.length - 1]).toBeLessThan(levels[0] - 30);
    levels.slice(1).forEach((value, i) => {
      expect(value).toBeLessThanOrEqual(levels[i] + 1);
      expect(levels[i] - value).toBeLessThan(25);
    });
    const falling = await draw([...up].reverse().slice(1).concat(0));
    expect(falling[falling.length - 1].falloff).toBe(0);
    await sceneAtRest(page);
    const after = await sceneState(page);
    // No program compiled, in a frame or out of one, the lamps the same
    // to three.js (it sets every lit program up again where that
    // changes), no shadow map made again
    expect(await made()).toBe(madeBefore);
    expect(after.programs).toBe(before.programs);
    expect(after.lightsState).toEqual(before.lightsState);
    expect(after.lamps).toEqual(before.lamps);
    // The light and shade as they were
    expect(after.tuning).toEqual(before.tuning);
  });
});

// The spotlight dims the table as it dims the board, on outward: a lit
// board in a dim room, the same pool whatever the theme. The controls the
// page floats over the table (the board's buttons, the move's chip's
// button, the analysis toolbar) are light or dark by the table as drawn
// under them (the store's ui/sceneSurround, utils/lighting.js
// surroundings): whichever of the theme's two inks reads better. What lies
// on the board's frame (the move number, the clocks) does not change.
test.describe("Spot's table, and what the page lays over it", () => {
  const BUTTON = ".board-toggles .board-prefs-btn";
  const ink = (page) =>
    page.evaluate(
      (selector) => getComputedStyle(document.querySelector(selector)).color,
      BUTTON
    );
  const surround = (page) =>
    page.evaluate(() => window.app.$store.getters["ui/sceneSurround"]);
  const setTheme = (page, id) =>
    page.evaluate((id) => window.app.$store.dispatch("ui/SET_THEME", id), id);
  // Left of a 6x6 board from above: the frame's outer edge is 3.3 from the
  // middle. The table well out from it.
  const TABLE_X = -5.05;
  // The middle of the squares, and the table out from the middle of the
  // board's left side, from above
  const shown = async (page) => {
    const [centre, table] = await patches3D(page, [
      { x: 0.5, y: 0, z: 0.5, half: 0.2 },
      { x: TABLE_X, y: 0, z: 0, half: 0.15 },
    ]);
    return { centre: luminance(centre.mean), table: luminance(table.mean) };
  };
  // The ink's light and dark colours for a theme, as the page has them
  const inks = (page) =>
    page.evaluate(() => {
      const probe = document.createElement("span");
      document.body.appendChild(probe);
      const of = (name) => {
        probe.style.color = `var(--q-color-${name})`;
        return getComputedStyle(probe).color;
      };
      const colors = { light: of("textLight"), dark: of("textDark") };
      probe.remove();
      return colors;
    });

  test("Zen: a dim table under Spot, and light buttons over it", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]');
    await setTheme(page, "zen");
    await topView(page).enter3D();
    // (zoomed out, so that the table past the frame is in the picture)
    await page.evaluate(() => {
      window.__vm.Board.zoom = 0.65;
    });
    await sceneAtRest(page);
    await expectFullQuality(page);
    const colors = await inks(page);
    const programs = (await sceneState(page)).programs;
    // Indoor: the theme's light table, and dark buttons
    const indoor = await shown(page);
    await expect.poll(() => ink(page)).toBe(colors.dark);
    expect(await surround(page)).toMatchObject({ dark: false });
    // Spot: each frame's button colour through the change
    const inked = await page.evaluate(async (selector) => {
      const button = document.querySelector(selector);
      const seen = [getComputedStyle(button).color];
      await window.app.$store.dispatch("ui/SET_UI", ["board3DSpotlight", 1]);
      const start = performance.now();
      await new Promise((resolve) => {
        const frame = () => {
          seen.push(getComputedStyle(button).color);
          if (performance.now() - start < 1200) {
            requestAnimationFrame(frame);
          } else {
            resolve();
          }
        };
        requestAnimationFrame(frame);
      });
      return seen;
    }, BUTTON);
    await sceneAtRest(page);
    const spot = await shown(page);
    const report = JSON.stringify({ indoor, spot });
    // The table beside the board: far below the board's middle, and far
    // below what it was (measured 2026-12-09, GPU, linear luminance: the
    // table 0.73 with no spotlight and about 0.21 at 1; the middle 0.59 under
    // both)
    expect(spot.table, report).toBeLessThan(spot.centre * 0.4);
    expect(spot.table, report).toBeLessThan(indoor.table * 0.3);
    expect(spot.centre, report).toBeGreaterThan(indoor.centre * 0.9);
    // The buttons are light now, by a fade: from the dark colour to the
    // light one through colours in between, not a jump
    expect(inked[0]).toBe(colors.dark);
    expect(inked[inked.length - 1]).toBe(colors.light);
    expect(await ink(page)).toBe(colors.light);
    const between = [...new Set(inked)].filter(
      (color) => color !== colors.dark && color !== colors.light
    );
    expect(between.length, JSON.stringify(inked)).toBeGreaterThanOrEqual(1);
    // By the table as drawn under them, which no theme dims further
    const drawn = await surround(page);
    expect(drawn.dark).toBe(true);
    expect("dim" in drawn).toBe(false);
    // No program compiled for any of it
    expect((await sceneState(page)).programs).toBe(programs);
    // Outside the 3D view the theme's own answer stands, whatever the
    // lighting chosen
    await setUI(page, "board3D", false);
    await expect.poll(() => ink(page)).toBe(colors.dark);
    expect(await surround(page)).toMatchObject({ dark: false });
  });

  // (2026-12-09, Craig: "Light themes with spotlight set to 1 are broken":
  // all outside the squares was dimmed further for a light theme, to a
  // hard edge at the squares'. "Why are we using a square spotlight for
  // light themes? It should be the same.") Everything takes the pool alone,
  // the table too: nothing steps anywhere, and the pool is round.
  test("a light theme under Spot: the frame, the panel and the unplayed pieces keep the pool's own light", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]');
    await setTheme(page, "zen");
    await topView(page).enter3D();
    // (zoomed out, so that the table past the frame is in the picture)
    await page.evaluate(() => {
      window.__vm.Board.zoom = 0.65;
    });
    await sceneAtRest(page);
    await expectFullQuality(page);
    // What the pool leaves `r` squares from the middle of a 6x6 board
    const pool = (x, z) =>
      FALLOFF_FLOOR +
      (1 - FALLOFF_FLOOR) * Math.exp(-Math.pow(Math.hypot(x, z) / 3, 3));
    // The frame beside the mid-edge square a3/a4, the panel beside f3/f4
    // (bare, short of its first piles), the table just off the frame's
    // outer edge, and the table well out; and the table as far from the
    // middle as that on the diagonal
    const places = {
      frame: { x: -3.15, y: 0, z: 0, half: 0.05 },
      panel: { x: 3.13, y: 0, z: 0, half: 0.05 },
      square: { x: -2.5, y: 0, z: 0.5, half: 0.2 },
      near: { x: -3.45, y: 0, z: 0, half: 0.05 },
      far: { x: TABLE_X, y: 0, z: 0, half: 0.15 },
      diagonal: {
        x: TABLE_X * Math.SQRT1_2,
        y: 0,
        z: TABLE_X * Math.SQRT1_2,
        half: 0.15,
      },
    };
    // The top of each of the dark player's piles of unplayed pieces
    const piles = await page.evaluate(async () => {
      const { dimensions } = await window.app.$scene3d();
      const tops = {};
      window.__vm.BoardScene.scene
        .snapshot()
        .pieces.filter((piece) => !piece.square && piece.color === 2)
        .forEach((piece) => {
          const key = `${piece.x.toFixed(2)},${piece.z.toFixed(2)}`;
          if (!tops[key] || piece.y > tops[key].y) tops[key] = piece;
        });
      return Object.values(tops).map(({ x, y, z }) => ({
        x,
        y: y + dimensions.FLAT_THICKNESS,
        z,
        half: 0.1,
      }));
    });
    expect(piles.length).toBeGreaterThanOrEqual(2);
    const read = async () => {
      const names = Object.keys(places);
      const patches = await patches3D(page, [
        ...names.map((name) => places[name]),
        ...piles,
      ]);
      const lum = patches.map(({ mean }) => luminance(mean));
      return {
        ...Object.fromEntries(names.map((name, i) => [name, lum[i]])),
        piles: lum.slice(names.length),
      };
    };
    const indoor = await read();
    await light(page, 1);
    const spot = await read();
    const left = Object.fromEntries(
      Object.keys(places).map((name) => [name, spot[name] / indoor[name]])
    );
    const report = JSON.stringify(left);
    // Each the pool's own value for its place (the frame 0.45, the panel
    // 0.46, the table 0.37 at the frame's edge and 0.21 well out): nothing
    // is dimmed further
    for (const name of Object.keys(places)) {
      const { x, z } = places[name];
      expect(
        Math.abs(left[name] - pool(x, z)),
        `${name}: ${report}`
      ).toBeLessThan(0.04);
    }
    // The dark player's unplayed pieces: their Indoor light times the
    // pool's value where each pile stands
    piles.forEach(({ x, z }, i) => {
      const kept = spot.piles[i] / indoor.piles[i];
      expect(
        Math.abs(kept - pool(x, z)),
        `pile at ${x.toFixed(2)}, ${z.toFixed(2)}: ${kept} against ${pool(
          x,
          z
        )}`
      ).toBeLessThan(0.04);
    });
    // The pool is round: the table as far from the middle beside an edge
    // and on the diagonal keeps the same share of its light (a pool that
    // followed the board's square would leave the diagonal place, 1.5
    // squares nearer the frame by that measure, lighter)
    expect(Math.abs(left.far - left.diagonal), report).toBeLessThan(0.02);
    expect(
      Math.abs(spot.far - spot.diagonal) / spot.far,
      JSON.stringify(spot)
    ).toBeLessThan(0.1);
  });

  test("a dark theme's buttons are the same under Spot and Indoor", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]');
    await setTheme(page, "stealth");
    await topView(page).enter3D();
    const colors = await inks(page);
    await expect.poll(() => ink(page)).toBe(colors.light);
    await light(page, 1);
    expect(await ink(page)).toBe(colors.light);
    expect(await surround(page)).toMatchObject({ dark: true });
  });

  // The controls the page floats over the table, by who reads the store
  // for its colour: the board's buttons, the current move's button and the
  // analysis toolbar's
  const OVERLAYS = {
    "board buttons": ".board-toggles .q-btn",
    "current move": ".board-move .q-btn",
    "analysis toolbar": ".toolbar-analysis-container .button-container .q-btn",
  };
  // What lies on the board's own frame: the move number and the clocks
  const ON_FRAME = [".move-number", ".game-time"];
  // Each of those drawn over the scene now: its colour as drawn at full
  // opacity ([r, g, b]; the analysis toolbar's idle icons are at 35%
  // opacity under every lighting, by design, and are judged by their colour
  // at 100%), and the mean colour of the scene's pixels behind its box.
  // One with a ground of its own (a chip, a disc) is not over the scene
  // and is left out.
  const overlaid = (page) =>
    page.evaluate((overlays) => {
      const vm = window.__vm.BoardScene;
      const canvas = vm.$el;
      const area = canvas.getBoundingClientRect();
      const ratio = canvas.width / area.width;
      vm.scene.readPixel(0, 0);
      const gl = vm.$el.getContext("webgl2");
      const numbers = (color) => color.match(/[\d.]+/g).map(Number);
      const behind = (box) => {
        const x0 = Math.max(0, Math.round((box.left - area.left) * ratio));
        const y0 = Math.max(0, Math.round((box.top - area.top) * ratio));
        const x1 = Math.min(
          gl.drawingBufferWidth,
          Math.round((box.right - area.left) * ratio)
        );
        const y1 = Math.min(
          gl.drawingBufferHeight,
          Math.round((box.bottom - area.top) * ratio)
        );
        const w = x1 - x0;
        const h = y1 - y0;
        if (w < 2 || h < 2) return null;
        const data = new Uint8Array(w * h * 4);
        gl.readPixels(
          x0,
          gl.drawingBufferHeight - y1,
          w,
          h,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          data
        );
        const sum = [0, 0, 0];
        for (let i = 0; i < data.length; i += 4) {
          sum[0] += data[i];
          sum[1] += data[i + 1];
          sum[2] += data[i + 2];
        }
        return sum.map((value) => value / (w * h));
      };
      const ownGround = (el, box) => {
        const x = (box.left + box.right) / 2;
        const y = (box.top + box.bottom) / 2;
        for (let at = el; at && at !== document.body; at = at.parentElement) {
          if (at.contains(canvas)) return false;
          const ground = numbers(getComputedStyle(at).backgroundColor);
          const within = at.getBoundingClientRect();
          if (
            (ground.length < 4 || ground[3] > 0.5) &&
            x >= within.left &&
            x <= within.right &&
            y >= within.top &&
            y <= within.bottom
          ) {
            return true;
          }
        }
        return false;
      };
      const out = [];
      Object.entries(overlays).forEach(([reader, selector]) => {
        document.querySelectorAll(selector).forEach((el) => {
          const box = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          if (!box.width || !box.height || style.visibility === "hidden") {
            return;
          }
          if (ownGround(el, box)) return;
          const ground = behind(box);
          if (!ground) return;
          out.push({
            reader,
            ink: numbers(style.color).slice(0, 3),
            ground,
            at: [Math.round(box.left), Math.round(box.top)],
          });
        });
      });
      return out;
    }, OVERLAYS);
  const contrast = (a, b) => {
    const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (high + 0.05) / (low + 0.05);
  };

  // The icons of those controls, and the filter each is drawn with
  const GLYPHS = [
    ".board-toggles",
    ".board-move",
    ".toolbar-analysis-container .button-container",
  ]
    .map((within) => `${within} .q-btn .q-icon`)
    .join(", ");
  const shadows = (page) =>
    page.evaluate(
      (selector) =>
        [...document.querySelectorAll(selector)].map(
          (el) => getComputedStyle(el).filter
        ),
      GLYPHS
    );
  // The colours of what lies on the board's frame, as drawn
  const onFrame = (page) =>
    page.evaluate(
      (selectors) =>
        selectors.map((selector) =>
          [...document.querySelectorAll(selector)].map((el) => {
            const { color, textShadow, backgroundColor, filter } =
              getComputedStyle(el);
            return { color, textShadow, backgroundColor, filter };
          })
        ),
      ON_FRAME
    );

  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 390, height: 844 },
  ]) {
    const named = `${viewport.width}x${viewport.height}`;
    // (Craig, 2026-12-09: the controls over the table take the better of
    // the theme's two inks, with no shadow; the move number and the clocks
    // do not change. This took the place of a contrast of 4.5 kept by
    // dimming a light theme's surroundings.)
    test(`every built-in theme from none to all of the spotlight, ${named}: each control over the table in the better ink, without a shadow; the move number and the clocks unchanged`, async ({
      page,
    }) => {
      test.setTimeout(1800000);
      await page.setViewportSize(viewport);
      await loadPTN(
        page,
        '[Size "6"]\n\n1. a1 {clock1:4:32} f6 {clock2:4:30}\n2. c3 {clock1:4:20} d4 {clock2:4:11}'
      );
      await setUI(page, "showPTN", false);
      await setUI(page, "showText", false);
      await setUI(page, "gameTimer", true);
      // On the 2D board the move number has the soft shadow it has always
      // had, in the theme's other ink (Classic: its dark background's)
      const flat = (await onFrame(page))[0];
      expect(flat.length).toBeGreaterThan(0);
      flat.forEach(({ textShadow }) =>
        expect(textShadow).toMatch(/^rgba?\([^)]+\) 0px [\d.]+px [\d.]+px$/)
      );
      await topView(page).enter3D();
      // (the tilt a fresh user has)
      await page.evaluate(() => {
        window.__vm.Board.boardRotation =
          window.app.$store.state.ui.defaults.boardRotation;
      });
      await sceneAtRest(page);
      const ids = await page.evaluate(() =>
        window.app.$store.getters["ui/themes"]
          .filter((theme) => theme.isBuiltIn)
          .map(({ id }) => id)
      );
      expect(ids.length).toBeGreaterThan(10);
      const rgb = (color) =>
        color
          .match(/[\d.]+/g)
          .slice(0, 3)
          .map(Number);
      const worse = [];
      const worst = {};
      const framed = {};
      for (const id of ids) {
        await setTheme(page, id);
        const colors = await inks(page);
        worst[id] = {};
        for (const amount of [0, 0.25, 0.5, 0.75, 1]) {
          await setUI(page, "board3DSpotlight", amount);
          const { dark } = await surround(page);
          await expect
            .poll(() => ink(page), { message: `${id} at ${amount}` })
            .toBe(dark ? colors.light : colors.dark);
          await sceneAtRest(page);
          const seen = await overlaid(page);
          // Every reader has something over the scene to judge
          expect(
            [...new Set(seen.map(({ reader }) => reader))].sort(),
            `${id} at ${amount}`
          ).toEqual(Object.keys(OVERLAYS).sort());
          // With no spotlight, the theme's own ink
          if (amount === 0) {
            expect(dark, id).toBe(
              await page.evaluate(() =>
                Boolean(window.app.$store.state.ui.theme.secondaryDark)
              )
            );
          }
          // (a) Each in the better of the theme's two inks against the
          // pixels behind it
          seen.forEach(({ reader, ink, ground, at }) => {
            const other = rgb(dark ? colors.dark : colors.light);
            const has = contrast(ink, ground);
            const could = contrast(other, ground);
            worst[id][amount] = Math.min(
              worst[id][amount] === undefined ? Infinity : worst[id][amount],
              has
            );
            // (with no spotlight the ink is the theme's own, as on the
            // 2D board, whatever the table: checked above)
            // (and at a theme's one switch point the two inks read alike:
            // the better by more than a tenth is what is held to, for every
            // theme at every amount, though only one needs it. Measured
            // 2026-12-09: Atlas at a half, the desktop, 2.80 against 3.00)
            if (amount > 0 && has < could * 0.9) {
              worse.push(
                `${id} at ${amount}, ${named}: ${reader} at ${at}, ${ink} over ${ground.map(
                  Math.round
                )}: ${has.toFixed(2)}, the other ink ${could.toFixed(2)}`
              );
            }
          });
          // (c) No shadow on any of the controls' icons
          const filters = await shadows(page);
          expect(filters.length, `${id} at ${amount}`).toBeGreaterThan(5);
          expect([...new Set(filters)], `${id} at ${amount}`).toEqual(["none"]);
          expect(
            await page.evaluate(() =>
              [...document.body.classList].filter((name) =>
                name.startsWith("overScene")
              )
            )
          ).toEqual([]);
          // (b) The move number and the clocks as with no spotlight
          const frame = await onFrame(page);
          frame.forEach((found, i) =>
            expect(found.length, `${id}: ${ON_FRAME[i]}`).toBeGreaterThan(0)
          );
          // (and over the 3D board the move number has no shadow, as the
          // coordinates on the 3D frame have none)
          frame[0].forEach(({ textShadow, filter }) => {
            expect(textShadow, `${id} at ${amount}`).toBe("none");
            expect(filter, `${id} at ${amount}`).toBe("none");
          });
          if (amount === 0) {
            framed[id] = frame;
          } else {
            expect(frame, `${id} at ${amount}`).toEqual(framed[id]);
          }
        }
      }
      // (for the report: the least contrast any control has, by theme and
      // amount; information, not a bar)
      console.log(
        `WORST ${named} ${JSON.stringify(
          Object.fromEntries(
            Object.entries(worst).map(([id, by]) => [
              id,
              [0, 0.25, 0.5, 0.75, 1].map((amount) =>
                Number(by[amount].toFixed(2))
              ),
            ])
          )
        )}`
      );
      expect(worse).toEqual([]);
      // Back on the 2D board, the move number's shadow as it was
      await setTheme(page, "classic");
      await setUI(page, "board3D", false);
      // (its colour and its shape; its size in pixels is the board's)
      const shape = (els) =>
        els.map((el) => el.textShadow.replace(/[\d.]+px/g, "px"));
      await expect
        .poll(async () => shape((await onFrame(page))[0]))
        .toEqual(shape(flat));
    });
  }

  test("Zen under Spot, the scene's context lost: the theme's dark buttons over the board that shows instead", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]');
    await setTheme(page, "zen");
    await topView(page).enter3D();
    await light(page, 1);
    const colors = await inks(page);
    await expect.poll(() => ink(page)).toBe(colors.light);
    expect(await surround(page)).toMatchObject({ dark: true });
    const lose = await page.evaluate(() => {
      const gl = window.__vm.BoardScene.$el.getContext("webgl2");
      window.__lose = gl.getExtension("WEBGL_lose_context");
      if (window.__lose) window.__lose.loseContext();
      return Boolean(window.__lose);
    });
    test.skip(!lose, "this browser can't lose a context on request");
    await expect
      .poll(() => page.evaluate(() => window.__vm.Board.sceneState))
      .toBe("lost");
    // The theme's own answer, for the light board drawn without the scene
    expect(await surround(page)).toMatchObject({ dark: false });
    await expect.poll(() => ink(page)).toBe(colors.dark);
    // A Quality chosen while it is lost changes nothing of that: no frame
    // is drawn at it yet
    const overlay = () =>
      page.evaluate(() => ({
        tier: window.app.$store.state.ui.tierDrawn,
        dark: window.app.$store.getters["ui/overSceneDark"],
      }));
    // (through the tier a test pins, which stands in for the setting)
    const pinned = await page.evaluate(() => {
      const was = window.__vm.BoardScene.pinnedQuality;
      window.__vm.BoardScene.pinnedQuality = "low";
      return was;
    });
    await expect
      .poll(() =>
        page.evaluate(() => window.__vm.BoardScene.qualityReadout.applied)
      )
      .toBe("low");
    expect(await overlay()).toEqual({ tier: null, dark: false });
    expect(await surround(page)).toMatchObject({ dark: false });
    expect(await ink(page)).toBe(colors.dark);
    // The scene back, at the other tier: light again only once it has
    // drawn a frame (never while the scene has not started)
    await page.evaluate(() => {
      window.__early = [];
      window.__watch = window.app.$store.watch(
        (state, getters) => getters["ui/overSceneDark"],
        (dark) => {
          if (dark && !window.__vm.BoardScene.started) {
            window.__early.push(window.__vm.Board.sceneState);
          }
        },
        { sync: true }
      );
      window.__unwatch = window.app.$store.watch(
        (state) => state.ui.tierDrawn,
        (tier) => {
          if (tier && !window.__vm.BoardScene.started) {
            window.__early.push(`tier ${tier}`);
          }
        },
        { sync: true }
      );
    });
    await page.evaluate(() => window.__lose.restoreContext());
    await expect
      .poll(() => page.evaluate(() => window.__vm.Board.sceneState), {
        timeout: 120000,
      })
      .toBe("ready");
    expect(await surround(page)).toMatchObject({ dark: true });
    await expect.poll(() => ink(page)).toBe(colors.light);
    expect((await overlay()).tier).toBe("low");
    expect(
      await page.evaluate(() => {
        window.__watch();
        window.__unwatch();
        return window.__early;
      })
    ).toEqual([]);
    await page.evaluate((pinned) => {
      window.__vm.BoardScene.pinnedQuality = pinned;
    }, pinned);
    await sceneAtRest(page);
  });

  test("Zen under Spot, back from 2D to the scene kept: nothing light before its first frame", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]');
    await setTheme(page, "zen");
    await topView(page).enter3D();
    await light(page, 1);
    const colors = await inks(page);
    await expect.poll(() => ink(page)).toBe(colors.light);
    // Out to 2D: the theme's own
    await setUI(page, "board3D", false);
    await expect.poll(() => ink(page)).toBe(colors.dark);
    expect(
      await page.evaluate(() => window.app.$store.state.ui.tierDrawn)
    ).toBe(null);
    // Back, to the same scene (kept, its context never lost), watching for
    // light controls or a tier drawn while it has not started
    const kept = await page.evaluate(() => {
      const vm = window.__vm.BoardScene;
      window.__kept = vm;
      window.__early = [];
      window.__watch = window.app.$store.watch(
        (state, getters) => getters["ui/overSceneDark"],
        (dark) => {
          if (dark && !vm.started) window.__early.push("light");
        },
        { sync: true }
      );
      window.__unwatch = window.app.$store.watch(
        (state) => state.ui.tierDrawn,
        (tier) => {
          if (tier && !vm.started) window.__early.push(`tier ${tier}`);
        },
        { sync: true }
      );
      return Boolean(vm.scene) && !vm.started;
    });
    expect(kept).toBe(true);
    await setUI(page, "board3D", true);
    await expect.poll(() => ink(page), { timeout: 30000 }).toBe(colors.light);
    expect(
      await page.evaluate(() => {
        window.__watch();
        window.__unwatch();
        const { BoardScene } = window.__vm;
        return {
          early: window.__early,
          same: BoardScene === window.__kept,
          started: BoardScene.started,
          dark: window.app.$store.getters["ui/overSceneDark"],
        };
      })
    ).toEqual({
      early: [],
      same: true,
      started: true,
      dark: true,
    });
  });

  test("Zen under Spot, the board turning: its squares keep their light to the corners", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]');
    await setTheme(page, "zen");
    await topView(page).enter3D();
    // (zoomed out, so that the turning board's corners stay in the picture)
    await page.evaluate(() => {
      window.__vm.Board.zoom = 0.65;
    });
    await light(page, 1);
    // Places on the squares, in the board's own frame: its corners' and
    // its edges' outermost, and the corner squares' middles
    const places = [];
    for (const x of [-2.8, 0, 2.8]) {
      for (const z of [-2.8, 0, 2.8]) {
        if (x || z) places.push([x, z]);
      }
    }
    for (const x of [-2.5, 2.5]) {
      for (const z of [-2.5, 2.5]) places.push([x, z]);
    }
    // Each place as shown, the board lying as it does now (held still
    // while it is read)
    const read = async () => {
      const lies = await page.evaluate(() => {
        const { scene } = window.__vm.BoardScene;
        scene.setTimeScale(0);
        const stats = scene.stats();
        return {
          ...scene.snapshot().bodyLies,
          turning: stats.turning,
          frames: stats.frames,
        };
      });
      const cos = Math.cos(lies.yaw);
      const sin = Math.sin(lies.yaw);
      const patches = await patches3D(
        page,
        places.map(([x, z]) => ({
          x: x * cos + z * sin,
          y: lies.lift,
          z: -x * sin + z * cos,
          half: 0.08,
        }))
      );
      return { ...lies, light: patches.map(({ mean }) => luminance(mean)) };
    };
    const rest = await read();
    expect(rest.yaw).toBe(0);
    // A turn, slowed, read again and again until it ends
    await page.evaluate(() => {
      window.__vm.BoardScene.scene.setTimeScale(0.12);
      return window.app.$store.dispatch("ui/ROTATE_LEFT");
    });
    const seen = [];
    for (let i = 0; i < 200; i++) {
      await page.waitForFunction(
        (frames) => {
          const stats = window.__vm.BoardScene.scene.stats();
          return !stats.turning || stats.frames >= frames + 3;
        },
        seen.length ? seen[seen.length - 1].frames : rest.frames,
        { timeout: 30000 }
      );
      const now = await read();
      if (!now.turning) break;
      seen.push(now);
      await page.evaluate(() =>
        window.__vm.BoardScene.scene.setTimeScale(0.12)
      );
    }
    await page.evaluate(() => {
      window.__vm.BoardScene.scene.setTimeScale(1);
      window.__vm.Board.zoom = 1;
    });
    await sceneAtRest(page);
    const turned = seen.filter(({ yaw }) => Math.abs(Math.sin(2 * yaw)) > 0.5);
    expect(
      turned.length,
      JSON.stringify(seen.map(({ yaw }) => yaw))
    ).toBeGreaterThanOrEqual(3);
    // No place on the squares below its resting light at any of them
    seen.forEach(({ yaw, light }) => {
      light.forEach((value, i) => {
        expect(
          value,
          `turned ${yaw.toFixed(2)}, place ${places[i]}: ${value} against ${
            rest.light[i]
          } at rest`
        ).toBeGreaterThanOrEqual(rest.light[i] * 0.9);
      });
    });
  });
});

test.describe("the Spotlight setting", () => {
  const route = (page, path) =>
    page.evaluate(async (path) => {
      await window.app.$router.push(path).catch(() => {});
    }, path);
  const stored = (page) =>
    page.evaluate(() => window.app.$store.state.ui.board3DSpotlight);

  test("is a slider in the 3D section, half by default, and carried by a backup", async ({
    page,
  }) => {
    const entry = await page.evaluate(() => {
      const { byId, SETTINGS } = window.app.$settingsRegistry;
      const spotlight = byId("ui:board3DSpotlight");
      const scene3d = SETTINGS.filter(
        (entry) => entry.section === "scene3d"
      ).map((entry) => entry.id);
      const view = (board3D, board25D) => ({ ui: { board3D, board25D } });
      return {
        label: spotlight.label,
        control: spotlight.control,
        min: spotlight.min,
        max: spotlight.max,
        step: spotlight.step,
        category: spotlight.category,
        section: spotlight.section,
        keywords: spotlight.keywords,
        disabledHint: spotlight.disabledHint,
        sync: spotlight.sync,
        default: window.app.$store.state.ui.defaults.board3DSpotlight,
        // (between Disorder and Quality, where Lighting was)
        after: scene3d[scene3d.indexOf("ui:board3DSpotlight") - 1],
        before: scene3d[scene3d.indexOf("ui:board3DSpotlight") + 1],
        in2D: spotlight.disabledWhen(view(false, false)),
        in25D: spotlight.disabledWhen(view(true, true)),
        in3D: spotlight.disabledWhen(view(true, false)),
      };
    });
    expect(entry).toMatchObject({
      label: "Spotlight",
      control: "slider",
      min: 0,
      max: 1,
      step: 0.05,
      category: "board",
      section: "scene3d",
      disabledHint: "settings.requires3D",
      sync: "always",
      default: 0.5,
      after: "ui:board3DStacking",
      before: "ui:board3DQuality",
      in2D: true,
      in25D: true,
      in3D: false,
    });
    ["vignette", "lighting", "lamp", "spot"].forEach((keyword) =>
      expect(entry.keywords).toContain(keyword)
    );
  });

  test("its slider in Settings, taken from none to all, moves the store and the scene", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]');
    await topView(page).enter3D();
    const made = () =>
      page.evaluate(() => window.__vm.BoardScene.scene.stats().framePrograms);
    const madeBefore = await made();
    const programs = (await sceneState(page)).programs;
    await route(page, "/settings/board/scene3d");
    const row = page.locator('[data-setting="ui:board3DSpotlight"]');
    await expect(row).toBeVisible();
    await expect(row).toContainText("Spotlight");
    const slider = row.locator(".q-slider");
    await expect(slider).toHaveAttribute("aria-valuenow", "0");
    await expect(slider).toHaveAttribute("aria-valuemin", "0");
    await expect(slider).toHaveAttribute("aria-valuemax", "1");
    // The whole of its travel by the keyboard, a step (0.05) a press: the
    // store's and the scene's at each
    const track = row.locator(".q-slider__track-container");
    await track.focus();
    await expect(track).toBeFocused();
    for (let step = 1; step <= 20; step += 1) {
      await page.keyboard.press("ArrowRight");
      await expect.poll(() => stored(page)).toBeCloseTo(step / 20, 6);
      await expect
        .poll(() =>
          page.evaluate(() => window.__vm.BoardScene.scene.tuning().falloff)
        )
        .toBeCloseTo(step / 20, 6);
    }
    expect(await stored(page)).toBe(1);
    await sceneAtRest(page);
    expect((await sceneState(page)).spotlight).toBe(1);
    // No program compiled across the whole of it
    expect(await made()).toBe(madeBefore);
    expect((await sceneState(page)).programs).toBe(programs);
    // Outside the 3D view it is off, with its neighbours' hint
    await setUI(page, "board3D", false);
    await expect(slider).toHaveAttribute("aria-disabled", "true");
    await expect(row).toContainText("Requires the 3D View");
  });

  test("is kept across a reload, and nonsense stored is the default", async ({
    page,
  }) => {
    try {
      await setUI(page, "board3DSpotlight", 0.35);
      await openApp(page, { timeout: 120000 });
      expect(await stored(page)).toBe(0.35);
      // Stored as something that is no amount, or one out of range
      for (const [value, amount] of [
        ["__q_strn|disco", 0.5],
        ["__q_numb|7", 1],
        ["__q_numb|-2", 0],
      ]) {
        await page.evaluate(
          (value) => localStorage.setItem("board3DSpotlight", value),
          value
        );
        await openApp(page, { timeout: 120000 });
        expect(await stored(page), value).toBe(amount);
      }
    } finally {
      await setUI(page, "board3DSpotlight", 0);
    }
  });
});
