// A theme's values by key ("boardStyle", "colors.player1flat", …): which
// differ between two themes, and one theme's put into another. Plain
// functions, for the editors' session (store/themeEditor.js) and the theme
// editor's copy (ThemeConfig.vue).
import { cloneDeep, isEqual, isPlainObject, union } from "lodash";

const keyOf = (key) => {
  const dot = key.indexOf(".");
  return dot < 0 ? [key] : [key.slice(0, dot), key.slice(dot + 1)];
};
export const getKey = (theme, key) => {
  const [top, sub] = keyOf(key);
  if (sub === undefined) {
    return theme[top];
  }
  return theme[top] ? theme[top][sub] : undefined;
};
export const setKey = (theme, key, value) => {
  const [top, sub] = keyOf(key);
  const target = sub === undefined ? theme : (theme[top] = theme[top] || {});
  const name = sub === undefined ? top : sub;
  if (value === undefined) {
    delete target[name];
  } else {
    target[name] = cloneDeep(value);
  }
  return theme;
};
// A theme's values kept whole, not by their own keys: its 3D materials,
// one set
const WHOLE = ["materials"];

// The keys whose values differ between two themes
export const changedKeys = (a, b) => {
  const keys = [];
  union(Object.keys(a), Object.keys(b)).forEach((top) => {
    if (
      !WHOLE.includes(top) &&
      isPlainObject(a[top]) &&
      isPlainObject(b[top])
    ) {
      union(Object.keys(a[top]), Object.keys(b[top])).forEach((sub) => {
        if (!isEqual(a[top][sub], b[top][sub])) {
          keys.push(`${top}.${sub}`);
        }
      });
    } else if (!isEqual(a[top], b[top])) {
      keys.push(top);
    }
  });
  return keys;
};
export const withKeys = (theme, keys, from) =>
  keys.reduce((theme, key) => setKey(theme, key, getKey(from, key)), theme);
