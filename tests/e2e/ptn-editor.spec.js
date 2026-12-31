// @ts-check
const { devices } = require("@playwright/test");
const { test, expect, openApp, loadPTN } = require("./helpers");

const gamePTN = (page) => page.evaluate(() => window.app.$game.ptn);
const openEditor = async (page) => {
  await page.evaluate(async () => {
    const router = window.app.$router;
    // The page is shared: an editor a test left open would be kept as it is
    if (router.currentRoute.name === "edit") {
      await router.push({ name: "localGame" });
    }
    await router.push({ name: "edit" });
  });
  await page.locator(".ptn-editor .cm-content").waitFor();
};
// Record what the dialog hands to the game on saving; the page is shared, so
// stop() must be called when the test is done
const captureSaves = async (page) => {
  await page.evaluate(() => {
    window.captured = [];
    window.stopCapture = window.app.$store.subscribeAction((action) => {
      if (action.type === "game/SET_CURRENT_PTN") {
        window.captured.push(action.payload);
      }
    });
  });
  return {
    saved: () => page.evaluate(() => window.captured),
    stop: () => page.evaluate(() => window.stopCapture()),
  };
};
// CodeMirror reports exceptions from view updates with console.error
const consoleErrors = (page) => {
  const errors = [];
  const onMessage = (message) => {
    // The opening explorer fetches from a host that refuses localhost
    if (
      message.type() === "error" &&
      !/takexplorer|Opening database/.test(
        message.text() + message.location().url
      )
    )
      errors.push(message.text());
  };
  page.on("console", onMessage);
  return { errors, stop: () => page.off("console", onMessage) };
};
const editorText = (page) =>
  page.evaluate(
    () => document.querySelector(".ptn-editor .cm-content").innerText
  );

test("the editor colours PTN", async ({ page }) => {
  // The game drops what it can't read, so the unreadable part is typed
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5\n2. Cc3 d4');
  await openEditor(page);
  await page.locator(".ptn-editor .cm-content").click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type('[Size "5"]\n\n1. a1 e5\n2. Cc3 xyz\n3. 2c3+ d4');

  await expect(page.locator(".ptn-editor .ptn-ply2").first()).toHaveText("a1");
  await expect(page.locator(".ptn-editor .ptn-ply1").first()).toHaveText("e5");
  await expect(page.locator(".ptn-editor .ptn-special")).toHaveText("C");
  await expect(page.locator(".ptn-editor .ptn-invalid")).toHaveText("xyz");

  // A ply is one element around all of its tokens, first token included
  await expect(page.locator(".ptn-editor .ptn-ply1 > .ptn-special")).toHaveText(
    "C"
  );
  await expect(
    page.locator(".ptn-editor .ptn-ply1:has(> .ptn-special)")
  ).toHaveText("Cc3");
  await expect(page.locator(".ptn-editor .ptn-ply1 > .ptn-count")).toHaveText(
    "2"
  );
  await expect(
    page.locator(".ptn-editor .ptn-ply1:has(> .ptn-count)")
  ).toHaveText("2c3+");
  await expect(page.locator(".error-message")).toHaveText(/\S/);
});

test("a ply stays one element as it is added to", async ({ page }) => {
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5\n2. c3 a2');
  await openEditor(page);
  await page.locator(".ptn-editor .cm-content").click();
  // Type `text` this many characters before the end
  const typeAt = async (fromEnd, text) => {
    await page.keyboard.press("Control+End");
    for (let i = 0; i < fromEnd; i++) await page.keyboard.press("ArrowLeft");
    await page.keyboard.type(text);
  };
  const plies = page.locator(".ptn-editor .ptn-ply");
  await expect(plies).toHaveText(["a1", "e5", "c3", "a2"]);

  await typeAt(2, "S");
  await expect(plies).toHaveText(["a1", "e5", "c3", "Sa2"]);
  await page.keyboard.press("Backspace");
  await expect(plies).toHaveText(["a1", "e5", "c3", "a2"]);
  await typeAt(0, "+");
  await expect(plies).toHaveText(["a1", "e5", "c3", "a2+"]);
  await page.keyboard.type("1!");
  await expect(plies).toHaveText(["a1", "e5", "c3", "a2+1!"]);
  await typeAt(5, "3");
  await expect(plies).toHaveText(["a1", "e5", "c3", "3a2+1!"]);

  // With more lines after the ply, which are kept as they are drawn
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText("5. -- a2\n6. Sb5 a3-\n7. 3b2+111*");
  await expect(plies).toHaveText(["a2", "Sb5", "a3-", "3b2+111*"]);
  await typeAt(25, "S");
  await expect(plies).toHaveText(["Sa2", "Sb5", "a3-", "3b2+111*"]);
  // Every ply is around its tokens, not inside one
  await expect(page.locator(".ptn-editor .ptn-square .ptn-ply")).toHaveCount(0);
});

test("typing in the editor doesn't reach the game's shortcuts", async ({
  page,
}) => {
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5\n2. c3 d4');
  await openEditor(page);
  const before = await editorText(page);

  await page.locator(".ptn-editor .cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Delete");

  expect(await gamePTN(page)).toContain("d4");
  expect(await editorText(page)).not.toBe(before);
});

test("saving writes what was typed", async ({ page }) => {
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5\n2. c3 d4');
  await openEditor(page);

  await page.locator(".ptn-editor .cm-content").click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("1. a1 e5\n2. b2");
  await page.getByRole("button", { name: "Save" }).click();

  await expect.poll(() => gamePTN(page)).toContain("2. b2");
  expect(await gamePTN(page)).not.toContain("c3");
});

test("pasted Windows line ends are saved as plain ones", async ({ page }) => {
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5\n2. c3 d4');
  await openEditor(page);

  // What the dialog hands to the game, before the game writes it its own way
  const capture = await captureSaves(page);
  await page.locator(".ptn-editor .cm-content").click();
  await page.keyboard.press("Control+a");
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "1. a1 e5\r\n2. b2 c3");
    document.querySelector(".ptn-editor .cm-content").dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      })
    );
  });
  await page.getByRole("button", { name: "Save" }).click();

  await expect.poll(() => gamePTN(page)).toContain("2. b2 c3");
  const saved = await capture.saved();
  await capture.stop();
  expect(saved).toHaveLength(1);
  expect(saved[0]).toContain("2. b2 c3");
  // (the hidden header tags come from the game, which writes its own \r\n)
  expect(saved[0].slice(saved[0].indexOf("1. a1"))).not.toContain("\r");
});

test("the editor's script loads only when it opens", async ({ browser }) => {
  // A page of its own: the shared one may have opened the editor already
  const page = await (await browser.newContext()).newPage();
  await openApp(page);
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5');
  const scripts = () =>
    page.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .map((entry) => entry.name)
        .filter((name) => name.includes("ptn-editor"))
    );

  expect(await scripts()).toEqual([]);
  expect(await page.locator(".cm-editor").count()).toBe(0);

  await openEditor(page);
  await expect(page.locator(".cm-editor")).toHaveCount(1);
  expect((await scripts()).length).toBeGreaterThan(0);
});

const notesGame =
  '[Size "5"]\n\n1. a1 {+0.4 pv> e5 c3} e5 {* mine}\n2. c3 {draw: c3=#8bc34a} d4';
const count = (text, part) => text.split(part).length - 1;

test("analysis notes are hidden, a person's are not", async ({ page }) => {
  await loadPTN(page, notesGame);
  await openEditor(page);

  const text = await editorText(page);
  expect(count(text, "{…}")).toBe(2);
  expect(text).toContain("* mine");
  expect(text).not.toContain("pv>");
});

test("hidden notes are saved", async ({ page }) => {
  await loadPTN(page, notesGame);
  await openEditor(page);

  await page.locator(".ptn-editor .cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" ");
  // The notes are hidden at the moment of saving
  expect(count(await editorText(page), "{…}")).toBe(2);
  await page.getByRole("button", { name: "Save" }).click();

  await expect.poll(() => gamePTN(page)).toContain("{+0.4 pv> e5 c3}");
  expect(await gamePTN(page)).toContain("{draw: c3=#8bc34a}");
  expect(await gamePTN(page)).toContain("2. c3");
});

test("a note opens while the cursor is in it", async ({ page }) => {
  await loadPTN(page, notesGame);
  await openEditor(page);

  await page.locator(".ptn-editor .ptn-fold").first().click();
  let text = await editorText(page);
  expect(text).toContain("pv>");
  expect(count(text, "{…}")).toBe(1);

  await page.keyboard.press("Control+End");
  text = await editorText(page);
  expect(text).not.toContain("pv>");
  expect(count(text, "{…}")).toBe(2);
});

test("the menu shows and hides them", async ({ page }) => {
  await loadPTN(page, notesGame);
  await openEditor(page);

  await page.locator(".q-card__actions .q-btn").first().click();
  await page.getByText("Show Analysis Notes").click();
  await expect(page.locator(".ptn-editor .ptn-fold")).toHaveCount(0);
  expect(await editorText(page)).toContain("pv>");

  await page.locator(".q-card__actions .q-btn").first().click();
  await page.getByText("Hide Analysis Notes").click();
  await expect(page.locator(".ptn-editor .ptn-fold")).toHaveCount(2);
});

test("replacing everything over hidden notes", async ({ page }) => {
  const logged = consoleErrors(page);
  await loadPTN(page, notesGame);
  await openEditor(page);

  await page.locator(".ptn-editor .cm-content").click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("1. a1");

  expect((await editorText(page)).trim()).toBe("1. a1");
  logged.stop();
  expect(logged.errors).toEqual([]);
});

test("deleting a selection that spans a hidden note", async ({ page }) => {
  const logged = consoleErrors(page);
  await loadPTN(page, notesGame);
  await openEditor(page);
  const capture = await captureSaves(page);

  // (the header tags are hidden) Select all of move 2's line. A selection
  // that overlaps a note opens it, so the whole note is deleted with its
  // line; move 1's notes stay hidden.
  await page.locator(".ptn-editor .cm-content").click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await page.keyboard.press("Delete");

  const lines = await page.evaluate(() =>
    [...document.querySelectorAll(".ptn-editor .cm-line")].map(
      (line) => line.innerText
    )
  );
  expect(lines[0]).toContain("{…}");
  expect(lines[1].trim()).toBe("");
  logged.stop();
  expect(logged.errors).toEqual([]);
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => (await capture.saved()).length).toBe(1);
  const [saved] = await capture.saved();
  await capture.stop();
  expect(saved).not.toContain("draw");
  // Nothing hidden elsewhere is dropped
  expect(saved).toContain("{+0.4 pv> e5 c3}");
  expect(saved).toContain("{* mine}");
});

test("deleting at the edge of a hidden note", async ({ page }) => {
  const logged = consoleErrors(page);
  await loadPTN(page, notesGame);
  await openEditor(page);

  // Just after the last line's note: Backspace takes only the `}`, and the
  // other note stays hidden
  await page.locator(".ptn-editor .cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  expect(count(await editorText(page), "{…}")).toBe(2);
  await page.keyboard.press("Backspace");
  let text = await editorText(page);
  expect(text).toContain("c3=#8bc34a");
  expect(text).not.toContain("c3=#8bc34a}");
  expect(text).toContain("{…}");

  // Just before the same note's `{`: Delete takes only the `{`
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Home");
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Delete");
  text = await editorText(page);
  expect(text).not.toContain("{draw");
  expect(text).toContain("draw: c3=#8bc34a");
  logged.stop();
  expect(logged.errors).toEqual([]);
});

const fontSize = (page) =>
  page.evaluate(
    () => getComputedStyle(document.querySelector(".ptn-editor")).fontSize
  );
const setFontSize = (page, size) =>
  page.evaluate(
    (size) => window.app.$store.dispatch("ui/SET_UI", ["editFontSize", size]),
    size
  );
const button = (page, name) => page.locator(`[data-test="${name}"]`);

test("undo and redo", async ({ page }) => {
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5\n2. c3 d4');
  await openEditor(page);
  const loaded = await editorText(page);
  await expect(button(page, "undo")).toBeDisabled();
  await expect(button(page, "redo")).toBeDisabled();

  await page.locator(".ptn-editor .cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("x");
  await expect(button(page, "undo")).toBeEnabled();
  await button(page, "undo").click();
  await expect.poll(() => editorText(page)).toBe(loaded);
  await expect(button(page, "redo")).toBeEnabled();
  await button(page, "redo").click();
  await expect.poll(() => editorText(page)).toBe(loaded + "x");
});

test("reset can be undone", async ({ page }) => {
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5\n2. c3 d4');
  await openEditor(page);
  const loaded = await editorText(page);
  // Reset on unchanged text isn't an undo step
  await button(page, "menu").click();
  await page.getByText("Reset", { exact: true }).click();
  await expect(button(page, "undo")).toBeDisabled();
  await page.locator(".ptn-editor .cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("x");
  await button(page, "menu").click();
  await page.getByText("Reset", { exact: true }).click();
  await expect.poll(() => editorText(page)).toBe(loaded);
  await button(page, "undo").click();
  await expect.poll(() => editorText(page)).toBe(loaded + "x");
});

test("text size", async ({ page }) => {
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5');
  await setFontSize(page, 1);
  await openEditor(page);
  expect(await fontSize(page)).toBe("14px");
  await button(page, "text-larger").click();
  await expect.poll(() => fontSize(page)).toBe("16px");

  // The size is kept for the next time the dialog opens
  await openEditor(page);
  expect(await fontSize(page)).toBe("16px");
  expect(
    await page.evaluate(() => window.app.$store.state.ui.editFontSize)
  ).toBe(2);

  for (let i = 0; i < 2; i++) await button(page, "text-smaller").click();
  await expect.poll(() => fontSize(page)).toBe("12px");
  await expect(button(page, "text-smaller")).toBeDisabled();
  await setFontSize(page, 1);
});

test("the footer fits a phone", async ({ page }) => {
  const before = page.viewportSize();
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5');
  await page.setViewportSize({ width: 375, height: 812 });
  await openEditor(page);
  await page.locator(".ptn-editor .cm-content").click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("xyz");
  await expect(page.locator(".error-message")).toHaveText(/\S/);

  const error = await page.locator(".error-message").boundingBox();
  const save = await page.getByRole("button", { name: "Save" }).boundingBox();
  expect(error.y + error.height).toBeLessThanOrEqual(save.y + 1);
  const overflow = await page.evaluate(() => {
    const dialog = document.querySelector(".ptn-editor-dialog");
    const width = dialog.getBoundingClientRect().right;
    return [
      ...document.querySelectorAll(
        ".ptn-editor-dialog .q-card__actions > *, .ptn-editor-dialog .q-card__actions .q-btn"
      ),
    ].some((el) => el.getBoundingClientRect().right > width + 1);
  });
  expect(overflow).toBe(false);

  // The editing buttons sit on the left, Cancel and Save on the right
  // (on a wider phone, where the row has room to spare)
  await page.setViewportSize({ width: 520, height: 812 });
  const actions = await page
    .locator(".ptn-editor-dialog .q-card__actions")
    .boundingBox();
  const menu = await button(page, "menu").boundingBox();
  const wideSave = await page
    .getByRole("button", { name: "Save" })
    .boundingBox();
  expect(menu.x - actions.x).toBeLessThan(16);
  expect(
    actions.x + actions.width - (wideSave.x + wideSave.width)
  ).toBeLessThan(16);
  await page.setViewportSize({ width: 375, height: 812 });

  // The message's row closes over a moment, keeping its text meanwhile
  await page.keyboard.press("Control+a");
  await page.keyboard.type("1. a1");
  const message = page.locator(".error-message");
  await expect(message).toHaveClass(/no-error/);
  await expect(message).toHaveText(/\S/);
  expect(
    await message.evaluate((el) => getComputedStyle(el).transitionProperty)
  ).toContain("max-height");
  await expect
    .poll(async () => (await message.boundingBox()).height)
    .toBeLessThan(1);
  await page.setViewportSize(before);
});

test("invalid text can't be saved right after typing it", async ({ page }) => {
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5\n2. c3 d4');
  await openEditor(page);
  const capture = await captureSaves(page);
  await page.locator(".ptn-editor .cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" xyz");
  await page.keyboard.press("Control+Enter");
  await expect(page.locator(".error-message")).toHaveText(/\S/);
  expect(await capture.saved()).toEqual([]);
  await expect(page.locator(".ptn-editor")).toBeVisible();
  await capture.stop();
});

test("a branch's name is shown, not hidden like a note", async ({ page }) => {
  await loadPTN(
    page,
    '[Size "6"]\n\n1. a1 f6 {+0.4 pv> c3}\n2. b1 f5\n3. c1 e5\n4. d1 d5\n\n{3w1}\n3. c2 e4\n4. c3 e3\n'
  );
  await openEditor(page);

  const text = await editorText(page);
  expect(text).toContain("{3w1}");
  expect(count(text, "{…}")).toBe(1);
  expect(text).not.toContain("pv>");
  await expect(page.locator(".ptn-editor .ptn-branchName")).toHaveText("3w1");
  expect(
    await page
      .locator(".ptn-editor .ptn-branchName")
      .evaluate((el) => getComputedStyle(el).fontWeight)
  ).toBe("700");
});

test("a selection shows on the plies", async ({ page }) => {
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5\n2. c3 d4');
  await openEditor(page);
  await page.locator(".ptn-editor .cm-content").click();
  await page.keyboard.press("Control+a");

  // The browser's own selection, which paints over the plies' backgrounds
  expect(await page.evaluate(() => getSelection().toString())).toContain("a1");
  for (const selector of [".ptn-ply1", ".ptn-ply2", ".ptn-linenum"]) {
    const background = await page
      .locator(`.ptn-editor ${selector}`)
      .first()
      .evaluate((el) => getComputedStyle(el, "::selection").backgroundColor);
    expect(background).not.toBe("rgba(0, 0, 0, 0)");
    expect(background).not.toBe("transparent");
  }
  // No second, drawn selection behind the text
  await expect(page.locator(".ptn-editor .cm-selectionLayer")).toHaveCount(0);
});

test("the footer buttons keep the focus in the editor", async ({ page }) => {
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5\n2. c3 d4');
  await openEditor(page);
  const inEditor = () =>
    page.evaluate(() => Boolean(document.activeElement.closest(".ptn-editor")));
  await page.locator(".ptn-editor .cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("x");
  for (const name of ["undo", "redo", "text-larger", "text-smaller"]) {
    await button(page, name).click();
    expect(await inEditor()).toBe(true);
  }
  await expect.poll(() => editorText(page)).toContain("x");
});

test("tapping a footer button on a phone leaves the caret alone", async ({
  browser,
}) => {
  // A touched button's tooltip clears the page's selection, which closes a
  // phone's keyboard; only a phone's page does it
  const context = await browser.newContext({ ...devices["Pixel 7"] });
  const page = await context.newPage();
  await openApp(page);
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5');
  await openEditor(page);
  await page.locator(".ptn-editor .cm-content").tap();
  await page.keyboard.type(" x");
  await page.evaluate(() => {
    window.cleared = 0;
    for (const method of ["empty", "removeAllRanges"]) {
      const original = Selection.prototype[method];
      Selection.prototype[method] = function () {
        window.cleared++;
        return original.apply(this, arguments);
      };
    }
  });
  for (const name of ["undo", "redo", "text-larger", "text-smaller"]) {
    await button(page, name).tap();
  }
  expect(await page.evaluate(() => window.cleared)).toBe(0);
  await context.close();
});

test("New Game opens the editor on the clipboard's text", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const text =
    '[Size "5"]\n\n1. a1 e5\n2. c3 d4\n\n[Size "5"]\n\n1. b1 e4\n2. c2 d3\n';
  await page.evaluate((text) => navigator.clipboard.writeText(text), text);
  await page.evaluate(async () => {
    const router = window.app.$router;
    if (router.currentRoute.name === "add") {
      await router.push({ name: "localGame" });
    }
    window.created = [];
    window.stopCreate = window.app.$store.subscribeAction((action) => {
      if (action.type === "game/ADD_GAMES") {
        window.created = action.payload.games.map((game) => game.ptn);
      }
    });
    await router.push({ name: "add", params: { tab: "local", type: "ptn" } });
  });
  await page.locator(".ptn-editor .cm-content").waitFor();
  await expect.poll(() => editorText(page)).toContain("b1");

  // Colours start again at the second game's header: its first ply is the
  // swapped colour, like the first game's
  const plies = page.locator(".ptn-editor .ptn-ply");
  await expect(plies).toHaveCount(8);
  await expect(plies.nth(0)).toHaveClass(/ptn-ply2/);
  await expect(plies.nth(4)).toHaveClass(/ptn-ply2/);
  await expect(plies.nth(5)).toHaveClass(/ptn-ply1/);

  await page
    .locator(".ptn-editor-dialog")
    .getByRole("button", { name: "OK", exact: true })
    .click();
  await expect.poll(() => page.evaluate(() => window.created.length)).toBe(2);
  const created = await page.evaluate(() => window.created);
  expect(created[0]).toContain("a1");
  expect(created[0]).toContain("d4");
  expect(created[1]).toContain("b1");
  expect(created[1]).toContain("d3");
  await page.evaluate(() => window.stopCreate());
});
