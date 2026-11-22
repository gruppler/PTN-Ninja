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
      :class="{ 'dialog-moving': isMoving }"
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
import movableDialog from "./movableDialog";
import maximizableDialog from "./maximizableDialog";

export default {
  name: "small-dialog",
  mixins: [movableDialog, maximizableDialog],
  props: {
    value: Boolean,
    goBack: Boolean,
    // How many steps of history closing goes back (go-back)
    backSteps: { type: Number, default: 1 },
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
      // listeners on the document, whose Escape is the game's
      window.addEventListener("keydown", this.escape, true);
    }
  },
  beforeDestroy() {
    window.removeEventListener("keydown", this.escape, true);
  },
  methods: {
    // Escape with focus inside it closes it, as Close does; not while a
    // menu or popup of its own is open, which Escape closes first
    escape(event) {
      const content = this.$refs.content;
      if (
        event.key !== "Escape" ||
        !content ||
        !content.contains(document.activeElement) ||
        document.querySelector(".q-menu")
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      this.$refs.dialog.hide();
    },
    moveTarget() {
      return this.$refs.content;
    },
    hide() {
      if (this.goBack) {
        this.$router.go(-this.backSteps);
      }
    },
  },
};
</script>

<style lang="scss">
.small-dialog {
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
