// @ts-check
// Online games that are open but not the current one: the game selector says how
// many moves were made since they were last on screen, and nothing else does
const { test, expect } = require("@playwright/test");
const {
  FIRESTORE,
  createAccount,
  deleteTakbotGame,
  seedTakbotGame,
  setTakbotPlies,
  signIn,
  openApp,
  takbotGameID,
  takbotPlayers,
} = require("./helpers");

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

/** Show a Discord game with much to say of it among the open games */
async function openWide(page) {
  const id = takbotGameID();
  // (this opening keeps the first moves off the edge)
  const plies = ["b2", "d4"];
  await seedTakbotGame(id, {
    plies,
    players: ["Its_Just_Boris_2", "Bartholomew_Gruppler"],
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
    `[PlayTakID "869820"]\n[Player1 "Its_Just_Boris_2"]\n[Player2 "Bartholomew_Gruppler"]\n[Rating1 "1500"]\n[Rating2 "1600"]\n[Size "6"]\n[Komi "2"]\n[Opening "no-edge swap"]\n[Clock "10:0 +10"]\n[Result "R-0"]\n\n1. a1 f6\n`
  );
}

for (const width of [320, 375]) {
  test(`the selector's rows fit a screen ${width}px wide`, async ({ page }) => {
    await openWide(page);
    await page.setViewportSize({ width, height: 700 });
    await page.locator(".game-selector .q-field__native").click();
    const rows = page.locator(".game-selector-option");
    await expect(rows).toHaveCount((await listedIDs(page)).length);
    const found = await rows.evaluateAll((els) =>
      els.map((el) => {
        // (a file without a date has no time)
        const time = (
          el.querySelector(".relative-time") || el
        ).getBoundingClientRect();
        const names = el.querySelector(".q-item__label").parentElement;
        const bounds = el.getBoundingClientRect();
        return {
          text: el.innerText.replace(/\s+/g, " "),
          height: Math.round(bounds.height),
          names: Math.round(names.getBoundingClientRect().width),
          // Past the row's edge, or over the button that closes the game
          overflow: Math.max(
            el.scrollWidth - el.clientWidth,
            ...[...names.closest(".q-item__section").querySelectorAll("*")].map(
              (part) =>
                Math.floor(part.getBoundingClientRect().right) -
                Math.ceil(
                  el.querySelector(".q-btn").getBoundingClientRect().left
                )
            )
          ),
          isTimeInside:
            time.bottom <= bounds.bottom && time.right <= bounds.right,
        };
      })
    );
    for (const row of found) {
      const message = JSON.stringify(row);
      // (the unnamed game's "6x6" needs less, and shares its line)
      if (row.text !== "6x6 6x6") {
        expect(row.names, message).toBeGreaterThanOrEqual(115);
      }
      expect(row.height, message).toBeLessThanOrEqual(160);
      expect(row.overflow, message).toBeLessThanOrEqual(0);
      expect(row.isTimeInside, message).toBe(true);
    }
    // The Discord game with a komi and an opening is among them
    expect(found.map(({ text }) => text).join(" | ")).toMatch(
      /Its_Just_Boris_2 .*ago.* 1 .*No-Edge.*5x5/
    );
  });
}

const optionRows = (page) => page.locator(".game-selector-option");

const field = (page) => page.locator(".game-selector .q-field__native");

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
  for (const text of ["alice", "1500", "bob", "1600", "10:0 +10", "6x6"]) {
    await expect(playtak).toContainText(text);
  }
  await expect(playtak).not.toContainText("PlayTak file");
  await expect(playtak.locator(".result")).toHaveText(/R\s*0/);
  await expect(playtak.locator(".relative-time")).toContainText("ago");
  await expect(playtak.locator(".q-btn")).toHaveCount(1);

  const local = rows.nth(1);
  await expect(local).toContainText("Our file");
  await expect(local).not.toContainText("alice");

  for (const [row, id, players] of [
    [rows.nth(2), a, [whiteA, blackA]],
    [rows.nth(3), b, [whiteB, blackB]],
  ]) {
    for (const player of players) {
      await expect(row).toContainText(player);
    }
    await expect(row, id).not.toContainText(" vs ");
    await expect(row).toContainText("5x5");
    await expect(row.locator(".relative-time")).toContainText("ago");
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

test("an online game's row has its icon in the title, and its badge on the board", async ({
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
  const icon = online.locator(".game-selector-source");
  await expect(icon).toHaveCount(1);
  await expect(online.locator(".q-badge")).toHaveText("1");
  await expect(local.locator(".game-selector-source, .q-badge")).toHaveCount(0);

  // A name too long for its line can still be read
  expect(
    await online
      .locator(".game-selector-player .ellipsis")
      .evaluateAll((els) => els.map((el) => el.title))
  ).toEqual(takbotPlayers(b));

  const sections = (row) => row.locator(".q-item__section");
  expect(await sections(online).count()).toBe(await sections(local).count());
  const box = (row, selector) => row.locator(selector).boundingBox();
  const [source, title, badge, board, localTitle] = await Promise.all([
    icon.boundingBox(),
    online.locator(".q-icon").nth(1).boundingBox(),
    box(online, ".q-badge"),
    box(online, ".game-thumbnail"),
    box(local, ".game-selector-title"),
  ]);
  // It starts where a local game's title does, level with the first line
  expect(Math.abs(source.x - localTitle.x)).toBeLessThan(2);
  expect(title.x).toBeGreaterThan(source.x + source.width);
  const middle = ({ y, height }) => y + height / 2;
  expect(Math.abs(middle(source) - middle(title))).toBeLessThan(3);
  // On the board's top right corner
  expect(badge.x).toBeLessThan(board.x + board.width);
  expect(badge.x + badge.width).toBeGreaterThan(board.x + board.width);
  expect(badge.y).toBeLessThan(board.y);
  expect(badge.y + badge.height).toBeGreaterThan(board.y);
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
