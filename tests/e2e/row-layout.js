// @ts-check
// The row that stands for a game (GameSelectorOption), in the game selector and
// in each of the Add Game lists: two lines, each with a slot at its end
const { expect } = require("@playwright/test");

/** Where everything in each row is, and what it says */
const measureRows = (rows) =>
  rows.evaluateAll((els) =>
    els.map((el) => {
      const row = el.matches(".game-selector-option")
        ? el
        : el.querySelector(".game-selector-option");
      const box = (part) => {
        if (!part) return null;
        const { left, right, top, bottom } = part.getBoundingClientRect();
        return { left, right, top, bottom };
      };
      const text = (selector) => {
        const part = row.querySelector(selector);
        const range = document.createRange();
        range.selectNodeContents(part);
        return {
          ...box(part),
          text: part.textContent.trim(),
          title: part.title,
          isCut: part.scrollWidth > part.clientWidth,
          // How many lines its text is on
          lines: new Set(
            [...range.getClientRects()].map(({ top }) => Math.round(top))
          ).size,
        };
      };
      const slot = (selector, part) => ({
        ...box(row.querySelector(selector)),
        part: box(row.querySelector(`${selector} ${part}`)),
      });
      const section = row.querySelector(".game-selector-text");
      return {
        ...box(el),
        // (without the line under it, which the last of a list has none of)
        height: (el.querySelector("td") || el).clientHeight,
        screen: document.documentElement.clientWidth,
        scrolls: el.scrollWidth - el.clientWidth,
        names: text(".game-selector-title"),
        details: text(".game-selector-details"),
        time: slot(".game-selector-time", ".relative-time"),
        timeText: row.querySelector(".game-selector-time").textContent.trim(),
        timeTitle: row.querySelector(".relative-time")?.title,
        source: slot(".game-selector-source", ".q-icon"),
        result: box(row.querySelector(".result")),
        badge: box(row.querySelector(".q-badge")),
        board: box(row.querySelector(".game-thumbnail")),
        button: box(row.querySelector(".game-selector-action .q-btn")),
        dot: row.querySelector(".game-selector-dot")?.title || null,
        // The edge that its text and slots come to
        end: Math.max(
          ...[...section.querySelectorAll("*")].map(
            (part) => part.getBoundingClientRect().right
          )
        ),
      };
    })
  );

/**
 * Expect these rows to have the one layout, and return what was measured: two
 * lines of text that don't wrap, rows of one height, nothing past an edge or
 * under a button, and the time and the source in slots that line up
 */
async function expectRowLayout(rows) {
  const found = await measureRows(rows);
  expect(found.length).toBeGreaterThan(0);
  const [first] = found;
  const near = (a, b, message) =>
    expect(Math.abs(a - b), message).toBeLessThan(1);
  for (const row of found) {
    const message = JSON.stringify(row);
    near(row.height, first.height, message);
    expect(row.left, message).toBeGreaterThanOrEqual(0);
    expect(row.right, message).toBeLessThanOrEqual(row.screen);
    expect(row.scrolls, message).toBeLessThanOrEqual(0);

    // One line above the other, both inside the row, their full text at hand
    for (const line of [row.names, row.details]) {
      expect(line.lines, message).toBe(1);
      expect(line.title, message).toBe(line.text);
      expect(line.top, message).toBeGreaterThanOrEqual(row.top);
      expect(line.bottom, message).toBeLessThanOrEqual(row.bottom);
    }
    expect(row.names.bottom, message).toBeLessThanOrEqual(row.details.top);

    // The time ends the first line and the source the second
    near(row.time.right, first.time.right, message);
    near(row.time.left, first.time.left, message);
    near(row.source.right, first.source.right, message);
    near(row.source.right, row.time.right, message);
    expect(row.names.right, message).toBeLessThanOrEqual(row.time.left);
    for (const [slot, line] of [
      [row.time, row.names],
      [row.source, row.details],
    ]) {
      if (slot.part) {
        expect(slot.part.left, message).toBeGreaterThanOrEqual(slot.left - 1);
        expect(slot.part.right, message).toBeLessThanOrEqual(slot.right + 1);
        const middle = (slot.part.top + slot.part.bottom) / 2;
        expect(middle, message).toBeGreaterThan(line.top);
        expect(middle, message).toBeLessThan(line.bottom);
      }
    }
    if (row.timeText) {
      expect(row.timeText, message).toMatch(/^(now|\d+[mhdy])$/);
      expect(row.timeTitle, message).toMatch(/\d{4} \d+:\d\d[ap]m/i);
    }
    if (row.result) {
      expect(row.result.left, message).toBeGreaterThanOrEqual(
        row.details.right
      );
      expect(row.result.right, message).toBeLessThanOrEqual(row.source.left);
      expect(row.result.top, message).toBeGreaterThanOrEqual(row.names.bottom);
      expect(row.result.bottom, message).toBeLessThanOrEqual(row.bottom);
    }

    // Nothing is under the button
    expect(row.end, message).toBeLessThanOrEqual(
      Math.ceil(row.button ? row.button.left : row.right)
    );
    if (row.button) {
      expect(row.button.right, message).toBeLessThanOrEqual(row.right);
      expect(row.button.top, message).toBeGreaterThanOrEqual(row.top);
      expect(row.button.bottom, message).toBeLessThanOrEqual(row.bottom);
    }
  }
  return found;
}

module.exports = { expectRowLayout };
