// @ts-check
// Helpers for the 3D board's specs. Not a spec itself.
const { expect, openApp } = require("./helpers");

const setUI = (page, key, value) =>
  page.evaluate(
    ([key, value]) => window.app.$store.dispatch("ui/SET_UI", [key, value]),
    [key, value]
  );

// The 2D board as measure() reads it at 1280 x 582
const A = {
  space: { width: 1280, height: 582 },
  origin: { x: 640, y: 291 },
  width: 615.938,
  height: 523.7815,
  cols: [0, 476.844, 139.094],
  rows: [0, 46.9375, 476.844, 0, 0],
  em: 20.8687,
};

// Walks `expected`: toBeCloseTo for a number, itself for each entry of an
// array or object, toBe for anything else (null, booleans)
const expectClose = (actual, expected, digits, label = "") => {
  if (typeof expected === "number") {
    expect(actual, label).toBeCloseTo(expected, digits);
  } else if (expected && typeof expected === "object") {
    expect(actual, label).toBeTruthy();
    Object.keys(expected).forEach((key) =>
      expectClose(actual[key], expected[key], digits, `${label}.${key}`)
    );
  } else {
    expect(actual, label).toBe(expected);
  }
};

// The 3D board drawn cheaply, for tests that measure nothing it changes:
// smaller shadow maps, and no multisampling. BoardScene reads
// window.__sceneTest once, as it makes the scene, which it then keeps for
// the page; the app never sets it.
const CHEAP_SCENE = { shadowSize: 256, antialias: false };
// Has the page's scene drawn cheaply, or with `full` as the app draws it,
// at the Quality tier `tier` (which pins the tier Auto stands for, and so
// turns Auto off). Set before the scene is made; a page whose scene was made
// another way is opened again, for a scene made anew. With `auto`, no tier
// is pinned and Auto runs (autoQuality). (Without this, a page opened by
// helpers.js openApp pins Medium alone.)
const sceneQuality = async (
  page,
  { full = false, tier = "medium", auto = false } = {}
) => {
  const wanted = {
    ...(full ? {} : CHEAP_SCENE),
    ...(auto ? { autoQuality: true } : { quality: tier }),
  };
  const { made, current } = await page.evaluate(() => {
    const walk = (vm) =>
      vm.$options.name === "BoardScene"
        ? vm
        : vm.$children.map(walk).find(Boolean);
    const scene = walk(window.app);
    return {
      made: Boolean(scene && scene.scene),
      current: window.__sceneTest || null,
    };
  });
  if (made && JSON.stringify(current) !== JSON.stringify(wanted)) {
    await openApp(page, { timeout: 120000 });
  }
  await page.evaluate((options) => (window.__sceneTest = options), wanted);
};

// In each test that measures the scene's shadows or exact levels: its scene
// is drawn as the app draws it, multisampled, so that a renamed test can't
// drop to the cheap scene unseen
const expectFullQuality = async (page) =>
  expect(
    await page.evaluate(
      () =>
        document
          .querySelector(".board-scene-canvas")
          .getContext("webgl2")
          .getContextAttributes().antialias
    ),
    "the scene drawn at full quality"
  ).toBe(true);

/**
 * Put the board's view back as a fresh app has it, in 2D, for a page the
 * worker's tests share: the board view, the tilt (stored, and Board's own
 * copy, which a test may set alone), the zoom, the rotation mode and the
 * turntable's view, the transform, the projection, board animation, the 3D
 * settings (Quality too), and the tuning panel's overrides. A scene already
 * made keeps its context but has its clock, tuning and fill shadows set
 * back. Call it in `beforeEach`, so
 * that no test depends on what ran before it.
 */
async function resetView3D(page) {
  await page.evaluate(async () => {
    try {
      localStorage.removeItem("tune3d");
      localStorage.removeItem("tune3d-values");
    } catch (error) {
      // No storage: nothing was saved
    }
    const { state, dispatch } = window.app.$store;
    const defaults = state.ui.defaults;
    // Out of 3D first, so that nothing below is animated
    for (const key of ["board3D", "board25D"]) {
      await dispatch("ui/SET_UI", [key, defaults[key]]);
    }
    for (const key of [
      "boardRotation",
      "board3DZoom",
      "board3DRotation",
      "board3DTurntable",
      "board3DGrabFarSide",
      "boardTransform",
      "perspective",
      "animateBoard",
      "board3DBuried",
      "board3DFadeBuriedOpacity",
      "board3DQuality",
      "board3DAutoQuality",
    ]) {
      const value = defaults[key];
      await dispatch("ui/SET_UI", [
        key,
        Array.isArray(value) ? [...value] : value,
      ]);
    }
    // (0, not the app's defaults: helpers.js plainScene)
    for (const key of ["board3DStacking", "board3DSpotlight"]) {
      await dispatch("ui/SET_UI", [key, 0]);
    }
    const walk = (name) => {
      const find = (vm) =>
        vm.$options.name === name ? vm : vm.$children.map(find).find(Boolean);
      return find(window.app);
    };
    const board = walk("Board");
    if (board) {
      board.boardRotation = [...defaults.boardRotation];
    }
    const boardScene = walk("BoardScene");
    if (boardScene && boardScene.scene) {
      boardScene.scene.setTimeScale(1);
      boardScene.scene.setTuning({});
      boardScene.scene.setFillShadowsMoving(true);
    }
  });
}

// Tests that need a WebGL context skip where there is none. Where headless
// Chromium only has software rendering, WEBGL_ARGS="--use-angle=gl" runs them
// on the GPU: a spec calls this with its `test` at its top.
const useWebGLArgs = (test) => {
  if (process.env.WEBGL_ARGS) {
    test.use({
      launchOptions: async ({ launchOptions }, use) =>
        use({
          ...launchOptions,
          args: [
            ...(launchOptions.args || []),
            ...process.env.WEBGL_ARGS.split(" "),
          ],
        }),
    });
  }
};

const hasWebGL = (page) =>
  page.evaluate(() =>
    Boolean(document.createElement("canvas").getContext("webgl2"))
  );

// Chooses the board view ("2d", "2.5d" or "3d") as the setting does
const choose = (page, value) =>
  page.evaluate((value) => {
    const r = window.app.$settingsRegistry;
    return r.setValue(window.app.$store.dispatch, r.byId("ui:board3D"), value);
  }, value);
// The component with this name, as window.__vm[name]
const find = (page, name) =>
  page.evaluate((name) => {
    const walk = (vm) =>
      vm.$options.name === name ? vm : vm.$children.map(walk).find(Boolean);
    window.__vm = { ...(window.__vm || {}), [name]: walk(window.app) };
    return Boolean(window.__vm[name]);
  }, name);
const showing = (page) => page.locator(".board-space.board-scene");

// Whether a channel the scene draws (0-255, sRGB) is the colour it should
// be, seen from straight above: within 6 levels, or, both below 24, within
// 0.003 in linear light. The board's sheen (SURFACE_SPECULAR, materials.js)
// adds about 0.002 in linear light to every channel, which can't be seen,
// but sRGB stretches it to several levels near black only: aqua's b2, red 0,
// reads 7 (0.0021 linear) while its green and blue, 88 and 107, move by a
// level at most.
const SRGB_LEVELS = 6;
const NEAR_BLACK = 24;
const NEAR_BLACK_LINEAR = 0.003;
const linear = (level) => {
  const c = level / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
};
const channelMatches = (shown, wanted) =>
  Math.abs(shown - wanted) <= SRGB_LEVELS ||
  (shown < NEAR_BLACK &&
    wanted < NEAR_BLACK &&
    Math.abs(linear(shown) - linear(wanted)) < NEAR_BLACK_LINEAR);
const colorMatches = (shown, wanted) =>
  [0, 1, 2].every((c) => channelMatches(shown[c], wanted[c]));

const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toLinear = (level) => {
  const c = level / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
};
const toLevel = (value) => {
  const c =
    value <= 0.0031308
      ? value * 12.92
      : 1.055 * Math.pow(value, 1 / 2.4) - 0.055;
  return Math.round(Math.min(Math.max(c, 0), 1) * 255);
};

// Waits until the scene has drawn its first frame, whatever is still made
// behind it (for a test of what happens meanwhile; sceneAtRest waits for a
// finished scene)
const firstFrameDrawn = (page) =>
  expect
    .poll(
      () =>
        page.evaluate(() => {
          const vm = window.__vm && window.__vm.BoardScene;
          return Boolean(vm && vm.scene && vm.scene.stats().frames > 0);
        }),
      { timeout: 60000 }
    )
    .toBe(true);

// Waits until the scene has drawn nothing for a second, and nothing is
// still made behind its first frame, nor a frame asked for (a page the
// browser gives no frame, as while the GPU is busy, draws nothing either)
const sceneAtRest = async (page) => {
  let last = -1;
  let still = 0;
  await expect
    .poll(
      async () => {
        const { frames, background, frameRequested } = await page.evaluate(
          () => {
            const { scene } = window.__vm.BoardScene;
            return {
              ...scene.stats(),
              frameRequested: scene.snapshot().frameRequested,
            };
          }
        );
        // (and nothing still made behind the first frame)
        still =
          frames === last && !background && !frameRequested ? still + 1 : 0;
        last = frames;
        return still >= 2;
      },
      { timeout: 60000, intervals: [500] }
    )
    .toBe(true);
};

// From straight above, at full quality, on a 1600 x 1200 page (large
// squares, so that a border is a few pixels wide): pieces' colours in the
// 2D board and in the scene, as shown (the front canvas, where see-through
// pieces are drawn, over the scene's)
const topView = (page) => {
  // Into 3D, straight above, at rest
  const enter3D = async () => {
    await choose(page, "3d");
    await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
    await find(page, "Board");
    await find(page, "BoardScene");
    await expect
      .poll(() => page.evaluate(() => Boolean(window.__vm.BoardScene.scene)), {
        timeout: 30000,
      })
      .toBe(true);
    await page.evaluate(() => {
      window.__vm.Board.boardRotation = [0, 0];
    });
    await sceneAtRest(page);
  };
  // The scene's pixel at each [coord, inward]: on the top of the flat on
  // `coord`, `inward` squares in from its middle toward its left edge
  const pixels3D = (spots) =>
    page.evaluate(async (spots) => {
      const { camera, dimensions } = await window.app.$scene3d();
      const { scene, camera: cam } = window.__vm.BoardScene;
      const shot = scene.snapshot();
      const front = window.__vm.BoardScene.front();
      const ratio = front.width / front.getBoundingClientRect().width;
      const shown = ([x, y]) => {
        const back = scene.readPixel(x, y);
        const f = front
          .getContext("2d")
          .getImageData(
            Math.floor(x * ratio),
            Math.floor(y * ratio),
            1,
            1
          ).data;
        const a = f[3] / 255;
        return [0, 1, 2].map((c) => Math.round(f[c] * a + back[c] * (1 - a)));
      };
      return spots.map(([coord, inward = 0]) => {
        const { x, z } = shot.squares.find((q) => q.coord === coord);
        return shown(
          camera.project(cam, [x - inward, dimensions.FLAT_THICKNESS, z])
        );
      });
    }, spots);
  return { enter3D, pixels3D };
};

// For each spot { x, y, z, half }: the pixels the square patch of side
// 2·half on the plane y round (x, z) projects to, as shown (the front canvas
// over the scene's), drawn afresh: their mean in linear light (as sRGB
// levels, unrounded), the standard deviation of their luminance in levels,
// and each pixel row's mean luminance, from the top, and each column's, from
// the left. A half of 0 is the one pixel the point projects to. A spot with
// `plane` "x" or "z" is a patch upright on that plane through the point
// instead, `halves` [across, up] (else half each way). A spot with `grid`
// also gives each pixel's luminance, `grid` rows from the top (null outside
// the patch), and `at`, where the spot's point lies on that grid, in pixels
// from its top left corner. One frame is drawn for all of them. Needs
// window.__vm.BoardScene (topView's enter3D finds it).
const patches3D = (page, spots) =>
  page.evaluate(async (spots) => {
    const { camera } = await window.app.$scene3d();
    const { scene, camera: cam } = window.__vm.BoardScene;
    const front = window.__vm.BoardScene.front();
    const ratio = front.width / front.getBoundingClientRect().width;
    const linear = (level) => {
      const c = level / 255;
      return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    const level = (value) => {
      const c =
        value <= 0.0031308
          ? value * 12.92
          : 1.055 * Math.pow(value, 1 / 2.4) - 0.055;
      return Math.min(Math.max(c, 0), 1) * 255;
    };
    const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    // One frame drawn afresh, then every spot read from it in this same
    // task, while the drawing buffer still holds it: [r, g, b] by pixel,
    // row by row from the top
    scene.readPixel(0, 0);
    const gl = window.__vm.BoardScene.$el.getContext("webgl2");
    const readBack = (x0, y0, w, h) => {
      const data = new Uint8Array(w * h * 4);
      gl.readPixels(
        x0,
        gl.drawingBufferHeight - y0 - h,
        w,
        h,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        data
      );
      const pixels = [];
      for (let row = h - 1; row >= 0; row--) {
        for (let col = 0; col < w; col++) {
          const i = (row * w + col) * 4;
          pixels.push([data[i], data[i + 1], data[i + 2]]);
        }
      }
      return pixels;
    };
    return spots.map(
      ({ x, y, z, half = 0, plane = "y", halves = null, grid = false }) => {
        const [a, b] = halves || [half, half];
        half = Math.max(a, b);
        // The patch's corners on the drawing buffer, in order round it
        const corners = [
          [-a, -b],
          [a, -b],
          [a, b],
          [-a, b],
        ].map(([u, v]) =>
          camera
            .project(
              cam,
              plane === "x"
                ? [x, y + v, z + u]
                : plane === "z"
                ? [x + u, y + v, z]
                : [x + u, y, z + v]
            )
            .map((value) => value * ratio)
        );
        const xs = corners.map((p) => p[0]);
        const ys = corners.map((p) => p[1]);
        const x0 = Math.floor(Math.min(...xs));
        const y0 = Math.floor(Math.min(...ys));
        const x1 = Math.max(x0 + 1, Math.ceil(Math.max(...xs)));
        const y1 = Math.max(y0 + 1, Math.ceil(Math.max(...ys)));
        const w = x1 - x0;
        const h = y1 - y0;
        const back = readBack(x0, y0, w, h);
        const fore = front.getContext("2d").getImageData(x0, y0, w, h).data;
        // Whether a pixel's middle is inside the patch (a convex quad), or,
        // for a point, the one pixel
        const cross = (a, b, p) =>
          (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
        const inside = (p) => {
          if (half <= 0) return true;
          const signs = corners.map((a, i) =>
            Math.sign(cross(a, corners[(i + 1) % 4], p))
          );
          return signs.every((s) => s >= 0) || signs.every((s) => s <= 0);
        };
        const sum = [0, 0, 0];
        const lums = [];
        const rows = [];
        const colSums = new Array(w).fill(0);
        const colCounts = new Array(w).fill(0);
        const pixels = [];
        for (let row = 0; row < h; row++) {
          let rowSum = 0;
          let rowCount = 0;
          pixels.push(new Array(w).fill(null));
          for (let col = 0; col < w; col++) {
            if (!inside([x0 + col + 0.5, y0 + row + 0.5])) continue;
            const i = row * w + col;
            const a = fore[i * 4 + 3] / 255;
            const rgb = [0, 1, 2].map(
              (c) => fore[i * 4 + c] * a + back[i][c] * (1 - a)
            );
            rgb.forEach((v, c) => (sum[c] += linear(v)));
            const l = luminance(rgb);
            pixels[row][col] = l;
            lums.push(l);
            rowSum += l;
            rowCount++;
            colSums[col] += l;
            colCounts[col]++;
          }
          if (rowCount) rows.push(rowSum / rowCount);
        }
        const cols = colSums
          .map((total, col) => (colCounts[col] ? total / colCounts[col] : null))
          .filter((value) => value !== null);
        const n = lums.length;
        const meanLum = lums.reduce((s, l) => s + l, 0) / n;
        const sd = Math.sqrt(
          lums.reduce((s, l) => s + (l - meanLum) ** 2, 0) / n
        );
        const result = { mean: sum.map((s) => level(s / n)), sd, rows, cols };
        if (grid) {
          const point = camera
            .project(cam, [x, y, z])
            .map((value) => value * ratio);
          result.grid = pixels;
          result.at = [point[0] - x0, point[1] - y0];
        }
        return result;
      }
    );
  }, spots);

// Sets the global material set and waits for the scene to be at rest
const setMaterials = async (page, set) => {
  await setUI(page, "board3DMaterials", set);
  await sceneAtRest(page);
};

// "software" where the page's WebGL is SwiftShader's, else "gpu"
const rendererKind = (page) =>
  page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl2");
    const info = gl && gl.getExtension("WEBGL_debug_renderer_info");
    const name = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "";
    return /SwiftShader/i.test(name) ? "software" : "gpu";
  });

// Adds `theme` to the custom themes and selects it. The test's afterEach
// takes it out again and selects classic.
const saveTheme = (page, theme) =>
  page.evaluate(async (theme) => {
    const { state, dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", [
      "themes",
      [...state.ui.themes.filter((t) => t.id !== theme.id), theme],
    ]);
    await dispatch("ui/SET_UI", ["themeID", theme.id]);
  }, theme);

// Holds the scene's clock still at the first frame at which the piece
// `id`, as drawn, passes `when` (an expression of `p`, the piece, and
// `shot`, the scene's snapshot); true if it was caught and still passes as
// drawn where it is held, false if it ran past or came to rest first.
// `slow` is a list of [expression, seconds]: from the first frame at which
// the piece passes an expression, the last of them it passes, the clock is
// set so that each frame moves it on by that many seconds of its motion,
// however long the frames take. `scene` is an expression for the scene:
// buildScene's (board-3d.spec.js) unless given, or the app's. Watched in
// the page, frame by frame: polled from here, a round trip slow under load
// could miss a short stretch of its way, the piece meanwhile carrying on
// past it; and under software rendering a frame can take most of a second,
// which at the test's own slowed clock still moves it past a stretch that
// short. (A motion that has to be slowed from its very start is started
// with the clock held still: this takes it on from the first frame, and
// does not take a first frame with nothing moving yet as its end.)
const holdWhen = (page, id, when, slow = [], scene = "window.__scene.scene") =>
  page.evaluate(
    ([id, when, slow, sceneOf]) =>
      new Promise((resolve, reject) => {
        const scene = new Function(`return ${sceneOf}`)();
        const passes = new Function("p", "shot", `return Boolean(${when})`);
        const stages = slow.map(([test, step]) => [
          new Function("p", "shot", `return Boolean(${test})`),
          step,
        ]);
        let last = null;
        // (an expression that throws, or a piece not drawn, fails the
        // test at once rather than leaving it to time out)
        const look = (now) => {
          try {
            watch(now);
          } catch (error) {
            reject(error);
          }
        };
        const pieceIn = (shot) => {
          const p = shot.pieces.find((p) => p.id === id);
          if (!p) {
            throw new Error(`no piece ${id} drawn`);
          }
          return p;
        };
        const watch = (now) => {
          const shot = scene.snapshot();
          const p = pieceIn(shot);
          if (passes(p, shot)) {
            // Held, and drawn where it is held: the clock ran on a little
            // past the frame drawn last (by a step at most, if slowed), so
            // it is looked at again there
            scene.setTimeScale(0);
            scene.drawNow();
            const held = scene.snapshot();
            resolve(passes(pieceIn(held), held));
            return;
          }
          if (!scene.stats().moving && last !== null) {
            resolve(false);
            return;
          }
          const stage = stages.filter(([test]) => test(p, shot)).pop();
          if (stage) {
            // (held still until a frame's length is known)
            scene.setTimeScale(
              last === null
                ? 0
                : stage[1] / Math.max((now - last) / 1000, 0.001)
            );
          }
          last = now;
          requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }),
    [id, when, slow, scene]
  );

// Plays `steps` on the scene (`scene`, an expression; buildScene's unless
// given) frame by frame, on a clock the test moves on: performance.now is
// held, and moved on `step` seconds before each frame, which is then drawn
// at once. `steps` is a list of [when, act]: at the first frame at which the
// piece `id`, as drawn, passes `when` (an expression of `p`, the piece, and
// `shot`, the scene's snapshot), `act` (code run in the page, which may give
// a promise) is run, and the frames go on with the next; after the last,
// until nothing moves. Resolves to { frames, done }: each frame's `p`, the
// piece as drawn; `shade`, its contact shade's opacity on the board (0 for
// none); `contact`, the opacity of the stack contact it makes on a piece
// under it (0 for none); `contacts`, the snapshot's stackContacts; and
// `others`, the pieces of the ids `others` as drawn, by id; with `done`, how
// many steps were acted on.
const shadeFrames = (
  page,
  id,
  steps,
  { scene = "window.__scene.scene", step = 0.01, most = 3000, others = [] } = {}
) =>
  page.evaluate(
    async ([id, steps, sceneOf, step, most, others]) => {
      const scene = new Function(`return ${sceneOf}`)();
      const tests = steps.map(([when, act]) => [
        new Function("p", "shot", `return Boolean(${when})`),
        new Function(act),
      ]);
      const now = performance.now.bind(performance);
      let t = now();
      performance.now = () => t;
      const frames = [];
      let done = 0;
      try {
        for (let i = 0; i < most; i++) {
          scene.drawNow();
          const shot = scene.snapshot();
          const p = shot.pieces.find((p) => p.id === id);
          if (!p) {
            throw new Error(`no piece ${id} drawn`);
          }
          const shade = shot.shades.find((s) => s.id === id);
          const contact = shot.stackContacts.find((c) => c.upper === id);
          frames.push({
            p,
            shade: shade ? shade.opacity : 0,
            contact: contact ? contact.opacity : 0,
            contacts: shot.stackContacts,
            others: Object.fromEntries(
              others.map((other) => [
                other,
                shot.pieces.find((p) => p.id === other),
              ])
            ),
          });
          if (done < tests.length && tests[done][0](p, shot)) {
            await tests[done][1]();
            done++;
            // (what the app does with it, on its own clock)
            await new Promise((resolve) => setTimeout(resolve, 50));
          } else if (done >= tests.length && !scene.stats().moving) {
            break;
          }
          t += step * 1000;
        }
      } finally {
        performance.now = now;
      }
      return { frames, done };
    },
    [id, steps, scene, step, most, others]
  );

// Holds the scene's clock (`scene`, an expression; buildScene's unless
// given) as shadeFrames does: performance.now is held, and moved on `step`
// seconds before each frame, which is drawn at once, until the piece `id`,
// as drawn, passes `when` (an expression of `p`, the piece, and `shot`, the
// scene's snapshot). The clock stays held there, every frame drawn as it is
// then, until letClockGo. True if the piece was caught; false if nothing
// animates any more first, or `most` frames pass. No frame's length counts,
// as it does for holdWhen's slowed clock: the same under software rendering
// as on the GPU. `slow` is a list of [expression, seconds], as holdWhen's:
// from the first frame at which the piece passes one, the last of them it
// passes, each frame moves the clock on by that many seconds instead.
const holdClockWhen = (
  page,
  id,
  when,
  { scene = "window.__scene.scene", step = 0.002, slow = [], most = 3000 } = {}
) =>
  page.evaluate(
    ([id, when, sceneOf, step, slow, most]) => {
      const scene = new Function(`return ${sceneOf}`)();
      const passes = new Function("p", "shot", `return Boolean(${when})`);
      const stages = slow.map(([test, seconds]) => [
        new Function("p", "shot", `return Boolean(${test})`),
        seconds,
      ]);
      if (!window.__realNow) {
        window.__realNow = performance.now.bind(performance);
      }
      let t = window.__realNow();
      performance.now = () => t;
      scene.setTimeScale(1);
      for (let i = 0; i < most; i++) {
        scene.drawNow();
        const shot = scene.snapshot();
        const p = shot.pieces.find((p) => p.id === id);
        if (!p) {
          throw new Error(`no piece ${id} drawn`);
        }
        if (passes(p, shot)) {
          return true;
        }
        if (!scene.stats().animating) {
          return false;
        }
        const stage = stages.filter(([test]) => test(p, shot)).pop();
        t += (stage ? stage[1] : step) * 1000;
      }
      return false;
    },
    [id, when, scene, step, slow, most]
  );
// Lets the clock holdClockWhen held run on from where it was held, at time
// scale `scale`; does nothing to a clock not held but set its scale
const letClockGo = (page, scale = 1, scene = "window.__scene.scene") =>
  page.evaluate(
    ([sceneOf, scale]) => {
      const scene = new Function(`return ${sceneOf}`)();
      // (stopped first, so that it neither jumps nor runs back as the real
      // time comes back)
      if (scene) scene.setTimeScale(0);
      if (window.__realNow) {
        performance.now = window.__realNow;
        delete window.__realNow;
      }
      if (scene) scene.setTimeScale(scale);
    },
    [scene, scale]
  );

// How far a flat or wall (a drawn piece) stands: 0 lying, 1 standing
const standOf = (p) =>
  p.stand !== undefined ? p.stand : p.kind === "wall" ? 1 : 0;
// How far `upper` (a drawn piece) is from lying on `lower`, as the scene
// grades their stack contact: up over its top (as it stands), or out to the
// side over the outer half of their footprints' overlap (SELECTED_LIFT at its
// edge), whichever is more; null if their footprints do not overlap.
// `dims`: the scene's dimensions
const contactGap = (upper, lower, dims) => {
  const half = ({ kind, scale = 1 }) =>
    ((kind === "cap" ? dims.CAP_DIAMETER : dims.FLAT_SIZE) / 2) * scale;
  const near = half(upper) + half(lower);
  const off = Math.max(
    Math.abs(upper.x - lower.x),
    Math.abs(upper.z - lower.z)
  );
  if (off >= near) {
    return null;
  }
  const a = (standOf(lower) * Math.PI) / 2;
  const top =
    lower.y +
    (lower.kind === "cap"
      ? dims.PIECE_HEIGHT.cap
      : (dims.FLAT_THICKNESS - 2 * dims.FLAT_RADIUS) * Math.cos(a) +
        (dims.FLAT_SIZE - 2 * dims.FLAT_RADIUS) * Math.sin(a) +
        2 * dims.FLAT_RADIUS) *
      (lower.scale === undefined ? 1 : lower.scale);
  return Math.max(
    0,
    upper.y - top,
    dims.SELECTED_LIFT * ((2 * off) / near - 1)
  );
};
// The stack contact `upper` makes on `lower` in a shadeFrames frame (0 for
// none)
const contactIn = ({ contacts }, lower, upper) => {
  const contact = contacts.find((c) => c.id === lower && c.upper === upper);
  return contact ? contact.opacity : 0;
};
// The shadeFrames frames in a row, `upper` drawn over `lower` in either, at
// which the contact `upper` makes on `lower` changes by more than the gap
// between them (contactGap) does, over SELECTED_LIFT, plus the change in how
// far `lower` stands, give or take 1e-6. The pieces as drawn are each
// frame's `others`, `p` the frame's own piece.
const contactJumps = (frames, lower, upper, dims) =>
  frames.slice(1).flatMap((b, i) => {
    const a = frames[i];
    const drawn = (frame, id) =>
      frame.others[id] || (frame.p.id === id ? frame.p : null);
    const gap = (frame) => {
      const u = drawn(frame, upper);
      const l = drawn(frame, lower);
      return u && l ? contactGap(u, l, dims) : null;
    };
    // (clear of it in one of them: as far as no contact)
    const [ga, gb] = [gap(a), gap(b)];
    if (ga === null && gb === null) {
      return [];
    }
    const far = (g) => (g === null ? dims.SELECTED_LIFT : g);
    const change = Math.abs(
      contactIn(b, lower, upper) - contactIn(a, lower, upper)
    );
    const allowed =
      Math.abs(far(gb) - far(ga)) / dims.SELECTED_LIFT +
      Math.abs(standOf(drawn(b, lower)) - standOf(drawn(a, lower))) +
      1e-6;
    return change > allowed
      ? [
          `frame ${i + 1}: ${upper} on ${lower} ${contactIn(
            a,
            lower,
            upper
          ).toFixed(3)} at gap ${far(ga).toFixed(3)} to ${contactIn(
            b,
            lower,
            upper
          ).toFixed(3)} at gap ${far(gb).toFixed(3)}`,
        ]
      : [];
  });

module.exports = {
  contactGap,
  contactIn,
  contactJumps,
  shadeFrames,
  holdWhen,
  holdClockWhen,
  letClockGo,
  rgbOf,
  toLinear,
  toLevel,
  sceneAtRest,
  firstFrameDrawn,
  topView,
  patches3D,
  setMaterials,
  rendererKind,
  saveTheme,
  channelMatches,
  colorMatches,
  setUI,
  A,
  expectClose,
  CHEAP_SCENE,
  sceneQuality,
  expectFullQuality,
  resetView3D,
  useWebGLArgs,
  hasWebGL,
  choose,
  find,
  showing,
};
