// The rows of a list of games, which a click opens, or ticks while selecting.
// Ctrl-click, Shift-click or a held press ticks a row and starts selecting.
// A row that can't be ticked can still be opened.
//
// The component binds these to each row:
//
//   tabindex="0"
//   @click="rowClick(row, $event)"
//   @keydown.enter.prevent="rowEnter(row, $event)"
//   @keydown.space="rowSpace(row, $event)"
//   :data-own-keys="selecting ? '' : null" (so Space isn't a game hotkey)
//   @pointerdown="rowPress(row, $event)"
//   @contextmenu="rowContextmenu(row, $event)"
//
// It emits `open` and `select` with the row, and `update:selecting`.

// How long a press is held to start selecting
const HOLD = 500;

export default {
  props: {
    // .sync: a click ticks a row instead of opening it
    selecting: Boolean,
  },
  created() {
    // Bookkeeping the template never shows, kept out of reactivity
    this.holdTimer = null;
    // The held press has ticked its row, so the click that ends it does nothing
    this.swallowClick = false;
    this.pressType = "";
  },
  deactivated() {
    this.cancelPress();
  },
  beforeDestroy() {
    this.cancelPress();
  },
  methods: {
    // Whether a row can be ticked
    canPick() {
      return true;
    },
    // Tick or untick a row, and start selecting
    pickRow(row) {
      if (this.canPick(row)) {
        this.$emit("update:selecting", true);
        this.$emit("select", row);
      }
    },
    activateRow(row, event) {
      if (event.ctrlKey || event.metaKey || event.shiftKey) {
        this.pickRow(row);
      } else if (!this.selecting) {
        this.$emit("open", row);
      } else if (this.canPick(row)) {
        this.$emit("select", row);
      }
    },
    rowClick(row, event) {
      if (this.swallowClick) {
        this.swallowClick = false;
      } else {
        this.activateRow(row, event);
      }
    },
    rowEnter(row, event) {
      if (!event.repeat) {
        this.activateRow(row, event);
      }
    },
    // While selecting, Space ticks instead of scrolling the list
    rowSpace(row, event) {
      if (this.selecting) {
        event.preventDefault();
        if (!event.repeat) {
          this.pickRow(row);
        }
      }
    },
    rowPress(row, event) {
      this.cancelPress();
      this.swallowClick = false;
      this.pressType = event.pointerType;
      if (event.button !== 0) {
        return;
      }
      this.holdTimer = setTimeout(() => {
        this.cancelPress();
        this.swallowClick = true;
        this.pickRow(row);
      }, HOLD);
      window.addEventListener("pointerup", this.cancelPress, true);
      window.addEventListener("pointercancel", this.cancelPress, true);
      window.addEventListener("scroll", this.cancelPress, true);
    },
    cancelPress() {
      clearTimeout(this.holdTimer);
      window.removeEventListener("pointerup", this.cancelPress, true);
      window.removeEventListener("pointercancel", this.cancelPress, true);
      window.removeEventListener("scroll", this.cancelPress, true);
    },
    rowContextmenu(row, event) {
      // On a Mac, Ctrl+click is a right click, and no click follows it
      if (this.$q.platform.is.mac && event.ctrlKey) {
        event.preventDefault();
        this.cancelPress();
        this.pickRow(row);
      } else if (this.pressType === "touch" || this.pressType === "pen") {
        // A long press's menu would come on top of selecting
        event.preventDefault();
      }
    },
  },
};
