// @ts-check
const { test, expect } = require("@playwright/test");
const { openApp, loadPTN } = require("./helpers");

/**
 * Engines leave the * off a move that smashes a wall. Every line of theirs
 * gets it wherever the line has one, against the walls standing by then.
 */

// White's capstone on b2, black's wall on c2, white to play
const TPS = "x5/x5/x5/x,1C,2S,x2/x5 1 5";
const PTN = `[Size "5"]\n[TPS "${TPS}"]\n\n`;

const suggestions = (page) =>
  page.evaluate(() => {
    const store = window.app.$store;
    return store.getters["game/suggestions"](store.state.game.position.tps).map(
      (s) => [s.ply, ...s.followingPlies].map((ply) => ply.text)
    );
  });

const withLine = (line) =>
  PTN + `{name:"Tiltak" +0.1/10 100000 nodes 1000ms pv> ${line}}\n`;

test("every smash in a line is marked", async ({ page }) => {
  await openApp(page);
  // c2 is smashed at once; the wall black then places on d2, two plies on
  await loadPTN(page, withLine("b2> Sd2 c2> a1"));
  expect(await suggestions(page)).toEqual([["b2>*", "Sd2", "c2>*", "a1"]]);
});

test("only a lone capstone landing on a wall is a smash", async ({ page }) => {
  await openApp(page);
  // Onto an empty square, then onto flats
  await loadPTN(page, withLine("b2< a1 a2- b1 1a1>"));
  expect(await suggestions(page)).toEqual([["b2<", "a1", "a2-", "b1", "a1>"]]);
  // Back onto the wall it flattened
  await loadPTN(page, withLine("b2> a1 1c2< a2 b2>"));
  expect(await suggestions(page)).toEqual([["b2>*", "a1", "c2<", "a2", "b2>"]]);
});

test("a line that already has the * keeps just one", async ({ page }) => {
  await openApp(page);
  await loadPTN(page, withLine("b2>* a1"));
  expect(await suggestions(page)).toEqual([["b2>*", "a1"]]);
});

test("a capstone dropping pieces on its way to a wall is marked", async ({
  page,
}) => {
  await openApp(page);
  const tps =
    "x,1,2,x,1C,1/x,2,2,112,x2/121S,2,21,2212C,21,2/21,2,221S,x,21,x/1,1,21,1,x2/2,1,2,x3 2 28";
  await loadPTN(
    page,
    `[Size "6"]\n[TPS "${tps}"]\n\n{name:"Syntaks" +0.1/10 100000 nodes 1000ms pv> 3d4<111 a2}\n`
  );
  expect(await suggestions(page)).toEqual([["3d4<111*", "a2"]]);
});
