// @ts-check
// The theme editor (/theme) is a seamless dialog: the board, the toolbar and
// the game's hotkeys work beside it as if no dialog were open. Keys go to
// the editor's own fields and sliders while they have focus, and Escape
// there closes it. It opens against the window's right edge, the board
// beside it in sight. Closed without saving with changes, it asks first.
const { test, expect, loadPTN, reveal } = require("./helpers");

const PTN = '[Size "5"]\n\n1. a1 e5 2. c3 e4';
const SELECTOR = ".theme-config .dialog-content";

const path = (page) => page.evaluate(() => window.app.$route.path);
const store = (page, expression) =>
  page.evaluate(
    (expression) =>
      // eslint-disable-next-line no-new-func
      new Function("state", "getters", `return (${expression});`)(
        window.app.$store.state,
        window.app.$store.getters
      ),
    expression
  );
const setUI = (page, key, value) =>
  page.evaluate(
    ([key, value]) => window.app.$store.dispatch("ui/SET_UI", [key, value]),
    [key, value]
  );
const lastPly = (page) =>
  store(page, "state.game.position.ply && state.game.position.ply.text");
const position = (page) =>
  store(page, "[state.game.position.ply.id, state.game.position.plyIsDone]");

const open = async (page) => {
  await page.evaluate(async () => {
    await window.app.$router.push("/theme").catch(() => {});
  });
  const card = page.locator(SELECTOR);
  await expect(card).toBeVisible();
  // (its opening transition over)
  await expect(page.locator('.q-dialog [class*="-enter-active"]')).toHaveCount(
    0
  );
  return card;
};

// The board's squares no card covers, by their centres
const reachable = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".board-container .square[data-coord]")]
      .filter((square) => {
        const rect = square.getBoundingClientRect();
        const hit = document.elementFromPoint(
          rect.left + rect.width / 2,
          rect.top + rect.height / 2
        );
        return hit && !hit.closest(".q-dialog");
      })
      .map((square) => square.dataset.coord)
      .sort()
  );

// The confirmation asked before unsaved changes go
const question = (page) => page.locator(".q-dialog-plugin");
const answer = async (page, ok) => {
  await expect(question(page)).toContainText(
    "Discard your changes to the theme?"
  );
  await question(page)
    .getByRole("button", { name: ok ? "Discard" : "Cancel" })
    .click();
  await expect(question(page)).toHaveCount(0);
};

// What the tests change, put back after each: the page is shared
let saved;
test.beforeEach(async ({ page }) => {
  saved = await store(
    page,
    "JSON.parse(JSON.stringify({ themeID: state.ui.themeID, themes: state.ui.themes, showPTN: state.ui.showPTN, showText: state.ui.showText }))"
  );
  // (the window, and the editor neither maximized nor restored by hand, as
  // a spec before may have left them)
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => {
    localStorage.removeItem("dialogMaximized:ThemeConfig");
    localStorage.removeItem("themeContentsHidden");
  });
  await setUI(page, "showPTN", false);
  await setUI(page, "showText", false);
  await setUI(page, "themeID", "classic");
  await loadPTN(page, PTN);
});

test.afterEach(async ({ page }) => {
  // (a question left open answered, the editor closed)
  if (await question(page).count()) {
    await question(page).getByRole("button", { name: "Discard" }).click();
  }
  await page.evaluate(async () => {
    const vm = (function find(vm) {
      if (vm.$options.name === "ThemeConfig") {
        return vm;
      }
      for (const child of vm.$children) {
        const found = find(child);
        if (found) return found;
      }
    })(window.app);
    if (vm) {
      vm.leaving = true;
    }
    if (!["local", "game"].includes(window.app.$route.name)) {
      await window.app.$router.replace("/").catch(() => {});
    }
  });
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  await page.evaluate(async ({ themeID, themes, showPTN, showText }) => {
    const { dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", ["boardTransform", [0, 0]]);
    await dispatch("ui/SET_UI", ["themes", themes]);
    await dispatch("ui/SET_UI", ["themeID", themeID]);
    await dispatch("ui/SET_UI", ["showPTN", showPTN]);
    await dispatch("ui/SET_UI", ["showText", showText]);
  }, saved);
  await page.setViewportSize({ width: 1280, height: 720 });
});

test.describe("the theme editor", () => {
  test("leaves the board playable", async ({ page }) => {
    const card = await open(page);
    expect(await lastPly(page)).toBe("e4");
    await expect(page.locator(".q-dialog__backdrop")).toHaveCount(0);
    // A square beside the card: a click there plays on it
    await page.locator('.square[data-coord="e2"]').click({ timeout: 5000 });
    await expect.poll(() => lastPly(page)).toBe("e2");
    await expect(card).toBeVisible();
    expect(await path(page)).toBe("/theme");
  });

  for (const [width, height] of [
    [1280, 720],
    [1920, 1080],
    // (narrower than 1200: the Contents behind their button, the card
    // the sections alone)
    [1024, 768],
  ]) {
    test(`opens against the right edge, the board in sight, at ${width}x${height}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      const card = await open(page);
      // Quasar's margin on the right, top and bottom: as tall as it can be
      // (once its opening scale has settled)
      await expect
        .poll(async () => {
          const box = await card.boundingBox();
          return [box.x + box.width, box.y, box.height].map(Math.round);
        })
        .toEqual([width - 24, 24, height - 48]);
      // Every square of the board beside it
      const squares = await page
        .locator(".board-container .square[data-coord]")
        .count();
      expect(squares).toBe(25);
      expect(await reachable(page)).toHaveLength(squares);
      // Its sections scroll inside it
      const scroller = card.locator(".theme-config-layout .scroll").first();
      expect(
        await scroller.evaluate((el) => el.scrollHeight > el.clientHeight)
      ).toBe(true);
    });
  }

  // Maximized, the Contents dock beside the sections wherever the sections
  // beside them are still as wide as in the card; narrower, they're behind
  // their button
  test("maximized, docks its Contents where the sections keep the card's width", async ({
    page,
  }) => {
    const sections = (card) =>
      card
        .locator(".theme-config-list")
        .evaluate((el) => el.getBoundingClientRect().width);
    const isDocked = async (card) =>
      (await card.locator(".contents-drawer").count()) > 0 &&
      (await card.locator(".contents-drawer--overlay").count()) === 0;
    const maximize = async (card) => {
      await card.locator(".dialog-maximize").click();
      await expect(page.locator(".q-dialog__inner--maximized")).toHaveCount(1);
    };

    // The card, beside the board: its sections' width
    let card = await open(page);
    const cardWidth = await sections(card);
    expect(await isDocked(card)).toBe(true);

    for (const [width, height, docked] of [
      [1024, 768, true],
      [540, 800, true],
      [480, 800, false],
    ]) {
      await page.evaluate(async () => {
        localStorage.removeItem("dialogMaximized:ThemeConfig");
        await window.app.$router.replace("/").catch(() => {});
      });
      await expect(page.locator(".q-dialog")).toHaveCount(0);
      await page.setViewportSize({ width, height });
      card = await open(page);
      // In the card, narrower than 1200, they're behind their button
      if (width >= 600) {
        expect(await isDocked(card)).toBe(false);
      }
      await maximize(card);
      await expect
        .poll(() => isDocked(card), `${width}x${height}`)
        .toBe(docked);
      if (docked) {
        expect(await sections(card)).toBeGreaterThanOrEqual(cardWidth);
      }
    }
  });

  test("moves by its header", async ({ page }) => {
    const card = await open(page);
    const before = await card.boundingBox();
    const title = await card
      .locator("header .q-item__label")
      .first()
      .boundingBox();
    const x = title.x + 10;
    const y = title.y + title.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 200, y, { steps: 8 });
    await page.mouse.up();
    const after = await card.boundingBox();
    expect(after.x).toBeCloseTo(before.x - 200, 0);
    await expect(card).toBeVisible();
  });

  test("leaves the game's hotkeys working outside it", async ({ page }) => {
    const card = await open(page);
    // Focus away from the editor, as after a click on the board
    await page.evaluate(() => document.activeElement.blur());
    const before = await position(page);
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => position(page)).not.toEqual(before);
    // The board's own: a turn of the board
    await page.keyboard.press("]");
    await expect
      .poll(() => store(page, "state.ui.boardTransform"))
      .not.toEqual([0, 0]);
    await expect(card).toBeVisible();
  });

  test("gives the arrow keys to its slider", async ({ page }) => {
    const card = await open(page);
    const slider = await reveal(
      card
        .locator(".q-item")
        .filter({ hasText: "Stone Border Width" })
        .locator('[role="slider"]')
    );
    const value = async () =>
      Number(await slider.getAttribute("aria-valuenow"));
    const start = await value();
    const before = await position(page);
    const track = slider.locator(".q-slider__track-container");
    await track.focus();
    await expect(track).toBeFocused();
    await page.keyboard.press(start < 4 ? "ArrowRight" : "ArrowLeft");
    await expect.poll(value).not.toBe(start);
    expect(await position(page)).toEqual(before);
  });

  test("gives Enter and Space to its own controls", async ({ page }) => {
    const card = await open(page);
    // The Contents' Board entry: Enter goes to the section
    const link = card.locator('[data-section-link="board"]');
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(link).toHaveAttribute("aria-current", "location");
    // Space on a toggle of its own: Checker, under Board
    const toggle = card
      .locator(".q-item")
      .filter({ hasText: "Checker" })
      .locator('[role="switch"]');
    await reveal(toggle);
    const checked = await toggle.getAttribute("aria-checked");
    await toggle.focus();
    await page.keyboard.press(" ");
    await expect(toggle).not.toHaveAttribute("aria-checked", checked);
    // (not the game's: Enter drops nothing, Space plays nothing)
    expect(await store(page, "state.game.selected.pieces.length")).toBe(0);
    expect(await lastPly(page)).toBe("e4");
    // (the change taken back without asking, for the next test)
    await page.evaluate(() => {
      const vm = (function find(vm) {
        if (vm.$options.name === "ThemeConfig") return vm;
        for (const child of vm.$children) {
          const found = find(child);
          if (found) return found;
        }
      })(window.app);
      vm.leaving = true;
    });
  });

  test("closes on Escape from inside it", async ({ page }) => {
    const card = await open(page);
    // A piece picked up on the board: Escape inside the editor closes the
    // editor, not the move
    await page.locator('.square[data-coord="e5"]').click({ timeout: 5000 });
    await expect
      .poll(() => store(page, "state.game.selected.pieces.length"))
      .toBe(1);
    await card.getByLabel("Name").focus();
    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
    await expect(question(page)).toHaveCount(0);
    await expect.poll(() => path(page)).toBe("/");
    expect(await store(page, "state.game.selected.pieces.length")).toBe(1);
    // With the editor open and focus outside it, Escape is the game's
    await open(page);
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press("Escape");
    await expect
      .poll(() => store(page, "state.game.selected.pieces.length"))
      .toBe(0);
    await expect(page.locator(SELECTOR)).toBeVisible();
  });

  test("stays open and working as the game changes", async ({ page }) => {
    const card = await open(page);
    await loadPTN(page, '[Size "5"]\n\n1. b1 d5', { name: "Other Game" });
    await expect(card).toBeVisible();
    await page.locator('.square[data-coord="e2"]').click({ timeout: 5000 });
    await expect.poll(() => lastPly(page)).toBe("e2");
  });

  // Escape in a menu of its own (a colour picker) closes the menu, and is
  // not the game's too
  test("Escape in its colour picker is the picker's alone", async ({
    page,
  }) => {
    const card = await open(page);
    await page.locator('.square[data-coord="e5"]').click({ timeout: 5000 });
    await expect
      .poll(() => store(page, "state.game.selected.pieces.length"))
      .toBe(1);
    const colorButton = await reveal(
      card.locator('[data-section="colors"] .q-field .q-btn').first()
    );
    await colorButton.click();
    // (as soon as it's shown: wherever focus is, Escape is the picker's)
    await expect(page.locator(".oklch-picker")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".q-menu")).toHaveCount(0);
    await expect(card).toBeVisible();
    expect(await store(page, "state.game.selected.pieces.length")).toBe(1);
    // (put down: Escape with focus outside the editor is the game's)
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press("Escape");
    await expect
      .poll(() => store(page, "state.game.selected.pieces.length"))
      .toBe(0);
  });

  // The arrow keys on its colour picker's controls (drawn outside the
  // dialog) are the picker's, never the game's
  test("gives the arrow keys to its colour picker's slider and square", async ({
    page,
  }) => {
    const card = await open(page);
    const colorButton = await reveal(
      card.locator('[data-section="colors"] .q-field .q-btn').first()
    );
    await colorButton.click();
    const picker = page.locator(".oklch-picker");
    await expect(picker).toBeVisible();
    const before = await position(page);

    // The hue slider
    const hue = picker
      .locator('.oklch-hue[role="slider"], .oklch-hue [role="slider"]')
      .first();
    const hueValue = async () =>
      Number(await hue.getAttribute("aria-valuenow"));
    const startHue = await hueValue();
    const hueTrack = hue.locator(".q-slider__track-container");
    await hueTrack.focus();
    await expect(hueTrack).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect.poll(hueValue).not.toBe(startHue);
    expect(await position(page)).toEqual(before);

    // The lightness and chroma square
    const primary = () => store(page, "state.ui.theme.colors.primary");
    const startColor = await primary();
    const plane = picker.locator(".oklch-plane");
    await plane.focus();
    await expect(plane).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect.poll(primary).not.toBe(startColor);
    expect(await position(page)).toEqual(before);
    await page.keyboard.press("Escape");
    await expect(picker).toHaveCount(0);
  });
});

// Every way of closing it without saving asks first while there are
// changes: OK puts the theme back and closes it, Cancel keeps the editor
// open with its changes, on /theme. Save, or nothing changed, never asks.
test.describe("the theme editor's unsaved changes", () => {
  const RED = "#ff0000";
  const primary = (page) => store(page, "state.ui.theme.colors.primary");
  const edit = async (page, card) => {
    const field = await reveal(card.locator('input[data-color="primary"]'));
    await field.fill(RED);
    await expect.poll(() => primary(page)).toBe(RED);
  };

  const WAYS = {
    Escape: async (page, card) => {
      await card.getByLabel("Name").focus();
      await page.keyboard.press("Escape");
    },
    "the header's Close": async (page, card) => {
      await card
        .locator("header .q-btn")
        .filter({ has: page.locator("i.mdi-close") })
        .click();
    },
    Cancel: async (page, card) => {
      await card.getByRole("button", { name: "Cancel" }).click();
    },
    "Shift+T": async (page) => {
      await page.evaluate(() => document.activeElement.blur());
      await page.keyboard.press("Shift+T");
    },
    Back: async (page) => {
      await page.goBack();
    },
    // (not waited for: it waits on the question)
    "another dialog": async (page) => {
      await page.evaluate(() => {
        window.app.$router.push("/help").catch(() => {});
      });
    },
  };

  for (const [way, close] of Object.entries(WAYS)) {
    test(`${way} asks first; Cancel keeps them, OK discards them`, async ({
      page,
    }) => {
      const original = await primary(page);
      expect(original).not.toBe(RED);
      const theme = () =>
        store(page, "JSON.parse(JSON.stringify(state.ui.theme))");
      const originalTheme = await theme();
      const card = await open(page);
      await edit(page, card);

      // Declined: the editor open, its changes kept, on /theme
      await close(page, card);
      await answer(page, false);
      await expect(card).toBeVisible();
      expect(await path(page)).toBe("/theme");
      expect(await primary(page)).toBe(RED);
      await expect(card.locator('input[data-color="primary"]')).toHaveValue(
        RED
      );

      // Confirmed: the theme as it was, the editor gone
      await close(page, card);
      await answer(page, true);
      await expect(card).toHaveCount(0);
      await expect.poll(() => path(page)).not.toBe("/theme");
      expect(await theme()).toEqual(originalTheme);
      if (way === "another dialog") {
        await expect(page.locator(".q-dialog")).toHaveCount(1);
      }
    });

    test(`${way} with nothing changed closes without asking`, async ({
      page,
    }) => {
      const card = await open(page);
      await close(page, card);
      await expect(card).toHaveCount(0);
      await expect.poll(() => path(page)).not.toBe("/theme");
      await expect(question(page)).toHaveCount(0);
    });
  }

  test("Save closes without asking", async ({ page }) => {
    const card = await open(page);
    await edit(page, card);
    await card.getByLabel("Name").fill("Seamless Test");
    await card.getByRole("button", { name: "Save" }).click();
    await expect(card).toHaveCount(0);
    await expect(question(page)).toHaveCount(0);
    await expect.poll(() => path(page)).toBe("/");
    expect(await primary(page)).toBe(RED);
    expect(await store(page, "state.ui.themeID")).toBe("seamless-test");
  });
});
