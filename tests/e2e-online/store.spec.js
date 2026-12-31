// @ts-check
const { test, expect } = require("@playwright/test");
const {
  openApp,
  seedTakbotGame,
  takbotGameID,
  AUTH,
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

/** Whoever the store says is signed in, from its first word on it */
async function watchUsers(page) {
  await page.addInitScript(() => {
    window.seenUsers = [];
    let app;
    Object.defineProperty(window, "app", {
      configurable: true,
      get: () => app,
      set: (value) => {
        if (!app) {
          value.$store.subscribe(({ type, payload }) => {
            if (type === "online/SET_USER") {
              window.seenUsers.push(payload && payload.uid);
            }
          });
        }
        app = value;
      },
    });
  });
}

const whoIsThere = (page) =>
  page.evaluate(() => {
    const { currentUser } = window.auth;
    const { initialized, user } = window.app.$store.state.online;
    return {
      initialized,
      user,
      currentUser: currentUser && currentUser.uid,
      seen: window.seenUsers,
    };
  });

/** The uids of the accounts Auth has stored in this browser */
function storedUsers() {
  const result = (request) =>
    new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  return (async () => {
    const database = await result(indexedDB.open("firebaseLocalStorageDb"));
    try {
      const records = await result(
        database
          .transaction("firebaseLocalStorage", "readonly")
          .objectStore("firebaseLocalStorage")
          .getAll()
      );
      return records.map(({ value }) => value?.uid).filter(Boolean);
    } finally {
      database.close();
    }
  })();
}

const NOBODY = { initialized: true, user: null, currentUser: null };

test("nobody is signed in until they choose to be", async ({ page }) => {
  await watchUsers(page);
  await openApp(page);
  expect(await whoIsThere(page)).toEqual({ ...NOBODY, seen: [null] });
  await page.waitForTimeout(1000);
  expect(await whoIsThere(page)).toEqual({ ...NOBODY, seen: [null] });
});

test("a guest session from before is signed out at start-up", async ({
  page,
}) => {
  await openApp(page);
  const options = await page.evaluate(() => window.auth.app.options);

  // Sign in as a guest on a page of the app's that doesn't load it
  await page.goto("/robots.txt");
  for (const file of ["firebase-app.js", "firebase-auth.js"]) {
    await page.addScriptTag({ path: require.resolve(`firebase/${file}`) });
  }
  const guest = await page.evaluate(
    async ({ options, url }) => {
      const auth = window.firebase.initializeApp(options).auth();
      auth.useEmulator(url);
      const { user } = await auth.signInAnonymously();
      return user.uid;
    },
    { options, url: AUTH }
  );
  // Stored, for the app to find
  await expect.poll(() => page.evaluate(storedUsers)).toEqual([guest]);

  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await watchUsers(page);
  await openApp(page);
  expect(await whoIsThere(page)).toEqual({ ...NOBODY, seen: [null] });
  await expect(page.locator(".q-notification.bg-negative")).toHaveCount(0);
  expect(errors).toEqual([]);

  // For good
  expect(await page.evaluate(storedUsers)).toEqual([]);
  await page.reload();
  await page.waitForFunction(
    () => window.app?.$store?.state.online?.initialized
  );
  expect(await whoIsThere(page)).toEqual({ ...NOBODY, seen: [null] });
});

test("signed out, what only an account can do says so", async ({ page }) => {
  await openApp(page);
  const reasons = await page.evaluate(async () => {
    const reasons = {};
    for (const [action, payload] of [
      ["REFRESH_USER"],
      ["UPDATE_ACCOUNT", { email: "a@example.com" }],
      ["VERIFY"],
      ["ADD_PASSWORD", { email: "a@example.com", password: "password123" }],
      ["REQUEST", { type: "chat", gameId: "1", payload: { text: "Hi" } }],
    ]) {
      reasons[action] = await window.app.$store
        .dispatch(`online/${action}`, payload)
        .then(
          () => null,
          (error) => error.message
        );
    }
    return reasons;
  });
  const reason = "Not signed in";
  expect(reasons).toEqual({
    REFRESH_USER: reason,
    UPDATE_ACCOUNT: reason,
    VERIFY: reason,
    ADD_PASSWORD: reason,
    REQUEST: reason,
  });
});

test("UNLISTEN(listenerPath) stops a LISTEN_DOC", async ({ page }) => {
  await openApp(page);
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
  await openApp(page);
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
