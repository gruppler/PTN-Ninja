// @ts-check
const { compressToEncodedURIComponent: compress } = require("lz-string");
const { test, expect, openApp } = require("./helpers");

/**
 * Settings registry. Every test runs in the page against
 * window.app.$settingsRegistry, the registry module exposed by
 * src/boot/globalComponents.js.
 */

test.describe("settings registry", () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page);
  });

  test("every ui and analysis default is listed exactly once", async ({
    page,
  }) => {
    const result = await page.evaluate(() => {
      const { SETTINGS, UNLISTED } = window.app.$settingsRegistry;
      const state = window.app.$store.state;
      const all = [
        ...Object.keys(state.ui.defaults).map((k) => "ui:" + k),
        ...Object.keys(state.analysis.defaults).map((k) => "analysis:" + k),
      ];
      const listed = [
        ...SETTINGS.map((s) => s.id).filter((id) => /^(ui|analysis):/.test(id)),
        ...Object.keys(UNLISTED),
      ];
      return {
        missing: all.filter((id) => !listed.includes(id)),
        unknown: listed.filter((id) => !all.includes(id)),
        duplicates: listed.filter((id, i) => listed.indexOf(id) !== i),
      };
    });
    expect(result).toEqual({ missing: [], unknown: [], duplicates: [] });
  });

  test("children sit with their parent", async ({ page }) => {
    const problems = await page.evaluate(() => {
      const { SETTINGS, byId } = window.app.$settingsRegistry;
      const problems = [];
      // Is `id` the parent or a descendant of `rootId`?
      const within = (id, rootId) => {
        for (let e = byId(id); e; e = e.dependsOn && byId(e.dependsOn)) {
          if (e.id === rootId) return true;
        }
        return false;
      };
      SETTINGS.forEach((child, childIndex) => {
        if (!child.dependsOn) return;
        const parent = byId(child.dependsOn);
        if (!parent) {
          problems.push(`${child.id}: no parent ${child.dependsOn}`);
          return;
        }
        if (
          parent.category !== child.category ||
          parent.section !== child.section
        ) {
          problems.push(`${child.id}: different section than its parent`);
        }
        const parentIndex = SETTINGS.indexOf(parent);
        if (parentIndex >= childIndex) {
          problems.push(`${child.id}: does not come after its parent`);
          return;
        }
        SETTINGS.slice(parentIndex + 1, childIndex).forEach((between) => {
          if (!within(between.id, parent.id)) {
            problems.push(`${child.id}: ${between.id} sits between`);
          }
        });
      });
      return problems;
    });
    expect(problems).toEqual([]);
  });

  test("sections and hotkeys exist", async ({ page }) => {
    const problems = await page.evaluate(() => {
      const { SETTINGS, CATEGORIES, HOTKEYS } = window.app.$settingsRegistry;
      const problems = [];
      SETTINGS.forEach((entry) => {
        const category = CATEGORIES.find((c) => c.id === entry.category);
        if (!category) {
          problems.push(`${entry.id}: unknown category ${entry.category}`);
        } else if (!category.sections.some((s) => s.id === entry.section)) {
          problems.push(`${entry.id}: unknown section ${entry.section}`);
        }
        if (entry.hotkey && !(entry.hotkey in HOTKEYS.UI)) {
          problems.push(`${entry.id}: unknown hotkey ${entry.hotkey}`);
        }
      });
      return problems;
    });
    expect(problems).toEqual([]);
  });

  test("hideAnalysisNotes is gone", async ({ page }) => {
    const present = await page.evaluate(
      () => "hideAnalysisNotes" in window.app.$store.state.ui.defaults
    );
    expect(present).toBe(false);
  });
});

/**
 * The Settings dialog. Rows carry data-setting="<id>", categories
 * data-category="<id>" and section headers data-section="<category>/<id>".
 */

/** Set ui values through the store */
async function setUI(page, values) {
  await page.evaluate(async (values) => {
    for (const [key, value] of Object.entries(values)) {
      await window.app.$store.dispatch("ui/SET_UI", [key, value]);
    }
  }, values);
}

async function getUI(page, key) {
  return page.evaluate((key) => window.app.$store.state.ui[key], key);
}

/** Open a URL in a fresh load and wait for the app */
async function openURL(page, path) {
  await page.goto(path);
  await page.waitForFunction(
    () => window.app && window.app.$store && window.app.$game,
    null,
    { timeout: 30000 }
  );
}

/** Open the Settings dialog at a path without reloading */
async function openSettings(page, path = "/settings") {
  await page.evaluate(async (path) => {
    await window.app.$router.push(path).catch(() => {});
  }, path);
  await expect(page.locator(".settings-dialog")).toBeVisible();
}

const row = (page, id) => page.locator(`[data-setting="${id}"]`).first();
const toggle = (page, id) => row(page, id).locator('[role="switch"]').first();

// The buttons of a select row shown as a row of buttons
const buttonsOf = (row) => row.locator(".setting-buttons button");

/**
 * Each visible row of buttons within `root`: whether it overflows its row,
 * wraps onto a second line, or cuts a label short
 */
const buttonRowsFit = (root) =>
  root.locator(".setting-buttons").evaluateAll((rows) =>
    rows
      .filter((el) => el.offsetParent)
      .map((el) => {
        const buttons = [...el.querySelectorAll("button")];
        const tops = new Set(
          buttons.map((b) => Math.round(b.getBoundingClientRect().top))
        );
        const row = el.closest("[data-setting]");
        return {
          id: row.dataset.setting,
          overflows:
            el.scrollWidth > el.clientWidth ||
            row.scrollWidth > row.clientWidth,
          wraps: tops.size > 1,
          cut: buttons
            .map((b) => b.querySelector(".block") || b)
            .filter((label) => label.scrollWidth > label.clientWidth)
            .map((label) => label.textContent),
        };
      })
  );

/** The select rows, with their option counts and where Settings shows them */
const selectEntries = (page) =>
  page.evaluate(() =>
    window.app.$settingsRegistry.SETTINGS.filter(
      (entry) => entry.control === "select"
    ).map(({ id, category, section, options, dropdown }) => ({
      id,
      path: `/settings/${category}/${section}`,
      count: options.length,
      dropdown: Boolean(dropdown),
    }))
  );

test.describe("settings dialog", () => {
  test.beforeEach(async ({ page }) => {
    // Start from the board with no dialog open
    await page.evaluate(async () => {
      const router = window.app.$router;
      if (router.currentRoute.path !== "/") {
        await router.push("/").catch(() => {});
      }
    });
    await expect(page.locator(".settings-dialog")).toHaveCount(0);
  });

  test("P opens Settings on the Board category", async ({ page }) => {
    await page.keyboard.press("p");
    await expect
      .poll(() => page.evaluate(() => window.app.$route.path))
      .toBe("/settings/search");
    const board = page.locator('[data-category="board"]');
    await expect(board).toBeVisible();
    await expect(board).toHaveAttribute("aria-current", "true");
    await expect(
      page.locator('[data-section="board/aroundBoard"]')
    ).toContainText(/around the board/i);
  });

  test("deep link opens a section", async ({ page }) => {
    await openURL(page, "/settings/navigation/scrolling");
    const threshold = row(page, "ui:scrollThreshold");
    await expect(threshold).toContainText(/scroll threshold/i);
    await expect(threshold).toBeInViewport();

    // A section further down a long category is scrolled to the top
    await openURL(page, "/settings/analysis/saving");
    const header = page.locator(
      '[data-section="analysis/saving"] .settings-section-header'
    );
    await expect(header).toBeVisible();
    await expect
      .poll(async () => {
        const [section, dialogHeader] = await Promise.all([
          header.boundingBox(),
          page.locator(".settings-dialog .q-header").boundingBox(),
        ]);
        return Math.abs(
          Math.round(section.y - (dialogHeader.y + dialogHeader.height))
        );
      })
      .toBeLessThan(5);
  });

  test("stale deep link falls back", async ({ page }) => {
    await openURL(page, "/settings/nonsense/also-nonsense");
    const board = page.locator('[data-category="board"]');
    await expect(board).toHaveAttribute("aria-current", "true");
    await expect(
      page.locator('[data-section="board/aroundBoard"]')
    ).toBeVisible();
  });

  test("/preferences redirects", async ({ page }) => {
    await openURL(page, "/preferences");
    await expect
      .poll(() => page.evaluate(() => window.app.$route.path))
      .toBe("/settings");
    await expect(page.locator(".settings-dialog")).toBeVisible();
  });

  test("toggling a row writes through the store", async ({ page }) => {
    await openSettings(page, "/settings/board/aroundBoard");
    const before = await getUI(page, "axisLabels");
    await row(page, "ui:axisLabels").click();
    await expect.poll(() => getUI(page, "axisLabels")).toBe(!before);
    await row(page, "ui:axisLabels").click();
    await expect.poll(() => getUI(page, "axisLabels")).toBe(before);
  });

  test("a child is disabled while its parent is off", async ({ page }) => {
    await setUI(page, { scrollNavigation: false });
    await openSettings(page, "/settings/navigation/scrolling");
    const input = row(page, "ui:scrollThreshold").locator("input");
    await expect(input).toBeDisabled();
    await row(page, "ui:scrollNavigation").click();
    await expect.poll(() => getUI(page, "scrollNavigation")).toBe(true);
    await expect(input).toBeEnabled();
  });

  test("clearing the scroll threshold stores 0", async ({ page }) => {
    await setUI(page, { scrollNavigation: true, scrollThreshold: 0 });
    await openSettings(page, "/settings/navigation/scrolling");
    const input = row(page, "ui:scrollThreshold").locator("input");
    await input.fill("25");
    await expect.poll(() => getUI(page, "scrollThreshold")).toBe(25);
    await input.fill("");
    await expect.poll(() => getUI(page, "scrollThreshold")).toBe(0);
    await input.fill("25");
    await expect.poll(() => getUI(page, "scrollThreshold")).toBe(25);
    await row(page, "ui:scrollThreshold")
      .locator(".q-field__focusable-action")
      .click();
    await expect.poll(() => getUI(page, "scrollThreshold")).toBe(0);
  });

  test("center stack counts locks on with small axis labels", async ({
    page,
  }) => {
    await setUI(page, {
      centerStackCounts: false,
      axisLabels: true,
      axisLabelsSmall: true,
    });
    await openSettings(page, "/settings/board/onBoard");
    const center = toggle(page, "ui:centerStackCounts");
    await expect(center).toHaveAttribute("aria-checked", "true");
    await expect(center).toHaveAttribute("aria-disabled", "true");
    await expect(row(page, "ui:centerStackCounts")).toContainText(
      /locked by small axis labels/i
    );
    await setUI(page, { axisLabelsSmall: false });
    await expect(center).toHaveAttribute("aria-checked", "false");
    await expect(center).not.toHaveAttribute("aria-disabled", "true");
    expect(await getUI(page, "centerStackCounts")).toBe(false);
  });

  test("Analysis Visuals switches every overlay at once", async ({ page }) => {
    const overlays = () =>
      page.evaluate(() => {
        const { ui, analysis } = window.app.$store.state;
        return [ui.showAnalysisBoard, ui.showEval, analysis.showEvalMarks];
      });
    await page.evaluate(async () => {
      const store = window.app.$store;
      await store.dispatch("ui/SET_UI", ["showAnalysisBoard", true]);
      await store.dispatch("ui/SET_UI", ["showEval", false]);
      await store.dispatch("analysis/SET", ["showEvalMarks", false]);
    });
    await openSettings(page, "/settings/analysis/onBoard");
    const visuals = toggle(page, "action:analysisVisuals");
    await expect(visuals).toHaveAttribute("aria-checked", "true");
    await visuals.click();
    await expect.poll(overlays).toEqual([false, false, false]);
    await expect(visuals).toHaveAttribute("aria-checked", "false");
    await visuals.click();
    await expect.poll(overlays).toEqual([true, true, true]);
  });

  test("vertical layout requires unplayed pieces", async ({ page }) => {
    await setUI(page, { unplayedPieces: false });
    await openSettings(page, "/settings/board/view");
    await expect(toggle(page, "ui:verticalLayout")).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    await expect(row(page, "ui:verticalLayout")).toContainText(
      /requires unplayed pieces/i
    );
    await expect(toggle(page, "ui:verticalLayoutAuto")).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    await setUI(page, { unplayedPieces: true });
  });

  // Engines are added from the Engines tab, not from Settings
  test("the engines list has no Add Engine row", async ({ page }) => {
    await openSettings(page, "/settings/analysis/engines");
    await expect(
      page.locator(".settings-dialog [data-engine]").first()
    ).toBeVisible();
    await expect(
      page.locator(".settings-dialog").getByText("Add Engine")
    ).toHaveCount(0);
  });

  test("engines reorder by dragging their handle", async ({ page }) => {
    await page.evaluate(() =>
      window.app.$store.dispatch("analysis/SET", [
        "activeBots",
        ["tiltak", null, "tinue-solver"],
      ])
    );
    await openSettings(page, "/settings/analysis/engines");
    const handles = page.locator(
      '.settings-dialog [data-engine]:not([data-added="false"]) [data-action="drag-engine"]'
    );
    const allHandles = page.locator(
      '.settings-dialog [data-action="drag-engine"]'
    );
    const drag = (fromHandle, toHandle) =>
      fromHandle.dragTo(toHandle, { targetPosition: { x: 4, y: 2 } });
    await expect(handles).toHaveCount(2);

    // Clicking a handle doesn't open the engine editor
    await handles.first().click();
    await expect(page.locator(".settings-dialog")).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/settings/analysis/engines");

    // Drag Tinuë above Tiltak
    await drag(handles.nth(1), handles.nth(0));
    await expect
      .poll(() =>
        page.evaluate(() => window.app.$store.state.analysis.activeBots)
      )
      .toEqual(["tinue-solver", "tiltak", null]);

    // Engines not added follow, editable, and can be dragged up into place
    const other = page.locator(
      '.settings-dialog [data-engine][data-added="false"]'
    );
    expect(await other.count()).toBeGreaterThan(0);
    await expect(other.first()).toHaveAttribute("href", /\/engine\//);
    const ids = await page
      .locator(".settings-dialog [data-engine]")
      .evaluateAll((els) => els.map((e) => e.dataset.engine));
    expect(ids.slice(0, 2)).toEqual(["tinue-solver", "tiltak"]);
    expect(ids).not.toContain(null);
    expect(new Set(ids).size).toBe(ids.length);

    const tei = page.locator(
      '.settings-dialog [data-engine="tei"] [data-action="drag-engine"]'
    );
    await drag(tei, handles.nth(1));
    await expect
      .poll(() =>
        page.evaluate(() => window.app.$store.state.analysis.activeBots)
      )
      .toEqual(["tinue-solver", "tei", "tiltak", null]);
    await page.evaluate(() =>
      window.app.$store.dispatch("analysis/REMOVE_ACTIVE_BOT", 1)
    );

    // No handles in search results
    await page.getByPlaceholder("Search Settings").fill("tiltak");
    await expect(
      page.locator('.settings-result[data-result="analysis:activeBots"]')
    ).toBeVisible();
    await expect(allHandles).toHaveCount(0);
  });

  test("engines hide by dragging them to Hidden", async ({ page }) => {
    await page.evaluate(() =>
      window.app.$store.dispatch("analysis/SET", [
        "activeBots",
        ["tiltak", "tinue-solver"],
      ])
    );
    await openSettings(page, "/settings/analysis/engines");
    const tinue = page.locator(
      '.settings-dialog [data-engine="tinue-solver"] [data-action="drag-engine"]'
    );
    const hidden = page
      .locator(".settings-engines-hidden [data-engine]")
      .first();
    await hidden.scrollIntoViewIfNeeded();
    await tinue.dragTo(hidden);
    await expect
      .poll(() =>
        page.evaluate(() => window.app.$store.state.analysis.activeBots)
      )
      .toEqual(["tiltak"]);
    await expect(
      page.locator(
        '.settings-dialog [data-engine="tinue-solver"][data-added="false"]'
      )
    ).toBeVisible();
  });

  test("the Hidden section stays when every engine is added", async ({
    page,
  }) => {
    const before = await page.evaluate(async () => {
      const store = window.app.$store;
      const before = store.state.analysis.activeBots.slice();
      await store.dispatch("analysis/SET", [
        "activeBots",
        store.state.analysis.botList.map(({ value }) => value),
      ]);
      await store.dispatch("ui/SET_UI", ["showText", true]);
      await store.dispatch("ui/SET_UI", ["textTab", "engines"]);
      return before;
    });
    // The drawer's button
    await expect(
      page.getByRole("button", { name: /add engine/i })
    ).toBeDisabled();
    // The Hidden section stays, ready to take an engine
    await openSettings(page, "/settings/analysis/engines");
    await expect(page.locator(".settings-engines-hidden")).toBeVisible();
    await expect(
      page.locator(".settings-dialog").getByText("Hidden", { exact: true })
    ).toBeVisible();

    await page.evaluate(
      (activeBots) =>
        window.app.$store.dispatch("analysis/SET", ["activeBots", activeBots]),
      before
    );
  });

  test("the selected category lists its sections", async ({ page }) => {
    await openSettings(page, "/settings/analysis");
    const links = page.locator(".settings-dialog [data-section-link]");
    await expect(links).toHaveCount(6);
    await page.locator('[data-section-link="analysis/saving"]').click();
    await expect
      .poll(() => new URL(page.url()).pathname)
      .toBe("/settings/analysis/saving");
    await expect(
      page.locator('[data-section-link="analysis/saving"]')
    ).toHaveClass(/q-item--active/);
    // Single-section categories list none
    await page.locator('[data-category="notifications"]').click();
    await expect(links).toHaveCount(0);
  });

  test("the header's Contents button hides the categories and shows them again", async ({
    page,
  }) => {
    await openSettings(page, "/settings/analysis");
    const button = page.locator(".settings-dialog .contents-btn");
    const contents = page.locator("#settings-contents .q-drawer");
    const category = page.locator(".settings-dialog .settings-category");
    // How far in from the dialog's edge the settings start
    const inset = async () => {
      const [settings, header] = await Promise.all([
        category.boundingBox(),
        page.locator(".settings-dialog .q-header").boundingBox(),
      ]);
      return Math.round(settings.x - header.x);
    };
    await expect(button).toHaveAttribute("aria-label", "Contents");
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(contents).toBeInViewport();
    // Beside the settings, not over them
    await expect.poll(inset).toBe(200);

    // Hidden: the settings take the categories' room, and it's remembered
    await button.click();
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await expect(contents).not.toBeInViewport();
    await expect.poll(inset).toBe(0);
    await page.evaluate(async () => {
      await window.app.$router.push("/").catch(() => {});
    });
    await expect(page.locator(".settings-dialog")).toHaveCount(0);
    await openSettings(page, "/settings/analysis");
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await expect(contents).not.toBeInViewport();

    await button.click();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(contents).toBeInViewport();
    await expect.poll(inset).toBe(200);
    expect(
      await page.evaluate(() => localStorage.getItem("settingsContentsHidden"))
    ).toBeNull();

    // Search results have no contents
    await page.locator(".settings-dialog input").first().fill("sound");
    await expect(button).toHaveCount(0);
    await expect(contents).toHaveCount(0);
  });

  test("add engine scrolls the new slot into view", async ({ page }) => {
    // Every engine but one, in a short window, so the new slot starts
    // below the fold
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: viewport.width, height: 420 });
    const before = await page.evaluate(async () => {
      const store = window.app.$store;
      const before = store.state.analysis.activeBots.slice();
      const ids = store.state.analysis.botList.map(({ value }) => value);
      await store.dispatch("analysis/SET", ["activeBots", ids.slice(0, -1)]);
      await store.dispatch("ui/SET_UI", ["showText", true]);
      await store.dispatch("ui/SET_UI", ["textTab", "engines"]);
      return before;
    });
    const count = await page.evaluate(
      () => window.app.$store.state.analysis.activeBots.length
    );
    await page.getByRole("button", { name: /add engine/i }).click();
    const slots = page.locator(".bot-suggestions");
    await expect(slots).toHaveCount(count + 1);
    await expect(slots.last()).toBeInViewport();

    await page.evaluate(
      (activeBots) =>
        window.app.$store.dispatch("analysis/SET", ["activeBots", activeBots]),
      before
    );
    await page.setViewportSize(viewport);
  });

  test("a select with three or fewer options is a row of buttons", async ({
    page,
  }) => {
    // Every such row, where Settings shows it
    const entries = await selectEntries(page);
    const short = entries.filter((e) => e.count <= 3 && !e.dropdown);
    expect(short.map((e) => e.id)).toEqual(
      expect.arrayContaining([
        "ui:highlightSquares",
        "ui:sound",
        "ui:openDuplicate",
      ])
    );
    for (const { id, path, count } of short) {
      await openSettings(page, path);
      await expect(buttonsOf(row(page, id)), id).toHaveCount(count);
      await expect(row(page, id).locator(".q-select"), id).toHaveCount(0);
    }
    for (const { id, path } of entries.filter((e) => e.dropdown)) {
      await openSettings(page, path);
      await expect(row(page, id).locator(".q-select"), id).toHaveCount(1);
      await expect(buttonsOf(row(page, id)), id).toHaveCount(0);
    }

    const initial = await getUI(page, "sound");
    await setUI(page, { sound: "moves" });
    await openSettings(page, "/settings/board/sound");
    const sound = row(page, "ui:sound");
    const buttons = buttonsOf(sound);
    await expect(sound).toContainText("Piece Sounds");
    await expect(buttons).toHaveText(["Every Move", "Live Games", "Off"]);
    await expect(buttons.nth(0)).toHaveAttribute("aria-pressed", "true");

    // Clicking a button stores its value
    await buttons.nth(1).click();
    await expect.poll(() => getUI(page, "sound")).toBe("live");
    await expect(buttons.nth(1)).toHaveAttribute("aria-pressed", "true");
    await expect(buttons.nth(0)).toHaveAttribute("aria-pressed", "false");

    // The keyboard: arrows move between the buttons, Space and Enter choose
    await buttons.nth(1).focus();
    await page.keyboard.press("ArrowRight");
    await expect(buttons.nth(2)).toBeFocused();
    await page.keyboard.press("Space");
    await expect.poll(() => getUI(page, "sound")).toBe("off");
    await page.keyboard.press("ArrowRight");
    await expect(buttons.nth(0)).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(buttons.nth(2)).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(buttons.nth(1)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(() => getUI(page, "sound")).toBe("live");
    // Focus is visible
    await expect(buttons.nth(1)).toBeFocused();
    expect(
      await buttons.nth(1).evaluate((el) => getComputedStyle(el).outlineStyle)
    ).toBe("solid");
    await setUI(page, { sound: initial });
  });

  test("a select with more than three options keeps its menu", async ({
    page,
  }) => {
    await openSettings(page, "/settings/board/sound");
    // A row like Piece Sounds with a fourth option, made in the page
    const controls = await page.evaluate(async () => {
      const app = window.app;
      const SettingRow = app.constructor.component("setting-row");
      const entry = app.$settingsRegistry.byId("ui:sound");
      const make = (options) => {
        const vm = new SettingRow({
          parent: app,
          propsData: { entry: { ...entry, options } },
        }).$mount();
        const found = {
          select: vm.$el.querySelectorAll(".q-select").length,
          buttons: vm.$el.querySelectorAll(".setting-buttons button").length,
        };
        vm.$destroy();
        return found;
      };
      return {
        four: make([...entry.options, { label: "Loud", value: "loud" }]),
        three: make(entry.options),
      };
    });
    expect(controls.four).toEqual({ select: 1, buttons: 0 });
    expect(controls.three).toEqual({ select: 0, buttons: 3 });
  });

  test("a hotkey works again after a settings button is clicked", async ({
    page,
  }) => {
    const initial = await getUI(page, "sound");
    await openSettings(page, "/settings/board/sound");
    const buttons = buttonsOf(row(page, "ui:sound"));
    await buttons.nth(1).click();
    await expect.poll(() => getUI(page, "sound")).toBe("live");
    // The clicked button gives its focus back
    expect(
      await page.evaluate(() =>
        Boolean(document.activeElement.closest(".setting-buttons"))
      )
    ).toBe(false);
    await setUI(page, { sound: initial });
  });

  test("choosing a category starts at its top", async ({ page }) => {
    await openSettings(page, "/settings/board/view");
    const scrollTop = () =>
      page.evaluate(
        () => document.querySelector(".settings-dialog .scroll").scrollTop
      );
    await expect.poll(scrollTop).toBeGreaterThan(0);
    await page.locator('[data-category="analysis"]').click();
    await expect
      .poll(() => page.evaluate(() => window.app.$route.path))
      .toBe("/settings/analysis");
    await expect.poll(scrollTop).toBe(0);
  });
  test.describe("search", () => {
    const search = (page) => page.getByPlaceholder("Search Settings");
    const settingIds = (page) =>
      page
        .locator(".settings-results [data-setting]")
        .evaluateAll((els) => els.map((e) => e.dataset.setting));

    test("search finds settings by keyword with a breadcrumb", async ({
      page,
    }) => {
      await openSettings(page, "/settings/analysis");
      await search(page).fill("coordinates");
      const result = page.locator(
        '.settings-result[data-result="ui:axisLabels"]'
      );
      await expect(result).toBeVisible();
      await expect(result.locator(".settings-breadcrumb")).toHaveText(
        /board\s*›\s*around the board/i
      );
      await expect(row(page, "ui:axisLabels")).toContainText(/axis labels/i);
      await expect(
        result.locator('[data-setting="ui:axisLabelsSmall"]')
      ).toContainText(/small axis labels/i);
      // Only the matching group, and no child alone at the top
      expect(await settingIds(page)).toEqual([
        "ui:axisLabels",
        "ui:axisLabelsSmall",
      ]);
    });

    test("search finds only the matching engines", async ({ page }) => {
      await page.evaluate(() =>
        window.app.$store.dispatch("analysis/SET", [
          "activeBots",
          ["tiltak", "tinue-solver"],
        ])
      );
      await openSettings(page, "/settings/board");
      const result = page.locator(
        '.settings-result[data-result="analysis:activeBots"]'
      );
      // The Tinuë Solver's row is no link: it has no dialog to open
      const engines = result.locator("[data-engine]");

      await search(page).fill("tiltak");
      await expect(result).toBeVisible();
      await expect(engines).toHaveCount(1);
      await expect(engines).toContainText(/tiltak/i);

      // Accents don't matter: "tinue" finds Tinuë
      await search(page).fill("tinue");
      await expect(result).toBeVisible();
      await expect(engines).toHaveCount(1);
      await expect(engines).toContainText(/tinuë/i);
    });

    test("a child match shows its parent", async ({ page }) => {
      await openSettings(page, "/settings/board");
      await search(page).fill("volume");
      await expect(
        page.locator('.settings-results [data-setting="ui:soundVolume"]')
      ).toBeVisible();
      expect(await settingIds(page)).toEqual(["ui:sound", "ui:soundVolume"]);
    });

    test("a result can be changed in place", async ({ page }) => {
      await openSettings(page, "/settings/board");
      await search(page).fill("roads");
      const before = await getUI(page, "showRoads");
      await page
        .locator('.settings-results [data-setting="ui:showRoads"]')
        .click();
      await expect.poll(() => getUI(page, "showRoads")).toBe(!before);
    });

    test("no matches says so", async ({ page }) => {
      await openSettings(page, "/settings/board");
      await search(page).fill("zzzz");
      await expect(page.locator(".settings-dialog")).toContainText(
        'No settings match "zzzz"'
      );
      await expect(
        page.locator(".settings-results [data-setting]")
      ).toHaveCount(0);
    });

    test("clearing returns to the category", async ({ page }) => {
      await openSettings(page, "/settings/navigation");
      await search(page).fill("roads");
      await expect(page.locator(".settings-results")).toBeVisible();
      await search(page).fill("");
      await expect(page.locator(".settings-results")).toHaveCount(0);
      await expect(
        page.locator('[data-section="navigation/controls"]')
      ).toBeVisible();
      await expect(
        page.locator('[data-section="navigation/loading"]')
      ).toBeVisible();
    });
  });
});

/**
 * The board menu: the gear button's quick menu, with the theme selector and
 * four collapsible sections.
 */
test.describe("board menu", () => {
  const DEFAULT_SECTIONS = {
    onBoard: true,
    aroundBoard: false,
    analysis: false,
    view: false,
    sound: false,
  };

  test.beforeEach(async ({ page }) => {
    await page.evaluate(async () => {
      const router = window.app.$router;
      if (router.currentRoute.path !== "/") {
        await router.push("/").catch(() => {});
      }
    });
    await expect(page.locator(".settings-dialog")).toHaveCount(0);
    await expect(page.locator(".q-menu")).toHaveCount(0);
    await setUI(page, {
      boardMenuSections: DEFAULT_SECTIONS,
      board3D: false,
      perspective: 5,
    });
  });

  test.afterEach(async ({ page }) => {
    // The gear button toggles its menu
    if (await page.locator(".q-menu").count()) {
      await page.locator(".board-toggles .board-prefs-btn").click();
    }
    await expect(page.locator(".q-menu")).toHaveCount(0);
    await setUI(page, { boardMenuSections: DEFAULT_SECTIONS, board3D: false });
  });

  const openMenu = async (root) => {
    await root.locator(".board-toggles .board-prefs-btn").click();
    await expect(
      root.locator(".q-menu .settings-section").first()
    ).toBeVisible();
  };
  const section = (root, id) => root.locator(`.q-menu [data-section="${id}"]`);
  const header = (root, text) =>
    root.locator(".q-menu .settings-section-header", { hasText: text });

  test("board menu has theme then five sections", async ({ page }) => {
    await openMenu(page);
    const menu = page.locator(".q-menu");
    await expect(menu.locator(".q-select").first()).toBeVisible();
    await expect(menu.locator(".settings-section-header")).toHaveText([
      /On the Board/i,
      /Around the Board/i,
      /Analysis/i,
      /View/i,
      /Sound/i,
    ]);
    await expect(menu.getByText("All Settings", { exact: true })).toBeVisible();
    // Theme comes before the first section
    const order = await menu.evaluate((m) =>
      Boolean(
        m
          .querySelector(".q-select")
          .compareDocumentPosition(m.querySelector(".settings-section")) &
          Node.DOCUMENT_POSITION_FOLLOWING
      )
    );
    expect(order).toBe(true);
    // Only On the Board is expanded
    await expect(menu.locator('[data-setting="ui:showRoads"]')).toBeVisible();
    await expect(
      menu.locator('[data-setting="ui:turnIndicator"]')
    ).toBeHidden();
    await expect(menu.locator('[data-setting="ui:animateBoard"]')).toBeHidden();
    await expect(
      menu.locator('[data-setting="ui:showAnalysisBoard"]')
    ).toBeHidden();
    // Collapsed headers have no count caption
    await expect(section(page, "board/view")).not.toContainText(/\d+ on/);
  });

  test("the Sound section holds the piece sounds and their volume", async ({
    page,
  }) => {
    await openMenu(page);
    const sound = page.locator('.q-menu [data-setting="ui:sound"]');
    await expect(sound).toBeHidden();
    await header(page, "Sound").click();
    await expect(sound).toBeVisible();
    await expect(
      page.locator('.q-menu [data-setting="ui:soundVolume"]')
    ).toBeVisible();
  });

  test("opening a section closes the others", async ({ page }) => {
    await openMenu(page);
    const roads = page.locator('.q-menu [data-setting="ui:showRoads"]');
    const animate = page.locator('.q-menu [data-setting="ui:animateBoard"]');
    await expect(roads).toBeVisible();

    await header(page, "View").click();
    await expect(animate).toBeVisible();
    await expect(roads).toBeHidden();
    expect(await getUI(page, "boardMenuSections")).toEqual({
      ...DEFAULT_SECTIONS,
      onBoard: false,
      view: true,
    });

    // Closing the open one leaves them all closed
    await header(page, "View").click();
    await expect(animate).toBeHidden();
    await expect(roads).toBeHidden();
  });

  test("the menu's width eases between sections of different widths", async ({
    page,
  }) => {
    await openMenu(page);
    // The menu's width on each frame for a while after a header is clicked
    const widths = (title) =>
      page.evaluate(
        (title) =>
          new Promise((resolve) => {
            const menu = document.querySelector(".q-menu");
            const seen = [];
            [...menu.querySelectorAll(".settings-section-header")]
              .find((el) => el.textContent.includes(title))
              .click();
            const start = performance.now();
            const sample = () => {
              seen.push(Math.round(menu.getBoundingClientRect().width));
              if (performance.now() - start < 1000) {
                requestAnimationFrame(sample);
              } else {
                resolve(seen);
              }
            };
            requestAnimationFrame(sample);
          }),
        title
      );
    const between = (seen) => {
      const first = seen[0];
      const last = seen[seen.length - 1];
      return new Set(
        seen.filter(
          (w) => w > Math.min(first, last) && w < Math.max(first, last)
        )
      ).size;
    };

    // View is narrower than On the Board, and Sound, with its row of
    // buttons, the widest
    const narrowing = await widths("View");
    expect(narrowing[narrowing.length - 1]).toBeLessThan(narrowing[0]);
    expect(between(narrowing)).toBeGreaterThan(3);

    const widening = await widths("Sound");
    expect(widening[widening.length - 1]).toBeGreaterThan(widening[0]);
    expect(between(widening)).toBeGreaterThan(3);
  });

  test("rows of buttons fit the menu", async ({ page }) => {
    await openMenu(page);
    const seen = [];
    // On the Board starts open; opening another closes it
    for (const [title, id] of [
      ["On the Board", "board/onBoard"],
      ["Sound", "board/sound"],
    ]) {
      if (title !== "On the Board") {
        await header(page, title).click();
      }
      await expect(
        section(page, id).locator(".setting-buttons").first()
      ).toBeVisible();
      // After the menu's width has eased to the open section's
      await page.waitForTimeout(600);
      for (const fit of await buttonRowsFit(page.locator(".q-menu"))) {
        seen.push(fit.id);
        expect(fit, fit.id).toEqual({
          id: fit.id,
          overflows: false,
          wraps: false,
          cut: [],
        });
      }
    }
    expect(seen).toEqual(
      expect.arrayContaining(["ui:highlightSquares", "ui:sound"])
    );
  });

  test("the theme selector spans the menu from edge to edge", async ({
    page,
  }) => {
    await openMenu(page);
    const edges = await page.locator(".q-menu").evaluate((menu) => {
      const list = menu.querySelector(".board-menu").getBoundingClientRect();
      const field = menu
        .querySelector('[data-setting="ui:themeID"] .q-field__control')
        .getBoundingClientRect();
      return [field.left - list.left, list.right - field.right];
    });
    expect(edges[0]).toBeCloseTo(0, 0);
    expect(edges[1]).toBeCloseTo(0, 0);
  });

  test("open sections persist", async ({ page }) => {
    await openMenu(page);
    await header(page, "View").click();
    await expect(
      page.locator('.q-menu [data-setting="ui:animateBoard"]')
    ).toBeVisible();
    await openURL(page, "/");
    await openMenu(page);
    await expect(
      page.locator('.q-menu [data-setting="ui:animateBoard"]')
    ).toBeVisible();
    expect((await getUI(page, "boardMenuSections")).view).toBe(true);
  });

  test("3D camera rows are disabled without 3D", async ({ page }) => {
    await setUI(page, {
      boardMenuSections: { ...DEFAULT_SECTIONS, view: true },
    });
    await openMenu(page);
    const perspective = page.locator('.q-menu [data-setting="ui:perspective"]');
    await expect(
      page.locator('.q-menu [data-setting="ui:board3D"]')
    ).toBeVisible();
    const slider = perspective.locator('[role="slider"]').first();
    await expect(perspective).toBeVisible();
    await expect(slider).toHaveAttribute("aria-disabled", "true");
    await toggle(page, "ui:board3D").click();
    await expect(slider).not.toHaveAttribute("aria-disabled", "true");
  });

  test("All settings opens the Board category", async ({ page }) => {
    await openMenu(page);
    await page.locator(".q-menu").getByText("All Settings").click();
    await expect(page.locator(".settings-dialog")).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/settings/board");
  });

  test("embed hides disabled options and their children", async ({ page }) => {
    // A page embedding the app, the way the parent site would
    const host = await page.context().newPage();
    await host.route("**/embed-host", (route) =>
      route.fulfill({
        contentType: "text/html",
        body:
          '<iframe id="embed" style="width:900px;height:700px" ' +
          `src="/${compress('[Size "5"]\n\n1. a1 e5')}` +
          '&axisLabels=false&showBoardPrefsBtn=true"></iframe>',
      })
    );
    await host.goto("/embed-host");
    const frame = host.frameLocator("#embed");
    await openMenu(frame);
    await header(frame, "Around the Board").click();
    await expect(
      frame.locator('.q-menu [data-setting="ui:turnIndicator"]')
    ).toBeVisible();
    await expect(frame.getByText("Axis Labels")).toHaveCount(0);
    await expect(frame.getByText("Small Axis Labels")).toHaveCount(0);
    // Right-clicking the settings button doesn't open Settings in an embed
    await frame.locator("header").click({ position: { x: 5, y: 5 } });
    await frame
      .locator(".board-toggles .board-prefs-btn")
      .click({ button: "right" });
    await expect(frame.locator(".settings-dialog")).toHaveCount(0);
    await expect(
      frame.locator(
        '.q-menu [data-setting="ui:axisLabels"], .q-menu [data-setting="ui:axisLabelsSmall"]'
      )
    ).toHaveCount(0);
    await host.close();
  });
});

test.describe("embed", () => {
  test("has no entry points to the Settings dialog", async ({ page }) => {
    const host = await page.context().newPage();
    await host.route("**/embed-host", (route) =>
      route.fulfill({
        contentType: "text/html",
        body:
          '<iframe id="embed" style="width:900px;height:700px" ' +
          `src="/${compress('[Size "5"]\n\n1. a1 {A note} e5')}` +
          '&showBoardPrefsBtn=true"></iframe>',
      })
    );
    await host.goto("/embed-host");
    const frame = host.frameLocator("#embed");

    await frame.locator(".board-toggles .board-prefs-btn").click();
    await expect(
      frame.locator(".q-menu .settings-section").first()
    ).toBeVisible();
    await expect(frame.getByText("All Settings")).toHaveCount(0);
    await frame.locator("header").click({ position: { x: 5, y: 5 } });
    await expect(frame.locator(".q-menu")).toHaveCount(0);

    await host.close();
  });
});

test.describe("gear panels", () => {
  // The Engines tab's gear panel, and Saved Results' own, in the Notes tab
  const enginesPanel = (page) => page.locator('div[style*="max-height: 50vh"]');
  const savedPanel = (page) => page.locator(".saved-results");
  const showTab = (page, tab) =>
    page.evaluate(async (tab) => {
      await window.app.$store.dispatch("ui/SET_UI", ["textTab", tab]);
    }, tab);
  const openEnginesGear = async (page) => {
    await showTab(page, "engines");
    await page
      .locator('div.row.bg-ui[style*="height: 34px"]')
      .locator("button:has(i.mdi-cog)")
      .click();
  };
  const openSavedGear = async (page) => {
    await showTab(page, "notes");
    await savedPanel(page).locator("button:has(i.mdi-cog)").first().click();
  };

  test.beforeEach(async ({ page }) => {
    await openApp(page);
    await page.evaluate(async () => {
      const store = window.app.$store;
      await store.dispatch("game/ADD_GAME", {
        ptn: '[Size "5"]\n\n1. a1 e5\n',
        name: "Gears",
      });
      await store.dispatch("ui/SET_UI", ["showText", true]);
      await store.dispatch("analysis/SET", ["showContinuation", true]);
    });
  });

  test("engine and saved results gears share the suggestion rows", async ({
    page,
  }) => {
    const panels = [
      [openEnginesGear, enginesPanel],
      [openSavedGear, savedPanel],
    ];
    for (const [open, panel] of panels) {
      await open(page);
      const p = panel(page);
      await expect(
        row(p, "analysis:showContinuation").getByText("Show Continuation")
      ).toBeVisible();
      await expect(
        row(p, "analysis:showFullPVs").getByText("Show Full Suggestion")
      ).toBeVisible();
      // The child sits under its parent
      const boxes = await Promise.all(
        ["analysis:showContinuation", "analysis:showFullPVs"].map((id) =>
          row(p, id).boundingBox()
        )
      );
      expect(boxes[1].y).toBeGreaterThan(boxes[0].y);
    }

    // Toggling it in the Saved Results gear shows in the Engines gear
    await toggle(savedPanel(page), "analysis:showContinuation").click();
    await expect(
      toggle(savedPanel(page), "analysis:showFullPVs")
    ).toHaveAttribute("aria-disabled", "true");
    await showTab(page, "engines");
    await expect(
      toggle(enginesPanel(page), "analysis:showContinuation")
    ).toHaveAttribute("aria-checked", "false");
    await expect(
      toggle(enginesPanel(page), "analysis:showFullPVs")
    ).toHaveAttribute("aria-disabled", "true");
  });

  test("right-clicking a settings button opens its Settings section", async ({
    page,
  }) => {
    await showTab(page, "notes");
    await savedPanel(page)
      .locator("button:has(i.mdi-cog)")
      .first()
      .click({ button: "right" });
    await expect(page.locator(".settings-dialog")).toBeVisible();
    await expect
      .poll(() => new URL(page.url()).pathname)
      .toBe("/settings/analysis/saving");
    await page.evaluate(async () => {
      await window.app.$router.push("/");
    });
    await expect(page.locator(".settings-dialog")).toHaveCount(0);

    await page
      .locator(".board-toggles .board-prefs-btn")
      .click({ button: "right" });
    await expect
      .poll(() => new URL(page.url()).pathname)
      .toBe("/settings/board");
    // The board menu itself doesn't open
    await expect(page.locator(".q-menu .settings-section")).toHaveCount(0);
  });

  test("gears have no All Settings link", async ({ page }) => {
    await openEnginesGear(page);
    await expect(enginesPanel(page).getByText("All Settings")).toHaveCount(0);
    await openSavedGear(page);
    await expect(savedPanel(page).getByText("All Settings")).toHaveCount(0);
  });
});
