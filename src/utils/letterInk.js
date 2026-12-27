// How tall a letter with an ascender is in the font `family` at `weight`,
// in em: from the top of "b" to its baseline, as the font draws it. The
// large coordinates' letters are centred by it wherever they lie between
// two things (Board.vue's .x-axis between the board and the reserve under
// it; scene3d/labels.js on the 3D frame). Measured anew each time: a font
// still loading measures as its fallback until it has loaded.
let inkContext = null;
const measure = (family, weight) => {
  if (!inkContext) {
    inkContext = document.createElement("canvas").getContext("2d");
  }
  inkContext.font = `${weight} 100px ${family}`;
  return inkContext.measureText("b");
};
export function letterInk(family, weight = 400) {
  return measure(family, weight).actualBoundingBoxAscent / 100;
}

// How far under the middle of its line the page sets a text's baseline, in
// em: the line's middle is halfway between the font's ascent and descent.
// (A canvas's "middle" is the middle of the em, which is higher.)
export function lineBaseline(family, weight = 400) {
  const metrics = measure(family, weight);
  return (metrics.fontBoundingBoxAscent - metrics.fontBoundingBoxDescent) / 200;
}

// How wide the line of `text` is as the page lays it out in `host`'s font
// at `px` a em, in px (a rank number's line box on the 2D board is as wide
// as its text): measured in the page, since a platform that sets glyphs on
// whole pixels lays a line out wider or narrower than its font's own
// measure. Kept per text, size and `font` (which measure of the font it
// is in: Board.vue's axisFont) until `forgetLines` (a font loaded), and no
// more than LINES_KEPT of them: past that, the oldest goes (each new size
// on the way of a resize adds a line per rank number).
const LINES_KEPT = 200;
const lines = new Map();
export function lineWidth(text, host, px, font = 0) {
  const key = `${font}|${text}|${px.toFixed(3)}`;
  if (!lines.has(key)) {
    if (lines.size >= LINES_KEPT) {
      lines.delete(lines.keys().next().value);
    }
    const probe = document.createElement("div");
    probe.textContent = text;
    probe.style.cssText = `position:absolute;visibility:hidden;pointer-events:none;white-space:nowrap;line-height:1em;font-size:${px}px`;
    host.appendChild(probe);
    lines.set(key, parseFloat(getComputedStyle(probe).width) || 0);
    host.removeChild(probe);
  }
  return lines.get(key);
}
export function forgetLines() {
  lines.clear();
}
