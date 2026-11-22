// @ts-check
// The theme editor and the materials editor open at once on a wide screen:
// each header opens the other, side by side; they edit one theme, so a
// change in either shows in both; the address names both, and Back closes
// the one opened last.
const { test, expect, loadPTN } = require("./helpers");
const { setUI } = require("./scene-helpers");
const { emptyMaterialSet } = require("../../src/utils/materials.js");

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

const settledDialogs = (page) =>
  expect(page.locator('.q-dialog [class*="-enter-active"]')).toHaveCount(0);
const go = async (page, route) => {
  await page.evaluate(async (route) => {
    await window.app.$router.push(route).catch(() => {});
  }, route);
  await settledDialogs(page);
};

// The theme editor's field for a colour (Manual Mode, under Colors)
const colorField = async (page, label) => {
  const card = themeCard(page);
  const colors = card
    .locator(".q-expansion-item")
    .filter({ hasText: "Manual Mode" });
  if (!(await colors.locator(".q-expansion-item__content").isVisible())) {
    await card.getByText("Colors", { exact: true }).click();
  }
  return card.locator(".q-field").filter({ hasText: label }).locator("input");
};
// Opens a part in the materials editor and chooses a texture there
const chooseTexture = async (page, part, texture) => {
  const card = materialsCard(page);
  const back = card.locator("[data-material-back]");
  if (await back.count()) {
    await back.click();
  }
  await card.locator(`[data-material-part="${part}"]`).click();
  await expect(card.locator("[data-material-editing]")).toHaveAttribute(
    "data-material-editing",
    part
  );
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
const closeMaterials = (page) =>
  materialsCard(page).getByRole("button", { name: "Close" }).click();
const cancelTheme = (page) =>
  themeCard(page).getByRole("button", { name: "Cancel" }).click();

let saved;
test.beforeEach(async ({ page }) => {
  saved = await store(
    page,
    "JSON.parse(JSON.stringify({ themeID: state.ui.themeID, themes: state.ui.themes, materials: state.ui.board3DMaterials, manual: state.ui.themeManualMode }))"
  );
  await page.setViewportSize({ width: 1600, height: 900 });
  await setUI(page, "themeManualMode", true);
  await setUI(page, "board3DMaterials", emptyMaterialSet());
  await setUI(page, "themeID", "classic");
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5');
});

test.afterEach(async ({ page }) => {
  await page.evaluate(async () => {
    if (!["local", "game"].includes(window.app.$route.name)) {
      await window.app.$router.replace("/").catch(() => {});
    }
  });
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  await page.evaluate(async ({ themeID, themes, materials, manual }) => {
    const { dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", ["themes", themes]);
    await dispatch("ui/SET_UI", ["themeID", themeID]);
    await dispatch("ui/SET_UI", ["board3DMaterials", materials]);
    await dispatch("ui/SET_UI", ["themeManualMode", manual]);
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
  const special = await colorField(page, "Player 1 Special");
  await expect(special).toHaveValue(/80$/);
});

test("closing one leaves the other with its unsaved changes", async ({
  page,
}) => {
  await openBoth(page);
  const field = await colorField(page, "Player 1 Flat");
  await field.fill("#336699");
  await expect.poll(() => color(page, "player1flat")).toBe("#336699");
  await chooseTexture(page, "cap", "glass");
  await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
  // Materials closed: Theme stays, unsaved, with both changes
  await closeMaterials(page);
  await expect(materialsCard(page)).toHaveCount(0);
  await expect.poll(() => path(page)).toBe("/theme");
  await expect(themeCard(page)).toBeVisible();
  expect(await color(page, "player1flat")).toBe("#336699");
  expect(await color(page, "player1special")).toMatch(/80$/);
  // (unsaved: its Reset has something to put back)
  await expect(
    themeCard(page).getByRole("button", { name: "Reset" })
  ).toBeEnabled();
  // Materials again, then Theme closed: Materials keeps them, unsaved
  await otherButton(themeCard(page)).click();
  await expect(materialsCard(page)).toBeVisible();
  await settledDialogs(page);
  await cancelTheme(page);
  await expect(themeCard(page)).toHaveCount(0);
  await expect.poll(() => path(page)).toMatch(/^\/materials/);
  await expect(materialsCard(page)).toBeVisible();
  expect(await color(page, "player1flat")).toBe("#336699");
  await expect(
    materialsCard(page).locator("[data-material-save]")
  ).toBeVisible();
});

test("Back closes the editor opened last; reload opens what the address says", async ({
  page,
}) => {
  await openBoth(page);
  await page.goBack();
  await expect(materialsCard(page)).toHaveCount(0);
  await expect(themeCard(page)).toBeVisible();
  await expect.poll(() => path(page)).toBe("/theme");
  // A part's page with both open: Back returns to the parts, then closes
  await otherButton(themeCard(page)).click();
  await expect(materialsCard(page)).toBeVisible();
  await settledDialogs(page);
  await materialsCard(page).locator('[data-material-part="frame"]').click();
  await expect.poll(() => path(page)).toBe("/theme/materials/frame");
  await page.goBack();
  await expect.poll(() => path(page)).toBe("/theme/materials");
  await expect(materialsCard(page).locator(".material-parts")).toBeVisible();
  await expect(themeCard(page)).toBeVisible();

  await page.goto("/materials/cap/theme");
  await page.waitForFunction(() => window.app && window.app.$game);
  await expect(themeCard(page)).toBeVisible();
  await expect(materialsCard(page)).toBeVisible();
  await expect(
    materialsCard(page).locator("[data-material-editing]")
  ).toHaveAttribute("data-material-editing", "cap");
});

test("closing the editor opened first leaves the other at its own address", async ({
  page,
}) => {
  await openBoth(page);
  await materialsCard(page).locator('[data-material-part="frame"]').click();
  await expect.poll(() => path(page)).toBe("/theme/materials/frame");
  await cancelTheme(page);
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
  await closeMaterials(page);
  await expect(materialsCard(page)).toHaveCount(0);
  await cancelTheme(page);
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  await expect
    .poll(() => store(page, "state.ui.theme.colors"))
    .toMatchObject(classic);
  expect(await store(page, "state.ui.themeID")).toBe("classic");
});

test("a theme of your own keeps the changes from both", async ({ page }) => {
  await page.evaluate(async () => {
    const { state, getters, dispatch } = window.app.$store;
    const theme = JSON.parse(JSON.stringify(getters["ui/theme"]("classic")));
    delete theme.isBuiltIn;
    Object.assign(theme, { id: "both-editors", name: "Both Editors" });
    await dispatch("ui/SET_UI", ["themes", [...state.ui.themes, theme]]);
    await dispatch("ui/SET_UI", ["themeID", "both-editors"]);
  });
  await openBoth(page);
  const field = await colorField(page, "Player 1 Flat");
  await field.fill("#336699");
  await expect.poll(() => color(page, "player1flat")).toBe("#336699");
  await chooseTexture(page, "cap", "glass");
  await expect.poll(() => color(page, "player1special")).toMatch(/80$/);
  await cancelTheme(page);
  await expect(themeCard(page)).toHaveCount(0);
  await closeMaterials(page);
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  const kept = await store(
    page,
    'state.ui.themes.find((theme) => theme.id === "both-editors").colors'
  );
  expect(kept.player1flat).toBe("#336699");
  expect(kept.player1special).toMatch(/80$/);
  expect(await color(page, "player1flat")).toBe("#336699");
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
  const special = await colorField(page, "Player 1 Special");
  await expect(special).toHaveValue(/80$/);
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
  await go(page, "/help");
  await expect(themeCard(page)).toHaveCount(0);
  await expect(materialsCard(page)).toHaveCount(0);
  await expect
    .poll(() => color(page, "player1special"))
    .toBe(
      await store(page, 'getters["ui/theme"]("classic").colors.player1special')
    );
});
