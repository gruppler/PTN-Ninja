// @ts-check
// Picking on the 3D board (src/scene3d/pick.js, layout.pickTargets): plain
// functions, no WebGL
const { test, expect, openApp } = require("./helpers");
const { A } = require("./scene-helpers");

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

// Every camera the tests look through: the tilts, and turntables from two
// sides and from near the lowest they go (75°), each in perspective and
// orthographic, fitted as the app fits them and zoomed by 1 and 2
const VIEWS = [
  { rotation: [0, 0] },
  { rotation: [0, 0.65] },
  { rotation: [1, 1] },
  { turntable: [30, 40] },
  { turntable: [200, 72] },
];
const CAMERAS = [];
VIEWS.forEach((view) =>
  [1200, 0].forEach((perspective) =>
    [1, 2].forEach((scale) => CAMERAS.push({ view, perspective, scale }))
  )
);
const label = ({ view, perspective, scale }) =>
  `${JSON.stringify(view)} ${
    perspective ? "perspective" : "orthographic"
  } ×${scale}`;

// Runs `body` in the page for each camera, with { s, L, squares, camera,
// targets }: the scene's modules, the layout of A for a 6 × 6 board, its
// squares, the camera, and pickTargets of `placements`. Returns its results
// by camera.
const eachCamera = (page, body, placements = [], cameras = CAMERAS) =>
  page.evaluate(
    async ([A, cameras, body, placements]) => {
      const s = await window.app.$scene3d();
      const L = s.layout.boardLayout(A, { size: 6 });
      const squares = s.layout.squares({ size: 6, transform: [0, 0] });
      const run = new Function("ctx", body);
      return cameras.map(({ view, perspective, scale }) => {
        // As the app shows it: fitted to the space, and zoomed by `scale`
        const args = { ...view, metrics: A, layout: L, perspective };
        const base = s.camera.fit(args);
        const camera = s.camera.cameraFor({
          matrix: s.camera.cssMatrix({
            ...view,
            ...s.camera.zoomed({ ...args, base, zoom: scale }),
          }),
          metrics: A,
          layout: L,
          perspective,
        });
        const targets = (list) =>
          s.layout.pickTargets({ placements: list, squares, layout: L });
        return run({ s, L, squares, camera, targets, placements });
      });
    },
    [A, cameras, body, placements]
  );

test("rayAt undoes project", async ({ page }) => {
  const results = await eachCamera(
    page,
    `const { s, camera } = ctx;
    let worst = 0;
    for (let i = 0; i < 20; i++) {
      // Spread over the space, corners and middle included
      const point = [
        ((i % 5) / 4) * camera.width,
        (Math.floor(i / 5) / 3) * camera.height,
      ];
      const { origin, direction } = s.pick.rayAt(camera, point);
      const length = Math.hypot(...direction);
      if (Math.abs(length - 1) > 1e-9) return { length };
      for (const k of [1, 5]) {
        const p = origin.map((v, j) => v + k * direction[j]);
        const [x, y] = s.camera.project(camera, p);
        worst = Math.max(worst, Math.abs(x - point[0]), Math.abs(y - point[1]));
      }
    }
    return { worst };`
  );
  results.forEach((result, i) => {
    expect(result.length, label(CAMERAS[i])).toBeUndefined();
    expect(result.worst, label(CAMERAS[i])).toBeLessThan(0.01);
  });
});

test("a square is picked under its centre", async ({ page }) => {
  const results = await eachCamera(
    page,
    `const { s, L, camera } = ctx;
    // Under each of the board's 8 transforms (4 turns, each flipped or not)
    const wrong = [];
    let outside;
    for (const transform of [0, 1, 2, 3].flatMap((r) => [[r, 0], [r, 1]])) {
      const squares = s.layout.squares({ size: 6, transform });
      const t = s.layout.pickTargets({ placements: [], squares, layout: L });
      squares.forEach(({ coord, x, z }) => {
        const picked = s.pick.pickScene(
          camera,
          s.camera.project(camera, [x, 0, z]),
          t
        );
        if (!picked || picked.square !== coord) {
          wrong.push({ transform, coord, picked });
        }
      });
      outside = outside || s.pick.pickScene(
        camera,
        s.camera.project(camera, [L.frame.x0 - 0.5, 0, 0]),
        t
      );
    }
    return { wrong, outside: outside || null };`
  );
  results.forEach(({ wrong, outside }, i) => {
    expect(wrong, label(CAMERAS[i])).toEqual([]);
    expect(outside, label(CAMERAS[i])).toBeNull();
  });
});

// Played pieces are not picked, as in 2D: the square is the one whose
// surface lies under the pointer, whatever stands in front of it
test("a stack does not block the square behind it", async ({ page }) => {
  // A column on b2 whose top is 1.875 up: one flat at 1.6875 is enough
  const placements = [
    {
      id: "1f1",
      color: 1,
      kind: "flat",
      square: "b2",
      x: -1.5,
      y: 1.6875,
      z: 1.5,
      yaw: 0,
    },
  ];
  const results = await eachCamera(
    page,
    `const { s, camera, targets, placements } = ctx;
    const withColumn = targets(placements);
    const without = targets([]);
    const top = s.camera.project(camera, [-1.5, 1.875, 1.5]);
    const base = s.camera.project(camera, [-1.5, 0, 1.5]);
    const c3 = s.camera.project(camera, [-0.5, 0, 0.5]);
    return {
      columns: withColumn.columns,
      top: s.pick.pickScene(camera, top, withColumn),
      under: s.pick.pickScene(camera, top, without),
      base: s.pick.pickScene(camera, base, withColumn),
      c3: s.pick.pickScene(camera, c3, withColumn),
    };`,
    placements
  );
  results.forEach((result, i) => {
    const name = label(CAMERAS[i]);
    // Still given, for the arcs of moving pieces to clear
    expect(result.columns, name).toEqual([
      { coord: "b2", x: -1.5, z: 1.5, top: 1.875, half: 0.25 },
    ]);
    // The column's top picks what lies under it on the board's surface, as
    // with no column at all: another square, or (seen from low down) off
    // the board; straight down, b2 itself
    expect(result.top, name).toEqual(result.under);
    const { view } = CAMERAS[i];
    if (view.rotation && view.rotation[0] === 0 && view.rotation[1] === 0.65) {
      expect(result.top, name).toBeTruthy();
      expect(result.top.square, name).not.toBe("b2");
    } else if (!(view.rotation && view.rotation[1] === 0)) {
      expect(result.top, name).not.toEqual({ square: "b2" });
    }
    // Its base, on b2's surface, picks b2; c3's centre, c3, whatever of
    // b2's stack stands in front of it
    expect(result.base, name).toEqual({ square: "b2" });
    expect(result.c3, name).toEqual({ square: "c3" });
  });
});

test("the reserve and the panel are picked", async ({ page }) => {
  const placements = [
    {
      id: "x",
      color: 1,
      kind: "flat",
      square: null,
      x: 3.5,
      y: 0.3125,
      z: -2.5,
      yaw: 0,
    },
    // Below it in its stack
    {
      id: "y",
      color: 1,
      kind: "flat",
      square: null,
      x: 3.5,
      y: 0.125,
      z: -2.5,
      yaw: 0,
    },
  ];
  const results = await eachCamera(
    page,
    `const { s, L, camera, targets, placements } = ctx;
    const t = targets(placements);
    return {
      reserve: t.reserve,
      panel: t.panel === L.panel,
      top: s.pick.pickScene(
        camera,
        s.camera.project(camera, [3.5, 0.5, -2.5]),
        t
      ),
      surface: s.pick.pickScene(
        camera,
        s.camera.project(camera, [4.2, 0, 2]),
        t
      ),
    };`,
    placements
  );
  results.forEach((result, i) => {
    const name = label(CAMERAS[i]);
    expect(result.reserve, name).toEqual([
      { id: "x", x: 3.5, z: -2.5, top: 0.5 },
    ]);
    expect(result.panel, name).toBe(true);
    expect(result.top, name).toEqual({ piece: "x" });
    expect(result.surface, name).toEqual({ panel: true });
  });
});

// A reserve pile seen in front of a board square, from the panel's side and
// low down, is what is picked there: it is nearer along the ray
const SIDES = [];
[0, 90, 180, 270].forEach((azimuth) =>
  [1200, 0].forEach((perspective) =>
    SIDES.push({ view: { turntable: [azimuth, 40] }, perspective, scale: 1 })
  )
);
test("a reserve pile in front of a square is picked, not the square", async ({
  page,
}) => {
  // A tall pile at the panel's edge, well above the board
  const placements = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => ({
    id: "p" + i,
    color: 1,
    kind: "flat",
    square: null,
    x: 3.5,
    y: 0.125 + i * 0.3125,
    z: -2.5,
    yaw: 0,
  }));
  const results = await eachCamera(
    page,
    `const { s, camera, targets, placements } = ctx;
    const t = targets(placements);
    const top = t.reserve[0].top;
    const point = s.camera.project(camera, [3.5, top, -2.5]);
    return {
      pile: t.reserve[0].id,
      picked: s.pick.pickScene(camera, point, t),
      behind: s.pick.pickScene(camera, point, { ...t, reserve: [] }),
    };`,
    placements,
    SIDES
  );
  let covered = 0;
  results.forEach((result, i) => {
    const name = label(SIDES[i]);
    // The pile's top, wherever the view: the pile
    expect(result.picked, name).toEqual({ piece: result.pile });
    // Where a board square lies behind it along the ray, the pile still wins
    if (result.behind && result.behind.square) {
      covered++;
    }
  });
  expect(covered, "views with a square behind the pile").toBeGreaterThan(0);
});
