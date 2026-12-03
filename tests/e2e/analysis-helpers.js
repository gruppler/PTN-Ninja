// @ts-check
// Shared by the specs of the board's analysis visualizations: the 2D
// overlay's and the 3D board's.

/**
 * Gives the engines source `suggestions` for the position shown, as a bot
 * that has searched it would: each is { ptn, evaluation?, nodes? }, best
 * first. An empty list clears them. Selects the engines source and the
 * tiltak bot, and searches nothing.
 */
async function seedSuggestions(page, suggestions) {
  await page.evaluate(async (suggestions) => {
    const store = window.app.$store;
    // The app's Ply class, from a game of one ply
    const Ply = new window.Game({ ptn: '[Size "5"]\n\n1. a1' }).plies[0]
      .constructor;
    const { position } = store.state.game;
    store.commit("analysis/SET", ["botID", "tiltak"]);
    await store.dispatch("analysis/SET", ["analysisSource", "engines"]);
    store.commit("analysis/SET_BOT_POSITION", {
      botID: "tiltak",
      tps: position.tps,
      suggestions: suggestions.map(({ ptn, evaluation, nodes }, i) => ({
        ply: new Ply(ptn, {
          id: null,
          player: position.turn,
          color: position.color,
        }),
        followingPlies: [],
        evaluation: evaluation === undefined ? 20 - i * 10 : evaluation,
        nodes: nodes === undefined ? 1000 : nodes,
        depth: 5,
        time: 100,
      })),
    });
    await window.app.$nextTick();
  }, suggestions);
}

/**
 * Everything the 2D overlay draws, in document order: each element's tag,
 * classes, text, and its numeric attributes rounded to 4 places (`points`
 * as a list of numbers), with its layer's inline transform.
 */
const overlayElements = (page) =>
  page.evaluate(() => {
    const round = (value) => Math.round(Number(value) * 1e4) / 1e4;
    const NUMERIC = [
      "x",
      "y",
      "width",
      "height",
      "rx",
      "cx",
      "cy",
      "r",
      "x1",
      "y1",
      "x2",
      "y2",
      "opacity",
      "stroke-width",
      "font-size",
    ];
    const drawn = [];
    document.querySelectorAll("svg.analysis-overlay").forEach((svg, layer) => {
      svg
        .querySelectorAll("rect, circle, line, polygon, text, g[opacity]")
        .forEach((el) => {
          const item = {
            layer,
            lift: svg.style.transform || "",
            tag: el.tagName.toLowerCase(),
            classes: [...el.classList].sort().join(" "),
          };
          NUMERIC.forEach((name) => {
            if (el.hasAttribute(name)) {
              item[name] = round(el.getAttribute(name));
            }
          });
          if (el.hasAttribute("points")) {
            item.points = el
              .getAttribute("points")
              .split(/[\s,]+/)
              .map(round);
          }
          if (el.hasAttribute("transform")) {
            item.transform = el
              .getAttribute("transform")
              .replace(/-?\d+(\.\d+)?/g, (n) => String(round(n)));
          }
          if (item.tag === "text") {
            item.text = el.textContent.trim();
          }
          drawn.push(item);
        });
    });
    return drawn;
  });

// A 5x5 position, white to move: c2 holds, bottom up, white, black, black,
// white, white; c3 black under white; d3 black, black, white; c5 a black
// flat; e3 a white flat
const STACKS_TPS = "x2,2,x2/x5/x2,21,221,1/x2,12211,x2/x5 1 10";
const STACKS_PTN = `[Size "5"]\n[TPS "${STACKS_TPS}"]\n\n`;

module.exports = { seedSuggestions, overlayElements, STACKS_TPS, STACKS_PTN };
