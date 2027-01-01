// Plain functions that lay the 3D board out from what the 2D board measures.
// No GPU and no three.js in here.
//
// World coordinates: one square is 1. The origin is the board's center on its
// top surface. x runs to the right of the screen, z toward the bottom of the
// screen, y up out of the board. A rect is { x0, z0, x1, z1 }.
import {
  normalizeBoardTransform,
  transformBoardXY,
} from "../utils/boardTransform";
import {
  BODY_THICKNESS,
  CAP_DIAMETER,
  CAP_HEIGHT,
  FLAT_RADIUS,
  FLAT_SIZE,
  FLAT_THICKNESS,
  INSET_LIFT,
  LIP,
  PIECE_HEIGHT,
  SELECTED_LIFT,
  WALL_YAW,
} from "./dimensions";
import { JITTER_OFFSET, jitter, pieceSeed } from "./stacking";
import { even, frameMargin, rankMargin, settled } from "../utils/frameBands";

// The measurements with the gap under the board as tall as the numbers'
// band is wide (utils/frameBands.js, which the 2D board shares)
export { settled };

const COLUMNS = "abcdefgh";

// A piece's (or a square's) seed (stacking.pieceSeed, kept there so that
// stacking need not import layout)
export { pieceSeed };

const numbers = (value) =>
  String(value)
    .split(/\s+/)
    .filter(Boolean)
    .map((v) => parseFloat(v) || 0);

// Reads the 2D board's layout (never its transform). `space` is
// .board-space, `container` is .board-container.
export function measure(space, container) {
  const rect = space.getBoundingClientRect();
  const style = getComputedStyle(container);
  const width = parseFloat(style.width);
  const height = parseFloat(style.height);
  // Board.vue sets margin-top inline: a px length when there is dead space
  // above the board, else "auto" (with margin-bottom auto) to center it. This
  // reads that inline value, so it must stay inline (see the comment in
  // Board.vue). The computed value isn't used for the centered case because
  // Chromium sometimes reports an auto margin as 0px for a while, so the
  // centered margin is worked out from the space's and container's heights.
  const marginTop =
    container.style.marginTop === "auto"
      ? Math.max(0, (rect.height - height) / 2)
      : parseFloat(style.marginTop) || 0;
  // With the reserve under the board, the grid has a row between the two,
  // where the large coordinates lie: `rows` leaves it out, the panel's row
  // fourth as in any other layout, and `reserveGap` (px) gives the gap,
  // where it is open. The gap is read as it is going to be (Board.vue's
  // --reserve-gap), never from its row, which eases to it in 2D.
  // In 3D that gap is as tall as the rank numbers' band on the frame is
  // wide (settled): `reserveExtra` px of it are what the board was given
  // past the 2D board's gap (Board.vue's --reserve-gap-frame), and
  // `gapRow` is its row as it is now.
  let rows = numbers(style.gridTemplateRows);
  let reserveGap = 0;
  let reserveExtra = 0;
  let gapRow = 0;
  const vertical = container.classList.contains("vertical");
  if (container.classList.contains("show-unplayed-pieces") && vertical) {
    reserveGap = parseFloat(style.getPropertyValue("--reserve-gap")) || 0;
    if (reserveGap > 0) {
      reserveExtra =
        parseFloat(container.style.getPropertyValue("--reserve-gap-frame")) ||
        0;
      gapRow = rows[3];
    }
    rows = [rows[0], rows[1], rows[2], rows[4], 0];
  }
  // A centred board given more gap keeps its top where it was (Board.vue's
  // containerStyle moves it down by half of it)
  const centred = container.style.marginTop === "auto";
  const top = parseFloat(style.top) || 0;
  return {
    space: { width: rect.width, height: rect.height },
    width,
    height,
    origin: {
      x: rect.width / 2,
      y: marginTop + top + height / 2,
    },
    cols: numbers(style.gridTemplateColumns),
    rows,
    // Whether the layout is the vertical one, with the reserve or without
    vertical,
    ...(reserveGap > 0 ? { reserveGap, gapRow, centred } : {}),
    ...(reserveExtra > 0 ? { reserveExtra } : {}),
    em: parseFloat(style.fontSize),
    // The widest line box of the coordinates beside the board (.y-axis's,
    // each as wide as its text), or 0 where the 2D board has none there. Its
    // laid-out width, as the others: its box on screen has the view's
    // transform in it.
    rankWidth: Math.max(
      0,
      ...[...container.querySelectorAll(".y-axis > *")].map(
        (el) => parseFloat(getComputedStyle(el).width) || 0
      )
    ),
  };
}

// The board, panel and frame in squares, or null while the board has no
// width. The panel is where the 2D board has its unplayed pieces: beside the
// board, in the grid's third column, or, in the vertical layout, under it,
// in its fourth row (Board.vue); `vertical` says which. Under it, `gap`
// squares lie between the board and the panel (measure()'s reserveGap: the
// large coordinates' row, with the frame there), or none, where the panel
// joins the board. `hole` holds the board and the panel, and the gap
// between them.
export function boardLayout(metrics, { size }) {
  const { cols, rows, em } = metrics;
  const w = metrics.width;
  const h = metrics.height;
  if (!cols[1]) {
    return null;
  }
  const unit = cols[1] / size;
  const board = {
    x: cols[0] + cols[1] / 2 - w / 2,
    y: rows[0] + rows[1] + rows[2] / 2 - h / 2,
  };
  const bounds = {
    x0: (-w / 2 - board.x) / unit,
    z0: (-h / 2 - board.y) / unit,
    x1: (w / 2 - board.x) / unit,
    z1: (h / 2 - board.y) / unit,
  };
  const vertical = !cols[2] && Boolean(rows[3]);
  const below = vertical ? (metrics.reserveGap || 0) / unit : 0;
  let panel = null;
  if (cols[2]) {
    panel = {
      x0: size / 2,
      z0: -size / 2,
      x1: size / 2 + cols[2] / unit,
      z1: size / 2,
    };
  } else if (vertical) {
    // As deep as its row: in the tilted views, as the panel beside the
    // board is wide (Board.vue's grid), its two rows of piles
    // (unplayedPlace) clear of its edges, as the two columns are there
    panel = {
      x0: -size / 2,
      z0: size / 2 + below,
      x1: size / 2,
      z1: size / 2 + below + rows[3] / unit,
    };
  }
  const hole = {
    x0: -size / 2,
    z0: -size / 2,
    x1: panel && !vertical ? panel.x1 : size / 2,
    z1: panel && vertical ? panel.z1 : size / 2,
  };
  const margin = frameMargin(metrics, unit);
  const frame = {
    x0: bounds.x0 - margin,
    z0: bounds.z0 - margin,
    x1: bounds.x1 + margin,
    z1: bounds.z1 + margin,
  };
  if (metrics.rankWidth > 0) {
    // The bands that hold the coordinates on the frame (even)
    const left = hole.x0 - bounds.x0;
    const under = bounds.z1 - hole.z1;
    const beside = rankMargin(metrics, unit, margin, left);
    frame.x0 = bounds.x0 - beside;
    // The letters between the board and the panel (a gap) leave the band
    // under the panel without labels, as every other edge. Under the board
    // in the vertical layout (no reserve), their band is as tall as the
    // numbers' is wide, as the gap is (settled); in the horizontal one, as
    // it was
    if (!below) {
      frame.z1 =
        bounds.z1 +
        (metrics.vertical
          ? Math.min(margin, Math.max(margin - under, left + beside - under))
          : even(margin, under, under - em / unit));
    }
  }
  return {
    size,
    unit,
    board,
    bounds,
    panel,
    vertical,
    gap: below,
    hole,
    panelRadius: (0.35 * em) / unit,
    margin,
    frame,
    center: {
      x: (bounds.x0 + bounds.x1) / 2,
      z: (bounds.z0 + bounds.z1) / 2,
    },
  };
}

// `layout` (boardLayout's, the panel under the board) with `gap` squares
// between the board and the panel instead of its own: the panel, and what
// lies under it (the hole's, the container's and the frame's near edges),
// that much nearer or further, as the 2D board has them while its gap's row
// eases (Board.vue's --reserve-gap-row). Nothing changes size.
export function withGap(layout, gap) {
  const shift = gap - layout.gap;
  if (!shift || !layout.vertical || !layout.panel) {
    return layout;
  }
  const down = (rect) => ({ ...rect, z1: rect.z1 + shift });
  const bounds = down(layout.bounds);
  return {
    ...layout,
    gap,
    panel: {
      ...layout.panel,
      z0: layout.panel.z0 + shift,
      z1: layout.panel.z1 + shift,
    },
    hole: down(layout.hole),
    bounds,
    frame: down(layout.frame),
    center: { x: layout.center.x, z: (bounds.z0 + bounds.z1) / 2 },
  };
}

// `layout` (boardLayout's, the panel under the board) with its panel
// `depth` squares deep instead of its own: what lies under the panel (the
// hole's, the container's and the frame's near edges) that much nearer or
// further, as the 2D board has them with its shallower panel (Vertical
// Layout Style: Compact; the scene's easeLayoutFrom eases from there).
export function withDepth(layout, depth) {
  if (!layout.vertical || !layout.panel) {
    return layout;
  }
  const shift = depth - (layout.panel.z1 - layout.panel.z0);
  if (!shift) {
    return layout;
  }
  const down = (rect) => ({ ...rect, z1: rect.z1 + shift });
  const bounds = down(layout.bounds);
  return {
    ...layout,
    panel: { ...layout.panel, z1: layout.panel.z1 + shift },
    hole: down(layout.hole),
    bounds,
    frame: down(layout.frame),
    center: { x: layout.center.x, z: (bounds.z0 + bounds.z1) / 2 },
  };
}

// What of `layout`, in squares, differs with the large coordinates on the
// frame or off it, besides the gap: how far its frame and its container
// reach past its hole on each side ([left, top, right, under]), and its
// margin. The hole, the board and the panel are the same squares either way.
export function layoutForm(layout) {
  const past = (rect) => [
    layout.hole.x0 - rect.x0,
    layout.hole.z0 - rect.z0,
    rect.x1 - layout.hole.x1,
    rect.z1 - layout.hole.z1,
  ];
  return {
    frame: past(layout.frame),
    bounds: past(layout.bounds),
    margin: layout.margin,
  };
}

// The form `share` of the way from `from` to `to` (layoutForm's)
export function mixForms(from, to, share) {
  const mix = (a, b) => a + (b - a) * share;
  return {
    frame: from.frame.map((v, i) => mix(v, to.frame[i])),
    bounds: from.bounds.map((v, i) => mix(v, to.bounds[i])),
    margin: mix(from.margin, to.margin),
  };
}

// `layout` with `form` (layoutForm's) instead of its own: its frame and its
// container that far past its hole, as it is (withGap's too). Nothing
// changes size.
export function withForm(layout, form) {
  const { hole } = layout;
  const round = ([left, top, right, under]) => ({
    x0: hole.x0 - left,
    z0: hole.z0 - top,
    x1: hole.x1 + right,
    z1: hole.z1 + under,
  });
  const bounds = round(form.bounds);
  return {
    ...layout,
    margin: form.margin,
    frame: round(form.frame),
    bounds,
    center: { x: (bounds.x0 + bounds.x1) / 2, z: (bounds.z0 + bounds.z1) / 2 },
  };
}

// `layout` (boardLayout's, with no coordinates on its frame) as it is with
// them there, for coordinates on their way out to be drawn on (the scene's
// easeLayoutFrom): the numbers' band `column` squares of the container
// beside the board and the frame past it (even, as boardLayout has it),
// the widest number `rank` squares wide; and the letters' either the gap
// between the board and the panel under it, `gap` squares, or `under`
// squares of the container under the hole and the frame past them. `em`
// is the coordinates' in squares; `vertical`, measure()'s. The hole, the
// board and the panel are the same squares.
export function withLabels(layout, { column, rank, em, gap, under, vertical }) {
  const form = layoutForm(layout);
  const { margin } = layout;
  const between = gap > 0 && layout.vertical && Boolean(layout.panel);
  const left = form.bounds[0] + column;
  const beside = even(margin, left, left - rank);
  const below = form.bounds[3] + (between ? 0 : under);
  const past = between
    ? form.frame[3]
    : below +
      (vertical
        ? Math.min(margin, Math.max(margin - below, left + beside - below))
        : even(margin, below, below - em));
  return withForm(between ? withGap(layout, gap) : layout, {
    margin,
    bounds: [left, form.bounds[1], form.bounds[2], below],
    frame: [left + beside, form.frame[1], form.frame[2], past],
  });
}

// How far apart two layouts of one shape are drawn, in px, the gap between
// the board and the panel aside: the most that an edge of the frame or the
// container, the board's place in the container or the board's width
// differs
export function layoutsApart(a, b) {
  const [fa, fb] = [layoutForm(a), layoutForm(b)];
  return Math.max(
    ...fa.frame.map((v, i) => Math.abs(v * a.unit - fb.frame[i] * b.unit)),
    ...fa.bounds.map((v, i) => Math.abs(v * a.unit - fb.bounds[i] * b.unit)),
    Math.abs(a.unit - b.unit) * a.size,
    Math.abs(a.board.x - b.board.x),
    Math.abs(a.board.y - b.board.y)
  );
}

// A square's ring, as the game numbers it (Game/Board/Square.js): 1 on the
// edge, counting inward
export const ringOf = (file, rank, size) => {
  const offset = (size - 1) / 2;
  const ring = (i) => 1 + Math.round(offset - Math.abs(i - offset));
  return Math.min(ring(file), ring(rank));
};

// The ring a square of ring `ring` shows on a board of `size`, as Square.vue
// has it: counted from the centre with `fromCenter`, and 0 (none) past the
// theme's `count`
export const shownRing = (
  ring,
  size,
  { fromCenter = false, count = 0 } = {}
) => {
  if (fromCenter) {
    ring = Math.round(size / 2) - ring + 1;
  }
  return ring > count ? 0 : ring;
};

// One entry per square, where the board draws it, with its ring (ringOf),
// and its yaw: the board's turns (turnYaw), so that a square's texture turns
// with it. Its file and rank (from 0), and the board's file and rank axes in
// the square's own frame (its matrix, turned by its yaw): the file axis's
// angle in x-z (from x toward z), and the way the rank axis lies from it, 1
// a quarter turn on from x toward z, −1 back (a flip mirrors them), for
// patternFrame.
export function squares({ size, transform }) {
  const yaw = turnYaw(transform);
  const [[fx, rx], [fz, rz]] = axes(transform);
  // (the axes in the square's frame: the world's turned back by its yaw,
  // as three.js's makeRotationY(yaw) turns it out)
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const fileAngle = Math.atan2(sin * fx + cos * fz, cos * fx - sin * fz);
  const rankWay = fx * rz - fz * rx > 0 ? 1 : -1;
  const list = [];
  for (let rank = 0; rank < size; rank++) {
    for (let file = 0; file < size; file++) {
      const { x: col, y: row } = transformBoardXY(file, rank, size, transform);
      list.push({
        coord: COLUMNS[file] + (rank + 1),
        x: col - (size - 1) / 2,
        z: (size - 1) / 2 - row,
        dark: file % 2 === rank % 2,
        ring: ringOf(file, rank, size),
        yaw,
        file,
        rank,
        fileAngle,
        rankWay,
      });
    }
  }
  return list;
}

// How a square lays its pattern on the board, by its material's laying
// (utils/materials.js: `layout`, `angle`, `rings`, `ringAngle`; null for
// the default, Alternating at 0°), at `file` and `rank` (from 0) of a board
// of `size`: `angle`, the angle its pattern runs at, from the file axis
// toward the rank axis, looking down with a1 at the bottom left (0 along
// the ranks, left to right, as an unturned square's runs; π/2 up the
// files; π/4 "/"), in radians within (−π/2, π/2]; `seamless`, whether its
// pattern runs on unbroken into its neighbours' at that angle
// (patternFrame); and `boardAngle`, the angle its scales are laid on the
// board's axes by (textures.js surfaceAt): its angle where it is one slab
// over the board (the inside laid One Piece), else 0, its scales turned
// with its pattern.
//
// The rings: a square k squares in from the board's edge (k = min(file,
// rank, last − file, last − rank)) is a ring square while k is under the
// rings drawn (min(rings, ⌈size / 2⌉)), but the single centre square of an
// odd board. On a side of its ring it runs `ringAngle` from that side
// (along the bottom and top, on from 0; along the left and right, on from
// 90°); on a corner, 135° on at the bottom left and top right, 45° on at
// the others. Ring squares never alternate; laid One Piece, each side of a
// ring is one strip, its corners each their own cut.
export function squarePattern(laying, file, rank, size) {
  const {
    layout = "alternating",
    angle = 0,
    rings = 0,
    ringAngle = 0,
  } = laying || {};
  const last = size - 1;
  const k = Math.min(file, rank, last - file, last - rank);
  const centre = size % 2 === 1 && file === last / 2 && rank === last / 2;
  let degrees;
  let seamless = layout === "seamless";
  let ring = false;
  if (k < Math.min(rings, Math.ceil(size / 2)) && !centre) {
    ring = true;
    const bottom = rank === k;
    const top = rank === last - k;
    const left = file === k;
    const right = file === last - k;
    if ((bottom || top) && (left || right)) {
      degrees = ((bottom && left) || (top && right) ? 135 : 45) + ringAngle;
      seamless = false;
    } else {
      degrees = (bottom || top ? 0 : 90) + ringAngle;
    }
  } else {
    degrees = angle + (layout === "alternating" && (file + rank) % 2 ? 90 : 0);
  }
  // (within (−90, 90]: as the orientations before drew theirs, "\" −45°)
  degrees = ((degrees % 180) + 180) % 180;
  if (degrees > 90) {
    degrees -= 180;
  }
  const radians = (degrees / 180) * Math.PI;
  return {
    angle: radians,
    seamless,
    boardAngle: seamless && !ring ? radians : 0,
  };
}

// How a square's own frame (squares' entry) is laid onto its pattern for
// the board angle `angle` (squarePattern's): its z mirrored (`mirror`
// −1, where the board is flipped) and then turned by `turn` (in x-z, from
// x toward z, within [−π, π]), so that its pattern is a function of the
// board's files and ranks alone, its x running at `angle`, whichever way
// the board is turned or flipped (textures.js surfaceAt). With `seamless`,
// `place`: where the square's middle lies in that pattern, in squares, in
// the pattern's own axes (its x at `angle`; at 0, x along the ranks from
// the board's middle and z down the files), every square's pattern one with
// its neighbours'; else [0, 0].
export function patternFrame(angle, square, size, seamless = false) {
  const mirror = -square.rankWay;
  const raw =
    mirror === 1 ? square.fileAngle - angle : -(square.fileAngle + angle);
  const turn = Math.atan2(Math.sin(raw), Math.cos(raw));
  const middle = (size - 1) / 2;
  let place = [0, 0];
  if (seamless) {
    // (on the board: x along the ranks, z down the files; then in the
    // pattern's axes, x at `angle` toward the rank axis, up)
    const x = square.file - middle;
    const z = middle - square.rank;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    place = [x * c - z * s, x * s + z * c];
  }
  return { turn, mirror, place };
}

// Where a transform takes the board's file and rank axes, as the columns of
// a 2 × 2 matrix on [x, z] about the centre: [[a, b], [c, d]]
const axes = (transform) => {
  const at = (file, rank) => {
    const { x, y } = transformBoardXY(file, rank, 3, transform);
    return [x - 1, 1 - y];
  };
  const [fx, fz] = at(2, 1);
  const [rx, rz] = at(1, 2);
  return [
    [fx, rx],
    [fz, rz],
  ];
};

// How the board's squares move from transform `from` to `to` (each a
// boardTransform [r, f]): a turn by `angle` (±π/2 or π) about the centre,
// rotate([x, z], a) = [x cos a − z sin a, x sin a + z cos a]; a flip across
// the line through the centre with unit normal `normal`, p' = p − 2 (p · n) n;
// or null when from equals to
export function boardTurn(from, to) {
  if (from[0] === to[0] && from[1] === to[1]) {
    return null;
  }
  // M = To · From⁻¹; From is orthogonal, so its inverse is its transpose
  const [[a, b], [c, d]] = axes(from);
  const [[e, f], [g, h]] = axes(to);
  return turnOf([
    [e * a + f * b, e * c + f * d],
    [g * a + h * b, g * c + h * d],
  ]);
}

// The matrix of a turn as boardTurn gives it: how it moves [x, z]
const matrixOf = (turn) => {
  if (!turn) {
    return [
      [1, 0],
      [0, 1],
    ];
  }
  if (turn.kind === "turn") {
    const cos = Math.cos(turn.angle);
    const sin = Math.sin(turn.angle);
    return [
      [cos, -sin],
      [sin, cos],
    ];
  }
  const [nx, nz] = turn.normal;
  return [
    [1 - 2 * nx * nx, -2 * nx * nz],
    [-2 * nx * nz, 1 - 2 * nz * nz],
  ];
};

// The turn that `first` and then `then` (each boardTurn's, or null) make
// together, as boardTurn gives it, or null where they undo each other
export function composeTurns(first, then) {
  const [[a, b], [c, d]] = matrixOf(first);
  const [[e, f], [g, h]] = matrixOf(then);
  const m = [
    [e * a + f * c, e * b + f * d],
    [g * a + h * c, g * b + h * d],
  ];
  const still =
    Math.abs(m[0][0] - 1) +
      Math.abs(m[0][1]) +
      Math.abs(m[1][0]) +
      Math.abs(m[1][1] - 1) <
    1e-9;
  return still ? null : turnOf(m);
}

// The yaw the board's turns alone give a piece lying on it at `transform`:
// the yaw a flat at transform [0, f] has after riding turns to `transform`.
// A turn rides a piece round by its angle a, a yaw of −a (motion.js
// turnAt), and then leaves it at rest at `to`: so that a flat's or
// capstone's texture, which turns with it, doesn't jump as the turn ends,
// its yaw at rest is this, where it has no other to keep (carryYaws). A
// flip (from [r, 0] to [r, 1]) can't be a yaw: a piece keeps its own
// through one (carryYaws).
export function turnYaw(transform) {
  const [rotate, flip] = normalizeBoardTransform(transform);
  const turn = boardTurn([0, flip], [rotate, flip]);
  return turn ? -turn.angle : 0;
}

// A placement's own turn askew on its stack (pieceTransforms' `askew`)
const askewYaw = (placement) => (placement.askew ? placement.askew.yaw : 0);

// A yaw as the same turn within [−π, π]
const normalYaw = (yaw) => yaw - 2 * Math.PI * Math.round(yaw / (2 * Math.PI));

// The placements (pieceTransforms') with each flat's and capstone's yaw as
// it carries it from `last` (a Map by id of the placements it had last;
// empty for none). A flat's or capstone's pattern turns with it, but its
// shape looks the same a quarter turn round, so its yaw is seen only in its
// pattern: it keeps the yaw it had through anything, a move, a placement
// from the reserve, a flip, being buried or uncovered, but a turn of the
// board it rides (`turn`, boardTurn's, taking a piece on the board from yaw
// a to a − angle, as motion.turnAt rides it). So no pattern spins in flight
// or jumps in a flip. A piece with no yaw to keep (none last, or a wall
// last) keeps pieceTransforms' (turnYaw on the board, 0 in the reserve); a
// wall's is its own (WALL_YAW). A piece set askew (stacking) adds its own
// small turn (`askew.yaw`) to the yaw it keeps: so, less that, every yaw it
// gives is a quarter turn's multiple, as every yaw it starts from is.
export function carryYaws(placements, last, turn = null) {
  const angle = turn && turn.kind === "turn" ? turn.angle : 0;
  return placements.map((piece) => {
    const had = last.get(piece.id);
    if (piece.kind === "wall" || !had || had.kind === "wall") {
      return piece;
    }
    const rides = Boolean(piece.square && had.square);
    // (its turn askew, pieceTransforms' `askew`, is not part of its
    // pattern's yaw: each placement has its own, kept apart)
    const yaw =
      normalYaw((had.yaw || 0) - askewYaw(had) - (rides ? angle : 0)) +
      askewYaw(piece);
    return yaw === piece.yaw ? piece : { ...piece, yaw };
  });
}

// The turn or flip that a 2 × 2 orthogonal matrix on [x, z] is
const turnOf = ([[m00, m01], [m10, m11]]) => {
  if (m00 * m11 - m01 * m10 > 0) {
    const angle = Math.atan2(m10, m00);
    return { kind: "turn", angle: Math.abs(angle) > 3 ? Math.PI : angle };
  }
  // A reflection is I − 2 n nᵀ: its columns less I's are −2 n times n's
  // components, so the longer one points along n
  const columns = [
    [m00 - 1, m10],
    [m01, m11 - 1],
  ];
  const [nx, nz] =
    Math.hypot(...columns[0]) >= Math.hypot(...columns[1])
      ? columns[0]
      : columns[1];
  const length = Math.hypot(nx, nz);
  return { kind: "flip", normal: [nx / length, nz / length] };
};

// The coordinates beside the board: `x` left to right under it, `y` bottom to
// top beside it, as Board.vue's xAxis and yAxis give them
export function axisLabels({ size, transform }) {
  const cols = COLUMNS.substring(0, size).split("");
  const rows = "12345678".substring(0, size).split("");
  const y = transform[0] % 2 ? cols : rows;
  const x = transform[0] % 2 ? rows : cols;
  if (transform[0] === 1 || transform[0] === 2) {
    y.reverse();
  }
  if (
    transform[1]
      ? transform[0] === 0 || transform[0] === 1
      : transform[0] === 2 || transform[0] === 3
  ) {
    x.reverse();
  }
  return { x, y };
}

// Where each coordinate sits on the frame, in squares: `{ text, x, z, align }`.
// A file's letter is centered on its column, and `z` is the middle of its
// ink (labels.js paints it so: the top of a letter with an ascender to its
// baseline, not its line's box; Craig, 2026-12-09). With a gap between the
// board and the panel (the layout's `gap`), the gap's middle, as .x-axis
// has it there; under the board in the vertical layout (no reserve), the
// middle of the band, which is as tall as the numbers' is wide; else the
// middle of a line one em high on the bottom of the band's 1.5 em under the
// board (or the panel), where .x-axis has it. A rank's number is centered
// on its row and starts where the widest of them is in the middle of the
// band, from the frame's outer edge to the squares, in every case (or, with
// no numbers on the frame, at the container's edge, as .y-axis has it).
export function frameLabels(layout, metrics, labels) {
  const { size, unit, bounds, hole, frame } = layout;
  const half = (size - 1) / 2;
  const list = [];
  labels.x.forEach((text, i) => {
    list.push({
      text,
      x: i - half,
      z: layout.gap
        ? size / 2 + layout.gap / 2
        : metrics.vertical && !layout.panel
        ? (hole.z1 + frame.z1) / 2
        : hole.z1 + ((1.5 - 0.5) * metrics.em) / unit,
      align: "center",
    });
  });
  // (the widest number's line box in the middle of the band, from the
  // frame's outer edge to the squares: Craig, 2026-12-10)
  const left =
    metrics.rankWidth > 0
      ? (frame.x0 + hole.x0 - metrics.rankWidth / unit) / 2
      : bounds.x0;
  labels.y.forEach((text, i) => {
    list.push({ text, x: left, z: half - i, align: "left" });
  });
  return list;
}

// How far each board style moves the marks in a square's corners in from
// it, in the marks' ems (Square.vue's rules)
const MARK_SHIFT = { diamonds2: 0.5, grid3: 0.5, grid2: 0.25 };

// The size of the marks in a square's corners, in squares: the 2D board's
// min(0.15em, 15px) on a square `unit` px wide
export const markSize = (unit) => Math.min(0.15, 15 / unit);

// The marks printed in the squares' corners, as the 2D board draws them:
// each `{ coord, kind, text, x, z, color }`, centred on (x, z), in squares.
// `kind` is "row" (a rank's number, at the top left of each square in the
// left column), "col" (a file's letter, at the bottom right of each square
// in the bottom row) or "count" (a stack count, at the bottom right of its
// square). Each is in the middle of a box 1.5 of its ems wide in the
// corner, moved in by the board style. `labels` is axisLabels's, or null for
// none; `corner` is marks.stackCounts's `corner`; `colors` is the text on
// each of the scene's two squares (layout.squares's `dark` false and true),
// or `colorOf` gives each square's (a `squares` entry) text colour.
export function boardMarks({
  size,
  transform,
  unit,
  boardStyle,
  labels,
  corner,
  colors,
  colorOf,
}) {
  const em = markSize(unit);
  const inset = ((MARK_SHIFT[boardStyle] || 0) + 0.75) * em;
  const half = (size - 1) / 2;
  const counts = {};
  (corner || []).forEach(({ coord, text }) => (counts[coord] = text));
  const list = [];
  squares({ size, transform }).forEach((square) => {
    const col = Math.round(square.x + half);
    const row = Math.round(half - square.z);
    const color = colorOf ? colorOf(square) : colors[square.dark ? 1 : 0];
    const mark = (kind, text, sign) =>
      list.push({
        coord: square.coord,
        kind,
        text,
        x: square.x + sign * (0.5 - inset),
        z: square.z + sign * (0.5 - inset),
        color,
      });
    if (labels && col === 0) {
      mark("row", labels.y[row], -1);
    }
    if (labels && row === 0) {
      mark("col", labels.x[col], 1);
    }
    if (counts[square.coord]) {
      mark("count", counts[square.coord], 1);
    }
  });
  return list;
}

// Ported from Piece.vue: which player's column an unplayed piece waits in
// (the opening swap lends each player the other's first flat)
function stackColor(piece, id, config) {
  if (config.openingSwap && piece.type !== "cap") {
    if (id === "1f1" || id === "2f1") {
      return piece.color === 1 ? 2 : 1;
    }
    if (config.openingDoubleBlackStack && id === "2f2") {
      return 1;
    }
  }
  return piece.color;
}

// Ported from Piece.vue: its place in that column
function stackIndex(piece, color, config) {
  if (config.openingDoubleBlackStack && piece.type !== "cap") {
    if (piece.color === 1 && color === 1) return piece.index + 1;
    if (piece.color === 2 && color === 2) return piece.index + 1;
  }
  return piece.index;
}

// Where an unplayed piece waits, as the 2.5D board puts it (Piece.vue's
// unplayedX, unplayedY, unplayedZ): its column and row, as a square's on the
// board, and its base's height. Each player's flats are in piles of the
// board's size, the last to be played on top of the first pile, its
// capstones standing on each other at the far end. Beside the board
// (horizontal) the two players' columns stand side by side, player 1's
// nearer the board, the piles up the panel from beside the board's bottom
// row to beside its top row: a quarter of a square between the panel's edge
// and a column, and between the two. Under it (vertical) the panel is as
// deep as the one beside the board is wide (Board.vue's grid), and the
// reserve is the one beside the board laid over the diagonal through the
// board's near left corner: the two columns lie as two rows across it, as
// far apart and as far from its edges, player 1's by the board and player
// 2's in front of it, both from beside the board's left column (the panel's
// near end, beside it) to their capstones beside its right (its far end);
// `gap` squares further from the board where the panel lies that far below
// it (the layout's `gap`).
function unplayedPlace(piece, id, config, vertical, gap = 0) {
  const size = config.size;
  const dbs = config.openingDoubleBlackStack ? 1 : 0;
  const color = stackColor(piece, id, config);
  const index = stackIndex(piece, color, config);
  const counts = config.pieceCounts[color];
  const slot = counts[piece.type] - index - 1 + dbs;
  // Flats to a pile
  const pile = size;
  // How far along its player's column (or row) the piece's pile is, from 0
  // (its first pile) to 1 (its capstones), and how high the piece sits on it
  let along, y;
  if (piece.isCapstone) {
    along = 1;
    // (no dbs here: a capstone has no empty place under it)
    y = ((counts.cap - piece.index - 1) % pile) * CAP_HEIGHT;
  } else {
    const groups = Math.ceil((counts.flat + dbs) / pile) - (counts.cap ? 0 : 1);
    along = Math.floor(slot / pile) / (groups || 1);
    let level = slot % pile;
    if (dbs && color === 2 && index === 0) {
      // The flat lent to player 2 has two empty places under it (where the
      // double stack would be): it rests on what's below them
      level -= Math.min(level, 2);
    }
    y = level * FLAT_THICKNESS;
  }
  // Beside the board: how far past its last column the piece's own column
  // is, and how far up the panel from beside the board's bottom row
  const across = 1 + (color === 2 ? 0.75 : 0);
  const up = (size - 1) * along;
  if (!vertical) {
    return { col: size - 1 + across, row: up, y };
  }
  // Under it, the same laid over the board's diagonal: as far below the
  // board's bottom row (and the gap), as far along it from its left column
  return { col: up, row: -across - gap, y };
}

// The 2D board's gap between the pieces of a stack up the screen, in squares,
// and how many such gaps higher a selected piece is (Piece.vue's SPACING and
// SELECTED_GAP)
const FLAT_SPACING = 0.07;
const FLAT_SELECTED_GAP = 3;
// How much higher each unplayed piece of a line lies than the last, where
// they lie as in 2D, so that each hides what the 2D board has it hide
const LINE_RISE = 0.03;

// Where the 2D board has an unplayed piece (Piece.vue's unplayedX and
// unplayedY), as unplayedPlace has it: each player's pieces in one line, the
// next to be played last under the rest. Beside the board, up the panel;
// under it, in two rows across the panel (`full`, Vertical Layout Style:
// Full) or in one, each player's from the middle out (Compact).
function unplayedFlatPlace(piece, id, config, { vertical, gap, full }) {
  const size = config.size;
  const dbs = config.openingDoubleBlackStack ? 1 : 0;
  const color = stackColor(piece, id, config);
  const counts = config.pieceCounts[color];
  const n =
    counts.total -
    stackIndex(piece, color, config) -
    1 +
    dbs -
    (piece.isCapstone ? 0 : counts.cap);
  const along = n / (counts.total - 1 + dbs || 1);
  const across = 1 + (color === 2 ? 0.75 : 0);
  const y = Math.max(n, 0) * LINE_RISE;
  if (!vertical) {
    return { col: size - 1 + across, row: (size - 1) * along, y };
  }
  if (full) {
    return { col: (size - 1) * along, row: -across - gap, y };
  }
  const spacing = -0.125;
  const out = (size / 2 - 1 - spacing) * along;
  return {
    col: color === 1 ? size / 2 - 1 - out - spacing : size / 2 + out + spacing,
    row: -1 - gap,
    y,
  };
}

// Where the 2D board has each piece, by id: { x, y, z, scale }, as
// pieceTransforms has them (whose arguments these are), for the scene to
// draw them there as it takes the 2D board over and hands it back
// (setFlatness): a stack's pieces each a little further up the screen, the
// buried ones small beside it, and the unplayed ones in their lines. A piece
// the 2D board leaves out of a tall stack has none.
export function flatPlaces({ full, ...args }) {
  const { pieces, config, vertical, reserveGap = 0 } = args;
  const size = config.size;
  const heights = {};
  Object.values(pieces).forEach(({ square }) => {
    if (square) heights[square] = (heights[square] || 0) + 1;
  });
  const places = new Map();
  pieceTransforms({ ...args, buried: "mini", stacking: 0 }).forEach((at) => {
    const piece = pieces[at.id];
    const selected = piece.isSelected ? FLAT_SELECTED_GAP : 0;
    let { x, y, z } = at;
    if (piece.square) {
      const height = heights[piece.square];
      let up = piece.z + selected;
      if (height > size && piece.z >= height - size) up -= height - size;
      if (piece.isStanding && height > 1) up -= 1;
      if (piece.isImmovable) up -= Math.max(0, height - SHOWN_PAST_SIZE - size);
      z -= up * FLAT_SPACING;
    } else {
      const place = unplayedFlatPlace(piece, at.id, config, {
        vertical,
        gap: vertical ? reserveGap : 0,
        full,
      });
      x = place.col - (size - 1) / 2;
      z = (size - 1) / 2 - place.row - selected * FLAT_SPACING;
      y = place.y + (at.lifted ? SELECTED_LIFT : 0);
    }
    places.set(at.id, { x, y, z, scale: at.scale || 1 });
  });
  return places;
}

// A piece's kind: "flat", "wall" or "cap"
export const pieceKind = (piece) =>
  piece.isCapstone ? "cap" : piece.isStanding ? "wall" : "flat";

// How high the base of a piece on the board sits, in squares
const pieceBase = (piece) => piece.z * FLAT_THICKNESS;

// How high the top face of a piece on the board sits, in squares
export const pieceTop = (piece) =>
  pieceBase(piece) + PIECE_HEIGHT[pieceKind(piece)];

// The pieces buried past the carry limit, with `buried` "mini", are drawn as
// the 2D board draws them (Piece.vue's immovable): each a flat 15% of a square
// wide, scaled down whole, in a pile on the board at the right of its square,
// its middle where the 2D board's lowest one is: across, at 75% to 90% of the
// square; up the square, 25% to 33%
export const MINI_SCALE = 0.15 / FLAT_SIZE;
export const MINI_OFFSET = { x: 0.75 + 0.15 / 2 - 0.5, z: 0.5 - (0.25 + 0.04) };
// As the 2D board, at most this many more than the board's size of a stack
// are drawn: its lowest pieces past that are hidden (Piece.vue's overflow)
const SHOWN_PAST_SIZE = 10;

// Every piece's base, in squares: { id, color, kind, square, x, y, z, yaw },
// `square` its coord on the board or null for an unplayed piece, `yaw` a
// wall's WALL_YAW, a played flat's or capstone's turnYaw (mini ones too),
// and 0 for an unplayed piece: the yaws the scene keeps for a piece it has
// nothing of yet (carryYaws). The pieces
// on the board buried below the top `size` of their stack (Piece.vue's
// immovable) are drawn as `buried` says: "fade", each `faded: true`, as the
// 2.5D board fades them; "mini", each `mini: true` with `scale` MINI_SCALE,
// beside the rest of its stack, which stands on the board, and the lowest of
// a tall stack left out as the 2D board leaves them out; or "full", as any
// other piece. A selected piece, the stack in hand or the reserve's piece
// chosen, rises SELECTED_LIFT from where it would rest, `lifted: true`
// (absent otherwise); the pieces left under it stay where they are. The
// unplayed pieces wait in the panel beside the board, or, `vertical`, under
// it, `reserveGap` squares below it (the layout's `gap`; unplayedPlace).
// With `stacking` (0 to 1), each played piece but a mini one sits askew on
// its stack, as if set down by hand: moved by stacking.jitter(id,
// stacking) and turned by its yaw (added to its turnYaw or its WALL_YAW),
// which it carries as `askew: { dx, dz, yaw }`; but, on a square with a
// mini pile, never so far right as to reach into the pile (its box's right
// side no further right than a flat sitting squarely reaches, where the
// pile begins). Unplayed and mini pieces sit squarely, and nothing is added
// at stacking 0.
export function pieceTransforms({
  pieces,
  config,
  transform,
  showUnplayed,
  buried = "full",
  vertical = false,
  reserveGap = 0,
  stacking = 0,
}) {
  const size = config.size;
  const mini = buried === "mini";
  // A played flat's or capstone's yaw; a wall leans its own way in the
  // room, and turns back through a turn (motion.js wallReturn)
  const yaw = turnYaw(transform);
  // How many pieces each square holds
  const heights = {};
  if (mini) {
    Object.values(pieces).forEach((piece) => {
      if (piece.square) {
        heights[piece.square] = (heights[piece.square] || 0) + 1;
      }
    });
  }
  const list = [];
  Object.keys(pieces).forEach((id) => {
    const piece = pieces[id];
    let col, row, y;
    let small = false;
    if (piece.square) {
      ({ x: col, y: row } = transformBoardXY(
        piece.x,
        piece.y,
        size,
        transform
      ));
      y = pieceBase(piece);
      if (mini) {
        const height = heights[piece.square];
        const under = Math.max(0, height - size);
        const hidden = Math.max(0, height - SHOWN_PAST_SIZE - size);
        if (piece.isImmovable) {
          if (piece.z < hidden) {
            return;
          }
          small = true;
          col += MINI_OFFSET.x;
          // Rows count up the board, toward the far side
          row -= MINI_OFFSET.z;
          y = (piece.z - hidden) * FLAT_THICKNESS * MINI_SCALE;
        } else {
          y = (piece.z - under) * FLAT_THICKNESS;
        }
      }
    } else if (!showUnplayed) {
      return;
    } else {
      ({ col, row, y } = unplayedPlace(
        piece,
        id,
        config,
        vertical,
        vertical ? reserveGap : 0
      ));
    }
    const kind = pieceKind(piece);
    // The pieces in hand are the stack's top ones: never buried
    const lifted = Boolean(piece.isSelected && !small);
    if (lifted) {
      y += SELECTED_LIFT;
    }
    let x = col - (size - 1) / 2;
    let z = (size - 1) / 2 - row;
    let turn = kind === "wall" ? WALL_YAW[piece.color] : piece.square ? yaw : 0;
    let askew = null;
    if (stacking > 0 && piece.square && !small) {
      askew = jitter(id, stacking);
      turn += askew.yaw;
      if (mini && heights[piece.square] > size) {
        // (a flat's box is the same a quarter turn round, and the board
        // turns by quarter turns: so, from its own small turn alone, it
        // comes out exactly alike however the board is turned, and a piece
        // on a flip's mirror line stays exactly where it is)
        const most =
          FLAT_SIZE / 2 - boxHalfX(kind, kind === "flat" ? askew.yaw : turn);
        if (askew.dx > most) {
          // (and no further from its square's middle than any piece: at
          // most a quarter of the turn's 0.07 off, it keeps within the disc)
          const room = Math.sqrt(
            Math.max(0, (stacking * JITTER_OFFSET) ** 2 - most * most)
          );
          const dz = Math.sign(askew.dz) * Math.min(Math.abs(askew.dz), room);
          askew = { ...askew, dx: most, dz };
        }
      }
      x += askew.dx;
      z += askew.dz;
    }
    list.push({
      id,
      color: piece.color,
      kind,
      square: piece.square || null,
      x,
      y,
      z,
      yaw: turn,
      ...(askew ? { askew } : {}),
      ...(buried === "fade" && piece.square && piece.isImmovable
        ? { faded: true }
        : {}),
      ...(small ? { mini: true, scale: MINI_SCALE } : {}),
      ...(lifted ? { lifted: true } : {}),
    });
  });
  return list;
}

// Half the width along x of the box round a piece of this kind lying at
// rest, turned by `yaw` (as motion.js's boxes have it)
const boxHalfX = (kind, yaw) => {
  if (kind === "cap") {
    return CAP_DIAMETER / 2;
  }
  const across = (kind === "wall" ? FLAT_THICKNESS : FLAT_SIZE) / 2;
  return (
    across * Math.abs(Math.cos(yaw)) + (FLAT_SIZE / 2) * Math.abs(Math.sin(yaw))
  );
};

// What can be picked (pick.js), from the placements as they are going
// (pieceTransforms' output), the squares (squares()'s) and the layout:
// { size, squares: [{ coord, x, z }], reserve: [{ id, x, z, top }], one per
// stack of unplayed pieces, `id` its top piece's; panel: the layout's
// panel, or null }. Played pieces are not picked: pick.js picks the board's
// surface under them.
export function pickTargets({ placements, squares: list, layout }) {
  const stacks = {};
  (placements || []).forEach((p) => {
    if (p.square) {
      return;
    }
    const top = p.y + PIECE_HEIGHT[p.kind] * (p.scale || 1);
    // The pieces of one stack share their x and z, worked out alike
    const key = p.x.toFixed(6) + "," + p.z.toFixed(6);
    const stack = stacks[key];
    if (!stack || top > stack.top) {
      stacks[key] = { id: p.id, x: p.x, z: p.z, top };
    }
  });
  return {
    size: layout.size,
    squares: list.map(({ coord, x, z }) => ({ coord, x, z })),
    reserve: Object.values(stacks),
    panel: layout.panel || null,
  };
}

// `targets` (pickTargets's) with the panel and the reserve on it `shift`
// squares further in z: where they are drawn while the gap under the board
// eases (scene.js panelOffset)
export function shiftTargets(targets, shift) {
  if (!targets || !shift || !targets.panel) {
    return targets;
  }
  return {
    ...targets,
    reserve: targets.reserve.map((pile) => ({ ...pile, z: pile.z + shift })),
    panel: {
      ...targets.panel,
      z0: targets.panel.z0 + shift,
      z1: targets.panel.z1 + shift,
    },
  };
}

// How far a contact shade lies above what its piece stands on. On the board
// that is the board style's shapes, which lie INSET_LIFT above the squares.
const CONTACT_LIFT = 0.0005;

// What each kind of piece covers of what it stands on, in squares, before
// its yaw: a wall is a flat stood on edge about z, as scene.js turns it
export const FOOTPRINTS = {
  flat: { width: FLAT_SIZE, depth: FLAT_SIZE, radius: FLAT_RADIUS },
  wall: { width: FLAT_THICKNESS, depth: FLAT_SIZE, radius: FLAT_RADIUS },
  cap: { width: CAP_DIAMETER, depth: CAP_DIAMETER, radius: CAP_DIAMETER / 2 },
};

// A contact shade for each placement (pieceTransforms' output) that rests on
// the board or the table, the bottom piece of each stack, lying on it: { id,
// x, y, z, yaw, width, depth, radius }. A piece resting on another has the
// stack contact (materials.js) instead, and a piece above the board with
// nothing under it has none: a lifted one too. A faded piece has none, and
// the piece on it none either: seen through it, a shade would be a dark slab
// in the stack. A flat or wall part-way through standing up or lying down
// (a `stand` between 0 and 1, motion.js's) covers as much as it is drawn
// standing: from a flat's width to a wall's.
export function contactShades(all) {
  return all
    .filter((p) => !p.faded && p.y <= 0)
    .map(({ id, kind, x, z, yaw, stand, scale = 1 }) => {
      const { depth, radius } = FOOTPRINTS[kind];
      let { width } = FOOTPRINTS[kind];
      if (kind !== "cap" && stand !== undefined) {
        const a = (stand * Math.PI) / 2;
        width = FLAT_SIZE * Math.cos(a) + FLAT_THICKNESS * Math.sin(a);
      }
      return {
        id,
        x,
        y: INSET_LIFT + CONTACT_LIFT,
        z,
        yaw: yaw || 0,
        width: width * scale,
        depth: depth * scale,
        radius: radius * scale,
      };
    });
}

// How far a turning board clears what it passes over, in squares
export const TURN_CLEARANCE = 0.05;

// Whether a placement stands on the board of this size
export const onBoard = (size, { x, z }) =>
  Math.abs(x) < size / 2 && Math.abs(z) < size / 2;

// The radius about a placement's centre that its footprint lies within,
// whatever its yaw
const reach = ({ kind }) =>
  Math.hypot(FOOTPRINTS[kind].width, FOOTPRINTS[kind].depth) / 2;

// The pieces beside a board of this size (pieceTransforms' output), each as
// { x, z, reach, top }
const obstacles = (size, placements) =>
  placements
    .filter((p) => !onBoard(size, p))
    .map((p) => ({
      x: p.x,
      z: p.z,
      reach: reach(p),
      top: p.y + PIECE_HEIGHT[p.kind],
    }));

// How high the squares of a board of this size must be lifted to turn in
// place, in squares: the underside of the body, BODY_THICKNESS below them,
// clear of the frame's lip, and of the tallest piece beside the board (in
// `placements`, pieceTransforms' output) that stands where the board's
// corners sweep, a circle of radius size / √2 about its centre, with
// TURN_CLEARANCE to spare
export function turnLift(size, placements) {
  const radius = size / Math.SQRT2;
  let lift = LIP;
  obstacles(size, placements).forEach(({ x, z, reach, top }) => {
    if (Math.hypot(x, z) - reach < radius) {
      lift = Math.max(lift, top);
    }
  });
  return lift + TURN_CLEARANCE + BODY_THICKNESS;
}

// As turnLift, for the board turned by just `angle` about its centre: a
// function of the angle that gives how high the squares must be to lie
// there. Nothing at a quarter turn, where they lie in their hole again.
export function turnNeed(size, placements) {
  const half = size / 2;
  const list = obstacles(size, placements);
  return (angle) => {
    if (Math.abs(Math.sin(2 * angle)) < 1e-9) {
      return 0;
    }
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    let need = LIP;
    list.forEach(({ x, z, reach, top }) => {
      // The piece's centre in the turned board's frame, and how far it lies
      // from the board's square there
      const u = x * cos + z * sin;
      const v = -x * sin + z * cos;
      const dx = Math.max(Math.abs(u) - half, 0);
      const dz = Math.max(Math.abs(v) - half, 0);
      if (Math.hypot(dx, dz) < reach) {
        need = Math.max(need, top);
      }
    });
    return need + TURN_CLEARANCE + BODY_THICKNESS;
  };
}
