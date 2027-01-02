// Unit tests for zooming and swiping in the image viewer. Run: yarn test:unit
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  MAX_SCALE,
  MIN_SCALE,
  swipeStep,
  zoomTo,
} from "../../src/utils/imageZoom.js";

const view = (scale, x, y) => ({ scale, x, y });
const point = (x, y) => ({ x, y });

test("zooming keeps the point under the pointer", () => {
  assert.deepEqual(
    zoomTo(view(1, 0, 0), 2, point(100, 50)),
    view(2, -100, -50)
  );
  // And from there, whatever is under another: (p - x) / scale is the same
  assert.deepEqual(
    zoomTo(view(2, -100, -50), 4, point(-20, 10)),
    view(4, -180, -110)
  );
});

test("zoom stops at 1 and 8, and 1 is centred", () => {
  assert.equal(MIN_SCALE, 1);
  assert.equal(MAX_SCALE, 8);
  assert.deepEqual(zoomTo(view(4, 10, 20), 100, point(0, 0)), view(8, 20, 40));
  // No further, so what's under the pointer doesn't move either
  assert.deepEqual(zoomTo(view(8, 20, 40), 12, point(5, 5)), view(8, 20, 40));
  assert.deepEqual(zoomTo(view(2, 30, 40), 1, point(100, 50)), view(1, 0, 0));
  assert.deepEqual(zoomTo(view(2, 30, 40), 0.1, point(9, 9)), view(1, 0, 0));
});

test("a swipe is long and sideways", () => {
  assert.equal(swipeStep(-60, 0), 1);
  assert.equal(swipeStep(60, 29), -1);
  assert.equal(swipeStep(59, 0), 0);
  assert.equal(swipeStep(60, 30), 0);
  assert.equal(swipeStep(0, 200), 0);
});
