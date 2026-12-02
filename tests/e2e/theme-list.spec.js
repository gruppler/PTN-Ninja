// @ts-check
// The theme list (components/controls/ThemeSelector.vue, its rows
// ThemeSelectorOption.vue): a theme that carries 3D materials names the
// textures they draw under its name, each once, the board's first, then the
// pieces' (task 31); a theme without shows its name alone, its row as tall
// as before
const { test, expect } = require("./helpers");

const OWN = "theme-list-own";

const openSelector = async (page) => {
  await page.locator(".board-toggles .board-prefs-btn").click();
  const field = page.locator(
    '.q-menu [data-setting="ui:themeID"] .q-field__control:visible'
  );
  await expect(field).toBeVisible();
  await field.click();
  await expect(page.locator(".theme-selector-option").first()).toBeVisible();
};

const closeSelector = async (page) => {
  // (the list, then the board menu)
  const menus = page.locator(".q-menu");
  for (let i = 0; i < 3; i++) {
    const count = await menus.count();
    if (!count) break;
    await page.keyboard.press("Escape");
    await expect(menus).toHaveCount(count - 1);
  }
};

// A theme's row, scrolled to (the list draws only the rows in view)
const row = async (page, name) => {
  const option = page.locator(".theme-selector-option", {
    has: page.locator(".theme-selector-name", {
      hasText: new RegExp(`^${name}$`),
    }),
  });
  const list = page.locator(".q-menu", {
    has: page.locator(".theme-selector-option"),
  });
  await list.evaluate((menu) => (menu.scrollTop = 0));
  for (let i = 0; i < 40 && !(await option.count()); i++) {
    await list.evaluate((menu) => (menu.scrollTop += menu.clientHeight / 2));
  }
  await option.scrollIntoViewIfNeeded();
  await expect(option).toBeVisible();
  return option;
};

const subtitle = (option) => option.locator(".theme-selector-materials");

test.beforeEach(async ({ page }) => {
  await page.evaluate(async () => {
    const router = window.app.$router;
    if (router.currentRoute.path !== "/") {
      await router.push("/").catch(() => {});
    }
  });
  await expect(page.locator(".q-menu")).toHaveCount(0);
});

test.afterEach(async ({ page }) => {
  await closeSelector(page);
  await page.evaluate(async (own) => {
    const { state, dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", [
      "themes",
      state.ui.themes.filter((theme) => theme.id !== own),
    ]);
  }, OWN);
});

test("a theme with materials names them under its name", async ({ page }) => {
  await openSelector(page);
  const zen = await row(page, "Zen");
  await expect(subtitle(zen)).toHaveText("Wood, Stone");
  const discord = await row(page, "Discord");
  await expect(subtitle(discord)).toHaveText("Metal, Painted, Stone");
  // (a part without a texture is Painted: Luna's dark squares and frame)
  const luna = await row(page, "Luna");
  await expect(subtitle(luna)).toHaveText("Stone, Painted");
  // A theme without materials: its name alone, its row as tall as one with
  const classic = await row(page, "Classic");
  await expect(subtitle(classic)).toHaveCount(0);
  const height = async (option) => (await option.boundingBox()).height;
  const plain = await height(classic);
  expect(await height(await row(page, "Zen"))).toBeCloseTo(plain, 0);
});

test("a theme of your own names its materials too", async ({ page }) => {
  await page.evaluate(async (id) => {
    const { state, getters, dispatch } = window.app.$store;
    const theme = JSON.parse(JSON.stringify(getters["ui/theme"]("classic")));
    delete theme.isBuiltIn;
    Object.assign(theme, {
      id,
      name: "My Glass",
      materials: { all: { texture: "metal" }, board: { texture: "wood" } },
    });
    theme.colors.player1flat = "#ff000080";
    await dispatch("ui/SET_UI", ["themes", [...state.ui.themes, theme]]);
  }, OWN);
  await openSelector(page);
  // (the board's wood, the frame's metal, the flats see-through)
  await expect(subtitle(await row(page, "My Glass"))).toHaveText(
    "Wood, Metal, Glass"
  );
});
