<template>
  <q-btn-group class="undo-buttons" v-bind="$attrs">
    <q-btn
      @click="$store.dispatch('game/UNDO_OR_UNDRAW')"
      icon="undo"
      :disable="!canUndo"
    >
      <hint v-if="canUndo">{{ $t("Undo") }}</hint>
    </q-btn>
    <q-btn
      @click="$store.dispatch('game/REDO_OR_REDRAW')"
      icon="redo"
      :disable="!canRedo"
    >
      <hint v-if="canRedo">{{ $t("Redo") }}</hint>
    </q-btn>
  </q-btn-group>
</template>

<script>
import { HOTKEYS } from "../../keymap";

export default {
  name: "UndoButtons",
  data() {
    return {
      hotkeys: HOTKEYS.EVAL,
    };
  },
  computed: {
    isBoardDisabled() {
      return this.$store.state.ui.disableBoard;
    },
    // In Annotate, its own undo and redo
    canUndo() {
      if (this.isBoardDisabled) {
        return false;
      }
      return this.$store.getters["game/isAnnotating"]
        ? this.$store.getters["game/canUndoAnnotation"]
        : this.$store.state.game.historyIndex > 0;
    },
    canRedo() {
      if (this.isBoardDisabled) {
        return false;
      }
      return this.$store.getters["game/isAnnotating"]
        ? this.$store.getters["game/canRedoAnnotation"]
        : this.$store.state.game.historyIndex <
            this.$store.state.game.history.length;
    },
  },
};
</script>
