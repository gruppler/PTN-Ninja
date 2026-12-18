// The board is shown in one of three views: flat (2D), tilted with CSS
// (2.5D), or as a WebGL scene (3D). It's stored as two flags. board3D, which
// older settings and embeds already carry, is on for either
// tilted view, and means the 3D scene when board25D is off. board25D
// remembers which tilted view was chosen, so turning board3D off and on again
// returns to it.

export const BOARD_VIEWS = ["2d", "2.5d", "3d"];

// Options for a select, labeled with i18n keys
export const BOARD_VIEW_OPTIONS = [
  { label: "2D", value: "2d" },
  { label: "2.5D", value: "2.5d" },
  { label: "3D", value: "3d" },
];

export const getBoardView = ({ board3D, board25D }) =>
  board3D ? (board25D ? "2.5d" : "3d") : "2d";

// 2D leaves board25D as it is. board25D comes first so that setting the flags
// in this order never passes through the other tilted view.
export const boardViewFlags = (view) =>
  view === "2.5d"
    ? { board25D: true, board3D: true }
    : view === "3d"
    ? { board25D: false, board3D: true }
    : { board3D: false };
