// @ts-check
const { test, expect } = require("./helpers");

/**
 * The Help dialog has the usual dialog header (title, Maximize, Close). On
 * its Usage page, the contents are a drawer: docked beside the text when
 * Help is maximized with room for both, otherwise opened over the text by
 * the header's Contents button.
 */

const dialog = (page) => page.locator("#help-dialog");
const header = (page) => page.locator("#help-dialog .q-header");
const contentsButton = (page) => page.locator(".help-contents-btn");
const drawer = (page) => page.locator("#help-contents .q-drawer");
const entries = (page) => drawer(page).locator(".q-item");
const current = (page) =>
  drawer(page).locator('.q-item[aria-current="location"]');
const scrim = (page) => page.locator("#help-contents .q-drawer__backdrop");
const maximized = (page) => page.locator(".large-dialog.maximized");

// Open Help on a section, restored rather than maximized unless the screen
// is small, as it is the first time
const openHelp = async (page, section = "usage") => {
  await page.evaluate(async (section) => {
    await window.app.$router.push("/").catch(() => {});
    localStorage.removeItem("dialogMaximized:Help");
    localStorage.removeItem("helpContentsHidden");
    await window.app.$router.push("/help/" + section).catch(() => {});
  }, section);
  await expect(dialog(page)).toBeVisible();
  if (section === "usage") {
    await expect(
      page.locator("#help-dialog .q-markdown h1").first()
    ).toBeVisible();
  }
};

// Whether the drawer is all the way in (true) or out (false) of the dialog;
// null while it slides
const drawerOpen = (page) =>
  page.evaluate(() => {
    const element = document.querySelector("#help-contents .q-drawer");
    const layout = document.querySelector("#help-dialog .q-layout-container");
    if (!element || !layout) {
      return false;
    }
    if (getComputedStyle(element).visibility === "hidden") {
      return false;
    }
    const box = element.getBoundingClientRect();
    const left = layout.getBoundingClientRect().left;
    if (Math.abs(box.left - left) < 1) {
      return true;
    }
    return box.right <= left + 1 ? false : null;
  });

// Where a heading sits relative to the bottom of the header
const headingOffset = (page, id) =>
  page.evaluate((id) => {
    const heading = document.getElementById(id).getBoundingClientRect();
    const header = document
      .querySelector("#help-dialog .q-header")
      .getBoundingClientRect();
    return heading.top - header.bottom;
  }, id);
const expectHeadingAtTop = async (page, id) => {
  await expect.poll(() => headingOffset(page, id)).toBeGreaterThanOrEqual(-2);
  expect(await headingOffset(page, id)).toBeLessThan(10);
};

const scroller =
  "document.querySelector('#help-dialog .help').closest('.scroll')";

// Scroll the page so a heading sits a little below the header. Layout
// offsets, which the dialog's opening transition doesn't scale.
const scrollToHeading = (page, id, below = 40) =>
  page.evaluate(
    ({ id, below }) => {
      const layoutTop = (element) => {
        let top = 0;
        for (; element; element = element.offsetParent) {
          top += element.offsetTop;
        }
        return top;
      };
      const target = document
        .querySelector("#help-dialog .help")
        .closest(".scroll");
      const header = document.querySelector("#help-dialog .q-header");
      const heading = document.getElementById(id);
      target.scrollTop =
        layoutTop(heading) +
        heading.offsetHeight -
        layoutTop(target) -
        header.offsetHeight +
        below;
    },
    { id, below }
  );

// The current entry is inside the drawer's visible area
const currentInView = (page) =>
  page.evaluate(() => {
    const content = document.querySelector("#help-contents .q-drawer__content");
    const item = content
      .querySelector('[aria-current="location"]')
      .getBoundingClientRect();
    const box = content.getBoundingClientRect();
    return item.top >= box.top - 1 && item.bottom <= box.bottom + 1;
  });

test.describe("Help dialog", () => {
  test.afterEach(async ({ page }) => {
    await page.evaluate(async () => {
      localStorage.removeItem("dialogMaximized:Help");
      localStorage.removeItem("helpContentsHidden");
      await window.app.$router.push("/").catch(() => {});
    });
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  test("has a header with its title, Maximize and Close", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 800 });
    await openHelp(page);
    await expect(header(page)).toContainText("Help");

    const maximize = header(page).locator(".dialog-maximize");
    await expect(maximize).toBeVisible();
    await expect(maximized(page)).toHaveCount(0);
    await maximize.click();
    await expect(maximized(page)).toHaveCount(1);
    await maximize.click();
    await expect(maximized(page)).toHaveCount(0);

    // The old fullscreen and scroll-to-top buttons are gone, as are the
    // footer's Close and the contents at the top of the text
    await expect(dialog(page).locator(".dimmed-btn")).toHaveCount(0);
    await expect(dialog(page).locator(".q-page-sticky")).toHaveCount(0);
    await expect(dialog(page).locator(".q-footer button")).toHaveCount(0);
    await expect(dialog(page).locator(".toc")).toHaveCount(0);

    // Close, the first of the header's buttons (they're shown reversed)
    await header(page).locator(".q-item button").first().click();
    await expect(dialog(page)).toHaveCount(0);
  });

  test("on a phone, the tabs fit three across on one line, with the search right under them", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openHelp(page);
    // The bar grows to its height as the dialog opens: measure it at rest
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document
              .querySelector("#help-dialog .q-tabs")
              .getBoundingClientRect().height
        )
      )
      .toBeGreaterThanOrEqual(40);
    const tabs = await page.evaluate(() => {
      const bar = document.querySelector("#help-dialog .q-tabs");
      const search = document.querySelector("#help-dialog .help-search");
      return {
        height: bar.getBoundingClientRect().height,
        gap:
          search.getBoundingClientRect().top -
          bar.getBoundingClientRect().bottom,
        truncated: [...bar.querySelectorAll(".q-tab__label")].some(
          (label) => label.scrollWidth > label.clientWidth + 0.5
        ),
        inline: [...bar.querySelectorAll(".q-tab")].every((tab) =>
          tab.querySelector(".q-tab__content--inline")
        ),
      };
    });
    expect(tabs.height).toBeGreaterThanOrEqual(40);
    expect(tabs.height).toBeLessThanOrEqual(48);
    expect(tabs.gap).toBeCloseTo(0, 0);
    expect(tabs.truncated).toBe(false);
    expect(tabs.inline).toBe(true);
  });

  test.describe("the Contents drawer over the text", () => {
    test("opens from the button, lists the contents, and closes on choosing an entry", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1000, height: 800 });
      await openHelp(page);
      await expect(contentsButton(page)).toBeVisible();
      await expect(contentsButton(page)).toHaveAttribute(
        "aria-label",
        "Contents"
      );
      await expect(contentsButton(page)).toHaveAttribute(
        "aria-expanded",
        "false"
      );
      expect(await drawerOpen(page)).toBe(false);

      await contentsButton(page).click();
      await expect.poll(() => drawerOpen(page)).toBe(true);
      await expect(contentsButton(page)).toHaveAttribute(
        "aria-expanded",
        "true"
      );
      // Every heading in the text
      const headings = await page
        .locator("#help-dialog .q-tab-panel .q-markdown :is(h1, h2, h3)")
        .count();
      await expect(entries(page)).toHaveCount(headings);
      // Over the text, under the header, with a scrim
      await expect(scrim(page)).not.toHaveClass(/hidden/);
      const drawerBox = await drawer(page).boundingBox();
      const headerBox = await header(page).boundingBox();
      expect(drawerBox.y).toBeGreaterThanOrEqual(
        headerBox.y + headerBox.height - 1
      );
      // Focus moves into it
      await expect
        .poll(() =>
          page.evaluate(() =>
            document
              .querySelector("#help-contents")
              .contains(document.activeElement)
          )
        )
        .toBe(true);

      await entries(page)
        .filter({ hasText: /^Branches$/ })
        .click();
      await expect.poll(() => drawerOpen(page)).toBe(false);
      await expectHeadingAtTop(page, "branches");

      // The first entry goes back to the top
      await contentsButton(page).click();
      await expect.poll(() => drawerOpen(page)).toBe(true);
      await entries(page).first().click();
      await expect.poll(() => page.evaluate(`${scroller}.scrollTop`)).toBe(0);
    });

    test("closes on the scrim, the button, Escape (only the drawer) and another tab", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1000, height: 800 });
      await openHelp(page);

      // The scrim, beside the drawer
      await contentsButton(page).click();
      await expect.poll(() => drawerOpen(page)).toBe(true);
      const box = await drawer(page).boundingBox();
      await page.mouse.click(box.x + box.width + 100, box.y + 200);
      await expect.poll(() => drawerOpen(page)).toBe(false);

      // The button again
      await contentsButton(page).click();
      await expect.poll(() => drawerOpen(page)).toBe(true);
      await contentsButton(page).click();
      await expect.poll(() => drawerOpen(page)).toBe(false);

      // Escape closes the drawer, not the dialog, and focus goes back to
      // the button
      await contentsButton(page).click();
      await expect.poll(() => drawerOpen(page)).toBe(true);
      await expect
        .poll(() =>
          page.evaluate(() =>
            document
              .querySelector("#help-contents")
              .contains(document.activeElement)
          )
        )
        .toBe(true);
      await page.keyboard.press("Escape");
      await expect.poll(() => drawerOpen(page)).toBe(false);
      await expect(dialog(page)).toBeVisible();
      await expect(contentsButton(page)).toBeFocused();

      // Another tab
      await contentsButton(page).click();
      await expect.poll(() => drawerOpen(page)).toBe(true);
      await header(page).locator(".q-tab", { hasText: "About" }).click();
      await expect(drawer(page)).toHaveCount(0);
      // Escape there closes Help, the drawer's gone with its Escape
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toHaveCount(0);
      await openHelp(page);
      await expect(contentsButton(page)).toBeVisible();
      await expect(contentsButton(page)).toHaveAttribute(
        "aria-expanded",
        "false"
      );
    });

    test("on a phone, fits the screen, leaves the scrim showing, and scrolls", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 375, height: 812 });
      await openHelp(page);
      await expect(maximized(page)).toHaveCount(1);
      await contentsButton(page).click();
      await expect.poll(() => drawerOpen(page)).toBe(true);
      const fit = () =>
        page.evaluate(() => {
          const element = document.querySelector("#help-contents .q-drawer");
          const content = element.querySelector(".q-drawer__content");
          const box = element.getBoundingClientRect();
          return {
            inside:
              box.left >= 0 &&
              box.top >= 0 &&
              box.bottom <= window.innerHeight + 1,
            scrimShows: box.right < window.innerWidth - 40,
            scrolls: content.scrollHeight > content.clientHeight,
          };
        });
      await expect
        .poll(fit)
        .toEqual({ inside: true, scrimShows: true, scrolls: true });
      const last = entries(page).last();
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport();
      await entries(page)
        .filter({ hasText: /^Trimming$/ })
        .click();
      await expect.poll(() => drawerOpen(page)).toBe(false);
      await expectHeadingAtTop(page, "trimming");
    });
  });

  test.describe("the Contents drawer docked beside the text", () => {
    test("on a wide screen, maximized Help is wider than other dialogs, with the drawer docked and the text beside it", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1920, height: 1000 });
      await openHelp(page);
      await header(page).locator(".dialog-maximize").click();
      await expect(maximized(page)).toHaveCount(1);

      // Open without a click, no scrim, the button marked open
      await expect.poll(() => drawerOpen(page)).toBe(true);
      await expect(contentsButton(page)).toHaveAttribute(
        "aria-expanded",
        "true"
      );
      await expect(scrim(page)).toHaveCount(0);

      // The text's 720px plus the drawer
      const layout = page.locator("#help-dialog .q-layout-container").first();
      await expect
        .poll(async () => Math.round((await layout.boundingBox()).width))
        .toBe(1020);
      const layoutBox = await layout.boundingBox();
      const drawerBox = await drawer(page).boundingBox();
      const textBox = await page
        .locator("#help-dialog .q-tab-panel .q-markdown")
        .first()
        .boundingBox();
      expect(drawerBox.x).toBeCloseTo(layoutBox.x, 0);
      expect(textBox.x).toBeGreaterThanOrEqual(
        drawerBox.x + drawerBox.width - 1
      );
      expect(textBox.x + textBox.width).toBeLessThanOrEqual(
        layoutBox.x + layoutBox.width + 1
      );

      // It stays in view as the text scrolls, follows it, and stays open
      // when an entry is chosen
      await scrollToHeading(page, "managing-results");
      await expect(current(page)).toHaveText("Managing Results");
      await expect(drawer(page)).toBeInViewport();
      // Painted there, over the scrolled text
      expect(
        await page.evaluate(() => {
          const element = document.querySelector("#help-contents .q-drawer");
          const box = element.getBoundingClientRect();
          return element.contains(
            document.elementFromPoint(
              box.left + box.width / 2,
              box.top + box.height / 2
            )
          );
        })
      ).toBe(true);
      await expect.poll(() => currentInView(page)).toBe(true);
      await entries(page)
        .filter({ hasText: /^Trimming$/ })
        .click();
      await expectHeadingAtTop(page, "trimming");
      await expect(current(page)).toHaveText("Trimming");
      expect(await drawerOpen(page)).toBe(true);

      // With room beside it, it can still be moved, as other dialogs can
      await expect(header(page)).toHaveClass(/dialog-handle/);

      // Restored, the drawer closes and the button says so
      await header(page).locator(".dialog-maximize").click();
      await expect(maximized(page)).toHaveCount(0);
      await expect(contentsButton(page)).toHaveAttribute(
        "aria-expanded",
        "false"
      );
      await expect.poll(() => drawerOpen(page)).toBe(false);
    });

    test("docked, the Contents button hides the contents and shows them again", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1920, height: 1000 });
      await openHelp(page);
      await header(page).locator(".dialog-maximize").click();
      await expect(maximized(page)).toHaveCount(1);
      await expect.poll(() => drawerOpen(page)).toBe(true);
      const text = page
        .locator("#help-dialog .q-tab-panel .q-markdown")
        .first();
      const layout = page.locator("#help-dialog .q-layout-container").first();
      const textLeft = async () =>
        Math.round(
          (await text.boundingBox()).x - (await layout.boundingBox()).x
        );
      const beside = await textLeft();
      expect(beside).toBeGreaterThanOrEqual(300);

      // What's being read stays where it is as the text wraps anew
      await scrollToHeading(page, "managing-results");
      const headingTop = () =>
        page.evaluate(() =>
          Math.round(
            document.getElementById("managing-results").getBoundingClientRect()
              .top
          )
        );
      const reading = await headingTop();

      // Hidden: the text takes the contents' room, with no scrim
      await contentsButton(page).click();
      await expect(contentsButton(page)).toHaveAttribute(
        "aria-expanded",
        "false"
      );
      await expect.poll(() => drawerOpen(page)).toBe(false);
      await expect.poll(textLeft).toBeLessThan(beside - 250);
      await expect(scrim(page)).toHaveCount(0);
      await page.waitForTimeout(700);
      expect(Math.abs((await headingTop()) - reading)).toBeLessThanOrEqual(1);

      // Closed and opened again, they're still hidden
      await page.evaluate(async () => {
        await window.app.$router.push("/").catch(() => {});
      });
      await expect(dialog(page)).toHaveCount(0);
      await page.evaluate(async () => {
        await window.app.$router.push("/help/usage").catch(() => {});
      });
      await expect(maximized(page)).toHaveCount(1);
      await expect(contentsButton(page)).toHaveAttribute(
        "aria-expanded",
        "false"
      );
      await expect.poll(() => drawerOpen(page)).toBe(false);
      await scrollToHeading(page, "managing-results");
      await page.waitForTimeout(300);
      const readingAgain = await headingTop();
      await expect(dialog(page)).toBeVisible();

      // Shown again, beside the text as before
      await contentsButton(page).click();
      await expect(contentsButton(page)).toHaveAttribute(
        "aria-expanded",
        "true"
      );
      await expect.poll(() => drawerOpen(page)).toBe(true);
      await expect.poll(textLeft).toBe(beside);
      await page.waitForTimeout(700);
      expect(Math.abs((await headingTop()) - readingAgain)).toBeLessThanOrEqual(
        1
      );
      await page.evaluate(() => localStorage.removeItem("helpContentsHidden"));
    });

    test("an open drawer over the text becomes the docked one when Help is maximized", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1600, height: 1000 });
      await openHelp(page);
      await contentsButton(page).click();
      await expect.poll(() => drawerOpen(page)).toBe(true);
      await header(page).locator(".dialog-maximize").click();
      await expect(contentsButton(page)).toHaveAttribute(
        "aria-expanded",
        "true"
      );
      await expect(scrim(page)).toHaveCount(0);
      await expect.poll(() => drawerOpen(page)).toBe(true);
      await expect(dialog(page)).toBeVisible();
    });

    test("maximized where it fills the screen, it can't be dragged, remembers that, and never shows the button closed", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1000, height: 800 });
      await openHelp(page);
      await header(page).locator(".dialog-maximize").click();
      await expect(maximized(page)).toHaveCount(1);
      // No room beside it
      await expect(header(page)).not.toHaveClass(/dialog-handle/);

      // Closed and opened again, it's still maximized and docked, and the
      // button never shows as closed on the way
      await page.evaluate(async () => {
        await window.app.$router.push("/").catch(() => {});
      });
      await expect(dialog(page)).toHaveCount(0);
      await page.evaluate(async () => {
        window.__sawContents = false;
        window.__contentsObserver = new MutationObserver(() => {
          if (
            document.querySelector('.help-contents-btn[aria-expanded="false"]')
          ) {
            window.__sawContents = true;
          }
        });
        window.__contentsObserver.observe(document.body, {
          attributes: true,
          childList: true,
          subtree: true,
        });
        await window.app.$router.push("/help/usage").catch(() => {});
      });
      await expect(maximized(page)).toHaveCount(1);
      await expect.poll(() => drawerOpen(page)).toBe(true);
      const saw = await page.evaluate(() => {
        window.__contentsObserver.disconnect();
        return window.__sawContents;
      });
      expect(saw).toBe(false);
    });
  });

  test.describe("the current section", () => {
    test("is marked in the drawer, which opens scrolled to it", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1000, height: 800 });
      await openHelp(page);
      await scrollToHeading(page, "managing-results");
      await contentsButton(page).click();
      await expect.poll(() => drawerOpen(page)).toBe(true);
      await expect(current(page)).toHaveText("Managing Results");
      await expect(current(page)).toHaveClass(/q-item--active/);
      await expect.poll(() => currentInView(page)).toBe(true);
      await page.keyboard.press("Escape");
      await expect.poll(() => drawerOpen(page)).toBe(false);

      // At the top, the first entry
      await page.evaluate(`${scroller}.scrollTop = 0`);
      await expect(current(page)).toHaveText("This App");

      // Chosen, an entry is the current one
      await contentsButton(page).click();
      await expect.poll(() => drawerOpen(page)).toBe(true);
      await entries(page)
        .filter({ hasText: /^Playback$/ })
        .click();
      await expect.poll(() => drawerOpen(page)).toBe(false);
      await expect(current(page)).toHaveText("Playback");
    });

    test("at the end of the page, the last heading in view is current", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1000, height: 800 });
      await openHelp(page);
      await page.evaluate(`${scroller}.scrollTop = ${scroller}.scrollHeight`);
      const last = await entries(page).last().textContent();
      await expect(current(page)).toHaveText(last.trim());
    });
  });

  test("restored, dragging its header moves it", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openHelp(page);
    await expect(header(page)).toHaveClass(/dialog-handle/);
    const layout = page.locator("#help-dialog .q-layout-container").first();
    // Until the opening transition has finished
    let last = null;
    await expect
      .poll(async () => {
        const b = await layout.boundingBox();
        const same = !!b && !!last && Math.abs(b.x - last.x) < 0.5;
        last = b;
        return same;
      })
      .toBe(true);
    const start = await layout.boundingBox();
    // The title, away from the header's buttons
    const title = await header(page).locator(".text-h6").boundingBox();
    const x = title.x + 10;
    const y = title.y + title.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 60, y + 40, { steps: 5 });
    await page.mouse.up();
    const end = await layout.boundingBox();
    expect(end.x - start.x).toBeCloseTo(-60, 0);
    expect(end.y - start.y).toBeCloseTo(40, 0);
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

  test.describe("searching Usage", () => {
    const search = (page) => header(page).locator(".help-search input");
    const shownHeadings = (page) =>
      page.evaluate(() =>
        [
          ...document.querySelectorAll(
            "#help-dialog .q-tab-panel .q-markdown :is(h1, h2, h3, h4)"
          ),
        ]
          .filter((heading) => heading.offsetParent !== null)
          .map((heading) => heading.textContent.trim())
      );

    test("shows only the matching sections, with their parents, highlighted", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1000, height: 800 });
      await openHelp(page);
      await expect(search(page)).toHaveAttribute("aria-label", "Search");
      await search(page).fill("trim");

      // Trimming, under its parent PTN; Themes, unrelated, is hidden
      await expect.poll(() => shownHeadings(page)).toEqual(["PTN", "Trimming"]);
      await expect(page.locator("#themes")).toBeHidden();
      const marks = page.locator("#help-dialog mark.search-match");
      await expect(marks.first()).toBeVisible();
      expect((await marks.first().textContent()).toLowerCase()).toBe("trim");

      // The contents list only those, and the current one is marked
      await contentsButton(page).click();
      await expect.poll(() => drawerOpen(page)).toBe(true);
      await expect(entries(page)).toHaveText(["PTN", "Trimming"]);
      await entries(page)
        .filter({ hasText: /^Trimming$/ })
        .click();
      await expect.poll(() => drawerOpen(page)).toBe(false);
      await expect(current(page)).toHaveText("Trimming");

      // Cleared, everything is back, with the reader still at Trimming
      await search(page).fill("");
      await expect(marks).toHaveCount(0);
      await expect(page.locator("#themes")).toBeAttached();
      await expect
        .poll(async () => (await shownHeadings(page)).length)
        .toBeGreaterThan(20);
      await expect
        .poll(() => headingOffset(page, "trimming"))
        .toBeGreaterThanOrEqual(-2);
      expect(await headingOffset(page, "trimming")).toBeLessThan(10);
    });

    test("docked, the drawer lists only the sections shown", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1920, height: 1000 });
      await openHelp(page);
      await header(page).locator(".dialog-maximize").click();
      await expect.poll(() => drawerOpen(page)).toBe(true);
      await search(page).fill("trim");
      await expect(entries(page)).toHaveText(["PTN", "Trimming"]);
      await search(page).fill("");
      await expect.poll(() => entries(page).count()).toBeGreaterThan(20);
    });

    test("a short contents list leaves the drawer's own background below it", async ({
      page,
    }) => {
      // The colour painted at a point in the drawer: the first background
      // that isn't see-through, from the element there outwards
      const backgroundAt = (page, where) =>
        page.evaluate((where) => {
          const drawer = document.querySelector("#help-contents .q-drawer");
          const box = drawer.getBoundingClientRect();
          const first = drawer.querySelector(".q-item:not(.q-item--active)");
          const y =
            where === "bottom"
              ? box.bottom - 10
              : first.getBoundingClientRect().top + 4;
          let element = document.elementFromPoint(box.left + box.width / 2, y);
          for (; element; element = element.parentElement) {
            const color = getComputedStyle(element).backgroundColor;
            if (!/rgba\(.*, 0\)$/.test(color) && color !== "transparent") {
              return { color, inDrawer: drawer.contains(element) };
            }
          }
          return null;
        }, where);

      for (const maximize of [false, true]) {
        await page.setViewportSize({ width: 1600, height: 1000 });
        await openHelp(page);
        if (maximize) {
          await header(page).locator(".dialog-maximize").click();
        }
        await search(page).fill("opening");
        await expect.poll(() => entries(page).count()).toBeLessThan(10);
        if (!maximize) {
          await contentsButton(page).click();
        }
        await expect.poll(() => drawerOpen(page)).toBe(true);
        const top = await backgroundAt(page, "entry");
        const bottom = await backgroundAt(page, "bottom");
        expect(bottom).toEqual(top);
        expect(bottom.inDrawer).toBe(true);
        await page.evaluate(() =>
          localStorage.removeItem("dialogMaximized:Help")
        );
      }
    });

    test("back on Usage from About, the search still applies", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1000, height: 800 });
      await openHelp(page);
      await search(page).fill("trim");
      await expect.poll(() => shownHeadings(page)).toEqual(["PTN", "Trimming"]);
      await header(page).locator(".q-tab", { hasText: "About" }).click();
      await expect
        .poll(() => page.evaluate(() => window.app.$route.path))
        .toBe("/help/about");
      await header(page).locator(".q-tab", { hasText: "Usage" }).click();
      await expect(search(page)).toHaveValue("trim");
      await expect.poll(() => shownHeadings(page)).toEqual(["PTN", "Trimming"]);
      await expect(
        page.locator("#help-dialog mark.search-match").first()
      ).toBeVisible();
      await contentsButton(page).click();
      await expect.poll(() => drawerOpen(page)).toBe(true);
      await expect(entries(page)).toHaveText(["PTN", "Trimming"]);
      await page.keyboard.press("Escape");

      // Typed, then straight to Hotkeys: Usage's search doesn't touch it
      await search(page).fill("tak");
      await header(page).locator(".q-tab", { hasText: "Hotkeys" }).click();
      await expect
        .poll(() => page.evaluate(() => window.app.$route.path))
        .toBe("/help/hotkeys");
      await expect(
        page.locator("#help-dialog .hotkeys h6").first()
      ).toBeVisible();
      await expect(page.locator("#help-dialog mark.search-match")).toHaveCount(
        0
      );
      await expect(page.locator("#help-dialog .search-hidden")).toHaveCount(0);
    });

    test("a one-letter query filters without marking", async ({ page }) => {
      await page.setViewportSize({ width: 1000, height: 800 });
      await openHelp(page);
      await search(page).fill("zzqx");
      await expect(page.locator(".help-no-results")).toBeVisible();
      await search(page).fill("q");
      await expect(page.locator(".help-no-results")).toHaveCount(0);
      await expect
        .poll(async () => (await shownHeadings(page)).length)
        .toBeGreaterThan(0);
      await expect(page.locator("#help-dialog mark.search-match")).toHaveCount(
        0
      );
    });

    test("with no match, says so", async ({ page }) => {
      await page.setViewportSize({ width: 1000, height: 800 });
      await openHelp(page);
      await search(page).fill("zzqxj");
      await expect(page.locator(".help-no-results")).toHaveText(
        'Nothing matches "zzqxj"'
      );
      await expect.poll(() => shownHeadings(page)).toEqual([]);
      await expect(contentsButton(page)).toHaveCount(0);
      await search(page).fill("");
      await expect(page.locator(".help-no-results")).toHaveCount(0);
      await expect(contentsButton(page)).toBeVisible();
    });

    test("Usage and Hotkeys each keep their own query", async ({ page }) => {
      await page.setViewportSize({ width: 1000, height: 800 });
      await openHelp(page);
      await search(page).fill("trim");
      await expect.poll(() => shownHeadings(page)).toEqual(["PTN", "Trimming"]);

      await header(page).locator(".q-tab", { hasText: "Hotkeys" }).click();
      await expect(search(page)).toHaveValue("");
      const rows = page.locator("#help-dialog .hotkeys tr");
      const all = await rows.count();
      await search(page).fill("undo");
      await expect.poll(() => rows.count()).toBeLessThan(all);
      await expect(rows.first()).toContainText(/undo/i);
      await search(page).fill("zzqxj");
      await expect(page.locator("#help-dialog .hotkeys")).toContainText(
        'Nothing matches "zzqxj"'
      );
      await search(page).fill("undo");

      await header(page).locator(".q-tab", { hasText: "Usage" }).click();
      await expect(search(page)).toHaveValue("trim");
      await header(page).locator(".q-tab", { hasText: "Hotkeys" }).click();
      await expect(search(page)).toHaveValue("undo");
    });
  });

  test.describe("opened by its hotkey", () => {
    const search = (page) => header(page).locator(".help-search input");
    const closeAll = async (page) => {
      await page.evaluate(async () => {
        localStorage.removeItem("dialogMaximized:Help");
        localStorage.removeItem("helpContentsHidden");
        await window.app.$router.push("/").catch(() => {});
        document.activeElement && document.activeElement.blur();
      });
      await expect(dialog(page)).toHaveCount(0);
    };

    test("Ctrl+/ opens Hotkeys with its search focused, and typing filters", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1000, height: 800 });
      await closeAll(page);
      await page.keyboard.press("Control+/");
      await expect(dialog(page)).toBeVisible();
      await expect
        .poll(() => page.evaluate(() => window.app.$route.path))
        .toBe("/help/hotkeys");
      await expect(search(page)).toBeFocused();
      const rows = page.locator("#help-dialog .hotkeys tr");
      const all = await rows.count();
      await page.keyboard.type("undo");
      await expect(search(page)).toHaveValue("undo");
      await expect.poll(() => rows.count()).toBeLessThan(all);

      // Escape clears the field first, then closes the dialog
      await page.keyboard.press("Escape");
      await expect(search(page)).toHaveValue("");
      await expect(dialog(page)).toBeVisible();

      // Pressed again on Hotkeys, back to the field, with its text selected
      await search(page).fill("redo");
      await page.locator("#help-dialog .hotkeys").click();
      await expect(search(page)).not.toBeFocused();
      await page.keyboard.press("Control+/");
      await expect(search(page)).toBeFocused();
      await page.keyboard.type("flip");
      await expect(search(page)).toHaveValue("flip");
    });

    test("Ctrl+Shift+? opens Usage with its search focused, and typing searches", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1000, height: 800 });
      await closeAll(page);
      await page.keyboard.press("Control+Shift+?");
      await expect(dialog(page)).toBeVisible();
      await expect
        .poll(() => page.evaluate(() => window.app.$route.path))
        .toBe("/help/usage");
      await expect(search(page)).toBeFocused();
      await page.keyboard.type("trim");
      await expect
        .poll(() => page.locator("#help-dialog mark.search-match").count())
        .toBeGreaterThan(0);

      // Switched to Hotkeys by its hotkey, that tab's search is focused.
      // (Hotkeys don't work while typing in a field, as everywhere.)
      await page
        .locator("#help-dialog .q-tab-panel .q-markdown")
        .first()
        .click();
      await expect(search(page)).not.toBeFocused();
      await page.keyboard.press("Control+/");
      await expect
        .poll(() => page.evaluate(() => window.app.$route.path))
        .toBe("/help/hotkeys");
      await expect(search(page)).toBeFocused();
      await expect(search(page)).toHaveValue("");
    });

    test("opened from the menu or a tab clicked, the search isn't focused", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1000, height: 800 });
      await closeAll(page);
      // As the main menu's Help item does
      await page.evaluate(() => {
        window.app.$router.push({ name: "help", params: { section: "usage" } });
      });
      await expect(dialog(page)).toBeVisible();
      await expect(
        page.locator("#help-dialog .q-markdown h1").first()
      ).toBeVisible();
      await expect(search(page)).not.toBeFocused();
      await header(page).locator(".q-tab", { hasText: "Hotkeys" }).click();
      await expect
        .poll(() => page.evaluate(() => window.app.$route.path))
        .toBe("/help/hotkeys");
      await expect(search(page)).not.toBeFocused();
    });
  });
});
