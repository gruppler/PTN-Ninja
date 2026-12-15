/**
 * The round buttons over the board (BoardToggles), which the board makes room
 * for: which of them are shown, and how much room a line of them takes.
 */

import { byId, entryState } from "../../settings/registry";

// A round button's width and height, by its size
const BUTTON = { md: 42, sm: 30 };
// The space q-gutter-sm leaves between them, and around the line of them
const GUTTER = 8;

/** The 3D button's state, as the Board View row's would be */
export const board3DState = (rootState, disabledOptions) =>
  entryState(rootState, disabledOptions, byId("ui:board3D"));

/**
 * The buttons shown, in order. `fullscreen` is whether the browser offers
 * full screen here, as FullscreenToggle asks.
 */
export const shownBoardToggles = (rootState, disabledOptions, fullscreen) => {
  const ui = rootState.ui;
  const embed = ui.embed;
  const shown = [];
  if (fullscreen) {
    shown.push("fullscreen");
  }
  if (!embed || ui.showBoardPrefsBtn) {
    shown.push("prefs");
  }
  if (
    (!embed || ui.showBoard3DBtn) &&
    !board3DState(rootState, disabledOptions).hidden
  ) {
    shown.push("3d");
  }
  if (!embed || ui.showBoardTransformBtn) {
    shown.push("transform");
  }
  if (!embed) {
    shown.push("highlighter", "arrows");
  }
  return shown;
};

/** Whether the browser offers full screen, as FullscreenToggle asks */
export const fullscreenCapable = ($q) =>
  Boolean($q.fullscreen.isCapable && document.fullscreenEnabled);

/** A button's width or height */
export const boardToggleSize = (small) => (small ? BUTTON.sm : BUTTON.md);

/** The length of a line of `count` buttons, with the gutter around it */
export const boardTogglesLength = (count, small) =>
  count * (boardToggleSize(small) + GUTTER) + GUTTER;
