// Unit tests for the drawers' widths. Run: yarn test:unit
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  drawerBreakpoint,
  drawerWidth,
  fitDrawerWidth,
  fitDraggedWidth,
} from "../../src/utils/drawerWidth.js";

test("a width is kept between 280 px and a third of the window", () => {
  assert.equal(fitDrawerWidth(350, 1500), 350);
  assert.equal(fitDrawerWidth(100, 1500), 280);
  assert.equal(fitDrawerWidth(900, 1500), 500);
  assert.equal(fitDrawerWidth(900, 1000), 333);
});

test("a third of the window wins where it is under 280 px", () => {
  assert.equal(fitDrawerWidth(300, 720), 240);
  assert.equal(fitDrawerWidth(100, 720), 240);
});

test("with nothing saved, the width is the automatic one, unclamped", () => {
  assert.equal(drawerWidth(null, 300, 700), 300);
  assert.equal(drawerWidth(null, 400, 2400), 400);
});

test("a saved width is fitted to the window each time", () => {
  assert.equal(drawerWidth(500, 300, 1800), 500);
  assert.equal(drawerWidth(500, 300, 1200), 400);
});

test("at phone width a saved width gives way to the automatic one", () => {
  assert.equal(drawerWidth(500, 300, 600), 300);
  assert.equal(drawerWidth(500, 300, 375), 300);
  assert.equal(drawerWidth(500, 300, 601), 200);
});

test("the automatic widths overlay the board where they always have", () => {
  assert.equal(drawerBreakpoint(300, null), 600);
  assert.equal(drawerBreakpoint(300, 300), 1025);
});

test("wider drawers overlay the board sooner", () => {
  assert.equal(drawerBreakpoint(400, null), 700);
  assert.equal(drawerBreakpoint(400, 350), 1175);
});

test("narrower drawers overlay later, but always at phone width", () => {
  assert.equal(drawerBreakpoint(280, 280), 985);
  assert.equal(drawerBreakpoint(200, null), 600);
});

test("a drag stops before the drawers would overlay the board", () => {
  for (const [windowWidth, other] of [
    [1026, 300],
    [1100, 300],
    [1200, 400],
    [1400, 466],
    [901, null],
  ]) {
    const width = fitDraggedWidth(5000, windowWidth, other);
    assert.ok(
      windowWidth > drawerBreakpoint(width, other),
      `${windowWidth} with ${other}: ${width}`
    );
    assert.ok(width <= windowWidth / 3);
  }
  // Where the board has room to spare, a third is the limit
  assert.equal(fitDraggedWidth(5000, 1500, 300), 500);
  assert.equal(fitDraggedWidth(0, 1500, 300), 280);
});
