// @ts-check
const { test, expect } = require("@playwright/test");
const { silencePlaytak } = require("./helpers");

/**
 * Live-follow analysis for ongoing PlayTak games.
 *
 * Spec: docs/superpowers/specs/2026-10-16-live-follow-analysis-design.md
 *
 * Engines are never actually run: the tiltak bot's search entry points are
 * stubbed on the instance, and search progress is simulated with setPosition
 * and setState. What's under test is the bot's scheduling, not an engine.
 */

const PLAYTAK_ID = "999999";

// 8 synced main-line plies.
const LIVE_PTN = `[Size "6"]
[Opening "swap"]

1. a1 f6
2. b1 f5
3. c1 e5
4. d1 d5
`;

async function loadLiveGame(page, { synced = 8 } = {}) {
  await page.evaluate(
    async ({ ptn, playtakID, synced }) => {
      await window.app.$store.dispatch("game/ADD_GAME", {
        ptn,
        name: "Live Follow Test",
        config: {
          playtakID,
          playtakLive: true,
          playtakSyncedMainline: synced,
        },
      });
    },
    { ptn: LIVE_PTN, playtakID: PLAYTAK_ID, synced }
  );
  await page.waitForFunction(
    () => {
      const game = window.app && window.app.$game;
      return game && game.plies && game.plies.length >= 8;
    },
    { timeout: 10000 }
  );
}

/** Append a real (synced) PlayTak move. */
async function appendLive(page, ply) {
  await page.evaluate(
    async ({ ply, playtakID }) => {
      const store = window.app.$store;
      const before = store.state.game.config.playtakSyncedMainline;
      await store.dispatch("game/APPEND_PLY", {
        ply,
        playtakLive: { playtakID, syncedMainlineCount: before },
      });
    },
    { ply, playtakID: PLAYTAK_ID }
  );
}

/**
 * Select the tiltak bot with a 1000-node budget and stub its search entry
 * points. Records interactive starts in window.__interactive (locked ply IDs)
 * and sweep searches in window.__swept (TPS strings).
 *
 * `bot.settings` is a store-bound getter, so the budget has to be set through
 * analysis/SET (see analysis-skip.spec.js).
 */
async function setUpBot(page) {
  await page.evaluate(async () => {
    const store = window.app.$store;
    store.commit("analysis/SET", ["botID", "tiltak"]);
    const all = store.state.analysis.botSettings;
    await store.dispatch("analysis/SET", [
      "botSettings",
      {
        ...all,
        tiltak: { ...all.tiltak, limitTypes: ["nodes"], nodes: 1000 },
      },
    ]);
    const bot = store.getters["analysis/bot"];
    window.__bot = bot;
    window.__interactive = [];
    window.__searchedTPS = [];
    window.__swept = [];
    bot.analyzeInteractive = function () {
      window.__interactive.push(this.state.lockedPlyID);
      window.__searchedTPS.push(this.interactiveTPS);
      this.setState({
        isRunning: true,
        tps: this.interactiveTPS,
        nextTPS: this.interactiveTPS,
      });
    };
    bot.searchPosition = async function (size, halfKomi, tps) {
      window.__swept.push(tps);
      return null;
    };
  });
}

/** Enable interactive mode and lock on the last synced move, as a user would. */
async function lockFrontier(page) {
  await page.evaluate(async () => {
    const bot = window.__bot;
    const game = window.app.$game;
    await window.app.$store.dispatch("game/GO_TO_PLY", {
      plyID: game.plies[game.plies.length - 1].id,
      isDone: true,
    });
    bot.isInteractiveEnabled = true;
    bot.toggleInteractiveLock(true);
  });
}

/**
 * Select the tinue-solver bot with a 1000-node budget. Unlike setUpBot, the
 * base analyzeInteractive is left alone: tinue doesn't override it, so it
 * shows how a non-TEI engine starts each interactive search. searchPosition
 * never resolves and stores nothing, like tinue's open-ended search on a
 * position with no tinue.
 */
async function setUpTinue(page) {
  await page.evaluate(async () => {
    const store = window.app.$store;
    store.commit("analysis/SET", ["botID", "tinue-solver"]);
    const all = store.state.analysis.botSettings;
    await store.dispatch("analysis/SET", [
      "botSettings",
      {
        ...all,
        "tinue-solver": {
          ...all["tinue-solver"],
          limitTypes: ["nodes"],
          nodes: 1000,
        },
      },
    ]);
    const bot = store.getters["analysis/bot"];
    window.__bot = bot;
    bot.searchPosition = () => new Promise(() => {});
  });
}

/** Load a different (non-live) game, replacing the live one. */
async function switchGame(page, ptn) {
  await page.evaluate(async (ptn) => {
    await window.app.$store.dispatch("game/ADD_GAME", {
      ptn,
      name: "Other Game",
    });
  }, ptn);
  await page.waitForFunction(
    () => window.app.$store.state.game.name === "Other Game"
  );
  await nextTick(page);
}

async function nextTick(page) {
  await page.evaluate(async () => {
    await window.app.$nextTick();
  });
}

/** Simulate a search result on the locked position. */
async function reportNodes(page, nodes) {
  await page.evaluate((nodes) => {
    const bot = window.__bot;
    bot.setPosition(bot.state.lockedTPS, [{ nodes, time: 10, pv: [] }]);
  }, nodes);
}

const lockState = (page) =>
  page.evaluate(() => {
    const s = window.__bot.state;
    const plies = window.app.$game.plies;
    return {
      lockedPlyID: s.lockedPlyID,
      queue: [...s.lockedQueue],
      lastID: plies[plies.length - 1].id,
      ids: plies.map((p) => p.id),
    };
  });

// The warning a sweep with nothing left to analyze shows
const fullyAnalyzedWarning = (page) =>
  page
    .locator(".q-notification")
    .filter({ hasText: "There's nothing left to analyze." });

// What the sweep searched, where the lock is, and the game's positions
const sweepState = (page) =>
  page.evaluate(() => {
    const plies = window.app.$game.plies;
    return {
      swept: window.__swept,
      lockedPlyID: window.__bot.state.lockedPlyID,
      lastID: plies[plies.length - 1].id,
      frontierTPS: plies[plies.length - 1].tpsAfter,
      plies: [
        ...new Set(plies.flatMap((ply) => [ply.tpsBefore, ply.tpsAfter])),
      ],
    };
  });

test.describe("Live-follow analysis", () => {
  test.beforeEach(async ({ page }) => {
    await silencePlaytak(page);
    await page.goto("/");
    await page.waitForFunction(() => window.app && window.app.$store, {
      timeout: 30000,
    });
    await loadLiveGame(page);
    await setUpBot(page);
  });

  test("last synced main-line ply respects the PlayTak cap", async ({
    page,
  }) => {
    const result = await page.evaluate(async () => {
      const store = window.app.$store;
      const bot = window.__bot;
      const plies = window.app.$game.plies;
      const atCap = bot.getLastMainlinePly();
      // Pretend only 6 moves are synced: the cap moves back.
      store.commit("game/SET_PLAYTAK_LIVE_CONFIG", {
        syncedMainlineCount: 6,
      });
      const capped = bot.getLastMainlinePly();
      // Pretend 9 are synced but only 8 exist: nothing is safe to follow.
      store.commit("game/SET_PLAYTAK_LIVE_CONFIG", {
        syncedMainlineCount: 9,
      });
      const short = bot.getLastMainlinePly();
      return {
        atCap: atCap && atCap.id,
        capped: capped && capped.id,
        short,
        lastID: plies[7].id,
        sixthID: plies[5].id,
      };
    });
    expect(result.atCap).toBe(result.lastID);
    expect(result.capped).toBe(result.sixthID);
    expect(result.short).toBeNull();
  });

  test("manual lock on a live frontier queues new moves until the minimum is met", async ({
    page,
  }) => {
    await lockFrontier(page);
    await reportNodes(page, 100); // below the 1000-node limit
    await appendLive(page, "e1");

    let s = await lockState(page);
    expect(s.lockedPlyID).toBe(s.ids[7]); // still on the old frontier
    expect(s.queue).toEqual([s.lastID]);

    await reportNodes(page, 1000); // minimum met
    s = await lockState(page);
    expect(s.lockedPlyID).toBe(s.lastID);
    expect(s.queue).toEqual([]);
  });

  test("a node limit must be reached in full to move on", async ({ page }) => {
    await lockFrontier(page);
    await appendLive(page, "e1");
    await reportNodes(page, 900); // 90% of the 1000-node limit
    let s = await lockState(page);
    expect(s.lockedPlyID).toBe(s.ids[7]);
    expect(s.queue).toEqual([s.lastID]);
    await reportNodes(page, 1000);
    s = await lockState(page);
    expect(s.lockedPlyID).toBe(s.lastID);
  });

  test("a time limit counts at 85% of it", async ({ page }) => {
    await page.evaluate(async () => {
      const store = window.app.$store;
      const all = store.state.analysis.botSettings;
      await store.dispatch("analysis/SET", [
        "botSettings",
        {
          ...all,
          tiltak: { ...all.tiltak, limitTypes: ["movetime"], movetime: 1000 },
        },
      ]);
    });
    await lockFrontier(page);
    await appendLive(page, "e1");
    const reportTime = (time) =>
      page.evaluate((time) => {
        const bot = window.__bot;
        bot.setPosition(bot.state.lockedTPS, [{ nodes: 1, time, pv: [] }]);
      }, time);
    await reportTime(800); // short of 85%
    let s = await lockState(page);
    expect(s.lockedPlyID).toBe(s.ids[7]);
    await reportTime(900); // where Tiltak stops a 1 s search
    s = await lockState(page);
    expect(s.lockedPlyID).toBe(s.lastID);
  });

  test("burst append queues every ply in order", async ({ page }) => {
    await lockFrontier(page);
    await reportNodes(page, 100);
    await appendLive(page, "e1");
    await appendLive(page, "e6");
    await appendLive(page, "f1");

    let s = await lockState(page);
    expect(s.queue).toEqual(s.ids.slice(8, 11));

    await reportNodes(page, 1000);
    s = await lockState(page);
    expect(s.lockedPlyID).toBe(s.ids[8]);
    expect(s.queue).toEqual(s.ids.slice(9, 11));
  });

  test("transitional stop is not idle", async ({ page }) => {
    await lockFrontier(page);
    await reportNodes(page, 100);
    await appendLive(page, "e1");
    // TEI's bestmove hand-over: not running, but tps has moved to a queued
    // target, so nextTPS is still set.
    await page.evaluate(() => {
      const bot = window.__bot;
      bot.setState({ isRunning: false, tps: "x", nextTPS: "x" });
    });
    const s = await lockState(page);
    expect(s.lockedPlyID).toBe(s.ids[7]);
  });

  test("idle engine advances without meeting the minimum", async ({ page }) => {
    await lockFrontier(page);
    await reportNodes(page, 100);
    await appendLive(page, "e1");
    // Engine finished on its own: TEI clears both tps and nextTPS.
    await page.evaluate(() => {
      window.__bot.setState({ isRunning: false, tps: null, nextTPS: null });
    });
    const s = await lockState(page);
    expect(s.lockedPlyID).toBe(s.lastID);
  });

  test("queue drains after the game stops being live", async ({ page }) => {
    await lockFrontier(page);
    await reportNodes(page, 100);
    await appendLive(page, "e1");
    await page.evaluate(() =>
      window.app.$store.commit("game/MARK_PLAYTAK_ENDED")
    );
    let s = await lockState(page);
    expect(s.queue).toEqual([s.lastID]);
    await reportNodes(page, 1000);
    s = await lockState(page);
    expect(s.lockedPlyID).toBe(s.lastID);
  });

  test("lock on a finished game stays where it is", async ({ page }) => {
    await page.evaluate(() =>
      window.app.$store.commit("game/MARK_PLAYTAK_ENDED")
    );
    await lockFrontier(page);
    await reportNodes(page, 100);
    await page.evaluate(() =>
      window.app.$store.dispatch("game/APPEND_PLY", "e1")
    );
    const s = await page.evaluate(() => ({
      lockedPlyID: window.__bot.state.lockedPlyID,
      follows: window.__bot.state.lockedFollowsMainline,
      queue: [...window.__bot.state.lockedQueue],
      ids: window.app.$game.plies.map((p) => p.id),
    }));
    expect(s.follows).toBe(false);
    expect(s.lockedPlyID).toBe(s.ids[7]);
    expect(s.queue).toEqual([]);
  });

  test("lock at the end of a game that isn't live stays where it is", async ({
    page,
  }) => {
    await page.evaluate(async () => {
      await window.app.$store.dispatch("game/ADD_GAME", {
        ptn: `[Size "6"]
[Opening "swap"]

1. a1 f6
2. b1 f5
`,
        name: "Offline Lock Test",
      });
    });
    await page.waitForFunction(
      () => window.app.$store.state.game.name === "Offline Lock Test"
    );
    await setUpBot(page);
    await lockFrontier(page);
    await reportNodes(page, 1000);
    const lockedID = await page.evaluate(() => window.__bot.state.lockedPlyID);
    await page.evaluate(() =>
      window.app.$store.dispatch("game/APPEND_PLY", "c1")
    );
    await reportNodes(page, 1000);
    const s = await page.evaluate(() => ({
      lockedPlyID: window.__bot.state.lockedPlyID,
      follows: window.__bot.state.lockedFollowsMainline,
      queue: [...window.__bot.state.lockedQueue],
      plies: window.app.$game.plies.length,
    }));
    expect(s).toEqual({
      lockedPlyID: lockedID,
      follows: false,
      queue: [],
      plies: 5,
    });
  });

  test("a lock lets go once its line ends the game", async ({ page }) => {
    // Black holds d5, e5 and f5: three more make a road along rank 5
    for (const ply of ["a2", "c5", "b2", "b5", "e1"]) {
      await appendLive(page, ply);
    }
    await lockFrontier(page);
    await reportNodes(page, 100);
    // The move that completes the road
    await appendLive(page, "a5");
    const result = await page.evaluate(() => {
      const plies = window.app.$game.plies;
      const last = plies[plies.length - 1];
      return last.result && last.result.text;
    });
    expect(result).toBe("0-R");
    // The position before it still gets its search
    let s = await lockState(page);
    expect(s.lockedPlyID).toBe(s.ids[s.ids.length - 2]);
    expect(s.queue).toEqual([s.lastID]);
    const started = await page.evaluate(() => window.__interactive.length);
    await reportNodes(page, 1000);
    // then the lock is released, and interactive analysis stays on
    const after = await page.evaluate(() => ({
      lockedTPS: window.__bot.state.lockedTPS,
      lockedPlyID: window.__bot.state.lockedPlyID,
      queue: [...window.__bot.state.lockedQueue],
      enabled: window.__bot.isInteractiveEnabled,
      started: window.__interactive.length,
    }));
    expect(after.lockedTPS).toBeNull();
    expect(after.lockedPlyID).toBeNull();
    expect(after.queue).toEqual([]);
    expect(after.enabled).toBe(true);
    expect(after.started).toBe(started + 1);
  });

  test("lock on the end of a branch stays where it is", async ({ page }) => {
    await page.evaluate(async () => {
      await window.app.$store.dispatch("game/ADD_GAME", {
        ptn: `[Size "6"]
[Opening "swap"]

1. a1 f6
2. b1 f5
3. c1 e5

{3w1}
3. c2 e4
`,
        name: "Branch Follow Test",
      });
    });
    await page.waitForFunction(
      () => window.app.$store.state.game.name === "Branch Follow Test"
    );
    await setUpBot(page);
    const branch = () =>
      page.evaluate(() => {
        const s = window.__bot.state;
        const plies = window.app.$game.plies;
        const own = plies.filter((p) => p.branch === "3w1");
        return {
          lockedPlyID: s.lockedPlyID,
          follows: s.lockedFollowsMainline,
          queue: [...s.lockedQueue],
          branchIDs: own.map((p) => p.id),
        };
      });
    // Lock on the last move of the branch
    await page.evaluate(async () => {
      const bot = window.__bot;
      const plies = window.app.$game.plies.filter((p) => p.branch === "3w1");
      await window.app.$store.dispatch("game/GO_TO_PLY", {
        plyID: plies[plies.length - 1].id,
        isDone: true,
      });
      bot.isInteractiveEnabled = true;
      bot.toggleInteractiveLock(true);
    });
    let s = await branch();
    expect(s.follows).toBe(false);
    expect(s.lockedPlyID).toBe(s.branchIDs[1]);
    await reportNodes(page, 1000);

    // A move on the branch leaves the lock where it is
    await page.evaluate(() =>
      window.app.$store.dispatch("game/INSERT_PLY", "c3")
    );
    await reportNodes(page, 1000);
    s = await branch();
    expect(s.branchIDs.length).toBe(3);
    expect(s.lockedPlyID).toBe(s.branchIDs[1]);
    expect(s.queue).toEqual([]);
  });

  test("lock in the middle of a line stays where it is", async ({ page }) => {
    await page.evaluate(async () => {
      const bot = window.__bot;
      await window.app.$store.dispatch("game/GO_TO_PLY", {
        plyID: window.app.$game.plies[3].id,
        isDone: true,
      });
      bot.isInteractiveEnabled = true;
      bot.toggleInteractiveLock(true);
    });
    await appendLive(page, "e1");
    const s = await page.evaluate(() => ({
      lockedPlyID: window.__bot.state.lockedPlyID,
      follows: window.__bot.state.lockedFollowsMainline,
      queue: [...window.__bot.state.lockedQueue],
    }));
    expect(s).toEqual({ lockedPlyID: 3, follows: false, queue: [] });
  });

  test("unlocking clears the queue", async ({ page }) => {
    await lockFrontier(page);
    await reportNodes(page, 100);
    await appendLive(page, "e1");
    await page.evaluate(() => window.__bot.toggleInteractiveLock(false));
    const s = await lockState(page);
    expect(s.queue).toEqual([]);
    expect(s.lockedPlyID).toBeNull();
  });

  test("frontier result is saved once it meets the minimum", async ({
    page,
  }) => {
    await page.evaluate(() =>
      window.app.$store.dispatch("analysis/SET", ["autoSaveEachPosition", true])
    );
    await page.evaluate(() => {
      const bot = window.__bot;
      window.__saved = [];
      bot.saveEvalComments = (tps) => window.__saved.push(tps);
    });
    await lockFrontier(page);
    await reportNodes(page, 100);
    expect(await page.evaluate(() => window.__saved.length)).toBe(0);
    await reportNodes(page, 1000);
    await reportNodes(page, 1100);
    expect(await page.evaluate(() => window.__saved.length)).toBe(1);
  });

  test("sweep hand-off leaves the board on the latest position", async ({
    page,
  }) => {
    const result = await page.evaluate(async () => {
      const store = window.app.$store;
      const plies = window.app.$game.plies;
      await store.dispatch("game/GO_TO_PLY", {
        plyID: plies[0].id,
        isDone: false,
      });
      await window.__bot.analyzeBranch();
      await window.app.$nextTick();
      const board = window.app.$game.board;
      return {
        plyID: board.ply && board.ply.id,
        plyIsDone: board.plyIsDone,
        lastID: plies[plies.length - 1].id,
      };
    });
    // The sweep follows the board to each position it searches, the last
    // being the one before the frontier move; the lock then takes the
    // frontier itself, so the board should show it too.
    expect(result.plyID).toBe(result.lastID);
    expect(result.plyIsDone).toBe(true);
  });

  test("sweep hand-off doesn't move a board the user navigated away", async ({
    page,
  }) => {
    const result = await page.evaluate(async () => {
      const store = window.app.$store;
      const plies = window.app.$game.plies;
      // Not following the sweep: auto-follow only moves a board that's
      // still on the position the sweep last showed.
      let calls = 0;
      window.__bot.searchPosition = async function () {
        if (++calls === 4) {
          // Back to the start, off the sweep's path
          await store.dispatch("game/GO_TO_PLY", {
            plyID: plies[0].id,
            isDone: false,
          });
        }
        return null;
      };
      await window.__bot.analyzeBranch();
      await window.app.$nextTick();
      const board = window.app.$game.board;
      return {
        plyID: board.ply && board.ply.id,
        plyIsDone: board.plyIsDone,
        expected: plies[0].id,
      };
    });
    expect(result.plyID).toBe(result.expected);
    expect(result.plyIsDone).toBe(false);
  });

  test("sweep on a live game skips the frontier and hands off to a lock", async ({
    page,
  }) => {
    const result = await page.evaluate(async () => {
      const bot = window.__bot;
      const plies = window.app.$game.plies;
      await bot.analyzeBranch();
      return {
        swept: window.__swept,
        frontierTPS: plies[plies.length - 1].tpsAfter,
        lastID: plies[plies.length - 1].id,
        state: {
          isInteractiveEnabled: bot.state.isInteractiveEnabled,
          isAnalyzingBranch: bot.state.isAnalyzingBranch,
          lockedPlyID: bot.state.lockedPlyID,
          lockedFollowsMainline: bot.state.lockedFollowsMainline,
        },
        interactive: window.__interactive,
      };
    });
    expect(result.swept).not.toContain(result.frontierTPS);
    expect(result.swept.length).toBeGreaterThan(0);
    expect(result.state.isAnalyzingBranch).toBe(false);
    expect(result.state.isInteractiveEnabled).toBe(true);
    expect(result.state.lockedPlyID).toBe(result.lastID);
    expect(result.state.lockedFollowsMainline).toBe(true);
    // The first interactive search starts on the locked frontier.
    expect(result.interactive[0]).toBe(result.lastID);
  });

  test("sweep on a live game skips positions with enough saved analysis", async ({
    page,
  }) => {
    const result = await page.evaluate(async () => {
      const bot = window.__bot;
      const plies = window.app.$game.plies;
      const savedTPS = plies[3].tpsAfter;
      // Make the saved-results lookup report a deep note for one position.
      // The sweep must ask for this engine's own label, whatever source is
      // selected.
      bot.getSavedResultFilter =
        (name) =>
        ({ tps }) =>
          !(name === bot.label && tps === savedTPS);
      await bot.analyzeBranch();
      return { swept: window.__swept, savedTPS };
    });
    expect(result.swept).not.toContain(result.savedTPS);
  });

  for (const sweep of ["analyzeBranch", "analyzeGame"]) {
    test(`fully analysed live game asks before analysing again (${sweep})`, async ({
      page,
    }) => {
      await page.evaluate((sweep) => {
        const bot = window.__bot;
        bot.getSavedResultFilter = () => () => false; // everything saved
        bot[sweep]();
      }, sweep);
      // The warning, and nothing swept or locked until it's answered
      await expect(
        fullyAnalyzedWarning(page).getByRole("button", {
          name: "Analyze Anyway",
        })
      ).toBeVisible();
      expect(await sweepState(page)).toMatchObject({
        swept: [],
        lockedPlyID: null,
      });
    });
  }

  test("Analyze Anyway sweeps every saved position but the frontier, then hands off", async ({
    page,
  }) => {
    await page.evaluate(() => {
      const bot = window.__bot;
      bot.getSavedResultFilter = () => () => false; // everything saved
      bot.analyzeBranch();
    });
    await fullyAnalyzedWarning(page)
      .getByRole("button", { name: "Analyze Anyway" })
      .click();
    await expect
      .poll(async () => (await sweepState(page)).lockedPlyID)
      .not.toBeNull();
    const result = await sweepState(page);
    expect(result.lockedPlyID).toBe(result.lastID);
    expect([...result.swept].sort()).toEqual(
      result.plies.filter((tps) => tps !== result.frontierTPS).sort()
    );
  });

  test("dismissing the fully analysed warning hands off without a sweep", async ({
    page,
  }) => {
    await page.evaluate(() => {
      const bot = window.__bot;
      bot.getSavedResultFilter = () => () => false; // everything saved
      bot.analyzeBranch();
    });
    // Its last button, the close icon
    await fullyAnalyzedWarning(page).locator(".q-btn").last().click();
    await expect
      .poll(async () => (await sweepState(page)).lockedPlyID)
      .not.toBeNull();
    const result = await sweepState(page);
    expect(result.lockedPlyID).toBe(result.lastID);
    expect(result.swept).toEqual([]);
  });

  test("dismissing the warning after switching to another live game doesn't lock on it", async ({
    page,
  }) => {
    await page.evaluate(() => {
      const bot = window.__bot;
      bot.getSavedResultFilter = () => () => false; // everything saved
      bot.analyzeBranch();
    });
    const close = fullyAnalyzedWarning(page).locator(".q-btn").last();
    await expect(close).toBeVisible();
    await page.evaluate(async (ptn) => {
      await window.app.$store.dispatch("game/ADD_GAME", {
        ptn,
        name: "Other Live Game",
        config: {
          playtakID: "888888",
          playtakLive: true,
          playtakSyncedMainline: 8,
        },
      });
    }, LIVE_PTN);
    await page.waitForFunction(
      () => window.app.$store.state.game.name === "Other Live Game"
    );
    await close.click();
    // onDismiss runs as the warning is dismissed
    await expect(fullyAnalyzedWarning(page)).toHaveCount(0);
    expect(
      await page.evaluate(() => ({
        lockedPlyID: window.__bot.state.lockedPlyID,
        isInteractiveEnabled: window.__bot.state.isInteractiveEnabled,
      }))
    ).toEqual({ lockedPlyID: null, isInteractiveEnabled: false });
  });

  test("dismissing the warning after a different live game takes the same name doesn't lock on it", async ({
    page,
  }) => {
    await page.evaluate(() => {
      const bot = window.__bot;
      bot.getSavedResultFilter = () => () => false; // everything saved
      bot.analyzeBranch();
    });
    const close = fullyAnalyzedWarning(page).locator(".q-btn").last();
    await expect(close).toBeVisible();
    // Close the game, freeing its name, and open another live game under it
    await page.evaluate(() =>
      window.app.$store.dispatch("game/REMOVE_GAME", 0)
    );
    await page.waitForFunction(
      () => window.app.$store.state.game.name !== "Live Follow Test"
    );
    await page.evaluate(async (ptn) => {
      await window.app.$store.dispatch("game/ADD_GAME", {
        ptn,
        name: "Live Follow Test",
        config: {
          playtakID: "888888",
          playtakLive: true,
          playtakSyncedMainline: 8,
        },
      });
    }, LIVE_PTN);
    await page.waitForFunction(() => {
      const { name, config } = window.app.$store.state.game;
      return name === "Live Follow Test" && config.playtakID === "888888";
    });
    await close.click();
    await expect(fullyAnalyzedWarning(page)).toHaveCount(0);
    expect(
      await page.evaluate(() => ({
        lockedPlyID: window.__bot.state.lockedPlyID,
        isInteractiveEnabled: window.__bot.state.isInteractiveEnabled,
      }))
    ).toEqual({ lockedPlyID: null, isInteractiveEnabled: false });
  });

  test("a live game covered by unsaved results warns too", async ({ page }) => {
    // Every position, the frontier included, has an unsaved result as deep
    // as the sweep would go, and nothing is saved
    await page.evaluate(() => {
      const bot = window.__bot;
      const hash = bot.getSettingsHash();
      const plies = window.app.$game.plies;
      new Set(plies.flatMap((ply) => [ply.tpsBefore, ply.tpsAfter])).forEach(
        (tps) => bot.setPosition(tps, [{ nodes: 1000, time: 10, pv: [], hash }])
      );
      bot.getSavedResultFilter = () => () => true; // nothing saved
      bot.analyzeBranch();
    });
    await expect(
      fullyAnalyzedWarning(page).getByRole("button", {
        name: "Analyze Anyway",
      })
    ).toBeVisible();
    expect(await sweepState(page)).toMatchObject({
      swept: [],
      lockedPlyID: null,
    });
  });

  test("a live game covered by unsaved results but for its frontier locks on it", async ({
    page,
  }) => {
    await page.evaluate(async () => {
      const bot = window.__bot;
      const hash = bot.getSettingsHash();
      const plies = window.app.$game.plies;
      const frontierTPS = plies[plies.length - 1].tpsAfter;
      new Set(plies.flatMap((ply) => [ply.tpsBefore, ply.tpsAfter])).forEach(
        (tps) =>
          tps === frontierTPS ||
          bot.setPosition(tps, [{ nodes: 1000, time: 10, pv: [], hash }])
      );
      bot.getSavedResultFilter = () => () => true; // nothing saved
      await bot.analyzeBranch();
    });
    const result = await sweepState(page);
    expect(result.swept).toEqual([]);
    expect(result.lockedPlyID).toBe(result.lastID);
    await expect(fullyAnalyzedWarning(page)).toHaveCount(0);
  });

  for (const answer of ["Analyze Anyway", "close"]) {
    test(`a non-interactive engine on a live game never locks (${answer})`, async ({
      page,
    }) => {
      // An engine that can't follow a game (Tiltak Cloud and Topaz, while
      // they shipped): a forced run takes the frontier too, and dismissing
      // the warning does nothing
      await page.evaluate(() => {
        const bot = window.__bot;
        // Tiltak freezes setMeta, so through the store
        window.app.$store.commit("analysis/SET_BOT_META", {
          botID: bot.id,
          changes: { isInteractive: false },
        });
        bot.getSavedResultFilter = () => () => false; // everything saved
        bot.analyzeBranch();
      });
      const warning = fullyAnalyzedWarning(page);
      if (answer === "close") {
        await warning.locator(".q-btn").last().click();
        await expect(warning).toHaveCount(0);
        expect(await sweepState(page)).toMatchObject({
          swept: [],
          lockedPlyID: null,
        });
      } else {
        await warning.getByRole("button", { name: "Analyze Anyway" }).click();
        await expect
          .poll(async () => (await sweepState(page)).swept.length)
          .toBe((await sweepState(page)).plies.length);
        const result = await sweepState(page);
        expect([...result.swept].sort()).toEqual([...result.plies].sort());
        await expect
          .poll(() => page.evaluate(() => window.__bot.state.isRunning))
          .toBe(false);
        expect(result.lockedPlyID).toBeNull();
      }
      expect(
        await page.evaluate(() => window.__bot.state.isInteractiveEnabled)
      ).toBeFalsy();
    });
  }

  test("a sweep with only an unsearched frontier left locks on it without a warning", async ({
    page,
  }) => {
    // The lock follows the game and keeps each frontier's result; the
    // person turns interactive mode off, one more move arrives, and they
    // click Analyze Branch. Everything before the new move is covered,
    // the earlier positions by saved notes and the old frontier in memory.
    await page.evaluate(() => {
      const bot = window.__bot;
      const plies = window.app.$game.plies;
      const frontierTPS = plies[plies.length - 1].tpsAfter;
      const saved = new Set(
        plies
          .flatMap((ply) => [ply.tpsBefore, ply.tpsAfter])
          .filter((tps) => tps !== frontierTPS)
      );
      bot.getSavedResultFilter =
        () =>
        ({ tps }) =>
          !saved.has(tps);
    });
    await lockFrontier(page);
    // A stored result carries the settings it was searched with
    await page.evaluate(() => {
      const bot = window.__bot;
      bot.setPosition(bot.state.lockedTPS, [
        { nodes: 1100, time: 10, pv: [], hash: bot.getSettingsHash() },
      ]);
    });
    await page.evaluate(() => {
      window.__bot.isInteractiveEnabled = false;
      window.__bot.setState({ isRunning: false });
    });
    await appendLive(page, "e1");
    await page.evaluate(() => window.__bot.analyzeBranch());
    const result = await sweepState(page);
    expect(result.swept).toEqual([]);
    expect(result.lockedPlyID).toBe(result.lastID);
    await expect(fullyAnalyzedWarning(page)).toHaveCount(0);
  });

  test("a live sweep with positions left sweeps them without a warning", async ({
    page,
  }) => {
    const savedTPS = await page.evaluate(async () => {
      const bot = window.__bot;
      const savedTPS = window.app.$game.plies[3].tpsAfter;
      bot.getSavedResultFilter =
        () =>
        ({ tps }) =>
          tps !== savedTPS;
      await bot.analyzeBranch();
      return savedTPS;
    });
    const result = await sweepState(page);
    expect(result.swept.length).toBeGreaterThan(0);
    expect(result.swept).not.toContain(savedTPS);
    expect(result.lockedPlyID).toBe(result.lastID);
    await expect(fullyAnalyzedWarning(page)).toHaveCount(0);
  });

  test("sweep on a finished game ends as before", async ({ page }) => {
    const result = await page.evaluate(async () => {
      window.app.$store.commit("game/MARK_PLAYTAK_ENDED");
      const bot = window.__bot;
      const plies = window.app.$game.plies;
      await bot.analyzeBranch();
      return {
        swept: window.__swept,
        frontierTPS: plies[plies.length - 1].tpsAfter,
        isInteractiveEnabled: bot.state.isInteractiveEnabled,
      };
    });
    expect(result.swept).toContain(result.frontierTPS);
    expect(result.isInteractiveEnabled).toBe(false);
  });

  test("lock tooltip shows the queued-move count", async ({ page }) => {
    await lockFrontier(page);
    await reportNodes(page, 100);
    await appendLive(page, "e1");
    await appendLive(page, "e6");
    const text = await page.evaluate(() =>
      window.app.$tc("n_queuedMoves", window.__bot.state.lockedQueue.length)
    );
    expect(text).toBe("2 moves queued");
  });
  test("the tinue solver sweeps a live game forward, but a finished one backward", async ({
    page,
  }) => {
    await setUpTinue(page);
    const order = () => page.evaluate(() => window.__bot.analyzesBackward());
    expect(await order()).toBe(false);

    await page.evaluate(() =>
      window.app.$store.commit("game/MARK_PLAYTAK_ENDED")
    );
    expect(await order()).toBe(true);
  });

  test("tinue-style lock advances on live nodes when nothing is stored", async ({
    page,
  }) => {
    await setUpTinue(page);
    await lockFrontier(page);
    await appendLive(page, "e1");
    await appendLive(page, "e6");

    let s = await lockState(page);
    expect(s.queue).toEqual(s.ids.slice(8, 10));

    const advance = () =>
      page.evaluate(() => {
        const bot = window.__bot;
        const stored = bot.positions[bot.state.lockedTPS];
        bot.setState({ nodes: 1000 });
        return {
          stored: !!stored,
          staleTPS: bot.state.tps,
          lockedTPS: bot.state.lockedTPS,
        };
      });

    let r = await advance();
    expect(r.stored).toBe(false);
    s = await lockState(page);
    expect(s.lockedPlyID).toBe(s.ids[8]);
    expect(s.queue).toEqual([s.ids[9]]);

    // tinue never rewrites state.tps, so it still names the first position.
    r = await advance();
    expect(r.stored).toBe(false);
    s = await lockState(page);
    expect(s.lockedPlyID).toBe(s.ids[9]);
    expect(s.queue).toEqual([]);
  });

  test("a tinue search left behind can't count toward the next position", async ({
    page,
  }) => {
    await setUpTinue(page);
    await lockFrontier(page);
    await appendLive(page, "e1");
    await appendLive(page, "e6");
    await page.evaluate(() => {
      const bot = window.__bot;
      bot.setState({ nodes: 1000 }); // first position meets its minimum
      // The worker can't be pre-empted, so without a cancel the previous
      // search would still be reporting here, as if for the new position.
      bot.setState({ nodes: 5000 });
    });
    const s = await lockState(page);
    expect(s.lockedPlyID).toBe(s.ids[8]);
    expect(s.queue).toEqual([s.ids[9]]);
  });

  test("live nodes don't count until a search starts on the lock", async ({
    page,
  }) => {
    await setUpTinue(page);
    await lockFrontier(page);
    await appendLive(page, "e1");
    await page.evaluate(() => {
      const bot = window.__bot;
      // The engine is still on some other position (e.g. TEI winding down
      // its previous search while it hands over).
      bot._interactiveSearchTPS = "x6/x6/x6/x6/x6/x6 1 1";
      bot.setState({ nodes: 1000 });
    });
    const s = await lockState(page);
    expect(s.lockedPlyID).toBe(s.ids[7]);
    expect(s.queue).toEqual([s.lastID]);
  });

  test("advancing while scrubbing still starts a search on the new lock", async ({
    page,
  }) => {
    await lockFrontier(page);
    await reportNodes(page, 100);
    await appendLive(page, "e1");
    await page.evaluate(() =>
      window.app.$store.commit("ui/SET_SCRUBBING", "start")
    );
    await reportNodes(page, 1000);
    await page.evaluate(() =>
      window.app.$store.commit("ui/SET_SCRUBBING", "end")
    );
    await nextTick(page);
    const s = await lockState(page);
    expect(s.lockedPlyID).toBe(s.lastID);
    const interactive = await page.evaluate(() => window.__interactive);
    expect(interactive).toContain(s.lastID);
  });

  test("switching games drops the lock without advancing onto the new game", async ({
    page,
  }) => {
    await lockFrontier(page);
    await reportNodes(page, 100);
    await appendLive(page, "e1");
    const before = await page.evaluate(() => ({
      queuedID: window.__bot.state.lockedQueue[0],
      count: window.__interactive.length,
    }));
    // Long enough that the queued ID also exists in the new game.
    await switchGame(
      page,
      `[Size "6"]

1. a1 f6
2. b1 f5
3. c1 e5
4. d1 d5
5. e1 c5
6. f1 b5
`
    );
    const result = await page.evaluate((count) => {
      const s = window.__bot.state;
      return {
        lockedTPS: s.lockedTPS,
        lockedPlyID: s.lockedPlyID,
        queue: [...(s.lockedQueue || [])],
        after: window.__interactive.slice(count),
      };
    }, before.count);
    expect(result.lockedTPS).toBeNull();
    expect(result.lockedPlyID).toBeNull();
    expect(result.queue).toEqual([]);
    expect(result.after).not.toContain(before.queuedID);
  });

  test("takeback with a reused ply ID re-locks onto the new last move", async ({
    page,
  }) => {
    await lockFrontier(page);
    await reportNodes(page, 100);
    const result = await page.evaluate(async (playtakID) => {
      const store = window.app.$store;
      const plies = window.app.$game.plies;
      const undone = plies[plies.length - 1];
      // PlayTak undo, then a different move, before the watchers run: the
      // new ply reuses the undone ply's ID.
      store.dispatch("game/DELETE_PLY", {
        plyID: undone.id,
        fromServer: true,
        playtakLive: { playtakID, syncedMainlineCount: 7 },
      });
      await store.dispatch("game/APPEND_PLY", {
        ply: "e4",
        playtakLive: { playtakID, syncedMainlineCount: 7 },
      });
      await window.app.$nextTick();
      const last = window.app.$game.plies[window.app.$game.plies.length - 1];
      const s = window.__bot.state;
      return {
        undoneID: undone.id,
        undoneTPS: undone.tpsAfter,
        lastID: last.id,
        lastTPS: last.tpsAfter,
        lockedPlyID: s.lockedPlyID,
        lockedTPS: s.lockedTPS,
        queue: [...s.lockedQueue],
        interactive: window.__interactive,
      };
    }, PLAYTAK_ID);
    expect(result.lastID).toBe(result.undoneID); // the ID really is reused
    expect(result.lastTPS).not.toBe(result.undoneTPS);
    expect(result.lockedPlyID).toBe(result.lastID);
    expect(result.lockedTPS).toBe(result.lastTPS);
    expect(result.queue).toEqual([]);
  });

  test("takeback during scrubbing still starts a search on the new lock", async ({
    page,
  }) => {
    await lockFrontier(page);
    const result = await page.evaluate(async (playtakID) => {
      const store = window.app.$store;
      const plies = window.app.$game.plies;
      store.commit("ui/SET_SCRUBBING", "start");
      store.dispatch("game/DELETE_PLY", {
        plyID: plies[plies.length - 1].id,
        fromServer: true,
        playtakLive: { playtakID, syncedMainlineCount: 7 },
      });
      await store.dispatch("game/APPEND_PLY", {
        ply: "e4",
        playtakLive: { playtakID, syncedMainlineCount: 7 },
      });
      await window.app.$nextTick();
      store.commit("ui/SET_SCRUBBING", "end");
      await window.app.$nextTick();
      const last = window.app.$game.plies[window.app.$game.plies.length - 1];
      return {
        lastTPS: last.tpsAfter,
        lockedTPS: window.__bot.state.lockedTPS,
        searchedTPS: window.__searchedTPS,
      };
    }, PLAYTAK_ID);
    expect(result.lockedTPS).toBe(result.lastTPS);
    expect(result.searchedTPS).toContain(result.lastTPS);
  });

  test("branch sweep from a side variation doesn't hand off", async ({
    page,
  }) => {
    await page.evaluate(async (playtakID) => {
      await window.app.$store.dispatch("game/ADD_GAME", {
        ptn: `[Size "6"]
[Opening "swap"]

1. a1 f6
2. b1 f5
3. c1 e5
4. d1 d5

{3w1}
3. c2 e4
4. c3 e3
`,
        name: "Live Branch Test",
        config: {
          playtakID,
          playtakLive: true,
          playtakSyncedMainline: 8,
        },
      });
    }, PLAYTAK_ID);
    await page.waitForFunction(
      () => window.app.$store.state.game.name === "Live Branch Test"
    );
    const result = await page.evaluate(async () => {
      const store = window.app.$store;
      const bot = window.__bot;
      const branchPly = store.state.game.ptn.allPlies.find(
        (p) => p && p.branch
      );
      await store.dispatch("game/GO_TO_PLY", {
        plyID: branchPly.id,
        isDone: true,
      });
      await bot.analyzeBranch();
      return {
        branch: branchPly.branch,
        swept: window.__swept.length,
        isInteractiveEnabled: bot.state.isInteractiveEnabled,
        lockedPlyID: bot.state.lockedPlyID,
      };
    });
    expect(result.branch).toBeTruthy();
    expect(result.swept).toBeGreaterThan(0);
    expect(result.isInteractiveEnabled).toBe(false);
    expect(result.lockedPlyID).toBeNull();
  });

  test("cancelled sweep on a live game doesn't hand off", async ({ page }) => {
    const result = await page.evaluate(async () => {
      const bot = window.__bot;
      bot.searchPosition = async function (size, halfKomi, tps) {
        window.__swept.push(tps);
        if (window.__swept.length === 1) {
          await this.terminate();
        }
        return null;
      };
      await bot.analyzeBranch();
      return {
        swept: window.__swept.length,
        isInteractiveEnabled: bot.state.isInteractiveEnabled,
        lockedPlyID: bot.state.lockedPlyID,
      };
    });
    expect(result.swept).toBe(1);
    expect(result.isInteractiveEnabled).toBe(false);
    expect(result.lockedPlyID).toBeNull();
  });
});
