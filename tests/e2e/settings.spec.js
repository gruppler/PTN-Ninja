// @ts-check
const { compressToEncodedURIComponent: compress } = require("lz-string");
const { test: base, expect, openApp } = require("./helpers");

/** In the page: have no WebGL, so that no 3D scene is made */
function noWebGL() {
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    return /webgl/.test(type) ? null : getContext.call(this, type, ...rest);
  };
}

// The settings depend on the view chosen, not on its scene, which these tests
// do without: the 2.5D board shows in its place. WebGL is software here, and
// making a scene holds the page for seconds; leaving 3D while one is being made
// and coming back, as tests that share the page do, held it for half a minute.
//
// An init script can't be taken back, so it's given to the page as a fixture of
// the worker: other specs, without it, are run by other workers, on their own
// pages.
const test = base.extend({
  sharedPage: [
    async ({ sharedPage }, use) => {
      await sharedPage.addInitScript(noWebGL);
      await sharedPage.evaluate(noWebGL);
      await use(sharedPage);
    },
    { scope: "worker" },
  ],
});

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

  // A backup carries a person's preferences (sync "always") and leaves a
  // device's own (the "board3D" group) where it has set them: which view it
  // draws. Its zoom and view angles are the device's alone, and a backup
  // leaves them out ("never")
  test("which 3D settings a backup carries", async ({ page }) => {
    const groups = await page.evaluate(() => {
      const { SETTINGS, UNLISTED } = window.app.$settingsRegistry;
      const syncOf = (id) => {
        const entry = SETTINGS.find((entry) => entry.id === id);
        return entry ? entry.sync : UNLISTED[id];
      };
      return Object.fromEntries(
        [
          "ui:board3D",
          "ui:board25D",
          "ui:board3DZoom",
          "ui:boardRotation",
          "ui:board3DTurntable",
          "ui:board3DRotation",
          "ui:perspective",
          "ui:board3DBuried",
          "ui:board3DFadeBuriedOpacity",
          "ui:board3DMaterials",
          "ui:board3DMyMaterials",
          "ui:board3DStacking",
          "ui:board3DQuality",
          "ui:board3DAutoQuality",
        ].map((id) => [id, syncOf(id)])
      );
    });
    expect(groups).toEqual({
      "ui:board3D": "board3D",
      "ui:board25D": "board3D",
      "ui:board3DZoom": "never",
      "ui:boardRotation": "never",
      "ui:board3DTurntable": "never",
      "ui:board3DRotation": "always",
      "ui:perspective": "always",
      "ui:board3DBuried": "always",
      "ui:board3DFadeBuriedOpacity": "always",
      "ui:board3DMaterials": "always",
      "ui:board3DMyMaterials": "always",
      "ui:board3DStacking": "always",
      // What each device draws smoothly is its own
      "ui:board3DQuality": "never",
      "ui:board3DAutoQuality": "never",
    });
  });

  test("the 3D section holds the 3D settings", async ({ page }) => {
    const result = await page.evaluate(() => {
      const { SETTINGS, byId, disabledHintOf } = window.app.$settingsRegistry;
      const view = (board3D, board25D) => ({ ui: { board3D, board25D } });
      const zoom = byId("ui:board3DZoom");
      const rotation = byId("ui:board3DRotation");
      return {
        rotation: rotation && {
          options: rotation.options.map(({ value }) => value),
          default: window.app.$store.state.ui.defaults.board3DRotation,
          in2D: rotation.disabledWhen(view(false, false)),
          in25D: rotation.disabledWhen(view(true, true)),
          in3D: rotation.disabledWhen(view(true, false)),
        },
        ids: SETTINGS.filter(
          (e) => e.category === "board" && e.section === "scene3d"
        ).map(({ id }) => id),
        inView: SETTINGS.filter(
          (e) => e.category === "board" && e.section === "view"
        ).map(({ id }) => id),
        in2D: zoom.disabledWhen(view(false, false)),
        in25D: zoom.disabledWhen(view(true, true)),
        in3D: zoom.disabledWhen(view(true, false)),
        // (a piece's border is its material's now: no setting, and nothing
        // stored)
        borders: {
          entry: Boolean(byId("ui:board3DPieceBorders")),
          stored: "board3DPieceBorders" in window.app.$store.state.ui.defaults,
        },
        buried: byId("ui:board3DBuried") && {
          label: byId("ui:board3DBuried").label,
          control: byId("ui:board3DBuried").control,
          options: byId("ui:board3DBuried").options,
          default: window.app.$store.state.ui.defaults.board3DBuried,
          in2D: byId("ui:board3DBuried").disabledWhen(view(false, false)),
          in25D: byId("ui:board3DBuried").disabledWhen(view(true, true)),
          in3D: byId("ui:board3DBuried").disabledWhen(view(true, false)),
          sync: byId("ui:board3DBuried").sync,
          hint: byId("ui:board3DBuried").disabledHint,
          stored: "board3DFadeBuried" in window.app.$store.state.ui.defaults,
        },
        opacity: byId("ui:board3DFadeBuriedOpacity") && {
          label: byId("ui:board3DFadeBuriedOpacity").label,
          control: byId("ui:board3DFadeBuriedOpacity").control,
          range: ["min", "max", "step"].map(
            (key) => byId("ui:board3DFadeBuriedOpacity")[key]
          ),
          default: window.app.$store.state.ui.defaults.board3DFadeBuriedOpacity,
          // In each view, with each choice of Buried Pieces
          disabled: [
            view(false, false),
            view(true, true),
            view(true, false),
          ].map((state) =>
            ["fade", "mini", "full"].map((board3DBuried) =>
              byId("ui:board3DFadeBuriedOpacity").disabledWhen({
                ui: { ...state.ui, board3DBuried },
              })
            )
          ),
          hints: [view(false, false), view(true, false)].map((state) =>
            disabledHintOf(
              { ui: { ...state.ui, board3DBuried: "mini" } },
              byId("ui:board3DFadeBuriedOpacity")
            )
          ),
          sync: byId("ui:board3DFadeBuriedOpacity").sync,
          hotkey: byId("ui:board3DFadeBuriedOpacity").hotkey,
        },
        stacking: byId("ui:board3DStacking") && {
          label: byId("ui:board3DStacking").label,
          control: byId("ui:board3DStacking").control,
          range: ["min", "max", "step"].map(
            (key) => byId("ui:board3DStacking")[key]
          ),
          keywords: byId("ui:board3DStacking").keywords,
          default: window.app.$store.state.ui.defaults.board3DStacking,
          disabled: [
            view(false, false),
            view(true, true),
            view(true, false),
          ].map((state) => byId("ui:board3DStacking").disabledWhen(state)),
          hint: byId("ui:board3DStacking").disabledHint,
          sync: byId("ui:board3DStacking").sync,
        },
        quality: byId("ui:board3DQuality") && {
          label: byId("ui:board3DQuality").label,
          control: byId("ui:board3DQuality").control,
          options: byId("ui:board3DQuality").options,
          default: window.app.$store.state.ui.defaults.board3DQuality,
          remembered: window.app.$store.state.ui.defaults.board3DAutoQuality,
          disabled: [
            view(false, false),
            view(true, true),
            view(true, false),
          ].map((state) => byId("ui:board3DQuality").disabledWhen(state)),
          hint: byId("ui:board3DQuality").disabledHint,
        },
        // No row takes Board View's state: only the opacity of the faded
        // pieces is another's child, Buried Pieces', and the switch for
        // your materials over the theme's, Materials'
        children: SETTINGS.filter(
          (e) => e.section === "scene3d" && e.dependsOn
        ).map(({ id }) => id),
        camera: [view(false, false), view(true, true), view(true, false)].map(
          (state) => byId("ui:perspective").disabledWhen(state)
        ),
        // Why Perspective is disabled: in 2D only, and never at 0 (it's
        // orthographic then)
        cameraHints: [
          view(false, false),
          { ui: { board3D: true, board25D: true, perspective: 0 } },
        ].map((state) =>
          byId("ui:perspective").disabledWhen(state)
            ? disabledHintOf(state, byId("ui:perspective"))
            : null
        ),
        perspectiveRange: ["min", "max", "step"].map(
          (key) => byId("ui:perspective")[key]
        ),
        orthographic: Boolean(byId("ui:orthographic")),
        interfaceOnTop: Boolean(byId("ui:board3DInterfaceOnTop")),
        stored: "board3DInterfaceOnTop" in window.app.$store.state.ui.defaults,
      };
    });
    expect(result.ids).toEqual([
      "ui:board3D",
      "ui:board3DRotation",
      "ui:board3DGrabFarSide",
      "ui:board3DZoom",
      "ui:perspective",
      "ui:board3DBuried",
      "ui:board3DFadeBuriedOpacity",
      "ui:board3DMaterials",
      "ui:board3DMyMaterials",
      "ui:board3DStacking",
      "ui:board3DSpotlight",
      "ui:board3DQuality",
    ]);
    expect(result.inView).toEqual([
      "ui:animateBoard",
      "ui:animationSpeed",
      "ui:verticalLayout",
      "ui:verticalLayoutAuto",
      "ui:verticalLayoutStyle",
    ]);
    expect(result.children).toEqual([
      "ui:board3DFadeBuriedOpacity",
      "ui:board3DMyMaterials",
    ]);
    // Quality: Auto, Low, Medium or High, Auto by default, in 3D only
    expect(result.quality).toEqual({
      label: "Quality",
      control: "select",
      options: [
        { label: "Auto", value: "auto" },
        { label: "Low", value: "low" },
        { label: "Medium", value: "medium" },
        { label: "High", value: "high" },
      ],
      default: "auto",
      remembered: null,
      disabled: [true, true, false],
      hint: "settings.requires3D",
    });
    // Perspective: disabled in 2D, enabled in 2.5D and 3D; 0 is
    // orthographic, and there's no switch of its own
    expect(result.camera).toEqual([true, false, false]);
    expect(result.cameraHints).toEqual(["settings.requiresTiltedView", null]);
    expect(result.perspectiveRange).toEqual([0, 10, 1]);
    expect(result.orthographic).toBe(false);
    expect(result.in2D).toBe(true);
    expect(result.in25D).toBe(true);
    expect(result.in3D).toBe(false);
    expect(result.rotation).toEqual({
      options: ["tilt", "turntable"],
      default: "turntable",
      in2D: true,
      in25D: true,
      in3D: false,
    });
    expect(result.borders).toEqual({ entry: false, stored: false });
    // Faded by default, for 2.5D and 3D alike; the old toggle is gone
    expect(result.buried).toEqual({
      label: "Buried Pieces",
      control: "select",
      options: [
        { label: "Fade", value: "fade" },
        { label: "Mini", value: "mini" },
        { label: "Full Size", value: "full" },
      ],
      default: "fade",
      in2D: true,
      in25D: false,
      in3D: false,
      sync: "always",
      hint: "settings.requiresTiltedView",
      stored: false,
    });
    // How much of a faded piece shows: 0.6 by default,
    // only for faded pieces, in 2.5D and 3D
    expect(result.opacity).toEqual({
      label: "Buried Piece Opacity",
      control: "slider",
      range: [0.05, 0.95, 0.05],
      default: 0.6,
      disabled: [
        [true, true, true],
        [false, true, true],
        [false, true, true],
      ],
      hints: ["settings.requiresTiltedView", null],
      sync: "always",
      hotkey: undefined,
    });
    // Pieces askew on their stacks: half by default, in 3D only
    expect(result.stacking).toEqual({
      label: "Disorder",
      control: "slider",
      range: [0, 1, 0.1],
      keywords: [
        "askew",
        "chaos",
        "disorder",
        "hand-placed",
        "jitter",
        "messy",
        "stacking",
      ],
      default: 0.5,
      disabled: [true, true, false],
      hint: "settings.requires3D",
      sync: "always",
    });
    // The pieces are always in front of the interface
    expect(result.interfaceOnTop).toBe(false);
    expect(result.stored).toBe(false);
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
  // (its opening transition over: a row measured while the dialog scales
  // in is smaller, and higher or lower, than where it comes to rest. With
  // the 3D view on, the scene's first compile under software rendering can
  // hold the page, and the transition with it, for many seconds)
  await expect(page.locator('.q-dialog [class*="-enter-active"]')).toHaveCount(
    0,
    { timeout: 60000 }
  );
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

  test("buried piece opacity sits under Buried Pieces, for Fade only", async ({
    page,
  }) => {
    await setUI(page, {
      board3D: true,
      board25D: true,
      board3DBuried: "fade",
      board3DFadeBuriedOpacity: 0.6,
    });
    await openSettings(page, "/settings/board/scene3d");
    const opacity = row(page, "ui:board3DFadeBuriedOpacity");
    const slider = opacity.locator('[role="slider"]');
    await expect(opacity).toContainText(/buried piece opacity/i);
    await expect(slider).not.toHaveAttribute("aria-disabled", "true");
    // Under its parent, indented
    const [parentBox, box] = await Promise.all([
      row(page, "ui:board3DBuried").boundingBox(),
      opacity.boundingBox(),
    ]);
    expect(box.y).toBeGreaterThan(parentBox.y);
    const indent = (id) =>
      row(page, id).evaluate((el) =>
        parseFloat(getComputedStyle(el).paddingLeft)
      );
    expect(await indent("ui:board3DFadeBuriedOpacity")).toBeGreaterThan(
      await indent("ui:board3DBuried")
    );
    // The slider writes through the store: near its right end, near the most
    const track = await slider.boundingBox();
    await slider.click({
      position: { x: track.width - 2, y: track.height / 2 },
    });
    await expect
      .poll(() => getUI(page, "board3DFadeBuriedOpacity"))
      .toBeGreaterThan(0.8);
    const chosen = await getUI(page, "board3DFadeBuriedOpacity");

    // Buried Pieces offers its three choices; the slider is for Fade alone
    const choose = async (label) => {
      const buttons = buttonsOf(row(page, "ui:board3DBuried"));
      await expect(buttons).toHaveText(["Fade", "Mini", "Full Size"]);
      await buttons.filter({ hasText: new RegExp(`^${label}$`) }).click();
      await expect(
        buttons.filter({ hasText: new RegExp(`^${label}$`) })
      ).toHaveAttribute("aria-pressed", "true");
    };
    await choose("Mini");
    await expect.poll(() => getUI(page, "board3DBuried")).toBe("mini");
    await expect(slider).toHaveAttribute("aria-disabled", "true");
    await choose("Full Size");
    await expect.poll(() => getUI(page, "board3DBuried")).toBe("full");
    await expect(slider).toHaveAttribute("aria-disabled", "true");
    await choose("Fade");
    await expect.poll(() => getUI(page, "board3DBuried")).toBe("fade");
    await expect(slider).not.toHaveAttribute("aria-disabled", "true");

    // Disabled in 2D, saying why
    await setUI(page, { board3D: false, board25D: false });
    await expect(slider).toHaveAttribute("aria-disabled", "true");
    await expect(opacity).toContainText(/requires the 2\.5D or 3D view/i);

    // Kept across a reload
    await openURL(page, "/");
    expect(await getUI(page, "board3DFadeBuriedOpacity")).toBe(chosen);
    await setUI(page, { board3DFadeBuriedOpacity: 0.6 });
  });

  test("a select with three or fewer options is a row of buttons", async ({
    page,
  }) => {
    // Every such row, where Settings shows it
    const entries = await selectEntries(page);
    const short = entries.filter((e) => e.count <= 3 && !e.dropdown);
    expect(short.map((e) => e.id)).toEqual(
      expect.arrayContaining(["ui:board3D", "ui:board3DBuried", "ui:sound"])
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

    await setUI(page, { board3D: true, board25D: true, board3DBuried: "fade" });
    await openSettings(page, "/settings/board/scene3d");
    const buried = row(page, "ui:board3DBuried");
    const buttons = buttonsOf(buried);
    await expect(buried).toContainText("Buried Pieces");
    await expect(buttons).toHaveText(["Fade", "Mini", "Full Size"]);
    await expect(buttons.nth(0)).toHaveAttribute("aria-pressed", "true");

    // Clicking a button stores its value
    await buttons.nth(1).click();
    await expect.poll(() => getUI(page, "board3DBuried")).toBe("mini");
    await expect(buttons.nth(1)).toHaveAttribute("aria-pressed", "true");
    await expect(buttons.nth(0)).toHaveAttribute("aria-pressed", "false");

    // The keyboard: arrows move between the buttons, Space and Enter choose
    await buttons.nth(1).focus();
    await page.keyboard.press("ArrowRight");
    await expect(buttons.nth(2)).toBeFocused();
    await page.keyboard.press("Space");
    await expect.poll(() => getUI(page, "board3DBuried")).toBe("full");
    await page.keyboard.press("ArrowRight");
    await expect(buttons.nth(0)).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(buttons.nth(2)).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(buttons.nth(1)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(() => getUI(page, "board3DBuried")).toBe("mini");
    // Focus is visible
    await expect(buttons.nth(1)).toBeFocused();
    expect(
      await buttons.nth(1).evaluate((el) => getComputedStyle(el).outlineStyle)
    ).toBe("solid");

    // Board View keeps its hotkey hint
    await expect(row(page, "ui:board3D").locator(".setting-hotkey")).toHaveText(
      "D"
    );
    await setUI(page, { board3D: false, board25D: false });
    await setUI(page, { board3DBuried: "fade" });
  });

  test("a select with more than three options keeps its menu", async ({
    page,
  }) => {
    await openSettings(page, "/settings/board/scene3d");
    // A row like Buried Pieces with a fourth option, made in the page
    const controls = await page.evaluate(async () => {
      const app = window.app;
      const SettingRow = app.constructor.component("setting-row");
      const entry = app.$settingsRegistry.byId("ui:board3DBuried");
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
        four: make([...entry.options, { label: "Off", value: "off" }]),
        three: make(entry.options),
      };
    });
    expect(controls.four).toEqual({ select: 1, buttons: 0 });
    expect(controls.three).toEqual({ select: 0, buttons: 3 });
  });

  test("a disabled row of buttons says why", async ({ page }) => {
    await setUI(page, { board3D: false, board25D: false });
    await openSettings(page, "/settings/board/scene3d");
    for (const [id, why] of [
      ["ui:board3DBuried", /requires the 2\.5D or 3D view/i],
      ["ui:board3DRotation", /requires the 3D view/i],
    ]) {
      const buttons = buttonsOf(row(page, id));
      await expect(buttons.first()).toBeVisible();
      const count = await buttons.count();
      for (let i = 0; i < count; i++) {
        await expect(buttons.nth(i)).toBeDisabled();
      }
      await expect(row(page, id)).toContainText(why);
      // The row fades once: its buttons are as faint as its label
      const faded = await row(page, id).evaluate((el) => {
        const opacity = (node) => {
          let value = 1;
          for (; node; node = node.parentElement) {
            value *= parseFloat(getComputedStyle(node).opacity);
          }
          return value;
        };
        return {
          label: opacity(el.querySelector(".q-item__label")),
          button: opacity(el.querySelector(".setting-buttons button")),
        };
      });
      expect(faded.label).toBeLessThan(1);
      expect(faded.button).toBeCloseTo(faded.label, 3);
    }
    // And enabled again in 3D, the hint gone
    await setUI(page, { board3D: true });
    const buttons = buttonsOf(row(page, "ui:board3DRotation"));
    await expect(buttons.first()).toBeEnabled();
    await expect(row(page, "ui:board3DRotation")).not.toContainText(
      /requires the 3D view/i
    );
    await setUI(page, { board3D: false });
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

  // Craig, 2026-12-09: the 2D board's vertical layout is Compact (as it
  // was, the default) or Full (laid out as the 3D board's). The row sits
  // right under Vertical Layout and Auto Layout, two buttons; it follows
  // Vertical Layout, and the tilted views, laid out one way only, lock it
  // on Full and say so, whatever is stored.
  test("Vertical Layout Style is a row of two buttons under Auto Layout", async ({
    page,
  }) => {
    await setUI(page, {
      board3D: false,
      board25D: false,
      unplayedPieces: true,
      verticalLayout: true,
      verticalLayoutStyle: "compact",
    });
    try {
      await openSettings(page, "/settings/board/view");
      const style = row(page, "ui:verticalLayoutStyle");
      const buttons = buttonsOf(style);
      await expect(style).toContainText("Vertical Layout Style");
      await expect(buttons).toHaveText(["Compact", "Full"]);
      await expect(style.locator(".q-select")).toHaveCount(0);
      // Straight after Vertical Layout and Auto Layout
      const order = await page
        .locator(".settings-dialog [data-setting]")
        .evaluateAll((rows) => rows.map((el) => el.dataset.setting));
      const at = order.indexOf("ui:verticalLayout");
      expect(order.slice(at, at + 3)).toEqual([
        "ui:verticalLayout",
        "ui:verticalLayoutAuto",
        "ui:verticalLayoutStyle",
      ]);
      // Compact unless chosen; a button stores its value
      await expect(buttons.nth(0)).toHaveAttribute("aria-pressed", "true");
      await expect(buttons.nth(0)).toBeEnabled();
      await buttons.nth(1).click();
      await expect.poll(() => getUI(page, "verticalLayoutStyle")).toBe("full");
      await expect(buttons.nth(1)).toHaveAttribute("aria-pressed", "true");
      await buttons.nth(0).click();
      await expect
        .poll(() => getUI(page, "verticalLayoutStyle"))
        .toBe("compact");
      // In the tilted views: disabled, on Full, with the reason; what is
      // stored stays
      for (const [flags, why] of [
        [{ board25D: false, board3D: true }, /always full in the 3D view/i],
        [{ board25D: true, board3D: true }, /always full in the 2\.5D view/i],
      ]) {
        await setUI(page, flags);
        await expect(buttons.nth(0)).toBeDisabled();
        await expect(buttons.nth(1)).toBeDisabled();
        await expect(buttons.nth(1)).toHaveAttribute("aria-pressed", "true");
        await expect(buttons.nth(0)).toHaveAttribute("aria-pressed", "false");
        await expect(style).toContainText(why);
        expect(await getUI(page, "verticalLayoutStyle")).toBe("compact");
      }
      await setUI(page, { board3D: false, board25D: false });
      await expect(buttons.nth(0)).toBeEnabled();
      await expect(buttons.nth(0)).toHaveAttribute("aria-pressed", "true");
      await expect(style).not.toContainText(/always full/i);
      // With Vertical Layout off, or locked: disabled with it
      await setUI(page, { verticalLayout: false });
      await expect(buttons.nth(0)).toBeDisabled();
      await setUI(page, { verticalLayout: true });
      await expect(buttons.nth(0)).toBeEnabled();
      await setUI(page, { unplayedPieces: false });
      await expect(buttons.nth(0)).toBeDisabled();
    } finally {
      await setUI(page, {
        board3D: false,
        board25D: false,
        unplayedPieces: true,
        verticalLayout: true,
        verticalLayoutStyle: "compact",
      });
    }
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

  test("the Contents button hides the categories and shows them again", async ({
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
      expect(await settingIds(page)).toEqual([
        "ui:sound",
        "ui:soundVolume",
        "ui:soundNavigation",
      ]);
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

    // A piece's border is its material's: no Piece Borders to find, and
    // its words find Materials, where it is set
    test("Piece Borders is not offered; a border finds Materials", async ({
      page,
    }) => {
      await openSettings(page, "/settings/board");
      for (const words of ["piece borders", "border", "edge"]) {
        await search(page).fill(words);
        await expect(
          page.locator(
            '.settings-results [data-setting="ui:board3DMaterials"]'
          ),
          words
        ).toBeVisible();
        await expect(
          page.locator('[data-setting="ui:board3DPieceBorders"]'),
          words
        ).toHaveCount(0);
      }
      await expect(page.locator(".settings-dialog")).not.toContainText(
        "Piece Borders"
      );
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

    // (iOS has no vibration in any browser)
    test("haptic feedback is offered only where the device can vibrate", async ({
      page,
    }) => {
      const haptic = row(page, "ui:hapticNavControls");
      const open = async () => {
        await openSettings(page, "/settings/navigation");
        await expect(row(page, "ui:showPlayButton")).toBeVisible();
      };
      const close = async () => {
        await page.evaluate(async () => {
          await window.app.$router.push("/").catch(() => {});
        });
        await expect(page.locator(".settings-dialog")).toHaveCount(0);
      };
      const setVibrate = (supported) =>
        page.evaluate((supported) => {
          Object.defineProperty(navigator, "vibrate", {
            value: supported ? () => true : undefined,
            configurable: true,
          });
        }, supported);
      try {
        await setVibrate(true);
        await open();
        await expect(haptic).toBeVisible();
        await close();

        await setVibrate(false);
        await open();
        await expect(haptic).toHaveCount(0);
        await search(page).fill("haptic");
        await expect(page.locator(".settings-dialog")).toContainText(
          'No settings match "haptic"'
        );
      } finally {
        // (the browser's own again)
        await page.evaluate(() => delete navigator.vibrate);
      }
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
 * six collapsible sections.
 */
test.describe("board menu", () => {
  const DEFAULT_SECTIONS = {
    onBoard: true,
    aroundBoard: false,
    analysis: false,
    view: false,
    scene3d: false,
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

  test("a clicked button leaves the hotkeys working, a focused one doesn't", async ({
    page,
  }) => {
    await page.evaluate(() =>
      window.app.$store.dispatch("game/ADD_GAME", {
        ptn: '[Size "5"]\n\n1. a1 e5 2. b1 d5 3. c1',
        name: "Hotkeys",
      })
    );
    const ply = () =>
      page.evaluate(() => {
        const { position } = window.app.$store.state.game;
        return `${position.plyID}:${position.plyIsDone}`;
      });
    await page.evaluate(() =>
      window.app.$store.dispatch("game/GO_TO_PLY", {
        plyID: 0,
        isDone: false,
      })
    );
    await setUI(page, {
      boardMenuSections: { ...DEFAULT_SECTIONS, scene3d: true },
    });
    await openMenu(page);
    const view = page.locator('.q-menu [data-setting="ui:board3D"]');
    try {
      // Clicked: the arrow steps through the game
      await buttonsOf(view)
        .filter({ hasText: /^2\.5D$/ })
        .click();
      await expect.poll(() => getUI(page, "board25D")).toBe(true);
      const before = await ply();
      await page.keyboard.press("ArrowRight");
      await expect.poll(ply).not.toBe(before);
      // Focused from the keyboard: the arrow moves along the row instead
      const after = await ply();
      await buttonsOf(view).filter({ hasText: /^2D$/ }).focus();
      await page.keyboard.press("ArrowRight");
      await expect(
        buttonsOf(view).filter({ hasText: /^2\.5D$/ })
      ).toBeFocused();
      expect(await ply()).toBe(after);
    } finally {
      await page.locator(".board-toggles .board-prefs-btn").click();
      await setUI(page, { board3D: false, board25D: false });
    }
  });

  test("board menu has theme then six sections", async ({ page }) => {
    await openMenu(page);
    const menu = page.locator(".q-menu");
    await expect(menu.locator(".q-select").first()).toBeVisible();
    await expect(menu.locator(".settings-section-header")).toHaveText([
      /On the Board/i,
      /Around the Board/i,
      /Analysis/i,
      /View/i,
      /3D/i,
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

  test("a slider at its end doesn't make the menu scroll sideways", async ({
    page,
  }) => {
    await openMenu(page);
    await header(page, "Sound").click();
    const slider = page.locator(
      '.q-menu [data-setting="ui:soundVolume"] .q-slider'
    );
    await expect(slider).toBeVisible();
    try {
      await setUI(page, { soundVolume: 100 });
      await expect(slider.locator(".q-slider__text")).toHaveText("100");
      // Once the thumb has got there
      await expect
        .poll(() =>
          slider.evaluate((el) => {
            const thumb = el.querySelector(".q-slider__thumb");
            const { left, width } = thumb.getBoundingClientRect();
            return Math.abs(
              left + width / 2 - el.getBoundingClientRect().right
            );
          })
        )
        .toBeLessThan(0.5);
      expect(
        await page
          .locator(".q-menu")
          .evaluate((menu) => menu.scrollWidth - menu.clientWidth)
      ).toBe(0);
      // The bubble itself is inside the row, so none of it is cut off
      expect(
        await slider.evaluate(
          (el) =>
            el.closest(".q-item").getBoundingClientRect().right -
            el
              .querySelector(".q-slider__text-container")
              .getBoundingClientRect().right
        )
      ).toBeGreaterThanOrEqual(0);
    } finally {
      await setUI(page, { soundVolume: 80 });
    }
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

  test("tilt camera rows are disabled in 2D", async ({ page }) => {
    await setUI(page, {
      boardMenuSections: { ...DEFAULT_SECTIONS, scene3d: true },
    });
    await openMenu(page);
    const perspective = page.locator('.q-menu [data-setting="ui:perspective"]');
    await expect(
      page.locator('.q-menu [data-setting="ui:board3D"]')
    ).toBeVisible();
    const slider = perspective.locator('[role="slider"]').first();
    await expect(perspective).toBeVisible();
    await expect(slider).toHaveAttribute("aria-disabled", "true");
    await buttonsOf(page.locator('.q-menu [data-setting="ui:board3D"]'))
      .filter({ hasText: /^2\.5D$/ })
      .click();
    await expect(slider).not.toHaveAttribute("aria-disabled", "true");
    await setUI(page, { board3D: false, board25D: false });
  });

  test("rows of buttons fit the menu", async ({ page }) => {
    await setUI(page, { board3D: true, board25D: false });
    await openMenu(page);
    const seen = [];
    // 3D and Sound are the sections with rows of buttons; opening one
    // closes the one open
    for (const [title, id] of [
      ["3D", "board/scene3d"],
      ["Sound", "board/sound"],
    ]) {
      await header(page, title).click();
      await expect(
        section(page, id).locator(".setting-buttons").first()
      ).toBeVisible();
      // Once the menu's width has eased to the open section's: the same,
      // to the subpixel, 100ms or more apart
      let width = null;
      await expect
        .poll(
          async () => {
            const was = width;
            width = await page
              .locator(".q-menu")
              .evaluate((el) => el.getBoundingClientRect().width);
            return width === was;
          },
          { intervals: [100] }
        )
        .toBe(true);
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
      expect.arrayContaining([
        "ui:board3D",
        "ui:board3DRotation",
        "ui:board3DBuried",
        "ui:sound",
      ])
    );
    await setUI(page, { board3D: false });
  });

  // The board menu's View section has Vertical Layout Style right under
  // Vertical Layout and Auto Layout, its two buttons fitting the menu
  test("the View section has Vertical Layout Style, its buttons fitting the menu", async ({
    page,
  }) => {
    await setUI(page, {
      boardMenuSections: { ...DEFAULT_SECTIONS, onBoard: false, view: true },
      unplayedPieces: true,
      verticalLayout: true,
      verticalLayoutStyle: "compact",
    });
    try {
      await openMenu(page);
      const view = section(page, "board/view");
      const style = view.locator('[data-setting="ui:verticalLayoutStyle"]');
      await expect(buttonsOf(style)).toHaveText(["Compact", "Full"]);
      const order = await view
        .locator("[data-setting]")
        .evaluateAll((rows) => rows.map((el) => el.dataset.setting));
      const at = order.indexOf("ui:verticalLayout");
      expect(order.slice(at, at + 3)).toEqual([
        "ui:verticalLayout",
        "ui:verticalLayoutAuto",
        "ui:verticalLayoutStyle",
      ]);
      // (once the menu's width has eased to the section's: the same fit
      // twice running)
      let fits = null;
      await expect
        .poll(async () => {
          const was = JSON.stringify(fits);
          fits = await buttonRowsFit(page.locator(".q-menu"));
          return JSON.stringify(fits) === was;
        })
        .toBe(true);
      const fit = fits.find((f) => f.id === "ui:verticalLayoutStyle");
      expect(fit).toEqual({
        id: "ui:verticalLayoutStyle",
        overflows: false,
        wraps: false,
        cut: [],
      });
      await buttonsOf(style).nth(1).click();
      await expect.poll(() => getUI(page, "verticalLayoutStyle")).toBe("full");
    } finally {
      await setUI(page, { verticalLayoutStyle: "compact" });
    }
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

  test("a URL that sets the view leaves Rotation and Zoom to change", async ({
    page,
  }) => {
    // A page embedding the app in the 3D view, the way the parent site would
    const host = await page.context().newPage();
    // Making and drawing the scene keeps the embedded app busy for seconds,
    // and many more under load, where WebGL is software. The rows depend on
    // the view chosen, not on the scene: none is made here, and the 2.5D
    // board shows in its place.
    await host.addInitScript(noWebGL);
    await host.route("**/embed-host", (route) =>
      route.fulfill({
        contentType: "text/html",
        body:
          '<iframe id="embed" style="width:900px;height:700px" ' +
          `src="/${compress('[Size "5"]\n\n1. a1 e5')}` +
          '&board3D=true&showBoardPrefsBtn=true"></iframe>',
      })
    );
    await host.goto("/embed-host", { waitUntil: "commit" });
    const frame = host.frameLocator("#embed");
    // The menu is opened once the 3D view has settled, the scene found
    // not to be drawable: opened while the scene's chunk loads, the click
    // and the menu wait on it
    const sceneState = async () => {
      const embedded = host.frames().find((f) => f !== host.mainFrame());
      return embedded
        ? embedded.evaluate(() => {
            const walk = (vm) =>
              vm.$options.name === "Board"
                ? vm
                : vm.$children.map(walk).find(Boolean);
            const board = window.app && walk(window.app);
            return board ? board.sceneState : null;
          })
        : null;
    };
    await expect.poll(sceneState, { timeout: 20000 }).toBe("failed");
    await openMenu(frame);
    await header(frame, "3D").click();
    const row = (id) => frame.locator(`.q-menu [data-setting="${id}"]`);
    // The view itself is the URL's
    await expect(row("ui:perspective")).toBeVisible();
    await expect(row("ui:board3D")).toHaveCount(0);
    // Rotation and Zoom are the viewer's, level with the rows around them
    await expect(row("ui:board3DRotation")).toBeVisible();
    await expect(row("ui:board3DZoom")).toBeVisible();
    await expect(buttonsOf(row("ui:board3DRotation"))).toHaveCount(2);
    await expect(
      row("ui:board3DRotation").locator("button[disabled]")
    ).toHaveCount(0);
    await expect(
      row("ui:board3DZoom").locator('[role="slider"]')
    ).not.toHaveAttribute("aria-disabled", "true");
    // Not indented under Board View
    const indent = (id) =>
      row(id).evaluate((el) => getComputedStyle(el).paddingLeft);
    expect(await indent("ui:board3DZoom")).toBe(await indent("ui:perspective"));
    expect(await indent("ui:board3DRotation")).toBe(
      await indent("ui:board3DBuried")
    );
    await host.close();
  });

  // (final m5) The embed hides the Theme editor; Edit Materials, whose
  // header opens it, is not offered either
  test("an embed's 3D rows offer no Edit Materials", async ({ page }) => {
    const host = await page.context().newPage();
    // (no scene made: the rows are the same without one)
    await host.addInitScript(noWebGL);
    await host.route("**/embed-host", (route) =>
      route.fulfill({
        contentType: "text/html",
        body:
          '<iframe id="embed" style="width:900px;height:700px" ' +
          `src="/${compress('[Size "5"]\n\n1. a1 e5')}` +
          '&board3D=true&showBoardPrefsBtn=true"></iframe>',
      })
    );
    await host.goto("/embed-host", { waitUntil: "commit" });
    const frame = host.frameLocator("#embed");
    const sceneState = async () => {
      const embedded = host.frames().find((f) => f !== host.mainFrame());
      return embedded
        ? embedded.evaluate(() => {
            const walk = (vm) =>
              vm.$options.name === "Board"
                ? vm
                : vm.$children.map(walk).find(Boolean);
            const board = window.app && walk(window.app);
            return board ? board.sceneState : null;
          })
        : null;
    };
    await expect.poll(sceneState, { timeout: 20000 }).toBe("failed");
    await openMenu(frame);
    await header(frame, "3D").click();
    const materials = frame.locator(
      '.q-menu [data-setting="ui:board3DMaterials"]'
    );
    await expect(materials).toBeVisible();
    await expect(materials).toContainText("Materials");
    await expect(materials.locator("[data-edit-materials]")).toHaveCount(0);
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
        row(p, "analysis:showFullPVs").getByText("Show Full Continuation")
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
