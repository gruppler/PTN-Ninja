const { test, before, after, beforeEach } = require("node:test");
const { assertFails, assertSucceeds } = require("@firebase/rules-unit-testing");
const firebase = require("firebase/compat/app");
require("firebase/compat/firestore");
const { rulesEnv } = require("./helpers");

let env;

const anon = { firebase: { sign_in_provider: "anonymous" } };
const as = (uid) => env.authenticatedContext(uid, anon).firestore();
const noAuth = () => env.unauthenticatedContext().firestore();

function game({ isOpen = false, players = ["alice", "bob"] } = {}) {
  return {
    name: "g",
    config: { isPrivate: false, isOpen, players },
    state: { tps: "", plyIndex: 0, hasEnded: false, result: null },
    tags: {},
    createdBy: "alice",
  };
}

async function seed(fn) {
  await env.withSecurityRulesDisabled(async (ctx) => fn(ctx.firestore()));
}

async function seedGame(table, id, data) {
  await seed(async (db) => {
    await db.doc(`${table}/${id}`).set(data);
    await db.doc(`${table}/${id}/branches/root`).set({ uid: null, ptn: "" });
    await db.doc(`${table}/${id}/branches/alice`).set({ uid: "alice" });
  });
}

before(async () => {
  env = await rulesEnv();
});
beforeEach(async () => {
  await env.clearFirestore();
});
after(async () => {
  await env.cleanup();
});

test("gamesPublic: anyone can get and list", async () => {
  await seedGame("gamesPublic", "g1", game());
  await assertSucceeds(as("zed").doc("gamesPublic/g1").get());
  await assertSucceeds(as("zed").collection("gamesPublic").limit(50).get());
  await assertSucceeds(noAuth().doc("gamesPublic/g1").get());
  await assertSucceeds(noAuth().collection("gamesPublic").limit(50).get());
});

test("gamesPublic: no client create or update", async () => {
  await seedGame("gamesPublic", "g1", game());
  await assertFails(as("alice").doc("gamesPublic/new").set(game()));
  await assertFails(as("alice").doc("gamesPublic/g1").update({ name: "x" }));
});

test("gamesPublic: nobody can write, its creator included", async () => {
  const open = game({ isOpen: true, players: ["alice", null] });
  await seedGame("gamesPublic", "open", open);
  await seedGame("gamesPublic", "full", game());
  for (const db of [as("alice"), registeredAs("alice", "Alice"), noAuth()]) {
    await assertFails(db.doc("gamesPublic/new").set(open));
    for (const id of ["open", "full"]) {
      await assertFails(db.doc(`gamesPublic/${id}`).update({ name: "x" }));
      await assertFails(db.doc(`gamesPublic/${id}`).delete());
    }
  }
});

test("gamesPrivate: nothing can be read or written", async () => {
  const open = game({ isOpen: true, players: ["alice", null] });
  await seedGame("gamesPrivate", "g1", open);
  for (const db of [as("alice"), registeredAs("alice", "Alice")]) {
    const games = db.collection("gamesPrivate");
    await assertFails(games.doc("g1").get());
    await assertFails(games.doc("g1").collection("branches").doc("root").get());
    await assertFails(games.get());
    await assertFails(
      games.where("config.players", "array-contains", "alice").get()
    );
    await assertFails(games.doc("new").set(open));
    await assertFails(games.doc("g1").update({ name: "x" }));
    await assertFails(games.doc("g1").delete());
  }
});

test("games: a player cannot write a draw offer or takeback request", async () => {
  const request = { type: "draw", player: 1, plyIndex: 0, createdAt: null };
  await seedGame("gamesPublic", "g1", game());
  const doc = as("alice").doc("gamesPublic/g1");
  await assertFails(doc.update({ "state.request": request }));
  await assertFails(doc.set({ state: { request } }, { merge: true }));
  // Nor answer the opponent's
  await seed((db) =>
    db
      .doc("gamesPublic/g1")
      .update({ "state.request": { ...request, player: 2 } })
  );
  await assertFails(doc.update({ "state.request": null }));
  await assertFails(
    doc.update({ "state.hasEnded": true, "state.result": "1/2-1/2" })
  );
});

test("branches/root: readable whenever the game is; no client writes", async () => {
  await seedGame("gamesPublic", "pub", game());
  await assertSucceeds(as("zed").doc("gamesPublic/pub/branches/root").get());
  await assertSucceeds(noAuth().doc("gamesPublic/pub/branches/root").get());
  await assertFails(
    as("alice").doc("gamesPublic/pub/branches/root").update({ ptn: "x" })
  );
  await assertFails(as("alice").doc("gamesPublic/pub/branches/root").delete());
  await assertFails(
    as("alice").doc("gamesPublic/pub/branches/n").set({ uid: "alice" })
  );
});

test("other branches: deny all", async () => {
  await seedGame("gamesPublic", "pub", game());
  await assertFails(as("alice").doc("gamesPublic/pub/branches/alice").get());
  await assertFails(
    as("alice").doc("gamesPublic/pub/branches/alice").set({ uid: "alice" })
  );
});

test("chat, analyses, puzzles: deny all", async () => {
  await seed(async (db) => {
    await db.doc("gamesPublic/g/playerChat/m").set({ uid: "alice" });
    await db.doc("gamesPublic/g/spectatorChat/m").set({ uid: "alice" });
    await db.doc("analyses/a").set({ uid: "alice" });
    await db.doc("puzzles/p").set({ uid: "alice" });
  });
  const db = as("alice");
  for (const path of [
    "gamesPublic/g/playerChat/m",
    "gamesPublic/g/spectatorChat/m",
    "analyses/a",
    "puzzles/p",
  ]) {
    await assertFails(db.doc(path).get());
    await assertFails(db.doc(path).set({ uid: "alice" }));
  }
});

test("users/{uid}: owner reads and writes; others cannot", async () => {
  await seed((db) => db.doc("users/alice/settings/s").set({ a: 1 }));
  await assertSucceeds(as("alice").doc("users/alice/settings/s").get());
  await assertSucceeds(as("alice").doc("users/alice/settings/t").set({ a: 2 }));
  await assertFails(as("bob").doc("users/alice/settings/s").get());
  await assertFails(as("bob").doc("users/alice/settings/s").set({ a: 3 }));
  await assertFails(noAuth().doc("users/alice/settings/s").get());
});

// A registered user whose ID token carries a display name
const registeredAs = (uid, name) =>
  env
    .authenticatedContext(uid, {
      name,
      firebase: { sign_in_provider: "password" },
    })
    .firestore();

test("names: anyone can get; owner creates once; no update", async () => {
  await seed((db) => db.doc("names/taken").set({ uid: "alice" }));
  await assertSucceeds(as("zed").doc("names/taken").get());
  await assertSucceeds(noAuth().doc("names/taken").get());
  await assertSucceeds(
    registeredAs("bob", "Bobby").doc("names/bobby").set({ uid: "bob" })
  );
  await assertFails(as("bob").doc("names/other").set({ uid: "alice" }));
  await assertFails(
    registeredAs("bob", "Taken").doc("names/taken").set({ uid: "bob" })
  );
  await assertFails(as("alice").doc("names/taken").update({ uid: "alice" }));
});

test("names: anonymous users and extra fields are denied on create", async () => {
  await assertFails(as("bob").doc("names/guest").set({ uid: "bob" }));
  await assertFails(
    registeredAs("bob", "Extra")
      .doc("names/extra")
      .set({ uid: "bob", admin: true })
  );
  await assertSucceeds(
    registeredAs("bob", "Bobby").doc("names/bobby").set({ uid: "bob" })
  );
});

test("names: a user can only claim the name their account carries", async () => {
  // Another name than their display name
  await assertFails(
    registeredAs("carol", "Carol").doc("names/notcarol").set({ uid: "carol" })
  );
  // No display name yet
  await assertFails(
    env
      .authenticatedContext("carol", {
        firebase: { sign_in_provider: "password" },
      })
      .firestore()
      .doc("names/carol")
      .set({ uid: "carol" })
  );
  // Their own name, for someone else
  await assertFails(
    registeredAs("carol", "Carol").doc("names/carol").set({ uid: "dave" })
  );
  // Their own name, lower-cased
  await assertSucceeds(
    registeredAs("carol", "Carol").doc("names/carol").set({ uid: "carol" })
  );
});

test("names: an account with Discord gets its name from the server", async () => {
  const claim = (uid, name, token) =>
    env
      .authenticatedContext(uid, { name, ...token })
      .firestore()
      .doc(`names/${name.toLowerCase()}`)
      .set({ uid });
  const discord = { discordId: "111", discordName: "carol" };
  for (const provider of ["custom", "password"]) {
    const firebase = { sign_in_provider: provider };
    await assertFails(claim("carol", "Carol", { ...discord, firebase }));
  }
  await assertSucceeds(
    claim("carol", "Carol", { firebase: { sign_in_provider: "password" } })
  );
});

test("discordLinks: closed to every client", async () => {
  await seed((db) => db.doc("discordLinks/x").set({ uid: "alice" }));
  for (const db of [as("alice"), registeredAs("alice", "Alice"), noAuth()]) {
    await assertFails(db.doc("discordLinks/x").get());
    await assertFails(db.collection("discordLinks").get());
    await assertFails(
      db.collection("discordLinks").where("uid", "==", "alice").get()
    );
    await assertFails(db.doc("discordLinks/new").set({ uid: "alice" }));
    await assertFails(db.doc("discordLinks/x").update({ uid: "bob" }));
    await assertFails(db.doc("discordLinks/x").delete());
  }
});

test("profiles: anyone can get and list; nobody can write", async () => {
  for (const table of ["profiles", "staging_profiles"]) {
    await seed((db) => db.doc(`${table}/x`).set({ name: "X" }));
    for (const db of [as("zed"), registeredAs("alice", "Alice")]) {
      await assertSucceeds(db.doc(`${table}/x`).get());
      await assertSucceeds(db.collection(table).limit(500).get());
    }
    await assertSucceeds(noAuth().doc(`${table}/x`).get());
    await assertSucceeds(noAuth().collection(table).limit(500).get());
    for (const db of [as("zed"), registeredAs("alice", "Alice"), noAuth()]) {
      await assertFails(db.doc(`${table}/new`).set({ name: "N" }));
      await assertFails(db.doc(`${table}/x`).update({ name: "N" }));
      await assertFails(db.doc(`${table}/x`).delete());
    }
  }
});

// Games the takBot mirrors in through the Admin SDK
const mirrorTables = ["gamesPublic", "staging_gamesPublic"];

function mirroredGame({ isOpen = false, createdBy = null } = {}) {
  return {
    source: "takbot",
    name: "",
    config: {
      isPrivate: false,
      isOpen,
      players: [null, null],
      discordIds: ["1", "2"],
      playerNames: ["ann", "bob"],
    },
    tags: {},
    state: {
      tps: "",
      plyIndex: 0,
      hasEnded: false,
      result: null,
      drawOffer: null,
    },
    discord: {},
    createdBy,
    updatedBy: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

test("mirrored games: anyone can get and list", async () => {
  for (const table of mirrorTables) {
    await seedGame(table, "m", mirroredGame());
    await assertSucceeds(as("zed").doc(`${table}/m`).get());
    await assertSucceeds(as("zed").collection(table).limit(500).get());
    await assertSucceeds(as("zed").doc(`${table}/m/branches/root`).get());
    await assertSucceeds(noAuth().doc(`${table}/m`).get());
    await assertSucceeds(noAuth().collection(table).limit(500).get());
    await assertSucceeds(noAuth().doc(`${table}/m/branches/root`).get());
  }
});

test("mirrored games: no client writes", async () => {
  for (const table of mirrorTables) {
    await seedGame(table, "m", mirroredGame());
    for (const db of [as("alice"), registeredAs("carol", "Carol")]) {
      const doc = db.doc(`${table}/m`);
      const root = db.doc(`${table}/m/branches/root`);
      await assertFails(db.doc(`${table}/new`).set(mirroredGame()));
      await assertFails(doc.set(mirroredGame()));
      await assertFails(doc.update({ name: "x" }));
      await assertFails(doc.delete());
      await assertFails(root.set({ uid: null, ptn: "x" }));
      await assertFails(root.update({ ptn: "x" }));
      await assertFails(root.delete());
      await assertFails(
        db.doc(`${table}/m/branches/other`).set({ uid: "alice" })
      );
    }
  }
});

test("mirrored games: an open game cannot be deleted by its creator", async () => {
  for (const table of mirrorTables) {
    await seedGame(
      table,
      "m",
      mirroredGame({ isOpen: true, createdBy: "alice" })
    );
    await assertFails(as("alice").doc(`${table}/m`).delete());
  }
});

test("mirrored games: anyone can list those of a Discord id", async () => {
  for (const table of mirrorTables) {
    await seedGame(table, "m", mirroredGame());
    const query = (db) =>
      db
        .collection(table)
        .where("config.discordIds", "array-contains", "2")
        .orderBy("updatedAt", "desc")
        .limit(50);
    await assertSucceeds(query(as("zed")).get());
    await assertSucceeds(query(registeredAs("carol", "Carol")).get());
    await assertSucceeds(query(noAuth()).get());
  }
});

// A mirrored game's Discord chat, written by takBot, and its staging copy
const chatTables = ["chat", "staging_chat"];

const chatMessage = () => ({
  gameId: "g1",
  channelId: "c1",
  discordId: "222",
  name: "bob",
  avatar: null,
  text: "gg",
  createdAt: new Date(),
  editedAt: null,
  plyIndex: 4,
  via: "discord",
});

test("chat: anyone can get one message and list a game's", async () => {
  for (const table of chatTables) {
    await seed((db) => db.doc(`${table}/m`).set(chatMessage()));
    const query = (db) =>
      db
        .collection(table)
        .where("gameId", "==", "g1")
        .orderBy("createdAt", "desc")
        .limit(200);
    for (const db of [as("zed"), registeredAs("alice", "Alice")]) {
      await assertSucceeds(db.doc(`${table}/m`).get());
      await assertSucceeds(query(db).get());
    }
    await assertSucceeds(noAuth().doc(`${table}/m`).get());
    await assertSucceeds(query(noAuth()).get());
  }
});

test("chat: nobody can write a message", async () => {
  for (const table of chatTables) {
    await seed((db) => db.doc(`${table}/m`).set(chatMessage()));
    for (const db of [
      as("zed"),
      registeredAs("alice", "Alice"),
      connected("carol", "222"),
      noAuth(),
    ]) {
      await assertFails(db.doc(`${table}/new`).set(chatMessage()));
      await assertFails(db.doc(`${table}/m`).update({ text: "x" }));
      await assertFails(db.doc(`${table}/m`).delete());
    }
  }
});

// Games waiting for an opponent, written by takBot, and their staging copy
const seekTables = ["seeks", "staging_seeks"];

const seek = () => ({
  discordId: "222",
  name: "bob",
  avatar: null,
  guildId: "guild",
  channelId: "c1",
  messageId: "m1",
  params: { size: 6 },
  status: "open",
  createdAt: new Date(),
  expiresAt: new Date(Date.now() + 60 * 60 * 1000),
});

test("seeks can be read, never written", async () => {
  for (const table of seekTables) {
    await seed((db) => db.doc(`${table}/s`).set(seek()));
    // A server's open games, as the Open list asks for them
    const query = (db) =>
      db
        .collection(table)
        .where("guildId", "==", "guild")
        .where("status", "==", "open")
        .where("expiresAt", ">", new Date())
        .orderBy("expiresAt", "desc")
        .limit(500);
    for (const db of [
      as("zed"),
      registeredAs("alice", "Alice"),
      connected("carol", "222"),
      noAuth(),
    ]) {
      await assertSucceeds(db.doc(`${table}/s`).get());
      await assertSucceeds(query(db).get());
      await assertFails(db.doc(`${table}/new`).set(seek()));
      await assertFails(db.doc(`${table}/s`).update({ status: "joined" }));
      await assertFails(db.doc(`${table}/s`).delete());
    }
  }
});

// Requests asking takBot to act in a game, and its staging copy of them
const requestTables = ["requests", "staging_requests"];

const connected = (uid, discordId, provider = "custom") =>
  env
    .authenticatedContext(uid, {
      name: uid,
      discordId,
      discordName: uid,
      firebase: { sign_in_provider: provider },
    })
    .firestore();

// Each type of request as the app sends it
const shapes = {
  move: { gameId: "g1", payload: { ply: "a1", plyIndex: 0 } },
  undo: { gameId: "g1", payload: { plyIndex: 4 } },
  draw: { gameId: "g1", payload: { plyIndex: 3 } },
  resign: { gameId: "g1", payload: { plyIndex: 3 } },
  rematch: { gameId: "g1", payload: {} },
  chat: { gameId: "g1", payload: { text: "gg" } },
  joinSeek: { gameId: null, payload: { seekId: "1767139200000abcd" } },
  cancelSeek: { gameId: null, payload: { seekId: "1767139200000abcd" } },
  // Everything AddGame's startDiscordGame can send
  newGame: {
    gameId: null,
    payload: {
      opponentId: "222",
      color: "random",
      inactiveInterval: -1,
      scratchboard: true,
      showRoads: false,
      flatCounts: true,
      stackCounts: false,
      size: 6,
      komi: -4.5,
      opening: "no-swap",
      tps: "x6/x6/x6/x6/x6/x6 1 1",
      flats: 30,
      caps: 1,
      flats1: 30,
      caps1: 1,
      flats2: 30,
      caps2: 1,
    },
  },
};

const shaped = (type, payload, overrides = {}) =>
  request({
    type,
    ...shapes[type],
    payload: { ...shapes[type].payload, ...payload },
    ...overrides,
  });

const without = (type, key) => {
  const data = shaped(type);
  delete data.payload[key];
  return data;
};

async function assertDenied(all) {
  for (const table of requestTables) {
    const db = connected("carol", "111");
    for (const data of all) {
      await assertFails(db.collection(table).add(data));
    }
  }
}

async function assertAllowed(all) {
  for (const table of requestTables) {
    const db = connected("carol", "111");
    for (const data of all) {
      await assertSucceeds(db.collection(table).add(data));
    }
  }
}

test("requests: a move is bounded", async () => {
  await assertAllowed([
    shaped("move"),
    shaped("move", { ply: "a".repeat(500), plyIndex: 1000 }),
    shaped("move", {}, { gameId: "g".repeat(64) }),
  ]);
  await assertDenied([
    shaped("move", { extra: 1 }),
    without("move", "ply"),
    without("move", "plyIndex"),
    shaped("move", { ply: "" }),
    shaped("move", { ply: "a".repeat(501) }),
    shaped("move", { ply: 1 }),
    shaped("move", { plyIndex: "3" }),
    shaped("move", { plyIndex: -1 }),
    shaped("move", { plyIndex: 1.5 }),
    shaped("move", {}, { gameId: null }),
    shaped("move", {}, { gameId: "g".repeat(65) }),
    shaped("move", {}, { gameId: 1 }),
  ]);
});

for (const type of ["undo", "draw", "resign"]) {
  test(`requests: ${type} is bounded`, async () => {
    await assertAllowed([shaped(type)]);
    await assertDenied([
      shaped(type, { extra: 1 }),
      without(type, "plyIndex"),
      shaped(type, { plyIndex: "3" }),
      shaped(type, { plyIndex: -1 }),
      shaped(type, {}, { gameId: null }),
      shaped(type, {}, { gameId: "g".repeat(65) }),
      shaped(type, {}, { gameId: 1 }),
    ]);
  });
}

test("requests: a rematch is bounded", async () => {
  await assertAllowed([shaped("rematch")]);
  await assertDenied([
    shaped("rematch", { plyIndex: 1 }),
    shaped("rematch", { extra: "x".repeat(1000) }),
    shaped("rematch", {}, { gameId: null }),
    shaped("rematch", {}, { gameId: "g".repeat(65) }),
    shaped("rematch", {}, { gameId: 1 }),
  ]);
});

test("requests: a chat message is bounded", async () => {
  await assertAllowed([
    shaped("chat"),
    shaped("chat", { text: "a" }),
    shaped("chat", { text: "a".repeat(2000) }),
    shaped("chat", {}, { gameId: "g".repeat(64) }),
  ]);
  await assertDenied([
    shaped("chat", { extra: 1 }),
    without("chat", "text"),
    shaped("chat", { text: "" }),
    shaped("chat", { text: "a".repeat(2001) }),
    shaped("chat", { text: 1 }),
    shaped("chat", { text: null }),
    shaped("chat", {}, { gameId: null }),
    shaped("chat", {}, { gameId: "g".repeat(65) }),
    shaped("chat", {}, { gameId: 1 }),
    shaped("chat", {}, { discordId: null }),
  ]);
});

for (const type of ["joinSeek", "cancelSeek"]) {
  test(`requests: ${type} takes a seek id and nothing else`, async () => {
    await assertAllowed([
      shaped(type),
      shaped(type, { seekId: "s" }),
      shaped(type, { seekId: "s".repeat(64) }),
    ]);
    await assertDenied([
      without(type, "seekId"),
      shaped(type, { seekId: "" }),
      shaped(type, { seekId: "s".repeat(65) }),
      shaped(type, { seekId: 1 }),
      shaped(type, { seekId: null }),
      shaped(type, { extra: 1 }),
      shaped(type, {}, { gameId: "g1" }),
    ]);
  });
}

// takBot reads a missing or null opponent as a game anyone may take
test("requests: a new game may have no opponent", async () => {
  await assertAllowed([
    without("newGame", "opponentId"),
    shaped("newGame", { opponentId: null }),
    request({ type: "newGame", gameId: null, payload: {} }),
  ]);
});

// The finished game whose thread the new one is played in
test("requests: a new game may name a game, with an opponent", async () => {
  await assertAllowed([
    shaped("newGame", {}, { gameId: "g1" }),
    shaped("newGame", {}, { gameId: "g".repeat(64) }),
  ]);
  await assertDenied(
    [
      without("newGame", "opponentId"),
      shaped("newGame", { opponentId: null }),
    ].map((data) => ({ ...data, gameId: "g1" }))
  );
  await assertDenied([
    shaped("newGame", {}, { gameId: "g".repeat(65) }),
    shaped("newGame", {}, { gameId: 1 }),
  ]);
});

test("requests: a new game is bounded", async () => {
  await assertAllowed([
    shaped("newGame"),
    // Nothing but the opponent
    request({
      type: "newGame",
      gameId: null,
      payload: { opponentId: "2".repeat(32) },
    }),
    shaped("newGame", { tps: "x".repeat(1000), highlight: "x".repeat(64) }),
  ]);
  const wrong = {
    opponentId: ["2".repeat(33), 222],
    color: ["x".repeat(65), 1],
    opening: ["x".repeat(65), true],
    highlight: ["x".repeat(65), 1],
    tps: ["x".repeat(1001), 1],
    size: ["6", null, [6], { a: 1 }],
    komi: ["2"],
    caps: ["1"],
    flats: ["x".repeat(65)],
    caps1: ["1"],
    flats1: ["1"],
    caps2: ["1"],
    flats2: ["1"],
    inactiveInterval: ["1"],
    flatCounts: ["true", 1],
    stackCounts: [1],
    showRoads: [1],
    scratchboard: [1],
  };
  await assertDenied([
    shaped("newGame", { extra: 1 }),
    ...Object.entries(wrong).flatMap(([key, values]) =>
      values.map((value) => shaped("newGame", { [key]: value }))
    ),
  ]);
});

function request(overrides = {}) {
  return {
    type: "move",
    uid: "carol",
    discordId: "111",
    gameId: "g1",
    payload: { ply: "a1", plyIndex: 0 },
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    status: "pending",
    ...overrides,
  };
}

test("requests: a Discord-connected account can create one", async () => {
  for (const table of requestTables) {
    for (const provider of ["custom", "password"]) {
      const db = connected("carol", "111", provider);
      await assertSucceeds(db.collection(table).add(request()));
    }
    const db = connected("carol", "111");
    for (const type of Object.keys(shapes)) {
      await assertSucceeds(db.collection(table).add(shaped(type)));
    }
  }
});

test("requests: only for the caller's own uid and Discord id", async () => {
  for (const table of requestTables) {
    const db = connected("carol", "111");
    await assertFails(db.collection(table).add(request({ uid: "dave" })));
    await assertFails(db.collection(table).add(request({ discordId: "222" })));
    for (const other of [
      as("carol"),
      registeredAs("carol", "Carol"),
      noAuth(),
    ]) {
      await assertFails(other.collection(table).add(request()));
      await assertFails(
        other.collection(table).add(request({ discordId: null }))
      );
      await assertFails(other.collection(table).add(shaped("chat")));
    }
  }
});

test("requests: refused when malformed", async () => {
  for (const table of requestTables) {
    const db = connected("carol", "111");
    for (const overrides of [
      { type: "kick" },
      { status: "done" },
      { extra: true },
      { createdAt: new Date() },
      { payload: "a1" },
      { gameId: 1 },
    ]) {
      await assertFails(db.collection(table).add(request(overrides)));
    }
    for (const key of Object.keys(request())) {
      const data = request();
      delete data[key];
      await assertFails(db.collection(table).add(data));
    }
  }
});

test("requests: the owner can get one, and cancel it while pending", async () => {
  for (const table of requestTables) {
    const db = connected("carol", "111");
    const doc = db.doc(`${table}/r`);
    await assertSucceeds(doc.set(request()));
    await assertSucceeds(doc.get());
    for (const other of [connected("dave", "222"), as("dave"), noAuth()]) {
      await assertFails(other.doc(`${table}/r`).get());
      await assertFails(other.doc(`${table}/r`).delete());
    }
    await assertSucceeds(doc.delete());
  }
});

test("requests: no client update, and no delete once taken up", async () => {
  for (const table of requestTables) {
    const db = connected("carol", "111");
    const doc = db.doc(`${table}/r`);
    await assertSucceeds(doc.set(request()));
    await assertFails(doc.update({ payload: { ptn: "b2" } }));
    await assertFails(doc.update({ status: "done" }));
    await assertFails(doc.set(request({ type: "resign" })));
    for (const status of ["handling", "done", "rejected"]) {
      await seed((admin) =>
        admin.doc(`${table}/r`).set(request({ status, createdAt: new Date() }))
      );
      await assertSucceeds(doc.get());
      await assertFails(doc.delete());
      await assertFails(doc.update({ status: "pending" }));
    }
  }
});

test("requests: nobody can list them", async () => {
  for (const table of requestTables) {
    await seed((db) => db.doc(`${table}/r`).set({ uid: "carol" }));
    const db = connected("carol", "111");
    await assertFails(db.collection(table).get());
    await assertFails(db.collection(table).where("uid", "==", "carol").get());
    await assertFails(noAuth().collection(table).get());
  }
});

//#region Signed out

const prefixes = ["", "staging_"];

test("public games, their root branch, chat, profiles and seeks can be read signed out", async () => {
  for (const prefix of prefixes) {
    await seedGame(`${prefix}gamesPublic`, "x", mirroredGame());
    await seed(async (db) => {
      await db.doc(`${prefix}chat/x`).set(chatMessage());
      await db.doc(`${prefix}profiles/x`).set({ name: "X" });
      await db.doc(`${prefix}seeks/x`).set(seek());
    });
    for (const table of ["gamesPublic", "chat", "profiles", "seeks"]) {
      await assertSucceeds(noAuth().doc(`${prefix}${table}/x`).get());
      await assertSucceeds(
        noAuth().collection(`${prefix}${table}`).limit(500).get()
      );
    }
    const branches = noAuth().collection(`${prefix}gamesPublic/x/branches`);
    await assertSucceeds(branches.doc("root").get());
    // Nothing but the root
    await assertFails(branches.doc("alice").get());
    await assertFails(branches.get());
  }
});

test("public collections are listed 500 documents at a time at most", async () => {
  for (const prefix of prefixes) {
    for (const table of ["gamesPublic", "chat", "profiles", "seeks"]) {
      for (const db of [as("zed"), registeredAs("alice", "Alice"), noAuth()]) {
        const list = db.collection(`${prefix}${table}`);
        await assertFails(list.get());
        await assertSucceeds(list.limit(500).get());
        await assertFails(list.limit(501).get());
      }
    }
  }
});

test("a name can be looked up signed out; names can't be listed", async () => {
  await seed((db) => db.doc("names/taken").set({ uid: "alice" }));
  await assertSucceeds(noAuth().doc("names/taken").get());
  await assertSucceeds(noAuth().doc("names/free").get());
  await assertFails(noAuth().collection("names").get());
  await assertFails(
    noAuth().collection("names").where("uid", "==", "alice").get()
  );
});

test("signed out, nothing can be written", async () => {
  const paths = ["names", "users"];
  for (const prefix of prefixes) {
    for (const table of [
      "gamesPublic",
      "chat",
      "profiles",
      "seeks",
      "requests",
    ]) {
      paths.push(`${prefix}${table}`);
    }
    paths.push(`${prefix}gamesPublic/x/branches`);
  }
  for (const path of paths) {
    await seed((db) => db.doc(`${path}/x`).set({ uid: null }));
    const table = noAuth().collection(path);
    await assertFails(table.doc("new").set({ uid: null }));
    await assertFails(table.doc("x").update({ uid: "alice" }));
    await assertFails(table.doc("x").delete());
  }
});

test("signed out, private data stays closed", async () => {
  const paths = ["users/x", "discordLinks/x", "requests/x"];
  for (const path of [...paths, "staging_requests/x"]) {
    await seed((db) => db.doc(path).set({ uid: null }));
    await assertFails(noAuth().doc(path).get());
  }
  for (const prefix of prefixes) {
    await assertFails(noAuth().collection(`${prefix}requests`).get());
  }
});
