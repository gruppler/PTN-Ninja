// @ts-check
// The theme editor and the materials editor open at once on a wide screen:
// each header opens the other, side by side; they edit one theme, so a
// change in either shows in both; the address names both, and Back closes
// the one opened last.
const {
  choosePart,
  test,
  expect,
  customSections,
  discard,
  discardQuestion,
  goHome,
  loadPTN,
  installProbe,
  reveal,
} = require("./helpers");
const { setUI } = require("./scene-helpers");
const {
  emptyMaterialSet,
  normalizeMaterialSet,
} = require("../../src/utils/materials.js");

const path = (page) => page.evaluate(() => window.app.$route.path);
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
const color = (page, key) => store(page, `state.ui.theme.colors.${key}`);

const themeCard = (page) => page.locator(".theme-config .dialog-content");
const materialsCard = (page) =>
  page.locator(".materials-config .dialog-content");
const otherButton = (card) => card.locator("[data-editor-other]");

// The two cards apart, side by side
const apart = async (page) => {
  const a = await themeCard(page).boundingBox();
  const b = await materialsCard(page).boundingBox();
  return Boolean(a && b) && (a.x + a.width <= b.x || b.x + b.width <= a.x);
};

const settledDialogs = (page) =>
  expect(page.locator('.q-dialog [class*="-enter-active"]')).toHaveCount(0);
// (`asks`: the materials editor, left with unsaved changes to the theme,
// asks first, and they're discarded: task 63)
const go = async (page, route, { asks = false } = {}) => {
  const going = page.evaluate(async (route) => {
    await window.app.$router.push(route).catch(() => {});
  }, route);
  if (asks) {
    await discard(page);
  }
  await going;
  await settledDialogs(page);
};

// The theme editor's field for a colour (its sections set to Custom),
// scrolled into view
const colorField = async (page, label) => {
  const card = themeCard(page);
  await customSections(page);
  // (its label exactly: "Player 1 Capstone" is not "Player 1 Capstone
  // Border")
  const input = card
    .locator(".q-field")
    .filter({
      has: page.locator(".q-field__label", {
        hasText: new RegExp(`^\\s*${label}\\s*$`),
      }),
    })
    .locator("input");
  return reveal(input);
};
// Opens a part in the materials editor and chooses a texture there
const chooseTexture = async (page, part, texture) => {
  const card = materialsCard(page);
  await choosePart(card, part);
  await card.locator(`[data-texture="${texture}"]`).click();
};
const swatchOf = (page, part) =>
  materialsCard(page)
    .locator(`[data-material-part="${part}"] .material-swatch`)
    .evaluate((el) => getComputedStyle(el).backgroundColor);
const rgb = (hex) =>
  `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;

// Theme first, then Materials from its header
const openBoth = async (page) => {
  await go(page, "/theme");
  await expect(themeCard(page)).toBeVisible();
  await otherButton(themeCard(page)).click();
  await expect(materialsCard(page)).toBeVisible();
  await settledDialogs(page);
  await expect.poll(() => path(page)).toBe("/theme/materials");
};
// (its footer's Close; Cancel, while it edits the theme: task 39 fix 1)
const closeMaterials = (page) =>
  materialsCard(page)
    .locator(".q-card__actions")
    .getByRole("button", { name: /^(Close|Cancel)$/ })
    .click();
const saveMaterials = (page) =>
  materialsCard(page).locator("[data-material-save-theme]").click();
// The theme editor's Cancel, and what the caller expects of it: "asks" (it
// has changes of its own unsaved, or the materials editor closed in its
// place has: the question, answered Discard) or "closes" (at once, nothing
// asked: the materials editor's changes beside it are that editor's)
const cancelTheme = async (page, expected) => {
  if (!["asks", "closes"].includes(expected)) {
    throw new Error('cancelTheme: "asks" or "closes"');
  }
  await themeCard(page).getByRole("button", { name: "Cancel" }).click();
  if (expected === "asks") {
    await expect(discardQuestion(page)).toBeVisible();
    await discard(page);
  } else {
    // (a question would keep it open)
    await expect(themeCard(page)).toHaveCount(0);
    await expect(discardQuestion(page)).toHaveCount(0);
  }
};

let saved;
test.beforeEach(async ({ page }) => {
  // (wherever the spec before left the shared page: a dialog's route
  // there would be what Back comes to)
  await goHome(page, { replace: true });
  saved = await store(
    page,
    "JSON.parse(JSON.stringify({ themeID: state.ui.themeID, themes: state.ui.themes, materials: state.ui.board3DMaterials }))"
  );
  await page.setViewportSize({ width: 1600, height: 900 });
  await setUI(page, "board3DMaterials", emptyMaterialSet());
  await setUI(page, "themeID", "classic");
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5');
});

test.afterEach(async ({ page }) => {
  // (an editor's unsaved changes discarded, if it asks)
  await goHome(page, { replace: true });
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  await page.evaluate(async ({ themeID, themes, materials }) => {
    const { dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", ["themes", themes]);
    await dispatch("ui/SET_UI", ["themeID", themeID]);
    await dispatch("ui/SET_UI", ["board3DMaterials", materials]);
  }, saved);
  await page.setViewportSize({ width: 1280, height: 720 });
});

test("each editor's header opens the other beside it", async ({ page }) => {
  await openBoth(page);
  const a = await themeCard(page).boundingBox();
  const b = await materialsCard(page).boundingBox();
  // Side by side, on screen
  expect(a.x + a.width <= b.x || b.x + b.width <= a.x).toBe(true);
  for (const box of [a, b]) {
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(1600);
  }
  // And from Materials the other way round
  await page.goBack();
  await page.goBack();
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  await go(page, "/materials");
  await otherButton(materialsCard(page)).click();
  await expect(themeCard(page)).toBeVisible();
  await expect.poll(() => path(page)).toBe("/materials/theme");
});

test("a colour changed in either shows in the other", async ({ page }) => {
  await openBoth(page);
  // Theme → Materials: Flats' swatch follows Player 1 Flat
  const field = await colorField(page, "Player 1 Flat");
  await field.fill("#336699");
  await expect.poll(() => swatchOf(page, "flat")).toBe(rgb("#336699"));
  // Materials → Theme: Glass on Capstones shows in its colour field
  await chooseTexture(page, "cap", "glass");
  await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
  const special = await colorField(page, "Player 1 Capstone");
  await expect(special).toHaveValue(/80$/);
});

// (task 39 fix 1: each editor's close takes back its own unsaved changes,
// the Theme editor's left to it)
test("closing one leaves the other with its unsaved changes", async ({
  page,
}) => {
  const classic = await color(page, "player1flat");
  const special = await color(page, "player1special");
  await openBoth(page);
  // (my materials: Glass there is the materials editor's own change)
  await chooseTarget(page, "mine");
  const field = await colorField(page, "Player 1 Flat");
  await field.fill("#336699");
  await expect.poll(() => color(page, "player1flat")).toBe("#336699");
  await chooseTexture(page, "cap", "glass");
  await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
  // Materials closed (asked first, its Glass unsaved: task 63): its Glass
  // taken back; Theme stays, unsaved, with its own change
  await closeMaterials(page);
  await discard(page);
  await expect(materialsCard(page)).toHaveCount(0);
  await expect.poll(() => path(page)).toBe("/theme");
  await expect(themeCard(page)).toBeVisible();
  expect(await color(page, "player1flat")).toBe("#336699");
  await expect.poll(() => color(page, "player1special")).toBe(special);
  // (unsaved: its Reset has something to put back)
  await expect(
    themeCard(page).getByRole("button", { name: "Reset" })
  ).toBeEnabled();
  // Materials again, Glass again, then Theme cancelled: its colour taken
  // back, the Glass left to Materials, unsaved
  await otherButton(themeCard(page)).click();
  await expect(materialsCard(page)).toBeVisible();
  await settledDialogs(page);
  await chooseTexture(page, "cap", "glass");
  await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
  await cancelTheme(page, "asks");
  await expect(themeCard(page)).toHaveCount(0);
  await expect.poll(() => path(page)).toMatch(/^\/materials/);
  await expect(materialsCard(page)).toBeVisible();
  await expect.poll(() => color(page, "player1flat")).toBe(classic);
  expect(await color(page, "player1special")).toMatch(/80$/);
  await expect(
    materialsCard(page).locator("[data-material-save]")
  ).toBeVisible();
});

// (merge-dev-3 re-review I5) A name typed in the theme editor is its own
// till its Save: never drawn, so the materials editor's name bar saves
// under the name typed there, with an id of its own, and the theme editor
// then under its own
test("each editor saves under the name typed in it, not the other's", async ({
  page,
}) => {
  await openBoth(page);
  await themeCard(page).getByLabel("Name").fill("Foo");
  const field = await colorField(page, "Player 1 Flat");
  await field.fill("#336699");
  await expect.poll(() => color(page, "player1flat")).toBe("#336699");
  // (the name typed is not drawn with the colour)
  expect(await store(page, "state.ui.theme.name")).toBe("Classic");
  expect(await store(page, "state.ui.theme.id")).toBe("classic");
  await chooseTexture(page, "cap", "glass");
  await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
  const glass = await color(page, "player1special");
  const names = () =>
    store(page, "state.ui.themes.map(({ id, name }) => ({ id, name }))");
  const before = await names();

  const bar = materialsCard(page).locator("[data-material-save]");
  await bar.locator("input").fill("Bar");
  await bar.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => store(page, "state.ui.themeID")).toBe("bar");
  expect(await names()).toEqual([{ id: "bar", name: "Bar" }, ...before]);
  const stored = (id, key) =>
    store(
      page,
      `state.ui.themes.find((theme) => theme.id === "${id}").colors.${key}`
    );
  // (its Glass saved, the theme editor's colour not)
  expect(await stored("bar", "player1special")).toBe(glass);
  expect(await stored("bar", "player1flat")).not.toBe("#336699");
  // The theme editor: its colour still drawn, its name still typed
  expect(await color(page, "player1flat")).toBe("#336699");
  await expect(themeCard(page).getByLabel("Name")).toHaveValue("Foo");
  expect(await store(page, "state.ui.theme.name")).toBe("Bar");

  await closeMaterials(page);
  await expect(materialsCard(page)).toHaveCount(0);
  await settledDialogs(page);
  await themeCard(page).getByRole("button", { name: "Save" }).click();
  await expect.poll(() => store(page, "state.ui.themeID")).toBe("foo");
  expect(await names()).toEqual([
    { id: "foo", name: "Foo" },
    { id: "bar", name: "Bar" },
    ...before,
  ]);
  expect(await stored("foo", "player1flat")).toBe("#336699");
  expect(await stored("bar", "player1flat")).not.toBe("#336699");
});

// Both with unsaved changes, and one way out that closes both (another
// dialog): one question, never two. Cancel keeps both as they are; Discard
// takes both editors' changes back.
test("a way out that closes both, each with unsaved changes, asks once", async ({
  page,
}) => {
  const classic = await color(page, "player1flat");
  const special = await color(page, "player1special");
  await openBoth(page);
  // (my materials: Glass there is the materials editor's own change)
  await chooseTarget(page, "mine");
  const field = await colorField(page, "Player 1 Flat");
  await field.fill("#336699");
  await expect.poll(() => color(page, "player1flat")).toBe("#336699");
  await chooseTexture(page, "cap", "glass");
  await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
  const glass = await color(page, "player1special");
  expect(await store(page, "getters['themeEditor/unsaved']('materials')")).toBe(
    true
  );
  const there = await path(page);
  // (not waited for: it waits on the question)
  const leave = () =>
    page.evaluate(() => {
      window.app.$router.push("/help").catch(() => {});
    });

  await leave();
  await expect(discardQuestion(page)).toHaveCount(1);
  await discardQuestion(page).getByRole("button", { name: "Cancel" }).click();
  await expect(discardQuestion(page)).toHaveCount(0);
  await expect(themeCard(page)).toBeVisible();
  await expect(materialsCard(page)).toBeVisible();
  expect(await path(page)).toBe(there);
  expect(await color(page, "player1flat")).toBe("#336699");
  expect(await color(page, "player1special")).toBe(glass);

  await leave();
  await expect(discardQuestion(page)).toHaveCount(1);
  await discardQuestion(page).getByRole("button", { name: "Discard" }).click();
  await expect(themeCard(page)).toHaveCount(0);
  await expect(materialsCard(page)).toHaveCount(0);
  await expect.poll(() => path(page)).toBe("/help");
  // (answered once: nothing more is asked)
  await expect(discardQuestion(page)).toHaveCount(0);
  await expect.poll(() => color(page, "player1flat")).toBe(classic);
  expect(await color(page, "player1special")).toBe(special);
  expect(await store(page, "state.themeEditor.editors")).toEqual([]);
});

// (merge-dev-3 review M2) Beside the materials editor, whose changes alone
// are unsaved, the theme editor's Cancel closes at once: they are the
// materials editor's to ask about, and stay drawn
test("the theme editor's Cancel does not ask about the materials editor's changes beside it", async ({
  page,
}) => {
  await openBoth(page);
  await chooseTexture(page, "cap", "glass");
  await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
  const glass = await color(page, "player1special");
  expect(await store(page, "getters['themeEditor/unsaved']('materials')")).toBe(
    true
  );
  await cancelTheme(page, "closes");
  await expect(materialsCard(page)).toBeVisible();
  expect(await color(page, "player1special")).toBe(glass);
});

// (merge-dev-3 review I1) On a phone one editor opens in the other's place,
// which closes with its changes kept as its own. They go with the last
// editor open, so its way out asks about them too: once; Cancel keeps both
// as they were, Discard drops both.
test.describe("an editor closed in the other's place, with unsaved changes", () => {
  const PHONE = { width: 400, height: 800 };
  const cancelQuestion = async (page) => {
    await expect(discardQuestion(page)).toHaveCount(1);
    await discardQuestion(page).getByRole("button", { name: "Cancel" }).click();
    await expect(discardQuestion(page)).toHaveCount(0);
  };
  // The theme editor's colour changed, then Materials opened in its place
  const themeEdited = async (page) => {
    await page.setViewportSize(PHONE);
    await go(page, "/theme");
    await expect(themeCard(page)).toBeVisible();
    const field = await colorField(page, "Player 1 Flat");
    await field.fill("#336699");
    await expect.poll(() => color(page, "player1flat")).toBe("#336699");
    await otherButton(themeCard(page)).click();
    await expect(materialsCard(page)).toBeVisible();
    await expect(themeCard(page)).toHaveCount(0);
    await settledDialogs(page);
    await expect.poll(() => path(page)).toBe("/materials");
    expect(await color(page, "player1flat")).toBe("#336699");
  };

  const WAYS_OUT = {
    Close: (page) => closeMaterials(page),
    Escape: async (page) => {
      await materialsCard(page).locator("[data-editor-other]").focus();
      await page.keyboard.press("Escape");
    },
    Back: (page) => page.goBack(),
    "another dialog": (page) =>
      page.evaluate(() => {
        window.app.$router.push("/help").catch(() => {});
      }),
  };
  for (const [way, leave] of Object.entries(WAYS_OUT)) {
    test(`the theme editor's, as Materials goes by ${way}`, async ({
      page,
    }) => {
      const flat = await color(page, "player1flat");
      await themeEdited(page);
      const there = await path(page);

      await leave(page);
      await cancelQuestion(page);
      await expect(materialsCard(page)).toBeVisible();
      expect(await path(page)).toBe(there);
      expect(await color(page, "player1flat")).toBe("#336699");
      expect(await store(page, "getters['themeEditor/parkedUnsaved']")).toBe(
        true
      );

      await leave(page);
      await expect(discardQuestion(page)).toHaveCount(1);
      await discard(page);
      await expect(materialsCard(page)).toHaveCount(0);
      await expect(themeCard(page)).toHaveCount(0);
      await expect.poll(() => color(page, "player1flat")).toBe(flat);
      await expect
        .poll(() => store(page, "state.themeEditor.editors"))
        .toEqual([]);
      expect(await store(page, "state.themeEditor.sessions")).toEqual({});
      await expect(discardQuestion(page)).toHaveCount(0);
    });
  }

  test("the theme editor's are there again when it is shown again", async ({
    page,
  }) => {
    await themeEdited(page);
    await otherButton(materialsCard(page)).click();
    await expect(themeCard(page)).toBeVisible();
    await settledDialogs(page);
    expect(await color(page, "player1flat")).toBe("#336699");
    // (its own again: its Cancel asks, and takes them back)
    const flat = await store(
      page,
      "state.themeEditor.initialTheme.colors.player1flat"
    );
    await cancelTheme(page, "asks");
    await expect.poll(() => color(page, "player1flat")).toBe(flat);
  });

  test("the materials editor's, as the theme editor goes by Cancel", async ({
    page,
  }) => {
    const special = await color(page, "player1special");
    await page.setViewportSize(PHONE);
    await go(page, "/materials");
    await chooseTarget(page, "theme");
    await chooseTexture(page, "cap", "glass");
    await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
    const glass = await color(page, "player1special");
    await otherButton(materialsCard(page)).click();
    await expect(themeCard(page)).toBeVisible();
    await expect(materialsCard(page)).toHaveCount(0);
    await settledDialogs(page);

    await themeCard(page).getByRole("button", { name: "Cancel" }).click();
    await cancelQuestion(page);
    await expect(themeCard(page)).toBeVisible();
    expect(await color(page, "player1special")).toBe(glass);

    await cancelTheme(page, "asks");
    await expect(page.locator(".q-dialog")).toHaveCount(0);
    await expect.poll(() => color(page, "player1special")).toBe(special);
    await expect
      .poll(() => store(page, "state.themeEditor.editors"))
      .toEqual([]);
  });

  // (merge-dev-3 review M6) A name typed and nothing else: kept with the
  // editor's changes, so asked about, and there again
  test("a name typed for the theme is asked about, and there again", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await go(page, "/theme");
    const name = themeCard(page).getByLabel("Name");
    await name.fill("Parked Name");
    await otherButton(themeCard(page)).click();
    await expect(materialsCard(page)).toBeVisible();
    await expect(themeCard(page)).toHaveCount(0);
    await settledDialogs(page);

    await closeMaterials(page);
    await cancelQuestion(page);
    await expect(materialsCard(page)).toBeVisible();

    await otherButton(materialsCard(page)).click();
    await expect(themeCard(page)).toBeVisible();
    await settledDialogs(page);
    await expect(themeCard(page).getByLabel("Name")).toHaveValue("Parked Name");
    await cancelTheme(page, "asks");
    await expect(page.locator(".q-dialog")).toHaveCount(0);
  });

  // (merge-dev-3 re-review I4) A Save in the editor shown is that
  // editor's alone: the other's changes, closed in its place, stay drawn
  // and unsaved, and it is shown again in the saver's place, nothing asked
  test("the theme editor's Save leaves the materials editor's, shown again", async ({
    page,
  }) => {
    const special = await color(page, "player1special");
    await page.setViewportSize(PHONE);
    await go(page, "/materials");
    await chooseTarget(page, "theme");
    await chooseTexture(page, "cap", "glass");
    await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
    const glass = await color(page, "player1special");
    await otherButton(materialsCard(page)).click();
    await expect(themeCard(page)).toBeVisible();
    await expect(materialsCard(page)).toHaveCount(0);
    await settledDialogs(page);
    const field = await colorField(page, "Player 1 Flat");
    await field.fill("#336699");
    await expect.poll(() => color(page, "player1flat")).toBe("#336699");
    await themeCard(page).getByLabel("Name").fill("Kept Apart");

    await themeCard(page).getByRole("button", { name: "Save" }).click();
    await expect.poll(() => store(page, "state.ui.themeID")).toBe("kept-apart");
    await expect(themeCard(page)).toHaveCount(0);
    await expect(materialsCard(page)).toBeVisible();
    await settledDialogs(page);
    await expect(discardQuestion(page)).toHaveCount(0);
    await expect.poll(() => path(page)).toMatch(/^\/materials/);
    expect(await store(page, "state.themeEditor.editors")).toEqual([
      "materials",
    ]);
    const stored = (key) =>
      store(
        page,
        `state.ui.themes.find((theme) => theme.id === "kept-apart").colors.${key}`
      );
    // Saved: the theme editor's colour, not the Glass
    expect(await stored("player1flat")).toBe("#336699");
    expect(await stored("player1special")).toBe(special);
    // Still drawn, and still unsaved, the materials editor's
    expect(await color(page, "player1special")).toBe(glass);
    expect(await color(page, "player1flat")).toBe("#336699");
    expect(
      await store(page, "getters['themeEditor/unsaved']('materials')")
    ).toBe(true);
    await expect(
      materialsCard(page).locator("[data-material-editing]")
    ).toBeVisible();
    // Its own to close: asked, and taken back to the theme as saved
    await closeMaterials(page);
    await discard(page);
    await expect(page.locator(".q-dialog")).toHaveCount(0);
    await expect.poll(() => color(page, "player1special")).toBe(special);
    expect(await color(page, "player1flat")).toBe("#336699");
    expect(await store(page, "state.themeEditor.sessions")).toEqual({});
  });

  test("the materials editor's Save leaves the theme editor's, shown again", async ({
    page,
  }) => {
    await ownTheme(page);
    const flat = await color(page, "player1flat");
    await page.setViewportSize(PHONE);
    await go(page, "/theme");
    await expect(themeCard(page)).toBeVisible();
    const field = await colorField(page, "Player 1 Flat");
    await field.fill("#336699");
    await expect.poll(() => color(page, "player1flat")).toBe("#336699");
    await themeCard(page).getByLabel("Name").fill("Typed Before");
    await otherButton(themeCard(page)).click();
    await expect(materialsCard(page)).toBeVisible();
    await expect(themeCard(page)).toHaveCount(0);
    await settledDialogs(page);
    await chooseTarget(page, "theme");
    await chooseTexture(page, "cap", "glass");
    await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
    const glass = await color(page, "player1special");

    await saveMaterials(page);
    await expect(materialsCard(page)).toHaveCount(0);
    await expect(themeCard(page)).toBeVisible();
    await settledDialogs(page);
    await expect(discardQuestion(page)).toHaveCount(0);
    await expect.poll(() => path(page)).toBe("/theme");
    expect(await store(page, "state.themeEditor.editors")).toEqual(["theme"]);
    // Saved: the Glass, not the theme editor's colour
    await expect.poll(() => storedColor(page, "player1special")).toBe(glass);
    expect(await storedColor(page, "player1flat")).toBe(flat);
    expect(await store(page, "state.ui.themeID")).toBe("both-editors");
    // Still drawn, typed and unsaved, the theme editor's
    expect(await color(page, "player1flat")).toBe("#336699");
    expect(await color(page, "player1special")).toBe(glass);
    await expect(themeCard(page).getByLabel("Name")).toHaveValue(
      "Typed Before"
    );
    await expect(
      themeCard(page).getByRole("button", { name: "Save" })
    ).toBeEnabled();
    // Its own to close: asked, and taken back to the theme as saved
    await cancelTheme(page, "asks");
    await expect(page.locator(".q-dialog")).toHaveCount(0);
    await expect.poll(() => color(page, "player1flat")).toBe(flat);
    expect(await color(page, "player1special")).toBe(glass);
  });

  // (the name bar's save does not close the materials editor: the theme
  // editor's changes and typed name wait where they were)
  test("the materials editor's name bar leaves the theme editor's, name and all", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await go(page, "/theme");
    await expect(themeCard(page)).toBeVisible();
    const field = await colorField(page, "Player 1 Flat");
    await field.fill("#336699");
    await expect.poll(() => color(page, "player1flat")).toBe("#336699");
    await themeCard(page).getByLabel("Name").fill("Typed Before");
    await otherButton(themeCard(page)).click();
    await expect(materialsCard(page)).toBeVisible();
    await settledDialogs(page);
    await chooseTarget(page, "theme");
    await chooseTexture(page, "cap", "glass");
    await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
    const bar = materialsCard(page).locator("[data-material-save]");
    await bar.locator("input").fill("From The Bar");
    await bar.getByRole("button", { name: "Save" }).click();
    await expect
      .poll(() => store(page, "state.ui.themeID"))
      .toBe("from-the-bar");
    expect(await store(page, "state.ui.themes[0].name")).toBe("From The Bar");
    expect(await store(page, "state.ui.themes[0].colors.player1flat")).not.toBe(
      "#336699"
    );
    expect(await color(page, "player1flat")).toBe("#336699");
    await otherButton(materialsCard(page)).click();
    await expect(themeCard(page)).toBeVisible();
    await settledDialogs(page);
    await expect(themeCard(page).getByLabel("Name")).toHaveValue(
      "Typed Before"
    );
    expect(await color(page, "player1flat")).toBe("#336699");
    await cancelTheme(page, "asks");
    await expect(page.locator(".q-dialog")).toHaveCount(0);
  });

  // (merge-dev-3 re-review M10) Another theme chosen starts every editor
  // again from it: with the materials editor's changes unsaved, closed in
  // the theme editor's place, the selector asks first
  test("another theme chosen in the theme editor asks about the materials editor's", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await go(page, "/materials");
    await chooseTarget(page, "theme");
    await chooseTexture(page, "cap", "glass");
    await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
    const glass = await color(page, "player1special");
    await otherButton(materialsCard(page)).click();
    await expect(themeCard(page)).toBeVisible();
    await expect(materialsCard(page)).toHaveCount(0);
    await settledDialogs(page);
    const question = page.locator(".q-dialog .q-card", {
      hasText: "Abandon unsaved changes?",
    });
    const choose = async () => {
      await reveal(themeCard(page).locator(".q-select").first());
      await themeCard(page).locator(".q-select").first().click();
      await page
        .locator(".theme-selector-option", { hasText: "Aaron" })
        .first()
        .click();
    };

    await choose();
    await expect(question).toHaveCount(1);
    await question.getByRole("button", { name: "Cancel" }).click();
    await expect(question).toHaveCount(0);
    expect(await store(page, "state.ui.themeID")).toBe("classic");
    expect(await color(page, "player1special")).toBe(glass);
    expect(await store(page, "getters['themeEditor/parkedUnsaved']")).toBe(
      true
    );

    await choose();
    await expect(question).toHaveCount(1);
    await question.getByRole("button", { name: "OK" }).click();
    await expect(question).toHaveCount(0);
    await expect.poll(() => store(page, "state.ui.themeID")).toBe("aaron");
    expect(await store(page, "getters['themeEditor/parkedUnsaved']")).toBe(
      false
    );
    // (nothing left to ask about)
    await cancelTheme(page, "closes");
    await expect(page.locator(".q-dialog")).toHaveCount(0);
  });

  // (merge-dev-3 re-review M7) Reset, and a theme imported, put the name
  // typed before out of mind
  test("a name typed, then Reset: nothing to ask about, and not there again", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await go(page, "/theme");
    await expect(themeCard(page)).toBeVisible();
    await themeCard(page).getByLabel("Name").fill("Abandoned");
    await expect
      .poll(() => store(page, "state.themeEditor.sessions.theme.name"))
      .toBe("Abandoned");
    await reveal(
      themeCard(page).getByRole("button", { name: "Reset", exact: true })
    );
    await themeCard(page)
      .getByRole("button", { name: "Reset", exact: true })
      .click();
    await page
      .locator(".q-dialog .q-card")
      .last()
      .getByRole("button", { name: "OK" })
      .click();
    await expect(themeCard(page).getByLabel("Name")).toHaveValue("Classic");
    expect(
      await store(page, "'name' in state.themeEditor.sessions.theme")
    ).toBe(true);
    expect(
      await store(page, "state.themeEditor.sessions.theme.name === undefined")
    ).toBe(true);
    await otherButton(themeCard(page)).click();
    await expect(materialsCard(page)).toBeVisible();
    await settledDialogs(page);
    // (nothing unsaved: closes at once)
    await closeMaterials(page);
    await expect(page.locator(".q-dialog")).toHaveCount(0);
  });
});

test("every code button says Share where sharing is native, else Copy", async ({
  page,
}) => {
  const native = await store(page, "state.ui.nativeSharing");
  try {
    for (const [on, label] of [
      [true, "Share"],
      [false, "Copy"],
    ]) {
      await setUI(page, "nativeSharing", on);
      await openBoth(page);
      await expect(
        themeCard(page).locator("[data-theme-code]")
      ).toHaveAttribute("aria-label", label);
      await expect(
        materialsCard(page).locator("[data-materials-code]")
      ).toHaveAttribute("aria-label", label);
      await closeMaterials(page);
      await cancelTheme(page, "closes");
      await go(page, "/embed");
      await expect(
        page
          .locator(".q-dialog")
          .getByRole("button", { name: label, exact: true })
      ).toBeVisible();
      await go(page, "/");
      await expect(page.locator(".q-dialog")).toHaveCount(0);
    }
  } finally {
    await setUI(page, "nativeSharing", native);
  }
});

test("Back closes the editor opened last; reload opens what the address says", async ({
  page,
}) => {
  await openBoth(page);
  await page.goBack();
  await expect(materialsCard(page)).toHaveCount(0);
  await expect(themeCard(page)).toBeVisible();
  await expect.poll(() => path(page)).toBe("/theme");
  // A part chosen with both open: Back closes the materials editor alone
  // (narrower than the screen that puts the parts beside the editor)
  await page.setViewportSize({ width: 1360, height: 900 });
  await otherButton(themeCard(page)).click();
  await expect(materialsCard(page)).toBeVisible();
  await settledDialogs(page);
  await choosePart(materialsCard(page), "frame");
  await expect.poll(() => path(page)).toBe("/theme/materials/frame");
  await page.goBack();
  await expect.poll(() => path(page)).toBe("/theme");
  await expect(materialsCard(page)).toHaveCount(0);
  await expect(themeCard(page)).toBeVisible();

  await page.goto("/materials/cap/theme");
  await page.waitForFunction(() => window.app && window.app.$game);
  await installProbe(page);
  await expect(themeCard(page)).toBeVisible();
  await expect(materialsCard(page)).toBeVisible();
  await expect(
    materialsCard(page).locator("[data-material-editing]")
  ).toHaveAttribute("data-material-editing", "cap");
  // Side by side, not one on top of the other
  await settledDialogs(page);
  await expect.poll(() => apart(page)).toBe(true);
});

test("closing the editor opened first leaves the other at its own address", async ({
  page,
}) => {
  await openBoth(page);
  await choosePart(materialsCard(page), "frame");
  await expect.poll(() => path(page)).toBe("/theme/materials/frame");
  await cancelTheme(page, "closes");
  await expect(themeCard(page)).toHaveCount(0);
  await expect.poll(() => path(page)).toBe("/materials/frame");
  await expect(materialsCard(page)).toBeVisible();
  // Close then returns to where the editors were opened from
  await closeMaterials(page);
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  await expect.poll(() => path(page)).toBe("/");
});

test("a built-in theme is left as it was when both close", async ({ page }) => {
  const classic = await store(
    page,
    'JSON.parse(JSON.stringify(getters["ui/theme"]("classic").colors))'
  );
  await openBoth(page);
  const field = await colorField(page, "Player 1 Flat");
  await field.fill("#336699");
  await expect.poll(() => color(page, "player1flat")).toBe("#336699");
  await chooseTexture(page, "cap", "glass");
  await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
  // (asked first, its Glass unsaved: task 63)
  await closeMaterials(page);
  await discard(page);
  await expect(materialsCard(page)).toHaveCount(0);
  await cancelTheme(page, "asks");
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  await expect
    .poll(() => store(page, "state.ui.theme.colors"))
    .toMatchObject(classic);
  expect(await store(page, "state.ui.themeID")).toBe("classic");
});

// The theme editor's Cancel takes back its own changes, and only those,
// with the materials editor open or not; the materials editor keeps only
// its own on a theme of your own
const ownTheme = (page) =>
  page.evaluate(async () => {
    const { state, getters, dispatch } = window.app.$store;
    const theme = JSON.parse(JSON.stringify(getters["ui/theme"]("classic")));
    delete theme.isBuiltIn;
    Object.assign(theme, { id: "both-editors", name: "Both Editors" });
    await dispatch("ui/SET_UI", ["themes", [...state.ui.themes, theme]]);
    await dispatch("ui/SET_UI", ["themeID", "both-editors"]);
  });
const storedColor = (page, key) =>
  store(
    page,
    `state.ui.themes.find((theme) => theme.id === "both-editors").colors.${key}`
  );

for (const custom of [false, true]) {
  test(`Cancel in the theme editor takes back its colour, not the materials editor's Glass${
    custom ? ", on a theme of your own" : ""
  }`, async ({ page }) => {
    if (custom) {
      await ownTheme(page);
    }
    const flat = await color(page, "player1flat");
    // A colour in Theme, then Materials opened and Glass on Capstones
    await go(page, "/theme");
    await expect(themeCard(page)).toBeVisible();
    const field = await colorField(page, "Player 1 Flat");
    await field.fill("#336699");
    await expect.poll(() => color(page, "player1flat")).toBe("#336699");
    await otherButton(themeCard(page)).click();
    await expect(materialsCard(page)).toBeVisible();
    await settledDialogs(page);
    await chooseTarget(page, "mine");
    await chooseTexture(page, "cap", "glass");
    await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
    const glass = await color(page, "player1special");
    if (custom) {
      // Neither kept yet: Materials' Glass waits for its Save (task 39 fix
      // 2), the Theme editor's colour for its own, which (with Reset)
      // stays enabled
      expect(await storedColor(page, "player1special")).not.toBe(glass);
      expect(await storedColor(page, "player1flat")).toBe(flat);
      await expect(
        themeCard(page).getByRole("button", { name: "Save" })
      ).toBeEnabled();
      await expect(
        themeCard(page).getByRole("button", { name: "Reset" })
      ).toBeEnabled();
    }
    await cancelTheme(page, "asks");
    await expect(themeCard(page)).toHaveCount(0);
    await expect(materialsCard(page)).toBeVisible();
    // The colour back, the part still glass
    await expect.poll(() => color(page, "player1flat")).toBe(flat);
    expect(await color(page, "player1special")).toBe(glass);
    // (the materials editor still shows the Capstones' page, Glass chosen)
    await expect(
      materialsCard(page).locator('[data-texture="glass"]')
    ).toHaveAttribute("tabindex", "0");
    if (custom) {
      // Materials' Save keeps its Glass, not the cancelled colour
      expect(await storedColor(page, "player1special")).not.toBe(glass);
      await saveMaterials(page);
      await expect(page.locator(".q-dialog")).toHaveCount(0);
      await expect.poll(() => storedColor(page, "player1special")).toBe(glass);
      expect(await storedColor(page, "player1flat")).toBe(flat);
      expect(await color(page, "player1flat")).toBe(flat);
      expect(await color(page, "player1special")).toBe(glass);
    }
  });
}

// A colour both changed: Cancel in the theme editor leaves it as the
// materials editor last made it, when that was after the theme editor
// opened; else as it was when the theme editor opened
test("a colour both editors changed goes back to the materials editor's", async ({
  page,
}) => {
  await openBoth(page);
  await chooseTarget(page, "mine");
  const special = await colorField(page, "Player 1 Capstone");
  // Theme, then Materials' Glass on it: Materials' is the later
  await special.fill("#112233");
  await expect.poll(() => color(page, "player1special")).toBe("#112233");
  await chooseTexture(page, "cap", "glass");
  await expect.poll(() => color(page, "player1special")).toBe("#11223380");
  await cancelTheme(page, "asks");
  await expect(themeCard(page)).toHaveCount(0);
  await settledDialogs(page);
  expect(await color(page, "player1special")).toBe("#11223380");
  // Materials' Glass, then Theme over it: Theme's is taken back
  await otherButton(materialsCard(page)).click();
  await expect(themeCard(page)).toBeVisible();
  await settledDialogs(page);
  const again = await colorField(page, "Player 1 Capstone");
  await again.fill("#445566");
  await expect.poll(() => color(page, "player1special")).toBe("#445566");
  await cancelTheme(page, "asks");
  await expect(themeCard(page)).toHaveCount(0);
  await expect.poll(() => color(page, "player1special")).toBe("#11223380");
});

test("a theme of your own keeps the materials editor's changes, not the cancelled theme editor's", async ({
  page,
}) => {
  await ownTheme(page);
  const flat = await color(page, "player1flat");
  await openBoth(page);
  await chooseTarget(page, "mine");
  const field = await colorField(page, "Player 1 Flat");
  await field.fill("#336699");
  await expect.poll(() => color(page, "player1flat")).toBe("#336699");
  await chooseTexture(page, "cap", "glass");
  await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
  await cancelTheme(page, "asks");
  await expect(themeCard(page)).toHaveCount(0);
  // (its Glass kept by its Save: task 39 fix 2)
  await saveMaterials(page);
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  expect(await storedColor(page, "player1flat")).toBe(flat);
  await expect.poll(() => storedColor(page, "player1special")).toMatch(/80$/);
  expect(await color(page, "player1flat")).toBe(flat);
  expect(await color(page, "player1special")).toMatch(/80$/);
});

// (M1) The last editor closed puts the board's theme back as it starts to
// close, not once it has gone
test("Cancel puts the board's theme back as the editor starts to close", async ({
  page,
}) => {
  const classic = await color(page, "player1flat");
  await go(page, "/theme");
  await expect(themeCard(page)).toBeVisible();
  const field = await colorField(page, "Player 1 Flat");
  await field.fill("#336699");
  await expect.poll(() => color(page, "player1flat")).toBe("#336699");
  // Each frame till the card has gone: whether it is there, and the colour
  await page.evaluate(() => {
    window.__frames = [];
    const step = () => {
      const card = document.querySelector(".theme-config .dialog-content");
      window.__frames.push({
        card: Boolean(card),
        flat: window.app.$store.state.ui.theme.colors.player1flat,
      });
      if (card || window.__frames.length < 2) {
        requestAnimationFrame(step);
      }
    };
    step();
  });
  await cancelTheme(page, "asks");
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  const frames = await page.evaluate(() => {
    const frames = window.__frames;
    delete window.__frames;
    return frames;
  });
  // Put back while the card was still fading out
  expect(
    frames.some(({ card, flat }) => card && flat === classic),
    JSON.stringify(frames)
  ).toBe(true);
  await expect.poll(() => color(page, "player1flat")).toBe(classic);
});

// (F2) On a narrow screen with both in the address, the editor shown is
// not the last: its Cancel takes back its own changes only, and the other
// (hidden) keeps its own
test("Cancel on a narrow screen leaves the hidden editor's changes", async ({
  page,
}) => {
  const flat = await color(page, "player1flat");
  await go(page, "/materials");
  await chooseTexture(page, "cap", "glass");
  await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
  const glass = await color(page, "player1special");
  await otherButton(materialsCard(page)).click();
  await expect(themeCard(page)).toBeVisible();
  await settledDialogs(page);
  const field = await colorField(page, "Player 1 Flat");
  await field.fill("#336699");
  await expect.poll(() => color(page, "player1flat")).toBe("#336699");
  // Narrower: Theme (opened last) shown alone
  await page.setViewportSize({ width: 700, height: 900 });
  await expect(materialsCard(page)).toHaveCount(0);
  await expect(themeCard(page)).toBeVisible();
  await settledDialogs(page);
  await cancelTheme(page, "asks");
  await expect(themeCard(page)).toHaveCount(0);
  await expect(materialsCard(page)).toBeVisible();
  await expect.poll(() => color(page, "player1flat")).toBe(flat);
  expect(await color(page, "player1special")).toBe(glass);
  await expect(
    materialsCard(page).locator('[data-texture="glass"]')
  ).toHaveAttribute("tabindex", "0");
});

// (F2) The hidden editor is still open: another dialog then closes it
// too, and a built-in theme is left as it was
// (task 63 fix round 1, I-2) The materials editor hidden by a narrow
// screen, its changes unsaved, left by its route: asked as when shown;
// Cancel keeps it, hidden, with its changes, on its route; Discard drops it
test("a hidden materials editor with unsaved changes asks before it goes", async ({
  page,
}) => {
  const classic = await color(page, "player1special");
  await openBoth(page);
  await chooseTexture(page, "cap", "glass");
  await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
  const glass = await color(page, "player1special");
  await page.setViewportSize({ width: 700, height: 900 });
  await expect(themeCard(page)).toHaveCount(0);
  await settledDialogs(page);
  // The Theme editor shown in its place: Materials hidden, still open
  await otherButton(materialsCard(page)).click();
  await expect(themeCard(page)).toBeVisible();
  await expect(materialsCard(page)).toHaveCount(0);
  await settledDialogs(page);
  expect(await store(page, "state.themeEditor.sessions.materials.hidden")).toBe(
    true
  );
  const there = await path(page);
  // Back, to the Theme editor alone: asked; Cancel keeps it all
  await page.goBack();
  await expect(discardQuestion(page)).toBeVisible();
  await discardQuestion(page).getByRole("button", { name: "Cancel" }).click();
  await expect(discardQuestion(page)).toHaveCount(0);
  expect(await path(page)).toBe(there);
  await expect(themeCard(page)).toBeVisible();
  expect(await color(page, "player1special")).toBe(glass);
  expect(await store(page, "state.themeEditor.editors")).toContain("materials");
  // Another dialog: asked; Discard drops it, its Glass taken back
  await go(page, "/help", { asks: true });
  await expect(themeCard(page)).toHaveCount(0);
  await expect.poll(() => color(page, "player1special")).toBe(classic);
  expect(await store(page, "state.themeEditor.editors")).toEqual([]);
});

test("another dialog on a narrow screen closes the hidden editor too", async ({
  page,
}) => {
  const classic = await color(page, "player1special");
  await openBoth(page);
  await chooseTexture(page, "cap", "glass");
  await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
  await page.setViewportSize({ width: 700, height: 900 });
  await expect(themeCard(page)).toHaveCount(0);
  await settledDialogs(page);
  // (Materials' Glass unsaved: asked first, task 63)
  await go(page, "/help", { asks: true });
  await expect(materialsCard(page)).toHaveCount(0);
  await expect.poll(() => color(page, "player1special")).toBe(classic);
  expect(await store(page, "state.themeEditor.editors")).toEqual([]);
});

// (N1) Saved while the other editor is hidden: the hidden one stays only
// as long as the address names it, and leaves nothing behind
test("a save with the other editor hidden leaves no editor behind", async ({
  page,
}) => {
  const classic = await color(page, "player1special");
  await openBoth(page);
  await page.setViewportSize({ width: 700, height: 900 });
  await expect(themeCard(page)).toHaveCount(0);
  await expect(materialsCard(page)).toBeVisible();
  await settledDialogs(page);
  await chooseTexture(page, "cap", "glass");
  await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
  const bar = materialsCard(page).locator("[data-material-save]");
  await bar.locator("input").fill("Ghostless");
  await bar.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => store(page, "state.ui.themeID")).toBe("ghostless");
  await go(page, "/help");
  await expect(materialsCard(page)).toHaveCount(0);
  await expect.poll(() => store(page, "state.themeEditor.editors")).toEqual([]);
  // Later, Materials alone on a built-in theme: its Close takes back the
  // unsaved Glass
  await page.evaluate(async () => {
    await window.app.$router.replace("/").catch(() => {});
  });
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  await setUI(page, "themeID", "classic");
  await go(page, "/materials");
  await chooseTexture(page, "cap", "glass");
  await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
  // (asked first, its Glass unsaved: task 63)
  await closeMaterials(page);
  await discard(page);
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  await expect.poll(() => color(page, "player1special")).toBe(classic);
  expect(await store(page, "state.ui.themeID")).toBe("classic");
});

test("Materials' Reset puts the colours back in the Theme editor too", async ({
  page,
}) => {
  const classic = await store(
    page,
    'getters["ui/theme"]("classic").colors.player1special'
  );
  await openBoth(page);
  await chooseTexture(page, "cap", "glass");
  const special = await colorField(page, "Player 1 Capstone");
  await expect(special).toHaveValue(/80$/);
  // (Materials, grown wider by its part's page, under the Theme card last
  // pressed: brought to the front by a press on its header)
  await materialsCard(page).locator("header .text-h6").click();
  await materialsCard(page)
    .getByRole("button", { name: "Reset", exact: true })
    .click();
  await page.locator(".q-dialog").getByRole("button", { name: "OK" }).click();
  await expect.poll(() => color(page, "player1special")).toBe(classic);
  await expect(special).toHaveValue(classic);
});

test("another dialog closes both", async ({ page }) => {
  await openBoth(page);
  await chooseTexture(page, "cap", "glass");
  await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
  // (Materials' Glass unsaved: asked first, task 63)
  await go(page, "/help", { asks: true });
  await expect(themeCard(page)).toHaveCount(0);
  await expect(materialsCard(page)).toHaveCount(0);
  await expect
    .poll(() => color(page, "player1special"))
    .toBe(
      await store(page, 'getters["ui/theme"]("classic").colors.player1special')
    );
});

// History: the editors and the materials editor's part pages, closed in
// any order and any way, leave nothing behind

// A marked entry for the history to come back to, under the editors
const markHistory = (page) =>
  page.evaluate(() =>
    window.history.pushState(
      { ...window.history.state, editorsTest: true },
      "",
      window.location.href
    )
  );
const atMark = (page) =>
  page.evaluate(() =>
    Boolean(window.history.state && window.history.state.editorsTest)
  );
// No editor mounted, back on the marked entry; one Back opens none
const allClosed = async (page) => {
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  await expect.poll(() => path(page)).toBe("/");
  await expect.poll(() => atMark(page)).toBe(true);
  await page.goBack();
  await expect.poll(() => atMark(page)).toBe(false);
  await expect.poll(() => path(page)).toBe("/");
  await expect(page.locator(".q-dialog")).toHaveCount(0);
};
const openPartPage = async (page, part) => {
  await choosePart(materialsCard(page), part);
};
// Both open: "none" Theme then Materials; "before" Materials, its Frame
// page, then Theme; "after" Theme, Materials, then the Frame page
const OPENINGS = {
  none: async (page) => {
    await openBoth(page);
  },
  before: async (page) => {
    await go(page, "/materials");
    await expect(materialsCard(page)).toBeVisible();
    await openPartPage(page, "frame");
    await expect.poll(() => path(page)).toBe("/materials/frame");
    await otherButton(materialsCard(page)).click();
    await expect(themeCard(page)).toBeVisible();
    await settledDialogs(page);
    await expect.poll(() => path(page)).toBe("/materials/frame/theme");
  },
  after: async (page) => {
    await openBoth(page);
    await openPartPage(page, "frame");
    await expect.poll(() => path(page)).toBe("/theme/materials/frame");
  },
};
const CARDS = { theme: themeCard, materials: materialsCard };
// Closes an editor: its header's X, its footer's button, Escape from
// inside it
const WAYS = {
  // (first in the header's reversed row of buttons: DialogHeader.vue)
  x: (page, editor) =>
    CARDS[editor](page)
      .locator("header .q-item__section--top .q-btn")
      .first()
      .click(),
  footer: (page, editor) =>
    editor === "theme" ? cancelTheme(page, "closes") : closeMaterials(page),
  escape: async (page, editor) => {
    await CARDS[editor](page).locator("[data-editor-other]").focus();
    await page.keyboard.press("Escape");
  },
};

// Materials opened from the Theme editor edits the theme's materials ("This
// Theme's"), as part of the Theme editor's edit: its Save keeps them, its
// Cancel takes them back
const targetButton = (page, target) =>
  materialsCard(page).locator(`[data-material-target="${target}"]`);
const chooseTarget = async (page, target) => {
  await targetButton(page, target).click();
  await expect(targetButton(page, target)).toHaveAttribute(
    "aria-pressed",
    "true"
  );
};
const board1 = (page) => store(page, 'getters["ui/materials"].board1.texture');

test("Materials opened from the Theme editor edits the theme's", async ({
  page,
}) => {
  await openBoth(page);
  await expect(targetButton(page, "theme")).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  // (from Materials the other way round: mine, as the theme has none)
  await cancelTheme(page, "closes");
  await expect(themeCard(page)).toHaveCount(0);
  await closeMaterials(page);
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  await go(page, "/materials");
  await expect(targetButton(page, "mine")).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await otherButton(materialsCard(page)).click();
  await expect(themeCard(page)).toBeVisible();
  await expect(targetButton(page, "mine")).toHaveAttribute(
    "aria-pressed",
    "true"
  );
});

// (task 39 fix 1) The Theme editor's Save keeps its own changes, the
// Materials editor's waiting for its own Save, on the theme saved
test("a theme saved with materials keeps them", async ({ page }) => {
  await go(page, "/theme");
  await expect(themeCard(page)).toBeVisible();
  await themeCard(page).getByLabel("Name").fill("Woody");
  await otherButton(themeCard(page)).click();
  await expect(materialsCard(page)).toBeVisible();
  await settledDialogs(page);
  await chooseTexture(page, "all", "wood");
  await expect
    .poll(() =>
      store(page, "state.ui.theme.materials && state.ui.theme.materials.all")
    )
    .toEqual({ texture: "wood" });
  // (Materials, grown by its part's page and name bar, may cover the Theme
  // card: brought to the front by a press on its header)
  await themeCard(page).locator("header .text-h6").click();
  await themeCard(page).getByRole("button", { name: "Save" }).click();
  await expect(themeCard(page)).toHaveCount(0);
  await expect.poll(() => store(page, "state.ui.themes[0].id")).toBe("woody");
  expect(await store(page, "state.ui.themes[0].materials")).toBeUndefined();
  expect(await store(page, "state.ui.themeID")).toBe("woody");
  // The materials still drawn, unsaved, now on a theme of your own
  expect(await board1(page)).toBe("wood");
  await expect(materialsCard(page).locator("[data-material-save]")).toHaveCount(
    0
  );
  await saveMaterials(page);
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  await expect
    .poll(() => store(page, "state.ui.themes[0].materials.all.texture"))
    .toBe("wood");
  expect(await store(page, "state.ui.themeID")).toBe("woody");
  expect(await board1(page)).toBe("wood");
});

// (task 39 fix 1, e) Both open: Glass and materials on This Theme's are the
// Materials editor's, waiting for its own Save; the Theme editor's colour
// waits for its Save. Each Save keeps its own changes only; each Cancel
// takes back its own only.
for (const first of ["theme", "materials"]) {
  test(`with both open, each Save keeps its own changes, ${first} first`, async ({
    page,
  }) => {
    await ownTheme(page);
    const flat = await color(page, "player1flat");
    const special = await color(page, "player1special");
    await openBoth(page);
    // Theme: a colour; Materials: wood on Flats, Glass on Capstones
    const field = await colorField(page, "Player 1 Flat");
    await field.fill("#336699");
    await expect.poll(() => color(page, "player1flat")).toBe("#336699");
    await chooseTexture(page, "flat", "wood");
    await chooseTexture(page, "cap", "glass");
    await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
    const glass = await color(page, "player1special");
    // The edited theme's colour, in the Theme editor too; nothing kept yet
    await expect(await colorField(page, "Player 1 Capstone")).toHaveValue(
      /80$/
    );
    expect(
      await store(page, "state.ui.theme.materials.players[1].flat")
    ).toEqual(expect.objectContaining({ texture: "wood" }));
    expect(await storedColor(page, "player1flat")).toBe(flat);
    expect(await storedColor(page, "player1special")).toBe(special);
    expect(await savedMaterials(page)).toBeUndefined();
    if (first === "theme") {
      // Theme's Save: its colour kept, not the Materials editor's changes,
      // which stay drawn, unsaved
      await themeCard(page).locator("header .text-h6").click();
      await themeCard(page).getByRole("button", { name: "Save" }).click();
      await expect(themeCard(page)).toHaveCount(0);
      await expect.poll(() => storedColor(page, "player1flat")).toBe("#336699");
      expect(await storedColor(page, "player1special")).toBe(special);
      expect(await savedMaterials(page)).toBeUndefined();
      expect(await color(page, "player1special")).toBe(glass);
      expect(await board1(page)).toBe("none");
      expect(
        await store(page, "state.ui.theme.materials.players[1].flat.texture")
      ).toBe("wood");
      // Materials' Cancel: its own taken back, the Theme editor's kept
      // (asked first: task 63)
      await closeMaterials(page);
      await discard(page);
      await expect(page.locator(".q-dialog")).toHaveCount(0);
      expect(await color(page, "player1special")).toBe(special);
      expect(await store(page, "state.ui.theme.materials")).toBeUndefined();
      expect(await color(page, "player1flat")).toBe("#336699");
      expect(await storedColor(page, "player1flat")).toBe("#336699");
    } else {
      // Materials' Save: its own kept, not the Theme editor's colour
      await materialsCard(page).locator("header .text-h6").click();
      await saveMaterials(page);
      await expect(materialsCard(page)).toHaveCount(0);
      await expect.poll(() => storedColor(page, "player1special")).toBe(glass);
      expect((await savedMaterials(page)).players[1].flat.texture).toBe("wood");
      expect(await storedColor(page, "player1flat")).toBe(flat);
      expect(await color(page, "player1flat")).toBe("#336699");
      // Theme's Cancel: its own taken back, the Materials editor's kept
      await expect(
        themeCard(page).getByRole("button", { name: "Save" })
      ).toBeEnabled();
      await cancelTheme(page, "asks");
      await expect(page.locator(".q-dialog")).toHaveCount(0);
      expect(await color(page, "player1flat")).toBe(flat);
      expect(await color(page, "player1special")).toBe(glass);
      expect(
        await store(page, "state.ui.theme.materials.players[1].flat.texture")
      ).toBe("wood");
      expect(await storedColor(page, "player1special")).toBe(glass);
    }
  });
}

// (task 39 fix 2, e) The same with Glass set from My Materials: its
// colours are the Materials editor's unsaved theme change, kept only by its
// own Save
for (const first of ["theme", "materials"]) {
  test(`with both open, Glass from My Materials waits for Materials' Save, ${first} first`, async ({
    page,
  }) => {
    await ownTheme(page);
    const flat = await color(page, "player1flat");
    const special = await color(page, "player1special");
    await openBoth(page);
    await chooseTarget(page, "mine");
    const field = await colorField(page, "Player 1 Flat");
    await field.fill("#336699");
    await expect.poll(() => color(page, "player1flat")).toBe("#336699");
    await chooseTexture(page, "cap", "glass");
    await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
    const glass = await color(page, "player1special");
    // Nothing kept yet; Materials offers Cancel and Save
    expect(await storedColor(page, "player1special")).toBe(special);
    expect(await storedColor(page, "player1flat")).toBe(flat);
    await expect(
      materialsCard(page).locator("[data-material-save-theme]")
    ).toBeEnabled();
    if (first === "theme") {
      await themeCard(page).locator("header .text-h6").click();
      await themeCard(page).getByRole("button", { name: "Save" }).click();
      await expect(themeCard(page)).toHaveCount(0);
      await expect.poll(() => storedColor(page, "player1flat")).toBe("#336699");
      expect(await storedColor(page, "player1special")).toBe(special);
      expect(await color(page, "player1special")).toBe(glass);
      // Materials' Cancel: its Glass taken back, never kept
      // (asked first: task 63)
      await closeMaterials(page);
      await discard(page);
      await expect(page.locator(".q-dialog")).toHaveCount(0);
      expect(await color(page, "player1special")).toBe(special);
      expect(await color(page, "player1flat")).toBe("#336699");
      expect(await storedColor(page, "player1special")).toBe(special);
    } else {
      await materialsCard(page).locator("header .text-h6").click();
      await saveMaterials(page);
      await expect(materialsCard(page)).toHaveCount(0);
      await expect.poll(() => storedColor(page, "player1special")).toBe(glass);
      expect(await storedColor(page, "player1flat")).toBe(flat);
      await cancelTheme(page, "asks");
      await expect(page.locator(".q-dialog")).toHaveCount(0);
      expect(await color(page, "player1flat")).toBe(flat);
      expect(await color(page, "player1special")).toBe(glass);
      expect(await storedColor(page, "player1flat")).toBe(flat);
    }
  });
}

// (final I1) Another theme chosen as the board's menu chooses it
// (ui/SET_UI themeID) while an editor is open: closing the editor leaves it
// chosen, and the editor's changes to it from then on are its own
const chooseTheme = (page, id) =>
  page.evaluate(async (id) => {
    await window.app.$store.dispatch("ui/SET_UI", ["themeID", id]);
  }, id);
const addOwnTheme = (page) =>
  page.evaluate(async () => {
    const { state, getters, dispatch } = window.app.$store;
    const theme = JSON.parse(JSON.stringify(getters["ui/theme"]("classic")));
    delete theme.isBuiltIn;
    Object.assign(theme, { id: "both-editors", name: "Both Editors" });
    await dispatch("ui/SET_UI", ["themes", [...state.ui.themes, theme]]);
  });

test("a theme chosen from the board's menu with Materials open stays chosen, and keeps its Glass", async ({
  page,
}) => {
  await addOwnTheme(page);
  await go(page, "/materials");
  await expect(materialsCard(page)).toBeVisible();
  await chooseTheme(page, "both-editors");
  await expect
    .poll(() => store(page, "state.ui.theme.id"))
    .toBe("both-editors");
  await chooseTexture(page, "cap", "glass");
  await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
  // Kept by Save, as on any theme of your own (task 39 fix 2)
  expect(await storedColor(page, "player1special")).not.toMatch(/80$/);
  await saveMaterials(page);
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  expect(await store(page, "state.ui.theme.id")).toBe("both-editors");
  expect(await store(page, "state.ui.themeID")).toBe("both-editors");
  expect(await color(page, "player1special")).toMatch(/80$/);
  expect(await storedColor(page, "player1special")).toMatch(/80$/);
  expect(await store(page, "state.themeEditor.initialTheme")).toBe(null);
});

test("a theme chosen from the board's menu with the Theme editor open stays chosen", async ({
  page,
}) => {
  await go(page, "/theme");
  await expect(themeCard(page)).toBeVisible();
  await chooseTheme(page, "zen");
  await expect.poll(() => store(page, "state.ui.theme.id")).toBe("zen");
  await cancelTheme(page, "closes");
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  expect(await store(page, "state.ui.theme.id")).toBe("zen");
  expect(await store(page, "state.ui.themeID")).toBe("zen");
});

// (Task 11 M1) Edits on This Theme's made about the Theme editor's Save or
// Cancel: each counted by the editors as they were when it was made
const savedMaterials = (page) =>
  store(
    page,
    'state.ui.themes.find((theme) => theme.id === "both-editors").materials'
  );
const WOOD_SET = normalizeMaterialSet({ all: { texture: "wood" } });
const STONE_SET = normalizeMaterialSet({ all: { texture: "stone" } });
const METAL_SET = normalizeMaterialSet({ all: { texture: "metal" } });
// The Materials dialog's materials set to each of `sets` in turn, at once
// (the last still waiting to be drawn), then, with `button`, the Theme
// card's button of that name pressed, all in one task
const editThenPress = (page, sets, button) =>
  page.evaluate(
    ({ sets, button }) => {
      const walk = (vm) =>
        vm.$options.name === "MaterialsConfig"
          ? vm
          : vm.$children.map(walk).find(Boolean);
      const materials = walk(window.app);
      sets.forEach((set) => materials.setMaterials(set));
      if (button) {
        [...document.querySelectorAll(".theme-config .dialog-content button")]
          .find(
            (node) =>
              node.textContent.trim().toLowerCase() === button.toLowerCase()
          )
          .click();
      }
    },
    { sets, button }
  );

// (task 39 fix 1) Edits on This Theme's are the Materials editor's however
// the Theme editor closes about them: still on their way as it saves, or
// made as it closes, they are drawn, not saved by it, and wait for the
// Materials editor's own Save (or are taken back by its Cancel)
for (const end of ["Save", "Cancel"]) {
  test(`an edit on This Theme's still on its way when the Theme editor saves waits for Materials' ${end}`, async ({
    page,
  }) => {
    await ownTheme(page);
    await openBoth(page);
    await expect(targetButton(page, "theme")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await editThenPress(page, [STONE_SET]);
    await expect
      .poll(() => store(page, "state.ui.theme.materials"))
      .toEqual(STONE_SET);
    // (a change of the Theme editor's own, so its Save is on)
    const field = await colorField(page, "Player 1 Flat");
    await field.fill("#336699");
    await expect(
      themeCard(page).getByRole("button", { name: "Save" })
    ).toBeEnabled();
    await editThenPress(page, [METAL_SET, WOOD_SET], "Save");
    await expect(themeCard(page)).toHaveCount(0);
    await expect.poll(() => storedColor(page, "player1flat")).toBe("#336699");
    expect(await savedMaterials(page)).toBeUndefined();
    expect(await store(page, "state.ui.theme.materials")).toEqual(WOOD_SET);
    if (end === "Save") {
      await saveMaterials(page);
      await expect(page.locator(".q-dialog")).toHaveCount(0);
      await expect.poll(() => savedMaterials(page)).toEqual(WOOD_SET);
      expect(await store(page, "state.ui.theme.materials")).toEqual(WOOD_SET);
    } else {
      // (asked first, its edit unsaved: task 63)
      await closeMaterials(page);
      await discard(page);
      await expect(page.locator(".q-dialog")).toHaveCount(0);
      expect(await store(page, "state.ui.theme.materials")).toBeUndefined();
      expect(await savedMaterials(page)).toBeUndefined();
    }
    expect(await storedColor(page, "player1flat")).toBe("#336699");
  });
}

for (const button of ["Save", "Cancel"]) {
  test(`an edit on This Theme's while the Theme editor closes by ${button} is the Materials editor's`, async ({
    page,
  }) => {
    await ownTheme(page);
    await openBoth(page);
    await expect(targetButton(page, "theme")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    // (a change of the Theme editor's own, so its Save is on)
    const field = await colorField(page, "Player 1 Flat");
    await field.fill("#336699");
    await expect(
      themeCard(page).getByRole("button", { name: "Save" })
    ).toBeEnabled();
    // Pressed, and the press handled, the card still closing
    await editThenPress(page, [], button);
    if (button === "Cancel") {
      // (asked first, its change unsaved; answered, it starts to close)
      await expect(discardQuestion(page)).toBeVisible();
      await discardQuestion(page)
        .getByRole("button", { name: "Discard" })
        .evaluate((node) => node.click());
    }
    await expect(themeCard(page)).toHaveCount(1);
    await editThenPress(page, [WOOD_SET]);
    await expect(themeCard(page)).toHaveCount(0);
    // The Materials editor's own edit: drawn, waiting for its Save
    await expect
      .poll(() => store(page, "state.ui.theme.materials"))
      .toEqual(WOOD_SET);
    expect(await savedMaterials(page)).toBeUndefined();
    await saveMaterials(page);
    await expect(page.locator(".q-dialog")).toHaveCount(0);
    await expect.poll(() => savedMaterials(page)).toEqual(WOOD_SET);
    expect(await store(page, "state.ui.theme.materials")).toEqual(WOOD_SET);
  });
}

// (Task 11 M2) On a narrow screen, the Theme editor shown in Materials'
// place and back: Materials as it was left, on the set it was editing
test("on a narrow screen, Materials keeps its set across the Theme editor", async ({
  page,
}) => {
  // Hidden by the Theme editor (both in the address)
  await openBoth(page);
  await chooseTarget(page, "mine");
  await page.setViewportSize({ width: 700, height: 900 });
  await expect(themeCard(page)).toHaveCount(0);
  await settledDialogs(page);
  await otherButton(materialsCard(page)).click();
  await expect(themeCard(page)).toBeVisible();
  await expect(materialsCard(page)).toHaveCount(0);
  await settledDialogs(page);
  await otherButton(themeCard(page)).click();
  await expect(materialsCard(page)).toBeVisible();
  await expect(targetButton(page, "mine")).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await settledDialogs(page);
  await closeMaterials(page);
  await expect(materialsCard(page)).toHaveCount(0);
  await settledDialogs(page);
  await cancelTheme(page, "closes");
  await expect(page.locator(".q-dialog")).toHaveCount(0);

  // Closed in the Theme editor's place (Materials alone)
  await go(page, "/materials");
  await expect(materialsCard(page)).toBeVisible();
  await chooseTarget(page, "theme");
  await chooseTarget(page, "mine");
  await otherButton(materialsCard(page)).click();
  await expect(themeCard(page)).toBeVisible();
  await expect(materialsCard(page)).toHaveCount(0);
  await settledDialogs(page);
  await otherButton(themeCard(page)).click();
  await expect(materialsCard(page)).toBeVisible();
  await expect(targetButton(page, "mine")).toHaveAttribute(
    "aria-pressed",
    "true"
  );
});

// (Task 11 M3) "Reset to the Saved Materials": the theme's as it is saved,
// not as Materials found it (the Theme editor's unsaved change)
const resetMenu = async (page) => {
  await materialsCard(page)
    .getByRole("button", { name: "Reset", exact: true })
    .click();
  const items = page.locator(".q-menu .q-item");
  await expect(items.first()).toBeVisible();
  return items;
};
// (as its Import of a theme's code does)
const themeMaterials = (page, materials) =>
  page.evaluate(async (materials) => {
    const { state, dispatch } = window.app.$store;
    const theme = JSON.parse(JSON.stringify(state.ui.theme));
    delete theme.materials;
    await dispatch("themeEditor/PREVIEW", {
      editor: "theme",
      theme: materials ? { ...theme, materials } : theme,
    });
  }, materials);
test("Reset to the Saved Materials puts back the theme's as saved", async ({
  page,
}) => {
  await setUI(page, "board3DMaterials", METAL_SET);
  await ownTheme(page);
  // Saved with none; some given in the Theme editor: none to put back
  await go(page, "/theme");
  await themeMaterials(page, METAL_SET);
  await expect
    .poll(() => store(page, "state.ui.theme.materials"))
    .toEqual(METAL_SET);
  await otherButton(themeCard(page)).click();
  await expect(materialsCard(page)).toBeVisible();
  await settledDialogs(page);
  await expect(targetButton(page, "theme")).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  let items = await resetMenu(page);
  await expect(items.filter({ hasText: "Saved" })).toHaveCount(0);
  await materialsCard(page)
    .getByRole("button", { name: "Reset", exact: true })
    .click();
  await expect(page.locator(".q-menu")).toHaveCount(0);
  await closeMaterials(page);
  await expect(materialsCard(page)).toHaveCount(0);
  await cancelTheme(page, "asks");
  await expect(page.locator(".q-dialog")).toHaveCount(0);

  // Saved with wood; taken away in the Theme editor: wood put back
  await page.evaluate(async (materials) => {
    const { state, dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", [
      "themes",
      state.ui.themes.map((theme) =>
        theme.id === "both-editors" ? { ...theme, materials } : theme
      ),
    ]);
    await dispatch("ui/SET_UI", ["themeID", "both-editors"]);
  }, WOOD_SET);
  await go(page, "/theme");
  await themeMaterials(page, undefined);
  await expect
    .poll(() => store(page, "'materials' in state.ui.theme"))
    .toBe(false);
  await otherButton(themeCard(page)).click();
  await expect(materialsCard(page)).toBeVisible();
  await settledDialogs(page);
  items = await resetMenu(page);
  await items.filter({ hasText: "Reset to the Saved Materials" }).click();
  await page.locator(".q-dialog").getByRole("button", { name: "OK" }).click();
  await expect
    .poll(() => store(page, "state.ui.theme.materials"))
    .toEqual(WOOD_SET);
});

test("Materials closed beside the Theme editor opens again on the theme's", async ({
  page,
}) => {
  await openBoth(page);
  await chooseTarget(page, "mine");
  await closeMaterials(page);
  await expect(materialsCard(page)).toHaveCount(0);
  await settledDialogs(page);
  await otherButton(themeCard(page)).click();
  await expect(materialsCard(page)).toBeVisible();
  await expect(targetButton(page, "theme")).toHaveAttribute(
    "aria-pressed",
    "true"
  );
});

test.describe("history", () => {
  for (const opening of Object.keys(OPENINGS)) {
    for (const first of ["theme", "materials"]) {
      const second = first === "theme" ? "materials" : "theme";
      for (const way of Object.keys(WAYS)) {
        test(`part page ${opening}: ${first} then ${second}, by ${way}`, async ({
          page,
        }) => {
          await markHistory(page);
          await OPENINGS[opening](page);
          await WAYS[way](page, first);
          await expect(CARDS[first](page)).toHaveCount(0);
          await expect(CARDS[second](page)).toBeVisible();
          await settledDialogs(page);
          await WAYS[way](page, second);
          await allClosed(page);
        });
      }
    }
    test(`part page ${opening}: both by Back`, async ({ page }) => {
      await markHistory(page);
      await OPENINGS[opening](page);
      for (let i = 0; i < 4 && (await page.locator(".q-dialog").count()); i++) {
        await page.goBack();
        await settledDialogs(page);
      }
      await allClosed(page);
    });
  }

  test("a part page under the theme editor: Cancel, then Close, leaves no editor", async ({
    page,
  }) => {
    const classic = await store(
      page,
      'getters["ui/theme"]("classic").colors.player1special'
    );
    await markHistory(page);
    await go(page, "/materials");
    await chooseTexture(page, "cap", "glass");
    await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
    await expect.poll(() => path(page)).toBe("/materials/cap");
    await otherButton(materialsCard(page)).click();
    await expect(themeCard(page)).toBeVisible();
    await settledDialogs(page);
    await cancelTheme(page, "closes");
    await expect(themeCard(page)).toHaveCount(0);
    await expect.poll(() => path(page)).toBe("/materials/cap");
    await settledDialogs(page);
    // (asked first, its Glass unsaved: task 63)
    await closeMaterials(page);
    await discard(page);
    await expect(page.locator(".q-dialog")).toHaveCount(0);
    await expect.poll(() => path(page)).toBe("/");
    await expect.poll(() => atMark(page)).toBe(true);
    // The built-in theme's unsaved Glass put back
    await expect.poll(() => color(page, "player1special")).toBe(classic);
    // And it opens again
    await page.evaluate(async () => {
      await window.app.$router.push({ name: "materials" }).catch(() => {});
    });
    await expect(materialsCard(page)).toBeVisible();
    await settledDialogs(page);
    await closeMaterials(page);
    await allClosed(page);
  });

  // (F1) Another dialog over the editors and back: the editors pick up
  // their history where it was
  const settingsAndBack = async (page, close) => {
    await go(page, { name: "settings" });
    await expect(page.locator(".q-dialog")).toHaveCount(1);
    await expect(themeCard(page)).toHaveCount(0);
    await expect(materialsCard(page)).toHaveCount(0);
    await close();
    await settledDialogs(page);
  };
  test("a part page, Settings over it and closed, then Close leaves no editor", async ({
    page,
  }) => {
    await markHistory(page);
    await go(page, "/materials");
    await openPartPage(page, "frame");
    await expect.poll(() => path(page)).toBe("/materials/frame");
    await settingsAndBack(page, () => page.keyboard.press("Escape"));
    await expect.poll(() => path(page)).toBe("/materials/frame");
    await expect(materialsCard(page)).toBeVisible();
    await closeMaterials(page);
    await allClosed(page);
    // And it opens again
    await page.evaluate(async () => {
      await window.app.$router.push({ name: "materials" }).catch(() => {});
    });
    await expect(materialsCard(page)).toBeVisible();
    await settledDialogs(page);
    await closeMaterials(page);
    await expect(page.locator(".q-dialog")).toHaveCount(0);
  });
  for (const first of ["theme", "materials"]) {
    test(`both, Settings over them and Back, then ${first} closed first leaves no editor`, async ({
      page,
    }) => {
      await markHistory(page);
      await openBoth(page);
      await settingsAndBack(page, () => page.goBack());
      await expect.poll(() => path(page)).toBe("/theme/materials");
      await expect(themeCard(page)).toBeVisible();
      await expect(materialsCard(page)).toBeVisible();
      await WAYS.footer(page, first);
      await expect(CARDS[first](page)).toHaveCount(0);
      await settledDialogs(page);
      await WAYS.footer(page, first === "theme" ? "materials" : "theme");
      await allClosed(page);
    });
  }
  // (m1) A reload keeps the history the editors had
  test("both open, a reload, then both closed: back where they opened", async ({
    page,
  }) => {
    await markHistory(page);
    await OPENINGS.after(page);
    await page.reload();
    await page.waitForFunction(() => window.app && window.app.$game);
    await installProbe(page);
    await expect(themeCard(page)).toBeVisible();
    await expect(materialsCard(page)).toBeVisible();
    await settledDialogs(page);
    await cancelTheme(page, "closes");
    await expect(themeCard(page)).toHaveCount(0);
    await expect.poll(() => path(page)).toBe("/materials/frame");
    await settledDialogs(page);
    await closeMaterials(page);
    await allClosed(page);
  });

  // (m1, m-g) The Theme editor alone, reloaded, then cancelled: back where
  // it opened from
  test("the theme editor alone, a reload, then Cancel: back where it opened", async ({
    page,
  }) => {
    await markHistory(page);
    await go(page, "/theme");
    await expect(themeCard(page)).toBeVisible();
    await page.reload();
    await page.waitForFunction(() => window.app && window.app.$game);
    await installProbe(page);
    await expect(themeCard(page)).toBeVisible();
    await settledDialogs(page);
    await cancelTheme(page, "closes");
    await allClosed(page);
  });

  // (M2) An address naming both, opened with the page: closing them
  // never leaves the app, nor takes the entry before the editors
  test("opened with the page, closing both stays in the app", async ({
    page,
  }) => {
    await page.goto("/theme/materials");
    await page.waitForFunction(() => window.app && window.app.$game);
    await installProbe(page);
    await page.evaluate(() => (window.__samePage = true));
    await expect(themeCard(page)).toBeVisible();
    await expect(materialsCard(page)).toBeVisible();
    await settledDialogs(page);
    await cancelTheme(page, "closes");
    await expect(themeCard(page)).toHaveCount(0);
    await expect.poll(() => path(page)).toBe("/materials");
    await settledDialogs(page);
    await closeMaterials(page);
    await expect(page.locator(".q-dialog")).toHaveCount(0);
    await expect.poll(() => path(page)).toBe("/");
    expect(await page.evaluate(() => window.__samePage)).toBe(true);
  });

  test("Materials closed first with a part page under Theme: Cancel does not reopen it", async ({
    page,
  }) => {
    await markHistory(page);
    await OPENINGS.before(page);
    await closeMaterials(page);
    await expect(materialsCard(page)).toHaveCount(0);
    await expect(themeCard(page)).toBeVisible();
    await expect.poll(() => path(page)).toBe("/theme");
    await settledDialogs(page);
    await cancelTheme(page, "closes");
    await allClosed(page);
  });
});

// A card's left edge each frame, and the window's width then, till stopped
const watchLeft = (page, selector) =>
  page
    .evaluate((selector) => {
      window.__lefts = [];
      const step = () => {
        const card = document.querySelector(selector);
        if (card) {
          window.__lefts.push({
            width: window.innerWidth,
            left: card.getBoundingClientRect().left,
          });
        }
        window.__leftsFrame = requestAnimationFrame(step);
      };
      step();
    }, selector)
    .then(
      () => () =>
        page.evaluate(() => {
          cancelAnimationFrame(window.__leftsFrame);
          const lefts = window.__lefts;
          delete window.__lefts;
          delete window.__leftsFrame;
          return lefts;
        })
    );
const dragHeader = async (page, card, dx, dy) => {
  const title = card.locator("header .text-h6");
  const box = await title.boundingBox();
  const x = box.x + 10;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 5 });
  await page.mouse.move(x + dx, y + dy, { steps: 5 });
  await page.mouse.up();
};

test.describe("placement", () => {
  test("widening the window with both open shows the other beside, nothing jumping", async ({
    page,
  }) => {
    await openBoth(page);
    await page.setViewportSize({ width: 700, height: 900 });
    await expect(themeCard(page)).toHaveCount(0);
    await expect(materialsCard(page)).toBeVisible();
    expect(await path(page)).toBe("/theme/materials");
    await settledDialogs(page);
    // Both cards each frame: Materials' left edge, and Theme's rectangle
    // from its first painted frame
    await page.evaluate(() => {
      window.__cards = [];
      const rect = (selector) => {
        const card = document.querySelector(selector);
        if (!card) return null;
        const { left, right } = card.getBoundingClientRect();
        return { left, right };
      };
      const step = () => {
        window.__cards.push({
          width: window.innerWidth,
          materials: rect(".materials-config .dialog-content"),
          theme: rect(".theme-config .dialog-content"),
        });
        window.__cardsFrame = requestAnimationFrame(step);
      };
      step();
    });
    await page.setViewportSize({ width: 1600, height: 900 });
    await expect(themeCard(page)).toBeVisible();
    await settledDialogs(page);
    await expect.poll(() => apart(page)).toBe(true);
    const frames = (
      await page.evaluate(() => {
        cancelAnimationFrame(window.__cardsFrame);
        const frames = window.__cards;
        delete window.__cards;
        delete window.__cardsFrame;
        return frames;
      })
    ).filter(({ width }) => width === 1600);
    const noJump = (lefts, label) => {
      const what = `${label}: ${JSON.stringify(lefts.map(Math.round))}`;
      const total = Math.abs(lefts.at(-1) - lefts[0]);
      const steps = lefts.slice(1).map((left, i) => Math.abs(left - lefts[i]));
      expect(Math.max(0, ...steps), what).toBeLessThanOrEqual(
        Math.max(1, total / 3)
      );
    };
    // Materials, at the new width, stays where it is or eases
    noJump(
      frames.map(({ materials }) => materials.left),
      "materials"
    );
    // Theme, from its first painted frame: never over Materials, and
    // never a jump (not drawn in the middle, then moved)
    const shown = frames.filter(
      ({ theme }) => theme && theme.right > theme.left
    );
    expect(shown.length).toBeGreaterThan(1);
    shown.forEach(({ theme, materials }) =>
      expect(
        theme.right <= materials.left || materials.right <= theme.left,
        JSON.stringify({ theme, materials })
      ).toBe(true)
    );
    noJump(
      shown.map(({ theme }) => (theme.left + theme.right) / 2),
      "theme"
    );
  });

  // (merge-dev-3 review I2) Both editors rest at the window's middle: as
  // the window is resized
  // the pair is placed again, side by side with the same gap, centred
  test("resizing the window with both shown keeps them side by side", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1300, height: 900 });
    await openBoth(page);
    await expect.poll(() => apart(page)).toBe(true);
    const pair = async () => {
      const a = await themeCard(page).boundingBox();
      const b = await materialsCard(page).boundingBox();
      const [first, second] = a.x <= b.x ? [a, b] : [b, a];
      return {
        gap: Math.round(second.x - (first.x + first.width)),
        // (how far the pair's middle is from the window's)
        off: Math.abs(
          Math.round((first.x + second.x + second.width) / 2 - view.width / 2)
        ),
        themeFirst: a.x <= b.x,
      };
    };
    const view = { width: 1300 };
    const start = await pair();
    expect(start.gap).toBeGreaterThan(0);
    expect(start.off).toBe(0);
    for (const width of [1600, 1100, 1300]) {
      await page.setViewportSize({ width, height: 900 });
      view.width = width;
      await expect.poll(pair, `at ${width}`).toEqual(start);
    }
  });

  // Cards the user moved are not centred again: the first keeps its middle
  // as far from the window's as it was (as a centred dialog does), and the
  // other its gap from it, though either is wider or narrower in a window
  // of another size
  test("resizing the window keeps cards the user moved as far apart as they were", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1300, height: 900 });
    await openBoth(page);
    await expect.poll(() => apart(page)).toBe(true);
    await dragHeader(page, materialsCard(page), 40, 60);
    const view = { width: 1300 };
    const pair = async () => {
      const a = await themeCard(page).boundingBox();
      const b = await materialsCard(page).boundingBox();
      return {
        gap: Math.round(b.x - (a.x + a.width)),
        theme: Math.round(a.x + a.width / 2 - view.width / 2),
        top: Math.round(b.y),
      };
    };
    const start = await pair();
    // (further apart than the pair is placed: moved)
    expect(start.gap).toBeGreaterThan(40);
    for (const width of [1600, 1100, 1300]) {
      await page.setViewportSize({ width, height: 900 });
      view.width = width;
      await expect.poll(pair, `at ${width}`).toEqual(start);
    }
  });

  // (merge-dev-3 re-review M9) The theme editor dragged to the window's
  // left edge, and the window narrowed: it rests at the middle, so
  // where it is drawn is stale till the new place is; it stays at the left
  // edge, the other as far from it as it was
  test("narrowing the window leaves a pair dragged to its left edge there", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await openBoth(page);
    await expect.poll(() => apart(page)).toBe(true);
    await dragHeader(page, themeCard(page), -600, 0);
    const pair = async () => {
      const a = await themeCard(page).boundingBox();
      const b = await materialsCard(page).boundingBox();
      return {
        left: Math.round(a.x),
        gap: Math.round(b.x - (a.x + a.width)),
      };
    };
    const start = await pair();
    expect(start.left).toBe(0);
    expect(start.gap).toBeGreaterThan(40);
    for (const width of [1300, 1250]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(pair, `at ${width}`).toEqual(start);
      // (and stays: nothing shifts it a moment later)
      await page.waitForTimeout(300);
      expect(await pair(), `at ${width}, later`).toEqual(start);
    }
  });

  test("a card the user moved stays as the other comes back beside it", async ({
    page,
  }) => {
    await openBoth(page);
    await dragHeader(page, materialsCard(page), -300, 40);
    const moved = await materialsCard(page).boundingBox();
    await page.setViewportSize({ width: 700, height: 900 });
    await expect(themeCard(page)).toHaveCount(0);
    await settledDialogs(page);
    await page.setViewportSize({ width: 1600, height: 900 });
    await expect(themeCard(page)).toBeVisible();
    await settledDialogs(page);
    await expect.poll(() => apart(page)).toBe(true);
    const after = await materialsCard(page).boundingBox();
    expect(Math.abs(after.x - moved.x)).toBeLessThan(1);
    expect(Math.abs(after.y - moved.y)).toBeLessThan(1);
  });
});

// (N2) Two cards, maximized or not: the one pressed last in front, and each
// header's button for the other brings it forward, never closing it
test.describe("stacking", () => {
  // The stacking of an editor's dialog, and whether its card's middle is
  // its own (nothing over it)
  const zOf = (page, card) =>
    card.evaluate((el) =>
      Number(getComputedStyle(el.closest(".q-dialog")).zIndex)
    );
  const onTop = (card) =>
    card.evaluate((el) => {
      const { left, top, width, height } = el.getBoundingClientRect();
      const hit = document.elementFromPoint(
        left + width / 2,
        top + Math.min(height / 2, 30)
      );
      return Boolean(hit && el.contains(hit));
    });
  const pressTitle = (card) => card.locator("header .text-h6").click();
  const maximize = (card) => card.locator(".dialog-maximize").click();
  test("a maximized Materials comes in front of the Theme card, and goes behind it", async ({
    page,
  }) => {
    // (narrow enough that the two overlap)
    await page.setViewportSize({ width: 1360, height: 900 });
    await openBoth(page);
    const inFront = async (a, b) => (await zOf(page, a)) > (await zOf(page, b));
    const theme = themeCard(page);
    const materials = materialsCard(page);
    try {
      // Maximized last: in front
      await maximize(materials);
      await settledDialogs(page);
      await expect
        .poll(async () => (await materials.boundingBox()).height)
        .toBeGreaterThan(898);
      await expect.poll(() => inFront(materials, theme)).toBe(true);
      // The part of the Theme card still in sight, pressed: that one
      const card = await theme.boundingBox();
      const covering = await materials.boundingBox();
      expect(covering.x - card.x).toBeGreaterThan(20);
      expect(covering.x).toBeLessThan(card.x + card.width);
      const press = { x: (card.x + covering.x) / 2, y: card.y + 30 };
      await page.mouse.click(press.x, press.y);
      await expect.poll(() => inFront(theme, materials)).toBe(true);
      // Its controls take clicks
      const link = theme.locator('[data-section-link="board"]');
      await link.click();
      await expect(link).toHaveAttribute("aria-current", "location");
      // And Materials pressed: in front again, over the Theme card
      await page.mouse.click(
        covering.x + covering.width - 200,
        covering.y + 30
      );
      await expect.poll(() => inFront(materials, theme)).toBe(true);
      await expect.poll(() => onTop(materials)).toBe(true);
    } finally {
      await maximize(materials);
    }
  });

  // (m-c) Maximized, a card scales (closing) about its own middle
  test("a maximized card scales about its own middle", async ({ page }) => {
    await openBoth(page);
    // How far the transform's origin is from the card's middle, across
    const off = () =>
      materialsCard(page).evaluate((el) => {
        const inner = el.parentElement;
        const match = /calc\(50% \+ (-?[\d.]+)px\)/.exec(
          inner.style.transformOrigin
        );
        const shift = match ? Number(match[1]) : 0;
        const card = el.getBoundingClientRect();
        const box = inner.getBoundingClientRect();
        return Math.abs(
          box.left + box.width / 2 + shift - (card.left + card.width / 2)
        );
      });
    expect(await off()).toBeLessThan(1);
    try {
      await maximize(materialsCard(page));
      await settledDialogs(page);
      await expect.poll(off).toBeLessThan(1);
    } finally {
      await maximize(materialsCard(page));
    }
    await expect.poll(off).toBeLessThan(1);
  });

  // (n4) The header button for the other raises it, whichever is maximized
  test("the button raises a maximized editor over the other, and back", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1360, height: 900 });
    await openBoth(page);
    const field = await colorField(page, "Player 1 Flat");
    await field.fill("#336699");
    await expect.poll(() => color(page, "player1flat")).toBe("#336699");
    // In the Theme card's header, at the middle of what it covers of
    // Materials, maximized (which lies under only a part of it)
    const overlap = async () => {
      const theme = await themeCard(page).boundingBox();
      const materials = await materialsCard(page).boundingBox();
      const left = Math.max(theme.x, materials.x);
      const right = Math.min(
        theme.x + theme.width,
        materials.x + materials.width
      );
      expect(right - left).toBeGreaterThan(0);
      return { x: (left + right) / 2, y: theme.y + 30 };
    };
    const hitIn = (point, selector) =>
      page.evaluate(
        ({ point, selector }) => {
          const hit = document.elementFromPoint(point.x, point.y);
          return Boolean(hit && hit.closest(selector));
        },
        { point, selector }
      );
    try {
      await maximize(materialsCard(page));
      await settledDialogs(page);
      const point = await overlap();
      await expect.poll(() => hitIn(point, ".materials-config")).toBe(true);
      await otherButton(materialsCard(page)).click();
      await expect.poll(() => hitIn(point, ".theme-config")).toBe(true);
      // Theme's button: Materials in front, where the Theme card was
      await otherButton(themeCard(page)).click();
      await expect.poll(() => hitIn(point, ".materials-config")).toBe(true);
      // Materials' button: Theme in front again
      await otherButton(materialsCard(page)).click();
      await expect.poll(() => hitIn(point, ".theme-config")).toBe(true);
      expect(await path(page)).toBe("/theme/materials");
      expect(await color(page, "player1flat")).toBe("#336699");
    } finally {
      await maximize(materialsCard(page)).catch(() => {});
    }
  });

  test("the card pressed last is in front", async ({ page }) => {
    await openBoth(page);
    await pressTitle(materialsCard(page));
    await expect
      .poll(
        async () =>
          (await zOf(page, materialsCard(page))) >
          (await zOf(page, themeCard(page)))
      )
      .toBe(true);
    await pressTitle(themeCard(page));
    await expect
      .poll(
        async () =>
          (await zOf(page, themeCard(page))) >
          (await zOf(page, materialsCard(page)))
      )
      .toBe(true);
  });

  test("both maximized, each one's button brings the other forward", async ({
    page,
  }) => {
    await openBoth(page);
    const field = await colorField(page, "Player 1 Flat");
    await field.fill("#336699");
    await expect.poll(() => color(page, "player1flat")).toBe("#336699");
    try {
      await maximize(materialsCard(page));
      await settledDialogs(page);
      await maximize(themeCard(page));
      await settledDialogs(page);
      // Maximized last: Theme in front
      await expect.poll(() => onTop(themeCard(page))).toBe(true);
      await otherButton(themeCard(page)).click();
      await expect.poll(() => onTop(materialsCard(page))).toBe(true);
      await expect(themeCard(page)).toHaveCount(1);
      await otherButton(materialsCard(page)).click();
      await expect.poll(() => onTop(themeCard(page))).toBe(true);
      await expect(materialsCard(page)).toHaveCount(1);
      // Nothing closed, nothing lost
      expect(await path(page)).toBe("/theme/materials");
      expect(await color(page, "player1flat")).toBe("#336699");
    } finally {
      await maximize(themeCard(page));
      await otherButton(themeCard(page)).click();
      await maximize(materialsCard(page));
    }
  });

  // (n3) Shift+T, the theme editor hidden by a narrow screen: shown
  test("on a narrow screen, Shift+T shows the hidden theme editor", async ({
    page,
  }) => {
    await openBoth(page);
    await page.setViewportSize({ width: 700, height: 900 });
    await expect(themeCard(page)).toHaveCount(0);
    await expect(materialsCard(page)).toBeVisible();
    await settledDialogs(page);
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press("Shift+T");
    await expect(themeCard(page)).toBeVisible();
    await expect(materialsCard(page)).toHaveCount(0);
    expect(await path(page)).toBe("/materials/theme");
  });

  test("on a narrow screen, the button shows the hidden editor", async ({
    page,
  }) => {
    await openBoth(page);
    const field = await colorField(page, "Player 1 Flat");
    await field.fill("#336699");
    await expect.poll(() => color(page, "player1flat")).toBe("#336699");
    await page.setViewportSize({ width: 700, height: 900 });
    await expect(themeCard(page)).toHaveCount(0);
    await settledDialogs(page);
    await otherButton(materialsCard(page)).click();
    await expect(themeCard(page)).toBeVisible();
    await expect(materialsCard(page)).toHaveCount(0);
    expect(await color(page, "player1flat")).toBe("#336699");
    // And back
    await settledDialogs(page);
    await otherButton(themeCard(page)).click();
    await expect(materialsCard(page)).toBeVisible();
    await expect(themeCard(page)).toHaveCount(0);
    expect(await color(page, "player1flat")).toBe("#336699");
  });
});

// (task 39 fix 1) Shift+M opens the materials editor, as Shift+T opens the
// theme editor: alone; beside the theme editor on a wide screen; shown if a
// narrow screen hides it; closed if shown. Plain M still toggles the move
// display, and Shift+M typed in either editor's text field does nothing.
test.describe("Shift+M", () => {
  const pressShiftM = async (page) => {
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press("Shift+M");
  };
  test("with nothing open, opens Materials", async ({ page }) => {
    await pressShiftM(page);
    await expect(materialsCard(page)).toBeVisible();
    await expect.poll(() => path(page)).toBe("/materials");
    await settledDialogs(page);
    // Shown: closed
    await pressShiftM(page);
    await expect(materialsCard(page)).toHaveCount(0);
    await expect.poll(() => path(page)).toBe("/");
  });

  test("with the Theme editor open on a wide screen, opens beside it", async ({
    page,
  }) => {
    await go(page, "/theme");
    await expect(themeCard(page)).toBeVisible();
    await pressShiftM(page);
    await expect(materialsCard(page)).toBeVisible();
    await expect(themeCard(page)).toBeVisible();
    await expect.poll(() => path(page)).toBe("/theme/materials");
    await settledDialogs(page);
    await expect.poll(() => apart(page)).toBe(true);
    // Shown: closed, the Theme editor left open
    await pressShiftM(page);
    await expect(materialsCard(page)).toHaveCount(0);
    await expect(themeCard(page)).toBeVisible();
    await expect.poll(() => path(page)).toBe("/theme");
  });

  test("on a narrow screen, shows the hidden Materials", async ({ page }) => {
    await go(page, "/materials");
    await otherButton(materialsCard(page)).click();
    await expect(themeCard(page)).toBeVisible();
    await settledDialogs(page);
    await page.setViewportSize({ width: 700, height: 900 });
    await expect(materialsCard(page)).toHaveCount(0);
    await expect(themeCard(page)).toBeVisible();
    await settledDialogs(page);
    await pressShiftM(page);
    await expect(materialsCard(page)).toBeVisible();
    await expect(themeCard(page)).toHaveCount(0);
    expect(await path(page)).toBe("/theme/materials");
  });

  test("plain M still toggles the move display", async ({ page }) => {
    const showMove = () => store(page, "state.ui.showMove");
    const before = await showMove();
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press("m");
    await expect.poll(showMove).toBe(!before);
    await expect(materialsCard(page)).toHaveCount(0);
    await page.keyboard.press("m");
    await expect.poll(showMove).toBe(before);
  });

  test("typed in either editor's text field, does nothing", async ({
    page,
  }) => {
    await openBoth(page);
    const name = themeCard(page).getByLabel("Name");
    await name.fill("");
    await name.focus();
    await page.keyboard.press("Shift+M");
    await expect(name).toHaveValue("M");
    await expect(materialsCard(page)).toBeVisible();
    expect(await path(page)).toBe("/theme/materials");
    // The materials editor's own field: a built-in theme's name bar
    await chooseTexture(page, "all", "wood");
    const bar = materialsCard(page).locator("[data-material-save] input");
    await expect(bar).toBeVisible();
    await bar.focus();
    await page.keyboard.press("Shift+M");
    await expect(bar).toHaveValue("M");
    await expect(materialsCard(page)).toBeVisible();
    expect(await path(page)).toMatch(/^\/theme\/materials/);
  });
});
