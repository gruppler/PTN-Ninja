// The routed dialogs the board stays usable beside: the theme and materials
// editors are seamless (no backdrop), so moves, the view and the game's
// hotkeys work while they are open, as they do with no dialog open.
export const SEAMLESS_DIALOGS = ["theme", "materials"];

// Whether `route` shows a dialog that takes the board's input away
export const isModalRoute = (route) =>
  !["local", "game", ...SEAMLESS_DIALOGS].includes(route.name);
