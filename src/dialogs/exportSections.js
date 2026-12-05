/**
 * The open state of an image, GIF or embed dialog's groups: its own and the
 * registry's sections, each "<category>/<section>". A dialog's are kept apart
 * from the others' in ui.exportDialogSections, under `dialog`. A group not
 * listed there is as "*" says, which Expand All and Collapse All set, and
 * closed without it.
 */
export const exportSections = (dialog) => ({
  computed: {
    sectionsOpen() {
      return this.$store.state.ui.exportDialogSections[dialog] || {};
    },
  },
  methods: {
    isSectionOpen(key) {
      const open = this.sectionsOpen;
      return (key in open ? open[key] : open["*"]) === true;
    },
    setSectionOpen(key, open) {
      this.saveSectionsOpen({ ...this.sectionsOpen, [key]: open });
    },
    // Every group, the ones opened or closed one at a time included
    setAllSectionsOpen(open) {
      this.saveSectionsOpen({ "*": open });
    },
    saveSectionsOpen(sections) {
      this.$store.dispatch("ui/SET_UI", [
        "exportDialogSections",
        { ...this.$store.state.ui.exportDialogSections, [dialog]: sections },
      ]);
    },
  },
});
