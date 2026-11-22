<template>
  <q-dialog
    ref="dialog"
    :content-class="['small-dialog', 'non-selectable', $attrs['content-class']]"
    :value="model"
    :maximized="maximized"
    :seamless="seamless"
    @before-show="resetMove"
    @hide="hide"
    v-on="$listeners"
    v-bind="$attrs"
  >
    <div
      ref="content"
      class="dialog-content column no-wrap bg-ui"
      :class="{ 'dialog-moving': isMoving, 'dialog-gliding': isGliding }"
      :style="moveStyle"
    >
      <header
        class="bg-accent"
        :class="{ 'dialog-handle': isMovable }"
        @pointerdown="moveHandle"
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
import movableDialog, { INTERACTIVE } from "./movableDialog";
import maximizableDialog from "./maximizableDialog";

// Marks the control whose Enter or Space is its own (src/boot/shortkey.js)
const OWN_KEYS = "data-own-keys";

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
  },
  computed: {
    model() {
      return this.value;
    },
    autoMaximized() {
      return (
        !this.noMaximize &&
        (this.$q.screen.width < this.$q.screen.height
          ? this.$q.screen.height <= this.$q.screen.sizes.sm
          : this.$q.screen.width <= this.$q.screen.sizes.xs)
      );
    },
  },
  mounted() {
    if (this.seamless) {
      // On the window, in its capture phase: before vue-shortkey's
      // listeners on the document, whose Escape, Enter and Space are the
      // game's
      window.addEventListener("keydown", this.keydown, true);
      window.addEventListener("keyup", this.keyup, true);
    }
  },
  beforeDestroy() {
    window.removeEventListener("keydown", this.keydown, true);
    window.removeEventListener("keyup", this.keyup, true);
  },
  methods: {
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
      if (event.key === "Escape" && focused && focused.closest(".q-menu")) {
        // Escape in a menu (one of its own, portalled out of it: a colour
        // picker, a select) closes the menu, and is not the game's too
        focused.setAttribute(OWN_KEYS, "");
        return;
      }
      if (!this.hasFocus()) {
        return;
      }
      if (event.key === "Escape") {
        // Escape closes it, as Close does; not while a menu or popup of
        // its own is open, which Escape closes first
        if (!document.querySelector(".q-menu")) {
          event.preventDefault();
          event.stopPropagation();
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
      if (["Enter", " ", "Escape"].includes(event.key)) {
        const marked = document.querySelectorAll(`[${OWN_KEYS}]`);
        // (after vue-shortkey's own keyup listener has let it pass)
        setTimeout(() =>
          marked.forEach((element) => element.removeAttribute(OWN_KEYS))
        );
      }
    },
    moveTarget() {
      return this.$refs.content;
    },
    hide() {
      if (this.goBack) {
        this.$router.go(-1);
      }
    },
  },
};
</script>

<style lang="scss">
.small-dialog {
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
  footer {
    bottom: -0.5px;
    box-shadow: $shadow-up-3;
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
