// How tall a letter with an ascender is in the font `family` at `weight`,
// in em: from the top of "b" to its baseline, as the font draws it. The
// large coordinates' letters are centred by it wherever they lie between
// two things (Board.vue's .x-axis between the board and the reserve under
// it; scene3d/labels.js on the 3D frame). Measured anew each time: a font
// still loading measures as its fallback until it has loaded.
let inkContext = null;
export function letterInk(family, weight = 400) {
  if (!inkContext) {
    inkContext = document.createElement("canvas").getContext("2d");
  }
  inkContext.font = `${weight} 100px ${family}`;
  return inkContext.measureText("b").actualBoundingBoxAscent / 100;
}

// How wide the line of `text` is as the page lays it out in `host`'s font
// at `px` a em, in px (a rank number's line box on the 2D board is as wide
// as its text): measured in the page, since a platform that sets glyphs on
// whole pixels lays a line out wider or narrower than its font's own
// measure. Kept per text and size until `forgetLines` (a font loaded).
const lines = new Map();
export function lineWidth(text, host, px) {
  const key = `${text}|${px.toFixed(3)}`;
  if (!lines.has(key)) {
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
