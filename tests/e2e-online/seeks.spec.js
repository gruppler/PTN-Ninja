// @ts-check
// Games put up in Discord for anyone to take. takBot mirrors them and answers
// the requests to post, join and cancel one. The specs play its part.
const { test, expect } = require("@playwright/test");
const {
  answerRequests,
  answerSeekRequests,
  connectDiscord,
  createAccount,
  deleteSeek,
  openApp,
  seedSeek,
  signIn,
  takbotSeekID,
} = require("./helpers");

test.describe.configure({ timeout: 90000 });

const TIMEOUT = 15000;

let counter = 0;
const unique = () => `${Date.now()}${counter++}`;

let stopTakbot = null;
test.afterEach(() => {
  if (stopTakbot) {
    stopTakbot();
    stopTakbot = null;
  }
});

/** Have the app read a Discord server that no other test has seeks in */
async function useServer(page) {
  const guildId = unique();
  await page.addInitScript((id) => {
    // @ts-ignore
    window.discordGuildID = id;
  }, guildId);
  return guildId;
}

/** Sign in with a Discord account connected, and return its id */
async function signInDiscord(page) {
  await signIn(page, await createAccount(`Seeker${Date.now().toString(36)}`));
  const me = unique();
  await connectDiscord(page, me);
  return me;
}

const takbot = (me, guildId) => {
  const { requests, stop } = answerSeekRequests(me, guildId);
  stopTakbot = stop;
  return requests;
};

const listen = (page) =>
  page.evaluate(() => window.app.$store.dispatch("online/LISTEN_SEEKS"));

/** Dispatch an online action: what it resolves with, or the reason it fails */
const dispatch = (page, action, payload) =>
  page.evaluate(
    ([action, payload]) =>
      window.app.$store.dispatch(`online/${action}`, payload).then(
        (result) => ({ result }),
        (error) => ({ error: error.message })
      ),
    [action, payload]
  );

const openSeeks = (page) =>
  page.evaluate(() =>
    window.app.$store.getters["online/openSeeks"].map(({ id }) => id)
  );

const expectOpen = (page, ids) =>
  expect.poll(() => openSeeks(page), { timeout: TIMEOUT }).toEqual(ids);

const mySeek = (page) =>
  page.evaluate(() => window.app.$store.getters["online/mySeek"]?.id ?? null);

const expectMine = (page, id) =>
  expect.poll(() => mySeek(page), { timeout: TIMEOUT }).toBe(id);

const mySeeks = (page) =>
  page.evaluate(() =>
    Object.values(window.app.$store.state.online.mySeeks).map(
      ({ id, status }) => [id, status]
    )
  );

const currentGame = (page) =>
  page.evaluate(() => window.app.$store.state.game.config?.id ?? null);

const ago = (ms) => new Date(Date.now() - ms);

test("open seeks arrive, mine first, and leave when taken", async ({
  page,
}) => {
  const guildId = await useServer(page);
  const me = await signInDiscord(page);
  const [mine, older, newer, elsewhere, expired] = Array.from(
    { length: 5 },
    takbotSeekID
  );
  await seedSeek(mine, { guildId, discordId: me, createdAt: ago(3e5) });
  await seedSeek(older, { guildId, createdAt: ago(2e5) });
  await seedSeek(newer, { guildId, createdAt: ago(1e5), params: { size: 5 } });
  await seedSeek(elsewhere, { guildId: unique() });
  await seedSeek(expired, { guildId, expiresAt: ago(1000) });

  await listen(page);
  await expectOpen(page, [mine, newer, older]);
  const seek = await page.evaluate((id) => {
    const seek = window.app.$store.state.online.seeks[id];
    return { ...seek, isDate: seek.createdAt instanceof Date };
  }, newer);
  expect(seek).toMatchObject({
    id: newer,
    name: "Someone",
    params: { size: 5 },
    status: "open",
    isDate: true,
  });

  await seedSeek(newer, {
    status: "joined",
    gameId: "1",
    joinedName: "Joiner",
    joinedAt: new Date(),
  });
  await expectOpen(page, [mine, older]);
  await deleteSeek(older);
  await expectOpen(page, [mine]);
});

test("no longer listened to, seeks are forgotten", async ({ page }) => {
  const guildId = await useServer(page);
  await openApp(page);
  const [first, second] = [takbotSeekID(), takbotSeekID()];
  await seedSeek(first, { guildId, createdAt: ago(1000) });
  await listen(page);
  await expectOpen(page, [first]);

  await dispatch(page, "UNLISTEN_SEEKS");
  expect(await openSeeks(page)).toEqual([]);
  await seedSeek(second, { guildId });
  await page.waitForTimeout(1000);
  expect(await openSeeks(page)).toEqual([]);

  await listen(page);
  await expectOpen(page, [second, first]);
});

test("a seek leaves when its time passes", async ({ page }) => {
  const guildId = await useServer(page);
  const me = await signInDiscord(page);
  const [brief, mine, lasting] = Array.from({ length: 3 }, takbotSeekID);
  const expiresAt = new Date(Date.now() + 10000);
  await seedSeek(brief, { guildId, expiresAt });
  await seedSeek(mine, { guildId, discordId: me, expiresAt });
  await seedSeek(lasting, { guildId, createdAt: ago(1000) });
  await listen(page);
  await expect
    .poll(async () => (await openSeeks(page)).length, { timeout: 8000 })
    .toBe(3);
  await expectMine(page, mine);

  // takBot hasn't deleted them
  await expectOpen(page, [lasting]);
  await expectMine(page, null);
  expect(await mySeeks(page)).toEqual([]);
});

test("without a Discord server set, listening says it's unavailable", async ({
  page,
}) => {
  await page.addInitScript(() => {
    // @ts-ignore
    window.discordGuildID = null;
  });
  await openApp(page);
  const message = await page.evaluate(
    () =>
      new Promise((resolve) => {
        window.app.$store.dispatch("online/LISTEN_SEEKS", {
          error: (error) => resolve(error.message),
        });
      })
  );
  expect(message).toBe("Discord unavailable");
});

test("my seek is followed while my Discord account is connected", async ({
  page,
}) => {
  const guildId = await useServer(page);
  const me = await signInDiscord(page);
  const [mine, elsewhere] = [takbotSeekID(), takbotSeekID()];
  await seedSeek(elsewhere, { guildId: unique(), discordId: me });
  await seedSeek(mine, { guildId, discordId: me });
  await expectMine(page, mine);

  // Joined, it's still mine but no longer open
  await seedSeek(mine, {
    status: "joined",
    gameId: "1",
    joinedName: "Joiner",
    joinedAt: new Date(),
    expiresAt: ago(1000),
  });
  await expectMine(page, null);
  expect((await mySeeks(page)).sort()).toEqual(
    [
      [mine, "joined"],
      [elsewhere, "open"],
    ].sort()
  );

  const isFollowed = () =>
    page.evaluate(() =>
      Object.keys(window.app.$store.state.online.listeners).some((key) =>
        key.startsWith("mySeeks:")
      )
    );
  expect(await isFollowed()).toBe(true);
  await dispatch(page, "LOG_OUT");
  expect(await isFollowed()).toBe(false);
  expect(await mySeeks(page)).toEqual([]);
});

test("joining asks takBot and opens the game it answers with", async ({
  page,
}) => {
  const guildId = await useServer(page);
  const me = await signInDiscord(page);
  const [id, other] = [takbotSeekID(), takbotSeekID()];
  await seedSeek(id, { guildId });
  await seedSeek(other, { guildId });
  await listen(page);
  await expect.poll(() => openSeeks(page)).toHaveLength(2);

  const requests = takbot(me, guildId);
  // Asked again meanwhile, it's the same one
  await page.evaluate(
    ([id, other]) =>
      Promise.all(
        [id, id, other].map((id) =>
          window.app.$store.dispatch("online/JOIN_SEEK", id)
        )
      ),
    [id, other]
  );
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    type: "joinSeek",
    gameId: null,
    discordId: me,
    payload: { seekId: id },
  });
  const discordIds = await page.evaluate(
    () => window.app.$store.state.game.config.discordIds
  );
  expect(discordIds).toEqual(["1", me]);
  await expectOpen(page, [other]);
});

for (const [reason, shown] of [
  ["Seek unavailable", "That game was already taken or is gone."],
  ["That's your own game", "That's your own game."],
  ["You already have an open game", "You already have an open game."],
  ["Post it in a regular channel", "takBot couldn't post that here."],
]) {
  test(`a refused join says why and opens nothing: ${reason}`, async ({
    page,
  }) => {
    await useServer(page);
    const me = await signInDiscord(page);
    const before = await currentGame(page);
    stopTakbot = answerRequests((request) =>
      request.discordId === me ? { status: "rejected", reason } : null
    );
    const message = await page.evaluate(
      (id) =>
        window.app.$store.dispatch("online/JOIN_SEEK", id).catch((error) => {
          window.app.$store.dispatch("ui/NOTIFY_ERROR", error);
          return error.message;
        }),
      takbotSeekID()
    );
    expect(message).toBe(reason);
    await expect(
      page.locator(".q-notification", { hasText: shown })
    ).toBeVisible();
    expect(await currentGame(page)).toBe(before);
  });
}

test("cancelling asks takBot", async ({ page }) => {
  const guildId = await useServer(page);
  const me = await signInDiscord(page);
  const id = takbotSeekID();
  await seedSeek(id, { guildId, discordId: me });
  await listen(page);
  await expectOpen(page, [id]);
  await expectMine(page, id);

  const requests = takbot(me, guildId);
  expect(await dispatch(page, "CANCEL_SEEK", id)).not.toHaveProperty("error");
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    type: "cancelSeek",
    gameId: null,
    payload: { seekId: id },
  });
  await expectOpen(page, []);
  await expectMine(page, null);
});

test("a new game with no opponent resolves with its seek and opens no game", async ({
  page,
}) => {
  const guildId = await useServer(page);
  const me = await signInDiscord(page);
  const before = await currentGame(page);
  const requests = takbot(me, guildId);
  const { result } = await dispatch(page, "START_DISCORD_GAME", {
    size: 5,
    color: "random",
  });
  expect(result).toEqual({ seekId: expect.any(String), listed: true });
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    type: "newGame",
    gameId: null,
    payload: { size: 5, color: "random" },
  });
  await expectMine(page, result.seekId);
  expect(await currentGame(page)).toBe(before);
  expect(
    await page.evaluate(
      () => window.app.$store.state.online.isStartingDiscordGame
    )
  ).toBe(false);
});

test("signed out, seeks are listed and joining is refused Not signed in", async ({
  page,
}) => {
  const guildId = await useServer(page);
  await openApp(page);
  const id = takbotSeekID();
  await seedSeek(id, { guildId });
  await listen(page);
  await expectOpen(page, [id]);
  await expectMine(page, null);
  expect(await dispatch(page, "JOIN_SEEK", id)).toEqual({
    error: "Not signed in",
  });
});
