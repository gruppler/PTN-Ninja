import { LocalStorage, Platform } from "quasar";
import { cloneDeep, defaultsDeep, isEqual, pick } from "lodash";
import { THEMES, normalizeThemeMaterials } from "../../themes";
import {
  emptyMaterialSet,
  myMaterialsSetting,
  normalizeMaterialSet,
  storedUI,
} from "../../utils/materials";
import { migratePieceBorders } from "../../utils/pieceBorders";
import { TIERS } from "../../utils/quality";
import { DEFAULT_SPOTLIGHT, spotlightAmount } from "../../utils/lighting";

const defaultState = {
  addGameTab: "local", // "local" | "online"
  alignMoveColumns: true,
  offline: !navigator.onLine,
  // Whether an embed saves the app for offline use (register-service-worker.js)
  offlineCache: false,
  analysisSections: {
    dbMoves: true,
    dbGames: true,
    savedResults: true,
    positionNotes: true,
  },
  animateBoard: true,
  // How many times as fast every board animation runs (utils/animationSpeed.js)
  animationSpeed: 1,
  // The annotation swatches' colors, by place: "" for one that follows the
  // theme (utils/annotations.js annotationSwatchColors). Each mode's selected
  // swatch is a place among them, the theme's primary color to start with.
  annotationColors: [],
  arrowSwatch: 2,
  arrowOpacity: 75,
  autoAnnotateTak: false,
  axisLabels: true,
  axisLabelsSmall: false,
  board3D: false,
  // How the 2.5D and 3D views draw the pieces buried past the carry limit:
  // "fade", see-through, "mini", small beside their stack as the 2D board
  // draws them, or "full", as any other piece
  board3DBuried: "fade",
  // How much of a faded buried piece shows
  board3DFadeBuriedOpacity: 0.6,
  // How much the 3D view's lamps are gathered into a spotlight over the
  // board (utils/lighting.js): 0, none, to 1
  board3DSpotlight: DEFAULT_SPOTLIGHT,
  // The 3D view's materials (see utils/materials.js), and where they show:
  // "never", "unset" (on a theme without materials of its own) or
  // "always" (utils/materials.js MY_MATERIALS)
  board3DMaterials: emptyMaterialSet(),
  board3DMyMaterials: "unset",
  // How finely the 3D view is drawn (utils/quality.js): "auto", or "low",
  // "medium" or "high"; and the tier Auto has settled on on this device
  // (null until it has)
  board3DQuality: "auto",
  board3DAutoQuality: null,
  // How far the 3D view's played pieces sit askew on their stacks, as if
  // set down by hand: 0, squarely, to 1 (scene3d/stacking.js)
  board3DStacking: 0.5,
  // How the 3D view turns: "turntable", with its own view, or "tilt", as
  // 2.5D near straight above and a turntable lower down
  board3DRotation: "turntable",
  // The turntable's view: [azimuth, elevation] in degrees, the elevation
  // from straight above (the default tilt's)
  board3DTurntable: [0, 19.5],
  // Whether a drag begun above the tilted board's axis turns it the other
  // way, as the far edge of a turntable turned by hand would go
  board3DGrabFarSide: true,
  board3DZoom: 1,
  board25D: false,
  boardEvalBar: true,
  boardMenuSections: {
    onBoard: true,
    aroundBoard: false,
    analysis: false,
    view: false,
    scene3d: false,
    sound: false,
  },
  boardRotation: [0, 0.65],
  boardSize: { width: 0, height: 0 },
  boardSpace: { width: 0, height: 0 },
  boardTransform: [0, 0],
  disableBoard: false,
  disableNavigation: false,
  disablePTN: false,
  disablePTNTools: false,
  disableStoneCycling: false,
  disableText: false,
  disableUndo: false,
  echoHostCommands: false,
  centerStackCounts: false,
  editFontSize: 1,
  editHeader: false,
  editHideNotes: true,
  editingBranch: "",
  evalText: true,
  // Which groups of the image, GIF and embed dialogs are open, by dialog and
  // group ("<category>/<section>"); a group not listed is as "*" says, or
  // closed
  exportDialogSections: { embed: {}, gif: {}, png: {} },
  firstMoveNumber: 1,
  flatCounts: true,
  flatWinHighlights: true,
  gameTimer: true,
  hapticNavControls: true,
  // Keys an embed leaves to its host (App.vue): a list, or separated by commas
  hostKeys: [],
  highlighterSwatch: 2,
  highlightPieces: true,
  highlightSquares: true,
  inlineBranches: true,
  isPortrait: false,
  isSmallToggles: false,
  isVertical: false,
  toggleLayout: "row",
  komi: 0,
  // The annotation mode the board's button opens: "highlight" or "arrow"
  lastAnnotationMode: "highlight",
  // The drawers' widths as dragged, in px, or null for the automatic width
  leftDrawerWidth: null,
  moveNumber: true,
  nativeSharing:
    navigator.canShare && !Platform.is.desktop
      ? navigator.canShare({ text: "test", url: location.href })
      : false,
  notifyAnalysisNotes: false,
  notifyGame: true,
  notifyNotes: true,
  onlinePlace: "discord", // "discord" | "playtak"
  onlineSendMode: "auto", // "auto" | "submit"
  onlineTableView: false,
  openDuplicate: "replace",
  perspective: 5,
  player: 1,
  player1: "",
  player2: "",
  playtakGameTypeFilter: "",
  playtakPlayerFilter: "",
  playSpeed: 120, // Steps a minute
  rightDrawerWidth: null,
  scrollNavigation: Platform.is.desktop,
  scrollThreshold: 0,
  selectedPiece: { color: 1, type: "F" },
  showAllBranches: true,
  showAnalysisBoard: true,
  showBoard3DBtn: false,
  showBoardPrefsBtn: false,
  showBoardTransformBtn: false,
  showChangelogAfterUpdate: true,
  showControls: true,
  showEval: true,
  showHeader: true,
  showHints: true,
  showMove: true,
  showPlayButton: true,
  showPTN: Platform.is.desktop,
  showRoads: false,
  showScrubber: false,
  showText: false,
  skipToEndOnLoad: true,
  showToolbarAnalysis: false,
  showToolbarAnalysisBtn: true,
  size: "6",
  sound: "moves",
  // Whether a step back or forward through the game, animated, sounds its
  // landings as a move made does
  soundNavigation: false,
  soundVolume: 80,
  stackCounts: false,
  textTab: "openings",
  theme: THEMES.find((t) => t.id === "classic"),
  themeID: "classic",
  themes: [],
  turnIndicator: true,
  unplayedPieces: true,
  verticalLayout: true,
  verticalLayoutAuto: true,
  // How the 2D board lays the reserve under it (Vertical Layout):
  // "compact", its panel one square deep, or "full", as the 3D board has
  // it (Board.vue's fullLayout). The tilted views are always laid out so.
  verticalLayoutStyle: "compact",
};

export const embedUIOptions = [
  "axisLabels",
  "axisLabelsSmall",
  "board25D",
  "board3D",
  "boardEvalBar",
  "disableBoard",
  "disableNavigation",
  "disablePTN",
  "disablePTNTools",
  "disableStoneCycling",
  "disableText",
  "disableUndo",
  "echoHostCommands",
  "evalText",
  "flatCounts",
  "flatWinHighlights",
  "gameTimer",
  "highlightPieces",
  "highlightSquares",
  "inlineBranches",
  "moveNumber",
  "notifyAnalysisNotes",
  "notifyGame",
  "notifyNotes",
  "playSpeed",
  "showAllBranches",
  "showAnalysisBoard",
  "showBoard3DBtn",
  "showBoardPrefsBtn",
  "showBoardTransformBtn",
  "showControls",
  "showEval",
  "showMove",
  "showPlayButton",
  "showPTN",
  "showRoads",
  "showScrubber",
  "showText",
  "showToolbarAnalysis",
  "showToolbarAnalysisBtn",
  "stackCounts",
  "centerStackCounts",
  "themeID",
  "turnIndicator",
  "unplayedPieces",
  "verticalLayout",
  "verticalLayoutAuto",
  "verticalLayoutStyle",
];

// An embed's defaults, which its URL leaves out. They're part of every embed
// already on someone's page, so where the app's own default has changed since,
// the embed's stays.
export const embedUIDefaults = {
  ...pick(defaultState, embedUIOptions),
  axisLabelsSmall: true,
  showPlayButton: false,
  showToolbarAnalysis: true,
};

defaultState.embedConfig = {
  width: "100%",
  height: "600px",
  includeNames: false,
  state: true,
  ui: cloneDeep(embedUIDefaults),
};

export const imgUIOptions = [
  "axisLabels",
  "axisLabelsSmall",
  "boardEvalBar",
  "evalText",
  "flatCounts",
  "flatWinHighlights",
  "highlightPieces",
  "highlightSquares",
  "moveNumber",
  "showAnalysisBoard",
  "showRoads",
  "stackCounts",
  "centerStackCounts",
  "themeID",
  "turnIndicator",
  "unplayedPieces",
];

defaultState.gifConfig = {
  plyRange: { min: 0, max: 4 },
  playSpeed: 60, //FPM
  delayAnalysis: false,
  imageSize: "md",
  textSize: "md",
  includeNames: true,
  padding: true,
  transparent: false,
  verticalLayout: false,
  verticalLayoutStyle: "compact",
  ...pick(defaultState, imgUIOptions),
};
defaultState.pngConfig = {
  imageSize: "md",
  textSize: "md",
  includeNames: true,
  padding: true,
  bgAlpha: 1,
  svgFormat: false,
  verticalLayout: false,
  verticalLayoutStyle: "compact",
  ...pick(defaultState, imgUIOptions),
};

// What a new Discord game starts with
defaultState.discordConfig = {
  color: "random",
  inactiveInterval: 864e5,
  scratchboard: true,
  ...pick(defaultState, ["flatCounts", "showRoads", "stackCounts"]),
};

const state = {
  embed: Platform.within.iframe,
  embedDisabled: [],
  collapseBranchRequest: null,
  expandBranchRequest: null,
  scrubbing: false,
  plyPreviewActive: false,
  // Whether Play is stepping through the game (NavControls)
  playing: false,
  // Whether a slider in Settings is held down (SettingRow)
  sliding: false,
  // The Quality tier the 3D scene draws at, null without a scene
  // (BoardScene); Auto's tier may be ahead of the one stored
  tierDrawn: null,
  // Whether this browser can draw the 3D scene: null until it is known
  // (the 3D button's hint asks, and a scene that couldn't be made says
  // not), as 2.5D is shown instead
  webGL: null,
  // Whether a hotkey that turns or flips the board is held down
  // (BoardToggles)
  transformHeld: false,
  branchMenuOpen: false,
  thumbnails: {},
  shortLinks: {},
  defaults: defaultState,
  ...cloneDeep(defaultState),
};

// Load from LocalStorage
const load = (key, initial) =>
  LocalStorage.has(key) ? LocalStorage.getItem(key) : initial;

if (!state.embed && !LocalStorage.isEmpty()) {
  for (let key in defaultState) {
    state[key] = load(key, state[key]);
  }
} else if (!LocalStorage.isEmpty()) {
  state.theme = load("theme", state.theme);
}
if (state.embed) {
  Object.assign(state, cloneDeep(embedUIDefaults), {
    // (no link can set it, so it isn't among the embed's options)
    alignMoveColumns: false,
  });
}

// Quality is a tier or Auto, and the tier Auto settled on a tier or none
// (a null stored comes back as the text "null")
if (!["auto", ...TIERS].includes(state.board3DQuality)) {
  state.board3DQuality = defaultState.board3DQuality;
}
if (!TIERS.includes(state.board3DAutoQuality)) {
  state.board3DAutoQuality = null;
}

// Likewise a drawer's width is a number or none
["leftDrawerWidth", "rightDrawerWidth"].forEach((key) => {
  if (!Number.isFinite(state[key])) {
    state[key] = null;
  }
});
// Spotlight is an amount in its range
state.board3DSpotlight = spotlightAmount(state.board3DSpotlight);

// Orthographic was a switch of its own, and is now a perspective of 0
if (!state.embed && LocalStorage.getItem("orthographic") === true) {
  state.perspective = 0;
  try {
    LocalStorage.set("perspective", 0);
    LocalStorage.remove("orthographic");
  } catch (error) {
    // Kept for this visit; it's tried again on the next
  }
}

// Piece Borders was a setting of its own, and is now each piece's
// material's border: a stored choice other than Ring goes, once, into my
// materials' Everything (unless it says one already)
if (!state.embed && LocalStorage.has("board3DPieceBorders")) {
  const migrated = migratePieceBorders(
    LocalStorage.getItem("board3DPieceBorders"),
    state.board3DMaterials
  );
  if (migrated) {
    state.board3DMaterials = migrated;
  }
  try {
    if (migrated) {
      LocalStorage.set(
        "board3DMaterials",
        storedUI("board3DMaterials", migrated)
      );
    }
    LocalStorage.remove("board3DPieceBorders");
  } catch (error) {
    // Kept for this visit; it's tried again on the next
  }
}

// Use My Materials Over the Theme's was a switch of its own, and is now
// Show My Materials: on, "always"; off, "unset". A stored switch is read
// into it once (unless a valid setting is stored already), and the old key
// goes. A stored setting that isn't one of its values is stored as it is
// read
if (!state.embed && LocalStorage.has("board3DMaterialsOverTheme")) {
  state.board3DMyMaterials = myMaterialsSetting(
    LocalStorage.has("board3DMyMaterials")
      ? state.board3DMyMaterials
      : undefined,
    LocalStorage.getItem("board3DMaterialsOverTheme")
  );
  try {
    LocalStorage.set("board3DMyMaterials", state.board3DMyMaterials);
    LocalStorage.remove("board3DMaterialsOverTheme");
  } catch (error) {
    // Kept for this visit; it's tried again on the next
  }
}
state.board3DMyMaterials = myMaterialsSetting(state.board3DMyMaterials);
if (
  !state.embed &&
  LocalStorage.has("board3DMyMaterials") &&
  LocalStorage.getItem("board3DMyMaterials") !== state.board3DMyMaterials
) {
  try {
    LocalStorage.set("board3DMyMaterials", state.board3DMyMaterials);
  } catch (error) {
    // Kept for this visit; it's tried again on the next
  }
}

// Material sets are held and stored whole (utils/materials.js storedUI):
// my materials, and each theme's. One stored minimized (as this branch
// stored them for a while in task 47) is read whole against today's
// defaults and stored so, once, so that a later change to a default leaves
// it as it is. (After the Piece Borders migration above, which reads a set
// as it was stored: a part whole already would seem to say its border.)
state.board3DMaterials = normalizeMaterialSet(state.board3DMaterials);
if (Array.isArray(state.themes)) {
  state.themes = state.themes.map((theme) =>
    theme && typeof theme === "object" ? normalizeThemeMaterials(theme) : theme
  );
}
if (state.theme && typeof state.theme === "object") {
  normalizeThemeMaterials(state.theme);
}
if (!state.embed) {
  ["board3DMaterials", "themes", "theme"].forEach((key) => {
    if (
      LocalStorage.has(key) &&
      !isEqual(LocalStorage.getItem(key), storedUI(key, state[key]))
    ) {
      try {
        LocalStorage.set(key, storedUI(key, state[key]));
      } catch (error) {
        // Kept for this visit; it's tried again on the next
      }
    }
  });
}

// The Highlighter's Custom Color was a setting of its own, and is now the last
// swatch: read in once, and the old keys go
if (!state.embed && LocalStorage.has("highlighterCustomColor")) {
  const custom = LocalStorage.getItem("highlighterCustomColor");
  if (custom && typeof custom === "string") {
    state.annotationColors = ["", "", "", "", "", custom];
    if (LocalStorage.getItem("highlighterColor") === custom) {
      state.highlighterSwatch = 5;
    }
  }
  try {
    LocalStorage.set("annotationColors", state.annotationColors);
    LocalStorage.set("highlighterSwatch", state.highlighterSwatch);
    LocalStorage.remove("highlighterCustomColor");
    LocalStorage.remove("highlighterColor");
  } catch (error) {
    // Kept for this visit; it's tried again on the next
  }
}

// An embed is silent unless its URL asks for sound
if (state.embed) state.sound = "off";

// Backward compatibility
defaultsDeep(state, defaultState);
if (
  state.gifConfig &&
  state.gifConfig.delayAnalysisByFrame !== undefined &&
  state.gifConfig.delayAnalysis === defaultState.gifConfig.delayAnalysis
) {
  state.gifConfig.delayAnalysis = state.gifConfig.delayAnalysisByFrame;
}
if (state.textTab === "analysis") {
  state.textTab = "notes";
}

export default state;
