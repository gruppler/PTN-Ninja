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
  "ui:highlightPieces",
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
  "ui:verticalLayoutStyle",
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

// The board and app options an embed takes
export const EMBED_IDS = [
  "ui:highlightSquares",
  "ui:highlightPieces",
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
  "ui:verticalLayoutAuto",
  "ui:verticalLayoutStyle",
  "ui:board3D",
  "ui:showControls",
  "ui:showPlayButton",
  "ui:playSpeed",
  "ui:showScrubber",
  "ui:notifyGame",
  "ui:notifyNotes",
  "ui:notifyAnalysisNotes",
];

// An embed without navigation has no use for its controls
const lockedByDisableNavigation = {
  disabledWhen: (state) => Boolean(state.ui.disableNavigation),
  disabledHint: "settings.lockedByDisableNavigation",
};
export const EMBED_OVERRIDES = {
  "ui:showControls": lockedByDisableNavigation,
  "ui:showPlayButton": lockedByDisableNavigation,
  "ui:playSpeed": lockedByDisableNavigation,
  "ui:showScrubber": lockedByDisableNavigation,
};

// A row the embed's own switch turns off
const lockedBy = (key, hint) => ({
  disabledWhen: (state) => Boolean(state.ui[key]),
  disabledHint: hint,
});

// The embed's own options, in their groups, in order. Each group is a
// section of its own in the dialog: "embed/<key>", titled
// settings.sections.export.<key>
const hint = (key) => ({ hint: "settings.hints." + key });
const lockedByDisablePTN = lockedBy(
  "disablePTN",
  "settings.lockedByDisablePTN"
);
export const EMBED_GROUPS = [
  {
    key: "embed",
    entries: [
      localEntry("export:state", {
        label: "Start from Current Position",
        ...hint("startFromCurrentPosition"),
      }),
      // For a host that relies on hearing its own commands back
      localEntry("ui:echoHostCommands", {
        label: "Echo Host Commands",
        ...hint("echoHostCommands"),
      }),
    ],
  },
  {
    key: "interaction",
    entries: [
      localEntry("ui:disableBoard", {
        label: "Disable Board",
        ...hint("disableBoard"),
      }),
      localEntry("ui:disableStoneCycling", {
        label: "Disable Piece Cycling",
        ...hint("disableStoneCycling"),
        ...lockedBy("disableBoard", "settings.lockedByDisableBoard"),
      }),
      localEntry("ui:disableNavigation", {
        label: "Disable Navigation",
        ...hint("disableNavigation"),
      }),
      localEntry("ui:disableUndo", {
        label: "Disable Undo",
        ...hint("disableUndo"),
        ...lockedByDisableNavigation,
      }),
    ],
  },
  {
    key: "notesAndPTN",
    entries: [
      localEntry("ui:disableText", {
        label: "Disable Notes",
        ...hint("disableNotes"),
      }),
      localEntry("ui:showText", {
        label: "Show Notes",
        ...lockedBy("disableText", "settings.lockedByDisableNotes"),
      }),
      localEntry("ui:disablePTN", {
        label: "Disable PTN",
        ...hint("disablePTN"),
      }),
      localEntry("ui:showPTN", { label: "Show PTN", ...lockedByDisablePTN }),
      localEntry("ui:showMove", {
        label: "Current Move",
        ...hint("currentMove"),
        ...lockedByDisablePTN,
      }),
      localEntry("ui:showAllBranches", {
        label: "Show All Branches",
        ...lockedByDisablePTN,
      }),
      localEntry("ui:disablePTNTools", {
        label: "Disable PTN Tools",
        ...hint("disablePTNTools"),
        ...lockedByDisablePTN,
      }),
    ],
  },
  {
    key: "buttons",
    entries: [
      localEntry("ui:showBoardPrefsBtn", {
        label: "Board Preferences Button",
        ...hint("boardPrefsBtn"),
      }),
      localEntry("ui:showBoard3DBtn", {
        label: "3D Board Button",
        ...hint("board3DBtn"),
      }),
      localEntry("ui:showBoardTransformBtn", {
        label: "Board Transform Button",
        ...hint("boardTransformBtn"),
      }),
      localEntry("ui:showToolbarAnalysisBtn", {
        label: "Suggestion Bar Button",
        ...hint("suggestionBarBtn"),
      }),
    ],
  },
];

// The embed's own options, in order
export const EMBED_ENTRIES = EMBED_GROUPS.flatMap(({ entries }) => entries);
