import { computePlyEvalSuffix } from "./evalDisplaySource";

// What Ply.vue draws round a move's text: its chip's padding, border and
// right margin, and the branch button
const CHIP = "0.8em + 6px";
const BRANCH_BUTTON = "22.2px";
// The button's width in characters, to tell which move is widest
const BRANCH_BUTTON_CHARS = 2;
// The longest mark an engine gives a move ("??")
const ENGINE_MARK = 2;

const length = (value) => (value ? String(value).length : 0);

/**
 * The width of the widest of player 1's moves, as CSS, for the column they
 * share in the PTN panel. Worked out from the text, which is monospaced, as
 * only the rows in view are drawn. `getSuffix` gives a move's marks as shown,
 * an engine's included.
 */
export function ply1ColumnWidth(
  plies,
  { inlineBranches, doubleBlackStack, getSuffix } = {}
) {
  const moves = [];
  let widest = 0;
  plies.forEach((ply) => {
    if (!ply || ply.isNop || ply.player !== 1) {
      return;
    }
    const isFirst = ply.linenum && ply.linenum.number === 1;
    const chars =
      length(ply.minPieceCount || (doubleBlackStack && isFirst ? "2" : "")) +
      length(ply.specialPiece) +
      length(ply.column + ply.row) +
      length(ply.direction) +
      length(ply.minDistribution) +
      length(ply.wallSmash);
    const hasButton = Boolean(
      ply.branches &&
        ply.branches.length > 1 &&
        (!inlineBranches || ply.branches[0] === ply.id)
    );
    const own = length(computePlyEvalSuffix(ply));
    const size = chars + own + (hasButton ? BRANCH_BUTTON_CHARS : 0);
    widest = Math.max(widest, size);
    moves.push({ ply, chars, own, hasButton, size });
  });
  if (!moves.length) {
    return null;
  }

  // An engine's marks take looking up, so only for the moves they could make
  // the widest
  let column = null;
  moves
    .filter(({ size }) => size + ENGINE_MARK >= widest)
    .forEach(({ ply, chars, own, hasButton }) => {
      const text = chars + (getSuffix ? length(getSuffix(ply)) : own);
      const size = text + (hasButton ? BRANCH_BUTTON_CHARS : 0);
      if (!column || size > column.size) {
        column = { size, text, hasButton };
      }
    });
  const button = column.hasButton ? ` + ${BRANCH_BUTTON}` : "";
  return `calc(${column.text}ch + ${CHIP}${button})`;
}
