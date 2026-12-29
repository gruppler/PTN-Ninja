// Firestore/transaction layer for online games. Rules live in ./games.

const admin = require("firebase-admin");
const functions = require("firebase-functions");
const {
  GameError,
  collectionFor,
  buildNewGame,
  checkJoin,
  seatOf,
  resignResult,
  applyPly,
  buildRequest,
  pendingRequest,
  acceptRequest,
} = require("./games");

// Share the app index.js (or the test harness) already initialized
const app = admin.apps.length ? admin.app() : admin.initializeApp();
const db = app.firestore();

// Firestore rejects undefined field values
const stripUndefined = (value) => {
  if (Array.isArray(value)) {
    return value.map(stripUndefined);
  }
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, stripUndefined(v)])
    );
  }
  return value;
};

const nameRef = (name) => db.collection("names").doc(name.trim().toLowerCase());

// The uid holding a name, if any
const nameOwner = async (name) => {
  const snapshot = await nameRef(name).get();
  return (snapshot.exists && snapshot.data().uid) || null;
};

// A registered account's { uid, name } by its name, or null
const lookupName = async (name) => {
  const uid = await nameOwner(name);
  if (!uid) {
    return null;
  }
  // Only registered accounts can be invited by name: those with an email, or
  // with Discord, which is not a provider of its own
  let user;
  try {
    user = await app.auth().getUser(uid);
  } catch (error) {
    if (error.code === "auth/user-not-found") {
      return null;
    }
    throw error;
  }
  if (
    !user.providerData.length &&
    !(user.customClaims && user.customClaims.discordId)
  ) {
    return null;
  }
  // The name as the account spells it; an account whose display name no
  // longer matches its names doc keeps the name as typed
  const displayName = (user.displayName || "").trim();
  return {
    uid,
    name:
      displayName.toLowerCase() === name.trim().toLowerCase()
        ? displayName
        : name.trim(),
  };
};

const deps = { lookupName, nameOwner };

// Convert rule violations to client-visible errors; others become "internal"
const wrap = (handler) => async (data, context) => {
  try {
    return await handler(data, context);
  } catch (error) {
    if (error instanceof GameError) {
      throw new functions.https.HttpsError(error.code, error.message);
    }
    throw error;
  }
};

async function createGameHandler(data, context) {
  const { game, root } = await buildNewGame(data, context, deps);
  const isPrivate = !!game.config.isPrivate;
  const gameRef = db.collection(collectionFor(isPrivate)).doc();
  const batch = db.batch();
  batch.set(gameRef, stripUndefined(game));
  batch.set(gameRef.collection("branches").doc("root"), stripUndefined(root));
  await batch.commit();
  return { id: gameRef.id, isPrivate };
}

async function joinGameHandler({ id, isPrivate, playerName } = {}, context) {
  if (!id || typeof id !== "string") {
    throw new GameError("invalid-argument", "Missing game id");
  }
  const gameRef = db.collection(collectionFor(!!isPrivate)).doc(id);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(gameRef);
    if (!snapshot.exists) {
      throw new GameError("not-found", "Game does not exist");
    }
    const game = snapshot.data();
    const { seat, playerName: name } = await checkJoin(
      game,
      context,
      playerName,
      deps
    );
    transaction.update(gameRef, {
      // Dotted numeric paths would create a map, so write the whole array
      "config.players": game.config.players.map((player, index) =>
        index === seat - 1 ? context.auth.uid : player
      ),
      [`tags.player${seat}`]: name,
      "config.isOpen": false,
      "config.reservedFor": null,
      updatedAt: new Date(),
      updatedBy: context.auth.uid,
    });
    return { seat };
  });
}

const gameRefFor = (id, isPrivate) => {
  if (!id || typeof id !== "string") {
    throw new GameError("invalid-argument", "Missing game id");
  }
  return db.collection(collectionFor(!!isPrivate)).doc(id);
};

const requireAuth = (context) => {
  if (!context || !context.auth || !context.auth.uid) {
    throw new GameError("unauthenticated", "Sign in to play online");
  }
  return context.auth.uid;
};

async function insertPlyHandler(
  { id, isPrivate, ply, plyIndex } = {},
  context
) {
  const uid = requireAuth(context);
  const gameRef = gameRefFor(id, isPrivate);
  const rootRef = gameRef.collection("branches").doc("root");
  return db.runTransaction(async (transaction) => {
    const [gameSnapshot, rootSnapshot] = await Promise.all([
      transaction.get(gameRef),
      transaction.get(rootRef),
    ]);
    if (!gameSnapshot.exists || !rootSnapshot.exists) {
      throw new GameError("not-found", "Game does not exist");
    }
    const game = gameSnapshot.data();
    const root = rootSnapshot.data();
    if (plyIndex !== root.plies.length) {
      throw new GameError("failed-precondition", "Out of sync");
    }
    const { gameUpdate, rootUpdate } = await applyPly(game, root, ply, uid);
    transaction.update(gameRef, stripUndefined(gameUpdate));
    transaction.update(rootRef, stripUndefined(rootUpdate));
    return { plyIndex: rootUpdate.plies.length };
  });
}

async function resignHandler({ id, isPrivate } = {}, context) {
  const uid = requireAuth(context);
  const gameRef = gameRefFor(id, isPrivate);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(gameRef);
    if (!snapshot.exists) {
      throw new GameError("not-found", "Game does not exist");
    }
    const game = snapshot.data();
    const seat = seatOf(game, uid);
    if (!seat) {
      throw new GameError("permission-denied", "Not a player in this game");
    }
    if (game.state.hasEnded) {
      throw new GameError("failed-precondition", "Game has already ended");
    }
    if ((game.config.players || []).includes(null)) {
      throw new GameError("failed-precondition", "Waiting for an opponent");
    }
    const result = resignResult(seat);
    transaction.update(gameRef, {
      "state.hasEnded": true,
      "state.result": result,
      "tags.result": result,
      // The game's end answers any pending draw offer or takeback request
      "state.request": null,
      updatedAt: new Date(),
      updatedBy: uid,
    });
    return { result };
  });
}

//#region Draw offers and takeback requests

// Run `fn(transaction, { game, root, gameRef, rootRef })` on a game and its
// main line
const withGame = (id, isPrivate, fn) => {
  const gameRef = gameRefFor(id, isPrivate);
  const rootRef = gameRef.collection("branches").doc("root");
  return db.runTransaction(async (transaction) => {
    const [gameSnapshot, rootSnapshot] = await Promise.all([
      transaction.get(gameRef),
      transaction.get(rootRef),
    ]);
    if (!gameSnapshot.exists || !rootSnapshot.exists) {
      throw new GameError("not-found", "Game does not exist");
    }
    return fn(transaction, {
      game: gameSnapshot.data(),
      root: rootSnapshot.data(),
      gameRef,
      rootRef,
    });
  });
};

// Offer a draw or ask to take back a move: `type` is "draw" or "takeback"
async function makeRequestHandler({ id, isPrivate, type } = {}, context) {
  const uid = requireAuth(context);
  return withGame(
    id,
    isPrivate,
    async (transaction, { game, root, gameRef }) => {
      const request = await buildRequest(game, root, type, uid);
      transaction.update(gameRef, {
        "state.request": request,
        updatedAt: request.createdAt,
        updatedBy: uid,
      });
      return {
        type: request.type,
        player: request.player,
        plyIndex: request.plyIndex,
      };
    }
  );
}

// Clear the pending request: the requester withdraws it, or the opponent
// declines it
const clearRequestHandler =
  (fromRequester) =>
  async ({ id, isPrivate } = {}, context) => {
    const uid = requireAuth(context);
    return withGame(id, isPrivate, async (transaction, { game, gameRef }) => {
      const { type } = pendingRequest(game, uid, fromRequester);
      transaction.update(gameRef, {
        "state.request": null,
        updatedAt: new Date(),
        updatedBy: uid,
      });
      return { type };
    });
  };

const withdrawRequestHandler = clearRequestHandler(true);
const declineRequestHandler = clearRequestHandler(false);

// Accept the opponent's request: a draw ends the game, a takeback removes
// the requester's last move from the main line
async function acceptRequestHandler({ id, isPrivate } = {}, context) {
  const uid = requireAuth(context);
  return withGame(
    id,
    isPrivate,
    async (transaction, { game, root, gameRef, rootRef }) => {
      const { type } = game.state.request || {};
      const { gameUpdate, rootUpdate, result } = await acceptRequest(
        game,
        root,
        uid
      );
      transaction.update(gameRef, stripUndefined(gameUpdate));
      if (rootUpdate) {
        transaction.update(rootRef, stripUndefined(rootUpdate));
      }
      return stripUndefined({
        type,
        result,
        plyIndex: rootUpdate ? rootUpdate.plies.length : root.plies.length,
      });
    }
  );
}

//#endregion

// Delete a user's Firestore data if they have no games and no Discord account.
// Returns true if the data was removed, false if the account must be kept.
async function deleteUserData(uid) {
  // Checked here as well as by the claim, which may have failed to be set
  const links = await db
    .collection("discordLinks")
    .where("uid", "==", uid)
    .limit(1)
    .get();
  if (!links.empty) {
    return false;
  }
  for (const collection of ["gamesPublic", "gamesPrivate"]) {
    const games = await db
      .collection(collection)
      .where("config.players", "array-contains", uid)
      .limit(1)
      .get();
    if (!games.empty) {
      return false;
    }
  }
  const names = await db.collection("names").where("uid", "==", uid).get();
  await Promise.all(names.docs.map((doc) => doc.ref.delete()));
  return true;
}

module.exports = {
  wrap,
  createGameHandler,
  joinGameHandler,
  insertPlyHandler,
  resignHandler,
  makeRequestHandler,
  withdrawRequestHandler,
  acceptRequestHandler,
  declineRequestHandler,
  deleteUserData,
};
