// @ts-check
// Spotlight (ui.board3DSpotlight, utils/lighting.js): how much the 3D
// board's lamps are gathered into a pool of light that falls off toward the
// board's edges (scene3d/lights.js FALLOFF). 0 is the lighting as it was
// before there was one ("Indoor" in what follows); 1 is a lit board in a
// dim room ("Spot"). The scene follows the setting directly, and no value
// compiles anything. What the page lays over the scene stays readable at
// every value.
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
  OVERLAY_CONTRAST,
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
  test("is a number from 0 to 1, and anything else none", () => {
    expect(spotlightAmount(0)).toBe(0);
    expect(spotlightAmount(0.35)).toBe(0.35);
    expect(spotlightAmount(1)).toBe(1);
    expect(spotlightAmount(7)).toBe(1);
    expect(spotlightAmount(-1)).toBe(0);
    ["spot", "theme", null, undefined, NaN, Infinity, {}, true].forEach(
      (value) => expect(spotlightAmount(value)).toBe(0)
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
      expect(surroundings(theme(false), amount)).toMatchObject({
        dark: false,
        dim: 1,
      });
      expect(surroundings(theme(true), amount)).toMatchObject({
        dark: true,
        dim: 1,
      });
    });
    // A dark theme's things are light at every amount, and nothing is
    // dimmed for them: the spotlight only darkens what is under them
    for (let step = 1; step <= 20; step += 1) {
      expect(surroundings(theme(true), step / 20)).toMatchObject({
        dark: true,
        dim: 1,
      });
    }
    // A light theme's change once, from dark to light, as the amount
    // rises; the surroundings are dimmed only where they are light
    let flips = 0;
    let before = false;
    for (let step = 1; step <= 20; step += 1) {
      const { dark, dim } = surroundings(theme(false), step / 20);
      if (dark !== before) flips += 1;
      before = dark;
      if (!dark) expect(dim).toBe(1);
    }
    expect(flips).toBe(1);
    expect(before).toBe(true);
  });
});

test.describe("the scene's lighting", () => {
  test("with no spotlight the lighting is as it was, and a fresh user's", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]');
    await topView(page).enter3D();
    await expectFullQuality(page);
    // A fresh user: no spotlight
    expect(
      await page.evaluate(() => {
        const { ui } = window.app.$store.state;
        return [ui.board3DSpotlight, ui.defaults.board3DSpotlight, ui.themeID];
      })
    ).toEqual([0, 0, "classic"]);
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
    // pool (its floor 0.2, the Spot preset's since 2026-12-09, and the one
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
      falloffTable: 1,
    };
    expect(Object.keys(state.tuning).sort()).toEqual(
      Object.keys(INDOOR).sort()
    );
    Object.entries(INDOOR).forEach(([key, value]) =>
      expect(state.tuning[key], key).toBeCloseTo(value, 5)
    );
    // The uniforms the shaders read: no pool at all, the table dimmed no
    // further. With the amount 0 the pool's factor, mix(1, x, 0), is 1
    // exactly for any finite x, and the surroundings' own, 1 − out × (1 −
    // 1), is 1 exactly: nothing is multiplied.
    expect(state.pool.fall[0]).toBe(0);
    expect(state.pool.table).toEqual([1, 1]);
    expect(FALLOFF_FLOOR).toBe(0.2);
    const [amount, inverseRadius, power, floor] = state.pool.fall;
    const dim = state.pool.table[1];
    [0, 1, 3, 40].forEach((r) => {
      const x =
        floor + (1 - floor) * Math.exp(-Math.pow(r * inverseRadius, power));
      expect(Number.isFinite(x)).toBe(true);
      [0, 0.5, 1].forEach((out) =>
        expect((1 * (1 - amount) + x * amount) * (1 - out * (1 - dim))).toBe(1)
      );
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
        falloffTable: 1,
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
      // In the very frame: nothing eased, nothing left running (a dark
      // theme: its surroundings are dimmed no further at any value)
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

// The spotlight's amount is shown at once. What is eased is the further
// dimming of a light theme's surroundings, which steps where what the page
// lays over the scene changes from dark to light: over the scene's own
// time, and only where the board animates, as every other eased change.
test.describe("a light theme's surroundings, as its overlays change", () => {
  const setTheme = (page, id) =>
    page.evaluate((id) => window.app.$store.dispatch("ui/SET_THEME", id), id);
  // The amounts either side of where Zen's overlays change
  const flip = () => {
    let dark = 0;
    while (dark < 20 && !surroundings(ZEN, (dark + 1) / 20).dark) dark += 1;
    return { below: dark / 20, above: (dark + 1) / 20 };
  };
  // (Zen's colours as the page has them: read once)
  let ZEN = null;
  test.beforeEach(async ({ page }) => {
    await loadPTN(page, '[Size "6"]');
    await setTheme(page, "zen");
    await topView(page).enter3D();
    // (zoomed out, so that the table past the band is in the picture)
    await page.evaluate(() => {
      window.__vm.Board.zoom = 0.65;
    });
    await sceneAtRest(page);
    ZEN = await page.evaluate(() =>
      JSON.parse(JSON.stringify(window.app.$store.state.ui.theme))
    );
  });

  test("with the board's animation off, they are dimmed at once", async ({
    page,
  }) => {
    await setUI(page, "animateBoard", false);
    const applied = await page.evaluate(async () => {
      const { scene } = window.__vm.BoardScene;
      await window.app.$store.dispatch("ui/SET_UI", ["board3DSpotlight", 1]);
      await window.app.$nextTick();
      return {
        animating: scene.stats().animating,
        falloff: scene.tuning().falloff,
        spotlight: scene.spotlight(),
        dim: scene.tableDim(),
        wanted: window.app.$store.getters["ui/sceneSurround"].dim,
      };
    });
    expect(applied.wanted).toBeLessThan(1);
    expect(applied).toEqual({
      animating: false,
      falloff: 1,
      spotlight: 1,
      dim: applied.wanted,
      wanted: applied.wanted,
    });
  });

  test("they ease darker, and lighter again, never by much in a frame", async ({
    page,
  }) => {
    const { below, above } = flip();
    expect(below).toBeGreaterThan(0);
    expect(above).toBeLessThan(1);
    expect(surroundings(ZEN, below)).toMatchObject({ dark: false, dim: 1 });
    const stepped = surroundings(ZEN, above);
    expect(stepped.dark).toBe(true);
    expect(stepped.dim).toBeLessThan(1);
    await setUI(page, "board3DSpotlight", below);
    await sceneAtRest(page);
    const programs = (await sceneState(page)).programs;
    // Each frame of the step across, the scene's clock slowed to a
    // quarter: the pool's amount, the surroundings' dimming as drawn, and
    // the table's pixel out from the frame (past where the dimming comes in)
    const cross = (amount) =>
      page.evaluate(async (amount) => {
        const { camera } = await window.app.$scene3d();
        const { scene, camera: cam } = window.__vm.BoardScene;
        const at = camera.project(cam, [-5.05, 0, 0]);
        scene.setTimeScale(0.25);
        await window.app.$store.dispatch("ui/SET_UI", [
          "board3DSpotlight",
          amount,
        ]);
        const frames = [];
        await new Promise((resolve) => {
          const frame = () => {
            const animating = scene.stats().animating;
            frames.push({
              falloff: scene.tuning().falloff,
              dim: scene.tableDim(),
              pixel: scene.readPixel(at[0], at[1]),
            });
            if (animating) {
              requestAnimationFrame(frame);
            } else {
              resolve();
            }
          };
          requestAnimationFrame(frame);
        });
        scene.setTimeScale(1);
        return frames;
      }, amount);
    const level = (frame) =>
      (frame.pixel[0] + frame.pixel[1] + frame.pixel[2]) / 3;
    const darker = await cross(above);
    expect(darker.length).toBeGreaterThan(20);
    // The amount is the setting's from the first frame
    darker.forEach(({ falloff }) => expect(falloff).toBe(above));
    expect(darker[0].dim).toBeGreaterThan(stepped.dim + 0.2);
    expect(darker[darker.length - 1].dim).toBe(stepped.dim);
    darker.slice(1).forEach((frame, i) => {
      expect(frame.dim).toBeLessThanOrEqual(darker[i].dim);
      expect(darker[i].dim - frame.dim).toBeLessThan(0.25);
      // (the table's pixel with it: darker or the same, never a jump)
      expect(level(frame)).toBeLessThanOrEqual(level(darker[i]) + 1);
      expect(level(darker[i]) - level(frame)).toBeLessThan(25);
    });
    expect(
      darker.filter(({ dim }) => dim > stepped.dim + 0.03 && dim < 0.97).length
    ).toBeGreaterThan(10);
    // And back across
    const lighter = await cross(below);
    expect(lighter.length).toBeGreaterThan(20);
    expect(lighter[lighter.length - 1].dim).toBe(1);
    lighter.slice(1).forEach((frame, i) => {
      expect(frame.dim).toBeGreaterThanOrEqual(lighter[i].dim);
      expect(frame.dim - lighter[i].dim).toBeLessThan(0.25);
    });
    expect((await sceneState(page)).programs).toBe(programs);
  });
});

// (fix round 1) Spot dims the table as it dims the board, on outward: a lit
// board in a dim room, whatever the theme. What the page lays over the
// scene (the board's buttons, the move's chip's button, the analysis
// toolbar, the move number, the clocks) is light or dark by the table as
// drawn under it, not by the theme's own background: the store's
// ui/sceneSurround (utils/lighting.js surroundings), which also says how
// much further the table is dimmed where light things would otherwise lack
// contrast against it.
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
  // middle, and the table's further dimming comes in over 1.5 squares from
  // there (lights.js TABLE_BAND). The table past that.
  const TABLE_X = -5.05;
  // The middle of the squares, and the table out from the middle of the
  // board's left side (past where its further dimming comes in), from above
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
    // (zoomed out, so that the table past the band is in the picture)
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
    expect(await surround(page)).toMatchObject({ dark: false, dim: 1 });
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
    // table 0.73 under Indoor and 0.095 under Spot; the middle 0.59 under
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
    // Zen's table is dimmed further than the pool alone, for the light
    // buttons' contrast, and the scene draws it so
    const { dark, dim } = await surround(page);
    expect(dark).toBe(true);
    expect(dim).toBeLessThan(1);
    expect(
      await page.evaluate(() => window.__vm.BoardScene.scene.tableDim())
    ).toBe(dim);
    // No program compiled for any of it
    expect((await sceneState(page)).programs).toBe(programs);
    // Outside the 3D view the theme's own answer stands, whatever the
    // lighting chosen
    await setUI(page, "board3D", false);
    await expect.poll(() => ink(page)).toBe(colors.dark);
    expect(await surround(page)).toMatchObject({ dark: false, dim: 1 });
  });

  // (2026-12-09, Craig: "Light themes with spotlight set to 1 are broken":
  // all outside the squares was dimmed with the table, to a hard edge at
  // the squares'.) The frame, the panel and the unplayed pieces take the
  // pool alone, as the squares beside them do; only the table is dimmed
  // further, from the frame's outer edge outward.
  test("a light theme under Spot: the frame, the panel and the unplayed pieces keep the pool's own light", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]');
    await setTheme(page, "zen");
    await topView(page).enter3D();
    // (zoomed out, so that the table past the band is in the picture)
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
    // outer edge, and the table past where its dimming has come in
    const places = {
      frame: { x: -3.15, y: 0, z: 0, half: 0.05 },
      panel: { x: 3.13, y: 0, z: 0, half: 0.05 },
      square: { x: -2.5, y: 0, z: 0.5, half: 0.2 },
      near: { x: -3.45, y: 0, z: 0, half: 0.05 },
      far: { x: TABLE_X, y: 0, z: 0, half: 0.15 },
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
    const { dim } = await surround(page);
    expect(dim).toBeLessThan(0.6);
    const spot = await read();
    const left = Object.fromEntries(
      Object.keys(places).map((name) => [name, spot[name] / indoor[name]])
    );
    const report = JSON.stringify({ left, dim });
    // The frame and the panel: the pool's own value for their place (0.45
    // and 0.46), none of the table's further dimming (which would leave
    // 0.19 of their light)
    for (const name of ["frame", "panel", "square"]) {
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
    // The table: hardly dimmed further at the frame's outer edge (no line
    // there), and all of its further dimming past the band
    expect(left.near, report).toBeGreaterThan(
      pool(places.near.x, 0) * (1 - 0.15 * (1 - dim))
    );
    expect(left.near, report).toBeLessThan(pool(places.near.x, 0) + 0.04);
    expect(
      Math.abs(left.far - pool(places.far.x, 0) * dim),
      report
    ).toBeLessThan(0.03);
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
    expect(await surround(page)).toMatchObject({ dark: true, dim: 1 });
  });

  // What the page lays over the scene, by who reads the store for its
  // colour: the board's buttons, the current move's button, the analysis
  // toolbar's, the move number and the clocks
  const OVERLAYS = {
    "board buttons": ".board-toggles .q-btn",
    "current move": ".board-move .q-btn",
    "analysis toolbar": ".toolbar-analysis-container .button-container .q-btn",
    "move number": ".move-number",
    clocks: ".game-time",
  };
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

  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 390, height: 844 },
  ]) {
    const named = `${viewport.width}x${viewport.height}`;
    test(`every built-in theme at a quarter, half, three quarters and all of the spotlight, ${named}: all that lies over the scene reads against the pixels behind it`, async ({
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
      await setUI(page, "board3DSpotlight", 1);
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
      const dimmed = {};
      const failures = [];
      const lower = {};
      const under = [];
      for (const amount of [1, 0.75, 0.5, 0.25]) {
        await setUI(page, "board3DSpotlight", amount);
        dimmed[amount] = [];
        for (const id of ids) {
          await setTheme(page, id);
          const { dark, dim } = await surround(page);
          if (dim < 1) dimmed[amount].push([id, dim]);
          // The bar: OVERLAY_CONTRAST. A dark theme whose own light text
          // has less than that against its own background before any
          // spotlight (Fresh: 2.7) is held to its own, short of all the
          // spotlight: the spotlight only darkens what is under it, and
          // dimming its surroundings further at the first step of the
          // slider would be a jump.
          // (the text's colour at full opacity, as the overlays are judged)
          const own = await page.evaluate(() => {
            const { secondaryDark, colors } = window.app.$store.state.ui.theme;
            const rgb = (hex) =>
              [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
            return {
              secondaryDark,
              contrast: [rgb(colors.textLight), rgb(colors.secondary)],
            };
          });
          const bar =
            own.secondaryDark && amount < 1
              ? Math.min(OVERLAY_CONTRAST, contrast(...own.contrast))
              : OVERLAY_CONTRAST;
          if (bar < OVERLAY_CONTRAST) lower[id] = bar;
          const colors = await inks(page);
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
          seen.forEach(({ reader, ink, ground, at }) => {
            const value = contrast(ink, ground);
            if (value < OVERLAY_CONTRAST) {
              under.push(`${id} at ${amount}: ${value.toFixed(2)}`);
            }
            if (value < bar) {
              failures.push(
                `${id} at ${amount}, ${named}: ${reader} at ${at}, ${ink} over ${ground.map(
                  Math.round
                )}: ${value.toFixed(2)}`
              );
            }
          });
        }
      }
      expect(failures).toEqual([]);
      console.log(
        `AUDIT ${named} lower bars ${JSON.stringify(
          lower
        )} under ${OVERLAY_CONTRAST}: ${JSON.stringify(
          under
        )} dimmed ${JSON.stringify(dimmed)}`
      );
      // The themes whose surroundings are dimmed further than the pool,
      // with all of the spotlight
      expect(dimmed[1]).toEqual([
        ["aer", 0.44],
        ["atlas", 0.78],
        ["paper", 0.3],
        ["zen", 0.42],
      ]);
    });
  }

  // The glyphs of the buttons laid over the scene (those without a ground
  // of their own: the flat ones, and the analysis source's with its
  // visuals off)
  const GLYPHS = [
    ".board-toggles",
    ".board-move",
    ".toolbar-analysis-container .button-container",
  ]
    .flatMap((within) => [
      `${within} .q-btn--flat .q-icon`,
      `${within} .q-btn.dimmed-btn .q-icon`,
    ])
    .join(", ");
  // Each of those as the page shows it now: the contrast of its colour (at
  // full opacity, as OVERLAYS' are judged) against the mean of the pixels
  // immediately around its glyph, within 2 px of it, where its shadow is.
  // From three pictures of the page: as it is, with the glyphs' shadows
  // off, and with the glyphs hidden (the glyph is where the last two
  // differ).
  const ringed = async (page) => {
    const styled = (css) =>
      page.evaluate((css) => {
        let el = document.getElementById("zz-glyphs");
        if (!el) {
          el = document.createElement("style");
          el.id = "zz-glyphs";
          document.head.appendChild(el);
        }
        el.textContent = css;
      }, css);
    const shot = async () => (await page.screenshot()).toString("base64");
    await styled(`${GLYPHS} { transition: none !important; }`);
    const shown = await shot();
    await styled(
      `${GLYPHS} { transition: none !important; filter: none !important; }`
    );
    const bare = await shot();
    await styled(
      `${GLYPHS} { transition: none !important; visibility: hidden !important; }`
    );
    const hidden = await shot();
    await styled("");
    return page.evaluate(
      async ({ shots, selector }) => {
        const load = async (data) => {
          const blob = await (
            await fetch(`data:image/png;base64,${data}`)
          ).blob();
          const bitmap = await createImageBitmap(blob);
          const canvas = document.createElement("canvas");
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          const context = canvas.getContext("2d");
          context.drawImage(bitmap, 0, 0);
          return context.getImageData(0, 0, canvas.width, canvas.height);
        };
        const [shown, bare, hidden] = await Promise.all(shots.map(load));
        const { width, height } = shown;
        const linear = (level) => {
          const c = level / 255;
          return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        };
        const luminance = ([r, g, b]) =>
          0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
        const out = [];
        document.querySelectorAll(selector).forEach((el) => {
          const box = el.getBoundingClientRect();
          if (!box.width || !box.height) return;
          const x0 = Math.max(0, Math.floor(box.left) - 4);
          const y0 = Math.max(0, Math.floor(box.top) - 4);
          const w = Math.min(width - x0, Math.ceil(box.width) + 8);
          const h = Math.min(height - y0, Math.ceil(box.height) + 8);
          const at = (image, x, y) => {
            const i = ((y0 + y) * width + x0 + x) * 4;
            return [image.data[i], image.data[i + 1], image.data[i + 2]];
          };
          const glyph = new Uint8Array(w * h);
          for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
              const a = at(bare, x, y);
              const b = at(hidden, x, y);
              if (
                Math.max(...a.map((value, k) => Math.abs(value - b[k]))) > 6
              ) {
                glyph[y * w + x] = 1;
              }
            }
          }
          const near = (x, y) => {
            for (let j = -2; j <= 2; j++) {
              for (let i = -2; i <= 2; i++) {
                const xx = x + i;
                const yy = y + j;
                if (
                  xx >= 0 &&
                  yy >= 0 &&
                  xx < w &&
                  yy < h &&
                  glyph[yy * w + xx]
                ) {
                  return true;
                }
              }
            }
            return false;
          };
          const sum = [0, 0, 0];
          let count = 0;
          for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
              if (glyph[y * w + x] || !near(x, y)) continue;
              at(shown, x, y).forEach((value, k) => (sum[k] += value));
              count++;
            }
          }
          if (!count) return;
          const ink = getComputedStyle(el)
            .color.match(/[\d.]+/g)
            .map(Number)
            .slice(0, 3);
          const ring = sum.map((value) => value / count);
          const [low, high] = [luminance(ink), luminance(ring)].sort(
            (a, b) => a - b
          );
          out.push({
            icon: el.className.replace("q-icon mdi ", ""),
            source: Boolean(el.closest(".bot-selector-toggle")),
            contrast: (high + 0.05) / (low + 0.05),
            ring: ring.map(Math.round),
          });
        });
        return out;
      },
      { shots: [shown, bare, hidden], selector: GLYPHS }
    );
  };
  const shadows = (page) =>
    page.evaluate(
      (selector) =>
        [...document.querySelectorAll(selector)].map(
          (el) => getComputedStyle(el).filter
        ),
      GLYPHS
    );

  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 390, height: 844 },
  ]) {
    const named = `${viewport.width}x${viewport.height}`;
    test(`Zen under Spot, zoomed in, ${named}: each light button reads against what is about its glyph, by a shadow Indoor has none of`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. c3 d4');
      await setUI(page, "showPTN", false);
      await setUI(page, "showText", false);
      // (the analysis visuals off: its source's button has no disc then)
      for (const key of ["showAnalysisBoard", "showEval"]) {
        await setUI(page, key, false);
      }
      await page.evaluate(() =>
        window.app.$store.dispatch("analysis/SET", ["showEvalMarks", false])
      );
      await setTheme(page, "zen");
      await topView(page).enter3D();
      // Indoor: dark buttons, no shadow, no class for one
      const colors = await inks(page);
      await expect.poll(() => ink(page)).toBe(colors.dark);
      const plain = await shadows(page);
      expect(plain.length).toBeGreaterThan(5);
      expect([...new Set(plain)]).toEqual(["none"]);
      await light(page, 1);
      await expect.poll(() => ink(page)).toBe(colors.light);
      expect(
        (await shadows(page)).filter((filter) => filter === "none")
      ).toEqual([]);
      // The closest zoom: the lit squares under every button
      await page.evaluate(() => {
        window.__vm.Board.zoom = 3;
      });
      for (const view of ["from above", "tilted"]) {
        if (view === "tilted") {
          await page.evaluate(() => {
            window.__vm.Board.boardRotation =
              window.app.$store.state.ui.defaults.boardRotation;
          });
        }
        await sceneAtRest(page);
        await page.mouse.move(viewport.width / 2, viewport.height / 2);
        const seen = await ringed(page);
        expect(seen.length, view).toBeGreaterThan(5);
        expect(seen.filter(({ source }) => source).length, view).toBe(1);
        // (measured 2026-12-09, GPU: from 3.16, the phone from above, to
        // 3.9 at the least; without the shadow 1.79 to 2.19)
        seen.forEach(({ icon, contrast, ring }) => {
          expect(
            contrast,
            `${named}, ${view}: ${icon} against ${ring}`
          ).toBeGreaterThanOrEqual(3);
        });
      }
      // Back under Indoor: none again, and none over the 2D board
      await light(page, 0);
      await expect
        .poll(async () => [...new Set(await shadows(page))])
        .toEqual(["none"]);
      expect(
        await page.evaluate(() =>
          document.body.classList.contains("overSceneShade")
        )
      ).toBe(false);
      await page.evaluate(() => {
        window.__vm.Board.zoom = 1;
      });
    });
  }

  test("a dark theme's buttons have no shadow under Spot", async ({ page }) => {
    await loadPTN(page, '[Size "6"]');
    await setTheme(page, "stealth");
    await topView(page).enter3D();
    await light(page, 1);
    expect([...new Set(await shadows(page))]).toEqual(["none"]);
  });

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
    expect(await surround(page)).toMatchObject({ dark: false, dim: 1 });
    await expect.poll(() => ink(page)).toBe(colors.dark);
    expect(
      await page.evaluate(() =>
        document.body.classList.contains("overSceneDark")
      )
    ).toBe(false);
    expect(
      await page.evaluate(() =>
        document.body.classList.contains("overSceneShade")
      )
    ).toBe(false);
    // A Quality chosen while it is lost changes nothing of that: no frame
    // is drawn at it yet
    const overlay = () =>
      page.evaluate(() => ({
        tier: window.app.$store.state.ui.tierDrawn,
        classes: [...document.body.classList].filter((name) =>
          name.startsWith("overScene")
        ),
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
    expect(await overlay()).toEqual({ tier: null, classes: [] });
    expect(await surround(page)).toMatchObject({ dark: false, dim: 1 });
    expect(await ink(page)).toBe(colors.dark);
    // The scene back, at the other tier: light again only once it has
    // drawn a frame (never while the scene has not started)
    await page.evaluate(() => {
      window.__early = [];
      const check = () => {
        if (
          document.body.classList.contains("overSceneDark") &&
          !window.__vm.BoardScene.started
        ) {
          window.__early.push(window.__vm.Board.sceneState);
        }
      };
      window.__watch = new MutationObserver(check);
      window.__watch.observe(document.body, {
        attributes: true,
        attributeFilter: ["class"],
      });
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
        window.__watch.disconnect();
        window.__unwatch();
        return window.__early;
      })
    ).toEqual([]);
    await page.evaluate((pinned) => {
      window.__vm.BoardScene.pinnedQuality = pinned;
    }, pinned);
    await sceneAtRest(page);
  });

  test("Zen under Spot, back from 2D to the scene kept: nothing light, and no shadow, before its first frame", async ({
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
    // a light class, a shadow or a tier drawn while it has not started
    const kept = await page.evaluate((selector) => {
      const vm = window.__vm.BoardScene;
      window.__kept = vm;
      window.__early = [];
      const check = () => {
        if (vm.started) return;
        const classes = [...document.body.classList].filter((name) =>
          name.startsWith("overScene")
        );
        const filter = getComputedStyle(
          document.querySelector(`${selector} .q-icon`)
        ).filter;
        if (classes.length || filter !== "none") {
          window.__early.push([...classes, filter]);
        }
      };
      window.__watch = new MutationObserver(check);
      window.__watch.observe(document.body, {
        attributes: true,
        attributeFilter: ["class"],
      });
      window.__unwatch = window.app.$store.watch(
        (state) => state.ui.tierDrawn,
        (tier) => {
          if (tier && !vm.started) window.__early.push(`tier ${tier}`);
        },
        { sync: true }
      );
      return Boolean(vm.scene) && !vm.started;
    }, BUTTON);
    expect(kept).toBe(true);
    await setUI(page, "board3D", true);
    await expect.poll(() => ink(page), { timeout: 30000 }).toBe(colors.light);
    expect(
      await page.evaluate(() => {
        window.__watch.disconnect();
        window.__unwatch();
        const { BoardScene } = window.__vm;
        return {
          early: window.__early,
          same: BoardScene === window.__kept,
          started: BoardScene.started,
          classes: [...document.body.classList]
            .filter((name) => name.startsWith("overScene"))
            .sort(),
        };
      })
    ).toEqual({
      early: [],
      same: true,
      started: true,
      classes: ["overSceneDark", "overSceneShade"],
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
    expect((await surround(page)).dim).toBeLessThan(1);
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
    // No place on the squares below its resting light at any of them (the
    // theme's further dimming would take it to 0.42 of it)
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

  test("is a slider in the 3D section, none by default, and carried by a backup", async ({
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
      default: 0,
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

  test("is kept across a reload, and nonsense stored is none", async ({
    page,
  }) => {
    try {
      await setUI(page, "board3DSpotlight", 0.35);
      await openApp(page, { timeout: 120000 });
      expect(await stored(page)).toBe(0.35);
      // Stored as something that is no amount, or one out of range
      for (const [value, amount] of [
        ["__q_strn|disco", 0],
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
