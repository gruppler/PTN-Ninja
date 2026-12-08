// @ts-check
// The theme list (components/controls/ThemeSelector.vue, its rows
// ThemeSelectorOption.vue): a theme that carries 3D materials names the
// textures they draw under its name, each once, the board's first, then the
// pieces' (task 31); a theme without shows its name alone, its row as tall
// as before, whatever My Materials hold (task 36)
const { test, expect } = require("./helpers");

const OWN = "theme-list-own";
// (the themes the guard below imports and copies, by their names' IDs)
const IMPORTED = "list-imported";
const COPIED = "list-zen-copy";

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
  // (each scroll given two frames, for the list to draw the rows it brings
  // into view before they are looked for)
  const scroll = (by) =>
    list.evaluate((menu, by) => {
      menu.scrollTop =
        by === null ? 0 : menu.scrollTop + by * menu.clientHeight;
      return new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve))
      );
    }, by);
  // (again from the top while the list still moves on its own: as it
  // opens, it scrolls to the theme chosen, and redraws its rows)
  await expect(async () => {
    await scroll(null);
    for (let i = 0; i < 40 && !(await option.count()); i++) {
      await scroll(0.5);
    }
    await option.scrollIntoViewIfNeeded({ timeout: 2000 });
    await expect(option).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 20000 });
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
  await page.evaluate(
    async (own) => {
      const { state, dispatch } = window.app.$store;
      if (own.includes(state.ui.themeID)) {
        await dispatch("ui/SET_UI", ["themeID", "classic"]);
      }
      await dispatch("ui/SET_UI", [
        "themes",
        state.ui.themes.filter((theme) => !own.includes(theme.id)),
      ]);
      // (mine, and whose show, as a fresh user has them)
      await dispatch("ui/SET_UI", [
        "board3DMaterials",
        state.ui.defaults.board3DMaterials,
      ]);
      await dispatch("ui/SET_UI", ["board3DMyMaterials", "unset"]);
    },
    [OWN, IMPORTED, COPIED]
  );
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
  // (Painted is named only where all of the board, or all of the pieces,
  // is: Discord's Painted frame and Luna's Painted dark squares and frame
  // lie beside their boards' textures, task 39)
  await expect(subtitle(discord)).toHaveText("Metal, Stone");
  const luna = await row(page, "Luna");
  await expect(subtitle(luna)).toHaveText("Stone");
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

// (task 30) A theme that names a lighting preset (utils/lighting.js) shows
// it after its textures, Indoor too; alone where it has no materials
test("a theme with lighting names it after its textures", async ({ page }) => {
  await saveOwn(page, {
    lighting: "spot",
    materials: { board: { texture: "wood" }, all: { texture: "stone" } },
  });
  await openSelector(page);
  await expect(subtitle(await row(page, "My Own"))).toHaveText(
    "Wood, Stone · Spot"
  );
  // A theme without lighting: its textures alone, as before
  await expect(subtitle(await row(page, "Zen"))).toHaveText("Wood, Stone");
  await closeSelector(page);
  // Lighting and no materials: the preset alone, Indoor too
  await page.evaluate(async (id) => {
    const { state, dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", [
      "themes",
      state.ui.themes.map((theme) => {
        if (theme.id !== id) return theme;
        const { materials, ...rest } = theme;
        return { ...rest, lighting: "indoor" };
      }),
    ]);
  }, OWN);
  await openSelector(page);
  await expect(subtitle(await row(page, "My Own"))).toHaveText("Indoor");
  await expect(subtitle(await row(page, "Classic"))).toHaveCount(0);
});

// (task 39) Painted is named for the board, or the pieces, only where all
// of it is Painted: a board all Painted beside stone pieces reads "Painted,
// Stone"; a stone board with a Painted frame, and stone pieces with Painted
// borders, read "Stone"
test("a theme names Painted only where all of the board or the pieces is", async ({
  page,
}) => {
  const painted = { texture: "none" };
  const stone = { texture: "stone" };
  await saveOwn(page, {
    materials: {
      board: painted,
      frame: painted,
      panel: painted,
      players: { 1: { flat: stone, cap: stone }, sync: true },
    },
  });
  await openSelector(page);
  await expect(subtitle(await row(page, "My Own"))).toHaveText(
    "Painted, Stone"
  );
  await closeSelector(page);
  await page.evaluate(
    async ([id, materials]) => {
      const { state, dispatch } = window.app.$store;
      await dispatch("ui/SET_UI", [
        "themes",
        state.ui.themes.map((theme) =>
          theme.id === id ? { ...theme, materials } : theme
        ),
      ]);
    },
    [
      OWN,
      {
        board: stone,
        frame: painted,
        panel: stone,
        players: {
          1: {
            flat: stone,
            flatBorder: painted,
            cap: stone,
            capBorder: painted,
          },
          sync: true,
        },
      },
    ]
  );
  await openSelector(page);
  await expect(subtitle(await row(page, "My Own"))).toHaveText("Stone");
});

// (task 36) A theme of your own carrying materials names them, however it
// came by them: imported, copied from a built-in theme that has them, or
// given them through the Materials dialog; mine (metal) never show for it
test("a theme of your own names its materials, imported, copied or given", async ({
  page,
}) => {
  await setMine(page, { all: { texture: "metal" } });
  // Imported (theme code, as Import in the settings takes it)
  await page.evaluate(async () => {
    const { getters, dispatch } = window.app.$store;
    const theme = JSON.parse(JSON.stringify(getters["ui/theme"]("classic")));
    delete theme.isBuiltIn;
    Object.assign(theme, {
      name: "List Imported",
      materials: { all: { texture: "stone" }, board: { texture: "wood" } },
    });
    delete theme.id;
    await dispatch("ui/IMPORT_THEME", JSON.stringify(theme));
  });
  // Copied: Zen chosen, renamed in the theme editor and saved
  await page.evaluate(() =>
    window.app.$store.dispatch("ui/SET_UI", ["themeID", "zen"])
  );
  await page.evaluate(async () => {
    await window.app.$router.push("/theme").catch(() => {});
  });
  const editor = page.locator(".theme-config");
  await expect(editor).toBeVisible();
  await editor.getByLabel("Name").fill("List Zen Copy");
  await editor.getByRole("button", { name: "Save" }).click();
  await expect(editor).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.app.$store.state.ui.themeID))
    .toBe(COPIED);
  // Given through the dialog: a theme of your own with none, chosen, its
  // own set picked in the Materials dialog and given Wood
  await saveOwn(page);
  await page.evaluate(
    (id) => window.app.$store.dispatch("ui/SET_UI", ["themeID", id]),
    OWN
  );
  await page.evaluate(async () => {
    await window.app.$router.push("/materials").catch(() => {});
  });
  const dialog = page.locator(".materials-config .dialog-content");
  await expect(dialog).toBeVisible();
  await dialog.locator('[data-material-target="theme"]').click();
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
  // (kept by the dialog's Save: task 39 fix 1)
  await dialog.locator("[data-material-save-theme]").click();
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate((id) => {
        const theme = window.app.$store.state.ui.themes.find(
          (theme) => theme.id === id
        );
        return theme.materials && theme.materials.all.texture;
      }, OWN)
    )
    .toBe("wood");
  await openSelector(page);
  await expect(subtitle(await row(page, "List Imported"))).toHaveText(
    "Wood, Stone"
  );
  await expect(subtitle(await row(page, "List Zen Copy"))).toHaveText(
    "Wood, Stone"
  );
  await expect(subtitle(await row(page, "My Own"))).toHaveText("Wood");
});

// (task 36) Each row names only the theme's own materials: a theme without
// any shows its name alone, whatever mine (My Materials) hold, chosen or
// not, and whatever Show My Materials says (task 44: Never, If Theme Has
// None or Always) a theme with its own still names them
test("a theme without materials of its own names none, whatever mine are", async ({
  page,
}) => {
  await saveOwn(page);
  await setMine(page, {
    all: { texture: "wood" },
    board: { texture: "metal" },
  });
  await openSelector(page);
  await expect(subtitle(await row(page, "My Own"))).toHaveCount(0);
  await expect(subtitle(await row(page, "Classic"))).toHaveCount(0);
  // (a theme with its own: its own)
  await expect(subtitle(await row(page, "Zen"))).toHaveText("Wood, Stone");
  await closeSelector(page);
  // Chosen (drawn with mine), and mine over every theme's
  await page.evaluate(async (id) => {
    const { dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", ["themeID", id]);
    await dispatch("ui/SET_UI", ["board3DMyMaterials", "always"]);
  }, OWN);
  await openSelector(page);
  await expect(subtitle(await row(page, "My Own"))).toHaveCount(0);
  await expect(subtitle(await row(page, "Zen"))).toHaveText("Wood, Stone");
  await expect(subtitle(await row(page, "Luna"))).toHaveText("Stone");
  await closeSelector(page);
  // Never: the same
  await page.evaluate(() =>
    window.app.$store.dispatch("ui/SET_UI", ["board3DMyMaterials", "never"])
  );
  await openSelector(page);
  await expect(subtitle(await row(page, "My Own"))).toHaveCount(0);
  await expect(subtitle(await row(page, "Classic"))).toHaveCount(0);
  await expect(subtitle(await row(page, "Zen"))).toHaveText("Wood, Stone");
  await expect(subtitle(await row(page, "Luna"))).toHaveText("Stone");
});

// (task 36) The Materials dialog editing mine leaves the row of the theme
// chosen as its own materials are
test("the dialog's changes to mine leave the chosen theme's row as it is", async ({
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
  await dialog.locator('[data-material-target="mine"]').click();
  await expect(
    dialog.locator('[data-material-target][aria-pressed="true"]')
  ).toHaveAttribute("data-material-target", "mine");
  await dialog.locator('[data-material-part="all"]').click();
  const editing = dialog.locator("[data-material-editing]");
  await expect(editing).toHaveAttribute("data-material-editing", "all");
  await editing
    .locator(".material-textures [data-texture]")
    .filter({ hasText: /^\s*Wood\s*$/ })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const mine = window.app.$store.state.ui.board3DMaterials;
        return mine && mine.all && mine.all.texture;
      })
    )
    .toBe("wood");
  await page.locator(".theme-config-list .q-field__control").first().click();
  await expect(page.locator(".theme-selector-option").first()).toBeVisible();
  await expect(subtitle(await row(page, "My Own"))).toHaveText("Metal");
});

// (task 35) A theme of your own whose materials the Materials dialog
// changes names them as changed, once saved (task 39 fix 1: the dialog's
// Save keeps them)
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
      page.evaluate(() => window.app.$store.state.ui.theme.materials.all)
    )
    .toMatchObject({ texture: "wood" });
  await dialog.locator("[data-material-save-theme]").click();
  await expect(dialog).toHaveCount(0);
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
  await openSelector(page);
  await expect(subtitle(await row(page, "My Own"))).toHaveText("Wood");
});

// (task 35) With the theme editor open beside the Materials dialog, the
// dialog's changes to the theme's materials wait for its own Save (task 39
// fix 1); the theme editor's list names them on the theme chosen, as drawn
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
  // (not kept yet: the Materials dialog's Save keeps it)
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
