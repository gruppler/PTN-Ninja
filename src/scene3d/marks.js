// What the board marks, from the store's state. Plain: no three.js, no Vue.

// The count shown on the square at `coord`, as a string, or "": ported from
// Piece.vue's stackCount and Square.vue's cornerStackCount, which agree
function countOn(square, coord, game, showAll) {
  if (!showAll && !square.isSelected && game.hoveredSquare !== coord) {
    return "";
  }
  // During a move, the count of pieces still in hand
  const selected = game.selected.squares;
  if (
    square.isSelected &&
    selected.length > 0 &&
    coord === selected[selected.length - 1].static.coord
  ) {
    const moveset = game.selected.moveset;
    if (selected.length === 1) {
      // On the move's first square, what is left to drop
      const picked = moveset[0] || 0;
      const dropped = moveset.slice(1).reduce((sum, n) => sum + n, 0);
      const remaining = picked - dropped;
      return remaining > 0 ? String(remaining) : "";
    }
    // On a later square, what is dropped there
    const dropCount = moveset[selected.length - 1];
    return dropCount > 0 ? String(dropCount) : "";
  }
  const count = square.pieces.length;
  return count > 1 ? String(count) : "";
}

// The stack counts: `ui` and `game` are the store's state.ui and state.game,
// `disabled` is getters["game/disabledOptions"]. Centred counts lie on the
// stack's top piece, `dark` telling whether that piece is dark in the theme;
// corner counts sit in the square's corner. Each list is sorted by coord.
export function stackCounts({ ui, game, disabled }) {
  const centered = [];
  const corner = [];
  if (disabled && disabled.includes("stackCounts")) {
    return { centered, corner };
  }
  const useCenter = Boolean(
    ui.centerStackCounts || (ui.axisLabels && ui.axisLabelsSmall)
  );
  const theme = ui.theme || {};
  const { board } = game;
  Object.keys(board.squares)
    .sort()
    .forEach((coord) => {
      const square = board.squares[coord];
      const pieces = square.pieces;
      if (!pieces.length) {
        return;
      }
      const text = countOn(square, coord, game, ui.stackCounts);
      if (!text) {
        return;
      }
      const pieceId = pieces[pieces.length - 1];
      if (useCenter) {
        const piece = board.pieces[pieceId];
        const special = piece.isCapstone || piece.isStanding;
        centered.push({
          coord,
          pieceId,
          text,
          dark: theme[
            `player${piece.color}${special ? "Special" : "Flat"}Dark`
          ],
        });
      } else {
        corner.push({ coord, text });
      }
    });
  return { centered, corner };
}
