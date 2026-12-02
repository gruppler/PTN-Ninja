<template>
  <large-dialog
    id="help-dialog"
    ref="dialog"
    :value="true"
    maximized-full-width
    v-bind="$attrs"
  >
    <template v-slot:header>
      <dialog-header icon="help" :title="$t('Help')">
        <template v-slot:buttons>
          <q-btn
            v-if="section === 'usage' && measured && !stickyToc"
            class="help-contents-btn"
            icon="toc"
            :aria-label="$t('Contents')"
            dense
            flat
          >
            <hint>{{ $t("Contents") }}</hint>
            <q-menu
              content-class="help-contents-menu"
              anchor="bottom right"
              self="top right"
              max-height="70vh"
              max-width="90vw"
              @show="showCurrentInMenu"
            >
              <q-list dense>
                <q-item
                  v-for="entry in tocEntries"
                  :key="entry.id"
                  :class="{ 'text-weight-bold': entry.depth === 0 }"
                  :inset-level="entry.depth * 0.5"
                  :active="entry.id === currentId"
                  :aria-current="entry.id === currentId ? 'true' : null"
                  :data-toc-id="entry.id"
                  @click="tocScroll(entry.id)"
                  clickable
                  v-close-popup
                >
                  <q-item-section>
                    <q-item-label>{{ entry.label }}</q-item-label>
                  </q-item-section>
                </q-item>
              </q-list>
            </q-menu>
          </q-btn>
        </template>
      </dialog-header>
      <q-tabs
        v-model="section"
        active-color="primary"
        indicator-color="primary"
        align="justify"
      >
        <q-tab name="about" icon="info" :label="$t('About')" />
        <q-tab name="usage" icon="help" :label="$t('Usage')" />
        <q-tab name="hotkeys" icon="keyboard" :label="$t('Hotkeys')" />
      </q-tabs>
      <smooth-reflow>
        <q-input
          v-show="section === 'hotkeys'"
          v-model="filter"
          class="col-grow"
          clearable
          filled
          square
          dense
          :dark="$store.state.ui.theme.accentDark"
        >
          <template v-slot:prepend>
            <q-icon name="search" />
          </template>
        </q-input>
      </smooth-reflow>
    </template>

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
          <!-- Beside the text when there's room for it, else at its top -->
          <component
            v-if="toc"
            :is="stickyToc ? 'q-page-sticky' : 'div'"
            v-bind="
              stickyToc ? { position: 'top-left', offset: stickyOffset } : null
            "
          >
            <ul
              ref="toc"
              class="toc"
              :class="{ 'toc--sticky': stickyToc }"
              :style="stickyToc ? { maxHeight: stickyMaxHeight + 'px' } : null"
            >
              <li v-for="parent in toc" :key="parent.id">
                <a
                  :href="$route.path + '#' + parent.id"
                  :class="{ highlight: parent.id === currentId }"
                  :aria-current="parent.id === currentId ? 'true' : null"
                  :data-toc-id="parent.id"
                  @click.prevent="tocScroll(parent.id)"
                  >{{ parent.label }}</a
                >
                <ul v-if="parent.children.length">
                  <li v-for="child in parent.children" :key="child.id">
                    <a
                      :href="$route.path + '#' + child.id"
                      :class="{ highlight: child.id === currentId }"
                      :aria-current="child.id === currentId ? 'true' : null"
                      :data-toc-id="child.id"
                      @click.prevent="tocScroll(child.id)"
                      >{{ child.label }}</a
                    >
                    <ul v-if="child.children && child.children.length">
                      <li
                        v-for="grandchild in child.children"
                        :key="grandchild.id"
                      >
                        <a
                          :href="$route.path + '#' + grandchild.id"
                          :class="{ highlight: grandchild.id === currentId }"
                          :aria-current="
                            grandchild.id === currentId ? 'true' : null
                          "
                          :data-toc-id="grandchild.id"
                          @click.prevent="tocScroll(grandchild.id)"
                          >{{ grandchild.label }}</a
                        >
                      </li>
                    </ul>
                  </li>
                </ul>
              </li>
            </ul>
          </component>
          <q-markdown
            ref="markdown"
            :src="usage"
            class="text-selectable"
            no-heading-anchor-links
            toc
            @data="onTOC"
          />
          <q-resize-observer @resize="onResize" />
        </q-tab-panel>

        <q-tab-panel name="hotkeys">
          <q-markdown ref="markdown" no-heading-anchor-links>{{
            $t("Hotkeys") + "\n==="
          }}</q-markdown>
          <Hotkeys ref="hotkeys" v-model="filter" />
        </q-tab-panel>
      </q-tab-panels>
    </div>
  </large-dialog>
</template>

<script>
import { scroll } from "quasar";
import Hotkeys from "../components/general/Hotkeys.vue";
import { APP_VERSION } from "../utils/changelog";

// The text's width (.q-markdown's max-width), and the space between it and
// the contents beside it
const TEXT_WIDTH = 900;
const TOC_GAP = 32;
// Room for the contents' bullets
const TOC_INDENT = 16;
// How far below the header a heading may be and still be the one being read
const CURRENT_OFFSET = 16;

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
      filter: "",
      toc: null,
      // The Usage page's width, and the contents' own width
      width: 0,
      tocWidth: 0,
      // The height of the scroll area below the header
      viewHeight: 0,
      // The heading being read: the last one at or above the top of the
      // scroll area
      currentId: null,
    };
  },
  computed: {
    section: {
      get() {
        return this.$route.params.section || "about";
      },
      set(section) {
        this.$router.replace({ params: { section } });
      },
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
      add(this.toc, 0);
      return entries;
    },
    // Until the page and its contents have been measured, whether the
    // contents fit beside the text isn't known
    measured() {
      return this.width > 0 && this.tocWidth > 0;
    },
    // Whether the contents fit beside the text, on either side of it, so
    // the text stays centered. Otherwise they sit at the top of the text,
    // and the header's Contents button reaches them from anywhere.
    stickyToc() {
      return (
        this.tocWidth > 0 &&
        this.width >= TEXT_WIDTH + 2 * (this.tocWidth + TOC_GAP)
      );
    },
    stickyOffset() {
      return [
        Math.max(0, (this.width - TEXT_WIDTH) / 2 - this.tocWidth - TOC_GAP),
        12,
      ];
    },
    stickyMaxHeight() {
      return Math.max(0, this.viewHeight - 24);
    },
  },
  methods: {
    onResize({ width }) {
      this.width = width;
      this.measure();
    },
    onTOC(toc) {
      if (this.$refs.markdown) {
        this.toc = this.$refs.markdown.makeTree(toc);
        this.$nextTick(this.measure);
      }
    },
    measure() {
      const toc = this.$refs.toc;
      // Its widest line, plus the room its bullets take. The same either
      // way it's laid out (its margin at the top of the text, its padding
      // beside it), so where it goes doesn't change what it needs.
      if (toc) {
        const padding = parseFloat(getComputedStyle(toc).paddingLeft) || 0;
        this.tocWidth = toc.scrollWidth - padding + TOC_INDENT;
      }
      const target = this.getScroller();
      if (target) {
        const header = target
          .closest(".q-layout-container")
          .querySelector(".q-header");
        this.viewHeight =
          target.clientHeight - (header ? header.offsetHeight : 0);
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
    showCurrentInMenu() {
      this.showCurrentIn(document.querySelector(".help-contents-menu"));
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
      if (this.toc && this.toc.length && id === this.toc[0].id) {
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
    "$q.screen.height"() {
      this.$nextTick(this.measure);
    },
    // Beside the text, the contents keep the current heading in view
    currentId() {
      if (this.stickyToc) {
        this.$nextTick(() => this.showCurrentIn(this.$refs.toc, false));
      }
    },
  },
  beforeDestroy() {
    this.unwatchScroll();
  },
  created() {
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
.help-contents-menu.q-menu .q-item {
  min-height: 32px;
  // The heading being read: tinted, with a bar in the primary colour, and
  // in the menu's own text colour, which reads on it in every theme
  &.q-item--active {
    color: inherit !important;
    background-color: rgba(0, 0, 0, 0.1);
    box-shadow: inset 3px 0 0 var(--q-color-primary);
    body.accentDark & {
      background-color: rgba(255, 255, 255, 0.12);
    }
  }
}

.help {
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

  .toc {
    float: left;
    position: relative;
    z-index: 1;
    padding-left: 0;
    margin-left: 16px;
    margin-right: 1em;

    font-weight: bold;

    ul {
      font-weight: normal;
    }

    // The heading being read
    a.highlight {
      padding: 0 4px;
      margin: 0 -4px;
      box-shadow: inset 3px 0 0 var(--q-color-primary);
    }
  }

  // Beside the text, in the space to its left
  .toc--sticky {
    float: none;
    margin: 0;
    padding-left: 16px;
    overflow-y: auto;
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

    .q-markdown--note {
      clear: left;
    }

    .q-markdown--note--tip {
      float: right;
      width: 40%;
      margin-left: 1em;
    }
  }
}
</style>
