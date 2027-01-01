// @ts-check
// The drawers' inner edges, dragged to set each drawer's width
const { test, expect, loadPTN, openApp } = require("./helpers");
const { setUI } = require("./scene-helpers");

// Some of these load the app again, twice, which is slow on a busy computer
test.describe.configure({ timeout: 90000 });

const WIDE = { width: 1500, height: 800 };
const SIDES = ["left", "right"];
const KEY = { left: "leftDrawerWidth", right: "rightDrawerWidth" };
const OPEN = { left: "showPTN", right: "showText" };

const drawer = (page, side) => page.locator(`#${side}-drawer .q-drawer`);
const handle = (page, side) =>
  page.locator(`#${side}-drawer .drawer-resize-handle`);
const widthOf = (page, side) =>
  drawer(page, side).evaluate((el) => el.getBoundingClientRect().width);
const saved = (page, side) =>
  page.evaluate((key) => window.app.$store.state.ui[key], KEY[side]);
// Whether the drawer lies over the board rather than beside it
const overlays = (page, side) =>
  drawer(page, side).evaluate((el) =>
    el.classList.contains("q-drawer--mobile")
  );

const expectWidth = (page, side, width) =>
  expect.poll(() => widthOf(page, side)).toBe(width);

// Only the drawers of `sides` open, beside the board of a wide window, which
// then goes to `size`. (Opening one while the window's new width is still to
// be noticed would leave Quasar at the old width, as would widening it with
// one open over the board.)
const open = async (page, sides, size = WIDE) => {
  for (const side of SIDES) {
    if (await overlays(page, side)) await setUI(page, OPEN[side], false);
  }
  await page.setViewportSize(WIDE);
  for (const side of SIDES) {
    await expect.poll(() => overlays(page, side)).toBe(false);
  }
  for (const side of SIDES) {
    await setUI(page, OPEN[side], sides.includes(side));
  }
  await page.setViewportSize(size);
};

// Presses the handle and moves the pointer `dx`; lets go unless `hold`
const drag = async (page, side, dx, hold = false) => {
  // (hover waits for the drawer to have slid in)
  await handle(page, side).hover();
  const box = await handle(page, side).boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y, { steps: 10 });
  if (!hold) await page.mouse.up();
};

test.beforeEach(async ({ page }) => {
  await setUI(page, KEY.left, null);
  await setUI(page, KEY.right, null);
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b1 e6 3. b2 Sd3');
  await open(page, SIDES);
  await expectWidth(page, "left", 300);
  await expectWidth(page, "right", 300);
});

test.afterEach(async ({ page }) => {
  await page.mouse.up();
  await page.mouse.move(0, 0);
  await page.setViewportSize(WIDE);
  await setUI(page, KEY.left, null);
  await setUI(page, KEY.right, null);
});

for (const side of SIDES) {
  const other = side === "left" ? "right" : "left";
  // Which way the pointer goes to widen the drawer
  const wider = side === "left" ? 1 : -1;

  test(`the ${side} drawer's edge follows the pointer, and only it`, async ({
    page,
  }) => {
    await expect(handle(page, side)).toHaveCSS("cursor", "col-resize");
    await drag(page, side, 90 * wider, true);
    await expectWidth(page, side, 390);
    // Saved on release only
    expect(await saved(page, side)).toBe(null);
    await page.mouse.up();
    await expect.poll(() => saved(page, side)).toBe(390);
    expect(await widthOf(page, side)).toBe(390);
    expect(await widthOf(page, other)).toBe(300);
    expect(await saved(page, other)).toBe(null);

    await drag(page, side, -50 * wider);
    await expect.poll(() => saved(page, side)).toBe(340);
    expect(await widthOf(page, side)).toBe(340);
  });

  test(`the ${side} drawer keeps within its limits`, async ({ page }) => {
    await drag(page, side, 600 * wider);
    await expect.poll(() => saved(page, side)).toBe(500);
    expect(await widthOf(page, side)).toBe(500);
    await drag(page, side, -400 * wider);
    await expect.poll(() => saved(page, side)).toBe(280);
    expect(await widthOf(page, side)).toBe(280);
  });

  test(`the ${side} drawer's width survives a reload, and a double-click resets it`, async ({
    page,
  }) => {
    await drag(page, side, 100 * wider);
    await expect.poll(() => saved(page, side)).toBe(400);
    await openApp(page);
    await expectWidth(page, side, 400);
    expect(await widthOf(page, other)).toBe(300);

    await handle(page, side).dblclick();
    await expectWidth(page, side, 300);
    expect(await saved(page, side)).toBe(null);
    await openApp(page);
    await expectWidth(page, side, 300);
    expect(await saved(page, side)).toBe(null);
  });
}

test("the edge has a hint", async ({ page }) => {
  await handle(page, "left").hover();
  await expect(
    page.getByText("Drag to resize. Double-click to reset.")
  ).toBeVisible();
});

test("no edge to drag while a drawer overlays the board", async ({ page }) => {
  for (const [side, size] of [
    ["left", { width: 600, height: 800 }],
    ["right", { width: 600, height: 800 }],
    ["left", { width: 375, height: 812 }],
    ["right", { width: 375, height: 812 }],
  ]) {
    await open(page, [side]);
    await expect(handle(page, side)).toHaveCount(1);
    await open(page, [], size);
    await expect.poll(() => overlays(page, side)).toBe(true);
    await setUI(page, OPEN[side], true);
    await expectWidth(page, side, 300);
    await expect(handle(page, side)).toHaveCount(0);
    // Nor with a width saved on a wider window, which leaves it as it was
    await setUI(page, KEY[side], 450);
    await expectWidth(page, side, 300);
    await expect(handle(page, side)).toHaveCount(0);
    await setUI(page, KEY[side], null);
  }
});

test("with nothing saved, the widths and where they overlay are as before", async ({
  page,
}) => {
  for (const [width, drawerWidth] of [
    [1200, 300],
    [1600, 300],
    [1800, 350],
    [2000, 400],
    [2400, 400],
  ]) {
    await open(page, SIDES, { width, height: 800 });
    await expectWidth(page, "left", drawerWidth);
    await expectWidth(page, "right", drawerWidth);
  }
  // Both open: beside the board from 1026 px
  await open(page, SIDES, { width: 1026, height: 800 });
  expect(await overlays(page, "left")).toBe(false);
  expect(await overlays(page, "right")).toBe(false);
  await page.setViewportSize({ width: 1025, height: 800 });
  await expect.poll(() => overlays(page, "left")).toBe(true);
  // One open: from 601 px
  for (const side of SIDES) {
    await open(page, [side], { width: 601, height: 800 });
    await expect.poll(() => overlays(page, side)).toBe(false);
    await expectWidth(page, side, 300);
    await page.setViewportSize({ width: 600, height: 800 });
    await expect.poll(() => overlays(page, side)).toBe(true);
  }
});

test("a wide saved width is fitted to a narrower window, which overlays sooner", async ({
  page,
}) => {
  await setUI(page, KEY.left, 500);
  await expectWidth(page, "left", 500);
  // A third of it
  await page.setViewportSize({ width: 1290, height: 800 });
  await expectWidth(page, "left", 430);
  expect(await overlays(page, "left")).toBe(false);
  // 1080 / 3 + 300 + 425 is more than 1080
  await page.setViewportSize({ width: 1080, height: 800 });
  await expect.poll(() => overlays(page, "left")).toBe(true);
  // What was saved is kept for a wider window
  expect(await saved(page, "left")).toBe(500);
});

test("dragging never turns the drawers into overlays", async ({ page }) => {
  await open(page, SIDES, { width: 1060, height: 800 });
  await drag(page, "left", 200, true);
  // 1060 - 300 - 425, less the pixel that keeps them beside the board
  await expectWidth(page, "left", 334);
  expect(await overlays(page, "left")).toBe(false);
  expect(await overlays(page, "right")).toBe(false);
  await page.mouse.up();
  await expect.poll(() => saved(page, "left")).toBe(334);
  await expect(handle(page, "left")).toHaveCount(1);
});

test("the board ends a drag at the size its space allows", async ({ page }) => {
  // Narrow and tall, so that the board's width is what limits it
  await open(page, ["left"], { width: 1000, height: 1000 });
  const space = () =>
    page.evaluate(() => {
      const box = (s) => document.querySelector(s).getBoundingClientRect();
      return {
        space: Math.round(box(".board-space").width),
        known: Math.round(window.app.$store.state.ui.boardSpace.width),
        board: Math.round(box(".board").width),
      };
    });
  const settled = async (width) => {
    await expect
      .poll(async () => {
        const { space: now, known } = await space();
        return [now, known];
      })
      .toEqual([width, width]);
    let last;
    await expect
      .poll(
        async () => {
          const { board } = await space();
          const still = board === last;
          last = board;
          return still;
        },
        { intervals: [500] }
      )
      .toBe(true);
    return last;
  };
  const before = await settled(700);
  await drag(page, "left", 33);
  const after = await settled(667);
  expect(after).toBeLessThan(before);
  // And as it is when the drawer has that width from the start
  await setUI(page, "showPTN", false);
  await settled(1000);
  await setUI(page, "showPTN", true);
  expect(await settled(667)).toBe(after);
});

test("the page's cursor is the edge's during a drag, and its own after", async ({
  page,
}) => {
  const cursor = () =>
    page.evaluate(() => document.documentElement.style.cursor);
  expect(await cursor()).toBe("");
  for (const side of SIDES) {
    await drag(page, side, 20, true);
    expect(await cursor()).toBe("col-resize");
    await page.mouse.up();
    await expect.poll(cursor).toBe("");
  }
});

test("no edge to drag where a third of the window is under 280 px", async ({
  page,
}) => {
  for (const side of SIDES) {
    await setUI(page, KEY[side], 450);
    await open(page, [side], { width: 840, height: 800 });
    await expectWidth(page, side, 280);
    await expect(handle(page, side)).toHaveCount(1);
    // Still beside the board, at the automatic width
    await page.setViewportSize({ width: 839, height: 800 });
    await expectWidth(page, side, 300);
    await expect(handle(page, side)).toHaveCount(0);
    expect(await overlays(page, side)).toBe(false);
    expect(await saved(page, side)).toBe(450);
  }
});

for (const side of SIDES) {
  const other = side === "left" ? "right" : "left";
  test(`resetting the ${side} drawer never turns the drawers into overlays`, async ({
    page,
  }) => {
    await setUI(page, KEY[side], 280);
    await setUI(page, KEY[other], 350);
    // Room for 280 + 350 + 425, not for 300 + 350 + 425
    await open(page, SIDES, { width: 1060, height: 800 });
    await expectWidth(page, other, 350);
    await handle(page, side).dblclick();
    await expectWidth(page, side, 284);
    expect(await saved(page, side)).toBe(284);
    for (const s of SIDES) {
      expect(await overlays(page, s)).toBe(false);
      await expect(handle(page, s)).toHaveCount(1);
    }
  });
}

test("a second edge dragged during a drag is left alone", async ({ page }) => {
  // As two fingers would: the layout's handler, given both drags' events
  await page.evaluate(() => {
    const walk = (vm) =>
      vm.$options.name === "MainLayout"
        ? vm
        : vm.$children.map(walk).find(Boolean);
    const layout = walk(window.app);
    const pan = (side, x, when = {}) =>
      layout.resizeDrawer(side, {
        isFirst: false,
        isFinal: false,
        offset: { x },
        ...when,
      });
    pan("left", 10, { isFirst: true });
    pan("right", -5, { isFirst: true });
    pan("right", -90);
    pan("left", 60);
    pan("left", 60, { isFinal: true });
    pan("right", -95);
    pan("right", -95, { isFinal: true });
  });
  await expectWidth(page, "left", 360);
  await expectWidth(page, "right", 300);
  expect(await saved(page, "left")).toBe(360);
  expect(await saved(page, "right")).toBe(null);
});

test("the left edge leaves most of the PTN's scrollbar uncovered", async ({
  page,
}) => {
  await expect(handle(page, "left")).toHaveCSS("width", "4px");
  await expect(
    page.locator("#ptn-scroll-area > .q-scrollarea__thumb--v")
  ).toHaveCSS("width", "10px");
});
