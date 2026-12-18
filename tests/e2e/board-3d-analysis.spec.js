// @ts-check
// The analysis visualizations on the 3D board: the suggested moves
// (scene3d/suggestions.js) and the evaluation bar (scene3d/evalBar.js).
const { test, expect, openApp, loadPTN } = require("./helpers");
const {
  setUI,
  resetView3D,
  useWebGLArgs,
  hasWebGL,
  choose,
  find,
  showing,
  sceneQuality,
  sceneAtRest,
  colorMatches,
  rgbOf,
  letClockGo,
} = require("./scene-helpers");
const { seedSuggestions, STACKS_PTN } = require("./analysis-helpers");

useWebGLArgs(test);

test.beforeEach(async ({ page }) => {
  await openApp(page); // in 2D
  test.skip(!(await hasWebGL(page)), "no WebGL here");
  await resetView3D(page);
  await setUI(page, "showAnalysisBoard", true);
});

// Into 3D at `tier`, at rest, seen from `rotation` (straight above: [0, 0]);
// with `full`, drawn as the app draws it (antialiased), not cheaply
const enter3D = async (
  page,
  tier = "medium",
  rotation = [0, 0.65],
  { full = false } = {}
) => {
  await sceneQuality(page, { tier, full });
  await setUI(page, "showAnalysisBoard", true);
  // Tilted by Board's boardRotation, not turned on the turntable
  await setUI(page, "board3DRotation", "tilt");
  await choose(page, "3d");
  await expect(showing(page)).toHaveCount(1, { timeout: 60000 });
  await find(page, "Board");
  await find(page, "BoardScene");
  await expect
    .poll(() => page.evaluate(() => Boolean(window.__vm.BoardScene.scene)), {
      timeout: 60000,
    })
    .toBe(true);
  await page.evaluate(
    (rotation) => (window.__vm.Board.boardRotation = rotation),
    rotation
  );
  await sceneAtRest(page);
};

// What the scene holds of the suggestions: the shapes last given, each
// one's opacity now and where it is going (in the order they are drawn),
// whether shapes given wait for the next frame, how many of each it draws,
// and the shader programs made so far
const drawn = (page) =>
  page.evaluate(() => {
    const { scene } = window.__vm.BoardScene;
    const shot = scene.snapshot();
    const stats = scene.stats();
    return JSON.parse(
      JSON.stringify({
        shapes: shot.suggestions,
        state: shot.suggestionState,
        waiting: shot.suggestionsWaiting,
        count: stats.suggestions,
        programs: stats.programs,
      })
    );
  });

// Once every suggestion is where it is going, none given waiting to be
// shown: what the scene then holds
const settled = async (page) => {
  let shown = null;
  await expect
    .poll(
      async () => {
        shown = await drawn(page);
        return (
          !shown.waiting &&
          shown.state.every(({ opacity, target }) => opacity === target)
        );
      },
      { timeout: 30000 }
    )
    .toBe(true);
  return shown;
};

// The colour shown at a point of the board's space, as the page shows it:
// the front canvas over the scene's
const shownAt = (page, point, offset = [0, 0]) =>
  page.evaluate(
    async ({ point, offset }) => {
      const { camera } = await window.app.$scene3d();
      const { scene, camera: cam } = window.__vm.BoardScene;
      const front = window.__vm.BoardScene.front();
      const ratio = front.width / front.getBoundingClientRect().width;
      const [px, py] = camera.project(cam, [point.x, point.y, point.z]);
      const x = px + offset[0];
      const y = py + offset[1];
      const back = scene.readPixel(x, y);
      const f = front
        .getContext("2d")
        .getImageData(Math.floor(x * ratio), Math.floor(y * ratio), 1, 1).data;
      const a = f[3] / 255;
      return [0, 1, 2].map((c) => Math.round(f[c] * a + back[c] * (1 - a)));
    },
    { point, offset }
  );

const themeColor = (page, key) =>
  page.evaluate(
    (key) => window.app.$store.state.ui.theme.colors[key].slice(0, 7),
    key
  );

const MOVES = [
  { ptn: "4c2+112", evaluation: 30 },
  { ptn: "a1", evaluation: 20 },
  { ptn: "Sb5", evaluation: 0 },
];

for (const tier of ["low", "medium", "high"]) {
  test(`suggestions show at ${tier}`, async ({ page }) => {
    await loadPTN(page, STACKS_PTN);
    await enter3D(page, tier);
    await seedSuggestions(page, MOVES);
    const { shapes, state, count } = await settled(page);
    expect(shapes.arrows.map((arrow) => arrow.key)).toEqual(["4c2+112"]);
    expect(shapes.pieces.map((piece) => piece.key)).toEqual(["a1", "Sb5"]);
    // Each at its strength
    const strengths = {};
    [...shapes.arrows, ...shapes.pieces].forEach((shape) => {
      strengths[shape.key] = shape.strength;
    });
    expect(state.map(({ key }) => key).sort()).toEqual(
      Object.keys(strengths).sort()
    );
    state.forEach(({ key, opacity }) => {
      expect(opacity, key).toBeCloseTo(strengths[key], 6);
    });
    expect(count).toEqual({ arrows: 1, pieces: 2, badges: 4 });
  });

  test(`turning Visualize Suggestions off fades them out at ${tier}`, async ({
    page,
  }) => {
    await loadPTN(page, STACKS_PTN);
    await enter3D(page, tier);
    await seedSuggestions(page, MOVES);
    await settled(page);
    await setUI(page, "showAnalysisBoard", false);
    // On their way out first, then gone
    const leaving = await drawn(page);
    expect(leaving.state.length).toBe(3);
    leaving.state.forEach(({ target }) => expect(target).toBe(0));
    await expect.poll(async () => (await drawn(page)).state.length).toBe(0);
    expect((await drawn(page)).count).toEqual({
      arrows: 0,
      pieces: 0,
      badges: 0,
    });
  });

  test(`a new suggestion compiles nothing at ${tier}`, async ({ page }) => {
    await loadPTN(page, STACKS_PTN);
    await enter3D(page, tier);
    const before = (await drawn(page)).programs;
    expect(before).toBeGreaterThan(0);
    await seedSuggestions(page, MOVES);
    await settled(page);
    await sceneAtRest(page);
    expect((await drawn(page)).programs).toBe(before);
    await seedSuggestions(page, [
      { ptn: "e3<", evaluation: 10 },
      { ptn: "Cd4", evaluation: 5 },
    ]);
    await settled(page);
    await sceneAtRest(page);
    expect((await drawn(page)).programs).toBe(before);
  });
}

test("the arrow is drawn where its arc is", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1200 });
  await loadPTN(page, STACKS_PTN);
  await enter3D(page, "high");
  await seedSuggestions(page, [{ ptn: "e3<", evaluation: 30 }]);
  const { shapes } = await settled(page);
  const middle = await page.evaluate(async (arc) => {
    const { suggestionShapes } = await window.app.$scene3d();
    return suggestionShapes.arcAt(arc, 0.5);
  }, shapes.arrows[0].arcs[0]);
  const fill = rgbOf(await themeColor(page, "player1flatOpaque"));
  const shown = await shownAt(page, middle);
  expect(
    colorMatches(shown, fill),
    `the arc's middle is ${shown}, the flat colour ${fill}`
  ).toBe(true);
  // and not there once they are off
  await setUI(page, "showAnalysisBoard", false);
  await expect.poll(async () => (await drawn(page)).state.length).toBe(0);
  expect(colorMatches(await shownAt(page, middle), fill)).toBe(false);
});

test("a count's badge shows over its arrow", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1200 });
  await loadPTN(page, STACKS_PTN);
  await enter3D(page, "high");
  await seedSuggestions(page, [{ ptn: "4c2+112", evaluation: 30 }]);
  const { shapes } = await settled(page);
  // The count dropped on c3: a black piece ends up on top there, so its
  // badge is black's, on white's arrow, which runs through it
  const badge = shapes.arrows[0].badges[1];
  expect(badge.color).toBe(2);
  const black = rgbOf(await themeColor(page, "player2flatOpaque"));
  const white = rgbOf(await themeColor(page, "player1flatOpaque"));
  // Beside its number, inside its disc: half its radius to the left
  const radius = await page.evaluate(
    async ({ badge }) => {
      const { camera, suggestionShapes } = await window.app.$scene3d();
      const cam = window.__vm.BoardScene.camera;
      const [x0] = camera.project(cam, [badge.x, badge.y, badge.z]);
      const [x1] = camera.project(cam, [
        badge.x + suggestionShapes.BADGE_SIZE / 2,
        badge.y,
        badge.z,
      ]);
      return Math.abs(x1 - x0);
    },
    { badge }
  );
  expect(radius).toBeGreaterThan(6);
  const shown = await shownAt(page, badge, [-radius * 0.55, 0]);
  expect(
    colorMatches(shown, black),
    `the badge is ${shown}, black's flat ${black}, white's ${white}`
  ).toBe(true);
});

test("a head nearer the eye covers a badge behind it", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1200 });
  // White's stack on c4 comes down toward the eye: a black piece is left
  // on c3, so its badge there is black's; the head ends on the tall stack
  // on c2, which from the front stands as high in the view as that badge
  await loadPTN(
    page,
    '[Size "5"]\n[TPS "x5/x2,211,x2/x5/x2,22222,x2/x5 1 10"]\n\n'
  );
  await enter3D(page, "medium", [0, 1.2]);
  await seedSuggestions(page, [{ ptn: "3c4-12", evaluation: 30 }]);
  const { shapes } = await settled(page);
  const [arrow] = shapes.arrows;
  const badge = arrow.badges.find((b) => !b.inHead);
  expect(badge.color).toBe(2);
  const black = rgbOf(await themeColor(page, "player2flatOpaque"));
  const white = rgbOf(await themeColor(page, "player1flatOpaque"));
  // Where the badge's disc and the head lie over each other in the view:
  // half the disc's radius toward the head's middle
  const at = await page.evaluate(
    async ({ badge, head }) => {
      const { camera, suggestionShapes } = await window.app.$scene3d();
      const cam = window.__vm.BoardScene.camera;
      const [x, y] = camera.project(cam, [badge.x, badge.y, badge.z]);
      const [x1] = camera.project(cam, [
        badge.x + suggestionShapes.BADGE_SIZE / 2,
        badge.y,
        badge.z,
      ]);
      const middle = ["x", "y", "z"].map(
        (k) => head.base[k] + (head.tip[k] - head.base[k]) / 3
      );
      const [hx, hy] = camera.project(cam, middle);
      return { radius: Math.abs(x1 - x), apart: Math.hypot(hx - x, hy - y) };
    },
    { badge, head: arrow.head }
  );
  // (they do overlap: the head's middle is within the disc's reach)
  expect(at.apart).toBeLessThan(at.radius * 2);
  const shown = await shownAt(page, badge, [-at.radius * 0.5, 0]);
  expect(
    colorMatches(shown, white),
    `over the badge is ${shown}, the head's white ${white}, black's ${black}`
  ).toBe(true);
});

test("the line begins flush with the base of the head it leaves", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1200 });
  await loadPTN(
    page,
    '[Size "5"]\n[TPS "x5/x2,211,x2/x5/x2,22222,x2/x5 1 10"]\n\n'
  );
  // From several sides: the line is round, and its end would else show
  // behind the base wherever that is not seen square on
  for (const rotation of [
    [1.2, 1.1],
    [3.14, 1.2],
    [-1.57, 1.3],
  ]) {
    await setUI(page, "showAnalysisBoard", true);
    await enter3D(page, "high", rotation);
    await seedSuggestions(page, [{ ptn: "3c4-12", evaluation: 30 }]);
    const { shapes } = await settled(page);
    const [arrow] = shapes.arrows;
    // Just behind the base's middle, as the eye sees it: half the line's
    // width back from it
    const back = await page.evaluate(
      async ({ tail, width }) => {
        const { camera } = await window.app.$scene3d();
        const cam = window.__vm.BoardScene.camera;
        const at = (p) => camera.project(cam, [p.x, p.y, p.z]);
        const [bx, by] = at(tail.base);
        const [tx, ty] = at(tail.tip);
        const [wx, wy] = at({ ...tail.base, y: tail.base.y + width / 2 });
        const span = Math.hypot(tx - bx, ty - by);
        const half = Math.hypot(wx - bx, wy - by);
        return [(-(tx - bx) / span) * half, (-(ty - by) / span) * half];
      },
      { tail: arrow.tail, width: arrow.width }
    );
    expect(Math.hypot(...back)).toBeGreaterThan(2);
    const shown = await shownAt(page, arrow.tail.base, back);
    // Nothing of the arrow there: the same with the suggestions off
    await setUI(page, "showAnalysisBoard", false);
    await expect.poll(async () => (await drawn(page)).state.length).toBe(0);
    await sceneAtRest(page);
    const bare = await shownAt(page, arrow.tail.base, back);
    expect(shown, `from ${rotation}`).toEqual(bare);
  }
});

test("the line runs into its head with no border between them", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1200 });
  await loadPTN(page, STACKS_PTN);
  const fill = rgbOf(await themeColor(page, "player1flatOpaque"));
  for (const rotation of [
    [0, 0],
    [0.9, 1.1],
  ]) {
    await enter3D(page, "high", rotation);
    await seedSuggestions(page, [{ ptn: "e3<", evaluation: 30 }]);
    const { shapes } = await settled(page);
    const { head } = shapes.arrows[0];
    // Along the head's middle line as the eye sees it, a pixel at a time
    // from before its base to well inside it: the line's colour, then the
    // head's, which are one, and nowhere the border's
    const step = await page.evaluate(
      async ({ head }) => {
        const { camera } = await window.app.$scene3d();
        const cam = window.__vm.BoardScene.camera;
        const at = (p) => camera.project(cam, [p.x, p.y, p.z]);
        const [bx, by] = at(head.base);
        const [tx, ty] = at(head.tip);
        const span = Math.hypot(tx - bx, ty - by);
        return { x: (tx - bx) / span, y: (ty - by) / span, span };
      },
      { head }
    );
    expect(step.span).toBeGreaterThan(12);
    for (let i = -3; i <= 6; i++) {
      const shown = await shownAt(page, head.base, [step.x * i, step.y * i]);
      expect(
        colorMatches(shown, fill),
        `from ${rotation}, ${i}px past the base: ${shown}, the fill ${fill}`
      ).toBe(true);
    }
  }
});

// Where the head an arrow leaves lies on the canvas, as the shader lays it
// out (facing the eye): the box round it, in CSS px, and which of the box's
// pixels lie inside it, past its border (`rim` wide) by `inset` px more
const tailMask = (page, { tail }, rim, inset = 2) =>
  page.evaluate(
    async ({ tail, rim, inset }) => {
      const { camera } = await window.app.$scene3d();
      const cam = window.__vm.BoardScene.camera;
      // Into the eye's space and back: the camera's turn, undone (`w` -1)
      const [qx, qy, qz, qw] = cam.quaternion;
      const turn = ([x, y, z], w) => {
        const [ax, ay, az] = [qx * w, qy * w, qz * w];
        const tx = 2 * (ay * z - az * y);
        const ty = 2 * (az * x - ax * z);
        const tz = 2 * (ax * y - ay * x);
        return [
          x + qw * tx + (ay * tz - az * ty),
          y + qw * ty + (az * tx - ax * tz),
          z + qw * tz + (ax * ty - ay * tx),
        ];
      };
      const add = (a, b, k = 1) => a.map((v, i) => v + b[i] * k);
      const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      const len = (a) => Math.sqrt(dot(a, a));
      const cross = (a, b) => [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
      ];
      const eye = (p) => turn(add([p.x, p.y, p.z], cam.position, -1), -1);
      const onCanvas = (p) =>
        camera.project(cam, add(turn(p, 1), cam.position));
      // As the shader has it: its tip the way it points across the view, no
      // nearer its base than 0.6 of its length, its corners to either side
      const foot = eye(tail.base);
      const way = add(eye(tail.tip), foot, -1);
      const toEye = foot.map((v) => -v / len(foot));
      const deep = dot(way, toEye);
      const seen = add(way, toEye, -deep);
      const span = len(seen);
      const pointing = seen.map((v) => v / span);
      const tip = add(
        add(foot, pointing, Math.max(span, len(way) * 0.6)),
        toEye,
        deep
      );
      const wide = tail.halfWidth + rim;
      const side = cross(pointing, toEye);
      const corners = [add(foot, side, wide), add(foot, side, -wide), tip];
      // Each point's height over the edge across from it, in the head, and
      // on the canvas (where the head is too small to look bent)
      const heights = corners.map((p, i) => {
        const a = corners[(i + 1) % 3];
        const ab = add(corners[(i + 2) % 3], a, -1);
        return len(cross(ab, add(p, a, -1))) / len(ab);
      });
      const [a, b, c] = corners.map(onCanvas);
      const area =
        (a[0] - c[0]) * (b[1] - c[1]) - (b[0] - c[0]) * (a[1] - c[1]);
      const flat = [a, b, c].map((p, i) => {
        const [q, r] = [
          [b, c],
          [c, a],
          [a, b],
        ][i];
        return Math.abs(area) / Math.hypot(r[0] - q[0], r[1] - q[1]);
      });
      // How far in from each edge a pixel must be, as a share of that height
      const least = heights.map((h, i) => rim / h + inset / flat[i]);
      const x0 = Math.floor(Math.min(a[0], b[0], c[0]));
      const y0 = Math.floor(Math.min(a[1], b[1], c[1]));
      const width = Math.ceil(Math.max(a[0], b[0], c[0])) - x0;
      const height = Math.ceil(Math.max(a[1], b[1], c[1])) - y0;
      const inside = [];
      for (let row = 0; row < height; row++) {
        for (let col = 0; col < width; col++) {
          const x = x0 + col + 0.5;
          const y = y0 + row + 0.5;
          const l0 =
            ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / area;
          const l1 =
            ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / area;
          if ([l0, l1, 1 - l0 - l1].every((l, i) => l >= least[i])) {
            inside.push(row * width + col);
          }
        }
      }
      return { box: [x0, y0, width, height], inside };
    },
    { tail, rim, inset }
  );

// The colours in a box of the canvas (CSS px), row by row, as the page shows
// them: the front canvas over the scene's
const shownIn = (page, [x0, y0, width, height]) =>
  page.evaluate(
    ({ x0, y0, width, height }) => {
      const { scene } = window.__vm.BoardScene;
      const back = scene.readPixels(x0, y0, width, height);
      const front = window.__vm.BoardScene.front();
      const ratio = front.width / front.getBoundingClientRect().width;
      const over = front
        .getContext("2d")
        .getImageData(
          Math.floor(x0 * ratio),
          Math.floor(y0 * ratio),
          width,
          height
        ).data;
      return back.map((under, i) => {
        const a = over[i * 4 + 3] / 255;
        return [0, 1, 2].map((c) =>
          Math.round(over[i * 4 + c] * a + under[c] * (1 - a))
        );
      });
    },
    { x0, y0, width, height }
  );

// A lone flat on c3, and two arrows leaving it, the second fainter and
// narrower
const SEAM_PTN = '[Size "5"]\n[TPS "x5/x5/x2,1,x2/x5/x5 1 5"]\n\n';
const SEAM_MOVES = [
  { ptn: "c3+", evaluation: 30 },
  { ptn: "c3>", evaluation: 20 },
];

// The width of the pieces' border, in squares, as BoardScene gives it to
// the suggestions
const rimOf = (page) =>
  page.evaluate(() => {
    const width = window.app.$store.state.ui.theme.vars["piece-border-width"];
    return (width != null ? Number(width) : 1) * 0.013 * 0.5;
  });

// The views of the arrows' tails the hairline showed in (the arrow-seam
// diagnosis): from low over the board, near and far, turned a little
const SEAM_VIEWS = [
  { rotation: [0, 2.0], zoom: 3 },
  { rotation: [0.4, 2.0], zoom: 3 },
  { rotation: [0, 1.0], zoom: 3 },
  { rotation: [0, 2.4], zoom: 3 },
  { rotation: [0, 2.0], zoom: 1 },
];

for (const tier of ["high", "low"]) {
  for (const full of [true, false]) {
    test(`no border shows inside the head an arrow leaves at ${tier}${
      full ? "" : ", without antialiasing"
    }`, async ({ page }) => {
      test.setTimeout(180000);
      await page.setViewportSize({ width: 1600, height: 1200 });
      await loadPTN(page, SEAM_PTN);
      const fill = rgbOf(await themeColor(page, "player1flatOpaque"));
      const border = rgbOf(await themeColor(page, "player1border"));
      const rim = await rimOf(page);
      // How many pixels of each tail's fill show the border, by view and
      // arrow: none
      const shown = {};
      try {
        for (const { rotation, zoom } of SEAM_VIEWS) {
          await enter3D(page, tier, rotation, { full });
          await setUI(page, "board3DZoom", zoom);
          await sceneAtRest(page);
          await seedSuggestions(page, SEAM_MOVES);
          const { shapes, state } = await settled(page);
          await sceneAtRest(page);
          const tails = [];
          for (const arrow of shapes.arrows) {
            const { box, inside } = await tailMask(page, arrow, rim);
            const view = `${arrow.key} from ${rotation} at zoom ${zoom}`;
            expect(inside.length, view).toBeGreaterThan(100);
            const { opacity } = state.find(({ key }) => key === arrow.key);
            tails.push({
              view,
              box,
              inside,
              opacity,
              with: await shownIn(page, box),
            });
          }
          // What is under them, with them gone
          await setUI(page, "showAnalysisBoard", false);
          await expect
            .poll(async () => (await drawn(page)).state.length, {
              timeout: 30000,
            })
            .toBe(0);
          await sceneAtRest(page);
          for (const tail of tails) {
            const under = await shownIn(page, tail.box);
            // A pixel shows the border from a quarter of the way from the
            // fill over what is under it to the border over that
            const d = [0, 1, 2].map(
              (i) => (border[i] - fill[i]) * tail.opacity
            );
            const toward = (i) => {
              const over = [0, 1, 2].map(
                (c) => fill[c] * tail.opacity + under[i][c] * (1 - tail.opacity)
              );
              return (
                [0, 1, 2].reduce(
                  (sum, c) => sum + (tail.with[i][c] - over[c]) * d[c],
                  0
                ) / d.reduce((sum, v) => sum + v * v, 0)
              );
            };
            shown[tail.view] = tail.inside.filter(
              (i) => toward(i) >= 0.25
            ).length;
          }
        }
        const none = {};
        Object.keys(shown).forEach((view) => (none[view] = 0));
        expect(shown).toEqual(none);
      } finally {
        await setUI(page, "board3DZoom", 1);
      }
    });
  }
}

// Where the line leaves the head it leaves, across each side of it on the
// canvas, a pixel at a time along it: from where its sides come out of the
// head's slanted edges (`from`, in squares from the head's base) to `to` of
// the way along its first arc. At each, the canvas's
// pixels along a band across that side, from inside the line to past its
// border: [{ at, sign, band: [[x, y], …] }]
const acrossTheLine = (page, arrow, rim, from, to) =>
  page.evaluate(
    async ({ arrow, rim, from, to }) => {
      const { camera, suggestionShapes } = await window.app.$scene3d();
      const cam = window.__vm.BoardScene.camera;
      const { arcAt, arcTangent } = suggestionShapes;
      const arc = arrow.arcs[0];
      const base = arrow.tail.base;
      const at = (p) => camera.project(cam, [p.x, p.y, p.z]);
      const radius = arrow.width / 2;
      // The camera's right, in the board's space
      const [qx, qy, qz, qw] = cam.quaternion;
      const right = [
        1 - 2 * (qy * qy + qz * qz),
        2 * (qx * qy + qw * qz),
        2 * (qx * qz - qw * qy),
      ];
      const sides = [];
      let last = null;
      for (let t = 0; t <= to; t += 0.001) {
        const middle = arcAt(arc, t);
        const away = Math.hypot(
          middle.x - base.x,
          middle.y - base.y,
          middle.z - base.z
        );
        if (away < from) continue;
        const c = at(middle);
        // (a pixel apart)
        if (last && Math.hypot(c[0] - last[0], c[1] - last[1]) < 1) continue;
        last = c;
        const way = arcTangent(arc, t);
        const ahead = at({
          x: middle.x + way.x * 0.01,
          y: middle.y + way.y * 0.01,
          z: middle.z + way.z * 0.01,
        });
        const length = Math.hypot(ahead[0] - c[0], ahead[1] - c[1]);
        const across = [
          -(ahead[1] - c[1]) / length,
          (ahead[0] - c[0]) / length,
        ];
        // A square's length across the view here, in px
        const aside = at({
          x: middle.x + right[0] * 0.1,
          y: middle.y + right[1] * 0.1,
          z: middle.z + right[2] * 0.1,
        });
        const square = Math.hypot(aside[0] - c[0], aside[1] - c[1]) / 0.1;
        [1, -1].forEach((sign) => {
          const band = [];
          for (
            let s = radius * square - 3;
            s <= (radius + rim) * square + 3;
            s += 0.5
          ) {
            band.push([
              Math.floor(c[0] + across[0] * s * sign),
              Math.floor(c[1] + across[1] * s * sign),
            ]);
          }
          sides.push({ at: c, sign, band });
        });
      }
      return sides;
    },
    { arrow, rim, from, to }
  );

// The colours shown at canvas pixels [[x, y], …]
const shownAtPixels = async (page, pixels) => {
  const x0 = Math.min(...pixels.map(([x]) => x));
  const y0 = Math.min(...pixels.map(([, y]) => y));
  const width = Math.max(...pixels.map(([x]) => x)) - x0 + 1;
  const box = await shownIn(page, [
    x0,
    y0,
    width,
    Math.max(...pixels.map(([, y]) => y)) - y0 + 1,
  ]);
  return pixels.map(([x, y]) => box[(y - y0) * width + (x - x0)]);
};

test("the line's outline runs on unbroken out of the head it leaves", async ({
  page,
}) => {
  test.setTimeout(180000);
  await page.setViewportSize({ width: 1600, height: 1200 });
  await loadPTN(page, SEAM_PTN);
  const fill = rgbOf(await themeColor(page, "player1flatOpaque"));
  const border = rgbOf(await themeColor(page, "player1border"));
  const rim = await rimOf(page);
  const { HEAD_LENGTH } = await page.evaluate(async () => {
    const { suggestionShapes } = await window.app.$scene3d();
    return { HEAD_LENGTH: suggestionShapes.HEAD_LENGTH };
  });
  // Where each side shows no border, by view and arrow: nowhere
  const gaps = {};
  try {
    for (const { rotation, zoom } of SEAM_VIEWS.slice(0, 3)) {
      await enter3D(page, "high", rotation, { full: true });
      await setUI(page, "board3DZoom", zoom);
      await sceneAtRest(page);
      await seedSuggestions(page, SEAM_MOVES);
      const { shapes, state } = await settled(page);
      await sceneAtRest(page);
      const lines = [];
      for (const arrow of shapes.arrows) {
        const view = `${arrow.key} from ${rotation} at zoom ${zoom}`;
        // (its sides leave the head's slanted edges 0.6 of the way to its
        // tip; the steps cut at it, a quarter of its first arc, past its tip)
        const sides = await acrossTheLine(
          page,
          arrow,
          rim,
          HEAD_LENGTH * 0.75,
          0.3
        );
        expect(sides.length, view).toBeGreaterThan(40);
        const pixels = sides.flatMap(({ band }) => band);
        const { opacity } = state.find(({ key }) => key === arrow.key);
        lines.push({
          view,
          sides,
          pixels,
          opacity,
          with: await shownAtPixels(page, pixels),
        });
      }
      // What is under them, with them gone
      await setUI(page, "showAnalysisBoard", false);
      await expect
        .poll(async () => (await drawn(page)).state.length, {
          timeout: 30000,
        })
        .toBe(0);
      await sceneAtRest(page);
      for (const line of lines) {
        const under = await shownAtPixels(page, line.pixels);
        // A pixel of the border: at least half the way from the fill over
        // what is under it to the border over that
        const d = [0, 1, 2].map((i) => (border[i] - fill[i]) * line.opacity);
        const toward = (i) =>
          [0, 1, 2].reduce(
            (sum, c) =>
              sum +
              (line.with[i][c] -
                fill[c] * line.opacity -
                under[i][c] * (1 - line.opacity)) *
                d[c],
            0
          ) / d.reduce((sum, v) => sum + v * v, 0);
        let i = 0;
        gaps[line.view] = [];
        line.sides.forEach(({ at, sign, band }) => {
          const first = i;
          i += band.length;
          let found = false;
          for (let k = first; k < i; k++) found = found || toward(k) >= 0.5;
          if (!found) {
            gaps[line.view].push(
              `${sign > 0 ? "+" : "-"}${at.map(Math.round)}`
            );
          }
        });
      }
    }
    const none = {};
    Object.keys(gaps).forEach((view) => (none[view] = []));
    expect(gaps).toEqual(none);
  } finally {
    await setUI(page, "board3DZoom", 1);
  }
});

test("a suggested capstone has its player's capstone border", async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 1600, height: 1200 });
  // (the built-in theme gives the Capstone Border no colour of its own: it
  // follows the Border)
  for (const [ptn, n] of [
    ['[Size "5"]\n\n1. a1 e5', 1],
    ['[Size "5"]\n\n1. a1 e5 2. a2', 2],
  ]) {
    await loadPTN(page, ptn);
    await enter3D(page, "high", [0, 0]);
    await seedSuggestions(page, [{ ptn: "Cc3", evaluation: 30 }]);
    const { shapes } = await settled(page);
    const [piece] = shapes.pieces;
    expect(piece.kind).toBe("cap");
    expect(piece.color).toBe(n);
    const border = rgbOf(await themeColor(page, `player${n}border`));
    // From its middle outward, a pixel at a time: its top, its border,
    // the primary outline, the board
    const seen = [];
    for (let i = 8; i < 50; i++) {
      seen.push(await shownAt(page, piece, [i, 0]));
    }
    expect(
      seen.some((shown) => colorMatches(shown, border)),
      `player ${n}'s border ${border} among ${JSON.stringify(seen)}`
    ).toBe(true);
  }
});

test("a piece in front covers a suggestion", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1200 });
  // c2 holds nine flats; a flat is suggested on c3, behind it from the front
  await loadPTN(
    page,
    '[Size "5"]\n[TPS "x5/x5/x5/x,1,121212121,1,x/x5 1 12"]\n\n'
  );
  await enter3D(page, "high", [0, 0]);
  await seedSuggestions(page, [{ ptn: "c3", evaluation: 30 }]);
  const { shapes } = await settled(page);
  const [piece] = shapes.pieces;
  const fill = rgbOf(await themeColor(page, "player1flatOpaque"));
  // Its top face's middle
  const top = await page.evaluate(async (piece) => {
    const { dimensions } = await window.app.$scene3d();
    return {
      x: piece.x,
      y: dimensions.FLAT_THICKNESS * piece.scale,
      z: piece.z,
    };
  }, piece);
  // From straight above it shows
  const above = await shownAt(page, top);
  expect(colorMatches(above, fill), `from above ${above}, ${fill}`).toBe(true);
  // From low in front, the stack on c2 stands before it
  await page.evaluate(() => (window.__vm.Board.boardRotation = [0, 1.5]));
  await sceneAtRest(page);
  const low = await shownAt(page, top);
  expect(colorMatches(low, fill), `from low ${low}, ${fill}`).toBe(false);
  // (and the stack is what shows there: the same with suggestions off)
  await setUI(page, "showAnalysisBoard", false);
  await expect.poll(async () => (await drawn(page)).state.length).toBe(0);
  expect(await shownAt(page, top)).toEqual(low);
});

// White's flat on e3, black's on a1: a placement on e4 and the arrow of
// white's flat onto it (e3+), its head rising off e4 toward the eye, each
// at its own strength; c3, the best, keeps both below whole
const OVERLAP_PTN = '[Size "5"]\n[TPS "x5/x5/x4,1/x5/2,x4 1 2"]\n\n';
const overlapping = ({ placement, arrow }) => [
  { ptn: "c3", evaluation: 50 },
  ...(placement ? [{ ptn: "e4", evaluation: placement }] : []),
  ...(arrow ? [{ ptn: "e3+", evaluation: arrow }] : []),
];

test("a stronger placement shows through a weaker arrow's head", async ({
  page,
}) => {
  test.setTimeout(180000);
  await page.setViewportSize({ width: 1600, height: 1200 });
  await loadPTN(page, OVERLAP_PTN);
  // Low enough that the head, rising off e4, lies over the placement
  await enter3D(page, "high", [0, 1]);
  // The colours about the head's tip with `strengths`, once they are all
  // where they are going (`offsets` in pixels from it); and the order they
  // are drawn in
  const about = async (tip, offsets, strengths) => {
    await seedSuggestions(page, overlapping(strengths));
    const { state } = await settled(page);
    const colors = [];
    for (const offset of offsets) {
      colors.push(await shownAt(page, tip, offset));
    }
    return { keys: state.map(({ key }) => key), colors };
  };
  // Each pixel about the head's tip with both, with neither, with the
  // arrow alone and with the placement alone
  const measure = async (strengths) => {
    await seedSuggestions(page, overlapping(strengths));
    const { shapes } = await settled(page);
    const { tip } = shapes.arrows.find(({ key }) => key === "e3+").head;
    const offsets = [];
    for (let y = -24; y <= 24; y += 3) {
      for (let x = -12; x <= 12; x += 3) {
        offsets.push([x, y]);
      }
    }
    const both = await about(tip, offsets, strengths);
    const bare = await about(tip, offsets, {});
    const arrow = await about(tip, offsets, { arrow: strengths.arrow });
    const piece = await about(tip, offsets, {
      placement: strengths.placement,
    });
    return offsets.map((offset, i) => ({
      offset,
      both: both.colors[i],
      bare: bare.colors[i],
      arrow: arrow.colors[i],
      piece: piece.colors[i],
      keys: both.keys,
    }));
  };
  const say = ({ offset, both, arrow, piece }) =>
    `at ${offset}: both ${both}, the arrow alone ${arrow}, ` +
    `the placement alone ${piece}`;

  // The placement as strong in both, so as large: a weaker arrow, then a
  // stronger one
  const weakerArrow = await measure({ placement: 45, arrow: 40 });
  // Where the head and the placement meet, as the eye sees them: where
  // each alone shows, the placement by a margin. (Under the weaker head,
  // at about 0.56, only 0.44 of the placement's difference from the board
  // is left to tell "both" from the arrow alone: 30 levels leaves 13, over
  // twice colorMatches' tolerance.)
  const spread = (a, b) => Math.max(...a.map((c, i) => Math.abs(c - b[i])));
  const meet = weakerArrow.filter(
    ({ bare, arrow, piece }) =>
      !colorMatches(arrow, bare) && spread(piece, bare) >= 30
  );
  // and of those, where the head is the nearer (where the placement is,
  // drawn first, it alone shows)
  const front = meet.filter(({ both, piece }) => !colorMatches(both, piece));
  expect(front.length, "the head lies over the placement").toBeGreaterThan(5);
  // The stronger placement is drawn before the weaker arrow, and shows
  // under its faint head rather than cut away by it
  meet.forEach((pixel) => {
    expect(colorMatches(pixel.both, pixel.arrow), say(pixel)).toBe(false);
  });
  expect(weakerArrow[0].keys.indexOf("e4")).toBeLessThan(
    weakerArrow[0].keys.indexOf("e3+")
  );

  // The other way round, the stronger arrow is drawn first and its head
  // covers the weaker placement where it is the nearer, as it covers any
  // weaker suggestion
  const strongerArrow = await measure({ placement: 45, arrow: 49 });
  expect(strongerArrow[0].keys.indexOf("e3+")).toBeLessThan(
    strongerArrow[0].keys.indexOf("e4")
  );
  front.forEach(({ offset }) => {
    const pixel = strongerArrow.find(
      (p) => p.offset[0] === offset[0] && p.offset[1] === offset[1]
    );
    expect(colorMatches(pixel.both, pixel.arrow), say(pixel)).toBe(true);
  });
});

test("a running engine does not blink", async ({ page }) => {
  await loadPTN(page, STACKS_PTN);
  await enter3D(page, "medium");
  await seedSuggestions(page, [
    { ptn: "4c2+112", evaluation: 30 },
    { ptn: "e3<", evaluation: 10 },
  ]);
  const first = await settled(page);
  const lowest = [first.state.find(({ key }) => key === "e3<").opacity];
  // The same moves again, the weaker's evaluation moving each time
  for (const evaluation of [5, 12, 0, 8, 10]) {
    await seedSuggestions(page, [
      { ptn: "4c2+112", evaluation: 30 },
      { ptn: "e3<", evaluation },
    ]);
    const { shapes, state } = await drawn(page);
    lowest.push(shapes.arrows.find(({ key }) => key === "e3<").strength);
    const floor = Math.min(...lowest) - 1e-6;
    state.forEach(({ key, opacity }) => {
      expect(opacity, key).toBeGreaterThanOrEqual(key === "e3<" ? floor : 1);
    });
    expect(state.length).toBe(2);
    await page.waitForTimeout(100);
  }
});

test("one that leaves is gone in its fade, while the engine runs", async ({
  page,
}) => {
  await loadPTN(page, STACKS_PTN);
  await enter3D(page, "medium");
  await seedSuggestions(page, [
    { ptn: "4c2+112", evaluation: 30 },
    { ptn: "e3<", evaluation: 10 },
  ]);
  await settled(page);
  // Slowly, so that many updates fall within one fade (0.3 s: here 1.2 s)
  await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0.25));
  try {
    // e3< is no longer suggested; the other comes again and again, with a
    // second whose evaluation moves
    for (let i = 0; i < 20; i++) {
      await seedSuggestions(page, [
        { ptn: "4c2+112", evaluation: 30 },
        { ptn: "c2+", evaluation: 10 + (i % 3) },
      ]);
      await page.waitForTimeout(100);
    }
    // (two seconds of them: the fade and more)
    const { state } = await drawn(page);
    expect(state.map(({ key }) => key).sort()).toEqual(["4c2+112", "c2+"]);
    // and the one that stayed never left
    expect(state.find(({ key }) => key === "4c2+112").opacity).toBe(1);
  } finally {
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
  }
});

test("one whose strength keeps moving still fades in", async ({ page }) => {
  await loadPTN(page, STACKS_PTN);
  await enter3D(page, "medium");
  await seedSuggestions(page, [{ ptn: "4c2+112", evaluation: 30 }]);
  await settled(page);
  // A second comes, and as from a running engine its evaluation is another
  // every 30 ms, for 0.9 s: three fades long
  const last = await page.evaluate(async () => {
    const store = window.app.$store;
    const Ply = new window.Game({ ptn: '[Size "5"]\n\n1. a1' }).plies[0]
      .constructor;
    const { position } = store.state.game;
    const give = (evaluation) =>
      store.commit("analysis/SET_BOT_POSITION", {
        botID: "tiltak",
        tps: position.tps,
        suggestions: [
          ["4c2+112", 30],
          ["e3<", evaluation],
        ].map(([ptn, evaluation]) => ({
          ply: new Ply(ptn, {
            id: null,
            player: position.turn,
            color: position.color,
          }),
          followingPlies: [],
          evaluation,
          nodes: 1000,
          depth: 5,
          time: 100,
        })),
      });
    const start = performance.now();
    let i = 0;
    while (performance.now() - start < 900) {
      give(8 + (i++ % 7));
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    return window.__vm.BoardScene.scene
      .snapshot()
      .suggestionState.find(({ key }) => key === "e3<");
  });
  // It is in by now, all but the last changes to its strength
  expect(last.target).toBeGreaterThan(0.2);
  expect(last.opacity).toBeGreaterThan(last.target - 0.15);
});

test("a faint suggestion shows at its own strength", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1200 });
  await loadPTN(page, STACKS_PTN);
  await enter3D(page, "high");
  const moves = [
    { ptn: "4c2+112", evaluation: 30 },
    { ptn: "e3<", evaluation: 10 },
  ];
  const hover = (text) =>
    page.evaluate(
      (text) =>
        window.app.$store.commit("analysis/SET_HOVERED_OVERLAY_PLY_TEXT", text),
      text
    );
  try {
    await seedSuggestions(page, moves);
    // The other hovered: e3< dims
    await hover("4c2+112");
    const { shapes, state } = await settled(page);
    const { opacity } = state.find(({ key }) => key === "e3<");
    expect(opacity).toBeLessThan(0.5);
    const middle = await page.evaluate(async (arc) => {
      const { suggestionShapes } = await window.app.$scene3d();
      return suggestionShapes.arcAt(arc, 0.5);
    }, shapes.arrows.find(({ key }) => key === "e3<").arcs[0]);
    const fill = rgbOf(await themeColor(page, "player1flatOpaque"));
    const shown = await shownAt(page, middle);
    // What is under it there, with no suggestions
    await hover(null);
    await seedSuggestions(page, []);
    await expect.poll(async () => (await drawn(page)).state.length).toBe(0);
    const under = await shownAt(page, middle);
    // How much of the flat's colour is over that: its opacity, once (drawn
    // in front and in the scene both, it would be 1 − (1 − opacity)²)
    const c = [0, 1, 2].sort(
      (a, b) => Math.abs(fill[b] - under[b]) - Math.abs(fill[a] - under[a])
    )[0];
    expect(Math.abs(fill[c] - under[c])).toBeGreaterThan(40);
    const share = (shown[c] - under[c]) / (fill[c] - under[c]);
    expect(
      Math.abs(share - opacity),
      `${shown} over ${under}, the flat ${fill}: ${share} for ${opacity}`
    ).toBeLessThan(0.06);
  } finally {
    await hover(null);
  }
});

test("a faint arrow is one shape where its ribbon lies over its head", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1200 });
  await loadPTN(page, STACKS_PTN);
  // From straight above, the end of the ribbon comes down over the back of
  // its head
  await enter3D(page, "high", [0, 0]);
  const hover = (text) =>
    page.evaluate(
      (text) =>
        window.app.$store.commit("analysis/SET_HOVERED_OVERLAY_PLY_TEXT", text),
      text
    );
  try {
    await seedSuggestions(page, [
      { ptn: "a1", evaluation: 30 },
      { ptn: "e3<", evaluation: 10 },
    ]);
    await hover("a1");
    await expect.poll(async () => (await drawn(page)).state.length).toBe(2);
    const { shapes, state } = await settled(page);
    const { opacity } = state.find(({ key }) => key === "e3<");
    expect(opacity).toBeLessThan(0.5);
    const point = await page.evaluate(async (arc) => {
      const { suggestionShapes } = await window.app.$scene3d();
      return suggestionShapes.arcAt(arc, 0.96);
    }, shapes.arrows[0].arcs[0]);
    const fill = rgbOf(await themeColor(page, "player1flatOpaque"));
    const shown = await shownAt(page, point);
    await hover(null);
    await seedSuggestions(page, []);
    await expect.poll(async () => (await drawn(page)).state.length).toBe(0);
    const under = await shownAt(page, point);
    const c = [0, 1, 2].sort(
      (a, b) => Math.abs(fill[b] - under[b]) - Math.abs(fill[a] - under[a])
    )[0];
    expect(Math.abs(fill[c] - under[c])).toBeGreaterThan(40);
    // Its colour over the board once, not once for each part
    const share = (shown[c] - under[c]) / (fill[c] - under[c]);
    expect(
      Math.abs(share - opacity),
      `${shown} over ${under}, the flat ${fill}: ${share} for ${opacity}`
    ).toBeLessThan(0.06);
  } finally {
    await hover(null);
  }
});

// Five stack moves from b4, strongest first, their drops' discs piling up
// on c4 and d4: seen from the far side and low (the turntable turned
// round), the arrows run right to left and the stronger ones, nearer the
// eye, rise across the weaker ones' discs
const PILE_PTN =
  '[Size "6"]\n[TPS "2,1,2,2,x2/221S,x,2211112S,1,x2/1112S,211221121S,22,x,2,2/12,x,1121212C,1,1C,1/x,1,21S,2,1,x/x,1,2,2112S,1,x 1 53"]\n\n';
const PILE_MOVES = [
  "6b4>312",
  "6b4>3111",
  "6b4>2112",
  "6b4>1212",
  "6b4>33",
].map((ptn, i) => ({ ptn, evaluation: 40 - i * 10 }));
// The view the owner saw them from (a turntable's), and the tilt's
const PILE_VIEW = { turntable: [180, 55] };
const PILE_TILT = { tilt: [0, 0.65] };

const enterPile = async (page, view = PILE_VIEW) => {
  await page.setViewportSize({ width: 1600, height: 1200 });
  await loadPTN(page, PILE_PTN);
  await sceneQuality(page, { tier: "high" });
  await setUI(page, "board3DRotation", view.tilt ? "tilt" : "turntable");
  await choose(page, "3d");
  await expect(showing(page)).toHaveCount(1, { timeout: 60000 });
  await find(page, "Board");
  await find(page, "BoardScene");
  await expect
    .poll(() => page.evaluate(() => Boolean(window.__vm.BoardScene.scene)), {
      timeout: 60000,
    })
    .toBe(true);
  await page.evaluate((view) => {
    if (view.tilt) {
      window.__vm.Board.boardRotation = view.tilt;
    } else {
      window.__vm.Board.turntable = view.turntable;
    }
  }, view);
  await sceneAtRest(page);
};

// Each arrow as the eye sees it, strongest first: its opacity, its discs
// (`r` the radius, in pixels), points along its line, how far its line's
// outline reaches from its middle (pixels), and its heads' middle lines
const seen = (page) =>
  page.evaluate(async () => {
    const { camera, suggestionShapes } = await window.app.$scene3d();
    const { scene, camera: cam } = window.__vm.BoardScene;
    const shot = scene.snapshot();
    const opacities = {};
    shot.suggestionState.forEach(({ key, opacity }) => {
      opacities[key] = opacity;
    });
    // The way the eye looks: (0, 0, -1) turned by the camera's quaternion
    const [qx, qy, qz, qw] = cam.quaternion;
    const forward = [
      -(2 * (qx * qz + qw * qy)),
      -(2 * (qy * qz - qw * qx)),
      -(1 - 2 * (qx * qx + qy * qy)),
    ];
    const at = (p) => {
      const [x, y] = camera.project(cam, [p.x, p.y, p.z]);
      // (how far ahead of the eye, in squares)
      const deep =
        (p.x - cam.position[0]) * forward[0] +
        (p.y - cam.position[1]) * forward[1] +
        (p.z - cam.position[2]) * forward[2];
      return { x, y, deep, world: { x: p.x, y: p.y, z: p.z } };
    };
    const half = suggestionShapes.BADGE_SIZE / 2;
    return shot.suggestions.arrows.map((arrow) => {
      const discs = arrow.badges.map((badge) => {
        const centre = at(badge);
        const edge = at({ ...badge, x: badge.x + half });
        return {
          ...centre,
          r: Math.abs(edge.x - centre.x),
          bare: Boolean(badge.inHead),
          color: badge.color,
          text: badge.text,
        };
      });
      const line = [];
      arrow.arcs.forEach((arc) => {
        for (let i = 0; i <= 100; i++) {
          line.push(at(suggestionShapes.arcAt(arc, i / 100)));
        }
      });
      // (pixels to a square there: by its first disc, or its head)
      const base = arrow.head.base;
      const perSquare = discs.length
        ? discs[0].r / half
        : Math.abs(at({ ...base, x: base.x + half }).x - at(base).x) / half;
      const heads = [arrow.head, arrow.tail].filter(Boolean).map((end) =>
        [0, 0.25, 0.5, 0.65, 0.75, 1].map((t) =>
          at({
            x: end.base.x + (end.tip.x - end.base.x) * t,
            y: end.base.y + (end.tip.y - end.base.y) * t,
            z: end.base.z + (end.tip.z - end.base.z) * t,
          })
        )
      );
      return {
        key: arrow.key,
        color: arrow.color,
        opacity: opacities[arrow.key],
        discs,
        line,
        reach: (arrow.width / 2) * perSquare + 1,
        heads,
      };
    });
  });

const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
// How far `point` is from the nearest of `arrow`'s parts as the eye sees
// them, past their edges (below nothing within one)
const clearOf = (point, arrow) =>
  Math.min(
    ...arrow.discs.map((disc) => apart(point, disc) - disc.r),
    ...arrow.line.map((p) => apart(point, p) - arrow.reach),
    ...arrow.heads.flat().map((p) => apart(point, p) - arrow.reach * 2.5)
  );

test("a weaker arrow's disc does not cut a stronger arrow's line", async ({
  page,
}) => {
  await enterPile(page);
  await seedSuggestions(page, PILE_MOVES);
  await settled(page);
  const arrows = await seen(page);
  expect(arrows.map(({ key }) => key)).toEqual(
    PILE_MOVES.map(({ ptn }) => ptn)
  );
  const [strongest, ...weaker] = arrows;
  expect(strongest.opacity).toBe(1);
  // Points of the strongest's line, across its middle, within the discs of
  // weaker arrows on d4, where they pile up in sight, and clear of the
  // strongest's own discs
  const under = [];
  const { line } = strongest;
  const half = strongest.reach - 1;
  weaker.forEach((arrow) =>
    arrow.discs
      .filter(({ bare, world }) => !bare && Math.abs(world.x - 0.5) < 0.01)
      .forEach((disc) =>
        line.forEach((point, i) => {
          const before = line[Math.max(i - 1, 0)];
          const after = line[Math.min(i + 1, line.length - 1)];
          const along = apart(before, after);
          if (!along) return;
          // across the line, as the eye sees it
          const nx = -(after.y - before.y) / along;
          const ny = (after.x - before.x) / along;
          [-0.6, -0.3, 0, 0.3, 0.6].forEach((f) => {
            const offset = [nx * f * half, ny * f * half];
            const at = { x: point.x + offset[0], y: point.y + offset[1] };
            const own = Math.min(
              ...strongest.discs.map((d) => apart(at, d) - d.r)
            );
            if (apart(at, disc) < disc.r * 0.9 && own > 2) {
              under.push({ point, offset, at, key: arrow.key });
            }
          });
        })
      )
  );
  expect(
    under.length,
    "the strongest line passes under a weaker disc"
  ).toBeGreaterThan(0);
  const fill = rgbOf(await themeColor(page, "player1flatOpaque"));
  // The strongest's line shows there, whole
  for (const { point, offset, at, key } of under) {
    const shown = await shownAt(page, point.world, offset);
    expect(
      colorMatches(shown, fill),
      `under ${key}'s disc at ${Math.round(at.x)},${Math.round(at.y)}: ` +
        `${shown}, the line's ${fill}`
    ).toBe(true);
  }
});

test("a faint arrow's disc is as faint as its head", async ({ page }) => {
  // From the front, where 6b4>1212's drop of 2 on d4 lies clear of the
  // other arrows and in sight
  await enterPile(page, PILE_TILT);
  await seedSuggestions(page, PILE_MOVES);
  await settled(page);
  const arrows = await seen(page);
  const faint = arrows.find(({ key }) => key === "6b4>1212");
  expect(faint.opacity).toBeLessThan(0.6);
  const others = arrows.filter((arrow) => arrow !== faint);
  const clearOfOthers = (point) =>
    Math.min(...others.map((arrow) => clearOf(point, arrow)));
  const disc = faint.discs.find(({ bare, text }) => !bare && text === "2");
  expect(disc.color).toBe(faint.color);
  // Beside its digit, and a head's middle line past its count, where
  // nothing of the other arrows lies
  const offset = [-0.6 * disc.r, 0];
  expect(
    clearOfOthers({ x: disc.x + offset[0], y: disc.y }),
    "the disc lies clear of the others"
  ).toBeGreaterThan(2);
  const head = faint.heads
    .flatMap((points) => points.slice(3, 5))
    .map((point) => ({ point, clear: clearOfOthers(point) }))
    .sort((a, b) => b.clear - a.clear)[0];
  expect(head.clear, "a head lies clear of the others").toBeGreaterThan(2);
  // And on its own line, under the disc, clear of the digit: the line and
  // the disc one layer there, its alpha not doubled
  const onLine = faint.line
    .map((point) => ({
      point,
      k: apart(point, disc) / disc.r,
      clear: clearOfOthers(point),
    }))
    .filter(({ k, clear }) => k > 0.55 && k < 0.75 && clear > 2)
    .map(({ point }) => [point.x - disc.x, point.y - disc.y]);
  expect(onLine.length, "its line runs under the disc").toBeGreaterThan(0);
  const discShown = await shownAt(page, disc.world, offset);
  const headShown = await shownAt(page, head.point.world);
  const lineShown = [];
  for (const at of onLine) {
    lineShown.push(await shownAt(page, disc.world, at));
  }
  const fill = rgbOf(await themeColor(page, "player1flatOpaque"));
  await seedSuggestions(page, []);
  await expect.poll(async () => (await drawn(page)).state.length).toBe(0);
  const discUnder = await shownAt(page, disc.world, offset);
  const headUnder = await shownAt(page, head.point.world);
  const lineUnder = [];
  for (const at of onLine) {
    lineUnder.push(await shownAt(page, disc.world, at));
  }
  // How much of the flat's colour is over the board at each
  const share = (shown, under) => {
    const c = [0, 1, 2].sort(
      (a, b) => Math.abs(fill[b] - under[b]) - Math.abs(fill[a] - under[a])
    )[0];
    expect(Math.abs(fill[c] - under[c])).toBeGreaterThan(40);
    return (shown[c] - under[c]) / (fill[c] - under[c]);
  };
  const ofDisc = share(discShown, discUnder);
  const ofHead = share(headShown, headUnder);
  expect(
    Math.abs(ofDisc - ofHead),
    `${faint.key}'s disc ${discShown} over ${discUnder}: ${ofDisc}; its ` +
      `head ${headShown} over ${headUnder}: ${ofHead}; opacity ` +
      `${faint.opacity}`
  ).toBeLessThan(0.06);
  onLine.forEach((at, i) => {
    const ofLine = share(lineShown[i], lineUnder[i]);
    expect(
      Math.abs(ofLine - ofHead),
      `${faint.key}'s disc on its line at ${Math.round(disc.x + at[0])},` +
        `${Math.round(disc.y + at[1])}: ${lineShown[i]} over ${lineUnder[i]}` +
        `: ${ofLine}; its head's ${ofHead}`
    ).toBeLessThan(0.06);
  });
});

test("an arrow's own disc covers its line", async ({ page }) => {
  await enterPile(page, PILE_TILT);
  const hover = (text) =>
    page.evaluate(
      (text) =>
        window.app.$store.commit("analysis/SET_HOVERED_OVERLAY_PLY_TEXT", text),
      text
    );
  try {
    await seedSuggestions(page, PILE_MOVES);
    // 6b4>2112 first of all, the others dimmed: its first drop's disc is
    // black's, on its own white line
    await hover("6b4>2112");
    await expect.poll(async () => (await drawn(page)).state.length).toBe(5);
    await settled(page);
    const [first, ...others] = await seen(page);
    expect(first.key).toBe("6b4>2112");
    const disc = first.discs.find(({ bare, color }) => !bare && color === 2);
    const clearOfOthers = (point) =>
      Math.min(...others.map((arrow) => clearOf(point, arrow)));
    // Points of its line in the disc, inside its border and clear of its
    // digit, each with a point as far from the disc's middle and off the
    // line: the disc is the same at both, the line not seen through it
    const pairs = [];
    first.line.forEach((point) => {
      const k = apart(point, disc) / disc.r;
      if (k < 0.55 || k > 0.75) return;
      [-1, 1].forEach((turn) => {
        const off = {
          x: disc.x - (point.y - disc.y) * turn,
          y: disc.y + (point.x - disc.x) * turn,
        };
        const offLine = Math.min(
          ...first.line.map((p) => apart(off, p) - first.reach)
        );
        if (offLine > 2 && clearOfOthers(off) > 2 && clearOfOthers(point) > 2) {
          pairs.push({ point, offset: [off.x - disc.x, off.y - disc.y] });
        }
      });
    });
    expect(pairs.length).toBeGreaterThan(0);
    const black = rgbOf(await themeColor(page, "player2flatOpaque"));
    const white = rgbOf(await themeColor(page, "player1flatOpaque"));
    for (const { point, offset } of pairs) {
      const onLine = await shownAt(page, point.world);
      const offLine = await shownAt(page, disc.world, offset);
      expect(
        colorMatches(onLine, offLine),
        `on its line at ${Math.round(point.x)},${Math.round(point.y)} ` +
          `${onLine}, off it ${offLine}; black ${black}, white ${white}`
      ).toBe(true);
    }
  } finally {
    await hover(null);
  }
});

// The pile seen from the near side (the turntable as it starts, turned no
// way): the weaker arrows, in lanes nearer the eye, lie in front of the
// stronger ones
const PILE_MIRRORED = { turntable: [0, 55] };
// How far from the eye (squares) each part of `arrow` is that the eye sees
// at `point` (pixels), its outline `pad` pixels wider (or narrower)
const coveringAt = (point, arrow, pad) => [
  ...arrow.discs.filter((d) => apart(point, d) < d.r + pad).map((d) => d.deep),
  ...arrow.line
    .filter((p) => apart(point, p) < arrow.reach + pad)
    .map((p) => p.deep),
  ...arrow.heads
    .flat()
    .filter((p) => apart(point, p) < arrow.reach * 2.5 + pad)
    .map((p) => p.deep),
];
// Points of a disc, clear of its digit and inside its border, clear of its
// arrow's other discs: { point, offset } (offset from its middle, pixels)
const ringOf = (disc, arrow) => {
  const points = [];
  for (let turn = 0; turn < 360; turn += 15) {
    for (const k of [0.6, 0.7]) {
      const a = (turn * Math.PI) / 180;
      const offset = [Math.cos(a) * k * disc.r, Math.sin(a) * k * disc.r];
      const point = { x: disc.x + offset[0], y: disc.y + offset[1] };
      const others = arrow.discs.filter((d) => d !== disc);
      if (others.every((d) => apart(point, d) > d.r + 2)) {
        points.push({ point, offset });
      }
    }
  }
  return points;
};
// The pixels of a disc inside its border, its digit too, clear of its
// arrow's other discs: { x, y, digit } (CSS pixels of the scene)
const discPixels = (disc, arrow) => {
  const pixels = [];
  const reach = Math.floor(disc.r * 0.85);
  for (let dx = -reach; dx <= reach; dx++) {
    for (let dy = -reach; dy <= reach; dy++) {
      const point = { x: disc.x + dx, y: disc.y + dy };
      if (apart(point, disc) > disc.r * 0.85) continue;
      if (arrow.discs.some((d) => d !== disc && apart(point, d) < d.r + 2)) {
        continue;
      }
      pixels.push({ ...point, digit: apart(point, disc) < disc.r * 0.45 });
    }
  }
  return pixels;
};
// The page's colour at each of `points` (CSS pixels of the scene), as
// shownAt reads it: run in the page
const PIXELS_AT = `(points) => {
  const { scene } = window.__vm.BoardScene;
  const front = window.__vm.BoardScene.front();
  const ratio = front.width / front.getBoundingClientRect().width;
  // (one frame drawn, the box about them all read from it)
  const x0 = Math.floor(Math.min(...points.map(({ x }) => x)));
  const y0 = Math.floor(Math.min(...points.map(({ y }) => y)));
  const width = Math.floor(Math.max(...points.map(({ x }) => x))) - x0 + 1;
  const height = Math.floor(Math.max(...points.map(({ y }) => y))) - y0 + 1;
  const backs = scene.readPixels(x0, y0, width, height);
  const scale = Math.sqrt(backs.length / (width * height));
  const columns = Math.round(width * scale);
  const context = front.getContext("2d");
  return points.map(({ x, y }) => {
    const col = Math.floor(x * scale) - Math.floor(x0 * scale);
    const row = Math.floor(y * scale) - Math.floor(y0 * scale);
    const back = backs[row * columns + col];
    const f = context.getImageData(
      Math.floor(x * ratio),
      Math.floor(y * ratio),
      1,
      1
    ).data;
    const a = f[3] / 255;
    return [0, 1, 2].map((c) => Math.round(f[c] * a + back[c] * (1 - a)));
  });
}`;
// Holds the scene's clock still (performance.now as it is now), then
// gives `suggestions` and draws a frame each 1/60 s of the clock, reading
// `points` and the suggestions' state in each, until `done(state)` holds
// (and one frame more), at most `most` frames
const framesOf = async (page, suggestions, points, done, most = 200) => {
  await page.evaluate(() => {
    if (!window.__realNow) {
      window.__realNow = performance.now.bind(performance);
    }
    window.__heldNow = window.__realNow();
    performance.now = () => window.__heldNow;
    window.__vm.BoardScene.scene.setTimeScale(1);
  });
  await seedSuggestions(page, suggestions);
  return page.evaluate(
    ({ points, done, most, pixelsAt }) => {
      const read = new Function(`return ${pixelsAt}`)();
      const finished = new Function("state", `return ${done}`);
      const { scene } = window.__vm.BoardScene;
      const frames = [];
      for (let i = 0; i < most; i++) {
        const pixels = read(points);
        const state = scene.snapshot().suggestionState.map((s) => ({ ...s }));
        frames.push({ pixels, state });
        if (finished(state) && frames.length > 1) {
          if (frames[frames.length - 2].last) break;
          frames[frames.length - 1].last = true;
        }
        window.__heldNow += 1000 / 60;
      }
      return frames;
    },
    { points, done, most, pixelsAt: PIXELS_AT }
  );
};
const settledWith = async (page, count) => {
  await expect.poll(async () => (await drawn(page)).state.length).toBe(count);
  return settled(page);
};

test("a weaker arrow's disc in front of a stronger arrow is whole", async ({
  page,
}) => {
  test.setTimeout(180000);
  await enterPile(page, PILE_MIRRORED);
  // All as strong as the best, so that each disc is opaque: the later of
  // two still the weaker, a little farther in depth where they lie together
  const moves = PILE_MOVES.map(({ ptn }) => ({ ptn, evaluation: 40 }));
  await seedSuggestions(page, moves);
  await settledWith(page, 5);
  const arrows = await seen(page);
  arrows.forEach(({ opacity }) => expect(opacity).toBe(1));
  // The pixels of a weaker arrow's disc (inside its border, its digit too)
  // where stronger arrows, and no others, lie behind it: farther from the
  // eye than the disc by more than the stack it may lie on
  const MARGIN = 0.05;
  const spots = [];
  arrows.forEach((arrow, rank) =>
    arrow.discs
      .filter(({ bare }) => !bare)
      .forEach((disc) => {
        if (
          arrow.heads
            .flat()
            .some((p) => apart(disc, p) < arrow.reach * 3 + disc.r)
        ) {
          return;
        }
        discPixels(disc, arrow).forEach((point) => {
          const near = arrows.filter(
            (a) => a !== arrow && coveringAt(point, a, 2).length
          );
          if (!near.length) return;
          if (near.some((a) => arrows.indexOf(a) > rank)) return;
          if (!near.some((a) => coveringAt(point, a, -1).length)) return;
          const behind = near.flatMap((a) => coveringAt(point, a, 2));
          if (behind.some((deep) => deep - disc.deep < MARGIN)) return;
          spots.push({ ...point, key: arrow.key, text: disc.text });
        });
      })
  );
  const pixelsAt = (points) =>
    page.evaluate(
      ({ points, pixelsAt }) => new Function(`return ${pixelsAt}`)()(points),
      { points, pixelsAt: PIXELS_AT }
    );
  const shown = await pixelsAt(spots);
  // Each disc whole, as it is with its arrow hovered, drawn first of all
  const hover = (text) =>
    page.evaluate(
      (text) =>
        window.app.$store.commit("analysis/SET_HOVERED_OVERLAY_PLY_TEXT", text),
      text
    );
  const whole = new Array(spots.length);
  try {
    for (const key of new Set(spots.map((spot) => spot.key))) {
      await hover(key);
      await expect
        .poll(async () => (await drawn(page)).shapes.arrows[0].key)
        .toBe(key);
      await settled(page);
      const mine = spots.filter((spot) => spot.key === key);
      const pixels = await pixelsAt(mine);
      mine.forEach((spot, i) => (whole[spots.indexOf(spot)] = pixels[i]));
    }
  } finally {
    await hover(null);
  }
  // Those in sight: no piece nearer the eye covers them (the page shows
  // something else there with no suggestions)
  await seedSuggestions(page, []);
  await expect.poll(async () => (await drawn(page)).state.length).toBe(0);
  const bare = await pixelsAt(spots);
  const inSight = spots
    .map((spot, i) => ({ ...spot, at: shown[i], whole: whole[i] }))
    .filter((_, i) =>
      [0, 1, 2].some((c) => Math.abs(bare[i][c] - shown[i][c]) > 20)
    );
  expect(
    inSight.length,
    "a weaker disc lies in front of a stronger arrow, in sight"
  ).toBeGreaterThan(20);
  // As it is whole: not cut by the stronger one behind it, and its own line
  // not seen through it, nor over its digit
  const wrong = inSight.filter(({ at, whole }) => !colorMatches(at, whole));
  expect(
    wrong.length,
    wrong
      .slice(0, 10)
      .map(
        ({ key, text, x, y, at, whole, digit }) =>
          `${key}'s disc (${text}) at ${Math.round(x)},${Math.round(y)}` +
          `${digit ? " (its digit)" : ""}: ${at}, whole ${whole}`
      )
      .join("; ")
  ).toBe(0);
});

test("a suggestion fading out fades its discs, never cut", async ({ page }) => {
  test.setTimeout(120000);
  await enterPile(page, PILE_MIRRORED);
  await seedSuggestions(page, PILE_MOVES);
  await settledWith(page, 5);
  const before = await seen(page);
  // 6b4>3111 goes; the weaker ones then move into the lanes it leaves, and
  // in front of its discs
  const going = before[1];
  expect(going.key).toBe("6b4>3111");
  const staying = PILE_MOVES.filter(({ ptn }) => ptn !== going.key);
  await seedSuggestions(page, staying);
  await settledWith(page, 4);
  const after = await seen(page);
  // Points of its discs, clear of their digits, where those that stay all
  // lie nearer the eye than the disc (blended over it as it fades), and at
  // least one of the weaker ones does
  const weaker = after.filter(({ key }) =>
    before.slice(2).some((b) => b.key === key)
  );
  const points = [];
  going.discs
    .filter(({ bare }) => !bare)
    .forEach((disc) =>
      ringOf(disc, going).forEach(({ point }) => {
        const wide = after.flatMap((a) => coveringAt(point, a, 2));
        if (wide.some((deep) => disc.deep - deep < 0.05)) return;
        const over = weaker.some((a) => coveringAt(point, a, -1.5).length);
        if (over) points.push({ x: point.x, y: point.y });
      })
    );
  // Those in sight, its disc there before it goes: no piece nearer the
  // eye covers them (the page shows something else there with no
  // suggestions)
  const pixelsAt = (points) =>
    page.evaluate(
      ({ points, pixelsAt }) => new Function(`return ${pixelsAt}`)()(points),
      { points, pixelsAt: PIXELS_AT }
    );
  await seedSuggestions(page, PILE_MOVES);
  await settledWith(page, 5);
  const shown = await pixelsAt(points);
  await seedSuggestions(page, []);
  await expect.poll(async () => (await drawn(page)).state.length).toBe(0);
  const bare = await pixelsAt(points);
  const sampled = points
    .filter((_, i) =>
      [0, 1, 2].some((c) => Math.abs(bare[i][c] - shown[i][c]) > 20)
    )
    .slice(0, 8);
  expect(
    sampled.length,
    "a weaker arrow lies over its disc, in sight"
  ).toBeGreaterThan(0);
  await seedSuggestions(page, PILE_MOVES);
  await settledWith(page, 5);
  let frames;
  try {
    frames = await framesOf(
      page,
      staying,
      sampled,
      `!state.some(({ key }) => key === ${JSON.stringify(going.key)})`
    );
  } finally {
    await letClockGo(page, 1, "window.__vm.BoardScene.scene");
  }
  // Its opacity in each frame, from where it was as it began to go
  const opacities = frames.map(({ state }) => {
    const s = state.find(({ key }) => key === going.key);
    return s ? s.opacity : 0;
  });
  expect(opacities[0]).toBeCloseTo(going.opacity, 3);
  expect(opacities[opacities.length - 1]).toBe(0);
  const most = Math.max(...opacities.slice(1).map((o, i) => opacities[i] - o));
  // How far each point's colour moves over the fade, on the channel that
  // moves most: the disc must show as it begins to go, at some point by
  // more than a little
  const spans = sampled.map((_, n) => {
    const values = frames.map(({ pixels }) => pixels[n]);
    const end = values[values.length - 1];
    const c = [0, 1, 2].sort(
      (a, b) =>
        Math.abs(values[0][b] - end[b]) - Math.abs(values[0][a] - end[a])
    )[0];
    return { values, end, c, span: values[0][c] - end[c] };
  });
  expect(
    Math.max(...spans.map(({ span }) => Math.abs(span))),
    "the disc shows as it begins to go: " +
      spans.map(({ values, end }) => `${values[0]} (gone ${end})`).join("; ")
  ).toBeGreaterThan(12);
  sampled.forEach((point, n) => {
    const { values, end, c, span } = spans[n];
    const where = `at ${Math.round(point.x)},${Math.round(point.y)}`;
    if (Math.abs(span) < 8) return;
    // How much of it shows, in its opacity: the slack of two blends'
    // rounding to whole levels
    const slack = (2.5 / Math.abs(span)) * opacities[0];
    const shown = values.map((v) => ((v[c] - end[c]) / span) * opacities[0]);
    shown.slice(1).forEach((s, i) => {
      const step = shown[i] - s;
      expect(
        step,
        `${where}, frame ${i + 1}: ${shown[i]} → ${s} (opacity ` +
          `${opacities[i]} → ${opacities[i + 1]})`
      ).toBeGreaterThan(-slack);
      expect(
        step,
        `${where}, frame ${i + 1}: ${shown[i]} → ${s}, the fade's step ${most}`
      ).toBeLessThan(most + slack);
    });
  });
});

// A capstone's move of the other axis, which, seen as the owner saw the
// pile, runs behind some of its discs
const NEW_MOVE = "e3+";

test("a new stronger arrow behind a weaker disc leaves it as it was", async ({
  page,
}) => {
  test.setTimeout(120000);
  await enterPile(page, PILE_VIEW);
  // All as strong as the best, so that each disc hides what lies behind it
  // and the new one changes no other's strength; the new one, a move of
  // the other axis, takes no other's lane
  const moves = PILE_MOVES.map(({ ptn }) => ({ ptn, evaluation: 40 }));
  const withNew = [...moves];
  withNew.splice(1, 0, { ptn: NEW_MOVE, evaluation: 40 });
  await seedSuggestions(page, withNew);
  await settledWith(page, 6);
  const all = await seen(page);
  const fresh = all[1];
  expect(fresh.key).toContain(NEW_MOVE.slice(-2));
  await seedSuggestions(page, moves);
  await settledWith(page, 5);
  const others = await seen(page);
  // The others where they were with it
  others.forEach((arrow) => {
    const there = all.find(({ key }) => key === arrow.key);
    arrow.discs.forEach((disc, i) => {
      expect(apart(disc, there.discs[i])).toBeLessThan(0.5);
    });
  });
  // The pixels of a weaker disc (inside its border, its digit too) where
  // the new arrow, its outline too, lies behind it and no other arrow does
  const points = [];
  others.slice(1).forEach((arrow) =>
    arrow.discs
      .filter(({ bare }) => !bare)
      .forEach((disc) =>
        discPixels(disc, arrow).forEach((point) => {
          if (
            others
              .filter((a) => a !== arrow)
              .some((a) => coveringAt(point, a, 2).length)
          ) {
            return;
          }
          const wide = coveringAt(point, fresh, 2);
          if (!coveringAt(point, fresh, 1).length) return;
          if (wide.some((deep) => deep - disc.deep < 0.05)) return;
          points.push({ ...point, key: arrow.key });
        })
      )
  );
  expect(points.length, "the new arrow lies behind a disc").toBeGreaterThan(20);
  const was = await page.evaluate(
    ({ points, pixelsAt }) => new Function(`return ${pixelsAt}`)()(points),
    { points, pixelsAt: PIXELS_AT }
  );
  let frames;
  try {
    frames = await framesOf(
      page,
      withNew,
      points,
      `state.length === 6 && state.every((s) => s.opacity === s.target)`
    );
  } finally {
    await letClockGo(page, 1, "window.__vm.BoardScene.scene");
  }
  expect(frames.length).toBeGreaterThan(5);
  frames.forEach(({ pixels, state }, i) => {
    const opacity = (state.find(({ key }) => key === fresh.key) || {}).opacity;
    const wrong = points.filter((_, n) => !colorMatches(pixels[n], was[n]));
    expect(
      wrong.length,
      `frame ${i} (the new one at ${opacity}): ` +
        wrong
          .slice(0, 6)
          .map(
            (point) =>
              `${point.key}'s disc at ${Math.round(point.x)},` +
              `${Math.round(point.y)}: ${pixels[points.indexOf(point)]}, ` +
              `was ${was[points.indexOf(point)]}`
          )
          .join("; ")
    ).toBe(0);
  });
});

test("suggestions draw among glass pieces", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1200 });
  // Classic with white's flats see-through, which High draws as glass
  await page.evaluate(async () => {
    const { state, dispatch } = window.app.$store;
    const theme = JSON.parse(JSON.stringify(state.ui.theme));
    theme.id = "glass-analysis-test";
    theme.name = "Glass analysis test";
    theme.isBuiltIn = false;
    theme.colors.player1flat = "#cfd8dc80";
    await dispatch("ui/SET_UI", [
      "themes",
      [...state.ui.themes.filter((t) => t.id !== theme.id), theme],
    ]);
    await dispatch("ui/SET_UI", ["themeID", theme.id]);
  });
  try {
    // An arrow from one glass flat's top to a stack topped by another: the
    // glass's layers and its stencil marks are drawn in the same frame
    await loadPTN(page, STACKS_PTN);
    await enter3D(page, "high");
    const glass = () =>
      page.evaluate(() => window.__vm.BoardScene.scene.stats().glass);
    const before = await glass();
    expect(before.meshes).toBeGreaterThan(0);
    await seedSuggestions(page, [{ ptn: "e3<", evaluation: 30 }]);
    const { shapes } = await settled(page);
    const middle = await page.evaluate(async (arc) => {
      const { suggestionShapes } = await window.app.$scene3d();
      return suggestionShapes.arcAt(arc, 0.5);
    }, shapes.arrows[0].arcs[0]);
    // In the flat's own colour, solid, as the 2D overlay draws it
    const fill = rgbOf(await themeColor(page, "player1flatOpaque"));
    const shown = await shownAt(page, middle);
    expect(colorMatches(shown, fill), `${shown}, the flat ${fill}`).toBe(true);
    // and the glass is drawn as it was
    expect(await glass()).toEqual(before);
  } finally {
    await page.evaluate(async () => {
      const { state, dispatch } = window.app.$store;
      await dispatch("ui/SET_UI", ["themeID", "classic"]);
      await dispatch("ui/SET_UI", [
        "themes",
        state.ui.themes.filter((t) => t.id !== "glass-analysis-test"),
      ]);
    });
  }
});

const STACK_MOVES = [
  { ptn: "4c2+112", evaluation: 30 },
  { ptn: "e3<", evaluation: 10 },
  { ptn: "a1", evaluation: 0 },
];

test("suggestions fade out while pieces are in the hand", async ({ page }) => {
  await loadPTN(page, STACKS_PTN);
  await enter3D(page, "medium");
  await seedSuggestions(page, STACK_MOVES);
  expect((await settled(page)).state.length).toBe(3);
  // The stack on c2 picked up
  await page.evaluate(() =>
    window.app.$store.dispatch("game/SELECT_SQUARE", {
      square: window.app.$store.state.game.board.squares.c2,
      alt: false,
      selectedPiece: window.app.$store.state.ui.selectedPiece,
    })
  );
  expect(
    await page.evaluate(
      () => window.app.$store.state.game.selected.pieces.length
    )
  ).toBeGreaterThan(0);
  await expect.poll(async () => (await drawn(page)).state.length).toBe(0);
  expect((await drawn(page)).shapes).toEqual({ arrows: [], pieces: [] });
  // Put down again: back
  await page.evaluate(() => window.app.$store.dispatch("game/CANCEL_MOVE"));
  await expect.poll(async () => (await drawn(page)).state.length).toBe(3);
  const back = await settled(page);
  back.state.forEach(({ opacity }) => expect(opacity).toBeGreaterThan(0));
});

test("new suggestions wait for the pieces to land", async ({ page }) => {
  await loadPTN(page, STACKS_PTN);
  await enter3D(page, "medium");
  await seedSuggestions(page, [{ ptn: "e3<", evaluation: 30 }]);
  await settled(page);
  // Slowly, so that the flight lasts: a flat placed on a1, and at once the
  // engine's answer for the position after it
  await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0.25));
  try {
    await page.evaluate(() =>
      window.app.$store.dispatch("game/INSERT_PLY", "a1")
    );
    await seedSuggestions(page, [{ ptn: "b1", evaluation: 30 }]);
    // Sampled until the scene is at rest with the new one showing
    const seen = [];
    await expect
      .poll(
        async () => {
          const sample = await page.evaluate(() => {
            const shot = window.__vm.BoardScene.scene.snapshot();
            return {
              moving: shot.moving,
              state: shot.suggestionState.map((s) => ({ ...s })),
            };
          });
          seen.push(sample);
          return (
            sample.moving === 0 &&
            sample.state.length === 1 &&
            sample.state[0].key === "b1" &&
            sample.state[0].opacity === 1
          );
        },
        { timeout: 30000, intervals: [30] }
      )
      .toBe(true);
    const inFlight = seen.filter((sample) => sample.moving > 0);
    expect(inFlight.length).toBeGreaterThan(3);
    // While the piece flies: the old one on its way out, the new one not in
    inFlight.forEach(({ state }) => {
      state.forEach(({ key, target }) => {
        expect(key).toBe("e3<");
        expect(target).toBe(0);
      });
    });
  } finally {
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
  }
});

test("hovering a suggestion dims the others", async ({ page }) => {
  await loadPTN(page, STACKS_PTN);
  await enter3D(page, "medium");
  await seedSuggestions(page, STACK_MOVES);
  const plain = await settled(page);
  const strength = {};
  [...plain.shapes.arrows, ...plain.shapes.pieces].forEach((shape) => {
    strength[shape.key] = shape.strength;
  });
  const hover = (text) =>
    page.evaluate(
      (text) =>
        window.app.$store.commit("analysis/SET_HOVERED_OVERLAY_PLY_TEXT", text),
      text
    );
  try {
    await hover("e3<");
    await expect
      .poll(async () => (await drawn(page)).shapes.arrows[0].key)
      .toBe("e3<");
    const hovered = await settled(page);
    // Drawn first of all
    expect(hovered.state[0].key).toBe("e3<");
    hovered.state.forEach(({ key, opacity }) => {
      expect(opacity, key).toBeCloseTo(
        key === "e3<" ? strength[key] : strength[key] * 0.2,
        6
      );
    });
    // A hovered placement too, before the stronger arrows
    await hover("a1");
    await expect
      .poll(async () => (await drawn(page)).state.map(({ key }) => key))
      .toEqual(["a1", "4c2+112", "e3<"]);
    const placed = await settled(page);
    placed.state.forEach(({ key, opacity }) => {
      expect(opacity, key).toBeCloseTo(
        key === "a1" ? strength[key] : strength[key] * 0.2,
        6
      );
    });
    await hover(null);
    // Strongest first again
    await expect
      .poll(async () => (await drawn(page)).state.map(({ key }) => key))
      .toEqual(["4c2+112", "e3<", "a1"]);
    const back = await settled(page);
    expect(back.shapes.arrows[0].key).toBe("4c2+112");
    expect(back.state.map(({ key }) => key)).toEqual(["4c2+112", "e3<", "a1"]);
    back.state.forEach(({ key, opacity }) => {
      expect(opacity, key).toBeCloseTo(strength[key], 6);
    });
  } finally {
    await hover(null);
  }
});

// ---- The evaluation bar ----

const setEval = (page, evaluation) =>
  page.evaluate(
    (evaluation) => window.app.$store.commit("game/SET_EVAL", evaluation),
    evaluation
  );
const setEvalType = (page, type) =>
  page.evaluate(
    (type) => window.app.$store.dispatch("analysis/SET", ["evalType", type]),
    type
  );
const bar = (page) =>
  page.evaluate(() =>
    JSON.parse(
      JSON.stringify(window.__vm.BoardScene.scene.snapshot().evalBar || null)
    )
  );
// The bar once it has stopped moving, as the scene judges it: neither
// sliding nor fading
const barAtRest = async (page) => {
  let shown = null;
  await expect
    .poll(async () => {
      const { moving, bar } = await page.evaluate(() => {
        const shot = window.__vm.BoardScene.scene.snapshot();
        return JSON.parse(
          JSON.stringify({
            moving: shot.evalBarMoving,
            bar: shot.evalBar || null,
          })
        );
      });
      shown = bar;
      return moving;
    })
    .toBe(false);
  return shown;
};
const expectSegments = (shown, wanted) => {
  expect(shown.segments.map((segment) => segment.key)).toEqual(
    wanted.map(([key]) => key)
  );
  wanted.forEach(([key, from, to], i) => {
    expect(shown.segments[i].from, `${key} from`).toBeCloseTo(from, 6);
    expect(shown.segments[i].to, `${key} to`).toBeCloseTo(to, 6);
  });
};

test.describe("the evaluation bar", () => {
  test.beforeEach(async ({ page }) => {
    await setUI(page, "showEval", true);
    await setUI(page, "boardEvalBar", true);
    await page.evaluate(() =>
      window.app.$store.dispatch("analysis/SET", ["analysisSource", "engines"])
    );
  });
  test.afterEach(async ({ page }) => {
    await setEval(page, null);
    await setEvalType(page, "advantage");
  });

  for (const tier of ["low", "medium", "high"]) {
    test(`fills the panel at ${tier}`, async ({ page }) => {
      await loadPTN(page, STACKS_PTN);
      await setEvalType(page, "wdl");
      await enter3D(page, tier);
      const programs = (await drawn(page)).programs;
      expect(await bar(page)).toBe(null);
      await setEval(page, {
        evaluation: 30,
        wdl: { player1: 60, draw: 10, player2: 30 },
      });
      const shown = await barAtRest(page);
      // Player 1's share from the near end of the panel, as the 2D bar's
      // from its bottom; then the draws; then player 2's
      expectSegments(shown, [
        ["p1", 0, 0.6],
        ["draw", 0.6, 0.7],
        ["p2", 0.7, 1],
      ]);
      expect(shown.marker).toEqual({ at: 0.5, segment: "p1" });
      expect(shown.opacity).toBe(1);
      // Over the whole panel, beside the board, running up the ranks
      const panel = await page.evaluate(
        () => window.__vm.BoardScene.layout.panel
      );
      expect(shown.box).toEqual(panel);
      expect(shown.vertical).toBe(false);
      // and nothing was compiled for it
      await sceneAtRest(page);
      expect((await drawn(page)).programs).toBe(programs);
    });
  }

  test("is drawn on the panel", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1200 });
    await loadPTN(page, '[Size "5"]\n\n1. a1 e5');
    await enter3D(page, "high", [0, 0]);
    // A spot of the panel far from the reserves' piles: its far corner
    const spot = await page.evaluate(() => {
      const { x0, x1, z0, z1 } = window.__vm.BoardScene.layout.panel;
      return { x: x0 + (x1 - x0) * 0.5, y: 0, z: z0 + (z1 - z0) * 0.02 };
    });
    const bare = await shownAt(page, spot);
    // Black far ahead: its colour fills the panel up to that corner
    await setEval(page, -100);
    const shown = await barAtRest(page);
    expectSegments(shown, [["p2", 0, 1]]);
    await sceneAtRest(page);
    const filled = await shownAt(page, spot);
    const apart = Math.max(
      ...[0, 1, 2].map((c) => Math.abs(filled[c] - bare[c]))
    );
    expect(apart, `${filled} filled, ${bare} bare`).toBeGreaterThan(8);
    // Darker, as black's colour is
    expect(filled[0]).toBeLessThan(bare[0]);
  });

  test("is the panel's, not in front with the pieces", async ({ page }) => {
    await loadPTN(page, STACKS_PTN);
    await enter3D(page, "medium");
    // What the pass that draws the pieces in front draws
    const frontCalls = () =>
      page.evaluate(() => {
        const { scene } = window.__vm.BoardScene;
        scene.drawNow();
        return scene.stats().frontCalls;
      });
    const bare = await frontCalls();
    expect(bare).toBeGreaterThan(0);
    await setEval(page, 40);
    expect(await barAtRest(page)).not.toBe(null);
    await sceneAtRest(page);
    // Nothing more with the bar: there, with no board under it, it would
    // show through whatever see-through thing is drawn over it (a faint
    // suggestion's arrow, lighter where it crosses the bar)
    expect(await frontCalls()).toBe(bare);
  });

  test("follows the evaluation", async ({ page }) => {
    await loadPTN(page, STACKS_PTN);
    await enter3D(page, "medium");
    // One segment, from the near end: how far ahead, in the leader's colour
    await setEval(page, 40);
    expectSegments(await barAtRest(page), [["p1", 0, 0.4]]);
    expect((await bar(page)).marker).toBe(null);
    // It slides to a new one: on its way first
    await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(0.1));
    try {
      await setEval(page, 90);
      await expect
        .poll(async () => (await bar(page)).segments[0].to)
        .toBeGreaterThan(0.4);
      const between = (await bar(page)).segments[0].to;
      expect(between).toBeLessThan(0.9);
    } finally {
      await page.evaluate(() => window.__vm.BoardScene.scene.setTimeScale(1));
    }
    expectSegments(await barAtRest(page), [["p1", 0, 0.9]]);
    await setEval(page, -60);
    expectSegments(await barAtRest(page), [["p2", 0, 0.6]]);
  });

  test("no evaluation, no bar", async ({ page }) => {
    await loadPTN(page, STACKS_PTN);
    await enter3D(page, "medium");
    await setEval(page, 40);
    expect(await barAtRest(page)).not.toBe(null);
    // None for the position
    await setEval(page, null);
    await expect.poll(() => bar(page)).toBe(null);
    // One, but the board's bar turned off
    await setEval(page, 40);
    expect(await barAtRest(page)).not.toBe(null);
    await setUI(page, "boardEvalBar", false);
    await expect.poll(() => bar(page)).toBe(null);
    await setUI(page, "boardEvalBar", true);
    expect(await barAtRest(page)).not.toBe(null);
    await setUI(page, "showEval", false);
    await expect.poll(() => bar(page)).toBe(null);
  });
});

// ---- The whole board ----

// The shapes the live store gives now, as BoardScene works them out
const shapesNow = (page) =>
  page.evaluate(async () => {
    const { suggestions, suggestionShapes, layout } =
      await window.app.$scene3d();
    const { state, getters } = window.app.$store;
    return JSON.parse(
      JSON.stringify(
        suggestionShapes.suggestionShapes({
          moves: suggestions.suggestedMoves({ state, getters }),
          board: state.game.board,
          squares: layout.squares({
            size: state.game.config.size,
            transform: state.ui.boardTransform,
          }),
          hovered: null,
        })
      )
    );
  });

test("the top view lines up with the 2D arrow", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1200 });
  await loadPTN(page, STACKS_PTN);
  await seedSuggestions(page, [{ ptn: "e3<", evaluation: 30 }]);
  // In 2D: where the arrow's line starts and its head's tip is, on the page
  await expect(
    page.locator("svg.analysis-overlay line").first()
  ).toBeAttached();
  const flat = await page.evaluate(() => {
    const size = window.app.$store.state.game.config.size;
    const board = document.querySelector(".board").getBoundingClientRect();
    const line = document.querySelector("svg.analysis-overlay line");
    // (the arrow's own polygon: the one where it leaves lies in a group)
    const head = document.querySelector(
      "svg.analysis-overlay g[opacity] > polygon"
    );
    const at = (x, y) => [
      board.left + (Number(x) / size) * board.width,
      board.top + (Number(y) / size) * board.height,
    ];
    const [tipX, tipY] = head.getAttribute("points").split(/[\s,]+/);
    return {
      square: board.width / size,
      start: at(line.getAttribute("x1"), line.getAttribute("y1")),
      tip: at(tipX, tipY),
    };
  });
  // In 3D, from straight above
  await enter3D(page, "high", [0, 0]);
  // (given again: the engine, once loaded, clears what was seeded before)
  await seedSuggestions(page, [{ ptn: "e3<", evaluation: 30 }]);
  // (the scene shows what it is given in its next frame)
  await expect.poll(async () => (await drawn(page)).state.length).toBe(1);
  const { shapes } = await settled(page);
  const solid = await page.evaluate(
    async ({ from, tip }) => {
      const { camera } = await window.app.$scene3d();
      const { camera: cam, $el } = window.__vm.BoardScene;
      const canvas = $el.getBoundingClientRect();
      const at = (p) => {
        const [x, y] = camera.project(cam, [p.x, p.y, p.z]);
        return [canvas.left + x, canvas.top + y];
      };
      return { start: at(from), tip: at(tip) };
    },
    { from: shapes.arrows[0].arcs[0].from, tip: shapes.arrows[0].head.tip }
  );
  const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) / flat.square;
  // Within a quarter of a square of the 2D arrow's ends
  expect(apart(solid.start, flat.start), "start").toBeLessThan(0.25);
  expect(apart(solid.tip, flat.tip), "tip").toBeLessThan(0.25);
});

test("suggestions and the bar follow the board's turn, size and layout", async ({
  page,
}) => {
  await setUI(page, "showEval", true);
  await setUI(page, "boardEvalBar", true);
  await loadPTN(page, STACKS_PTN);
  await enter3D(page, "medium");
  const MOVES = [
    { ptn: "4c2+112", evaluation: 30 },
    { ptn: "a1", evaluation: 10 },
  ];
  await seedSuggestions(page, MOVES);
  await setEval(page, 40);
  const first = await settled(page);
  expect(first.shapes).toEqual(await shapesNow(page));
  const panel = () => page.evaluate(() => window.__vm.BoardScene.layout.panel);
  try {
    // The board turned a quarter turn: they turn with their squares
    await page.evaluate(() =>
      window.app.$store.dispatch("ui/SET_UI", ["boardTransform", [1, 0]])
    );
    await sceneAtRest(page);
    const turned = await settled(page);
    expect(turned.shapes).toEqual(await shapesNow(page));
    expect(turned.shapes.arrows[0].arcs[0].from).not.toEqual(
      first.shapes.arrows[0].arcs[0].from
    );
    expect(turned.state.length).toBe(2);
    await page.evaluate(() =>
      window.app.$store.dispatch("ui/SET_UI", ["boardTransform", [0, 0]])
    );
    await sceneAtRest(page);

    // A bigger board
    await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
    await seedSuggestions(page, [
      { ptn: "c3", evaluation: 30 },
      { ptn: "a1>", evaluation: 10 },
    ]);
    await setEval(page, -20);
    await sceneAtRest(page);
    const bigger = await settled(page);
    expect(bigger.shapes).toEqual(await shapesNow(page));
    expect(bigger.shapes.arrows.length).toBe(1);
    expect(bigger.shapes.pieces.length).toBe(1);
    const beside = await barAtRest(page);
    expect(beside.box).toEqual(await panel());
    expect(beside.vertical).toBe(false);
    expectSegments(beside, [["p2", 0, 0.2]]);

    // The panel under the board: the bar runs along it from the left
    await setUI(page, "verticalLayoutAuto", false);
    await setUI(page, "verticalLayout", true);
    await sceneAtRest(page);
    const under = await barAtRest(page);
    expect(under.vertical).toBe(true);
    expect(under.box).toEqual(await panel());
    expect(under.box).not.toEqual(beside.box);
    expectSegments(under, [["p2", 0, 0.2]]);
    expect((await settled(page)).shapes).toEqual(await shapesNow(page));
  } finally {
    await page.evaluate(() =>
      window.app.$store.dispatch("ui/SET_UI", ["boardTransform", [0, 0]])
    );
    await setUI(page, "verticalLayout", true);
    await setUI(page, "verticalLayoutAuto", true);
    await setEval(page, null);
  }
});

test("they survive a lost context and a change of quality", async ({
  page,
}) => {
  // (the context's return and the change of tier each compile the scene)
  test.setTimeout(180000);
  await page.setViewportSize({ width: 1600, height: 1200 });
  await setUI(page, "showEval", true);
  await setUI(page, "boardEvalBar", true);
  await loadPTN(page, STACKS_PTN);
  await enter3D(page, "high");
  await seedSuggestions(page, [{ ptn: "e3<", evaluation: 30 }]);
  await setEval(page, 40);
  const { shapes } = await settled(page);
  await barAtRest(page);
  const middle = await page.evaluate(async (arc) => {
    const { suggestionShapes } = await window.app.$scene3d();
    return suggestionShapes.arcAt(arc, 0.5);
  }, shapes.arrows[0].arcs[0]);
  const fill = rgbOf(await themeColor(page, "player1flatOpaque"));
  const check = async (when) => {
    await sceneAtRest(page);
    const now = await settled(page);
    expect(
      now.state.map(({ key }) => key),
      when
    ).toEqual(["e3<"]);
    expectSegments(await barAtRest(page), [["p1", 0, 0.4]]);
    const shown = await shownAt(page, middle);
    expect(colorMatches(shown, fill), `${when}: ${shown}, ${fill}`).toBe(true);
  };
  await check("at first");
  try {
    const lose = await page.evaluate(() => {
      const gl = window.__vm.BoardScene.$el.getContext("webgl2");
      window.__lose = gl.getExtension("WEBGL_lose_context");
      if (window.__lose) window.__lose.loseContext();
      return Boolean(window.__lose);
    });
    if (lose) {
      await expect(showing(page)).toHaveCount(0, { timeout: 30000 });
      await page.evaluate(() => window.__lose.restoreContext());
      await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
      await find(page, "BoardScene");
      await expect
        .poll(
          () =>
            page.evaluate(
              () =>
                !window.__vm.Board.sceneCompiling &&
                Boolean(window.__vm.BoardScene.scene)
            ),
          { timeout: 60000 }
        )
        .toBe(true);
      await check("after the context came back");
    }
    // Another quality level, with them showing
    await setUI(page, "board3DQuality", "low");
    await expect
      .poll(
        () =>
          page.evaluate(() =>
            window.__vm.Board.sceneCompiling
              ? null
              : window.__vm.BoardScene.scene.stats().quality.tier
          ),
        { timeout: 60000 }
      )
      .toBe("low");
    await check("at low");
  } finally {
    await setEval(page, null);
  }
});
