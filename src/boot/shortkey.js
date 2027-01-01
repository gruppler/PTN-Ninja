import ShortKey from "vue-shortkey";

// Marks an element whose keys aren't the hotkeys' while it has focus
const OWN_KEYS = "data-own-keys";

// Escape with a menu open is the menu's. vue-shortkey would take it for the
// game and stop it at the document, before Quasar, which closes the menu as the
// key comes up, having seen it go down. Seen here first, on the window, each of
// the two is kept from vue-shortkey by marking what has focus as it passes
const leaveToMenu = ({ key }) => {
  const focused = document.activeElement || document.body;
  if (
    key === "Escape" &&
    document.querySelector(".q-menu") &&
    !focused.hasAttribute(OWN_KEYS)
  ) {
    focused.setAttribute(OWN_KEYS, "");
    setTimeout(() => focused.removeAttribute(OWN_KEYS));
  }
};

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
      `[${OWN_KEYS}]`,
    ],
  });
  window.addEventListener("keydown", leaveToMenu, true);
  window.addEventListener("keyup", leaveToMenu, true);
};
