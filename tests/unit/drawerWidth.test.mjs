// Unit tests for the drawers' widths. Run: yarn test:unit
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  canResizeDrawers,
  drawerBreakpoint,
  drawerWidth,
  fitDrawerWidth,
  fitDraggedWidth,
  followsDrag,
  resetWidth,
} from "../../src/utils/drawerWidth.js";

test("a width is kept between 280 px and a third of the window", () => {
  assert.equal(fitDrawerWidth(350, 1500), 350);
  assert.equal(fitDrawerWidth(100, 1500), 280);
  assert.equal(fitDrawerWidth(900, 1500), 500);
  assert.equal(fitDrawerWidth(900, 1000), 333);
});

test("drawers resize only where a third of the window is 280 px or more", () => {
  assert.equal(canResizeDrawers(375), false);
  assert.equal(canResizeDrawers(839), false);
  assert.equal(canResizeDrawers(840), true);
});

test("with nothing saved, the width is the automatic one, unclamped", () => {
  assert.equal(drawerWidth(null, 300, 700), 300);
  assert.equal(drawerWidth(null, 400, 2400), 400);
});

test("a saved width is fitted to the window each time", () => {
  assert.equal(drawerWidth(500, 300, 1800), 500);
  assert.equal(drawerWidth(500, 300, 1200), 400);
});

test("where drawers don't resize, a saved width gives way to the automatic one", () => {
  assert.equal(drawerWidth(500, 300, 375), 300);
  assert.equal(drawerWidth(500, 300, 839), 300);
  assert.equal(drawerWidth(500, 300, 840), 280);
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
  assert.equal(drawerBreakpoint(280, null), 600);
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

test("a reset is to the automatic width", () => {
  assert.equal(resetWidth(300, 1500, null), null);
  assert.equal(resetWidth(300, 1500, 500), null);
  // Over a third of the window, as it is with nothing saved
  assert.equal(resetWidth(300, 860, null), null);
});

test("a reset stops before the drawers would overlay the board", () => {
  // 300 + 400 + 425 is more than 1110
  const width = resetWidth(300, 1110, 400);
  assert.equal(width, 284);
  assert.ok(1110 > drawerBreakpoint(width, 400));
  assert.ok(1110 <= drawerBreakpoint(width + 1, 400));
  assert.equal(resetWidth(300, 1126, 400), null);
});

test("only the drawer whose drag is in progress follows it", () => {
  const left = { side: "left", start: 300, width: 320 };
  // A drag begins
  assert.equal(followsDrag(null, "left", true), true);
  // It goes on
  assert.equal(followsDrag(left, "left", false), true);
  // The other edge is pressed meanwhile, and moved
  assert.equal(followsDrag(left, "right", true), false);
  assert.equal(followsDrag(left, "right", false), false);
  // And moved on, or let go, once the first is over
  assert.equal(followsDrag(null, "right", false), false);
});
