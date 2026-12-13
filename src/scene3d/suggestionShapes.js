// The suggested moves as shapes on the 3D board, in the scene's coordinates
// (x across the files, z down the ranks, y up; a square is 1). Plain: no
// three.js, no Vue. suggestions.js draws them.
//
// A suggested stack move is one arrow: an arc for each step between
// neighbouring squares, from the top of one square's stack to the top of
// the next, so that it hops along the move and never passes through a
// piece; a flat head on the last; and a count where pieces are picked up
// and where they are dropped, as the 2D board's arrow has them
// (AnalysisOverlay.vue). Seen from above, the arcs lie along the 2D arrow's
// line, and arrows along the same squares lie side by side in its lanes
// (utils/suggestions.js arrowLanes). A suggested placement is a small piece
// on its square.
import { parseHexRgba } from "../themes";
import { FLAT_SIZE, FLAT_THICKNESS, PIECE_HEIGHT } from "./dimensions";
import {
  arrowLanes,
  dropColors,
  laneOffset,
  sizeOf,
} from "../utils/suggestions";
import { LINE_START, groupOverlappingArrows } from "../utils/arrowGeometry";
import {
  REMOVING_ARROW_OPACITY,
  arrowKey,
  isHorizontalArrow,
  squaresOnSegment,
} from "../utils/annotations";

export { FLAT_SIZE };
// How far an arc's top is over the higher of its two ends, about
// (its control points are a third higher still)
export const ARC_RISE = 0.18;
// How far in from each end, as a share of the arc's length along the
// board, its control points stand: it leaves and lands at a slant, steep
// enough to clear the corner of a taller stack beside it
export const ARC_LEAN = 0.4;
// How far an arc's ends float over the tops they stand on: half the widest
// ribbon and a little, so that one seen from the side clears them
export const ARC_GAP = 0.05;
// How far from the source's middle, toward the move, an arrow leaves
export const SOURCE_REACH = 0.2;
// How far short of the last square's middle the head's tip stops, and the
// head's length and half its width: the 2D arrow's
export const HEAD_SHORT = 0.15;
export const HEAD_LENGTH = 0.2;
export const HEAD_HALF = 0.1;
// The 2D arrow's stroke, at full strength
export const LINE_WIDTH = 0.08;
// A count's badge, across
export const BADGE_SIZE = 0.16;
// A suggested placement's piece beside a real one, at full strength: the 2D
// icon's 0.75 × 0.35 of a square, of a piece's half
export const PIECE_SCALE = 0.52;
// How far apart the pieces suggested for one square stand, two a row
const GROUP_SPACING = 0.34;
const GROUP_PER_ROW = 2;

// A piece's kind, as layout.pieceKind
const kindOfPiece = (piece) =>
  piece.isCapstone ? "cap" : piece.isStanding ? "wall" : "flat";

// How high the top of the stack on `square` stands at rest, in squares; 0
// with nothing on it. `pieces` is the store's state.game.board.pieces. As
// layout.pieceTop, by the top piece's own level, which a stack taller than
// the board draws lower than its count.
export function stackTop(square, pieces) {
  if (!square || !square.pieces || !square.pieces.length) {
    return 0;
  }
  const id = square.pieces[square.pieces.length - 1];
  const piece = typeof id === "string" ? pieces[id] : id;
  if (!piece) {
    return 0;
  }
  const level =
    typeof piece.z === "number" ? piece.z : square.pieces.length - 1;
  return level * FLAT_THICKNESS + PIECE_HEIGHT[kindOfPiece(piece)];
}

// An arc's four control points: a cubic Bézier from `from` to `to`, the two
// between ARC_LEAN in from the ends, at `peak`
const controls = ({ from, to, peak }) => [
  from,
  {
    x: from.x + (to.x - from.x) * ARC_LEAN,
    y: peak,
    z: from.z + (to.z - from.z) * ARC_LEAN,
  },
  {
    x: to.x - (to.x - from.x) * ARC_LEAN,
    y: peak,
    z: to.z - (to.z - from.z) * ARC_LEAN,
  },
  to,
];

// Where `arc` is at `t` in [0, 1]
export function arcAt(arc, t) {
  const [a, b, c, d] = controls(arc);
  const u = 1 - t;
  const wa = u * u * u;
  const wb = 3 * u * u * t;
  const wc = 3 * u * t * t;
  const wd = t * t * t;
  return {
    x: wa * a.x + wb * b.x + wc * c.x + wd * d.x,
    y: wa * a.y + wb * b.y + wc * c.y + wd * d.y,
    z: wa * a.z + wb * b.z + wc * c.z + wd * d.z,
  };
}

// The way `arc` heads at `t`, a unit vector
export function arcTangent(arc, t) {
  const [a, b, c, d] = controls(arc);
  const u = 1 - t;
  const wa = 3 * u * u;
  const wb = 6 * u * t;
  const wc = 3 * t * t;
  const x = wa * (b.x - a.x) + wb * (c.x - b.x) + wc * (d.x - c.x);
  const y = wa * (b.y - a.y) + wb * (c.y - b.y) + wc * (d.y - c.y);
  const z = wa * (b.z - a.z) + wb * (c.z - b.z) + wc * (d.z - c.z);
  const length = Math.hypot(x, y, z) || 1;
  return { x: x / length, y: y / length, z: z / length };
}

// The `t` at which `arc` is `distance` from where it begins, straight (1
// where it never is)
function tAfter(arc, distance) {
  const reach = (t) => {
    const p = arcAt(arc, t);
    return Math.hypot(p.x - arc.from.x, p.y - arc.from.y, p.z - arc.from.z);
  };
  if (reach(1) <= distance) {
    return 1;
  }
  let low = 0;
  let high = 1;
  for (let i = 0; i < 30; i++) {
    const mid = (low + high) / 2;
    if (reach(mid) < distance) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return (low + high) / 2;
}

// Where the pieces suggested for one square stand about its middle: 2D's
// getGroupOffsets, its rows down the screen toward the viewer (+z)
function groupOffsets(count) {
  if (count === 1) {
    return [{ dx: 0, dz: 0 }];
  }
  const rows = Math.ceil(count / GROUP_PER_ROW);
  const depth = (rows - 1) * GROUP_SPACING;
  const offsets = [];
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / GROUP_PER_ROW);
    const inRow = Math.min(GROUP_PER_ROW, count - row * GROUP_PER_ROW);
    const col = i % GROUP_PER_ROW;
    const width = (inRow - 1) * GROUP_SPACING;
    offsets.push({
      dx: -width / 2 + col * GROUP_SPACING,
      dz: -depth / 2 + row * GROUP_SPACING,
    });
  }
  return offsets;
}

// An arrow's line along `route` (the squares it passes over, in order) and
// its head, in its `lane` (arrowLanes's, or none), its line beginning
// `reach` from the first square's middle toward the move: { at (each
// arc's end, the first and the last moved to where the line begins and
// the head's base), arcs, head }, or null where it has no line to draw
function pathOf(route, board, places, lane, reach) {
  if (!route || route.length < 2 || !route.every((coord) => places[coord])) {
    return null;
  }
  // To the side of the squares' middles, in its lane: across the screen for
  // a move up or down it, down it for one across, as the 2D arrow's
  const ends = [places[route[0]], places[route[route.length - 1]]];
  const upright =
    Math.abs(ends[1].z - ends[0].z) > Math.abs(ends[1].x - ends[0].x);
  const aside = lane ? laneOffset(lane) : 0;
  const at = route.map((coord) => ({
    x: places[coord].x + (upright ? aside : 0),
    y: stackTop(board.squares[coord], board.pieces) + ARC_GAP,
    z: places[coord].z + (upright ? 0 : aside),
  }));
  const first = at[0];
  const last = at[at.length - 1];
  // The move's way along the board
  const span = Math.hypot(last.x - first.x, last.z - first.z);
  if (!span) {
    return null;
  }
  const way = { x: (last.x - first.x) / span, z: (last.z - first.z) / span };
  at[0] = {
    x: first.x + way.x * reach,
    y: first.y,
    z: first.z + way.z * reach,
  };
  // The head: its point short of the last square's middle, over its stack;
  // its base HEAD_LENGTH back the way the last arc comes down onto it, so
  // that the head goes on as its arc ends (the arc's end depends on where
  // the base is, and the base on how the arc ends: a few rounds settle it)
  const tip = {
    x: last.x - way.x * HEAD_SHORT,
    y: last.y,
    z: last.z - way.z * HEAD_SHORT,
  };
  const before = at[at.length - 2];
  let base = {
    x: tip.x - way.x * HEAD_LENGTH,
    y: tip.y,
    z: tip.z - way.z * HEAD_LENGTH,
  };
  for (let i = 0; i < 8; i++) {
    const heading = arcTangent(
      {
        from: before,
        to: base,
        peak: Math.max(before.y, base.y) + (ARC_RISE * 4) / 3,
      },
      1
    );
    base = {
      x: tip.x - heading.x * HEAD_LENGTH,
      y: tip.y - heading.y * HEAD_LENGTH,
      z: tip.z - heading.z * HEAD_LENGTH,
    };
  }
  at[at.length - 1] = base;
  const arcs = [];
  for (let i = 0; i < at.length - 1; i++) {
    const from = at[i];
    const to = at[i + 1];
    arcs.push({
      from,
      to,
      peak: Math.max(from.y, to.y) + (ARC_RISE * 4) / 3,
    });
  }
  return { at, arcs, head: { tip, base, halfWidth: HEAD_HALF, way } };
}

// One suggested stack move's arrow, or null where it has no arrow to draw
function arrowOf(move, board, places, lane) {
  const { ply } = move;
  const route = ply.squares;
  const path = pathOf(route, board, places, lane, SOURCE_REACH);
  if (!path) {
    return null;
  }
  const { at, arcs, head } = path;
  const { tip, base } = head;

  // The counts, as the 2D arrow's: what is picked up, where it leaves; what
  // each square between gets, where its arc lands; what the last gets, in
  // the head. Each in the colour of the piece that ends up on top there.
  const badges = [];
  const pickup = parseInt(ply.pieceCount, 10) || 1;
  const source = board.squares[route[0]];
  const height = source && source.pieces ? source.pieces.length : 0;
  const drops = ply.distribution ? String(ply.distribution) : "";
  const colors = dropColors(ply, board);
  // Where it leaves: a head as the 2D arrow has, its base where the first
  // arc begins and its tip HEAD_LENGTH on, on the arc, so that the arrow's
  // line runs out of it; what is picked up lies in it
  let tail = null;
  if (drops) {
    const tip = arcAt(arcs[0], tAfter(arcs[0], HEAD_LENGTH));
    tail = { base: at[0], tip, halfWidth: HEAD_HALF };
    if (pickup > 1 || height > 1) {
      badges.push({
        x: at[0].x + (tip.x - at[0].x) / 3,
        y: at[0].y + (tip.y - at[0].y) / 3,
        z: at[0].z + (tip.z - at[0].z) / 3,
        text: String(pickup),
        color: move.color,
        inHead: true,
      });
    }
  }
  if (drops.length > 1) {
    for (let i = 1; i < route.length - 1; i++) {
      const count = parseInt(drops[i - 1], 10);
      if (!isNaN(count)) {
        badges.push({
          ...at[i],
          text: String(count),
          color: colors[i - 1] || move.color,
        });
      }
    }
    const count = parseInt(drops[drops.length - 1], 10);
    if (!isNaN(count)) {
      badges.push({
        // A third of the way up the head from its base, as 2D's
        x: base.x + (tip.x - base.x) / 3,
        y: base.y + (tip.y - base.y) / 3,
        z: base.z + (tip.z - base.z) / 3,
        text: String(count),
        color: colors[drops.length - 1] || move.color,
        inHead: true,
      });
    }
  }
  return {
    key: ply.text,
    color: move.color,
    strength: move.strength,
    width: LINE_WIDTH * sizeOf(move),
    arcs,
    head,
    tail,
    badges,
  };
}

// The shapes of `moves` (utils/suggestions.js suggestedMoves) on `board`
// (the store's state.game.board), whose squares lie as `squares` gives them
// (layout.squares): { arrows, pieces }, each strongest first.
//
// arrows: [{ key (the ply's text), color, strength, width, arcs: [{ from,
// to, peak }] (see arcAt; the last ends at the head's base), head: { tip,
// base, halfWidth, way (along the board) }, tail: { tip, base, halfWidth }
// (the head where it leaves),
// badges: [{ x, y, z, text, color, inHead? (bare, in a head) }] }]
// pieces: [{ key, coord, kind, color, strength, x, y, z, scale }]
//
// While `hovered` (a ply's text) names one of them, that one is first of
// all and every other is `dimmed`.
export function suggestionShapes({ moves, board, squares, hovered = null }) {
  const places = {};
  (squares || []).forEach((square) => {
    places[square.coord] = square;
  });
  const arrows = [];
  const pieces = [];
  const groups = {};
  const lanes = arrowLanes((moves || []).filter((move) => move.isMovement));
  (moves || []).forEach((move) => {
    if (move.isMovement) {
      const arrow = arrowOf(move, board, places, lanes.get(move));
      if (arrow) {
        arrows.push(arrow);
      }
      return;
    }
    const coord = move.ply.column + move.ply.row;
    if (!places[coord]) {
      return;
    }
    (groups[coord] = groups[coord] || []).push(move);
  });
  Object.keys(groups).forEach((coord) => {
    const offsets = groupOffsets(groups[coord].length);
    groups[coord].forEach((move, i) => {
      pieces.push({
        key: move.ply.text,
        coord,
        kind: move.kind,
        color: move.color,
        strength: move.strength,
        x: places[coord].x + offsets[i].dx,
        y: 0,
        z: places[coord].z + offsets[i].dz,
        scale: PIECE_SCALE * sizeOf(move),
      });
    });
  });
  // Strongest first (as given, among equals)
  const byStrength = (list) =>
    list
      .map((shape, i) => [shape, i])
      .sort(([a, i], [b, j]) => b.strength - a.strength || i - j)
      .map(([shape]) => shape);
  let sortedArrows = byStrength(arrows);
  let sortedPieces = byStrength(pieces);
  const named =
    hovered !== null &&
    [...sortedArrows, ...sortedPieces].some((shape) => shape.key === hovered);
  if (named) {
    const first = (list) => [
      ...list.filter((shape) => shape.key === hovered),
      ...list
        .filter((shape) => shape.key !== hovered)
        .map((shape) => ({ ...shape, dimmed: true })),
    ];
    sortedArrows = first(sortedArrows);
    sortedPieces = first(sortedPieces);
  }
  return { arrows: sortedArrows, pieces: sortedPieces };
}

// What the scene keys a drawn arrow by, before its arrowKey
export const ANNOTATION_KEY = "annotation:";

// The arrows drawn in Annotate (the store's game/visibleHighlighterArrows,
// and the one being drawn), as shapes on `board` (the store's
// state.game.board) of `size`, whose squares lie as `squares` gives them
// (layout.squares): suggestionShapes's arrows, each `strength` (Arrow
// Annotation Opacity) and `alpha` (its colour's own), with no tail and no
// badges, and in its own colours: `fill` and `border` (hex). Each of
// `arrows` is { from, to, color, border, live? (the one being drawn, or the
// one it is over, which let go it takes away), removing? (that one, which
// shows at REMOVING_ARROW_OPACITY of `strength`) }, oldest first, as the 2D
// board takes them for its lanes.
//
// Each shape's `id` is its arrow's (ANNOTATION_KEY and its arrowKey); its
// `key` that and what it looks like on the board (its colour, its lane and
// the heights of the stacks it passes), so that a change of any of them
// fades from the one to the other, as an arrow that comes and one that
// goes. Newest first, so that where two cross the newer lies over the
// older, as in 2D, whose newer arrow is painted over the older.
export function annotationShapes({ arrows, board, squares, size, strength }) {
  const places = {};
  (squares || []).forEach((square) => {
    places[square.coord] = square;
  });
  const routeOf = (arrow) => squaresOnSegment(arrow.from, arrow.to, size);
  const lanes = groupOverlappingArrows(arrows || [], routeOf, (arrow) =>
    isHorizontalArrow(arrow.from, arrow.to)
  );
  const shapes = [];
  (arrows || []).forEach((arrow) => {
    const route = routeOf(arrow);
    const lane = lanes.get(arrow);
    const path = pathOf(route, board, places, lane, LINE_START);
    if (!path) {
      return;
    }
    const id = ANNOTATION_KEY + arrowKey(arrow.from, arrow.to);
    const heights = route
      .map((coord) => stackTop(board.squares[coord], board.pieces).toFixed(3))
      .join(",");
    const { a } = parseHexRgba(arrow.color || "#000000");
    shapes.push({
      key: `${id}#${arrow.color}@${lane ? lane.index : 0}/${
        lane ? lane.groupSize : 1
      }:${heights}`,
      id,
      ...(arrow.live ? { live: true } : {}),
      color: null,
      fill: arrow.color,
      border: arrow.border,
      strength: strength * (arrow.removing ? REMOVING_ARROW_OPACITY : 1),
      alpha: isNaN(a) ? 1 : a,
      width: LINE_WIDTH,
      arcs: path.arcs,
      head: path.head,
      tail: null,
      badges: [],
    });
  });
  return shapes.reverse();
}

// The arrows and pieces of `shapes` (as suggestionShapes gives them) in one
// list, in the order they are drawn: strongest first, whether arrow or
// piece, and a hovered one (the one not `dimmed` while others are) first of
// all; arrows before pieces, each as given, among equals. Each drawn later
// lies behind those before it where they meet.
export function drawOrder({ arrows = [], pieces = [] } = {}) {
  return [...arrows, ...pieces]
    .map((shape, i) => [shape, i])
    .sort(
      ([a, i], [b, j]) =>
        Boolean(a.dimmed) - Boolean(b.dimmed) ||
        b.strength - a.strength ||
        i - j
    )
    .map(([shape]) => shape);
}
