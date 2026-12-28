// @ts-check
const { test, expect, openApp, loadPTN } = require("./helpers");

/**
 * Which of the opening explorer's databases a game is looked up in, by its
 * opening. The server lists a database's opening; those for no-edge swap may
 * not exist, and then the standard ones do, without the first moves that the
 * opening doesn't allow. The server is simulated.
 */

const DATABASES = [
  { size: 5, opening: "swap", min_rating: 1500, include_bot_games: true },
  {
    size: 5,
    opening: "double black stack",
    min_rating: 1200,
    include_bot_games: true,
  },
];
const NO_EDGE = {
  size: 5,
  opening: "no-edge swap",
  min_rating: 1200,
  include_bot_games: true,
};

const FIRST_MOVES = ["a1", "a2", "b2", "b3", "c3"];
const REPLIES = ["a1", "e5", "c3"];
const game = (playtak_id, next_move) => ({
  playtak_id,
  next_move,
  white: { name: "White", rating: 1800 },
  black: { name: "Black", rating: 1700 },
  result: "R-0",
  date: "2026-01-01T00:00:00",
  komi: 2,
  tournament: false,
});

// Simulates the server, and gives the lookups made: the database and the
// most moves asked for
async function serve(page, databases) {
  const lookups = [];
  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
  };
  await page.route(/takexplorer/, (route) => {
    const request = route.request();
    const url = request.url();
    if (request.method() === "OPTIONS") {
      return route.fulfill({ status: 204, headers });
    }
    if (url.includes("/databases")) {
      return route.fulfill({ headers, json: databases });
    }
    const settings = request.postDataJSON();
    lookups.push({
      id: Number(url.match(/opening\/(\d+)\//)[1]),
      moves: settings.max_suggested_moves,
    });
    return route.fulfill({
      headers,
      json: {
        settings,
        moves: (/x5%2Fx5%2Fx5%2Fx5%2Fx5/.test(url) ? FIRST_MOVES : REPLIES).map(
          (ptn) => ({ ptn, white: 3, black: 2, draw: 1 })
        ),
        games: [game(1, "a1"), game(2, "b2")],
      },
    });
  });
  return lookups;
}

const open = async (page, opening) => {
  await openApp(page);
  await loadPTN(page, `[Size "5"]\n[Opening "${opening}"]\n\n`);
  await page.evaluate(() =>
    window.app.$store.commit("analysis/SET", ["analysisSource", "openings"])
  );
};

const moves = (page) =>
  page.evaluate(() =>
    (window.app.$store.state.analysis.currentOpeningMoves || []).map(
      (move) => move.ply.text
    )
  );

test("a no-edge game uses the standard games that open off the edges", async ({
  page,
}) => {
  const lookups = await serve(page, DATABASES);
  await open(page, "no-edge swap");
  await expect.poll(() => moves(page)).toEqual(["b2", "b3", "c3"]);
  const last = lookups[lookups.length - 1];
  expect(last.id).toBe(0);
  expect(last.moves).toBeGreaterThanOrEqual(20);

  // Player 2 may place on an edge, so nothing is left out from then on
  await page.evaluate(() =>
    window.app.$store.dispatch("game/INSERT_PLY", "b2")
  );
  await expect.poll(() => moves(page)).toEqual(REPLIES);
});

test("a no-edge game uses a database of its own if there is one", async ({
  page,
}) => {
  const lookups = await serve(page, [...DATABASES, NO_EDGE]);
  await open(page, "no-edge swap");
  await expect.poll(() => moves(page)).toEqual(["b2", "b3", "c3"]);
  expect(lookups[lookups.length - 1].id).toBe(2);
});

test("a standard game keeps every first move", async ({ page }) => {
  const lookups = await serve(page, [...DATABASES, NO_EDGE]);
  await open(page, "swap");
  await expect.poll(() => moves(page)).toContain("a1");
  expect(lookups[lookups.length - 1].id).toBe(0);
});
