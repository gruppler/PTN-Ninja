// Unit tests for the window's height with no keyboard up. Run: yarn test:unit
import { test } from "node:test";
import assert from "node:assert/strict";

import { isEditing, nextRestingHeight } from "../../src/utils/restingHeight.js";

const phone = { width: 390, height: 780 };

test("the keyboard opening on a text field keeps the height from before", () => {
  assert.equal(
    nextRestingHeight(phone, { width: 390, height: 420 }, true),
    780
  );
});

test("the keyboard closing, or the browser's bars hiding, gives the taller height", () => {
  assert.equal(
    nextRestingHeight(phone, { width: 390, height: 836 }, true),
    836
  );
});

test("a window made shorter with no text field in use is the window's own height", () => {
  assert.equal(
    nextRestingHeight(
      { width: 1200, height: 900 },
      { width: 1200, height: 500 },
      false
    ),
    500
  );
});

test("a turned phone takes its new height, keyboard or not", () => {
  assert.equal(
    nextRestingHeight(phone, { width: 780, height: 200 }, true),
    200
  );
});

test("text fields are being edited, and buttons are not", () => {
  assert.equal(isEditing({ tagName: "INPUT" }), true);
  assert.equal(isEditing({ tagName: "TEXTAREA" }), true);
  assert.equal(isEditing({ tagName: "DIV", isContentEditable: true }), true);
  assert.equal(isEditing({ tagName: "BUTTON" }), false);
  assert.equal(isEditing(null), false);
});
