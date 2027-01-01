// @ts-check
const { test, expect } = require("@playwright/test");

/**
 * The list of ongoing PlayTak games must arrive whole.
 *
 * PlayTak sends every line as a message of its own, so the games already
 * under way come in one message each, a few milliseconds apart. The list used
 * to be answered on the first of them, which showed one game and left the
 * rest for the dialog's next refresh, six seconds later. PlayTak sends the
 * whole list on login, then the count of players online (`Online <n>`), so
 * the list is answered once that comes.
 */

// GameList Add <id> <p1> <rating> vs <p2> <rating> <size> <time> <inc>
//   <scaleInc> <komiHalf> <flats> <caps> <unrated> <tournament>
const gameLine = (id, player1, player2) =>
  `GameList Add ${id} ${player1} 1500 vs ${player2} 1600 6 600 10 0 0 30 1 0 0`;

const GAMES = [
  gameLine(101, "alice", "bob"),
  gameLine(102, "carol", "dave"),
  gameLine(103, "erin", "frank"),
];

/**
 * Stand in for playtak.com's websocket: after login, send each ongoing game
 * in a message of its own, `gapMs` apart, then the count online.
 */
async function mockPlaytakServer(page, gapMs, games = GAMES) {
  await page.routeWebSocket(
    (url) => String(url).includes("/ws"),
    (ws) => {
      ws.onMessage(async (message) => {
        if (!String(message).trim().startsWith("Login ")) {
          return;
        }
        ws.send("Welcome anon!");
        for (const line of games) {
          await new Promise((resolve) => setTimeout(resolve, gapMs));
          ws.send(line);
        }
        ws.send("Online 7");
      });
    }
  );
}

const fetchOngoingIDs = (page) =>
  page.evaluate(async () => {
    const games = await window.app.$store.dispatch(
      "game/FETCH_PLAYTAK_ONGOING_GAMES"
    );
    return games.map((game) => game.id);
  });

test("lists every ongoing game on the first fetch", async ({ page }) => {
  await mockPlaytakServer(page, 20);
  await page.goto("/");
  await page.waitForFunction(() => window.app && window.app.$store, null, {
    timeout: 30000,
  });

  expect(await fetchOngoingIDs(page)).toEqual([103, 102, 101]);
});

test("a fetch made while the games are arriving waits for all of them", async ({
  page,
}) => {
  await mockPlaytakServer(page, 40);
  await page.goto("/");
  await page.waitForFunction(() => window.app && window.app.$store, null, {
    timeout: 30000,
  });

  const lists = await page.evaluate(async () => {
    const fetchIDs = async () =>
      (
        await window.app.$store.dispatch("game/FETCH_PLAYTAK_ONGOING_GAMES")
      ).map((game) => game.id);
    const first = fetchIDs();
    // Midway through the games, after the first has arrived
    await new Promise((resolve) => setTimeout(resolve, 100));
    return Promise.all([first, fetchIDs()]);
  });

  expect(lists).toEqual([
    [103, 102, 101],
    [103, 102, 101],
  ]);
});

test("an empty list is answered at once, not on the timeout", async ({
  page,
}) => {
  await mockPlaytakServer(page, 20, []);
  await page.goto("/");
  await page.waitForFunction(() => window.app && window.app.$store, null, {
    timeout: 30000,
  });

  const { ids, ms } = await page.evaluate(async () => {
    const start = performance.now();
    const games = await window.app.$store.dispatch(
      "game/FETCH_PLAYTAK_ONGOING_GAMES"
    );
    return { ids: games.map((game) => game.id), ms: performance.now() - start };
  });

  expect(ids).toEqual([]);
  // (the fetch gives up waiting after 2200 ms)
  expect(ms).toBeLessThan(1500);
});

test("a count online sent before the login's welcome doesn't end the list", async ({
  page,
}) => {
  // playtak.com sends one when this guest was already logged in elsewhere:
  // logging the old connection out tells everyone the new count first.
  await page.routeWebSocket(
    (url) => String(url).includes("/ws"),
    (ws) => {
      ws.onMessage((message) => {
        if (!String(message).trim().startsWith("Login ")) {
          return;
        }
        ws.send("Online 7");
        ws.send("Welcome anon!");
        GAMES.forEach((line) => ws.send(line));
        ws.send("Online 7");
      });
    }
  );
  await page.goto("/");
  await page.waitForFunction(() => window.app && window.app.$store, null, {
    timeout: 30000,
  });

  expect(await fetchOngoingIDs(page)).toEqual([103, 102, 101]);
});

/** Answer `/v1/ratings/<name>` with `answer(name, timesAsked)`. */
async function mockRatings(page, answer) {
  const asked = [];
  await page.route("**/v1/ratings/*", (route) => {
    const name = decodeURIComponent(route.request().url().split("/").pop());
    asked.push(name);
    const { status, body } = answer(
      name,
      asked.filter((n) => n === name).length
    );
    return route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
  return (name) => asked.filter((n) => n === name).length;
}

const rated = (rating) => ({ status: 200, body: { rating } });
const BUSY = { status: 429, body: { error: "rate_limited" } };
const UNKNOWN = { status: 404, body: { error: "not_found" } };

const ratingsOfFirstGame = (page) =>
  page.evaluate(async () => {
    const [game] = await window.app.$store.dispatch(
      "game/FETCH_PLAYTAK_ONGOING_GAMES"
    );
    return [game.rating1, game.rating2];
  });

test("a rating the API turned away is asked for again", async ({ page }) => {
  // As the Go server sends it: no ratings in the list
  await mockPlaytakServer(page, 0, [
    "GameList Add 201 alice bob 6 600 10 0 0 30 1 0 0 0 0 0",
  ]);
  // The first round is over the API's limit
  const timesAsked = await mockRatings(page, (name, times) =>
    times === 1 ? BUSY : rated(name === "alice" ? 1700 : 1800)
  );
  await page.goto("/");
  await page.waitForFunction(() => window.app && window.app.$store, null, {
    timeout: 30000,
  });

  await expect
    .poll(() => ratingsOfFirstGame(page), { timeout: 10000 })
    .toEqual([1700, 1800]);
  expect([timesAsked("alice"), timesAsked("bob")]).toEqual([2, 2]);
});

test("a player the API doesn't know isn't asked about again", async ({
  page,
}) => {
  await mockPlaytakServer(page, 0, [
    "GameList Add 202 nobody busy 6 600 10 0 0 30 1 0 0 0 0 0",
  ]);
  const timesAsked = await mockRatings(page, (name) =>
    name === "nobody" ? UNKNOWN : BUSY
  );
  await page.goto("/");
  await page.waitForFunction(() => window.app && window.app.$store, null, {
    timeout: 30000,
  });

  // "busy" is asked about on every fetch, after "nobody": once it has been
  // asked twice, the second fetch has had its chance to ask about "nobody"
  await expect
    .poll(
      async () => {
        await ratingsOfFirstGame(page);
        return timesAsked("busy");
      },
      { timeout: 10000 }
    )
    .toBeGreaterThanOrEqual(2);
  expect(timesAsked("nobody")).toBe(1);
});
