<template>
  <canvas class="board-scene-canvas" />
</template>

<script>
// The 3D board's canvas. It reads the store, hands what it reads to the
// scene's setters, and moves the view: in each frame the scene draws while the
// view changes, it sets the DOM board's transform and the scene's camera from
// the same values, so that the two are never seen apart. It imports the
// scene's modules directly: the chunk's index imports this component.
import Vue from "vue";
import { compositeColors, isDark } from "../../themes";
import { plyPieceIds } from "../../utils/moveHighlight";
import { pieceColor } from "../../utils/pieceColors";
import {
  cameraFor,
  cssMatrix,
  cssTransform,
  flatPerspective,
  transformOrigin,
} from "../../scene3d/camera";
import {
  axisLabels,
  boardMarks,
  boardTurn,
  flatPlaces,
  frameLabels,
  markSize,
  pickTargets,
  pieceTransforms,
  shiftTargets,
  shownRing,
  squares as squareTransforms,
  withLabels,
} from "../../scene3d/layout";
import { pickScene } from "../../scene3d/pick";
import { roadMarks, squareMarks, stackCounts } from "../../scene3d/marks";
import {
  annotationShapes,
  suggestionShapes,
} from "../../scene3d/suggestionShapes";
import {
  DEFAULT_ARROW_OPACITY,
  annotationBorderColor,
  arrowKey,
} from "../../utils/annotations";
import { suggestedMoves, suggestionsHidden } from "../../utils/suggestions";
import { wdlBar } from "../../utils/wdlBar";
import {
  VIEW_DURATION,
  isOldMotion,
  setOldMotion,
  viewAt,
} from "../../scene3d/motion";
import {
  TUNING_DEFAULTS,
  createScene,
  sceneContext,
} from "../../scene3d/scene";
import { sceneTheme } from "../../scene3d/theme";
import { storedTuning, tuningEnabled } from "../../scene3d/tuning";
import { spotlightAmount } from "../../utils/lighting";
import {
  motionFactor,
  onSlowMotion,
  setScenePreparing,
  setSceneShown,
  setSlowMotion,
} from "../../scene3d/slowMotion";
import { animationSpeedOf } from "../../utils/animationSpeed";
import { autoQuality, enough, measure, qualityTier } from "../../utils/quality";
import { createTierChange } from "../../scene3d/tiers";
import { player } from "../../sound";

// How far apart, in px, the 2D board's place (or its panel's depth) and the
// scene's can be and be taken as the same: no ease for it (easeLabelsFrom)
const PLACE_SAME_PX = 0.5;

// For tests only: a spec that sets window.__sceneTest before the scene is
// made has it drawn as cheaply as that says, where it measures nothing that
// changes. Never set by the app.
const TEST_OPTIONS = ["shadowSize", "antialias", "split", "programDelay"];
const testQuality = () => {
  const test = window.__sceneTest;
  const options = {};
  if (test && typeof test === "object") {
    TEST_OPTIONS.forEach((key) => {
      if (key in test) options[key] = test[key];
    });
    // (read at each frame)
    options.holdFrames = () => Boolean(test.holdFrames);
    // (read as the pieces' motions start, from the hook as it is then: a
    // spec may have set a new one since the scene was made)
    options.lateSetOff = () => {
      const now = window.__sceneTest;
      return (now && Number(now.lateSetOff)) || 0;
    };
    // (read as programs are made, and as they settle, likewise)
    options.prepareFails = () => {
      const now = window.__sceneTest;
      return (now && now.prepareFails) || null;
    };
    options.settleStall = () => {
      const now = window.__sceneTest;
      return (now && Number(now.settleStall)) || 0;
    };
  }
  return options;
};

// The test hook's own fields: `quality`, the tier that Auto stands for
// (pinned, Auto off), and `autoQuality`, true to run Auto all the same
const testHook = () => {
  const test = window.__sceneTest;
  return test && typeof test === "object" ? test : null;
};

// Whether a setting (ui's, SET_UI's key) is one the scene draws with, whose
// edit may need new programs for what it shows: the 3D looks (not the view's
// zoom, rotation or turntable), the theme, and the in-board labels. Animation
// Speed and the rest change nothing it draws.
const VIEW_SETTINGS = new Set([
  "board3DRotation",
  "board3DTurntable",
  "board3DZoom",
]);
const DRAWN_SETTINGS = new Set([
  "axisLabels",
  "axisLabelsSmall",
  "theme",
  "themeID",
  "themes",
]);
const drawnSetting = (key) =>
  DRAWN_SETTINGS.has(key) ||
  (key.startsWith("board3D") && !VIEW_SETTINGS.has(key));
// The game's actions that may give the pieces a new position (a ply
// played, stepped to or taken back, a branch, a selection in hand, another
// game, a game added, replaced or removed, the PTN edited, a transform).
// Named by hand: which of the store's actions gives pieces shows only as
// it runs, and holding the clock on all of them would hold the landings'
// sounds on every square hovered. An action that gives them after an await
// (a game loaded, fetched or removed) does so through one of these (SET_GAME,
// ADD_GAMES, REPLACE_GAME, INSERT_PLIES, APPEND_PLY...), its own hold from
// there, and a hold sets the clock back to a frame on from the picture: the
// work before it in the same task stands still with it.
const PIECE_ACTIONS = new Set(
  [
    "ADD_GAME",
    "ADD_GAMES",
    "ADD_PLAYTAK_GAME",
    "ADD_TAKEXPLORER_GAME",
    "APPEND_PLIES",
    "APPEND_PLY",
    "APPLY_TRANSFORM",
    "CANCEL_MOVE",
    "DELETE_BRANCH",
    "DELETE_PLY",
    "EDIT_TPS",
    "FIRST",
    "GO_TO_PLY",
    "INSERT_PLIES",
    "INSERT_PLY",
    "LAST",
    "LAST_CHILD_BRANCH",
    "MAKE_BRANCH_MAIN",
    "NEXT",
    "NEXT_BRANCH",
    "OPEN_FILES",
    "OPEN_PLAYTAK_GAME",
    "OPEN_TAKEXPLORER_GAME",
    "PARENT_BRANCH",
    "PARENT_MAIN_BRANCH",
    "PREV",
    "PREV_BRANCH",
    "PROMOTE_BRANCH",
    "REDO",
    "REMOVE_GAME",
    "REMOVE_MULTIPLE_GAMES",
    "REPLACE_GAME",
    "SAVE_TPS",
    "SELECT_DROP_PIECES",
    "SELECT_GAME",
    "SELECT_PIECE",
    "SELECT_SQUARE",
    "SET_BRANCH_POINT_OVERRIDES",
    "SET_CURRENT_PTN",
    "SET_GAME",
    "SET_TARGET",
    "TRIM_BRANCHES",
    "TRIM_TO_BOARD",
    "TRIM_TO_PLY",
    "UNDO",
  ].map((name) => `game/${name}`)
);
const sameSetting = (a, b) =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

// Disorder as drawn: within its range, 0 to 1, whatever was stored (old
// storage, a backup, an embed's URL); 0 if it is not a number
const disorderOf = (ui) => {
  const value = Number(ui.board3DStacking);
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
};

// Auto's state for the session (utils/quality.js autoQuality's): { tier,
// streak, trial, refused, slow, checks }, from the stored tier (or Medium)
// when Auto is first used, and again whenever Auto is chosen after a tier
// chosen by hand: each starts a settling period of its own
let autoSession = null;
const freshAuto = (ui) => ({
  tier: qualityTier({ ...ui, board3DQuality: "auto" }),
  streak: 0,
  trial: false,
  refused: [],
  slow: 0,
  checks: 0,
});
// Auto's state for the session, from a check's result
const keepAuto = ({ tier, streak, trial, refused, slow, checks }) => ({
  tier,
  streak,
  trial,
  refused,
  slow,
  checks,
});

// What the scene must have been given before its first frame. Not the
// coordinates, the marks on the board or the stack counts: their font may
// still be loading, and the scene draws them again when it has.
const PARTS = ["size", "layout", "theme", "materials", "squares", "pieces"];

const sameTurntable = (a, b) =>
  a === b || (Boolean(a) && Boolean(b) && a[0] === b[0] && a[1] === b[1]);
const sameView = (a, b) =>
  a === b ||
  (Boolean(a) &&
    Boolean(b) &&
    a.rotation[0] === b.rotation[0] &&
    a.rotation[1] === b.rotation[1] &&
    sameTurntable(a.turntable, b.turntable) &&
    a.scale === b.scale &&
    a.x === b.x &&
    a.y === b.y &&
    (a.flat || 0) === (b.flat || 0) &&
    (a.plain || 0) === (b.plain || 0));

export default {
  name: "BoardScene",
  props: {
    wanted: Boolean,
    metrics: Object,
    layout: Object,
    perspective: Number,
    // The view to show, { rotation, turntable?, scale, x, y } as
    // camera.cssTransform takes it, or null
    view: Object,
    // Whether the DOM board's transform is this component's to set: while the
    // scene shows
    showing: Boolean,
    // Whether a change of view eases, as the 2.5D board's transition would
    ease: Boolean,
    container: Function,
    // The canvas above the DOM for the pieces to be drawn on, or null
    front: Function,
    // Whether a rotation or flip of the board, and a move, animates
    animate: Boolean,
    // Whether the gap under the board eases (Board's gapEasing: the large
    // coordinates turned on or off), as 2D's row does then; any other change
    // of it is taken at once, as 2D's is
    gapEasing: Boolean,
    // Whether the layout eases whole as it changes (Board's
    // sceneLabelsEasing: the large coordinates turned on or off)
    labelsEasing: Boolean,
    // Whether the position steps by the scroll wheel (Board's
    // isWheelScrubbing), whose new positions finish what still moves
    scrolling: Boolean,
    // The square under the mouse and whether it takes a tap, { coord, valid }
    // (Board's sceneHoverState)
    hover: Object,
    // The board's evaluation bar, as Board has it for the 2D board:
    // { wdl, evaluation, mode, vertical }, or null for none
    evaluation: { type: Object, default: null },
    // Whether the user is doing something with the board that a change of
    // Quality tier must not land in (Board's sceneUserBusy)
    busy: { type: Function, default: () => false },
    // The arrow being drawn in Arrows, { from, to, color }, or null
    // (Board's arrowPreview, which the 2D board's AnnotationOverlay takes)
    arrowPreview: { type: Object, default: null },
  },
  data() {
    const test = testHook();
    if (!autoSession) {
      autoSession = freshAuto(this.$store.state.ui);
    }
    return {
      // The tier the test hook pins, if any, and whether Auto may run with
      // the test hook set (read once, as the scene is made)
      pinnedQuality: test && test.quality ? test.quality : null,
      autoAllowed: !test || test.autoQuality === true,
      // The tier Auto has chosen for the session
      autoTier: autoSession.tier,
      // Whether an engine in this tab has analysed since Auto's last check
      // (its moving frames are not judged)
      engineRan: false,
      // The light and shade under the spotlight in use (TUNING_DEFAULTS
      // with its amount of the pool), which the tuning panel's edits lie over
      tuningBase: { ...TUNING_DEFAULTS },
      // What the tuning panel shows of the quality: the tier asked for and
      // the tier applied, and Auto's last check (the moving frames' median,
      // 75th percentile and period, in ms, and its verdict)
      qualityReadout: {
        tier: null,
        applied: null,
        median: null,
        p75: null,
        period: null,
        verdict: null,
      },
      // Whether the layout has the panel under the board, where the
      // unplayed pieces wait (layout.js): from the layout given, changed only
      // when it changes, so that the pieces follow a new layout only when it
      // moves them
      vertical: Boolean(this.layout && this.layout.vertical),
      // How far below the board that panel lies (the layout's `gap`), so
      // too
      reserveGap: (this.layout && this.layout.gap) || 0,
    };
  },
  computed: {
    // Whether Auto chooses the tier: Quality is Auto, and no test pins it
    autoOn() {
      return (
        this.$store.state.ui.board3DQuality === "auto" &&
        this.autoAllowed &&
        !this.pinnedQuality
      );
    },
    // The Quality tier the scene draws at (utils/quality.js qualityTier's,
    // or Auto's for the session)
    qualityInUse() {
      return this.autoOn
        ? this.autoTier
        : qualityTier(this.$store.state.ui, this.pinnedQuality);
    },
    // Whether an engine in this tab is analysing (the store's)
    localEngineRunning() {
      return this.$store.getters["analysis/localEngineRunning"];
    },
    // How many times as fast every animation runs (Animation Speed)
    animationSpeed() {
      return animationSpeedOf(this.$store.state.ui);
    },
    // The ply the board shows the position after, as the store's position
    // has it: { id, before, from, tps }, its id (null before the first ply),
    // the position before it, the square it was played from, and the
    // position now
    boardPly() {
      const { position, ptn } = this.$store.state.game;
      const shown = position.boardPly;
      const ply = shown && shown.isDone ? ptn.allPlies[shown.id] : null;
      return {
        id: ply ? ply.id : null,
        before: ply ? ply.tpsBefore : null,
        // The square it was played from
        from: ply && ply.squares ? ply.squares[0] : null,
        tps: position.tps,
      };
    },
    // Each is null outside the 3D view, so that there it depends on nothing
    pieces() {
      if (!this.wanted) {
        return null;
      }
      const { state } = this.$store;
      return pieceTransforms({
        pieces: state.game.board.pieces,
        config: state.game.config,
        transform: state.ui.boardTransform,
        showUnplayed: state.ui.unplayedPieces,
        buried: state.ui.board3DBuried,
        vertical: this.vertical,
        reserveGap: this.reserveGap,
        stacking: disorderOf(state.ui),
      });
    },
    // Where the 2D board has them, for the scene to take it over from there
    // and hand it back
    flatPlaces() {
      if (!this.wanted) {
        return null;
      }
      const { state, getters } = this.$store;
      return flatPlaces({
        pieces: state.game.board.pieces,
        config: state.game.config,
        transform: state.ui.boardTransform,
        showUnplayed: state.ui.unplayedPieces,
        vertical: this.vertical,
        reserveGap: this.reserveGap,
        full: getters["ui/fullLayout"],
      });
    },
    // The pieces the last move is shown on, outlined, with Highlight
    // Pieces on (its squares are marked or not on their own, by Highlight
    // Squares: marks.js): those the 2D board rings (Piece.vue's isPlyPiece),
    // the next in a reserve for a placement not yet done among them while
    // the reserves show
    outlined() {
      if (!this.wanted) {
        return null;
      }
      const { state, getters } = this.$store;
      return state.ui.highlightPieces
        ? plyPieceIds(
            state.game.board,
            getters["game/plyPieceCounts"],
            state.ui.unplayedPieces ? getters["game/plyReservePieces"] : null
          )
        : [];
    },
    squares() {
      if (!this.wanted) {
        return null;
      }
      const { state } = this.$store;
      return squareTransforms({
        size: state.game.config.size,
        transform: state.ui.boardTransform,
      });
    },
    colors() {
      return this.wanted ? sceneTheme(this.$store.state.ui.theme) : null;
    },
    // How much spotlight (utils/lighting.js): the Spotlight setting's
    spotlight() {
      return this.wanted
        ? spotlightAmount(this.$store.state.ui.board3DSpotlight)
        : null;
    },
    // What each part is made of (utils/materials.js resolveMaterials's)
    materials() {
      return this.wanted ? this.$store.getters["ui/materials"] : null;
    },
    // What can be picked, as the pieces and squares are going
    targets() {
      if (!this.pieces || !this.squares || !this.layout) {
        return null;
      }
      return pickTargets({
        placements: this.pieces,
        squares: this.squares,
        layout: this.layout,
      });
    },
    // The stack counts, those that lie on their stacks and those in their
    // squares' corners
    stackCounts() {
      if (!this.wanted) {
        return null;
      }
      const { state, getters } = this.$store;
      return stackCounts({
        ui: state.ui,
        game: state.game,
        disabled: getters["game/disabledOptions"],
      });
    },
    // The stack counts that lie on their stacks
    counts() {
      return this.stackCounts ? this.stackCounts.centered : null;
    },
    // The marks laid on the squares: the last move, the selection, hover,
    // suggestions and the highlighter's
    squareMarks() {
      if (!this.wanted) {
        return null;
      }
      const { ui, game } = this.$store.state;
      return squareMarks({
        ui,
        game,
        hover: this.hover || { coord: null, valid: false },
        highlights: this.$store.getters["game/visibleHighlighterSquares"],
      });
    },
    // The evaluation bar on the panel: { bar } (utils/wdlBar.js wdlBar's, or
    // null for none)
    evalBar() {
      if (!this.wanted) {
        return null;
      }
      const given = this.evaluation;
      return {
        bar: given
          ? wdlBar({
              wdl: given.wdl,
              evaluation: given.evaluation,
              mode: given.mode,
              // As Board gives the 2D bar
              reverse: !given.vertical,
            })
          : null,
      };
    },
    // The arrows drawn, and the one being drawn, as shapes on
    // the board: as the 2D board's AnnotationOverlay has them, in their
    // colours and borders, at Arrow Annotation Opacity
    annotations() {
      if (!this.wanted || !this.squares) {
        return [];
      }
      const { state, getters } = this.$store;
      const primary = state.ui.theme.colors.primary;
      const colorOf = (arrow) => String(arrow.color || primary).toLowerCase();
      let arrows = getters["game/visibleHighlighterArrows"].filter(
        (arrow) => arrow && arrow.from && arrow.to && arrow.from !== arrow.to
      );
      const preview = this.arrowPreview;
      if (
        preview &&
        preview.from &&
        preview.to &&
        preview.from !== preview.to
      ) {
        // The preview replaces an identical arrow rather than sitting beside
        // it, and follows the pointer (`live`). Over one already there in
        // its colour, it is that one, dimmed (`removing`), which, let go, it
        // takes away at once, as the 2D board's AnnotationOverlay does.
        const key = arrowKey(preview.from, preview.to);
        const there = arrows.find(
          (arrow) => arrowKey(arrow.from, arrow.to) === key
        );
        if (there && colorOf(there) === colorOf(preview)) {
          arrows = arrows.map((arrow) =>
            arrow === there ? { ...arrow, live: true, removing: true } : arrow
          );
        } else {
          arrows = arrows
            .filter((arrow) => arrow !== there)
            .concat({ ...preview, live: true });
        }
      }
      const opacity = state.ui.arrowOpacity;
      return annotationShapes({
        arrows: arrows.map((arrow) => ({
          from: arrow.from,
          to: arrow.to,
          color: colorOf(arrow),
          border: annotationBorderColor(colorOf(arrow)),
          live: Boolean(arrow.live),
          removing: Boolean(arrow.removing),
        })),
        board: state.game.board,
        squares: this.squares,
        size: state.game.config.size,
        strength: (opacity == null ? DEFAULT_ARROW_OPACITY : opacity) / 100,
      });
    },
    // The suggested moves, as shapes on the board (Visualize Suggestions),
    // and the arrows drawn: one or the other, as suggestions
    // never show while annotating (utils/suggestions.js)
    suggestions() {
      if (!this.wanted || !this.squares) {
        return null;
      }
      const { state, getters } = this.$store;
      const drawn = this.annotations;
      // None while pieces are in the hand, as on the 2D board
      if (suggestionsHidden(state)) {
        return { arrows: drawn, pieces: [] };
      }
      const shapes = suggestionShapes({
        moves: suggestedMoves({ state, getters }),
        board: state.game.board,
        squares: this.squares,
        // The one the analysis panel's pointer is on stands out
        hovered:
          (state.analysis && state.analysis.hoveredOverlayPlyText) || null,
      });
      return { arrows: shapes.arrows.concat(drawn), pieces: shapes.pieces };
    },
    // The road segments on the squares, as the 2D board's
    roads() {
      if (!this.wanted) {
        return null;
      }
      const { ui, game } = this.$store.state;
      return roadMarks({
        ui,
        game,
        forcedOff: this.$store.getters["game/forcedOff"],
      });
    },
    // The marks printed on the board: the coordinates when they're in the
    // board, and the stack counts in the corner. Light or dark text against
    // the square's shape, tinted by its ring and its marks, as Square.vue's
    // numbersTextColor has it; or, in diamonds3, where they sit outside its
    // circle, against the ground.
    marks() {
      if (!this.wanted || !this.layout || !this.colors || !this.squareMarks) {
        return null;
      }
      const { ui, game } = this.$store.state;
      const boardStyle = (ui.theme && ui.theme.boardStyle) || "blank";
      const size = game.config.size;
      const colors = this.colors;
      const primary = ui.theme.colors.primary;
      const text = (color) =>
        isDark(color) ? colors.textLight : colors.textDark;
      const colorOf = (square) => {
        const dark = square.dark ? 1 : 0;
        if (boardStyle === "diamonds3") {
          return text(colors.grounds[dark]);
        }
        const ring = shownRing(square.ring, size, colors.rings);
        let color = (colors.rings.squares[ring] || colors.squares)[dark];
        const mark = this.squareMarks[square.coord];
        if (mark && mark.current) {
          color = compositeColors(color, primary, mark.current);
        }
        if (mark && mark.highlighter) {
          const { color: over, opacity } = mark.highlighter;
          color = compositeColors(color, over, opacity);
        }
        return text(color);
      };
      return boardMarks({
        size,
        transform: ui.boardTransform,
        unit: this.layout.unit,
        boardStyle,
        labels:
          ui.axisLabels && ui.axisLabelsSmall
            ? axisLabels({ size, transform: ui.boardTransform })
            : null,
        corner: this.stackCounts.corner,
        colorOf,
      });
    },
    // The coordinates on the frame: none while they're in the board or off
    labels() {
      if (!this.wanted || !this.layout || !this.metrics) {
        return null;
      }
      const { ui } = this.$store.state;
      if (!ui.axisLabels || ui.axisLabelsSmall) {
        return [];
      }
      return frameLabels(
        this.layout,
        this.metrics,
        axisLabels({ size: this.layout.size, transform: ui.boardTransform })
      );
    },
  },
  methods: {
    // Each hands one part to the scene, once there is one to hand. Not while
    // the context is lost: its restoration hands every part over again.
    // The canvases' CSS size goes with their drawing buffers': whatever
    // frame shows one size shows the other
    giveSize(metrics) {
      if (!this.scene || this.lost || !this.wanted || !metrics) return;
      this.scene.setSize(metrics.space.width, metrics.space.height);
      this.sizeCanvas(this.$el);
      this.sizeCanvas(this.front ? this.front() : null);
      this.given("size");
    },
    sizeCanvas(canvas) {
      if (!canvas || !this.metrics) return;
      canvas.style.width = this.metrics.space.width + "px";
      canvas.style.height = this.metrics.space.height + "px";
    },
    // How much short of its layout's the gap under the board is drawn now,
    // in px (its ease still on the way); null with no scene
    gapShortPx() {
      return this.scene && !this.lost && this.layout
        ? (this.layout.gap - this.scene.gapShown()) * this.layout.unit
        : null;
    },
    // What a toggle of the large coordinates has on screen while the layout
    // eases with it, for the 2D board to carry on from (Board's takeLabels):
    // { open, board, width, gap, top }, how much the coordinates are shown,
    // from 0 to 1, and in px the board's width, the container's, the gap
    // under the board and the board's top edge in the space; null with no
    // such ease under way
    labelsShown() {
      if (!this.scene || this.lost || !this.layout || !this.placeShown) {
        return null;
      }
      if (this.scene.easeShare() === null) return null;
      // (not the ease of the 2D board's place alone, easeLabelsFrom's with
      // no toggle: what it has on screen the 2D board takes as it takes
      // the gap: depthShown, gapShortPx)
      const easing = this.scene.layoutEase();
      if (easing && easing.id === this.placeOnly) return null;
      const drawn = this.scene.layoutShown();
      const { unit } = this.placeShown;
      return {
        open: this.scene.labelsOpacity(),
        board: unit * this.layout.size,
        width: (drawn.bounds.x1 - drawn.bounds.x0) * unit,
        gap: this.scene.gapShown() * unit,
        top: this.boardTopShown(),
      };
    },
    // Where the board's top edge is drawn in the space, in px (in the
    // board's own plane, as the DOM board under the canvas has it); null
    // with nothing drawn
    boardTopShown() {
      const place = this.placeShown;
      if (!place || !this.layout) return null;
      return place.y + place.by - (place.unit * this.layout.size) / 2;
    },
    // How deep the panel under the board is drawn, in squares (its ease
    // from the 2D board's, easeLabelsFrom's `depth`, wherever it is); null
    // with none
    depthShown() {
      if (!this.scene || this.lost || !this.layout) return null;
      const drawn = this.scene.layoutShown();
      return drawn && drawn.panel && drawn.vertical
        ? drawn.panel.z1 - drawn.panel.z0
        : null;
    },
    // The scene, just shown, takes a toggle of the large coordinates over
    // from the 2D board, which was easing with it (`from`: Board's
    // labelsLeft): the board is drawn `unit` px a square at once (this
    // frame), its top edge where the scene has it and its middle `centre`
    // px across the space (or where the scene has it), the coordinates
    // `open` shown, and all of it eases to the scene's own from there.
    // Coordinates that were going (`going`, in px of that board: their em,
    // the numbers' column and their widest line, and the letters' gap or
    // row, each as it is whole) are drawn on the frame as far shown, and
    // go on to none.
    // Given the 2D board's `top` edge (px in the space) and its panel's
    // `depth` (squares), its board is drawn from there too, and its panel
    // that deep, easing to the scene's own with the rest (Vertical Layout
    // Style: Compact, whose 2D board lies lower, its panel shallower). With
    // `open` null, no toggle of the coordinates is under way: that alone
    // eases, if anything differs.
    easeLabelsFrom({
      open,
      unit,
      centre,
      going = null,
      top = null,
      depth = null,
    }) {
      if (!this.scene || this.lost || !this.layout || !this.started) return;
      if (!this.metrics || !this.shown) return;
      let leaving = null;
      if (going && this.colors && unit > 0) {
        const { vertical } = this.metrics;
        const em = going.em / unit;
        const rank = going.rank / unit;
        const layout = withLabels(this.layout, {
          column: going.column / unit,
          rank,
          em,
          gap: going.gap / unit,
          under: going.under / unit,
          vertical,
        });
        const container = this.container();
        leaving = {
          layout,
          list: frameLabels(
            layout,
            { vertical, em: em * layout.unit, rankWidth: rank * layout.unit },
            axisLabels({
              size: layout.size,
              transform: this.$store.state.ui.boardTransform,
            })
          ),
          color: this.colors.text,
          font: container
            ? getComputedStyle(container).fontFamily
            : "sans-serif",
          em,
        };
      }
      const { origin } = this.metrics;
      const { board, size } = this.layout;
      const from = {
        x: origin.x,
        y: origin.y,
        unit,
        bx: centre === null ? board.x : centre - origin.x,
        by:
          top === null
            ? board.y - ((this.layout.unit - unit) * size) / 2
            : top - origin.y + (unit * size) / 2,
      };
      const own = this.depthShown();
      const deeper =
        depth !== null && own !== null
          ? Math.abs(depth - own) * this.layout.unit > PLACE_SAME_PX
          : false;
      if (
        open === null &&
        !deeper &&
        Math.abs(from.unit - this.layout.unit) * size <= PLACE_SAME_PX &&
        Math.abs(from.bx - board.x) <= PLACE_SAME_PX &&
        Math.abs(from.by - board.y) <= PLACE_SAME_PX
      ) {
        return;
      }
      const id = this.scene.easeLayoutFrom({
        open: open === null ? 1 : open,
        leaving,
        depth: deeper ? depth : null,
      });
      if (id === null) return;
      this.placeEase = id;
      this.placeOnly = open === null ? id : null;
      this.placeFrom = from;
      this.scene.drive(this.stepView);
      this.scene.drawNow();
    },
    // Whether the layout eases now (scene.layoutEase, or its gap alone)
    layoutEasing() {
      return Boolean(
        this.scene && !this.lost && this.scene.easeShare() !== null
      );
    },
    // The scene, just shown, takes the gap under the board over from the
    // board that showed till now: drawn `px` tall at once (this frame), and
    // eased to its own from there (scene.easeGapFrom)
    easeGapFrom(px) {
      if (!this.scene || this.lost || !this.layout || !this.started) return;
      this.scene.easeGapFrom(px / this.layout.unit);
      this.scene.drawNow();
    },
    // A change of the gap between the board and the panel under it eases
    // as the 2D board's does, and the rest of the layout with it: as the
    // large coordinates are turned on or off (gapEasing, labelsEasing),
    // else at once (scene.setLayout). The px the layout is drawn in ease
    // with it, from where they are drawn now (placeFrom; showView).
    giveLayout(layout) {
      if (!this.scene || this.lost || !this.wanted || !layout) return;
      this.scene.setLayout(layout, {
        animate:
          this.animate && this.started && (this.gapEasing || this.labelsEasing),
      });
      const easing = this.scene.layoutEase();
      if (!easing) {
        this.placeEase = null;
        this.placeFrom = null;
      } else if (easing.id !== this.placeEase) {
        this.placeEase = easing.id;
        this.placeFrom = this.placeShown;
      }
      this.given("layout");
    },
    giveTheme(colors) {
      if (!this.scene || this.lost || !colors) return;
      this.scene.setTheme(colors);
      // (its programs perhaps made anew: no tier counts as compiled)
      this.tierChange.forget();
      this.given("theme");
    },
    // The spotlight's amount, shown at once
    giveSpotlight(spotlight) {
      if (!this.scene || this.lost || spotlight === null) return;
      this.scene.setSpotlight(spotlight);
      this.tuningBase = { ...TUNING_DEFAULTS, falloff: spotlight };
    },
    giveMaterials(materials) {
      if (!this.scene || this.lost || !materials) return;
      this.scene.setMaterials(materials);
      this.tierChange.forget();
      this.given("materials");
    },
    // A turn of the board, if one is pending, goes with the squares and the
    // pieces it moves. Nothing animates before the first frame.
    giveSquares(squares) {
      if (!this.scene || this.lost || !squares) return;
      const turn = this.squaresTurn;
      this.squaresTurn = null;
      this.scene.setSquares(squares, {
        turn,
        animate: this.animate && this.started,
      });
      this.given("squares");
    },
    // The pieces move to their places as the 2D board's do, but for another
    // game or another size of board, which they are on at once. In a change
    // of more than one ply they pass each other freely, as on the 2D board.
    // Stepping on by the wheel before a move has landed lands it at once,
    // then moves the pieces for the next.
    givePieces(pieces) {
      if (!this.scene || this.lost || !pieces) return;
      const turn = this.piecesTurn;
      this.piecesTurn = null;
      const { name, config } = this.$store.state.game;
      const game = `${config.size} ${name}`;
      const sameGame = game === this.piecesGame;
      this.piecesGame = game;
      // The reserve moved to the other layout's panel is there at once, as
      // the panel is. (One that moves with the panel as the gap under the
      // board eases goes with it: the scene draws it there.)
      const sameLayout = this.vertical === this.piecesVertical;
      this.piecesVertical = this.vertical;
      const ply = this.boardPly;
      const jump = !sameGame || !this.plyApart(this.piecesPly, ply);
      // A move made by taps that had left its own square, ended on the same
      // ply: called back (or its last piece set down), its pieces landing
      // together as one sound (boot/sound.js)
      const { selected } = this.$store.state.game;
      const hand = selected && selected.squares ? selected.squares.length : 0;
      const together =
        sameGame &&
        this.piecesHand >= 2 &&
        hand === 0 &&
        Boolean(this.piecesPly) &&
        this.piecesPly.id === ply.id;
      // A new position stepped to by the wheel (finishes): what still moves
      // for the last one is put where it was going first, and the pieces
      // move on from there
      const finish = this.finishes(ply);
      this.piecesHand = hand;
      this.piecesFrom = hand ? selected.squares[0].static.coord : null;
      this.piecesPly = ply;
      // The landings' sounds asked for since the last pieces given, held
      // while programs are still made behind the first frame
      // (boot/sound.js): this change's, which wait with its motions if they
      // wait (onMoveWaits), else sound as they were asked
      this.pieceSounds = player.claim({
        after: this.soundsGiven,
        upTo: player.played,
      });
      this.soundsGiven = player.played;
      this.scene.setPieces(pieces, config.pieceCounts, {
        turn,
        animate: this.animate && this.started && sameGame && sameLayout,
        jump,
        together,
        finish,
        // Another game's pieces keep no yaw from this one's
        forget: !sameGame,
      });
      const { animating, turning, moving } = this.scene.stats();
      if (this.pieceSounds) {
        // (pieces that move set off now: timed from here, as the scene's
        // landings are, not from when the sound was asked for, a commit's
        // work earlier; else as they were asked)
        player.release(this.pieceSounds, { late: moving > 0 && !turn });
        this.pieceSounds = null;
      }

      this.given("pieces");
      if (animating) {
        if (turn) {
          this.turning = true;
        } else if (this.turning && !turning) {
          // A move has ended the turn at once, and its pieces now move on
          // the board at rest
          this.onSettled();
        }
      } else if ((turn && !this.turnSettled) || this.turning) {
        // Asked to turn, and nothing animates: the turn is over already,
        // unless the scene has said so in this flush
        this.onSettled();
      }
    },
    // Whether `ply` (boardPly's) is a new position stepped to by the wheel,
    // as Board's finishAnimations has it (the position's tps), whose coming
    // finishes what still moves or fades for the last one. Any other way a
    // position comes, what moves goes on from where it is drawn, as it does
    // for the ply a move made by taps completes even while scrolling (a
    // hand held when the pieces were last given, and this ply played from
    // that position and from the hand's square), as every tap of the move
    // before it did. That can only matter for a tap within the wheel's
    // 300 ms (Board's scrollTimer).
    finishes(ply) {
      return (
        this.scrolling &&
        Boolean(this.piecesPly) &&
        this.piecesPly.tps !== ply.tps &&
        !(
          this.piecesHand &&
          ply.before === this.piecesPly.tps &&
          ply.from === this.piecesFrom
        )
      );
    },
    // Whether two of boardPly's are at most one ply apart: the same ply (a
    // move being made by taps, a selection), or one played from the other's
    // position, either way. Anything else (the first or last ply, a jump of
    // several, another branch, another position loaded) is further.
    plyApart(last, now) {
      if (!last) return false;
      if (last.id === now.id) {
        return now.id !== null || last.tps === now.tps;
      }
      return (
        (now.before !== null && now.before === last.tps) ||
        (last.before !== null && last.before === now.tps)
      );
    },
    // The coordinates on the frame wait for the end of a turn: until then
    // they would name the squares as the board will be
    giveLabels(labels) {
      if (!this.scene || this.lost || !labels || !this.colors) return;
      if (this.turning) return;
      const container = this.container();
      this.scene.setLabels(labels, {
        color: this.colors.text,
        font: container ? getComputedStyle(container).fontFamily : "sans-serif",
        em: this.metrics.em / this.layout.unit,
        // (turned on or off: they come or go with the layout's ease)
        fade:
          this.animate && this.started && (this.gapEasing || this.labelsEasing),
      });
    },
    // The marks on the squares, fading as the 2D board's do when the
    // board animates
    giveSquareMarks(marks) {
      if (!this.scene || this.lost || !marks) return;
      this.scene.setSquareMarks(marks, {
        animate: this.animate && this.started,
        primary: this.$store.state.ui.theme.colors.primary,
        order: this.$store.state.ui.flatWinHighlights
          ? this.$store.getters["game/flatWinOrder"]
          : null,
      });
    },
    // The last move's pieces, outlined in the theme's primary colour, fading
    // as the squares' marks do
    giveOutlined(ids) {
      if (!this.scene || this.lost || !ids) return;
      this.scene.setOutlined(ids, {
        animate: this.animate && this.started,
        primary: this.$store.state.ui.theme.colors.primary,
      });
    },
    // The roads on the squares, fading as the 2D board's do when the board
    // animates
    giveRoads(roads) {
      if (!this.scene || this.lost || !roads) return;
      this.scene.setRoads(roads, {
        animate: this.animate && this.started,
        order: this.$store.getters["game/roadOrder"],
      });
    },
    // The suggested moves, in the colours the 2D board's overlay draws them
    // in, fading as the squares' marks do
    giveSuggestions(shapes) {
      if (!this.scene || this.lost || !shapes) return;
      const theme = this.$store.state.ui.theme;
      const container = this.container();
      const width = theme.vars && theme.vars["piece-border-width"];
      const player = (n) => ({
        flat: theme.colors[`player${n}flatOpaque`],
        // (a Wall or Capstone Border the theme leaves out follows the
        // Capstone colour or the Border)
        wall: pieceColor(theme.colors, `player${n}wall`),
        cap: theme.colors[`player${n}special`],
        border: theme.colors[`player${n}border`],
        capBorder: pieceColor(theme.colors, `player${n}capborder`),
        text: theme[`player${n}FlatDark`]
          ? theme.colors.textLight
          : theme.colors.textDark,
      });
      this.scene.setSuggestions(shapes, {
        animate: this.animate && this.started,
        colors: { 1: player(1), 2: player(2), primary: theme.colors.primary },
        // As the 2D overlay's pieceBorderWidth
        rim: (width != null ? Number(width) : 1) * 0.013 * 0.5,
        font: container ? getComputedStyle(container).fontFamily : "sans-serif",
      });
    },
    // The evaluation bar, in the 2D bar's colours, sliding as it does
    giveEvalBar(evalBar) {
      if (!this.scene || this.lost || !evalBar) return;
      const theme = this.$store.state.ui.theme;
      const dark = {
        p1: theme.player1Dark,
        p2: theme.player2Dark,
        draw: theme.panelDark,
      };
      const { bar } = evalBar;
      this.scene.setEvalBar(bar, {
        animate: this.animate && this.started,
        colors: {
          p1: theme.colors.player1,
          p2: theme.colors.player2,
          draw: theme.colors.panelOpaque,
          // Light on a dark segment, dark on a light one, as WdlBar's
          marker:
            bar && bar.marker && dark[bar.marker.segment]
              ? "#ffffff"
              : "#000000",
        },
      });
    },
    giveFlatPlaces(places) {
      if (!this.scene || this.lost || !places) return;
      this.scene.setFlatPlaces(places);
    },
    // How much of a faded buried piece shows (a 3D setting)
    giveFadedOpacity(opacity) {
      if (!this.scene || this.lost || !this.wanted) return;
      this.scene.setFadedOpacity(opacity);
    },
    giveCounts(counts) {
      if (!this.scene || this.lost || !counts || !this.colors || !this.layout) {
        return;
      }
      const container = this.container();
      this.scene.setCounts(counts, {
        font: container ? getComputedStyle(container).fontFamily : "sans-serif",
        light: this.colors.textLight,
        dark: this.colors.textDark,
        // As the 2D board's min(0.15em, 15px) on a square
        size: Math.min(0.15, 15 / this.layout.unit),
      });
    },
    // In-board marks are hidden by the scene while the board turns
    giveMarks(marks) {
      if (!this.scene || this.lost || !marks || !this.layout) return;
      const container = this.container();
      this.scene.setMarks(marks, {
        font: container ? getComputedStyle(container).fontFamily : "sans-serif",
        size: markSize(this.layout.unit),
      });
    },
    // Hands the front canvas, or null, to the scene. Board asks for this when
    // the canvas comes or goes.
    giveFront() {
      if (!this.scene || this.lost) return;
      const front = this.front ? this.front() : null;
      this.sizeCanvas(front);
      this.scene.setFront(front);
    },
    giveAll() {
      this.giveSize(this.metrics);
      this.giveLayout(this.layout);
      this.giveTheme(this.colors);
      this.giveSpotlight(this.spotlight);
      this.giveMaterials(this.materials);
      this.giveFadedOpacity(this.$store.state.ui.board3DFadeBuriedOpacity);
      this.giveSquares(this.squares);
      this.giveSquareMarks(this.squareMarks);
      this.giveRoads(this.roads);
      this.giveSuggestions(this.suggestions);
      this.giveEvalBar(this.evalBar);
      this.giveLabels(this.labels);
      this.giveFlatPlaces(this.flatPlaces);
      this.givePieces(this.pieces);
      this.giveOutlined(this.outlined);
      this.giveCounts(this.counts);
      this.giveMarks(this.marks);
      this.giveFront();
    },
    // Whether a part's watcher runs for the change that the return to 3D
    // made, from null, whose value giveAll has given already
    justGiven(previous) {
      return this.entering && previous === null;
    },
    // Draws the first frame once every part has been given: where the
    // browser compiles in parallel, once the programs it needs have been
    // compiled off the page's thread (scene.prepare), the board shown
    // meanwhile left as it is, under Board's indication of how far that has
    // got (`progress`)
    given(part) {
      this.parts[part] = true;
      if (
        this.started ||
        this.lost ||
        this.preparing ||
        !PARTS.every((name) => this.parts[name])
      ) {
        return;
      }
      const prepared = this.scene.prepare(
        (done, total) =>
          this.$emit("progress", total > 0 ? done / total : null),
        // (a turn or zoom of the view under way, as Board has it)
        { busy: () => this.busy() }
      );
      if (!prepared) {
        this.start();
        return;
      }
      this.preparing = prepared;
      prepared.ready.then((done) => {
        if (this.preparing !== prepared) return;
        this.preparing = null;
        // (made, or failed: then the first frame's precompile makes them,
        // on the page's thread, as without parallel compiles)
        if (done) {
          this.start();
        }
        prepared.dispose();
      });
    },
    // Stops a compile for the first frame under way (3D left, the context
    // lost, the component destroyed): no frame follows it
    stopPreparing() {
      const prepared = this.preparing;
      if (!prepared) return;
      this.preparing = null;
      prepared.cancel();
      prepared.dispose();
    },
    start() {
      this.started = true;
      // The first frame shows the view as it is, eased from nothing. Until
      // now the scene was paused, so that nothing it was given drew a frame
      // into the hidden canvas.
      this.easing = null;
      this.shown = this.view;
      this.showView(this.shown);
      // Every program the tier needs, behind the spinner that shows until
      // `ready`, so that none is compiled while something moves
      this.scene.precompile();
      this.scene.setPaused(false);
      this.scene.render();
      // (a frame drawn: the first, or the first after a lost context's
      // restoration)
      this.tellTierDrawn();
      this.$emit("ready");
    },
    // Sets the camera for `view`, and, while the scene shows, the DOM board's
    // transform and the point it is about (set nowhere else, and taken off
    // when the scene stops showing): all from the same values, so that
    // whatever frame shows one shows the others
    // While the layout eases (scene.layoutEase: the large coordinates
    // turned on or off), the px it is drawn in ease with it, from where
    // they were drawn as it began (placeFrom): the px per square, the
    // board's place in the container and the container's in the space, so
    // that the scene is drawn smaller or larger as a whole, as on a resize.
    // The DOM board under the canvas is laid out as it is going to be: it
    // is drawn where the scene is by its transform, scaled about the board
    // and moved, inside the view's own.
    showView(view, now = undefined) {
      const container = this.container();
      if (!view || !this.metrics || !this.layout) {
        return;
      }
      const { origin } = this.metrics;
      const { unit, board } = this.layout;
      const to = { x: origin.x, y: origin.y, unit, bx: board.x, by: board.y };
      const from = this.placeFrom;
      const easing = from ? this.scene.layoutEase(now) : null;
      let place = to;
      if (easing && easing.id === this.placeEase && easing.share < 1) {
        place = {};
        Object.keys(to).forEach((key) => {
          place[key] = from[key] + (to[key] - from[key]) * easing.share;
        });
      }
      this.placeShown = place;
      const flat = view.flat || 0;
      const perspective = flatPerspective(this.perspective, flat);
      this.setDepth(flat, perspective);
      this.scene.setFlatness(flat);
      this.scene.setPlain(view.plain || 0);
      const eased = place !== to;
      if (this.showing && container) {
        container.style.transformOrigin = transformOrigin(this.metrics);
        if (eased) {
          const scale = place.unit / to.unit;
          container.style.transform = `translate(${place.x - to.x}px, ${
            place.y - to.y
          }px) ${cssTransform(view)} translate(${place.bx - scale * to.bx}px, ${
            place.by - scale * to.by
          }px) scale(${scale})`;
        } else {
          container.style.transform = cssTransform(view);
        }
      }
      this.camera = cameraFor({
        matrix: cssMatrix(view),
        metrics: eased
          ? { ...this.metrics, origin: { x: place.x, y: place.y } }
          : this.metrics,
        layout: eased
          ? {
              ...this.layout,
              unit: place.unit,
              board: { x: place.bx, y: place.by },
            }
          : this.layout,
        perspective,
      });
      this.scene.setCamera(this.camera);
    },
    // The perspective the DOM over the canvas is seen in, while it isn't
    // Board.vue's: on its way to the 2D board's, none
    setDepth(flat, perspective) {
      const container = this.container();
      const space = container ? container.parentNode : null;
      if (!space) return;
      if (flat && this.showing) {
        if (this.ownDepth === null) this.ownDepth = space.style.perspective;
        space.style.perspective = perspective ? perspective + "px" : "none";
      } else if (this.ownDepth !== null) {
        space.style.perspective = this.ownDepth;
        this.ownDepth = null;
      }
    },
    // The DOM board's own transform-origin back, its centre, for 2.5D,
    // whose transform Board.vue sets again
    dropOrigin() {
      const container = this.container();
      this.setDepth(0);
      if (container) {
        container.style.transformOrigin = "";
      }
    },
    // The scene's frame loop runs this at the start of each frame until the
    // view is where it is going: it moves the view to where it is at `now`
    stepView(now) {
      const easing = this.easing;
      if (easing) {
        const t = (now - easing.start) / VIEW_DURATION;
        this.shown = viewAt(easing.from, this.view, t);
        if (t >= 1) {
          this.easing = null;
        }
      } else {
        this.shown = this.view;
      }
      this.showView(this.shown, now);
      // (on while the layout eases: its px ease with it)
      const layoutEasing = Boolean(
        this.placeFrom && this.scene.layoutEase(now)
      );
      if (this.placeFrom && !layoutEasing) {
        this.placeFrom = null;
        this.placeEase = null;
        this.$emit("layout-eased");
      }
      const eased = !this.easing && !layoutEasing;
      // Told a frame after the one it came to rest in, so that that one is on
      // the screen before the 2D board takes its place
      if (eased && !this.viewRested) {
        this.viewRested = true;
        return false;
      }
      this.viewRested = eased;
      if (eased) {
        this.$emit("view-eased");
      }
      return eased;
    },
    // Moves the view toward `view`: eased from where it is shown if `ease`,
    // from now, as a CSS transition starts when it is asked for; else at
    // once, in the scene's next frame
    moveView(ease) {
      if (!this.scene || !this.wanted || !this.started || this.lost) {
        return;
      }
      this.easing =
        ease && this.shown && this.view
          ? { from: this.shown, start: this.scene.now() }
          : null;
      this.viewRested = false;
      this.scene.drive(this.stepView);
    },
    // Shows the view again in the scene's next frame, easing on if it is
    redrawView() {
      if (!this.scene || !this.wanted || !this.started || this.lost) {
        return;
      }
      this.scene.drive(this.stepView);
    },
    // Draws the frame now, with the view where it is going: for a resize,
    // whose DOM changes in this frame
    drawNow() {
      if (!this.scene || !this.wanted || !this.started || this.lost) {
        return;
      }
      this.easing = null;
      this.scene.drive(this.stepView);
      this.scene.drawNow();
    },
    // Whether the view is on its way to where it is going
    viewEasing() {
      return Boolean(this.easing);
    },
    // Whether the scene can't move for now, a frame held for its programs
    waiting() {
      return Boolean(this.scene && this.scene.waiting());
    },
    stopView() {
      this.easing = null;
      if (this.scene) {
        this.scene.drive(null);
      }
    },
    // What is drawn at a client point: { square }, { piece }, { panel } or
    // null (pick.js), through the camera the view was last shown with: the
    // panel and the reserve where they are drawn, while the gap under the
    // board eases
    pickAt(clientX, clientY) {
      if (!this.camera || !this.targets || !this.started || this.lost) {
        return null;
      }
      const rect = this.$el.getBoundingClientRect();
      return pickScene(
        this.camera,
        [clientX - rect.left, clientY - rect.top],
        shiftTargets(this.targets, this.scene ? this.scene.panelOffset() : 0)
      );
    },
    // Whether the board is turning or flipping, while what is drawn isn't
    // yet where the targets are
    isTurning() {
      return this.turning;
    },
    // The pieces' motions just given wait for their programs (scene.js
    // waitForPrograms): their landings' sounds wait with them, and sound
    // when they land
    onMoveWaits() {
      if (this.pieceSounds) {
        this.heldSounds.push(...this.pieceSounds);
        this.pieceSounds = null;
      }
    },
    // (each as long after the motions start as it was after its move)
    onMoveStarts() {
      const held = this.heldSounds;
      this.heldSounds = [];
      player.release(held, { late: true });
    },
    // The scene's clock stands still with a frame held (programs still being
    // made), and goes on (from `back` seconds before where it stopped): the
    // landings ahead with it; or, not `seen` (3D left, the context lost, the
    // scene let go), their pieces put down unseen, and they are not heard
    onClockHeld(held, back = 0, seen = true) {
      if (held) {
        this.suspendedSounds = player.suspend(back);
      } else if (this.suspendedSounds) {
        if (seen) {
          player.resume(this.suspendedSounds, back);
        } else {
          player.dropSuspended(this.suspendedSounds);
        }
        this.suspendedSounds = null;
      }
    },
    // The motions ended unseen (3D left, the context lost, the scene let
    // go): their landings are not heard
    onMoveDropped() {
      player.drop(this.heldSounds);
      this.heldSounds = [];
    },
    // A change cut the motions before they started (a turn, a step of the
    // wheel, another game, another move taking their pieces over): their
    // pieces are put down without them, and their landings sound as they
    // were asked, as an unanimated move's do (at once, where that is past),
    // never later
    onMoveCut() {
      const held = this.heldSounds;
      this.heldSounds = [];
      player.release(held);
    },
    onSettled() {
      this.turning = false;
      this.turnSettled = true;
      this.giveLabels(this.labels);
      this.$emit("settled");
      if (this.autoOn && this.scene && !this.tierChange.pending()) {
        this.autoQualityCheck();
      }
      // A change of tier waiting for a quiet rest counts it from now
      this.tierChange.settled();
    },
    // One check of Auto (utils/quality.js autoQuality) on the moving
    // frames' intervals, the scene's since the last check unless given:
    // applies a changed tier, and stores the tier to remember. Returns the
    // check's result, or null where Auto is off. Where an engine in this
    // tab has analysed since the last check, the check is set aside
    // (`engine` true): it judges nothing, and once its intervals are as
    // many as a verdict needs, they are let go and it counts toward
    // settling. Until then they are kept, as a check with too few keeps
    // them, and the checks after are set aside too, so no frame drawn
    // while the engine ran is judged.
    autoQualityCheck(intervals) {
      if (!this.autoOn) return null;
      const list =
        intervals || (this.scene ? this.scene.motionIntervals() : []);
      if (this.engineRan || this.localEngineRunning) {
        const full = enough(list);
        this.engineRan = this.localEngineRunning || !full;
        if (full && this.scene) this.scene.clearMotionIntervals();
        const next = autoQuality(autoSession, list, { engine: true });
        autoSession = keepAuto(next);
        Object.assign(this.qualityReadout, {
          median: null,
          p75: null,
          period: null,
          verdict: "engine",
        });
        return next;
      }
      const next = autoQuality(autoSession, list);
      const { tier, remember, verdict } = next;
      autoSession = keepAuto(next);
      const measured = measure(list);
      Object.assign(this.qualityReadout, {
        tier,
        median: measured.median,
        p75: measured.p75,
        period: measured.period,
        verdict,
      });
      // The intervals a check judged are not judged again
      if (verdict !== null && this.scene) {
        this.scene.clearMotionIntervals();
      }
      if (remember !== null) {
        this.$store.dispatch("ui/SET_UI", ["board3DAutoQuality", remember]);
      }
      this.autoTier = tier;
      return next;
    },
    // The scene drawn at `tier`. Before the first frame, or while the scene
    // is lost or kept outside 3D, at once (given's precompile follows);
    // after it, where it can't be seen or felt (tiers.js createTierChange):
    // compiled while the scene draws on, applied in one task at a quiet rest
    // (no move, nothing the user does with the board (`busy`), and no Play),
    // behind Board's spinner (`compiling`) only if the compile takes long
    giveQuality(tier) {
      this.qualityReadout.tier = tier;
      if (!this.scene) return;
      if (!this.started || this.lost || !this.wanted) {
        this.tierChange.cancel();
        this.scene.setQuality(tier);
        this.qualityReadout.applied = tier;
        return;
      }
      this.tierChange.want(tier);
    },
    // The tier applied, at rest, its programs ready: drawn at once
    applyQuality(tier) {
      if (!this.scene || this.isDestroyed) return;
      this.scene.setQuality(tier);
      this.qualityReadout.applied = tier;
      if (this.started && !this.lost && this.wanted) {
        this.scene.precompile();
        this.giveSize(this.metrics);
        this.drawNow();
      }
    },
    onCompiling(on) {
      this.compiling = on;
      this.$emit("compiling", on);
    },
    // A turn that ends with the scene's leaving or loss is drawn at its end;
    // the scene says nothing of it
    forgetTurn() {
      this.turning = false;
      this.squaresTurn = null;
      this.piecesTurn = null;
    },
    // (No tier is drawn while the context is lost: the board is drawn
    // without the scene then, and what the page lays over it goes by the
    // theme again, the store's ui/sceneSurround)
    // The tier the scene draws at, for the store: none until it has drawn a
    // frame (start), nor while its context is lost or restored and not yet
    // drawn again, whatever tier is set meanwhile
    tellTierDrawn() {
      this.$store.commit(
        "ui/SET_TIER_DRAWN",
        this.started && !this.lost ? this.qualityReadout.applied : null
      );
    },
    onContextLost() {
      this.lost = true;
      this.tellTierDrawn();
      this.stopPreparing();
      this.tierChange.cancel();
      this.forgetTurn();
      this.stopView();
      this.$emit("lost");
    },
    onContextRestored() {
      this.lost = false;
      this.started = false;
      this.tellTierDrawn();
      this.parts = {};
      // Paused till its first frame, as when it was made: what it is given
      // again draws no frame into the hidden canvas, which would make every
      // program it draws with on the page's thread, before `prepare` can
      // make them off it
      this.scene.setPaused(true);
      // (a change of tier dropped as it was lost; and only the tier in use
      // compiled again)
      this.tierChange.forget();
      this.scene.setQuality(this.qualityInUse);
      this.qualityReadout.applied = this.qualityInUse;
      this.giveAll();
    },
    // Makes the scene on the canvas, and gives it everything
    make() {
      if (this.isDestroyed) return;
      try {
        this.scene = createScene(this.$el, {
          quality: this.qualityInUse,
          ...testQuality(),
          onContextLost: this.onContextLost,
          onContextRestored: this.onContextRestored,
          onSettled: this.onSettled,
          onMoveWaits: this.onMoveWaits,
          onMoveStarts: this.onMoveStarts,
          onMoveDropped: this.onMoveDropped,
          onMoveCut: this.onMoveCut,
          onClockHeld: this.onClockHeld,
        });
      } catch (error) {
        // A context was made, but the renderer couldn't be set up on it (a
        // weak or blocklisted GPU): let the context go, as without WebGL
        console.warn(error);
        this.scene = null;
        const context = this.$el.getContext("webgl2");
        const lose = context && context.getExtension("WEBGL_lose_context");
        if (lose) lose.loseContext();
      }
      if (!this.scene) {
        this.$emit("unavailable");
        return;
      }
      this.scene.setPaused(true);
      this.qualityReadout.tier = this.qualityInUse;
      this.qualityReadout.applied = this.scene.quality();
      // The developer's slow motion: the scene's clock runs that much slower
      const slow = (factor) => this.scene.setSlowMotion(factor);
      if (motionFactor() !== 1) {
        slow(motionFactor());
      }
      // Animation Speed: as many times as fast
      if (this.animationSpeed !== 1) {
        this.scene.setSpeed(this.animationSpeed);
      }
      setSceneShown(this.showing);
      // (the pieces' sounds held while a move may wait for its programs)
      setScenePreparing(() =>
        Boolean(this.scene && !this.lost && this.scene.preparing())
      );
      this.stopSlowMotion = onSlowMotion(slow);
      if (tuningEnabled()) {
        // The values saved by the tuning panel, read only while it is on
        const values = storedTuning();
        this.scene.setTuning(values);
        this.openTuning(values);
      }
      this.giveAll();
    },
    // The developer's tuning panel (SceneTuning.vue), in a chunk of its own,
    // laid over the board space's corner. It hangs on the page, not on the
    // board space: that is a stacking context of its own (isolation), so
    // nothing in it can lie above the buttons that float on the page, and on
    // a narrow screen the panel's heading is where those are
    openTuning(values) {
      import(/* webpackChunkName: "tune3d" */ "./SceneTuning.vue").then(
        ({ default: SceneTuning }) => {
          // Not after the scene has gone: the component destroyed, or the
          // canvas taken out, while the chunk loaded
          if (
            this.isDestroyed ||
            this.tuning ||
            !this.scene ||
            !this.$el.parentNode
          ) {
            return;
          }
          const scene = this.scene;
          const readout = this.qualityReadout;
          this.tuning = new Vue({
            parent: this,
            render: (h) =>
              h(SceneTuning, {
                props: {
                  // (the values under the spotlight in use: what the
                  // panel's edits lie over)
                  defaults: this.tuningBase,
                  initial: values,
                  apply: (next) => scene.setTuning(next),
                  slow: motionFactor() !== 1,
                  setSlow: setSlowMotion,
                  oldMotion: isOldMotion(),
                  setOldMotion,
                  quality: readout,
                  fillShadowsMoving: scene.fillShadowsMoving(),
                  setFillShadowsMoving: (on) => scene.setFillShadowsMoving(on),
                },
              }),
          }).$mount();
          this.tuning.$el.style.display = this.showing ? "" : "none";
          (this.$el.closest(".q-page") || this.$el.parentNode).appendChild(
            this.tuning.$el
          );
        }
      );
    },
  },
  watch: {
    qualityInUse: "giveQuality",
    localEngineRunning(running) {
      if (running) this.engineRan = true;
    },
    // The tier drawn, for what the Materials editor says of Low
    // (none until a frame is drawn at it: tellTierDrawn)
    "qualityReadout.applied": {
      handler: "tellTierDrawn",
      immediate: true,
    },
    // Auto chosen again after a tier chosen by hand starts afresh from the
    // stored tier
    "$store.state.ui.board3DQuality"(next, previous) {
      if (next === "auto" && previous !== "auto") {
        autoSession = freshAuto(this.$store.state.ui);
        this.autoTier = autoSession.tier;
      }
      this.qualityReadout.tier = this.qualityInUse;
    },
    // The scene's clock changes its rate where it is: what is under way
    // carries on from where it is drawn (boot/sound.js moves its sounds)
    animationSpeed(speed) {
      if (this.scene) this.scene.setSpeed(speed);
    },
    // A new position stepped to by the wheel (finishes): the square
    // highlights' and roads' fades end where they were going, as the 2D
    // board's finishAnimations snaps its transitions, before this flush
    // gives the new ones (so first here), which fade as ever
    "boardPly.tps"() {
      if (this.scene && !this.lost && this.finishes(this.boardPly)) {
        this.scene.finishMarks();
      }
    },
    // Paused till the first frame, which unpauses it
    wanted(wanted) {
      if (!this.scene) return;
      this.scene.setPaused(true);
      if (!wanted) {
        this.stopPreparing();
        // A change of tier under way is applied at once, before the first
        // frame back
        if (this.tierChange.pending()) {
          this.tierChange.cancel();
          this.scene.setQuality(this.qualityInUse);
          this.qualityReadout.applied = this.qualityInUse;
        }
        this.forgetTurn();
        this.stopView();
        // Back in 3D, every part is given again before the first frame and
        // `ready` (and no tier is drawn until then: tellTierDrawn)
        this.started = false;
        this.tellTierDrawn();
        this.parts = {};
      } else {
        this.giveAll();
        // The parts that were null outside 3D now have values, and their
        // watchers run in this flush, after this one: giveAll has given them
        this.entering = true;
        this.$nextTick(() => (this.entering = false));
      }
    },
    // The camera for the view shown depends on these too: shown again in the
    // next frame, still easing if it was
    metrics(metrics) {
      if (!this.wanted) return;
      this.giveSize(metrics);
      this.redrawView();
    },
    layout(layout) {
      // Before the pieces, which this moves: they follow in this flush
      const vertical = Boolean(layout && layout.vertical);
      if (vertical !== this.vertical) {
        this.vertical = vertical;
      }
      const gap = (layout && layout.gap) || 0;
      if (gap !== this.reserveGap) {
        this.reserveGap = gap;
      }
      if (!this.wanted) return;
      this.giveLayout(layout);
      this.giveCounts(this.counts);
      this.redrawView();
    },
    colors(colors, previous) {
      if (this.justGiven(previous)) return;
      this.giveTheme(colors);
      this.giveLabels(this.labels);
      this.giveCounts(this.counts);
      // Their `current` layer is in the theme's primary colour, as is the
      // last move's outline
      this.giveSquareMarks(this.squareMarks);
      this.giveOutlined(this.outlined);
      this.giveSuggestions(this.suggestions);
      this.giveEvalBar(this.evalBar);
    },
    spotlight(spotlight, previous) {
      if (!this.justGiven(previous)) this.giveSpotlight(spotlight);
    },
    materials(materials, previous) {
      if (!this.justGiven(previous)) this.giveMaterials(materials);
    },
    counts(counts, previous) {
      if (!this.justGiven(previous)) this.giveCounts(counts);
    },
    marks(marks, previous) {
      if (!this.justGiven(previous)) this.giveMarks(marks);
    },
    squareMarks(marks, previous) {
      if (!this.justGiven(previous)) this.giveSquareMarks(marks);
    },
    roads(roads, previous) {
      if (!this.justGiven(previous)) this.giveRoads(roads);
    },
    suggestions(shapes, previous) {
      if (!this.justGiven(previous)) this.giveSuggestions(shapes);
    },
    evalBar(evalBar, previous) {
      if (!this.justGiven(previous)) this.giveEvalBar(evalBar);
    },
    "$store.state.ui.board3DFadeBuriedOpacity": "giveFadedOpacity",
    // Before squares and pieces: Vue runs the watchers of one flush in the
    // order they were made
    "$store.state.ui.boardTransform"(next, previous) {
      if (!this.wanted) return;
      const turn = previous ? boardTurn(previous, next) : null;
      this.squaresTurn = turn;
      this.piecesTurn = turn;
      // Whether this turn's end has been told yet
      this.turnSettled = false;
    },
    squares(squares, previous) {
      if (!this.justGiven(previous)) this.giveSquares(squares);
    },
    flatPlaces(places, previous) {
      if (!this.justGiven(previous)) this.giveFlatPlaces(places);
    },
    pieces(pieces, previous) {
      if (!this.justGiven(previous)) this.givePieces(pieces);
    },
    outlined(ids, previous) {
      if (!this.justGiven(previous)) this.giveOutlined(ids);
    },
    // After pieces: the ply the pieces were last given for follows every
    // change of position, also one that leaves the pieces as they were, so
    // that the next step is measured from where the board is
    boardPly(ply) {
      this.piecesPly = ply;
    },
    // After pieces, so that labels for a turn wait for its end
    labels(labels, previous) {
      if (!this.justGiven(previous)) this.giveLabels(labels);
    },
    // Board looks again at what lies under a mouse held still
    targets(targets) {
      if (targets) this.$emit("targets");
    },
    view(view, previous) {
      if (!this.wanted || sameView(view, previous)) return;
      this.moveView(this.ease);
    },
    perspective() {
      if (!this.wanted) return;
      this.redrawView();
    },
    // The DOM board's transform is set here from now on, at once, to the
    // view the scene has drawn
    showing(showing) {
      setSceneShown(showing);
      if (this.tuning) {
        this.tuning.$el.style.display = showing ? "" : "none";
      }
      if (!showing) {
        this.dropOrigin();
      }
      if (!showing || !this.started || this.lost) return;
      this.showView(this.shown);
    },
  },
  mounted() {
    // Plain properties, not data: Vue must not walk three.js
    this.camera = null;
    // The px the layout was last drawn in (showView), and, while the
    // layout eases, those it began from and the ease's id; and that id
    // where the ease is the 2D board's place's alone (easeLabelsFrom)
    this.placeShown = null;
    this.placeFrom = null;
    this.placeOnly = null;
    this.placeEase = null;
    this.parts = {};
    this.started = false;
    // The compile for the first frame under way (scene.prepare's), or null
    this.preparing = null;
    // The landings' sounds (sound/player.js) asked for before the pieces
    // were last given, those of the change being given (claimed), and those
    // held while its motions wait
    this.soundsGiven = player.played;
    this.pieceSounds = null;
    this.heldSounds = [];
    // The landings ahead while the scene's clock stands still, or null
    this.suspendedSounds = null;
    // A setting the scene draws changed (its commit, before the work it
    // brings): the scene holds its clock, and the landings, until its next
    // frame. A setting it doesn't draw, or set as it was, holds nothing.
    const settings = (ui) =>
      Object.fromEntries(
        Object.keys(ui)
          .filter(drawnSetting)
          .map((key) => [key, ui[key]])
      );
    let drawn = settings(this.$store.state.ui);
    this.stopEditing = this.$store.subscribe(({ type, payload }, state) => {
      let edited = type === "ui/SET_THEME";
      if (type === "ui/SET_UI" && Array.isArray(payload)) {
        const key = payload[0];
        if (drawnSetting(key) && !sameSetting(drawn[key], state.ui[key])) {
          edited = true;
        }
      }
      if (type === "ui/SET_UI" || edited) drawn = settings(state.ui);
      if (edited && this.scene) this.scene.editing();
    });
    // A change of the game that may give pieces (before its commit, and
    // before any other subscriber's work): the scene holds its clock while
    // a piece is in flight, until its next frame
    this.stopGiving = this.$store.subscribeAction({
      before: ({ type }) => {
        if (PIECE_ACTIONS.has(type) && this.scene) this.scene.givingPieces();
      },
    });
    this.lost = false;
    // On in the flush that comes back to 3D
    this.entering = false;
    // The view as shown, and the easing toward `view`: { from, start }, with
    // start on the scene's clock, or null
    this.shown = null;
    this.easing = null;
    // Whether the frame it came to rest in is drawn (stepView)
    this.viewRested = false;
    // Board.vue's own perspective, while the DOM is given another (setDepth)
    this.ownDepth = null;
    // The turn waiting to be given with the squares and with the pieces, and
    // whether one is being drawn
    this.squaresTurn = null;
    this.piecesTurn = null;
    this.turning = false;
    this.turnSettled = false;
    // The game and size of board the pieces were last given for, and the
    // ply (boardPly's), which follows the position
    this.piecesGame = null;
    this.piecesPly = null;
    // Whether the pieces were last given for the vertical layout
    this.piecesVertical = null;
    // How many squares the move being made by taps had reached, when the
    // pieces were last given
    this.piecesHand = 0;
    this.piecesFrom = null;
    // Whether a change of tier is being compiled behind the spinner, and
    // the changes of tier (tiers.js createTierChange)
    this.compiling = false;
    this.tierChange = createTierChange({
      inUse: () => this.scene.quality(),
      atRest: () => this.scene.atRest(),
      busy: () => this.busy(),
      stepping: () => this.$store.state.ui.playing,
      compile: (tier) => this.scene.compileQuality(tier),
      parallel: () => this.scene.parallelCompile(),
      apply: (tier) => this.applyQuality(tier),
      onCompiling: this.onCompiling,
    });
    this.isDestroyed = false;
    this.tuning = null;
    this.stopSlowMotion = null;
    this.makeFrame = null;
    // Where the browser compiles nothing in parallel, making the scene holds
    // the page up: Board's spinner first (`blocking`), painted (a frame for
    // it to be drawn, and the next to know it has been)
    const context = sceneContext(this.$el, testQuality());
    if (context && !context.getExtension("KHR_parallel_shader_compile")) {
      this.$emit("blocking");
      this.makeFrame = requestAnimationFrame(() => {
        this.makeFrame = requestAnimationFrame(() => {
          this.makeFrame = null;
          this.make();
        });
      });
      return;
    }
    this.make();
  },
  beforeDestroy() {
    this.$store.commit("ui/SET_TIER_DRAWN", null);
    this.isDestroyed = true;
    cancelAnimationFrame(this.makeFrame);
    this.stopPreparing();
    this.tierChange.cancel();
    if (this.stopSlowMotion) {
      this.stopSlowMotion();
      this.stopSlowMotion = null;
    }
    setSceneShown(false);
    setScenePreparing(null);
    this.stopEditing();
    this.stopGiving();
    this.dropOrigin();
    if (this.tuning) {
      this.tuning.$el.remove();
      this.tuning.$destroy();
      this.tuning = null;
    }
    this.stopView();
    if (this.scene) {
      // The canvas is going away, and its context with it
      this.scene.dispose({ releaseContext: true });
    }
  },
};
</script>
