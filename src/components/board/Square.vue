<template>
  <div
    class="square"
    :data-coord="coord"
    :class="{
      light: square.static.isLight,
      dark: !square.static.isLight,
      ['p' + color]: Boolean(color),
      eog,
      flatwin,
      current,
      suggestion,
      primary,
      selected,
      placed,
      valid,
      connected: showRoads && connected,
      highlighted: isHighlighted,
      highlighterDark,
      n: showRoads && n,
      e: showRoads && e,
      s: showRoads && s,
      w: showRoads && w,
      road: showRoadSegments && road,
      rn: showRoadSegments && rn,
      re: showRoadSegments && re,
      rs: showRoadSegments && rs,
      rw: showRoadSegments && rw,
    }"
    :style="{
      '--highlighter-color': highlighterColor,
    }"
    @mouseover="mouseover"
    @mouseout="mouseout"
    @click.left="select()"
    @click.right.prevent="select(true)"
  >
    <div v-if="ring" class="hl ring" :class="`ring${ring}`" />
    <div class="hl current" />
    <div class="hl player" :style="flatWinStyle" />
    <div
      class="hl highlighter"
      :style="{ backgroundColor: highlighterColor }"
    />
    <!-- (there with no road too, so that one fades in and out) -->
    <div class="road" :class="{ alone: !showRoads }">
      <div v-if="es" class="s" :style="roadStyle('S')" />
      <div v-if="ew" class="w" :style="roadStyle('W')" />
      <div class="n" :class="{ en }" :style="roadStyle('N')" />
      <div class="e" :class="{ ee }" :style="roadStyle('E')" />
      <div class="center" :style="roadStyle('center')" />
    </div>
    <div class="numbers" :style="{ color: numbersTextColor }">
      <span v-if="showAxisRow" class="axis-label axis-row">
        {{ axisRowLabel }}
      </span>
      <span v-if="showAxisCol" class="axis-label axis-col">
        {{ axisColLabel }}
      </span>
      <span
        v-if="cornerStackCount"
        class="axis-label axis-col stack-count-corner"
      >
        {{ cornerStackCount }}
      </span>
    </div>
  </div>
</template>

<script>
import { last } from "lodash";
import { isDark, compositeColors } from "src/themes";
import { transformCoord } from "src/utils/boardTransform";
import { hoverSquare, selectSquare, squareIsValid } from "./boardInput";

export default {
  name: "Square",
  props: ["coord"],
  data() {
    return {
      valid: false,
    };
  },
  computed: {
    game() {
      return this.$store.state.game || {};
    },
    board() {
      return this.game.board;
    },
    eog() {
      return this.game.position.isGameEnd;
    },
    flatwin() {
      return (
        this.$store.state.ui.flatWinHighlights &&
        this.piece &&
        !this.piece.typeCode &&
        this.game.position.isGameEndFlats
      );
    },
    isAnnotating() {
      return this.$store.getters["game/isAnnotating"];
    },
    annotationsActive() {
      return this.$store.getters["game/annotationsActive"];
    },
    visibleHighlighterSquares() {
      return this.$store.getters["game/visibleHighlighterSquares"];
    },
    highlighterColor() {
      return (
        this.visibleHighlighterSquares[this.coord] ||
        this.$store.getters["ui/highlighterColor"]
      );
    },
    highlighterDark() {
      return this.isHighlighted && isDark(this.highlighterColor);
    },
    highlightSquares() {
      return this.$store.state.ui.highlightSquares;
    },
    numbersTextColor() {
      const theme = this.$store.state.ui.theme;
      if (!theme || !theme.colors) return undefined;
      const boardStyle = theme.boardStyle || "blank";
      const isDiamonds3 = boardStyle === "diamonds3";
      const isCheckerDark = theme.boardChecker && !this.square.static.isLight;

      let baseColor;
      if (boardStyle === "blank") {
        baseColor = theme.colors["board" + (isCheckerDark ? 2 : 1)];
      } else if (isDiamonds3) {
        baseColor = theme.colors["board" + (isCheckerDark ? 1 : 2)];
      } else {
        baseColor = theme.colors["board" + (isCheckerDark ? 2 : 1)];
      }

      if (isDiamonds3) {
        return isDark(baseColor)
          ? theme.colors.textLight
          : theme.colors.textDark;
      }

      let composited = baseColor;

      if (this.ring && theme.colors["ring" + this.ring]) {
        composited = compositeColors(
          composited,
          theme.colors["ring" + this.ring],
          (theme.vars && theme.vars["rings-opacity"]) || 0.25
        );
      }

      if (this.isHighlighted) {
        composited = compositeColors(composited, this.highlighterColor, 0.75);
      } else if (this.highlightSquares && this.current) {
        composited = compositeColors(
          composited,
          theme.colors.primary,
          this.primary ? 0.75 : 0.4
        );
      }

      return isDark(composited)
        ? theme.colors.textLight
        : theme.colors.textDark;
    },
    isHighlighted() {
      return this.coord in this.visibleHighlighterSquares;
    },
    square() {
      return this.board.squares[this.coord];
    },
    piece() {
      return this.square.piece ? this.board.pieces[this.square.piece] : null;
    },
    color() {
      return this.piece ? this.piece.color : "";
    },
    ring() {
      const theme = this.$store.state.ui.theme;
      let ring = this.square.static.ring;
      if (theme.fromCenter && this.game.config) {
        ring = Math.round(this.game.config.size / 2) - ring + 1;
      }
      if (ring > theme.rings) {
        return 0;
      }
      return ring;
    },
    current() {
      if (this.isAnnotating) {
        return false;
      }
      return (
        this.game.position.ply &&
        this.game.position.ply.squares.includes(this.square.static.coord)
      );
    },
    suggestion() {
      return (
        !this.annotationsActive &&
        this.game.hlSquares.length > 0 &&
        this.game.hlSquares.includes(this.square.static.coord)
      );
    },
    primary() {
      if (this.selected) {
        return (
          this.game.selected.squares.length > 1 &&
          this.game.selected.squares[0].static.coord === this.coord
        );
      } else if (this.suggestion) {
        return this.game.hlSquares[0] === this.square.static.coord;
      } else if (this.current) {
        let squares = this.game.position.ply.squares;
        const isDestination =
          squares.length === 1 || squares[0] !== this.square.static.coord;
        return this.game.position.plyIsDone ? isDestination : !isDestination;
      }
      return false;
    },
    selected() {
      return this.square.isSelected;
    },
    placed() {
      return (
        this.piece &&
        this.piece.ply &&
        this.piece.ply === this.game.position.ply.id &&
        !(this.game.config.openingSwap && this.game.position.isFirstMove)
      );
    },
    disabled() {
      return this.$store.getters["game/disabledOptions"];
    },
    stackCounts() {
      return this.$store.state.ui.stackCounts;
    },
    centerStackCounts() {
      return this.$store.state.ui.centerStackCounts;
    },
    useCenterStackCounts() {
      return this.centerStackCounts || this.smallAxisLabels;
    },
    disableStackCounts() {
      return this.disabled && this.disabled.includes("stackCounts");
    },
    isSquareHovered() {
      return this.game.hoveredSquare === this.coord;
    },
    cornerStackCount() {
      if (this.useCenterStackCounts || !this.piece || this.disableStackCounts) {
        return "";
      }
      if (
        !this.stackCounts &&
        !this.square.isSelected &&
        !this.isSquareHovered
      ) {
        return "";
      }

      const selectedSquares = this.game.selected.squares;
      if (
        this.square.isSelected &&
        selectedSquares.length > 0 &&
        this.coord === last(selectedSquares).static.coord
      ) {
        const moveset = this.game.selected.moveset;
        if (selectedSquares.length === 1) {
          const picked = moveset[0] || 0;
          const dropped = moveset.slice(1).reduce((sum, n) => sum + n, 0);
          const remaining = picked - dropped;
          return remaining > 0 ? remaining : "";
        }
        const dropCount = moveset[selectedSquares.length - 1];
        return dropCount > 0 ? dropCount : "";
      }

      const count = this.square.pieces.length;
      return count > 1 ? count : "";
    },
    smallAxisLabels() {
      return (
        this.$store.state.ui.axisLabels && this.$store.state.ui.axisLabelsSmall
      );
    },
    row() {
      return this.coord[1];
    },
    col() {
      return this.coord[0];
    },
    yAxis() {
      const size = this.game.config && this.game.config.size;
      if (!size) return [];

      const rows = "12345678".substring(0, size).split("");
      const cols = "abcdefgh".substring(0, size).split("");
      const t = this.$store.state.ui.boardTransform;

      let axis = t[0] % 2 ? cols.concat() : rows.concat();
      if (t[0] === 1 || t[0] === 2) {
        axis.reverse();
      }
      return axis;
    },
    xAxis() {
      const size = this.game.config && this.game.config.size;
      if (!size) return [];

      const rows = "12345678".substring(0, size).split("");
      const cols = "abcdefgh".substring(0, size).split("");
      const t = this.$store.state.ui.boardTransform;

      let axis = t[0] % 2 ? rows.concat() : cols.concat();
      if (t[1] ? t[0] === 0 || t[0] === 1 : t[0] === 2 || t[0] === 3) {
        axis.reverse();
      }
      return axis;
    },
    transformedCoord() {
      const size = this.game.config && this.game.config.size;
      if (!size) return null;

      const { x, y } = transformCoord(
        this.coord,
        size,
        this.$store.state.ui.boardTransform
      );

      return {
        row: y,
        col: x,
      };
    },
    showAxisRow() {
      if (!this.smallAxisLabels) return false;
      // Show row numbers on the visually left edge after transform.
      return this.transformedCoord ? this.transformedCoord.col === 0 : false;
    },
    showAxisCol() {
      if (!this.smallAxisLabels) return false;
      // Show file letters on the visually bottom edge after transform.
      return this.transformedCoord ? this.transformedCoord.row === 0 : false;
    },
    axisRowLabel() {
      if (!this.transformedCoord) return "";
      return this.yAxis[this.transformedCoord.row] || "";
    },
    axisColLabel() {
      if (!this.transformedCoord) return "";
      return this.xAxis[this.transformedCoord.col] || "";
    },
    showRoads() {
      return (
        !this.game.config.disableRoads &&
        !this.$store.getters["game/forcedOff"].includes("showRoads") &&
        this.$store.state.ui.showRoads &&
        !this.game.position.isGameEndFlats
      );
    },
    showCompletedRoadSegments() {
      return !this.showRoads && this.eog && this.road;
    },
    showRoadSegments() {
      return this.showRoads || this.showCompletedRoadSegments;
    },
    en() {
      return this.square.static.edges.N;
    },
    ee() {
      return this.square.static.edges.E;
    },
    es() {
      return this.square.static.edges.S;
    },
    ew() {
      return this.square.static.edges.W;
    },
    n() {
      return this.square.connected.N;
    },
    s() {
      return this.es && this.square.connected.S;
    },
    e() {
      return this.square.connected.E;
    },
    w() {
      return this.ew && this.square.connected.W;
    },
    connected() {
      return this.square.connected.length > 0;
    },
    rn() {
      return this.square.roads.N;
    },
    rs() {
      return this.es && this.square.roads.S;
    },
    re() {
      return this.square.roads.E;
    },
    rw() {
      return this.ew && this.square.roads.W;
    },
    road() {
      return this.square.roads.length > 0;
    },
    // When a flat win lights the square up (utils/flatWinOrder.js)
    flatWinStyle() {
      const order = this.flatwin && this.$store.getters["game/flatWinOrder"];
      return order ? { "--flats-order": order[this.coord] || 0 } : null;
    },
    roadOrder() {
      const order = this.road && this.$store.getters["game/roadOrder"];
      return order ? order[this.coord] : null;
    },
  },
  methods: {
    // When a completed road's segment lights up (utils/roadOrder.js)
    roadStyle(part) {
      const order = this.roadOrder && this.roadOrder[part];
      return order ? { "--road-order": order } : null;
    },
    mouseover() {
      this.valid = hoverSquare(this, this.coord);
    },
    mouseout() {
      hoverSquare(this, null);
    },
    select(alt = false) {
      if (!this.isAnnotating) {
        this.valid = squareIsValid(this, this.coord);
      }
      selectSquare(this, this.coord, alt);
    },
  },
};
</script>

<style lang="scss">
$transition-easing-road-in: cubic-bezier(1, 0, 0.5, 0);
$transition-easing-road-out: cubic-bezier(0, 1, 0.5, 1);
// A completed road lights up segment by segment as the last piece comes down
// (utils/roadOrder.js, whose ROAD_SWEEP and ROAD_LIGHT these are): how far
// into that piece's slide it looks landed, how long after the first segment
// the last starts, and how long each takes
$road-landing: $transition-duration * 0.9;
$road-sweep: 0.3s;
$road-light: 0.2s;
// A flat win ripples out from the last move as the last piece comes down,
// each square flashing past its opacity (utils/flatWinOrder.js, whose
// FLATS_SWEEP, FLATS_LIGHT and FLATS_EASING these are)
$flats-sweep: 0.45s;
$flats-light: 0.45s;
$flats-easing: cubic-bezier(0.3, 4, 0.5, 1);

.square {
  position: relative;

  // Each square a hair above the one before it, in the order they're drawn
  // flat. A road's segment reaches into the next square, and Firefox sorts
  // squares at one height anew as the view turns, so the segment flickered
  // under its neighbour and could come to rest there.
  .board-space.board-depth & {
    transform: translateZ(calc(0.001px + var(--order, 0) * 0.0001px));
  }

  .board-container.diamonds1 &,
  .board-container.diamonds2 &,
  .board-container.diamonds3 &,
  .board-container.grid1 &,
  .board-container.grid2 &,
  .board-container.grid3 & {
    background: var(--q-color-board2);
    &:before {
      background: var(--q-color-board1);
      content: "";
      position: absolute;
      top: 0;
      bottom: 0;
      left: 0;
      right: 0;
    }
    body.boardChecker &.dark {
      background: transparent;
      &:before {
        background: var(--q-color-board2);
      }
    }
  }
  .board-container.diamonds1 & {
    &:before,
    .hl {
      border-radius: 10%;
    }
  }
  .board-container.diamonds2 & {
    &:before,
    .hl {
      border-radius: 30%;
    }
  }
  .board-container.diamonds3 & {
    &:before,
    .hl {
      border-radius: 50%;
    }
  }
  .board-container.grid1 & {
    &:before,
    .hl {
      margin: 1%;
    }
  }
  .board-container.grid2 & {
    &:before,
    .hl {
      border-radius: 5%;
      margin: 3%;
    }
  }
  .board-container.grid3 & {
    &:before,
    .hl {
      border-radius: 15%;
      margin: 6%;
    }
  }
  body.boardChecker .board-container.blank & {
    &.dark {
      background: var(--q-color-board2);
    }
  }

  .hl {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    right: 0;
    opacity: 0;
    transition-duration: $board-transition-duration;
    transition-timing-function: $transition-easing;
    transition-property: background-color, opacity;
  }

  .hl.ring {
    opacity: var(--rings-opacity);
  }
  .hl.ring1 {
    background-color: var(--q-color-ring1);
  }
  .hl.ring2 {
    background-color: var(--q-color-ring2);
  }
  .hl.ring3 {
    background-color: var(--q-color-ring3);
  }
  .hl.ring4 {
    background-color: var(--q-color-ring4);
  }

  .hl.current {
    background-color: var(--q-color-primary);
  }
  .board-container.highlight-squares &.current {
    .hl.current {
      opacity: 0.4;
    }
    &.primary .hl.current {
      opacity: 0.75;
    }
  }
  .board-container.highlight-squares &.suggestion {
    .hl.player {
      opacity: 0.4;
    }
    &.primary .hl.player {
      opacity: 0.8;
    }
  }
  .board-container.annotating & .hl {
    pointer-events: none;
  }
  .board-container.annotating &,
  .board-container.annotating & .hl.highlighter {
    cursor: crosshair !important;
  }
  &.highlighted .hl.highlighter {
    opacity: 0.75;
  }

  .numbers {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    right: 0;
    font-size: min(0.15em, 15px);
    line-height: 1em;
    pointer-events: none;
    span {
      display: block;
      position: absolute;
      bottom: 0;
      right: 0;
      width: 1.5em;
      height: 1.5em;
      line-height: 1.5em;
    }
  }
  .axis-label {
    text-shadow: none !important;
  }
  .axis-row {
    top: 0;
    bottom: auto;
    left: 0;
    right: auto;
  }
  .axis-col {
    bottom: 0;
    right: 0;
  }
  & .numbers span {
    color: inherit;
  }
  // Inward shift for diamonds2, grid2, grid3
  .board-container.diamonds2 & .numbers .axis-row,
  .board-container.grid3 & .numbers .axis-row {
    top: 0.5em;
    left: 0.5em;
  }
  .board-container.diamonds2 & .numbers .axis-col,
  .board-container.grid3 & .numbers .axis-col {
    bottom: 0.5em;
    right: 0.5em;
  }
  .board-container.grid2 & .numbers .axis-row {
    top: 0.25em;
    left: 0.25em;
  }
  .board-container.grid2 & .numbers .axis-col {
    bottom: 0.25em;
    right: 0.25em;
  }

  .board-container.turn-1 & {
    .hl.player {
      background-color: var(--q-color-player1road);
    }
  }
  .board-container.turn-1:not(.pieces-selected) & {
    &.placed:not(.eog) .hl.player {
      background-color: var(--q-color-player2road);
    }
  }
  .board-container.turn-2 & {
    .hl.player {
      background-color: var(--q-color-player2road);
    }
  }
  .board-container.turn-2:not(.pieces-selected) & {
    &.placed:not(.eog) .hl.player {
      background-color: var(--q-color-player1road);
    }
  }
  &.selected .hl.player {
    opacity: 0.5;
  }
  &.selected.primary .hl.player {
    opacity: 0.25;
  }
  &.flatwin .hl.player {
    opacity: 0.4;
    // (its colour is there before it lights up)
    transition-property: background-color, opacity;
    transition-duration: $board-transition-duration,
      calc(#{$flats-light} / var(--animation-speed, 1));
    transition-timing-function: $transition-easing, $flats-easing;
    transition-delay: 0s,
      calc(
        (#{$road-landing} + var(--flats-order, 0) * #{$flats-sweep}) /
          var(--animation-speed, 1)
      );
  }
  &.eog.p1 .hl.player {
    background-color: var(--q-color-player1road);
  }
  &.eog.p2 .hl.player {
    background-color: var(--q-color-player2road);
  }
  @media (pointer: fine) {
    &.valid:hover {
      cursor: pointer;
      .board-container:not(.annotating) & .hl.player {
        opacity: 0.35;
      }
    }
  }

  .road {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    right: 0;
    pointer-events: none;
    > div {
      opacity: 0;
      position: absolute;
      transition-duration: $board-transition-duration;
      transition-timing-function: $transition-easing-road-out;
      transition-property: opacity, background-color;
      &.center {
        top: 33.33%;
        bottom: 33.33%;
        left: 33.33%;
        right: 33.33%;
      }
      &.n,
      &.s {
        left: 33.33%;
        right: 33.33%;
      }
      &.e,
      &.w {
        top: 33.33%;
        bottom: 33.33%;
      }
      &.n {
        top: -33.33%;
        bottom: 66.67%;
        &.en {
          top: 0;
        }
      }
      &.s {
        top: 66.67%;
        bottom: 0;
      }
      &.e {
        left: 66.67%;
        right: -33.33%;
        &.ee {
          right: 0;
        }
      }
      &.w {
        left: 0;
        right: 66.67%;
      }
    }
  }
  // With Road Connections off, a road leaves gently, all at once
  .road.alone > div {
    transition-timing-function: $transition-easing;
  }
  &.connected .road .center,
  &.n .road .n,
  &.e .road .e,
  &.s .road .s,
  &.w .road .w {
    opacity: 0.2;
    transition-duration: $board-transition-duration;
    transition-timing-function: $transition-easing-road-in;
    transition-property: opacity, background-color;
  }
  &.road .road .center,
  &.rn .road .n,
  &.re .road .e,
  &.rs .road .s,
  &.rw .road .w {
    opacity: 0.8;
    transition-delay: calc(
      (#{$road-landing} + var(--road-order, 0) * #{$road-sweep}) /
        var(--animation-speed, 1)
    );
    transition-duration: calc(#{$road-light} / var(--animation-speed, 1));
    transition-timing-function: $transition-easing;
  }
  &.p1 .road > div {
    background-color: var(--q-color-player1road);
  }
  &.p2 .road > div {
    background-color: var(--q-color-player2road);
  }

  .board-container.rotate-1 & .numbers {
    transform: rotateZ(270deg);
  }
  .board-container.rotate-2 & .numbers {
    transform: rotateZ(180deg);
  }
  .board-container.rotate-3 & .numbers {
    transform: rotateZ(90deg);
  }
  .board-container.flip & .numbers {
    transform: scaleX(-1);
  }
  .board-container.flip.rotate-1 & .numbers {
    transform: scaleX(-1) rotateZ(90deg);
  }
  .board-container.flip.rotate-2 & .numbers {
    transform: scaleX(-1) rotateZ(180deg);
  }
  .board-container.flip.rotate-3 & .numbers {
    transform: scaleX(-1) rotateZ(270deg);
  }
}
</style>
