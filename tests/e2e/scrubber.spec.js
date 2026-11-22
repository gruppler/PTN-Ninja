// @ts-check
const { test, expect, loadPTN } = require("./helpers");

/**
 * The scrub bar moves only by its thumb: a press on its track, easy to make
 * by accident, leaves the game where it is.
 */

const GAME = '[Size "5"]\n\n1. a1 e5 2. c3 e4 3. d3 b2 4. b3 d4 5. a2 c2';

const plyText = (page) =>
  page.evaluate(() => {
    const { ply, plyIsDone } = window.app.$store.state.game.position;
    return ply ? ply.text + (plyIsDone ? " done" : "") : null;
  });

test.describe("scrub bar", () => {
  test.beforeEach(async ({ page }) => {
    await page.evaluate(() =>
      window.app.$store.dispatch("ui/SET_UI", ["showScrubber", true])
    );
    await loadPTN(page, GAME);
    await page.evaluate(() => window.app.$store.dispatch("game/LAST", {}));
    await expect.poll(() => plyText(page)).toBe("c2 done");
  });

  test.afterEach(async ({ page }) => {
    await page.evaluate(() => {
      const { dispatch, state } = window.app.$store;
      dispatch("ui/SET_UI", ["showScrubber", false]);
      dispatch("ui/SET_UI", [
        "showPlayButton",
        state.ui.defaults.showPlayButton,
      ]);
    });
  });

  // (once the bar has settled: it is laid out anew each time it is shown)
  const parts = async (page) => {
    let last = null;
    await expect
      .poll(async () => {
        const box = await page
          .locator(".scrubber .q-slider__thumb")
          .first()
          .boundingBox();
        const same = JSON.stringify(box) === JSON.stringify(last);
        last = box;
        return same;
      })
      .toBe(true);
    const track = await page.locator(".scrubber").first().boundingBox();
    const thumb = await page
      .locator(".scrubber .q-slider__thumb")
      .first()
      .boundingBox();
    return { track, thumb };
  };

  test("a click on the track doesn't jump there", async ({ page }) => {
    const { track } = await parts(page);
    await page.mouse.click(
      track.x + track.width * 0.2,
      track.y + track.height / 2
    );
    await page.waitForTimeout(300);
    expect(await plyText(page)).toBe("c2 done");
  });

  test("a drag that starts on the track doesn't move it", async ({ page }) => {
    const { track } = await parts(page);
    const y = track.y + track.height / 2;
    await page.mouse.move(track.x + track.width * 0.3, y);
    await page.mouse.down();
    await page.mouse.move(track.x + track.width * 0.1, y, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    expect(await plyText(page)).toBe("c2 done");
  });

  test("dragging the thumb moves through the game", async ({ page }) => {
    const { track, thumb } = await parts(page);
    const y = thumb.y + thumb.height / 2;
    // At the end of the bar, the thumb's middle is the window's edge
    await page.mouse.move(
      Math.min(thumb.x + thumb.width / 2, track.x + track.width - 3),
      y
    );
    await page.mouse.down();
    await page.mouse.move(track.x + track.width * 0.3, y, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => plyText(page)).not.toBe("c2 done");
  });

  // The thumb keeps focus after a drag or a click (Quasar never blurs it):
  // the game's hotkeys must still reach the game
  const dragThumb = async (page) => {
    const { track, thumb } = await parts(page);
    const y = thumb.y + thumb.height / 2;
    await page.mouse.move(
      Math.min(thumb.x + thumb.width / 2, track.x + track.width - 3),
      y
    );
    await page.mouse.down();
    await page.mouse.move(track.x + track.width * 0.5, y, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => plyText(page)).not.toBe("c2 done");
    await expect.poll(() => scrubberFocused(page)).toBe(true);
  };
  const scrubberFocused = (page) =>
    page.evaluate(() => document.activeElement.matches(".scrubber *"));

  test("after a drag, the arrow hotkeys still act on the game", async ({
    page,
  }) => {
    await dragThumb(page);
    // (Ctrl and an arrow: to the first and last plies, which a slider
    // moved by its own arrow keys would not reach in one step)
    await page.keyboard.press("Control+ArrowLeft");
    await expect.poll(() => plyText(page)).toBe("a1");
    await page.keyboard.press("Control+ArrowRight");
    await expect.poll(() => plyText(page)).toBe("c2 done");
  });

  test("after a click on the thumb, Space still plays", async ({ page }) => {
    // (Space is the Play button's, shown)
    await page.evaluate(() =>
      window.app.$store.dispatch("ui/SET_UI", ["showPlayButton", true])
    );
    await page.evaluate(() => window.app.$store.dispatch("game/FIRST", {}));
    const first = await plyText(page);
    const { thumb } = await parts(page);
    await page.mouse.click(
      thumb.x + thumb.width / 2,
      thumb.y + thumb.height / 2
    );
    await expect.poll(() => scrubberFocused(page)).toBe(true);
    expect(await plyText(page)).toBe(first);
    await page.keyboard.press("Space");
    await expect.poll(() => plyText(page)).not.toBe(first);
    // (and Ctrl+Right ends it at the last ply)
    await page.keyboard.press("Control+ArrowRight");
    await expect.poll(() => plyText(page)).toBe("c2 done");
  });
});
