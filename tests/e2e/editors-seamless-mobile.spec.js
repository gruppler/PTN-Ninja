// @ts-check
// On a phone the materials editor and the theme editor are sheets at the
// foot of the screen, seamless, and the board above them stays playable.
const { test, expect, devices } = require("@playwright/test");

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
  await card.getByText("Colors", { exact: true }).tap();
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
