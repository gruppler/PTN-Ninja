// @ts-check
/**
 * What the store knows of the signed-in person's Discord account, from the
 * claims and the sign-in provider of their token.
 */
const { test, expect } = require("@playwright/test");
const {
  AUTH,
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
