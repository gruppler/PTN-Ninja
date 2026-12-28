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
      @other="showOther(otherOf(editor))"
      @flush="flush(otherOf(editor))"
      @closing="closing(editor)"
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

// Where a card rests unmoved, the window's middle, and how wide it is: as
// laid out, whatever its transition draws, and to the fraction of a pixel,
// which offsetLeft and offsetWidth round
const atRest = (card) => {
  const width = parseFloat(getComputedStyle(card).width);
  return { home: (window.innerWidth - width) / 2, width };
};

// Where closing the editors goes when they opened with the page itself
// (an address typed or followed): the history before them is not the
// app's to go back to
const HOME = { path: "/" };

// What marks a history entry as one of the editors', and which: the
// session (one for each time the editors open) and its place in it
const SESSION = "editorsSession";
const INDEX = "editorsIndex";
let sessions = 0;

// A session's list of entries (and whether it opened with the page), kept
// in sessionStorage: found again when the editors come back after another
// dialog, or after a reload, on an entry the session marked
const STORED = "editors:";
const loadSession = (session) => {
  try {
    return JSON.parse(window.sessionStorage.getItem(STORED + session));
  } catch (error) {
    return null;
  }
};
const saveSession = (session, data) => {
  try {
    window.sessionStorage.setItem(STORED + session, JSON.stringify(data));
  } catch (error) {
    // (kept for this component's life only)
  }
};
const dropSession = (session) => {
  try {
    window.sessionStorage.removeItem(STORED + session);
  } catch (error) {
    // (nothing kept)
  }
};

// The history entry shown: vue-router's key for it (each entry's own, and
// later the higher it is), and its place in the history where the browser
// says (the Navigation API)
const entryNow = () => {
  const { navigation } = window;
  return {
    key: (window.history.state || {}).key,
    depth:
      navigation && navigation.currentEntry
        ? navigation.currentEntry.index
        : null,
  };
};

// The theme editor (/theme) and the materials editor (/materials), alone
// or both at once on a wide screen (/theme/materials, /materials/theme: the
// one opened last last). One component for every route that shows them, so
// one that is open stays open, as it is, while the other opens or closes.
//
// The history is this component's to keep: every entry since the first
// editor opened (its own, the other's, a part page's) is marked and listed
// here with what it showed, so closing either editor, or both, goes back
// exactly past what they pushed, however they were opened and closed. The
// list outlives the component (sessionStorage): another dialog over the
// editors, or a reload, and it is picked up again.
export default {
  name: "Editors",
  inheritAttrs: false,
  // (opened with the page: no route of the app's before it. Run again,
  // on the same component, as one editors' route follows another)
  beforeRouteEnter(to, from, next) {
    next((vm) => {
      // (a reload of a session's entry is not a new address)
      if (!from.matched.length && !vm.resumed && !vm.withPage) {
        vm.withPage = true;
        vm.save();
      }
    });
  },
  data() {
    return {
      components: { theme: ThemeConfig, materials: MaterialsConfig },
      // An editor closing in the other's place, on a narrow screen
      swapping: null,
      // The history since the first editor opened, the first entry first:
      // the editors each showed, and the materials editor's part
      entries: [],
      // Opened with the page
      withPage: false,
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
      this.dropHidden();
    },
    // The other shown beside the one shown (opened beside it, or the
    // window widened with both open): side by side
    shown(shown, was) {
      // (one hidden by a narrower window: still open, not closed)
      was
        .filter((editor) => !shown.includes(editor))
        .filter((editor) => this.opened.includes(editor))
        .forEach((editor) => this.$store.dispatch("themeEditor/HIDE", editor));
      if (shown.length < 2) {
        this.unpair();
      }
      if (shown.length > 1 && was.length === 1) {
        const still = was[0];
        this.$nextTick(() => this.place(still, this.otherOf(still), true));
      }
    },
    // The window resized (as Quasar has it, a moment after the event, when
    // the theme editor's width follows it): the pair kept together
    "$q.screen.width"() {
      this.$nextTick(this.settle);
    },
  },
  created() {
    // Not reactive, nothing drawn from them (leave):
    // `confirming`: the question about a hidden editor's changes is open
    this.confirming = false;
    // `discarding`: a way out asked about, answered Discard, taken again
    this.discarding = false;
    // `pair`: the two cards as last placed side by side (place, settle)
    this.pair = null;
    // On an entry of a session kept: that session, its list as far as here
    const state = window.history.state || {};
    const kept = state[SESSION] && loadSession(state[SESSION]);
    if (kept && state[INDEX] < kept.entries.length) {
      this.session = state[SESSION];
      this.entries = kept.entries.slice(0, state[INDEX]);
      this.withPage = kept.withPage;
      this.resumed = true;
    } else {
      this.session = `${Date.now()}:${++sessions}`;
    }
    this.track();
    // From an address naming both, on a narrow screen: the one opened last
    if (this.opened.length > 1 && !this.wide) {
      this.$router.replace(this.routeOf(this.opened.slice(-1)));
    }
  },
  mounted() {
    // Both at once from the start (a reload, an address): side by side
    if (this.shown.length > 1) {
      this.$nextTick(() => this.place(this.shown[0], this.shown[1], false));
    }
    window.addEventListener("resize", this.settle);
  },
  beforeDestroy() {
    window.removeEventListener("resize", this.settle);
    this.unpair();
    this.dropHidden(true);
  },
  // Back (or Close) from both to one: the history walked back past what
  // was pushed since the second opened, arriving at the one left as it is
  // now, in its own route
  beforeRouteUpdate(to, from, next) {
    this.leave(to, from, next);
  },
  beforeRouteLeave(to, from, next) {
    this.leave(to, from, next);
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
      // (the entry the editors are on: told apart from one Back or Forward
      // goes to, leave)
      this.here = entryNow();
      this.save();
    },
    // Editors hidden by a narrow screen that the address no longer names
    // (or, `all`, every one, the editors going): closed
    dropHidden(all) {
      const { editors, sessions } = this.$store.state.themeEditor;
      editors
        .filter((editor) => sessions[editor] && sessions[editor].hidden)
        .filter((editor) => all || !this.opened.includes(editor))
        .forEach((editor) =>
          this.$store.dispatch("themeEditor/CLOSE", { editor, drop: true })
        );
    },
    save() {
      saveSession(this.session, {
        entries: this.entries,
        withPage: this.withPage,
      });
    },
    // The steps from the editors' entry to the one Back, Forward or a jump
    // in the history went to (`target`, its state): told by the browser
    // (the Navigation API); else by the editors' own marks, if it is one of
    // theirs; else the one they opened from, if it is lower, or the next,
    // if higher
    stepsTo(target) {
      const now = entryNow();
      if (now.depth !== null && this.here.depth !== null) {
        return now.depth - this.here.depth;
      }
      if (target[SESSION] === this.session && INDEX in target) {
        return target[INDEX] - (this.entries.length - 1);
      }
      return Number(target.key) < Number(this.here.key)
        ? -this.entries.length
        : 1;
    },
    // An editor left by its route (Back, another dialog, a link) with
    // changes it would take back: either editor's unsaved changes to the
    // theme, shown, hidden by a narrow screen, or closed in the other's
    // place on one (which the one shown asks about, as the last to go: its
    // wouldAsk). The way out is cancelled
    // at once, the history as it was, and asked about, once, whichever of
    // the editors going have changes (the first shown that would ask does
    // the asking); Discard takes it again (the same steps through the
    // history, or the same route), Cancel leaves all as it is. One question
    // at a time: another way out while it's open is cancelled too. (One
    // closed by its own buttons has hidden already, and doesn't ask again;
    // the other, which stays as one closes, isn't asked)
    leave(to, from, next) {
      if (this.discarding) {
        // (the way out taken again, its changes discarded)
        this.discarding = false;
        return this.arrive(to, next);
      }
      // (back through the history to arrive at `redirect`: the editors it
      // shows stay)
      const staying = editorsOf(
        this.redirect ? this.$router.resolve(this.redirect).route : to
      );
      const going = this.opened.filter((editor) => !staying.includes(editor));
      const shown = going
        .filter((editor) => this.shown.includes(editor))
        .map((editor) => this.editorVm(editor))
        .find((vm) => vm && vm.wouldAsk && vm.wouldAsk());
      const { sessions } = this.$store.state.themeEditor;
      const hidden = going.find(
        (editor) =>
          !this.shown.includes(editor) &&
          sessions[editor] &&
          sessions[editor].hidden &&
          this.$store.getters["themeEditor/unsaved"](editor)
      );
      if (!shown && !hidden) {
        return this.arrive(to, next);
      }
      // Back, Forward or a jump in the history: the browser already on
      // another entry
      const target = window.history.state || {};
      const popped = target.key !== this.here.key;
      let steps = 0;
      if (popped) {
        // Cancelled with the history as it was: the entry gone to given
        // the editors' address while vue-router checks it (so it pushes no
        // entry of its own in its place), then its own again, and the
        // history walked back to the editors' entry (vue-router takes
        // that for the route it is on, and runs no guard)
        steps = this.stepsTo(target);
        const address = window.location.href;
        window.history.replaceState(
          target,
          "",
          this.$router.resolve(from.fullPath).href
        );
        next(false);
        window.history.replaceState(target, "", address);
        window.history.go(-steps);
      } else {
        next(false);
      }
      const again = () => {
        this.discarding = true;
        if (popped) {
          window.history.go(steps);
        } else {
          this.$router.push(to).catch(() => (this.discarding = false));
        }
      };
      if (shown) {
        shown.confirmDiscard(again);
      } else if (!this.confirming) {
        // (the hidden editor has no dialog to ask from)
        this.confirming = true;
        this.prompt({
          title: this.$t("Confirm"),
          message: this.$t("confirm.discardThemeChanges"),
          ok: this.$t("Discard"),
          success: () => {
            this.confirming = false;
            this.$store.commit("themeEditor/DROP_PARKED");
            again();
          },
          failure: () => {
            this.confirming = false;
          },
        });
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
    // The other editor's changes on their way sent now (one saving)
    flush(editor) {
      const vm = this.editorVm(editor);
      if (vm && vm.flush) {
        vm.flush();
      }
    },
    // An editor's dialog starts to close: what it takes back, unless the
    // other opens in its place (themeEditor/LEAVE)
    closing(editor) {
      this.$store.dispatch(
        this.swapping === editor ? "themeEditor/KEEP" : "themeEditor/LEAVE",
        editor
      );
    },
    // An editor's dialog closed (its Close, Cancel, Save or Escape)
    hidden(editor) {
      // (already gone from the address: Back, or another dialog)
      if (!this.opened.includes(editor)) {
        return;
      }
      const swapped = this.swapping === editor;
      this.swapping = null;
      let rest = swapped
        ? [this.otherOf(editor)]
        : this.opened.filter((other) => other !== editor);
      // Saved, with the other closed in its place before and its changes
      // unsaved: the other shown again in its place, its changes still its
      // own (a question answered Discard has dropped them by now)
      if (!rest.length && this.$store.getters["themeEditor/parkedUnsaved"]) {
        rest = [this.otherOf(editor)];
      }
      const count = this.entries.length;
      if (!rest.length) {
        dropSession(this.session);
      }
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
      } else if (this.withPage) {
        // (back to the first entry, then the app in its place)
        this.leaveTo(HOME, count - 1);
      } else {
        // Back past every entry the editors were on
        this.$router.go(-count);
      }
    },
    // An editor's header button for the other: it opened (as the hotkey
    // does); or, open, brought forward (behind the first, or hidden by a
    // narrow screen, in its place). Never closed: its edits are kept.
    showOther(editor) {
      if (!this.opened.includes(editor)) {
        this.toggleEditor(editor);
      } else if (!this.shown.includes(editor)) {
        // (the address, in the other order: it shown, this one hidden)
        this.$router.replace(
          this.routeOf([
            ...this.opened.filter((other) => other !== editor),
            editor,
          ])
        );
      } else {
        const vm = this.editorVm(editor);
        if (vm && vm.$refs.dialog) {
          vm.$refs.dialog.raise(true);
        }
      }
    },
    // The theme and materials hotkeys (Shift+T, Shift+M), and the header's
    // button for an editor not open:
    // an editor opened, beside the one open where there is room, else in
    // its place; hidden by a narrow screen, shown (as the button shows
    // it); or, shown, closed
    toggleEditor(editor) {
      if (this.opened.includes(editor) && !this.shown.includes(editor)) {
        this.showOther(editor);
      } else if (this.opened.includes(editor)) {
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
        // (its changes kept as its own, not discarded: not asked)
        this.$nextTick(() => vm && (vm.dismiss ? vm.dismiss() : vm.close()));
      }
    },
    // The card coming into view (`coming`) put beside the other
    // (`still`): the pair centred, in the order they opened, while `still`
    // is where it opened (it glides there, if `glide`); else beside it
    // where there is more room, `still` left where the user put it. Placed
    // by where each card's layout puts it, not where it is drawn, which
    // its opening transition may still be scaling.
    // `again`: the pair placed here before and left there, placed again for
    // a window of another size (settle), `still` as if it were where it
    // opened.
    place(still, coming, glide, tries = 0, again = false) {
      const a = this.editorVm(still);
      const b = this.editorVm(coming);
      const cardA = a && a.card();
      const cardB = b && b.card();
      if (!cardA || !cardB) {
        // (its dialog not drawn yet: drawn in a tick or two, before the
        // frame is painted, else in a frame or two)
        if (tries < 20) {
          const retry = () =>
            this.place(still, coming, glide, tries + 1, again);
          if (tries < 10) {
            this.$nextTick(retry);
          } else {
            requestAnimationFrame(retry);
          }
        }
        return;
      }
      const width = window.innerWidth;
      const { home: homeA, width: widthA } = atRest(cardA);
      const { home: homeB, width: widthB } = atRest(cardB);
      const dialogA = a.$refs.dialog;
      const { y } = dialogA.moveOffset;
      const x = again ? 0 : dialogA.moveOffset.x;
      const centred = (again || (!x && !y)) && widthA + GAP + widthB <= width;
      let left;
      if (centred) {
        const start = (width - widthA - GAP - widthB) / 2;
        const firstA = this.opened.indexOf(still) < this.opened.indexOf(coming);
        dialogA.moveTo(
          { x: (firstA ? start : start + widthB + GAP) - homeA, y },
          glide
        );
        left = firstA ? start + widthA + GAP : start;
      } else {
        const leftA = homeA + x;
        const rightA = leftA + widthA;
        left = width - rightA >= leftA ? rightA + GAP : leftA - GAP - widthB;
        left = onScreen(left, widthB, width);
      }
      b.$refs.dialog.moveTo({ x: left - homeB, y: 0 });
      this.paired(still, coming, centred);
    },
    // The pair as placed: where each card rests and how wide it and the
    // window are, to keep the two together as the window is resized
    // (settle). `ours`: placed here, centred, and so placed again as a
    // pair, till the user moves either card
    paired(still, coming, ours) {
      this.unpair();
      const sizes = {};
      const watching = [];
      [still, coming].forEach((editor) => {
        const vm = this.editorVm(editor);
        const card = vm.card();
        sizes[editor] = atRest(card);
        watching.push(
          vm.$refs.dialog.$watch("isMoving", (moving) => {
            if (moving && this.pair) {
              this.pair.ours = false;
            }
          })
        );
      });
      this.pair = {
        still,
        coming,
        ours,
        sizes,
        width: window.innerWidth,
        watching,
      };
    },
    unpair() {
      if (this.pair) {
        this.pair.watching.forEach((unwatch) => unwatch());
        this.pair = null;
      }
    },
    // The window resized with both shown. Each rests at the window's middle
    // and may change width with it, so left alone they'd close up or part
    // as the window changes. A pair placed here is placed again, centred;
    // of cards the user moved, the first
    // keeps its middle as far from the window's middle as it was (as a
    // centred dialog would) and the other its gap from it, both on screen.
    // At once, as a dialog follows the window. (movableDialog's own
    // keeping on screen comes after, once this is drawn.)
    settle() {
      const pair = this.pair;
      if (!pair || this.shown.length < 2) {
        return;
      }
      const { still, coming } = pair;
      const cards = {};
      for (const editor of [still, coming]) {
        const vm = this.editorVm(editor);
        cards[editor] = vm && vm.card();
        if (!cards[editor]) {
          return;
        }
      }
      const width = window.innerWidth;
      if (
        pair.ours &&
        atRest(cards[still]).width + GAP + atRest(cards[coming]).width <= width
      ) {
        // (drawn already: placed now, or not at all)
        this.place(still, coming, false, 20, true);
        return;
      }
      // Where each was, and is now with its middle kept
      const was = {};
      const now = {};
      [still, coming].forEach((editor) => {
        const size = pair.sizes[editor];
        const { x } = this.editorVm(editor).$refs.dialog.moveOffset;
        const cardWidth = atRest(cards[editor]).width;
        was[editor] = { left: size.home + x, width: size.width };
        now[editor] = {
          left:
            size.home +
            x +
            size.width / 2 -
            pair.width / 2 +
            width / 2 -
            cardWidth / 2,
          width: cardWidth,
        };
      });
      // Side by side before: the gap between them as it was, though either
      // is wider or narrower now, or held by the window's edge
      const [first, second] =
        was[still].left <= was[coming].left ? [still, coming] : [coming, still];
      const gap = was[second].left - was[first].left - was[first].width;
      // (from the first where it is kept on screen; and the first given
      // way, if the window's right edge holds the other nearer)
      const keepGap = gap >= 0;
      now[first].left = onScreen(now[first].left, now[first].width, width);
      if (keepGap) {
        now[second].left = now[first].left + now[first].width + gap;
      }
      now[second].left = onScreen(now[second].left, now[second].width, width);
      if (keepGap) {
        now[first].left = onScreen(
          Math.min(now[first].left, now[second].left - gap - now[first].width),
          now[first].width,
          width
        );
      }
      [still, coming].forEach((editor) => {
        const dialog = this.editorVm(editor).$refs.dialog;
        dialog.moveTo({
          x: now[editor].left - atRest(cards[editor]).home,
          y: dialog.moveOffset.y,
        });
      });
      // (a pair of ours too wide for this window: ours still, for a wider)
      this.paired(still, coming, pair.ours);
    },
  },
};
</script>
