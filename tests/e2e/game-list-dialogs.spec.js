// @ts-check
const { test, expect } = require("@playwright/test");
const { expectRowLayout } = require("./row-layout");

/**
 * The Add Game dialog's Online tab lists Discord's games and PlayTak's in one
 * layout: the switch between them, a line about the place, tabs across the
 * whole width, the list and a footer. Switching between cards and a table
 * changes only the list.
 */

// GameList Add <id> <p1> <rating> vs <p2> <rating> <size> <time> <inc>
//   <scaleInc> <komiHalf> <flats> <caps> <unrated> <tournament>
const gameLine = (id, player1, player2) =>
  `GameList Add ${id} ${player1} 1500 vs ${player2} 1600 6 600 10 0 5 30 1 1 0`;

/** Stand in for playtak.com: two ongoing games, and pages of past ones */
async function mockPlaytak(page) {
  const server = { ws: null };
  await page.routeWebSocket(
    (url) => String(url).includes("/ws"),
    (ws) => {
      server.ws = ws;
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
  // A finished game's PTN
  await page.route("**/v1/games-history/ptn/*", (route) =>
    route.fulfill({
      contentType: "text/plain",
      body: '[Site "PlayTak.com"]\n[Player1 "white"]\n[Player2 "black"]\n[Size "6"]\n[Result "R-0"]\n\n1. a1 f6 2. a2 a3 R-0\n',
    })
  );
  return server;
}

const DIALOGS = [
  // (no Mine tab for a signed-out visitor)
  {
    name: "Discord",
    route: { name: "add", params: { tab: "online", type: "discord" } },
    tabs: 3,
  },
  {
    name: "PlayTak",
    route: {
      name: "add",
      params: { tab: "online", type: "playtak" },
    },
    tabs: 2,
  },
];
const SIZES = [
  { width: 1280, height: 900 },
  { width: 375, height: 700 },
];

const dialogOf = (page) => page.locator(".add-game");

async function open(page, route) {
  const server = await mockPlaytak(page);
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
  return server;
}

/** Press on a row for longer than a click */
async function holdRow(row) {
  await row.dispatchEvent("pointerdown");
  await row.page().waitForTimeout(700);
  await row.dispatchEvent("pointerup");
  await row.dispatchEvent("click");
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
      ".online-header",
      ".online-place",
      ".online-about",
      ".game-list-tabs",
      ".game-list-view",
      "footer",
    ].map((selector) => {
      const { x, y, width, height } = document
        .querySelector(`.add-game ${selector}`)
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
      const [header, , , tabBar] = before;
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

/** The PlayTak games loaded, the current one first */
const loadedIDs = (page) =>
  page.evaluate(() =>
    window.app.$store.state.game.list
      .map((game) => game.config && game.config.playtakID)
      .filter(Boolean)
  );

for (const { name, route } of DIALOGS) {
  test(`${name}: what stays above the list casts a shadow on it`, async ({
    page,
  }) => {
    await open(page, route);
    const dialog = dialogOf(page);
    for (const filter of ["Ongoing", "Recent"]) {
      await selectTab(page, filter);
      for (const view of ["cards", "table"]) {
        const found = await dialog.evaluate((el) => {
          const bars = [
            ...el.querySelectorAll(".online-header, .game-list-header"),
          ].filter((bar) => getComputedStyle(bar).boxShadow !== "none");
          const list = el.querySelector(".q-table__middle");
          const [bar] = bars;
          return {
            bars: bars.length,
            // On the list's edge, and above what's stuck to its top
            gap: Math.round(
              list.getBoundingClientRect().top -
                bar?.getBoundingClientRect().bottom
            ),
            isAbove: Number(bar && getComputedStyle(bar).zIndex) > 2,
          };
        });
        expect(found, `${filter} ${view}`).toEqual({
          bars: 1,
          gap: 0,
          isAbove: true,
        });
        await dialog.locator(".game-list-view").click();
      }
    }
  });
}

const NO_GAMES = "Unable to find any games";

test("an empty PlayTak list says so inside the list, once it has loaded", async ({
  page,
}) => {
  await open(page, DIALOGS[1].route);
  const dialog = dialogOf(page);
  const message = dialog.getByText(NO_GAMES);
  // One with games doesn't
  await expect(dialog.locator("tbody tr", { hasText: "alice" })).toBeVisible();
  await expect(message).toHaveCount(0);

  let answer;
  const isAnswered = new Promise((resolve) => (answer = resolve));
  await page.route("**/v1/games-history*", async (route) => {
    await isAnswered;
    return route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ items: [] }),
    });
  });
  await selectTab(page, "Recent");
  await expect(dialog.locator(".playtak-load-more-row").first()).toBeVisible();
  await expect(message).toHaveCount(0);
  answer();
  for (const view of ["cards", "table"]) {
    await expect(message, view).toBeVisible();
    const [text, list] = await Promise.all([
      message.boundingBox(),
      dialog.locator(".q-table__middle").boundingBox(),
    ]);
    const middle = (box) => box.x + box.width / 2;
    expect(Math.abs(middle(text) - middle(list))).toBeLessThan(10);
    expect(text.y).toBeGreaterThan(list.y);
    expect(text.y + text.height).toBeLessThan(list.y + list.height);
    await dialog.locator(".game-list-view").click();
  }
});

test("PlayTak's ongoing games aren't said to be none while loading or on an error", async ({
  page,
}) => {
  await page.addInitScript((text) => {
    // PlayTak's server takes a while, then can't be reached
    const { WebSocket } = window;
    window.WebSocket = new Proxy(WebSocket, {
      construct(target, args) {
        if (!String(args[0]).includes("playtak")) {
          return new target(...args);
        }
        const socket = { readyState: 0, close() {}, send() {} };
        setTimeout(() => socket.onerror(new Event("error")), 800);
        return socket;
      },
    });
    // Whether the text has been shown at any time
    window.wasSaid = false;
    new MutationObserver(() => {
      // (there's no body yet as the page starts)
      window.wasSaid =
        window.wasSaid || Boolean(document.body?.innerText.includes(text));
    }).observe(document, { childList: true, subtree: true });
  }, NO_GAMES);
  await page.goto("/");
  await page.waitForFunction(() => window.app?.$store, null, {
    timeout: 30000,
  });
  await page.evaluate((route) => {
    window.app.$router.push(route);
  }, DIALOGS[1].route);
  await expect(
    dialogOf(page).locator(".game-list-table .text-negative")
  ).toContainText("Could not connect to PlayTak", { timeout: 15000 });
  expect(await page.evaluate(() => window.wasSaid)).toBe(false);
});

test("a PlayTak list found empty before isn't said to be while it loads again", async ({
  page,
}) => {
  await open(page, DIALOGS[1].route);
  const dialog = dialogOf(page);
  const message = dialog.getByText(NO_GAMES);
  let answer = () => {};
  let isAnswered = Promise.resolve();
  let requests = 0;
  await page.route("**/v1/games-history*", async (route) => {
    requests += 1;
    await isAnswered;
    return route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ items: [] }),
    });
  });
  await selectTab(page, "Recent");
  await expect(message).toBeVisible();
  await selectTab(page, "Ongoing");
  await expect(rowOf(page, "alice")).toBeVisible();

  isAnswered = new Promise((resolve) => (answer = resolve));
  const before = requests;
  await selectTab(page, "Recent");
  await expect.poll(() => requests).toBeGreaterThan(before);
  await expect(rowOf(page, "alice")).toHaveCount(0);
  await expect(message).toHaveCount(0);
  answer();
  await expect(message).toBeVisible();
});

for (const width of [320, 375, 1280]) {
  test(`PlayTak's rows are two lines of one height at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 700 });
    await open(page, DIALOGS[1].route);
    const dialog = dialogOf(page);
    // (but for the placeholders at the end of Recent)
    const list = dialog.locator("tbody tr[tabindex]");
    await expect(list).toHaveCount(2);
    const ongoing = await expectRowLayout(list);
    const alice = ongoing.find(({ names }) => names.text.includes("alice"));
    expect(alice.names.text).toBe("alice 1500 vs bob 1600");
    expect(alice.details.text).toBe("6x6 · komi 2½ · 10:0 +10 · Unrated");
    for (const { timeText, result, source } of ongoing) {
      expect(timeText).toBe("");
      expect(result).toBeNull();
      expect(source.part).not.toBeNull();
    }

    await selectTab(page, "Recent");
    await expect(list).toHaveCount(20);
    const [recent] = await expectRowLayout(list);
    expect(recent.names.text).toBe(
      "white5000 1700 vs a_player_with_quite_a_long_name 1800"
    );
    expect(recent.names.isCut).toBe(width < 600);
    expect(recent.details.text).toBe("6x6 · komi 2 · 10:0 +10");
    expect(recent.timeText).toBe("1h");
    expect(recent.result).not.toBeNull();
    await expect(list.locator(".game-thumbnail, .q-btn")).toHaveCount(0);
    // What stands for the games to come is as tall as they are
    const heights = await dialog
      .locator(".playtak-load-more-row")
      .evaluateAll((els) =>
        els.map((el) => el.querySelector("td").clientHeight)
      );
    expect(heights.length).toBeGreaterThan(0);
    for (const height of heights) {
      expect(Math.abs(height - recent.height)).toBeLessThan(1);
    }
  });
}

test("PlayTak's ID field opens several games by itself", async ({ page }) => {
  await open(page, DIALOGS[1].route);
  const dialog = dialogOf(page);
  const button = dialog.locator(".playtak-id-open");
  await expect(button).toBeDisabled();
  await dialog.getByLabel("PlayTak Game ID").fill("101, 102");
  await button.click();
  await expect(dialog).toHaveCount(0);
  // In the list's order, newest first
  await expect.poll(() => loadedIDs(page)).toEqual(["102", "101"]);
});

test("scrolling the list cancels a held press", async ({ page }) => {
  await open(page, DIALOGS[1].route);
  await selectTab(page, "Recent");
  const dialog = dialogOf(page);
  const row = dialog.locator("tbody tr", { hasText: "white5000" });
  // Held still, it does tick
  await holdRow(row);
  await expect(dialog.locator(".online-open")).toHaveText("Open 1");
  await dialog.locator(".online-select").click();
  await expect(dialog.locator(".q-checkbox")).toHaveCount(0);

  await row.dispatchEvent("pointerdown");
  await dialog
    .locator(".q-table__middle")
    .evaluate((el) => el.scrollTo(0, 100));
  await page.waitForTimeout(700);
  await expect(dialog.locator(".q-checkbox")).toHaveCount(0);
  await expect(dialog.locator(".online-open")).toHaveCount(0);
});

/** Every game in the list: its PlayTak id, or "local" */
const gameList = (page) =>
  page.evaluate(() =>
    window.app.$store.state.game.list.map(
      (game) => (game.config && game.config.playtakID) || "local"
    )
  );

const rowOf = (page, name) =>
  dialogOf(page).locator("tbody tr", { hasText: name });

const reopen = async (page) => {
  await page.evaluate(() => {
    window.app.$router.push("/add/online/playtak/recent");
  });
  await expect(rowOf(page, "white5000")).toBeVisible();
  await page.waitForTimeout(600);
};

for (const [way, act] of [
  ["a click", (row) => row.click()],
  ["Enter", (row) => row.press("Enter")],
]) {
  test(`${way} on a PlayTak row opens that game`, async ({ page }) => {
    await open(page, DIALOGS[1].route);
    await act(rowOf(page, "carol"));
    await expect(dialogOf(page)).toHaveCount(0);
    await expect.poll(() => loadedIDs(page)).toEqual(["102"]);
  });
}

for (const [way, act] of [
  ["Ctrl-click", (row) => row.click({ modifiers: ["Control"] })],
  ["a held press", holdRow],
]) {
  test(`${way} ticks a PlayTak row without opening it`, async ({ page }) => {
    await open(page, DIALOGS[1].route);
    const row = rowOf(page, "carol");
    await act(row);
    await expect(dialogOf(page).locator(".online-open")).toHaveText("Open 1");
    await expect(row).toHaveAttribute("aria-selected", "true");
    await expect(rowOf(page, "alice")).toHaveAttribute(
      "aria-selected",
      "false"
    );
    expect(await loadedIDs(page)).toEqual([]);
  });
}

test("Space ticks and unticks while selecting, without scrolling", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await open(page, DIALOGS[1].route);
  await selectTab(page, "Recent");
  const dialog = dialogOf(page);
  const row = rowOf(page, "white5000");
  await expect(row).toBeVisible();
  await expect(row).not.toHaveAttribute("aria-selected");
  await dialog.locator(".online-select").click();
  await row.press("Space");
  await expect(row).toHaveAttribute("aria-selected", "true");
  await expect(dialog.locator(".online-open")).toHaveText("Open 1");
  await page.waitForTimeout(300);
  expect(
    await dialog.locator(".q-table__middle").evaluate((el) => el.scrollTop)
  ).toBe(0);
  await row.press("Space");
  await expect(dialog.locator(".online-open")).toHaveCount(0);
});

/** The PlayTak id of the game on the board */
const currentID = (page) =>
  page.evaluate(() => window.app.$store.state.game.config.playtakID);

/** Open the listed games named, one at a time, so the last is on the board */
async function openEach(page, filter, names) {
  for (const name of names) {
    await page.evaluate((filter) => {
      window.app.$router.push(`/add/online/playtak/${filter}`);
    }, filter);
    await expect(rowOf(page, name)).toBeVisible();
    await page.waitForTimeout(600);
    await rowOf(page, name).click();
    await expect(dialogOf(page)).toHaveCount(0);
  }
}

for (const view of ["cards", "table"]) {
  test(`an open PlayTak game is switched to, not ticked (${view})`, async ({
    page,
  }) => {
    await open(page, DIALOGS[1].route);
    await selectTab(page, "Recent");
    const dialog = dialogOf(page);
    const row = rowOf(page, "white5000");
    await row.click();
    await expect.poll(() => loadedIDs(page)).toEqual(["5000"]);
    await openEach(page, "recent", ["white4999"]);
    await expect.poll(() => currentID(page)).toBe("4999");
    const games = (await gameList(page)).sort();

    await reopen(page);
    if (view === "table") {
      await dialog.locator(".game-list-view").click();
    }
    // Neither Ctrl-click nor selecting ticks it
    await row.click({ modifiers: ["Control"] });
    await expect(dialog.locator(".online-open")).toHaveCount(0);
    await dialog.locator(".online-select").click();
    await expect(row.locator(".q-checkbox")).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    await expect(
      rowOf(page, "white4998").locator(".q-checkbox")
    ).not.toHaveAttribute("aria-disabled", "true");
    await row.click();
    await row.press("Space");
    await page.waitForTimeout(500);
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".online-open")).toHaveCount(0);
    expect(await currentID(page)).toBe("4999");
    await dialog.locator(".online-select").click();

    // A click switches to it, without adding a copy
    await row.click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => currentID(page)).toBe("5000");
    expect((await gameList(page)).sort()).toEqual(games);

    // As does Enter, and its ID typed
    for (const act of [
      () => rowOf(page, "white4999").press("Enter"),
      async () => {
        await dialog.getByLabel("PlayTak Game ID").fill("5000");
        await dialog.locator(".playtak-id-open").click();
      },
    ]) {
      const before = await currentID(page);
      await reopen(page);
      await act();
      await expect(dialog).toHaveCount(0);
      await expect.poll(() => currentID(page)).not.toBe(before);
      expect((await gameList(page)).sort()).toEqual(games);
    }
  });
}

test("an open ongoing PlayTak game is switched to by its row", async ({
  page,
}) => {
  await open(page, DIALOGS[1].route);
  await rowOf(page, "alice").click();
  await expect.poll(() => currentID(page)).toBe("101");
  await openEach(page, "ongoing", ["carol"]);
  await expect.poll(() => currentID(page)).toBe("102");
  const games = (await gameList(page)).sort();

  await openEach(page, "ongoing", ["alice"]);
  await expect.poll(() => currentID(page)).toBe("101");
  expect((await gameList(page)).sort()).toEqual(games);
});

test("Recent's silent refresh keeps the pages loaded, and their ticks", async ({
  page,
}) => {
  await page.clock.install();
  await open(page, DIALOGS[1].route);
  await selectTab(page, "Recent");
  const dialog = dialogOf(page);
  await expect(rowOf(page, "white5000")).toBeVisible();
  await dialog
    .locator(".q-table__middle")
    .evaluate((el) => el.scrollTo(0, el.scrollHeight));
  const older = rowOf(page, "white4975");
  await older.click({ modifiers: ["Control"] });
  await expect(dialog.locator(".online-open")).toHaveText("Open 1");

  // A game has finished since
  await page.route("**/v1/games-history?*", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        items: Array.from({ length: 20 }, (_, i) => ({
          id: 5001 - i,
          player_white: `white${5001 - i}`,
          player_black: "black",
          size: 6,
          result: "R-0",
        })),
      }),
    })
  );
  await page.clock.fastForward(16000);
  await expect(rowOf(page, "white5001")).toBeVisible();
  await expect(older).toHaveAttribute("aria-selected", "true");
  await expect(dialog.locator(".online-open")).toHaveText("Open 1");
  for (const name of ["white5000", "white4981", "white4975", "white4961"]) {
    await expect(rowOf(page, name)).toHaveCount(1);
  }
  const names = await dialog
    .locator("tbody tr[tabindex]")
    .evaluateAll((rows) =>
      rows.map((row) => Number(row.textContent.match(/white(\d+)/)[1]))
    );
  expect(names).toEqual([...names].sort((a, b) => b - a));
  expect(new Set(names).size).toBe(names.length);
});

test("a ticked game that leaves PlayTak's list is unticked", async ({
  page,
}) => {
  const server = await open(page, DIALOGS[1].route);
  const dialog = dialogOf(page);
  const openButton = dialog.locator(".online-open");
  await rowOf(page, "alice").click({ modifiers: ["Control"] });
  await rowOf(page, "carol").click();
  await expect(openButton).toHaveText("Open 2");

  server.ws.send(gameLine(102, "carol", "dave").replace("Add", "Remove"));
  await expect(rowOf(page, "carol")).toHaveCount(0, { timeout: 10000 });
  await expect(openButton).toHaveText("Open 1");
  await openButton.click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => loadedIDs(page)).toEqual(["101"]);
});

test("when every ticked game leaves the list, selecting ends", async ({
  page,
}) => {
  const server = await open(page, DIALOGS[1].route);
  const dialog = dialogOf(page);
  const toggle = dialog.locator(".online-select");
  await rowOf(page, "alice").click({ modifiers: ["Control"] });
  await rowOf(page, "carol").click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");

  for (const [id, player1, player2] of [
    [101, "alice", "bob"],
    [102, "carol", "dave"],
  ]) {
    server.ws.send(gameLine(id, player1, player2).replace("Add", "Remove"));
  }
  await expect(dialog.locator("tbody tr[tabindex]")).toHaveCount(0, {
    timeout: 10000,
  });
  await expect(dialog.locator(".online-open")).toHaveCount(0);
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 700 } });

  test("the select button ticks with taps at 375 px", async ({ page }) => {
    await open(page, DIALOGS[1].route);
    const dialog = dialogOf(page);
    const toggle = dialog.locator(".online-select");
    const openButton = dialog.locator(".online-open");
    const row = (name) => dialog.locator("tbody tr", { hasText: name });
    const boxes = dialog.locator("tbody .q-checkbox");

    // The header's buttons all fit
    for (const selector of [".online-select", ".game-list-view"]) {
      const { x, width } = await dialog.locator(selector).boundingBox();
      expect(x + width).toBeLessThanOrEqual(375);
    }
    await expect(boxes).toHaveCount(0);
    await toggle.tap();
    await expect(boxes).toHaveCount(2);
    await expect(openButton).toHaveCount(0);
    await row("alice").tap();
    await row("carol").tap();
    await expect(openButton).toHaveText("Open 2");
    await expect(row("alice")).toHaveClass(/selected/);
    await expect(dialog.getByLabel("PlayTak Game ID")).toHaveValue("");

    // The button again ends it, and what was ticked
    await toggle.tap();
    await expect(boxes).toHaveCount(0);
    await expect(openButton).toHaveCount(0);
    await toggle.tap();
    await expect(row("alice")).not.toHaveClass(/selected/);

    // The one ticked last is shown
    await row("carol").tap();
    await row("alice").tap();
    await openButton.tap();
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => loadedIDs(page)).toEqual(["101", "102"]);
  });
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

const ABOUT = {
  discord:
    "Casual games played at your own pace in the Tak Discord server. Unrated and untimed, with one chat open to everyone.",
  playtak:
    "Live, timed games on playtak.com, rated or unrated, with separate chats for players and spectators.",
};

test("the switch shows PlayTak's games and says what PlayTak is", async ({
  page,
}) => {
  await open(page, DIALOGS[0].route);
  const dialog = dialogOf(page);
  const about = dialog.locator(".online-about");
  const place = (name) =>
    dialog.locator(".online-place").getByRole("button", { name });
  await expect(about).toHaveText(ABOUT.discord);

  await place("PlayTak").click();
  await expect(about).toHaveText(ABOUT.playtak);
  await expect(dialog.locator("tbody tr", { hasText: "alice" })).toBeVisible();
  await place("Discord").click();
  await expect(about).toHaveText(ABOUT.discord);
  await expect(dialog.locator(".game-table")).toBeVisible();

  // The choice outlives the dialog, and a reload
  await place("PlayTak").click();
  await expect(about).toHaveText(ABOUT.playtak);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.goto("/");
  await page.locator("#fab").click();
  await expect(about).toHaveText(ABOUT.playtak);
  await expect(dialog.locator("tbody tr", { hasText: "alice" })).toBeVisible();
});

for (const width of [320, 375]) {
  test(`the buttons beside the switch are large enough to tap at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 700 });
    await open(page, DIALOGS[0].route);
    const row = dialogOf(page).locator(".online-header .q-toolbar");
    for (const name of ["Discord", "PlayTak"]) {
      const place = row.getByRole("button", { name, exact: true });
      await place.click();
      await expect(place).toHaveAttribute("aria-pressed", "true");
      await expect(row.locator(".online-new")).toHaveCount(
        name === "Discord" ? 1 : 0
      );
      const found = await row.evaluate((el) => ({
        overflow: el.scrollWidth - el.clientWidth,
        height: el.clientHeight,
        buttons: [...el.querySelectorAll(".q-btn")].map((button) => {
          const { width, height, right } = button.getBoundingClientRect();
          return { width, height, right };
        }),
      }));
      expect(found.overflow).toBeLessThanOrEqual(0);
      expect(found.height).toBe(50);
      expect(found.buttons).toHaveLength(name === "Discord" ? 5 : 4);
      for (const button of found.buttons) {
        const message = JSON.stringify(button);
        expect(button.width, message).toBeGreaterThanOrEqual(44);
        expect(button.height, message).toBeGreaterThanOrEqual(44);
        expect(button.right, message).toBeLessThanOrEqual(width);
      }
    }
  });
}

test("on a phone, the tabs and the switch stay put as the list scrolls", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await open(page, DIALOGS[1].route);
  await selectTab(page, "Recent");
  const dialog = dialogOf(page);
  await expect(
    dialog.locator("tbody tr", { hasText: "white5000" })
  ).toBeVisible();
  const tops = () =>
    page.evaluate(() =>
      [".q-tabs", ".online-place", ".game-list-tabs", "footer"].map(
        (selector) =>
          document
            .querySelector(`.add-game ${selector}`)
            .getBoundingClientRect().top
      )
    );
  const before = await tops();
  // The whole dialog is on the screen, with room left for the list
  expect(before[0]).toBeGreaterThanOrEqual(0);
  expect(before[3]).toBeLessThan(700);
  const list = dialog.locator(".q-table__middle");
  expect(
    await list.evaluate((el) => el.getBoundingClientRect().height)
  ).toBeGreaterThan(150);
  expect(
    await list.evaluate((el) => {
      el.scrollTo(0, el.scrollHeight);
      return el.scrollTop;
    })
  ).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  expect(await tops()).toEqual(before);
  // Nor does anything around the list scroll
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll(".add-game .dialog-content, .add-game *")]
        .filter((el) => el.scrollTop > 0)
        .every((el) => el.classList.contains("q-table__middle"))
    )
  ).toBe(true);
});

test("PlayTak's list is polled only while it's shown", async ({ page }) => {
  await page.clock.install();
  await open(page, {
    name: "add",
    params: { tab: "online", type: "playtak", filter: "recent" },
  });
  const dialog = dialogOf(page);
  let requests = 0;
  page.on("request", (request) => {
    if (request.url().includes("/v1/games-history")) {
      requests++;
    }
  });
  await page.clock.fastForward(16000);
  await expect.poll(() => requests).toBeGreaterThan(0);

  for (const hide of [
    () => dialog.getByRole("tab", { name: "Local" }).click(),
    () =>
      dialog
        .locator(".online-place")
        .getByRole("button", { name: "Discord" })
        .click(),
  ]) {
    await hide();
    await page.clock.fastForward(1000);
    await expect(dialog.locator(".playtak-games")).toHaveCount(0);
    requests = 0;
    await page.clock.fastForward(60000);
    expect(requests).toBe(0);

    // Shown again, it starts again, on the tab it was on
    await dialog.getByRole("tab", { name: "Online" }).click();
    await page.clock.fastForward(1000);
    if (await dialog.locator(".game-table").count()) {
      await dialog
        .locator(".online-place")
        .getByRole("button", { name: "PlayTak" })
        .click();
    }
    await expect.poll(() => requests).toBeGreaterThan(0);
    await page.clock.fastForward(1000);
    await expect(
      dialog.locator("tbody tr", { hasText: "white5000" })
    ).toBeVisible();
  }
});

test("the table is remembered, for both places and after a reload", async ({
  page,
}) => {
  await open(page, DIALOGS[0].route);
  const table = dialogOf(page).locator(".game-list-table");
  const expectTable = async () => {
    await expect(table).toBeVisible({ timeout: 30000 });
    await expect(table).not.toHaveClass(/cards/);
  };
  await expect(table).toHaveClass(/cards/);
  await dialogOf(page).locator(".game-list-view").click();
  await expectTable();
  await page.reload();
  await expectTable();
  await dialogOf(page)
    .locator(".online-place")
    .getByRole("button", { name: "PlayTak" })
    .click();
  await expect(dialogOf(page).locator(".playtak-games-table")).toBeVisible();
  await expectTable();
  await dialogOf(page).locator(".game-list-view").click();
  await expect(table).toHaveClass(/cards/);

  // The old address of the table
  await page.goto("/online/recent/table");
  await expectTable();
  expect(new URL(page.url()).pathname).toBe("/add/online/discord/recent");
});
