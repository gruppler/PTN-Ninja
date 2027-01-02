// @ts-check
// Online games that are open but not the current one: the game selector says how
// many moves were made since they were last on screen, and nothing else does
const { test, expect } = require("@playwright/test");
const {
  FIRESTORE,
  connectDiscord,
  createAccount,
  deleteTakbotGame,
  seedTakbotGame,
  setTakbotPlies,
  signIn,
  openApp,
  takbotGameID,
  takbotPlayers,
} = require("./helpers");
const { expectRowLayout } = require("../e2e/row-layout");

test.describe.configure({ timeout: 90000 });

const TIMEOUT = 15000;
const PLIES = ["a1", "e5", "c3"];
const NOTICE = "This game was ended in Discord";

const dispatch = (page, action, payload) =>
  page.evaluate(
    async ([action, payload]) => {
      await window.app.$store.dispatch(action, payload);
    },
    [action, payload]
  );

const waitForGame = (page, id) =>
  page.waitForFunction(
    (id) => {
      const store = window.app && window.app.$store;
      const current = store && store.state.online?.currentGame;
      return (
        current &&
        current.id === id &&
        current.game &&
        store.state.game.config.id === id
      );
    },
    id,
    { timeout: 30000 }
  );

/** Every ply of the game, those in branches marked */
const plies = (page) =>
  page.evaluate(() =>
    window.app.$game.plies
      .filter((ply) => ply && ply.text !== "--")
      .map((ply) => (ply.branch ? "~" : "") + ply.text)
  );

const expectPlies = (page, expected) =>
  expect.poll(() => plies(page), { timeout: TIMEOUT }).toEqual(expected);

const listedIDs = (page) =>
  page.evaluate(() =>
    window.app.$store.state.game.list.map(({ config }) => (config || {}).id)
  );

/** Each open game's badge, by its id, as the game selector's rows show them */
async function rowBadges(page) {
  const ids = await listedIDs(page);
  await page.locator(".game-selector .q-field__native").click();
  const rows = page.locator(".game-selector-option");
  await expect(rows).toHaveCount(ids.length);
  const badges = await rows.evaluateAll((els) =>
    els.map((el) => {
      const badge = el.querySelector(".q-badge");
      return badge && badge.textContent.trim();
    })
  );
  await page
    .locator(".q-header .q-toolbar")
    .first()
    .click({ force: true, position: { x: 2, y: 2 } });
  await expect(rows).toHaveCount(0);
  return Object.fromEntries(ids.map((id, i) => [id, badges[i]]));
}

/** The selector's own badge: how many games have something new */
const selectorBadge = (page) =>
  page.locator(".game-selector .q-field__append .q-badge");

const expectBadge = async (page, id, text) => {
  await expect(selectorBadge(page)).toHaveText("1", { timeout: TIMEOUT });
  await expect
    .poll(async () => (await rowBadges(page))[id], { timeout: TIMEOUT })
    .toBe(text);
};

/** The ids of the games followed in the background, and the current one's */
const followed = (page) =>
  page.evaluate(() =>
    Object.keys(window.app.$store.state.online.listeners)
      .filter((key) => /^(background|game):/.test(key))
      .map((key) => key.replace(/^background:.*:/, "background:"))
      .sort()
  );

const expectFollowed = (page, expected) =>
  expect
    .poll(() => followed(page), { timeout: TIMEOUT })
    .toEqual(expected.sort());

const select = async (page, id) =>
  dispatch(page, "game/SELECT_GAME", {
    index: (await listedIDs(page)).indexOf(id),
  });

/** Open two mirrored games signed out: `b` in the background, `a` current */
async function openTwo(page, config = {}, players = undefined) {
  const [a, b] = [takbotGameID(), takbotGameID()];
  await seedTakbotGame(b, { plies: PLIES, config, players });
  await seedTakbotGame(a, { plies: ["b1", "b5"] });
  await openApp(page);
  for (const [id, plies] of [
    [b, PLIES],
    [a, ["b1", "b5"]],
  ]) {
    await dispatch(page, "online/OPEN_GAME", { id });
    await waitForGame(page, id);
    await expectPlies(page, plies);
  }
  await expectFollowed(page, [`background:${b}`, `game:${a}`]);
  await expect(selectorBadge(page)).toHaveCount(0);
  return { a, b };
}

for (const [which, config] of [
  ["a", {}],
  ["a locked", { scratchboard: false }],
]) {
  test(`${which} background game counts its new moves until it's opened`, async ({
    page,
  }) => {
    const { a, b } = await openTwo(page, config);
    await setTakbotPlies(b, [...PLIES, "d4", "c4"]);
    await expectBadge(page, b, "2");
    expect((await rowBadges(page))[a]).toBeNull();

    // It's still there after a reload
    await page.waitForTimeout(500);
    await page.goto("/");
    await waitForGame(page, a);
    await expectBadge(page, b, "2");
    // And without the server
    await page.route(`${FIRESTORE}/**`, (route) => route.abort());
    await page.waitForTimeout(500);
    await page.goto("/");
    await expectBadge(page, b, "2");
    await page.unroute(`${FIRESTORE}/**`);
    await page.goto("/");
    await waitForGame(page, a);

    await select(page, b);
    await waitForGame(page, b);
    await expectPlies(page, [...PLIES, "d4", "c4"]);
    await expect(selectorBadge(page)).toHaveCount(0);
    expect(await rowBadges(page)).toMatchObject({ [a]: null, [b]: null });
    await expectFollowed(page, [`background:${a}`, `game:${b}`]);

    // The game on screen never gets one, nor does it have one when it's left
    await setTakbotPlies(b, [...PLIES, "d4", "c4", "b2"]);
    await expectPlies(page, [...PLIES, "d4", "c4", "b2"]);
    await expect(selectorBadge(page)).toHaveCount(0);
    await select(page, a);
    await waitForGame(page, a);
    await page.waitForTimeout(2000);
    await expect(selectorBadge(page)).toHaveCount(0);
    await page.goto("/");
    await waitForGame(page, a);
    await page.waitForTimeout(1500);
    await expect(selectorBadge(page)).toHaveCount(0);
  });
}

test("a takeback in a background game shows without any new moves", async ({
  page,
}) => {
  const { b } = await openTwo(page);
  // One move fewer
  await setTakbotPlies(b, PLIES.slice(0, 2));
  await expectBadge(page, b, "!");
  // Another in its place
  await setTakbotPlies(b, ["a1", "e5", "d4"], { tps: "x5/x5/x5/x5/1,x4 1 1" });
  await page.waitForTimeout(1000);
  await expectBadge(page, b, "!");
  await select(page, b);
  await expectPlies(page, ["a1", "e5", "d4"]);
  await expect(selectorBadge(page)).toHaveCount(0);
});

test("background games are followed only while they're open, 10 at most", async ({
  page,
}) => {
  const { a, b } = await openTwo(page);
  await dispatch(page, "game/REMOVE_GAME", (await listedIDs(page)).indexOf(b));
  await expectFollowed(page, [`game:${a}`]);

  const ids = Array.from({ length: 12 }, takbotGameID);
  for (const id of ids) {
    await seedTakbotGame(id, { plies: PLIES });
    await dispatch(page, "online/OPEN_GAME", { id });
    await waitForGame(page, id);
  }
  const current = ids.pop();
  await expectFollowed(page, [
    `game:${current}`,
    ...ids.slice(-10).map((id) => `background:${id}`),
  ]);

  // Signing in as someone else follows them anew, once each
  await signIn(page, await createAccount(uniqueName("Alice")));
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const { listeners, user } = window.app.$store.state.online;
          const keys = Object.keys(listeners).filter((key) =>
            key.startsWith("background:")
          );
          return [
            keys.length,
            keys.every((key) => key.startsWith(`background:${user.uid}:`)),
          ];
        }),
      { timeout: TIMEOUT }
    )
    .toEqual([10, true]);
});

let counter = 0;
const uniqueName = (prefix) =>
  `${prefix}${Date.now().toString(36)}${counter++}`;

test("nothing but the badge tells of a background game", async ({ page }) => {
  const notices = [];
  await page.exposeFunction("onNotice", (text) => notices.push(text));
  await page.addInitScript(() => {
    // Every notification and dialog
    new MutationObserver((mutations) =>
      mutations.forEach(({ addedNodes }) =>
        addedNodes.forEach((node) => {
          if (node.nodeType !== 1) return;
          for (const selector of [".q-notification", ".q-dialog"]) {
            if (node.matches(selector) || node.querySelector(selector)) {
              window.onNotice(`${selector} ${node.textContent}`);
            }
          }
        })
      )
    ).observe(document, { childList: true, subtree: true });
    window.Notification = function () {
      window.onNotice("browser notification");
    };
  });
  const { a, b } = await openTwo(page);
  const soundsAskedFor = () =>
    page.evaluate(() => {
      if (!window.testPlayer) {
        // The dev build names its modules by their paths
        window.webpackJsonp.push([
          ["background-spec"],
          {
            "background-spec": (module, exports, require) => {
              window.testPlayer = require("./src/sound/player.js").player;
            },
          },
          [["background-spec", "app", "vendor"]],
        ]);
      }
      return window.testPlayer.played;
    });
  // (moving through the current game does ask for one)
  await dispatch(page, "ui/SET_UI", ["soundNavigation", true]);
  const before = await soundsAskedFor();
  await dispatch(page, "game/PREV", { half: false, times: 1 });
  await dispatch(page, "game/NEXT", { half: false, times: 1 });
  await expect.poll(soundsAskedFor).toBeGreaterThan(before);
  await page.waitForTimeout(1500);
  const sounds = await soundsAskedFor();
  notices.length = 0;

  await setTakbotPlies(b, [...PLIES, "d4"]);
  await expect(selectorBadge(page)).toHaveText("1", { timeout: TIMEOUT });
  await setTakbotPlies(b, PLIES.slice(0, 2));
  await page.waitForTimeout(1000);
  await setTakbotPlies(b, PLIES, { hasEnded: true, result: "R-0" });
  await page.waitForTimeout(1500);
  await deleteTakbotGame(b);
  await page.waitForTimeout(2000);
  expect(notices).toEqual([]);
  expect(await soundsAskedFor()).toBe(sounds);
  await expectBadge(page, b, "!");
  expect((await listedIDs(page))[0]).toBe(a);
});

const optionRows = (page) => page.locator(".game-selector-option");

const field = (page) => page.locator(".game-selector .q-field__native");

/** Show a Discord game with much to say of it among the open games */
async function openWide(page) {
  const id = takbotGameID();
  // (this opening keeps the first moves off the edge)
  const plies = ["b2", "d4"];
  await seedTakbotGame(id, {
    plies,
    players: ["Its_Just_Boris_2", "Bartholomew_Gruppler_the_Third"],
    tags: { komi: 1, opening: "no-edge swap" },
  });
  await openApp(page);
  await dispatch(page, "online/OPEN_GAME", { id });
  await waitForGame(page, id);
  await expectPlies(page, plies);
  await importPTN(
    page,
    "PlayTak_game_between_two_very_long_names",
    `[Player1 "alice"]\n[Player2 "bob"]\n[Size "6"]\n[Komi "2"]\n[Opening "no-edge swap"]\n[Result "R-0"]\n\n1. a1 f6\n`
  );
  await importPTN(
    page,
    "A PlayTak file",
    `[PlayTakID "869820"]\n[Player1 "Its_Just_Boris_2"]\n[Player2 "Bartholomew_Gruppler_the_Third"]\n[Rating1 "1500"]\n[Rating2 "1600"]\n[Size "6"]\n[Komi "2"]\n[Opening "no-edge swap"]\n[Clock "10:0 +10"]\n[Result "R-0"]\n\n1. a1 f6\n`
  );
}

for (const width of [320, 375, 1280]) {
  test(`the selector's rows are two lines of one height at ${width}px`, async ({
    page,
  }) => {
    await openWide(page);
    await page.setViewportSize({ width, height: 700 });
    await field(page).click();
    const rows = optionRows(page);
    await expect(rows).toHaveCount((await listedIDs(page)).length);
    const found = await expectRowLayout(rows);
    expect(found.every(({ button }) => button)).toBe(true);
    // As tall as the list, which draws only those in view, takes them to be
    const itemSize = await page
      .locator(".game-selector .q-select")
      .evaluate((el) => {
        let vm = el.__vue__;
        while (vm && !vm.virtualScrollItemSize) vm = vm.$parent;
        return Number(vm.virtualScrollItemSize);
      });
    for (const { height, names } of found) {
      expect(height).toBe(itemSize);
      // Enough of a name to know it by
      expect(names.right - names.left).toBeGreaterThanOrEqual(115);
    }

    const [playtak, local, discord] = found;
    const players =
      "Its_Just_Boris_2 1500 vs Bartholomew_Gruppler_the_Third 1600";
    expect(playtak.names.text).toBe(players);
    expect(playtak.details.text).toBe("6x6 · komi 2 · 10:0 +10");
    expect(local.names.text).toBe("PlayTak_game_between_two_very_long_names");
    expect(local.details.text).toBe("6x6 · komi 2");
    expect(discord.names.text).toBe(
      "Its_Just_Boris_2 vs Bartholomew_Gruppler_the_Third"
    );
    expect(discord.details.text).toBe("5x5 · komi 1");
    expect(discord.timeText).toBe("now");
    for (const { names } of [playtak, local, discord]) {
      expect(names.isCut, names.text).toBe(width < 600);
    }
    // What one lacks doesn't move what the others have
    expect([playtak, local, discord].map(({ result }) => !!result)).toEqual([
      true,
      true,
      false,
    ]);
    expect(Math.abs(playtak.result.right - local.result.right)).toBeLessThan(1);
    expect(
      [playtak, local, discord].map(({ source }) => !!source.part)
    ).toEqual([true, false, true]);
  });
}

/** Close the game selector's list, or stop searching it */
async function closeSelector(page) {
  await page
    .locator(".q-header .q-toolbar")
    .first()
    .click({ force: true, position: { x: 2, y: 2 } });
  await expect(optionRows(page)).toHaveCount(0);
}

/** Add a game to the list as importing its PTN does */
const importPTN = (page, name, ptn) =>
  page.evaluate(
    async ([name, ptn]) => {
      const Game = window.app.$game.constructor;
      await window.app.$store.dispatch("game/ADD_GAMES", {
        games: [new Game({ name, ptn })],
      });
    },
    [name, ptn]
  );

test("the selector lists online games as their tables do, and local ones by name", async ({
  page,
}) => {
  const [whiteB, blackB] = ["Zebedee", "Quillon"];
  const { a, b } = await openTwo(page, {}, [whiteB, blackB]);
  const [whiteA, blackA] = takbotPlayers(a);
  await expect(field(page)).toHaveText(`${whiteA} vs ${blackA}`);

  const TAGS = `[Player1 "alice"]
[Player2 "bob"]
[Rating1 "1500"]
[Rating2 "1600"]
[Size "6"]
[Komi "2"]
[Clock "10:0 +10"]
[Date "2024.03.05"]
[Time "12:34:56"]
[Result "R-0"]`;
  await importPTN(page, "Our file", `${TAGS}\n\n1. a1 f6\n`);
  await expect(field(page)).toHaveText("Our file");
  await importPTN(
    page,
    "PlayTak file",
    `[PlayTakID "869820"]\n${TAGS}\n\n1. a1 f6\n`
  );
  await expect(field(page)).toHaveText("alice vs bob");

  const names = await page.evaluate(() =>
    window.app.$store.state.game.list.map(({ name }) => name)
  );
  await field(page).click();
  const rows = optionRows(page);
  await expect(rows).toHaveCount(names.length);

  const playtak = rows.nth(0);
  await expect(playtak.locator(".game-selector-title")).toHaveText(
    "alice 1500 vs bob 1600"
  );
  await expect(playtak.locator(".game-selector-details")).toHaveText(
    "6x6 · komi 2 · 10:0 +10"
  );
  await expect(playtak).not.toContainText("PlayTak file");
  await expect(playtak.locator(".result")).toHaveText(/R\s*0/);
  const time = playtak.locator(".relative-time");
  await expect(time).toHaveText(/^\d+y$/);
  await expect(time).toHaveAttribute("title", /Mar \d, 2024 \d+:\d\d[AP]M/);
  await expect(playtak.locator(".q-btn")).toHaveCount(1);

  const local = rows.nth(1);
  await expect(local.locator(".game-selector-title")).toHaveText("Our file");
  await expect(local.locator(".game-selector-details")).toHaveText(
    "6x6 · komi 2 · 10:0 +10"
  );
  await expect(local.locator(".result")).toHaveText(/R\s*0/);
  await expect(local).not.toContainText("alice");

  for (const [row, id, players] of [
    [rows.nth(2), a, [whiteA, blackA]],
    [rows.nth(3), b, [whiteB, blackB]],
  ]) {
    await expect(row.locator(".game-selector-title"), id).toHaveText(
      players.join(" vs ")
    );
    await expect(row.locator(".game-selector-details")).toHaveText("5x5");
    await expect(row.locator(".relative-time")).toHaveText("now");
    await expect(row.locator(".q-btn")).toHaveCount(1);
  }
  await closeSelector(page);

  // Found by a player or by file name; only online games show their players
  const search = async (query, expected) => {
    await page.locator(".game-selector .mdi-magnify").click();
    await page.locator(".game-selector input").fill(query);
    await expect(rows, query).toHaveCount(expected.length);
    for (const [i, text] of expected.entries()) {
      await expect(rows.nth(i), query).toContainText(text);
    }
    await page.locator(".game-selector input").fill("");
    await closeSelector(page);
  };
  await search("alice", ["alice"]);
  await search(blackB, [blackB]);
  await search("PlayTak file", ["alice"]);
  await search("Our file", ["Our file"]);
});

test("an online game's row ends with its source, and has its badge on the board", async ({
  page,
}) => {
  const { b } = await openTwo(page);
  await importPTN(page, "Our file", `[Size "6"]\n\n1. a1 f6\n`);
  await setTakbotPlies(b, [...PLIES, "d4"]);
  await expect(selectorBadge(page)).toHaveText("1", { timeout: TIMEOUT });
  await field(page).click();
  const rows = optionRows(page);
  const local = rows.filter({ hasText: "Our file" });
  const online = rows.filter({ hasText: takbotPlayers(b)[0] });
  const source = ".game-selector-source .q-icon";
  await expect(online.locator(source)).toHaveCount(1);
  expect(await online.locator(source).evaluate((el) => el.__vue__.name)).toBe(
    "discord"
  );
  await expect(online.locator(".q-badge")).toHaveText("1");
  await expect(local.locator(`${source}, .q-badge`)).toHaveCount(0);

  await expectRowLayout(rows);
  const [[{ badge, board, names }], [{ names: localNames }]] =
    await Promise.all([expectRowLayout(online), expectRowLayout(local)]);
  expect(Math.abs(names.left - localNames.left)).toBeLessThan(1);
  expect(Math.round(board.right - board.left)).toBe(44);
  // On the board's top right corner
  expect(badge.left).toBeLessThan(board.right);
  expect(badge.right).toBeGreaterThan(board.right);
  expect(badge.top).toBeLessThan(board.top);
  expect(badge.bottom).toBeGreaterThan(board.top);
});

test("a game with new moves says when the last was made", async ({ page }) => {
  const [a, b] = [takbotGameID(), takbotGameID()];
  const updatedAt = new Date(Date.now() - 3.5 * 36e5);
  await seedTakbotGame(b, { plies: PLIES, updatedAt });
  await seedTakbotGame(a, { plies: PLIES });
  await openApp(page);
  for (const id of [b, a]) {
    await dispatch(page, "online/OPEN_GAME", { id });
    await waitForGame(page, id);
    await expectPlies(page, PLIES);
  }
  const time = optionRows(page)
    .filter({ hasText: takbotPlayers(b)[0] })
    .locator(".relative-time");
  await field(page).click();
  await expect(time).toHaveText("3h");
  await closeSelector(page);

  await setTakbotPlies(b, [...PLIES, "d4"]);
  await expect(selectorBadge(page)).toHaveText("1", { timeout: TIMEOUT });
  await field(page).click();
  await expect(time).toHaveText("now");
});

test("my own games show my opponent, in their color", async ({ page }) => {
  const me = `${Date.now()}`;
  await signIn(page, await createAccount(uniqueName("Me")));
  await connectDiscord(page, me);
  const games = [
    // Who plays, and the row's first line and dot
    [[me, "1"], ["Myself", "Boris"], "Boris 1720", "Player 2"],
    [["1", me], ["Boris", "Myself"], "Boris 1850", "Player 1"],
    [["1", "2"], ["Ann", "Bea"], "Ann 1850 vs Bea 1720", null],
    [[me, me], ["Myself", "Myself"], "Myself 1850 vs Myself 1720", null],
  ];
  const ids = [];
  for (const [discordIds, players] of games) {
    const id = takbotGameID();
    ids.push(id);
    await seedTakbotGame(id, {
      plies: PLIES,
      players,
      config: { discordIds },
      tags: { rating1: 1850, rating2: 1720 },
    });
    await dispatch(page, "online/OPEN_GAME", { id });
    await waitForGame(page, id);
    await expectPlies(page, PLIES);
  }
  const listed = await listedIDs(page);
  await field(page).click();
  const found = await expectRowLayout(optionRows(page));
  for (const [i, [, , text, dot]] of games.entries()) {
    const row = found[listed.indexOf(ids[i])];
    expect(row.names.text).toBe(text);
    expect(row.dot).toBe(dot);
    expect(row.source.part).not.toBeNull();
  }
  // The dot is the theme's color for that player
  const colors = await optionRows(page)
    .locator(".game-selector-dot")
    .evaluateAll((els) =>
      els.map((el) => getComputedStyle(el).backgroundColor)
    );
  const themed = await page.evaluate(() =>
    ["player1", "player2"].map((name) => {
      const el = document.body.appendChild(document.createElement("i"));
      el.style.color = `var(--q-color-${name})`;
      const { color } = getComputedStyle(el);
      el.remove();
      return color;
    })
  );
  // (the game opened last is first)
  expect(colors).toEqual(themed);
});

test("closing a game found by a search closes that game", async ({ page }) => {
  const { a, b } = await openTwo(page, {}, ["Zebedee", "Quillon"]);
  await page.locator(".game-selector .mdi-magnify").click();
  await page.locator(".game-selector input").fill("quillon");
  const rows = optionRows(page);
  await expect(rows).toHaveCount(1);
  await rows.locator(".q-btn").click();
  await expect.poll(() => listedIDs(page)).not.toContain(b);
  await expect(rows).toHaveCount(0);
  expect(await listedIDs(page)).toContain(a);
});

/** The contrast ratio of an element's text with its background */
const contrast = (locator) =>
  locator.evaluate((el) => {
    const { color, backgroundColor } = getComputedStyle(el);
    const [a, b] = [color, backgroundColor].map((value) => {
      const [red, green, blue] = value
        .match(/[\d.]+/g)
        .slice(0, 3)
        .map((part) => {
          const c = part / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    });
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });

test("the badges' text can be read on dark and light primary colours", async ({
  page,
}) => {
  const { b } = await openTwo(page);
  await deleteTakbotGame(b);
  await expectBadge(page, b, "!");
  const themes = await page.evaluate(() => {
    const { getters } = window.app.$store;
    const isDark = (id) => getters["ui/theme"](id).primaryDark;
    const light = getters["ui/themes"].find(({ id }) => !isDark(id));
    return [
      { id: "backlit", isDark: isDark("backlit") },
      { id: light.id, isDark: isDark(light.id) },
    ];
  });
  expect(themes.map(({ isDark }) => isDark)).toEqual([true, false]);
  for (const { id } of themes) {
    await page.evaluate(
      (id) => window.app.$store.dispatch("ui/SET_UI", ["themeID", id]),
      id
    );
    await expect
      .poll(() => page.evaluate(() => window.app.$store.state.ui.theme.id))
      .toBe(id);
    await expect
      .poll(() => contrast(selectorBadge(page)), { message: `field, ${id}` })
      .toBeGreaterThan(4.5);
    await page.locator(".game-selector .q-field__native").click();
    const badge = page.locator(".game-selector-option .q-badge");
    await expect
      .poll(() => contrast(badge), { message: `row, ${id}` })
      .toBeGreaterThan(4.5);
    await page
      .locator(".q-header .q-toolbar")
      .first()
      .click({ force: true, position: { x: 2, y: 2 } });
    await expect(badge).toHaveCount(0);
  }
});

test("a background game ended in Discord has a badge, and its notice once it's opened", async ({
  page,
}) => {
  const { b } = await openTwo(page);
  await deleteTakbotGame(b);
  await expectBadge(page, b, "!");
  const notice = page.locator(".q-notification", { hasText: NOTICE });
  await expect(notice).toHaveCount(0);
  await select(page, b);
  await expect(notice).toHaveCount(1, { timeout: TIMEOUT });
  await expectPlies(page, PLIES);
  await expect(selectorBadge(page)).toHaveCount(0);
  expect(
    await page.evaluate(() => window.app.$store.state.game.config.unseen)
  ).toBeUndefined();
});
