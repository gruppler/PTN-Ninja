// @ts-check
/**
 * Helpers for online-play E2E specs. Assumes the Firebase emulators
 * (`yarn emulate`) and the dev server are running.
 */
const { expect } = require("@playwright/test");

const AUTH = "http://localhost:9199";
const FIRESTORE = "http://localhost:4989";
const PROJECT = "ptn-ninja";

let counter = 0;

async function post(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await response.json();
  if (!response.ok) {
    throw new Error(`${url}: ${JSON.stringify(json)}`);
  }
  return json;
}

/** Create a registered account with a display name and a names/{name} doc */
async function createAccount(name) {
  const email = `${name.toLowerCase()}-${Date.now()}-${counter++}@example.com`;
  const password = "password123";
  const key = "key=fake-api-key";
  const { idToken, localId } = await post(
    `${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?${key}`,
    { email, password, returnSecureToken: true }
  );
  await post(
    `${AUTH}/identitytoolkit.googleapis.com/v1/accounts:update?${key}`,
    {
      idToken,
      displayName: name,
    }
  );
  const response = await fetch(
    `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/names/${encodeURIComponent(
      name.toLowerCase()
    )}`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer owner",
      },
      body: JSON.stringify({ fields: { uid: { stringValue: localId } } }),
    }
  );
  if (!response.ok) {
    throw new Error(`names write failed: ${await response.text()}`);
  }
  return { email, password, uid: localId };
}

/** Open the app and wait until it knows who's signed in, if anyone */
async function openApp(page, path = "/") {
  await page.goto(path);
  await page.waitForFunction(
    () =>
      window.app &&
      window.app.$store &&
      window.app.$store.state.online &&
      window.app.$store.state.online.initialized,
    null,
    { timeout: 30000 }
  );
}

/** Sign the page in with an account from createAccount */
async function signIn(page, account) {
  await openApp(page);
  await page.evaluate(
    ({ email, password }) =>
      window.auth.signInWithEmailAndPassword(email, password),
    account
  );
  await page.waitForFunction(
    (uid) => {
      const user = window.app.$store.state.online.user;
      return user && user.uid === uid;
    },
    account.uid,
    { timeout: 15000 }
  );
}

/** A JSON value in the Firestore REST API's form */
function toValue(value) {
  if (value === null || value === undefined) {
    return { nullValue: null };
  }
  if (value instanceof Date) {
    return { timestampValue: value.toISOString() };
  }
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map(toValue) } };
  }
  switch (typeof value) {
    case "boolean":
      return { booleanValue: value };
    case "number":
      return Number.isInteger(value)
        ? { integerValue: String(value) }
        : { doubleValue: value };
    case "object":
      return { mapValue: { fields: toFields(value) } };
    default:
      return { stringValue: String(value) };
  }
}

const toFields = (data) =>
  Object.fromEntries(
    Object.entries(data).map(([key, value]) => [key, toValue(value)])
  );

/** Write a whole document as takBot does, past the security rules */
async function setDocument(path, data) {
  const response = await fetch(
    `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/${path}`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer owner",
      },
      body: JSON.stringify({ fields: toFields(data) }),
    }
  );
  if (!response.ok) {
    throw new Error(`${path} write failed: ${await response.text()}`);
  }
}

/** A Discord account's public profile, as takBot and sign-in write it */
const seedProfile = (id, { name, avatar = null, connected = true }) =>
  setDocument(`profiles/${id}`, {
    name,
    avatar,
    connected,
    updatedAt: new Date(),
  });

/** Delete a seeded profile */
async function deleteProfile(id) {
  const response = await fetch(
    `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/profiles/${id}`,
    { method: "DELETE", headers: { Authorization: "Bearer owner" } }
  );
  if (!response.ok) {
    throw new Error(`profiles/${id} delete failed: ${await response.text()}`);
  }
}

/** Delete a seeded takBot game: its root branch and its document */
async function deleteTakbotGame(id) {
  for (const path of [`gamesPublic/${id}/branches/root`, `gamesPublic/${id}`]) {
    const response = await fetch(
      `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/${path}`,
      { method: "DELETE", headers: { Authorization: "Bearer owner" } }
    );
    if (!response.ok) {
      throw new Error(`${path} delete failed: ${await response.text()}`);
    }
  }
}

/**
 * Link a Discord account to an account as the server does: the claims on the
 * account and the discordLinks document. The claims reach a signed-in page
 * with its next token.
 */
async function setDiscord(uid, { id, name }) {
  const response = await fetch(
    `${AUTH}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:update`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer owner",
      },
      body: JSON.stringify({
        localId: uid,
        customAttributes: JSON.stringify({ discordId: id, discordName: name }),
      }),
    }
  );
  if (!response.ok) {
    throw new Error(`claims write failed: ${await response.text()}`);
  }
  await setDocument(`discordLinks/${id}`, {
    uid,
    username: name,
    displayName: name,
    avatar: null,
    linkedAt: new Date(),
  });
}

/** Link a Discord account to the signed-in page's account */
async function connectDiscord(page, id) {
  const uid = await page.evaluate(
    () => window.app.$store.state.online.user.uid
  );
  await setDiscord(uid, { id, name: `Discord ${id}` });
  await page.evaluate(async () => {
    await window.app.$store.dispatch("online/REFRESH_USER");
  });
  // Auth resolves before it has stored the new token, and a page loaded before
  // then would sign in with the old one, without the claim
  // (not waitForFunction, which takes a predicate's Promise as true)
  await expect
    .poll(() => page.evaluate(hasStoredDiscordId, id), { timeout: 10000 })
    .toBe(true);
}

/** Whether the token Auth has stored claims this Discord account */
function hasStoredDiscordId(id) {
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
      return records.some(({ value }) => {
        const token = value?.stsTokenManager?.accessToken;
        if (!token) {
          return false;
        }
        const payload = token.split(".")[1];
        const claims = JSON.parse(
          atob(payload.replace(/-/g, "+").replace(/_/g, "/"))
        );
        return claims.discordId === id;
      });
    } finally {
      database.close();
    }
  })();
}

/**
 * An account made by signing in with Discord, as the server makes them: it has
 * no email, password or name. Returns its uid.
 */
async function createDiscordAccount(discord) {
  const uid = `discord${Date.now()}${counter++}`;
  await post(
    `${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key`,
    { token: customToken(uid), returnSecureToken: true }
  );
  await setDiscord(uid, discord);
  return uid;
}

/** Click a square of the board, whichever way it's drawn */
async function clickSquare(page, coord) {
  // Once a panel that's opening has finished resizing the board
  await page.waitForTimeout(500);
  await page.mouse.move(5, 300);
  await page
    .locator(`.board-container .square[data-coord="${coord}"]`)
    .click({ force: true, timeout: 5000 });
}

/** A custom token for `uid`, unsigned, which the Auth emulator accepts */
function customToken(uid) {
  const encode = (data) =>
    Buffer.from(JSON.stringify(data)).toString("base64url");
  const iat = Math.floor(Date.now() / 1000);
  const issuer = `firebase-adminsdk@${PROJECT}.iam.gserviceaccount.com`;
  return [
    encode({ alg: "none", typ: "JWT" }),
    encode({
      iss: issuer,
      sub: issuer,
      aud: "https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit",
      iat,
      exp: iat + 3600,
      uid,
    }),
    "",
  ].join(".");
}

/**
 * Sign the page in with a custom token. Signing in to the account it already
 * has raises no auth event, so the store is told to read the user again.
 */
async function signInWithToken(page, token) {
  await page.evaluate(async (token) => {
    await window.auth.signInWithCustomToken(token);
    await window.app.$store.dispatch("online/REFRESH_USER");
  }, token);
}

/** A game id as takBot makes them: 13 digits of Date.now(), and more */
const takbotGameID = () => `${Date.now()}${100 + (counter++ % 900)}`;

/** The players of a seeded takBot game, with names no other game has */
const takbotPlayers = (id) => [`White${id}`, `Black${id}`];

// What each seeded game was given besides its plies and its ending
const takbotGames = {};
// All that each was last written with
const takbotWritten = {};

/**
 * Write a 5x5 game mirrored from takBot: its document and its root branch.
 * A ply is a string, or { ply, comments }. `players` are the raw Discord names,
 * `config` and `tags` are added to those the bot writes for a live game. `tps`
 * is the position the document gives, which isn't worked out from the plies. `drawOffer` is the
 * seat that has offered a draw, which a later write leaves out, as a move does.
 * `nextGameId` is added to `discord`: the game that took over its thread.
 */
async function seedTakbotGame(id, options = {}) {
  takbotWritten[id] = options;
  const {
    plies = [],
    hasEnded = false,
    result = "",
    discord = null,
    players = takbotPlayers(id),
    config = {},
    tags = {},
    tps = "x5/x5/x5/x5/x5 1 1",
    drawOffer = null,
    nextGameId = null,
    source = "takbot",
    updatedAt = new Date(),
  } = options;
  takbotGames[id] = { discord, players, config, tags, tps, nextGameId };
  const [player1, player2] = players;
  const createdAt = new Date(Number(id.slice(0, 13)));
  await setDocument(`gamesPublic/${id}`, {
    source,
    name: "",
    config: {
      isPrivate: false,
      isOpen: false,
      players: [null, null],
      discordIds: [null, null],
      playerNames: [player1, player2],
      flatCounts: true,
      stackCounts: true,
      showRoads: true,
      ...config,
    },
    tags: {
      player1,
      player2,
      size: 5,
      ...(hasEnded ? { result } : {}),
      ...tags,
    },
    state: {
      tps,
      plyIndex: plies.length,
      hasEnded,
      result,
      drawOffer,
    },
    discord: nextGameId ? { ...discord, nextGameId } : discord,
    createdBy: null,
    updatedBy: null,
    createdAt,
    updatedAt,
  });
  await setDocument(`gamesPublic/${id}/branches/root`, {
    parent: null,
    name: "root",
    uid: null,
    plies: plies.map((ply, index) => ({
      index,
      ...(typeof ply === "string" ? { ply } : ply),
    })),
    createdAt,
    updatedAt,
  });
}

/** Rewrite a seeded takBot game with these plies, as takBot does */
const setTakbotPlies = (id, plies, options = {}) =>
  seedTakbotGame(id, { ...takbotGames[id], plies, ...options });

/**
 * Write a chat message of a game's thread as takBot does, new or edited. Only
 * what has them stores `content`, `mentions`, `replyTo` and `images`
 */
const seedChat = (
  gameId,
  {
    id,
    discordId = "1",
    name = "Someone",
    avatar = null,
    text = "",
    createdAt = new Date(),
    plyIndex = null,
    editedAt = null,
    via = "discord",
    ...rich
  }
) =>
  setDocument(`chat/${id}`, {
    gameId,
    channelId: "2",
    discordId,
    name,
    avatar,
    text,
    createdAt,
    editedAt,
    plyIndex,
    via,
    ...rich,
  });

/** Delete a seeded chat message */
async function deleteChat(id) {
  const response = await fetch(
    `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/chat/${id}`,
    { method: "DELETE", headers: { Authorization: "Bearer owner" } }
  );
  if (!response.ok) {
    throw new Error(`chat/${id} delete failed: ${await response.text()}`);
  }
}

const fromValue = (value) => {
  if ("mapValue" in value) {
    return fromFields(value.mapValue.fields);
  }
  if ("arrayValue" in value) {
    return (value.arrayValue.values || []).map(fromValue);
  }
  if ("integerValue" in value) {
    return Number(value.integerValue);
  }
  return "nullValue" in value ? null : Object.values(value)[0];
};

const fromFields = (fields = {}) =>
  Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [key, fromValue(value)])
  );

/** The requests to takBot still waiting to be taken up, each with its id */
async function pendingRequests() {
  const results = await fetch(
    `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents:runQuery`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer owner",
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "requests" }],
          where: {
            fieldFilter: {
              field: { fieldPath: "status" },
              op: "EQUAL",
              value: { stringValue: "pending" },
            },
          },
        },
      }),
    }
  );
  if (!results.ok) {
    throw new Error(`requests query failed: ${await results.text()}`);
  }
  return (await results.json())
    .filter(({ document }) => document)
    .map(({ document }) => ({
      id: document.name.split("/").pop(),
      ...fromFields(document.fields),
    }));
}

/** Change a request's fields as takBot does, if it's still there */
async function updateRequest(id, data) {
  const mask = Object.keys(data)
    .map((key) => `updateMask.fieldPaths=${key}`)
    .join("&");
  const response = await fetch(
    `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/requests/${id}?${mask}&currentDocument.exists=true`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer owner",
      },
      body: JSON.stringify({ fields: toFields(data) }),
    }
  );
  if (!response.ok) {
    throw new Error(`request ${id} write failed: ${await response.text()}`);
  }
}

/**
 * Stand in for takBot: take up each pending request the handler answers, run
 * the answer's `apply`, then write its `status`, `reason` and `result`. A
 * request the handler returns nothing for is left pending, and one answered
 * "handling" is never finished. Returns a function that stops it.
 */
function answerRequests(handler) {
  let isStopped = false;
  const seen = new Set();
  const run = async () => {
    while (!isStopped) {
      for (const request of await pendingRequests()) {
        if (isStopped || seen.has(request.id)) {
          continue;
        }
        seen.add(request.id);
        const answer = await handler(request);
        if (!answer) {
          continue;
        }
        const { apply, ...fields } = answer;
        await updateRequest(request.id, { status: "handling" });
        if (apply) {
          await apply();
        }
        await updateRequest(request.id, fields);
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  };
  run().catch((error) => console.error(error));
  return () => {
    isStopped = true;
  };
}

/** A seek id as takBot makes them: 13 digits of Date.now(), and 4 hex ones */
const takbotSeekID = () =>
  `${Date.now()}${(0x1000 + (counter++ % 0xf000)).toString(16)}`;

const SEEK_TTL = 6048e5;

// What each seeded seek holds
const takbotSeeks = {};

/**
 * Write a game put up for anyone to take, as takBot does: an open one, unless
 * `fields` say it's joined. `params` holds only the options that were given.
 * Seeded again, it keeps the fields it had.
 */
async function seedSeek(id, fields = {}) {
  const createdAt = fields.createdAt || new Date();
  takbotSeeks[id] = {
    discordId: "1",
    name: "Someone",
    avatar: null,
    guildId: "1",
    channelId: "2",
    messageId: "3",
    params: {},
    status: "open",
    createdAt,
    expiresAt: new Date(createdAt.getTime() + SEEK_TTL),
    ...takbotSeeks[id],
    ...fields,
  };
  await setDocument(`seeks/${id}`, takbotSeeks[id]);
}

/**
 * Expect the open question to be the app's own kind (`prompt`), with a dark
 * theme's background and a light one's rather than Quasar's for a dialog
 */
async function expectThemedQuestion(page) {
  const card = page.locator(".q-dialog-plugin");
  await expect(card).toHaveClass(/\bbg-ui\b/);
  const setTheme = (id) =>
    page.evaluate(
      (id) => window.app.$store.dispatch("ui/SET_UI", ["themeID", id]),
      id
    );
  const original = await page.evaluate(
    () => window.app.$store.state.ui.themeID
  );
  const QUASAR = ["rgb(255, 255, 255)", "rgb(29, 29, 29)", "rgb(66, 66, 66)"];
  for (const id of ["classic", "paper"]) {
    await setTheme(id);
    const ui = await page.evaluate(() => {
      const el = document.body.appendChild(document.createElement("i"));
      el.style.backgroundColor = window.app.$store.state.ui.theme.colors.ui;
      const { backgroundColor } = getComputedStyle(el);
      el.remove();
      return backgroundColor;
    });
    expect(QUASAR).not.toContain(ui);
    await expect(card, id).toHaveCSS("background-color", ui);
  }
  await setTheme(original);
}

const SIGN_IN_TO_ANALYZE = /Sign in with Discord to analyze/;

/**
 * Expect the drawer to say nothing of signing in above its tabs, and the chat to
 * ask for it, or not, where a signed-in user has the input: under the messages,
 * at the bottom of the drawer. Leaves the Chat tab open
 */
async function expectChatSignIn(page, isOffered = true) {
  await page.evaluate(async () => {
    const { dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", ["showText", true]);
    await dispatch("ui/SET_UI", ["textTab", "chat"]);
  });
  const drawer = page.locator("#right-drawer");
  const chat = drawer.locator('[data-test="discord-chat"]');
  await expect(chat).toBeVisible();
  const line = drawer.getByText("Sign in with Discord to chat.");
  const button = drawer.getByRole("button", { name: "Sign in with Discord" });
  await expect(line).toHaveCount(isOffered ? 1 : 0);
  await expect(button).toHaveCount(isOffered ? 1 : 0);
  await expect(drawer.getByText(SIGN_IN_TO_ANALYZE)).toHaveCount(0);
  if (!isOffered) {
    return;
  }
  // Past the drawer's and the tab's transitions
  await expect(async () => {
    const [tab, messages, text, press] = await Promise.all(
      [chat, chat.locator(".scroll"), line, button].map((part) =>
        part.boundingBox()
      )
    );
    const end = messages.y + messages.height;
    expect(text.y).toBeGreaterThanOrEqual(end);
    expect(press.y).toBeGreaterThanOrEqual(text.y + text.height);
    const gap = tab.y + tab.height - (press.y + press.height);
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThanOrEqual(16);
  }).toPass({ timeout: 10000 });
}

/** Delete a seeded seek, as takBot does when it's cancelled or expires */
async function deleteSeek(id) {
  delete takbotSeeks[id];
  const response = await fetch(
    `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/seeks/${id}`,
    { method: "DELETE", headers: { Authorization: "Bearer owner" } }
  );
  if (!response.ok) {
    throw new Error(`seeks/${id} delete failed: ${await response.text()}`);
  }
}

/** Delete every seek: the app lists them all, so a test needs the rest gone */
async function clearSeeks() {
  const response = await fetch(
    `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/seeks?pageSize=300`,
    { headers: { Authorization: "Bearer owner" } }
  );
  if (!response.ok) {
    throw new Error(`seeks list failed: ${await response.text()}`);
  }
  const { documents = [] } = await response.json();
  await Promise.all(
    documents.map(({ name }) => deleteSeek(name.split("/").pop()))
  );
}

/**
 * Stand in for takBot for one Discord account's requests about seeks: post one
 * (a newGame without an opponent), join one or cancel one. Returns the requests
 * taken up, and a function that stops it.
 */
function answerSeekRequests(discordId) {
  const requests = [];
  const unavailable = { status: "rejected", reason: "Seek unavailable" };
  const answers = {
    newGame: ({ payload }) => {
      const { color, opponentId, ...params } = payload;
      if (opponentId) {
        return null;
      }
      const seekId = takbotSeekID();
      return {
        status: "done",
        result: { seekId, channelId: "2", messageId: "3", listed: true },
        apply: () =>
          seedSeek(seekId, {
            discordId,
            params: color && color !== "random" ? { color, ...params } : params,
          }),
      };
    },
    joinSeek: ({ payload: { seekId } }) => {
      const seek = takbotSeeks[seekId];
      if (!seek || seek.status !== "open") {
        return unavailable;
      }
      if (seek.discordId === discordId) {
        return { status: "rejected", reason: "That's your own game" };
      }
      const gameId = takbotGameID();
      return {
        status: "done",
        result: { gameId, channelId: "4" },
        apply: async () => {
          await seedTakbotGame(gameId, {
            config: { discordIds: [seek.discordId, discordId] },
          });
          await seedSeek(seekId, {
            status: "joined",
            gameId,
            joinedName: `Discord ${discordId}`,
            joinedAt: new Date(),
          });
        },
      };
    },
    cancelSeek: ({ payload: { seekId } }) =>
      takbotSeeks[seekId]?.discordId === discordId
        ? { status: "done", apply: () => deleteSeek(seekId) }
        : unavailable,
  };
  const stop = answerRequests((request) => {
    if (request.discordId !== discordId || !answers[request.type]) {
      return null;
    }
    const answer = answers[request.type](request);
    if (answer) {
      requests.push(request);
    }
    return answer;
  });
  return { requests, stop };
}

/**
 * Stand in for takBot for one Discord account's requests for a new game in a
 * finished game's thread (a newGame with a gameId). It refuses what takBot
 * does; otherwise it starts the game in the same channel and marks the finished
 * one as followed. Returns the requests taken up, and a function that stops it.
 */
function answerFollowRequests(discordId) {
  const requests = [];
  const refuse = (reason) => ({ status: "rejected", reason });
  const stop = answerRequests((request) => {
    const { type, gameId, payload } = request;
    if (
      request.discordId !== discordId ||
      type !== "newGame" ||
      gameId === null
    ) {
      return null;
    }
    requests.push(request);
    const { opponentId, color, size, ...options } = payload;
    if (!opponentId) {
      return refuse("Invalid request");
    }
    const game = takbotWritten[gameId];
    const players = game?.config?.discordIds || [];
    if (
      !game?.discord?.exists ||
      [...players].sort().join() !== [discordId, opponentId].sort().join()
    ) {
      return refuse("Game unavailable");
    }
    if (!game.hasEnded || game.nextGameId) {
      return refuse("There's a game in progress!");
    }
    const newId = takbotGameID();
    const { channelId } = game.discord;
    const tags = Object.fromEntries(
      ["komi", "opening", "flats", "caps", "flats1", "caps1", "flats2", "caps2"]
        .filter((key) => options[key] !== undefined)
        .map((key) => [key, options[key]])
    );
    return {
      status: "done",
      result: { gameId: newId, channelId },
      apply: async () => {
        await seedTakbotGame(newId, {
          config: {
            discordIds:
              color === "black"
                ? [opponentId, discordId]
                : [discordId, opponentId],
          },
          tags: { size, ...tags },
          tps: `${Array(size).fill(`x${size}`).join("/")} 1 1`,
          discord: game.discord,
        });
        await seedTakbotGame(gameId, { ...game, nextGameId: newId });
      },
    };
  });
  return { requests, stop };
}

module.exports = {
  answerFollowRequests,
  answerRequests,
  answerSeekRequests,
  clearSeeks,
  clickSquare,
  connectDiscord,
  createAccount,
  createDiscordAccount,
  customToken,
  deleteChat,
  deleteProfile,
  deleteSeek,
  deleteTakbotGame,
  seedChat,
  seedProfile,
  seedSeek,
  seedTakbotGame,
  setDiscord,
  setTakbotPlies,
  takbotGameID,
  takbotPlayers,
  takbotSeekID,
  expectChatSignIn,
  expectThemedQuestion,
  openApp,
  pendingRequests,
  signIn,
  signInWithToken,
  AUTH,
  FIRESTORE,
  PROJECT,
};
