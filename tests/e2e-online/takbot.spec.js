// @ts-check
// Games mirrored from takBot (a Discord bot): only the bot writes them. A
// signed-in account whose Discord account is one of the players has a seat, and
// everyone else only watches.
const { test, expect } = require("@playwright/test");
const {
  FIRESTORE,
  createAccount,
  seedTakbotGame,
  setDiscord,
  setTakbotPlies,
  signIn,
  signInAsGuest,
  takbotGameID,
  takbotPlayers,
} = require("./helpers");

test.describe.configure({ timeout: 60000 });

const TIMEOUT = 15000;
const PLIES = ["a1", "e5", "c3"];
const OFF_ON_BOARD = { showRoads: false, flatCounts: false };

let counter = 0;
const uniqueName = (prefix) =>
  `${prefix}${Date.now().toString(36)}${counter++}`;

/** Wait until the page's current game is the online game `id` */
const waitForGame = (page, id) =>
  page.waitForFunction(
    (id) => {
      const store = window.app && window.app.$store;
      return (
        store &&
        store.state.game.config &&
        store.state.game.config.id === id &&
        store.state.online.currentGame &&
        store.state.online.currentGame.id === id
      );
    },
    id,
    { timeout: 30000 }
  );

const signInRegistered = async (page) =>
  signIn(page, await createAccount(uniqueName("Watcher")));

/** Open a game by its link */
async function openLink(page, id) {
  await page.goto(`/g/${id}`);
  await waitForGame(page, id);
}

/** The game's plies as the PTN panel shows them */
const expectPanelPlies = (page, plies) =>
  expect
    .poll(
      () =>
        page
          .locator("#left-drawer .ptn.ply")
          .evaluateAll((els) =>
            els.map((el) => el.getAttribute("data-ply-text"))
          ),
      { timeout: TIMEOUT }
    )
    .toEqual(plies);

/** Go to a move in the PTN panel */
async function selectPly(page, text) {
  await page
    .locator(`#left-drawer .ptn.ply[data-ply-text="${text}"] .q-chip`)
    .click();
  // Off the move, so its preview doesn't cover the others
  await page.mouse.move(640, 360);
}

/** Show the Notes tab of the right panel */
const showNotes = (page) =>
  page.evaluate(async () => {
    const { $store } = window.app;
    await $store.dispatch("ui/SET_UI", ["showText", true]);
    await $store.dispatch("ui/SET_UI", ["textTab", "notes"]);
  });

/** The notes the Notes panel shows for the current position */
const expectPanelNotes = (page, notes) =>
  expect
    .poll(
      async () =>
        (
          await page
            .locator("#right-drawer .note-item .q-message-text")
            .allInnerTexts()
        )
          // Without the menu button's icon
          .map((text) => text.replace(/[^\x20-\x7e]/g, "").trim()),
      { timeout: TIMEOUT }
    )
    .toEqual(notes);

/** Every note of the local game as it's stored, by ply ID */
const allNotes = (page) =>
  page.evaluate(() =>
    Object.fromEntries(
      Object.entries(window.app.$store.state.game.comments.notes).map(
        ([id, notes]) => [id, notes.map((note) => note.message)]
      )
    )
  );

const expectAllNotes = (page, notes) =>
  expect.poll(() => allNotes(page), { timeout: TIMEOUT }).toEqual(notes);

const openList = async (page, filter) => {
  await page.evaluate((filter) => {
    window.app.$router
      .push({ name: "load-online", params: { filter } })
      .catch(() => {});
  }, filter);
  await expect(page.locator(".game-table")).toBeVisible();
};

const listRow = (page, id) =>
  page.locator(".game-table tbody tr", { hasText: takbotPlayers(id)[0] });

const selectFilter = (page, label) =>
  page.locator(".game-list-tabs .q-btn", { hasText: label }).click();

const discordID = () => `${Date.now()}${counter++}`;

/** Link a Discord account to the signed-in page's account */
async function connectDiscord(page, id) {
  const uid = await page.evaluate(
    () => window.app.$store.state.online.user.uid
  );
  await setDiscord(uid, { id, name: `Discord ${id}` });
  await page.evaluate(() => window.app.$store.dispatch("online/REFRESH_USER"));
}

const signInElsewhere = async (page) => {
  await signInRegistered(page);
  await connectDiscord(page, discordID());
};

for (const [who, enter] of [
  ["a registered user", signInRegistered],
  ["a guest", signInAsGuest],
  ["a Discord account that isn't playing", signInElsewhere],
]) {
  test(`${who} opens a takBot game from the Ongoing list and follows it`, async ({
    page,
  }) => {
    const id = takbotGameID();
    await seedTakbotGame(id, { plies: PLIES });
    await enter(page);

    await openList(page, "ongoing");
    const row = listRow(page, id);
    await expect(row).toBeVisible({ timeout: TIMEOUT });
    for (const name of takbotPlayers(id)) {
      await expect(row).toContainText(name);
    }
    await row.click();
    await page.getByRole("button", { name: "OK", exact: true }).click();
    await waitForGame(page, id);
    await expect(page.locator(".game-table")).toBeHidden();
    await expectPanelPlies(page, PLIES);

    // The game's own link is the public one
    expect(
      await page.evaluate(() =>
        window.app.$store.getters["ui/url"](window.app.$game)
      )
    ).toMatch(new RegExp(`/g/${id}$`));

    // A move made in Discord arrives without a reload
    await setTakbotPlies(id, [...PLIES, "d4"]);
    await expectPanelPlies(page, [...PLIES, "d4"]);
  });

  test(`${who} is only offered to watch a takBot game`, async ({ page }) => {
    const id = takbotGameID();
    await seedTakbotGame(id, {
      plies: PLIES,
      config: { discordIds: ["1", "2"] },
    });
    await enter(page);

    expect(
      await page.evaluate(
        (id) =>
          window.app.$store.dispatch("online/OPEN_GAME", {
            id,
            isPrivate: false,
          }),
        id
      )
    ).toEqual({ joinable: false });

    // Its link doesn't offer a seat either
    await openLink(page, id);
    await expectPanelPlies(page, PLIES);
    await page.waitForTimeout(1500);
    const dialog = page.locator(".q-dialog", { hasText: "Join Game" });
    await expect(dialog).toBeHidden();
    // Nor does the icon beside the game's name
    await page
      .locator(".game-selector .q-field__prepend .q-btn")
      .last()
      .click();
    await page.waitForTimeout(500);
    await expect(dialog).toBeHidden();

    // No Send, Resign, draw or takeback, and nobody is waited for
    await expect(page.locator(".gameplay-controls")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /^(join|send|resign)/i })
    ).toHaveCount(0);
    await expect(page.getByText(/waiting for/i)).toHaveCount(0);
    expect(
      await page.evaluate(() => {
        const { getters } = window.app.$store;
        return {
          isMirrored: getters["online/isMirrored"],
          mySeat: getters["online/mySeat"],
          isPlayer: getters["online/isPlayer"],
          isMyTurn: getters["online/isMyTurn"],
          canRequest: getters["online/canRequest"],
          canAct: getters["online/canAct"],
          openPlayer: getters["game/openPlayer"],
        };
      })
    ).toEqual({
      isMirrored: true,
      mySeat: 0,
      isPlayer: false,
      isMyTurn: false,
      canRequest: false,
      canAct: false,
      openPlayer: 0,
    });
  });
}

test("an empty seat isn't taken for a user who isn't signed in yet", async ({
  page,
}) => {
  const id = takbotGameID();
  const me = discordID();
  await seedTakbotGame(id, {
    plies: PLIES,
    config: { discordIds: [me, "2"] },
  });
  await signInAsGuest(page);
  await connectDiscord(page, me);
  await openLink(page, id);
  await expectSeat(page, 1);
  expect(
    await page.evaluate(() => {
      const { commit, getters } = window.app.$store;
      commit("online/SET_USER", null);
      return [getters["online/isPlayer"], getters["online/mySeat"]];
    })
  ).toEqual([false, 0]);
});

/* A Discord player's seat in their own game */

// After PLIES, with Black to move
const BLACK_TO_MOVE = "x4,1/x5/x2,1,x2/x5/2,x4 2 2";
const WHITE_TO_MOVE = "x4,1/x5/x2,1,x2/x5/2,x4 1 2";

const controls = (page) => page.locator(".gameplay-controls");

const seatOf = (page) =>
  page.evaluate(() => {
    const { getters, state } = window.app.$store;
    return {
      mySeat: getters["online/mySeat"],
      isPlayer: getters["online/isPlayer"],
      canAct: getters["online/canAct"],
      player: state.game.config.player,
      boardSeat: window.app.$game.board.seat,
    };
  });

/** Wait until the user holds `seat` */
const expectSeat = (page, seat) =>
  expect
    .poll(() => seatOf(page), { timeout: TIMEOUT })
    .toMatchObject({
      mySeat: seat,
      isPlayer: true,
      canAct: true,
      player: seat,
    });

/** Every ply of the local game, as written */
const localPlies = (page) =>
  page.evaluate(() =>
    window.app.$game.plies.filter(Boolean).map((ply) => ply.text)
  );

const expectLocalPlies = (page, plies) =>
  expect.poll(() => localPlies(page), { timeout: TIMEOUT }).toEqual(plies);

async function clickSquare(page, coord) {
  await page.waitForTimeout(500);
  await page.mouse.move(5, 300);
  await page
    .locator(`.board-container .square[data-coord="${coord}"]`)
    .click({ force: true, timeout: 5000 });
}

/**
 * Seed a game in which the viewer's Discord account holds `seats`, and open it
 * as that account
 */
async function openAsPlayer(page, { seats = [2], ...game } = {}) {
  const me = discordID();
  await signInRegistered(page);
  await connectDiscord(page, me);
  const id = takbotGameID();
  await seedTakbotGame(id, {
    plies: PLIES,
    tps: BLACK_TO_MOVE,
    ...game,
    config: {
      discordIds: [1, 2].map((seat) =>
        seats.includes(seat) ? me : String(seat)
      ),
      ...game.config,
    },
  });
  await openLink(page, id);
  await expectLocalPlies(page, game.plies || PLIES);
  await page.evaluate(() => window.app.$store.dispatch("game/LAST"));
  return id;
}

test("a player has the game controls until the game ends", async ({ page }) => {
  const id = await openAsPlayer(page);
  await expectSeat(page, 2);
  expect(
    await page.evaluate(() => window.app.$store.getters["online/hasOpponent"])
  ).toBe(true);
  await expect(controls(page)).toBeVisible();

  await setTakbotPlies(id, PLIES, { hasEnded: true, result: "R-0" });
  await expect(controls(page)).toHaveCount(0, { timeout: TIMEOUT });
  expect(await seatOf(page)).toMatchObject({ canAct: false, mySeat: 2 });
});

test("in a game without a scratchboard, a player makes one move on their turn and can take it back", async ({
  page,
}) => {
  const calls = [];
  page.on("request", (request) => {
    if (/insertPly/.test(request.url())) {
      calls.push(request.url());
    }
  });
  await openAsPlayer(page, { config: { scratchboard: false } });
  await expectSeat(page, 2);
  expect((await seatOf(page)).boardSeat).toBe(2);

  // Nowhere but at the end of the main line
  await page.evaluate(() =>
    window.app.$store.dispatch("game/PREV", { half: false, times: 1 })
  );
  await clickSquare(page, "d4");
  await expectLocalPlies(page, PLIES);
  await page.evaluate(() => window.app.$store.dispatch("game/LAST"));

  await clickSquare(page, "d4");
  await expectLocalPlies(page, [...PLIES, "d4"]);
  // And nothing further, though its stone type can be changed
  await clickSquare(page, "b2");
  await expectLocalPlies(page, [...PLIES, "d4"]);
  await clickSquare(page, "d4");
  await expectLocalPlies(page, [...PLIES, "Sd4"]);
  // It waits here: nothing sends it
  await page.waitForTimeout(1000);
  await expectLocalPlies(page, [...PLIES, "Sd4"]);
  expect(calls).toEqual([]);

  // Taken back with Undo, and another made
  await controls(page).locator(".undo-button").click();
  await expectLocalPlies(page, PLIES);
  await clickSquare(page, "b2");
  await expectLocalPlies(page, [...PLIES, "b2"]);
  await page.evaluate(() => window.app.$store.dispatch("game/DELETE_PLY", 3));
  await expectLocalPlies(page, PLIES);

  // The server's moves can't be
  await page.evaluate(() => window.app.$store.dispatch("game/DELETE_PLY", 2));
  await expectLocalPlies(page, PLIES);
});

test("in a game without a scratchboard, a player places nothing off their turn", async ({
  page,
}) => {
  await openAsPlayer(page, {
    seats: [1],
    config: { scratchboard: false },
  });
  await expectSeat(page, 1);
  await clickSquare(page, "d4");
  await clickSquare(page, "a1");
  await clickSquare(page, "e5");
  await page.waitForTimeout(500);
  await expectLocalPlies(page, PLIES);
  expect(
    await page.evaluate(
      () => window.app.$store.state.game.selected.pieces.length
    )
  ).toBe(0);
});

const selectedCount = (page) =>
  page.evaluate(() => window.app.$store.state.game.selected.pieces.length);

/** Click a piece of the reserve; the right button asks for a standing stone */
async function clickReserve(page, selector, button = "left") {
  await page.waitForTimeout(500);
  await page
    .locator(`.board-container .stone.unplayed${selector}`)
    .first()
    .click({ button, force: true, timeout: 5000 });
}

test("a player of a locked game picks pieces from the reserve", async ({
  page,
}) => {
  await openAsPlayer(page, { config: { scratchboard: false } });
  await expectSeat(page, 2);

  await clickReserve(page, ".p2.C");
  await expect.poll(() => selectedCount(page)).toBe(1);
  await clickSquare(page, "d4");
  await expectLocalPlies(page, [...PLIES, "Cd4"]);
  // Nothing more until it's sent
  await clickReserve(page, ".p2:not(.C)");
  expect(await selectedCount(page)).toBe(0);

  await controls(page).locator(".undo-button").click();
  await expectLocalPlies(page, PLIES);
  await clickReserve(page, ".p2:not(.C)", "right");
  await expect.poll(() => selectedCount(page)).toBe(1);
  await clickSquare(page, "b2");
  await expectLocalPlies(page, [...PLIES, "Sb2"]);

  // Nor from an earlier position
  await controls(page).locator(".undo-button").click();
  await expectLocalPlies(page, PLIES);
  await page.evaluate(() =>
    window.app.$store.dispatch("game/PREV", { half: false, times: 1 })
  );
  await clickReserve(page, ".p1:not(.C)");
  expect(await selectedCount(page)).toBe(0);
});

for (const [who, open] of [
  [
    "a guest watching",
    async (page) => {
      const id = takbotGameID();
      await seedTakbotGame(id, {
        plies: PLIES,
        tps: BLACK_TO_MOVE,
        config: { discordIds: ["1", "2"], scratchboard: false },
      });
      await signInAsGuest(page);
      await openLink(page, id);
      await expectLocalPlies(page, PLIES);
    },
  ],
  [
    "a player off their turn",
    (page) =>
      openAsPlayer(page, { seats: [1], config: { scratchboard: false } }),
  ],
]) {
  test(`${who} can't pick from the reserve of a locked game`, async ({
    page,
  }) => {
    await open(page);
    await clickReserve(page, ".p2:not(.C)");
    await clickReserve(page, ".p2.C");
    await page.evaluate(() =>
      window.app.$store.dispatch("game/SELECT_PIECE", { type: "cap" })
    );
    expect(await selectedCount(page)).toBe(0);
  });
}

test("a player of a locked game can spread a stack on their turn", async ({
  page,
}) => {
  // Black has two flats stacked in a1
  const plies = ["a1", "e5", "c3", "a2", "b3", "a2-", "d4"];
  await openAsPlayer(page, {
    plies,
    tps: "x4,1/x3,1,x/x,1,1,x2/x5/22,x4 2 4",
    config: { scratchboard: false },
  });
  await expectSeat(page, 2);
  await expectLocalPlies(page, plies);
  await clickSquare(page, "a1");
  await clickSquare(page, "a2");
  await clickSquare(page, "a3");
  await expectLocalPlies(page, [...plies, "2a1+11"]);
});

/** The local game's plies, branches and position */
const snapshot = (page) =>
  page.evaluate(() => {
    const { $game, $store } = window.app;
    const { plyID, plyIsDone } = $store.state.game.position;
    return {
      plies: $game.plies.filter(Boolean).map((ply) => ply.text),
      branches: Object.keys($game.branches),
      plyID,
      plyIsDone,
    };
  });

test("pasting moves into a locked game changes nothing for its player", async ({
  page,
}) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await openAsPlayer(page, { config: { scratchboard: false } });
  await expectSeat(page, 2);
  const before = await snapshot(page);
  // A whole line, and one from an earlier position
  for (const text of ["d4 b2 c2", "2. b2"]) {
    await page.evaluate(async (text) => {
      await navigator.clipboard.writeText(text);
      await window.app.$store.dispatch("game/IMPORT_FROM_CLIPBOARD");
    }, text);
    await page.waitForTimeout(1000);
    expect(await snapshot(page)).toEqual(before);
  }
});

test("a player has no draw offer or takeback request to make yet", async ({
  page,
}) => {
  const calls = [];
  page.on("request", (request) => {
    if (/makeRequest/.test(request.url())) {
      calls.push(request.url());
    }
  });
  await openAsPlayer(page);
  await expectSeat(page, 2);
  await expect(controls(page).locator(".draw-button")).toBeDisabled();
  await expect(controls(page).locator(".undo-button")).toBeDisabled();
  expect(
    await page.evaluate(async () => {
      const { dispatch, getters } = window.app.$store;
      let refused = false;
      await dispatch("online/MAKE_REQUEST", "draw").catch(
        () => (refused = true)
      );
      return {
        refused,
        canRequest: getters["online/canRequest"],
        canRequestTakeback: getters["online/canRequestTakeback"],
      };
    })
  ).toEqual({ refused: true, canRequest: false, canRequestTakeback: false });
  expect(calls).toEqual([]);
});

test("an account playing itself holds whichever side is to move", async ({
  page,
}) => {
  const id = await openAsPlayer(page, {
    seats: [1, 2],
    config: { scratchboard: false },
  });
  await expectSeat(page, 2);
  await setTakbotPlies(id, PLIES, { tps: WHITE_TO_MOVE });
  await expectSeat(page, 1);
});

test("connecting Discord in an open game seats the player without a reload", async ({
  page,
}) => {
  const me = discordID();
  await signInRegistered(page);
  const id = takbotGameID();
  await seedTakbotGame(id, {
    plies: PLIES,
    tps: BLACK_TO_MOVE,
    config: { discordIds: ["1", me], scratchboard: false },
  });
  await openLink(page, id);
  await expectLocalPlies(page, PLIES);
  await expect(controls(page)).toHaveCount(0);
  expect(await seatOf(page)).toMatchObject({ mySeat: 0, player: 0 });

  await connectDiscord(page, me);
  await expectSeat(page, 2);
  await expect(controls(page)).toBeVisible();

  // And another Discord account takes the seat away
  await connectDiscord(page, discordID());
  await expect(controls(page)).toHaveCount(0);
  expect(await seatOf(page)).toMatchObject({ mySeat: 0, player: 0 });
});

test("a move's marks from Discord are kept", async ({ page }) => {
  const id = takbotGameID();
  await seedTakbotGame(id, { plies: ["a1", "e5?", "c3"] });
  await signInAsGuest(page);
  await openLink(page, id);
  await expectPanelPlies(page, PLIES);
  const ptn = () => page.evaluate(() => window.app.$game.toString());
  expect(await ptn()).toContain("e5?");

  // A marked move that arrives while the game is open
  await setTakbotPlies(id, ["a1", "e5?", "c3", "d4!"]);
  await expectPanelPlies(page, [...PLIES, "d4"]);
  expect(await ptn()).toContain("d4!");
  expect(await ptn()).toContain("e5?");

  // And after a reload
  await page.reload();
  await waitForGame(page, id);
  await expectPanelPlies(page, [...PLIES, "d4"]);
  expect(await ptn()).toContain("e5?");
  expect(await ptn()).toContain("d4!");
});

test("move comments are that move's notes", async ({ page }) => {
  const id = takbotGameID();
  await seedTakbotGame(id, {
    plies: ["a1", { ply: "e5", comments: ["good luck"] }, "c3"],
  });
  await signInAsGuest(page);
  await openLink(page, id);
  await showNotes(page);
  await expectPanelPlies(page, PLIES);
  await selectPly(page, "e5");
  await expectPanelNotes(page, ["good luck"]);
  await selectPly(page, "c3");
  await expectPanelNotes(page, []);

  // A move that arrives with comments while the game is open
  const withComments = [
    "a1",
    { ply: "e5", comments: ["good luck"] },
    "c3",
    { ply: "d4", comments: ["nice", "again"] },
  ];
  await setTakbotPlies(id, withComments);
  await expectPanelPlies(page, [...PLIES, "d4"]);
  await expectPanelNotes(page, ["nice", "again"]);

  // They aren't the viewer's own changes to undo
  await page.evaluate(() => window.app.$store.dispatch("game/UNDO"));
  await page.waitForTimeout(500);
  expect(await allNotes(page)).toEqual({
    1: ["*good luck"],
    3: ["*nice", "*again"],
  });

  // A note the viewer adds stays when more of the game arrives, and all of
  // them are still there, once each, after a reload
  await page.evaluate(() =>
    window.app.$store.dispatch("game/ADD_NOTE", { message: "mine", plyID: 3 })
  );
  await setTakbotPlies(id, [...withComments, "b2"]);
  await expectPanelPlies(page, [...PLIES, "d4", "b2"]);
  const notes = { 1: ["*good luck"], 3: ["*nice", "*again", "mine"] };
  expect(await allNotes(page)).toEqual(notes);
  await page.waitForTimeout(500);
  await page.goto("/");
  await waitForGame(page, id);
  await expectPanelPlies(page, [...PLIES, "d4", "b2"]);
  expect(await allNotes(page)).toEqual(notes);

  // Moves undone in Discord take their notes with them
  await setTakbotPlies(id, withComments.slice(0, 3));
  await expectPanelPlies(page, PLIES);
  expect(await allNotes(page)).toEqual({ 1: ["*good luck"] });

  // Another move in their place has its own
  await setTakbotPlies(id, [
    ...withComments.slice(0, 3),
    { ply: "b4", comments: ["instead"] },
  ]);
  await expectPanelPlies(page, [...PLIES, "b4"]);
  expect(await allNotes(page)).toEqual({ 1: ["*good luck"], 3: ["*instead"] });
});

/** Play moves of the viewer's own from the current position */
const playAhead = (page, plies) =>
  page.evaluate(async (plies) => {
    for (const ply of plies) {
      await window.app.$store.dispatch("game/INSERT_PLY", ply);
    }
  }, plies);

const undo = (page) =>
  page.evaluate(() => window.app.$store.dispatch("game/UNDO"));

test("undoing a move played ahead keeps the comments that came since", async ({
  page,
}) => {
  const id = takbotGameID();
  await seedTakbotGame(id, { plies: PLIES });
  await signInAsGuest(page);
  await openLink(page, id);
  await expectPanelPlies(page, PLIES);

  await playAhead(page, ["d4", "b2"]);
  await expectPanelPlies(page, [...PLIES, "d4", "b2"]);
  await setTakbotPlies(id, [...PLIES, { ply: "d4", comments: ["nice"] }]);
  await expectAllNotes(page, { 3: ["*nice"] });

  await undo(page);
  await expectPanelPlies(page, [...PLIES, "d4"]);
  await expectAllNotes(page, { 3: ["*nice"] });

  // Redoing it does too
  await page.evaluate(() => window.app.$store.dispatch("game/REDO"));
  await expectPanelPlies(page, [...PLIES, "d4", "b2"]);
  await expectAllNotes(page, { 3: ["*nice"] });
});

test("Undo after an undo in Discord keeps the comments of the moves left", async ({
  page,
}) => {
  const id = takbotGameID();
  const plies = ["a1", { ply: "e5", comments: ["good luck"] }, "c3"];
  await seedTakbotGame(id, { plies: [...plies, "d4"] });
  await signInAsGuest(page);
  await openLink(page, id);
  await expectPanelPlies(page, [...PLIES, "d4"]);

  await setTakbotPlies(id, plies);
  await expectPanelPlies(page, PLIES);
  await expectAllNotes(page, { 1: ["*good luck"] });
  await undo(page);
  // Nothing may change
  await page.waitForTimeout(500);
  await expectPanelPlies(page, PLIES);
  await expectAllNotes(page, { 1: ["*good luck"] });
});

test("comments join the notes the viewer made on a move played ahead", async ({
  page,
}) => {
  const id = takbotGameID();
  await seedTakbotGame(id, { plies: PLIES });
  await signInAsGuest(page);
  await openLink(page, id);
  await expectPanelPlies(page, PLIES);

  await playAhead(page, ["d4"]);
  await page.evaluate(() =>
    window.app.$store.dispatch("game/ADD_NOTE", { message: "mine", plyID: 3 })
  );
  await setTakbotPlies(id, [
    ...PLIES,
    { ply: "d4", comments: ["nice", "again"] },
  ]);
  await expectAllNotes(page, { 3: ["*nice", "*again", "mine"] });

  // Undoing the viewer's note leaves the comments
  await undo(page);
  await expectPanelPlies(page, [...PLIES, "d4"]);
  await expectAllNotes(page, { 3: ["*nice", "*again"] });
});

test("comments show as they were typed in Discord", async ({ page }) => {
  // Each of these means something else in PTN: an evaluation, a time, a
  // player's message, a drawing, and the end of a comment
  const typed = {
    a1: ["+1", "100% agree"],
    e5: ["12:34 hi", "50% sure"],
    c3: ["@bob look: nice"],
    d4: ["draw: a1=#ff0000", "a } b {"],
  };
  const shown = { ...typed, d4: ["draw: a1=#ff0000", "a  b"] };
  const plies = Object.keys(typed);
  const id = takbotGameID();
  await seedTakbotGame(id, {
    plies: plies.map((ply) => ({ ply, comments: typed[ply] })),
  });
  await signInAsGuest(page);
  await openLink(page, id);
  await showNotes(page);

  const check = async () => {
    await expectPanelPlies(page, plies);
    for (const ply of plies) {
      await selectPly(page, ply);
      await expectPanelNotes(page, shown[ply]);
    }
    // None is taken for a chat message or a saved analysis
    expect(
      await page.evaluate(() => {
        const { chatlog, notes } = window.app.$store.state.game.comments;
        return {
          chatlog: Object.keys(chatlog),
          evaluations: Object.values(notes)
            .flat()
            .filter((note) => note.evaluation !== null).length,
        };
      })
    ).toEqual({ chatlog: [], evaluations: 0 });
  };
  await check();
  await page.waitForTimeout(500);
  await page.goto("/");
  await waitForGame(page, id);
  await showNotes(page);
  await check();
});

test("comments changed in Discord replace those a move brought back", async ({
  page,
}) => {
  const id = takbotGameID();
  const withD4 = (...comments) => [...PLIES, { ply: "d4", comments }];
  await seedTakbotGame(id, { plies: withD4("nice") });
  await signInAsGuest(page);
  await openLink(page, id);
  await expectPanelPlies(page, [...PLIES, "d4"]);
  await page.evaluate(() =>
    window.app.$store.dispatch("game/ADD_NOTE", { message: "mine", plyID: 3 })
  );
  await playAhead(page, ["b2"]);
  await expectPanelPlies(page, [...PLIES, "d4", "b2"]);

  // The move is undone in Discord, and the viewer's Undo brings it back
  await setTakbotPlies(id, PLIES);
  await expectPanelPlies(page, PLIES);
  await undo(page);
  await expectPanelPlies(page, [...PLIES, "d4"]);
  await expectAllNotes(page, { 3: ["*nice", "mine"] });

  // It's played again in Discord, with another comment
  await setTakbotPlies(id, withD4("nice", "again"));
  await expectAllNotes(page, { 3: ["*nice", "*again", "mine"] });
});

const names = (page) =>
  page.evaluate(() => {
    const { player1, player2 } = window.app.$store.state.game.ptn.tags;
    return [player1, player2];
  });

test("a takBot game opens whatever its players are called", async ({
  page,
}) => {
  const id = takbotGameID();
  await seedTakbotGame(id, {
    plies: PLIES,
    players: ['Joe "X" K', "Bob {UTC+1}"],
  });
  await signInAsGuest(page);
  await openLink(page, id);
  await expectPanelPlies(page, PLIES);
  expect(await names(page)).toEqual(["Joe ''X'' K", "Bob (UTC+1)"]);
  await expect(page.getByText("Joe ''X'' K").first()).toBeVisible();
  await expect(page.locator(".q-notification.bg-negative")).toHaveCount(0);

  await setTakbotPlies(id, [...PLIES, "d4"]);
  await expectPanelPlies(page, [...PLIES, "d4"]);
});

test("a takBot player with a blank name is unnamed", async ({ page }) => {
  const id = takbotGameID();
  await seedTakbotGame(id, { plies: PLIES, players: ["  ", `Black${id}`] });
  await signInAsGuest(page);
  await openLink(page, id);
  await expectPanelPlies(page, PLIES);
  expect(await names(page)).toEqual(["", `Black${id}`]);
  expect(
    await page.evaluate(
      () => window.app.$store.state.online.currentGame.game.tags.player1
    )
  ).toBe("?");
});

test("tags PTN can't hold are left out, and the game still opens", async ({
  page,
}) => {
  const warnings = [];
  page.on("console", (message) => {
    if (/Skipped the tag/.test(message.text())) {
      warnings.push(message.text());
    }
  });
  const id = takbotGameID();
  const ending = { hasEnded: true, result: "abandoned" };
  await seedTakbotGame(id, {
    plies: PLIES,
    ...ending,
    tags: { komi: "lots", opening: "odd", flats: 1000, site: 'a"b', event: 5 },
  });
  await signInAsGuest(page);
  await openLink(page, id);
  await expectPanelPlies(page, PLIES);
  await setTakbotPlies(id, [...PLIES, "d4"], ending);
  await expectPanelPlies(page, [...PLIES, "d4"]);
  await expect(page.locator(".q-notification.bg-negative")).toHaveCount(0);
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain("abandoned");
});

/** How a display option's row shows in Settings */
const settingRow = async (page, key) => {
  const toggle = page.locator(`[data-setting="ui:${key}"] .q-toggle`);
  await expect(toggle).toBeVisible();
  return {
    on: (await toggle.getAttribute("aria-checked")) === "true",
    disabled: (await toggle.getAttribute("aria-disabled")) === "true",
  };
};

for (const [which, config, flatCounts] of [
  [
    "with flat counts off turns that option off and disables it",
    { flatCounts: false },
    { on: false, disabled: true },
  ],
  ["leaves its options on by default", {}, { on: true, disabled: false }],
]) {
  test(`an ongoing takBot game ${which}`, async ({ page }) => {
    const id = takbotGameID();
    await seedTakbotGame(id, { plies: PLIES, config });
    await signInAsGuest(page);
    await openLink(page, id);
    await expectPanelPlies(page, PLIES);
    // The viewer's own choice is to show them all
    await page.evaluate(async () => {
      const { $router, $store } = window.app;
      for (const key of ["flatCounts", "stackCounts", "showRoads"]) {
        await $store.dispatch("ui/SET_UI", [key, true]);
      }
      $router.push("/settings/board");
    });
    expect(await settingRow(page, "flatCounts")).toEqual(flatCounts);
    for (const key of ["stackCounts", "showRoads"]) {
      expect(await settingRow(page, key)).toEqual({
        on: true,
        disabled: false,
      });
    }
  });
}

// What the board itself shows, whatever the toggles say
for (const [which, config, shown] of [
  ["with roads and flat counts off shows neither", OFF_ON_BOARD, false],
  ["shows roads and flat counts by default", {}, true],
]) {
  test(`the board of an ongoing takBot game ${which}`, async ({ page }) => {
    const id = takbotGameID();
    const plies = ["a1", "e5", "e4", "a2"];
    await seedTakbotGame(id, { plies, config });
    await signInAsGuest(page);
    await openLink(page, id);
    await expectPanelPlies(page, plies);
    // The viewer's own choice is to show them all
    await page.evaluate(async () => {
      const { $store } = window.app;
      await $store.dispatch("ui/SET_UI", ["board3D", false]);
      for (const key of ["flatCounts", "showRoads", "turnIndicator"]) {
        await $store.dispatch("ui/SET_UI", [key, true]);
      }
    });
    const roads = page.locator(".board-container .square.connected");
    const flats = page.locator(".turn-indicator .player1 .flats");
    if (shown) {
      await expect.poll(() => roads.count()).toBeGreaterThan(0);
      await expect(flats).toHaveText(/\d/);
    } else {
      await page.waitForTimeout(1000);
      expect(await roads.count()).toBe(0);
      await expect(flats).toHaveText("");
    }
  });
}

/** The listed games: their names, online ids and storage keys */
const listedGames = (page) =>
  page.evaluate(async () => {
    const list = window.app.$store.state.game.list.map((game) => ({
      name: game.name,
      id: (game.config && game.config.id) || null,
      isOnline: Boolean(game.config && game.config.isOnline),
    }));
    const keys = await new Promise((resolve, reject) => {
      const open = indexedDB.open("games");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const request = open.result
          .transaction("games")
          .objectStore("games")
          .getAllKeys();
        request.onsuccess = () => {
          open.result.close();
          resolve(request.result);
        };
      };
    });
    return { list, keys };
  });

const duplicateFromInfo = async (page) => {
  await page.evaluate(() => {
    window.app.$router.push({ name: "info-view" });
  });
  await page.locator(".q-dialog .q-btn:has(.mdi-content-copy)").first().click();
};

const duplicateFromMenu = async (page) => {
  await page
    .locator(".q-header .q-btn:has(.mdi-dots-vertical)")
    .first()
    .click();
  await page
    .locator(".q-menu .q-item", { hasText: "Duplicate" })
    .first()
    .click();
};

for (const [route, duplicate] of [
  ["Game Info", duplicateFromInfo],
  ["the main menu", duplicateFromMenu],
]) {
  test(`duplicating a finished takBot game from ${route} makes a local game`, async ({
    page,
  }) => {
    const id = takbotGameID();
    const plies = ["a1", { ply: "e5", comments: ["good luck"] }, "c3"];
    const ending = { hasEnded: true, result: "R-0" };
    await seedTakbotGame(id, { plies, ...ending });
    await signInAsGuest(page);
    await openLink(page, id);
    await expectPanelPlies(page, PLIES);
    const before = await listedGames(page);
    const original = before.list.find((game) => game.id === id);

    await duplicate(page);
    await expect
      .poll(async () => (await listedGames(page)).list.length, {
        timeout: TIMEOUT,
      })
      .toBe(before.list.length + 1);
    const after = await listedGames(page);
    const [copy, ...others] = after.list;
    expect(others).toEqual(before.list);
    expect(copy).toEqual({
      name: `${original.name} (1)`,
      id: null,
      isOnline: false,
    });
    expect([...after.keys].sort()).toEqual([...before.keys, copy.name].sort());
    await expect(page.locator(".q-notification.bg-negative")).toHaveCount(0);

    // It has the moves, tags and notes, and nothing of the online game
    await expectPanelPlies(page, PLIES);
    await expectAllNotes(page, { 1: ["*good luck"] });
    expect(await names(page)).toEqual(takbotPlayers(id));
    expect(
      await page.evaluate(() =>
        [
          "id",
          "source",
          "players",
          "player",
          "playerNames",
          "discordIds",
          "isOnline",
          "syncedMainline",
        ].filter((key) => key in window.app.$game.config)
      )
    ).toEqual([]);

    // Moves can be played on it, and undone
    await page.evaluate(() => window.app.$store.dispatch("game/LAST"));
    await playAhead(page, ["d4"]);
    await expectPanelPlies(page, [...PLIES, "d4"]);
    await undo(page);
    await expectPanelPlies(page, PLIES);
    // Neither are its moves the server's any more
    await page.evaluate(() => window.app.$store.dispatch("game/DELETE_PLY", 2));
    await expectPanelPlies(page, PLIES.slice(0, 2));
    await undo(page);
    await expectPanelPlies(page, PLIES);

    // The original's changes don't reach it
    await setTakbotPlies(id, [...plies, "b2"], ending);
    await page.waitForTimeout(1500);
    await expectPanelPlies(page, PLIES);

    // Both are there after a reload, and the original still follows
    await page.goto("/");
    await page.waitForFunction(
      () => window.app && window.app.$store.state.game.list.length > 1
    );
    expect((await listedGames(page)).keys.sort()).toEqual(
      [...after.keys].sort()
    );
    await expectPanelPlies(page, PLIES);
    await openLink(page, id);
    await expectPanelPlies(page, [...PLIES, "b2"]);
    await expect(page.locator(".q-notification.bg-negative")).toHaveCount(0);
  });
}

/**
 * Reload the app as a registered user with a takBot game open, and check
 * that no seat is offered though the game's document isn't there
 */
async function expectNoSeatWithoutDocument(page, id) {
  await page.goto("/");
  await page.waitForFunction(
    (id) => {
      const store = window.app && window.app.$store;
      return (
        store &&
        store.state.online.user &&
        store.state.game.config &&
        store.state.game.config.id === id
      );
    },
    id,
    { timeout: 30000 }
  );
  await page.waitForTimeout(1500);
  await expectPanelPlies(page, PLIES);
  expect(
    await page.evaluate(() => {
      const { getters, state } = window.app.$store;
      return {
        hasDocument: Boolean(
          state.online.currentGame && state.online.currentGame.game
        ),
        isMirrored: getters["online/isMirrored"],
        isPlayer: getters["online/isPlayer"],
        openPlayer: getters["game/openPlayer"],
      };
    })
  ).toEqual({
    hasDocument: false,
    isMirrored: true,
    isPlayer: false,
    openPlayer: 0,
  });
  await page.locator(".game-selector .q-field__prepend .q-btn").last().click();
  await page.waitForTimeout(500);
  await expect(
    page.locator(".q-dialog", { hasText: "Join Game" })
  ).toBeHidden();
}

test("a reopened takBot game offers no seat before its document arrives", async ({
  page,
}) => {
  const id = takbotGameID();
  await seedTakbotGame(id, { plies: PLIES });
  await signInRegistered(page);
  await openLink(page, id);
  await expectPanelPlies(page, PLIES);
  // Firestore can't be reached from now on
  await page.route(`${FIRESTORE}/**`, (route) => route.abort());
  await expectNoSeatWithoutDocument(page, id);
});

test("an undo in Discord removes the moves", async ({ page }) => {
  const id = takbotGameID();
  await seedTakbotGame(id, { plies: [...PLIES, "d4"] });
  await signInAsGuest(page);
  await openLink(page, id);
  await expectPanelPlies(page, [...PLIES, "d4"]);
  await setTakbotPlies(id, PLIES.slice(0, 2));
  await expectPanelPlies(page, PLIES.slice(0, 2));
});

test("a line that branches off a move undone in Discord stays, and is stored", async ({
  page,
}) => {
  const id = takbotGameID();
  await seedTakbotGame(id, { plies: PLIES });
  await signInAsGuest(page);
  await openLink(page, id);
  await expectPanelPlies(page, PLIES);
  const errors = page.locator(".q-notification.bg-negative");
  // Another move in place of c3
  await page.evaluate(() =>
    window.app.$store.dispatch("game/PREV", { half: false, times: 1 })
  );
  await playAhead(page, ["d4"]);
  await page.waitForTimeout(500);
  await expect(errors).toHaveCount(0);

  await setTakbotPlies(id, PLIES.slice(0, 2));
  // It takes the place of the removed move, as the viewer's own
  const expected = { plies: ["a1", "e5", "d4"], branches: [], synced: 2 };
  const localGame = () =>
    page.evaluate(() => {
      const { $game, $store } = window.app;
      const texts = (isBranch) =>
        $game.plies
          .filter((ply) => ply && Boolean(ply.branch) === isBranch)
          .map((ply) => ply.text);
      return {
        plies: texts(false),
        branches: texts(true),
        synced: $store.state.game.config.syncedMainline,
      };
    });
  await expect.poll(localGame, { timeout: TIMEOUT }).toEqual(expected);
  await page.waitForTimeout(500);
  await expect(errors).toHaveCount(0);

  await page.goto("/");
  await waitForGame(page, id);
  expect(await localGame()).toEqual(expected);
});

test("a takBot game that ends shows its result and moves to Recent", async ({
  page,
}) => {
  const id = takbotGameID();
  await seedTakbotGame(id, { plies: PLIES });
  await signInAsGuest(page);
  await openLink(page, id);
  await expectPanelPlies(page, PLIES);
  await openList(page, "ongoing");
  await expect(listRow(page, id)).toBeVisible({ timeout: TIMEOUT });

  await setTakbotPlies(id, PLIES, { hasEnded: true, result: "R-0" });
  await expect(listRow(page, id)).toBeHidden({ timeout: TIMEOUT });
  await selectFilter(page, "Recent");
  await expect(listRow(page, id)).toBeVisible({ timeout: TIMEOUT });

  // Its row has both players, its result and no remove button
  await page.evaluate(() => {
    window.app.$router.replace({
      name: "load-online",
      params: { filter: "recent", view: "table" },
    });
  });
  const row = listRow(page, id);
  for (const name of takbotPlayers(id)) {
    await expect(row).toContainText(name);
  }
  await expect(row.locator(".ptn.result")).toBeVisible();
  await expect(row.locator(".q-btn")).toHaveCount(0);

  await page.evaluate(() => {
    window.app.$router.replace("/");
  });
  await expect(page.locator(".game-table")).toBeHidden();
  await expect(page.locator("#left-drawer .ptn.result")).toBeVisible();
  expect(
    await page.evaluate(() => window.app.$store.state.game.ptn.tags.result.text)
  ).toBe("R-0");
});

const DISCORD = { guildId: "1", channelId: "2", parentId: "3", exists: true };

/** Open the Share menu of a takBot game once its document has arrived */
async function openShareMenu(page, discord) {
  const id = takbotGameID();
  await seedTakbotGame(id, { plies: PLIES, discord });
  await signInAsGuest(page);
  await openLink(page, id);
  await page.waitForFunction(
    () => window.app.$store.state.online.currentGame.game,
    null,
    { timeout: TIMEOUT }
  );
  await page.locator("#left-drawer .q-btn:has(.mdi-export)").first().click();
  await expect(shareItem(page, "Copy")).toBeVisible();
}

const shareItem = (page, label) =>
  page.locator(".q-menu .q-item", { hasText: label });

test("Share opens a takBot game's Discord thread in a new tab", async ({
  page,
}) => {
  await openShareMenu(page, DISCORD);
  await page.evaluate(() => {
    window.opened = [];
    window.open = (...args) => {
      window.opened.push(args);
      return null;
    };
  });
  await shareItem(page, "Open in Discord").click();
  expect(await page.evaluate(() => window.opened)).toEqual([
    ["https://discord.com/channels/1/2", "_blank", "noopener"],
  ]);
  await expect(page.locator(".q-menu")).toHaveCount(0);
});

for (const [which, discord] of [
  ["whose thread was deleted", { ...DISCORD, exists: false }],
  ["without a thread", null],
]) {
  test(`Share has no Discord action for a takBot game ${which}`, async ({
    page,
  }) => {
    await openShareMenu(page, discord);
    await expect(shareItem(page, "Open in Discord")).toHaveCount(0);
  });
}

test("a missing takBot game is unavailable", async ({ page }) => {
  await signInAsGuest(page);
  await page.goto(`/g/${takbotGameID()}`);
  await expect(page.getByText("That game is unavailable.")).toBeVisible({
    timeout: TIMEOUT,
  });
});
