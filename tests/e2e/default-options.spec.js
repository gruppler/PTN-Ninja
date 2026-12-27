// @ts-check
const { test: base, expect, loadPTN, installProbe } = require("./helpers");

// A browser as new as a newcomer's: `openApp` stores the layout the other
// specs measure against
const test = base.extend({
  page: async ({ browser, baseURL }, use) => {
    const context = await browser.newContext({ baseURL });
    await use(await context.newPage());
    await context.close();
  },
});

/**
 * The options that changed their default in the app, and not in an embed: a
 * link leaves out what it has at the embed's default, so those already on
 * someone's page must go on looking the same.
 */

const KEYS = ["axisLabelsSmall", "showPlayButton", "showToolbarAnalysis"];
const APP = {
  axisLabelsSmall: false,
  showPlayButton: true,
  showToolbarAnalysis: false,
};
const EMBED = {
  axisLabelsSmall: true,
  showPlayButton: false,
  showToolbarAnalysis: true,
};

const pickUI = (target, keys = KEYS) =>
  target.evaluate((keys) => {
    const { ui } = window.app.$store.state;
    return Object.fromEntries(keys.map((key) => [key, ui[key]]));
  }, keys);

const embedURL = (page, ui) =>
  page.evaluate((ui) => {
    const { getters, state } = window.app.$store;
    return getters["ui/url"](window.app.$game, {
      origin: true,
      ui: { ...state.ui.defaults.embedConfig.ui, ...ui },
    });
  }, ui);

// The UI of the app inside a frame at `url`
const inFrame = async (page, url, keys) => {
  await page.evaluate((url) => {
    document.querySelectorAll("iframe.test").forEach((el) => el.remove());
    const el = document.createElement("iframe");
    el.className = "test";
    el.src = url;
    document.body.append(el);
  }, url);
  const handle = await page.waitForSelector("iframe.test");
  const frame = await handle.contentFrame();
  await frame.waitForFunction(
    () => window.app && window.app.$store.state.game.ptn,
    null,
    { timeout: 30000 }
  );
  return pickUI(frame, keys);
};

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => window.app && window.app.$game, null, {
    timeout: 30000,
  });
  await installProbe(page);
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5 2. c3 e4');
});

test("the app starts with its own defaults", async ({ page }) => {
  expect(await pickUI(page)).toEqual(APP);
});

test("an embed whose link names no option keeps the embed's defaults", async ({
  page,
}) => {
  const url = await embedURL(page, {});
  KEYS.forEach((key) => expect(url).not.toContain(key));
  expect(await inFrame(page, url)).toEqual(EMBED);
});

test("an embed's link names the options that differ from an embed's defaults", async ({
  page,
}) => {
  const url = await embedURL(page, APP);
  KEYS.forEach((key) => expect(url).toContain(`${key}=${APP[key]}`));
  expect(await inFrame(page, url)).toEqual(APP);
});

test("moves line up in columns in the app, and in an embed stay as they were", async ({
  page,
}) => {
  const keys = ["alignMoveColumns"];
  expect(await pickUI(page, keys)).toEqual({ alignMoveColumns: true });
  const url = await embedURL(page, {});
  expect(await inFrame(page, url, keys)).toEqual({ alignMoveColumns: false });
});
