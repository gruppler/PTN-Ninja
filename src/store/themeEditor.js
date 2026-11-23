// The theme as the theme and materials editors edit it, one copy for both:
// the working theme is ui.theme itself (what the board draws); this holds
// which editors are open, in the order they opened, the theme closing the
// last one puts back, and what each editor changed since it opened.
//
// The rules:
// - A built-in theme's changes are a preview until saved as a theme of your
//   own (the theme editor's Save, the materials editor's name bar).
// - The materials editor keeps its own changes to a custom theme at once,
//   and only its own; the theme editor's wait for its Save, as with the
//   theme editor alone.
// - The materials editor's edits to the theme's own materials ("This
//   Theme's") are the theme editor's while it is open: its Save keeps them,
//   its Cancel takes them back (MaterialsConfig.vue showTheme).
// - The theme editor's Cancel (any close but Save) takes back its own
//   changes at once, whether or not the materials editor is open: each key
//   it changed goes back to what it was when it opened, or to what the
//   materials editor has since made it.
// - The last editor closed puts back what was not kept, as it starts to
//   close.
// - A slider dragged: each step drawn, kept as the drag ends (or the
//   editor closes), not on every step.
import { cloneDeep, isEqual, isPlainObject, union } from "lodash";
import { withSavedTheme } from "../utils/themeNames";

// A theme's values by key: "boardStyle", "colors.player1flat", …
const keyOf = (key) => {
  const dot = key.indexOf(".");
  return dot < 0 ? [key] : [key.slice(0, dot), key.slice(dot + 1)];
};
const getKey = (theme, key) => {
  const [top, sub] = keyOf(key);
  if (sub === undefined) {
    return theme[top];
  }
  return theme[top] ? theme[top][sub] : undefined;
};
const setKey = (theme, key, value) => {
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
// The stored theme an editor's change to `theme` is kept in at once: the
// materials editor's, on a theme of your own chosen as the editors opened
const storedFor = (state, rootState, editor, theme) =>
  editor === "materials" &&
  !theme.isBuiltIn &&
  state.initialTheme &&
  theme.id === state.initialTheme.id &&
  rootState.ui.themes.find((other) => other.id === theme.id);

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

// What an editor changed since it opened: `snapshot`, the theme as it
// opened (or as last saved); `touched`, the keys it changed since; and
// `others`, the keys the other editor changed since, as it left them.
// `keep`: it is closing in the other's place, or hidden, and takes nothing
// back; `hidden`: unmounted by a narrow screen while the address still
// names it, so still open (the other is not the last); `done`: it has
// taken back what it takes back.
const session = (theme) => ({
  snapshot: cloneDeep(theme),
  touched: {},
  others: {},
  keep: false,
  hidden: false,
  done: false,
});

export default {
  namespaced: true,
  state: () => ({
    editors: [],
    initialTheme: null,
    sessions: {},
    // The set the materials editor edits while it is open, "mine" or
    // "theme", and the board shows; null with it closed
    materialsTarget: null,
    // The set it last edited, kept while it is hidden by a narrow screen or
    // closed in the theme editor's place, and shown again on that set
    materialsChoice: null,
    // Keys the materials editor changed in a stored theme during a drag,
    // kept as it ends (KEEP_DEFERRED)
    deferred: [],
  }),
  mutations: {
    ADD_EDITOR(state, { editor, theme }) {
      if (!state.editors.includes(editor)) {
        state.editors.push(editor);
        state.sessions = { ...state.sessions, [editor]: session(theme) };
      }
    },
    REMOVE_EDITOR(state, editor) {
      state.editors = state.editors.filter((other) => other !== editor);
      const sessions = { ...state.sessions };
      delete sessions[editor];
      state.sessions = sessions;
    },
    SET_INITIAL_THEME(state, theme) {
      state.initialTheme = theme ? cloneDeep(theme) : null;
    },
    // Keys kept: what closing puts back, from now on
    SET_INITIAL_KEYS(state, { keys, theme }) {
      state.initialTheme = withKeys(cloneDeep(state.initialTheme), keys, theme);
    },
    // `editor` changed `keys`, to their values in `theme`
    TOUCH(state, { editor, keys, theme }) {
      const sessions = {};
      Object.entries(state.sessions).forEach(([name, session]) => {
        session = { ...session };
        if (name === editor) {
          session.touched = { ...session.touched };
          keys.forEach((key) => (session.touched[key] = true));
        } else {
          session.others = { ...session.others };
          keys.forEach(
            (key) => (session.others[key] = cloneDeep(getKey(theme, key)))
          );
        }
        sessions[name] = session;
      });
      state.sessions = sessions;
    },
    // Saved, or another theme chosen: every editor starts again from it
    RESTART_SESSIONS(state, theme) {
      const sessions = {};
      Object.keys(state.sessions).forEach((name) => {
        // (still closing in the other's place, or hidden, as it was)
        const { keep, hidden } = state.sessions[name];
        sessions[name] = { ...session(theme), keep, hidden };
      });
      state.sessions = sessions;
    },
    SET_DEFERRED(state, keys) {
      state.deferred = keys;
    },
    SET_MATERIALS_TARGET(state, target) {
      state.materialsTarget = target || null;
    },
    SET_MATERIALS_CHOICE(state, target) {
      state.materialsChoice = target || null;
    },
    MARK_SESSION(state, { editor, ...marks }) {
      if (state.sessions[editor]) {
        state.sessions = {
          ...state.sessions,
          [editor]: { ...state.sessions[editor], ...marks },
        };
      }
    },
  },
  actions: {
    OPEN({ state, commit, rootState }, editor) {
      if (!state.editors.length && !state.initialTheme) {
        commit("SET_INITIAL_THEME", rootState.ui.theme);
      }
      if (state.editors.includes(editor)) {
        // (hidden, and shown again: the same session)
        commit("MARK_SESSION", { editor, keep: false, hidden: false });
      }
      commit("ADD_EDITOR", { editor, theme: rootState.ui.theme });
    },
    // What a closing editor takes back, at once. The last one: whatever
    // was not kept. The theme editor beside the materials editor: its own
    // changes, each key as it was when it opened, or as the materials
    // editor has made it since.
    TAKE_BACK({ state, commit, dispatch, rootState }, editor) {
      dispatch("KEEP_DEFERRED");
      const session = state.sessions[editor];
      if (!session || session.keep || session.done) {
        return;
      }
      commit("MARK_SESSION", { editor, done: true });
      if (!state.editors.some((other) => other !== editor)) {
        if (
          state.initialTheme &&
          !isEqual(rootState.ui.theme, state.initialTheme)
        ) {
          commit("ui/SET_THEME", state.initialTheme, { root: true });
        }
        return;
      }
      if (editor !== "theme") {
        return;
      }
      const theme = cloneDeep(rootState.ui.theme);
      Object.keys(session.touched).forEach((key) =>
        setKey(
          theme,
          key,
          key in session.others
            ? session.others[key]
            : getKey(session.snapshot, key)
        )
      );
      if (!isEqual(theme, rootState.ui.theme)) {
        commit("ui/SET_THEME", theme, { root: true });
      }
    },
    // Closing in the other's place, or hidden: nothing taken back
    KEEP({ commit }, editor) {
      commit("MARK_SESSION", { editor, keep: true });
    },
    // Hidden by a narrow screen, the address still naming it: open still,
    // nothing taken back, till it shows again or the address drops it
    HIDE({ commit }, editor) {
      commit("MARK_SESSION", { editor, keep: true, hidden: true });
    },
    // An editor's dialog starts to close (not in the other's place)
    LEAVE({ dispatch }, editor) {
      return dispatch("TAKE_BACK", editor);
    },
    // An editor closed (its dialog gone, or the route gone from under it:
    // Back, another dialog). The last one puts back what was not kept;
    // one closed in the other's place (a phone), a tick later, once the
    // other has opened and carries on with the same changes.
    // A hidden one stays open as it unmounts; closed when the address no
    // longer names it (`drop`).
    async CLOSE({ state, commit, dispatch, rootState }, payload) {
      const { editor, drop } =
        typeof payload === "string" ? { editor: payload } : payload;
      const session = state.sessions[editor];
      if (session && session.hidden && !drop) {
        return;
      }
      await dispatch("TAKE_BACK", editor);
      commit("REMOVE_EDITOR", editor);
      // (the materials editor closed, not in the other's place: its set
      // chosen afresh when it opens again)
      if (editor === "materials" && !(session && session.keep && !drop)) {
        commit("SET_MATERIALS_CHOICE", null);
      }
      await Promise.resolve();
      if (!state.editors.length) {
        commit("SET_MATERIALS_CHOICE", null);
      }
      if (state.editors.length || !state.initialTheme) {
        return;
      }
      if (!isEqual(rootState.ui.theme, state.initialTheme)) {
        commit("ui/SET_THEME", state.initialTheme, { root: true });
      }
      commit("SET_INITIAL_THEME", null);
    },
    // The set the materials editor edits, shown on the board while it is
    // open ("mine" or "theme"); null, as it closes, the usual one again
    TARGET({ commit }, target) {
      commit("SET_MATERIALS_TARGET", target);
      if (target) {
        commit("SET_MATERIALS_CHOICE", target);
      }
    },
    // A change drawn, by `editor`; on a custom theme, the materials
    // editor's kept at once in its place, its own changes only
    PREVIEW({ state, commit, dispatch, rootState }, { editor, theme }) {
      const keys = changedKeys(rootState.ui.theme, theme);
      if (!keys.length) {
        return;
      }
      commit("TOUCH", { editor, keys, theme });
      commit("ui/SET_THEME", theme, { root: true });
      if (storedFor(state, rootState, editor, theme)) {
        // (a slider held: kept as it is let go)
        const deferred = union(state.deferred, keys);
        if (rootState.ui.sliding) {
          commit("SET_DEFERRED", deferred);
        } else {
          commit("SET_DEFERRED", []);
          dispatch("STORE_KEYS", { editor, keys: deferred });
        }
      }
    },
    // The materials editor's changes to `keys` kept in the stored theme
    STORE_KEYS({ state, commit, dispatch, rootState }, { editor, keys }) {
      const theme = rootState.ui.theme;
      const stored = storedFor(state, rootState, editor, theme);
      if (!stored || !keys.length) {
        return;
      }
      const kept = withKeys(cloneDeep(stored), keys, theme);
      dispatch(
        "ui/SET_UI",
        [
          "themes",
          rootState.ui.themes.map((other) =>
            other.id === kept.id ? kept : other
          ),
        ],
        { root: true }
      );
      commit("SET_INITIAL_KEYS", { keys, theme });
    },
    // What a drag changed, kept as it ends (or as an editor closes, or
    // another theme is chosen)
    KEEP_DEFERRED({ state, commit, dispatch }) {
      const keys = state.deferred;
      if (keys.length) {
        commit("SET_DEFERRED", []);
        dispatch("STORE_KEYS", { editor: "materials", keys });
      }
    },
    // The theme as a theme of your own, under `theme.name`, and chosen:
    // nothing of either editor's left to take back
    async SAVE({ commit, dispatch, rootState }, theme) {
      // (all of it kept here)
      commit("SET_DEFERRED", []);
      commit("RESTART_SESSIONS", theme);
      const themes = withSavedTheme(rootState.ui.themes, theme);
      await dispatch("ui/SET_UI", ["themes", themes], { root: true });
      await dispatch("ui/SET_UI", ["themeID", themes[0].id], { root: true });
      commit("SET_INITIAL_THEME", rootState.ui.theme);
      commit("RESTART_SESSIONS", rootState.ui.theme);
    },
    // Another theme chosen: what closing puts back from now on
    async SELECT({ commit, dispatch, rootState }, id) {
      await dispatch("ui/SET_UI", ["themeID", id], { root: true });
      commit("SET_INITIAL_THEME", rootState.ui.theme);
      commit("RESTART_SESSIONS", rootState.ui.theme);
    },
  },
};
