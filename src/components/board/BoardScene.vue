<template>
  <canvas class="board-scene-canvas" />
</template>

<script>
// The 3D board's canvas. It reads the store, hands what it reads to the
// scene's setters, and keeps the scene's camera on the transform the DOM board
// over it is given. It imports the scene's modules directly: the chunk's index
// imports this component.
import { cameraFor } from "../../scene3d/camera";
import {
  axisLabels,
  boardTurn,
  frameLabels,
  pieceTransforms,
  squares as squareTransforms,
} from "../../scene3d/layout";
import { stackCounts } from "../../scene3d/marks";
import { createScene } from "../../scene3d/scene";
import { sceneTheme } from "../../scene3d/theme";

// What the scene must have been given before its first frame. Not the
// coordinates on the frame or the stack counts: their font may still be
// loading, and the scene draws them again when it has.
const PARTS = ["size", "layout", "theme", "squares", "pieces"];

// The camera stops following the DOM after this many frames without change
const STILL_FRAMES = 2;

export default {
  name: "BoardScene",
  props: {
    wanted: Boolean,
    metrics: Object,
    layout: Object,
    perspective: Number,
    transform: String,
    container: Function,
    // The canvas above the DOM for the pieces to be drawn on, or null
    front: Function,
    // Whether a rotation or flip of the board animates
    animate: Boolean,
  },
  computed: {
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
      });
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
    // The stack counts that lie on their stacks
    counts() {
      if (!this.wanted) {
        return null;
      }
      const { state, getters } = this.$store;
      return stackCounts({
        ui: state.ui,
        game: state.game,
        disabled: getters["game/disabledOptions"],
      }).centered;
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
    giveSize(metrics) {
      if (!this.scene || this.lost || !this.wanted || !metrics) return;
      this.scene.setSize(metrics.space.width, metrics.space.height);
      this.given("size");
    },
    giveLayout(layout) {
      if (!this.scene || this.lost || !this.wanted || !layout) return;
      this.scene.setLayout(layout);
      this.given("layout");
    },
    giveTheme(colors) {
      if (!this.scene || this.lost || !colors) return;
      this.scene.setTheme(colors);
      this.given("theme");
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
    givePieces(pieces) {
      if (!this.scene || this.lost || !pieces) return;
      const turn = this.piecesTurn;
      this.piecesTurn = null;
      this.scene.setPieces(pieces, this.$store.state.game.config.pieceCounts, {
        turn,
        animate: this.animate && this.started,
      });
      this.given("pieces");
      if (this.scene.stats().animating) {
        if (turn) this.turning = true;
      } else if ((turn && !this.turnSettled) || this.turning) {
        // Asked to turn, and nothing animates: the turn is over already,
        // unless the scene has said so in this flush
        this.onSettled();
      }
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
      });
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
    // Hands the front canvas, or null, to the scene. Board asks for this when
    // the canvas comes or goes.
    giveFront() {
      if (!this.scene || this.lost) return;
      this.scene.setFront(this.front ? this.front() : null);
    },
    giveAll() {
      this.giveSize(this.metrics);
      this.giveLayout(this.layout);
      this.giveTheme(this.colors);
      this.giveSquares(this.squares);
      this.giveLabels(this.labels);
      this.givePieces(this.pieces);
      this.giveCounts(this.counts);
      this.giveFront();
    },
    // Draws the first frame once every part has been given
    given(part) {
      this.parts[part] = true;
      if (
        this.started ||
        this.lost ||
        !PARTS.every((name) => this.parts[name])
      ) {
        return;
      }
      this.started = true;
      this.lastMatrix = null;
      this.updateCamera(true);
      this.scene.render();
      this.$emit("ready");
    },
    // The camera for the container's transform as the browser has it now
    // (mid-transition, if it is easing). Returns whether it changed.
    updateCamera(force) {
      const container = this.container();
      if (!container || !this.metrics || !this.layout) {
        return false;
      }
      const matrix = Array.from(
        new DOMMatrix(getComputedStyle(container).transform).toFloat64Array()
      );
      if (
        !force &&
        this.lastMatrix &&
        matrix.every((value, i) => value === this.lastMatrix[i])
      ) {
        return false;
      }
      this.lastMatrix = matrix;
      this.camera = cameraFor({
        matrix,
        metrics: this.metrics,
        layout: this.layout,
        perspective: this.perspective,
      });
      this.scene.setCamera(this.camera);
      return true;
    },
    // Follows the container's transform, a frame at a time, until it has
    // been still for STILL_FRAMES frames
    follow() {
      if (!this.scene || !this.wanted || !this.started || this.lost) {
        return;
      }
      this.force = true;
      this.still = 0;
      if (this.frame === null) {
        this.frame = requestAnimationFrame(this.followFrame);
      }
    },
    followFrame() {
      this.frame = null;
      if (!this.wanted || !this.started || this.lost) {
        return;
      }
      const force = this.force;
      this.force = false;
      if (this.updateCamera(force)) {
        // Drawn now, so that the canvas and the DOM show the same frame
        this.scene.render();
        this.still = 0;
      } else {
        this.still++;
      }
      if (this.still < STILL_FRAMES) {
        this.frame = requestAnimationFrame(this.followFrame);
      }
    },
    stopFollowing() {
      if (this.frame !== null) {
        cancelAnimationFrame(this.frame);
        this.frame = null;
      }
    },
    onSettled() {
      this.turning = false;
      this.turnSettled = true;
      this.giveLabels(this.labels);
      this.$emit("settled");
    },
    // A turn that ends with the scene's leaving or loss is drawn at its end;
    // the scene says nothing of it
    forgetTurn() {
      this.turning = false;
      this.squaresTurn = null;
      this.piecesTurn = null;
    },
    onContextLost() {
      this.lost = true;
      this.forgetTurn();
      this.stopFollowing();
      this.$emit("lost");
    },
    onContextRestored() {
      this.lost = false;
      this.started = false;
      this.parts = {};
      this.giveAll();
    },
  },
  watch: {
    wanted(wanted) {
      if (!this.scene) return;
      this.scene.setPaused(!wanted);
      if (!wanted) {
        this.forgetTurn();
        this.stopFollowing();
        // Back in 3D, every part is given again before the first frame and
        // `ready`
        this.started = false;
        this.parts = {};
      } else {
        this.giveAll();
      }
    },
    metrics(metrics) {
      if (!this.wanted) return;
      this.giveSize(metrics);
      this.follow();
    },
    layout(layout) {
      if (!this.wanted) return;
      this.giveLayout(layout);
      this.giveCounts(this.counts);
      this.follow();
    },
    colors(colors) {
      this.giveTheme(colors);
      this.giveLabels(this.labels);
      this.giveCounts(this.counts);
    },
    counts: "giveCounts",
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
    squares: "giveSquares",
    pieces: "givePieces",
    // After pieces, so that labels for a turn wait for its end
    labels: "giveLabels",
    transform() {
      if (!this.wanted) return;
      this.follow();
    },
    perspective() {
      if (!this.wanted) return;
      this.follow();
    },
  },
  mounted() {
    // Plain properties, not data: Vue must not walk three.js
    this.camera = null;
    this.parts = {};
    this.started = false;
    this.lost = false;
    this.frame = null;
    this.force = false;
    this.still = 0;
    this.lastMatrix = null;
    // The turn waiting to be given with the squares and with the pieces, and
    // whether one is being drawn
    this.squaresTurn = null;
    this.piecesTurn = null;
    this.turning = false;
    this.turnSettled = false;
    this.scene = createScene(this.$el, {
      onContextLost: this.onContextLost,
      onContextRestored: this.onContextRestored,
      onSettled: this.onSettled,
    });
    if (!this.scene) {
      this.$emit("unavailable");
      return;
    }
    this.scene.setPaused(!this.wanted);
    this.giveAll();
  },
  beforeDestroy() {
    this.stopFollowing();
    if (this.scene) {
      // The canvas is going away, and its context with it
      this.scene.dispose({ releaseContext: true });
    }
  },
};
</script>
