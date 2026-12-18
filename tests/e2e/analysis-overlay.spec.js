// @ts-check
// The 2D board's analysis overlay (AnalysisOverlay.vue): what it draws for
// the suggestions the store holds.
const fs = require("fs");
const path = require("path");
const { test, expect, openApp, loadPTN } = require("./helpers");
const { setUI } = require("./scene-helpers");
const {
  seedSuggestions,
  overlayElements,
  STACKS_PTN,
} = require("./analysis-helpers");

const BASELINE = path.join(__dirname, "analysis-overlay.baseline.json");
const baseline = fs.existsSync(BASELINE)
  ? JSON.parse(fs.readFileSync(BASELINE, "utf8"))
  : {};

const setTransform = (page, transform) =>
  page.evaluate(
    (transform) =>
      window.app.$store.dispatch("ui/SET_UI", ["boardTransform", transform]),
    transform
  );

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await setUI(page, "board3D", false);
  await setUI(page, "showAnalysisBoard", true);
  await setTransform(page, [0, 0]);
});

test.afterEach(async ({ page }) => {
  await setTransform(page, [0, 0]);
});

// What each named case shows
const CASES = {
  // A flat, a wall and a capstone on one square, and a flat on another
  placements: async (page) => {
    await loadPTN(page, '[Size "5"]\n\n1. a1 e5');
    await seedSuggestions(page, [
      { ptn: "c3", evaluation: 30 },
      { ptn: "Sc3", evaluation: 20 },
      { ptn: "Cc3", evaluation: 10 },
      { ptn: "b4", evaluation: 0 },
    ]);
  },
  // A stack move dropping 1, 1, 2 beside a second arrow that shares its
  // first edge, and one along a rank
  "stack-moves": async (page) => {
    await loadPTN(page, STACKS_PTN);
    await seedSuggestions(page, [
      { ptn: "4c2+112", evaluation: 30 },
      { ptn: "c2+", evaluation: 10 },
      { ptn: "e3<", evaluation: -10 },
    ]);
  },
  // The same, on a board turned and flipped
  transformed: async (page) => {
    await loadPTN(page, STACKS_PTN);
    await setTransform(page, [1, 1]);
    await seedSuggestions(page, [
      { ptn: "4c2+112", evaluation: 30 },
      { ptn: "c2+", evaluation: 10 },
      { ptn: "e3<", evaluation: -10 },
    ]);
  },
};

test("a placement's outline lies wholly outside its piece", async ({
  page,
}) => {
  await CASES.placements(page);
  await expect(page.locator("svg.analysis-overlay").first()).toBeAttached();
  const drawn = await overlayElements(page);
  // Each outline is followed by the piece it goes round. A faint piece is
  // see-through: an outline under it would show through it.
  const outlines = drawn
    .map((el, i) => [el, drawn[i + 1]])
    .filter(([el]) => el.classes === "placement-outline");
  expect(outlines.length).toBe(4);
  outlines.forEach(([outline, piece]) => {
    expect(piece.tag).toBe(outline.tag);
    // How far the piece's border reaches out from its path, and how near
    // the outline's inner edge comes to it
    const out = piece["stroke-width"] / 2;
    const gap = outline["stroke-width"] / 2;
    if (piece.tag === "circle") {
      expect(outline.r - gap).toBeGreaterThanOrEqual(piece.r + out - 1e-4);
    } else {
      expect(outline.x + gap).toBeLessThanOrEqual(piece.x - out + 1e-4);
      expect(outline.y + gap).toBeLessThanOrEqual(piece.y - out + 1e-4);
      expect(outline.x + outline.width - gap).toBeGreaterThanOrEqual(
        piece.x + piece.width + out - 1e-4
      );
      expect(outline.y + outline.height - gap).toBeGreaterThanOrEqual(
        piece.y + piece.height + out - 1e-4
      );
    }
  });
});

for (const name of Object.keys(CASES)) {
  test(`2D overlay is unchanged: ${name}`, async ({ page }) => {
    await CASES[name](page);
    await expect(page.locator("svg.analysis-overlay").first()).toBeAttached();
    const drawn = await overlayElements(page);
    expect(drawn.length).toBeGreaterThan(0);
    if (process.env.WRITE_BASELINE) {
      baseline[name] = drawn;
      fs.writeFileSync(BASELINE, JSON.stringify(baseline, null, 2) + "\n");
    }
    expect(drawn).toEqual(baseline[name]);
  });
}

// The overlay's own list of moves, from the rules it shares with the 3D
// board (src/utils/suggestions.js)
const overlayMoves = (page) =>
  page.evaluate(() => {
    // (the wrap is the overlay's transition group)
    const vm = document.querySelector(".analysis-overlay-wrap").__vue__;
    return (vm.moves || vm.$parent.moves).map(
      ({ ply, kind, strength, scale, color }) => ({
        text: ply.text,
        kind,
        strength,
        scale,
        color,
      })
    );
  });

test("the overlay reads the shared rules", async ({ page }) => {
  await CASES.placements(page);
  const moves = await overlayMoves(page);
  expect(moves.map((move) => move.text)).toEqual(["c3", "Sc3", "Cc3", "b4"]);
  expect(moves.map((move) => move.kind)).toEqual([
    "flat",
    "wall",
    "cap",
    "flat",
  ]);
  expect(moves[0].strength).toBe(1);
  expect(moves[3].strength).toBeLessThan(moves[1].strength);
  // Hidden with Visualize Suggestions off
  await setUI(page, "showAnalysisBoard", false);
  await expect(page.locator("svg.analysis-overlay")).toHaveCount(0);
});

test("an embed's suggestions show without the analysis module", async ({
  page,
}) => {
  await loadPTN(page, '[Size "5"]\n\n1. a1 e5');
  const shown = await page.evaluate(async () => {
    const { suggestions } = await window.app.$scene3d();
    const { state, getters } = window.app.$store;
    const tps = state.game.position.tps;
    // The store as an embed has it: no `analysis`, the host's positions
    const embed = {
      ...state,
      analysis: undefined,
      ui: { ...state.ui, embed: true, showAnalysisBoard: true },
      game: {
        ...state.game,
        analyzedPositions: {
          [tps]: { suggestions: [{ pv: ["c3", "c4"] }, { pv: "Sd4" }] },
        },
      },
    };
    return suggestions
      .suggestedMoves({ state: embed, getters })
      .map(({ ply, kind }) => [ply.text, kind]);
  });
  expect(shown).toEqual([
    ["c3", "flat"],
    ["Sd4", "wall"],
  ]);
});

const selectSquare = (page, coord) =>
  page.evaluate(
    (coord) =>
      window.app.$store.dispatch("game/SELECT_SQUARE", {
        square: window.app.$store.state.game.board.squares[coord],
        alt: false,
        selectedPiece: window.app.$store.state.ui.selectedPiece,
      }),
    coord
  );

const wrapOpacity = (page) =>
  page.evaluate(() => {
    // Every layer fades as one
    const layers = [...document.querySelectorAll("svg.analysis-overlay")];
    const shown = layers.map((layer) =>
      Number(getComputedStyle(layer).opacity)
    );
    return shown.every((opacity) => opacity === shown[0]) ? shown[0] : shown;
  });

for (const view of ["2D", "2.5D"]) {
  test(`suggestions fade out while pieces are in the hand: ${view}`, async ({
    page,
  }) => {
    if (view === "2.5D") {
      await setUI(page, "board25D", true);
      await setUI(page, "board3D", true);
    }
    await CASES["stack-moves"](page);
    await expect(page.locator(".analysis-overlay-wrap")).toBeAttached();
    // (once they have faded in)
    await expect.poll(() => wrapOpacity(page)).toBe(1);

    await selectSquare(page, "c2");
    expect(
      await page.evaluate(
        () => window.app.$store.state.game.selected.pieces.length
      )
    ).toBeGreaterThan(0);
    // Fading, not gone at once, and still there to fade back
    await expect.poll(() => wrapOpacity(page)).toBe(0);
    await expect(page.locator(".analysis-overlay-wrap")).toBeAttached();

    await page.evaluate(() => window.app.$store.dispatch("game/CANCEL_MOVE"));
    await expect.poll(() => wrapOpacity(page)).toBe(1);
    await setUI(page, "board3D", false);
  });
}

test("a suggestion fades in and out on the 2D board", async ({ page }) => {
  await CASES["stack-moves"](page);
  const layers = page.locator("svg.analysis-overlay");
  await expect(layers.first()).toBeAttached();
  const count = await layers.count();
  await expect.poll(() => wrapOpacity(page)).toBe(1);
  // All go: their layers stay to fade out, then leave
  await seedSuggestions(page, []);
  expect(
    await page
      .locator("svg.analysis-overlay.analysis-fade-leave-active")
      .count()
  ).toBe(count);
  await expect(layers).toHaveCount(0);
  // and come back clear, fading in
  await CASES["stack-moves"](page);
  await expect(layers).toHaveCount(count);
  await expect.poll(() => wrapOpacity(page)).toBe(1);
});

test("a drop count is in the colour of the piece dropped there", async ({
  page,
}) => {
  await CASES["stack-moves"](page);
  // 4c2+112 from white, black, black, white, white (bottom up): the four
  // carried are black, black, white, white; c3 and c4 get a black piece,
  // c5 two white ones
  const colors = await page.evaluate(async () => {
    const { suggestions } = await window.app.$scene3d();
    const { state, getters } = window.app.$store;
    return suggestions
      .suggestedMoves({ state, getters })
      .map(({ ply }) => suggestions.dropColors(ply, state.game.board));
  });
  expect(colors).toEqual([[2, 2, 1], [1], [1]]);

  const drawn = await overlayElements(page);
  // The first arrow drawn is the strongest's: its counts, in order
  const counts = drawn.filter((el) => el.tag === "text").slice(0, 4);
  expect(counts.map((el) => el.text)).toEqual(["4", "1", "1", "2"]);
  expect(counts.map((el) => el.classes)).toEqual([
    "drop-count drop-count-p1",
    "drop-count drop-count-p2",
    "drop-count drop-count-p2",
    "drop-count drop-count-p1",
  ]);
  // and the two discs under the middle counts
  const discs = drawn.filter((el) => el.tag === "circle").slice(0, 2);
  expect(discs.map((el) => el.classes)).toEqual([
    "head-border-p2 head-p2",
    "head-border-p2 head-p2",
  ]);
});

// The board's evaluation bar (WdlBar.vue), whose arithmetic the 3D board
// shares (src/utils/wdlBar.js)
test("the 2D evaluation bar's segments are its shares", async ({ page }) => {
  await loadPTN(page, STACKS_PTN);
  await setUI(page, "showEval", true);
  await setUI(page, "boardEvalBar", true);
  const store = (action, args) =>
    page.evaluate(
      ([action, args]) => window.app.$store.dispatch(action, args),
      [action, args]
    );
  await store("analysis/SET", ["analysisSource", "engines"]);
  const sizes = () =>
    page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect();
      const whole = box(document.querySelector(".evaluation .wdl-bar"));
      return [
        ...document.querySelectorAll(
          ".evaluation .segment, .evaluation .single-segment"
        ),
      ].map((el) => ({
        classes: [...el.classList].sort().join(" "),
        share: box(el).height / whole.height,
        // How far its bottom is from the bar's
        fromBottom: (whole.bottom - box(el).bottom) / whole.height,
      }));
    });
  try {
    await store("analysis/SET", ["evalType", "wdl"]);
    await page.evaluate(() =>
      window.app.$store.commit("game/SET_EVAL", {
        evaluation: 30,
        wdl: { player1: 60, draw: 10, player2: 30 },
      })
    );
    await expect.poll(async () => (await sizes()).length).toBe(3);
    await expect.poll(async () => (await sizes())[0].share).toBeCloseTo(0.6, 2);
    const wdl = await sizes();
    expect(wdl.map((s) => s.classes)).toEqual([
      "p1 segment",
      "draw segment",
      "p2 segment",
    ]);
    [0.6, 0.1, 0.3].forEach((share, i) =>
      expect(wdl[i].share).toBeCloseTo(share, 2)
    );
    // Player 1's from the bottom
    [0, 0.6, 0.7].forEach((from, i) =>
      expect(wdl[i].fromBottom).toBeCloseTo(from, 2)
    );
    expect(await page.locator(".evaluation .midpoint-marker.p1").count()).toBe(
      1
    );

    await store("analysis/SET", ["evalType", "advantage"]);
    await page.evaluate(() => window.app.$store.commit("game/SET_EVAL", -60));
    await expect.poll(async () => (await sizes()).length).toBe(1);
    await expect.poll(async () => (await sizes())[0].share).toBeCloseTo(0.6, 2);
    const single = await sizes();
    expect(single[0].classes).toBe("p2 single-segment");
    expect(single[0].fromBottom).toBeCloseTo(0, 2);
  } finally {
    await page.evaluate(() => window.app.$store.commit("game/SET_EVAL", null));
    await store("analysis/SET", ["evalType", "advantage"]);
  }
});

// While one suggestion is hovered the others show at DIMMED of their
// strength, easing as on the 3D board (src/utils/suggestions.js DIMMED)
const DIMMED = 0.2;

// Each layer's strength (its element's own opacity) and how far it is
// faded now, by strength
const dimming = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("svg.analysis-overlay")]
      .map((layer) => ({
        strength: Number(
          layer.querySelector("[opacity]").getAttribute("opacity")
        ),
        shown: Number(getComputedStyle(layer).opacity),
      }))
      .sort((a, b) => b.strength - a.strength)
  );

const hover = (page, plyText) =>
  page.evaluate(
    (plyText) =>
      window.app.$store.commit(
        "analysis/SET_HOVERED_OVERLAY_PLY_TEXT",
        plyText
      ),
    plyText
  );

for (const view of ["2D", "2.5D"]) {
  test(`hovering a suggestion dims the others: ${view}`, async ({ page }) => {
    if (view === "2.5D") {
      await setUI(page, "board25D", true);
      await setUI(page, "board3D", true);
    }
    await CASES["stack-moves"](page);
    await expect(page.locator("svg.analysis-overlay")).toHaveCount(3);
    await expect.poll(() => wrapOpacity(page)).toBe(1);
    const moves = await overlayMoves(page);
    const second = moves[1];
    expect(second.strength).toBeGreaterThan(0);

    // Hovering: the others ease down to DIMMED, monotonically
    await page.evaluate(() => {
      window.__samples = [];
      const sample = () => {
        window.__samples.push(
          [...document.querySelectorAll("svg.analysis-overlay")].map(
            (layer) => ({
              strength: Number(
                layer.querySelector("[opacity]").getAttribute("opacity")
              ),
              shown: Number(getComputedStyle(layer).opacity),
            })
          )
        );
        window.__sampling = requestAnimationFrame(sample);
      };
      sample();
    });
    await hover(page, second.text);
    await expect
      .poll(async () =>
        (
          await dimming(page)
        ).every(
          ({ strength, shown }) =>
            Math.abs(shown - (strength === second.strength ? 1 : DIMMED)) < 0.01
        )
      )
      .toBe(true);
    const samples = await page.evaluate(() => {
      cancelAnimationFrame(window.__sampling);
      const samples = window.__samples;
      delete window.__samples;
      return samples;
    });
    for (const strength of new Set(samples[0].map((l) => l.strength))) {
      const series = samples.map(
        (frame) => frame.find((l) => l.strength === strength).shown
      );
      if (strength === second.strength) {
        expect(series.every((s) => s === 1)).toBe(true);
        continue;
      }
      // never up, and eased through between (no pop)
      series.forEach(
        (s, i) => i && expect(s).toBeLessThanOrEqual(series[i - 1])
      );
      expect(series.some((s) => s > DIMMED + 0.02 && s < 1 - 0.02)).toBe(true);
    }

    // Hovering ends: all are back
    await hover(page, null);
    await expect
      .poll(async () =>
        (await dimming(page)).every(({ shown }) => Math.abs(shown - 1) < 0.01)
      )
      .toBe(true);
    await setUI(page, "board3D", false);
  });
}

for (const view of ["2D", "2.5D"]) {
  test(`hovering a ply no suggestion drawn has dims none: ${view}`, async ({
    page,
  }) => {
    if (view === "2.5D") {
      await setUI(page, "board25D", true);
      await setUI(page, "board3D", true);
    }
    await CASES["stack-moves"](page);
    await expect(page.locator("svg.analysis-overlay")).toHaveCount(3);
    await expect.poll(() => wrapOpacity(page)).toBe(1);
    // The wrap's dimming, set only while a layer is dimmed
    const dimmedVar = () =>
      page.evaluate(() =>
        document
          .querySelector(".analysis-overlay-wrap")
          .style.getPropertyValue("--dimmed")
      );
    const texts = (await overlayMoves(page)).map((move) => move.text);
    expect(texts).not.toContain("e5");
    // A ply that is no layer's (as the 3D board, which dims only where the
    // hovered one is drawn): every layer stays as it was, two frames on,
    // when a transition to DIMMED would be under way
    await hover(page, "e5");
    const shown = await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() =>
              resolve(
                [...document.querySelectorAll("svg.analysis-overlay")].map(
                  (layer) => ({
                    dimmed: layer.classList.contains("dimmed"),
                    shown: Number(getComputedStyle(layer).opacity),
                  })
                )
              )
            )
          )
        )
    );
    expect(shown).toEqual(shown.map(() => ({ dimmed: false, shown: 1 })));
    expect(await dimmedVar()).toBe("");
    await hover(page, null);
    expect(await dimmedVar()).toBe("");
    await setUI(page, "board3D", false);
  });
}
