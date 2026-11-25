// @ts-check
// A theme's piece colours on the page: the Capstone colour
// (player{n}special) paints capstones only, the Wall colour (player{n}wall)
// walls on the 2D board and the narrow edges of flats and walls in 3D, the
// Capstone Border (player{n}capborder) capstones' borders. A theme with
// neither of the new ones draws as it did.
const { test, expect, loadPTN } = require("./helpers");
const {
  setUI,
  saveTheme,
  colorMatches,
  hasWebGL,
  letClockGo,
  resetView3D,
  rgbOf,
  sceneAtRest,
  sceneQuality,
  topView,
  useWebGLArgs,
} = require("./scene-helpers");
const { emptyMaterialSet } = require("../../src/utils/materials.js");

useWebGLArgs(test);

// White's flat, wall and capstone on a1, b1, c1; black's on d1, e1, f1;
// and a stack of two on a2, black's flat under white's wall
const POSITION = '[Size "6"]\n[TPS "x6/x6/x6/x6/21S,x5/1,1S,1C,2,2S,2C 1 6"]';

// Distinct Wall and Capstone Border colours on classic
const DISTINCT = {
  player1wall: "#cc3333",
  player1capborder: "#33cc33",
  player2wall: "#3333cc",
  player2capborder: "#cccc33",
};
const TEST_ID = "piece-colors-test";

// A copy of a built-in theme with `colors` changed, saved and chosen
const saveCopy = async (page, base, colors) => {
  const theme = await page.evaluate((base) => {
    const t = window.app.$store.getters["ui/theme"](base);
    return JSON.parse(JSON.stringify(t));
  }, base);
  await saveTheme(page, {
    ...theme,
    id: TEST_ID,
    name: "Piece colors test",
    isBuiltIn: false,
    colors: { ...theme.colors, ...colors },
  });
};

// Each 2D stone's fill and border colour, as "rgb(r, g, b)", by
// "p{player}{kind}" (kind flat, wall or cap): the ones on the board
const stones2D = (page) =>
  page.evaluate(() => {
    const out = {};
    const kinds = { flat: ":not(.S):not(.C)", wall: ".S", cap: ".C" };
    [1, 2].forEach((p) =>
      Object.entries(kinds).forEach(([kind, sel]) => {
        const el = document.querySelector(
          `.board-container .piece .stone.p${p}${sel}:not(.ring):not(.unplayed):not(.immovable)`
        );
        const style = getComputedStyle(el);
        out[`p${p}${kind}`] = {
          fill: style.getPropertyValue("--stone-fill").trim(),
          stroke: style.getPropertyValue("--stone-stroke").trim(),
        };
      })
    );
    return out;
  });

// Hex colours as getComputedStyle gives them
const rgb = (hex) =>
  `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;

// The theme's colours, each also as getComputedStyle gives it (`css`)
const themeColors = (page) =>
  page.evaluate(() => {
    const colors = { ...window.app.$store.state.ui.theme.colors };
    const probe = document.createElement("div");
    document.body.appendChild(probe);
    const css = {};
    Object.entries(colors).forEach(([key, value]) => {
      probe.style.color = "";
      probe.style.color = value;
      css[key] = getComputedStyle(probe).color;
    });
    probe.remove();
    return { ...colors, css };
  });

let saved;
test.beforeEach(async ({ page }) => {
  saved = await page.evaluate(() =>
    JSON.parse(
      JSON.stringify({
        themeID: window.app.$store.state.ui.themeID,
        themes: window.app.$store.state.ui.themes,
      })
    )
  );
  await setUI(page, "themeID", "classic");
  await loadPTN(page, POSITION);
});

test.afterEach(async ({ page }) => {
  await page.evaluate(async ({ themeID, themes }) => {
    const { dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", ["themes", themes]);
    await dispatch("ui/SET_UI", ["themeID", themeID]);
  }, saved);
});

test.describe("2D", () => {
  test("a theme without Wall or Capstone Border draws as before", async ({
    page,
  }) => {
    for (const id of ["classic", "bubbletron", "paper"]) {
      await setUI(page, "themeID", id);
      const c = await themeColors(page);
      expect("player1wall" in c).toBe(false);
      await expect
        .poll(() => stones2D(page))
        .toEqual({
          p1flat: { fill: c.css.player1flat, stroke: c.css.player1border },
          p1wall: {
            fill: c.css.player1special,
            stroke: c.css.player1border,
          },
          p1cap: { fill: c.css.player1special, stroke: c.css.player1border },
          p2flat: { fill: c.css.player2flat, stroke: c.css.player2border },
          p2wall: {
            fill: c.css.player2special,
            stroke: c.css.player2border,
          },
          p2cap: { fill: c.css.player2special, stroke: c.css.player2border },
        });
    }
  });

  test("a theme's own Wall and Capstone Border draw walls and capstones", async ({
    page,
  }) => {
    await saveCopy(page, "classic", DISTINCT);
    const c = await themeColors(page);
    await expect
      .poll(() => stones2D(page))
      .toEqual({
        p1flat: { fill: c.css.player1flat, stroke: c.css.player1border },
        p1wall: { fill: rgb("#cc3333"), stroke: c.css.player1border },
        p1cap: { fill: c.css.player1special, stroke: rgb("#33cc33") },
        p2flat: { fill: c.css.player2flat, stroke: c.css.player2border },
        p2wall: { fill: rgb("#3333cc"), stroke: c.css.player2border },
        p2cap: { fill: c.css.player2special, stroke: rgb("#cccc33") },
      });
  });

  test("the piece selector and the analysis ghosts take the same colours", async ({
    page,
  }) => {
    await saveCopy(page, "classic", DISTINCT);
    const c = await themeColors(page);
    // Their rules, on elements of their classes
    const shown = await page.evaluate(() => {
      const host = document.createElement("div");
      host.innerHTML =
        '<div class="piece-selector"><div class="stone p1 S"></div>' +
        '<div class="stone p1 C"></div><div class="stone p2 S"></div>' +
        '<div class="stone p2 C"></div></div>' +
        '<svg class="analysis-overlay"><rect class="wall-p1"/>' +
        '<circle class="cap-p1"/><rect class="wall-p2"/>' +
        '<circle class="cap-p2"/></svg>';
      document.body.appendChild(host);
      const style = (sel) => getComputedStyle(host.querySelector(sel));
      const out = {};
      [1, 2].forEach((p) => {
        out[`selector p${p} wall`] = style(`.stone.p${p}.S`).backgroundColor;
        out[`selector p${p} cap`] = [
          style(`.stone.p${p}.C`).backgroundColor,
          style(`.stone.p${p}.C`).borderTopColor,
        ];
        out[`ghost p${p} wall`] = [
          style(`.wall-p${p}`).fill,
          style(`.wall-p${p}`).stroke,
        ];
        out[`ghost p${p} cap`] = [
          style(`.cap-p${p}`).fill,
          style(`.cap-p${p}`).stroke,
        ];
      });
      host.remove();
      return out;
    });
    expect(shown).toEqual({
      "selector p1 wall": rgb("#cc3333"),
      "selector p1 cap": [c.css.player1special, rgb("#33cc33")],
      "ghost p1 wall": [rgb("#cc3333"), c.css.player1border],
      "ghost p1 cap": [c.css.player1special, rgb("#33cc33")],
      "selector p2 wall": rgb("#3333cc"),
      "selector p2 cap": [c.css.player2special, rgb("#cccc33")],
      "ghost p2 wall": [rgb("#3333cc"), c.css.player2border],
      "ghost p2 cap": [c.css.player2special, rgb("#cccc33")],
    });
  });

  test("a count on a wall is in the text that suits the wall colour", async ({
    page,
  }) => {
    await setUI(page, "stackCounts", true);
    await setUI(page, "centerStackCounts", true);
    try {
      // classic's light capstone colour; a dark wall of its own
      await saveCopy(page, "classic", { player1wall: "#101010" });
      const theme = await page.evaluate(() => window.app.$store.state.ui.theme);
      expect(theme.player1SpecialDark).toBe(false);
      expect(theme.player1WallDark).toBe(true);
      const countColor = () =>
        page.evaluate(() => {
          const span = [...document.querySelectorAll(".stack-count")].find(
            (el) => el.textContent.trim() === "2"
          );
          return span && span.style.color;
        });
      await expect.poll(countColor).toBe("var(--q-color-textLight)");
      // Back to following the capstone colour: dark text, as before
      await setUI(page, "themeID", "classic");
      await expect.poll(countColor).toBe("var(--q-color-textDark)");
    } finally {
      await setUI(page, "stackCounts", false);
      await setUI(page, "centerStackCounts", false);
    }
  });
});

test.describe("Theme editor", () => {
  const card = (page) => page.locator(".theme-config .dialog-content");
  const go = async (page, route) => {
    await page.evaluate(async (route) => {
      await window.app.$router.push(route).catch(() => {});
    }, route);
    await expect(
      page.locator('.q-dialog [class*="-enter-active"]')
    ).toHaveCount(0);
  };
  // The Colors section open, in Manual Mode
  const openColors = async (page) => {
    await go(page, "/theme");
    await expect(card(page)).toBeVisible();
    const colors = card(page)
      .locator(".q-expansion-item")
      .filter({ hasText: "Manual Mode" });
    if (!(await colors.locator(".q-expansion-item__content").isVisible())) {
      await card(page).getByText("Colors", { exact: true }).click();
    }
    await expect(field(page, "player1flat")).toBeVisible();
  };
  const field = (page, key) =>
    card(page).locator(`input[data-theme-color="${key}"]`);
  const fieldBox = (page, key) =>
    field(page, key).locator(
      "xpath=ancestor::*[contains(concat(' ', @class, ' '), ' q-field ')][1]"
    );
  const stored = (page, key) =>
    page.evaluate((key) => window.app.$store.state.ui.theme.colors[key], key);

  let manual;
  test.beforeEach(async ({ page }) => {
    manual = await page.evaluate(
      () => window.app.$store.state.ui.themeManualMode
    );
    await setUI(page, "themeManualMode", true);
    await page.setViewportSize({ width: 1280, height: 900 });
  });
  test.afterEach(async ({ page }) => {
    await page.evaluate(async () => {
      if (!["local", "game"].includes(window.app.$route.name)) {
        await window.app.$router.replace("/").catch(() => {});
      }
    });
    await expect(page.locator(".q-dialog")).toHaveCount(0);
    await setUI(page, "themeManualMode", manual);
  });

  test("each player's piece colours read Flat, Wall, Capstone, Border, Capstone Border", async ({
    page,
  }) => {
    await openColors(page);
    for (const n of [1, 2]) {
      const keys = await card(page)
        .locator("input[data-theme-color]")
        .evaluateAll(
          (inputs, n) =>
            inputs
              .map((input) => input.dataset.themeColor)
              .filter((key) =>
                new RegExp(
                  `^player${n}(flat|wall|special|border|capborder)$`
                ).test(key)
              ),
          n
        );
      expect(keys).toEqual([
        `player${n}flat`,
        `player${n}wall`,
        `player${n}special`,
        `player${n}border`,
        `player${n}capborder`,
      ]);
      const labels = [];
      for (const key of keys) {
        labels.push(
          (
            await fieldBox(page, key).locator(".q-field__label").textContent()
          ).trim()
        );
      }
      expect(labels).toEqual([
        `Player ${n} Flat`,
        `Player ${n} Wall`,
        `Player ${n} Capstone`,
        `Player ${n} Border`,
        `Player ${n} Capstone Border`,
      ]);
    }
    // No field says Special
    await expect(card(page).getByText(/Special/)).toHaveCount(0);
  });

  test("a Wall set to the Capstone colour stays its own through Glass on Flats", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await openColors(page);
    const special = await stored(page, "player1special");
    // (the field shows the Capstone colour while it follows: another colour
    // first, then the Capstone's typed in)
    await field(page, "player1wall").fill("#000000");
    await expect.poll(() => stored(page, "player1wall")).toBe("#000000");
    await field(page, "player1wall").fill(special);
    await expect.poll(() => stored(page, "player1wall")).toBe(special);
    await expect(field(page, "player1wall")).not.toHaveAttribute(
      "data-follows",
      /./
    );
    // Materials beside it: Glass on Flats
    await card(page).locator("[data-editor-other]").click();
    const materials = page.locator(".materials-config .dialog-content");
    await expect(materials).toBeVisible();
    await materials.locator('[data-material-part="flat"]').click();
    await expect(materials.locator("[data-material-editing]")).toHaveAttribute(
      "data-material-editing",
      "flat"
    );
    await materials.locator('[data-texture="glass"]').click();
    await expect.poll(() => stored(page, "player1flat")).toMatch(/80$/);
    // The Wall is still its own, and shown so
    expect(await stored(page, "player1wall")).toBe(special);
    await expect(field(page, "player1wall")).not.toHaveAttribute(
      "data-follows",
      /./
    );
    await expect(
      fieldBox(page, "player1wall").locator("[data-follow-color]")
    ).toHaveCount(1);
    // A new Capstone colour leaves it
    await field(page, "player1special").fill("#778899");
    await expect.poll(() => stored(page, "player1special")).toBe("#778899");
    expect(await stored(page, "player1wall")).toBe(special);
    await expect(field(page, "player1wall")).toHaveValue(special);
  });

  test("Wall and Capstone are set apart, and the Wall follows again", async ({
    page,
  }) => {
    await openColors(page);
    const special = await stored(page, "player1special");
    const border = await stored(page, "player1border");
    // Following: the Capstone colour and the Border shown, linked
    await expect(field(page, "player1wall")).toHaveValue(special);
    await expect(field(page, "player1capborder")).toHaveValue(border);
    await expect(field(page, "player1wall")).toHaveAttribute(
      "data-follows",
      "player1special"
    );
    await expect(
      fieldBox(page, "player1wall").locator("[data-follow-color]")
    ).toHaveCount(0);
    // A new Capstone colour: the following Wall shows it
    await field(page, "player1special").fill("#445566");
    await expect.poll(() => stored(page, "player1special")).toBe("#445566");
    await expect(field(page, "player1wall")).toHaveValue("#445566");
    expect(await stored(page, "player1wall")).toBeUndefined();
    // Its own Wall: the Capstone colour stays
    await field(page, "player1wall").fill("#112233");
    await expect.poll(() => stored(page, "player1wall")).toBe("#112233");
    expect(await stored(page, "player1special")).toBe("#445566");
    await expect(field(page, "player1wall")).not.toHaveAttribute(
      "data-follows",
      /./
    );
    // And a new Capstone colour leaves the Wall
    await field(page, "player1special").fill("#778899");
    await expect.poll(() => stored(page, "player1special")).toBe("#778899");
    expect(await stored(page, "player1wall")).toBe("#112233");
    await expect(field(page, "player1wall")).toHaveValue("#112233");
    // The link button: following the Capstone colour again
    await fieldBox(page, "player1wall").locator("[data-follow-color]").click();
    await expect.poll(() => stored(page, "player1wall")).toBeUndefined();
    await expect(field(page, "player1wall")).toHaveValue("#778899");
    await expect(field(page, "player1wall")).toHaveAttribute(
      "data-follows",
      "player1special"
    );
    // The Capstone Border likewise
    await field(page, "player1capborder").fill("#33cc33");
    await expect.poll(() => stored(page, "player1capborder")).toBe("#33cc33");
    expect(await stored(page, "player1border")).toBe(border);
    await fieldBox(page, "player1capborder")
      .locator("[data-follow-color]")
      .click();
    await expect.poll(() => stored(page, "player1capborder")).toBeUndefined();
    await expect(field(page, "player1capborder")).toHaveValue(border);
    // A field cleared follows again too, no empty colour kept
    await field(page, "player1wall").fill("#123456");
    await expect.poll(() => stored(page, "player1wall")).toBe("#123456");
    await field(page, "player1wall").fill("");
    await expect
      .poll(() =>
        page.evaluate(
          () => "player1wall" in window.app.$store.state.ui.theme.colors
        )
      )
      .toBe(false);
  });
});

test.describe("3D", () => {
  // Software rendering can take seconds to draw a frame
  test.describe.configure({ timeout: 180000 });

  let viewport = null;
  test.beforeEach(async ({ page }) => {
    test.skip(!(await hasWebGL(page)), "no WebGL");
    await sceneQuality(page, { full: true });
    await resetView3D(page);
    await setUI(page, "board3DMaterials", emptyMaterialSet());
    viewport = page.viewportSize();
    await page.setViewportSize({ width: 1600, height: 1200 });
    await loadPTN(page, POSITION);
  });
  test.afterEach(async ({ page }) => {
    await page.evaluate(async () => {
      if (!["local", "game"].includes(window.app.$route.name)) {
        await window.app.$router.replace("/").catch(() => {});
      }
    });
    await letClockGo(
      page,
      1,
      "window.__vm && window.__vm.BoardScene && window.__vm.BoardScene.scene"
    );
    await setUI(page, "board3DMaterials", emptyMaterialSet());
    await setUI(page, "boardTransform", [0, 0]);
    await setUI(page, "board3D", false);
    await setUI(page, "board25D", false);
    if (viewport) {
      await page.setViewportSize(viewport);
    }
  });

  // Each player's flat, wall and capstone as the scene draws them: their
  // face, edge and rim colours and whether each part is glass
  const looks = (page) =>
    page.evaluate(() => {
      const { pieces } = window.__vm.BoardScene.scene.snapshot().looks;
      const out = {};
      [1, 2].forEach((n) =>
        ["flat", "wall", "cap"].forEach((kind) => {
          const look = pieces[n][kind];
          out[`${n}${kind}`] = {
            face: look.color,
            edge: look.edge,
            rim: look.rim,
            glass: look.glass,
          };
        })
      );
      return out;
    });
  // The middle of the top of each player's wall and capstone, from straight
  // above, and of their flats (a1, d1)
  const tops = (page) =>
    page.evaluate(async () => {
      const { camera, dimensions } = await window.app.$scene3d();
      const { scene, camera: cam } = window.__vm.BoardScene;
      const shot = scene.snapshot();
      const out = {};
      ["a1", "b1", "c1", "d1", "e1", "f1"].forEach((coord) => {
        const p = shot.pieces.find((piece) => piece.square === coord);
        const top = p.y + dimensions.PIECE_HEIGHT[p.kind] * p.scale;
        out[coord] = scene.readPixel(...camera.project(cam, [p.x, top, p.z]));
      });
      return out;
    });

  test("a theme without Wall or Capstone Border draws as before", async ({
    page,
  }) => {
    await topView(page).enter3D();
    // classic, as scene-theme.spec.js has it
    expect(await looks(page)).toEqual({
      "1flat": {
        face: "#cfd8dc",
        edge: "#eceff1",
        rim: "#546e7a",
        glass: { face: false, edge: false, rim: false },
      },
      "1wall": {
        face: "#cfd8dc",
        edge: "#eceff1",
        rim: "#546e7a",
        glass: { face: false, edge: false, rim: false },
      },
      "1cap": {
        face: "#eceff1",
        edge: "#eceff1",
        rim: "#546e7a",
        glass: { face: false, edge: false, rim: false },
      },
      "2flat": {
        face: "#546e7a",
        edge: "#455a64",
        rim: "#263238",
        glass: { face: false, edge: false, rim: false },
      },
      "2wall": {
        face: "#546e7a",
        edge: "#455a64",
        rim: "#263238",
        glass: { face: false, edge: false, rim: false },
      },
      "2cap": {
        face: "#455a64",
        edge: "#455a64",
        rim: "#263238",
        glass: { face: false, edge: false, rim: false },
      },
    });
  });

  test("a theme's own Wall and Capstone Border draw edges, walls and capstones", async ({
    page,
  }) => {
    await saveCopy(page, "classic", DISTINCT);
    // The 2D board's tops first, once it shows the theme
    await expect
      .poll(async () => (await stones2D(page)).p1wall.fill)
      .toBe(rgb("#cc3333"));
    const twoD = await stones2D(page);
    await topView(page).enter3D();
    await sceneAtRest(page);
    const solid = { face: false, edge: false, rim: false };
    expect(await looks(page)).toEqual({
      // A flat's edge and a wall's the Wall colour; a capstone's the
      // Capstone colour; its rim the Capstone Border, a flat's and a
      // wall's the Border
      "1flat": {
        face: "#cfd8dc",
        edge: "#cc3333",
        rim: "#546e7a",
        glass: solid,
      },
      "1wall": {
        face: "#cfd8dc",
        edge: "#cc3333",
        rim: "#546e7a",
        glass: solid,
      },
      "1cap": {
        face: "#eceff1",
        edge: "#eceff1",
        rim: "#33cc33",
        glass: solid,
      },
      "2flat": {
        face: "#546e7a",
        edge: "#3333cc",
        rim: "#263238",
        glass: solid,
      },
      "2wall": {
        face: "#546e7a",
        edge: "#3333cc",
        rim: "#263238",
        glass: solid,
      },
      "2cap": {
        face: "#455a64",
        edge: "#455a64",
        rim: "#cccc33",
        glass: solid,
      },
    });
    // From straight above, each top is the 2D board's colour: a flat's the
    // Flat colour, a wall's (its narrow top edge) the Wall colour, a
    // capstone's the Capstone colour
    const shown = await tops(page);
    const wanted = {
      a1: "#cfd8dc",
      b1: "#cc3333",
      c1: "#eceff1",
      d1: "#546e7a",
      e1: "#3333cc",
      f1: "#455a64",
    };
    const kinds = {
      a1: "p1flat",
      b1: "p1wall",
      c1: "p1cap",
      d1: "p2flat",
      e1: "p2wall",
      f1: "p2cap",
    };
    Object.entries(wanted).forEach(([coord, hex]) => {
      expect(twoD[kinds[coord]].fill, `2D ${coord}`).toBe(rgb(hex));
      expect(
        colorMatches(shown[coord], rgbOf(hex)),
        `${coord} ${shown[coord]} / ${hex}`
      ).toBe(true);
    });
  });

  test("a count on a wall is in the text that suits the wall colour", async ({
    page,
  }) => {
    await setUI(page, "stackCounts", true);
    await setUI(page, "centerStackCounts", true);
    try {
      const darkOnA2 = () =>
        page.evaluate(async () => {
          const { marks } = await window.app.$scene3d();
          const { state, getters } = window.app.$store;
          const { centered } = marks.stackCounts({
            ui: state.ui,
            game: state.game,
            disabled: getters["game/disabledOptions"],
          });
          return centered.find((count) => count.coord === "a2").dark;
        });
      expect(await darkOnA2()).toBe(false);
      await saveCopy(page, "classic", { player1wall: "#101010" });
      expect(await darkOnA2()).toBe(true);
    } finally {
      await setUI(page, "stackCounts", false);
      await setUI(page, "centerStackCounts", false);
    }
  });

  test("Glass on Flat Edges with no Wall of its own leaves capstones solid", async ({
    page,
  }) => {
    await topView(page).enter3D();
    const special = (await themeColors(page)).player1special;
    await page.evaluate(async () => {
      await window.app.$router.push("/materials").catch(() => {});
    });
    const card = page.locator(".materials-config .dialog-content");
    await expect(card).toBeVisible();
    await card.locator('[data-material-part="flatEdge"]').click();
    await expect(card.locator("[data-material-editing]")).toHaveAttribute(
      "data-material-editing",
      "flatEdge"
    );
    await card.locator('[data-texture="glass"]').click();
    // The theme has its own Wall now, see-through; the Capstone colour is
    // as it was
    await expect
      .poll(async () => (await themeColors(page)).player1wall)
      .toBe(special + "80");
    const c = await themeColors(page);
    expect(c.player1special).toBe(special);
    await sceneAtRest(page);
    const shown = await looks(page);
    expect(shown["1flat"].glass.edge).toBe(true);
    expect(shown["1wall"].glass.edge).toBe(true);
    expect(shown["1cap"].glass).toEqual({
      face: false,
      edge: false,
      rim: false,
    });
    expect(shown["2cap"].glass.face).toBe(false);
    // Glass on Capstones now: the edges stay as they are, the capstones
    // glass
    const back = card.locator("[data-material-back]");
    if (await back.count()) {
      await back.click();
    }
    await card.locator('[data-material-part="cap"]').click();
    await expect(card.locator("[data-material-editing]")).toHaveAttribute(
      "data-material-editing",
      "cap"
    );
    await card.locator('[data-texture="glass"]').click();
    await expect
      .poll(async () => (await themeColors(page)).player1special)
      .toBe(special + "80");
    // (the Wall, its own now, as it was)
    expect((await themeColors(page)).player1wall).toBe(special + "80");
    await sceneAtRest(page);
    const after = await looks(page);
    expect(after["1cap"].glass.face).toBe(true);
    expect(after["1flat"].glass.edge).toBe(true);
    expect(after["1wall"].glass.edge).toBe(true);
  });
});

test.describe("Exports and embeds", () => {
  test.describe.configure({ timeout: 120000 });
  // The image as the quick download writes it, as SVG text
  const exported = async (page) => {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.evaluate(() => {
        window.app.$store.dispatch("game/EXPORT_PNG");
      }),
    ]);
    return require("fs").readFileSync(await download.path(), "utf8");
  };
  let pngConfig;
  test.beforeEach(async ({ page }) => {
    pngConfig = await page.evaluate(() =>
      JSON.parse(JSON.stringify(window.app.$store.state.ui.pngConfig))
    );
    await page.evaluate(() => {
      const { state, dispatch } = window.app.$store;
      return dispatch("ui/SET_UI", [
        "pngConfig",
        { ...state.ui.pngConfig, svgFormat: true },
      ]);
    });
  });
  test.afterEach(async ({ page }) => {
    await setUI(page, "pngConfig", pngConfig);
  });

  test("an exported image draws the Wall and Capstone Border", async ({
    page,
  }) => {
    // (TPS-Ninja draws it, in the image's own theme)
    const imageTheme = (themeID) =>
      page.evaluate((themeID) => {
        const { state, dispatch } = window.app.$store;
        return dispatch("ui/SET_UI", [
          "pngConfig",
          { ...state.ui.pngConfig, themeID },
        ]);
      }, themeID);
    await imageTheme("classic");
    const before = (await exported(page)).toLowerCase();
    await saveCopy(page, "classic", DISTINCT);
    await imageTheme(TEST_ID);
    const after = (await exported(page)).toLowerCase();
    for (const hex of ["#cc3333", "#33cc33", "#3333cc", "#cccc33"]) {
      expect(before, hex).not.toContain(hex);
      expect(after, hex).toContain(hex);
    }
    // The theme the image link carries has them too
    const params = await page.evaluate(() => {
      const url = new URL(window.app.$store.getters["ui/png_url"]());
      return JSON.parse(url.searchParams.get("theme"));
    });
    expect(params.colors.player1wall).toBe("#cc3333");
    expect(params.colors.player2capborder).toBe("#cccc33");
  });

  // A game with walls, as an embed's URL carries it
  const EMBEDDED = '[Size "5"]\n\n1. a1 e5 2. Sb2 Sd4';
  test("an embed takes a theme with them, and reports it", async ({
    playwright,
  }, testInfo) => {
    // The app answers a parent on another origin only (127.0.0.1 framed in
    // localhost), which Chrome allows with this
    const base = testInfo.project.use.baseURL;
    const framed = base.replace("localhost", "127.0.0.1");
    const browser = await playwright.chromium.launch({
      args: [
        "--disable-web-security",
        "--disable-features=LocalNetworkAccessChecks",
      ],
    });
    const host = await browser.newPage();
    try {
      const { compressToEncodedURIComponent: compress } = require("lz-string");
      await host.route(`${base}/embed-host`, (route) =>
        route.fulfill({
          contentType: "text/html",
          body:
            '<iframe id="embed" style="width:900px;height:700px" ' +
            `src="${framed}/${compress(EMBEDDED)}"></iframe>`,
        })
      );
      await host.goto(`${base}/embed-host`);
      await host.evaluate(() => {
        window.replies = [];
        window.addEventListener("message", ({ data }) =>
          window.replies.push(data)
        );
      });
      const frame = host.frameLocator("#embed");
      await frame.locator(".stone").first().waitFor({ state: "attached" });
      const send = (action, value) =>
        host.evaluate(
          ({ action, value }) => {
            window.replies = [];
            document
              .getElementById("embed")
              .contentWindow.postMessage({ action, value }, "*");
          },
          { action, value }
        );
      const ask = async (action) => {
        await send(action);
        await host.waitForFunction(
          (action) => window.replies.some((r) => r.action === action),
          action
        );
        return host.evaluate(
          (action) => window.replies.find((r) => r.action === action).value,
          action
        );
      };
      const themes = await ask("GET_THEMES");
      const classic = themes.find((t) => t.id === "classic");
      const theme = {
        ...classic,
        id: "embedded",
        name: "Embedded",
        isBuiltIn: false,
        colors: { ...classic.colors, ...DISTINCT },
      };
      await send("SET_UI", { theme });
      await expect
        .poll(async () => (await ask("GET_THEME")).id)
        .toBe("embedded");
      const reported = await ask("GET_THEME");
      Object.entries(DISTINCT).forEach(([key, value]) =>
        expect(reported.colors[key], key).toBe(value)
      );
      // and draws them: the colours its board's walls and capstones read
      const drawn = () =>
        frame.locator("body").evaluate((body) => {
          const style = getComputedStyle(body);
          return [
            "player1wall",
            "player1capborder",
            "player2wall",
            "player2capborder",
          ].map((key) => style.getPropertyValue("--q-color-" + key).trim());
        });
      await expect
        .poll(drawn)
        .toEqual(["#cc3333", "#33cc33", "#3333cc", "#cccc33"]);
    } finally {
      await browser.close();
    }
  });
});
