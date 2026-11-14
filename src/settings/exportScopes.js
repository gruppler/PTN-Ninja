/**
 * The settings rows of the image, GIF and embed dialogs: which registry
 * entries each offers, the rules that differ from the live board's, and the
 * rows of their own. The `export` store of a scope is the dialog's config,
 * `ui` its board options (the config itself, or the embed's config.ui).
 */

import { localEntry } from "./scope";

// The board options an image or a GIF draws
export const IMAGE_IDS = [
  "ui:highlightSquares",
  "ui:flatWinHighlights",
  "ui:showRoads",
  "ui:stackCounts",
  "ui:centerStackCounts",
  "ui:turnIndicator",
  "ui:flatCounts",
  "ui:moveNumber",
  "ui:evalText",
  "ui:unplayedPieces",
  "ui:axisLabels",
  "ui:axisLabelsSmall",
  "ui:verticalLayout",
  "ui:showAnalysisBoard",
  "ui:boardEvalBar",
];

// The image renderer draws the move number and evaluation text in the
// header beside the unplayed pieces, which needs both, and the evaluation
// bar beside the unplayed pieces, whether the live board's bars are shown
// or not
const requiresHeader = {
  disabledWhen: (state) => !state.ui.turnIndicator || !state.ui.unplayedPieces,
  disabledHint: (state) =>
    state.ui.turnIndicator
      ? "settings.requiresUnplayedPieces"
      : "settings.requiresTurnIndicator",
};
export const IMAGE_OVERRIDES = {
  "ui:moveNumber": requiresHeader,
  "ui:evalText": { ...requiresHeader, dependsOn: undefined },
  "ui:boardEvalBar": {
    dependsOn: undefined,
    disabledWhen: (state) => !state.ui.unplayedPieces,
    disabledHint: "settings.requiresUnplayedPieces",
  },
};

export const playerNames = localEntry("export:includeNames", {
  label: "Player Names",
  dependsOn: "ui:turnIndicator",
});
