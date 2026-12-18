// The annotation toolbar's recent colors as stored (ui.recentAnnotationColors,
// utils/annotations.js), with nothing else imported, so that the settings'
// store and backups (which load outside the app, in tests) can read them in

export const RECENT_ANNOTATION_COLORS = 6;

// The stored list with `seeds` (colors, or anything else, which is left out)
// in front of it, each once
export function seedRecentAnnotationColors(stored, seeds) {
  const seen = {};
  return seeds
    .concat(Array.isArray(stored) ? stored : [])
    .filter((color) => {
      if (typeof color !== "string" || !color) {
        return false;
      }
      const key = color.toLowerCase();
      if (seen[key]) {
        return false;
      }
      seen[key] = true;
      return true;
    })
    .slice(0, RECENT_ANNOTATION_COLORS);
}
