// @ts-check
const { test, expect } = require("@playwright/test");

/**
 * The no-edge swap opening: a swap opening in which player 1 may not place
 * the opponent's first flat on an edge of the board. Player 2's first move,
 * and every move after, is as in any swap opening.
 *
 * An engine that declares `option name NoEdge type check` is told per game
 * whether the Opening tag asks for it, and the option isn't offered to the
 * user. The engine is simulated: `send` is recorded, and replies are fed to
 * `handleResponse`.
 */

const META = {
  name: "No Edge Test",
  author: "Test",
  connection: { address: "localhost", port: 1, ssl: false },
  limitTypes: { depth: { min: 1, max: 100, step: 1 } },
  options: {},
  presetOptions: {},
};

async function openGame(page, ptn, name = "No Edge") {
  await page.goto("/");
  await page.waitForFunction(() => window.app && window.app.$game, null, {
    timeout: 60000,
  });
  await page.evaluate(
    async ({ ptn, name }) => {
      await window.app.$store.dispatch("game/ADD_GAME", { ptn, name });
    },
    { ptn, name }
  );
  await page.waitForFunction(
    (name) => window.app.$store.state.game.name === name,
    name
  );
}

const valid = (page, coord) =>
  page.evaluate((coord) => window.app.$game.board.isValidSquare(coord), coord);

const insert = (page, ply) =>
  page.evaluate(async (ply) => {
    try {
      await window.app.$store.dispatch("game/INSERT_PLY", ply);
    } catch (error) {
      // Refused
    }
    return window.app.$game.plies.map((p) => p.text);
  }, ply);

test.describe("no-edge swap opening", () => {
  test("player 1's first flat keeps off the edges; player 2's needn't", async ({
    page,
  }) => {
    await openGame(page, '[Size "5"]\n[Opening "no-edge swap"]\n');
    expect(
      await page.evaluate(() => window.app.$store.state.game.config)
    ).toMatchObject({ openingNoEdge: true, openingSwap: true });

    // Edges and corners are out, the rest is in
    for (const coord of ["a1", "c1", "e3", "a5", "e5", "c5"]) {
      expect(await valid(page, coord), coord).toBe(false);
    }
    for (const coord of ["b2", "c3", "d4", "b4"]) {
      expect(await valid(page, coord), coord).toBe(true);
    }
    expect(await insert(page, "a1")).toEqual([]);
    expect(await insert(page, "b2")).toEqual(["b2"]);

    // Player 2 places player 1's flat anywhere that's empty
    expect(await valid(page, "a1")).toBe(true);
    expect(await valid(page, "b2")).toBe(false);
    expect(await insert(page, "a1")).toEqual(["b2", "a1"]);
    // As does everyone from then on
    expect(await valid(page, "e5")).toBe(true);
    expect(await insert(page, "e5")).toEqual(["b2", "a1", "e5"]);
  });

  test("an ordinary swap opening has no such rule", async ({ page }) => {
    await openGame(page, '[Size "5"]\n[Opening "swap"]\n', "Swap");
    expect(await valid(page, "a1")).toBe(true);
    expect(await insert(page, "a1")).toEqual(["a1"]);
  });

  test("the opening is offered for a game, by name", async ({ page }) => {
    await openGame(page, '[Size "5"]\n[Opening "no-edge swap"]\n');
    expect(
      await page.evaluate(() => window.app.$t("openings.no-edge swap"))
    ).toBe("No-Edge Swap");
    expect(await page.evaluate(() => window.app.$game.tag("opening"))).toBe(
      "no-edge swap"
    );
  });
});

async function setUpEngine(page, { opening, supported }) {
  await openGame(
    page,
    `[Size "6"]\n[Opening "${opening}"]\n\n1. b2 f6\n2. b1 e6\n`,
    "Engine " + opening
  );
  await page.evaluate(
    async ({ meta, supported }) => {
      const store = window.app.$store;
      await store.dispatch("analysis/SAVE_BOT", { id: "no-edge-test", meta });
      store.commit("analysis/SET", ["botID", "no-edge-test"]);
      const bot = store.getters["analysis/bot"];
      window.__sent = [];
      bot.send = (line) => window.__sent.push(line);
      bot.setMeta({ options: {} });
      bot.setState({ isConnected: true, isTeiOk: true, isReady: true });
      if (supported) {
        bot.handleResponse("option name NoEdge type check default false");
      }
      window.__bot = bot;
    },
    { meta: META, supported }
  );
}

/** Start a search on the last ply of the main line and return what was sent */
async function search(page) {
  return page.evaluate(async () => {
    const plies = window.app.$game.plies.filter((ply) => !ply.branch);
    const ply = plies[plies.length - 1];
    const bot = window.__bot;
    bot.searchPosition(6, 0, ply.tpsAfter, ply.id, true);
    // The engine answers the isready sent with the new game
    bot.handleResponse("readyok");
    return window.__sent;
  });
}

test.describe("NoEdge engine option", () => {
  test("is told the opening, and not shown as a user option", async ({
    page,
  }) => {
    await setUpEngine(page, { opening: "no-edge swap", supported: true });
    expect(
      await page.evaluate(() => Object.keys(window.__bot.meta.options))
    ).toEqual([]);

    const lines = await search(page);
    const option = lines.indexOf("setoption name NoEdge value true");
    const position = lines.findIndex((l) => l.startsWith("position"));
    expect(option).toBeGreaterThanOrEqual(0);
    expect(position).toBeGreaterThan(option);
    expect(lines[position]).toBe("position startpos moves b2 f6 b1 e6");
  });

  test("is turned off for an ordinary opening", async ({ page }) => {
    await setUpEngine(page, { opening: "swap", supported: true });
    const lines = await search(page);
    expect(lines).toContain("setoption name NoEdge value false");
  });

  test("an engine without the option isn't sent it", async ({ page }) => {
    await setUpEngine(page, { opening: "no-edge swap", supported: false });
    const lines = await search(page);
    expect(lines.some((l) => /NoEdge/i.test(l))).toBe(false);
    expect(lines.some((l) => l.startsWith("position"))).toBe(true);
  });
});
