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

// The uid that a Discord id is linked to, or null
const linkedUid = async (db, discordId) => {
  const link = await db.collection("discordLinks").doc(discordId).get();
  return link.exists ? link.data().uid : null;
};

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

// Save who a Discord person is. A `uid` makes that account the owner of their
// Discord id; without one, the owner they have stays.
const savePerson = (transaction, db, person, uid) => {
  const { id, username, displayName, avatar } = person;
  const linkRef = db.collection("discordLinks").doc(id);
  const details = { username, displayName, avatar };
  if (uid) {
    transaction.set(linkRef, { uid, ...details, linkedAt: new Date() });
  } else {
    transaction.update(linkRef, details);
  }
  setProfiles(transaction, db, id, {
    name: displayName,
    avatar: avatarUrl(person),
    connected: true,
  });
};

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

// Accounts whose Discord link was taken and that are yet to be told, by uid
const movesOf = (db, discordId) =>
  db.collection("discordMoves").where("discordId", "==", discordId);

// Link `person` to the caller, or refresh the link they already have.
//
// A caller with a password takes the link from an account that has none:
// Discord is the only way into such an account, and the caller has just shown
// they are that Discord person, so it is theirs. It is the account they made by
// signing in with Discord before logging in. Nobody can reach it afterwards, so
// its name is let go. One with a password is kept apart.
const linkDiscord = ({ auth, db }, person, callerUid) =>
  db.runTransaction(async (transaction) => {
    const [link, callerLinks] = await Promise.all([
      transaction.get(db.collection("discordLinks").doc(person.id)),
      transaction.get(linksOf(db, callerUid)),
    ]);
    const [caller, owner] = await Promise.all([
      getAccount(auth, callerUid),
      link.exists ? getAccount(auth, link.data().uid) : null,
    ]);
    if (!caller) {
      fail("unauthenticated", "Not signed in");
    }
    if (callerLinks.docs.some(({ id }) => id !== person.id)) {
      fail("failed-precondition", "Discord already connected");
    }
    if (!owner) {
      savePerson(transaction, db, person, callerUid);
      return;
    }
    if (owner.uid === callerUid) {
      savePerson(transaction, db, person);
      return;
    }

    if (hasPassword(owner) || owner.disabled || !hasPassword(caller)) {
      fail("failed-precondition", "Discord linked elsewhere");
    }
    const ownerNames = await transaction.get(namesOf(db, owner.uid));
    ownerNames.docs.forEach(({ ref }) => transaction.delete(ref));
    savePerson(transaction, db, person, callerUid);
    transaction.set(db.collection("discordMoves").doc(owner.uid), {
      discordId: person.id,
    });
  });

// The uid of the account that owns this Discord id, its link refreshed. If none
// does, `newUid` becomes the owner, named after the person if that name is
// free; without a `newUid` the answer is null and nothing changes.
const claimOwner = ({ auth, db }, person, newUid) =>
  db.runTransaction(async (transaction) => {
    const nameRef = isValidName(person.username)
      ? db.collection("names").doc(nameKey(person.username))
      : null;
    const [link, nameDoc] = await Promise.all([
      transaction.get(db.collection("discordLinks").doc(person.id)),
      nameRef && transaction.get(nameRef),
    ]);
    const owner = link.exists ? await getAccount(auth, link.data().uid) : null;
    if (owner) {
      savePerson(transaction, db, person);
      return owner.uid;
    }
    if (!newUid) {
      return null;
    }
    savePerson(transaction, db, person, newUid);
    if (nameRef && !nameDoc.exists) {
      transaction.create(nameRef, { uid: newUid });
    }
    return newUid;
  });

// Delete an account just made that got no Discord id. A failure is only logged:
// nobody can sign in to the account.
const discardAccount = async (auth, uid) => {
  try {
    await auth.deleteUser(uid);
  } catch (error) {
    console.error(`Deleting unused account ${uid} failed:`, error);
  }
};

// Claim a Discord id for an account just made for it (see claimOwner). The claim
// can throw with its changes already made, so the link says whether to give the
// account up: deleting an owner would leave its name held for good.
const claimForNew = async ({ auth, db }, person, newUid) => {
  try {
    return await claimOwner({ auth, db }, person, newUid);
  } catch (error) {
    let owner;
    try {
      owner = await linkedUid(db, person.id);
    } catch (readError) {
      // It may own the link. If it doesn't, nobody can sign in to it anyway
      console.error(`Checking new account ${newUid} failed:`, readError);
      throw error;
    }
    if (owner === newUid) {
      return newUid;
    }
    await discardAccount(auth, newUid);
    throw error;
  }
};

// The uid of the account that owns this Discord id, made if there is none.
// Auth can't join the transaction that picks the owner, so an account is made
// first and deleted if another sign-in got there before it, or if that failed.
const findOrMakeOwner = async (deps, person) => {
  const existing = await claimOwner(deps, person);
  if (existing) {
    return existing;
  }
  const { uid: newUid } = await deps.auth.createUser({});
  const owner = await claimForNew(deps, person, newUid);
  if (owner !== newUid) {
    await discardAccount(deps.auth, newUid);
  }
  return owner;
};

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

// Get the account that owns this Discord id ready to be signed in to, and return
// its uid and name. The link is read again at the end: someone may have connected
// the Discord id to another account meanwhile, which is then the one to sign in
// to.
const prepareOwner = async (deps, person) => {
  const uid = await findOrMakeOwner(deps, person);
  await syncClaims(deps, uid);
  await finishMoves(deps, person.id);
  const name = await settleName(deps, uid, person.username);
  return (await linkedUid(deps.db, person.id)) === uid
    ? { uid, name }
    : prepareOwner(deps, person);
};

// Connect Discord to the caller's account or, if they aren't signed in, sign them
// in to the account that owns their Discord id. Anyone can call this: only the
// answer of `identify` says who they are, so nothing is read or changed before.
const discordAuthHandler = async (data, context, deps) => {
  const isSignedIn = Boolean(context && context.auth);
  const callerUid = isSignedIn ? requireUid(context) : null;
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

  if (isSignedIn) {
    await linkDiscord(deps, person, callerUid);
    await syncClaims(deps, callerUid);
    await finishMoves(deps, person.id);
    return {
      result: "connected",
      discordId: person.id,
      discordName: person.username,
    };
  }
  const { uid, name } = await prepareOwner(deps, person);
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
  const account = await getAccount(auth, uid);
  // One with neither a password nor Discord can't be signed in to again, and
  // would keep the name from everyone else
  if (
    !account ||
    !(hasPassword(account) || (account.customClaims || {}).discordId)
  ) {
    fail("unauthenticated", "Not signed in");
  }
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
