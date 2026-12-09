// @ts-check
// Lighting (ui.board3DLighting, utils/lighting.js): the 3D board's lighting
// presets. Indoor is the lighting as it was; Spot is Indoor in a pool of
// light that falls off toward the board's edges (scene3d/lights.js FALLOFF);
// Outdoor is one sun far off with a strong sky. A theme may name one
// (`lighting`), which the setting's Theme's draws; a preset chosen in the
// setting overrides every theme. Changing lighting eases, and compiles
// nothing.
const { test, expect, loadPTN, openApp, themeLighting } = require("./helpers");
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
  saveTheme,
  toLinear,
} = require("./scene-helpers");
const {
  LIGHTING,
  LIGHTING_PRESETS,
  OVERLAY_CONTRAST,
  lightingInUse,
  lightingPreset,
} = require("../../src/utils/lighting.js");
const {
  normalizeThemeLighting,
  normalizeThemeScene,
  themeForExport,
} = require("../../src/themes.js");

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
    await dispatch("ui/SET_UI", ["board3DLighting", "theme"]);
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
  await themeLighting(page, "aaron", false);
  if (viewport) {
    await page.setViewportSize(viewport);
  }
});

const luminance = ([r, g, b]) =>
  0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);

// The scene's lighting preset, its light and shade, and what it has made
const sceneState = (page) =>
  page.evaluate(() => {
    const { scene } = window.__vm.BoardScene;
    const stats = scene.stats();
    return {
      lighting: scene.lighting(),
      tuning: scene.tuning(),
      programs: stats.programs,
      lightsState: stats.lightsState,
      lamps: stats.lamps,
      pool: stats.pool,
    };
  });

// The Lighting setting chosen, and the scene at rest in it
const light = async (page, lighting) => {
  await setUI(page, "board3DLighting", lighting);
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

test.describe("the lighting presets", () => {
  test("a preset is named, and a theme's is used only under Theme's", () => {
    expect(LIGHTING_PRESETS).toEqual(["outdoor", "indoor", "spot"]);
    expect(Object.keys(LIGHTING).sort()).toEqual([...LIGHTING_PRESETS].sort());
    // Indoor is the scene's own values: it sets nothing
    expect(LIGHTING.indoor).toEqual({});
    expect(lightingPreset("spot")).toBe("spot");
    expect(lightingPreset("disco")).toBeNull();
    expect(lightingPreset(undefined, "indoor")).toBe("indoor");
    // Theme's: the theme's own, or Indoor where it names none (or nonsense)
    expect(lightingInUse("theme", { lighting: "spot" })).toBe("spot");
    expect(lightingInUse("theme", {})).toBe("indoor");
    expect(lightingInUse("theme", { lighting: "disco" })).toBe("indoor");
    expect(lightingInUse("theme", null)).toBe("indoor");
    // A preset chosen overrides every theme
    expect(lightingInUse("indoor", { lighting: "spot" })).toBe("indoor");
    expect(lightingInUse("outdoor", {})).toBe("outdoor");
    expect(lightingInUse("nonsense", { lighting: "spot" })).toBe("spot");
  });

  test("a theme's lighting is kept if it names a preset, else dropped", () => {
    LIGHTING_PRESETS.forEach((lighting) => {
      expect(normalizeThemeLighting({ lighting })).toEqual({ lighting });
      // (every import and every theme read from storage goes through this)
      expect(normalizeThemeScene({ lighting })).toEqual({ lighting });
    });
    ["disco", "", "theme", 1, null, {}, ["spot"]].forEach((lighting) => {
      expect(normalizeThemeLighting({ name: "A", lighting })).toEqual({
        name: "A",
      });
      expect(normalizeThemeScene({ name: "A", lighting })).toEqual({
        name: "A",
      });
    });
    expect(normalizeThemeLighting({ name: "A" })).toEqual({ name: "A" });
    // Written out with the theme
    expect(
      themeForExport({ name: "A", colors: {}, lighting: "spot" }).lighting
    ).toBe("spot");
    expect("lighting" in themeForExport({ name: "A", colors: {} })).toBe(false);
  });
});

test.describe("the scene's lighting", () => {
  test("Indoor is the lighting as it was, and a fresh user's", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]');
    await topView(page).enter3D();
    await expectFullQuality(page);
    // A fresh user: Classic, which names no lighting, under Theme's
    expect(
      await page.evaluate(() => {
        const { ui } = window.app.$store.state;
        return [ui.board3DLighting, ui.themeID, ui.theme.lighting];
      })
    ).toEqual(["theme", "classic", undefined]);
    const state = await sceneState(page);
    expect(state.lighting).toBe("indoor");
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
      keyElevation: 90,
      keyAzimuth: 0,
      keyDistance: 1,
      keyWarmth: 0,
      falloff: 0,
      skyLight: 0,
    }).forEach(([key, value]) =>
      expect(state.tuning[key], key).toBeCloseTo(value, 6)
    );
    // Every value of Indoor's light and shade is the constant it was before
    // there were presets (scene-tuning.spec.js's TUNED as it stood then,
    // which the tuning panel copied 2026-11-25), and each new one is the
    // value that changes nothing: the key lamp overhead in its rig's place,
    // no warmth, no pool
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
      keyElevation: 90,
      keyAzimuth: 0,
      keyDistance: 1,
      keyWarmth: 0,
      falloff: 0,
      falloffRadius: 1,
      falloffPower: 3,
      falloffFloor: 0.1,
      falloffTable: 1,
    };
    expect(Object.keys(state.tuning).sort()).toEqual(
      Object.keys(INDOOR).sort()
    );
    Object.entries(INDOOR).forEach(([key, value]) =>
      expect(state.tuning[key], key).toBeCloseTo(value, 5)
    );
    // The uniforms the shaders read: no pool at all, the surroundings
    // dimmed no further (from half the 6x6 squares' width outward, were
    // they), and the key lamp's cone the literal the shadows' reach had
    // (tan 0.62 to six places). With the amount 0 the pool's factor,
    // mix(1, x, 0), is 1 exactly for any finite x: nothing is multiplied.
    expect(state.pool.fall[0]).toBe(0);
    expect(state.pool.table).toEqual([1, 1, 3]);
    expect(state.pool.keyTan).toBe(0.713909);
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
    // Indoor chosen outright is the same lighting: nothing to ease to
    await setUI(page, "board3DLighting", "indoor");
    expect(
      await page.evaluate(() => window.__vm.BoardScene.scene.stats().animating)
    ).toBe(false);
    expect((await sceneState(page)).lighting).toBe("indoor");
  });

  // What Spot leaves of Indoor's light on a square (its luminance in linear
  // light over Indoor's), from above. Expected, from the pool's own curve
  // (0.1 + 0.9 × exp(−(r / half)³), r the square's middle from the board's):
  // 6x6 c3 0.988, c1 0.587, a1 0.275; 3x3 b2 1, b1 0.769, a1 0.489. Measured
  // over each square's patch on the GPU (2026-12-07): 6x6 0.986, 0.585,
  // 0.277; 3x3 0.990, 0.751, 0.486.
  [
    {
      size: 6,
      centre: "c3",
      edge: "c1",
      corner: "a1",
      bounds: {
        centre: [0.96, 1.01],
        edge: [0.53, 0.65],
        corner: [0.22, 0.33],
      },
    },
    {
      size: 3,
      centre: "b2",
      edge: "b1",
      corner: "a1",
      bounds: { centre: [0.98, 1.01], edge: [0.7, 0.83], corner: [0.43, 0.55] },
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
      await light(page, "spot");
      expect((await sceneState(page)).lighting).toBe("spot");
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
    await light(page, "spot");
    bare.spot = await squaresShown(page, coords);
    await light(page, "indoor");
    await loadPTN(
      page,
      '[Size "6"]\n[TPS "x5,2121212121/x6/x6/x2,1,x3/x6/1,x5 1 20"]'
    );
    await sceneAtRest(page);
    const tops = { indoor: {}, spot: {} };
    for (const coord of coords) {
      tops.indoor[coord] = await topShown(page, coord);
    }
    await light(page, "spot");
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
    // (measured 2026-12-07, GPU, square / top: a1 0.277 / 0.276, f6 0.277 /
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

  test("Outdoor: the board's colours from above, a crisp shadow, an open one", async ({
    page,
  }) => {
    // A stack of ten under a capstone on b5, buried pieces drawn whole;
    // from straight above, orthographic, so that the stack hides only its
    // own square. The shadow alone: each pixel round the stack (the three
    // squares each way, but the stack's own square and its contact shade),
    // with the lamps' shadows over the same pixel with none (shadow
    // strength 0), in linear light. No contact shade (the same under both).
    await setUI(page, "board3DBuried", "full");
    await setUI(page, "perspective", 0);
    await loadPTN(
      page,
      '[Size "6"]\n[TPS "x6/x,1111111112C,x4/x6/x6/x6/x6 1 20"]'
    );
    await topView(page).enter3D();
    await expectFullQuality(page);
    const far = ["d1", "e2", "f1", "c2"];
    const shadow = async () => {
      const read = async (tuning) => {
        await page.evaluate(
          (tuning) => window.__vm.BoardScene.scene.setTuning(tuning),
          tuning
        );
        await sceneAtRest(page);
        const [patch] = await patches3D(page, [
          { x: -1.5, y: 0, z: -1.5, half: 1.45, grid: true },
        ]);
        return patch.grid;
      };
      const lit = await read({ contactStrength: 0, shadowStrength: 0 });
      const shaded = await read({ contactStrength: 0 });
      await page.evaluate(() => window.__vm.BoardScene.scene.setTuning({}));
      await sceneAtRest(page);
      const rows = lit.length;
      const cols = lit[0].length;
      const left = [];
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const dx = ((col - cols / 2) / (cols / 2)) * 1.45;
          const dz = ((row - rows / 2) / (rows / 2)) * 1.45;
          if (
            (Math.abs(dx) < 0.56 && Math.abs(dz) < 0.56) ||
            lit[row][col] === null
          ) {
            continue;
          }
          left.push(toLinear(shaded[row][col]) / toLinear(lit[row][col]));
        }
      }
      left.sort((a, b) => a - b);
      // The darkest the shadow gets (its 0.5th percentile), the pixels in
      // shadow (past a tenth of the way there), and the share of those in
      // its soft edge (not yet nine tenths of the way)
      const darkest = left[Math.floor(left.length * 0.005)];
      const depth = (value) => (1 - value) / (1 - darkest);
      const inShadow = left.filter((value) => depth(value) > 0.1);
      return {
        darkest,
        pixels: inShadow.length,
        soft:
          inShadow.filter((value) => depth(value) < 0.9).length /
          inShadow.length,
      };
    };
    const indoor = { squares: await squaresShown(page, far) };
    indoor.shadow = await shadow();
    await light(page, "outdoor");
    const state = await sceneState(page);
    expect(state.lighting).toBe("outdoor");
    const outdoor = { squares: await squaresShown(page, far) };
    outdoor.shadow = await shadow();
    const report = JSON.stringify({
      indoor: indoor.shadow,
      outdoor: outdoor.shadow,
    });
    // From above, in the sun, a bare square is the colour it was (the
    // lights are levelled for a face looking up, the warm sun and the
    // cool sky together white): within the top view's 6 levels
    far.forEach((coord) =>
      outdoor.squares[coord].mean.forEach((level, c) =>
        expect(
          Math.abs(level - indoor.squares[coord].mean[c]),
          `${coord} channel ${c}: ${outdoor.squares[coord].mean} outdoors, ${indoor.squares[coord].mean} indoors`
        ).toBeLessThanOrEqual(6)
      )
    );
    // Crisper: nearly all of Indoor's shadow is soft edge, little of
    // Outdoor's (measured 2026-12-07, GPU: 0.96 and 0.13 of the pixels in
    // shadow)
    expect(indoor.shadow.soft, report).toBeGreaterThan(0.8);
    expect(outdoor.shadow.soft, report).toBeLessThan(0.3);
    // (of a shadow large enough to measure: 12983 pixels)
    expect(outdoor.shadow.pixels, report).toBeGreaterThan(3000);
    // One sun and no fill lamps: their maps are no longer drawn
    expect(state.tuning.fillLamps).toBe(0);
    expect(state.lamps.map((lamp) => lamp.autoUpdate)).toEqual([
      true,
      false,
      false,
      false,
      false,
    ]);
    // Open: the same stack's shadow, in the same view, is lighter beside
    // the lit board under Outdoor than under Indoor, where it is darkest
    // (measured 2026-12-09, GPU: 0.652 of the lit board's light outdoors,
    // 0.593 indoors; with the sky at 2.1 it was 0.609, at 1.3 0.549)
    expect(outdoor.shadow.darkest, report).toBeGreaterThan(
      indoor.shadow.darkest + 0.04
    );
    expect(outdoor.shadow.darkest, report).toBeLessThan(0.8);
    // Back indoors, the fill lamps' maps are drawn again
    await light(page, "indoor");
    expect(
      (await sceneState(page)).lamps.map((lamp) => lamp.autoUpdate)
    ).toEqual([true, true, true, true, true]);
  });

  test("changing lighting eases, and compiles nothing", async ({ page }) => {
    await loadPTN(
      page,
      '[Size "6"]\n[TPS "x6/x4,2S,x/x2,121C,x3/x,1,212,x3/x,2,x,1S,x2/1,x4,2C 1 10"]'
    );
    await topView(page).enter3D();
    await expectFullQuality(page);
    const before = await sceneState(page);
    // Each frame of a change of lighting, the scene's clock slowed to a
    // quarter: the light and shade in use, and the corner square a1's
    // pixel, until the scene is at rest again
    const change = (lighting) =>
      page.evaluate(async (lighting) => {
        const { camera } = await window.app.$scene3d();
        const { scene, camera: cam } = window.__vm.BoardScene;
        const a1 = scene.snapshot().squares.find((q) => q.coord === "a1");
        const at = camera.project(cam, [a1.x - 0.3, 0, a1.z + 0.3]);
        scene.setTimeScale(0.25);
        await window.app.$store.dispatch("ui/SET_UI", [
          "board3DLighting",
          lighting,
        ]);
        const frames = [];
        await new Promise((resolve) => {
          const frame = () => {
            const { falloff, keyDistance, keyElevation, fillLamps } =
              scene.tuning();
            const animating = scene.stats().animating;
            frames.push({
              falloff,
              keyDistance,
              keyElevation,
              fillLamps,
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
      }, lighting);
    const steps = (frames, key) =>
      frames.slice(1).map((frame, i) => frame[key] - frames[i][key]);
    const level = (frame) =>
      (frame.pixel[0] + frame.pixel[1] + frame.pixel[2]) / 3;

    // Indoor to Spot: the pool comes on little by little, and the corner
    // darkens with it, never by much in a frame
    const toSpot = await change("spot");
    expect(toSpot.length).toBeGreaterThan(20);
    expect(toSpot[0].falloff).toBeLessThan(0.2);
    expect(toSpot[toSpot.length - 1].falloff).toBe(1);
    steps(toSpot, "falloff").forEach((step) => {
      expect(step).toBeGreaterThanOrEqual(0);
      expect(step).toBeLessThan(0.25);
    });
    expect(
      toSpot.filter(({ falloff }) => falloff > 0.05 && falloff < 0.95).length
    ).toBeGreaterThan(10);
    const levels = toSpot.map(level);
    expect(levels[levels.length - 1]).toBeLessThan(levels[0] - 30);
    levels.slice(1).forEach((value, i) => {
      // (darker or the same, a level's rounding aside; never a jump)
      expect(value).toBeLessThanOrEqual(levels[i] + 1);
      expect(levels[i] - value).toBeLessThan(25);
    });

    // Spot to Outdoor: the key lamp travels out to where the sun is, the
    // fill lamps go down and the pool goes, all together
    const toOutdoor = await change("outdoor");
    expect(toOutdoor.length).toBeGreaterThan(20);
    const last = toOutdoor[toOutdoor.length - 1];
    expect(last.keyDistance).toBe(LIGHTING.outdoor.keyDistance);
    expect(last.keyElevation).toBe(LIGHTING.outdoor.keyElevation);
    expect(last.fillLamps).toBe(0);
    expect(last.falloff).toBe(0);
    steps(toOutdoor, "keyDistance").forEach((step) => {
      expect(step).toBeGreaterThanOrEqual(0);
      expect(step).toBeLessThan(1.5);
    });
    steps(toOutdoor, "keyElevation").forEach((step) => {
      expect(step).toBeLessThanOrEqual(0);
      expect(step).toBeGreaterThan(-9);
    });
    steps(toOutdoor, "falloff").forEach((step) =>
      expect(step).toBeLessThanOrEqual(0)
    );
    expect(
      toOutdoor.filter(
        ({ keyDistance }) => keyDistance > 1.2 && keyDistance < 5.8
      ).length
    ).toBeGreaterThan(10);

    // And back to Indoor
    const toIndoor = await change("indoor");
    expect(toIndoor.length).toBeGreaterThan(20);
    await sceneAtRest(page);
    const after = await sceneState(page);
    // No program compiled, the lamps the same to three.js (it sets every
    // lit program up again where that changes), no shadow map made again
    expect(after.programs).toBe(before.programs);
    expect(after.lightsState).toEqual(before.lightsState);
    expect(after.lamps).toEqual(before.lamps);
    // The light and shade as they were
    expect(after.tuning).toEqual(before.tuning);
  });
});

// (fix round 1, I3) A change of lighting eases only where the board
// animates, as every other eased change does
test("with the board's animation off, a lighting applies at once", async ({
  page,
}) => {
  await loadPTN(page, '[Size "6"]');
  await topView(page).enter3D();
  await setUI(page, "animateBoard", false);
  const applied = await page.evaluate(async () => {
    const { scene } = window.__vm.BoardScene;
    await window.app.$store.dispatch("ui/SET_UI", ["board3DLighting", "spot"]);
    await window.app.$nextTick();
    return {
      animating: scene.stats().animating,
      falloff: scene.tuning().falloff,
      lighting: scene.lighting(),
    };
  });
  expect(applied).toEqual({ animating: false, falloff: 1, lighting: "spot" });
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
  // The middle of the squares, and the table beside the frame at the
  // middle of the board's left side, from above
  const shown = async (page) => {
    const [centre, table] = await patches3D(page, [
      { x: 0.5, y: 0, z: 0.5, half: 0.2 },
      { x: -3.6, y: 0, z: 0, half: 0.2 },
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
      await window.app.$store.dispatch("ui/SET_UI", [
        "board3DLighting",
        "spot",
      ]);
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

  test("a dark theme's buttons are the same under Spot and Indoor", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]');
    await setTheme(page, "stealth");
    await topView(page).enter3D();
    const colors = await inks(page);
    await expect.poll(() => ink(page)).toBe(colors.light);
    await light(page, "spot");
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
    test(`every built-in theme under Spot, ${named}: all that lies over the scene reads against the pixels behind it`, async ({
      page,
    }) => {
      test.setTimeout(480000);
      await page.setViewportSize(viewport);
      await loadPTN(
        page,
        '[Size "6"]\n\n1. a1 {clock1:4:32} f6 {clock2:4:30}\n2. c3 {clock1:4:20} d4 {clock2:4:11}'
      );
      await setUI(page, "showPTN", false);
      await setUI(page, "showText", false);
      await setUI(page, "gameTimer", true);
      await setUI(page, "board3DLighting", "spot");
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
      const dimmed = [];
      for (const id of ids) {
        await setTheme(page, id);
        const { dark, dim } = await surround(page);
        if (dim < 1) dimmed.push([id, dim]);
        const colors = await inks(page);
        await expect
          .poll(() => ink(page), { message: id })
          .toBe(dark ? colors.light : colors.dark);
        await sceneAtRest(page);
        const seen = await overlaid(page);
        // Every reader has something over the scene to judge
        expect(
          [...new Set(seen.map(({ reader }) => reader))].sort(),
          id
        ).toEqual(Object.keys(OVERLAYS).sort());
        seen.forEach(({ reader, ink, ground, at }) => {
          expect(
            contrast(ink, ground),
            `${id}, ${named}: ${reader} at ${at}, ${ink} over ${ground.map(
              Math.round
            )}`
          ).toBeGreaterThanOrEqual(OVERLAY_CONTRAST);
        });
      }
      // The themes whose surroundings are dimmed further than the pool
      expect(dimmed).toEqual([
        ["aer", 0.56],
        ["atlas", 0.98],
        ["paper", 0.38],
        ["zen", 0.54],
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
      await light(page, "spot");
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
      await light(page, "indoor");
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
    await light(page, "spot");
    expect([...new Set(await shadows(page))]).toEqual(["none"]);
  });

  test("Zen under Spot, the scene's context lost: the theme's dark buttons over the board that shows instead", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]');
    await setTheme(page, "zen");
    await topView(page).enter3D();
    await light(page, "spot");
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
    await light(page, "spot");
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
    await light(page, "spot");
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
    // theme's further dimming would take it to 0.54 of it)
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

test.describe("a theme's lighting", () => {
  // A copy of Classic as a theme of your own that names `lighting`
  const ownTheme = (page, lighting) =>
    page.evaluate(
      ([id, lighting]) => {
        const theme = JSON.parse(
          JSON.stringify(window.app.$store.getters["ui/theme"]("classic"))
        );
        delete theme.isBuiltIn;
        return { ...theme, id, name: "Lit Theme", lighting };
      },
      [OWN, lighting]
    );

  test("draws under Theme's, and a preset chosen overrides it", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]');
    await topView(page).enter3D();
    await expectFullQuality(page);
    const coords = ["a1", "c3"];
    const indoor = await squaresShown(page, coords);
    // A theme that names Spot, under Theme's (the default): Spot, eased to
    await saveTheme(page, await ownTheme(page, "spot"));
    await sceneAtRest(page);
    expect(
      await page.evaluate(() => window.app.$store.state.ui.theme.lighting)
    ).toBe("spot");
    expect((await sceneState(page)).lighting).toBe("spot");
    const spot = await squaresShown(page, coords);
    expect(spot.a1.lum / indoor.a1.lum).toBeLessThan(0.33);
    expect(spot.c3.lum / indoor.c3.lum).toBeGreaterThan(0.96);
    // Indoor chosen: Indoor's picture, whatever the theme names
    await light(page, "indoor");
    expect((await sceneState(page)).lighting).toBe("indoor");
    const chosen = await squaresShown(page, coords);
    coords.forEach((coord) =>
      chosen[coord].mean.forEach((level, c) =>
        expect(
          Math.abs(level - indoor[coord].mean[c]),
          `${coord} channel ${c}`
        ).toBeLessThan(0.5)
      )
    );
    // Theme's again: the theme's Spot; then Classic, which names none: Indoor
    await light(page, "theme");
    expect((await sceneState(page)).lighting).toBe("spot");
    await setUI(page, "themeID", "classic");
    await sceneAtRest(page);
    expect((await sceneState(page)).lighting).toBe("indoor");
    const classic = await squaresShown(page, coords);
    coords.forEach((coord) =>
      classic[coord].mean.forEach((level, c) =>
        expect(
          Math.abs(level - indoor[coord].mean[c]),
          `${coord} channel ${c}`
        ).toBeLessThan(0.5)
      )
    );
  });

  test("changing theme under Theme's eases to its lighting", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]');
    await topView(page).enter3D();
    const before = await sceneState(page);
    const frames = await page.evaluate(async (theme) => {
      const { state, dispatch } = window.app.$store;
      const { scene } = window.__vm.BoardScene;
      scene.setTimeScale(0.25);
      await dispatch("ui/SET_UI", ["themes", [...state.ui.themes, theme]]);
      await dispatch("ui/SET_UI", ["themeID", theme.id]);
      const frames = [];
      await new Promise((resolve) => {
        const frame = () => {
          frames.push(scene.tuning().falloff);
          if (scene.stats().animating) {
            requestAnimationFrame(frame);
          } else {
            resolve();
          }
        };
        requestAnimationFrame(frame);
      });
      scene.setTimeScale(1);
      return frames;
    }, await ownTheme(page, "spot"));
    expect(frames[frames.length - 1]).toBe(1);
    expect(
      frames.filter((falloff) => falloff > 0.05 && falloff < 0.95).length
    ).toBeGreaterThan(10);
    await sceneAtRest(page);
    const after = await sceneState(page);
    expect(after.lighting).toBe("spot");
    expect(after.lightsState).toEqual(before.lightsState);
  });

  test("Aaron names Spot", async ({ page }) => {
    // (the specs' pages open with it taken out: helpers.js plainThemes)
    await themeLighting(page, "aaron", true);
    expect(
      await page.evaluate(
        () => window.app.$store.getters["ui/theme"]("aaron").lighting
      )
    ).toBe("spot");
    await loadPTN(page, '[Size "6"]');
    await topView(page).enter3D();
    expect((await sceneState(page)).lighting).toBe("indoor");
    await setUI(page, "themeID", "aaron");
    await sceneAtRest(page);
    expect((await sceneState(page)).lighting).toBe("spot");
    // No other built-in theme names a lighting yet
    expect(
      await page.evaluate(() =>
        window.app.$store.getters["ui/themes"]
          .filter((theme) => theme.isBuiltIn && theme.lighting)
          .map((theme) => theme.id)
      )
    ).toEqual(["aaron"]);
  });

  test("travels with the theme's code, and nonsense is dropped", async ({
    page,
  }) => {
    const theme = await ownTheme(page, "spot");
    const names = [];
    try {
      const code = themeForExport(theme);
      expect(code.lighting).toBe("spot");
      const imported = await page.evaluate(
        (json) => window.app.$store.dispatch("ui/IMPORT_THEME", json),
        JSON.stringify(code)
      );
      names.push(imported.id);
      expect(imported.lighting).toBe("spot");
      // Kept among the saved themes, and written out again
      const saved = await page.evaluate(
        (id) => window.app.$store.state.ui.themes.find((t) => t.id === id),
        imported.id
      );
      expect(saved.lighting).toBe("spot");
      expect(themeForExport(saved).lighting).toBe("spot");
      // A lighting that names no preset is dropped as the code is read
      const odd = await page.evaluate(
        (json) => window.app.$store.dispatch("ui/IMPORT_THEME", json),
        JSON.stringify({ ...code, name: "Odd Light", lighting: "disco" })
      );
      names.push(odd.id);
      expect("lighting" in odd).toBe(false);
      // A theme with none stays without
      const { lighting, ...bare } = code;
      const plain = await page.evaluate(
        (json) => window.app.$store.dispatch("ui/IMPORT_THEME", json),
        JSON.stringify({ ...bare, name: "No Light" })
      );
      names.push(plain.id);
      expect("lighting" in plain).toBe(false);
    } finally {
      await page.evaluate(
        (names) =>
          window.app.$store.dispatch("ui/SET_UI", [
            "themes",
            window.app.$store.state.ui.themes.filter(
              (theme) => !names.includes(theme.id)
            ),
          ]),
        names
      );
    }
  });
});

test.describe("the Lighting setting", () => {
  const route = (page, path) =>
    page.evaluate(async (path) => {
      await window.app.$router.push(path).catch(() => {});
    }, path);

  test("is in the 3D section, Theme's by default, and carried by a backup", async ({
    page,
  }) => {
    const entry = await page.evaluate(() => {
      const { byId, SETTINGS } = window.app.$settingsRegistry;
      const lighting = byId("ui:board3DLighting");
      const scene3d = SETTINGS.filter(
        (entry) => entry.section === "scene3d"
      ).map((entry) => entry.id);
      const view = (board3D, board25D) => ({ ui: { board3D, board25D } });
      return {
        label: lighting.label,
        control: lighting.control,
        category: lighting.category,
        section: lighting.section,
        options: lighting.options,
        keywords: lighting.keywords,
        sync: lighting.sync,
        default: window.app.$store.state.ui.defaults.board3DLighting,
        // (between Disorder and Quality)
        after: scene3d[scene3d.indexOf("ui:board3DLighting") - 1],
        before: scene3d[scene3d.indexOf("ui:board3DLighting") + 1],
        in2D: lighting.disabledWhen(view(false, false)),
        in25D: lighting.disabledWhen(view(true, true)),
        in3D: lighting.disabledWhen(view(true, false)),
      };
    });
    expect(entry).toMatchObject({
      label: "Lighting",
      control: "select",
      category: "board",
      section: "scene3d",
      options: [
        { label: "Theme's", value: "theme" },
        { label: "Outdoor", value: "outdoor" },
        { label: "Indoor", value: "indoor" },
        { label: "Spot", value: "spot" },
      ],
      sync: "always",
      default: "theme",
      after: "ui:board3DStacking",
      before: "ui:board3DQuality",
      in2D: true,
      in25D: true,
      in3D: false,
    });
    ["vignette", "sun", "daylight", "lamp"].forEach((keyword) =>
      expect(entry.keywords).toContain(keyword)
    );
  });

  test("names the preset in effect under Theme's", async ({ page }) => {
    await loadPTN(page, '[Size "6"]');
    await topView(page).enter3D();
    await route(page, "/settings/board/scene3d");
    const lighting = page.locator('[data-setting="ui:board3DLighting"]');
    await expect(lighting).toBeVisible();
    const shown = () =>
      lighting
        .locator(".q-field__native")
        .innerText()
        .then((text) => text.trim());
    // Classic names none: Indoor
    await expect.poll(shown).toBe("Theme's (Indoor)");
    // Four choices: a select, not buttons, Theme's first
    await lighting.locator(".q-select").click();
    await expect(page.getByRole("option")).toHaveText([
      "Theme's (Indoor)",
      "Outdoor",
      "Indoor",
      "Spot",
    ]);
    // Chosen there, it is the store's and the scene's
    await page.getByRole("option", { name: "Spot" }).click();
    await expect(page.locator(".q-menu")).toHaveCount(0);
    await expect.poll(shown).toBe("Spot");
    expect(
      await page.evaluate(() => window.app.$store.state.ui.board3DLighting)
    ).toBe("spot");
    await sceneAtRest(page);
    expect((await sceneState(page)).lighting).toBe("spot");
    // Theme's again, with a theme that names Outdoor
    await setUI(page, "board3DLighting", "theme");
    await expect.poll(shown).toBe("Theme's (Indoor)");
    const theme = await page.evaluate((id) => {
      const theme = JSON.parse(
        JSON.stringify(window.app.$store.getters["ui/theme"]("classic"))
      );
      delete theme.isBuiltIn;
      return { ...theme, id, name: "Lit Theme", lighting: "outdoor" };
    }, OWN);
    await saveTheme(page, theme);
    await expect.poll(shown).toBe("Theme's (Outdoor)");
    await sceneAtRest(page);
    expect((await sceneState(page)).lighting).toBe("outdoor");
  });

  test("is kept across a reload, and nonsense stored is Theme's", async ({
    page,
  }) => {
    try {
      await setUI(page, "board3DLighting", "spot");
      await openApp(page, { timeout: 120000 });
      expect(
        await page.evaluate(() => window.app.$store.state.ui.board3DLighting)
      ).toBe("spot");
      // Stored as something that names no choice (an older or a later
      // version's): Theme's
      await page.evaluate(() =>
        localStorage.setItem("board3DLighting", "__q_strn|disco")
      );
      await openApp(page, { timeout: 120000 });
      expect(
        await page.evaluate(() => window.app.$store.state.ui.board3DLighting)
      ).toBe("theme");
    } finally {
      await setUI(page, "board3DLighting", "theme");
    }
  });
});
