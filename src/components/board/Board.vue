<template>
  <div
    class="board-space absolute-fit"
    :class="{
      'board-3D': board3D,
      'board-depth': board3D || flattening,
      'board-scene': sceneShowing,
      orthographic,
      'top-anchored': Boolean(topDeadSpace),
    }"
    :style="{
      perspective,
      '--board-size': config.size,
      '--square-size': `calc(${
        (labelScaling && squareSizeEnd) || squareSize || 100
      }px / ${config.size})`,
      '--square-size-end': `calc(${squareSizeEnd || squareSize || 100}px / ${
        config.size
      })`,
      '--board-size-grid': config.size + 'fr',
      '--reserve-depth-grid': reserveDepth + 'fr',
      '--frame-lip': frameLip,
      '--fade-buried-opacity': fadeBuriedOpacity,
      '--animation-speed': animationSpeed,
      'perspective-origin': sceneOrigin,
      cursor: sceneCursor,
    }"
    @click.right.self.prevent="sceneShowing || resetBoardRotation()"
    @dblclick.self="sceneShowing || resetZoom()"
    @wheel="scroll"
    ref="wrapper"
  >
    <component
      :is="scene3d.BoardScene"
      v-if="scene3d && sceneKept && sceneMountable"
      v-show="sceneShowing"
      :wanted="sceneWanted"
      :metrics="sceneMetrics"
      :layout="sceneLayout"
      :perspective="scenePerspective"
      :view="sceneTarget"
      :showing="sceneShowing"
      :ease="sceneEases"
      :container="() => $refs.container"
      :front="() => $refs.sceneFront || null"
      :animate="!disableAnimations"
      :gap-easing="gapEasing"
      :labels-easing="sceneLabelsEasing"
      :scrolling="isWheelScrubbing"
      :hover="sceneHoverState"
      :evaluation="sceneEvaluation"
      :busy="sceneUserBusy"
      :arrow-preview="arrowPreview"
      ref="scene"
      @ready="sceneReady"
      @settled="sceneRehover"
      @view-eased="sceneLeft"
      @layout-eased="sceneLabelsEasing = false"
      @targets="sceneRehover"
      @lost="sceneLost"
      @unavailable="sceneUnavailable"
      @blocking="sceneBlocks = true"
      @compiling="sceneCompiling = $event"
      @progress="sceneProgress = $event"
    />
    <!-- src/scene3d/layout.js (measure) reads the inline margin-top below to
      tell a centred board from one with a fixed top margin: keep it inline,
      and 'auto' for the centred case -->
    <div
      ref="container"
      class="board-container"
      @transitionend.self="gapEased"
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
        'labels-between': labelsBetween,
        'large-labels': largeLabels,
        'layout-full': fullLayout,
        'labels-held': labelsHeld !== null,
        'gap-easing': gapEasing,
        'gap-settling': gapSettling,
        'depth-easing': depthEasing,
        'labels-easing': labelsEasing,
        'labels-scaling': labelScaling,
        eog: position.isGameEnd && !position.isGameEndDefault,
        flatwin: position.isGameEndFlats,
        'pieces-selected': selected.pieces.length > 0,
        'rotate-1': transform[0] === 1,
        'rotate-2': transform[0] === 2,
        'rotate-3': transform[0] === 3,
        flip: transform[1] === 1,
        scrubbing: scrubbingBar,
        rotating,
        zooming,
        resizing,
        'scene-switching': sceneSwitching,
        horizontal: !isVertical,
        vertical: isVertical,
      }"
      :style="containerStyle"
      @click.right.self.prevent="sceneShowing || resetBoardRotation()"
      @dblclick.self="sceneShowing || resetZoom()"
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
        @click.self="sceneShowing || dropPiece()"
        @click.right.prevent
        @touchstart.stop
        @mousedown.stop
      >
        <div
          v-if="showEvaluation && boardEvalWdl && !sceneShowing"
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
        <div
          v-if="!sceneShowing"
          class="squares absolute-fit column reverse-wrap"
        >
          <Square
            v-for="(coord, order) in squares"
            :key="coord"
            :coord="coord"
            :style="{ '--order': order }"
          />
        </div>
        <div v-if="!sceneShowing" class="pieces absolute-fit no-pointer-events">
          <Piece
            v-for="(piece, id) in board.pieces"
            :key="id"
            :board3-d="board3D"
            :ref="id"
            :id="id"
          />
        </div>
        <AnalysisOverlay v-if="!sceneShowing" />
        <!-- The 2D board's arrows; the 3D board does not draw them yet -->
        <AnnotationOverlay v-if="!sceneShowing" :preview="arrowPreview" />
        <q-resize-observer class="absolute-fit" @resize="resizeSquare" />
      </div>

      <!-- In 2D its column eases open or shut, and the board's size with it
        (Board's easeLabels; in 3D the scene is measured from it, and it
        comes and goes at once) -->
      <transition :css="false" @enter="axisEnter" @leave="axisLeave">
        <div
          v-if="$store.state.ui.axisLabels && !$store.state.ui.axisLabelsSmall"
          class="y-axis column reverse no-pointer-events"
        >
          <div v-for="y in yAxis" :key="y">
            {{ y }}
          </div>
        </div>
      </transition>

      <!-- In 2D its row eases open or shut as the rank numbers' column does,
        but between the board and the reserve under it, where the gap eases
        and the letters fade in (.gap-easing) -->
      <transition :css="false" @enter="axisEnter" @leave="axisLeave">
        <div
          v-if="$store.state.ui.axisLabels && !$store.state.ui.axisLabelsSmall"
          class="x-axis row items-end no-pointer-events"
          @click.right.prevent
        >
          <div v-for="x in xAxis" :key="x">{{ x }}</div>
        </div>
      </transition>

      <q-resize-observer class="absolute-fit" @resize="resizeBoard" />
    </div>
    <!-- The scene draws its pieces here too, over the header and coordinates -->
    <canvas ref="sceneFront" class="board-scene-front" v-if="sceneShowing" />
    <!-- While the scene is made, over the board shown meanwhile: how far
      its programs have compiled, where that is known -->
    <q-inner-loading
      class="board-scene-loading no-pointer-events"
      :showing="sceneIndicated"
      :transition-show="sceneIndicationFades ? 'fade' : 'none'"
      :aria-label="$t('Loading')"
    >
      <q-circular-progress
        v-if="sceneBuilding && sceneProgress !== null"
        class="board-scene-progress"
        :value="sceneProgress * 100"
        size="42px"
        :thickness="0.2"
      />
      <q-spinner v-else size="42px" />
    </q-inner-loading>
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
import {
  hoverSquare,
  pieceIsSelectable,
  selectReservePiece,
  selectSquare,
} from "./boardInput";
import {
  bandFor,
  dragRules,
  pressState,
  slopFor,
  turnOffset,
  turnSign,
} from "./dragTurn";
import { wheelDeltaY } from "../../utilities";
import { AXIS, EMK, MAX_EM, UNPLAYED, boardWidth } from "./boardSize";
import { forgetLines, letterInk, lineWidth } from "../../utils/letterInk";
import { gapExtra } from "../../utils/frameBands";
import { animationSpeedOf } from "../../utils/animationSpeed";
import {
  boardTogglesLength,
  fullscreenCapable,
  shownBoardToggles,
} from "../controls/boardToggles";
import {
  arrowKey,
  arrowTouchesSquare,
  isSecondaryClick,
  snapToOrthogonal,
  squaresOnSegment,
  toHexColor,
} from "../../utils/annotations";

// How long a position change animates at 1× (Animation Speed):
// $transition-duration in src/css/quasar.variables.scss, and a little more,
// since a transition only starts once the board has drawn
const ANIMATION_MS = 350;
const MAX_ANGLE = 30;
const ROTATE_SENSITIVITY = 3;
// A vertical drag in the 3D view, Tilt or Turntable: half as much again as
// ROTATE_SENSITIVITY, which the 2.5D board and sideways tilts keep
const ELEVATION_SENSITIVITY = 4.5;
// How far up the 3D view tilts, in the same units: 75° from straight above
// (the 2.5D board stops at 1, 30°)
const SCENE_MAX_TILT = 2.5;
// The turntable's limits and drag: its elevation in degrees from straight
// above, up to the 3D view's tilt's, and how far a drag across the board's
// width turns it, in degrees
const MAX_ELEVATION = SCENE_MAX_TILT * MAX_ANGLE;
const TURN_SENSITIVITY = 180;
// The 3D board's zoom: its range, and how far a wheel's pixel zooms it
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
const WHEEL_ZOOM = 0.002;
// The most one wheel event zooms it, as an exponent: about 10%. A mouse
// wheel's notch reaches it; a trackpad's pinch, sent as many small events,
// stays under it and keeps its speed.
const MAX_WHEEL_ZOOM = 0.1;
// The least the 2.5D board is refitted by, in px (see zoomFitNow)
const MIN_REFIT = 0.1;
// The longest a change of layout (Vertical Layout) is given to settle, in
// ms: the scene's view jumps until the board's size has been measured, and
// no longer than this
const LAYOUT_SETTLE = 400;
// How long after a size changes Quasar's QResizeObserver reports it, in ms
// (its default debounce)
const OBSERVER_DEBOUNCE = 100;
// How long after the 2D board's ease to a square size taken ahead begins
// ($generic-hover-transition's 0.3 s) it is first looked at for having had
// its frames stop, in ms (Board's labelsEaseStale): that, and an observer's
// report
const SIZE_EASE_MS = ANIMATION_MS + OBSERVER_DEBOUNCE + 100;
// What a 2D toggle of the large coordinates scales with the board (Board's
// scaleLabels): the layers in it sized from its square size
const LABEL_LAYERS =
  ":scope > .squares, :scope > .pieces, :scope > .analysis-overlay-wrap";
// The document's clock, which transitions run by, in ms (the page's own
// where there is none). It moves on only as frames are drawn: within one
// frame's turn, and on a hidden page, it stands still
const timelineNow = () =>
  document.timeline && document.timeline.currentTime !== null
    ? document.timeline.currentTime
    : performance.now();
// How long a turn or zoom of the view may go with no input of its own, in
// ms, and still count as under way for a change of Quality tier (its end
// may have gone unseen)
const GESTURE_STALE_MS = 2000;
// How long after a pointer is let go a drag its own handlers leave under way
// is ended, in ms: well after the drag's own handlers have had the release
const RELEASE_WAIT = 150;
// How long after a turn by the left button or one finger is let go its
// click may still come, in ms (dragSwallowClick): a touch's follows its
// release by a frame or so
const CLICK_WAIT = 500;
// A zoom the scene can use, whatever was saved (in storage, by sync, or in
// an embed's settings): within the range, and 1 for anything not a number
const clampZoom = (zoom) =>
  typeof zoom === "number" && Number.isFinite(zoom)
    ? Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom))
    : 1;
// A tilt the board can show, whatever was saved (in storage, by sync, or in
// an embed's settings): x within [-1, 1], y within [0, SCENE_MAX_TILT] (the
// 2.5D board shows no more than 1 of it), and `fallback` for anything not a
// pair of numbers
const clampTilt = (rotation, fallback) =>
  Array.isArray(rotation) &&
  rotation.length === 2 &&
  rotation.every((v) => typeof v === "number" && Number.isFinite(v))
    ? [
        Math.max(-1, Math.min(1, rotation[0])),
        Math.max(0, Math.min(SCENE_MAX_TILT, rotation[1])),
      ]
    : [fallback[0], fallback[1]];
// A turntable's view the scene can show, whatever was saved: the azimuth
// within [0, 360), the elevation within [0, MAX_ELEVATION], and `fallback`
// for anything not a pair of numbers
const clampTurntable = (view, fallback) =>
  Array.isArray(view) &&
  view.length === 2 &&
  view.every((v) => typeof v === "number" && Number.isFinite(v))
    ? [
        ((view[0] % 360) + 360) % 360,
        Math.max(0, Math.min(MAX_ELEVATION, view[1])),
      ]
    : [fallback[0], fallback[1]];
// How long a space that keeps changing size (a window dragged without a
// pause) waits before the board takes its size anyway, in ms: longer than
// a drawer's slide, so that a drawer still takes one pass
const SPACE_WAIT_MAX = 200;
const BOARD_DEAD_SPACE_MD = 36;
const BOARD_DEAD_SPACE_SM = 28;
const BOARD_TOGGLES_HEIGHT_MD = 44;
const BOARD_TOGGLES_HEIGHT_SM = 34;
// The gap between the board and the reserve under it with the large
// coordinates in it, in em ($gap-rows)
const GAP_EM = 2;
// Two extras of that gap (reserveGapFrame) no further apart than this, in
// px, are the same gap: the 2D board's own, laid out as the 3D one (Vertical
// Layout Style: Full), and the scene's, which measures the board
const GAP_SAME_PX = 0.05;

// 1em ≈ EMK * boardTrackWidth (derived from font-size formula)
// font-size = min(30px, squareSize * 0.21875 * boardSize / 5)
// squareSize ≈ boardTrackWidth / boardSize
// => font-size ≈ boardTrackWidth * 0.04375 (EMK, from ./boardSize)

// How far apart the first two fingers are, and the point half way
const touchDistance = (touches) =>
  Math.hypot(
    touches[0].clientX - touches[1].clientX,
    touches[0].clientY - touches[1].clientY
  );
const touchMiddle = (touches) => ({
  x: (touches[0].clientX + touches[1].clientX) / 2,
  y: (touches[0].clientY + touches[1].clientY) / 2,
});

// The square a DOM event is on, on the 2D board, or undefined
const squareTarget = (event) =>
  event && event.target && event.target.dataset
    ? event.target.dataset.coord
    : undefined;

// Whether two picks (BoardScene's pickAt) name the same thing
const samePick = (a, b) =>
  a === b ||
  (Boolean(a) &&
    Boolean(b) &&
    a.square === b.square &&
    a.piece === b.piece &&
    a.panel === b.panel);

// The notice that the 3D board can't be drawn is shown once per page load
let noWebGLNoticed = false;

// How long the scene, with its WebGL context, is kept after 3D is left:
// past the hand-over to the other board, and a return to 3D within a minute,
// which then shows at once instead of making it all again
const SCENE_RELEASE_DELAY = 60000;
// For tests only: window.__sceneTest.releaseDelay, in ms, in its place
const sceneReleaseDelay = () => {
  const test = window.__sceneTest;
  return test && typeof test === "object" && "releaseDelay" in test
    ? test.releaseDelay
    : SCENE_RELEASE_DELAY;
};

// How long (ms) a scene made beside the page (whose programs compile off
// its thread) may take to be made before the indication shows over the
// board: none flashes for one made quickly
const SCENE_INDICATION_MS = 300;
// For tests only: window.__sceneTest.indicationDelay, in ms, in its place
const sceneIndicationDelay = () => {
  const test = window.__sceneTest;
  return test && typeof test === "object" && "indicationDelay" in test
    ? test.indicationDelay
    : SCENE_INDICATION_MS;
};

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
      // While the 2D board's square size eases to one taken ahead
      // (easeLabels), that size; else null. What is sized for where the
      // board is going (the gap under it) takes it, not the size on the way.
      squareSizeEnd: null,
      // While easeLabels eases
      labelsEasing: false,
      // While easeLabels, or easeStyle (scaleStyle), eases the board's size:
      // the board is drawn at the size it is going to (squareSizeEnd) from
      // the start, scaled to the size it has on the way (scaleLabels)
      labelScaling: false,
      // While the gap between the board and the reserve under it eases, as
      // the large coordinates are turned on or off (largeLabels)
      gapEasing: false,
      // In 3D, how much taller than the 2D board's the gap between the
      // board and the reserve under it is, in px: with it, the gap is as
      // tall as the rank numbers' band on the scene's frame is wide
      // (layout.js settled, which finds it; measure reads it back from the
      // container). The container has it while the scene shows
      // (sceneGapExtra); from then on, with the 2D board shown again, its
      // gap eases back from it (gapSettling).
      reserveGapFrame: 0,
      gapSettling: false,
      // Whether the 2D board, shown again, has yet to ease back from what
      // the scene last drew of the taller gap (settleGap)
      gapSettleOwed: false,
      // While the 3D scene's layout eases whole to where a toggle of the
      // large coordinates takes it (largeLabels): the px per square, the
      // board's place, the frame, the gap and the coordinates, together
      sceneLabelsEasing: false,
      // The scene's state mid-toggle, held by the 2D board (takeLabels):
      // { open, gap, width, top, at }, or null: `top` the container's top
      // that puts the board's top edge where the scene drew it (`at`, px
      // in the space), null until the board has been laid out so (holdTop)
      labelsHeld: null,
      // How tall a letter with an ascender is in the coordinates' font, in
      // em (utils/letterInk.js; measureInk): the letters between the
      // board and the reserve under it are centred by it (.x-axis)
      axisInk: 0.75,
      // How many times that font has been measured (measureInk): the rank
      // numbers' lines, which the 2D board laid out as the 3D one works its
      // gap out from (ownGapFrame), are measured again after each
      axisFont: 0,
      // While the panel under the board eases between the two Vertical
      // Layout Styles' depths (easeStyle), or from the scene's as it is
      // left (holdDepth), how deep it is drawn, in squares; else null
      // (reserveDepth)
      depthShown: null,
      // Whether the 2D board, shown again, holds the depth the scene last
      // drew its panel with (depthShown), to ease back to its own from
      // there (releaseDepth); the container's width held with it, in px,
      // or null; and whether that ease is under way (.depth-easing)
      depthOwed: false,
      depthWidth: null,
      depthEasing: false,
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
      boardRotation: clampTilt(
        this.$store.state.ui.boardRotation,
        this.$store.state.ui.defaults.boardRotation
      ),
      // The 3D view's turntable, [azimuth, elevation] in degrees, as shown;
      // ui.board3DTurntable is it as saved
      turntable: clampTurntable(
        this.$store.state.ui.board3DTurntable,
        this.$store.state.ui.defaults.board3DTurntable
      ),
      zoomFitTimer: null,
      hotkeys: HOTKEYS.MOVES,
      // The 3D scene: its module once loaded (frozen, so Vue doesn't walk
      // three.js), how far it has got, and the 2D board as measured for it
      scene3d: null,
      sceneState: "idle", // idle | loading | loaded | ready | lost | failed
      sceneMetrics: null,
      // Whether the scene's component is kept: from the time 3D is chosen
      // until a while after it is left, when the scene is let go
      sceneKept: false,
      // Whether the scene's component may be made (let go with the scene)
      sceneMountable: false,
      // Whether the scene is being made anew for this stay in 3D: the
      // indication shows meanwhile, at once where making it holds the page
      // up, else once it has taken SCENE_INDICATION_MS (sceneLate)
      sceneBuilding: false,
      sceneLate: false,
      // Whether making the scene holds the page up, as BoardScene says
      // (`blocking`) where the browser compiles nothing in parallel: its
      // first programs compile on the page's thread, behind the spinner
      sceneBlocks: false,
      // How much of the scene's first programs have compiled, 0 to 1, or
      // null where that is not known (BoardScene's `progress`)
      sceneProgress: null,
      // Whether the scene is compiling a new Quality tier's programs
      // (BoardScene's `compiling`), behind the spinner
      sceneCompiling: false,
      // On for the update that switches between the 2.5D board and the
      // scene, whose transforms must not be blended
      sceneSwitching: false,
      // Whether the 2.5D board is on its way to lying flat, in 2D: until it
      // is, it and its pieces keep their depth (.board-depth)
      flattening: false,
      // Between 2D and 3D the scene takes the board over, and hands it back,
      // lying flat as the 2D board does: going in, it is to lie flat until
      // it shows (sceneFlat), then rises to its view; coming out, it shows
      // on until it has lain down (sceneLeaving), and 3D is left then
      sceneFlat: false,
      sceneLeaving: false,
      // Between 2.5D and 3D the scene's materials, pool of light and disorder
      // fade: going in, it is to be plain until it shows (scenePlain); coming
      // out, it shows on until it is plain again (sceneFading)
      scenePlain: false,
      sceneFading: false,
      // The 3D board's zoom, as shown; ui.board3DZoom is it as saved. While
      // a pinch or the wheel zooms, it is ahead of the saved one.
      zoom: clampZoom(this.$store.state.ui.board3DZoom),
      zooming: false,
      pinching: false,
      // On for the update that gives the board its new space, whose size
      // and place it takes at once, without a transition
      resizing: false,
      // The window's height that the perspective is worked out from: the
      // screen's, taken with the space's size, so that the board's
      // perspective changes with its size and place, in the same pass
      screenHeight: this.$q.screen.height,
      // The square the pointer is over on the 3D board, and whether a click
      // there would do anything
      sceneHoverState: { coord: null, valid: false },
      // The wrapper's cursor over the 3D board, or null
      sceneCursor: null,
      // Whether a tilt (or turntable) drag has moved since the last press:
      // the click that ends it selects nothing
      panMoved: false,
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
    // How many times as fast the board animates (Animation Speed): the
    // transitions' durations are divided by it, as --animation-speed
    animationSpeed() {
      return animationSpeedOf(this.$store.state.ui);
    },
    disableAnimations() {
      return (
        !this.$store.state.ui.animateBoard ||
        this.scrubbingBar ||
        this.skippingPlies
      );
    },
    // Whether the 2D board, its square size and the large coordinates ease
    // to where a toggle of the coordinates takes them; else they go at once,
    // as everything does in 3D, with the board's animations off, and while
    // the container goes without a transition (resizing, rotating,
    // switching to or from the scene; finishing: finishAnimations)
    labelsEase() {
      return (
        !this.sceneShowing &&
        !this.disableAnimations &&
        !this.resizing &&
        !this.rotating &&
        !this.sceneSwitching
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
    // The evaluation bar as the scene draws it on its panel, or null for
    // none: what the 2D board gives its WdlBar
    sceneEvaluation() {
      if (!this.showEvaluation || !this.boardEvalWdl) {
        return null;
      }
      return {
        wdl: this.boardEvalWdl,
        evaluation: this.evaluation,
        mode: this.boardEvalBarMode,
        vertical: this.isVertical,
      };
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
        this.$store.state.ui.turnIndicator &&
        !(
          this.$store.state.ui.flatCounts &&
          !this.$store.getters["game/forcedOff"].includes("flatCounts")
        );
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
    storeView() {
      return this.$store.getters["ui/boardView"];
    },
    // The view the board is in: 3D still while the scene lies down for 2D, or
    // fades for 2.5D
    boardView() {
      return (this.sceneLeaving && this.storeView === "2d") ||
        (this.sceneFading && this.storeView === "2.5d")
        ? "3d"
        : this.storeView;
    },
    // Whether the board is tilted: not the 2D one shown until the scene
    // takes over from it
    board3D() {
      return this.boardView !== "2d" && !(this.sceneFlat && !this.sceneShowing);
    },
    // Whether the scene is to lie as the 2D board does
    sceneLies() {
      return this.sceneFlat || this.sceneLeaving;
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

      // Width components (in units of B)
      const yAxisW = axisLabels ? 1.5 * EMK : 0;
      const boardW = 1;
      const unplayedHW = showUnplayed && !this.isVertical ? 1.75 / S : 0;
      const totalW = yAxisW + boardW + unplayedHW;

      // Height components (in units of B)
      // (2 em between the board and the reserve under it: .board-container's
      // --reserve-gap)
      const axisH = axisLabels
        ? (showUnplayed && this.isVertical ? GAP_EM : AXIS) * EMK
        : 0;
      const headerH = this.headerEm * EMK;

      const boardH = 1;
      const unplayedVH =
        showUnplayed && this.isVertical ? this.reserveDepth / S : 0;
      // With the reserve under the board, the large coordinates' row lies
      // between the two (labelsBetween): the letters centred in it, as much
      // space above them as below. The board has no padding of its own, so
      // that gap is the row's height (axisH), counted once wherever it is.
      const totalH = headerH + boardH + unplayedVH + axisH;

      return totalW / totalH;
    },
    // How tall the two rows over the board are together (the clocks, the
    // move number, the turn indicator), in em
    headerEm() {
      const showUnplayed = this.$store.state.ui.unplayedPieces;
      const showTurn = this.$store.state.ui.turnIndicator;
      const showMoveNum = this.showMoveNumber;
      const showTimer = this.showGameTimer;
      const timerH = showTimer ? 1.75 : 0;
      const turnH = showTurn ? 2.25 : 0;
      const moveNumH = showMoveNum ? 1.75 : 0;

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
      return row1H + row2H;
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
    // Whether the 2D board lays the reserve under it as the 3D board does
    // (Vertical Layout Style: Full, and always in 2.5D), so that nothing
    // moves between them: the panel as deep, the gap between the board and
    // the panel as tall (ownGapFrame), each player's pieces in a line of
    // their own (Piece.vue; the store's ui/fullLayout)
    fullLayout() {
      // (as the view the board is in has it, while the scene fades for 2.5D)
      return (
        this.$store.getters["ui/fullLayout"] &&
        !(
          this.sceneFading &&
          this.boardView === "3d" &&
          this.$store.state.ui.verticalLayoutStyle !== "full"
        )
      );
    },
    // Which layout the board has (fullLayout), and in which view: a change
    // of it between 2D and 2.5D eases as a change of the style does
    // (easeStyle); to or from 3D, the board and the scene hand over instead
    fullLayoutView() {
      return {
        full: this.fullLayout,
        view: this.boardView,
      };
    },
    // How deep the panel under the board is (Vertical Layout), in squares:
    // one in 2D (Vertical Layout Style: Compact), where each unplayed piece
    // lies on its own in one line; in the tilted views, and in 2D with
    // Full, as deep as the panel beside the board is wide, the same two
    // lines of piles standing in it, laid across it (Piece.vue,
    // scene3d/layout.js unplayedPlace)
    reserveDepth() {
      return (this.board3D && !this.sceneLies) || this.fullLayout
        ? UNPLAYED
        : 1;
    },
    // How much taller than its own 2 em the 2D board's gap between the
    // board and the reserve under it is, in px, when it is laid out as the
    // 3D board (fullLayout, as the 2.5D board always is): what the scene's
    // frame adds there (utils/frameBands.js settled), worked out from the
    // size the container is going to have, never from one on its way; kept
    // while 3D is wanted, for the board shown until the scene is, and the
    // one shown again as it is left.
    ownGapFrame() {
      if (
        !this.fullLayout ||
        !this.isVertical ||
        !this.labelsBetween ||
        !this.space ||
        !this.size
      ) {
        return 0;
      }
      const width = /px$/.test(this.width) ? parseFloat(this.width) : 0;
      const size = this.config.size;
      if (!width) {
        return 0;
      }
      const board = boardWidth({
        width,
        size,
        axisLabels: true,
        unplayed: false,
      });
      // (the coordinates' em as the container has it, from the square size
      // the board keeps, which may be a fraction of a px off its width)
      const kept = this.squareSizeEnd || this.squareSize;
      const em = Math.min(
        MAX_EM,
        EMK * (kept && Math.abs(kept - board) <= 1 ? kept : board)
      );
      // (measured again once the font has loaded: axisFont)
      const rank = this.rankLine(size, em, this.axisFont);
      if (!rank) {
        return 0;
      }
      return gapExtra({
        space: this.space,
        width,
        height:
          this.headerEm * em + board + (UNPLAYED * board) / size + GAP_EM * em,
        top: this.topDeadSpace || null,
        board,
        column: AXIS * em,
        gap: GAP_EM * em,
        rank,
        size,
      });
    },
    // Whether the file letters lie between the board and the reserve under
    // it, for this board's layout (the store's ui/labelsBetween)
    labelsBetween() {
      return this.$store.getters["ui/labelsBetween"](this.isVertical);
    },
    // Whether the large coordinates are shown, on the frame round the board
    largeLabels() {
      const { ui } = this.$store.state;
      return Boolean(ui.axisLabels && !ui.axisLabelsSmall);
    },
    // The board's width (boardSize.js) for the container's and what lies
    // beside the board, as its observer will measure it once laid out
    // again; null before the container has a width
    squareSizeAhead() {
      const width = /px$/.test(this.width) ? parseFloat(this.width) : 0;
      if (!width) {
        return null;
      }
      return boardWidth({
        width,
        size: this.config.size,
        axisLabels: this.largeLabels,
        unplayed: this.$store.state.ui.unplayedPieces && !this.isVertical,
      });
    },
    isVertical() {
      return (
        this.$store.state.ui.verticalLayout &&
        (!this.$store.state.ui.verticalLayoutAuto ||
          (this.space && this.space.width < this.space.height))
      );
    },
    // The buttons are sm only where md cannot fit: a row of them at md wider
    // than the space, or a column at sm that fits beside the board where one
    // at md does not (too tall for the space, or too wide for the gap), so
    // the board keeps its size there. Never merely because the board leaves
    // no gap above it: the 2D board makes room for the row (topDeadSpace),
    // and the 3D scene fills the space behind them whatever their size.
    isSmallToggles() {
      if (
        this.$q.screen.height >= this.$q.screen.sizes.sm &&
        this.$q.screen.width >= this.$q.screen.sizes.sm
      ) {
        return false;
      }
      const rowMD = boardTogglesLength(this.toggleCount, false);
      if (!this.space) return rowMD > this.$q.screen.width;
      const hGap = (this.space.width - this.estimatedBoardWidth) / 2;
      // A column beside the board that fits in sm but not in md (too tall for
      // the space, or too wide for the gap): sm, rather than a row that
      // takes room from the board
      const columnSM =
        hGap >= BOARD_TOGGLES_HEIGHT_SM &&
        boardTogglesLength(this.toggleCount, true) <= this.space.height;
      const columnMD =
        hGap >= BOARD_TOGGLES_HEIGHT_MD && rowMD <= this.space.height;
      if (columnSM && !columnMD) {
        return true;
      }
      return rowMD > this.space.width;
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
    // Outside the 3D view, this is all the scene costs: every watcher and
    // handler for it reads this first and returns
    sceneWanted() {
      return this.boardView === "3d";
    },
    sceneShowing() {
      return (
        this.sceneWanted &&
        this.sceneState === "ready" &&
        Boolean(this.sceneLayout)
      );
    },
    // The indication over the board while sceneLoading: at once where the
    // scene holds the page up as it is made, or for a new Quality tier; for
    // a scene made while the page goes on, once it has taken a while
    // (sceneLate), fading in
    sceneIndicated() {
      return (
        this.sceneLoading &&
        (this.sceneCompiling || this.sceneBlocks || this.sceneLate)
      );
    },
    sceneIndicationFades() {
      return this.sceneBuilding && !this.sceneBlocks && !this.sceneCompiling;
    },
    // The spinner over the board, from the moment 3D is chosen until the
    // scene's first frame, while a scene is being made: not for a return to
    // a scene kept, nor once it can't be made (the board shown meanwhile
    // stays, as it always has); and while the scene compiles a new Quality
    // tier
    sceneLoading() {
      return (
        this.sceneWanted &&
        ((this.sceneBuilding &&
          (this.sceneState === "loading" || this.sceneState === "loaded")) ||
          this.sceneCompiling)
      );
    },
    // The turntable's view, in 3D with the turntable chosen, or null
    sceneTurntable() {
      if (
        !this.sceneWanted ||
        this.$store.state.ui.board3DRotation !== "turntable"
      ) {
        return null;
      }
      return this.turntable;
    },
    sceneLayout() {
      if (!this.sceneWanted || !this.scene3d || !this.sceneMetrics) {
        return null;
      }
      return this.scene3d.layout.boardLayout(this.sceneMetrics, {
        size: this.config.size,
      });
    },
    scenePerspective() {
      if (!this.sceneWanted || !this.scene3d) {
        return 0;
      }
      return this.scene3d.camera.perspectiveDistance({
        screenHeight: this.screenHeight,
        perspective: this.$store.state.ui.perspective,
        orthographic: this.orthographic,
      });
    },
    // How much of a faded buried piece shows (Piece.vue), in 2.5D
    fadeBuriedOpacity() {
      return this.board3D
        ? this.$store.state.ui.board3DFadeBuriedOpacity
        : null;
    },
    // How far the frame's top stands above the board, for the header that
    // sits on it
    frameLip() {
      if (!this.sceneShowing) {
        return null;
      }
      return this.scene3d.dimensions.LIP * this.sceneLayout.unit + "px";
    },
    // Where the scene's camera is, as the DOM's perspective-origin: with the
    // board at the space's top, as far down as the space it was measured in
    // was high, so that while the space changes height, the DOM is seen from
    // where the canvas, at the space's top too, was drawn from. Else, the
    // centre, as the canvas and board are.
    sceneOrigin() {
      if (!this.sceneShowing || !this.topDeadSpace) {
        return null;
      }
      return `50% ${this.sceneMetrics.space.height / 2}px`;
    },
    // The scale and offset that fit the scene's board into the space, from
    // when the scene has been measured, for its first frame
    sceneFit() {
      if (!this.sceneLayout) {
        return null;
      }
      return this.scene3d.camera.fit({
        rotation: this.boardRotation,
        turntable: this.sceneTurntable,
        metrics: this.sceneMetrics,
        layout: this.sceneLayout,
        perspective: this.scenePerspective,
        // The turntable's size is the default tilt's
        home: this.$store.state.ui.defaults.boardRotation,
      });
    },
    // The fit, zoomed about the board's centre
    sceneView() {
      if (!this.sceneLayout) {
        return null;
      }
      return this.scene3d.camera.zoomed({
        base: this.sceneFit,
        zoom: this.zoom,
        rotation: this.boardRotation,
        turntable: this.sceneTurntable,
        metrics: this.sceneMetrics,
        layout: this.sceneLayout,
        perspective: this.scenePerspective,
      });
    },
    // The view the scene is to show, which BoardScene moves the container
    // and the camera to together
    sceneTarget() {
      if (!this.sceneView) {
        return null;
      }
      // (as the 2D board lies)
      if (this.sceneLies) {
        return {
          rotation: [0, 0],
          ...(this.sceneTurntable ? { turntable: [0, 0] } : {}),
          scale: 1,
          x: 0,
          y: 0,
          flat: 1,
          plain: 1,
        };
      }
      // (as plain as the 2.5D board)
      const plain = this.scenePlain || this.sceneFading ? 1 : 0;
      if (this.sceneTurntable) {
        return {
          plain,
          rotation: [0, 0],
          turntable: [this.sceneTurntable[0], this.sceneTurntable[1]],
          ...this.sceneView,
        };
      }
      return {
        plain,
        rotation: [this.boardRotation[0], this.boardRotation[1]],
        ...this.sceneView,
      };
    },
    // Whether the view eases to a change, where the 2.5D board's transform
    // would have its transition
    sceneEases() {
      return (
        !this.disableAnimations &&
        !this.rotating &&
        !this.zooming &&
        !this.resizing
      );
    },
    // The scene's share of the gap under the board (reserveGapFrame), in px,
    // while it shows; else null
    sceneGapExtra() {
      return this.sceneShowing
        ? (this.sceneMetrics && this.sceneMetrics.reserveExtra) || 0
        : null;
    },
    // While the scene shows, BoardScene sets the container's transform, and
    // the transform has no key here, so that no update clears it
    containerStyle() {
      const style = {
        width: this.width,
        "margin-top": this.topDeadSpace ? this.topDeadSpace + "px" : "auto",
        "margin-bottom": "auto",
        "--reserve-gap-frame": this.reserveGapFrame + "px",
        "--axis-ink": this.axisInk,
      };
      // What the scene had on screen of a toggle of the large coordinates
      // as it was left (takeLabels), held until the 2D board eases on from
      // there: its width, its gap's row, and how far open they are
      if (this.labelsHeld) {
        style.width = this.labelsHeld.width + "px";
        style["--labels-open"] = this.labelsHeld.open;
        style["--reserve-gap-row"] = this.labelsHeld.gap + "px";
      }
      // The panel as deep as the scene last drew it (holdDepth), held as
      // far between the two Vertical Layout Styles' depths, until it eases
      // back to its own from there (releaseDepth, styleStep)
      // The panel's depth on its way (depthShown), on the container alone:
      // a property its descendants do not inherit, so that a frame of its
      // ease lays the grid out again without working out every piece's
      // style anew
      if (this.depthShown !== null) {
        style["--reserve-depth-shown"] = this.depthShown + "fr";
      }
      if (this.depthOwed && this.depthShown !== null) {
        style["--layout-full"] = (this.depthShown - 1) / (UNPLAYED - 1);
        if (this.depthWidth !== null) style.width = this.depthWidth + "px";
      }
      // A centred board with the taller gap grows down only, its top where
      // the 2D board's is: down by half of what its gap has more than the
      // 2D board's. Only where there is that gap (the reserve under the
      // board, the letters between them), and gone in the update that it
      // goes in, so that the scene is never measured with one left over.
      if (
        !this.topDeadSpace &&
        this.isVertical &&
        this.labelsBetween &&
        this.$store.state.ui.unplayedPieces
      ) {
        if (this.gapSettling) {
          // (as its row eases back to the 2D board's, which the board has
          // already: its own more, ownGapFrame, in --reserve-gap)
          style.top = this.ownGapFrame
            ? `calc((var(--reserve-gap-row) - var(--reserve-gap)) / 2 + ${
                this.ownGapFrame / 2
              }px)`
            : "calc((var(--reserve-gap-row) - var(--reserve-gap)) / 2)";
        } else if (this.reserveGapFrame) {
          style.top = this.reserveGapFrame / 2 + "px";
        }
      }
      // (the board's top edge where the scene drew it, as it was left
      // mid-toggle: holdTop)
      if (this.labelsHeld && this.labelsHeld.top !== null) {
        style.top = this.labelsHeld.top + "px";
      }
      if (!this.sceneShowing) {
        style.transform = this.CSS3DTransform;
      }
      return style;
    },
    // The 2.5D board's transform (the scene's is set by BoardScene). A tilt
    // past the 2.5D board's limit, from the 3D view, shows at the limit,
    // and stays as it is until it is tilted here.
    CSS3DTransform() {
      const x = this.boardRotation[0];
      const y = this.rotating
        ? this.boardRotation[1]
        : Math.min(1, this.boardRotation[1]);
      const magnitude = Math.sqrt(x * x + y * y);
      const scale = this.scale;
      const translate = `${this.x}px, ${this.y}px`;

      const rotateZ = -x * y * MAX_ANGLE * 1.5 + "deg";

      const rotate3d = [y, x, 0, magnitude * MAX_ANGLE + "deg"].join(",");

      return this.board3D
        ? `translate(${translate}) scale(${scale}) rotateZ(${rotateZ}) rotate3d(${rotate3d})`
        : "";
    },
    // Whether the view is being turned or zoomed, by any gesture: a drag (the
    // middle button's too), two fingers, the wheel or a trackpad's pinch
    viewGesture() {
      return this.rotating || this.zooming || this.pinching;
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
        now - this.animatedAt < ANIMATION_MS / this.animationSpeed
      ) {
        container.classList.add("finishing");
        void container.offsetWidth;
        container.classList.remove("finishing");
        // Each piece has arrived, so it takes the z-index of its place. The
        // browser says its slide was cut short too late for that (Firefox),
        // and a piece from the reserve would cover the next ones to move.
        forEach(this.board.pieces, (piece, id) => {
          const component = this.$refs[id] && this.$refs[id][0];
          if (component) {
            component.releaseZIndex();
          }
        });
        // (and the board's size, with the coordinates)
        this.sizeEased();
      }
      this.animatedAt = now;
    },
    shortkey({ srcKey }) {
      if (srcKey === "cancelMove") {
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
    // The square at a point on the page: the 2D board's square there, or
    // the 3D board's as picked
    coordFromPoint(x, y) {
      if (typeof x !== "number" || typeof y !== "number") {
        return null;
      }
      if (this.sceneShowing) {
        const hit = this.scenePick(x, y);
        return (hit && hit.square) || null;
      }
      return this.coordFromTarget(document.elementFromPoint(x, y));
    },
    currentHighlighterColor() {
      return toHexColor(
        this.$store.state.ui.highlighterColor ||
          this.$store.state.ui.theme.colors.primary
      );
    },
    currentArrowColor() {
      return toHexColor(
        this.$store.state.ui.arrowColor ||
          this.$store.state.ui.theme.colors.primary
      );
    },

    // The tool of the annotation mode that's on, in its own color, if any.
    // The Highlighter paints the squares a click or a drag passes over, and
    // its secondary button erases highlights. In Arrows a drag draws an
    // arrow and a click highlights a square, and the secondary button erases
    // both.
    annotationTool() {
      if (this.isDrawingArrows) {
        return { tool: "arrow", color: this.currentArrowColor() };
      }
      if (this.isHighlighting) {
        return { tool: "highlight", color: this.currentHighlighterColor() };
      }
      return null;
    },

    // A stroke edits a copy of the position's annotations, shown on the board
    // as it goes, and saves it to the position's annotation note when it ends
    startDraft() {
      const { squares, arrows } =
        this.$store.getters["game/positionAnnotations"];
      return {
        plyID: this.$store.getters["game/positionPlyID"],
        squares: { ...squares },
        arrows: arrows.concat(),
        changed: false,
      };
    },
    updateDraft() {
      const draft = this.annotating && this.annotating.draft;
      if (draft) {
        draft.changed = true;
        this.$store.dispatch("game/SET_ANNOTATION_DRAFT", draft);
      }
    },
    finishDraft(draft) {
      if (draft && draft.changed) {
        this.$store.dispatch("game/SET_POSITION_ANNOTATIONS", {
          plyID: draft.plyID,
          squares: draft.squares,
          arrows: draft.arrows,
        });
      } else {
        this.$store.dispatch("game/SET_ANNOTATION_DRAFT", null);
      }
    },

    highlightColorAt(coord) {
      return this.$store.getters["game/visibleHighlighterSquares"][coord];
    },
    // A square carries at most one highlight
    paintSquare(coord, color) {
      const squares = this.annotating.draft.squares;
      if (squares[coord] !== color) {
        squares[coord] = color;
        this.updateDraft();
      }
    },
    eraseSquare(coord) {
      const squares = this.annotating.draft.squares;
      if (coord in squares) {
        delete squares[coord];
        this.updateDraft();
      }
    },
    eraseArrowsAt(coord) {
      const draft = this.annotating.draft;
      const size = this.config.size;
      const kept = draft.arrows.filter(
        (arrow) => !arrowTouchesSquare(arrow, coord, size)
      );
      if (kept.length !== draft.arrows.length) {
        draft.arrows = kept;
        this.updateDraft();
      }
    },
    // Drawing an arrow that already exists in the same color removes it,
    // which is also how touch devices (with no right-click) erase arrows.
    // Drawing it in another color recolors it.
    addArrow(from, to, color) {
      const draft = this.annotating.draft;
      const key = arrowKey(from, to);
      const index = draft.arrows.findIndex(
        (arrow) => arrowKey(arrow.from, arrow.to) === key
      );
      if (index < 0) {
        draft.arrows = draft.arrows.concat([{ from, to, color }]);
      } else if (draft.arrows[index].color === color) {
        draft.arrows = draft.arrows.filter((arrow, i) => i !== index);
      } else {
        draft.arrows = draft.arrows.concat();
        draft.arrows[index] = { from, to, color };
      }
      this.updateDraft();
    },

    // A stroke begins on the square at `coord`: the 2D board's own under the
    // pointer, or the 3D board's as picked (scenePress)
    annotationStart(event, coord) {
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
      if (coord === undefined) {
        coord = this.coordFromTarget(event.target);
      }
      if (!coord) {
        return;
      }
      const mode = this.annotationTool();
      if (!mode) {
        return;
      }
      // Without this the whole drag is delivered to the starting square, so
      // we would never learn which square the pointer ends up on.
      if (
        event.pointerId !== undefined &&
        event.target.hasPointerCapture &&
        event.target.hasPointerCapture(event.pointerId)
      ) {
        event.target.releasePointerCapture(event.pointerId);
      }

      // (the 3D board takes a touch's touchstart)
      const isTouch =
        event.pointerType === "touch" || event.type === "touchstart";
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
        draft: this.startDraft(),
      };
      window.addEventListener("pointerup", this.annotationEnd);
      window.addEventListener("pointercancel", this.annotationEnd);
      window.addEventListener("mousedown", this.annotationChord, true);

      if (mode.tool === "highlight") {
        if (!erasing) {
          // A stroke that starts on a highlight in its color takes
          // highlights away, so a click on one removes it
          this.annotating.unpainting =
            this.annotating.draft.squares[coord] === mode.color;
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

    // The stroke goes on over the square at `coord`: the 2D board's own
    // under the pointer, or the 3D board's as picked (sceneHover)
    annotationMove(event, coord) {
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
      if (coord === undefined) {
        // In 3D, the scene's picking moves the stroke
        if (this.sceneShowing) {
          return;
        }
        coord = this.coordFromTarget(event.target);
      }
      const session = this.annotating;

      if (session.tool === "highlight") {
        if (coord) {
          this.applyHighlightAt(coord);
        } else {
          // Off the board: back on, it goes on from where it comes in
          session.last = null;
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
      this.arrowPreview = null;
      window.removeEventListener("pointerup", this.annotationEnd);
      window.removeEventListener("pointercancel", this.annotationEnd);
      window.removeEventListener("mousedown", this.annotationChord, true);

      if (!session) {
        this.annotating = null;
        return;
      }
      this.suppressNextClick();

      if (!session.cancelled && session.tool === "arrow" && !session.erasing) {
        const coord = event
          ? this.coordFromPoint(event.clientX, event.clientY)
          : null;
        const target = coord ? snapToOrthogonal(session.from, coord) : null;
        if (target) {
          this.addArrow(session.from, target, session.color);
        } else if (!coord) {
          // Let go off the board: nothing to draw
        } else if (this.highlightColorAt(coord) === session.color) {
          // Clicking a highlight that already matches the selected color
          // clears it — and only it, so arrows touching this square survive.
          this.eraseSquare(coord);
        } else {
          // A click with no drag can't be an arrow, so treat it as a quick
          // highlight in the arrow's color. On an existing highlight of some
          // other color this recolors it; clicking again then removes it.
          this.paintSquare(coord, session.color);
        }
      }
      this.annotating = null;
      this.finishDraft(session.draft);
    },

    // The Highlighter's stroke paints, or takes away, the squares it passes:
    // every one from the last it was over, so a quick drag (or one the 3D
    // board picks once a frame) leaves no gaps
    applyHighlightAt(coord) {
      const session = this.annotating;
      if (!session || coord === session.last) {
        return;
      }
      const passed = session.last
        ? squaresOnSegment(session.last, coord, this.config.size).slice(1)
        : [coord];
      session.last = coord;
      passed.forEach((square) => {
        if (session.erasing || session.unpainting) {
          this.eraseSquare(square);
        } else {
          this.paintSquare(square, session.color);
        }
      });
    },
    // The Arrows tool's eraser takes both arrows and highlights, since it
    // can draw both. The Highlighter's eraser only takes highlights.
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
    // The 3D board's input: what the 2D board's squares and stones do, at
    // what is drawn under the pointer (BoardScene's pickAt). Listened for
    // while the scene shows, and only then.
    listenForScene(listen) {
      const wrapper = this.$refs.wrapper;
      if (!wrapper || listen === this.sceneListening) {
        return;
      }
      this.sceneListening = listen;
      const method = listen ? "addEventListener" : "removeEventListener";
      wrapper[method]("click", this.sceneClick);
      wrapper[method]("contextmenu", this.sceneContextMenu);
      wrapper[method]("pointermove", this.scenePointerMove);
      wrapper[method]("mouseleave", this.sceneLeave);
      wrapper[method]("dblclick", this.sceneDoubleClick);
      const capture = { capture: true, passive: false };
      wrapper[method]("mousedown", this.scenePress, capture);
      wrapper[method]("touchstart", this.scenePress, capture);
      if (!listen) {
        window.removeEventListener("pointermove", this.gesturePointer, true);
        window.removeEventListener("blur", this.gestureBlur);
        window.removeEventListener("pointerup", this.gestureRelease, true);
        window.removeEventListener("pointercancel", this.gestureRelease, true);
        cancelAnimationFrame(this.sceneHoverFrame);
        this.sceneHoverFrame = null;
        this.sceneHoverEvent = null;
        this.scenePressed = null;
        this.panMoved = false;
        this.scenePointer = null;
        this.sceneHover(null);
      }
    },
    // What is drawn at a client point, or null; nothing while the board
    // turns or flips, which is input's to wait out
    scenePick(x, y) {
      const scene = this.$refs.scene;
      if (!scene || scene.isTurning()) {
        return null;
      }
      return scene.pickAt(x, y);
    },
    sceneBusy() {
      return !this.$refs.scene || this.$refs.scene.isTurning();
    },
    sceneClick(event) {
      this.sceneTap(event, false);
    },
    sceneContextMenu(event) {
      this.sceneTap(event, true);
    },
    // A click (or, with `alt`, a right click) on the 3D board
    sceneTap(event, alt) {
      const pressed = this.scenePressed;
      if (!alt) {
        this.scenePressed = null;
        // The click that ends a drag of the view. Rarely reached: the click
        // a left-button or one-finger turn ends with is swallowed
        // (dragSwallowClick). This guards a click that does arrive.
        if (this.panMoved) {
          this.panMoved = false;
          return;
        }
      }
      if (this.sceneBusy()) {
        if (alt) {
          event.preventDefault();
        }
        return;
      }
      const hit = this.scenePick(event.clientX, event.clientY);
      // As a click on the 2D board, one pressed on something else and let
      // go here is a click on neither
      if (!alt && pressed && !samePick(pressed.hit, hit)) {
        return;
      }
      if (hit && alt) {
        event.preventDefault();
      }
      if (hit && hit.square) {
        selectSquare(this, hit.square, alt);
      } else if (hit && hit.piece) {
        if (pieceIsSelectable(this, hit.piece)) {
          selectReservePiece(this, hit.piece, alt);
        }
      } else if (hit && hit.panel) {
        if (!alt) {
          this.dropPiece();
        }
      } else if (
        alt &&
        (event.target === this.$refs.wrapper ||
          event.target === this.$refs.container)
      ) {
        event.preventDefault();
        this.resetBoardRotation();
      }
    },
    // A press on the 3D board: on anything that can be picked, what it was
    // pressed on, for its click (a press that moves past its slop turns the
    // board instead, dragDown); annotating, on a square, the start of its
    // stroke
    scenePress(event) {
      this.panMoved = false;
      const touch = event.type === "touchstart";
      // A touch forgets the mouse: where it rested, and what it hovered, are
      // not looked at again once the board settles (sceneRehover)
      if (touch && this.scenePointer) {
        this.scenePointer = null;
        this.sceneHover(null);
      }
      if (touch ? event.touches.length !== 1 : event.button === 1) {
        return;
      }
      const point = touch ? event.touches[0] : event;
      const hit = this.scenePick(point.clientX, point.clientY);
      this.scenePressed = { hit };
      if (!hit) {
        return;
      }
      if (touch || event.button === 0) {
        event.stopPropagation();
      }
      if (hit.square && this.isAnnotating) {
        // A touch's stroke is the touch's alone: no mouse events after it
        if (touch) {
          event.preventDefault();
        }
        this.annotationStart(event, hit.square);
      }
    },
    // A mouse's move hovers, one pick a frame; an annotation's stroke goes on
    // under any pointer
    scenePointerMove(event) {
      if (event.pointerType !== "mouse" && !this.annotating) {
        return;
      }
      this.sceneHoverEvent = event;
      if (this.sceneHoverFrame === null) {
        this.sceneHoverFrame = requestAnimationFrame(() => {
          this.sceneHoverFrame = null;
          const latest = this.sceneHoverEvent;
          this.sceneHoverEvent = null;
          if (latest) {
            this.sceneHover(latest);
          }
        });
      }
    },
    // Where the mouse is while the view is turned or zoomed, wherever on the
    // page it goes, to hover there once the gesture ends
    gesturePointer(event) {
      if (event.pointerType === "mouse") {
        this.scenePointer = {
          clientX: event.clientX,
          clientY: event.clientY,
          pointerType: event.pointerType,
        };
      }
    },
    // Focus lost while the view turns or zooms: the button's release, a
    // trackpad's gestureend, the fingers' lifting or the wheel's last event
    // may never come. The gesture ends where it is.
    gestureBlur() {
      this.endViewGesture(true);
    },
    // A mouse or a pen let go, or taken over by the browser, while the view
    // turns: once the drag's own handlers have had it, a drag they leave
    // under way (and no drag begun since) ends (a release outside the window
    // they missed). Not a finger's: its drag ends by its own pointerup or
    // pointercancel (dragUp, dragCancel), or two fingers' by their touchend
    // or touchcancel (or blur, or going stale).
    gestureRelease(event) {
      if (
        event.pointerType === "touch" ||
        (event.type === "pointerup" && event.buttons & 5)
      ) {
        return;
      }
      const drag = this.dragCount;
      setTimeout(() => {
        if (this.dragCount === drag) {
          this.endViewGesture(false);
        }
      }, RELEASE_WAIT);
    },
    // Ends the view's turn and zoom where they are, as their own ends would;
    // `all`: the zoom too
    endViewGesture(all) {
      if (this.middleFrom) {
        this.middleRelease();
      } else if (this.rotating && !this.pinching) {
        this.rotating = false;
        this.panEnded = true;
        this.restView();
      }
      if (!all) {
        return;
      }
      if (this.pinching) {
        cancelAnimationFrame(this.pinchFrame);
        this.pinchFrame = null;
        this.pinchDistance = null;
        this.pinching = false;
        this.zooming = false;
        this.rotating = false;
        this.panEnded = true;
        this.setZoom(this.zoom, true);
        if (this.pinchTilt) {
          this.pinchTilt = null;
          this.restView();
        }
      } else if (this.zooming) {
        clearTimeout(this.wheelZoomTimer);
        this.wheelZoomTimer = null;
        this.setZoom(this.zoom, true);
        this.zooming = false;
      }
    },
    sceneLeave() {
      cancelAnimationFrame(this.sceneHoverFrame);
      this.sceneHoverFrame = null;
      this.sceneHoverEvent = null;
      this.scenePointer = null;
      this.sceneHover(null);
    },
    // The pointer at `event`'s point, or gone (null). While the board turns
    // or flips, or the view is turned or zoomed (viewGesture), nothing
    // changes: the mouse is looked at again once the board has settled, or
    // the gesture has ended (sceneRehover).
    sceneHover(event) {
      if (event && event.pointerType === "mouse") {
        this.scenePointer = {
          clientX: event.clientX,
          clientY: event.clientY,
          pointerType: event.pointerType,
        };
      }
      if (event && (this.sceneBusy() || this.viewGesture)) {
        return;
      }
      const hit = event ? this.scenePick(event.clientX, event.clientY) : null;
      const coord = hit && hit.square ? hit.square : null;
      if (event && this.annotating) {
        this.annotationMove(event, coord);
      }
      if (event && event.pointerType !== "mouse") {
        return;
      }
      if (coord !== this.sceneHoverState.coord) {
        this.sceneHoverState = { coord, valid: hoverSquare(this, coord) };
      }
      if (coord && this.isAnnotating) {
        this.sceneCursor = "crosshair";
      } else if (
        (coord && this.sceneHoverState.valid) ||
        (hit && hit.piece && pieceIsSelectable(this, hit.piece))
      ) {
        this.sceneCursor = "pointer";
      } else {
        this.sceneCursor = null;
      }
    },
    // What lies under a mouse held still over the 3D board, again: once a
    // turn or flip has settled, and whenever what can be picked changes (a
    // move takes a piece from the reserve, the board's size changes, or a
    // move ends without an animation, whose end would have looked again)
    sceneRehover() {
      if (this.sceneListening && this.scenePointer) {
        this.sceneHover(this.scenePointer);
      }
    },
    // Whether the user is doing something with the board that a change of
    // Quality tier must not land in (BoardScene's `busy`): turning or zooming
    // the view (the wheel's zoom till it has settled; no longer once it has
    // had no input for GESTURE_STALE_MS), a resize till it has settled,
    // stepping through the game by the scrubber or the wheel, holding down a
    // hotkey that turns or flips the board, or a slider in Settings
    sceneUserBusy() {
      const { sliding, transformHeld } = this.$store.state.ui;
      const gesture =
        (this.rotating || this.zooming || this.pinching) &&
        performance.now() - this.viewInputAt < GESTURE_STALE_MS;
      return Boolean(
        gesture ||
          this.resizing ||
          this.scrubbing ||
          this.isWheelScrubbing ||
          sliding ||
          transformHeld
      );
    },
    // Input to a turn or zoom of the view
    viewInput() {
      this.viewInputAt = performance.now();
    },
    // A double click resets the zoom where nothing is picked
    sceneDoubleClick(event) {
      if (!this.sceneBusy() && !this.scenePick(event.clientX, event.clientY)) {
        this.resetZoom();
      }
    },
    // The view and the board jump to their new places, without a
    // transition, until the next frame; or, with `settle` (a change of
    // layout), until the board's own size observers (resizeBoard,
    // resizeSquare, which Quasar reports some 100 ms after the change) have
    // measured it and that has been drawn, and no longer than LAYOUT_SETTLE.
    // Called again while one waits, it waits again from then.
    jumpView(settle = false) {
      this.resizing = true;
      cancelAnimationFrame(this.resizeFrame);
      this.resizeFrame = null;
      if (settle) {
        clearTimeout(this.resizeTimer);
        clearTimeout(this.settleTimer);
        this.settleTimer = null;
        this.resizeTimer = setTimeout(this.endJump, LAYOUT_SETTLE);
        this.jumpSince = performance.now();
      } else if (!this.resizeTimer) {
        this.resizeFrame = requestAnimationFrame(this.endJump);
      }
    },
    // A layout change's jump, once the board's size has been measured and
    // has settled: two frames after the last report, so that the measured
    // layout is drawn by then
    jumpMeasured() {
      // Not a report of a size from before the change: Quasar's observers
      // report OBSERVER_DEBOUNCE ms after the size they report
      if (
        !this.resizeTimer ||
        performance.now() - this.jumpSince < OBSERVER_DEBOUNCE
      ) {
        return;
      }
      // The size measured may lay the board out again, which its observers
      // report in turn: once none has come for as long, it has settled
      clearTimeout(this.settleTimer);
      this.settleTimer = setTimeout(() => {
        this.settleTimer = null;
        cancelAnimationFrame(this.resizeFrame);
        this.resizeFrame = requestAnimationFrame(() => {
          this.resizeFrame = requestAnimationFrame(this.endJump);
        });
      }, OBSERVER_DEBOUNCE + 50);
    },
    // The coordinates' font's measure (axisInk), as it is drawn now
    measureInk() {
      const container = this.$refs.container;
      if (!container) return;
      const ink = letterInk(getComputedStyle(container).fontFamily);
      if (ink > 0) this.axisInk = ink;
      forgetLines();
      this.axisFont++;
    },
    // The widest rank number's line on a board of `size`, in px, with the
    // coordinates' em `em` px (as scene3d/layout.js measure reads it from
    // the board: rankWidth), in the coordinates' font as it was measured
    // the `font`th time (axisFont: each line is measured anew for each)
    rankLine(size, em, font) {
      const container = this.$refs.container;
      let widest = 0;
      for (let n = 1; container && n <= size; n++) {
        widest = Math.max(widest, lineWidth(String(n), container, em, font));
      }
      return widest;
    },
    // The gap's row has eased, or (no `event`) is there at once from now.
    // (One cut short goes on to a new value, or ends with the timer.)
    // An end told while the row is not yet where it eases to is ignored.
    // What that can stop: an ease that completes in the very frame in which
    // script has already given the gap a new value, before the styles were
    // worked out again; the browser still tells that ease's end, and it
    // would end the new one's state a frame after it began. (Not an ease
    // replaced on its way: that one is told as cancelled, never as ended.)
    // Unproven: neither that case nor the settle once seen to skip its ease
    // (Task 60, review m-2) was ever reproduced. An end wrongly ignored is
    // made up by the timer.
    gapEased(event = null) {
      if (event && event.propertyName === "--reserve-gap-row") {
        const container = this.$refs.container;
        const row = this.gapRowNow();
        const to = container
          ? parseFloat(
              getComputedStyle(container).getPropertyValue("--reserve-gap")
            )
          : NaN;
        if (row !== null && isFinite(to) && Math.abs(row - to) > 0.05) {
          return;
        }
      }
      if (!event || event.propertyName === "--reserve-gap-row") {
        clearTimeout(this.gapEaseTimer);
        this.gapEasing = false;
        this.gapSettling = false;
        this.gapLettersGone();
        if (!event && this.gapSettleOwed) {
          // (a settle not yet begun: there at once too)
          this.gapSettleOwed = false;
          if (!this.sceneShowing) this.reserveGapFrame = this.ownGapFrame;
        }
      }
    },
    // The letters that stayed as the gap shut (axisLeave) go
    gapLettersGone() {
      const gone = this.gapLetters;
      this.gapLetters = [];
      gone.forEach((done) => done());
    },
    // A toggle of the large coordinates in 3D that the scene has found
    // nothing to ease for is over
    sceneLabelsStale() {
      const scene = this.$refs.scene;
      if (!scene || !scene.layoutEasing()) {
        this.sceneLabelsEasing = false;
      }
    },
    // The gap under the board as the board under the canvas has it now, in
    // its own px (its row, wherever a transition has it); null with none
    gapRowNow() {
      const container = this.$refs.container;
      const row = container
        ? parseFloat(
            getComputedStyle(container).getPropertyValue("--reserve-gap-row")
          )
        : NaN;
      return isFinite(row) ? row : null;
    },
    // The 2D board's gap, easing back from the scene's (gapSettling, or
    // about to: gapSettleOwed), stays where it is from now: 3D is wanted
    // again, and the scene will take it over from there once it shows.
    // (Left to ease on, it would be cut short by the layout's jump for 3D.)
    holdGap() {
      if (!this.gapSettling && !this.gapSettleOwed) return;
      const container = this.$refs.container;
      const row = this.gapRowNow();
      const own = container
        ? parseFloat(
            getComputedStyle(container).getPropertyValue("--reserve-gap")
          )
        : NaN;
      // (what the row has more than the 2D board's gap, and what that gap
      // has of its own more than 2 em: ownGapFrame)
      const held =
        this.gapSettling && row !== null && isFinite(own)
          ? Math.max(row - own, 0) + this.ownGapFrame
          : this.reserveGapFrame;
      this.gapSettleOwed = false;
      this.gapEased();
      this.reserveGapFrame = held;
      // (until the scene shows: given up before, the gap eases on)
      this.gapHeld = held > 0;
    },
    // How much of the scene's taller gap (reserveGapFrame) the scene draws
    // now, in px, its own ease wherever it is; null where it draws none
    sceneGapDrawn() {
      const scene = this.$refs.scene;
      const extra = (this.sceneMetrics && this.sceneMetrics.reserveExtra) || 0;
      const short = scene && extra ? scene.gapShortPx() : null;
      return short === null
        ? null
        : Math.min(Math.max(extra - short, 0), extra);
    },
    // The 2D board, shown again with what the scene last drew of its taller
    // gap, eases back to its own (gapSettleOwed): once it is drawn so with
    // its transitions on, which a jump of the layout (resizing) or the
    // switch (sceneSwitching) turns off; the `resizing` watcher asks again
    settleGap() {
      if (
        !this.gapSettleOwed ||
        this.sceneShowing ||
        this.sceneSwitching ||
        this.resizing
      ) {
        return;
      }
      this.gapSettleOwed = false;
      // (to the 2D board's own: none, or, laid out as the 3D board, the
      // same as the scene's, with nothing to ease)
      const own = this.ownGapFrame;
      if (
        own
          ? Math.abs(this.reserveGapFrame - own) > GAP_SAME_PX
          : this.reserveGapFrame
      ) {
        this.easeGap(true);
      }
      this.reserveGapFrame = own;
    },
    // Vertical Layout Style turned to Full or to Compact in 2D, with the
    // reserve under the board: the panel eases to its new depth, the gap
    // to its new height and the container to its new width and place on
    // one clock and one curve, the gap's (.gap-easing, where the
    // container's --layout-full eases from 0, Compact, to 1, Full); the
    // panel's depth and the board's size, taken ahead, follow it frame by
    // frame (styleStep), and the reserve's pieces go to their new places
    // as pieces do; so too going between 2D and 2.5D, which is laid out as
    // Full, the tilt easing meanwhile. Where nothing eases (the board's
    // animations off, the layout jumping), or in 3D, it is there at once.
    easeStyle() {
      const was = this.depthShown;
      this.endStyle(true);
      if (
        this.sceneWanted ||
        !this.size ||
        !this.isVertical ||
        !this.$store.state.ui.unplayedPieces
      ) {
        return;
      }
      // The board's size as it will be, taken ahead as a toggle of the
      // large coordinates takes it (the largeLabels watcher): its em, and
      // with it the gap, are for that size from the start. (Not while such
      // a toggle eases it, which goes on to its own.)
      let ahead = this.labelEase ? null : this.squareSizeAhead;
      if (ahead !== null && Math.abs(ahead - this.squareSize) <= 1) {
        ahead = null;
      }
      if (!this.labelsEase) {
        if (ahead !== null) this.squareSize = ahead;
        return;
      }
      this.depthShown = was === null ? (this.fullLayout ? 1 : UNPLAYED) : was;
      if (ahead !== null) {
        this.styleSize = { from: this.squareSize, to: ahead };
        this.squareSizeEnd = ahead;
        this.sizeHeld = true;
        this.scaleStyle();
      }
      this.easeGap();
      this.styleFrame = requestAnimationFrame(this.styleStep);
    },
    // A frame of easeStyle's ease: the panel's depth and the board's size
    // as far on their way as the container's --layout-full is on its own
    styleStep() {
      this.styleFrame = null;
      const container = this.$refs.container;
      const share = container
        ? parseFloat(
            getComputedStyle(container).getPropertyValue("--layout-full")
          )
        : NaN;
      const end = this.fullLayout ? 1 : 0;
      const cut =
        (!this.gapEasing && !this.gapSettling) ||
        this.sceneWanted ||
        this.resizing;
      const done = isFinite(share) && Math.abs(share - end) < 1e-4;
      if (!isFinite(share) || done || cut) {
        this.endStyle();
        // (the gap's own ease is over with it, unless its row goes on: a
        // toggle of the large coordinates begun meanwhile; or this one was
        // cut short, by 3D wanted again or a jump of the layout, which
        // takes its transitions off: what the gap does then is not this
        // ease's to end)
        if (!done || cut) return;
        const row = this.gapRowNow();
        const to = parseFloat(
          getComputedStyle(container).getPropertyValue("--reserve-gap")
        );
        if (row === null || !isFinite(to) || Math.abs(row - to) <= 0.05) {
          this.gapEased();
        }
        return;
      }
      this.depthShown = 1 + (UNPLAYED - 1) * share;
      const size = this.styleSize;
      if (size && this.labelEase) {
        // (a toggle of the large coordinates has taken the size over)
        this.styleSize = null;
      } else if (size) {
        if (size.share === undefined) size.share = share;
        const way = end - size.share;
        const p = way
          ? Math.min(Math.max((share - size.share) / way, 0), 1)
          : 1;
        this.squareSize = size.from + (size.to - size.from) * p;
        if (this.labelScaling) {
          this.scaleLabels(this.squareSize);
        }
      }
      this.styleFrame = requestAnimationFrame(this.styleStep);
    },
    // easeStyle's ease of the board's size (styleSize), as a toggle of the
    // large coordinates eases it: the board drawn at the size it goes to
    // from the start, scaled each frame to the size it has on the way
    // (scaleLabels), so that no piece's style is worked out anew in a frame
    scaleStyle() {
      this.labelScaling = true;
      this.scaleLabels(this.squareSize);
    },
    // easeStyle's ease is over: the panel as deep as its style has it, and
    // the board's size the one taken ahead; or, `cut` short by another, the
    // size where it is
    endStyle(cut = false) {
      cancelAnimationFrame(this.styleFrame);
      this.styleFrame = null;
      this.depthShown = null;
      this.depthEasing = false;
      const size = this.styleSize;
      this.styleSize = null;
      if (size && !this.labelEase) {
        if (!cut) this.squareSize = size.to;
        this.sizeEased();
      }
    },
    // The gap under the board eases from now (.gap-easing), or, with
    // `settling`, eases without the letters fading in (.gap-settling):
    // ended by its row's transition, else, with none run, after this
    easeGap(settling = false) {
      this.gapEasing = !settling;
      this.gapSettling = settling;
      clearTimeout(this.gapEaseTimer);
      this.gapEaseTimer = setTimeout(
        () => this.gapEased(),
        (4 * ANIMATION_MS) / this.animationSpeed + 200
      );
    },
    // The large coordinates turned on or off in 2D (largeLabels): the board
    // eases to the square size `to` taken ahead (or, with none, keeps its
    // own), and the coordinates' column (and row) open or shut, over the
    // same time and curve as the container's width
    // ($generic-hover-transition), frame by frame, from one clock: the
    // square size, and with it the coordinates' em and the pieces' strokes
    // and rings, and each coordinates' line's --axis-open (axisEnter,
    // axisLeave). The board's observer's sizes on the way are not taken
    // meanwhile (sizeHeld).
    easeLabels(to, taken = false) {
      cancelAnimationFrame(this.labelEaseFrame);
      // One cut short: what was leaving goes now, and what comes in its
      // place starts from where it was. (Not what was taken over from the
      // scene as it left: that goes on.)
      if (!taken) {
        this.axesEasing = this.axesEasing.filter((axis) => {
          if (axis.to) {
            return true;
          }
          axis.done();
          return false;
        });
      }
      const from = this.squareSize;
      // How far open the coordinates are on screen (--labels-open), and
      // where that goes
      const open = this.labelsOpenNow();
      const end = this.largeLabels ? 1 : 0;
      this.labelEase = {
        from,
        to: to === null ? from : to,
        open: open === null ? 1 - end : open,
        end,
      };
      this.labelsEasing = true;
      if (to !== null) {
        this.squareSizeEnd = to;
        this.sizeHeld = true;
      } else if (this.labelScaling) {
        this.unscaleLabels();
      }
      this.labelScaling = to !== null;
      if (this.labelScaling) {
        // (from now: the board is drawn at the size it goes to as soon as
        // this is rendered, which, begun in a frame's own turn as a
        // takeover from the scene is, may be before the next frame's)
        this.scaleLabels(from);
      }
      this.labelEaseAt = timelineNow();
      clearTimeout(this.sizeHoldTimer);
      this.sizeHoldTimer = setTimeout(this.labelsEaseStale, SIZE_EASE_MS);
      this.labelEaseFrame = requestAnimationFrame(this.labelsEaseStep);
    },
    // The 2D board, shown again while the scene's layout eased with a
    // toggle of the large coordinates, takes what the scene had on screen
    // (`left`: BoardScene's labelsShown) and holds it, to ease on from
    // there once its transitions are on again (releaseLabels): the board's
    // width, the container's, the gap's row and how far open the
    // coordinates are; their lines as far open, those that were going
    // (kept by axisLeave) too.
    takeLabels(left) {
      const ahead = this.squareSizeAhead;
      this.sizeEased();
      this.gapEased();
      this.gapSettleOwed = false;
      this.reserveGapFrame = this.ownGapFrame;
      // (the container's width too: not holdDepth's)
      this.depthWidth = null;
      this.labelsHeld = {
        open: left.open,
        gap: left.gap,
        width: left.width,
        top: null,
        at: left.top === undefined ? null : left.top,
      };
      this.labelsOwed = true;
      if (ahead !== null) {
        this.squareSize = left.board;
        this.squareSizeEnd = ahead;
        this.sizeHeld = true;
      }
      const hold = (el, kind, to, done) => {
        if (this.axisInGap(kind)) {
          // (shown as far as --labels-open, with the gap)
          if (!to) this.gapLetters.push(done);
          return;
        }
        el.style.setProperty("--axis-open", left.open);
        el.classList.add("axis-easing");
        this.axesEasing.push({ el, kind, to, done });
      };
      const going = this.sceneAxes;
      this.sceneAxes = [];
      going.forEach(({ el, kind, done }) => hold(el, kind, 0, done));
      const container = this.$refs.container;
      if (container && this.largeLabels) {
        [
          ["x", ".x-axis"],
          ["y", ".y-axis"],
        ].forEach(([kind, selector]) => {
          const el = container.querySelector(selector);
          if (el && !going.some((axis) => axis.el === el)) {
            hold(el, kind, 1, () => {});
          }
        });
      }
    },
    // What a toggle of the large coordinates has on screen on the 2D board
    // as it eases, for the scene to carry on from (BoardScene's
    // easeLabelsFrom): { open, gap, unit, centre }, how far open they are,
    // and in px the gap under the board, a square, and the board's middle
    // across the space (null where the board is turned or tilted)
    labelsShown() {
      const container = this.$refs.container;
      const wrapper = this.$refs.wrapper;
      const board = container ? container.querySelector(".board") : null;
      const open = this.labelsOpenNow();
      if (!board || !wrapper || open === null) return null;
      const flat = /^(none|matrix\(1, 0, 0, 1, )/.test(
        getComputedStyle(container).transform
      );
      const rect = board.getBoundingClientRect();
      return {
        open,
        going: this.largeLabels ? null : this.labelsGoing(container, open),
        // (the gap under the board, as its row has it)
        gap: this.gapRowNow(),
        unit: (flat ? rect.width : this.squareSize) / this.config.size,
        centre: flat
          ? rect.left + rect.width / 2 - wrapper.getBoundingClientRect().left
          : null,
      };
    },
    // The large coordinates on their way out, `open` shown, as they are
    // whole, in px, for the scene to draw on its frame and carry on with
    // (BoardScene's easeLabelsFrom): { em, column, rank, gap, under }, their
    // em, the numbers' column and the widest of their lines, and the
    // letters' gap between the board and the reserve or, with none, their
    // row; null with none to carry on
    labelsGoing(container, open) {
      const y = container.querySelector(".y-axis");
      if (!y || !(open > 0.02)) return null;
      // (a line as it is whole: it is as far open as its --axis-open)
      const whole = (el, side) => {
        if (!el) return 0;
        const share = el.style.getPropertyValue("--axis-open");
        return (
          (parseFloat(getComputedStyle(el)[side]) || 0) /
          (share === "" ? 1 : Math.max(Number(share), 0.02))
        );
      };
      const between = this.axisInGap("x");
      const row = between ? this.gapRowNow() : null;
      return {
        em: parseFloat(getComputedStyle(container).fontSize),
        column: whole(y, "width"),
        rank: Math.max(
          0,
          ...[...y.children].map(
            (el) => parseFloat(getComputedStyle(el).width) || 0
          )
        ),
        // (the gap's row shuts as far as they are shown)
        gap: row === null ? 0 : row / open,
        under: between
          ? 0
          : whole(container.querySelector(".x-axis"), "height"),
      };
    },
    // What takeLabels holds eases on to the 2D board's own, from now
    releaseLabels() {
      if (!this.labelsOwed) return;
      this.labelsOwed = false;
      this.easeLabels(this.sizeHeld ? this.squareSizeEnd : null, true);
      if (this.isVertical && this.$store.state.ui.unplayedPieces) {
        this.easeGap();
      }
      this.labelsHeld = null;
      this.releaseDepth();
    },
    // What takeLabels holds is let go: the 2D board is as it ends, at once
    dropLabels() {
      cancelAnimationFrame(this.labelsReleaseFrame);
      this.dropDepth();
      if (!this.labelsOwed && !this.labelsHeld) return;
      this.labelsOwed = false;
      this.labelsHeld = null;
      this.sizeEased();
      this.gapEased();
    },
    // The board's top edge, held by takeLabels, goes where the scene drew
    // it (labelsHeld.at): the container's top is set to put it there, now
    // that the 2D board is laid out with the rest of what is held. (The
    // board lies where its width, the gap's row, its panel and the header
    // put it, which the scene's ease of its place need not have matched.)
    holdTop() {
      const held = this.labelsHeld;
      const container = this.$refs.container;
      const wrapper = this.$refs.wrapper;
      const board = container ? container.querySelector(".board") : null;
      if (!held || held.top !== null || held.at === null || !board) return;
      const top =
        board.getBoundingClientRect().top - wrapper.getBoundingClientRect().top;
      const now = parseFloat(getComputedStyle(container).top) || 0;
      this.labelsHeld = { ...held, top: now + held.at - top };
    },
    // Where the 2D board is on screen, flat, for the scene to carry on from
    // as it takes over (BoardScene's easeLabelsFrom): { top, centre, unit,
    // depth }, in px in the space its top edge, its middle across and a
    // square, and how deep the panel under it is, in squares (null with
    // none); null where it is turned or tilted, or not laid out
    boardShown() {
      const container = this.$refs.container;
      const wrapper = this.$refs.wrapper;
      const board = container ? container.querySelector(".board") : null;
      if (!board || !wrapper || !this.config.size) return null;
      if (
        !/^(none|matrix\(1, 0, 0, 1, )/.test(
          getComputedStyle(container).transform
        )
      ) {
        return null;
      }
      const space = wrapper.getBoundingClientRect();
      const rect = board.getBoundingClientRect();
      if (!rect.width) return null;
      const unit = rect.width / this.config.size;
      const panel =
        this.isVertical && this.$store.state.ui.unplayedPieces
          ? container.querySelector(".unplayed-bg")
          : null;
      return {
        top: rect.top - space.top,
        centre: rect.left + rect.width / 2 - space.left,
        unit,
        depth: panel ? panel.getBoundingClientRect().height / unit : null,
      };
    },
    // The 2D board, shown again as 3D is left, takes the depth the scene
    // last drew the panel under the board with (sceneDepthLeft): deeper
    // than its own under Compact, whose panel is a square deep; as far
    // between the two Vertical Layout Styles' as that depth is (the
    // container's --layout-full), eased back to its own from there once
    // its transitions are on again (releaseDepth). With nothing to ease
    // (the board's animations off, 2.5D's panel as deep), its own at once.
    holdDepth() {
      const drawn = this.sceneDepthLeft;
      this.sceneDepthLeft = null;
      if (
        drawn === null ||
        this.disableAnimations ||
        this.board3D ||
        !this.isVertical ||
        !this.$store.state.ui.unplayedPieces ||
        !this.squareSize ||
        Math.abs(drawn - this.reserveDepth) *
          (this.squareSize / this.config.size) <=
          0.5
      ) {
        return;
      }
      this.endStyle(true);
      this.depthShown = Math.min(Math.max(drawn, 1), UNPLAYED);
      this.depthOwed = true;
      // (and the container as wide as it was for the scene: a window that
      // the board's height fits, whose deeper panel made the board smaller)
      const container = this.$refs.container;
      const width = container
        ? parseFloat(getComputedStyle(container).width)
        : 0;
      this.depthWidth = width > 0 ? width : null;
    },
    // What holdDepth holds eases on to the 2D board's own depth, from now:
    // on the gap's clock and curve, the container's --layout-full easing
    // to its style's, the panel's depth following it (styleStep). (After a
    // toggle of the large coordinates taken over from the scene, with it:
    // releaseLabels.)
    releaseDepth() {
      if (
        !this.depthOwed ||
        this.labelsOwed ||
        this.sceneShowing ||
        this.sceneSwitching ||
        this.resizing
      ) {
        return;
      }
      this.depthOwed = false;
      const width = /px$/.test(this.width) ? parseFloat(this.width) : null;
      const held =
        this.depthWidth !== null &&
        width !== null &&
        Math.abs(this.depthWidth - width) > 1;
      this.depthWidth = null;
      if (!this.labelsEase || this.board3D) {
        this.depthShown = null;
        return;
      }
      if (!this.gapEasing && !this.gapSettling) {
        this.easeGap(true);
      }
      // (the board's size, which a narrower container gave it, eases with
      // the container's width to its own, taken ahead, as easeStyle has it;
      // with the container's width the same, it is kept)
      const ahead = this.squareSizeAhead;
      if (
        held &&
        !this.labelEase &&
        ahead !== null &&
        Math.abs(ahead - this.squareSize) > 1
      ) {
        this.styleSize = { from: this.squareSize, to: ahead };
        this.squareSizeEnd = ahead;
        this.sizeHeld = true;
        this.scaleStyle();
      }
      this.depthEasing = true;
      cancelAnimationFrame(this.styleFrame);
      this.styleFrame = requestAnimationFrame(this.styleStep);
    },
    // What holdDepth holds is let go: the panel is its own, at once
    dropDepth() {
      if (!this.depthOwed) return;
      this.depthOwed = false;
      this.depthWidth = null;
      this.depthShown = null;
    },
    // The coordinates' lines that stayed, shut, while the scene's layout
    // eased as they were turned off (axisLeave) go
    sceneAxesGone() {
      const gone = this.sceneAxes;
      this.sceneAxes = [];
      gone.forEach(({ done }) => done());
      // (the scene's measurements are of the board without them)
      if (gone.length && this.sceneWanted) {
        this.$nextTick(this.measureScene);
      }
    },
    // How far open the large coordinates are, from 0 to 1, wherever the
    // container's transition has it (--labels-open); null with none
    labelsOpenNow() {
      const container = this.$refs.container;
      const open = container
        ? parseFloat(
            getComputedStyle(container).getPropertyValue("--labels-open")
          )
        : NaN;
      return isFinite(open) ? open : null;
    },
    // easeLabels's ease is let go, should its frames have stopped coming
    // while the page is still drawn (labelsEaseStep's frame lost), once its
    // time has gone by on the document's clock, which its transitions run
    // by: never while they are still on their way, however long a frame was
    // in coming. (That clock moves only as frames are drawn: on a hidden
    // page it stands still, so this only looks again, and the ease ends at
    // the first frame once the page is shown, its transitions over by then)
    labelsEaseStale() {
      const left =
        ANIMATION_MS / this.animationSpeed - (timelineNow() - this.labelEaseAt);
      if (left > 0) {
        this.sizeHoldTimer = setTimeout(
          this.labelsEaseStale,
          Math.max(left, 16)
        );
      } else {
        this.sizeEased();
      }
    },
    // A frame of easeLabels's ease: the square size and the coordinates'
    // lines are as far on their way as the container's --labels-open is on
    // its own (one clock and one curve for them, the container's width,
    // the gap and the letters in it; cut short, each goes on from where it
    // is, as that transition does)
    labelsEaseStep() {
      this.labelEaseFrame = null;
      const ease = this.labelEase;
      if (!ease) {
        return;
      }
      const open = this.labelsOpenNow();
      if (open === null || Math.abs(open - ease.end) < 1e-4) {
        this.sizeEased();
        return;
      }
      const way = ease.end - ease.open;
      const p = way ? Math.min(Math.max((open - ease.open) / way, 0), 1) : 1;
      const size = ease.from + (ease.to - ease.from) * p;
      if (this.sizeHeld) {
        this.squareSize = size;
      }
      this.axesEasing.forEach(({ el }) =>
        el.style.setProperty("--axis-open", open)
      );
      if (this.labelScaling) {
        this.scaleLabels(size);
      }
      this.labelEaseFrame = requestAnimationFrame(this.labelsEaseStep);
    },
    // A frame of easeLabels's (or easeStyle's) ease of the board's size,
    // `size` on the way:
    // all that is sized from the board's square size (the pieces and their
    // strokes, the squares and what is on them, the analysis drawn over
    // them) is laid out at the size it is going to, and scaled to the
    // board's width as the grid lays it out in this frame. Only the
    // coordinates and the header, which take the container's em, are laid
    // out at the size on the way. So no piece's style is worked out anew
    // in a frame: that, for every piece, each frame, was what made the ease
    // slow. (A reserve piece's share of the gap under the board, in px, is
    // scaled back: it eases with the gap's row, as its translate.)
    scaleLabels(size) {
      const container = this.$refs.container;
      const board = container ? container.querySelector(".board") : null;
      const end = this.squareSizeEnd;
      if (!board || !end) {
        return;
      }
      container.style.fontSize = Math.min(MAX_EM, EMK * size) + "px";
      // (its width as laid out, whatever the 2.5D board's transform)
      const width = parseFloat(getComputedStyle(board).width);
      if (!(width > 0)) {
        return;
      }
      // (a square as the browser lays it out at either size, in 64ths of
      // a px, so that each is drawn at the width it has at the board's:
      // the layers laid out at a whole 64th, scaled about their middle)
      const snap = (length) => Math.floor(length * 64) / 64;
      const laid = snap(end);
      const squares = this.config.size;
      const scale = snap(width / squares) / snap(laid / squares);
      const shift = ((scale - 1) * laid) / 2;
      board.querySelectorAll(LABEL_LAYERS).forEach(({ style }) => {
        style.width = laid + "px";
        style.height = laid + "px";
        style.right = "auto";
        style.bottom = "auto";
        style.translate = `${shift}px ${shift}px`;
        style.scale = `${scale} ${scale} ${scale}`;
      });
      const row =
        this.isVertical && this.$store.state.ui.unplayedPieces
          ? this.gapRowNow()
          : null;
      board.querySelectorAll(":scope > .pieces > .piece").forEach((el) => {
        if (
          row !== null &&
          !el.classList.contains("crossing") &&
          el.firstElementChild &&
          el.firstElementChild.classList.contains("unplayed")
        ) {
          el.style.translate = `0 ${row / scale}px`;
        } else if (el.style.translate) {
          el.style.removeProperty("translate");
        }
      });
    },
    // The board's size is no longer eased by scaling it (scaleLabels): what
    // was laid out at the size it was going to is laid out at its own
    unscaleLabels() {
      this.labelScaling = false;
      const container = this.$refs.container;
      if (!container) {
        return;
      }
      container.style.removeProperty("font-size");
      const board = container.querySelector(".board");
      if (!board) {
        return;
      }
      board
        .querySelectorAll(":scope > .pieces > .piece")
        .forEach(({ style }) => style.removeProperty("translate"));
      board
        .querySelectorAll(LABEL_LAYERS)
        .forEach(({ style }) =>
          ["width", "height", "right", "bottom", "translate", "scale"].forEach(
            (name) => style.removeProperty(name)
          )
        );
    },
    // Whether a coordinates' line (of `kind`) is the letters' between the
    // board and the reserve under it: their place is the gap, which eases
    // as they fade (.gap-easing), not their own row
    axisInGap(kind) {
      return (
        kind === "x" && this.isVertical && this.$store.state.ui.unplayedPieces
      );
    },
    // A coordinates' line comes (Board's <transition>): it opens with the
    // board's ease (easeLabels), or, with none, is there at once
    axisEnter(el, done) {
      const kind = el.classList.contains("y-axis") ? "y" : "x";
      if (this.axisInGap(kind)) {
        // (letters still going with the gap go now: these take their place,
        // as much shown)
        this.gapLettersGone();
      }
      if (!this.labelEase || this.axisInGap(kind)) {
        done();
        return;
      }
      el.style.setProperty("--axis-open", this.labelEase.open);
      el.classList.add("axis-easing");
      this.axesEasing.push({ el, kind, to: 1, done });
    },
    // A coordinates' line goes: it shuts with the board's ease, or, with
    // none, goes at once
    axisLeave(el, done) {
      const kind = el.classList.contains("y-axis") ? "y" : "x";
      this.axesEasing = this.axesEasing.filter((axis) => axis.el !== el);
      if (this.sceneShowing && this.sceneLabelsEasing) {
        // In 3D, while the scene's layout eases with them, the line stays,
        // shut (it takes no room: the scene is measured without it), for
        // the 2D board to carry on with if the scene is left meanwhile
        // (takeLabels); else it goes as that ease ends
        el.style.setProperty("--axis-open", 0);
        this.sceneAxes.push({ el, kind, done });
        return;
      }
      if (this.axisInGap(kind) && this.gapEasing && !this.sceneShowing) {
        // The letters in the gap stay till it has shut, shown as far as it
        // is open (--labels-open)
        this.gapLetters.push(done);
        return;
      }
      if (!this.labelEase || this.axisInGap(kind)) {
        done();
        return;
      }
      el.style.setProperty("--axis-open", this.labelEase.open);
      el.classList.add("axis-easing");
      this.axesEasing.push({ el, kind, to: 0, done });
    },
    // The board has eased to its new size (or, with no frame drawn, the time
    // it would take has gone by; or what it eases with went at once): the
    // coordinates are open or gone, the square size goes to the one taken
    // ahead and is let go, and the board's own measure taken if it differs
    sizeEased() {
      clearTimeout(this.sizeHoldTimer);
      cancelAnimationFrame(this.labelEaseFrame);
      this.labelEaseFrame = null;
      const ease = this.labelEase;
      this.labelEase = null;
      this.labelsEasing = false;
      if (this.labelScaling) {
        this.unscaleLabels();
      }
      const axes = this.axesEasing;
      this.axesEasing = [];
      axes.forEach(({ el, done }) => {
        el.style.removeProperty("--axis-open");
        el.classList.remove("axis-easing");
        done();
      });
      if (!this.sizeHeld) {
        return;
      }
      this.sizeHeld = false;
      const reported = this.sizeReported;
      this.sizeReported = null;
      if (ease) {
        this.squareSize = ease.to;
      }
      this.squareSizeEnd = null;
      const board = this.$refs.container
        ? this.$refs.container.querySelector(".board")
        : null;
      // Where the board's own measure is not the size eased to, the last
      // size the board's observer reported meanwhile, if that measure agrees
      // with it (one reported on the way, short of the size eased to, does
      // not), and then that measure, if it differs still. (With the board
      // at the size eased to, that size is kept, to the fraction.)
      if (
        reported !== null &&
        board &&
        Math.abs(board.offsetWidth - this.squareSize) > 1 &&
        Math.abs(board.offsetWidth - reported) <= 1
      ) {
        this.squareSize = reported;
      }
      if (board && Math.abs(board.offsetWidth - this.squareSize) > 1) {
        this.squareSize = board.offsetWidth;
      }
    },
    endJump() {
      cancelAnimationFrame(this.resizeFrame);
      clearTimeout(this.resizeTimer);
      clearTimeout(this.settleTimer);
      this.settleTimer = null;
      this.resizeFrame = null;
      this.resizeTimer = null;
      this.resizing = false;
    },
    resizeSquare(size) {
      // Prevent jitter at some dimensions. (While the board eases to a size
      // taken ahead, the sizes on the way are not taken, only kept: the last
      // one is the board's size when the ease ends.)
      if (this.sizeHeld) {
        this.sizeReported = size.width;
      } else if (Math.abs(size.width - this.squareSize) > 1) {
        this.squareSize = size.width;
      }
      this.measureScene();
      this.jumpMeasured();
    },
    resizeBoard(size) {
      this.size = size;
      this.$store.commit("ui/SET_UI", ["boardSize", size]);
      if (this.$store.state.ui.isVertical !== this.isVertical) {
        this.$store.commit("ui/SET_UI", ["isVertical", this.isVertical]);
      }
      this.measureScene();
      this.jumpMeasured();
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
    // once they're rendered, the 2.5D board's fit or the scene's layout and
    // view, each measured once, and the scene drawn, all without a transition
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
        // What was left unmeasured while it waited
        this.measureScene();
        return;
      }
      const first = !this.space;
      this.screenHeight = this.$q.screen.height;
      // The 2.5D board's size as it was, to tell whether it needs a new fit
      // (only the 2.5D board reads its layout here)
      const container = this.$refs.container;
      const before =
        container && this.board3D && !this.sceneShowing
          ? [container.offsetWidth, container.offsetHeight]
          : null;
      this.space = size;
      this.$store.commit("ui/SET_UI", ["boardSpace", size]);
      if (first || !this.size) {
        this.measureScene();
        return;
      }
      this.jumpView();
      // (an ease of the board's size for the space it had ends here, before
      // the size for this one is taken, never after it)
      this.sizeEased();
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
      if (this.sceneShowing) {
        this.measureScene();
        // The scene takes it in the next flush: drawn after that
        this.$nextTick(() => {
          if (this.$refs.scene && this.sceneShowing) {
            this.$refs.scene.drawNow();
          }
        });
      } else if (this.board3D) {
        // The 2.5D board: fitted now, if its size changed, as it would be
        // once the board's observer had seen its new size, and not again then
        const after = [container.offsetWidth, container.offsetHeight];
        if (!isEqual(before, after)) {
          this.fitted = { width: after[0], height: after[1] };
          clearTimeout(this.zoomFitTimer);
          this.zoomFitTimer = null;
          this.zoomFitNow();
        }
      } else {
        this.measureScene();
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
    loadScene() {
      if (this.sceneState !== "idle") {
        return;
      }
      this.sceneState = "loading";
      this.$scene3d().then(
        ({ BoardScene, layout, camera, dimensions }) => {
          if (!this.sceneWanted) {
            // 3D was left while it loaded: make nothing now, and load it
            // again (from the cache) when 3D is chosen again
            this.sceneState = "idle";
            return;
          }
          this.scene3d = Object.freeze({
            BoardScene,
            layout,
            camera,
            dimensions,
          });
          this.sceneState = "loaded";
          this.measureScene();
        },
        () => {
          // The 2.5D board stays, silently, and the next time 3D is chosen
          // it is loaded again
          this.sceneState = "idle";
          this.riseWithoutScene();
        }
      );
    },
    // Not while the space's new size waits to be taken: the container still
    // has the old one, and resizeSpace measures them both together
    measureScene() {
      if (!this.sceneWanted || !this.scene3d || this.spaceFrame !== null) {
        return;
      }
      // (with the gap under the board as the scene's frame makes it:
      // reserveGapFrame)
      const metrics = this.scene3d.layout.settled(
        this.scene3d.layout.measure(this.$refs.wrapper, this.$refs.container),
        {
          size: this.config.size,
          extra: this.sceneLies ? this.ownGapFrame : null,
        }
      );
      // The same measurements again would only rebuild the scene's frame
      if (!isEqual(metrics, this.sceneMetrics)) {
        this.sceneMetrics = Object.freeze(metrics);
      }
    },
    // The scene's layout eases whole with the next change of it
    easeSceneLayout() {
      clearTimeout(this.sceneLabelsTimer);
      this.sceneLabelsEasing = this.sceneShowing && this.sceneEases;
      if (this.sceneLabelsEasing) {
        this.sceneLabelsTimer = setTimeout(
          this.sceneLabelsStale,
          3 * OBSERVER_DEBOUNCE
        );
      }
    },
    // The scene isn't coming, or is gone: the 2.5D board, waiting flat for
    // it, tilts; and 3D is left at once if it was being left
    riseWithoutScene() {
      this.sceneLeft();
      this.sceneFlat = false;
      this.scenePlain = false;
    },
    // The scene has come to rest: 3D is left, if it was being left
    sceneLeft() {
      this.sceneLeaving = false;
      this.sceneFading = false;
    },
    sceneLost() {
      this.sceneState = "lost";
      this.riseWithoutScene();
    },
    sceneReady() {
      this.sceneState = "ready";
      this.endBuilding();
    },
    // Destroys the scene's component, and with it the scene and its WebGL
    // context; coming back to 3D makes them again
    releaseScene() {
      this.sceneReleaseTimer = null;
      this.sceneCompiling = false;
      this.sceneKept = false;
      this.sceneMountable = false;
      if (this.sceneState === "lost") {
        this.sceneState = "loaded";
      }
    },
    // The scene made (or found it can't be): no indication for it
    endBuilding() {
      this.sceneBuilding = false;
      this.sceneBlocks = false;
      this.sceneLate = false;
      this.sceneProgress = null;
      clearTimeout(this.sceneLateTimer);
      this.sceneLateTimer = null;
    },
    // The indication for a scene being made shows once it has taken
    // SCENE_INDICATION_MS from now (3D chosen)
    timeBuilding() {
      clearTimeout(this.sceneLateTimer);
      this.sceneLate = false;
      this.sceneLateTimer = setTimeout(() => {
        this.sceneLateTimer = null;
        this.sceneLate = true;
      }, sceneIndicationDelay());
    },
    sceneUnavailable() {
      this.sceneState = "failed";
      this.riseWithoutScene();
      this.endBuilding();
      this.$store.commit("ui/SET_WEBGL", false);
      if (!noWebGLNoticed) {
        noWebGLNoticed = true;
        this.notifyWarning("noWebGL");
      }
    },
    resetBoardRotation() {
      this.resetZoom();
      if (this.sceneTurntable) {
        this.restTurntable(this.$store.state.ui.defaults.board3DTurntable);
      } else if (this.board3D) {
        this.boardRotation = this.$store.state.ui.defaults.boardRotation;
        this.$store.dispatch("ui/SET_UI", [
          "boardRotation",
          this.boardRotation,
        ]);
        this.zoomFitAfterTransition();
      }
    },
    rotateBoard(event) {
      if (!this.board3D || this.sceneLeaving || this.sceneFading) {
        return;
      }
      this.viewInput();
      // The rest of a drag ended where its end went unseen turns nothing
      if (event.isFirst) {
        this.dragCount++;
        this.panEnded = false;
      } else if (this.panEnded) {
        if (event.isFinal) {
          this.panEnded = false;
        }
        return;
      }
      // Two fingers zoom and tilt by themselves; the pan they began, or end,
      // tilts nothing
      if (this.pinching) {
        if (event.isFinal) {
          this.rotating = false;
        }
        return;
      }

      if (event.isFirst) {
        this.rotating = true;
        this.panMoved = true;
        this.prevBoardRotation = this.shownTilt();
        this.prevTurntable = [this.turntable[0], this.turntable[1]];
        // In 3D with the turntable chosen, every tilt turns the turntable
        this.dragTurntable = Boolean(this.sceneShowing && this.sceneTurntable);
        // Which way a drag turns, by where it began (`start`)
        this.dragSign = this.turnSignAt(event.start);
      }
      if (event.isFinal) {
        this.rotating = false;
      }
      const offset = turnOffset(event.offset, this.dragSign);

      if (this.dragTurntable) {
        const view = this.turntableFrom(this.prevTurntable, offset);
        this.turntable = view;
        if (event.isFinal) {
          this.$nextTick(() => this.restTurntable(view));
        }
        return;
      }
      const [x, y] = this.tiltFrom(
        this.prevBoardRotation,
        offset,
        event.delta.x < 2
      );
      this.boardRotation = [x, y];
      if (event.isFinal) {
        this.$nextTick(() => this.restTilt([x, y]));
      }
    },
    // Where the board's vertical axis meets its plane, in client px: the
    // pivot the view turns about (the container's transform-origin, which
    // the scene's camera turns about too), as drawn. It lies on the
    // container's plane, so the perspective moves it only by the
    // transform's depth, if any.
    turnAxis() {
      const { wrapper, container } = this.$refs;
      if (!wrapper || !container) {
        return null;
      }
      const style = getComputedStyle(container);
      const matrix =
        style.transform && style.transform !== "none"
          ? new DOMMatrix(style.transform)
          : new DOMMatrix();
      const [ox, oy] = style.transformOrigin.split(" ").map(parseFloat);
      let left = 0;
      let top = 0;
      let el = container;
      while (el && el !== wrapper) {
        left += el.offsetLeft;
        top += el.offsetTop;
        el = el.offsetParent;
      }
      if (el !== wrapper) {
        return null;
      }
      let x = left + ox + matrix.m41;
      let y = top + oy + matrix.m42;
      const space = getComputedStyle(wrapper);
      const depth = parseFloat(space.perspective);
      if (depth > 0 && matrix.m43) {
        const [px, py] = space.perspectiveOrigin.split(" ").map(parseFloat);
        const k = depth / (depth - matrix.m43);
        x = px + (x - px) * k;
        y = py + (y - py) * k;
      }
      const rect = wrapper.getBoundingClientRect();
      return { x: rect.left + x, y: rect.top + y };
    },
    // Which way a drag begun at client point `start` turns the board, both
    // sideways and up and down (dragTurn.js's turnSign, turnOffset): against
    // the near edge's way from above the axis, where the board has a far
    // side, a turntable always, a tilt once tilted at all (from straight
    // above a tilt's sideways drag tilts the board to the side, and turns
    // it not at all). Only with Grab Far Side on: off, every drag turns the
    // board as one below the axis does.
    turnSignAt(start) {
      const farSide =
        this.$store.state.ui.board3DGrabFarSide &&
        (this.dragTurntable || this.shownTilt()[1] > 0);
      return farSide && start ? turnSign(start, this.turnAxis(), true) : 1;
    },
    // The tilt as shown: in 2.5D, no more than its limit
    shownTilt() {
      const [x, y] = this.boardRotation;
      return [x, this.sceneShowing ? y : Math.min(1, y)];
    },
    // The tilt `start` dragged by `offset` px. Past its limits it goes on a
    // third as far, until released; near 0, x keeps to 0 while `snap`.
    tiltFrom(start, offset, snap) {
      const max = this.sceneShowing ? SCENE_MAX_TILT : 1;
      let x = start[0] + (ROTATE_SENSITIVITY * offset.x) / this.size.width;
      if (x > 1) {
        x = 1 + (x - 1) / 3;
      } else if (x < -1) {
        x = -1 + (x + 1) / 3;
      }

      const vertical = this.sceneShowing
        ? ELEVATION_SENSITIVITY
        : ROTATE_SENSITIVITY;
      let y = start[1] - (vertical * offset.y) / this.size.width;
      if (y > max) {
        y = max + (y - max) / 3;
      } else if (y < 0) {
        y /= 3;
      }

      if (snap && Math.abs(x) < 0.05) {
        x = 0;
      }
      return [x, y];
    },
    // The turntable `start` dragged by `offset` px: sideways round, without
    // limit, the board's near edge following; up and down from straight
    // above to MAX_ELEVATION, and past them a third as far, until released
    turntableFrom(start, offset) {
      const azimuth =
        start[0] - (TURN_SENSITIVITY * offset.x) / this.size.width;
      let elevation =
        start[1] -
        (ELEVATION_SENSITIVITY * MAX_ANGLE * offset.y) / this.size.width;
      if (elevation > MAX_ELEVATION) {
        elevation = MAX_ELEVATION + (elevation - MAX_ELEVATION) / 3;
      } else if (elevation < 0) {
        elevation /= 3;
      }
      return [azimuth, elevation];
    },
    // Brings a turntable let go of within its limits, its azimuth within one
    // turn (the same view, so the scene eases only the elevation back), and
    // saves it
    restTurntable(view) {
      this.turntable = clampTurntable(view, this.turntable);
      this.$store.dispatch("ui/SET_UI", ["board3DTurntable", this.turntable]);
    },
    // Ends the drag under way, turntable or tilt, as its release would
    restView(scene = this.sceneShowing) {
      if (this.dragTurntable) {
        this.restTurntable(this.turntable);
      } else {
        this.restTilt(this.boardRotation, scene);
      }
    },
    // Brings a tilt let go of within its limits, and saves it.
    // `scene` says whose limits apply: the 3D view's while it shows, or
    // where a tilt it began ends as it leaves
    restTilt([x, y], scene = this.sceneShowing) {
      this.boardRotation = [
        Math.max(-1, Math.min(1, x)),
        Math.max(0, Math.min(scene ? SCENE_MAX_TILT : 1, y)),
      ];
      this.$store.dispatch("ui/SET_UI", ["boardRotation", this.boardRotation]);
      this.zoomFitAfterTransition();
    },
    scroll(event) {
      // Ctrl or Cmd with the wheel zooms the scene (and a trackpad's pinch,
      // which Chromium and Firefox send as one), in place of the page
      if (this.sceneShowing && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        this.wheelZoom(event);
        return;
      }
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
      const step = (quiet) =>
        this.$store.dispatch(action, { half, times: 1, quiet });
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
          step(true);
          const to = at();
          if (to.plyID === from.plyID && to.isDone === from.isDone) {
            break;
          }
          taken.push(from);
        }
        if (taken.length) {
          this.$store.dispatch("game/GO_TO_PLY", {
            ...taken[taken.length - 1],
            quiet: true,
          });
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
    // Shows the zoom, clamped, and saves it if `save`
    setZoom(value, save) {
      let zoom = clampZoom(value);
      if (save) {
        // Saved to the hundredth, as the setting shows it
        zoom = Math.round(zoom * 100) / 100;
        this.zoom = zoom;
        if (zoom !== this.$store.state.ui.board3DZoom) {
          this.$store.dispatch("ui/SET_UI", ["board3DZoom", zoom]);
        }
      } else {
        this.zoom = zoom;
      }
    },
    resetZoom() {
      if (this.sceneShowing) {
        this.setZoom(1, true);
      }
    },
    wheelZoom(event) {
      this.viewInput();
      this.zooming = true;
      const change = -wheelDeltaY(event) * WHEEL_ZOOM;
      this.setZoom(
        this.zoom *
          Math.exp(Math.max(-MAX_WHEEL_ZOOM, Math.min(MAX_WHEEL_ZOOM, change)))
      );
      clearTimeout(this.wheelZoomTimer);
      this.wheelZoomTimer = setTimeout(() => {
        this.wheelZoomTimer = null;
        this.setZoom(this.zoom, true);
        this.zooming = false;
      }, 300);
    },
    // Listens for two fingers (and Safari's trackpad pinch) and the middle
    // button while the scene shows, and only then
    listenForPinch(listen) {
      const wrapper = this.$refs.wrapper;
      if (!wrapper || listen === this.pinchListening) {
        return;
      }
      this.pinchListening = listen;
      const method = listen ? "addEventListener" : "removeEventListener";
      const options = { capture: true, passive: false };
      wrapper[method]("touchstart", this.pinchStart, options);
      wrapper[method]("touchmove", this.pinchMove, options);
      wrapper[method]("touchend", this.pinchEnd, options);
      wrapper[method]("touchcancel", this.pinchEnd, options);
      if ("ongesturechange" in window && !("ontouchstart" in window)) {
        wrapper[method]("gesturestart", this.gestureStart, options);
        wrapper[method]("gesturechange", this.gestureChange, options);
        wrapper[method]("gestureend", this.gestureEnd, options);
      }
      wrapper[method]("mousedown", this.middleStart, options);
      wrapper[method]("auxclick", this.middleClick, options);
      if (!listen) {
        cancelAnimationFrame(this.pinchFrame);
        this.pinchFrame = null;
        this.pinchDistance = null;
        this.pinching = false;
        this.zooming = false;
        // A tilt the scene leaves under way ends there, saved as a release
        // in 3D saves it (the 2.5D board shows no more than its limit)
        if (this.pinchTilt) {
          this.pinchTilt = null;
          this.restView(true);
        }
        this.middleRelease(true);
      }
    },
    pinchStart(event) {
      if (event.touches.length < 2) {
        return;
      }
      if (!this.pinching) {
        this.viewInput();
        cancelAnimationFrame(this.pinchFrame);
        this.pinchFrame = null;
        // A turn the first finger began goes on from where it is, the way
        // it was going: its side, not the two fingers' middle, says which
        const handed = Boolean(this.dragPress && this.dragPress.turning);
        this.dragHandOver();
        this.pinching = true;
        this.zooming = true;
        this.dragTurntable = Boolean(this.sceneTurntable);
        this.pinchSign = handed
          ? this.dragSign
          : this.turnSignAt(touchMiddle(event.touches));
      }
      // From here, with these two fingers: how far apart they are sets the
      // zoom, and where their middle is, the tilt
      this.pinchDistance = touchDistance(event.touches);
      this.pinchZoom = this.zoom;
      this.pinchMiddle = touchMiddle(event.touches);
      this.pinchLastX = this.pinchMiddle.x;
      this.pinchTilt = this.dragTurntable
        ? [this.turntable[0], this.turntable[1]]
        : [this.boardRotation[0], this.boardRotation[1]];
    },
    pinchMove(event) {
      if (!this.pinching || event.touches.length < 2 || !this.pinchDistance) {
        return;
      }
      event.preventDefault();
      this.viewInput();
      this.setZoom(
        (this.pinchZoom * touchDistance(event.touches)) / this.pinchDistance
      );
      const middle = touchMiddle(event.touches);
      const offset = turnOffset(
        {
          x: middle.x - this.pinchMiddle.x,
          y: middle.y - this.pinchMiddle.y,
        },
        this.pinchSign
      );
      if (this.dragTurntable) {
        this.turntable = this.turntableFrom(this.pinchTilt, offset);
      } else {
        this.boardRotation = this.tiltFrom(
          this.pinchTilt,
          offset,
          middle.x - this.pinchLastX < 2
        );
      }
      this.pinchLastX = middle.x;
    },
    pinchEnd(event) {
      if (!this.pinching) {
        return;
      }
      if (event.touches.length >= 2) {
        this.pinchStart(event);
        return;
      }
      if (this.pinchDistance) {
        this.pinchDistance = null;
        this.setZoom(this.zoom, true);
      }
      if (event.touches.length === 0) {
        // After the pan's own last event, which comes after this one; the
        // tilt then eases back within its limits, and is saved
        cancelAnimationFrame(this.pinchFrame);
        this.pinchFrame = requestAnimationFrame(() => {
          this.pinchFrame = null;
          this.pinching = false;
          this.zooming = false;
          if (this.pinchTilt) {
            this.pinchTilt = null;
            this.restView();
          }
        });
      }
    },
    // A left-button or one-finger press on the tilted board, 3D or 2.5D,
    // anywhere in its space (on a square, a piece, the panel or the space
    // around them): a tap, whose click does what it always has, until it
    // moves past its slop (dragTurn.js); from then on a drag that turns the
    // board as the middle button does, from where it passed it, and never a
    // tap. Not a press on a square with the highlighter, whose drag is its
    // stroke, nor on the sound tuning panel.
    dragDown(event) {
      const press = this.dragPress;
      if (press) {
        // A second finger. In 3D two fingers turn and zoom the board by
        // themselves, from the turn as it is (pinchStart takes it over); in
        // 2.5D, which has no such gesture, the turn ends where it is.
        if (
          event.pointerType === "touch" &&
          press.pointerType === "touch" &&
          event.pointerId !== press.pointerId &&
          !this.pinchListening
        ) {
          this.dragHandOver();
        }
        return;
      }
      if (
        !this.board3D ||
        !event.isPrimary ||
        (event.pointerType !== "touch" && event.button !== 0) ||
        (event.pointerType === "mouse" && event.buttons !== 1) ||
        this.middleFrom ||
        this.pinching ||
        (event.target.closest && event.target.closest(".sound-tuning"))
      ) {
        return;
      }
      if (this.isAnnotating && this.pressedSquare(event)) {
        return;
      }
      const start = { x: event.clientX, y: event.clientY };
      this.dragPress = {
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        rules: dragRules(),
        start,
        time: event.timeStamp,
        farthest: 0,
        point: start,
        turning: false,
        // Where the turn began, and the last sideways position it was
        // given (dragPan)
        from: null,
        lastX: 0,
      };
      this.dragListen(true);
    },
    // The square a press is on: the 2D board's under the pointer, or the 3D
    // board's as picked
    pressedSquare(event) {
      if (!this.sceneShowing) {
        return squareTarget(event);
      }
      const hit = this.scenePick(event.clientX, event.clientY);
      return hit && hit.square;
    },
    dragListen(listen) {
      const method = listen ? "addEventListener" : "removeEventListener";
      window[method]("pointermove", this.dragMove, true);
      window[method]("pointerup", this.dragUp, true);
      window[method]("pointercancel", this.dragCancel, true);
      window[method]("blur", this.dragCancel);
      window[method]("contextmenu", this.dragMenu, true);
    },
    // Whether the press, moved to `point` at `time`, can no longer be a tap
    dragPassed(point, time) {
      const press = this.dragPress;
      press.farthest = Math.max(
        press.farthest,
        Math.hypot(point.x - press.start.x, point.y - press.start.y)
      );
      return (
        pressState({
          farthest: press.farthest,
          elapsed: time - press.time,
          slop: slopFor(press.rules, press.pointerType),
          flick: press.rules.flick,
          band: bandFor(press.rules, press.pointerType),
        }) === "turn"
      );
    },
    dragMove(event) {
      const press = this.dragPress;
      if (!press || event.pointerId !== press.pointerId) {
        return;
      }
      // The left button let go where the page didn't see it (a context
      // menu took its release): the press ends here, as a cancel ends it
      if (press.pointerType !== "touch" && !(event.buttons & 1)) {
        this.dragStop();
        return;
      }
      const point = { x: event.clientX, y: event.clientY };
      press.point = point;
      if (press.turning) {
        this.rotateBoard(this.dragPan(point, false, false));
      } else if (this.dragPassed(point, event.timeStamp)) {
        // The turn begins here, by nothing: what the press moved within
        // its slop turns nothing
        press.turning = true;
        press.from = point;
        press.lastX = point.x;
        // Its moves wherever the pointer goes, off the board and the page
        try {
          this.$refs.wrapper.setPointerCapture(event.pointerId);
        } catch (error) {
          // Gone already: its release is on its way
        }
        if (press.pointerType !== "touch") {
          this.grabPage(true);
        }
        this.rotateBoard(this.dragPan(point, true, false));
      }
    },
    // Let go: a turn ends there; a press that went past its slop without
    // turning (a flick held too long) is no tap either
    dragUp(event) {
      const press = this.dragPress;
      if (!press || event.pointerId !== press.pointerId) {
        return;
      }
      const point = { x: event.clientX, y: event.clientY };
      if (press.turning) {
        this.rotateBoard(this.dragPan(point, false, true));
        this.dragSwallowClick(press.pointerId);
      } else if (this.dragPassed(point, event.timeStamp)) {
        this.dragSwallowClick(press.pointerId);
      }
      this.dragEnd();
    },
    // The pointer taken by the browser, or the window losing focus: a turn
    // ends where it is (dragStop). No click follows either.
    dragCancel(event) {
      const press = this.dragPress;
      if (
        !press ||
        (event.type === "pointercancel" && event.pointerId !== press.pointerId)
      ) {
        return;
      }
      this.dragStop();
    },
    // A context menu (the native one, or longPress.js's for a held finger)
    // while the press may yet be a tap: the press is the menu's, and ends,
    // never to turn the board
    dragMenu() {
      const press = this.dragPress;
      if (press && !press.turning) {
        this.dragEnd();
      }
    },
    // Ends the press with no release of its own: a turn where it is, as
    // its release would end it there; no click is swallowed, none coming
    dragStop() {
      const press = this.dragPress;
      if (press.turning) {
        this.rotateBoard(this.dragPan(press.point, false, true));
      }
      this.dragEnd();
    },
    // A second finger: the one-finger press ends, a turn under way left to
    // two fingers where they turn the board (3D), ended where it is where
    // they don't (2.5D)
    dragHandOver() {
      const press = this.dragPress;
      if (!press) {
        return;
      }
      if (press.turning) {
        if (this.pinchListening) {
          this.rotating = false;
        } else {
          this.rotateBoard(this.dragPan(press.point, false, true));
        }
      }
      this.dragEnd();
    },
    dragEnd() {
      const press = this.dragPress;
      if (!press) {
        return;
      }
      this.dragPress = null;
      this.dragListen(false);
      if (press.turning) {
        const { wrapper } = this.$refs;
        if (wrapper && wrapper.hasPointerCapture(press.pointerId)) {
          wrapper.releasePointerCapture(press.pointerId);
        }
        if (press.pointerType !== "touch") {
          this.grabPage(false);
        }
        // Out of the tilted view mid-drag, which no longer turns it
        if (!this.board3D) {
          this.rotating = false;
        }
      }
    },
    // The press's drag, from where its turn began, as v-touch-pan would
    // describe it
    dragPan(point, isFirst, isFinal) {
      const press = this.dragPress;
      const pan = {
        isFirst,
        isFinal,
        start: press.start,
        offset: { x: point.x - press.from.x, y: point.y - press.from.y },
        delta: { x: point.x - press.lastX, y: 0 },
      };
      press.lastX = point.x;
      return pan;
    },
    // The click the release of a turn, or of a press past its slop, by
    // pointer `pointerId` ends with (wherever it lands: the pointer was
    // captured) is no tap. Waited for until the next press, or CLICK_WAIT.
    dragSwallowClick(pointerId) {
      this.dragClickDone();
      this.dragClickPointer = pointerId;
      window.addEventListener("click", this.dragClick, true);
      window.addEventListener("pointerdown", this.dragClickDone, true);
      this.dragClickTimer = setTimeout(this.dragClickDone, CLICK_WAIT);
    },
    dragClick(event) {
      // A key's click, or a script's: no pointer's, so not the turn's
      if (!event.detail) {
        return;
      }
      // Another pointer's: the turn's never came
      if (
        typeof event.pointerId === "number" &&
        event.pointerId >= 0 &&
        event.pointerId !== this.dragClickPointer
      ) {
        this.dragClickDone();
        return;
      }
      event.stopPropagation();
      event.preventDefault();
      this.dragClickDone();
      this.dragDoubleWait(true);
    },
    dragClickDone() {
      window.removeEventListener("click", this.dragClick, true);
      window.removeEventListener("pointerdown", this.dragClickDone, true);
      clearTimeout(this.dragClickTimer);
      this.dragClickTimer = null;
    },
    // The browser counts a swallowed click toward a double-click: the next
    // click, if it is the second of two (`detail` 2), is a tap, but the
    // double-click that follows it is not (no zoom reset). Any other click
    // ends the wait.
    dragDoubleWait(wait) {
      const method = wait ? "addEventListener" : "removeEventListener";
      window[method]("click", this.dragDoubleClick, true);
      window[method]("dblclick", this.dragDouble, true);
      this.dragDoubleNext = false;
    },
    dragDoubleClick(event) {
      if (event.detail === 2) {
        this.dragDoubleNext = true;
      } else if (event.detail) {
        this.dragDoubleWait(false);
      }
    },
    dragDouble(event) {
      if (this.dragDoubleNext) {
        event.stopPropagation();
        event.preventDefault();
      }
      this.dragDoubleWait(false);
    },
    // The middle button tilts the board from anywhere in the space, as the
    // left one does (dragDown), but from the first px: without the browser's
    // own scrolling, pasting or opening of links
    middleStart(event) {
      // With another button already down, a drag of its own may be under
      // way: two at once would leave the page's cursor grabbing
      if (
        event.button !== 1 ||
        event.buttons !== 4 ||
        this.middleFrom ||
        !this.board3D
      ) {
        return;
      }
      event.preventDefault();
      this.middleFrom = { x: event.clientX, y: event.clientY };
      this.middleLastX = event.clientX;
      window.addEventListener("mousemove", this.middleMove, true);
      window.addEventListener("mouseup", this.middleUp, true);
      window.addEventListener("blur", this.middleBlur);
      this.grabPage(true);
      this.rotateBoard(this.middlePan(event, true, false));
    },
    middleMove(event) {
      // The button let go where the page didn't see it
      if (!(event.buttons & 4)) {
        this.middleRelease();
        return;
      }
      this.rotateBoard(this.middlePan(event, false, false));
    },
    // Focus lost mid-drag: its release may never come
    middleBlur() {
      this.middleRelease();
    },
    // Ends a middle-button drag whose release was lost, or that the scene
    // leaves (`scene`), as a release where it is would end it
    middleRelease(scene = this.sceneShowing) {
      if (!this.middleFrom) {
        return;
      }
      this.middleEnd();
      this.rotating = false;
      this.restView(scene);
    },
    middleUp(event) {
      if (event.button !== 1) {
        return;
      }
      event.preventDefault();
      const pan = this.middlePan(event, false, true);
      this.middleEnd();
      this.rotateBoard(pan);
    },
    middleClick(event) {
      if (event.button === 1) {
        event.preventDefault();
      }
    },
    // A middle-button drag as v-touch-pan would describe it
    middlePan(event, isFirst, isFinal) {
      const pan = {
        isFirst,
        isFinal,
        start: this.middleFrom,
        offset: {
          x: event.clientX - this.middleFrom.x,
          y: event.clientY - this.middleFrom.y,
        },
        delta: { x: event.clientX - this.middleLastX, y: 0 },
      };
      this.middleLastX = event.clientX;
      return pan;
    },
    middleEnd() {
      this.middleFrom = null;
      window.removeEventListener("mousemove", this.middleMove, true);
      window.removeEventListener("mouseup", this.middleUp, true);
      window.removeEventListener("blur", this.middleBlur);
      this.grabPage(false);
    },
    // While a mouse's drag of the view lasts (the left button's or the
    // middle one's): the grabbing hand everywhere, nothing under the pointer
    // reacting to it (no hover, no ply preview, no tooltip) and nothing
    // selected; all as it was once the drag ends
    grabPage(on) {
      const { body, documentElement } = document;
      if (on) {
        if (this.grabCursor === null) {
          this.grabCursor = documentElement.style.cursor || "";
        }
        documentElement.style.cursor = "grabbing";
        body.classList.add("no-pointer-events--children", "non-selectable");
        const selection = window.getSelection && window.getSelection();
        if (selection) {
          selection.removeAllRanges();
        }
      } else if (this.grabCursor !== null) {
        documentElement.style.cursor = this.grabCursor;
        this.grabCursor = null;
        body.classList.remove("no-pointer-events--children", "non-selectable");
      }
    },
    gestureStart(event) {
      event.preventDefault();
      this.viewInput();
      this.zooming = true;
      this.pinchZoom = this.zoom;
    },
    gestureChange(event) {
      event.preventDefault();
      this.viewInput();
      this.setZoom(this.pinchZoom * event.scale);
    },
    gestureEnd(event) {
      event.preventDefault();
      this.setZoom(this.zoom, true);
      this.zooming = false;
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
      // The scene has its own fit, and none of these stones
      if (this.sceneShowing) {
        return;
      }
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
      const x =
        (this.x + spaceBB.x - boardBB.x) * scale +
        ((spaceBB.width - boardBB.width) / 2) * scale;
      const y =
        (this.y + spaceBB.y - boardBB.y) * scale +
        ((spaceBB.height - boardBB.height) / 2) * scale;
      // A board that fits already stays as it is. What is measured differs
      // by a hair from one move to the next, and easing over that would have
      // the whole board drawn anew for every frame of it, with the pieces
      // and the names moving on it (slow in Firefox).
      const size = Math.max(boardBB.width, boardBB.height);
      if (
        Math.abs(x - this.x) < MIN_REFIT &&
        Math.abs(y - this.y) < MIN_REFIT &&
        Math.abs(scale - 1) * size < MIN_REFIT
      ) {
        return;
      }
      this.x = x;
      this.y = y;
      this.scale *= scale;
    },
    // From 2.5D to 2D, the board lies down as it stood: seen in perspective,
    // its pieces' heights easing down with it. Without that, its stacks
    // would fall flat, and it would lose its perspective, before it moved.
    flatten(board3D) {
      const flattening = (this.flattening =
        !board3D &&
        // (the DOM's board, not the scene, is what was shown)
        this.$refs.container &&
        this.$refs.container.querySelector(".pieces") &&
        !this.disableAnimations &&
        !this.resizing &&
        !this.sceneSwitching &&
        {});
      if (!flattening) {
        return;
      }
      const done = () => {
        // (not one turned back since, or begun again)
        if (this.flattening === flattening) {
          this.flattening = false;
        }
      };
      this.$nextTick(() => {
        const container = this.$refs.container;
        const moving =
          container && container.getAnimations
            ? container
                .getAnimations({ subtree: true })
                .filter(
                  (animation) => animation.transitionProperty === "transform"
                )
            : [];
        // (one cut short is over too)
        Promise.all(
          moving.map(({ finished }) => finished.catch(() => null))
        ).then(done);
      });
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
    // Not while the scene shows: its transform has no transition to end, and
    // zoomFit leaves it to the scene
    zoomFitAfterTransition() {
      if (this.board3D && !this.sceneShowing) {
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
    // Not data: the frame that turns sceneSwitching off, and the zoom's
    // gestures as they go
    this.sceneSwitchFrame = null;
    this.gapSettleFrame = null;
    this.sceneGapLeft = null;
    // What the scene had on screen of a toggle of the large coordinates as
    // it was left (BoardScene's labelsShown), or null
    this.sceneLabelsLeft = null;
    // What the 2D board had on screen of one as the scene showed
    // (labelsShown), or null
    this.labelsLeft = null;
    // Where the 2D board was on screen as 3D was chosen (boardShown), for
    // the scene to carry on from, or null; and how deep the scene drew the
    // panel under the board as 3D was left, for the 2D board to (holdDepth)
    this.boardLeft = null;
    this.boardLeftFrame = null;
    this.sceneDepthLeft = null;
    // The coordinates' lines kept while the scene's layout eases as they
    // are turned off: [{ el, kind, done }]
    this.sceneAxes = [];
    // Whether what takeLabels holds has yet to ease on (releaseLabels)
    this.labelsOwed = false;
    this.labelsReleaseFrame = null;
    this.gapHeld = false;
    this.sceneReleaseTimer = null;
    // When the view's turn or zoom last had input (sceneUserBusy); and
    // whether the left button's drag was ended for it (endViewGesture), so
    // that the rest of it turns nothing
    this.viewInputAt = 0;
    this.panEnded = false;
    // The drags begun (gestureRelease)
    this.dragCount = 0;
    this.sceneLateTimer = this.sceneLateTimer || null;
    this.wheelZoomTimer = null;
    this.pinchListening = false;
    this.pinchFrame = null;
    this.pinchDistance = null;
    this.pinchZoom = 1;
    this.pinchMiddle = null;
    this.pinchLastX = 0;
    // The tilt (or turntable) two fingers began from, while they turn it
    this.pinchTilt = null;
    // Whether the drag under way turns the turntable, and where it began
    this.dragTurntable = false;
    this.prevTurntable = null;
    // The 3D board's input: whether it is listened for, the pick its last
    // press was on ({ hit }), and the pointer's move waiting for its frame,
    // and the frame; and where the mouse was last seen over the board, until
    // it leaves
    this.scenePointer = null;
    this.sceneListening = false;
    this.scenePressed = null;
    this.sceneHoverEvent = null;
    this.sceneHoverFrame = null;
    // Where a middle-button drag began, while it goes on
    this.middleFrom = null;
    this.middleLastX = 0;
    // The page's own cursor a drag took over (grabPage), while it lasts
    this.grabCursor = null;
    // The left button's or one finger's press on the tilted board, while it
    // lasts (dragDown); which way a sideways drag, and two fingers, turn the
    // board (turnSignAt); the wait for the click that ends a turn, and the
    // pointer whose it is; and whether the next double-click counts the
    // click swallowed (dragDoubleWait)
    this.dragPress = null;
    this.dragSign = 1;
    this.pinchSign = 1;
    this.dragClickTimer = null;
    this.dragClickPointer = null;
    this.dragDoubleNext = false;
    // The space's observer, the frames that wait for it to settle and for
    // its update to have been drawn, and the container's size that its fit
    // was made for
    this.spaceObserver = null;
    this.spaceFrame = null;
    this.resizeFrame = null;
    this.resizeTimer = null;
    this.settleTimer = null;
    this.jumpSince = 0;
    this.fitted = null;
    // When the space began to change, while it waits to be taken
    this.spaceSince = null;
    // How often the board's square size wasn't boardSize.js's (development)
    this.squareSizeMisses = 0;
    // While the 2D board eases to a square size taken ahead (largeLabels):
    // whether it is, its timer, the ease (from, to, start) and its frame,
    // when it began by the document's clock (timelineNow), and the last
    // size the board's observer reported meanwhile.
    this.sizeHeld = false;
    this.sizeReported = null;
    this.sizeHoldTimer = null;
    this.labelEase = null;
    // The ends of the letters' leaving, kept till the gap has shut
    this.gapLetters = [];
    this.labelEaseFrame = null;
    this.labelEaseAt = 0;
    // The coordinates' lines opening or shutting with it ({ el, kind, from,
    // to, done }), and where those cut short had got to, by kind
    this.axesEasing = [];
    // easeStyle's frame, and the board's size it eases ({ from, to }), if
    // that changes
    this.styleFrame = null;
    this.styleSize = null;
  },
  mounted() {
    this.watchSpace(true);
    this.measureInk();
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(this.measureInk, () => {});
    }
    this.$refs.wrapper.addEventListener("pointerdown", this.dragDown, true);
  },
  beforeDestroy() {
    this.watchSpace(false);
    cancelAnimationFrame(this.spaceFrame);
    cancelAnimationFrame(this.resizeFrame);
    clearTimeout(this.resizeTimer);
    clearTimeout(this.settleTimer);
    cancelAnimationFrame(this.sceneSwitchFrame);
    cancelAnimationFrame(this.gapSettleFrame);
    clearTimeout(this.sceneLateTimer);
    clearTimeout(this.sceneReleaseTimer);
    cancelAnimationFrame(this.pinchFrame);
    clearTimeout(this.wheelZoomTimer);
    clearTimeout(this.zoomFitTimer);
    clearTimeout(this.gapEaseTimer);
    clearTimeout(this.sceneLabelsTimer);
    cancelAnimationFrame(this.labelsLeftFrame);
    cancelAnimationFrame(this.labelsReleaseFrame);
    clearTimeout(this.sizeHoldTimer);
    cancelAnimationFrame(this.labelEaseFrame);
    cancelAnimationFrame(this.styleFrame);
    this.listenForPinch(false);
    this.listenForScene(false);
    this.$refs.wrapper.removeEventListener("pointerdown", this.dragDown, true);
    this.dragEnd();
    this.dragClickDone();
    this.dragDoubleWait(false);
  },
  watch: {
    // First, before what follows the view as the board has it (boardView)
    storeView(view, was) {
      const eases = this.sceneEases;
      this.sceneFlat =
        view === "3d" &&
        was === "2d" &&
        eases &&
        !this.sceneLeaving &&
        this.sceneState !== "failed";
      this.scenePlain =
        view === "3d" &&
        was === "2.5d" &&
        eases &&
        !this.sceneFading &&
        this.sceneState !== "failed";
      // (nor while the scene stands still for its programs, which can take
      // seconds: 3D is left at once then)
      const shows =
        (was === "3d" || this.sceneLeaving || this.sceneFading) &&
        eases &&
        this.sceneState === "ready" &&
        !(this.$refs.scene && this.$refs.scene.waiting());
      this.sceneLeaving = view === "2d" && shows;
      this.sceneFading = view === "2.5d" && shows;
      if (this.sceneLeaving || this.sceneFading) {
        // (it may lie flat already, or be plain)
        this.$nextTick(() => {
          if (!this.$refs.scene || !this.$refs.scene.viewEasing()) {
            this.sceneLeft();
          }
        });
      }
    },
    // The large coordinates turned on or off with the reserve under the
    // board: the gap between them (their row) eases open or shut, the
    // letters fading in as it opens (.gap-easing). Any other change of the
    // gap (the reserve shown, the layout turned vertical) comes at once,
    // as the panel does, the letters shown all the while.
    largeLabels() {
      // The board's size taken ahead, as resizeSpace does, and with it the
      // gap under the board (--square-size-end): the gap eases to where it
      // ends in one motion, never first to the gap for the old size and then
      // on once the board's observer (debounced) has measured the new one.
      // (Only once the board has been measured: before, the container's
      // width is no guide.) In 2D the board, and what is sized from it (the
      // coordinates' em, the pieces' strokes), eases to that size with the
      // container's width or the coordinates' column, in either layout
      // (easeLabels); in 3D, or where nothing eases, it is there at once
      // (In 3D the scene's layout eases whole with them, from now until
      // that ease has ended, as the scene tells (layout-eased), or the
      // layout jumps (resizing) or the scene is left. Where the scene finds
      // nothing to ease, that is told by none being under way once it has
      // been measured with them, and again by the board's observers.)
      this.dropLabels();
      this.sceneAxesGone();
      this.easeSceneLayout();
      let ahead = this.size ? this.squareSizeAhead : null;
      if (ahead !== null && Math.abs(ahead - this.squareSize) <= 1) {
        ahead = null;
      }
      if (this.labelsEase) {
        this.easeLabels(ahead);
      } else {
        this.sizeEased();
        if (ahead !== null) {
          this.squareSize = ahead;
        }
      }
      if (!this.isVertical || !this.$store.state.ui.unplayedPieces) {
        return;
      }
      this.easeGap();
    },
    // A new square size changes the coordinates' em, and with it the
    // y-axis's column and the board's place by what may be a fraction of a
    // pixel, which the board's observer does not report: the scene is
    // measured again once that is rendered
    squareSize() {
      if (this.sceneWanted) {
        this.$nextTick(this.measureScene);
      }
    },
    // The gap under the board given to the container: the scene is
    // measured again once that is rendered, the board as it then is (what
    // settled foresaw, to the fraction of a pixel no observer reports)
    reserveGapFrame() {
      if (this.sceneWanted) {
        this.$nextTick(this.measureScene);
      }
    },
    // The container has the scene's gap while the scene shows
    sceneGapExtra(extra) {
      if (extra !== null) {
        this.reserveGapFrame = extra;
      }
    },
    // The 2D board has its own (Vertical Layout Style: Full), except while
    // it takes the scene's over or holds it (settleGap, holdGap)
    ownGapFrame(own) {
      if (!this.sceneShowing && !this.gapSettleOwed && !this.gapHeld) {
        this.reserveGapFrame = own;
      }
    },
    // Vertical Layout Style changed, or the view between 2D and 2.5D
    fullLayoutView(now, was) {
      if (now.full === was.full) return;
      if (now.view !== was.view && (now.view === "3d" || was.view === "3d")) {
        return;
      }
      this.easeStyle();
    },
    // (a settle that waited for the layout's jump to end: a frame on, with
    // the board drawn where it is and its transitions on again)
    resizing(resizing) {
      if (resizing) {
        this.sceneLabelsEasing = false;
      }
      if (!resizing && (this.gapSettleOwed || this.depthOwed)) {
        cancelAnimationFrame(this.gapSettleFrame);
        this.gapSettleFrame = requestAnimationFrame(() => {
          this.settleGap();
          this.releaseDepth();
        });
      }
    },
    // What the board's square size eases with goes at once from now: so
    // does it
    labelsEase(eases) {
      if (this.labelsOwed) {
        // (what was taken over from the scene eases on once it can; with
        // the board's animations off, it is there at once)
        // From a frame's own turn (requestAnimationFrame), when the
        // document's clock is that frame's: a transition begun in a task
        // inside a long frame (as those after the scene is left are)
        // starts by the last frame's clock, and would be that frame's
        // length on its way when first drawn.
        cancelAnimationFrame(this.labelsReleaseFrame);
        if (eases) {
          this.labelsReleaseFrame = requestAnimationFrame(() => {
            this.labelsReleaseFrame = null;
            if (this.labelsEase) {
              this.releaseLabels();
            }
          });
        } else if (this.disableAnimations) {
          this.dropLabels();
        }
      } else if (!eases) {
        // (cut short for the scene, which shows now or is about to: what
        // is on screen of it, for the scene to carry on from if it shows
        // at once; the sceneShowing watcher gives it)
        this.labelsLeft =
          this.sceneWanted && this.labelEase && !this.disableAnimations
            ? this.labelsShown()
            : null;
        // (not once a frame has been drawn without it)
        cancelAnimationFrame(this.labelsLeftFrame);
        this.labelsLeftFrame = requestAnimationFrame(() => {
          this.labelsLeftFrame = requestAnimationFrame(() => {
            this.labelsLeft = null;
          });
        });
        this.sizeEased();
      }
    },
    // (the scene's layout has eased, or goes at once: the lines kept for
    // it go)
    sceneLabelsEasing(easing) {
      if (!easing) {
        clearTimeout(this.sceneLabelsTimer);
        this.sceneAxesGone();
        // (and the gap's ease with it, in 3D: the container under the
        // canvas has no transition of its own to end it while the scene's
        // layout jumps there at once, and it would wait for its timer)
        if (this.sceneShowing && this.gapEasing) {
          this.gapEased();
        }
      }
    },
    // (the reserve shown or hidden: the gap at once)
    "$store.state.ui.unplayedPieces"() {
      this.gapEased();
    },
    // While the view turns or zooms, nothing on the 3D board is hovered:
    // what was is let go as it starts, nothing is picked for hover while it
    // lasts, and once it ends what is under the mouse is hovered again (a
    // touch leaves nothing to hover)
    viewGesture(gesture) {
      if (!this.sceneListening) {
        return;
      }
      const method = gesture ? "addEventListener" : "removeEventListener";
      window[method]("pointermove", this.gesturePointer, true);
      window[method]("blur", this.gestureBlur);
      window[method]("pointerup", this.gestureRelease, true);
      window[method]("pointercancel", this.gestureRelease, true);
      if (gesture) {
        cancelAnimationFrame(this.sceneHoverFrame);
        this.sceneHoverFrame = null;
        this.sceneHoverEvent = null;
        this.sceneHover(null);
      } else {
        this.sceneRehover();
      }
    },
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
      // (the gap at once)
      this.gapEased();
      if (isVertical !== this.$store.state.ui.isVertical) {
        this.$store.commit("ui/SET_UI", ["isVertical", isVertical]);
      }
      // The scene is laid out again (staticRatio's watcher measures it), at
      // once, as a resize lays it out; and again once the board's size
      // observers report its new size (the header row a few px shorter or
      // taller, some 150 ms later, on the 2D board too), at once too
      if (this.sceneWanted) {
        this.jumpView(true);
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
    board3D: ["flatten", "zoomFitAfterTransition"],
    // The panel under the board is deeper in the tilted views than in 2D,
    // so the container changes shape between 2D and 3D: the scene takes
    // its new size at once, as on a change of layout, never measured while
    // the container's width eases there
    reserveDepth() {
      if (
        this.sceneWanted &&
        this.isVertical &&
        this.$store.state.ui.unplayedPieces
      ) {
        // (but while the scene shows, it eases there: sceneLies)
        if (this.sceneShowing && this.sceneEases) return;
        this.jumpView(true);
        // (and the board's size, which a window that the board's height
        // fits makes smaller, taken ahead, as its observer will report it:
        // the scene is measured with the coordinates' em for it from the
        // first, never laid out again for it as it eases in. Not where it
        // stays: the size kept then is the one the board had, which its
        // observer may have reported up to a px off, and the scene measured
        // from it as before)
        const ahead = this.squareSizeAhead;
        if (
          !this.labelEase &&
          ahead !== null &&
          Math.abs(ahead - this.squareSize) > 2
        ) {
          this.squareSize = ahead;
        }
      }
    },
    // The scene, showing, rises from the 2D board's layout or lies down to
    // it: the depth of the panel under the board, and the gap over it. Its
    // layout eases there whole, as with a toggle of the large coordinates,
    // the board under it there at once.
    sceneLies() {
      if (
        !this.sceneShowing ||
        !this.sceneEases ||
        !this.isVertical ||
        !this.$store.state.ui.unplayedPieces
      ) {
        return;
      }
      this.easeSceneLayout();
      this.sizeEased();
      const size = this.squareSizeAhead;
      if (size !== null && Math.abs(size - this.squareSize) > 1) {
        this.squareSize = size;
      }
      this.$nextTick(this.measureScene);
    },
    orthographic: "zoomFitNextTick",
    sceneWanted: {
      immediate: true,
      handler(wanted) {
        clearTimeout(this.sceneReleaseTimer);
        this.sceneReleaseTimer = null;
        if (!wanted) {
          // (what the scene draws of its taller gap as it is left, for the
          // 2D board to take over: the sceneShowing watcher)
          this.sceneGapLeft = this.sceneGapDrawn();
          // (and of a toggle of the large coordinates its layout eases with)
          this.sceneLabelsLeft =
            this.$refs.scene && !this.disableAnimations
              ? this.$refs.scene.labelsShown()
              : null;
          // (and how deep it draws the panel under the board: holdDepth)
          this.sceneDepthLeft =
            this.$refs.scene && !this.disableAnimations
              ? this.$refs.scene.depthShown()
              : null;
          // A gap held for the scene to take over (holdGap), and the scene
          // has not shown: the 2D board eases on to its own from there
          if (this.gapHeld && !this.sceneShowing) {
            this.gapHeld = false;
            this.gapSettleOwed = true;
            this.$nextTick(() => this.settleGap());
          }
          // Back in 3D, the scene shows once it has been measured again and
          // has drawn what is current, as the first time
          this.sceneMetrics = null;
          if (this.sceneState === "ready") {
            this.sceneState = "loaded";
          }
          clearTimeout(this.sceneLateTimer);
          this.sceneLateTimer = null;
          this.sceneLate = false;
          if (this.sceneKept) {
            this.sceneReleaseTimer = setTimeout(
              this.releaseScene,
              sceneReleaseDelay()
            );
          }
          return;
        }
        this.dropLabels();
        this.holdGap();
        // Where the 2D board is on screen, read before this update lays it
        // out for 3D, for the scene to carry on from as it shows (the
        // sceneShowing watcher); not once a frame has been drawn without it
        this.boardLeft =
          !this.sceneShowing &&
          !this.disableAnimations &&
          this.isVertical &&
          this.$store.state.ui.unplayedPieces
            ? this.boardShown()
            : null;
        cancelAnimationFrame(this.boardLeftFrame);
        this.boardLeftFrame = requestAnimationFrame(() => {
          this.boardLeftFrame = requestAnimationFrame(() => {
            this.boardLeft = null;
          });
        });
        // (and the panel's depth on its way, its own from now, before the
        // scene is measured: easeStyle's, or the one holdDepth began)
        this.dropDepth();
        this.endStyle(true);
        // A scene whose context was lost while out of sight is made again,
        // behind the spinner, not waited for
        if (this.sceneState === "lost" && this.sceneKept) {
          this.releaseScene();
        }
        // Not where it can't be made: it has said so once
        const kept = this.sceneKept && this.sceneMountable;
        this.sceneKept = this.sceneState !== "failed";
        if (this.sceneKept && !kept) {
          // A scene to make, once its module has loaded: after this flush,
          // so that one let go just now is destroyed first
          this.sceneBuilding = true;
          this.sceneProgress = null;
          this.sceneBlocks = false;
          this.$nextTick(() => {
            if (this.sceneWanted && this.sceneKept) {
              this.sceneMountable = true;
            }
          });
        }
        // Timed from now, also for a scene still being made from before
        if (this.sceneBuilding) {
          this.timeBuilding();
        }
        this.loadScene();
        this.$nextTick(this.measureScene);
      },
    },
    staticRatio() {
      if (!this.sceneWanted) {
        return;
      }
      this.$nextTick(this.measureScene);
    },
    // A tilt saved elsewhere (sync, another tab's setting), shown within the
    // limits, unless one is being made here
    "$store.state.ui.boardRotation"(rotation) {
      if (this.rotating || this.pinchTilt) {
        return;
      }
      const tilt = clampTilt(
        rotation,
        this.$store.state.ui.defaults.boardRotation
      );
      if (!isEqual(tilt, this.boardRotation)) {
        this.boardRotation = tilt;
      }
    },
    // A turntable saved elsewhere, likewise
    "$store.state.ui.board3DTurntable"(view) {
      if (this.rotating || this.pinchTilt) {
        return;
      }
      const shown = clampTurntable(
        view,
        this.$store.state.ui.defaults.board3DTurntable
      );
      if (!isEqual(shown, this.turntable)) {
        this.turntable = shown;
      }
    },
    // A screen's height that comes after the space's size (or without it):
    // taken in a pass of its own, as a new size would be. While the space's
    // size is pending, it is taken with it.
    "$q.screen.height"(height) {
      if (this.spaceFrame === null && height !== this.screenHeight) {
        this.spaceChanged();
      }
    },
    "$store.state.ui.board3DZoom"(zoom) {
      if (!this.zooming) {
        this.zoom = clampZoom(zoom);
      }
    },
    sceneShowing(showing) {
      this.listenForPinch(showing);
      this.listenForScene(showing);
      // The front canvas comes and goes with the scene: hand it over (or
      // take it back) once it is in the DOM (or gone)
      this.$nextTick(() => {
        if (this.$refs.scene) {
          this.$refs.scene.giveFront();
        }
      });
      if (!showing && this.wheelZoomTimer) {
        // Saved now, rather than lost with the scene
        clearTimeout(this.wheelZoomTimer);
        this.wheelZoomTimer = null;
        this.setZoom(this.zoom, true);
        this.zooming = false;
      }
      // No transition between the 2.5D board's transform and the scene's:
      // the class is on for this update, and off once its style has applied
      // The gap under the board is taken over as it is on screen now,
      // whichever board shows it and wherever its own ease has it: nothing
      // pops. Into 3D, the scene first draws the gap the 2D board has (its
      // row, read here before this update changes it) and eases to its own
      // taller one, its letters shown all the while, as the 2D board showed
      // them. Out of 3D, the 2D board takes what the scene last drew of
      // the taller gap, in this update, and eases back to its own from
      // there (settleGap).
      const extra = (this.sceneMetrics && this.sceneMetrics.reserveExtra) || 0;
      let gapFrom = null;
      this.gapHeld = false;
      // (and the panel's depth: holdDepth)
      if (!showing) this.holdDepth();
      if (showing) {
        if (extra && !this.disableAnimations) gapFrom = this.gapRowNow();
        // (the gap of a toggle of the large coordinates cut short for the
        // scene, as it was on screen: labelsShown)
        if (this.labelsLeft && this.labelsLeft.gap !== null) {
          gapFrom = this.labelsLeft.gap;
        }
        this.gapSettleOwed = false;
        this.gapEased();
      } else if (this.sceneLabelsLeft && this.size) {
        // (mid-toggle of the large coordinates: the 2D board takes all of
        // it over, the gap too)
        this.takeLabels(this.sceneLabelsLeft);
        this.sceneLabelsLeft = null;
      } else if (this.reserveGapFrame) {
        if (this.disableAnimations) {
          this.reserveGapFrame = this.ownGapFrame;
        } else {
          if (this.sceneGapLeft !== null) {
            this.reserveGapFrame = this.sceneGapLeft;
          }
          this.gapSettleOwed = true;
        }
      }
      if (!showing) {
        this.sceneLabelsEasing = false;
      }
      this.sceneSwitching = true;
      this.$nextTick(() => {
        if (gapFrom !== null && this.sceneShowing && this.$refs.scene) {
          this.$refs.scene.easeGapFrom(gapFrom);
        }
        // (and a toggle of the large coordinates the 2D board was easing
        // with: the scene's layout eases on with it; and where the 2D
        // board lay, its panel as deep, which under Compact is lower and
        // shallower than the scene's: the scene's board and panel ease
        // from there, on the gap's clock and curve)
        const place = this.boardLeft;
        this.boardLeft = null;
        if (this.sceneShowing && this.$refs.scene) {
          if (this.labelsLeft) {
            this.sceneLabelsEasing = true;
            this.$refs.scene.easeLabelsFrom({
              ...this.labelsLeft,
              ...(place ? { top: place.top, depth: place.depth } : {}),
            });
          } else if (place) {
            this.$refs.scene.easeLabelsFrom({
              open: null,
              unit: place.unit,
              centre: place.centre,
              top: place.top,
              depth: place.depth,
            });
          }
        }
        this.labelsLeft = null;
        // (the board's top edge where the scene drew it, as it was left
        // mid-toggle)
        if (!this.sceneShowing) this.holdTop();
        if (this.$refs.container) {
          getComputedStyle(this.$refs.container).transform;
        }
        cancelAnimationFrame(this.sceneSwitchFrame);
        this.sceneSwitchFrame = requestAnimationFrame(() => {
          this.sceneSwitchFrame = null;
          this.sceneSwitching = false;
          // (drawn flat, where the 2D board lay: up from there)
          this.sceneFlat = false;
          // (or plain, as the 2.5D board was)
          this.scenePlain = false;
          this.$nextTick(() => {
            this.settleGap();
            this.releaseDepth();
          });
        });
      });
      if (!showing) {
        this.zoomFitAfterDelay();
      }
    },
  },
};
</script>

<style lang="scss">
$axis-rows: 1.5;
$axis-size: $axis-rows * 1em;
// The gap between the board and the reserve under it, where the letters
// lie between the two, in em: their line and half an em each side of it,
// as there is between the letters and the board wherever else they lie
// (Craig, 2026-12-09)
$gap-rows: 2;
$radius: 0.35em;

// The gap between the board and the reserve under it (.board-container's),
// registered so that its computed value is a length in px, which the 3D
// layout reads (scene3d/layout.js measure), and so that its row's copy
// can ease alone
@property --reserve-gap {
  syntax: "<length>";
  inherits: true;
  initial-value: 0px;
}
@property --reserve-gap-row {
  syntax: "<length>";
  inherits: false;
  initial-value: 0px;
}
// How far open the large coordinates are, from 0 (off) to 1 (on):
// registered so that it eases, with the gap's row and the container's
// width, as they are turned on or off. The letters between the board and
// the reserve under it are shown that much; the square size and the
// coordinates' lines follow it (Board's labelsEaseStep).
// (Not inherited, so that easing it restyles the container alone: the
// letters' line takes it by name.)
@property --labels-open {
  syntax: "<number>";
  inherits: false;
  initial-value: 0;
}
// Which Vertical Layout Style the 2D board has, from 0 (Compact) to 1
// (Full): registered so that it eases as the style is changed, with the
// gap's row and the container's width; the panel's depth follows it
// (Board's styleStep)
// The panel's depth while it eases (Board's depthShown), on the container
// only: not inherited, so that a change of it works out no descendant's
// style again (an inherited one, each frame, took some 40 ms)
@property --reserve-depth-shown {
  syntax: "*";
  inherits: false;
}
@property --layout-full {
  syntax: "<number>";
  inherits: false;
  initial-value: 0;
}

.board-space {
  display: flex;
  flex-direction: column;
  align-items: center;

  &:not(.board-depth),
  &.orthographic {
    perspective: none !important;
  }
  &.board-3D {
    perspective-origin: center;
    // A one-finger drag turns the tilted board (dragDown): no scrolling, and
    // none of the browser's own gestures, while it lasts
    touch-action: none;
  }
  // The 2.5D board, until it lies flat again (Board's flatten)
  &.board-depth {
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
  // The coordinates' em, in px
  --label-em: min(
    30px,
    calc(var(--square-size) * 0.21875 * var(--board-size) / 5)
  );
  font-size: var(--label-em);
  // The same for the square size the board is going to, while it eases
  // there (Board's easeLabels), else the same
  --label-em-end: min(
    30px,
    calc(var(--square-size-end) * 0.21875 * var(--board-size) / 5)
  );
  // The space between the board and the reserve under it: the x-axis's row
  // when the large coordinates lie there (labelsBetween), else none. The
  // reserve's pieces (Piece.vue) are this much further down too. It is the
  // gap for where the board is going, so that it, its row and the pieces
  // ease there in one motion. In 3D it is taller by --reserve-gap-frame
  // (Board's reserveGapFrame): as tall as the rank numbers' band on the
  // scene's frame is wide.
  --reserve-gap: 0px;
  &.labels-between {
    --reserve-gap: calc(
      #{$gap-rows} * var(--label-em-end) + var(--reserve-gap-frame, 0px)
    );
  }
  // The gap's row: the gap, eased as the reserve's pieces are, so that they
  // keep to the panel, while the large coordinates are turned on or off
  // (.gap-easing); else at once, as the panel is. Only the gap eases, never
  // the rest of the rows (the board's and the panel's shares, which a board
  // of another size changes at once). The gap aims at one place only: the
  // board's square size is taken ahead (Board's largeLabels), and the sizes
  // its observer reports as the container's width eases there are not
  // taken (sizeEased). In 3D, where the scene is measured from the
  // container, its width is taken at once.
  --reserve-gap-row: var(--reserve-gap);
  // The letters in that gap are shown as far as it has eased open (all
  // with it open, none with it shut): their opacity follows its ease from
  // its first frame, either way, and one cut short goes on from what is
  // on screen (Craig, 2026-12-09)
  --labels-open: 0;
  &.large-labels {
    --labels-open: 1;
  }
  --layout-full: 0;
  &.layout-full {
    --layout-full: 1;
  }
  position: relative;
  // (a length, so that it eases: a centred board laid out as the 3D one
  // lies lower by half of what its gap has more than 2 em, Board's
  // containerStyle)
  top: 0;
  z-index: 0;
  transition: transform $generic-hover-transition,
    width $generic-hover-transition;
  // As the large coordinates are turned on or off, all that eases with
  // them has one clock and one curve, the board's: the container's width,
  // the gap's row, and how far open the coordinates are (--labels-open),
  // which the square size and the coordinates' lines follow frame by frame
  // (Board's labelsEaseStep); and as the Vertical Layout Style is changed
  // (Board's easeStyle), which of the two it has (--layout-full), and how
  // far down a centred board lies for its taller gap (top)
  &.gap-easing,
  &.labels-easing {
    transition: transform $generic-hover-transition,
      width $board-transition-duration $transition-easing,
      top $board-transition-duration $transition-easing,
      --reserve-gap-row $board-transition-duration $transition-easing,
      --labels-open $board-transition-duration $transition-easing,
      --layout-full $board-transition-duration $transition-easing;
  }
  .board-scene > &.gap-easing {
    transition: transform $generic-hover-transition,
      --reserve-gap-row $board-transition-duration $transition-easing,
      --labels-open $board-transition-duration $transition-easing;
  }
  // The gap easing back from the 3D scene's to the 2D board's own, once
  // the 2D board shows again (Board's gapSettling): the row and the
  // reserve's pieces, as above, the letters shown all the while; and the
  // panel's depth, from the scene's (Board's releaseDepth: --layout-full)
  &.gap-settling {
    transition: transform $generic-hover-transition,
      width $generic-hover-transition,
      --reserve-gap-row $board-transition-duration $transition-easing,
      --layout-full $board-transition-duration $transition-easing;
  }
  // (and the container's width with the panel's depth, on the same clock,
  // where the scene's deeper panel had made it narrower: Board's
  // releaseDepth)
  &.gap-settling.depth-easing {
    transition: transform $generic-hover-transition,
      width $board-transition-duration $transition-easing,
      --reserve-gap-row $board-transition-duration $transition-easing,
      --layout-full $board-transition-duration $transition-easing;
  }
  text-align: center;

  display: grid;
  gap: 0;
  grid-template-columns: auto var(--board-size-grid) auto;
  grid-template-rows: auto auto var(--board-size-grid) auto auto;
  &.show-unplayed-pieces.horizontal {
    grid-template-columns: auto var(--board-size-grid) 1.75fr;
  }
  // The reserve under the board, below the gap (the x-axis's row)
  &.show-unplayed-pieces.vertical {
    grid-template-rows:
      auto auto var(--board-size-grid) var(--reserve-gap-row)
      var(--reserve-depth-shown, var(--reserve-depth-grid));
  }

  &.rotating,
  &.zooming,
  &.scene-switching {
    transition: none !important;
  }
  // While the square size eases (Board's easeLabels), what is sized in its
  // em and would ease after it (the stones' and rings' outlines and
  // shadows, Piece.vue's box-shadow) follows it frame by frame, not each
  // frame's change eased after it; so too while it is scaled there
  // (.labels-scaling, as easeStyle has it too), where it is drawn at the
  // size it goes to from the start, never eased there, which would run a
  // transition on every piece each frame. All else runs as it would: a
  // move, a selection or a road played meanwhile still eases. (Piece.vue's
  // lists without box-shadow.)
  // While the board's size eases by scaling it (Board's scaleLabels): the
  // board's em, which nothing in it sizes by, held, so that a frame's new
  // em for the coordinates and the header is not passed on into every
  // piece; the scaled layers composited as such; and a reserve piece's
  // share of the gap set frame by frame, not eased after
  &.labels-scaling {
    .board {
      font-size: var(--label-em);
    }
    .board > .squares,
    .board > .pieces,
    .board > .analysis-overlay-wrap {
      will-change: transform, translate, scale;
    }
    .piece:not(.crossing) {
      transition-property: transform, opacity;
    }
  }
  &.labels-easing .piece .stone,
  &.labels-scaling .piece .stone {
    transition-property: opacity, transform, width, height, left, border-radius,
      --stone-fill, --stone-stroke;
    &.instant-radius {
      transition-property: opacity, transform, width, height, left, --stone-fill,
        --stone-stroke;
    }
    &.ring {
      transition-property: transform, width, height, left, border-radius,
        --stone-fill, --stone-stroke;
    }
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
    .unplayed-bg,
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

// The scene shows through the DOM board, which keeps its header, coordinates
// and frame over the canvas
.board-space.board-scene {
  // Its own stacking context, so that the pieces drawn over the DOM
  // (.board-scene-front) stay under the page's controls, even orthographic,
  // where the space has no perspective to make one
  isolation: isolate;
  // The canvases keep their size till the scene takes the space's: while
  // the space shrinks, they are cut at its edges
  overflow: clip;
  // A centred board stays centred in a space it overflows, as the canvases
  // do, until the scene takes the space's size (its auto margins centre it
  // only in a space it fits)
  &:not(.top-anchored) {
    justify-content: center;
  }
  // Nothing of it eases by CSS: its width would lag the scene's frame, and
  // BoardScene eases its transform with the camera, a frame at a time
  .board-container {
    transition: none;
  }
  .board,
  .unplayed-bg {
    background: none;
  }
  // Just over the container's own plane, as the squares are over the board,
  // so that a pointer over the board finds the board: in one plane the two
  // tie, and with a px transform-origin the browser's hit test gave much of
  // the board to the container
  .board {
    transform: translateZ(0.001px);
  }
  // The header rides on the frame's top
  .turn-indicator,
  .game-timer-container:not(.inline),
  .move-number-container {
    transform: translateZ(var(--frame-lip));
  }
  // The scene draws the coordinates on its frame; these keep their place in
  // the grid, which the scene's layout is measured from
  .x-axis,
  .y-axis {
    visibility: hidden;
  }
}
// Both canvases are the size the scene was drawn for (BoardScene sets it),
// never stretched to the space: while the space changes size, they stay
// centred in it, as the board is, or at its top with the board
.board-scene-front,
.board-scene-canvas {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 100%;
  height: 100%;
  transform: translate(-50%, -50%);
  pointer-events: none;
  .board-space.top-anchored & {
    top: 0;
    transform: translateX(-50%);
  }
}
.board-scene-front {
  z-index: 1;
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
  // Over the 3D board it has no shadow, as the coordinates drawn on the
  // 3D frame have none (Craig, 2026-12-09)
  .board-scene &,
  body.secondaryDark .board-scene & {
    text-shadow: none;
  }
}
.x-axis {
  z-index: 1;
  grid-column-start: 2;
  grid-row-start: 5;
  // Between the board and the reserve under it, the letters centred in
  // the gap: their line's box in the middle of its row, which is the gap
  // (the row eases, and this fills it), and in that box their ink in its
  // middle (Craig, 2026-12-09): as much space from the board to the top of
  // a letter with an ascender as from its baseline to the panel. Each
  // letter's baseline lies on the foot of a strut that reaches half such a
  // letter's height (--axis-ink, in em: Board's axisInk) below the middle
  // of its box, wherever the font's own line would set it.
  .board-container.show-unplayed-pieces.vertical & {
    grid-row-start: 4;
    align-items: center;
    align-self: stretch;
    height: auto;
    > div {
      display: flex;
      justify-content: center;
      align-items: baseline;
      height: 1em;
      line-height: 0;
      &::before {
        content: "";
        width: 0;
        height: calc(0.5em + var(--axis-ink, 0.75) * 0.5em);
      }
    }
  }
  // As its row (the gap) eases open or shut, they are shown as far as it
  // has gone (--labels-open), and cut to it, so never over the board or
  // the panel. Only as the large coordinates are turned on or off: with
  // the gap there at once, so are they.
  .board-container.gap-easing.show-unplayed-pieces.vertical &,
  .board-container.labels-held.show-unplayed-pieces.vertical & {
    --labels-open: inherit;
    opacity: var(--labels-open);
    clip-path: inset(0 -0.5em);
  }
  align-items: flex-end;
  // (opened or shut in 2D by Board's easeLabels, but in the gap)
  height: calc(#{$axis-size} * var(--axis-open, 1));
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
  // (opened or shut in 2D by Board's easeLabels, frame by frame: how far
  // open it is, from 0 to 1, as the coordinates' em eases too)
  width: calc(#{$axis-size} * var(--axis-open, 1));
}
// While a line eases, its text runs past it only on the side by the board
// (the numbers hang from the column's left, the letters stand on the row's
// foot): that side alone is clipped, so their shadow, past the other sides,
// is never cut off and no edge of it appears as the ease ends
.y-axis.axis-easing {
  clip-path: inset(-0.5em 0 -0.5em -0.5em);
}
.x-axis.axis-easing {
  clip-path: inset(0 -0.5em -0.5em -0.5em);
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
    .board-space.board-depth & {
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
    grid-row-start: 5;
    border-radius: 0 0 $radius $radius;
    transition: border-radius $board-transition-duration $transition-easing;
    // Below the letters, a rounded rectangle of its own
    .board-container.labels-between & {
      border-radius: $radius;
    }
    .evaluation {
      .segment {
        height: 100%;
        will-change: width, background-color;
      }
    }
  }
}
</style>
