/**
 * The widths of the left and right drawers (Main.vue), which a person can
 * drag, and the window's width at which they stop being beside the board and
 * lie over it instead.
 */

const MIN_WIDTH = 280;
// A window no wider than this is a phone's, and a drawer always lies over
// the board (Quasar's `sm`)
const PHONE_WIDTH = 600;
// The room the board is left beside one drawer, and between two
const ROOM_BESIDE_ONE = 300;
const ROOM_BETWEEN_TWO = 425;

const clamp = (width, most) =>
  Math.round(Math.min(Math.max(width, MIN_WIDTH), most));

// The most of the window a resized drawer takes
const aThird = (windowWidth) => Math.floor(windowWidth / 3);

/**
 * Whether the drawers can be resized in a window of `windowWidth`. In a
 * narrower one the limits would leave nothing to choose, and the drawers
 * have their automatic width.
 */
export const canResizeDrawers = (windowWidth) =>
  aThird(windowWidth) >= MIN_WIDTH;

/** A chosen width, kept to what suits a window of `windowWidth` */
export const fitDrawerWidth = (width, windowWidth) =>
  clamp(width, aThird(windowWidth));

/** The width a drawer has: the one chosen, if any, or the automatic one */
export const drawerWidth = (chosen, automatic, windowWidth) =>
  chosen === null || !canResizeDrawers(windowWidth)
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

/**
 * The width to save for a drawer beside the board to go back to its automatic
 * one: null, or where that would have the drawers lie over the board, the
 * nearest to it that doesn't.
 */
export const resetWidth = (automatic, windowWidth, other) =>
  windowWidth > drawerBreakpoint(automatic, other)
    ? null
    : fitDraggedWidth(automatic, windowWidth, other);

/**
 * Whether an event of `side`'s edge belongs to the drag in progress (`dragged`,
 * null if none), or begins one. With two fingers both edges can be dragged at
 * once: the second is ignored, to its end.
 */
export const followsDrag = (dragged, side, isFirst) =>
  dragged === null ? isFirst : dragged.side === side;
