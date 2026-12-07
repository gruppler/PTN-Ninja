// @ts-check
// The materials editor's pages and the system's Back: on a phone, a part's
// page is a route of its own, so Back returns to the list of parts, as the
// header's back arrow does; beside the list (two panes), Back closes the
// editor, as Settings' does when wide.
const { test, expect, devices } = require("@playwright/test");

test.use({ ...devices["Pixel 5"] });

const path = (page) => page.evaluate(() => window.app.$route.path);
const dialog = (page) => page.locator(".materials-config .dialog-content");
const editing = (page) => dialog(page).locator("[data-material-editing]");
const parts = (page) => dialog(page).locator(".material-parts");
const backButton = (page) => dialog(page).locator("[data-material-back]");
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
};
const openPart = async (page, key) => {
  await partRow(page, key).click();
  await expect.poll(() => path(page)).toBe(`/materials/${key}`);
  await expect(editing(page)).toHaveAttribute("data-material-editing", key);
  await expect(parts(page)).toHaveCount(0);
};
const atList = async (page) => {
  await expect.poll(() => path(page)).toBe("/materials");
  await expect(parts(page)).toBeVisible();
  await expect(backButton(page)).toHaveCount(0);
  await expect(dialog(page).locator("header")).toContainText("Materials");
};

test("on a phone, Back from a part's page returns to the parts", async ({
  page,
}) => {
  await openMaterials(page);
  await openPart(page, "flat");
  // A built-in theme's colour changed, not saved: closing would put it back
  const opaque = await flatColor(page);
  await editing(page).locator('[data-texture="glass"]').click();
  await expect.poll(() => flatColor(page)).not.toBe(opaque);
  const glass = await flatColor(page);

  await page.goBack();
  await atList(page);
  await expect(dialog(page)).toBeVisible();
  // (the editor still open: nothing put back)
  expect(await flatColor(page)).toBe(glass);

  // The back arrow does the same, and then Back closes the editor, asked
  // first with the Glass unsaved (task 63)
  await openPart(page, "cap");
  await backButton(page).click();
  await atList(page);
  await page.goBack();
  const question = page.locator(".q-dialog .q-card", {
    hasText: "Discard your changes to the theme?",
  });
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Discard" }).click();
  await expect(question).toHaveCount(0);
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => path(page)).toBe("/");
});

test("on a phone, Close on a part's page closes the editor", async ({
  page,
}) => {
  await openMaterials(page);
  await openPart(page, "board");
  await dialog(page).getByRole("button", { name: "Close" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => path(page)).toBe("/");
});

test("a part's route opens that part", async ({ page }) => {
  await page.goto("/materials/cap");
  await expect(editing(page)).toHaveAttribute("data-material-editing", "cap");
  await expect(dialog(page).locator("header")).toContainText("Capstones");
  await backButton(page).click();
  await atList(page);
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

test("on a phone, Back returns to the list where it was scrolled", async ({
  page,
}) => {
  await openMaterials(page);
  const scroller = dialog(page);
  await partRow(page, "frame").scrollIntoViewIfNeeded();
  const top = await scroller.evaluate((el) => el.scrollTop);
  expect(top).toBeGreaterThan(50);
  await openPart(page, "frame");
  await page.goBack();
  await atList(page);
  await expect
    .poll(() => scroller.evaluate((el) => el.scrollTop))
    .toBeGreaterThan(top - 2);
  await expect(partRow(page, "frame")).toBeInViewport();
});

// Focus stays in the editor as its page changes: from the keyboard, on the
// part page's back arrow going in and on the part's row coming back; from a
// tap, on the page itself
test("a page change keeps focus in the editor", async ({ page }) => {
  await openMaterials(page);
  const focusedIn = () =>
    page.evaluate(() => {
      const el = document.activeElement;
      return Boolean(el && el.closest(".materials-config .dialog-content"));
    });
  await partRow(page, "flat").focus();
  await page.keyboard.press("Enter");
  await expect(editing(page)).toHaveAttribute("data-material-editing", "flat");
  await expect(backButton(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await atList(page);
  await expect(partRow(page, "flat")).toBeFocused();

  await partRow(page, "cap").tap();
  await expect(editing(page)).toHaveAttribute("data-material-editing", "cap");
  await expect.poll(focusedIn).toBe(true);
  await backButton(page).tap();
  await atList(page);
  await expect.poll(focusedIn).toBe(true);
});

// A flick of the list as it comes back is the user's: it is not pulled back
// to where the list was
test("on a phone, the list scrolled as it comes back stays scrolled", async ({
  page,
}) => {
  await openMaterials(page);
  const scroller = dialog(page);
  await partRow(page, "frame").scrollIntoViewIfNeeded();
  const top = await scroller.evaluate((el) => el.scrollTop);
  expect(top).toBeGreaterThan(50);
  await openPart(page, "frame");
  await page.goBack();
  await expect(parts(page)).toBeVisible();
  const box = await scroller.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -top);
  // Once the list is no longer kept in place (its follow loop over: ended
  // by the wheel, or else by the page's easing), it goes where the wheel
  // takes it
  await expect
    .poll(() =>
      page.evaluate(
        () => document.querySelector(".material-editor").__vue__.followScroller
      )
    )
    .toBeFalsy();
  await expect
    .poll(() => scroller.evaluate((el) => el.scrollTop))
    .toBeLessThan(top / 2);
});
