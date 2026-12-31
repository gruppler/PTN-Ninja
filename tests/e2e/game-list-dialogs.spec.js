// @ts-check
const { test, expect } = require("@playwright/test");

/**
 * The Discord Games and PlayTak Games dialogs share one layout: a title bar,
 * tabs across the whole width, a toolbar, the list and a footer. Switching
 * between cards and a table changes only the list.
 */

// GameList Add <id> <p1> <rating> vs <p2> <rating> <size> <time> <inc>
//   <scaleInc> <komiHalf> <flats> <caps> <unrated> <tournament>
const gameLine = (id, player1, player2) =>
  `GameList Add ${id} ${player1} 1500 vs ${player2} 1600 6 600 10 0 5 30 1 1 0`;

/** Stand in for playtak.com: two ongoing games, and pages of past ones */
async function mockPlaytak(page) {
  await page.routeWebSocket(
    (url) => String(url).includes("/ws"),
    (ws) => {
      ws.onMessage((message) => {
        if (!String(message).trim().startsWith("Login ")) {
          return;
        }
        ws.send("Welcome anon!");
        ws.send(gameLine(101, "alice", "bob"));
        ws.send(gameLine(102, "carol", "dave"));
        ws.send("Online 7");
      });
    }
  );
  await page.route("**/v1/games-history*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const start = 5000 - Number(params.get("skip") || 0);
    return route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        items: Array.from({ length: 20 }, (_, i) => ({
          id: start - i,
          player_white: `white${start - i}`,
          player_black: "a_player_with_quite_a_long_name",
          rating_white: 1700,
          rating_black: 1800,
          size: 6,
          timertime: 600,
          timerinc: 10,
          komi: 4,
          result: "R-0",
          date: Date.now() - 3600000,
        })),
      }),
    });
  });
}

const DIALOGS = [
  // (no Mine tab for a signed-out visitor)
  { name: "Discord", route: { name: "load-online" }, tabs: 2 },
  {
    name: "PlayTak",
    route: {
      name: "add",
      params: { tab: "online", type: "playtak", filter: "games" },
    },
    tabs: 2,
  },
];
const SIZES = [
  { width: 1280, height: 900 },
  { width: 375, height: 700 },
];

const dialogOf = (page) => page.locator(".game-list-dialog");

async function open(page, route) {
  await mockPlaytak(page);
  await page.goto("/");
  await page.waitForFunction(() => window.app && window.app.$store, null, {
    timeout: 30000,
  });
  await page.evaluate((route) => {
    window.app.$router.push(route);
  }, route);
  await expect(dialogOf(page).locator(".game-list-table")).toBeVisible();
  // Past the opening transition
  await page.waitForTimeout(600);
}

async function selectTab(page, label) {
  const tabs = dialogOf(page).locator(".game-list-tabs");
  if ((await tabs.locator(".q-btn").count()) > 0) {
    await tabs.locator(".q-btn", { hasText: label }).click();
  } else {
    await tabs.click();
    await page.locator(".q-menu .q-item", { hasText: label }).click();
  }
}

/** Where everything around the list is */
const frame = (page) =>
  page.evaluate(() =>
    [
      ".q-header",
      ".q-header .q-item",
      ".game-list-tabs",
      ".q-header .q-toolbar",
      ".game-list-view",
      ".q-footer",
    ].map((selector) => {
      const { x, y, width, height } = document
        .querySelector(`.game-list-dialog ${selector}`)
        .getBoundingClientRect();
      return { selector, x, y, width, height };
    })
  );

for (const { name, route, tabs } of DIALOGS) {
  for (const viewport of SIZES) {
    test(`${name}: only the list changes between cards and table at ${viewport.width}px`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await open(page, route);
      const dialog = dialogOf(page);
      const table = dialog.locator(".game-list-table");
      await expect(table).toHaveClass(/cards/);

      const before = await frame(page);
      const [header, , tabBar] = before;
      expect(tabBar.width).toBeCloseTo(header.width, 0);
      const buttons = dialog.locator(".game-list-tabs .q-btn");
      await expect(buttons).toHaveCount(tabs);
      const widths = await buttons.evaluateAll((all) =>
        all.map((button) => button.getBoundingClientRect().width)
      );
      for (const width of widths) {
        expect(Math.abs(width - header.width / tabs)).toBeLessThan(2);
      }

      await dialog.locator(".game-list-view").click();
      await expect(table).not.toHaveClass(/cards/);
      await expect(table).not.toHaveClass(/fullscreen/);
      expect(await frame(page)).toEqual(before);

      await dialog.locator(".game-list-view").click();
      await expect(table).toHaveClass(/cards/);
      expect(await frame(page)).toEqual(before);
    });
  }
}

test("PlayTak cards show the details, and select into the ID field", async ({
  page,
}) => {
  await open(page, DIALOGS[1].route);
  const dialog = dialogOf(page);
  const card = dialog.locator("tbody tr", { hasText: "alice" });
  for (const text of ["bob", "1500", "1600", "6x6", "2½", "10:0 +10"]) {
    await expect(card).toContainText(text);
  }
  const ok = dialog.locator(".q-footer .q-btn", { hasText: "OK" });
  await expect(ok).toBeDisabled();
  await card.click();
  await expect(card).toHaveClass(/selected/);
  await expect(dialog.locator(".q-header input").last()).toHaveValue("101");
  await expect(dialog.locator(".q-footer")).toContainText("1 Game");
  await expect(ok).toBeEnabled();
});

for (const tableView of [false, true]) {
  test(`PlayTak's Recent ${
    tableView ? "table" : "cards"
  } loads more at the end`, async ({ page }) => {
    await open(page, DIALOGS[1].route);
    const dialog = dialogOf(page);
    if (tableView) {
      await dialog.locator(".game-list-view").click();
    }
    await selectTab(page, "Recent");
    const row = dialog.locator("tbody tr", { hasText: "white5000" });
    await expect(row).toBeVisible();
    await expect(row.locator(".ptn.result")).toBeVisible();
    await expect(dialog.locator(".playtak-type-filter")).toBeVisible();
    await expect(dialog.getByText("white4980")).toHaveCount(0);
    await dialog
      .locator(".q-table__middle")
      .evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect(dialog.getByText("white4980")).toHaveCount(1);
  });
}
