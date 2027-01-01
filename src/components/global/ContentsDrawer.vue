<template>
  <!-- A large dialog's contents: docked beside the page when there's room for
  both, otherwise over the page. The ContentsButton, in the row above, shows
  and hides them either way. The dialog's `view` needs an "L", so they stay
  in place as the page scrolls. -->
  <q-drawer
    ref="drawer"
    :value="open"
    @input="onInput"
    class="contents-drawer"
    :class="{ 'contents-drawer--overlay': !docked }"
    :style="{ '--contents-drawer-top': top + 'px' }"
    side="left"
    :behavior="docked ? 'desktop' : 'mobile'"
    :width="width"
    :persistent="docked"
    no-swipe-open
    :elevated="!docked"
    :bordered="docked"
    @before-show="beforeShow"
    @show="focusCurrent"
    @hide="afterHide"
  >
    <slot />
  </q-drawer>
</template>

<script>
import { LocalStorage } from "quasar";
// The stack Quasar's dialogs and menus share, so Escape closes the drawer
// before the dialog under it. It must be the very module QDialog uses: it
// is, with quasar.conf.js's importStrategy "auto", which builds Quasar from
// quasar/src. With "all" (quasar/dist), there'd be two stacks, and Escape
// would close the drawer and the dialog together.
import EscapeKey from "quasar/src/utils/private/escape-key.js";

// An element's top in the page layout, ignoring scrolling and transforms
const layoutTop = (element) => {
  let top = 0;
  for (; element; element = element.offsetParent) {
    top += element.offsetTop;
  }
  return top;
};

export default {
  name: "contents-drawer",
  props: {
    // Whether the contents fit beside the page: then they're docked there,
    // and stay open until hidden with the button
    docked: Boolean,
    width: { type: Number, default: 300 },
    // Where it's remembered that the docked contents were hidden
    storageKey: String,
  },
  data() {
    return {
      // Whether the contents are open over the page, and how far down they
      // start, under the header
      over: false,
      top: 0,
      // Whether the contents show while docked beside the page, as last left
      dockedOpen:
        !this.storageKey || LocalStorage.getItem(this.storageKey) !== true,
    };
  },
  computed: {
    // Whether the contents are showing, docked or over the page
    open() {
      return this.docked ? this.dockedOpen : this.over;
    },
  },
  methods: {
    toggle() {
      if (this.docked) {
        // The page is about to get wider or narrower
        this.$emit("before-dock-toggle");
        this.dockedOpen = !this.dockedOpen;
        // Remembered for the next time the dialog opens
        if (this.storageKey) {
          try {
            if (this.dockedOpen) {
              LocalStorage.remove(this.storageKey);
            } else {
              LocalStorage.set(this.storageKey, true);
            }
          } catch (error) {
            // Storage full or blocked: it's remembered until the dialog closes
          }
        }
        return;
      }
      if (!this.over) {
        const layout = this.$el.closest(".q-layout-container");
        const header = layout && layout.querySelector(".q-header");
        this.top = header ? header.offsetHeight : 0;
      }
      this.over = !this.over;
    },
    // Close the contents over the page; docked, they stay as they are
    close() {
      this.over = false;
    },
    // The drawer's own scroll area
    scroller() {
      return this.$refs.drawer
        ? this.$refs.drawer.$el.querySelector(".q-drawer__content")
        : null;
    },
    // Scroll the contents so their current entry is in view, without
    // scrolling the page: centered, or only if it's out of view
    showCurrent(center = true) {
      const list = this.scroller();
      const entry = list && list.querySelector("[aria-current]");
      if (!entry || list.scrollHeight <= list.clientHeight) {
        return;
      }
      const top = layoutTop(entry) - layoutTop(list);
      const bottom = top + entry.offsetHeight;
      if (
        center ||
        top < list.scrollTop ||
        bottom > list.scrollTop + list.clientHeight
      ) {
        list.scrollTop = top - (list.clientHeight - entry.offsetHeight) / 2;
      }
    },
    onInput(open) {
      if (!this.docked) {
        this.over = open;
      }
    },
    // Opening: scrolled to the current entry before it slides in, and, over
    // the page, Escape closes it rather than the dialog
    beforeShow() {
      this.showCurrent();
      if (!this.docked) {
        EscapeKey.pop(this);
        EscapeKey.register(this, () => {
          this.over = false;
        });
      }
    },
    // Opened over the page, focus moves to its current entry
    focusCurrent() {
      // Docked, or closed again before it finished opening
      if (this.docked || !this.over) {
        return;
      }
      const scroller = this.scroller();
      const entry =
        scroller &&
        (scroller.querySelector("[aria-current]") ||
          scroller.querySelector(".q-item"));
      if (entry) {
        entry.focus({ preventScroll: true });
      }
    },
    // Closed, focus goes back to the button, if nothing else took it
    afterHide() {
      EscapeKey.pop(this);
      const scroller = this.scroller();
      if (
        !document.activeElement ||
        document.activeElement === document.body ||
        (scroller && scroller.contains(document.activeElement))
      ) {
        this.$emit("restore-focus");
      }
    },
  },
  watch: {
    open: {
      handler(open) {
        this.$emit("input", open);
      },
      immediate: true,
    },
    // Docked, it's open until hidden with the button, and Escape is the
    // dialog's again; undocked, it closes
    docked(docked) {
      this.over = false;
      if (docked) {
        EscapeKey.pop(this);
      }
    },
  },
  // Removed while open, it goes without a hide event
  beforeDestroy() {
    EscapeKey.pop(this);
    this.$emit("input", false);
  },
};
</script>

<style lang="scss">
// Under the header, over the page
.contents-drawer--overlay .q-drawer,
.contents-drawer--overlay .q-drawer__backdrop {
  top: var(--contents-drawer-top, 0) !important;
}

// On the dialog's own `ui` colour, all the way down, not just behind its
// entries: the app's drawers use `panel`, which themes make see-through
.contents-drawer .q-drawer {
  background: var(--q-color-ui);
  // The mixin's file is only imported into styles that mention a $variable
  @include surface-tint(isDark);
  color: var(--q-color-textDark);
  body.isDark & {
    color: var(--q-color-textLight);
  }

  .q-list {
    background: transparent;
  }

  .q-item {
    min-height: 32px;
    // The current entry: tinted, with a bar in the primary colour, in the
    // drawer's own text colour, which reads on it in every theme
    &.q-item--active {
      color: inherit;
      background-color: var(--tint);
      box-shadow: inset 3px 0 0 var(--q-color-primary);
    }
  }
}
</style>
