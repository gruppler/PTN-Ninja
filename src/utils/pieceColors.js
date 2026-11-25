// The piece colours a theme may leave out, and the colour each follows
// while it does: a player's Wall (player{n}wall) follows their Capstone
// colour (player{n}special), their Capstone Border (player{n}capborder)
// their Border. A theme that has neither draws as it did before they
// existed. The fallback is applied where a theme is read, never stored.
export const COLOR_FALLBACKS = {
  player1wall: "player1special",
  player1capborder: "player1border",
  player2wall: "player2special",
  player2capborder: "player2border",
};

// Whether `colors` has a colour of its own for `key` (any colour a theme
// may hold: a value that isn't one is repaired where it is drawn, as the
// other colours are)
export const hasOwnColor = (colors, key) =>
  Boolean(colors) && typeof colors[key] === "string" && colors[key] !== "";

// Whether `key` is a colour that follows another while it has none of its
// own
export const followsFallback = (colors, key) =>
  key in COLOR_FALLBACKS && !hasOwnColor(colors, key);

// The colour that paints `key`: its own, or the one it follows
export const pieceColor = (colors, key) => {
  colors = colors || {};
  return followsFallback(colors, key)
    ? colors[COLOR_FALLBACKS[key]]
    : colors[key];
};

// A copy of `colors` with each colour that follows another filled in with
// that one's
export const withPieceColors = (colors) => {
  const out = { ...(colors || {}) };
  Object.entries(COLOR_FALLBACKS).forEach(([key, source]) => {
    if (!hasOwnColor(out, key) && source in out) {
      out[key] = out[source];
    }
  });
  return out;
};
