// The theme as the theme and materials editors edit it, one copy for both:
// the working theme is ui.theme itself (what the board draws); this holds
// which editors are open, in the order they opened, the theme closing the
// last one puts back, and what each editor changed since it opened.
//
// The rules:
// - Each editor's changes to the theme are a preview until its own Save,
//   and its own only: the theme editor's Save, the materials editor's Save
//   (a theme of your own) or its name bar (a built-in theme, saved as a
//   theme of your own). The other editor's unsaved changes stay drawn, and
//   unsaved, on the theme saved.
// - The one exception: the colours the materials editor writes for Glass
//   while it edits My Materials (a setting, kept at once) are kept at once
//   on a theme of your own chosen as the editors opened.
// - A change belongs to the editor that made it last: a key both changed is
//   the later one's.
// - Each editor's Cancel (any close but Save) takes back its own changes at
//   once, whether or not the other is open: each key it changed goes back
//   to what it was when it opened, or to what the other editor has since
//   made it.
// - One closed in the other's place (a narrow screen), or hidden by one,
//   keeps its changes as its own, unsaved, till it opens again.
// - The last editor closed puts back what was not kept, as it starts to
//   close.
// - A slider dragged: each step drawn; a Glass colour on My Materials kept
//   as the drag ends (or the editor closes), not on every step.
import { cloneDeep, isEqual, union } from "lodash";
import { computeMissing } from "../themes";
import { normalizeMaterialSet } from "../utils/materials";
import { changedKeys, getKey, setKey, withKeys } from "../utils/themeKeys";
import { withSavedTheme } from "../utils/themeNames";

const otherOf = (editor) => (editor === "theme" ? "materials" : "theme");

// The stored theme a change to `theme` is kept in at once: a theme of your
// own chosen as the editors opened
const storedFor = (state, rootState, theme) =>
  !theme.isBuiltIn &&
  state.initialTheme &&
  theme.id === state.initialTheme.id &&
  rootState.ui.themes.find((other) => other.id === theme.id);

// What an editor changed since it opened: `snapshot`, the theme as stored
// (or built: "the saved theme"), renewed by each Save and by another theme
// chosen; `start`, the theme as it opened (or was last saved); `opened`,
// that, with what has been kept at once since; `touched`, the keys it
// changed since and has not saved; and `others`, the keys the other editor
// changed since, as it left them.
// `keep`: it is closing in the other's place, or hidden, and takes nothing
// back; `hidden`: unmounted by a narrow screen while the address still
// names it, so still open (the other is not the last); `done`: it has
// taken back what it takes back.
const session = (theme, stored = theme) => ({
  snapshot: cloneDeep(stored),
  start: cloneDeep(theme),
  opened: cloneDeep(theme),
  touched: {},
  others: {},
  keep: false,
  hidden: false,
  done: false,
});

// What a key `session`'s editor changed goes back to: as the other editor
// last made it since this one opened, else as it was when it opened
const baseOf = (session, key) =>
  key in session.others ? session.others[key] : getKey(session.opened, key);

// Whether two values of a theme's `key` are the same (its materials as sets:
// a built-in theme's are written short)
const sameValue = (key, a, b) =>
  key === "materials"
    ? isEqual(normalizeMaterialSet(a), normalizeMaterialSet(b))
    : isEqual(a, b);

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
    // Keys the materials editor changed in a stored theme during a drag
    // on My Materials, kept as it ends (KEEP_DEFERRED)
    deferred: [],
  }),
  getters: {
    // The keys `editor` changed and has not saved
    keysOf: (state) => (editor) =>
      Object.keys((state.sessions[editor] || {}).touched || {}),
    // `theme` without `editor`'s unsaved changes: each key it changed as
    // it was before
    without: (state) => (editor, theme) => {
      const session = state.sessions[editor];
      theme = cloneDeep(theme);
      if (session) {
        Object.keys(session.touched).forEach((key) =>
          setKey(theme, key, baseOf(session, key))
        );
      }
      return theme;
    },
    // Whether `editor` has changes drawn that differ from the theme as
    // saved
    unsaved: (state, getters, rootState) => (editor) => {
      const session = state.sessions[editor];
      return Boolean(
        session &&
          Object.keys(session.touched).some(
            (key) =>
              !sameValue(
                key,
                getKey(rootState.ui.theme, key),
                getKey(session.snapshot, key)
              )
          )
      );
    },
  },
  mutations: {
    // (one closed in the other's place, and opened again: its session as
    // it left it)
    ADD_EDITOR(state, { editor, theme, stored }) {
      if (!state.editors.includes(editor)) {
        state.editors.push(editor);
        const parked = state.sessions[editor];
        state.sessions = {
          ...state.sessions,
          [editor]: parked
            ? { ...parked, keep: false, hidden: false, done: false }
            : session(theme, stored),
        };
      }
    },
    REMOVE_EDITOR(state, editor) {
      state.editors = state.editors.filter((other) => other !== editor);
      const sessions = { ...state.sessions };
      delete sessions[editor];
      state.sessions = sessions;
    },
    // Closed in the other's place (a narrow screen): no longer open, its
    // session kept (its changes still its own) for when it opens again
    PARK_EDITOR(state, editor) {
      state.editors = state.editors.filter((other) => other !== editor);
    },
    // Every editor closed: no session kept
    CLEAR_SESSIONS(state) {
      state.sessions = {};
    },
    SET_INITIAL_THEME(state, theme) {
      state.initialTheme = theme ? cloneDeep(theme) : null;
    },
    // Keys kept: what closing puts back, from now on
    SET_INITIAL_KEYS(state, { keys, theme }) {
      state.initialTheme = withKeys(cloneDeep(state.initialTheme), keys, theme);
    },
    // `editor` changed `keys`, to their values in `theme`: its own now, the
    // other's no longer
    TOUCH(state, { editor, keys, theme }) {
      const sessions = {};
      Object.entries(state.sessions).forEach(([name, session]) => {
        session = { ...session, touched: { ...session.touched } };
        if (name === editor) {
          keys.forEach((key) => (session.touched[key] = true));
        } else {
          session.others = { ...session.others };
          keys.forEach((key) => {
            session.others[key] = cloneDeep(getKey(theme, key));
            delete session.touched[key];
          });
        }
        sessions[name] = session;
      });
      state.sessions = sessions;
    },
    // `keys` kept in the stored theme, as `theme` has them: saved, for
    // every editor, and nobody's change any more
    KEPT(state, { keys, theme }) {
      const sessions = {};
      Object.entries(state.sessions).forEach(([name, session]) => {
        session = {
          ...session,
          snapshot: withKeys(cloneDeep(session.snapshot), keys, theme),
          opened: withKeys(cloneDeep(session.opened), keys, theme),
          touched: { ...session.touched },
          others: { ...session.others },
        };
        keys.forEach((key) => {
          delete session.touched[key];
          delete session.others[key];
        });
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
    // An editor opened: what it changes from here, and the theme as saved
    // (the stored one, or as built), whatever the other has drawn
    OPEN({ state, commit, rootState, rootGetters }, editor) {
      if (!state.editors.length && !state.initialTheme) {
        commit("SET_INITIAL_THEME", rootState.ui.theme);
      }
      if (state.editors.includes(editor)) {
        // (hidden, and shown again: the same session)
        commit("MARK_SESSION", { editor, keep: false, hidden: false });
      }
      const theme = rootState.ui.theme;
      const stored = rootGetters["ui/theme"](theme.id);
      commit("ADD_EDITOR", {
        editor,
        theme,
        stored: stored ? computeMissing(cloneDeep(stored)) : theme,
      });
    },
    // What a closing editor takes back, at once. The last one: whatever
    // was not kept. One beside the other: its own changes, each key as it
    // was when it opened, or as the other has made it since.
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
      const theme = cloneDeep(rootState.ui.theme);
      Object.keys(session.touched).forEach((key) =>
        setKey(theme, key, baseOf(session, key))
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
      // (closed in the other's place: its session kept, and, the materials
      // editor's, its set; else both chosen afresh when it opens again)
      const parked = Boolean(session && session.keep && !drop);
      await dispatch("TAKE_BACK", editor);
      commit(parked ? "PARK_EDITOR" : "REMOVE_EDITOR", editor);
      if (editor === "materials" && !parked) {
        commit("SET_MATERIALS_CHOICE", null);
      }
      await Promise.resolve();
      if (!state.editors.length) {
        commit("SET_MATERIALS_CHOICE", null);
        commit("CLEAR_SESSIONS");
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
    // A change drawn, by `editor`; `keep`, the materials editor's Glass on
    // My Materials, kept at once on a theme of your own
    PREVIEW({ state, commit, dispatch, rootState }, { editor, theme, keep }) {
      const keys = changedKeys(rootState.ui.theme, theme);
      if (!keys.length) {
        return;
      }
      commit("TOUCH", { editor, keys, theme });
      commit("ui/SET_THEME", theme, { root: true });
      if (keep && storedFor(state, rootState, theme)) {
        // (a slider held: kept as it is let go)
        const deferred = union(state.deferred, keys);
        if (rootState.ui.sliding) {
          commit("SET_DEFERRED", deferred);
        } else {
          commit("SET_DEFERRED", []);
          dispatch("STORE_KEYS", deferred);
        }
      }
    },
    // `keys` kept in the stored theme, as drawn
    STORE_KEYS({ state, commit, dispatch, rootState }, keys) {
      const theme = rootState.ui.theme;
      const stored = storedFor(state, rootState, theme);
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
      commit("KEPT", { keys, theme });
    },
    // What a drag changed, kept as it ends (or as an editor closes, or
    // another theme is chosen)
    KEEP_DEFERRED({ state, commit, dispatch }) {
      const keys = state.deferred;
      if (keys.length) {
        commit("SET_DEFERRED", []);
        dispatch("STORE_KEYS", keys);
      }
    },
    // The materials editor's Save, on a theme of your own: its changes kept
    // in the stored theme, the theme editor's left unsaved
    SAVE_OWN({ getters, dispatch }, editor) {
      dispatch("KEEP_DEFERRED");
      return dispatch("STORE_KEYS", getters.keysOf(editor));
    },
    // The theme as a theme of your own, under `theme.name`, and chosen, by
    // `editor` (the theme editor's Save, the materials editor's name bar):
    // its changes saved; the other's still drawn, and still unsaved
    async SAVE({ state, commit, dispatch, rootState }, { editor, theme }) {
      dispatch("KEEP_DEFERRED");
      const otherEditor = otherOf(editor);
      const other = state.sessions[otherEditor];
      const keys = other ? Object.keys(other.touched) : [];
      const drawn = cloneDeep(rootState.ui.theme);
      theme = cloneDeep(theme);
      keys.forEach((key) => setKey(theme, key, baseOf(other, key)));
      const themes = withSavedTheme(rootState.ui.themes, theme);
      await dispatch("ui/SET_UI", ["themes", themes], { root: true });
      await dispatch("ui/SET_UI", ["themeID", themes[0].id], { root: true });
      commit("SET_INITIAL_THEME", rootState.ui.theme);
      commit("RESTART_SESSIONS", rootState.ui.theme);
      if (keys.length) {
        const unsaved = withKeys(cloneDeep(rootState.ui.theme), keys, drawn);
        commit("TOUCH", { editor: otherEditor, keys, theme: unsaved });
        commit("ui/SET_THEME", unsaved, { root: true });
      }
    },
    // Another theme chosen: what closing puts back from now on
    async SELECT({ commit, dispatch, rootState }, id) {
      await dispatch("ui/SET_UI", ["themeID", id], { root: true });
      commit("SET_INITIAL_THEME", rootState.ui.theme);
      commit("RESTART_SESSIONS", rootState.ui.theme);
    },
  },
};
