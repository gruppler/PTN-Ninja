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
  deleteTakbotGame,
  expectThemedQuestion,
  openApp,
  seedSeek,
  seedTakbotGame,
  signIn,
  takbotGameID,
  takbotSeekID,
} = require("./helpers");
const { expectRowLayout } = require("../e2e/row-layout");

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

test("my seek is listed though there are too many to list them all", async ({
  page,
}) => {
  const me = await signInDiscord(page);
  const mine = takbotSeekID();
  // (the query takes those that expire last)
  await seedSeek(mine, { discordId: me, createdAt: ago(36e5) });
  await Promise.all(Array.from({ length: 50 }, () => seedSeek(takbotSeekID())));
  await listen(page);
  await expect
    .poll(async () => (await openSeeks(page)).length, { timeout: TIMEOUT })
    .toBe(51);
  const ids = await openSeeks(page);
  expect(ids[0]).toBe(mine);
  expect(new Set(ids).size).toBe(51);
  expect(
    await page.evaluate(
      (id) => id in window.app.$store.state.online.seeks,
      mine
    )
  ).toBe(false);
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

test("my seeks are followed anew once by themselves after an error", async ({
  page,
}) => {
  const me = await signInDiscord(page);
  const mine = takbotSeekID();
  await seedSeek(mine, { discordId: me });
  await expectMine(page, mine);

  // The wait for it is cut short
  const lose = () =>
    page.evaluate((me) => {
      const { setTimeout } = window;
      const waits = [];
      window.setTimeout = (handler, wait, ...args) => {
        waits.push(wait);
        return setTimeout(handler, wait === 30000 ? 1000 : wait, ...args);
      };
      try {
        const { listeners } = window.app.$store.state.online;
        listeners[`mySeeks:${me}`].error(new Error("Lost"));
      } finally {
        window.setTimeout = setTimeout;
      }
      return waits.includes(30000);
    }, me);
  const isFollowed = () =>
    page.evaluate(
      (me) => `mySeeks:${me}` in window.app.$store.state.online.listeners,
      me
    );
  expect(await lose()).toBe(true);
  expect(await isFollowed()).toBe(false);
  await deleteSeek(mine);
  await expect.poll(isFollowed, { timeout: TIMEOUT }).toBe(true);
  await expectMine(page, null);

  expect(await lose()).toBe(false);
  await page.waitForTimeout(2000);
  expect(await isFollowed()).toBe(false);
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

//#region The Open list and the form

const dialog = (page) => page.locator(".add-game");
const rows = (page) => dialog(page).locator(".seek-row");
const rowOf = (page, name) => rows(page).filter({ hasText: name });
const tab = (page, label) =>
  dialog(page).locator(".game-list-tabs .q-btn", { hasText: label });
const question = (page) => page.locator(".q-dialog-plugin");
const answer = (page, label) =>
  question(page).getByRole("button", { name: label, exact: true }).click();
const createButton = (page) =>
  dialog(page).getByRole("button", { name: "Create", exact: true });

async function go(page, path) {
  await page.evaluate((path) => {
    window.app.$router.push(path).catch(() => {});
  }, path);
  await expect(dialog(page)).toBeVisible();
}

const openList = async (page) => {
  await go(page, "/add/online/discord/open");
  await expect(dialog(page).locator(".seek-list")).toBeVisible();
};

const isListening = (page) =>
  page.evaluate(() => "seeks/open" in window.app.$store.state.online.listeners);

test("Anyone is offered first, and Create posts an open game and shows it under Open", async ({
  page,
}) => {
  const me = await signInDiscord(page);
  const before = await currentGame(page);
  await go(page, "/add/online/discord/new");
  const opponent = dialog(page).locator(".discord-opponent input").first();
  await expect(opponent).toHaveValue("Anyone");
  await opponent.click();
  await expect(page.locator(".q-menu .q-item").first()).toHaveText("Anyone");
  await page.locator(".q-menu .q-item").first().click();
  await expect(opponent).toHaveValue("Anyone");
  await expect(dialog(page).locator(".seek-public")).toHaveText(
    "Posted in Discord for anyone to join."
  );

  const requests = takbot(me);
  await createButton(page).click();
  await expect(tab(page, "Open")).toHaveClass(/bg-primary/, {
    timeout: TIMEOUT,
  });
  expect(new URL(page.url()).pathname).toBe("/add/online/discord/open");
  await expect(rows(page)).toHaveCount(1);
  // With the list to show it, nothing else needs to
  await expect(
    page.locator(".q-notification", { hasText: "was posted in Discord" })
  ).toHaveCount(0);
  await expect(rows(page).locator(".seek-cancel")).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({ type: "newGame", gameId: null });
  expect(requests[0].payload).not.toHaveProperty("opponentId");
  expect(await currentGame(page)).toBe(before);
});

test("an open game that can't be listed says so, and isn't looked for under Open", async ({
  page,
}) => {
  const me = await signInDiscord(page);
  await go(page, "/add/online/discord/new");
  stopTakbot = answerRequests((request) =>
    request.discordId === me
      ? {
          status: "done",
          result: {
            seekId: takbotSeekID(),
            channelId: "2",
            messageId: "3",
            listed: false,
          },
        }
      : null
  );
  await createButton(page).click();
  const notice = page.locator(".q-notification", {
    hasText: "posted in Discord, but it can't be listed here",
  });
  await expect(notice).toBeVisible({ timeout: TIMEOUT });
  await expect(dialog(page)).toHaveCount(0);
  expect(await isListening(page)).toBe(false);
});

test("a refused open game says why, and keeps the form", async ({ page }) => {
  const me = await signInDiscord(page);
  await go(page, "/add/online/discord/new");
  stopTakbot = answerRequests((request) =>
    request.discordId === me
      ? { status: "rejected", reason: "You already have an open game" }
      : null
  );
  await createButton(page).click();
  await expect(
    page.locator(".q-notification", {
      hasText: "You already have an open game.",
    })
  ).toBeVisible({ timeout: TIMEOUT });
  await expect(createButton(page)).toBeEnabled();
});

test("refused a second open game, I'm shown the way to the first", async ({
  page,
}) => {
  const me = await signInDiscord(page);
  const mine = takbotSeekID();
  await seedSeek(mine, { name: "Myself", discordId: me });
  await expectMine(page, mine);
  await go(page, "/add/online/discord/new");
  stopTakbot = answerRequests((request) =>
    request.discordId === me
      ? { status: "rejected", reason: "You already have an open game" }
      : null
  );
  await createButton(page).click();
  const notice = page.locator(".q-notification", {
    hasText: "You already have an open game.",
  });
  await expect(notice).toBeVisible({ timeout: TIMEOUT });
  await notice.getByRole("button", { name: "Open Games" }).click();
  await expect(tab(page, "Open")).toHaveClass(/bg-primary/);
  await expect(rowOf(page, "Myself").locator(".seek-cancel")).toBeVisible({
    timeout: TIMEOUT,
  });
});

test("a post whose dialog was closed is confirmed, with a way to it", async ({
  page,
}) => {
  const me = await signInDiscord(page);
  await go(page, "/add/online/discord/new");
  await createButton(page).click();
  await dialog(page).getByRole("button", { name: "Cancel" }).last().click();
  await expect(dialog(page)).toHaveCount(0);

  takbot(me);
  const notice = page.locator(".q-notification", {
    hasText: "Your open game was posted in Discord.",
  });
  await expect(notice).toBeVisible({ timeout: TIMEOUT });
  await notice.getByRole("button", { name: "Open Games" }).click();
  await expect(tab(page, "Open")).toHaveClass(/bg-primary/);
  expect(new URL(page.url()).pathname).toBe("/add/online/discord/open");
  await expect(rows(page).locator(".seek-cancel")).toBeVisible({
    timeout: TIMEOUT,
  });
});

test("a post that lands while the list isn't shown is confirmed", async ({
  page,
}) => {
  const me = await signInDiscord(page);
  await go(page, "/add/online/discord/new");
  await createButton(page).click();
  await dialog(page).getByRole("tab", { name: "Local" }).click();
  await expect(dialog(page).locator(".discord-game")).toHaveCount(0);

  takbot(me);
  const notice = page.locator(".q-notification", {
    hasText: "Your open game was posted in Discord.",
  });
  await expect(notice).toBeVisible({ timeout: TIMEOUT });
  expect(new URL(page.url()).pathname).toMatch(/^\/add\/local/);
  await notice.getByRole("button", { name: "Open Games" }).click();
  await expect(rows(page).locator(".seek-cancel")).toBeVisible({
    timeout: TIMEOUT,
  });
});

test("a post takBot is slow with goes to Open, to check there", async ({
  page,
}) => {
  const me = await signInDiscord(page);
  await go(page, "/add/online/discord/new");
  await page.evaluate(() => (window.takbotTimeout = 3000));
  stopTakbot = answerRequests((request) =>
    request.discordId === me ? { status: "handling" } : null
  );
  await createButton(page).click();
  await expect(
    page.locator(".q-notification", {
      hasText: "TakBot is taking a while. Check Open before posting again.",
    })
  ).toBeVisible({ timeout: TIMEOUT });
  await expect(tab(page, "Open")).toHaveClass(/bg-primary/);
  expect(new URL(page.url()).pathname).toBe("/add/online/discord/open");
});

for (const [what, action, name, button, shown] of [
  [
    "join",
    "joinSeek",
    "Ann",
    ".seek-join",
    "TakBot is taking a while. Check Mine before joining again.",
  ],
  [
    "cancel",
    "cancelSeek",
    "Myself",
    ".seek-cancel",
    "TakBot is taking a while. Check Open before cancelling again.",
  ],
]) {
  test(`a ${what} takBot is slow with says where to check, and the list stays`, async ({
    page,
  }) => {
    const me = await signInDiscord(page);
    const before = await currentGame(page);
    await seedSeek(takbotSeekID(), { name: "Ann" });
    await seedSeek(takbotSeekID(), { name: "Myself", discordId: me });
    await openList(page);
    await page.evaluate(() => (window.takbotTimeout = 3000));
    stopTakbot = answerRequests((request) =>
      request.discordId === me && request.type === action
        ? { status: "handling" }
        : null
    );
    await rowOf(page, name).locator(button).click();
    await answer(page, "OK");
    await expect(
      page.locator(".q-notification", { hasText: shown })
    ).toBeVisible({ timeout: TIMEOUT });
    await page.waitForTimeout(1000);
    await expect(rows(page)).toHaveCount(2);
    expect(new URL(page.url()).pathname).toBe("/add/online/discord/open");
    expect(await currentGame(page)).toBe(before);
  });
}

test("Open lists who is looking and what for", async ({ page }) => {
  await openApp(page);
  await openList(page);
  const empty = dialog(page).getByText("Nobody is looking for a game yet.");
  await expect(empty).toBeVisible({ timeout: TIMEOUT });
  await expect(dialog(page).locator(".game-list-tabs .q-btn")).toHaveText([
    "Open",
    "Ongoing",
    "Recent",
  ]);

  await seedSeek(takbotSeekID(), { name: "Plain", createdAt: ago(36e5) });
  await seedSeek(takbotSeekID(), {
    name: "Fussy",
    params: {
      size: 5,
      komi: 3.5,
      color: "white",
      opening: "no-swap",
      flats: 25,
      caps1: 2,
      inactiveInterval: -1,
      scratchboard: false,
    },
  });
  await seedSeek(takbotSeekID(), {
    name: "Placed",
    params: { color: "black", tps: "x4/x4/x4/1,x3 2 1" },
  });
  await expect(rows(page)).toHaveCount(3, { timeout: TIMEOUT });
  await expect(empty).toHaveCount(0);
  const plain = rowOf(page, "Plain");
  const fussy = rowOf(page, "Fussy");
  const placed = rowOf(page, "Placed");

  // As cards: who and the same details as any game's row
  for (const [row, name, details] of [
    [plain, "Plain", "6x6"],
    [
      fussy,
      "Fussy",
      "5x5 · komi 3.5 · No Swap · as Player 1 · Flats: 25 · Caps 1: 2 · Caps 2: 1",
    ],
    [placed, "Placed", "4x4 · as Player 2 · set position"],
  ]) {
    await expect(row.locator(".game-selector-title")).toHaveText(name);
    await expect(row.locator(".game-selector-details")).toHaveText(details);
    await expect(row.locator(".game-selector-details")).toHaveAttribute(
      "title",
      details
    );
    await expect(row.locator(".game-thumbnail, .player-avatar")).toHaveCount(0);
  }
  await expect(plain.locator(".relative-time")).toHaveText("1h");

  // As a table: everything
  await dialog(page).locator(".game-list-view").click();
  await expect(rows(page)).toHaveCount(3);
  await expect(plain).toContainText("6x6");
  await expect(plain).toContainText("about 1 hour ago");
  await expect(plain).not.toContainText("Reminder");
  await expect(plain).not.toContainText("Flats");
  await expect(plain.locator(".mdi-dice-3")).toBeVisible();
  await expect(plain.locator(".mdi-checkerboard-plus")).toBeVisible();
  for (const text of [
    "5x5",
    "3.5",
    "No Swap",
    "Flats: 25",
    "Caps 1: 2",
    "Caps 2: 1",
    "Reminder: Never",
  ]) {
    await expect(fussy).toContainText(text);
  }
  await expect(fussy.locator(".mdi-account")).toBeVisible();
  await expect(fussy.locator(".mdi-checkerboard-plus")).toHaveCount(0);
  await expect(placed).toContainText("4x4");
  await expect(placed.locator(".mdi-account-outline")).toBeVisible();
  await expect(placed.locator(".game-thumbnail")).toBeVisible();
});

test("Join asks to confirm, then opens the game", async ({ page }) => {
  const me = await signInDiscord(page);
  const [id, other] = [takbotSeekID(), takbotSeekID()];
  await seedSeek(id, { name: "Ann" });
  await seedSeek(other, { name: "Bea" });
  await openList(page);

  await rowOf(page, "Ann").locator(".seek-join").click();
  await expect(question(page).locator(".q-dialog__message")).toHaveText(
    "Start a game with Ann?"
  );
  await answer(page, "OK");
  const join = (name) => rowOf(page, name).locator(".seek-join");
  await expect(join("Ann").locator(".q-spinner")).toBeVisible();
  await expect(join("Bea")).toBeDisabled();

  // Closed and opened again meanwhile, it's still under way
  await dialog(page).getByRole("button", { name: "Cancel" }).last().click();
  await expect(dialog(page)).toHaveCount(0);
  await openList(page);
  await expect(join("Ann").locator(".q-spinner")).toBeVisible();

  const requests = takbot(me);
  await expect
    .poll(
      () => page.evaluate(() => window.app.$store.state.game.config.discordIds),
      { timeout: TIMEOUT }
    )
    .toEqual(["1", me]);
  await expect(dialog(page)).toHaveCount(0);
  expect(requests).toHaveLength(1);
  expect(requests[0].payload).toEqual({ seekId: id });
});

test("Join's question names the unusual terms", async ({ page }) => {
  await signInDiscord(page);
  await seedSeek(takbotSeekID(), {
    name: "Fussy",
    params: {
      size: 5,
      komi: 3.5,
      color: "white",
      opening: "double black stack",
      flats: 25,
      caps1: 2,
      tps: "x5/x5/x5/x5/1,x4 2 1",
      inactiveInterval: -1,
    },
  });
  // What isn't unusual, said outright
  await seedSeek(takbotSeekID(), {
    name: "Plain",
    params: { size: 5, color: "random", opening: "swap", flats: 21, caps: 1 },
  });
  await openList(page);
  const message = question(page).locator(".q-dialog__message");
  for (const [name, text] of [
    [
      "Fussy",
      "Start a game with Fussy? Opening: Double Black Stack, Fussy is Player 1, starts from a set position, Flats: 25, Caps 1: 2, Caps 2: 1.",
    ],
    ["Plain", "Start a game with Plain?"],
  ]) {
    await rowOf(page, name).locator(".seek-join").click();
    await expect(message).toHaveText(text);
    await answer(page, "Cancel");
    await expect(question(page)).toHaveCount(0);
  }
  await expect(
    rowOf(page, "Plain").locator(".game-selector-details")
  ).toHaveText("5x5");
});

for (const [where, path] of [
  ["Local", "/add/local"],
  ["PlayTak", "/add/online/playtak"],
]) {
  test(`a join that ends leaves the dialog alone on ${where}`, async ({
    page,
  }) => {
    // (PlayTak isn't asked for its list)
    await page.routeWebSocket(
      (url) => String(url).includes("/ws"),
      () => {}
    );
    const me = await signInDiscord(page);
    await seedSeek(takbotSeekID(), { name: "Ann" });
    await openList(page);
    await rowOf(page, "Ann").locator(".seek-join").click();
    await answer(page, "OK");
    await expect(rows(page).locator(".q-spinner")).toBeVisible();
    await dialog(page).getByRole("button", { name: "Cancel" }).last().click();
    await expect(dialog(page)).toHaveCount(0);
    await go(page, path);

    takbot(me);
    await expect
      .poll(
        () =>
          page.evaluate(() => window.app.$store.state.game.config.discordIds),
        { timeout: TIMEOUT }
      )
      .toEqual(["1", me]);
    await page.waitForTimeout(1500);
    await expect(dialog(page)).toBeVisible();
    expect(new URL(page.url()).pathname).toContain(path);
  });
}

test("a refused join says why, and the list stays", async ({ page }) => {
  const me = await signInDiscord(page);
  await seedSeek(takbotSeekID());
  await openList(page);
  stopTakbot = answerRequests((request) =>
    request.discordId === me
      ? { status: "rejected", reason: "Seek unavailable" }
      : null
  );
  await rows(page).locator(".seek-join").click();
  await answer(page, "OK");
  const notice = page.locator(".q-notification", {
    hasText: "That game was already taken or is gone.",
  });
  await expect(notice).toHaveCount(1, { timeout: TIMEOUT });
  await expect(rows(page).locator(".seek-join")).toBeEnabled();
  // Nor said again once takBot is done with. (Said twice, it's still one notice,
  // with a badge that counts them)
  await page.waitForTimeout(500);
  await expect(notice).toHaveCount(1);
  await expect(notice.locator(".q-notification__badge")).toHaveCount(0);
});

test("cancelling the question joins nothing", async ({ page }) => {
  const me = await signInDiscord(page);
  const before = await currentGame(page);
  const id = takbotSeekID();
  await seedSeek(id);
  await openList(page);
  const requests = takbot(me);
  // Nor does a click on the row open anything or ask
  await rows(page).click({ position: { x: 5, y: 5 } });
  await expect(question(page)).toHaveCount(0);

  await rows(page).locator(".seek-join").click();
  await answer(page, "Cancel");
  await expect(question(page)).toHaveCount(0);

  // Taken while it's asked, it isn't asked for
  await rows(page).locator(".seek-join").click();
  await deleteSeek(id);
  await expect(rows(page)).toHaveCount(0);
  await answer(page, "OK");
  await expect(
    page.locator(".q-notification", { hasText: "already taken or is gone" })
  ).toBeVisible();
  await page.waitForTimeout(1500);
  expect(requests).toEqual([]);
  expect(await currentGame(page)).toBe(before);
  await expect(dialog(page)).toBeVisible();
});

test("my own seek offers Cancel, and it leaves the list", async ({ page }) => {
  const me = await signInDiscord(page);
  const mine = takbotSeekID();
  await seedSeek(takbotSeekID(), { name: "Newer" });
  await seedSeek(mine, { name: "Myself", discordId: me, createdAt: ago(6e5) });
  await openList(page);
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).first()).toContainText("Myself");
  await expect(rows(page).first().locator(".seek-join")).toHaveCount(0);

  await rows(page).first().locator(".seek-cancel").click();
  await expect(question(page)).toContainText("Take down your open game?");
  await expectThemedQuestion(page);
  // Only an answer closes it
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await expect(question(page)).toBeVisible();
  await answer(page, "OK");
  await expect(rows(page).first().locator(".seek-cancel")).toBeDisabled();
  const requests = takbot(me);
  await expect(rows(page)).toHaveCount(1, { timeout: TIMEOUT });
  await expect(rows(page)).toContainText("Newer");
  expect(requests).toHaveLength(1);
  await expect(page.locator(".q-notification.bg-negative")).toHaveCount(0);
});

test("signed out, a seek offers Sign in with Discord", async ({ page }) => {
  await page.route("https://discord.com/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "Discord" })
  );
  await openApp(page);
  await seedSeek(takbotSeekID());
  await openList(page);
  await expect(rows(page).locator(".seek-join, .seek-cancel")).toHaveCount(0);
  await expect(
    rows(page).getByRole("button", { name: "Sign in with Discord" })
  ).toBeVisible();
});

test("Open has no select toggle", async ({ page }) => {
  await openApp(page);
  await seedSeek(takbotSeekID());
  const game = takbotGameID();
  await seedTakbotGame(game);
  try {
    await go(page, "/add/online/discord/ongoing");
    const select = dialog(page).locator(".online-select");
    const openTicked = dialog(page).locator(".online-open");
    await select.click();
    await dialog(page).locator(".game-table tbody tr").first().click();
    await expect(openTicked).toBeVisible();

    await tab(page, "Open").click();
    await expect(rows(page)).toHaveCount(1);
    await expect(select).toHaveCount(0);
    await expect(openTicked).toHaveCount(0);
    await rows(page).click({ modifiers: ["Shift"], position: { x: 5, y: 5 } });
    await expect(rows(page).locator(".q-checkbox")).toHaveCount(0);
    await expect(openTicked).toHaveCount(0);

    await tab(page, "Ongoing").click();
    await expect(select).toBeVisible();
    await expect(openTicked).toBeVisible();
  } finally {
    await deleteTakbotGame(game);
  }
});

test("the list stays, and what's ticked, when the game on the board is ended in Discord", async ({
  page,
}) => {
  await openApp(page);
  const [ended, other] = [takbotGameID(), takbotGameID()];
  await seedTakbotGame(ended, { plies: ["a1", "e5"] });
  await seedTakbotGame(other);
  try {
    await dispatch(page, "OPEN_DISCORD_GAME", ended);
    expect(await currentGame(page)).toBe(ended);
    await go(page, "/add/online/discord/ongoing");
    await dialog(page).locator(".online-select").click();
    await dialog(page)
      .locator(".game-table tbody tr", { hasText: `White${other}` })
      .click();
    const openTicked = dialog(page).locator(".online-open");
    await expect(openTicked).toBeVisible();

    await deleteTakbotGame(ended);
    await expect.poll(() => currentGame(page), { timeout: TIMEOUT }).toBe(null);
    await page.waitForTimeout(1000);
    await expect(dialog(page)).toBeVisible();
    await expect(openTicked).toBeVisible();
  } finally {
    await deleteTakbotGame(other);
  }
});

test("the seeks are listened to only while they're shown", async ({ page }) => {
  await openApp(page);
  await seedSeek(takbotSeekID());
  const top = (name) => dialog(page).getByRole("tab", { name });
  const list = dialog(page).locator(".seek-list");
  await openList(page);
  await expect(rows(page)).toHaveCount(1);
  expect(await isListening(page)).toBe(true);

  for (const [hide, show] of [
    [() => tab(page, "Recent").click(), () => tab(page, "Open").click()],
    [() => top("Local").click(), () => top("Online").click()],
  ]) {
    await hide();
    await expect(list).toHaveCount(0);
    expect(await isListening(page)).toBe(false);
    await show();
    await expect(rows(page)).toHaveCount(1);
    expect(await isListening(page)).toBe(true);
  }
  await dialog(page).getByRole("button", { name: "Cancel" }).last().click();
  await expect(dialog(page)).toHaveCount(0);
  expect(await isListening(page)).toBe(false);
});

test("Open isn't said to be empty before it has loaded", async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => window.db.disableNetwork());
  await openList(page);
  const empty = dialog(page).getByText("Nobody is looking for a game");
  const progress = dialog(page).locator(".game-list-progress");
  await page.waitForTimeout(1500);
  await expect(empty).toHaveCount(0);
  await expect(progress).toBeVisible();
  await page.evaluate(() => window.db.enableNetwork());
  await expect(empty).toBeVisible({ timeout: 30000 });
  await expect(progress).toBeHidden();
});

for (const width of [320, 375, 1280]) {
  test(`Open's rows are two lines of one height at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 700 });
    await openApp(page);
    const long = "A_player_with_quite_a_long_name_for_any_phone";
    const seedAll = async (me) => {
      await seedSeek(takbotSeekID(), { name: long, params: { komi: 2.5 } });
      await seedSeek(takbotSeekID(), {
        name: "Placed",
        params: { tps: "x4/x4/x4/1,x3 2 1", flats: 25, opening: "no-swap" },
      });
      if (me) {
        await seedSeek(takbotSeekID(), { name: "Myself", discordId: me });
      }
    };
    const expectRows = async (count) => {
      await openList(page);
      await expect(rows(page)).toHaveCount(count, { timeout: TIMEOUT });
      await expect(rows(page).locator(".seek-button")).toHaveCount(count);
      // Past the opening transition
      await page.waitForTimeout(600);
      const found = await expectRowLayout(rows(page));
      expect(found.every(({ button }) => button)).toBe(true);
      const row = found.find(({ names }) => names.text === long);
      expect(row.names.isCut).toBe(width < 600);
      const placed = found.find(({ names }) => names.text === "Placed");
      expect(placed.details.title).toBe(
        "4x4 · No Swap · set position · Flats: 25"
      );
      expect(placed.details.isCut).toBe(width === 320);
    };
    await seedAll();
    await expectRows(2);
    await clearSeeks();
    await seedAll(await signInDiscord(page));
    await expectRows(3);
  });
}

for (const width of [320, 375]) {
  test(`Open fits a phone, its buttons large enough to tap at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 700 });
    await openApp(page);
    const long = "A_player_with_quite_a_long_name_";
    await seedSeek(takbotSeekID(), {
      name: long,
      params: {
        size: 5,
        komi: 2.5,
        opening: "double black stack",
        flats1: 30,
        caps2: 2,
        inactiveInterval: 1728e5,
      },
    });
    await openList(page);
    const expectFits = async (selector) => {
      // Past the opening transition
      await page.waitForTimeout(600);
      const button = rows(page).locator(selector);
      for (const view of ["cards", "table"]) {
        await expect(button).toBeVisible({ timeout: TIMEOUT });
        const box = await button.boundingBox();
        const message = `${view} ${JSON.stringify(box)}`;
        expect(box.width, message).toBeGreaterThanOrEqual(44);
        expect(box.height, message).toBeGreaterThanOrEqual(44);
        expect(box.x, message).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, message).toBeLessThanOrEqual(width);
        if (view === "cards") {
          expect(
            await dialog(page)
              .locator(".q-table__middle")
              .evaluate((el) => el.scrollWidth - el.clientWidth)
          ).toBeLessThanOrEqual(0);
        }
        await dialog(page).locator(".game-list-view").click();
      }
    };
    await expectFits(".seek-sign-in");
    const me = await signInDiscord(page);
    await seedSeek(takbotSeekID(), { name: long, discordId: me });
    await openList(page);
    await expectFits(".seek-join");
    await expectFits(".seek-cancel");

    // All of Discord's filters, each in full
    const tabs = dialog(page).locator(".game-list-tabs .q-btn");
    await expect(tabs).toHaveText(["Mine", "Open", "Ongoing", "Recent"]);
    // (a label may reach into its tab's padding, but not past the tab)
    for (const filter of await tabs.all()) {
      const box = await filter.boundingBox();
      const label = await filter
        .locator(".q-btn__content > .block")
        .boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(label.x).toBeGreaterThanOrEqual(box.x);
      expect(label.x + label.width).toBeLessThanOrEqual(box.x + box.width);
    }
    expect(
      await dialog(page)
        .locator(".game-list-tabs")
        .evaluate((el) => el.scrollWidth - el.clientWidth)
    ).toBeLessThanOrEqual(0);

    // So does the form, with Anyone chosen
    await go(page, "/add/online/discord/new");
    const form = dialog(page).locator(".discord-game");
    await expect(form.locator(".discord-opponent")).toBeVisible();
    await page.waitForTimeout(600);
    const right = async (selector) => {
      const box = await form.locator(selector).first().boundingBox();
      return box.x + box.width;
    };
    expect(await right(".discord-opponent")).toBeLessThanOrEqual(
      (await right(".q-btn-toggle")) + 1
    );
  });
}

//#endregion

//#region The notice that my seek was joined

const notice = (page) =>
  page.locator(".q-notification", { hasText: "joined your game." });

const join = (id, gameId, joinedName = "Joiner") =>
  seedSeek(id, {
    status: "joined",
    gameId,
    joinedName,
    joinedAt: new Date(),
  });

const seedJoinedGame = async (me) => {
  const gameId = takbotGameID();
  await seedTakbotGame(gameId, { config: { discordIds: [me, "1"] } });
  return gameId;
};

const isJoined = (page, id) =>
  expect
    .poll(() => mySeeks(page), { timeout: TIMEOUT })
    .toEqual([[id, "joined"]]);

test("when my seek is joined, a notice says who and opens the game", async ({
  page,
}) => {
  const me = await signInDiscord(page);
  const id = takbotSeekID();
  // Where posting it leaves me
  await openList(page);
  await seedSeek(id, { discordId: me });
  await expectMine(page, id);
  await expect(notice(page)).toHaveCount(0);

  const gameId = await seedJoinedGame(me);
  const name = '<b>Al</b> "the" {name}';
  await join(id, gameId, name);
  await expect(notice(page)).toContainText(`${name} joined your game.`, {
    timeout: TIMEOUT,
  });
  await expect(notice(page).locator("b")).toHaveCount(0);

  // Written again, it isn't said again
  await join(id, gameId, "Renamed");
  await page.waitForTimeout(1000);
  await expect(notice(page)).toHaveCount(1);

  await notice(page).getByRole("button", { name: "Open" }).click();
  await expect.poll(() => currentGame(page), { timeout: TIMEOUT }).toBe(gameId);
  // Nothing is left over the game
  await expect(dialog(page)).toHaveCount(0);
});

test("the notice that my seek was joined goes once that game is open", async ({
  page,
}) => {
  const me = await signInDiscord(page);
  const id = takbotSeekID();
  await seedSeek(id, { discordId: me });
  await expectMine(page, id);
  const gameId = await seedJoinedGame(me);
  await join(id, gameId);
  await expect(notice(page)).toBeVisible({ timeout: TIMEOUT });

  // Not by way of the notice
  await go(page, "/add/online/discord/mine");
  await dialog(page).locator(".game-table tbody tr").first().click();
  await expect.poll(() => currentGame(page), { timeout: TIMEOUT }).toBe(gameId);
  await expect(notice(page)).toHaveCount(0);
});

for (const [what, leave] of [
  ["signing out", (page) => dispatch(page, "LOG_OUT")],
  // (in the app as it is: signing in by way of the helper would reload it)
  [
    "another account signing in",
    async (page) => {
      const account = await createAccount(`Other${Date.now().toString(36)}`);
      await page.evaluate(
        ({ email, password }) =>
          window.app.$store.dispatch("online/LOG_IN", { email, password }),
        account
      );
    },
  ],
]) {
  test(`the notice that my seek was joined goes on ${what}`, async ({
    page,
  }) => {
    const me = await signInDiscord(page);
    const id = takbotSeekID();
    await seedSeek(id, { discordId: me });
    await expectMine(page, id);
    await join(id, await seedJoinedGame(me));
    await expect(notice(page)).toBeVisible({ timeout: TIMEOUT });

    await leave(page);
    await expect(notice(page)).toHaveCount(0);
  });
}

test("the notice that my seek was joined stays until it's dismissed", async ({
  page,
}) => {
  const me = await signInDiscord(page);
  const id = takbotSeekID();
  await seedSeek(id, { discordId: me });
  await expectMine(page, id);
  await join(id, await seedJoinedGame(me));
  await expect(notice(page)).toBeVisible({ timeout: TIMEOUT });
  await page.waitForTimeout(12000);
  await expect(notice(page)).toBeVisible();
  // (its close button, after Open)
  await notice(page).locator(".q-btn").last().click();
  await expect(notice(page)).toHaveCount(0);
});

test("a joined seek is announced once, however it's followed again", async ({
  page,
}) => {
  const me = await signInDiscord(page);
  const id = takbotSeekID();
  await seedSeek(id, { discordId: me });
  await expectMine(page, id);
  await join(id, await seedJoinedGame(me));
  await expect(notice(page)).toBeVisible({ timeout: TIMEOUT });
  // (its close button, after Open)
  await notice(page).locator(".q-btn").last().click();
  await expect(notice(page)).toHaveCount(0);

  // As after a lost connection
  await page.evaluate((me) => {
    const { listeners } = window.app.$store.state.online;
    listeners[`mySeeks:${me}`].error(new Error("Lost"));
  }, me);
  await dispatch(page, "LISTEN_MY_SEEKS");
  await isJoined(page, id);
  await page.waitForTimeout(1000);
  await expect(notice(page)).toHaveCount(0);

  // As takBot deletes it later
  await deleteSeek(id);
  await expect.poll(() => mySeeks(page), { timeout: TIMEOUT }).toEqual([]);
  await expect(notice(page)).toHaveCount(0);
});

/** Close the app, and open it again once `meanwhile` has happened */
const reopen = async (page, meanwhile = async () => {}) => {
  const url = page.url();
  await page.goto("about:blank");
  await meanwhile();
  await openApp(page, url);
};

/** The user's open games the device remembers, of every account */
const remembered = (page) =>
  page.evaluate(() =>
    Object.values(window.app.$q.localStorage.getItem("openSeeks") || {}).flat()
  );

test("a seek joined while the app was closed is announced once", async ({
  page,
}) => {
  const me = await signInDiscord(page);
  const id = takbotSeekID();
  await seedSeek(id, { discordId: me });
  await expectMine(page, id);

  const gameId = await seedJoinedGame(me);
  await reopen(page, () => join(id, gameId, "Visitor"));
  await expect(notice(page)).toContainText("Visitor joined your game.", {
    timeout: TIMEOUT,
  });
  await expect(notice(page)).toHaveCount(1);

  // A second reload says nothing more
  await reopen(page);
  await isJoined(page, id);
  await page.waitForTimeout(1500);
  await expect(notice(page)).toHaveCount(0);
  expect(await remembered(page)).toEqual([]);
});

test("the notice of a seek joined while the app was closed opens the game", async ({
  page,
}) => {
  const me = await signInDiscord(page);
  const id = takbotSeekID();
  await seedSeek(id, { discordId: me });
  await expectMine(page, id);

  const gameId = await seedJoinedGame(me);
  await reopen(page, () => join(id, gameId));
  await notice(page).getByRole("button", { name: "Open" }).click();
  await expect.poll(() => currentGame(page), { timeout: TIMEOUT }).toBe(gameId);
  await expect(notice(page)).toHaveCount(0);
});

for (const [what, meanwhile] of [
  ["was cancelled", (id) => deleteSeek(id)],
  ["expired", (id) => seedSeek(id, { expiresAt: ago(1000) })],
]) {
  test(`a seek that ${what} while the app was closed gives no notice`, async ({
    page,
  }) => {
    const me = await signInDiscord(page);
    const id = takbotSeekID();
    await seedSeek(id, { discordId: me });
    await expectMine(page, id);
    expect(await remembered(page)).toEqual([id]);

    await reopen(page, () => meanwhile(id));
    await expect.poll(() => remembered(page), { timeout: TIMEOUT }).toEqual([]);
    await page.waitForTimeout(1000);
    await expect(notice(page)).toHaveCount(0);
  });
}

test("a seek still open when the app is opened again is announced once joined", async ({
  page,
}) => {
  const me = await signInDiscord(page);
  const id = takbotSeekID();
  await seedSeek(id, { discordId: me });
  await expectMine(page, id);
  await reopen(page);
  await expectMine(page, id);
  await expect(notice(page)).toHaveCount(0);

  await join(id, await seedJoinedGame(me));
  await expect(notice(page)).toHaveCount(1, { timeout: TIMEOUT });
});

test("a seek whose game is already over gives no notice", async ({ page }) => {
  const me = await signInDiscord(page);
  const id = takbotSeekID();
  await seedSeek(id, { discordId: me });
  await expectMine(page, id);

  const gameId = takbotGameID();
  await seedTakbotGame(gameId, {
    config: { discordIds: [me, "1"] },
    hasEnded: true,
    result: "R-0",
  });
  await reopen(page, () => join(id, gameId));
  await isJoined(page, id);
  await expect.poll(() => remembered(page), { timeout: TIMEOUT }).toEqual([]);
  await page.waitForTimeout(1500);
  await expect(notice(page)).toHaveCount(0);
});

test("a seek joined while I was signed out is announced to me alone", async ({
  page,
}) => {
  const account = await createAccount(`Seeker${Date.now().toString(36)}`);
  await signIn(page, account);
  const me = unique();
  await connectDiscord(page, me);
  const id = takbotSeekID();
  await seedSeek(id, { discordId: me });
  await expectMine(page, id);
  await dispatch(page, "LOG_OUT");
  await join(id, await seedJoinedGame(me));

  // Someone else on the same device
  await signInDiscord(page);
  await page.waitForTimeout(2000);
  await expect(notice(page)).toHaveCount(0);
  expect(await remembered(page)).toEqual([id]);

  await dispatch(page, "LOG_OUT");
  await signIn(page, account);
  await expect(notice(page)).toHaveCount(1, { timeout: TIMEOUT });
});

for (const [what, isListed] of [
  ["its game is looked up", true],
  ["it's looked up itself", false],
]) {
  test(`signed out while ${what}, a joined seek is kept to announce later`, async ({
    page,
  }) => {
    const me = await signInDiscord(page);
    const id = takbotSeekID();
    const gameId = await seedJoinedGame(me);
    // (not among the seeks listened to, as if there were too many)
    await seedSeek(id, { discordId: isListed ? me : "1" });
    await join(id, gameId);
    if (isListed) {
      await isJoined(page, id);
    }
    await page.evaluate(
      ([id, me]) => {
        const { commit, state } = window.app.$store;
        window.app.$q.localStorage.set("openSeeks", { [me]: [id] });
        state.online.listeners[`mySeeks:${me}`].next(state.online.mySeeks, {
          fromCache: false,
        });
        commit("online/SET_USER", null);
      },
      [id, me]
    );
    await page.waitForTimeout(2000);
    await expect(notice(page)).toHaveCount(0);
    expect(await remembered(page)).toEqual([id]);
  });
}

test("a seek this device never saw open gives no notice", async ({ page }) => {
  const me = await signInDiscord(page);
  const id = takbotSeekID();
  await seedSeek(id, { discordId: me, status: "joined", joinedName: "Joiner" });
  await join(id, await seedJoinedGame(me));
  await isJoined(page, id);
  await page.waitForTimeout(1500);
  await expect(notice(page)).toHaveCount(0);
});

// (The deployed app keeps what it has read on the device; the dev server
// doesn't, so the snapshots from there are played here)
for (const [what, snapshots, count] of [
  ["only remembered as open gives no notice", ["cached"], 0],
  [
    "remembered as open, and found to be, gives one notice",
    ["cached", "confirmed"],
    1,
  ],
]) {
  test(`a seek ${what}`, async ({ page }) => {
    const me = await signInDiscord(page);
    const id = takbotSeekID();
    await page.evaluate(
      ([id, me, snapshots]) => {
        const { commit, state } = window.app.$store;
        const play = (fields, fromCache) => {
          commit("online/SET", {
            stateKey: "mySeeks",
            doc: { id, discordId: me, expiresAt: new Date(2e12), ...fields },
          });
          state.online.listeners[`mySeeks:${me}`].next(state.online.mySeeks, {
            fromCache,
          });
        };
        snapshots.forEach((from) =>
          play({ status: "open" }, from === "cached")
        );
        play({ status: "joined", gameId: "1", joinedName: "Joiner" }, false);
      },
      [id, me, snapshots]
    );
    await page.waitForTimeout(1000);
    await expect(notice(page)).toHaveCount(count);
    await expect(notice(page).locator(".q-notification__badge")).toHaveCount(0);
  });
}

test("no notice once the game is already open", async ({ page }) => {
  const me = await signInDiscord(page);
  const id = takbotSeekID();
  await seedSeek(id, { discordId: me });
  await expectMine(page, id);
  const gameId = await seedJoinedGame(me);
  await dispatch(page, "OPEN_DISCORD_GAME", gameId);
  expect(await currentGame(page)).toBe(gameId);

  await join(id, gameId);
  await isJoined(page, id);
  await page.waitForTimeout(1000);
  await expect(notice(page)).toHaveCount(0);
});

//#endregion
