// @ts-check
const fs = require("fs");
const { devices } = require("@playwright/test");
const { test, expect } = require("./helpers");
const { importSettings } = require("../../src/settings/backup.js");
const {
  emptyMaterialSet,
  normalizeMaterial,
  normalizeMaterialSet,
  resolveMaterials,
} = require("../../src/utils/materials.js");

/**
 * Settings > General > Backup: exporting the settings to a file and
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
  set.frame = normalizeMaterial(
    { texture: "metal", metalness: 1, scale: 0.2 },
    "frame"
  );
  set.board2 = normalizeMaterial(
    {
      texture: "wood",
      orientation: "framedDiagonal",
      scaleY: 0.7,
      scaleZ: 0.3,
    },
    "board"
  );
  return set;
})();

const ui = (page, key) =>
  page.evaluate((key) => window.app.$store.state.ui[key], key);
const analysis = (page, key) =>
  page.evaluate((key) => window.app.$store.state.analysis[key], key);

async function openBackup(page) {
  await page.evaluate(async () => {
    await window.app.$router.push("/settings/general/backup").catch(() => {});
  });
  await expect(
    page.locator('[data-setting="settings:backup"]').first()
  ).toBeVisible();
}

async function exportFile(page) {
  await openBackup(page);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByText("Export Settings", { exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(
    /^ptn-ninja-settings-\d{4}-\d{2}-\d{2}\.json$/
  );
  return JSON.parse(fs.readFileSync(await download.path(), "utf8"));
}

async function importFile(page, data, { confirm = true } = {}) {
  await openBackup(page);
  await page
    .locator('[data-setting="settings:backup"] input[type="file"]')
    .setInputFiles({
      name: "settings.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        typeof data === "string" ? data : JSON.stringify(data)
      ),
    });
  if (confirm) {
    const reloaded = page.waitForEvent("load");
    await page
      .locator(".q-dialog")
      .getByRole("button", { name: "Import" })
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
      board3DMaterialsOverTheme: true,
    });
    const data = await exportFile(source.page);
    await source.context.close();
    expect(data.settings).toMatchObject({
      "ui:board3D": true,
      "ui:board25D": true,
      "ui:board3DBuried": "mini",
      "ui:board3DRotation": "tilt",
      "ui:board3DStacking": 0.7,
      "ui:board3DMaterials": MATERIALS,
      "ui:board3DMaterialsOverTheme": true,
    });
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
    expect(await ui(target.page, "board3DMaterialsOverTheme")).toBe(true);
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

  // Piece Borders was a switch: a backup or a device that stored it on is
  // Ring, off None
  test("an older Piece Borders switch restores as Ring or None", async ({
    browser,
  }, testInfo) => {
    const { context, page } = await freshPage(
      browser,
      testInfo.project.use.baseURL,
      { board3DPieceBorders: "edge" }
    );
    for (const [stored, expected] of [
      [false, "none"],
      [true, "ring"],
    ]) {
      await importFile(page, {
        format: "ptn-ninja-settings",
        version: 1,
        settings: { "ui:board3DPieceBorders": stored },
      });
      expect(await ui(page, "board3DPieceBorders"), `file ${stored}`).toBe(
        expected
      );
    }
    // In this device's storage, as the old switch stored it (Quasar's
    // LocalStorage writes a boolean so)
    for (const [stored, expected] of [
      [false, "none"],
      [true, "ring"],
    ]) {
      await page.evaluate(
        (stored) =>
          localStorage.setItem(
            "board3DPieceBorders",
            stored ? "__q_bool|1" : "__q_bool|0"
          ),
        stored
      );
      await page.reload();
      await ready(page);
      expect(await ui(page, "board3DPieceBorders"), `stored ${stored}`).toBe(
        expected
      );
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
      await expect(
        page.getByRole("button", { name: "Import", exact: true })
      ).toHaveCount(0);
    }
    expect(await ui(page, "sound")).toBe("live");
    await context.close();
  });
});
