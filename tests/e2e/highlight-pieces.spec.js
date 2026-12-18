// @ts-check
const { test, expect } = require("@playwright/test");
const { compressToEncodedURIComponent: compress } = require("lz-string");
const fs = require("fs");

/**
 * The last move can be shown by outlining the pieces it moved, in place of
 * highlighting its squares. Each of those pieces gets a ring of its own, drawn
 * on top of it in place of its border and as wide, so that it never covers
 * the pieces beneath.
 */

// Ends with a stack spread over three squares: one piece onto c4's stack, one
// onto the empty c5, and three (a capstone on top) onto c6
const PTN = `[Size "6"]
[Komi "2"]

1. a1 f1 2. e3 e4 3. d3 b3 4. Cc4 b4 5. c3 b5 6. c5 b2 7. b6 b1 8. c2 a5
9. c4< Cc4 10. d4 d5 11. f3 Sd2 12. e5 f4 13. a2 b3> 14. b3 c1 15. f2 d2+
16. f5 c6 17. e6 2d3> 18. d2 b5> 19. b3- e2 20. b5 e2< 21. c2+ Sc2 22. a6 c2+
23. 2b4+ c4+ 24. Sc2 c4 25. d6 f6 26. d1 b4 27. 3b5- c5- 28. e2 b5
29. 4b4+ c4+ 30. a3 a4 31. d3 b3 32. f3+ e4> 33. Se4 3f4-12 34. e2> f3-
35. e1 Se2 36. f4 2c3> 37. 5b5-32 3c5-21 38. b5 c3-* 39. 3b3> 2c2<
40. 5c3+113`;

// Ends with a stack topped by a standing stone spread onto two stacks
const WALL_PTN = `[Size "6"]
[TPS "x6/x2,2,x3/x2,12,x3/x2,2121S,x3/x,1,x,2C,x2/x6 1 10"]

10. 3c3+12`;

const setUI = (page, key, value) =>
  page.evaluate(
    ([key, value]) => window.app.$store.dispatch("ui/SET_UI", [key, value]),
    [key, value]
  );

/**
 * The pieces wearing a ring, as "<square> z<index in stack>", bottom to top
 * within each square, or as "reserve <piece ID>" for a piece still in its
 * player's reserve.
 */
const ringed = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".piece")]
      .filter((el) => el.querySelector(".stone.ring:not(.ring-hidden)"))
      .map((el) => el.__vue__.piece)
      .sort(
        (a, b) =>
          (a.square || "").localeCompare(b.square || "") ||
          a.z - b.z ||
          a.id.localeCompare(b.id)
      )
      .map((piece) =>
        piece.square ? piece.square + " z" + piece.z : "reserve " + piece.id
      )
  );

/**
 * The reserve pieces wearing a ring, each with its color, type and place in
 * line, and the place in line of the next piece of its kind to be played
 */
const ringedReserve = (page) =>
  page.evaluate(() => {
    const { piecesPlayed } = window.app.$store.state.game.board;
    return [...document.querySelectorAll(".piece")]
      .filter((el) => el.querySelector(".stone.ring:not(.ring-hidden)"))
      .map((el) => el.__vue__.piece)
      .filter((piece) => !piece.square)
      .map(({ id, color, type, index }) => ({
        id,
        color,
        type,
        index,
        next: piecesPlayed[color][type],
      }));
  });

/**
 * Each ring with its piece, in CSS pixels: whether it covers exactly the
 * piece's box; whether it draws any boxes inside its own; how thick it is
 * and how many bands it draws; the corners of the ring and its piece; and the
 * piece's border width.
 */
const ringGeometry = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".stone.ring:not(.ring-hidden)")].map(
      (ring) => {
        const pieceEl = ring.closest(".piece");
        const stone = pieceEl.querySelector(".stone:not(.ring)");
        const piece = pieceEl.__vue__.piece;
        // The ring is an inset shadow, whose corners shrink by its spread
        const style = getComputedStyle(ring);
        const bands = style.boxShadow
          .split(/,(?![^(]*\))/)
          .map((shadow) => parseFloat(shadow.trim().split(/\s+/).at(-2)));
        const thickness = bands[0];
        const innerBoxes = ["::before", "::after"].filter(
          (pseudo) => getComputedStyle(ring, pseudo).content !== "none"
        );
        const box = (el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return [x, y, width, height].map((n) => n.toFixed(2)).join();
        };
        const corner = (style) => parseFloat(style.borderTopLeftRadius);
        const square = pieceEl.getBoundingClientRect().width;
        const { vars } = window.app.$store.state.ui.theme;
        return {
          id: piece.square + " z" + piece.z,
          isCapstone: piece.isCapstone,
          isStanding: piece.isStanding,
          sameBox: box(ring) === box(stone),
          width: parseFloat(getComputedStyle(stone).width),
          border: vars["piece-border-width"] * 0.013 * square,
          innerBoxes,
          thickness,
          bands: bands.length,
          corners: {
            ring: corner(style),
            piece: corner(getComputedStyle(stone)),
          },
          square,
        };
      }
    )
  );

// The thinnest border a theme can draw, as a fraction of a square
const THINNEST = 0.013;

// A ring is as thick as the piece's border, or as the thinnest border where
// the theme draws none, and it's the only band drawn
const expectThickness = (ring) => {
  expect(ring.bands, ring.id).toBe(1);
  expect(ring.thickness, ring.id).toBeCloseTo(
    Math.max(ring.border, ring.square * THINNEST),
    1
  );
};

// A ring's corners are concentric with its fill's: 0.05 of a square less the
// ring. The piece under it takes the ring's outer corners.
const expectCorners = (ring) => {
  if (ring.isCapstone) {
    return;
  }
  const fill = Math.max(0, ring.square * 0.05 - ring.thickness);
  expect(ring.corners.ring, ring.id).toBeCloseTo(fill + ring.thickness, 1);
  expect(ring.corners.piece, ring.id).toBeCloseTo(ring.corners.ring, 1);
};

const setBorderWidth = (page, width) =>
  page.evaluate((width) => {
    const { state, dispatch } = window.app.$store;
    const theme = JSON.parse(JSON.stringify(state.ui.theme));
    theme.id = "test-border-" + width;
    theme.vars["piece-border-width"] = width;
    return dispatch("ui/SET_THEME", theme);
  }, width);

const squaresAreHighlighted = (page) =>
  page.evaluate(() =>
    document
      .querySelector(".board-container")
      .classList.contains("highlight-squares")
  );

// The squares of the last move whose highlight shows
const litSquares = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".square.current .hl.current")]
      .filter((el) => parseFloat(getComputedStyle(el).opacity) > 0)
      .map((el) => el.closest(".square").__vue__.coord)
      .sort()
  );

test.beforeEach(async ({ page }) => {
  await page.goto("/" + compress(PTN));
  await page.waitForFunction(() => window.app && window.app.$store, null, {
    timeout: 30000,
  });
  await page.waitForSelector(".stone");
  // Positions are compared exactly, so nothing may still be sliding
  await setUI(page, "animateBoard", false);
  await setUI(page, "board3D", false);
  await page.evaluate(() => window.app.$store.dispatch("game/LAST"));
  await expect
    .poll(() =>
      page.evaluate(() => {
        const { ply, plyIsDone } = window.app.$store.state.game.position;
        return ply && ply.text + (plyIsDone ? " done" : "");
      })
    )
    .toBe("5c3+113 done");
});

test("ply previews always highlight their move's squares", async ({ page }) => {
  // Whatever the board's own setting: pieces, or nothing at all
  const config = () =>
    page.evaluate(() => {
      const walk = (vm, out = []) => {
        if (vm.$options.name === "PlyTooltipProvider") out.push(vm);
        vm.$children.forEach((c) => walk(c, out));
        return out;
      };
      const { hlSquares, hlPieces } = walk(window.app.$root)[0].thumbnailConfig;
      return { hlSquares, hlPieces };
    });
  await setUI(page, "highlightSquares", false);
  await setUI(page, "highlightPieces", true);
  expect(await config()).toEqual({ hlSquares: true, hlPieces: false });
  await setUI(page, "highlightPieces", false);
  expect(await config()).toEqual({ hlSquares: true, hlPieces: false });
  await setUI(page, "highlightSquares", true);
});

test("Shift+X toggles small axis labels", async ({ page }) => {
  const small = () =>
    page.evaluate(() => window.app.$store.state.ui.axisLabelsSmall);
  const before = await small();
  await page.keyboard.press("Shift+X");
  await expect.poll(small).toBe(!before);
  await page.keyboard.press("Shift+X");
  await expect.poll(small).toBe(before);
});

test("game thumbnails highlight the last move as the board does", async ({
  page,
}) => {
  // The same preview, rendered under each choice of Highlight Last Move
  const render = (squares, pieces) =>
    page.evaluate(
      async ([squares, pieces]) => {
        const store = window.app.$store;
        await store.dispatch("ui/SET_UI", ["highlightSquares", squares]);
        await store.dispatch("ui/SET_UI", ["highlightPieces", pieces]);
        const { ply } = store.state.game.position;
        const url = await store.dispatch("ui/GET_THUMBNAIL", {
          tps: ply.tpsBefore,
          plies: [ply.text],
          hl: ply.text,
          plyIsDone: true,
          priority: true,
        });
        const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
        let hash = 0;
        for (const byte of bytes) hash = (hash * 31 + byte) | 0;
        return hash;
      },
      [squares, pieces]
    );
  const squares = await render(true, false);
  const pieces = await render(false, true);
  const none = await render(false, false);
  expect(new Set([squares, pieces, none]).size).toBe(3);
  await setUI(page, "highlightPieces", false);
  await setUI(page, "highlightSquares", true);
});

test("a reserve flat played as a wall stands up on its way, ring and all", async ({
  page,
}) => {
  await setUI(page, "highlightSquares", true);
  await setUI(page, "highlightPieces", true);
  await setUI(page, "animateBoard", true);
  await page.goto("/" + compress('[Size "5"]\n\n1. a1 e5 2. Sc3'));
  await page.waitForFunction(() => window.app && window.app.$store, null, {
    timeout: 30000,
  });
  await page.waitForSelector(".stone");
  await page.evaluate(() => window.app.$store.dispatch("game/LAST", {}));
  await page.evaluate(() => window.app.$store.dispatch("game/PREV", {}));
  await page.waitForTimeout(600);
  await page.evaluate(() => window.app.$store.dispatch("game/NEXT", {}));
  // Until the ring's shape is on its way
  await page.waitForFunction(() => {
    const ring = document.querySelector(".stone.ring.S:not(.ring-hidden)");
    return (
      ring &&
      ring
        .getAnimations()
        .some((animation) => animation.transitionProperty === "width")
    );
  });
  // The wall's stone and ring widths, with every animation stopped at `t`
  const widths = (t) =>
    page.evaluate((t) => {
      document.getAnimations().forEach((animation) => {
        animation.pause();
        animation.currentTime = t;
      });
      const ring = document.querySelector(".stone.ring.S:not(.ring-hidden)");
      const stone = ring.parentElement.querySelector(".stone:not(.ring)");
      return [stone, ring].map((el) => parseFloat(getComputedStyle(el).width));
    }, t);
  // Partway first: moving past the end finishes the transitions
  const [stone, ring] = await widths(100);
  const [stoneEnd, ringEnd] = await widths(1000);
  // Partway, the ring is the stone's shape, still wider than a wall
  expect(ring).toBeCloseTo(stone, 0);
  expect(ring).toBeGreaterThan(ringEnd + 2);
  expect(ringEnd).toBeCloseTo(stoneEnd, 0);
});

test("outlines nothing while the setting is off", async ({ page }) => {
  await setUI(page, "highlightPieces", false);
  await setUI(page, "highlightSquares", true);
  await expect.poll(() => ringed(page)).toEqual([]);
  expect(await squaresAreHighlighted(page)).toBe(true);
});

test("rings each piece the ply moved", async ({ page }) => {
  await setUI(page, "highlightSquares", true);
  await setUI(page, "highlightPieces", true);
  await expect
    .poll(() => ringed(page))
    .toEqual(["c4 z3", "c5 z0", "c6 z1", "c6 z2", "c6 z3"]);
  // Nothing is drawn around or behind the pieces any more
  expect(await page.locator(".stone.outline").count()).toBe(0);
});

for (const borderWidth of [1, 2, 4]) {
  test(`a ring takes the place of the piece's border, as wide as it (border ${borderWidth})`, async ({
    page,
  }) => {
    await setUI(page, "highlightPieces", true);
    await setBorderWidth(page, borderWidth);
    await expect.poll(async () => (await ringGeometry(page)).length).toBe(5);
    for (const ring of await ringGeometry(page)) {
      expect(ring.sameBox, ring.id).toBe(true);
      // Drawn from the one box, so it can't snap to the pixel grid unevenly
      expect(ring.innerBoxes, ring.id).toEqual([]);
      expectThickness(ring);
      expectCorners(ring);
    }
  });
}

test("a ring is the thinnest border when the theme draws none", async ({
  page,
}) => {
  await setUI(page, "highlightPieces", true);
  await setBorderWidth(page, 0);
  await expect.poll(async () => (await ringGeometry(page)).length).toBe(5);
  for (const ring of await ringGeometry(page)) {
    expect(ring.sameBox, ring.id).toBe(true);
    expect(ring.border, ring.id).toBe(0);
    expectThickness(ring);
    expectCorners(ring);
  }
});

test("a piece's corners don't ease as its ring comes and goes", async ({
  page,
}) => {
  await setUI(page, "animateBoard", true);
  await setUI(page, "highlightPieces", true);
  await expect.poll(() => ringed(page)).toContain("c5 z0");
  await page.waitForTimeout(500);
  for (const on of [false, true]) {
    const corners = await page.evaluate(async (on) => {
      const stone = [...document.querySelectorAll(".piece")]
        .find((el) => el.__vue__.piece.square === "c5")
        .querySelector(".stone");
      const corner = () => getComputedStyle(stone).borderTopLeftRadius;
      const before = corner();
      window.app.$store.dispatch("ui/SET_UI", ["highlightPieces", on]);
      const after = [];
      for (let i = 0; i < 6; i++) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        after.push(corner());
      }
      return { before, after };
    }, on);
    expect(corners.after[0], `highlight ${on}`).not.toBe(corners.before);
    expect(new Set(corners.after).size, `highlight ${on}`).toBe(1);
  }
});

test("a standing stone's ring leaves a third of it unringed", async ({
  page,
}) => {
  test.setTimeout(60000);
  await setUI(page, "highlightPieces", true);
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/" + compress(WALL_PTN));
  await page.waitForFunction(() => window.app && window.app.$store, null, {
    timeout: 30000,
  });
  await page.waitForSelector(".stone");
  await setUI(page, "animateBoard", false);
  await setUI(page, "board3D", false);
  await setUI(page, "highlightPieces", true);
  // A border wide enough to eat into the stone
  await setBorderWidth(page, 8);
  await page.evaluate(() => window.app.$store.dispatch("game/LAST"));
  await expect
    .poll(async () =>
      (await ringGeometry(page)).filter(({ isStanding }) => isStanding)
    )
    .toHaveLength(1);
  const [wall] = (await ringGeometry(page)).filter(
    ({ isStanding }) => isStanding
  );
  expect(wall.sameBox).toBe(true);
  expect(wall.thickness).toBeLessThan(wall.border);
  expect(wall.width - 2 * wall.thickness).toBeGreaterThanOrEqual(
    wall.width / 3 - 0.01
  );
});

// The squares 5c3+113 touched
const MOVE_SQUARES = ["c3", "c4", "c5", "c6"];
const MOVE_PIECES = ["c4 z3", "c5 z0", "c6 z1", "c6 z2", "c6 z3"];

for (const [squares, pieces] of [
  [true, true],
  [true, false],
  [false, true],
  [false, false],
]) {
  test(`highlights the squares ${
    squares ? "on" : "off"
  } and outlines the pieces ${pieces ? "on" : "off"}, each on its own`, async ({
    page,
  }) => {
    await setUI(page, "highlightSquares", squares);
    await setUI(page, "highlightPieces", pieces);
    await expect.poll(() => squaresAreHighlighted(page)).toBe(squares);
    await expect
      .poll(() => litSquares(page))
      .toEqual(squares ? MOVE_SQUARES : []);
    await expect.poll(() => ringed(page)).toEqual(pieces ? MOVE_PIECES : []);
  });
}

test("outlines the pieces about to move when the ply is undone", async ({
  page,
}) => {
  await setUI(page, "highlightPieces", true);
  await page.evaluate(() =>
    window.app.$store.dispatch("game/PREV", { half: true })
  );
  await expect
    .poll(() =>
      page.evaluate(() => window.app.$store.state.game.position.plyIsDone)
    )
    .toBe(false);
  // The five pieces it carries are back on c3, which holds nothing else
  await expect
    .poll(() => ringed(page))
    .toEqual(["c3 z0", "c3 z1", "c3 z2", "c3 z3", "c3 z4"]);
});

// The outlines drawn in an exported SVG: where each one's middle is, top to
// bottom of the image, and how tall it is
const drawnOutlines = (page, svg) =>
  page.evaluate((svg) => {
    const host = document.createElement("div");
    host.style.cssText = "position:absolute;left:0;top:0;opacity:0";
    host.innerHTML = svg;
    document.body.append(host);
    // A ring is drawn in the primary color right after its piece, which
    // casts a shadow
    const { primary } = window.app.$store.state.ui.theme.colors;
    const drawn = [...host.querySelectorAll(`[fill="${primary}"]`)]
      .filter((el) => {
        const piece = el.parentElement.previousElementSibling;
        return piece && piece.hasAttribute("filter");
      })
      .map((el) => {
        const { y, height } = el.getBoundingClientRect();
        return { y: y + height / 2, height };
      });
    host.remove();
    return drawn;
  }, svg);

// The pieces of one stack overlap; pieces on different squares don't
const expectOneStackOf = (drawn, count) => {
  expect(drawn).toHaveLength(count);
  const middles = drawn.map(({ y }) => y);
  expect(Math.max(...middles) - Math.min(...middles)).toBeLessThan(
    drawn[0].height
  );
};

const exportWithOutlinesUndone = async (page) => {
  await page.evaluate(() => {
    const { state, dispatch } = window.app.$store;
    return dispatch("ui/SET_UI", [
      "pngConfig",
      {
        ...state.ui.pngConfig,
        svgFormat: true,
        highlightPieces: true,
        highlightSquares: false,
      },
    ]);
  });
  await page.evaluate(() =>
    window.app.$store.dispatch("game/PREV", { half: true })
  );
  await expect
    .poll(() =>
      page.evaluate(() => window.app.$store.state.game.position.plyIsDone)
    )
    .toBe(false);
};

test("an exported image outlines the pieces about to move when the ply is undone", async ({
  page,
}) => {
  await exportWithOutlinesUndone(page);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.evaluate(() => {
      window.app.$store.dispatch("game/EXPORT_PNG");
    }),
  ]);
  const svg = fs.readFileSync(await download.path(), "utf8");
  // The five pieces the ply carries are back on c3, as on the board
  expectOneStackOf(await drawnOutlines(page, svg), 5);
});

test("the export dialog's preview outlines the pieces about to move when the ply is undone", async ({
  page,
}) => {
  await exportWithOutlinesUndone(page);
  await page.evaluate(() => {
    window.app.$router.push("/image");
  });
  const preview = page.locator(".q-dialog .svg-preview svg");
  await preview.waitFor();
  const svg = await page
    .locator(".q-dialog .svg-preview")
    .evaluate((el) => el.innerHTML);
  expectOneStackOf(await drawnOutlines(page, svg), 5);
});

test("rings each piece the ply moved on the 3D board", async ({ page }) => {
  await setUI(page, "highlightPieces", true);
  await setUI(page, "board3D", true);
  await expect
    .poll(() => ringed(page))
    .toEqual(["c4 z3", "c5 z0", "c6 z1", "c6 z2", "c6 z3"]);
});

// The Highlight Squares and Highlight Pieces toggles within `root`
const highlightToggle = (root, key) =>
  root.locator(`[data-setting="ui:${key}"] .q-toggle`).first();

const flags = (page, config, nested) =>
  page.evaluate(
    ([config, nested]) => {
      const ui = window.app.$store.state.ui;
      const own = config ? (nested ? ui[config].ui : ui[config]) : ui;
      const { highlightPieces, highlightSquares } = own;
      return { highlightPieces, highlightSquares };
    },
    [config, nested]
  );

// Each toggle writes its own key and leaves the other alone, both on
// together included
const expectTwoToggles = async (page, root, config, nested) => {
  const squares = highlightToggle(root, "highlightSquares");
  const pieces = highlightToggle(root, "highlightPieces");
  await expect(squares).toBeVisible();
  await expect(pieces).toBeVisible();
  await expect(
    root.locator('[data-setting="ui:highlightSquares"] .setting-buttons')
  ).toHaveCount(0);
  const start = await flags(page, config, nested);
  expect(start).toEqual({ highlightPieces: false, highlightSquares: true });

  await pieces.click();
  await expect
    .poll(() => flags(page, config, nested))
    .toEqual({ highlightPieces: true, highlightSquares: true });
  await expect(pieces).toHaveAttribute("aria-checked", "true");
  await expect(squares).toHaveAttribute("aria-checked", "true");

  await squares.click();
  await expect
    .poll(() => flags(page, config, nested))
    .toEqual({ highlightPieces: true, highlightSquares: false });

  await pieces.click();
  await expect
    .poll(() => flags(page, config, nested))
    .toEqual({ highlightPieces: false, highlightSquares: false });

  await squares.click();
  await expect
    .poll(() => flags(page, config, nested))
    .toEqual({ highlightPieces: false, highlightSquares: true });
};

test("Settings offers Highlight Squares and Highlight Pieces as two toggles", async ({
  page,
}) => {
  await setUI(page, "highlightPieces", false);
  await setUI(page, "highlightSquares", true);
  await page.evaluate(() => {
    window.app.$router.push("/settings/board");
  });
  const dialog = page.locator(".q-dialog");
  await expect(dialog).toContainText("Highlight Squares");
  await expect(dialog).toContainText("Highlight Pieces");
  await expect(dialog).not.toContainText("Highlight Last Move");
  // Next to each other
  const ids = await dialog
    .locator("[data-setting]")
    .evaluateAll((rows) => rows.map((row) => row.dataset.setting));
  expect(ids.indexOf("ui:highlightPieces")).toBe(
    ids.indexOf("ui:highlightSquares") + 1
  );
  await expectTwoToggles(page, dialog);
});

test("the Board Preferences menu offers the two toggles", async ({ page }) => {
  await setUI(page, "highlightPieces", false);
  await setUI(page, "highlightSquares", true);
  await page.locator(".board-toggles .board-prefs-btn").click();
  // On the Board starts open
  const menu = page.locator(".q-menu");
  await expect(menu).toContainText("Highlight Squares");
  await expectTwoToggles(page, menu);
});

for (const [route, config, nested] of [
  ["image", "pngConfig", false],
  ["gif", "gifConfig", false],
  ["embed", "embedConfig", true],
]) {
  test(`${route} dialog offers Highlight Squares and Highlight Pieces as two toggles`, async ({
    page,
  }) => {
    await page.evaluate(
      ([config, nested]) => {
        const { state, dispatch } = window.app.$store;
        const value = JSON.parse(JSON.stringify(state.ui[config]));
        const own = nested ? value.ui : value;
        own.highlightSquares = true;
        own.highlightPieces = false;
        return dispatch("ui/SET_UI", [config, value]);
      },
      [config, nested]
    );
    const live = await flags(page);
    await page.evaluate((route) => {
      window.app.$router.push("/" + route);
    }, route);
    const dialog = page.locator(".q-dialog");
    await dialog.locator(".q-item").first().waitFor();
    // The groups start closed
    await dialog.locator(".expand-all").click();
    await expectTwoToggles(page, dialog, config, nested);
    // The live settings stay as they were
    expect(await flags(page)).toEqual(live);
  });
}

// A flat from each side to open, then a flat, a capstone, a wall and a move:
// plies 0 to 5
const PLACEMENT_PTN = `[Size "5"]

1. a1 e5 2. b2 Cc3 3. Sd4 c3<`;

const loadPlacements = async (page) => {
  await page.goto("/" + compress(PLACEMENT_PTN));
  await page.waitForFunction(() => window.app && window.app.$store, null, {
    timeout: 30000,
  });
  await page.waitForSelector(".stone");
  await setUI(page, "animateBoard", false);
  await setUI(page, "board3D", false);
  await setUI(page, "unplayedPieces", true);
  await setUI(page, "highlightPieces", true);
};

// Select ply `plyID` without doing it
const selectUndone = async (page, plyID) => {
  await page.evaluate(
    (plyID) =>
      window.app.$store.dispatch("game/GO_TO_PLY", { plyID, isDone: false }),
    plyID
  );
  await expect
    .poll(() =>
      page.evaluate(() => {
        const { ply, plyIsDone } = window.app.$store.state.game.position;
        return ply && ply.id + (plyIsDone ? " done" : "");
      })
    )
    .toBe(String(plyID));
};

for (const [name, plyID, square, color, type] of [
  ["the opening flat (the other player's)", 0, "a1", 2, "flat"],
  ["a flat", 2, "b2", 1, "flat"],
  ["a capstone", 3, "c3", 2, "cap"],
  ["a wall (a flat)", 4, "d4", 1, "flat"],
]) {
  test(`a placement of ${name} selected but not done rings the next in its reserve`, async ({
    page,
  }) => {
    await loadPlacements(page);
    await selectUndone(page, plyID);
    await expect.poll(() => ringedReserve(page)).toHaveLength(1);
    const [piece] = await ringedReserve(page);
    expect(piece.color).toBe(color);
    expect(piece.type).toBe(type);
    expect(piece.index).toBe(piece.next);
    // Nothing on the board is ringed: the ply hasn't touched it yet
    expect(await ringed(page)).toEqual(["reserve " + piece.id]);

    // Done, the ring is on the piece it placed, and only there
    await page.evaluate(() =>
      window.app.$store.dispatch("game/NEXT", { half: true })
    );
    await expect.poll(() => ringed(page)).toEqual([square + " z0"]);
    const placed = await page.evaluate(
      (square) =>
        [...document.querySelectorAll(".piece")]
          .map((el) => el.__vue__.piece)
          .find((piece) => piece.square === square).id,
      square
    );
    expect(placed).toBe(piece.id);
  });
}

test("a move selected but not done rings no reserve piece", async ({
  page,
}) => {
  await loadPlacements(page);
  await selectUndone(page, 5);
  await expect.poll(() => ringed(page)).toEqual(["c3 z0"]);
  expect(await ringedReserve(page)).toEqual([]);
});

test("a placement rings no reserve piece once done, nor with the setting off", async ({
  page,
}) => {
  await loadPlacements(page);
  await selectUndone(page, 2);
  await expect.poll(() => ringedReserve(page)).toHaveLength(1);
  await setUI(page, "highlightPieces", false);
  await expect.poll(() => ringed(page)).toEqual([]);
  await setUI(page, "highlightPieces", true);
  await expect.poll(() => ringedReserve(page)).toHaveLength(1);
  await page.evaluate(() =>
    window.app.$store.dispatch("game/GO_TO_PLY", { plyID: 2, isDone: true })
  );
  await expect.poll(() => ringed(page)).toEqual(["b2 z0"]);
});

test("a placement rings no reserve piece while the reserves are hidden", async ({
  page,
}) => {
  await loadPlacements(page);
  await selectUndone(page, 2);
  await expect.poll(() => ringedReserve(page)).toHaveLength(1);
  await setUI(page, "unplayedPieces", false);
  await expect.poll(() => ringed(page)).toEqual([]);
});

test("a placement rings the next piece in its reserve on the 3D board", async ({
  page,
}) => {
  await loadPlacements(page);
  await setUI(page, "board3D", true);
  await selectUndone(page, 3);
  await expect.poll(() => ringedReserve(page)).toHaveLength(1);
  const [piece] = await ringedReserve(page);
  expect([piece.color, piece.type, piece.index]).toEqual([2, "cap", 0]);
});
