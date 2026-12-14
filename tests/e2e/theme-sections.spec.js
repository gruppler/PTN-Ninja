// @ts-check
const fs = require("fs");
const path = require("path");
const { test, expect } = require("@playwright/test");

/**
 * The theme editor's sections: Colors (the few the rest follow, and the
 * theme's colour harmony), then Interface, Pieces, Board, Rings and PTN, each
 * Automatic (its colours derived or picked) or Custom (each colour shown, and
 * automatic until it's set), each with a harmony of its own.
 */

// The fixtures were worked out once by origin/dev's theme code (e8282dff:
// src/themes.js, src/utils/ptnColors.js and src/utils/oklch.js, run in
// Node), before sections had modes and harmonies of their own. This spec
// only reads them. (theme-builtins: worked out again the same way by this
// branch's theme code as it was before those came to it, 740826f6, whose
// built-in themes differ from dev's: a wall's text flags, and Aether's
// see-through pieces.)
const fixture = (name) =>
  JSON.parse(
    fs.readFileSync(path.join(__dirname, "fixtures", name + ".json"), "utf8")
  );

async function openApp(page, path = "/") {
  await page.goto(path);
  await page.waitForFunction(() => window.app && window.app.$game, null, {
    timeout: 60000,
  });
}

// The app's own modules, from the dev server's bundle, so the colours the
// theme code works out can be compared with what it worked out before
const withModules = (page) =>
  page.evaluate(() => {
    if (!window.__modules) {
      let require;
      window.webpackJsonp.push([
        ["__modules"],
        { __modules: (module, exports, r) => (require = r) },
        [["__modules"]],
      ]);
      window.__modules = {
        themes: require("./src/themes.js"),
        ptn: require("./src/utils/ptnColors.js"),
        image: require("./src/utils/imageExport.js"),
      };
    }
  });

// Every built-in theme's colours: as loaded; as exported and imported again;
// with each colour derived or picked again under a theme-wide harmony
const builtInColors = async (page) => {
  await withModules(page);
  return page.evaluate(() => {
    const { themes, ptn } = window.__modules;
    const clone = (value) => JSON.parse(JSON.stringify(value));
    const computed = (theme) => {
      const props = {};
      Object.keys(theme)
        .filter((key) => typeof theme[key] === "boolean")
        .sort()
        .forEach((key) => (props[key] = theme[key]));
      return props;
    };
    const result = {};
    themes.THEMES.forEach((builtIn) => {
      const theme = clone(builtIn);
      const imported = themes.computeMissing(
        clone(themes.themeForExport({ ...clone(theme), isBuiltIn: false }))
      );
      const harmonized = {};
      ["triadic", "complementary"].forEach((id) => {
        const h = clone(theme);
        h.harmonies = [id];
        themes.deriveColors(h);
        ptn.pickPtnColors(h, ptn.PTN_COLOR_KEYS);
        harmonized[id] = h.colors;
      });
      result[theme.id] = {
        colors: theme.colors,
        computed: computed(theme),
        imported: imported.colors,
        harmonized,
      };
    });
    return result;
  });
};

const themeColors = (page) =>
  page.evaluate(() => ({ ...window.app.$store.state.ui.theme.colors }));
const editorTheme = (page) =>
  page.evaluate(() =>
    JSON.parse(JSON.stringify(window.app.$store.state.ui.theme))
  );

// The rings an image of the board is drawn with, in a theme: each of those it
// draws, from the options the PNG export gives the renderer
const imageRings = async (page, themeID) => {
  await withModules(page);
  return page.evaluate((themeID) => {
    const store = window.app.$store;
    const { theme } = window.__modules.image.imageOptions(store, {
      ...store.state.ui.pngConfig,
      themeID,
    });
    return Array.from({ length: theme.rings }, (_, i) =>
      theme.colors[`ring${i + 1}`] === undefined
        ? "undefined"
        : theme.colors[`ring${i + 1}`]
    );
  }, themeID);
};

// The rings a dark theme leaves to itself, as they were before sections had
// harmonies of their own
const DARK_RINGS = ["#ffffff44", "#ffffff88", "#ffffffcc", "#ffffffff"];

test("every built-in theme's colours are as they were", async ({ page }) => {
  await openApp(page);
  const colors = await builtInColors(page);
  const before = fixture("theme-builtins");
  expect(Object.keys(colors).sort()).toEqual(Object.keys(before).sort());
  for (const id of Object.keys(before)) {
    expect(colors[id], id).toEqual(before[id]);
  }
});

// Theme code as the editor exported it before sections had modes and
// harmonies of their own (Stealth, with a theme-wide harmony and its four
// default rings), with the colours it imported to then

test("theme code exported before section harmonies imports to the same colours", async ({
  page,
}) => {
  await openApp(page);
  await withModules(page);
  const { code, colors } = fixture("theme-old-export");
  const imported = await page.evaluate(
    (code) => window.app.$store.dispatch("ui/IMPORT_THEME", code),
    code
  );
  expect(imported.colors).toEqual(colors);
  expect(imported.sectionHarmonies).toBeUndefined();
  // Its rings stored, and drawn in an image
  expect(await imageRings(page, imported.id)).toEqual(
    DARK_RINGS.slice(0, imported.rings)
  );
  // Shown, it has the same colours
  await page.evaluate(
    (id) => window.app.$store.dispatch("ui/SET_UI", ["themeID", id]),
    imported.id
  );
  await expect.poll(() => themeColors(page)).toEqual(colors);
});

// OKLCH hue, in degrees, and chroma of a hex colour
const oklch = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return {
    c: Math.sqrt(A * A + B * B),
    h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360,
  };
};
const apart = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

// A theme of Classic's five colours (and its text colours), with every other
// colour left to the theme, but those in `set`
const SOURCE_KEYS = [
  "primary",
  "secondary",
  "ui",
  "player1",
  "player2",
  "textLight",
  "textDark",
  "umbra",
];
const useTheme = (page, set = {}, extra = {}) =>
  page.evaluate(
    async ({ set, extra, keys }) => {
      const store = window.app.$store;
      const classic = store.getters["ui/theme"]("classic");
      const colors = {};
      keys.forEach((key) => (colors[key] = classic.colors[key]));
      const theme = {
        ...JSON.parse(JSON.stringify(classic)),
        name: "Sections",
        id: "sections",
        colors: { ...colors, ...set },
        ...extra,
      };
      delete theme.isBuiltIn;
      delete theme.isDark;
      await store.dispatch("ui/SET_UI", [
        "themes",
        [theme, ...store.state.ui.themes.filter((t) => t.id !== "sections")],
      ]);
      await store.dispatch("ui/SET_UI", ["themeID", "sections"]);
    },
    { set, extra, keys: SOURCE_KEYS }
  );

const openEditor = async (page) => {
  await page.evaluate(async () => {
    await window.app.$router.push("/theme").catch(() => {});
  });
  await page.waitForSelector(".theme-config");
};

const section = (page, id) =>
  page.locator(`.theme-config [data-section="${id}"]`);
const modeButton = (page, id, mode) =>
  section(page, id)
    .locator("[data-section-mode]")
    .getByRole("button", { name: mode, exact: true });
const field = (page, key) =>
  page.locator(`.theme-config input[data-color="${key}"]`);
const source = (page, key) =>
  field(page, key).getAttribute("data-color-source");
const autoButton = (page, key) =>
  page.locator(`.theme-config [data-auto-color="${key}"]`);
const setColor = (page, key, value) => field(page, key).fill(value);
const chooseHarmony = async (page, id, name) => {
  await page
    .locator(".theme-config .q-field")
    .filter({ has: page.locator(`[data-harmonies="${id}"]`) })
    .locator(".q-select__dropdown-icon")
    .click();
  await page.getByRole("option", { name, exact: true }).click();
  // One at a time: the menu closes as it's chosen
  await expect(page.getByRole("option")).toHaveCount(0);
};
const clearHarmony = (page, id) =>
  page
    .locator(".theme-config .q-field")
    .filter({ has: page.locator(`[data-harmonies="${id}"]`) })
    .locator(".q-field__focusable-action")
    .click();

const BOARD = ["board1", "board2", "board3"];
const RINGS = ["ring1", "ring2", "ring3", "ring4"];

test.describe("theme editor sections", () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page);
    await page.evaluate(() => localStorage.removeItem("themeContentsHidden"));
  });

  test("are Colors, then Interface, Pieces, Board, Rings and PTN, each Automatic or Custom; no Manual Mode", async ({
    page,
  }) => {
    await useTheme(page);
    await openEditor(page);
    await expect(
      page.locator("#theme-contents [data-section-link]")
    ).toHaveText([
      "Theme",
      "Colors",
      "Interface",
      "Pieces",
      "Board",
      "Rings",
      "PTN",
    ]);
    await expect(page.locator(".theme-config")).not.toContainText(
      "Manual Mode"
    );
    expect(
      await page.evaluate(() => "themeManualMode" in window.app.$store.state.ui)
    ).toBe(false);

    // Colors: the five, and the theme's harmony; no mode
    for (const key of ["primary", "secondary", "ui", "player1", "player2"]) {
      await expect(
        section(page, "colors").locator(`[data-color="${key}"]`)
      ).toHaveCount(1);
    }
    await expect(
      section(page, "colors").locator("[data-section-mode]")
    ).toHaveCount(0);
    await expect(
      section(page, "colors").locator('[data-harmonies="theme"]')
    ).toHaveCount(1);

    const controls = {
      pieces: ["Piece Border Width"],
      board: ["Board Style", "Checker"],
      rings: ["From Center", "Rings"],
      ptn: ["Text Shadow"],
    };
    // Interface's text colours and shadow are its own, never left to the
    // theme; each player's Wall and Capstone Border follow another colour
    // (piece-colors.spec.js), so are not left to the theme either
    const counts = { interface: 5, pieces: 12, board: 3, rings: 4, ptn: 18 };
    const player = ["auto", "auto", "fixed", "auto", "auto", "fixed"];
    for (const id of ["interface", "pieces", "board", "rings", "ptn"]) {
      // Nothing set: Automatic, with no colour fields but a harmony
      await expect(section(page, id)).toHaveAttribute("data-mode", "auto");
      await expect(section(page, id).locator("input[data-color]")).toHaveCount(
        0
      );
      await expect(
        section(page, id).locator(`[data-harmonies="${id}"]`)
      ).toHaveCount(1);
      await expect(section(page, id)).toContainText(
        id === "rings"
          ? "Tints the automatic rings"
          : "Overrides the theme's harmony"
      );
      for (const text of controls[id] || []) {
        await expect(section(page, id)).toContainText(text);
      }
      // Custom: every colour, each automatic
      await modeButton(page, id, "Custom").click();
      await expect(section(page, id)).toHaveAttribute("data-mode", "custom");
      const fields = section(page, id).locator("input[data-color]");
      await expect(fields).toHaveCount(counts[id]);
      // Each left to the theme
      expect(
        await fields.evaluateAll((els) =>
          els.map((el) => el.dataset.colorSource)
        )
      ).toEqual(
        id === "interface"
          ? ["auto", "auto", "fixed", "fixed", "fixed"]
          : id === "pieces"
          ? [...player, ...player]
          : Array(counts[id]).fill("auto")
      );
      await expect(
        section(page, id).locator(`[data-harmonies="${id}"]`)
      ).toHaveCount(1);
      for (const text of controls[id] || []) {
        await expect(section(page, id)).toContainText(text);
      }
      // Back, with nothing set: no question
      await modeButton(page, id, "Automatic").click();
      await expect(section(page, id)).toHaveAttribute("data-mode", "auto");
      await expect(page.locator(".q-dialog:not(.theme-config)")).toHaveCount(0);
    }
    await expect(section(page, "ptn").locator(".ptn-preview")).toHaveCount(1);
    await modeButton(page, "ptn", "Custom").click();
    await expect(section(page, "ptn").locator("input[data-color]")).toHaveCount(
      18
    );
    await expect(section(page, "ptn").locator(".ptn-preview")).toHaveCount(1);
    await modeButton(page, "board", "Custom").click();
    await expect(
      section(page, "board").locator("input[data-color]")
    ).toHaveCount(3);
  });

  test("a theme that sets a Board colour opens Board as Custom, the rest Automatic", async ({
    page,
  }) => {
    await useTheme(page, { board1: "#123456" });
    await openEditor(page);
    await expect(section(page, "board")).toHaveAttribute("data-mode", "custom");
    for (const key of BOARD) {
      await expect(field(page, key)).toBeVisible();
    }
    expect(await source(page, "board1")).toBe("custom");
    expect(await source(page, "board2")).toBe("auto");
    await expect(autoButton(page, "board1")).toHaveCount(1);
    await expect(autoButton(page, "board2")).toHaveCount(0);
    for (const id of ["interface", "pieces", "rings", "ptn"]) {
      await expect(section(page, id)).toHaveAttribute("data-mode", "auto");
    }
  });

  test("a colour set in Custom has a way back to automatic; the others never change", async ({
    page,
  }) => {
    await useTheme(page);
    await openEditor(page);
    const before = await themeColors(page);
    await modeButton(page, "pieces", "Custom").click();
    await setColor(page, "player1road", "#ff00ff");
    await expect
      .poll(async () => (await themeColors(page)).player1road)
      .toBe("#ff00ff");
    await expect.poll(() => source(page, "player1road")).toBe("custom");
    await expect(autoButton(page, "player1road")).toHaveCount(1);
    await expect(
      section(page, "pieces").locator("[data-auto-color]")
    ).toHaveCount(1);
    const set = await themeColors(page);
    for (const key of Object.keys(before)) {
      if (key !== "player1road") {
        expect(set[key], key).toBe(before[key]);
      }
    }

    await autoButton(page, "player1road").click();
    await expect
      .poll(async () => (await themeColors(page)).player1road)
      .toBe(before.player1road);
    await expect.poll(() => source(page, "player1road")).toBe("auto");
    await expect(autoButton(page, "player1road")).toHaveCount(0);
    expect(await themeColors(page)).toEqual(before);
  });

  test("Automatic, with colours set, asks first, and then returns them to automatic", async ({
    page,
  }) => {
    await useTheme(page);
    const auto = await themeColors(page);
    await useTheme(page, { board1: "#123456", board3: "#654321" });
    await openEditor(page);
    const confirm = page
      .locator(".q-dialog:not(.theme-config)")
      .filter({ hasText: "automatic" });

    // No: as it was
    await modeButton(page, "board", "Automatic").click();
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(confirm).toHaveCount(0);
    await expect(section(page, "board")).toHaveAttribute("data-mode", "custom");
    expect((await themeColors(page)).board1).toBe("#123456");

    // Yes: every one back
    await modeButton(page, "board", "Automatic").click();
    await confirm.getByRole("button", { name: "OK" }).click();
    await expect(section(page, "board")).toHaveAttribute("data-mode", "auto");
    await expect(
      section(page, "board").locator("input[data-color]")
    ).toHaveCount(0);
    await expect.poll(() => themeColors(page)).toEqual(auto);
  });

  test("a harmony is one at a time: another replaces it, and a theme saved with several follows its first", async ({
    page,
  }) => {
    const field = (id) =>
      page
        .locator(".theme-config .q-field")
        .filter({ has: page.locator(`[data-harmonies="${id}"]`) });
    const harmonies = () =>
      page.evaluate(() => {
        const { harmonies, sectionHarmonies } =
          window.app.$store.state.ui.theme;
        return { harmonies, sectionHarmonies };
      });

    // Saved while several could be chosen: the first of each
    await useTheme(
      page,
      {},
      {
        harmonies: ["triadic", "complementary"],
        sectionHarmonies: { board: ["analogous", "tetradic"] },
      }
    );
    const firstOnly = await page.evaluate(() =>
      JSON.parse(JSON.stringify(window.app.$store.state.ui.theme.colors))
    );
    await useTheme(
      page,
      {},
      {
        harmonies: ["triadic"],
        sectionHarmonies: { board: ["analogous"] },
      }
    );
    expect(
      await page.evaluate(() =>
        JSON.parse(JSON.stringify(window.app.$store.state.ui.theme.colors))
      )
    ).toEqual(firstOnly);
    await useTheme(
      page,
      {},
      {
        harmonies: ["triadic", "complementary"],
        sectionHarmonies: { board: ["analogous", "tetradic"] },
      }
    );
    await openEditor(page);
    await expect(field("theme")).toContainText("Triadic");
    await expect(field("theme")).not.toContainText("Complementary");
    await expect(field("board")).toContainText("Analogous");
    await expect(field("board")).not.toContainText("Tetradic");

    // Another chosen: in its place
    await chooseHarmony(page, "theme", "Complementary");
    await chooseHarmony(page, "board", "Tetradic");
    await expect.poll(harmonies).toEqual({
      harmonies: ["complementary"],
      sectionHarmonies: { board: ["tetradic"] },
    });
    await expect(field("theme")).not.toContainText("Triadic");
    await expect(field("board")).not.toContainText("Analogous");

    // A section without its own shows the theme's it follows; the rings,
    // which only follow their own, none
    await expect(field("pieces")).toContainText(
      "Same as theme (Complementary)"
    );
    await expect(field("rings")).toContainText("None");
  });

  test("a harmony is based on Primary, or another of the five Colors chosen in Based On, shown while any harmony is", async ({
    page,
  }) => {
    // Player 1 red, far from Primary's green
    await useTheme(page, { player1: "#d32f2f" });
    await openEditor(page);
    const base = page
      .locator(".theme-config .q-field")
      .filter({ has: page.locator("[data-harmony-base]") });
    const stored = () =>
      page.evaluate(() => window.app.$store.state.ui.theme.harmonyBase);
    const firstShown = () =>
      page
        .locator(".theme-config .q-field")
        .filter({ has: page.locator('[data-harmonies="theme"]') })
        .locator(".harmony-preview span")
        .first()
        .evaluate((el) => getComputedStyle(el).backgroundColor);

    // No harmony: nothing to base
    await expect(base).toHaveCount(0);
    await chooseHarmony(page, "theme", "Complementary");
    await expect(base).toContainText("Primary");
    await expect(section(page, "colors")).toContainText(
      "hues that go with Primary"
    );
    // Its first colour is the base colour itself
    expect(await firstShown()).toBe("rgb(139, 195, 74)");
    const before = await themeColors(page);

    // Based on Player 1: its colours, and the automatic ones, follow it
    await base.locator(".q-select__dropdown-icon").click();
    await page.getByRole("option", { name: "Player 1", exact: true }).click();
    await expect.poll(stored).toBe("player1");
    await expect(base).toContainText("Player 1");
    await expect(section(page, "colors")).toContainText(
      "hues that go with Player 1"
    );
    await expect.poll(firstShown).toBe("rgb(211, 47, 47)");
    await expect
      .poll(async () => (await themeColors(page)).board1)
      .not.toBe(before.board1);

    // Back to Primary: as it was, and nothing stored
    await base.locator(".q-select__dropdown-icon").click();
    await page.getByRole("option", { name: "Primary", exact: true }).click();
    await expect.poll(stored).toBe(undefined);
    await expect.poll(() => themeColors(page)).toEqual(before);

    // A section's harmony alone shows it too
    await clearHarmony(page, "theme");
    await expect(base).toHaveCount(0);
    await chooseHarmony(page, "board", "Triadic");
    await expect(base).toHaveCount(1);
  });

  test("a harmony's colours are offered in its colours' pickers, as its option shows them", async ({
    page,
  }) => {
    await useTheme(page);
    await openEditor(page);
    await chooseHarmony(page, "theme", "Triadic");
    const field = page
      .locator(".theme-config .q-field")
      .filter({ has: page.locator('[data-harmonies="theme"]') });
    // The colours beside its name
    const shown = await field
      .locator(".harmony-preview span")
      .evaluateAll((els) =>
        els.map((el) => getComputedStyle(el).backgroundColor)
      );
    expect(shown).toHaveLength(3);

    // In Colors' pickers: the same three, and one picks its colour
    await page
      .locator(".theme-config .q-field")
      .filter({ has: page.locator('input[data-color="secondary"]') })
      .locator(".q-field__append .q-btn")
      .click();
    const offered = page.locator(".oklch-picker [data-harmony-colors] > *");
    await expect(offered).toHaveCount(3);
    expect(
      await offered.evaluateAll((els) =>
        els.map((el) => getComputedStyle(el).backgroundColor)
      )
    ).toEqual(shown);
    const hex = await offered.nth(1).getAttribute("aria-label");
    await offered.nth(1).click();
    await expect
      .poll(() =>
        page.evaluate(() => window.app.$store.state.ui.theme.colors.secondary)
      )
      .toBe(hex);
    await page.keyboard.press("Escape");
    await expect(page.locator(".oklch-picker")).toHaveCount(0);

    // And in a section's, which follows the theme's
    await modeButton(page, "board", "Custom").click();
    await page
      .locator(".theme-config .q-field")
      .filter({ has: page.locator('input[data-color="board1"]') })
      .locator(".q-field__append .q-btn")
      .last()
      .click();
    await expect(
      page.locator(".oklch-picker [data-harmony-colors] > *")
    ).toHaveCount(3);
  });

  test("a Board harmony steers Board's automatic colours and no other section's; cleared, they're as they were", async ({
    page,
  }) => {
    await useTheme(page);
    await openEditor(page);
    const before = await themeColors(page);
    await chooseHarmony(page, "board", "Complementary");
    await expect
      .poll(async () => {
        const now = await themeColors(page);
        return BOARD.some((key) => now[key] !== before[key]);
      })
      .toBe(true);
    const after = await themeColors(page);
    for (const key of Object.keys(before)) {
      if (!BOARD.includes(key)) {
        expect(after[key], key).toBe(before[key]);
      }
    }
    expect(
      await page.evaluate(
        () => window.app.$store.state.ui.theme.sectionHarmonies
      )
    ).toEqual({ board: ["complementary"] });
    // Its colours' pickers offer its hues
    await modeButton(page, "board", "Custom").click();
    await page
      .locator(".theme-config .q-field")
      .filter({ has: page.locator('input[data-color="board1"]') })
      .locator(".q-field__append .q-btn")
      .last()
      .click();
    await expect(
      page.locator(".oklch-picker [data-harmony-colors] > *")
    ).toHaveCount(2);
    await page.keyboard.press("Escape");
    await expect(page.locator(".oklch-picker")).toHaveCount(0);

    await clearHarmony(page, "board");
    await expect.poll(() => themeColors(page)).toEqual(before);
    expect(
      await page.evaluate(
        () => "sectionHarmonies" in window.app.$store.state.ui.theme
      )
    ).toBe(false);
  });

  test("a Rings harmony tints the automatic rings, as opaque as they were; a ring that's set stays", async ({
    page,
  }) => {
    await useTheme(page, { ring2: "#ff000088" }, { rings: 4 });
    await openEditor(page);
    const before = await themeColors(page);
    await expect(section(page, "rings")).toHaveAttribute("data-mode", "custom");
    await chooseHarmony(page, "rings", "Triadic");
    await expect
      .poll(async () => (await themeColors(page)).ring1)
      .not.toBe(before.ring1);
    const after = await themeColors(page);
    const base = oklch(after.primary).h;
    const hues = [0, 120, 240].map((turn) => (base + turn) % 360);
    for (const [n, key] of RINGS.entries()) {
      if (key === "ring2") {
        expect(after[key]).toBe("#ff000088");
        continue;
      }
      const tint = oklch(after[key]);
      expect(tint.c, key).toBeGreaterThan(0.04);
      expect(apart(tint.h, hues[n % hues.length]), key).toBeLessThan(8);
      // As opaque as it was
      expect(after[key].slice(7), key).toBe(before[key].slice(7));
    }
    // Cleared, as they were
    await clearHarmony(page, "rings");
    await expect.poll(() => themeColors(page)).toEqual(before);

    // Tinted again, then Automatic with no harmony: as they were before
    // sections had harmonies of their own
    await chooseHarmony(page, "rings", "Triadic");
    await expect
      .poll(async () => (await themeColors(page)).ring1)
      .not.toBe(before.ring1);
    await modeButton(page, "rings", "Automatic").click();
    await page
      .locator(".q-dialog:not(.theme-config)")
      .filter({ hasText: "automatic" })
      .getByRole("button", { name: "OK" })
      .click();
    await expect(section(page, "rings")).toHaveAttribute("data-mode", "auto");
    await clearHarmony(page, "rings");
    await expect
      .poll(async () => {
        const colors = await themeColors(page);
        return RINGS.map((key) => colors[key]);
      })
      .toEqual(DARK_RINGS);
  });

  test("the theme's harmony leaves the rings be", async ({ page }) => {
    await useTheme(page, {}, { rings: 4 });
    await openEditor(page);
    const before = await themeColors(page);
    expect(RINGS.map((key) => before[key])).toEqual(DARK_RINGS);
    await chooseHarmony(page, "theme", "Triadic");
    await expect
      .poll(async () => (await themeColors(page)).board1)
      .not.toBe(before.board1);
    const after = await themeColors(page);
    expect(RINGS.map((key) => after[key])).toEqual(DARK_RINGS);
    await expect(section(page, "rings")).toHaveAttribute("data-mode", "auto");
  });

  test("rings it doesn't draw don't make Rings Custom, and aren't asked about", async ({
    page,
  }) => {
    await useTheme(page, { ring4: "#ff0000ff" }, { rings: 2 });
    await openEditor(page);
    await expect(section(page, "rings")).toHaveAttribute("data-mode", "auto");
    await modeButton(page, "rings", "Custom").click();
    await expect(section(page, "rings")).toHaveAttribute("data-mode", "custom");
    await expect(
      section(page, "rings").locator("[data-auto-color]:visible")
    ).toHaveCount(0);
    // Automatic again: no question, and every ring as the theme has it
    await modeButton(page, "rings", "Automatic").click();
    await expect(section(page, "rings")).toHaveAttribute("data-mode", "auto");
    await expect(page.locator(".q-dialog:not(.theme-config)")).toHaveCount(0);
    await expect
      .poll(async () => {
        const colors = await themeColors(page);
        return RINGS.map((key) => colors[key]);
      })
      .toEqual(DARK_RINGS);
  });

  test("a theme saved before section harmonies, with a theme-wide harmony and its rings untouched, opens Rings Automatic and keeps its rings", async ({
    page,
  }) => {
    const { stored, colors } = fixture("theme-old-saved");
    await page.evaluate(async (stored) => {
      const store = window.app.$store;
      await store.dispatch("ui/SET_UI", [
        "themes",
        [stored, ...store.state.ui.themes.filter((t) => t.id !== stored.id)],
      ]);
      await store.dispatch("ui/SET_UI", ["themeID", stored.id]);
    }, stored);
    // Shown as it was
    await expect.poll(() => themeColors(page)).toEqual(colors);
    expect(await imageRings(page, stored.id)).toEqual(DARK_RINGS);

    await openEditor(page);
    await expect(section(page, "rings")).toHaveAttribute("data-mode", "auto");
    expect(await themeColors(page)).toEqual(colors);
    await modeButton(page, "rings", "Custom").click();
    const fields = section(page, "rings").locator("input[data-color]");
    await expect(fields).toHaveCount(4);
    expect(
      await fields.evaluateAll((els) => els.map((el) => el.dataset.colorSource))
    ).toEqual(Array(4).fill("auto"));
    await expect(
      section(page, "rings").locator("[data-auto-color]")
    ).toHaveCount(0);
    await modeButton(page, "rings", "Automatic").click();
    await expect(section(page, "rings")).toHaveAttribute("data-mode", "auto");
    await expect(page.locator(".q-dialog:not(.theme-config)")).toHaveCount(0);

    // Saved again (as a copy), its rings as they were
    const dialog = page.locator(".theme-config");
    await dialog.getByLabel("Name", { exact: true }).fill("Old Saved 2");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    const saved = await page.evaluate(() =>
      window.app.$store.state.ui.themes.find((t) => t.id === "old-saved-2")
    );
    expect(RINGS.map((key) => saved.colors[key])).toEqual(DARK_RINGS);
    expect(await imageRings(page, "old-saved-2")).toEqual(DARK_RINGS);
    expect(await themeColors(page)).toEqual(colors);
  });

  test("a theme saved with its rings left to it draws every ring in an image", async ({
    page,
  }) => {
    await useTheme(page, {}, { rings: 4 });
    await openEditor(page);
    const dialog = page.locator(".theme-config");
    await dialog.getByLabel("Name", { exact: true }).fill("Plain Rings");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    const saved = await page.evaluate(() =>
      window.app.$store.state.ui.themes.find((t) => t.id === "plain-rings")
    );
    expect(RINGS.map((key) => saved.colors[key])).toEqual(DARK_RINGS);
    expect(await imageRings(page, "plain-rings")).toEqual(DARK_RINGS);
  });

  test("section harmonies are saved, exported and imported with the theme", async ({
    page,
  }) => {
    await page.evaluate(() => {
      window.__copied = null;
      window.__clipboard = "";
      Object.defineProperty(navigator, "canShare", { value: undefined });
      Object.defineProperty(navigator, "clipboard", {
        value: {
          readText: () => Promise.resolve(window.__clipboard),
          writeText: (text) => {
            window.__copied = text;
            return Promise.resolve();
          },
        },
      });
    });
    await useTheme(page, {}, { rings: 2 });
    await openEditor(page);
    const dialog = page.locator(".theme-config");
    await chooseHarmony(page, "board", "Complementary");
    await chooseHarmony(page, "rings", "Triadic");
    await expect
      .poll(() =>
        page.evaluate(() => window.app.$store.state.ui.theme.sectionHarmonies)
      )
      .toEqual({ board: ["complementary"], rings: ["triadic"] });
    const colors = await themeColors(page);
    await dialog.getByLabel("Name", { exact: true }).fill("Harmonized");

    // Exported, without the PTN colours left to the theme, with every ring
    // as tinted
    const tinted = RINGS.map((key) => colors[key]);
    expect(tinted.slice(0, 2)).not.toEqual(DARK_RINGS.slice(0, 2));
    await dialog.getByRole("button", { name: "Copy" }).click();
    await expect.poll(() => page.evaluate(() => window.__copied)).toBeTruthy();
    const code = JSON.parse(await page.evaluate(() => window.__copied));
    expect(code.sectionHarmonies).toEqual({
      board: ["complementary"],
      rings: ["triadic"],
    });
    expect(Object.keys(code.colors).filter((k) => /^ptn/.test(k))).toEqual([]);
    expect(RINGS.map((key) => code.colors[key])).toEqual(tinted);

    // Saved, likewise
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    const saved = await page.evaluate(() =>
      window.app.$store.state.ui.themes.find((t) => t.name === "Harmonized")
    );
    expect(saved.sectionHarmonies).toEqual(code.sectionHarmonies);
    expect(Object.keys(saved.colors).filter((k) => /^ptn/.test(k))).toEqual([]);
    expect(RINGS.map((key) => saved.colors[key])).toEqual(tinted);
    expect(await imageRings(page, saved.id)).toEqual(tinted.slice(0, 2));
    // In use, as it was in the editor
    expect(await themeColors(page)).toEqual(colors);

    // Imported, unknown ids left out, to the same colours
    const imported = await page.evaluate(
      (code) => window.app.$store.dispatch("ui/IMPORT_THEME", code),
      JSON.stringify({
        ...code,
        name: "Harmonized In",
        sectionHarmonies: {
          ...code.sectionHarmonies,
          board: ["complementary", "bogus"],
          nowhere: ["triadic"],
          pieces: ["bogus"],
        },
      })
    );
    expect(imported.sectionHarmonies).toEqual(code.sectionHarmonies);
    expect(imported.colors).toEqual(colors);
    const stored = await page.evaluate(
      (id) => window.app.$store.state.ui.themes.find((t) => t.id === id),
      imported.id
    );
    expect(RINGS.map((key) => stored.colors[key])).toEqual(tinted);
    expect(await imageRings(page, imported.id)).toEqual(tinted.slice(0, 2));
    // And opened in the editor, its sections' harmonies show, its tinted
    // rings left to it
    await page.evaluate(
      (id) => window.app.$store.dispatch("ui/SET_UI", ["themeID", id]),
      imported.id
    );
    await openEditor(page);
    await expect(
      page
        .locator(".theme-config .q-field")
        .filter({ has: page.locator('[data-harmonies="board"]') })
    ).toContainText("Complementary");
    await expect(section(page, "rings")).toHaveAttribute("data-mode", "auto");
  });
});
