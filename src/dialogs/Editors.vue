<template>
  <!-- The theme and materials editors, one or both: their dialogs show
       where Quasar puts them, not here -->
  <div class="hidden">
    <component
      v-for="editor in shown"
      :is="components[editor]"
      :key="editor"
      v-bind="attrsOf(editor)"
      :other-open="shown.length > 1"
      :part-pushed="partPushed"
      @other="toggleEditor(otherOf(editor))"
      @hide="hidden(editor)"
    />
  </div>
</template>

<script>
import ThemeConfig from "./ThemeConfig";
import MaterialsConfig from "./MaterialsConfig";

import { findLastIndex, isEqual } from "lodash";
import { onScreen } from "../components/global/movableDialog";

// The editors a route opens, in the order they opened
const ROUTES = {
  theme: ["theme"],
  materials: ["materials"],
  "theme-materials": ["theme", "materials"],
  "materials-theme": ["materials", "theme"],
};
export const editorsOf = (route) => ROUTES[route.name] || [];

// Room for both cards side by side; narrower, one editor at a time
const WIDE = 760;
// Between the two cards side by side
const GAP = 16;

// What marks a history entry as one of the editors', and which: the
// session (one for each time the editors open) and its place in it
const SESSION = "editorsSession";
const INDEX = "editorsIndex";
let sessions = 0;

// The theme editor (/theme) and the materials editor (/materials), alone
// or both at once on a wide screen (/theme/materials, /materials/theme: the
// one opened last last). One component for every route that shows them, so
// one that is open stays open, as it is, while the other opens or closes.
//
// The history is this component's to keep: every entry since the first
// editor opened (its own, the other's, a part page's) is marked and listed
// here with what it showed, so closing either editor, or both, goes back
// exactly past what they pushed, however they were opened and closed.
export default {
  name: "Editors",
  inheritAttrs: false,
  data() {
    return {
      components: { theme: ThemeConfig, materials: MaterialsConfig },
      // An editor closing in the other's place, on a narrow screen
      swapping: null,
      // The history since the first editor opened, the first entry first:
      // the editors each showed, and the materials editor's part
      entries: [],
    };
  },
  computed: {
    opened() {
      return editorsOf(this.$route);
    },
    wide() {
      return this.$q.screen.width >= WIDE;
    },
    // Both, on a wide screen; else the one opened last
    shown() {
      return this.wide ? this.opened : this.opened.slice(-1);
    },
    part() {
      return this.$route.params.part;
    },
    // The part's page was pushed over the list: Back returns to the list
    partPushed() {
      const count = this.entries.length;
      if (count < 2) {
        return false;
      }
      const top = this.entries[count - 1];
      const below = this.entries[count - 2];
      return (
        Boolean(top.part) && !below.part && isEqual(top.editors, below.editors)
      );
    },
  },
  watch: {
    $route(route) {
      if (editorsOf(route).length) {
        this.track();
      }
    },
    // The other opened beside the one open: side by side
    opened(opened, was) {
      if (opened.length > was.length && this.shown.length > 1) {
        this.$nextTick(() => this.place(opened[0], opened[1]));
      }
    },
  },
  created() {
    this.session = `${Date.now()}:${++sessions}`;
    this.track();
    // From an address naming both, on a narrow screen: the one opened last
    if (this.opened.length > 1 && !this.wide) {
      this.$router.replace(this.routeOf(this.opened.slice(-1)));
    }
  },
  // Back (or Close) from both to one: the history walked back past what
  // was pushed since the second opened, arriving at the one left as it is
  // now, in its own route
  beforeRouteUpdate(to, from, next) {
    this.arrive(to, next);
  },
  beforeRouteLeave(to, from, next) {
    this.arrive(to, next);
  },
  methods: {
    // The history entry now shown, listed: one of ours (Back to it, or
    // replaced) or a new one (pushed), marked as ours
    track() {
      const state = window.history.state || {};
      const entry = {
        editors: this.opened,
        part: this.$route.params.part || null,
      };
      const index = state[INDEX];
      if (state[SESSION] === this.session && index <= this.entries.length) {
        this.entries = [...this.entries.slice(0, index), entry];
      } else {
        window.history.replaceState(
          { ...state, [SESSION]: this.session, [INDEX]: this.entries.length },
          ""
        );
        this.entries = [...this.entries, entry];
      }
    },
    arrive(to, next) {
      const target = this.redirect;
      this.redirect = null;
      if (target) {
        const { route } = this.$router.resolve(target);
        if (route.fullPath !== to.fullPath) {
          return next({ ...target, replace: true });
        }
      }
      next();
    },
    otherOf(editor) {
      return editor === "theme" ? "materials" : "theme";
    },
    editorVm(editor) {
      return this.$children.find(
        (child) =>
          child.$options.name ===
          (editor === "theme" ? "ThemeConfig" : "MaterialsConfig")
      );
    },
    // The route showing `editors`, in that order, with the materials
    // editor's open part
    routeOf(editors) {
      return {
        name: editors.join("-"),
        params:
          editors.includes("materials") && this.part ? { part: this.part } : {},
      };
    },
    // Closing goes through the history here (`hidden`), never by itself
    attrsOf() {
      return { ...this.$attrs, "go-back": false };
    },
    // `steps` back through the history, arriving at `route`
    leaveTo(route, steps) {
      if (steps > 0) {
        this.redirect = route;
        this.$router.go(-steps);
      } else {
        this.$router.replace(route);
      }
    },
    // An editor's dialog closed (its Close, Cancel, Save or Escape)
    hidden(editor) {
      // (already gone from the address: Back, or another dialog)
      if (!this.opened.includes(editor)) {
        return;
      }
      const swapped = this.swapping === editor;
      this.swapping = null;
      const rest = swapped
        ? [this.otherOf(editor)]
        : this.opened.filter((other) => other !== editor);
      const count = this.entries.length;
      if (rest.length) {
        // Back to the last entry without it (the other before it opened),
        // else to the first editor's own, as the other is now
        const to = Math.max(
          0,
          findLastIndex(
            this.entries,
            (entry) => !entry.editors.includes(editor)
          )
        );
        this.leaveTo(this.routeOf(rest), count - 1 - to);
      } else {
        // Back past every entry the editors were on
        this.$router.go(-count);
      }
    },
    // The header's button, or the theme hotkey: an editor opened, beside
    // the one open where there is room, else in its place; or closed
    toggleEditor(editor) {
      if (this.opened.includes(editor)) {
        const vm = this.editorVm(editor);
        if (vm) {
          vm.close();
        }
      } else if (this.wide) {
        this.$router.push(this.routeOf([...this.opened, editor]));
      } else {
        const current = this.shown[0];
        const vm = this.editorVm(current);
        this.swapping = current;
        this.$nextTick(() => vm && vm.close());
      }
    },
    // The card opened last put beside the other: the pair centred while
    // the first is where it opened, else beside it where there is more
    // room. The first glides there; the second opens in its place.
    place(first, second) {
      const a = this.editorVm(first);
      const b = this.editorVm(second);
      const cardA = a && a.card();
      const cardB = b && b.card();
      if (!cardA || !cardB) {
        return;
      }
      const width = window.innerWidth;
      const rect = cardA.getBoundingClientRect();
      const widthB = cardB.offsetWidth;
      const homeB = (width - widthB) / 2;
      const dialogA = a.$refs.dialog;
      const { x, y } = dialogA.moveOffset;
      let left;
      if (!x && !y && rect.width + GAP + widthB <= width) {
        const start = (width - rect.width - GAP - widthB) / 2;
        dialogA.moveTo({ x: x + start - rect.left, y }, true);
        left = start + rect.width + GAP;
      } else {
        left =
          width - rect.right >= rect.left
            ? rect.right + GAP
            : rect.left - GAP - widthB;
        left = onScreen(left, widthB, width);
      }
      b.$refs.dialog.moveTo({ x: left - homeB, y: 0 });
    },
  },
};
</script>
