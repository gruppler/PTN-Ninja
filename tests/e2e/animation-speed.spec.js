// @ts-check
const { test, expect, loadPTN } = require("./helpers");

/**
 * Animation Speed (ui.animationSpeed): every board animation runs that many
 * times as fast, on every view, and the pieces' sounds wait for their
 * landings as long. Here the setting's row and the 2D board; the 3D board's
 * are in board-3d-play.spec.js, beside the developer's slow motion.
 */

const GAME = '[Size "5"]\n\n1. a1 e5 2. c3 Sc4 3. Cd3 a2 4. d3< b2';

const setUI = (page, values) =>
  page.evaluate(async (values) => {
    for (const [key, value] of Object.entries(values)) {
      await window.app.$store.dispatch("ui/SET_UI", [key, value]);
    }
  }, values);

const getUI = (page, key) =>
  page.evaluate((key) => window.app.$store.state.ui[key], key);

const dispatch = (page, action, payload) =>
  page.evaluate(
    ([action, payload]) => window.app.$store.dispatch(action, payload),
    [action, payload]
  );

// Two frames: the board has drawn the new position, and its transitions
// have started
const drawn = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve))
      )
  );

// The Piece component of the top piece on `coord`, as the board draws it,
// found in the page as `walk(coord)`
const PIECE_ON = `(coord) => {
  const walk = (vm) =>
    vm.$options.name === "Piece" && vm.piece && vm.piece.square === coord
      ? vm
      : vm.$children.map(walk).find(Boolean);
  return walk(window.app);
}`;

// The computed transition-duration of the top piece on `coord` and of its
// stone, and the durations, in ms, of the transform transitions it runs now
const pieceTiming = (page, coord) =>
  page.evaluate(
    ([coord, find]) => {
      const piece = eval(find)(coord);
      if (!piece) return null;
      const stone = piece.$el.querySelector(".stone");
      return {
        piece: getComputedStyle(piece.$el).transitionDuration,
        stone: getComputedStyle(stone).transitionDuration,
        running: piece.$el
          .getAnimations()
          .filter(
            (animation) =>
              animation.transitionProperty === "transform" &&
              animation.playState === "running"
          )
          .map((animation) => animation.effect.getTiming().duration),
      };
    },
    [coord, PIECE_ON]
  );

const sliding = async (page, coord) => {
  const timing = await pieceTiming(page, coord);
  return Boolean(timing && timing.running.length);
};

// The delays of the sounds the player was asked for, rounded to the ms
const delays = (page) =>
  page.evaluate(() =>
    window.app.$sound.player.history.map(
      ({ at }) => Math.round(at * 1000) / 1000
    )
  );

/**
 * The player's contexts become fakes whose clock stands still at 0;
 * window.__starts has each start() time, and window.__stops each source
 * stopped before it started, as its start time
 */
const useFakeContext = (page) =>
  page.evaluate(() => {
    window.__starts = [];
    window.__stops = [];
    window.app.$sound.player.setContextFactory(() => ({
      state: "running",
      currentTime: 0,
      destination: {},
      resume: () => Promise.resolve(),
      close: () => Promise.resolve(),
      createBuffer: () => ({ copyToChannel() {} }),
      createGain: () => ({ gain: {}, connect() {} }),
      createBufferSource: () => {
        let start = null;
        return {
          connect() {},
          start(time) {
            start = time;
            window.__starts.push(time);
          },
          stop() {
            window.__stops.push(start);
          },
        };
      },
    }));
  });

test.describe("the setting", () => {
  test.afterEach(async ({ page }) => {
    await page.evaluate(async () => {
      const router = window.app.$router;
      if (router.currentRoute.path !== "/") {
        await router.push("/").catch(() => {});
      }
    });
    await setUI(page, { animateBoard: true, animationSpeed: 1 });
  });

  test("is a slider from 0.25× to 2× under Animate Board, at 1× by default", async ({
    page,
  }) => {
    const entry = await page.evaluate(() => {
      const { SETTINGS } = window.app.$settingsRegistry;
      const i = SETTINGS.findIndex((e) => e.id === "ui:animationSpeed");
      const entry = SETTINGS[i];
      return entry
        ? {
            before: SETTINGS[i - 1].id,
            control: entry.control,
            min: entry.min,
            max: entry.max,
            step: entry.step,
            dependsOn: entry.dependsOn,
            category: entry.category,
            section: entry.section,
            sync: entry.sync,
            keywords: entry.keywords,
            shown: [0.25, 1, 1.5, 2].map(entry.format),
            default: window.app.$store.state.ui.defaults.animationSpeed,
          }
        : null;
    });
    expect(entry).toEqual({
      before: "ui:animateBoard",
      control: "slider",
      min: 0.25,
      max: 2,
      step: 0.25,
      dependsOn: "ui:animateBoard",
      category: "board",
      section: "view",
      sync: "always",
      keywords: ["animation", "fast", "slow", "speed"],
      shown: ["0.25×", "1×", "1.5×", "2×"],
      default: 1,
    });
  });

  test("its row reads as a multiplier and is off with Animate Board", async ({
    page,
  }) => {
    await setUI(page, { animateBoard: true, animationSpeed: 1 });
    await page.evaluate(() =>
      window.app.$router.push("/settings/board/view").then(
        () => null,
        () => null
      )
    );
    const row = page.locator('[data-setting="ui:animationSpeed"]').first();
    const slider = row.locator('[role="slider"]');
    await expect(row).toContainText("Animation Speed");
    await expect(row.locator(".q-slider__text")).toHaveText("1×");
    await expect(slider).not.toHaveAttribute("aria-disabled", "true");
    // Under Animate Board, indented
    const parent = page.locator('[data-setting="ui:animateBoard"]').first();
    const [parentBox, box] = await Promise.all([
      parent.boundingBox(),
      row.boundingBox(),
    ]);
    expect(box.y).toBeGreaterThan(parentBox.y);
    // At its right end, the most, once the dialog has finished opening
    await expect(async () => {
      const track = await slider.boundingBox();
      await slider.click({
        position: { x: track.width - 1, y: track.height / 2 },
      });
      expect(await getUI(page, "animationSpeed")).toBe(2);
    }).toPass({ timeout: 10000 });
    await expect(row.locator(".q-slider__text")).toHaveText("2×");
    await setUI(page, { animateBoard: false });
    await expect(slider).toHaveAttribute("aria-disabled", "true");
  });
});

test.describe("on the 2D board", () => {
  test.beforeEach(async ({ page }) => {
    await page.evaluate(() => window.app.$sound.player.setContextFactory(null));
    await setUI(page, {
      animateBoard: true,
      animationSpeed: 1,
      board3D: false,
      board25D: false,
    });
    await loadPTN(page, GAME);
    await setUI(page, { sound: "moves", soundVolume: 80 });
    await page.evaluate(() => (window.app.$sound.player.history.length = 0));
  });

  test.afterEach(async ({ page }) => {
    await page.evaluate(() => window.app.$sound.player.setContextFactory(null));
    await setUI(page, { animationSpeed: 1, sound: "off" });
  });

  // A spread: its first drop lands with the piece's slide, the next a gap
  // later; both half as long at twice the speed, and slowed, each sound as
  // long after its piece looks landed as at 1× (boot/sound.js
  // landingStretch)
  for (const [speed, duration, sounds] of [
    [1, "0.3s", [0.3, 0.39]],
    [2, "0.15s", [0.15, 0.195]],
    [0.5, "0.6s", [0.579, 0.753]],
    [0.25, "1.2s", [1.137, 1.478]],
  ]) {
    test(`at ${speed}× a piece slides in ${duration} and lands with its sound`, async ({
      page,
    }) => {
      await setUI(page, { animationSpeed: speed });
      const timing = await pieceTiming(page, "c3");
      expect(timing.piece).toBe(duration);
      expect(timing.stone).toBe(duration);
      await dispatch(page, "game/INSERT_PLY", "2c3<11");
      await expect.poll(() => delays(page)).toEqual(sounds);
    });
  }

  test("a square's highlight and the turn indicator ease at the speed", async ({
    page,
  }) => {
    const durations = () =>
      page.evaluate(() => {
        const of = (selector) =>
          getComputedStyle(document.querySelector(selector)).transitionDuration;
        return [of(".square .hl"), of(".turn-indicator .player1")];
      });
    expect(await durations()).toEqual(["0.3s", "0.3s"]);
    await setUI(page, { animationSpeed: 0.5 });
    expect(await durations()).toEqual(["0.6s", "0.6s"]);
  });

  // CSS keeps a running transition's duration, so a piece already sliding
  // keeps its landing, and its sound stays with it
  test("a speed change mid-slide keeps the slide and its sound", async ({
    page,
  }) => {
    await useFakeContext(page);
    await dispatch(page, "game/INSERT_PLY", "e1");
    await drawn(page);
    await expect
      .poll(() => page.evaluate(() => window.__starts))
      .toEqual([0.3]);
    expect((await pieceTiming(page, "e1")).running).toEqual([300]);
    await setUI(page, { animationSpeed: 2 });
    await drawn(page);
    expect((await pieceTiming(page, "e1")).running).toEqual([300]);
    expect(await page.evaluate(() => window.__starts)).toEqual([0.3]);
    expect(await page.evaluate(() => window.__stops)).toEqual([]);
  });

  // The wheel finishes a step still animating before it animates its own:
  // still so when the slide takes longer than at 1×
  test("at 0.25× a wheel step finishes the last one still sliding", async ({
    page,
  }) => {
    await setUI(page, {
      animationSpeed: 0.25,
      scrollNavigation: true,
      scrollThreshold: 100,
    });
    await loadPTN(page, '[Size "5"]\n\n1. a1 e5 2. c3 e4');
    await dispatch(page, "game/FIRST");
    await expect(page.locator(".settings-dialog")).toHaveCount(0);
    // Nothing left moving from loading the game (as board-animation's)
    await page.waitForTimeout(500);
    const board = await page.locator(".board-container").boundingBox();
    await page.mouse.move(
      board.x + board.width / 2,
      board.y + board.height / 2
    );
    await page.mouse.wheel(0, 100);
    await drawn(page);
    expect(await sliding(page, "a1")).toBe(true);
    // Past 1×'s window, well within the 1.2 s slide
    await page.waitForTimeout(500);
    expect(await sliding(page, "a1")).toBe(true);
    await page.mouse.wheel(0, 100);
    await drawn(page);
    expect(await sliding(page, "a1")).toBe(false);
    expect(await sliding(page, "e5")).toBe(true);
  });
});
