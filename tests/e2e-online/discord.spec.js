// @ts-check
/**
 * What the store knows of the signed-in person's Discord account, from the
 * claims and the sign-in provider of their token, and the trip to Discord and
 * back that links one.
 */
const { test, expect } = require("@playwright/test");
const {
  AUTH,
  PROJECT,
  createAccount,
  createDiscordAccount,
  customToken,
  deleteTakbotGame,
  openApp,
  seedTakbotGame,
  setDiscord,
  setTakbotPlies,
  signIn,
  signInWithToken,
  takbotGameID,
  takbotPlayers,
} = require("./helpers");
const { expectRowLayout } = require("../e2e/row-layout");

test.describe.configure({ timeout: 60000 });

const TIMEOUT = 15000;
const CLIENT_ID = "test-client-id";

// Whatever the dev server was built with. Only a dev build reads this.
test.beforeEach(({ page }) =>
  page.addInitScript((id) => (window.discordClientID = id), CLIENT_ID)
);

let counter = 0;
const unique = () => `${Date.now()}${counter++}`;
const discordAccount = () => ({ id: unique(), name: `Discord ${unique()} é` });

const getUser = (page) =>
  page.evaluate(() => window.app.$store.state.online.user);

const refreshUser = (page) =>
  page.evaluate(() => window.app.$store.dispatch("online/REFRESH_USER"));

/** Wait until the app knows who's signed in, if anyone */
const waitForUser = (page) =>
  page.waitForFunction(
    () => window.app?.$store?.state.online?.initialized,
    null,
    { timeout: 30000 }
  );

async function signInRegistered(page) {
  const account = await createAccount(`Disc${unique()}`);
  await signIn(page, account);
  return account;
}

/** Sign in to a new account made with Discord, and return its uid */
async function signInWithDiscord(page, discord) {
  await openApp(page);
  const uid = await createDiscordAccount(discord);
  await signInWithToken(page, customToken(uid));
  return uid;
}

test("a registered account has a password", async ({ page }) => {
  const { uid, email } = await signInRegistered(page);
  expect(await getUser(page)).toMatchObject({
    uid,
    email,
    discordId: null,
    discordName: null,
    hasPassword: true,
  });
});

test("refreshing the user reads a newly linked Discord account", async ({
  page,
}) => {
  const { uid } = await signInRegistered(page);
  const discord = discordAccount();
  await setDiscord(uid, discord);
  await refreshUser(page);
  expect(await getUser(page)).toMatchObject({
    uid,
    discordId: discord.id,
    discordName: discord.name,
    hasPassword: true,
  });
});

test("an account made with Discord is known by it, after a reload too", async ({
  page,
}) => {
  const discord = discordAccount();
  const uid = await signInWithDiscord(page, discord);
  const expected = {
    uid,
    discordId: discord.id,
    discordName: discord.name,
    hasPassword: false,
  };
  expect(await getUser(page)).toMatchObject(expected);

  await page.reload();
  await waitForUser(page);
  expect(await getUser(page)).toMatchObject(expected);
});

test("an account that gains a password is known to have one", async ({
  page,
}) => {
  await signInWithDiscord(page, discordAccount());
  await page.evaluate(
    (email) =>
      window.app.$store.dispatch("online/UPDATE_ACCOUNT", {
        email,
        password: "password123",
      }),
    `discord-${unique()}@example.com`
  );
  expect(await getUser(page)).toMatchObject({ hasPassword: true });
});

// Offline, a token more than an hour old can't be renewed
test("the user is known from a stored token that can't be renewed", async ({
  page,
}) => {
  const discord = discordAccount();
  const uid = await signInWithDiscord(page, discord);

  await page.route(`${AUTH}/securetoken.googleapis.com/**`, (route) =>
    route.abort()
  );
  // Expire the stored token
  await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open("firebaseLocalStorageDb");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const transaction = open.result.transaction(
            "firebaseLocalStorage",
            "readwrite"
          );
          const store = transaction.objectStore("firebaseLocalStorage");
          store.getAll().onsuccess = ({ target }) => {
            for (const entry of target.result) {
              entry.value.stsTokenManager.expirationTime = 1;
              store.put(entry);
            }
          };
          transaction.oncomplete = () => resolve();
          transaction.onerror = () => reject(transaction.error);
        };
      })
  );

  await page.reload();
  await waitForUser(page);
  expect(await getUser(page)).toMatchObject({
    uid,
    discordId: discord.id,
    discordName: discord.name,
  });
});

/** Open a takBot game between these Discord accounts and report the seats */
async function seats(page, discordIds) {
  const id = takbotGameID();
  await seedTakbotGame(id, { config: { discordIds } });
  await page.evaluate(
    (id) => window.app.$store.dispatch("online/OPEN_GAME", { id }),
    id
  );
  await page.waitForFunction(
    (id) => {
      const { currentGame } = window.app.$store.state.online;
      return currentGame?.id === id && currentGame.game;
    },
    id,
    { timeout: TIMEOUT }
  );
  return page.evaluate(() => {
    const { getters } = window.app.$store;
    return {
      discordSeat: getters["online/discordSeat"],
      mySeat: getters["online/mySeat"],
    };
  });
}

test("a Discord account is seated in its takBot games", async ({ page }) => {
  const { uid } = await signInRegistered(page);
  await setDiscord(uid, { id: "42", name: "Answer" });
  await refreshUser(page);
  expect(await seats(page, ["1", "42"])).toEqual({ discordSeat: 2, mySeat: 2 });
  // A game against oneself: White is to move
  expect(await seats(page, ["42", "42"])).toEqual({
    discordSeat: 1,
    mySeat: 1,
  });
  expect(await seats(page, ["1", "2"])).toEqual({ discordSeat: 0, mySeat: 0 });
});

test("signed out, there is no Discord seat", async ({ page }) => {
  await openApp(page);
  expect(await seats(page, ["1", "42"])).toEqual({ discordSeat: 0, mySeat: 0 });
  // Nor in a game whose players have no Discord ids
  expect(await seats(page, [null, null])).toEqual({
    discordSeat: 0,
    mySeat: 0,
  });
});

/* My Discord games in the game lists */

/** Seed takBot games between these Discord accounts, deleted after the test */
const seeded = [];
async function seedGameOf(discordIds, options = {}) {
  const id = takbotGameID();
  seeded.push(id);
  await seedTakbotGame(id, { ...options, config: { discordIds } });
  return id;
}

test.afterEach(async () => {
  await Promise.all(seeded.splice(0).map(deleteTakbotGame));
});

/** Open the online games dialog, on the tab `filter` if given */
async function openList(page, filter) {
  await page.evaluate((filter) => {
    window.app.$router.push({ name: "load-online", params: { filter } });
  }, filter);
  await expect(page.locator(".game-table")).toBeVisible();
}

const selectTab = (page, label) =>
  page.locator(".game-list-tabs .q-btn", { hasText: label }).click();

/** The games in the table, in order */
const rows = (page) =>
  page.evaluate(() => {
    // Until it first updates, the element answers with GameTable itself,
    // whose q-table is its child
    const vm = document.querySelector(".game-table").__vue__;
    return (vm.data ? vm : vm.$children[0]).data.map((game) => ({
      id: game.config.id,
      tps: game.state.tps,
    }));
  });

const expectRows = (page, ids) =>
  expect
    .poll(async () => (await rows(page)).map(({ id }) => id), {
      timeout: TIMEOUT,
    })
    .toEqual(ids);

test("Mine lists the Discord games you play in, ongoing first", async ({
  page,
}) => {
  const { uid } = await signInRegistered(page);
  const me = discordAccount().id;
  await setDiscord(uid, { id: me, name: "Me" });
  await refreshUser(page);

  // The ended game is the newer of the two
  const ongoing = await seedGameOf([me, "1"], { plies: ["a1"] });
  const ended = await seedGameOf(["1", me], {
    plies: ["a1"],
    hasEnded: true,
    result: "R-0",
  });
  await seedGameOf(["1", "2"]);

  // Having games there makes Mine the first tab shown
  await openList(page);
  await expect
    .poll(() => page.evaluate(() => window.app.$route.params.filter), {
      timeout: TIMEOUT,
    })
    .toBe("mine");
  await expectRows(page, [ongoing, ended]);

  // Each says which seat is mine, by my Discord account
  const roles = () =>
    page.evaluate(() => {
      const table = document.querySelector(".game-table").__vue__;
      const role = table.columns.find(({ name }) => name === "role");
      return table.data.map((game) => role.field(game).label);
    });
  await expect
    .poll(roles, { timeout: TIMEOUT })
    .toEqual(["Player 1", "Player 2"]);
  // A move made in Discord shows without reopening the list
  const tps = "x5/x5/x5/x5/1,x4 2 1";
  await setTakbotPlies(ongoing, ["a1", "e5"], { tps });
  await expect
    .poll(async () => (await rows(page))[0].tps, { timeout: TIMEOUT })
    .toBe(tps);
  await expectRows(page, [ongoing, ended]);

  // (my own name isn't said, only my opponent's)
  await page
    .locator(".game-table tbody tr", { hasText: takbotPlayers(ongoing)[1] })
    .click();
  await page.waitForFunction(
    (id) => window.app.$store.state.game.config.id === id,
    ongoing,
    { timeout: 30000 }
  );
  await expect(page.locator(".game-table")).toBeHidden();
});

for (const width of [320, 375, 1280]) {
  test(`the Discord list's rows are two lines of one height at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 700 });
    const { uid } = await signInRegistered(page);
    const me = discordAccount().id;
    await setDiscord(uid, { id: me, name: "Me" });
    await refreshUser(page);
    const long = "Bartholomew_Gruppler_the_Third_of_That_Name";
    const mine = await seedGameOf([me, "1"], {
      players: ["Myself", long],
      tags: { komi: 2, opening: "no-edge swap" },
    });
    const ended = await seedGameOf(["1", me], {
      players: ["Boris", "Myself"],
      hasEnded: true,
      result: "R-0",
    });
    const both = await seedGameOf([me, me], { players: ["Myself", "Myself"] });
    const watched = await seedGameOf(["1", "2"], { players: ["Ann", long] });

    await openList(page, "mine");
    await expectRows(page, [both, mine, ended]);
    // Past the opening transition
    await page.waitForTimeout(600);
    const list = page.locator(".game-table tbody tr");
    const found = await expectRowLayout(list);
    expect(
      found.map(({ names, details, dot }) => [names.text, details.text, dot])
    ).toEqual([
      ["Myself vs Myself", "5x5", null],
      [long, "5x5 · komi 2", "Player 2"],
      ["Boris", "5x5", "Player 1"],
    ]);
    expect(found.map(({ result }) => !!result)).toEqual([false, false, true]);
    for (const { board, source, timeText } of found) {
      expect(board).not.toBeNull();
      expect(source.part).not.toBeNull();
      expect(timeText).toBe("now");
    }
    await expect(list.locator(".q-btn")).toHaveCount(0);

    await selectTab(page, "Ongoing");
    const row = list.filter({ hasText: `Ann vs ${long}` });
    await expect(row, watched).toHaveCount(1);
    const [{ dot }] = await expectRowLayout(row);
    expect(dot).toBeNull();
    await expectRowLayout(list);
  });
}

const tabs = (page) => page.locator(".game-list-tabs .q-btn");

test("the Online tab lists Discord games, mine first when I'm connected", async ({
  page,
}) => {
  const me = discordAccount().id;
  const mine = await seedGameOf([me, "1"]);
  await openApp(page);
  const openOnline = async () => {
    await page.evaluate(() => {
      window.app.$router.push("/add/online").catch(() => {});
    });
    await expect(page.locator(".add-game .game-table")).toBeVisible();
  };

  await openOnline();
  await expect(tabs(page)).toHaveText(["Open", "Ongoing", "Recent"]);
  await expect(tabs(page).nth(1)).toHaveClass(/bg-primary/);
  await expect
    .poll(async () => (await rows(page)).map(({ id }) => id), {
      timeout: TIMEOUT,
    })
    .toContain(mine);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.locator(".add-game")).toHaveCount(0);

  const { uid } = await signInRegistered(page);
  await setDiscord(uid, { id: me, name: "Me" });
  await refreshUser(page);
  await openOnline();
  await expect(tabs(page)).toHaveText(["Mine", "Open", "Ongoing", "Recent"]);
  await expect(tabs(page).first()).toHaveClass(/bg-primary/, {
    timeout: TIMEOUT,
  });
  await expectRows(page, [mine]);
});

for (const [who, enter] of [
  ["signed out", openApp],
  ["an account without Discord", signInRegistered],
]) {
  test(`${who}, the Discord list opens on Ongoing and has no Mine`, async ({
    page,
  }) => {
    await enter(page);
    const id = await seedGameOf([discordAccount().id, "1"]);
    await openList(page);
    await expect(tabs(page)).toHaveCount(3);
    await expect(tabs(page).filter({ hasText: "Mine" })).toHaveCount(0);
    await expect
      .poll(() => page.evaluate(() => window.app.$route.params.filter), {
        timeout: TIMEOUT,
      })
      .toBe("ongoing");
    await expect
      .poll(async () => (await rows(page)).map((row) => row.id), {
        timeout: TIMEOUT,
      })
      .toContain(id);

    // Nor by the address of Mine
    await page.evaluate(() => {
      window.app.$router.push("/");
    });
    await expect(page.locator(".game-table")).toBeHidden();
    await openList(page, "mine");
    await expect(tabs(page)).toHaveCount(3);
    await expect
      .poll(async () => (await rows(page)).map((row) => row.id), {
        timeout: TIMEOUT,
      })
      .toContain(id);
  });
}

/* Signed out, as far as anyone can tell */

/** Open a takBot game between two others by its link */
async function openGameOf(page, config) {
  const id = takbotGameID();
  seeded.push(id);
  await seedTakbotGame(id, {
    plies: ["a1", "e5"],
    config: { discordIds: ["1", "2"], ...config },
    discord: { guildId: "1", channelId: "2", exists: true },
  });
  await openApp(page);
  await page.goto(`/g/${id}`);
  await page.waitForFunction(
    (id) => {
      const store = window.app?.$store;
      return (
        store?.state.online?.currentGame?.game &&
        store.state.game.config.id === id
      );
    },
    id,
    { timeout: 30000 }
  );
  return id;
}

const getter = (page, name) =>
  page.evaluate((name) => window.app.$store.getters[name], name);

const openPanel = (page, tab) =>
  page.evaluate(async (tab) => {
    const { $store } = window.app;
    await $store.dispatch("ui/SET_UI", ["showText", true]);
    await $store.dispatch("ui/SET_UI", ["textTab", tab]);
  }, tab);

test("signed out, a spectator of a Discord game sees analysis", async ({
  page,
}) => {
  await openGameOf(page, { scratchboard: true });
  expect(await getter(page, "online/isKnown")).toBe(true);
  expect(await getter(page, "online/isSignedIn")).toBe(false);
  expect(await getter(page, "game/hidesAnalysis")).toBe(false);
  // But not before that's known: they may turn out to be a player
  const isHidden = await page.evaluate(() => {
    const { getters, state } = window.app.$store;
    state.online.initialized = false;
    const isHidden = getters["game/hidesAnalysis"];
    state.online.initialized = true;
    return isHidden;
  });
  expect(isHidden).toBe(true);
});

test("signed out, a locked game offers Sign in with Discord", async ({
  page,
}) => {
  await openGameOf(page, { scratchboard: false });
  expect(await getter(page, "online/isSignedIn")).toBe(false);
  await openPanel(page, "notes");
  const panel = page.locator("#right-drawer");
  await expect(panel).toContainText("Sign in with Discord to analyze");
  await expect(
    panel.getByRole("button", { name: "Sign in with Discord" })
  ).toHaveCount(1);
});

test("signed out, the chat shows its sign-in line", async ({ page }) => {
  await openGameOf(page, { scratchboard: true });
  expect(await getter(page, "online/isSignedIn")).toBe(false);
  await openPanel(page, "chat");
  const chat = page.locator('[data-test="discord-chat"]');
  await expect(chat).toContainText("Sign in with Discord to chat.");
  await expect(
    chat.getByRole("button", { name: "Sign in with Discord" })
  ).toHaveCount(1);
});

test("the game lists are listened to only while they're shown", async ({
  page,
}) => {
  const { uid } = await signInRegistered(page);
  const me = discordAccount().id;
  await setDiscord(uid, { id: me, name: "Me" });
  await refreshUser(page);
  const id = await seedGameOf([me, "1"]);
  const listening = () =>
    page.evaluate(() =>
      Object.keys(window.app.$store.state.online.listeners)
        .filter((key) => /^(publicGames|myGames)\//.test(key))
        .sort()
    );
  const all = ["myGames/discord", "publicGames/ongoing", "publicGames/recent"];
  const tab = (name) => page.locator(".add-game").getByRole("tab", { name });

  await openList(page, "mine");
  await expectRows(page, [id]);
  expect(await listening()).toEqual(all);

  await tab("Local").click();
  await expect(page.locator(".game-table")).toHaveCount(0);
  expect(await listening()).toEqual([]);
  // Nor does news of the account start them
  await refreshUser(page);
  await clearDiscord(uid);
  await refreshUser(page);
  await setDiscord(uid, { id: me, name: "Me" });
  await refreshUser(page);
  expect(await listening()).toEqual([]);

  // Shown again, what came meanwhile is there
  const later = await seedGameOf(["1", me]);
  await tab("Online").click();
  await expectRows(page, [later, id]);
  expect(await listening()).toEqual(all);

  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.locator(".add-game")).toHaveCount(0);
  expect(await listening()).toEqual([]);
});

test("connecting Discord lists its games, and disconnecting removes them", async ({
  page,
}) => {
  const { uid } = await signInRegistered(page);
  const me = discordAccount().id;
  const id = await seedGameOf([me, "1"]);
  const listed = () =>
    page.evaluate(() =>
      Object.keys(window.app.$store.state.online.gamesMineDiscord)
    );
  await openList(page);
  await expect(tabs(page)).toHaveCount(3);

  await setDiscord(uid, { id: me, name: "Me" });
  await refreshUser(page);
  await selectTab(page, "Mine");
  await expectRows(page, [id]);

  // Mine goes, and the list with it is Ongoing
  await clearDiscord(uid);
  await refreshUser(page);
  await expect(tabs(page)).toHaveCount(3);
  await expect(tabs(page).filter({ hasText: "Mine" })).toHaveCount(0);
  await expect(tabs(page).nth(1)).toHaveClass(/bg-primary/);
  expect(await listed()).toEqual([]);
  // Nothing is listening any more
  await setTakbotPlies(id, ["a1"]);
  await page.waitForTimeout(1500);
  expect(await listed()).toEqual([]);
});

test("the game lists last until someone else signs in", async ({ page }) => {
  const { uid } = await signInRegistered(page);
  const me = discordAccount().id;
  await setDiscord(uid, { id: me, name: "Me" });
  await refreshUser(page);
  const id = await seedGameOf([me, "1"]);
  const loaded = () =>
    page.evaluate(() =>
      Object.keys(window.app.$store.state.online.gamesMineDiscord)
    );
  await openList(page, "mine");
  await expectRows(page, [id]);
  await refreshUser(page);
  expect(await loaded()).toEqual([id]);

  await signInRegistered(page);
  expect(await loaded()).toEqual([]);
});

test("reopening a Discord list drops games that left it while it was closed", async ({
  page,
}) => {
  const { uid } = await signInRegistered(page);
  const me = discordAccount().id;
  await setDiscord(uid, { id: me, name: "Me" });
  await refreshUser(page);
  const kept = await seedGameOf([me, "1"]);
  const left = await seedGameOf([me, "1"]);
  const listed = async () => (await rows(page)).map(({ id }) => id);
  const close = async () => {
    await page.evaluate(() => {
      window.app.$router.push({ path: "/" });
    });
    await expect(page.locator(".game-table")).toBeHidden();
  };

  for (const filter of ["mine", "ongoing"]) {
    await openList(page, filter);
    await expect.poll(listed, { timeout: TIMEOUT }).toContain(left);
    await close();
  }

  // Meanwhile one ends, and is no longer one of my games
  await setTakbotPlies(left, [], {
    hasEnded: true,
    result: "1-0",
    config: { discordIds: ["1", "2"] },
  });

  for (const filter of ["mine", "ongoing"]) {
    await openList(page, filter);
    await expect.poll(listed, { timeout: TIMEOUT }).toContain(kept);
    await expect.poll(listed, { timeout: TIMEOUT }).not.toContain(left);
    await close();
  }
});

test("an empty Discord list says so inside the list, once it has loaded", async ({
  page,
}) => {
  const id = takbotGameID();
  await seedTakbotGame(id);
  try {
    await signInWithDiscord(page, discordAccount());
    const message = page
      .locator(".game-table")
      .getByText("Unable to find any games");
    // Firestore's answers held back
    let release;
    const isReleased = new Promise((resolve) => (release = resolve));
    await page.route("http://localhost:4989/**", async (route) => {
      await isReleased;
      await route.continue();
    });
    await openList(page, "mine");
    await page.waitForTimeout(1500);
    await expect(message).toHaveCount(0);
    release();
    await expect(message).toBeVisible({ timeout: TIMEOUT });
    await page.locator(".game-list-view").click();
    await expect(message).toBeVisible();

    await selectTab(page, "Ongoing");
    await expect(
      page.locator(".game-table tbody tr", { hasText: takbotPlayers(id)[0] })
    ).toBeVisible({ timeout: TIMEOUT });
    await expect(message).toHaveCount(0);
  } finally {
    await deleteTakbotGame(id);
  }
});

test("a Discord list that can't be loaded isn't said to be empty, until it's known to be", async ({
  page,
}) => {
  await signInWithDiscord(page, discordAccount());
  const message = page
    .locator(".game-table")
    .getByText("Unable to find any games");
  await page.route("http://localhost:4989/**", (route) => route.abort());
  await openList(page, "mine");
  // Firestore gives up on the server, and answers from its cache
  const answers = await page.evaluate(async () => {
    const answers = [];
    const stop = window.db
      .collection("gamesPublic")
      .where("config.discordIds", "array-contains", "nobody")
      .limit(1)
      .onSnapshot((snapshot) =>
        answers.push([snapshot.empty, snapshot.metadata.fromCache])
      );
    for (let i = 0; i < 300 && !answers.length; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    stop();
    return answers;
  });
  expect(answers).toEqual([[true, true]]);
  await page.waitForTimeout(1000);
  await expect(message).toHaveCount(0);

  // The server's own answer is as empty, and is believed
  await page.unroute("http://localhost:4989/**");
  await page.evaluate(async () => {
    await window.db.disableNetwork();
    await window.db.enableNetwork();
  });
  await expect(message).toBeVisible({ timeout: 30000 });
});

test("a list with nothing cached shows the progress bar offline, whatever another has", async ({
  page,
}) => {
  const id = takbotGameID();
  await seedTakbotGame(id);
  try {
    await signInWithDiscord(page, discordAccount());
    const progress = page.locator(".game-list-progress");
    // The game on screen is all that's cached
    await page.goto(`/g/${id}`);
    await page.waitForFunction(
      (id) => window.app?.$store.state.online.currentGame?.game && id,
      id,
      { timeout: TIMEOUT }
    );
    // Offline, Firestore answers from its cache at once
    await page.evaluate(() => window.db.disableNetwork());
    await openList(page, "mine");
    // Ongoing has the cached game to show, and Mine is still waited for
    await page.waitForTimeout(1500);
    await expect(progress).toBeVisible();
    await selectTab(page, "Ongoing");
    await expect(
      page.locator(".game-table tbody tr", { hasText: takbotPlayers(id)[0] })
    ).toBeVisible();
    await expect(progress).toBeHidden();
    await selectTab(page, "Mine");
    await expect(progress).toBeVisible();

    await page.evaluate(() => window.db.enableNetwork());
    await expect(progress).toBeHidden({ timeout: 30000 });
  } finally {
    await deleteTakbotGame(id);
  }
});

/* The trip to Discord and back. Discord and the callables are stood in for. */

const EXPIRED = "Discord sign-in expired. Please try again.";

/**
 * Answer Discord's authorize page with its redirect back, and record what it
 * was asked. With `error`, Discord sends that back instead of a code.
 */
async function interceptDiscord(page, { error } = {}) {
  const discord = { asked: [], returned: [], code: `code${unique()}` };
  await page.route("https://discord.com/oauth2/authorize**", (route) => {
    const url = new URL(route.request().url());
    discord.asked.push(url);
    const back = new URL(url.searchParams.get("redirect_uri"));
    if (error) {
      back.searchParams.set("error", error);
    } else {
      back.searchParams.set("code", discord.code);
    }
    back.searchParams.set("state", url.searchParams.get("state"));
    discord.returned.push(back.href);
    return route.fulfill({ status: 302, headers: { location: back.href } });
  });
  return discord;
}

/**
 * Stand in for a callable. `answer` gives each call's `{ result }`, or its
 * `{ error: { status, message } }`. Returns the data of the calls made.
 */
async function interceptCallable(page, name, answer = () => ({ result: {} })) {
  const calls = [];
  await page.route(`**/${name}`, async (route) => {
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
    };
    if (route.request().method() === "OPTIONS") {
      return route.fulfill({ status: 204, headers });
    }
    calls.push(route.request().postDataJSON().data);
    const body = await answer(calls.length);
    return route.fulfill({
      status: body.error ? 400 : 200,
      headers,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
  return calls;
}

const startDiscord = (page, options) =>
  page.evaluate((options) => {
    // Not awaited: the page leaves
    window.app.$store.dispatch("online/DISCORD_START", options);
  }, options);

/** Wait until the app is back at `path`, with its user known */
async function waitForReturn(page, path) {
  await page.waitForURL((url) => url.pathname === path, { timeout: 30000 });
  await waitForUser(page);
}

const notice = (page, text) =>
  page.locator(".q-notification", { hasText: text });

/** The states of the sign-ins under way */
const pendingStates = (page) =>
  page.evaluate(() =>
    JSON.parse(localStorage.getItem("discordAuth") || "[]").map(
      ({ state }) => state
    )
  );

/** Store sign-ins begun `minutes` ago, as DISCORD_START does */
const storeRequests = (page, ...requests) =>
  page.evaluate(
    (requests) => localStorage.setItem("discordAuth", JSON.stringify(requests)),
    requests.map(({ state, returnTo, minutes = 0 }) => ({
      state,
      returnTo,
      at: Date.now() - minutes * 60000,
    }))
  );

async function clearDiscord(uid) {
  const response = await fetch(
    `${AUTH}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:update`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer owner",
      },
      body: JSON.stringify({ localId: uid, customAttributes: "{}" }),
    }
  );
  expect(response.ok).toBe(true);
}

/**
 * Stand in for discordAuth as it answers someone signed out: with the account
 * that has this Discord account, made if there's none yet and named. Returns
 * the calls' data, who each was made as, and the uids of the accounts made.
 */
async function interceptSignIn(page, linked, name) {
  const callers = [];
  const uids = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/discordAuth") && request.method() === "POST") {
      callers.push(request.headers().authorization || null);
    }
  });
  const calls = await interceptCallable(page, "discordAuth", async () => {
    if (!uids.length) {
      const uid = await createDiscordAccount(linked);
      await nameAccount(uid, name);
      uids.push(uid);
    }
    return {
      result: { result: "signedIn", token: customToken(uids[0]), name },
    };
  });
  return { calls, callers, uids };
}

/** Give an account its display name, as the server does */
async function nameAccount(uid, displayName) {
  const response = await fetch(
    `${AUTH}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:update`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer owner",
      },
      body: JSON.stringify({ localId: uid, displayName }),
    }
  );
  expect(response.ok).toBe(true);
}

test("signed out, Sign in with Discord makes an account and returns to where they were going", async ({
  page,
}) => {
  const name = `Disc${unique()}`;
  const linked = discordAccount();
  const discord = await interceptDiscord(page);
  const { calls, callers, uids } = await interceptSignIn(page, linked, name);
  await openApp(page);
  expect(await getUser(page)).toBe(null);
  await page.goto("/login");
  await waitForUser(page);
  const origin = new URL(page.url()).origin;
  await startDiscord(page, { returnTo: "/account" });
  await waitForReturn(page, "/account");

  await expect(notice(page, "Signed in with Discord")).toBeVisible();
  expect(await getUser(page)).toMatchObject({
    uid: uids[0],
    displayName: name,
    discordId: linked.id,
  });
  await expect(page.locator(".q-dialog")).toContainText("Account");
  // Asked as nobody
  expect(callers).toEqual([null]);

  const [asked] = discord.asked;
  expect(Object.fromEntries(asked.searchParams)).toMatchObject({
    client_id: CLIENT_ID,
    response_type: "code",
    scope: "identify",
    redirect_uri: `${origin}/auth/discord`,
  });
  expect(asked.searchParams.get("state")).toMatch(/^[0-9a-f]{32}$/);
  expect(calls).toEqual([
    { code: discord.code, redirectUri: `${origin}/auth/discord` },
  ]);
  expect(await pendingStates(page)).toEqual([]);
});

test("signed out, a returning Discord user lands in their account, not a new one", async ({
  page,
}) => {
  const linked = discordAccount();
  await interceptDiscord(page);
  const { callers, uids } = await interceptSignIn(
    page,
    linked,
    `Disc${unique()}`
  );
  await openApp(page);
  await startDiscord(page);
  await waitForReturn(page, "/account");
  const { uid } = await getUser(page);

  await page.evaluate(() => window.app.$store.dispatch("online/LOG_OUT"));
  expect(await getUser(page)).toBe(null);
  await startDiscord(page);
  await waitForReturn(page, "/account");
  await expect.poll(async () => (await getUser(page))?.uid).toBe(uid);
  expect(uids).toEqual([uid]);
  expect(callers).toEqual([null, null]);
});

test("logging out leaves nobody signed in", async ({ page }) => {
  await signInRegistered(page);
  const nobody = () =>
    page.evaluate(() => ({
      user: window.app.$store.state.online.user,
      currentUser: window.auth.currentUser,
      isSignedIn: window.app.$store.getters["online/isSignedIn"],
      isKnown: window.app.$store.getters["online/isKnown"],
    }));
  const expected = {
    user: null,
    currentUser: null,
    isSignedIn: false,
    isKnown: true,
  };
  await page.evaluate(() => window.app.$store.dispatch("online/LOG_OUT"));
  expect(await nobody()).toEqual(expected);
  await page.waitForTimeout(1000);
  expect(await nobody()).toEqual(expected);
  await page.reload();
  await waitForUser(page);
  expect(await nobody()).toEqual(expected);
});

/** Garble the token that Auth has stored for the signed-in account */
const garbleStoredToken = (page) =>
  page.evaluate(async () => {
    const result = (request) =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const database = await result(indexedDB.open("firebaseLocalStorageDb"));
    const store = database
      .transaction("firebaseLocalStorage", "readwrite")
      .objectStore("firebaseLocalStorage");
    const [record] = await result(store.getAll());
    record.value.stsTokenManager.accessToken = "garbled";
    await result(store.put(record));
    database.close();
  });

test("a stored token that can't be read doesn't keep the app from starting", async ({
  page,
}) => {
  const { uid } = await signInRegistered(page);
  // Done from a page without the app, whose Auth would write it anew
  await page.goto("/icons/favicon-16x16.png");
  await garbleStoredToken(page);
  // Offline, so that Auth keeps the account as it was stored
  await page.route(`${AUTH}/**`, (route) => route.abort());
  const errors = [];
  page.on("console", (message) => {
    if (message.type() === "error" && /stored token/.test(message.text())) {
      errors.push(message.text());
    }
  });
  await page.goto("/");
  await waitForUser(page);
  expect(await getUser(page)).toMatchObject({ uid, discordId: null });
  expect(errors).toHaveLength(1);
});

test("an account signed out while it was being changed is nobody", async ({
  page,
}) => {
  await signInRegistered(page);
  await page.route(/accounts:update|setAccountInfo/, async (route) => {
    await page.evaluate(() => window.auth.signOut());
    await route.abort();
  });
  const code = await page.evaluate(() =>
    window.app.$store
      .dispatch("online/UPDATE_ACCOUNT", { email: "new@example.com" })
      .then(
        () => null,
        (error) => error.code || String(error)
      )
  );
  // Why it failed, not that there's no account to read
  expect(code).toBe("auth/network-request-failed");
  expect(await getUser(page)).toBe(null);
});

test("a connection answered to nobody makes no account", async ({ page }) => {
  await interceptDiscord(page);
  await interceptCallable(page, "discordAuth", () => ({
    result: { result: "connected", discordId: "1", discordName: "Nobody" },
  }));
  await openApp(page);
  await startDiscord(page, { returnTo: "/settings" });
  await waitForReturn(page, "/settings");
  expect(await getUser(page)).toBe(null);
});

test("with nobody signed in, their games are no longer followed", async ({
  page,
}) => {
  await signInWithDiscord(page, discordAccount());
  const followed = await page.evaluate(async () => {
    const { dispatch, commit, state } = window.app.$store;
    const isFollowed = () => "myGames/discord" in state.online.listeners;
    await dispatch("online/LISTEN_MY_GAMES", { limit: 50 });
    const before = isFollowed();
    commit("online/SET_USER", null);
    commit("online/SET", {
      stateKey: "gamesMineDiscord",
      doc: { id: "left" },
    });
    await dispatch("online/LISTEN_MY_GAMES", { limit: 50 });
    return [before, isFollowed(), Object.keys(state.online.gamesMineDiscord)];
  });
  expect(followed).toEqual([true, false, []]);
});

test("connecting Discord keeps the registered account signed in", async ({
  page,
}) => {
  const { uid } = await signInRegistered(page);
  const linked = discordAccount();
  await interceptDiscord(page);
  await interceptCallable(page, "discordAuth", async () => {
    await setDiscord(uid, linked);
    return { result: { result: "connected", discordName: linked.name } };
  });
  await startDiscord(page);
  await waitForReturn(page, "/account");

  await expect(notice(page, "Discord connected")).toBeVisible();
  expect(await getUser(page)).toMatchObject({
    uid,
    discordId: linked.id,
    discordName: linked.name,
    hasPassword: true,
  });
});

test("a connection that can't be read back is still reported", async ({
  page,
}) => {
  const { uid } = await signInRegistered(page);
  const linked = discordAccount();
  await interceptDiscord(page);
  await interceptCallable(page, "discordAuth", async () => {
    await setDiscord(uid, linked);
    // Renewing the token, as the refresh does, fails from here on
    await page.route(`${AUTH}/securetoken.googleapis.com/**`, (route) =>
      route.abort()
    );
    return {
      result: {
        result: "connected",
        discordId: linked.id,
        discordName: linked.name,
      },
    };
  });
  await startDiscord(page);
  await waitForReturn(page, "/account");

  await expect(notice(page, "Discord connected")).toBeVisible();
  await expect(page.locator(".q-notification.bg-negative")).toHaveCount(0);
  await expect(field(page, "Discord")).toHaveValue(linked.name);
  expect(await getUser(page)).toMatchObject({
    uid,
    discordId: linked.id,
    discordName: linked.name,
    hasPassword: true,
  });
});

test("a return address with a forged state calls nothing", async ({ page }) => {
  const calls = await interceptCallable(page, "discordAuth");
  await openApp(page);

  // With no sign-in started
  await page.goto("/auth/discord?code=x&state=forged");
  await waitForReturn(page, "/");
  await expect(notice(page, EXPIRED)).toBeVisible();
  expect(await getUser(page)).toBe(null);

  // With one started, which the attempt doesn't use up
  const state = "0".repeat(32);
  await storeRequests(page, { state, returnTo: "/login" });
  for (const forged of ["&state=forged", `&state=${state}0`, "&state=", ""]) {
    await page.goto(`/auth/discord?code=x${forged}`);
    await waitForReturn(page, "/");
    await expect(notice(page, EXPIRED)).toBeVisible();
    expect(await pendingStates(page)).toEqual([state]);
  }
  expect(await getUser(page)).toBe(null);
  expect(calls).toEqual([]);
});

test("a return address works only once", async ({ page }) => {
  const { uid } = await signInRegistered(page);
  const discord = await interceptDiscord(page);
  const calls = await interceptCallable(page, "discordAuth", () => ({
    result: { result: "connected", discordName: "Once" },
  }));
  await startDiscord(page);
  await waitForReturn(page, "/account");

  await page.goto(discord.returned[0]);
  await waitForReturn(page, "/");
  await expect(notice(page, EXPIRED)).toBeVisible();
  expect(calls).toHaveLength(1);
  expect(await getUser(page)).toMatchObject({ uid });
});

test("a return in another tab finishes the sign-in", async ({
  page,
  context,
}) => {
  const name = `Disc${unique()}`;
  // The first tab stays where it is: Discord's page goes on elsewhere
  const asked = [];
  await page.route("https://discord.com/oauth2/authorize**", (route) => {
    asked.push(new URL(route.request().url()));
    return route.fulfill({ status: 204 });
  });
  await openApp(page);
  await startDiscord(page, { returnTo: "/account" });
  await expect.poll(() => asked.length, { timeout: TIMEOUT }).toBe(1);
  const state = asked[0].searchParams.get("state");

  const other = await context.newPage();
  const { calls, uids } = await interceptSignIn(other, discordAccount(), name);
  await other.goto(`/auth/discord?code=x&state=${state}`);
  await waitForReturn(other, "/account");
  await expect(notice(other, "Signed in with Discord")).toBeVisible();
  expect(calls).toHaveLength(1);
  expect(await getUser(other)).toMatchObject({ uid: uids[0] });
  expect(await pendingStates(page)).toEqual([]);

  // In either tab, only once
  const again = await interceptCallable(page, "discordAuth");
  await page.goto(`/auth/discord?code=x&state=${state}`);
  await waitForReturn(page, "/");
  await expect(notice(page, EXPIRED)).toBeVisible();
  expect(again).toEqual([]);
});

test("sign-ins begun in two tabs both finish", async ({ page, context }) => {
  const { uid } = await signInRegistered(page);
  const other = await context.newPage();
  await other.addInitScript((id) => (window.discordClientID = id), CLIENT_ID);
  await openApp(other);
  const states = [];
  for (const [tab, returnTo] of [
    [page, "/settings"],
    [other, "/account"],
  ]) {
    // Each tab stays where it is until Discord's answer is given below
    await tab.route("https://discord.com/oauth2/authorize**", (route) => {
      states.push(new URL(route.request().url()).searchParams.get("state"));
      return route.fulfill({ status: 204 });
    });
    const { length } = states;
    await startDiscord(tab, { returnTo });
    await expect
      .poll(() => states.length, { timeout: TIMEOUT })
      .toBe(length + 1);
  }
  expect(await pendingStates(page)).toEqual(states);

  for (const [i, tab, returnTo] of [
    [0, page, "/settings"],
    [1, other, "/account"],
  ]) {
    const calls = await interceptCallable(tab, "discordAuth", () => ({
      result: { result: "connected", discordName: `Tab ${i}` },
    }));
    await tab.goto(`/auth/discord?code=x&state=${states[i]}`);
    await waitForReturn(tab, returnTo);
    await expect(notice(tab, "Discord connected")).toBeVisible();
    expect(calls).toHaveLength(1);
    expect(await pendingStates(page)).toEqual(states.slice(i + 1));
  }
  expect(await getUser(page)).toMatchObject({ uid });
});

test("expired sign-ins are forgotten when another begins", async ({ page }) => {
  await page.route("https://discord.com/oauth2/authorize**", (route) =>
    route.fulfill({ status: 204 })
  );
  await openApp(page);
  await storeRequests(
    page,
    { state: "old", returnTo: "/", minutes: 11 },
    { state: "early", returnTo: "/", minutes: -5 },
    { state: "current", returnTo: "/", minutes: 1 }
  );
  await startDiscord(page);
  await expect
    .poll(async () => (await pendingStates(page)).length, { timeout: TIMEOUT })
    .toBe(2);
  expect((await pendingStates(page))[0]).toBe("current");
});

test("what's stored that isn't a sign-in doesn't stop a new one", async ({
  page,
}) => {
  await interceptDiscord(page);
  const calls = await interceptCallable(page, "discordAuth", () => ({
    result: { result: "connected", discordName: "New" },
  }));
  await signInRegistered(page);
  for (const stored of ["{garbled", '{"state":"x","at":1}', "[null, 1]"]) {
    await page.evaluate(
      (stored) => localStorage.setItem("discordAuth", stored),
      stored
    );
    await startDiscord(page, { returnTo: "/settings" });
    await waitForReturn(page, "/settings");
    await expect(notice(page, "Discord connected")).toBeVisible();
  }
  expect(calls).toHaveLength(3);
});

test("a sign-in begun more than ten minutes ago, or later than now, has expired", async ({
  page,
}) => {
  await signInRegistered(page);
  const calls = await interceptCallable(page, "discordAuth", () => ({
    result: { result: "connected", discordName: "Late" },
  }));
  const state = "0".repeat(32);
  const back = `/auth/discord?code=x&state=${state}`;
  for (const minutes of [11, -5]) {
    await storeRequests(page, { state, returnTo: "/settings", minutes });
    await page.goto(back);
    await waitForReturn(page, "/settings");
    await expect(notice(page, EXPIRED)).toBeVisible();
    expect(await pendingStates(page)).toEqual([]);
    expect(calls).toEqual([]);
  }

  await storeRequests(page, { state, returnTo: "/settings", minutes: 9 });
  await page.goto(back);
  await waitForReturn(page, "/settings");
  await expect(notice(page, "Discord connected")).toBeVisible();
  expect(calls).toHaveLength(1);
});

test("cancelling at Discord calls nothing", async ({ page }) => {
  await interceptDiscord(page, { error: "access_denied" });
  const calls = await interceptCallable(page, "discordAuth");
  await openApp(page);
  await startDiscord(page, { returnTo: "/login" });
  await waitForReturn(page, "/login");

  await expect(notice(page, "Discord sign-in was cancelled")).toBeVisible();
  await expect(page.locator(".q-notification.bg-negative")).toHaveCount(0);
  expect(calls).toEqual([]);
  expect(await pendingStates(page)).toEqual([]);
  expect(await getUser(page)).toBe(null);
});

test("a refused sign-in says why, and can be started again", async ({
  page,
}) => {
  const { uid } = await signInRegistered(page);
  await interceptDiscord(page);
  const errors = [
    { status: "FAILED_PRECONDITION", message: "Discord linked elsewhere" },
    { status: "UNAVAILABLE", message: "Discord unavailable" },
  ];
  const calls = await interceptCallable(page, "discordAuth", (count) =>
    errors[count - 1]
      ? { error: errors[count - 1] }
      : { result: { result: "connected", discordName: "Third" } }
  );
  for (const message of [
    "That Discord account is connected to another PTN Ninja account. Disconnect it there first.",
    "Couldn't reach Discord. Try again later.",
    "Discord connected",
  ]) {
    await startDiscord(page);
    await waitForReturn(page, "/account");
    await expect(notice(page, message)).toBeVisible();
    expect(await getUser(page)).toMatchObject({ uid, discordId: null });
  }
  expect(calls).toHaveLength(3);
});

test("disconnecting Discord forgets the account's Discord id", async ({
  page,
}) => {
  const { uid } = await signInRegistered(page);
  await setDiscord(uid, discordAccount());
  await refreshUser(page);
  const calls = await interceptCallable(page, "discordDisconnect", async () => {
    await clearDiscord(uid);
    return { result: {} };
  });
  await page.evaluate(() =>
    window.app.$store.dispatch("online/DISCORD_DISCONNECT")
  );
  expect(calls).toHaveLength(1);
  expect(await getUser(page)).toMatchObject({
    uid,
    discordId: null,
    discordName: null,
  });
});

test("an error from Discord other than a cancellation isn't called one", async ({
  page,
}) => {
  await interceptDiscord(page, { error: "server_error" });
  const calls = await interceptCallable(page, "discordAuth");
  await openApp(page);
  await startDiscord(page, { returnTo: "/login" });
  await waitForReturn(page, "/login");

  await expect(
    notice(page, "Couldn't reach Discord. Try again later.")
  ).toBeVisible();
  await expect(notice(page, "cancelled")).toHaveCount(0);
  expect(calls).toEqual([]);
});

// The page reloads one that hasn't shown the app 10s after loading
test("a slow sign-in isn't cut off by a reload", async ({ page }) => {
  const { uid } = await signInRegistered(page);
  await interceptDiscord(page);
  const calls = await interceptCallable(page, "discordAuth", async () => {
    await new Promise((resolve) => setTimeout(resolve, 13000));
    return { result: { result: "connected", discordName: "Slow" } };
  });
  await startDiscord(page);
  await waitForReturn(page, "/account");

  await expect(notice(page, "Discord connected")).toBeVisible();
  await expect(notice(page, EXPIRED)).toHaveCount(0);
  expect(calls).toHaveLength(1);
  expect(await getUser(page)).toMatchObject({ uid });
});

test("a new Discord account goes to choose a name, even if the refresh fails", async ({
  page,
}) => {
  const uid = await createDiscordAccount(discordAccount());
  // Where the app sends the router, which may move on from there
  await page.addInitScript(() => {
    // Pushed on top of the board, so that closing it doesn't lead to Discord
    const pushState = window.history.pushState.bind(window.history);
    window.history.pushState = (state, title, url) => {
      if (String(url).includes("choose-name")) {
        sessionStorage.setItem("sentTo", url);
      }
      return pushState(state, title, url);
    };
  });
  await interceptDiscord(page);
  await interceptCallable(page, "discordAuth", async () => {
    // Renewing the token, as the refresh does, fails from here on
    await page.route(`${AUTH}/securetoken.googleapis.com/**`, (route) =>
      route.abort()
    );
    return {
      result: { result: "signedIn", token: customToken(uid), name: null },
    };
  });
  await openApp(page);
  await startDiscord(page, { returnTo: "/settings" });

  await expect(notice(page, "Signed in with Discord")).toBeVisible({
    timeout: 30000,
  });
  await expect(page.locator(".q-notification.bg-negative")).toHaveCount(0);
  const sentTo = new URL(
    await page.evaluate(() => sessionStorage.getItem("sentTo")),
    page.url()
  );
  expect(sentTo.pathname).toBe("/choose-name");
  expect(sentTo.searchParams.get("returnTo")).toBe("/settings");
  expect(await getUser(page)).toMatchObject({ uid });
  await expect(dialog(page)).toContainText("Choose a name");
});

test("without a client id, nobody is sent to Discord", async ({ page }) => {
  await page.addInitScript(() => (window.discordClientID = ""));
  const discord = await interceptDiscord(page);
  await openApp(page);
  const message = await page.evaluate(() =>
    window.app.$store.dispatch("online/DISCORD_START").then(
      () => null,
      (error) => error.message
    )
  );
  expect(message).toBe("Discord unavailable");
  expect(discord.asked).toEqual([]);
  expect(await pendingStates(page)).toEqual([]);
});

/* The buttons, and choosing a name */

const dialog = (page) => page.locator(".q-dialog");

const button = (page, name) =>
  dialog(page).getByRole("button", { name, exact: true });

const field = (page, label) => dialog(page).getByLabel(label, { exact: true });

const path = (page) => new URL(page.url()).pathname;

const goTo = (page, to) =>
  page.evaluate((to) => {
    // Not returned: the route it resolves to can't be serialized
    window.app.$router.push(to);
  }, to);

/** A Discord-created account: Discord linked, no password and no name */
async function openNameless(page, returnTo) {
  const uid = await signInWithDiscord(page, discordAccount());
  await goTo(page, { path: "/choose-name", query: { returnTo } });
  await expect(dialog(page)).toContainText("Choose a name");
  return uid;
}

test("Log In offers Discord on both tabs", async ({ page }) => {
  const name = `Disc${unique()}`;
  const account = await createAccount(name);
  await setDiscord(account.uid, discordAccount());
  const discord = await interceptDiscord(page);
  await interceptCallable(page, "discordAuth", () => ({
    result: { result: "signedIn", token: customToken(account.uid), name },
  }));
  await openApp(page);
  await goTo(page, "/login");
  await expect(button(page, "Sign in with Discord")).toBeVisible();
  await dialog(page).getByRole("tab", { name: "Register" }).click();
  await button(page, "Sign in with Discord").click();

  await waitForReturn(page, "/account");
  await expect(notice(page, "Signed in with Discord")).toBeVisible();
  await expect(field(page, "Player Name")).toHaveValue(name);
  expect(discord.asked).toHaveLength(1);
});

test("without a client id, the Discord buttons say so", async ({ page }) => {
  await page.addInitScript(() => (window.discordClientID = ""));
  const unavailable = "Couldn't reach Discord. Try again later.";
  await openApp(page);
  await goTo(page, "/login");
  await button(page, "Sign in with Discord").click();
  await expect(notice(page, unavailable)).toBeVisible();

  await page.reload();
  await signInRegistered(page);
  await goTo(page, "/account");
  await button(page, "Connect Discord").click();
  await expect(notice(page, unavailable)).toBeVisible();
});

test("Account connects Discord, shows who, and disconnects it", async ({
  page,
}) => {
  const { uid } = await signInRegistered(page);
  const linked = discordAccount();
  await interceptDiscord(page);
  await interceptCallable(page, "discordAuth", async () => {
    await setDiscord(uid, linked);
    return { result: { result: "connected", discordName: linked.name } };
  });
  await interceptCallable(page, "discordDisconnect", async () => {
    await clearDiscord(uid);
    return { result: {} };
  });
  await goTo(page, "/account");
  await expect(button(page, "Disconnect")).toHaveCount(0);
  await button(page, "Connect Discord").click();

  await waitForReturn(page, "/account");
  await expect(field(page, "Discord")).toHaveValue(linked.name);
  await expect(button(page, "Connect Discord")).toHaveCount(0);
  await expect(field(page, "New Password")).toBeVisible();
  await button(page, "Disconnect").click();

  await expect(notice(page, "Discord disconnected")).toBeVisible();
  await expect(button(page, "Connect Discord")).toBeVisible();
});

test("a Discord-only account adds a password before it can disconnect", async ({
  page,
}) => {
  const linked = discordAccount();
  const uid = await signInWithDiscord(page, linked);
  const name = `Disc${unique()}`;
  await page.evaluate(async (name) => {
    await window.auth.currentUser.updateProfile({ displayName: name });
    await window.app.$store.dispatch("online/REFRESH_USER");
  }, name);
  await goTo(page, "/account");
  await expect(field(page, "Discord")).toHaveValue(linked.name);
  await expect(button(page, "Disconnect")).toBeDisabled();
  await expect(dialog(page)).toContainText("Add an email and password first");
  await expect(field(page, "New Password")).toHaveCount(0);
  await expect(button(page, "Verify Email Address")).toHaveCount(0);

  // Both or neither
  const email = `discord-${unique()}@example.com`;
  await field(page, "Email Address").fill(email);
  await expect(button(page, "OK")).toBeDisabled();
  await field(page, "Password").fill("password123");
  await button(page, "OK").click();
  await expect(dialog(page)).toHaveCount(0, { timeout: TIMEOUT });
  expect(await getUser(page)).toMatchObject({
    uid,
    email,
    displayName: name,
    hasPassword: true,
    discordId: linked.id,
  });

  await goTo(page, "/account");
  await expect(dialog(page)).not.toContainText("Add an email and password");
  await button(page, "Disconnect").click();
  await expect(button(page, "Connect Discord")).toBeVisible({
    timeout: TIMEOUT,
  });

  await button(page, "Log Out").click();
  await expect(field(page, "Password")).toBeVisible();
  await field(page, "Email Address").fill(email);
  await field(page, "Password").fill("password123");
  await button(page, "Log In").click();
  await expect(field(page, "Player Name")).toHaveValue(name, {
    timeout: TIMEOUT,
  });
  expect(await getUser(page)).toMatchObject({ uid, discordId: null });
});

test("a new Discord account chooses a free name", async ({ page }) => {
  const taken = `Taken${unique()}`;
  await createAccount(taken);
  const uid = await createDiscordAccount(discordAccount());
  await openApp(page);
  await interceptDiscord(page);
  await interceptCallable(page, "discordAuth", () => ({
    result: { result: "signedIn", token: customToken(uid), name: null },
  }));
  await startDiscord(page);
  await waitForReturn(page, "/choose-name");

  // It can't be dismissed, only logged out of
  await expect(dialog(page)).toContainText("Choose a name");
  await expect(button(page, "Cancel")).toHaveCount(0);
  await expect(button(page, "Log Out")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toContainText("Choose a name");

  const input = field(page, "Player Name");
  for (const invalid of ["ab", "a{bc}", "a/bc", "__abc__", "x".repeat(101)]) {
    await input.fill(invalid);
    await expect(dialog(page)).toContainText("Invalid player name");
    await expect(button(page, "OK")).toBeDisabled();
  }
  await input.fill(taken);
  await expect(dialog(page)).toContainText("That name is already taken");
  // The server refuses it too
  await button(page, "OK").click();
  await expect(dialog(page).locator(".text-negative.q-mt-md")).toContainText(
    "That name is already taken",
    { timeout: TIMEOUT }
  );

  const name = `Free${unique()}`;
  await input.fill(` ${name} `);
  await button(page, "OK").click();
  await page.waitForURL((url) => url.pathname === "/account", {
    timeout: 30000,
  });
  await expect(field(page, "Player Name")).toHaveValue(name);
  expect(await getUser(page)).toMatchObject({ uid, displayName: name });
  const owner = await page.evaluate(
    async (name) =>
      (
        await window.db.collection("names").doc(name.toLowerCase()).get()
      ).data(),
    name
  );
  expect(owner).toEqual({ uid });
});

test("Account without a name asks for one, then goes back to Account", async ({
  page,
}) => {
  await signInWithDiscord(page, discordAccount());
  await goTo(page, "/account");
  await page.waitForURL((url) => url.pathname === "/choose-name");
  await expect(dialog(page)).toContainText("Choose a name");
});

test("Choose a name goes where it was asked to, within the app only", async ({
  page,
}) => {
  const calls = await interceptCallable(page, "claimName", () => ({
    result: { name: "Stand In" },
  }));
  for (const [returnTo, expected, inAddress] of [
    ["/settings", "/settings"],
    ["//example.com/x", "/account"],
    ["https://example.com/x", "/account"],
    // These resolve to another origin too
    ["/\\example.com/x", "/account"],
    ["/\t/example.com", "/account"],
    ["/%5Cexample.com/x", "/account", true],
  ]) {
    await openNameless(page, inAddress ? undefined : returnTo);
    if (inAddress) {
      await page.goto(`/choose-name?returnTo=${returnTo}`);
      await waitForUser(page);
    }
    const origin = new URL(page.url()).origin;
    // The stand-in names nobody, so give the account the name here
    await page.evaluate(() =>
      window.auth.currentUser.updateProfile({ displayName: "Stand In" })
    );
    await field(page, "Player Name").fill("Whatever");
    await button(page, "OK").click();
    await expect.poll(() => path(page), { timeout: TIMEOUT }).toBe(expected);
    expect(new URL(page.url()).origin).toBe(origin);
    await page.evaluate(() => window.app.$store.dispatch("online/LOG_OUT"));
  }
  expect(calls[0]).toEqual({ name: "Whatever" });
});

test("logging out of Choose a name leads to Log In", async ({ page }) => {
  await openNameless(page);
  await button(page, "Log Out").click();
  await page.waitForURL((url) => url.pathname === "/login");
  expect(await getUser(page)).toBe(null);
});

test("signed out, opening Account or Choose a name leads to Log In", async ({
  page,
}) => {
  await openApp(page);
  expect(await getter(page, "online/isSignedIn")).toBe(false);
  await goTo(page, "/account");
  await page.waitForURL((url) => url.pathname === "/login");
  await expect(button(page, "Sign in with Discord")).toBeVisible();

  await page.goto("/choose-name");
  await page.waitForURL((url) => url.pathname === "/login");
});

test("signed out, a refused Discord sign-in leads to Log In", async ({
  page,
}) => {
  await openApp(page);
  await interceptDiscord(page);
  await interceptCallable(page, "discordAuth", () => ({
    error: { status: "UNAVAILABLE", message: "Discord unavailable" },
  }));
  await startDiscord(page);
  await page.waitForURL((url) => url.pathname === "/login", { timeout: 30000 });

  await expect(
    notice(page, "Couldn't reach Discord. Try again later.")
  ).toBeVisible();
  await expect(button(page, "Sign in with Discord")).toBeVisible();
  expect(await getUser(page)).toBe(null);
});
