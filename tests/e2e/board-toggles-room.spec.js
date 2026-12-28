// @ts-check
const { test, expect } = require("@playwright/test");
const { compressToEncodedURIComponent: compress } = require("lz-string");
const fs = require("fs");
const path = require("path");

/**
 * The buttons over the board never cover the board (with its turn indicator
 * and unplayed pieces), each other, the header or the footer, however many
 * of them are shown: the room the board leaves them, and whether they're
 * small or in a column, follow the real count. The sizes are those either
 * side of each point where the layout changes, for this game, on the main
 * page and in an embed.
 */

const PTN = '[Size "6"]\n\n1. a1 f6 2. c3 d4';

// [width, height]: around each point where the layout changes, on the main
// page or in an embed, the last size before it and the first after it
const SIZES = [
  // At a height of 400, across
  [408, 400],
  [412, 400],
  [456, 400],
  [460, 400],
  [600, 400],
  [604, 400],
  [708, 400],
  [712, 400],
  [756, 400],
  [760, 400],
  [1056, 400],
  [1060, 400],
  [1156, 400],
  [1160, 400],
  // At a height of 740, across
  [320, 740],
  [324, 740],
  [356, 740],
  [360, 740],
  [404, 740],
  [408, 740],
  [436, 740],
  [440, 740],
  [456, 740],
  [460, 740],
  [520, 740],
  [524, 740],
  [536, 740],
  [540, 740],
  [560, 740],
  [564, 740],
  [584, 740],
  [588, 740],
  [596, 740],
  [600, 740],
  [604, 740],
  [620, 740],
  [624, 740],
  [704, 740],
  [708, 740],
  [776, 740],
  [780, 740],
  [820, 740],
  [824, 740],
  [856, 740],
  [860, 740],
  [928, 740],
  [932, 740],
  [936, 740],
  [940, 740],
  [1000, 740],
  [1004, 740],
  [1128, 740],
  [1132, 740],
  // At a width of 700, down
  [700, 264],
  [700, 268],
  [700, 304],
  [700, 308],
  [700, 348],
  [700, 352],
  [700, 388],
  [700, 392],
  [700, 492],
  [700, 496],
  [700, 508],
  [700, 512],
  [700, 552],
  [700, 556],
  [700, 596],
  [700, 600],
  [700, 616],
  [700, 620],
  [700, 636],
  [700, 640],
  [700, 732],
  [700, 736],
  // At a width of 1280, down
  [1280, 312],
  [1280, 316],
  [1280, 364],
  [1280, 368],
  [1280, 500],
  [1280, 504],
  [1280, 584],
  [1280, 588],
  [1280, 596],
  [1280, 600],
];

// What a button covers, if anything
const overlaps = (root) =>
  root.evaluate(() => {
    const rect = (el) => el && el.getBoundingClientRect();
    const buttons = [
      ...document.querySelectorAll(".board-toggles > .q-btn"),
    ].map(rect);
    const others = {
      board: rect(document.querySelector(".board-container")),
      header: rect(document.querySelector(".q-header")),
      footer: rect(document.querySelector(".q-footer")),
    };
    const over = (a, b) =>
      Boolean(a && b) &&
      a.left < b.right - 0.5 &&
      b.left < a.right - 0.5 &&
      a.top < b.bottom - 0.5 &&
      b.top < a.bottom - 0.5;
    const found = [];
    buttons.forEach((a, i) => {
      buttons.forEach((b, j) => {
        if (j > i && over(a, b)) found.push(`button ${i} over button ${j}`);
      });
      Object.entries(others).forEach(([name, b]) => {
        if (over(a, b)) found.push(`button ${i} over the ${name}`);
      });
      if (a.right > innerWidth + 0.5 || a.bottom > innerHeight + 0.5) {
        found.push(`button ${i} outside the page`);
      }
    });
    return { count: buttons.length, found };
  });

// At each size, the buttons' layout (md or sm, row or column) and the
// board's top, width and height, pinned in a fixture so that a change of
// breakpoint shows. PIN_BOARD_TOGGLES=1 writes the fixture afresh instead.
const PINNED_PATH = path.join(__dirname, "fixtures", "board-toggles-room.json");
const PINNED = fs.existsSync(PINNED_PATH)
  ? JSON.parse(fs.readFileSync(PINNED_PATH, "utf8"))
  : {};
const REPIN = Boolean(process.env.PIN_BOARD_TOGGLES);

// Until the layout has stopped changing: the board waits for a space that
// keeps changing size, and a drawer slides
const settle = async (root) => {
  let last = null;
  for (let i = 0; i < 20; i++) {
    await root.waitForTimeout(250);
    const now = JSON.stringify(await layout(root));
    if (now === last) return;
    last = now;
  }
};

const check = async (page, root, count, name) => {
  const problems = [];
  const measured = {};
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await settle(root);
    const { count: shown, found } = await overlaps(root);
    expect(shown).toBe(count);
    if (found.length) problems.push(`${width}×${height}: ${found.join(", ")}`);
    const size = `${width}×${height}`;
    const { toggles, board } = await layout(root);
    measured[size] = { toggles, board };
    const pinned = (PINNED[name] || {})[size];
    if (!REPIN) {
      if (!pinned) {
        problems.push(`${size}: nothing pinned`);
      } else if (
        pinned.toggles !== toggles ||
        pinned.board.some((n, i) => Math.abs(n - board[i]) > 0.5)
      ) {
        problems.push(
          `${size}: ${toggles} ${board.join(",")}, pinned ${
            pinned.toggles
          } ${pinned.board.join(",")}`
        );
      }
    }
  }
  if (REPIN) {
    const all = fs.existsSync(PINNED_PATH)
      ? JSON.parse(fs.readFileSync(PINNED_PATH, "utf8"))
      : {};
    all[name] = measured;
    fs.writeFileSync(PINNED_PATH, JSON.stringify(all, null, 2) + "\n");
  }
  expect(problems).toEqual([]);
};

// The layout the sizes were taken with: as the defaults were
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    try {
      localStorage.setItem("axisLabelsSmall", "__q_bool|1");
      localStorage.setItem("showPlayButton", "__q_bool|0");
      localStorage.setItem("showToolbarAnalysis", "__q_bool|1");
    } catch (error) {
      // No storage here (a frame of another origin)
    }
  });
});

test("main page: the buttons cover nothing", async ({ page }) => {
  test.setTimeout(240000);
  await page.goto("/" + compress(PTN));
  await page.waitForSelector(".stone");
  // Fullscreen, Board Preferences, 3D, Transform Board, Highlighter
  await check(page, page, 5, "main");
});

// An embed with each of its buttons hidden in turn, all of them, and none
const EMBEDS = [
  [
    "all shown",
    "&showBoardPrefsBtn=true&showBoard3DBtn=true&showBoardTransformBtn=true",
    4,
  ],
  [
    "no Board Preferences",
    "&showBoard3DBtn=true&showBoardTransformBtn=true",
    3,
  ],
  ["no 3D", "&showBoardPrefsBtn=true&showBoardTransformBtn=true", 3],
  ["no Transform Board", "&showBoardPrefsBtn=true&showBoard3DBtn=true", 3],
  ["only Fullscreen", "", 1],
];

for (const [name, params, count] of EMBEDS) {
  test(`embed, ${name}: the buttons cover nothing`, async ({ page }) => {
    test.setTimeout(240000);
    await page.route("**/embed-host", (route) =>
      route.fulfill({
        contentType: "text/html",
        body:
          "<style>body{margin:0}iframe{display:block;width:100vw;" +
          'height:100vh;border:0}</style><iframe id="embed" ' +
          `src="/${compress(PTN)}${params}" allowfullscreen></iframe>`,
      })
    );
    await page.goto("/embed-host");
    await page.frameLocator("#embed").locator(".stone").first().waitFor();
    const frame = await (
      await page.locator("#embed").elementHandle()
    ).contentFrame();
    await check(page, frame, count, "embed, " + name);
  });
}

// The board's layout and its place, as measured with the PTN panel closed
const layout = (root) =>
  root.evaluate(() => {
    const ui = window.app.$store.state.ui;
    const board = document
      .querySelector(".board-container")
      .getBoundingClientRect();
    return {
      space: ui.boardSpace.height,
      toggles: (ui.isSmallToggles ? "sm " : "md ") + ui.toggleLayout,
      board: [board.top, board.width, board.height].map(
        (n) => Math.round(n * 10) / 10
      ),
    };
  });

const openMain = async (page) => {
  await page.goto("/" + compress(PTN));
  await page.waitForSelector(".stone");
  await page.evaluate(() =>
    window.app.$store.dispatch("ui/SET_UI", ["showPTN", false])
  );
};

const expectBoard = (actual, [top, width, height]) => {
  expect(Math.abs(actual.board[0] - top)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(actual.board[1] - width)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(actual.board[2] - height)).toBeLessThanOrEqual(0.5);
};

// A landscape phone with full screen (five buttons), whose board space is
// shorter than a column of md buttons (258 px) but not of sm ones (198 px):
// the buttons stay a column beside the board, and the board keeps the size
// it had before the 3D button (top, width, height, measured at 1770c063)
test("short landscape: an sm column, and the board as big as before", async ({
  page,
}) => {
  test.setTimeout(120000);
  await openMain(page);
  for (const [width, height, space, board] of [
    [740, 316, 208, [66, 207, 176]],
    [844, 340, 232, [66, 235.2, 200]],
    [915, 364, 256, [66, 263.4, 224]],
  ]) {
    await page.setViewportSize({ width, height });
    await settle(page);
    const actual = await layout(page);
    expect(actual.space, `${width}×${height}`).toBe(space);
    expect(actual.toggles, `${width}×${height}`).toBe("sm column");
    expectBoard(actual, board);
    expect((await overlaps(page)).found).toEqual([]);
  }
});

// A narrow portrait board, width-limited, whose centered place already
// clears the row of buttons: it stays centered, exactly where it was before
// the 3D button (measured at 1770c063)
test("narrow portrait: a centered board that clears the row stays put", async ({
  page,
}) => {
  test.setTimeout(120000);
  await openMain(page);
  for (const [width, height, space, toggles, board] of [
    [360, 752, 534, "md row", [99.7, 324, 434.7]],
    [360, 768, 550, "md row", [107.7, 324, 434.7]],
    [360, 784, 566, "md row", [115.7, 324, 434.7]],
    [390, 764, 546, "md row", [94, 336.7, 451.8]],
    [390, 784, 566, "md row", [97.5, 351, 470.9]],
    [390, 800, 582, "md row", [105.5, 351, 470.9]],
  ]) {
    await page.setViewportSize({ width, height });
    await settle(page);
    const actual = await layout(page);
    expect(actual.space, `${width}×${height}`).toBe(space);
    expect(actual.toggles, `${width}×${height}`).toBe(toggles);
    expectBoard(actual, board);
    expect((await overlaps(page)).found).toEqual([]);
  }
});
