// @ts-check
// scene3d/suggestionShapes.js: the suggested moves as shapes on the 3D
// board. Plain, so it is called in the page with the live store and nothing
// is drawn.
const { test, expect, openApp, loadPTN } = require("./helpers");
const { setUI } = require("./scene-helpers");
const { seedSuggestions, STACKS_PTN } = require("./analysis-helpers");

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await setUI(page, "showAnalysisBoard", true);
});

// The shapes for the position shown, with what the checks need beside them:
// each square's place and the top of its stack, the module's constants, and
// `samples` points along each arrow's arcs
const shapesOf = (page, { hovered = null, samples = 0 } = {}) =>
  page.evaluate(
    async ({ hovered, samples }) => {
      const { suggestions, suggestionShapes, layout } =
        await window.app.$scene3d();
      const { state, getters } = window.app.$store;
      const { board, config } = state.game;
      const squares = layout.squares({
        size: config.size,
        transform: state.ui.boardTransform,
      });
      const shapes = suggestionShapes.suggestionShapes({
        moves: suggestions.suggestedMoves({ state, getters }),
        board,
        squares,
        hovered,
      });
      const tops = {};
      squares.forEach(({ coord, x, z }) => {
        tops[coord] = {
          x,
          z,
          top: suggestionShapes.stackTop(board.squares[coord], board.pieces),
        };
      });
      const constants = {};
      Object.keys(suggestionShapes).forEach((key) => {
        if (typeof suggestionShapes[key] === "number") {
          constants[key] = suggestionShapes[key];
        }
      });
      const sampled = shapes.arrows.map((arrow) =>
        arrow.arcs.map((arc) =>
          Array.from({ length: samples }, (_, i) =>
            suggestionShapes.arcAt(arc, i / (samples - 1))
          )
        )
      );
      // The keys in the order they are drawn, arrows and pieces together
      const order = suggestionShapes
        .drawOrder(shapes)
        .map((shape) => shape.key);
      return JSON.parse(
        JSON.stringify({ shapes, tops, constants, sampled, order })
      );
    },
    { hovered, samples }
  );

const STACK_MOVES = [
  { ptn: "4c2+112", evaluation: 30 },
  { ptn: "c2+", evaluation: 10 },
  { ptn: "e3<", evaluation: -10 },
];

test("arcs join stack tops", async ({ page }) => {
  await loadPTN(page, STACKS_PTN);
  await seedSuggestions(page, STACK_MOVES);
  const { shapes, tops, constants } = await shapesOf(page);
  expect(shapes.arrows.map((arrow) => arrow.key)).toEqual([
    "4c2+112",
    "c2+",
    "e3<",
  ]);
  const [spread] = shapes.arrows;
  // One arc a step: c2 to c3 to c4 to c5
  expect(spread.arcs.length).toBe(3);
  const route = ["c2", "c3", "c4", "c5"];
  spread.arcs.forEach((arc, i) => {
    expect(arc.from.y).toBeCloseTo(tops[route[i]].top + constants.ARC_GAP, 9);
    // (the last lands on the head's base, over its point)
    if (i < 2) {
      expect(arc.to.y).toBeCloseTo(
        tops[route[i + 1]].top + constants.ARC_GAP,
        9
      );
    } else {
      expect(arc.to.y).toBeGreaterThan(tops.c5.top + constants.ARC_GAP);
    }
    expect(arc.peak).toBeCloseTo(
      Math.max(arc.from.y, arc.to.y) + (constants.ARC_RISE * 4) / 3,
      9
    );
    // Each ends where the next begins
    if (i) {
      expect(arc.from).toEqual(spread.arcs[i - 1].to);
    }
  });
  // c2 holds five flats, c3 two, c4 none, c5 one
  expect(tops.c2.top).toBeCloseTo(5 * 0.1875, 9);
  expect(tops.c4.top).toBe(0);
  // It leaves the source's top off its middle, toward the move (up the
  // files is toward −z), and stops short of the last square's middle
  // (in its lane beside the other arrow off c2)
  expect(spread.arcs[0].from.x).toBeCloseTo(tops.c2.x - 0.11, 9);
  expect(spread.arcs[0].from.z).toBeCloseTo(
    tops.c2.z - constants.SOURCE_REACH,
    9
  );
  expect(spread.head.tip.z).toBeCloseTo(tops.c5.z + constants.HEAD_SHORT, 9);
  expect(spread.head.tip.y).toBeCloseTo(tops.c5.top + constants.ARC_GAP, 9);
  expect(spread.head.base).toEqual(spread.arcs[2].to);
  // The head is HEAD_LENGTH long, as the 2D arrow's is
  expect(
    Math.hypot(
      spread.head.tip.x - spread.head.base.x,
      spread.head.tip.y - spread.head.base.y,
      spread.head.tip.z - spread.head.base.z
    )
  ).toBeCloseTo(constants.HEAD_LENGTH, 3);
  expect(spread.head.halfWidth).toBe(constants.HEAD_HALF);
  // The strongest is full width; a weaker one thinner
  expect(spread.width).toBeCloseTo(constants.LINE_WIDTH, 9);
  expect(shapes.arrows[2].width).toBeLessThan(spread.width);
});

// Where a sampled point is over a square's piece, it is above its stack
const expectClear = ({ shapes, tops, constants, sampled }) => {
  const reach = (arrow) => constants.FLAT_SIZE / 2 + arrow.width / 2;
  let checked = 0;
  shapes.arrows.forEach((arrow, a) => {
    sampled[a].forEach((points, i) => {
      points.forEach((point) => {
        Object.keys(tops).forEach((coord) => {
          const { x, z, top } = tops[coord];
          if (
            top > 0 &&
            Math.abs(point.x - x) < reach(arrow) &&
            Math.abs(point.z - z) < reach(arrow)
          ) {
            checked += 1;
            expect(
              point.y,
              `${arrow.key} arc ${i} over ${coord}`
            ).toBeGreaterThanOrEqual(top + constants.ARC_GAP - 1e-9);
          }
        });
      });
    });
  });
  expect(checked).toBeGreaterThan(0);
};

test("no arc enters a piece", async ({ page }) => {
  // b2 a single flat beside c2's nine: over and back
  await loadPTN(
    page,
    '[Size "5"]\n[TPS "x5/x5/x5/x,1,121212121,1,x/x5 1 12"]\n\n'
  );
  await seedSuggestions(page, [
    { ptn: "b2>", evaluation: 30 },
    { ptn: "c2<", evaluation: 20 },
    { ptn: "3c2>", evaluation: 10 },
    { ptn: "d2<", evaluation: 0 },
  ]);
  const up = await shapesOf(page, { samples: 50 });
  expect(up.shapes.arrows.length).toBe(4);
  expect(up.tops.c2.top).toBeCloseTo(9 * 0.1875, 9);
  expectClear(up);

  await loadPTN(page, STACKS_PTN);
  await seedSuggestions(page, STACK_MOVES);
  expectClear(await shapesOf(page, { samples: 50 }));
});

test("counts are the 2D board's, in the colour of the piece dropped", async ({
  page,
}) => {
  await loadPTN(page, STACKS_PTN);
  await seedSuggestions(page, STACK_MOVES);
  const { shapes, constants } = await shapesOf(page);
  const [spread, whole, single] = shapes.arrows;
  expect(spread.badges.map((badge) => badge.text)).toEqual([
    "4",
    "1",
    "1",
    "2",
  ]);
  expect(spread.badges.map((badge) => badge.color)).toEqual([1, 2, 2, 1]);
  // What is picked up and the last drop lie bare in heads, as 2D's; the
  // drops between on discs
  expect(spread.badges.map((badge) => Boolean(badge.inHead))).toEqual([
    true,
    false,
    false,
    true,
  ]);
  // The head it leaves from: the 2D head's size, its base where the arrow
  // leaves and its tip on the first arc, the count a third of the way up
  const { tail } = spread;
  const from = spread.arcs[0].from;
  const reach = (p) => Math.hypot(p.x - from.x, p.y - from.y, p.z - from.z);
  expect(tail.base).toEqual(from);
  expect(reach(tail.tip)).toBeCloseTo(constants.HEAD_LENGTH, 6);
  expect(tail.tip.y).toBeGreaterThan(tail.base.y);
  expect(tail.halfWidth).toBe(constants.HEAD_HALF);
  expect(reach(spread.badges[0])).toBeCloseTo(constants.HEAD_LENGTH / 3, 6);
  // Each drop where its arc lands
  expect(spread.badges[1]).toMatchObject(spread.arcs[0].to);
  expect(spread.badges[2]).toMatchObject(spread.arcs[1].to);
  // One piece off a stack of five, to one square: only what is picked up
  expect(whole.badges.map((badge) => badge.text)).toEqual(["1"]);
  // A lone flat moved: no counts, but still the head where it leaves
  expect(single.badges).toEqual([]);
  expect(single.tail.base).toEqual(single.arcs[0].from);
});

test("arrows along the same squares lie side by side, as 2D's", async ({
  page,
}) => {
  await loadPTN(page, STACKS_PTN);
  await seedSuggestions(page, STACK_MOVES);
  const { shapes, tops } = await shapesOf(page);
  const [spread, whole, single] = shapes.arrows;
  // Both leave c2 up the c file: two lanes, 0.22 apart about its middle
  spread.arcs.forEach((arc) => {
    expect(arc.from.x).toBeCloseTo(tops.c2.x - 0.11, 9);
    expect(arc.to.x).toBeCloseTo(tops.c2.x - 0.11, 9);
  });
  whole.arcs.forEach((arc) => {
    expect(arc.from.x).toBeCloseTo(tops.c2.x + 0.11, 9);
    expect(arc.to.x).toBeCloseTo(tops.c2.x + 0.11, 9);
  });
  // and their counts with them
  spread.badges
    .filter((badge) => !badge.inHead)
    .forEach((badge) => expect(badge.x).toBeCloseTo(tops.c2.x - 0.11, 9));
  // One alone keeps to the middle of its squares
  single.arcs.forEach((arc) => {
    expect(arc.from.z).toBeCloseTo(tops.e3.z, 9);
    expect(arc.to.z).toBeCloseTo(tops.e3.z, 9);
  });
});

test("a head goes on the way its arc ends, at its own length", async ({
  page,
}) => {
  // b2 a single flat beside c2's nine: the arc off c2 comes down steeply
  await loadPTN(
    page,
    '[Size "5"]\n[TPS "x5/x5/x5/x,1,121212121,1,x/x5 1 12"]\n\n'
  );
  await seedSuggestions(page, [{ ptn: "c2<", evaluation: 30 }]);
  const { shapes, constants } = await shapesOf(page);
  const [arrow] = shapes.arrows;
  const { tip, base } = arrow.head;
  const arc = arrow.arcs[arrow.arcs.length - 1];
  expect(arc.to).toEqual(base);
  const length = Math.hypot(tip.x - base.x, tip.y - base.y, tip.z - base.z);
  expect(length).toBeCloseTo(constants.HEAD_LENGTH, 6);
  // The arc's way at its end: from its last control point to its end
  const control = {
    x: arc.to.x - (arc.to.x - arc.from.x) * constants.ARC_LEAN,
    y: arc.peak,
    z: arc.to.z - (arc.to.z - arc.from.z) * constants.ARC_LEAN,
  };
  const reach = Math.hypot(
    arc.to.x - control.x,
    arc.to.y - control.y,
    arc.to.z - control.z
  );
  ["x", "y", "z"].forEach((k) => {
    expect((tip[k] - base[k]) / length, k).toBeCloseTo(
      (arc.to[k] - control[k]) / reach,
      3
    );
  });
  // Down onto the square, not level
  expect(base.y - tip.y).toBeGreaterThan(constants.HEAD_LENGTH / 3);
});

test("strongest first, a hovered one first of all", async ({ page }) => {
  await loadPTN(page, STACKS_PTN);
  await seedSuggestions(page, [...STACK_MOVES, { ptn: "a1", evaluation: -20 }]);
  const plain = await shapesOf(page);
  const strengths = plain.shapes.arrows.map((arrow) => arrow.strength);
  expect(strengths).toEqual([...strengths].sort((a, b) => b - a));
  expect(plain.shapes.arrows.some((arrow) => arrow.dimmed)).toBe(false);

  const hovered = await shapesOf(page, { hovered: "e3<" });
  expect(hovered.shapes.arrows.map((arrow) => arrow.key)).toEqual([
    "e3<",
    "4c2+112",
    "c2+",
  ]);
  expect(hovered.shapes.arrows.map((arrow) => Boolean(arrow.dimmed))).toEqual([
    false,
    true,
    true,
  ]);
  expect(hovered.shapes.pieces.map((piece) => piece.dimmed)).toEqual([true]);
  // A hover that names nothing on the board dims nothing
  const other = await shapesOf(page, { hovered: "b5" });
  expect(other.shapes).toEqual(plain.shapes);

  // Drawn in one order, arrows and pieces together: strongest first, a
  // hovered one first of all, whichever it is
  expect(plain.order).toEqual(["4c2+112", "c2+", "e3<", "a1"]);
  expect(hovered.order).toEqual(["e3<", "4c2+112", "c2+", "a1"]);
  const piece = await shapesOf(page, { hovered: "a1" });
  expect(piece.order).toEqual(["a1", "4c2+112", "c2+", "e3<"]);
  await seedSuggestions(page, [
    STACK_MOVES[0],
    { ptn: "a1", evaluation: 20 },
    ...STACK_MOVES.slice(1),
  ]);
  const between = await shapesOf(page);
  expect(between.order).toEqual(["4c2+112", "a1", "c2+", "e3<"]);
});

test("small pieces lay out as the 2D board's icons", async ({ page }) => {
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5');
  await seedSuggestions(page, [
    { ptn: "c3", evaluation: 30 },
    { ptn: "Sc3", evaluation: 20 },
    { ptn: "Cc3", evaluation: 10 },
    { ptn: "b4", evaluation: 0 },
  ]);
  const { shapes, tops, constants } = await shapesOf(page);
  expect(shapes.arrows).toEqual([]);
  expect(shapes.pieces.map(({ key, kind }) => [key, kind])).toEqual([
    ["c3", "flat"],
    ["Sc3", "wall"],
    ["Cc3", "cap"],
    ["b4", "flat"],
  ]);
  const [flat, wall, cap, alone] = shapes.pieces;
  // Three on c3: two in the first row, 0.34 apart, the third centred in a
  // row 0.34 nearer the viewer (2D's rows go down the screen: +z)
  expect(flat.x).toBeCloseTo(tops.c3.x - 0.17, 9);
  expect(wall.x).toBeCloseTo(tops.c3.x + 0.17, 9);
  expect(cap.x).toBeCloseTo(tops.c3.x, 9);
  expect(flat.z).toBeCloseTo(tops.c3.z - 0.17, 9);
  expect(wall.z).toBeCloseTo(flat.z, 9);
  expect(cap.z).toBeCloseTo(tops.c3.z + 0.17, 9);
  // One alone, in the middle, on the board
  expect([alone.x, alone.y, alone.z]).toEqual([tops.b4.x, 0, tops.b4.z]);
  // The strongest at PIECE_SCALE, the weaker smaller
  expect(flat.scale).toBeCloseTo(constants.PIECE_SCALE, 9);
  expect(alone.scale).toBeLessThan(flat.scale);
  expect(flat.color).toBe(1);
});

test("a move off the board is skipped", async ({ page }) => {
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5');
  // a6 and f3> are off a 5x5 board
  await seedSuggestions(page, [
    { ptn: "a6", evaluation: 30 },
    { ptn: "c3", evaluation: 20 },
  ]);
  const { shapes } = await shapesOf(page);
  expect(shapes.pieces.map((piece) => piece.key)).toEqual(["c3"]);
  expect(shapes.arrows).toEqual([]);
});
