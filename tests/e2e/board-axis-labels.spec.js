// @ts-check
// The large coordinates round the 2D board (axisLabels on, axisLabelsSmall
// off): the file letters never flicker while the board's space changes, and
// in the vertical layout the band that holds them is as tall as the column
// of rank numbers is wide, or, between the board and the reserve under it,
// a third taller (2 em to the column's 1.5).
const { test, expect, loadPTN } = require("./helpers");
const { setUI } = require("./scene-helpers");

test.describe.configure({ timeout: 180000 });

const MIDGAME =
  '[Size "6"]\n\n1. a1 f6 2. b2 e5 3. c3 Sd4 4. Cc4 b3 5. c4- d3 6. c2 e4';

test.beforeEach(async ({ page }) => {
  await loadPTN(page, MIDGAME);
  await setUI(page, "showPTN", false);
  await setUI(page, "axisLabels", true);
  await setUI(page, "axisLabelsSmall", false);
});

test.afterEach(async ({ page }) => {
  await setUI(page, "axisLabelsSmall", true);
  await setUI(page, "showToolbarAnalysis", true);
  await setUI(page, "showPTN", false);
  await setUI(page, "unplayedPieces", true);
  await setUI(page, "verticalLayout", true);
  await setUI(page, "verticalLayoutAuto", true);
  await page.setViewportSize({ width: 1280, height: 720 });
});

// Until nothing of the board, its coordinates or the space has changed for
// 30 frames
const still = (page) =>
  page.evaluate(async () => {
    const shot = () =>
      JSON.stringify(
        [".board-space", ".board-container", ".board", ".x-axis", ".y-axis"]
          .map((selector) => document.querySelector(selector))
          .map((el) => el && el.getBoundingClientRect().toJSON())
      );
    let last = shot();
    for (let same = 0, i = 0; same < 30 && i < 1200; i++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const now = shot();
      same = now === last ? same + 1 : 0;
      last = now;
    }
  });

// Starts recording the file letters at every frame, from now until nothing
// of them has changed for 30 frames (window.__letterFrames resolves to the
// list): each letter's presence, opacity (its own and its row's), font size
// and box
const recordLetters = (page) =>
  page.evaluate(() => {
    const shot = () => {
      const row = document.querySelector(".x-axis");
      const letters = row ? [...row.children] : [];
      const rowOpacity = row ? Number(getComputedStyle(row).opacity) : 0;
      return letters.map((el) => {
        const box = el.getBoundingClientRect();
        return {
          text: el.textContent.trim(),
          opacity: rowOpacity * Number(getComputedStyle(el).opacity),
          size: parseFloat(getComputedStyle(el).fontSize),
          left: box.left,
          top: box.top,
          width: box.width,
          height: box.height,
        };
      });
    };
    window.__letterFrames = (async () => {
      const frames = [shot()];
      for (let same = 0, i = 0; same < 30 && i < 1200; i++) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const now = shot();
        same =
          JSON.stringify(now) === JSON.stringify(frames[frames.length - 1])
            ? same + 1
            : 0;
        frames.push(now);
      }
      return frames;
    })();
  });

// What of the recorded frames is a flicker: a letter missing or not fully
// shown in a frame, or one of its measures (size, place) that goes one way
// and then back
const flickers = (frames, count) => {
  const found = [];
  frames.forEach((letters, i) => {
    if (letters.length !== count) {
      found.push(`frame ${i}: ${letters.length} letters`);
    }
    letters.forEach((letter) => {
      if (letter.opacity !== 1) {
        found.push(`frame ${i}: ${letter.text} at opacity ${letter.opacity}`);
      }
    });
  });
  for (let n = 0; n < count; n++) {
    for (const key of ["size", "left", "top", "width", "height"]) {
      const values = frames
        .map((letters) => letters[n] && letters[n][key])
        .filter((value) => value !== undefined);
      let direction = 0;
      for (let i = 1; i < values.length; i++) {
        const step = values[i] - values[i - 1];
        if (Math.abs(step) < 0.01) continue;
        if (direction && Math.sign(step) !== direction) {
          found.push(
            `letter ${n}'s ${key} turns back at frame ${i}: ${values.join(
              ", "
            )}`
          );
          break;
        }
        direction = Math.sign(step);
      }
    }
  }
  return found;
};

// `change` made while the letters are recorded: the flickers in the
// frames, and how far the first letter moved from the first frame to the
// last (that the change moved them at all)
const lettersThrough = async (page, change) => {
  await still(page);
  await recordLetters(page);
  await change();
  const frames = await page.evaluate(() => window.__letterFrames);
  const [first, last] = [frames[0][0], frames[frames.length - 1][0]];
  return {
    moved: Math.hypot(last.left - first.left, last.top - first.top),
    found: flickers(frames, 6),
  };
};

for (const [name, width, height] of [
  ["a portrait phone", 390, 844],
  ["a desktop", 1280, 720],
]) {
  test(`on ${name}, the file letters never flicker as the analysis bar is toggled`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    for (const shown of [false, true]) {
      const { moved, found } = await lettersThrough(page, () =>
        setUI(page, "showToolbarAnalysis", shown)
      );
      const label = `${width}x${height}, analysis bar ${
        shown ? "shown" : "hidden"
      }`;
      expect(moved, label).toBeGreaterThan(4);
      expect(found, label).toEqual([]);
    }
  });
}

test("on a desktop, the file letters never flicker as the PTN panel opens or shuts", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  for (const shown of [true, false]) {
    const { moved, found } = await lettersThrough(page, () =>
      setUI(page, "showPTN", shown)
    );
    const label = `PTN panel ${shown ? "shown" : "hidden"}`;
    expect(moved, label).toBeGreaterThan(4);
    expect(found, label).toEqual([]);
  }
});

test("on a portrait phone, the file letters never flicker as the window is resized", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [width, height] of [
    [390, 700],
    [390, 844],
  ]) {
    const { moved, found } = await lettersThrough(page, () =>
      page.setViewportSize({ width, height })
    );
    expect(moved, `to ${width}x${height}`).toBeGreaterThan(4);
    expect(found, `to ${width}x${height}`).toEqual([]);
  }
});

// The band under the board that holds the file letters (between the board
// and the reserve, or under the board without one), and the column beside
// the board that holds the rank numbers, in px
const bands = (page) =>
  page.evaluate(() => {
    const box = (selector) =>
      document.querySelector(selector).getBoundingClientRect();
    const container = box(".board-container");
    const board = box(".board");
    const reserveShown = window.app.$store.state.ui.unplayedPieces;
    const under = reserveShown ? box(".unplayed-bg").top : container.bottom;
    return {
      column: under - board.bottom,
      row: board.left - container.left,
      vertical: window.app.$store.state.ui.isVertical,
    };
  });

for (const [name, width, height] of [
  ["a portrait phone", 390, 844],
  ["a desktop", 1280, 720],
]) {
  test(`on ${name} in the vertical layout, the file letters' band is as tall as the rank numbers' is wide`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await setUI(page, "verticalLayoutAuto", false);
    await setUI(page, "verticalLayout", true);
    for (const reserve of [true, false]) {
      await setUI(page, "unplayedPieces", reserve);
      for (const size of [3, 4, 5, 6, 7, 8]) {
        await loadPTN(page, `[Size "${size}"]\n\n1. a1 b2`);
        await still(page);
        const label = `${width}x${height}, ${size}x${size}, ${
          reserve ? "with" : "without"
        } the reserve`;
        const measured = await bands(page);
        expect(measured.vertical, label).toBe(true);
        expect(measured.row, label).toBeGreaterThan(0);
        // (between the board and the reserve under it the letters' band
        // is 2 em, half an em each side of their line: Craig, 2026-12-09;
        // the numbers' column, 1.5 em)
        expect(
          Math.abs(measured.column - (reserve ? 4 / 3 : 1) * measured.row),
          label
        ).toBeLessThan(0.5);
      }
    }
  });
}
