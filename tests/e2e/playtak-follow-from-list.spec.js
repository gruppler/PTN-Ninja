// @ts-check
const { test, expect } = require("@playwright/test");

/**
 * A game opened from the list of ongoing PlayTak games is followed on the
 * connection the list was fetched on, already logged in, rather than on a
 * new one that logs in again.
 */

const GAME_ID = 12348;
// GameList Add <id> <p1> <rating> vs <p2> <rating> <size> <time> <inc>
//   <scaleInc> <komiHalf> <flats> <caps> <unrated> <tournament>
const LIST_LINE = `GameList Add ${GAME_ID} alice 1500 vs bob 1600 6 600 10 0 0 30 1 0 0`;
const OBSERVE_LINE = `Observe ${GAME_ID} alice bob 6 600 10 0 30 1 0 0`;
const MOVES = ["P A1", "P F6", "P B1", "P F5"];

async function mockPlaytakServer(page) {
  const sockets = [];
  const logins = [];
  await page.routeWebSocket(
    (url) => String(url).includes("/ws"),
    (ws) => {
      sockets.push(ws);
      ws.onMessage((message) => {
        const text = String(message).trim();
        if (text.startsWith("Login ")) {
          logins.push(text);
          // As playtak.com does: the game list, then the count online
          ws.send("Welcome anon!");
          ws.send(LIST_LINE);
          ws.send("Online 7");
        } else if (text === `Observe ${GAME_ID}`) {
          ws.send(OBSERVE_LINE);
          for (const move of MOVES) {
            ws.send(`Game#${GAME_ID} ${move}`);
          }
          ws.send(`Game#${GAME_ID} Timems 590000 595000`);
        } else if (text.startsWith("Observe ")) {
          ws.send("NOK");
        }
      });
    }
  );
  return { sockets, logins };
}

const mainline = (page) =>
  page.evaluate(() =>
    window.app.$game.plies
      .filter((ply) => ply && !ply.branch && ply.text !== "--")
      .map((ply) => ply.text)
  );

test("a game opened from the list is followed on the list's connection", async ({
  page,
}) => {
  const server = await mockPlaytakServer(page);
  await page.goto("/");
  await page.waitForFunction(() => window.app && window.app.$store, null, {
    timeout: 30000,
  });

  await page.evaluate(async (id) => {
    const { dispatch } = window.app.$store;
    const [game] = await dispatch("game/FETCH_PLAYTAK_ONGOING_GAMES");
    // As the dialog's load() does, with the row's details as meta
    await dispatch("game/ADD_PLAYTAK_GAMES", {
      ids: [id],
      ongoing: true,
      meta: { [id]: game },
    });
  }, GAME_ID);

  await expect
    .poll(() => mainline(page), { timeout: 15000 })
    .toHaveLength(MOVES.length);
  expect(server.sockets).toHaveLength(1);
  expect(server.logins).toHaveLength(1);
  expect(
    await page.evaluate(() => window.app.$store.state.game.config.playtakID)
  ).toBe(String(GAME_ID));
  // Its default name ends in the ID
  expect(await page.evaluate(() => window.app.$store.state.game.name)).toMatch(
    new RegExp(`^alice vs bob 6x6 .* #${GAME_ID}$`)
  );
});

const LATER_GAME_LINE = `GameList Add 12349 carol 1700 vs dave 1800 6 600 10 0 0 30 1 0 0`;

const ongoingIDs = (page) =>
  page.evaluate(async () =>
    (await window.app.$store.dispatch("game/FETCH_PLAYTAK_ONGOING_GAMES")).map(
      (game) => game.id
    )
  );

// PlayTak lets a guest be logged in on one connection at a time: a second
// login with the same guest disconnects the first. So while a game is
// followed, the list is read from the game list PlayTak keeps sending on that
// connection, rather than from a connection of its own.
for (const fromList of [true, false]) {
  test(`while a game ${
    fromList ? "opened from the list" : "opened by its ID"
  } is followed, the list is read from its connection`, async ({ page }) => {
    const server = await mockPlaytakServer(page);
    await page.goto("/");
    await page.waitForFunction(() => window.app && window.app.$store, null, {
      timeout: 30000,
    });

    await page.evaluate(
      async ({ id, fromList }) => {
        const { dispatch } = window.app.$store;
        const meta = fromList
          ? { [id]: (await dispatch("game/FETCH_PLAYTAK_ONGOING_GAMES"))[0] }
          : undefined;
        await dispatch("game/ADD_PLAYTAK_GAMES", {
          ids: [id],
          ongoing: true,
          meta,
        });
      },
      { id: GAME_ID, fromList }
    );
    await expect
      .poll(() => mainline(page), { timeout: 15000 })
      .toHaveLength(MOVES.length);

    // A game that starts while this one is followed
    server.sockets[0].send(LATER_GAME_LINE);
    await expect
      .poll(() => ongoingIDs(page), { timeout: 5000 })
      .toEqual([12349, GAME_ID]);

    expect(server.sockets).toHaveLength(1);
    expect(server.logins).toHaveLength(1);
    expect(await mainline(page)).toHaveLength(MOVES.length);
  });
}
