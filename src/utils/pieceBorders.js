// Piece Borders (ui.board3DPieceBorders): how the 3D pieces show the theme's
// piece border. "ring" round each of a piece's broad faces, as the 2D board
// draws it seen face on; "edge" along every edge of the piece; "none". It
// was a switch, and a stored true or false (local storage, a settings
// backup, an embed's URL or its host) is "ring" or "none".
export const PIECE_BORDERS = ["ring", "edge", "none"];

// The choice a stored value means, "ring" if it means none
export const pieceBordersOf = (value) => {
  if (value === true) return "ring";
  if (value === false) return "none";
  return PIECE_BORDERS.includes(value) ? value : "ring";
};
