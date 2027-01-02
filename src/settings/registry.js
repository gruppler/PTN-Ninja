/**
 * The settings registry: one entry per setting that the Settings UI shows.
 *
 * Entries are plain data. The registry never imports Vue or the store; the UI
 * reads values with `getValue` and writes them with `setValue`, which goes
 * through the same Vuex actions every other writer uses.
 *
 * Entry = {
 *   id            "<store>:<key>", the same IDs the settings sync uses
 *   store, key    where the value lives: state[store][key]
 *   label         i18n key
 *   hint?         i18n key
 *   keywords?     extra search terms
 *   category, section
 *   control       "toggle" | "select" | "slider" | "number" | "theme" | "component"
 *   options?      [{ label (i18n key), value, icon? }] for "select", shown
 *                 as a row of buttons when there are three or fewer
 *   dropdown?     true keeps a select a menu however few its options, for
 *                 labels too long to share a line
 *   min?, max?, step?
 *   unit?         i18n key shown after a slider's value
 *   format?       (value) => the text a slider shows for its value, in
 *                 place of the value and its unit
 *   per?          what a slider's value is divided by to be shown
 *   component?    name of the component rendered for "component"
 *   dependsOn?    id of the parent, which must come before it in SETTINGS
 *   disabledWhen? (rootState) => boolean, disabled while true
 *   forcedValue?  the value shown while disabledWhen is true
 *   disabledHint? i18n key explaining why it is disabled, or
 *                 (rootState) => that key, where the reason varies
 *   unsupported?  () => boolean: this device can't do it, so its row is
 *                 hidden (its value is kept, and backed up, all the same)
 *   warningWhen?  (rootState) => boolean: the row works, but what it sets
 *                 isn't seen now; while true its warningHint shows under it
 *                 as a warning
 *   warningHint?  i18n key of that warning, or (rootState) => that key
 *   optionLabel?  (value, rootState) => [i18n key, params] for an option
 *                 whose label depends on the state, or null for its own
 *   hotkey?       key of HOTKEYS.UI
 *   get?, set?    (rootState) => value and (dispatch, value), for a row
 *                 that stands for several settings rather than one key
 *   sync          "always" | "layout" | "board3D" | "input" | "engines" | "never"
 * }
 *
 * A child follows its parent in SETTINGS, with only the parent's other
 * children (and their children) between them.
 */

import {
  SPOTLIGHT_MAX,
  SPOTLIGHT_MIN,
  SPOTLIGHT_STEP,
} from "../utils/lighting";
import { HOTKEYS } from "../keymap";
import { formatSpeed } from "../utils/animationSpeed";
import {
  BOARD_VIEW_OPTIONS,
  boardViewFlags,
  getBoardView,
} from "../utils/boardView";

export { HOTKEYS };

// Shows the Account and Sync category. On here, where there are accounts to
// sign in to; dev keeps it off until they ship.
const ACCOUNTS = true;

export const CATEGORIES = [
  {
    id: "board",
    label: "settings.categories.board",
    icon: "board",
    sections: [
      { id: "theme", label: "settings.sections.board.theme" },
      { id: "onBoard", label: "settings.sections.board.onBoard" },
      { id: "aroundBoard", label: "settings.sections.board.aroundBoard" },
      { id: "view", label: "settings.sections.board.view" },
      { id: "scene3d", label: "settings.sections.board.scene3d" },
      { id: "sound", label: "settings.sections.board.sound" },
    ],
  },
  {
    id: "analysis",
    label: "settings.categories.analysis",
    icon: "analysis",
    sections: [
      { id: "onBoard", label: "settings.sections.analysis.onBoard" },
      { id: "suggestions", label: "settings.sections.analysis.suggestions" },
      { id: "annotations", label: "settings.sections.analysis.annotations" },
      { id: "saving", label: "settings.sections.analysis.saving" },
      {
        id: "openingDatabase",
        label: "settings.sections.analysis.openingDatabase",
      },
      { id: "engines", label: "settings.sections.analysis.engines" },
    ],
  },
  {
    id: "navigation",
    label: "settings.categories.navigation",
    icon: "navigation",
    sections: [
      { id: "controls", label: "settings.sections.navigation.controls" },
      { id: "scrolling", label: "settings.sections.navigation.scrolling" },
      { id: "loading", label: "settings.sections.navigation.loading" },
    ],
  },
  {
    id: "notifications",
    label: "settings.categories.notifications",
    icon: "notifications",
    sections: [
      {
        id: "notifications",
        label: "settings.sections.notifications.notifications",
      },
    ],
  },
  {
    id: "general",
    label: "settings.categories.general",
    icon: "ui_preferences",
    sections: [{ id: "general", label: "settings.sections.general.general" }],
  },
  ...(ACCOUNTS
    ? [
        {
          id: "account",
          label: "settings.categories.account",
          icon: "account",
          sections: [
            { id: "account", label: "settings.sections.account.account" },
          ],
        },
      ]
    : []),
];

// Entry builders. `id` is "<store>:<key>"; the rest is the entry's own fields.
const entry = (id, fields) => {
  const [store, key] = id.split(":");
  return { id, store, key, ...fields };
};
const ui = (key, fields) =>
  entry("ui:" + key, { control: "toggle", ...fields });
const analysis = (key, fields) =>
  entry("analysis:" + key, { control: "toggle", ...fields });

// The Quality tiers' labels, by tier
const QUALITY_LABELS = { low: "Low", medium: "Medium", high: "High" };

const EVAL_TYPES = ["advantage", "cp", "wdl"].map((value) => ({
  label: "analysis.evalTypes." + value,
  value,
}));

export const SETTINGS = [
  // Board / Theme
  ui("themeID", {
    label: "Theme",
    control: "theme",
    category: "board",
    section: "theme",
    sync: "always",
  }),

  // Board / On the board
  ui("highlightSquares", {
    label: "Highlight Squares",
    keywords: ["last move"],
    category: "board",
    section: "onBoard",
    sync: "always",
  }),
  ui("highlightPieces", {
    label: "Highlight Pieces",
    keywords: ["last move", "outline"],
    category: "board",
    section: "onBoard",
    sync: "always",
  }),
  ui("flatWinHighlights", {
    label: "Flat Win Highlights",
    category: "board",
    section: "onBoard",
    sync: "always",
  }),
  ui("showRoads", {
    label: "Road Connections",
    category: "board",
    section: "onBoard",
    hotkey: "showRoads",
    sync: "always",
  }),
  ui("stackCounts", {
    label: "Stack Counts",
    category: "board",
    section: "onBoard",
    hotkey: "stackCounts",
    sync: "always",
  }),
  ui("centerStackCounts", {
    label: "Center Stack Counts",
    category: "board",
    section: "onBoard",
    disabledWhen: (rootState) =>
      Boolean(rootState.ui.axisLabels && rootState.ui.axisLabelsSmall),
    forcedValue: true,
    disabledHint: "settings.lockedBySmallAxisLabels",
    sync: "always",
  }),

  // Board / Around the board
  ui("turnIndicator", {
    label: "Turn Indicator",
    category: "board",
    section: "aroundBoard",
    sync: "always",
  }),
  ui("flatCounts", {
    label: "Flat Counts",
    category: "board",
    section: "aroundBoard",
    dependsOn: "ui:turnIndicator",
    sync: "always",
  }),
  ui("moveNumber", {
    label: "Move Number",
    category: "board",
    section: "aroundBoard",
    sync: "always",
  }),
  ui("evalText", {
    label: "Evaluation Text",
    keywords: ["evaluation", "analysis"],
    category: "board",
    section: "aroundBoard",
    dependsOn: "ui:moveNumber",
    sync: "always",
  }),
  ui("unplayedPieces", {
    label: "Unplayed Pieces",
    category: "board",
    section: "aroundBoard",
    sync: "always",
  }),
  ui("axisLabels", {
    label: "Axis Labels",
    keywords: ["coordinates"],
    category: "board",
    section: "aroundBoard",
    hotkey: "axisLabels",
    sync: "always",
  }),
  ui("axisLabelsSmall", {
    label: "Axis Labels Small",
    category: "board",
    section: "aroundBoard",
    dependsOn: "ui:axisLabels",
    hotkey: "axisLabelsSmall",
    sync: "always",
  }),

  // Board / View
  ui("animateBoard", {
    label: "Animate Board",
    category: "board",
    section: "view",
    sync: "always",
  }),
  ui("animationSpeed", {
    label: "Animation Speed",
    keywords: ["animation", "fast", "slow", "speed"],
    control: "slider",
    min: 0.25,
    max: 2,
    step: 0.25,
    format: formatSpeed,
    category: "board",
    section: "view",
    dependsOn: "ui:animateBoard",
    sync: "always",
  }),
  ui("verticalLayout", {
    label: "Vertical Layout",
    category: "board",
    section: "view",
    disabledWhen: (rootState) => !rootState.ui.unplayedPieces,
    disabledHint: "settings.requiresUnplayedPieces",
    sync: "layout",
  }),
  ui("verticalLayoutAuto", {
    label: "Vertical Layout Auto",
    category: "board",
    section: "view",
    dependsOn: "ui:verticalLayout",
    sync: "layout",
  }),
  // The tilted views lay the reserve under the board one way only, as
  // "full" has it in 2D (the store's ui/fullLayout): the panel as deep, the
  // gap as tall
  ui("verticalLayoutStyle", {
    label: "Vertical Layout Style",
    keywords: ["compact", "full", "reserve", "panel"],
    control: "select",
    options: [
      { label: "Compact", value: "compact" },
      { label: "Full", value: "full" },
    ],
    category: "board",
    section: "view",
    dependsOn: "ui:verticalLayout",
    disabledWhen: (rootState) => Boolean(rootState.ui.board3D),
    forcedValue: "full",
    disabledHint: (rootState) =>
      getBoardView(rootState.ui) === "3d"
        ? "settings.alwaysFullIn3D"
        : "settings.alwaysFullIn25D",
    sync: "layout",
  }),

  // Board / 3D: every setting of the tilted views. Perspective and Buried
  // Pieces apply to 2.5D as well; the rest only to the 3D view. Which view a
  // device draws is the device's own (sync "board3D"); the 3D view's zoom
  // and angles are the device's alone, left out of a backup ("never"); the
  // rest are the person's ("always").
  ui("board3D", {
    label: "Board View",
    keywords: ["2D", "3D", "2.5D", "tilt", "perspective"],
    control: "select",
    options: BOARD_VIEW_OPTIONS,
    category: "board",
    section: "scene3d",
    hotkey: "board3D",
    get: (rootState) => getBoardView(rootState.ui),
    set: (dispatch, value) =>
      Object.entries(boardViewFlags(value)).forEach((flag) =>
        dispatch("ui/SET_UI", flag)
      ),
    sync: "board3D",
  }),
  ui("board3DRotation", {
    label: "Rotation",
    keywords: ["turntable", "tilt", "orbit", "spin"],
    control: "select",
    options: [
      { label: "Tilt", value: "tilt" },
      { label: "Turntable", value: "turntable" },
    ],
    category: "board",
    section: "scene3d",
    disabledWhen: (rootState) => getBoardView(rootState.ui) !== "3d",
    disabledHint: "settings.requires3D",
    sync: "always",
  }),
  // Whether a drag on the far side of the tilted board (above its axis on
  // screen) turns it the other way, the side grabbed following the pointer
  ui("board3DGrabFarSide", {
    label: "Grab Far Side",
    keywords: ["drag", "invert", "reverse", "rotate", "turn", "turntable"],
    category: "board",
    section: "scene3d",
    disabledWhen: (rootState) => getBoardView(rootState.ui) === "2d",
    disabledHint: "settings.requiresTiltedView",
    sync: "always",
  }),
  ui("board3DZoom", {
    label: "Zoom",
    control: "slider",
    min: 0.5,
    max: 3,
    step: 0.1,
    category: "board",
    section: "scene3d",
    disabledWhen: (rootState) => getBoardView(rootState.ui) !== "3d",
    disabledHint: "settings.requires3D",
    sync: "never",
  }),
  ui("perspective", {
    label: "Perspective",
    keywords: ["orthographic", "flat", "depth"],
    control: "slider",
    min: 0,
    max: 10,
    step: 1,
    category: "board",
    section: "scene3d",
    disabledWhen: (rootState) => !rootState.ui.board3D,
    disabledHint: "settings.requiresTiltedView",
    sync: "always",
  }),

  ui("board3DBuried", {
    label: "Buried Pieces",
    keywords: ["captives", "carry limit", "immovable", "transparent"],
    control: "select",
    options: [
      { label: "Fade", value: "fade" },
      { label: "Mini", value: "mini" },
      { label: "Full Size", value: "full" },
    ],
    category: "board",
    section: "scene3d",
    disabledWhen: (rootState) => getBoardView(rootState.ui) === "2d",
    disabledHint: "settings.requiresTiltedView",
    sync: "always",
  }),
  ui("board3DFadeBuriedOpacity", {
    label: "Buried Piece Opacity",
    keywords: ["captives", "fade", "see-through", "transparent"],
    control: "slider",
    min: 0.05,
    max: 0.95,
    step: 0.05,
    category: "board",
    section: "scene3d",
    dependsOn: "ui:board3DBuried",
    // Only for faded pieces
    disabledWhen: (rootState) =>
      getBoardView(rootState.ui) === "2d" ||
      rootState.ui.board3DBuried !== "fade",
    disabledHint: (rootState) =>
      getBoardView(rootState.ui) === "2d"
        ? "settings.requiresTiltedView"
        : null,
    sync: "always",
  }),
  // The 3D parts' materials (utils/materials.js): edited in their own
  // dialog (/materials)
  ui("board3DMaterials", {
    label: "Materials",
    control: "component",
    component: "SettingMaterials",
    category: "board",
    section: "scene3d",
    keywords: [
      "texture",
      "wood",
      "stone",
      "metal",
      "glass",
      "frost",
      "sheen",
      "clearcoat",
      // (how the board's squares and frame lay their pattern)
      "layout",
      "angle",
      "grain",
      "seamless",
      // (a piece's border is its material's)
      "piece borders",
      "border",
      "edge",
      "outline",
      "rim",
    ],
    sync: "always",
  }),
  // Where my materials show (utils/materials.js MY_MATERIALS): on no
  // theme, on a theme without materials of its own, or on every theme
  ui("board3DMyMaterials", {
    label: "Show My Materials",
    keywords: ["materials", "override", "textures", "theme's materials"],
    control: "select",
    options: [
      { label: "Never", value: "never" },
      { label: "If Theme Has None", value: "unset" },
      { label: "Always", value: "always" },
    ],
    dependsOn: "ui:board3DMaterials",
    category: "board",
    section: "scene3d",
    sync: "always",
  }),
  ui("board3DStacking", {
    label: "Disorder",
    keywords: [
      "askew",
      "chaos",
      "disorder",
      "hand-placed",
      "jitter",
      "messy",
      "stacking",
    ],
    control: "slider",
    min: 0,
    max: 1,
    step: 0.1,
    category: "board",
    section: "scene3d",
    disabledWhen: (rootState) => getBoardView(rootState.ui) !== "3d",
    disabledHint: "settings.requires3D",
    sync: "always",
  }),
  // How much the scene's lamps are gathered into a spotlight over the
  // board (utils/lighting.js): none, the lighting as it is without, to all
  ui("board3DSpotlight", {
    label: "Spotlight",
    keywords: ["dim", "lamp", "light", "lighting", "pool", "spot", "vignette"],
    control: "slider",
    min: SPOTLIGHT_MIN,
    max: SPOTLIGHT_MAX,
    step: SPOTLIGHT_STEP,
    category: "board",
    section: "scene3d",
    disabledWhen: (rootState) => getBoardView(rootState.ui) !== "3d",
    disabledHint: "settings.requires3D",
    sync: "always",
  }),
  // Each device's own: what it draws smoothly
  ui("board3DQuality", {
    label: "Quality",
    keywords: ["detail", "performance", "resolution", "shadows", "smooth"],
    control: "select",
    options: [
      { label: "Auto", value: "auto" },
      ...Object.entries(QUALITY_LABELS).map(([value, label]) => ({
        label,
        value,
      })),
    ],
    // Auto names the tier it chose on this device: the one the board is
    // drawn at under Auto, else the one it remembers; none before either
    optionLabel: (value, rootState) => {
      const { ui } = rootState;
      const tier =
        (ui.board3DQuality === "auto" && ui.tierDrawn) || ui.board3DAutoQuality;
      return value === "auto" && QUALITY_LABELS[tier]
        ? ["settings.autoTier", { tier: QUALITY_LABELS[tier] }]
        : null;
    },
    category: "board",
    section: "scene3d",
    disabledWhen: (rootState) => getBoardView(rootState.ui) !== "3d",
    disabledHint: "settings.requires3D",
    sync: "never",
  }),

  // Board / Sound
  ui("sound", {
    label: "Piece Sounds",
    keywords: ["clack", "audio", "mute"],
    control: "select",
    options: [
      { label: "Every Move", value: "moves" },
      { label: "Live Games", value: "live" },
      { label: "Off", value: "off" },
    ],
    category: "board",
    section: "sound",
    sync: "always",
  }),
  ui("soundVolume", {
    label: "Volume",
    control: "slider",
    min: 0,
    max: 100,
    step: 5,
    category: "board",
    section: "sound",
    dependsOn: "ui:sound",
    disabledWhen: (rootState) => rootState.ui.sound === "off",
    sync: "always",
  }),
  // A step back or forward through the game sounds its landings, as the
  // board animates it
  ui("soundNavigation", {
    label: "Navigation Sounds",
    keywords: ["navigate", "step", "back", "forward", "play"],
    category: "board",
    section: "sound",
    dependsOn: "ui:sound",
    disabledWhen: (rootState) =>
      rootState.ui.sound !== "moves" || !rootState.ui.animateBoard,
    disabledHint: (rootState) =>
      rootState.ui.sound === "moves" ? "settings.requiresAnimateBoard" : null,
    sync: "always",
  }),

  // Analysis / On the board
  // The suggestions from one source, under the board
  ui("showToolbarAnalysis", {
    label: "Suggestion Bar",
    keywords: ["toolbar", "analysis", "suggestions"],
    category: "analysis",
    section: "onBoard",
    hotkey: "showToolbarAnalysis",
    sync: "layout",
  }),
  // All of the analysis overlays at once, as Shift+V toggles them
  entry("action:analysisVisuals", {
    label: "Analysis Visuals",
    keywords: ["overlays", "suggestions", "evaluation"],
    control: "toggle",
    category: "analysis",
    section: "onBoard",
    hotkey: "toggleAnalysisVisuals",
    get: (rootState) =>
      Boolean(
        rootState.ui.showAnalysisBoard ||
          rootState.ui.showEval ||
          rootState.analysis.showEvalMarks
      ),
    set: (dispatch, value) => dispatch("ui/SET_ANALYSIS_VISUALIZATIONS", value),
    sync: "never",
  }),
  ui("showAnalysisBoard", {
    label: "Visualize Suggestions",
    category: "analysis",
    section: "onBoard",
    hotkey: "showAnalysisBoard",
    sync: "always",
  }),
  ui("showEval", {
    label: "Evaluation Bars",
    category: "analysis",
    section: "onBoard",
    sync: "always",
  }),
  ui("boardEvalBar", {
    label: "Board Evaluation Bar",
    category: "analysis",
    section: "onBoard",
    dependsOn: "ui:showEval",
    sync: "always",
  }),
  analysis("showEvalMarks", {
    label: "analysis.engineEvalMarks",
    category: "analysis",
    section: "onBoard",
    sync: "always",
  }),

  // Analysis / Suggestions
  analysis("showContinuation", {
    label: "analysis.showContinuation",
    category: "analysis",
    section: "suggestions",
    sync: "always",
  }),
  analysis("showFullPVs", {
    label: "analysis.showFullContinuation",
    category: "analysis",
    section: "suggestions",
    dependsOn: "analysis:showContinuation",
    sync: "always",
  }),
  analysis("evalType", {
    label: "analysis.evalType",
    control: "select",
    options: EVAL_TYPES,
    // Too long to fit three to a line in the gear panels
    dropdown: true,
    category: "analysis",
    section: "suggestions",
    sync: "always",
  }),
  analysis("analyzeBackward", {
    label: "analysis.analyzeBackward",
    category: "analysis",
    section: "suggestions",
    sync: "always",
  }),

  // Analysis / Annotations
  ui("autoAnnotateTak", {
    label: "analysis.autoMarkTak",
    keywords: ["annotate", "tinue", "marks"],
    category: "analysis",
    section: "annotations",
    sync: "always",
  }),
  // How opaque drawn arrows are
  ui("arrowOpacity", {
    label: "Arrow Annotation Opacity",
    keywords: ["arrows", "transparency", "drawing"],
    control: "slider",
    min: 5,
    max: 100,
    step: 5,
    category: "analysis",
    section: "annotations",
    sync: "always",
  }),

  // Analysis / Saving
  analysis("pvsToSave", {
    label: "analysis.pvsToSave",
    control: "number",
    min: 1,
    max: 20,
    category: "analysis",
    section: "saving",
    sync: "always",
  }),
  analysis("pvLimit", {
    label: "analysis.pliesToSave",
    control: "number",
    min: 0,
    max: 100,
    category: "analysis",
    section: "saving",
    sync: "always",
  }),
  analysis("saveSearchStats", {
    label: "analysis.saveSearchStats",
    category: "analysis",
    section: "saving",
    sync: "always",
  }),
  analysis("autoSaveEachPosition", {
    label: "analysis.autoSaveEachPosition",
    category: "analysis",
    section: "saving",
    sync: "always",
  }),

  // Analysis / Opening database
  analysis("dbSettings", {
    label: "settings.sections.analysis.openingDatabase",
    control: "component",
    component: "OpeningsSettings",
    keywords: [
      "players",
      "rating",
      "komi",
      "tournament",
      "dates",
      "bot games",
      "top games",
    ],
    category: "analysis",
    section: "openingDatabase",
    sync: "always",
  }),

  // Analysis / Engines
  analysis("activeBots", {
    label: "Engines",
    control: "component",
    component: "SettingsEngines",
    category: "analysis",
    section: "engines",
    sync: "engines",
  }),

  // Navigation / Controls
  ui("showControls", {
    label: "Nav Controls",
    category: "navigation",
    section: "controls",
    sync: "layout",
  }),
  ui("hapticNavControls", {
    label: "Haptic Nav Controls",
    category: "navigation",
    section: "controls",
    dependsOn: "ui:showControls",
    // (no browser on iOS has it, nor Safari or Firefox on a computer)
    unsupported: () => !navigator.vibrate,
    sync: "input",
  }),
  ui("showPlayButton", {
    label: "Play Button",
    category: "navigation",
    section: "controls",
    dependsOn: "ui:showControls",
    sync: "layout",
  }),
  ui("playSpeed", {
    label: "Navigation Speed",
    keywords: ["play speed", "playback", "hold"],
    control: "slider",
    // Stored as steps a minute, shown as steps a second
    min: 30,
    max: 300,
    step: 30,
    per: 60,
    unit: "steps/s",
    category: "navigation",
    section: "controls",
    sync: "always",
  }),
  ui("showScrubber", {
    label: "Scrub Bar",
    category: "navigation",
    section: "controls",
    sync: "layout",
  }),

  // Navigation / Scrolling
  ui("scrollNavigation", {
    label: "Scroll wheel navigation",
    category: "navigation",
    section: "scrolling",
    sync: "input",
  }),
  ui("scrollThreshold", {
    label: "Scroll threshold",
    control: "component",
    component: "SettingScrollThreshold",
    category: "navigation",
    section: "scrolling",
    dependsOn: "ui:scrollNavigation",
    sync: "input",
  }),

  // Navigation / Loading
  ui("skipToEndOnLoad", {
    label: "Skip to End on Load",
    category: "navigation",
    section: "loading",
    sync: "always",
  }),

  // Notifications
  ui("notifyGame", {
    label: "Game Notifications",
    category: "notifications",
    section: "notifications",
    sync: "always",
  }),
  ui("notifyNotes", {
    label: "Note Notifications",
    category: "notifications",
    section: "notifications",
    sync: "always",
  }),
  ui("notifyAnalysisNotes", {
    label: "Analysis Note Notifications",
    category: "notifications",
    section: "notifications",
    dependsOn: "ui:notifyNotes",
    sync: "always",
  }),

  // General
  ui("showHints", {
    label: "UI Hints",
    category: "general",
    section: "general",
    sync: "always",
  }),
  ui("alignMoveColumns", {
    label: "Align Moves in Columns",
    keywords: ["PTN", "panel", "player 2", "moves", "table"],
    category: "general",
    section: "general",
    sync: "always",
  }),
  ui("nativeSharing", {
    label: "Native Sharing",
    category: "general",
    section: "general",
    sync: "never",
  }),
  ui("openDuplicate", {
    label: "Duplicate Game Names",
    control: "select",
    options: [
      { label: "Rename", value: "rename" },
      { label: "Replace", value: "replace" },
    ],
    category: "general",
    section: "general",
    sync: "always",
  }),
  ui("showChangelogAfterUpdate", {
    label: "Show Changelog After Update",
    category: "general",
    section: "general",
    sync: "always",
  }),

  // Account
  ...(ACCOUNTS
    ? [
        entry("account:status", {
          label: "settings.categories.account",
          control: "component",
          component: "SettingsAccount",
          category: "account",
          section: "account",
          sync: "never",
        }),
      ]
    : []),
];

/**
 * Every other key of the ui and analysis defaults, which no Settings control
 * shows, with its sync class.
 */
export const UNLISTED = {
  "ui:addGameTab": "never",
  "ui:analysisSections": "layout",
  "ui:annotationColors": "always",
  "ui:arrowSwatch": "always",
  "ui:board25D": "board3D",
  // The Quality tier Auto settled on: the device's alone
  "ui:board3DAutoQuality": "never",
  // How the 3D board is turned (with boardRotation, its tilt) is the
  // device's own, and a backup leaves it out
  "ui:board3DTurntable": "never",
  "ui:boardMenuSections": "never",
  "ui:boardRotation": "never",
  "ui:boardSize": "never",
  "ui:boardSpace": "never",
  "ui:boardTransform": "never",
  "ui:disableBoard": "never",
  "ui:disableNavigation": "never",
  "ui:disablePTN": "never",
  "ui:disablePTNTools": "never",
  "ui:disableStoneCycling": "never",
  "ui:disableText": "never",
  "ui:disableUndo": "never",
  "ui:discordConfig": "always",
  "ui:echoHostCommands": "never",
  "ui:editFontSize": "never",
  "ui:editHeader": "never",
  "ui:editHideNotes": "never",
  "ui:editingBranch": "never",
  "ui:embedConfig": "always",
  "ui:exportDialogSections": "never",
  "ui:firstMoveNumber": "never",
  "ui:gameTimer": "always",
  "ui:gifConfig": "always",
  "ui:highlighterSwatch": "always",
  "ui:hostKeys": "never",
  "ui:inlineBranches": "always",
  "ui:isPortrait": "never",
  "ui:isSmallToggles": "layout",
  "ui:isVertical": "never",
  "ui:komi": "always",
  "ui:lastAnnotationMode": "always",
  // Each suits the one screen
  "ui:leftDrawerWidth": "never",
  "ui:offline": "never",
  "ui:offlineCache": "never",
  "ui:onlinePlace": "never",
  "ui:onlineSendMode": "always",
  "ui:onlineTableView": "layout",
  "ui:player": "always",
  "ui:player1": "always",
  "ui:player2": "always",
  "ui:playtakGameTypeFilter": "always",
  "ui:playtakPlayerFilter": "always",
  "ui:pngConfig": "always",
  "ui:rightDrawerWidth": "never",
  "ui:selectedPiece": "never",
  "ui:showAllBranches": "always",
  "ui:showBoard3DBtn": "layout",
  "ui:showBoardPrefsBtn": "layout",
  "ui:showBoardTransformBtn": "layout",
  "ui:showHeader": "never",
  "ui:showMove": "always",
  "ui:showPTN": "layout",
  "ui:showText": "layout",
  "ui:showToolbarAnalysisBtn": "layout",
  "ui:size": "always",
  "ui:textTab": "never",
  "ui:theme": "never",
  "ui:themes": "always",
  "ui:toggleLayout": "layout",
  "analysis:analysisSource": "never",
  "analysis:botID": "engines",
  "analysis:botList": "never",
  "analysis:botLogs": "never",
  "analysis:botMetaOverrides": "never",
  "analysis:botMetas": "never",
  "analysis:botPositions": "never",
  "analysis:botSettings": "engines",
  "analysis:botStates": "never",
  "analysis:collapsedBots": "never",
  "analysis:currentOpeningMoves": "never",
  "analysis:customBots": "never",
  "analysis:expandSuggestionPVs": "never",
  "analysis:openingPositions": "never",
  "analysis:openingStats": "never",
  "analysis:preferSavedResults": "never",
  "analysis:savedBotName": "never",
};

export const byId = (id) => SETTINGS.find((entry) => entry.id === id);

/** The direct children of an entry, in order */
export const childrenOf = (id) =>
  SETTINGS.filter((entry) => entry.dependsOn === id);

/**
 * The top-level entries of a section, in order. With `ids`, only those.
 * Children are reached through childrenOf.
 */
export const entriesIn = (category, section, ids) =>
  SETTINGS.filter(
    (entry) =>
      entry.category === category &&
      entry.section === section &&
      !entry.dependsOn &&
      (!ids || ids.includes(entry.id))
  );

/**
 * The entries matching a query, case-insensitively, against their label,
 * hint, keywords and section label. `t` translates an i18n key. Each match
 * is preceded by its ancestors (`context: true`, unless they match too) and
 * followed by its descendants. Results are in registry order.
 */
// Lowercase, without accents, so "tinue" finds "Tinuë"
export const normalizeText = (text) =>
  String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

// `extraKeywords` adds searchable text that comes from live data, by entry id
// (e.g. engine names for the Engines row).
export const search = (query, t, extraKeywords = {}) => {
  const needle = normalizeText(String(query || "").trim());
  if (!needle) {
    return [];
  }
  const sectionLabel = (entry) => {
    const category = CATEGORIES.find((c) => c.id === entry.category);
    const section =
      category && category.sections.find((s) => s.id === entry.section);
    return section ? t(section.label) : "";
  };
  const matches = (entry) =>
    [
      entry.label && t(entry.label),
      entry.hint && t(entry.hint),
      ...(entry.keywords || []),
      ...(extraKeywords[entry.id] || []),
      sectionLabel(entry),
    ].some((text) => text && normalizeText(text).includes(needle));

  const matched = new Set(SETTINGS.filter(matches).map((e) => e.id));
  // Matches and their descendants are results in their own right
  const shown = new Set();
  const include = (entry) => {
    shown.add(entry.id);
    childrenOf(entry.id).forEach(include);
  };
  SETTINGS.filter((e) => matched.has(e.id)).forEach(include);

  const results = [];
  const contextIds = new Set();
  matched.forEach((id) => {
    for (let e = byId(id); e && e.dependsOn; ) {
      e = byId(e.dependsOn);
      if (!shown.has(e.id)) {
        contextIds.add(e.id);
      }
    }
  });
  SETTINGS.forEach((entry) => {
    if (shown.has(entry.id)) {
      results.push({ entry, context: false });
    } else if (contextIds.has(entry.id)) {
      results.push({ entry, context: true });
    }
  });
  return results;
};

/** The entry's value in the Vuex root state */
export const getValue = (rootState, entry) =>
  entry.get ? entry.get(rootState) : rootState[entry.store][entry.key];

/**
 * How a row shows an entry right now:
 * - value: what the control shows. An option the game disables reads false;
 *   a row locked by disabledWhen shows its forcedValue, if it has one.
 * - locked: disabledWhen is true, so disabledHint applies.
 * - disabled: the game disables it, it's locked, or its parent is off or
 *   disabled, recursively.
 * - hidden: this device can't do it (unsupported), it's disabled by the game
 *   in an embed, or its parent is hidden.
 *   A row whose parent is off stays visible, disabled.
 *
 * `disabledOptions` is getters["game/disabledOptions"]. `lookup` finds the
 * parent by id, for rows whose entries differ from the registry's (see
 * settings/scope.js).
 */
export const entryState = (
  rootState,
  disabledOptions,
  entry,
  lookup = byId
) => {
  const parent = entry.dependsOn
    ? entryState(rootState, disabledOptions, lookup(entry.dependsOn), lookup)
    : null;
  const parentOff = Boolean(parent && !parent.value);
  const gameDisabled = Boolean(
    disabledOptions && disabledOptions.includes(entry.key)
  );
  const locked = Boolean(entry.disabledWhen && entry.disabledWhen(rootState));

  let value =
    entry.get || rootState[entry.store]
      ? getValue(rootState, entry)
      : undefined;
  if (gameDisabled) {
    value = false;
  } else if (locked && "forcedValue" in entry) {
    value = entry.forcedValue;
  }

  return {
    value,
    locked,
    disabled: Boolean(
      gameDisabled || locked || (parent && (parent.disabled || parentOff))
    ),
    hidden: Boolean(
      (parent && parent.hidden) ||
        (gameDisabled && rootState.ui.embed) ||
        (entry.unsupported && entry.unsupported())
    ),
  };
};

/** The i18n key of why a locked entry is disabled, if it gives one */
export const warningHintOf = (rootState, entry) =>
  entry.warningWhen && entry.warningWhen(rootState)
    ? typeof entry.warningHint === "function"
      ? entry.warningHint(rootState)
      : entry.warningHint
    : null;

export const disabledHintOf = (rootState, entry) =>
  typeof entry.disabledHint === "function"
    ? entry.disabledHint(rootState)
    : entry.disabledHint;

/** Write an entry's value through the store action that owns its module */
export const setValue = (dispatch, entry, value) =>
  entry.set
    ? entry.set(dispatch, value)
    : dispatch(entry.store === "ui" ? "ui/SET_UI" : "analysis/SET", [
        entry.key,
        value,
      ]);
