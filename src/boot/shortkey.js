import ShortKey from "vue-shortkey";

export default ({ Vue }) => {
  Vue.use(ShortKey, {
    // Keys go to these while they have focus: a settings row of buttons
    // and the materials editor's texture tiles take the arrow keys, Space
    // and Enter, and a slider in a dialog (Settings, and the theme and
    // materials editors, beside which the game's hotkeys stay on) the
    // arrow keys. Not the scrub bar or another slider outside a dialog:
    // Quasar never blurs a slider after a click or a drag, and the game's
    // hotkeys would be lost until the user clicked elsewhere.
    prevent: [
      "input",
      "textarea",
      // The PTN editor, which is neither
      ".ptn-editor *",
      ".q-select *",
      ".q-dialog .q-slider *",
      ".setting-buttons *",
      ".material-textures *",
      ".q-dialog-plugin *",
      // Enter or Space on a control in a seamless dialog (SmallDialog)
      "[data-own-keys]",
    ],
  });
};
