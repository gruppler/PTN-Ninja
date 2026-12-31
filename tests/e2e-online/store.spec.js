// @ts-check
const { test, expect } = require("@playwright/test");
const {
  signInAsGuest,
  openApp,
  seedTakbotGame,
  takbotGameID,
  FIRESTORE,
  PROJECT,
} = require("./helpers");

test("online/INIT does not register another auth listener once initialized", async ({
  page,
}) => {
  await openApp(page);
  const count = await page.evaluate(async () => {
    let count = 0;
    const original = window.auth.onAuthStateChanged.bind(window.auth);
    window.auth.onAuthStateChanged = (...args) => {
      count++;
      return original(...args);
    };
    const store = window.app.$store;
    await store.dispatch("online/INIT");
    await store.dispatch("online/INIT");
    window.auth.onAuthStateChanged = original;
    return count;
  });
  expect(count).toBe(0);
});

test("UNLISTEN(listenerPath) stops a LISTEN_DOC", async ({ page }) => {
  await signInAsGuest(page);
  const id = takbotGameID();
  await seedTakbotGame(id);
  const path = `gamesPublic/${id}`;

  await page.evaluate(async (path) => {
    const converter = {
      toFirestore: (x) => x,
      fromFirestore: (snapshot) => ({ id: snapshot.id, ...snapshot.data() }),
    };
    await window.app.$store.dispatch("online/LISTEN_DOC", {
      converter,
      path,
      stateKey: "gamesPublic",
      listenerPath: "x",
    });
  }, path);
  await page.waitForFunction(
    (id) => window.app.$store.state.online.gamesPublic[id],
    id
  );

  const write = async (value) => {
    const response = await fetch(
      `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/${path}?updateMask.fieldPaths=probe`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer owner",
        },
        body: JSON.stringify({ fields: { probe: { stringValue: value } } }),
      }
    );
    expect(response.ok).toBe(true);
  };
  const probe = () =>
    page.evaluate(
      (id) => window.app.$store.state.online.gamesPublic[id].probe,
      id
    );

  await write("before");
  await expect.poll(probe).toBe("before");

  await page.evaluate(() => window.app.$store.dispatch("online/UNLISTEN", "x"));
  await write("after");
  await page.waitForTimeout(1500);
  expect(await probe()).toBe("before");
});

test("an online game is followed only as a mirrored one", async ({ page }) => {
  await signInAsGuest(page);
  const id = takbotGameID();
  await seedTakbotGame(id);

  await page.evaluate(
    (id) => window.app.$store.dispatch("online/LISTEN_GAME", { id }),
    id
  );
  await page.waitForFunction(
    (id) => window.app.$store.state.online.gamesPublic[id],
    id
  );
  const keys = await page.evaluate(() =>
    Object.keys(window.app.$store.state.online.listeners)
  );
  expect(keys).toEqual(expect.arrayContaining([`game:${id}`, `root:${id}`]));
  expect(keys.filter((key) => /gamesPrivate/.test(key))).toEqual([]);
  expect(
    await page.evaluate(
      (id) => window.app.$store.state.online.gamesPublic[id].config.path,
      id
    )
  ).toBe(`gamesPublic/${id}`);

  // Opened, the local game holds only what a mirrored one has
  await page.evaluate(
    (id) => window.app.$store.dispatch("online/OPEN_GAME", { id }),
    id
  );
  expect(
    await page.evaluate(() =>
      ["isOpen", "isPrivate", "players", "playerSeat", "reservedFor"].filter(
        (key) => key in window.app.$store.state.game.config
      )
    )
  ).toEqual([]);
});

test("nothing native is left in the online store", async ({ page }) => {
  await openApp(page);
  const { state, actions } = await page.evaluate(() => ({
    state: Object.keys(window.app.$store.state.online),
    actions: Object.keys(window.app.$store._actions),
  }));
  const removedState = [
    "playerGames",
    "gamesPrivate",
    "gamesPrivate_branches",
    "gamesOpen",
    "gamesMinePublic",
    "gamesMinePrivate",
    "gamesInvitedPublic",
    "gamesInvitedPrivate",
  ];
  expect(state.filter((key) => removedState.includes(key))).toEqual([]);
  const removedActions = [
    "CREATE_GAME",
    "JOIN_GAME",
    "MAKE_REQUEST",
    "WITHDRAW_REQUEST",
    "ACCEPT_REQUEST",
    "DECLINE_REQUEST",
    "REMOVE_GAME",
    "LISTEN_PRIVATE_GAMES",
  ].map((name) => `online/${name}`);
  expect(actions.filter((key) => removedActions.includes(key))).toEqual([]);
});
