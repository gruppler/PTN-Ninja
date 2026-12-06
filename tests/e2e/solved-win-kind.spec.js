// @ts-check
const { test, expect } = require("@playwright/test");

/**
 * A solved score says how the game ends, read off the engine's line: R for
 * a road, F for flats. A road at the end of the line isn't always a road
 * win: when the flat win was right there, and the road only happened because
 * of it (a gaelet), the score is an F.
 */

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

const scoreText = (page, tps, pv, score = "W2") =>
  page.evaluate(
    ([tps, pv, score]) =>
      window.app.$store.getters["analysis/bot"].solvedScoreText(score, pv, tps),
    [tps, pv, score]
  );

test("a road with room left on the board is a road win", async ({ page }) => {
  expect(await scoreText(page, "x4/x4/2,2,x2/1,1,1,x 1 5", ["d1"], "W1")).toBe(
    "R1"
  );
  expect(
    await scoreText(page, "x4/2,x3/2,2,x2/1,1,1,x 2 6", ["a4", "d1"])
  ).toBe("R2");
  // Played at once, a road is a road, even on the last square
  expect(
    await scoreText(page, "2,1,2,1/1,2,1,2/2,1,2,1/1,1,1,x 1 9", ["d1"], "W1")
  ).toBe("R1");
});

test("a line that ends on flats is a flat win", async ({ page }) => {
  expect(
    await scoreText(page, "2,1,2,1/1,2,1,2/1,1,2,x/1,1,2,x 2 9", ["d2", "d1"])
  ).toBe("F2");
});

test("a road that the flat win forces is a flat win", async ({ page }) => {
  // The winning road is also the last square, with white ahead on flats
  expect(
    await scoreText(page, "1,2,1,2/2,1,2,1/1,2,x,1/1,1,1,x 2 9", ["c2", "d1"])
  ).toBe("F2");
  // Two squares left, white ahead: blocking the road loses on flats, so
  // black moves a stack instead, and white takes the road
  const dodge = "2,1,2,1/1,2,1,2/2,1,2,x/1,1,x,1 2 9";
  expect(await scoreText(page, dodge, ["a4>", "c1"])).toBe("F2");
  // Whatever the engine's own marker says
  expect(await scoreText(page, dodge, ["a4>", "c1", "R-0"])).toBe("F2");
});

test("a road is a road win when the flats wouldn't have won", async ({
  page,
}) => {
  // The same shape with black ahead on flats: only the road wins
  expect(
    await scoreText(page, "2,2,2,1/2,2,1,2/2,1,2,x/1,1,x,1 2 9", ["a4>", "c1"])
  ).toBe("R2");
});
