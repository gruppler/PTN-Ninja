// @ts-check
/**
 * Helpers for online-play E2E specs. Assumes the Firebase emulators
 * (`yarn emulate`) and the dev server are running.
 */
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

/** Open the app and wait for the store and the online user */
async function openApp(page) {
  await page.goto("/");
  await page.waitForFunction(
    () =>
      window.app &&
      window.app.$store &&
      window.app.$store.state.online &&
      window.app.$store.state.online.initialized &&
      window.app.$store.state.online.user,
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

/** Open the app as an anonymous guest and return their uid */
async function signInAsGuest(page) {
  await openApp(page);
  return page.evaluate(() => window.app.$store.state.online.user.uid);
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

/**
 * Write a 5x5 game mirrored from takBot: its document and its root branch.
 * A ply is a string, or { ply, comments }. `players` are the raw Discord names,
 * `config` and `tags` are added to those the bot writes for a live game. `tps`
 * is the position the document gives, which isn't worked out from the plies.
 */
async function seedTakbotGame(
  id,
  {
    plies = [],
    hasEnded = false,
    result = "",
    discord = null,
    players = takbotPlayers(id),
    config = {},
    tags = {},
    tps = "x5/x5/x5/x5/x5 1 1",
  } = {}
) {
  takbotGames[id] = { discord, players, config, tags, tps };
  const [player1, player2] = players;
  const createdAt = new Date(Number(id.slice(0, 13)));
  const updatedAt = new Date();
  await setDocument(`gamesPublic/${id}`, {
    source: "takbot",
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
      drawOffer: null,
    },
    discord,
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

module.exports = {
  createAccount,
  customToken,
  deleteTakbotGame,
  seedTakbotGame,
  setDiscord,
  setTakbotPlies,
  takbotGameID,
  takbotPlayers,
  openApp,
  signIn,
  signInAsGuest,
  signInWithToken,
  AUTH,
  FIRESTORE,
  PROJECT,
};
