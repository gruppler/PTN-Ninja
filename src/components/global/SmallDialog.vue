<template>
  <q-dialog
    ref="dialog"
    :content-class="['small-dialog', 'non-selectable', $attrs['content-class']]"
    :value="model"
    :maximized="maximized"
    :seamless="seamless"
    :content-style="stackStyle"
    @before-show="resetMove"
    @hide="hide"
    v-on="$listeners"
    v-bind="$attrs"
  >
    <div
      ref="content"
      class="dialog-content column no-wrap bg-ui"
      :class="{
        'dialog-moving': isMoving,
        'dialog-gliding': isGliding,
      }"
      :style="contentStyle"
      :data-sheet-sized="sheetSized ? '' : null"
      @pointerdown.capture="raise"
    >
      <header
        class="bg-accent"
        :class="{
          'dialog-handle': isMovable && !isSheet,
          'dialog-sheet-handle': isSheet,
        }"
        @pointerdown="pointerDown"
      >
        <slot name="header" />
      </header>

      <slot />

      <footer class="bg-accent">
        <slot name="footer" />
      </footer>
    </div>
  </q-dialog>
</template>

<script>
import Vue from "vue";
import movableDialog, { INTERACTIVE } from "./movableDialog";
import maximizableDialog from "./maximizableDialog";
import resting from "../../utils/restingHeight";

// Marks the control whose Enter or Space is its own (src/boot/shortkey.js)
const OWN_KEYS = "data-own-keys";
// Keys a menu of its own (a colour picker, a select), open, takes from the
// game: its sliders, its lightness and chroma square, its options
const MENU_KEYS = [
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Enter",
  " ",
  "Escape",
];

// How a sheet at the foot of the screen eases to its new height, maximized
// or restored ($generic-hover-transition)
const SHEET_MS = 300;
const SHEET_EASE = `${SHEET_MS}ms cubic-bezier(0.25, 0.8, 0.5, 1)`;
// Pointer travel before a press on a sheet's header becomes a drag, so a
// tap on one of its buttons still taps
const SHEET_THRESHOLD = 6;
// Let go this near the top (a share of the screen's height), maximized
const SHEET_SNAP = 0.1;
// The height a sheet's header was dragged to, the same for every sheet
// (one editor or the other in its place) while one is open; null, its own
const sheet = Vue.observable({ height: null });
// (open dialogs that are sheets on a phone, whichever they are now)
const sheets = new Set();
let sheetReset = null;

// Seamless dialogs open at once (the theme and materials editors), the one
// raised last last: pressed, maximized, or opened last. One not maximized
// is drawn above one maximized, so a stray press never buries a card under
// a dialog the height of the window; but the other editor's header button
// raises it in front of all (raise(true)), maximized or not. Below
// Quasar's own layer ($z-fullscreen) but for the one in front, so menus and
// other dialogs stay above them.
const Z_FRONT = 6000;
// `top`: one raised in front of all (raise(true): the other editor's
// header button), maximized or not, till another is raised
const stack = Vue.observable({ order: [], top: null });

export default {
  name: "small-dialog",
  mixins: [movableDialog, maximizableDialog],
  props: {
    value: Boolean,
    goBack: Boolean,
    noMaximize: Boolean,
    // No backdrop: what's around it works as if no dialog were open, and
    // Escape closes it only from inside it (Quasar's own Escape is for
    // modal dialogs)
    seamless: Boolean,
    // Maximized or restored, it eases from the one size to the other
    easeMaximized: Boolean,
    // Something of its own over it (a drawer) closes on Escape first: the
    // dialog leaves the key to it, and the game doesn't get it
    holdEscape: Boolean,
    // Called in place of closing it on Escape, so it can ask first (the
    // editors' unsaved changes to the theme)
    requestClose: Function,
    // A fixed width for its content (the sign-in dialog)
    width: String,
  },
  data() {
    return {
      // The size a sheet is held at, or eased to (the maximized watcher)
      sheetHold: null,
      sheetDragging: false,
    };
  },
  computed: {
    model() {
      return this.value;
    },
    // A sheet on a phone, now or when it is turned (only the editors
    // choose a position)
    sheetCapable() {
      return "position" in this.$attrs;
    },
    stackStyle() {
      if (!this.seamless || stack.order.length < 2) {
        return null;
      }
      const ranked = [...stack.order].sort(
        (a, b) =>
          Number(a === stack.top) - Number(b === stack.top) ||
          Number(!a.maximized) - Number(!b.maximized) ||
          stack.order.indexOf(a) - stack.order.indexOf(b)
      );
      return { zIndex: Z_FRONT - (ranked.length - 1 - ranked.indexOf(this)) };
    },
    // At the foot of the screen (position "bottom"): its header drags its
    // height
    isSheet() {
      return this.$attrs.position === "bottom";
    },
    // A sheet at the height its header was dragged to
    sheetSized() {
      return this.isSheet && !this.maximized && sheet.height !== null;
    },
    // The dragged height, drawn no taller than the window (a turn, a
    // keyboard: the header always on screen); kept as dragged for when the
    // window is tall again
    sheetHeight() {
      return Math.min(sheet.height, this.$q.screen.height);
    },
    contentStyle() {
      if (this.sheetHold) {
        // (held, or easing, between maximized and not)
        return {
          ...this.moveStyle,
          width: this.sheetHold.width + "px",
          height: this.sheetHold.height + "px",
          maxWidth: "none",
          maxHeight: "none",
        };
      }
      return this.sheetSized
        ? {
            ...this.moveStyle,
            height: this.sheetHeight + "px",
            maxHeight: "none",
          }
        : this.width
        ? { width: this.width, ...this.moveStyle }
        : this.moveStyle;
    },
    // By the screen's height with no keyboard up: a dialog must not jump
    // to fill the screen as its text field takes focus
    autoMaximized() {
      return (
        !this.noMaximize &&
        (this.$q.screen.width < resting.height
          ? resting.height <= this.$q.screen.sizes.sm
          : this.$q.screen.width <= this.$q.screen.sizes.xs)
      );
    },
  },
  watch: {
    // Seamless and moved (beside another dialog, or by the user): it opens
    // and closes (Quasar's scale) about its own middle, not the window's,
    // so it never sweeps across what is beside it. (A modal dialog keeps
    // Quasar's own.)
    moveOffset({ x, y }) {
      if (!this.seamless) {
        return;
      }
      const card = this.$refs.content;
      const inner = card && card.parentElement;
      if (inner) {
        // (from where it rests unmoved)
        const homeX =
          card.offsetLeft + card.offsetWidth / 2 - inner.clientWidth / 2;
        const homeY =
          card.offsetTop + card.offsetHeight / 2 - inner.clientHeight / 2;
        inner.style.transformOrigin =
          x || y ? `calc(50% + ${homeX + x}px) calc(50% + ${homeY + y}px)` : "";
      }
    },
    // A sheet at the foot of the screen (position "bottom"), or a dialog
    // that asks to (easeMaximized), maximized or restored, eases from
    // the one size (and place) to the other, its header with it.
    // Held at its size till Quasar's dialog (drawn on its own) has taken
    // the new one, then eased there (`sheetHold`).
    maximized(maximized) {
      // For a dialog laid out by it (the theme editor's contents)
      this.$emit("maximized", maximized);
      if (maximized) {
        this.raise();
      }
      const content = this.$refs.content;
      if (
        !(this.isSheet || this.easeMaximized) ||
        !content ||
        this.sheetDragging
      ) {
        return;
      }
      const style = content.style;
      const inner = content.parentElement;
      const size = () => ({
        width: content.offsetWidth,
        height: content.offsetHeight,
      });
      clearTimeout(this.sheetTimer);
      clearTimeout(this.glideTimer);
      cancelAnimationFrame(this.sheetFrame);
      style.transition = "none";
      style.translate = "";
      const from = content.getBoundingClientRect();
      this.sheetHold = size();
      // (where it was moved to, or from, glides too: dialog-gliding)
      this.isGliding = this.easeMaximized;
      let frames = 0;
      const ease = () => {
        const taken =
          inner.classList.contains("q-dialog__inner--maximized") === maximized;
        if (!taken && frames++ < 10) {
          this.sheetFrame = requestAnimationFrame(ease);
          return;
        }
        // (where it is now drawn, at its old size, put back where it was:
        // Quasar's padding on a dialog not maximized may have moved it)
        const now = content.getBoundingClientRect();
        style.translate = `${from.left - now.left}px ${from.top - now.top}px`;
        // (its new size, measured unheld, then eased to from where it is)
        const keys = ["width", "height", "maxWidth", "maxHeight"];
        const held = keys.map((key) => style[key]);
        style.width = style.maxWidth = "";
        style.height = this.sheetSized ? this.sheetHeight + "px" : "";
        style.maxHeight = this.sheetSized ? "none" : "";
        const to = size();
        keys.forEach((key, i) => (style[key] = held[i]));
        content.getBoundingClientRect();
        style.transition = ["width", "height", "transform", "translate"]
          .map((property) => `${property} ${SHEET_EASE}`)
          .join(", ");
        style.translate = "0px 0px";
        this.sheetHold = to;
        this.sheetTimer = setTimeout(() => {
          style.transition = "";
          style.translate = "";
          this.sheetHold = null;
          this.isGliding = false;
        }, SHEET_MS + 50);
      };
      this.$nextTick(ease);
    },
  },
  mounted() {
    // As it opens (the maximized watcher tells of changes)
    this.$emit("maximized", this.maximized);
    if (this.seamless) {
      this.raise();
    }
    if (this.sheetCapable) {
      sheets.add(this);
      clearTimeout(sheetReset);
    }
    if (this.seamless) {
      // On the window, in its capture phase: before vue-shortkey's
      // listeners on the document, whose Escape, Enter and Space are the
      // game's
      window.addEventListener("keydown", this.keydown, true);
      window.addEventListener("keyup", this.keyup, true);
    }
  },
  beforeDestroy() {
    stack.order = stack.order.filter((dialog) => dialog !== this);
    if (stack.top === this) {
      stack.top = null;
    }
    if (sheets.delete(this)) {
      // (the dragged height forgotten once no editor is open, after one
      // put in another's place has had its turn, in the same change)
      clearTimeout(sheetReset);
      sheetReset = setTimeout(() => {
        if (!sheets.size) {
          sheet.height = null;
        }
      });
    }
    if (this.endSheetDrag) {
      this.endSheetDrag();
    }
    clearTimeout(this.sheetTimer);
    cancelAnimationFrame(this.sheetFrame);
    window.removeEventListener("keydown", this.keydown, true);
    window.removeEventListener("keyup", this.keyup, true);
  },
  methods: {
    // Its own menus (colour pickers, selects) open now, not on their way
    // out: the elements Quasar draws them in, outside the dialog. Any other
    // menu (the game's) is not its own.
    openMenus() {
      const menus = [];
      const walk = (vm) =>
        vm.$children.forEach((child) => {
          if (child.$options.name === "QMenu" && child.showing === true) {
            const element = child.__portal && child.__portal.$el;
            if (element && element.nodeType === Node.ELEMENT_NODE) {
              menus.push(element);
            }
          }
          walk(child);
        });
      walk(this);
      return menus;
    },
    // Focus inside it: on the dialog (as it opens) or one of its controls
    hasFocus() {
      const content = this.$refs.content;
      const focused = document.activeElement;
      return Boolean(
        content && focused && content.parentElement.contains(focused)
      );
    },
    keydown(event) {
      const focused = document.activeElement;
      const menus = MENU_KEYS.includes(event.key) ? this.openMenus() : [];
      if (menus.length) {
        if (focused && menus.some((menu) => menu.contains(focused))) {
          // In a menu of its own (portalled out of it: a colour picker's
          // sliders and square, a select's options), these keys are the
          // menu's, Escape closing it, and never the game's
          focused.setAttribute(OWN_KEYS, "");
          return;
        }
        if (event.key === "Escape") {
          // A menu of its own open, focus not yet moved into it (on the
          // control that opened it, or the page): Escape closes the menu,
          // and is not the game's too
          (focused || document.body).setAttribute(OWN_KEYS, "");
          return;
        }
      }
      if (!this.hasFocus()) {
        return;
      }
      if (event.key === "Escape" && this.holdEscape) {
        focused.setAttribute(OWN_KEYS, "");
        return;
      }
      if (event.key === "Escape") {
        // Escape closes it, as Close does (an open menu of its own has
        // had it above)
        event.preventDefault();
        event.stopPropagation();
        if (this.requestClose) {
          this.requestClose();
        } else {
          this.$refs.dialog.hide();
        }
      } else if (
        (event.key === "Enter" || event.key === " ") &&
        this.$refs.content.contains(document.activeElement) &&
        document.activeElement.matches(INTERACTIVE)
      ) {
        // Enter and Space work the control that has focus, as with no
        // game behind: vue-shortkey leaves keys alone while the focused
        // element is marked (src/boot/shortkey.js), till the key is up.
        // On no control (a page of its own, focused to keep focus in it),
        // they are the game's.
        document.activeElement.setAttribute(OWN_KEYS, "");
      }
    },
    keyup(event) {
      if (MENU_KEYS.includes(event.key)) {
        const marked = document.querySelectorAll(`[${OWN_KEYS}]`);
        // (after vue-shortkey's own keyup listener has let it pass)
        setTimeout(() =>
          marked.forEach((element) => element.removeAttribute(OWN_KEYS))
        );
      }
    },
    // In front of the other seamless dialogs (stackStyle): `top`, in
    // front of all, even one not maximized while this one is (the other
    // editor's header button); else as it ranks (a press, maximized, or
    // opened), one raised before on top of all then no longer so
    raise(top) {
      if (!this.seamless) {
        return;
      }
      if (top === true) {
        stack.top = this;
      } else if (stack.top !== this) {
        stack.top = null;
      }
      if (stack.order[stack.order.length - 1] !== this) {
        stack.order = [
          ...stack.order.filter((dialog) => dialog !== this),
          this,
        ];
      }
    },
    pointerDown(event) {
      if (this.isSheet) {
        this.sheetHandle(event);
      } else {
        this.moveHandle(event);
      }
    },
    // A sheet's header dragged up or down, by mouse or finger: its height
    // follows the pointer, from the header alone to the whole screen. Let
    // go near the top, it is maximized (and its Maximize button then goes
    // back to the height it had); else it keeps the height let go at.
    sheetHandle(event) {
      if (
        // (one pointer at a time: another while it is down is ignored)
        this.endSheetDrag ||
        (event.pointerType === "mouse" && event.button !== 0) ||
        (event.target.closest && event.target.closest(INTERACTIVE))
      ) {
        return;
      }
      const content = this.$refs.content;
      if (!content) {
        return;
      }
      const handle = event.currentTarget;
      const startY = event.clientY;
      const start = content.offsetHeight;
      const before = sheet.height;
      const wasMaximized = this.maximized;
      let dragging = false;
      const move = (moveEvent) => {
        if (moveEvent.pointerId !== event.pointerId) {
          return;
        }
        const dy = moveEvent.clientY - startY;
        if (!dragging) {
          if (Math.abs(dy) < SHEET_THRESHOLD) {
            return;
          }
          dragging = true;
          this.sheetDragging = true;
          handle.setPointerCapture(event.pointerId);
          // (any easing ended where it is; out of maximized, held at the
          // screen's height)
          clearTimeout(this.sheetTimer);
          cancelAnimationFrame(this.sheetFrame);
          content.style.transition = "";
          this.sheetHold = null;
          sheet.height = start;
          if (wasMaximized) {
            this.toggleMaximized();
          }
        }
        moveEvent.preventDefault();
        const height = Math.max(
          handle.offsetHeight,
          Math.min(this.$q.screen.height, start - dy)
        );
        sheet.height = height;
      };
      const end = (endEvent) => {
        if (endEvent && endEvent.pointerId !== event.pointerId) {
          return;
        }
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", end);
        this.endSheetDrag = null;
        if (!dragging) {
          return;
        }
        if (handle.hasPointerCapture(event.pointerId)) {
          handle.releasePointerCapture(event.pointerId);
        }
        // (the click that ends the drag swallowed, wherever it lands)
        const swallow = (clickEvent) => {
          clickEvent.stopPropagation();
          clickEvent.preventDefault();
        };
        window.addEventListener("click", swallow, {
          capture: true,
          once: true,
        });
        setTimeout(() => window.removeEventListener("click", swallow, true), 0);
        const height = content.offsetHeight;
        this.sheetDragging = false;
        if (height >= this.$q.screen.height * (1 - SHEET_SNAP)) {
          // Maximized, eased there from here (the maximized watcher); its
          // Maximize then goes back to the height before this drag
          this.toggleMaximized();
          sheet.height = wasMaximized ? before : start;
        }
      };
      this.endSheetDrag = end;
      window.addEventListener("pointermove", move, { passive: false });
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", end);
    },
    moveTarget() {
      return this.$refs.content;
    },
    hide() {
      if (this.goBack) {
        this.$router.back();
      }
    },
  },
};
</script>

<style lang="scss">
.small-dialog {
  // A sheet at the foot of the screen, maximized: the whole screen, still
  // from its foot, as it eases between the two (the maximized watcher)
  .q-dialog__inner--maximized.q-dialog__inner--bottom {
    top: 0;
    align-items: flex-end;
  }
  // Moved beside another dialog (movableDialog's moveTo)
  .dialog-content.dialog-gliding {
    transition: transform 300ms cubic-bezier(0.25, 0.8, 0.5, 1);
  }
  header,
  footer {
    position: sticky;
    z-index: 1;
  }
  header {
    top: 0;
    box-shadow: $shadow-3;
  }
  // A sheet's header drags its height: no scrolling, no pull to refresh,
  // and over the footer when the sheet is as short as its header
  header.dialog-sheet-handle {
    touch-action: none;
    z-index: 2;
    cursor: ns-resize;
    .q-btn,
    .q-field,
    input {
      cursor: pointer;
    }
  }
  footer {
    bottom: -0.5px;
    box-shadow: $shadow-up-3;
  }
  // Filling the screen, the footer is at its bottom however short the content
  .q-dialog__inner--maximized footer {
    margin-top: auto;
  }
  .dialog-content,
  footer {
    color: $dark;
    background-color: #fff;
    body.body--dark & {
      color: #fff;
      background-color: $dark;
    }
  }
}
</style>
