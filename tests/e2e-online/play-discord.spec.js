// @ts-check
// A Discord player's move in their own takBot game is sent as a request to
// takBot, which answers it and moves. The specs play takBot's part.
const { test, expect } = require("@playwright/test");
const {
  answerRequests,
  clickSquare,
  connectDiscord,
  createAccount,
  pendingRequests,
  seedTakbotGame,
  setTakbotPlies,
  signIn,
  signInAsGuest,
  takbotGameID,
} = require("./helpers");

test.describe.configure({ timeout: 90000 });

const TIMEOUT = 15000;
const PLIES = ["a1", "e5", "c3"];
// After PLIES with Black to move, and after Black's d4
const BLACK_TO_MOVE = "x4,1/x5/x2,1,x2/x5/2,x4 2 2";
const AFTER_D4 = "x4,1/x3,2,x/x2,1,x2/x5/2,x4 1 3";
const SENTENCE = "It isn't your turn yet.";

let counter = 0;
const unique = () => `${Date.now()}${counter++}`;

let stopTakbot = null;
test.afterEach(() => {
  if (stopTakbot) {
    stopTakbot();
    stopTakbot = null;
  }
});

/** Every ply of the local game, as written, those in branches marked */
const localPlies = (page) =>
  page.evaluate(() =>
    window.app.$game.plies
      .filter(Boolean)
      .map((ply) => (ply.branch ? "~" : "") + ply.text)
  );

const expectLocalPlies = (page, plies) =>
  expect.poll(() => localPlies(page), { timeout: TIMEOUT }).toEqual(plies);

const sendState = (page) =>
  page.evaluate(() => {
    const { getters } = window.app.$store;
    return {
      synced: getters["online/syncedPlyCount"],
      isSending: getters["online/isSending"],
      unsent: Boolean(getters["online/unsentPly"]),
    };
  });

const signInAccount = async (page) =>
  signIn(page, await createAccount(`Mover${Date.now().toString(36)}`));

/** Seed a game with Black to move and open it by its link */
async function openGame(page, discordIds, config = {}) {
  const id = takbotGameID();
  await seedTakbotGame(id, {
    plies: PLIES,
    tps: BLACK_TO_MOVE,
    config: { discordIds, scratchboard: false, ...config },
  });
  await page.goto(`/g/${id}`);
  await page.waitForFunction(
    (id) => {
      const current = window.app?.$store?.state.online?.currentGame;
      return (
        window.app?.$store.state.game.config?.id === id &&
        current?.id === id &&
        current.game
      );
    },
    id,
    { timeout: 30000 }
  );
  await expectLocalPlies(page, PLIES);
  await page.evaluate(() => window.app.$store.dispatch("game/LAST"));
  return id;
}

/** Open a game as its second player, on their turn */
async function openAsPlayer(page, config) {
  const discordId = unique();
  await signInAccount(page);
  await connectDiscord(page, discordId);
  const id = await openGame(page, ["1", discordId], config);
  await expect
    .poll(
      () => page.evaluate(() => window.app.$store.getters["online/isMyTurn"]),
      { timeout: TIMEOUT }
    )
    .toBe(true);
  const uid = await page.evaluate(
    () => window.app.$store.state.online.user.uid
  );
  return { id, uid, discordId };
}

const requestsFor = async (gameId) =>
  (await pendingRequests()).filter((request) => request.gameId === gameId);

const expectRequestCount = (gameId, count) =>
  expect
    .poll(async () => (await requestsFor(gameId)).length, { timeout: TIMEOUT })
    .toBe(count);

/** takBot's part for one game: every request is answered the same way */
const takbot = (gameId, answer) => {
  const requests = [];
  stopTakbot = answerRequests((request) => {
    if (request.gameId !== gameId) {
      return null;
    }
    requests.push(request);
    return typeof answer === "function" ? answer(request) : answer;
  });
  return requests;
};

const submitButton = (page) =>
  page.locator(".gameplay-controls .submit-button");

const sendManually = (page) =>
  page.evaluate(() =>
    window.app.$store.dispatch("ui/SET_UI", ["onlineSendMode", "submit"])
  );

const failedMark = (page) =>
  page.locator('.ptn.ply[data-ply-text="d4"] .send-failed').first();

const notification = (page) => page.locator(".q-notification.bg-negative");

const setTimeoutTo = (page, timeout) =>
  page.evaluate((timeout) => (window.takbotTimeout = timeout), timeout);

test("a move is asked of takBot, and arrives through the mirror", async ({
  page,
}) => {
  const { id, uid, discordId } = await openAsPlayer(page);
  await clickSquare(page, "d4");

  await expectRequestCount(id, 1);
  const [request] = await requestsFor(id);
  expect(request).toEqual({
    id: request.id,
    type: "move",
    gameId: id,
    uid,
    discordId,
    payload: { ply: "d4", plyIndex: 3 },
    createdAt: expect.any(String),
    status: "pending",
  });
  expect(await sendState(page)).toMatchObject({ isSending: true });

  const requests = takbot(id, {
    status: "done",
    apply: () => setTakbotPlies(id, [...PLIES, "d4"], { tps: AFTER_D4 }),
  });
  await expect
    .poll(() => sendState(page), { timeout: TIMEOUT })
    .toEqual({ synced: 4, isSending: false, unsent: false });
  await expectLocalPlies(page, [...PLIES, "d4"]);
  await expect(page.locator(".send-failed")).toHaveCount(0);
  await expect(notification(page)).toHaveCount(0);
  expect(requests).toHaveLength(1);
});

test("with Auto-send off, nothing is asked until Send is pressed", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await sendManually(page);
  await clickSquare(page, "d4");
  await expectLocalPlies(page, [...PLIES, "d4"]);
  await page.waitForTimeout(1500);
  expect(await requestsFor(id)).toEqual([]);

  await submitButton(page).click();
  await expectRequestCount(id, 1);
  expect((await requestsFor(id))[0].payload).toEqual({
    ply: "d4",
    plyIndex: 3,
  });
});

for (const [game, reason, shown, config] of [
  [
    "a game",
    "Out of sync",
    "Out of sync with the game",
    { scratchboard: true },
  ],
  ["a locked game", "Out of sync", "Out of sync with the game", {}],
  ["a game", SENTENCE, SENTENCE, {}],
]) {
  test(`a move takBot refuses in ${game} is removed: ${reason}`, async ({
    page,
  }) => {
    const { id } = await openAsPlayer(page, config);
    const requests = takbot(id, { status: "rejected", reason });
    await clickSquare(page, "d4");

    await expect(notification(page)).toContainText(shown, {
      timeout: TIMEOUT,
    });
    await expectLocalPlies(page, PLIES);
    await expect
      .poll(() => sendState(page))
      .toEqual({ synced: 3, isSending: false, unsent: false });
    expect(await page.evaluate(() => window.app.$game.board.tps)).toBe(
      BLACK_TO_MOVE
    );
    await expect(page.locator(".send-failed")).toHaveCount(0);
    expect(requests).toHaveLength(1);
  });
}

test("a request takBot never takes up is withdrawn, to be retried", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await setTimeoutTo(page, 3000);
  await clickSquare(page, "d4");
  await expectRequestCount(id, 1);
  const [first] = await requestsFor(id);

  await expect(failedMark(page)).toBeVisible({ timeout: TIMEOUT });
  await expect(notification(page)).toContainText("Couldn't reach takBot");
  expect(await requestsFor(id)).toEqual([]);
  await expectLocalPlies(page, [...PLIES, "d4"]);

  await setTimeoutTo(page, TIMEOUT);
  await failedMark(page).click();
  await expectRequestCount(id, 1);
  expect((await requestsFor(id))[0].id).not.toBe(first.id);
});

test("offline, a move fails within one timeout and asks nothing later", async ({
  page,
  context,
}) => {
  const { id } = await openAsPlayer(page);
  await setTimeoutTo(page, 10000);
  await context.setOffline(true);
  await clickSquare(page, "d4");

  // Well short of a second timeout
  await expect(failedMark(page)).toBeVisible({ timeout: 14000 });
  await expect(notification(page)).toContainText("Couldn't reach takBot");
  await expectLocalPlies(page, [...PLIES, "d4"]);

  await context.setOffline(false);
  // Long enough for anything queued or still being tried to arrive
  await page.waitForTimeout(10000);
  expect(await requestsFor(id)).toEqual([]);
});

// The write that creates a request, as it's sent to the emulator
const COMMIT = "**/documents:commit*";

test("a request that arrives after it was given up on is withdrawn", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await setTimeoutTo(page, 2000);
  let landed = false;
  await page.route(COMMIT, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    const response = await route.fetch();
    landed = response.ok();
    await route.fulfill({ response });
  });
  await clickSquare(page, "d4");

  await expect(failedMark(page)).toBeVisible({ timeout: TIMEOUT });
  await expect.poll(() => landed, { timeout: TIMEOUT }).toBe(true);
  await expectRequestCount(id, 0);
});

test("a request whose creation goes unanswered is still followed", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  let commits = 0;
  await page.route(COMMIT, async (route) => {
    if (commits++) {
      return route.continue();
    }
    // It reaches the server, and the answer is lost
    await route.fetch();
    await route.abort();
  });
  takbot(id, {
    status: "done",
    apply: () => setTakbotPlies(id, [...PLIES, "d4"], { tps: AFTER_D4 }),
  });
  await clickSquare(page, "d4");

  await expect
    .poll(() => sendState(page), { timeout: TIMEOUT })
    .toEqual({ synced: 4, isSending: false, unsent: false });
  await expectLocalPlies(page, [...PLIES, "d4"]);
  await expect(notification(page)).toHaveCount(0);
  expect(commits).toBeGreaterThan(1);
});

test("a request takBot has taken up but not answered is left to it", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await setTimeoutTo(page, 3000);
  const requests = takbot(id, { status: "handling" });
  await clickSquare(page, "d4");

  await expect(failedMark(page)).toBeVisible({ timeout: TIMEOUT });
  await expect(notification(page)).toContainText(
    "takBot is taking a while. Check the game before trying again."
  );
  await expectLocalPlies(page, [...PLIES, "d4"]);
  const status = await page.evaluate(
    async (id) => (await window.db.doc(`requests/${id}`).get()).data().status,
    requests[0].id
  );
  expect(status).toBe("handling");
});

test("a request resolves with takBot's result", async ({ page }) => {
  await signInAccount(page);
  await connectDiscord(page, unique());
  const gameId = unique();
  takbot(gameId, {
    status: "done",
    result: { gameId: "4", channelId: "5" },
  });
  expect(
    await page.evaluate(
      (gameId) =>
        window.app.$store.dispatch("online/REQUEST", {
          type: "rematch",
          gameId,
          payload: {},
        }),
      gameId
    )
  ).toEqual({ gameId: "4", channelId: "5" });
});

test("a move the rules won't let be asked is removed, and the reason shown", async ({
  page,
}) => {
  await signInAccount(page);
  const discordId = unique();
  const id = await openGame(page, ["1", discordId]);
  // The app knows a Discord account that the token doesn't claim
  await page.evaluate((discordId) => {
    const { commit, state } = window.app.$store;
    const user = { ...state.online.user, discordId };
    commit("online/SET_USER", user);
    commit("game/UPDATE_ONLINE_PLAYERS", user);
  }, discordId);
  await clickSquare(page, "d4");

  await expect(notification(page)).toContainText(
    /permission|evaluation error/i,
    {
      timeout: TIMEOUT,
    }
  );
  await expectLocalPlies(page, PLIES);
  expect(await requestsFor(id)).toEqual([]);
});

for (const [who, enter] of [
  [
    "a connected account that isn't playing",
    async (page) => {
      await signInAccount(page);
      await connectDiscord(page, unique());
    },
  ],
  ["a guest", signInAsGuest],
]) {
  test(`${who} asks nothing of takBot`, async ({ page }) => {
    const asked = [];
    page.on("request", (request) => {
      if ((request.postData() || "").includes("requests")) {
        asked.push(request.url());
      }
    });
    await enter(page);
    const id = await openGame(page, ["1", "2"], { scratchboard: true });
    await clickSquare(page, "d4");
    await clickSquare(page, "b2");
    await expectLocalPlies(page, [...PLIES, "d4", "b2"]);
    await page.evaluate(() => window.app.$store.dispatch("online/SEND_PLY"));
    await page.waitForTimeout(1000);
    expect(await requestsFor(id)).toEqual([]);
    expect(asked).toEqual([]);
  });
}
