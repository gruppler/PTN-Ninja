// @ts-check
// Quality (ui.board3DQuality, utils/quality.js, scene3d/tiers.js): what each
// tier draws, the programs compiled before they are needed, and Auto
const { test, expect, loadPTN, openApp } = require("./helpers");
const { emptyMaterialSet } = require("../../src/utils/materials.js");
const { QUALITY } = require("../../src/utils/quality.js");
const {
  setUI,
  sceneQuality,
  resetView3D,
  useWebGLArgs,
  hasWebGL,
  sceneAtRest,
  topView,
  patches3D,
  setMaterials,
  saveTheme,
  find,
  showing,
} = require("./scene-helpers");

useWebGLArgs(test);

// Software rendering can take seconds to draw a frame
test.describe.configure({ timeout: 180000 });

const TIERS = ["low", "medium", "high"];
// White's flat on d3, white's wall on b2, black's capstone on c4
const POSITION = '[Size "6"]\n[TPS "x6/x6/x2,2C,x3/x3,1,x2/x,1S,x4/x6 1 5"]';
// An 8-stack on b3, three of it buried, white's wall on d2 and white's flat
// on e5
const TALL = '[Size "5"]\n[TPS "x4,1/x5/x,12121212,x3/x3,1S,x/x5 1 10"]';
const TILT = [0, 0.65];
// The custom themes the tests save start with this
const SAVED = "quality-test";

const stats = (page) =>
  page.evaluate(() => window.__vm.BoardScene.scene.stats());
const snapshot = (page) =>
  page.evaluate(() => window.__vm.BoardScene.scene.snapshot());
// The tier drawn, once no change of tier is being compiled
const tierShown = (page) =>
  page.evaluate(() =>
    window.__vm.Board.sceneCompiling
      ? null
      : window.__vm.BoardScene.scene.stats().quality.tier
  );
// Quality chosen as the setting is, and drawn
const chooseQuality = async (page, quality, tier = quality) => {
  await setUI(page, "board3DQuality", quality);
  await expect.poll(() => tierShown(page), { timeout: 60000 }).toBe(tier);
  await sceneAtRest(page);
};
const view = async (page, rotation) => {
  await page.evaluate((rotation) => {
    window.__vm.Board.boardRotation = rotation;
    return window.app.$store.dispatch("ui/SET_UI", ["boardRotation", rotation]);
  }, rotation);
  await sceneAtRest(page);
};
// A position in 3D, at rest at `rotation`
const show = async (page, position = POSITION, rotation = TILT) => {
  await loadPTN(page, position);
  await topView(page).enter3D();
  await view(page, rotation);
};
// A copy of classic with `colors` changed, saved and selected
const saveCopy = async (page, colors) => {
  const theme = await page.evaluate(() =>
    JSON.parse(JSON.stringify(window.app.$store.getters["ui/theme"]("classic")))
  );
  await saveTheme(page, {
    ...theme,
    id: SAVED,
    name: "Quality test",
    isBuiltIn: false,
    colors: { ...theme.colors, ...colors },
  });
  await sceneAtRest(page);
};
// Plays `ply` (an arc from the reserve) and waits for the pieces to settle
const playAndSettle = async (page, ply) => {
  await page.evaluate(
    (ply) => window.app.$store.dispatch("game/INSERT_PLY", ply),
    ply
  );
  await expect
    .poll(async () => (await stats(page)).moving, { timeout: 30000 })
    .toBe(0);
  await sceneAtRest(page);
};

test.beforeEach(async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await resetView3D(page);
  await setUI(page, "board3DRotation", "tilt");
  await setUI(page, "board3DMaterials", emptyMaterialSet());
});

test.afterEach(async ({ page }) => {
  await page.evaluate(() => {
    const vm = window.__vm && window.__vm.BoardScene;
    if (vm && vm.scene) {
      vm.scene.setTuning({});
      vm.scene.setFillShadowsMoving(true);
      vm.scene.setTimeScale(1);
    }
  });
  await setUI(page, "board3DMaterials", emptyMaterialSet());
  await setUI(page, "themeID", "classic");
  await page.evaluate(async (saved) => {
    const { state, dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", [
      "themes",
      state.ui.themes.filter((theme) => !theme.id.startsWith(saved)),
    ]);
  }, SAVED);
  await setUI(page, "board3DQuality", "auto");
  await setUI(page, "board3DAutoQuality", null);
  await setUI(page, "board3D", false);
  await setUI(page, "board25D", false);
});

test("each tier sets resolution, detail, shadows and glass", async ({
  page,
}) => {
  await sceneQuality(page, { full: true });
  await show(page);
  const ratio = await page.evaluate(() => window.devicePixelRatio);
  for (const tier of TIERS) {
    await chooseQuality(page, tier);
    const { quality, lamps } = await stats(page);
    const wanted = QUALITY[tier];
    expect(quality, tier).toEqual({
      tier,
      pixelRatio: Math.min(ratio, wanted.pixelRatio),
      octaves: wanted.octaves,
      shadowSize: wanted.shadowSize,
      layers: wanted.layers,
      glass: wanted.glass,
    });
    expect(lamps[0].mapSize, tier).toBe(wanted.shadowSize);
    expect(lamps.slice(1).map((lamp) => lamp.mapSize)).toEqual(
      new Array(lamps.length - 1).fill(Math.max(256, wanted.shadowSize / 2))
    );
  }
});

test("softness is the same at every tier", async ({ page }) => {
  await sceneQuality(page, { full: true });
  await show(page);
  // The shadow alone: no contact shade under the capstone
  await page.evaluate(() =>
    window.__vm.BoardScene.scene.setTuning({ contactStrength: 0 })
  );
  // The luminance along the board from the capstone's base outward, away
  // from the key lamp (left), and how wide its shadow's edge is, from 10%
  // to 90% of the way from its darkest to the lit board, in pixels
  const edge = async () => {
    const line = await page.evaluate(async () => {
      const { dimensions: d, camera } = await window.app.$scene3d();
      const vm = window.__vm.BoardScene;
      const cap = vm.scene.snapshot().pieces.find((p) => p.kind === "cap");
      const points = [];
      for (let i = 0; i <= 80; i++) {
        points.push([cap.x - d.CAP_DIAMETER / 2 - 0.004 - i * 0.005, cap.z]);
      }
      return points.map(([x, z]) => ({
        spot: { x, y: 0, z, half: 0 },
        at: camera.project(vm.camera, [x, 0, z]),
      }));
    });
    const patches = await patches3D(
      page,
      line.map(({ spot }) => spot)
    );
    const lums = patches.map(
      ({ mean: [r, g, b] }) => 0.2126 * r + 0.7152 * g + 0.0722 * b
    );
    const low = Math.min(...lums);
    const high = Math.max(...lums.slice(-10));
    const crossing = (k) => lums.findIndex((l) => l >= low + k * (high - low));
    const [a, b] = [crossing(0.1), crossing(0.9)];
    const [pa, pb] = [line[a].at, line[b].at];
    return {
      width: Math.hypot(pb[0] - pa[0], pb[1] - pa[1]),
      depth: high - low,
    };
  };
  const ratios = {};
  const widths = {};
  for (const tier of TIERS) {
    await chooseQuality(page, tier);
    ratios[tier] = (await stats(page)).lamps.map(
      (lamp) => lamp.radius / lamp.mapSize
    );
    widths[tier] = await edge();
  }
  const label = JSON.stringify({ ratios, widths });
  for (const tier of ["low", "high"]) {
    ratios[tier].forEach((ratio, i) =>
      expect(Math.abs(ratio - ratios.medium[i]), label).toBeLessThan(1e-9)
    );
    expect(widths.medium.depth, label).toBeGreaterThan(10);
    expect(
      Math.abs(widths[tier].width - widths.medium.width),
      label
    ).toBeLessThanOrEqual(0.2 * widths.medium.width);
  }
});

test("moving frames redraw the shadows at every tier", async ({ page }) => {
  await sceneQuality(page);
  await show(page);
  for (const tier of TIERS) {
    await chooseQuality(page, tier);
    await loadPTN(page, POSITION);
    await sceneAtRest(page);
    // Counted frame by frame in the page: the frames drawn while pieces
    // moved, and the shadow frames among them
    await page.evaluate(() => {
      const scene = window.__vm.BoardScene.scene;
      const count = { moving: 0, shadows: 0, done: false };
      window.__shadowCount = count;
      let last = scene.stats();
      const look = () => {
        const now = scene.stats();
        if (now.frames > last.frames && now.moving > 0) {
          count.moving += now.frames - last.frames;
          count.shadows += now.shadowFrames - last.shadowFrames;
        }
        if (last.moving > 0 && now.moving === 0) {
          count.done = true;
          return;
        }
        last = now;
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    // (slowed, so that even a slow software renderer draws several frames
    // of it)
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0.02));
    await page.evaluate(() =>
      window.app.$store.dispatch("game/INSERT_PLY", "a1")
    );
    await expect
      .poll(() => page.evaluate(() => window.__shadowCount.done), {
        timeout: 60000,
      })
      .toBe(true);
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
    const count = await page.evaluate(() => window.__shadowCount);
    expect(count.moving, tier).toBeGreaterThan(3);
    expect(count.shadows, tier).toBe(count.moving);
  }
});

for (const tier of TIERS) {
  test(`the first frames compile every program a piece can need: ${tier}`, async ({
    page,
  }) => {
    await sceneQuality(page, { tier });
    await show(page);
    expect((await stats(page)).quality.tier).toBe(tier);
    const before = (await stats(page)).programs;
    const still = async (step) =>
      expect((await stats(page)).programs, step).toBe(before);
    await setUI(page, "themeID", "bubbletron");
    await sceneAtRest(page);
    await still("bubbletron");
    await setUI(page, "themeID", "classic");
    await loadPTN(page, TALL);
    await sceneAtRest(page);
    expect((await stats(page)).faded).toBeGreaterThan(0);
    await still("a faded pile");
    // See-through faces with opaque sides: the inner sides drawn
    await saveCopy(page, { player1flat: "#cfd8dc80" });
    expect((await stats(page)).innerSides).toBeGreaterThan(0);
    await still("inner sides");
    for (const texture of ["stone", "wood", "metal", "none"]) {
      const set = emptyMaterialSet();
      set.all = { texture, pattern: 1 };
      ["board", "board1", "board2", "panel", "frame", "rings"].forEach(
        (slot) => (set[slot] = { texture })
      );
      await setMaterials(page, set);
      await still(texture);
    }
    await setMaterials(page, {
      ...emptyMaterialSet(),
      all: { sheen: 1, clearcoat: 1 },
    });
    await still("sheen and clearcoat");
    await setUI(page, "themeID", "ignis");
    await sceneAtRest(page);
    await still("ignis");
  });
}

test("a tier change compiles behind the spinner", async ({ page }) => {
  await sceneQuality(page);
  await show(page);
  await chooseQuality(page, "medium");
  await page.evaluate(() => {
    window.__spinner = false;
    window.__unwatch = window.__vm.Board.$watch("sceneLoading", (on) => {
      if (on) window.__spinner = true;
    });
  });
  try {
    await chooseQuality(page, "high");
    expect(await page.evaluate(() => window.__spinner)).toBe(true);
    expect(await page.evaluate(() => window.__vm.Board.sceneLoading)).toBe(
      false
    );
  } finally {
    await page.evaluate(() => window.__unwatch());
  }
});

test("Sheen and clearcoat cost nothing at Low", async ({ page }) => {
  await sceneQuality(page, { full: true });
  await show(page);
  await chooseQuality(page, "low");
  // The middle of the board, around the pieces, drawn afresh
  const pixels = () =>
    page.evaluate(() => {
      const vm = window.__vm.BoardScene;
      const { width, height } = vm.$el.getBoundingClientRect();
      return vm.scene.readPixels(
        Math.round(width / 2 - 150),
        Math.round(height / 2 - 150),
        300,
        300
      );
    });
  const before = await pixels();
  const programs = (await stats(page)).programs;
  await setMaterials(page, {
    ...emptyMaterialSet(),
    all: { sheen: 1, clearcoat: 1 },
  });
  const after = await pixels();
  let worst = 0;
  before.forEach((pixel, i) =>
    [0, 1, 2].forEach((c) => {
      worst = Math.max(worst, Math.abs(pixel[c] - after[i][c]));
    })
  );
  expect(worst).toBeLessThanOrEqual(1);
  expect((await stats(page)).programs).toBe(programs);
});

// Into 3D on a page opened afresh, Auto running (and nothing pinned), from
// 2D: the stored tier is what a new scene starts from
const reopenIn3D = async (page) => {
  await setUI(page, "board3D", false);
  await openApp(page, { timeout: 120000 });
  await page.evaluate(() => (window.__sceneTest = null));
  await sceneQuality(page, { auto: true });
};
const autoCheck = (page, interval) =>
  page.evaluate(
    (interval) =>
      window.__vm.BoardScene.autoQualityCheck(new Array(30).fill(interval)),
    interval
  );
const stored = (page) =>
  page.evaluate(() => window.app.$store.state.ui.board3DAutoQuality);
// Auto, from no tier stored, afresh
const freshAuto = async (page) => {
  await setUI(page, "board3DAutoQuality", null);
  await setUI(page, "board3DQuality", "medium");
  await chooseQuality(page, "auto", "medium");
};

test("Auto steps down after slow moves and remembers it", async ({ page }) => {
  await sceneQuality(page, { auto: true });
  await show(page);
  await freshAuto(page);
  await autoCheck(page, 40);
  expect(await stored(page)).toBe("low");
  await expect.poll(() => tierShown(page), { timeout: 60000 }).toBe("low");
  await reopenIn3D(page);
  await show(page);
  await find(page, "BoardScene");
  expect((await stats(page)).quality.tier).toBe("low");
});

test("Auto climbs to High and keeps it once it holds", async ({ page }) => {
  await sceneQuality(page, { auto: true });
  await show(page);
  await freshAuto(page);
  for (let i = 0; i < 3; i++) {
    await autoCheck(page, 16.7);
  }
  await expect.poll(() => tierShown(page), { timeout: 60000 }).toBe("high");
  expect(await stored(page)).toBe(null);
  await autoCheck(page, 20);
  expect(await stored(page)).toBe("high");
  await reopenIn3D(page);
  await show(page);
  expect((await stats(page)).quality.tier).toBe("high");
});

test("a tier that fails its trial is dropped for the session", async ({
  page,
}) => {
  await sceneQuality(page, { auto: true });
  await show(page);
  await freshAuto(page);
  for (let i = 0; i < 3; i++) {
    await autoCheck(page, 16.7);
  }
  await expect.poll(() => tierShown(page), { timeout: 60000 }).toBe("high");
  await autoCheck(page, 40);
  await expect.poll(() => tierShown(page), { timeout: 60000 }).toBe("medium");
  expect(await stored(page)).toBe("medium");
  for (let i = 0; i < 3; i++) {
    await autoCheck(page, 16.7);
  }
  await sceneAtRest(page);
  expect(await tierShown(page)).toBe("medium");
});

test("Auto stays off under a pinned tier", async ({ page }) => {
  await sceneQuality(page);
  await show(page);
  expect(await page.evaluate(() => window.__vm.BoardScene.autoOn)).toBe(false);
  for (const ply of ["a1", "f6", "a2", "f5", "a3"]) {
    await playAndSettle(page, ply);
  }
  expect(await stored(page)).toBe(null);
  expect((await stats(page)).quality.tier).toBe("medium");
  // Asked directly, it does nothing
  expect(await autoCheck(page, 40)).toBe(null);
  expect(await stored(page)).toBe(null);
});

test("the fill lamps' shadows can rest while pieces move", async ({ page }) => {
  await sceneQuality(page);
  await show(page);
  // The lamps' autoUpdate in each frame drawn while pieces moved
  const watchMove = async (ply) => {
    await page.evaluate(() => {
      const scene = window.__vm.BoardScene.scene;
      const seen = { frames: [], done: false };
      window.__lampFrames = seen;
      let last = scene.stats();
      const look = () => {
        const now = scene.stats();
        if (now.frames > last.frames && now.moving > 0) {
          seen.frames.push(now.lamps.map((lamp) => lamp.autoUpdate));
        }
        if (last.moving > 0 && now.moving === 0) {
          seen.done = true;
          return;
        }
        last = now;
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    // (slowed, so that even a slow software renderer draws several frames
    // of it)
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0.02));
    await page.evaluate(
      (ply) => window.app.$store.dispatch("game/INSERT_PLY", ply),
      ply
    );
    await expect
      .poll(() => page.evaluate(() => window.__lampFrames.done), {
        timeout: 120000,
      })
      .toBe(true);
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
    await sceneAtRest(page);
    return page.evaluate(() => window.__lampFrames.frames);
  };
  const before = (await stats(page)).programs;
  await page.evaluate(() =>
    window.__vm.BoardScene.scene.setFillShadowsMoving(false)
  );
  const frozen = await watchMove("a1");
  expect(frozen.length).toBeGreaterThan(3);
  frozen.forEach((lamps) => {
    expect(lamps[0]).toBe(true);
    expect(lamps.slice(1).every((on) => on === false)).toBe(true);
  });
  const settled = await stats(page);
  expect(settled.lamps.every((lamp) => lamp.autoUpdate)).toBe(true);
  expect(settled.programs).toBe(before);

  await page.evaluate(() =>
    window.__vm.BoardScene.scene.setFillShadowsMoving(true)
  );
  const moving = await watchMove("f6");
  expect(moving.length).toBeGreaterThan(3);
  moving.forEach((lamps) => expect(lamps.every((on) => on)).toBe(true));
  expect((await stats(page)).programs).toBe(before);
});

test("a restored context keeps the materials and the tier", async ({
  page,
}) => {
  await sceneQuality(page, { full: true });
  await show(page);
  await chooseQuality(page, "high");
  const set = emptyMaterialSet();
  set.all = { texture: "wood", pattern: 1 };
  await setMaterials(page, set);
  const d3Top = async () => {
    const spot = await page.evaluate(async () => {
      const { dimensions: d } = await window.app.$scene3d();
      const flat = window.__vm.BoardScene.scene
        .snapshot()
        .pieces.find((p) => p.square === "d3");
      return { x: flat.x, y: flat.y + d.FLAT_THICKNESS, z: flat.z, half: 0.2 };
    });
    return (await patches3D(page, [spot]))[0].mean;
  };
  const before = await d3Top();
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
  await expect.poll(() => tierShown(page), { timeout: 60000 }).toBe("high");
  await sceneAtRest(page);
  const after = await d3Top();
  [0, 1, 2].forEach((c) =>
    expect(Math.abs(after[c] - before[c]), `${before} ${after}`).toBeLessThan(1)
  );
});
