<template>
  <large-dialog
    ref="dialog"
    :value="true"
    @before-hide="restore"
    @show="onShow"
    :content-class="{
      seethrough,
      disablePointerEvents,
      'theme-config non-selectable': true,
    }"
    :no-backdrop-dismiss="!isSaved || seethrough"
    view="hHh Lpr fFf"
    v-bind="$attrs"
  >
    <template v-slot:header>
      <dialog-header icon="color" :title="$t('Theme')">
        <template v-slot:buttons>
          <q-btn
            icon="visibility_off"
            @mousedown="hide"
            @mouseup="unhide"
            @touchstart="hide"
            @touchend="unhide"
            @click.right.prevent.stop
            v-touch-pan.mouse.preserveCursor.prevent="unhide"
            v-ripple="false"
            dense
            flat
          />
          <contents-button
            ref="contentsBtn"
            :open="contentsOpen"
            controls="theme-contents"
            @click="$refs.contents.toggle()"
          />
        </template>
      </dialog-header>
    </template>

    <!-- The sections: beside them on a wide screen, over them on a narrow
    one -->
    <contents-drawer
      id="theme-contents"
      ref="contents"
      v-model="contentsOpen"
      :docked="!narrow"
      :width="contentsWidth"
      storage-key="themeContentsHidden"
      @restore-focus="focusContentsButton"
    >
      <q-list>
        <q-item
          v-for="section in sections"
          :key="section.id"
          :data-section-link="section.id"
          :active="section.id === currentSection"
          :aria-current="section.id === currentSection ? 'location' : null"
          @click="chooseSection(section.id)"
          clickable
          v-ripple
        >
          <q-item-section avatar>
            <q-icon :name="section.icon" />
            <q-icon
              v-if="section.icon2"
              :name="section.icon2"
              class="absolute"
            />
          </q-item-section>
          <q-item-section>
            <q-item-label>{{ section.label }}</q-item-label>
          </q-item-section>
        </q-item>
      </q-list>
    </contents-drawer>

    <q-list ref="body" class="theme-sections">
      <!-- Theme -->
      <div class="settings-section" data-section="theme">
        <ThemeSelector
          :value="initialThemeID"
          @input="selectTheme"
          filled
          square
        />

        <q-input
          :label="$t('Name')"
          :error="!isValid"
          v-model.trim="theme.name"
          :maxlength="maxNameLength"
          hide-bottom-space
          item-aligned
          clearable
          filled
        >
          <template v-slot:prepend>
            <q-icon name="file" />
          </template>
        </q-input>

        <ImportButton
          :label="$t('Import')"
          :placeholder="$t('hint.pasteThemeCode')"
          :handler="importTheme"
        />
      </div>

      <!-- Colors: the few the rest follow, and the theme's harmony -->
      <div class="settings-section" data-section="colors">
        <q-separator class="settings-section-separator" />
        <q-item-label class="settings-section-header" header>
          {{ $t("Colors") }}
        </q-item-label>
        <!-- The relationships to the primary colour that the hues of the
             colours left to the theme lean towards -->
        <q-select
          data-harmonies="theme"
          :value="theme.harmonies || []"
          @input="setHarmonies"
          :options="harmonyOptions"
          :label="$t('Color Harmony')"
          :hint="$t('hint.colorHarmony')"
          style="padding-bottom: 2.5em"
          behavior="menu"
          transition-show="none"
          transition-hide="none"
          emit-value
          map-options
          multiple
          use-chips
          clearable
          item-aligned
          filled
        >
          <template v-slot:prepend>
            <q-icon name="color" />
          </template>
          <!-- Each harmony with the colours it would bring -->
          <template v-slot:option="scope">
            <q-item
              v-bind="scope.itemProps"
              v-on="scope.itemEvents"
              role="option"
              :aria-selected="scope.selected ? 'true' : 'false'"
            >
              <q-item-section>
                <q-item-label>{{ scope.opt.label }}</q-item-label>
              </q-item-section>
              <q-item-section side>
                <div class="harmony-preview row no-wrap">
                  <span
                    v-for="(hex, i) in scope.opt.preview"
                    :key="i"
                    :style="{ background: hex }"
                  />
                </div>
              </q-item-section>
            </q-item>
          </template>
        </q-select>
        <q-input
          v-for="key in primaryKeys"
          :key="key"
          :data-color="key"
          :label="$t('theme.' + key)"
          :value="theme.colors[key]"
          :rules="['anyColor']"
          @input="setColor(key, $event)"
          hide-bottom-space
          item-aligned
          filled
        >
          <template v-slot:prepend>
            <q-icon name="color" />
          </template>

          <template v-slot:append>
            <ColorPicker
              :label="$t('theme.' + key)"
              :value="theme.colors[key]"
              :palette="palette"
              :harmony-hues="themeHues"
              @input="setColor(key, $event)"
              @before-show="hide(true)"
              @before-hide="unhide"
              round
            />
          </template>
        </q-input>
      </div>

      <!-- The rest, by section: each Automatic, its colours left to the
           theme, or Custom, each shown, and left to the theme until it's
           set -->
      <div
        v-for="section in colorSections"
        :key="section.id"
        class="settings-section"
        :data-section="section.id"
        :data-mode="sectionModes[section.id]"
      >
        <q-separator class="settings-section-separator" />
        <div class="row items-center no-wrap">
          <q-item-label class="settings-section-header col" header>
            {{ section.label }}
          </q-item-label>
          <q-btn-toggle
            :data-section-mode="section.id"
            :value="sectionModes[section.id]"
            @input="setSectionMode(section.id, $event)"
            :options="modeOptions"
            class="theme-section-mode q-mr-md"
            toggle-color="primary"
            unelevated
            no-caps
            dense
          />
        </div>

        <!-- What shapes the board, the pieces and the rings, in either mode -->
        <template v-if="section.id === 'board'">
          <q-select
            :label="$t('Board Style')"
            v-model="theme.boardStyle"
            @input="preview"
            :options="boardStyles"
            behavior="menu"
            :option-label="getText"
            transition-show="none"
            transition-hide="none"
            item-aligned
            filled
          />

          <q-item tag="label" v-ripple>
            <q-item-section>
              <q-item-label>{{ $t("Checker") }}</q-item-label>
            </q-item-section>
            <q-item-section side>
              <q-toggle v-model="theme.boardChecker" @input="preview" />
            </q-item-section>
          </q-item>
        </template>
        <template v-else-if="section.id === 'pieces'">
          <q-item>
            <q-item-section>
              {{ $t("Stone Border Width") }}
              <q-slider
                v-model="theme.vars['piece-border-width']"
                @input="preview"
                @pan="hideWhilePanning"
                :min="0"
                :max="4"
                :step="1"
                markers
                snap
                label
              />
            </q-item-section>
          </q-item>
        </template>
        <template v-else-if="section.id === 'rings'">
          <q-item tag="label" v-ripple>
            <q-item-section>
              <q-item-label>{{ $t("From Center") }}</q-item-label>
            </q-item-section>
            <q-item-section side>
              <q-toggle v-model="theme.fromCenter" @input="preview" />
            </q-item-section>
          </q-item>
          <q-item>
            <q-item-section>
              {{ $t("Rings") }}
              <q-slider
                :value="theme.rings"
                @input="
                  theme.rings = $event;
                  preview();
                "
                @pan="hideWhilePanning"
                :min="0"
                :max="4"
                :step="1"
                markers
                snap
                label
              />
            </q-item-section>
          </q-item>
          <q-item v-show="theme.rings > 0">
            <q-item-section>
              {{ $t("Opacity") }}
              <q-slider
                v-model="theme.vars['rings-opacity']"
                @input="preview()"
                @pan="hideWhilePanning"
                :min="0"
                :max="1"
                :step="0.01"
                :label-value="
                  Math.round(100 * theme.vars['rings-opacity']) + '%'
                "
                snap
                label
              />
            </q-item-section>
          </q-item>
        </template>
        <!-- PTN: a sample on each surface -->
        <template v-else-if="section.id === 'ptn'">
          <PtnPreview />
          <q-item>
            <q-item-section>
              {{ $t("Text Shadow") }}
              <q-slider
                v-model="theme.vars['ptn-shadow']"
                @input="preview()"
                :min="0"
                :max="1"
                :step="0.01"
                :label-value="Math.round(100 * theme.vars['ptn-shadow']) + '%'"
                snap
                label
              />
            </q-item-section>
          </q-item>
        </template>

        <!-- The harmonies its colours left to the theme follow, in place of
             the theme's -->
        <q-select
          :data-harmonies="section.id"
          :value="sectionHarmonies[section.id] || []"
          @input="setSectionHarmonies(section.id, $event)"
          :options="harmonyOptions"
          :label="$t('Harmony')"
          :hint="
            $t(
              section.id === 'rings'
                ? 'hint.ringHarmony'
                : 'hint.sectionHarmony'
            )
          "
          style="padding-bottom: 2.5em"
          behavior="menu"
          transition-show="none"
          transition-hide="none"
          emit-value
          map-options
          multiple
          use-chips
          clearable
          item-aligned
          filled
        >
          <template v-slot:prepend>
            <q-icon name="color" />
          </template>
          <!-- Each harmony with the colours it would bring -->
          <template v-slot:option="scope">
            <q-item
              v-bind="scope.itemProps"
              v-on="scope.itemEvents"
              role="option"
              :aria-selected="scope.selected ? 'true' : 'false'"
            >
              <q-item-section>
                <q-item-label>{{ scope.opt.label }}</q-item-label>
              </q-item-section>
              <q-item-section side>
                <div class="harmony-preview row no-wrap">
                  <span
                    v-for="(hex, i) in scope.opt.preview"
                    :key="i"
                    :style="{ background: hex }"
                  />
                </div>
              </q-item-section>
            </q-item>
          </template>
        </q-select>

        <template v-if="sectionModes[section.id] === 'custom'">
          <!-- The rings: as many as there are, and a way to turn them
               round -->
          <div v-if="section.id === 'rings'" class="row">
            <div class="col">
              <q-input
                v-for="key in section.keys"
                :key="key"
                v-show="theme.rings >= ringNumber(key)"
                :class="{ 'q-pr-none': theme.rings > 1 }"
                :data-color="key"
                :data-color-source="colorSource(key)"
                :label="$t('theme.' + key)"
                :value="theme.colors[key]"
                :rules="['anyColor']"
                @input="setColor(key, $event)"
                hide-bottom-space
                item-aligned
                filled
              >
                <template v-slot:prepend>
                  <q-icon name="color" />
                </template>

                <template v-slot:append>
                  <q-btn
                    v-if="colorSource(key) === 'custom'"
                    :data-auto-color="key"
                    icon="undo"
                    :aria-label="$t('Automatic')"
                    @click="resetColor(key)"
                    dense
                    flat
                    round
                  >
                    <hint>{{ $t("Automatic") }}</hint>
                  </q-btn>
                  <ColorPicker
                    :label="$t('theme.' + key)"
                    :value="theme.colors[key]"
                    :palette="palette"
                    :harmony-hues="sectionHues.rings"
                    @input="setColor(key, $event)"
                    @before-show="hide(true)"
                    @before-hide="unhide"
                    round
                  />
                </template>
              </q-input>
            </div>
            <q-btn
              v-show="theme.rings > 1"
              @click="invertRings"
              icon="swap_vert"
              stretch
              dense
              flat
            />
          </div>

          <!-- PTN: each colour, on each surface, as it reads there -->
          <template v-else-if="section.id === 'ptn'">
            <div
              v-for="surface in ptnSurfaces"
              :key="surface.id"
              :data-ptn-surface="surface.id"
            >
              <q-item-label class="theme-subheader" header>
                {{ surface.label }}
              </q-item-label>
              <q-input
                v-for="color in surface.colors"
                :key="color.key"
                :data-color="color.key"
                :data-color-source="colorSource(color.key)"
                :label="color.label"
                :value="theme.colors[color.key]"
                :rules="['anyColor']"
                :hint="
                  $t(colorSource(color.key) === 'auto' ? 'Automatic' : 'Custom')
                "
                @input="setColor(color.key, $event)"
                item-aligned
                filled
              >
                <template v-slot:prepend>
                  <div
                    class="theme-ptn-swatch"
                    :style="{
                      backgroundColor: surface.color,
                      color: theme.colors[color.key],
                    }"
                  >
                    {{ color.sample }}
                  </div>
                </template>

                <template v-slot:append>
                  <q-btn
                    v-if="colorSource(color.key) === 'custom'"
                    :data-auto-color="color.key"
                    icon="undo"
                    :aria-label="$t('Automatic')"
                    @click="resetColor(color.key)"
                    dense
                    flat
                    round
                  >
                    <hint>{{ $t("Automatic") }}</hint>
                  </q-btn>
                  <ColorPicker
                    :label="surface.label + ': ' + color.label"
                    :value="theme.colors[color.key]"
                    :palette="palette"
                    :harmony-hues="sectionHues.ptn"
                    @input="setColor(color.key, $event)"
                    round
                  />
                </template>
              </q-input>
            </div>
          </template>

          <!-- The interface, the pieces, the board -->
          <template v-else>
            <q-input
              v-for="key in section.keys"
              :key="key"
              :data-color="key"
              :data-color-source="colorSource(key)"
              :label="$t('theme.' + key)"
              :value="theme.colors[key]"
              :rules="['anyColor']"
              @input="setColor(key, $event)"
              hide-bottom-space
              item-aligned
              filled
            >
              <template v-slot:prepend>
                <q-icon name="color" />
              </template>

              <template v-slot:append>
                <q-btn
                  v-if="colorSource(key) === 'custom'"
                  :data-auto-color="key"
                  icon="undo"
                  :aria-label="$t('Automatic')"
                  @click="resetColor(key)"
                  dense
                  flat
                  round
                >
                  <hint>{{ $t("Automatic") }}</hint>
                </q-btn>
                <ColorPicker
                  :label="$t('theme.' + key)"
                  :value="theme.colors[key]"
                  :palette="palette"
                  :harmony-hues="sectionHues[section.id]"
                  @input="setColor(key, $event)"
                  @before-show="hide(true)"
                  @before-hide="unhide"
                  round
                />
              </template>
            </q-input>
          </template>
        </template>
        <q-item v-else-if="section.id === 'ptn'" dense>
          <q-item-section>
            <q-item-label caption>{{ $t("hint.ptnColors") }}</q-item-label>
          </q-item-section>
        </q-item>
      </div>
    </q-list>

    <template v-slot:footer>
      <q-card-actions align="right">
        <q-btn @click="reset" :label="$t('Reset')" :disable="isSaved" flat />
        <q-btn @click="share" :label="$t(canShare ? 'Share' : 'Copy')" flat />
        <div class="col-grow" />
        <q-btn :label="$t('Cancel')" color="primary" flat v-close-popup />
        <q-btn
          @click="save"
          :label="$t('Save')"
          color="primary"
          :text-color="
            isSaved ? 'primary' : theme.primaryDark ? 'textLight' : 'textDark'
          "
          :disable="!isValid || isSaved"
          :flat="isSaved"
          v-close-popup
        />
      </q-card-actions>
    </template>
  </large-dialog>
</template>

<script>
import ImportButton from "../components/controls/ImportButton";
import ThemeSelector from "../components/controls/ThemeSelector";
import ColorPicker from "../components/controls/ColorPicker";
import PtnPreview from "../components/PTN/PtnPreview";

import { scroll } from "quasar";
import { cloneDeep, debounce, isEqual, kebabCase, throttle } from "lodash";
import {
  BOARD_STYLES,
  PRIMARY_COLOR_IDS,
  HIDDEN_COLOR_IDS,
  SECTION_COLOR_KEYS,
  applyAutoColors,
  autoColorKeys,
  autoColors,
  computeFrom,
  computeMissing,
  customColorKeys,
  stripAutoPtnColors,
  themeForExport,
} from "../themes";
import {
  HARMONY_IDS,
  harmonyPreview,
  PTN_ROLE_IDS,
  PTN_SURFACE_IDS,
  THEME_SECTION_IDS,
  harmonyHues,
  ptnColorKey,
  ptnSurfaceColor,
} from "../utils/ptnColors";

const MAX_NAME_LENGTH = 16;

// The sections after Colors, in the order shown, each Automatic or Custom
const COLOR_SECTIONS = [
  { id: "interface", label: "Interface", icon: "ui" },
  { id: "pieces", label: "Pieces", icon: "flats1" },
  { id: "board", label: "Board", icon: "board" },
  { id: "rings", label: "Rings", icon: "ring1", icon2: "ring2" },
  { id: "ptn", label: "PTN", icon: "text" },
];

// What a PTN colour's swatch shows: a character it colours
const PTN_SAMPLES = {
  count: "3>",
  special: "S*",
  drops: "12",
  road: "R",
  flat: "F",
  loss: "0",
};

// An element's top in the page layout, ignoring scrolling and transforms
const layoutTop = (element) => {
  let top = 0;
  for (; element; element = element.offsetParent) {
    top += element.offsetTop;
  }
  return top;
};

export default {
  name: "ThemeConfig",
  components: { ImportButton, ThemeSelector, ColorPicker, PtnPreview },
  data() {
    const theme = cloneDeep(this.$store.state.ui.theme);
    return {
      maxNameLength: MAX_NAME_LENGTH,
      boardStyles: BOARD_STYLES,
      theme,
      initialThemeID: theme.id,
      initialTheme: cloneDeep(theme),
      palette: [],
      // Each section, Automatic ("auto") or Custom ("custom"): only while
      // the editor's open, as a section opens as Custom if the theme sets
      // any of its colours
      sectionModes: this.openingModes(theme),
      seethrough: false,
      disablePointerEvents: false,
      // Whether the contents are showing, beside the sections or over them
      contentsOpen: false,
      // The section at the top of the scroll area
      currentSection: "theme",
    };
  },
  computed: {
    themes() {
      return this.$store.getters["ui/themes"];
    },
    id() {
      return this.theme.isBuiltIn && this.isSaved
        ? this.theme.id
        : this.getID(this.theme.name || "");
    },
    narrow() {
      return this.$q.screen.lt.sm;
    },
    // Beside the sections, as wide as their names need; over them, most of
    // a phone's width, never all of it, so the scrim shows beside it
    contentsWidth() {
      return this.narrow
        ? Math.round(Math.min(320, this.$q.screen.width * 0.85))
        : 180;
    },
    // The few colours the rest follow
    primaryKeys() {
      return PRIMARY_COLOR_IDS.filter((key) => key in this.theme.colors);
    },
    // The sections after Colors, each with the colours it shows in Custom.
    // A colour the theme has that none of them lists is shown with the
    // interface's.
    colorSections() {
      const has = (key) => key in this.theme.colors;
      const elsewhere = [
        ...PRIMARY_COLOR_IDS,
        ...HIDDEN_COLOR_IDS,
        ...Object.values(SECTION_COLOR_KEYS).flat(),
      ];
      const others = Object.keys(this.theme.colors).filter(
        (key) => !elsewhere.includes(key)
      );
      return COLOR_SECTIONS.map((section) => ({
        ...section,
        label: this.$t(section.label),
        keys: SECTION_COLOR_KEYS[section.id]
          .filter(has)
          .concat(section.id === "interface" ? others : []),
      }));
    },
    // The sections, as the contents list them
    sections() {
      return [
        { id: "theme", label: this.$t("Theme"), icon: "color" },
        { id: "colors", label: this.$t("Colors"), icon: "color" },
        ...this.colorSections.map(({ id, label, icon, icon2 }) => ({
          id,
          label,
          icon,
          icon2,
        })),
      ];
    },
    modeOptions() {
      return [
        { label: this.$t("Automatic"), value: "auto" },
        { label: this.$t("Custom"), value: "custom" },
      ];
    },
    // What the colours left to the theme would be: derived, or picked
    autoValues() {
      return autoColors(this.theme);
    },
    // The colours left to the theme, until they're set
    autoKeys() {
      return autoColorKeys(this.theme, this.autoValues);
    },
    // Each surface PTN is drawn on, with its colours
    ptnSurfaces() {
      return PTN_SURFACE_IDS.map((surface) => ({
        id: surface,
        label: this.$t("theme.ptnOn" + surface),
        color: ptnSurfaceColor(this.theme, surface),
        colors: PTN_ROLE_IDS.map((role) => ({
          key: ptnColorKey(role, surface),
          label: this.$t("theme." + ptnColorKey(role, "")),
          sample: PTN_SAMPLES[role],
        })),
      }));
    },
    isValid() {
      return (
        this.isValidName(this.theme.name) && this.isUniqueID(this.theme.name)
      );
    },
    isSaved() {
      return isEqual(this.theme, this.initialTheme);
    },
    harmonyOptions() {
      return HARMONY_IDS.map((value) => ({
        value,
        label: this.$t("harmony." + value),
        preview: harmonyPreview(this.theme, value),
      }));
    },
    sectionHarmonies() {
      return this.theme.sectionHarmonies || {};
    },
    // The hues of the theme's harmonies, offered in each colour picker of
    // Colors
    themeHues() {
      return harmonyHues(this.theme);
    },
    // Those a section's colours follow, offered in its colour pickers
    sectionHues() {
      const hues = {};
      THEME_SECTION_IDS.forEach((section) => {
        hues[section] = harmonyHues(this.theme, section);
      });
      return hues;
    },
    canShare() {
      return this.$store.state.nativeSharing;
    },
  },
  methods: {
    hide(disablePointerEvents) {
      this.seethrough = true;
      if (disablePointerEvents === true) {
        this.disablePointerEvents = disablePointerEvents;
      }
    },
    unhide(event) {
      if (!event || event.isFinal || !("isFinal" in event)) {
        this.seethrough = false;
        this.disablePointerEvents = false;
      }
    },
    hideWhilePanning(phase) {
      switch (phase) {
        case "start":
          this.hide();
          break;
        case "end":
          this.unhide();
          break;
      }
    },
    getText(key) {
      return this.$t("theme." + key);
    },
    ringNumber(key) {
      return Number(key.slice(4));
    },
    // Whether a colour is left to the theme ("auto"), set ("custom"), or,
    // without a value to be left to, its own ("fixed")
    colorSource(key) {
      if (this.autoKeys.includes(key)) {
        return "auto";
      }
      return key in this.autoValues ? "custom" : "fixed";
    },
    // Custom where the theme sets any colour, else Automatic
    openingModes(theme) {
      const modes = {};
      THEME_SECTION_IDS.forEach((section) => {
        modes[section] = customColorKeys(theme, section).length
          ? "custom"
          : "auto";
      });
      return modes;
    },
    // The contents closed, focus goes back to their button, if it's still
    // there
    focusContentsButton() {
      const button = this.$refs.contentsBtn;
      if (button) {
        button.$el.focus();
      }
    },
    // The dialog's scroll area
    getScroller() {
      const body = this.$refs.body && this.$refs.body.$el;
      return body ? scroll.getScrollTarget(body) : null;
    },
    sectionElements() {
      const body = this.$refs.body && this.$refs.body.$el;
      return body ? [...body.querySelectorAll("[data-section]")] : [];
    },
    headerHeight(target) {
      const header = target
        .closest(".q-layout-container")
        .querySelector(".q-header");
      return header ? header.offsetHeight : 0;
    },
    onShow() {
      const target = this.getScroller();
      if (target && !this.scrollTarget) {
        this.scrollTarget = target;
        this.onScroll = () => this.updateCurrentSection();
        target.addEventListener("scroll", this.onScroll, { passive: true });
      }
      this.updateCurrentSection();
    },
    // The section at the top of the scroll area, for the contents. Layout
    // offsets, unlike client rects, ignore the dialog's show transition.
    updateCurrentSection() {
      const target = this.scrollTarget;
      const sections = this.sectionElements();
      if (!target || !sections.length) {
        return;
      }
      const line =
        layoutTop(target) + target.scrollTop + this.headerHeight(target) + 16;
      let current = sections[0];
      // At the end, the last sections can't reach the top
      if (
        target.scrollTop > 0 &&
        target.scrollTop + target.clientHeight >= target.scrollHeight - 2
      ) {
        current = sections[sections.length - 1];
      } else {
        sections.forEach((section) => {
          if (layoutTop(section) <= line) {
            current = section;
          }
        });
      }
      this.currentSection = current.dataset.section;
    },
    // From the contents, which close if they're over the sections
    chooseSection(id) {
      const target = this.getScroller();
      const sections = this.sectionElements();
      const section = sections.find((el) => el.dataset.section === id);
      if (target && section) {
        // The header overlaps the scroll area, so stop below it
        scroll.setScrollPosition(
          target,
          section === sections[0]
            ? 0
            : layoutTop(section) - layoutTop(target) - this.headerHeight(target)
        );
        this.currentSection = id;
      }
      this.$refs.contents.close();
    },
    // A theme to edit, with each section as it opens
    load(theme) {
      this.theme = theme;
      this.sectionModes = this.openingModes(theme);
      this.updatePalette();
    },
    init() {
      this.load(cloneDeep(this.$store.state.ui.theme));
      this.initialTheme = cloneDeep(this.theme);
      this.initialThemeID = this.initialTheme.id;
    },
    selectTheme(themeID) {
      const success = () => {
        // A theme saved before it had every colour gets the rest
        this.load(
          computeMissing(cloneDeep(this.$store.getters["ui/theme"](themeID)))
        );
        this.initialTheme = cloneDeep(this.theme);
        this.initialThemeID = this.initialTheme.id;
        this.$store.dispatch("ui/SET_UI", ["themeID", this.initialThemeID]);
      };
      if (!this.isSaved) {
        this.prompt({
          title: this.$t("Confirm"),
          message: this.$t("confirm.abandonChanges"),
          success,
          failure: () => {
            this.initialThemeID = this.initialTheme.id;
          },
        });
      } else {
        success();
      }
    },
    getID(name) {
      return kebabCase(name || "");
    },
    invertRings() {
      let colors = {};
      for (let i = 0; i < this.theme.rings; i++) {
        colors[`ring${i + 1}`] =
          this.theme.colors[`ring${this.theme.rings - i}`];
      }
      Object.assign(this.theme.colors, colors);
      this.preview();
    },
    isValidName(name) {
      name = name || "";
      return name.length > 0 && name.length <= MAX_NAME_LENGTH;
    },
    isUniqueID(name) {
      const id = this.getID(name);
      return (
        (id === this.theme.id && (this.isSaved || !this.theme.isBuiltIn)) ||
        !this.themes.find((theme) => theme.id === id)
      );
    },
    setColor: throttle(function (key, value) {
      this.applyColor(key, value);
    }, 100),
    // A colour set: the colours left to the theme follow it (one that's set
    // stays as set)
    applyColor(key, value) {
      const auto = this.autoKeys.filter((autoKey) => autoKey !== key);
      this.$set(this.theme.colors, key, value);
      computeFrom(this.theme, key, false, true);
      this.applyAuto(auto);
    },
    // The colours under `keys` as the theme would have them, and those
    // hidden worked out again
    applyAuto(keys) {
      applyAutoColors(this.theme, keys);
      computeMissing(this.theme);
      this.updatePalette();
      this.preview();
    },
    // The colours left to the theme follow the harmonies
    setHarmonies(harmonies) {
      const auto = this.autoKeys;
      if (harmonies && harmonies.length) {
        this.$set(this.theme, "harmonies", harmonies);
      } else {
        this.$delete(this.theme, "harmonies");
      }
      this.applyAuto(auto);
    },
    // A section's colours left to the theme follow its harmonies, or, with
    // none, the theme's
    setSectionHarmonies(section, harmonies) {
      const auto = this.autoKeys;
      const all = { ...this.sectionHarmonies };
      if (harmonies && harmonies.length) {
        all[section] = harmonies;
      } else {
        delete all[section];
      }
      if (Object.keys(all).length) {
        this.$set(this.theme, "sectionHarmonies", all);
      } else {
        this.$delete(this.theme, "sectionHarmonies");
      }
      this.applyAuto(auto);
    },
    // Custom shows each colour of a section. Automatic leaves them all to
    // the theme, those that are set too, if it's OK to.
    setSectionMode(section, mode) {
      if (mode !== "auto") {
        this.sectionModes[section] = mode;
        return;
      }
      // Asked about only those shown: rings beyond the theme's count go
      // back without asking
      const set = customColorKeys(this.theme, section);
      const reset = SECTION_COLOR_KEYS[section].filter(
        (key) => key in this.autoValues && !this.autoKeys.includes(key)
      );
      const success = () => {
        if (reset.length) {
          this.applyAuto([...this.autoKeys, ...reset]);
        }
        this.sectionModes[section] = "auto";
      };
      if (set.length) {
        this.prompt({
          title: this.$t("Confirm"),
          message: this.$t("confirm.automaticColors", {
            section: this.$t(
              COLOR_SECTIONS.find((s) => s.id === section).label
            ),
          }),
          success,
        });
      } else {
        success();
      }
    },
    // Back to the colour the theme would have
    resetColor(key) {
      this.applyColor(key, this.autoValues[key]);
    },
    updatePalette() {
      this.palette = Object.values(this.theme.colors);
    },
    // Loads theme code into the editor without saving it
    importTheme(json) {
      let theme;
      try {
        theme = JSON.parse(json);
      } catch (error) {
        throw new Error("Invalid theme");
      }
      if (!theme || typeof theme !== "object" || !theme.colors) {
        throw new Error("Invalid theme");
      }
      this.load(computeMissing(theme));
      this.preview();
    },
    reset() {
      this.prompt({
        title: this.$t("Confirm"),
        message: this.$t("confirm.resetTheme"),
        success: () => {
          this.load(cloneDeep(this.initialTheme));
          this.preview();
        },
      });
    },
    share() {
      const theme = themeForExport({ ...this.theme, id: this.id });
      if (!this.isSaved) {
        delete theme.isBuiltIn;
      }
      this.$store.dispatch("ui/SHARE", {
        title: this.$t("Theme") + " – " + this.theme.name,
        text: JSON.stringify(theme),
      });
    },
    save() {
      if (!this.isValid) {
        return false;
      }
      delete this.theme.isBuiltIn;
      this.theme.id = this.id;
      const themes = cloneDeep(this.$store.state.ui.themes);
      const index = themes.findIndex((theme) => theme.id === this.id);
      if (index >= 0) {
        themes.splice(index, 1);
      }
      // Saved without the PTN colours left to be picked, so they keep up
      // with how they're picked
      themes.unshift(stripAutoPtnColors(cloneDeep(this.theme)));
      this.initialTheme = cloneDeep(this.theme);
      this.initialThemeID = this.id;
      this.$store.dispatch("ui/SET_UI", ["themes", themes]);
      this.$store.dispatch("ui/SET_UI", ["themeID", this.id]);
    },
    preview: throttle(function () {
      this.$store.commit("ui/SET_THEME", this.theme);
    }, 10),
    restore() {
      this.$store.commit("ui/SET_THEME", this.initialTheme);
    },
  },
  created() {
    this.init();
    this.preview = debounce(this.preview, 50);
  },
  mounted() {
    this.init();
  },
  beforeDestroy() {
    if (this.scrollTarget) {
      this.scrollTarget.removeEventListener("scroll", this.onScroll);
    }
  },
  watch: {
    // A section's mode changes how tall it is
    sectionModes: {
      handler() {
        this.$nextTick(this.updateCurrentSection);
      },
      deep: true,
    },
  },
};
</script>

<style lang="scss">
// In a harmony menu, which is outside the dialog: the colours an option brings
.harmony-preview span {
  width: 1.25em;
  height: 1.25em;
  border-radius: 50%;
  margin-left: 0.25em;
  box-shadow: 0 0 0 1px rgba(128, 128, 128, 0.5);
}

.q-dialog.theme-config {
  // Held, the button in the header shows the app behind the dialog
  &.seethrough {
    .q-dialog__inner > *,
    .q-dialog__backdrop {
      opacity: 0;
    }
  }
  &.seethrough.disablePointerEvents {
    .q-dialog__inner > * {
      pointer-events: none;
    }
  }

  .theme-subheader {
    padding-bottom: 0;
  }

  // A section's mode, beside its name
  .theme-section-mode {
    background: rgba(0, 0, 0, 0.05);
  }

  // A PTN colour on its surface
  .theme-ptn-swatch {
    min-width: 2.2em;
    padding: 0 4px;
    border-radius: 4px;
    font-family: "Source Code Pro";
    font-size: 14px;
    font-weight: bold;
    line-height: 1.75;
    text-align: center;
  }
}
</style>
