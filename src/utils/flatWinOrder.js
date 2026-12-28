// The order the squares of a flat win light up in: rippling out from the
// last move. The 2D board (Square.vue) and the 3D one (scene3d/highlights.js)
// both draw it by this.
import { coordToXY } from "./boardTransform";

// In seconds at 1x Animation Speed, from when the last piece is down: how
// long after the first square the last one starts, and how long each takes.
// Square.vue's $flats-sweep and $flats-light are the same.
export const FLATS_SWEEP = 0.45;
export const FLATS_LIGHT = 0.45;

// How each square's opacity gets there: past it, to about twice as bright,
// and back, as cubic-bezier's points. Square.vue's $flats-easing.
export const FLATS_EASING = [0.3, 4, 0.5, 1];

// `board` and `position` are the store's state.game's. Returns { [coord]: 0
// (the first to light up) to 1 (the last) } for the squares topped by a flat,
// by how far they are from the last move's nearest square, or null where the
// game has not ended on flats.
export function flatWinOrder({ board, position }) {
  if (!position || !position.isGameEndFlats) {
    return null;
  }
  const last = (position.ply ? position.ply.squares : []).map(coordToXY);
  const order = {};
  Object.keys(board.squares).forEach((coord) => {
    const piece = board.pieces[board.squares[coord].piece];
    if (!piece || piece.typeCode) return;
    const { x, y } = coordToXY(coord);
    order[coord] = last.length
      ? Math.min(...last.map((to) => Math.hypot(to.x - x, to.y - y)))
      : 0;
  });
  const most = Math.max(0, ...Object.values(order));
  if (most > 0) {
    Object.keys(order).forEach((coord) => (order[coord] /= most));
  }
  return order;
}
