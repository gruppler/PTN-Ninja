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

async function startFollowing(page) {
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
    .poll(() => mainline(page), { timeout: 15000 })
    .toHaveLength(OPENING_MOVES.length);
}

// What each player's clock shows, and whether it is counting down
const clocks = (page) =>
  page.evaluate(() => {
    const text = (player) => {
      const el = document.querySelector(`.game-time.player${player}`);
      return el ? el.textContent.replace(/\s+/g, "") : null;
    };
    const timer = document.querySelector(".game-timer-container");
    return {
      ticking: timer ? timer.__vue__.shouldTick : null,
      1: text(1),
      2: text(2),
    };
  });

// One player's clock counts down: two readings differ. The other's holds.
async function expectTicking(page, player) {
  await expect.poll(async () => (await clocks(page)).ticking).toBe(true);
  const before = await clocks(page);
  await expect
    .poll(async () => (await clocks(page))[player])
    .not.toBe(before[player]);
  const other = player === 1 ? 2 : 1;
  expect((await clocks(page))[other]).toBe(before[other]);
}

async function expectStill(page, shown) {
  await expect.poll(() => clocks(page)).toEqual({ ticking: false, ...shown });
}

// The move the board is on, and whether it's done
const at = (page) =>
  page.evaluate(() => {
    const { ply, plyIsDone } = window.app.$store.state.game.position;
    return ply ? ply.text + (plyIsDone ? "" : " (not done)") : null;
  });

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

    // Back a move: the clocks as they were then
    await goTo(page, 2);
    await expect.poll(async () => (await clocks(page)).ticking).toBe(false);

    // A move played while at the last move: the board follows, and the
    // other clock runs
    await goTo(page, 3);
    server.play("P C1", 48000, 50000);
    await expect.poll(() => synced(page)).toBe(5);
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
    for (const ply of ["c1", "e6", "d1"]) {
      await page.evaluate(
        (ply) => window.app.$store.dispatch("game/INSERT_PLY", ply),
        ply
      );
    }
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
    await expect.poll(async () => (await clocks(page)).ticking).toBe(false);
    expect((await clocks(page))[1]).toBe("48.0");

    // 5. The players reach it: black's clock runs there
    server.play("P D1", 46000, 47000);
    await expect.poll(() => synced(page)).toBe(7);
    await expectTicking(page, 2);

    // 6. Each reading on the move just played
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
    for (const ply of ["c1", "e6"]) {
      await page.evaluate(
        (ply) => window.app.$store.dispatch("game/INSERT_PLY", ply),
        ply
      );
    }
    await goTo(page, 3);
    await expect.poll(() => at(page)).toBe("f5");

    server.play("P D1", 48000, 50000);
    await expect.poll(() => synced(page)).toBe(5);
    await expect.poll(() => at(page)).toBe("d1");
    await expectTicking(page, 2);
  });
});
