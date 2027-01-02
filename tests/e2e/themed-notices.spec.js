// @ts-check
const { test, expect } = require("./helpers");

/** Post an embed API message, as the parent page would */
const post = (page, action, value) =>
  page.evaluate(
    ({ action, value }) =>
      window.dispatchEvent(
        new MessageEvent("message", { data: { action, value } })
      ),
    { action, value }
  );

const notice = (page, text) =>
  page.locator(".q-notification", { hasText: text });

const background = (locator) =>
  locator.evaluate((el) => getComputedStyle(el).backgroundColor);

test.describe("notice colours", () => {
  test("success and hint notices take the plain notice's colours", async ({
    page,
  }) => {
    await post(page, "NOTIFY", { message: "themed-plain", timeout: 0 });
    await post(page, "NOTIFY_SUCCESS", {
      message: "themed-success",
      timeout: 0,
    });
    await post(page, "NOTIFY_HINT", { message: "themed-hint", timeout: 0 });

    const plain = notice(page, "themed-plain");
    await expect(plain).toBeVisible();
    const themed = await background(plain);
    const color = await plain.evaluate((el) => getComputedStyle(el).color);

    for (const text of ["themed-success", "themed-hint"]) {
      const it = notice(page, text);
      await expect(it).toBeVisible();
      expect(await background(it)).toBe(themed);
      expect(await it.evaluate((el) => getComputedStyle(el).color)).toBe(color);
      // Told apart by an icon
      await expect(it.locator(".q-notification__icon")).toBeVisible();
      // and closed by a button in the notice's own text colour
      const close = it.locator(".q-notification__actions .q-btn");
      await expect(close).toHaveCount(1);
      expect(await close.evaluate((el) => getComputedStyle(el).color)).toBe(
        color
      );
    }
  });

  test("errors and warnings keep their own colours", async ({ page }) => {
    await post(page, "NOTIFY", { message: "themed-plain", timeout: 0 });
    await post(page, "NOTIFY_ERROR", { message: "themed-error", timeout: 0 });
    await post(page, "NOTIFY_WARNING", {
      message: "themed-warning",
      timeout: 0,
    });
    const themed = await background(notice(page, "themed-plain"));
    const error = await background(notice(page, "themed-error"));
    const warning = await background(notice(page, "themed-warning"));
    expect(error).not.toBe(themed);
    expect(warning).not.toBe(themed);
    expect(error).not.toBe(warning);
  });
});
