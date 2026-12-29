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
  customToken,
  openApp,
  seedTakbotGame,
  setDiscord,
  signIn,
  signInAsGuest,
  signInWithToken,
  takbotGameID,
} = require("./helpers");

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

const waitForUser = (page) =>
  page.waitForFunction(() => window.app?.$store?.state.online?.user, null, {
    timeout: 30000,
  });

async function signInRegistered(page) {
  const account = await createAccount(`Disc${unique()}`);
  await signIn(page, account);
  return account;
}

/** A guest who linked Discord, signed in with a custom token from then on */
async function signInWithDiscord(page, discord) {
  const uid = await signInAsGuest(page);
  await setDiscord(uid, discord);
  await signInWithToken(page, customToken(uid));
  return uid;
}

test("a guest is anonymous and has no Discord account", async ({ page }) => {
  await signInAsGuest(page);
  expect(await getUser(page)).toMatchObject({
    isAnonymous: true,
    discordId: null,
    discordName: null,
    hasPassword: false,
  });
});

test("a registered account has a password", async ({ page }) => {
  const { uid, email } = await signInRegistered(page);
  expect(await getUser(page)).toMatchObject({
    uid,
    email,
    isAnonymous: false,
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
    isAnonymous: false,
    discordId: discord.id,
    discordName: discord.name,
    hasPassword: true,
  });
});

test("a guest who signs in with Discord is no longer anonymous, after a reload too", async ({
  page,
}) => {
  const discord = discordAccount();
  const uid = await signInWithDiscord(page, discord);
  const expected = {
    uid,
    isAnonymous: false,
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

test("the game lists last until someone else signs in", async ({ page }) => {
  await signInRegistered(page);
  const loaded = () =>
    page.evaluate(() =>
      Object.keys(window.app.$store.state.online.gamesPrivate)
    );
  await page.evaluate(() =>
    window.app.$store.commit("online/SET_PLAYER_GAME", {
      config: { id: "loaded", isPrivate: true },
    })
  );
  await refreshUser(page);
  expect(await loaded()).toEqual(["loaded"]);

  await signInRegistered(page);
  expect(await loaded()).toEqual([]);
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
    isAnonymous: false,
    discordId: discord.id,
    discordName: discord.name,
  });
});

/** Open a takBot game between these Discord accounts and report the seats */
async function seats(page, discordIds) {
  const id = takbotGameID();
  await seedTakbotGame(id, { config: { discordIds } });
  await page.evaluate(
    (id) =>
      window.app.$store.dispatch("online/OPEN_GAME", { id, isPrivate: false }),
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

test("a Discord account is seated in its takBot games, only to watch", async ({
  page,
}) => {
  const { uid } = await signInRegistered(page);
  await setDiscord(uid, { id: "42", name: "Answer" });
  await refreshUser(page);
  expect(await seats(page, ["1", "42"])).toEqual({ discordSeat: 2, mySeat: 0 });
  // A game against oneself
  expect(await seats(page, ["42", "42"])).toEqual({
    discordSeat: 1,
    mySeat: 0,
  });
  expect(await seats(page, ["1", "2"])).toEqual({ discordSeat: 0, mySeat: 0 });
});

test("a guest has no Discord seat", async ({ page }) => {
  await openApp(page);
  expect(await seats(page, ["1", "42"])).toEqual({ discordSeat: 0, mySeat: 0 });
  // Nor in a game whose players have no Discord ids
  expect(await seats(page, [null, null])).toEqual({
    discordSeat: 0,
    mySeat: 0,
  });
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

const storedRequest = (page) =>
  page.evaluate(() => sessionStorage.getItem("discordAuth"));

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

test("a guest signs in with Discord and returns to where they were going", async ({
  page,
}) => {
  const name = `Disc${unique()}`;
  const account = await createAccount(name);
  const linked = discordAccount();
  await setDiscord(account.uid, linked);

  const discord = await interceptDiscord(page);
  const calls = await interceptCallable(page, "discordAuth", () => ({
    result: { result: "signedIn", token: customToken(account.uid), name },
  }));
  await openApp(page);
  await page.goto("/login");
  await waitForUser(page);
  const origin = new URL(page.url()).origin;
  await startDiscord(page, { returnTo: "/account" });
  await waitForReturn(page, "/account");

  await expect(notice(page, "Signed in with Discord")).toBeVisible();
  expect(await getUser(page)).toMatchObject({
    uid: account.uid,
    isAnonymous: false,
    discordId: linked.id,
  });
  await expect(page.locator(".q-dialog")).toContainText("Account");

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
  expect(await storedRequest(page)).toBe(null);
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

test("a return address with a forged state calls nothing", async ({ page }) => {
  const calls = await interceptCallable(page, "discordAuth");
  const uid = await signInAsGuest(page);

  // With no sign-in started
  await page.goto("/auth/discord?code=x&state=forged");
  await waitForReturn(page, "/");
  await expect(notice(page, EXPIRED)).toBeVisible();
  expect(await getUser(page)).toMatchObject({ uid, isAnonymous: true });

  // With one started, which the attempt uses up
  await page.evaluate(() =>
    sessionStorage.setItem(
      "discordAuth",
      JSON.stringify({ state: "0".repeat(32), returnTo: "/login" })
    )
  );
  await page.goto("/auth/discord?code=x&state=forged");
  await waitForReturn(page, "/login");
  await expect(notice(page, EXPIRED)).toBeVisible();
  expect(await storedRequest(page)).toBe(null);
  expect(await getUser(page)).toMatchObject({ uid, isAnonymous: true });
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

test("cancelling at Discord calls nothing", async ({ page }) => {
  await interceptDiscord(page, { error: "access_denied" });
  const calls = await interceptCallable(page, "discordAuth");
  const uid = await signInAsGuest(page);
  await startDiscord(page, { returnTo: "/login" });
  await waitForReturn(page, "/login");

  await expect(notice(page, "Discord sign-in was cancelled")).toBeVisible();
  await expect(page.locator(".q-notification.bg-negative")).toHaveCount(0);
  expect(calls).toEqual([]);
  expect(await storedRequest(page)).toBe(null);
  expect(await getUser(page)).toMatchObject({ uid, isAnonymous: true });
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
  await signInAsGuest(page);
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
  const uid = await signInAsGuest(page);
  const linked = discordAccount();
  await setDiscord(uid, linked);
  // Where the app sends the router, which may move on from there
  await page.addInitScript(() => {
    const replaceState = window.history.replaceState.bind(window.history);
    window.history.replaceState = (state, title, url) => {
      if (String(url).includes("choose-name")) {
        sessionStorage.setItem("sentTo", url);
      }
      return replaceState(state, title, url);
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
  expect(await storedRequest(page)).toBe(null);
});
