// @ts-check
const { test, expect, openApp, loadPTN } = require("./helpers");

/**
 * Align Moves in Columns: player 2's moves start at the same place in every
 * row of the PTN panel, right of player 1's longest move.
 */

const PTN = `[Size "5"]

1. a1 e5
2. c3 Cd4 {a note}
3. b2 d3
4. b2> Sb3
5. 2c2+?? b4!

{1-3w_x}
3. d2 d1

{3-2b_y}
3. -- a3
4. a4 a5
`;

const setUI = (page, key, value) =>
  page.evaluate(
    ([key, value]) => window.app.$store.dispatch("ui/SET_UI", [key, value]),
    [key, value]
  );

// Each row with a second move: how many branches deep it is, where the
// second move starts, and whether it is on the first one's line
const rows = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("#ptn-scroll-area .move-wrapper")]
      .map((row) => {
        const [first, second] = row.querySelectorAll(".ptn.ply, .ptn.nop");
        if (!second) return null;
        const a = first.getBoundingClientRect();
        const b = second.getBoundingClientRect();
        return {
          depth: row.querySelectorAll(".depth-indicator").length,
          left: Math.round(b.left * 2) / 2,
          gap: b.left - a.right,
          sameLine: b.top < a.bottom,
        };
      })
      .filter(Boolean)
  );

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await setUI(page, "showPTN", true);
  await loadPTN(page, PTN);
});

for (const [name, showAllBranches, inlineBranches] of [
  ["Current Branch", false, false],
  ["Inline Branches", true, true],
  ["All Branches", true, false],
]) {
  test(`player 2's moves line up in ${name}`, async ({ page }) => {
    await setUI(page, "showAllBranches", showAllBranches);
    await setUI(page, "inlineBranches", inlineBranches);

    // Off, they follow player 1's moves
    await setUI(page, "alignMoveColumns", false);
    await expect
      .poll(async () => new Set((await rows(page)).map((r) => r.left)).size)
      .toBeGreaterThan(1);

    await setUI(page, "alignMoveColumns", true);
    await expect
      .poll(async () => {
        const byDepth = {};
        (await rows(page)).forEach(({ depth, left }) => {
          byDepth[depth] = byDepth[depth] || new Set();
          byDepth[depth].add(left);
        });
        return Math.max(...Object.values(byDepth).map((lefts) => lefts.size));
      })
      .toBe(1);
    const all = await rows(page);
    expect(all.length).toBeGreaterThan(3);
    all.forEach(({ gap, sameLine }) => {
      expect(gap).toBeGreaterThanOrEqual(-0.5);
      expect(sameLine).toBe(true);
    });
  });
}
