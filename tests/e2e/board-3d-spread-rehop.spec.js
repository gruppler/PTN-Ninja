// @ts-check
// A piece's motion that ends between two frames, as the main thread works
// on the next step (75–105 ms of it, measured), is over when the next
// change of the pieces comes: the piece starts from where it landed, not
// from where the last frame drew it, a hair above its square, and a piece
// the change does not move goes on as it was. With Disorder
// (board3DStacking) above 0 the two came together as a second hop.
const { test, expect, loadPTN } = require("./helpers");
const {
  setUI,
  sceneQuality,
  resetView3D,
  useWebGLArgs,
  hasWebGL,
  choose,
  find,
  showing,
  sceneAtRest,
} = require("./scene-helpers");

useWebGLArgs(test);
test.describe.configure({ timeout: 180000 });

test.beforeEach(async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await sceneQuality(page);
  await resetView3D(page);
});

test.afterEach(async ({ page }) => {
  await page.evaluate(() => {
    const BoardScene = window.__vm && window.__vm.BoardScene;
    if (BoardScene && BoardScene.scene) BoardScene.scene.setTimeScale(1);
  });
  await setUI(page, "board3DStacking", 0);
  await setUI(page, "boardTransform", [0, 0]);
  await setUI(page, "board3D", false);
});

const PTN = `[Size "6"]

1. a6 f1
2. c3 d3
3. b3 d3<
4. b3> e1
5. 3c3>111 a1
6. a2 a1+
`;
const SPREAD = "3c3>111";
// The spread's pieces: d3, e3 and f3 hold one each after it
const SPREAD_SQUARES = ["d3", "e3", "f3"];

const open3D = async (page, ptn, disorder) => {
  await loadPTN(page, ptn);
  await setUI(page, "board3DStacking", disorder);
  await choose(page, "3d");
  await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
  await find(page, "BoardScene");
  await expect
    .poll(() => page.evaluate(() => Boolean(window.__vm.BoardScene.scene)))
    .toBe(true);
  await sceneAtRest(page);
};

// Goes to the position before the spread (`done` false) or after it, and
// waits for the scene to come to rest there
const toSpread = async (page, done) => {
  await page.evaluate(
    async ({ SPREAD, done }) => {
      const store = window.app.$store;
      const ply = store.state.game.ptn.allPlies.find(
        (p) => p && p.text === SPREAD
      );
      await store.dispatch("game/GO_TO_PLY", { plyID: ply.id, isDone: done });
    },
    { SPREAD, done }
  );
  await sceneAtRest(page);
};

// Vue's watchers give the scene the pieces in a microtask after the store
// changes: awaited so, no frame can come between (as one would after a
// macrotask, drawn on the held clock moved on)
const FLUSH = "() => window.app.$nextTick()";

// On a held clock (performance.now, as scene-helpers' shadeFrames holds
// it): from the position before the spread (forward) or after it
// (backward), steps over the spread, draws a frame every 10 ms until each
// of its pieces is within 0.03 of where it goes (or, with `drawFor`, for
// that many ms), moves the clock on `gap` ms with no frame drawn (the
// step's own work on the main thread), steps again (the other way with
// `turnBack`), and draws on until nothing moves. Gives, by spread piece:
// its height in the frame drawn last before the second step, and whether
// it was still on its way there; where it was going then; where it is
// drawn in the first frame after the second step; and the highest it is
// drawn after it.
const stepOverSpread = async (
  page,
  { back, gap, drawFor = null, turnBack = false }
) => {
  await toSpread(page, back);
  return page.evaluate(
    async ({ SPREAD_SQUARES, back, gap, drawFor, turnBack, FLUSH }) => {
      const store = window.app.$store;
      const { BoardScene } = window.__vm;
      const { scene } = BoardScene;
      const step = (backward) =>
        store.dispatch(backward ? "game/PREV" : "game/NEXT", {
          half: false,
          times: 1,
        });
      const flush = new Function(`return ${FLUSH}`)();
      // No frame is drawn but by drawNow while the clock is held
      const frames = () => scene.stats().frames;
      const real = performance.now.bind(performance);
      let t = real();
      performance.now = () => t;
      try {
        let drawn0 = frames();
        await step(back);
        await flush();
        if (frames() !== drawn0) throw new Error("a frame came unasked");
        const pieces = store.state.game.board.pieces;
        const ids = Object.keys(pieces).filter((id) =>
          back
            ? pieces[id].square === "c3"
            : SPREAD_SQUARES.includes(pieces[id].square)
        );
        const drawn = (id) => scene.snapshot().pieces.find((p) => p.id === id);
        const target = (id) => {
          const { x, y, z } = BoardScene.pieces.find((p) => p.id === id);
          return { x, y, z };
        };
        const off = (p, q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
        const near = (id) => off(drawn(id), target(id)) < 0.03;
        for (
          let i = 0;
          i < 300 && (drawFor === null ? !ids.every(near) : i * 10 < drawFor);
          i++
        ) {
          t += 10;
          scene.drawNow();
        }
        const before = Object.fromEntries(ids.map((id) => [id, drawn(id).y]));
        const onTheWay = Object.fromEntries(
          ids.map((id) => [id, off(drawn(id), target(id)) > 1e-6])
        );
        const going = Object.fromEntries(ids.map((id) => [id, target(id)]));
        t += gap;
        drawn0 = frames();
        await step(turnBack ? !back : back);
        await flush();
        if (frames() !== drawn0) throw new Error("a frame came unasked");
        scene.drawNow();
        const first = Object.fromEntries(
          ids.map((id) => {
            const { x, y, z } = drawn(id);
            return [id, { x, y, z }];
          })
        );
        const highest = { ...before };
        for (let i = 0; i < 300; i++) {
          scene.drawNow();
          ids.forEach((id) => {
            highest[id] = Math.max(highest[id], drawn(id).y);
          });
          if (!scene.stats().moving) break;
          t += 10;
        }
        return { ids, before, onTheWay, going, first, highest };
      } finally {
        performance.now = real;
      }
    },
    { SPREAD_SQUARES, back, gap, drawFor, turnBack, FLUSH }
  );
};

for (const disorder of [0, 0.5]) {
  for (const back of [false, true]) {
    test(`a spread's last piece, landed as the next step comes, stays down (Disorder ${disorder}, ${
      back ? "backward" : "forward"
    })`, async ({ page }) => {
      await open3D(page, PTN, disorder);
      // 50 ms: longer than what is left of any arc within 0.03 of its end,
      // shorter than the step's own work often takes
      const { ids, before, onTheWay, highest } = await stepOverSpread(page, {
        back,
        gap: 50,
      });
      expect(ids).toHaveLength(3);
      // (the last frame before the step drew one still on its way: it lands
      // unseen, in the gap)
      expect(Object.values(onTheWay)).toContain(true);
      ids.forEach((id) => {
        expect(highest[id], `${id} rises again after the step`).toBeLessThan(
          before[id] + 1e-3
        );
      });
    });
  }
}

// A step back over the spread a second after it, with only its first
// 150 ms drawn: each of its pieces has landed by then, unseen, and sets off
// back from its landing, not from where the last frame drew it on its way
test("a piece sent on after its motion ended unseen sets off from where it landed (Disorder 0)", async ({
  page,
}) => {
  await open3D(page, PTN, 0);
  const { ids, onTheWay, going, first } = await stepOverSpread(page, {
    back: false,
    drawFor: 150,
    gap: 1000,
    turnBack: true,
  });
  expect(ids).toHaveLength(3);
  ids.forEach((id) => {
    expect(onTheWay[id], `${id} was drawn on its way`).toBe(true);
    const { x, y, z } = first[id];
    const q = going[id];
    expect(
      Math.hypot(x - q.x, y - q.y, z - q.z),
      `${id} sets off from where it landed`
    ).toBeLessThan(1e-6);
  });
});

// The pieces placed by the layout again, each a new object with a new
// `askew` (as BoardScene's computed gives them afresh), alike in every value
const GIVE_AGAIN = `(() => {
  const { BoardScene } = window.__vm;
  const pieces = BoardScene.pieces.map((p) =>
    p.askew ? { ...p, askew: { ...p.askew } } : { ...p }
  );
  BoardScene.scene.setPieces(
    pieces,
    window.app.$store.state.game.config.pieceCounts,
    { animate: true }
  );
})()`;

for (const disorder of [0, 0.5]) {
  test(`the same pieces given again leave a board turn turning (Disorder ${disorder})`, async ({
    page,
  }) => {
    await open3D(page, PTN, disorder);
    const result = await page.evaluate(async (GIVE_AGAIN) => {
      const { scene } = window.__vm.BoardScene;
      scene.setTimeScale(0.1);
      await window.app.$store.dispatch("ui/ROTATE_180");
      await new Promise((resolve) => setTimeout(resolve, 0));
      scene.drawNow();
      const turning = scene.stats().turning;
      new Function(GIVE_AGAIN)();
      scene.drawNow();
      return { turning, still: scene.stats().turning };
    }, `return ${GIVE_AGAIN}`);
    expect(result).toEqual({ turning: true, still: true });
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
    await expect
      .poll(
        () =>
          page.evaluate(() => window.__vm.BoardScene.scene.stats().animating),
        { timeout: 60000 }
      )
      .toBe(false);
  });

  // Mid-spread, on a held clock, the same pieces given again: each piece
  // still on its way goes on with its motion, drawn just as one left alone
  // is, and the landings to sound stay those the spread started
  test(`the same pieces given again mid-spread change nothing (Disorder ${disorder})`, async ({
    page,
  }) => {
    await open3D(page, PTN, disorder);
    const run = async (again) => {
      await toSpread(page, false);
      return page.evaluate(
        async ({ again, GIVE_AGAIN, FLUSH }) => {
          const store = window.app.$store;
          const { BoardScene } = window.__vm;
          const { scene } = BoardScene;
          const real = performance.now.bind(performance);
          let t = real();
          performance.now = () => t;
          try {
            const drawn0 = scene.stats().frames;
            await store.dispatch("game/NEXT", { half: false, times: 1 });
            await new Function(`return ${FLUSH}`)()();
            if (scene.stats().frames !== drawn0) {
              throw new Error("a frame came unasked");
            }
            const landings = scene.landings();
            const frames = [];
            for (let i = 0; i < 300; i++) {
              if (again && i === 15) {
                new Function(GIVE_AGAIN)();
              }
              scene.drawNow();
              frames.push(
                scene
                  .snapshot()
                  .pieces.map(({ id, x, y, z }) =>
                    [id, ...[x, y, z].map((v) => v.toFixed(6))].join(" ")
                  )
                  .sort()
                  .join("|")
              );
              if (!scene.stats().moving) break;
              t += 10;
            }
            return { landings, after: scene.landings(), frames };
          } finally {
            performance.now = real;
          }
        },
        { again, GIVE_AGAIN: `return ${GIVE_AGAIN}`, FLUSH }
      );
    };
    const alone = await run(false);
    const given = await run(true);
    expect(alone.landings.length).toBeGreaterThan(0);
    expect(given.landings).toEqual(alone.landings);
    expect(given.after).toEqual(alone.after);
    // (the clock's start differs a hair between the runs: the last landing
    // may fall a frame either side)
    const count = Math.min(given.frames.length, alone.frames.length);
    expect(
      Math.abs(given.frames.length - alone.frames.length)
    ).toBeLessThanOrEqual(1);
    for (let i = 0; i < count; i++) {
      expect(given.frames[i], `frame ${i}`).toBe(alone.frames[i]);
    }
    expect(given.frames[given.frames.length - 1]).toBe(
      alone.frames[alone.frames.length - 1]
    );
  });
}

// A game with three spreads, an arrow key held through it on the real
// clock: once a piece has come down to where it goes, it never rises again
// while it is to stay there
const HELD_PTN = `[Size "6"]

1. a6 f1
2. c3 d3
3. b3 d3<
4. b3> e1
5. 3c3>111 a1
6. a2 a1+
7. f3< b1
8. 2e3< b2
9. 2d3>11 c1
10. a3 b2+
11. f3- c2
12. a4 d1
`;

for (const speed of [120, 180]) {
  for (const key of ["ArrowRight", "ArrowLeft"]) {
    test(`a piece held stepping through spreads never rises once down (${speed} a minute, ${key}, Disorder 0.5)`, async ({
      page,
    }) => {
      await open3D(page, HELD_PTN, 0.5);
      const was = await page.evaluate(
        async ({ speed, key }) => {
          const store = window.app.$store;
          const was = {
            sound: store.state.ui.sound,
            playSpeed: store.state.ui.playSpeed,
          };
          await store.dispatch("ui/SET_UI", ["sound", "off"]);
          await store.dispatch("ui/SET_UI", ["playSpeed", speed]);
          await store.dispatch(
            key === "ArrowRight" ? "game/FIRST" : "game/LAST"
          );
          if (document.activeElement) document.activeElement.blur();
          return was;
        },
        { speed, key }
      );
      try {
        await sceneAtRest(page);
        // Every frame: each piece as drawn against where it is placed. Once
        // drawn within 0.1 of its place, coming down, it is down: from then,
        // until its place changes, it is never drawn 0.01 higher than the
        // lowest it has been since. (Each rise is told once, as it starts.)
        await page.evaluate(() => {
          const { BoardScene } = window.__vm;
          const rec = { frames: 0, steps: 0, rises: [] };
          window.__held = rec;
          const state = new Map();
          const loop = () => {
            if (window.__held !== rec || rec.stop) return;
            rec.frames++;
            const targets = new Map(BoardScene.pieces.map((p) => [p.id, p]));
            BoardScene.scene.snapshot().pieces.forEach((p) => {
              const q = targets.get(p.id);
              if (!q) return;
              const place = [q.x, q.y, q.z].join(" ");
              let s = state.get(p.id);
              if (!s || s.place !== place) {
                s = { place, down: false, low: Infinity, y: p.y };
                state.set(p.id, s);
              }
              const off = Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
              if (!s.down && off < 0.1 && p.y <= s.y) {
                s.down = true;
              }
              if (s.down) {
                if (p.y > s.low + 0.01 && !s.rose && rec.rises.length < 20) {
                  s.rose = true;
                  rec.rises.push(
                    `${p.id} rose ${(p.y - s.low).toFixed(3)} at ply ${
                      window.app.$store.state.game.position.plyID
                    }`
                  );
                }
                s.low = Math.min(s.low, p.y);
              }
              s.y = p.y;
            });
            requestAnimationFrame(loop);
          };
          requestAnimationFrame(loop);
          rec.unsubscribe = window.app.$store.subscribeAction({
            after: (action) => {
              if (action.type === "game/NEXT" || action.type === "game/PREV") {
                rec.steps++;
              }
            },
          });
        });
        // A real hold, on the real clock, not a wait for a state: the key
        // held this long steps through the game at its own rate, as a
        // person's does, and every frame between is recorded
        await page.keyboard.down(key);
        await page.waitForTimeout(7000);
        await page.keyboard.up(key);
        await sceneAtRest(page);
        const rec = await page.evaluate(() => {
          const { frames, steps, rises } = window.__held;
          return { frames, steps, rises };
        });
        // (it stepped through the spreads, frame by frame)
        expect(rec.steps).toBeGreaterThanOrEqual(10);
        expect(rec.frames).toBeGreaterThan(rec.steps * 5);
        expect(rec.rises).toEqual([]);
      } finally {
        await page.keyboard.up(key);
        await page.evaluate(async (was) => {
          const held = window.__held;
          if (held) {
            held.stop = true;
            if (held.unsubscribe) held.unsubscribe();
            delete window.__held;
          }
          const store = window.app.$store;
          await store.dispatch("ui/SET_UI", ["sound", was.sound]);
          await store.dispatch("ui/SET_UI", ["playSpeed", was.playSpeed]);
        }, was);
      }
    });
  }
}
