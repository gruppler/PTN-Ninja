// @ts-check
// Quality (ui.board3DQuality, utils/quality.js, scene3d/tiers.js): what each
// tier draws, the programs compiled before they are needed, and Auto
const fs = require("fs");
const path = require("path");
const { devices } = require("@playwright/test");
const { test, expect, loadPTN, openApp } = require("./helpers");
const { emptyMaterialSet } = require("../../src/utils/materials.js");
const { AUTO, QUALITY } = require("../../src/utils/quality.js");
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
  CHEAP_SCENE,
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
// tiers.js QUIET_MS and STARVE_MS
const QUIET_MS = 300;
const STARVE_MS = 10000;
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
    if (window.__tierSpy) window.__tierSpy.stop();
    if (vm && vm.tierChange && vm.tierChange.useClock) {
      vm.tierChange.useClock(null);
    }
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
      fineBump: wanted.fineBump,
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

// (task 36 fix 1) White's flat on f6, capstone on f4 and wall on f2, alone:
// the faces each turns to the board's middle, under the key lamp, and so
// lit by it, with nothing between them and any lamp that lights them
const LONE_PIECES = '[Size "6"]\n[TPS "x5,1/x6/x5,1C/x6/x5,1S/x6 1 4"]';
// The mean luminance of the lone pieces' faces toward the middle (-x): the
// flat's end face, the wall's broad face turned to it, the capstone's side
// and its rounded rim (its dome), each clear of their edges
const faceLevels = (page) =>
  page.evaluate(async () => {
    const { camera, dimensions: d } = await window.app.$scene3d();
    const vm = window.__vm.BoardScene;
    const front = vm.front();
    const ratio = front.width / front.getBoundingClientRect().width;
    // (a point given in a piece's own frame, turned by its yaw)
    const at = (p, [u, y, v]) => {
      const c = Math.cos(p.yaw || 0);
      const s = Math.sin(p.yaw || 0);
      return [p.x + u * c + v * s, p.y + y, p.z - u * s + v * c];
    };
    const quad = (p, u, [y0, y1], a) =>
      [
        [u, y0, -a],
        [u, y0, a],
        [u, y1, a],
        [u, y1, -a],
      ].map((q) => at(p, q));
    const faces = {};
    vm.scene
      .snapshot()
      .pieces.filter((p) => p.square)
      .forEach((p) => {
        if (p.kind === "flat") {
          faces.flat = quad(
            p,
            -d.FLAT_SIZE / 2,
            [0.05, d.FLAT_THICKNESS - 0.05],
            d.FLAT_SIZE / 2 - 0.07
          );
        } else if (p.kind === "wall") {
          // (its broad face whose normal points to -x)
          const sign = Math.cos(p.yaw) > 0 ? -1 : 1;
          faces.wall = quad(
            p,
            (sign * d.FLAT_THICKNESS) / 2,
            [0.07, 0.43],
            d.FLAT_SIZE / 2 - 0.07
          );
        } else {
          const r = d.CAP_DIAMETER / 2;
          const upright = { ...p, yaw: 0 };
          faces.capSide = quad(upright, -r, [0.06, 0.42], 0.12);
          faces.capDome = quad(
            upright,
            -(r - 0.02),
            [d.CAP_HEIGHT - 0.04, d.CAP_HEIGHT - 0.008],
            0.12
          );
        }
      });
    vm.scene.readPixel(0, 0);
    const gl = vm.$el.getContext("webgl2");
    const W = gl.drawingBufferWidth;
    const H = gl.drawingBufferHeight;
    const main = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, main);
    const fore = front.getContext("2d").getImageData(0, 0, W, H).data;
    const cross = (a, b, p) =>
      (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    return Object.fromEntries(
      Object.entries(faces).map(([name, corners]) => {
        const pts = corners.map((q) =>
          camera.project(vm.camera, q).map((v) => v * ratio)
        );
        const inside = (p) => {
          const signs = pts.map((a, i) =>
            Math.sign(cross(a, pts[(i + 1) % 4], p))
          );
          return signs.every((s) => s >= 0) || signs.every((s) => s <= 0);
        };
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        let sum = 0;
        let n = 0;
        for (let y = Math.floor(Math.min(...ys)); y < Math.max(...ys); y++) {
          for (let x = Math.floor(Math.min(...xs)); x < Math.max(...xs); x++) {
            if (!inside([x + 0.5, y + 0.5])) continue;
            const k = (y * W + x) * 4;
            const m = ((H - 1 - y) * W + x) * 4;
            const a = fore[k + 3] / 255;
            const c = [0, 1, 2].map(
              (i) => fore[k + i] * a + main[m + i] * (1 - a)
            );
            sum += 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
            n++;
          }
        }
        return [name, { level: sum / n, n }];
      })
    );
  });

// The taps of a shadow test reach round the point tested by the disc's
// radius: on a face the lamp lights at a slant, they reached its own piece
// beyond its edge (a flat's end face read its own top, nearer the lamp),
// which lies behind the face and can shade none of its light. So a face
// that nothing shades is as bright with the lamps' shadows as without them,
// at every tier and Softness (lights.js SHADOW_FOOT)
test("a face nothing shades is no darker for the lamps' shadows", async ({
  page,
}) => {
  await sceneQuality(page, { full: true });
  await show(page, LONE_PIECES, [2, 2.5]);
  await setUI(page, "board3DZoom", 2);
  await sceneAtRest(page);
  const tune = async (values) => {
    await page.evaluate(
      (values) => window.__vm.BoardScene.scene.setTuning(values),
      values
    );
    await sceneAtRest(page);
  };
  const darker = {};
  for (const tier of TIERS) {
    await chooseQuality(page, tier);
    // (0, the default and the most)
    for (const softness of [0, 4, 12]) {
      await tune({ shadowRadius: softness, shadowStrength: 0 });
      const without = await faceLevels(page);
      await tune({ shadowRadius: softness });
      const lit = await faceLevels(page);
      darker[`${tier} ${softness}`] = Object.fromEntries(
        Object.keys(lit).map((face) => [
          face,
          Math.round((without[face].level - lit[face].level) * 100) / 100,
        ])
      );
      expect(Object.keys(lit).sort()).toEqual([
        "capDome",
        "capSide",
        "flat",
        "wall",
      ]);
      Object.values(lit).forEach(({ n }) => expect(n).toBeGreaterThan(100));
    }
  }
  const label = JSON.stringify(darker);
  Object.values(darker).forEach((faces) =>
    Object.values(faces).forEach((levels) =>
      expect(levels, label).toBeLessThanOrEqual(0.25)
    )
  );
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
    // (task 47) A board colour's alpha edited: never glass, nothing compiled
    await saveCopy(page, {
      player1flat: "#cfd8dc80",
      secondary: "#607d8b80",
      board1: "#90a4ae80",
      board2: "#8a9faa80",
      board3: "#78909c80",
    });
    await still("see-through board colours");
    for (const texture of ["stone", "wood", "metal", "none"]) {
      const set = emptyMaterialSet();
      set.all = { texture, pattern: 1 };
      ["board", "board1", "board2", "panel", "frame"].forEach(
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
    await setMaterials(page, {
      ...emptyMaterialSet(),
      all: { texture: "wood", cavity: 1 },
    });
    await still("wood's cavity");
    await setUI(page, "themeID", "ignis");
    await sceneAtRest(page);
    await still("ignis");
  });
}

// (task 44) Show My Materials swaps the set shown, on a theme without
// materials and on one with its own (Zen, which the specs leave its own:
// helpers.js PLAIN_THEMES): nothing compiled at any tier
for (const tier of TIERS) {
  test(`Show My Materials compiles nothing: ${tier}`, async ({ page }) => {
    await sceneQuality(page, { tier });
    await show(page);
    expect((await stats(page)).quality.tier).toBe(tier);
    const before = (await stats(page)).programs;
    const still = async (step) =>
      expect((await stats(page)).programs, step).toBe(before);
    try {
      const mine = emptyMaterialSet();
      mine.all = { texture: "wood", pattern: 1 };
      ["board", "panel", "frame"].forEach(
        (slot) => (mine[slot] = { texture: "wood" })
      );
      await setMaterials(page, mine);
      await still("mine");
      for (const theme of ["classic", "zen"]) {
        await setUI(page, "themeID", theme);
        await sceneAtRest(page);
        await still(theme);
        expect(
          await page.evaluate(() =>
            Boolean(window.app.$store.state.ui.theme.materials)
          ),
          theme
        ).toBe(theme === "zen");
        for (const setting of ["never", "always", "unset", "never"]) {
          await setUI(page, "board3DMyMaterials", setting);
          await sceneAtRest(page);
          await still(`${theme}, ${setting}`);
        }
      }
    } finally {
      await setUI(page, "board3DMyMaterials", "unset");
    }
  });
}

// (task 36 fix 1) Auto's change between Low and Medium pops no more than it
// did before the lamps' shadows were depth compares (0.051% of the frame
// changed by more than 6 levels; 0.11% with Low's own smaller maps, at piece
// rims and stack seams): the whole frame at each, from the default tilt
test("a change between Low and Medium pops no more than before", async ({
  page,
}) => {
  await sceneQuality(page, { full: true });
  await show(page);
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
      const lum = new Float32Array(W * H);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const k = (y * W + x) * 4;
          const m = ((H - 1 - y) * W + x) * 4;
          const a = fore[k + 3] / 255;
          const c = [0, 1, 2].map(
            (i) => fore[k + i] * a + main[m + i] * (1 - a)
          );
          lum[y * W + x] = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
        }
      }
      return Array.from(lum);
    });
  await chooseQuality(page, "low");
  const low = await frame();
  await chooseQuality(page, "medium");
  const medium = await frame();
  const popped = low.filter((v, i) => Math.abs(v - medium[i]) > 6).length;
  expect(popped / low.length, `${popped} of ${low.length}`).toBeLessThanOrEqual(
    0.00051
  );
});

// (task 36 fix 1) The board casts a shadow only while a turn lifts it
// (scene.js), and is the only caster without instance colours, so its
// shadow program might be made in a turn's first frame. It is not: a
// quarter turn right after the board comes up makes no program at any tier
// (a guard: it held before the fix round too, which therefore changed
// nothing for it)
for (const tier of TIERS) {
  test(`a board turn compiles nothing: ${tier}`, async ({ page }) => {
    await sceneQuality(page, { tier, full: true });
    await show(page);
    expect((await stats(page)).quality.tier).toBe(tier);
    const before = await stats(page);
    await page.evaluate(() => window.app.$store.dispatch("ui/ROTATE_RIGHT"));
    await expect.poll(async () => (await stats(page)).turning).toBe(true);
    await sceneAtRest(page);
    const after = await stats(page);
    expect(after.turning).toBe(false);
    await page.evaluate(() => window.app.$store.dispatch("ui/ROTATE_LEFT"));
    await sceneAtRest(page);
    expect(after.programs, tier).toBe(before.programs);
    expect(after.movingPrograms, tier).toBe(before.movingPrograms);
  });
}

// (task 41c) A scene made again in the same browser (its page opened again)
// has its programs ready at once, but the driver puts much of their compile
// off to their first draw (ANGLE on OpenGL, NVIDIA: not the browser's
// program cache, which, turned off, changes nothing). Where all of that came
// at once, as the background ended (the settle's precompile drawing each of
// them for the first time), the page got no frame for seconds. From the last
// animation frame at which programs were still made behind the first frame
// until the scene is at rest, no wait between two animation frames is over
// SETTLE_GAP_MS.
const SETTLE_GAP_MS = 250;
// Every animation frame, from before the scene is made: when, and whether
// programs were still made behind its first frame (null: no scene yet)
const watchSettle = (page) =>
  page.evaluate(() => {
    const walk = (vm) =>
      vm.$options.name === "BoardScene"
        ? vm
        : vm.$children.map(walk).find(Boolean);
    const samples = [];
    let vm = null;
    let frame = null;
    const look = (now) => {
      if (!vm || !vm.scene) vm = walk(window.app) || null;
      const scene = vm && vm.scene;
      samples.push({
        at: now,
        background: scene ? scene.stats().background : null,
      });
      frame = requestAnimationFrame(look);
    };
    frame = requestAnimationFrame(look);
    window.__settleWatch = {
      stop() {
        cancelAnimationFrame(frame);
        return samples;
      },
    };
  });
// What watchSettle saw: the waits (ms) between animation frames from the
// last at which programs were still made behind the first frame (`gaps`;
// null where none was), and the longest while they were (`during`)
const settleWaits = async (page) => {
  // (two frames more first: a wait still under way ends in the next frame)
  const samples = await page.evaluate(async () => {
    for (let i = 0; i < 2; i++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    return window.__settleWatch.stop();
  });
  const last = samples.map((s) => s.background).lastIndexOf(true);
  const during = samples
    .slice(1, last + 1)
    .map((s, i) => (samples[i].background ? s.at - samples[i].at : 0));
  return {
    gaps:
      last < 0
        ? null
        : samples
            .slice(last + 1)
            .map((s, i) => Math.round(s.at - samples[last + i].at)),
    during: Math.round(Math.max(0, ...during)),
  };
};
// (and with glass: see-through pieces shown, and see-through pieces none
// of which is on the board, whose glass programs no frame draws)
for (const [name, colors] of [
  ["", null],
  [
    ", glass",
    {
      player1flat: "#cfd8dc80",
      player2flat: "#546e7a80",
      player1special: "#cfd8dc80",
      player2special: "#546e7a80",
    },
  ],
  // (POSITION has no flat of player 2's)
  [", glass not shown", { player2flat: "#546e7a80" }],
]) {
  test(`a scene made again in the same browser keeps its frames as it settles: high${name}`, async ({
    page,
  }) => {
    await sceneQuality(page, { tier: "high", full: true });
    await watchSettle(page);
    await show(page);
    const first = await settleWaits(page);
    if (colors) await saveCopy(page, colors);
    console.log(
      `first scene: longest wait after ${
        first.gaps ? Math.max(...first.gaps) : "-"
      } ms; while made behind: ${first.during} ms`
    );
    // (a page opened again makes its scene anew, in the same browser, every
    // program it makes made once before)
    await setUI(page, "board3D", false);
    await openApp(page, { timeout: 120000 });
    await sceneQuality(page, { tier: "high", full: true });
    await setUI(page, "board3DRotation", "tilt");
    await setUI(page, "board3DMaterials", emptyMaterialSet());
    await watchSettle(page);
    await show(page);
    expect((await stats(page)).quality.tier).toBe("high");
    expect((await stats(page)).glass.mode).toBe("screen");
    expect(
      await page.evaluate(() => window.app.$store.state.ui.themeID),
      "the theme"
    ).toBe(colors ? SAVED : "classic");
    const { gaps, during } = await settleWaits(page);
    expect(gaps, "programs made behind the first frame").not.toBeNull();
    const worst = Math.max(...gaps);
    console.log(
      `settle${name}: longest wait ${worst} ms (${gaps.length} frames after); ` +
        `while made behind: ${during} ms`
    );
    expect(worst, gaps.join(", ")).toBeLessThanOrEqual(SETTLE_GAP_MS);
  });
}

// Watches, in the page, every frame the scene draws (by animation frame):
// its tier, programs and pieces moving; every `compiling` the scene says;
// and every value Board's spinner (sceneLoading) takes, as it takes it.
// `stopWatching` ends it and gives what was seen.
const watchFrames = (page) =>
  page.evaluate(() => {
    const vm = window.__vm.BoardScene;
    const seen = { frames: [], compiling: [], spinner: [] };
    const onCompiling = (on) => seen.compiling.push(on);
    vm.$on("compiling", onCompiling);
    const unwatch = window.__vm.Board.$watch(
      "sceneLoading",
      (on) => seen.spinner.push(on),
      { sync: true }
    );
    let last = -1;
    let frame = null;
    const look = () => {
      const now = vm.scene.stats();
      if (now.frames !== last) {
        last = now.frames;
        seen.frames.push({
          tier: now.quality.tier,
          moving: now.moving,
          animating: now.animating,
        });
      }
      frame = requestAnimationFrame(look);
    };
    frame = requestAnimationFrame(look);
    window.__watching = {
      seen,
      stop() {
        cancelAnimationFrame(frame);
        vm.$off("compiling", onCompiling);
        unwatch();
        return seen;
      },
    };
  });
const stopWatching = (page) => page.evaluate(() => window.__watching.stop());
// The middle of the board, around the pieces, drawn afresh
const middlePixels = (page) =>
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
const worstDifference = (a, b) => {
  let worst = 0;
  a.forEach((pixel, i) =>
    [0, 1, 2].forEach((c) => {
      worst = Math.max(worst, Math.abs(pixel[c] - b[i][c]));
    })
  );
  return worst;
};

test("a change to a tier already compiled shows no spinner", async ({
  page,
}) => {
  await sceneQuality(page);
  await show(page);
  await chooseQuality(page, "high");
  await chooseQuality(page, "medium");
  const before = await middlePixels(page);
  await watchFrames(page);
  let seen;
  try {
    await chooseQuality(page, "high");
    await chooseQuality(page, "medium");
  } finally {
    seen = await stopWatching(page);
  }
  expect(seen.compiling).toEqual([]);
  expect(seen.spinner).toEqual([]);
  expect(seen.frames.map((frame) => frame.tier)).toContain("high");
  // Back at the tier it was: drawn as it was
  expect(worstDifference(before, await middlePixels(page))).toBeLessThanOrEqual(
    1
  );
});

// A move under way, slowed so that it lasts many frames even under a slow
// software renderer
const slowMove = async (page, ply) => {
  await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0.02));
  await page.evaluate(
    (ply) => window.app.$store.dispatch("game/INSERT_PLY", ply),
    ply
  );
  await expect
    .poll(async () => (await stats(page)).moving, { timeout: 30000 })
    .toBeGreaterThan(0);
};

test("a tier chosen during a move is applied once it is at rest", async ({
  page,
}) => {
  await sceneQuality(page);
  await show(page);
  await chooseQuality(page, "medium");
  const programs = (await stats(page)).movingPrograms;
  await watchFrames(page);
  let seen;
  try {
    await slowMove(page, "a1");
    await setUI(page, "board3DQuality", "low");
    await expect
      .poll(async () => (await stats(page)).moving, { timeout: 60000 })
      .toBe(0);
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
    await expect.poll(() => tierShown(page), { timeout: 60000 }).toBe("low");
    await sceneAtRest(page);
  } finally {
    seen = await stopWatching(page);
  }
  const moving = seen.frames.filter((frame) => frame.moving > 0);
  expect(moving.length).toBeGreaterThan(3);
  // Every frame of the move at the tier it started at, and nothing compiled
  // in any of them
  moving.forEach((frame) => expect(frame.tier).toBe("medium"));
  const after = await stats(page);
  expect(after.movingPrograms).toBe(programs);
  expect(after.tierSwitch).toEqual(
    expect.objectContaining({ tier: "low", atRest: true })
  );
});

test("Auto times the frame loop's moving frames only", async ({ page }) => {
  await sceneQuality(page);
  await show(page);
  await page.evaluate(() => {
    const scene = window.__vm.BoardScene.scene;
    scene.clearMotionIntervals();
    // A frame drawn at once (a resize's) right after each of the loop's
    // while pieces move
    window.__drawing = true;
    const look = () => {
      if (!window.__drawing) return;
      if (scene.stats().moving > 0) setTimeout(() => scene.drawNow(), 0);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  try {
    await slowMove(page, "a1");
    await expect
      .poll(async () => (await stats(page)).moving, { timeout: 60000 })
      .toBe(0);
  } finally {
    await page.evaluate(() => {
      window.__drawing = false;
      window.__vm.BoardScene.scene.setTimeScale(1);
    });
  }
  const intervals = await page.evaluate(() =>
    window.__vm.BoardScene.scene.motionIntervals()
  );
  expect(intervals.length).toBeGreaterThan(3);
  // At the loop's pace: nothing near the instant between a loop frame and
  // the frame drawn after it
  expect(Math.min(...intervals), JSON.stringify(intervals)).toBeGreaterThan(4);
});

// A move drawn in a single frame: Auto's verdict from the frames that end
// moves alone (each from the move's start)
test("Auto steps down where each move is drawn in one slow frame", async ({
  page,
}) => {
  await sceneQuality(page, { auto: true });
  await show(page, PLACED);
  await freshAuto(page);
  await page.evaluate(() => {
    const scene = window.__vm.BoardScene.scene;
    scene.clearMotionIntervals();
    // Every move over at the first frame after it starts, and every frame
    // held up 50 ms (more than AUTO.slowMs) before the scene draws it
    scene.setTimeScale(1000);
    window.__slowFrames = true;
    const slow = () => {
      if (!window.__slowFrames) return;
      const until = performance.now() + 50;
      while (performance.now() < until);
      requestAnimationFrame(slow);
    };
    requestAnimationFrame(slow);
  });
  let steps;
  try {
    // Back and forth, AUTO.slowChecks × AUTO.minIntervals moves, each once
    // the last settled, counting the frames drawn with pieces moving
    steps = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const vm = window.__vm.BoardScene;
          const { dispatch } = window.app.$store;
          const steps = [];
          let left = 62;
          let frames = vm.scene.stats().frames;
          const next = () => {
            if (left-- <= 0) {
              vm.$off("settled", onSettled);
              resolve(steps);
              return;
            }
            frames = vm.scene.stats().frames;
            dispatch(left % 2 ? "game/PREV" : "game/NEXT", {
              half: false,
              times: 1,
            });
          };
          const onSettled = () => {
            const stats = vm.scene.stats();
            steps.push({
              frames: stats.frames - frames,
              intervals: vm.scene.motionIntervals().length,
              tier: vm.autoTier,
            });
            setTimeout(next, 0);
          };
          vm.$on("settled", onSettled);
          next();
        })
    );
  } finally {
    await page.evaluate(() => {
      window.__slowFrames = false;
      window.__vm.BoardScene.scene.setTimeScale(1);
    });
  }
  const label = JSON.stringify(steps);
  // Each move in one frame, or few
  expect(Math.max(...steps.map((step) => step.frames)), label).toBeLessThan(4);
  await expect.poll(() => tierShown(page), { timeout: 60000 }).toBe("low");
  expect(await stored(page)).toBe("low");
});

test("two quick changes of tier end on the last", async ({ page }) => {
  await sceneQuality(page);
  await show(page);
  await chooseQuality(page, "medium");
  await watchFrames(page);
  let seen;
  try {
    // Away and back before anything is applied: nothing changes
    await page.evaluate(async () => {
      const { dispatch } = window.app.$store;
      await dispatch("ui/SET_UI", ["board3DQuality", "high"]);
      await dispatch("ui/SET_UI", ["board3DQuality", "medium"]);
    });
    await sceneAtRest(page);
    expect(await tierShown(page)).toBe("medium");
    // Two others, one after the other: the last
    await page.evaluate(async () => {
      const { dispatch } = window.app.$store;
      await dispatch("ui/SET_UI", ["board3DQuality", "high"]);
      await dispatch("ui/SET_UI", ["board3DQuality", "low"]);
    });
    await expect.poll(() => tierShown(page), { timeout: 60000 }).toBe("low");
    await sceneAtRest(page);
  } finally {
    seen = await stopWatching(page);
  }
  const tiers = seen.frames.map((frame) => frame.tier);
  expect(tiers).not.toContain("high");
  expect(tiers[tiers.length - 1]).toBe("low");
  expect(await page.evaluate(() => window.__vm.Board.sceneLoading)).toBe(false);
  expect(
    await page.evaluate(() => window.__vm.BoardScene.tierChange.pending())
  ).toBe(false);
  expect(seen.compiling[seen.compiling.length - 1] || false).toBe(false);
});

// A page of its own whose WebGL hides KHR_parallel_shader_compile, or holds
// every program's compile as not yet done while window.__holdCompile; opened
// again afterwards for the tests after it
const patchedPage = async (page, { hideParallel = false } = {}) => {
  await openApp(page, { timeout: 120000 });
  await page.evaluate((hideParallel) => {
    const proto = WebGL2RenderingContext.prototype;
    const getExtension = proto.getExtension;
    const getProgramParameter = proto.getProgramParameter;
    proto.getExtension = function (name) {
      return hideParallel && name === "KHR_parallel_shader_compile"
        ? null
        : getExtension.call(this, name);
    };
    // COMPLETION_STATUS_KHR
    proto.getProgramParameter = function (program, name) {
      return name === 0x91b1 && window.__holdCompile
        ? false
        : getProgramParameter.call(this, program, name);
    };
  }, hideParallel);
  await sceneQuality(page);
};

test("without parallel compiles, a new tier compiles behind the spinner", async ({
  page,
}) => {
  try {
    await patchedPage(page, { hideParallel: true });
    await show(page);
    expect(
      await page.evaluate(() => window.__vm.BoardScene.scene.parallelCompile())
    ).toBe(false);
    await watchFrames(page);
    let seen;
    try {
      await chooseQuality(page, "high");
    } finally {
      seen = await stopWatching(page);
    }
    expect(seen.compiling).toEqual([true, false]);
    expect(seen.spinner).toEqual([true, false]);
    // Once compiled, not again
    await chooseQuality(page, "medium");
    await watchFrames(page);
    try {
      await chooseQuality(page, "high");
    } finally {
      seen = await stopWatching(page);
    }
    expect(seen.compiling).toEqual([]);
  } finally {
    await openApp(page, { timeout: 120000 });
  }
});

// A theme change may make the pieces' programs anew: a tier compiled
// before it is not counted as compiled after it, so without parallel
// compiles it is compiled behind the spinner again
test("without parallel compiles, a tier compiled before a theme change compiles behind the spinner after it", async ({
  page,
}) => {
  try {
    await patchedPage(page, { hideParallel: true });
    await show(page);
    await chooseQuality(page, "high");
    await chooseQuality(page, "medium");
    await setUI(page, "themeID", "bubbletron");
    await sceneAtRest(page);
    await watchFrames(page);
    let seen;
    try {
      await chooseQuality(page, "high");
    } finally {
      seen = await stopWatching(page);
    }
    expect(seen.spinner).toEqual([true, false]);
  } finally {
    await page.evaluate(() => {
      const { state, dispatch } = window.app.$store;
      return dispatch("ui/SET_UI", ["themeID", state.ui.defaults.themeID]);
    });
    await openApp(page, { timeout: 120000 });
  }
});

test("a long compile shows the spinner, and is given up on", async ({
  page,
}) => {
  try {
    await patchedPage(page);
    await show(page);
    test.skip(
      !(await page.evaluate(() =>
        window.__vm.BoardScene.scene.parallelCompile()
      )),
      "no parallel compiles here"
    );
    await page.evaluate(() => (window.__holdCompile = true));
    await watchFrames(page);
    let seen;
    try {
      await setUI(page, "board3DQuality", "high");
      // The spinner, after a while, over the tier in use
      await expect
        .poll(() => page.evaluate(() => window.__vm.Board.sceneLoading), {
          timeout: 30000,
        })
        .toBe(true);
      expect((await stats(page)).quality.tier).toBe("medium");
      // Given up on: applied, the spinner gone
      await expect.poll(() => tierShown(page), { timeout: 60000 }).toBe("high");
    } finally {
      seen = await stopWatching(page);
      await page.evaluate(() => (window.__holdCompile = false));
    }
    expect(seen.compiling).toEqual([true, false]);
    expect(await page.evaluate(() => window.__vm.Board.sceneLoading)).toBe(
      false
    );
  } finally {
    await openApp(page, { timeout: 120000 });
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
// One check of Auto on `count` moving intervals of `interval` ms
const autoCheck = (page, interval, count = 30) =>
  page.evaluate(
    ([interval, count]) =>
      window.__vm.BoardScene.autoQualityCheck(new Array(count).fill(interval)),
    [interval, count]
  );
// Tiltak, an engine in a worker in the tab, running or not, as the store
// has it
const engineInTab = (page, on) =>
  page.evaluate(
    (on) =>
      window.app.$store.commit("analysis/SET_BOT_STATE", {
        botID: "tiltak",
        changes: { isRunning: on },
      }),
    on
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
  // One slow check (a brief stall) steps nothing down; two in a row do
  await autoCheck(page, 40);
  expect(await stored(page)).toBe(null);
  expect(await page.evaluate(() => window.__vm.BoardScene.autoTier)).toBe(
    "medium"
  );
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

// Auto, after AUTO.settleChecks checks with a verdict (or set aside for an
// engine in the tab: the test after this), keeps its tier for the session,
// however the moves go after; Auto chosen again settles afresh
test("Auto, once settled, keeps its tier however slow the moves", async ({
  page,
}) => {
  await sceneQuality(page, { auto: true });
  await show(page);
  await freshAuto(page);
  for (let i = 0; i < 5; i++) {
    await autoCheck(page, 20);
  }
  for (let i = 0; i < 10; i++) {
    expect(await autoCheck(page, 40)).toMatchObject({
      tier: "medium",
      settled: true,
      remember: null,
      verdict: "slow",
    });
  }
  for (let i = 0; i < 5; i++) {
    expect(await autoCheck(page, 16.7)).toMatchObject({ tier: "medium" });
  }
  await sceneAtRest(page);
  expect(await tierShown(page)).toBe("medium");
  expect(await stored(page)).toBe(null);
  // Chosen again: settling again, slow checks step down
  await setUI(page, "board3DQuality", "medium");
  await chooseQuality(page, "auto", "medium");
  await autoCheck(page, 40);
  await autoCheck(page, 40);
  await expect.poll(() => tierShown(page), { timeout: 60000 }).toBe("low");
  expect(await stored(page)).toBe("low");
});

// The moves drawn while an engine in this tab analyses (the store's
// analysis/localEngineRunning) are not judged, but their checks count
// toward settling: a session that analyses from its start settles on the
// tier it started on, and slow moves after change nothing
test("Auto judges no moves while an engine in the tab analyses, and settles", async ({
  page,
}) => {
  await sceneQuality(page, { auto: true });
  await show(page);
  await freshAuto(page);
  const running = (on) => engineInTab(page, on);
  const engineRunning = () =>
    page.evaluate(
      () => window.app.$store.getters["analysis/localEngineRunning"]
    );
  // The engines in a worker in the tab say so in the store; TEI, over the
  // network, does not
  const metas = await page.evaluate(() => {
    const { botMetas } = window.app.$store.state.analysis;
    return Object.fromEntries(
      Object.entries(botMetas).map(([id, meta]) => [id, meta.runsInTab])
    );
  });
  expect(metas).toMatchObject({ tiltak: true, "tinue-solver": true });
  if ("tei" in metas) expect(metas.tei).toBeFalsy();
  // An engine reached over the network running (Tiltak Cloud's meta, which
  // has no requiresConnect) is not one in the tab
  await page.evaluate(() => {
    const { commit } = window.app.$store;
    commit("analysis/SET_BOT_META", {
      botID: "tiltak-cloud",
      changes: { requiresConnect: false, concurrency: 10 },
    });
    commit("analysis/SET_BOT_STATE", {
      botID: "tiltak-cloud",
      changes: { isRunning: true },
    });
  });
  try {
    expect(await engineRunning()).toBe(false);
  } finally {
    await page.evaluate(() =>
      window.app.$store.commit("analysis/SET_BOT_STATE", {
        botID: "tiltak-cloud",
        changes: { isRunning: false },
      })
    );
  }
  await running(true);
  try {
    expect(await engineRunning()).toBe(true);
    for (let i = 1; i <= 8; i++) {
      expect(await autoCheck(page, 40)).toMatchObject({
        tier: "medium",
        checks: Math.min(i, AUTO.settleChecks),
        settled: i >= AUTO.settleChecks,
        engine: true,
        remember: null,
      });
    }
  } finally {
    await running(false);
  }
  expect(await stored(page)).toBe(null);
  // (the check after it stops: the moves since the last, drawn while it
  // ran, unjudged too)
  expect(await autoCheck(page, 40)).toMatchObject({ engine: true });
  // Settled: slow moves judged now step nothing down
  for (let i = 0; i < 3; i++) {
    expect(await autoCheck(page, 40)).toMatchObject({
      tier: "medium",
      settled: true,
      remember: null,
      verdict: "slow",
    });
  }
  await sceneAtRest(page);
  expect(await tierShown(page)).toBe("medium");
  expect(await stored(page)).toBe(null);
});

// A check set aside for an engine counts toward settling only once it
// covers as many moving frames as a verdict needs; until then its frames
// are kept, and the check after the engine stops is set aside too. A short
// engine run leaves Auto settling, free to step down after it
test("Auto counts the checks set aside for an engine only once they cover enough moves", async ({
  page,
}) => {
  await sceneQuality(page, { auto: true });
  await show(page);
  await freshAuto(page);
  // How many times the scene's moving frames have been let go
  await page.evaluate(() => {
    const scene = window.__vm.BoardScene.scene;
    const clear = scene.clearMotionIntervals;
    window.__cleared = 0;
    scene.clearMotionIntervals = function () {
      window.__cleared += 1;
      return clear.apply(this, arguments);
    };
  });
  const cleared = () => page.evaluate(() => window.__cleared);
  const engineRan = () => page.evaluate(() => window.__vm.BoardScene.engineRan);
  const short = AUTO.minIntervals - 1;
  await engineInTab(page, true);
  try {
    // Short of a verdict: uncounted, and the frames kept, not let go
    for (let i = 0; i < AUTO.settleChecks; i++) {
      expect(await autoCheck(page, 40, short)).toMatchObject({
        tier: "medium",
        checks: 0,
        settled: false,
        engine: true,
        remember: null,
      });
    }
    expect(await cleared()).toBe(0);
    expect(await autoCheck(page, 40)).toMatchObject({
      checks: 1,
      engine: true,
    });
    expect(await cleared()).toBe(1);
    expect(await autoCheck(page, 40)).toMatchObject({
      checks: 2,
      engine: true,
    });
  } finally {
    await engineInTab(page, false);
  }
  // After it stops: a short check is set aside, uncounted, and the next
  // set aside as well
  expect(await autoCheck(page, 40, short)).toMatchObject({
    checks: 2,
    engine: true,
  });
  expect(await engineRan()).toBe(true);
  expect(await cleared()).toBe(2);
  expect(await autoCheck(page, 40)).toMatchObject({
    checks: 3,
    engine: true,
  });
  expect(await engineRan()).toBe(false);
  expect(await stored(page)).toBe(null);
  // Not settled: two slow checks in a row step down
  expect(await autoCheck(page, 40)).toMatchObject({
    tier: "medium",
    checks: 4,
    verdict: "slow",
  });
  expect(await autoCheck(page, 40)).toMatchObject({
    tier: "low",
    checks: 5,
    settled: true,
    remember: "low",
  });
  await expect.poll(() => tierShown(page), { timeout: 60000 }).toBe("low");
  expect(await stored(page)).toBe("low");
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
  // One slow check on trial (a brief stall) fails nothing; two in a row do
  expect(await autoCheck(page, 40)).toMatchObject({
    tier: "high",
    trial: true,
    remember: null,
  });
  expect(await stored(page)).toBe(null);
  expect(await autoCheck(page, 40)).toMatchObject({
    tier: "medium",
    trial: false,
    refused: ["high"],
    remember: "medium",
  });
  await expect.poll(() => tierShown(page), { timeout: 60000 }).toBe("medium");
  expect(await stored(page)).toBe("medium");
  for (let i = 0; i < 3; i++) {
    await autoCheck(page, 16.7);
  }
  await sceneAtRest(page);
  expect(await tierShown(page)).toBe("medium");
});

// The tier change timed by a clock the test moves on (window.__tierClock),
// from 0, in place of real time; let go of by afterEach
const holdClock = (page) =>
  page.evaluate(() => {
    window.__tierClock = 0;
    const change = window.__vm.BoardScene.tierChange;
    if (change.useClock) change.useClock(() => window.__tierClock);
  });
const moveClock = (page, ms) =>
  page.evaluate((ms) => (window.__tierClock += ms), ms);
// Once the tier change has looked again, in a task after a few frames
const looked = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        let left = 4;
        const frame = () =>
          --left ? requestAnimationFrame(frame) : setTimeout(resolve, 0);
        requestAnimationFrame(frame);
      })
  );
// Quiet for `ms` on the tier change's clock: looked at quiet, the clock
// moved on, looked at again
const quietFor = async (page, ms) => {
  await looked(page);
  await moveClock(page, ms);
  await looked(page);
};
const pending = (page) =>
  page.evaluate(() => window.__vm.BoardScene.tierChange.pending());
// Records, in order, each compile of a tier (the scene's compileQuality)
// and each tier applied (BoardScene's applyQuality), with the scene's rest,
// its pieces moving, Board's sceneUserBusy and Play then, and the tier
// change's clock; each settle, and the next animation frame after it (by
// then the settle's frame has been presented); and the spinner (Board's
// sceneLoading) as it comes and goes. `stopSpying` gives it.
const spyTier = (page) =>
  page.evaluate(() => {
    const vm = window.__vm.BoardScene;
    const board = window.__vm.Board;
    const scene = vm.scene;
    const log = [];
    const note = (what, extra = {}) =>
      log.push({
        what,
        atRest: scene.atRest(),
        moving: scene.stats().moving,
        busy: board.sceneUserBusy ? board.sceneUserBusy() : null,
        playing: Boolean(window.app.$store.state.ui.playing),
        clock: window.__tierClock,
        ...extra,
      });
    const apply = vm.applyQuality;
    vm.applyQuality = (tier) => {
      note("apply", { tier });
      return apply.call(vm, tier);
    };
    const compile = scene.compileQuality;
    scene.compileQuality = (tier) => {
      note("compile", { tier });
      return compile(tier);
    };
    const onSettled = () => {
      note("settled");
      requestAnimationFrame(() => note("presented"));
    };
    vm.$on("settled", onSettled);
    // (a frame after the one it shows in has begun: by then that one has
    // been presented)
    const unwatch = board.$watch(
      "sceneLoading",
      (on) => {
        note(on ? "spinner" : "spinner off");
        if (on) {
          requestAnimationFrame(() =>
            requestAnimationFrame(() => note("spinner painted"))
          );
        }
      },
      { sync: true }
    );
    window.__tierSpy = {
      log,
      stop() {
        vm.applyQuality = apply;
        scene.compileQuality = compile;
        vm.$off("settled", onSettled);
        unwatch();
        window.__tierSpy = null;
        return log;
      },
    };
  });
const stopSpying = (page) =>
  page.evaluate(() => (window.__tierSpy ? window.__tierSpy.stop() : []));
const named = (log, ...what) =>
  log.filter((entry) => what.includes(entry.what));
// Each compile and swap in `log` came after the frame of the settle before
// it had been presented
const afterPresented = (log) => {
  log.forEach((entry, i) => {
    if (!["compile", "apply"].includes(entry.what)) return;
    const before = log.slice(0, i);
    const settle = before.map((e) => e.what).lastIndexOf("settled");
    if (settle < 0) return;
    expect(
      before.slice(settle).some((e) => e.what === "presented"),
      JSON.stringify(log)
    ).toBe(true);
  });
};
// A point on the board's space with nothing of the board over it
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
  await expect.poll(find, { timeout: 30000 }).not.toBe(null);
  return find();
};

test("a tier waits while the view is dragged, and is applied once it has been quiet", async ({
  page,
}) => {
  await sceneQuality(page);
  await show(page);
  await chooseQuality(page, "medium");
  const [x, y] = await emptySpace(page);
  await holdClock(page);
  await spyTier(page);
  let log;
  try {
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 4; i++) {
      await page.mouse.move(x + 10 * i, y - 10 * i);
    }
    expect(await page.evaluate(() => window.__vm.Board.rotating)).toBe(true);
    await setUI(page, "board3DQuality", "low");
    // Held still: the scene reads as at rest between the drag's moves
    await expect
      .poll(() => page.evaluate(() => window.__vm.BoardScene.scene.atRest()), {
        timeout: 30000,
      })
      .toBe(true);
    await quietFor(page, QUIET_MS * 4);
    await page.mouse.move(x + 50, y - 50);
    await quietFor(page, QUIET_MS * 4);
    expect(await pending(page)).toBe(true);
    expect((await stats(page)).quality.tier).toBe("medium");
    await page.mouse.up();
    await expect
      .poll(() => page.evaluate(() => window.__vm.Board.rotating))
      .toBe(false);
    await sceneAtRest(page);
    // Not at once, but once quiet for QUIET_MS
    await quietFor(page, QUIET_MS - 50);
    expect(await pending(page)).toBe(true);
    await quietFor(page, 50);
    await expect.poll(() => tierShown(page), { timeout: 60000 }).toBe("low");
  } finally {
    await page.mouse.up();
    log = await stopSpying(page);
  }
  const applied = named(log, "apply");
  expect(applied.length, JSON.stringify(log)).toBe(1);
  expect(applied[0]).toEqual(
    expect.objectContaining({ tier: "low", atRest: true, busy: false })
  );
});

test("a tier waits while the wheel zooms, and while a resize settles", async ({
  page,
}) => {
  await sceneQuality(page);
  await show(page);
  await chooseQuality(page, "medium");
  await holdClock(page);
  await spyTier(page);
  let log;
  try {
    // The wheel, with Ctrl, every 100 ms: zooming till 300 ms after the last
    await page.evaluate(() => {
      const wrapper = window.__vm.Board.$refs.wrapper;
      const { left, top, width, height } = wrapper.getBoundingClientRect();
      const wheel = () =>
        wrapper.dispatchEvent(
          new WheelEvent("wheel", {
            deltaY: 1,
            ctrlKey: true,
            clientX: left + width / 2,
            clientY: top + height / 2,
            bubbles: true,
            cancelable: true,
          })
        );
      wheel();
      window.__wheeling = setInterval(wheel, 100);
    });
    await setUI(page, "board3DQuality", "low");
    await quietFor(page, QUIET_MS * 4);
    await quietFor(page, QUIET_MS * 4);
    expect(await page.evaluate(() => window.__vm.Board.zooming)).toBe(true);
    expect(await pending(page)).toBe(true);
    await page.evaluate(() => clearInterval(window.__wheeling));
    await expect
      .poll(() => page.evaluate(() => window.__vm.Board.zooming))
      .toBe(false);
    await sceneAtRest(page);
    await quietFor(page, QUIET_MS);
    await expect.poll(() => tierShown(page), { timeout: 60000 }).toBe("low");

    // A resize, till it has settled (Board's jumpView, then endJump)
    await page.evaluate(() => {
      window.__vm.Board.jumpView(true);
      window.__vm.Board.resizing = true;
    });
    await setUI(page, "board3DQuality", "medium");
    // (held for the test: jumpView's own end comes in LAYOUT_SETTLE)
    await page.evaluate(() => {
      const board = window.__vm.Board;
      clearTimeout(board.resizeTimer);
      board.resizeTimer = -1;
    });
    await quietFor(page, QUIET_MS * 4);
    await quietFor(page, QUIET_MS * 4);
    expect(await page.evaluate(() => window.__vm.Board.resizing)).toBe(true);
    expect(await pending(page)).toBe(true);
    expect((await stats(page)).quality.tier).toBe("low");
    await page.evaluate(() => window.__vm.Board.endJump());
    await sceneAtRest(page);
    await quietFor(page, QUIET_MS);
    await expect.poll(() => tierShown(page), { timeout: 60000 }).toBe("medium");
  } finally {
    await page.evaluate(() => {
      clearInterval(window.__wheeling);
      window.__vm.Board.endJump();
    });
    log = await stopSpying(page);
  }
  const applied = named(log, "apply");
  expect(
    applied.map((entry) => entry.tier),
    JSON.stringify(log)
  ).toEqual(["low", "medium"]);
  applied.forEach((entry) =>
    expect(entry).toEqual(
      expect.objectContaining({ atRest: true, busy: false })
    )
  );
});

// Ten placements from the reserve
const PLACED = '[Size "6"]\n\n1. a1 f6 2. a2 f5 3. a3 f4 4. a4 f3 5. a5 f2';

// Steps Backward `count` times, each `rest` ms (real) after the scene has
// settled from the last, moving the tier change's clock on by `clockStep`
// as each starts (so that no rest is quiet for long on it); `first` runs
// before the first step. Gives each step's { left, tier, clock }.
const stepBack = (page, { count, rest, clockStep }, first = null) =>
  page.evaluate(
    ({ count, rest, clockStep, first }) =>
      new Promise((resolve) => {
        const vm = window.__vm.BoardScene;
        const { dispatch } = window.app.$store;
        const steps = [];
        let left = count;
        const next = () => {
          steps.push({
            left,
            tier: vm.scene.quality(),
            clock: window.__tierClock,
          });
          if (left-- > 0) {
            window.__tierClock += clockStep;
            dispatch("game/PREV", { half: false, times: 1 });
          } else {
            vm.$off("settled", onSettled);
            resolve(steps);
          }
        };
        const onSettled = () => setTimeout(next, rest);
        vm.$on("settled", onSettled);
        if (first === "slow") {
          vm.autoQualityCheck(new Array(30).fill(40));
          vm.autoQualityCheck(new Array(30).fill(40));
        }
        next();
      }),
    { count, rest, clockStep, first }
  );

test("Auto's step during steps that never rest long is applied after STARVE_MS", async ({
  page,
}) => {
  await sceneQuality(page, { auto: true });
  await show(page, PLACED);
  test.skip(
    !(await page.evaluate(() =>
      window.__vm.BoardScene.scene.parallelCompile()
    )),
    "no parallel compiles here"
  );
  await freshAuto(page);
  const programs = (await stats(page)).movingPrograms;
  await holdClock(page);
  await spyTier(page);
  let steps;
  let log;
  try {
    // As Play does (no rest quiet), each step 2 s on the clock, its rest
    // 150 ms real and none on it; Auto's two checks, finding the moves
    // slow, as the first starts
    await page.evaluate(() => window.app.$store.commit("ui/SET_PLAYING", true));
    steps = await stepBack(
      page,
      { count: 9, rest: 150, clockStep: STARVE_MS / 5 },
      "slow"
    );
    await sceneAtRest(page);
  } finally {
    await page.evaluate(() =>
      window.app.$store.commit("ui/SET_PLAYING", false)
    );
    log = await stopSpying(page);
  }
  const label = JSON.stringify({ steps, log });
  // Compiled at a rest, applied at a rest once STARVE_MS had passed, while
  // steps still came
  const compiled = named(log, "compile");
  expect(compiled.length, label).toBe(1);
  expect(compiled[0], label).toEqual(
    expect.objectContaining({ tier: "low", atRest: true, moving: 0 })
  );
  const applied = named(log, "apply");
  expect(applied.length, label).toBe(1);
  expect(applied[0], label).toEqual(
    expect.objectContaining({
      tier: "low",
      atRest: true,
      moving: 0,
      busy: false,
      playing: true,
    })
  );
  expect(applied[0].clock, label).toBeGreaterThanOrEqual(STARVE_MS);
  const first = steps.findIndex((step) => step.tier === "low");
  expect(first, label).toBeGreaterThan(0);
  expect(steps[first].left, label).toBeGreaterThan(0);
  steps.slice(first).forEach((step) => expect(step.tier, label).toBe("low"));
  // After the frame the scene settled in had been presented
  afterPresented(log);
  expect((await stats(page)).movingPrograms).toBe(programs);
});

test("the landing frame of a move is presented before a tier is compiled or applied", async ({
  page,
}) => {
  await sceneQuality(page, { auto: true });
  await show(page);
  await freshAuto(page);
  await spyTier(page);
  let log;
  try {
    // Auto's checks, two as the scene settles, finding the moves slow
    await page.evaluate(() => {
      const vm = window.__vm.BoardScene;
      const check = () => {
        vm.$off("settled", check);
        vm.autoQualityCheck(new Array(30).fill(40));
        vm.autoQualityCheck(new Array(30).fill(40));
      };
      vm.$on("settled", check);
    });
    await playAndSettle(page, "a1");
    await expect.poll(() => tierShown(page), { timeout: 60000 }).toBe("low");
  } finally {
    log = await stopSpying(page);
  }
  expect(named(log, "apply").length, JSON.stringify(log)).toBe(1);
  afterPresented(log);
});

test("without parallel compiles, nothing compiles or spins while Play runs", async ({
  page,
}) => {
  try {
    await patchedPage(page, { hideParallel: true });
    await show(page, PLACED);
    expect(await find(page, "NavControls")).toBe(true);
    await page.evaluate(() => window.app.$store.dispatch("game/FIRST"));
    await sceneAtRest(page);
    await holdClock(page);
    await spyTier(page);
    let log;
    try {
      // Play from the first ply, a ply a second (resting between them);
      // High asked for as it starts; the clock running on (ten times as
      // fast as real time) all the while, so that each rest is long on it
      await page.evaluate(() => {
        window.__ticking = setInterval(() => (window.__tierClock += 500), 50);
        window.__vm.NavControls.play();
      });
      await setUI(page, "board3DQuality", "high");
      await expect
        .poll(() => page.evaluate(() => window.app.$store.state.ui.playing), {
          timeout: 120000,
        })
        .toBe(false);
      await expect
        .poll(() => tierShown(page), { timeout: 120000 })
        .toBe("high");
    } finally {
      await page.evaluate(() => {
        clearInterval(window.__ticking);
        window.__vm.NavControls.pause();
      });
      log = await stopSpying(page);
    }
    const label = JSON.stringify(log);
    // Play ran, with rests between its steps
    expect(named(log, "settled").length, label).toBeGreaterThan(3);
    // Spinner, compile and swap only once Play had stopped, at rest: the
    // spinner painted before the compile
    const tier = named(
      log,
      "compile",
      "spinner",
      "spinner painted",
      "apply",
      "spinner off"
    );
    expect(
      tier.map((entry) => entry.what),
      label
    ).toEqual([
      "spinner",
      "spinner painted",
      "compile",
      "apply",
      "spinner off",
    ]);
    tier
      .slice(0, 4)
      .forEach((entry) =>
        expect(entry, label).toEqual(
          expect.objectContaining({ playing: false, atRest: true, moving: 0 })
        )
      );
    const end = log.map((entry) => entry.what).lastIndexOf("settled");
    expect(log.indexOf(tier[0]), label).toBeGreaterThan(end);
  } finally {
    await openApp(page, { timeout: 120000 });
  }
});

test("without parallel compiles, nothing compiles or spins while Backward is held", async ({
  page,
}) => {
  try {
    await patchedPage(page, { hideParallel: true });
    await show(page, PLACED);
    await setUI(page, "playSpeed", 60);
    const back = page.locator(".play-controls button:has(.mdi-chevron-left)");
    await expect(back).toBeVisible();
    await holdClock(page);
    await spyTier(page);
    let log;
    try {
      // Backward held, a step a second (resting between them); High asked
      // for as it starts; the clock running on (ten times as fast as real
      // time) all the while, so that each rest is long on it
      const box = await back.boundingBox();
      await page.evaluate(() => {
        window.__ticking = setInterval(() => (window.__tierClock += 500), 50);
      });
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await expect
        .poll(() => page.evaluate(() => window.app.$store.state.ui.playing))
        .toBe(true);
      await setUI(page, "board3DQuality", "high");
      // Three rests of the hold, then let go
      await expect
        .poll(
          () =>
            page.evaluate(
              () =>
                window.__tierSpy.log.filter((e) => e.what === "settled").length
            ),
          { timeout: 120000 }
        )
        .toBeGreaterThan(2);
      expect(await pending(page)).toBe(true);
      expect((await stats(page)).quality.tier).toBe("medium");
      await page.mouse.up();
      await expect
        .poll(() => page.evaluate(() => window.app.$store.state.ui.playing))
        .toBe(false);
      await expect
        .poll(() => tierShown(page), { timeout: 120000 })
        .toBe("high");
    } finally {
      await page.mouse.up();
      await page.evaluate(() => clearInterval(window.__ticking));
      log = await stopSpying(page);
      await setUI(page, "playSpeed", 120);
    }
    const label = JSON.stringify(log);
    // Spinner, compile and swap only once the hold had ended, at rest
    const tier = named(log, "compile", "spinner", "apply");
    expect(
      tier.map((entry) => entry.what),
      label
    ).toEqual(["spinner", "compile", "apply"]);
    tier.forEach((entry) =>
      expect(entry, label).toEqual(
        expect.objectContaining({ playing: false, atRest: true, moving: 0 })
      )
    );
    const settled = named(log, "settled");
    expect(settled.length, label).toBeGreaterThan(2);
    expect(
      settled.slice(0, 3).every((entry) => entry.playing),
      label
    ).toBe(true);
  } finally {
    await openApp(page, { timeout: 120000 });
  }
});

// Board's sceneUserBusy
const userBusy = (page) =>
  page.evaluate(() => window.__vm.Board.sceneUserBusy());
// A drag of the view begun at the board's empty space, held down
const startDrag = async (page) => {
  const [x, y] = await emptySpace(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 4; i++) {
    await page.mouse.move(x + 10 * i, y - 10 * i);
  }
  expect(await page.evaluate(() => window.__vm.Board.rotating)).toBe(true);
  expect(await userBusy(page)).toBe(true);
  return [x, y];
};

test("a drag whose end goes unseen stops counting as busy", async ({
  page,
}) => {
  await sceneQuality(page);
  await show(page);
  try {
    // Focus lost mid-drag: it ends there, and the rest of it turns nothing
    const [x, y] = await startDrag(page);
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    expect(await page.evaluate(() => window.__vm.Board.rotating)).toBe(false);
    expect(await userBusy(page)).toBe(false);
    const tilt = await page.evaluate(() => window.__vm.Board.boardRotation);
    await page.mouse.move(x + 100, y - 100);
    expect(await page.evaluate(() => window.__vm.Board.boardRotation)).toEqual(
      tilt
    );
    await page.mouse.up();
    await sceneAtRest(page);

    // The pointer taken over by the browser: likewise, a mouse's or a
    // pen's (a pen's drag goes the mouse's way)
    for (const pointerType of ["mouse", "pen"]) {
      await startDrag(page);
      await page.evaluate(
        (pointerType) =>
          window.dispatchEvent(
            new PointerEvent("pointercancel", { pointerType })
          ),
        pointerType
      );
      await expect
        .poll(() => page.evaluate(() => window.__vm.Board.rotating), {
          message: pointerType,
        })
        .toBe(false);
      expect(await userBusy(page)).toBe(false);
      await page.mouse.up();
      await sceneAtRest(page);
    }

    // Held with no input: busy for 2 s, then no longer, though the drag
    // goes on
    const [x2, y2] = await startDrag(page);
    // (from the drag's last input)
    const since = await page.evaluate(() => window.__vm.Board.viewInputAt);
    await expect
      .poll(() => userBusy(page), { timeout: 10000, intervals: [100] })
      .toBe(false);
    const after = await page.evaluate(() => performance.now());
    expect(after - since).toBeGreaterThanOrEqual(2000);
    expect(await page.evaluate(() => window.__vm.Board.rotating)).toBe(true);
    // Input again: busy again
    await page.mouse.move(x2 + 60, y2 - 60);
    expect(await userBusy(page)).toBe(true);
  } finally {
    await page.mouse.up();
    await sceneAtRest(page);
  }
});

// How long Board.vue waits after a pointer's release before ending a drag
// its own handlers left under way (its RELEASE_WAIT)
const RELEASE_WAIT = Number(
  /const RELEASE_WAIT = (\d+);/.exec(
    fs.readFileSync(
      path.join(__dirname, "../../src/components/board/Board.vue"),
      "utf8"
    )
  )[1]
);

// On a touch screen the browser may send a finger's pointercancel while
// Quasar's touch-pan goes on following its touch events: the drag goes on
// (it ends by its own touchend, or blur, or going stale)
test("a finger's drag of the view goes on through a pointercancel", async ({
  browser,
  baseURL,
}) => {
  // A second app loaded beside the worker's own
  test.setTimeout(400000);
  // A touchscreen from the start, in a page of its own: Quasar's
  // v-touch-pan listens for touches only where the page found one when it
  // loaded
  const context = await browser.newContext({
    ...devices["Desktop Chrome"],
    hasTouch: true,
    baseURL,
  });
  const page = await context.newPage();
  try {
    const cdp = await context.newCDPSession(page);
    await openApp(page, { timeout: 120000 });
    await page.evaluate(
      (options) => (window.__sceneTest = options),
      CHEAP_SCENE
    );
    await setUI(page, "showPTN", false);
    await loadPTN(page, POSITION);
    await topView(page).enter3D();
    expect(await page.evaluate(() => window.app.$q.platform.has.touch)).toBe(
      true
    );
    await sceneAtRest(page);
    const touch = (type, points) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: points.map(([x, y], id) => ({ x, y, id })),
      });
    // The view: its tilt and its turntable's turn (which a drag turns, as
    // chosen)
    const rotation = () =>
      page.evaluate(() => {
        const { boardRotation, turntable } = window.__vm.Board;
        return [...boardRotation, ...turntable];
      });
    const [x, y] = await emptySpace(page);
    await touch("touchStart", [[x, y]]);
    try {
      for (let i = 1; i <= 4; i++) {
        await touch("touchMove", [[x + 10 * i, y - 10 * i]]);
      }
      expect(await page.evaluate(() => window.__vm.Board.rotating)).toBe(true);
      await page.evaluate(() =>
        window.dispatchEvent(
          new PointerEvent("pointercancel", { pointerType: "touch" })
        )
      );
      // (past the wait a missed release is ended after)
      await page.waitForTimeout(RELEASE_WAIT * 2);
      expect(await page.evaluate(() => window.__vm.Board.rotating)).toBe(true);
      const before = await rotation();
      for (let i = 5; i <= 8; i++) {
        await touch("touchMove", [[x + 10 * i, y - 10 * i]]);
      }
      expect(await page.evaluate(() => window.__vm.Board.rotating)).toBe(true);
      expect(await rotation()).not.toEqual(before);
    } finally {
      await touch("touchEnd", []);
    }
    await expect
      .poll(() => page.evaluate(() => window.__vm.Board.rotating))
      .toBe(false);
  } finally {
    await context.close();
  }
});

test("a tier waits while a hotkey turns the board, held down, and while a slider in Settings is", async ({
  page,
}) => {
  await sceneQuality(page);
  await show(page);
  await chooseQuality(page, "medium");
  await holdClock(page);
  await spyTier(page);
  let log;
  try {
    // Rotate Left's hotkey, held
    await page.keyboard.down("[");
    expect(await userBusy(page)).toBe(true);
    await setUI(page, "board3DQuality", "low");
    await sceneAtRest(page);
    await quietFor(page, QUIET_MS * 4);
    await quietFor(page, QUIET_MS * 4);
    expect(await userBusy(page)).toBe(true);
    expect(await pending(page)).toBe(true);
    await page.keyboard.up("[");
    expect(await userBusy(page)).toBe(false);
    await quietFor(page, QUIET_MS);
    await expect.poll(() => tierShown(page), { timeout: 60000 }).toBe("low");

    // Animation Speed's slider in Settings, held down
    await page.evaluate(() =>
      window.app.$router.push("/settings/board/view").then(
        () => null,
        () => null
      )
    );
    const slider = page
      .locator('[data-setting="ui:animationSpeed"]')
      .first()
      .locator('[role="slider"]');
    await expect(slider).toBeVisible();
    await expect(async () => {
      const box = await slider.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      if (!(await userBusy(page))) {
        await page.mouse.up();
        throw new Error("not held");
      }
    }).toPass({ timeout: 10000 });
    await setUI(page, "board3DQuality", "medium");
    await sceneAtRest(page);
    await quietFor(page, QUIET_MS * 4);
    await quietFor(page, QUIET_MS * 4);
    expect(await userBusy(page)).toBe(true);
    expect(await pending(page)).toBe(true);
    expect((await stats(page)).quality.tier).toBe("low");
    await page.mouse.up();
    expect(await userBusy(page)).toBe(false);
    await quietFor(page, QUIET_MS);
    await expect.poll(() => tierShown(page), { timeout: 60000 }).toBe("medium");
  } finally {
    await page.keyboard.up("[");
    await page.mouse.up();
    await page.evaluate(async () => {
      await window.app.$router.push("/").then(
        () => null,
        () => null
      );
      await window.app.$store.dispatch("ui/RESET_TRANSFORM");
    });
    await setUI(page, "animationSpeed", 1);
    log = await stopSpying(page);
  }
  const applied = named(log, "apply");
  expect(
    applied.map((entry) => entry.tier),
    JSON.stringify(log)
  ).toEqual(["low", "medium"]);
  applied.forEach((entry) =>
    expect(entry).toEqual(
      expect.objectContaining({ atRest: true, busy: false })
    )
  );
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
