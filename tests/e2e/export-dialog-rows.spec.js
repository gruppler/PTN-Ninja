// @ts-check
const { test, expect } = require("@playwright/test");
const { compressToEncodedURIComponent: compress } = require("lz-string");
const crypto = require("crypto");

/**
 * The image, GIF and embed dialogs show the shared settings rows, grouped
 * and ordered as the Settings dialog shows them, editing the dialog's own
 * config rather than the live settings.
 */

const PTN = `[Date "2024.01.02"]
[Player1 "Alice"]
[Player2 "Bob"]
[Size "5"]

1. a1 e5 2. c3 Sc4 3. Cd3 a2 4. d3< b2 5. 2c3<11`;

const DIALOGS = [
  { route: "image", config: "pngConfig", ui: (c) => c, name: "PNGConfig" },
  { route: "gif", config: "gifConfig", ui: (c) => c, name: "GIFConfig" },
  {
    route: "embed",
    config: "embedConfig",
    ui: (c) => c.ui,
    name: "EmbedConfig",
  },
];

const openGame = async (page) => {
  await page.goto("/" + compress(PTN));
  await page.waitForFunction(() => window.app && window.app.$store, null, {
    timeout: 30000,
  });
  await page.waitForSelector(".stone");
  await page.evaluate(() =>
    window.app.$store.dispatch("ui/SET_UI", ["animateBoard", false])
  );
};

const openDialog = async (page, route) => {
  await page.evaluate((route) => {
    window.app.$router.push("/" + route);
  }, route);
  await page.locator(".q-dialog .q-item").first().waitFor();
};

// A row of the dialog by its exact label
const row = (page, label) =>
  page
    .locator(".q-dialog .q-item")
    .filter({
      has: page.locator(".q-item__label", {
        hasText: new RegExp(`^\\s*${label}\\s*$`),
      }),
    })
    .first();

const toggle = async (page, label) => {
  const box = row(page, label).locator(".q-toggle");
  const before = await box.getAttribute("aria-checked");
  await box.click();
  await expect(box).not.toHaveAttribute("aria-checked", String(before));
};

// Highlight Last Move: a row of buttons, or (before) a select
const chooseHighlight = async (page, option) => {
  const dialog = page.locator(".q-dialog");
  const name = new RegExp(`^${option}$`);
  const buttons = dialog.locator(
    '[data-setting="ui:highlightSquares"] .setting-buttons button'
  );
  if (await buttons.count()) {
    await buttons.filter({ hasText: name }).click();
    return;
  }
  await dialog.locator(".q-select", { hasText: "Highlight Last Move" }).click();
  await page.locator(".q-menu .q-item", { hasText: name }).click();
};

const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");

// The dialog's component, searched for from the app's root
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
      // eslint-disable-next-line no-new-func
      return new Function("vm", "return " + read)(vm);
    },
    [name, read]
  );

const stored = (page, config) =>
  page.evaluate((config) => {
    const value = JSON.parse(
      JSON.stringify(window.app.$store.state.ui[config])
    );
    if (value.theme) delete value.theme;
    if (value.ui && value.ui.theme) delete value.ui.theme;
    return value;
  }, config);

const withoutOrigin = (page, url) =>
  page.evaluate((url) => url.split(location.origin).join(""), url);

test.describe("export results", () => {
  test.beforeEach(async ({ page }) => {
    await openGame(page);
  });

  // The values below were captured on the commit before the dialogs used
  // the settings rows, from the same choices
  test("an image link is what it was for the same choices", async ({
    page,
  }) => {
    await openDialog(page, "image");
    await toggle(page, "Stack Counts");
    await toggle(page, "Partial Roads");
    await toggle(page, "Small Axis Labels");
    await toggle(page, "Player Names");
    await toggle(page, "Padding");
    await toggle(page, "Evaluation Text");
    await chooseHighlight(page, "Pieces");
    await expect
      .poll(() => stored(page, "pngConfig").then((c) => c.highlightPieces))
      .toBe(true);
    const url = await page.evaluate(() =>
      window.app.$store.getters["ui/png_url"]()
    );
    const config = await stored(page, "pngConfig");
    expect({ config, url: sha(url) }).toEqual(PINNED.image);
  });

  test("a GIF request is what it was for the same choices", async ({
    page,
  }) => {
    await openDialog(page, "gif");
    await toggle(page, "Stack Counts");
    await toggle(page, "Flat Win Highlights");
    await toggle(page, "Delay Analysis");
    await toggle(page, "Visualize Suggestions");
    await toggle(page, "Transparent Background");
    await toggle(page, "Player Names");
    await toggle(page, "Vertical Layout");
    await chooseHighlight(page, "None");
    await expect
      .poll(() => stored(page, "gifConfig").then((c) => c.highlightSquares))
      .toBe(false);
    const url = await withoutOrigin(
      page,
      await fromDialog(page, "GIFConfig", "vm.url")
    );
    const config = await stored(page, "gifConfig");
    expect({ config, url: sha(url) }).toEqual(PINNED.gif);
  });

  test("an embed link is what it was for the same choices", async ({
    page,
  }) => {
    await openDialog(page, "embed");
    await toggle(page, "Disable Notes");
    await toggle(page, "Scrub Bar");
    await toggle(page, "Note Notifications");
    await toggle(page, "Player Names");
    await toggle(page, "Move Number");
    await toggle(page, "Auto Layout");
    await toggle(page, "Board Transform Button");
    await chooseHighlight(page, "Pieces");
    await expect
      .poll(() => stored(page, "embedConfig").then((c) => c.ui.highlightPieces))
      .toBe(true);
    const url = await withoutOrigin(
      page,
      await fromDialog(page, "EmbedConfig", "vm.url")
    );
    const code = await withoutOrigin(
      page,
      await fromDialog(page, "EmbedConfig", "vm.code")
    );
    const config = await stored(page, "embedConfig");
    expect({ config, url: sha(url), code: sha(code) }).toEqual(PINNED.embed);
  });
});

// Captured at de0af101, before the dialogs used the settings rows
const PINNED = {
  image: {
    config: {
      axisLabels: true,
      axisLabelsSmall: false,
      bgAlpha: 1,
      boardEvalBar: true,
      centerStackCounts: false,
      evalText: false,
      flatCounts: true,
      flatWinHighlights: true,
      highlightPieces: true,
      highlightSquares: false,
      imageSize: "md",
      includeNames: false,
      moveNumber: true,
      padding: false,
      showAnalysisBoard: true,
      showRoads: false,
      stackCounts: true,
      svgFormat: false,
      textSize: "md",
      themeID: "classic",
      turnIndicator: true,
      unplayedPieces: true,
      verticalLayout: false,
    },
    url: "fdffd2ce378dcab33a93c458d8adf245eeead95809a0a7153beeb4e0d7ccea18",
  },
  gif: {
    config: {
      axisLabels: true,
      axisLabelsSmall: true,
      boardEvalBar: true,
      centerStackCounts: false,
      delayAnalysis: true,
      evalText: true,
      flatCounts: true,
      flatWinHighlights: false,
      highlightPieces: false,
      highlightSquares: false,
      imageSize: "md",
      includeNames: false,
      moveNumber: true,
      padding: true,
      playSpeed: 60,
      plyRange: { max: 4, min: 0 },
      showAnalysisBoard: false,
      showRoads: true,
      stackCounts: true,
      textSize: "md",
      themeID: "classic",
      transparent: true,
      turnIndicator: true,
      unplayedPieces: true,
      verticalLayout: true,
    },
    url: "4bb1c3d7c1de01276d2d3a0335a36519460d3a3d869b8877a87fca2bc568b327",
  },
  embed: {
    config: {
      height: "600px",
      includeNames: true,
      state: true,
      ui: {
        axisLabels: true,
        axisLabelsSmall: true,
        boardEvalBar: true,
        centerStackCounts: false,
        disableBoard: false,
        disableNavigation: false,
        disablePTN: false,
        disablePTNTools: false,
        disableStoneCycling: false,
        disableText: true,
        disableUndo: false,
        evalText: true,
        flatCounts: true,
        flatWinHighlights: true,
        gameTimer: true,
        highlightPieces: true,
        highlightSquares: false,
        inlineBranches: true,
        moveNumber: false,
        notifyAnalysisNotes: false,
        notifyGame: true,
        notifyNotes: false,
        playSpeed: 60,
        showAllBranches: true,
        showAnalysisBoard: true,
        showBoardPrefsBtn: false,
        showBoardTransformBtn: true,
        showControls: true,
        showEval: true,
        showMove: true,
        showPTN: true,
        showPlayButton: false,
        showRoads: true,
        showScrubber: true,
        showText: false,
        showToolbarAnalysis: true,
        stackCounts: false,
        themeID: "classic",
        turnIndicator: true,
        unplayedPieces: true,
        verticalLayout: true,
        verticalLayoutAuto: false,
      },
      width: "100%",
    },
    url: "dbd24510bb583e88213d23a31faa85eb2de270f2dcd1bb537bd8e9d24077c0e5",
    code: "155aa9199f96ad6eb807a0534baa0dc5dcba42d7a85434488d6dba1c98cff3cd",
  },
};
