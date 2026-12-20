// @ts-check
const { test, expect } = require("@playwright/test");

/**
 * A theme's PTN colours: one for each part of a ply or result that has a
 * colour of its own, on each surface PTN is drawn on (a played ply's chip in
 * either player's colour, and the panel). Each is picked to read on its
 * surface unless the theme sets it, in the theme editor's PTN section, in
 * Custom.
 */

const ROLES = ["Count", "Special", "Drops", "Road", "Flat", "Loss"];
const SURFACES = ["1", "2", "Panel"];
const KEYS = SURFACES.flatMap((surface) =>
  ROLES.map((role) => `ptn${role}${surface}`)
);

async function openApp(page, path = "/") {
  await page.goto(path);
  await page.waitForFunction(() => window.app && window.app.$game, null, {
    timeout: 60000,
  });
}

const themeColors = (page) =>
  page.evaluate(() => ({ ...window.app.$store.state.ui.theme.colors }));

// The editor's field for a colour, and what it says of a PTN colour
const field = (page, key) =>
  page.locator(`.theme-config input[data-color="${key}"]`);
const source = (page, key) =>
  field(page, key).getAttribute("data-color-source");
const setColor = (page, key, value) => field(page, key).fill(value);

// A section of the theme editor, Automatic ("auto") or Custom ("custom"),
// its colours left to the theme where it asks
const setSectionMode = async (page, section, mode) => {
  const element = page.locator(`.theme-config [data-section="${section}"]`);
  if ((await element.getAttribute("data-mode")) === mode) {
    return;
  }
  await element
    .locator("[data-section-mode]")
    .getByRole("button", { name: mode === "auto" ? "Automatic" : "Custom" })
    .click();
  const confirm = page.locator(".q-dialog:not(.theme-config)");
  await expect
    .poll(async () =>
      (await confirm.count())
        ? "asked"
        : await element.getAttribute("data-mode")
    )
    .toMatch(new RegExp(`asked|${mode}`));
  if (await confirm.count()) {
    await confirm.getByRole("button", { name: "OK" }).click();
  }
  await expect(element).toHaveAttribute("data-mode", mode);
};

// The theme editor's slider for the text shadow, and setting it from the
// keyboard: a page up or down is a tenth
const shadowSlider = (page) =>
  page
    .locator('.theme-config [data-section="ptn"] .q-item')
    .filter({ hasText: "Text Shadow" })
    .getByRole("slider");
const setShadow = async (page, value) => {
  const slider = shadowSlider(page);
  const now = Number(await slider.getAttribute("aria-valuenow"));
  const steps = Math.round(10 * (value - now));
  for (let i = 0; i < Math.abs(steps); i++) {
    await slider
      .locator("[tabindex]")
      .first()
      .press(steps > 0 ? "PageUp" : "PageDown");
  }
};

test("every built-in theme has PTN colours that read on their surfaces", async ({
  page,
}) => {
  await openApp(page);
  const themes = await page.evaluate(() =>
    window.app.$store.getters["ui/themes"].map(({ id, colors }) => ({
      id,
      colors,
    }))
  );
  expect(themes.length).toBeGreaterThan(10);

  const rgb = (hex) => {
    hex = hex.replace("#", "");
    return [0, 2, 4, 6].map((i) =>
      i < hex.length ? parseInt(hex.slice(i, i + 2), 16) : 255
    );
  };
  const luminance = ([r, g, b]) => {
    const [lr, lg, lb] = [r, g, b].map((c) => {
      c /= 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
  };
  const contrast = (a, b) => {
    const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (high + 0.05) / (low + 0.05);
  };
  // The panel shows the background through it
  const over = (top, bottom) => {
    const alpha = top[3] / 255;
    return [0, 1, 2].map((i) =>
      Math.round(top[i] * alpha + bottom[i] * (1 - alpha))
    );
  };

  for (const { id, colors } of themes) {
    const surfaces = {
      1: rgb(colors.player1),
      2: rgb(colors.player2),
      Panel: over(rgb(colors.panel), rgb(colors.secondary)),
    };
    for (const surface of SURFACES) {
      for (const role of ROLES) {
        const key = `ptn${role}${surface}`;
        expect(colors[key], `${id} ${key}`).toMatch(/^#[0-9a-f]{6}$/i);
        expect(
          contrast(rgb(colors[key]), surfaces[surface]),
          `${id} ${key} ${colors[key]}`
        ).toBeGreaterThan(surface === "Panel" ? 2.9 : 4);
      }
    }
  }
});

test("plies and results are drawn in the theme's PTN colours", async ({
  page,
}) => {
  await openApp(page);
  await page.evaluate(async () => {
    const store = window.app.$store;
    await store.dispatch("game/ADD_GAME", {
      ptn: '[Size "5"]\n\n1. a1 e5\n2. c3 Cd3\n3. Sc2 d3<\n4. b1 2c3>11\n5. a5\n',
      name: "PTN Colours",
    });
    await store.dispatch("ui/SET_UI", ["showPTN", true]);
    await store.dispatch("game/GO_TO_PLY", { plyID: 7, isDone: true });
  });
  const colors = await themeColors(page);
  const rendered = (selector) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => {
        const [r, g, b] = getComputedStyle(el).color.match(/\d+/g).map(Number);
        return (
          "#" + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)
        );
      });
  const ply = (id) => `.ptn.ply[data-ply-id="${id}"]`;
  // Played: on its player's colour
  expect(await rendered(`${ply(3)} .specialPiece`)).toBe(colors.ptnSpecial2);
  expect(await rendered(`${ply(4)} .specialPiece`)).toBe(colors.ptnSpecial1);
  expect(await rendered(`${ply(5)} .direction`)).toBe(colors.ptnCount2);
  expect(await rendered(`${ply(7)} .pieceCount`)).toBe(colors.ptnCount2);
  expect(await rendered(`${ply(7)} .distribution`)).toBe(colors.ptnDrops2);
  // Not played yet: on the panel
  await page.evaluate(() =>
    window.app.$store.dispatch("game/GO_TO_PLY", { plyID: 2, isDone: true })
  );
  await expect
    .poll(() => rendered(`${ply(7)} .distribution`))
    .toBe(colors.ptnDropsPanel);
  expect(await rendered(`${ply(4)} .specialPiece`)).toBe(
    colors.ptnSpecialPanel
  );
});

// A square's text shadow, as drawn: its colour and its blur in ems of the
// square's text, or null for none
const textShadow = (locator) =>
  locator.evaluate((el) => {
    const style = getComputedStyle(el);
    if (style.textShadow === "none") {
      return null;
    }
    const [, color, blur] = style.textShadow.match(
      /^(rgba?\([^)]*\)) 0px 0px ([\d.]+)px$/
    );
    return {
      color,
      blur: Math.round((100 * Number(blur)) / parseFloat(style.fontSize)) / 100,
    };
  });

// A colour as the browser draws it
const cssColor = (page, value) =>
  page.evaluate((value) => {
    const probe = document.createElement("div");
    probe.style.color = value;
    document.body.appendChild(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, value);

test("the square of a ply not played yet has a shadow in the other text colour", async ({
  page,
}) => {
  await openApp(page);
  await page.evaluate(async () => {
    const store = window.app.$store;
    await store.dispatch("game/ADD_GAME", {
      ptn: '[Size "5"]\n\n1. a1 e5\n2. c3 Cd3\n3. Sc2 d3<\n4. b1 2c3>11\n5. a5\n',
      name: "PTN Shadow",
    });
    await store.dispatch("ui/SET_UI", ["showPTN", true]);
    await store.dispatch("game/GO_TO_PLY", { plyID: 3, isDone: true });
  });
  const theme = await page.evaluate(() => window.app.$store.state.ui.theme);
  // One player's colour is light, the other's dark
  expect(theme.player1Dark).not.toBe(theme.player2Dark);
  expect(theme.vars["ptn-shadow"]).toBe(0.5);
  const square = (player, played) =>
    page
      .locator(
        `.ptn.ply .q-chip${
          played ? ":not(.q-chip--outline)" : ".q-chip--outline"
        } .ply.color${player} .square`
      )
      .first();

  for (const player of [1, 2]) {
    // The light text colour around a dark player's, the dark around a light
    const text = theme[`player${player}Dark`] ? "textLight" : "textDark";
    expect(await textShadow(square(player, false)), `player ${player}`).toEqual(
      { color: await cssColor(page, theme.colors[text]), blur: 0.5 }
    );
    expect(await textShadow(square(player, true))).toBeNull();
  }
});

test.describe("theme editor", () => {
  test.beforeEach(async ({ page }) => {
    // From the app, so closing it goes back there
    await openApp(page);
    await page.evaluate(async () => {
      await window.app.$router.push("/theme").catch(() => {});
    });
    await page.waitForSelector(".theme-config");
    await page.evaluate(() => localStorage.removeItem("themeContentsHidden"));
  });

  test("its sections are listed in the contents, which the header's button hides", async ({
    page,
  }) => {
    const links = page.locator("#theme-contents [data-section-link]");
    await expect(links).toHaveText([
      "Theme",
      "Colors",
      "Interface",
      "Pieces",
      "Board",
      "Rings",
      "PTN",
    ]);
    // What shapes the pieces and the board is with them
    const within = (section, text) =>
      page
        .locator(
          `.theme-config [data-section="${section}"] .q-field__label, .theme-config [data-section="${section}"] .q-item__section`
        )
        .filter({ hasText: text });
    await expect(within("board", "Board Style")).toHaveCount(1);
    await expect(within("board", "Checker")).not.toHaveCount(0);
    await expect(within("pieces", "Piece Border Width")).toHaveCount(1);
    await expect(
      page.locator('.theme-config [data-section="style"]')
    ).toHaveCount(0);
    // In Custom, as in Automatic
    await setSectionMode(page, "board", "custom");
    await setSectionMode(page, "pieces", "custom");
    await expect(within("board", "Board Style")).toHaveCount(1);
    await expect(within("board", "Checker")).not.toHaveCount(0);
    await expect(within("pieces", "Piece Border Width")).toHaveCount(1);

    // A section chosen is scrolled to, under the header, and marked
    await page.locator('#theme-contents [data-section-link="rings"]').click();
    await expect
      .poll(async () => {
        const [section, header] = await Promise.all([
          page.locator('.theme-config [data-section="rings"]').boundingBox(),
          page.locator(".theme-config .dialog-content > header").boundingBox(),
        ]);
        return Math.abs(Math.round(section.y - (header.y + header.height)));
      })
      .toBeLessThan(3);
    await expect(
      page.locator('#theme-contents [data-section-link="rings"]')
    ).toHaveClass(/q-item--active/);

    const button = page.locator(".theme-config .contents-btn");
    const contents = page.locator("#theme-contents .q-drawer");
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await button.click();
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await expect(contents).not.toBeInViewport();
    await button.click();
    await expect(contents).toBeInViewport();
  });

  test("Escape closes the contents over the sections, and not the editor", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 800, height: 600 });
    await expect(page.locator("#theme-contents")).toHaveClass(
      /contents-drawer--overlay/
    );
    await setColor(page, "primary", "#8bc34a");
    await expect
      .poll(async () => (await themeColors(page)).primary)
      .toBe("#8bc34a");

    const button = page.locator(".theme-config .contents-btn");
    const contents = page.locator("#theme-contents .q-drawer");
    await button.click();
    await expect(contents).toBeInViewport();
    await expect(
      page.locator("#theme-contents [aria-current]").first()
    ).toBeFocused();

    // Only the contents close; the editor and its change stay
    await page.keyboard.press("Escape");
    await expect(contents).not.toBeInViewport();
    await expect(page.locator(".theme-config")).toBeVisible();
    await expect(button).toBeFocused();
    expect((await themeColors(page)).primary).toBe("#8bc34a");

    // Escape again closes the editor, as it does with no contents open
    await page.keyboard.press("Escape");
    await expect(page.locator(".theme-config")).toHaveCount(0);
  });

  test("shows sample PTN, and each PTN colour in Custom only", async ({
    page,
  }) => {
    const ptn = page.locator('.theme-config [data-section="ptn"]');
    await expect(ptn).toHaveAttribute("data-mode", "auto");
    await expect(page.locator(".theme-config .ptn-preview")).toHaveCount(1);
    await expect(ptn.locator("[data-color-source]")).toHaveCount(0);
    await expect(ptn).toContainText("Choose Custom");

    await setSectionMode(page, "ptn", "custom");
    await expect(page.locator(".theme-config .ptn-preview")).toHaveCount(1);
    const fields = ptn.locator("[data-color-source]");
    await expect(fields).toHaveCount(KEYS.length);
    // Every one picked, until one is set
    expect(
      await fields.evaluateAll((els) => els.map((el) => el.dataset.colorSource))
    ).toEqual(KEYS.map(() => "auto"));
    await expect(ptn.locator("[data-auto-color]")).toHaveCount(0);
  });

  test("a picked PTN colour follows its surface; one that's set stays, until it's put back", async ({
    page,
  }) => {
    await setSectionMode(page, "ptn", "custom");
    const before = await themeColors(page);

    // Player 1 from light to dark: its PTN colours are picked again
    await setColor(page, "player1", "#101820");
    await expect
      .poll(async () => (await themeColors(page)).ptnCount1)
      .not.toBe(before.ptnCount1);
    const dark = await themeColors(page);
    expect(await source(page, "ptnCount1")).toBe("auto");
    // The other surfaces' are left alone
    expect(dark.ptnCount2).toBe(before.ptnCount2);
    expect(dark.ptnCountPanel).toBe(before.ptnCountPanel);

    // One set by hand
    await setColor(page, "ptnCount1", "#ff00ff");
    await expect
      .poll(async () => (await themeColors(page)).ptnCount1)
      .toBe("#ff00ff");
    expect(await source(page, "ptnCount1")).toBe("custom");
    expect(await source(page, "ptnDrops1")).toBe("auto");

    // Its surface changes again: it stays, the others follow
    await setColor(page, "player1", "#f0f0f0");
    await expect
      .poll(async () => (await themeColors(page)).ptnDrops1)
      .not.toBe(dark.ptnDrops1);
    expect((await themeColors(page)).ptnCount1).toBe("#ff00ff");

    // Put back
    await page.locator('.theme-config [data-auto-color="ptnCount1"]').click();
    await expect.poll(() => source(page, "ptnCount1")).toBe("auto");
    expect((await themeColors(page)).ptnCount1).not.toBe("#ff00ff");
  });

  test("a colour harmony steers the picked PTN colours, and is kept with the theme", async ({
    page,
  }) => {
    await setSectionMode(page, "ptn", "custom");
    await setColor(page, "ptnCount1", "#ff00ff");
    await expect
      .poll(async () => (await themeColors(page)).ptnCount1)
      .toBe("#ff00ff");
    const before = await themeColors(page);

    await page.locator('.theme-config [data-harmonies="theme"]').click();
    await page.getByRole("option", { name: "Triadic" }).click();
    await expect(page.getByRole("option")).toHaveCount(0);
    await expect
      .poll(async () => (await themeColors(page)).ptnSpecial1)
      .not.toBe(before.ptnSpecial1);
    const after = await themeColors(page);
    // Picked again, still on their own; one that's set stays
    expect(await source(page, "ptnSpecial1")).toBe("auto");
    expect(after.ptnCount1).toBe("#ff00ff");
    expect(
      await page.evaluate(() => window.app.$store.state.ui.theme.harmonies)
    ).toEqual(["triadic"]);

    // Without it, they're as they were
    await page
      .locator(".theme-config .q-field")
      .filter({ has: page.locator('[data-harmonies="theme"]') })
      .locator(".q-field__focusable-action")
      .click();
    await expect
      .poll(async () => (await themeColors(page)).ptnSpecial1)
      .toBe(before.ptnSpecial1);
  });

  test("a colour harmony steers the colours derived from others, but not one that's set", async ({
    page,
  }) => {
    const choose = async (name) => {
      await page
        .locator(".theme-config .q-field")
        .filter({ has: page.locator('[data-harmonies="theme"]') })
        .locator(".q-select__dropdown-icon")
        .click();
      await page.getByRole("option", { name, exact: true }).click();
      await expect(page.getByRole("option")).toHaveCount(0);
    };
    const hue = (hex) =>
      page.evaluate((hex) => {
        const [r, g, b] = [1, 3, 5].map(
          (i) => parseInt(hex.slice(i, i + 2), 16) / 255
        );
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const d = max - min || 1;
        const h =
          max === r
            ? ((g - b) / d) % 6
            : max === g
            ? (b - r) / d + 2
            : (r - g) / d + 4;
        return (h * 60 + 360) % 360;
      }, hex);
    const apart = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

    // Every derived colour follows, where their sections are Automatic
    await setSectionMode(page, "interface", "auto");
    await setSectionMode(page, "board", "auto");
    await setColor(page, "primary", "#8bc34a");
    await setColor(page, "secondary", "#607d8b");
    await expect
      .poll(async () => (await themeColors(page)).secondary)
      .toBe("#607d8b");
    // The colours set have all been applied: the theme shown is the one
    // being edited, with nothing still to come
    await expect
      .poll(() =>
        page.evaluate(() => {
          let vm = document.querySelector(".theme-config").__vue__;
          while (vm && vm.$options.name !== "ThemeConfig") {
            vm = vm.$parent;
          }
          const shown = window.app.$store.state.ui.theme.colors;
          return Object.keys(vm.theme.colors).every(
            (key) => vm.theme.colors[key] === shown[key]
          );
        })
      )
      .toBe(true);
    const before = await themeColors(page);
    await choose("Monochromatic");
    await expect
      .poll(async () => (await themeColors(page)).board1)
      .not.toBe(before.board1);
    const after = await themeColors(page);
    // Nearer the primary colour's hue than it was; the colour it's derived
    // from is as it was set
    const primary = await hue(after.primary);
    expect(apart(await hue(after.board1), primary)).toBeLessThan(
      apart(await hue(before.board1), primary)
    );
    expect(after.secondary).toBe("#607d8b");
    expect(after.panel).not.toBe(before.panel);

    // In Custom, one that's set stays; the rest follow
    await setSectionMode(page, "board", "custom");
    await setColor(page, "board1", "#123456");
    await expect
      .poll(async () => (await themeColors(page)).board1)
      .toBe("#123456");
    await choose("Complementary");
    await expect
      .poll(async () => (await themeColors(page)).board2)
      .not.toBe(after.board2);
    expect((await themeColors(page)).board1).toBe("#123456");
  });

  test("colours are picked by lightness, chroma and hue", async ({ page }) => {
    await page
      .locator(".theme-config .q-field")
      .filter({ has: page.locator('input[data-color="primary"]') })
      .locator(".q-field__append .q-btn")
      .click();
    const picker = page.locator(".oklch-picker");
    await expect(picker).toBeVisible();
    const number = (id) => picker.locator(`input[data-oklch="${id}"]`);

    // A hex typed in is read as lightness, chroma and hue
    await number("hex").fill("#ff0000");
    await expect
      .poll(async () => (await themeColors(page)).primary)
      .toBe("#ff0000");
    await expect(number("l")).toHaveValue("63");
    await expect(number("h")).toHaveValue("29");

    // Another hue, as light and as vivid as a screen shows it there
    await number("h").fill("145");
    await expect
      .poll(async () => (await themeColors(page)).primary)
      .not.toBe("#ff0000");
    const green = (await themeColors(page)).primary;
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(green.slice(i, i + 2), 16));
    expect(g).toBeGreaterThan(r);
    expect(g).toBeGreaterThan(b);
    await expect(number("l")).toHaveValue("63");

    // Picked from the plane: lighter at the top
    const plane = await picker.locator(".oklch-plane").boundingBox();
    await page.mouse.click(plane.x + 20, plane.y + 10);
    await expect
      .poll(async () => Number(await number("l").inputValue()))
      .toBeGreaterThan(85);
  });

  test("the text shadow's slider sets its blur, down to none, as the preview shows", async ({
    page,
  }) => {
    for (const mode of ["custom", "auto"]) {
      await setSectionMode(page, "ptn", mode);
      await expect(shadowSlider(page)).toBeVisible();
    }
    const preview = page
      .locator('.theme-config [data-ptn-preview="Panel"] .square')
      .first();
    const shadowVar = () =>
      page.evaluate(() => window.app.$store.state.ui.theme.vars["ptn-shadow"]);
    await expect.poll(() => textShadow(preview)).toMatchObject({ blur: 0.5 });

    await setShadow(page, 0);
    await expect.poll(shadowVar).toBe(0);
    await expect.poll(() => textShadow(preview)).toBeNull();

    await setShadow(page, 0.3);
    await expect.poll(shadowVar).toBe(0.3);
    await expect.poll(() => textShadow(preview)).toMatchObject({ blur: 0.3 });

    await setShadow(page, 1);
    await expect.poll(() => textShadow(preview)).toMatchObject({ blur: 1 });
  });

  test("a PTN colour or the text shadow is edited with the editor in sight, a board colour with it hidden", async ({
    page,
  }) => {
    await setSectionMode(page, "ptn", "custom");
    await setSectionMode(page, "board", "custom");
    const dialog = page.locator(".q-dialog.theme-config");
    const card = dialog.locator(".q-dialog__inner > *").first();
    const opacity = () => card.evaluate((el) => getComputedStyle(el).opacity);
    const openPicker = (fields) =>
      fields.first().locator(".q-field__append .q-btn").last().click();
    const picker = page.locator(".oklch-picker");

    // A PTN colour: its sample is in the editor, which stays
    await openPicker(
      page
        .locator('.theme-config [data-section="ptn"] .q-field')
        .filter({ has: page.locator("input[data-color]") })
    );
    await expect(picker).toBeVisible();
    await expect(dialog).not.toHaveClass(/seethrough/);
    expect(await opacity()).toBe("1");
    await page.keyboard.press("Escape");
    await expect(picker).toHaveCount(0);

    // The text shadow, dragged
    const thumb = await shadowSlider(page)
      .locator(".q-slider__thumb")
      .boundingBox();
    await page.mouse.move(
      thumb.x + thumb.width / 2,
      thumb.y + thumb.height / 2
    );
    await page.mouse.down();
    await page.mouse.move(thumb.x - 30, thumb.y + thumb.height / 2, {
      steps: 5,
    });
    await expect(dialog).not.toHaveClass(/seethrough/);
    await page.mouse.up();

    // A board colour: the board is behind the editor, which hides
    await openPicker(
      page
        .locator(".theme-config .q-field")
        .filter({ has: page.locator('input[data-color="board1"]') })
    );
    await expect(picker).toBeVisible();
    await expect(dialog).toHaveClass(/seethrough/);
  });

  test("the text shadow is saved, exported and imported with the theme", async ({
    page,
  }) => {
    await page.evaluate(() => {
      window.__copied = null;
      window.__clipboard = "";
      Object.defineProperty(navigator, "canShare", { value: undefined });
      Object.defineProperty(navigator, "clipboard", {
        value: {
          readText: () => Promise.resolve(window.__clipboard),
          writeText: (text) => {
            window.__copied = text;
            return Promise.resolve();
          },
        },
      });
    });
    const dialog = page.locator(".theme-config");
    const shadowVar = () =>
      page.evaluate(() => window.app.$store.state.ui.theme.vars["ptn-shadow"]);
    await setShadow(page, 0.2);
    await expect.poll(shadowVar).toBe(0.2);
    await dialog.getByLabel("Name", { exact: true }).fill("Faint Shadow");

    // Exported
    await dialog.getByRole("button", { name: "Copy" }).click();
    await expect.poll(() => page.evaluate(() => window.__copied)).toBeTruthy();
    const code = JSON.parse(await page.evaluate(() => window.__copied));
    expect(code.vars["ptn-shadow"]).toBe(0.2);

    // Saved
    await dialog.getByText("Save").click();
    await expect(dialog).toHaveCount(0);
    const saved = await page.evaluate(() =>
      window.app.$store.state.ui.themes.find((t) => t.name === "Faint Shadow")
    );
    expect(saved.vars["ptn-shadow"]).toBe(0.2);

    // Imported: as it was exported, and without it, the default
    await page.evaluate(async () => {
      await window.app.$router.push("/theme").catch(() => {});
    });
    await page.waitForSelector(".theme-config");
    for (const [name, vars, value] of [
      ["Imported", code.vars, 0.2],
      ["Imported Without", {}, 0.5],
    ]) {
      await page.evaluate(
        (code) => (window.__clipboard = JSON.stringify(code)),
        { ...code, name, vars }
      );
      await dialog.getByText("Import", { exact: true }).click();
      // (in the editor's field: the theme drawn keeps its name till Save)
      await expect(dialog.getByLabel("Name")).toHaveValue(name);
      await expect.poll(shadowVar).toBe(value);
      await expect
        .poll(() =>
          textShadow(page.locator('[data-ptn-preview="Panel"] .square').first())
        )
        .toMatchObject({ blur: value });
    }
  });

  test("a saved theme keeps only the PTN colours that were set", async ({
    page,
  }) => {
    await setSectionMode(page, "ptn", "custom");
    await setColor(page, "ptnLoss2", "#ff8800");
    await expect
      .poll(async () => (await themeColors(page)).ptnLoss2)
      .toBe("#ff8800");
    await page
      .locator(".theme-config")
      .getByLabel("Name", { exact: true })
      .fill("PTN Colours");
    await page.locator(".theme-config").getByText("Save").click();
    await expect(page.locator(".theme-config")).toHaveCount(0);

    const saved = await page.evaluate(() =>
      window.app.$store.state.ui.themes.find((t) => t.name === "PTN Colours")
    );
    expect(Object.keys(saved.colors).filter((key) => /^ptn/.test(key))).toEqual(
      ["ptnLoss2"]
    );
    // In use, it has them all
    const colors = await themeColors(page);
    expect(colors.ptnLoss2).toBe("#ff8800");
    for (const key of KEYS) {
      expect(colors[key], key).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  test("a theme saved before the text shadow opens at 50 %", async ({
    page,
  }) => {
    // Saved without the var, as every theme was before it
    await page.evaluate(async () => {
      const store = window.app.$store;
      const theme = JSON.parse(JSON.stringify(store.state.ui.theme));
      delete theme.vars["ptn-shadow"];
      delete theme.isBuiltIn;
      theme.name = "Before Shadow";
      theme.id = "before-shadow";
      await store.dispatch("ui/SET_UI", [
        "themes",
        [theme, ...store.state.ui.themes],
      ]);
    });
    await page
      .locator(".theme-config [data-section='theme'] .q-select")
      .first()
      .click();
    await page
      .locator(".q-menu")
      .getByText("Before Shadow", { exact: true })
      .click();
    await expect
      .poll(() => page.evaluate(() => window.app.$store.state.ui.themeID))
      .toBe("before-shadow");
    await expect(shadowSlider(page)).toHaveAttribute("aria-valuenow", "0.5");
  });

  // (task 63, B) The editor previews the PTN colours, so it stays in sight
  // while one is picked; a board colour's picker still shows the board
  // through it
  test("a PTN colour's picker leaves the editor in sight; a board colour's hides it", async ({
    page,
  }) => {
    await setSectionMode(page, "ptn", "custom");
    await setSectionMode(page, "board", "custom");
    const content = page.locator(".theme-config .dialog-content");
    const opacity = () =>
      content.evaluate((el) => getComputedStyle(el).opacity);
    // A colour field's picker: the last button after its input
    const picker = (key) =>
      page
        .locator(".theme-config .q-field")
        .filter({ has: page.locator(`input[data-color="${key}"]`) })
        .locator(".q-field__append .q-btn")
        .last();
    const menu = page.locator(".q-menu");

    await picker("ptnCount1").scrollIntoViewIfNeeded();
    await picker("ptnCount1").click();
    await expect(menu).toBeVisible();
    await expect(page.locator(".theme-config.seethrough")).toHaveCount(0);
    expect(await opacity()).toBe("1");
    await menu.press("Escape");
    await expect(menu).toHaveCount(0);

    await picker("board1").scrollIntoViewIfNeeded();
    await picker("board1").click();
    await expect(menu).toBeVisible();
    await expect(page.locator(".theme-config.seethrough")).toHaveCount(1);
    await expect.poll(opacity).toBe("0");
    await menu.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(page.locator(".theme-config.seethrough")).toHaveCount(0);
  });

  // (task 63, C) A PTN colour's hint (Automatic or Custom) under its field
  // leaves room before the next field
  test("each PTN colour's hint clears the next field", async ({ page }) => {
    await setSectionMode(page, "ptn", "custom");
    const fields = page.locator(
      '.theme-config [data-section="ptn"] .q-field:has(input[data-color])'
    );
    await expect(fields).toHaveCount(KEYS.length);
    const gaps = await fields.evaluateAll((els) =>
      els.slice(0, -1).map((el, i) => {
        const hint = el.querySelector(".q-field__messages > div");
        const next = els[i + 1].querySelector(".q-field__control");
        return {
          key: el.querySelector("input").dataset.color,
          hint: hint ? hint.textContent.trim() : null,
          gap:
            next.getBoundingClientRect().top -
            hint.getBoundingClientRect().bottom,
        };
      })
    );
    for (const { key, hint, gap } of gaps) {
      expect(hint, key).toMatch(/^(Automatic|Custom)$/);
      expect(gap, key).toBeGreaterThanOrEqual(8);
    }
  });
});

test("an imported theme keeps up with how its PTN colours are picked", async ({
  page,
}) => {
  await openApp(page);
  // Code with every colour picked, as an imported theme's used to be stored
  const theme = await page.evaluate(() => {
    const store = window.app.$store;
    const code = JSON.parse(JSON.stringify(store.state.ui.theme));
    code.name = "Imported PTN";
    delete code.isBuiltIn;
    const imported = store.dispatch("ui/IMPORT_THEME", JSON.stringify(code));
    return Promise.resolve(imported).then(() =>
      store.state.ui.themes.find((t) => t.name === "Imported PTN")
    );
  });
  // Nothing set by hand: none stored, so each is picked when it's used
  expect(Object.keys(theme.colors).filter((key) => /^ptn/.test(key))).toEqual(
    []
  );
});

test("an imported theme keeps a PTN colour set by hand, and only that one", async ({
  page,
}) => {
  await openApp(page);
  const theme = await page.evaluate(() => {
    const store = window.app.$store;
    const code = JSON.parse(JSON.stringify(store.state.ui.theme));
    code.name = "Hand-Set PTN";
    delete code.isBuiltIn;
    code.colors.ptnLoss2 = "#ff8800";
    const imported = store.dispatch("ui/IMPORT_THEME", JSON.stringify(code));
    return Promise.resolve(imported).then(() =>
      store.state.ui.themes.find((t) => t.name === "Hand-Set PTN")
    );
  });
  expect(Object.keys(theme.colors).filter((key) => /^ptn/.test(key))).toEqual([
    "ptnLoss2",
  ]);
  expect(theme.colors.ptnLoss2).toBe("#ff8800");
});
