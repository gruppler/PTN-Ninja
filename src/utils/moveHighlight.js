// The last move is shown on the board by its squares or by its pieces, or not
// at all. It's stored as two flags, highlightSquares and highlightPieces,
// which older settings, embeds and image configs already carry; outlining the
// pieces takes the place of highlighting the squares.

export const MOVE_HIGHLIGHTS = ["squares", "pieces", "none"];

// Options for a select, labeled with i18n keys
export const MOVE_HIGHLIGHT_OPTIONS = [
  { label: "Squares", value: "squares" },
  { label: "Pieces", value: "pieces" },
  { label: "None", value: "none" },
];

export const getMoveHighlight = ({ highlightPieces, highlightSquares }) =>
  highlightPieces ? "pieces" : highlightSquares ? "squares" : "none";

export const moveHighlightFlags = (value) => ({
  highlightPieces: value === "pieces",
  highlightSquares: value === "squares",
});

// Whether a piece on the board belongs to the last move shown, by
// game/plyPieceCounts' `counts` (how many of the top pieces of each square
// do): one of that many on top of its stack, `height` pieces high. These are
// the pieces outlined with Highlight Last Move set to Pieces, on every board.
export const isPlyPiece = (piece, height, counts) => {
  const count = (piece.square && counts[piece.square]) || 0;
  return count > 0 && piece.z >= height - count;
};

// Whether a piece still in its reserve is one the current ply is about to
// take, by game/plyReservePieces' `next` (null for none): the next of its
// color and type in line. These are outlined with the ones on the board.
export const isPlyReservePiece = (piece, next) =>
  Boolean(
    next &&
      !piece.square &&
      piece.color === next.color &&
      piece.type === next.type &&
      next.indices.includes(piece.index)
  );

// The ids of the board's pieces (the store's game.board) that belong to the
// last move shown, as isPlyPiece has it, and with `next`
// (game/plyReservePieces', or null) those in a reserve the current ply is
// about to take, as isPlyReservePiece has it; sorted
export const plyPieceIds = (board, counts, next = null) =>
  Object.keys(board.pieces)
    .filter((id) => {
      const piece = board.pieces[id];
      if (!piece.square) {
        return isPlyReservePiece(piece, next);
      }
      const square = board.squares[piece.square];
      return square && isPlyPiece(piece, square.pieces.length, counts);
    })
    .sort();
