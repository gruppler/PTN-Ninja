import ShortKey from "vue-shortkey";

export default ({ Vue }) => {
  Vue.use(ShortKey, {
    // Keys go to these while they have focus: a settings row of buttons
    // takes the arrow keys, Space and Enter, and a slider in a dialog (the
    // theme editor, beside which the game's hotkeys stay on) the arrow
    // keys. Not the scrub bar or another slider outside a dialog: Quasar
    // never blurs a slider after a click or a drag, and the game's hotkeys
    // would be lost until the user clicked elsewhere.
    prevent: [
      "input",
      "textarea",
      ".q-select *",
      ".q-dialog .q-slider *",
      ".setting-buttons *",
      ".q-dialog-plugin *",
      // Enter or Space on a control in a seamless dialog (SmallDialog)
      "[data-own-keys]",
    ],
  });
};
