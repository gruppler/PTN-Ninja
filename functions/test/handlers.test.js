const test = require("node:test");
const assert = require("node:assert/strict");
const { adminDb, clearFirestore } = require("./helpers");
const { deleteUserData } = require("../lib/handlers");

test.beforeEach(clearFirestore);

test("deleteUserData reports games in either collection and keeps the name", async () => {
  const db = adminDb();
  await db.doc("names/carol").set({ uid: "carolUid" });
  await db
    .doc("gamesPrivate/g1")
    .set({ config: { players: ["carolUid", null] } });
  assert.equal(await deleteUserData("carolUid"), false);
  assert.equal((await db.doc("names/carol").get()).exists, true);
});

test("deleteUserData removes the name doc when the user has no games", async () => {
  const db = adminDb();
  await db.doc("names/carol").set({ uid: "carolUid" });
  await db.doc("names/bob").set({ uid: "bobUid" });
  assert.equal(await deleteUserData("carolUid"), true);
  assert.equal((await db.doc("names/carol").get()).exists, false);
  assert.equal((await db.doc("names/bob").get()).exists, true);
});
