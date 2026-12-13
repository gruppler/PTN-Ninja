// @ts-check
const fs = require("fs");
const { test, expect, loadPTN } = require("./helpers");

/**
 * Image exports include the position's arrows and highlights while the
 * annotation mode shows them on the board, drawn by the renderer (tps-ninja)
 * in their own colors. A GIF spans several positions and leaves them out.
 */

const PTN = '[Size "5"]\n\n1. a1 e5 2. c3 c4';
const RED = { from: "a2", to: "a5", color: "#ff0000" };
const BLUE = { from: "b1", to: "e1", color: "#0000ff" };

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

async function setup(page, { mode = true, arrows = [], squares = {} }) {
  await loadPTN(page, PTN);
  await page.evaluate(
    async ({ mode, arrows, squares }) => {
      const store = window.app.$store;
      await store.dispatch("game/SET_HIGHLIGHTER_ENABLED", mode);
      await store.dispatch("game/SET_POSITION_ANNOTATIONS", {
        squares,
        arrows,
      });
    },
    { mode, arrows, squares }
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
  test("the image carries the position's arrows and highlights, and draws them", async ({
    page,
  }) => {
    await setup(page, { arrows: [RED, BLUE], squares: { c1: "#00ff00" } });
    await openDialog(page, "image", "PNGConfig");
    const config = await fromDialog(page, "PNGConfig", "vm.getExportConfig()");
    expect(config.arrows).toEqual([RED, BLUE]);
    // Drawn at the renderer's own opacity, the same as on the board
    expect(config.arrowOpacity).toBeUndefined();
    expect(config.highlighter).toEqual({ c1: "#00ff00" });

    // Drawn by the renderer, in their colors, at their opacity
    const setSvg = (on) =>
      page.evaluate((on) => {
        const find = (vm) =>
          vm.$options.name === "PNGConfig"
            ? vm
            : vm.$children.map(find).find(Boolean);
        find(window.app).config.svgFormat = on;
      }, on);
    await setSvg(true);
    await expect
      .poll(() => fromDialog(page, "PNGConfig", "vm.svgPreview || ''"))
      .toContain('fill="#ff0000"');
    const svg = await fromDialog(page, "PNGConfig", "vm.svgPreview");
    expect(svg).toContain('fill="#0000ff"');
    expect(svg).toContain('<g opacity="0.6">');
    await setSvg(false);
    await closeDialog(page);
  });

  test("outside the mode, or without annotations, the image carries none", async ({
    page,
  }) => {
    await setup(page, {
      mode: false,
      arrows: [RED],
      squares: { c1: "#00ff00" },
    });
    await openDialog(page, "image", "PNGConfig");
    const hidden = await fromDialog(page, "PNGConfig", "vm.getExportConfig()");
    expect(hidden.arrows).toBeUndefined();
    expect(hidden.highlighter).toBeUndefined();
    await closeDialog(page);

    await setup(page, {});
    await openDialog(page, "image", "PNGConfig");
    const config = await fromDialog(page, "PNGConfig", "vm.getExportConfig()");
    expect(config.arrows).toBeUndefined();
    expect(config.highlighter).toBeUndefined();
    await closeDialog(page);
  });

  test("the quick download draws the arrows too", async ({ page }) => {
    await setup(page, { arrows: [RED] });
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

  test("a GIF takes each position's annotations for its frame, in the mode", async ({
    page,
  }) => {
    await setup(page, {});
    // On the positions after c3 and after c4
    await page.evaluate(async () => {
      const store = window.app.$store;
      const id = (text) =>
        window.app.$game.plies.find((p) => p.text === text).id;
      await store.dispatch("game/SET_POSITION_ANNOTATIONS", {
        plyID: id("c3"),
        squares: { c1: "#00ff00" },
      });
      await store.dispatch("game/SET_POSITION_ANNOTATIONS", {
        plyID: id("c4"),
        arrows: [{ from: "a2", to: "a5", color: "#ff0000" }],
      });
    });
    await page.evaluate(async () => {
      const store = window.app.$store;
      await store.dispatch("ui/SET_UI", [
        "gifConfig",
        { ...store.state.ui.gifConfig, plyRange: { min: 0, max: 3 } },
      ]);
    });
    await openDialog(page, "gif", "GIFConfig");
    const options = await fromDialog(page, "GIFConfig", "vm.options");
    // The first position, then after a1, e5, c3 and c4
    expect(options.highlighterByFrame).toEqual([
      null,
      null,
      null,
      { c1: "#00ff00" },
      null,
    ]);
    expect(options.arrowsByFrame).toEqual([null, null, null, null, [RED]]);
    expect(options.arrowOpacity).toBeUndefined();
    // The server's request carries them as JSON, and the options stay as
    // they were
    const url = decodeURIComponent(
      await fromDialog(page, "GIFConfig", "vm.url")
    );
    expect(url).toContain(
      "arrowsByFrame=" + JSON.stringify([null, null, null, null, [RED]])
    );
    expect(
      Array.isArray(
        await fromDialog(page, "GIFConfig", "vm.options.arrowsByFrame")
      )
    ).toBe(true);
    await closeDialog(page);

    // Outside the mode, none
    await page.evaluate(() =>
      window.app.$store.dispatch("game/SET_HIGHLIGHTER_ENABLED", false)
    );
    await openDialog(page, "gif", "GIFConfig");
    const hidden = await fromDialog(page, "GIFConfig", "vm.options");
    expect(hidden.highlighterByFrame).toBeUndefined();
    expect(hidden.arrowsByFrame).toBeUndefined();
    await closeDialog(page);
  });
});
