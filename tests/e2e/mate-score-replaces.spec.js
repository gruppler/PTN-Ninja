// @ts-check
const { test, expect } = require("@playwright/test");

/**
 * A forced win or loss replaces older analysis whatever its depth and node
 * count, and gives way only to a shorter one, never to an estimate.
 */
const note = (score, nodes, depth = 10) =>
  `name:"Tiltak" ${score}/${depth} ${nodes} nodes 1000ms pv> a1 b1`;

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(
    () =>
      window.app &&
      window.app.$store &&
      window.app.$store.state.game.list.length > 0,
    null,
    { timeout: 30000 }
  );
});

const superior = (page, newNote, oldNote) =>
  page.evaluate(
    ([newNote, oldNote]) =>
      window.app.$store.getters["analysis/bot"].isNoteSuperior(
        newNote,
        oldNote
      ),
    [newNote, oldNote]
  );

test("saved notes: a mate score needs no more nodes, only to be shorter", async ({
  page,
}) => {
  const estimate = note("+0.5", 500000);
  const mate5 = note("+100 score:W5", 20000, 9);
  const mate3 = note("+100 score:W3", 1000, 5);
  const loss4 = note("-100 score:L4", 800, 5);

  // Fewer nodes, but a proof
  expect(await superior(page, mate5, estimate)).toBe(true);
  // A shorter mate beats a longer one, and not the other way round
  expect(await superior(page, mate3, mate5)).toBe(true);
  expect(await superior(page, note("+100 score:W5", 900000, 20), mate3)).toBe(
    false
  );
  // The same length falls back to nodes
  expect(await superior(page, note("+100 score:W3", 2000, 5), mate3)).toBe(
    true
  );
  expect(await superior(page, note("+100 score:W3", 500, 5), mate3)).toBe(
    false
  );
  // A bound on a road's length is read with its ≤, and compares by it
  expect(
    await superior(
      page,
      note("+100 score:R≤4", 100, 7),
      note("+100 score:R≤6", 90000, 11)
    )
  ).toBe(true);
  expect(
    await superior(
      page,
      note("+100 score:R≤6", 90000, 11),
      note("+100 score:R≤4", 100, 7)
    )
  ).toBe(false);
  // A win against a loss is left to the usual rules
  expect(await superior(page, loss4, mate5)).toBe(false);
  // An estimate never replaces a proof, however large its search
  expect(await superior(page, note("+0.9", 9000000, 30), mate5)).toBe(false);
  // Estimates compare as before
  expect(await superior(page, note("+0.4", 1000), estimate)).toBe(false);
});

test("results: a mate found with fewer nodes replaces an earlier estimate", async ({
  page,
}) => {
  const shown = await page.evaluate(() => {
    const store = window.app.$store;
    const bot = store.getters["analysis/bot"];
    const tps = store.state.game.position.tps;
    const result = (extra) => ({
      tps,
      suggestions: [{ pv: ["a1"], time: 100, evaluation: 50, ...extra }],
    });
    const scores = [];
    const read = () => {
      const stored = (store.state.analysis.botPositions[bot.id] || {})[tps];
      scores.push(stored && stored[0] ? stored[0].scoreText || "cp" : null);
    };
    bot.onSearchStart && bot.onSearchStart();
    bot.storeResults(result({ depth: 12, nodes: 500000 }));
    read();
    // A new search of the same position, with fewer nodes, finds a mate
    bot.onSearchStart && bot.onSearchStart();
    bot.storeResults(
      result({ depth: 5, nodes: 1000, evaluation: 100, scoreText: "W3" })
    );
    read();
    // And a later, bigger search that finds only a longer one does not
    bot.onSearchStart && bot.onSearchStart();
    bot.storeResults(
      result({ depth: 4, nodes: 900, evaluation: 100, scoreText: "W5" })
    );
    read();
    // Nor does a bigger search that finds no mate at all
    bot.onSearchStart && bot.onSearchStart();
    bot.storeResults(result({ depth: 20, nodes: 9000000 }));
    read();
    return { scores };
  });
  expect(shown.scores).toEqual(["cp", "W3", "W3", "W3"]);
});
