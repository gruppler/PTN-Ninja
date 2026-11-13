<template>
  <div class="scene-overlay" :class="[boardStyle, { turning: hidden }]">
    <div
      v-for="cell in cells"
      :key="cell.coord"
      class="scene-square"
      :data-coord="cell.coord"
      :style="cell.style"
    >
      <span
        v-if="cell.row"
        class="axis-label axis-row"
        :style="{ color: cell.color }"
        >{{ cell.row }}</span
      >
      <span
        v-if="cell.col"
        class="axis-label axis-col"
        :style="{ color: cell.color }"
        >{{ cell.col }}</span
      >
      <span
        v-if="cell.count"
        class="stack-count-corner"
        :style="{ color: cell.color }"
        >{{ cell.count }}</span
      >
    </div>
  </div>
</template>

<script>
// The DOM over the 3D board's canvas: stack counts in the corner of their
// squares, and the coordinates when they're in the board. The centred counts
// lie on their stacks in the scene. It lies on the board's surface, inside
// .board, so it takes the transform the scene's camera follows.
import { isDark } from "../../themes";
import { axisLabels, squares } from "../../scene3d/layout";
import { stackCounts } from "../../scene3d/marks";
import { sceneTheme } from "../../scene3d/theme";

const LIGHT = "var(--q-color-textLight)";
const DARK = "var(--q-color-textDark)";

export default {
  name: "SceneOverlay",
  props: {
    // While the board turns: the labels would name the squares wrongly
    hidden: Boolean,
  },
  computed: {
    sceneSquares() {
      const { state } = this.$store;
      return squares({
        size: state.game.config.size,
        transform: state.ui.boardTransform,
      });
    },
    boardStyle() {
      const theme = this.$store.state.ui.theme;
      return (theme && theme.boardStyle) || "blank";
    },
    // The text color for each of the scene's two square colors. In diamonds3
    // the labels sit in the corners, outside the circle, on the ground.
    squareText() {
      const theme = sceneTheme(this.$store.state.ui.theme);
      return (
        this.boardStyle === "diamonds3" ? theme.grounds : theme.squares
      ).map((color) => (isDark(color) ? LIGHT : DARK));
    },
    cells() {
      const { state, getters } = this.$store;
      const { ui } = state;
      const size = state.game.config.size;
      const half = (size - 1) / 2;
      const smallLabels = ui.axisLabels && ui.axisLabelsSmall;
      const labels = smallLabels
        ? axisLabels({ size, transform: ui.boardTransform })
        : null;
      const corner = {};
      stackCounts({
        ui,
        game: state.game,
        disabled: getters["game/disabledOptions"],
      }).corner.forEach(({ coord, text }) => (corner[coord] = text));

      const cells = [];
      this.sceneSquares.forEach((square) => {
        const col = Math.round(square.x + half);
        const row = Math.round(half - square.z);
        const cell = {
          coord: square.coord,
          row: labels && col === 0 ? labels.y[row] : "",
          col: labels && row === 0 ? labels.x[col] : "",
          count: corner[square.coord] || "",
          color: this.squareText[square.dark ? 1 : 0],
        };
        if (cell.row || cell.col || cell.count) {
          cell.style = {
            left: (100 * col) / size + "%",
            bottom: (100 * row) / size + "%",
          };
          cells.push(cell);
        }
      });
      return cells;
    },
  },
};
</script>

<style lang="scss">
.scene-overlay {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  transform-style: preserve-3d;
  pointer-events: none;
  transition: opacity 0.15s;
  &.turning {
    opacity: 0;
    transition: none;
  }

  .scene-square {
    position: absolute;
    width: calc(100% / var(--board-size));
    height: calc(100% / var(--board-size));
    font-size: var(--square-size);
    transform-style: preserve-3d;
  }

  // As Square.vue sizes its coordinates and corner counts
  .axis-label,
  .stack-count-corner {
    position: absolute;
    width: 1.5em;
    height: 1.5em;
    font-size: min(0.15em, 15px);
    line-height: 1.5em;
    text-align: center;
  }
  .axis-row {
    left: 0;
    top: 0;
  }
  .axis-col,
  .stack-count-corner {
    right: 0;
    bottom: 0;
  }
  // As Square.vue moves them inward, clear of the board style's shape
  &.diamonds2,
  &.grid3 {
    .axis-row {
      left: 0.5em;
      top: 0.5em;
    }
    .axis-col,
    .stack-count-corner {
      right: 0.5em;
      bottom: 0.5em;
    }
  }
  &.grid2 {
    .axis-row {
      left: 0.25em;
      top: 0.25em;
    }
    .axis-col,
    .stack-count-corner {
      right: 0.25em;
      bottom: 0.25em;
    }
  }
}
</style>
