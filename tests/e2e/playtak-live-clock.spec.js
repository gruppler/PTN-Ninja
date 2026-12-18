// @ts-check
const { test, expect } = require("@playwright/test");

/**
 * The clocks of a followed PlayTak game count down at the position the
 * players have reached, wherever that is on the main line. A spectator's own
 * moves played ahead of it are positions not reached yet: the clocks there
 * hold the last readings. Each clock reading is noted on the move the
 * players played, never on a spectator's move.
 */

const GAME_ID = 12347;
const OBSERVE_LINE = `Observe ${GAME_ID} alice bob 6 600 10 0 30 1 0 0`;
const OPENING_MOVES = ["P A1", "P F6", "P B1", "P F5"];

async function mockPlaytakServer(page, moves) {
  const sockets = [];
  const state = { moves: [...moves] };

  await page.routeWebSocket(
    (url) => String(url).includes("/ws"),
    (ws) => {
      sockets.push(ws);
      ws.onMessage((message) => {
        const text = String(message).trim();
        if (text.startsWith("Login ")) {
          ws.send("Welcome anon!");
        } else if (text.startsWith("Observe ")) {
          ws.send(OBSERVE_LINE);
          for (const move of state.moves) {
            ws.send(`Game#${GAME_ID} ${move}`);
          }
        }
      });
    }
  );

  const send = (line) => sockets[sockets.length - 1].send(line);
  return {
    // A move, then the clocks after it, as the server sends them
    play(move, time1, time2) {
      state.moves.push(move);
      send(`Game#${GAME_ID} ${move}`);
      send(`Game#${GAME_ID} Timems ${time1} ${time2}`);
    },
    time(time1, time2) {
      send(`Game#${GAME_ID} Timems ${time1} ${time2}`);
    },
    undo() {
      state.moves.pop();
      send(`Game#${GAME_ID} Undo`);
    },
  };
}

const mainline = (page) =>
  page.evaluate(() =>
    window.app.$game.plies
      .filter((ply) => ply && !ply.branch && ply.text !== "--")
      .map((ply) => ply.text)
  );

const synced = (page) =>
  page.evaluate(
    () => window.app.$store.state.game.config.playtakSyncedMainline
  );

async function startFollowing(page, moves = OPENING_MOVES.length) {
  await page.goto("/");
  await page.waitForFunction(
    () =>
      window.app &&
      window.app.$store &&
      window.app.$store.state.game.list.length > 0,
    null,
    { timeout: 30000 }
  );
  await page.evaluate(async (id) => {
    await window.app.$store.dispatch("ui/SET_UI", ["gameTimer", true]);
    window.app.$store.dispatch("game/FOLLOW_PLAYTAK_GAME", { id });
  }, GAME_ID);
  await expect
    .poll(
      () =>
        page.evaluate(
          (id) =>
            String((window.app.$store.state.game.config || {}).playtakID) ===
            String(id),
          GAME_ID
        ),
      { timeout: 15000 }
    )
    .toBe(true);
  await expect
    .poll(() => mainline(page), { timeout: 15000 })
    .toHaveLength(moves);
}

// What each player's clock shows
const clocks = (page) =>
  page.evaluate(() => {
    const text = (player) => {
      const el = document.querySelector(`.game-time.player${player}`);
      return el ? el.textContent.replace(/\s+/g, "") : null;
    };
    return { 1: text(1), 2: text(2) };
  });

// One player's clock counts down: two readings differ. The other's holds.
async function expectTicking(page, player) {
  const before = await clocks(page);
  await expect
    .poll(async () => (await clocks(page))[player])
    .not.toBe(before[player]);
  const other = player === 1 ? 2 : 1;
  expect((await clocks(page))[other]).toBe(before[other]);
}

// Neither clock is counting down. A running clock shows its last reading
// less the time since it came, so with that reading put 5 s further back it
// would show 5 s less at once; a held one shows the same.
async function expectStill(page, shown) {
  await page.evaluate(() => {
    const store = window.app.$store;
    const config = store.state.game.config;
    return store.dispatch("game/SET_GAME_TIME", {
      time1: config.gameTime1,
      time2: config.gameTime2,
      lastTimeUpdate: config.gameLastTimeUpdate - 5000,
      timerTurn: config.gameTimerTurn,
    });
  });
  await expect.poll(() => clocks(page)).toEqual(shown);
}

// The move the board is on, and whether it's done
const at = (page) =>
  page.evaluate(() => {
    const { ply, plyIsDone } = window.app.$store.state.game.position;
    return ply ? ply.text + (plyIsDone ? "" : " (not done)") : null;
  });

const insert = async (page, plies) => {
  for (const ply of plies) {
    await page.evaluate(
      (ply) => window.app.$store.dispatch("game/INSERT_PLY", ply),
      ply
    );
  }
};

const goTo = (page, index, isDone = true) =>
  page.evaluate(
    ({ index, isDone }) => {
      const plies = window.app.$game.plies.filter(
        (ply) => ply && !ply.branch && ply.text !== "--"
      );
      return window.app.$store.dispatch("game/GO_TO_PLY", {
        plyID: plies[index].id,
        isDone,
      });
    },
    { index, isDone }
  );

// The main-line plies with a clock note, in order, and what each says
const clockNotes = (page) =>
  page.evaluate(() => {
    const notes = window.app.$store.state.game.comments.notes;
    return window.app.$game.plies
      .filter((ply) => ply && !ply.branch && ply.text !== "--")
      .filter((ply) =>
        (notes[ply.id] || []).some((n) => n.clock1 != null || n.clock2 != null)
      )
      .map((ply) => {
        const note = notes[ply.id].find(
          (n) => n.clock1 != null || n.clock2 != null
        );
        return [ply.text, note.clock1 != null ? note.clock1 : note.clock2];
      });
  });

test.describe("PlayTak live clocks", () => {
  test("without moves of the spectator's own, the clocks run at the last move", async ({
    page,
  }) => {
    const server = await mockPlaytakServer(page, OPENING_MOVES);
    await startFollowing(page);
    server.time(50000, 50000);

    // White to move
    await expectTicking(page, 1);

    // Back a move: the clocks as they were then, the time control's start
    await goTo(page, 2);
    await expectStill(page, { 1: "10:00", 2: "10:00" });

    // A move played while at the last move: the board follows, and the
    // other clock runs
    await goTo(page, 3);
    server.play("P C1", 48000, 50000);
    await expect.poll(() => synced(page)).toBe(5);
    await expect.poll(() => at(page)).toBe("c1");
    await expectTicking(page, 2);
    expect(await clockNotes(page)).toEqual([
      ["f5", 50000],
      ["c1", 48000],
    ]);
  });

  test("they run once the players reach the spectator's position, not before", async ({
    page,
  }) => {
    const server = await mockPlaytakServer(page, OPENING_MOVES);
    await startFollowing(page);
    server.time(50000, 50000);
    await expectTicking(page, 1);

    // Three moves ahead, then back to the first of them
    await insert(page, ["c1", "e6", "d1"]);
    expect(await mainline(page)).toHaveLength(7);
    await goTo(page, 4);

    // 1. Not reached yet: the last readings, held
    await expectStill(page, { 1: "50.0", 2: "50.0" });

    // 2. The players play it: black's clock runs, white's holds
    server.play("P C1", 48000, 50000);
    await expect.poll(() => synced(page)).toBe(5);
    await expectTicking(page, 2);
    expect((await clocks(page))[1]).toBe("48.0");

    // 3. And the next: the board keeps up with them, and white's clock runs
    server.play("P E6", 48000, 47000);
    await expect.poll(() => synced(page)).toBe(6);
    await expect.poll(() => at(page)).toBe("e6");
    await expectTicking(page, 1);

    // 4. The tip of the spectator's line, not reached: held
    await goTo(page, 6);
    await expectStill(page, { 1: "48.0", 2: "47.0" });

    // 5. One more move past it, stood on: when the players play d1, the
    // board stays put, still ahead of them, and the clocks hold
    await insert(page, ["e5"]);
    await expect.poll(() => at(page)).toBe("e5");
    server.play("P D1", 46000, 47000);
    await expect.poll(() => synced(page)).toBe(7);
    expect(await at(page)).toBe("e5");
    await expectStill(page, { 1: "46.0", 2: "47.0" });

    // Back on d1, the position they've reached: black's clock runs there
    await goTo(page, 6);
    await expectTicking(page, 2);

    // 6. Each reading on the move the players played
    expect(await clockNotes(page)).toEqual([
      ["f5", 50000],
      ["c1", 48000],
      ["e6", 47000],
      ["d1", 46000],
    ]);
  });

  test("at the live position, the board follows a move that leaves the spectator's line", async ({
    page,
  }) => {
    const server = await mockPlaytakServer(page, OPENING_MOVES);
    await startFollowing(page);
    server.time(50000, 50000);
    await insert(page, ["c1", "e6"]);
    await goTo(page, 3);
    await expect.poll(() => at(page)).toBe("f5");

    server.play("P D1", 48000, 50000);
    await expect.poll(() => synced(page)).toBe(5);
    await expect.poll(() => at(page)).toBe("d1");
    await expectTicking(page, 2);

    // The spectator's moves are kept, in a branch, and the board stays on
    // the main line, the players' own
    expect(await mainline(page)).toEqual(["a1", "f6", "b1", "f5", "d1"]);
    expect(
      await page.evaluate(() =>
        window.app.$game.plies
          .filter((ply) => ply && ply.branch)
          .map((ply) => ply.text)
      )
    ).toEqual(["c1", "e6"]);
    expect(
      await page.evaluate(() => {
        const { ply, targetBranch } = window.app.$store.state.game.position;
        return { branch: ply.branch, targetBranch };
      })
    ).toEqual({ branch: "", targetBranch: "" });
  });

  test("before the first move, the clocks hold, whatever the spectator plays", async ({
    page,
  }) => {
    const server = await mockPlaytakServer(page, []);
    await startFollowing(page, 0);
    await insert(page, ["a1"]);
    // Back to the start, the position the players are at
    await goTo(page, 0, false);
    server.time(50000, 50000);
    await expect.poll(async () => (await clocks(page))[1]).toBe("50.0");
    await expectStill(page, { 1: "50.0", 2: "50.0" });
  });

  test("a server undo leaves no clock note on the move it takes back", async ({
    page,
  }) => {
    const server = await mockPlaytakServer(page, OPENING_MOVES);
    await startFollowing(page);
    server.time(50000, 50000);
    await expect.poll(() => clockNotes(page)).toEqual([["f5", 50000]]);

    // With a move of the spectator's after it, the undone move stays, unplayed
    await insert(page, ["c1"]);
    server.undo();
    await expect.poll(() => synced(page)).toBe(3);
    expect(await mainline(page)).toHaveLength(5);
    await expect.poll(() => clockNotes(page)).toEqual([]);
  });

  test("a server undo at the live position leaves the board on the new one", async ({
    page,
  }) => {
    const server = await mockPlaytakServer(page, OPENING_MOVES);
    await startFollowing(page);
    server.time(50000, 50000);
    // A move of the spectator's after the live position, which they're on
    await insert(page, ["c1"]);
    await goTo(page, 3);
    await expect.poll(() => at(page)).toBe("f5");

    // f5 is taken back: black is to play it again, and their clock runs
    server.undo();
    await expect.poll(() => synced(page)).toBe(3);
    await expect.poll(() => at(page)).toBe("f5 (not done)");
    await expectTicking(page, 2);
  });

  test("two server undos in a row keep the board on the live position", async ({
    page,
  }) => {
    const server = await mockPlaytakServer(page, OPENING_MOVES);
    await startFollowing(page);
    server.time(50000, 50000);
    await insert(page, ["c1"]);
    await goTo(page, 3);
    await expect.poll(() => at(page)).toBe("f5");

    server.undo();
    await expect.poll(() => synced(page)).toBe(3);
    await expect.poll(() => at(page)).toBe("f5 (not done)");
    await expectTicking(page, 2);

    // b1 too: white is to play it again
    server.undo();
    await expect.poll(() => synced(page)).toBe(2);
    await expect.poll(() => at(page)).toBe("b1 (not done)");
    await expectTicking(page, 1);
    // The spectator's moves are kept
    expect(await mainline(page)).toHaveLength(5);

    // Still following: the players' next move takes the board with it
    server.play("P B1", 49000, 50000);
    await expect.poll(() => synced(page)).toBe(3);
    await expect.poll(() => at(page)).toBe("b1");
    await expectTicking(page, 2);
  });

  test("a server undo with the board on the next move, not done, keeps it on the live position", async ({
    page,
  }) => {
    const server = await mockPlaytakServer(page, OPENING_MOVES);
    await startFollowing(page);
    server.time(50000, 50000);
    // c1 not done: the position after f5, the one the players are at
    await insert(page, ["c1"]);
    await goTo(page, 4, false);
    await expect.poll(() => at(page)).toBe("c1 (not done)");

    server.undo();
    await expect.poll(() => synced(page)).toBe(3);
    await expect.poll(() => at(page)).toBe("f5 (not done)");
    await expectTicking(page, 2);
  });

  for (const [where, index, isDone, shown] of [
    ["behind", 1, true, "f6"],
    ["ahead of", 4, true, "c1"],
  ]) {
    test(`a server undo leaves a board ${where} the live position where it is`, async ({
      page,
    }) => {
      const server = await mockPlaytakServer(page, OPENING_MOVES);
      await startFollowing(page);
      server.time(50000, 50000);
      await insert(page, ["c1"]);
      await goTo(page, index, isDone);
      await expect.poll(() => at(page)).toBe(shown);

      server.undo();
      await expect.poll(() => synced(page)).toBe(3);
      expect(await at(page)).toBe(shown);
    });
  }

  for (const [edited, kept] of [
    [(clock) => `${clock} #good a strong move`, "#good a strong move"],
    [(clock) => `(${clock}) a strong move`, "a strong move"],
    [(clock) => `${clock} by:"clock2:0:50 fan"`, 'by:"clock2:0:50 fan"'],
  ]) {
    test(`a server undo keeps what else a hand-edited clock note says: ${kept}`, async ({
      page,
    }) => {
      const server = await mockPlaytakServer(page, OPENING_MOVES);
      await startFollowing(page);
      server.time(50000, 50000);
      await expect.poll(() => clockNotes(page)).toEqual([["f5", 50000]]);
      const f5Notes = () =>
        page.evaluate(() => {
          const ply = window.app.$game.plies[3];
          const notes = window.app.$store.state.game.comments.notes[ply.id];
          return (notes || []).map((note) => note.message);
        });
      const [message] = await f5Notes();
      await page.evaluate((message) => {
        const ply = window.app.$game.plies[3];
        return window.app.$store.dispatch("game/EDIT_NOTE", {
          plyID: ply.id,
          index: 0,
          message,
        });
      }, edited(message));
      // Still read as the clock reading it was
      await expect.poll(() => clockNotes(page)).toEqual([["f5", 50000]]);

      await insert(page, ["c1"]);
      server.undo();
      await expect.poll(() => synced(page)).toBe(3);
      await expect.poll(f5Notes).toEqual([kept]);
      expect(await clockNotes(page)).toEqual([]);
    });
  }

  test("a server undo with nothing after it takes back the synced count", async ({
    page,
  }) => {
    const server = await mockPlaytakServer(page, OPENING_MOVES);
    await startFollowing(page);
    server.undo();
    await expect.poll(() => mainline(page)).toHaveLength(3);
    expect(await synced(page)).toBe(3);
  });
});
