// @ts-check
// What an ongoing online game lets the people in it or watching it do: a
// mirrored game that forbids help is locked until it ends to everyone but a
// Discord account that isn't playing it, a mirrored game shows its players no
// analysis, and no other online game can be analyzed or duplicated before it
// ends.
const { test, expect } = require("@playwright/test");
const {
  FIRESTORE,
  createAccount,
  seedTakbotGame,
  setDiscord,
  setTakbotPlies,
  signIn,
  signInAsGuest,
  takbotGameID,
  AUTH,
  PROJECT,
} = require("./helpers");

test.describe.configure({ timeout: 90000 });

const TIMEOUT = 15000;
const PLIES = ["a1", "e5", "c3"];
const LOCKED = { scratchboard: false };
const HINT = "This game doesn't allow analysis until it ends.";
const DISCORD = { guildId: "1", channelId: "2", parentId: "3", exists: true };

let counter = 0;
const uniqueName = (prefix) =>
  `${prefix}${Date.now().toString(36)}${counter++}`;

const getter = (page, name) =>
  page.evaluate((name) => window.app.$store.getters[name], name);

const dispatch = (page, action, payload) =>
  page.evaluate(
    async ([action, payload]) => {
      await window.app.$store.dispatch(action, payload);
    },
    [action, payload]
  );

/** Wait until the page's current game is the online game `id` */
const waitForGame = (page, id, { document = true } = {}) =>
  page.waitForFunction(
    ([id, document]) => {
      const store = window.app && window.app.$store;
      if (!store || !store.state.game.config || !store.state.online) {
        return false;
      }
      const current = store.state.online.currentGame;
      return (
        store.state.game.config.id === id &&
        (!document || (current && current.id === id && current.game))
      );
    },
    [id, document],
    { timeout: 30000 }
  );

/** Seed a takBot game and open it by its link as a guest */
async function openTakbotGame(page, config, options = {}) {
  const id = takbotGameID();
  await seedTakbotGame(id, {
    plies: PLIES,
    discord: DISCORD,
    config,
    ...options,
  });
  await signInAsGuest(page);
  await page.goto(`/g/${id}`);
  await waitForGame(page, id);
  await expect.poll(() => plies(page), { timeout: TIMEOUT }).toEqual(PLIES);
  return id;
}

/** Every ply of the game, those in branches marked */
const plies = (page) =>
  page.evaluate(() =>
    window.app.$game.plies
      .filter((ply) => ply && ply.text !== "--")
      .map((ply) => (ply.branch ? "~" : "") + ply.text)
  );

/** The engines, which only the app's own modules can reach */
const withBots = (page) =>
  page.evaluate(() => {
    if (!window.testBots) {
      // The dev build names its modules by their paths
      window.webpackJsonp.push([
        ["locked-spec"],
        {
          "locked-spec": (module, exports, require) => {
            window.testBots = require("./src/bots/index.js").bots;
            window.testTak = require("./src/bots/tak-annotator.js");
          },
        },
        [["locked-spec", "app", "vendor"]],
      ]);
    }
    return Object.keys(window.testBots || {});
  });

/**
 * Ask every engine for each kind of analysis with its search replaced, and
 * return which ones got as far as searching
 */
const startEngines = async (page) => {
  expect((await withBots(page)).length).toBeGreaterThan(2);
  return page.evaluate(async () => {
    const started = [];
    for (const [id, bot] of Object.entries(window.testBots)) {
      bot.searchPosition = async (...args) => {
        started.push(id);
        bot.searched = args[2];
        return null;
      };
      for (const method of [
        "analyzeCurrentPosition",
        "analyzeGame",
        "analyzeBranch",
        "analyzeInteractive",
      ]) {
        await Promise.race([
          Promise.resolve(bot[method]()).catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, 500)),
        ]);
        await bot.terminate({ isInteractiveEnabled: false });
      }
      delete bot.searchPosition;
    }
    return [...new Set(started)];
  });
};

const checksTak = async (page) => {
  await withBots(page);
  return page.evaluate(async () => {
    try {
      const { tpsAfter } = window.app.$game.plies[0];
      await window.testTak.checkPosition(tpsAfter, 5);
      return true;
    } catch (error) {
      return String(error && error.message);
    }
  });
};

/** Click a square of the board, whichever way it's drawn */
const clickSquare = async (page, coord) => {
  // Once a panel that's opening has finished resizing the board
  await page.waitForTimeout(500);
  await page.mouse.move(5, 300);
  const square = page.locator(
    `.board-container .square[data-coord="${coord}"]`
  );
  await square.click({ force: true, timeout: 5000 });
};

/** Open the Share menu and one of its submenus; return its items */
async function shareItems(page, submenu) {
  await page.locator("#left-drawer .q-btn:has(.mdi-export)").first().click();
  const items = page.locator(".q-menu .q-item");
  await expect(items.first()).toBeVisible();
  const top = await items.allInnerTexts();
  await page.locator(".q-menu .q-item", { hasText: submenu }).first().click();
  await expect.poll(() => items.count()).toBeGreaterThan(top.length);
  const all = await items.evaluateAll((els) =>
    els.map((el) => ({
      label: /** @type {HTMLElement} */ (
        el.querySelector(".q-item__section--main")
      ).innerText.trim(),
      disabled: el.classList.contains("disabled"),
    }))
  );
  // A click elsewhere closes both menus
  await page.locator(".q-header .q-toolbar").first().click({ force: true });
  await page.keyboard.press("Escape");
  await expect(page.locator(".q-menu")).toHaveCount(0);
  return all.slice(top.length).filter(({ disabled }) => !disabled);
}

const labels = (items) => items.map(({ label }) => label).sort();

const openMainMenu = (page) =>
  page.locator(".q-header .q-btn:has(.mdi-dots-vertical)").first().click();

const duplicateItem = (page) =>
  page.locator(".q-menu .q-item", { hasText: "Duplicate" }).first();

const listed = (page) =>
  page.evaluate(() => window.app.$store.state.game.list.length);

/** Neither the main menu, Game Info nor their action duplicates the game */
async function expectNoDuplicate(page) {
  const before = await listed(page);
  expect(await getter(page, "game/canDuplicate")).toBe(false);

  await openMainMenu(page);
  await expect(duplicateItem(page)).toBeVisible();
  await expect(duplicateItem(page)).toHaveClass(/disabled/);
  await duplicateItem(page).click({ force: true });
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    const find = (vm) =>
      vm.$options.name === "MainLayout"
        ? vm
        : vm.$children.reduce((found, child) => found || find(child), null);
    find(window.app).duplicate();
  });

  await page.evaluate(() => {
    window.app.$router.push({ name: "info-view" });
  });
  const info = page.locator(".q-dialog");
  await expect(info.locator(".q-btn").first()).toBeVisible();
  await expect(
    info.locator(".bg-accent .q-btn:has(.mdi-content-copy)")
  ).toHaveCount(0);
  await page.evaluate(() => {
    window.app.$router.replace("/");
  });
  await expect(info).toHaveCount(0);

  await dispatch(page, "game/DUPLICATE_GAME");
  await page.waitForTimeout(300);
  expect(await listed(page)).toBe(before);
}

/** The main menu duplicates the game, as a local one */
async function expectDuplicates(page) {
  const before = await listed(page);
  expect(await getter(page, "game/canDuplicate")).toBe(true);
  await openMainMenu(page);
  await expect(duplicateItem(page)).not.toHaveClass(/disabled/);
  await duplicateItem(page).click();
  await expect.poll(() => listed(page), { timeout: TIMEOUT }).toBe(before + 1);
  expect(
    await page.evaluate(() => Boolean(window.app.$game.config.isOnline))
  ).toBe(false);
}

/** Show the right panel */
const showPanel = (page) => dispatch(page, "ui/SET_UI", ["showText", true]);

/**
 * Play the moves in a local game and have an engine evaluate every position, as
 * it's remembered: by position, whichever game it's in
 */
async function evaluateElsewhere(page) {
  const [bot] = await withBots(page);
  await dispatch(page, "game/ADD_GAME", {
    name: "Elsewhere",
    ptn: `[Size "5"]\n\n1. a1 e5 2. c3`,
    config: {},
  });
  await page.evaluate((botID) => {
    const { commit, dispatch } = window.app.$store;
    window.app.$game.plies.forEach(({ tpsAfter }) =>
      commit("analysis/SET_BOT_POSITION", {
        botID,
        tps: tpsAfter,
        suggestions: [{ ply: "d4", pv: ["d4"], evaluation: 40, visits: 100 }],
      })
    );
    dispatch("analysis/SELECT_ENGINE", botID);
    dispatch("ui/SET_UI", ["showPTN", true]);
    dispatch("ui/SET_UI", ["showText", true]);
    dispatch("game/LAST");
  }, bot);
}

/** What the app shows of what engines and openings say, and where */
const analysisShown = (page) =>
  page.evaluate(() => {
    const { getters } = window.app.$store;
    const { tpsAfter } = window.app.$game.plies[2];
    const has = (selector) => Boolean(document.querySelector(selector));
    return {
      boardBar: has(".board-container .evaluation"),
      moveBars: has("#left-drawer .evaluations"),
      suggestionBar: has(".toolbar-analysis-container"),
      tabs: has('[data-test="openings"]') || has('[data-test="engines"]'),
      evaluation: getters["game/evaluationForTps"](tpsAfter) !== null,
      wdl: getters["game/wdlForTps"](tpsAfter) !== null,
      suggestions: Boolean(
        getters["analysis/pngSuggestionsForTps"](tpsAfter)?.length
      ),
    };
  });

const everywhere = (isShown) => ({
  boardBar: isShown,
  moveBars: isShown,
  suggestionBar: isShown,
  tabs: isShown,
  evaluation: isShown,
  wdl: isShown,
  suggestions: isShown,
});

const expectAnalysisShown = (page, isShown) =>
  expect
    .poll(() => analysisShown(page), { timeout: TIMEOUT })
    .toEqual(everywhere(isShown));

const boardMenuAnalysis = (page) =>
  page.locator(".board-menu").getByText("Analysis", { exact: true });

async function closeBoardMenu(page) {
  await page.locator(".q-header").click({ position: { x: 5, y: 5 } });
  await expect(page.locator(".board-menu")).toHaveCount(0);
}

/** Nothing about analysis is there, nor a line about it */
async function expectNoAnalysis(page) {
  await dispatch(page, "game/LAST");
  await expectAnalysisShown(page, false);
  await expect(page.locator("#right-drawer").getByText(HINT)).toHaveCount(0);
  // (asking an engine selects it)
  const botID = await page.evaluate(
    () => window.app.$store.state.analysis.botID
  );
  expect(await startEngines(page)).toEqual([]);
  await dispatch(page, "analysis/SELECT_ENGINE", botID);

  // Its hotkeys do nothing
  const visuals = () =>
    page.evaluate(() => {
      const { showAnalysisBoard, showEval, showToolbarAnalysis } =
        window.app.$store.state.ui;
      return { showAnalysisBoard, showEval, showToolbarAnalysis };
    });
  const before = await visuals();
  for (const keys of ["v", "Shift+V", "Shift+A"]) {
    await page.keyboard.press(keys);
    expect(await visuals()).toEqual(before);
  }

  await page.locator(".board-prefs-btn").click();
  await expect(page.locator(".board-menu")).toBeVisible();
  await expect(boardMenuAnalysis(page)).toHaveCount(0);
  await closeBoardMenu(page);

  await page.evaluate(() => {
    window.app.$router.push({ name: "eval-graph" });
  });
  await page.waitForTimeout(500);
  await expect(page.locator(".eval-graph")).toHaveCount(0);
}

async function expectAnalysis(page) {
  await dispatch(page, "game/LAST");
  await expectAnalysisShown(page, true);
  await expect(page.locator("#right-drawer").getByText(HINT)).toHaveCount(0);
  await page.locator(".board-prefs-btn").click();
  await expect(boardMenuAnalysis(page)).toHaveCount(1);
  await closeBoardMenu(page);
}

test("a locked game shows no analysis until it ends, wherever it's from", async ({
  page,
}) => {
  const id = takbotGameID();
  await seedTakbotGame(id, { plies: PLIES, config: LOCKED });
  await signInAsGuest(page);
  await evaluateElsewhere(page);
  await expectAnalysis(page);

  await dispatch(page, "online/OPEN_GAME", { id, isPrivate: false });
  await waitForGame(page, id);
  await expectNoAnalysis(page);

  await setTakbotPlies(id, PLIES, { hasEnded: true, result: "R-0" });
  await expect
    .poll(() => getter(page, "online/hasEnded"), { timeout: TIMEOUT })
    .toBe(true);
  await expectAnalysis(page);
});

for (const [which, config] of [
  ["that allows a scratchboard", { scratchboard: true }],
  ["that says nothing of a scratchboard", {}],
]) {
  test(`a mirrored game ${which} shows analysis while it's played`, async ({
    page,
  }) => {
    const id = takbotGameID();
    await seedTakbotGame(id, { plies: PLIES, config });
    await signInAsGuest(page);
    await evaluateElsewhere(page);

    await dispatch(page, "online/OPEN_GAME", { id, isPrivate: false });
    await waitForGame(page, id);
    expect(await getter(page, "game/hidesAnalysis")).toBe(false);
    await expectAnalysis(page);
  });
}

test.describe("a locked game", () => {
  test("plays no moves and can't be edited", async ({ page }) => {
    await openTakbotGame(page, LOCKED);
    expect(await getter(page, "online/isLocked")).toBe(true);
    expect(await getter(page, "online/blocksInput")).toBe(true);

    // Neither an empty square nor a piece to move
    await clickSquare(page, "b2");
    await clickSquare(page, "e5");
    expect(
      await page.evaluate(
        () => window.app.$store.state.game.selected.pieces.length
      )
    ).toBe(0);
    await dispatch(page, "game/SELECT_SQUARE", { square: "b2", alt: false });
    await dispatch(page, "game/SELECT_PIECE", { type: "cap", alt: false });
    await dispatch(page, "game/INSERT_PLY", "d4");
    await dispatch(page, "game/INSERT_PLIES", { plies: ["d4", "b2"] });
    await dispatch(page, "game/APPEND_PLY", "d4");
    expect(await plies(page)).toEqual(PLIES);

    // Nor from an earlier position, where it would start a branch
    await dispatch(page, "game/PREV", { half: false, times: 1 });
    await clickSquare(page, "b2");
    await dispatch(page, "game/INSERT_PLY", "d4");
    expect(await plies(page)).toEqual(PLIES);

    const ptn = await page.evaluate(() => window.app.$game.ptn);
    for (const [action, payload] of [
      ["SET_CURRENT_PTN", '[Size "5"]\n\n1. a1 e5\n2. c3 d4'],
      ["DELETE_PLY", 2],
      ["TRIM_BRANCHES"],
      ["TRIM_TO_BOARD"],
      ["TRIM_TO_PLY"],
      ["EDIT_TPS", "x5/x5/x5/x5/x5 1 1"],
      ["SAVE_TPS", "x5/x5/x5/x5/x5 1 1"],
      ["APPLY_TRANSFORM", [1, 0]],
      ["TOGGLE_EVALUATION", { type: "tak", double: false }],
      ["SET_TAGS", { komi: 2 }],
    ]) {
      await dispatch(page, `game/${action}`, payload);
      expect(await page.evaluate(() => window.app.$game.ptn)).toBe(ptn);
    }
    expect(
      await page.evaluate(() => window.app.$store.state.game.editingTPS)
    ).toBe(undefined);
    await expect(page.locator(".q-notification.bg-negative")).toHaveCount(0);

    // The moves played can still be stepped through
    await dispatch(page, "game/FIRST");
    expect(
      await page.evaluate(() => window.app.$store.state.game.position.plyIndex)
    ).toBe(0);
  });

  test("still follows the game", async ({ page }) => {
    const id = await openTakbotGame(page, LOCKED);
    const more = [...PLIES, { ply: "d4", comments: ["nice"] }];
    await setTakbotPlies(id, more);
    await expect
      .poll(() => plies(page), { timeout: TIMEOUT })
      .toEqual([...PLIES, "d4"]);
    await setTakbotPlies(id, PLIES.slice(0, 2));
    await expect
      .poll(() => plies(page), { timeout: TIMEOUT })
      .toEqual(PLIES.slice(0, 2));
    await dispatch(page, "game/UNDO");
    expect(await plies(page)).toEqual(PLIES.slice(0, 2));
    expect(await getter(page, "online/isLocked")).toBe(true);
  });

  test("isn't analyzed", async ({ page }) => {
    const queries = [];
    page.on("request", (request) => {
      if (/opening|explorer|tak-?db/i.test(request.url())) {
        if (request.method() === "POST") {
          queries.push(request.url());
        }
      }
    });
    await openTakbotGame(page, LOCKED);
    await showPanel(page);
    expect(await startEngines(page)).toEqual([]);
    expect(await checksTak(page)).not.toBe(true);
    expect(queries).toEqual([]);

    const panel = page.locator("#right-drawer");
    await expect(panel.getByText(HINT)).toHaveCount(0);
    for (const name of ["openings", "engines"]) {
      await expect(panel.locator(`.q-tab[data-test="${name}"]`)).toHaveCount(0);
    }
    await expect(page.locator(".toolbar-analysis-container")).toHaveCount(0);
    await dispatch(page, "ui/SET_UI", ["showPTN", true]);
    await expect(page.locator("#left-drawer .ptn").first()).toBeVisible();
    await expect(page.locator(".evaluation-buttons")).toHaveCount(0);
  });

  test("stops an engine that was running when it opened", async ({ page }) => {
    const id = takbotGameID();
    await seedTakbotGame(id, { plies: PLIES, config: LOCKED });
    await signInAsGuest(page);
    await withBots(page);
    await page.evaluate(() => {
      const bot = window.testBots["tinue-solver"] || window.testBots.tiltak;
      window.searches = [];
      window.testBot = bot;
      bot.searchPosition = async (size, komi, tps) => {
        window.searches.push(tps);
      };
      bot.setInteractiveEnabled(true);
      bot.analyzeInteractive();
    });
    expect(
      await page.evaluate(() => window.testBot.state.isInteractiveEnabled)
    ).toBe(true);
    const before = await page.evaluate(() => window.searches.length);
    expect(before).toBeGreaterThan(0);

    await page.evaluate(
      (id) =>
        window.app.$store.dispatch("online/OPEN_GAME", {
          id,
          isPrivate: false,
        }),
      id
    );
    await waitForGame(page, id);
    await dispatch(page, "game/FIRST");
    await dispatch(page, "game/LAST");
    await page.waitForTimeout(500);
    expect(
      await page.evaluate(() => ({
        searches: window.searches.length,
        interactive: window.testBot.state.isInteractiveEnabled,
        running: Boolean(window.testBot.state.isRunning),
      }))
    ).toEqual({ searches: before, interactive: false, running: false });
  });

  test("is only shared by its link", async ({ page }) => {
    const id = await openTakbotGame(page, LOCKED);
    expect(labels(await shareItems(page, "Copy"))).toEqual(["Full Link"]);
    expect(labels(await shareItems(page, "Generate"))).toEqual(["QR Code"]);
    expect(await getter(page, "online/discordUrl")).toContain("/1/2");

    // Nor do the hotkeys and the action behind them take it elsewhere
    await page.evaluate(() => {
      const { $store } = window.app;
      window.shared = [];
      $store.subscribeAction(({ type, payload }) => {
        if (["ui/SHARE", "ui/COPY", "ui/DOWNLOAD_FILES"].includes(type)) {
          window.shared.push([type, payload && payload.text]);
        }
      });
    });
    await page.mouse.move(640, 360);
    for (const key of ["Control+c", "Control+Alt+c", "Control+s"]) {
      await page.keyboard.press(key);
    }
    await dispatch(page, "ui/EXPORT_PTN");
    await page.evaluate(() =>
      window.app.$store.dispatch(
        "ui/EXPORT_PTN",
        window.app.$store.state.game.list.slice(0, 1)
      )
    );
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.shared)).toEqual([]);
    await page.keyboard.press("Alt+c");
    await expect
      .poll(() => page.evaluate(() => window.shared.length))
      .toBeGreaterThan(0);
    expect(await page.evaluate(() => window.shared[0][1])).toMatch(
      new RegExp(`/g/${id}$`)
    );

    // Nor do the dialogs that carry its moves open
    for (const path of ["/edit", "/embed", "/gif", "/eval-graph"]) {
      await page.evaluate((path) => {
        window.app.$router.push(path).catch(() => {});
      }, path);
      await page.waitForTimeout(300);
      await expect(page.locator(".q-dialog")).toHaveCount(0);
    }
  });

  test("is left out of the games downloaded together", async ({ page }) => {
    await openTakbotGame(page, LOCKED);
    // Another game is current
    await dispatch(page, "game/ADD_GAME", {
      name: "Local",
      ptn: '[Size "5"]\n\n1. a1 e5',
    });
    expect(await getter(page, "online/isLocked")).toBe(false);
    const files = await page.evaluate(async () => {
      const { $store } = window.app;
      const names = [];
      $store.subscribeAction(({ type, payload }) => {
        if (type === "ui/DOWNLOAD_FILES") {
          names.push(...payload.map((file) => file.name));
        }
      });
      const { list } = $store.state.game;
      await $store.dispatch("ui/EXPORT_PTN", [...list]);
      return { names, count: list.length };
    });
    expect(files.names.some((name) => name.startsWith("Local"))).toBe(true);
    expect(files.names).toHaveLength(files.count - 1);
  });

  test("can't be duplicated", async ({ page }) => {
    await openTakbotGame(page, LOCKED);
    await expectNoDuplicate(page);
  });

  test("stays locked without its document", async ({ page }) => {
    const id = await openTakbotGame(page, LOCKED);
    await page.waitForTimeout(500);
    // Firestore can't be reached from now on
    await page.route(`${FIRESTORE}/**`, (route) => route.abort());
    await page.goto("/");
    await waitForGame(page, id, { document: false });
    await page.waitForTimeout(1000);
    expect(
      await page.evaluate(() => {
        const { currentGame } = window.app.$store.state.online;
        return Boolean(currentGame && currentGame.game);
      })
    ).toBe(false);
    expect(await getter(page, "online/isLocked")).toBe(true);
    await dispatch(page, "game/INSERT_PLY", "d4");
    expect(await plies(page)).toEqual(PLIES);
    expect(await startEngines(page)).toEqual([]);
    expect(labels(await shareItems(page, "Copy"))).toEqual(["Full Link"]);
    await expectNoDuplicate(page);
  });

  test("unlocks when it ends, without a reload", async ({ page }) => {
    const id = await openTakbotGame(page, LOCKED);
    await showPanel(page);
    expect(await getter(page, "online/isLocked")).toBe(true);
    await setTakbotPlies(id, PLIES, { hasEnded: true, result: "R-0" });
    await expect
      .poll(() => getter(page, "online/isLocked"), { timeout: TIMEOUT })
      .toBe(false);

    await expect(page.locator("#right-drawer").getByText(HINT)).toHaveCount(0);
    for (const name of ["openings", "engines"]) {
      await expect(
        page.locator(`#right-drawer .q-tab[data-test="${name}"]`)
      ).toBeVisible();
    }
    expect((await startEngines(page)).length).toBeGreaterThan(0);

    // A move off the main line is the viewer's own branch
    await dispatch(page, "game/PREV", { half: false, times: 1 });
    await dispatch(page, "game/INSERT_PLY", "d4");
    expect(await plies(page)).toEqual([...PLIES, "~d4"]);

    const copy = labels(await shareItems(page, "Copy"));
    expect(copy).toEqual(expect.arrayContaining(["Moves", "PTN", "TPS"]));
    expect(labels(await shareItems(page, "Generate"))).toContain("PTN File");
    await expectDuplicates(page);
  });
});

for (const [which, config] of [
  ["that allows a scratchboard", { scratchboard: true }],
  ["that doesn't say", {}],
]) {
  test(`an ongoing takBot game ${which} isn't locked`, async ({ page }) => {
    await openTakbotGame(page, config);
    await showPanel(page);
    expect(await getter(page, "online/isLocked")).toBe(false);
    await clickSquare(page, "d4");
    await expect.poll(() => plies(page)).toEqual([...PLIES, "d4"]);
    // It's analyzed, and its moves can be marked
    expect(await startEngines(page)).not.toEqual([]);
    expect(await checksTak(page)).toBe(true);
    await dispatch(page, "ui/SET_UI", ["showPTN", true]);
    await page
      .locator(".evaluation-buttons .q-btn", { hasText: "!" })
      .click({ timeout: TIMEOUT });
    await expect
      .poll(() =>
        page.evaluate(() =>
          Boolean(window.app.$store.state.game.position.ply.evaluation?.["!"])
        )
      )
      .toBe(true);
    expect(labels(await shareItems(page, "Generate"))).toContain("PTN File");
    // But no live game is duplicated
    await expectNoDuplicate(page);
  });
}

const callFunction = (page, name, data) =>
  page.evaluate(
    async ({ name, data }) =>
      (await window.functions.httpsCallable(name)(data)).data,
    { name, data }
  );

test("an online game is duplicated only once it has ended", async ({
  browser,
}) => {
  const [alice, bob, carol] = await Promise.all(
    ["Alice", "Bob", "Carol"].map((name) => createAccount(uniqueName(name)))
  );
  const pages = [];
  for (const account of [alice, bob, carol]) {
    const page = await (await browser.newContext()).newPage();
    await signIn(page, account);
    pages.push(page);
  }
  const [alicePage, bobPage, carolPage] = pages;
  const game = await callFunction(alicePage, "createGame", {
    config: { isPrivate: false, playerSeat: 1 },
    tags: { size: 5, komi: 0, opening: "swap" },
    tps: "x5/x5/x5/x5/x5 1 1",
  });
  await callFunction(bobPage, "joinGame", game);
  for (const page of [alicePage, carolPage]) {
    await dispatch(page, "online/OPEN_GAME", game);
    await waitForGame(page, game.id);
    // Seated or watching, nothing else about it changes
    expect(await getter(page, "online/isLocked")).toBe(false);
    await expectNoDuplicate(page);
  }

  await dispatch(alicePage, "game/SELECT_SQUARE", {
    square: "a1",
    alt: false,
    selectedPiece: { color: 1, type: "F" },
  });
  await expect
    .poll(() => getter(bobPage, "online/user") && plies(carolPage), {
      timeout: TIMEOUT,
    })
    .toEqual(["a1"]);
  await alicePage.locator(".resign-button").click();
  await alicePage.locator(".q-dialog .q-btn", { hasText: "OK" }).click();
  for (const page of [alicePage, carolPage]) {
    await expect
      .poll(() => getter(page, "online/hasEnded"), { timeout: TIMEOUT })
      .toBe(true);
    await expectDuplicates(page);
  }
  await Promise.all(pages.map((page) => page.context().close()));
});

test("a game without a scratchboard shows its players no analysis until it ends", async ({
  browser,
}) => {
  const pages = [];
  for (const name of ["Alice", "Bob"]) {
    const page = await (await browser.newContext()).newPage();
    await signIn(page, await createAccount(uniqueName(name)));
    pages.push(page);
  }
  const [alice, bob] = pages;
  const game = await callFunction(alice, "createGame", {
    config: { isPrivate: false, playerSeat: 1, scratchboard: false },
    tags: { size: 5, komi: 0, opening: "swap" },
    tps: "x5/x5/x5/x5/x5 1 1",
  });
  await callFunction(bob, "joinGame", game);
  await evaluateElsewhere(alice);
  await dispatch(bob, "online/OPEN_GAME", game);
  await dispatch(alice, "online/OPEN_GAME", game);
  for (const page of pages) {
    await waitForGame(page, game.id);
  }
  for (const [i, square] of PLIES.entries()) {
    await dispatch(pages[i % 2], "game/SELECT_SQUARE", {
      square,
      alt: false,
      selectedPiece: { color: 1, type: "F" },
    });
    for (const page of pages) {
      await expect
        .poll(() => plies(page), { timeout: TIMEOUT })
        .toEqual(PLIES.slice(0, i + 1));
    }
  }
  expect(await getter(alice, "online/isPlayer")).toBe(true);
  await expectNoAnalysis(alice);

  await callFunction(bob, "resign", { id: game.id, isPrivate: false });
  await expect
    .poll(() => getter(alice, "online/hasEnded"), { timeout: TIMEOUT })
    .toBe(true);
  await expectAnalysis(alice);
  await Promise.all(pages.map((page) => page.context().close()));
});

const duplicateFromToast = (page) =>
  page
    .locator(".q-notification .q-btn", { hasText: "Duplicate" })
    .click({ timeout: 5000 });

/** Replace the current game's moves with `ptn`, as opening a file does */
const replaceGame = (page, ptn) =>
  page.evaluate((ptn) => {
    window.app.$store.dispatch("game/REPLACE_GAME", { index: 0, ptn });
  }, ptn);

test("replacing a live game offers no duplicate of it", async ({ page }) => {
  await openTakbotGame(page, { scratchboard: true });
  const ptn = await page.evaluate(() => window.app.$game.ptn);
  await replaceGame(page, `${ptn} b2`);
  await expect(
    page.locator(".q-notification", { hasText: "Replaced" })
  ).toBeVisible();
  await expect(
    page.locator(".q-notification .q-btn", { hasText: "Duplicate" })
  ).toHaveCount(0);
});

test("duplicating a replaced game that has ended makes a local one", async ({
  page,
}) => {
  const id = await openTakbotGame(
    page,
    {},
    { hasEnded: true, result: "abandoned" }
  );
  const before = await listed(page);
  const ptn = await page.evaluate(() => window.app.$game.ptn);
  await replaceGame(page, `${ptn} b2`);
  await duplicateFromToast(page);
  await expect.poll(() => listed(page), { timeout: TIMEOUT }).toBe(before + 1);
  // The copy has the replacement, and the original its own moves
  expect(await plies(page)).toEqual([...PLIES, "b2"]);
  expect(
    await page.evaluate(() =>
      ["id", "source", "isOnline", "players", "syncedMainline"].filter(
        (key) => key in window.app.$game.config
      )
    )
  ).toEqual([]);
  await dispatch(page, "game/SELECT_GAME", { index: 1 });
  await waitForGame(page, id);
  expect(await plies(page)).toEqual(PLIES);
});

/* Who may analyze a Discord game, by who's looking */

const SIGN_IN_LINE = "Sign in with Discord to analyze this game.";

const discordID = () => `${Date.now()}${counter++}`;

const signInLine = (page) =>
  page.locator("#right-drawer").getByText(SIGN_IN_LINE);

const signInButton = (page) =>
  page.locator("#right-drawer").getByRole("button", {
    name: "Sign in with Discord",
  });

/** Link a Discord account to the signed-in page's account */
async function connectDiscord(page, id) {
  const uid = await page.evaluate(
    () => window.app.$store.state.online.user.uid
  );
  await setDiscord(uid, { id, name: `Discord ${id}` });
  await dispatch(page, "online/REFRESH_USER");
}

const signInAccount = async (page) =>
  signIn(page, await createAccount(uniqueName("Viewer")));

// Who's looking. `discordId` is their Discord account's, and `plays` whether
// that's one of the game's players
const VIEWERS = {
  "a guest": { enter: signInAsGuest },
  "an account without Discord": { enter: signInAccount },
  "a Discord account that isn't playing": {
    enter: signInAccount,
    connects: true,
  },
  "a Discord account that's playing": {
    enter: signInAccount,
    connects: true,
    plays: true,
  },
};

/**
 * Sign in as `viewer`, know an evaluation of every position of the game, and
 * open it
 */
async function openAs(
  page,
  viewer,
  scratchboard,
  moves = PLIES,
  { seat = 1, tps } = {}
) {
  const { enter, connects, plays } = VIEWERS[viewer];
  const me = discordID();
  await enter(page);
  if (connects) {
    await connectDiscord(page, me);
  }
  const id = takbotGameID();
  await seedTakbotGame(id, {
    plies: moves,
    discord: DISCORD,
    config: {
      scratchboard,
      discordIds: !plays ? ["1", "2"] : seat === 1 ? [me, "2"] : ["1", me],
    },
    tps,
  });
  await evaluateElsewhere(page);
  await dispatch(page, "online/OPEN_GAME", { id, isPrivate: false });
  await waitForGame(page, id);
  await expect
    .poll(() => plies(page), { timeout: TIMEOUT })
    .toEqual(moves.map((ply) => ply.replace(/['"]/g, "")));
  return id;
}

// [viewer, scratchboard, isLocked, hidesAnalysis, offered to sign in]
for (const [viewer, scratchboard, isLocked, hidden, offered] of [
  ["a guest", true, false, false, false],
  ["a guest", false, true, true, true],
  ["an account without Discord", true, false, false, false],
  ["an account without Discord", false, true, true, true],
  ["a Discord account that isn't playing", true, false, false, false],
  ["a Discord account that isn't playing", false, false, false, false],
  ["a Discord account that's playing", true, false, true, false],
  ["a Discord account that's playing", false, true, true, false],
]) {
  const board = scratchboard ? "with" : "without";
  test(`${viewer}, in a game ${board} a scratchboard`, async ({ page }) => {
    const id = await openAs(page, viewer, scratchboard);
    expect(await getter(page, "online/isLocked")).toBe(isLocked);
    expect(await getter(page, "game/hidesAnalysis")).toBe(hidden);
    await (hidden ? expectNoAnalysis(page) : expectAnalysis(page));
    await showPanel(page);
    await expect(signInLine(page)).toHaveCount(offered ? 1 : 0);
    await expect(signInButton(page)).toHaveCount(offered ? 1 : 0);
    // Only a player has a seat, and the game's controls
    const { plays = false } = VIEWERS[viewer];
    expect(await getter(page, "online/canAct")).toBe(plays);
    await expect(page.locator(".gameplay-controls")).toHaveCount(plays ? 1 : 0);

    // Once it ends, everyone may analyze it
    await setTakbotPlies(id, PLIES, { hasEnded: true, result: "R-0" });
    await expect
      .poll(() => getter(page, "online/hasEnded"), { timeout: TIMEOUT })
      .toBe(true);
    expect(await getter(page, "online/isLocked")).toBe(false);
    expect(await getter(page, "game/hidesAnalysis")).toBe(false);
    await expectAnalysis(page);
    await expect(signInLine(page)).toHaveCount(0);
    expect(await getter(page, "online/canAct")).toBe(false);
    await expect(page.locator(".gameplay-controls")).toHaveCount(0);
  });
}

/** The moves the server has of a takBot game */
const serverPlies = async (id) => {
  const response = await fetch(
    `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/gamesPublic/${id}/branches/root`,
    { headers: { Authorization: "Bearer owner" } }
  );
  const { fields } = await response.json();
  return fields.plies.arrayValue.values.map(
    (ply) => ply.mapValue.fields.ply.stringValue
  );
};

for (const [viewer, scratchboard, hidden] of [
  ["a Discord account that isn't playing", false, false],
  ["a Discord account that's playing", true, true],
]) {
  const board = scratchboard ? "with" : "without";
  test(`${viewer} moves pieces in a game ${board} a scratchboard`, async ({
    page,
  }) => {
    // The player is Black, who is to move
    const id = await openAs(page, viewer, scratchboard, PLIES, {
      seat: 2,
      tps: "x4,1/x5/x2,1,x2/x5/2,x4 2 2",
    });
    await dispatch(page, "game/LAST");
    expect(await getter(page, "online/blocksInput")).toBe(false);
    // Black's piece in a1 moves up, and then a flat is placed
    await clickSquare(page, "a1");
    await clickSquare(page, "a2");
    await expect.poll(() => plies(page)).toEqual([...PLIES, "a1+"]);
    // Only the move at the end of the main line is the player's own
    const unsent = () =>
      page.evaluate(
        () => window.app.$store.getters["online/unsentPly"]?.text || null
      );
    expect(await unsent()).toBe(hidden ? "a1+" : null);
    await clickSquare(page, "d4");
    await expect.poll(() => plies(page)).toEqual([...PLIES, "a1+", "d4"]);
    expect(await getter(page, "game/hidesAnalysis")).toBe(hidden);
    if (hidden) {
      expect(await startEngines(page)).toEqual([]);
    }
    expect(await unsent()).toBe(hidden ? "a1+" : null);
    await page.waitForTimeout(1000);
    expect(await serverPlies(id)).toEqual(PLIES);

    // And lines may be started anywhere
    await dispatch(page, "game/PREV", { half: false, times: 3 });
    await clickSquare(page, "b4");
    await expect.poll(() => plies(page)).toContain("~b4");
  });
}

test("a Discord account that isn't playing may edit a game without a scratchboard", async ({
  page,
}) => {
  await openAs(page, "a Discord account that isn't playing", false);
  const ptn = await page.evaluate(() => window.app.$game.ptn);
  await replaceGame(page, `${ptn} b2`);
  await expect.poll(() => plies(page)).toEqual([...PLIES, "b2"]);
});

for (const [who, plays] of [
  ["a player", true],
  ["someone else", false],
]) {
  test(`connecting Discord as ${who} in a locked game`, async ({ page }) => {
    const me = discordID();
    await signInAccount(page);
    const id = takbotGameID();
    await seedTakbotGame(id, {
      plies: PLIES,
      discord: DISCORD,
      config: { ...LOCKED, discordIds: [plays ? me : "1", "2"] },
    });
    await evaluateElsewhere(page);
    await dispatch(page, "online/OPEN_GAME", { id, isPrivate: false });
    await waitForGame(page, id);
    expect(await getter(page, "online/isLocked")).toBe(true);
    await expect(signInLine(page)).toHaveCount(1);

    await connectDiscord(page, me);
    await expect(signInLine(page)).toHaveCount(0);
    expect(await getter(page, "online/isLocked")).toBe(plays);
    expect(await getter(page, "game/hidesAnalysis")).toBe(plays);
    await (plays ? expectNoAnalysis(page) : expectAnalysis(page));
  });
}

// Without the document, the local game's copy of who plays is what's left
for (const [viewer, scratchboard] of [
  ["a Discord account that's playing", true],
  ["a Discord account that's playing", false],
  ["a Discord account that isn't playing", false],
]) {
  const board = scratchboard ? "with" : "without";
  test(`${viewer} is still known in a game ${board} a scratchboard without its document`, async ({
    page,
  }) => {
    const id = await openAs(page, viewer, scratchboard);
    await page.waitForTimeout(500);
    await page.route(`${FIRESTORE}/**`, (route) => route.abort());
    await page.goto("/");
    await waitForGame(page, id, { document: false });
    await page.waitForFunction(
      () => window.app.$store.state.online.user?.discordId
    );
    const plays = viewer.endsWith("that's playing");
    expect(await getter(page, "game/hidesAnalysis")).toBe(plays);
    expect(await getter(page, "online/isLocked")).toBe(plays && !scratchboard);

    // Nor is a seat taken for granted if the copy doesn't say
    await page.evaluate(() => {
      const { commit, state } = window.app.$store;
      const { discordIds, ...config } = state.game.config;
      commit("game/SET_CONFIG", config);
    });
    expect(await getter(page, "game/hidesAnalysis")).toBe(true);
    expect(await getter(page, "online/isLocked")).toBe(!scratchboard);
  });
}

// Until the account is read, the viewer may be a player
for (const [viewer, scratchboard] of [
  ["a Discord account that's playing", true],
  ["a Discord account that's playing", false],
  ["a guest", false],
]) {
  const board = scratchboard ? "with" : "without";
  test(`before ${viewer} is known, a game ${board} a scratchboard shows no analysis and offers no sign-in`, async ({
    page,
  }) => {
    const id = await openAs(page, viewer, scratchboard);
    await page.waitForTimeout(500);
    // The stored account is looked up before the app is told of it
    let release;
    const released = new Promise((resolve) => (release = resolve));
    await page.route(`${AUTH}/**/getAccountInfo**`, async (route) => {
      await released;
      await route.continue();
    });
    await page.goto("/");
    await waitForGame(page, id, { document: false });
    await page.waitForTimeout(1000);
    expect(await page.evaluate(() => window.app.$store.state.online.user)).toBe(
      null
    );
    expect(await getter(page, "game/hidesAnalysis")).toBe(true);
    expect(await getter(page, "online/isLocked")).toBe(!scratchboard);
    await expect(page.locator("#right-drawer .q-tab").first()).toBeVisible();
    await expect(
      page.locator('#right-drawer .q-tab[data-test="engines"]')
    ).toHaveCount(0);
    await expect(signInLine(page)).toHaveCount(0);
    await expect(signInButton(page)).toHaveCount(0);

    // Then it's as for anyone who's known
    release();
    await waitForGame(page, id);
    const playing = viewer !== "a guest";
    expect(await getter(page, "game/hidesAnalysis")).toBe(
      playing || !scratchboard
    );
    await expect(signInLine(page)).toHaveCount(playing ? 0 : 1);
  });
}

/* A dialog's address outlives a reload, before the viewer is known again */

/** Keep the app from being told who the stored account is until released */
async function holdAccount(page) {
  const url = `${AUTH}/**/getAccountInfo**`;
  await page.unroute(url);
  let release;
  const released = new Promise((resolve) => (release = resolve));
  await page.route(url, async (route) => {
    await released;
    await route.continue();
  });
  return release;
}

// (The eval graph closes itself when a reload has forgotten the evaluations,
// so it's only tried where it must close anyway)
for (const [viewer, routes, stays] of [
  ["a Discord account that isn't playing", ["/edit", "/embed"], true],
  ["a Discord account that's playing", ["/eval-graph", "/edit"], false],
]) {
  test(`reloading on a dialog of a game without a scratchboard ${
    stays ? "keeps it" : "closes it"
  } for ${viewer}`, async ({ page }) => {
    const id = await openAs(page, viewer, false);
    await page.waitForTimeout(500);
    const path = () => new URL(page.url()).pathname;
    for (const route of routes) {
      const release = await holdAccount(page);
      await page.goto(route);
      await waitForGame(page, id, { document: false });
      await page.waitForTimeout(1000);
      expect(
        await page.evaluate(() => window.app.$store.state.online.user)
      ).toBe(null);
      // Held back, not closed, and not shown
      expect(path()).toBe(route);
      await expect(page.locator(".q-dialog")).toHaveCount(0);

      release();
      await waitForGame(page, id);
      if (stays) {
        await expect(page.locator(".q-dialog")).toBeVisible();
        expect(path()).toBe(route);
      } else {
        await expect.poll(path, { timeout: TIMEOUT }).toBe("/");
        await expect(page.locator(".q-dialog")).toHaveCount(0);
      }
    }
  });
}

/* Marks the app adds by itself are help too */

// White's flat at e2 leaves a2 to finish the road. Black's c4 was marked in
// Discord
const TAK_PLIES = ["a1", "e5", "b2", "a4", "c2", "b4", "d2", "c4'"];

for (const [viewer, marks] of [
  ["a Discord account that's playing", false],
  ["a Discord account that isn't playing", true],
]) {
  test(`${viewer} ${
    marks ? "may have" : "isn't given"
  } automatic marks on a scratch move`, async ({ page }) => {
    await openAs(page, viewer, true, TAK_PLIES);
    await withBots(page);
    await dispatch(page, "ui/SET_UI", ["autoAnnotateTak", true]);
    await dispatch(page, "game/LAST");
    // An engine's solved road win, as saved results and live ones give it
    const mark = await page.evaluate(async () => {
      const { commit } = window.app.$store;
      const { tpsAfter } = window.app.$game.plies[7];
      commit("analysis/SET_BOT_POSITION", {
        botID: "tiltak",
        tps: tpsAfter,
        suggestions: [
          { ply: "e2", followingPlies: ["e1", "a2"], scoreText: "R2" },
        ],
      });
      return window.testTak.checkPlyForTak(window.app.$game, "e2");
    });
    expect(mark).toBe(marks ? "tinue" : false);

    const ptn = () => page.evaluate(() => window.app.$game.ptn);
    await dispatch(page, "game/INSERT_PLY", "e2");
    await page.waitForTimeout(1000);
    // No online game is marked as its moves are played
    expect(await ptn()).toMatch(/c4'\s+5\. e2(?!['"])/);

    // Nor, for a player, when the marking is asked for outright
    await page.evaluate(async () => {
      const { $game } = window.app;
      await window.testTak.annotatePlies($game, $game.plies.slice(-1));
    });
    expect(await ptn()).toMatch(
      marks ? /c4'\s+5\. e2'/ : /c4'\s+5\. e2(?!['"])/
    );
    if (!marks) {
      await page.evaluate(() => window.testTak.annotateGame(window.app.$game));
      expect(await ptn()).toMatch(/c4'\s+5\. e2(?!['"])/);
    }
  });
}

test("a player's scratch moves can be marked once the game ends", async ({
  page,
}) => {
  const id = await openAs(
    page,
    "a Discord account that's playing",
    true,
    TAK_PLIES
  );
  await withBots(page);
  await setTakbotPlies(id, [...TAK_PLIES, "e2"], {
    hasEnded: true,
    result: "abandoned",
  });
  await expect
    .poll(() => getter(page, "online/hasEnded"), { timeout: TIMEOUT })
    .toBe(true);
  await expect.poll(() => plies(page), { timeout: TIMEOUT }).toContain("e2");
  await page.evaluate(async () => {
    const { $game } = window.app;
    await window.testTak.annotatePlies($game, $game.plies.slice(-1));
  });
  expect(await page.evaluate(() => window.app.$game.ptn)).toMatch(/e2'/);
});

/* Downloads follow the same rule as the rest */

for (const [viewer, allowed] of [
  ["a guest", false],
  ["a Discord account that's playing", false],
  ["a Discord account that isn't playing", true],
]) {
  test(`${viewer} ${
    allowed ? "can" : "can't"
  } download a game without a scratchboard`, async ({ page }) => {
    await openAs(page, viewer, false);
    const name = await page.evaluate(() => window.app.$game.name);
    await page.evaluate(() => {
      window.downloaded = [];
      window.app.$store.subscribeAction(({ type, payload }) => {
        if (type === "ui/DOWNLOAD_FILES") {
          window.downloaded.push(...payload.map((file) => file.name));
        }
      });
    });
    const exportGames = (all) =>
      page.evaluate(async (all) => {
        const { dispatch, state } = window.app.$store;
        window.downloaded = [];
        await dispatch("ui/EXPORT_PTN", all ? [...state.game.list] : undefined);
        return window.downloaded;
      }, all);

    // As the current game
    expect((await exportGames(false)).includes(`${name}.ptn`)).toBe(allowed);

    // And as one of the others
    await dispatch(page, "game/ADD_GAME", {
      name: "Local",
      ptn: '[Size "5"]\n\n1. a1 e5',
    });
    const files = await exportGames(true);
    expect(files).toContain("Local.ptn");
    expect(files.includes(`${name}.ptn`)).toBe(allowed);

    // The dialog counts the same games
    const count = await page.evaluate(
      () => window.app.$store.state.game.list.length
    );
    await page.evaluate(() => {
      window.app.$router.push({ name: "download" });
    });
    await expect(page.locator(".q-dialog")).toContainText(
      `${allowed ? count : count - 1} Games`
    );
  });
}

test.describe("the sign-in line of a locked game", () => {
  const open = async (page, clientID) => {
    await page.addInitScript((id) => (window.discordClientID = id), clientID);
    await openTakbotGame(page, LOCKED);
    await showPanel(page);
  };

  test("leaves for Discord, to come back to this game", async ({ page }) => {
    const asked = [];
    // No content, so the page stays to be looked at
    await page.route("https://discord.com/oauth2/authorize**", (route) => {
      asked.push(new URL(route.request().url()));
      return route.fulfill({ status: 204 });
    });
    await open(page, "test-client-id");
    const route = await page.evaluate(() => window.app.$route.fullPath);
    await signInButton(page).click();
    await expect.poll(() => asked.length, { timeout: TIMEOUT }).toBe(1);
    expect(asked[0].searchParams.get("client_id")).toBe("test-client-id");
    expect(
      await page.evaluate(
        () => JSON.parse(sessionStorage.getItem("discordAuth")).returnTo
      )
    ).toBe(route);
  });

  test("warns a guest with private games before leaving", async ({ page }) => {
    let asked = 0;
    await page.route("https://discord.com/oauth2/authorize**", (route) => {
      asked++;
      return route.fulfill({ status: 204 });
    });
    await open(page, "test-client-id");
    await page.evaluate(() =>
      window.app.$store.commit("online/SET_PLAYER_GAME", {
        config: { id: "private", isPrivate: true },
      })
    );
    await signInButton(page).click();
    const dialog = page.locator(".q-dialog");
    await expect(dialog.locator(".q-btn").first()).toBeVisible();
    await page.waitForTimeout(500);
    expect(asked).toBe(0);
    await dialog
      .locator(".q-btn", { hasText: "Proceed and Abandon Games" })
      .click();
    await expect.poll(() => asked, { timeout: TIMEOUT }).toBe(1);
  });

  // Connecting Discord keeps a registered account, and so its games
  test("doesn't warn a registered account with private games", async ({
    page,
  }) => {
    let asked = 0;
    await page.route("https://discord.com/oauth2/authorize**", (route) => {
      asked++;
      return route.fulfill({ status: 204 });
    });
    await signInAccount(page);
    await open(page, "test-client-id");
    await page.evaluate(() =>
      window.app.$store.commit("online/SET_PLAYER_GAME", {
        config: { id: "private", isPrivate: true },
      })
    );
    await signInButton(page).click();
    await expect.poll(() => asked, { timeout: TIMEOUT }).toBe(1);
    await expect(page.locator(".q-dialog")).toHaveCount(0);
  });

  test("says when Discord can't be reached", async ({ page }) => {
    await open(page, "");
    await signInButton(page).click();
    await expect(page.locator(".q-notification.bg-negative")).toContainText(
      "Couldn't reach Discord"
    );
  });
});
