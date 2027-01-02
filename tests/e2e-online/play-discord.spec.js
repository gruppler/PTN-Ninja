// @ts-check
// A Discord player's move in their own takBot game is sent as a request to
// takBot, which answers it and moves. The specs play takBot's part.
const { test, expect } = require("@playwright/test");
const {
  answerFollowRequests,
  answerRequests,
  clickSquare,
  connectDiscord,
  createAccount,
  deleteProfile,
  expectThemedQuestion,
  openApp,
  pendingRequests,
  seedProfile,
  seedTakbotGame,
  setTakbotPlies,
  signIn,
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

test("a note written on a move goes with it, and comes back once", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await sendManually(page);
  await clickSquare(page, "d4");
  await expectLocalPlies(page, [...PLIES, "d4"]);
  // As the note input writes them, and an engine's saved analysis, which
  // stays here
  for (const message of ["+0.5/8 pv b2", "*good move", "*two\nlines"]) {
    await page.evaluate(
      (message) =>
        window.app.$store.dispatch("game/ADD_NOTE", { message, plyID: 3 }),
      message
    );
  }
  await submitButton(page).click();
  await expectRequestCount(id, 1);
  expect((await requestsFor(id))[0].payload).toEqual({
    ply: "d4 {good move} {two lines}",
    plyIndex: 3,
  });

  takbot(id, {
    status: "done",
    apply: () =>
      setTakbotPlies(
        id,
        [...PLIES, { ply: "d4", comments: ["good move", "two lines"] }],
        { tps: AFTER_D4 }
      ),
  });
  await expect
    .poll(() => sendState(page), { timeout: TIMEOUT })
    .toEqual({ synced: 4, isSending: false, unsent: false });
  await page.waitForTimeout(500);
  expect(
    await page.evaluate(() =>
      window.app.$store.state.game.comments.notes[3].map((note) => note.message)
    )
  ).toEqual(["*good move", "*two\nlines", "+0.5/8 pv b2"]);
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
  await expect(notification(page)).toContainText("Couldn't reach TakBot");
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
  await expect(notification(page)).toContainText("Couldn't reach TakBot");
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

/**
 * Let the write that creates a request reach the server, and lose the answer.
 * Resolves when it's sent again.
 */
function loseFirstAnswer(page) {
  let commits = 0;
  return new Promise((triedAgain) => {
    page.route(COMMIT, async (route) => {
      if (commits++) {
        triedAgain();
        return route.continue();
      }
      await route.fetch();
      await route.abort();
    });
  });
}

test("a request whose creation goes unanswered is still followed", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  const triedAgain = loseFirstAnswer(page);
  // takBot answers only once the request has been sent again, so the move
  // can't arrive first and make that needless
  takbot(id, async () => {
    await triedAgain;
    return {
      status: "done",
      apply: () => setTakbotPlies(id, [...PLIES, "d4"], { tps: AFTER_D4 }),
    };
  });
  await clickSquare(page, "d4");

  await expect
    .poll(() => sendState(page), { timeout: TIMEOUT })
    .toEqual({ synced: 4, isSending: false, unsent: false });
  await expectLocalPlies(page, [...PLIES, "d4"]);
  await expect(notification(page)).toHaveCount(0);
});

test("a request that landed but can't be looked up is withdrawn, to be retried", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  loseFirstAnswer(page);
  // The second try is refused, and then the server can't be asked
  await page.evaluate(() => {
    const collection = window.db.collection.bind(window.db);
    window.db.collection = (path) => {
      const ref = collection(path);
      if (path === "requests") {
        const doc = ref.doc.bind(ref);
        ref.doc = (...args) => {
          const request = doc(...args);
          request.get = () =>
            Promise.reject(
              Object.assign(new Error("Offline"), { code: "unavailable" })
            );
          return request;
        };
      }
      return ref;
    };
  });
  await clickSquare(page, "d4");

  await expect(failedMark(page)).toBeVisible({ timeout: TIMEOUT });
  await expect(notification(page)).toContainText("Couldn't reach TakBot");
  await expectLocalPlies(page, [...PLIES, "d4"]);
  await expectRequestCount(id, 0);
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
    "TakBot is taking a while. Check the game before trying again."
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
  ["someone signed out", openApp],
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
    // Without a seat there are no play controls
    await expect(page.locator(".gameplay-controls")).toHaveCount(0);
    await clickSquare(page, "d4");
    await clickSquare(page, "b2");
    await expectLocalPlies(page, [...PLIES, "d4", "b2"]);
    await page.evaluate(() => window.app.$store.dispatch("online/SEND_PLY"));
    await page.waitForTimeout(1000);
    expect(await requestsFor(id)).toEqual([]);
    expect(asked).toEqual([]);
  });
}

// Undo, draw and resign

const AFTER_B2 = "x4,1/x3,2,x/x2,1,x2/x,1,x3/2,x4 2 3";

const control = (page, name) =>
  page.locator(`.gameplay-controls .${name}-button`);
const dialog = (page) => page.locator(".q-dialog");
const answerDialog = (page, label) =>
  dialog(page).locator(".q-btn", { hasText: label }).click();

const expectHint = async (page, button, text) => {
  await page.mouse.move(5, 300);
  await expect(page.locator(".q-tooltip")).toHaveCount(0);
  await control(page, button).hover({ force: true });
  await expect(page.locator(".q-tooltip")).toHaveText(text);
};

const expectRequest = async (gameId, type, plyIndex) => {
  await expectRequestCount(gameId, 1);
  expect((await requestsFor(gameId))[0]).toMatchObject({
    type,
    gameId,
    payload: { plyIndex },
  });
};

/** Write the game again with a draw offered by `seat`, or with none */
const setDrawOffer = (id, seat) =>
  setTakbotPlies(id, PLIES, { tps: BLACK_TO_MOVE, drawOffer: seat });

test("my move can be taken back until the opponent replies", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  // The last move is the opponent's
  await expect(control(page, "undo")).toBeDisabled();

  const moved = () => setTakbotPlies(id, [...PLIES, "d4"], { tps: AFTER_D4 });
  stopTakbot = answerRequests((request) =>
    request.gameId === id && request.type === "move"
      ? { status: "done", apply: moved }
      : null
  );
  await clickSquare(page, "d4");
  await expect(control(page, "undo")).toBeEnabled({ timeout: TIMEOUT });
  await expectHint(page, "undo", "Undo");

  await control(page, "undo").click();
  await expect(dialog(page)).toContainText("Take back your last move?");
  await expectThemedQuestion(page);
  // Only an answer closes it
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await expect(dialog(page)).toBeVisible();
  await answerDialog(page, "Cancel");
  await expect(dialog(page)).toHaveCount(0);
  await page.waitForTimeout(1000);
  expect(await requestsFor(id)).toEqual([]);
  await expect(control(page, "undo")).toBeEnabled();

  await control(page, "undo").click();
  await answerDialog(page, "OK");
  await expectRequest(id, "undo", 4);
  stopTakbot();
  takbot(id, {
    status: "done",
    apply: () => setTakbotPlies(id, PLIES, { tps: BLACK_TO_MOVE }),
  });
  await expectLocalPlies(page, PLIES);
  await expect(control(page, "undo")).toBeDisabled();
  await expect(notification(page)).toHaveCount(0);

  await moved();
  await expect(control(page, "undo")).toBeEnabled({ timeout: TIMEOUT });
  await setTakbotPlies(id, [...PLIES, "d4", "b2"], { tps: AFTER_B2 });
  await expectLocalPlies(page, [...PLIES, "d4", "b2"]);
  await expect(control(page, "undo")).toBeDisabled();
});

test("a move the opponent answers while its undo is being confirmed stays", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await setTakbotPlies(id, [...PLIES, "d4"], { tps: AFTER_D4 });
  await expect(control(page, "undo")).toBeEnabled({ timeout: TIMEOUT });
  await control(page, "undo").click();
  await expect(dialog(page)).toBeVisible();
  await setTakbotPlies(id, [...PLIES, "d4", "b2"], { tps: AFTER_B2 });
  await expectLocalPlies(page, [...PLIES, "d4", "b2"]);
  await answerDialog(page, "OK");
  await page.waitForTimeout(1500);
  expect(await requestsFor(id)).toEqual([]);
});

test("Undo removes an unsent move at once, without asking", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await sendManually(page);
  await clickSquare(page, "d4");
  await expectLocalPlies(page, [...PLIES, "d4"]);
  await control(page, "undo").click();
  await expectLocalPlies(page, PLIES);
  await expect(dialog(page)).toHaveCount(0);
  expect(await requestsFor(id)).toEqual([]);
});

test("a draw offered by the opponent meanwhile isn't accepted by offering one", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await control(page, "draw").click();
  await expect(dialog(page)).toContainText("Offer a draw?");
  await setDrawOffer(id, 1);
  await expect(control(page, "draw")).toHaveClass(/opponent-request/, {
    timeout: TIMEOUT,
  });
  await answerDialog(page, "OK");
  await page.waitForTimeout(1500);
  expect(await requestsFor(id)).toEqual([]);
});

test("a draw is offered once confirmed, and shown as mine", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await expectHint(page, "draw", "Offer Draw");
  await expect(control(page, "draw")).not.toHaveClass(/request-pending/);

  await control(page, "draw").click();
  await expect(dialog(page)).toContainText("Offer a draw?");
  await answerDialog(page, "Cancel");
  await expect(dialog(page)).toHaveCount(0);
  await page.waitForTimeout(1000);
  expect(await requestsFor(id)).toEqual([]);
  await expect(control(page, "draw")).toBeEnabled();
  await expect(control(page, "draw")).not.toHaveClass(/request-pending/);

  await control(page, "draw").click();
  await answerDialog(page, "OK");
  await expectRequest(id, "draw", 3);
  takbot(id, { status: "done", apply: () => setDrawOffer(id, 2) });

  await expect(control(page, "draw")).toHaveClass(/request-pending/, {
    timeout: TIMEOUT,
  });
  await expect(control(page, "draw")).toBeEnabled();
  await expect(control(page, "draw")).toHaveClass(/bg-primary/);
  await expectHint(page, "draw", "Withdraw Draw Offer");
});

/** Open a game in which I've offered a draw */
async function openWithMyOffer(page) {
  const { id } = await openAsPlayer(page);
  await setDrawOffer(id, 2);
  await expect(control(page, "draw")).toHaveClass(/request-pending/, {
    timeout: TIMEOUT,
  });
  return id;
}

test("my draw offer is withdrawn once confirmed", async ({ page }) => {
  const id = await openWithMyOffer(page);
  await expect(control(page, "draw")).toBeEnabled();
  await expect(control(page, "draw")).toHaveClass(/bg-primary/);

  await control(page, "draw").click();
  await expect(dialog(page)).toContainText("Withdraw Draw Offer");
  await expect(dialog(page)).toContainText("Withdraw your draw offer?");
  await answerDialog(page, "Cancel");
  await expect(dialog(page)).toHaveCount(0);
  await page.waitForTimeout(1000);
  expect(await requestsFor(id)).toEqual([]);

  await control(page, "draw").click();
  await answerDialog(page, "OK");
  await expectRequest(id, "draw", 3);

  // It's busy until the offer is gone
  let withdraw;
  const withdrawn = new Promise((resolve) => (withdraw = resolve));
  takbot(id, { status: "done", apply: () => withdrawn });
  await expect(control(page, "draw")).toBeDisabled();
  await setDrawOffer(id, null);
  withdraw();
  await expect(control(page, "draw")).toBeEnabled({ timeout: 4000 });
  await expect(control(page, "draw")).not.toHaveClass(/request-pending/);
  await expectHint(page, "draw", "Offer Draw");
});

test("my draw offer that lapses while it's being withdrawn asks nothing", async ({
  page,
}) => {
  const id = await openWithMyOffer(page);
  await control(page, "draw").click();
  await expect(dialog(page)).toBeVisible();
  await setDrawOffer(id, null);
  await expect(control(page, "draw")).not.toHaveClass(/request-pending/, {
    timeout: TIMEOUT,
  });
  await answerDialog(page, "OK");
  await page.waitForTimeout(1500);
  expect(await requestsFor(id)).toEqual([]);
});

test("the opponent's draw offer is accepted once confirmed", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await setDrawOffer(id, 1);
  await expect(control(page, "draw")).toHaveClass(/opponent-request/, {
    timeout: TIMEOUT,
  });
  await expect(control(page, "draw")).toHaveClass(/bg-primary/);
  await expectHint(page, "draw", "Accept Draw");

  await control(page, "draw").click();
  await expect(dialog(page)).toContainText("Accept the draw and end the game?");
  await answerDialog(page, "Cancel");
  await expect(dialog(page)).toHaveCount(0);
  expect(await requestsFor(id)).toEqual([]);

  await control(page, "draw").click();
  await answerDialog(page, "OK");
  await expectRequest(id, "draw", 3);
});

test("an offer that lapses while it's being confirmed asks nothing", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await setDrawOffer(id, 1);
  await expect(control(page, "draw")).toHaveClass(/opponent-request/, {
    timeout: TIMEOUT,
  });
  await control(page, "draw").click();
  await expect(dialog(page)).toBeVisible();
  await setDrawOffer(id, null);
  await expect(control(page, "draw")).not.toHaveClass(/opponent-request/, {
    timeout: TIMEOUT,
  });
  await answerDialog(page, "OK");
  await page.waitForTimeout(1500);
  expect(await requestsFor(id)).toEqual([]);
});

test("resigning is asked of takBot once confirmed", async ({ page }) => {
  const { id } = await openAsPlayer(page);
  await control(page, "resign").click();
  await expect(dialog(page)).toContainText("Are you sure you want to resign?");
  await answerDialog(page, "Cancel");
  await page.waitForTimeout(1000);
  expect(await requestsFor(id)).toEqual([]);

  await control(page, "resign").click();
  await answerDialog(page, "OK");
  await expectRequest(id, "resign", 3);
});

test("a refused resignation shows takBot's reason", async ({ page }) => {
  const { id } = await openAsPlayer(page);
  takbot(id, { status: "rejected", reason: SENTENCE });
  await control(page, "resign").click();
  await answerDialog(page, "OK");

  await expect(notification(page)).toContainText(SENTENCE, {
    timeout: TIMEOUT,
  });
  await expect(control(page, "resign")).toBeEnabled();
});

for (const [button, question] of [
  ["draw", "Offer a draw?"],
  ["resign", "resign"],
]) {
  test(`a ${button} confirmed after switching games asks nothing`, async ({
    page,
  }) => {
    const { id, discordId } = await openAsPlayer(page);
    const other = takbotGameID();
    await seedTakbotGame(other, {
      plies: PLIES,
      tps: BLACK_TO_MOVE,
      config: { discordIds: ["1", discordId], scratchboard: false },
    });
    await control(page, button).click();
    await expect(dialog(page)).toContainText(new RegExp(question, "i"));

    await page.evaluate(
      (id) => window.app.$store.dispatch("online/OPEN_GAME", { id }),
      other
    );
    await page.waitForFunction(
      (id) =>
        window.app.$store.state.game.config.id === id &&
        window.app.$store.state.online.currentGame?.id === id &&
        window.app.$store.getters["online/canAct"],
      other,
      { timeout: 30000 }
    );
    await answerDialog(page, "OK");
    await expect(dialog(page)).toHaveCount(0);
    await page.waitForTimeout(1500);
    expect(await requestsFor(id)).toEqual([]);
    expect(await requestsFor(other)).toEqual([]);
  });
}

/** Open a game whose two seats the signed-in account's Discord account holds */
async function openAgainstMyself(page) {
  const discordId = unique();
  await signInAccount(page);
  await connectDiscord(page, discordId);
  return openGame(page, [discordId, discordId]);
}

test("a draw against myself ends the game, so it's confirmed first", async ({
  page,
}) => {
  const id = await openAgainstMyself(page);
  await expectHint(page, "draw", "Offer Draw");
  await control(page, "draw").click();
  await expect(dialog(page)).toContainText("Accept the draw and end the game?");
  await answerDialog(page, "Cancel");
  await page.waitForTimeout(1000);
  expect(await requestsFor(id)).toEqual([]);

  await control(page, "draw").click();
  await answerDialog(page, "OK");
  await expectRequest(id, "draw", 3);
});

test("a game against myself shows both players' icon, not one seat's", async ({
  page,
}) => {
  await openAgainstMyself(page);
  const icons = () =>
    page.evaluate(() => {
      const { state, getters } = window.app.$store;
      return {
        mine: getters["ui/onlineGameIcon"]({ config: state.game.config }),
        both: getters["ui/playerIcon"]("tie"),
        one: getters["ui/playerIcon"](state.game.config.player),
      };
    });
  await expect
    .poll(async () => (await icons()).mine)
    .toBe((await icons()).both);
  expect((await icons()).one).not.toBe((await icons()).both);
});

test("a game that ends while resigning is confirmed says so", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await control(page, "resign").click();
  await expect(dialog(page)).toBeVisible();
  await setTakbotPlies(id, PLIES, {
    tps: BLACK_TO_MOVE,
    hasEnded: true,
    result: "1-0",
  });
  await page.waitForFunction(
    () => window.app.$store.getters["online/hasEnded"],
    null,
    { timeout: TIMEOUT }
  );
  await answerDialog(page, "OK");

  await expect(notification(page)).toContainText("The game has already ended");
  expect(await requestsFor(id)).toEqual([]);
});

test("a move by the opponent leaves a pending resignation pending", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await control(page, "resign").click();
  await answerDialog(page, "OK");
  await expectRequestCount(id, 1);
  await setTakbotPlies(id, [...PLIES, "d4"], { tps: AFTER_D4 });
  await expectLocalPlies(page, [...PLIES, "d4"]);
  await page.waitForTimeout(500);
  await expect(control(page, "resign")).toBeDisabled();
  await expect(control(page, "draw")).toBeDisabled();

  takbot(id, { status: "rejected", reason: SENTENCE });
  await expect(control(page, "resign")).toBeEnabled({ timeout: TIMEOUT });
});

const LONG_LINE = ["a1", "e5", "b1", "e4", "c1", "e3", "a2", "d5", "b2", "d4"];

/**
 * Open my game with a long line, at its start, and record when each step through
 * it is dispatched
 */
async function openToStep(page, playSpeed) {
  const { id } = await openAsPlayer(page);
  await setTakbotPlies(id, LONG_LINE, { tps: "x5/x5/x5/x5/x5 1 6" });
  await expectLocalPlies(page, LONG_LINE);
  await page.evaluate(async (playSpeed) => {
    const store = window.app.$store;
    // The first press would start the page's audio, which can delay its step
    await store.dispatch("ui/SET_UI", ["sound", "off"]);
    await store.dispatch("ui/SET_UI", ["playSpeed", playSpeed]);
    await store.dispatch("game/FIRST");
    if (document.activeElement) document.activeElement.blur();
    window.steps = [];
    store.subscribeAction(({ type, payload }) => {
      if (type === "game/NEXT" || type === "game/PREV") {
        window.steps.push({
          type,
          t: performance.now(),
          half: Boolean(payload.half),
        });
      }
    });
  }, playSpeed);
}

const steps = (page) => page.evaluate(() => window.steps);

const untilSteps = (page, count) =>
  expect
    .poll(async () => (await steps(page)).length, { timeout: TIMEOUT })
    .toBeGreaterThanOrEqual(count);

const stepButton = (page, icon) =>
  page.locator(`.gameplay-controls button:has(.mdi-chevron-${icon})`);

for (const [name, icon, button, type, half] of [
  ["Forward", "right", "left", "game/NEXT", false],
  ["Forward with the right button", "right", "right", "game/NEXT", true],
  ["Backward", "left", "left", "game/PREV", false],
]) {
  test(`holding ${name} in play mode steps until it's released`, async ({
    page,
  }) => {
    await openToStep(page, 300);
    if (icon === "left") {
      await page.evaluate(() => window.app.$store.dispatch("game/LAST"));
    }
    await stepButton(page, icon).hover();
    await page.mouse.down({ button });
    await untilSteps(page, 4);
    await page.mouse.up({ button });
    await page.waitForTimeout(100);
    const taken = await steps(page);
    await page.waitForTimeout(1000);
    expect(await steps(page)).toEqual(taken);
    expect(taken.every((step) => step.type === type)).toBe(true);
    expect(taken.every((step) => step.half === half)).toBe(true);
    // Every 60000 / 300 ms, and never sooner
    taken.slice(1).forEach(({ t }, i) => {
      expect(t - taken[i].t).toBeGreaterThanOrEqual(180);
    });
  });
}

test("a click, right click or key in play mode is one step", async ({
  page,
}) => {
  await openToStep(page, 60);
  const forward = stepButton(page, "right");
  let count = 0;
  for (const [act, half] of [
    [() => forward.click(), false],
    [() => forward.click(), false],
    [() => forward.click({ button: "right" }), true],
    [() => page.keyboard.press("ArrowRight"), false],
    [() => page.keyboard.press("Shift+ArrowRight"), true],
  ]) {
    await act();
    await page.waitForTimeout(400);
    count += 1;
    const taken = await steps(page);
    expect(taken).toHaveLength(count);
    expect(taken[count - 1].half).toBe(half);
  }
});

test("a held key in play mode steps at Navigation Speed", async ({ page }) => {
  await openToStep(page, 300);
  await page.keyboard.down("ArrowRight");
  const end = Date.now() + TIMEOUT;
  while ((await steps(page)).length < 4 && Date.now() < end) {
    await page.waitForTimeout(33);
    await page.keyboard.down("ArrowRight");
  }
  await page.keyboard.up("ArrowRight");
  await page.waitForTimeout(100);
  const taken = await steps(page);
  expect(taken.length).toBeGreaterThanOrEqual(4);
  taken.slice(1).forEach(({ t }, i) => {
    expect(t - taken[i].t).toBeGreaterThanOrEqual(180);
  });
  await page.waitForTimeout(600);
  expect(await steps(page)).toEqual(taken);
});

test("a disabled board can't be undone in play mode", async ({ page }) => {
  const { id } = await openAsPlayer(page);
  await sendManually(page);
  const setDisabled = (isDisabled) =>
    page.evaluate(
      (isDisabled) =>
        window.app.$store.dispatch("ui/SET_UI", ["disableBoard", isDisabled]),
      isDisabled
    );
  // My unsent move, and then with none, the last I sent
  await clickSquare(page, "d4");
  await expectLocalPlies(page, [...PLIES, "d4"]);
  await expect(control(page, "undo")).toBeEnabled();
  await setDisabled(true);
  await expect(control(page, "undo")).toBeDisabled();
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(500);
  await expectLocalPlies(page, [...PLIES, "d4"]);
  await setDisabled(false);
  await page.keyboard.press("Control+z");
  await expectLocalPlies(page, PLIES);

  await setTakbotPlies(id, [...PLIES, "d4"], { tps: AFTER_D4 });
  await expect(control(page, "undo")).toBeEnabled({ timeout: TIMEOUT });
  await setDisabled(true);
  await expect(control(page, "undo")).toBeDisabled();
});

test("the Undo shortcut removes only an unsent move", async ({ page }) => {
  const { id } = await openAsPlayer(page);
  stopTakbot = answerRequests((request) =>
    request.gameId === id && request.type === "move"
      ? {
          status: "done",
          apply: () => setTakbotPlies(id, [...PLIES, "d4"], { tps: AFTER_D4 }),
        }
      : null
  );
  await clickSquare(page, "d4");
  await expect(control(page, "undo")).toBeEnabled({ timeout: TIMEOUT });
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(1500);
  expect(await requestsFor(id)).toEqual([]);
  await expectLocalPlies(page, [...PLIES, "d4"]);

  // The shortcut does work: it removes a move that's waiting to be sent
  await setDrawOffer(id, null);
  await expectLocalPlies(page, PLIES);
  await sendManually(page);
  await page.evaluate(() => window.app.$store.dispatch("game/LAST"));
  await clickSquare(page, "d4");
  await expectLocalPlies(page, [...PLIES, "d4"]);
  await page.keyboard.press("Control+z");
  await expectLocalPlies(page, PLIES);
  expect(await requestsFor(id)).toEqual([]);
});

// Rematch

const THREAD = { guildId: "1", channelId: "2", parentId: "3", exists: true };
const ENDED = { tps: BLACK_TO_MOVE, hasEnded: true, result: "1-0" };
const PLAYING = "There's still a game in progress!";

const rematchItem = (page) =>
  page.locator(".q-menu .q-item", { hasText: "Rematch" });

const rematchNotice = (page) =>
  page.locator(".q-notification", {
    hasText: "The game is over. Play again?",
  });

const openShareMenu = async (page) => {
  await page.locator("#left-drawer .q-btn:has(.mdi-export)").first().click();
  await expect(
    page.locator(".q-menu .q-item", { hasText: "Copy" })
  ).toBeVisible();
};

/** Write the game again as ended, its thread as given */
const endGame = async (page, id, discord = THREAD) => {
  await setTakbotPlies(id, PLIES, { ...ENDED, discord });
  await page.waitForFunction(
    () => window.app.$store.getters["online/hasEnded"],
    null,
    { timeout: TIMEOUT }
  );
};

test("a player of an ended game with a thread has Rematch in Share", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await setTakbotPlies(id, PLIES, { tps: BLACK_TO_MOVE, discord: THREAD });
  await openShareMenu(page);
  await expect(
    page.locator(".q-menu .q-item", { hasText: "Open in Discord" })
  ).toBeVisible({ timeout: TIMEOUT });
  // Not while it's being played
  await expect(rematchItem(page)).toHaveCount(0);

  await endGame(page, id);
  await expect(rematchItem(page)).toBeVisible({ timeout: TIMEOUT });

  await endGame(page, id, { ...THREAD, exists: false });
  await expect(rematchItem(page)).toHaveCount(0, { timeout: TIMEOUT });
});

for (const [who, enter] of [
  [
    "a connected account that isn't playing",
    async (page) => {
      await signInAccount(page);
      await connectDiscord(page, unique());
    },
  ],
  ["an account without Discord", signInAccount],
  ["someone signed out", openApp],
]) {
  test(`${who} has no rematch`, async ({ page }) => {
    await enter(page);
    const id = await openGame(page, ["1", "2"], { scratchboard: true });
    await endGame(page, id);
    await openShareMenu(page);
    await expect(
      page.locator(".q-menu .q-item", { hasText: "Open in Discord" })
    ).toBeVisible({ timeout: TIMEOUT });
    await expect(rematchItem(page)).toHaveCount(0);
    await expect(rematchNotice(page)).toHaveCount(0);
  });
}

test("a rematch is asked of takBot, and its game opens", async ({ page }) => {
  const { id, uid, discordId } = await openAsPlayer(page);
  await endGame(page, id);
  const newID = takbotGameID();
  let seeded = null;
  const requests = takbot(id, () => {
    // The mirror writes the new game after takBot has answered
    seeded = new Promise((resolve, reject) =>
      setTimeout(
        () =>
          seedTakbotGame(newID, {
            config: { discordIds: [discordId, "1"] },
            discord: THREAD,
          }).then(resolve, reject),
        2500
      )
    );
    return { status: "done", result: { gameId: newID, channelId: "2" } };
  });

  await openShareMenu(page);
  await rematchItem(page).click();
  await page.waitForFunction(
    (id) =>
      window.app.$store.state.game.config.id === id &&
      window.app.$store.state.online.currentGame?.id === id,
    newID,
    { timeout: TIMEOUT }
  );
  await seeded;
  await expectLocalPlies(page, []);
  await expect(notification(page)).toHaveCount(0);
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    type: "rematch",
    gameId: id,
    uid,
    discordId,
    payload: {},
  });
});

test("the end of a player's open game offers a rematch", async ({ page }) => {
  const { id } = await openAsPlayer(page);
  await expect(rematchNotice(page)).toHaveCount(0);
  await endGame(page, id);
  await expect(rematchNotice(page)).toBeVisible({ timeout: TIMEOUT });

  // The opponent got there first
  const requests = takbot(id, { status: "rejected", reason: PLAYING });
  await rematchNotice(page).locator(".q-btn", { hasText: "Rematch" }).click();
  await expect(notification(page)).toContainText(PLAYING, {
    timeout: TIMEOUT,
  });
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({ type: "rematch", gameId: id });
});

test("a game that had already ended when opened offers no notice", async ({
  page,
}) => {
  const discordId = unique();
  await signInAccount(page);
  await connectDiscord(page, discordId);
  const id = takbotGameID();
  await seedTakbotGame(id, {
    ...ENDED,
    plies: PLIES,
    config: { discordIds: ["1", discordId] },
    discord: THREAD,
  });
  await page.goto(`/g/${id}`);
  await expectLocalPlies(page, PLIES);
  await openShareMenu(page);
  await expect(rematchItem(page)).toBeVisible({ timeout: TIMEOUT });
  await expect(rematchNotice(page)).toHaveCount(0);
});

const clickRematchNotice = (page) =>
  rematchNotice(page).locator(".q-btn", { hasText: "Rematch" }).click();

test("the notice and the menu ask for one rematch between them", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await endGame(page, id);
  await clickRematchNotice(page);
  await openShareMenu(page);
  await rematchItem(page).click();

  await expectRequestCount(id, 1);
  await page.waitForTimeout(1500);
  expect(await requestsFor(id)).toHaveLength(1);
});

test("asking for a rematch from the menu dismisses the notice", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await endGame(page, id);
  await expect(rematchNotice(page)).toBeVisible();
  await openShareMenu(page);
  await rematchItem(page).click();
  // Well before it would go by itself
  await expect(rematchNotice(page)).toHaveCount(0, { timeout: 3000 });
});

test("a rematch whose game never arrives says it has started", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await endGame(page, id);
  await page.evaluate(() => (window.mirrorTimeout = 2000));
  takbot(id, {
    status: "done",
    result: { gameId: takbotGameID(), channelId: "2" },
  });
  await clickRematchNotice(page);
  await expect(notification(page)).toContainText(
    "The game started, but it hasn't arrived yet. Open it from Discord.",
    { timeout: TIMEOUT }
  );
});

test("waiting for a new game doesn't stop another from opening", async ({
  page,
}) => {
  await signInAccount(page);
  const other = takbotGameID();
  await seedTakbotGame(other, { plies: PLIES, tps: BLACK_TO_MOVE });
  await page.evaluate(
    ({ other, missing }) => {
      // The other game takes a while to load
      const doc = window.db.doc.bind(window.db);
      window.db.doc = (path) => {
        const ref = doc(path);
        if (path === `gamesPublic/${other}`) {
          const withConverter = ref.withConverter.bind(ref);
          ref.withConverter = (converter) => {
            const converted = withConverter(converter);
            const get = converted.get.bind(converted);
            converted.get = async () => {
              await new Promise((resolve) => setTimeout(resolve, 2500));
              return get();
            };
            return converted;
          };
        }
        return ref;
      };
      window.app.$store
        .dispatch("online/OPEN_DISCORD_GAME", missing)
        .catch(() => {});
    },
    { other, missing: takbotGameID() }
  );
  await page.evaluate(
    (id) => window.app.$store.dispatch("online/OPEN_GAME", { id }),
    other
  );
  expect(
    await page.evaluate(() => window.app.$store.state.game.config.id)
  ).toBe(other);
});

//#region Starting a game

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);
const avatarURL = (id) =>
  `https://cdn.discordapp.com/avatars/${id}/hash.png?size=128`;

/** Answer Discord's CDN here: with a tiny image, or not at all */
const serveAvatars = (page, { fail = false } = {}) =>
  page.route("https://cdn.discordapp.com/**", (route) =>
    fail
      ? route.abort()
      : route.fulfill({
          contentType: "image/png",
          headers: { "access-control-allow-origin": "*" },
          body: PNG,
        })
  );

const go = (page, path) =>
  page.evaluate((path) => {
    window.app.$router.push(path).catch(() => {});
  }, path);

const newGameDialog = (page) => page.locator(".add-game");

const discordForm = (page) => newGameDialog(page).locator(".discord-game");

const createButton = (page) =>
  newGameDialog(page).getByRole("button", { name: "Create", exact: true });

const opponentInput = (page) =>
  discordForm(page).locator(".discord-opponent input").first();

const option = (page, text) =>
  page.locator(".q-menu .q-item", { hasText: text });

const choose = async (page, select, text) => {
  await select.click();
  await option(page, text).click();
};

const myRequests = async (page) => {
  const uid = await page.evaluate(
    () => window.app.$store.state.online.user.uid
  );
  return (await pendingRequests()).filter((request) => request.uid === uid);
};

/** A connected account on the Discord form, with someone to challenge */
async function openForm(page) {
  const me = unique();
  const them = unique();
  const name = `Rival ${them}`;
  await seedProfile(me, { name: `Me ${me}` });
  await seedProfile(them, { name, avatar: avatarURL(them) });
  await serveAvatars(page);
  await signInAccount(page);
  await connectDiscord(page, me);
  await go(page, "/add/online/discord/new");
  await expect(discordForm(page)).toBeVisible();
  return { me, them, name };
}

const chooseOpponent = async (page, { them, name }) => {
  await opponentInput(page).click();
  await opponentInput(page).fill(them);
  await option(page, name).click();
};

test("New Game swaps the list for the Discord form, and Back returns", async ({
  page,
}) => {
  await openApp(page);
  await go(page, "/add/online/discord/recent");
  const list = newGameDialog(page).locator(".game-table");
  const newGame = newGameDialog(page).locator(".online-new");
  await expect(list).toBeVisible();
  await newGame.click();
  await expect(discordForm(page)).toBeVisible();
  await expect(list).toHaveCount(0);

  // A look at the other tab leaves the form as it was
  await newGameDialog(page).getByRole("tab", { name: "Local" }).click();
  await expect(discordForm(page)).toHaveCount(0);
  await newGameDialog(page).getByRole("tab", { name: "Online" }).click();
  await expect(discordForm(page)).toBeVisible();

  await newGameDialog(page)
    .getByRole("button", { name: "Back", exact: true })
    .click();
  await expect(list).toBeVisible();
  await expect(discordForm(page)).toHaveCount(0);
  // To the games it showed before
  expect(new URL(page.url()).pathname).toBe("/add/online/discord/recent");

  // PlayTak has no new games to offer (and isn't asked for its list)
  await page.routeWebSocket(
    (url) => String(url).includes("/ws"),
    () => {}
  );
  await newGameDialog(page)
    .locator(".online-place")
    .getByRole("button", { name: "PlayTak" })
    .click();
  await expect(newGameDialog(page).locator(".playtak-games")).toBeVisible();
  await expect(newGame).toHaveCount(0);
});

test("Online offers Discord's new game form", async ({ page }) => {
  await openApp(page);
  await go(page, "/add/online/discord/new");
  await expect(discordForm(page)).toBeVisible();
  await expect(newGameDialog(page).getByRole("tab")).toHaveText([
    "Local",
    "Online",
  ]);
});

for (const [who, signInAs] of [
  ["someone signed out", openApp],
  ["an account without Discord", signInAccount],
]) {
  test(`${who} is asked to sign in with Discord`, async ({ page }) => {
    await signInAs(page);
    await go(page, "/add/online/discord/new");
    await expect(discordForm(page)).toContainText(
      "Sign in with Discord to start a game there."
    );
    await expect(
      discordForm(page).getByRole("button", { name: "Sign in with Discord" })
    ).toBeVisible();
    await expect(discordForm(page).locator(".q-field")).toHaveCount(0);
    await expect(createButton(page)).toHaveCount(0);
  });
}

test("opponents are filtered by name as it's typed, myself after Anyone", async ({
  page,
}) => {
  const { me, them, name } = await openForm(page);
  await opponentInput(page).click();
  await expect(option(page, name)).toBeVisible();
  await expect(page.locator(".q-menu .q-item").first()).toHaveText("Anyone");
  await expect(page.locator(".q-menu .q-item").nth(1)).toContainText(
    `Me ${me}`
  );
  // Its avatar, loaded from Discord
  const img = option(page, name).locator("img");
  await expect(img).toHaveAttribute("src", avatarURL(them));
  await expect(img).toHaveAttribute("crossorigin", "anonymous");
  await expect
    .poll(() => img.evaluate((el) => el.naturalWidth))
    .toBeGreaterThan(0);

  await opponentInput(page).fill(`RIVAL ${them}`);
  await expect(page.locator(".q-menu .q-item")).toHaveText([name]);
  await opponentInput(page).fill(`Me ${me}`);
  await expect(page.locator(".q-menu .q-item")).toHaveText([`Me ${me}`]);
  await opponentInput(page).fill("nobody at all");
  await expect(page.locator(".q-menu .q-item")).toHaveText(["No results"]);
});

test("a name typed but not picked is never posted to everyone", async ({
  page,
}) => {
  const { name } = await openForm(page);
  const input = opponentInput(page);
  const invalid = discordForm(page).locator(".discord-opponent.q-field--error");
  const caption = discordForm(page).locator(".seek-public");
  await expect(input).toHaveValue("Anyone");
  await expect(caption).toHaveText("Posted in Discord for anyone to join.");
  await expect(createButton(page)).toBeEnabled();

  const text = name.slice(0, -1);
  await input.click();
  await input.fill(text);
  await expect(createButton(page)).toBeDisabled();
  await expect(caption).toHaveCount(0);
  await createButton(page).click({ force: true });
  await field(page, "komi").click();
  // Left, it keeps the text, and is marked
  await expect(invalid).toHaveCount(1);
  await expect(input).toHaveValue(text);
  await expect(createButton(page)).toBeDisabled();
  await page.waitForTimeout(1000);
  await expect(input).toHaveValue(text);
  expect(await myRequests(page)).toEqual([]);

  // Anyone, picked again, is meant
  await input.click();
  await input.fill("any");
  await option(page, "Anyone").click();
  await expect(input).toHaveValue("Anyone");
  await expect(createButton(page)).toBeEnabled();
  await expect(caption).toBeVisible();

  // Stepped to with the keyboard but not picked, it isn't meant either
  await input.fill(name);
  await expect(page.locator(".q-menu .q-item")).toHaveText([name]);
  await input.press("ArrowDown");
  await field(page, "komi").click();
  await expect(invalid).toHaveCount(1);
  await expect(createButton(page)).toBeDisabled();

  // So is someone picked
  await input.click();
  await option(page, name).click();
  await field(page, "komi").click();
  await expect(input).toHaveValue(name);
  await expect(invalid).toHaveCount(0);
  await expect(caption).toHaveCount(0);
  await expect(createButton(page)).toBeEnabled();
  expect(await myRequests(page)).toEqual([]);
});

for (const key of ["Tab", "Enter"]) {
  test(`${key} doesn't pick Anyone for a fragment of it`, async ({ page }) => {
    await openForm(page);
    const input = opponentInput(page);
    const invalid = discordForm(page).locator(
      ".discord-opponent.q-field--error"
    );
    await input.click();
    await input.fill("an");
    await expect(option(page, "Anyone")).toBeVisible();
    await input.press(key);
    await expect(createButton(page)).toBeDisabled();
    await field(page, "komi").click();
    await expect(invalid).toHaveCount(1);
    await expect(input).toHaveValue("an");
    await expect(createButton(page)).toBeDisabled();

    // Left empty, it's anyone
    await input.click();
    await input.fill("");
    await input.press(key);
    await field(page, "komi").click();
    await expect(input).toHaveValue("Anyone");
    await expect(invalid).toHaveCount(0);
    await expect(createButton(page)).toBeEnabled();
  });

  test(`${key} picks the first member whose name matches`, async ({ page }) => {
    const { me, them, name } = await openForm(page);
    const input = opponentInput(page);
    const caption = discordForm(page).locator(".seek-public");
    const text = `rival ${them}`.slice(0, -1);
    await input.click();
    await input.fill(text);
    await expect(option(page, name)).toBeVisible();
    await input.press(key);
    await expect(input).toHaveValue(name);
    await expect(caption).toHaveCount(0);
    await expect(createButton(page)).toBeEnabled();

    // Part of it typed again, it's still them
    await input.click();
    await input.fill(text);
    await expect(createButton(page)).toBeDisabled();
    await expect(option(page, name)).toBeVisible();
    await input.press(key);
    await field(page, "komi").click();
    await expect(input).toHaveValue(name);
    await expect(caption).toHaveCount(0);
    await expect(createButton(page)).toBeEnabled();

    // And another, in their place
    await input.click();
    await input.fill(`me ${me}`);
    await expect(option(page, `Me ${me}`)).toBeVisible();
    await input.press(key);
    await expect(input).toHaveValue(`Me ${me}`);
  });

  test(`an option stepped to is picked with ${key}`, async ({ page }) => {
    const { me } = await openForm(page);
    const input = opponentInput(page);
    const caption = discordForm(page).locator(".seek-public");
    await input.click();
    await expect(option(page, `Me ${me}`)).toBeVisible();
    await input.press("ArrowDown");
    await expect(input).toHaveValue(`Me ${me}`);
    await input.press(key);
    await field(page, "komi").click();
    await expect(input).toHaveValue(`Me ${me}`);
    await expect(caption).toHaveCount(0);
    await expect(createButton(page)).toBeEnabled();

    // Anyone is the last of those that match
    await input.click();
    await input.fill("anyon");
    await expect(option(page, "Anyone")).toBeVisible();
    await input.press("ArrowUp");
    await expect(input).toHaveValue("Anyone");
    await input.press(key);
    await field(page, "komi").click();
    await expect(input).toHaveValue("Anyone");
    await expect(caption).toBeVisible();
    await expect(createButton(page)).toBeEnabled();
  });
}

for (const [how, leave] of [
  ["Tab", (page) => opponentInput(page).press("Tab")],
  ["Enter", (page) => opponentInput(page).press("Enter")],
  ["leaving the field", (page) => field(page, "komi").click()],
]) {
  test(`Anyone typed in full is picked by ${how}`, async ({ page }) => {
    const opponent = await openForm(page);
    const input = opponentInput(page);
    for (const text of ["anyone", " ANYONE "]) {
      await chooseOpponent(page, opponent);
      await expect(input).toHaveValue(opponent.name);
      await input.click();
      await input.fill(text);
      await expect(option(page, "Anyone")).toBeVisible();
      await leave(page);
      await expect(input).toHaveValue("Anyone");
      await expect(discordForm(page).locator(".seek-public")).toBeVisible();
      await expect(createButton(page)).toBeEnabled();
    }
  });
}

test("a member's name typed in full is picked over a longer one", async ({
  page,
}) => {
  const [bob, bobby] = [unique(), unique()];
  const name = `Bob ${bob}`;
  // (the latest is listed first)
  await seedProfile(bob, { name });
  await seedProfile(bobby, { name: `${name}by` });
  try {
    await openForm(page);
    const input = opponentInput(page);
    // The second time, already chosen
    for (const text of [name, ` ${name.toUpperCase()} `]) {
      await input.click();
      await input.fill(text);
      await expect(page.locator(".q-menu .q-item")).toHaveText([
        `${name}by`,
        name,
      ]);
      await input.press("Tab");
      await expect(input).toHaveValue(name);
      await expect(createButton(page)).toBeEnabled();
    }

    // Part of it is either's, so the first's
    await input.click();
    await input.fill(name.slice(0, -1));
    await expect(page.locator(".q-menu .q-item")).toHaveCount(2);
    await input.press("Tab");
    await expect(input).toHaveValue(`${name}by`);
  } finally {
    await deleteProfile(bob);
    await deleteProfile(bobby);
  }
});

test("members whose names match are listed before Anyone", async ({ page }) => {
  const id = unique();
  const name = `Canyon ${id}`;
  await seedProfile(id, { name });
  try {
    await openForm(page);
    const input = opponentInput(page);
    await input.click();
    await expect(page.locator(".q-menu .q-item").first()).toHaveText("Anyone");
    await input.fill("anyon");
    await expect(page.locator(".q-menu .q-item")).toHaveText([name, "Anyone"]);

    // Escape gives up on what was typed
    await input.press("Escape");
    await expect(input).toHaveValue("Anyone");
    await expect(createButton(page)).toBeEnabled();
  } finally {
    // (other tests have no member match a part of Anyone)
    await deleteProfile(id);
  }
});

test("a name typed but not picked says why it's marked", async ({ page }) => {
  const { them, name } = await openForm(page);
  const message = discordForm(page).locator(".discord-opponent [role=alert]");
  await expect(message).toHaveCount(0);

  await opponentInput(page).click();
  await opponentInput(page).fill(name.slice(0, -1));
  await field(page, "komi").click();
  await expect(message).toHaveText("Choose a name from the list.");
  await expect(createButton(page)).toBeDisabled();

  await chooseOpponent(page, { them, name });
  await field(page, "komi").click();
  await expect(message).toHaveCount(0);
  await expect(createButton(page)).toBeEnabled();
});

test("a new game is asked of takBot with what was chosen, and opens", async ({
  page,
}) => {
  const opponent = await openForm(page);
  const { me, them } = opponent;
  const form = discordForm(page);
  await chooseOpponent(page, opponent);
  await form.locator(".q-btn", { hasText: "Player 2" }).click();
  await choose(page, form.locator(".q-select", { hasText: "Size" }), "6x6");
  await form.locator('input[name="komi"]').fill("2");
  await choose(
    page,
    form.locator(".q-select", { hasText: "Opening" }),
    "No Swap"
  );
  await choose(
    page,
    form.locator(".q-select", { hasText: "Reminder" }),
    "2 days"
  );
  await form.locator(".q-expansion-item", { hasText: "UI Options" }).click();
  await form.locator(".q-item", { hasText: "Scratchboard" }).click();
  await createButton(page).click();

  await expect.poll(async () => (await myRequests(page)).length).toBe(1);
  const [request] = await myRequests(page);
  expect(request).toMatchObject({
    type: "newGame",
    gameId: null,
    discordId: me,
  });
  expect(request.payload).toEqual({
    opponentId: them,
    color: "black",
    size: 6,
    komi: 2,
    opening: "no-swap",
    inactiveInterval: 1728e5,
    scratchboard: false,
    showRoads: false,
    flatCounts: true,
    stackCounts: false,
  });

  const id = takbotGameID();
  stopTakbot = answerRequests((pending) =>
    pending.id === request.id
      ? {
          status: "done",
          result: { gameId: id, channelId: "1" },
          apply: () =>
            seedTakbotGame(id, { config: { discordIds: [them, me] } }),
        }
      : null
  );
  await expect
    .poll(() => page.evaluate(() => window.app.$store.state.game.config?.id), {
      timeout: TIMEOUT,
    })
    .toBe(id);
  await expect(newGameDialog(page)).toBeHidden();
  expect(await myRequests(page)).toEqual([]);
});

test("a refused new game shows why, and keeps the form", async ({ page }) => {
  const opponent = await openForm(page);
  await chooseOpponent(page, opponent);
  await discordForm(page).locator('input[name="komi"]').fill("1.5");
  stopTakbot = answerRequests((request) =>
    request.payload.opponentId === opponent.them
      ? { status: "rejected", reason: "Opponent not in the server" }
      : null
  );
  await createButton(page).click();

  await expect(notification(page)).toContainText(
    "Your opponent isn't in that game's Discord server.",
    { timeout: TIMEOUT }
  );
  await expect(newGameDialog(page)).toBeVisible();
  await expect(opponentInput(page)).toHaveValue(opponent.name);
  await expect(discordForm(page).locator('input[name="komi"]')).toHaveValue(
    "1.5"
  );
  await expect(createButton(page)).toBeEnabled();
});

/** takBot's part for new games against `them`: each is answered the same way */
const takbotNewGame = (them, answer) => {
  const requests = [];
  stopTakbot = answerRequests((request) => {
    if (request.payload.opponentId !== them) {
      return null;
    }
    requests.push(request);
    return answer;
  });
  return requests;
};

for (const [what, answer, shown] of [
  [
    "takBot is slow to make",
    { status: "handling" },
    "TakBot is taking a while. Check the game before trying again.",
  ],
  [
    "that doesn't arrive",
    { status: "done", result: { gameId: "1", channelId: "2" } },
    "The game started, but it hasn't arrived yet. Open it from Discord.",
  ],
]) {
  test(`a new game ${what} closes the form, asked for once`, async ({
    page,
  }) => {
    const opponent = await openForm(page);
    await chooseOpponent(page, opponent);
    await setTimeoutTo(page, 3000);
    await page.evaluate(() => (window.mirrorTimeout = 2000));
    const requests = takbotNewGame(opponent.them, answer);
    await createButton(page).click();

    await expect(notification(page)).toContainText(shown, {
      timeout: TIMEOUT,
    });
    await expect(newGameDialog(page)).toBeHidden();
    expect(requests).toHaveLength(1);
  });
}

test("reopened while a new game is being made, the form stays busy", async ({
  page,
}) => {
  const opponent = await openForm(page);
  await chooseOpponent(page, opponent);
  // Well past the steps below
  await setTimeoutTo(page, 60000);
  await createButton(page).click();
  await expect.poll(async () => (await myRequests(page)).length).toBe(1);

  await newGameDialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(newGameDialog(page)).toBeHidden();
  await go(page, "/add/online/discord/new");
  // Its label gives way to a spinner, so it isn't found by name
  const actions = newGameDialog(page).locator(".q-card__actions");
  await expect(actions.locator(".q-btn").last()).toBeDisabled();
  await expect(actions.locator(".q-spinner")).toBeVisible();
  await expect(newGameDialog(page).locator(".q-inner-loading")).toBeVisible();
  // Asked again, whatever way, it's the same game
  await page.evaluate((opponentId) => {
    window.app.$store
      .dispatch("online/START_DISCORD_GAME", { opponentId })
      .catch(() => {});
  }, opponent.them);
  await page.waitForTimeout(1500);
  expect(await myRequests(page)).toHaveLength(1);

  // It ends as it does for the dialog that asked
  const id = takbotGameID();
  takbotNewGame(opponent.them, {
    status: "done",
    result: { gameId: id, channelId: "1" },
    apply: () =>
      seedTakbotGame(id, {
        config: { discordIds: [opponent.them, opponent.me] },
      }),
  });
  await expect(newGameDialog(page)).toBeHidden({ timeout: TIMEOUT });
  await expect
    .poll(() => page.evaluate(() => window.app.$store.state.game.config?.id))
    .toBe(id);
  await expect(notification(page)).toHaveCount(0);
});

test("komi beyond takBot's range can't be submitted", async ({ page }) => {
  const opponent = await openForm(page);
  await chooseOpponent(page, opponent);
  const komi = discordForm(page).locator('input[name="komi"]');
  await komi.fill("5");
  await expect(discordForm(page).locator(".q-field--error")).toHaveCount(1);
  await createButton(page).click();
  await page.waitForTimeout(1500);
  expect(await myRequests(page)).toEqual([]);
  await expect(newGameDialog(page)).toBeVisible();
});

//#endregion
//#region Another game in a finished game's thread

const newGameItem = (page) =>
  page.locator(".q-menu .q-item", { hasText: "Create Game" });

const field = (page, name) =>
  discordForm(page).locator(`input[name="${name}"]`);

const select = (page, label) =>
  discordForm(page).locator(".q-select", { hasText: label });

const currentId = (page) =>
  page.evaluate(() => window.app.$store.state.game.config?.id);

/** Open a finished game of mine, as its second player unless `ids` says */
async function openFinished(page, { ids, ...options } = {}) {
  const me = unique();
  await signInAccount(page);
  await connectDiscord(page, me);
  const id = takbotGameID();
  await seedTakbotGame(id, {
    ...ENDED,
    plies: PLIES,
    discord: THREAD,
    players: ["Rival", "Myself"],
    ...options,
    config: { discordIds: ids ? ids(me) : ["1", me], ...options.config },
  });
  await page.goto(`/g/${id}`);
  await page.waitForFunction(
    (id) =>
      window.app?.$store?.state.game.config?.id === id &&
      window.app.$store.getters["online/hasEnded"],
    id,
    { timeout: 30000 }
  );
  return { id, me };
}

/** Open another seeded game in the app as it is */
const openOther = async (page, id) => {
  await page.evaluate(
    (id) => window.app.$store.dispatch("online/OPEN_GAME", { id }),
    id
  );
  expect(await currentId(page)).toBe(id);
};

const openFollowForm = async (page) => {
  await openShareMenu(page);
  await newGameItem(page).click();
  await expect(discordForm(page).locator(".same-thread")).toHaveText(
    "The game will start in the same Discord thread."
  );
};

const expectPlainForm = async (page) => {
  await expect(opponentInput(page)).toHaveValue("Anyone");
  await expect(opponentInput(page)).toBeEditable();
  await expect(discordForm(page).locator(".same-thread")).toHaveCount(0);
};

const OPTIONS = {
  tags: { komi: 2.5, opening: "no-swap", caps: 0, flats1: 25, flats2: 20 },
  config: { scratchboard: false, showRoads: true, flatCounts: false },
};

test("a finished game offers New Game beside Rematch", async ({ page }) => {
  await openFinished(page);
  await openShareMenu(page);
  await expect(rematchItem(page)).toBeVisible();
  await expect(newGameItem(page)).toBeVisible();
  // (Escape doesn't close it)
  await page.locator("#left-drawer .q-btn:has(.mdi-export)").first().click();
  await expect(page.locator(".q-menu")).toHaveCount(0);

  // Not for someone who only watched
  const other = takbotGameID();
  await seedTakbotGame(other, {
    ...ENDED,
    plies: PLIES,
    discord: THREAD,
    config: { discordIds: ["1", "2"] },
  });
  await openOther(page, other);
  await openShareMenu(page);
  await expect(
    page.locator(".q-menu .q-item", { hasText: "Open in Discord" })
  ).toBeVisible({ timeout: TIMEOUT });
  await expect(newGameItem(page)).toHaveCount(0);
});

test("a finished game whose thread has moved on offers New Game, not Rematch", async ({
  page,
}) => {
  const { id } = await openFinished(page);
  await setTakbotPlies(id, PLIES, {
    ...ENDED,
    discord: THREAD,
    nextGameId: takbotGameID(),
  });
  await page.waitForFunction(
    () => window.app.$store.getters["online/nextGameId"],
    null,
    { timeout: TIMEOUT }
  );
  await openShareMenu(page);
  await expect(newGameItem(page)).toBeVisible();
  await expect(rematchItem(page)).toHaveCount(0);
});

test("the form opens on that opponent, fixed, with that game's options", async ({
  page,
}) => {
  await openFinished(page, OPTIONS);
  const saved = () =>
    page.evaluate(() => {
      const { discordConfig, size, komi } = window.app.$store.state.ui;
      return JSON.stringify({ discordConfig, size, komi });
    });
  const before = await saved();
  await openFollowForm(page);

  const expectFilled = async () => {
    await expect(opponentInput(page)).toHaveValue("Rival");
    await expect(opponentInput(page)).not.toBeEditable();
    await expect(select(page, "Size")).toContainText("5x5");
    await expect(select(page, "Opening")).toContainText("No Swap");
    await expect(field(page, "flats1")).toHaveValue("25");
    await expect(field(page, "flats2")).toHaveValue("20");
  };
  await expectFilled();
  await expect(field(page, "komi")).toHaveValue("2.5");
  // None, rather than not said
  await expect(field(page, "caps")).toHaveValue("0");
  await discordForm(page).locator(".discord-opponent").click({ force: true });
  await expect(option(page, "Anyone")).toHaveCount(0);

  // What was changed is kept over a look at the other tab
  await field(page, "komi").fill("1");
  await newGameDialog(page).getByRole("tab", { name: "Local" }).click();
  await expect(discordForm(page)).toHaveCount(0);
  await newGameDialog(page).getByRole("tab", { name: "Online" }).click();
  await expectFilled();
  await expect(field(page, "komi")).toHaveValue("1");

  // That game's options don't become the usual ones
  expect(await saved()).toBe(before);

  // The list's own New Game is for anyone again
  await newGameDialog(page)
    .getByRole("button", { name: "Back", exact: true })
    .click();
  await newGameDialog(page).locator(".online-new").click();
  await expectPlainForm(page);
  await expect(field(page, "caps")).toHaveValue("");
});

test("Create asks takBot for a new game naming the finished one, with what was changed", async ({
  page,
}) => {
  const { id, me } = await openFinished(page, OPTIONS);
  const { requests, stop } = answerFollowRequests(me);
  stopTakbot = stop;
  await openFollowForm(page);
  await choose(page, select(page, "Size"), "6x6");
  await discordForm(page).locator(".q-btn", { hasText: "Player 1" }).click();
  await createButton(page).click();

  await expect.poll(() => currentId(page), { timeout: TIMEOUT }).not.toBe(id);
  await expect(newGameDialog(page)).toBeHidden();
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    type: "newGame",
    gameId: id,
    discordId: me,
  });
  expect(requests[0].payload).toEqual({
    opponentId: "1",
    color: "white",
    size: 6,
    komi: 2.5,
    opening: "no-swap",
    caps: 0,
    flats1: 25,
    flats2: 20,
    inactiveInterval: 864e5,
    scratchboard: false,
    showRoads: true,
    flatCounts: false,
    stackCounts: true,
  });
  await expect
    .poll(
      () => page.evaluate(() => window.app.$store.getters["online/discordUrl"]),
      { timeout: TIMEOUT }
    )
    .toBe("https://discord.com/channels/1/2");
  expect(new URL(page.url()).search).not.toContain("after");
  // I'm being taken to it, so nothing else says that it has started
  await page.waitForTimeout(1000);
  await expect(page.locator(".q-notification")).toHaveCount(0);
});

test("counts that were the same for both players are shown as one, and can be changed", async ({
  page,
}) => {
  const { id } = await openFinished(page, {
    tags: { caps1: 2, caps2: 2, flats1: 25, flats2: 25 },
  });
  await openFollowForm(page);
  await newGameDialog(page).locator(".q-card__actions .q-btn").first().click();
  for (const [name, count] of [
    ["caps", "2"],
    ["flats", "25"],
  ]) {
    await expect(field(page, name)).toBeVisible();
    await expect(field(page, name)).toHaveValue(count);
  }
  await field(page, "caps").fill("1");
  await createButton(page).click();
  await expectRequestCount(id, 1);
  const [{ payload }] = await requestsFor(id);
  expect(payload).toMatchObject({ caps: 1, flats: 25 });
  for (const key of ["caps1", "caps2", "flats1", "flats2"]) {
    expect(payload).not.toHaveProperty(key);
  }
});

for (const [what, leave] of [
  ["", false],
  [", once another is on the board", true],
]) {
  test(`the notice that a game has ended offers New Game${what}`, async ({
    page,
  }) => {
    const { id } = await openAsPlayer(page);
    await endGame(page, id);
    await expect(rematchNotice(page)).toBeVisible({ timeout: TIMEOUT });
    if (leave) {
      const other = takbotGameID();
      await seedTakbotGame(other);
      await openOther(page, other);
    }
    await rematchNotice(page)
      .getByRole("button", { name: "Create Game" })
      .click();
    await expect(discordForm(page).locator(".same-thread")).toBeVisible({
      timeout: TIMEOUT,
    });
    await expect(opponentInput(page)).not.toBeEditable();
    expect(new URL(page.url()).searchParams.get("after")).toBe(id);
    expect(await currentId(page)).toBe(id);
    await createButton(page).click();
    await expectRequestCount(id, 1);
    expect((await requestsFor(id))[0].type).toBe("newGame");
  });
}

test("the notice's New Game shows the form though the Discord list is open over another game", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await endGame(page, id);
  await expect(rematchNotice(page)).toBeVisible({ timeout: TIMEOUT });
  const other = takbotGameID();
  await seedTakbotGame(other);
  await openOther(page, other);
  await go(page, "/add/online/discord/recent");
  await expect(newGameDialog(page).locator(".game-table")).toBeVisible();

  await rematchNotice(page)
    .getByRole("button", { name: "Create Game" })
    .click();
  await expect(discordForm(page).locator(".same-thread")).toBeVisible({
    timeout: TIMEOUT,
  });
  await expect(opponentInput(page)).not.toBeEditable();
  expect(new URL(page.url()).searchParams.get("after")).toBe(id);
  expect(await currentId(page)).toBe(id);
});

test("another game opened while the notice's one loads leaves no form for Anyone", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await endGame(page, id);
  await expect(rematchNotice(page)).toBeVisible({ timeout: TIMEOUT });
  const other = takbotGameID();
  await seedTakbotGame(other);
  await openOther(page, other);

  // What's read from the database is held back
  let release;
  const released = new Promise((resolve) => (release = resolve));
  let held = 0;
  await page.route(
    "**/google.firestore.v1.Firestore/Listen/**",
    async (route) => {
      held++;
      await released;
      await route.continue().catch(() => {});
    }
  );
  await rematchNotice(page)
    .getByRole("button", { name: "Create Game" })
    .click();
  await expect.poll(() => held, { timeout: TIMEOUT }).toBeGreaterThan(0);
  expect(await currentId(page)).toBe(other);
  // The local game the app started with, picked as the game list does
  // (without waiting for it: what's behind it is held too)
  await page.evaluate(() => {
    const { state, dispatch } = window.app.$store;
    const index = state.game.list.findIndex((game) => !game.config?.isOnline);
    dispatch("game/SELECT_GAME", { index });
  });
  await page.waitForFunction(() => !window.app.$store.state.game.config?.id);
  release();

  await page.waitForTimeout(3000);
  expect(await currentId(page)).toBeUndefined();
  await expect(discordForm(page)).toHaveCount(0);
  await expect(page.locator(".seek-public")).toHaveCount(0);
  expect(new URL(page.url()).pathname).not.toContain("/new");
});

test("the notice that a game has ended fits a phone", async ({ page }) => {
  const { id } = await openAsPlayer(page);
  await page.setViewportSize({ width: 320, height: 700 });
  await endGame(page, id);
  await expect(rematchNotice(page)).toBeVisible({ timeout: TIMEOUT });
  await page.waitForTimeout(600);
  await page.screenshot({ path: test.info().outputPath("notice.png") });
  for (const button of await rematchNotice(page).locator(".q-btn").all()) {
    const box = await button.boundingBox();
    const message = JSON.stringify(box);
    expect(box.height, message).toBeGreaterThanOrEqual(44);
    expect(box.width, message).toBeGreaterThanOrEqual(44);
    expect(box.x, message).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, message).toBeLessThanOrEqual(320);
  }
});

test("a game I played against myself is followed by another", async ({
  page,
}) => {
  const { id, me } = await openFinished(page, {
    ids: (me) => [me, me],
    players: ["Myself", "Myself"],
  });
  await openFollowForm(page);
  await expect(opponentInput(page)).toHaveValue("Myself");
  await createButton(page).click();
  await expectRequestCount(id, 1);
  expect((await requestsFor(id))[0].payload.opponentId).toBe(me);
});

test("after a reload the form still follows the game", async ({ page }) => {
  const { id } = await openFinished(page, OPTIONS);
  await openFollowForm(page);
  await page.reload();
  await expect(opponentInput(page)).toHaveValue("Rival", { timeout: 30000 });
  await expect(field(page, "caps")).toHaveValue("0");
  await createButton(page).click();
  await expectRequestCount(id, 1);
});

test("after a reload nothing can be asked until the game has arrived", async ({
  page,
}) => {
  const { id } = await openFinished(page);
  await openFollowForm(page);
  // What's read from the database is held back
  let release;
  const released = new Promise((resolve) => (release = resolve));
  await page.route(
    "**/google.firestore.v1.Firestore/Listen/**",
    async (route) => {
      await released;
      await route.continue().catch(() => {});
    }
  );
  await page.reload();
  await expect(discordForm(page).locator(".discord-opponent")).toBeVisible({
    timeout: 30000,
  });
  const create = newGameDialog(page).locator(".q-card__actions .q-btn").last();
  await expect(create).toBeDisabled();
  await create.click({ force: true });
  await page.waitForTimeout(1500);
  await expect(create).toBeDisabled();
  expect(await myRequests(page)).toEqual([]);

  release();
  await expect(opponentInput(page)).toHaveValue("Rival", { timeout: 30000 });
  await expect(createButton(page)).toBeEnabled();
  await createButton(page).click();
  await expectRequestCount(id, 1);
});

for (const [what, options] of [
  ["that isn't takBot's", { source: "ptn.ninja" }],
  ["I didn't play", { ids: () => ["1", "2"] }],
  ["that isn't finished", { hasEnded: false, result: "" }],
  ["whose thread is gone", { discord: { ...THREAD, exists: false } }],
]) {
  test(`an \`after\` naming a game ${what} is ignored`, async ({ page }) => {
    const me = unique();
    await signInAccount(page);
    await connectDiscord(page, me);
    const { ids, ...rest } = { ids: () => ["1", me], ...options };
    const id = takbotGameID();
    await seedTakbotGame(id, {
      ...ENDED,
      plies: PLIES,
      discord: THREAD,
      ...rest,
      config: { discordIds: ids() },
    });
    await page.goto(`/g/${id}`);
    await page.waitForFunction(
      (id) =>
        window.app?.$store?.state.online?.currentGame?.game &&
        window.app.$store.state.game.config.id === id,
      id,
      { timeout: 30000 }
    );
    await go(page, `/add/online/discord/new?after=${id}`);
    await expectPlainForm(page);
    await createButton(page).click();
    await expect.poll(async () => (await myRequests(page)).length).toBe(1);
    const [request] = await myRequests(page);
    expect(request.gameId).toBe(null);
    expect(request.payload).not.toHaveProperty("opponentId");
  });
}

test("an `after` naming nothing that's open is ignored", async ({ page }) => {
  // Mine and finished, but not the game on the board
  const { id, me } = await openFinished(page);
  const other = takbotGameID();
  await seedTakbotGame(other, { config: { discordIds: ["1", me] } });
  await openOther(page, other);
  for (const query of [
    `after=${id}`,
    "after=__proto__",
    "after=",
    "after",
    `after=${id}&after=${other}`,
  ]) {
    await go(page, `/add/online/discord/new?${query}`);
    await expectPlainForm(page);
    await expect(createButton(page)).toBeEnabled();
  }
  await createButton(page).click();
  await expect.poll(async () => (await myRequests(page)).length).toBe(1);
  expect((await myRequests(page))[0].gameId).toBe(null);
});

test("the form keeps to its game when another is opened meanwhile", async ({
  page,
}) => {
  const { id } = await openFinished(page);
  await openFollowForm(page);
  const other = takbotGameID();
  await seedTakbotGame(other);
  await openOther(page, other);
  await expect(opponentInput(page)).toHaveValue("Rival");
  await createButton(page).click();
  await expectRequestCount(id, 1);
});

test("takBot's refusals of a game in the same thread are worded", async ({
  page,
}) => {
  const { id } = await openFinished(page);
  await openFollowForm(page);
  let reason;
  stopTakbot = answerRequests((request) =>
    request.gameId === id ? { status: "rejected", reason } : null
  );
  for (const [given, shown] of [
    [
      "There's a game in progress!",
      "There's already a game under way in that thread.",
    ],
    [
      "I wasn't able to create a new channel.",
      "TakBot couldn't make a thread for the game. Try again later.",
    ],
    ["Something went wrong.", "Something went wrong in TakBot."],
    ["Invalid komi.", "TakBot can't start a game with that komi."],
    ["Game unavailable", "That game is unavailable."],
  ]) {
    reason = given;
    await createButton(page).click();
    await expect(notification(page)).toContainText(shown, {
      timeout: TIMEOUT,
    });
    await notification(page).locator(".q-btn").click();
    await expect(notification(page)).toHaveCount(0);
    await expect(opponentInput(page)).toHaveValue("Rival");
  }
});

for (const width of [320, 1280]) {
  test(`New Game and its form fit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await openFinished(page, {
      ...OPTIONS,
      players: ["A_player_with_quite_a_long_name_", "Myself"],
    });
    if (width < 600) {
      // (the drawer with Share in it is closed)
      await page.evaluate(() =>
        window.app.$store.dispatch("ui/SET_UI", ["showPTN", true])
      );
      await page.waitForTimeout(600);
    }
    await openShareMenu(page);
    for (const item of [rematchItem(page), newGameItem(page)]) {
      const box = await item.boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    await page.screenshot({ path: test.info().outputPath("menu.png") });
    await newGameItem(page).click();
    await expect(discordForm(page).locator(".same-thread")).toBeVisible();
    await page.waitForTimeout(600);
    await page.screenshot({ path: test.info().outputPath("form.png") });
    expect(
      await newGameDialog(page)
        .locator(".dialog-content")
        .evaluate((el) => el.scrollWidth - el.clientWidth)
    ).toBeLessThanOrEqual(0);
  });
}

//#endregion
//#region Discord avatars

const accountAvatar = (page) =>
  page.locator(".q-dialog .player-avatar img").first();

const isIdenticon = (img) => expect(img).toHaveAttribute("src", /^data:/);

/** A Discord picture is a circle, and an identicon a square, rounded a little */
const expectShape = (img, shape) =>
  expect(img).toHaveCSS("border-radius", shape === "circle" ? "50%" : "4px");

/** The main menu's Account item, the menu opened */
async function openMenuAccount(page) {
  await page
    .locator(".q-header .q-btn:has(.mdi-dots-vertical)")
    .first()
    .click();
  const item = page.locator(".q-menu .q-item", { hasText: "Account" });
  await expect(item).toBeVisible();
  return item;
}

async function openAccount(page, profile, serve) {
  const id = unique();
  if (profile) {
    await seedProfile(id, { name: `Me ${id}`, avatar: avatarURL(id) });
  }
  await serveAvatars(page, serve);
  await signInAccount(page);
  await connectDiscord(page, id);
  await go(page, "/account");
  return id;
}

test("a connected account shows its Discord avatar", async ({ page }) => {
  const id = await openAccount(page, true);
  await expect(accountAvatar(page)).toHaveAttribute("src", avatarURL(id));
  await expect
    .poll(() => accountAvatar(page).evaluate((el) => el.naturalWidth))
    .toBe(1);
  await expectShape(accountAvatar(page), "circle");
});

test("an account without an avatar keeps the identicon", async ({ page }) => {
  await openAccount(page, false);
  await isIdenticon(accountAvatar(page));
  await expectShape(accountAvatar(page), "square");
});

test("an avatar that fails to load falls back to the identicon", async ({
  page,
}) => {
  const failed = page.waitForEvent("requestfailed", (request) =>
    request.url().startsWith("https://cdn.discordapp.com/")
  );
  await openAccount(page, true, { fail: true });
  await failed;
  await isIdenticon(accountAvatar(page));
  await expectShape(accountAvatar(page), "square");
});

test("the main menu shows my Discord avatar, without Account opened", async ({
  page,
}) => {
  const id = unique();
  await seedProfile(id, { name: `Me ${id}`, avatar: avatarURL(id) });
  await serveAvatars(page);
  await openApp(page);
  let item = await openMenuAccount(page);
  await expect(item.locator(".q-icon")).toHaveCount(1);
  await expect(item.locator("img")).toHaveCount(0);

  await signInAccount(page);
  await connectDiscord(page, id);
  item = await openMenuAccount(page);
  const img = item.locator(".player-avatar img");
  await expect(img).toHaveAttribute("src", avatarURL(id), { timeout: TIMEOUT });
  await expectShape(img, "circle");
  await expect(item.locator(".q-icon")).toHaveCount(0);
  const box = await item.locator(".player-avatar").boundingBox();
  expect([box.width, box.height]).toEqual([24, 24]);
});

for (const [what, fail] of [
  ["until my Discord avatar loads", false],
  ["when my Discord avatar fails to load", true],
]) {
  test(`the main menu keeps the Account icon ${what}`, async ({ page }) => {
    const id = unique();
    await seedProfile(id, { name: `Me ${id}`, avatar: avatarURL(id) });
    // The picture is asked for, and comes when it's let
    let answer;
    const answered = new Promise((resolve) => (answer = resolve));
    let isAsked = false;
    await page.route("https://cdn.discordapp.com/**", async (route) => {
      isAsked = true;
      await answered;
      await (fail
        ? route.fulfill({ status: 404 })
        : route.fulfill({
            contentType: "image/png",
            headers: { "access-control-allow-origin": "*" },
            body: PNG,
          }));
    });
    await signInAccount(page);
    await connectDiscord(page, id);
    const item = await openMenuAccount(page);
    const icon = item.locator(".q-icon");
    const img = item.locator("img");
    await expect.poll(() => isAsked, { timeout: TIMEOUT }).toBe(true);
    await expect(icon).toHaveCount(1);
    await expect(img).toHaveCount(0);

    answer();
    if (fail) {
      await page.waitForTimeout(1000);
      await expect(icon).toHaveCount(1);
      await expect(img).toHaveCount(0);
    } else {
      await expect(img).toHaveAttribute("src", avatarURL(id));
      await expect(icon).toHaveCount(0);
    }
  });
}

test("the main menu keeps the Account icon without a Discord avatar", async ({
  page,
}) => {
  await openAccount(page, false);
  await isIdenticon(accountAvatar(page));
  await go(page, "/");
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  const item = await openMenuAccount(page);
  await expect(item.locator(".q-icon")).toHaveCount(1);
  await expect(item.locator("img")).toHaveCount(0);
});

test("a Discord game shows each player's avatar, or identicon", async ({
  page,
}) => {
  const me = unique();
  const them = unique();
  await seedProfile(them, { name: `Them ${them}`, avatar: avatarURL(them) });
  await serveAvatars(page);
  await signInAccount(page);
  await connectDiscord(page, me);
  await openGame(page, [them, me]);
  await go(page, "/info");

  const player = (name) =>
    page.locator(".q-dialog .q-item", { hasText: name }).locator("img");
  await expect(player("Player 1")).toHaveAttribute("src", avatarURL(them));
  await isIdenticon(player("Player 2"));
});

//#endregion

// A move the player holds back, or plays past

const NOTHING_ASKED = 1500;

/** The board's plies are dimmed until they're sent */
const unsent = (page, ply) =>
  page.locator(`.ptn.ply.unsent[data-ply-text="${ply}"]`);

const sendMode = (page) =>
  page.evaluate(() => window.app.$store.state.ui.onlineSendMode);

const sendAutomatically = (page) =>
  page.evaluate(() =>
    window.app.$store.dispatch("ui/SET_UI", ["onlineSendMode", "auto"])
  );

/** Nothing has been asked of takBot, however long it's left */
const expectNothingAsked = async (page, id) => {
  await page.waitForTimeout(NOTHING_ASKED);
  expect(await requestsFor(id)).toEqual([]);
};

const insertPly = (page, ply) =>
  page.evaluate(
    (ply) => window.app.$store.dispatch("game/INSERT_PLY", ply),
    ply
  );

test("a game open in two tabs stays in step when a move arrives", async ({
  page,
  context,
}) => {
  const { id } = await openAsPlayer(page);
  const tab2 = await context.newPage();
  await tab2.goto(`/g/${id}`);
  await expectLocalPlies(tab2, PLIES);

  takbot(id, {
    status: "done",
    apply: () => setTakbotPlies(id, [...PLIES, "d4"], { tps: AFTER_D4 }),
  });
  await clickSquare(page, "d4");
  for (const tab of [page, tab2]) {
    await expectLocalPlies(tab, [...PLIES, "d4"]);
    await expect
      .poll(() => sendState(tab), { timeout: TIMEOUT })
      .toEqual({ synced: 4, isSending: false, unsent: false });
  }
});

test("a move held across a reload isn't sent by Auto-send", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await sendManually(page);
  await clickSquare(page, "d4");
  await expectLocalPlies(page, [...PLIES, "d4"]);

  // Switching Auto-send on leaves it waiting for Send
  await sendAutomatically(page);
  await expectNothingAsked(page, id);
  await expect(submitButton(page)).toHaveClass(/can-send/);

  // So does a reload
  await page.reload();
  await expectLocalPlies(page, [...PLIES, "d4"]);
  await expect(submitButton(page)).toHaveClass(/can-send/, {
    timeout: TIMEOUT,
  });
  expect(await sendMode(page)).toBe("auto");
  await expectNothingAsked(page, id);

  await submitButton(page).click();
  await expectRequestCount(id, 1);
  expect((await requestsFor(id))[0].payload).toEqual({
    ply: "d4",
    plyIndex: 3,
  });
});

test("a failed status doesn't carry over to a different move", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await sendManually(page);
  await setTimeoutTo(page, 3000);
  await clickSquare(page, "d4");
  await submitButton(page).click();
  await expect(failedMark(page)).toBeVisible({ timeout: TIMEOUT });

  await control(page, "undo").click();
  await expectLocalPlies(page, PLIES);
  await clickSquare(page, "b2");
  await expectLocalPlies(page, [...PLIES, "b2"]);
  await expect(page.locator(".send-failed")).toHaveCount(0);
  await expect(submitButton(page)).toHaveClass(/can-send/);
  await expectNothingAsked(page, id);
});

test("cycling the stone type of a held move in Auto-send doesn't send it", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await sendManually(page);
  await clickSquare(page, "d4");
  await sendAutomatically(page);

  for (const ply of ["Sd4", "Cd4"]) {
    await clickSquare(page, "d4");
    await expectLocalPlies(page, [...PLIES, ply]);
  }
  await expectNothingAsked(page, id);
  await expect(submitButton(page)).toHaveClass(/can-send/);

  await submitButton(page).click();
  await expectRequestCount(id, 1);
  expect((await requestsFor(id))[0].payload).toEqual({
    ply: "Cd4",
    plyIndex: 3,
  });
});

test("plies inserted outside the board are gated and auto-sent", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  const requests = takbot(id, {
    status: "done",
    apply: () => setTakbotPlies(id, [...PLIES, "d4"], { tps: AFTER_D4 }),
  });
  await insertPly(page, "d4");
  await expect
    .poll(() => sendState(page), { timeout: TIMEOUT })
    .toEqual({ synced: 4, isSending: false, unsent: false });
  expect(requests).toHaveLength(1);
  expect(requests[0].payload).toEqual({ ply: "d4", plyIndex: 3 });

  // It's the opponent's turn
  await insertPly(page, "b2");
  await page.evaluate(() =>
    window.app.$store.dispatch("game/INSERT_PLIES", { plies: ["b2", "b4"] })
  );
  await expectLocalPlies(page, [...PLIES, "d4"]);

  await setTakbotPlies(id, [...PLIES, "d4", "b2"], { tps: AFTER_B2 });
  await expectLocalPlies(page, [...PLIES, "d4", "b2"]);
  // Away from the end of the server's main line
  await page.evaluate(() => window.app.$store.dispatch("game/FIRST"));
  await insertPly(page, "c2");
  await page.waitForTimeout(500);
  await expectLocalPlies(page, [...PLIES, "d4", "b2"]);
  expect(requests).toHaveLength(1);
});

// After AFTER_D4, White's b4
const AFTER_B4 = "x4,1/x,1,x,2,x/x2,1,x2/x5/2,x4 2 3";

test("with a scratchboard, plies past the next move stay unsent", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page, { scratchboard: true });
  const requests = takbot(id, {
    status: "done",
    apply: () => setTakbotPlies(id, [...PLIES, "d4"], { tps: AFTER_D4 }),
  });
  await clickSquare(page, "d4");
  await expect
    .poll(() => sendState(page), { timeout: TIMEOUT })
    .toEqual({ synced: 4, isSending: false, unsent: false });

  // The opponent's reply and my answer to it, explored
  await clickSquare(page, "b4");
  await clickSquare(page, "b2");
  await expectLocalPlies(page, [...PLIES, "d4", "b4", "b2"]);
  await expect(unsent(page, "b4").first()).toBeVisible();
  await expect(unsent(page, "b2").first()).toBeVisible();
  await page.waitForTimeout(NOTHING_ASKED);
  expect(requests).toHaveLength(1);

  // The opponent plays the guessed reply, so my answer is my next move. I
  // didn't just make it, so Auto-send holds it for Send
  stopTakbot();
  await setTakbotPlies(id, [...PLIES, "d4", "b4"], { tps: AFTER_B4 });
  await expectLocalPlies(page, [...PLIES, "d4", "b4", "b2"]);
  await expect(submitButton(page)).toHaveClass(/can-send/, {
    timeout: TIMEOUT,
  });
  await expectNothingAsked(page, id);
  expect(await sendMode(page)).toBe("auto");

  await submitButton(page).click();
  await expectRequestCount(id, 1);
  expect((await requestsFor(id))[0].payload).toEqual({
    ply: "b2",
    plyIndex: 5,
  });
});

test("Send switches Auto-send when no move is waiting, as a right-click always does", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  const button = submitButton(page);
  expect(await sendMode(page)).toBe("auto");

  await button.click();
  expect(await sendMode(page)).toBe("submit");
  await expect(button).not.toHaveClass(/auto-send-mode/);
  await expect(
    page.locator(".q-notification", { hasText: "Auto-send: Off" })
  ).toBeVisible();

  await button.click({ button: "right" });
  expect(await sendMode(page)).toBe("auto");
  await expect(button).toHaveClass(/auto-send-mode/);
  await expect(page.locator(".q-menu")).toHaveCount(0);

  // With a move waiting, a right-click still switches, and sends nothing
  await button.click();
  await clickSquare(page, "d4");
  await expect(button).toHaveClass(/can-send/);
  await button.click({ button: "right" });
  expect(await sendMode(page)).toBe("auto");
  await expect(unsent(page, "d4")).not.toHaveCount(0);
  await expectNothingAsked(page, id);
});

test("an undo in Discord removes my unsent move on top of it", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await sendManually(page);
  await clickSquare(page, "d4");
  await expectLocalPlies(page, [...PLIES, "d4"]);

  // The opponent's c3 is taken back
  await setTakbotPlies(id, PLIES.slice(0, 2), {
    tps: "x4,1/x5/x5/x5/2,x4 1 2",
  });
  await expectLocalPlies(page, PLIES.slice(0, 2));
  await expect
    .poll(() => sendState(page))
    .toEqual({ synced: 2, isSending: false, unsent: false });
  await expect(notification(page)).toHaveCount(0);
  await expectNothingAsked(page, id);
});

test("trimming my branches takes my held move too, and undone, it still sends", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page, { scratchboard: true });
  await sendManually(page);
  await clickSquare(page, "d4");
  await expectLocalPlies(page, [...PLIES, "d4"]);

  // A line of my own in place of the last two moves
  await page.evaluate(() =>
    window.app.$store.dispatch("game/PREV", { half: false, times: 2 })
  );
  await insertPly(page, "b2");
  await expectLocalPlies(page, [...PLIES, "d4", "~b2"]);

  // Not while a move is on its way
  await page.evaluate(() => {
    const { commit, getters, state } = window.app.$store;
    const ply = state.game.ptn.allPlies.find(({ text }) => text === "d4");
    window.setStatus = (status) =>
      commit("online/SET_SEND_STATUS", {
        plyIndex: getters["online/syncedPlyCount"],
        plyID: ply.id,
        text: ply.text,
        status,
      });
    window.setStatus("sending");
  });
  await page.evaluate(() => window.app.$store.dispatch("game/TRIM_BRANCHES"));
  await expectLocalPlies(page, [...PLIES, "d4", "~b2"]);
  await page.evaluate(() => window.setStatus());

  // Only the moves really played are left
  const heldPly = () =>
    page.evaluate(() => window.app.$store.getters["online/heldPly"]?.text);
  await page.evaluate(() => window.app.$store.dispatch("game/TRIM_BRANCHES"));
  await expectLocalPlies(page, PLIES);
  expect(await heldPly()).toBeUndefined();

  await page.evaluate(() => window.app.$store.dispatch("game/UNDO"));
  await expectLocalPlies(page, [...PLIES, "d4", "~b2"]);
  await page.evaluate(() => {
    const { dispatch, state } = window.app.$store;
    const { id } = state.game.ptn.allPlies.find(({ text }) => text === "d4");
    return dispatch("game/GO_TO_PLY", { plyID: id, isDone: true });
  });
  expect(await heldPly()).toBe("d4");

  await submitButton(page).click();
  await expectRequestCount(id, 1);
  expect((await requestsFor(id))[0].payload).toEqual({
    ply: "d4",
    plyIndex: 3,
  });
});

test("a move completed after trimming is sent by itself", async ({ page }) => {
  const { id } = await openAsPlayer(page, { scratchboard: true });
  const requests = takbot(id, {
    status: "done",
    apply: () => setTakbotPlies(id, [...PLIES, "d4"], { tps: AFTER_D4 }),
  });
  expect(await sendMode(page)).toBe("auto");
  await page.evaluate(() =>
    window.app.$store.dispatch("game/PREV", { half: false, times: 2 })
  );
  await insertPly(page, "b2");
  await expectLocalPlies(page, [...PLIES, "~b2"]);
  await page.evaluate(() => window.app.$store.dispatch("game/TRIM_BRANCHES"));
  await expectLocalPlies(page, PLIES);
  expect(requests).toHaveLength(0);

  await clickSquare(page, "d4");
  await expect
    .poll(() => sendState(page), { timeout: TIMEOUT })
    .toEqual({ synced: 4, isSending: false, unsent: false });
  expect(requests).toHaveLength(1);
  expect(requests[0].payload).toEqual({ ply: "d4", plyIndex: 3 });
});

test("once my game ends, I can explore it as both players", async ({
  page,
}) => {
  const { id } = await openAsPlayer(page);
  await endGame(page, id);
  await page.evaluate(() => window.app.$store.dispatch("game/FIRST"));
  await clickSquare(page, "b2");
  await clickSquare(page, "b4");

  const branches = () =>
    page.evaluate(() =>
      window.app.$game.plies
        .filter((ply) => ply && ply.branch)
        .map((ply) => [ply.text, ply.player])
    );
  await expect.poll(branches).toEqual([
    ["b2", 1],
    ["b4", 2],
  ]);
  await expectNothingAsked(page, id);
});
