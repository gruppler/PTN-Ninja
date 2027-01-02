import { firebase, auth, db } from "../../boot/firebase.js";
import { i18n } from "../../boot/i18n";
import router from "../../router";
import { generateName, isDefaultName } from "../../Game/base";
import { isMirrored, plyWithNotes, seatFor, turnOf } from "../../Game/online";
import { USER_NOTE_PREFIX } from "../../Game/PTN/Comment";
import Tag from "../../Game/PTN/Tag";
import { cloneDeep, isEqual, omit, pick } from "lodash";
import { forgetSeek, rememberSeek, rememberedSeeks } from "./openSeeks";
import {
  call,
  notifyError,
  notifyHint,
  gameConverter,
  branchConverter,
  seekConverter,
} from "../../utilities";
export { LISTEN_DOC, LISTEN_COLLECTION } from "../../utilities";

// The Firestore collections of public games and of requests to takBot. Staging
// reads its own copy of the games mirrored from takBot, under a prefix set in
// the environment or .env. Only the paths change: the Vuex state keys are the
// same.
const GAMES_PUBLIC = `${process.env.GAMES_PREFIX || ""}gamesPublic`;
const REQUESTS = `${process.env.GAMES_PREFIX || ""}requests`;
const PROFILES = `${process.env.GAMES_PREFIX || ""}profiles`;
const CHAT = `${process.env.GAMES_PREFIX || ""}chat`;
const SEEKS = `${process.env.GAMES_PREFIX || ""}seeks`;
if (process.env.GAMES_PREFIX) {
  console.info(`Public online games: ${GAMES_PUBLIC}`);
}

// What dismisses each notice up that the user's open game was joined, by the
// online state of its store
const joinedNotices = new WeakMap();

// One init promise per store instance (`this` in an action is the store)
const initPromises = new WeakMap();

// The accounts whose stored token was reported as unreadable
const unreadableTokens = new WeakSet();

// The claims of the token the SDK has stored, for when it can't be renewed. One
// that can't be read has none, rather than keeping the app from starting
const storedClaims = (user) => {
  try {
    const payload = user.toJSON().stsTokenManager.accessToken.split(".")[1];
    const binary = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch (error) {
    if (!unreadableTokens.has(user)) {
      unreadableTokens.add(user);
      console.error("Couldn't read the stored token:", error);
    }
    return {};
  }
};

// Commit an account, or null for nobody: a spectator of every online game
const commitAccount = ({ commit, dispatch, state }, account) => {
  const previous = state.user;
  commit("SET_USER", account);
  // What they were told of their own open games isn't for anyone else
  if (
    previous &&
    (previous.uid !== account?.uid || previous.discordId !== account?.discordId)
  ) {
    joinedNotices.get(state)?.forEach((dismiss) => dismiss());
  }
  // Their seats in the open games, which a new Discord account changes
  commit("game/UPDATE_ONLINE_PLAYERS", account, { root: true });
  dispatch("LISTEN_MY_SEEKS");
};

// Commit the signed-in account, with its Discord account as its token says, or
// that there's none. Returns whether an account was committed
const commitUser = async (context) => {
  const user = auth.currentUser;
  if (!user) {
    commitAccount(context, null);
    return false;
  }
  let claims;
  try {
    ({ claims } = await user.getIdTokenResult());
  } catch (error) {
    // Offline with an expired token
    claims = storedClaims(user);
  }
  // Someone else signed in meanwhile, and is committed in their turn
  if (auth.currentUser !== user) {
    return false;
  }
  const account = {
    ...pick(user, ["uid", "email", "emailVerified", "displayName"]),
    discordId: claims.discordId || null,
    discordName: claims.discordName || null,
    hasPassword: user.providerData.some(
      ({ providerId }) => providerId === "password"
    ),
  };
  commitAccount(context, account);
  return true;
};

// The signed-in user, for what only an account can do
const requireUser = () => {
  if (!auth.currentUser) {
    throw new Error("Not signed in");
  }
  return auth.currentUser;
};

// Learn who is signed in, if anyone, and follow the current game from then on
export const INIT = function (context) {
  const { commit, dispatch, rootState } = context;
  if (initPromises.has(this)) {
    return initPromises.get(this);
  }
  let unsubscribe = null;
  const promise = new Promise((resolve, reject) => {
    unsubscribe = auth.onAuthStateChanged(async (user) => {
      try {
        if (
          user &&
          storedClaims(user).firebase?.sign_in_provider === "anonymous"
        ) {
          // Left from when visitors were signed in as guests. Being signed out
          // comes back here
          await auth.signOut();
          return;
        }
        if (!user) {
          commitAccount(context, null);
        } else if (!(await commitUser(context))) {
          return;
        }
        const config = rootState.game && rootState.game.config;
        if (config && config.isOnline && config.id) {
          dispatch("LISTEN_GAME", { id: config.id });
        }
        commit("INIT");
        resolve();
      } catch (error) {
        console.error(error);
        reject(error);
      }
    });
  });
  initPromises.set(this, promise);
  // On failure, drop the listener and the cache so the next INIT retries
  promise.catch(() => {
    if (typeof unsubscribe === "function") unsubscribe();
    if (initPromises.get(this) === promise) initPromises.delete(this);
  });
  return promise;
};

// Read the account again with a new token, after anything that changes its
// claims, name or providers. A new token alone doesn't bring the name.
export const REFRESH_USER = async (context) => {
  const user = requireUser();
  await user.reload();
  await user.getIdToken(true);
  await commitUser(context);
};

// The sign-ins under way at Discord: [{ state, returnTo, at }], in localStorage,
// as Discord may send the person back to another tab. Each tab can have its own
const DISCORD_REQUESTS = "discordAuth";

// How long there is to finish one
const DISCORD_REQUEST_MS = 10 * 60 * 1000;

const discordRedirectURI = () => `${window.location.origin}/auth/discord`;

// The app's public id at Discord. In development it can be set on the window,
// for tests.
const discordClientID = () =>
  process.env.DEV && window.discordClientID !== undefined
    ? window.discordClientID
    : process.env.DISCORD_CLIENT_ID;

const readDiscordRequests = () => {
  try {
    const stored = JSON.parse(localStorage.getItem(DISCORD_REQUESTS));
    return Array.isArray(stored) ? stored.filter(Boolean) : [];
  } catch (error) {
    return [];
  }
};

// One from later than now can't be trusted to expire
const isCurrentRequest = ({ at }) => {
  const age = Date.now() - at;
  return age >= 0 && age < DISCORD_REQUEST_MS;
};

// Store these requests in place of those stored, without the expired ones
const writeDiscordRequests = (requests) => {
  const current = requests.filter(isCurrentRequest);
  if (current.length) {
    localStorage.setItem(DISCORD_REQUESTS, JSON.stringify(current));
  } else {
    localStorage.removeItem(DISCORD_REQUESTS);
  }
};

// The stored request with this state, if any, expired or not. It's good for one
// attempt only; an unknown state leaves the others as they are
const takeDiscordRequest = (state) => {
  const requests = readDiscordRequests();
  const request = state && requests.find((request) => request.state === state);
  writeDiscordRequests(requests.filter((other) => other !== request));
  return request || null;
};

// Leave for Discord, to sign in with it or connect it to this account.
// `returnTo` is the route to come back to.
export const DISCORD_START = async (
  context,
  { returnTo = "/account" } = {}
) => {
  const clientID = discordClientID();
  if (!clientID) {
    throw new Error("Discord unavailable");
  }
  const state = Array.from(
    window.crypto.getRandomValues(new Uint8Array(16)),
    (byte) => byte.toString(16).padStart(2, "0")
  ).join("");
  writeDiscordRequests([
    ...readDiscordRequests(),
    { state, returnTo, at: Date.now() },
  ]);
  const query = new URLSearchParams({
    client_id: clientID,
    response_type: "code",
    scope: "identify",
    redirect_uri: discordRedirectURI(),
    state,
  });
  window.location.assign(`https://discord.com/oauth2/authorize?${query}`);
};

// Finish what DISCORD_START began, with what Discord sent back. Errors carry
// the request's `returnTo`, if there was one.
export const DISCORD_FINISH = async (
  context,
  { code, state, error: discordError } = {}
) => {
  const { dispatch, state: online } = context;
  const request = takeDiscordRequest(state);
  const returnTo = request && request.returnTo;
  try {
    // Only the answer to a request made here is used: anyone can send someone
    // to the return address with a code of their own, to sign them in to the
    // sender's account or connect the sender's Discord to theirs
    if (!request || !isCurrentRequest(request)) {
      throw new Error("Discord sign-in expired");
    }
    if (discordError === "access_denied") {
      throw new Error("Discord sign-in cancelled");
    }
    if (discordError || !code) {
      throw new Error("Discord unavailable");
    }
    await dispatch("INIT");
    const { result, token, name, discordId, discordName } = await call(
      "discordAuth",
      { code, redirectUri: discordRedirectURI() }
    );
    if (result === "signedIn") {
      await auth.signInWithCustomToken(token);
    }
    // Connecting changes the account already signed in, which raises no auth
    // event
    try {
      await dispatch("REFRESH_USER");
    } catch (error) {
      // Signed in or connected all the same
      console.error("Failed to refresh the user:", error.code);
      if (result === "signedIn") {
        await commitUser(context);
      } else if (online.user) {
        // The token doesn't say yet, but the server did
        commitAccount(context, {
          ...online.user,
          discordId: discordId || online.user.discordId,
          discordName,
        });
      }
    }
    return { result, name, returnTo };
  } catch (error) {
    error.returnTo = returnTo;
    throw error;
  }
};

export const DISCORD_DISCONNECT = async ({ dispatch }) => {
  await call("discordDisconnect");
  await dispatch("REFRESH_USER");
};

// Give a Discord-created account its one player name, and return it
export const CLAIM_NAME = async ({ commit, dispatch, state }, name) => {
  const { name: claimed } = await call("claimName", { name });
  try {
    await dispatch("REFRESH_USER");
  } catch (error) {
    // The name is theirs all the same
    console.error("Failed to refresh the user:", error.code);
    if (state.user) {
      commit("SET_USER", { ...state.user, displayName: claimed });
    }
  }
  return claimed;
};

// Give an account that signs in only with Discord an email and password too
export const ADD_PASSWORD = async (context, { email, password }) => {
  await requireUser().linkWithCredential(
    firebase.auth.EmailAuthProvider.credential(email, password)
  );
  try {
    await context.dispatch("REFRESH_USER");
  } catch (error) {
    // The password is added all the same
    console.error("Failed to refresh the user:", error.code);
    await commitUser(context);
  }
};

export const USER_EXISTS = async (context, name) => {
  let nameSnapshot = await db
    .collection("names")
    .doc(name.trim().toLowerCase())
    .get();
  return nameSnapshot.exists;
};

// Create an account with a name. One name per account: the names doc must
// match the display name in the user's ID token, so the profile is set and
// the token refreshed before the name is claimed.
export const REGISTER = async (context, { email, password, name }) => {
  name = name.trim();
  // Check name uniqueness
  const nameDoc = db.collection("names").doc(name.toLowerCase());
  let nameSnapshot = await nameDoc.get();
  if (nameSnapshot.exists) {
    throw new Error("Player exists");
  } else {
    // Create account
    const { user } = await auth.createUserWithEmailAndPassword(email, password);
    await user.updateProfile({
      displayName: name,
    });
    // Refresh the token so rules see the display name
    await user.getIdToken(true);
    // Claim the name
    await nameDoc.set({ uid: user.uid });
    await commitUser(context);
  }
};

export const LOG_IN = async (context, { email, password }) => {
  let { user } = await auth.signInWithEmailAndPassword(email, password);
  // The account is in the store by the time this resolves
  await commitUser(context);
  return user;
};

export const LOG_OUT = async (context) => {
  await auth.signOut();
  commitAccount(context, null);
};

export const UPDATE_ACCOUNT = async (context, { email, password }) => {
  const user = requireUser();
  try {
    if (email) {
      await user.updateEmail(email);
    }
    if (password) {
      await user.updatePassword(password);
    }
  } finally {
    // The email may have changed even if the password was refused
    await commitUser(context);
  }
};

export const RESET_PASSWORD = (context, email) => {
  return auth.sendPasswordResetEmail(email);
};

export const VERIFY = async () => {
  await requireUser().sendEmailVerification();
};

export const VERIFY_EMAIL = (context, oobCode) => {
  return auth.applyActionCode(oobCode);
};

export const VERIFY_PASSWORD_RESET_CODE = (context, oobCode) => {
  return auth.verifyPasswordResetCode(oobCode);
};

// Give an account back the email address it had, by the code sent there. It's
// the code's account, whoever is signed in here, if anyone
export const RECOVER_EMAIL = async ({ dispatch }, oobCode) => {
  const { email } = (await auth.checkActionCode(oobCode)).data;
  await auth.applyActionCode(oobCode);
  if (auth.currentUser) {
    try {
      await dispatch("REFRESH_USER");
    } catch (error) {
      // The address is restored all the same
      console.error("Failed to refresh the user:", error.code);
    }
  }
  return email;
};

export const SET_PASSWORD = (context, { oobCode, password }) => {
  return auth.confirmPasswordReset(oobCode, password);
};

// DISCORD PROFILES

// The most profiles to choose an opponent from
const MAX_PROFILES = 500;

// The profile reads under way, per store instance, by Discord id
const avatarReads = new WeakMap();

// Read a Discord account's avatar into the store, once: whoever shows it asks
export const LOAD_AVATAR = function ({ commit, dispatch, state }, discordId) {
  if (!discordId || state.avatars[discordId] !== undefined) {
    return Promise.resolve();
  }
  if (!avatarReads.has(this)) {
    avatarReads.set(this, new Map());
  }
  const reads = avatarReads.get(this);
  if (!reads.has(discordId)) {
    const read = async () => {
      try {
        // Not before SET_USER, which forgets the user's own avatar
        await dispatch("INIT");
        const profile = await db.collection(PROFILES).doc(discordId).get();
        commit("SET_AVATARS", {
          [discordId]: (profile.exists && profile.data().avatar) || null,
        });
      } catch (error) {
        console.warn("Couldn't read a Discord profile:", error.code);
      } finally {
        reads.delete(discordId);
      }
    };
    reads.set(discordId, read());
  }
  return reads.get(discordId);
};

// The Discord accounts that can be challenged, the latest seen first
export const LOAD_PROFILES = async ({ commit, dispatch }) => {
  await dispatch("INIT");
  const snapshot = await db
    .collection(PROFILES)
    .orderBy("updatedAt", "desc")
    .limit(MAX_PROFILES)
    .get();
  const profiles = snapshot.docs.map((doc) => {
    const { name, avatar } = doc.data();
    return { id: doc.id, name: name || doc.id, avatar: avatar || null };
  });
  commit(
    "SET_AVATARS",
    Object.fromEntries(profiles.map(({ id, avatar }) => [id, avatar]))
  );
  return profiles;
};

// The new Discord game being started, and the game whose thread it's for, if
// any, per store (`this` in an action is the store)
const discordStarts = new WeakMap();

// Have takBot start a game against another Discord member, and open it. Without
// an `opponentId`, takBot puts it up for anyone to take instead: it resolves
// with the seek's id, and whether takBot lists it (`listed`), and opens nothing.
// With a `gameId`, it's started in that finished game's thread, against its other
// player. Only one is started at a time: asked while that's under way, it's the
// same one, whatever was asked for (state.isStartingDiscordGame). It needs a
// payload, so that nothing is put up for anyone by a call that leaves it out
export const START_DISCORD_GAME = function (
  { commit, dispatch },
  { gameId = null, ...payload }
) {
  if (!discordStarts.has(this)) {
    // It has been taken up, so there's no rematch left to offer
    rematchNotices.get(this)?.get(gameId)?.();
    const start = async () => {
      try {
        const result = await dispatch("REQUEST", {
          type: "newGame",
          gameId,
          payload,
          // It makes a thread and posts a board first
          timeout: takbotTimeout(30000),
        });
        if (result.seekId) {
          return pick(result, ["seekId", "listed"]);
        }
        await dispatch("OPEN_DISCORD_GAME", result.gameId);
      } catch (error) {
        // Put up for anyone, there's no game to check before asking again
        if (error.message === TAKBOT_DELAYED && !payload.opponentId) {
          throw new Error(TAKBOT_DELAYED_POST);
        }
        throw error;
      } finally {
        discordStarts.delete(this);
        commit("SET_STARTING_DISCORD_GAME", false);
      }
    };
    commit("SET_STARTING_DISCORD_GAME", true);
    discordStarts.set(this, { gameId, started: start() });
  }
  return discordStarts.get(this).started;
};

// Follow the start under way, as START_DISCORD_GAME resolves, or null if none is
export const FOLLOW_DISCORD_START = function () {
  return discordStarts.has(this) ? discordStarts.get(this).started : null;
};

// SEEKS: games put up in Discord for anyone to take. takBot mirrors them

const SEEKS_LISTENER = "seeks/open";
const MY_SEEKS_LISTENER = "mySeeks:";

// The most seeks to list
const MAX_SEEKS = 50;

// What next drops the expired seeks, per store (`this` in an action is the
// store), and how long it may wait: timers stand still while a device sleeps
const seekTimers = new WeakMap();
const MAX_SEEK_WAIT = 60000;

// Drop the open seeks whose time has passed, now and as it passes: takBot can
// take an hour to delete them, and a query's results don't change with the time
export const DROP_EXPIRED_SEEKS = function ({ commit, dispatch, state }) {
  clearTimeout(seekTimers.get(this));
  const now = Date.now();
  let next = Infinity;
  ["seeks", "mySeeks"].forEach((stateKey) => {
    Object.values(state[stateKey]).forEach(({ id, status, expiresAt }) => {
      if (status !== "open") {
        return;
      }
      if (expiresAt <= now) {
        commit("REMOVE", { stateKey, stateID: id });
      } else {
        next = Math.min(next, expiresAt);
      }
    });
  });
  if (next < Infinity) {
    seekTimers.set(
      this,
      setTimeout(
        () => dispatch("DROP_EXPIRED_SEEKS"),
        Math.min(next - now, MAX_SEEK_WAIT)
      )
    );
  }
};

// Follow the open seeks, until UNLISTEN_SEEKS. `next` is called as they change,
// with them and the snapshot's metadata. The query is the one the (status,
// expiresAt DESC) index serves: the emulator answers any other, and the deployed
// database doesn't
export const LISTEN_SEEKS = function (
  { dispatch },
  { next, error = console.error } = {}
) {
  dispatch("UNLISTEN_SEEKS");
  return dispatch("LISTEN_COLLECTION", {
    converter: seekConverter,
    path: SEEKS,
    stateKey: "seeks",
    listenerPath: SEEKS_LISTENER,
    where: [
      ["status", "==", "open"],
      ["expiresAt", ">", new Date()],
    ],
    pagination: { sortBy: "expiresAt", descending: true },
    limit: MAX_SEEKS,
    next: (seeks, metadata) => {
      dispatch("DROP_EXPIRED_SEEKS");
      if (next) {
        next(seeks, metadata);
      }
    },
    error,
  });
};

export const UNLISTEN_SEEKS = ({ commit, dispatch }) => {
  dispatch("UNLISTEN", SEEKS_LISTENER);
  commit("CLEAR_LIST", "seeks");
};

// Say who joined the user's seek, once, if this device saw it open and its game
// is neither on the board nor over
const announceJoinedSeek = async (
  store,
  context,
  discordId,
  { id, gameId, joinedName }
) => {
  const { rootState, state } = context;
  const isShown = () => rootState.game.config?.id === gameId;
  const isStillUser = () => state.user?.discordId === discordId;
  // (kept for when they're back)
  if (!isStillUser()) {
    return;
  }
  if (!forgetSeek(discordId, id) || !gameId || isShown()) {
    return;
  }
  // (without it, whether the game is over isn't known)
  const game = await loadDoc(gamePath(gameId), gameConverter).catch(
    console.error
  );
  if (game?.state?.hasEnded || isShown()) {
    return;
  }
  if (isStillUser()) {
    offerJoinedGame(store, context, gameId, joinedName);
  } else {
    rememberSeek(discordId, id);
  }
};

// Learn what became of the seeks this device saw the user have open, and
// remember those that are open now
const followOpenSeeks = (store, context, cached) => {
  const { state } = context;
  const { discordId } = state.user;
  const settle = (seek) => {
    if (seek.status === "joined") {
      announceJoinedSeek(store, context, discordId, seek);
    } else if (seek.expiresAt <= Date.now()) {
      forgetSeek(discordId, seek.id);
    } else {
      rememberSeek(discordId, seek.id);
    }
  };
  Object.values(state.mySeeks).forEach((seek) => {
    // What the device has as open may have been joined since
    if (!cached || seek.status === "joined") {
      settle(seek);
    }
  });
  if (cached) {
    return;
  }
  rememberedSeeks(discordId)
    .filter((id) => !state.mySeeks[id])
    .forEach(async (id) => {
      try {
        const seek = await loadDoc(`${SEEKS}/${id}`, seekConverter);
        if (seek) {
          settle(seek);
        } else {
          forgetSeek(discordId, id);
        }
      } catch (error) {
        // It's looked for again next time
        console.error(error);
      }
    });
};

// What follows the user's seeks anew after an error, per store (`this` in an
// action is the store), and how long after
const mySeeksRetries = new WeakMap();
const MY_SEEKS_RETRY = 30000;

// Follow the seeks the user's Discord account put up, if it has one and they
// aren't followed already, and no other account's. After an error it's tried
// again once (`isRetry`), and then not until the account is next read
export const LISTEN_MY_SEEKS = function (context, { isRetry = false } = {}) {
  const { commit, dispatch, state } = context;
  clearTimeout(mySeeksRetries.get(this));
  const discordId = state.user?.discordId;
  const listenerPath = discordId && MY_SEEKS_LISTENER + discordId;
  Object.keys(state.listeners)
    .filter((key) => key.startsWith(MY_SEEKS_LISTENER) && key !== listenerPath)
    .forEach((key) => dispatch("UNLISTEN", key));
  if (!discordId || state.listeners[listenerPath]) {
    return;
  }
  // What an earlier listener left may be gone: a new one wouldn't say so
  commit("CLEAR_LIST", "mySeeks");
  return dispatch("LISTEN_COLLECTION", {
    converter: seekConverter,
    path: SEEKS,
    stateKey: "mySeeks",
    listenerPath,
    // Equality alone needs no index of its own. Ordering it would
    where: ["discordId", "==", discordId],
    limit: MAX_SEEKS,
    next: (seeks, metadata) => {
      followOpenSeeks(this, context, metadata?.fromCache);
      dispatch("DROP_EXPIRED_SEEKS");
    },
    // Dropped, so that it can be followed again
    error: (error) => {
      console.error(error);
      dispatch("UNLISTEN", listenerPath);
      if (!isRetry) {
        mySeeksRetries.set(
          this,
          setTimeout(
            () => dispatch("LISTEN_MY_SEEKS", { isRetry: true }),
            MY_SEEKS_RETRY
          )
        );
      }
    },
  });
};

// What takBot is being asked about a seek, per store (`this` in an action is the
// store): `{ id, answer }` by the state key that holds the seek's id meanwhile
const seekRequests = new WeakMap();

// Ask takBot about a seek, one at a time of each kind. Asked again for the same
// seek meanwhile, it's the same request. For another, it's refused
const askAboutSeek = (store, { commit }, stateKey, id, ask) => {
  if (!seekRequests.has(store)) {
    seekRequests.set(store, {});
  }
  const requests = seekRequests.get(store);
  if (requests[stateKey]) {
    return requests[stateKey].id === id
      ? requests[stateKey].answer
      : Promise.reject(new Error("takBot busy"));
  }
  const start = async () => {
    try {
      await ask();
    } finally {
      delete requests[stateKey];
      commit("SET_ASKED_SEEK", { stateKey, id: null });
    }
  };
  commit("SET_ASKED_SEEK", { stateKey, id });
  requests[stateKey] = { id, answer: start() };
  return requests[stateKey].answer;
};

// Have takBot start the game of someone's seek, and open it
export const JOIN_SEEK = function (context, id) {
  const { dispatch } = context;
  return askAboutSeek(this, context, "joiningSeek", id, async () => {
    const result = await dispatch("REQUEST", {
      type: "joinSeek",
      payload: { seekId: id },
      // It makes a thread and posts a board first
      timeout: takbotTimeout(30000),
    }).catch(rewordDelay(TAKBOT_DELAYED_JOIN));
    await dispatch("OPEN_DISCORD_GAME", result.gameId);
  });
};

// Have takBot take the user's own seek down. It leaves through the listeners
export const CANCEL_SEEK = function (context, id) {
  return askAboutSeek(this, context, "cancellingSeek", id, () =>
    context
      .dispatch("REQUEST", {
        type: "cancelSeek",
        payload: { seekId: id },
      })
      .catch(rewordDelay(TAKBOT_DELAYED_CANCEL))
  );
};

// GAMES

// Refusals that asking again won't change; anything else (an outage, a
// timeout, a network error, a lapsed sign-in) is worth retrying
const REFUSALS = [
  "failed-precondition",
  "invalid-argument",
  "not-found",
  "permission-denied",
];

const isRefusal = (error) =>
  Boolean(
    error &&
      typeof error.code === "string" &&
      REFUSALS.includes(error.code.replace(/^functions\//, ""))
  );

// TAKBOT REQUESTS

const TAKBOT_UNAVAILABLE = "takBot unavailable";
// takBot has the request, and may still carry it out
const TAKBOT_DELAYED = "takBot delayed";
// The same, of a game put up for anyone to take, of joining one, and of taking
// one down: each says where to look before asking again
const TAKBOT_DELAYED_POST = "takBot delayed post";
const TAKBOT_DELAYED_JOIN = "takBot delayed join";
const TAKBOT_DELAYED_CANCEL = "takBot delayed cancel";

// Handle a request's rejection: a delay is rethrown with `reason` instead
const rewordDelay = (reason) => (error) => {
  throw error.message === TAKBOT_DELAYED ? new Error(reason) : error;
};

// How long takBot has to take a request up. In development it can be set on the
// window, for tests.
const takbotTimeout = (timeout = 15000) =>
  process.env.DEV && window.takbotTimeout !== undefined
    ? window.takbotTimeout
    : timeout;

// How long withdrawing a request is waited for: offline it never settles
const WITHDRAW_TIMEOUT = 3000;

// Ask takBot to act for the user's Discord account, and resolve with the result
// of what it did. It rejects with the reason takBot or the rules refuse it for,
// with "takBot unavailable" if it can't be asked or a request still waiting
// after `timeout` is withdrawn, or with "takBot delayed" if takBot has taken it
// up and not answered.
export const REQUEST = async (
  { state },
  { type, gameId = null, payload = {}, timeout = takbotTimeout() }
) => {
  const { uid } = requireUser();
  const request = db.collection(REQUESTS).doc();
  const data = {
    type,
    uid,
    discordId: state.user?.discordId || null,
    gameId,
    payload,
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    status: "pending",
  };
  const warn = (error) =>
    console.warn("Couldn't withdraw a request:", error.code);
  let status = data.status;
  let unsubscribe = null;
  let timer = null;
  let isCreated = false;
  let isOver = false;
  try {
    return await new Promise((resolve, reject) => {
      const giveUp = (reason) => reject(new Error(reason));
      const follow = (snapshot) => {
        const current = snapshot.data();
        // Withdrawn here, or gone: the timer ends the wait
        if (!current) {
          return;
        }
        status = current.status;
        if (status === "done") {
          resolve(current.result);
        } else if (status === "rejected") {
          reject(new Error(current.reason || "unknown"));
        }
      };
      const onCreated = () => {
        isCreated = true;
        // Too late: it was given up on while on its way
        if (isOver) {
          request.delete().catch(warn);
          return;
        }
        unsubscribe = request.onSnapshot(follow, (error) =>
          console.warn("Stopped following a request:", error.code)
        );
      };
      timer = setTimeout(() => {
        if (!isCreated) {
          giveUp(TAKBOT_UNAVAILABLE);
          return;
        }
        if (status !== "pending") {
          giveUp(TAKBOT_DELAYED);
          return;
        }
        // Offline, the delete waits in the queue
        timer = setTimeout(
          () => giveUp(TAKBOT_UNAVAILABLE),
          Math.min(timeout, WITHDRAW_TIMEOUT)
        );
        request.delete().then(
          () => giveUp(TAKBOT_UNAVAILABLE),
          (error) => {
            // Refused if takBot has only just taken it up, which leaves its
            // answer to wait for
            warn(error);
            clearTimeout(timer);
            if (!isOver) {
              timer = setTimeout(() => giveUp(TAKBOT_DELAYED), timeout);
            }
          }
        );
      }, timeout);
      // A transaction, because it needs the server: a plain write made offline
      // is stored, and would ask takBot whenever the app next connects
      db.runTransaction(async (transaction) => {
        // It's tried again after a lost connection, but not once given up on
        if (isOver) {
          throw new Error(TAKBOT_UNAVAILABLE);
        }
        transaction.set(request, data);
      }).then(onCreated, async (error) => {
        if (!isRefusal(error)) {
          // It may have landed with the answer lost
          request.delete().catch(warn);
          giveUp(TAKBOT_UNAVAILABLE);
          return;
        }
        // A second try is refused when the first one landed. Reading a
        // request that isn't there is refused too
        let isThere = false;
        try {
          isThere = (await request.get({ source: "server" })).exists;
        } catch (getError) {
          if (getError.code !== "permission-denied") {
            // It may be there, and can't be followed
            request.delete().catch(warn);
            giveUp(TAKBOT_UNAVAILABLE);
            return;
          }
        }
        if (isThere) {
          onCreated();
        } else {
          reject(error);
        }
      });
    });
  } finally {
    isOver = true;
    clearTimeout(timer);
    if (unsubscribe) {
      unsubscribe();
    }
  }
};

// Send my next move, the first ply past the server's main line on the current
// line, by asking takBot to make it (REQUEST). It's "sending" until the server's
// main line reaches it. If it's refused, it's removed; if it can't be sent,
// it's "failed", to be retried.
export const SEND_PLY = async ({
  commit,
  dispatch,
  getters,
  rootState,
  state,
}) => {
  const ply = getters.unsentPly;
  const current = state.currentGame;
  if (!ply || !current) {
    return;
  }
  const plyIndex = getters.syncedPlyCount;
  if (getters.sendStatus(plyIndex) === "sending") {
    return;
  }
  const sent = { plyIndex, plyID: ply.id, text: ply.text };
  commit("SET_SEND_STATUS", { ...sent, status: "sending" });
  try {
    // takBot records the move's marks (', ", ?, !) with it, and the notes
    // written on it. Engines' analyses and drawings aren't for Discord
    const marks = ply.evaluation ? ply.evaluation.text : "";
    const notes = (rootState.game.comments.notes[ply.id] || [])
      .filter((note) => note.isUserNote)
      .map((note) => note.displayMessage);
    await dispatch("REQUEST", {
      type: "move",
      gameId: current.id,
      payload: { ply: plyWithNotes(ply.text + marks, notes), plyIndex },
    });
  } catch (error) {
    const isSameGame = state.currentGame && state.currentGame.id === current.id;
    // The server's main line moved past this move (e.g. "Out of sync" after
    // the opponent's move arrived): it's being reconciled, not refused
    const hasMovedOn = isSameGame && getters.syncedPlyCount > plyIndex;
    if (!hasMovedOn) {
      notifyError(error);
    }
    if (!isSameGame || hasMovedOn) {
      return;
    }
    const unsentPly = getters.unsentPly;
    const isSameMove = Boolean(
      unsentPly && unsentPly.id === sent.plyID && unsentPly.text === sent.text
    );
    const isRefused = ![TAKBOT_UNAVAILABLE, TAKBOT_DELAYED].includes(
      error.message
    );
    if (isRefused) {
      commit("SET_SEND_STATUS", { plyIndex });
      if (isSameMove) {
        dispatch("game/DELETE_PLY", sent.plyID, { root: true });
      }
    } else {
      commit("SET_SEND_STATUS", { ...sent, status: "failed" });
    }
  }
};

// Auto-send the ply the player just completed, if it's their next move. Only
// a newly made ply counts: a previously unsent move (`previous`: the unsent
// ply before the player acted) stays held for Send, even when the player
// changes its stone type.
export const SEND_COMPLETED_PLY = async (
  { dispatch, getters, rootState },
  previous
) => {
  const ply = getters.unsentPly;
  const position = rootState.game.position;
  if (
    rootState.ui.onlineSendMode === "submit" ||
    !ply ||
    !getters.isMyTurn ||
    (previous && previous.id === ply.id) ||
    position.plyID !== ply.id ||
    !position.plyIsDone
  ) {
    return;
  }
  await dispatch("SEND_PLY");
};

// Ask takBot to act on the current mirrored game, as things stand now: it
// refuses if the main line has changed. A rejection is shown and rethrown.
const askTakbot = async ({ dispatch, getters, state }, type) => {
  const current = state.currentGame;
  if (!current) {
    throw new Error("No active game");
  }
  try {
    return await dispatch("REQUEST", {
      type,
      gameId: current.id,
      payload: { plyIndex: getters.syncedPlyCount },
    });
  } catch (error) {
    notifyError(error);
    throw error;
  }
};

// Take back my last move in a mirrored game
export const UNDO_MOVE = (context) => askTakbot(context, "undo");

// Offer a draw in a mirrored game, withdraw my offer, or accept the opponent's
export const OFFER_DRAW = (context) => askTakbot(context, "draw");

// The rematches being asked for, and what dismisses the notices offering one,
// each by game id and per store (`this` in an action is the store)
const rematches = new WeakMap();
const rematchNotices = new WeakMap();

// Ask takBot for a rematch of a finished mirrored game, by default the current
// one, and open the new game. Asked again while that's under way, it's the same
// request. A refusal is shown and rethrown.
export const REMATCH = function (
  { dispatch, state },
  gameId = state.currentGame?.id
) {
  if (!rematches.has(this)) {
    rematches.set(this, new Map());
  }
  const pending = rematches.get(this);
  // It has been taken up, so there's nothing left to offer
  rematchNotices.get(this)?.get(gameId)?.();
  if (!pending.has(gameId)) {
    const rematch = async () => {
      try {
        const result = await dispatch("REQUEST", {
          type: "rematch",
          gameId,
          payload: {},
        });
        await dispatch("OPEN_DISCORD_GAME", result.gameId);
      } catch (error) {
        notifyError(error);
        throw error;
      } finally {
        pending.delete(gameId);
      }
    };
    pending.set(gameId, rematch());
  }
  return pending.get(gameId);
};

// Show the form for another game in a finished game's thread, with that game on
// the board: the form follows no other
const openFollowForm = async ({ dispatch, rootState }, id) => {
  if (rootState.game.config?.id !== id) {
    // Games listed in the Add Game dialog would close it as the game changes,
    // and take the form with it
    if (router.currentRoute.name === "add") {
      await router
        .replace({ name: "add", params: { tab: "local" } })
        .catch(() => {});
    }
    await dispatch("OPEN_GAME", { id });
    // Another was opened meanwhile, so there's no game here for it to follow
    if (rootState.game.config?.id !== id) {
      return;
    }
  }
  const method = router.currentRoute.name === "add" ? "replace" : "push";
  router[method]({
    name: "add",
    params: { tab: "online", type: "discord", filter: "new" },
    query: { after: id },
  }).catch(() => {});
};

// Tell a player that their game has ended, and offer to play it again, or
// another with other settings. Returns what dismisses the notice
const offerRematch = (context, id) =>
  notifyHint("gameEndedRematch", {
    icon: "discord",
    classes: "large-actions",
    timeout: 1e4,
    // Each is about its own game
    group: false,
    actions: [
      {
        label: i18n.t("Rematch"),
        // (REMATCH shows why it failed)
        handler: () => context.dispatch("REMATCH", id).catch(() => {}),
      },
      {
        label: i18n.t("New Game"),
        handler: () => openFollowForm(context, id).catch(notifyError),
      },
      { icon: "close" },
    ],
  });

// What dismisses the notice that a game's thread has moved on, by game id and
// per store (`this` in an action is the store)
const nextGameNotices = new WeakMap();

// Tell whoever has a game open that another has started in its thread, and
// offer to open it. Returns what dismisses the notice
const offerNextGame = (dispatch, nextGameId) =>
  notifyHint("nextGameStarted", {
    icon: "discord",
    classes: "large-actions",
    timeout: 1e4,
    group: false,
    actions: [
      {
        label: i18n.t("Open"),
        handler: () =>
          dispatch("OPEN_DISCORD_GAME", nextGameId).catch(notifyError),
      },
      { icon: "close" },
    ],
  });

// Tell the user that their open game has been joined, and offer to open it,
// until it's open by whatever way. The name is Discord's, so it's kept out of
// the translation key
const offerJoinedGame = (store, { dispatch, state }, gameId, name) => {
  if (!joinedNotices.has(state)) {
    joinedNotices.set(state, new Set());
  }
  const notices = joinedNotices.get(state);
  const unwatch = store.watch(
    (state) => state.game.config?.id,
    (id) => {
      if (id === gameId) {
        dismiss();
      }
    }
  );
  const dismiss = notifyHint("seekJoined", {
    message: i18n.t("hint.seekJoined", { name }),
    icon: "discord",
    classes: "large-actions",
    // It can come at any time, so it waits to be seen
    timeout: 0,
    group: false,
    actions: [
      {
        label: i18n.t("Open"),
        handler: () => dispatch("OPEN_DISCORD_GAME", gameId).catch(notifyError),
      },
      { icon: "close" },
    ],
    onDismiss: () => {
      unwatch();
      notices.delete(dismiss);
    },
  });
  notices.add(dismiss);
};

export const RESIGN = async function (context) {
  const game = this.state.game;

  // Each refusal is shown here, as takBot's are below
  const refuse = (reason) => {
    const error = new Error(reason);
    notifyError(error);
    throw error;
  };

  if (!game || !game.config || !game.config.id) {
    refuse("No active game");
  }

  if (context.getters.hasEnded) {
    refuse("Game has already ended");
  }

  return askTakbot(context, "resign");
};

//#region Current game

const gamePath = (id) => `${GAMES_PUBLIC}/${id}`;

const emptyTPS = (size) => `${Array(size).fill(`x${size}`).join("/")} 1 1`;

// The server keeps the starting position as tags.tps. For games created
// before it did, fall back to the current position (state.tps) if no ply has
// been played, else to the empty board.
const getStartingTPS = (game, root) => {
  const tags = game.tags || {};
  if (tags.tps) {
    return tags.tps;
  }
  const state = game.state || {};
  const plies = (root && root.plies) || [];
  if (state.tps && !plies.length && !state.plyIndex) {
    return state.tps;
  }
  return emptyTPS(Number(tags.size));
};

// Tags for a new local copy of the game
const getLocalTags = (game, root) => {
  const tags = {};
  Object.entries(game.tags || {}).forEach(([key, value]) => {
    if (value !== null && value !== undefined && value !== "") {
      tags[key] = value;
    }
  });
  if (!tags.tps) {
    const tps = getStartingTPS(game, root);
    if (tps !== emptyTPS(Number(tags.size))) {
      tags.tps = tps;
    }
  }
  return tags;
};

// Server-owned config, mirrored onto the local game
const getRemoteConfig = (game, user) => {
  const config = game.config || {};
  return {
    player: seatFor(config, user, turnOf(game.state && game.state.tps)),
    // Kept with the local game, to know it's mirrored without its document
    ...(isMirrored(game) ? { source: game.source } : {}),
    // Who plays it, by their Discord accounts. Copied: the local game's config
    // becomes reactive, and the snapshot gets frozen as online/currentGame, so
    // they mustn't share objects
    ...(isMirrored(game) && Array.isArray(config.discordIds)
      ? { discordIds: [...config.discordIds] }
      : {}),
    // And whether it forbids help
    ...(isMirrored(game) && typeof config.scratchboard === "boolean"
      ? { scratchboard: config.scratchboard }
      : {}),
    hasEnded: !!(game.state && game.state.hasEnded),
    // The position that's been on screen, to tell if it changes (getUnseen)
    seen: {
      plyIndex: (game.state && game.state.plyIndex) || 0,
      tps: (game.state && game.state.tps) || "",
      // (when that was, for the game selector to show)
      updatedAt: timeOf(game),
    },
  };
};

// Server-owned tags, mirrored onto the local game
const MIRRORED_TAGS = ["player1", "player2", "result"];

const tagText = (value) => {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "object") {
    return value.text || "";
  }
  return String(value);
};

// The tags already reported as unusable
const skippedTags = new Set();

// A server tag's text as the local game would hold it, or null if PTN can't
// hold it: the tag is then left out, rather than keeping the game from opening
const remoteTagText = (id, key, value) => {
  const text = tagText(value);
  if (!text) {
    return "";
  }
  try {
    return new Tag(false, key, text).valueText;
  } catch (error) {
    const skipped = JSON.stringify([id, key, text]);
    if (!skippedTags.has(skipped)) {
      skippedTags.add(skipped);
      console.warn(`Skipped the tag ${key} "${text}" of game ${id}:`, error);
    }
    return null;
  }
};

// The local game's name: its players, size, result and creation time
const gameName = (game, root) =>
  generateName(
    {
      ...getLocalTags(game, root),
      result: (game.state && game.state.result) || "",
    },
    null,
    game.createdAt
  );

const loadDoc = async (path, converter) => {
  const snapshot = await db.doc(path).withConverter(converter).get();
  return snapshot.exists ? snapshot.data() : null;
};

// The latest OPEN_GAME per store (`this` in an action is the store)
const openTokens = new WeakMap();

// The games being added to the list, each by its id and per store
const addingGames = new WeakMap();

// What identifies the current local game
const currentGameKey = (rootState) => {
  const config = rootState.game.config;
  return config && config.isOnline && config.id
    ? `online:${config.id}`
    : `local:${rootState.game.name}`;
};

// Load an online game and open it as the current local game, then follow
// the server's main line. A missing game, or one the user may not read, is
// "Game unavailable". If another game is opened or selected while it loads, it
// leaves the current game alone, unless `force` (a game takBot has just started
// for the user) is set. Opened again while it's being added to the list, it
// waits for that, so that it's listed once.
export const OPEN_GAME = async function (
  { dispatch, state, rootState },
  { id, force = false }
) {
  const token = {};
  openTokens.set(this, token);
  const startKey = currentGameKey(rootState);
  const path = gamePath(id);
  let game, root;
  try {
    [game, root] = await Promise.all([
      loadDoc(path, gameConverter),
      loadDoc(`${path}/branches/root`, branchConverter),
    ]);
  } catch (error) {
    if (error && error.code === "permission-denied") {
      throw new Error("Game unavailable");
    }
    throw error;
  }
  if (!game) {
    throw new Error("Game unavailable");
  }
  if (!addingGames.has(this)) {
    addingGames.set(this, new Map());
  }
  const adding = addingGames.get(this);
  while (adding.has(id)) {
    await adding.get(id);
  }
  if (
    !force &&
    (openTokens.get(this) !== token || currentGameKey(rootState) !== startKey)
  ) {
    return;
  }

  const index = rootState.game.list.findIndex(
    (g) => g.config && g.config.isOnline && g.config.id === id
  );
  if (index < 0) {
    const tags = getLocalTags(game, root);
    const added = dispatch(
      "game/ADD_GAME",
      {
        name: gameName(game, root),
        tags,
        config: {
          ...cloneDeep(game.config),
          ...getRemoteConfig(game, state.user),
          isOnline: true,
          id,
          syncedMainline: 0,
        },
      },
      { root: true }
    ).finally(() => adding.delete(id));
    adding.set(id, added);
    await added;
  } else if (index > 0 || rootState.game.config.id !== id) {
    await dispatch(
      "game/SELECT_GAME",
      { index, immediate: true },
      { root: true }
    );
    await dispatch("game/SET_GAME", rootState.game.list[0], { root: true });
  }

  await dispatch("APPLY_REMOTE", { id, game, root });
  await dispatch("LISTEN_GAME", { id });
};

// How long a game takBot has just started has to arrive, and how often it's
// looked for. In development the first can be set on the window, for tests.
const mirrorTimeout = () =>
  process.env.DEV && window.mirrorTimeout !== undefined
    ? window.mirrorTimeout
    : 10000;
const MIRROR_RETRY = 1000;

// Whether a public game's document can be read yet
const hasArrived = async (id) => {
  try {
    return (await db.doc(gamePath(id)).get()).exists;
  } catch (error) {
    if (error.code === "permission-denied") {
      return false;
    }
    throw error;
  }
};

// Open a game that takBot says it has started. It answers before the game's
// document is written, so the document is waited for first: OPEN_GAME supersedes
// whatever else is loading, which only a game that's there should do
export const OPEN_DISCORD_GAME = async ({ dispatch }, id) => {
  const deadline = Date.now() + mirrorTimeout();
  while (!(await hasArrived(id))) {
    if (Date.now() >= deadline) {
      throw new Error("Game not arrived");
    }
    await new Promise((resolve) => setTimeout(resolve, MIRROR_RETRY));
  }
  return dispatch("OPEN_GAME", { id, force: true });
};

// Follow an online game's doc and its main line (the root branch)
export const LISTEN_GAME = async function ({ dispatch, state }, { id }) {
  const gameKey = `game:${id}`;
  const rootKey = `root:${id}`;
  if (state.listeners[gameKey] && state.listeners[rootKey]) {
    return;
  }
  const path = gamePath(id);
  // Drop both listeners (e.g. permission denied) so a later LISTEN_GAME can
  // start over
  const error = (reason) => {
    console.error(reason);
    dispatch("UNLISTEN_GAME", id);
  };
  await Promise.all([
    dispatch("LISTEN_DOC", {
      converter: gameConverter,
      path,
      // The state key, whatever the collection's prefix
      stateKey: "gamesPublic",
      listenerPath: gameKey,
      unlisten: true,
      next: (game) => game && dispatch("APPLY_REMOTE", { id, game }),
      missing: () =>
        dispatch("game/KEEP_ENDED_GAME", id, { root: true }).catch(notifyError),
      error,
    }),
    dispatch("LISTEN_DOC", {
      converter: branchConverter,
      path: `${path}/branches/root`,
      stateKey: "gamesPublic_branches",
      listenerPath: rootKey,
      unlisten: true,
      next: (root) => root && dispatch("APPLY_REMOTE", { id, root }),
      error,
    }),
  ]);
};

// Follow the current game, if it's an online one that isn't followed: an error
// ends its listeners, and only opening it again would bring them back
export const LISTEN_CURRENT_GAME = ({ dispatch, rootState, state }) => {
  const config = rootState.game.config;
  // (INIT does it once it's known who's signed in, if anyone)
  if (state.initialized && config && config.isOnline && config.id) {
    return dispatch("LISTEN_GAME", { id: config.id });
  }
};

export const UNLISTEN_GAME = function ({ commit, dispatch, state }, id) {
  // It's about the game being left
  nextGameNotices.get(this)?.get(id)?.();
  dispatch("UNLISTEN", `game:${id}`);
  dispatch("UNLISTEN", `root:${id}`);
  dispatch("UNLISTEN", `chat:${id}`);
  if (state.chat?.gameId === id) {
    commit("SET_CHAT", null);
  }
  if (state.currentGame && state.currentGame.id === id) {
    commit("CLEAR_CURRENT_GAME");
  }
};

//#region Chat

// How many of a thread's latest messages are followed
const CHAT_LIMIT = 200;

const chatMessage = (doc) => {
  const data = doc.data();
  return {
    id: doc.id,
    discordId: data.discordId,
    name: data.name,
    avatar: data.avatar || null,
    text: data.text,
    createdAt: data.createdAt.toDate(),
    editedAt: data.editedAt ? data.editedAt.toDate() : null,
    plyIndex: data.plyIndex ?? null,
    via: data.via,
    // Discord's own text, the names of what it mentions and what it answers.
    // Messages from before takBot stored them have only `text`
    content: data.content ?? null,
    mentions: { users: {}, roles: {}, channels: {}, ...data.mentions },
    replyTo: data.replyTo || null,
    // takBot's copy of each has a null `url` until it's made
    images: data.images || [],
  };
};

// Follow a game's Discord chat, if it isn't already
export const LISTEN_CHAT = function ({ commit, dispatch, state }, id) {
  const key = `chat:${id}`;
  if (state.listeners[key]) {
    return;
  }
  const unsubscribe = db
    .collection(CHAT)
    .where("gameId", "==", id)
    .orderBy("createdAt", "desc")
    .limit(CHAT_LIMIT)
    .onSnapshot(
      // So that it says when what was cached turns out to be all there is
      { includeMetadataChanges: true },
      (snapshot) =>
        commit("SET_CHAT", {
          gameId: id,
          isSynced: !snapshot.metadata.fromCache,
          messages: snapshot.docs.map(chatMessage).reverse(),
        }),
      // Dropped, so the game's next snapshot tries again
      (error) => {
        console.error(error);
        dispatch("UNLISTEN", key);
      }
    );
  commit("LISTEN", { path: key, unsubscribe });
};

// Ask takBot to post in the current game's thread. The message arrives through
// the listener
export const SEND_CHAT = async ({ dispatch, state }, text) => {
  await dispatch("REQUEST", {
    type: "chat",
    gameId: state.currentGame?.id,
    payload: { text: text.trim() },
  });
};

//#endregion

//#region Background games

// What's new in a game's document since the game was last on screen, by its
// local config: how many moves, or true if it changed otherwise (it ended, or
// moves were taken back). The document has the number of plies and the position,
// so the moves themselves aren't loaded
const getUnseen = (config, { state }) => {
  const { hasEnded, plyIndex = 0, tps } = state || {};
  const synced = parseInt(config.syncedMainline, 10) || 0;
  if (plyIndex > synced) {
    return plyIndex - synced;
  }
  const seen = config.seen;
  return Boolean(
    plyIndex < synced ||
      (hasEnded && !config.hasEnded) ||
      (seen && seen.plyIndex === plyIndex && seen.tps !== tps)
  );
};

const BACKGROUND = "background:";

// Follow these open games' documents, and no others, as the current user. All
// that comes of it is what the game selector shows as unseen: the games
// themselves only change once they're opened
export const FOLLOW_BACKGROUND_GAMES = function (
  { commit, dispatch, rootState, state },
  games
) {
  const uid = state.user && state.user.uid;
  const keyOf = ({ id }) => `${BACKGROUND}${uid}:${id}`;
  const keys = games.map(keyOf);
  Object.keys(state.listeners)
    .filter((key) => key.startsWith(BACKGROUND) && !keys.includes(key))
    .forEach((key) => {
      dispatch("UNLISTEN", key);
      commit("REMOVE", {
        stateKey: "gamesBackground",
        stateID: key.split(":").pop(),
      });
    });

  games.forEach(({ id }) => {
    const listenerPath = keyOf({ id });
    if (state.listeners[listenerPath]) {
      return;
    }
    const setUnseen = (getValue) => {
      const listed = rootState.game.list.find(
        ({ config }) => config && config.isOnline && config.id === id
      );
      const current = rootState.game.config;
      if (listed && (!current || current.id !== id)) {
        dispatch(
          "game/SET_UNSEEN",
          { id, unseen: getValue(listed.config) },
          { root: true }
        );
      }
    };
    dispatch("LISTEN_DOC", {
      converter: gameConverter,
      path: gamePath(id),
      stateKey: "gamesBackground",
      listenerPath,
      unlisten: true,
      // (a cached document may be older than what's been seen)
      next: (game, { fromCache }) => {
        if (game && !fromCache) {
          setUnseen((config) => getUnseen(config, game));
        }
      },
      missing: () => setUnseen((config) => config.unseen || isMirrored(config)),
      error: (reason) => {
        console.error(reason);
        dispatch("UNLISTEN", listenerPath);
      },
    });
  });
};

//#endregion

const timeOf = (doc) => {
  const date = doc && doc.updatedAt;
  const time =
    date && typeof date.getTime === "function" ? date.getTime() : NaN;
  return Number.isNaN(time) ? null : time;
};

// Whether a snapshot was written before the held one
const isOlder = (doc, held) => {
  const time = timeOf(doc);
  const heldTime = timeOf(held);
  return time !== null && heldTime !== null && time < heldTime;
};

// Apply a snapshot of the game doc and/or its root branch: record it as the
// current game, mirror players, tags and result onto the local game, and
// append the server plies it hasn't synced yet.
export const APPLY_REMOTE = function (
  { commit, dispatch, getters, state, rootState, rootGetters },
  { id, game, root }
) {
  const previous =
    state.currentGame && state.currentGame.id === id ? state.currentGame : null;
  // A snapshot older than the one already held (e.g. OPEN_GAME's get()
  // resolving after the listener delivered newer data) is ignored
  if (previous && isOlder(game, previous.game)) {
    game = null;
  }
  if (previous && isOlder(root, previous.root)) {
    root = null;
  }
  game = game || (previous && previous.game) || null;
  root = root || (previous && previous.root) || null;
  commit("SET_CURRENT_GAME", { id, game, root });

  const config = rootState.game.config;
  if (!config || !config.isOnline || config.id !== id) {
    return;
  }

  // Another game has taken over its thread, which is news the first time its
  // document says so since it was opened
  const nextGameId = game?.discord?.nextGameId;
  const hasMovedOn = Boolean(
    nextGameId && !previous?.game?.discord?.nextGameId
  );
  // Whoever asked for that game here is being taken to it, and whoever has it
  // open already knows of it
  const isNextOffered =
    hasMovedOn &&
    !rematches.get(this)?.has(id) &&
    discordStarts.get(this)?.gameId !== id &&
    !rootState.game.list.some(
      ({ config }) => config?.isOnline && config.id === nextGameId
    );

  // The game on screen, once it's followed and known to be mirrored
  if (isMirrored(game) && state.listeners[`game:${id}`]) {
    dispatch("LISTEN_CHAT", id);
  }

  let mirrored = false;
  if (game) {
    const remoteConfig = getRemoteConfig(game, state.user);
    if (!isEqual(remoteConfig, pick(config, Object.keys(remoteConfig)))) {
      // It was still being played when last seen
      const hasJustEnded = config.hasEnded === false && remoteConfig.hasEnded;
      commit("game/SET_CONFIG", { ...config, ...remoteConfig }, { root: true });
      mirrored = true;
      if (hasJustEnded && getters.canRematch) {
        if (!rematchNotices.has(this)) {
          rematchNotices.set(this, new Map());
        }
        rematchNotices
          .get(this)
          .set(id, offerRematch({ dispatch, rootState }, id));
      }
    }

    const localTags = (rootState.game.ptn && rootState.game.ptn.tags) || {};
    const remoteTags = {
      ...(game.tags || {}),
      result: (game.state && game.state.result) || "",
    };
    const tags = {};
    MIRRORED_TAGS.forEach((key) => {
      const text = remoteTagText(id, key, remoteTags[key]);
      if (text !== null && text !== tagText(localTags[key])) {
        tags[key] = text;
      }
    });
    if (Object.keys(tags).length) {
      commit("game/SET_REMOTE_TAGS", tags, { root: true });
      mirrored = true;
    }

    // A generated name follows the players and result
    const listed = rootState.game.list.find(
      (g) => g.config && g.config.id === id
    );
    if (listed && isDefaultName(listed.name)) {
      const name = rootGetters["game/uniqueName"](gameName(game, root), true);
      if (name !== listed.name) {
        commit("game/RENAME_CURRENT_GAME", name, { root: true });
        commit("game/SET_NAME", { id, newName: name }, { root: true });
        mirrored = true;
      }
    }
  }

  if (hasMovedOn) {
    rematchNotices.get(this)?.get(id)?.();
  }
  if (isNextOffered) {
    if (!nextGameNotices.has(this)) {
      nextGameNotices.set(this, new Map());
    }
    const notices = nextGameNotices.get(this);
    // Offered before, if another game's document has come in between
    notices.get(id)?.();
    notices.set(id, offerNextGame(dispatch, nextGameId));
  }

  if (root && root.plies) {
    let syncedMainlineCount = Math.max(
      0,
      parseInt(rootState.game.config.syncedMainline, 10) || 0
    );

    // The server's main line no longer continues the plies synced so far: an
    // accepted takeback removed some. Follow it by deleting the first local
    // main-line ply the server doesn't have. Everything after it goes too:
    // the removed moves, and any unsent moves played on top of them, which
    // no longer follow from the game. (A local line that branches off at the
    // deleted ply itself stays, and takes its place as an unsent
    // continuation.) Not recorded in the undo history; plies the server has
    // beyond that point are appended below as usual.
    const kept = commonPrefixLength(
      root.plies,
      localMainline(rootState).slice(0, syncedMainlineCount)
    );
    if (kept < syncedMainlineCount) {
      try {
        removeServerPlies(dispatch, rootState, kept);
        syncedMainlineCount = kept;
        mirrored = true;
      } catch (error) {
        notifyError(error);
        resyncGame({ commit, dispatch, rootState }, game, root);
        return;
      }
    }

    const plies = root.plies.slice(syncedMainlineCount);
    if (plies.length) {
      try {
        // APPEND_PLIES advances config.syncedMainline to the server's count,
        // and saves
        appendServerPlies(dispatch, rootState, plies, syncedMainlineCount);
        return;
      } catch (error) {
        notifyError(error);
        resyncGame({ commit, dispatch, rootState }, game, root);
        return;
      }
    }
  }

  if (mirrored) {
    dispatch("game/SAVE_CURRENT_GAME", true, { root: true });
  }
};

// The local game's main line, without placeholders
const localMainline = (rootState) => {
  const plies = rootState.game.ptn && rootState.game.ptn.allPlies;
  return Array.isArray(plies)
    ? plies.filter((ply) => ply && !ply.branch && ply.text !== "--")
    : [];
};

// A ply's move, whichever way it's written: without the marks that can
// differ between the server's text and the local one (wall smash, tak,
// evaluations), and with the count and drops a move may leave out
const PLY_PARTS = /^([1-8])?([CSF])?([a-h][1-8])(?:([<>+-])([1-8]*))?/i;
const plyKey = (text) => {
  text = String(text || "").trim();
  const match = text.match(PLY_PARTS);
  if (!match) {
    return text;
  }
  const [, count, special, square, direction, drops] = match;
  return direction
    ? `${count || 1}${square.toLowerCase()}${direction}${drops || count || 1}`
    : (special || "").toUpperCase().replace("F", "") + square.toLowerCase();
};

// How many leading server plies ({ ply }) the local plies ({ text }) match
const commonPrefixLength = (serverPlies, localPlies) => {
  const length = Math.min(serverPlies.length, localPlies.length);
  let i = 0;
  while (
    i < length &&
    plyKey(serverPlies[i].ply) === plyKey(localPlies[i].text)
  ) {
    i++;
  }
  return i;
};

// Delete the local main line from its ply at `kept` on, as the server did,
// leaving `kept` synced plies. game/DELETE_PLY commits synchronously.
const removeServerPlies = (dispatch, rootState, kept) => {
  const ply = localMainline(rootState)[kept];
  if (!ply) {
    throw new Error("Could not sync online move");
  }
  dispatch(
    "game/DELETE_PLY",
    {
      plyID: ply.id,
      fromServer: true,
      liveSync: { syncedMainlineCount: kept },
    },
    { root: true }
  );
  const synced = parseInt(rootState.game.config.syncedMainline, 10);
  if (synced !== kept) {
    throw new Error("Could not sync online move");
  }
};

// Server comments as notes. Like the user's own, they're marked as text, not to
// be read as an analysis, a time or a player's message, and have no braces,
// which would end them in the PTN.
const commentNotes = (comments) =>
  (comments || [])
    .map((comment) => String(comment).replace(/[{}]/g, "").trim())
    .filter(Boolean)
    .map((comment) => USER_NOTE_PREFIX + comment);

// Append server plies ({ ply, comments }) to the synced main line, and add
// their comments, if any, to their notes. That only happens here, as a ply
// arrives. game/APPEND_PLIES commits synchronously, so a ply that fails to
// apply throws here.
const appendServerPlies = (dispatch, rootState, plies, syncedMainlineCount) => {
  dispatch(
    "game/APPEND_PLIES",
    { plies: plies.map(({ ply }) => ply), liveSync: { syncedMainlineCount } },
    { root: true }
  );

  const notes = {};
  const mainline = localMainline(rootState);
  plies.forEach(({ comments }, i) => {
    const messages = commentNotes(comments);
    if (messages.length) {
      notes[mainline[syncedMainlineCount + i].id] = messages;
    }
  });
  if (Object.keys(notes).length) {
    dispatch("game/ADD_SERVER_NOTES", notes, { root: true });
  }
};

// Rebuild the local game from the server's snapshot after a ply failed to
// apply. Plies the user added locally are lost.
const resyncGame = ({ commit, dispatch, rootState }, game, root) => {
  if (!game) {
    return;
  }
  commit(
    "game/SET_GAME",
    {
      name: rootState.game.name,
      tags: getLocalTags(game, root),
      config: {
        ...omit(rootState.game.config, ["firstMoveNumber", "firstPlayer"]),
        syncedMainline: 0,
      },
    },
    { root: true }
  );
  try {
    appendServerPlies(dispatch, rootState, root.plies, 0);
  } catch (error) {
    notifyError(error);
  }
  dispatch("game/SAVE_CURRENT_GAME", true, { root: true });
};

//#endregion

export const LISTEN_PUBLIC_GAMES = async function (
  { commit, dispatch },
  { listenerPath, where, limit, pagination, next, error, stateKey }
) {
  if (stateKey) {
    commit("CLEAR_LIST", stateKey);
  } else {
    stateKey = "gamesPublic";
  }
  const converter = gameConverter;
  const path = GAMES_PUBLIC;
  return dispatch("LISTEN_COLLECTION", {
    converter,
    path,
    stateKey,
    listenerPath,
    where,
    limit,
    pagination,
    next,
    error,
    unlisten: true,
  });
};

// The latest `limit` games the user's Discord account plays in, served by the
// (config.discordIds CONTAINS, updatedAt DESC) index. `next` is called when
// they load, with them and the snapshot's metadata. Returns the listener paths
// for UNLISTEN.
export const LISTEN_MY_GAMES = async function (
  { commit, dispatch, state },
  { limit, next, error } = {}
) {
  const user = state.user;
  if (!user || !user.discordId) {
    // Signed out or disconnected: stop following the games of the account that
    // was linked
    dispatch("UNLISTEN", "myGames/discord");
    commit("CLEAR_LIST", "gamesMineDiscord");
    return [];
  }
  return [
    await dispatch("LISTEN_PUBLIC_GAMES", {
      listenerPath: "myGames/discord",
      stateKey: "gamesMineDiscord",
      where: ["config.discordIds", "array-contains", user.discordId],
      pagination: { sortBy: "updatedAt", descending: true },
      limit,
      next,
      error,
    }),
  ];
};

export const UNLISTEN = ({ commit, state }, path) => {
  if (state.listeners[path]) {
    state.listeners[path].unsubscribe();
    commit("UNLISTEN", path);
  }
};
