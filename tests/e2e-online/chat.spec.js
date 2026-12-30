// @ts-check
// The store follows the Discord chat of the mirrored game on screen, and asks
// takBot to post in it. The specs play takBot's part.
const { test, expect } = require("@playwright/test");
const {
  answerRequests,
  connectDiscord,
  createAccount,
  deleteChat,
  pendingRequests,
  seedChat,
  seedTakbotGame,
  signIn,
  signInAsGuest,
  takbotGameID,
} = require("./helpers");

test.describe.configure({ timeout: 120000 });

const TIMEOUT = 20000;
const THREAD = { guildId: "1", channelId: "2", parentId: "3", exists: true };

let counter = 0;
const unique = () => `${Date.now()}${counter++}`;

let stopTakbot = null;
test.afterEach(() => {
  if (stopTakbot) {
    stopTakbot();
    stopTakbot = null;
  }
});

/** Seed a mirrored game whose first seat is `discordId` */
async function seedGame(discordId = "1", options = {}) {
  const id = takbotGameID();
  await seedTakbotGame(id, {
    config: { discordIds: [discordId, "2"] },
    discord: THREAD,
    ...options,
  });
  return id;
}

/** Three messages of a game's thread, seeded out of order, a second apart */
async function seedMessages(gameId) {
  const now = Date.now();
  const ids = [1, 2, 3].map((n) => `${gameId}-${n}`);
  const times = [1, 2, 3].map((n) => new Date(now - 10000 + n * 1000));
  for (const n of [2, 3, 1]) {
    await seedChat(gameId, {
      id: ids[n - 1],
      name: "White",
      text: `Message ${n}`,
      createdAt: times[n - 1],
      plyIndex: n === 1 ? null : n,
      via: n === 3 ? "app" : "discord",
    });
  }
  return { ids, times };
}

const waitForGame = (page, id) =>
  expect
    .poll(
      () =>
        page.evaluate((id) => {
          const store = window.app?.$store;
          return (
            store?.state.game.config?.id === id &&
            store.state.online.currentGame?.id === id &&
            Boolean(store.state.online.currentGame.game)
          );
        }, id),
      { timeout: 30000 }
    )
    .toBe(true);

async function openGame(page, id) {
  await page.goto(`/g/${id}`);
  await waitForGame(page, id);
}

const chatTexts = (page) =>
  page.evaluate(() =>
    window.app.$store.getters["online/chatMessages"].map(({ text }) => text)
  );

const expectChat = (page, texts) =>
  expect.poll(() => chatTexts(page), { timeout: TIMEOUT }).toEqual(texts);

const chatListeners = (page) =>
  page.evaluate(() =>
    Object.keys(window.app.$store.state.online.listeners).filter((key) =>
      key.startsWith("chat:")
    )
  );

const signInAccount = async (page) =>
  signIn(page, await createAccount(`Chatter${Date.now().toString(36)}`));

async function signInConnected(page) {
  const discordId = unique();
  await signInAccount(page);
  await connectDiscord(page, discordId);
  return discordId;
}

const canChat = (page) =>
  page.evaluate(() => window.app.$store.getters["online/canChat"]);

test("the chat of the game on screen is followed", async ({ page }) => {
  const id = await seedGame();
  const { ids, times } = await seedMessages(id);
  const [first, second] = ids;
  const other = await seedGame();
  await seedChat(other, { id: `${other}-1`, text: "Elsewhere" });
  await signInAsGuest(page);
  await openGame(page, id);

  await expectChat(page, ["Message 1", "Message 2", "Message 3"]);
  expect(
    await page.evaluate(() =>
      window.app.$store.getters["online/chatMessages"].map((message) => ({
        ...message,
        createdAt: message.createdAt instanceof Date,
      }))
    )
  ).toEqual(
    [1, 2, 3].map((n) => ({
      id: `${id}-${n}`,
      discordId: "1",
      name: "White",
      avatar: null,
      text: `Message ${n}`,
      createdAt: true,
      editedAt: null,
      plyIndex: n === 1 ? null : n,
      via: n === 3 ? "app" : "discord",
    }))
  );
  expect(await chatListeners(page)).toEqual([`chat:${id}`]);

  await seedChat(id, { id: `${id}-4`, text: "Message 4" });
  await expectChat(page, ["Message 1", "Message 2", "Message 3", "Message 4"]);

  await seedChat(id, {
    id: second,
    text: "Edited",
    createdAt: times[1],
    editedAt: new Date(),
  });
  await expectChat(page, ["Message 1", "Edited", "Message 3", "Message 4"]);
  expect(
    await page.evaluate(
      () =>
        window.app.$store.getters["online/chatMessages"][1].editedAt instanceof
        Date
    )
  ).toBe(true);

  await deleteChat(first);
  await expectChat(page, ["Edited", "Message 3", "Message 4"]);
});

test("another game shows only its own chat, and closing it leaves none", async ({
  page,
}) => {
  const id = await seedGame();
  await seedMessages(id);
  const other = await seedGame();
  await seedChat(other, { id: `${other}-1`, text: "Elsewhere" });
  await signInAsGuest(page);
  await openGame(page, id);
  await expectChat(page, ["Message 1", "Message 2", "Message 3"]);

  await page.evaluate(
    (id) => window.app.$store.dispatch("online/OPEN_GAME", { id }),
    other
  );
  await waitForGame(page, other);
  await expectChat(page, ["Elsewhere"]);
  // The first game is only followed in the background now
  expect(await chatListeners(page)).toEqual([`chat:${other}`]);

  await page.evaluate(() => window.app.$store.dispatch("game/REMOVE_GAME", 0));
  await waitForGame(page, id);
  await expectChat(page, ["Message 1", "Message 2", "Message 3"]);
  await page.evaluate(() => window.app.$store.dispatch("game/REMOVE_GAME", 0));
  await expect
    .poll(() => page.evaluate(() => window.app.$store.state.online.chat), {
      timeout: TIMEOUT,
    })
    .toBeNull();
  expect(await chatListeners(page)).toEqual([]);
});

for (const [who, expected, enter, options] of [
  ["a connected player", true, signInConnected],
  [
    "a connected spectator",
    true,
    async (page) => {
      await signInConnected(page);
    },
  ],
  ["a guest", false, signInAsGuest],
  [
    "a player of a game whose thread is gone",
    false,
    signInConnected,
    { discord: { ...THREAD, exists: false } },
  ],
  [
    "a player of a game another took over from",
    false,
    signInConnected,
    { nextGameId: "1234" },
  ],
]) {
  test(`${who} ${expected ? "can" : "can't"} chat`, async ({ page }) => {
    const discordId = (await enter(page)) || "1";
    const id = await seedGame(discordId, options);
    await seedChat(id, { id: `${id}-1`, text: "Hello" });
    await openGame(page, id);
    // Everyone signed in reads it, whoever can send
    await expectChat(page, ["Hello"]);
    await expect.poll(() => canChat(page), { timeout: TIMEOUT }).toBe(expected);
    expect(
      await page.evaluate(() => window.app.$store.getters["online/nextGameId"])
    ).toBe(options?.nextGameId || null);
  });
}

test("sending asks takBot, and a refusal is passed on", async ({ page }) => {
  const discordId = await signInConnected(page);
  const id = await seedGame(discordId);
  await openGame(page, id);
  await expect.poll(() => canChat(page), { timeout: TIMEOUT }).toBe(true);
  const requestsFor = async () =>
    (await pendingRequests()).filter((request) => request.gameId === id);

  await page.evaluate(() => {
    window.takbotTimeout = 60000;
    window.sent = null;
    window.app.$store.dispatch("online/SEND_CHAT", "  hi  ").then(
      () => (window.sent = "done"),
      (error) => (window.sent = error.message)
    );
  });
  await expect
    .poll(async () => (await requestsFor()).length, { timeout: TIMEOUT })
    .toBe(1);
  const [request] = await requestsFor();
  expect(request).toMatchObject({
    type: "chat",
    gameId: id,
    discordId,
    payload: { text: "hi" },
  });
  expect(request.payload).toEqual({ text: "hi" });

  stopTakbot = answerRequests((pending) =>
    pending.id === request.id
      ? { status: "rejected", reason: "Slow down" }
      : null
  );
  await expect
    .poll(() => page.evaluate(() => window.sent), { timeout: TIMEOUT })
    .toBe("Slow down");
  // It would arrive through the listener, had takBot posted it
  expect(await chatTexts(page)).toEqual([]);
});
