// The bands of the 3D board's frame that hold the large coordinates, and the
// gap between the board and the reserve under it that goes with them: plain
// arithmetic on the 2D board's measurements (scene3d/layout.js measure's).
// The scene's layout uses it, and so does the 2D board laid out as the 3D
// one (Vertical Layout Style: Full; Board.vue's ownGapFrame), which must
// find the same gap without the scene's modules. It pulls in nothing but
// the frame's two measures.
import { FRAME_GAP_PX, FRAME_MARGIN } from "../scene3d/dimensions";

// How far past the container the frame reaches, in squares of `unit` px:
// FRAME_MARGIN of a square, or what the space leaves round the container
// less FRAME_GAP_PX, if that is less
export const frameMargin = (metrics, unit) => {
  const w = metrics.width;
  const h = metrics.height;
  // The smallest distance from the container's box to an edge of the space
  const gap = Math.min(
    metrics.origin.x - w / 2,
    metrics.space.width - (metrics.origin.x + w / 2),
    metrics.origin.y - h / 2,
    metrics.space.height - (metrics.origin.y + h / 2)
  );
  return Math.max(0, Math.min(FRAME_MARGIN * unit, gap - FRAME_GAP_PX)) / unit;
};

// With the coordinates on the frame (frameLabels), the bands that hold
// them have as much frame outside each label's line box as between it
// and the squares (or the panel under them): the rank numbers', left
// in their band, across it; the file letters', one em high on the
// band's bottom, down it. Only ever trimmed: never more than the margin
// outside the container, as every other edge has, and no band narrower
// than one with no labels (the margin past what it holds). The labels
// keep their place.
export const even = (margin, band, inside) =>
  Math.max(Math.min(inside, margin), margin - band);

// How far past the container the frame reaches beside the rank numbers, in
// squares: their band is the container's column for them, `left` squares
// wide, and this
export const rankMargin = (metrics, unit, margin, left) =>
  even(margin, left, left - metrics.rankWidth / unit);

// `metrics` (measure's) with the gap between the board and the reserve
// under it as tall as the rank numbers' band on the frame is wide (Craig,
// 2026-12-07: "Grow letters' gap"). The band is the 2D board's column for
// the numbers and the frame past it (rankMargin); the gap, the 2D board's
// and `reserveExtra` px more, which Board.vue gives the board under the
// canvas (--reserve-gap-frame), so that it and the scene agree. The frame
// past the column depends on the room the taller board leaves under it, so
// the two are found together: the extra that, with the 2D board's gap,
// is the column and the frame's reach beside the numbers once the board
// has it (none where the 2D board's gap is the taller already). The
// board's top stays where it is,
// and what lies under the gap moves down. Measured with that extra
// already (to a fiftieth of a px), `metrics` itself. Given an `extra`, with
// that one instead: the 2D board's own, where the scene lies as it does.
export function settled(metrics, { size, extra: given = null }) {
  const { cols } = metrics;
  if (!cols[1] || !(metrics.reserveGap > 0) || !(metrics.rankWidth > 0)) {
    return metrics;
  }
  const unit = cols[1] / size;
  const left = cols[0] / unit;
  const applied = metrics.reserveExtra || 0;
  // The gap's row eases to its height (Board.vue's --reserve-gap-row): the
  // board as it will be with `extra`, its row there
  const rest = metrics.height - metrics.gapRow;
  const top = metrics.origin.y - metrics.height / 2;
  // (the 2D board's own gap, and how much taller it is than the numbers'
  // column is wide: half an em, which the band's reach past the column
  // has first to make up)
  const own = metrics.reserveGap - applied;
  const ahead = own - left * unit;
  const reach = (extra) => {
    const height = rest + own + extra;
    const y = metrics.centred
      ? metrics.space.height / 2 + extra / 2
      : top + height / 2;
    const then = { ...metrics, height, origin: { ...metrics.origin, y } };
    return rankMargin(then, unit, frameMargin(then, unit), left) * unit - ahead;
  };
  // (the reach only shrinks as the extra grows)
  let low = 0;
  let high = Math.max(0, reach(0));
  for (let i = 0; i < 40; i++) {
    const middle = (low + high) / 2;
    if (reach(middle) > middle) {
      low = middle;
    } else {
      high = middle;
    }
  }
  const extra = given === null ? Math.round(50 * (low + high)) / 100 : given;
  const by = extra - applied;
  if (Math.abs(by) < 0.02) {
    return metrics;
  }
  const { reserveExtra, ...rest0 } = metrics;
  return {
    ...rest0,
    height: metrics.height + by,
    origin: { ...metrics.origin, y: metrics.origin.y + by / 2 },
    reserveGap: metrics.reserveGap + by,
    ...(extra > 0 ? { reserveExtra: extra } : {}),
  };
}

// How much taller than the 2D board's own the gap between the board and
// the reserve under it is on the 3D board, in px (settled's reserveExtra),
// worked out for a board not yet laid out so, from what its container is
// going to be: `space` the board's space, `width` the container's and
// `height` its height with the 2D board's own gap, `top` its top edge's
// distance from the space's (null for one centred in it), `board` the
// squares' width and `column` the rank numbers' column's, `gap` the 2D
// board's own, and `rank` the widest rank number's line, all in px
export function gapExtra({
  space,
  width,
  height,
  top,
  board,
  column,
  gap,
  rank,
  size,
}) {
  const centred = top === null;
  const metrics = settled(
    {
      space,
      width,
      height,
      origin: {
        x: space.width / 2,
        y:
          (centred ? Math.max(0, (space.height - height) / 2) : top) +
          height / 2,
      },
      cols: [column, board, 0],
      reserveGap: gap,
      gapRow: gap,
      centred,
      rankWidth: rank,
    },
    { size }
  );
  return metrics.reserveExtra || 0;
}
