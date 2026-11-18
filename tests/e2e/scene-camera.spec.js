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
});

const TILTS = [
  [0, 0],
  [0, 0.65],
  [0.5, 0.7],
  [-1, 1],
  [1.3, 1.2],
];

test("the transform and its matrix are what the browser makes of them", async ({
  page,
}) => {
  const worst = await page.evaluate(async (TILTS) => {
    const { camera } = await window.app.$scene3d();
    let worst = 0;
    for (const rotation of TILTS) {
      const args = { rotation, scale: 0.8, x: 12, y: -30 };
      const dom = new DOMMatrix(camera.cssTransform(args)).toFloat64Array();
      camera
        .cssMatrix(args)
        .forEach((v, i) => (worst = Math.max(worst, Math.abs(v - dom[i]))));
    }
    return worst;
  }, TILTS);
  expect(worst).toBeLessThan(1e-9);
  expect(
    await page.evaluate(async () =>
      (await window.app.$scene3d()).camera.cssTransform({ rotation: [0, 0] })
    )
  ).toBe(
    "translate(0px, 0px) scale3d(1, 1, 1) rotateZ(0deg) rotate3d(0, 0, 0, 0deg)"
  );
});

test("the camera sees what CSS draws", async ({ page }) => {
  // CSS's own arithmetic, written out with DOMMatrix: transform about the
  // container's centre (its transform-origin), then perspective from the
  // center of the space
  const worst = await page.evaluate(
    async ([A, TILTS]) => {
      const { layout, camera } = await window.app.$scene3d();
      const L = layout.boardLayout(A, { size: 6 });
      let worst = 0;
      for (const rotation of TILTS)
        for (const scale of [0.7, 1, 1.2])
          for (const d of [0, 800, 1385.6406, 2400]) {
            const args = { rotation, scale, x: 9, y: -14 };
            const M = new DOMMatrix(camera.cssTransform(args));
            const cam = camera.cameraFor({
              matrix: camera.cssMatrix(args),
              metrics: A,
              layout: L,
              perspective: d,
            });
            for (const p of [
              [-3, 0, -3],
              [3, 0, 3],
              [0, 1.5, 0],
              [L.panel.x1, 0.5, -3],
              [L.frame.x0, 0.05, L.frame.z1],
            ]) {
              const q = M.transformPoint(
                new DOMPoint(
                  L.unit * p[0] + L.board.x,
                  L.unit * p[2] + L.board.y,
                  L.unit * p[1]
                )
              );
              const k = d ? d / (d - q.z) : 1;
              const css = [
                640 + (A.origin.x + q.x - 640) * k,
                291 + (A.origin.y + q.y - 291) * k,
              ];
              const mine = camera.project(cam, p);
              worst = Math.max(
                worst,
                Math.abs(css[0] - mine[0]),
                Math.abs(css[1] - mine[1])
              );
            }
          }
      return worst;
    },
    [A, TILTS]
  );
  expect(worst).toBeLessThan(0.01);
});

test("the camera's numbers", async ({ page }) => {
  const [persp, ortho, distance] = await page.evaluate(async (A) => {
    const { layout, camera } = await window.app.$scene3d();
    const L = layout.boardLayout(A, { size: 6 });
    const matrix = camera.cssMatrix({ rotation: [0, 0] });
    return [
      camera.cameraFor({
        matrix,
        metrics: A,
        layout: L,
        perspective: 1385.6406,
      }),
      camera.cameraFor({ matrix, metrics: A, layout: L, perspective: 0 }),
      [
        camera.perspectiveDistance({
          screenHeight: 800,
          perspective: 5,
          orthographic: false,
        }),
        camera.perspectiveDistance({
          screenHeight: 800,
          perspective: 5,
          orthographic: true,
        }),
        camera.perspectiveDistance({
          screenHeight: 800,
          perspective: 10,
          orthographic: false,
        }),
      ],
    ];
  }, A);
  // Straight above the board's center, looking down, the top of the screen
  // toward -z. A quaternion and its negation are the same turn.
  persp.quaternion = persp.quaternion.map(
    (v) => v * Math.sign(persp.quaternion[3])
  );
  expectClose(
    persp,
    {
      position: [0.8751, 17.4351, -0.2953],
      quaternion: [-0.7071, 0, 0, 0.7071],
      fov: 23.7208,
      aspect: 2.1993,
      orthographic: false,
      width: 1280,
      height: 582,
    },
    3
  );
  expect(ortho.orthographic).toBe(true);
  expect(ortho.halfHeight).toBeCloseTo(3.6616, 3);
  expectClose(distance, [1385.6406, 0, 800], 3);
});

test("from straight above it is the 2D board", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  const viewport = page.viewportSize();
  for (const size of [viewport, { width: 740, height: 400 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(600);
    const worst = await page.evaluate(async () => {
      const { layout, camera } = await window.app.$scene3d();
      const space = document.querySelector(".board-space");
      const metrics = layout.measure(
        space,
        document.querySelector(".board-container")
      );
      const L = layout.boardLayout(metrics, { size: 6 });
      const cam = camera.cameraFor({
        matrix: camera.cssMatrix({ rotation: [0, 0] }),
        metrics,
        layout: L,
        perspective: camera.perspectiveDistance({
          screenHeight: window.innerHeight,
          perspective: 5,
          orthographic: false,
        }),
      });
      const s = space.getBoundingClientRect();
      const off = (rect, selector) => {
        const b = document.querySelector(selector).getBoundingClientRect();
        const [x0, y0] = camera.project(cam, [rect.x0, 0, rect.z0]),
          [x1, y1] = camera.project(cam, [rect.x1, 0, rect.z1]);
        return Math.max(
          Math.abs(s.left + x0 - b.left),
          Math.abs(s.top + y0 - b.top),
          Math.abs(s.left + x1 - b.right),
          Math.abs(s.top + y1 - b.bottom)
        );
      };
      const square = (coord) => {
        const q = layout
          .squares({ size: 6, transform: [0, 0] })
          .find((q) => q.coord === coord);
        return { x0: q.x - 0.5, z0: q.z - 0.5, x1: q.x + 0.5, z1: q.z + 0.5 };
      };
      return Math.max(
        off(square("a1"), '.square[data-coord="a1"]'),
        off(square("f6"), '.square[data-coord="f6"]'),
        off(L.panel, ".unplayed-bg"),
        off(L.bounds, ".board-container")
      );
    });
    expect(worst, JSON.stringify(size)).toBeLessThan(0.1);
  }
  await page.setViewportSize(viewport);
});

test("the camera sees what the browser draws", async ({ page }) => {
  // A real element: give the 2.5D board the scene's transform for a moment
  // and compare where its .board lands with the camera's projection
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await setUI(page, "board25D", true);
  await setUI(page, "board3D", true);
  await page.waitForTimeout(600);
  const worst = await page.evaluate(async (TILTS) => {
    const { layout, camera } = await window.app.$scene3d();
    const space = document.querySelector(".board-space"),
      el = document.querySelector(".board-container");
    const metrics = layout.measure(space, el);
    const L = layout.boardLayout(metrics, { size: 6 });
    const perspective = parseFloat(getComputedStyle(space).perspective);
    const s = space.getBoundingClientRect();
    const before = [
      el.style.transition,
      el.style.transform,
      el.style.transformOrigin,
    ];
    let worst = 0;
    for (const rotation of TILTS) {
      const args = { rotation, scale: 0.85, x: 6, y: -9 };
      el.style.transition = "none";
      el.style.transformOrigin = camera.transformOrigin(metrics);
      el.style.transform = camera.cssTransform(args);
      const cam = camera.cameraFor({
        matrix: camera.cssMatrix(args),
        metrics,
        layout: L,
        perspective,
      });
      const pts = [
        [-3, -3],
        [3, -3],
        [-3, 3],
        [3, 3],
      ].map(([x, z]) => camera.project(cam, [x, 0, z]));
      const b = document.querySelector(".board").getBoundingClientRect();
      const xs = pts.map((p) => s.left + p[0]),
        ys = pts.map((p) => s.top + p[1]);
      worst = Math.max(
        worst,
        Math.abs(Math.min(...xs) - b.left),
        Math.abs(Math.max(...xs) - b.right),
        Math.abs(Math.min(...ys) - b.top),
        Math.abs(Math.max(...ys) - b.bottom)
      );
    }
    [el.style.transition, el.style.transform, el.style.transformOrigin] =
      before;
    return worst;
  }, TILTS);
  expect(worst).toBeLessThan(0.05);
});

test("the fit fills the space under tilt and is the 2D position without", async ({
  page,
}) => {
  const CASES = [
    [[0, 0], 1385.6406, { scale: 1, x: 0, y: 0 }],
    // Turned about the whole board's centre, which the fit's move also
    // brings to the middle where it scales the board about it
    [[0, 0.65], 1385.6406, { scale: 0.9656, x: 0, y: -17.83 }],
    [[0.5, 0.7], 1385.6406, { scale: 0.7988, x: -4.04, y: -28.87 }],
    [[-1, 1], 800, { scale: 0.7487, x: -6.73, y: -57.35 }],
    [[0.4, 0.9], 0, { scale: 0.8159, x: 0.43, y: -3.17 }],
    [[0, 0.15], 1385.6406, { scale: 0.9597, x: 0, y: -1.8 }], // half way to the 2D position
  ];
  const results = await page.evaluate(
    async ([A, CASES]) => {
      const { layout, camera } = await window.app.$scene3d();
      const L = layout.boardLayout(A, { size: 6 });
      return CASES.map(([rotation, perspective]) => {
        const f = camera.fit({ rotation, metrics: A, layout: L, perspective });
        const cam = camera.cameraFor({
          matrix: camera.cssMatrix({ rotation, ...f }),
          metrics: A,
          layout: L,
          perspective,
        });
        const pts = camera.fitPoints(L).map((p) => camera.project(cam, p));
        const xs = pts.map((p) => p[0]),
          ys = pts.map((p) => p[1]);
        return {
          f,
          box: [
            Math.min(...xs),
            Math.min(...ys),
            Math.max(...xs),
            Math.max(...ys),
          ],
          points: pts.length,
        };
      });
    },
    [A, CASES]
  );
  results.forEach(({ f, box, points }, i) => {
    const [rotation, , expected] = CASES[i];
    expect(points).toBe(12);
    expect(f.scale, `${rotation} scale`).toBeCloseTo(expected.scale, 2);
    expect(Math.abs(f.x - expected.x), `${rotation} x`).toBeLessThan(0.3);
    expect(Math.abs(f.y - expected.y), `${rotation} y`).toBeLessThan(0.3);
    if (Math.hypot(...rotation) >= 0.3) {
      // Inside the space less 5% of its shorter side all round, touching top and bottom, centered
      expect(box[0]).toBeGreaterThan(29.1 - 0.5);
      expect(box[2]).toBeLessThan(1250.9 + 0.5);
      expect(box[1]).toBeCloseTo(29.1, 0);
      expect(box[3]).toBeCloseTo(552.9, 0);
      expect((box[0] + box[2]) / 2).toBeCloseTo(640, 0);
    }
  });
});

test("a steep tilt is fitted whole, as a turntable's view", async ({
  page,
}) => {
  // The 3D view's tilts past the 2.5D board's limit, where the view is a
  // turntable's.
  // With the strongest perspective a short window gives, too, where the fit
  // has the most trouble settling.
  const STEEP = [
    [0, 1.5],
    [0, 2.5],
    [1, 2.5],
    [-0.7, 2],
  ];
  const results = await page.evaluate(
    async ([A, STEEP]) => {
      const { layout, camera } = await window.app.$scene3d();
      const L = layout.boardLayout(A, { size: 6 });
      const results = [];
      for (const rotation of STEEP)
        for (const perspective of [1200, 800, 500, 0]) {
          const f = camera.fit({
            rotation,
            metrics: A,
            layout: L,
            perspective,
          });
          const args = { rotation, ...f };
          const cam = camera.cameraFor({
            matrix: camera.cssMatrix(args),
            metrics: A,
            layout: L,
            perspective,
          });
          const pts = camera.fitPoints(L).map((p) => camera.project(cam, p));
          const xs = pts.map((p) => p[0]),
            ys = pts.map((p) => p[1]);
          // The matrix is what the browser makes of the transform (whose
          // lengths it keeps as 32-bit floats, as the fit's aren't)
          const exact = { ...args, x: Math.fround(f.x), y: Math.fround(f.y) };
          const dom = new DOMMatrix(camera.cssTransform(exact));
          let matrix = 0;
          const m = camera.cssMatrix(exact);
          dom
            .toFloat64Array()
            .forEach((v, i) => (matrix = Math.max(matrix, Math.abs(v - m[i]))));
          // The camera sees what CSS draws, as "the camera sees what CSS
          // draws" works it out
          let seen = 0;
          for (const p of [
            [-3, 0, -3],
            [3, 0, 3],
            [0, 1.5, 0],
            [L.panel.x1, 0.5, -3],
            [L.frame.x0, 0.05, L.frame.z1],
          ]) {
            const q = dom.transformPoint(
              new DOMPoint(
                L.unit * p[0] + L.board.x,
                L.unit * p[2] + L.board.y,
                L.unit * p[1]
              )
            );
            const k = perspective ? perspective / (perspective - q.z) : 1;
            const css = [
              640 + (A.origin.x + q.x - 640) * k,
              291 + (A.origin.y + q.y - 291) * k,
            ];
            const mine = camera.project(cam, p);
            seen = Math.max(
              seen,
              Math.abs(css[0] - mine[0]),
              Math.abs(css[1] - mine[1])
            );
          }
          const turntable =
            camera.cssTransform(args) ===
            camera.cssTransform({
              turntable: [-45 * rotation[0], 30 * rotation[1]],
              ...f,
            });
          results.push({
            label: `${rotation} ${perspective}`,
            rotation,
            f,
            box: [
              Math.min(...xs),
              Math.min(...ys),
              Math.max(...xs),
              Math.max(...ys),
            ],
            matrix,
            seen,
            turntable,
          });
        }
      return results;
    },
    [A, STEEP]
  );
  expect(results).toHaveLength(16);
  results.forEach(({ label, f, box, matrix, seen, turntable }) => {
    expect(Number.isFinite(f.scale) && f.scale > 0, label).toBe(true);
    // Inside the space less 5% of its shorter side all round, centered, as
    // "the fit fills the space under tilt"; touching top and bottom, or,
    // where the board seen low down is wider than the space allows, the
    // sides
    expect(box[0], label).toBeGreaterThan(29.1 - 0.5);
    expect(box[2], label).toBeLessThan(1250.9 + 0.5);
    expect(box[1], label).toBeGreaterThan(29.1 - 0.5);
    expect(box[3], label).toBeLessThan(552.9 + 0.5);
    expect((box[0] + box[2]) / 2, label).toBeCloseTo(640, 0);
    expect((box[1] + box[3]) / 2, label).toBeCloseTo(291, 0);
    const touches = (a, b) => Math.abs(a - b) < 0.5;
    expect(
      (touches(box[1], 29.1) && touches(box[3], 552.9)) ||
        (touches(box[0], 29.1) && touches(box[2], 1250.9)),
      `${label} ${box}`
    ).toBe(true);
    // Seen from the side the tilt is toward, as at a lower tilt, and not
    // spun onto its edge by the turn about the screen's normal
    expect(Math.abs(box[2] - box[0]), label).toBeGreaterThan(
      Math.abs(box[3] - box[1])
    );
    expect(matrix, label).toBeLessThan(1e-9);
    expect(seen, label).toBeLessThan(0.01);
    // One unit of tilt is 30° from straight above, one across it 45° round
    expect(turntable, label).toBe(true);
  });
});

test("the fit of a tilt that isn't a number is the 2D position", async ({
  page,
}) => {
  const fits = await page.evaluate(async (A) => {
    const { layout, camera } = await window.app.$scene3d();
    const L = layout.boardLayout(A, { size: 6 });
    return [
      [NaN, 1],
      [0, Infinity],
    ].map((rotation) =>
      camera.fit({ rotation, metrics: A, layout: L, perspective: 1200 })
    );
  }, A);
  fits.forEach((f) => expect(f).toEqual({ scale: 1, x: 0, y: 0 }));
});

test("zoom scales about the board's centre", async ({ page }) => {
  const ROTATIONS = [
    [0, 0],
    [0, 0.65],
    [0.6, 0.8],
    [-1, 1],
  ];
  const results = await page.evaluate(
    async ([A, ROTATIONS]) => {
      const { layout, camera } = await window.app.$scene3d();
      const L = layout.boardLayout(A, { size: 6 });
      const results = [];
      ROTATIONS.forEach((rotation) => {
        [1200, 0].forEach((perspective) => {
          const args = { rotation, metrics: A, layout: L, perspective };
          const base = camera.fit(args);
          const cam = (t) =>
            camera.cameraFor({
              matrix: camera.cssMatrix({ rotation, ...t }),
              metrics: A,
              layout: L,
              perspective,
            });
          const span = (c) =>
            Math.hypot(
              ...[0, 1].map(
                (i) =>
                  camera.project(c, [3, 0, 0])[i] -
                  camera.project(c, [-3, 0, 0])[i]
              )
            );
          // The whole board's centre, the view's pivot
          const pivot = [L.center.x, 0, L.center.z];
          const centre = camera.project(cam(base), pivot);
          const same = camera.zoomed({ base, zoom: 1, ...args });
          [0.5, 2, 3].forEach((zoom) => {
            const z = camera.zoomed({ base, zoom, ...args });
            const c = cam(z);
            const at = camera.project(c, pivot);
            results.push({
              label: `${rotation} ${perspective} ${zoom}`,
              flat: rotation[0] === 0 && rotation[1] === 0,
              moved: Math.hypot(at[0] - centre[0], at[1] - centre[1]),
              span: span(c),
              expectedSpan: zoom * span(cam(base)),
              scale: z.scale / base.scale,
              zoom,
              same: same === base,
            });
          });
        });
      });
      return results;
    },
    [A, ROTATIONS]
  );
  expect(results).toHaveLength(24);
  results.forEach((r) => {
    expect(r.same, r.label).toBe(true);
    expect(r.scale, r.label).toBeCloseTo(r.zoom, 6);
    expect(r.moved, r.label).toBeLessThan(0.05);
    if (r.flat) {
      expect(Math.abs(r.span - r.expectedSpan), r.label).toBeLessThan(0.01);
    }
  });
});

// A turntable's views, [azimuth, elevation] in degrees
const TURNTABLES = [];
for (const azimuth of [0, 45, 90, 180, 270])
  for (const elevation of [0, 40, 75]) TURNTABLES.push([azimuth, elevation]);

test("the turntable's transform is what the browser and the camera make of it", async ({
  page,
}) => {
  const { matrix, seen, text } = await page.evaluate(
    async ([A, TURNTABLES]) => {
      const { layout, camera } = await window.app.$scene3d();
      const L = layout.boardLayout(A, { size: 6 });
      let matrix = 0,
        seen = 0;
      for (const turntable of [...TURNTABLES, [-30, 20], [400, 60]])
        for (const d of [0, 800, 1385.6406]) {
          const args = { turntable, scale: 0.8, x: 12, y: -30 };
          const M = new DOMMatrix(camera.cssTransform(args));
          const m = camera.cssMatrix(args);
          M.toFloat64Array().forEach(
            (v, i) => (matrix = Math.max(matrix, Math.abs(v - m[i])))
          );
          // As "the camera sees what CSS draws" works it out
          const cam = camera.cameraFor({
            matrix: m,
            metrics: A,
            layout: L,
            perspective: d,
          });
          for (const p of [
            [-3, 0, -3],
            [3, 0, 3],
            [0, 1.5, 0],
            [L.panel.x1, 0.5, -3],
            [L.frame.x0, 0.05, L.frame.z1],
          ]) {
            const q = M.transformPoint(
              new DOMPoint(
                L.unit * p[0] + L.board.x,
                L.unit * p[2] + L.board.y,
                L.unit * p[1]
              )
            );
            const k = d ? d / (d - q.z) : 1;
            const css = [
              640 + (A.origin.x + q.x - 640) * k,
              291 + (A.origin.y + q.y - 291) * k,
            ];
            const mine = camera.project(cam, p);
            seen = Math.max(
              seen,
              Math.abs(css[0] - mine[0]),
              Math.abs(css[1] - mine[1])
            );
          }
        }
      return {
        matrix,
        seen,
        text: camera.cssTransform({ turntable: [45, 30] }),
      };
    },
    [A, TURNTABLES]
  );
  expect(matrix).toBeLessThan(1e-9);
  expect(seen).toBeLessThan(0.01);
  expect(text).toBe(
    "translate(0px, 0px) scale3d(1, 1, 1) rotateX(30deg) rotateZ(45deg)"
  );
});

test("the view turns, tilts and scales about the whole board's centre", async ({
  page,
}) => {
  const worst = await page.evaluate(
    async ([A, TILTS, TURNTABLES]) => {
      const { layout, camera } = await window.app.$scene3d();
      let worst = 0;
      for (const size of [3, 6, 8]) {
        const L = layout.boardLayout(A, { size });
        const views = [
          ...TILTS.map((rotation) => ({ rotation })),
          ...TURNTABLES.map((turntable) => ({ turntable })),
        ];
        for (const view of views)
          for (const scale of [0.7, 1, 1.3])
            for (const perspective of [1385.6406, 800, 0]) {
              const transform = { ...view, scale, x: 12, y: -30 };
              const cam = camera.cameraFor({
                matrix: camera.cssMatrix(transform),
                metrics: A,
                layout: L,
                perspective,
              });
              // The middle of the container, squares, side panel, header
              // and all, drawn where the 2D board has it, moved by the
              // transform's offset alone
              const [x, y] = camera.project(cam, [L.center.x, 0, L.center.z]);
              worst = Math.max(
                worst,
                Math.abs(x - A.origin.x - 12),
                Math.abs(y - A.origin.y + 30)
              );
            }
        // The CSS transform-origin is that point, in px from the
        // container's corner
        worst = Math.max(
          worst,
          camera.transformOrigin(A) === `${A.width / 2}px ${A.height / 2}px`
            ? 0
            : Infinity
        );
      }
      return worst;
    },
    [A, TILTS, TURNTABLES]
  );
  expect(worst).toBeLessThan(1e-6);
});

test("the turntable keeps the default tilt's size from every side", async ({
  page,
}) => {
  const results = await page.evaluate(
    async ([A, TURNTABLES]) => {
      const { layout, camera } = await window.app.$scene3d();
      const results = [];
      // A wide space and a narrow one, a small board and a large one
      const NARROW = {
        ...A,
        space: { width: 420, height: 760 },
        origin: { x: 210, y: 380 },
      };
      for (const metrics of [A, NARROW])
        for (const size of [3, 6, 8])
          for (const perspective of [1385.6406, 800, 0]) {
            const L = layout.boardLayout(metrics, { size });
            const args = { metrics, layout: L, perspective };
            // The straight-down view's fit, as Tilt has it there, and the
            // default tilt's, whose size the turntable keeps
            const top = camera.fit({ rotation: [0, 0], ...args });
            const home = camera.fit({ rotation: [0, 0.65], ...args });
            const camOf = (turntable, f) =>
              camera.cameraFor({
                matrix: camera.cssMatrix({ turntable, ...f }),
                ...args,
              });
            // The centre of the whole board, the view's pivot, and how far
            // the camera is from it: in the world for a perspective camera,
            // the frustum's half height for an orthographic one
            const centre = [L.center.x, 0, L.center.z];
            const reach = (cam) =>
              cam.orthographic
                ? cam.halfHeight
                : Math.hypot(...cam.position.map((v, i) => v - centre[i]));
            // The middle of the box of what the fit keeps in the space, as
            // drawn
            const boxMiddle = (cam) => {
              const ys = camera
                .fitPoints(L)
                .map((p) => camera.project(cam, p)[1]);
              return (Math.min(...ys) + Math.max(...ys)) / 2;
            };
            for (const turntable of TURNTABLES) {
              const f = camera.fit({ turntable, ...args });
              const cam = camOf(turntable, f);
              // The same elevation, unturned
              const unturned = [0, turntable[1]];
              const g = camera.fit({ turntable: unturned, ...args });
              const camUnturned = camOf(unturned, g);
              results.push({
                label: `${metrics.space.width} ${size} ${perspective} ${turntable}`,
                elevation: turntable[1],
                f,
                g,
                top,
                home,
                reach: reach(cam) / reach(camUnturned),
                drawn: camera.project(cam, centre),
                box: boxMiddle(camUnturned),
                middle: [metrics.space.width / 2, metrics.space.height / 2],
                // Where the 2D board has the whole board's centre
                pivot: [metrics.origin.x, metrics.origin.y],
              });
            }
          }
      return results;
    },
    [A, TURNTABLES]
  );
  expect(results).toHaveLength(2 * 3 * 3 * 15);
  results.forEach(
    ({
      label,
      elevation,
      f,
      g,
      top,
      home,
      reach,
      drawn,
      box,
      middle,
      pivot,
    }) => {
      // From straight above, the tilt's is the 2D position
      expect(top, label).toEqual({ scale: 1, x: 0, y: 0 });
      // The default tilt's size at every azimuth and elevation, moved up or
      // down only, by as much at every azimuth of an elevation: the board
      // turns in place
      expect(f.scale, label).toBe(home.scale);
      expect(f.x, label).toBe(0);
      expect(f.y, label).toBe(g.y);
      // The camera as far from the board's centre as from the unturned view
      expect(reach, label).toBeCloseTo(1, 9);
      // The whole board's centre, which the view turns about, drawn where
      // the 2D board has it, moved by the fit's offset: at every azimuth the
      // same point, in the middle of the space across
      expect(Math.abs(drawn[0] - pivot[0] - f.x), label).toBeLessThan(1e-6);
      expect(Math.abs(drawn[1] - pivot[1] - f.y), label).toBeLessThan(1e-6);
      expect(Math.abs(drawn[0] - middle[0]), label).toBeLessThan(1e-6);
      if (elevation === 0) {
        // From straight above, not moved: the 2D position, at that size
        expect(f, label).toEqual({ scale: home.scale, x: 0, y: 0 });
      } else {
        // Lower down, the board, unturned, drawn in the middle of the canvas
        expect(Math.abs(box - middle[1]), label).toBeLessThan(0.05);
      }
    }
  );
});

test("at the defaults, the turntable draws the tilt's picture", async ({
  page,
}) => {
  const worst = await page.evaluate(async (A) => {
    const { layout, camera, dimensions } = await window.app.$scene3d();
    const NARROW = {
      ...A,
      space: { width: 420, height: 760 },
      origin: { x: 210, y: 380 },
    };
    let worst = 0;
    for (const metrics of [A, NARROW])
      for (const size of [3, 6, 8])
        for (const perspective of [1385.6406, 800, 0]) {
          const L = layout.boardLayout(metrics, { size });
          const args = { metrics, layout: L, perspective };
          const camOf = (view) =>
            camera.cameraFor({
              matrix: camera.cssMatrix({ ...view, ...camera.fit(view) }),
              ...args,
            });
          const tilt = camOf({ rotation: [0, 0.65], ...args });
          const turntable = camOf({ turntable: [0, 19.5], ...args });
          const f = L.frame;
          for (const p of [
            [f.x0, dimensions.LIP, f.z0],
            [f.x1, dimensions.LIP, f.z0],
            [f.x0, dimensions.LIP, f.z1],
            [f.x1, dimensions.LIP, f.z1],
          ]) {
            const a = camera.project(tilt, p);
            const b = camera.project(turntable, p);
            worst = Math.max(worst, Math.hypot(a[0] - b[0], a[1] - b[1]));
          }
        }
    return worst;
  }, A);
  expect(worst).toBeLessThan(0.5);
});

test("the turntable board is in the middle of its space across from every side", async ({
  page,
}) => {
  // The 2D board as measure() reads it in a 450 x 1000 window, portrait,
  // the side panel and the header shown, and its perspective
  const PORTRAIT = {
    space: { width: 450, height: 782 },
    origin: { x: 225, y: 391 },
    width: 405,
    height: 344.391,
    cols: [0, 313.547, 91.4531],
    rows: [0, 30.8438, 313.547, 0, 0],
    em: 13.7177,
  };
  const results = await page.evaluate(
    async ([A, PORTRAIT]) => {
      const { layout, camera } = await window.app.$scene3d();
      const results = [];
      for (const [metrics, perspective] of [
        [A, 1385.6406],
        [A, 0],
        [PORTRAIT, 1732.0508],
        [PORTRAIT, 0],
      ]) {
        const L = layout.boardLayout(metrics, { size: 6 });
        for (const azimuth of [0, 45, 90, 135, 180, 225, 270, 315])
          for (const elevation of [20, 45, 70]) {
            const turntable = [azimuth, elevation];
            const f = camera.fit({
              turntable,
              metrics,
              layout: L,
              perspective,
            });
            const cam = camera.cameraFor({
              matrix: camera.cssMatrix({ turntable, ...f }),
              metrics,
              layout: L,
              perspective,
            });
            const xs = camera
              .fitPoints(L)
              .map((p) => camera.project(cam, p)[0]);
            results.push({
              label: `${metrics.space.width}x${metrics.space.height} ${perspective} ${turntable}`,
              perspective,
              azimuth,
              portrait: metrics === PORTRAIT,
              // How far the middle of the board's box is from the space's,
              // across
              off:
                (Math.min(...xs) + Math.max(...xs)) / 2 -
                metrics.space.width / 2,
            });
          }
      }
      return results;
    },
    [A, PORTRAIT]
  );
  expect(results).toHaveLength(4 * 8 * 3);
  results.forEach(({ label, perspective, azimuth, portrait, off }) => {
    // The board turns about its middle, which is in the middle across, and
    // so is its box from the front, the back, the sides and orthographic.
    // Seen at a slant from a corner, the near side of a board that isn't
    // square is drawn larger than the far side, which leaves its box off
    // to the side: at most 9.65 px at 1280 x 582 and 3.34 px in portrait,
    // seen from 70°, less from higher up.
    expect(Math.abs(off), label).toBeLessThan(
      perspective && azimuth % 90 ? (portrait ? 3.5 : 10) : 1e-6
    );
  });
});

test("the tilt's fit has no jump where it turns into a turntable's view", async ({
  page,
}) => {
  const worst = await page.evaluate(async (A) => {
    const { layout, camera } = await window.app.$scene3d();
    const L = layout.boardLayout(A, { size: 6 });
    const worst = { scale: 0, x: 0, y: 0 };
    for (const x of [-1, 0, 0.6])
      for (const perspective of [1385.6406, 0]) {
        let last = null;
        // Across the hand-over, y from 0.9 to 1.6
        for (let y = 0.9; y <= 1.6 + 1e-9; y += 0.01) {
          const f = camera.fit({
            rotation: [x, y],
            metrics: A,
            layout: L,
            perspective,
          });
          if (last) {
            worst.scale = Math.max(
              worst.scale,
              Math.abs(Math.log(f.scale / last.scale))
            );
            worst.x = Math.max(worst.x, Math.abs(f.x - last.x));
            worst.y = Math.max(worst.y, Math.abs(f.y - last.y));
          }
          last = f;
        }
      }
    return worst;
  }, A);
  // A step of 0.01 changes the size by well under a percent, and moves the
  // board by under a pixel either way: a jump would move it by many
  expect(worst.scale).toBeLessThan(0.01);
  expect(worst.x).toBeLessThan(1);
  expect(worst.y).toBeLessThan(1);
});

test("a vertical drag through the tilt's hand-over never turns back", async ({
  page,
}) => {
  // Up the tilt at each x, as a vertical drag takes it, with the fit as the
  // view applies it, across the blend from the 2.5D tilt to the turntable's
  // view: how far the camera's elevation, heading and roll, and each corner
  // of the frame drawn, go back on themselves (the length of the path less
  // the distance between its ends, halved). None turns back: as the drag
  // goes on, the view goes on the same way.
  const results = await page.evaluate(async (A) => {
    const { layout, camera, dimensions } = await window.app.$scene3d();
    const L = layout.boardLayout(A, { size: 6 });
    const f = L.frame;
    const corners = [
      [f.x0, dimensions.LIP, f.z0],
      [f.x1, dimensions.LIP, f.z0],
      [f.x0, dimensions.LIP, f.z1],
      [f.x1, dimensions.LIP, f.z1],
    ];
    const DEG = 180 / Math.PI;
    const BLEND = [1, 1.5];
    const back = (values) => {
      let path = 0;
      for (let i = 1; i < values.length; i++) {
        path += Math.abs(values[i] - values[i - 1]);
      }
      return (path - Math.abs(values[values.length - 1] - values[0])) / 2;
    };
    const results = [];
    for (const x of [0, 0.15, 0.3, 0.6, 1, -0.6])
      for (const perspective of [1385.6406, 0]) {
        const views = [];
        // The angles from before the blend (y 1) to past its end (1.5),
        // across both joins
        for (let y = 0.8; y <= 1.7 + 1e-9; y += 0.005) {
          const rotation = [x, y];
          const fit = camera.fit({
            rotation,
            metrics: A,
            layout: L,
            perspective,
          });
          const cam = camera.cameraFor({
            matrix: camera.cssMatrix({ rotation, ...fit }),
            metrics: A,
            layout: L,
            perspective,
          });
          // The camera's right and its line of sight, in the world
          const [qx, qy, qz, qw] = cam.quaternion;
          const right = [
            1 - 2 * (qy * qy + qz * qz),
            2 * (qx * qy + qw * qz),
            2 * (qx * qz - qw * qy),
          ];
          const ahead = [
            -2 * (qx * qz + qw * qy),
            -2 * (qy * qz - qw * qx),
            -(1 - 2 * (qx * qx + qy * qy)),
          ];
          views.push({
            y,
            elevation: Math.acos(-ahead[1]) * DEG,
            heading: Math.atan2(ahead[0], -ahead[2]) * DEG,
            roll: Math.asin(right[1]) * DEG,
            corners: corners.map((p) => camera.project(cam, p)),
          });
        }
        // The corners within the blend only: below it, the 2.5D tilt's own
        // turn (-x·y·45°) swings a corner back by up to 20 px as y grows, as
        // it always has
        const blend = views.filter(
          (v) => v.y >= BLEND[0] - 1e-9 && v.y <= BLEND[1] + 1e-9
        );
        const worstCorner = Math.max(
          ...corners.flatMap((_, i) =>
            [0, 1].map((c) => back(blend.map((v) => v.corners[i][c])))
          )
        );
        results.push({
          label: `x ${x}, ${perspective ? "perspective" : "orthographic"}`,
          elevation: back(views.map((v) => v.elevation)),
          heading: back(views.map((v) => v.heading)),
          roll: back(views.map((v) => v.roll)),
          corner: worstCorner,
        });
      }
    return results;
  }, A);
  expect(results).toHaveLength(12);
  results.forEach(({ label, elevation, heading, roll, corner }) => {
    // Angles to a hundredth of a degree. A corner's x or y on its own may
    // give back up to 3 px as the board turns and tilts at once and the fit
    // follows it; a swing past the end and back gave back 5 to 27.
    expect(elevation, `${label}: elevation`).toBeLessThan(0.01);
    expect(heading, `${label}: heading`).toBeLessThan(0.01);
    expect(roll, `${label}: roll`).toBeLessThan(0.01);
    expect(corner, `${label}: a corner`).toBeLessThan(4);
  });
});

test("the turntable's fit of a view that isn't a number is the 2D position", async ({
  page,
}) => {
  const fits = await page.evaluate(async (A) => {
    const { layout, camera } = await window.app.$scene3d();
    const L = layout.boardLayout(A, { size: 6 });
    return [
      [NaN, 30],
      [45, Infinity],
    ].map((turntable) =>
      camera.fit({ turntable, metrics: A, layout: L, perspective: 1200 })
    );
  }, A);
  fits.forEach((f) => expect(f).toEqual({ scale: 1, x: 0, y: 0 }));
});

test("zoom keeps the turntable board's centre", async ({ page }) => {
  const results = await page.evaluate(
    async ([A, TURNTABLES]) => {
      const { layout, camera } = await window.app.$scene3d();
      const L = layout.boardLayout(A, { size: 6 });
      const results = [];
      for (const turntable of TURNTABLES)
        for (const perspective of [1200, 0]) {
          const args = { turntable, metrics: A, layout: L, perspective };
          const base = camera.fit(args);
          const at = (t) =>
            camera.project(
              camera.cameraFor({
                matrix: camera.cssMatrix({ turntable, ...t }),
                metrics: A,
                layout: L,
                perspective,
              }),
              // The whole board's centre, the view's pivot
              [L.center.x, 0, L.center.z]
            );
          const centre = at(base);
          for (const zoom of [0.5, 2, 3]) {
            const z = camera.zoomed({ base, zoom, ...args });
            const moved = at(z);
            results.push({
              label: `${turntable} ${perspective} ${zoom}`,
              moved: Math.hypot(moved[0] - centre[0], moved[1] - centre[1]),
              scale: z.scale / base.scale,
              zoom,
            });
          }
        }
      return results;
    },
    [A, TURNTABLES]
  );
  expect(results).toHaveLength(90);
  results.forEach((r) => {
    expect(r.scale, r.label).toBeCloseTo(r.zoom, 6);
    expect(r.moved, r.label).toBeLessThan(0.05);
  });
});

test("the turntable never rolls, and is isometric at 45° and 54.7°", async ({
  page,
}) => {
  const results = await page.evaluate(async (A) => {
    const { layout, camera } = await window.app.$scene3d();
    const L = layout.boardLayout(A, { size: 6 });
    const results = [];
    // Turned to 45°, then lowered to the limit; and the reverse
    const paths = [
      [
        [0, 20],
        [45, 20],
        [45, 54.7356],
        [45, 75],
      ],
      [
        [0, 20],
        [0, 75],
        [45, 75],
        [45, 54.7356],
      ],
    ];
    for (const path of paths)
      for (const turntable of path)
        for (const perspective of [1200, 0]) {
          const f = camera.fit({
            turntable,
            metrics: A,
            layout: L,
            perspective,
          });
          const cam = camera.cameraFor({
            matrix: camera.cssMatrix({ turntable, ...f }),
            metrics: A,
            layout: L,
            perspective,
          });
          // The camera's own right, in the world: level with the table
          const [x, y, z, w] = cam.quaternion;
          const right = [
            1 - 2 * (y * y + z * z),
            2 * (x * y + w * z),
            2 * (x * z - w * y),
          ];
          // The board's three axes as drawn, from its centre
          const o = camera.project(cam, [0, 0, 0]);
          const axis = (p) => {
            const q = camera.project(cam, p);
            return [q[0] - o[0], q[1] - o[1]];
          };
          results.push({
            label: `${path[0]}→${turntable} ${perspective}`,
            turntable,
            perspective,
            roll: right[1],
            up: axis([0, 1, 0]),
            lengths: [axis([1, 0, 0]), axis([0, 1, 0]), axis([0, 0, 1])].map(
              (v) => Math.hypot(...v)
            ),
          });
        }
    return results;
  }, A);
  expect(results).toHaveLength(16);
  results.forEach(({ label, turntable, perspective, roll, up, lengths }) => {
    expect(Math.abs(roll), label).toBeLessThan(1e-9);
    if (!perspective) {
      // The board's vertical axis drawn straight up the screen
      expect(Math.abs(up[0]), label).toBeLessThan(1e-6);
      if (turntable[0] === 45 && turntable[1] === 54.7356) {
        expect(lengths[1] / lengths[0], label).toBeCloseTo(1, 4);
        expect(lengths[2] / lengths[0], label).toBeCloseTo(1, 4);
      }
    }
  });
});

test("a turntable eases the shorter way round", async ({ page }) => {
  const views = await page.evaluate(async () => {
    const { motion } = await window.app.$scene3d();
    const view = (turntable) => ({
      rotation: [0, 0],
      turntable,
      scale: 1,
      x: 0,
      y: 0,
    });
    return [
      [350, 10],
      [10, 350],
      [370, 10],
      [0, 180 + 90],
      [720 + 30, 60],
    ].map(([from, to]) => ({
      from,
      to,
      half: motion.viewAt(view([from, 30]), view([to, 50]), 0.5).turntable,
      end: motion.viewAt(view([from, 30]), view([to, 50]), 1).turntable,
    }));
  });
  const turned = (a, b) => ((((b - a) % 360) + 540) % 360) - 180;
  views.forEach(({ from, to, half, end }) => {
    const way = turned(from, to);
    // Part of the way from `from` toward `to`, the shorter way round
    const gone = half[0] - from;
    expect(Math.sign(gone) || 0, `${from}→${to}`).toBe(Math.sign(way) || 0);
    expect(Math.abs(gone), `${from}→${to}`).toBeLessThanOrEqual(
      Math.abs(way) + 1e-9
    );
    expect(half[1]).toBeGreaterThan(30);
    expect(half[1]).toBeLessThan(50);
    expect(end).toEqual([to, 50]);
  });
});

// The 3D view's tilt [x, y]: today's up to y = 1 (all the 2.5D board can
// show), a turntable's view from y = 1.5 (elevation 30°·y, azimuth 45°·x),
// and between them the one turned into the other
test("up to the 2.5D board's limit the 3D tilt is as it was", async ({
  page,
}) => {
  const results = await page.evaluate(async () => {
    const { camera } = await window.app.$scene3d();
    const results = [];
    for (const x of [-1, -0.6, 0, 0.3, 1])
      for (const y of [0, 0.3, 0.65, 0.9, 1]) {
        const args = { rotation: [x, y], scale: 0.9, x: 5, y: -7 };
        // As the previous transform wrote it
        const was = `translate(5px, -7px) scale3d(0.9, 0.9, 0.9) rotateZ(${
          -x * y * 45
        }deg) rotate3d(${y}, ${x}, 0, ${Math.hypot(x, y) * 30}deg)`;
        const dom = new DOMMatrix(was).toFloat64Array();
        let matrix = 0;
        camera
          .cssMatrix(args)
          .forEach((v, i) => (matrix = Math.max(matrix, Math.abs(v - dom[i]))));
        results.push({
          label: `${x}, ${y}`,
          same: camera.cssTransform(args) === was,
          matrix,
        });
      }
    return results;
  });
  results.forEach(({ label, same, matrix }) => {
    expect(same, label).toBe(true);
    expect(matrix, label).toBeLessThan(1e-9);
  });
});

test("low down the 3D tilt is a turntable: level, turned 45° per unit, isometric", async ({
  page,
}) => {
  const results = await page.evaluate(async (A) => {
    const { layout, camera } = await window.app.$scene3d();
    const L = layout.boardLayout(A, { size: 6 });
    const results = [];
    // To x = 1 high up, then down to the limit; and the reverse; and on the
    // way, the elevation where an orthographic view is isometric
    const ISO = Math.acos(1 / Math.sqrt(3)) * (180 / Math.PI);
    const paths = [
      [
        [1, 1.5],
        [1, ISO / 30],
        [1, 2.5],
      ],
      [
        [0, 2.5],
        [0.5, 2.5],
        [1, 2.5],
        [1, 2],
        [-1, 1.5],
        [-0.5, 2.2],
      ],
    ];
    for (const path of paths)
      for (const rotation of path)
        for (const perspective of [1200, 0]) {
          const f = camera.fit({
            rotation,
            metrics: A,
            layout: L,
            perspective,
          });
          const args = { rotation, ...f };
          const [x, y] = rotation;
          const turntable = { turntable: [-45 * x, 30 * y], ...f };
          const cam = camera.cameraFor({
            matrix: camera.cssMatrix(args),
            metrics: A,
            layout: L,
            perspective,
          });
          const [qx, qy, qz, qw] = cam.quaternion;
          // The camera's right, in the world: level with the table
          const roll = 2 * (qx * qy + qw * qz);
          const o = camera.project(cam, [0, 0, 0]);
          const axis = (p) => {
            const q = camera.project(cam, p);
            return [q[0] - o[0], q[1] - o[1]];
          };
          results.push({
            label: `${rotation} ${perspective}`,
            iso: Math.abs(y - ISO / 30) < 1e-9 && x === 1,
            perspective,
            same: camera.cssTransform(args) === camera.cssTransform(turntable),
            roll,
            up: axis([0, 1, 0]),
            lengths: [axis([1, 0, 0]), axis([0, 1, 0]), axis([0, 0, 1])].map(
              (v) => Math.hypot(...v)
            ),
          });
        }
    return results;
  }, A);
  expect(results).toHaveLength(18);
  results.forEach(({ label, iso, perspective, same, roll, up, lengths }) => {
    expect(same, label).toBe(true);
    expect(Math.abs(roll), label).toBeLessThan(1e-9);
    if (!perspective) {
      expect(Math.abs(up[0]), label).toBeLessThan(1e-6);
    }
    if (iso && !perspective) {
      expect(lengths[1] / lengths[0], label).toBeCloseTo(1, 4);
      expect(lengths[2] / lengths[0], label).toBeCloseTo(1, 4);
    }
  });
});

test("the 3D tilt turns from one into the other without a jump", async ({
  page,
}) => {
  const results = await page.evaluate(async () => {
    const { camera } = await window.app.$scene3d();
    const step = 0.005;
    const results = [];
    // Up the tilt at several x, and across it at several y, the largest
    // change of the rotation's matrix from one step to the next, and whether
    // the browser and the matrix agree on the way
    const walk = (label, at) => {
      let worst = 0,
        agree = 0,
        last = null;
      for (let t = 0; t <= 1 + 1e-9; t += step / 2.5) {
        const args = { rotation: at(t) };
        const m = camera.cssMatrix(args);
        if (last) {
          m.forEach((v, i) => (worst = Math.max(worst, Math.abs(v - last[i]))));
        }
        const dom = new DOMMatrix(camera.cssTransform(args)).toFloat64Array();
        m.forEach((v, i) => (agree = Math.max(agree, Math.abs(v - dom[i]))));
        last = m;
      }
      results.push({ label, worst, agree });
    };
    for (const x of [-1, -0.4, 0, 0.7, 1]) walk(`x ${x}`, (t) => [x, t * 2.5]);
    for (const y of [1, 1.1, 1.25, 1.4, 1.5])
      walk(`y ${y}`, (t) => [-1 + 2 * t, y]);
    return results;
  });
  results.forEach(({ label, worst, agree }) => {
    // A step of 0.005 turns the view by well under a degree
    expect(worst, label).toBeLessThan(0.02);
    expect(agree, label).toBeLessThan(1e-9);
  });
});

test("no view is drawn more than 80° from straight above, or from under the table", async ({
  page,
}) => {
  // A drag past the limit goes on a third as far until released: in tilt
  // the y passes 2.5 (and x passes ±1, sideways), in turntable the elevation
  // passes 75°. However far, the view drawn stops at 80°.
  const results = await page.evaluate(async (A) => {
    const { layout, camera, dimensions } = await window.app.$scene3d();
    const L = layout.boardLayout(A, { size: 6 });
    const table = dimensions.LIP - dimensions.FRAME_DEPTH;
    const views = [];
    for (let y = 2.5; y <= 4.0001; y += 0.25)
      for (const x of [-1.3, -0.5, 0, 0.5, 1, 1.3])
        views.push({ rotation: [x, y] });
    for (const y of [0, 0.5, 1, 1.25, 1.5])
      for (const x of [-3.5, -2.5, 2.5, 3.5]) views.push({ rotation: [x, y] });
    for (let elevation = 75; elevation <= 120.0001; elevation += 5)
      for (const azimuth of [0, 45, 90, 180, 300])
        views.push({ turntable: [azimuth, elevation] });
    const results = [];
    for (const view of views)
      for (const perspective of [1200, 500, 0]) {
        const f = camera.fit({ ...view, metrics: A, layout: L, perspective });
        for (const zoom of [1, 3]) {
          const t = camera.zoomed({
            base: f,
            zoom,
            ...view,
            metrics: A,
            layout: L,
            perspective,
          });
          const cam = camera.cameraFor({
            matrix: camera.cssMatrix({ ...view, ...t }),
            metrics: A,
            layout: L,
            perspective,
          });
          // The camera's back, in the world: its height is the cosine of the
          // view's angle from straight above
          const [qx, qy, qz, qw] = cam.quaternion;
          const back = 2 * (qy * qz - qw * qx);
          results.push({
            label: `${JSON.stringify(view)} ${perspective} ×${zoom}`,
            angle: (Math.acos(Math.max(-1, Math.min(1, back))) * 180) / Math.PI,
            above: cam.position[1] - table,
          });
        }
      }
    return results;
  }, A);
  expect(results.length).toBeGreaterThan(300);
  results.forEach(({ label, angle, above }) => {
    expect(angle, label).toBeLessThanOrEqual(80 + 1e-6);
    expect(above, label).toBeGreaterThan(0);
  });
});
