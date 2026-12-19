<template>
  <large-dialog
    ref="dialog"
    v-model="model"
    :no-backdrop-dismiss="hasChanges"
    content-class="ptn-editor-dialog"
    v-bind="$attrs"
  >
    <template v-slot:header>
      <dialog-header icon="edit_ptn">{{
        $t(isNewGame ? "New Game" : "Edit PTN")
      }}</dialog-header>
    </template>

    <PTN-editor
      ref="editor"
      :value="ptn"
      @save="save"
      @hasChanges="hasChanges = $event"
      @error="error = $event"
      @history="history = $event"
      :is-new-game="isNewGame"
    />

    <template v-slot:footer>
      <q-card-actions align="left">
        <q-btn icon="menu_vertical" data-test="menu" flat>
          <q-menu
            transition-show="none"
            transition-hide="none"
            auto-close
            square
          >
            <q-list>
              <q-item clickable @click="toggleHeader">
                <q-item-section side>
                  <q-icon name="header" />
                </q-item-section>
                <q-item-section>{{
                  $t(showHeader ? "Hide Header Tags" : "Show Header Tags")
                }}</q-item-section>
              </q-item>
              <q-item clickable @click="toggleNotes">
                <q-item-section side>
                  <q-icon name="notes" />
                </q-item-section>
                <q-item-section>{{
                  $t(hideNotes ? "Show Analysis Notes" : "Hide Analysis Notes")
                }}</q-item-section>
              </q-item>
              <q-item clickable @click="reset">
                <q-item-section side>
                  <q-icon name="reset" />
                </q-item-section>
                <q-item-section>{{ $t("Reset") }}</q-item-section>
              </q-item>
            </q-list>
          </q-menu>
        </q-btn>
        <q-btn
          @mousedown.prevent
          @click="act('undo')"
          :disable="!history.canUndo"
          icon="undo"
          data-test="undo"
          dense
          flat
        >
          <hint v-if="!isMobile">{{ $t("Undo") }}</hint>
        </q-btn>
        <q-btn
          @mousedown.prevent
          @click="act('redo')"
          :disable="!history.canRedo"
          icon="redo"
          data-test="redo"
          dense
          flat
        >
          <hint v-if="!isMobile">{{ $t("Redo") }}</hint>
        </q-btn>
        <q-btn
          @mousedown.prevent
          @click="fontSize--"
          :disable="fontSize <= 0"
          icon="text_smaller"
          data-test="text-smaller"
          dense
          flat
        >
          <hint v-if="!isMobile">{{ $t("Smaller Text") }}</hint>
        </q-btn>
        <q-btn
          @mousedown.prevent
          @click="fontSize++"
          :disable="fontSize >= maxFontSize"
          icon="text_larger"
          data-test="text-larger"
          dense
          flat
        >
          <hint v-if="!isMobile">{{ $t("Larger Text") }}</hint>
        </q-btn>
        <div
          class="col-grow error-message q-px-sm"
          :class="{ 'no-error': !error }"
        >
          {{ shownError }}
        </div>
        <q-space class="lt-sm" />
        <q-btn :label="$t('Cancel')" color="primary" flat v-close-popup />
        <q-btn
          :label="$t(isNewGame ? 'OK' : 'Save')"
          @click="$refs.editor.save()"
          :disabled="Boolean(error) || (!isNewGame && !canEditCurrentPTN)"
          :flat="!hasChanges"
          color="primary"
        />
      </q-card-actions>
    </template>
  </large-dialog>
</template>

<script>
import PTNEditor from "../components/controls/PTNEditor.vue";
import { MAX_FONT_SIZE } from "../components/controls/ptnEditorSizes";

export default {
  name: "EditPTN",
  components: { PTNEditor },
  props: ["value", "ptn"],
  data() {
    return {
      error: "",
      // The last message, which stays while its row closes
      shownError: "",
      hasChanges: false,
      history: { canUndo: false, canRedo: false },
    };
  },
  computed: {
    model: {
      get() {
        return !this.isNewGame || this.value;
      },
      set(value) {
        this.$emit("input", value);
        if (!value) {
          this.close();
        }
      },
    },
    showHeader: {
      get() {
        return this.$store.state.ui.editHeader;
      },
      set(value) {
        this.$store.dispatch("ui/SET_UI", ["editHeader", Boolean(value)]);
      },
    },
    hideNotes: {
      get() {
        return this.$store.state.ui.editHideNotes;
      },
      set(value) {
        this.$store.dispatch("ui/SET_UI", ["editHideNotes", Boolean(value)]);
      },
    },
    fontSize: {
      get() {
        return this.$store.state.ui.editFontSize;
      },
      set(value) {
        this.$store.dispatch("ui/SET_UI", [
          "editFontSize",
          Math.min(MAX_FONT_SIZE, Math.max(0, value)),
        ]);
      },
    },
    maxFontSize: () => MAX_FONT_SIZE,
    // A tooltip clears the page's selection when its button is touched,
    // which takes the caret from the editor and closes the keyboard
    isMobile() {
      return this.$q.platform.is.mobile;
    },
    isNewGame() {
      return this.$route.name === "add";
    },
    canEditCurrentPTN() {
      return this.$store.getters["game/canEditCurrentPTN"];
    },
  },
  watch: {
    error(error) {
      if (error) {
        this.shownError = error;
      }
    },
  },
  methods: {
    close() {
      this.$refs.dialog.hide();
    },
    // A phone's keyboard shouldn't pop up from a button tap
    refocus() {
      if (!this.$q.platform.is.mobile) {
        this.$refs.editor.focus();
      }
    },
    // Undo and redo: the buttons keep focus where it was (mousedown is
    // prevented), so the keyboard stays up on a phone
    act(action) {
      this.$refs.editor[action]();
    },
    toggleHeader() {
      this.showHeader = !this.showHeader;
      this.refocus();
    },
    toggleNotes() {
      this.hideNotes = !this.hideNotes;
      this.refocus();
    },
    reset() {
      this.$refs.editor.reset();
      this.refocus();
    },
    save(notation) {
      if (this.isNewGame) {
        this.$emit("submit", notation);
      } else {
        if (!this.canEditCurrentPTN) {
          return;
        }
        this.$store.dispatch("game/SET_CURRENT_PTN", notation);
      }
      this.close();
    },
  },
};
</script>

<style lang="scss">
.ptn-editor-dialog {
  .q-layout {
    > .absolute-full > .scroll {
      height: 100%;
    }
    &,
    .q-page-container {
      position: absolute;
      top: 0;
      bottom: 0;
      left: 0;
      right: 0;
    }
  }

  .error-message {
    color: $negative;
    font-weight: bold;
    transition: opacity 0.2s, max-height 0.2s, padding 0.2s;
    &.no-error {
      opacity: 0;
    }
  }

  @media (max-width: 599px) {
    .q-card__actions {
      flex-wrap: wrap;
    }
    .error-message {
      order: -1;
      flex-basis: 100%;
      max-height: 6em;
      overflow: hidden;
      &.no-error {
        max-height: 0;
        padding-top: 0;
        padding-bottom: 0;
      }
    }
  }
}
</style>
