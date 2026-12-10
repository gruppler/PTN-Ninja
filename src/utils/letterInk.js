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
