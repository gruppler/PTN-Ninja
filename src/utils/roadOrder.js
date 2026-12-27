// The order a completed road's segments light up in: outward from the
// squares the last move left it, along the road, to its ends. The 2D board
// (Square.vue) and the 3D one (scene3d/highlights.js) both draw it by this.
import { coordToXY, xyToCoord } from "./boardTransform";

// In seconds at 1x Animation Speed, from when the last piece is down: how
// long after the first segment the last one starts, and how long each takes
// to light up. Square.vue's $road-sweep and $road-light are the same.
export const ROAD_SWEEP = 0.3;
export const ROAD_LIGHT = 0.2;

const SIDES = { N: [0, 1], E: [1, 0], S: [0, -1], W: [-1, 0] };

// `board` and `position` are the store's state.game's. Returns { [coord]:
// { center, N, E, S, W } }, each from 0 (the first to light up) to 1 (the
// last), for the squares of a road, or null where there is none. An arm
// comes between the squares it joins, or after its square at the board's
// edge.
export function roadOrder({ board, position }) {
  const inRoad = (coord) => {
    const square = board.squares[coord];
    return Boolean(square && square.roads && square.roads.length);
  };
  const coords = Object.keys(board.squares).filter(inRoad);
  if (!coords.length) {
    return null;
  }

  const next = (coord, side) => {
    const { x, y } = coordToXY(coord);
    return xyToCoord(x + SIDES[side][0], y + SIDES[side][1]);
  };
  const last = position && position.ply ? position.ply.squares : [];
  let reached = last.filter(inRoad);
  const steps = {};
  reached.forEach((coord) => (steps[coord] = 0));
  while (reached.length) {
    const further = [];
    reached.forEach((coord) => {
      Object.keys(SIDES).forEach((side) => {
        const to = next(coord, side);
        if (board.squares[coord].roads[side] && inRoad(to) && !(to in steps)) {
          steps[to] = steps[coord] + 1;
          further.push(to);
        }
      });
    });
    reached = further;
  }

  // (a road the move did not reach, as a position's own, lights up at once)
  const step = (coord) => steps[coord] || 0;
  const order = {};
  let most = 0;
  coords.forEach((coord) => {
    const parts = { center: step(coord) };
    Object.keys(SIDES).forEach((side) => {
      if (!board.squares[coord].roads[side]) return;
      const to = next(coord, side);
      parts[side] = inRoad(to)
        ? (step(coord) + step(to)) / 2
        : step(coord) + 0.5;
    });
    most = Math.max(most, ...Object.values(parts));
    order[coord] = parts;
  });
  if (most > 0) {
    Object.values(order).forEach((parts) =>
      Object.keys(parts).forEach((part) => (parts[part] /= most))
    );
  }
  return order;
}
