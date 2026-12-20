// The rules for a custom theme's name and id, and saving one: the theme
// editor's (ThemeConfig) and the materials editor's (MaterialsConfig)
import { cloneDeep, kebabCase } from "lodash";
import { MAX_THEME_NAME_LENGTH } from "../themes";

export const themeID = (name) => kebabCase(name || "");

export function isValidThemeName(name) {
  name = name || "";
  return name.length > 0 && name.length <= MAX_THEME_NAME_LENGTH;
}

// A name the theme may be saved under: its own id when it is saved or
// custom, else an id no theme in `themes` has
export function isUniqueThemeName(name, theme, themes, isSaved) {
  const id = themeID(name);
  return (
    (id === theme.id && (isSaved || !theme.isBuiltIn)) ||
    !themes.find((other) => other.id === id)
  );
}

// `themes` with `theme` (isBuiltIn removed, id from its name) first, any
// theme with that id dropped
export function withSavedTheme(themes, theme) {
  theme = cloneDeep(theme);
  delete theme.isBuiltIn;
  theme.id = themeID(theme.name);
  return [theme, ...cloneDeep(themes).filter((other) => other.id !== theme.id)];
}
