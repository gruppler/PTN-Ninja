// @ts-check
const { test, expect } = require("@playwright/test");
const { compressToEncodedURIComponent: compress } = require("lz-string");

/**
 * The image, GIF and embed dialogs group every row: their own options in
 * titled groups of their own, then the registry's sections, each group
 * collapsible as the board menu's are and closed at first, its open state
 * remembered per dialog. Buttons in the header open and close them all.
 * The embed's own options explain what they do.
 */

const PTN = `[Player1 "Alice"]
[Player2 "Bob"]
[Size "5"]

1. a1 e5 2. c3 Sc4 3. Cd3 a2`;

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

const OPEN = /q-expansion-item--expanded/;

const expandAll = (page) => page.locator(".q-dialog .expand-all").click();
const collapseAll = (page) => page.locator(".q-dialog .collapse-all").click();

const closeDialog = async (page) => {
  await page.evaluate(() => window.app.$router.back());
  await expect(page.locator(".q-dialog")).toHaveCount(0);
};

// The groups of the open dialog, in order: their key and title
const groups = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".q-dialog .settings-section")].map((el) => ({
      key: el.dataset.section,
      title: el
        .querySelector(".settings-section-header .q-item__label")
        .innerText.trim(),
    }))
  );

const group = (page, key) =>
  page.locator(`.q-dialog .settings-section[data-section="${key}"]`);

const header = (page, key) =>
  group(page, key).locator(".settings-section-header").first();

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
      // eslint-disable-next-line no-new-func
      return new Function("vm", "return " + read)(find(window.app));
    },
    [name, read]
  );

const DIALOGS = {
  embed: {
    component: "EmbedConfig",
    own: [
      ["embed/embed", "Embed", ["export:state", "ui:echoHostCommands"]],
      [
        "embed/interaction",
        "Interaction",
        [
          "ui:disableBoard",
          "ui:disableStoneCycling",
          "ui:disableNavigation",
          "ui:disableUndo",
        ],
      ],
      [
        "embed/notesAndPTN",
        "Notes and PTN",
        [
          "ui:disableText",
          "ui:showText",
          "ui:disablePTN",
          "ui:showPTN",
          "ui:showMove",
          "ui:showAllBranches",
          "ui:disablePTNTools",
        ],
      ],
      [
        "embed/buttons",
        "Buttons",
        [
          "ui:showBoardPrefsBtn",
          "ui:showBoard3DBtn",
          "ui:showBoardTransformBtn",
          "ui:showToolbarAnalysisBtn",
        ],
      ],
    ],
  },
  image: {
    component: "PNGConfig",
    own: [["png/image", "Image", ["export:svgFormat", "export:padding"]]],
  },
  gif: {
    component: "GIFConfig",
    own: [
      ["gif/animation", "Animation", []],
      ["gif/image", "Image", ["export:transparent", "export:padding"]],
    ],
  },
};

test.describe("export dialog groups", () => {
  test.beforeEach(async ({ page }) => {
    await openGame(page);
  });

  for (const [route, dialog] of Object.entries(DIALOGS)) {
    test(`${route}: its own groups come first, titled, then the registry's, all collapsible and closed`, async ({
      page,
    }) => {
      await openDialog(page, route);
      const found = await groups(page);
      expect(found.slice(0, dialog.own.length)).toEqual(
        dialog.own.map(([key, title]) => ({ key, title }))
      );
      expect(found[dialog.own.length]).toEqual({
        key: "board/onBoard",
        title: "Board › On the Board",
      });
      // Every group is a collapsible one, closed at first
      for (const { key } of found) {
        await expect(group(page, key)).toHaveClass(/q-expansion-item/);
        await expect(group(page, key)).not.toHaveClass(OPEN);
      }
      // The dialog's own rows, each in its group, in order
      for (const [key, , ids] of dialog.own) {
        const rows = await group(page, key).evaluate((el) =>
          [...el.querySelectorAll("[data-setting]")].map(
            (row) => row.dataset.setting
          )
        );
        expect(rows).toEqual(ids);
      }
      // No row of the dialog sits outside a group, but the theme
      const loose = await page.evaluate(() =>
        [...document.querySelectorAll(".q-dialog [data-setting]")]
          .filter((el) => !el.closest(".settings-section"))
          .map((el) => el.dataset.setting)
      );
      expect(loose).toEqual([]);
    });

    test(`${route}: an opened group stays open when reopened and after a reload, apart from the other dialogs`, async ({
      page,
    }) => {
      test.setTimeout(120000);
      await openDialog(page, route);
      const key = dialog.own[0][0];
      await header(page, key).click();
      await expect(group(page, key)).toHaveClass(OPEN);
      await expect(
        group(page, key).locator(".q-expansion-item__content")
      ).toBeVisible();
      await expect(group(page, "board/onBoard")).not.toHaveClass(OPEN);
      await closeDialog(page);
      await openDialog(page, route);
      await expect(group(page, key)).toHaveClass(OPEN);
      await page.reload();
      await page.waitForSelector(".stone");
      await openDialog(page, route);
      await expect(group(page, key)).toHaveClass(OPEN);
      // The other dialogs keep their own
      for (const other of Object.keys(DIALOGS).filter((r) => r !== route)) {
        await closeDialog(page);
        await openDialog(page, other);
        const found = await groups(page);
        for (const { key } of found) {
          await expect(group(page, key)).not.toHaveClass(OPEN);
        }
      }
      // Closed again
      await closeDialog(page);
      await openDialog(page, route);
      await header(page, key).click();
      await expect(group(page, key)).not.toHaveClass(OPEN);
    });

    test(`${route}: the header's buttons open and close every group, and that is remembered`, async ({
      page,
    }) => {
      test.setTimeout(120000);
      await openDialog(page, route);
      const found = await groups(page);
      const key = dialog.own[0][0];
      const allAre = async (open) => {
        for (const { key } of found) {
          const expectation = expect(group(page, key));
          await (open ? expectation : expectation.not).toHaveClass(OPEN);
        }
      };
      // In the header, before Close
      const buttons = await page
        .locator(".q-dialog .q-header .q-btn")
        .evaluateAll((els) =>
          els
            .sort(
              (a, b) =>
                a.getBoundingClientRect().left - b.getBoundingClientRect().left
            )
            .map((el) => el.className.match(/(expand|collapse)-all/)?.[0])
        );
      expect(buttons.slice(0, 2)).toEqual(["expand-all", "collapse-all"]);
      // One opened by hand closes with the rest, and the reverse
      await header(page, key).click();
      await expandAll(page);
      await allAre(true);
      await header(page, key).click();
      await expect(group(page, key)).not.toHaveClass(OPEN);
      await expect(group(page, "board/onBoard")).toHaveClass(OPEN);
      await page.reload();
      await page.waitForSelector(".stone");
      await openDialog(page, route);
      await expect(group(page, key)).not.toHaveClass(OPEN);
      await expect(group(page, "board/onBoard")).toHaveClass(OPEN);
      await expandAll(page);
      await allAre(true);
      await collapseAll(page);
      await allAre(false);
      await closeDialog(page);
      await openDialog(page, route);
      await allAre(false);
    });
  }

  test("a collapsed group's values still reach the embed's link", async ({
    page,
  }) => {
    await openDialog(page, "embed");
    await expandAll(page);
    await group(page, "embed/buttons")
      .locator('[data-setting="ui:showBoardTransformBtn"] .q-toggle')
      .click();
    await header(page, "embed/buttons").click();
    await expect(group(page, "embed/buttons")).not.toHaveClass(OPEN);
    expect(await fromDialog(page, "EmbedConfig", "vm.url")).toContain(
      "showBoardTransformBtn=true"
    );
    await header(page, "board/onBoard").click();
    await closeDialog(page);
    await openDialog(page, "embed");
    expect(await fromDialog(page, "EmbedConfig", "vm.url")).toContain(
      "showBoardTransformBtn=true"
    );
  });

  test("a collapsed group's values still reach the image", async ({ page }) => {
    await openDialog(page, "image");
    await expandAll(page);
    const padding = group(page, "png/image").locator(
      '[data-setting="export:padding"] .q-toggle'
    );
    const before = await padding.getAttribute("aria-checked");
    await padding.click();
    await header(page, "png/image").click();
    await expect(group(page, "png/image")).not.toHaveClass(OPEN);
    expect(
      String(
        await fromDialog(page, "PNGConfig", "vm.getExportConfig().padding")
      )
    ).not.toBe(before);
  });
});

test.describe("embed dialog's 3D rows", () => {
  test.beforeEach(async ({ page }) => {
    await openGame(page);
    await openDialog(page, "embed");
    await expandAll(page);
  });

  // Board View: 2D, 2.5D or 3D, stored as board3D and board25D
  test("Board View is offered in Board › 3D and changes the link and the preview", async ({
    page,
  }) => {
    const row = page.locator('.q-dialog [data-setting="ui:board3D"]');
    await expect(row).toHaveCount(1);
    expect(
      await row.evaluate((el) => el.closest("[data-section]").dataset.section)
    ).toBe("board/scene3d");
    const preview = page.frameLocator(".q-dialog iframe");
    const previewView = () =>
      preview
        .locator("body")
        .evaluate(() => window.app.$store.getters["ui/boardView"]);
    await preview.locator(".stone").first().waitFor({ timeout: 15000 });

    // (the link's options follow the game, each after an "&")
    const params = async () =>
      new URLSearchParams(
        (await fromDialog(page, "EmbedConfig", "vm.url")).replace(/^[^&]*/, "")
      );
    await row.getByRole("button", { name: "2.5D", exact: true }).click();
    await expect
      .poll(async () => {
        const link = await params();
        return [link.get("board3D"), link.get("board25D")];
      })
      .toEqual(["true", "true"]);
    await expect.poll(previewView, { timeout: 15000 }).toBe("2.5d");
    await expect(preview.locator(".board-space.board-3D")).toHaveCount(1);

    await row.getByRole("button", { name: "3D", exact: true }).click();
    await expect
      .poll(async () => {
        const link = await params();
        return [link.get("board3D"), link.get("board25D")];
      })
      .toEqual(["true", null]);
    await expect.poll(previewView, { timeout: 15000 }).toBe("3d");
  });

  test("3D Board Button changes the link and the preview", async ({ page }) => {
    const row = page.locator('.q-dialog [data-setting="ui:showBoard3DBtn"]');
    await expect(row).toContainText("3D Board Button");
    const preview = page.frameLocator(".q-dialog iframe");
    await preview.locator(".stone").first().waitFor({ timeout: 15000 });
    await expect(preview.locator(".board-toggles .board-3d-btn")).toHaveCount(
      0
    );
    await row.locator(".q-toggle").click();
    await expect
      .poll(() => fromDialog(page, "EmbedConfig", "vm.url"))
      .toContain("showBoard3DBtn=true");
    await expect(preview.locator(".board-toggles .board-3d-btn")).toHaveCount(
      1
    );
  });
});

test.describe("embed dialog's hints", () => {
  const HINTS = {
    "export:state":
      "Opens at the position on the board now, not at the start of the game",
    "ui:echoHostCommands":
      "Sends the host page's own commands and link settings back to it, as earlier versions did",
    "ui:disableBoard":
      "The game can't be changed: no moves on the board or by hotkey, no undo, and no playing suggestions",
    "ui:disableStoneCycling":
      "Clicking the piece just placed doesn't change its type",
    "ui:disableNavigation":
      "No playback controls or scrub bar, and moves can't be stepped through, clicked or undone",
    "ui:disableUndo": "No Undo or Redo buttons in the playback controls",
    "ui:disableText": "No Notes panel, and no button to show it",
    "ui:disablePTN":
      "No PTN panel, no button to show it, and no current move under the board",
    "ui:showMove":
      "The current move under the board starts unfolded instead of folded away",
    "ui:disablePTNTools":
      "No toolbar above the PTN panel, and no evaluation buttons below it",
    "ui:showBoardPrefsBtn":
      "A button over the board opening a menu of board settings",
    "ui:showBoard3DBtn":
      "A button over the board switching it between 2D and the 2.5D or 3D view used last",
    "ui:showBoardTransformBtn": "A button over the board to rotate and flip it",
    "ui:showToolbarAnalysisBtn":
      "A button that shows and hides the suggestion bar under the board",
  };

  test("every embed option whose effect isn't plain explains it", async ({
    page,
  }) => {
    await openGame(page);
    // Nothing locked, so each shows its own hint
    await page.evaluate(() => {
      const { state, dispatch } = window.app.$store;
      const config = JSON.parse(JSON.stringify(state.ui.embedConfig));
      Object.assign(config.ui, {
        disableBoard: false,
        disableNavigation: false,
        disablePTN: false,
        disableText: false,
      });
      dispatch("ui/SET_UI", ["embedConfig", config]);
    });
    await openDialog(page, "embed");
    await expandAll(page);
    for (const [id, hint] of Object.entries(HINTS)) {
      await expect(
        page.locator(`.q-dialog [data-setting="${id}"] .q-item__label--caption`)
      ).toHaveText(hint);
    }
  });
});

test.describe("export dialog layouts", () => {
  for (const [width, height] of [
    [360, 740],
    [1280, 800],
  ]) {
    for (const route of Object.keys(DIALOGS)) {
      test(`${route} at ${width}×${height}: nothing overflows, the footer is reachable`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height });
        await openGame(page);
        await openDialog(page, route);
        await page.locator(".q-dialog .settings-sections").waitFor();
        await expandAll(page);
        const overflow = await page.evaluate(() => {
          const card = document.querySelector(".q-dialog .q-layout");
          const { right } = card.getBoundingClientRect();
          return [
            ...card.querySelectorAll(
              ".setting-row, .q-item, .settings-section"
            ),
          ]
            .filter((el) => el.getBoundingClientRect().right > right + 0.5)
            .map((el) => el.dataset.setting || el.className);
        });
        expect(overflow).toEqual([]);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth
          )
        ).toBe(true);
        const close = page
          .locator(".q-dialog .q-footer .q-btn")
          .filter({ hasText: /^Close$/ });
        await expect(close).toBeInViewport();
        // Collapsing a group leaves the footer where it was
        const key = DIALOGS[route].own[0][0];
        await header(page, key).click();
        await expect(close).toBeInViewport();
      });
    }
  }
});
