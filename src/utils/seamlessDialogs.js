// The routed dialogs the board stays usable beside: the theme and materials
// editors are seamless (no backdrop), so moves, the view and the game's
// hotkeys work while they are open, as they do with no dialog open.
export const SEAMLESS_DIALOGS = [
  "theme",
  "materials",
  // both at once (src/dialogs/Editors.vue)
  "theme-materials",
  "materials-theme",
];

// Whether `route` shows a dialog that takes the board's input away
export const isModalRoute = (route) =>
  !["localGame", "publicGame", "privateGame", ...SEAMLESS_DIALOGS].includes(
    route.name
  );
