// The Firestore reads and writes of the account cleanup

const admin = require("firebase-admin");

// Share the app index.js (or the test harness) already initialized
const app = admin.apps.length ? admin.app() : admin.initializeApp();
const db = app.firestore();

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

module.exports = { deleteUserData };
