// @ts-check
const { test, expect } = require("./helpers");

/**
 * The Help dialog has the usual dialog header (title, Maximize, Close). On
 * its Usage page, the contents stand beside the text when there's room for
 * them; otherwise a Contents button in the header opens them as a menu.
 */

const dialog = (page) => page.locator("#help-dialog");
const header = (page) => page.locator("#help-dialog .q-header");
const contentsButton = (page) => page.locator(".help-contents-btn");
const contentsMenu = (page) => page.locator(".help-contents-menu");

// Open Help on a section, restored rather than maximized unless the screen
// is small, as it is the first time
const openHelp = async (page, section = "usage") => {
  await page.evaluate(async (section) => {
    await window.app.$router.push("/").catch(() => {});
    localStorage.removeItem("dialogMaximized:Help");
    await window.app.$router.push("/help/" + section).catch(() => {});
  }, section);
  await expect(dialog(page)).toBeVisible();
  if (section === "usage") {
    await expect(page.locator("#help-dialog .toc").first()).toBeVisible();
  }
};

// Where a heading sits relative to the bottom of the header
const headingOffset = (page, id) =>
  page.evaluate((id) => {
    const heading = document.getElementById(id).getBoundingClientRect();
    const header = document
      .querySelector("#help-dialog .q-header")
      .getBoundingClientRect();
    return heading.top - header.bottom;
  }, id);

test.describe("Help dialog", () => {
  test.afterEach(async ({ page }) => {
    await page.evaluate(async () => {
      localStorage.removeItem("dialogMaximized:Help");
      await window.app.$router.push("/").catch(() => {});
    });
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  test("has a header with its title, Maximize and Close", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 800 });
    await openHelp(page);
    await expect(header(page)).toContainText("Help");

    // Maximize fills the screen, and restores it again
    const maximize = header(page).locator(".dialog-maximize");
    await expect(maximize).toBeVisible();
    await expect(page.locator(".large-dialog.maximized")).toHaveCount(0);
    await maximize.click();
    await expect(page.locator(".large-dialog.maximized")).toHaveCount(1);
    await maximize.click();
    await expect(page.locator(".large-dialog.maximized")).toHaveCount(0);

    // The old fullscreen and scroll-to-top buttons are gone, as is the
    // footer's Close
    await expect(dialog(page).locator(".dimmed-btn")).toHaveCount(0);
    await expect(dialog(page).locator(".q-page-sticky")).toHaveCount(0);
    await expect(dialog(page).locator(".q-footer button")).toHaveCount(0);

    // Close
    // Close, the first of the header's buttons (they're shown reversed)
    await header(page).locator(".q-item button").first().click();
    await expect(dialog(page)).toHaveCount(0);
  });

  test("when narrow, the Contents button opens the contents and scrolls to an entry", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1000, height: 800 });
    await openHelp(page);
    await expect(page.locator("#help-dialog .toc--sticky")).toHaveCount(0);
    await expect(contentsButton(page)).toBeVisible();
    await expect(contentsButton(page)).toHaveAttribute(
      "aria-label",
      "Contents"
    );

    await contentsButton(page).click();
    await expect(contentsMenu(page)).toBeVisible();
    // The same entries as the contents at the top of the page
    const tocLinks = await page.locator("#help-dialog .toc a").count();
    await expect(contentsMenu(page).locator(".q-item")).toHaveCount(tocLinks);

    await contentsMenu(page)
      .locator(".q-item", { hasText: /^Branches$/ })
      .click();
    await expect(contentsMenu(page)).toHaveCount(0);
    // The heading lands just below the header
    await expect
      .poll(() => headingOffset(page, "branches"))
      .toBeGreaterThanOrEqual(-2);
    expect(await headingOffset(page, "branches")).toBeLessThan(10);

    // The first entry goes back to the top
    await contentsButton(page).click();
    await contentsMenu(page).locator(".q-item").first().click();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.querySelector("#help-dialog .help").closest(".scroll")
              .scrollTop
        )
      )
      .toBe(0);
  });

  test("on a phone, the Contents button works too", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openHelp(page);
    await expect(page.locator(".large-dialog.maximized")).toHaveCount(1);
    await expect(contentsButton(page)).toBeVisible();
    await contentsButton(page).click();
    await contentsMenu(page)
      .locator(".q-item", { hasText: /^Trimming$/ })
      .click();
    await expect(contentsMenu(page)).toHaveCount(0);
    await expect
      .poll(() => headingOffset(page, "trimming"))
      .toBeGreaterThanOrEqual(-2);
    expect(await headingOffset(page, "trimming")).toBeLessThan(10);
  });

  test("when wide, the contents stand beside the text and the button is hidden", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await openHelp(page);
    await header(page).locator(".dialog-maximize").click();
    await expect(page.locator("#help-dialog .toc--sticky")).toBeVisible();
    await expect(contentsButton(page)).toHaveCount(0);

    // They stay in view while the text scrolls
    await page.evaluate(() => {
      document
        .querySelector("#help-dialog .help")
        .closest(".scroll").scrollTop = 3000;
    });
    await expect(page.locator("#help-dialog .toc--sticky")).toBeInViewport();

    // And scroll to their entries
    await page
      .locator("#help-dialog .toc--sticky a", { hasText: /^Trimming$/ })
      .click();
    await expect
      .poll(() => headingOffset(page, "trimming"))
      .toBeGreaterThanOrEqual(-2);
    expect(await headingOffset(page, "trimming")).toBeLessThan(10);
  });

  test("the Contents button is only on the Usage page; Hotkeys keeps its filter", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1000, height: 800 });
    await openHelp(page, "about");
    await expect(contentsButton(page)).toHaveCount(0);

    await header(page).locator(".q-tab", { hasText: "Hotkeys" }).click();
    await expect(contentsButton(page)).toHaveCount(0);
    const filter = header(page).locator("input");
    await expect(filter).toBeVisible();
    await filter.fill("zzzz-no-such-hotkey");
    await expect
      .poll(() => page.evaluate(() => window.app.$route.path))
      .toBe("/help/hotkeys");
    await filter.fill("");

    await header(page).locator(".q-tab", { hasText: "Usage" }).click();
    await expect(contentsButton(page)).toBeVisible();
  });
});
