// Ties Discord accounts to PTN Ninja accounts, and names those accounts.
//
// `discordLinks/{discordId}` says who is who; the account's custom claims
// follow it. Handlers take `{ identify, auth, db }`: the Discord call with its
// credentials bound, and the admin Auth and Firestore.
//
// Firestore changes are made in one transaction. Auth can't join it, so its
// changes come after and are written so that calling again completes them.

const functions = require("firebase-functions");
const { DiscordError, isAllowedRedirect } = require("./discord");
const { isRegistered } = require("./games");

// takBot's bots each keep their own profiles; accounts are shared by all
const PROFILE_COLLECTIONS = ["profiles", "staging_profiles"];

const MAX_NAME_LENGTH = 100;

const fail = (code, message) => {
  throw new functions.https.HttpsError(code, message);
};

const requireUid = (context) =>
  (context && context.auth && context.auth.uid) ||
  fail("unauthenticated", "Not signed in");

const isValidName = (name) => {
  if (typeof name !== "string") {
    return false;
  }
  const trimmed = name.trim();
  return (
    trimmed.length >= 3 &&
    trimmed.length <= MAX_NAME_LENGTH &&
    /^[^"{}]+$/.test(trimmed) &&
    // Firestore can't have these as the id of a names document
    !trimmed.includes("/") &&
    !/^__.*__$/.test(trimmed)
  );
};

const nameKey = (name) => name.trim().toLowerCase();

const linksOf = (db, uid) =>
  db.collection("discordLinks").where("uid", "==", uid);
const namesOf = (db, uid) => db.collection("names").where("uid", "==", uid);

// The account with this uid, or null
const getAccount = async (auth, uid) => {
  try {
    return await auth.getUser(uid);
  } catch (error) {
    if (error.code === "auth/user-not-found") {
      return null;
    }
    throw error;
  }
};

const avatarUrl = ({ id, avatar }) =>
  avatar
    ? `https://cdn.discordapp.com/avatars/${id}/${avatar}.png?size=128`
    : null;

const setProfiles = (transaction, db, discordId, profile) =>
  PROFILE_COLLECTIONS.forEach((collection) =>
    transaction.set(
      db.collection(collection).doc(discordId),
      { ...profile, updatedAt: new Date() },
      { merge: true }
    )
  );

// Make an account's claims say what its link says. The link is read again
// after writing: whichever racing call writes last also sees the last link.
const syncClaims = async ({ auth, db }, uid) => {
  const readClaims = async () => {
    const [link] = (await linksOf(db, uid).get()).docs;
    return link
      ? { discordId: link.id, discordName: link.data().username }
      : {};
  };
  const write = async (claims) => {
    await auth.setCustomUserClaims(uid, claims);
    const latest = await readClaims();
    return latest.discordId === claims.discordId &&
      latest.discordName === claims.discordName
      ? undefined
      : write(latest);
  };
  return write(await readClaims());
};

const hasPassword = (account) =>
  account.providerData.some(({ providerId }) => providerId === "password");

const GAME_COLLECTIONS = ["gamesPublic", "gamesPrivate"];
// What an account is seated at, and what it is invited to
const gamesOf = (db, uid) =>
  GAME_COLLECTIONS.map((collection) =>
    db
      .collection(collection)
      .where("config.players", "array-contains", uid)
      .select("state.hasEnded")
  );
const invitationsOf = (db, uid) =>
  GAME_COLLECTIONS.map((collection) =>
    db.collection(collection).where("config.reservedFor", "==", uid).limit(1)
  );

// Accounts whose Discord link was taken and that are yet to be told, by uid
const movesOf = (db, discordId) =>
  db.collection("discordMoves").where("discordId", "==", discordId);

// Link `person` to the caller, or refresh the link they already have.
// Returns the uid of the account that holds the Discord id, which is another
// than the caller's only for a guest.
//
// A caller with a password takes the link from an account that has none:
// Discord is the only way into such an account, and the caller has just shown
// they are that Discord person, so it is theirs. It is the account they made by
// signing in with Discord before logging in. Nobody can reach it afterwards, so
// it is left alone while it has a game to finish or an invitation; its name is
// let go unless it has played. One with a password is kept apart.
const linkDiscord = ({ auth, db }, person, callerUid, isGuest) =>
  db.runTransaction(async (transaction) => {
    const linkRef = db.collection("discordLinks").doc(person.id);
    const nameRef = isValidName(person.username)
      ? db.collection("names").doc(nameKey(person.username))
      : null;
    const [link, callerLinks, callerNames, nameDoc] = await Promise.all([
      transaction.get(linkRef),
      transaction.get(linksOf(db, callerUid)),
      transaction.get(namesOf(db, callerUid)),
      nameRef && transaction.get(nameRef),
    ]);
    const [caller, owner] = await Promise.all([
      getAccount(auth, callerUid),
      link.exists ? getAccount(auth, link.data().uid) : null,
    ]);
    if (!caller) {
      fail("unauthenticated", "Not signed in");
    }

    const holdsAnother = callerLinks.docs.some(({ id }) => id !== person.id);
    if (holdsAnother && !(isGuest && owner)) {
      fail("failed-precondition", "Discord already connected");
    }
    const isMove = Boolean(owner && owner.uid !== callerUid && !isGuest);
    if (
      isMove &&
      (hasPassword(owner) || owner.disabled || !hasPassword(caller))
    ) {
      fail("failed-precondition", "Discord linked elsewhere");
    }

    const { username, displayName, avatar } = person;
    const profile = {
      name: displayName,
      avatar: avatarUrl(person),
      connected: true,
    };
    if (isMove) {
      const queries = [
        ...gamesOf(db, owner.uid),
        ...invitationsOf(db, owner.uid),
      ];
      const [ownerNames, ...found] = await Promise.all([
        transaction.get(namesOf(db, owner.uid)),
        ...queries.map((query) => transaction.get(query)),
      ]);
      const games = found
        .slice(0, GAME_COLLECTIONS.length)
        .flatMap(({ docs }) => docs);
      const invitations = found.slice(GAME_COLLECTIONS.length);
      if (
        games.some((game) => !game.get("state.hasEnded")) ||
        invitations.some(({ empty }) => !empty)
      ) {
        fail("failed-precondition", "Discord account has games");
      }
      if (!games.length) {
        ownerNames.docs.forEach(({ ref }) => transaction.delete(ref));
      }
      transaction.set(linkRef, {
        uid: callerUid,
        username,
        displayName,
        avatar,
        linkedAt: new Date(),
      });
      transaction.set(db.collection("discordMoves").doc(owner.uid), {
        discordId: person.id,
      });
      setProfiles(transaction, db, person.id, profile);
      return callerUid;
    }

    const uid = owner ? owner.uid : callerUid;
    if (owner) {
      transaction.update(linkRef, { username, displayName, avatar });
    } else {
      transaction.set(linkRef, {
        uid,
        username,
        displayName,
        avatar,
        linkedAt: new Date(),
      });
      // An account that registered since this guest token was issued may have a
      // name already, or be about to claim its display name
      const hasName =
        !callerNames.empty ||
        (caller.providerData.length > 0 && !!caller.displayName);
      if (isGuest && !hasName && nameRef && !nameDoc.exists) {
        transaction.create(nameRef, { uid });
      }
    }
    setProfiles(transaction, db, person.id, profile);
    return uid;
  });

// Tell the accounts this Discord id was taken from: their claims and sessions
// go, and the display name of one that no longer holds a name. Each is noted in
// `discordMoves` until that's done, so a later sign-in finishes what failed.
const finishMoves = async (deps, discordId) => {
  const { auth, db } = deps;
  const moves = (await movesOf(db, discordId).get()).docs;
  await Promise.all(
    moves.map(async ({ id: uid, ref }) => {
      const account = await getAccount(auth, uid);
      // One that holds a Discord id again has been told since
      const isLinked = !(await linksOf(db, uid).get()).empty;
      if (account && !isLinked) {
        await syncClaims(deps, uid);
        const held = await namesOf(db, uid).get();
        // One with an email may be registering, its name about to be claimed
        if (held.empty && account.displayName && !account.providerData.length) {
          await auth.updateUser(uid, { displayName: null });
        }
        await auth.revokeRefreshTokens(uid);
      }
      await ref.delete();
    })
  );
};

// The player name of an account, or null if it has none. Anyone can write their
// own display name, so it is a name only if the account holds it in `names`. A
// display name that differs from the name held is put right; `spelling` is how
// that name is written, if it's the one held.
const settleName = async ({ auth, db }, uid, spelling) => {
  // Read before `names`: a name is claimed there first
  const { displayName, providerData } = await auth.getUser(uid);
  const held = (await namesOf(db, uid).get()).docs.map(({ id }) => id);
  if (displayName && held.includes(nameKey(displayName))) {
    return displayName;
  }
  const [key] = held;
  const name = key && nameKey(spelling) === key ? spelling.trim() : key || null;
  // An account with an email may be registering, its name about to be claimed
  if (name || (displayName && !providerData.length)) {
    await auth.updateUser(uid, { displayName: name });
  }
  return name;
};

// Sign a guest in with Discord, or connect Discord to a registered account
const discordAuthHandler = async (data, context, deps) => {
  const callerUid = requireUid(context);
  const { code, redirectUri } = data || {};
  if (!code || typeof code !== "string" || !isAllowedRedirect(redirectUri)) {
    fail("invalid-argument", "Invalid sign-in request");
  }

  let person;
  try {
    person = await deps.identify({ code, redirectUri });
  } catch (error) {
    if (!(error instanceof DiscordError)) {
      throw error;
    }
    console.error("Discord sign-in failed:", {
      reason: error.reason,
      status: error.status,
    });
    if (error.reason === "rejected") {
      fail("permission-denied", "Discord sign-in expired");
    }
    fail("unavailable", "Discord unavailable");
  }

  const isGuest = !isRegistered(context);
  const uid = await linkDiscord(deps, person, callerUid, isGuest);
  await syncClaims(deps, uid);
  await finishMoves(deps, person.id);
  if (!isGuest) {
    return {
      result: "connected",
      discordId: person.id,
      discordName: person.username,
    };
  }
  const name = await settleName(deps, uid, person.username);
  const token = await deps.auth.createCustomToken(uid);
  return { result: "signedIn", token, name };
};

const discordDisconnectHandler = async (data, context, deps) => {
  const { auth, db } = deps;
  const uid = requireUid(context);
  const account =
    (await getAccount(auth, uid)) || fail("unauthenticated", "Not signed in");
  await db.runTransaction(async (transaction) => {
    const links = (await transaction.get(linksOf(db, uid))).docs;
    if (!links.length) {
      if ((account.customClaims || {}).discordId) {
        // Disconnected before, but its claims were left behind
        return;
      }
      fail("failed-precondition", "Discord not connected");
    }
    if (!hasPassword(account)) {
      fail("failed-precondition", "Add a password first");
    }
    links.forEach((link) => {
      transaction.delete(link.ref);
      setProfiles(transaction, db, link.id, { connected: false });
    });
  });
  await syncClaims(deps, uid);
  return {};
};

// Name an account that holds none in `names`, whatever its display name: after
// a Discord sign-in whose username couldn't be its name, or a registration that
// lost its name to another
const claimNameHandler = async (data, context, { auth, db }) => {
  const uid = requireUid(context);
  if (!isRegistered(context)) {
    fail("failed-precondition", "Name already set");
  }
  const account =
    (await getAccount(auth, uid)) || fail("unauthenticated", "Not signed in");
  const { name } = data || {};
  if (!isValidName(name)) {
    fail("invalid-argument", "Invalid name");
  }
  const displayName = name.trim();
  const nameRef = db.collection("names").doc(nameKey(name));
  await db.runTransaction(async (transaction) => {
    const [nameDoc, held] = await Promise.all([
      transaction.get(nameRef),
      transaction.get(namesOf(db, uid)),
    ]);
    if (!held.empty) {
      const isUnfinished =
        held.docs.some(({ id }) => id === nameRef.id) &&
        nameKey(account.displayName || "") !== nameRef.id;
      if (isUnfinished) {
        // Claimed before, but the display name was never set
        return;
      }
      fail("failed-precondition", "Name already set");
    }
    if (nameDoc.exists) {
      fail("already-exists", "Player exists");
    }
    transaction.create(nameRef, { uid });
  });
  await auth.updateUser(uid, { displayName });
  return { name: displayName };
};

module.exports = {
  PROFILE_COLLECTIONS,
  isValidName,
  discordAuthHandler,
  discordDisconnectHandler,
  claimNameHandler,
};
