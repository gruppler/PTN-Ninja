// @ts-check
// Trimming the viewer's own branches from an online game that's still being
// played, which leaves the server's main line as it is
const { test, expect } = require("@playwright/test");
const {
  seedTakbotGame,
  setTakbotPlies,
  openApp,
  takbotGameID,
} = require("./helpers");

test.describe.configure({ timeout: 90000 });

const TIMEOUT = 15000;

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
  await expect(menuItem(page, "Trim Branches")).not.toHaveClass(/disabled/);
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
  await openApp(page);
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

/** Whether there's anything Trim Branches would remove */
const canTrim = (page) =>
  page.evaluate(() => window.app.$store.getters["game/canTrimBranches"]);

const resultTag = (page) =>
  page.evaluate(() => {
    const { result } = window.app.$store.state.game.ptn.tags;
    return result ? result.text : null;
  });

for (const [label, server] of [
  ["a game's moves", ["a1", "e5", "c3"]],
  ["a game with no moves yet", []],
]) {
  test(`trimming the viewer's own moves leaves ${label}`, async ({ page }) => {
    const id = takbotGameID();
    await seedTakbotGame(id, { plies: server });
    await openApp(page);
    await page.goto(`/g/${id}`);
    await waitForGame(page, id);
    await expectPlies(page, server);
    // There's nothing to trim yet
    expect(await canTrim(page)).toBe(false);

    // The viewer's own moves carry on the main line, with a branch off them
    await dispatch(page, "game/INSERT_PLY", "d4");
    await dispatch(page, "game/INSERT_PLY", "d2");
    const extended = [...server, "d4", "d2"];
    await expectPlies(page, extended);
    expect(await canTrim(page)).toBe(true);
    await branchOff(page, 1, ["b2"]);
    const branched = [...extended, "~b2"];
    await expectPlies(page, branched);

    // Only the branches can be trimmed
    for (const action of ["TRIM_TO_BOARD", "TRIM_TO_PLY"]) {
      await dispatch(page, `game/${action}`);
    }
    await expectPlies(page, branched);

    await trimBranches(page);
    await expectPlies(page, server);
    expect(await canTrim(page)).toBe(false);
    await dispatch(page, "game/UNDO");
    await expectPlies(page, branched);
    await dispatch(page, "game/REDO");
    await expectPlies(page, server);
  });
}

// A PlayTak game, once followed, is known by its config
test("a live PlayTak game with no moves yet can be trimmed to none", async ({
  page,
}) => {
  await openApp(page);
  await dispatch(page, "game/ADD_GAME", {
    name: "Live game",
    ptn: '[Size "5"]\n\n1. a1 e5 2. c3',
    config: { playtakID: "1", playtakLive: true, playtakSyncedMainline: 0 },
  });
  await expectPlies(page, ["a1", "e5", "c3"]);
  expect(await canTrim(page)).toBe(true);
  await dispatch(page, "game/TRIM_BRANCHES");
  await expectPlies(page, []);
  expect(await canTrim(page)).toBe(false);
});

test("trimming an ended game keeps its result", async ({ page }) => {
  const id = takbotGameID();
  const server = ["a1", "e5", "e4", "b1", "e3"];
  await seedTakbotGame(id, { plies: server });
  await openApp(page);
  await page.goto(`/g/${id}`);
  await waitForGame(page, id);
  await expectPlies(page, server);

  // The viewer's own moves come to a result, and then the game to the same one
  const own = ["b2", "e2", "b3", "e1"];
  for (const move of own) {
    await dispatch(page, "game/INSERT_PLY", move);
  }
  await expectPlies(page, [...server, ...own]);
  await setTakbotPlies(id, server, { hasEnded: true, result: "R-0" });
  await expect
    .poll(() =>
      page.evaluate(() => window.app.$store.state.game.config.hasEnded)
    )
    .toBe(true);
  await expect.poll(() => resultTag(page)).toBe("R-0");
  await expectPlies(page, [...server, ...own]);

  await dispatch(page, "game/TRIM_BRANCHES");
  await expectPlies(page, server);
  expect(await resultTag(page)).toBe("R-0");
});

test("a locked game's Trim menu is unavailable", async ({ page }) => {
  const id = takbotGameID();
  await seedTakbotGame(id, {
    plies: ["a1", "e5"],
    config: { scratchboard: false },
  });
  await openApp(page);
  await page.goto(`/g/${id}`);
  await waitForGame(page, id);
  await expect(trimButton(page)).toHaveClass(/disabled/);
});
