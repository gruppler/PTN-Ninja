// @ts-check
// On a phone the materials editor and the theme editor are sheets at the
// foot of the screen, seamless, and the board above them stays playable.
const { test, expect, devices } = require("@playwright/test");

// The theme editor's Colors section, gone to through its Contents
const toColors = async (card) => {
  await card.locator(".contents-btn").tap();
  await card.locator('[data-section-link="colors"]').tap();
};

test.use({ ...devices["Pixel 5"] });

const lastPly = (page) =>
  page.evaluate(() => {
    const { position } = window.app.$store.state.game;
    return position.ply && position.ply.text;
  });

// The app at its 2D board, a game of a few moves on it
const openApp = async (page) => {
  await page.goto("/");
  await page.waitForFunction(() => window.app && window.app.$game);
  await page.evaluate(async () => {
    const { dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", ["board3D", false]);
    await dispatch("ui/SET_UI", ["board25D", false]);
    await dispatch("game/ADD_GAME", {
      ptn: '[Size "5"]\n\n1. a1 e5 2. c3 e4',
      name: "Phone Game",
    });
  });
  await expect.poll(() => lastPly(page)).toBe("e4");
};
const open = async (page, route, selector) => {
  await page.evaluate(async (route) => {
    await window.app.$router.push(route).catch(() => {});
  }, route);
  const card = page.locator(selector);
  await expect(card).toBeVisible();
  await expect(page.locator('.q-dialog [class*="-enter-active"]')).toHaveCount(
    0
  );
  return card;
};

// The board's squares no card covers, by their centres
const reachable = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".board-container .square[data-coord]")]
      .filter((square) => {
        const rect = square.getBoundingClientRect();
        const hit = document.elementFromPoint(
          rect.left + rect.width / 2,
          rect.top + rect.height / 2
        );
        return hit && !hit.closest(".q-dialog");
      })
      .map((square) => square.dataset.coord)
      .sort()
  );

test("on a phone, the board above the materials sheet is playable", async ({
  page,
}) => {
  await openApp(page);
  const card = await open(
    page,
    "/materials",
    ".materials-config .dialog-content"
  );
  const sheet = await card.boundingBox();
  const viewport = page.viewportSize();
  // A sheet over the foot of the screen, no taller than 60% of it
  expect(sheet.y + sheet.height).toBeCloseTo(viewport.height, 0);
  expect(sheet.height).toBeLessThanOrEqual(viewport.height * 0.6 + 1);
  // The board's top row is above it, and plays
  const square = page.locator('.square[data-coord="a5"]');
  const box = await square.boundingBox();
  expect(box.y + box.height).toBeLessThanOrEqual(sheet.y);
  expect(await reachable(page)).toContain("a5");
  await square.tap({ timeout: 5000 });
  await expect.poll(() => lastPly(page)).toBe("a5");
  await expect(card).toBeVisible();
});

test("on a phone, the theme editor is seamless", async ({ page }) => {
  await openApp(page);
  const card = await open(page, "/theme", ".theme-config .dialog-content");
  await expect(page.locator(".q-dialog__backdrop")).toHaveCount(0);
  // What it leaves uncovered takes taps: the PTN panel's button
  const before = await page.evaluate(() => window.app.$store.state.ui.showPTN);
  await page.locator(".q-header .q-btn").first().tap({ timeout: 5000 });
  await expect
    .poll(() => page.evaluate(() => window.app.$store.state.ui.showPTN))
    .toBe(!before);
  await expect(card).toBeVisible();
});

// The header's top each frame, from now till `stop` is called, which
// waits for it to move and then be still
const watchHeader = async (page, selector) => {
  await page.evaluate((selector) => {
    const header = document.querySelector(`${selector} header`);
    window.__tops = [];
    const step = () => {
      window.__tops.push(header.getBoundingClientRect().top);
      window.__topsFrame = requestAnimationFrame(step);
    };
    step();
  }, selector);
  return async () => {
    await expect
      .poll(() =>
        page.evaluate(() => {
          // (moved, and still again)
          const tops = window.__tops;
          const last = tops.slice(-6);
          return (
            tops.some((top) => top !== tops[0]) &&
            last.length === 6 &&
            last.every((top) => top === last[0])
          );
        })
      )
      .toBe(true);
    return page.evaluate(() => {
      cancelAnimationFrame(window.__topsFrame);
      const tops = window.__tops;
      delete window.__tops;
      delete window.__topsFrame;
      return tops;
    });
  };
};
// Eased: over several frames, none more than a third of the way
const expectEased = (tops, label) => {
  const what = `${label}: ${JSON.stringify(tops.map(Math.round))}`;
  const total = Math.abs(tops.at(-1) - tops[0]);
  const steps = tops.slice(1).map((top, i) => Math.abs(top - tops[i]));
  expect(total, what).toBeGreaterThan(10);
  expect(steps.filter((step) => step > 0.5).length, what).toBeGreaterThan(4);
  expect(Math.max(...steps), what).toBeLessThanOrEqual(total / 3);
};

// The theme editor too: a sheet at the foot of the screen, no taller than
// 60% of it, scrolling inside, the board's top rows above it and
// playable; maximized, the whole screen, easing there and back
test("on a phone, the theme editor is a sheet with the board above it", async ({
  page,
}) => {
  await openApp(page);
  const selector = ".theme-config .dialog-content";
  const card = await open(page, "/theme", selector);
  const viewport = page.viewportSize();
  const sheet = await card.boundingBox();
  expect(sheet.y + sheet.height).toBeCloseTo(viewport.height, 0);
  expect(sheet.height).toBeLessThanOrEqual(viewport.height * 0.6 + 1);
  const square = page.locator('.square[data-coord="a5"]');
  const box = await square.boundingBox();
  expect(box.y + box.height).toBeLessThanOrEqual(sheet.y);
  expect(await reachable(page)).toContain("a5");
  await square.tap({ timeout: 5000 });
  await expect.poll(() => lastPly(page)).toBe("a5");

  // Colors opened: no taller, its content scrolls inside
  await toColors(card);
  await expect(card.locator(".q-slide-transition")).toHaveCount(0);
  const grown = await card.boundingBox();
  expect(grown.height).toBeLessThanOrEqual(viewport.height * 0.6 + 1);
  expect(
    await card.evaluate((el) => el.scrollHeight > el.clientHeight + 1)
  ).toBe(true);

  // Maximized: the whole screen, eased there; restored, eased back
  let stop = await watchHeader(page, selector);
  await card.locator(".dialog-maximize").tap();
  expectEased(await stop(), "maximized");
  const full = await card.boundingBox();
  expect(full.y).toBeLessThan(1);
  expect(full.height).toBeGreaterThan(viewport.height - 2);
  stop = await watchHeader(page, selector);
  await card.locator(".dialog-maximize").tap();
  expectEased(await stop(), "restored");
  const restored = await card.boundingBox();
  expect(restored.height).toBeLessThanOrEqual(viewport.height * 0.6 + 1);
  expect(restored.y + restored.height).toBeCloseTo(viewport.height, 0);
});

// The materials sheet's list fills its width, no strip beside it; and
// maximized, it fills the screen, easing there and back, as the theme
// editor's does
test("on a phone, the materials sheet fills its width, and maximized the screen", async ({
  page,
}) => {
  await openApp(page);
  const selector = ".materials-config .dialog-content";
  const card = await open(page, "/materials", selector);
  const viewport = page.viewportSize();
  const list = card.locator(".materials-config-list");
  const across = async () => {
    const [outer, inner] = [await card.boundingBox(), await list.boundingBox()];
    expect(inner.x, "its left").toBeCloseTo(outer.x, 0);
    expect(inner.x + inner.width, "its right").toBeCloseTo(
      outer.x + outer.width,
      0
    );
  };
  const sheet = await card.boundingBox();
  expect(sheet.width).toBeCloseTo(viewport.width, 0);
  await across();

  // Maximized: the whole screen, eased there; restored, eased back
  let stop = await watchHeader(page, selector);
  await card.locator(".dialog-maximize").tap();
  expectEased(await stop(), "maximized");
  const full = await card.boundingBox();
  expect(full.y).toBeLessThan(1);
  expect(full.height).toBeGreaterThan(viewport.height - 2);
  await across();
  stop = await watchHeader(page, selector);
  await card.locator(".dialog-maximize").tap();
  expectEased(await stop(), "restored");
  const restored = await card.boundingBox();
  expect(restored.height).toBeLessThanOrEqual(viewport.height * 0.6 + 1);
  expect(restored.y + restored.height).toBeCloseTo(viewport.height, 0);
  await across();
});

test("on a phone, the other editor opens in the editor's place", async ({
  page,
}) => {
  await openApp(page);
  const materials = await open(
    page,
    "/materials",
    ".materials-config .dialog-content"
  );
  await materials.locator("[data-editor-other]").tap();
  const theme = page.locator(".theme-config .dialog-content");
  await expect(theme).toBeVisible();
  await expect(materials).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.app.$route.path))
    .toBe("/theme");
  // One at a time: back the other way, then out to where it began
  await theme.locator("[data-editor-other]").tap();
  await expect(materials).toBeVisible();
  await expect(theme).toHaveCount(0);
  await materials.getByRole("button", { name: "Close" }).tap();
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.app.$route.path))
    .toBe("/");
});

// A sheet's header dragged up or down: the sheet's height follows, from
// its header alone to the whole screen; let go near the top, maximized
const THEME = ".theme-config .dialog-content";
const MATERIALS = ".materials-config .dialog-content";
const box = (page, selector) => page.locator(selector).boundingBox();
// A point on the header's title, away from its buttons
const grip = async (page, selector) => {
  const title = await page
    .locator(`${selector} header .q-item__label`)
    .first()
    .boundingBox();
  return { x: title.x + 10, y: title.y + title.height / 2 };
};
// Dragged by the mouse, by `dy`, in steps; `during` is called once past
// the first steps, the button still down
const drag = async (page, selector, dy, during) => {
  const { x, y } = await grip(page, selector);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + Math.sign(dy) * 10, { steps: 3 });
  if (during) {
    await during();
  }
  await page.mouse.move(x, y + dy, { steps: 8 });
  await page.mouse.up();
};
// The same with a finger (touch events, through the browser itself)
const touchDrag = async (page, selector, dy) => {
  const { x, y } = await grip(page, selector);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, at) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: at ? [{ x, y: at }] : [],
    });
  await touch("touchStart", y);
  for (let i = 1; i <= 10; i++) {
    await touch("touchMove", y + (dy * i) / 10);
  }
  await touch("touchEnd");
  await cdp.detach();
};
const settledSheet = (page, selector) =>
  expect
    .poll(async () => {
      const a = await box(page, selector);
      await page.waitForFunction(
        () => new Promise((resolve) => requestAnimationFrame(resolve))
      );
      const b = await box(page, selector);
      return JSON.stringify(a) === JSON.stringify(b);
    })
    .toBe(true);

test("on a phone, a sheet's header drags its height", async ({ page }) => {
  await openApp(page);
  await open(page, "/theme", THEME);
  const viewport = page.viewportSize();
  const start = await box(page, THEME);
  // Up 150: taller by as much, still at the foot; 1:1 from the first
  // pixels on (no jump as the drag starts)
  await drag(page, THEME, -150, async () => {
    const early = await box(page, THEME);
    expect(early.height).toBeCloseTo(start.height + 10, 0);
  });
  let sheet = await box(page, THEME);
  expect(sheet.height).toBeCloseTo(start.height + 150, 0);
  expect(sheet.y + sheet.height).toBeCloseTo(viewport.height, 0);
  // Its content scrolls inside
  await toColors(page.locator(THEME));
  await expect
    .poll(() =>
      page
        .locator(THEME)
        .evaluate((el) => el.scrollHeight > el.clientHeight + 1)
    )
    .toBe(true);
  expect((await box(page, THEME)).height).toBeCloseTo(sheet.height, 0);

  // Down as far as it goes: the header alone, and dragged back up
  await drag(page, THEME, viewport.height);
  sheet = await box(page, THEME);
  const header = await box(page, `${THEME} header`);
  expect(sheet.height).toBeCloseTo(header.height, 0);
  expect(header.y + header.height).toBeCloseTo(viewport.height, 0);
  await drag(page, THEME, -200);
  sheet = await box(page, THEME);
  expect(sheet.height).toBeCloseTo(header.height + 200, 0);

  // The board above a short sheet takes taps
  const square = page.locator('.square[data-coord="a3"]');
  const a3 = await square.boundingBox();
  expect(a3.y + a3.height).toBeLessThanOrEqual(sheet.y);
  await square.tap({ timeout: 5000 });
  await expect.poll(() => lastPly(page)).toBe("a3");

  // With a finger too
  const before = await box(page, THEME);
  await touchDrag(page, THEME, -100);
  await expect
    .poll(async () => (await box(page, THEME)).height)
    .toBeGreaterThan(before.height + 98);
  expect((await box(page, THEME)).height).toBeLessThan(before.height + 102);
});

test("on a phone, a sheet let go near the top is maximized", async ({
  page,
}) => {
  await openApp(page);
  await open(page, "/theme", THEME);
  const viewport = page.viewportSize();
  // Dragged to 300 px, then a tap on its header's Maximize: the whole
  // screen, and back to 300 px
  await drag(page, THEME, -(300 - (await box(page, THEME)).height));
  expect((await box(page, THEME)).height).toBeCloseTo(300, 0);
  const maximize = page.locator(`${THEME} .dialog-maximize`);
  await maximize.tap();
  await settledSheet(page, THEME);
  expect((await box(page, THEME)).height).toBeGreaterThan(viewport.height - 2);
  await maximize.tap();
  await settledSheet(page, THEME);
  expect((await box(page, THEME)).height).toBeCloseTo(300, 0);
  // Let go within 10% of the top: eased to maximized, as the button does
  const sheet = await box(page, THEME);
  await drag(page, THEME, -(sheet.y - viewport.height * 0.05));
  await settledSheet(page, THEME);
  const full = await box(page, THEME);
  expect(full.y).toBeLessThan(1);
  expect(full.height).toBeGreaterThan(viewport.height - 2);
  // (its button's icon says so)
  await expect(maximize.locator("i").first()).toHaveClass(
    /mdi-fullscreen-exit/
  );
  // Restored: the height it had before
  await maximize.tap();
  await settledSheet(page, THEME);
  expect((await box(page, THEME)).height).toBeCloseTo(300, 0);
});

test("on a phone, a dragged height stays across a page and the other editor", async ({
  page,
}) => {
  await openApp(page);
  await open(page, "/materials", MATERIALS);
  await drag(page, MATERIALS, -(300 - (await box(page, MATERIALS)).height));
  expect((await box(page, MATERIALS)).height).toBeCloseTo(300, 0);
  // Another part's controls (task 53: chosen in the Contents)
  await page.locator(`${MATERIALS} header .contents-btn`).tap();
  await expect(page.locator("#materials-contents .q-drawer")).toBeInViewport();
  await page.locator(`${MATERIALS} [data-material-part="flat"]`).tap();
  await expect(
    page.locator(`${MATERIALS} [data-material-editing]`)
  ).toHaveAttribute("data-material-editing", "flat");
  await settledSheet(page, MATERIALS);
  expect((await box(page, MATERIALS)).height).toBeCloseTo(300, 0);
  // The theme editor in its place: the same height
  await page.locator(`${MATERIALS} [data-editor-other]`).tap();
  await expect(page.locator(THEME)).toBeVisible();
  await settledSheet(page, THEME);
  expect((await box(page, THEME)).height).toBeCloseTo(300, 0);
});

// Sheet-drag edges: the dragged height kept for as long as an editor is
// open whatever the window does, clamped to a shorter window; one pointer
// at a time; a drag out of maximized; the snap's edge
const dragTo = async (page, selector, height) =>
  drag(page, selector, (await box(page, selector)).height - height);

test("on a phone, a dragged height is forgotten once closed, whatever the turns", async ({
  page,
}) => {
  await openApp(page);
  await open(page, "/theme", THEME);
  const natural = (await box(page, THEME)).height;
  await dragTo(page, THEME, 300);
  expect((await box(page, THEME)).height).toBeCloseTo(300, 0);
  // Turned and back while open: kept
  await page.setViewportSize({ width: 851, height: 393 });
  await page.setViewportSize({ width: 393, height: 727 });
  await settledSheet(page, THEME);
  expect((await box(page, THEME)).height).toBeCloseTo(300, 0);
  // Turned, closed, turned back and opened again: its own height
  await page.setViewportSize({ width: 851, height: 393 });
  await page.locator(THEME).getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator(THEME)).toHaveCount(0);
  await page.setViewportSize({ width: 393, height: 727 });
  await open(page, "/theme", THEME);
  await settledSheet(page, THEME);
  expect((await box(page, THEME)).height).toBeCloseTo(natural, 0);
});

test("on a phone, a dragged height fits a shorter window", async ({ page }) => {
  await openApp(page);
  await open(page, "/theme", THEME);
  // (88% of 727: not near enough the top to be maximized)
  await dragTo(page, THEME, 640);
  expect((await box(page, THEME)).height).toBeCloseTo(640, 0);
  // Shorter (yet tall enough not to be maximized by itself): the sheet
  // no taller than the window, its header on screen
  await page.setViewportSize({ width: 393, height: 620 });
  await expect
    .poll(async () => (await box(page, THEME)).height)
    .toBeLessThanOrEqual(620);
  expect((await box(page, `${THEME} header`)).y).toBeGreaterThanOrEqual(0);
});

test("on a phone, a second finger on the header does not drag it", async ({
  page,
}) => {
  await openApp(page);
  await open(page, "/theme", THEME);
  const start = (await box(page, THEME)).height;
  const { x, y } = await grip(page, THEME);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, points) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map(([id, px, py]) => ({ id, x: px, y: py })),
    });
  await touch("touchStart", [[1, x, y]]);
  for (let i = 1; i <= 5; i++) {
    await touch("touchMove", [[1, x, y - 10 * i]]);
  }
  // A second finger down on the header, where it now is
  await touch("touchStart", [
    [1, x, y - 50],
    [2, x + 40, y - 50],
  ]);
  for (let i = 1; i <= 5; i++) {
    await touch("touchMove", [
      [1, x, y - 50 - 10 * i],
      [2, x + 40, y - 50 - 40 * i],
    ]);
  }
  // (the second finger moved last, alone)
  await touch("touchMove", [
    [1, x, y - 100],
    [2, x + 40, y - 300],
  ]);
  await touch("touchEnd", [[2, x + 40, y - 300]]);
  await touch("touchEnd", []);
  await cdp.detach();
  await settledSheet(page, THEME);
  expect((await box(page, THEME)).height).toBeCloseTo(start + 100, 0);
});

test("on a phone, a drag out of maximized starts where it is", async ({
  page,
}) => {
  await openApp(page);
  await open(page, "/theme", THEME);
  const viewport = page.viewportSize();
  await page.locator(`${THEME} .dialog-maximize`).tap();
  await settledSheet(page, THEME);
  expect((await box(page, THEME)).height).toBeGreaterThan(viewport.height - 2);
  await drag(page, THEME, 200, async () => {
    const early = await box(page, THEME);
    expect(early.height).toBeCloseTo(viewport.height - 10, 0);
    expect(early.y + early.height).toBeCloseTo(viewport.height, 0);
  });
  await settledSheet(page, THEME);
  expect((await box(page, THEME)).height).toBeCloseTo(viewport.height - 200, 0);
  await expect(page.locator(`${THEME} .dialog-maximize i`).first()).toHaveClass(
    /mdi-fullscreen(?!-exit)/
  );
});

test("on a phone, a sheet snaps to maximized only within 10% of the top", async ({
  page,
}) => {
  await openApp(page);
  await open(page, "/theme", THEME);
  const viewport = page.viewportSize();
  // Just outside: kept at that height
  const outside = Math.round(viewport.height * 0.88);
  await dragTo(page, THEME, outside);
  await settledSheet(page, THEME);
  expect((await box(page, THEME)).height).toBeCloseTo(outside, 0);
  // Just inside: maximized
  await dragTo(page, THEME, Math.round(viewport.height * 0.92));
  await settledSheet(page, THEME);
  expect((await box(page, THEME)).height).toBeGreaterThan(viewport.height - 2);
  await expect(page.locator(`${THEME} .dialog-maximize i`).first()).toHaveClass(
    /mdi-fullscreen-exit/
  );
});

// (n1) Clamped to a shorter window only as drawn: turned back, the sheet
// has the height it was dragged to
test("on a phone, a dragged height comes back after a turn", async ({
  page,
}) => {
  await openApp(page);
  await open(page, "/theme", THEME);
  await dragTo(page, THEME, 600);
  expect((await box(page, THEME)).height).toBeCloseTo(600, 0);
  await page.setViewportSize({ width: 851, height: 393 });
  await expect(page.locator(THEME)).toBeVisible();
  await page.setViewportSize({ width: 393, height: 727 });
  await settledSheet(page, THEME);
  expect((await box(page, THEME)).height).toBeCloseTo(600, 0);
});
