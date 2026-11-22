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
      @other="toggleEditor(otherOf(editor))"
      @hide="hidden(editor)"
    />
  </div>
</template>

<script>
import ThemeConfig from "./ThemeConfig";
import MaterialsConfig from "./MaterialsConfig";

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

// The theme editor (/theme) and the materials editor (/materials), alone
// or both at once on a wide screen (/theme/materials, /materials/theme: the
// one opened last last). One component for every route that shows them, so
// one that is open stays open, as it is, while the other opens or closes.
export default {
  name: "Editors",
  inheritAttrs: false,
  data() {
    return {
      components: { theme: ThemeConfig, materials: MaterialsConfig },
      // An editor closing in the other's place, on a narrow screen
      swapping: null,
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
  },
  watch: {
    // The other opened beside the one open: side by side
    opened(opened, was) {
      if (opened.length > was.length && this.shown.length > 1) {
        this.$nextTick(() => this.place(opened[0], opened[1]));
      }
    },
  },
  created() {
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
    // Each editor goes back through the history on its own when it is the
    // only one; with both, closing one is the work of `hidden`
    attrsOf(editor) {
      const attrs = { ...this.$attrs };
      if (this.shown.length > 1 || this.swapping === editor) {
        attrs["go-back"] = false;
      }
      return attrs;
    },
    // How far back the history is from where the editors shown last
    // changed: the materials editor's part page, if it pushed one since
    historySteps() {
      const materials = this.editorVm("materials");
      return materials && materials.pushed ? 1 : 0;
    },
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
      if (this.swapping === editor) {
        // (on a narrow screen: the other in its place)
        this.swapping = null;
        this.leaveTo(this.routeOf([this.otherOf(editor)]), this.historySteps());
      } else if (this.shown.length > 1) {
        this.leaveTo(
          this.routeOf(this.opened.filter((other) => other !== editor)),
          1 + this.historySteps()
        );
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
        // (closed once it no longer goes back by itself)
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
