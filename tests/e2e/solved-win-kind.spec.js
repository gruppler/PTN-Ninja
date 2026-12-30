// @ts-check
const { test, expect } = require("@playwright/test");
const { compressToEncodedURIComponent: compress } = require("lz-string");

/**
 * A solved score says how the game ends, read off the engine's line: R for
 * a road, F for flats. A road at the end of the line isn't always a road
 * win: when the flat win was right there, and the road only happened because
 * of it (a gaelet), the score is an F.
 */

// Chrome refuses a framed app on another origin without this
test.use({
  launchOptions: {
    args: ["--disable-features=LocalNetworkAccessChecks"],
  },
});

const scoreText = (page, tps, pv, score = "W2") =>
  page.evaluate(
    ([tps, pv, score]) =>
      window.app.$store.getters["analysis/bot"].solvedScoreText(score, pv, tps),
    [tps, pv, score]
  );

// Two squares left, white ahead: blocking the road loses on flats, so black
// moves a stack instead, and white takes the road
const DODGE = "2,1,2,1/1,2S,1,2/2,1,2,x/1,1,x,1 2 9";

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
  // A road counts as a road win until the tak checker's wasm has loaded
  await expect.poll(() => scoreText(page, DODGE, ["a4>", "c1"])).toBe("F2");
});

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
  expect(await scoreText(page, DODGE, ["a4>", "c1"])).toBe("F2");
  // Whatever the engine's own marker says
  expect(await scoreText(page, DODGE, ["a4>", "c1", "R-0"])).toBe("F2");
});

test("a road is a road win when the flats wouldn't have won", async ({
  page,
}) => {
  // The same shape with black ahead on flats: only the road wins
  expect(
    await scoreText(page, "2,2,2,1/2,2S,1,2/2,1,2,x/1,1,x,1 2 9", ["a4>", "c1"])
  ).toBe("R2");
});

test("a road nothing could stop is a road win, whatever the flats", async ({
  page,
}) => {
  // White threatens both a4 and d1, and takes the road with their last piece
  // on the last square, well ahead on flats
  expect(
    await scoreText(page, "x,1S,1S,1S/1,1S,1S,1S/1,1S,1S,1S/1,1,1,x 2 15", [
      "a4",
      "d1",
    ])
  ).toBe("R2");
  // Two squares left and white ahead, but blocking c1 only lets white capture
  // b3 for a road there
  expect(
    await scoreText(page, "2,1,2,1/1,2,1,2/2,1,2,x/1,1,x,1 2 9", ["a4>", "c1"])
  ).toBe("R2");
});

test("a road is a road win when the loser could only end the game on flats", async ({
  page,
}) => {
  // A tinue by material extortion: white's last piece would block a2, but it
  // ends the game on flats there and then
  expect(
    await scoreText(
      page,
      "2,x3,21S,x/2,x2,12,1,x/2,2,2S,x,1111121C,x/2,2S,211121S,x,2,1112S/1S,x,1212S,221,11,112S/12C,1,x,1112,x,1 2 53",
      ["a1+*", "3d2-", "2a2-", "6e4-114", "a2"],
      "W3"
    )
  ).toBe("R3");
  // Filling d4 loses on flats at once, so uncovering white's road instead
  // puts nothing off
  expect(
    await scoreText(page, "2,1,2,x/1,2,1,2/1,1,2,1/1,1,12,1 2 9", ["c1+"], "L1")
  ).toBe("R1");
  // With the board still open, it's only a blunder
  expect(await scoreText(page, "x4/x4/x4/1,1,12,1 2 5", ["c1+"], "L1")).toBe(
    "R1"
  );
});

test.describe("in an embed", () => {
  test("a host's solved score says how the game ends", async ({
    page,
    baseURL,
  }) => {
    // The host page is on localhost, and the app on 127.0.0.1
    const host = new URL("/embed-host", baseURL).href;
    const app = new URL(baseURL);
    app.hostname = "127.0.0.1";
    const checkerLoads = [];
    await page.route(host, (route) =>
      route.fulfill({
        contentType: "text/html",
        body:
          "<script>window.replies = [];" +
          'window.addEventListener("message", ({ data }) => ' +
          "window.replies.push(data));</script>" +
          '<iframe id="embed" style="width:900px;height:700px" ' +
          `src="${app.origin}/${compress(
            `[Size "4"]\n[TPS "${DODGE}"]\n\n`
          )}&showToolbarAnalysis=true"></iframe>`,
      })
    );
    await page.goto(host);
    page.on("request", (request) => {
      if (request.url().includes("tak_checker_bg")) {
        checkerLoads.push(request.url());
      }
    });
    await page.waitForFunction(() =>
      window.replies.some((r) => r.action === "GAME_STATE")
    );
    const frame = page.frameLocator("#embed");
    const analyze = (pv, scoreText) =>
      page.evaluate(
        ([pv, scoreText]) => {
          const suggestion = { pv, evaluation: 100, scoreText };
          document.getElementById("embed").contentWindow.postMessage(
            {
              action: "SET_ANALYSIS",
              value: { ...suggestion, suggestions: [suggestion] },
            },
            "*"
          );
        },
        [pv, scoreText]
      );
    const bar = frame.locator(".toolbar-analysis").first();

    // A line that stops short doesn't say
    await analyze(["a4>"], "W4");
    await expect(bar).toContainText("W4");
    expect(checkerLoads).toEqual([]);

    // The first to need the checker loads it
    await analyze(["a4>", "c1"], "W2");
    await expect(bar).toContainText("F2");
    expect(checkerLoads).toHaveLength(1);
  });
});
