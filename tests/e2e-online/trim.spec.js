// @ts-check
// Trimming the viewer's own branches from an online game that's still being
// played, which leaves the server's main line as it is
const { test, expect } = require("@playwright/test");
const {
  createAccount,
  seedTakbotGame,
  setTakbotPlies,
  signIn,
  signInAsGuest,
  takbotGameID,
} = require("./helpers");

test.describe.configure({ timeout: 90000 });

const TIMEOUT = 15000;

let counter = 0;
const uniqueName = (prefix) =>
  `${prefix}${Date.now().toString(36)}${counter++}`;

const dispatch = (page, action, payload) =>
  page.evaluate(
    async ([action, payload]) => {
      await window.app.$store.dispatch(action, payload);
    },
    [action, payload]
  );

const getter = (page, name) =>
  page.evaluate((name) => window.app.$store.getters[name], name);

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

/** The main line's notes, by the move they're on */
const notes = (page) =>
  page.evaluate(() => {
    const { comments, ptn } = window.app.$store.state.game;
    return Object.fromEntries(
      Object.entries(comments.notes).map(([id, notes]) => [
        ptn.allPlies[id].text,
        notes.map((note) => note.message),
      ])
    );
  });

const position = (page) =>
  page.evaluate(() => {
    const { ply, plyIsDone } = window.app.$store.state.game.position;
    return { ply: ply.text, branch: ply.branch, plyIsDone };
  });

/** The stored games' keys and PTN */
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
            resolve(request.result.map(({ key, ptn }) => ({ key, ptn })));
          };
        };
      })
  );

const trimButton = (page) =>
  page.locator("#left-drawer .q-btn:has(.mdi-content-cut)").first();

const menuItem = (page, label) =>
  page.locator(".q-menu .q-item", { hasText: label });

/** Trim the branches from the menu, whose other entries are unavailable */
async function trimBranches(page) {
  await trimButton(page).click();
  await expect(menuItem(page, "Trim to Current Ply")).toHaveClass(/disabled/);
  await expect(menuItem(page, "Trim to Current Board")).toHaveClass(/disabled/);
  await menuItem(page, "Trim Branches").click();
  await expect(page.locator(".q-menu")).toHaveCount(0);
}

/** Start a branch in place of the last `times` moves */
async function branchOff(page, times, moves) {
  await dispatch(page, "game/PREV", { half: false, times });
  for (const move of moves) {
    await dispatch(page, "game/INSERT_PLY", move);
  }
}

test("a spectator trims their branches from an ongoing takBot game", async ({
  page,
}) => {
  const id = takbotGameID();
  const server = ["a1", { ply: "e5", comments: ["good luck"] }, "c3", "d4"];
  await seedTakbotGame(id, { plies: server });
  await signInAsGuest(page);
  await page.goto(`/g/${id}`);
  await waitForGame(page, id);
  await expectPlies(page, ["a1", "e5", "c3", "d4"]);

  await branchOff(page, 2, ["b2", "b3"]);
  expect((await plies(page)).filter((ply) => ply[0] === "~")).toHaveLength(2);
  await trimBranches(page);
  await expectPlies(page, ["a1", "e5", "c3", "d4"]);
  // Out of the branch, at the end of the main line
  expect(await position(page)).toEqual({
    ply: "d4",
    branch: "",
    plyIsDone: true,
  });
  expect(await notes(page)).toEqual({ e5: ["*good luck"] });
  await expect(page.locator(".q-notification.bg-negative")).toHaveCount(0);

  // It can be undone and redone
  await dispatch(page, "game/UNDO");
  await expect.poll(async () => (await plies(page)).length).toBe(6);
  await dispatch(page, "game/REDO");
  await expectPlies(page, ["a1", "e5", "c3", "d4"]);

  // What's stored is the same game, without the branch
  await expect
    .poll(async () => {
      const games = (await stored(page)).filter(({ key }) => key === id);
      return games.map(({ ptn }) => /b2/.test(ptn));
    })
    .toEqual([false]);

  // The game goes on: a move, then an undo in Discord
  await setTakbotPlies(id, [...server, { ply: "c4", comments: ["nice"] }]);
  await expectPlies(page, ["a1", "e5", "c3", "d4", "c4"]);
  expect(await notes(page)).toEqual({ e5: ["*good luck"], c4: ["*nice"] });
  await setTakbotPlies(id, server.slice(0, 3));
  await expectPlies(page, ["a1", "e5", "c3"]);

  // And is the same after a reload
  await page.waitForTimeout(500);
  await page.goto("/");
  await waitForGame(page, id);
  await expectPlies(page, ["a1", "e5", "c3"]);
  expect(await notes(page)).toEqual({ e5: ["*good luck"] });
});

test("trimming doesn't cut an online game's main line", async ({ page }) => {
  const id = takbotGameID();
  // No moves on the server yet, so none are protected
  await seedTakbotGame(id, { plies: [] });
  await signInAsGuest(page);
  await page.goto(`/g/${id}`);
  await waitForGame(page, id);
  await dispatch(page, "game/INSERT_PLY", "a1");
  await dispatch(page, "game/INSERT_PLY", "e5");
  await branchOff(page, 1, ["b2"]);
  await expectPlies(page, ["a1", "e5", "~b2"]);

  for (const action of ["TRIM_TO_BOARD", "TRIM_TO_PLY"]) {
    await dispatch(page, `game/${action}`);
  }
  await expectPlies(page, ["a1", "e5", "~b2"]);
  await trimBranches(page);
  await expectPlies(page, ["a1", "e5"]);
});

test("a locked game's Trim menu is unavailable", async ({ page }) => {
  const id = takbotGameID();
  await seedTakbotGame(id, {
    plies: ["a1", "e5"],
    config: { scratchboard: false },
  });
  await signInAsGuest(page);
  await page.goto(`/g/${id}`);
  await waitForGame(page, id);
  await expect(trimButton(page)).toHaveClass(/disabled/);
});

test("a player trims a scratchboard branch, and their next move sends", async ({
  browser,
}) => {
  const pages = [];
  for (const name of ["Alice", "Bob"]) {
    const page = await (await browser.newContext()).newPage();
    await signIn(page, await createAccount(uniqueName(name)));
    pages.push(page);
  }
  const [alice, bob] = pages;
  const call = (page, name, data) =>
    page.evaluate(
      async ({ name, data }) =>
        (await window.functions.httpsCallable(name)(data)).data,
      { name, data }
    );
  const game = await call(alice, "createGame", {
    config: { isPrivate: false, playerSeat: 1, scratchboard: true },
    tags: { size: 5, komi: 0, opening: "swap" },
    tps: "x5/x5/x5/x5/x5 1 1",
  });
  await call(bob, "joinGame", game);
  for (const page of pages) {
    await dispatch(page, "online/OPEN_GAME", game);
    await waitForGame(page, game.id);
  }
  const play = (page, square) =>
    dispatch(page, "game/SELECT_SQUARE", {
      square,
      alt: false,
      selectedPiece: { color: 1, type: "F" },
    });
  await play(alice, "a1");
  await expectPlies(bob, ["a1"]);
  await play(bob, "e5");
  await expectPlies(alice, ["a1", "e5"]);

  // Her next move is held, with a branch beside the moves already played
  await dispatch(alice, "ui/SET_UI", ["onlineSendMode", "submit"]);
  await dispatch(alice, "game/LAST");
  await play(alice, "c3");
  await expectPlies(alice, ["a1", "e5", "c3"]);
  await branchOff(alice, 2, ["b2"]);
  await expectPlies(alice, ["a1", "e5", "c3", "~b2"]);

  // Not while a move is on its way
  await alice.evaluate(() => {
    const { commit, getters, state } = window.app.$store;
    const ply = state.game.ptn.allPlies.find(({ text }) => text === "c3");
    window.setStatus = (status) =>
      commit("online/SET_SEND_STATUS", {
        plyIndex: getters["online/syncedPlyCount"],
        plyID: ply.id,
        text: ply.text,
        status,
      });
    window.setStatus("sending");
  });
  await dispatch(alice, "game/TRIM_BRANCHES");
  await expectPlies(alice, ["a1", "e5", "c3", "~b2"]);
  await alice.evaluate(() => window.setStatus());

  await trimBranches(alice);
  await expectPlies(alice, ["a1", "e5", "c3"]);
  expect(await position(alice)).toMatchObject({ ply: "c3", branch: "" });
  // The held move is still held, and sends
  expect((await getter(alice, "online/heldPly")).text).toBe("c3");
  await expectPlies(bob, ["a1", "e5"]);
  await dispatch(alice, "online/SEND_PLY");
  await expectPlies(bob, ["a1", "e5", "c3"]);
  await play(bob, "d4");
  await expectPlies(alice, ["a1", "e5", "c3", "d4"]);

  // One completed after trimming is sent by itself
  await dispatch(alice, "ui/SET_UI", ["onlineSendMode", "auto"]);
  await branchOff(alice, 2, ["b2"]);
  await trimBranches(alice);
  await expectPlies(alice, ["a1", "e5", "c3", "d4"]);
  await play(alice, "c4");
  await expectPlies(bob, ["a1", "e5", "c3", "d4", "c4"]);
  await Promise.all(pages.map((page) => page.context().close()));
});
