// @ts-check
const fs = require("fs");
const { devices } = require("@playwright/test");
const { test, expect } = require("./helpers");
const { importSettings } = require("../../src/settings/backup.js");
const {
  emptyMaterialSet,
  minimizeMaterialSet,
  normalizeMaterial,
  normalizeMaterialSet,
  resolveMaterials,
} = require("../../src/utils/materials.js");

/**
 * The Settings dialog's footer: exporting the settings to a file and
 * importing them back. Each test has a page of its own, since an import
 * rewrites the stored settings and reloads.
 */

const ready = (page) =>
  page.waitForFunction(() => window.app && window.app.$store, null, {
    timeout: 30000,
  });

async function freshPage(browser, baseURL, storage = {}) {
  const context = await browser.newContext({
    ...devices["Desktop Chrome"],
    baseURL,
  });
  const page = await context.newPage();
  await page.goto("/");
  await ready(page);
  // Through the store, which stores each value as the app does
  await page.evaluate(async (storage) => {
    for (const [key, value] of Object.entries(storage)) {
      await window.app.$store.dispatch("ui/SET_UI", [key, value]);
    }
  }, storage);
  return { context, page };
}

// A material set with something in it (utils/materials.js)
const MATERIALS = (() => {
  const set = emptyMaterialSet();
  set.all = { texture: "wood", roughness: 0.3, scale: 0.8, pattern: 0.15 };
  set.frame = normalizeMaterial({ texture: "metal", scale: 0.2 }, "frame");
  set.board2 = normalizeMaterial(
    {
      texture: "wood",
      orientation: "framedDiagonal",
      scaleY: 0.7,
      scaleZ: 0.3,
    },
    "board"
  );
  // (a capstone's border, its material's)
  set.players[1].cap = normalizeMaterial({ texture: "stone", border: "none" });
  return set;
})();

const ui = (page, key) =>
  page.evaluate((key) => window.app.$store.state.ui[key], key);
const analysis = (page, key) =>
  page.evaluate((key) => window.app.$store.state.analysis[key], key);

async function openBackup(page) {
  await page.evaluate(async () => {
    await window.app.$router.push("/settings").catch(() => {});
  });
  await expect(page.locator(".settings-dialog .settings-backup")).toBeVisible();
}

async function exportFile(page) {
  await openBackup(page);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator('.settings-backup [data-action="export-settings"]').click(),
  ]);
  expect(download.suggestedFilename()).toMatch(
    /^ptn-ninja-settings-\d{4}-\d{2}-\d{2}\.json$/
  );
  return JSON.parse(fs.readFileSync(await download.path(), "utf8"));
}

async function importFile(page, data, { confirm = true } = {}) {
  await openBackup(page);
  await page.locator('.settings-backup input[type="file"]').setInputFiles({
    name: "settings.json",
    mimeType: "application/json",
    buffer: Buffer.from(typeof data === "string" ? data : JSON.stringify(data)),
  });
  if (confirm) {
    const reloaded = page.waitForEvent("load");
    // The prompt's button, not the footer's
    await page
      .locator(".q-dialog")
      .filter({ hasNot: page.locator(".settings-backup") })
      .getByRole("button", { name: "Import", exact: true })
      .click();
    await reloaded;
    await ready(page);
  }
}

test.describe("settings backup", () => {
  // Each test loads the app two or three times: once, after an import's
  // reload, and again for a second device
  test.describe.configure({ timeout: 90000 });

  test("exports the stored settings under their registry IDs", async ({
    browser,
  }, testInfo) => {
    const { context, page } = await freshPage(
      browser,
      testInfo.project.use.baseURL,
      {
        showRoads: true,
        sound: "live",
        scrollThreshold: 42,
        boardMenuSections: { onBoard: false },
      }
    );
    const data = await exportFile(page);
    expect(data).toMatchObject({
      format: "ptn-ninja-settings",
      version: 1,
      settings: {
        "ui:showRoads": true,
        "ui:sound": "live",
        "ui:scrollThreshold": 42,
      },
    });
    expect(typeof data.appVersion).toBe("string");
    // What sync never shares stays out
    expect(data.settings).not.toHaveProperty("ui:boardMenuSections");
    // Only what's stored: a setting left at its default isn't listed
    expect(data.settings).not.toHaveProperty("ui:flatCounts");
    await context.close();
  });

  test("imports a file, keeping this device's own settings", async ({
    browser,
  }, testInfo) => {
    const { context, page } = await freshPage(
      browser,
      testInfo.project.use.baseURL,
      {
        // Set on this device: kept
        scrollThreshold: 7,
        // Set here but not in the file: back to its default
        stackCounts: false,
      }
    );
    const defaults = await page.evaluate(
      () => window.app.$store.state.ui.defaults
    );
    await importFile(page, {
      format: "ptn-ninja-settings",
      version: 1,
      settings: {
        "ui:showRoads": true,
        "ui:sound": "off",
        "ui:scrollThreshold": 99,
        // Device-specific, unset here: taken from the file
        "ui:hapticNavControls": !defaults.hapticNavControls,
        "analysis:pvLimit": 3,
        // From a later version: ignored
        "ui:somethingNew": 1,
      },
    });
    expect(await ui(page, "showRoads")).toBe(true);
    expect(await ui(page, "sound")).toBe("off");
    expect(await ui(page, "scrollThreshold")).toBe(7);
    expect(await ui(page, "hapticNavControls")).toBe(
      !defaults.hapticNavControls
    );
    expect(await ui(page, "stackCounts")).toBe(defaults.stackCounts);
    expect(await analysis(page, "pvLimit")).toBe(3);
    expect(await ui(page, "somethingNew")).toBeUndefined();
    await context.close();
  });

  test("an import replaces each engine's settings", async ({
    browser,
  }, testInfo) => {
    const { context, page } = await freshPage(
      browser,
      testInfo.project.use.baseURL
    );
    // An engine's settings changed on this device
    const { id, settings } = await page.evaluate(async () => {
      const store = window.app.$store;
      const all = store.state.analysis.botSettings;
      const id = Object.keys(all)[0];
      await store.dispatch("analysis/SET", [
        "botSettings",
        { ...all, [id]: { ...all[id], backupProbe: "device" } },
      ]);
      return { id, settings: store.state.analysis.botSettings };
    });
    expect(settings[id].backupProbe).toBe("device");
    await importFile(page, {
      format: "ptn-ninja-settings",
      version: 1,
      settings: {
        "analysis:botSettings": {
          ...settings,
          [id]: { ...settings[id], backupProbe: "file" },
        },
      },
    });
    expect((await analysis(page, "botSettings"))[id].backupProbe).toBe("file");
    await context.close();
  });

  test("an export imports back as it was", async ({ browser }, testInfo) => {
    const baseURL = testInfo.project.use.baseURL;
    const source = await freshPage(browser, baseURL, {
      showRoads: true,
      sound: "live",
      themeID: "aer",
    });
    const data = await exportFile(source.page);
    await source.context.close();

    const target = await freshPage(browser, baseURL);
    await importFile(target.page, data);
    expect(await ui(target.page, "showRoads")).toBe(true);
    expect(await ui(target.page, "sound")).toBe("live");
    expect(await ui(target.page, "themeID")).toBe("aer");
    expect(await ui(target.page, "theme").then((t) => t.id)).toBe("aer");
    await target.context.close();
  });

  // Buried Pieces and Rotation are the person's; Board View is the
  // device's, and a device that has set its own keeps it. How the 3D board
  // is zoomed and turned is the device's alone: it isn't saved, and a file
  // that holds it leaves the device's alone
  test("a backup carries 3D preferences, not the device's view", async ({
    browser,
  }, testInfo) => {
    const baseURL = testInfo.project.use.baseURL;
    // Board View 2.5D, which needs no WebGL here
    const source = await freshPage(browser, baseURL, {
      board3D: true,
      board25D: true,
      board3DZoom: 2,
      board3DTurntable: [40, 30],
      board3DBuried: "mini",
      board3DRotation: "tilt",
      board3DStacking: 0.7,
      board3DMaterials: MATERIALS,
      board3DMyMaterials: "never",
    });
    const data = await exportFile(source.page);
    await source.context.close();
    expect(data.settings).toMatchObject({
      "ui:board3D": true,
      "ui:board25D": true,
      "ui:board3DBuried": "mini",
      "ui:board3DRotation": "tilt",
      "ui:board3DStacking": 0.7,
      // (written out minimized: task 47)
      "ui:board3DMaterials": minimizeMaterialSet(MATERIALS),
      "ui:board3DMyMaterials": "never",
    });
    expect(data.settings).not.toHaveProperty("ui:board3DMaterialsOverTheme");
    expect(data.settings).not.toHaveProperty("ui:board3DZoom");
    expect(data.settings).not.toHaveProperty("ui:board3DTurntable");

    const target = await freshPage(browser, baseURL, {
      board3D: false,
      board3DZoom: 1.5,
      board3DTurntable: [-20, 10],
      board3DBuried: "full",
      board3DRotation: "turntable",
      board3DStacking: 0.2,
    });
    await importFile(target.page, {
      ...data,
      settings: {
        ...data.settings,
        "ui:board3DZoom": 2,
        "ui:board3DTurntable": [40, 30],
      },
    });
    expect(await ui(target.page, "board3DBuried")).toBe("mini");
    expect(await ui(target.page, "board3DRotation")).toBe("tilt");
    expect(await ui(target.page, "board3DStacking")).toBe(0.7);
    expect(await ui(target.page, "board3DMaterials")).toEqual(MATERIALS);
    expect(await ui(target.page, "board3DMyMaterials")).toBe("never");
    expect(await ui(target.page, "board3D")).toBe(false);
    expect(await ui(target.page, "board3DZoom")).toBe(1.5);
    expect(await ui(target.page, "board3DTurntable")).toEqual([-20, 10]);
    await target.context.close();

    // Nor does it set a zoom or a turn where the device has none of its own
    const fresh = await freshPage(browser, baseURL);
    await importFile(fresh.page, {
      ...data,
      settings: {
        ...data.settings,
        "ui:board3DZoom": 2,
        "ui:board3DTurntable": [40, 30],
      },
    });
    expect(
      await fresh.page.evaluate(() => [
        localStorage.getItem("board3DZoom"),
        localStorage.getItem("board3DTurntable"),
      ])
    ).toEqual([null, null]);
    await fresh.context.close();
  });

  // (task 47) Material sets are stored whole, my materials and each saved
  // theme's, so that a saved look stays as it is when a default changes
  // later; they are written out minimized (utils/materials.js
  // minimizeMaterialSet) in a backup, as in a theme's export. One stored
  // minimized (as this branch stored them for a while) is read whole and
  // stored whole again; one imported from a backup is stored whole.
  test("material sets are stored whole, backed up minimized, and read back whole", async ({
    browser,
  }, testInfo) => {
    const baseURL = testInfo.project.use.baseURL;
    const THEME = {
      id: "minimized-test",
      name: "Minimized test",
      boardStyle: "blank",
      boardChecker: true,
      vars: { "piece-border-width": 1 },
      colors: {
        primary: "#8bc34a",
        secondary: "#607d8b",
        ui: "#263238",
        board1: "#90a4ae",
        board2: "#8a9faa",
        board3: "#78909c",
        player1: "#cfd8dc",
        player2: "#263238",
      },
      materials: normalizeMaterialSet({
        board: { texture: "stone", roughness: 0.2 },
        players: { 1: { flat: { texture: "wood" } } },
      }),
    };
    const BARE = { ...THEME, id: "bare-test", name: "Bare test" };
    BARE.materials = emptyMaterialSet();
    const source = await freshPage(browser, baseURL, {
      board3DMaterials: MATERIALS,
      themes: [THEME, BARE],
    });
    const stored = (page, key) =>
      page.evaluate((key) => window.app.$q.localStorage.getItem(key), key);
    expect(await stored(source.page, "board3DMaterials")).toEqual(MATERIALS);
    const themes = await stored(source.page, "themes");
    expect(themes[0].materials).toEqual(THEME.materials);
    expect(themes[1].materials).toEqual(emptyMaterialSet());
    expect(await ui(source.page, "board3DMaterials")).toEqual(MATERIALS);
    // Backed up minimized
    const data = await exportFile(source.page);
    expect(data.settings["ui:board3DMaterials"]).toEqual(
      minimizeMaterialSet(MATERIALS)
    );
    expect(data.settings["ui:themes"][0].materials).toEqual({
      players: { 1: { flat: { texture: "wood" } } },
      board: { texture: "stone", roughness: 0.2 },
    });
    // (an empty set: no materials at all)
    expect(data.settings["ui:themes"][1]).not.toHaveProperty("materials");
    // A set stored minimized: read whole, and stored whole again
    await source.page.evaluate(
      ([materials, themes]) => {
        const storage = window.app.$q.localStorage;
        storage.set("board3DMaterials", materials);
        storage.set("themes", themes);
      },
      [minimizeMaterialSet(MATERIALS), data.settings["ui:themes"]]
    );
    await source.page.reload();
    await ready(source.page);
    expect(await ui(source.page, "board3DMaterials")).toEqual(MATERIALS);
    expect(await stored(source.page, "board3DMaterials")).toEqual(MATERIALS);
    expect((await stored(source.page, "themes"))[0].materials).toEqual(
      THEME.materials
    );
    await source.context.close();
    // Imported elsewhere: whole again, in the store and as stored
    const target = await freshPage(browser, baseURL);
    await importFile(target.page, data);
    expect(await ui(target.page, "board3DMaterials")).toEqual(MATERIALS);
    expect(await stored(target.page, "board3DMaterials")).toEqual(MATERIALS);
    const saved = await ui(target.page, "themes");
    expect(saved[0].materials).toEqual(THEME.materials);
    expect(saved[1]).not.toHaveProperty("materials");
    expect((await stored(target.page, "themes"))[0].materials).toEqual(
      THEME.materials
    );
    await target.context.close();
  });

  // A backup made while Orthographic was a switch of its own: on, it's a
  // perspective of 0; off, the file's perspective stands
  test("an older backup's Orthographic restores as perspective 0", async ({
    browser,
  }, testInfo) => {
    const { context, page } = await freshPage(
      browser,
      testInfo.project.use.baseURL,
      { perspective: 3 }
    );
    for (const [orthographic, perspective] of [
      [true, 0],
      [false, 7],
    ]) {
      await importFile(page, {
        format: "ptn-ninja-settings",
        version: 1,
        settings: { "ui:orthographic": orthographic, "ui:perspective": 7 },
      });
      expect(await ui(page, "perspective"), String(orthographic)).toBe(
        perspective
      );
      expect(await ui(page, "orthographic")).toBeUndefined();
      expect(
        await page.evaluate(() => localStorage.getItem("orthographic"))
      ).toBeNull();
    }
    await context.close();
  });

  // Use My Materials Over the Theme's was a switch of its own
  // (board3DMaterialsOverTheme); Show My Materials (board3DMyMaterials) has
  // its place. On this device a stored switch is read into it once (on,
  // "always"; off, "unset"), unless the setting is stored already, and the
  // old key goes.
  test("a stored Use My Materials Over the Theme's becomes Show My Materials, once", async ({
    browser,
  }, testInfo) => {
    const { context, page } = await freshPage(
      browser,
      testInfo.project.use.baseURL
    );
    const stored = (key) =>
      page.evaluate((key) => {
        const storage = window.app.$q.localStorage;
        return storage.has(key) ? storage.getItem(key) : undefined;
      }, key);
    for (const [over, setting, expected] of [
      [true, undefined, "always"],
      [false, undefined, "unset"],
      // A setting stored already is kept
      [true, "never", "never"],
      [false, "always", "always"],
    ]) {
      const title = `${over} with ${setting}`;
      await page.evaluate(
        ([over, setting]) => {
          const storage = window.app.$q.localStorage;
          storage.set("board3DMaterialsOverTheme", over);
          if (setting) {
            storage.set("board3DMyMaterials", setting);
          } else {
            storage.remove("board3DMyMaterials");
          }
        },
        [over, setting]
      );
      await page.reload();
      await ready(page);
      expect(await ui(page, "board3DMyMaterials"), title).toBe(expected);
      expect(
        await ui(page, "board3DMaterialsOverTheme"),
        title
      ).toBeUndefined();
      expect(await stored("board3DMaterialsOverTheme"), title).toBeUndefined();
      // Kept, and done once
      await page.reload();
      await ready(page);
      expect(await ui(page, "board3DMyMaterials"), title).toBe(expected);
    }
    // Nothing stored: the default, nothing written
    await page.evaluate(() => {
      const storage = window.app.$q.localStorage;
      storage.remove("board3DMyMaterials");
    });
    await page.reload();
    await ready(page);
    expect(await ui(page, "board3DMyMaterials")).toBe("unset");
    expect(await stored("board3DMyMaterials")).toBeUndefined();
    await context.close();
  });

  // A stored Show My Materials that isn't one of its values is read as
  // "unset" (or as the old switch beside it says) and stored so
  test("an invalid stored Show My Materials is stored as it is read", async ({
    browser,
  }, testInfo) => {
    const { context, page } = await freshPage(
      browser,
      testInfo.project.use.baseURL
    );
    const stored = (key) =>
      page.evaluate((key) => {
        const storage = window.app.$q.localStorage;
        return storage.has(key) ? storage.getItem(key) : undefined;
      }, key);
    for (const [over, expected] of [
      [undefined, "unset"],
      [true, "always"],
      [false, "unset"],
    ]) {
      const title = `bogus with ${over}`;
      await page.evaluate((over) => {
        const storage = window.app.$q.localStorage;
        storage.set("board3DMyMaterials", "bogus");
        if (over === undefined) {
          storage.remove("board3DMaterialsOverTheme");
        } else {
          storage.set("board3DMaterialsOverTheme", over);
        }
      }, over);
      await page.reload();
      await ready(page);
      expect(await ui(page, "board3DMyMaterials"), title).toBe(expected);
      expect(await stored("board3DMyMaterials"), title).toBe(expected);
      expect(await stored("board3DMaterialsOverTheme"), title).toBeUndefined();
    }
    await context.close();
  });

  // A backup that carries the old switch imports as storage would have it
  test("a backup's Use My Materials Over the Theme's becomes Show My Materials", async ({
    browser,
  }, testInfo) => {
    const { context, page } = await freshPage(
      browser,
      testInfo.project.use.baseURL
    );
    for (const [settings, expected] of [
      [{ "ui:board3DMaterialsOverTheme": true }, "always"],
      [{ "ui:board3DMaterialsOverTheme": false }, "unset"],
      [
        {
          "ui:board3DMaterialsOverTheme": true,
          "ui:board3DMyMaterials": "never",
        },
        "never",
      ],
    ]) {
      const title = JSON.stringify(settings);
      await importFile(page, {
        format: "ptn-ninja-settings",
        version: 1,
        settings,
      });
      expect(await ui(page, "board3DMyMaterials"), title).toBe(expected);
      expect(
        await page.evaluate(() =>
          localStorage.getItem("board3DMaterialsOverTheme")
        ),
        title
      ).toBeNull();
    }
    // (the backup's own result, without a page)
    const storage = new Map();
    const result = importSettings(
      {
        has: (key) => storage.has(key),
        set: (key, value) => storage.set(key, value),
        remove: (key) => storage.delete(key),
      },
      JSON.stringify({
        format: "ptn-ninja-settings",
        version: 1,
        settings: { "ui:board3DMaterialsOverTheme": true },
      })
    );
    expect(storage.get("board3DMyMaterials")).toBe("always");
    expect(result.skipped).toEqual([]);
    await context.close();
  });

  // A backup from before the Rings material went imports without error, and
  // its rings are not drawn or edited: every reader of the set drops them
  // (normalizeMaterialSet), and nothing else in it changes
  test("an older backup's Rings material is dropped", async ({
    browser,
  }, testInfo) => {
    const { context, page } = await freshPage(
      browser,
      testInfo.project.use.baseURL
    );
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await importFile(page, {
      format: "ptn-ninja-settings",
      version: 1,
      settings: {
        "ui:board3DMaterials": {
          ...MATERIALS,
          rings: { texture: "metal", roughness: 0.4 },
        },
      },
    });
    const read = await page.evaluate(() => {
      const { state, getters } = window.app.$store;
      return {
        resolved: JSON.parse(JSON.stringify(getters["ui/materials"])),
        stored: JSON.parse(JSON.stringify(state.ui.board3DMaterials)),
      };
    });
    expect(read.resolved).not.toHaveProperty("rings");
    expect(read.resolved).toEqual(resolveMaterials(MATERIALS));
    expect(normalizeMaterialSet(read.stored)).toEqual(
      normalizeMaterialSet(MATERIALS)
    );
    expect(errors).toEqual([]);
    await context.close();
  });

  // Piece Borders was a setting of its own (stored "ring", "edge" or "none",
  // or, before that, a switch); a piece's border is now its material's. On
  // this device, a stored choice other than Ring is carried once into my
  // materials' Everything, unless it says one already, and the old key goes.
  test("a stored Piece Borders goes into my materials' Everything, once", async ({
    browser,
  }, testInfo) => {
    const { context, page } = await freshPage(
      browser,
      testInfo.project.use.baseURL
    );
    const stored = (key) =>
      page.evaluate((key) => {
        const storage = window.app.$q.localStorage;
        return storage.has(key) ? storage.getItem(key) : undefined;
      }, key);
    const start = async (borders, materials) => {
      await page.evaluate(
        ([borders, materials]) => {
          const storage = window.app.$q.localStorage;
          storage.set("board3DPieceBorders", borders);
          if (materials) {
            storage.set("board3DMaterials", materials);
          } else {
            storage.remove("board3DMaterials");
          }
        },
        [borders, materials]
      );
      await page.reload();
      await ready(page);
    };
    const said = { ...MATERIALS, all: { ...MATERIALS.all, border: "none" } };
    const withAll = (all) => ({ ...emptyMaterialSet(), all });
    for (const [borders, materials, expected] of [
      ["edge", null, withAll({ border: "edge" })],
      ["none", null, withAll({ border: "none" })],
      // (the old switch, off)
      [false, null, withAll({ border: "none" })],
      [
        "edge",
        MATERIALS,
        { ...MATERIALS, all: { ...MATERIALS.all, border: "edge" } },
      ],
      // A stored default, or the switch on, changes nothing
      ["ring", MATERIALS, MATERIALS],
      [true, null, emptyMaterialSet()],
      // A border my materials say already is kept
      ["edge", said, said],
    ]) {
      const title = `${JSON.stringify(borders)} over ${
        materials ? "materials" : "none"
      }`;
      await start(borders, materials);
      expect(
        normalizeMaterialSet(await ui(page, "board3DMaterials")),
        title
      ).toEqual(normalizeMaterialSet(expected));
      expect(await stored("board3DPieceBorders"), title).toBeUndefined();
      expect(await ui(page, "board3DPieceBorders"), title).toBeUndefined();
      // Kept, and done once
      await page.reload();
      await ready(page);
      expect(
        normalizeMaterialSet(await stored("board3DMaterials")),
        title
      ).toEqual(normalizeMaterialSet(expected));
    }
    await context.close();
  });

  // A backup that carries the old setting imports as storage would have it
  test("a backup's Piece Borders goes into its materials' Everything", async ({
    browser,
  }, testInfo) => {
    const { context, page } = await freshPage(
      browser,
      testInfo.project.use.baseURL
    );
    const said = { ...MATERIALS, all: { ...MATERIALS.all, border: "none" } };
    for (const [settings, expected] of [
      [
        { "ui:board3DPieceBorders": "edge", "ui:board3DMaterials": MATERIALS },
        { ...MATERIALS, all: { ...MATERIALS.all, border: "edge" } },
      ],
      [
        { "ui:board3DPieceBorders": false },
        { ...emptyMaterialSet(), all: { border: "none" } },
      ],
      [
        { "ui:board3DPieceBorders": "ring", "ui:board3DMaterials": MATERIALS },
        MATERIALS,
      ],
      [{ "ui:board3DPieceBorders": "edge", "ui:board3DMaterials": said }, said],
    ]) {
      const title = JSON.stringify(settings["ui:board3DPieceBorders"]);
      await importFile(page, {
        format: "ptn-ninja-settings",
        version: 1,
        settings,
      });
      expect(
        normalizeMaterialSet(await ui(page, "board3DMaterials")),
        title
      ).toEqual(normalizeMaterialSet(expected));
      expect(
        await page.evaluate(() =>
          window.app.$q.localStorage.has("board3DPieceBorders")
        ),
        title
      ).toBe(false);
    }
    // Neither written nor called a setting this version doesn't know
    const storage = new Map();
    const result = importSettings(
      {
        has: (key) => storage.has(key),
        getItem: (key) => storage.get(key),
        set: (key, value) => storage.set(key, value),
        remove: (key) => storage.delete(key),
      },
      {
        format: "ptn-ninja-settings",
        version: 1,
        settings: { "ui:board3DPieceBorders": "none" },
      }
    );
    expect(result.skipped).toEqual([]);
    expect(storage.has("board3DPieceBorders")).toBe(false);
    // (stored whole, as the store holds it)
    expect(storage.get("board3DMaterials")).toEqual(
      normalizeMaterialSet({ ...emptyMaterialSet(), all: { border: "none" } })
    );
    await context.close();
  });

  // (task 15 fix 1) A set stored before a piece's material had a border,
  // with Flats and Capstones of its own (synced, and with the players
  // apart): after the migration, from storage or a backup, each player's
  // flats, walls and capstones draw what Piece Borders said (a capstone
  // Ring for Edge)
  test("after the migration every piece draws what Piece Borders said", async ({
    browser,
  }, testInfo) => {
    const { context, page } = await freshPage(
      browser,
      testInfo.project.use.baseURL
    );
    const own = (material) => {
      const out = { ...material };
      delete out.border;
      return out;
    };
    const SYNCED = {
      ...emptyMaterialSet(),
      all: { texture: "stone" },
      players: {
        sync: true,
        1: {
          ...emptyMaterialSet().players[1],
          flat: own(normalizeMaterial({ texture: "wood" })),
          cap: own(normalizeMaterial({ texture: "metal" })),
        },
        2: emptyMaterialSet().players[2],
      },
    };
    const APART = {
      ...emptyMaterialSet(),
      players: {
        sync: false,
        1: {
          ...emptyMaterialSet().players[1],
          cap: own(normalizeMaterial({ texture: "wood" })),
        },
        2: {
          ...emptyMaterialSet().players[2],
          flat: own(normalizeMaterial({ texture: "stone" })),
          cap: own(normalizeMaterial({ texture: "metal" })),
        },
      },
    };
    // What each player's flat, wall and capstone draw (the scene's looks)
    const drawn = () =>
      page.evaluate(async () => {
        const { looks, theme } = await window.app.$scene3d();
        const { state, getters } = window.app.$store;
        const shown = looks.pieceLooks(
          theme.sceneTheme(state.ui.theme),
          getters["ui/materials"]
        );
        return [1, 2].map((p) =>
          ["flat", "wall", "cap"].map((kind) => shown[p][kind].border)
        );
      });
    const expected = (flat, cap) => [
      [flat, flat, cap],
      [flat, flat, cap],
    ];
    for (const [stored, flat, cap] of [
      ["none", "none", "none"],
      ["edge", "edge", "ring"],
      [false, "none", "none"],
    ]) {
      for (const [name, set] of [
        ["synced", SYNCED],
        ["apart", APART],
      ]) {
        const title = `${JSON.stringify(stored)}, ${name}`;
        // On this device
        await page.evaluate(
          ([stored, set]) => {
            const storage = window.app.$q.localStorage;
            storage.set("board3DPieceBorders", stored);
            storage.set("board3DMaterials", set);
          },
          [stored, set]
        );
        await page.reload();
        await ready(page);
        expect(await drawn(), `stored ${title}`).toEqual(expected(flat, cap));
        // From a backup
        await importFile(page, {
          format: "ptn-ninja-settings",
          version: 1,
          settings: {
            "ui:board3DPieceBorders": stored,
            "ui:board3DMaterials": set,
          },
        });
        expect(await drawn(), `backup ${title}`).toEqual(expected(flat, cap));
        expect(
          await page.evaluate(() =>
            window.app.$q.localStorage.has("board3DPieceBorders")
          ),
          title
        ).toBe(false);
      }
    }
    await context.close();
  });

  // Piece Borders was never in a release an embed could set it from: an
  // embed's URL or host that sends it changes nothing
  test("an embed's old Piece Borders option changes nothing", async ({
    browser,
  }, testInfo) => {
    const { context, page } = await freshPage(
      browser,
      testInfo.project.use.baseURL
    );
    const before = await ui(page, "board3DMaterials");
    for (const value of ["none", "edge", false]) {
      await page.evaluate(
        (value) =>
          window.app.$store.commit("ui/SET_UI", ["board3DPieceBorders", value]),
        value
      );
      expect(await ui(page, "board3DPieceBorders")).toBeUndefined();
      expect(await ui(page, "board3DMaterials")).toEqual(before);
    }
    await context.close();
  });

  // Perspective is the person's, and comes with the file even where the
  // device has set its own. The board's tilt is the device's: it isn't
  // saved, and a file that holds one leaves the device's tilt alone
  test("a backup carries Perspective, not the board's tilt", async ({
    browser,
  }, testInfo) => {
    const baseURL = testInfo.project.use.baseURL;
    // Board View 2.5D, which needs no WebGL: the 3D view, which the import
    // brings to the target, takes most of the import's wait to start under
    // software rendering
    const source = await freshPage(browser, baseURL, {
      board3D: true,
      board25D: true,
      perspective: 7,
      boardRotation: [0.3, 0.8],
    });
    const data = await exportFile(source.page);
    await source.context.close();
    expect(data.settings).toMatchObject({ "ui:perspective": 7 });
    expect(data.settings).not.toHaveProperty("ui:boardRotation");

    const target = await freshPage(browser, baseURL, {
      perspective: 2,
      boardRotation: [-0.2, 0.5],
    });
    await importFile(target.page, {
      ...data,
      settings: { ...data.settings, "ui:boardRotation": [0.3, 0.8] },
    });
    expect(await ui(target.page, "perspective")).toBe(7);
    expect(await ui(target.page, "boardRotation")).toEqual([-0.2, 0.5]);
    await target.context.close();

    // Nor does it set a tilt where the device has none of its own
    const fresh = await freshPage(browser, baseURL);
    await importFile(fresh.page, {
      ...data,
      settings: { ...data.settings, "ui:boardRotation": [0.3, 0.8] },
    });
    expect(
      await fresh.page.evaluate(() => localStorage.getItem("boardRotation"))
    ).toBeNull();
    await fresh.context.close();
  });

  // Quality, and the tier Auto settled on, are each device's own: not in a
  // backup, and a file that holds them leaves the device's alone
  test("a backup leaves out the 3D view's Quality", async ({
    browser,
  }, testInfo) => {
    const baseURL = testInfo.project.use.baseURL;
    const source = await freshPage(browser, baseURL, {
      board3DQuality: "low",
      board3DAutoQuality: "low",
    });
    const data = await exportFile(source.page);
    await source.context.close();
    expect(data.settings).not.toHaveProperty("ui:board3DQuality");
    expect(data.settings).not.toHaveProperty("ui:board3DAutoQuality");

    const target = await freshPage(browser, baseURL, {
      board3DQuality: "medium",
    });
    await importFile(target.page, {
      ...data,
      settings: {
        ...data.settings,
        "ui:board3DQuality": "high",
        "ui:board3DAutoQuality": "high",
      },
    });
    expect(await ui(target.page, "board3DQuality")).toBe("medium");
    // What the import reports of them (settings/backup.js importSettings,
    // as Settings > Backup imports the file): skipped, not written
    const stored = new Map();
    const storage = {
      has: (key) => stored.has(key),
      getItem: (key) => (stored.has(key) ? stored.get(key) : null),
      set: (key, value) => stored.set(key, value),
      remove: (key) => stored.delete(key),
    };
    const report = importSettings(
      storage,
      JSON.stringify({
        ...data,
        settings: {
          ...data.settings,
          "ui:board3DQuality": "high",
          "ui:board3DAutoQuality": "high",
        },
      })
    );
    expect(report.skipped).toEqual(
      expect.arrayContaining(["ui:board3DQuality", "ui:board3DAutoQuality"])
    );
    expect(report.applied).not.toContain("ui:board3DQuality");
    expect(stored.has("board3DQuality")).toBe(false);
    expect(await ui(target.page, "board3DAutoQuality")).toBe(null);
    expect(
      await target.page.evaluate(() =>
        localStorage.getItem("board3DAutoQuality")
      )
    ).toBe(null);
    await target.context.close();
  });

  test("a file that isn't settings changes nothing", async ({
    browser,
  }, testInfo) => {
    const { context, page } = await freshPage(
      browser,
      testInfo.project.use.baseURL,
      { sound: "live" }
    );
    for (const data of [
      "not json",
      { format: "something-else", settings: {} },
    ]) {
      await importFile(page, data, { confirm: false });
      await expect(page.locator(".q-notification").last()).toContainText(
        "isn't a PTN Ninja settings file"
      );
      // No prompt: the footer's is the only Import button
      await expect(
        page.getByRole("button", { name: "Import", exact: true })
      ).toHaveCount(1);
    }
    expect(await ui(page, "sound")).toBe("live");
    await context.close();
  });
});
