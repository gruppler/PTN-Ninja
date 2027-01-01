// The height of a dialog's scrolling area that shows at once: its layout
// container's height (the layout inside it is as tall as its content) less
// its header and footer. A sticky preview is judged against this,
// not the screen, since a dialog that isn't maximized is shorter than the
// screen. Needs a `previewContainer` ref inside the dialog.
export default {
  data() {
    return {
      dialogViewHeight: 0,
    };
  },
  methods: {
    measureDialogView() {
      const container = this.$refs.previewContainer;
      const layout = container && container.closest(".q-layout-container");
      if (!layout) return;
      const header = layout.querySelector(".q-header");
      const footer = layout.querySelector(".q-footer");
      this.dialogViewHeight =
        layout.clientHeight -
        (header ? header.offsetHeight : 0) -
        (footer ? footer.offsetHeight : 0);
    },
  },
  mounted() {
    this.$nextTick(() => {
      const container = this.$refs.previewContainer;
      const layout = container && container.closest(".q-layout-container");
      if (!layout) return;
      this.dialogViewObserver = new ResizeObserver(() =>
        this.measureDialogView()
      );
      this.dialogViewObserver.observe(layout);
      this.measureDialogView();
    });
  },
  beforeDestroy() {
    if (this.dialogViewObserver) this.dialogViewObserver.disconnect();
  },
};
