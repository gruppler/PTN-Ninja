// @ts-check
// A mirrored game that's ended in Discord before it's over (/end, or its thread
// deleted): its document goes away, and what's left here is a local game
const { test, expect } = require("@playwright/test");
const {
  FIRESTORE,
  deleteTakbotGame,
  seedTakbotGame,
  setTakbotPlies,
  signInAsGuest,
  takbotGameID,
} = require("./helpers");

test.describe.configure({ timeout: 90000 });

const TIMEOUT = 15000;
const PLIES = ["a1", "e5", "c3"];
const NOTICE = "This game was ended in Discord";

const dispatch = (page, action, payload) =>
  page.evaluate(
    async ([action, payload]) => {
      await window.app.$store.dispatch(action, payload);
    },
    [action, payload]
  );

const waitForGame = (page, id) =>
  page.waitForFunction(
    (id) => {
      const store = window.app && window.app.$store;
      const current = store && store.state.online?.currentGame;
      return (
        current &&
        current.id === id &&
        current.game &&
        store.state.game.config.id === id
      );
    },
    id,
    { timeout: 30000 }
  );

/** Every ply of the game, those in branches marked */
const plies = (page) =>
  page.evaluate(() =>
    window.app.$game.plies
      .filter((ply) => ply && ply.text !== "--")
      .map((ply) => (ply.branch ? "~" : "") + ply.text)
  );

const expectPlies = (page, expected) =>
  expect.poll(() => plies(page), { timeout: TIMEOUT }).toEqual(expected);

/** The stored games, without what differs from one save to the next */
const stored = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open("games");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const request = open.result
            .transaction("games")
            .objectStore("games")
            .getAll();
          request.onsuccess = () => {
            open.result.close();
            resolve(
              request.result.map(({ key, name, config }) => ({
                key,
                name,
                isOnline: Boolean(config && config.isOnline),
              }))
            );
          };
        };
      })
  );

const current = (page) =>
  page.evaluate(() => {
    const { getters, state } = window.app.$store;
    return {
      name: state.game.name,
      id: state.game.config.id,
      isOnline: Boolean(state.game.config.isOnline),
      isMirrored: Boolean(getters["online/isMirrored"]),
      isLocked: Boolean(getters["online/isLocked"]),
      listed: state.game.list.map(({ config }) => (config || {}).id || null),
    };
  });

/** Count every notice shown from now on, across reloads */
async function countNotices(page) {
  const notices = [];
  await page.exposeFunction("onNotice", (text) => notices.push(text));
  await page.addInitScript(() => {
    new MutationObserver((mutations) =>
      mutations.forEach(({ addedNodes }) =>
        addedNodes.forEach((node) => {
          if (node.nodeType !== 1) return;
          const found = node.matches(".q-notification")
            ? [node]
            : node.querySelectorAll(".q-notification");
          found.forEach((el) => window.onNotice(el.textContent));
        })
      )
    ).observe(document, { childList: true, subtree: true });
  });
  return () => notices.filter((text) => text.includes(NOTICE)).length;
}

async function openTakbotGame(page, id) {
  await page.goto(`/g/${id}`);
  await waitForGame(page, id);
}

/** Wait for the app to have loaded with a game open, online or not */
const waitForApp = (page) =>
  page.waitForFunction(
    () => {
      const store = window.app && window.app.$store;
      return store && store.state.online?.user && store.state.game.name;
    },
    null,
    { timeout: 30000 }
  );

/** The current game is a local one that can be played, analysed and saved */
async function expectLocal(page, id, name) {
  await expect
    .poll(async () => (await current(page)).isOnline, { timeout: TIMEOUT })
    .toBe(false);
  const game = await current(page);
  expect(game).toMatchObject({ name, isMirrored: false, isLocked: false });
  expect(game.id).toBeUndefined();
  expect(game.listed).not.toContain(id);
  // Its record took the place of the online one's
  await expect
    .poll(async () =>
      (
        await stored(page)
      ).filter((record) => record.key === id || record.name === name)
    )
    .toEqual([{ key: name, name, isOnline: false }]);
  expect(
    await page.evaluate(() =>
      Boolean(window.app.$store.getters["game/hidesAnalysis"])
    )
  ).toBe(false);
  await expect(page.locator('[data-test="engines"]')).toHaveCount(1);
}

for (const scratchboard of [true, false]) {
  test(`a watched game ended in Discord becomes a local one${
    scratchboard ? "" : ", unlocked"
  }`, async ({ page }) => {
    const notices = await countNotices(page);
    const id = takbotGameID();
    await seedTakbotGame(id, {
      plies: ["a1", { ply: "e5", comments: ["good luck"] }, "c3"],
      config: { scratchboard },
    });
    await signInAsGuest(page);
    await openTakbotGame(page, id);
    await expectPlies(page, PLIES);
    const { name, isLocked } = await current(page);
    expect(isLocked).toBe(!scratchboard);

    await deleteTakbotGame(id);
    await expect(
      page.locator(".q-notification", { hasText: NOTICE })
    ).toHaveCount(1, { timeout: TIMEOUT });
    await expectLocal(page, id, name);
    await expectPlies(page, PLIES);

    // The board accepts a move, and the old ones are no one else's
    await page.waitForTimeout(500);
    await page
      .locator('.board-container .square[data-coord="d4"]')
      .click({ timeout: TIMEOUT });
    await expectPlies(page, [...PLIES, "d4"]);
    await dispatch(page, "game/DELETE_PLY", 2);
    await expectPlies(page, PLIES.slice(0, 2));
    await dispatch(page, "game/UNDO");
    await expectPlies(page, [...PLIES, "d4"]);

    await page.waitForTimeout(500);
    await page.goto("/");
    await waitForApp(page);
    await expectLocal(page, id, name);
    await expectPlies(page, [...PLIES, "d4"]);
    expect(
      await page.evaluate(() =>
        Object.values(window.app.$store.state.game.comments.notes)
          .flat()
          .map(({ message }) => message)
      )
    ).toEqual(["*good luck"]);
    await page.waitForTimeout(2000);
    expect(notices()).toBe(1);
  });
}

test("a background game ended in Discord becomes local when it's opened", async ({
  page,
}) => {
  const notices = await countNotices(page);
  const id = takbotGameID();
  const other = takbotGameID();
  await seedTakbotGame(id, { plies: PLIES });
  await seedTakbotGame(other, { plies: ["b1", "b5"] });
  await signInAsGuest(page);
  await openTakbotGame(page, id);
  await expectPlies(page, PLIES);
  const { name } = await current(page);
  await openTakbotGame(page, other);
  await expectPlies(page, ["b1", "b5"]);

  await deleteTakbotGame(id);
  await page.waitForTimeout(2500);
  expect(notices()).toBe(0);
  const { id: currentID, listed } = await current(page);
  expect(currentID).toBe(other);
  expect(listed).toContain(id);

  await dispatch(page, "game/SELECT_GAME", { index: listed.indexOf(id) });
  await expectLocal(page, id, name);
  await expectPlies(page, PLIES);
  await expect.poll(notices).toBe(1);

  // The other one still follows Discord, and going back and forth says no more
  await dispatch(page, "game/SELECT_GAME", { index: 1 });
  await waitForGame(page, other);
  await setTakbotPlies(other, ["b1", "b5", "b2"]);
  await expectPlies(page, ["b1", "b5", "b2"]);
  await dispatch(page, "game/SELECT_GAME", { index: 1 });
  await expectPlies(page, PLIES);
  await page.waitForTimeout(1500);
  expect(notices()).toBe(1);
});

test("a game ended while Firestore can't be reached stays as it is until it can", async ({
  page,
}) => {
  const notices = await countNotices(page);
  const id = takbotGameID();
  await seedTakbotGame(id, { plies: PLIES });
  await signInAsGuest(page);
  await openTakbotGame(page, id);
  await expectPlies(page, PLIES);
  const { name } = await current(page);
  await page.waitForTimeout(500);

  await page.route(`${FIRESTORE}/**`, (route) => route.abort());
  await page.goto("/");
  await waitForApp(page);
  // After 10 s Firestore takes itself to be offline, and says that a document
  // it doesn't have doesn't exist
  await page.waitForTimeout(14000);
  expect(await current(page)).toMatchObject({
    name,
    id,
    isOnline: true,
    isMirrored: true,
  });
  await expectPlies(page, PLIES);
  expect(notices()).toBe(0);

  // Back online, the server says so itself
  await deleteTakbotGame(id);
  await page.unroute(`${FIRESTORE}/**`);
  await expect.poll(notices, { timeout: 40000 }).toBe(1);
  await expectLocal(page, id, name);
  await expectPlies(page, PLIES);
});

test("a finished game stays as it is", async ({ page }) => {
  const notices = await countNotices(page);
  const id = takbotGameID();
  await seedTakbotGame(id, { plies: PLIES });
  await signInAsGuest(page);
  await openTakbotGame(page, id);
  await setTakbotPlies(id, PLIES, { hasEnded: true, result: "R-0" });
  await expect
    .poll(() =>
      page.evaluate(() => window.app.$store.state.game.config.hasEnded)
    )
    .toBe(true);
  // Its document going away afterwards changes nothing either
  await deleteTakbotGame(id);
  await page.waitForTimeout(1500);
  expect(await current(page)).toMatchObject({ id, isMirrored: true });
  expect(notices()).toBe(0);
});
