// @ts-check
// The theme editor's Name, in its footer: always in reach, Save keeps the
// theme under it, and Rename gives it to the theme itself.
const {
  test,
  expect,
  customSections,
  discard,
  goHome,
  loadPTN,
} = require("./helpers");

const card = (page) => page.locator(".theme-config .dialog-content");
const nameField = (page) => card(page).locator("footer").getByLabel("Name");
const renameButton = (page) => card(page).locator("[data-theme-rename]");
const ui = (page, expression) =>
  page.evaluate(
    (expression) =>
      // eslint-disable-next-line no-new-func
      new Function("ui", `return (${expression});`)(window.app.$store.state.ui),
    expression
  );
const openEditor = async (page) => {
  await page.evaluate(async () => {
    await window.app.$router.push("/theme").catch(() => {});
  });
  await expect(card(page)).toBeVisible();
  await expect(page.locator('.q-dialog [class*="-enter-active"]')).toHaveCount(
    0
  );
};

let saved;
test.beforeEach(async ({ page }) => {
  await goHome(page, { replace: true });
  saved = await ui(
    page,
    "JSON.parse(JSON.stringify({ themeID: ui.themeID, themes: ui.themes, pngConfig: ui.pngConfig }))"
  );
  await page.setViewportSize({ width: 1600, height: 900 });
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5');
  // Two themes of your own, the first chosen, and used for images
  await page.evaluate(async () => {
    const { state, getters, dispatch } = window.app.$store;
    const own = (id, name) => {
      const theme = JSON.parse(JSON.stringify(getters["ui/theme"]("classic")));
      delete theme.isBuiltIn;
      return Object.assign(theme, { id, name });
    };
    await dispatch("ui/SET_UI", [
      "themes",
      [own("first", "First"), own("second", "Second")],
    ]);
    await dispatch("ui/SET_UI", ["themeID", "first"]);
    await dispatch("ui/SET_UI", [
      "pngConfig",
      { ...state.ui.pngConfig, themeID: "first" },
    ]);
  });
});
test.afterEach(async ({ page }) => {
  await goHome(page, { replace: true });
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  await page.evaluate(async ({ themes, themeID, pngConfig }) => {
    const { dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", ["themes", themes]);
    await dispatch("ui/SET_UI", ["themeID", themeID]);
    await dispatch("ui/SET_UI", ["pngConfig", pngConfig]);
  }, saved);
  await page.setViewportSize({ width: 1280, height: 720 });
});

test("Rename renames the theme where it is, with changes left unsaved", async ({
  page,
}) => {
  await openEditor(page);
  await customSections(page);
  const color = card(page).locator('input[data-color="player1flat"]');
  await color.fill("#336699");
  await expect
    .poll(() => ui(page, "ui.theme.colors.player1flat"))
    .toBe("#336699");
  const modes = () =>
    card(page)
      .locator("[data-mode]")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-mode")));
  const before = await modes();

  await expect(renameButton(page)).toHaveCount(0);
  await nameField(page).fill("Renamed Theme");
  await renameButton(page).click();

  // The same theme, in the same place, chosen still, and none added
  await expect.poll(() => ui(page, "ui.themeID")).toBe("renamed-theme");
  expect(await ui(page, "ui.themes.map(({ id, name }) => [id, name])")).toEqual(
    [
      ["renamed-theme", "Renamed Theme"],
      ["second", "Second"],
    ]
  );
  expect(await ui(page, "ui.pngConfig.themeID")).toBe("renamed-theme");
  expect(
    await page.evaluate(() => window.app.$q.localStorage.getItem("themeID"))
  ).toBe("renamed-theme");
  await expect(card(page).locator(".theme-config-selector")).toContainText(
    "Renamed Theme"
  );
  await expect(renameButton(page)).toHaveCount(0);

  // The colour is drawn still, not saved, and its sections as they were
  expect(await ui(page, "ui.theme.colors.player1flat")).toBe("#336699");
  expect(await ui(page, "ui.themes[0].colors.player1flat")).not.toBe("#336699");
  expect(await modes()).toEqual(before);
  await card(page).getByRole("button", { name: "Cancel" }).click();
  await discard(page);
  await expect(card(page)).toHaveCount(0);
  expect(await ui(page, "ui.theme.name")).toBe("Renamed Theme");
  expect(await ui(page, "ui.theme.colors.player1flat")).not.toBe("#336699");
});

test("a renamed theme closes without asking, and saves over itself", async ({
  page,
}) => {
  await openEditor(page);
  await nameField(page).fill("Renamed");
  await renameButton(page).click();
  await expect(renameButton(page)).toHaveCount(0);
  await card(page).getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator(".q-dialog")).toHaveCount(0);

  await openEditor(page);
  await expect(nameField(page)).toHaveValue("Renamed");
  await customSections(page);
  await card(page).locator('input[data-color="player1flat"]').fill("#336699");
  await card(page).getByRole("button", { name: "Save" }).click();
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  expect(await ui(page, "ui.themes.map(({ id }) => id)")).toEqual([
    "renamed",
    "second",
  ]);
  expect(await ui(page, "ui.themes[0].colors.player1flat")).toBe("#336699");
});

test("Save under another name still makes a new theme", async ({ page }) => {
  await openEditor(page);
  await nameField(page).fill("Copy");
  await expect(card(page).locator("footer")).toContainText(
    "Save makes a new theme"
  );
  await card(page).getByRole("button", { name: "Save" }).click();
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  expect(await ui(page, "ui.themes.map(({ id }) => id)")).toEqual([
    "copy",
    "first",
    "second",
  ]);
});

test("a name in use, or a built-in theme's, offers no Rename", async ({
  page,
}) => {
  await openEditor(page);
  await nameField(page).fill("Second");
  await expect(renameButton(page)).toHaveCount(0);
  await expect(card(page).getByRole("button", { name: "Save" })).toBeDisabled();
  await card(page).getByRole("button", { name: "Cancel" }).click();
  await discard(page);
  await page.evaluate(() =>
    window.app.$store.dispatch("ui/SET_UI", ["themeID", "classic"])
  );
  await openEditor(page);
  await nameField(page).fill("Mine");
  await expect(card(page).getByRole("button", { name: "Save" })).toBeEnabled();
  await expect(renameButton(page)).toHaveCount(0);
});

for (const [width, height] of [
  [1600, 900],
  [375, 667],
]) {
  test(`the name and the theme list stay in sight at ${width}x${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await openEditor(page);
    await nameField(page).fill("Something Else");
    const list = card(page).locator(".theme-config-selector");
    await expect(renameButton(page)).toBeInViewport({ ratio: 1 });
    await card(page)
      .locator(".theme-config-layout .scroll")
      .first()
      .evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect(card(page).locator('[data-section="ptn"]')).toBeInViewport();
    await expect(nameField(page)).toBeInViewport({ ratio: 1 });
    await expect(list).toBeInViewport({ ratio: 1 });
    if (process.env.SHOTS) {
      await page.screenshot({
        path: `${process.env.SHOTS}/theme-${width}.png`,
      });
    }
  });
}
