// @ts-check
// A theme's piece colours on the page: the Capstone colour
// (player{n}special) paints capstones only, the Wall colour (player{n}wall)
// walls on the 2D board and the narrow edges of flats and walls in 3D, the
// Capstone Border (player{n}capborder) capstones' borders. A theme with
// neither of the new ones draws as it did.
const { test, expect, loadPTN } = require("./helpers");
const { setUI, saveTheme } = require("./scene-helpers");

// White's flat, wall and capstone on a1, b1, c1; black's on d1, e1, f1;
// and a stack of two on a2, black's flat under white's wall
const POSITION = '[Size "6"]\n[TPS "x6/x6/x6/x6/21S,x5/1,1S,1C,2,2S,2C 1 6"]';

// Distinct Wall and Capstone Border colours on classic
const DISTINCT = {
  player1wall: "#ff0000",
  player1capborder: "#00ff00",
  player2wall: "#0000ff",
  player2capborder: "#ffff00",
};
const TEST_ID = "piece-colors-test";

// A copy of a built-in theme with `colors` changed, saved and chosen
const saveCopy = async (page, base, colors) => {
  const theme = await page.evaluate((base) => {
    const t = window.app.$store.getters["ui/theme"](base);
    return JSON.parse(JSON.stringify(t));
  }, base);
  await saveTheme(page, {
    ...theme,
    id: TEST_ID,
    name: "Piece colors test",
    isBuiltIn: false,
    colors: { ...theme.colors, ...colors },
  });
};

// Each 2D stone's fill and border colour, as "rgb(r, g, b)", by
// "p{player}{kind}" (kind flat, wall or cap): the ones on the board
const stones2D = (page) =>
  page.evaluate(() => {
    const out = {};
    const kinds = { flat: ":not(.S):not(.C)", wall: ".S", cap: ".C" };
    [1, 2].forEach((p) =>
      Object.entries(kinds).forEach(([kind, sel]) => {
        const el = document.querySelector(
          `.board-container .piece .stone.p${p}${sel}:not(.ring):not(.unplayed):not(.immovable)`
        );
        const style = getComputedStyle(el);
        out[`p${p}${kind}`] = {
          fill: style.getPropertyValue("--stone-fill").trim(),
          stroke: style.getPropertyValue("--stone-stroke").trim(),
        };
      })
    );
    return out;
  });

// Hex colours as getComputedStyle gives them
const rgb = (hex) =>
  `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;

// The theme's colours, each also as getComputedStyle gives it (`css`)
const themeColors = (page) =>
  page.evaluate(() => {
    const colors = { ...window.app.$store.state.ui.theme.colors };
    const probe = document.createElement("div");
    document.body.appendChild(probe);
    const css = {};
    Object.entries(colors).forEach(([key, value]) => {
      probe.style.color = "";
      probe.style.color = value;
      css[key] = getComputedStyle(probe).color;
    });
    probe.remove();
    return { ...colors, css };
  });

let saved;
test.beforeEach(async ({ page }) => {
  saved = await page.evaluate(() =>
    JSON.parse(
      JSON.stringify({
        themeID: window.app.$store.state.ui.themeID,
        themes: window.app.$store.state.ui.themes,
      })
    )
  );
  await setUI(page, "themeID", "classic");
  await loadPTN(page, POSITION);
});

test.afterEach(async ({ page }) => {
  await page.evaluate(async ({ themeID, themes }) => {
    const { dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", ["themes", themes]);
    await dispatch("ui/SET_UI", ["themeID", themeID]);
  }, saved);
});

test.describe("2D", () => {
  test("a theme without Wall or Capstone Border draws as before", async ({
    page,
  }) => {
    for (const id of ["classic", "bubbletron", "paper"]) {
      await setUI(page, "themeID", id);
      const c = await themeColors(page);
      expect("player1wall" in c).toBe(false);
      await expect
        .poll(() => stones2D(page))
        .toEqual({
          p1flat: { fill: c.css.player1flat, stroke: c.css.player1border },
          p1wall: {
            fill: c.css.player1special,
            stroke: c.css.player1border,
          },
          p1cap: { fill: c.css.player1special, stroke: c.css.player1border },
          p2flat: { fill: c.css.player2flat, stroke: c.css.player2border },
          p2wall: {
            fill: c.css.player2special,
            stroke: c.css.player2border,
          },
          p2cap: { fill: c.css.player2special, stroke: c.css.player2border },
        });
    }
  });

  test("a theme's own Wall and Capstone Border draw walls and capstones", async ({
    page,
  }) => {
    await saveCopy(page, "classic", DISTINCT);
    const c = await themeColors(page);
    await expect
      .poll(() => stones2D(page))
      .toEqual({
        p1flat: { fill: c.css.player1flat, stroke: c.css.player1border },
        p1wall: { fill: rgb("#ff0000"), stroke: c.css.player1border },
        p1cap: { fill: c.css.player1special, stroke: rgb("#00ff00") },
        p2flat: { fill: c.css.player2flat, stroke: c.css.player2border },
        p2wall: { fill: rgb("#0000ff"), stroke: c.css.player2border },
        p2cap: { fill: c.css.player2special, stroke: rgb("#ffff00") },
      });
  });

  test("the piece selector and the analysis ghosts take the same colours", async ({
    page,
  }) => {
    await saveCopy(page, "classic", DISTINCT);
    const c = await themeColors(page);
    // Their rules, on elements of their classes
    const shown = await page.evaluate(() => {
      const host = document.createElement("div");
      host.innerHTML =
        '<div class="piece-selector"><div class="stone p1 S"></div>' +
        '<div class="stone p1 C"></div><div class="stone p2 S"></div>' +
        '<div class="stone p2 C"></div></div>' +
        '<svg class="analysis-overlay"><rect class="wall-p1"/>' +
        '<circle class="cap-p1"/><rect class="wall-p2"/>' +
        '<circle class="cap-p2"/></svg>';
      document.body.appendChild(host);
      const style = (sel) => getComputedStyle(host.querySelector(sel));
      const out = {};
      [1, 2].forEach((p) => {
        out[`selector p${p} wall`] = style(`.stone.p${p}.S`).backgroundColor;
        out[`selector p${p} cap`] = [
          style(`.stone.p${p}.C`).backgroundColor,
          style(`.stone.p${p}.C`).borderTopColor,
        ];
        out[`ghost p${p} wall`] = [
          style(`.wall-p${p}`).fill,
          style(`.wall-p${p}`).stroke,
        ];
        out[`ghost p${p} cap`] = [
          style(`.cap-p${p}`).fill,
          style(`.cap-p${p}`).stroke,
        ];
      });
      host.remove();
      return out;
    });
    expect(shown).toEqual({
      "selector p1 wall": rgb("#ff0000"),
      "selector p1 cap": [c.css.player1special, rgb("#00ff00")],
      "ghost p1 wall": [rgb("#ff0000"), c.css.player1border],
      "ghost p1 cap": [c.css.player1special, rgb("#00ff00")],
      "selector p2 wall": rgb("#0000ff"),
      "selector p2 cap": [c.css.player2special, rgb("#ffff00")],
      "ghost p2 wall": [rgb("#0000ff"), c.css.player2border],
      "ghost p2 cap": [c.css.player2special, rgb("#ffff00")],
    });
  });

  test("a count on a wall is in the text that suits the wall colour", async ({
    page,
  }) => {
    await setUI(page, "stackCounts", true);
    await setUI(page, "centerStackCounts", true);
    try {
      // classic's light capstone colour; a dark wall of its own
      await saveCopy(page, "classic", { player1wall: "#101010" });
      const theme = await page.evaluate(() => window.app.$store.state.ui.theme);
      expect(theme.player1SpecialDark).toBe(false);
      expect(theme.player1WallDark).toBe(true);
      const countColor = () =>
        page.evaluate(() => {
          const span = [...document.querySelectorAll(".stack-count")].find(
            (el) => el.textContent.trim() === "2"
          );
          return span && span.style.color;
        });
      await expect.poll(countColor).toBe("var(--q-color-textLight)");
      // Back to following the capstone colour: dark text, as before
      await setUI(page, "themeID", "classic");
      await expect.poll(countColor).toBe("var(--q-color-textDark)");
    } finally {
      await setUI(page, "stackCounts", false);
      await setUI(page, "centerStackCounts", false);
    }
  });
});

test.describe("Theme editor", () => {
  const card = (page) => page.locator(".theme-config .dialog-content");
  const go = async (page, route) => {
    await page.evaluate(async (route) => {
      await window.app.$router.push(route).catch(() => {});
    }, route);
    await expect(
      page.locator('.q-dialog [class*="-enter-active"]')
    ).toHaveCount(0);
  };
  // The Colors section open, in Manual Mode
  const openColors = async (page) => {
    await go(page, "/theme");
    await expect(card(page)).toBeVisible();
    const colors = card(page)
      .locator(".q-expansion-item")
      .filter({ hasText: "Manual Mode" });
    if (!(await colors.locator(".q-expansion-item__content").isVisible())) {
      await card(page).getByText("Colors", { exact: true }).click();
    }
    await expect(field(page, "player1flat")).toBeVisible();
  };
  const field = (page, key) =>
    card(page).locator(`input[data-theme-color="${key}"]`);
  const fieldBox = (page, key) =>
    field(page, key).locator(
      "xpath=ancestor::*[contains(concat(' ', @class, ' '), ' q-field ')][1]"
    );
  const stored = (page, key) =>
    page.evaluate((key) => window.app.$store.state.ui.theme.colors[key], key);

  let manual;
  test.beforeEach(async ({ page }) => {
    manual = await page.evaluate(
      () => window.app.$store.state.ui.themeManualMode
    );
    await setUI(page, "themeManualMode", true);
    await page.setViewportSize({ width: 1280, height: 900 });
  });
  test.afterEach(async ({ page }) => {
    await page.evaluate(async () => {
      if (!["local", "game"].includes(window.app.$route.name)) {
        await window.app.$router.replace("/").catch(() => {});
      }
    });
    await expect(page.locator(".q-dialog")).toHaveCount(0);
    await setUI(page, "themeManualMode", manual);
  });

  test("each player's piece colours read Flat, Wall, Capstone, Border, Capstone Border", async ({
    page,
  }) => {
    await openColors(page);
    for (const n of [1, 2]) {
      const keys = await card(page)
        .locator("input[data-theme-color]")
        .evaluateAll(
          (inputs, n) =>
            inputs
              .map((input) => input.dataset.themeColor)
              .filter((key) =>
                new RegExp(
                  `^player${n}(flat|wall|special|border|capborder)$`
                ).test(key)
              ),
          n
        );
      expect(keys).toEqual([
        `player${n}flat`,
        `player${n}wall`,
        `player${n}special`,
        `player${n}border`,
        `player${n}capborder`,
      ]);
      const labels = [];
      for (const key of keys) {
        labels.push(
          (
            await fieldBox(page, key).locator(".q-field__label").textContent()
          ).trim()
        );
      }
      expect(labels).toEqual([
        `Player ${n} Flat`,
        `Player ${n} Wall`,
        `Player ${n} Capstone`,
        `Player ${n} Border`,
        `Player ${n} Capstone Border`,
      ]);
    }
    // No field says Special
    await expect(card(page).getByText(/Special/)).toHaveCount(0);
  });

  test("Wall and Capstone are set apart, and the Wall follows again", async ({
    page,
  }) => {
    await openColors(page);
    const special = await stored(page, "player1special");
    const border = await stored(page, "player1border");
    // Following: the Capstone colour and the Border shown, linked
    await expect(field(page, "player1wall")).toHaveValue(special);
    await expect(field(page, "player1capborder")).toHaveValue(border);
    await expect(field(page, "player1wall")).toHaveAttribute(
      "data-follows",
      "player1special"
    );
    await expect(
      fieldBox(page, "player1wall").locator("[data-follow-color]")
    ).toHaveCount(0);
    // A new Capstone colour: the following Wall shows it
    await field(page, "player1special").fill("#445566");
    await expect.poll(() => stored(page, "player1special")).toBe("#445566");
    await expect(field(page, "player1wall")).toHaveValue("#445566");
    expect(await stored(page, "player1wall")).toBeUndefined();
    // Its own Wall: the Capstone colour stays
    await field(page, "player1wall").fill("#112233");
    await expect.poll(() => stored(page, "player1wall")).toBe("#112233");
    expect(await stored(page, "player1special")).toBe("#445566");
    await expect(field(page, "player1wall")).not.toHaveAttribute(
      "data-follows",
      /./
    );
    // And a new Capstone colour leaves the Wall
    await field(page, "player1special").fill("#778899");
    await expect.poll(() => stored(page, "player1special")).toBe("#778899");
    expect(await stored(page, "player1wall")).toBe("#112233");
    await expect(field(page, "player1wall")).toHaveValue("#112233");
    // The link button: following the Capstone colour again
    await fieldBox(page, "player1wall").locator("[data-follow-color]").click();
    await expect.poll(() => stored(page, "player1wall")).toBeUndefined();
    await expect(field(page, "player1wall")).toHaveValue("#778899");
    await expect(field(page, "player1wall")).toHaveAttribute(
      "data-follows",
      "player1special"
    );
    // The Capstone Border likewise
    await field(page, "player1capborder").fill("#00ff00");
    await expect.poll(() => stored(page, "player1capborder")).toBe("#00ff00");
    expect(await stored(page, "player1border")).toBe(border);
    await fieldBox(page, "player1capborder")
      .locator("[data-follow-color]")
      .click();
    await expect.poll(() => stored(page, "player1capborder")).toBeUndefined();
    await expect(field(page, "player1capborder")).toHaveValue(border);
  });
});
