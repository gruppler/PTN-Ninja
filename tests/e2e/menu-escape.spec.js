// @ts-check
// Escape closes the menu that's open, and isn't the game's while one is
const { test, expect } = require("@playwright/test");

const menus = (page) => page.locator(".q-menu");

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(
    () => window.app?.$store?.state.game?.config?.size,
    null,
    { timeout: 30000 }
  );
  await expect(page.locator(".board-container").first()).toBeVisible();
});

const openShare = (page) =>
  page.evaluate(() => {
    const find = (vm) =>
      vm.$options.name === "ShareButton"
        ? vm
        : vm.$children.map(find).find(Boolean);
    find(window.app).$el.click();
  });

test("Escape closes the Share menu", async ({ page }) => {
  await openShare(page);
  await expect(menus(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(menus(page)).toHaveCount(0);

  // A submenu first, then the menu it's of
  await openShare(page);
  await menus(page).locator(".q-item", { hasText: "Copy" }).click();
  await expect(menus(page)).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(menus(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(menus(page)).toHaveCount(0);
});

test("Escape closes each menu on the page", async ({ page }) => {
  const owners = await page.evaluate(() => {
    window.menus = [];
    const walk = (vm, owner) => {
      const name = vm.$options.name || "";
      if (name === "QMenu") {
        window.menus.push({ menu: vm, owner });
      }
      vm.$children.forEach((child) =>
        walk(child, /^(Q[A-Z]|recess|$)/.test(name) ? owner : name)
      );
    };
    walk(window.app, "");
    return window.menus.map(({ owner }) => owner);
  });
  const closed = [];
  for (const [i, owner] of owners.entries()) {
    const isOnPage = await page.evaluate((i) => {
      const { menu } = window.menus[i];
      // (a collapsed section's button isn't)
      if (!menu.anchorEl.isConnected) {
        return false;
      }
      menu.show();
      return true;
    }, i);
    if (isOnPage) {
      await expect(menus(page), `${owner} ${i} opens`).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(menus(page), `${owner} ${i} closes`).toHaveCount(0);
      closed.push(owner);
    }
  }
  expect(closed).toEqual(
    expect.arrayContaining([
      "BoardToggles",
      "BranchMenu",
      "GameSelector",
      "MainMenu",
      "PTN-Tools",
      "ShareButton",
      "ToolbarAnalysis",
    ])
  );
});

test("Escape is the game's only once no menu is open", async ({ page }) => {
  await page.evaluate(() => {
    window.cancelled = 0;
    window.app.$store.subscribeAction(({ type }) => {
      if (type === "game/CANCEL_MOVE") {
        window.cancelled++;
      }
    });
  });
  const cancelled = () => page.evaluate(() => window.cancelled);

  await openShare(page);
  await expect(menus(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(menus(page)).toHaveCount(0);
  expect(await cancelled()).toBe(0);

  await page.keyboard.press("Escape");
  await expect.poll(cancelled).toBe(1);
});
