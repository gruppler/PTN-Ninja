// @ts-check
const { test, expect } = require("@playwright/test");
const { compressToEncodedURIComponent: compress } = require("lz-string");

/**
 * An embedded board has no annotation mode: no button, H and A turn nothing on,
 * and the annotations its PTN holds stay hidden, as they are outside the
 * mode.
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
          '[Size "5"]\n\n1. a1 e5 {draw: c3=#ff0000 a2+2=#0000ff}'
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
    const store = window.app.$store;
    const { squares, arrows } = store.getters["game/positionAnnotations"];
    return {
      squares: Object.keys(squares),
      arrows: arrows.map(({ from, to }) => from + ">" + to),
      annotating:
        store.state.game.highlighterEnabled || store.state.game.arrowsEnabled,
      shown: store.getters["game/visibleHighlighterArrows"].length,
    };
  });

test("an embedded board has no annotation mode, so it hides its annotations", async ({
  page,
  baseURL,
}) => {
  const frame = await openEmbed(page, baseURL || "http://localhost:8081");
  expect(await frame.evaluate(() => window.app.$store.state.ui.embed)).toBe(
    true
  );

  // No annotation button
  // (the board's other toggles are there, so the check can see buttons)
  await expect(frame.locator(".q-page-sticky .q-btn").first()).toBeVisible();
  await expect(frame.locator(".mdi-arrow-top-right")).toHaveCount(0);
  await expect(frame.locator(".mdi-format-color-highlight")).toHaveCount(0);

  // At the last position, whose annotations the PTN holds (an embed opens
  // at the start of the game)
  await page.evaluate(() =>
    document
      .getElementById("embed")
      .contentWindow.postMessage({ action: "LAST" }, "*")
  );
  await expect
    .poll(() => marks(frame))
    .toEqual({
      squares: ["c3"],
      arrows: ["a2>a4"],
      annotating: false,
      shown: 0,
    });
  await expect(frame.locator("svg.annotation-overlay")).toHaveCount(0);
  await expect(frame.locator('.square[data-coord="c3"]')).not.toHaveClass(
    /highlighted/
  );

  // H and A turn nothing on, and C clears nothing
  await frame.locator("body").evaluate(() => document.activeElement?.blur());
  for (const key of ["h", "a", "c"]) {
    await page.keyboard.press(key);
  }
  expect(await marks(frame)).toEqual({
    squares: ["c3"],
    arrows: ["a2>a4"],
    annotating: false,
    shown: 0,
  });
});
