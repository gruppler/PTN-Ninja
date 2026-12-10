<template>
  <div
    class="board-space absolute-fit"
    :class="{ 'board-3D': board3D, orthographic }"
    :style="{
      perspective,
      '--board-size': config.size,
      '--square-size': `calc(${squareSize || 100}px / ${config.size})`,
      '--board-size-grid': config.size + 'fr',
    }"
    v-touch-pan.prevent.mouse="board3D ? rotateBoard : null"
    @click.right.self.prevent="resetBoardRotation"
    @wheel="scroll"
    ref="wrapper"
  >
    <div
      ref="container"
      class="board-container"
      :class="{
        [style]: true,
        ['size-' + config.size]: true,
        ['turn-' + turn]: true,
        'no-animations': disableAnimations,
        'show-turn-indicator': $store.state.ui.turnIndicator,
        'show-move-number': $store.state.ui.moveNumber,
        'highlight-squares': $store.state.ui.highlightSquares,
        highlighter: isHighlighting,
        annotating: isAnnotating,
        'show-unplayed-pieces': $store.state.ui.unplayedPieces,
        eog: position.isGameEnd && !position.isGameEndDefault,
        flatwin: position.isGameEndFlats,
        'pieces-selected': selected.pieces.length > 0,
        'rotate-1': transform[0] === 1,
        'rotate-2': transform[0] === 2,
        'rotate-3': transform[0] === 3,
        flip: transform[1] === 1,
        scrubbing: scrubbingBar,
        rotating,
        resizing,
        horizontal: !isVertical,
        vertical: isVertical,
      }"
      :style="{
        width,
        transform: CSS3DTransform,
        'margin-top': topDeadSpace ? topDeadSpace + 'px' : 'auto',
        'margin-bottom': 'auto',
      }"
      @click.right.self.prevent="resetBoardRotation"
      v-shortkey="disableHotkeys ? null : activeHotkeys"
      @shortkey="shortkey"
    >
      <GameTimer v-if="showGameTimer" />
      <TurnIndicator :hide-names="hideNames" />

      <div v-if="showMoveNumber" class="move-number-container">
        <span v-if="showMoveNumber" class="move-number"
          >&nbsp;&nbsp;{{ moveNumber }}.&nbsp;</span
        >
        <span
          v-if="$store.state.ui.evalText && evaluationText"
          class="eval-text"
          :class="{ absolute: showMoveNumber }"
          >{{ evaluationText.slice(0, 6) }}</span
        >
      </div>

      <div
        class="unplayed-bg all-pointer-events"
        :class="{ vertical: isVertical, horizontal: !isVertical }"
        @click.self="dropPiece"
        @click.right.prevent
        @touchstart.stop
        @mousedown.stop
      >
        <div
          v-if="showEvaluation && boardEvalWdl"
          @click.self="dropPiece"
          class="evaluation"
        >
          <WdlBar
            :wdl="boardEvalWdl"
            :evaluation="evaluation"
            :mode="boardEvalBarMode"
            :direction="isVertical ? 'row' : 'column'"
            :reverse="!isVertical"
          />
        </div>
      </div>

      <div
        class="board relative-position all-pointer-events"
        @touchstart.stop
        @mousedown.stop
        @pointerdown="annotationStart"
        @pointermove="annotationMove"
      >
        <div class="squares absolute-fit column reverse-wrap">
          <Square
            v-for="(coord, order) in squares"
            :key="coord"
            :coord="coord"
            :style="{ '--order': order }"
          />
        </div>
        <div class="pieces absolute-fit no-pointer-events">
          <Piece
            v-for="(piece, id) in board.pieces"
            :key="id"
            :ref="id"
            :id="id"
          />
        </div>
        <AnalysisOverlay />
        <AnnotationOverlay :preview="arrowPreview" />
        <q-resize-observer class="absolute-fit" @resize="resizeSquare" />
      </div>

      <div
        v-if="$store.state.ui.axisLabels && !$store.state.ui.axisLabelsSmall"
        class="y-axis column reverse no-pointer-events"
      >
        <div v-for="y in yAxis" :key="y">
          {{ y }}
        </div>
      </div>

      <div
        v-if="$store.state.ui.axisLabels && !$store.state.ui.axisLabelsSmall"
        class="x-axis row items-end no-pointer-events"
        @click.right.prevent
      >
        <div v-for="x in xAxis" :key="x">{{ x }}</div>
      </div>

      <q-resize-observer class="absolute-fit" @resize="resizeBoard" />
    </div>
  </div>
</template>

<script>
import AnalysisOverlay from "./AnalysisOverlay";
import AnnotationOverlay from "./AnnotationOverlay";
import GameTimer from "./GameTimer";
import Piece from "./Piece";
import Square from "./Square";
import TurnIndicator from "./TurnIndicator";
import WdlBar from "../WdlBar";
import { HOTKEYS } from "../../keymap";
import { isModalRoute } from "../../utils/seamlessDialogs";
import { normalizeWDL } from "../../bots/wdl";
import {
  computePlyEvalSuffix,
  getActiveEvalDisplaySource,
  getEvalNumberOrder,
  getSelectedSuggestionForTps,
} from "../../utils/evalDisplaySource";

import { forEach, isEqual, omit, throttle } from "lodash";
import { wheelDeltaY } from "../../utilities";
import { EMK, boardWidth } from "./boardSize";
import {
  boardTogglesLength,
  fullscreenCapable,
  shownBoardToggles,
} from "../controls/boardToggles";
import {
  arrowKey,
  arrowTouchesSquare,
  isArrowModifier,
  isSecondaryClick,
  snapToOrthogonal,
} from "../../utils/annotations";

// How long a position change animates: $transition-duration in
// src/css/quasar.variables.scss, and a little more, since a transition only
// starts once the board has drawn
const ANIMATION_MS = 350;
const MAX_ANGLE = 30;
const ROTATE_SENSITIVITY = 3;
// How long a space that keeps changing size (a window dragged without a
// pause) waits before the board takes its size anyway, in ms: longer than
// a drawer's slide, so that a drawer still takes one pass
const SPACE_WAIT_MAX = 200;
const BOARD_DEAD_SPACE_MD = 36;
const BOARD_DEAD_SPACE_SM = 28;
const BOARD_TOGGLES_HEIGHT_MD = 44;
const BOARD_TOGGLES_HEIGHT_SM = 34;

// 1em ≈ EMK * boardTrackWidth (derived from font-size formula)
// font-size = min(30px, squareSize * 0.21875 * boardSize / 5)
// squareSize ≈ boardTrackWidth / boardSize
// => font-size ≈ boardTrackWidth * 0.04375 (EMK, from ./boardSize)

export default {
  name: "Board",
  components: {
    AnalysisOverlay,
    AnnotationOverlay,
    GameTimer,
    Square,
    Piece,
    TurnIndicator,
    WdlBar,
  },
  props: {
    hideNames: Boolean,
  },
  data() {
    return {
      size: null,
      space: null,
      squareSize: null,
      scale: 1,
      x: 0,
      y: 0,
      deltaY: 0,
      annotating: null,
      arrowPreview: null,
      rotating: false,
      // Shift held while scrolling steps half a ply at a time
      isHalfStepScroll: false,
      // Scrolling sets the shared scrubbing flag too, but keeps animating
      isWheelScrubbing: false,
      // A wheel step of several plies drawing those before its last at once
      // (wheelStep)
      skippingPlies: false,
      // When the last position change began animating, to tell whether it
      // still is (finishAnimations)
      animatedAt: 0,
      prevBoardRotation: null,
      boardRotation: this.$store.state.ui.boardRotation,
      zoomFitTimer: null,
      hotkeys: HOTKEYS.MOVES,
      // On for the update that gives the board its new space, whose size
      // and place it takes at once, without a transition
      resizing: false,
      // The window's height that the perspective is worked out from: the
      // screen's, taken with the space's size, so that the board's
      // perspective changes with its size and place, in the same pass
      screenHeight: this.$q.screen.height,
    };
  },
  computed: {
    board() {
      return this.$store.state.game.board;
    },
    squares() {
      return Object.keys(this.$store.state.game.board.squares).sort().reverse();
    },
    config() {
      return this.$store.state.game.config;
    },
    transform() {
      return this.$store.state.ui.boardTransform;
    },
    scrubbing() {
      return this.$store.state.ui.scrubbing;
    },
    // Dragging the scrub bar, which moves through positions too fast to
    // animate each one
    scrubbingBar() {
      return this.scrubbing && !this.isWheelScrubbing;
    },
    scrollThreshold() {
      return this.$store.state.ui.scrollThreshold;
    },
    disableAnimations() {
      return (
        !this.$store.state.ui.animateBoard ||
        this.scrubbingBar ||
        this.skippingPlies
      );
    },
    // In an embed, Esc and Enter are left for the host when they would do
    // nothing here
    activeHotkeys() {
      if (!this.$store.state.ui.embed || this.selected.pieces.length) {
        return this.hotkeys;
      }
      return omit(
        this.hotkeys,
        this.$store.state.game.hoveredSquare
          ? ["cancelMove"]
          : ["cancelMove", "selectDropAll"]
      );
    },
    disableHotkeys() {
      const $gameSelector =
        this.$parent.$parent.$parent.$parent.$refs.gameSelector;
      return (
        this.isDialogOpen ||
        this.isAnnotating ||
        this.isEditingTPS ||
        this.$store.state.ui.disableBoard ||
        ($gameSelector &&
          $gameSelector.$refs.select &&
          $gameSelector.$refs.select.menu)
      );
    },
    cols() {
      return "abcdefgh".substring(0, this.config.size).split("");
    },
    rows() {
      return "12345678".substring(0, this.config.size).split("");
    },
    yAxis() {
      let axis =
        this.transform[0] % 2 ? this.cols.concat() : this.rows.concat();
      if (this.transform[0] === 1 || this.transform[0] === 2) {
        axis.reverse();
      }
      return axis;
    },
    xAxis() {
      let axis =
        this.transform[0] % 2 ? this.rows.concat() : this.cols.concat();
      if (
        this.transform[1]
          ? this.transform[0] === 0 || this.transform[0] === 1
          : this.transform[0] === 2 || this.transform[0] === 3
      ) {
        axis.reverse();
      }
      return axis;
    },
    position() {
      return this.$store.state.game.position;
    },
    ptn() {
      return this.$store.state.game.ptn;
    },
    showEvaluation() {
      return this.$store.state.ui.showEval && this.$store.state.ui.boardEvalBar;
    },
    evaluation() {
      // First check for override from SET_EVAL (e.g., from live analysis)
      if (this.$store.state.game.evaluation !== null) {
        return this.$store.state.game.evaluation;
      }

      const tps = this.position.tps;

      return this.$store.getters["game/evaluationForTps"](tps);
    },
    boardEvalNumberOrder() {
      return getEvalNumberOrder(this.$store.state.analysis?.evalType);
    },
    boardEvalBarMode() {
      const analysis = this.$store.state.analysis;
      if (!analysis) {
        // Embed mode: the `analysis` Vuex module isn't registered. Match the
        // PTN analysis panel, which renders WDL-style bars whenever a WDL can
        // be derived (real or sigmoid-synthesized from the evaluation).
        return this.boardEvalWdl ? "wdl" : "single";
      }

      const tps = this.position.tps;
      const suggestion = getSelectedSuggestionForTps({
        analysis,
        tps,
        currentTps: this.$store.state.game.position.tps,
        getSuggestionsForTps: this.$store.getters["game/suggestions"],
      });
      const activeDisplaySource = getActiveEvalDisplaySource({
        analysisSource: analysis.analysisSource,
        suggestion,
        evaluation: this.evaluation,
        rawWdl: normalizeWDL(suggestion && suggestion.wdl, this.evaluation),
        evalNumberOrder: this.boardEvalNumberOrder,
      });

      return activeDisplaySource === "wdl" ? "wdl" : "single";
    },
    boardEvalWdl() {
      const evalOverride = this.$store.state.game.evaluation;
      const wdlOverride = this.$store.state.game.evaluationWDL;
      if (wdlOverride !== null || evalOverride !== null) {
        return normalizeWDL(wdlOverride, evalOverride);
      }

      const tps = this.position.tps;
      const wdlForTps = this.$store.getters["game/wdlForTps"];
      if (wdlForTps) {
        const wdl = wdlForTps(tps);
        if (wdl) {
          return wdl;
        }
      }
      return normalizeWDL(
        null,
        this.$store.getters["game/evaluationForTps"](tps)
      );
    },
    evaluationText() {
      const ply = this.position.boardPly
        ? this.$store.state.game.ptn.allPlies[this.position.boardPly.id]
        : null;
      if (!ply) return null;

      // In embed mode the analysis module isn't registered; fall back to the
      // pure helper which still renders tak/tinue and manual ?/! marks.
      const getSuffix = this.$store.getters["analysis/plyEvalSuffix"];
      const suffix = getSuffix ? getSuffix(ply) : computePlyEvalSuffix(ply, {});
      return suffix || null;
    },
    selected() {
      return this.$store.state.game.selected;
    },
    style() {
      return this.$store.state.ui.theme.boardStyle;
    },
    moveNumber() {
      if (this.$store.state.game.editingTPS) {
        return this.$store.state.ui.firstMoveNumber;
      } else {
        return this.position.boardPly
          ? this.$store.state.game.ptn.allPlies[this.position.boardPly.id]
              .linenum.number
          : this.$store.state.game.position.move.linenum.number;
      }
    },
    showMoveNumber() {
      return this.$store.state.ui.moveNumber;
    },
    hasClockData() {
      return (
        this.$store.state.game.config?.gameTime1 !== undefined ||
        this.$store.state.game.config?.gameTime2 !== undefined ||
        this.$store.getters["game/hasClockNotes"]
      );
    },
    // When the turn indicator is showing and flat counts are hidden, the
    // clocks are rendered inline inside the turn indicator instead of in
    // their own row above the board. The `gameTimer` UI flag hides the
    // clocks entirely.
    showGameTimer() {
      if (!this.hasClockData) return false;
      if (!this.$store.state.ui.gameTimer) return false;
      const inlineInTurnIndicator =
        this.$store.state.ui.turnIndicator && !this.$store.state.ui.flatCounts;
      return !inlineInTurnIndicator;
    },
    turn() {
      return this.$store.state.game.editingTPS !== undefined
        ? this.$store.state.ui.selectedPiece.color
        : this.position.turn;
    },
    boardPly() {
      return this.board.ply;
    },
    board3D() {
      return this.$store.state.ui.board3D;
    },
    // A perspective of 0 draws the board without one
    orthographic() {
      return this.$store.state.ui.perspective === 0;
    },
    perspective() {
      const factor = 1 - this.$store.state.ui.perspective / 10;
      return this.screenHeight * Math.pow(3, factor) + "px";
    },
    // Static aspect ratio computed from grid structure and stable settings.
    // All proportional to the board track width (B), using EMK for em units.
    // This avoids any dependency on rendered size (this.size), breaking
    // feedback loops between width ↔ size ↔ ratio.
    staticRatio() {
      const S = this.config.size;
      const axisLabels =
        this.$store.state.ui.axisLabels &&
        !this.$store.state.ui.axisLabelsSmall;
      const showUnplayed = this.$store.state.ui.unplayedPieces;
      const showTurn = this.$store.state.ui.turnIndicator;
      const showMoveNum = this.showMoveNumber;
      const showTimer = this.showGameTimer;

      // Width components (in units of B)
      const yAxisW = axisLabels ? 1.5 * EMK : 0;
      const boardW = 1;
      const unplayedHW = showUnplayed && !this.isVertical ? 1.75 / S : 0;
      const totalW = yAxisW + boardW + unplayedHW;

      // Height components (in units of B)
      const timerH = showTimer ? 1.75 * EMK : 0;
      const turnH = showTurn ? 2.25 * EMK : 0;
      const moveNumH = showMoveNum ? 1.75 * EMK : 0;
      const axisH = axisLabels ? 1.5 * EMK : 0;

      let row1H, row2H;
      if (this.isVertical || !showUnplayed) {
        // Move-number in row 1 (col 2)
        row1H = Math.max(timerH, moveNumH);
        row2H = turnH;
      } else {
        // Horizontal with unplayed: move-number in row 2 (col 3)
        // Special case: timer moves to row 2 when !showTurn && showMoveNum
        const timerInRow2 = showTimer && showMoveNum && !showTurn;
        if (timerInRow2) {
          row1H = 0;
          row2H = Math.max(timerH, moveNumH, turnH);
        } else {
          row1H = timerH;
          row2H = Math.max(turnH, moveNumH);
        }
      }

      const boardH = 1;
      const unplayedVH = showUnplayed && this.isVertical ? 1 / S : 0;
      const totalH = row1H + row2H + boardH + unplayedVH + axisH;

      return totalW / totalH;
    },
    // Estimated board dimensions from space and staticRatio only.
    // Uses raw space (no topDeadSpace subtraction) to avoid circular deps.
    estimatedBoardWidth() {
      if (!this.space) return 0;
      const ratio = this.staticRatio;
      const spaceAspect = this.space.width / this.space.height;
      if (spaceAspect < ratio) {
        // Width-constrained
        return this.space.width;
      }
      // Height-constrained
      return this.space.height * ratio;
    },
    estimatedBoardHeight() {
      if (!this.space) return 0;
      return this.estimatedBoardWidth / this.staticRatio;
    },
    isPortrait() {
      return this.space && this.space.width - this.estimatedBoardWidth < 136;
    },
    isVertical() {
      return (
        this.$store.state.ui.verticalLayout &&
        (!this.$store.state.ui.verticalLayoutAuto ||
          (this.space && this.space.width < this.space.height))
      );
    },
    isSmallToggles() {
      if (
        this.$q.screen.height >= this.$q.screen.sizes.sm &&
        this.$q.screen.width >= this.$q.screen.sizes.sm
      ) {
        return false;
      }
      // Small screen — check if md toggles still fit
      if (!this.space) return true;
      const vGap = this.space.height - this.estimatedBoardHeight;
      const hGap = (this.space.width - this.estimatedBoardWidth) / 2;
      // A column beside the board that is too tall for the space in md, but
      // not in sm: sm, rather than a row that takes room from the board
      if (
        hGap >= BOARD_TOGGLES_HEIGHT_MD &&
        boardTogglesLength(this.toggleCount, false) > this.space.height &&
        boardTogglesLength(this.toggleCount, true) <= this.space.height
      ) {
        return true;
      }
      return (
        vGap < BOARD_TOGGLES_HEIGHT_MD &&
        hGap < boardTogglesLength(this.toggleCount, false)
      );
    },
    // How many buttons BoardToggles shows over the board
    toggleCount() {
      return shownBoardToggles(
        this.$store.state,
        this.$store.getters["game/disabledOptions"],
        fullscreenCapable(this.$q)
      ).length;
    },
    topDeadSpace() {
      // No buttons, nothing to make room for
      if (!this.toggleCount) return 0;
      if (!this.space) {
        return this.isSmallToggles
          ? BOARD_TOGGLES_HEIGHT_SM
          : BOARD_TOGGLES_HEIGHT_MD;
      }
      const toggleH = this.isSmallToggles
        ? BOARD_TOGGLES_HEIGHT_SM
        : BOARD_TOGGLES_HEIGHT_MD;
      const ratio = this.staticRatio;
      const spaceAspect = this.space.width / this.space.height;
      if (ratio >= spaceAspect) {
        // Width-constrained: the board doesn't fill the height, and the
        // toggles fit above it if half the space it leaves (above the
        // centered board) is as tall as they are. The board is as wide as
        // the space less the padding width() takes off.
        const boardHeight =
          (this.space.width - Math.max(32, this.space.width * 0.1)) / ratio;
        const gap = (this.space.height - boardHeight) / 2;
        return gap >= toggleH ? 0 : toggleH;
      }
      // Height-constrained: if toggles fit beside the board, no top space
      if (this.toggleLayout === "column") return 0;
      // Row layout: reserve the actual toggle height
      return toggleH;
    },
    // Toggle button layout: column only when the horizontal gap fits a
    // button, and the space's height the whole column of them
    toggleLayout() {
      if (!this.space) return "row";
      const hGap = (this.space.width - this.estimatedBoardWidth) / 2;
      const toggleW = this.isSmallToggles
        ? BOARD_TOGGLES_HEIGHT_SM
        : BOARD_TOGGLES_HEIGHT_MD;
      if (
        hGap >= toggleW &&
        boardTogglesLength(this.toggleCount, this.isSmallToggles) <=
          this.space.height
      ) {
        return "column";
      }
      return "row";
    },
    width() {
      if (this.space && this.size) {
        const spaceHeight = this.space.height - this.topDeadSpace;
        const spaceAspect = this.space.width / spaceHeight;
        const boardAspect = this.staticRatio;
        const widthBound = this.space.width;
        const heightBound = spaceHeight * boardAspect;
        let width;
        let padding;
        if (spaceAspect < boardAspect) {
          // Width-constrained
          width = widthBound;
          padding = Math.max(32, width * 0.1);
        } else {
          // Height-constrained
          width = heightBound;
          padding = Math.max(32 * boardAspect, width * 0.1);
        }
        return Math.max(width - padding, 10) + "px";
      } else {
        return "80%";
      }
    },
    CSS3DTransform() {
      const x = this.boardRotation[0];
      const y = this.boardRotation[1];
      const magnitude = Math.sqrt(x * x + y * y);
      const scale = this.scale;
      const translate = `${this.x}px, ${this.y}px`;

      const rotateZ = -x * y * MAX_ANGLE * 1.5 + "deg";

      const rotate3d = [y, x, 0, magnitude * MAX_ANGLE + "deg"].join(",");

      return this.board3D
        ? `translate(${translate}) scale(${scale}) rotateZ(${rotateZ}) rotate3d(${rotate3d})`
        : "";
    },
    isDialogOpen() {
      return isModalRoute(this.$route);
    },
    isHighlighting() {
      return this.$store.state.game.highlighterEnabled;
    },
    isDrawingArrows() {
      return this.$store.state.game.arrowsEnabled;
    },
    isAnnotating() {
      return this.isHighlighting || this.isDrawingArrows;
    },
    positionKey() {
      const position = this.$store.state.game.position;
      return position ? `${position.plyID}:${position.plyIsDone}` : "";
    },
    isEditingTPS() {
      return this.$store.state.game.editingTPS !== undefined;
    },
  },
  methods: {
    // As Lichess does, while scrolling (`finish`): a new position arriving
    // while the last one is still animating ends that animation where it was
    // going, then animates the new one from there. Otherwise what still
    // moves goes on from where it is drawn. Turning transitions off ends
    // them at their final values, but only once the browser applies the
    // class, so a layout read in between makes it do so now (waiting a tick
    // wouldn't: the browser only looks at styles when it next draws, and
    // the class would be gone).
    finishAnimations(finish) {
      const now = performance.now();
      const container = this.$refs.container;
      if (
        finish &&
        container &&
        !this.disableAnimations &&
        now - this.animatedAt < ANIMATION_MS
      ) {
        container.classList.add("finishing");
        void container.offsetWidth;
        container.classList.remove("finishing");
      }
      this.animatedAt = now;
    },
    shortkey({ srcKey }) {
      if (srcKey === "cancelMove") {
        // Esc outside a drawing mode also discards the scratch layer drawn
        // with the Shift/Ctrl (Cmd on macOS) modifiers
        this.$store.dispatch("game/CLEAR_TEMP_ANNOTATIONS");
        this.$store.dispatch("game/CANCEL_MOVE");
      } else {
        const count = srcKey.slice(10).toLowerCase();
        const square =
          this.$store.state.game.selected.moveset.length > 1
            ? this.$store.getters["ui/nextNeighbor"]()
            : this.$store.state.game.hoveredSquare;
        if (square !== null) {
          this.$store.dispatch("game/SELECT_DROP_PIECES", { square, count });
        }
      }
    },
    coordFromTarget(target) {
      const square =
        target && target.closest ? target.closest("[data-coord]") : null;
      return square ? square.dataset.coord : null;
    },
    coordFromPoint(x, y) {
      if (typeof x !== "number" || typeof y !== "number") {
        return null;
      }
      return this.coordFromTarget(document.elementFromPoint(x, y));
    },
    currentHighlighterColor() {
      return (
        this.$store.state.ui.highlighterColor ||
        this.$store.state.ui.theme.colors.primary
      );
    },
    currentArrowColor() {
      return (
        this.$store.state.ui.arrowColor ||
        this.$store.state.ui.theme.colors.primary
      );
    },

    // Modifier keys win over the active mode: Shift always highlights and
    // Ctrl (Cmd on macOS) always draws arrows. They draw into the temporary
    // layer that is discarded when the position changes — unless the
    // matching mode is already on, in which case the modifier is redundant
    // and shouldn't quietly downgrade the stroke to a temporary one.
    annotationTool(event) {
      // Embedded boards only draw inside a mode, which the embed can't enable
      const modifiers = !this.$store.state.ui.embed;
      if (modifiers && isArrowModifier(event)) {
        return {
          tool: "arrow",
          layer: this.isDrawingArrows ? "persistent" : "temp",
          color: this.currentArrowColor(),
        };
      }
      if (modifiers && event.shiftKey) {
        return {
          tool: "highlight",
          layer: this.isHighlighting ? "persistent" : "temp",
          color: this.currentHighlighterColor(),
        };
      }
      if (this.isDrawingArrows) {
        return {
          tool: "arrow",
          layer: "persistent",
          color: this.currentArrowColor(),
        };
      }
      if (this.isHighlighting) {
        return {
          tool: "highlight",
          layer: "persistent",
          color: this.currentHighlighterColor(),
        };
      }
      return null;
    },

    setSquares(layer, squares) {
      if (layer === "temp") {
        this.$store.dispatch("game/SET_TEMP_ANNOTATIONS", { squares });
      } else {
        this.$store.dispatch("game/SET_HIGHLIGHTER_SQUARES", squares);
      }
    },
    setArrows(layer, arrows) {
      if (layer === "temp") {
        this.$store.dispatch("game/SET_TEMP_ANNOTATIONS", { arrows });
      } else {
        this.$store.dispatch("game/SET_HIGHLIGHTER_ARROWS", arrows);
      }
    },
    squaresOf(layer) {
      return layer === "temp"
        ? this.$store.state.game.tempHighlighterSquares
        : this.$store.state.game.highlighterSquares;
    },
    arrowsOf(layer) {
      return layer === "temp"
        ? this.$store.state.game.tempHighlighterArrows
        : this.$store.state.game.highlighterArrows;
    },
    highlightColorAt(coord) {
      return this.$store.getters["game/visibleHighlighterSquares"][coord];
    },

    // Persistent annotations are hidden outside the drawing modes, and hidden
    // annotations are never touched by drawing or erasing.
    visibleLayers() {
      return this.isAnnotating ? ["persistent", "temp"] : ["temp"];
    },
    otherLayer(layer) {
      const other = layer === "temp" ? "persistent" : "temp";
      return this.visibleLayers().includes(other) ? other : null;
    },
    // A square carries at most one highlight, so drawing into one layer
    // clears whatever the other layer had there. Same idea for arrows below:
    // the newest stroke wins rather than stacking on the older one.
    paintSquare(layer, coord, color) {
      const other = this.otherLayer(layer);
      if (other && coord in this.squaresOf(other)) {
        const next = { ...this.squaresOf(other) };
        delete next[coord];
        this.setSquares(other, next);
      }
      const squares = { ...this.squaresOf(layer) };
      if (squares[coord] === color) {
        return;
      }
      squares[coord] = color;
      this.setSquares(layer, squares);
    },
    // Erasing ignores layers - whatever is under the cursor goes.
    eraseSquare(coord) {
      this.visibleLayers().forEach((layer) => {
        const squares = this.squaresOf(layer);
        if (coord in squares) {
          const next = { ...squares };
          delete next[coord];
          this.setSquares(layer, next);
        }
      });
    },
    eraseArrowsAt(coord) {
      const size = this.config.size;
      this.visibleLayers().forEach((layer) => {
        const arrows = this.arrowsOf(layer);
        const kept = arrows.filter(
          (arrow) => !arrowTouchesSquare(arrow, coord, size)
        );
        if (kept.length !== arrows.length) {
          this.setArrows(layer, kept);
        }
      });
    },
    // Drawing an arrow that already exists in the same color removes it,
    // which is also how touch devices (with no right-click) erase arrows.
    // Drawing it in another color recolors it.
    addArrow(layer, from, to, color) {
      const key = arrowKey(from, to);
      const isMatch = (a) => arrowKey(a.from, a.to) === key;
      const other = this.otherLayer(layer);
      if (other) {
        const otherArrows = this.arrowsOf(other);
        const existing = otherArrows.find(isMatch);
        if (existing) {
          this.setArrows(
            other,
            otherArrows.filter((a) => !isMatch(a))
          );
          if (existing.color === color) {
            return;
          }
        }
      }
      const arrows = this.arrowsOf(layer);
      const index = arrows.findIndex(isMatch);
      if (index >= 0) {
        if (arrows[index].color === color) {
          this.setArrows(
            layer,
            arrows.filter((a, i) => i !== index)
          );
          return;
        }
        const next = arrows.concat();
        next[index] = { from, to, color };
        this.setArrows(layer, next);
      } else {
        this.setArrows(layer, arrows.concat([{ from, to, color }]));
      }
    },

    annotationStart(event) {
      if (!event) {
        return;
      }
      if (this.annotating) {
        // Right-clicking mid-drag abandons the arrow instead of finalizing it
        if (isSecondaryClick(event)) {
          this.cancelArrowDraw();
        }
        return;
      }
      const coord = this.coordFromTarget(event.target);
      if (!coord) {
        return;
      }
      const mode = this.annotationTool(event);
      if (!mode) {
        return;
      }
      // Without this the whole drag is delivered to the starting square, so
      // we would never learn which square the pointer ends up on.
      if (
        event.target.hasPointerCapture &&
        event.target.hasPointerCapture(event.pointerId)
      ) {
        event.target.releasePointerCapture(event.pointerId);
      }

      const isTouch = event.pointerType === "touch";
      // Touch has no second button, so it can only ever draw.
      const erasing = !isTouch && isSecondaryClick(event);
      if (!isTouch && event.button !== 0 && event.button !== 2) {
        return;
      }

      this.annotating = {
        ...mode,
        erasing,
        isTouch,
        from: coord,
      };
      window.addEventListener("pointerup", this.annotationEnd);
      window.addEventListener("pointercancel", this.annotationEnd);
      window.addEventListener("mousedown", this.annotationChord, true);

      if (mode.tool === "highlight") {
        if (isTouch) {
          // Match the highlighter's existing touch behavior: the first
          // square decides whether the whole drag paints or erases.
          this.annotating.erasing = this.highlightColorAt(coord) === mode.color;
        }
        this.applyHighlightAt(coord);
      } else if (erasing) {
        this.eraseAnnotationsAt(coord);
      } else {
        this.arrowPreview = null;
      }
    },

    // Mouse events fire on every button press, including one made while
    // another button is already held, so this catches the right-click that
    // abandons an in-progress arrow.
    annotationChord(event) {
      if (event && event.button === 2) {
        this.cancelArrowDraw();
      }
    },
    // Abandons an in-progress arrow: the preview vanishes at once and the
    // release that follows draws nothing, so a new drag has to be started.
    cancelArrowDraw() {
      const session = this.annotating;
      if (
        session &&
        !session.cancelled &&
        session.tool === "arrow" &&
        !session.erasing
      ) {
        session.cancelled = true;
        this.arrowPreview = null;
      }
    },

    annotationMove(event) {
      if (!this.annotating || !event) {
        return;
      }
      // A chorded press fires pointermove rather than pointerdown, so the
      // right button showing up in the bitmask mid-drag is the same signal.
      if (event.buttons & 2) {
        this.cancelArrowDraw();
      }
      if (this.annotating.cancelled) {
        return;
      }
      const coord = this.coordFromTarget(event.target);
      const session = this.annotating;

      if (session.tool === "highlight") {
        if (coord) {
          this.applyHighlightAt(coord);
        }
        return;
      }

      if (session.erasing) {
        if (coord) {
          this.eraseAnnotationsAt(coord);
        }
        return;
      }

      // Drawing an arrow: preview it until the pointer is released
      const target = coord ? snapToOrthogonal(session.from, coord) : null;
      if (target) {
        this.arrowPreview = {
          from: session.from,
          to: target,
          color: session.color,
        };
      } else {
        this.arrowPreview = null;
      }
    },

    // A pointerup is followed by a click/contextmenu, and Square only knows
    // to ignore those while a modifier is still held. Letting go of Shift or
    // Ctrl before the mouse button would otherwise land a real move on the
    // square we just drew on, so swallow the trailing event outright.
    suppressNextClick() {
      const suppress = (e) => {
        e.stopPropagation();
        e.preventDefault();
        cleanup();
      };
      const cleanup = () => {
        window.removeEventListener("click", suppress, true);
        window.removeEventListener("contextmenu", suppress, true);
      };
      window.addEventListener("click", suppress, true);
      window.addEventListener("contextmenu", suppress, true);
      setTimeout(cleanup, 0);
    },

    annotationEnd(event) {
      const session = this.annotating;
      if (session && session.cancelled && event && event.buttons) {
        return;
      }
      this.annotating = null;
      this.arrowPreview = null;
      window.removeEventListener("pointerup", this.annotationEnd);
      window.removeEventListener("pointercancel", this.annotationEnd);
      window.removeEventListener("mousedown", this.annotationChord, true);

      if (!session) {
        return;
      }
      this.suppressNextClick();

      if (session.cancelled || session.tool !== "arrow" || session.erasing) {
        return;
      }
      const coord = event
        ? this.coordFromPoint(event.clientX, event.clientY)
        : null;
      if (!coord) {
        return;
      }
      const target = snapToOrthogonal(session.from, coord);
      if (target) {
        this.addArrow(session.layer, session.from, target, session.color);
      } else if (this.highlightColorAt(coord) === session.color) {
        // Clicking a highlight that already matches the selected color clears
        // it — and only it, so arrows touching this square survive.
        this.eraseSquare(coord);
      } else {
        // A click with no drag can't be an arrow, so treat it as a quick
        // one-off highlight in the arrow's color. On an existing highlight of
        // some other color this recolors it; clicking again then removes it.
        this.paintSquare(session.layer, coord, session.color);
      }
    },

    applyHighlightAt(coord) {
      const session = this.annotating;
      if (!session) {
        return;
      }
      if (session.erasing) {
        this.eraseSquare(coord);
      } else {
        this.paintSquare(session.layer, coord, session.color);
      }
    },
    // The arrow tool's eraser takes both arrows and highlights, since it can
    // draw both. The highlighter's eraser only takes highlights.
    eraseAnnotationsAt(coord) {
      this.eraseSquare(coord);
      this.eraseArrowsAt(coord);
    },
    dropPiece() {
      if (this.selected.pieces.length === 1) {
        this.$store.dispatch("game/SELECT_PIECE", {
          type: this.selected.pieces[0].type,
        });
      }
    },
    resizeSquare(size) {
      // Prevent jitter at some dimensions
      if (Math.abs(size.width - this.squareSize) > 1) {
        this.squareSize = size.width;
      }
    },
    resizeBoard(size) {
      this.size = size;
      this.$store.commit("ui/SET_UI", ["boardSize", size]);
      if (this.$store.state.ui.isVertical !== this.isVertical) {
        this.$store.commit("ui/SET_UI", ["isVertical", this.isVertical]);
      }
    },
    // The space's ResizeObserver: while it changes size (a drawer sliding,
    // the window dragged) the board stays as it is, centred in it, and the
    // board takes the space's size once a whole frame has gone by without a
    // change. The first size is taken at once.
    spaceChanged() {
      cancelAnimationFrame(this.spaceFrame);
      this.spaceFrame = null;
      const now = performance.now();
      if (this.spaceSince === null) {
        this.spaceSince = now;
      }
      // The first size, or one that has kept changing too long: taken now
      if (!this.space || now - this.spaceSince >= SPACE_WAIT_MAX) {
        this.spaceSince = null;
        this.resizeSpace();
        return;
      }
      this.spaceFrame = requestAnimationFrame(() => {
        this.spaceFrame = requestAnimationFrame(() => {
          this.spaceFrame = null;
          this.spaceSince = null;
          this.resizeSpace();
        });
      });
    },
    // Gives the board its space's size in one pass, before the frame is
    // drawn: the container's width and the square size from the space, then,
    // once they're rendered, the 2.5D board's fit, measured once, all
    // without a transition
    resizeSpace() {
      const wrapper = this.$refs.wrapper;
      if (!wrapper) {
        return;
      }
      const size = { width: wrapper.offsetWidth, height: wrapper.offsetHeight };
      // Hidden, or not laid out yet: nothing to size the board to. Its
      // observer says when it has a size.
      if (!size.width || !size.height) {
        return;
      }
      if (
        this.space &&
        this.screenHeight === this.$q.screen.height &&
        size.width === this.space.width &&
        size.height === this.space.height
      ) {
        return;
      }
      const first = !this.space;
      this.screenHeight = this.$q.screen.height;
      // The 2.5D board's size as it was, to tell whether it needs a new fit
      const container = this.$refs.container;
      const before =
        container && this.board3D
          ? [container.offsetWidth, container.offsetHeight]
          : null;
      this.space = size;
      this.$store.commit("ui/SET_UI", ["boardSpace", size]);
      if (first || !this.size) {
        return;
      }
      // Off again in the next frame, whatever happens in this one
      this.resizing = true;
      cancelAnimationFrame(this.resizeFrame);
      this.resizeFrame = requestAnimationFrame(() => {
        this.resizeFrame = null;
        this.resizing = false;
      });
      // The square size the board will have: its width, as the observer on
      // it would find it
      const width = /px$/.test(this.width) ? parseFloat(this.width) : 0;
      if (width) {
        this.squareSize = boardWidth({
          width,
          size: this.config.size,
          axisLabels:
            this.$store.state.ui.axisLabels &&
            !this.$store.state.ui.axisLabelsSmall,
          unplayed: this.$store.state.ui.unplayedPieces && !this.isVertical,
        });
      }
      this.$nextTick(() => this.resized(before));
    },
    // The rest of resizeSpace's pass, once the board has its new size
    resized(before) {
      const container = this.$refs.container;
      if (!container) {
        return;
      }
      if (process.env.DEV) {
        this.checkSquareSize();
      }
      if (this.board3D) {
        // The 2.5D board: fitted now, if its size changed, as it would be
        // once the board's observer had seen its new size, and not again then
        const after = [container.offsetWidth, container.offsetHeight];
        if (!isEqual(before, after)) {
          this.fitted = { width: after[0], height: after[1] };
          clearTimeout(this.zoomFitTimer);
          this.zoomFitTimer = null;
          this.zoomFitNow();
        }
      }
    },
    // In development only: whether the board has the square size
    // boardSize.js gave it. It is never corrected here; a miss is counted
    // (squareSizeMisses, which the tests read) and said.
    checkSquareSize() {
      const board = this.$refs.container.querySelector(".board");
      if (board && Math.abs(board.offsetWidth - this.squareSize) > 1) {
        this.squareSizeMisses++;
        console.warn(
          `boardSize.js gave the board ${this.squareSize}px, it has ${board.offsetWidth}px`
        );
      }
    },
    watchSpace(watch) {
      if (this.spaceObserver) {
        this.spaceObserver.disconnect();
        this.spaceObserver = null;
      }
      window.removeEventListener("resize", this.spaceChanged);
      if (!watch) {
        return;
      }
      if (typeof ResizeObserver === "undefined") {
        window.addEventListener("resize", this.spaceChanged);
        this.spaceChanged();
        return;
      }
      this.spaceObserver = new ResizeObserver(this.spaceChanged);
      this.spaceObserver.observe(this.$refs.wrapper);
    },
    resetBoardRotation() {
      if (this.board3D) {
        this.boardRotation = this.$store.state.ui.defaults.boardRotation;
        this.$store.dispatch("ui/SET_UI", [
          "boardRotation",
          this.boardRotation,
        ]);
        this.zoomFitAfterTransition();
      }
    },
    rotateBoard(event) {
      if (!this.board3D) {
        return;
      }

      if (event.isFirst) {
        this.rotating = true;
        this.prevBoardRotation = { ...this.boardRotation };
      }
      if (event.isFinal) {
        this.rotating = false;
      }

      let x =
        this.prevBoardRotation[0] +
        (ROTATE_SENSITIVITY * event.offset.x) / this.size.width;
      if (x > 1) {
        x = 1 + (x - 1) / 3;
      } else if (x < -1) {
        x = -1 + (x + 1) / 3;
      }

      let y =
        this.prevBoardRotation[1] -
        (ROTATE_SENSITIVITY * event.offset.y) / this.size.width;
      if (y > 1) {
        y = 1 + (y - 1) / 3;
      } else if (y < 0) {
        y /= 3;
      }

      if (event.delta.x < 2 && Math.abs(x) < 0.05) {
        x = 0;
      }

      this.boardRotation = [x, y];
      if (event.isFinal) {
        this.$nextTick(() => {
          this.boardRotation = [
            Math.max(-1, Math.min(1, x)),
            Math.max(0, Math.min(1, y)),
          ];
          this.$store.dispatch("ui/SET_UI", [
            "boardRotation",
            this.boardRotation,
          ]);
          this.zoomFitAfterTransition();
        });
      }
    },
    scroll(event) {
      if (this.$store.state.ui.embed) {
        return;
      }

      if (this.$store.state.ui.scrollNavigation) {
        // Get threshold from screen resolution if not specified
        const scrollThreshold =
          this.scrollThreshold || window.devicePixelRatio * 100;

        // Start scrubbing
        if (!this.$store.state.ui.scrubbing) {
          this.isWheelScrubbing = true;
          this.$store.commit("ui/SET_SCRUBBING", "start");
        }

        // Scroll by half-ply
        this.isHalfStepScroll = event.shiftKey;

        // Handle smooth scrolling
        const deltaY = wheelDeltaY(event);
        this.deltaY += deltaY;
        if (Math.abs(this.deltaY) >= scrollThreshold) {
          const action = this.deltaY < 0 ? "game/PREV" : "game/NEXT";
          let times = Math.floor(Math.abs(this.deltaY) / scrollThreshold);
          this.deltaY = (this.deltaY + deltaY) % scrollThreshold;
          if (times) {
            this.wheelStep(action, this.isHalfStepScroll, times);
          }
        }

        clearTimeout(this.scrollTimer);
        this.scrollTimer = setTimeout(() => {
          // End scrubbing
          this.$store.commit("ui/SET_SCRUBBING", "end");
          this.isWheelScrubbing = false;
          this.isHalfStepScroll = false;
          this.deltaY = 0;
        }, 300);
      }
    },
    // A step by the wheel of `times` plies (or half plies, with `half`)
    // animates only the last of them, as a step of one does. The steps are
    // taken one at a time, so the last is one really taken, at either end
    // too; the board then goes back to the position before it. That one is
    // drawn at once (skippingPlies), and the last ply is stepped again from
    // there, animating, once the browser has taken it in: both happen before
    // anything is shown, so the plies passed over never appear.
    wheelStep(action, half, times) {
      const { state } = this.$store;
      const step = () => this.$store.dispatch(action, { half, times: 1 });
      if (times === 1) {
        step();
        return;
      }
      const at = () => ({
        plyID: state.game.position.plyID,
        isDone: state.game.position.plyIsDone,
      });
      // The position before each step taken
      const taken = [];
      let stepped = false;
      this.skippingPlies = true;
      try {
        for (let i = 0; i < times; i++) {
          const from = at();
          step();
          const to = at();
          if (to.plyID === from.plyID && to.isDone === from.isDone) {
            break;
          }
          taken.push(from);
        }
        if (taken.length) {
          this.$store.dispatch("game/GO_TO_PLY", taken[taken.length - 1]);
        }
        stepped = true;
      } finally {
        // A step that fails mustn't leave the board drawing without
        // animation from then on
        if (!stepped || taken.length < 2) {
          this.skippingPlies = false;
        }
      }
      if (taken.length < 2) {
        // Back where it began, if anywhere: a step of one
        if (taken.length) step();
        return;
      }
      // After the flush that draws the position before the last ply
      this.$nextTick(() => {
        const container = this.$refs.container;
        if (container) {
          // The browser takes the new places in without their transitions
          // now, rather than when it next draws, by then with them
          void container.offsetWidth;
        }
        this.skippingPlies = false;
        step();
      });
    },
    getBounds(nodes) {
      if (nodes.length === 1) {
        return nodes[0].getBoundingClientRect();
      } else {
        let bbAll = {
          top: Infinity,
          bottom: -Infinity,
          left: Infinity,
          right: -Infinity,
          width: 0,
          height: 0,
          x: 0,
          y: 0,
        };
        nodes.forEach((node) => {
          const bb = node.getBoundingClientRect();
          bbAll.top = Math.min(bbAll.top, bb.top);
          bbAll.bottom = Math.max(bbAll.bottom, bb.bottom);
          bbAll.left = Math.min(bbAll.left, bb.left);
          bbAll.right = Math.max(bbAll.right, bb.right);
        });
        bbAll.width = bbAll.right - bbAll.left;
        bbAll.height = bbAll.bottom - bbAll.top;
        bbAll.x = bbAll.left;
        bbAll.y = bbAll.top;
        return bbAll;
      }
    },
    // Fits the 2.5D board into the space now (zoomFit is this, throttled)
    zoomFitNow() {
      let nodes = [this.$refs.container];
      if (this.$store.state.ui.unplayedPieces) {
        forEach(this.board.pieces, (piece, id) => {
          if (!piece.square) {
            nodes.push(this.$refs[id][0].$refs.stone);
          }
        });
      }
      forEach(this.board.squares, (square) => {
        if (square.piece) {
          nodes.push(this.$refs[square.piece][0].$refs.stone);
        }
      });
      const boardBB = this.getBounds(nodes);
      const spaceBB = this.$refs.wrapper.getBoundingClientRect();

      const padding = Math.min(this.space.width, this.space.height) * 0.1;
      const halfPad = padding / 2;
      spaceBB.width -= padding;
      spaceBB.height -= padding;
      spaceBB.x += halfPad;
      spaceBB.y += halfPad;

      let scale;
      if (boardBB.width / spaceBB.width > boardBB.height / spaceBB.height) {
        // Horizontally bound
        scale = spaceBB.width / boardBB.width;
      } else {
        // Vertically bound
        scale = spaceBB.height / boardBB.height;
      }
      this.x =
        (this.x + spaceBB.x - boardBB.x) * scale +
        ((spaceBB.width - boardBB.width) / 2) * scale;
      this.y =
        (this.y + spaceBB.y - boardBB.y) * scale +
        ((spaceBB.height - boardBB.height) / 2) * scale;
      scale *= this.scale;
      this.scale = scale;
    },
    zoomFitNextTick() {
      if (this.board3D) {
        this.$nextTick(this.zoomFit);
      }
    },
    zoomFitAfterDelay() {
      if (this.board3D) {
        if (this.zoomFitTimer) {
          clearTimeout(this.zoomFitTimer);
        }
        this.zoomFitTimer = setTimeout(() => {
          this.zoomFitNextTick();
          this.zoomFitTimer = null;
        }, 300);
      }
    },
    zoomFitAfterTransition() {
      if (this.board3D) {
        if (this.$store.state.ui.animateBoard) {
          if (this.zoomFitTimer) {
            clearTimeout(this.zoomFitTimer);
          }
          this.zoomFitTimer = setTimeout(() => {
            if (this.$refs.container) {
              this.$refs.container.ontransitionend = () => {
                this.zoomFitNextTick();
                this.$refs.container.ontransitionend = null;
              };
            }
            this.zoomFitTimer = null;
          }, 300);
        } else {
          this.zoomFitNextTick();
        }
      }
    },
  },
  created() {
    this.zoomFit = throttle(this.zoomFitNow, 10);
    // The space's observer, the frames that wait for it to settle and for
    // its update to have been drawn, and the container's size that its fit
    // was made for
    this.spaceObserver = null;
    this.spaceFrame = null;
    this.resizeFrame = null;
    this.fitted = null;
    // When the space began to change, while it waits to be taken
    this.spaceSince = null;
    // How often the board's square size wasn't boardSize.js's (development)
    this.squareSizeMisses = 0;
  },
  mounted() {
    this.watchSpace(true);
  },
  beforeDestroy() {
    this.watchSpace(false);
    cancelAnimationFrame(this.spaceFrame);
    cancelAnimationFrame(this.resizeFrame);
    clearTimeout(this.zoomFitTimer);
  },
  watch: {
    // Before the board draws a new position. Runs ahead of the board's and
    // its pieces' redraws, which are queued after it. Only a step by the
    // wheel finishes what still moves.
    "position.tps"() {
      this.finishAnimations(this.isWheelScrubbing);
    },
    isPortrait(isPortrait) {
      if (isPortrait !== this.$store.state.ui.isPortrait) {
        this.$store.commit("ui/SET_UI", ["isPortrait", isPortrait]);
      }
    },
    isVertical(isVertical) {
      if (isVertical !== this.$store.state.ui.isVertical) {
        this.$store.commit("ui/SET_UI", ["isVertical", isVertical]);
      }
    },
    isSmallToggles(val) {
      if (val !== this.$store.state.ui.isSmallToggles) {
        this.$store.commit("ui/SET_UI", ["isSmallToggles", val]);
      }
    },
    toggleLayout(val) {
      if (val !== this.$store.state.ui.toggleLayout) {
        this.$store.commit("ui/SET_UI", ["toggleLayout", val]);
      }
    },
    positionKey() {
      this.$store.dispatch("game/CLEAR_TEMP_ANNOTATIONS");
    },
    boardPly: "zoomFitAfterTransition",
    // Not for the size a resize of the space has fitted the board to already
    size(size) {
      const fitted = this.fitted;
      this.fitted = null;
      if (
        fitted &&
        size &&
        fitted.width === size.width &&
        fitted.height === size.height
      ) {
        return;
      }
      this.zoomFitAfterDelay();
    },
    boardRotation: "zoomFitNextTick",
    transform: "zoomFitAfterDelay",
    board3D: "zoomFitAfterTransition",
    orthographic: "zoomFitNextTick",
    // A screen's height that comes after the space's size (or without it):
    // taken in a pass of its own, as a new size would be. While the space's
    // size is pending, it is taken with it.
    "$q.screen.height"(height) {
      if (this.spaceFrame === null && height !== this.screenHeight) {
        this.spaceChanged();
      }
    },
  },
};
</script>

<style lang="scss">
$axis-size: 1.5em;
$radius: 0.35em;

.board-space {
  display: flex;
  flex-direction: column;
  align-items: center;

  &:not(.board-3D),
  &.orthographic {
    perspective: none !important;
  }
  &.board-3D {
    perspective-origin: center;
    .board-container {
      transform-style: preserve-3d;
    }
    .board,
    .board-row,
    .squares {
      transform-style: preserve-3d;
    }
  }
}

.board-container {
  font-size: min(
    30px,
    calc(var(--square-size) * 0.21875 * var(--board-size) / 5)
  );
  position: relative;
  z-index: 0;
  transition: transform $generic-hover-transition,
    width $generic-hover-transition;
  text-align: center;

  display: grid;
  gap: 0;
  grid-template-columns: auto var(--board-size-grid) auto;
  grid-template-rows: auto auto var(--board-size-grid) auto auto;
  &.show-unplayed-pieces.horizontal {
    grid-template-columns: auto var(--board-size-grid) 1.75fr;
  }
  &.show-unplayed-pieces.vertical {
    grid-template-rows: auto auto var(--board-size-grid) 1fr auto;
  }

  &.rotating {
    transition: none !important;
  }
  &.scrubbing,
  &.resizing,
  &.finishing,
  &.no-animations {
    &,
    .piece,
    .stone,
    .turn-indicator .player1,
    .turn-indicator .player2,
    .turn-indicator .komi,
    .evaluation,
    .evaluation .segment,
    .square .hl,
    .square .numbers span,
    .square .road > div {
      transition: none !important;
    }
  }

  &.rotate-1 .squares {
    transform: rotateZ(90deg);
  }
  &.rotate-2 .squares {
    transform: rotateZ(180deg);
  }
  &.rotate-3 .squares {
    transform: rotateZ(270deg);
  }
  &.flip .squares {
    transform: scaleX(-1);
  }
  &.flip.rotate-1 .squares {
    transform: scaleX(-1) rotateZ(90deg);
  }
  &.flip.rotate-2 .squares {
    transform: scaleX(-1) rotateZ(180deg);
  }
  &.flip.rotate-3 .squares {
    transform: scaleX(-1) rotateZ(270deg);
  }
}

.move-number-container {
  position: relative;
  height: 1.75em;
  grid-column-start: 3;
  grid-row-start: 2;
  .board-container.vertical &,
  .board-container:not(.show-unplayed-pieces) & {
    grid-column-start: 2;
    grid-row-start: 1;
  }

  &.playtak-live {
    display: flex;
    justify-content: center;
    align-items: flex-end;
  }

  .move-number,
  .eval-text {
    height: 1.75em;
    line-height: 1.75;
  }

  .eval-text {
    font-weight: bold;
    color: var(--q-color-primary);
  }
}

.turn-indicator {
  grid-column-start: 2;
  grid-row-start: 2;
}

.x-axis,
.y-axis,
.move-number {
  color: var(--q-color-textDark);
  text-shadow: 0 0.05em 0.1em var(--q-color-textLight);
  justify-content: space-around;
  line-height: 1em;
  body.secondaryDark & {
    color: var(--q-color-textLight);
    text-shadow: 0 0.05em 0.1em var(--q-color-textDark);
  }
}
.x-axis {
  z-index: 1;
  grid-column-start: 2;
  grid-row-start: 5;
  align-items: flex-end;
  height: $axis-size;
  // An equal share of the row each, so a letter is centred on its column
  // whatever its width
  > div {
    flex: 1 1 0;
    text-align: center;
  }
}

.y-axis {
  grid-column-start: 1;
  grid-row-start: 3;
  align-items: flex-start;
  width: $axis-size;
}

.board {
  grid-column-start: 2;
  grid-row-start: 3;
  grid-row-start: 3;
  background: var(--q-color-board1);
  z-index: 1;
  width: 100%;
  aspect-ratio: 1;

  .square,
  .piece {
    aspect-ratio: 1;
    width: calc(100% / var(--board-size));
    font-size: var(--square-size);
  }
  .pieces {
    z-index: 1;
    // Pieces stack by z-index on the 2D board, which needs a flat context
    .board-space.board-3D & {
      transform-style: preserve-3d;
    }
  }
}

.unplayed-bg,
.move-number {
  will-change: width;
  pointer-events: all;
  .board-container:not(.show-unplayed-pieces) & {
    width: 0 !important;
    height: 0 !important;
  }
}

.unplayed-bg {
  background-color: var(--q-color-board3);
  overflow: hidden;
  position: relative;

  .evaluation {
    position: absolute;
    inset: 0;
    overflow: hidden;
  }

  &.horizontal {
    grid-column-start: 3;
    grid-row-start: 3;
    border-radius: 0 $radius $radius 0;
    .evaluation {
      .segment {
        width: 100%;
        will-change: height, background-color;
      }
    }
  }

  &.vertical {
    grid-column-start: 2;
    grid-row-start: 4;
    border-radius: 0 0 $radius $radius;
    .evaluation {
      .segment {
        height: 100%;
        will-change: width, background-color;
      }
    }
  }
}
</style>
