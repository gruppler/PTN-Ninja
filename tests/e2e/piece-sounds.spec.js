// @ts-check
const { test, expect, loadPTN, installProbe } = require("./helpers");
const { compressToEncodedURIComponent: compress } = require("lz-string");

// With NO_SOUND_WORKER=1 the spec runs as in a browser that can't make the
// sound worker (an old WebView, a CSP, a file: embed): its construction
// throws, and every sound is made on the main thread. The stub stays on the
// page shared with other specs, but it acts only while this spec runs.
const NO_WORKER = /^(1|true|yes)$/i.test(process.env.NO_SOUND_WORKER || "");
const reloadShared = async (sharedPage) => {
  await sharedPage.reload();
  await sharedPage.waitForFunction(
    () => window.app && window.app.$store && window.app.$game,
    null,
    { timeout: 60000 }
  );
  await installProbe(sharedPage);
};
if (NO_WORKER) {
  test.beforeAll(async ({ sharedPage }) => {
    await sharedPage.context().addInitScript(() => {
      const Real = window.Worker;
      window.Worker = function Worker(url, options) {
        if (
          sessionStorage.getItem("noSoundWorker") &&
          /sound\.worker/.test(String(url))
        ) {
          throw new Error("No sound worker here");
        }
        return new Real(url, options);
      };
    });
    await sharedPage.evaluate(() =>
      sessionStorage.setItem("noSoundWorker", "1")
    );
    await reloadShared(sharedPage);
  });
  test.afterAll(async ({ sharedPage }) => {
    await sharedPage.evaluate(() => sessionStorage.removeItem("noSoundWorker"));
    await reloadShared(sharedPage);
  });
}

/**
 * The sounds pieces make: synthesized, chosen for each landing, and played.
 * [samples, peak, rms, sample 300, sample 1500] of a synthesized sound.
 */
const stats = (page, name, options) =>
  page.evaluate(
    ([name, options]) => {
      const x = window.app.$sound.clack.synth(name, options);
      let energy = 0,
        peak = 0;
      for (const v of x) {
        energy += v * v;
        peak = Math.max(peak, Math.abs(v));
      }
      return [x.length, peak, Math.sqrt(energy / x.length), x[300], x[1500]];
    },
    [name, options]
  );

test("no two seeds sound the same", async ({ page }) => {
  const a = await stats(page, "flat", { seed: 1 });
  const b = await stats(page, "flat", { seed: 2 });
  expect(a[3]).not.toBeCloseTo(b[3], 4);
});

// Every sound in stone, wood and metal at seed 3, by stats, recorded with
// the voicing tuned by ear on the foley dashboard (softer bounces, heavier
// stone, shorter capstones): these three keep their sound
const BEFORE = [
  [
    "flat",
    "stone",
    [
      7596, 0.5663565993309021, 0.04349370576323998, 0.22044306993484497,
      -0.004521908238530159,
    ],
  ],
  [
    "flat",
    "wood",
    [
      7802, 0.5663565993309021, 0.04057151228084745, 0.003652444574981928,
      -0.0028049112297594547,
    ],
  ],
  [
    "flat",
    "metal",
    [
      7596, 0.5663565993309021, 0.03180566955401626, 0.0020887365099042654,
      0.0006264750263653696,
    ],
  ],
  [
    "flatStack",
    "stone",
    [
      4696, 0.5663565993309021, 0.0500029104995217, 0.1849065124988556,
      -0.0009470182121731341,
    ],
  ],
  [
    "flatStack",
    "wood",
    [
      4821, 0.5663565993309021, 0.047643852445516006, -0.08395438641309738,
      0.0018943611066788435,
    ],
  ],
  [
    "flatStack",
    "metal",
    [
      4696, 0.5663565993309021, 0.0383113649554346, 0.013747183606028557,
      0.0013850455870851874,
    ],
  ],
  [
    "cap",
    "stone",
    [
      3511, 0.800000011920929, 0.10240442448670148, 0.5639114379882812,
      -0.005655964836478233,
    ],
  ],
  [
    "cap",
    "wood",
    [
      3590, 0.800000011920929, 0.09198776387877147, -0.17540164291858673,
      -0.0013100506039336324,
    ],
  ],
  [
    "cap",
    "metal",
    [
      3511, 0.800000011920929, 0.0767058199840421, 0.021406006067991257,
      0.0016621265094727278,
    ],
  ],
  [
    "capStack",
    "stone",
    [
      4188, 0.800000011920929, 0.06917672848492432, 0.15319488942623138,
      9.201457578456029e-5,
    ],
  ],
  [
    "capStack",
    "wood",
    [
      4252, 0.800000011920929, 0.06465824997293237, -0.04002414271235466,
      -3.0355839044204913e-5,
    ],
  ],
  [
    "capStack",
    "metal",
    [
      4188, 0.800000011920929, 0.058556045353472974, 0.0119799068197608,
      0.0003203731030225754,
    ],
  ],
  [
    "wall",
    "stone",
    [
      7577, 0.35734686255455017, 0.029198749542284998, 0.1823129504919052,
      -0.01010669395327568,
    ],
  ],
  [
    "wall",
    "wood",
    [
      7824, 0.35734686255455017, 0.027107353368897538, -0.07064208388328552,
      0.0023304661735892296,
    ],
  ],
  [
    "wall",
    "metal",
    [
      7577, 0.35734686255455017, 0.020685321138761172, 0.03773315250873566,
      0.0012519963784143329,
    ],
  ],
  [
    "wallStack",
    "stone",
    [
      5240, 0.35734686255455017, 0.030520039818818553, 0.1388401985168457,
      -0.0022657448425889015,
    ],
  ],
  [
    "wallStack",
    "wood",
    [
      5390, 0.35734686255455017, 0.030150702198066377, -0.08177810907363892,
      0.0009783949935808778,
    ],
  ],
  [
    "wallStack",
    "metal",
    [
      5240, 0.35734686255455017, 0.025204403924273273, 0.04790738224983215,
      0.000787232187576592,
    ],
  ],
  [
    "slap",
    "stone",
    [
      5490, 0.800000011920929, 0.06590885353070164, 0.23801591992378235,
      -0.006718805991113186,
    ],
  ],
  [
    "slap",
    "wood",
    [
      5614, 0.800000011920929, 0.060983359848109917, -0.10588546842336655,
      0.007960359565913677,
    ],
  ],
  [
    "slap",
    "metal",
    [
      5490, 0.800000011920929, 0.0491949827570895, 0.00990375503897667,
      0.0007411651313304901,
    ],
  ],
  [
    "smash",
    "stone",
    [
      10341, 0.800000011920929, 0.06560737844546002, 0.15319488942623138,
      9.201457578456029e-5,
    ],
  ],
  [
    "smash",
    "wood",
    [
      10465, 0.800000011920929, 0.05981752285635648, -0.04002414271235466,
      -3.0355839044204913e-5,
    ],
  ],
  [
    "smash",
    "metal",
    [
      10341, 0.800000011920929, 0.05163115717213138, 0.0119799068197608,
      0.0003203731030225754,
    ],
  ],
];

test("stone, wood and metal sound as they did", async ({ page }) => {
  for (const [name, material, before] of BEFORE) {
    const now = await stats(page, name, { seed: 3, material });
    expect(now[0], `${name} in ${material}`).toBe(before[0]);
    for (let i = 1; i < before.length; i++) {
      expect(now[i], `${name} in ${material}, stat ${i}`).toBeCloseTo(
        before[i],
        5
      );
    }
  }
});

// How often a synthesized sound crosses zero, per sample: the higher and
// brighter, the more often
const crossings = (page, name, options) =>
  page.evaluate(
    ([name, options]) => {
      const x = window.app.$sound.clack.synth(name, options);
      let count = 0;
      for (let i = 1; i < x.length; i++) {
        if (x[i - 1] < 0 !== x[i] < 0) count++;
      }
      return count / x.length;
    },
    [name, options]
  );

const soundNames = (page) =>
  page.evaluate(() => Object.keys(window.app.$sound.clack.SOUNDS));

test("none is shorter and quieter than stone", async ({ page }) => {
  for (const name of await soundNames(page)) {
    const stone = await stats(page, name, { seed: 3, material: "stone" });
    const none = await stats(page, name, { seed: 3, material: "none" });
    expect(none[0], name).toBeLessThan(stone[0]);
    expect(none[1] / stone[1], name).toBeCloseTo(10 ** (-4 / 20), 4);
  }
});

test("glass rings brighter than stone, and no longer than metal", async ({
  page,
}) => {
  for (const name of await soundNames(page)) {
    const stone = await stats(page, name, { seed: 3, material: "stone" });
    const metal = await stats(page, name, { seed: 3, material: "metal" });
    const glass = await stats(page, name, { seed: 3, material: "glass" });
    expect(glass[0], name).toBeLessThan(metal[0]);
    expect(glass[1], name).toBeCloseTo(stone[1], 4);
    expect(
      await crossings(page, name, { seed: 3, material: "glass" }),
      name
    ).toBeGreaterThan(
      await crossings(page, name, { seed: 3, material: "stone" })
    );
  }
});

const GAME = `[Size "5"]

1. a1 e5 2. c3 Sc4 3. Cd3 a2 4. d3< b2 5. 2c3<11 b2+ 6. a3> c4- 7. b3> a2+ 8. Sd1 e1 9. d1> a4 10. 2c3>11`;

test("each move makes the sounds of its landings", async ({ page }) => {
  await loadPTN(page, GAME);
  const landings = await page.evaluate(() =>
    window.app.$store.state.game.ptn.allPlies.map(
      (ply) =>
        `${ply.text}: ` +
        window.app.$sound
          .landingsOf(ply)
          .map(({ name, player }) => `${name}(${player})`)
          .join(" ")
    )
  );
  expect(landings).toEqual([
    "a1: flat(2)", // White's first move places Black's flat
    "e5: flat(1)",
    "c3: flat(1)",
    "Sc4: wall(2)",
    "Cd3: cap(1)",
    "a2: flat(2)",
    "d3<: capStack(1)", // a capstone onto a flat
    "b2: flat(2)",
    "2c3<11: flat(1) cap(1)", // a flat, then the capstone, each onto an empty square
    "b2+: flatStack(2)",
    "a3>: capStack(1)",
    "c4-: wall(2)", // a wall moved onto an empty square
    "b3>*: smash(1)", // the capstone flattens the wall
    "a2+: flat(2)",
    "Sd1: wall(1)",
    "e1: flat(2)",
    "d1>: wallStack(1)", // a wall moved onto a flat
    "a4: flat(2)",
    "2c3>11: flat(2) cap(1)", // White spreads a stack with Black's flat under the capstone
  ]);
});

// Taken back, a spread's pieces land on the square they left, those of each
// square it dropped on together, the nearest's first; a placement's piece goes back to its reserve, flat, onto its pile if anything
// lies under it there
test("a jump lands what differs between two positions", async ({ page }) => {
  const changes = await page.evaluate(() => {
    const { changesOf } = window.app.$sound;
    const text = (before, after) =>
      changesOf(before, after)
        .map(
          ({ name, player, square, under }) =>
            `${name} ${player} ${square || "reserve"}` +
            (under ? ` on ${under.player}` : "")
        )
        .sort();
    return {
      placed: text("x3/x3/x3 1 1", "x3/x,2S,x/1,x,1C 1 3"),
      // a1 spread onto b1's piece, and the wall on b2 gone back
      moved: text("x3/x,2S,x/12,1,x 1 3", "x3/x3/1,12,x 1 2"),
      same: text("x3/x3/x3 1 1", "x3/x3/x3 1 1"),
    };
  });
  expect(changes).toEqual({
    placed: ["cap 1 c1", "flat 1 a1", "wall 2 b2"],
    moved: ["flat 2 reserve", "flatStack 2 b1 on 1"],
    same: [],
  });
});

test("each move taken back makes the sound of its pieces returning", async ({
  page,
}) => {
  await loadPTN(page, GAME);
  const returns = await page.evaluate(() =>
    window.app.$store.state.game.ptn.allPlies
      .filter((ply) => ply.direction)
      .map(
        (ply) =>
          `${ply.text}: ` +
          window.app.$sound
            .returnOf(ply)
            .map(({ name, player }) => `${name}(${player})`)
            .join(" ")
      )
  );
  expect(returns).toEqual([
    "d3<: cap(1)", // back to an empty square
    "2c3<11: flat(1) capStack(1)", // the flat, then the capstone onto it
    "b2+: flat(2)",
    "a3>: cap(1)",
    "c4-: wall(2)",
    "b3>*: capStack(1)", // the capstone back onto the stack it left
    "a2+: flat(2)",
    "d1>: wall(1)",
    "2c3>11: flat(2) capStack(1)",
  ]);
  const placements = (piled) =>
    page.evaluate((piled) => {
      const { config, ptn } = window.app.$store.state.game;
      return ptn.allPlies
        .filter((ply) => !ply.direction)
        .slice(0, 5)
        .map(
          (ply) =>
            `${ply.text}: ` +
            window.app.$sound
              .returnOf(ply, {
                piled,
                size: config.size,
                counts: config.pieceCounts[ply.color],
              })
              .map(({ name, player }) => `${name}(${player})`)
              .join(" ")
        );
    }, piled);
  // Laid out in a line, onto the panel
  expect(await placements(false)).toEqual([
    "a1: flat(2)",
    "e5: flat(1)",
    "c3: flat(1)",
    "Sc4: flat(2)", // a wall goes back lying flat
    "Cd3: cap(1)",
  ]);
  // Piled in fives on a 5x5 board, the last to be played lowest: of 21
  // flats, the first to be played lies alone on the fifth pile, the next on
  // top of a full one
  expect(await placements(true)).toEqual([
    "a1: flat(2)",
    "e5: flat(1)",
    "c3: flatStack(1)",
    "Sc4: flatStack(2)",
    "Cd3: cap(1)", // its player's only capstone
  ]);
});

const requests = (page) =>
  page.evaluate(() =>
    window.app.$sound.player.history.map(
      ({ name, at, played }) => `${name} ${at.toFixed(2)} ${played}`
    )
  );

const plyCount = (page) =>
  page.evaluate(() => window.app.$store.state.game.ptn.allPlies.length);

// Whether the player has made a context
const contextMade = (page) =>
  page.evaluate(() => window.app.$sound.player.context !== null);

// How late, in seconds, the player may call start() for a time already past
// (player.js's LATE_TOLERANCE)
const LATE_TOLERANCE = 0.005;

// Every start() the fakes saw is called before its time is past
test.beforeEach(async ({ page }) => {
  await page.evaluate(() => (window.__startedAt = []));
});
test.afterEach(async ({ page }) => {
  const late = await page.evaluate(
    (tolerance) =>
      (window.__startedAt || []).filter(
        ([time, now]) => time < now - tolerance
      ),
    LATE_TOLERANCE
  );
  expect(late, "[start, currentTime] of sounds started late").toEqual([]);
});

/**
 * Make the player's contexts fakes that play nothing. The latest one's gain
 * node is window.__gain, and window.__resumes counts the calls to resume().
 * A suspended one stays suspended unless `resumeAfter` (ms) is given.
 * Its clock, `currentTime`, is window.__clock.t, which stands still until a
 * test moves it, or with `clock: "real"` runs in real time from the
 * context's making. window.__starts has each start() time and
 * window.__startedAt each [time, currentTime] at the call, and
 * window.__stops the start time of each source stopped.
 */
const useFakeContext = (
  page,
  { state = "running", resumeAfter, clock = "still" } = {}
) =>
  page.evaluate(
    ([state, resumeAfter, clock]) => {
      window.__resumes = 0;
      window.__starts = [];
      window.__stops = [];
      window.__startedAt = [];
      window.__clock = { t: 0 };
      // The timer as it is now, should a test slow the page's timers down
      const wait = window.setTimeout.bind(window);
      window.app.$sound.player.setContextFactory(() => {
        const born = performance.now();
        const context = {
          state,
          get currentTime() {
            return clock === "real"
              ? (performance.now() - born) / 1000
              : window.__clock.t;
          },
          destination: {},
          resume() {
            window.__resumes++;
            if (resumeAfter === null) return new Promise(() => {});
            return new Promise((resolve) =>
              wait(() => {
                context.state = "running";
                resolve();
              }, resumeAfter)
            );
          },
          close: () => Promise.resolve(),
          createBuffer: () => ({ copyToChannel() {} }),
          createGain: () => (window.__gain = { gain: {}, connect() {} }),
          createBufferSource: () => {
            let start = null;
            return {
              connect() {},
              start: (time) => {
                start = time;
                window.__starts.push(time);
                window.__startedAt.push([time, context.currentTime]);
              },
              stop: () => window.__stops.push(start),
            };
          },
        };
        return context;
      });
    },
    [state, resumeAfter === undefined ? null : resumeAfter, clock]
  );

test.describe("the player", () => {
  test.beforeEach(async ({ page }) => {
    await page.evaluate(() => {
      const { player } = window.app.$sound;
      player.setContextFactory(null);
      player.history.length = 0;
    });
  });

  test("sounds are scheduled in order", async ({ page }) => {
    await page.evaluate(() =>
      window.app.$sound.player.play(
        [{ name: "flat" }, { name: "flatStack" }, { name: "cap" }],
        { delay: 0.3, gap: 0.09 }
      )
    );
    expect(await requests(page)).toEqual([
      "flat 0.30 true",
      "flatStack 0.39 true",
      "cap 0.48 true",
    ]);
    expect(
      await page.evaluate(() => window.app.$sound.player.context.state)
    ).toBe("running");
  });

  test("a burst is cut short", async ({ page }) => {
    await page.evaluate(() => {
      const { player } = window.app.$sound;
      for (let i = 0; i < 6; i++)
        player.play([{ name: "flat" }, { name: "flat" }], { delay: 1 });
    });
    const played = (await requests(page)).filter((r) => r.endsWith("true"));
    // The first four requests fill the limit of 8; the fifth and sixth are dropped
    expect(played).toHaveLength(8);
    expect(await requests(page)).toHaveLength(12);
  });

  test("a suspended context plays nothing later", async ({
    page,
    pageErrors,
  }) => {
    const started = await page.evaluate(async () => {
      const { player } = window.app.$sound;
      let sources = 0;
      // A context the browser won't start: resume() never resolves
      player.setContextFactory(() => ({
        state: "suspended",
        currentTime: 0,
        destination: {},
        resume: () => new Promise(() => {}),
        createBuffer: () => ({ copyToChannel() {} }),
        createGain: () => ({ gain: {}, connect() {} }),
        createBufferSource: () => ({ connect() {}, start: () => sources++ }),
      }));
      player.play([{ name: "flat" }]);
      await new Promise((resolve) => setTimeout(resolve, 400));
      return sources;
    });
    expect(started).toBe(0);
    expect(await requests(page)).toEqual(["flat 0.00 false"]);
    expect(pageErrors).toEqual([]);
  });

  test("a context that starts in time plays", async ({ page }) => {
    await useFakeContext(page, { state: "suspended", resumeAfter: 100 });
    await page.evaluate(() =>
      window.app.$sound.player.play([{ name: "flat" }], { delay: 0.3 })
    );
    await page.waitForTimeout(300);
    const starts = await page.evaluate(() => window.__starts);
    // On the context's clock, which stood still: the delay less the wait
    expect(starts).toHaveLength(1);
    expect(starts[0]).toBeGreaterThan(0.1);
    expect(starts[0]).toBeLessThan(0.21);
  });

  test("a context that starts too late plays nothing", async ({ page }) => {
    // It starts after 400 ms, while the page's timers run four times slow,
    // as in a hidden tab
    await useFakeContext(page, { state: "suspended", resumeAfter: 400 });
    const starts = await page.evaluate(async () => {
      const setTimeout = window.setTimeout;
      window.setTimeout = (fn, ms, ...args) =>
        setTimeout(fn, (ms || 0) * 4, ...args);
      try {
        window.app.$sound.player.play([{ name: "flat" }]);
        await new Promise((resolve) => setTimeout(resolve, 600));
      } finally {
        window.setTimeout = setTimeout;
      }
      return window.__starts;
    });
    expect(starts).toEqual([]);
  });

  test("landings waiting for the context count toward the limit", async ({
    page,
  }) => {
    await useFakeContext(page, { state: "suspended", resumeAfter: 50 });
    await page.evaluate(() => {
      const { player } = window.app.$sound;
      for (let i = 0; i < 6; i++)
        player.play([{ name: "flat" }, { name: "flat" }], { delay: 1 });
    });
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.__starts.length)).toBe(8);
  });

  test("landings that waited in vain don't hold up later ones", async ({
    page,
  }) => {
    // A context that won't start until the person touches the page
    await useFakeContext(page, { state: "suspended" });
    await page.evaluate(() => {
      const { player } = window.app.$sound;
      for (let i = 0; i < 4; i++)
        player.play([{ name: "flat" }, { name: "flat" }]);
    });
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const { player } = window.app.$sound;
      player.context.state = "running";
      player.play([{ name: "flat" }]);
    });
    expect(await page.evaluate(() => window.__starts.length)).toBe(1);
  });

  // How many sounds of each kind are made and waiting to be played
  const ready = (page, material) =>
    page.evaluate((material) => {
      const { clack, player } = window.app.$sound;
      return Object.keys(clack.SOUNDS).map((name) =>
        player.ready(name, material)
      );
    }, material);

  test("sounds are made ahead of need", async ({ page }) => {
    expect(await ready(page, "wood")).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    await page.evaluate(() => window.app.$sound.player.prime("wood"));
    expect(await contextMade(page)).toBe(false);
    await expect
      .poll(() => ready(page, "wood"))
      .toEqual([2, 2, 2, 2, 2, 2, 2, 2]);
  });

  test("a move takes a sound made ahead", async ({ page }) => {
    // A new context forgets the sounds made ahead, so it comes first
    await useFakeContext(page);
    await page.evaluate(() => window.app.$sound.player.prime());
    await expect.poll(() => ready(page)).toEqual([2, 2, 2, 2, 2, 2, 2, 2]);
    const left = await page.evaluate(() => {
      const { player } = window.app.$sound;
      player.play([{ name: "flat" }]);
      return player.ready("flat");
    });
    expect(left).toBe(1);
    expect(await page.evaluate(() => window.__starts)).toEqual([0]);
    expect(await requests(page)).toEqual(["flat 0.00 true"]);
    await expect
      .poll(() => page.evaluate(() => window.app.$sound.player.ready("flat")))
      .toBe(2);
  });

  test("a sound not made ahead is made at once", async ({ page }) => {
    await useFakeContext(page);
    expect(
      await page.evaluate(() => {
        const { player } = window.app.$sound;
        player.play([{ name: "flat", material: "metal" }]);
        return [player.ready("cap", "metal"), window.__starts];
      })
    ).toEqual([0, [0]]);
  });

  test("a sound is made in its material", async ({ page }) => {
    const made = await page.evaluate(() => {
      const { player } = window.app.$sound;
      const lengths = [];
      // A running context that notes the length of each buffer it is asked for
      player.setContextFactory(() => ({
        state: "running",
        currentTime: 0,
        destination: {},
        resume: () => Promise.resolve(),
        createBuffer: (channels, length) => {
          lengths.push(length);
          return { copyToChannel() {} };
        },
        createGain: () => ({ gain: {}, connect() {} }),
        createBufferSource: () => ({ connect() {}, start() {} }),
      }));
      player.play([
        { name: "flat" },
        { name: "flat", material: "wood" },
        { name: "flat", material: "metal" },
      ]);
      return [lengths, player.history.map((request) => request.material)];
    });
    // A flat is 7596 samples long in stone and in metal, 7802 in wood
    expect(made).toEqual([
      [7596, 7802, 7596],
      ["stone", "wood", "metal"],
    ]);
  });
});

// How many sounds the player has made, and where: `here` on the main thread
// (`late` of them because the worker's would have come too late), `worker`
// in the worker
const made = (page) =>
  page.evaluate(() => ({ ...window.app.$sound.player.made }));

// The worker started, and the time a sound takes timed, as in a session
// some time after the first sounds
const warm = (page) =>
  page.evaluate(async () => {
    const { player } = window.app.$sound;
    await player.makeSound("flat", { seed: 1, material: "glass" });
  });

// Every sound asked of the worker from now on reaches it `ms` late, as if it
// took that long to make, which the player can't know
const slowWorker = (page, ms) =>
  page.evaluate((ms) => {
    if (!window.__post) {
      window.__post = Worker.prototype.postMessage;
    }
    const post = window.__post;
    window.__held = 0;
    Worker.prototype.postMessage = function (message, transfer) {
      if (message && message.type === "synth") {
        window.__held++;
        setTimeout(() => {
          window.__held--;
          post.call(this, message, transfer);
        }, ms);
      } else {
        post.call(this, message, transfer);
      }
    };
  }, ms);

// The worker as it was, once every sound held back has reached it and been
// made
const drainWorker = async (page) => {
  await expect
    .poll(() => page.evaluate(() => window.__held || 0), { timeout: 10000 })
    .toBe(0);
  await page.evaluate(async () => {
    if (window.__post) {
      Worker.prototype.postMessage = window.__post;
      delete window.__post;
    }
    // Answered in order: once this one is back, so are the others
    await window.app.$sound.player.makeSound("flat", { seed: 1 });
  });
};

test.describe("made in a worker", () => {
  test.beforeEach(async ({ page }) => {
    await page.evaluate(() => {
      const { player } = window.app.$sound;
      player.setContextFactory(null);
      player.history.length = 0;
    });
  });
  test.afterEach(async ({ page }) => {
    await drainWorker(page);
  });

  test("the worker makes each sound as the main thread does", async ({
    page,
  }) => {
    test.skip(NO_WORKER, "no worker in this mode");
    const before = await made(page);
    const differ = await page.evaluate(async () => {
      const { clack, player } = window.app.$sound;
      const names = Object.keys(clack.SOUNDS);
      const bits = (x) => new Uint32Array(x.buffer, x.byteOffset, x.length);
      const same = (a, b) => {
        const [x, y] = [bits(a), bits(b)];
        return x.length === y.length && x.every((v, i) => v === y[i]);
      };
      const differ = [];
      const check = async (label) => {
        const materials = Object.keys(clack.MATERIALS);
        for (const [i, material] of materials.entries()) {
          for (const seed of [3, 1234]) {
            const name = names[(i + seed) % names.length];
            // With a wander in pitch and level, as a landing's sound has
            const options = { seed, material, pitch: 1.03, level: -1.2 };
            const there = await player.makeSound(name, options);
            if (!same(there, clack.synth(name, options))) {
              differ.push(`${label} ${name} ${material} ${seed}`);
            }
          }
        }
      };
      await check("code");
      // The foley dashboard's voicing reaches the worker
      const voicing = JSON.parse(JSON.stringify(clack.VOICING));
      Object.assign(voicing.materials.wood.piece, { pitch: 1.4, tilt: 1 });
      player.tuneVoicing(voicing);
      await check("tuned");
      player.tuneVoicing(null);
      await check("untuned");
      return differ;
    });
    expect(differ).toEqual([]);
    const after = await made(page);
    // (and any sound made ahead meanwhile)
    expect(after.worker - before.worker).toBeGreaterThanOrEqual(30);
    expect(after.here).toBe(before.here);
  });

  test("a sound wanted ahead comes from the worker, at its time", async ({
    page,
  }) => {
    test.skip(NO_WORKER, "no worker in this mode");
    await warm(page);
    await useFakeContext(page);
    const before = await made(page);
    await page.evaluate(() =>
      window.app.$sound.player.play([{ name: "flat", material: "glass" }], {
        delay: 0.6,
      })
    );
    await expect
      .poll(() => page.evaluate(() => window.__starts))
      .toEqual([0.6]);
    const after = await made(page);
    expect(after.here).toBe(before.here);
    expect(after.worker).toBeGreaterThan(before.worker);
    expect(await requests(page)).toEqual(["flat 0.60 true"]);
  });

  test("a sound wanted with no time to spare is made at once, and plays once", async ({
    page,
  }) => {
    await useFakeContext(page);
    const before = await made(page);
    const [starts, here] = await page.evaluate(() => {
      const { player } = window.app.$sound;
      player.play([{ name: "cap", material: "metal" }]);
      player.play([{ name: "wall", material: "metal" }], { delay: 0.03 });
      return [window.__starts.slice(), player.made.here];
    });
    expect(starts).toEqual([0, 0.03]);
    // Both made here, at once (the sounds then made ahead are not counted)
    expect(here - before.here).toBe(2);
    // Nothing comes later from the worker
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => window.__starts)).toEqual([0, 0.03]);
  });

  test("a sound the busy worker can't make in time is made here at once", async ({
    page,
  }) => {
    test.skip(NO_WORKER, "no worker in this mode");
    await warm(page);
    await useFakeContext(page);
    const before = await made(page);
    const here = await page.evaluate(() => {
      const { player } = window.app.$sound;
      // A second's work and more for the worker, asked first
      const list = [];
      for (let i = 0; i < 60; i++) {
        list.push(
          player.makeSound("smash", { seed: i + 1, material: "glass" })
        );
      }
      window.__busy = Promise.all(list).then(() => true);
      player.play([{ name: "flat", material: "wood" }], { delay: 0.4 });
      // Made in the request's own task, started there
      return [player.made.here, window.__starts.slice()];
    });
    expect(here).toEqual([before.here + 1, [0.4]]);
    await expect.poll(() => page.evaluate(() => window.__busy)).toBe(true);
    expect(await page.evaluate(() => window.__starts)).toEqual([0.4]);
    const after = await made(page);
    expect(after.late).toBe(before.late);
    expect(after.dropped).toBe(before.dropped);
  });

  test("a sound the worker is slow with is made here by its time, once", async ({
    page,
  }) => {
    test.skip(NO_WORKER, "no worker in this mode");
    await warm(page);
    await useFakeContext(page);
    // Every request reaches the worker 1.2 s late, which the player can't know
    await slowWorker(page, 1200);
    const before = await made(page);
    const here = await page.evaluate(() => {
      const { player } = window.app.$sound;
      player.play([{ name: "flat", material: "wood" }], { delay: 1 });
      return player.made.here;
    });
    // Asked of the worker
    expect(here).toBe(before.here);
    await expect.poll(() => page.evaluate(() => window.__starts)).toEqual([1]);
    let after = await made(page);
    expect(after.late - before.late).toBe(1);
    expect(after.here - before.here).toBe(1);
    // The worker's copy, made since, is not played as well
    await drainWorker(page);
    expect(await page.evaluate(() => window.__starts)).toEqual([1]);
    after = await made(page);
    expect(after.worker).toBeGreaterThan(before.worker);
    expect(after.dropped).toBe(before.dropped);
  });

  test("a sound with a slow synth plays on time", async ({ page }) => {
    test.skip(NO_WORKER, "no worker in this mode");
    await warm(page);
    // The context's clock stands still: each sound, made here or in the
    // worker, however long either takes, starts at its own time, once
    await useFakeContext(page);
    await slowWorker(page, 120);
    const before = await made(page);
    for (const delay of [0.15, 0.25, 0.4]) {
      await page.evaluate(
        (delay) =>
          window.app.$sound.player.play([{ name: "flat", material: "metal" }], {
            delay,
          }),
        delay
      );
    }
    await expect
      .poll(() => page.evaluate(() => window.__starts.length))
      .toBe(3);
    await drainWorker(page);
    expect(
      await page.evaluate(() => window.__starts.slice().sort((a, b) => a - b))
    ).toEqual([0.15, 0.25, 0.4]);
    expect((await made(page)).dropped).toBe(before.dropped);
  });

  // The fallback's timer comes when there is no longer time to make the
  // sound here before its start (the main thread was held up to just before
  // it): the sound is left to the worker's copy, which plays if it comes in
  // time and is dropped if not, never late, never twice
  const tooCloseToMake = (page, { pastStartAt } = {}) =>
    page.evaluate((pastStartAt) => {
      const { player } = window.app.$sound;
      player.play([{ name: "flat", material: "glass" }], { delay: 1 });
      // Held up to just before the start, by the fallback's time
      window.__clock.t = 0.999;
      if (pastStartAt) {
        // After the fallback's timer (due at most 0.89 s in), before the
        // worker's copy comes back (held 1.5 s)
        setTimeout(() => (window.__clock.t = 1.5), pastStartAt);
      }
      return player.made.here;
    }, pastStartAt);

  test("a fallback too late to make the sound leaves it to the worker", async ({
    page,
  }) => {
    test.skip(NO_WORKER, "no worker in this mode");
    await warm(page);
    await useFakeContext(page);
    await slowWorker(page, 1500);
    const before = await made(page);
    expect(await tooCloseToMake(page)).toBe(before.here);
    await expect.poll(() => page.evaluate(() => window.__starts)).toEqual([1]);
    await drainWorker(page);
    expect(await page.evaluate(() => window.__starts)).toEqual([1]);
    const after = await made(page);
    expect(after.here).toBe(before.here);
    expect(after.late).toBe(before.late);
    expect(after.dropped).toBe(before.dropped);
    expect(after.worker).toBeGreaterThan(before.worker);
  });

  test("a fallback too late to make the sound, then a copy too late, drops it once", async ({
    page,
  }) => {
    test.skip(NO_WORKER, "no worker in this mode");
    await warm(page);
    await useFakeContext(page);
    await slowWorker(page, 1500);
    const before = await made(page);
    expect(await tooCloseToMake(page, { pastStartAt: 1200 })).toBe(before.here);
    await expect
      .poll(async () => (await made(page)).dropped)
      .toBe(before.dropped + 1);
    await drainWorker(page);
    expect(await page.evaluate(() => window.__starts)).toEqual([]);
    const after = await made(page);
    expect(after.dropped).toBe(before.dropped + 1);
    expect(after.here).toBe(before.here);
    expect(after.late).toBe(before.late);
  });

  test("a sound whose time has passed when it is ready is dropped", async ({
    page,
  }) => {
    test.skip(NO_WORKER, "no worker in this mode");
    await warm(page);
    await useFakeContext(page);
    const before = await made(page);
    // The worker's copy comes after the start: the main thread was held
    // past it
    const here = await page.evaluate(() => {
      const { player } = window.app.$sound;
      player.play([{ name: "flat", material: "glass" }], { delay: 1 });
      window.__clock.t = 1.5;
      return player.made.here;
    });
    expect(here).toBe(before.here);
    await expect
      .poll(async () => (await made(page)).dropped)
      .toBe(before.dropped + 1);
    // The fallback's time comes and goes: it neither makes it nor plays it
    await page.waitForTimeout(1000);
    expect(await page.evaluate(() => window.__starts)).toEqual([]);
    expect((await made(page)).here).toBe(before.here);
    expect((await made(page)).dropped).toBe(before.dropped + 1);

    // The fallback's time comes after the start: dropped, not made
    await slowWorker(page, 1200);
    await page.evaluate(() => {
      window.__clock.t = 0;
      window.app.$sound.player.play([{ name: "wall", material: "glass" }], {
        delay: 1,
      });
      window.__clock.t = 1.5;
    });
    await expect
      .poll(async () => (await made(page)).dropped)
      .toBe(before.dropped + 2);
    await drainWorker(page);
    expect(await page.evaluate(() => window.__starts)).toEqual([]);
    const after = await made(page);
    expect(after.here).toBe(before.here);
    expect(after.late).toBe(before.late);
  });

  test("without board animation a spread starts each sound at its time", async ({
    page,
  }) => {
    await warm(page);
    const sound = await page.evaluate(() => window.app.$store.state.ui.sound);
    try {
      await setUI(page, "animateBoard", true);
      await loadPTN(
        page,
        '[Size "5"]\n\n1. a1 e5 2. c3 Sc4 3. Cd3 a2 4. d3< b2'
      );
      await setUI(page, "animateBoard", false);
      await setUI(page, "sound", "moves");
      await useFakeContext(page);
      const before = await made(page);
      // None of its sounds made ahead, and the move's commit, Vue and the
      // board hold the main thread 100 ms after they are asked for
      await page.evaluate(() => {
        const { $store, $sound } = window.app;
        const stop = $store.subscribe(({ type }) => {
          if (type === "game/INSERT_PLY") {
            window.__clock.t += 0.1;
            stop();
          }
        });
        $sound.player.forget();
        return $store.dispatch("game/INSERT_PLY", "2c3<11");
      });
      expect(await requests(page)).toEqual(["flat 0.00 true", "cap 0.09 true"]);
      await expect
        .poll(() => page.evaluate(() => window.__starts))
        .toEqual([0, 0.09]);
      await page.waitForTimeout(500);
      expect(await page.evaluate(() => window.__starts)).toEqual([0, 0.09]);
      const after = await made(page);
      expect(after.dropped).toBe(before.dropped);
    } finally {
      await setUI(page, "animateBoard", true);
      await setUI(page, "sound", sound);
    }
  });

  test("a hidden page makes its sounds at once", async ({ page }) => {
    await warm(page);
    await useFakeContext(page);
    const before = await made(page);
    const here = await page.evaluate(() => {
      const { player } = window.app.$sound;
      Object.defineProperty(document, "hidden", {
        configurable: true,
        get: () => true,
      });
      try {
        player.play([{ name: "flat", material: "glass" }], { delay: 1 });
      } finally {
        delete document.hidden;
      }
      return [player.made.here, window.__starts.slice()];
    });
    expect(here).toEqual([before.here + 1, [1]]);
  });

  test("a fallback pending when the context is replaced makes nothing", async ({
    page,
  }) => {
    test.skip(NO_WORKER, "no worker in this mode");
    await warm(page);
    await useFakeContext(page);
    await slowWorker(page, 1200);
    const before = await made(page);
    await page.evaluate(() =>
      window.app.$sound.player.play([{ name: "flat", material: "wood" }], {
        delay: 1,
      })
    );
    await useFakeContext(page);
    // Past the fallback's time and the worker's copy
    await page.waitForTimeout(1200);
    await drainWorker(page);
    const after = await made(page);
    expect(after.here).toBe(before.here);
    expect(after.late).toBe(before.late);
    expect(after.dropped).toBe(before.dropped);
    expect(await page.evaluate(() => window.__starts)).toEqual([]);
  });

  test("a worker that stops answering is given up", async ({
    browser,
  }, testInfo) => {
    test.skip(NO_WORKER, "no worker in this mode");
    test.setTimeout(180000);
    const context = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
    });
    try {
      // A worker that answers once, then hangs without an error
      await context.route(/sound\.worker\.js/, (route) =>
        route.fulfill({
          contentType: "application/javascript",
          // As the page is cross-origin isolated, so must its worker be
          headers: {
            "Cross-Origin-Opener-Policy": "same-origin",
            "Cross-Origin-Embedder-Policy": "require-corp",
          },
          body: `let answered = false;
self.onmessage = ({ data }) => {
  if (!data || data.type !== "synth" || answered) return;
  answered = true;
  const samples = new Float32Array(64);
  self.postMessage({ id: data.id, samples, ms: 1 }, [samples.buffer]);
};`,
        })
      );
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => {
        if (!/Game not found/.test(error.message)) errors.push(error.message);
      });
      await page.goto("/", { timeout: 120000 });
      await page.waitForFunction(
        () => window.app && window.app.$store && window.app.$game,
        null,
        { timeout: 120000 }
      );
      await page.evaluate(() => window.app.$sound.player.prime("wood"));
      // Made on the main thread once the worker is given up
      await expect
        .poll(
          () =>
            page.evaluate(() =>
              window.app.$sound.player.ready("smash", "wood")
            ),
          { timeout: 60000 }
        )
        .toBe(2);
      const counts = await made(page);
      expect(counts.worker).toBe(1);
      expect(counts.here).toBeGreaterThan(0);
      // and a landing then is made here at once
      await useFakeContext(page);
      const here = await page.evaluate(() => {
        const { player } = window.app.$sound;
        player.play([{ name: "flat", material: "glass" }], { delay: 1 });
        return player.made.here;
      });
      expect(here).toBe(counts.here + 1);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("sounds made ahead are made off the main thread", async ({ page }) => {
    const before = await made(page);
    const longTasks = await page.evaluate(async () => {
      const { clack, player } = window.app.$sound;
      const tasks = [];
      const observer = new PerformanceObserver((list) =>
        tasks.push(...list.getEntries().map((entry) => entry.duration))
      );
      observer.observe({ entryTypes: ["longtask"] });
      player.prime("metal");
      const names = Object.keys(clack.SOUNDS);
      while (names.some((name) => player.ready(name, "metal") < 2)) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
      observer.disconnect();
      return tasks;
    });
    const after = await made(page);
    if (NO_WORKER) {
      expect(after.here - before.here).toBe(16);
    } else {
      expect(after.here).toBe(before.here);
      expect(after.worker - before.worker).toBeGreaterThanOrEqual(16);
      expect(longTasks).toEqual([]);
    }
  });

  test("a worker that fails to load leaves every sound to the main thread", async ({
    browser,
  }, testInfo) => {
    test.skip(NO_WORKER, "no worker in this mode");
    test.setTimeout(180000);
    const context = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
    });
    try {
      await context.route(/sound\.worker\.js/, (route) => route.abort());
      const page = await context.newPage();
      const errors = [];
      // (as the shared page's fixture does, less the dev environment's own)
      page.on("pageerror", (error) => {
        if (!/Game not found/.test(error.message)) errors.push(error.message);
      });
      await page.goto("/", { timeout: 120000 });
      await page.waitForFunction(
        () => window.app && window.app.$store && window.app.$game,
        null,
        { timeout: 120000 }
      );
      await page.evaluate(() => window.app.$sound.player.prime("wood"));
      await expect
        .poll(
          () =>
            page.evaluate(() =>
              window.app.$sound.player.ready("smash", "wood")
            ),
          { timeout: 60000 }
        )
        .toBe(2);
      await useFakeContext(page);
      await page.evaluate(() =>
        window.app.$sound.player.play([{ name: "flat", material: "glass" }], {
          delay: 0.2,
        })
      );
      await expect
        .poll(() => page.evaluate(() => window.__starts))
        .toEqual([0.2]);
      const counts = await made(page);
      expect(counts.worker).toBe(0);
      expect(counts.here).toBeGreaterThan(16);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });
});

const setUI = (page, key, value) =>
  page.evaluate(
    ([key, value]) => window.app.$store.dispatch("ui/SET_UI", [key, value]),
    [key, value]
  );

const dispatch = (page, action, payload) =>
  page.evaluate(
    ([action, payload]) => window.app.$store.dispatch(action, payload),
    [action, payload]
  );

// What the player was asked to play while `action` ran
const heard = async (page, action) => {
  await page.evaluate(() => (window.app.$sound.player.history.length = 0));
  await action();
  await page.waitForTimeout(300);
  return requests(page);
};

// A touch of the page, as the browser reports it to the document
const touch = (page) =>
  page.evaluate(() =>
    document.body.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true })
    )
  );

// A landing that comes sooner or later than it was going to (the 3D board's
// Animation Speed or slow motion changed mid-flight): its sound, scheduled
// already or still being made, moves with it
test.describe("retimed", () => {
  test.beforeEach(async ({ page }) => {
    await page.evaluate(() => {
      const { player } = window.app.$sound;
      player.setContextFactory(null);
      player.history.length = 0;
    });
  });
  test.afterEach(async ({ page }) => {
    await drainWorker(page);
  });

  const readyFlat = async (page) => {
    await page.evaluate(() => window.app.$sound.player.prime("stone"));
    await expect
      .poll(() =>
        page.evaluate(() => window.app.$sound.player.ready("flat", "stone"))
      )
      .toBeGreaterThan(0);
  };

  test("a scheduled sound moves with its landing", async ({ page }) => {
    await useFakeContext(page);
    await readyFlat(page);
    await page.evaluate(() => {
      window.__clock.t = 0.1;
      window.app.$sound.player.play([{ name: "flat" }], { delay: 0.6 });
    });
    expect(await page.evaluate(() => window.__starts)).toEqual([0.7]);
    // Half as long from now: stopped, and started anew at its new time
    await page.evaluate(() => window.app.$sound.player.retime(0.5));
    const [starts, stops] = await page.evaluate(() => [
      window.__starts,
      window.__stops,
    ]);
    expect(stops).toEqual([0.7]);
    expect(starts[0]).toBe(0.7);
    expect(starts[1]).toBeCloseTo(0.4, 9);
    // And back: from the new one
    await page.evaluate(() => window.app.$sound.player.retime(2));
    const again = await page.evaluate(() => [window.__starts, window.__stops]);
    expect(again[1][1]).toBeCloseTo(0.4, 9);
    expect(again[0][2]).toBeCloseTo(0.7, 9);
  });

  test("a sound already started, or about to, stays", async ({ page }) => {
    await useFakeContext(page);
    await readyFlat(page);
    await page.evaluate(() => {
      window.app.$sound.player.play([{ name: "flat" }], { delay: 0.3 });
      window.__clock.t = 0.299;
      window.app.$sound.player.retime(2);
      window.__clock.t = 0.5;
      window.app.$sound.player.retime(2);
    });
    expect(await page.evaluate(() => window.__starts)).toEqual([0.3]);
    expect(await page.evaluate(() => window.__stops)).toEqual([]);
  });

  test("a sound still being made plays at its new time", async ({ page }) => {
    test.skip(NO_WORKER, "no worker in this mode");
    await warm(page);
    await useFakeContext(page);
    await slowWorker(page, 300);
    await page.evaluate(() => {
      const { player } = window.app.$sound;
      // Nothing made ahead: it is made in the worker, which is slow
      player.forget();
      player.play([{ name: "flat", material: "glass" }], { delay: 1 });
      player.retime(1.5);
    });
    await expect
      .poll(() => page.evaluate(() => window.__starts), { timeout: 10000 })
      .toEqual([1.5]);
    expect(await page.evaluate(() => window.__stops)).toEqual([]);
  });
});

test.describe("playing on moves", () => {
  test.beforeEach(async ({ page }) => {
    await page.evaluate(() => window.app.$sound.player.setContextFactory(null));
    // loadPTN waits for animations to be on, and a test may have turned them off
    await setUI(page, "animateBoard", true);
    await loadPTN(page, '[Size "5"]\n\n1. a1 e5 2. c3 Sc4 3. Cd3 a2 4. d3< b2');
    await setUI(page, "sound", "moves");
    await setUI(page, "soundVolume", 80);
  });

  test("a move entered as text sounds as its transition ends", async ({
    page,
  }) => {
    expect(
      await heard(page, () => dispatch(page, "game/INSERT_PLY", "e1"))
    ).toEqual(["flat 0.30 true"]);
    // The default theme shows no materials: its pieces sound "none"
    expect(
      await page.evaluate(() =>
        window.app.$sound.player.history.map((request) => request.material)
      )
    ).toEqual(["none"]);
  });

  // Each landing sounds the material 3D would show for its piece, by the set
  // in use and the theme's colours, in every view (Craig, 2026-12-06)
  test.describe("in their material", () => {
    // Software rendering can take seconds to build the 3D scene
    test.describe.configure({ timeout: 180000 });
    const SAVED = "sounds-test";

    test.afterEach(async ({ page }) => {
      await page.evaluate(async (saved) => {
        const { state, dispatch } = window.app.$store;
        for (const key of [
          "board3D",
          "board25D",
          "board3DMaterials",
          "board3DMyMaterials",
        ]) {
          await dispatch("ui/SET_UI", [key, state.ui.defaults[key]]);
        }
        await dispatch("ui/SET_UI", ["themeID", "classic"]);
        await dispatch("ui/SET_UI", [
          "themes",
          state.ui.themes.filter((theme) => !theme.id.startsWith(saved)),
        ]);
      }, SAVED);
    });

    const setView = (page, view) =>
      page.evaluate(async (view) => {
        const { dispatch } = window.app.$store;
        // board25D first, so as never to pass through the other tilted view
        if (view !== "2d") {
          await dispatch("ui/SET_UI", ["board25D", view === "2.5d"]);
        }
        await dispatch("ui/SET_UI", ["board3D", view !== "2d"]);
      }, view);

    // A copy of classic, saved and shown, with these colours and more
    const saveCopy = (page, colors, more = {}) =>
      page.evaluate(
        async ([saved, colors, more]) => {
          const { state, getters, dispatch } = window.app.$store;
          const theme = JSON.parse(
            JSON.stringify(getters["ui/theme"]("classic"))
          );
          const copy = {
            ...theme,
            ...more,
            id: `${saved}-classic`,
            name: "Sounds test classic",
            isBuiltIn: false,
            colors: { ...theme.colors, ...colors },
          };
          await dispatch("ui/SET_UI", [
            "themes",
            [...state.ui.themes.filter((t) => t.id !== copy.id), copy],
          ]);
          await dispatch("ui/SET_UI", ["themeID", copy.id]);
        },
        [SAVED, colors, more]
      );

    // Classic's player 1 flat colour at alpha 0x80
    const seeThrough = (page) =>
      page.evaluate(
        () =>
          window.app.$store.getters["ui/theme"]("classic").colors.player1flat +
          "80"
      );

    // The materials the landings of `plies`, played in a new game, sound in
    const materialsOf = async (page, plies) => {
      await loadPTN(page, '[Size "5"]');
      await page.evaluate(() => (window.app.$sound.player.history.length = 0));
      for (const ply of plies) {
        await dispatch(page, "game/INSERT_PLY", ply);
      }
      return page.evaluate(() =>
        window.app.$sound.player.history.map((request) => request.material)
      );
    };

    // Black's flat (White's first move), White's flat, White's capstone
    const OPENING = ["a1", "e5", "Cc3"];
    // Black's flat, White's flat, White's wall, Black's flat, White's
    // capstone
    const EVERY_KIND = ["a1", "e5", "Sc3", "b1", "Cd3"];

    test("a move in 3D sounds its pieces' material", async ({ page }) => {
      await setView(page, "3d");
      await setUI(page, "board3DMaterials", {
        all: null,
        players: {
          sync: false,
          1: { flat: { texture: "wood" }, cap: { texture: "stone" } },
          2: { flat: { texture: "metal" } },
        },
      });
      expect(await materialsOf(page, OPENING)).toEqual([
        "metal",
        "wood",
        "stone",
      ]);
    });

    test("untextured pieces sound none in every view", async ({ page }) => {
      for (const view of ["3d", "2d", "2.5d"]) {
        await setView(page, view);
        expect(await materialsOf(page, OPENING), view).toEqual([
          "none",
          "none",
          "none",
        ]);
      }
    });

    test("see-through pieces sound glass in 3D", async ({ page }) => {
      await saveCopy(page, { player1flat: await seeThrough(page) });
      await setView(page, "3d");
      expect(await materialsOf(page, EVERY_KIND)).toEqual([
        "none",
        "glass",
        "glass",
        "none",
        "none",
      ]);
      // Glass whatever its texture
      await setUI(page, "board3DMaterials", {
        all: null,
        players: { sync: true, 1: { flat: { texture: "wood" } } },
      });
      expect(await materialsOf(page, EVERY_KIND)).toEqual([
        "wood",
        "glass",
        "glass",
        "wood",
        "none",
      ]);
      // The same in 2D and 2.5D
      for (const view of ["2d", "2.5d"]) {
        await setView(page, view);
        expect(await materialsOf(page, EVERY_KIND), view).toEqual([
          "wood",
          "glass",
          "glass",
          "wood",
          "none",
        ]);
      }
    });

    test("2D and 2.5D sound the materials 3D would", async ({ page }) => {
      await setUI(page, "board3DMaterials", {
        all: null,
        players: {
          sync: false,
          1: { flat: { texture: "wood" }, cap: { texture: "stone" } },
          2: { flat: { texture: "metal" } },
        },
      });
      for (const view of ["3d", "2d", "2.5d"]) {
        await setView(page, view);
        expect(await materialsOf(page, OPENING), view).toEqual([
          "metal",
          "wood",
          "stone",
        ]);
      }
    });

    test("2D follows Show My Materials", async ({ page }) => {
      await setView(page, "2d");
      // Never, on a theme with no materials: none, though mine are set
      await setUI(page, "board3DMaterials", {
        all: { texture: "stone" },
        players: { sync: true },
      });
      await setUI(page, "board3DMyMaterials", "never");
      expect(await materialsOf(page, OPENING)).toEqual([
        "none",
        "none",
        "none",
      ]);
      await setUI(page, "board3DMyMaterials", "always");
      expect(await materialsOf(page, OPENING)).toEqual([
        "stone",
        "stone",
        "stone",
      ]);
    });

    test("the face decides", async ({ page }) => {
      await setView(page, "3d");
      await setUI(page, "board3DMaterials", {
        all: null,
        players: {
          sync: true,
          1: {
            flat: { texture: "none" },
            flatEdge: { texture: "wood" },
            flatBorder: { texture: "metal" },
          },
        },
      });
      expect(await materialsOf(page, EVERY_KIND)).toEqual([
        "none",
        "none",
        "none",
        "none",
        "none",
      ]);
    });

    test("a theme's materials sound unless mine are on top", async ({
      page,
    }) => {
      await saveCopy(page, {}, { materials: { all: { texture: "wood" } } });
      await setView(page, "3d");
      expect(await materialsOf(page, OPENING)).toEqual([
        "wood",
        "wood",
        "wood",
      ]);
      await setUI(page, "board3DMyMaterials", "always");
      expect(await materialsOf(page, OPENING)).toEqual([
        "none",
        "none",
        "none",
      ]);
    });

    test("changing the board view primes nothing new", async ({ page }) => {
      await setUI(page, "board3DMaterials", {
        all: null,
        players: { sync: true, 1: { flat: { texture: "wood" } } },
      });
      // Count what is primed, then put the player back as it was
      await page.evaluate(() => {
        const { player } = window.app.$sound;
        const prime = player.prime;
        window.__primed = { list: [], prime };
        player.prime = function (...args) {
          window.__primed.list.push(args[0]);
          return prime.apply(this, args);
        };
      });
      let primed;
      try {
        for (const view of ["3d", "2d", "2.5d", "2d"]) {
          await setView(page, view);
        }
      } finally {
        primed = await page.evaluate(() => {
          const { list, prime } = window.__primed;
          window.app.$sound.player.prime = prime;
          delete window.__primed;
          return list;
        });
      }
      expect(primed).toEqual([]);
    });

    test("the materials in use are made ahead", async ({ page }) => {
      await page.evaluate(() =>
        window.app.$sound.player.setContextFactory(null)
      );
      const ready = (material) =>
        page.evaluate(
          // (on the board's squares, which have no material here)
          (material) =>
            window.app.$sound.player.ready("flat", material, "none"),
          material
        );
      expect(await ready("wood")).toBe(0);
      await setView(page, "3d");
      await setUI(page, "board3DMaterials", {
        all: null,
        players: { sync: true, 1: { flat: { texture: "wood" } } },
      });
      await expect.poll(() => ready("wood"), { timeout: 30000 }).toBe(2);
      expect(await ready("glass")).toBe(0);
      await saveCopy(page, { player1flat: await seeThrough(page) });
      await expect.poll(() => ready("glass"), { timeout: 30000 }).toBe(2);
    });
  });

  test("a stack being spread sounds each drop", async ({ page }) => {
    expect(
      await heard(page, () => dispatch(page, "game/INSERT_PLY", "2c3<11"))
    ).toEqual(["flat 0.30 true", "cap 0.39 true"]);
  });

  test("without board animation a move sounds at once", async ({ page }) => {
    await setUI(page, "animateBoard", false);
    expect(
      await heard(page, () => dispatch(page, "game/INSERT_PLY", "e1"))
    ).toEqual(["flat 0.00 true"]);
  });

  test("a move made on the board sounds", async ({ page }) => {
    // A placement by tapping a square
    expect(
      await heard(page, () =>
        dispatch(page, "game/SELECT_SQUARE", { square: "e1" })
      )
    ).toEqual(["flat 0.30 true"]);
    // A piece picked up and set down on the next square (Black's wall, c4
    // to b4) lands when it gets there
    const taps = async () => {
      await dispatch(page, "game/SELECT_SQUARE", { square: "c4" });
      await dispatch(page, "game/SELECT_SQUARE", { square: "b4" });
    };
    expect(await heard(page, taps)).toEqual(["wall 0.30 true"]);
  });

  const tap = (page, square) =>
    dispatch(page, "game/SELECT_SQUARE", { square });

  test("a stack spread by taps sounds each piece as it is set down", async ({
    page,
  }) => {
    // White's c3 holds a flat under the capstone; b3 and a3 are empty
    expect(await heard(page, () => tap(page, "c3"))).toEqual([]);
    expect(await heard(page, () => tap(page, "b3"))).toEqual([
      "flat 0.30 true",
    ]);
    expect(await heard(page, () => tap(page, "a3"))).toEqual(["cap 0.30 true"]);
    expect(
      await page.evaluate(() => window.app.$store.state.game.position.ply.text)
    ).toBe("2c3<11");
  });

  test("a piece set down on one just dropped lands on a stack", async ({
    page,
  }) => {
    // Both pieces onto the empty d3: the flat, then the capstone on it
    await tap(page, "c3");
    expect(await heard(page, () => tap(page, "d3"))).toEqual([
      "flat 0.30 true",
    ]);
    expect(await heard(page, () => tap(page, "d3"))).toEqual([
      "capStack 0.30 true",
    ]);
    expect(
      await page.evaluate(() => window.app.$store.state.game.position.ply.text)
    ).toBe("2c3>");
  });

  test("pieces set down on other pieces land on stacks", async ({ page }) => {
    // b3 holds a black flat and a3 a stack of two
    await loadPTN(
      page,
      '[Size "5"]\n\n1. a1 e5 2. c3 Sc4 3. Cd3 a2 4. d3< b2 5. a3 b2+ 6. a4 a2+'
    );
    await tap(page, "c3");
    expect(await heard(page, () => tap(page, "b3"))).toEqual([
      "flatStack 0.30 true",
    ]);
    expect(await heard(page, () => tap(page, "a3"))).toEqual([
      "capStack 0.30 true",
    ]);
  });

  // A stack in hand that hasn't left its own square: each tap on that square
  // sets the bottom piece in hand back down on it, the last one too
  test("pieces set down on their own square sound", async ({ page }) => {
    // c3: White, Black, White
    await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x2,121,x2/x5/x5 1 10"]');
    expect(await heard(page, () => tap(page, "c3"))).toEqual([]);
    expect(await heard(page, () => tap(page, "c3"))).toEqual([
      "flat 0.30 true",
    ]);
    expect(await heard(page, () => tap(page, "c3"))).toEqual([
      "flatStack 0.30 true",
    ]);
    // The last, which ends the move without playing it
    expect(await heard(page, () => tap(page, "c3"))).toEqual([
      "flatStack 0.30 true",
    ]);
    expect(
      await page.evaluate(() => ({
        hand: window.app.$store.state.game.selected.pieces.length,
        plies: window.app.$store.state.game.ptn.allPlies.length,
      }))
    ).toEqual({ hand: 0, plies: 0 });
    // Some set down in place, the rest carried on: each sounds once
    await tap(page, "c3");
    expect(await heard(page, () => tap(page, "c3"))).toEqual([
      "flat 0.30 true",
    ]);
    expect(await heard(page, () => tap(page, "b3"))).toEqual([
      "flat 0.30 true",
    ]);
    expect(await heard(page, () => tap(page, "a3"))).toEqual([
      "flat 0.30 true",
    ]);
    expect(
      await page.evaluate(() => window.app.$store.state.game.position.ply.text)
    ).toBe("2c3<11");
  });

  // A right-click lifts only the top piece (each further one, another from
  // below), so the hand lands back on the rest of its stack
  const rightClick = (page, square) =>
    dispatch(page, "game/SELECT_SQUARE", { square, alt: true });
  const handState = (page) =>
    page.evaluate(() => ({
      hand: window.app.$store.state.game.selected.pieces.length,
      plies: window.app.$store.state.game.ptn.allPlies.length,
    }));

  test("a partial hand put back on its own stack sounds", async ({ page }) => {
    // c3: White, Black, White
    await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x2,121,x2/x5/x5 1 10"]');
    const lift = async (lifts) => {
      for (let i = 0; i < lifts; i++) {
        expect(
          await heard(page, () => rightClick(page, "c3")),
          `lift ${i + 1} of ${lifts}`
        ).toEqual([]);
      }
    };
    for (const lifts of [1, 2]) {
      // Escape puts the whole hand back at once
      await lift(lifts);
      expect(
        await heard(page, () => dispatch(page, "game/CANCEL_MOVE")),
        `Escape, ${lifts} in hand`
      ).toEqual(["flatStack 0.30 true"]);
      expect(await handState(page)).toEqual({ hand: 0, plies: 0 });
      // Each tap on the square sets one down; each lands on the stack
      await lift(lifts);
      for (let i = 0; i < lifts; i++) {
        expect(
          await heard(page, () => tap(page, "c3")),
          `tap ${i + 1} of ${lifts}`
        ).toEqual(["flatStack 0.30 true"]);
      }
      expect(await handState(page)).toEqual({ hand: 0, plies: 0 });
    }
  });

  // A left-click lifts only as many as the carry limit: on a stack taller
  // than it, the hand put back lands on the rest of its own stack, and
  // sounds once (task 49's review)
  test("a carry-limit hand of a taller stack put back sounds once", async ({
    page,
  }) => {
    // b2: five pieces on a 3x3 board, whose carry limit is 3
    await loadPTN(page, '[Size "3"]\n[TPS "x3/x,12121,x/x3 1 10"]');
    expect(await heard(page, () => tap(page, "b2"))).toEqual([]);
    expect(
      await page.evaluate(() => window.app.$store.state.game.selected.pieces)
    ).toHaveLength(3);
    expect(await heard(page, () => dispatch(page, "game/CANCEL_MOVE"))).toEqual(
      ["flatStack 0.30 true"]
    );
    expect(await handState(page)).toEqual({ hand: 0, plies: 0 });
  });

  test("a partial hand spread by right-click and taps sounds each drop", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x2,121,x2/x5/x5 1 10"]');
    await rightClick(page, "c3");
    expect(await heard(page, () => rightClick(page, "c3"))).toEqual([]);
    expect(await heard(page, () => tap(page, "b3"))).toEqual([
      "flat 0.30 true",
    ]);
    expect(await heard(page, () => tap(page, "a3"))).toEqual([
      "flat 0.30 true",
    ]);
    expect(
      await page.evaluate(() => window.app.$store.state.game.position.ply.text)
    ).toBe("2c3<11");
  });

  test("the rest carried on after some were set down in place sound once", async ({
    page,
  }) => {
    // c3: White, Black, White; two set back down, the last onto b3
    await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x2,121,x2/x5/x5 1 10"]');
    await tap(page, "c3");
    await tap(page, "c3");
    await tap(page, "c3");
    expect(await heard(page, () => tap(page, "b3"))).toEqual([
      "flat 0.30 true",
    ]);
    expect(
      await page.evaluate(() => window.app.$store.state.game.position.ply.text)
    ).toBe("c3<");
  });

  test("Escape after some were set down in place sounds the rest landing", async ({
    page,
  }) => {
    // c3: White, Black, White
    await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x2,121,x2/x5/x5 1 10"]');
    // Nothing set down: all three put back onto the board
    await tap(page, "c3");
    expect(await heard(page, () => dispatch(page, "game/CANCEL_MOVE"))).toEqual(
      ["flat 0.30 true"]
    );
    // One set down, then the other two called back onto it
    await tap(page, "c3");
    await tap(page, "c3");
    expect(await heard(page, () => dispatch(page, "game/CANCEL_MOVE"))).toEqual(
      ["flatStack 0.30 true"]
    );
    expect(
      await page.evaluate(() => window.app.$store.state.game.selected.pieces)
    ).toEqual([]);
  });

  test("picking up is silent, and what is put back lands", async ({ page }) => {
    // Both pieces of a stack, picked up
    expect(await heard(page, () => tap(page, "c3"))).toEqual([]);
    // and put back by Escape: named for the capstone on top, on the board
    expect(await heard(page, () => dispatch(page, "game/CANCEL_MOVE"))).toEqual(
      ["cap 0.30 true"]
    );
    // A single flat, picked up
    expect(await heard(page, () => tap(page, "e5"))).toEqual([]);
    // and put back by a tap
    expect(await heard(page, () => tap(page, "e5"))).toEqual([
      "flat 0.30 true",
    ]);
    expect(
      await page.evaluate(() => window.app.$store.state.game.selected.pieces)
    ).toEqual([]);
    // and by Escape
    await tap(page, "e5");
    expect(await heard(page, () => dispatch(page, "game/CANCEL_MOVE"))).toEqual(
      ["flat 0.30 true"]
    );
  });

  // A move made by taps that has left its own square, called back: its
  // pieces return to it together, and land as one, named as any set down
  test("a stack move called back sounds its pieces returning", async ({
    page,
  }) => {
    const away = async () => {
      await tap(page, "c3"); // the flat and the capstone
      await tap(page, "b3"); // the flat set down, the capstone over b3
    };
    // By Escape
    await away();
    expect(await heard(page, () => dispatch(page, "game/CANCEL_MOVE"))).toEqual(
      ["cap 0.30 true"]
    );
    // By a tap on the square it came from
    await away();
    expect(await heard(page, () => tap(page, "c3"))).toEqual(["cap 0.30 true"]);
    // By choosing a piece from the reserve instead, which stays chosen
    await away();
    expect(
      await heard(page, () =>
        dispatch(page, "game/SELECT_PIECE", { type: "flat" })
      )
    ).toEqual(["cap 0.30 true"]);
    await dispatch(page, "game/CANCEL_MOVE");
    // Nothing was played
    expect(
      await page.evaluate(() => window.app.$store.state.game.position.ply.text)
    ).toBe("b2");
  });

  test("pieces called back onto a stack land on it", async ({ page }) => {
    // c3: four, White's on top; one put back, one set down on b3, and two
    // called back onto the one left
    await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x2,2121,x2/x5/x5 1 10"]');
    await tap(page, "c3");
    await tap(page, "c3");
    await tap(page, "b3");
    expect(await heard(page, () => dispatch(page, "game/CANCEL_MOVE"))).toEqual(
      ["flatStack 0.30 true"]
    );
  });

  test("without board animation pieces called back sound at once", async ({
    page,
  }) => {
    await setUI(page, "animateBoard", false);
    await tap(page, "c3");
    await tap(page, "b3");
    expect(await heard(page, () => dispatch(page, "game/CANCEL_MOVE"))).toEqual(
      ["cap 0.00 true"]
    );
  });

  // A stack move made with the move hotkeys: the number keys pick up or set
  // down that many pieces on the hovered square, then on the next square in
  // the move's direction; Escape calls it back. A key press is a gesture
  // that starts audio, and the page is shared: a context that never starts
  // keeps the first touch for "the first touch starts audio", so what the
  // player is asked to play here is never played.
  test.describe("by move hotkeys", () => {
    test.beforeEach(async ({ page }) => {
      await useFakeContext(page, { state: "suspended" });
    });

    const key = async (page, square, name) => {
      if (square) await dispatch(page, "game/HOVER_SQUARE", square);
      await page.keyboard.press(name);
    };

    test("a stack move made by hotkeys sounds as the same move by taps", async ({
      page,
    }) => {
      const byTaps = [
        await heard(page, () => tap(page, "c3")),
        await heard(page, () => tap(page, "b3")),
        await heard(page, () => tap(page, "a3")),
      ];
      expect(byTaps).toEqual([[], ["flat 0.30 false"], ["cap 0.30 false"]]);
      await dispatch(page, "game/UNDO");
      const byKeys = [
        await heard(page, () => key(page, "c3", "2")),
        await heard(page, () => key(page, "b3", "1")),
        await heard(page, () => key(page, null, "1")),
      ];
      expect(byKeys).toEqual(byTaps);
      expect(
        await page.evaluate(
          () => window.app.$store.state.game.position.ply.text
        )
      ).toBe("2c3<11");
    });

    test("pieces set down together by a hotkey land as one", async ({
      page,
    }) => {
      // b1: White, Black, White; two set down on c1's stack, the last on d1
      await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x5/x5/x,121,12,x2 1 10"]');
      expect(await heard(page, () => key(page, "b1", "3"))).toEqual([]);
      expect(await heard(page, () => key(page, "c1", "2"))).toEqual([
        "flatStack 0.30 false",
      ]);
      expect(await heard(page, () => key(page, null, "1"))).toEqual([
        "flat 0.30 false",
      ]);
      expect(
        await page.evaluate(
          () => window.app.$store.state.game.position.ply.text
        )
      ).toBe("3b1>21");
    });

    test("pieces set down on their own square by hotkeys sound", async ({
      page,
    }) => {
      // c3: White, Black, White
      await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x2,121,x2/x5/x5 1 10"]');
      expect(await heard(page, () => key(page, "c3", "3"))).toEqual([]);
      expect(await heard(page, () => key(page, null, "1"))).toEqual([
        "flat 0.30 false",
      ]);
      expect(await heard(page, () => key(page, null, "1"))).toEqual([
        "flatStack 0.30 false",
      ]);
      expect(await heard(page, () => key(page, null, "1"))).toEqual([
        "flatStack 0.30 false",
      ]);
      // Two set down together land as one
      expect(await heard(page, () => key(page, null, "3"))).toEqual([]);
      expect(await heard(page, () => key(page, null, "2"))).toEqual([
        "flat 0.30 false",
      ]);
      expect(await heard(page, () => key(page, null, "1"))).toEqual([
        "flatStack 0.30 false",
      ]);
      expect(
        await page.evaluate(() => ({
          hand: window.app.$store.state.game.selected.pieces.length,
          plies: window.app.$store.state.game.ptn.allPlies.length,
        }))
      ).toEqual({ hand: 0, plies: 0 });
    });

    test("the rest carried on by a hotkey after some were set down in place sound once", async ({
      page,
    }) => {
      // c3: White, Black, White; one set back down, the other two onto b3
      await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x2,121,x2/x5/x5 1 10"]');
      await key(page, "c3", "3");
      await key(page, null, "1");
      expect(await heard(page, () => key(page, "b3", "2"))).toEqual([
        "flat 0.30 false",
      ]);
      expect(
        await page.evaluate(
          () => window.app.$store.state.game.position.ply.text
        )
      ).toBe("2c3<");
    });

    test("Escape after some were set down in place by hotkeys sounds the rest", async ({
      page,
    }) => {
      await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x2,121,x2/x5/x5 1 10"]');
      await key(page, "c3", "3");
      expect(await heard(page, () => key(page, null, "Escape"))).toEqual([
        "flat 0.30 false",
      ]);
      await key(page, "c3", "3");
      await key(page, null, "1");
      expect(await heard(page, () => key(page, null, "Escape"))).toEqual([
        "flatStack 0.30 false",
      ]);
    });

    test("a stack move by hotkeys called back sounds its pieces returning", async ({
      page,
    }) => {
      const move = async () => {
        await key(page, "c3", "2");
        await key(page, "b3", "1");
        await key(page, null, "Escape");
      };
      expect(await heard(page, move)).toEqual([
        "flat 0.30 false",
        "cap 0.30 false",
      ]);
      expect(
        await page.evaluate(
          () => window.app.$store.state.game.position.ply.text
        )
      ).toBe("b2");
    });

    test("pieces set down by taps or hotkeys, or called back, sound their material", async ({
      page,
    }) => {
      // Software rendering can take seconds to build the 3D scene
      test.setTimeout(180000);
      // In 3D, every piece wood
      await setUI(page, "board25D", false);
      await setUI(page, "board3D", true);
      await setUI(page, "board3DMaterials", {
        all: { texture: "wood" },
        players: { sync: true },
      });
      try {
        const sounds = () =>
          page.evaluate(() =>
            window.app.$sound.player.history.map(
              ({ name, material }) => `${name} ${material}`
            )
          );
        // Spread by taps
        await heard(page, async () => {
          await tap(page, "c3");
          await tap(page, "b3");
          await tap(page, "a3");
        });
        expect(await sounds()).toEqual(["flat wood", "cap wood"]);
        await dispatch(page, "game/UNDO");
        // The same move by hotkeys
        await heard(page, async () => {
          await key(page, "c3", "2");
          await key(page, "b3", "1");
          await key(page, null, "1");
        });
        expect(await sounds()).toEqual(["flat wood", "cap wood"]);
        await dispatch(page, "game/UNDO");
        // Called back
        await heard(page, async () => {
          await tap(page, "c3");
          await tap(page, "b3");
          await dispatch(page, "game/CANCEL_MOVE");
        });
        expect(await sounds()).toEqual(["flat wood", "cap wood"]);
      } finally {
        await page.evaluate(async () => {
          const { state, dispatch } = window.app.$store;
          for (const key of ["board3D", "board25D", "board3DMaterials"]) {
            await dispatch("ui/SET_UI", [key, state.ui.defaults[key]]);
          }
        });
      }
    });

    test("a capstone flattening a wall by hotkeys sounds the smash", async ({
      page,
    }) => {
      // a1: White, Black and White's capstone; c1, Black's wall
      await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x5/x5/121C,x,2S,x2 1 10"]');
      expect(await heard(page, () => key(page, "a1", "3"))).toEqual([]);
      expect(await heard(page, () => key(page, "b1", "2"))).toEqual([
        "flat 0.30 false",
      ]);
      expect(await heard(page, () => key(page, null, "1"))).toEqual([
        "smash 0.30 false",
      ]);
      expect(
        await page.evaluate(
          () => window.app.$store.state.game.position.ply.text
        )
      ).toBe("3a1>21*");
    });
  });

  test("another game opened while a move is made by taps is silent", async ({
    page,
  }) => {
    // The same position in a new game: the same pieces, on the same squares
    await tap(page, "c3");
    await tap(page, "b3");
    expect(
      await heard(page, async () => {
        await loadPTN(
          page,
          '[Size "5"]\n\n1. a1 e5 2. c3 Sc4 3. Cd3 a2 4. d3< b2'
        );
        await setUI(page, "soundVolume", 70);
      })
    ).toEqual([]);
  });

  test("calling back a piece from the reserve, or a move in Live Games, is silent", async ({
    page,
  }) => {
    // A piece chosen from the reserve
    await dispatch(page, "game/SELECT_PIECE", { type: "flat" });
    expect(await heard(page, () => dispatch(page, "game/CANCEL_MOVE"))).toEqual(
      []
    );
    // In Live Games, a move made by taps called back
    await setUI(page, "sound", "live");
    await tap(page, "c3");
    await tap(page, "b3");
    expect(await heard(page, () => dispatch(page, "game/CANCEL_MOVE"))).toEqual(
      []
    );
  });

  test("without board animation a piece set down sounds at once", async ({
    page,
  }) => {
    await setUI(page, "animateBoard", false);
    await tap(page, "c3");
    expect(await heard(page, () => tap(page, "b3"))).toEqual([
      "flat 0.00 true",
    ]);
    expect(await heard(page, () => tap(page, "a3"))).toEqual(["cap 0.00 true"]);
  });

  test("Live Games is silent while a move is made by taps", async ({
    page,
  }) => {
    await setUI(page, "sound", "live");
    const taps = async () => {
      await tap(page, "c3");
      await tap(page, "b3");
      await tap(page, "a3");
    };
    expect(await heard(page, taps)).toEqual([]);
  });

  test("a move the game already has sounds", async ({ page }) => {
    await dispatch(page, "game/INSERT_PLY", "e1");
    const back = () => dispatch(page, "game/PREV", { half: false, times: 1 });
    // Entered as text
    await back();
    expect(
      await heard(page, () => dispatch(page, "game/INSERT_PLY", "e1"))
    ).toEqual(["flat 0.30 true"]);
    // Made on the board
    await back();
    expect(
      await heard(page, () =>
        dispatch(page, "game/SELECT_SQUARE", { square: "e1" })
      )
    ).toEqual(["flat 0.30 true"]);
  });

  test("a flat tapped into a wall sounds the wall", async ({ page }) => {
    const tap = () => dispatch(page, "game/SELECT_SQUARE", { square: "e1" });
    await tap();
    expect(await heard(page, tap)).toEqual(["wall 0.30 true"]);
    // And again when the wall is a move the game already has
    await dispatch(page, "game/PREV", { half: false, times: 1 });
    await dispatch(page, "game/INSERT_PLY", "e1");
    expect(await heard(page, tap)).toEqual(["wall 0.30 true"]);
    // White's capstone is on d3, so the next tap makes it a flat again
    expect(await heard(page, tap)).toEqual(["flat 0.30 true"]);
  });

  test("navigation, undo and loading are silent", async ({ page }) => {
    await dispatch(page, "game/INSERT_PLY", "e1");
    const quiet = async () => {
      await dispatch(page, "game/PREV", { half: false, times: 1 });
      await dispatch(page, "game/NEXT", { half: false, times: 1 });
      await dispatch(page, "game/FIRST");
      await dispatch(page, "game/LAST");
      await dispatch(page, "game/UNDO");
      await dispatch(page, "game/REDO");
      await dispatch(page, "game/INSERT_PLIES", { plies: "e2 d1" });
    };
    expect(await heard(page, quiet)).toEqual([]);
    expect(await heard(page, () => loadPTN(page, GAME))).toEqual([]);
  });

  test.describe("with Navigation Sounds", () => {
    // One ply back or forward, as the arrow keys step
    const back = (page, payload = {}) =>
      dispatch(page, "game/PREV", { half: false, times: 1, ...payload });
    const forward = (page, payload = {}) =>
      dispatch(page, "game/NEXT", { half: false, times: 1, ...payload });
    test.beforeEach(async ({ page }) => {
      await setUI(page, "soundNavigation", true);
    });
    test.afterEach(async ({ page }) => {
      await setUI(page, "soundNavigation", false);
    });

    test("a step forward sounds the move's landings", async ({ page }) => {
      await back(page);
      await back(page);
      expect(await heard(page, () => forward(page))).toEqual([
        "capStack 0.30 true",
      ]);
      expect(await heard(page, () => forward(page))).toEqual([
        "flat 0.30 true",
      ]);
    });

    test("a step back sounds the pieces returning", async ({ page }) => {
      // b2, a placement taken back: its piece back to its reserve, laid out
      // in a line on the 2D board
      expect(await heard(page, () => back(page))).toEqual(["flat 0.30 true"]);
      // d3<: the capstone back on d3, empty
      expect(await heard(page, () => back(page))).toEqual(["cap 0.30 true"]);
    });

    test("a spread taken back sounds each group of pieces landing", async ({
      page,
    }) => {
      test.setTimeout(120000);
      const show = async (view) => {
        // board25D first, so as never to pass through the other tilted view
        await setUI(page, "board25D", view === "2.5d");
        await setUI(page, "board3D", view !== "2d");
      };
      await loadPTN(page, GAME);
      try {
        // 2c3>11. On the 2D and 2.5D boards its pieces land at once: a quick
        // clatter, as a jump's. On the 3D board the capstone, from two
        // squares away, lands a drop's gap after the flat.
        for (const [view, last] of [
          ["2d", "0.33"],
          ["2.5d", "0.33"],
          ["3d", "0.39"],
        ]) {
          await show(view);
          await expect(page.locator(".q-loading")).toHaveCount(0);
          // (again from the end until the 3D board is up)
          const takenBack = async () => {
            await dispatch(page, "game/LAST");
            return heard(page, () => back(page));
          };
          await expect
            .poll(takenBack, { message: view, timeout: 30000 })
            .toEqual(["flat 0.30 true", `capStack ${last} true`]);
        }
      } finally {
        await show("2d");
      }
    });

    test("a placement taken back lands on its pile in 2.5D", async ({
      page,
    }) => {
      const view = (tilted) =>
        page.evaluate(async (tilted) => {
          const { state, dispatch } = window.app.$store;
          for (const key of ["board25D", "board3D"]) {
            await dispatch("ui/SET_UI", [
              key,
              tilted ? true : state.ui.defaults[key],
            ]);
          }
        }, tilted);
      await view(true);
      try {
        // b2, Black's fourth flat: on top of the pile of five it came from
        expect(await heard(page, () => back(page))).toEqual([
          "flatStack 0.30 true",
        ]);
      } finally {
        await view(false);
      }
    });

    test("a step to a ply by its ID sounds as a step does", async ({
      page,
    }) => {
      await back(page);
      await back(page);
      const d3 = await page.evaluate(
        () =>
          window.app.$store.state.game.ptn.allPlies.find(
            (ply) => ply.text === "d3<"
          ).id
      );
      expect(
        await heard(page, () =>
          dispatch(page, "game/GO_TO_PLY", { plyID: d3, isDone: true })
        )
      ).toEqual(["capStack 0.30 true"]);
    });

    test("a jump of several plies sounds what it changes", async ({ page }) => {
      // To the start: every piece back to its reserve
      const start = await heard(page, () => dispatch(page, "game/FIRST"));
      expect(start.length).toBeGreaterThan(1);
      expect(start.length).toBeLessThanOrEqual(6);
      expect(start.some((sound) => sound.startsWith("cap "))).toBe(true);
      // To the end: the capstone landing on a stack among them. All come
      // within an eighth of a second
      const end = await heard(page, () => dispatch(page, "game/LAST"));
      expect(end.length).toBeGreaterThan(1);
      expect(end.length).toBeLessThanOrEqual(6);
      const times = end.map((sound) => Number(sound.split(" ")[1]));
      expect(Math.min(...times)).toBeCloseTo(0.3, 2);
      expect(Math.max(...times)).toBeLessThanOrEqual(0.44);
      expect(end.every((sound) => sound.endsWith("true"))).toBe(true);
    });

    test("a jump that goes nowhere, or is passed over, is silent", async ({
      page,
    }) => {
      expect(await heard(page, () => dispatch(page, "game/LAST"))).toEqual([]);
      expect(
        await heard(page, () =>
          dispatch(page, "game/PREV", { half: false, times: 3, quiet: true })
        )
      ).toEqual([]);
    });

    test("a step passed over without being shown is silent", async ({
      page,
    }) => {
      await back(page);
      await back(page);
      expect(await heard(page, () => forward(page, { quiet: true }))).toEqual(
        []
      );
      expect(await heard(page, () => back(page, { quiet: true }))).toEqual([]);
    });

    test("a wheel's steps sound only the last, the one shown", async ({
      page,
    }) => {
      const { scrollNavigation, scrollThreshold } = await page.evaluate(
        () => window.app.$store.state.ui
      );
      await setUI(page, "scrollNavigation", true);
      await setUI(page, "scrollThreshold", 100);
      // Not while the loading screen (as the first tilted view shows) is
      // still fading out over the board, to catch the wheel itself
      await expect(page.locator(".q-loading")).toHaveCount(0);
      const box = await page.locator(".board-container").boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      // Two plies back at once: b2, then d3<, the one shown
      const sounds = await heard(page, () => page.mouse.wheel(0, -200));
      await setUI(page, "scrollNavigation", scrollNavigation);
      await setUI(page, "scrollThreshold", scrollThreshold);
      expect(sounds).toEqual(["cap 0.30 true"]);
    });

    test("is silent without board animation, in Live Games and off", async ({
      page,
    }) => {
      await back(page);
      await setUI(page, "animateBoard", false);
      expect(await heard(page, () => back(page))).toEqual([]);
      await setUI(page, "animateBoard", true);
      await setUI(page, "sound", "live");
      expect(await heard(page, () => forward(page))).toEqual([]);
      await setUI(page, "sound", "moves");
      await setUI(page, "soundNavigation", false);
      expect(await heard(page, () => back(page))).toEqual([]);
    });
  });

  test("an illegal move is silent", async ({ page, pageErrors }) => {
    // a1 is taken. The mutation is committed, but no ply is added
    expect(
      await heard(page, () => dispatch(page, "game/APPEND_PLY", "a1"))
    ).toEqual([]);
    // Inserted, it throws before the mutation is seen
    expect(
      await heard(page, () =>
        dispatch(page, "game/INSERT_PLY", "a1").catch(() => {})
      )
    ).toEqual([]);
    pageErrors.length = 0;
  });

  test("the same move sounds again after an undo", async ({ page }) => {
    await dispatch(page, "game/INSERT_PLY", "e1");
    await dispatch(page, "game/UNDO");
    expect(
      await heard(page, () => dispatch(page, "game/INSERT_PLY", "e1"))
    ).toEqual(["flat 0.30 true"]);
  });

  test("Live Games sounds only moves arriving in a live game", async ({
    page,
  }) => {
    await setUI(page, "sound", "live");
    expect(
      await heard(page, () => dispatch(page, "game/INSERT_PLY", "e1"))
    ).toEqual([]);
    // A live game's move arrives while the board is elsewhere (the game now has
    // nine plies, so the next one is a new move)
    const live = { playtakID: "123456", syncedMainlineCount: 9 };
    await page.evaluate(
      (live) => window.app.$store.commit("game/SET_PLAYTAK_LIVE_CONFIG", live),
      live
    );
    await dispatch(page, "game/FIRST");
    expect(
      await heard(page, () =>
        dispatch(page, "game/APPEND_PLY", { ply: "e2", playtakLive: live })
      )
    ).toEqual(["flat 0.30 true"]);
  });

  // The live game has the eight plies loaded, and the spectator plays on
  const playPastLive = async (page, ply) => {
    await setUI(page, "sound", "live");
    const live = { playtakID: "123456", syncedMainlineCount: 8 };
    await page.evaluate(
      (live) => window.app.$store.commit("game/SET_PLAYTAK_LIVE_CONFIG", live),
      live
    );
    await dispatch(page, "game/INSERT_PLY", ply);
    return live;
  };

  test("a live move sounds past a spectator's different move", async ({
    page,
  }) => {
    const live = await playPastLive(page, "e1");
    // The live move becomes the main line, the spectator's a branch
    expect(
      await heard(page, () =>
        dispatch(page, "game/APPEND_PLY", { ply: "Se2", playtakLive: live })
      )
    ).toEqual(["wall 0.30 true"]);
  });

  test("a live move sounds when the spectator made it first", async ({
    page,
  }) => {
    const live = await playPastLive(page, "Se2");
    const count = await plyCount(page);
    expect(
      await heard(page, () =>
        dispatch(page, "game/APPEND_PLY", { ply: "Se2", playtakLive: live })
      )
    ).toEqual(["wall 0.30 true"]);
    expect(await plyCount(page)).toBe(count);
    // The same move arriving twice sounds once
    expect(
      await heard(page, () =>
        dispatch(page, "game/APPEND_PLY", { ply: "Se2", playtakLive: live })
      )
    ).toEqual([]);
  });

  test("Live Games is silent for a move appended outside a live game", async ({
    page,
  }) => {
    await setUI(page, "sound", "live");
    expect(
      await heard(page, () => dispatch(page, "game/APPEND_PLY", "e1"))
    ).toEqual([]);
  });

  test("off never starts audio", async ({ page }) => {
    await setUI(page, "sound", "off");
    expect(
      await heard(page, () => dispatch(page, "game/INSERT_PLY", "e1"))
    ).toEqual([]);
    await touch(page);
    await setUI(page, "sound", "moves");
    await setUI(page, "soundVolume", 0);
    expect(
      await heard(page, () => dispatch(page, "game/INSERT_PLY", "e2"))
    ).toEqual([]);
    await touch(page);
    expect(await contextMade(page)).toBe(false);
  });

  test("the first touch starts audio", async ({ page }) => {
    // A context the browser starts only while a gesture is being handled
    await useFakeContext(page, { state: "suspended" });
    await touch(page);
    expect(await page.evaluate(() => window.__resumes)).toBe(1);
  });

  test("the volume sets the gain", async ({ page }) => {
    await setUI(page, "soundVolume", 50);
    await page.evaluate(() => {
      // The fake context of "a suspended context plays nothing later", but
      // running, and keeping its gain node where the test can read it
      window.__gain = { gain: {}, connect() {} };
      window.app.$sound.player.setContextFactory(() => ({
        state: "running",
        currentTime: 0,
        destination: {},
        resume: () => Promise.resolve(),
        createBuffer: () => ({ copyToChannel() {} }),
        createGain: () => window.__gain,
        createBufferSource: () => ({ connect() {}, start() {} }),
      }));
    });
    await heard(page, () => dispatch(page, "game/INSERT_PLY", "e1"));
    expect(await page.evaluate(() => window.__gain.gain.value)).toBe(0.5);
  });

  test("a volume from a URL never breaks a move", async ({ page }) => {
    // An embed's URL values arrive as strings
    for (const [volume, gain] of [
      ["loud", null],
      ["0", null],
      ["1000", 1],
    ]) {
      // A real context for the silent ones: a real gain refuses NaN
      if (gain === null) {
        await page.evaluate(() =>
          window.app.$sound.player.setContextFactory(null)
        );
      } else {
        await useFakeContext(page);
      }
      await setUI(page, "soundVolume", volume);
      const before = await plyCount(page);
      const sounds = await heard(page, () =>
        dispatch(page, "game/INSERT_PLY", "e1")
      );
      expect(await plyCount(page), volume).toBe(before + 1);
      await dispatch(page, "game/UNDO");
      if (gain === null) {
        expect(sounds, volume).toEqual([]);
        expect(await contextMade(page), volume).toBe(false);
      } else {
        expect(sounds, volume).toEqual(["flat 0.30 true"]);
        expect(await page.evaluate(() => window.__gain.gain.value)).toBe(gain);
      }
    }
  });

  test("a failure in the sound code doesn't break a move", async ({ page }) => {
    await page.evaluate(() => {
      window.__errors = [];
      window.__consoleError = console.error;
      console.error = (...args) => window.__errors.push(String(args[0]));
      window.app.$sound.player.setContextFactory(() => ({
        state: "running",
        currentTime: 0,
        destination: {},
        resume: () => Promise.resolve(),
        createBuffer: () => {
          throw new Error("no buffers today");
        },
        createGain: () => ({ gain: {}, connect() {} }),
        createBufferSource: () => ({ connect() {}, start() {} }),
      }));
    });
    try {
      const before = await plyCount(page);
      await dispatch(page, "game/INSERT_PLY", "e1");
      expect(await plyCount(page)).toBe(before + 1);
      expect(await page.evaluate(() => window.__errors)).toEqual([
        "Error: no buffers today",
      ]);
    } finally {
      await page.evaluate(() => (console.error = window.__consoleError));
    }
  });

  // Open an embed with the given URL parameters, and run `use` on its frame
  const inEmbed = async (page, params, use) => {
    const host = await page.context().newPage();
    try {
      await host.route("**/embed-host", (route) =>
        route.fulfill({
          contentType: "text/html",
          body:
            '<iframe id="embed" style="width:900px;height:700px" ' +
            `src="/${compress('[Size "5"]\n\n1. a1 e5')}${params}"></iframe>`,
        })
      );
      await host.goto("/embed-host");
      const body = host.frameLocator("#embed").locator("body");
      await expect
        .poll(() =>
          body.evaluate(() => Boolean(window.app && window.app.$store))
        )
        .toBe(true);
      await use(body);
    } finally {
      await host.close();
    }
  };

  test("an embed is silent unless asked", async ({ page }) => {
    for (const [params, expected] of [
      ["", "off"],
      ["&sound=moves", "moves"],
    ]) {
      await inEmbed(page, params, (body) =>
        expect
          .poll(() => body.evaluate(() => window.app.$store.state.ui.sound))
          .toBe(expected)
      );
    }
  });

  test("a silent embed makes no sounds ahead", async ({ page }) => {
    // (in the material the 2D board's pieces sound, on its squares)
    const ready = (body) =>
      body.evaluate(() =>
        window.app.$sound.player.ready("flat", "none", "none")
      );
    await inEmbed(page, "", async (body) => {
      await page.waitForTimeout(1000);
      expect(await ready(body)).toBe(0);
    });
    // Asked for sound, it makes them as soon as it is turned on
    await inEmbed(page, "&sound=moves", (body) =>
      expect.poll(() => ready(body)).toBe(2)
    );
  });
});

test("loading the app makes no sound errors before a game is shown", async ({
  browser,
}, testInfo) => {
  // A page of its own, watched from the start: the shared one is loaded
  // already. Before the first game, there is no board for a landing to read.
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      /sound\.js|landingOf/.test(message.text())
    )
      errors.push(message.text().split("\n")[0]);
  });
  page.on("pageerror", (error) => {
    if (/sound\.js|landingOf/.test(error.stack || ""))
      errors.push(error.message);
  });
  await page.goto("/");
  await page.waitForFunction(() => window.app && window.app.$game, null, {
    timeout: 60000,
  });
  await page.waitForTimeout(1000);
  expect(errors).toEqual([]);
  await context.close();
});
