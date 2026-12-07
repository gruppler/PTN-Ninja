// @ts-check
// The theme editor (/theme) and the materials editor (/materials) are
// seamless dialogs: the board, the toolbar and the game's hotkeys work
// beside them as if no dialog were open. Keys go to the editor's own fields
// and sliders while they have focus, and Escape there closes it.
const { test, expect, loadPTN, reveal, showParts } = require("./helpers");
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
    // (the Contents' Style entry: Enter goes to the section)
    control: (card) => card.locator('[data-section-link="style"]'),
    worked: async (card) =>
      (await card
        .locator('[data-section-link="style"]')
        .getAttribute("aria-current")) === "location",
  },
  materials: {
    title: "materials",
    route: "/materials",
    selector: ".materials-config .dialog-content",
    async slider(card) {
      await showParts(card);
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
    // (task 53: in one column the parts are in the Contents, opened for
    // the control, and no field of its own while closed: its set's toggle)
    field: (card) => card.locator('[data-material-target="mine"]'),
    async control(card) {
      await showParts(card);
      return card.locator('[data-material-part="flat"]');
    },
    worked: async (card) =>
      (await card.locator('[data-material-editing="flat"]').count()) > 0,
  },
};

const open = async (page, editor) => {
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

// What the tests change, put back after each: the page is shared
let saved;
test.beforeEach(async ({ page }) => {
  saved = await store(
    page,
    "JSON.parse(JSON.stringify({ themeID: state.ui.themeID, themes: state.ui.themes, materials: state.ui.board3DMaterials, board3D: state.ui.board3D, board25D: state.ui.board25D }))"
  );
  await setUI(page, "board3D", false);
  await setUI(page, "board25D", false);
  await loadPTN(page, PTN);
});

test.afterEach(async ({ page }) => {
  await page.evaluate(async () => {
    if (!["local", "game"].includes(window.app.$route.name)) {
      await window.app.$router.replace("/").catch(() => {});
    }
  });
  await expect(page.locator(".q-dialog")).toHaveCount(0);
  await page.evaluate(
    async ({ themeID, themes, materials, board3D, board25D }) => {
      const { dispatch } = window.app.$store;
      await dispatch("ui/SET_UI", ["board3D", board3D]);
      await dispatch("ui/SET_UI", ["board25D", board25D]);
      await dispatch("ui/SET_UI", ["boardTransform", [0, 0]]);
      await dispatch("ui/SET_UI", ["themes", themes]);
      await dispatch("ui/SET_UI", ["themeID", themeID]);
      await dispatch("ui/SET_UI", ["board3DMaterials", materials]);
    },
    saved
  );
});

for (const editor of Object.values(EDITORS)) {
  test.describe(`the ${editor.title} editor`, () => {
    test("leaves the board playable", async ({ page }) => {
      const card = await open(page, editor);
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
      const control = await editor.control(card);
      await control.focus();
      await page.keyboard.press("Enter");
      await expect.poll(() => editor.worked(card)).toBe(true);
      if (editor.title === "theme") {
        // Space on a toggle of its own: Checker, under Style
        const toggle = card
          .locator(".q-item")
          .filter({ hasText: "Checker" })
          .locator('[role="switch"]');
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
      const card = await open(page, editor);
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
      await page.evaluate(async () => {
        await window.app.$router.push("/help").catch(() => {});
      });
      await expect(page.locator(editor.selector)).toHaveCount(0);
      await expect(page.locator(".q-dialog")).toHaveCount(1);
      expect(await store(page, "state.ui.theme.colors.player1flat")).toBe(
        before
      );
    });

    test("stays open and working as the game changes", async ({ page }) => {
      const card = await open(page, editor);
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
    await showParts(card);
    await card.locator('[data-material-part="flat"]').click();
    await expect(card.locator("[data-material-editing]")).toHaveAttribute(
      "data-material-editing",
      "flat"
    );
    // (focus on the page itself; task 53: a part chosen in the Contents
    // leaves it on their button, so it is put there)
    await card.locator(".material-part").focus();
    await expect.poll(() => inCard(page)).toBe(true);
    expect(
      await page.evaluate(() =>
        document.activeElement.matches(".material-part")
      )
    ).toBe(true);
    expect(await ownedKey(page, " ")).toBe(false);
    expect(await ownedKey(page, "Enter")).toBe(false);
    // While on a control of its own they are its (task 53: the Contents
    // button, where the back arrow was)
    await card.locator("header .contents-btn").focus();
    expect(await ownedKey(page, "Enter")).toBe(true);
  });

  // (task 53: a part is no page of its own, and Back closes the editor;
  // the page changed from outside it, by its address, instead)
  test("a page change with focus outside the editor leaves focus outside", async ({
    page,
  }) => {
    const card = await open(page, EDITORS.materials);
    await showParts(card);
    await card.locator('[data-material-part="flat"]').click();
    await expect(card.locator("[data-material-editing]")).toHaveAttribute(
      "data-material-editing",
      "flat"
    );
    // (the Contents closed, focus back on their button)
    await expect(card.locator("header .contents-btn")).toBeFocused();
    await page.evaluate(() => document.activeElement.blur());
    expect(await inCard(page)).toBe(false);
    await page.evaluate(async () => {
      await window.app.$router.replace("/materials/cap").catch(() => {});
    });
    await expect(card.locator("[data-material-editing]")).toHaveAttribute(
      "data-material-editing",
      "cap"
    );
    await expect(page.locator(".material-fade-enter-active")).toHaveCount(0);
    expect(await inCard(page)).toBe(false);
  });
});

// (M4b) Escape in a menu of the theme editor's (a colour picker) closes
// the menu, and is not the game's too
test("Escape in the theme editor's colour picker is the picker's alone", async ({
  page,
}) => {
  const card = await open(page, EDITORS.theme);
  await page.locator('.square[data-coord="e5"]').click({ timeout: 5000 });
  await expect
    .poll(() => store(page, "state.game.selected.pieces.length"))
    .toBe(1);
  const colorButton = card.locator(".q-field .q-btn").first();
  await reveal(colorButton);
  await colorButton.click();
  await expect(page.locator(".q-menu")).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => Boolean(document.activeElement.closest(".q-menu")))
    )
    .toBe(true);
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
