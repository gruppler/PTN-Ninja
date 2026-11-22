// The theme as the theme and materials editors edit it, one copy for both:
// the working theme is ui.theme itself (what the board draws); this holds
// which editors are open, in the order they opened, and the theme closing
// puts back.
//
// The rules, the same whichever editor made a change:
// - A built-in theme's changes are a preview until saved as a theme of your
//   own (the theme editor's Save, the materials editor's name bar).
// - A custom theme's changes are kept at once while the materials editor is
//   open (as it always kept them); with the theme editor alone, on Save.
// - Closing one editor while the other is open puts nothing back; the last
//   one closed puts back what was not kept.
import { cloneDeep, isEqual } from "lodash";
import { withSavedTheme } from "../utils/themeNames";

export default {
  namespaced: true,
  state: () => ({
    editors: [],
    initialTheme: null,
  }),
  getters: {
    isOpen: (state) => (editor) => state.editors.includes(editor),
  },
  mutations: {
    ADD_EDITOR(state, editor) {
      if (!state.editors.includes(editor)) {
        state.editors.push(editor);
      }
    },
    REMOVE_EDITOR(state, editor) {
      state.editors = state.editors.filter((other) => other !== editor);
    },
    SET_INITIAL_THEME(state, theme) {
      state.initialTheme = theme ? cloneDeep(theme) : null;
    },
  },
  actions: {
    OPEN({ state, commit, rootState }, editor) {
      if (!state.editors.length && !state.initialTheme) {
        commit("SET_INITIAL_THEME", rootState.ui.theme);
      }
      commit("ADD_EDITOR", editor);
    },
    // An editor closed. The last one puts back what was not kept, a tick
    // later: an editor that opens in its place (on a phone, the other
    // editor) carries on with the same changes.
    CLOSE({ state, commit, rootState }, editor) {
      commit("REMOVE_EDITOR", editor);
      return Promise.resolve().then(() => {
        if (state.editors.length || !state.initialTheme) {
          return;
        }
        if (!isEqual(rootState.ui.theme, state.initialTheme)) {
          commit("ui/SET_THEME", state.initialTheme, { root: true });
        }
        commit("SET_INITIAL_THEME", null);
      });
    },
    // A change drawn; a custom theme's kept at once while the materials
    // editor is open, in its place, under the name it was kept by
    PREVIEW({ state, commit, dispatch, rootState }, theme) {
      commit("ui/SET_THEME", theme, { root: true });
      if (
        !theme.isBuiltIn &&
        state.editors.includes("materials") &&
        state.initialTheme &&
        theme.id === state.initialTheme.id
      ) {
        const kept = { ...cloneDeep(theme), name: state.initialTheme.name };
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
        commit("SET_INITIAL_THEME", {
          ...cloneDeep(rootState.ui.theme),
          name: kept.name,
        });
      }
    },
    // The theme as a theme of your own, under `theme.name`, and chosen
    async SAVE({ commit, dispatch, rootState }, theme) {
      const themes = withSavedTheme(rootState.ui.themes, theme);
      await dispatch("ui/SET_UI", ["themes", themes], { root: true });
      await dispatch("ui/SET_UI", ["themeID", themes[0].id], { root: true });
      commit("SET_INITIAL_THEME", rootState.ui.theme);
    },
    // Another theme chosen: what closing puts back from now on
    async SELECT({ commit, dispatch, rootState }, id) {
      await dispatch("ui/SET_UI", ["themeID", id], { root: true });
      commit("SET_INITIAL_THEME", rootState.ui.theme);
    },
  },
};
