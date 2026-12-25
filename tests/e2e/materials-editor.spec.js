// @ts-check
// The materials editor (Settings › Board › 3D › Materials, the /materials
// dialog): each part's material, set for everything or part by part; Glass
// and Opacity, which write the theme's colours; and the rows in Settings.
// None of it needs WebGL but the last test, which watches the board drawn
// live behind the dialog.
const {
  clickBeside,
  customSections,
  discard,
  discardQuestion,
  goHome,
  test,
  expect,
  loadPTN,
  openApp,
  PLAIN_THEMES,
  themeMaterials,
  reveal,
} = require("./helpers");
const { pick } = require("lodash");
const {
  DEFAULT_CAVITY,
  FIELD_ORDER,
  LAYING_FIELDS,
  emptyMaterialSet,
  minimizeMaterialSet,
  normalizeMaterialSet,
  textureDefaults,
} = require("../../src/utils/materials.js");
const { THEMES } = require("../../src/themes.js");
const {
  setUI,
  sceneQuality,
  resetView3D,
  useWebGLArgs,
  hasWebGL,
  sceneAtRest,
  topView,
} = require("./scene-helpers");

useWebGLArgs(test);

// The last test makes a WebGL context, which software rendering is slow at
test.describe.configure({ timeout: 180000 });

// The custom themes the tests save start with this, but for the one saved
// through the dialog's Name bar
const SAVED = "materials-editor";
const GLASSY = "glassy";
const WOODY = "woody";

const store = (page, expression) =>
  page.evaluate(
    (expression) =>
      // eslint-disable-next-line no-new-func
      new Function("state", "getters", `return (${expression});`)(
        window.app.$store.state,
        window.app.$store.getters
      ),
    expression
  );
const materials = (page) => store(page, "state.ui.board3DMaterials");
const savedTheme = (page, id) =>
  page.evaluate(
    (id) => window.app.$store.state.ui.themes.find((theme) => theme.id === id),
    id
  );

// A copy of a built-in theme with `colors` changed (and `more`), saved and
// selected
const saveCopy = async (page, base, colors = {}, more = {}) => {
  const id = `${SAVED}-${base}`;
  await page.evaluate(
    async ({ base, id, colors, more }) => {
      const { state, getters, dispatch } = window.app.$store;
      const theme = JSON.parse(JSON.stringify(getters["ui/theme"](base)));
      delete theme.isBuiltIn;
      Object.assign(theme, more, { id, name: `Editor ${base}` });
      Object.assign(theme.colors, colors);
      await dispatch("ui/SET_UI", [
        "themes",
        [...state.ui.themes.filter((t) => t.id !== id), theme],
      ]);
      await dispatch("ui/SET_UI", ["themeID", id]);
    },
    { base, id, colors, more }
  );
  return id;
};

const dialog = (page) => page.locator(".materials-config .dialog-content");

const openMaterials = async (page) => {
  await page.evaluate(async () => {
    await window.app.$router.push("/materials").catch(() => {});
  });
  await expect(dialog(page)).toBeVisible();
  // (its opening transition over: nothing measured while it scales in)
  await expect(
    page.locator('.materials-config [class*="-enter-active"]')
  ).toHaveCount(0);
};
// (its footer's Close; Cancel, while it edits the theme: task 39 fix 1.
// `asks`: its changes to the theme unsaved, it asks first, and they're
// discarded: task 63)
const closeMaterials = async (page, back = "/", { asks = false } = {}) => {
  await dialog(page)
    .locator(".q-card__actions")
    .getByRole("button", { name: /^(Close|Cancel)$/ })
    .click();
  if (asks) {
    await discard(page);
  }
  await expect(dialog(page)).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.app.$router.currentRoute.path))
    .toBe(back);
};

const partKey = (slot, player) => (player ? `${slot}:${player}` : slot);
const partRow = (page, slot, player) =>
  dialog(page).locator(`[data-material-part="${partKey(slot, player)}"]`);
const editing = (page) => dialog(page).locator("[data-material-editing]");
const backButton = (page) => dialog(page).locator("[data-material-back]");
// The list of parts, shown (on a narrow dialog, back from a part's page)
const toList = async (page) => {
  if (await backButton(page).count()) {
    await backButton(page).click();
  }
  await expect(dialog(page).locator(".material-parts")).toBeVisible();
};
// Opens a part ("flat", "all", …; `player` 1 or 2 with sync off)
const chooseSlot = async (page, slot, player) => {
  await toList(page);
  await partRow(page, slot, player).click();
  await expect(editing(page)).toHaveAttribute(
    "data-material-editing",
    partKey(slot, player)
  );
  // (the page's slide over)
  await expect(
    dialog(page).locator(".material-forward-enter-active")
  ).toHaveCount(0);
};
// The parts the list shows, in order
const slotOptions = async (page) => {
  await toList(page);
  return dialog(page)
    .locator("[data-material-part]")
    .evaluateAll((items) => items.map((item) => item.dataset.materialPart));
};
// A part's caption in the list: where its material comes from
const captionOf = async (page, slot, player) => {
  const back = (await backButton(page).count()) > 0;
  const open = back
    ? await editing(page).getAttribute("data-material-editing")
    : null;
  await toList(page);
  const text = await partRow(page, slot, player)
    .locator("[data-material-source]")
    .innerText();
  if (open) {
    const [s, p] = open.split(":");
    await chooseSlot(page, s, p && Number(p));
  }
  return text.trim();
};

// The field rows in the editor's order (utils/materials.js FIELD_ORDER,
// which the editor reads too), but those `leaving` out: a piece's with a
// texture (no laying), and with its scales apart, Scale Y and Z after Scale
const rowsOf = (leaving = [], apart = false) =>
  FIELD_ORDER.filter((field) => !leaving.includes(field)).flatMap((field) =>
    field === "scale" && apart ? ["scale", "scaleY", "scaleZ"] : [field]
  );
// (stone's, wood's and brushed metal's, with a Cavity: task 40, task 70)
const RELIEF_PIECE_ROWS = rowsOf(LAYING_FIELDS);
// (any other texture's: no Cavity, a relief's alone)
const unrelieved = (rows) => rows.filter((field) => field !== "cavity");
const row = (page, field) =>
  dialog(page).locator(`[data-setting="material:${field}"]`).first();
// The field rows shown under the textures, in order, by their field
const fieldRows = (page) =>
  editing(page)
    .locator(".material-fields [data-setting]")
    .evaluateAll((rows) =>
      rows
        .map((row) => row.dataset.setting)
        .filter((id) => id.startsWith("material:"))
        .map((id) => id.slice("material:".length))
    );
const textureTiles = (page) =>
  editing(page).locator(".material-textures [data-texture]");
const textureShown = (page) =>
  editing(page)
    .locator('.material-textures [aria-checked="true"]')
    .innerText()
    .then((text) => text.trim());
// The textures the swatches offer
const textureOptions = async (page) =>
  (await textureTiles(page).allInnerTexts()).map((label) => label.trim());
const chooseTexture = async (page, label) => {
  await textureTiles(page)
    .filter({ hasText: new RegExp(`^\\s*${label}\\s*$`) })
    .click();
  await expect.poll(() => textureShown(page)).toBe(label);
};
const slider = (page, field) => row(page, field).locator('[role="slider"]');
const sliderValue = async (page, field) =>
  Number(await slider(page, field).getAttribute("aria-valuenow"));
// Sets a slider to `value` with a click on its track, where that value is
const setSlider = async (page, field, value) => {
  const thumb = slider(page, field);
  const [min, max] = await Promise.all(
    ["aria-valuemin", "aria-valuemax"].map(async (name) =>
      Number(await thumb.getAttribute(name))
    )
  );
  const box = await thumb.boundingBox();
  const x = Math.min(
    box.width - 0.5,
    (box.width * (value - min)) / (max - min)
  );
  await thumb.click({ position: { x: Math.max(0.5, x), y: box.height / 2 } });
};
// A row's warning line (a control that works, but whose effect isn't drawn)
const warning = (page, field) =>
  row(page, field).locator("[data-setting-warning]");
const disabled = async (page, field) =>
  (await slider(page, field).getAttribute("aria-disabled")) === "true";
const useButton = (page) => dialog(page).locator("[data-material-use]");
// "Also change the N other parts using this material": shown while other
// parts have this one's material, on each time the dialog opens
const linkedToggle = (page) =>
  editing(page).locator('[data-material-linked] [role="switch"]');
// Only the part open changes (the toggle off, if shown; it stays off till
// the dialog closes)
const unlink = async (page) => {
  if (
    (await linkedToggle(page).count()) &&
    (await linkedToggle(page).getAttribute("aria-checked")) === "true"
  ) {
    await linkedToggle(page).click();
    await expect(linkedToggle(page)).toHaveAttribute("aria-checked", "false");
  }
};
const toggleRow = (page, id) =>
  dialog(page).locator(`[data-setting="${id}"] [role="switch"]`).first();

test.beforeEach(async ({ page }) => {
  await goHome(page);
  await expect(page.locator(".materials-config")).toHaveCount(0);
});

test.afterEach(async ({ page }) => {
  // (an editor's unsaved changes discarded, if it asks)
  await goHome(page);
  await page.evaluate(
    async ({ saved, glassy, woody, empty }) => {
      const { state, dispatch } = window.app.$store;
      await dispatch("ui/SET_UI", ["board3DMaterials", empty]);
      await dispatch("ui/SET_UI", ["board3DMyMaterials", "unset"]);
      await dispatch("ui/SET_UI", ["themeID", "classic"]);
      await dispatch("ui/SET_UI", [
        "themes",
        state.ui.themes.filter(
          (theme) =>
            !theme.id.startsWith(saved) && ![glassy, woody].includes(theme.id)
        ),
      ]);
      await dispatch("ui/SET_UI", [
        "board3DQuality",
        state.ui.defaults.board3DQuality,
      ]);
    },
    { saved: SAVED, glassy: GLASSY, woody: WOODY, empty: emptyMaterialSet() }
  );
  // (the live test's 3D, even when it fails part-way)
  await resetView3D(page);
});

test("editing an inherited slot makes it its own", async ({ page }) => {
  await openMaterials(page);
  await chooseSlot(page, "flat");
  await chooseTexture(page, "Wood");
  await expect
    .poll(async () => (await materials(page)).players[1].flat)
    .toEqual(textureDefaults("wood", "piece"));
  expect((await materials(page)).all).toBeNull();
  expect(await captionOf(page, "flat")).toBe("Own material");
  expect(await captionOf(page, "flatEdge")).toBe("Uses Flats");
  // Use … clears an override
  await expect(useButton(page)).toHaveText(/Use Default/i);
  await useButton(page).click();
  await expect
    .poll(async () => (await materials(page)).players[1].flat)
    .toBeNull();
  expect(await captionOf(page, "flat")).toBe("Default");
  await expect(useButton(page)).toHaveCount(0);
  await closeMaterials(page);
});

test("Use … names the slot it would take from", async ({ page }) => {
  await openMaterials(page);
  await chooseSlot(page, "flat");
  await chooseTexture(page, "Wood");
  await chooseSlot(page, "flatEdge");
  await chooseTexture(page, "Stone");
  await expect(useButton(page)).toHaveText(/Use Flats/i);
  await chooseSlot(page, "all");
  await chooseTexture(page, "Stone");
  await chooseSlot(page, "flat");
  await expect(useButton(page)).toHaveText(/Use Everything/i);
  await useButton(page).click();
  await expect
    .poll(async () => (await materials(page)).players[1].flat)
    .toBeNull();
  expect(await captionOf(page, "flat")).toBe("Uses Everything");
  expect(await captionOf(page, "flatEdge")).toBe("Own material");
  await closeMaterials(page);
});

test("Everything reaches what has no material of its own", async ({ page }) => {
  await openMaterials(page);
  await chooseSlot(page, "flat");
  await chooseTexture(page, "Wood");
  await chooseSlot(page, "all");
  await chooseTexture(page, "Stone");
  await expect
    .poll(() =>
      store(
        page,
        `(({ board1, frame, pieces }) => [board1.texture, frame.texture, pieces[2].cap.texture, pieces[1].flat.texture])(getters["ui/materials"])`
      )
    )
    .toEqual(["stone", "stone", "stone", "wood"]);
  // all keeps only what was set
  expect((await materials(page)).all).toEqual({ texture: "stone" });
  await closeMaterials(page);
});

test("Glass writes the theme colour, both ways", async ({ page }) => {
  const id = await saveCopy(page, "classic");
  await openMaterials(page);
  await chooseSlot(page, "flat");
  await chooseTexture(page, "Glass");
  // (drawn: the theme in use; kept only by Save, task 39 fix 2)
  const flats = () =>
    store(
      page,
      "[state.ui.theme.colors.player1flat, state.ui.theme.colors.player2flat]"
    );
  await expect
    .poll(flats)
    .toEqual([
      expect.stringMatching(/^#[0-9a-f]{6}80$/),
      expect.stringMatching(/^#[0-9a-f]{6}80$/),
    ]);
  expect((await savedTheme(page, id)).colors.player1flat).toMatch(
    /^#[0-9a-f]{6}$/
  );
  // The set is left as it was
  expect((await materials(page)).players[1].flat).toBeNull();
  expect(await textureShown(page)).toBe("Glass");
  expect(await fieldRows(page)).toEqual(["opacity", "frost"]);
  expect(await sliderValue(page, "opacity")).toBe(0.5);
  await setSlider(page, "opacity", 0.3);
  await expect
    .poll(flats)
    .toEqual([
      expect.stringMatching(/^#[0-9a-f]{6}4d$/),
      expect.stringMatching(/^#[0-9a-f]{6}4d$/),
    ]);
  await chooseTexture(page, "Wood");
  await expect
    .poll(flats)
    .toEqual([
      expect.stringMatching(/^#[0-9a-f]{6}$/),
      expect.stringMatching(/^#[0-9a-f]{6}$/),
    ]);
  await expect
    .poll(async () => (await materials(page)).players[1].flat.texture)
    .toBe("wood");
  // (every field at once, none under a More (Craig, 2026-11-30): the
  // pattern, then the surface; wood has one Contrast, no Color Variation
  // of its own; and no Metalness: the texture decides it)
  expect(await fieldRows(page)).toEqual(RELIEF_PIECE_ROWS);
  await expect(row(page, "pattern")).toContainText("Contrast");
  // (the same Contrast on every patterned texture)
  for (const texture of ["Stone", "Metal"]) {
    await chooseTexture(page, texture);
    expect(await fieldRows(page), texture).not.toContain("colorVariation");
    expect(await fieldRows(page), texture).not.toContain("metalness");
    await expect(row(page, "pattern"), texture).toContainText("Contrast");
  }
  // (and no Metalness without a texture either)
  await chooseTexture(page, "Painted");
  expect(await fieldRows(page)).not.toContain("metalness");
  // Neither Noise, Color Variation nor Metalness is named anywhere in the
  // editor
  await expect(editing(page)).not.toContainText("Noise");
  await expect(editing(page)).not.toContainText("Color Variation");
  await expect(editing(page)).not.toContainText("Metalness");
  await closeMaterials(page);
});

// The dialog's header top in every frame from now until `stop` resolves
const watchHeader = async (page) => {
  await page.evaluate(() => {
    const header = document.querySelector(".materials-config header");
    const tops = [];
    window.__headerTops = tops;
    const sample = () => {
      if (window.__headerTops !== tops) {
        return;
      }
      tops.push(header.getBoundingClientRect().top);
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  return async () => {
    // Long enough for any reflow to finish
    await page.waitForFunction(
      () =>
        window.__headerTops.length >= 40 &&
        window.__headerTops
          .slice(-10)
          .every((top) => top === window.__headerTops.at(-1)),
      null,
      { timeout: 20000 }
    );
    return page.evaluate(() => {
      const tops = window.__headerTops;
      delete window.__headerTops;
      return tops;
    });
  };
};
// The largest move between two frames, and how many frames it moved in
const largestStep = (tops) =>
  Math.max(...tops.slice(1).map((top, i) => Math.abs(top - tops[i])));
const movingFrames = (tops) =>
  tops.slice(1).filter((top, i) => Math.abs(top - tops[i]) > 0.5).length;
// Glass and back move the header some 15 to 115 px (by the rows each
// shows); the reflow's steepest frames take about a quarter of it. A jump
// takes it in one or two frames: an eased move takes several, none more
// than about a third of the whole.
const MIN_FRAMES = 5;
const SHARE = 1 / 3;

test("the dialog moves smoothly as its height changes", async ({ page }) => {
  await saveCopy(page, "classic");
  await openMaterials(page);
  await chooseSlot(page, "flat");
  for (const texture of ["Glass", "Wood"]) {
    const stop = await watchHeader(page);
    await chooseTexture(page, texture);
    const tops = await stop();
    const total = Math.abs(tops.at(-1) - tops[0]);
    // (it did move)
    expect(total).toBeGreaterThan(10);
    expect(movingFrames(tops)).toBeGreaterThanOrEqual(MIN_FRAMES);
    expect(largestStep(tops)).toBeLessThanOrEqual(total * SHARE);
  }
  await closeMaterials(page);
});

test("the arrow keys move a focused slider, not the game", async ({ page }) => {
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5 2. c3 e4');
  const position = () =>
    store(
      page,
      "state.game.position.ply && [state.game.position.ply.id, state.game.position.plyIsDone]"
    );
  const before = await position();
  expect(before).toBeTruthy();
  await openMaterials(page);
  await chooseSlot(page, "all");
  const start = await sliderValue(page, "roughness");
  // (the slider's focusable part)
  const track = slider(page, "roughness").locator(".q-slider__track-container");
  await track.focus();
  await expect(track).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(() => sliderValue(page, "roughness"))
    .toBeGreaterThan(start);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => sliderValue(page, "roughness")).toBeLessThan(start);
  expect(await position()).toEqual(before);
  await closeMaterials(page);
});

// The texture tiles are one radio group: one tab stop, the chosen tile, and
// the arrow keys choose the next or the one before, not the game's moves
test("the arrow keys choose among the textures, not the game", async ({
  page,
}) => {
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5 2. c3 e4');
  const position = () =>
    store(
      page,
      "state.game.position.ply && [state.game.position.ply.id, state.game.position.plyIsDone]"
    );
  const before = await position();
  await openMaterials(page);
  await chooseSlot(page, "flat");
  const stops = () =>
    textureTiles(page).evaluateAll(
      (tiles) => tiles.filter((tile) => tile.tabIndex >= 0).length
    );
  expect(await stops()).toBe(1);
  const chosen = editing(page).locator(
    '.material-textures [aria-checked="true"]'
  );
  await chosen.focus();
  await expect(chosen).toHaveAttribute("data-texture", "none");
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => textureShown(page)).toBe("Stone");
  await expect(chosen).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => textureShown(page)).toBe("Wood");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => textureShown(page)).toBe("Stone");
  await expect(chosen).toBeFocused();
  expect(await stops()).toBe(1);
  expect(await position()).toEqual(before);
  await closeMaterials(page);
});

test("Glass on a built-in theme makes a theme of your own only on Save", async ({
  page,
}) => {
  const classic = await store(page, "state.ui.theme.colors.player1flat");
  const themes = await store(page, "state.ui.themes");
  await openMaterials(page);
  await chooseSlot(page, "flat");
  await chooseTexture(page, "Glass");
  await expect
    .poll(() => store(page, "state.ui.theme.colors.player1flat"))
    .toBe(classic + "80");
  expect(await store(page, "state.ui.themes")).toEqual(themes);
  const bar = dialog(page).locator("[data-material-save]");
  const save = bar.getByRole("button", { name: "Save" });
  await expect(bar).toContainText(/save them as a theme of your own/i);
  await expect(save).toBeDisabled();
  await bar.locator("input").fill("Glassy");
  await expect(save).toBeEnabled();
  await save.click();
  await expect
    .poll(() => store(page, "state.ui.themes[0] && state.ui.themes[0].id"))
    .toBe(GLASSY);
  expect(await store(page, "state.ui.themeID")).toBe(GLASSY);
  expect(await store(page, "state.ui.themes[0].colors.player1flat")).toBe(
    classic + "80"
  );
  expect(await store(page, "state.ui.themes[0].isBuiltIn")).toBeUndefined();
  // Now a theme of your own: its changes are kept at once
  await expect(bar).toHaveCount(0);
  await closeMaterials(page);

  // Again on classic, closed without saving: classic's colours come back
  await setUI(page, "themeID", "classic");
  const before = await store(page, "state.ui.themes");
  await openMaterials(page);
  await chooseSlot(page, "flat");
  await chooseTexture(page, "Glass");
  await expect
    .poll(() => store(page, "state.ui.theme.colors.player1flat"))
    .toBe(classic + "80");
  await closeMaterials(page, "/", { asks: true });
  expect(await store(page, "state.ui.theme.colors.player1flat")).toBe(classic);
  expect(await store(page, "state.ui.themeID")).toBe("classic");
  expect(await store(page, "state.ui.themes")).toEqual(before);
});

// (task 70) The name bar sits on the dialog's footer, the accent colour: its
// hint and its Name field read light on a dark accent and dark on a light
// one, whatever the ui colour (Atlas: a light ui, a dark blue accent)
test("the name bar's text follows the footer's colour", async ({ page }) => {
  const themes = await store(page, "state.ui.themes");
  // (a colour's mean channel, 0 to 255)
  const lightness = (locator) =>
    locator.evaluate((element) => {
      const [r, g, b] = getComputedStyle(element)
        .color.match(/[\d.]+/g)
        .map(Number);
      return (r + g + b) / 3;
    });
  // (Atlas: a light ui, a dark accent; Zen: light, light; and a dark ui
  // with a light accent, where the bar's explicit light must win over the
  // page's dark)
  const darkOverLight = THEMES.find(
    (theme) => theme.isDark && !theme.accentDark
  );
  expect(darkOverLight).toBeTruthy();
  for (const id of ["atlas", "zen", darkOverLight.id]) {
    await setUI(page, "themeID", id);
    const dark = await store(page, "state.ui.theme.accentDark");
    await openMaterials(page);
    await chooseTarget(page, "theme");
    await chooseSlot(page, "board");
    await chooseTexture(page, "Metal");
    const bar = dialog(page).locator("[data-material-save]");
    await expect(bar).toContainText(/changes to a built-in theme/i);
    const texts = [
      bar.locator(".q-item__label--caption"),
      bar.locator(".q-field__label"),
    ];
    await bar.locator("input").fill("Light");
    texts.push(bar.locator("input"));
    for (const text of texts) {
      const value = await lightness(text);
      expect(
        value > 128,
        `${id}: ${await text.evaluate((e) => e.className)}`
      ).toBe(dark);
    }
    await closeMaterials(page, "/", { asks: true });
  }
  expect(await store(page, "state.ui.themes")).toEqual(themes);
});

// The editor is seamless: it has no backdrop, and a click beside it is the
// page's, as with no dialog open (src/utils/seamlessDialogs.js). So it stays
// open, its materials changed or not. The click lands at the edge of the
// board's space, clear of the board, where a backdrop would be
// (helpers.js clickBeside). Once the page has drawn twice since, a click
// that closed it would have begun to: its route left.
const stillOpen = async (page) => {
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve))
      )
  );
  expect(
    await page.evaluate(() => window.app.$route.path.includes("/materials"))
  ).toBe(true);
  await expect(dialog(page)).toHaveCount(1);
};
test("a click beside the editor leaves it open, unchanged", async ({
  page,
}) => {
  await openMaterials(page);
  expect(await clickBeside(page)).toBe(true);
  await stillOpen(page);
  expect(await store(page, "getters['themeEditor/unsaved']('materials')")).toBe(
    false
  );
  await closeMaterials(page);
});

test("a click beside the editor leaves it open, changed", async ({ page }) => {
  await openMaterials(page);
  await chooseSlot(page, "flat");
  await chooseTexture(page, "Glass");
  await expect
    .poll(() => store(page, "getters['themeEditor/unsaved']('materials')"))
    .toBe(true);
  expect(await clickBeside(page)).toBe(true);
  await stillOpen(page);
  // (Cancel: classic's colours back)
  await closeMaterials(page, "/", { asks: true });
});

test("the theme editor's see-through colour makes the part Glass", async ({
  page,
}) => {
  await saveCopy(page, "classic");
  // Player 1's flat colour given an alpha of 80 in the theme editor, its
  // Pieces section set to Custom, and saved
  await page.evaluate(async () => {
    await window.app.$router.push("/theme").catch(() => {});
  });
  const editor = page.locator(".theme-config .dialog-content");
  await expect(editor).toBeVisible();
  await customSections(page, ["pieces"]);
  const input = await reveal(
    editor
      .locator(".q-field")
      .filter({ hasText: "Player 1 Flat" })
      .locator("input")
  );
  const flat = await input.inputValue();
  await input.fill(flat.slice(0, 7) + "80");
  await expect
    .poll(() => store(page, "state.ui.theme.colors.player1flat"))
    .toBe(flat.slice(0, 7) + "80");
  await editor.getByRole("button", { name: "Save" }).click();
  await expect(editor).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.app.$router.currentRoute.path))
    .toBe("/");

  await openMaterials(page);
  await chooseSlot(page, "flat");
  expect(await textureShown(page)).toBe("Glass");
  expect(await sliderValue(page, "opacity")).toBeCloseTo(0.5, 2);
  // Player 2's flats are opaque: Flats with sync on reads Glass for
  // player 1's, and Opacity sets both
  await setSlider(page, "opacity", 0.55);
  await expect
    .poll(() =>
      store(
        page,
        "[state.ui.theme.colors.player1flat, state.ui.theme.colors.player2flat]"
      )
    )
    .toEqual([expect.stringMatching(/8c$/), expect.stringMatching(/8c$/)]);
  await closeMaterials(page, "/", { asks: true });
});

test("a shared colour is named", async ({ page }) => {
  await saveCopy(page, "classic");
  await openMaterials(page);
  // Capstones and Flat Edges have colours of their own (the Capstone and
  // the Wall colour), as Capstone Borders and Flat Borders do: Glass on one
  // leaves the other
  await chooseSlot(page, "cap");
  await expect(dialog(page)).not.toContainText(/Also changes/);
  await chooseTexture(page, "Glass");
  await expect(dialog(page).locator("[data-material-shared]")).toHaveCount(0);
  await chooseSlot(page, "flatEdge");
  expect(await textureShown(page)).not.toBe("Glass");
  await chooseSlot(page, "flatBorder");
  await chooseTexture(page, "Glass");
  await expect(dialog(page).locator("[data-material-shared]")).toHaveCount(0);
  await chooseSlot(page, "capBorder");
  expect(await textureShown(page)).not.toBe("Glass");
  // Everything's Glass is for the pieces
  await chooseSlot(page, "all");
  await expect(dialog(page)).toContainText(
    "Glass on Everything is for the pieces"
  );
  await closeMaterials(page, "/", { asks: true });
});

test("Glass on Everything writes the six piece colours only", async ({
  page,
}) => {
  const id = await saveCopy(page, "classic");
  await openMaterials(page);
  await chooseSlot(page, "all");
  await chooseTexture(page, "Glass");
  await expect
    .poll(async () => {
      const colors = await store(page, "state.ui.theme.colors");
      return [1, 2].flatMap((p) =>
        ["flat", "special", "border"].map(
          (c) => colors[`player${p}${c}`].length
        )
      );
    })
    .toEqual([9, 9, 9, 9, 9, 9]);
  const colors = await store(page, "state.ui.theme.colors");
  for (const key of ["board1", "board2", "board3", "secondary"]) {
    expect(colors[key], key).toMatch(/^#[0-9a-f]{6}$/);
  }
  // (kept by Save)
  await saveButton(page).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect
    .poll(async () => (await savedTheme(page, id)).colors)
    .toEqual(colors);
});

// (task 47) Glass is the pieces' alone: a see-through board, panel or
// frame colour is for blending, as 2D composites it, never glass. Aer's
// panel colour (board3 #b6cdcf88) is see-through: the Unplayed Pieces part
// reads its texture, not Glass, and offers no Glass.
test("Glass is offered for the pieces' parts alone, and no Rings part", async ({
  page,
}) => {
  const id = await saveCopy(page, "aer");
  await openMaterials(page);
  expect(await slotOptions(page)).toEqual([
    "all",
    "flat",
    "flatEdge",
    "flatBorder",
    "cap",
    "capBorder",
    "board",
    "board1",
    "board2",
    "panel",
    "frame",
  ]);
  for (const slot of ["all", "flat", "flatEdge", "flatBorder", "cap"]) {
    await chooseSlot(page, slot);
    expect(await textureOptions(page), slot).toEqual([
      "Painted",
      "Stone",
      "Wood",
      "Metal",
      "Glass",
    ]);
  }
  for (const slot of ["board", "board1", "board2", "panel", "frame"]) {
    await chooseSlot(page, slot);
    expect(await textureOptions(page), slot).toEqual([
      "Painted",
      "Stone",
      "Wood",
      "Metal",
    ]);
  }
  // The see-through panel colour: its texture, and a texture chosen keeps
  // the colour as it is
  await chooseSlot(page, "panel");
  expect(await textureShown(page)).toBe("Painted");
  await expect(dialog(page).locator("[data-material-shared]")).toHaveCount(0);
  await chooseTexture(page, "Stone");
  await expect
    .poll(async () => (await materials(page)).panel)
    .toMatchObject({ texture: "stone" });
  expect(await store(page, "state.ui.theme.colors.board3")).toBe("#b6cdcf88");
  expect((await savedTheme(page, id)).colors.board3).toBe("#b6cdcf88");
  await closeMaterials(page);
});

// (task 47 fix 1) A board-side part's swatch shows the colour 2D and 3D
// show there: Ignis's see-through board1, board2 and board3 laid over what
// 2D draws beneath them (the frame, secondary, opaque; its diamonds on
// the dark ground), not the colour with its alpha dropped
test("a see-through board colour's swatch is the colour 2D shows", async ({
  page,
}) => {
  const { compositeColors } = require("../../src/themes.js");
  const swatchOf = (slot) =>
    partRow(page, slot)
      .locator(".material-swatch")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
  const rgb = (hex) =>
    `rgb(${[1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16))
      .join(", ")})`;
  await saveCopy(page, "ignis");
  await openMaterials(page);
  const colors = await store(page, "state.ui.theme.colors");
  expect(colors.board1).toBe("#b81f34aa");
  const frame = colors.secondary.slice(0, 7);
  const dark = compositeColors(
    compositeColors(frame, colors.board1),
    colors.board2
  );
  const light = compositeColors(dark, colors.board1);
  expect(await swatchOf("frame")).toBe(rgb(frame));
  expect(await swatchOf("board1")).toBe(rgb(light));
  expect(await swatchOf("board2")).toBe(rgb(dark));
  expect(await swatchOf("panel")).toBe(
    rgb(compositeColors(frame, colors.board3))
  );
  // (and not the colour with its alpha dropped)
  expect(await swatchOf("board1")).not.toBe(rgb(colors.board1.slice(0, 7)));
  await closeMaterials(page);
});

// Dark Squares is offered wherever its colour is drawn: on a checkered
// theme's dark squares, and on a styled one (a shape on each square) as the
// ground between them, where its swatch is the ground's colour. On a theme
// with neither it draws nothing, and is not offered.
test("Dark Squares is offered where it draws something", async ({ page }) => {
  const swatchOf = (slot) =>
    partRow(page, slot)
      .locator(".material-swatch")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
  const rgb = (hex) =>
    `rgb(${[1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16))
      .join(", ")})`;
  // Essence: grid2, not checkered
  await saveCopy(page, "essence");
  await openMaterials(page);
  expect(await slotOptions(page)).toContain("board2");
  const colors = await store(page, "state.ui.theme.colors");
  expect(await swatchOf("board2")).toBe(rgb(colors.board2));
  await closeMaterials(page);
  // Classic not checkered: no style, one colour
  await saveCopy(page, "classic", {}, { boardChecker: false });
  await openMaterials(page);
  const parts = await slotOptions(page);
  expect(parts).not.toContain("board2");
  expect(parts).toContain("board1");
  await closeMaterials(page);
  // and the route to it shows the list instead
  await page.evaluate(async () => {
    await window.app.$router.push("/materials/board2").catch(() => {});
  });
  await expect(dialog(page).locator(".material-parts")).toBeVisible();
  await expect(
    dialog(page).locator('[data-material-editing="board2"]')
  ).toHaveCount(0);
  await closeMaterials(page);
});

test("a border's glass takes its piece's frost", async ({ page }) => {
  await saveCopy(page, "classic");
  await openMaterials(page);
  await chooseSlot(page, "flatBorder");
  await chooseTexture(page, "Glass");
  expect(await disabled(page, "frost")).toBe(true);
  await expect(row(page, "frost")).toContainText(
    "A border takes the frost of the piece under it"
  );
  await chooseSlot(page, "flat");
  await chooseTexture(page, "Glass");
  expect(await disabled(page, "frost")).toBe(false);
  // Frost is the material's: a slot of its own
  await setSlider(page, "frost", 0.2);
  await expect
    .poll(async () => (await materials(page)).players[1].flat)
    .toMatchObject({ frost: 0.2, texture: "none" });
  await closeMaterials(page, "/", { asks: true });
});

test("the players can share, copy, or differ", async ({ page }) => {
  await openMaterials(page);
  await chooseSlot(page, "flat");
  await chooseTexture(page, "Wood");
  // (on the list, beside the pieces)
  await toList(page);
  const sync = toggleRow(page, "material:sync");
  await expect(sync).toHaveAttribute("aria-checked", "true");
  await expect(dialog(page).locator("[data-material-copy]")).toHaveCount(0);
  await sync.click();
  await expect
    .poll(async () => (await materials(page)).players.sync)
    .toBe(false);
  const set = await materials(page);
  expect(set.players[2]).toEqual(set.players[1]);
  // The picker lists each player's slots
  expect(await slotOptions(page)).toEqual([
    "all",
    "flat:1",
    "flatEdge:1",
    "flatBorder:1",
    "cap:1",
    "capBorder:1",
    "flat:2",
    "flatEdge:2",
    "flatBorder:2",
    "cap:2",
    "capBorder:2",
    "board",
    "board1",
    "board2",
    "panel",
    "frame",
  ]);
  await chooseSlot(page, "flat", 2);
  await chooseTexture(page, "Metal");
  await expect
    .poll(async () => (await materials(page)).players[2].flat.texture)
    .toBe("metal");
  expect((await materials(page)).players[1].flat.texture).toBe("wood");
  await toList(page);
  await expect(dialog(page).locator("[data-material-copy]")).toHaveCount(2);
  // (no button of the dialog outlined)
  await expect(dialog(page).locator(".q-btn--outline")).toHaveCount(0);
  await dialog(page).locator('[data-material-copy="2-1"]').click();
  await expect
    .poll(async () => (await materials(page)).players[1].flat.texture)
    .toBe("metal");
  await chooseSlot(page, "flat", 1);
  await chooseTexture(page, "Stone");
  await toList(page);
  await dialog(page).locator('[data-material-copy="1-2"]').click();
  await expect
    .poll(async () => (await materials(page)).players[2].flat.texture)
    .toBe("stone");
  // Same again: player 1's for both
  await sync.click();
  await expect
    .poll(async () => (await materials(page)).players.sync)
    .toBe(true);
  expect(await slotOptions(page)).toContain("flat");
  await closeMaterials(page);
});

test("a field that needs a texture is off without one", async ({ page }) => {
  await openMaterials(page);
  await chooseSlot(page, "cap");
  expect(await textureShown(page)).toBe("Painted");
  // Scale and Contrast are the pattern's: not shown without one
  for (const field of ["scale", "pattern"]) {
    await expect(row(page, field), field).toHaveCount(0);
  }
  for (const field of ["uniqueness", "bump"]) {
    expect(await disabled(page, field), field).toBe(true);
  }
  await expect(row(page, "uniqueness")).toContainText("Needs a texture");
  for (const field of ["roughness", "sheen", "clearcoat"]) {
    expect(await disabled(page, field), field).toBe(false);
  }
  await chooseTexture(page, "Wood");
  await expect(row(page, "scale")).toContainText("Scale");
  await expect(row(page, "pattern")).toContainText("Contrast");
  for (const field of ["scale", "pattern", "uniqueness", "bump"]) {
    expect(await disabled(page, field), field).toBe(false);
  }
  // Sheen and clearcoat aren't drawn at Low: still edited, with a warning
  await setUI(page, "board3DQuality", "low");
  for (const field of ["sheen", "clearcoat"]) {
    await expect(warning(page, field), field).toHaveText(
      "Not drawn at Low quality"
    );
    expect(await disabled(page, field), field).toBe(false);
  }
  await setSlider(page, "sheen", 0.6);
  await expect
    .poll(async () => (await materials(page)).players[1].cap.sheen)
    .toBe(0.6);
  await setUI(page, "board3DQuality", "medium");
  for (const field of ["sheen", "clearcoat"]) {
    await expect(warning(page, field), field).toHaveCount(0);
    expect(await disabled(page, field), field).toBe(false);
  }
  await closeMaterials(page);
});

// (final m1) The notes follow the tier the board is drawn at, not the one
// stored: here a pinned Low under Auto, with High remembered
test("Low quality notes follow the tier the board is drawn at", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await sceneQuality(page, { tier: "low" });
  await resetView3D(page);
  try {
    await setUI(page, "board3DQuality", "auto");
    await setUI(page, "board3DAutoQuality", "high");
    await topView(page).enter3D();
    await sceneAtRest(page);
    await openMaterials(page);
    await chooseSlot(page, "all");
    await expect(warning(page, "sheen")).toHaveText("Not drawn at Low quality");
    expect(await disabled(page, "sheen")).toBe(false);
    await closeMaterials(page);
  } finally {
    await resetView3D(page);
    // (the usual scene for the tests after)
    await sceneQuality(page);
  }
});

// Each texture has its own look by kind of part: choosing it gives the part
// exactly that look, whatever it had; Reset brings it back after an edit
const LOOK_SLOTS = {
  flat: "piece",
  board1: "board",
  panel: "panel",
  frame: "frame",
};
const TEXTURE_LABELS = {
  none: "Painted",
  stone: "Stone",
  wood: "Wood",
  metal: "Metal",
};
const own = (set, slot) =>
  PIECE_SLOT_NAMES.includes(slot) ? set.players[1][slot] : set[slot];
const PIECE_SLOT_NAMES = ["flat", "flatEdge", "flatBorder", "cap", "capBorder"];
const resetLook = (page) => editing(page).locator("[data-material-reset-look]");

test("choosing a texture gives its own look; Reset brings it back", async ({
  page,
}) => {
  await openMaterials(page);
  for (const [slot, group] of Object.entries(LOOK_SLOTS)) {
    await chooseSlot(page, slot);
    // (a number of its own first, which the texture replaces)
    await setSlider(page, "roughness", 0.95);
    for (const [texture, label] of Object.entries(TEXTURE_LABELS)) {
      await chooseTexture(page, label);
      const look = textureDefaults(texture, group);
      await expect
        .poll(
          async () => own(await materials(page), slot),
          `${slot} ${texture}`
        )
        .toEqual(look);
      await expect(resetLook(page)).toBeDisabled();
      // (named for the texture; Painted's, the plain defaults)
      await expect(resetLook(page)).toHaveText(
        texture === "none"
          ? /^\s*Reset to Defaults\s*$/
          : new RegExp(`^\\s*Reset to ${label}'s Defaults\\s*$`)
      );
      // An edit, then Reset: the texture's look again
      await setSlider(page, "roughness", look.roughness > 0.5 ? 0.1 : 0.9);
      await expect(resetLook(page)).toBeEnabled();
      await resetLook(page).click();
      await expect
        .poll(
          async () => own(await materials(page), slot),
          `${slot} ${texture} reset`
        )
        .toEqual(look);
    }
  }
  // Everything's is the texture alone: each part takes its own kind's look
  await chooseSlot(page, "all");
  await setSlider(page, "roughness", 0.95);
  await chooseTexture(page, "Wood");
  await expect
    .poll(async () => (await materials(page)).all)
    .toEqual({ texture: "wood" });
  // (Capstones and Dark Squares, which have none of their own)
  const shown = await store(
    page,
    '(({ pieces, board2 }) => ({ cap: pieces[1].cap, board2 }))(getters["ui/materials"])'
  );
  expect(shown.cap).toMatchObject(textureDefaults("wood", "piece"));
  expect(shown.board2).toMatchObject(textureDefaults("wood", "board"));
  await closeMaterials(page);
});

// Parts with the same material: an edit changes them all, or, with the
// toggle off, this one alone; a part's own followers (Flat Edges of Flats)
// follow it either way and are not counted
test("an edit changes every part with the same material, or this one alone", async ({
  page,
}) => {
  const accent = { ...textureDefaults("metal", "piece"), roughness: 0.3 };
  const set = emptyMaterialSet();
  set.players[1].flatBorder = accent;
  set.players[1].capBorder = accent;
  set.frame = accent;
  await setUI(page, "board3DMaterials", set);
  await openMaterials(page);
  await chooseSlot(page, "flatBorder");
  const row = editing(page).locator("[data-material-linked]");
  await expect(row).toContainText(
    "Also change the 2 other parts using this material"
  );
  await expect(row).toContainText("Capstone Borders, Frame");
  await expect(linkedToggle(page)).toHaveAttribute("aria-checked", "true");
  await setSlider(page, "roughness", 0.8);
  const roughness = async () => {
    const m = await materials(page);
    return [
      m.players[1].flatBorder,
      m.players[1].capBorder,
      m.frame,
      m.players[1].flat,
      m.players[1].cap,
      m.board,
      m.all,
    ].map((material) => material && material.roughness);
  };
  await expect.poll(roughness).toEqual([0.8, 0.8, 0.8, null, null, null, null]);
  // A texture chosen goes to them all, as this part's look: still alike
  await chooseTexture(page, "Wood");
  const wood = textureDefaults("wood", "piece");
  await expect
    .poll(async () => {
      const m = await materials(page);
      return [m.players[1].flatBorder, m.players[1].capBorder, m.frame];
    })
    // (the frame One Piece, its own way of laying a pattern: task 24; its
    // default since task 47)
    .toEqual([wood, wood, { ...wood, layout: "seamless" }]);
  await chooseTexture(page, "Metal");
  await setSlider(page, "roughness", 0.8);
  // Off: this one alone
  await unlink(page);
  await setSlider(page, "roughness", 0.2);
  await expect.poll(roughness).toEqual([0.2, 0.8, 0.8, null, null, null, null]);
  // No other part has the Board's: no toggle
  await chooseSlot(page, "board");
  await expect(editing(page).locator("[data-material-linked]")).toHaveCount(0);
  await closeMaterials(page);
  // On again each time the dialog opens
  await openMaterials(page);
  await chooseSlot(page, "capBorder");
  await expect(editing(page).locator("[data-material-linked]")).toContainText(
    "Also change the other part using this material"
  );
  await expect(linkedToggle(page)).toHaveAttribute("aria-checked", "true");
  await closeMaterials(page);
});

// A part that takes its material from elsewhere is linked to no other: an
// edit makes it its own, alone, and the rest keep following Everything
test("an edit to a part that inherits changes it alone", async ({ page }) => {
  await setUI(page, "board3DMaterials", {
    ...emptyMaterialSet(),
    all: { texture: "wood" },
  });
  await openMaterials(page);
  await chooseSlot(page, "flat");
  await expect(editing(page).locator("[data-material-linked]")).toHaveCount(0);
  await setSlider(page, "roughness", 0.9);
  await expect
    .poll(async () => (await materials(page)).players[1].flat)
    .toMatchObject({ texture: "wood", roughness: 0.9 });
  const set = await materials(page);
  expect(set.players[1].cap).toBeNull();
  expect(set.board).toBeNull();
  expect(set.frame).toBeNull();
  expect(await captionOf(page, "cap")).toBe("Uses Everything");
  expect(await captionOf(page, "frame")).toBe("Uses Everything");
  // Still Everything's: a change there reaches them
  await chooseSlot(page, "all");
  await chooseTexture(page, "Stone");
  await expect
    .poll(() =>
      store(
        page,
        `(({ board1, frame, pieces }) => [board1.texture, frame.texture, pieces[1].cap.texture, pieces[1].flat.texture])(getters["ui/materials"])`
      )
    )
    .toEqual(["stone", "stone", "stone", "wood"]);
  // A default part is linked to none either
  await setUI(page, "board3DMaterials", emptyMaterialSet());
  await chooseSlot(page, "board");
  await expect(editing(page).locator("[data-material-linked]")).toHaveCount(0);
  await setSlider(page, "roughness", 0.2);
  await expect
    .poll(async () => (await materials(page)).board)
    .toMatchObject({ roughness: 0.2 });
  expect((await materials(page)).frame).toBeNull();
  expect((await materials(page)).players[1].flat).toBeNull();
  await closeMaterials(page);
});

// "Use …" on a linked part: it inherits now, so it is linked to none, and
// the next edit leaves the parts it shared a material with as they were
test("a part that goes back to inheriting is linked to none", async ({
  page,
}) => {
  const accent = { ...textureDefaults("metal", "piece"), roughness: 0.3 };
  const set = emptyMaterialSet();
  set.players[1].flatBorder = accent;
  set.players[1].capBorder = accent;
  set.frame = accent;
  await setUI(page, "board3DMaterials", set);
  await openMaterials(page);
  await chooseSlot(page, "flatBorder");
  await expect(editing(page).locator("[data-material-linked]")).toBeVisible();
  await useButton(page).click();
  await expect
    .poll(async () => (await materials(page)).players[1].flatBorder)
    .toBeNull();
  await expect(editing(page).locator("[data-material-linked]")).toHaveCount(0);
  await setSlider(page, "roughness", 0.8);
  await expect
    .poll(async () => (await materials(page)).players[1].flatBorder)
    .toMatchObject({ roughness: 0.8 });
  const after = await materials(page);
  expect(after.players[1].capBorder).toEqual(accent);
  expect(after.frame).toEqual({ ...accent, layout: "seamless" });
  await closeMaterials(page);
});

// With the players apart, a part is linked to its own player's parts and
// the board's, never the other player's: straight after the switch, and in a
// later opening
test("with the players apart, an edit leaves the other player's", async ({
  page,
}) => {
  const stone = textureDefaults("stone", "piece");
  const set = emptyMaterialSet();
  set.players[1].flat = stone;
  set.players[1].cap = stone;
  await setUI(page, "board3DMaterials", set);
  const pieces = async () => {
    const m = await materials(page);
    return [1, 2].flatMap((n) =>
      ["flat", "cap"].map((slot) => m.players[n][slot].roughness)
    );
  };
  await openMaterials(page);
  await toList(page);
  await toggleRow(page, "material:sync").click();
  await expect
    .poll(async () => (await materials(page)).players.sync)
    .toBe(false);
  for (const [roughness, reopen] of [
    [0.9, false],
    [0.1, true],
  ]) {
    if (reopen) {
      await closeMaterials(page);
      await openMaterials(page);
    }
    await chooseSlot(page, "flat", 1);
    const linked = editing(page).locator("[data-material-linked]");
    await expect(linked).toContainText(
      "Also change the other part using this material"
    );
    await expect(linked).toContainText("Player 1: Capstones");
    await expect(linked).not.toContainText("Player 2");
    await expect(linkedToggle(page)).toHaveAttribute("aria-checked", "true");
    await setSlider(page, "roughness", roughness);
    // Player 1's two, which own the same material, change together
    await expect
      .poll(pieces)
      .toEqual([roughness, roughness, stone.roughness, stone.roughness]);
  }
  await closeMaterials(page);
});

// Every part made the same again: the set is Everything's alone
test("parts made all the same go back to Everything", async ({ page }) => {
  const stone = textureDefaults("stone", "piece");
  const set = emptyMaterialSet();
  set.all = stone;
  set.frame = { ...stone, roughness: 0.75 };
  await setUI(page, "board3DMaterials", set);
  await openMaterials(page);
  await chooseSlot(page, "frame");
  await expect(editing(page).locator("[data-material-linked]")).toHaveCount(0);
  await setSlider(page, "roughness", stone.roughness);
  await expect
    .poll(() => materials(page))
    .toEqual({ ...emptyMaterialSet(), all: stone });
  await closeMaterials(page);
});

// Reset puts back what the editor changed: the materials, and the colours
// its Glass and Opacity wrote (a custom theme's as they were when the
// editor opened); a part is glass again only where the theme made it so
const resetDialog = async (page, item = null) => {
  await dialog(page)
    .getByRole("button", { name: "Reset", exact: true })
    .click();
  if (item) {
    await page.locator(".q-menu .q-item").filter({ hasText: item }).click();
  }
  await page.locator(".q-dialog").getByRole("button", { name: "OK" }).click();
};
const PIECE_COLORS = [1, 2].flatMap((n) =>
  ["flat", "special", "border"].map((c) => `player${n}${c}`)
);
const glassColors = (page, keys) =>
  store(
    page,
    `(({ colors }) => ${JSON.stringify(
      keys
    )}.map((key) => colors[key]))(state.ui.theme)`
  );

test("Reset puts back the colours Glass changed, on a theme of your own", async ({
  page,
}) => {
  const id = await saveCopy(page, "classic");
  const keys = [...PIECE_COLORS, "secondary"];
  const before = await glassColors(page, keys);
  await openMaterials(page);
  await chooseSlot(page, "flat");
  await chooseTexture(page, "Glass");
  // (the part's own reset: Opacity and Frost, still Glass)
  await setSlider(page, "opacity", 0.2);
  await expect(resetLook(page)).toHaveText(/Reset Opacity and Frost/);
  await resetLook(page).click();
  await expect.poll(() => sliderValue(page, "opacity")).toBe(0.5);
  expect(await textureShown(page)).toBe("Glass");
  // (the frame's colour, never glass since task 47, as it was)
  await chooseSlot(page, "frame");
  await chooseTexture(page, "Wood");
  await resetDialog(page);
  await expect.poll(() => materials(page)).toEqual(emptyMaterialSet());
  // The open part's page shows it
  await expect.poll(() => textureShown(page)).toBe("Painted");
  await expect.poll(() => glassColors(page, keys)).toEqual(before);
  await expect
    .poll(async () => {
      const { colors } = await savedTheme(page, id);
      return keys.map((key) => colors[key]);
    })
    .toEqual(before);
  expect(await captionOf(page, "flat")).toBe("Default");
  await closeMaterials(page);
});

test("Reset puts back a built-in theme's colours", async ({ page }) => {
  const before = await glassColors(page, PIECE_COLORS);
  await openMaterials(page);
  await chooseSlot(page, "cap");
  await chooseTexture(page, "Glass");
  await expect
    .poll(() => store(page, "state.ui.theme.colors.player1special"))
    .toMatch(/80$/);
  await expect(dialog(page).locator("[data-material-save]")).toBeVisible();
  await resetDialog(page);
  await expect.poll(() => glassColors(page, PIECE_COLORS)).toEqual(before);
  expect(await textureShown(page)).toBe("Painted");
  // (nothing left to save)
  await expect(dialog(page).locator("[data-material-save]")).toHaveCount(0);
  await closeMaterials(page);
});

// Reset after Glass gives back the theme's colours exactly, key for key:
// a Wall and Capstone Border that followed follow again (no key written),
// and one of the theme's own keeps its own colour and alpha
test("Reset after Glass puts back every piece colour, key for key", async ({
  page,
}) => {
  const themes = {
    "a built-in theme": null,
    "a Wall that follows": {},
    "a Wall and Capstone Border of their own": {
      player1wall: "#ff0000",
      player2capborder: "#00ff00",
    },
  };
  const colorsNow = () =>
    store(page, "JSON.parse(JSON.stringify(state.ui.theme.colors))");
  for (const [name, colors] of Object.entries(themes)) {
    if (colors) {
      await saveCopy(page, "classic", colors);
    } else {
      await setUI(page, "themeID", "classic");
    }
    const before = await colorsNow();
    for (const slot of ["all", "cap", "flatEdge", "capBorder"]) {
      await openMaterials(page);
      await chooseSlot(page, slot);
      await chooseTexture(page, "Glass");
      await expect.poll(colorsNow, `${name}, ${slot}`).not.toEqual(before);
      await resetDialog(page);
      await expect.poll(colorsNow, `${name}, ${slot}`).toEqual(before);
      await closeMaterials(page);
    }
  }
});

// (task 20, task-17-fix1-review I-a) Glass on a part linked to the part
// whose colour its own follows is one edit for both: each goes glass and
// neither pins the other (Flat Edges' Wall, which follows the Capstone
// colour, written glass with it; so the two borders), whichever is open.
// Unlinked, Glass on Capstones pins the Wall as before. Reset gives the
// theme's colours back key for key.
test("Glass on parts linked to the colour they follow makes both glass", async ({
  page,
}) => {
  const colorsNow = () =>
    store(page, "JSON.parse(JSON.stringify(state.ui.theme.colors))");
  const before = await colorsNow();
  // (the built-in theme's Wall and Capstone Border follow)
  for (const key of ["player1wall", "player1capborder"]) {
    expect(before, key).not.toHaveProperty(key);
  }
  const stone = textureDefaults("stone", "piece");
  const pairs = [
    ["flatEdge", "cap", ["wall", "special"]],
    ["cap", "flatEdge", ["wall", "special"]],
    ["capBorder", "flatBorder", ["capborder", "border"]],
    ["flatBorder", "capBorder", ["capborder", "border"]],
  ];
  for (const [open, other, colors] of pairs) {
    const set = emptyMaterialSet();
    set.players[1][open] = stone;
    set.players[1][other] = stone;
    await setUI(page, "board3DMaterials", set);
    await openMaterials(page);
    await chooseSlot(page, open);
    await expect(editing(page).locator("[data-material-linked]")).toBeVisible();
    await expect(linkedToggle(page)).toHaveAttribute("aria-checked", "true");
    await chooseTexture(page, "Glass");
    const keys = [1, 2].flatMap((n) => colors.map((c) => `player${n}${c}`));
    await expect
      .poll(async () => {
        const now = await colorsNow();
        return keys.map((key) => now[key]);
      }, `${open} with ${other}`)
      .toEqual(keys.map(() => expect.stringMatching(/80$/)));
    // (the follower written as the colour it follows, at its alpha)
    const now = await colorsNow();
    [1, 2].forEach((n) =>
      expect(now[`player${n}${colors[0]}`], `${open} with ${other}`).toBe(
        now[`player${n}${colors[1]}`]
      )
    );
    await resetDialog(page);
    await expect.poll(colorsNow, `${open} with ${other}`).toEqual(before);
    await closeMaterials(page);
  }
  // Unlinked, Capstones alone: the Wall pinned as it was drawn
  const set = emptyMaterialSet();
  set.players[1].flatEdge = stone;
  set.players[1].cap = stone;
  await setUI(page, "board3DMaterials", set);
  await openMaterials(page);
  await chooseSlot(page, "cap");
  await unlink(page);
  await chooseTexture(page, "Glass");
  await expect
    .poll(() => store(page, "state.ui.theme.colors.player1special"))
    .toMatch(/80$/);
  expect(await store(page, "state.ui.theme.colors.player1wall")).toBe(
    before.player1special
  );
  await resetDialog(page);
  await expect.poll(colorsNow).toEqual(before);
  await closeMaterials(page);
});

// A colour the theme itself makes see-through stays so, through either of
// Reset's choices: only the editor's changes are put back
test("Reset leaves glass the theme's own see-through colours", async ({
  page,
}) => {
  await saveCopy(
    page,
    "classic",
    { player2flat: "#546e7a80" },
    { materials: { all: { texture: "wood" } } }
  );
  const before = await glassColors(page, PIECE_COLORS);
  for (const [item, texture] of [
    ["Reset to the Theme's Materials", "Wood"],
    ["Reset to Defaults", "Painted"],
  ]) {
    await openMaterials(page);
    // (my materials: the theme's are where Reset may take them from)
    await chooseTarget(page, "mine");
    // Flats are glass already (Player 2's colour): less see-through, then
    // Capstones made glass
    await chooseSlot(page, "flat");
    expect(await textureShown(page)).toBe("Glass");
    await setSlider(page, "opacity", 0.2);
    await chooseSlot(page, "cap");
    await chooseTexture(page, "Glass");
    await expect
      .poll(() => store(page, "state.ui.theme.colors.player1special"))
      .toMatch(/80$/);
    await resetDialog(page, item);
    await expect
      .poll(() => glassColors(page, PIECE_COLORS), item)
      .toEqual(before);
    expect(await textureShown(page), item).toBe(texture);
    await chooseSlot(page, "flat");
    expect(await textureShown(page), item).toBe("Glass");
    await closeMaterials(page);
  }
});

// The scene with it: the glass gone with the colour, at once
test("Reset makes a glass part solid in the scene", async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await sceneQuality(page);
  await resetView3D(page);
  await topView(page).enter3D();
  await sceneAtRest(page);
  const glassMeshes = () =>
    page.evaluate(() => window.__vm.BoardScene.scene.stats().glass.meshes);
  expect(await glassMeshes()).toBe(0);
  await openMaterials(page);
  await chooseSlot(page, "flat");
  await chooseTexture(page, "Glass");
  await expect.poll(glassMeshes).toBeGreaterThan(0);
  await resetDialog(page);
  await expect.poll(glassMeshes).toBe(0);
  await closeMaterials(page);
});

// The theme's materials are a starting point: Reset offers them when the
// theme has some, else it is the plain Reset
test("Reset offers the theme's materials when it has them", async ({
  page,
}) => {
  const reset = () =>
    dialog(page).getByRole("button", { name: "Reset", exact: true });
  const confirm = () =>
    page.locator(".q-dialog").getByRole("button", { name: "OK" }).click();
  const menuItem = (name) =>
    page.locator(".q-menu .q-item").filter({ hasText: name });
  // classic has none: the plain Reset
  await setUI(page, "board3DMaterials", {
    ...emptyMaterialSet(),
    all: { texture: "metal" },
  });
  await openMaterials(page);
  await reset().click();
  await expect(menuItem("Reset to the Theme's Materials")).toHaveCount(0);
  await confirm();
  await expect.poll(() => materials(page)).toEqual(emptyMaterialSet());
  await closeMaterials(page);

  // A theme with materials: a menu of both
  await saveCopy(
    page,
    "classic",
    {},
    { materials: { all: { texture: "wood" } } }
  );
  await setUI(page, "board3DMaterials", {
    ...emptyMaterialSet(),
    all: { texture: "metal" },
  });
  await openMaterials(page);
  await chooseTarget(page, "mine");
  await reset().click();
  await menuItem("Reset to the Theme's Materials").click();
  await confirm();
  await expect
    .poll(async () => (await materials(page)).all)
    .toEqual({ texture: "wood" });
  await reset().click();
  await menuItem("Reset to Defaults").click();
  await confirm();
  await expect.poll(() => materials(page)).toEqual(emptyMaterialSet());
  await closeMaterials(page);

  // Settings keeps one item, which opens the editor
  await page.evaluate(async () => {
    await window.app.$router.push("/settings/board/scene3d").catch(() => {});
  });
  const settings = page.locator(".settings-dialog");
  await expect(settings).toBeVisible();
  await expect(settings).toContainText("The theme's materials are shown");
  await expect(
    settings.getByRole("button", { name: "Copy the Theme's Materials" })
  ).toHaveCount(0);
  await settings.locator("[data-edit-materials]").click();
  await expect(dialog(page)).toBeVisible();
  await closeMaterials(page, "/settings/board/scene3d");
  // From the keyboard too
  await settings.locator("[data-edit-materials]").focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
  await closeMaterials(page, "/settings/board/scene3d");
});

// Show My Materials (task 44): Never, If Theme Has None (the default) or
// Always, as three buttons
const MY_CHOICES = {
  never: "Never",
  unset: "If Theme Has None",
  always: "Always",
};
const myChoice = (root, value) =>
  root
    .locator('[data-setting="ui:board3DMyMaterials"]')
    .getByRole("button", { name: MY_CHOICES[value], exact: true });
const myChosen = async (root) => {
  for (const value of Object.keys(MY_CHOICES)) {
    if ((await myChoice(root, value).getAttribute("aria-pressed")) === "true") {
      return value;
    }
  }
  return null;
};

test("Show My Materials chooses whose materials show", async ({ page }) => {
  const id = await saveCopy(
    page,
    "classic",
    {},
    { materials: { all: { texture: "wood" } } }
  );
  await setUI(page, "board3DMaterials", {
    ...emptyMaterialSet(),
    all: { texture: "metal" },
  });
  const board1 = () => store(page, 'getters["ui/materials"].board1.texture');
  expect(await board1()).toBe("wood");
  await page.evaluate(async () => {
    await window.app.$router.push("/settings/board/scene3d").catch(() => {});
  });
  const settings = page.locator(".settings-dialog");
  expect(await myChosen(settings)).toBe("unset");
  // Named for what it does, apart from the theme editor's Use My
  // Materials, which copies mine into the theme
  await expect(
    settings.locator('[data-setting="ui:board3DMyMaterials"]')
  ).toContainText("Show My Materials");
  await expect(
    settings.locator('[data-setting="ui:board3DMyMaterials"]')
  ).not.toContainText("Use My Materials");
  // Always: mine over the theme's
  await myChoice(settings, "always").click();
  await expect
    .poll(() => store(page, "state.ui.board3DMyMaterials"))
    .toBe("always");
  expect(await board1()).toBe("metal");
  await expect(settings).not.toContainText("The theme's materials are shown");
  // Never: the theme's own, which it has
  await myChoice(settings, "never").click();
  await expect
    .poll(() => store(page, "state.ui.board3DMyMaterials"))
    .toBe("never");
  expect(await board1()).toBe("wood");
  await expect(settings).toContainText("The theme's materials are shown");
  // On a theme without materials: none with Never, mine with If Theme Has
  // None
  await setUI(page, "themeID", "classic");
  expect(await board1()).toBe("none");
  await expect(settings).toContainText("No materials are shown");
  await myChoice(settings, "unset").click();
  await expect
    .poll(() => store(page, "state.ui.board3DMyMaterials"))
    .toBe("unset");
  expect(await board1()).toBe("metal");
  await expect(settings).not.toContainText("No materials are shown");
  await setUI(page, "themeID", id);
  expect(await board1()).toBe("wood");
});

// Kept across a reload, and its three buttons on one row within the
// dialog, at 360px wide and on a wide screen
test("Show My Materials fits at 360px and wide, and is kept", async ({
  page,
}) => {
  const viewport = page.viewportSize();
  const fits = (root) =>
    root.locator('[data-setting="ui:board3DMyMaterials"]').evaluate((row) => {
      const card = row.closest(".q-card") || document.body;
      const box = card.getBoundingClientRect();
      const buttons = [...row.querySelectorAll(".q-btn")].map((b) =>
        b.getBoundingClientRect()
      );
      return {
        count: buttons.length,
        inside: buttons.every(
          (b) => b.left >= box.left - 0.5 && b.right <= box.right + 0.5
        ),
        oneRow: new Set(buttons.map((b) => Math.round(b.top))).size === 1,
        // (every label whole: none cut short)
        whole: [...row.querySelectorAll(".q-btn .block")].every(
          (label) => label.scrollWidth <= label.clientWidth + 0.5
        ),
        scrolls: row.scrollWidth > row.clientWidth + 0.5,
      };
    });
  try {
    for (const size of [
      { width: 360, height: 740 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(size);
      await page.evaluate(async () => {
        await window.app.$router
          .push("/settings/board/scene3d")
          .catch(() => {});
      });
      const settings = page.locator(".settings-dialog");
      await expect(myChoice(settings, "never")).toBeVisible();
      expect(await fits(settings), `${size.width}`).toEqual({
        count: 3,
        inside: true,
        oneRow: true,
        whole: true,
        scrolls: false,
      });
      await page.evaluate(async () => {
        await window.app.$router.push("/").catch(() => {});
      });
    }
    // In the Materials dialog's line, at 360px: mine edited while the
    // theme's show
    await page.setViewportSize({ width: 360, height: 740 });
    await saveCopy(page, "classic", {}, { materials: WOOD });
    await openMaterials(page);
    await chooseTarget(page, "mine");
    await expect(myChoice(shownLine(page), "always")).toBeVisible();
    expect(await fits(shownLine(page)), "the dialog").toEqual({
      count: 3,
      inside: true,
      oneRow: true,
      whole: true,
      scrolls: false,
    });
    await closeMaterials(page);
    await setUI(page, "board3DMyMaterials", "never");
    await page.reload();
    await page.waitForFunction(() => window.app && window.app.$store);
    expect(await store(page, "state.ui.board3DMyMaterials")).toBe("never");
    await page.evaluate(async () => {
      await window.app.$router.push("/settings/board/scene3d").catch(() => {});
    });
    expect(await myChosen(page.locator(".settings-dialog"))).toBe("never");
  } finally {
    await setUI(page, "board3DMyMaterials", "unset");
    await page.setViewportSize(viewport);
  }
});

// The dialog edits my materials or the theme's ("My Materials" / "This
// Theme's"): it opens on the set that shows
const targetButton = (page, target) =>
  dialog(page).locator(`[data-material-target="${target}"]`);
const targetShown = (page) =>
  dialog(page)
    .locator('[data-material-target][aria-pressed="true"]')
    .getAttribute("data-material-target");
const chooseTarget = async (page, target) => {
  await targetButton(page, target).click();
  await expect(targetButton(page, target)).toHaveAttribute(
    "aria-pressed",
    "true"
  );
};
// The line saying the set edited is not the one that shows after
const shownLine = (page) => dialog(page).locator("[data-material-shown]");
const shownChoices = (page) =>
  shownLine(page).locator('[data-setting="ui:board3DMyMaterials"] .q-btn');
const board1 = (page) => store(page, 'getters["ui/materials"].board1.texture');
const WOOD = { ...emptyMaterialSet(), all: { texture: "wood" } };
const METAL = { ...emptyMaterialSet(), all: { texture: "metal" } };

// (task 25 fix round 3) Classic, the default theme, carries no materials:
// a fresh user, with none of their own, sees none on the 3D board, and the
// editor opens on My Materials, with no line about another set
test("a fresh user on Classic sees no theme materials, and the editor opens on My Materials", async ({
  page,
}) => {
  await setUI(page, "board3DMaterials", emptyMaterialSet());
  await setUI(page, "themeID", "classic");
  expect(
    await page.evaluate(() => window.app.$store.state.ui.theme.materials)
  ).toBeUndefined();
  expect(
    await page.evaluate(() => window.app.$store.getters["ui/materials"].board1)
  ).toMatchObject({ texture: "none" });
  await openMaterials(page);
  expect(await targetShown(page)).toBe("mine");
  await expect(shownLine(page)).toHaveCount(0);
  await closeMaterials(page);
});

// Stealth carries Craig's materials (fix round 3): a user on it with none
// of their own sees its metal board, and the editor opens on This Theme's.
// (The other tests take them away: helpers.js plainThemes.)
test("a user on Stealth sees its metal board, and the editor opens on This Theme's", async ({
  page,
}) => {
  await themeMaterials(page, "stealth", true);
  try {
    await setUI(page, "board3DMaterials", emptyMaterialSet());
    await setUI(page, "themeID", "stealth");
    expect(
      await page.evaluate(
        () => window.app.$store.getters["ui/materials"].board1
      )
    ).toMatchObject({ texture: "metal", layout: "seamless", angle: 90 });
    await openMaterials(page);
    expect(await targetShown(page)).toBe("theme");
    await chooseSlot(page, "board1");
    expect(await textureShown(page)).toBe("Metal");
    await closeMaterials(page);
  } finally {
    await setUI(page, "themeID", "classic");
    await themeMaterials(page, "stealth", false);
  }
});

test("the dialog opens on the set that shows", async ({ page }) => {
  // classic has none: mine
  await openMaterials(page);
  expect(await targetShown(page)).toBe("mine");
  await expect(shownLine(page)).toHaveCount(0);
  await closeMaterials(page);
  // A theme with materials: the theme's
  await saveCopy(page, "classic", {}, { materials: WOOD });
  await openMaterials(page);
  expect(await targetShown(page)).toBe("theme");
  await expect(shownLine(page)).toHaveCount(0);
  await closeMaterials(page);
  // Mine over the theme's: mine
  await setUI(page, "board3DMyMaterials", "always");
  await openMaterials(page);
  expect(await targetShown(page)).toBe("mine");
  await closeMaterials(page);
  // Never: the theme's, which it has
  await setUI(page, "board3DMyMaterials", "never");
  await openMaterials(page);
  expect(await targetShown(page)).toBe("theme");
  await expect(shownLine(page)).toHaveCount(0);
  await closeMaterials(page);
  // Never, on a theme without materials (none show): mine, shown while it
  // is open, with the line that none show after and the buttons that
  // would show them
  await setUI(page, "board3DMaterials", METAL);
  await setUI(page, "themeID", "classic");
  expect(await board1(page)).toBe("none");
  await openMaterials(page);
  expect(await targetShown(page)).toBe("mine");
  await expect.poll(() => board1(page)).toBe("metal");
  await expect(shownLine(page)).toContainText(
    "No materials show when this closes"
  );
  expect(await myChosen(shownLine(page))).toBe("never");
  await closeMaterials(page);
  expect(await board1(page)).toBe("none");
  // Opened from the theme editor: the theme's still
  await page.evaluate(async () => {
    await window.app.$router.push({ name: "theme" }).catch(() => {});
  });
  const themeEditor = page.locator(".theme-config .dialog-content");
  await expect(themeEditor).toBeVisible();
  await page.evaluate(async () => {
    await window.app.$router.push({ name: "theme-materials" }).catch(() => {});
  });
  await expect(dialog(page)).toBeVisible();
  expect(await targetShown(page)).toBe("theme");
  await closeMaterials(page, "/theme");
  await themeEditor.getByRole("button", { name: "Cancel" }).click();
  await expect(themeEditor).toHaveCount(0);
  // If Theme Has None and Always, on it: mine, which show
  for (const setting of ["unset", "always"]) {
    await setUI(page, "board3DMyMaterials", setting);
    await openMaterials(page);
    expect(await targetShown(page), setting).toBe("mine");
    await expect(shownLine(page)).toHaveCount(0);
    await closeMaterials(page);
  }
});

// (task 39 fix 1) The footer's Save, for the theme's materials
const footer = (page) => dialog(page).locator(".q-card__actions");
const saveButton = (page) => dialog(page).locator("[data-material-save-theme]");
const footerButton = (page, name) =>
  footer(page).getByRole("button", { name, exact: true });
// Whether the footer's Save is off: disabled, and flat (not filled)
const saveOff = (page) =>
  saveButton(page).evaluate(
    (button) =>
      button.disabled ||
      button.getAttribute("aria-disabled") === "true" ||
      button.classList.contains("disabled")
  );
const saveFlat = (page) =>
  saveButton(page).evaluate((button) =>
    button.classList.contains("q-btn--flat")
  );

// (task 39 fix 1, a) A theme of your own's materials, edited, are drawn at
// once and kept only by Save, as the theme editor's changes are
test("This Theme's, on a theme of your own, is kept on Save", async ({
  page,
}) => {
  const id = await saveCopy(page, "classic");
  await setUI(page, "board3DMaterials", METAL);
  expect(await board1(page)).toBe("metal");
  await openMaterials(page);
  expect(await targetShown(page)).toBe("mine");
  await chooseTarget(page, "theme");
  // The theme has none yet: the board shows none while it is edited, and a
  // line says mine show after
  await expect.poll(() => board1(page)).toBe("none");
  await expect(shownLine(page)).toContainText(/no materials/i);
  await expect(shownChoices(page)).toHaveCount(0);
  await chooseSlot(page, "all");
  await chooseTexture(page, "Wood");
  // Drawn, not kept
  await expect
    .poll(() => store(page, "state.ui.theme.materials"))
    .toEqual(normalizeMaterialSet(WOOD));
  await expect.poll(() => board1(page)).toBe("wood");
  expect((await savedTheme(page, id)).materials).toBeUndefined();
  // Mine left as they were
  expect(await materials(page)).toEqual(normalizeMaterialSet(METAL));
  await expect(shownLine(page)).toHaveCount(0);
  // Back to mine: the board shows mine while they are edited; the theme's
  // edit still waits for Save
  await chooseTarget(page, "mine");
  await expect.poll(() => board1(page)).toBe("metal");
  await expect(shownLine(page)).toContainText(/theme's materials show/i);
  await chooseSlot(page, "all");
  expect(await textureShown(page)).toBe("Metal");
  expect((await savedTheme(page, id)).materials).toBeUndefined();
  await chooseTarget(page, "theme");
  // Saved: kept, and the dialog closed
  expect(await saveOff(page)).toBe(false);
  await saveButton(page).click();
  await expect(dialog(page)).toHaveCount(0);
  // (Save never asks)
  await expect(discardQuestion(page)).toHaveCount(0);
  await expect
    .poll(async () => (await savedTheme(page, id)).materials)
    .toEqual(normalizeMaterialSet(WOOD));
  expect(await store(page, "state.ui.theme.materials")).toEqual(
    normalizeMaterialSet(WOOD)
  );
  expect(await board1(page)).toBe("wood");
  expect(await store(page, "state.themeEditor.editors")).toEqual([]);
});

// The editor closed `way`: its footer's Cancel, its header's X, or Escape
// from inside it
const closeBy = async (page, way) => {
  if (way === "Cancel") {
    await footerButton(page, "Cancel").click();
  } else if (way === "Escape") {
    await toList(page);
    await targetButton(page, "theme").focus();
    await page.keyboard.press("Escape");
  } else {
    // (first in the header's reversed row of buttons: DialogHeader.vue)
    await dialog(page)
      .locator("header .q-item__section--top .q-btn")
      .first()
      .click();
  }
};

// (task 39 fix 1, b; task 63) Any close but Save, with the theme's
// materials or the colours Glass wrote unsaved, asks first. Cancel in the
// question: the editor open, its changes drawn. Discard: the board and
// the stored theme as saved
for (const way of ["Cancel", "the close button", "Escape"]) {
  test(`This Theme's, closed by ${way}, asks, then is put back`, async ({
    page,
  }) => {
    const id = await saveCopy(page, "classic", {}, { materials: WOOD });
    const special = await store(page, "state.ui.theme.colors.player1special");
    await openMaterials(page);
    expect(await targetShown(page)).toBe("theme");
    await chooseSlot(page, "all");
    await chooseTexture(page, "Stone");
    await chooseSlot(page, "cap");
    await chooseTexture(page, "Glass");
    await expect
      .poll(() => store(page, "state.ui.theme.colors.player1special"))
      .toMatch(/80$/);
    await expect.poll(() => board1(page)).toBe("stone");
    const glass = await store(page, "state.ui.theme.colors.player1special");
    // Asked; Cancel in the question leaves the editor open, as it was
    await closeBy(page, way);
    await expect(discardQuestion(page)).toBeVisible();
    await expect(discardQuestion(page)).toContainText("Confirm");
    await discardQuestion(page).getByRole("button", { name: "Cancel" }).click();
    await expect(discardQuestion(page)).toHaveCount(0);
    await expect(dialog(page)).toBeVisible();
    expect(await board1(page)).toBe("stone");
    expect(await store(page, "state.ui.theme.colors.player1special")).toBe(
      glass
    );
    expect(await saveOff(page)).toBe(false);
    // Asked again; Discard closes it, its changes taken back
    await closeBy(page, way);
    await expect(discardQuestion(page)).toBeVisible();
    await discardQuestion(page)
      .getByRole("button", { name: "Discard" })
      .click();
    await expect(discardQuestion(page)).toHaveCount(0);
    await expect(dialog(page)).toHaveCount(0);
    await expect
      .poll(() => page.evaluate(() => window.app.$router.currentRoute.path))
      .toBe("/");
    await expect.poll(() => board1(page)).toBe("wood");
    expect(await store(page, "state.ui.theme.materials")).toEqual(
      normalizeMaterialSet(WOOD)
    );
    expect(await store(page, "state.ui.theme.colors.player1special")).toBe(
      special
    );
    const saved = await savedTheme(page, id);
    expect(saved.materials).toEqual(normalizeMaterialSet(WOOD));
    expect(saved.colors.player1special).toBe(special);
  });

  // (task 63) Nothing unsaved: closed at once
  test(`This Theme's, unchanged, closed by ${way}, closes at once`, async ({
    page,
  }) => {
    await saveCopy(page, "classic", {}, { materials: WOOD });
    await openMaterials(page);
    expect(await targetShown(page)).toBe("theme");
    await chooseSlot(page, "all");
    await closeBy(page, way);
    await expect(dialog(page)).toHaveCount(0);
    await expect(discardQuestion(page)).toHaveCount(0);
    await expect
      .poll(() => page.evaluate(() => window.app.$router.currentRoute.path))
      .toBe("/");
  });
}

// (task 63) Leaving its route (Back, another dialog, a link) with unsaved
// changes asks too: Cancel in the question keeps the editor and its route;
// Discard goes, its changes taken back
test("This Theme's, left by a route change, asks first", async ({ page }) => {
  const id = await saveCopy(page, "classic", {}, { materials: WOOD });
  await openMaterials(page);
  expect(await targetShown(page)).toBe("theme");
  await chooseSlot(page, "all");
  await chooseTexture(page, "Stone");
  await expect.poll(() => board1(page)).toBe("stone");
  const leave = () =>
    page.evaluate(() => {
      window.app.$router.push("/").catch(() => {});
    });
  await leave();
  await expect(discardQuestion(page)).toBeVisible();
  await discardQuestion(page).getByRole("button", { name: "Cancel" }).click();
  await expect(discardQuestion(page)).toHaveCount(0);
  await expect(dialog(page)).toBeVisible();
  expect(await page.evaluate(() => window.app.$router.currentRoute.name)).toBe(
    "materials"
  );
  expect(await board1(page)).toBe("stone");
  await leave();
  await expect(discardQuestion(page)).toBeVisible();
  await discardQuestion(page).getByRole("button", { name: "Discard" }).click();
  await expect(discardQuestion(page)).toHaveCount(0);
  await expect(dialog(page)).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.app.$router.currentRoute.path))
    .toBe("/");
  await expect.poll(() => board1(page)).toBe("wood");
  expect((await savedTheme(page, id)).materials).toEqual(
    normalizeMaterialSet(WOOD)
  );
});

// (task 63 fix round 1) The history through the question: where the page
// is (its route, and the history entry, by vue-router's key), and how long
// the history is
const historyAt = (page) =>
  page.evaluate(() => ({
    path: window.app.$router.currentRoute.path,
    key: window.history.state && window.history.state.key,
    length: window.history.length,
  }));
// This Theme's on a theme of your own, opened from "/", Stone on
// Everything: unsaved, the list shown. Where the history was at "/", and
// then
const openChanged = async (page) => {
  const id = await saveCopy(page, "classic", {}, { materials: WOOD });
  const home = await historyAt(page);
  await openMaterials(page);
  expect(await targetShown(page)).toBe("theme");
  await chooseSlot(page, "all");
  await chooseTexture(page, "Stone");
  await expect.poll(() => board1(page)).toBe("stone");
  // (back on the list: Back from a part's page pushed over it returns to it)
  await toList(page);
  await expect
    .poll(() => page.evaluate(() => window.app.$route.params.part || null))
    .toBe(null);
  const opened = await historyAt(page);
  return { id, home, opened };
};
// Closed, its changes taken back, on the entry it opened from, the history
// no longer than it was once it opened: nothing before "/", nothing left
// to go forward to the editor by
const closedAt = async (page, { id, home, opened }) => {
  await expect(dialog(page)).toHaveCount(0);
  await expect
    .poll(() => historyAt(page))
    .toMatchObject({
      path: "/",
      key: home.key,
    });
  expect((await historyAt(page)).length).toBeLessThanOrEqual(opened.length);
  await expect.poll(() => board1(page)).toBe("wood");
  expect((await savedTheme(page, id)).materials).toEqual(
    normalizeMaterialSet(WOOD)
  );
  expect(await store(page, "state.themeEditor.editors")).toEqual([]);
};

// (I-1) Back answered Cancel leaves the editor on an entry of its own
// still: a part page and Back, then a close (Back, or its Cancel) answered
// Discard, return to "/", not before it
for (const end of ["Back", "Cancel"]) {
  test(`Back answered Cancel, then a part page and Back, then ${end} and Discard`, async ({
    page,
  }) => {
    const opened = await openChanged(page);
    const route = () =>
      page.evaluate(() => window.app.$router.currentRoute.name);
    await page.goBack();
    await expect(discardQuestion(page)).toBeVisible();
    await discardQuestion(page).getByRole("button", { name: "Cancel" }).click();
    await expect(discardQuestion(page)).toHaveCount(0);
    await expect(dialog(page)).toBeVisible();
    expect(await route()).toBe("materials");
    expect(await board1(page)).toBe("stone");
    // A part's page pushed, and Back to the list: not asked
    await page.evaluate(async () => {
      await window.app.$router
        .push({ name: "materials", params: { part: "cap" } })
        .catch(() => {});
    });
    await expect(editing(page)).toHaveAttribute("data-material-editing", "cap");
    await page.goBack();
    await expect
      .poll(() => page.evaluate(() => window.app.$route.params.part || null))
      .toBe(null);
    await expect(discardQuestion(page)).toHaveCount(0);
    // Closed, Discard
    if (end === "Back") {
      await page.goBack();
    } else {
      await footerButton(page, "Cancel").click();
    }
    await discard(page);
    await closedAt(page, opened);
  });
}

// (I-3) Back twice while the question is open: one question; Discard
// closes it, on the entry it opened from; Cancel leaves it as it was,
// asking again on its next close
// (fix round 2, N-1) Forward, from the editor back over another dialog,
// asks as Back does. Cancel: the history as it was, and a close lands on
// "/"; Discard: the dialog Forward went to, the changes taken back
for (const answer of ["Cancel", "Discard"]) {
  test(`Forward, then ${answer}`, async ({ page }) => {
    const viewport = page.viewportSize();
    // (the parts beside the editor: a part opened in the list's place, no
    // page of its own in the history)
    await page.setViewportSize({ width: 1440, height: 900 });
    try {
      const id = await saveCopy(page, "classic", {}, { materials: WOOD });
      const home = await historyAt(page);
      await openMaterials(page);
      // Another dialog over it (nothing unsaved yet), and Back to it
      await page.evaluate(async () => {
        await window.app.$router.push("/help").catch(() => {});
      });
      await expect(dialog(page)).toHaveCount(0);
      await expect.poll(async () => (await historyAt(page)).path).toBe("/help");
      const help = await historyAt(page);
      await page.goBack();
      await expect(dialog(page)).toBeVisible();
      await expect(
        page.locator('.materials-config [class*="-enter-active"]')
      ).toHaveCount(0);
      expect(await targetShown(page)).toBe("theme");
      await partRow(page, "all").click();
      await chooseTexture(page, "Stone");
      await expect.poll(() => board1(page)).toBe("stone");
      const opened = await historyAt(page);
      // (Forward goes to the dialog)
      expect(opened.length).toBe(help.length);
      await page.goForward();
      await expect(discardQuestion(page)).toBeVisible();
      if (answer === "Cancel") {
        await discardQuestion(page)
          .getByRole("button", { name: "Cancel" })
          .click();
        await expect(discardQuestion(page)).toHaveCount(0);
        await expect(dialog(page)).toBeVisible();
        // The history as it was: the same entry, no longer
        await expect.poll(() => historyAt(page)).toEqual(opened);
        expect(await board1(page)).toBe("stone");
        await closeMaterials(page, "/", { asks: true });
        await closedAt(page, { id, home, opened });
      } else {
        await discard(page);
        await expect(dialog(page)).toHaveCount(0);
        await expect.poll(() => historyAt(page)).toEqual(help);
        await expect.poll(() => board1(page)).toBe("wood");
        expect((await savedTheme(page, id)).materials).toEqual(
          normalizeMaterialSet(WOOD)
        );
        expect(await store(page, "state.themeEditor.editors")).toEqual([]);
      }
    } finally {
      await page.setViewportSize(viewport);
    }
  });
}

// (fix round 2, N-1) A jump of two entries back (the history menu), from
// a part's page over the list: Cancel puts the history back as it was, the
// part's page shown; Back then returns to the list, unasked, and a close
// lands on "/"
test("A jump back two entries, then Cancel", async ({ page }) => {
  const opened = await openChanged(page);
  await page.evaluate(async () => {
    await window.app.$router
      .push({ name: "materials", params: { part: "cap" } })
      .catch(() => {});
  });
  // (the page's slide over)
  await expect(
    dialog(page).locator(".material-forward-enter-active")
  ).toHaveCount(0);
  await expect(editing(page)).toHaveAttribute("data-material-editing", "cap");
  const onPart = await historyAt(page);
  await page.evaluate(() => window.history.go(-2));
  await expect(discardQuestion(page)).toBeVisible();
  await discardQuestion(page).getByRole("button", { name: "Cancel" }).click();
  await expect(discardQuestion(page)).toHaveCount(0);
  await expect.poll(() => historyAt(page)).toEqual(onPart);
  await expect(editing(page)).toHaveAttribute("data-material-editing", "cap");
  expect(await board1(page)).toBe("stone");
  await page.goBack();
  await expect
    .poll(() => page.evaluate(() => window.app.$route.params.part || null))
    .toBe(null);
  await expect(discardQuestion(page)).toHaveCount(0);
  await expect.poll(() => historyAt(page)).toEqual(opened.opened);
  await closeMaterials(page, "/", { asks: true });
  await closedAt(page, opened);
});

for (const answer of ["Discard", "Cancel"]) {
  test(`Back, Back, then ${answer}`, async ({ page }) => {
    const opened = await openChanged(page);
    await page.goBack();
    await expect(discardQuestion(page)).toBeVisible();
    await page.goBack();
    await expect(discardQuestion(page)).toHaveCount(1);
    if (answer === "Discard") {
      await discard(page);
    } else {
      await discardQuestion(page)
        .getByRole("button", { name: "Cancel" })
        .click();
      await expect(discardQuestion(page)).toHaveCount(0);
      await expect(dialog(page)).toBeVisible();
      expect(
        await page.evaluate(() => window.app.$router.currentRoute.name)
      ).toBe("materials");
      expect(await board1(page)).toBe("stone");
      // (asked again: nothing left set by the question)
      await closeMaterials(page, "/", { asks: true });
    }
    await closedAt(page, opened);
  });
}

// (M-2) A way out while the question is open: Back while Cancel's question
// is open asks nothing more, and Discard closes it as Cancel does
test("Back while the question is open, then Discard", async ({ page }) => {
  const opened = await openChanged(page);
  await footerButton(page, "Cancel").click();
  await expect(discardQuestion(page)).toBeVisible();
  await page.goBack();
  await expect(discardQuestion(page)).toHaveCount(1);
  await expect(dialog(page)).toBeVisible();
  await discard(page);
  await closedAt(page, opened);
});

// (M-2) Shift+M closes it as its Cancel does: asked first
test("Shift+M asks first", async ({ page }) => {
  const opened = await openChanged(page);
  await toList(page);
  await targetButton(page, "theme").focus();
  await page.keyboard.press("Shift+M");
  await expect(discardQuestion(page)).toBeVisible();
  await discardQuestion(page).getByRole("button", { name: "Cancel" }).click();
  await expect(discardQuestion(page)).toHaveCount(0);
  await expect(dialog(page)).toBeVisible();
  expect(await board1(page)).toBe("stone");
  await targetButton(page, "theme").focus();
  await page.keyboard.press("Shift+M");
  await discard(page);
  await closedAt(page, opened);
});

// (task 39 fix 1, c) Reset to the Saved Materials, and Save, are off while
// nothing differs from the theme as saved; on after an edit; off again once
// Reset puts the saved set back
test("Reset and Save are off while nothing is unsaved", async ({ page }) => {
  const id = await saveCopy(page, "classic", {}, { materials: WOOD });
  await openMaterials(page);
  expect(await targetShown(page)).toBe("theme");
  expect(await saveOff(page)).toBe(true);
  expect(await saveFlat(page)).toBe(true);
  expect(await savedItemOff(page)).toBe(true);
  await chooseSlot(page, "all");
  await chooseTexture(page, "Metal");
  await expect.poll(() => saveOff(page)).toBe(false);
  expect(await saveFlat(page)).toBe(false);
  expect(await savedItemOff(page)).toBe(false);
  await resetDialog(page, "Reset to the Saved Materials");
  await expect.poll(() => board1(page)).toBe("wood");
  expect(await textureShown(page)).toBe("Wood");
  await expect.poll(() => saveOff(page)).toBe(true);
  expect(await saveFlat(page)).toBe(true);
  expect(await savedItemOff(page)).toBe(true);
  expect((await savedTheme(page, id)).materials).toEqual(
    normalizeMaterialSet(WOOD)
  );
  await closeMaterials(page);
});

// (task 39 fix 1, d) On a phone, Materials is unmounted while the Theme
// editor shows in its place: back again, its edit is still unsaved, and
// Reset still puts the saved set back
test("on a phone, an edit stays unsaved across the Theme editor", async ({
  page,
}) => {
  const viewport = page.viewportSize();
  const id = await saveCopy(page, "classic", {}, { materials: WOOD });
  await page.setViewportSize({ width: 400, height: 800 });
  try {
    await openMaterials(page);
    expect(await targetShown(page)).toBe("theme");
    await chooseSlot(page, "all");
    await chooseTexture(page, "Metal");
    await expect.poll(() => board1(page)).toBe("metal");
    const other = (selector) =>
      page.locator(`${selector} .dialog-content [data-editor-other]`);
    await other(".materials-config").click();
    await expect(page.locator(".theme-config .dialog-content")).toBeVisible();
    await expect(dialog(page)).toHaveCount(0);
    await expect(
      page.locator('.q-dialog [class*="-enter-active"]')
    ).toHaveCount(0);
    await other(".theme-config").click();
    await expect(dialog(page)).toBeVisible();
    await expect(
      page.locator('.q-dialog [class*="-enter-active"]')
    ).toHaveCount(0);
    // Still unsaved
    expect(await board1(page)).toBe("metal");
    expect((await savedTheme(page, id)).materials).toEqual(
      normalizeMaterialSet(WOOD)
    );
    expect(await saveOff(page)).toBe(false);
    expect(await savedItemOff(page)).toBe(false);
    await resetDialog(page, "Reset to the Saved Materials");
    await expect.poll(() => board1(page)).toBe("wood");
    await expect.poll(() => saveOff(page)).toBe(true);
  } finally {
    await page.setViewportSize(viewport);
  }
});

// (task 39 fix 1, f) My Materials, a setting, keep each change at once:
// no Save, the footer's Close
test("My Materials are kept at once, with no Save", async ({ page }) => {
  await saveCopy(page, "classic");
  await openMaterials(page);
  expect(await targetShown(page)).toBe("mine");
  await expect(saveButton(page)).toHaveCount(0);
  await chooseSlot(page, "all");
  await chooseTexture(page, "Wood");
  await expect
    .poll(async () => (await materials(page)).all)
    .toEqual({ texture: "wood" });
  await expect(saveButton(page)).toHaveCount(0);
  await expect(footerButton(page, "Close")).toBeVisible();
  await expect(footerButton(page, "Cancel")).toHaveCount(0);
  await closeMaterials(page);
  expect((await materials(page)).all).toEqual({ texture: "wood" });
});

// (task 39 fix 2) Glass's colours are the theme's, whichever set is
// viewed: on My Materials they wait for Save too, while My Materials' own
// values are kept at once. Cancel takes back the colours only, and the
// part is not glass again.
const PLAIN_CAP = /^#[0-9a-f]{6}$/;
for (const end of ["Cancel", "Save"]) {
  test(`Glass on My Materials, on a theme of your own, waits for Save: ${end}`, async ({
    page,
  }) => {
    const id = await saveCopy(page, "classic");
    const special = await store(page, "state.ui.theme.colors.player1special");
    // (opaque to begin with)
    expect(special).toMatch(PLAIN_CAP);
    await openMaterials(page);
    expect(await targetShown(page)).toBe("mine");
    // My Materials alone: kept at once, Close
    await chooseSlot(page, "flat");
    await chooseTexture(page, "Wood");
    await expect
      .poll(async () => (await materials(page)).players[1].flat)
      .toEqual(expect.objectContaining({ texture: "wood" }));
    await expect(saveButton(page)).toHaveCount(0);
    await expect(footerButton(page, "Close")).toBeVisible();
    // Glass on Capstones: drawn, the stored theme as it was, Cancel and
    // Save
    await chooseSlot(page, "cap");
    await chooseTexture(page, "Glass");
    await expect
      .poll(() => store(page, "state.ui.theme.colors.player1special"))
      .toMatch(/80$/);
    const glass = await store(page, "state.ui.theme.colors.player1special");
    await expect(footerButton(page, "Cancel")).toBeVisible();
    await expect(footerButton(page, "Close")).toHaveCount(0);
    await expect.poll(() => saveOff(page)).toBe(false);
    expect((await savedTheme(page, id)).colors.player1special).toBe(special);
    if (end === "Cancel") {
      // (asked first, with changes to the theme unsaved: task 63)
      await footerButton(page, "Cancel").click();
      await discard(page);
      await expect(dialog(page)).toHaveCount(0);
      expect(await store(page, "state.ui.theme.colors.player1special")).toBe(
        special
      );
      expect((await savedTheme(page, id)).colors.player1special).toBe(special);
      // The Capstones not glass again
      await openMaterials(page);
      await chooseSlot(page, "cap");
      expect(await textureShown(page)).not.toBe("Glass");
      await expect(saveButton(page)).toHaveCount(0);
    } else {
      await saveButton(page).click();
      await expect(dialog(page)).toHaveCount(0);
      await expect
        .poll(async () => (await savedTheme(page, id)).colors.player1special)
        .toBe(glass);
      expect(await store(page, "state.ui.theme.colors.player1special")).toBe(
        glass
      );
      await openMaterials(page);
      await chooseSlot(page, "cap");
      expect(await textureShown(page)).toBe("Glass");
    }
    // My Materials' Wood kept either way
    expect((await materials(page)).players[1].flat).toEqual(
      expect.objectContaining({ texture: "wood" })
    );
    await closeMaterials(page);
  });
}

// (task 39 fix 2, c) This Theme's edit unsaved, then Glass from My
// Materials: one unsaved change of the theme's, Cancel taking back both,
// Save keeping both
for (const end of ["Cancel", "Save"]) {
  test(`This Theme's edit, then Glass from My Materials: ${end} takes both`, async ({
    page,
  }) => {
    const id = await saveCopy(page, "classic", {}, { materials: WOOD });
    const special = await store(page, "state.ui.theme.colors.player1special");
    await openMaterials(page);
    expect(await targetShown(page)).toBe("theme");
    await chooseSlot(page, "all");
    await chooseTexture(page, "Stone");
    await expect.poll(() => board1(page)).toBe("stone");
    await chooseTarget(page, "mine");
    await chooseSlot(page, "cap");
    await chooseTexture(page, "Glass");
    await expect
      .poll(() => store(page, "state.ui.theme.colors.player1special"))
      .toMatch(/80$/);
    const glass = await store(page, "state.ui.theme.colors.player1special");
    // Nothing kept yet
    let saved = await savedTheme(page, id);
    expect(saved.colors.player1special).toBe(special);
    expect(saved.materials).toEqual(normalizeMaterialSet(WOOD));
    await expect(footerButton(page, "Cancel")).toBeVisible();
    if (end === "Cancel") {
      // (asked first, with changes to the theme unsaved: task 63)
      await footerButton(page, "Cancel").click();
      await discard(page);
      await expect(dialog(page)).toHaveCount(0);
      expect(await store(page, "state.ui.theme.colors.player1special")).toBe(
        special
      );
      expect(await store(page, "state.ui.theme.materials")).toEqual(
        normalizeMaterialSet(WOOD)
      );
      saved = await savedTheme(page, id);
      expect(saved.colors.player1special).toBe(special);
      expect(saved.materials).toEqual(normalizeMaterialSet(WOOD));
    } else {
      await saveButton(page).click();
      await expect(dialog(page)).toHaveCount(0);
      await expect
        .poll(async () => (await savedTheme(page, id)).colors.player1special)
        .toBe(glass);
      expect((await savedTheme(page, id)).materials.all.texture).toBe("stone");
      expect(await store(page, "state.ui.theme.colors.player1special")).toBe(
        glass
      );
    }
  });
}

// (task 39 fix 2, d) On a built-in theme, as before: Glass from My
// Materials waits for the name bar, and Cancel takes it back
test("Glass on My Materials, on a built-in theme, waits for the name bar", async ({
  page,
}) => {
  const themes = await store(page, "state.ui.themes");
  const special = await store(page, "state.ui.theme.colors.player1special");
  await openMaterials(page);
  expect(await targetShown(page)).toBe("mine");
  await chooseSlot(page, "cap");
  await chooseTexture(page, "Glass");
  await expect
    .poll(() => store(page, "state.ui.theme.colors.player1special"))
    .toMatch(/80$/);
  await expect(dialog(page).locator("[data-material-save]")).toBeVisible();
  await expect(saveButton(page)).toHaveCount(0);
  // (asked first, with changes to the theme unsaved: task 63)
  await footerButton(page, "Cancel").click();
  await discard(page);
  await expect(dialog(page)).toHaveCount(0);
  expect(await store(page, "state.ui.theme.colors.player1special")).toBe(
    special
  );
  expect(await store(page, "state.ui.themes")).toEqual(themes);
});

// (final m9) Drawn on every step of a drag; nothing written to the stored
// themes till Save, which writes them once
test("a drag on This Theme's is drawn at each step and kept on Save", async ({
  page,
}) => {
  const id = await saveCopy(page, "classic");
  await openMaterials(page);
  await chooseTarget(page, "theme");
  await chooseSlot(page, "all");
  // Each write of the stored themes counted
  await page.evaluate(() => {
    window.__themeWrites = 0;
    const setItem = Storage.prototype.setItem;
    window.__setItem = setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "themes") {
        window.__themeWrites++;
      }
      return setItem.call(this, key, value);
    };
  });
  const writes = () => page.evaluate(() => window.__themeWrites);
  const drawn = () =>
    store(
      page,
      "state.ui.theme.materials && state.ui.theme.materials.all.roughness"
    );
  try {
    const thumb = slider(page, "roughness");
    await thumb.scrollIntoViewIfNeeded();
    const box = await thumb.boundingBox();
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + 0.5, y);
    await page.mouse.down();
    // Each step drawn before the next
    const steps = [];
    for (let i = 1; i <= 10; i++) {
      await page.mouse.move(box.x + (box.width - 0.5) * (i / 10), y);
      const value = await sliderValue(page, "roughness");
      await expect.poll(drawn).toBe(value);
      steps.push(value);
    }
    expect(new Set(steps).size).toBeGreaterThan(5);
    expect(await writes()).toBe(0);
    expect((await savedTheme(page, id)).materials).toBeUndefined();
    await page.mouse.up();
    // Let go: still nothing kept
    await expect.poll(() => saveOff(page)).toBe(false);
    expect(await writes()).toBe(0);
    expect((await savedTheme(page, id)).materials).toBeUndefined();
    const last = await sliderValue(page, "roughness");
    await saveButton(page).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect
      .poll(async () => {
        const { materials } = await savedTheme(page, id);
        return materials && materials.all.roughness;
      })
      .toBe(last);
    expect(await writes()).toBe(1);
  } finally {
    await page.evaluate(() => {
      Storage.prototype.setItem = window.__setItem;
      delete window.__setItem;
      delete window.__themeWrites;
    });
  }
});

// The save row's hint wraps in the card: it never widens it past the form
test("the save row's hint wraps, and leaves the card its width", async ({
  page,
}) => {
  await openMaterials(page);
  const width = () => dialog(page).evaluate((card) => card.offsetWidth);
  const before = await width();
  await chooseTarget(page, "theme");
  await chooseSlot(page, "all");
  await chooseTexture(page, "Wood");
  const bar = dialog(page).locator("[data-material-save]");
  await expect(bar).toBeVisible();
  expect(await width()).toBe(before);
  // (two lines or more of the caption)
  const lines = await bar.locator(".q-item__label").evaluate((label) => {
    const style = getComputedStyle(label);
    return label.offsetHeight / parseFloat(style.lineHeight);
  });
  expect(lines).toBeGreaterThan(1.5);
});

// Not maximized, on a screen wide enough: the parts beside the editor
test("on a wide screen, the parts sit beside the editor", async ({ page }) => {
  await openMaterials(page);
  const layout = dialog(page).locator("[data-material-layout]");
  await expect(layout).toHaveAttribute("data-material-layout", "narrow");
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(layout).toHaveAttribute("data-material-layout", "wide");
  await expect(
    page.locator(".materials-config .q-dialog__inner--minimized")
  ).toHaveCount(1);
  // The save row no wider than the two columns
  await chooseTarget(page, "theme");
  await chooseTexture(page, "Wood");
  const bar = dialog(page).locator("[data-material-save]");
  await expect(bar).toBeVisible();
  const [card, form] = await page.evaluate(() => [
    document.querySelector(".materials-config .dialog-content").offsetWidth,
    document.querySelector(".materials-config-list").offsetWidth,
  ]);
  expect(card - form).toBeLessThan(20);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(layout).toHaveAttribute("data-material-layout", "narrow");
});

// (fix round 1; Craig, 2026-11-30) Beside each other, the separator
// between the parts and the editor (the parts' right border) runs to the
// bottom of the dialog's content (its list, between the header and the
// footer), whichever column is the shorter: on a short part (the frame,
// with no texture) and a long one (the board, wood), at 1440 × 900 and
// maximized at 1600 × 900, where the content is taller than either
test("beside each other, the separator runs to the bottom of the content", async ({
  page,
}) => {
  const viewport = page.viewportSize();
  const gap = () =>
    page.evaluate(() => {
      const list = document.querySelector(".materials-config-list");
      const parts = list.querySelector(".material-parts");
      const style = getComputedStyle(parts);
      return {
        border: style.borderRightWidth,
        gap: Math.round(
          list.getBoundingClientRect().bottom -
            parts.getBoundingClientRect().bottom
        ),
      };
    });
  const maximize = () => dialog(page).locator(".dialog-maximize");
  let maximized = false;
  try {
    for (const [width, height, max] of [
      [1440, 900, false],
      [1600, 900, true],
    ]) {
      await page.setViewportSize({ width, height });
      await openMaterials(page);
      await expect(
        dialog(page).locator("[data-material-layout]")
      ).toHaveAttribute("data-material-layout", "wide");
      if (max) {
        await maximize().click();
        maximized = true;
        await expect
          .poll(async () => (await dialog(page).boundingBox()).height)
          .toBeGreaterThan(height - 2);
      }
      for (const [slot, texture] of [
        ["frame", "Painted"],
        ["board", "Wood"],
      ]) {
        await chooseSlot(page, slot);
        await chooseTexture(page, texture);
        await expect
          .poll(gap, `${width} × ${height}${max ? " maximized" : ""} ${slot}`)
          .toEqual({ border: "1px", gap: 0 });
      }
      if (max) {
        await maximize().click();
        maximized = false;
      }
      await closeMaterials(page);
    }
  } finally {
    if (maximized) {
      await maximize().click();
    }
    await page.setViewportSize(viewport);
  }
});

test("This Theme's, on a built-in theme, is kept only on Save", async ({
  page,
}) => {
  const themes = await store(page, "state.ui.themes");
  await openMaterials(page);
  await chooseTarget(page, "theme");
  await chooseSlot(page, "all");
  await chooseTexture(page, "Wood");
  await expect
    .poll(() => store(page, "state.ui.theme.materials"))
    .toEqual(normalizeMaterialSet(WOOD));
  expect(await board1(page)).toBe("wood");
  expect(await store(page, "state.ui.themes")).toEqual(themes);
  const bar = dialog(page).locator("[data-material-save]");
  await expect(bar).toContainText(/save them as a theme of your own/i);
  // (task 39 fix 1, g) The name bar is its only Save
  await expect(saveButton(page)).toHaveCount(0);
  await expect(footerButton(page, "Cancel")).toBeVisible();
  // Closed without saving: classic as it was
  await closeMaterials(page, "/", { asks: true });
  expect(await store(page, "state.ui.theme.materials")).toBeUndefined();
  expect(await store(page, "state.ui.themeID")).toBe("classic");
  expect(await store(page, "state.ui.themes")).toEqual(themes);
  expect(await board1(page)).toBe("none");

  // Named and saved: a theme of your own, with them
  await openMaterials(page);
  await chooseTarget(page, "theme");
  await chooseSlot(page, "all");
  await chooseTexture(page, "Wood");
  await bar.locator("input").fill("Woody");
  await bar.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => store(page, "state.ui.themeID")).toBe(WOODY);
  expect((await savedTheme(page, WOODY)).materials).toEqual(
    normalizeMaterialSet(WOOD)
  );
  await closeMaterials(page);
  expect(await board1(page)).toBe("wood");
});

test("the board shows the set edited, and the usual one after", async ({
  page,
}) => {
  await saveCopy(page, "classic", {}, { materials: WOOD });
  await setUI(page, "board3DMaterials", METAL);
  await setUI(page, "board3DMyMaterials", "always");
  expect(await board1(page)).toBe("metal");
  // Mine over the theme's: it opens on mine
  await openMaterials(page);
  expect(await targetShown(page)).toBe("mine");
  await chooseTarget(page, "theme");
  await expect.poll(() => board1(page)).toBe("wood");
  await expect(shownLine(page)).toContainText(/your materials show/i);
  expect(await myChosen(shownLine(page))).toBe("always");
  await closeMaterials(page);
  expect(await board1(page)).toBe("metal");
  // The line's buttons: the theme's shown from now on
  await openMaterials(page);
  await chooseTarget(page, "theme");
  await myChoice(shownLine(page), "unset").click();
  await expect
    .poll(() => store(page, "state.ui.board3DMyMaterials"))
    .toBe("unset");
  await expect(shownLine(page)).toHaveCount(0);
  await closeMaterials(page);
  expect(await board1(page)).toBe("wood");
  // The theme's shown: it opens on them; mine chosen, mine shown till it
  // closes
  await openMaterials(page);
  expect(await targetShown(page)).toBe("theme");
  await chooseTarget(page, "mine");
  await expect.poll(() => board1(page)).toBe("metal");
  await expect(shownLine(page)).toContainText(/theme's materials show/i);
  expect(await myChosen(shownLine(page))).toBe("unset");
  await closeMaterials(page);
  expect(await board1(page)).toBe("wood");
});

test("Reset on This Theme's: to the saved, to mine, or to none", async ({
  page,
}) => {
  const id = await saveCopy(page, "classic", {}, { materials: WOOD });
  await setUI(page, "board3DMaterials", METAL);
  const kept = async () => (await savedTheme(page, id)).materials;
  // (drawn, each waiting for Save: task 39 fix 1)
  const drawn = () => store(page, "state.ui.theme.materials");
  await openMaterials(page);
  expect(await targetShown(page)).toBe("theme");
  await chooseSlot(page, "all");
  await chooseTexture(page, "Stone");
  await expect.poll(async () => (await drawn()).all.texture).toBe("stone");
  // (the saved materials are the theme's as stored: editors-both.spec.js
  // has the Theme editor's unsaved change put back)
  await resetDialog(page, "Reset to the Saved Materials");
  await expect
    .poll(() => store(page, "state.ui.theme.materials.all.texture"))
    .toBe("wood");
  await expect.poll(drawn).toEqual(normalizeMaterialSet(WOOD));
  await resetDialog(page, "Reset to My Materials");
  await expect.poll(drawn).toEqual(normalizeMaterialSet(METAL));
  await resetDialog(page, "Reset to No Materials");
  await expect.poll(drawn).toBeUndefined();
  // Nothing kept, mine untouched throughout
  expect(await kept()).toEqual(normalizeMaterialSet(WOOD));
  expect(await materials(page)).toEqual(normalizeMaterialSet(METAL));
  // On mine, the menu is as it was
  await chooseTarget(page, "mine");
  await dialog(page)
    .getByRole("button", { name: "Reset", exact: true })
    .click();
  await expect(page.locator(".q-menu .q-item")).toHaveCount(0);
  // (the prompt's own Cancel)
  await page
    .locator(".q-dialog")
    .filter({ hasText: "Confirm" })
    .getByRole("button", { name: "Cancel" })
    .click();
  await closeMaterials(page, "/", { asks: true });
});

// (task 39) Reset to the Saved Materials puts back the theme's materials as
// stored: every field and the board, on a theme of your own and on a
// built-in one (each change waiting for Save: none left to save after
// it), each time it is used; while nothing differs from them, the item is
// off. My Materials, edited between, keep their own Reset.
const savedItem = (page) =>
  page
    .locator(".q-menu .q-item")
    .filter({ hasText: "Reset to the Saved Materials" });
const savedItemOff = async (page) => {
  await dialog(page)
    .getByRole("button", { name: "Reset", exact: true })
    .click();
  await expect(savedItem(page)).toBeVisible();
  const off = (await savedItem(page).getAttribute("aria-disabled")) === "true";
  // (closed from its last item, Reset to No Materials, which is never off)
  await page.locator(".q-menu .q-item").last().press("Escape");
  await expect(page.locator(".q-menu")).toHaveCount(0);
  return off;
};
test("Reset to the Saved Materials puts back every field, each time", async ({
  page,
}) => {
  const STONE = {
    ...emptyMaterialSet(),
    all: { ...textureDefaults("stone", "piece"), roughness: 0.3, frost: 0.1 },
    board: { ...textureDefaults("stone", "board"), roughness: 0.2 },
  };
  const id = await saveCopy(page, "classic", {}, { materials: STONE });
  await setUI(page, "board3DMaterials", METAL);
  // (the stored set, untouched: nothing saved here; normalized, as it is
  // written short)
  const kept = async () =>
    normalizeMaterialSet((await savedTheme(page, id)).materials);
  const shown = () =>
    store(page, 'JSON.parse(JSON.stringify(getters["ui/materials"]))');
  const before = await shown();
  await openMaterials(page);
  expect(await targetShown(page)).toBe("theme");
  expect(await savedItemOff(page)).toBe(true);
  for (const [slot, texture] of [
    ["all", "Wood"],
    ["board", "Metal"],
  ]) {
    await chooseSlot(page, slot);
    await chooseTexture(page, texture);
    await expect.poll(shown, `${slot} ${texture}`).not.toEqual(before);
    expect(await savedItemOff(page), `${slot} ${texture}`).toBe(false);
    await resetDialog(page, "Reset to the Saved Materials");
    await expect
      .poll(kept, `${slot} ${texture}`)
      .toEqual(normalizeMaterialSet(STONE));
    await expect.poll(shown, `${slot} ${texture}`).toEqual(before);
    expect(await textureShown(page), `${slot} ${texture}`).toBe("Stone");
    expect(await savedItemOff(page), `${slot} ${texture}`).toBe(true);
  }
  // My Materials between: their own Reset, the theme's saved after it
  await chooseTarget(page, "mine");
  await chooseSlot(page, "all");
  await chooseTexture(page, "Wood");
  await resetDialog(page, "Reset to the Theme's Materials");
  await expect
    .poll(async () => (await materials(page)).all.texture)
    .toBe("stone");
  await chooseTarget(page, "theme");
  await chooseSlot(page, "all");
  await chooseTexture(page, "Metal");
  await resetDialog(page, "Reset to the Saved Materials");
  await expect.poll(kept).toEqual(normalizeMaterialSet(STONE));
  await closeMaterials(page);

  // A built-in theme with materials (Luna): nothing left to save after it
  await setUI(page, "themeID", "luna");
  const luna = await shown();
  await openMaterials(page);
  expect(await targetShown(page)).toBe("theme");
  for (const texture of ["Wood", "Metal"]) {
    await chooseSlot(page, "all");
    await chooseTexture(page, texture);
    await expect(dialog(page).locator("[data-material-save]")).toBeVisible();
    await resetDialog(page, "Reset to the Saved Materials");
    await expect.poll(shown, texture).toEqual(luna);
    await expect(
      dialog(page).locator("[data-material-save]"),
      texture
    ).toHaveCount(0);
    expect(await savedItemOff(page), texture).toBe(true);
  }
  await closeMaterials(page);
});

// (task 12, E2) Auto names the tier it chose on this device: the one the
// board is drawn at, else the one remembered; plain Auto before either
test("Quality's Auto names the tier it chose", async ({ page }) => {
  // (a scene kept from a test before, out of view, still says what it
  // draws at: let go, so that none is drawn till this test shows 3D)
  await resetView3D(page);
  await page.evaluate(() => {
    const board = window.__vm && window.__vm.Board;
    if (board && board.sceneKept) {
      board.releaseScene();
    }
  });
  await expect.poll(() => store(page, "state.ui.tierDrawn")).toBeNull();
  try {
    await setUI(page, "board3DQuality", "auto");
    await setUI(page, "board3DAutoQuality", null);
    await page.evaluate(async () => {
      await window.app.$router.push("/settings/board/scene3d").catch(() => {});
    });
    const quality = page.locator('[data-setting="ui:board3DQuality"]');
    await expect(quality).toBeVisible();
    const shown = () =>
      quality
        .locator(".q-field__native")
        .innerText()
        .then((text) => text.trim());
    await expect.poll(shown).toBe("Auto");
    await setUI(page, "board3DAutoQuality", "low");
    await expect.poll(shown).toBe("Auto (Low)");
    await setUI(page, "board3DAutoQuality", "high");
    await expect.poll(shown).toBe("Auto (High)");
    // With the board drawn in 3D, the tier it is drawn at (the tests pin
    // Medium), in the open list too; the other tiers as they are
    await page.evaluate(async () => {
      await window.app.$router.push("/").catch(() => {});
    });
    await topView(page).enter3D();
    await page.evaluate(async () => {
      await window.app.$router.push("/settings/board/scene3d").catch(() => {});
    });
    await expect.poll(shown).toBe("Auto (Medium)");
    await quality.locator(".q-select").click();
    await expect(page.getByRole("option")).toHaveText([
      "Auto (Medium)",
      "Low",
      "Medium",
      "High",
    ]);
    await page.keyboard.press("Escape");
    await expect(page.locator(".q-menu")).toHaveCount(0);
    // A tier chosen by hand reads as it is
    await setUI(page, "board3DQuality", "medium");
    await expect.poll(shown).toBe("Medium");
  } finally {
    await page.evaluate(async () => {
      const { state, dispatch } = window.app.$store;
      for (const key of ["board3DQuality", "board3DAutoQuality"]) {
        await dispatch("ui/SET_UI", [key, state.ui.defaults[key]]);
      }
    });
    await resetView3D(page);
  }
});

test("the 3D section shows the rows", async ({ page }) => {
  await page.evaluate(async () => {
    await window.app.$router.push("/settings/board/scene3d").catch(() => {});
  });
  const settings = page.locator(".settings-dialog");
  await expect(settings).toBeVisible();
  const ids = await settings
    .locator(".settings-section")
    .filter({ has: page.locator('[data-setting="ui:board3D"]') })
    .locator("[data-setting]")
    .evaluateAll((rows) => rows.map((row) => row.dataset.setting));
  expect(ids).toEqual([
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
  const materialsRow = settings.locator('[data-setting="ui:board3DMaterials"]');
  await expect(materialsRow).toContainText("Materials");
  await expect(materialsRow).toContainText("Materials show in the 3D view");
  // Its editor opened from a list item built as Import Theme's is: a
  // clickable row, the materials icon in its avatar column, the label
  const item = materialsRow.locator("[data-edit-materials]");
  await expect(item).toHaveCount(1);
  await expect(item).toHaveText(/Edit Materials/);
  await expect(item).toHaveClass(/q-item--clickable/);
  await expect(item.locator(".q-item__section--avatar .q-icon")).toHaveCount(1);
  await expect(materialsRow.locator(".q-btn")).toHaveCount(0);
  // (a list item's own padding and height, as Import Theme's)
  expect(
    await item.evaluate((node) => {
      const style = getComputedStyle(node);
      return [style.paddingLeft, style.minHeight];
    })
  ).toEqual(["16px", "48px"]);
  const mine = settings.locator('[data-setting="ui:board3DMyMaterials"]');
  await expect(mine).toContainText("Show My Materials");
  expect(
    await mine
      .locator(".q-btn")
      .evaluateAll((buttons) =>
        buttons.map((button) => button.innerText.trim())
      )
  ).toEqual(["Never", "If Theme Has None", "Always"]);
});

// How the editor fills its dialog: each element's width beside the part's
// editor's, and whether anything scrolls sideways
const layoutOf = (page) =>
  dialog(page).evaluate((content) => {
    const width = (selector) => {
      const element = content.querySelector(selector);
      return element ? element.getBoundingClientRect().width : 0;
    };
    const part = content.querySelector("[data-material-editing]");
    const partWidth = part ? part.getBoundingClientRect().width : 0;
    return {
      layout: content.querySelector(".material-editor").dataset.materialLayout,
      content: content.getBoundingClientRect().width,
      editor: width(".material-editor"),
      parts: width(".material-parts"),
      part: partWidth,
      textures: width("[data-material-editing] .material-textures"),
      // each slider's track
      sliders: [
        ...content.querySelectorAll("[data-material-editing] .q-slider"),
      ].map((slider) => slider.getBoundingClientRect().width),
      sliderHeights: [
        ...content.querySelectorAll("[data-material-editing] .q-slider"),
      ].map((slider) => slider.getBoundingClientRect().height),
      tileHeights: [
        ...content.querySelectorAll("[data-material-editing] [data-texture]"),
      ].map((tile) => tile.getBoundingClientRect().height),
      rowHeights: [...content.querySelectorAll("[data-material-part]")].map(
        (row) => row.getBoundingClientRect().height
      ),
      sideways:
        content.scrollWidth > content.clientWidth + 1 ||
        document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });
// The part's own padding each side, at most
const PADDING = 16;
const expectFilled = (shape, what) => {
  const text = `${what}: ${JSON.stringify(shape)}`;
  expect(shape.sideways, text).toBe(false);
  expect(shape.textures, text).toBeGreaterThanOrEqual(shape.part - 2 * PADDING);
  expect(shape.sliders.length, text).toBeGreaterThan(0);
  shape.sliders.forEach((width) =>
    expect(width, text).toBeGreaterThanOrEqual(shape.part - 2 * PADDING - 1)
  );
  // (touch targets)
  [...shape.sliderHeights, ...shape.tileHeights].forEach((height) =>
    expect(height, text).toBeGreaterThanOrEqual(44)
  );
};
// Edits the open part (a roughness of its own), then goes back to the list
const editAndBack = async (page, key) => {
  const [slot, player] = key.split(":");
  const before = await sliderValue(page, "roughness");
  await setSlider(page, "roughness", before > 0.5 ? 0.2 : 0.9);
  await expect.poll(() => sliderValue(page, "roughness")).not.toBe(before);
  await toList(page);
  expect(await captionOf(page, slot, player && Number(player)), key).toBe(
    "Own material"
  );
};

test("on a phone, each part opens on a page of its own", async ({ page }) => {
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 375, height: 812 });
  try {
    await openMaterials(page);
    const parts = await slotOptions(page);
    expect(parts).toHaveLength(11);
    const list = await layoutOf(page);
    expect(list.layout).toBe("narrow");
    expect(list.sideways).toBe(false);
    list.rowHeights.forEach((height) =>
      expect(height, "a part's row").toBeGreaterThanOrEqual(44)
    );
    for (const key of parts) {
      const name = (
        await partRow(page, key).locator(".q-item__label").first().innerText()
      ).trim();
      await partRow(page, key).click();
      await expect(editing(page)).toHaveAttribute("data-material-editing", key);
      // One page: the list gone, the part's name and the way back above
      await expect(dialog(page).locator(".material-parts")).toHaveCount(0);
      await expect(dialog(page).locator("header")).toContainText(name);
      await expect(backButton(page)).toBeVisible();
      await expect(
        dialog(page).locator(".material-forward-enter-active")
      ).toHaveCount(0);
      expectFilled(await layoutOf(page), key);
      await editAndBack(page, key);
    }
    await expect(dialog(page).locator("header")).toContainText("Materials");
    await closeMaterials(page);
  } finally {
    await page.setViewportSize(viewport);
  }
});

test("on a phone, a page change eases", async ({ page }) => {
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 375, height: 812 });
  try {
    await openMaterials(page);
    // (Flat Edges: a page shorter than the list, which a part with a Border
    // row, as tall as the list's cap, would not be)
    for (const step of [
      () => partRow(page, "flatEdge").click(),
      () => backButton(page).click(),
    ]) {
      const stop = await watchHeader(page);
      await step();
      const tops = await stop();
      const total = Math.abs(tops.at(-1) - tops[0]);
      const what = JSON.stringify(tops.map(Math.round));
      expect(total, what).toBeGreaterThan(10);
      expect(movingFrames(tops), what).toBeGreaterThanOrEqual(MIN_FRAMES);
      expect(largestStep(tops), what).toBeLessThanOrEqual(total * SHARE);
    }
    await closeMaterials(page);
  } finally {
    await page.setViewportSize(viewport);
  }
});

test("maximized, the parts stay beside the editor, which fills the rest", async ({
  page,
}) => {
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 1600, height: 1000 });
  const maximize = () => dialog(page).locator(".dialog-maximize");
  let maximized = false;
  try {
    await openMaterials(page);
    await maximize().click();
    maximized = true;
    await expect(dialog(page).locator(".material-editor")).toHaveAttribute(
      "data-material-layout",
      "wide"
    );
    // (Everything's editor, until a part is chosen)
    await expect(editing(page)).toHaveAttribute("data-material-editing", "all");
    const parts = await slotOptions(page);
    expect(parts).toHaveLength(11);
    for (const key of parts) {
      await partRow(page, key).click();
      await expect(editing(page)).toHaveAttribute("data-material-editing", key);
      await expect(dialog(page).locator(".material-parts")).toBeVisible();
      await expect(backButton(page)).toHaveCount(0);
      const shape = await layoutOf(page);
      expectFilled(shape, key);
      // the editor takes all the list leaves
      expect(shape.part + shape.parts, JSON.stringify(shape)).toBeGreaterThan(
        shape.editor - 2
      );
      expect(shape.editor, JSON.stringify(shape)).toBeGreaterThan(
        shape.content - 2
      );
      await editAndBack(page, key);
    }
  } finally {
    if (maximized) {
      // (the choice is kept: back to following the screen)
      await maximize().click();
    }
    await page.setViewportSize(viewport);
  }
  await closeMaterials(page);
});

// Maximized, at a phone's size held either way, a tablet's and two
// windows', the panes fill the card: no strip left on the right of the list
// of parts or of a part's page. Each control on a part's page (its texture
// tiles, its sliders, its rows and its reset) reaches the card's right edge
// but for its pane's padding; one pane at a time on a narrow card, and on a
// wide one the parts at their own width with the part's page taking all the
// rest.
const MAXIMIZED_SIZES = [
  [375, 812],
  [812, 375],
  [768, 1024],
  [1280, 800],
  [1920, 1080],
];
// How far short of the card's right edge each kind of control may end: its
// pane's padding
const SHORT = { tiles: 12, sliders: 16, rows: 0, panes: 0 };
const rightEdges = (page) =>
  dialog(page).evaluate((card) => {
    const right = card.getBoundingClientRect().right;
    const short = (selector) =>
      [...card.querySelectorAll(selector)]
        .map((element) => element.getBoundingClientRect())
        .filter((box) => box.width > 0)
        .map((box) => Math.round((right - box.right) * 10) / 10);
    const box = card.getBoundingClientRect();
    return {
      card: [box.left, box.top, box.width, box.height],
      layout: card.querySelector(".material-editor").dataset.materialLayout,
      panes: short(
        ".materials-config-list, .material-editor, [data-material-editing]"
      ),
      parts: card.querySelector(".material-parts")
        ? card.querySelector(".material-parts").getBoundingClientRect().width
        : 0,
      // (the rightmost tile of each row of tiles)
      tiles: short(".material-textures").map((edge, i) => {
        const tiles = [
          ...card.querySelectorAll(".material-textures")[i].children,
        ];
        return Math.min(
          ...tiles.map(
            (tile) =>
              Math.round((right - tile.getBoundingClientRect().right) * 10) / 10
          )
        );
      }),
      sliders: short("[data-material-editing] .q-slider"),
      rows: short(
        "[data-material-editing] [data-setting], [data-material-editing] .material-reset-look"
      ),
      listRows: short("[data-material-part]"),
    };
  });
for (const [width, height] of MAXIMIZED_SIZES) {
  test(`maximized at ${width} × ${height}, the panes and their controls fill the card`, async ({
    page,
  }) => {
    const viewport = page.viewportSize();
    await page.setViewportSize({ width, height });
    const maximize = () => dialog(page).locator(".dialog-maximize");
    let maximized = false;
    try {
      await openMaterials(page);
      await maximize().click();
      maximized = true;
      // (the card's change of size over: full height, and the same at two
      // polls running)
      let last = null;
      await expect
        .poll(async () => {
          const box = await dialog(page).boundingBox();
          const same = JSON.stringify(box) === JSON.stringify(last);
          last = box;
          return same && box.height > height - 2;
        })
        .toBe(true);
      const wide = width >= 600;
      await expect(dialog(page).locator(".material-editor")).toHaveAttribute(
        "data-material-layout",
        wide ? "wide" : "narrow"
      );
      const check = (shape, what) => {
        const text = `${what}: ${JSON.stringify(shape)}`;
        // the whole screen's height, and its width up to 800 px
        expect(shape.card[3], text).toBeGreaterThan(height - 2);
        expect(shape.card[2], text).toBeGreaterThan(Math.min(width, 800) - 2);
        for (const [kind, most] of Object.entries(SHORT)) {
          shape[kind].forEach((short) =>
            expect(short, `${kind}, ${text}`).toBeLessThanOrEqual(most + 1)
          );
        }
      };
      if (!wide) {
        // The list of parts, alone
        await toList(page);
        const list = await rightEdges(page);
        expect(list.listRows.length).toBeGreaterThan(0);
        list.listRows.forEach((short) =>
          expect(short, JSON.stringify(list)).toBeLessThanOrEqual(1)
        );
        check(list, "the list");
      }
      for (const key of ["flat", "board"]) {
        await chooseSlot(page, key);
        await chooseTexture(page, "Wood");
        const shape = await rightEdges(page);
        expect(shape.sliders.length).toBeGreaterThan(0);
        expect(shape.tiles.length).toBe(1);
        check(shape, key);
        if (wide) {
          // the parts at their own width, the page all the rest
          expect(shape.parts, JSON.stringify(shape)).toBeGreaterThan(200);
          expect(shape.parts, JSON.stringify(shape)).toBeLessThanOrEqual(
            shape.card[2] * 0.4 + 1
          );
        }
      }
    } finally {
      if (maximized) {
        await maximize().click();
      }
      await page.setViewportSize(viewport);
    }
    await closeMaterials(page);
  });
}

// The card's top edge each frame, from now till still for ten frames
const watchCard = async (page) => {
  await page.evaluate(() => {
    const card = document.querySelector(".materials-config .dialog-content");
    const tops = [];
    window.__cardTops = tops;
    const sample = () => {
      if (window.__cardTops !== tops) {
        return;
      }
      tops.push(card.getBoundingClientRect().top);
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  return async () => {
    await page.waitForFunction(
      () =>
        window.__cardTops.length >= 30 &&
        window.__cardTops
          .slice(-10)
          .every((top) => top === window.__cardTops.at(-1)),
      null,
      { timeout: 20000 }
    );
    return page.evaluate(() => {
      const tops = window.__cardTops;
      delete window.__cardTops;
      return tops;
    });
  };
};
// Maximized on a wide window, the editor is as wide as the other dialogs
// of its kind maximized (the theme editor's card: 800 px), the whole
// height, its controls filling the card: the parts at their own width, the
// part's page all the rest, its sliders to the card's right edge but for
// the pane's padding. Maximizing and restoring ease.
// A step of an eased maximize or restore: some frame may take long
// enough (a loaded machine) to carry half of the front-loaded ease; a jump
// is all of it in one step
const EASED_STEP = 2 / 3;
test("maximized at 1600 × 900, the editor is as wide as the theme editor", async ({
  page,
}) => {
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 1600, height: 900 });
  const maximize = () => dialog(page).locator(".dialog-maximize");
  let maximized = false;
  try {
    // The theme editor's maximized card
    const theme = page.locator(".theme-config .dialog-content");
    await page.evaluate(async () => {
      await window.app.$router.push({ name: "theme" }).catch(() => {});
    });
    await expect(theme).toBeVisible();
    await theme.locator(".dialog-maximize").click();
    await expect
      .poll(async () => (await theme.boundingBox()).height)
      .toBeGreaterThan(898);
    const themeWidth = (await theme.boundingBox()).width;
    await theme.locator(".dialog-maximize").click();
    await expect
      .poll(async () => (await theme.boundingBox()).height)
      .toBeLessThan(898);
    await theme.getByRole("button", { name: "Cancel" }).click();
    await expect(theme).toHaveCount(0);

    await openMaterials(page);
    await chooseSlot(page, "flat");
    await chooseTexture(page, "Wood");
    // (the fields' own reflow over first: the card still for ten frames,
    // so what is watched next is the maximize alone)
    await (
      await watchCard(page)
    )();
    let stop = await watchCard(page);
    await maximize().click();
    maximized = true;
    let tops = await stop();
    let what = JSON.stringify(tops.map(Math.round));
    expect(movingFrames(tops), what).toBeGreaterThanOrEqual(MIN_FRAMES);
    expect(largestStep(tops), what).toBeLessThanOrEqual(
      Math.abs(tops.at(-1) - tops[0]) * EASED_STEP
    );
    const box = await dialog(page).boundingBox();
    expect(box.width).toBeCloseTo(themeWidth, 0);
    expect(box.width).toBeLessThanOrEqual(801);
    expect(box.y).toBeCloseTo(0, 0);
    expect(box.height).toBeCloseTo(900, 0);
    const shape = await rightEdges(page);
    expect(shape.sliders.length).toBeGreaterThan(0);
    shape.sliders.forEach((short) =>
      expect(short, JSON.stringify(shape)).toBeLessThanOrEqual(
        SHORT.sliders + 1
      )
    );
    shape.tiles.forEach((short) =>
      expect(short, JSON.stringify(shape)).toBeLessThanOrEqual(SHORT.tiles + 1)
    );
    expect(shape.parts, JSON.stringify(shape)).toBeGreaterThan(200);
    // Restored: eased back to its card
    stop = await watchCard(page);
    await maximize().click();
    maximized = false;
    tops = await stop();
    what = JSON.stringify(tops.map(Math.round));
    expect(movingFrames(tops), what).toBeGreaterThanOrEqual(MIN_FRAMES);
    expect(largestStep(tops), what).toBeLessThanOrEqual(
      Math.abs(tops.at(-1) - tops[0]) * EASED_STEP
    );
  } finally {
    if (maximized) {
      await maximize().click();
    }
    await page.setViewportSize(viewport);
  }
  await closeMaterials(page);
});

// Scale and Contrast are uniforms: dragged, the board is drawn anew, nothing
// is compiled and no shadow is drawn again
test("dragging Scale and Contrast draws live and compiles nothing", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await sceneQuality(page);
  await resetView3D(page);
  await topView(page).enter3D();
  await sceneAtRest(page);
  const stats = () => page.evaluate(() => window.__vm.BoardScene.scene.stats());
  await openMaterials(page);
  await chooseSlot(page, "all");
  await chooseTexture(page, "Wood");
  await sceneAtRest(page);
  const before = await stats();
  for (const field of ["scale", "pattern"]) {
    const thumb = slider(page, field);
    await thumb.scrollIntoViewIfNeeded();
    const box = await thumb.boundingBox();
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + 0.5, y);
    await page.mouse.down();
    for (let i = 1; i <= 20; i++) {
      await page.mouse.move(box.x + (box.width - 0.5) * (i / 20), y);
    }
    await page.mouse.up();
    await expect.poll(() => sliderValue(page, field), field).toBe(1);
  }
  await expect
    .poll(async () => (await materials(page)).all)
    .toEqual({ texture: "wood", scale: 1, pattern: 1 });
  await sceneAtRest(page);
  const after = await stats();
  expect(after.frames).toBeGreaterThan(before.frames);
  expect(after.shadowFrames).toBe(before.shadowFrames);
  expect(after.programs).toBe(before.programs);
  expect(
    await store(
      page,
      '(({ scale, pattern }) => [scale, pattern])(getters["ui/materials"].pieces[1].flat)'
    )
  ).toEqual([1, 1]);
  await closeMaterials(page);
});

test("editing draws the board live", async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await sceneQuality(page);
  await resetView3D(page);
  await topView(page).enter3D();
  await sceneAtRest(page);
  const stats = () => page.evaluate(() => window.__vm.BoardScene.scene.stats());
  await openMaterials(page);
  await chooseSlot(page, "all");
  await sceneAtRest(page);
  const before = await stats();
  // Sheen dragged to 1, through the steps between
  const thumb = slider(page, "sheen");
  await thumb.scrollIntoViewIfNeeded();
  const box = await thumb.boundingBox();
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 0.5, y);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++) {
    await page.mouse.move(box.x + (box.width - 0.5) * (i / 20), y);
  }
  await page.mouse.up();
  await expect
    .poll(async () => (await materials(page)).all)
    .toEqual({ texture: "none", sheen: 1 });
  await sceneAtRest(page);
  const after = await stats();
  expect(after.frames).toBeGreaterThan(before.frames);
  expect(after.shadowFrames).toBe(before.shadowFrames);
  expect(after.programs).toBe(before.programs);
  expect(
    await store(page, 'getters["ui/materials"].pieces[1].flat.sheen')
  ).toBe(1);
  await closeMaterials(page);
});

// (task 25) How the board's squares lay their pattern: Layout (three
// buttons, each with a picture), Angle, Rings and Ring Angle, for a
// patterned texture; the frame's Layout (two buttons) and, for One Piece,
// its Angle
const LAYOUT_LABELS = {
  seamless: "One Piece",
  each: "Each Square",
  alternating: "Alternating",
};
const FRAME_LAYOUT_LABELS = { rails: "Along the Rails", seamless: "One Piece" };
const LAYING = ["layout", "angle", "rings", "ringAngle"];
const layoutButtons = (page) => row(page, "layout").locator("[data-value]");
const chooseLayout = async (page, label) => {
  const button = layoutButtons(page).filter({
    hasText: new RegExp(`^\\s*${label}\\s*$`),
  });
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
};
// The value a slider shows beside its label
const shownValue = (page, field) =>
  row(page, field)
    .locator(".setting-slider-value")
    .innerText()
    .then((text) => text.trim());
const lays = (fields) => fields.filter((field) => LAYING.includes(field));

test("Layout, Angle, Rings and Ring Angle show on the board's squares for a patterned texture, and store what they are set to", async ({
  page,
}) => {
  await openMaterials(page);
  for (const slot of ["board", "board1", "board2"]) {
    await chooseSlot(page, slot);
    await chooseTexture(page, "Painted");
    expect(lays(await fieldRows(page)), `${slot} Painted`).toEqual([]);
    for (const texture of ["Stone", "Metal", "Wood"]) {
      await chooseTexture(page, texture);
      // (Ring Angle only once there are rings)
      expect(lays(await fieldRows(page)), `${slot} ${texture}`).toEqual([
        "layout",
        "angle",
        "rings",
      ]);
    }
    // Layout: three buttons, each with its picture, Alternating by default
    await expect(layoutButtons(page)).toHaveText(Object.values(LAYOUT_LABELS));
    await expect(layoutButtons(page).locator(".q-icon")).toHaveCount(3);
    await expect(
      layoutButtons(page).filter({ hasText: /^\s*Alternating\s*$/ })
    ).toHaveAttribute("aria-pressed", "true");
    for (const [value, label] of Object.entries(LAYOUT_LABELS)) {
      await chooseLayout(page, label);
      await expect
        .poll(async () => (await materials(page))[slot].layout, label)
        .toBe(value);
    }
    // Angle: 0 to 165 in 15s, shown in degrees
    expect(await shownValue(page, "angle")).toBe("0°");
    await setSlider(page, "angle", 45);
    await expect.poll(async () => (await materials(page))[slot].angle).toBe(45);
    expect(await shownValue(page, "angle")).toBe("45°");
    await setSlider(page, "angle", 165);
    await expect
      .poll(async () => (await materials(page))[slot].angle)
      .toBe(165);
    // Rings: Off, 1, 2, 3, All; Ring Angle shows above Off
    expect(await shownValue(page, "rings")).toBe("Off");
    for (const [value, shown] of [
      [1, "1"],
      [2, "2"],
      [3, "3"],
      [4, "All"],
    ]) {
      await setSlider(page, "rings", value);
      await expect
        .poll(async () => (await materials(page))[slot].rings)
        .toBe(value);
      expect(await shownValue(page, "rings")).toBe(shown);
      expect(lays(await fieldRows(page))).toEqual([
        "layout",
        "angle",
        "rings",
        "ringAngle",
      ]);
    }
    await setSlider(page, "ringAngle", 90);
    await expect
      .poll(async () => (await materials(page))[slot].ringAngle)
      .toBe(90);
    expect(await shownValue(page, "ringAngle")).toBe("90°");
    // Off again: Ring Angle hides (and keeps what it was)
    await setSlider(page, "rings", 0);
    await expect
      .poll(async () => lays(await fieldRows(page)))
      .toEqual(["layout", "angle", "rings"]);
    expect((await materials(page))[slot]).toMatchObject({
      layout: "alternating",
      angle: 165,
      rings: 0,
      ringAngle: 90,
    });
    expect((await materials(page))[slot]).not.toHaveProperty("orientation");
    // (Reset: the default laying again, for the next part, which takes
    // this one's: a texture, Painted included, keeps it, fix round 1)
    await dialog(page).locator("[data-material-reset-look]").click();
    await expect
      .poll(async () => pick((await materials(page))[slot], LAYING))
      .toEqual({ layout: "alternating", angle: 0, rings: 0, ringAngle: 0 });
  }
  // Painted has no pattern to lay (Glass, once offered here too, is the
  // pieces' alone since task 47)
  await chooseSlot(page, "board1");
  await chooseTexture(page, "Painted");
  expect(lays(await fieldRows(page))).toEqual([]);
  // Nor any part but the squares (and the frame, its own: below)
  for (const slot of ["all", "panel", "flat", "cap"]) {
    await chooseSlot(page, slot);
    await chooseTexture(page, "Wood");
    expect(lays(await fieldRows(page)), slot).toEqual([]);
  }
  await closeMaterials(page);
});

// (task 25, D1; Craig, 2026-11-30: "Let's not hide the other sliders
// behind a 'more' expansion section") Every field that applies shows at
// once, in an order that reads from the top: the texture, a piece's
// border, how the pattern is laid, the pattern itself, then the surface
test("every field shows at once, laid out from the texture to the surface", async ({
  page,
}) => {
  // (the order itself, written out once: Craig's of 2026-11-30, fix round
  // 1; every other test reads it from FIELD_ORDER, as the editor does;
  // Cavity, a relief's alone, after Bump: task 40, task 70)
  expect(FIELD_ORDER).toEqual([
    "layout",
    "angle",
    "rings",
    "ringAngle",
    "uniqueness",
    "scale",
    "pattern",
    "bump",
    "cavity",
    "roughness",
    "clearcoat",
    "sheen",
  ]);
  await openMaterials(page);
  await expect(dialog(page).locator("[data-material-more]")).toHaveCount(0);
  await chooseSlot(page, "board");
  await chooseTexture(page, "Wood");
  expect(await fieldRows(page)).toEqual(rowsOf(["ringAngle"]));
  await chooseSlot(page, "frame");
  await chooseTexture(page, "Metal");
  // (One Piece, the frame's default since task 47, has an Angle)
  expect(await fieldRows(page)).toEqual([
    "layout",
    "angle",
    ...RELIEF_PIECE_ROWS,
  ]);
  // (no texture: what needs none, Uniqueness and Bump shown off)
  await chooseTexture(page, "Painted");
  expect(await fieldRows(page)).toEqual(
    unrelieved(rowsOf([...LAYING_FIELDS, "scale", "pattern"]))
  );
  await chooseSlot(page, "flat");
  await chooseTexture(page, "Stone");
  expect(await fieldRows(page)).toEqual(RELIEF_PIECE_ROWS);
  await chooseTexture(page, "Glass");
  expect(await fieldRows(page)).toEqual(["opacity", "frost"]);
  await chooseTexture(page, "Wood");
  await closeMaterials(page);
});

// (fix round 1) A texture never changes how a part lays its pattern,
// Painted included: the board's Layout, Angle, Rings and Ring Angle and the
// frame's Layout and Angle come back as they were after Painted; and with
// Painted, Reset is live while any of them is not the default
test("the laying fields survive texture Painted, and Reset puts them back", async ({
  page,
}) => {
  const reset = () => dialog(page).locator("[data-material-reset-look]");
  await openMaterials(page);
  await chooseSlot(page, "board");
  await chooseTexture(page, "Wood");
  await chooseLayout(page, "Each Square");
  await setSlider(page, "angle", 45);
  await setSlider(page, "rings", 2);
  await setSlider(page, "ringAngle", 90);
  const laid = { layout: "each", angle: 45, rings: 2, ringAngle: 90 };
  await expect
    .poll(async () => pick((await materials(page)).board, LAYING))
    .toEqual(laid);
  await chooseTexture(page, "Painted");
  await expect
    .poll(async () => (await materials(page)).board.texture)
    .toBe("none");
  expect(pick((await materials(page)).board, LAYING)).toEqual(laid);
  await expect(reset()).toBeEnabled();
  // (and through every other texture: stone has them as wood and metal)
  for (const [label, texture] of [
    ["Stone", "stone"],
    ["Metal", "metal"],
    ["Painted", "none"],
    ["Stone", "stone"],
    ["Wood", "wood"],
  ]) {
    await chooseTexture(page, label);
    await expect
      .poll(async () => (await materials(page)).board.texture)
      .toBe(texture);
    expect(pick((await materials(page)).board, LAYING), label).toEqual(laid);
    if (texture !== "none") {
      expect(lays(await fieldRows(page)), label).toEqual(LAYING);
    }
  }
  await expect(
    layoutButtons(page).filter({ hasText: /^\s*Each Square\s*$/ })
  ).toHaveAttribute("aria-pressed", "true");
  expect(await shownValue(page, "angle")).toBe("45°");
  expect(await shownValue(page, "rings")).toBe("2");
  // (Reset with Painted: the default laying)
  await chooseTexture(page, "Painted");
  await reset().click();
  await expect
    .poll(async () => pick((await materials(page)).board, LAYING))
    .toEqual({ layout: "alternating", angle: 0, rings: 0, ringAngle: 0 });
  await expect(reset()).toBeDisabled();
  // The frame's One Piece and Angle
  await chooseSlot(page, "frame");
  await chooseTexture(page, "Wood");
  await chooseLayout(page, "One Piece");
  await setSlider(page, "angle", 135);
  const frame = async () =>
    pick((await materials(page)).frame, ["texture", "layout", "angle"]);
  await expect
    .poll(frame)
    .toEqual({ texture: "wood", layout: "seamless", angle: 135 });
  await chooseTexture(page, "Painted");
  await expect
    .poll(frame)
    .toEqual({ texture: "none", layout: "seamless", angle: 135 });
  await expect(reset()).toBeEnabled();
  await chooseTexture(page, "Stone");
  await expect
    .poll(frame)
    .toEqual({ texture: "stone", layout: "seamless", angle: 135 });
  expect(lays(await fieldRows(page))).toEqual(["layout", "angle"]);
  expect(await shownValue(page, "angle")).toBe("135°");
  await closeMaterials(page);
});

test("the frame shows its own Layout, and its Angle for One Piece", async ({
  page,
}) => {
  await openMaterials(page);
  await chooseSlot(page, "frame");
  await chooseTexture(page, "Painted");
  expect(lays(await fieldRows(page))).toEqual([]);
  // (One Piece by default since task 47: its Angle shown)
  for (const texture of ["Stone", "Metal", "Wood"]) {
    await chooseTexture(page, texture);
    expect(lays(await fieldRows(page)), texture).toEqual(["layout", "angle"]);
  }
  // Two buttons, One Piece by default
  await expect(layoutButtons(page)).toHaveText(
    Object.values(FRAME_LAYOUT_LABELS)
  );
  await expect(
    layoutButtons(page).filter({ hasText: /^\s*One Piece\s*$/ })
  ).toHaveAttribute("aria-pressed", "true");
  await chooseLayout(page, "Along the Rails");
  await expect
    .poll(async () => (await materials(page)).frame.layout)
    .toBe("rails");
  expect(lays(await fieldRows(page))).toEqual(["layout"]);
  await chooseLayout(page, "One Piece");
  await expect
    .poll(async () => (await materials(page)).frame.layout)
    .toBe("seamless");
  expect(lays(await fieldRows(page))).toEqual(["layout", "angle"]);
  await setSlider(page, "angle", 90);
  await expect.poll(async () => (await materials(page)).frame.angle).toBe(90);
  expect(await shownValue(page, "angle")).toBe("90°");
  // (One Piece: one pattern, its Uniqueness unread, as a One Piece board's)
  await expect.poll(() => disabled(page, "uniqueness")).toBe(true);
  await chooseLayout(page, "Along the Rails");
  await expect
    .poll(async () => (await materials(page)).frame.layout)
    .toBe("rails");
  expect(lays(await fieldRows(page))).toEqual(["layout"]);
  // (no rings: never offered, and never more than none)
  expect((await materials(page)).frame).toMatchObject({
    rings: 0,
    ringAngle: 0,
  });
  // A board square's part linked to the frame keeps its own laying
  await chooseSlot(page, "board");
  await chooseTexture(page, "Wood");
  await chooseLayout(page, "Each Square");
  await setSlider(page, "rings", 2);
  await expect.poll(async () => (await materials(page)).board.rings).toBe(2);
  await chooseSlot(page, "frame");
  await chooseLayout(page, "One Piece");
  await expect
    .poll(async () => (await materials(page)).frame.layout)
    .toBe("seamless");
  expect((await materials(page)).board).toMatchObject({
    layout: "each",
    rings: 2,
  });
  // Painted has no pattern to lay (Glass, once offered here too, is the
  // pieces' alone since task 47)
  await chooseTexture(page, "Painted");
  expect(lays(await fieldRows(page))).toEqual([]);
  await closeMaterials(page);
});

// (task 24, and Craig's correction of 2026-11-29) Metal's board look is
// its numbers and its three scales: choosing Metal gives the board those,
// and leaves how the board lays its pattern as it was; Reset to Metal's
// Defaults puts the numbers back. A texture never changes a piece's Border
// either.
test("choosing Metal for the board gives its numbers and three scales, and leaves its laying and a piece's Border as they were", async ({
  page,
}) => {
  const look = textureDefaults("metal", "board");
  const numbers = Object.keys(look).filter((key) => !LAYING.includes(key));
  const shown = async () => {
    const { board } = await materials(page);
    return board && pick(board, numbers);
  };
  await openMaterials(page);
  await chooseSlot(page, "board");
  await chooseTexture(page, "Wood");
  await chooseLayout(page, "Each Square");
  await setSlider(page, "angle", 45);
  await expect.poll(async () => (await materials(page)).board.angle).toBe(45);
  await chooseTexture(page, "Metal");
  await expect.poll(shown).toEqual(pick(look, numbers));
  expect(look).toMatchObject({ scale: 0.95, scaleY: 0.1, scaleZ: 1 });
  // (laid diagonally still)
  expect(pick((await materials(page)).board, LAYING)).toEqual({
    layout: "each",
    angle: 45,
    rings: 0,
    ringAngle: 0,
  });
  await expect(
    layoutButtons(page).filter({ hasText: /^\s*Each Square\s*$/ })
  ).toHaveAttribute("aria-pressed", "true");
  expect(await shownValue(page, "angle")).toBe("45°");
  const reset = dialog(page).locator("[data-material-reset-look]");
  await expect(reset).toBeEnabled();
  await scaleLink(page).click();
  await reset.click();
  await expect.poll(shown).toEqual(pick(look, numbers));
  expect(pick((await materials(page)).board, LAYING)).toEqual({
    layout: "alternating",
    angle: 0,
    rings: 0,
    ringAngle: 0,
  });
  await expect(reset).toBeDisabled();

  // A flat's Border: None stays None through Stone and Wood; Ring stays
  // Ring through Stone
  await chooseSlot(page, "flat");
  await chooseTexture(page, "Wood");
  await chooseBorder(page, "None");
  for (const [texture, value] of [
    ["Stone", "stone"],
    ["Wood", "wood"],
  ]) {
    await chooseTexture(page, texture);
    await expect
      .poll(async () => (await materials(page)).players[1].flat)
      .toMatchObject({ texture: value, border: "none" });
  }
  await chooseBorder(page, "Ring");
  await chooseTexture(page, "Stone");
  await expect
    .poll(async () => (await materials(page)).players[1].flat)
    .toMatchObject({ texture: "stone", border: "ring" });
  await expect(
    borderButtons(page).filter({ hasText: /^Ring$/ })
  ).toHaveAttribute("aria-pressed", "true");
  await closeMaterials(page);
});

test("Uniqueness is off on One Piece squares, whose pattern is one", async ({
  page,
}) => {
  await openMaterials(page);
  await chooseSlot(page, "board");
  await chooseTexture(page, "Wood");
  expect(await disabled(page, "uniqueness")).toBe(false);
  for (const angle of [0, 90, 45]) {
    await chooseLayout(page, "One Piece");
    await setSlider(page, "angle", angle);
    await expect
      .poll(() => disabled(page, "uniqueness"), `${angle}`)
      .toBe(true);
    await expect(row(page, "uniqueness")).toContainText(
      "One Piece is one pattern"
    );
    await chooseLayout(page, "Each Square");
    await expect.poll(() => disabled(page, "uniqueness")).toBe(false);
  }
  // (with rings, whose corners are each their own cut and read it, it is
  // on: fix round 1)
  await chooseLayout(page, "One Piece");
  await setSlider(page, "rings", 1);
  await expect.poll(() => disabled(page, "uniqueness")).toBe(false);
  await setSlider(page, "rings", 0);
  await expect.poll(() => disabled(page, "uniqueness")).toBe(true);
  // (another part's Uniqueness is its own)
  await chooseSlot(page, "panel");
  await chooseTexture(page, "Wood");
  expect(await disabled(page, "uniqueness")).toBe(false);
  await closeMaterials(page);
});

const scaleLink = (page) => editing(page).locator("[data-material-scale-link]");

test("the link beside Scale shows Scale Y and Z apart, and drops them linked again", async ({
  page,
}) => {
  await openMaterials(page);
  for (const slot of ["flat", "all"]) {
    await chooseSlot(page, slot);
    await chooseTexture(page, "Wood");
    // Linked (by default): Scale alone
    await expect(scaleLink(page)).toHaveAttribute("aria-pressed", "true");
    expect(await fieldRows(page)).toEqual(RELIEF_PIECE_ROWS);
    await expect(row(page, "scale")).toContainText("Scale");
    await setSlider(page, "scale", 0.3);
    const own = async () => {
      const set = await materials(page);
      return slot === "all" ? set.all : set.players[1][slot];
    };
    await expect.poll(async () => (await own()).scale).toBe(0.3);
    // Apart: Scale X, and Scale Y and Z under it, starting at Scale's
    await scaleLink(page).click();
    await expect(scaleLink(page)).toHaveAttribute("aria-pressed", "false");
    expect(await fieldRows(page)).toEqual(rowsOf(LAYING_FIELDS, true));
    await expect(row(page, "scale")).toContainText("Scale X");
    await expect(row(page, "scaleY")).toContainText("Scale Y");
    await expect(row(page, "scaleZ")).toContainText("Scale Z");
    await expect
      .poll(async () => {
        const { scaleY, scaleZ } = await own();
        return [scaleY, scaleZ];
      })
      .toEqual([0.3, 0.3]);
    expect(await sliderValue(page, "scaleY")).toBe(0.3);
    expect(await sliderValue(page, "scaleZ")).toBe(0.3);
    await setSlider(page, "scaleY", 0.8);
    await expect.poll(async () => (await own()).scaleY).toBe(0.8);
    await setSlider(page, "scaleZ", 0.1);
    await expect.poll(async () => (await own()).scaleZ).toBe(0.1);
    expect((await own()).scale).toBe(0.3);
    // The arrow keys move them, as the other sliders
    const track = slider(page, "scaleY").locator(".q-slider__track-container");
    await track.focus();
    await expect(track).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect.poll(async () => (await own()).scaleY).toBe(0.75);
    // Linked again: Scale Y and Z dropped
    await scaleLink(page).click();
    await expect(scaleLink(page)).toHaveAttribute("aria-pressed", "true");
    expect(await fieldRows(page)).toEqual(RELIEF_PIECE_ROWS);
    if (slot === "all") {
      await expect.poll(own).not.toHaveProperty("scaleY");
      expect(await own()).not.toHaveProperty("scaleZ");
    } else {
      await expect
        .poll(async () => {
          const { scaleY, scaleZ } = await own();
          return [scaleY, scaleZ];
        })
        .toEqual([null, null]);
    }
    expect((await own()).scale).toBe(0.3);
  }
  // A Scale Y alone (stored by the first build of this): apart, its Z
  // shown at Scale's
  await setUI(page, "board3DMaterials", {
    ...emptyMaterialSet(),
    board: { texture: "wood", scale: 0.4, scaleY: 0.9 },
  });
  await chooseSlot(page, "board");
  await expect(scaleLink(page)).toHaveAttribute("aria-pressed", "false");
  expect(await sliderValue(page, "scaleY")).toBe(0.9);
  expect(await sliderValue(page, "scaleZ")).toBe(0.4);
  // No pattern, no Scale and no link
  await chooseTexture(page, "Painted");
  await expect(scaleLink(page)).toHaveCount(0);
  await closeMaterials(page);
});

test("Reset puts back the squares' laying and Scale Y and Z with the texture's numbers", async ({
  page,
}) => {
  await openMaterials(page);
  await chooseSlot(page, "board");
  await chooseTexture(page, "Wood");
  const reset = dialog(page).locator("[data-material-reset-look]");
  await expect(reset).toBeDisabled();
  await chooseLayout(page, "Each Square");
  await expect(reset).toBeEnabled();
  await setSlider(page, "angle", 45);
  await setSlider(page, "rings", 1);
  await setSlider(page, "ringAngle", 90);
  await scaleLink(page).click();
  await expect
    .poll(async () => (await materials(page)).board.ringAngle)
    .toBe(90);
  await reset.click();
  await expect
    .poll(async () =>
      pick((await materials(page)).board, [...LAYING, "scaleY", "scaleZ"])
    )
    .toEqual({
      layout: "alternating",
      angle: 0,
      rings: 0,
      ringAngle: 0,
      scaleY: null,
      scaleZ: null,
    });
  await expect(reset).toBeDisabled();
  await closeMaterials(page);
});

// (task 12, the review's ruling) Two parts with one material stay linked
// when one is a board square's part given a way of laying its pattern the
// other cannot hold; between two square parts, it counts
test("Layout keeps a square part linked to a part that has none", async ({
  page,
}) => {
  const wood = textureDefaults("wood", "board");
  await setUI(page, "board3DMaterials", {
    ...emptyMaterialSet(),
    board1: wood,
    board2: wood,
    panel: wood,
  });
  await openMaterials(page);
  await chooseSlot(page, "board1");
  const linkedRow = editing(page).locator("[data-material-linked]");
  await expect(linkedRow).toContainText("Dark Squares, Unplayed Pieces");
  await chooseLayout(page, "Each Square");
  await closeMaterials(page);
  await openMaterials(page);
  await chooseSlot(page, "board1");
  // The Dark Squares (Each Square too, as linked) and the panel (which
  // keeps none) both still linked
  await expect(linkedRow).toContainText("Dark Squares, Unplayed Pieces");
  // Dark Squares turned another way: no longer the Light Squares' alike
  await chooseSlot(page, "board2");
  await unlink(page);
  await chooseLayout(page, "One Piece");
  await closeMaterials(page);
  await openMaterials(page);
  await chooseSlot(page, "board1");
  await expect(linkedRow).toContainText("Unplayed Pieces");
  await expect(linkedRow).not.toContainText("Dark Squares");
  await closeMaterials(page);
});

// (task 15) A piece's border is its material's: a row of Ring, Edge and
// None on Everything, Flats and Capstones (Ring and None on Capstones), for
// every texture, Painted and Glass among them; on no other part
const borderRow = (page) => row(page, "border");
const borderButtons = (page) => borderRow(page).locator("[data-value]");
const chooseBorder = async (page, label) => {
  const button = borderButtons(page).filter({
    hasText: new RegExp(`^${label}$`),
  });
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
};

test("Border is offered on Everything, Flats and Capstones, for every texture", async ({
  page,
}) => {
  await openMaterials(page);
  for (const [slot, labels] of [
    ["all", ["Ring", "Edge", "None"]],
    ["flat", ["Ring", "Edge", "None"]],
    ["cap", ["Ring", "None"]],
  ]) {
    await chooseSlot(page, slot);
    for (const texture of ["Painted", "Stone", "Wood", "Metal", "Glass"]) {
      await chooseTexture(page, texture);
      await expect(borderButtons(page), `${slot} ${texture}`).toHaveText(
        labels
      );
      // (under the textures, above the fields: Texture, then Border,
      // then the rest, task 25)
      expect(
        await borderRow(page).evaluate((row) => {
          const part = row.closest("[data-material-editing]");
          const after = (other) =>
            !!(
              row.compareDocumentPosition(other) &
              Node.DOCUMENT_POSITION_FOLLOWING
            );
          return [
            after(part.querySelector(".material-textures")),
            after(part.querySelector(".material-fields")),
          ];
        }),
        `${slot} ${texture}`
      ).toEqual([false, true]);
      expect(await fieldRows(page)).not.toContain("border");
    }
    await chooseTexture(page, "Wood");
  }
  for (const slot of [
    "flatEdge",
    "flatBorder",
    "capBorder",
    "board",
    "board1",
    "panel",
    "frame",
  ]) {
    await chooseSlot(page, slot);
    await expect(borderRow(page), slot).toHaveCount(0);
  }

  // Each choice stored in the part's material; Ring shown by default
  await chooseSlot(page, "all");
  await expect(
    borderButtons(page).filter({ hasText: /^Ring$/ })
  ).toHaveAttribute("aria-pressed", "true");
  await chooseBorder(page, "Edge");
  await expect
    .poll(async () => (await materials(page)).all.border)
    .toBe("edge");
  await chooseSlot(page, "flat");
  await unlink(page);
  await chooseBorder(page, "None");
  await expect
    .poll(async () => (await materials(page)).players[1].flat.border)
    .toBe("none");
  // A capstone that takes Edge from Everything shows Ring, which it draws
  await chooseSlot(page, "cap");
  await useButton(page).click();
  await expect
    .poll(async () => (await materials(page)).players[1].cap)
    .toBeNull();
  await expect(
    borderButtons(page).filter({ hasText: /^Ring$/ })
  ).toHaveAttribute("aria-pressed", "true");
  await chooseTexture(page, "Stone");
  await expect
    .poll(async () => (await materials(page)).players[1].cap)
    .toMatchObject({ texture: "stone" });
  // (a capstone holds no Edge: made its own, it holds Ring)
  expect((await materials(page)).players[1].cap.border).toBe("ring");
  await expect(
    borderButtons(page).filter({ hasText: /^Ring$/ })
  ).toHaveAttribute("aria-pressed", "true");
  await chooseBorder(page, "None");
  await expect
    .poll(async () => (await materials(page)).players[1].cap.border)
    .toBe("none");

  // A texture chosen keeps the border (Reset puts it back to Ring: below)
  await chooseSlot(page, "flat");
  await chooseTexture(page, "Metal");
  await expect
    .poll(async () => (await materials(page)).players[1].flat.texture)
    .toBe("metal");
  expect((await materials(page)).players[1].flat.border).toBe("none");
  await chooseSlot(page, "all");
  await chooseTexture(page, "Stone");
  await expect
    .poll(async () => (await materials(page)).all)
    .toEqual({ texture: "stone", border: "edge" });
  await closeMaterials(page, "/", { asks: true });
});

// Where a piece's border is None, its border's part is not offered (each
// player's while they differ); its material is kept, and comes back with
// the border
test("a border of None takes its border part off the list, and Ring brings it back", async ({
  page,
}) => {
  await openMaterials(page);
  // Flat Borders of its own
  await chooseSlot(page, "flatBorder");
  await chooseTexture(page, "Stone");
  await expect
    .poll(async () => (await materials(page)).players[1].flatBorder)
    .toMatchObject({ texture: "stone" });
  const stored = (await materials(page)).players[1].flatBorder;

  await chooseSlot(page, "flat");
  await chooseBorder(page, "None");
  expect(await slotOptions(page)).toEqual([
    "all",
    "flat",
    "flatEdge",
    "cap",
    "capBorder",
    "board",
    "board1",
    "board2",
    "panel",
    "frame",
  ]);
  expect((await materials(page)).players[1].flatBorder).toEqual(stored);
  await chooseSlot(page, "flat");
  await chooseBorder(page, "Ring");
  expect(await slotOptions(page)).toContain("flatBorder");
  expect((await materials(page)).players[1].flatBorder).toEqual(stored);
  expect(await captionOf(page, "flatBorder")).toBe("Own material");

  // Everything None: Capstone Borders goes, Flat Borders stays, the flats
  // having a material, and a border, of their own
  await chooseSlot(page, "all");
  await chooseBorder(page, "None");
  let parts = await slotOptions(page);
  expect(parts).not.toContain("capBorder");
  expect(parts).toContain("flatBorder");
  await chooseSlot(page, "all");
  await chooseBorder(page, "Ring");
  expect(await slotOptions(page)).toContain("capBorder");

  // With the players apart, each player's own
  await toList(page);
  await toggleRow(page, "material:sync").click();
  await expect
    .poll(async () => (await materials(page)).players.sync)
    .toBe(false);
  await chooseSlot(page, "cap", 2);
  await chooseBorder(page, "None");
  parts = await slotOptions(page);
  expect(parts).toContain("capBorder:1");
  expect(parts).not.toContain("capBorder:2");

  // The part shown hidden (here by the route): its piece's part instead
  await page.evaluate(async () => {
    await window.app.$router.push("/materials/capBorder:2").catch(() => {});
  });
  await expect(editing(page)).toHaveAttribute("data-material-editing", "cap:2");
  await expect
    .poll(() => page.evaluate(() => window.app.$router.currentRoute.path))
    .toBe("/materials/cap:2");
  await chooseBorder(page, "Ring");
  expect(await slotOptions(page)).toContain("capBorder:2");
  await closeMaterials(page);
});

// Linked parts and the players' copy carry the border with the rest of a
// material; between parts that cannot both hold one, it is not compared
test("linked parts and copies carry the border, compared only where both hold one", async ({
  page,
}) => {
  await openMaterials(page);
  // Flats and Capstones linked: an edit to Flats' border goes to both
  await chooseSlot(page, "flat");
  await chooseTexture(page, "Wood");
  await chooseSlot(page, "cap");
  await chooseTexture(page, "Wood");
  await chooseSlot(page, "flat");
  await expect(editing(page).locator("[data-material-linked]")).toContainText(
    "Capstones"
  );
  await chooseBorder(page, "None");
  await expect
    .poll(async () => (await materials(page)).players[1].cap.border)
    .toBe("none");
  // Flat Edges, of the same wood, linked to Flats whatever their border
  await chooseSlot(page, "flatEdge");
  await unlink(page);
  await chooseTexture(page, "Wood");
  await chooseSlot(page, "flat");
  await expect(editing(page).locator("[data-material-linked]")).toContainText(
    "Flat Edges"
  );
  // Copied to the other player whole
  await toList(page);
  await toggleRow(page, "material:sync").click();
  await chooseSlot(page, "flat", 1);
  await chooseBorder(page, "Edge");
  await toList(page);
  await dialog(page).locator('[data-material-copy="1-2"]').click();
  await expect
    .poll(async () => (await materials(page)).players[2].flat.border)
    .toBe("edge");
  await closeMaterials(page);
});

// (task 15 fix 1) Reset puts a part's border back to Ring with the rest of
// its look, and is live exactly when that would change something:
// Everything's (its texture alone) and a piece's
test("Reset puts the border back to Ring, and is live only when it would change something", async ({
  page,
}) => {
  await openMaterials(page);
  // Everything: a texture alone, or with Ring, is its default
  await chooseSlot(page, "all");
  await chooseTexture(page, "Stone");
  await expect(resetLook(page)).toBeDisabled();
  await chooseBorder(page, "Ring");
  await expect(resetLook(page)).toBeDisabled();
  // A border of Edge: Reset is live, and puts Ring back
  await chooseBorder(page, "Edge");
  await expect
    .poll(async () => (await materials(page)).all)
    .toEqual({ texture: "stone", border: "edge" });
  await expect(resetLook(page)).toBeEnabled();
  await resetLook(page).click();
  await expect
    .poll(async () => (await materials(page)).all)
    .toEqual({ texture: "stone" });
  await expect(
    borderButtons(page).filter({ hasText: /^Ring$/ })
  ).toHaveAttribute("aria-pressed", "true");
  await expect(resetLook(page)).toBeDisabled();
  // A number and a border both go back
  await chooseBorder(page, "None");
  await setSlider(page, "roughness", 0.9);
  await expect
    .poll(async () => (await materials(page)).all.roughness)
    .toBe(0.9);
  await resetLook(page).click();
  await expect
    .poll(async () => (await materials(page)).all)
    .toEqual({ texture: "stone" });
  await expect(resetLook(page)).toBeDisabled();

  // A piece's own: live with only its border off Ring; Reset gives Ring
  for (const slot of ["flat", "cap"]) {
    await chooseSlot(page, slot);
    await unlink(page);
    await chooseTexture(page, "Wood");
    await expect(resetLook(page), slot).toBeDisabled();
    await chooseBorder(page, "None");
    await expect
      .poll(async () => (await materials(page)).players[1][slot].border)
      .toBe("none");
    await expect(resetLook(page), slot).toBeEnabled();
    await resetLook(page).click();
    await expect
      .poll(async () => (await materials(page)).players[1][slot].border)
      .toBe("ring");
    expect((await materials(page)).players[1][slot]).toEqual(
      normalizeMaterialSet({
        players: { sync: true, 1: { [slot]: textureDefaults("wood") } },
      }).players[1][slot]
    );
    await expect(resetLook(page), slot).toBeDisabled();
  }
  await closeMaterials(page);
});

// (task 15 fix 1, the reviewer's case) A capstone holds no Edge, so two
// pieces that draw the same compare the same: Everything Edge, Capstones
// given their own; Everything back to Ring, Flats given the same: they are
// linked, and the set folds back into Everything
test("a capstone that took Edge from Everything links and folds as it draws", async ({
  page,
}) => {
  const stone = textureDefaults("stone", "piece");
  await setUI(page, "board3DMaterials", {
    ...emptyMaterialSet(),
    all: { ...stone, border: "edge" },
  });
  await openMaterials(page);
  await chooseSlot(page, "cap");
  await setSlider(page, "roughness", 0.9);
  await expect
    .poll(async () => (await materials(page)).players[1].cap)
    .toMatchObject({ roughness: 0.9, border: "ring" });
  await chooseSlot(page, "all");
  await chooseBorder(page, "Ring");
  await chooseSlot(page, "flat");
  await setSlider(page, "roughness", 0.9);
  await expect
    .poll(async () => (await materials(page)).players[1].flat)
    .toMatchObject({ roughness: 0.9, border: "ring" });
  // (the link is found as a part is opened)
  await chooseSlot(page, "all");
  await chooseSlot(page, "flat");
  await expect(editing(page).locator("[data-material-linked]")).toContainText(
    "Capstones"
  );
  // Both back to Everything's numbers: every part the same, Everything's
  // alone again
  await setSlider(page, "roughness", stone.roughness);
  await expect
    .poll(() => materials(page))
    .toEqual({ ...emptyMaterialSet(), all: { ...stone, border: "ring" } });
  await closeMaterials(page);
});

// (task 15 fix 1) The part shown hidden by its piece's border going None,
// other than by the route: the editor shows the piece's part, and the route
// follows. Beside the list (wide), with the players apart, by a copy
// between them and by Same Materials; on a phone (a page each), by Reset to
// the theme's materials
test("a border part shown when its border goes None gives way to its piece's", async ({
  page,
}) => {
  const route = () => page.evaluate(() => window.app.$router.currentRoute.path);
  // The part shown, once one alone is (wide, a change fades one into the
  // next)
  const shownPart = async (part) => {
    await expect(dialog(page).locator("[data-material-editing]")).toHaveCount(
      1
    );
    await expect(editing(page)).toHaveAttribute("data-material-editing", part);
  };
  const viewport = page.viewportSize();
  try {
    // Wide, the players apart: a copy from player 1, whose Capstones are None
    await page.setViewportSize({ width: 1600, height: 1000 });
    await openMaterials(page);
    await expect(dialog(page).locator(".material-editor")).toHaveAttribute(
      "data-material-layout",
      "wide"
    );
    await toggleRow(page, "material:sync").click();
    await expect
      .poll(async () => (await materials(page)).players.sync)
      .toBe(false);
    await chooseSlot(page, "cap", 1);
    await chooseBorder(page, "None");
    await chooseSlot(page, "capBorder", 2);
    await dialog(page).locator('[data-material-copy="1-2"]').click();
    await shownPart("cap:2");
    await expect.poll(route).toBe("/materials/cap:2");
    expect(await slotOptions(page)).not.toContain("capBorder:2");

    // Wide, Same Materials on: player 1's None for both
    await chooseSlot(page, "cap", 2);
    await chooseBorder(page, "Ring");
    await chooseSlot(page, "capBorder", 2);
    await toggleRow(page, "material:sync").click();
    await expect
      .poll(async () => (await materials(page)).players.sync)
      .toBe(true);
    await shownPart("cap");
    await expect.poll(route).toBe("/materials/cap");
    await closeMaterials(page);

    // On a phone: Flat Borders' page open, the theme's materials (its
    // flats' border None) put in by Reset
    await setUI(page, "board3DMaterials", emptyMaterialSet());
    await saveCopy(
      page,
      "classic",
      {},
      { materials: { all: { border: "none" } } }
    );
    await page.setViewportSize({ width: 375, height: 812 });
    await openMaterials(page);
    await chooseTarget(page, "mine");
    await chooseSlot(page, "flatBorder");
    await expect(dialog(page).locator(".material-editor")).toHaveAttribute(
      "data-material-layout",
      "narrow"
    );
    await dialog(page)
      .getByRole("button", { name: "Reset", exact: true })
      .click();
    await page
      .locator(".q-menu .q-item")
      .filter({ hasText: "Reset to the Theme's Materials" })
      .click();
    await page.locator(".q-dialog").getByRole("button", { name: "OK" }).click();
    await expect
      .poll(async () => (await materials(page)).all)
      .toEqual({ texture: "none", border: "none" });
    await shownPart("flat");
    await expect.poll(route).toBe("/materials/flat");
    await closeMaterials(page);
  } finally {
    await page.setViewportSize(viewport);
  }
});

// (task 39 fix 1) Copy and Import for the set viewed, as the theme editor
// has for a theme: Copy gives the set as it is shown (unsaved edits
// included), alone, as a theme's materials export; Import replaces the set
// viewed, repaired as any import is, an edit like any other
const copyButton = (page) => dialog(page).locator("[data-materials-code]");
const importItem = (page) => dialog(page).locator("[data-material-import]");
const importError = (page) =>
  dialog(page).locator(
    ".import-button .text-negative, .import-button .q-field__messages"
  );
// The clipboard, in the page: `code` to read, and what is written kept
const stubClipboard = (page, code) =>
  page.evaluate((code) => {
    window.__copied = null;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: () => Promise.resolve(code),
        writeText: (text) => {
          window.__copied = text;
          return Promise.resolve();
        },
      },
    });
  }, code);
const unstubClipboard = (page) =>
  page.evaluate(() => {
    delete navigator.clipboard;
    delete window.__copied;
  });
const copied = async (page) => {
  await copyButton(page).click();
  await expect.poll(() => page.evaluate(() => window.__copied)).not.toBeNull();
  return JSON.parse(await page.evaluate(() => window.__copied));
};
const importCode = async (page, code) => {
  await stubClipboard(page, code);
  await importItem(page).click();
};
const STONE_SET = normalizeMaterialSet({
  all: { ...textureDefaults("stone", "piece"), roughness: 0.3, frost: 0.1 },
  board: { ...textureDefaults("stone", "board"), roughness: 0.2 },
  players: { sync: false, 2: { cap: { texture: "metal" } } },
});

test("Copy gives the set viewed, which Import in a fresh page puts back exactly", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(400000);
  await saveCopy(page, "classic", {}, { materials: STONE_SET });
  await setUI(page, "board3DMaterials", METAL);
  const codes = {};
  try {
    await openMaterials(page);
    await stubClipboard(page, "");
    expect(await targetShown(page)).toBe("theme");
    await expect(copyButton(page)).toHaveAttribute(
      "aria-label",
      /^(Copy|Share)$/
    );
    // As saved, then with an unsaved edit: as shown, written out minimized
    // (task 47)
    expect(await copied(page)).toEqual(minimizeMaterialSet(STONE_SET));
    await chooseSlot(page, "board");
    await chooseTexture(page, "Wood");
    const drawn = await store(page, "state.ui.theme.materials");
    expect(drawn.board.texture).toBe("wood");
    codes.theme = await copied(page);
    expect(codes.theme).toEqual(minimizeMaterialSet(drawn));
    expect(normalizeMaterialSet(codes.theme)).toEqual(drawn);
    // (the set alone: no colours, no name)
    expect(codes.theme).not.toHaveProperty("colors");
    expect(codes.theme).not.toHaveProperty("name");
    await chooseTarget(page, "mine");
    codes.mine = await copied(page);
    expect(codes.mine).toEqual(minimizeMaterialSet(METAL));
    await closeMaterials(page, "/", { asks: true });
  } finally {
    await unstubClipboard(page);
  }

  // A fresh page: each set imported into a theme of your own's, and mine
  const context = await browser.newContext({ baseURL });
  const fresh = await context.newPage();
  try {
    await openApp(fresh, { timeout: 120000 });
    await saveCopy(fresh, "classic");
    await openMaterials(fresh);
    await chooseTarget(fresh, "theme");
    await importCode(fresh, JSON.stringify(codes.theme));
    await expect
      .poll(() => store(fresh, "state.ui.theme.materials"))
      .toEqual(normalizeMaterialSet(codes.theme));
    await chooseTarget(fresh, "mine");
    await importCode(fresh, JSON.stringify(codes.mine));
    await expect
      .poll(() => materials(fresh))
      .toEqual(normalizeMaterialSet(codes.mine));
    // (the theme's, saved, reproduce the copy)
    await chooseTarget(fresh, "theme");
    await saveButton(fresh).click();
    await expect(dialog(fresh)).toHaveCount(0);
    await expect
      .poll(async () => (await savedTheme(fresh, `${SAVED}-classic`)).materials)
      .toEqual(normalizeMaterialSet(codes.theme));
  } finally {
    await context.close();
  }
});

test("Import takes a whole theme's materials alone, and refuses anything else", async ({
  page,
}) => {
  const id = await saveCopy(page, "classic", {}, { materials: WOOD });
  const colors = await store(
    page,
    "JSON.parse(JSON.stringify(state.ui.theme.colors))"
  );
  const theme = await store(
    page,
    `JSON.parse(JSON.stringify(getters["ui/theme"]("zen")))`
  );
  try {
    await openMaterials(page);
    expect(await targetShown(page)).toBe("theme");
    // A whole theme's code: its materials alone, repaired
    await importCode(
      page,
      JSON.stringify({
        ...theme,
        name: "Other",
        colors: { ...theme.colors, player1flat: "#123456" },
        materials: { all: { texture: "metal", roughness: 3 }, extra: 1 },
      })
    );
    await expect
      .poll(() => store(page, "state.ui.theme.materials"))
      .toEqual(
        normalizeMaterialSet({ all: { texture: "metal", roughness: 3 } })
      );
    expect(await store(page, "state.ui.theme.colors")).toEqual(colors);
    expect(await store(page, "state.ui.theme.name")).toBe("Editor classic");
    const before = await store(page, "state.ui.theme.materials");
    // Anything else, a theme whose materials are none among it: the error,
    // and nothing changed. (Each code's own turn: the box it is put in for
    // pasting by hand holds it once the import has refused it.)
    const box = dialog(page).locator(".import-button textarea");
    for (const code of [
      "not code",
      "7",
      JSON.stringify({ ...theme, materials: undefined }),
      JSON.stringify({ ...theme, materials: {} }),
      JSON.stringify({ hello: "there" }),
    ]) {
      await importCode(page, code);
      await expect(box, code).toHaveValue(code);
      await expect(dialog(page)).toContainText(
        "That isn't valid materials code"
      );
      // (and still nothing changed a moment on)
      await page.evaluate(() => window.app.$nextTick().then(() => null));
      expect(await store(page, "state.ui.theme.materials"), code).toEqual(
        before
      );
      expect(await store(page, "state.ui.theme.colors"), code).toEqual(colors);
    }
    expect((await savedTheme(page, id)).materials).toEqual(
      normalizeMaterialSet(WOOD)
    );
    await closeMaterials(page, "/", { asks: true });
  } finally {
    await unstubClipboard(page);
  }
});

test("Import into This Theme's waits for Save; into My Materials it is kept at once", async ({
  page,
}) => {
  const id = await saveCopy(page, "classic", {}, { materials: WOOD });
  try {
    // Cancelled: put back
    await openMaterials(page);
    expect(await targetShown(page)).toBe("theme");
    expect(await saveOff(page)).toBe(true);
    await importCode(page, JSON.stringify(normalizeMaterialSet(METAL)));
    await expect.poll(() => board1(page)).toBe("metal");
    await expect.poll(() => saveOff(page)).toBe(false);
    expect((await savedTheme(page, id)).materials).toEqual(
      normalizeMaterialSet(WOOD)
    );
    // (Reset puts the saved set back)
    await resetDialog(page, "Reset to the Saved Materials");
    await expect.poll(() => board1(page)).toBe("wood");
    await importCode(page, JSON.stringify(normalizeMaterialSet(METAL)));
    await expect.poll(() => board1(page)).toBe("metal");
    // (asked first, with changes to the theme unsaved: task 63)
    await footerButton(page, "Cancel").click();
    await discard(page);
    await expect(dialog(page)).toHaveCount(0);
    await expect.poll(() => board1(page)).toBe("wood");
    // Saved: kept
    await openMaterials(page);
    await importCode(page, JSON.stringify(normalizeMaterialSet(METAL)));
    await expect.poll(() => saveOff(page)).toBe(false);
    await saveButton(page).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect
      .poll(async () => (await savedTheme(page, id)).materials)
      .toEqual(normalizeMaterialSet(METAL));
    // Mine: kept at once, no Save
    await openMaterials(page);
    await chooseTarget(page, "mine");
    await importCode(page, JSON.stringify(STONE_SET));
    await expect.poll(() => materials(page)).toEqual(STONE_SET);
    await expect(saveButton(page)).toHaveCount(0);
    await closeMaterials(page);
    expect(await materials(page)).toEqual(STONE_SET);
  } finally {
    await unstubClipboard(page);
  }
});

// The footer in one row at 360px wide, once the dialog has finished opening:
// Reset, Copy, Import, Cancel and Save on a theme of your own; Reset, Copy,
// Import and Cancel under the name bar on a built-in one
test("the footer fits at 360px wide", async ({ page }) => {
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 360, height: 740 });
  const fits = (what) =>
    dialog(page).evaluate((card, what) => {
      const box = card.getBoundingClientRect();
      const row = card.querySelector(".q-card__actions");
      const buttons = [...row.querySelectorAll(".q-btn")].map((button) => {
        const b = button.getBoundingClientRect();
        return {
          label: button.innerText.trim() || button.getAttribute("aria-label"),
          left: b.left,
          right: b.right,
          middle: (b.top + b.bottom) / 2,
        };
      });
      return {
        what,
        labels: buttons.map((b) => b.label),
        inside: buttons.every(
          (b) => b.left >= box.left - 0.5 && b.right <= box.right + 0.5
        ),
        oneRow: buttons.every(
          (b) => Math.abs(b.middle - buttons[0].middle) < 1
        ),
        apart: buttons.every(
          (b, i) => i === 0 || b.left >= buttons[i - 1].right - 0.5
        ),
        width: box.right <= window.innerWidth + 0.5 && box.left >= -0.5,
      };
    }, what);
  const sharing = await store(page, "state.ui.nativeSharing");
  try {
    await saveCopy(page, "classic", {}, { materials: WOOD });
    // (task 39 fix 2) With native sharing, as on a phone, the button is
    // Share
    for (const share of [false, true]) {
      await setUI(page, "nativeSharing", share);
      await openMaterials(page);
      await chooseSlot(page, "all");
      await chooseTexture(page, "Metal");
      await expect.poll(() => saveOff(page)).toBe(false);
      const what = `a theme of your own${share ? ", sharing" : ""}`;
      expect(await fits(what)).toEqual({
        what,
        labels: [
          /^Reset/i,
          share ? /^Share$/i : /^Copy$/i,
          /^Import$/i,
          /^Cancel$/i,
          /^Save$/i,
        ].map((label) => expect.stringMatching(label)),
        inside: true,
        oneRow: true,
        apart: true,
        width: true,
      });
      await closeMaterials(page, "/", { asks: true });
    }
    await setUI(page, "nativeSharing", sharing);
    await setUI(page, "themeID", "classic");
    await openMaterials(page);
    await chooseTarget(page, "theme");
    await chooseSlot(page, "all");
    await chooseTexture(page, "Wood");
    await expect(dialog(page).locator("[data-material-save]")).toBeVisible();
    await expect(
      page.locator('.materials-config [class*="-enter-active"]')
    ).toHaveCount(0);
    expect(await fits("a built-in theme")).toEqual({
      what: "a built-in theme",
      labels: [/^Reset/i, /^Copy$/i, /^Import$/i, /^Cancel$/i].map((label) =>
        expect.stringMatching(label)
      ),
      inside: true,
      oneRow: true,
      apart: true,
      width: true,
    });
    const bar = await dialog(page)
      .locator("[data-material-save]")
      .evaluate((bar, card) => {
        const b = bar.getBoundingClientRect();
        const c = bar.closest(".dialog-content").getBoundingClientRect();
        return b.left >= c.left - 0.5 && b.right <= c.right + 0.5;
      });
    expect(bar).toBe(true);
    await closeMaterials(page, "/", { asks: true });
  } finally {
    await setUI(page, "nativeSharing", sharing);
    await page.setViewportSize(viewport);
  }
});

// (task 40, task 70) Cavity, a relief's (utils/materials.js RELIEF_FIELDS):
// shown for stone, wood and brushed metal, right after Bump, which scales
// it, and off with a hint while Bump is 0; at its texture's own
// (DEFAULT_CAVITY) until set. An ordinary edit: My Materials keep it at
// once and the board draws it, This Theme's waits for Save, and Copy and
// Import carry it, as does a page opened again, 0 among them (kept, not
// read as the default); Reset puts the texture's own back
test("Cavity shows for a relief, after Bump, and is kept as any field is", async ({
  page,
}) => {
  test.setTimeout(400000);
  const id = await saveCopy(page, "classic");
  const near = (value, wanted) => Math.abs(value - wanted) <= 0.03;
  await openMaterials(page);
  expect(await targetShown(page)).toBe("mine");
  // (Glass, the pieces' alone since task 47, shows none either)
  await chooseSlot(page, "flat");
  await chooseTexture(page, "Glass");
  expect(await fieldRows(page)).not.toContain("cavity");
  await chooseTexture(page, "Painted");
  expect(await fieldRows(page)).not.toContain("cavity");
  await chooseSlot(page, "board");
  for (const [texture, label] of [
    ["stone", "Stone"],
    ["metal", "Metal"],
    ["wood", "Wood"],
  ]) {
    await chooseTexture(page, label);
    const rows = await fieldRows(page);
    expect(rows.indexOf("cavity"), texture).toBe(rows.indexOf("bump") + 1);
    expect(await sliderValue(page, "cavity"), texture).toBe(
      DEFAULT_CAVITY[texture]
    );
    await expect
      .poll(() => store(page, 'getters["ui/materials"].board1.cavity'))
      .toBe(DEFAULT_CAVITY[texture]);
  }
  await chooseTexture(page, "Painted");
  expect(await fieldRows(page)).not.toContain("cavity");
  await chooseTexture(page, "Wood");
  await expect(row(page, "cavity")).toContainText("Cavity");
  expect(await disabled(page, "cavity")).toBe(false);
  // My Materials: 0, kept at once, and drawn
  await setSlider(page, "cavity", 0);
  await expect.poll(() => sliderValue(page, "cavity")).toBe(0);
  await expect.poll(async () => (await materials(page)).board.cavity).toBe(0);
  await expect
    .poll(() => store(page, 'getters["ui/materials"].board1.cavity'))
    .toBe(0);
  // Off with a hint while Bump is 0, its value kept
  await setSlider(page, "bump", 0);
  await expect.poll(async () => (await materials(page)).board.bump).toBe(0);
  expect(await disabled(page, "cavity")).toBe(true);
  await expect(row(page, "cavity")).toContainText("Needs a Bump");
  expect(await sliderValue(page, "cavity")).toBe(0);
  await setSlider(page, "bump", 0.5);
  await expect.poll(() => disabled(page, "cavity")).toBe(false);
  // This Theme's: drawn, kept only on Save
  await chooseTarget(page, "theme");
  await chooseSlot(page, "board");
  await chooseTexture(page, "Stone");
  await setSlider(page, "cavity", 0.75);
  const theirs = await sliderValue(page, "cavity");
  expect(near(theirs, 0.75), String(theirs)).toBe(true);
  await expect
    .poll(() => store(page, "state.ui.theme.materials.board.cavity"))
    .toBe(theirs);
  expect((await savedTheme(page, id)).materials).toBeUndefined();
  await saveButton(page).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect
    .poll(async () => (await savedTheme(page, id)).materials.board.cavity)
    .toBe(theirs);
  // A page opened again: both kept, mine at 0
  await openApp(page, { timeout: 120000 });
  expect((await savedTheme(page, id)).materials.board.cavity).toBe(theirs);
  expect((await materials(page)).board.cavity).toBe(0);
  // Copy, and Import into My Materials; mine's 0 written out, and read
  // back as 0
  try {
    await openMaterials(page);
    await stubClipboard(page, "");
    expect(await targetShown(page)).toBe("theme");
    const code = await copied(page);
    expect(code.board.cavity).toBe(theirs);
    await chooseTarget(page, "mine");
    const mine = await copied(page);
    expect(mine.board).toMatchObject({ texture: "wood", cavity: 0 });
    await importCode(page, JSON.stringify(code));
    await expect
      .poll(async () => (await materials(page)).board.cavity)
      .toBe(theirs);
    await chooseSlot(page, "board");
    expect(await sliderValue(page, "cavity")).toBe(theirs);
    // Reset: stone's own look again, its own Cavity
    await expect(resetLook(page)).toBeEnabled();
    await resetLook(page).click();
    await expect
      .poll(async () => (await materials(page)).board.cavity)
      .toBe(DEFAULT_CAVITY.stone);
    expect(await sliderValue(page, "cavity")).toBe(DEFAULT_CAVITY.stone);
    await expect(resetLook(page)).toBeDisabled();
    // Mine's code again: its 0 back
    await toList(page);
    await importCode(page, JSON.stringify(mine));
    await expect
      .poll(async () => (await materials(page)).board)
      .toMatchObject({ texture: "wood", cavity: 0 });
    await chooseSlot(page, "board");
    expect(await sliderValue(page, "cavity")).toBe(0);
    await closeMaterials(page);
  } finally {
    await unstubClipboard(page);
  }
});

// (task 70) Cavity steps by 0.05, as every other slider of a material
test("Cavity steps by 0.05, as the other sliders", async ({ page }) => {
  await openMaterials(page);
  await chooseSlot(page, "board");
  await chooseTexture(page, "Wood");
  for (const field of ["bump", "cavity"]) {
    await expect(slider(page, field), field).toHaveAttribute(
      "data-step",
      "0.05"
    );
  }
  await closeMaterials(page);
});

// (task 40) Cavity is a uniform: dragged at each tier, the board is drawn
// anew, nothing is compiled and no shadow is drawn again
for (const tier of ["low", "medium", "high"]) {
  test(`dragging Cavity draws live and compiles nothing at ${tier}`, async ({
    page,
  }) => {
    test.skip(!(await hasWebGL(page)), "no WebGL");
    await sceneQuality(page, { tier });
    await resetView3D(page);
    await topView(page).enter3D();
    await sceneAtRest(page);
    const stats = () =>
      page.evaluate(() => window.__vm.BoardScene.scene.stats());
    expect((await stats()).quality.tier).toBe(tier);
    await openMaterials(page);
    await chooseSlot(page, "all");
    await chooseTexture(page, "Wood");
    await sceneAtRest(page);
    const before = await stats();
    const thumb = slider(page, "cavity");
    await thumb.scrollIntoViewIfNeeded();
    const box = await thumb.boundingBox();
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + 0.5, y);
    await page.mouse.down();
    for (let i = 1; i <= 20; i++) {
      await page.mouse.move(box.x + (box.width - 0.5) * (i / 20), y);
    }
    await page.mouse.up();
    await expect.poll(() => sliderValue(page, "cavity")).toBe(1);
    await expect
      .poll(async () => (await materials(page)).all)
      .toEqual({ texture: "wood", cavity: 1 });
    await sceneAtRest(page);
    const after = await stats();
    expect(after.frames).toBeGreaterThan(before.frames);
    expect(after.shadowFrames).toBe(before.shadowFrames);
    expect(after.programs).toBe(before.programs);
    await closeMaterials(page);
  });
}
