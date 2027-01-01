/**
 * The widths of the left and right drawers (Main.vue), which a person can
 * drag, and the window's width at which they stop being beside the board and
 * lie over it instead.
 */

const MIN_WIDTH = 280;
// A window no wider than this is a phone's: a drawer always lies over the
// board, at its automatic width (Quasar's `sm`)
const PHONE_WIDTH = 600;
// The room the board is left beside one drawer, and between two
const ROOM_BESIDE_ONE = 300;
const ROOM_BETWEEN_TWO = 425;

const clamp = (width, most) =>
  Math.round(Math.min(Math.max(width, Math.min(MIN_WIDTH, most)), most));

const aThird = (windowWidth) => Math.floor(windowWidth / 3);

/** A chosen width, kept to what suits a window of `windowWidth` */
export const fitDrawerWidth = (width, windowWidth) =>
  clamp(width, aThird(windowWidth));

/** The width a drawer has: the one chosen, if any, or the automatic one */
export const drawerWidth = (chosen, automatic, windowWidth) =>
  chosen === null || windowWidth <= PHONE_WIDTH
    ? automatic
    : fitDrawerWidth(chosen, windowWidth);

/**
 * The widest window in which a drawer lies over the board. `other` is the
 * other drawer's width, or null if it is closed.
 */
export const drawerBreakpoint = (width, other) =>
  other === null
    ? Math.max(PHONE_WIDTH, width + ROOM_BESIDE_ONE)
    : width + other + ROOM_BETWEEN_TWO;

/**
 * A width as it is dragged, in a window where the drawer is beside the board.
 * Between two drawers it also stops short of where they would lie over the
 * board, which would take the edge from under the pointer. (One drawer alone
 * is a third of the window before then.)
 */
export const fitDraggedWidth = (width, windowWidth, other) =>
  clamp(
    width,
    other === null
      ? aThird(windowWidth)
      : Math.min(
          aThird(windowWidth),
          windowWidth - drawerBreakpoint(0, other) - 1
        )
  );
