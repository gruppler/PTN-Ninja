// @ts-check
// dragTurn.js's rules on their own, without a page: how a press is told
// from a turn, and which way a drag turns the board
const { test, expect } = require("@playwright/test");
const {
  dragRules,
  slopFor,
  bandFor,
  pressState,
  turnSign,
  turnOffset,
} = require("../../src/components/board/dragTurn.js");

test("a touch's flick band ends at 1.5 times its slop, a mouse's and a pen's at twice", () => {
  const rules = dragRules();
  expect(slopFor(rules, "touch")).toBe(10);
  expect(slopFor(rules, "mouse")).toBe(5);
  expect(slopFor(rules, "pen")).toBe(5);
  expect(bandFor(rules, "touch")).toBe(1.5);
  expect(bandFor(rules, "mouse")).toBe(2);
  expect(bandFor(rules, "pen")).toBe(2);

  const state = (type, farthest, elapsed) =>
    pressState({
      farthest,
      elapsed,
      slop: slopFor(rules, type),
      flick: rules.flick,
      band: bandFor(rules, type),
    });
  // Touch: a tap to 10 px, a quick flick to 15, a turn past that however
  // quick
  expect(state("touch", 10, 10)).toBe("tap");
  expect(state("touch", 15, 10)).toBe("flick");
  expect(state("touch", 16, 10)).toBe("turn");
  expect(state("touch", 12, 150)).toBe("turn");
  // Mouse and pen: a tap to 5 px, a quick flick to 10
  for (const type of ["mouse", "pen"]) {
    expect(state(type, 5, 10)).toBe("tap");
    expect(state(type, 10, 10)).toBe("flick");
    expect(state(type, 11, 10)).toBe("turn");
    expect(state(type, 6, 150)).toBe("turn");
  }
});

test("a drag begun above the axis, where the board has a far side, turns it the other way on both axes", () => {
  const axis = { x: 100, y: 100 };
  const offset = { x: 30, y: -20 };
  // Below the axis, or with no far side: as dragged
  expect(turnSign({ x: 50, y: 120 }, axis, true)).toBe(1);
  expect(turnSign({ x: 50, y: 80 }, axis, false)).toBe(1);
  expect(turnOffset(offset, 1)).toEqual({ x: 30, y: -20 });
  // Above it: sideways and up and down both reversed, by the same amounts
  const sign = turnSign({ x: 50, y: 80 }, axis, true);
  expect(sign).toBe(-1);
  expect(turnOffset(offset, sign)).toEqual({ x: -30, y: 20 });
});
