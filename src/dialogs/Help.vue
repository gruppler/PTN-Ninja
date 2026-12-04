<template>
  <large-dialog
    id="help-dialog"
    ref="dialog"
    :value="true"
    :maximized-max-width="maximizedMaxWidth"
    view="hHh Lpr fFf"
    v-bind="$attrs"
    @show="onShow"
  >
    <template v-slot:header>
      <dialog-header icon="help" :title="$t('Help')">
        <template v-slot:buttons>
          <q-btn
            v-if="
              section === 'usage' && toc && tocEntries.length && layoutWidth
            "
            ref="contentsBtn"
            class="help-contents-btn"
            :class="{ 'help-contents-btn--open': contentsOpen }"
            icon="toc"
            :aria-label="$t('Contents')"
            :aria-expanded="contentsOpen ? 'true' : 'false'"
            aria-controls="help-contents"
            @click="toggleDrawer"
            dense
            flat
          >
            <hint>{{ $t("Contents") }}</hint>
          </q-btn>
        </template>
      </dialog-header>
      <q-tabs
        v-model="section"
        active-color="primary"
        indicator-color="primary"
        align="justify"
        inline-label
      >
        <q-tab name="about" icon="info" :label="$t('About')" />
        <q-tab name="usage" icon="help" :label="$t('Usage')" />
        <q-tab name="hotkeys" icon="keyboard" :label="$t('Hotkeys')" />
      </q-tabs>
      <smooth-reflow>
        <q-input
          ref="search"
          v-show="searchable"
          v-model="query"
          class="col-grow help-search"
          :aria-label="$t('Search')"
          :placeholder="$t('Search')"
          clearable
          filled
          square
          dense
          :dark="$store.state.ui.theme.accentDark"
          @keydown.esc="onSearchEscape"
        >
          <template v-slot:prepend>
            <q-icon name="search" />
          </template>
        </q-input>
      </smooth-reflow>
    </template>

    <!-- The contents: docked beside the text when there's room for both,
    otherwise over the text. The header's Contents button shows and hides
    them either way. -->
    <q-drawer
      v-if="section === 'usage' && toc"
      id="help-contents"
      ref="drawer"
      :value="contentsOpen"
      @input="onDrawerInput"
      class="help-contents"
      :class="{ 'help-contents--overlay': !docked }"
      :style="{ '--help-contents-top': drawerTop + 'px' }"
      side="left"
      :behavior="docked ? 'desktop' : 'mobile'"
      :width="drawerWidth"
      :persistent="docked"
      no-swipe-open
      :elevated="!docked"
      :bordered="docked"
      @before-show="beforeShowDrawer"
      @show="focusDrawer"
      @hide="afterHideDrawer"
    >
      <q-list dense>
        <q-item
          v-for="entry in tocEntries"
          :key="entry.id"
          :class="{ 'text-weight-bold': entry.depth === 0 }"
          :inset-level="entry.depth * 0.5"
          :active="entry.id === currentId"
          :aria-current="entry.id === currentId ? 'location' : null"
          :data-toc-id="entry.id"
          @click="chooseFromDrawer(entry.id)"
          clickable
        >
          <q-item-section>
            <q-item-label>{{ entry.label }}</q-item-label>
          </q-item-section>
        </q-item>
      </q-list>
    </q-drawer>

    <q-resize-observer @resize="onLayoutResize" />
    <div ref="help" class="help">
      <q-tab-panels v-model="section" animated persistent>
        <q-tab-panel name="about">
          <q-markdown
            :src="about"
            class="text-selectable"
            no-heading-anchor-links
          />
        </q-tab-panel>

        <q-tab-panel name="usage">
          <q-item v-if="shownIds && !shownIds.size" class="help-no-results">
            <q-item-section class="text-grey">
              {{ $t("Nothing matches", { query: usageQuery }) }}
            </q-item-section>
          </q-item>
          <q-markdown
            ref="usageMarkdown"
            :src="usage"
            class="text-selectable"
            no-heading-anchor-links
            toc
            @data="onTOC"
          />
          <q-resize-observer @resize="onResize" />
        </q-tab-panel>

        <q-tab-panel name="hotkeys">
          <q-markdown no-heading-anchor-links>{{
            $t("Hotkeys") + "\n==="
          }}</q-markdown>
          <Hotkeys ref="hotkeys" v-model="queries.hotkeys" />
        </q-tab-panel>
      </q-tab-panels>
    </div>
  </large-dialog>
</template>

<script>
import { LocalStorage, scroll } from "quasar";
import { debounce } from "lodash";
// The stack Quasar's dialogs and menus share, so Escape closes the drawer
// before the dialog under it. It must be the very module QDialog uses: it
// is, with quasar.conf.js's importStrategy "auto", which builds Quasar from
// quasar/src. With "all" (quasar/dist), there'd be two stacks, and Escape
// would close the drawer and the dialog together.
import EscapeKey from "quasar/src/utils/private/escape-key.js";
import Hotkeys from "../components/general/Hotkeys.vue";
import { APP_VERSION } from "../utils/changelog";
import { searchSections } from "../utils/sectionSearch";

// The contents' width docked beside the text, and the narrowest the text
// may then be (with the page's padding)
const DOCKED_WIDTH = 300;
const MIN_DOCKED_TEXT_WIDTH = 540;
// Maximized, Help is as wide as its text's line length (a little under
// other dialogs' 800px) plus the docked contents
const MAXIMIZED_WIDTH = 720 + DOCKED_WIDTH;
// How long the text is held in place after the docked contents are shown or
// hidden: longer than the drawer takes to slide
const HOLD_READING_MS = 500;
// Where it's remembered that the docked contents were hidden
const CONTENTS_HIDDEN_KEY = "helpContentsHidden";
// How far below the header a heading may be and still be the one being read
const CURRENT_OFFSET = 16;
// How long typing pauses before Usage is searched
const SEARCH_DELAY = 200;

// An element's top in the page layout, ignoring scrolling and transforms
const layoutTop = (element) => {
  let top = 0;
  for (; element; element = element.offsetParent) {
    top += element.offsetTop;
  }
  return top;
};

export default {
  name: "Help",
  components: { Hotkeys },
  data() {
    return {
      about: "",
      usage: "",
      // Each searchable tab's own query
      queries: { usage: "", hotkeys: "" },
      // The query Usage shows the results of, once typing pauses
      usageQuery: "",
      // The ids of the headings Usage shows, or null with no query
      shownIds: null,
      toc: null,
      // The dialog's width
      layoutWidth: 0,
      // The heading being read: the last one at or above the top of the
      // scroll area
      currentId: null,
      // Whether the contents drawer is open over the text, and how far down
      // it starts, under the header
      drawer: false,
      drawerTop: 0,
      // Whether the contents show while docked beside the text, as last left
      dockedOpen: LocalStorage.getItem(CONTENTS_HIDDEN_KEY) !== true,
    };
  },
  computed: {
    section: {
      get() {
        return this.$route.params.section || "about";
      },
      // Switched by a click: not focusing the search, whatever the hotkey
      // that opened Help asked for
      set(section) {
        this.$router.replace({ params: { section, focusSearch: undefined } });
      },
    },
    searchable() {
      return this.section in this.queries;
    },
    query: {
      get() {
        return this.searchable ? this.queries[this.section] : "";
      },
      set(query) {
        if (this.searchable) {
          this.queries[this.section] = query || "";
        }
      },
    },
    // The contents, of only the sections shown
    shownToc() {
      const shownIds = this.shownIds;
      if (!this.toc) {
        return [];
      }
      if (!shownIds) {
        return this.toc;
      }
      const filter = (items) =>
        (items || [])
          .filter((item) => shownIds.has(item.id))
          .map((item) => ({ ...item, children: filter(item.children) }));
      return filter(this.toc);
    },
    // Each heading in the contents, in order, with how deep it is
    tocEntries() {
      const entries = [];
      const add = (items, depth) => {
        (items || []).forEach((item) => {
          entries.push({ id: item.id, label: item.label, depth });
          add(item.children, depth + 1);
        });
      };
      add(this.shownToc, 0);
      return entries;
    },
    // Whether the contents fit beside the text: then they're docked there,
    // and stay open until hidden with the button. Measured on the whole dialog, which docking doesn't
    // change, so it can't go back and forth.
    docked() {
      return this.layoutWidth >= MIN_DOCKED_TEXT_WIDTH + DOCKED_WIDTH;
    },
    // Whether the contents are showing, docked or over the text
    contentsOpen() {
      return this.docked ? this.dockedOpen : this.drawer;
    },
    maximizedMaxWidth() {
      return MAXIMIZED_WIDTH;
    },
    // Most of a phone's width, never all of it, so the scrim shows beside
    // it; no wider than reads well on a wider dialog
    drawerWidth() {
      return this.docked
        ? DOCKED_WIDTH
        : Math.round(Math.min(320, this.layoutWidth * 0.85)) || DOCKED_WIDTH;
    },
  },
  methods: {
    onLayoutResize({ width }) {
      this.layoutWidth = width;
    },
    onResize() {
      this.measure();
    },
    // Usage's document rendered, anew on each visit to the tab. Its ref is
    // registered only after this first emit, so read it on the next tick.
    onTOC(toc) {
      // Rendered anew, the document has no search applied
      this.usageQuery = "";
      this.shownIds = null;
      this.$nextTick(() => {
        const markdown = this.$refs.usageMarkdown;
        if (!markdown) {
          return;
        }
        this.toc = markdown.makeTree(toc);
        this.$nextTick(() => {
          this.measure();
          this.searchUsage();
        });
      });
    },
    measure() {
      const target = this.getScroller();
      if (target) {
        const header = target
          .closest(".q-layout-container")
          .querySelector(".q-header");
        this.headerHeight = header ? header.offsetHeight : 0;
        // Where each heading is in the scroll area, kept for updateCurrent
        // so scrolling doesn't measure them
        const top = layoutTop(target);
        this.headingTops = this.tocEntries
          .map(({ id }) => {
            const element = document.getElementById(id);
            return element ? { id, top: layoutTop(element) - top } : null;
          })
          .filter(Boolean);
        this.watchScroll(target);
        this.updateCurrent();
      }
    },
    watchScroll(target) {
      if (this.scrollTarget === target) {
        return;
      }
      this.unwatchScroll();
      this.scrollTarget = target;
      this.onScroll = () => {
        if (!this.scrollFrame) {
          this.scrollFrame = requestAnimationFrame(() => {
            this.scrollFrame = null;
            this.updateCurrent();
          });
        }
      };
      target.addEventListener("scroll", this.onScroll, { passive: true });
    },
    unwatchScroll() {
      if (this.scrollTarget) {
        this.scrollTarget.removeEventListener("scroll", this.onScroll);
        this.scrollTarget = null;
      }
      if (this.scrollFrame) {
        cancelAnimationFrame(this.scrollFrame);
        this.scrollFrame = null;
      }
    },
    // The heading being read, from the cached heading positions
    updateCurrent() {
      const target = this.scrollTarget;
      const headings = this.headingTops;
      if (!target || !headings || !headings.length) {
        return;
      }
      const scrollTop = target.scrollTop;
      // Just chosen from the contents, and not scrolled since: that one,
      // even where the page can't scroll it all the way up
      if (this.chosen && Math.abs(scrollTop - this.chosen.scrollTop) < 2) {
        this.currentId = this.chosen.id;
        return;
      }
      this.chosen = null;
      let line = scrollTop + (this.headerHeight || 0) + CURRENT_OFFSET;
      // At the end, the last sections can't reach the top: the last heading
      // in view is the one being read
      if (
        scrollTop > 0 &&
        scrollTop + target.clientHeight >= target.scrollHeight - 2
      ) {
        line = scrollTop + target.clientHeight - CURRENT_OFFSET;
      }
      // Above the first heading, the first one
      let current = headings[0];
      for (const heading of headings) {
        if (heading.top > line) {
          break;
        }
        current = heading;
      }
      this.currentId = current.id;
    },
    // Scroll a list so its current entry is in view, without scrolling the
    // page: centered, or only if it's out of view
    showCurrentIn(list, center = true) {
      const entry =
        list && this.currentId
          ? list.querySelector(`[data-toc-id="${this.currentId}"]`)
          : null;
      if (!entry || list.scrollHeight <= list.clientHeight) {
        return;
      }
      const top = layoutTop(entry) - layoutTop(list);
      const bottom = top + entry.offsetHeight;
      if (
        center ||
        top < list.scrollTop ||
        bottom > list.scrollTop + list.clientHeight
      ) {
        list.scrollTop = top - (list.clientHeight - entry.offsetHeight) / 2;
      }
    },
    // Show only the sections of Usage that match its query
    searchUsage() {
      const query = this.queries.usage.trim();
      const markdown = this.$refs.usageMarkdown && this.$refs.usageMarkdown.$el;
      if (query === this.usageQuery || !markdown || !this.toc) {
        return;
      }
      // Cleared, the reader stays at the section they were reading
      const current = query ? null : this.currentId;
      this.usageQuery = query;
      this.shownIds = searchSections(markdown, query);
      this.chosen = null;
      this.$nextTick(() => {
        this.measure();
        if (current) {
          this.tocScroll(current);
        } else {
          const target = this.getScroller();
          if (target) {
            scroll.setScrollPosition(target, 0);
          }
        }
      });
    },
    // The drawer's own scroll area
    drawerScroller() {
      return this.$refs.drawer
        ? this.$refs.drawer.$el.querySelector(".q-drawer__content")
        : null;
    },
    onDrawerInput(open) {
      if (!this.docked) {
        this.drawer = open;
      }
    },
    // Opening: scrolled to the current entry before it slides in, and, over
    // the text, Escape closes it rather than the dialog
    beforeShowDrawer() {
      this.showCurrentIn(this.drawerScroller());
      if (!this.docked) {
        this.registerEscape();
      }
    },
    registerEscape() {
      EscapeKey.pop(this);
      EscapeKey.register(this, () => {
        this.drawer = false;
      });
    },
    // Opened over the text, focus moves to its current entry
    focusDrawer() {
      // Docked, or closed again before it finished opening
      if (this.docked || !this.drawer) {
        return;
      }
      const scroller = this.drawerScroller();
      const entry =
        scroller &&
        (scroller.querySelector("[aria-current]") ||
          scroller.querySelector(".q-item"));
      if (entry) {
        entry.focus({ preventScroll: true });
      }
    },
    // Closed, focus goes back to the button, if it's still there
    afterHideDrawer() {
      EscapeKey.pop(this);
      const button = this.$refs.contentsBtn;
      const scroller = this.drawerScroller();
      if (
        button &&
        (!document.activeElement ||
          document.activeElement === document.body ||
          (scroller && scroller.contains(document.activeElement)))
      ) {
        button.$el.focus();
      }
    },
    onShow() {
      this.shown = true;
      if (this.$route.params.focusSearch) {
        this.focusSearch();
      }
    },
    // Opened by its hotkey onto a searchable tab: the search field takes
    // focus, with its text selected so typing replaces it
    focusSearch() {
      this.$nextTick(() => {
        const field = this.$refs.search;
        if (!this.searchable || !field) {
          return;
        }
        const input = field.$el.querySelector("input");
        if (input) {
          input.focus({ preventScroll: true });
          input.select();
        }
      });
    },
    // Whether the search field has focus
    isSearchFocused() {
      const field = this.$refs.search;
      return Boolean(field && field.$el.contains(document.activeElement));
    },
    // Escape in the search field clears it first, before it closes the
    // drawer or the dialog: kept from Quasar's Escape handling, which
    // listens for it on the window
    onSearchEscape(event) {
      if (this.query) {
        event.stopPropagation();
        this.query = "";
      }
    },
    toggleDrawer() {
      if (this.docked) {
        this.holdReading();
        this.dockedOpen = !this.dockedOpen;
        // Remembered for the next time Help opens
        try {
          if (this.dockedOpen) {
            LocalStorage.remove(CONTENTS_HIDDEN_KEY);
          } else {
            LocalStorage.set(CONTENTS_HIDDEN_KEY, true);
          }
        } catch (error) {
          // Storage full or blocked: it's remembered until Help closes
        }
        return;
      }
      if (!this.drawer) {
        const header = document.querySelector("#help-dialog .q-header");
        this.drawerTop = header ? header.offsetHeight : 0;
      }
      this.drawer = !this.drawer;
    },
    // The docked contents shown or hidden, the text gets wider or narrower
    // and wraps anew: keep what's being read where it is, by holding the
    // first block in view at its place as the text settles
    holdReading() {
      const target = this.getScroller();
      const markdown = this.$refs.usageMarkdown;
      if (!target || !markdown) {
        return;
      }
      const top = () => target.getBoundingClientRect().top;
      const edge = top() + this.headerHeight;
      const anchor = [
        ...markdown.$el.querySelectorAll("h1,h2,h3,h4,h5,h6,p,li,pre,tr"),
      ].find((element) => {
        const box = element.getBoundingClientRect();
        return box.height && box.bottom > edge;
      });
      if (!anchor) {
        return;
      }
      const offset = anchor.getBoundingClientRect().top - top();
      const until = performance.now() + HOLD_READING_MS;
      cancelAnimationFrame(this.holdFrame);
      const hold = () => {
        const moved = anchor.getBoundingClientRect().top - top() - offset;
        if (Math.abs(moved) >= 0.5) {
          target.scrollTop += moved;
        }
        if (performance.now() < until) {
          this.holdFrame = requestAnimationFrame(hold);
        }
      };
      this.holdFrame = requestAnimationFrame(hold);
    },
    // Docked, it stays as it is
    chooseFromDrawer(id) {
      this.tocScroll(id);
      if (!this.docked) {
        this.drawer = false;
      }
    },
    // The dialog's scroll area. Not scroll.getScrollTarget, which finds the
    // tab panel (also a .scroll) instead.
    getScroller() {
      return this.$refs.help ? this.$refs.help.closest(".scroll") : null;
    },
    tocScroll(id) {
      const target = this.getScroller();
      const element = document.getElementById(id);
      if (!target || !element) {
        return;
      }
      if (this.shownToc.length && id === this.shownToc[0].id) {
        // The first heading is the top of the page
        scroll.setScrollPosition(target, 0);
      } else {
        // The header overlaps the scroll area, so stop below it. Layout
        // offsets, unlike client rects, ignore the dialog's show transition.
        const header = target
          .closest(".q-layout-container")
          .querySelector(".q-header");
        scroll.setScrollPosition(
          target,
          layoutTop(element) -
            layoutTop(target) -
            (header ? header.offsetHeight : 0)
        );
      }
      // The chosen heading is the one being read, wherever the page stopped
      this.chosen = { id, scrollTop: target.scrollTop };
      this.currentId = id;
    },
  },
  watch: {
    // Switched to another tab by its hotkey, once open
    $route(route) {
      if (this.shown && route.params.focusSearch) {
        this.focusSearch();
      }
    },
    // Searched once typing pauses, and at once when cleared
    "queries.usage"(query) {
      if (query.trim()) {
        this.debouncedSearchUsage();
      } else {
        this.debouncedSearchUsage.cancel();
        this.searchUsage();
      }
    },
    // Another tab: no drawer, which goes without a hide event, so its
    // Escape handler goes here; and no search of Usage still to come
    section() {
      this.drawer = false;
      EscapeKey.pop(this);
      this.debouncedSearchUsage.cancel();
    },
    // Nothing left to list: no drawer over the text
    "tocEntries.length"(length) {
      if (!length) {
        this.drawer = false;
      }
    },
    // Docked, it's open until hidden with the button, and Escape is the
    // dialog's again; undocked, it closes
    docked(docked) {
      this.drawer = false;
      if (docked) {
        EscapeKey.pop(this);
      }
    },
    "$q.screen.height"() {
      this.$nextTick(this.measure);
    },
    // Docked, the contents keep the current heading in view
    currentId() {
      if (this.docked) {
        this.$nextTick(() => this.showCurrentIn(this.drawerScroller(), false));
      }
    },
  },
  beforeDestroy() {
    cancelAnimationFrame(this.holdFrame);
    EscapeKey.pop(this);
    this.unwatchScroll();
    this.debouncedSearchUsage.cancel();
  },
  created() {
    this.debouncedSearchUsage = debounce(this.searchUsage, SEARCH_DELAY);
    import(`../i18n/${this.$i18n.locale}/about.md`)
      .then((about) => {
        this.about = about.default.replace(/\{\{VERSION\}\}/g, APP_VERSION);
      })
      .catch((error) => {
        console.log(error);
        import(`../i18n/${this.$i18n.fallbackLocale}/about.md`).then(
          (about) => {
            this.about = about.default.replace(/\{\{VERSION\}\}/g, APP_VERSION);
          }
        );
      });
    import(`../i18n/${this.$i18n.locale}/usage.md`)
      .then((usage) => {
        this.usage = usage.default;
      })
      .catch((error) => {
        console.log(error);
        import(`../i18n/${this.$i18n.fallbackLocale}/usage.md`).then(
          (usage) => {
            this.usage = usage.default;
          }
        );
      });
  },
};
</script>

<style lang="scss">
#help-dialog .help-contents-btn--open {
  background-color: rgba(0, 0, 0, 0.15);
  body.accentDark & {
    background-color: rgba(255, 255, 255, 0.15);
  }
}

// Under the header and tabs, over the text
.help-contents--overlay .q-drawer,
.help-contents--overlay .q-drawer__backdrop {
  top: var(--help-contents-top, 0) !important;
}

// On the dialog's own `ui` colour, all the way down, not just behind its
// entries: the app's drawers use `panel`, which themes make see-through
.help-contents .q-drawer {
  background: var(--q-color-ui);
  @include surface-tint(isDark);
  color: var(--q-color-textDark);
  body.isDark & {
    color: var(--q-color-textLight);
  }

  .q-list {
    background: transparent;
  }

  .q-item {
    min-height: 32px;
    // The heading being read: tinted, with a bar in the primary colour, in
    // the drawer's own text colour, which reads on it in every theme
    &.q-item--active {
      color: inherit;
      background-color: var(--tint);
      box-shadow: inset 3px 0 0 var(--q-color-primary);
    }
  }
}

.help {
  .search-hidden {
    display: none !important;
  }

  mark.search-match {
    background-color: var(--q-color-primary);
    color: var(--q-color-textDark);
    body.primaryDark & {
      color: var(--q-color-textLight);
    }
    border-radius: 2px;
  }

  h6 {
    margin-top: 0;
    margin-bottom: 1em;
    ~ h6 {
      margin-top: 1.5em;
    }
  }

  a {
    color: $primary;
    color: var(--q-color-primary);
    border-bottom: none;
    white-space: nowrap;
    text-decoration: underline;
  }

  ul ul {
    padding-inline-start: 16px;
  }

  .q-markdown {
    max-width: 900px;
    margin: 0 auto;

    .q-markdown--link {
      &.q-markdown--link-external:after {
        content: "\F03CC";
        font-family: "Material Design Icons";
      }
    }

    .q-markdown--note--tip {
      float: right;
      width: 40%;
      margin-left: 1em;
    }
  }
}
</style>
