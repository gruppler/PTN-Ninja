// @ts-check
const { test, expect, openApp, loadPTN } = require("./helpers");
const {
  setUI,
  A,
  expectClose,
  sceneQuality,
  resetView3D,
} = require("./scene-helpers");

test.beforeEach(async ({ page }) => {
  await openApp(page); // in 2D
  await resetView3D(page);
  await sceneQuality(page);
});

test.afterEach(async ({ page }) => {
  await setUI(page, "board3D", false);
  await setUI(page, "board25D", false);
  await setUI(page, "boardTransform", [0, 0]);
  await setUI(page, "axisLabelsSmall", true);
  await setUI(page, "unplayedPieces", true);
});

// Until the container is laid out as the store has it (in the vertical
// layout or not, the large coordinates between the board and the panel or
// not, a board of `size`), and measured the same twice running, its rows
// too (the gap between the board and the panel eases to its size)
const layoutSettled = async (page, { vertical, between, size }, message) => {
  let last = null;
  await expect
    .poll(
      async () => {
        const now = await page.evaluate(
          async ([vertical, between, size]) => {
            const { layout } = await window.app.$scene3d();
            const c = document.querySelector(".board-container");
            if (
              c.classList.contains("vertical") !== vertical ||
              c.classList.contains("labels-between") !== between ||
              !c.classList.contains(`size-${size}`)
            ) {
              return null;
            }
            // (and its rows, the gap's easing too)
            return JSON.stringify([
              layout.measure(document.querySelector(".board-space"), c),
              getComputedStyle(c).gridTemplateRows,
            ]);
          },
          [vertical, between, size]
        );
        const same = now !== null && now === last;
        last = now;
        return same;
      },
      { message }
    )
    .toBe(true);
};

// Coordinates on the frame, and one with no panel, 4px from the top of the space
const B = {
  space: { width: 1280, height: 502 },
  origin: { x: 640, y: 251 },
  width: 526.7811,
  height: 451.7656,
  cols: [25.4531, 388.125, 113.203],
  rows: [0, 38.1875, 388.125, 0, 25.4531],
  em: 16.975,
};
const C = {
  ...B,
  origin: { x: 640, y: 229.8828 },
  width: 413.5781,
  cols: [25.4531, 388.125, 0],
};
const EXPECTED = {
  A: {
    unit: 79.474,
    board: { x: -69.547, y: 23.4688 },
    bounds: { x0: -3, z0: -3.5906, x1: 4.7502, z1: 3 },
    panel: { x0: 3, z0: -3, x1: 4.7502, z1: 3 },
    hole: { x0: -3, z0: -3, x1: 4.7502, z1: 3 },
    panelRadius: 0.0919,
    margin: 0.2908,
    frame: { x0: -3.2908, z0: -3.8814, x1: 5.041, z1: 3.2908 },
    center: { x: 0.8751, z: -0.2953 },
  },
  B: {
    unit: 64.6875,
    board: { x: -43.875, y: 6.3672 },
    bounds: { x0: -3.3935, z0: -3.5903, x1: 4.75, z1: 3.3935 },
    margin: 0.2955,
    frame: { x0: -3.689, z0: -3.8859, x1: 5.0455, z1: 3.689 },
    center: { x: 0.6783, z: -0.0984 },
  },
  C: {
    board: { x: 12.7266, y: 6.3672 },
    bounds: { x0: -3.3935, z0: -3.5903, x1: 3, z1: 3.3935 },
    panel: null,
    hole: { x0: -3, z0: -3, x1: 3, z1: 3 },
    margin: 0,
  },
};

test("a measured board is laid out in squares", async ({ page }) => {
  const actual = await page.evaluate(
    async (all) => {
      const { layout } = await window.app.$scene3d();
      return all.map((metrics) => layout.boardLayout(metrics, { size: 6 }));
    },
    [A, B, C]
  );
  // Every number in EXPECTED, to 3 decimal places; null where it says null
  ["A", "B", "C"].forEach((name, i) =>
    expectClose(actual[i], EXPECTED[name], 3, name)
  );
  expect(actual[2].frame).toEqual(actual[2].bounds);
});

test("the layout lands on the 2D board", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  for (const [small, unplayed] of [
    [true, true],
    [false, true],
    [true, false],
  ]) {
    await setUI(page, "axisLabelsSmall", small);
    await setUI(page, "unplayedPieces", unplayed);
    await page.waitForTimeout(600); // the board's width transition
    const result = await page.evaluate(async () => {
      const { layout } = await window.app.$scene3d();
      const space = document.querySelector(".board-space");
      const m = layout.measure(
        space,
        document.querySelector(".board-container")
      );
      const L = layout.boardLayout(m, { size: 6 });
      const inline = document.querySelector(".board-container").style.marginTop;
      const s = space.getBoundingClientRect();
      const px = (r) => [
        s.left + m.origin.x + L.board.x + L.unit * r.x0,
        s.top + m.origin.y + L.board.y + L.unit * r.z0,
        s.left + m.origin.x + L.board.x + L.unit * r.x1,
        s.top + m.origin.y + L.board.y + L.unit * r.z1,
      ];
      const off = (r, selector) => {
        const b = document.querySelector(selector).getBoundingClientRect();
        return Math.max(
          ...px(r).map((v, i) =>
            Math.abs(v - [b.left, b.top, b.right, b.bottom][i])
          )
        );
      };
      return {
        inline,
        worst: Math.max(
          off(L.bounds, ".board-container"),
          off({ x0: -3, z0: -3, x1: 3, z1: 3 }, ".board"),
          L.panel ? off(L.panel, ".unplayed-bg") : 0
        ),
      };
    });
    // measure() reads the container's inline margin-top (see Board.vue)
    expect(
      result.inline,
      "Board.vue's inline margin-top must be auto or a px length"
    ).toMatch(/^(auto|-?[\d.]+px)$/);
    const worst = result.worst;
    expect(worst, `small ${small}, unplayed ${unplayed}`).toBeLessThan(0.1);
  }
});

test("squares follow the board transform", async ({ page }) => {
  const at = (transform, coord) =>
    page.evaluate(
      async ([transform, coord]) => {
        const { layout } = await window.app.$scene3d();
        return layout
          .squares({ size: 6, transform })
          .find((s) => s.coord === coord);
      },
      [transform, coord]
    );
  expect(await at([0, 0], "a1")).toEqual({
    coord: "a1",
    x: -2.5,
    z: 2.5,
    dark: true,
    ring: 1,
    yaw: 0,
    file: 0,
    rank: 0,
    fileAngle: 0,
    rankWay: -1,
  });
  expect(await at([0, 0], "b1")).toEqual({
    coord: "b1",
    x: -1.5,
    z: 2.5,
    dark: false,
    ring: 1,
    yaw: 0,
    file: 1,
    rank: 0,
    fileAngle: 0,
    rankWay: -1,
  });
  expect(await at([1, 0], "a1")).toMatchObject({
    coord: "a1",
    x: -2.5,
    z: -2.5,
    dark: true,
    ring: 1,
  });
  expect(await at([0, 1], "a1")).toEqual({
    coord: "a1",
    x: 2.5,
    z: 2.5,
    dark: true,
    ring: 1,
    yaw: 0,
    file: 0,
    rank: 0,
    fileAngle: Math.PI,
    rankWay: 1,
  });
});

// A turn ends at `to` (motion.turnAt at t ≥ 1), and on its way turns a piece
// with the board: a flat's or a capstone's yaw at rest carries the board's
// turns (layout.turnYaw), so that its texture, which turns with it, doesn't
// jump as the turn ends. The squares carry them too. Walls turn back through
// a turn, as before.
test("a turn leaves every flat and capstone at the yaw it rode to", async ({
  page,
}) => {
  // Flats, walls, capstones, and on a5 and b5 stacks with mini piles
  await loadPTN(
    page,
    '[Size "5"]\n[TPS "2121212,12121212121212121,12121,x2/x,1S,x,2C,x/x,1C,x3/2S,x,2,1,x/x5 1 12"]'
  );
  const failures = await page.evaluate(async () => {
    const { layout, motion, dimensions } = await window.app.$scene3d();
    const { state } = window.app.$store;
    const { pieces } = state.game.board;
    const TRANSFORMS = [
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
      [1, 1],
    ];
    const place = (transform) =>
      layout.pieceTransforms({
        pieces,
        config: state.game.config,
        transform,
        showUnplayed: false,
        buried: "mini",
      });
    // How far a yaw is from a multiple of a whole turn
    const offTurn = (yaw) =>
      Math.abs(yaw - 2 * Math.PI * Math.round(yaw / (2 * Math.PI)));
    const out = [];
    let turns = 0;
    let minis = 0;
    TRANSFORMS.forEach((a) =>
      TRANSFORMS.forEach((b) => {
        const turn = layout.boardTurn(a, b);
        if (!turn || turn.kind !== "turn") {
          return;
        }
        turns++;
        const plan = motion.planTurn(turn.angle, dimensions.LIP, () => 0);
        const from = place(a);
        const to = new Map(place(b).map((p) => [p.id, p]));
        from
          .filter((p) => p.kind !== "wall")
          .forEach((p) => {
            minis += p.mini ? 1 : 0;
            const end = to.get(p.id);
            const rode = motion.turnAt(p, end, plan, 1 - 1e-9);
            if (offTurn(rode.yaw - end.yaw) > 1e-6) {
              out.push(`${a} to ${b}: ${p.id} rode to ${rode.yaw}, ${end.yaw}`);
            }
          });
        // The squares turn with the board as well
        const size = state.game.config.size;
        const was = layout.squares({ size, transform: a })[0].yaw;
        const now = layout.squares({ size, transform: b })[0].yaw;
        if (offTurn(was - turn.angle - now) > 1e-6) {
          out.push(`${a} to ${b}: the squares at ${now}, rode to ${was}`);
        }
      })
    );
    if (turns !== 12) {
      out.push(`${turns} turns`);
    }
    if (!minis) {
      out.push("no mini pieces");
    }
    // Walls lean as they did, whatever the transform
    TRANSFORMS.forEach((transform) =>
      place(transform)
        .filter((p) => p.kind === "wall")
        .forEach((p) => {
          if (p.yaw !== dimensions.WALL_YAW[p.color]) {
            out.push(`${transform}: wall ${p.id} at ${p.yaw}`);
          }
        })
    );
    return out;
  });
  expect(failures).toEqual([]);
});

// A flat or capstone keeps its yaw (carryYaws) but for the turns it rides:
// "consistent" is that after any changes, its yaw is the one it started
// with (or had in the reserve) less the angles of the turns it rode on the
// board, a quarter turn's multiple
test("a flat or capstone keeps its yaw but for the turns it rides", async ({
  page,
}) => {
  // White's flat on c3 and capstone on b2, black's wall on d4
  await loadPTN(page, '[Size "5"]\n[TPS "x5/x3,2S,x/x2,1,x2/x,1C,x3/x5 1 4"]');
  const failures = await page.evaluate(async () => {
    const { layout } = await window.app.$scene3d();
    const { state, dispatch } = window.app.$store;
    const place = (transform) =>
      layout.pieceTransforms({
        pieces: state.game.board.pieces,
        config: state.game.config,
        transform,
        showUnplayed: true,
      });
    const byId = (list) => new Map(list.map((p) => [p.id, p]));
    const offTurn = (yaw) =>
      Math.abs(yaw - 2 * Math.PI * Math.round(yaw / (2 * Math.PI)));
    const offQuarter = (yaw) => {
      const quarters = (2 * yaw) / Math.PI;
      return Math.abs(quarters - Math.round(quarters));
    };
    const out = [];
    // With nothing kept, each keeps pieceTransforms'
    const fresh = layout.carryYaws(place([1, 0]), new Map());
    if (JSON.stringify(fresh) !== JSON.stringify(place([1, 0]))) {
      out.push("nothing kept: not pieceTransforms'");
    }
    // A turn, a flip, a move, a placement from the reserve, then the flip
    // and the turn undone: each step's yaws carried from the last, each
    // piece's wanted yaw its own less the turns it rode
    let last = place([0, 0]);
    const wanted = new Map(last.map((p) => [p.id, p.yaw]));
    let at = [0, 0];
    const step = async (label, to, act) => {
      const turn = layout.boardTurn(at, to);
      if (act) await act();
      const next = layout.carryYaws(place(to), byId(last), turn);
      const before = byId(last);
      next.forEach((p) => {
        if (p.kind === "wall") {
          if (p.yaw !== Math.PI / 4 && p.yaw !== -Math.PI / 4) {
            out.push(`${label}: wall ${p.id} at ${p.yaw}`);
          }
          return;
        }
        const was = before.get(p.id);
        if (turn && turn.kind === "turn" && p.square && was.square) {
          wanted.set(p.id, wanted.get(p.id) - turn.angle);
        }
        if (offQuarter(p.yaw) > 1e-9) {
          out.push(`${label}: ${p.id} at ${p.yaw}, not a quarter's multiple`);
        }
        if (offTurn(p.yaw - wanted.get(p.id)) > 1e-9) {
          out.push(`${label}: ${p.id} at ${p.yaw}, not ${wanted.get(p.id)}`);
        }
      });
      last = next;
      at = to;
    };
    await step("a quarter turn", [1, 0]);
    await step("a flip", [1, 1]);
    await step("a move", [1, 1], () => dispatch("game/INSERT_PLY", "c3>"));
    await step("a placement", [1, 1], () => dispatch("game/INSERT_PLY", "a5"));
    await step("the flip undone", [1, 0]);
    await step("the turn undone", [0, 0]);
    // White's flat and capstone rode the turn and back: as they started
    last
      .filter((p) => p.color === 1 && p.square && p.kind !== "wall")
      .forEach((p) => {
        if (offTurn(p.yaw) > 1e-9) {
          out.push(`at the end: ${p.id} at ${p.yaw}, not 0`);
        }
      });
    return out;
  });
  expect(failures).toEqual([]);
});

// Each square's ring as the game numbers it (Game/Board/Square.js): 1 at the
// edge, counting inward
test("each square's ring is the game's", async ({ page }) => {
  for (let size = 3; size <= 8; size++) {
    await loadPTN(page, `[Size "${size}"]`);
    const { game, scene } = await page.evaluate(async (size) => {
      const { layout } = await window.app.$scene3d();
      const game = {};
      Object.values(window.app.$store.state.game.board.squares).forEach(
        (square) => (game[square.static.coord] = square.static.ring)
      );
      const scene = {};
      layout
        .squares({ size, transform: [1, 1] })
        .forEach((square) => (scene[square.coord] = square.ring));
      return { game, scene };
    }, size);
    expect(Object.keys(scene), `${size}`).toHaveLength(size * size);
    expect(scene, `${size}`).toEqual(game);
  }
});

// Which ring a square shows, as Square.vue's ring: counted from the centre
// with fromCenter, and none past the theme's count
test("a square shows its ring as the 2D board does", async ({ page }) => {
  const failures = await page.evaluate(async () => {
    const { layout } = await window.app.$scene3d();
    // Square.vue's ring, with a ring of `ring` on a board of `size`
    const twoD = (ring, size, { fromCenter, rings }) => {
      if (fromCenter) ring = Math.round(size / 2) - ring + 1;
      return ring > rings ? 0 : ring;
    };
    const failures = [];
    for (let size = 3; size <= 8; size++) {
      for (let ring = 1; ring <= Math.ceil(size / 2); ring++) {
        for (const fromCenter of [false, true]) {
          for (let rings = 0; rings <= 4; rings++) {
            const shown = layout.shownRing(ring, size, {
              fromCenter,
              count: rings,
            });
            const expected = twoD(ring, size, { fromCenter, rings });
            if (shown !== expected) {
              failures.push({ size, ring, fromCenter, rings, shown, expected });
            }
          }
        }
      }
    }
    return failures;
  });
  expect(failures).toEqual([]);
  // The centre counted as ring 1, and the theme's count as the cap
  const shown = (ring, size, rings) =>
    page.evaluate(
      async (args) => (await window.app.$scene3d()).layout.shownRing(...args),
      [ring, size, rings]
    );
  expect(await shown(3, 6, { fromCenter: true, count: 4 })).toBe(1);
  expect(await shown(1, 6, { fromCenter: true, count: 4 })).toBe(3);
  expect(await shown(1, 7, { fromCenter: true, count: 4 })).toBe(4);
  expect(await shown(3, 6, { fromCenter: false, count: 2 })).toBe(0);
  expect(await shown(1, 6, { fromCenter: true, count: 2 })).toBe(0);
  expect(await shown(1, 6, {})).toBe(0);
});

test("boardTurn says how each square moves", async ({ page }) => {
  const failures = await page.evaluate(async () => {
    const { layout } = await window.app.$scene3d();
    const transforms = [];
    for (let r = 0; r < 4; r++) {
      for (let f = 0; f < 2; f++) {
        transforms.push([r, f]);
      }
    }
    const rotate = ([x, z], a) => [
      x * Math.cos(a) - z * Math.sin(a),
      x * Math.sin(a) + z * Math.cos(a),
    ];
    const reflect = ([x, z], [nx, nz]) => {
      const d = x * nx + z * nz;
      return [x - 2 * d * nx, z - 2 * d * nz];
    };
    const failures = [];
    transforms.forEach((from) => {
      transforms.forEach((to) => {
        const label = `${from} -> ${to}`;
        const turn = layout.boardTurn(from, to);
        const equal = from[0] === to[0] && from[1] === to[1];
        if (equal) {
          if (turn !== null) failures.push(`${label}: not null`);
          return;
        }
        if (!turn) {
          failures.push(`${label}: null`);
          return;
        }
        const kind = from[1] === to[1] ? "turn" : "flip";
        if (turn.kind !== kind) {
          failures.push(`${label}: ${turn.kind}, not ${kind}`);
          return;
        }
        const after = {};
        layout
          .squares({ size: 5, transform: to })
          .forEach((s) => (after[s.coord] = [s.x, s.z]));
        layout.squares({ size: 5, transform: from }).forEach((s) => {
          const p =
            kind === "turn"
              ? rotate([s.x, s.z], turn.angle)
              : reflect([s.x, s.z], turn.normal);
          const q = after[s.coord];
          if (Math.abs(p[0] - q[0]) > 1e-9 || Math.abs(p[1] - q[1]) > 1e-9) {
            failures.push(`${label}: ${s.coord} at ${p}, not ${q}`);
          }
        });
      });
    });
    return failures;
  });
  expect(failures).toEqual([]);
});

test("a turned board shows the same picture, turned", async ({ page }) => {
  // Each square keeps its place in the list and its colour, so the squares
  // as a turn leaves them, turned back, are the squares before it
  const failures = await page.evaluate(async () => {
    const { layout } = await window.app.$scene3d();
    const failures = [];
    for (let size = 3; size <= 8; size++) {
      for (let r = 0; r < 4; r++) {
        for (let f = 0; f < 2; f++) {
          for (let k = 1; k < 4; k++) {
            const from = [r, f];
            const to = [(r + k) % 4, f];
            const { angle } = layout.boardTurn(from, to);
            const before = layout.squares({ size, transform: from });
            const after = layout.squares({ size, transform: to });
            before.forEach((s, i) => {
              const x = s.x * Math.cos(angle) - s.z * Math.sin(angle);
              const z = s.x * Math.sin(angle) + s.z * Math.cos(angle);
              const a = after[i];
              if (
                a.coord !== s.coord ||
                a.dark !== s.dark ||
                Math.abs(a.x - x) > 1e-9 ||
                Math.abs(a.z - z) > 1e-9
              ) {
                failures.push(`${size} ${from} -> ${to}: ${s.coord}`);
              }
            });
          }
        }
      }
    }
    return failures;
  });
  expect(failures).toEqual([]);
});

test("a turning board lifts just clear of what its corners sweep", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { dimensions, layout } = await window.app.$scene3d();
    const { FLAT_THICKNESS, LIP, PIECE_HEIGHT } = dimensions;
    const flats = (id, x, z, n) =>
      new Array(n).fill(0).map((_, i) => ({
        id: `${id}${i}`,
        color: 1,
        kind: "flat",
        x,
        y: i * FLAT_THICKNESS,
        z,
        yaw: 0,
      }));
    const board = [...flats("a", -2.5, 2.5, 5), ...flats("b", 0.5, 0.5, 9)];
    // 3.5 from the centre of a 6×6 board, whose corners sweep 4.24 from it
    const inside = flats("in", 3.5, -1.25, 6);
    // Its nearest corner 4.6 from the centre
    const outside = flats("out", 4.25, 2.5, 12);
    // Its nearest corner just inside the circle
    const edge = flats("edge", 4.25, 1.25, 3);
    const lift = (list) => layout.turnLift(6, list);
    return {
      // The lift clears the underside of the body, this far below its squares
      clearance: layout.TURN_CLEARANCE + dimensions.BODY_THICKNESS,
      lip: LIP,
      empty: lift(board),
      none: lift([]),
      inside: lift([...board, ...inside]),
      insideTop: 5 * FLAT_THICKNESS + PIECE_HEIGHT.flat,
      outside: lift([...board, ...outside]),
      edge: lift([...board, ...outside, ...edge]),
      edgeTop: 2 * FLAT_THICKNESS + PIECE_HEIGHT.flat,
    };
  });
  // Nothing beside the board: just clear of the frame's lip
  expect(result.empty).toBeCloseTo(result.lip + result.clearance, 9);
  expect(result.none).toBeCloseTo(result.lip + result.clearance, 9);
  // A tall stack where the corners pass: its top
  expect(result.inside).toBeCloseTo(result.insideTop + result.clearance, 9);
  // A taller one beyond them doesn't count
  expect(result.outside).toBeCloseTo(result.lip + result.clearance, 9);
  // One that the corners only just reach does
  expect(result.edge).toBeCloseTo(result.edgeTop + result.clearance, 9);
});

const MIDGAME =
  '[Size "6"]\n\n1. a1 f6 2. c3 d4 3. c4 c5 4. Cb2 Sd3 5. c3+ c3 6. 2c4+ b5';

test("pieces sit where the 2.5D board puts them", async ({ page }) => {
  const CASES = [
    // Stacks of two and three, a capstone and a wall, under each transform
    [MIDGAME, [0, 0]],
    [MIDGAME, [1, 0]],
    [MIDGAME, [2, 1]],
    [MIDGAME, [3, 1]],
    ['[Size "3"]\n\n1. a1 c3 2. b2', [0, 0]], // no capstones
    ['[Size "8"]\n\n1. a1 h8 2. Cd4 Ce5', [1, 0]], // two capstones each
    ['[Size "6"]\n[Opening "no-swap"]\n\n1. a1 f6 2. b2', [0, 0]],
    ['[Size "6"]\n[Opening "double black stack"]\n\n1. a1', [2, 1]],
    ['[Size "5"]\n[Opening "double black stack"]', [0, 0]],
  ];
  await setUI(page, "unplayedPieces", true);
  await setUI(page, "board25D", true);
  await setUI(page, "board3D", true);
  for (const [ptn, transform] of CASES) {
    const label = `${ptn.split("\n\n")[0]} ${transform}`;
    await loadPTN(page, ptn);
    await setUI(page, "boardTransform", transform);
    const result = await page.evaluate(async () => {
      const { layout, dimensions } = await window.app.$scene3d();
      const { state } = window.app.$store;
      const { pieces } = state.game.board;
      const { config } = state.game;
      const S = config.size;
      const walk = (vm) =>
        vm.$options.name === "Board"
          ? vm
          : vm.$children.map(walk).find(Boolean);
      const board = walk(window.app);
      const list = layout.pieceTransforms({
        pieces,
        config,
        transform: state.ui.boardTransform,
        showUnplayed: true,
      });
      const wrong = [];
      for (const p of list) {
        const piece = pieces[p.id];
        const style = board.$refs[p.id][0].$el.style;
        const [x, y, z] = ["--x", "--y", "--z"].map((name) =>
          parseFloat(style.getPropertyValue(name))
        );
        const col = x / 100,
          row = -y / 100,
          level = Math.round(z * 5);
        // An unplayed capstone stands CAP_HEIGHT on the one below it
        const height =
          !piece.square && piece.isCapstone
            ? level * dimensions.CAP_HEIGHT
            : level * dimensions.FLAT_THICKNESS;
        const off = Math.max(
          Math.abs(p.x + (S - 1) / 2 - col),
          Math.abs((S - 1) / 2 - p.z - row),
          Math.abs(p.y - height)
        );
        if (!(off < 1e-9) || p.color !== piece.color) {
          wrong.push({ ...p, col, row, level });
        }
      }
      return {
        ids: list.map((p) => p.id).sort(),
        keys: Object.keys(pieces).sort(),
        wrong,
      };
    });
    expect(result.keys.length, label).toBeGreaterThan(0);
    expect(result.ids, label).toEqual(result.keys); // each piece once
    expect(result.wrong, label).toEqual([]);
  }
});

// In a double black stack, player 2's column holds player 1's lent flat but
// has given two away, which leaves two empty places under it
test("no unplayed piece floats in a double black stack game", async ({
  page,
}) => {
  test.setTimeout(120000);
  await setUI(page, "unplayedPieces", true);
  for (let size = 3; size <= 8; size++) {
    for (const plies of ["", "1. a1", "1. a1 b2 2. b1"]) {
      const label = `${size}x${size} "${plies}"`;
      await loadPTN(
        page,
        `[Size "${size}"]\n[Opening "double black stack"]\n\n${plies}`
      );
      const floating = await page.evaluate(async () => {
        const { layout, dimensions } = await window.app.$scene3d();
        const { state } = window.app.$store;
        const { pieces } = state.game.board;
        const piles = {};
        layout
          .pieceTransforms({
            pieces,
            config: state.game.config,
            transform: [0, 0],
            showUnplayed: true,
          })
          .filter((p) => !pieces[p.id].square)
          .forEach((p) => {
            const key = p.x.toFixed(6) + "," + p.z.toFixed(6);
            (piles[key] = piles[key] || []).push(p);
          });
        const wrong = [];
        Object.values(piles).forEach((pile) => {
          let top = 0;
          pile
            .sort((a, b) => a.y - b.y)
            .forEach((p) => {
              if (Math.abs(p.y - top) > 1e-9) {
                wrong.push({ id: p.id, y: p.y, top });
              }
              top = p.y + dimensions.PIECE_HEIGHT[p.kind];
            });
        });
        return wrong;
      });
      expect(floating, label).toEqual([]);
    }
  }
});

test("odd games still place every piece", async ({ page }) => {
  await loadPTN(page, '[Size "5"]\n[Flats "12"]\n[Caps "3"]\n\n1. a1 e5');
  const list = await page.evaluate(async () => {
    const { layout } = await window.app.$scene3d();
    const { state } = window.app.$store;
    const args = {
      pieces: state.game.board.pieces,
      config: state.game.config,
      transform: [0, 0],
    };
    return {
      all: layout.pieceTransforms({ ...args, showUnplayed: true }),
      played: layout.pieceTransforms({ ...args, showUnplayed: false }),
    };
  });
  expect(list.all).toHaveLength(30);
  expect(
    list.all.every((p) => [p.x, p.y, p.z, p.yaw].every(Number.isFinite))
  ).toBe(true);
  // Three capstones stand on each other at the far end of white's column
  expect(
    list.all
      .filter((p) => p.kind === "cap" && p.color === 1)
      .map((p) => [p.x, p.y, p.z])
      .sort((a, b) => a[1] - b[1])
  ).toEqual([
    [3, 0, -2],
    [3, 0.5, -2],
    [3, 1, -2],
  ]);
  expect(list.played.map((p) => p.id).sort()).toEqual(["1f1", "2f1"]);
});

test("walls lean each player's way, and a tall stack is simply tall", async ({
  page,
}) => {
  await loadPTN(page, '[Size "3"]\n\n1. a1 c3 2. b2 Sa3');
  const list = await page.evaluate(async () => {
    const { layout } = await window.app.$scene3d();
    const { state } = window.app.$store;
    // A stack no size-3 game could carry: seven of white's flats on b2
    const pieces = { ...state.game.board.pieces };
    Object.keys(pieces)
      .filter((id) => /^1f/.test(id))
      .slice(0, 7)
      .forEach(
        (id, z) =>
          (pieces[id] = {
            ...pieces[id],
            square: "b2",
            x: 1,
            y: 1,
            z,
            isImmovable: z < 4,
          })
      );
    return layout.pieceTransforms({
      pieces,
      config: state.game.config,
      transform: [0, 0],
      showUnplayed: false,
    });
  });
  const wall = list.find((p) => p.kind === "wall");
  expect(wall).toMatchObject({
    color: 2,
    x: -1,
    z: -1,
    y: 0,
    yaw: -Math.PI / 4,
  });
  expect(
    list
      .filter((p) => p.x === 0 && p.z === 0)
      .map((p) => p.y)
      .sort((a, b) => a - b)
  ).toEqual([0, 0.1875, 0.375, 0.5625, 0.75, 0.9375, 1.125]);
});

test("each piece's contact shade is its footprint", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b1 e6 3. Cc3 Sd4');
  const result = await page.evaluate(async () => {
    const { layout } = await window.app.$scene3d();
    const { state } = window.app.$store;
    const { pieces } = state.game.board;
    const placements = layout.pieceTransforms({
      pieces,
      config: state.game.config,
      transform: [0, 0],
      showUnplayed: true,
    });
    const shades = layout.contactShades(placements);
    const on = (square) => {
      const id = Object.keys(pieces).find((id) => pieces[id].square === square);
      return {
        placement: placements.find((p) => p.id === id),
        shade: shades.find((s) => s.id === id),
      };
    };
    // A flat waiting in a reserve stack, on another
    const stacked = placements.find((p) => p.kind === "flat" && p.y > 0);
    return {
      stacked: shades.find((s) => s.id === stacked.id),
      stackedY: stacked.y,
      // A flat above the board with nothing under it has no shade
      floating: layout.contactShades([
        { ...stacked, id: "floating", x: 10, z: 10 },
      ]),
      bottomIds: placements.filter((p) => p.y === 0).map((p) => p.id),
      shadeIds: shades.map((s) => s.id),
      b1: on("b1"),
      c3: on("c3"),
      d4: on("d4"),
    };
  });
  // Only the pieces resting on the board or the table
  expect(result.shadeIds).toEqual(result.bottomIds);
  expectClose(
    result.b1.shade,
    // Above the board style's shapes, which lie 0.001 above the squares
    { x: -1.5, y: 0.0015, z: 2.5, width: 0.5, depth: 0.5, radius: 0.05 },
    6,
    "b1"
  );
  expectClose(
    result.c3.shade,
    { width: 0.5, depth: 0.5, radius: 0.25 },
    6,
    "c3"
  );
  // A piece on another has the stack contact instead
  expect(result.stackedY).toBeGreaterThan(0);
  expect(result.stacked).toBe(undefined);
  expect(result.floating).toEqual([]);
  expect(result.d4.placement.kind).toBe("wall");
  expectClose(
    result.d4.shade,
    {
      width: 0.1875,
      depth: 0.5,
      radius: 0.05,
      yaw: result.d4.placement.yaw,
    },
    6,
    "d4"
  );
});

test("only the bottom piece of a stack has a board contact shade", async ({
  page,
}) => {
  await loadPTN(page, '[Size "6"]\n[TPS "x6/x6/x6/x2,121,x3/x6/x6 1 10"]');
  const shades = await page.evaluate(async () => {
    const { layout } = await window.app.$scene3d();
    const { state } = window.app.$store;
    const placements = layout.pieceTransforms({
      pieces: state.game.board.pieces,
      config: state.game.config,
      transform: [0, 0],
      showUnplayed: false,
    });
    return {
      pieces: placements.length,
      shades: layout.contactShades(placements).map((s) => s.y),
    };
  });
  expect(shades.pieces).toBe(3);
  // One, on the board
  expect(shades.shades).toEqual([0.0015]);
});

test("the pieces buried past the carry limit fade, and take and give no shade", async ({
  page,
}) => {
  // 5×5: a stack of 7 (two past the carry limit) on a5, 9 (four past) on
  // b5, 5 (at it) on c5
  await loadPTN(
    page,
    '[Size "5"]\n[TPS "2121212,212121212,12121,x2/x5/x5/x5/x5 1 12"]'
  );
  const result = await page.evaluate(async () => {
    const { layout } = await window.app.$scene3d();
    const { state } = window.app.$store;
    const { pieces } = state.game.board;
    const place = (fade) =>
      layout.pieceTransforms({
        pieces,
        config: state.game.config,
        transform: [0, 0],
        showUnplayed: true,
        buried: fade ? "fade" : "full",
      });
    const on = place(true);
    const off = place(false);
    const byLevel = (list, square) =>
      Object.keys(pieces)
        .filter((id) => pieces[id].square === square)
        .sort((a, b) => pieces[a].z - pieces[b].z)
        .map((id) => list.find((p) => p.id === id));
    const shades = layout.contactShades(on);
    const shaded = (square) =>
      byLevel(on, square).map((p) => shades.some((s) => s.id === p.id));
    return {
      // As the 2.5D board fades them: by the piece's own isImmovable
      immovable: Object.keys(pieces)
        .filter((id) => pieces[id].square && pieces[id].isImmovable)
        .sort(),
      faded: on
        .filter((p) => p.faded)
        .map((p) => p.id)
        .sort(),
      fadedOff: off.filter((p) => "faded" in p).length,
      a5: byLevel(on, "a5").map((p) => Boolean(p.faded)),
      b5: byLevel(on, "b5").map((p) => Boolean(p.faded)),
      c5: byLevel(on, "c5").map((p) => Boolean(p.faded)),
      // Off, the placements are as they were
      same:
        JSON.stringify(off) ===
        JSON.stringify(
          layout.pieceTransforms({
            pieces,
            config: state.game.config,
            transform: [0, 0],
            showUnplayed: true,
          })
        ),
      shades: { a5: shaded("a5"), b5: shaded("b5"), c5: shaded("c5") },
      others: layout.contactShades(off).length - shades.length,
    };
  });
  expect(result.faded).toEqual(result.immovable);
  expect(result.a5).toEqual([true, true, false, false, false, false, false]);
  expect(result.b5).toEqual([
    ...[true, true, true, true],
    ...[false, false, false, false, false],
  ]);
  expect(result.c5).toEqual([false, false, false, false, false]);
  expect(result.fadedOff).toBe(0);
  expect(result.same).toBe(true);
  // Only a stack's bottom piece has a shade, and not when it is faded
  expect(result.shades).toEqual({
    a5: [false, false, false, false, false, false, false],
    b5: [false, false, false, false, false, false, false, false, false],
    c5: [true, false, false, false, false],
  });
  // and every other shade is as without fading: a5's and b5's bottom pieces
  expect(result.others).toBe(2);
});

test("buried pieces drawn mini lie small beside their stack, as in 2D", async ({
  page,
}) => {
  // 5×5: 7 on a5 (two buried), 17 on b5 (twelve buried, of which 2D hides
  // the lowest two: it shows 10 more than the board's size), 5 on c5
  await loadPTN(
    page,
    '[Size "5"]\n[TPS "2121212,12121212121212121,12121,x2/x5/x5/x5/x5 1 12"]'
  );
  const result = await page.evaluate(async () => {
    const s = await window.app.$scene3d();
    const { layout, dimensions } = s;
    const { state } = window.app.$store;
    const { pieces } = state.game.board;
    const place = (buried) =>
      layout.pieceTransforms({
        pieces,
        config: state.game.config,
        transform: [0, 0],
        showUnplayed: false,
        buried,
      });
    const squares = layout.squares({ size: 5, transform: [0, 0] });
    const at = (coord) => squares.find((q) => q.coord === coord);
    // Each square's pieces, bottom up, as [dx, y, dz, scale, mini, faded]
    // from the square's centre, or null for one left out
    const levels = (list, coord) =>
      Object.keys(pieces)
        .filter((id) => pieces[id].square === coord)
        .sort((a, b) => pieces[a].z - pieces[b].z)
        .map((id) => {
          const p = list.find((q) => q.id === id);
          if (!p) return null;
          const r = (v) => Math.round(v * 10000) / 10000;
          return [
            r(p.x - at(coord).x),
            r(p.y),
            r(p.z - at(coord).z),
            p.scale === undefined ? 1 : p.scale,
            Boolean(p.mini),
            Boolean(p.faded),
          ];
        });
    const all = {};
    ["mini", "full", "fade"].forEach((buried) => {
      const list = place(buried);
      all[buried] = {
        a5: levels(list, "a5"),
        b5: levels(list, "b5"),
        c5: levels(list, "c5"),
        shades: layout
          .contactShades(list)
          .map(({ x, z, width, depth, radius }) => [
            Math.round(
              (x - at(list.find((p) => p.x === x && p.z === z).square).x) * 1000
            ) / 1000,
            width,
            depth,
            radius,
          ]),
      };
    });
    return {
      all,
      FLAT_THICKNESS: dimensions.FLAT_THICKNESS,
      MINI: layout.MINI_SCALE,
    };
  });
  const { all, FLAT_THICKNESS, MINI } = result;
  const r = (v) => Math.round(v * 10000) / 10000;
  // A mini piece: 15% of a square wide, centred 82.5% across the square
  // and 29% up it (2D's lowest bar: 75% to 90% across, 25% to 33% up)
  expect(MINI).toBeCloseTo(0.3, 10);
  const mini = (level) => [
    0.325,
    r(level * FLAT_THICKNESS * MINI),
    0.21,
    MINI,
    true,
    false,
  ];
  const piece = (level) => [0, r(level * FLAT_THICKNESS), 0, 1, false, false];
  // a5: the two buried mini beside it, the five above them from the board
  expect(all.mini.a5).toEqual([
    mini(0),
    mini(1),
    ...[0, 1, 2, 3, 4].map(piece),
  ]);
  // b5: the lowest two left out, the next ten mini, the five from the board
  expect(all.mini.b5).toEqual([
    null,
    null,
    ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(mini),
    ...[0, 1, 2, 3, 4].map(piece),
  ]);
  // c5, at the carry limit, as it ever was
  expect(all.mini.c5).toEqual([0, 1, 2, 3, 4].map(piece));
  // Full size: one pile, every piece where its level puts it
  expect(all.full.a5).toEqual([0, 1, 2, 3, 4, 5, 6].map(piece));
  expect(all.full.b5).toEqual([...Array(17).keys()].map(piece));
  // Faded: the same pile, the buried faded
  expect(all.fade.a5).toEqual(
    [0, 1, 2, 3, 4, 5, 6].map((level) => {
      const p = piece(level);
      p[5] = level < 2;
      return p;
    })
  );
  // Each pile's bottom piece has a shade its own size: the minis' small
  expect(all.mini.shades.sort()).toEqual(
    [
      [0, 0.5, 0.5, 0.05],
      [0, 0.5, 0.5, 0.05],
      [0, 0.5, 0.5, 0.05],
      [0.325, 0.15, 0.15, 0.015],
      [0.325, 0.15, 0.15, 0.015],
    ].sort()
  );
});

test("selected pieces are lifted", async ({ page }) => {
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5 2. c3 Sc4 3. Cd3 a2 4. d3< b2');
  // The placements as the store has them now, with the lift's size
  const place = () =>
    page.evaluate(async () => {
      const { layout, dimensions } = await window.app.$scene3d();
      const { state } = window.app.$store;
      return {
        lift: dimensions.SELECTED_LIFT,
        thickness: dimensions.FLAT_THICKNESS,
        list: layout.pieceTransforms({
          pieces: state.game.board.pieces,
          config: state.game.config,
          transform: [0, 0],
          showUnplayed: true,
        }),
      };
    });
  const dispatch = (type, payload) =>
    page.evaluate(
      ([type, payload]) => window.app.$store.dispatch(type, payload),
      [type, payload]
    );
  const before = await place();
  const { lift, thickness } = before;
  // Three flat thicknesses
  expect(lift).toBeCloseTo(3 * thickness, 10);
  expect(before.list.filter((p) => "lifted" in p)).toEqual([]);

  await dispatch("game/SELECT_SQUARE", { square: "c3" });
  const held = await place();
  const c3 = held.list
    .filter((p) => p.square === "c3")
    .sort((a, b) => a.y - b.y);
  expect(c3.map((p) => p.y)).toEqual([lift, thickness + lift]);
  expect(c3.map((p) => p.lifted)).toEqual([true, true]);
  // Everything else as it was, with no `lifted`
  const others = (list) => list.filter((p) => p.square !== "c3");
  expect(others(held.list)).toEqual(others(before.list));

  await dispatch("game/CANCEL_MOVE");
  expect((await place()).list).toEqual(before.list);
  await dispatch("game/SELECT_PIECE", { type: "flat" });
  const chosen = await place();
  const next = await page.evaluate(() =>
    window.app.$store.state.game.selected.pieces.map((p) => p.id)
  );
  const lifted = chosen.list.filter((p) => p.lifted);
  expect(lifted.length).toBe(1);
  expect(lifted[0]).toMatchObject({ color: 1, kind: "flat", square: null });
  const rest = before.list.find((p) => p.id === lifted[0].id);
  expect(lifted[0].y).toBeCloseTo(rest.y + lift, 10);
  expect({ ...lifted[0], y: rest.y, lifted: undefined }).toEqual({
    ...rest,
    lifted: undefined,
  });
  expect(chosen.list.filter((p) => !p.lifted)).toEqual(
    before.list.filter((p) => p.id !== lifted[0].id)
  );
  // The piece lifted is the one chosen
  expect(next).toEqual([lifted[0].id]);
  await dispatch("game/CANCEL_MOVE");
});

test("a wall on top of a stack in hand is lifted with it", async ({ page }) => {
  // e1: black's flat under white's wall, white to move
  await loadPTN(page, '[Size "5"]\n[TPS "x5/x5/x5/x5/x4,21S 1 3"]');
  const place = () =>
    page.evaluate(async () => {
      const { layout, dimensions } = await window.app.$scene3d();
      const { state } = window.app.$store;
      return {
        lift: dimensions.SELECTED_LIFT,
        thickness: dimensions.FLAT_THICKNESS,
        e1: layout
          .pieceTransforms({
            pieces: state.game.board.pieces,
            config: state.game.config,
            transform: [0, 0],
            showUnplayed: true,
          })
          .filter((p) => p.square === "e1")
          .sort((a, b) => a.y - b.y),
      };
    });
  const before = await place();
  await page.evaluate(() =>
    window.app.$store.dispatch("game/SELECT_SQUARE", { square: "e1" })
  );
  const { e1, lift, thickness } = await place();
  try {
    expect(e1.map((p) => p.kind)).toEqual(["flat", "wall"]);
    expect(e1.map((p) => p.lifted)).toEqual([true, true]);
    expect(e1.map((p) => p.y)).toEqual([lift, thickness + lift]);
    // Lifted straight up: the wall keeps its place and lean
    e1.forEach((p, i) => {
      const { y, lifted, ...rest } = p;
      const { y: was, ...then } = before.e1[i];
      expect(rest).toEqual(then);
      expect(y).toBeCloseTo(was + lift, 10);
    });
  } finally {
    await page.evaluate(() => window.app.$store.dispatch("game/CANCEL_MOVE"));
  }
});

test("a lifted stack taller than the carry limit leaves its buried pieces", async ({
  page,
}) => {
  // 5×5: seven on a5, white's on top, white to move: five can be carried
  await loadPTN(page, '[Size "5"]\n[TPS "2121211,x4/x5/x5/x5/x5 1 12"]');
  await page.evaluate(() =>
    window.app.$store.dispatch("game/SELECT_SQUARE", { square: "a5" })
  );
  const result = await page.evaluate(async () => {
    const { layout, dimensions } = await window.app.$scene3d();
    const { state } = window.app.$store;
    const { pieces } = state.game.board;
    const byLevel = (list) =>
      Object.keys(pieces)
        .filter((id) => pieces[id].square === "a5")
        .sort((a, b) => pieces[a].z - pieces[b].z)
        .map((id) => list.find((p) => p.id === id))
        .map((p) => ({
          y: Math.round(p.y * 1e6) / 1e6,
          lifted: Boolean(p.lifted),
          faded: Boolean(p.faded),
          mini: Boolean(p.mini),
        }));
    const all = {};
    ["fade", "mini", "full"].forEach((buried) => {
      const list = layout.pieceTransforms({
        pieces,
        config: state.game.config,
        transform: [0, 0],
        showUnplayed: false,
        buried,
      });
      all[buried] = {
        levels: byLevel(list),
        // The board's contact shades: none under a lifted piece
        shaded: layout
          .contactShades(list)
          .map((s) => s.id)
          .filter((id) => pieces[id].square === "a5"),
      };
    });
    return {
      all,
      selected: state.game.selected.pieces.length,
      lift: dimensions.SELECTED_LIFT,
      thickness: dimensions.FLAT_THICKNESS,
      miniScale: layout.MINI_SCALE,
    };
  });
  await page.evaluate(() => window.app.$store.dispatch("game/CANCEL_MOVE"));
  const { all, lift, thickness, miniScale } = result;
  const r = (v) => Math.round(v * 1e6) / 1e6;
  expect(result.selected).toBe(5);
  const held = (level) => ({
    y: r(level * thickness + lift),
    lifted: true,
    faded: false,
    mini: false,
  });
  // Faded: the two buried stay where they are, faded; the five above rise
  expect(all.fade.levels).toEqual([
    { y: 0, lifted: false, faded: true, mini: false },
    { y: r(thickness), lifted: false, faded: true, mini: false },
    ...[2, 3, 4, 5, 6].map(held),
  ]);
  // Mini: the two buried lie small beside the square; the five rise from
  // the board
  expect(all.mini.levels).toEqual([
    { y: 0, lifted: false, faded: false, mini: true },
    { y: r(thickness * miniScale), lifted: false, faded: false, mini: true },
    ...[0, 1, 2, 3, 4].map(held),
  ]);
  // Full: the two below stay, the five above rise
  expect(all.full.levels).toEqual([
    { y: 0, lifted: false, faded: false, mini: false },
    { y: r(thickness), lifted: false, faded: false, mini: false },
    ...[2, 3, 4, 5, 6].map(held),
  ]);
  // A lifted bottom piece has no shade on the board: in mini the five lift
  // off the board, and only the mini pile's bottom has one
  expect(all.mini.shaded.length).toBe(1);
  expect(all.fade.shaded).toEqual([]);
  expect(all.full.shaded.length).toBe(1);
});

// Stacking (stacking.js): the played pieces sit a little askew on their
// stacks, as if set down by hand; none at 0
const STACKING_POSITIONS = [
  [MIDGAME, [0, 0], "full"],
  [MIDGAME, [1, 0], "fade"],
  [MIDGAME, [3, 1], "mini"],
  [
    '[Size "5"]\n[TPS "2121212,12121212121212121,12121,x2/x,1S,x,2C,x/x,1C,x3/2S,x,2,1,x/x5 1 12"]',
    [2, 1],
    "mini",
  ],
  ['[Size "6"]\n[Opening "double black stack"]\n\n1. a1', [2, 1], "full"],
];

test("stacking 0 places every piece squarely", async ({ page }) => {
  for (const [ptn, transform, buried] of STACKING_POSITIONS) {
    await loadPTN(page, ptn);
    const [with0, without] = await page.evaluate(
      async ([transform, buried]) => {
        const { layout } = await window.app.$scene3d();
        const { state } = window.app.$store;
        const args = {
          pieces: state.game.board.pieces,
          config: state.game.config,
          transform,
          showUnplayed: true,
          buried,
        };
        return [
          layout.pieceTransforms({ ...args, stacking: 0 }),
          layout.pieceTransforms(args),
        ];
      },
      [transform, buried]
    );
    expect(without.length, ptn).toBeGreaterThan(0);
    expect(with0, `${ptn} ${transform} ${buried}`).toEqual(without);
  }
});

// Every square of a board of each size a 10-stack of mixed flats with a
// wall or capstone on top (ids as the game's, in order), as the store's
// pieces have them; `size` more than the board's size are buried
const TALL_BOARD = (size) => {
  const pieces = {};
  const counts = { 1: { flat: 0, cap: 0 }, 2: { flat: 0, cap: 0 } };
  const files = "abcdefgh";
  for (let rank = 0; rank < size; rank++) {
    for (let file = 0; file < size; file++) {
      for (let z = 0; z < 10; z++) {
        const color = ((file + rank + z) % 2) + 1;
        const top = z === 9;
        const cap = top && (file + 2 * rank) % 2 === 0;
        const type = cap ? "cap" : "flat";
        const index = counts[color][type]++;
        pieces[`${color}${cap ? "c" : "f"}${index + 1}`] = {
          color,
          type,
          index,
          square: files[file] + (rank + 1),
          x: file,
          y: rank,
          z,
          isCapstone: cap,
          isStanding: top && !cap,
          isImmovable: z < 10 - size,
          isSelected: false,
        };
      }
    }
  }
  return pieces;
};

test("stacking keeps a piece in its square and off its neighbours", async ({
  page,
}) => {
  const failures = await page.evaluate(async (TALL_BOARD) => {
    const { layout, stacking } = await window.app.$scene3d();
    const board = new Function(`return (${TALL_BOARD})`)();
    const { FOOTPRINTS } = layout;
    const out = [];
    let pieces = 0;
    let most = 0;
    for (let size = 3; size <= 8; size++) {
      for (const transform of [
        [0, 0],
        [1, 1],
      ]) {
        for (const buried of ["full", "mini"]) {
          const args = {
            pieces: board(size),
            config: { size, pieceCounts: { 1: {}, 2: {} } },
            transform,
            showUnplayed: false,
            buried,
          };
          const square = layout.pieceTransforms(args);
          const askew = layout.pieceTransforms({ ...args, stacking: 1 });
          const middle = new Map(
            layout.squares({ size, transform }).map((q) => [q.coord, q])
          );
          askew.forEach((p, i) => {
            const was = square[i];
            const label = `${size} ${transform} ${buried} ${p.id}`;
            if (p.mini) {
              return;
            }
            pieces++;
            const at = middle.get(p.square);
            const dx = p.x - at.x;
            const dz = p.z - at.z;
            if (Math.hypot(dx, dz) > stacking.JITTER_OFFSET + 1e-9) {
              out.push(`${label}: ${Math.hypot(dx, dz)} off its square`);
            }
            if (Math.abs(p.yaw - was.yaw) > stacking.JITTER_YAW + 1e-9) {
              out.push(`${label}: turned ${p.yaw - was.yaw}`);
            }
            // Its footprint, turned by its yaw, and where it is
            const { width: w, depth: d, radius: r } = FOOTPRINTS[p.kind];
            const c = Math.abs(Math.cos(p.yaw));
            const s = Math.abs(Math.sin(p.yaw));
            const hx = (w / 2 - r) * c + (d / 2 - r) * s + r;
            const hz = (w / 2 - r) * s + (d / 2 - r) * c + r;
            const reach = Math.max(hx + Math.abs(dx), hz + Math.abs(dz));
            most = Math.max(most, reach);
            if (reach > 0.2969) {
              out.push(`${label}: reaches ${reach}`);
            }
            // Beside a mini pile, its box (motion.js's) is clear of it
            if (buried === "mini") {
              const across = p.kind === "wall" ? 0.09375 : 0.25;
              const box = p.kind === "cap" ? 0.25 : across * c + 0.25 * s;
              if (dx + box > 0.25 + 1e-9) {
                out.push(`${label}: reaches into its mini pile`);
              }
            }
          });
        }
      }
    }
    if (pieces < 1000) {
      out.push(`only ${pieces} pieces`);
    }
    // Pieces of neighbouring squares keep 0.40 apart
    if (1 - 2 * most < 0.4) {
      out.push(`neighbours ${1 - 2 * most} apart`);
    }
    return out;
  }, TALL_BOARD.toString());
  expect(failures).toEqual([]);
});

test("a piece keeps its place on its stack wherever it goes", async ({
  page,
}) => {
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5');
  const result = await page.evaluate(async () => {
    const { layout } = await window.app.$scene3d();
    const { state } = window.app.$store;
    const config = state.game.config;
    const pieces = state.game.board.pieces;
    const id = Object.keys(pieces).find((key) => pieces[key].square === "a1");
    const moved = { ...pieces, [id]: { ...pieces[id], square: "b1", x: 1 } };
    const middle = new Map(
      layout
        .squares({ size: config.size, transform: [0, 0] })
        .map((q) => [q.coord, q])
    );
    const placeOf = (list, stacking) =>
      layout
        .pieceTransforms({
          pieces: list,
          config,
          transform: [0, 0],
          showUnplayed: false,
          stacking,
        })
        .find((p) => p.id === id);
    const offset = (list) => {
      const square = placeOf(list, 0);
      const askew = placeOf(list, 1);
      const at = middle.get(askew.square);
      return {
        square: askew.square,
        dx: Math.round((askew.x - at.x) * 1e9) / 1e9,
        dz: Math.round((askew.z - at.z) * 1e9) / 1e9,
        turn: Math.round((askew.yaw - square.yaw) * 1e9) / 1e9,
      };
    };
    return [offset(pieces), offset(moved)];
  });
  const [a1, b1] = result;
  expect(a1.square).toBe("a1");
  expect(b1.square).toBe("b1");
  expect(Math.hypot(a1.dx, a1.dz) + Math.abs(a1.turn)).toBeGreaterThan(0);
  expect({ ...b1, square: "a1" }).toEqual(a1);
});

test("unplayed and mini pieces sit squarely at any stacking", async ({
  page,
}) => {
  await loadPTN(
    page,
    '[Size "5"]\n[TPS "2121212,12121212121212121,12121,x2/x5/x5/x5/x5 1 12"]'
  );
  const result = await page.evaluate(async () => {
    const { layout } = await window.app.$scene3d();
    const { state } = window.app.$store;
    const args = {
      pieces: state.game.board.pieces,
      config: state.game.config,
      transform: [1, 0],
      showUnplayed: true,
      buried: "mini",
    };
    const square = layout.pieceTransforms(args);
    const askew = layout.pieceTransforms({ ...args, stacking: 1 });
    const still = askew.filter((p) => !p.square || p.mini);
    return {
      unplayed: still.filter((p) => !p.square).length,
      mini: still.filter((p) => p.mini).length,
      moved: still
        .filter((p) => {
          const was = square.find((q) => q.id === p.id);
          return p.x !== was.x || p.z !== was.z || p.yaw !== was.yaw;
        })
        .map((p) => p.id),
      // and the rest do sit askew
      askew: askew.filter((p) => p.square && !p.mini && p.askew).length,
    };
  });
  expect(result.unplayed).toBeGreaterThan(0);
  expect(result.mini).toBeGreaterThan(0);
  expect(result.askew).toBeGreaterThan(0);
  expect(result.moved).toEqual([]);
});

test("stackKey groups a jittered stack", async ({ page }) => {
  // a5: two buried mini beside five; b5, ten mini beside five; c5, five
  await loadPTN(
    page,
    '[Size "5"]\n[TPS "2121212,12121212121212121,12121,x2/x5/x5/x5/x5 1 12"]'
  );
  const result = await page.evaluate(async () => {
    const { layout, stacking } = await window.app.$scene3d();
    const { state } = window.app.$store;
    const list = layout.pieceTransforms({
      pieces: state.game.board.pieces,
      config: state.game.config,
      transform: [0, 0],
      showUnplayed: true,
      buried: "mini",
      stacking: 1,
    });
    const keys = (filter) => [
      ...new Set(list.filter(filter).map(stacking.stackKey)),
    ];
    // The reserve's piles: each player's flats, and their capstones
    const piles = new Set(
      list.filter((p) => !p.square).map((p) => `${p.x},${p.z}`)
    );
    return {
      a5: keys((p) => p.square === "a5" && !p.mini),
      a5mini: keys((p) => p.square === "a5" && p.mini),
      a5spread: new Set(
        list.filter((p) => p.square === "a5" && !p.mini).map((p) => p.x)
      ).size,
      b5: keys((p) => p.square === "b5" && !p.mini),
      b5mini: keys((p) => p.square === "b5" && p.mini),
      reserve: keys((p) => !p.square),
      piles: piles.size,
    };
  });
  expect(result.a5spread).toBeGreaterThan(1);
  expect(result.a5).toHaveLength(1);
  expect(result.a5mini).toHaveLength(1);
  expect(result.a5mini).not.toEqual(result.a5);
  expect(result.b5).toHaveLength(1);
  expect(result.b5mini).toHaveLength(1);
  expect(result.b5mini).not.toEqual(result.b5);
  expect(result.piles).toBeGreaterThanOrEqual(2);
  expect(result.reserve).toHaveLength(result.piles);
});

test("coordinates follow the board transform", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await setUI(page, "axisLabelsSmall", false);
  for (const transform of [
    [0, 0],
    [1, 0],
    [2, 1],
    [3, 1],
  ]) {
    await setUI(page, "boardTransform", transform);
    const [mine, dom] = await page.evaluate(async (transform) => {
      const { layout } = await window.app.$scene3d();
      const texts = (selector) =>
        [...document.querySelectorAll(selector)].map((el) =>
          el.textContent.trim()
        );
      // .y-axis is a reversed column: its first child is at the bottom
      return [
        layout.axisLabels({ size: 6, transform }),
        { x: texts(".x-axis div"), y: texts(".y-axis div") },
      ];
    }, transform);
    expect(mine, String(transform)).toEqual(dom);
  }
});

test("coordinates are placed where the 2D board has them", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await setUI(page, "axisLabelsSmall", false);
  // The board's width eases when the coordinates come: wait for it to settle
  const measure = () =>
    page.evaluate(async () => {
      const { layout } = await window.app.$scene3d();
      const space = document.querySelector(".board-space");
      const m = layout.measure(
        space,
        document.querySelector(".board-container")
      );
      const L = layout.boardLayout(m, { size: 6 });
      const s = space.getBoundingClientRect();
      const px = (x, z) => [
        s.left + m.origin.x + L.board.x + L.unit * x,
        s.top + m.origin.y + L.board.y + L.unit * z,
      ];
      const list = layout.frameLabels(
        L,
        m,
        layout.axisLabels({ size: 6, transform: [0, 0] })
      );
      const els = [...document.querySelectorAll(".x-axis div, .y-axis div")];
      let worst = 0;
      for (const label of list) {
        const b = els
          .find((el) => el.textContent.trim() === label.text)
          .getBoundingClientRect();
        const [x, y] = px(label.x, label.z);
        worst = Math.max(
          worst,
          Math.abs(y - (b.top + b.height / 2)),
          Math.abs(x - (label.align === "left" ? b.left : b.left + b.width / 2))
        );
      }
      return [worst, list.length];
    });
  expect((await measure())[1]).toBe(12);
  await expect
    .poll(async () => (await measure())[0], { timeout: 30000 })
    .toBeLessThan(2);
});

// The canvas's own "middle" is not the middle of a line of text, and a font
// smaller than a pixel, scaled up, is measured in whole pixels by Firefox
test("rank numbers are painted as low in their line as the 2D board has them", async ({
  page,
}) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await setUI(page, "axisLabelsSmall", false);
  const { painted, page: dom } = await page.evaluate(async () => {
    const { labels } = await window.app.$scene3d();
    const style = getComputedStyle(document.querySelector(".board-container"));
    // In a line one em high, how far under its middle the baseline is
    const line = document.createElement("div");
    line.style.cssText = `position:absolute;line-height:1em;font:400 200px/1 ${style.fontFamily}`;
    line.innerHTML =
      '4<span style="display:inline-block;width:0;height:0"></span>';
    document.body.append(line);
    const box = line.getBoundingClientRect();
    const foot = line.lastChild.getBoundingClientRect().bottom;
    line.remove();
    const em = 0.23;
    const group = { add: (mesh) => meshes.push(mesh), remove() {} };
    const meshes = [];
    const made = labels.createLabels(group, () => {});
    made.set(
      {
        size: 6,
        gap: 0,
        hole: { z1: 3 },
        frame: { x0: -3.5, z1: 3.5 },
      },
      [{ text: "4", x: -3.4, z: 0, align: "left" }],
      { color: "#000", font: style.fontFamily, em }
    );
    // The lowest row of the number's ink (its foot is flat)
    const { canvas, scale } = meshes[meshes.length - 1].userData;
    const { data, width, height } = canvas
      .getContext("2d")
      .getImageData(0, 0, canvas.width, canvas.height);
    let bottom = null;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] > 127) bottom = Math.floor(i / 4 / width) + 1;
    }
    return {
      painted: (bottom - height / 2) / (em * scale),
      page: (foot - box.top) / 200 - 0.5,
    };
  });
  expect(Math.abs(painted - dom)).toBeLessThan(0.03);
});

// With the coordinates on the frame, each band that holds them has as much
// frame outside a label's line box as between it and the squares (the
// panel, under it in the vertical layout): the rank numbers' across the
// band, the file letters' down it. Only the frame's outer edge moves: the
// letters keep their place by the squares, the numbers are in the middle of
// their band (Craig, 2026-12-10), and the edges without labels are as they
// were. A band is never narrower than an edge without labels (the
// margin past the squares), nor reaches nearer the space's edge than the
// margin lets it.
test("the frame is as wide outside the coordinates as inside them", async ({
  page,
}) => {
  test.setTimeout(300000);
  const rows = [];
  try {
    for (const [width, height] of [
      [1280, 720],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height });
      for (let size = 3; size <= 8; size++) {
        await loadPTN(page, `[Size "${size}"]`);
        for (const labels of ["large", "small", "off"]) {
          await setUI(page, "axisLabels", labels !== "off");
          await setUI(page, "axisLabelsSmall", labels !== "large");
          await layoutSettled(
            page,
            {
              vertical: width < height,
              between: width < height && labels === "large",
              size,
            },
            `${width}px ${size}x${size} ${labels}`
          );
          rows.push(
            await page.evaluate(
              async ([size, labels, width]) => {
                const { layout, dimensions } = await window.app.$scene3d();
                const space = document.querySelector(".board-space");
                const m = layout.measure(
                  space,
                  document.querySelector(".board-container")
                );
                const L = layout.boardLayout(m, { size });
                const s = space.getBoundingClientRect();
                const px = (x, z) => [
                  s.left + m.origin.x + L.board.x + L.unit * x,
                  s.top + m.origin.y + L.board.y + L.unit * z,
                ];
                const rects = (selector) =>
                  [...document.querySelectorAll(selector)].map((el) =>
                    el.getBoundingClientRect()
                  );
                const ranks = rects(".y-axis > div");
                const files = rects(".x-axis > div");
                const [frameLeft, frameBottom] = px(L.frame.x0, L.frame.z1);
                const [holeLeft, holeBottom] = px(L.hole.x0, L.hole.z1);
                const half = (size - 1) / 2;
                const axes = layout.axisLabels({ size, transform: [0, 0] });
                // The room the space leaves the frame past the container,
                // in squares (boardLayout's gap)
                const gap = Math.min(
                  m.origin.x - m.width / 2,
                  m.space.width - (m.origin.x + m.width / 2),
                  m.origin.y - m.height / 2,
                  m.space.height - (m.origin.y + m.height / 2)
                );
                return {
                  label: `${width}px ${size}x${size} ${labels}`,
                  labels,
                  unit: L.unit,
                  margin: L.margin,
                  room: Math.max(0, gap - dimensions.FRAME_GAP_PX) / L.unit,
                  frame: L.frame,
                  // The frame as it was: the container and the margin round it
                  before: {
                    x0: L.bounds.x0 - L.margin,
                    z0: L.bounds.z0 - L.margin,
                    x1: L.bounds.x1 + L.margin,
                    z1: L.bounds.z1 + L.margin,
                  },
                  hole: L.hole,
                  bounds: L.bounds,
                  gap: L.gap,
                  // In px: from the rank numbers' line boxes to the squares
                  // and to the frame's outer edge, and the file letters'
                  rank: ranks.length
                    ? {
                        inside:
                          holeLeft - Math.max(...ranks.map((r) => r.right)),
                        outside:
                          Math.min(...ranks.map((r) => r.left)) - frameLeft,
                      }
                    : null,
                  file: files.length
                    ? {
                        inside:
                          Math.min(...files.map((r) => r.top)) - holeBottom,
                        outside:
                          frameBottom - Math.max(...files.map((r) => r.bottom)),
                      }
                    : null,
                  // The middle of the file letters' line boxes in 2D, in
                  // squares down from the board's middle
                  fileZ: files.length
                    ? ((Math.min(...files.map((r) => r.top)) +
                        Math.max(...files.map((r) => r.bottom))) /
                        2 -
                        s.top -
                        m.origin.y -
                        L.board.y) /
                      L.unit
                    : null,
                  // The labels on the frame, and where they were before
                  placed: layout.frameLabels(L, m, axes),
                  expected: [
                    // Under the panel; or, with the large coordinates
                    // between the board and the panel (vertical layout),
                    // where 2D has them (fileZ, below)
                    ...axes.x.map((text, i) => ({
                      text,
                      x: i - half,
                      z: L.gap ? null : L.hole.z1 + m.em / L.unit,
                      align: "center",
                    })),
                    // (the widest number's line box in the middle of the
                    // band; with none on the frame, at the container's edge)
                    ...axes.y.map((text, i) => ({
                      text,
                      x:
                        m.rankWidth > 0
                          ? (L.frame.x0 + L.hole.x0 - m.rankWidth / L.unit) / 2
                          : L.bounds.x0,
                      z: half - i,
                      align: "left",
                    })),
                  ],
                };
              },
              [size, labels, width]
            )
          );
        }
      }
    }
  } finally {
    await page.setViewportSize({ width: 1280, height: 720 });
    await setUI(page, "axisLabels", true);
    await setUI(page, "axisLabelsSmall", true);
  }
  for (const row of rows) {
    const { label, frame, before } = row;
    // The edges without labels, as they were
    expect(frame.x1, label).toBe(before.x1);
    expect(frame.z0, label).toBe(before.z0);
    // The labels, where they were; the letters between the board and the
    // panel where 2D centres them, to half a pixel
    if (row.gap) {
      row.placed.forEach((placed, i) => {
        if (row.expected[i].z === null) {
          expect(
            Math.abs(placed.z - row.fileZ) * row.unit,
            `${label} ${placed.text}`
          ).toBeLessThan(0.5);
          placed.z = null;
        }
      });
    }
    expect(row.placed, label).toEqual(row.expected);
    if (row.labels !== "large") {
      expect(frame, label).toEqual(before);
      expect(row.rank, label).toBe(null);
      expect(row.file, label).toBe(null);
      continue;
    }
    const tolerance = 0.01 * row.unit;
    // With the letters between the board and the panel, the edge under the
    // panel holds none, and is as it was
    if (row.gap) {
      expect(frame.z1, label).toBe(before.z1);
    }
    for (const [band, labelBand] of [
      ["rank", row.hole.x0 - row.bounds.x0],
      ...(row.gap ? [] : [["file", row.bounds.z1 - row.hole.z1]]),
    ]) {
      const { inside, outside } = row[band];
      // As much outside as inside, in squares, but no more than the margin
      // every other edge has; and no narrower a band than the margin
      const even = Math.max(
        Math.min(inside / row.unit, row.margin),
        row.margin - labelBand
      );
      expect(
        Math.abs(outside - even * row.unit),
        `${label} ${band}: inside ${inside.toFixed(
          2
        )}px, outside ${outside.toFixed(2)}px`
      ).toBeLessThan(tolerance);
    }
  }
});

// A window narrowed while a game loads (Quasar's Loading keeps the page from
// scrolling, and its drawers then ignore the window's width) leaves no
// drawer docked beside a page too narrow for it once the loading ends: the
// board's space is the whole window's width again. (The test below, which
// narrows the window as a game loads, found its board 10px wide in a 40px
// space when this went wrong.)
test("a window narrowed while a game loads leaves no drawer docked", async ({
  page,
}) => {
  const drawer = () =>
    page.evaluate(() => {
      let vm = document.querySelector("#left-drawer").__vue__;
      while (vm && vm.$options.name !== "QDrawer") vm = vm.$parent;
      return {
        width: vm.layout.totalWidth,
        prevented: document.qScrollPrevented === true,
        space: document.querySelector(".board-space").offsetWidth,
      };
    });
  const showPTN = await page.evaluate(() => window.app.$store.state.ui.showPTN);
  try {
    await setUI(page, "showPTN", true);
    await expect
      .poll(async () => (await drawer()).space)
      .toBeLessThan(1280 - 200);
    await page.evaluate(() => window.app.$q.loading.show());
    await expect.poll(async () => (await drawer()).prevented).toBe(true);
    await page.setViewportSize({ width: 340, height: 800 });
    await expect.poll(async () => (await drawer()).width).toBe(340);
    await page.evaluate(() => window.app.$q.loading.hide());
    await expect.poll(async () => (await drawer()).prevented).toBe(false);
    await expect.poll(async () => (await drawer()).space).toBe(340);
  } finally {
    await page.evaluate(() => window.app.$q.loading.hide());
    await page.setViewportSize({ width: 1280, height: 720 });
    await setUI(page, "showPTN", showPTN);
  }
});

// The same in an embed, whose size follows the host page's
test("an embed narrowed while a game loads leaves no drawer docked", async ({
  page,
}) => {
  await page.route("**/embed-host", (route) =>
    route.fulfill({
      contentType: "text/html",
      body:
        "<style>body{margin:0}iframe{display:block;width:100vw;" +
        'height:100vh;border:0}</style><iframe id="embed" src="/">' +
        "</iframe>",
    })
  );
  try {
    await page.goto("/embed-host");
    await page.frameLocator("#embed").locator(".board-space").waitFor();
    const frame = await (
      await page.locator("#embed").elementHandle()
    ).contentFrame();
    const drawer = () =>
      frame.evaluate(() => {
        let vm = document.querySelector("#left-drawer").__vue__;
        while (vm && vm.$options.name !== "QDrawer") vm = vm.$parent;
        return {
          width: vm.layout.totalWidth,
          prevented: document.qScrollPrevented === true,
          space: document.querySelector(".board-space").offsetWidth,
        };
      });
    await frame.evaluate(() =>
      window.app.$store.dispatch("ui/SET_UI", ["showPTN", true])
    );
    await expect
      .poll(async () => (await drawer()).space)
      .toBeLessThan(1280 - 200);
    await frame.evaluate(() => window.app.$q.loading.show());
    await expect.poll(async () => (await drawer()).prevented).toBe(true);
    await page.setViewportSize({ width: 340, height: 800 });
    await expect.poll(async () => (await drawer()).width).toBe(340);
    await frame.evaluate(() => window.app.$q.loading.hide());
    await expect.poll(async () => (await drawer()).prevented).toBe(false);
    await expect.poll(async () => (await drawer()).space).toBe(340);
  } finally {
    await page.unroute("**/embed-host");
    await page.setViewportSize({ width: 1280, height: 720 });
    await openApp(page);
  }
});

// Evening the coordinates' bands only ever trims the frame: on boards from
// 320 to 1600px wide, in both layouts, no edge of it reaches past where it
// was with the margin all round (the container and the margin)
test("the frame round the coordinates is never larger than the margin's", async ({
  page,
}) => {
  test.setTimeout(600000);
  const rows = [];
  try {
    await setUI(page, "axisLabels", true);
    await setUI(page, "axisLabelsSmall", false);
    for (const [width, height] of [
      [340, 800],
      [480, 1000],
      [600, 1100],
      [800, 1400],
      [640, 600],
      [800, 700],
      [1000, 800],
      [1280, 720],
      [1500, 1000],
      [1800, 1200],
      [2400, 1600],
      [3000, 2000],
    ]) {
      await page.setViewportSize({ width, height });
      for (let size = 3; size <= 8; size++) {
        await loadPTN(page, `[Size "${size}"]`);
        // Once the board's width has ended its transition
        let last = null;
        await expect
          .poll(
            async () => {
              const now = await page.evaluate(
                () =>
                  getComputedStyle(document.querySelector(".board-container"))
                    .gridTemplateColumns
              );
              const same = now === last;
              last = now;
              return same;
            },
            { timeout: 30000, intervals: [300] }
          )
          .toBe(true);
        rows.push(
          ...(await page.evaluate(
            async ([size, label]) => {
              const { layout } = await window.app.$scene3d();
              const m = layout.measure(
                document.querySelector(".board-space"),
                document.querySelector(".board-container")
              );
              // As measured, and in a space with room all round, where the
              // margin is the whole FRAME_MARGIN
              return [0, 200].map((more) => {
                const L = layout.boardLayout(
                  {
                    ...m,
                    space: {
                      width: m.space.width + 2 * more,
                      height: m.space.height + 2 * more,
                    },
                    origin: { x: m.origin.x + more, y: m.origin.y + more },
                  },
                  { size }
                );
                return {
                  label: more ? `${label} with room` : label,
                  width: m.width,
                  rankWidth: m.rankWidth,
                  frame: L.frame,
                  before: {
                    x0: L.bounds.x0 - L.margin,
                    z0: L.bounds.z0 - L.margin,
                    x1: L.bounds.x1 + L.margin,
                    z1: L.bounds.z1 + L.margin,
                  },
                };
              });
            },
            [size, `${width}x${height} ${size}x${size}`]
          ))
        );
      }
    }
  } finally {
    await page.setViewportSize({ width: 1280, height: 720 });
    await setUI(page, "axisLabelsSmall", true);
  }
  const widths = rows.map((row) => row.width);
  expect(Math.min(...widths)).toBeLessThanOrEqual(320);
  expect(Math.max(...widths)).toBeGreaterThanOrEqual(1600);
  for (const { label, rankWidth, frame, before } of rows) {
    expect(rankWidth, label).toBeGreaterThan(0);
    expect(frame.x0, `${label} left`).toBeGreaterThanOrEqual(before.x0);
    expect(frame.z0, `${label} top`).toBe(before.z0);
    expect(frame.x1, `${label} right`).toBe(before.x1);
    expect(frame.z1, `${label} bottom`).toBeLessThanOrEqual(before.z1);
  }
});

test("the marks in the board are placed where the 2D board has them", async ({
  page,
}) => {
  test.setTimeout(120000);
  // b2 ends two high, for a count in its corner
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b2 c2 3. b1 c2<');
  const original = await page.evaluate(() =>
    JSON.parse(JSON.stringify(window.app.$store.state.ui.theme))
  );
  // The worst distance, in px, between each mark's centre and the middle of
  // the 2D board's span for it, and how many there were
  const measure = () =>
    page.evaluate(async () => {
      const { layout, marks } = await window.app.$scene3d();
      const { state, getters } = window.app.$store;
      const { ui } = state;
      const square = (coord) =>
        document
          .querySelector(`.square[data-coord="${coord}"]`)
          .getBoundingClientRect();
      const unit = square("a1").width;
      const list = layout.boardMarks({
        size: 6,
        transform: [0, 0],
        unit,
        boardStyle: ui.theme.boardStyle || "blank",
        labels: ui.axisLabelsSmall
          ? layout.axisLabels({ size: 6, transform: [0, 0] })
          : null,
        corner: marks.stackCounts({
          ui,
          game: state.game,
          disabled: getters["game/disabledOptions"],
        }).corner,
        colors: ["", ""],
      });
      const SELECTOR = {
        row: ".axis-row",
        col: ".axis-col:not(.stack-count-corner)",
        count: ".stack-count-corner",
      };
      let worst = 0;
      for (const mark of list) {
        const at = layout
          .squares({ size: 6, transform: [0, 0] })
          .find((s) => s.coord === mark.coord);
        const box = square(mark.coord);
        const span = document
          .querySelector(
            `.square[data-coord="${mark.coord}"] ${SELECTOR[mark.kind]}`
          )
          .getBoundingClientRect();
        const x = box.left + (mark.x - at.x + 0.5) * box.width;
        const y = box.top + (mark.z - at.z + 0.5) * box.height;
        worst = Math.max(
          worst,
          Math.abs(x - (span.left + span.width / 2)),
          Math.abs(y - (span.top + span.height / 2))
        );
      }
      return { worst, count: list.length };
    });
  const setStyle = (boardStyle) =>
    page.evaluate((boardStyle) => {
      const classic = window.app.$store.getters["ui/theme"]("classic");
      return window.app.$store.dispatch("ui/SET_THEME", {
        ...classic,
        id: "styled",
        boardStyle,
      });
    }, boardStyle);
  try {
    for (const boardStyle of ["blank", "grid2", "grid3"]) {
      await setStyle(boardStyle);
      await setUI(page, "axisLabelsSmall", true);
      await setUI(page, "stackCounts", false);
      await expect
        .poll(measure, { timeout: 30000, message: boardStyle })
        .toEqual({ worst: expect.any(Number), count: 12 });
      expect((await measure()).worst, boardStyle).toBeLessThan(1);
      // Counts in the corner, with the coordinates beside the board
      await setUI(page, "axisLabelsSmall", false);
      await setUI(page, "stackCounts", true);
      await expect
        .poll(async () => (await measure()).count, { timeout: 30000 })
        .toBe(1);
      expect((await measure()).worst, boardStyle).toBeLessThan(1);
    }
  } finally {
    await setUI(page, "stackCounts", false);
    await page.evaluate(
      (theme) => window.app.$store.dispatch("ui/SET_THEME", theme),
      original
    );
  }
});

// The vertical layout (a portrait screen's): the unplayed pieces in a panel
// under the board, as the 2.5D board arranges them there
test.describe("vertical layout", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(() => page.evaluate(() => window.app.$store.state.ui.isVertical), {
        timeout: 30000,
      })
      .toBe(true);
  });
  test.afterEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  test("the panel is laid out under the board, where 2D has it", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
    for (const [small, unplayed] of [
      [true, true],
      [false, true],
      [true, false],
    ]) {
      const label = `small ${small}, unplayed ${unplayed}`;
      await setUI(page, "axisLabelsSmall", small);
      await setUI(page, "unplayedPieces", unplayed);
      await page.waitForTimeout(600); // the board's width transition
      const result = await page.evaluate(async () => {
        const { layout } = await window.app.$scene3d();
        const space = document.querySelector(".board-space");
        const m = layout.measure(
          space,
          document.querySelector(".board-container")
        );
        const L = layout.boardLayout(m, { size: 6 });
        const s = space.getBoundingClientRect();
        const px = (r) => [
          s.left + m.origin.x + L.board.x + L.unit * r.x0,
          s.top + m.origin.y + L.board.y + L.unit * r.z0,
          s.left + m.origin.x + L.board.x + L.unit * r.x1,
          s.top + m.origin.y + L.board.y + L.unit * r.z1,
        ];
        const off = (r, selector) => {
          const b = document.querySelector(selector).getBoundingClientRect();
          return Math.max(
            ...px(r).map((v, i) =>
              Math.abs(v - [b.left, b.top, b.right, b.bottom][i])
            )
          );
        };
        // Where the coordinates under the board are drawn: in the middle of
        // the x-axis's line
        const x = document.querySelector(".x-axis");
        const labels = layout.frameLabels(
          L,
          m,
          layout.axisLabels({ size: 6, transform: [0, 0] })
        );
        const file = labels.find((l) => l.text === "a");
        const xb = x ? x.getBoundingClientRect() : null;
        return {
          L,
          worst: Math.max(
            off(L.bounds, ".board-container"),
            off({ x0: -3, z0: -3, x1: 3, z1: 3 }, ".board"),
            L.panel ? off(L.panel, ".unplayed-bg") : 0
          ),
          // The letter's line, one em high: on the bottom of the axis's row
          // under the panel, or, between the board and the panel (the large
          // coordinates with the reserve under the board), in its middle
          file: file ? s.top + m.origin.y + L.board.y + L.unit * file.z : null,
          line: xb
            ? L.gap
              ? (xb.top + xb.bottom) / 2
              : xb.bottom - m.em / 2
            : null,
          // The x-axis's row, in squares
          axisRow: xb ? xb.height / L.unit : null,
        };
      });
      expect(result.worst, label).toBeLessThan(0.1);
      expect(result.L.vertical, label).toBe(unplayed);
      if (unplayed) {
        // Joined to the board, or with the large coordinates under the
        // x-axis's row, which lies between them
        expect(result.L.gap, label).toBeCloseTo(small ? 0 : result.axisRow, 3);
        expect(result.L.panel, label).toMatchObject({
          x0: -3,
          z0: 3 + result.L.gap,
          x1: 3,
        });
        expect(result.L.hole, label).toEqual({
          x0: -3,
          z0: -3,
          x1: 3,
          z1: result.L.panel.z1,
        });
      } else {
        expect(result.L.panel, label).toBe(null);
      }
      if (!small) {
        expect(Math.abs(result.file - result.line), label).toBeLessThan(0.5);
      }
    }
    await setUI(page, "axisLabelsSmall", true);
    await setUI(page, "unplayedPieces", true);
  });

  test("pieces sit where the 2.5D board puts them", async ({ page }) => {
    const CASES = [
      [MIDGAME, [0, 0]],
      [MIDGAME, [3, 1]],
      ['[Size "3"]\n\n1. a1 c3 2. b2', [0, 0]],
      ['[Size "4"]\n\n1. a1 d4', [0, 0]],
      ['[Size "7"]\n\n1. a1 g7 2. Cd4', [0, 0]],
      ['[Size "8"]\n\n1. a1 h8 2. Cd4 Ce5', [1, 0]],
      ['[Size "6"]\n[Opening "no-swap"]\n\n1. a1 f6 2. b2', [0, 0]],
      ['[Size "6"]\n[Opening "double black stack"]\n\n1. a1', [2, 1]],
      ['[Size "5"]\n[Opening "double black stack"]', [0, 0]],
    ];
    await setUI(page, "unplayedPieces", true);
    await setUI(page, "board25D", true);
    await setUI(page, "board3D", true);
    // With the large coordinates, between the board and the panel, the
    // reserve is the x-axis's row further down: the 2.5D board adds it as
    // --reserve-gap, the layout as reserveGap, in squares
    for (const [ptn, transform, small] of [
      ...CASES.map((c) => [...c, true]),
      ...CASES.map((c) => [...c, false]),
    ]) {
      const label = `${ptn.split("\n\n")[0]} ${transform} small ${small}`;
      await setUI(page, "axisLabelsSmall", small);
      await loadPTN(page, ptn);
      await setUI(page, "boardTransform", transform);
      const result = await page.evaluate(async () => {
        const { layout, dimensions } = await window.app.$scene3d();
        const { state } = window.app.$store;
        const { pieces } = state.game.board;
        const { config } = state.game;
        const S = config.size;
        const walk = (vm) =>
          vm.$options.name === "Board"
            ? vm
            : vm.$children.map(walk).find(Boolean);
        const board = walk(window.app);
        // The gap the 2.5D board gives the reserve, in squares
        const probe = document.createElement("div");
        probe.style.height = "var(--reserve-gap, 0px)";
        document.querySelector(".board-container").appendChild(probe);
        const square =
          document.querySelector(".board").getBoundingClientRect().width / S;
        const gap = probe.getBoundingClientRect().height / square;
        probe.remove();
        const list = layout.pieceTransforms({
          pieces,
          config,
          transform: state.ui.boardTransform,
          showUnplayed: true,
          vertical: true,
          reserveGap: gap,
        });
        const wrong = [];
        for (const p of list) {
          const piece = pieces[p.id];
          const style = board.$refs[p.id][0].$el.style;
          const [x, y, z] = ["--x", "--y", "--z"].map((name) =>
            parseFloat(style.getPropertyValue(name).replace(/^calc\(/, ""))
          );
          // (the gap in its place, --y, or in its own translate, --reserve-y)
          const gapped = ["--y", "--reserve-y"].some((name) =>
            style.getPropertyValue(name).includes("var(--reserve-gap)")
          );
          if (gapped && (piece.square || !gap)) {
            wrong.push({ ...p, gapped });
          }
          // An unplayed piece's row is the one under the board's bottom row
          const col = x / 100,
            row = -y / 100 - (gapped ? gap : 0),
            level = Math.round(z * 5);
          const height =
            !piece.square && piece.isCapstone
              ? level * dimensions.CAP_HEIGHT
              : level * dimensions.FLAT_THICKNESS;
          const off = Math.max(
            Math.abs(p.x + (S - 1) / 2 - col),
            Math.abs((S - 1) / 2 - p.z - row),
            Math.abs(p.y - height)
          );
          if (!(off < 1e-9) || p.color !== piece.color) {
            wrong.push({ ...p, col, row, level });
          }
        }
        return {
          ids: list.map((p) => p.id).sort(),
          keys: Object.keys(pieces).sort(),
          gap,
          wrong,
        };
      });
      expect(result.keys.length, label).toBeGreaterThan(0);
      expect(result.ids, label).toEqual(result.keys);
      expect(result.gap > 0, label).toBe(!small);
      expect(result.wrong, label).toEqual([]);
    }
    await setUI(page, "axisLabelsSmall", true);
  });

  // Full reserves under boards of every size, laid out as this screen
  // measures them: every pile in the panel, clear of its edges (the frame's
  // inner edge) and of every other pile, and each pile's pick box its own.
  // Measured on the tilted board (2.5D, whose container the scene's is):
  // its panel under the board is deeper than 2D's, for its two rows of
  // piles.
  test("the reserve's piles keep clear of each other and the panel's edges", async ({
    page,
  }) => {
    test.setTimeout(120000);
    await setUI(page, "board25D", true);
    await setUI(page, "board3D", true);
    // With the small coordinates, and with the large ones between the
    // board and the panel
    for (const small of [true, false])
      for (let size = 3; size <= 8; size++) {
        for (const opening of ["swap", "no-swap", "double black stack"]) {
          const label = `${size}x${size} ${opening} small ${small}`;
          await setUI(page, "axisLabelsSmall", small);
          await loadPTN(page, `[Size "${size}"]\n[Opening "${opening}"]`);
          await layoutSettled(
            page,
            { vertical: true, between: !small, size },
            label
          );
          const result = await page.evaluate(async () => {
            const { layout, dimensions } = await window.app.$scene3d();
            const { FLAT_SIZE, CAP_DIAMETER } = dimensions;
            const { state } = window.app.$store;
            const { config } = state.game;
            const m = layout.measure(
              document.querySelector(".board-space"),
              document.querySelector(".board-container")
            );
            const L = layout.boardLayout(m, { size: config.size });
            const placements = layout.pieceTransforms({
              pieces: state.game.board.pieces,
              config,
              transform: [0, 0],
              showUnplayed: true,
              vertical: true,
              reserveGap: L.gap,
            });
            const targets = layout.pickTargets({
              placements,
              squares: layout.squares({ size: config.size, transform: [0, 0] }),
              layout: L,
            });
            // Each pile: its centre, half its width, and its pieces
            const piles = new Map();
            placements.forEach((p) => {
              const key = p.x.toFixed(6) + "," + p.z.toFixed(6);
              const half = (p.kind === "cap" ? CAP_DIAMETER : FLAT_SIZE) / 2;
              const pile = piles.get(key) || { x: p.x, z: p.z, half: 0, n: 0 };
              pile.half = Math.max(pile.half, half);
              pile.n++;
              piles.set(key, pile);
            });
            const list = [...piles.values()];
            const P = L.panel;
            // (a pile at the panel's edge is there to a float's rounding:
            // the gap is a fraction of a square)
            const e = 1e-9;
            const outside = list.filter(
              ({ x, z, half }) =>
                x - half < P.x0 - e ||
                x + half > P.x1 + e ||
                z - half < P.z0 - e ||
                z + half > P.z1 + e
            );
            let overlaps = 0;
            list.forEach((a, i) =>
              list.slice(i + 1).forEach((b) => {
                if (
                  Math.abs(a.x - b.x) < a.half + b.half &&
                  Math.abs(a.z - b.z) < a.half + b.half
                ) {
                  overlaps++;
                }
              })
            );
            return {
              vertical: L.vertical,
              gap: L.gap,
              total: placements.length,
              pieces: Object.keys(state.game.board.pieces).length,
              piles: list.length,
              targets: targets.reserve.length,
              outside: outside.length,
              overlaps,
              // The tallest pile's height, in flats
              tallest: Math.max(...list.map((p) => p.n)),
            };
          });
          expect(result.vertical, label).toBe(true);
          expect(result.gap > 0, label).toBe(!small);
          expect(result.total, label).toBe(result.pieces);
          expect(result.targets, label).toBe(result.piles);
          expect(result.outside, label).toBe(0);
          expect(result.overlaps, label).toBe(0);
          // Piles of up to the board's size, as 2.5D's
          expect(result.tallest, label).toBeLessThanOrEqual(size);
        }
      }
    await setUI(page, "axisLabelsSmall", true);
  });

  // The piles under the board stand where its corners sweep as it turns:
  // it rises over the tallest of them
  test("a turning board lifts clear of the reserve under it", async ({
    page,
  }) => {
    await loadPTN(page, '[Size "6"]');
    const result = await page.evaluate(async () => {
      const { layout, dimensions } = await window.app.$scene3d();
      const { state } = window.app.$store;
      const placements = layout.pieceTransforms({
        pieces: state.game.board.pieces,
        config: state.game.config,
        transform: [0, 0],
        showUnplayed: true,
        vertical: true,
      });
      const tallest = Math.max(
        ...placements.map((p) => p.y + dimensions.PIECE_HEIGHT[p.kind])
      );
      return {
        tallest,
        clearance: layout.TURN_CLEARANCE + dimensions.BODY_THICKNESS,
        lift: layout.turnLift(6, placements),
        // Half way through a quarter turn, its corners over the piles
        need: layout.turnNeed(6, placements)(Math.PI / 4),
      };
    });
    // Six flats: a board's size, in two rows (twelve in one row, before)
    expect(result.tallest).toBeCloseTo(6 * 0.1875, 9);
    expect(result.lift).toBeCloseTo(result.tallest + result.clearance, 9);
    expect(result.need).toBeCloseTo(result.tallest + result.clearance, 9);
  });
});

// The key lamp's shadow ceiling (lights.shadowCeilings's key) at rest over
// A's board at each size, as it was before the fill lamps' near planes
// followed it (lights.nearFor)
const KEY_CEILINGS = {
  3: 1.8971658271094807,
  4: 2.5295544361459745,
  5: 3.1619430451824675,
  6: 3.7943316542189613,
  7: 4.426720263255454,
  8: 5.059108872291949,
};

// Every lamp's shadow camera holds what the key lamp's does over the squares
// and the reserve: at rest, and with the key lamp's ceiling raised as a turn
// lifts the board over the fullest reserve (every piece unplayed). A fill
// lamp's lower ceiling cut its shadow off a tall stack's top, leaving it
// the key lamp's hard edge there.
test("every lamp's shadow reaches as high as the key lamp's", async ({
  page,
}) => {
  const rows = [];
  for (let size = 3; size <= 8; size++) {
    await loadPTN(page, `[Size "${size}"]`);
    rows.push(
      await page.evaluate(
        async ([metrics, size]) => {
          const { layout, lights } = await window.app.$scene3d();
          const { state } = window.app.$store;
          const L = layout.boardLayout(metrics, { size });
          const raise = layout.turnLift(
            size,
            layout.pieceTransforms({
              pieces: state.game.board.pieces,
              config: state.game.config,
              transform: [0, 0],
              showUnplayed: true,
            })
          );
          return {
            size,
            raise,
            rest: lights.shadowCeilings(L, "soft", 0),
            raised: lights.shadowCeilings(L, "soft", raise),
          };
        },
        [A, size]
      )
    );
  }
  rows.forEach(({ size, raise, rest, raised }) => {
    const label = `${size}x${size}`;
    expect(raise, label).toBeGreaterThan(0);
    expect(rest.all, label).toBeGreaterThanOrEqual(rest.key - 0.01);
    expect(raised.all, label).toBeGreaterThanOrEqual(raised.key - 0.01);
    expect(rest.key, label).toBeCloseTo(KEY_CEILINGS[size], 6);
  });
});

// Nothing of the frame reaches into the reserve's piles: beside the board,
// under it joined to it, and under it below the large coordinates. Its
// walls stand out from its outline below its bevel; where a pile reaches
// the panel's edge, they may meet it there and no further. Each piece's
// sides, a hair inside them, at its foot, its middle and up to the frame's
// top, are tried against the frame as a solid (a ray straight up from a
// point inside it leaves through its top once). Measured on the tilted
// board (2.5D, whose container the scene's is): its panel under the board
// is deeper than 2D's, for its two rows of piles.
test("nothing of the frame reaches into the reserve on the panel", async ({
  page,
}) => {
  test.setTimeout(240000);
  await setUI(page, "board25D", true);
  await setUI(page, "board3D", true);
  const cases = [
    [1280, 720, true],
    [1280, 720, false],
    [390, 844, true],
    [390, 844, false],
  ];
  try {
    for (const [width, height, small] of cases) {
      await page.setViewportSize({ width, height });
      await setUI(page, "axisLabels", true);
      await setUI(page, "axisLabelsSmall", small);
      for (const size of [3, 4, 5, 6, 7, 8]) {
        await loadPTN(page, `[Size "${size}"]`);
        const label = `${width}x${height} ${size}x${size} small ${small}`;
        await layoutSettled(
          page,
          { vertical: width < height, between: width < height && !small, size },
          label
        );
        const faults = await page.evaluate(async () => {
          const { layout, geometry, dimensions } = await window.app.$scene3d();
          const { FLAT_SIZE, CAP_DIAMETER, PIECE_HEIGHT, LIP } = dimensions;
          const { state } = window.app.$store;
          const { config } = state.game;
          const m = layout.measure(
            document.querySelector(".board-space"),
            document.querySelector(".board-container")
          );
          const L = layout.boardLayout(m, { size: config.size });
          const frame = geometry.frameGeometry(L);
          const position = frame.getAttribute("position");
          const tris = [];
          for (let i = 0; i < position.count; i += 3) {
            tris.push(
              [0, 1, 2].map((k) => [
                position.getX(i + k),
                position.getY(i + k),
                position.getZ(i + k),
              ])
            );
          }
          // Whether a point is inside the frame: how many of its faces lie
          // over it, straight up
          const inside = ([x, y, z]) => {
            let crossings = 0;
            tris.forEach(([a, b, c]) => {
              const d =
                (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]);
              if (Math.abs(d) < 1e-12) return;
              const u = ((b[0] - x) * (c[2] - z) - (c[0] - x) * (b[2] - z)) / d;
              const v = ((c[0] - x) * (a[2] - z) - (a[0] - x) * (c[2] - z)) / d;
              const w = 1 - u - v;
              if (u < 0 || v < 0 || w <= 0) return;
              if (u * a[1] + v * b[1] + w * c[1] > y) crossings++;
            });
            return crossings % 2 === 1;
          };
          const placements = layout.pieceTransforms({
            pieces: state.game.board.pieces,
            config,
            transform: [0, 0],
            showUnplayed: true,
            vertical: L.vertical,
            reserveGap: L.gap,
          });
          const hair = 1e-4;
          const found = [];
          placements
            .filter((p) => !p.square)
            .forEach((p) => {
              const half = (p.kind === "cap" ? CAP_DIAMETER : FLAT_SIZE) / 2;
              const r = half - hair;
              const top = Math.min(p.y + PIECE_HEIGHT[p.kind], LIP) - hair;
              const ys = [p.y + hair, (p.y + hair + top) / 2, top];
              const sides = [];
              for (let i = 0; i < 64; i++) {
                const a = (i / 64) * 2 * Math.PI;
                const [cx, cz] = [Math.cos(a), Math.sin(a)];
                // (a flat's square sides; a capstone's round one)
                const s =
                  p.kind === "cap"
                    ? 1
                    : 1 / Math.max(Math.abs(cx), Math.abs(cz));
                sides.push([p.x + r * cx * s, p.z + r * cz * s]);
              }
              ys.forEach((y) =>
                sides.forEach(([x, z]) => {
                  if (inside([x, y, z])) {
                    found.push(
                      `${p.id} at ${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(
                        3
                      )}`
                    );
                  }
                })
              );
            });
          frame.dispose();
          return {
            panel: Boolean(L.panel),
            reserve: placements.filter((p) => !p.square).length,
            found: found.slice(0, 5),
            count: found.length,
          };
        });
        expect(faults.panel, label).toBe(true);
        expect(faults.reserve, label).toBeGreaterThan(0);
        expect(faults.found, `${label}: ${faults.count}`).toEqual([]);
      }
    }
  } finally {
    await setUI(page, "axisLabelsSmall", true);
    await page.setViewportSize({ width: 1280, height: 720 });
  }
});
