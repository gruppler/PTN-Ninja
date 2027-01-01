<template>
  <large-dialog
    ref="dialog"
    :value="true"
    content-class="settings-dialog"
    view="hHh Lpr fFf"
    @show="onShow"
    v-bind="$attrs"
  >
    <template v-slot:header>
      <dialog-header icon="settings">
        <template v-if="narrow && showCategory && !searching" v-slot:avatar>
          <q-btn @click="back" icon="arrow_back" dense flat>
            <hint>{{ $t("Back") }}</hint>
          </q-btn>
        </template>
        {{
          narrow && showCategory && !searching
            ? $t(category.label)
            : $t("Settings")
        }}
      </dialog-header>
      <div class="row no-wrap">
        <contents-button
          v-if="hasContents"
          ref="contentsBtn"
          :open="contentsOpen"
          controls="settings-contents"
          @click="$refs.contents.toggle()"
        />
        <q-input
          ref="search"
          class="col"
          v-model="query"
          :placeholder="$t('settings.Search Settings')"
          :dark="$store.state.ui.theme.accentDark"
          clearable
          filled
          square
          dense
        >
          <template v-slot:prepend>
            <q-icon name="search" />
          </template>
        </q-input>
      </div>
    </template>

    <!-- The categories and their sections: beside the settings on a wide
    screen, over them on a narrow one -->
    <contents-drawer
      v-if="hasContents"
      id="settings-contents"
      ref="contents"
      v-model="contentsOpen"
      :docked="!narrow"
      :width="contentsWidth"
      storage-key="settingsContentsHidden"
      @restore-focus="focusContentsButton"
    >
      <q-list class="settings-categories">
        <template v-for="c in categories">
          <q-item
            :key="c.id"
            :data-category="c.id"
            :active="c.id === category.id"
            :aria-current="c.id === category.id ? 'true' : null"
            @click="chooseCategory(c.id)"
            clickable
            v-ripple
          >
            <q-item-section avatar>
              <q-icon :name="c.icon" />
            </q-item-section>
            <q-item-section>
              <q-item-label>{{ $t(c.label) }}</q-item-label>
            </q-item-section>
          </q-item>
          <!-- A category's sections, when it has several: the selected
          category's beside the settings, every category's over them -->
          <smooth-reflow v-if="c.sections.length > 1" :key="c.id + '-sections'">
            <template v-if="narrow || c.id === category.id">
              <q-item
                v-for="s in c.sections"
                :key="c.id + '/' + s.id"
                :data-section-link="c.id + '/' + s.id"
                :active="currentSection === c.id + '/' + s.id"
                @click="chooseSection(c.id, s.id)"
                class="settings-section-link"
                clickable
                dense
                v-ripple
              >
                <q-item-section>
                  <q-item-label>{{ $t(s.label) }}</q-item-label>
                </q-item-section>
              </q-item>
            </template>
          </smooth-reflow>
        </template>
      </q-list>
    </contents-drawer>

    <div v-if="searching" class="settings-category settings-results">
      <div
        v-for="(group, index) in groups"
        :key="group.entry.id"
        :data-result="group.entry.id"
        class="settings-result"
      >
        <!-- One breadcrumb per run of results from the same section -->
        <template
          v-if="
            index === 0 || groups[index - 1].breadcrumb !== group.breadcrumb
          "
        >
          <q-separator v-if="index > 0" />
          <q-item-label class="settings-breadcrumb" header>
            {{ group.breadcrumb }}
          </q-item-label>
        </template>
        <setting-row :entry="group.entry" />
      </div>
      <q-item v-if="!groups.length">
        <q-item-section class="text-grey">
          {{ $t("settings.noResults", { query: searchQuery }) }}
        </q-item-section>
      </q-item>
    </div>

    <div v-else-if="showCategory" class="settings-category">
      <settings-section
        v-for="s in category.sections"
        :key="category.id + '/' + s.id"
        :category="category.id"
        :section="s.id"
      />
    </div>

    <!-- A narrow screen lists the categories until one is chosen -->
    <q-list v-else>
      <q-item
        v-for="c in categories"
        :key="c.id"
        :data-category="c.id"
        @click="selectCategory(c.id)"
        clickable
        v-ripple
      >
        <q-item-section avatar>
          <q-icon :name="c.icon" />
        </q-item-section>
        <q-item-section>
          <q-item-label>{{ $t(c.label) }}</q-item-label>
        </q-item-section>
        <q-item-section side>
          <q-icon name="forward" />
        </q-item-section>
      </q-item>
    </q-list>

    <template v-slot:footer>
      <settings-backup />
    </template>
  </large-dialog>
</template>

<script>
import { scroll } from "quasar";
import { debounce } from "lodash";
import { CATEGORIES, byId, entryState, search } from "../settings/registry";
import SettingsBackup from "../components/settings/SettingsBackup";

// An element's top in the page layout, ignoring scrolling and transforms
const layoutTop = (element) => {
  let top = 0;
  for (; element; element = element.offsetParent) {
    top += element.offsetTop;
  }
  return top;
};

export default {
  name: "Settings",
  components: { SettingsBackup },
  provide() {
    // Lets rows that list live data (e.g. engines) narrow to the search
    return { settingsQuery: () => this.searchQuery };
  },
  data() {
    return {
      categories: CATEGORIES,
      query: "",
      // The query as of 150 ms after the last keystroke
      searchQuery: "",
      // Whether the contents are showing, beside the settings or over them
      contentsOpen: false,
      // "category/section" at the top of the scroll area
      currentSection: null,
    };
  },
  created() {
    this.updateSearch = debounce((query) => {
      this.searchQuery = (query || "").trim();
    }, 150);
  },
  beforeDestroy() {
    this.updateSearch.cancel();
    this.unwatchScroll();
  },
  computed: {
    searching() {
      return Boolean(this.searchQuery);
    },
    // Search results as top-level entries, each with its children and a
    // breadcrumb. A group whose matches are all hidden is left out.
    groups() {
      if (!this.searching) {
        return [];
      }
      const results = search(this.searchQuery, this.$t.bind(this), {
        "analysis:activeBots": this.$store.state.analysis.botList.map(
          (bot) => bot.label
        ),
      });
      const state = (entry) =>
        entryState(
          this.$store.state,
          this.$store.getters["game/disabledOptions"],
          entry
        );
      return results
        .filter(({ entry }) => !entry.dependsOn)
        .filter((top) =>
          results.some(
            (r) =>
              !r.context &&
              !state(r.entry).hidden &&
              this.rootOf(r.entry) === top.entry
          )
        )
        .map(({ entry }) => {
          const category = CATEGORIES.find((c) => c.id === entry.category);
          const section = category.sections.find((s) => s.id === entry.section);
          return {
            entry,
            breadcrumb: `${this.$t(category.label)} › ${this.$t(
              section.label
            )}`,
          };
        });
    },
    narrow() {
      return this.$q.screen.lt.sm;
    },
    // The category in the route, if it exists
    routeCategory() {
      return CATEGORIES.find((c) => c.id === this.$route.params.category);
    },
    // The category shown, falling back to the first
    category() {
      return this.routeCategory || CATEGORIES[0];
    },
    // Narrow screens show the category list until a category is chosen
    showCategory() {
      return !this.narrow || Boolean(this.routeCategory);
    },
    // The contents list what a category's page shows: not search results,
    // nor a narrow screen's own list of the categories
    hasContents() {
      return this.showCategory && !this.searching;
    },
    // Beside the settings, as wide as the categories need; over them, most
    // of a phone's width, never all of it, so the scrim shows beside it
    contentsWidth() {
      return this.narrow
        ? Math.round(Math.min(320, this.$q.screen.width * 0.85))
        : 200;
    },
  },
  methods: {
    rootOf(entry) {
      while (entry.dependsOn) {
        entry = byId(entry.dependsOn);
      }
      return entry;
    },
    selectSection(category, section) {
      if (
        category === this.$route.params.category &&
        section === this.$route.params.section
      ) {
        this.scrollToSection();
      } else {
        this.$router.replace({
          name: "settings",
          params: { category, section },
        });
      }
    },
    // The section at the top of the scroll area, for the sub-item highlight
    updateCurrentSection() {
      const target = this.scrollTarget;
      const dialog = document.querySelector(".settings-dialog");
      if (!target || !dialog) {
        return;
      }
      const sections = [
        ...dialog.querySelectorAll(".settings-category [data-section]"),
      ];
      const header = dialog.querySelector(".q-header");
      // Layout offsets, unlike client rects, ignore the dialog's show
      // transition
      const line =
        layoutTop(target) +
        target.scrollTop +
        (header ? header.offsetHeight : 0) +
        16;
      let current = sections[0];
      sections.forEach((section) => {
        if (layoutTop(section) <= line) {
          current = section;
        }
      });
      this.currentSection = current ? current.dataset.section : null;
    },
    // Follow the scroll area to keep the highlight current
    watchScroll() {
      this.unwatchScroll();
      this.$nextTick(() => {
        const dialog = document.querySelector(".settings-dialog");
        const first = dialog && dialog.querySelector("[data-section]");
        if (!first) {
          return;
        }
        this.scrollTarget = scroll.getScrollTarget(first);
        this.onScroll = () => this.updateCurrentSection();
        this.scrollTarget.addEventListener("scroll", this.onScroll, {
          passive: true,
        });
        this.updateCurrentSection();
      });
    },
    unwatchScroll() {
      if (this.scrollTarget && this.onScroll) {
        this.scrollTarget.removeEventListener("scroll", this.onScroll);
      }
      this.scrollTarget = null;
    },
    selectCategory(id) {
      if (id !== this.$route.params.category) {
        this.$router.replace({ name: "settings", params: { category: id } });
      }
    },
    // From the contents, which close if they're over the settings
    chooseCategory(id) {
      this.selectCategory(id);
      this.$refs.contents.close();
    },
    chooseSection(category, section) {
      this.selectSection(category, section);
      this.$refs.contents.close();
    },
    // The contents closed, focus goes back to their button, if it's still
    // there
    focusContentsButton() {
      const button = this.$refs.contentsBtn;
      if (button) {
        button.$el.focus();
      }
    },
    back() {
      this.$router.replace({ name: "settings" });
    },
    onShow() {
      this.watchScroll();
      this.scrollToSection();
      // /settings/search opens the dialog with the search field focused
      if (this.$route.params.category === "search" && this.$refs.search) {
        this.$refs.search.focus();
      }
    },
    // Scroll to the route's section, or to the top without one
    scrollToSection() {
      const section = this.routeCategory && this.$route.params.section;
      this.$nextTick(() => {
        const dialog = document.querySelector(".settings-dialog");
        const first = dialog && dialog.querySelector("[data-section]");
        if (!first) {
          return;
        }
        const target = scroll.getScrollTarget(first);
        const element =
          section &&
          dialog.querySelector(
            `[data-section="${this.category.id}/${section}"]`
          );
        if (!element) {
          scroll.setScrollPosition(target, 0);
          return;
        }
        // The header overlaps the scroll area, so stop below it. Layout
        // offsets, unlike client rects, ignore the dialog's show transition.
        const header = dialog.querySelector(".q-header");
        scroll.setScrollPosition(
          target,
          layoutTop(element) -
            layoutTop(target) -
            (header ? header.offsetHeight : 0)
        );
      });
    },
  },
  watch: {
    query(value) {
      this.updateSearch(value);
    },
    "$route.params.category"() {
      this.scrollToSection();
      this.watchScroll();
    },
    "$route.params.section"() {
      this.scrollToSection();
    },
  },
};
</script>

<style lang="scss">
.settings-dialog {
  .settings-section-link {
    padding-left: 72px;
    min-height: 32px;
    font-size: 0.9em;
  }
  .settings-breadcrumb {
    padding-top: 8px;
  }
}
</style>
