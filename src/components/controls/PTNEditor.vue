<template>
  <div ref="editor" class="ptn-editor fit" :style="{ fontSize }" />
</template>

<script>
import Game from "../../Game";

const FONT_SIZES = [12, 14, 16, 19, 22];

export default {
  name: "PTNEditor",
  props: {
    value: String,
    isNewGame: Boolean,
  },
  data() {
    return {
      ptn: "",
      original: "",
      header: "",
    };
  },
  computed: {
    showHeader() {
      return this.$store.state.ui.editHeader;
    },
    hideNotes() {
      return this.$store.state.ui.editHideNotes;
    },
    fontSize() {
      return `${FONT_SIZES[this.$store.state.ui.editFontSize] || 14}px`;
    },
    hasChanges() {
      return this.isNewGame || this.ptn !== this.original;
    },
    // The opening is a swap unless the hidden header tags say otherwise
    openingSwap() {
      return !/\[Opening\s+"no-swap"\]/i.test(this.header);
    },
  },
  methods: {
    save() {
      // The debounced check may not have caught up with the last keystroke
      this.ptn = this.editorText();
      if (this.validate() !== true) {
        return;
      }
      this.$emit("save", this.header + this.ptn);
    },
    // One undoable step, so Undo takes it back
    reset() {
      if (this.editor && this.editor.getText() !== this.original) {
        this.editor.replace(this.original);
      }
      this.ptn = this.original;
      this.validate();
    },
    focus() {
      if (this.editor) this.editor.focus();
    },
    undo() {
      if (this.editor) this.editor.undo();
    },
    redo() {
      if (this.editor) this.editor.redo();
    },
    editorText() {
      return this.editor ? this.editor.getText() : this.ptn;
    },
    // Put text in the editor, if it's open yet, and check it
    load(text) {
      this.ptn = text;
      if (this.editor) {
        this.editor.setOpeningSwap(this.openingSwap);
        this.editor.load(text);
      }
      this.validate();
    },
    validate() {
      clearTimeout(this.validateTimer);
      const result = Game.validate(
        this.header + this.ptn,
        false,
        this.isNewGame
      );
      if (result === true) {
        this.$emit("error", "");
      } else if (this.$te(`error["${result}"]`)) {
        this.$emit("error", this.$t(`error["${result}"]`));
      } else {
        this.$emit("error", result);
      }
      return result;
    },
    onChange(text) {
      this.ptn = text;
      clearTimeout(this.validateTimer);
      this.validateTimer = setTimeout(this.validate, 150);
    },
    async init() {
      if (this.isNewGame) {
        try {
          this.original =
            this.value || (await this.$store.dispatch("ui/PASTE"));
        } catch (error) {
          console.error(error);
        }
        this.header = "";
      } else if (this.$game) {
        this.original = (
          this.showHeader ? this.$game.ptn : this.$game.moveText(true, true)
        ).replace(/\r\n/g, "\n");
        this.header = this.showHeader ? "" : this.$game.headerText();
      } else {
        this.original = "";
        this.header = "";
      }
      this.load(this.original);
    },
  },
  watch: {
    ptn() {
      this.$emit("hasChanges", this.hasChanges);
    },
    showHeader() {
      this.init();
    },
    hideNotes(value) {
      if (this.editor) this.editor.setHideNotes(value);
    },
  },
  created() {
    // Not reactive data: the editor holds the text, and the component only
    // reads it through the callbacks below
    this.editor = null;
    this.validateTimer = null;
  },
  async mounted() {
    await this.init();
    const { createEditor } = await import(
      /* webpackChunkName: "ptn-editor" */ "./ptnCodeMirror"
    );
    if (this._isDestroyed) {
      return;
    }
    this.editor = createEditor({
      parent: this.$refs.editor,
      doc: this.ptn,
      openingSwap: this.openingSwap,
      hideNotes: this.hideNotes,
      onChange: this.onChange,
      onSave: this.save,
      onHistory: (state) => this.$emit("history", state),
    });
    this.editor.focus();
  },
  beforeDestroy() {
    clearTimeout(this.validateTimer);
    if (this.editor) {
      this.editor.destroy();
      this.editor = null;
    }
  },
};
</script>

<style lang="scss">
.ptn-editor {
  background: var(--q-color-panel);
  color: var(--q-color-textDark);
  font-family: "Source Code Pro";
  font-weight: bold;

  body.panelDark & {
    color: var(--q-color-textLight);
  }

  .cm-editor {
    height: 100%;
    background: transparent;
    color: inherit;
    outline: none;

    &.cm-focused {
      outline: none;
    }
  }

  .cm-scroller {
    overflow: auto;
    font-family: inherit;
    line-height: 1.8;
  }

  .cm-content {
    padding: 16px;
    caret-color: currentColor;
  }

  .cm-line {
    padding: 0;
  }

  .cm-cursor,
  .cm-dropCursor {
    border-left-color: currentColor;
  }

  .cm-selectionBackground,
  .cm-editor .cm-selectionLayer .cm-selectionBackground,
  .cm-editor.cm-focused
    > .cm-scroller
    > .cm-selectionLayer
    .cm-selectionBackground {
    background: var(--q-color-primary);
    opacity: 0.4;
  }

  // Plies are drawn on their player's colour, as in the PTN panel
  @each $player in 1, 2 {
    .ptn-ply#{$player} {
      background: var(--q-color-player#{$player});
      border: 1px solid var(--q-color-player#{$player});
      border-radius: 4px;
      padding: 0 3px;
      box-decoration-break: clone;
      -webkit-box-decoration-break: clone;
      color: var(--q-color-textDark);

      body.player#{$player}Dark & {
        color: var(--q-color-textLight);
      }

      .ptn-count,
      .ptn-direction {
        color: var(--q-color-ptnCount#{$player});
      }
      .ptn-special,
      .ptn-wallSmash,
      .ptn-evaluation {
        color: var(--q-color-ptnSpecial#{$player});
      }
      .ptn-drops {
        color: var(--q-color-ptnDrops#{$player});
      }
    }
  }

  // Everything else is on the panel
  .ptn-tagName {
    color: var(--q-color-ptnCountPanel);
  }
  .ptn-tagValue {
    color: var(--q-color-ptnDropsPanel);
  }
  .ptn-resultRoad {
    color: var(--q-color-ptnRoadPanel);
  }
  .ptn-resultFlat,
  .ptn-resultWin {
    color: var(--q-color-ptnFlatPanel);
  }
  .ptn-resultLoss {
    color: var(--q-color-ptnLossPanel);
  }
  .ptn-linenum,
  .ptn-nop,
  .ptn-tagBracket,
  .ptn-brace,
  .ptn-resultDash {
    opacity: 0.55;
  }
  .ptn-note,
  .ptn-noteMeta {
    opacity: 0.55;
    font-weight: normal;
  }
  .ptn-userNote {
    font-weight: normal;
  }
  .ptn-fold {
    opacity: 0.55;
    cursor: pointer;
    padding: 0 0.25em;
  }
  .ptn-invalid {
    text-decoration: underline wavy $negative;
  }
}
</style>
