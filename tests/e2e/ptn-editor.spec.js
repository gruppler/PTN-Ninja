// @ts-check
const { test, expect, openApp, loadPTN } = require("./helpers");

const gamePTN = (page) => page.evaluate(() => window.app.$game.ptn);
const openEditor = async (page) => {
  await page.evaluate(async () => {
    const router = window.app.$router;
    // The page is shared: an editor a test left open would be kept as it is
    if (router.currentRoute.name === "edit") {
      await router.push({ name: "local" });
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
    if (message.type() === "error") errors.push(message.text());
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

  // (the header tags are hidden, so line 1 is the first move line) Select
  // all of it. A selection that overlaps a note opens it, so the whole note
  // is deleted with its line.
  await page.locator(".ptn-editor .cm-content").click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("Shift+End");
  await page.keyboard.press("Delete");

  const lines = await page.evaluate(() =>
    [...document.querySelectorAll(".ptn-editor .cm-line")].map(
      (line) => line.innerText
    )
  );
  expect(lines[0].trim()).toBe("");
  expect(lines[1]).toContain("{…}");
  // Only the editing is checked: the game logs its own errors when it takes
  // a text that starts at move 2, which says nothing about the editor
  logged.stop();
  expect(logged.errors).toEqual([]);
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => (await capture.saved()).length).toBe(1);
  const [saved] = await capture.saved();
  await capture.stop();
  expect(saved).not.toContain("pv>");
  expect(saved).not.toContain("mine");
  // Nothing hidden elsewhere is dropped
  expect(saved).toContain("{draw: c3=#8bc34a}");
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
