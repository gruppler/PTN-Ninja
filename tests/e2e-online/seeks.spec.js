// @ts-check
// Games put up in Discord for anyone to take. takBot mirrors them and answers
// the requests to post, join and cancel one. The specs play its part.
const { test, expect } = require("@playwright/test");
const {
  answerRequests,
  answerSeekRequests,
  clearSeeks,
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
test.beforeEach(clearSeeks);
test.afterEach(() => {
  if (stopTakbot) {
    stopTakbot();
    stopTakbot = null;
  }
});

/** Sign in with a Discord account connected, and return its id */
async function signInDiscord(page) {
  await signIn(page, await createAccount(`Seeker${Date.now().toString(36)}`));
  const me = unique();
  await connectDiscord(page, me);
  return me;
}

const takbot = (me) => {
  const { requests, stop } = answerSeekRequests(me);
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

const expectOpen = (page, ids, timeout = TIMEOUT) =>
  expect.poll(() => openSeeks(page), { timeout }).toEqual(ids);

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
  const me = await signInDiscord(page);
  const [mine, older, newer, expired] = Array.from({ length: 4 }, takbotSeekID);
  await seedSeek(mine, { discordId: me, createdAt: ago(3e5) });
  await seedSeek(older, { createdAt: ago(2e5) });
  await seedSeek(newer, { createdAt: ago(1e5), params: { size: 5 } });
  await seedSeek(expired, { expiresAt: ago(1000) });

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
  await openApp(page);
  const [first, second] = [takbotSeekID(), takbotSeekID()];
  await seedSeek(first, { createdAt: ago(1000) });
  await listen(page);
  await expectOpen(page, [first]);

  await dispatch(page, "UNLISTEN_SEEKS");
  expect(await openSeeks(page)).toEqual([]);
  await seedSeek(second);
  await page.waitForTimeout(1000);
  expect(await openSeeks(page)).toEqual([]);

  await listen(page);
  await expectOpen(page, [second, first]);
});

test("a seek leaves when its time passes", async ({ page }) => {
  const me = await signInDiscord(page);
  const [brief, mine, lasting] = Array.from({ length: 3 }, takbotSeekID);
  const expiresAt = new Date(Date.now() + 20000);
  await seedSeek(brief, { expiresAt });
  await seedSeek(mine, { discordId: me, expiresAt });
  await seedSeek(lasting, { createdAt: ago(1000) });
  await listen(page);
  await expect
    .poll(async () => (await openSeeks(page)).length, { timeout: TIMEOUT })
    .toBe(3);
  await expectMine(page, mine);

  // takBot hasn't deleted them
  await expectOpen(page, [lasting], 30000);
  await expectMine(page, null);
  expect(await mySeeks(page)).toEqual([]);
});

test("my seek is followed while my Discord account is connected", async ({
  page,
}) => {
  const me = await signInDiscord(page);
  const mine = takbotSeekID();
  await seedSeek(mine, { discordId: me });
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
  expect(await mySeeks(page)).toEqual([[mine, "joined"]]);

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

test("my seeks followed anew after an error drop one cancelled meanwhile", async ({
  page,
}) => {
  const me = await signInDiscord(page);
  const mine = takbotSeekID();
  await seedSeek(mine, { discordId: me });
  await expectMine(page, mine);

  await page.evaluate((me) => {
    const { listeners } = window.app.$store.state.online;
    listeners[`mySeeks:${me}`].error(new Error("Lost"));
  }, me);
  await deleteSeek(mine);
  await page.waitForTimeout(1000);
  await expectMine(page, mine);

  // As when the account is next read
  await dispatch(page, "LISTEN_MY_SEEKS");
  await expectMine(page, null);
});

test("joining asks takBot and opens the game it answers with", async ({
  page,
}) => {
  const me = await signInDiscord(page);
  const [id, other] = [takbotSeekID(), takbotSeekID()];
  await seedSeek(id);
  await seedSeek(other);
  await listen(page);
  await expect.poll(() => openSeeks(page)).toHaveLength(2);

  const requests = takbot(me);
  // Asked again meanwhile, it's the same one, and another is refused
  const asked = await page.evaluate(
    async ([id, other]) => {
      const { dispatch, state } = window.app.$store;
      const join = (id) =>
        dispatch("online/JOIN_SEEK", id).then(
          () => "joined",
          (error) => error.message
        );
      const answers = [id, id, other].map(join);
      const during = state.online.joiningSeek;
      return {
        answers: await Promise.all(answers),
        during,
        after: state.online.joiningSeek,
      };
    },
    [id, other]
  );
  expect(asked).toEqual({
    answers: ["joined", "joined", "takBot busy"],
    during: id,
    after: null,
  });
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
  ["Post it in a regular channel", "TakBot couldn't post that here."],
]) {
  test(`a refused join says why and opens nothing: ${reason}`, async ({
    page,
  }) => {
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
  const me = await signInDiscord(page);
  const id = takbotSeekID();
  await seedSeek(id, { discordId: me });
  await listen(page);
  await expectOpen(page, [id]);
  await expectMine(page, id);

  const requests = takbot(me);
  // Asked twice, as by a double click, it's one request
  const asked = await page.evaluate(async (id) => {
    const { dispatch, state } = window.app.$store;
    const cancel = () =>
      dispatch("online/CANCEL_SEEK", id).then(
        () => "cancelled",
        (error) => error.message
      );
    const answers = [cancel(), cancel()];
    const during = state.online.cancellingSeek;
    return {
      answers: await Promise.all(answers),
      during,
      after: state.online.cancellingSeek,
    };
  }, id);
  expect(asked).toEqual({
    answers: ["cancelled", "cancelled"],
    during: id,
    after: null,
  });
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
  const me = await signInDiscord(page);
  const before = await currentGame(page);
  const requests = takbot(me);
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
  await openApp(page);
  const id = takbotSeekID();
  await seedSeek(id);
  await listen(page);
  await expectOpen(page, [id]);
  await expectMine(page, null);
  expect(await dispatch(page, "JOIN_SEEK", id)).toEqual({
    error: "Not signed in",
  });
});
