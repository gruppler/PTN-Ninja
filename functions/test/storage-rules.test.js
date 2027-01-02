const { test, before, after, beforeEach } = require("node:test");
const { assertFails, assertSucceeds } = require("@firebase/rules-unit-testing");
require("firebase/compat/storage");
const { storageRulesEnv } = require("./helpers");

let env;

// One rules file serves both buckets; each takBot has its own prefix
const images = ["chat/g1/1000/5", "staging_chat/g1/1000/5"];
// The first is the bucket's root
const folders = [
  "",
  "other",
  "chat/g1/1000",
  "chat",
  "staging_chat/g1/1000",
  "staging_chat",
];
const elsewhere = [
  "other/file",
  "chat/file",
  "chat/g1/file",
  "chat/g1/1000/5/more",
  "staging_chat/file",
  "staging_chat/g1/file",
  "staging_chat/g1/1000/5/more",
];

const signedOut = () => env.unauthenticatedContext().storage();
const signedIn = () =>
  env
    .authenticatedContext("alice", {
      firebase: { sign_in_provider: "custom" },
      discordId: "111",
    })
    .storage();

const png = new Uint8Array([137, 80, 78, 71]);
const metadata = { contentType: "image/png" };
// An upload is a thenable task, not a promise
const put = (ref) => ref.put(png, metadata).then();

async function seed(paths) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    for (const path of paths) {
      await put(ctx.storage().ref(path));
    }
  });
}

before(async () => {
  env = await storageRulesEnv();
});
beforeEach(async () => {
  await env.clearStorage();
  await seed([...images, ...elsewhere]);
});
after(async () => {
  await env.cleanup();
});

test("anyone can get a chat image, signed in or not", async () => {
  for (const storage of [signedOut(), signedIn()]) {
    for (const path of images) {
      await assertSucceeds(storage.ref(path).getMetadata());
      await assertSucceeds(storage.ref(path).getDownloadURL());
    }
  }
});

test("nobody can list them", async () => {
  for (const storage of [signedOut(), signedIn()]) {
    for (const path of folders) {
      await assertFails(storage.ref(path).listAll());
    }
  }
});

test("nobody can write, replace or delete one", async () => {
  for (const storage of [signedOut(), signedIn()]) {
    for (const path of images) {
      const fresh = path.replace(/5$/, "6");
      await assertFails(put(storage.ref(fresh)));
      await assertFails(put(storage.ref(path)));
      await assertFails(
        storage.ref(path).updateMetadata({ contentType: "text/html" })
      );
      await assertFails(storage.ref(path).delete());
    }
    for (const path of elsewhere) {
      await assertFails(put(storage.ref(path)));
      await assertFails(storage.ref(path).delete());
    }
  }
});

test("nothing else in the bucket can be read", async () => {
  for (const storage of [signedOut(), signedIn()]) {
    for (const path of elsewhere) {
      await assertFails(storage.ref(path).getMetadata());
    }
  }
});
