// What a click or hover on the board does, the same whichever board takes it:
// the 2D board's squares and stones (Square.vue, Piece.vue) and the 3D
// board's picking (Board.vue). `vm` is any component: these read vm.$store,
// and, in TPS editing, vm.$game.

const squareOf = (vm, coord) => vm.$store.state.game.board.squares[coord];

const isEditingTPS = (vm) => vm.$store.state.game.editingTPS !== undefined;

// Whether a click on the square at `coord` would do anything
export function squareIsValid(vm, coord) {
  return (
    !vm.$store.state.ui.disableBoard &&
    (isEditingTPS(vm) ||
      vm.$store.getters["ui/isValidSquare"](squareOf(vm, coord)))
  );
}

// A click on the square at `coord`; `alt` for the right button
export function selectSquare(vm, coord, alt = false) {
  const { state } = vm.$store;
  // A drawing mode takes the board's clicks
  if (vm.$store.getters["game/isAnnotating"]) {
    return;
  }
  if (!squareIsValid(vm, coord)) {
    return;
  }
  const square = squareOf(vm, coord);
  const piece = square.piece ? state.game.board.pieces[square.piece] : null;
  const editing = isEditingTPS(vm);
  if (alt && editing && piece) {
    vm.$store.dispatch("ui/SET_UI", [
      "selectedPiece",
      { color: piece.color, type: piece.typeCode },
    ]);
  }
  vm.$store.dispatch("game/SELECT_SQUARE", {
    square,
    alt,
    selectedPiece: state.ui.selectedPiece,
  });
  if (editing) {
    vm.$store.dispatch(
      "game/EDIT_TPS",
      vm.$game.board.getTPS(
        state.ui.selectedPiece.color,
        state.ui.firstMoveNumber
      )
    );
  }
}

// The pointer over the square at `coord`, or over none (null). Returns
// whether a click there would do anything.
export function hoverSquare(vm, coord) {
  const valid = coord ? squareIsValid(vm, coord) : false;
  vm.$store.dispatch("game/HOVER_SQUARE", coord);
  return valid;
}

// Whether the unplayed piece `id` can be taken up
export function pieceIsSelectable(vm, id) {
  const { state } = vm.$store;
  const piece = state.game.board.pieces[id];
  return Boolean(
    piece &&
      !piece.square &&
      !state.ui.disableBoard &&
      (state.game.editingTPS !== undefined ||
        piece.color ===
          state.game.position[
            piece.index || piece.isCapstone ? "turn" : "color"
          ])
  );
}

// A click on the unplayed piece `id`; `alt` for the right button
export function selectReservePiece(vm, id, alt = false) {
  const piece = vm.$store.state.game.board.pieces[id];
  if (isEditingTPS(vm)) {
    let type = piece.typeCode;
    if (alt && !piece.isCapstone) {
      type = "S";
    }
    vm.$store.dispatch("ui/SET_UI", [
      "selectedPiece",
      { color: piece.color, type },
    ]);
  } else {
    vm.$store.dispatch("game/SELECT_PIECE", {
      type: piece.type,
      alt: alt || piece.isSelected,
    });
  }
}
