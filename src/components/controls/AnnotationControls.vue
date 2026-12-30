<template>
  <div
    class="highlighter row no-wrap justify-around items-center full-height absolute-fit"
    v-shortkey="isDialogOpen ? null : hotkeys"
    @shortkey="hotkey($event.srcKey)"
  >
    <q-resize-observer :debounce="0" @resize="width = $event.width" />

    <q-btn
      class="annotation-mode-switch"
      @click="switchMode"
      :icon="isArrows ? 'arrows' : 'highlighter'"
      :dense="compact"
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
      :dense="compact"
      stretch
    >
      <hint>{{ $t("Edit") }}</hint>
    </ColorPicker>

    <q-btn
      v-for="index in shownSwatches"
      :key="index"
      class="swatch"
      :class="{ selected: index === selected }"
      :style="{ background: swatchColors[index], '--ring': ringColor }"
      round
      @click="selected = index"
    >
      <hint>
        {{ $t(colorNames["color" + (index + 1)]) }}
        <div>{{ $t("Hotkey") }}: {{ colorHotkeys["color" + (index + 1)] }}</div>
      </hint>
    </q-btn>

    <template v-if="!$store.state.ui.disableUndo">
      <q-btn
        @click="$store.dispatch('game/UNDO_ANNOTATION')"
        icon="undo"
        :disable="!canUndo"
        :dense="compact"
        stretch
        flat
      >
        <hint v-if="canUndo">{{ $t("Undo") }}</hint>
      </q-btn>
      <q-btn
        @click="$store.dispatch('game/REDO_ANNOTATION')"
        icon="redo"
        :disable="!canRedo"
        :dense="compact"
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
      :dense="compact"
      stretch
      flat
    >
      <hint>{{ $t("Save All Annotations to Notes") }}</hint>
    </q-btn>

    <q-btn
      @click="clear"
      :icon="isEmpty ? 'close' : 'clear'"
      :dense="compact"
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
  ANNOTATION_SWATCHES,
  editAnnotationColor,
  pickerAnnotationColors,
  shownSwatches,
} from "../../utils/annotations";
import { isEmpty, pick } from "lodash";

// The Highlighter and Arrows share this toolbar and its swatches, but each
// mode keeps its own selected one. The picker edits the selected swatch, in
// its place.
const SWATCH_KEYS = { highlight: "highlighterSwatch", arrow: "arrowSwatch" };
const COLOR_HOTKEYS = [
  "color1",
  "color2",
  "color3",
  "color4",
  "color5",
  "color6",
];

// The room each control takes: a swatch, with a little space around it, and
// the others at full size and compact
const SWATCH_WIDTH = 48;
const BUTTON_WIDTH = 56;
const COMPACT_BUTTON_WIDTH = 32;

export default {
  name: "AnnotationControls",
  components: { ColorPicker },
  data() {
    return {
      // The toolbar's own width: an open drawer narrows it, not the window
      width: this.$q.screen.width,
    };
  },
  computed: {
    mode() {
      return this.$store.getters["game/annotationMode"] || "highlight";
    },
    isArrows() {
      return this.mode === "arrow";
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
    colorHotkeys() {
      return HOTKEYS_FORMATTED.ANNOTATIONS;
    },
    // The mode's swatch, by its place
    selected: {
      get() {
        return this.$store.state.ui[SWATCH_KEYS[this.mode]];
      },
      set(index) {
        this.$store.dispatch("ui/SET_UI", [SWATCH_KEYS[this.mode], index]);
      },
    },
    swatchColors() {
      return this.$store.getters["ui/annotationColors"];
    },
    // The selected swatch's color, which the picker changes as it goes
    pickerColor: {
      get() {
        return this.swatchColors[this.selected];
      },
      set(color) {
        const ui = this.$store.state.ui;
        this.$store.dispatch("ui/SET_UI", [
          "annotationColors",
          editAnnotationColor(
            ui.annotationColors,
            ui.theme.colors,
            this.selected,
            color
          ),
        ]);
      },
    },
    // The distinct theme colors the picker offers
    pickerColors() {
      return pickerAnnotationColors(this.$store.state.ui.theme.colors);
    },
    // The controls beside the swatches
    buttonCount() {
      return this.$store.state.ui.disableUndo ? 4 : 6;
    },
    // Whether they give up their padding, before any swatch goes
    compact() {
      return (
        this.width <
        this.buttonCount * BUTTON_WIDTH + ANNOTATION_SWATCHES * SWATCH_WIDTH
      );
    },
    // As many as there's room for, the selected one always among them
    shownSwatches() {
      const room = this.width - this.buttonCount * COMPACT_BUTTON_WIDTH;
      return shownSwatches(
        this.selected,
        Math.max(
          1,
          Math.min(ANNOTATION_SWATCHES, Math.floor(room / SWATCH_WIDTH))
        )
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
  mounted() {
    // (measured before it's first drawn)
    this.width = this.$el.clientWidth || this.width;
  },
  methods: {
    // The switch turns the other mode on
    switchMode() {
      this.$store.dispatch(
        "game/SET_ANNOTATION_MODE",
        this.isArrows ? "highlight" : "arrow"
      );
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
        // The Nth swatch, whether or not it's shown
        this.selected = key.slice(5) - 1;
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
.highlighter .swatch.selected {
  box-shadow: 0 0 0 2px var(--q-color-ui), 0 0 0 4px var(--ring);
}
</style>
