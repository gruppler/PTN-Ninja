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
    if (state.ui.themeID === own) {
      await dispatch("ui/SET_UI", ["themeID", "classic"]);
    }
    await dispatch("ui/SET_UI", [
      "themes",
      state.ui.themes.filter((theme) => theme.id !== own),
    ]);
    // (mine, and whose show, as a fresh user has them)
    await dispatch("ui/SET_UI", [
      "board3DMaterials",
      state.ui.defaults.board3DMaterials,
    ]);
    await dispatch("ui/SET_UI", ["board3DMaterialsOverTheme", false]);
  }, OWN);
});

// A copy of Classic as a theme of your own, under OWN, with `more`
const saveOwn = (page, more = {}) =>
  page.evaluate(
    async ([id, more]) => {
      const { state, getters, dispatch } = window.app.$store;
      const theme = JSON.parse(JSON.stringify(getters["ui/theme"]("classic")));
      delete theme.isBuiltIn;
      Object.assign(theme, { id, name: "My Own" }, more);
      await dispatch("ui/SET_UI", ["themes", [...state.ui.themes, theme]]);
    },
    [OWN, more]
  );
const setMine = (page, materials) =>
  page.evaluate(
    (materials) =>
      window.app.$store.dispatch("ui/SET_UI", ["board3DMaterials", materials]),
    materials
  );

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

// (task 35) Each row names what the theme draws with when chosen: a theme
// without materials of its own draws mine (My Materials), and so names
// them; with "Use My Materials Over the Theme's" on, every theme does
test("a theme without materials of its own names mine", async ({ page }) => {
  await saveOwn(page);
  await setMine(page, {
    all: { texture: "wood" },
    board: { texture: "metal" },
  });
  await openSelector(page);
  await expect(subtitle(await row(page, "My Own"))).toHaveText("Metal, Wood");
  await expect(subtitle(await row(page, "Classic"))).toHaveText("Metal, Wood");
  // (a theme with its own: its own)
  await expect(subtitle(await row(page, "Zen"))).toHaveText("Wood, Stone");
  await closeSelector(page);
  await page.evaluate(() =>
    window.app.$store.dispatch("ui/SET_UI", ["board3DMaterialsOverTheme", true])
  );
  await openSelector(page);
  await expect(subtitle(await row(page, "Zen"))).toHaveText("Metal, Wood");
  await expect(subtitle(await row(page, "Luna"))).toHaveText("Metal, Wood");
  await closeSelector(page);
  // Mine with nothing set: a theme without its own names none
  await setMine(page, null);
  await openSelector(page);
  await expect(subtitle(await row(page, "My Own"))).toHaveCount(0);
  await expect(subtitle(await row(page, "Zen"))).toHaveCount(0);
});

// (task 35) A theme of your own whose materials the Materials dialog
// changes names them as changed
test("a theme of your own names materials the dialog gives it", async ({
  page,
}) => {
  await saveOwn(page, { materials: { all: { texture: "metal" } } });
  await page.evaluate(
    (id) => window.app.$store.dispatch("ui/SET_UI", ["themeID", id]),
    OWN
  );
  await openSelector(page);
  await expect(subtitle(await row(page, "My Own"))).toHaveText("Metal");
  await closeSelector(page);
  const dialog = page.locator(".materials-config .dialog-content");
  await page.evaluate(async () => {
    await window.app.$router.push("/materials").catch(() => {});
  });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.locator('[data-material-target][aria-pressed="true"]')
  ).toHaveAttribute("data-material-target", "theme");
  await dialog.locator('[data-material-part="all"]').click();
  const editing = dialog.locator("[data-material-editing]");
  await expect(editing).toHaveAttribute("data-material-editing", "all");
  await editing
    .locator(".material-textures [data-texture]")
    .filter({ hasText: /^\s*Wood\s*$/ })
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        (id) =>
          window.app.$store.state.ui.themes.find((theme) => theme.id === id)
            .materials.all.texture,
        OWN
      )
    )
    .toBe("wood");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
  await openSelector(page);
  await expect(subtitle(await row(page, "My Own"))).toHaveText("Wood");
});

// (task 35) With the theme editor open beside the Materials dialog, the
// dialog's changes to the theme's materials are the theme editor's until
// it saves; the list it shows names them on the theme chosen, as drawn
test("the theme editor's list names the theme's materials as edited", async ({
  page,
}) => {
  await saveOwn(page, { materials: { all: { texture: "metal" } } });
  await page.evaluate(
    (id) => window.app.$store.dispatch("ui/SET_UI", ["themeID", id]),
    OWN
  );
  await page.evaluate(async () => {
    await window.app.$router.push("/theme/materials").catch(() => {});
  });
  const dialog = page.locator(".materials-config .dialog-content");
  await expect(dialog).toBeVisible();
  await expect(page.locator(".theme-config-list")).toBeVisible();
  await dialog.locator('[data-material-part="all"]').click();
  const editing = dialog.locator("[data-material-editing]");
  await expect(editing).toHaveAttribute("data-material-editing", "all");
  await editing
    .locator(".material-textures [data-texture]")
    .filter({ hasText: /^\s*Wood\s*$/ })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.app.$store.state.ui.theme.materials.all)
    )
    .toMatchObject({ texture: "wood" });
  // (not kept yet: the theme editor's Save keeps it)
  expect(
    await page.evaluate(
      (id) =>
        window.app.$store.state.ui.themes.find((theme) => theme.id === id)
          .materials.all.texture,
      OWN
    )
  ).toBe("metal");
  await page.locator(".theme-config-list .q-field__control").first().click();
  await expect(page.locator(".theme-selector-option").first()).toBeVisible();
  await expect(subtitle(await row(page, "My Own"))).toHaveText("Wood");
});
