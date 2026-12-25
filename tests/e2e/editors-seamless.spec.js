// @ts-check
// The theme editor (/theme) and the materials editor (/materials) are
// seamless dialogs: the board, the toolbar and the game's hotkeys work
// beside them as if no dialog were open. Keys go to the editor's own fields
// and sliders while they have focus, and Escape there closes it. The theme
// editor opens in the window's middle and is moved aside, the board in
// sight. Closed without saving with changes, each asks first.
const { test, expect, discard, goHome, loadPTN, reveal } = require("./helpers");
const { setUI } = require("./scene-helpers");

const PTN = '[Size "5"]\n\n1. a1 e5 2. c3 e4';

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
const lastPly = (page) =>
  store(page, "state.game.position.ply && state.game.position.ply.text");

const EDITORS = {
  theme: {
    title: "theme",
    route: "/theme",
    selector: ".theme-config .dialog-content",
    // A slider of its own, shown
    async slider(card) {
      return reveal(
        card
          .locator(".q-item")
          .filter({ hasText: "Piece Border Width" })
          .locator('[role="slider"]')
      );
    },
    // A field of its own
    field: (card) => card.getByLabel("Name"),
    // A control of its own, and whether Enter or Space has worked it
    // (the Contents' Board entry: Enter goes to the section)
    control: (card) => card.locator('[data-section-link="board"]'),
    worked: async (card) =>
      (await card
        .locator('[data-section-link="board"]')
        .getAttribute("aria-current")) === "location",
  },
  materials: {
    title: "materials",
    route: "/materials",
    selector: ".materials-config .dialog-content",
    async slider(card) {
      await card.locator('[data-material-part="all"]').click();
      await expect(card.locator("[data-material-editing]")).toHaveAttribute(
        "data-material-editing",
        "all"
      );
      return card
        .locator('[data-setting="material:roughness"]')
        .first()
        .locator('[role="slider"]');
    },
    field: (card) => card.locator('[data-material-part="all"]'),
    control: (card) => card.locator('[data-material-part="flat"]'),
    worked: async (card) =>
      (await card.locator('[data-material-editing="flat"]').count()) > 0,
  },
};

// (the board clear of the materials editor, in the middle, with the PTN
// panel open; the theme editor, wider, is moved aside with it shut: openAside)
const open = async (page, editor) => {
  await setUI(page, "showPTN", editor.title === "materials");
  await page.evaluate(async (route) => {
    await window.app.$router.push(route).catch(() => {});
  }, editor.route);
  const card = page.locator(editor.selector);
  await expect(card).toBeVisible();
  // (its opening transition over)
  await expect(page.locator('.q-dialog [class*="-enter-active"]')).toHaveCount(
    0
  );
  return card;
};

// Moved aside by its header, as far right as it goes
const moveAside = async (page, card) => {
  // (its opening scale settled)
  await expect
    .poll(async () => {
      const box = await card.boundingBox();
      return Math.round(box.x + box.width / 2);
    })
    .toBe(page.viewportSize().width / 2);
  const title = await card.locator("header .text-h6").boundingBox();
  const y = title.y + title.height / 2;
  await page.mouse.move(title.x + 5, y);
  await page.mouse.down();
  await page.mouse.move(page.viewportSize().width, y, { steps: 8 });
  await page.mouse.up();
};
// Opened, with the board's squares in reach
const openAside = async (page, editor) => {
  const card = await open(page, editor);
  if (editor.title === "theme") {
    await moveAside(page, card);
  }
  return card;
};

// What the tests change, put back after each: the page is shared
let saved;
test.beforeEach(async ({ page }) => {
  saved = await store(
    page,
    "JSON.parse(JSON.stringify({ themeID: state.ui.themeID, themes: state.ui.themes, materials: state.ui.board3DMaterials, board3D: state.ui.board3D, board25D: state.ui.board25D, showPTN: state.ui.showPTN, showText: state.ui.showText }))"
  );
  // (the window, and the theme editor neither maximized nor restored by
  // hand, as a spec before may have left them; the PTN panel as each
  // editor needs it: open)
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => {
    localStorage.removeItem("dialogMaximized:ThemeConfig");
    localStorage.removeItem("themeContentsHidden");
  });
  await setUI(page, "showText", false);
  await setUI(page, "themeID", "classic");
  await setUI(page, "board3D", false);
  await setUI(page, "board25D", false);
  await loadPTN(page, PTN);
});

test.afterEach(async ({ page }) => {
  // (an editor's unsaved changes discarded, if it asks)
  await goHome(page, { replace: true });
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  await page.evaluate(
    async ({
      themeID,
      themes,
      materials,
      board3D,
      board25D,
      showPTN,
      showText,
    }) => {
      const { dispatch } = window.app.$store;
      await dispatch("ui/SET_UI", ["showPTN", showPTN]);
      await dispatch("ui/SET_UI", ["showText", showText]);
      await dispatch("ui/SET_UI", ["board3D", board3D]);
      await dispatch("ui/SET_UI", ["board25D", board25D]);
      await dispatch("ui/SET_UI", ["boardTransform", [0, 0]]);
      await dispatch("ui/SET_UI", ["themes", themes]);
      await dispatch("ui/SET_UI", ["themeID", themeID]);
      await dispatch("ui/SET_UI", ["board3DMaterials", materials]);
    },
    saved
  );
  await page.setViewportSize({ width: 1280, height: 720 });
});

for (const editor of Object.values(EDITORS)) {
  test.describe(`the ${editor.title} editor`, () => {
    test("leaves the board playable", async ({ page }) => {
      const card = await openAside(page, editor);
      expect(await lastPly(page)).toBe("e4");
      // A square clear of the card: a click there plays on it
      await page.locator('.square[data-coord="e2"]').click({ timeout: 5000 });
      await expect.poll(() => lastPly(page)).toBe("e2");
      await expect(card).toBeVisible();
      expect(await path(page)).toBe(editor.route);
    });

    test("leaves the game's hotkeys working outside it", async ({ page }) => {
      const card = await open(page, editor);
      // Focus away from the editor, as after a click on the board
      await page.evaluate(() => document.activeElement.blur());
      const position = () =>
        store(
          page,
          "[state.game.position.ply.id, state.game.position.plyIsDone]"
        );
      const before = await position();
      await page.keyboard.press("ArrowLeft");
      await expect.poll(position).not.toEqual(before);
      // The board's own: a turn of the board
      await page.keyboard.press("]");
      await expect
        .poll(() => store(page, "state.ui.boardTransform"))
        .not.toEqual([0, 0]);
      await expect(card).toBeVisible();
    });

    test("gives the arrow keys to its slider", async ({ page }) => {
      const card = await open(page, editor);
      const slider = await editor.slider(card);
      const value = async () =>
        Number(await slider.getAttribute("aria-valuenow"));
      const start = await value();
      const position = await store(
        page,
        "[state.game.position.ply.id, state.game.position.plyIsDone]"
      );
      const track = slider.locator(".q-slider__track-container");
      await track.focus();
      await expect(track).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await expect.poll(value).toBeGreaterThan(start);
      expect(
        await store(
          page,
          "[state.game.position.ply.id, state.game.position.plyIsDone]"
        )
      ).toEqual(position);
    });

    test("gives Enter and Space to its own controls", async ({ page }) => {
      const card = await open(page, editor);
      const control = editor.control(card);
      await control.focus();
      await page.keyboard.press("Enter");
      await expect.poll(() => editor.worked(card)).toBe(true);
      if (editor.title === "theme") {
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
      }
      // (not the game's: Enter drops nothing, Space plays nothing)
      expect(await store(page, "state.game.selected.pieces.length")).toBe(0);
      expect(await lastPly(page)).toBe("e4");
    });

    test("closes on Escape from inside it", async ({ page }) => {
      const card = await openAside(page, editor);
      // A piece picked up on the board: Escape inside the editor closes
      // the editor, not the move
      await page.locator('.square[data-coord="e5"]').click({ timeout: 5000 });
      await expect
        .poll(() => store(page, "state.game.selected.pieces.length"))
        .toBe(1);
      await editor.field(card).focus();
      await page.keyboard.press("Escape");
      await expect(card).toHaveCount(0);
      await expect.poll(() => path(page)).toBe("/");
      expect(await store(page, "state.game.selected.pieces.length")).toBe(1);
      // With the editor open and focus outside it, Escape is the game's
      await open(page, editor);
      await page.evaluate(() => document.activeElement.blur());
      await page.keyboard.press("Escape");
      await expect
        .poll(() => store(page, "state.game.selected.pieces.length"))
        .toBe(0);
      await expect(page.locator(editor.selector)).toBeVisible();
    });

    test("closes the way it always does when another dialog opens", async ({
      page,
    }) => {
      await setUI(page, "themeID", "classic");
      await open(page, editor);
      const before = await store(page, "state.ui.theme.colors.player1flat");
      // An unsaved change to a built-in theme
      await page.evaluate(async (title) => {
        const vm = (function find(vm) {
          if (
            vm.$options.name ===
            (title === "theme" ? "ThemeConfig" : "MaterialsConfig")
          ) {
            return vm;
          }
          for (const child of vm.$children) {
            const found = find(child);
            if (found) return found;
          }
        })(window.app);
        if (title === "theme") {
          vm.theme.colors.player1flat = "#ff000080";
          vm.preview();
          vm.preview.flush();
        } else {
          vm.setColors({ player1flat: "#ff000080" });
          vm.sendTheme.flush();
        }
      }, editor.title);
      await expect
        .poll(() => store(page, "state.ui.theme.colors.player1flat"))
        .toBe("#ff000080");
      const going = page.evaluate(async () => {
        await window.app.$router.push("/help").catch(() => {});
      });
      // (its change to the theme unsaved: asked first)
      await discard(page);
      await going;
      await expect(page.locator(editor.selector)).toHaveCount(0);
      await expect(page.locator(".q-dialog")).toHaveCount(1);
      expect(await store(page, "state.ui.theme.colors.player1flat")).toBe(
        before
      );
    });

    test("stays open and working as the game changes", async ({ page }) => {
      const card = await openAside(page, editor);
      await loadPTN(page, '[Size "5"]\n\n1. b1 d5', { name: "Other Game" });
      await expect(card).toBeVisible();
      await page.locator('.square[data-coord="e2"]').click({ timeout: 5000 });
      await expect.poll(() => lastPly(page)).toBe("e2");
    });
  });
}

// (M4a) Focus on the materials editor's page itself, after a page turned
// by a pointer, is on no control: Enter and Space are the game's there.
// And a page turned by Back, with focus outside the editor, leaves focus
// where it was.
test.describe("the materials editor's pages", () => {
  // Whether the focused element was marked as owning the key, as the
  // game's listeners then see it (after the editor's own, on the window
  // as the key goes down)
  const ownedKey = (page, key) =>
    page.evaluate(
      (key) =>
        new Promise((resolve) => {
          const seen = () => {
            window.removeEventListener("keydown", seen, true);
            resolve(document.activeElement.hasAttribute("data-own-keys"));
          };
          window.addEventListener("keydown", seen, true);
          document.activeElement.dispatchEvent(
            new KeyboardEvent("keydown", { key, bubbles: true })
          );
          document.activeElement.dispatchEvent(
            new KeyboardEvent("keyup", { key, bubbles: true })
          );
        }),
      key
    );
  const inCard = (page) =>
    page.evaluate(() =>
      Boolean(document.activeElement.closest(".materials-config"))
    );

  test("Enter and Space on a page, not a control, are the game's", async ({
    page,
  }) => {
    const card = await open(page, EDITORS.materials);
    await card.locator('[data-material-part="flat"]').click();
    await expect(card.locator("[data-material-editing]")).toHaveAttribute(
      "data-material-editing",
      "flat"
    );
    // (focus on the page itself, as a tap leaves it)
    await expect.poll(() => inCard(page)).toBe(true);
    expect(
      await page.evaluate(() =>
        document.activeElement.matches(".material-part")
      )
    ).toBe(true);
    expect(await ownedKey(page, " ")).toBe(false);
    expect(await ownedKey(page, "Enter")).toBe(false);
    // While on a control of its own they are its
    await card.locator("[data-material-back]").focus();
    expect(await ownedKey(page, "Enter")).toBe(true);
  });

  test("Back with focus outside the editor leaves focus outside", async ({
    page,
  }) => {
    const card = await open(page, EDITORS.materials);
    await card.locator('[data-material-part="flat"]').click();
    await expect(card.locator("[data-material-editing]")).toHaveAttribute(
      "data-material-editing",
      "flat"
    );
    await page.evaluate(() => document.activeElement.blur());
    expect(await inCard(page)).toBe(false);
    await page.goBack();
    await expect(card.locator(".material-parts")).toBeVisible();
    await expect(
      page.locator(
        ".material-forward-leave-active, .material-back-enter-active"
      )
    ).toHaveCount(0);
    expect(await inCard(page)).toBe(false);
  });
});

// (M4b) Escape in a menu of the theme editor's (a colour picker) closes
// the menu, and is not the game's too
test("Escape in the theme editor's colour picker is the picker's alone", async ({
  page,
}) => {
  const card = await openAside(page, EDITORS.theme);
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

// The theme editor's own, as on dev (where it is the only seamless dialog)
const position = (page) =>
  store(page, "[state.game.position.ply.id, state.game.position.plyIsDone]");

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

test.describe("the theme editor, alone", () => {
  for (const [width, height] of [
    [1280, 720],
    [1920, 1080],
    // (narrower than 1200: the Contents behind their button, the card
    // the sections alone)
    [1024, 768],
  ]) {
    test(`opens in the middle, as tall as it can be, at ${width}x${height}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      const card = await open(page, EDITORS.theme);
      // In the window's middle, with Quasar's margin above and below: as
      // tall as it can be (once its opening scale has settled)
      await expect
        .poll(async () => {
          const box = await card.boundingBox();
          return [box.x + box.width / 2, box.y, box.height].map(Math.round);
        })
        .toEqual([width / 2, 24, height - 48]);
      // Moved aside, it leaves every square of the board in reach
      await moveAside(page, card);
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
    let card = await open(page, EDITORS.theme);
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
      card = await open(page, EDITORS.theme);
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
    const card = await open(page, EDITORS.theme);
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

  // The arrow keys on its colour picker's controls (drawn outside the
  // dialog) are the picker's, never the game's
  test("gives the arrow keys to its colour picker's slider and square", async ({
    page,
  }) => {
    const card = await open(page, EDITORS.theme);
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
      const card = await open(page, EDITORS.theme);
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
      const card = await open(page, EDITORS.theme);
      await close(page, card);
      await expect(card).toHaveCount(0);
      await expect.poll(() => path(page)).not.toBe("/theme");
      await expect(question(page)).toHaveCount(0);
    });
  }

  test("Save closes without asking", async ({ page }) => {
    const card = await open(page, EDITORS.theme);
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
