/**
 * For a layout with drawers whose refs are `leftDrawer` and `rightDrawer`
 * (Main.vue, Embed.vue). While Quasar keeps the page from scrolling (the
 * Loading overlay, a dialog), its drawers ignore a change of the window's
 * width: a window narrowed then (a game loading as the window is resized)
 * left a drawer docked beside a page too narrow for it, until the next
 * resize. Once the page may scroll again, each drawer goes to the width as
 * it is.
 */

const PREVENT_SCROLL = "q-body--prevent-scroll";

export default {
  methods: {
    drawersToWidth() {
      const prevented = document.body.classList.contains(PREVENT_SCROLL);
      if (this.scrollPrevented && !prevented) {
        [this.$refs.leftDrawer, this.$refs.rightDrawer].forEach((drawer) => {
          if (drawer && typeof drawer.__updateBelowBreakpoint === "function") {
            drawer.__updateBelowBreakpoint();
          }
        });
      }
      this.scrollPrevented = prevented;
    },
  },
  mounted() {
    // (already prevented as the layout mounts: a Loading or a dialog up)
    this.scrollPrevented = document.body.classList.contains(PREVENT_SCROLL);
    this.scrollObserver = new MutationObserver(this.drawersToWidth);
    this.scrollObserver.observe(document.body, {
      attributes: true,
      attributeFilter: ["class"],
    });
  },
  beforeDestroy() {
    this.scrollObserver.disconnect();
  },
};
