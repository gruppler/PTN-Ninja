// @ts-check
const { test, expect, loadPTN } = require("./helpers");

/**
 * An engine that reports both centipieces and WDL has both shown in its list
 * items, one over the other: the selected Evaluation Type, then the other.
 * Centipieces are also shown under a percentage worked out from them.
 */

const PTN = `[Size "6"]
[Komi "2"]

1. a6 {name:"Both" wdl:60,10,30 cp:45 +30/12 1000 nodes 10ms pv> f6 d4} {name:"CpOnly" cp:-120 -40/8 2000 nodes 20ms pv> a1 d2} {name:"WdlOnly" wdl:20,20,60 -40/8 2000 nodes 20ms pv> b1 d2} f1
`;

/** Each engine's numbers on the Saved tab, as "first" or "first | second" */
async function numbers(page, evalType) {
  await page.evaluate(async (evalType) => {
    const store = window.app.$store;
    await store.dispatch("ui/SET_UI", ["showText", true]);
    await store.dispatch("ui/SET_UI", ["textTab", "notes"]);
    await store.dispatch("analysis/SET", ["evalType", evalType]);
    await store.dispatch("game/FIRST");
    await store.dispatch("game/NEXT", { times: 1 });
  }, evalType);
  const items = page.locator(".analysis-item:not(:has(.bot-name))");
  await expect(items).toHaveCount(3);
  return items.evaluateAll((items) =>
    items.map((item) =>
      [...item.querySelectorAll(".player-numbers")]
        .map((group) =>
          [...group.children].map((number) => number.textContent).join(" ")
        )
        .join(" | ")
    )
  );
}

test.describe("an engine's centipieces and WDL", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await loadPTN(page, PTN);
  });

  test.afterEach(async ({ page }) => {
    await page.evaluate(() =>
      window.app.$store.dispatch("analysis/SET", ["evalType", "advantage"])
    );
  });

  test("are both shown, the selected type first", async ({ page }) => {
    expect(await numbers(page, "cp")).toEqual([
      "+0.45 | 60% 10% 30%",
      "-1.20",
      "40%",
    ]);
    expect(await numbers(page, "wdl")).toEqual([
      "60% 10% 30% | +0.45",
      "0% 100% | -1.20",
      "20% 20% 60%",
    ]);
  });

  test("with Advantage selected, centipieces follow the percentage", async ({
    page,
  }) => {
    expect(await numbers(page, "advantage")).toEqual([
      "30% | +0.45",
      "100% | -1.20",
      "40%",
    ]);
  });

  test("are stacked, one over the other", async ({ page }) => {
    await numbers(page, "wdl");
    const groups = page
      .locator(".analysis-item:not(:has(.bot-name))")
      .first()
      .locator(".player-numbers");
    const first = await groups.nth(0).boundingBox();
    const second = await groups.nth(1).boundingBox();
    expect(Math.round(second.x)).toBe(Math.round(first.x));
    expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
    // The same size and weight, and as small alone as in a pair
    const style = (locator) =>
      locator.evaluate((el) => {
        const { fontSize, fontWeight, opacity } = getComputedStyle(el);
        return { fontSize, fontWeight, opacity };
      });
    expect(await style(groups.nth(1))).toEqual(await style(groups.nth(0)));
    const single = page
      .locator(".analysis-item:not(:has(.bot-name))")
      .nth(2)
      .locator(".player-numbers");
    await expect(single).toHaveCount(1);
    expect(await style(single)).toEqual(await style(groups.nth(0)));
    await page.screenshot({
      path: "test-results/both-scores.png",
      clip: { x: 1100, y: 250, width: 300, height: 560 },
    });
  });
});
