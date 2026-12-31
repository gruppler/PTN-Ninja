const test = require("node:test");
const assert = require("node:assert/strict");
const admin = require("firebase-admin");
const { adminDb, context, clearFirestore } = require("./helpers");
const { DiscordError, identify } = require("../lib/discord");
const { deleteUserData } = require("../lib/handlers");
const {
  PROFILE_COLLECTIONS,
  isValidName,
  discordAuthHandler,
  discordDisconnectHandler,
  claimNameHandler,
} = require("../lib/identity");

const db = adminDb();
const auth = admin.auth();

const REDIRECT = "https://ptn.ninja/auth/discord";
const input = { code: "code", redirectUri: REDIRECT };
const ann = {
  id: "111",
  username: "ann_d",
  displayName: "Ann D",
  avatar: "hash1",
};
const other = { id: "222", username: "other", displayName: "O", avatar: null };

const signedOut = { auth: undefined };
const registered = (uid) => context(uid, { name: uid });
// The token of an account that signed in with Discord
const discordUser = (uid, person) => ({
  auth: {
    uid,
    token: {
      discordId: person.id,
      discordName: person.username,
      firebase: { sign_in_provider: "custom" },
    },
  },
});

// Handler dependencies with a Discord that answers `person`, or throws it
const deps = (person, overrides = {}) => ({
  auth,
  db,
  identify: async () => {
    if (person instanceof Error) {
      throw person;
    }
    return person;
  },
  ...overrides,
});

// The real Auth with some methods replaced
const authWith = (methods) =>
  new Proxy(auth, {
    get(target, key) {
      if (key in methods) {
        return methods[key];
      }
      const value = target[key];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

const signIn = (person, caller, overrides) =>
  discordAuthHandler(input, caller, deps(person, overrides));

// An account with no password, such as Discord makes
const makeAccount = (uid, props = {}) => auth.createUser({ uid, ...props });
const makeRegistered = (uid, displayName) =>
  auth.createUser({
    uid,
    email: `${uid}@example.com`,
    password: "secret123",
    displayName,
  });

// An account already tied to a Discord person
const link = async (uid, person, name) => {
  await db.doc(`discordLinks/${person.id}`).set({
    uid,
    username: person.username,
    displayName: person.displayName,
    avatar: person.avatar,
    linkedAt: new Date(0),
  });
  await auth.setCustomUserClaims(uid, {
    discordId: person.id,
    discordName: person.username,
  });
  if (name) {
    await db.doc(`names/${name.toLowerCase()}`).set({ uid });
    await auth.updateUser(uid, { displayName: name });
  }
};

const docs = async (collection) =>
  Object.fromEntries(
    (await db.collection(collection).get()).docs.map((doc) => [
      doc.id,
      doc.data(),
    ])
  );

// Everything these handlers may change
const world = async () => {
  const state = {};
  for (const name of [
    "discordLinks",
    "discordMoves",
    "names",
    ...PROFILE_COLLECTIONS,
  ]) {
    state[name] = await docs(name);
  }
  state.users = Object.fromEntries(
    (await auth.listUsers()).users
      .sort((a, b) => a.uid.localeCompare(b.uid))
      .map((user) => [
        user.uid,
        { name: user.displayName, claims: user.customClaims || {} },
      ])
  );
  return state;
};

const fails = (promise, code, message) =>
  assert.rejects(promise, (error) => {
    assert.equal(error.message, message);
    assert.equal(error.code, code);
    assert.equal(error.constructor.name, "HttpsError");
    return true;
  });

// Refused with this error, and nothing changed
const refuses = async (act, code, message) => {
  const before = await world();
  await fails(act(), code, message);
  assert.deepEqual(await world(), before);
};

const tokenUid = (token) =>
  JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).uid;

const uids = async () =>
  (await auth.listUsers()).users.map(({ uid }) => uid).sort();

// The real Auth, noting the accounts made and deleted through it
const recordingAuth = (methods = {}) => {
  const created = [];
  const deleted = [];
  return {
    created,
    deleted,
    auth: authWith({
      createUser: async (props) => {
        const user = await auth.createUser(props);
        created.push(user.uid);
        return user;
      },
      deleteUser: async (uid) => {
        await auth.deleteUser(uid);
        deleted.push(uid);
      },
      ...methods,
    }),
  };
};

const claimsOf = async (uid) => (await auth.getUser(uid)).customClaims || {};

const assertProfiles = async (person, connected = true) => {
  for (const collection of PROFILE_COLLECTIONS) {
    const profile = (await db.doc(`${collection}/${person.id}`).get()).data();
    assert.ok(profile.updatedAt.toDate() instanceof Date);
    delete profile.updatedAt;
    assert.deepEqual(profile, {
      name: person.displayName,
      avatar: person.avatar
        ? `https://cdn.discordapp.com/avatars/${person.id}/${person.avatar}.png?size=128`
        : null,
      connected,
    });
  }
};

const muted = async (fn) => {
  const { error } = console;
  const lines = [];
  console.error = (...args) => lines.push(args);
  try {
    await fn();
  } finally {
    console.error = error;
  }
  return lines;
};

test.beforeEach(async () => {
  await clearFirestore();
  const { users } = await auth.listUsers();
  await auth.deleteUsers(users.map(({ uid }) => uid));
});

test("isValidName", () => {
  for (const name of ["Ann", " Ann ", "a.b", "__a", "Ünï"]) {
    assert.equal(isValidName(name), true, name);
  }
  // The last ones can't be the id of a names document
  for (const name of [
    "ab",
    " a ",
    'a"b',
    "a{b",
    "a}b",
    undefined,
    3,
    {},
    "a/b",
    "a/b/c",
    "__ann__",
    "a".repeat(101),
  ]) {
    assert.equal(isValidName(name), false, String(name));
  }
});

//#region discordAuth

test("signed out, a new Discord user gets a new account", async () => {
  const recorder = recordingAuth();
  const result = await signIn(ann, signedOut, { auth: recorder.auth });
  assert.equal(recorder.created.length, 1);
  assert.deepEqual(recorder.deleted, []);
  const [uid] = recorder.created;
  assert.equal(result.result, "signedIn");
  assert.equal(result.name, "ann_d");
  assert.equal(tokenUid(result.token), uid);
  const state = await world();
  const { linkedAt, ...saved } = state.discordLinks["111"];
  assert.ok(linkedAt.toDate() instanceof Date);
  assert.deepEqual(saved, {
    uid,
    username: "ann_d",
    displayName: "Ann D",
    avatar: "hash1",
  });
  assert.deepEqual(Object.keys(state.discordLinks), ["111"]);
  assert.deepEqual(state.names, { ann_d: { uid } });
  assert.deepEqual(state.users, {
    [uid]: {
      name: "ann_d",
      claims: { discordId: "111", discordName: "ann_d" },
    },
  });
  await assertProfiles(ann);
});

test("signed out, a returning Discord user gets their account", async () => {
  await makeAccount("b");
  await link("b", ann, "Ann");
  // Someone else's account, which must not be the one signed in to
  await makeAccount("c");
  await link("c", other, "Other");
  const renamed = { ...ann, username: "ann_new", avatar: null };
  const recorder = recordingAuth();
  const result = await signIn(renamed, signedOut, { auth: recorder.auth });
  assert.deepEqual(recorder.created, []);
  assert.equal(result.result, "signedIn");
  assert.equal(result.name, "Ann");
  assert.equal(tokenUid(result.token), "b");
  const state = await world();
  const { linkedAt, ...saved } = state.discordLinks["111"];
  assert.equal(linkedAt.toMillis(), 0);
  assert.deepEqual(saved, {
    uid: "b",
    username: "ann_new",
    displayName: "Ann D",
    avatar: null,
  });
  assert.equal(state.discordLinks["222"].uid, "c");
  assert.deepEqual(state.names, { ann: { uid: "b" }, other: { uid: "c" } });
  assert.deepEqual(state.users, {
    b: { name: "Ann", claims: { discordId: "111", discordName: "ann_new" } },
    c: { name: "Other", claims: { discordId: "222", discordName: "other" } },
  });
  await assertProfiles(renamed);
});

test("signed out, a returning Discord user with a password gets their account", async () => {
  await makeRegistered("a", "Al");
  await db.doc("names/al").set({ uid: "a" });
  await link("a", ann);
  const { name, token } = await signIn(ann, signedOut);
  assert.equal(name, "Al");
  assert.equal(tokenUid(token), "a");
  assert.deepEqual(await uids(), ["a"]);
});

test("signed out, a bad code makes no account", async () => {
  const recorder = recordingAuth();
  const lines = await muted(() =>
    refuses(
      () =>
        signIn(new DiscordError("rejected", 400), signedOut, {
          auth: recorder.auth,
        }),
      "permission-denied",
      "Discord sign-in expired"
    )
  );
  assert.equal(lines.length, 1);
  assert.deepEqual(recorder.created, []);
});

test("signed out, a code works once", async () => {
  // Discord, which takes each code once
  const used = new Set();
  const fetch = async (url, { body }) => {
    if (!url.endsWith("/token")) {
      return Response.json({ id: ann.id, username: ann.username });
    }
    const code = new URLSearchParams(body).get("code");
    const isReplay = used.has(code);
    used.add(code);
    return isReplay
      ? Response.json({ error: "invalid_grant" }, { status: 400 })
      : Response.json({ access_token: "access" });
  };
  const overrides = {
    identify: (request) =>
      identify({ ...request, clientId: "id", clientSecret: "secret", fetch }),
  };
  const { result } = await signIn(null, signedOut, overrides);
  assert.equal(result, "signedIn");
  await muted(() =>
    refuses(
      () => signIn(null, signedOut, overrides),
      "permission-denied",
      "Discord sign-in expired"
    )
  );
  assert.equal((await uids()).length, 1);
});

test("signed out, no account is left behind when it can't be linked", async () => {
  const recorder = recordingAuth();
  // Firestore fails once there is an account to link
  const failingDb = new Proxy(db, {
    get(target, key) {
      if (key === "runTransaction" && recorder.created.length) {
        return () => Promise.reject(new Error("Firestore down"));
      }
      const value = target[key];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const before = await world();
  await assert.rejects(
    signIn(ann, signedOut, { auth: recorder.auth, db: failingDb }),
    /Firestore down/
  );
  assert.equal(recorder.created.length, 1);
  assert.deepEqual(recorder.deleted, recorder.created);
  assert.deepEqual(await world(), before);
});

// The real Firestore, with the claim of a new account failing after it commits.
// `afterwards` replaces methods from then on.
const claimThenFail = (recorder, afterwards = {}) => {
  let isClaimed = false;
  return new Proxy(db, {
    get(target, key) {
      if (key === "runTransaction" && recorder.created.length && !isClaimed) {
        return async (run) => {
          await target.runTransaction(run);
          isClaimed = true;
          throw new Error("Answer lost");
        };
      }
      if (isClaimed && key in afterwards) {
        return afterwards[key];
      }
      const value = target[key];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
};

test("signed out, an account whose claim went through is kept though the call failed", async () => {
  const recorder = recordingAuth();
  const { token, name } = await signIn(ann, signedOut, {
    auth: recorder.auth,
    db: claimThenFail(recorder),
  });
  const [uid] = recorder.created;
  assert.deepEqual(recorder.deleted, []);
  assert.equal(tokenUid(token), uid);
  assert.equal(name, "ann_d");
  const state = await world();
  assert.equal(state.discordLinks["111"].uid, uid);
  assert.deepEqual(state.names, { ann_d: { uid } });
  assert.deepEqual(state.users[uid], {
    name: "ann_d",
    claims: { discordId: "111", discordName: "ann_d" },
  });
});

test("signed out, a failed claim of a Discord id that's another's gives up only the new account", async () => {
  const recorder = recordingAuth();
  // Another sign-in takes the Discord id just before this one's claim fails
  let before;
  const takenDb = new Proxy(db, {
    get(target, key) {
      if (key === "runTransaction" && recorder.created.length) {
        return async () => {
          await makeAccount("b");
          await link("b", ann, "Ann");
          before = await world();
          throw new Error("Firestore down");
        };
      }
      const value = target[key];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  let tokens = 0;
  recorder.auth = new Proxy(recorder.auth, {
    get(target, key) {
      tokens += key === "createCustomToken" ? 1 : 0;
      return target[key];
    },
  });
  await assert.rejects(
    signIn(ann, signedOut, { auth: recorder.auth, db: takenDb }),
    /Firestore down/
  );
  assert.equal(recorder.created.length, 1);
  assert.deepEqual(recorder.deleted, recorder.created);
  assert.equal(tokens, 0);
  // All that's gone is the new account
  const [uid] = recorder.created;
  assert.ok(before.users[uid]);
  delete before.users[uid];
  assert.deepEqual(await world(), before);
  assert.equal(before.discordLinks["111"].uid, "b");
});

test("signed out, an account that may own its link is kept if that can't be read", async () => {
  const recorder = recordingAuth();
  const collection = () => {
    throw new Error("Firestore down");
  };
  const lines = await muted(() =>
    assert.rejects(
      signIn(ann, signedOut, {
        auth: recorder.auth,
        db: claimThenFail(recorder, { collection }),
      }),
      /Answer lost/
    )
  );
  assert.equal(lines.length, 1);
  assert.deepEqual(recorder.deleted, []);
  // Signing in again finishes it
  const { token, name } = await signIn(ann, signedOut);
  assert.equal(tokenUid(token), recorder.created[0]);
  assert.equal(name, "ann_d");
});

test("signed out, a Discord id taken during the sign-in signs in to its new owner", async () => {
  await makeAccount("b");
  await link("b", ann, "Ann");
  await makeRegistered("a", "Al");
  await db.doc("names/al").set({ uid: "a" });
  // The registered account connects the Discord id once this sign-in has found
  // its owner
  let isTaken = false;
  const setCustomUserClaims = async (uid, claims) => {
    if (!isTaken) {
      isTaken = true;
      await signIn(ann, registered("a"));
    }
    return auth.setCustomUserClaims(uid, claims);
  };
  const { token, name } = await signIn(ann, signedOut, {
    auth: authWith({ setCustomUserClaims }),
  });
  assert.equal(tokenUid(token), "a");
  assert.equal(name, "Al");
  assert.deepEqual(await claimsOf("b"), {});
  assert.equal((await claimsOf("a")).discordId, "111");
});

test("signed out, a failure to make an account changes nothing", async () => {
  const before = await world();
  await assert.rejects(
    signIn(ann, signedOut, {
      auth: authWith({
        createUser: () => Promise.reject(new Error("Auth down")),
      }),
    }),
    /Auth down/
  );
  assert.deepEqual(await world(), before);
});

test("a known account with no name is reported as nameless", async () => {
  await makeAccount("b");
  await link("b", ann);
  const { name, token } = await signIn(ann, signedOut);
  assert.equal(name, null);
  assert.equal(tokenUid(token), "b");
  assert.deepEqual(await docs("names"), {});
});

test("a registered account connects a new Discord id", async () => {
  await makeRegistered("a", "Al");
  await db.doc("names/al").set({ uid: "a" });
  assert.deepEqual(await signIn(ann, registered("a")), {
    result: "connected",
    discordId: "111",
    discordName: "ann_d",
  });
  const state = await world();
  assert.equal(state.discordLinks["111"].uid, "a");
  assert.deepEqual(state.names, { al: { uid: "a" } });
  assert.deepEqual(state.users, {
    a: { name: "Al", claims: { discordId: "111", discordName: "ann_d" } },
  });
  await assertProfiles(ann);
});

test("a registered account can't connect the Discord id of an account with a password", async () => {
  await makeRegistered("a", "Al");
  await makeRegistered("b", "Bo");
  await link("b", ann, "Ann");
  await refuses(
    () => signIn({ ...ann, username: "changed" }, registered("a")),
    "failed-precondition",
    "Discord linked elsewhere"
  );
});

test("a registered account takes its Discord id from the account Discord made", async () => {
  await makeRegistered("a", "Al");
  await db.doc("names/al").set({ uid: "a" });
  await makeAccount("b");
  await link("b", ann, "ann_d");
  const { tokensValidAfterTime } = await auth.getUser("b");
  const renamed = { ...ann, username: "ann_new" };
  assert.deepEqual(await signIn(renamed, registered("a")), {
    result: "connected",
    discordId: "111",
    discordName: "ann_new",
  });
  const state = await world();
  const { linkedAt, ...saved } = state.discordLinks["111"];
  assert.ok(linkedAt.toMillis() > 0);
  assert.deepEqual(state.discordMoves, {});
  assert.deepEqual(saved, {
    uid: "a",
    username: "ann_new",
    displayName: "Ann D",
    avatar: "hash1",
  });
  // The name the other account held is free again
  assert.deepEqual(state.names, { al: { uid: "a" } });
  assert.deepEqual(state.users, {
    a: { name: "Al", claims: { discordId: "111", discordName: "ann_new" } },
    b: { name: undefined, claims: {} },
  });
  // Whoever is still signed in to the other account is signed out
  assert.notEqual(
    (await auth.getUser("b")).tokensValidAfterTime,
    tokensValidAfterTime
  );
  await assertProfiles(renamed);
  // Signing in with Discord now leads to the registered account
  const { name, token } = await signIn(renamed, signedOut);
  assert.equal(tokenUid(token), "a");
  assert.equal(name, "Al");
});

test("an account that played native games connects Discord like any other", async () => {
  await makeRegistered("a", "Al");
  await makeAccount("b");
  await link("b", ann, "ann_d");
  // What PTN Ninja's own online games left behind, which no longer counts
  for (const collection of ["gamesPublic", "gamesPrivate"]) {
    const games = db.collection(collection);
    await games.doc("finished").set({
      config: { players: ["b", "x"] },
      state: { hasEnded: true },
    });
    await games.doc("unfinished").set({
      config: { players: ["x", "b"] },
      state: { hasEnded: false },
    });
    await games
      .doc("invitation")
      .set({ config: { players: ["x", null], reservedFor: "b" } });
  }
  assert.deepEqual(await signIn(ann, registered("a")), {
    result: "connected",
    discordId: "111",
    discordName: "ann_d",
  });
  const state = await world();
  assert.equal(state.discordLinks["111"].uid, "a");
  assert.deepEqual(state.discordMoves, {});
  assert.deepEqual(state.names, {});
  assert.deepEqual(state.users.b, { name: undefined, claims: {} });
});

test("only an account with a password takes a Discord id from another", async () => {
  // One that Discord made, and that lost its own Discord id since
  await makeAccount("a");
  await makeAccount("b");
  await link("b", ann, "ann_d");
  await refuses(
    () => signIn(ann, discordUser("a", other)),
    "failed-precondition",
    "Discord linked elsewhere"
  );
});

test("a Discord id isn't taken from a disabled account", async () => {
  await makeRegistered("a", "Al");
  await makeAccount("b", { disabled: true });
  await link("b", ann, "ann_d");
  await refuses(
    () => signIn(ann, registered("a")),
    "failed-precondition",
    "Discord linked elsewhere"
  );
});

test("a later sign-in finishes a move that a failure of Auth left undone", async () => {
  const broken = (method, uid) => ({
    auth: authWith({
      [method]: (id, ...args) =>
        id === uid
          ? Promise.reject(new Error("Auth down"))
          : auth[method](id, ...args),
    }),
  });
  const methods = ["setCustomUserClaims", "updateUser", "revokeRefreshTokens"];
  // Finished by connecting again, by signing in signed out, and by connecting
  // again after disconnecting
  for (const finish of ["connect", "signedOut", "reconnect"]) {
    await clearFirestore();
    const { users } = await auth.listUsers();
    await auth.deleteUsers(users.map(({ uid }) => uid));
    await makeRegistered("a", "Al");
    await makeAccount("b");
    await link("b", ann, "ann_d");
    const { tokensValidAfterTime } = await auth.getUser("b");
    for (const method of methods) {
      await assert.rejects(signIn(ann, registered("a"), broken(method, "b")));
      assert.deepEqual(
        await docs("discordMoves"),
        { b: { discordId: "111" } },
        method
      );
    }
    // The caller is connected all the same
    assert.equal((await claimsOf("a")).discordId, "111", finish);
    if (finish === "signedOut") {
      const { token } = await signIn(ann, signedOut);
      assert.equal(tokenUid(token), "a");
    } else {
      if (finish === "reconnect") {
        await discordDisconnectHandler({}, registered("a"), deps(null));
      }
      await signIn(ann, registered("a"));
    }
    const state = await world();
    assert.equal(state.discordLinks["111"].uid, "a", finish);
    assert.deepEqual(state.discordMoves, {}, finish);
    assert.deepEqual(state.names, {}, finish);
    assert.deepEqual(
      state.users,
      {
        a: { name: "Al", claims: { discordId: "111", discordName: "ann_d" } },
        b: { name: undefined, claims: {} },
      },
      finish
    );
    assert.notEqual(
      (await auth.getUser("b")).tokensValidAfterTime,
      tokensValidAfterTime,
      finish
    );
  }
});

test("a move is finished though the account it was taken from is gone", async () => {
  await makeRegistered("a", "Al");
  await makeAccount("b");
  await link("b", ann, "ann_d");
  await assert.rejects(
    signIn(ann, registered("a"), {
      auth: authWith({
        revokeRefreshTokens: () => Promise.reject(new Error("Auth down")),
      }),
    })
  );
  await auth.deleteUser("b");
  await signIn(ann, registered("a"));
  const state = await world();
  assert.deepEqual(state.discordMoves, {});
  assert.deepEqual(state.users, {
    a: { name: "Al", claims: { discordId: "111", discordName: "ann_d" } },
  });
});

test("an account that holds a Discord id can't take another's", async () => {
  await makeRegistered("a", "Al");
  await link("a", other);
  await makeAccount("b");
  await link("b", ann, "ann_d");
  await refuses(
    () => signIn(ann, registered("a")),
    "failed-precondition",
    "Discord already connected"
  );
});

test("connecting the same Discord id again refreshes it", async () => {
  await makeRegistered("a", "Al");
  await link("a", ann);
  const renamed = { ...ann, username: "ann_new", displayName: "New" };
  assert.deepEqual(await signIn(renamed, registered("a")), {
    result: "connected",
    discordId: "111",
    discordName: "ann_new",
  });
  const state = await world();
  assert.equal(state.discordLinks["111"].uid, "a");
  assert.equal(state.discordLinks["111"].username, "ann_new");
  assert.equal(state.discordLinks["111"].linkedAt.toMillis(), 0);
  assert.deepEqual(state.names, {});
  assert.deepEqual(state.users, {
    a: { name: "Al", claims: { discordId: "111", discordName: "ann_new" } },
  });
  await assertProfiles(renamed);
});

test("an account that holds a Discord id can't connect another", async () => {
  await makeRegistered("a", "Al");
  await link("a", ann);
  const attempt = () => signIn(other, registered("a"));
  const error = ["failed-precondition", "Discord already connected"];
  await refuses(attempt, ...error);
  // Also when the other id is someone else's
  await makeAccount("b");
  await link("b", other);
  await refuses(attempt, ...error);
});

test("a new account whose username can't be its name gets none", async () => {
  await makeRegistered("a", "Taken");
  await db.doc("names/taken").set({ uid: "a" });
  for (const [index, username] of ["Taken", "ab", 'a"b', "__ann__"].entries()) {
    const id = `90${index}`;
    const result = await signIn({ ...ann, id, username }, signedOut);
    assert.equal(result.result, "signedIn");
    assert.equal(result.name, null);
    const uid = tokenUid(result.token);
    assert.equal((await docs("discordLinks"))[id].uid, uid);
    assert.equal((await auth.getUser(uid)).displayName, undefined);
    assert.deepEqual(await claimsOf(uid), {
      discordId: id,
      discordName: username,
    });
  }
  assert.deepEqual(await docs("names"), { taken: { uid: "a" } });
});

test("a Discord account's own change of display name is not its name", async () => {
  await makeAccount("b");
  await link("b", ann, "Ann");
  await auth.updateUser("b", { displayName: "Champion" });
  assert.equal((await signIn(ann, signedOut)).name, "ann");
  assert.equal((await auth.getUser("b")).displayName, "ann");
});

test("two signed-out sign-ins at once for one Discord id end in one account", async () => {
  for (let round = 0; round < 5; round++) {
    const person = { ...ann, id: `70${round}`, username: `racer${round}` };
    // Neither goes on until both have made an account
    let release;
    const bothMade = new Promise((resolve) => (release = resolve));
    const recorder = recordingAuth();
    const createUser = async (props) => {
      const user = await recorder.auth.createUser(props);
      if (recorder.created.length === 2) {
        release();
      }
      await bothMade;
      return user;
    };
    const overrides = {
      auth: new Proxy(recorder.auth, {
        get: (target, key) => (key === "createUser" ? createUser : target[key]),
      }),
    };
    const results = await Promise.all([
      signIn(person, signedOut, overrides),
      signIn(person, signedOut, overrides),
    ]);
    const winner = (await docs("discordLinks"))[person.id].uid;
    assert.equal(recorder.created.length, 2);
    assert.ok(recorder.created.includes(winner));
    assert.deepEqual(
      recorder.deleted,
      recorder.created.filter((uid) => uid !== winner)
    );
    for (const { result, token, name } of results) {
      assert.equal(result, "signedIn");
      assert.equal(tokenUid(token), winner);
      assert.equal(name, person.username);
    }
    assert.equal((await claimsOf(winner)).discordId, person.id);
    assert.deepEqual((await docs("names"))[person.username], { uid: winner });
    assert.equal((await uids()).length, round + 1);
  }
});

test("an account that can't be deleted doesn't stop the sign-in that lost", async () => {
  // Another sign-in takes the Discord id while this one makes its account
  const recorder = recordingAuth({
    deleteUser: () => Promise.reject(new Error("Auth down")),
  });
  const createUser = async (props) => {
    const user = await recorder.auth.createUser(props);
    await makeAccount("b");
    await link("b", ann, "Ann");
    return user;
  };
  let result;
  const lines = await muted(async () => {
    result = await signIn(ann, signedOut, {
      auth: new Proxy(recorder.auth, {
        get: (target, key) => (key === "createUser" ? createUser : target[key]),
      }),
    });
  });
  assert.equal(tokenUid(result.token), "b");
  assert.equal(result.name, "Ann");
  assert.equal(lines.length, 1);
  assert.ok(JSON.stringify(lines).includes(recorder.created[0]));
});

test("two registered accounts racing for one Discord id: one is refused", async () => {
  await makeRegistered("a", "Al");
  await makeRegistered("b", "Bo");
  const results = await Promise.allSettled([
    signIn(ann, registered("a")),
    signIn(ann, registered("b")),
  ]);
  const lost = results.filter(({ status }) => status === "rejected");
  assert.equal(lost.length, 1);
  assert.equal(lost[0].reason.message, "Discord linked elsewhere");
  const winner = results[0].status === "fulfilled" ? "a" : "b";
  assert.equal((await docs("discordLinks"))["111"].uid, winner);
  assert.equal((await claimsOf(winner)).discordId, "111");
  assert.deepEqual(await claimsOf(winner === "a" ? "b" : "a"), {});
});

test("one account racing to connect two Discord ids gets one", async () => {
  await makeRegistered("a", "Al");
  const results = await Promise.allSettled([
    signIn(ann, registered("a")),
    signIn(other, registered("a")),
  ]);
  const lost = results.filter(({ status }) => status === "rejected");
  assert.equal(lost.length, 1);
  assert.equal(lost[0].reason.message, "Discord already connected");
  const ids = Object.keys(await docs("discordLinks"));
  assert.equal(ids.length, 1);
  assert.equal((await claimsOf("a")).discordId, ids[0]);
});

test("two Discord ids racing for one username: one gets the name", async () => {
  const results = await Promise.all([
    signIn(ann, signedOut),
    signIn({ ...other, username: ann.username }, signedOut),
  ]);
  const made = results.map(({ token }) => tokenUid(token));
  const links = await docs("discordLinks");
  assert.deepEqual(made, [links["111"].uid, links["222"].uid]);
  const won = results.findIndex(({ name }) => name === "ann_d");
  assert.notEqual(won, -1);
  assert.equal(results[1 - won].name, null);
  assert.deepEqual(await docs("names"), { ann_d: { uid: made[won] } });
  assert.equal((await auth.getUser(made[won])).displayName, "ann_d");
  assert.equal((await auth.getUser(made[1 - won])).displayName, undefined);
});

test("a display name with no names document behind it is not a name", async () => {
  // Registered with an email, but lost the name to someone else
  await makeRegistered("a", "Al");
  await link("a", ann);
  await db.doc("names/al").set({ uid: "b" });
  const { name, token } = await signIn(ann, signedOut);
  assert.equal(tokenUid(token), "a");
  assert.equal(name, null);
  assert.deepEqual(await docs("names"), { al: { uid: "b" } });
});

test("a Discord account is a registered caller", async () => {
  await makeAccount("b");
  await link("b", ann, "Ann");
  const caller = discordUser("b", ann);
  assert.deepEqual(await signIn(ann, caller), {
    result: "connected",
    discordId: "111",
    discordName: "ann_d",
  });
  await refuses(
    () => signIn(other, caller),
    "failed-precondition",
    "Discord already connected"
  );
});

test("a link to a deleted account is replaced", async () => {
  await makeRegistered("a", "Al");
  for (const caller of [signedOut, registered("a")]) {
    await db.doc("discordLinks/111").set({
      uid: "gone",
      username: "old",
      displayName: "Old",
      avatar: null,
      linkedAt: new Date(0),
    });
    const { token } = await signIn(ann, caller);
    const uid = token ? tokenUid(token) : "a";
    const saved = (await docs("discordLinks"))["111"];
    assert.equal(saved.uid, uid);
    assert.equal(saved.username, "ann_d");
    assert.notEqual(saved.linkedAt.toMillis(), 0);
    assert.equal((await claimsOf(uid)).discordId, "111");
  }
});

test("Discord's failures are reported and logged, and change nothing", async () => {
  await makeRegistered("a", "Al");
  for (const caller of [signedOut, registered("a")]) {
    const lines = await muted(async () => {
      await refuses(
        () => signIn(new DiscordError("rejected", 401), caller),
        "permission-denied",
        "Discord sign-in expired"
      );
      await refuses(
        () => signIn(new DiscordError("unavailable"), caller),
        "unavailable",
        "Discord unavailable"
      );
    });
    assert.equal(lines.length, 2);
    assert.match(JSON.stringify(lines[0]), /rejected.*401/);
    assert.match(JSON.stringify(lines[1]), /unavailable/);
  }
});

test("bad requests never reach Discord", async () => {
  await makeRegistered("a", "Al");
  const never = deps(null, {
    identify: () => assert.fail("Discord was called"),
  });
  for (const data of [
    { code: "code", redirectUri: "https://evil.example/auth/discord" },
    { code: "code", redirectUri: `${REDIRECT}/` },
    { code: "code" },
    { code: "", redirectUri: REDIRECT },
    { code: 5, redirectUri: REDIRECT },
    { redirectUri: REDIRECT },
    null,
    undefined,
  ]) {
    for (const caller of [signedOut, registered("a")]) {
      await refuses(
        () => discordAuthHandler(data, caller, never),
        "invalid-argument",
        "Invalid sign-in request"
      );
    }
  }
});

test("a caller whose account is gone can't be linked", async () => {
  await refuses(
    () => signIn(ann, registered("gone")),
    "unauthenticated",
    "Not signed in"
  );
});

test("signing in again finishes what a failure of Auth left undone", async () => {
  const broken = (method) => ({
    auth: authWith({ [method]: () => Promise.reject(new Error("Auth down")) }),
  });
  await assert.rejects(signIn(ann, signedOut, broken("setCustomUserClaims")));
  await assert.rejects(signIn(ann, signedOut, broken("updateUser")));
  await assert.rejects(signIn(ann, signedOut, broken("createCustomToken")));
  const { result, name, token } = await signIn(ann, signedOut);
  assert.equal(result, "signedIn");
  assert.equal(name, "ann_d");
  const uid = tokenUid(token);
  const state = await world();
  assert.equal(state.discordLinks["111"].uid, uid);
  assert.deepEqual(state.names, { ann_d: { uid } });
  assert.deepEqual(state.users, {
    [uid]: {
      name: "ann_d",
      claims: { discordId: "111", discordName: "ann_d" },
    },
  });
});

//#region discordDisconnect

const disconnect = (caller, overrides) =>
  discordDisconnectHandler({}, caller, deps(null, overrides));

test("disconnecting removes the link and the claims", async () => {
  await makeRegistered("a", "Al");
  await signIn(ann, registered("a"));
  assert.deepEqual(await disconnect(registered("a")), {});
  const state = await world();
  assert.deepEqual(state.discordLinks, {});
  assert.deepEqual(state.users, { a: { name: "Al", claims: {} } });
  await assertProfiles(ann, false);
  // The id is free again
  await makeRegistered("b", "Bo");
  await signIn(ann, registered("b"));
  assert.equal((await docs("discordLinks"))["111"].uid, "b");
});

test("an account with no password can't disconnect", async () => {
  const uid = tokenUid((await signIn(ann, signedOut)).token);
  await refuses(
    () => disconnect(discordUser(uid, ann)),
    "failed-precondition",
    "Add a password first"
  );
});

test("a Discord account can disconnect once it has a password", async () => {
  await makeAccount("b");
  await link("b", ann, "Ann");
  const caller = discordUser("b", ann);
  await refuses(
    () => disconnect(caller),
    "failed-precondition",
    "Add a password first"
  );
  await auth.updateUser("b", { email: "b@example.com", password: "secret123" });
  assert.deepEqual(await disconnect(caller), {});
  assert.deepEqual(await docs("discordLinks"), {});
  assert.deepEqual(await claimsOf("b"), {});
});

test("disconnecting needs a caller with a Discord id", async () => {
  await makeRegistered("a", "Al");
  await refuses(
    () => disconnect(registered("a")),
    "failed-precondition",
    "Discord not connected"
  );
  await refuses(
    () => disconnect({ auth: null }),
    "unauthenticated",
    "Not signed in"
  );
});

test("disconnecting again finishes what a failure of Auth left undone", async () => {
  await makeRegistered("a", "Al");
  await signIn(ann, registered("a"));
  await assert.rejects(
    disconnect(registered("a"), {
      auth: authWith({
        setCustomUserClaims: () => Promise.reject(new Error("Auth down")),
      }),
    })
  );
  assert.deepEqual(await disconnect(registered("a")), {});
  assert.deepEqual(await claimsOf("a"), {});
});

test("claims written late follow the link, not the call that wrote them", async () => {
  await makeRegistered("a", "Al");
  // Disconnected while the connecting call is about to write its claims
  let interrupted = false;
  await signIn(ann, registered("a"), {
    auth: authWith({
      setCustomUserClaims: async (uid, claims) => {
        if (!interrupted) {
          interrupted = true;
          await disconnect(registered("a"));
        }
        return auth.setCustomUserClaims(uid, claims);
      },
    }),
  });
  assert.deepEqual(await docs("discordLinks"), {});
  assert.deepEqual(await claimsOf("a"), {});
});

//#region claimName

const claimName = (name, caller, overrides) =>
  claimNameHandler({ name }, caller, deps(null, overrides));

test("a nameless Discord account claims a name", async () => {
  await makeAccount("g1");
  await link("g1", ann);
  assert.deepEqual(await claimName(" Ann ", registered("g1")), { name: "Ann" });
  const state = await world();
  assert.deepEqual(state.names, { ann: { uid: "g1" } });
  assert.equal(state.users.g1.name, "Ann");
  assert.equal(state.users.g1.claims.discordId, "111");
  // Only once
  await refuses(
    () => claimName("Another", registered("g1")),
    "failed-precondition",
    "Name already set"
  );
});

test("a Discord account that wrote its own display name can still claim a name", async () => {
  await makeAccount("g1", { displayName: "Champion" });
  await link("g1", ann);
  const caller = discordUser("g1", ann);
  assert.deepEqual(await claimName("Ann", caller), { name: "Ann" });
  assert.deepEqual(await docs("names"), { ann: { uid: "g1" } });
  assert.equal((await auth.getUser("g1")).displayName, "Ann");
});

test("an email account that lost its name to another can claim one", async () => {
  await makeRegistered("a", "Alex");
  await db.doc("names/alex").set({ uid: "b" });
  await refuses(
    () => claimName("Alex", registered("a")),
    "already-exists",
    "Player exists"
  );
  assert.deepEqual(await claimName("Alan", registered("a")), { name: "Alan" });
  assert.deepEqual(await docs("names"), {
    alex: { uid: "b" },
    alan: { uid: "a" },
  });
  assert.equal((await auth.getUser("a")).displayName, "Alan");
});

test("an account that owns a name can't claim another", async () => {
  await makeRegistered("a", "Alex");
  await db.doc("names/alex").set({ uid: "a" });
  await makeAccount("g1");
  await link("g1", ann, "Ann");
  const error = ["failed-precondition", "Name already set"];
  for (const name of ["Alan", "Alex "]) {
    await refuses(() => claimName(name, registered("a")), ...error);
  }
  for (const name of ["Bea", "ANN"]) {
    await refuses(() => claimName(name, discordUser("g1", ann)), ...error);
  }
  // Nor by changing its display name first
  await auth.updateUser("g1", { displayName: "Champion" });
  await refuses(() => claimName("Champion", discordUser("g1", ann)), ...error);
});

test("claimName refuses taken and invalid names, accounts nobody can sign in to, and the signed out", async () => {
  await makeRegistered("a", "Taken");
  await db.doc("names/taken").set({ uid: "a" });
  await makeAccount("g1");
  await link("g1", ann);
  await makeAccount("g2");
  await refuses(
    () => claimName("TAKEN", registered("g1")),
    "already-exists",
    "Player exists"
  );
  for (const name of ["ab", 'a"b', "", undefined, "a/b/c"]) {
    await refuses(
      () => claimName(name, registered("g1")),
      "invalid-argument",
      "Invalid name"
    );
  }
  await refuses(
    () => claimName("Free", registered("g2")),
    "unauthenticated",
    "Not signed in"
  );
  await refuses(
    () => claimName("Free", { auth: null }),
    "unauthenticated",
    "Not signed in"
  );
});

test("two accounts racing for one name leave one owner", async () => {
  await makeAccount("g1");
  await link("g1", ann);
  await makeAccount("g2");
  await link("g2", other);
  const uids = ["g1", "g2"];
  const results = await Promise.allSettled(
    uids.map((uid) => claimName("Ann", registered(uid)))
  );
  const won = results.findIndex(({ status }) => status === "fulfilled");
  const lost = results[1 - won];
  assert.equal(lost.status, "rejected");
  assert.equal(lost.reason.message, "Player exists");
  assert.deepEqual(await docs("names"), { ann: { uid: uids[won] } });
  assert.equal((await auth.getUser(uids[won])).displayName, "Ann");
  assert.equal((await auth.getUser(uids[1 - won])).displayName, undefined);
});

test("one account racing for two names gets one", async () => {
  await makeAccount("g1");
  await link("g1", ann);
  const results = await Promise.allSettled(
    ["Ann", "Bea"].map((name) => claimName(name, registered("g1")))
  );
  const won = results.filter(({ status }) => status === "fulfilled");
  const lost = results.filter(({ status }) => status === "rejected");
  assert.equal(won.length, 1);
  assert.equal(lost[0].reason.message, "Name already set");
  const { name } = won[0].value;
  assert.deepEqual(await docs("names"), {
    [name.toLowerCase()]: { uid: "g1" },
  });
  assert.equal((await auth.getUser("g1")).displayName, name);
});

test("claiming the same name again finishes what a failure of Auth left undone", async () => {
  await makeAccount("g1");
  await link("g1", ann);
  await assert.rejects(
    claimName("Ann", registered("g1"), {
      auth: authWith({
        updateUser: () => Promise.reject(new Error("Auth down")),
      }),
    })
  );
  assert.deepEqual(await claimName("Ann", registered("g1")), { name: "Ann" });
  assert.equal((await auth.getUser("g1")).displayName, "Ann");
});

//#region Cleanup

test("the cleanup spares a linked account whose claims were never set", async () => {
  await db.doc("discordLinks/111").set({ uid: "g1" });
  await db.doc("names/ann").set({ uid: "g1" });
  assert.equal(await deleteUserData("g1"), false);
  assert.deepEqual(await docs("names"), { ann: { uid: "g1" } });
  await db.doc("discordLinks/111").delete();
  assert.equal(await deleteUserData("g1"), true);
  assert.deepEqual(await docs("names"), {});
});

test("the cleanup leaves Discord accounts alone", () => {
  const { isInactive } = require("../index");
  const DAY = 864e5;
  const limit = Date.now() - 21 * DAY;
  const user = (days, props) => ({
    emailVerified: false,
    metadata: {
      lastRefreshTime: new Date(Date.now() - days * DAY).toUTCString(),
    },
    ...props,
  });
  assert.equal(isInactive(user(22), limit), true);
  assert.equal(isInactive(user(22, { customClaims: {} }), limit), true);
  assert.equal(isInactive(user(20), limit), false);
  assert.equal(isInactive(user(22, { emailVerified: true }), limit), false);
  assert.equal(
    isInactive(user(22, { customClaims: { discordId: "111" } }), limit),
    false
  );
});
