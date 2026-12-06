// @ts-check
// The materials editor and the system's Back: on a phone (one column), the
// list of parts is the editor's Contents, and a part chosen there shows in
// the place of the one shown, so Back closes the editor, as it does beside
// the list (two panes), and as Settings' does when wide. (Task 53: before
// it, a part's page was a route of its own over the list's, and Back
// returned to the list.)
const { test, expect, devices } = require("@playwright/test");

test.use({ ...devices["Pixel 5"] });

const path = (page) => page.evaluate(() => window.app.$route.path);
const dialog = (page) => page.locator(".materials-config .dialog-content");
const editing = (page) => dialog(page).locator("[data-material-editing]");
const backButton = (page) => dialog(page).locator("[data-material-back]");
const contentsButton = (page) => dialog(page).locator("header .contents-btn");
const contents = (page) => page.locator("#materials-contents .q-drawer");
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
const openContents = async (page) => {
  await contentsButton(page).tap();
  await expect(contents(page)).toBeInViewport();
};
// A part chosen in the Contents: its controls, the Contents closed
const openPart = async (page, key) => {
  await openContents(page);
  await partRow(page, key).tap();
  await expect.poll(() => path(page)).toBe(`/materials/${key}`);
  await expect(editing(page)).toHaveAttribute("data-material-editing", key);
  await expect(contents(page)).not.toBeInViewport();
};

test("on a phone, Back from a part chosen in the Contents closes the editor", async ({
  page,
}) => {
  await openMaterials(page);
  await expect(backButton(page)).toHaveCount(0);
  await openPart(page, "flat");
  await openPart(page, "cap");
  await page.goBack();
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
  await expect(backButton(page)).toHaveCount(0);
  await expect(contentsButton(page)).toBeVisible();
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

// (task 53, where the list came back scrolled where it was) The Contents
// open on the part shown, scrolled into view
test("on a phone, the Contents open on the part shown", async ({ page }) => {
  await openMaterials(page);
  await openPart(page, "frame");
  await openContents(page);
  await expect(partRow(page, "frame")).toHaveAttribute(
    "aria-current",
    "location"
  );
  await expect(partRow(page, "frame")).toBeInViewport();
  await expect(partRow(page, "frame")).toBeFocused();
});

// Focus stays in the editor as the part shown changes: from the keyboard,
// on the part's entry as the Contents open and on their button as they
// close; from a tap, on the button too
test("a page change keeps focus in the editor", async ({ page }) => {
  await openMaterials(page);
  await contentsButton(page).focus();
  await page.keyboard.press("Enter");
  await expect(contents(page)).toBeInViewport();
  await expect(
    page.locator("#materials-contents [aria-current]")
  ).toBeFocused();
  await partRow(page, "flat").focus();
  await page.keyboard.press("Enter");
  await expect(editing(page)).toHaveAttribute("data-material-editing", "flat");
  await expect(contents(page)).not.toBeInViewport();
  await expect(contentsButton(page)).toBeFocused();

  await openPart(page, "cap");
  await expect(contentsButton(page)).toBeFocused();
});
