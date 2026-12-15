<template>
  <div
    class="highlighter row no-wrap justify-around items-center full-height absolute-fit"
    v-shortkey="isDialogOpen ? null : hotkeys"
    @shortkey="hotkey($event.srcKey)"
  >
    <ColorPicker
      v-model="selectedColor"
      :palette="pickerPalette"
      icon="edit"
      stretch
    >
      <hint>{{ $t("Edit") }}</hint>
    </ColorPicker>

    <q-btn
      v-for="(color, i) in palette.slice(
        0,
        $q.screen.gt.xs ? palette.length : 3
      )"
      :key="i"
      :style="{ background: color }"
      round
      @click="selectedColor = color"
    >
      <hint>{{ $t(colorNames["color" + (i + 1)]) }}</hint>
    </q-btn>

    <template v-if="!$store.state.ui.disableUndo">
      <q-btn
        @click="$store.dispatch('game/UNDO_ANNOTATION')"
        icon="undo"
        :disable="!canUndo"
        :dense="$q.screen.lt.sm"
        stretch
        flat
      >
        <hint v-if="canUndo">{{ $t("Undo") }}</hint>
      </q-btn>
      <q-btn
        @click="$store.dispatch('game/REDO_ANNOTATION')"
        icon="redo"
        :disable="!canRedo"
        :dense="$q.screen.lt.sm"
        stretch
        flat
      >
        <hint v-if="canRedo">{{ $t("Redo") }}</hint>
      </q-btn>
    </template>

    <q-btn
      @click="saveToNotes"
      icon="save"
      :color="canSaveToNotes ? 'primary' : undefined"
      :disable="!canSaveToNotes"
      :dense="$q.screen.lt.sm"
      stretch
      flat
    >
      <hint>{{ $t("Save All Annotations to Notes") }}</hint>
    </q-btn>

    <q-btn
      @click="clear"
      :icon="isEmpty ? 'close' : 'clear'"
      :dense="$q.screen.lt.sm"
      stretch
      flat
    >
      <hint>{{ $t(isEmpty ? "Close" : "Clear") }}</hint>
    </q-btn>
  </div>
</template>

<script>
import ColorPicker from "./ColorPicker";
import { colors } from "quasar";
import { HOTKEYS, HOTKEY_NAMES } from "../../keymap";
import { isModalRoute } from "../../utils/seamlessDialogs";
import { compact, isEmpty, map, omit, uniq } from "lodash";

// The Highlighter and Arrows share this toolbar, which shows and edits the
// color of the one that's on: each mode keeps its own color, and its own
// hotkeys for choosing one
const MODES = {
  highlight: {
    section: "HIGHLIGHTER",
    colorKey: "highlighterColor",
    customColorKey: "highlighterCustomColor",
  },
  arrow: {
    section: "ARROWS",
    colorKey: "arrowColor",
    customColorKey: "arrowCustomColor",
  },
};

export default {
  name: "AnnotationControls",
  components: { ColorPicker },
  data() {
    return {
      recentColors: [],
    };
  },
  computed: {
    config() {
      return (
        MODES[this.$store.getters["game/annotationMode"]] || MODES.highlight
      );
    },
    hotkeys() {
      return {
        ...omit(HOTKEYS[this.config.section], "toggle"),
        ...HOTKEYS.CONTROLS,
      };
    },
    colorNames() {
      return HOTKEY_NAMES[this.config.section];
    },
    selectedColor: {
      get() {
        return (
          this.$store.state.ui[this.config.colorKey] ||
          this.$store.state.ui.theme.colors.primary
        );
      },
      set(color) {
        this.$store.dispatch("ui/SET_UI", [this.config.colorKey, color || ""]);
        if (color && !this.palette.includes(color)) {
          this.$store.dispatch("ui/SET_UI", [
            this.config.customColorKey,
            color,
          ]);
          this.$set(this.palette, 0, color);
        }
      },
    },
    // The colors of the position's highlights and arrows
    usedColors() {
      const getters = this.$store.getters;
      return Object.values(getters["game/visibleHighlighterSquares"]).concat(
        map(getters["game/visibleHighlighterArrows"], "color")
      );
    },
    palette() {
      const themeColors = this.$store.state.ui.theme.colors;
      const palette = [
        this.$store.state.ui[this.config.customColorKey] || themeColors.primary,
        themeColors.player1,
        themeColors.player2,
        colors.getBrand("positive"),
        colors.getBrand("negative"),
        themeColors.primary,
      ];
      return palette;
    },
    pickerPalette() {
      return this.palette.slice(1).concat(this.recentColors);
    },
    // Whether the position has no highlights or arrows to clear
    isEmpty() {
      const getters = this.$store.getters;
      return (
        isEmpty(getters["game/visibleHighlighterSquares"]) &&
        isEmpty(getters["game/visibleHighlighterArrows"])
      );
    },
    canUndo() {
      return this.$store.getters["game/canUndoAnnotation"];
    },
    canRedo() {
      return this.$store.getters["game/canRedoAnnotation"];
    },
    // Whether the PTN's annotation notes are out of date
    canSaveToNotes() {
      return this.$store.getters["game/annotationsOutOfSync"];
    },
    isDialogOpen() {
      return isModalRoute(this.$route);
    },
  },
  methods: {
    clear() {
      this.$store.dispatch("game/CLEAR_ANNOTATIONS_OR_CLOSE");
    },
    // Writes the annotations into the PTN; undone from the notification,
    // since the undo button undoes strokes while annotating
    saveToNotes() {
      const historyIndex = this.$store.state.game.historyIndex;
      this.$store.dispatch("game/SAVE_ANNOTATIONS_TO_NOTES");
      if (this.$store.state.game.historyIndex === historyIndex) {
        return;
      }
      this.notifyUndo({
        icon: "save",
        message: this.$t("success.annotationsSaved"),
        handler: () => this.$store.dispatch("game/UNDO"),
      });
    },
    hotkey(key) {
      if (key.startsWith("color")) {
        let color = this.palette[key.slice(5) - 1];
        if (color) {
          this.selectedColor = color;
        }
      } else {
        switch (key) {
          case "clear":
            this.clear();
            break;
          case "prev":
            this.$store.dispatch("game/PREV", { half: false });
            break;
          case "prevHalf":
            this.$store.dispatch("game/PREV", { half: true });
            break;
          case "next":
            this.$store.dispatch("game/NEXT", { half: false });
            break;
          case "nextHalf":
            this.$store.dispatch("game/NEXT", { half: true });
            break;
          case "first":
            this.$store.dispatch("game/FIRST");
            break;
          case "last":
            this.$store.dispatch("game/LAST");
            break;
        }
      }
    },
  },
  mounted() {
    this.recentColors = uniq(
      compact(
        [this.$store.state.ui[this.config.customColorKey]].concat(
          this.recentColors,
          this.usedColors
        )
      )
    );
  },
  watch: {
    usedColors(colors) {
      this.recentColors = uniq(compact(this.recentColors.concat(colors)));
    },
  },
};
</script>
