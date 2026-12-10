// @ts-check
const { test, expect } = require("@playwright/test");
const { compressToEncodedURIComponent: compress } = require("lz-string");

/**
 * An embedded board has no drawing tools: no arrow or highlighter button,
 * and Shift-click, Ctrl-drag and C neither draw nor clear anything. A Shift
 * or Ctrl click is an ordinary click there.
 */

// Chrome refuses a framed app on another origin without this
test.use({
  launchOptions: {
    args: ["--disable-features=LocalNetworkAccessChecks"],
  },
});

async function openEmbed(page, baseURL) {
  // A different origin from the app (127.0.0.1 vs localhost), as a parent
  // site would be. Follows the configured server's port.
  const port = new URL(baseURL).port;
  await page.route(`http://localhost:${port}/embed-host`, (route) =>
    route.fulfill({
      contentType: "text/html",
      body:
        "<script>window.replies = [];" +
        'window.addEventListener("message", ({ data }) => ' +
        "window.replies.push(data));</script>" +
        '<iframe id="embed" style="width:900px;height:700px" ' +
        `src="http://127.0.0.1:${port}/${compress(
          '[Size "5"]\n\n1. a1 e5'
        )}"></iframe>`,
    })
  );
  await page.goto(`http://localhost:${port}/embed-host`);
  await page.waitForFunction(() =>
    window.replies.some((r) => r.action === "GAME_STATE")
  );
  const frame = page.frame({ url: /127\.0\.0\.1/ });
  if (!frame) throw new Error("no embed frame");
  await frame.waitForFunction(() => window.app && window.app.$store);
  return frame;
}

const marks = (frame) =>
  frame.evaluate(() => {
    const g = window.app.$store.state.game;
    return {
      squares: Object.keys(g.tempHighlighterSquares).concat(
        Object.keys(g.highlighterSquares)
      ),
      arrows: g.tempHighlighterArrows.length + g.highlighterArrows.length,
      arrowsEnabled: g.arrowsEnabled,
    };
  });

test("an embedded board has no drawing tools or modifier shortcuts", async ({
  page,
  baseURL,
}) => {
  const frame = await openEmbed(page, baseURL || "http://localhost:8081");
  expect(await frame.evaluate(() => window.app.$store.state.ui.embed)).toBe(
    true
  );

  // No arrow or highlighter button
  // (the board's other toggles are there, so the check can see buttons)
  await expect(frame.locator(".q-page-sticky .q-btn").first()).toBeVisible();
  await expect(frame.locator(".mdi-arrow-top-right")).toHaveCount(0);
  await expect(frame.locator(".mdi-format-color-highlight")).toHaveCount(0);

  const center = async (coord) => {
    const box = await frame
      .locator(`.square[data-coord="${coord}"]`)
      .boundingBox();
    if (!box) throw new Error("no square " + coord);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };

  // Shift-click draws no highlight
  const b3 = await center("b3");
  await page.keyboard.down("Shift");
  await page.mouse.click(b3.x, b3.y);
  await page.keyboard.up("Shift");

  // Ctrl-drag draws no arrow
  const a2 = await center("a2");
  const d2 = await center("d2");
  await page.keyboard.down("Control");
  await page.mouse.move(a2.x, a2.y);
  await page.mouse.down();
  await page.mouse.move(d2.x, d2.y, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Control");

  // A turns nothing on
  await page.keyboard.press("a");

  expect(await marks(frame)).toEqual({
    squares: [],
    arrows: 0,
    arrowsEnabled: false,
  });
  await expect(frame.locator("svg.annotation-overlay")).toHaveCount(0);
});
