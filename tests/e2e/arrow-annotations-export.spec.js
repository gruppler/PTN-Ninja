// @ts-check
const fs = require("fs");
const { test, expect, loadPTN } = require("./helpers");

/**
 * Image exports include the drawn arrows that are on screen, as they do the
 * highlights: saved arrows while a drawing mode shows them, scratch arrows
 * always. A GIF spans several positions, so it carries only the saved ones.
 * The renderer (tps-ninja) draws them in their own color.
 */

const PTN = '[Size "5"]\n\n1. a1 e5 2. c3 c4';
const SAVED = { from: "a2", to: "a5", color: "#ff0000" };
const SCRATCH = { from: "b1", to: "e1", color: "#0000ff" };

const fromDialog = (page, name, read) =>
  page.evaluate(
    ([name, read]) => {
      const find = (vm) => {
        if (vm.$options.name === name) return vm;
        for (const child of vm.$children) {
          const found = find(child);
          if (found) return found;
        }
        return null;
      };
      const vm = find(window.app);
      if (!vm) return undefined;
      // eslint-disable-next-line no-new-func
      const value = new Function("vm", "return " + read)(vm);
      return value === undefined
        ? undefined
        : JSON.parse(JSON.stringify(value));
    },
    [name, read]
  );

async function setup(page, { mode, saved = [], scratch = [] }) {
  await loadPTN(page, PTN);
  await page.evaluate(
    async ({ mode, saved, scratch }) => {
      const store = window.app.$store;
      await store.dispatch("game/SET_HIGHLIGHTER_ENABLED", false);
      await store.dispatch("game/SET_ARROWS_ENABLED", mode);
      await store.dispatch("game/SET_HIGHLIGHTER_ARROWS", saved);
      await store.dispatch("game/SET_TEMP_ANNOTATIONS", { arrows: scratch });
      await store.dispatch("ui/SET_UI", ["arrowOpacity", 60]);
    },
    { mode, saved, scratch }
  );
}

async function openDialog(page, route, name) {
  await page.evaluate((route) => {
    window.app.$router.push("/" + route).catch(() => {});
  }, route);
  await expect.poll(() => fromDialog(page, name, "Boolean(vm)")).toBe(true);
}

async function closeDialog(page) {
  await page.evaluate(() => {
    window.app.$router.push("/").catch(() => {});
  });
  await expect(page.locator(".q-dialog")).toHaveCount(0);
}

test.describe("drawn arrows in exports", () => {
  test("the image carries the arrows on screen, and draws them", async ({
    page,
  }) => {
    await setup(page, { mode: true, saved: [SAVED], scratch: [SCRATCH] });
    await openDialog(page, "image", "PNGConfig");
    const config = await fromDialog(page, "PNGConfig", "vm.getExportConfig()");
    expect(config.arrows).toEqual([SAVED, SCRATCH]);
    expect(config.arrowOpacity).toBe(60);

    // Drawn by the renderer, in their colors, at their opacity
    await page.evaluate(() => {
      const find = (vm) =>
        vm.$options.name === "PNGConfig"
          ? vm
          : vm.$children.map(find).find(Boolean);
      find(window.app).config.svgFormat = true;
    });
    await expect
      .poll(() => fromDialog(page, "PNGConfig", "vm.svgPreview || ''"))
      .toContain('fill="#ff0000"');
    const svg = await fromDialog(page, "PNGConfig", "vm.svgPreview");
    expect(svg).toContain('fill="#0000ff"');
    expect(svg).toContain('<g opacity="0.6">');
    await page.evaluate(() => {
      const find = (vm) =>
        vm.$options.name === "PNGConfig"
          ? vm
          : vm.$children.map(find).find(Boolean);
      find(window.app).config.svgFormat = false;
    });
    await closeDialog(page);
  });

  test("outside a mode the image carries only scratch arrows", async ({
    page,
  }) => {
    await setup(page, { mode: false, saved: [SAVED], scratch: [SCRATCH] });
    await openDialog(page, "image", "PNGConfig");
    expect(
      await fromDialog(page, "PNGConfig", "vm.getExportConfig().arrows")
    ).toEqual([SCRATCH]);
    await closeDialog(page);

    // And none at all with no scratch arrows
    await setup(page, { mode: false, saved: [SAVED] });
    await openDialog(page, "image", "PNGConfig");
    expect(
      await fromDialog(page, "PNGConfig", "vm.getExportConfig().arrows")
    ).toBeUndefined();
    await closeDialog(page);
  });

  test("the quick download draws the arrows too", async ({ page }) => {
    await setup(page, { mode: true, saved: [SAVED] });
    const pngConfig = await page.evaluate(
      () => window.app.$store.state.ui.pngConfig
    );
    await page.evaluate(
      (config) =>
        window.app.$store.dispatch("ui/SET_UI", [
          "pngConfig",
          { ...config, svgFormat: true },
        ]),
      pngConfig
    );
    try {
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.evaluate(() => window.app.$store.dispatch("game/EXPORT_PNG")),
      ]);
      const svg = fs.readFileSync(await download.path(), "utf8");
      expect(svg).toContain('fill="#ff0000"');
      expect(svg).toContain('<g opacity="0.6">');
    } finally {
      await page.evaluate(
        (config) =>
          window.app.$store.dispatch("ui/SET_UI", ["pngConfig", config]),
        pngConfig
      );
    }
  });

  test("a GIF carries the saved arrows while a mode shows them, never scratch ones", async ({
    page,
  }) => {
    await setup(page, { mode: true, saved: [SAVED], scratch: [SCRATCH] });
    await openDialog(page, "gif", "GIFConfig");
    const options = await fromDialog(page, "GIFConfig", "vm.options");
    expect(options.arrows).toEqual([SAVED]);
    expect(options.arrowOpacity).toBe(60);
    // The server fallback's request carries them as JSON
    const url = await fromDialog(page, "GIFConfig", "vm.url");
    expect(decodeURIComponent(url)).toContain(
      "arrows=" + JSON.stringify([SAVED])
    );
    await closeDialog(page);

    await setup(page, { mode: false, saved: [SAVED], scratch: [SCRATCH] });
    await openDialog(page, "gif", "GIFConfig");
    expect(
      await fromDialog(page, "GIFConfig", "vm.options.arrows")
    ).toBeUndefined();
    await closeDialog(page);
  });
});
