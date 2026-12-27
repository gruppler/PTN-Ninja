<template>
  <div
    class="highlighter row no-wrap justify-around items-center full-height absolute-fit"
    v-shortkey="isDialogOpen ? null : hotkeys"
    @shortkey="hotkey($event.srcKey)"
  >
    <q-btn
      class="annotation-mode-switch"
      @click="switchMode"
      :icon="isArrows ? 'arrows' : 'highlighter'"
      :dense="$q.screen.lt.sm"
      stretch
      flat
    >
      <hint>
        {{ $t(isArrows ? "Switch to Highlighter" : "Switch to Arrows") }}
        <div v-if="switchHotkey">{{ $t("Hotkey") }}: {{ switchHotkey }}</div>
      </hint>
    </q-btn>

    <ColorPicker
      v-model="pickerColor"
      :palette="pickerColors"
      icon="edit"
      stretch
      @before-hide="pickerClosed"
    >
      <hint>{{ $t("Edit") }}</hint>
    </ColorPicker>

    <q-btn
      v-for="({ color, index }, i) in shownColors"
      :key="i"
      class="recent-color"
      :class="{ selected: isSelected(color) }"
      :style="{ background: color, '--ring': ringColor }"
      round
      @click="selectedColor = color"
    >
      <hint v-if="index >= 0">
        {{ $t(colorNames["color" + (index + 1)]) }}
      </hint>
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
import { HOTKEYS, HOTKEYS_FORMATTED, HOTKEY_NAMES } from "../../keymap";
import { isModalRoute } from "../../utils/seamlessDialogs";
import {
  RECENT_ANNOTATION_COLORS,
  addRecentAnnotationColor,
  isSameColor,
  pickerAnnotationColors,
  recentAnnotationColors,
  shownAnnotationColors,
  themeAnnotationColors,
} from "../../utils/annotations";
import { isEmpty, pick } from "lodash";

// The Highlighter and Arrows share this toolbar, which shows and edits the
// color of the one that's on: each mode keeps its own. The swatches are the
// recent colors, which both share.
const COLOR_KEYS = { highlight: "highlighterColor", arrow: "arrowColor" };
const COLOR_HOTKEYS = [
  "color1",
  "color2",
  "color3",
  "color4",
  "color5",
  "color6",
];

export default {
  name: "AnnotationControls",
  components: { ColorPicker },
  data() {
    return {
      // The color last chosen in the picker, until it joins the recent ones
      // as the picker closes
      picked: null,
    };
  },
  computed: {
    mode() {
      return this.$store.getters["game/annotationMode"] || "highlight";
    },
    isArrows() {
      return this.mode === "arrow";
    },
    colorKey() {
      return COLOR_KEYS[this.mode];
    },
    hotkeys() {
      return {
        ...pick(HOTKEYS.ANNOTATIONS, COLOR_HOTKEYS.concat("clear")),
        ...HOTKEYS.CONTROLS,
      };
    },
    // The key of the mode the switch turns on
    switchHotkey() {
      return HOTKEYS_FORMATTED.ANNOTATIONS[
        this.isArrows ? "highlighter" : "arrows"
      ];
    },
    colorNames() {
      return HOTKEY_NAMES.ANNOTATIONS;
    },
    selectedColor: {
      get() {
        return (
          this.$store.state.ui[this.colorKey] ||
          this.$store.state.ui.theme.colors.primary
        );
      },
      set(color) {
        this.$store.dispatch("ui/SET_UI", [this.colorKey, color || ""]);
      },
    },
    // The picker's color: the mode's, which it changes as it goes; once it
    // closes, a color chosen there joins the recent ones (pickerClosed)
    pickerColor: {
      get() {
        return this.selectedColor;
      },
      set(color) {
        this.picked = color || null;
        this.selectedColor = color;
      },
    },
    // The theme colors the swatches start with
    themeColors() {
      return themeAnnotationColors(this.$store.state.ui.theme.colors);
    },
    // The distinct theme colors the picker offers
    pickerColors() {
      return pickerAnnotationColors(this.$store.state.ui.theme.colors);
    },
    recentColors() {
      return recentAnnotationColors(
        this.$store.state.ui.recentAnnotationColors,
        this.themeColors
      );
    },
    // As many as there's room for: all of them, or on a phone, three; the
    // selected color always among them. (A new color still being picked
    // waits for the picker to close, when it goes first.)
    shownColors() {
      const isNew =
        this.picked && !this.recentColors.some((c) => this.isSelected(c));
      return shownAnnotationColors(
        this.recentColors,
        isNew ? null : this.selectedColor,
        this.$q.screen.gt.xs ? RECENT_ANNOTATION_COLORS : 3
      );
    },
    // The selected color's swatch is ringed in the toolbar's text color
    ringColor() {
      const theme = this.$store.state.ui.theme;
      return theme.isDark ? theme.colors.textLight : theme.colors.textDark;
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
    isSelected(color) {
      return isSameColor(color, this.selectedColor);
    },
    // The switch turns the other mode on
    switchMode() {
      this.$store.dispatch(
        "game/SET_ANNOTATION_MODE",
        this.isArrows ? "highlight" : "arrow"
      );
    },
    pickerClosed() {
      const color = this.picked;
      if (!color) {
        return;
      }
      this.picked = null;
      const ui = this.$store.state.ui;
      const recent = addRecentAnnotationColor(
        ui.recentAnnotationColors,
        this.themeColors,
        color
      );
      if (recent !== ui.recentAnnotationColors) {
        this.$store.dispatch("ui/SET_UI", ["recentAnnotationColors", recent]);
      }
    },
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
        // The Nth recent color, whether or not its swatch is shown
        const color = this.recentColors[key.slice(5) - 1];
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
};
</script>

<style lang="scss">
.highlighter .recent-color.selected {
  box-shadow: 0 0 0 2px var(--q-color-ui), 0 0 0 4px var(--ring);
}
</style>
