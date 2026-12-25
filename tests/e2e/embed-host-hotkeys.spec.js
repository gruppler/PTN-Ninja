// @ts-check
// What an embed's host needs for hotkeys of its own: the hovered square
// (HOVER_SQUARE), keys left to it (hostKeys), and hearing of the moves it
// makes with SELECT_PIECE and SELECT_SQUARE.
const { test, expect } = require("@playwright/test");
const { compressToEncodedURIComponent: compress } = require("lz-string");

// Chrome refuses a framed app on another origin without this
test.use({
  launchOptions: {
    args: ["--disable-features=LocalNetworkAccessChecks"],
  },
});

const PTN = '[Size "5"]\n\n1. a1 e5\n2. c2 c4';

async function openEmbed(page, baseURL, params = "") {
  const host = new URL("/embed-host", baseURL).href;
  // Another origin than the host's, so that the app answers its parent
  const app = new URL(baseURL);
  app.hostname = "127.0.0.1";
  await page.route(host, (route) =>
    route.fulfill({
      contentType: "text/html",
      body:
        "<script>window.replies = [];" +
        'window.addEventListener("message", ({ data }) => ' +
        "window.replies.push(data));</script>" +
        '<iframe id="embed" style="width:900px;height:700px" ' +
        `src="${app.origin}/${compress(PTN)}&ply=3!${params}"></iframe>`,
    })
  );
  await page.goto(host);
  await page.waitForFunction(() =>
    window.replies.some((r) => r.action === "READY")
  );
  await expect(square(page, "c4")).toBeVisible();
}

const square = (page, coord) =>
  page.frameLocator("#embed").locator(`.square[data-coord="${coord}"]`);

const send = (page, action, value) =>
  page.evaluate(
    ({ action, value }) =>
      document
        .getElementById("embed")
        .contentWindow.postMessage({ action, value }, "*"),
    { action, value }
  );

const heard = (page, action) =>
  page.evaluate(
    (action) =>
      window.replies.filter((r) => r.action === action).map((r) => r.value),
    action
  );

const last = async (page, action) => (await heard(page, action)).pop();

const plies = async (page) =>
  (await heard(page, "INSERT_PLY")).map((ply) => String(ply));

test("the hovered square is reported, disabled board or not", async ({
  page,
  baseURL,
}) => {
  await openEmbed(page, baseURL, "&disableBoard=true");
  await square(page, "b3").hover();
  await expect.poll(() => last(page, "HOVER_SQUARE")).toBe("b3");
  await square(page, "d3").hover();
  await expect.poll(() => last(page, "HOVER_SQUARE")).toBe("d3");
  // Off the frame altogether
  await page.mouse.move(1100, 710);
  await expect.poll(() => last(page, "HOVER_SQUARE")).toBe(null);
});

test("keys the host claims reach it, and do nothing in the embed", async ({
  page,
  baseURL,
}) => {
  await openEmbed(page, baseURL, "&hostKeys=1,q,KeyX");
  // c2, White's own piece: 1 would pick it up
  await square(page, "c2").hover();
  await page.locator("#embed").focus();
  await page.keyboard.press("1");
  await page.keyboard.press("q");
  await page.keyboard.press("x");
  await expect
    .poll(async () => (await heard(page, "UNHANDLED_KEY")).map((k) => k.key))
    .toEqual(["1", "q", "x"]);
  expect(await heard(page, "SELECTION")).toEqual([]);
  // (Q shows the PTN panel and X the axis labels)
  const changed = (await heard(page, "SET_UI")).flatMap(Object.keys);
  expect(changed).not.toContain("showPTN");
  expect(changed).not.toContain("axisLabels");

  // A key it didn't claim is still the embed's
  await page.keyboard.press("2");
  await expect
    .poll(async () => ((await last(page, "SELECTION")) || {}).holding)
    .toBe(1);
  expect(await heard(page, "UNHANDLED_KEY")).toHaveLength(3);
});

test("SET_UI takes the keys as a list, and gives them back", async ({
  page,
  baseURL,
}) => {
  await openEmbed(page, baseURL);
  await square(page, "c2").hover();
  await page.locator("#embed").focus();
  await send(page, "SET_UI", { hostKeys: ["1"] });
  await page.keyboard.press("1");
  await expect
    .poll(async () => (await heard(page, "UNHANDLED_KEY")).length)
    .toBe(1);
  await send(page, "SET_UI", { hostKeys: [] });
  await page.keyboard.press("1");
  await expect
    .poll(async () => ((await last(page, "SELECTION")) || {}).holding)
    .toBe(1);
  expect(await heard(page, "UNHANDLED_KEY")).toHaveLength(1);
});

for (const [name, piece, ply] of [
  ["flat", { type: "flat" }, "b3"],
  ["wall", { type: "flat", alt: true }, "Sb3"],
  ["capstone", { type: "cap" }, "Cb3"],
]) {
  test(`the host places a ${name} and is told of the ply once`, async ({
    page,
    baseURL,
  }) => {
    await openEmbed(page, baseURL);
    // A wall is in hand already, which CANCEL_MOVE puts back
    await send(page, "SELECT_PIECE", { type: "flat", alt: true });
    await expect
      .poll(async () => ((await last(page, "SELECTION")) || {}).piece)
      .toBe("wall");
    await send(page, "CANCEL_MOVE");
    await send(page, "SELECT_PIECE", piece);
    await send(page, "SELECT_SQUARE", { square: "b3" });
    await expect.poll(() => plies(page)).toEqual([ply]);
  });
}

test("the host moves a stack and is told of the ply", async ({
  page,
  baseURL,
}) => {
  await openEmbed(page, baseURL);
  await send(page, "SELECT_SQUARE", { square: "c2" });
  await send(page, "SELECT_SQUARE", { square: "c3" });
  await expect.poll(() => plies(page)).toEqual(["c2+"]);
});

test("a ply the host inserts itself still isn't sent back", async ({
  page,
  baseURL,
}) => {
  await openEmbed(page, baseURL);
  await send(page, "INSERT_PLY", "b3");
  await expect
    .poll(async () => ((await last(page, "GAME_STATE")) || {}).ply)
    .toBe("b3");
  expect(await plies(page)).toEqual([]);
});
