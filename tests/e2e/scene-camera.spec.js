// @ts-check
const { test, expect, openApp, loadPTN } = require("./helpers");
const { setUI, A, expectClose } = require("./scene-helpers");

test.beforeEach(async ({ page }) => {
  await openApp(page); // in 2D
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
  // container's center, then perspective from the center of the space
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
                  L.board.x + L.unit * p[0],
                  L.board.y + L.unit * p[2],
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
    const before = [el.style.transition, el.style.transform];
    let worst = 0;
    for (const rotation of TILTS) {
      const args = { rotation, scale: 0.85, x: 6, y: -9 };
      el.style.transition = "none";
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
    [el.style.transition, el.style.transform] = before;
    return worst;
  }, TILTS);
  expect(worst).toBeLessThan(0.05);
});

test("the fit fills the space under tilt and is the 2D position without", async ({
  page,
}) => {
  const CASES = [
    [[0, 0], 1385.6406, { scale: 1, x: 0, y: 0 }],
    [[0, 0.65], 1385.6406, { scale: 0.9656, x: 0, y: -17.88 }],
    [[0.5, 0.7], 1385.6406, { scale: 0.7988, x: -4.03, y: -28.87 }],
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

test("a steep tilt is fitted whole and held at 80°", async ({ page }) => {
  // The 3D view's tilts past the 2.5D board's limit; [1, 2.5] would be 81°.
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
                L.board.x + L.unit * p[0],
                L.board.y + L.unit * p[2],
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
          const angle = Number(
            /rotate3d\([^)]*, ([-\d.e]+)deg\)/.exec(
              camera.cssTransform(args)
            )[1]
          );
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
            angle,
          });
        }
      return results;
    },
    [A, STEEP]
  );
  expect(results).toHaveLength(16);
  results.forEach(({ label, rotation, f, box, matrix, seen, angle }) => {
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
    // One unit of tilt is 30°, up to 80°
    expect(angle, label).toBeCloseTo(
      Math.min(80, Math.hypot(...rotation) * 30),
      6
    );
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
          const centre = camera.project(cam(base), [0, 0, 0]);
          const same = camera.zoomed({ base, zoom: 1, ...args });
          [0.5, 2, 3].forEach((zoom) => {
            const z = camera.zoomed({ base, zoom, ...args });
            const c = cam(z);
            const at = camera.project(c, [0, 0, 0]);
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
