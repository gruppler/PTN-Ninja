// @ts-check
// What's New: each change's description shows its inline Markdown (code,
// bold, italic), but never a link (tests/unit/inlineMarkdown.test.mjs).
const { test, expect, openApp } = require("./helpers");

test("a change's `code` shows as code", async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => {
    window.app.$router.push({ name: "changelog" }).catch(() => {});
  });
  const embed = page
    .locator(".changelog-change-text")
    .filter({ hasText: "showBoard3DBtn" });
  await expect(embed.locator("code")).toHaveText(["board3D", "showBoard3DBtn"]);
  await expect(embed).not.toContainText("`");
});
