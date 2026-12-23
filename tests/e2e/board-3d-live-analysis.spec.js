// @ts-check
// A running engine on the 3D board: each update it sends (what tei.js's
// throttled flush commits: analysis/SET_BOT_POSITION and SET_BOT_STATE)
// costs the scene a few floats rewritten in buffers it keeps, not new
// geometry; and the evaluation bar lets the frame loop stop.
//
// Counted, not timed: WebGL calls (through WebGL2RenderingContext's
// prototype, put back after each test), the scene's own counters
// (stats().suggestionGeometries, three.js's renderer.info.memory) and the
// frames it draws.
const { test, expect, openApp, loadPTN } = require("./helpers");
const {
  setUI,
  resetView3D,
  useWebGLArgs,
  hasWebGL,
  choose,
  find,
  showing,
  sceneQuality,
  sceneAtRest,
} = require("./scene-helpers");
const { STACKS_PTN } = require("./analysis-helpers");

useWebGLArgs(test);
test.setTimeout(180000);

// The bytes one update that moves only the strengths may send to the GPU.
// Measured: 457,788 with these five moves (two arrows, three placements),
// which is their vertices' positions and alphas rewritten in place (a
// placement's size goes with its strength); at BASE, about 2.4 MB in 22 new
// buffers. Bar: that and about 12%.
const STRENGTH_BYTES = 500 * 1024;
// And at least: the placements' positions move with their strengths, so an
// update that sent less would have rewritten none of them. Measured: at
// least 312,636 in an update (354,108 faded); bar: about 80% of that.
const STRENGTH_LEAST = 250 * 1024;
// The same with each change faded (animateBoard on): the rewrite and a step
// of the fade's alphas. Measured: 403,152; bar: that and about 12%.
const FADED_BYTES = 440 * 1024;
// One that changes the moves themselves: no new buffer once the buffers
// have room, and no more bytes than the changed vertices hold. Measured: at
// most 1,728,656, of which 88,800 are the balls that join a stack move's
// arcs; bar: that and about 12%.
const MOVE_BYTES = 1890 * 1024;
// How far the bar's edge may stay from where it is going, in device pixels
// (evalBar.js STILL_PIXELS)
const STILL_PIXELS = 0.5;

const MOVES = ["4c2+112", "a1", "Sb5", "Cd4", "e3<"];

test.beforeEach(async ({ page }) => {
  await openApp(page); // in 2D
  test.skip(!(await hasWebGL(page)), "no WebGL here");
  await resetView3D(page);
  await setUI(page, "showAnalysisBoard", true);
  // (what the tests change in the analysis store, put back after)
  await page.evaluate(() => {
    const { botID, analysisSource } = window.app.$store.state.analysis;
    window.__analysisKept = { botID, analysisSource };
  });
});

test.afterEach(async ({ page }) => {
  await page.evaluate(() => {
    const kept = window.__glKept;
    if (kept) {
      Object.entries(kept).forEach(
        ([name, fn]) => (WebGL2RenderingContext.prototype[name] = fn)
      );
      delete window.__glKept;
      delete window.__glCount;
    }
    if (window.__realNow) {
      performance.now = window.__realNow;
      delete window.__realNow;
    }
    const scene = window.__vm && window.__vm.BoardScene;
    if (scene && scene.scene) scene.scene.setTimeScale(1);
    window.app.$store.commit("game/SET_EVAL", null);
  });
  await setUI(page, "animateBoard", true);
  await setUI(page, "showEval", true);
  await setUI(page, "boardEvalBar", true);
  await setUI(page, "showAnalysisBoard", true);
  // The analysis store as it was, and the view (2D, its tilt, its zoom)
  await page.evaluate(async () => {
    const kept = window.__analysisKept;
    if (!kept) return;
    const store = window.app.$store;
    store.commit("analysis/SET", ["botID", kept.botID]);
    if (store.state.analysis.analysisSource !== kept.analysisSource) {
      await store.dispatch("analysis/SET", [
        "analysisSource",
        kept.analysisSource,
      ]);
    }
    delete window.__analysisKept;
  });
  await resetView3D(page);
});

// Into 3D at `tier`, at rest, tilted
const enter3D = async (page, tier = "medium") => {
  await sceneQuality(page, { tier });
  await setUI(page, "showAnalysisBoard", true);
  await setUI(page, "board3DRotation", "tilt");
  await choose(page, "3d");
  await expect(showing(page)).toHaveCount(1, { timeout: 60000 });
  await find(page, "Board");
  await find(page, "BoardScene");
  await expect
    .poll(() => page.evaluate(() => Boolean(window.__vm.BoardScene.scene)), {
      timeout: 60000,
    })
    .toBe(true);
  await page.evaluate(() => (window.__vm.Board.boardRotation = [0, 0.65]));
  await sceneAtRest(page);
};

// Counts WebGL calls from now on, and the bytes sent with bufferData and
// bufferSubData (as much of the source as is sent)
const countGL = (page) =>
  page.evaluate(() => {
    const proto = WebGL2RenderingContext.prototype;
    const count = (window.__glCount = { bytes: 0 });
    window.__glKept = {};
    const sent = (data, offset, length) => {
      if (typeof data === "number") return data;
      if (!data || data.byteLength === undefined) return 0;
      const size = data.BYTES_PER_ELEMENT || 1;
      return length ? length * size : data.byteLength - (offset || 0) * size;
    };
    [
      "createBuffer",
      "deleteBuffer",
      "createVertexArray",
      "deleteVertexArray",
      "bufferData",
      "bufferSubData",
      "compileShader",
    ].forEach((name) => {
      const original = proto[name];
      window.__glKept[name] = original;
      proto[name] = function (...args) {
        count[name] = (count[name] || 0) + 1;
        if (name === "bufferData")
          count.bytes += sent(args[1], args[3], args[4]);
        if (name === "bufferSubData") {
          count.bytes += sent(args[2], args[3], args[4]);
        }
        return original.apply(this, args);
      };
    });
  });
const glCount = (page) =>
  page.evaluate(() => {
    const count = { ...window.__glCount };
    Object.keys(window.__glCount).forEach((key) => (window.__glCount[key] = 0));
    return count;
  });

// What tei.js's flush commits for one update: the moves (ptn texts, best
// first) with their evaluations, and the bot's state. Then the frame that
// shows it, drawn at once. With `later`, the held clock (holdClock) first
// moved on that many seconds, with no frame between.
const give = (page, moves, k = 1, later = 0) =>
  page.evaluate(
    async ({ moves, k, later }) => {
      if (later) window.__t += later * 1000;
      const store = window.app.$store;
      const Ply = new window.Game({ ptn: '[Size "5"]\n\n1. a1' }).plies[0]
        .constructor;
      const { position } = store.state.game;
      store.commit("analysis/SET", ["botID", "tiltak"]);
      if (store.state.analysis.analysisSource !== "engines") {
        await store.dispatch("analysis/SET", ["analysisSource", "engines"]);
      }
      store.commit("analysis/SET_BOT_POSITION", {
        botID: "tiltak",
        tps: position.tps,
        suggestions: Object.freeze(
          moves.map(([ptn, evaluation]) => ({
            ply: new Ply(ptn, {
              id: null,
              player: position.turn,
              color: position.color,
            }),
            followingPlies: [],
            evaluation,
            nodes: k * 50000,
            depth: 4 + Math.floor(k / 10),
            time: k * 150,
          }))
        ),
      });
      store.commit("analysis/SET_BOT_STATE", {
        botID: "tiltak",
        changes: {
          isRunning: true,
          tps: position.tps,
          nodes: k * 50000,
          nps: 300000,
          depth: 4 + Math.floor(k / 10),
          time: k * 150,
        },
      });
      await window.app.$nextTick();
      window.__vm.BoardScene.scene.drawNow();
    },
    { moves, k, later }
  );

const stats = (page) =>
  page.evaluate(() => {
    const { scene } = window.__vm.BoardScene;
    const { suggestionGeometries, memory, frames, programs, suggestions } =
      scene.stats();
    const shot = scene.snapshot();
    return JSON.parse(
      JSON.stringify({
        suggestionGeometries,
        memory,
        frames,
        programs,
        suggestions,
        waiting: shot.suggestionsWaiting,
        shapes: shot.suggestions,
      })
    );
  });

// The moves at the evaluations of update `k`: the same moves, each
// evaluation drifting, never past the next (a change of order changes
// which shape is drawn where: see the next test)
const drifting = (k) =>
  MOVES.map((ptn, i) => [
    ptn,
    Math.round(30 - i * 9 + 4 * Math.sin(k / 2 + i)),
  ]);

// The scene's clock in the test's hands (performance.now, put back after
// each test): it moves only as `tick` moves it
const holdClock = (page) =>
  page.evaluate(() => {
    window.__realNow = performance.now.bind(performance);
    window.__t = window.__realNow();
    performance.now = () => window.__t;
  });
const tick = (page, seconds) =>
  page.evaluate((seconds) => (window.__t += seconds * 1000), seconds);

for (const animated of [false, true]) {
  test(`an update that moves only the strengths makes no buffer and no geometry${
    animated ? ", faded" : ""
  }`, async ({ page }) => {
    await loadPTN(page, STACKS_PTN);
    await enter3D(page);
    // Off: each update shown at once, with no fade between. On: each
    // update a seventh of a second on, as tei.js's flush sends them, its
    // fade stepped that far by the frame that shows it
    await setUI(page, "animateBoard", animated);
    // (the evaluation bar, whose slide the held clock would hold, apart:
    // it has tests of its own below)
    await setUI(page, "boardEvalBar", false);
    await give(page, drifting(0));
    await sceneAtRest(page);
    if (animated) await holdClock(page);
    const before = await stats(page);
    expect(before.suggestions).toEqual({ arrows: 2, pieces: 3, badges: 4 });
    await countGL(page);
    const UPDATES = 8;
    const strengths = new Set();
    let least = Infinity;
    let total = 0;
    for (let k = 1; k <= UPDATES; k++) {
      await give(page, drifting(k), k, animated ? 1 / 7 : 0);
      const { shapes } = await stats(page);
      strengths.add(JSON.stringify(shapes.pieces.map((p) => p.strength)));
      const gl = await glCount(page);
      [
        "createBuffer",
        "deleteBuffer",
        "createVertexArray",
        "bufferData",
      ].forEach((name) =>
        expect(gl[name] || 0, `${name}: ${JSON.stringify(gl)}`).toBe(0)
      );
      expect(gl.compileShader || 0).toBe(0);
      least = Math.min(least, gl.bytes);
      total += gl.bytes;
    }
    const after = await stats(page);
    // (the strengths did move)
    expect(strengths.size).toBeGreaterThan(UPDATES / 2);
    expect(after.suggestions).toEqual(before.suggestions);
    // No geometry built, nothing compiled
    expect(after.suggestionGeometries).toBe(before.suggestionGeometries);
    expect(after.memory).toEqual(before.memory);
    expect(after.programs).toBe(before.programs);
    // and the vertices rewritten in place, only what changed sent, but
    // that sent in every update
    console.log(
      `bytes per strength update${animated ? ", faded" : ""}: ${
        total / UPDATES
      }, least ${least}`
    );
    expect(total / UPDATES).toBeLessThanOrEqual(
      animated ? FADED_BYTES : STRENGTH_BYTES
    );
    expect(least).toBeGreaterThanOrEqual(STRENGTH_LEAST);
  });
}

test("an update that changes the moves is bounded", async ({ page }) => {
  await loadPTN(page, STACKS_PTN);
  await enter3D(page);
  await setUI(page, "animateBoard", false);
  const SETS = [
    drifting(0),
    [
      ["e3<", 20],
      ["Cd4", 10],
    ],
    [
      ["4c2+112", 30],
      ["c2+", 25],
      ["a1", 20],
      ["Sb5", 10],
      ["Cd4", 5],
      ["e3<", 0],
      ["b2", -5],
    ],
    [["a1", 0]],
  ];
  // Once round, so that the buffers are as large as these need
  for (const set of SETS) {
    await give(page, set);
  }
  await sceneAtRest(page);
  await countGL(page);
  const before = await stats(page);
  let most = { createBuffer: 0, bytes: 0 };
  for (const set of [...SETS.slice(1), SETS[0]]) {
    await give(page, set);
    const gl = await glCount(page);
    most = {
      createBuffer: Math.max(most.createBuffer, gl.createBuffer || 0),
      bytes: Math.max(most.bytes, gl.bytes),
    };
  }
  console.log(`a change of moves, at most: ${JSON.stringify(most)}`);
  expect(most.bytes).toBeLessThanOrEqual(MOVE_BYTES);
  // and, the buffers large enough already, none made at all
  expect(most.createBuffer).toBe(0);
  expect((await stats(page)).suggestionGeometries).toBe(
    before.suggestionGeometries
  );
});

test("the same suggestions again ask for no frame", async ({ page }) => {
  await loadPTN(page, STACKS_PTN);
  await enter3D(page);
  await give(page, drifting(3));
  await sceneAtRest(page);
  const { frames } = await stats(page);
  // The same moves at the same evaluations, the bot further on
  await page.evaluate(() => {
    window.__vm.BoardScene.scene.__drawNow =
      window.__vm.BoardScene.scene.drawNow;
    window.__vm.BoardScene.scene.drawNow = () => {};
  });
  try {
    await give(page, drifting(3), 7);
    const after = await stats(page);
    expect(after.waiting).toBe(false);
    expect(after.frames).toBe(frames);
  } finally {
    await page.evaluate(() => {
      const { scene } = window.__vm.BoardScene;
      scene.drawNow = scene.__drawNow;
      delete scene.__drawNow;
    });
  }
});

// ---- The evaluation bar ----

const bar = (page) =>
  page.evaluate(() =>
    JSON.parse(
      JSON.stringify(window.__vm.BoardScene.scene.snapshot().evalBar || null)
    )
  );
// The bar once it has stopped moving, as the scene judges it: neither
// sliding nor fading
const barAtRest = async (page) => {
  let shown = null;
  await expect
    .poll(
      async () => {
        const { moving, bar } = await page.evaluate(() => {
          const shot = window.__vm.BoardScene.scene.snapshot();
          return JSON.parse(
            JSON.stringify({
              moving: shot.evalBarMoving,
              bar: shot.evalBar || null,
            })
          );
        });
        shown = bar;
        return moving;
      },
      { timeout: 30000 }
    )
    .toBe(false);
  return shown;
};
// The pixels drawn per point of evaluation where player 1's segment ends
// (at `to`, 0 to 1 along the panel), as the 3D camera shows it: tilt,
// perspective and zoom in it (an evaluation of 100 fills the panel)
const pixelsPerPoint = (page, to) =>
  page.evaluate(async (to) => {
    const { camera, dimensions } = await window.app.$scene3d();
    const { scene, camera: cam } = window.__vm.BoardScene;
    const { box, vertical } = scene.snapshot().evalBar;
    const y = dimensions.INSET_LIFT * 2;
    const at = (v) =>
      camera.project(
        cam,
        vertical
          ? [box.x0 + v * (box.x1 - box.x0), y, (box.z0 + box.z1) / 2]
          : [(box.x0 + box.x1) / 2, y, box.z1 - v * (box.z1 - box.z0)]
      );
    const [a, b] = [at(to - 0.005), at(to + 0.005)];
    return (
      Math.hypot(b[0] - a[0], b[1] - a[1]) * scene.stats().quality.pixelRatio
    );
  }, to);
const setEval = (page, evaluation) =>
  page.evaluate(async (evaluation) => {
    window.app.$store.commit("game/SET_EVAL", evaluation);
    await window.app.$nextTick();
  }, evaluation);
const moving = (page) =>
  page.evaluate(() => window.__vm.BoardScene.scene.snapshot().evalBarMoving);

test.describe("the evaluation bar", () => {
  test.beforeEach(async ({ page }) => {
    await setUI(page, "showEval", true);
    await setUI(page, "boardEvalBar", true);
    await setUI(page, "showAnalysisBoard", false);
  });

  test("a change it would not show starts no slide", async ({ page }) => {
    await loadPTN(page, STACKS_PTN);
    await enter3D(page);
    await setEval(page, 40);
    const shown = await barAtRest(page);
    expect(shown.segments[0].to).toBeCloseTo(0.4, 6);
    await sceneAtRest(page);
    const per = await pixelsPerPoint(page, 0.4);
    const { frames } = (await stats(page)) || {};
    // Under STILL_PIXELS: the bar stays, no slide, no frame
    await setEval(page, 40 + (STILL_PIXELS * 0.8) / per);
    expect(await moving(page)).toBe(false);
    expect((await stats(page)).frames).toBe(frames);
    expect((await bar(page)).segments[0].to).toBeCloseTo(0.4, 6);
    // A whole device pixel: it slides there
    await setEval(page, 40 + 1 / per);
    expect(await moving(page)).toBe(true);
    expect((await barAtRest(page)).segments[0].to).toBeCloseTo(
      0.4 + 1 / per / 100,
      6
    );
  });

  test("a new evaluation while it slides takes the slide on, not anew", async ({
    page,
  }) => {
    await loadPTN(page, STACKS_PTN);
    await enter3D(page);
    await setEval(page, 40);
    await barAtRest(page);
    await sceneAtRest(page);
    // The scene's clock in our hands
    await page.evaluate(() => {
      window.__realNow = performance.now.bind(performance);
      window.__t = window.__realNow();
      performance.now = () => window.__t;
    });
    const at = (page, seconds) =>
      page.evaluate((seconds) => {
        window.__t += seconds * 1000;
        window.__vm.BoardScene.scene.drawNow();
        return window.__vm.BoardScene.scene.snapshot().evalBar.segments[0].to;
      }, seconds);
    await setEval(page, 60);
    const early = await at(page, 0.1);
    expect(early).toBeGreaterThan(0.4);
    expect(early).toBeLessThan(0.6);
    // On its way, it is sent further: on from where it is, no jump
    await setEval(page, 80);
    const after = await at(page, 0);
    expect(Math.abs(after - early)).toBeLessThan(1e-6);
    // and it ends when the slide it was on would have (SLIDE_DURATION,
    // 0.3 s, from the first)
    expect(await at(page, 0.2)).toBeCloseTo(0.8, 6);
    expect(await moving(page)).toBe(false);
  });

  test("the pixels it measures are those the 3D camera draws, zoomed", async ({
    page,
  }) => {
    await loadPTN(page, STACKS_PTN);
    await enter3D(page);
    await setEval(page, 40);
    await barAtRest(page);
    await setUI(page, "board3DZoom", 3);
    await sceneAtRest(page);
    await barAtRest(page);
    const per = await pixelsPerPoint(page, 0.4);
    const { frames } = await stats(page);
    // Under STILL_PIXELS as drawn: no slide, no frame
    await setEval(page, 40 + (STILL_PIXELS * 0.8) / per);
    expect(await moving(page)).toBe(false);
    expect((await stats(page)).frames).toBe(frames);
    // A whole pixel as drawn, zoomed in (a third of one, as the 2D layout
    // measures): it slides there
    await setEval(page, 40 + 1 / per);
    expect(await moving(page)).toBe(true);
    expect((await barAtRest(page)).segments[0].to).toBeCloseTo(
      0.4 + 1 / per / 100,
      6
    );
  });

  // One update as tei.js's flush commits it, the bar's evaluation `value`,
  // and whether the scene then asks for a frame (once the store's watchers
  // have given the board what changed)
  const update = (page, value, k) =>
    page.evaluate(
      async ({ value, k }) => {
        const store = window.app.$store;
        const Ply = new window.Game({ ptn: '[Size "5"]\n\n1. a1' }).plies[0]
          .constructor;
        const { position } = store.state.game;
        store.commit("analysis/SET_BOT_POSITION", {
          botID: "tiltak",
          tps: position.tps,
          suggestions: Object.freeze([
            {
              ply: new Ply("a1", {
                id: null,
                player: position.turn,
                color: position.color,
              }),
              followingPlies: [],
              evaluation: value,
              nodes: k * 50000,
              depth: 5,
              time: k * 150,
            },
          ]),
        });
        store.commit("analysis/SET_BOT_STATE", {
          botID: "tiltak",
          changes: { isRunning: true, nodes: k * 50000, nps: 300000 },
        });
        await window.app.$nextTick();
        return window.__vm.BoardScene.scene.snapshot().frameRequested;
      },
      { value, k }
    );

  for (const animated of [true, false]) {
    test(`a running engine whose evaluation barely moves draws no frames${
      animated ? "" : ", not animated"
    }`, async ({ page }) => {
      await loadPTN(page, STACKS_PTN);
      await enter3D(page);
      await setUI(page, "animateBoard", animated);
      await give(page, [["a1", 30]]);
      await barAtRest(page);
      await sceneAtRest(page);
      const step = (STILL_PIXELS * 0.05) / (await pixelsPerPoint(page, 0.3));
      expect(
        await page.evaluate(
          () => window.__vm.BoardScene.scene.snapshot().frameRequested
        )
      ).toBe(false);
      await holdClock(page);
      // Two seconds of updates, 7 a second, as tei.js's flush sends them,
      // the clock a seventh of a second on before each; the evaluation
      // creeping by a twentieth of STILL_PIXELS each (never STILL_PIXELS
      // in all), then given again unchanged: none asks for a frame
      const before = (await stats(page)).frames;
      for (let k = 1; k <= 14; k++) {
        await tick(page, 1 / 7);
        const value = 30 + Math.min(k, 10) * step;
        expect(await update(page, value, k), `update ${k}`).toBe(false);
      }
      const during = (await stats(page)).frames - before;
      expect(during).toBe(0);
      // and, still, nothing more: no frame asked for, none drawn two
      // seconds on
      expect(await moving(page)).toBe(false);
      await tick(page, 2);
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve))
          )
      );
      expect((await stats(page)).frames).toBe(before);
      expect(
        await page.evaluate(
          () => window.__vm.BoardScene.scene.snapshot().frameRequested
        )
      ).toBe(false);
    });
  }
});
