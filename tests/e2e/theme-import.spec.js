// @ts-check
const { test, expect } = require("@playwright/test");
const { themeForExport } = require("../../src/themes.js");
const {
  minimizeMaterialSet,
  normalizeMaterialSet,
} = require("../../src/utils/materials.js");

/**
 * Importing theme code from Settings and the embed config, without opening
 * the theme editor.
 */

const themeCode = (name) =>
  JSON.stringify({
    name,
    isDark: true,
    colors: { primary: "#336699", secondary: "#996633" },
  });

async function openApp(page) {
  await page.goto("/settings/board");
  await page.waitForFunction(() => window.app && window.app.$store, {
    timeout: 30000,
  });
  await page.waitForSelector(".settings-dialog");
}

const themeID = (page) =>
  page.evaluate(() => window.app.$store.state.ui.themeID);
const savedNames = (page) =>
  page.evaluate(() => window.app.$store.state.ui.themes.map((t) => t.name));

test.describe("theme import", () => {
  test("a custom theme can be copied from beside Import, a built-in one can't", async ({
    page,
  }) => {
    await page.addInitScript((code) => {
      window.__copied = null;
      Object.defineProperty(navigator, "clipboard", {
        value: {
          readText: () => Promise.resolve(code),
          writeText: (text) => {
            window.__copied = text;
            return Promise.resolve();
          },
        },
      });
    }, themeCode("Copy Me"));
    await openApp(page);

    await expect(page.locator(".import-button-copy")).toHaveCount(0);

    await page.getByText("Import Theme").click();
    await expect.poll(() => themeID(page)).toBe("copy-me");

    const button = page.locator(".import-button-copy");
    await expect(button).toBeVisible();
    await button.click();
    const copied = await page.evaluate(() => window.__copied);
    expect(JSON.parse(copied).name).toBe("Copy Me");
  });

  test("a readable clipboard imports straight away", async ({ page }) => {
    await page.addInitScript((code) => {
      Object.defineProperty(navigator, "clipboard", {
        value: { readText: () => Promise.resolve(code) },
      });
    }, themeCode("Clip Theme"));
    await openApp(page);

    await page.getByText("Import Theme").click();
    await expect.poll(() => themeID(page)).toBe("clip-theme");
    await expect(page.locator(".import-button textarea")).toBeHidden();
    expect(await savedNames(page)).toContain("Clip Theme");
    expect(page.url()).not.toContain("/theme");
  });

  test("an unreadable clipboard opens a textarea to paste into", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: { readText: () => Promise.reject(new Error("denied")) },
      });
    });
    await openApp(page);

    await page.getByText("Import Theme").click();
    const textarea = page.locator(".import-button textarea");
    await expect(textarea).toBeVisible();

    await textarea.fill("not a theme");
    await expect(page.locator(".import-button")).toContainText(
      /valid theme code/i
    );
    expect(await themeID(page)).not.toBe("pasted");

    await textarea.fill(themeCode("Pasted"));
    await expect.poll(() => themeID(page)).toBe("pasted");
    await expect(textarea).toBeHidden();
  });

  test("the paste box takes the board menu's light or dark colors", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: { readText: () => Promise.reject(new Error("denied")) },
      });
    });
    await openApp(page);
    // Backlit: a dark UI color, with a light accent behind the board menu
    await page.evaluate(async () => {
      await window.app.$store.dispatch("ui/SET_UI", ["themeID", "backlit"]);
      await window.app.$router.push("/").catch(() => {});
    });
    await expect(page.locator(".settings-dialog")).toHaveCount(0);
    await page.locator(".board-toggles .board-prefs-btn").click();
    await page.locator(".q-menu .import-button .q-item").first().click();
    const textarea = page.locator(".q-menu .import-button textarea");
    await expect(textarea).toBeVisible();
    // Dark text, as on the rest of the menu, not the UI color's light text
    await expect(
      page.locator(".q-menu .import-button .q-field--dark")
    ).toHaveCount(0);
    const [r, g, b] = (
      await textarea.evaluate((el) => getComputedStyle(el).color)
    )
      .match(/[\d.]+/g)
      .map(Number);
    expect(r + g + b).toBeLessThan(3 * 128);
  });

  test("a name that is taken gets a number", async ({ page }) => {
    await page.addInitScript((code) => {
      Object.defineProperty(navigator, "clipboard", {
        value: { readText: () => Promise.resolve(code) },
      });
    }, themeCode("Classic"));
    await openApp(page);

    await page.getByText("Import Theme").click();
    await expect.poll(() => themeID(page)).toBe("classic-2");
  });

  test("the embed config uses an imported theme", async ({ page }) => {
    await page.addInitScript((code) => {
      Object.defineProperty(navigator, "clipboard", {
        value: { readText: () => Promise.resolve(code) },
      });
    }, themeCode("Embed Theme"));
    await page.goto("/embed");
    await page.waitForFunction(() => window.app && window.app.$store, {
      timeout: 30000,
    });

    await page.getByText("Import Theme").click();
    await expect
      .poll(() =>
        page.evaluate(
          () => window.app.$store.state.ui.embedConfig.ui.theme.name
        )
      )
      .toBe("Embed Theme");
    expect(page.url()).not.toContain("/theme");
  });

  test("the theme editor still imports pasted code", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: { readText: () => Promise.reject(new Error("denied")) },
      });
    });
    await page.goto("/theme");
    await page.waitForFunction(() => window.app && window.app.$store, {
      timeout: 30000,
    });

    await page.getByText("Import", { exact: true }).click();
    await page.locator(".import-button textarea").fill(themeCode("Edited"));
    await expect(
      page.locator('input[aria-label="Name"], input').first()
    ).toBeVisible();
    // (its name in the editor's field, the theme drawn keeping its own
    // till Save; its colours drawn)
    await expect(page.locator(".theme-config").getByLabel("Name")).toHaveValue(
      "Edited"
    );
    await expect
      .poll(() =>
        page.evaluate(() => window.app.$store.state.ui.theme.colors.primary)
      )
      .toBe("#336699");
    expect(
      await page.evaluate(() => window.app.$store.state.ui.theme.name)
    ).not.toBe("Edited");
  });

  // A theme's 3D materials: in its code, and back from it as they were
  test("a theme's materials go out in its code and come back", async ({
    page,
  }) => {
    await openApp(page);
    const materials = normalizeMaterialSet({
      // (a piece's border, its material's)
      all: { border: "edge" },
      players: {
        1: {
          flat: { texture: "wood", frost: 0.6, scaleY: 0.2 },
          cap: { border: "none" },
        },
      },
      board2: {
        texture: "wood",
        orientation: "seamlessVertical",
        scaleY: 0.8,
        scaleZ: 0.1,
      },
    });
    // (an old Orientation, read as the fields it lays: task 25)
    expect(materials.board2).toMatchObject({ layout: "seamless", angle: 90 });
    expect(materials.board2).not.toHaveProperty("orientation");
    expect(materials.all.border).toBe("edge");
    expect(materials.players[1].cap.border).toBe("none");
    const saved = await page.evaluate(async (materials) => {
      const store = window.app.$store;
      const theme = {
        ...JSON.parse(JSON.stringify(store.getters["ui/theme"]("classic"))),
        name: "Woody",
        id: "woody",
        materials,
      };
      delete theme.isBuiltIn;
      await store.dispatch("ui/SET_UI", [
        "themes",
        [theme, ...store.state.ui.themes],
      ]);
      return store.state.ui.themes[0];
    }, materials);
    try {
      expect(saved.materials).toEqual(materials);
      // (written out minimized: task 47)
      const code = themeForExport(saved);
      expect(code.materials).toEqual(minimizeMaterialSet(materials));
      expect(normalizeMaterialSet(code.materials)).toEqual(materials);
      const imported = await page.evaluate(
        (json) => window.app.$store.dispatch("ui/IMPORT_THEME", json),
        JSON.stringify(code)
      );
      expect(imported.name).toBe("Woody 2");
      expect(imported.materials).toEqual(saved.materials);
    } finally {
      await page.evaluate(() =>
        window.app.$store.dispatch("ui/SET_UI", [
          "themes",
          window.app.$store.state.ui.themes.filter(
            (theme) => !theme.name.startsWith("Woody")
          ),
        ])
      );
    }
  });

  // Materials in theme code that the app can't use are repaired or dropped
  // as the theme comes in: a bad texture is no texture, numbers are
  // clamped, Everything's keeps only what it sets, unknown parts and fields
  // (and the Rings material, gone) go; materials that are no set at all go
  test("importing a theme repairs its materials", async ({ page }) => {
    await openApp(page);
    const imported = await page.evaluate(async () => {
      const store = window.app.$store;
      const code = (name, materials) =>
        JSON.stringify({
          name,
          colors: { primary: "#336699", secondary: "#996633" },
          materials,
        });
      const repaired = await store.dispatch(
        "ui/IMPORT_THEME",
        code("Repaired", {
          all: { texture: "plastic", roughness: 3, opacity: 0.2 },
          table: {},
          // (the Rings material, gone)
          rings: { texture: "metal", roughness: 0.4 },
          extra: 1,
        })
      );
      const dropped = await store.dispatch(
        "ui/IMPORT_THEME",
        code("Dropped", 7)
      );
      await store.dispatch("ui/SET_UI", [
        "themes",
        store.state.ui.themes.filter(
          (theme) => !["repaired", "dropped"].includes(theme.id)
        ),
      ]);
      return { repaired, dropped };
    });
    const { materials } = imported.repaired;
    expect(materials.all).toEqual({ texture: "none", roughness: 1 });
    expect(materials).not.toHaveProperty("table");
    expect(materials).not.toHaveProperty("extra");
    expect(materials).not.toHaveProperty("rings");
    expect(materials).toEqual(
      normalizeMaterialSet({ all: { texture: "none", roughness: 1 } })
    );
    expect(imported.dropped).not.toHaveProperty("materials");
  });

  // The theme editor's Import repairs materials as importing elsewhere does
  test("the theme editor's Import repairs a theme's materials", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: { readText: () => Promise.reject(new Error("denied")) },
      });
    });
    await page.goto("/theme");
    await page.waitForFunction(() => window.app && window.app.$store, {
      timeout: 30000,
    });
    const paste = async (materials) => {
      await page.getByText("Import", { exact: true }).click();
      await page.locator(".import-button textarea").fill(
        JSON.stringify({
          name: "Edited",
          colors: { primary: "#336699", secondary: "#996633" },
          materials,
        })
      );
      // (in the editor's field: the theme drawn keeps its name till Save)
      await expect(
        page.locator(".theme-config").getByLabel("Name")
      ).toHaveValue("Edited");
    };
    await paste({ all: { texture: "plastic", roughness: 3 }, extra: 1 });
    await expect
      .poll(() =>
        page.evaluate(() => window.app.$store.state.ui.theme.materials)
      )
      .toEqual(
        normalizeMaterialSet({ all: { texture: "none", roughness: 1 } })
      );
    await paste(7);
    await expect
      .poll(() =>
        page.evaluate(() => "materials" in window.app.$store.state.ui.theme)
      )
      .toBe(false);
  });
});
