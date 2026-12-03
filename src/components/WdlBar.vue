<template>
  <div class="wdl-bar" :class="barClasses">
    <template v-if="showWdlSegments && normalizedWdl">
      <div class="segment p1" :style="segmentStyle(normalizedWdl.player1)" />
      <div class="segment draw" :style="segmentStyle(normalizedWdl.draw)" />
      <div class="segment p2" :style="segmentStyle(normalizedWdl.player2)" />
    </template>
    <div
      v-else-if="singleSegmentStyle"
      class="single-segment"
      :class="singleWinnerSegment"
      :style="singleSegmentStyle"
    />
    <div
      v-if="showWdlSegments"
      class="midpoint-marker"
      :class="midpointSegment"
      :style="markerStyle"
    />
  </div>
</template>

<script>
import {
  clampPercent,
  midpointSegment,
  normalizedWdl,
  player1Percent,
  singleSegment,
} from "../utils/wdlBar";

export default {
  name: "WdlBar",
  props: {
    wdl: {
      type: Object,
      required: true,
    },
    direction: {
      type: String,
      default: "row",
      validator(value) {
        return value === "row" || value === "column";
      },
    },
    reverse: {
      type: Boolean,
      default: false,
    },
    mode: {
      type: String,
      default: "single",
      validator(value) {
        return value === "wdl" || value === "single";
      },
    },
    evaluation: {
      type: Number,
      default: null,
    },
    segmentOpacity: {
      type: Number,
      default: 0.3,
    },
    markerOpacity: {
      type: Number,
      default: 0.35,
    },
  },
  computed: {
    theme() {
      return (
        (this.$store && this.$store.state.ui && this.$store.state.ui.theme) ||
        {}
      );
    },
    barClasses() {
      return {
        row: this.direction === "row",
        column: this.direction === "column",
        reverse: this.reverse,
      };
    },
    showWdlSegments() {
      return this.mode === "wdl";
    },
    normalizedWdl() {
      return normalizedWdl(this.wdl);
    },
    player1Percent() {
      return player1Percent(this.normalizedWdl, this.evaluation);
    },
    singleMagnitudePercent() {
      return singleSegment(this.normalizedWdl, this.evaluation).magnitude;
    },
    singleWinnerSegment() {
      return singleSegment(this.normalizedWdl, this.evaluation).winner;
    },
    singleSegmentStyle() {
      if (!this.singleWinnerSegment) {
        return null;
      }
      const magnitude = this.singleMagnitudePercent;
      if (this.direction === "column") {
        return {
          left: 0,
          right: 0,
          height: `${magnitude}%`,
          bottom: 0,
          opacity: this.segmentOpacity,
        };
      }
      return {
        top: 0,
        bottom: 0,
        width: `${magnitude}%`,
        left: 0,
        opacity: this.segmentOpacity,
      };
    },
    markerStyle() {
      const segmentDarkness = {
        p1: this.theme.player1Dark,
        p2: this.theme.player2Dark,
        draw: this.theme.panelDark,
      }[this.midpointSegment];
      const markerColor = this.contrastTextColor(segmentDarkness);

      if (this.direction === "column") {
        return {
          left: 0,
          right: 0,
          top: "50%",
          height: "1px",
          transform: "translateY(-50%)",
          opacity: this.markerOpacity,
          ...(markerColor ? { backgroundColor: markerColor } : {}),
        };
      }
      return {
        top: 0,
        bottom: 0,
        left: "50%",
        width: "1px",
        transform: "translateX(-50%)",
        opacity: this.markerOpacity,
        ...(markerColor ? { backgroundColor: markerColor } : {}),
      };
    },
    midpointSegment() {
      return midpointSegment(this.normalizedWdl, this.mode, this.reverse);
    },
  },
  methods: {
    contrastTextColor(isDarkBackground) {
      return isDarkBackground ? "#ffffff" : "#000000";
    },
    segmentStyle(value) {
      const percent = `${clampPercent(value)}%`;
      return {
        opacity: this.segmentOpacity,
        [this.direction === "column" ? "height" : "width"]: percent,
      };
    },
  },
};
</script>

<style lang="scss">
.wdl-bar {
  position: relative;
  display: flex;
  overflow: hidden;
  width: 100%;
  height: 100%;
  flex-wrap: nowrap;

  &.column {
    flex-direction: column;
    .segment {
      width: 100%;
    }
  }

  &.row {
    flex-direction: row;
    .segment {
      height: 100%;
    }
  }

  &.reverse {
    &.row {
      flex-direction: row-reverse;
    }
    &.column {
      flex-direction: column-reverse;
    }
  }

  .segment {
    flex-shrink: 0;
    will-change: width, height, background-color, opacity;
    transition: width $generic-hover-transition,
      height $generic-hover-transition,
      background-color $generic-hover-transition,
      opacity $generic-hover-transition;

    &.p1 {
      background-color: var(--q-color-player1);
    }

    &.p2 {
      background-color: var(--q-color-player2);
    }

    &.draw {
      background-color: var(--q-color-panelOpaque);
    }
  }

  .single-segment {
    position: absolute;
    will-change: width, height, left, top, bottom, background-color, opacity;
    transition: width $generic-hover-transition,
      height $generic-hover-transition, left $generic-hover-transition,
      top $generic-hover-transition, bottom $generic-hover-transition,
      background-color $generic-hover-transition,
      opacity $generic-hover-transition;

    &.p1 {
      background-color: var(--q-color-player1);
    }

    &.p2 {
      background-color: var(--q-color-player2);
    }
  }

  .midpoint-marker {
    position: absolute;
    pointer-events: none;
    z-index: 1;
    background-color: #000000;
    body.panelDark & {
      background-color: #ffffff;
    }

    &.draw {
      background-color: #000000;
      body.panelDark & {
        background-color: #ffffff;
      }
    }
  }
}
</style>
