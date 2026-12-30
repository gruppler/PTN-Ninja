<template>
  <!-- Seamless: no backdrop, the board beside it shows the theme as it's
  edited and takes moves and clicks (src/utils/seamlessDialogs.js). In the
  window's middle, or a sheet at the foot of a phone's screen.
  Hosted by Editors.vue, alone or beside the materials editor. -->
  <small-dialog
    ref="dialog"
    :value="true"
    @before-hide="beforeHide"
    @hide="$emit('hide')"
    @show="onShow"
    @maximized="maximized = $event"
    :content-class="{
      seethrough,
      disablePointerEvents,
      'theme-config non-selectable': true,
    }"
    :position="bottom ? 'bottom' : 'standard'"
    :no-backdrop-dismiss="!isSaved || seethrough"
    seamless
    :hold-escape="contentsOpen && !docked"
    :request-close="close"
    v-bind="$attrs"
  >
    <template v-slot:header>
      <dialog-header icon="color" :title="$t('Theme')" @close="close">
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
          <!-- The materials editor: opened beside this one on a wide
               screen, in its place on a narrow one; open, brought to the
               front, or shown if a narrow screen hides it. Never closed
               (Editors.vue showOther) -->
          <q-btn
            data-editor-other
            icon="materials"
            :aria-label="$t('Materials')"
            :color="otherOpen ? 'primary' : null"
            @click="$emit('other')"
            dense
            flat
          >
            <hint>{{ $t("Materials") }}</hint>
          </q-btn>
        </template>
      </dialog-header>
    </template>

    <!-- The dialog's width, which decides, maximized, whether the contents
         are docked -->
    <q-resize-observer @resize="dialogWidth = $event.width" />

    <!-- The contents' button, and the theme edited, always in sight over the
         sections -->
    <div class="theme-config-selector row no-wrap">
      <contents-button
        ref="contentsBtn"
        :open="contentsOpen"
        controls="theme-contents"
        @click="$refs.contents.toggle()"
      />
      <ThemeSelector
        class="col"
        :value="initialThemeID"
        @input="selectTheme"
        filled
        square
      />
    </div>

    <!-- A layout of its own, for the contents: as tall as the window lets
         the dialog be, or the sheet is, its sections scrolling inside it -->
    <q-layout
      class="theme-config-layout"
      :style="{ minWidth: layoutWidth + 'px' }"
      view="hHh Lpr fFf"
      container
    >
      <!-- The sections: beside them on a wide screen, over them on a
           narrow one -->
      <contents-drawer
        id="theme-contents"
        ref="contents"
        v-model="contentsOpen"
        :docked="docked"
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

      <q-page-container>
        <q-list ref="body" class="theme-config-list theme-sections">
          <!-- Colors: the few the rest follow, and the theme's harmony -->
          <div class="settings-section" data-section="colors">
            <q-item-label class="settings-section-header" header>
              {{ $t("Colors") }}
            </q-item-label>
            <!-- The relationship to the base colour that the hues of the
             colours left to the theme lean towards -->
            <HarmonySelect
              data-harmonies="theme"
              :value="themeHarmony"
              @input="setHarmony"
              :options="harmonyOptions"
              :label="$t('Color Harmony')"
              :hint="$t('hint.colorHarmony', { color: $t('theme.' + baseKey) })"
              :empty-label="$t('None')"
            />
            <!-- The colour the harmonies are based on, while any is chosen -->
            <q-select
              v-if="harmonyInUse"
              data-harmony-base
              :value="baseKey"
              @input="setHarmonyBase"
              :options="baseOptions"
              :label="$t('Based On')"
              behavior="menu"
              transition-show="none"
              transition-hide="none"
              emit-value
              map-options
              item-aligned
              filled
            >
              <template v-slot:prepend>
                <div
                  class="theme-base-swatch"
                  :style="{ background: theme.colors[baseKey] }"
                />
              </template>
              <template v-slot:option="scope">
                <q-item
                  v-bind="scope.itemProps"
                  v-on="scope.itemEvents"
                  role="option"
                  :aria-selected="scope.selected ? 'true' : 'false'"
                >
                  <q-item-section avatar>
                    <div
                      class="theme-base-swatch"
                      :style="{ background: scope.opt.color }"
                    />
                  </q-item-section>
                  <q-item-section>
                    <q-item-label>{{ scope.opt.label }}</q-item-label>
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
                  :harmony-colors="themeHarmonyColors"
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
                  {{ $t("Piece Border Width") }}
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
                    :label-value="
                      Math.round(100 * theme.vars['ptn-shadow']) + '%'
                    "
                    snap
                    label
                  />
                </q-item-section>
              </q-item>
            </template>

            <!-- The harmony its colours left to the theme follow, in place of
             the theme's -->
            <HarmonySelect
              :data-harmonies="section.id"
              :value="sectionHarmony(section.id)"
              @input="setSectionHarmony(section.id, $event)"
              :options="harmonyOptions"
              :label="$t('Harmony')"
              :hint="sectionHarmonyHint(section.id)"
              :empty-label="sectionHarmonyEmpty(section.id)"
            />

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
                        :harmony-colors="sectionColors.rings"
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
                      $t(
                        colorSource(color.key) === 'auto'
                          ? 'Automatic'
                          : 'Custom'
                      )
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
                      <!-- (the editor stays in sight: it previews them) -->
                      <ColorPicker
                        :label="surface.label + ': ' + color.label"
                        :value="theme.colors[color.key]"
                        :palette="palette"
                        :harmony-hues="sectionHues.ptn"
                        :harmony-colors="sectionColors.ptn"
                        @input="setColor(color.key, $event)"
                        round
                      />
                    </template>
                  </q-input>
                </div>
              </template>

              <!-- The interface, the pieces, the board. A colour that
                   follows another while it has none of its own (a Wall, a
                   Capstone Border) shows that one's, with a link; once it
                   has its own, the link button makes it follow again -->
              <template v-else>
                <q-input
                  v-for="key in section.keys"
                  :key="key"
                  :data-color="key"
                  :data-theme-color="key"
                  :data-color-source="colorSource(key)"
                  :data-follows="follows(key) ? fallbackOf(key) : null"
                  :label="$t('theme.' + key)"
                  :value="colorValue(key)"
                  :rules="['anyColor']"
                  @input="setColor(key, $event)"
                  hide-bottom-space
                  item-aligned
                  filled
                >
                  <template v-slot:prepend>
                    <q-icon v-if="follows(key)" name="color_linked">
                      <hint>{{ followsText(key) }}</hint>
                    </q-icon>
                    <q-icon v-else name="color" />
                  </template>

                  <template v-slot:append>
                    <q-btn
                      v-if="fallbackOf(key) && !follows(key)"
                      data-follow-color
                      icon="color_linked"
                      :aria-label="followText(key)"
                      @click="followFallback(key)"
                      dense
                      flat
                      round
                    >
                      <hint>{{ followText(key) }}</hint>
                    </q-btn>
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
                      :value="colorValue(key)"
                      :palette="palette"
                      :harmony-hues="sectionHues[section.id]"
                      :harmony-colors="sectionColors[section.id]"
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
      </q-page-container>
    </q-layout>

    <template v-slot:footer>
      <!-- Where code is pasted by hand, when Import can't take it from the
           clipboard -->
      <ImportButton
        ref="import"
        :placeholder="$t('hint.pasteThemeCode')"
        :handler="importTheme"
        :dark="accentDark"
        box-only
      />
      <!-- The name Save keeps the theme under: another makes a new theme,
           or, with Rename, is this one's from now on. On the footer, the
           accent colour (as the materials editor's name bar) -->
      <div class="theme-config-name row no-wrap items-start q-pa-sm">
        <q-input
          class="col"
          :label="$t('Name')"
          :error="!isValid"
          v-model.trim="theme.name"
          @input="named"
          :maxlength="maxNameLength"
          :hint="savesCopy ? $t('hint.themeNameChanged') : undefined"
          :dark="accentDark"
          hide-bottom-space
          dense
          filled
        />
        <q-btn
          v-if="canRename"
          data-theme-rename
          class="q-ml-sm"
          @click="rename"
          :label="$t('Rename')"
          color="primary"
          :text-color="theme.primaryDark ? 'textLight' : 'textDark'"
        />
      </div>
      <q-separator :dark="accentDark" />
      <q-card-actions align="right">
        <q-btn @click="reset" :label="$t('Reset')" :disable="isSaved" flat />
        <q-btn
          data-theme-code
          @click="share"
          :icon="canShare ? 'share' : 'copy'"
          :aria-label="$t(canShare ? 'Share' : 'Copy')"
          dense
          flat
        >
          <hint>{{ $t(canShare ? "Share" : "Copy") }}</hint>
        </q-btn>
        <q-btn
          data-theme-import
          @click="$refs.import.paste()"
          icon="clipboard"
          :aria-label="$t('Import')"
          dense
          flat
        >
          <hint>{{ $t("Import") }}</hint>
        </q-btn>
        <div class="col-grow" />
        <q-btn :label="$t('Cancel')" color="primary" flat @click="close" />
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
  </small-dialog>
</template>

<script>
import ImportButton from "../components/controls/ImportButton";
import ThemeSelector from "../components/controls/ThemeSelector";
import ColorPicker from "../components/controls/ColorPicker";
import HarmonySelect from "../components/controls/HarmonySelect";
import PtnPreview from "../components/PTN/PtnPreview";

import { scroll } from "quasar";
import { cloneDeep, debounce, isEqual, throttle } from "lodash";
import {
  BOARD_STYLES,
  PRIMARY_COLOR_IDS,
  HIDDEN_COLOR_IDS,
  MAX_THEME_NAME_LENGTH,
  SECTION_COLOR_KEYS,
  applyAutoColors,
  autoColorKeys,
  autoColors,
  computeFrom,
  computeMissing,
  customColorKeys,
  normalizeThemeMaterials,
  themeForExport,
} from "../themes";
import {
  COLOR_FALLBACKS,
  followsFallback,
  hasOwnColor,
  pieceColor,
} from "../utils/pieceColors";
import {
  HARMONY_BASE_IDS,
  HARMONY_IDS,
  harmonyPreview,
  PTN_ROLE_IDS,
  PTN_SURFACE_IDS,
  THEME_SECTION_IDS,
  harmonyBase,
  harmonyColors,
  harmonyHues,
  ptnColorKey,
  ptnSurfaceColor,
} from "../utils/ptnColors";
import { changedKeys, withKeys } from "../utils/themeKeys";
import {
  isUniqueThemeName,
  isValidThemeName,
  themeID,
} from "../utils/themeNames";

// The sections' width, the contents' docked beside them, and the narrowest
// window they're docked in: narrower, the card is the sections alone (the
// contents behind their button), so it leaves the board in sight beside it.
// (Wider than both and the materials editor, 360px, beside them, 16px
// apart, so neither changes size as the other opens: Editors.vue.)
// Maximized, the dialog's own width decides: the contents are docked where
// the sections beside them are still as wide as they are in the card.
const SECTIONS_WIDTH = 320;
const CONTENTS_WIDTH = 180;
const DOCKED_WINDOW_WIDTH = 1200;

// The sections after Colors, in the order shown, each Automatic or Custom.
// Each player's piece colours read Road, Flat, Wall, Capstone, Border,
// Capstone Border: a Wall or Capstone Border with none of its own shows the
// colour it follows.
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
  components: {
    ImportButton,
    ThemeSelector,
    ColorPicker,
    HarmonySelect,
    PtnPreview,
  },
  props: {
    // Whether the materials editor is open too
    otherOpen: Boolean,
  },
  data() {
    const theme = cloneDeep(this.$store.state.ui.theme);
    return {
      maxNameLength: MAX_THEME_NAME_LENGTH,
      boardStyles: BOARD_STYLES,
      theme,
      initialThemeID: theme.id,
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
      currentSection: "colors",
      // Whether the dialog fills the window, and its width then
      maximized: false,
      dialogWidth: 0,
    };
  },
  computed: {
    themes() {
      return this.$store.getters["ui/themes"];
    },
    // On a phone held upright, the editor at the foot of the screen, the
    // board above it (as the materials editor)
    bottom() {
      return this.$q.screen.width < this.$q.screen.sizes.sm;
    },
    // The theme as closing puts it back: one for both editors (store/
    // themeEditor.js)
    initialTheme() {
      return this.$store.state.themeEditor.initialTheme || this.theme;
    },
    // Whether the footer's colour, the accent, is dark, as the app shows it
    accentDark() {
      return Boolean(this.$store.state.ui.theme.accentDark);
    },
    id() {
      return this.theme.isBuiltIn && this.isSaved
        ? this.theme.id
        : this.getID(this.theme.name || "");
    },
    // The contents docked beside the sections where the window is wide
    // enough for both and the board (DOCKED_WINDOW_WIDTH), or, maximized,
    // where the dialog is wide enough for both. Measured on the whole
    // dialog, which docking doesn't widen once it's maximized, so it can't
    // go back and forth.
    docked() {
      if (this.maximized) {
        return this.dialogWidth >= SECTIONS_WIDTH + CONTENTS_WIDTH;
      }
      return this.$q.screen.width >= DOCKED_WINDOW_WIDTH;
    },
    // The sections, and the contents if docked beside them: the layout's
    // least width
    layoutWidth() {
      return SECTIONS_WIDTH + (this.docked ? CONTENTS_WIDTH : 0);
    },
    // Beside the sections, as wide as their names need; over them, most of
    // the dialog's width, never all of it, so the scrim shows beside it
    contentsWidth() {
      if (this.docked) {
        return CONTENTS_WIDTH;
      }
      const width = this.bottom ? this.$q.screen.width : SECTIONS_WIDTH;
      return Math.round(Math.min(320, width * 0.85));
    },
    // The few colours the rest follow
    primaryKeys() {
      return PRIMARY_COLOR_IDS.filter((key) => key in this.theme.colors);
    },
    // The sections after Colors, each with the colours it shows in Custom.
    // A colour the theme has that none of them lists is shown with the
    // interface's. A Wall or Capstone Border is shown while the theme has
    // the colour it follows, with or without one of its own.
    colorSections() {
      const has = (key) =>
        key in this.theme.colors ||
        (key in COLOR_FALLBACKS && COLOR_FALLBACKS[key] in this.theme.colors);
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
    // A theme of your own, saved, with another name typed that it can have
    canRename() {
      const { id, name } = this.initialTheme;
      return (
        this.isValid &&
        !this.theme.isBuiltIn &&
        this.theme.id === id &&
        this.theme.name !== name &&
        this.$store.state.ui.themes.some((theme) => theme.id === id)
      );
    },
    // Save would then make a theme of its own, under that name (one that
    // differs only in its capitals, say, is this theme's still)
    savesCopy() {
      return (
        this.canRename && this.getID(this.theme.name) !== this.initialTheme.id
      );
    },
    // Nothing of this editor's own left to save: the materials editor's
    // unsaved changes, drawn here too, are its own (store/themeEditor.js).
    // Till then, as with any dialog, a click on the backdrop doesn't close
    // it; seamless, it has no backdrop, and a click beside it is the page's
    isSaved() {
      return isEqual(
        this.$store.getters["themeEditor/without"]("materials", this.theme),
        this.initialTheme
      );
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
    // The colour the harmonies are based on, and the colours they can be
    baseKey() {
      return harmonyBase(this.theme);
    },
    baseOptions() {
      return HARMONY_BASE_IDS.filter((key) => key in this.theme.colors).map(
        (key) => ({
          value: key,
          label: this.$t("theme." + key),
          color: this.theme.colors[key],
        })
      );
    },
    // Whether the theme or any section follows a harmony
    harmonyInUse() {
      return (
        Boolean(this.themeHarmony) ||
        Object.keys(this.sectionHarmonies).length > 0
      );
    },
    // The theme's harmony, or null
    themeHarmony() {
      return (this.theme.harmonies || [])[0] || null;
    },
    // The hues of the theme's harmony, offered in each colour picker of
    // Colors, and its colours
    themeHues() {
      return harmonyHues(this.theme);
    },
    themeHarmonyColors() {
      return harmonyColors(this.theme);
    },
    // Those a section's colours follow, offered in its colour pickers
    sectionHues() {
      const hues = {};
      THEME_SECTION_IDS.forEach((section) => {
        hues[section] = harmonyHues(this.theme, section);
      });
      return hues;
    },
    sectionColors() {
      const colors = {};
      THEME_SECTION_IDS.forEach((section) => {
        colors[section] = harmonyColors(this.theme, section);
      });
      return colors;
    },
    canShare() {
      return this.$store.state.ui.nativeSharing;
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
    // A section's Walls and Capstone Borders with a colour of their own
    ownFollowers(theme, section) {
      return SECTION_COLOR_KEYS[section].filter(
        (key) => key in COLOR_FALLBACKS && hasOwnColor(theme.colors, key)
      );
    },
    // Custom where the theme sets any colour (a Wall or Capstone Border of
    // its own among them), else Automatic
    openingModes(theme) {
      const modes = {};
      THEME_SECTION_IDS.forEach((section) => {
        modes[section] =
          customColorKeys(theme, section).length ||
          this.ownFollowers(theme, section).length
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
      const line = layoutTop(target) + target.scrollTop + 16;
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
        // The dialog's header is above the layout, so the top is the edge
        scroll.setScrollPosition(
          target,
          section === sections[0] ? 0 : layoutTop(section) - layoutTop(target)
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
    // The theme being edited, as the board shows it: this editor's copy
    // to change, sent back by `preview`
    init() {
      this.load(cloneDeep(this.$store.state.ui.theme));
      // (the theme as this editor last saw it drawn)
      this.sent = cloneDeep(this.theme);
      this.initialThemeID = this.theme.id;
      // (back from the materials editor's place, or from hiding: the name
      // typed before)
      this.typed();
    },
    // The name typed and kept with this editor's changes, in its field
    typed() {
      const { name } = this.$store.state.themeEditor.sessions.theme || {};
      if (name !== undefined) {
        this.theme.name = name;
      }
    },
    // A name typed: never drawn (the theme keeps its own till this editor's
    // Save: themeEditor/PREVIEW), but kept with this editor's changes, so that it is still here, and asked
    // about, after the materials editor takes this one's place
    named(name) {
      // (as the field keeps it: trimmed)
      name = typeof name === "string" ? name.trim() : name;
      this.$store.dispatch(
        "themeEditor/NAME",
        name === this.initialTheme.name ? undefined : name
      );
    },
    // (the theme chosen is drawn, and so has every colour: ui/SET_THEME's
    // computeMissing). Asked first with changes unsaved: this editor's, or
    // the materials editor's, closed in this one's place on a narrow
    // screen (every editor starts again from the theme chosen)
    selectTheme(themeID) {
      const success = () => {
        this.initialThemeID = themeID;
        this.$store.dispatch("themeEditor/SELECT", themeID);
      };
      if (!this.isSaved || this.$store.getters["themeEditor/parkedUnsaved"]) {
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
      return themeID(name);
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
      return isValidThemeName(name);
    },
    isUniqueID(name) {
      return isUniqueThemeName(name, this.theme, this.themes, this.isSaved);
    },
    // A colour as its field shows it: a Wall or Capstone Border with none
    // of its own, the colour it follows
    colorValue(key) {
      return pieceColor(this.theme.colors, key) || "";
    },
    // The colour a Wall or Capstone Border follows while it has none of
    // its own (null for any other)
    fallbackOf(key) {
      return COLOR_FALLBACKS[key] || null;
    },
    follows(key) {
      return followsFallback(this.theme.colors, key);
    },
    followsText(key) {
      return this.$t("hint.followsColor", {
        color: this.$t("theme." + this.fallbackOf(key)),
      });
    },
    followText(key) {
      return this.$t("hint.followColor", {
        color: this.$t("theme." + this.fallbackOf(key)),
      });
    },
    // A Wall or Capstone Border's own colour taken away: it follows its
    // fallback again
    followFallback(key) {
      this.$delete(this.theme.colors, key);
      computeFrom(this.theme, this.fallbackOf(key), false, true);
      this.updatePalette();
      this.preview();
    },
    setColor: throttle(function (key, value) {
      // (a Wall or Capstone Border cleared follows again)
      if (this.fallbackOf(key) && !value) {
        this.followFallback(key);
        return;
      }
      this.applyColor(key, value);
    }, 100),
    // A colour set: the colours left to the theme follow it (one that's set
    // stays as set)
    applyColor(key, value) {
      const auto = this.autoKeys.filter((autoKey) => autoKey !== key);
      // (a Wall or Capstone Border given a colour of its own)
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
    // The harmonies turn on another colour: those left to the theme follow
    setHarmonyBase(key) {
      const auto = this.autoKeys;
      if (key && key !== "primary") {
        this.$set(this.theme, "harmonyBase", key);
      } else {
        this.$delete(this.theme, "harmonyBase");
      }
      this.applyAuto(auto);
    },
    // A section's own harmony, or null
    sectionHarmony(section) {
      return (this.sectionHarmonies[section] || [])[0] || null;
    },
    // What a section's harmony shows with none of its own: the rings are
    // left as they are; the rest follow the theme's
    sectionHarmonyEmpty(section) {
      if (section === "rings" || !this.themeHarmony) {
        return this.$t("None");
      }
      return this.$t("Same as theme ({harmony})", {
        harmony: this.$t("harmony." + this.themeHarmony),
      });
    },
    sectionHarmonyHint(section) {
      return this.$t(
        section === "rings" ? "hint.ringHarmony" : "hint.sectionHarmony"
      );
    },
    // The colours left to the theme follow the harmony
    setHarmony(harmony) {
      const auto = this.autoKeys;
      if (harmony) {
        this.$set(this.theme, "harmonies", [harmony]);
      } else {
        this.$delete(this.theme, "harmonies");
      }
      this.applyAuto(auto);
    },
    // A section's colours left to the theme follow its harmony, or, with
    // none, the theme's
    setSectionHarmony(section, harmony) {
      const auto = this.autoKeys;
      const all = { ...this.sectionHarmonies };
      if (harmony) {
        all[section] = [harmony];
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
      // (a Wall or Capstone Border of its own follows again)
      const own = this.ownFollowers(this.theme, section);
      const set = [...customColorKeys(this.theme, section), ...own];
      const reset = SECTION_COLOR_KEYS[section].filter(
        (key) => key in this.autoValues && !this.autoKeys.includes(key)
      );
      const success = () => {
        own.forEach((key) => {
          this.$delete(this.theme.colors, key);
          computeFrom(this.theme, this.fallbackOf(key), false, true);
        });
        if (reset.length || own.length) {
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
      // (its 3D materials repaired, or dropped, as any import does; the
      // colours it leaves out, PTN colours too, filled in)
      this.load(computeMissing(normalizeThemeMaterials(theme)));
      // (its name, in place of any typed before)
      this.named(this.theme.name);
      this.preview();
    },
    reset() {
      this.prompt({
        title: this.$t("Confirm"),
        message: this.$t("confirm.resetTheme"),
        // (the materials editor's unsaved changes left to it)
        success: () => {
          this.load(
            withKeys(
              cloneDeep(this.initialTheme),
              this.$store.getters["themeEditor/keysOf"]("materials"),
              this.theme
            )
          );
          // (no name typed any more)
          this.named(this.theme.name);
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
    // (saved without the PTN colours left to be picked: themeEditor/SAVE)
    save() {
      if (!this.isValid) {
        return false;
      }
      this.preview.cancel();
      // The other editor's changes on their way: drawn, and in this copy
      this.$emit("flush");
      this.follow(this.$store.state.ui.theme);
      this.saving = true;
      this.initialThemeID = this.id;
      this.$store
        .dispatch("themeEditor/SAVE", { editor: "theme", theme: this.theme })
        // (closing: what the other edits from now on is its own)
        .then(() => this.$store.dispatch("themeEditor/LEAVE", "theme"));
    },
    // The name typed given to this theme, at once; the changes unsaved,
    // this editor's and the other's, stay so
    rename() {
      if (!this.canRename) {
        return;
      }
      const { name } = this.theme;
      this.preview.flush();
      this.$emit("flush");
      this.follow(this.$store.state.ui.theme);
      this.$store.dispatch("themeEditor/RENAME", name);
      // (this copy is the theme renamed, not another to load: `follow`)
      this.theme.id = this.initialThemeID = this.getID(name);
      this.theme.name = name;
      this.sent = cloneDeep(this.$store.state.ui.theme);
    },
    // The theme changed elsewhere (the materials editor, or saved): this
    // editor's copy follows. The same theme: only what changed there, so
    // what is typed here and not yet drawn (its name) stays, and each
    // section in the mode it is in; another theme: each section as it opens
    follow(theme) {
      if (!isEqual(theme, this.sent) && !isEqual(theme, this.theme)) {
        if (this.sent && theme.id === this.theme.id) {
          this.theme = withKeys(
            cloneDeep(this.theme),
            changedKeys(this.sent, theme),
            theme
          );
          this.updatePalette();
        } else {
          this.load(cloneDeep(theme));
          // (saved by the materials editor's name bar: the name typed
          // here still typed)
          this.typed();
        }
        this.sent = cloneDeep(theme);
        this.initialThemeID = theme.id;
      }
    },
    // The change drawn, and seen by the materials editor
    preview: throttle(function () {
      this.$store.dispatch("themeEditor/PREVIEW", {
        editor: "theme",
        theme: this.theme,
      });
      this.sent = cloneDeep(this.$store.state.ui.theme);
    }, 10),
    // Closing: every change sent, then (`closing`) this editor's own
    // changes taken back, unless saved (themeEditor/LEAVE)
    beforeHide() {
      this.leaving = true;
      this.restore();
      if (!this.saving) {
        this.$emit("closing");
      }
    },
    // On the way out, however it goes (Cancel, Escape, or another
    // dialog opened in its place): every change sent. What is put back is
    // decided as the editor goes (themeEditor/LEAVE and CLOSE), with the
    // other editor's changes in mind.
    restore() {
      if (this.restored) {
        return;
      }
      this.preview.flush();
      this.restored = true;
    },
    // Closing without saving, with changes of its own (the materials
    // editor's are that editor's to ask about, while it is open): asked
    // first. Confirmed,
    // `proceed`, and the changes are taken back as it goes
    // (themeEditor/LEAVE, CLOSE); declined, the editor as it is, and
    // `stay`. (One question at a time: another way out meanwhile stays.
    // A way out by the route is asked about by Editors.vue's leave, through
    // here, once for both editors.)
    confirmDiscard(proceed, stay) {
      if (!this.wouldAsk()) {
        proceed();
        return;
      }
      if (this.confirming) {
        if (stay) {
          stay();
        }
        return;
      }
      this.confirming = true;
      this.prompt({
        title: this.$t("Confirm"),
        message: this.$t("confirm.discardThemeChanges"),
        ok: this.$t("Discard"),
        success: () => {
          this.confirming = false;
          // (those of the other, closed in this one's place, too)
          this.$store.commit("themeEditor/DROP_PARKED");
          proceed();
        },
        failure: () => {
          this.confirming = false;
          if (stay) {
            stay();
          }
        },
      });
    },
    // Whether closing now asks first: changes of its own unsaved, or the
    // materials editor's, closed in this one's place on a narrow screen
    // (they go with the last editor open); and not on its way out or saving
    wouldAsk() {
      return (
        !this.leaving &&
        !this.saving &&
        (!this.isSaved || this.$store.getters["themeEditor/parkedUnsaved"])
      );
    },
    // Closed without saving (Cancel, the header's X, Escape, Shift+T),
    // asked first if there are changes
    close() {
      this.confirmDiscard(this.dismiss);
    },
    // Closed, not asked: closed in the materials editor's place on a narrow
    // screen, which keeps its changes as its own (Editors.vue toggleEditor,
    // themeEditor/KEEP)
    dismiss() {
      this.$refs.dialog.$refs.dialog.hide();
    },
    card() {
      return this.$refs.dialog && this.$refs.dialog.$refs.content;
    },
  },
  created() {
    // Not reactive, nothing drawn from them:
    // `restored`: on its way out (restore), after which nothing more is
    // previewed
    this.restored = false;
    // `confirming`: the question about unsaved changes is open
    // (confirmDiscard), and another way out meanwhile stays
    this.confirming = false;
    // `leaving`: hiding, on its way out, which then needs no question (its
    // route left after it has hidden)
    this.leaving = false;
    this.$store.dispatch("themeEditor/OPEN", "theme");
    this.init();
    // (nothing sent once it is on its way out)
    const preview = this.preview;
    this.preview = debounce(() => this.restored || preview(), 50);
  },
  mounted() {
    this.init();
  },
  beforeDestroy() {
    if (this.scrollTarget) {
      this.scrollTarget.removeEventListener("scroll", this.onScroll);
    }
    this.restore();
    this.$store.dispatch("themeEditor/CLOSE", "theme");
  },
  watch: {
    // The theme changed elsewhere (follow)
    "$store.state.ui.theme": "follow",
    // The name typed here, kept through the materials editor's save
    // (themeEditor/SAVE), which this editor's copy has followed by then
    "$store.state.themeEditor.sessions.theme.name": "typed",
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
// As tall as the dialog may be (the window's height, less Quasar's margin),
// or the sheet is, and at least as wide as its sections and their contents
// docked beside them (wider maximized, or as a sheet across the foot of a
// phone's screen): its sections scroll inside it
.theme-config-layout {
  flex: 1 1 100vh;
  height: 100vh;
  min-height: 0;
  max-width: 100%;
}
// (never squeezed by the sections)
.theme-config-selector {
  flex: none;
}
// The name's row is as wide as the card, and never widens it: its hint wraps
.theme-config-name {
  width: 0;
  min-width: 100%;
}
// At the foot of a phone's screen, no taller than the materials editor's
// sheet: the board's top rows show above it, and take its taps (the dialog
// is seamless). Over Quasar's own cap for a phone's browser
// (body.platform-android .q-dialog__inner--minimized > div)
body
  .q-dialog.theme-config
  .q-dialog__inner--minimized.q-dialog__inner--bottom
  > .dialog-content {
  max-height: 60vh;
}

// A colour in the harmony's Based On, and in its menu, which is outside
// the dialog
.theme-base-swatch {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  box-shadow: 0 0 0 1px rgba(128, 128, 128, 0.5);
}

.q-dialog.theme-config {
  // Held, the button in the header shows the app behind the dialog
  &.seethrough {
    .dialog-content,
    .q-dialog__backdrop {
      opacity: 0;
    }
  }
  &.seethrough.disablePointerEvents {
    .dialog-content {
      pointer-events: none;
    }
  }

  .theme-subheader {
    padding-bottom: 0;
  }

  // A hint under an item-aligned field: Quasar's 20px for the hint row
  // takes the place of the item's own 8px, so the hint touches the next
  // field. Both
  .q-field--item-aligned.q-field--with-bottom {
    padding-bottom: 28px;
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
