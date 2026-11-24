// Piece Borders (ui.board3DPieceBorders) was a 3D setting of its own: how
// every 3D piece showed the theme's piece border, "ring", "edge" or "none".
// Before that it was a switch, and a stored true or false is "ring" or
// "none". A piece's border is now its material's (utils/materials.js
// BORDERS); what is left here carries an old stored choice into the
// materials (ui state.js, settings/backup.js). It was never in a release an
// embed could set it from, so an embed's URL or host that names it is
// ignored, as any unknown option is.
import { cloneDeep, isPlainObject } from "lodash";
import { BORDERS, DEFAULT_BORDER, emptyMaterialSet } from "./materials";

// The choice a stored value means, "ring" if it means none
export const pieceBordersOf = (value) => {
  if (value === true) return "ring";
  if (value === false) return "none";
  return BORDERS.includes(value) ? value : DEFAULT_BORDER;
};

// `materials` (a stored material set, or none) with a stored Piece Borders
// carried in: a choice other than Ring becomes Everything's border, unless
// Everything has one already. Null when it changes nothing.
export function migratePieceBorders(stored, materials) {
  const border = pieceBordersOf(stored);
  if (border === DEFAULT_BORDER) {
    return null;
  }
  const set = isPlainObject(materials)
    ? cloneDeep(materials)
    : emptyMaterialSet();
  const all = isPlainObject(set.all) ? set.all : {};
  if (BORDERS.includes(all.border)) {
    return null;
  }
  set.all = { ...all, border };
  return set;
}
