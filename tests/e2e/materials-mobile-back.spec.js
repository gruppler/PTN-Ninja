// @ts-check
// The materials editor's parts and the system's Back: a part chosen takes the
// place of the one shown, so Back closes the editor, whether the parts are
// over the editor (a phone) or beside it, as Settings' does when wide.
const { test, expect, devices } = require("@playwright/test");
const { choosePart, discard, showParts } = require("./helpers");

test.use({ ...devices["Pixel 5"] });

const path = (page) => page.evaluate(() => window.app.$route.path);
const dialog = (page) => page.locator(".materials-config .dialog-content");
const editing = (page) => dialog(page).locator("[data-material-editing]");
const parts = (page) => dialog(page).locator(".material-parts");
const button = (page) => dialog(page).locator(".contents-btn");
const partRow = (page, key) =>
  dialog(page).locator(`[data-material-part="${key}"]`);
const flatColor = (page) =>
  page.evaluate(() => window.app.$store.state.ui.theme.colors.player1flat);

// The app at its board, then the editor opened over it
const openMaterials = async (page) => {
  await page.goto("/");
  await page.waitForFunction(() => window.app && window.app.$router);
  await page.evaluate(async () => {
    await window.app.$router.push("/materials").catch(() => {});
  });
  await expect(dialog(page)).toBeVisible();
  await expect(
    page.locator('.materials-config [class*="-enter-active"]')
  ).toHaveCount(0);
};
const openPart = async (page, key) => {
  await choosePart(dialog(page), key);
  await expect.poll(() => path(page)).toBe(`/materials/${key}`);
};

test("on a phone, Back closes the editor, whatever parts were opened", async ({
  page,
}) => {
  await openMaterials(page);
  await openPart(page, "flat");
  // A built-in theme's colour changed, not saved: closing puts it back
  const opaque = await flatColor(page);
  await editing(page).locator('[data-texture="glass"]').click();
  await expect.poll(() => flatColor(page)).not.toBe(opaque);
  const glass = await flatColor(page);
  await openPart(page, "cap");
  // (the editor still open: nothing put back)
  expect(await flatColor(page)).toBe(glass);

  // Asked first, with the Glass unsaved (task 63)
  await page.goBack();
  await discard(page);
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => path(page)).toBe("/");
});

test("on a phone, Close on a part closes the editor", async ({ page }) => {
  await openMaterials(page);
  await openPart(page, "board");
  await dialog(page).getByRole("button", { name: "Close" }).last().click();
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => path(page)).toBe("/");
});

test("a part's route opens that part", async ({ page }) => {
  await page.goto("/materials/cap");
  await expect(editing(page)).toHaveAttribute("data-material-editing", "cap");
  await expect(editing(page).locator(".material-part-name")).toHaveText(
    "Capstones"
  );
  await showParts(dialog(page));
  await expect(partRow(page, "cap")).toHaveAttribute("aria-current", "true");
  await expect(partRow(page, "cap")).toBeInViewport();
});

test("beside the list, Back closes the editor", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await openMaterials(page);
  await dialog(page).locator(".dialog-maximize").click();
  await expect(dialog(page).locator(".material-editor")).toHaveAttribute(
    "data-material-layout",
    "wide"
  );
  await partRow(page, "flat").click();
  await expect(editing(page)).toHaveAttribute("data-material-editing", "flat");
  await expect.poll(() => path(page)).toBe("/materials/flat");
  await partRow(page, "frame").click();
  await expect.poll(() => path(page)).toBe("/materials/frame");
  await page.goBack();
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => path(page)).toBe("/");
});

test("on a phone, another part is read from its top", async ({ page }) => {
  await openMaterials(page);
  await openPart(page, "board");
  const top = () =>
    editing(page).evaluate((el) => {
      const scroller = el.closest(".scroll");
      return scroller.scrollTop;
    });
  await editing(page).evaluate((el) => {
    el.closest(".scroll").scrollTop = 200;
  });
  await expect.poll(top).toBeGreaterThan(50);
  await openPart(page, "frame");
  await expect.poll(top).toBe(0);
});

// Opened from the keyboard, focus goes to the part shown; one chosen, back to
// their button
test("the parts keep focus in the editor", async ({ page }) => {
  await openMaterials(page);
  await openPart(page, "flat");
  await expect(button(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(partRow(page, "flat")).toBeFocused();
  await partRow(page, "cap").focus();
  await page.keyboard.press("Enter");
  await expect(editing(page)).toHaveAttribute("data-material-editing", "cap");
  await expect(parts(page)).toBeHidden();
  await expect(button(page)).toBeFocused();
});
