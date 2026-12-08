<template>
  <small-dialog
    ref="dialog"
    :value="true"
    @before-hide="beforeHide"
    @hide="$emit('hide')"
    @show="onShow"
    :content-class="{
      seethrough,
      disablePointerEvents,
      'theme-config non-selectable': true,
    }"
    :position="bottom ? 'bottom' : 'standard'"
    :no-backdrop-dismiss="!isSaved || seethrough"
    seamless
    :hold-escape="contentsOpen && !docked"
    v-bind="$attrs"
  >
    <template v-slot:header>
      <dialog-header icon="color" :title="$t('Theme')">
        <template v-slot:buttons>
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

    <!-- A layout of its own, for the contents: as tall as a large dialog,
         shorter where the window or the sheet is, its sections scrolling
         inside it -->
    <q-layout
      class="theme-config-layout"
      :style="{ minWidth: layoutWidth + 'px' }"
      view="hHh Lpr fFf"
      container
    >
      <!-- The sections: beside them where there is room for both and the
           materials editor, over them where there isn't -->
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

            <q-item tag="label" v-ripple>
              <q-item-section>
                <q-item-label>{{ $t("Manual Mode") }}</q-item-label>
              </q-item-section>
              <q-item-section side>
                <q-toggle v-model="advanced" />
              </q-item-section>
            </q-item>

            <ImportButton
              :label="$t('Import')"
              :placeholder="$t('hint.pasteThemeCode')"
              :handler="importTheme"
            />

            <!-- The theme's own 3D materials: a copy of mine, or none (edited
             in the materials editor, "This Theme's") -->
            <q-item
              data-theme-use-materials
              @click="useMyMaterials"
              :disable="!hasMyMaterials"
              v-ripple
              clickable
            >
              <q-item-section avatar>
                <q-icon name="materials" />
              </q-item-section>
              <q-item-section>
                <q-item-label>{{ $t("Use My Materials") }}</q-item-label>
              </q-item-section>
            </q-item>
            <q-item
              data-theme-remove-materials
              @click="removeMaterials"
              :disable="!hasThemeMaterials"
              v-ripple
              clickable
            >
              <q-item-section avatar>
                <q-icon name="delete" />
              </q-item-section>
              <q-item-section>
                <q-item-label>{{ $t("Remove Materials") }}</q-item-label>
              </q-item-section>
            </q-item>

            <!-- The theme's own 3D lighting (utils/lighting.js), or none -->
            <q-select
              :label="$t('Lighting')"
              :value="theme.lighting || null"
              @input="setLighting"
              :options="lightingOptions"
              behavior="menu"
              transition-show="none"
              transition-hide="none"
              map-options
              emit-value
              item-aligned
              filled
            />
          </div>

          <!-- Style -->
          <div class="settings-section" data-section="style">
            <q-separator class="settings-section-separator" />
            <q-item-label class="settings-section-header" header>
              {{ $t("Style") }}
            </q-item-label>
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
          </div>

          <!-- Colors: the few the rest follow, or, in Manual Mode, every one in
           its group -->
          <div
            v-for="(group, index) in colorGroups"
            :key="group.id"
            class="settings-section"
            :data-section="group.id"
          >
            <q-separator class="settings-section-separator" />
            <q-item-label class="settings-section-header" header>
              {{ group.label }}
            </q-item-label>
            <!-- The relationships to the primary colour that the hues of the
             colours left to the theme lean towards -->
            <q-select
              v-if="index === 0"
              data-harmonies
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
            </q-select>
            <!-- A colour that follows another while it has none of its own (a
             Wall, a Capstone Border) shows that one's, with a link; once it
             has its own, the link button makes it follow again -->
            <q-input
              v-for="key in group.keys"
              :key="key"
              :data-color="key"
              :data-theme-color="key"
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
                <ColorPicker
                  :label="$t('theme.' + key)"
                  :value="colorValue(key)"
                  :palette="palette"
                  :harmony-hues="harmonyHues"
                  @input="setColor(key, $event)"
                  @before-show="hide(true)"
                  @before-hide="unhide"
                  round
                />
              </template>
            </q-input>
          </div>

          <!-- Rings -->
          <div class="settings-section" data-section="rings">
            <q-separator class="settings-section-separator" />
            <q-item-label class="settings-section-header" header>
              {{ $t("Rings") }}
            </q-item-label>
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
            <div class="row">
              <div class="col">
                <q-input
                  v-for="n in 4"
                  :key="n"
                  v-show="theme.rings >= n"
                  :class="{ 'q-pr-none': theme.rings > 1 }"
                  :label="$t('theme.ring' + n)"
                  :value="theme.colors[`ring${n}`]"
                  :rules="['anyColor']"
                  @input="setColor(`ring${n}`, $event)"
                  hide-bottom-space
                  item-aligned
                  filled
                >
                  <template v-slot:prepend>
                    <q-icon name="color" />
                  </template>

                  <template v-slot:append>
                    <ColorPicker
                      :label="$t('theme.ring' + n)"
                      :value="theme.colors[`ring${n}`]"
                      :palette="palette"
                      :harmony-hues="harmonyHues"
                      @input="setColor(`ring${n}`, $event)"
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
          </div>

          <!-- PTN: a sample on each surface, and, in Manual Mode, each colour:
           picked for its surface until it's set, with the way back -->
          <div class="settings-section" data-section="ptn">
            <q-separator class="settings-section-separator" />
            <q-item-label class="settings-section-header" header>
              {{ $t("PTN") }}
            </q-item-label>
            <PtnPreview />
            <q-item>
              <q-item-section>
                {{ $t("Text Shadow") }}
                <q-slider
                  v-model="theme.vars['ptn-shadow']"
                  @input="preview()"
                  @pan="hideWhilePanning"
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
            <q-item v-if="!advanced" dense>
              <q-item-section>
                <q-item-label caption>{{ $t("hint.ptnColors") }}</q-item-label>
              </q-item-section>
            </q-item>
            <template v-else>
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
                  :data-ptn-source="color.auto ? 'auto' : 'custom'"
                  :label="color.label"
                  :value="theme.colors[color.key]"
                  :rules="['anyColor']"
                  :hint="$t(color.auto ? 'Automatic' : 'Custom')"
                  @input="setColor(color.key, $event)"
                  item-aligned
                  filled
                >
                  <!-- As it reads there -->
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
                      v-if="!color.auto"
                      :data-ptn-auto="color.key"
                      icon="undo"
                      :aria-label="$t('Automatic')"
                      @click="resetPtnColor(color.key)"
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
                      :harmony-hues="harmonyHues"
                      @input="setColor(color.key, $event)"
                      round
                    />
                  </template>
                </q-input>
              </div>
            </template>
          </div>
        </q-list>
      </q-page-container>
    </q-layout>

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
  </small-dialog>
</template>

<script>
import ImportButton from "../components/controls/ImportButton";
import ThemeSelector from "../components/controls/ThemeSelector";
import ColorPicker from "../components/controls/ColorPicker";
import PtnPreview from "../components/PTN/PtnPreview";

import { scroll } from "quasar";
import { cloneDeep, debounce, isEqual, throttle } from "lodash";
import {
  BOARD_STYLES,
  PRIMARY_COLOR_IDS,
  HIDDEN_COLOR_IDS,
  MAX_THEME_NAME_LENGTH,
  autoDerivedKeys,
  computeFrom,
  computeMissing,
  deriveColors,
  normalizeThemeMaterials,
  themeForExport,
} from "../themes";
import { hasMaterials, normalizeMaterialSet } from "../utils/materials";
import { LIGHTING_LABELS, LIGHTING_PRESETS } from "../utils/lighting";
import {
  COLOR_FALLBACKS,
  followsFallback,
  pieceColor,
} from "../utils/pieceColors";
import {
  HARMONY_IDS,
  PTN_COLOR_KEYS,
  PTN_ROLE_IDS,
  PTN_SURFACE_IDS,
  autoPtnColors,
  autoPtnKeys,
  harmonyHues,
  pickPtnColors,
  ptnColorKey,
  ptnSurfaceColor,
} from "../utils/ptnColors";
import { changedKeys, withKeys } from "../utils/themeKeys";
import {
  isUniqueThemeName,
  isValidThemeName,
  themeID,
} from "../utils/themeNames";

// Manual Mode's colours, by section, in the order shown. A colour a theme
// has that none of them lists is shown with the interface's. Each player's
// piece colours read Flat, Wall, Capstone, Border, Capstone Border: a Wall
// or Capstone Border with none of its own shows the colour it follows.
const COLOR_GROUPS = [
  {
    id: "interface",
    label: "Interface",
    icon: "ui",
    keys: [
      "primary",
      "secondary",
      "ui",
      "accent",
      "panel",
      "textLight",
      "textDark",
      "umbra",
    ],
  },
  {
    id: "board",
    label: "Board",
    icon: "board",
    keys: ["board1", "board2", "board3"],
  },
  {
    id: "pieces",
    label: "Pieces",
    icon: "flats1",
    keys: [1, 2].flatMap((player) =>
      ["", "road", "flat", "wall", "special", "border", "capborder"].map(
        (part) => `player${player}${part}`
      )
    ),
  },
];
const RING_COLOR_IDS = ["ring1", "ring2", "ring3", "ring4"];

// The sections' width, the contents' docked beside them, and the narrowest
// window they're docked in: room for both, and the materials editor (360px,
// MaterialsConfig.vue) beside them, 16px apart (Editors.vue)
const SECTIONS_WIDTH = 320;
const CONTENTS_WIDTH = 180;
const DOCKED_MIN_WIDTH = SECTIONS_WIDTH + CONTENTS_WIDTH + 16 + 360;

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
    // Manual mode outlives the dialog: someone who edits every colour wants
    // the full palette the next time they open it, not the short list.
    advanced: {
      get() {
        return this.$store.state.ui.themeManualMode;
      },
      set(value) {
        this.$store.dispatch("ui/SET_UI", ["themeManualMode", value]);
      },
    },
    id() {
      return this.theme.isBuiltIn && this.isSaved
        ? this.theme.id
        : this.getID(this.theme.name || "");
    },
    // The contents docked beside the sections: only where the window has
    // room for this editor so widened and the materials editor beside it
    // (Editors.vue), so neither changes size as the other opens
    docked() {
      return this.$q.screen.width >= DOCKED_MIN_WIDTH;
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
    // The colours shown as plain fields, by section: the few the rest
    // follow, or, in Manual Mode, every one the theme has, but those shown
    // with the rings or as PTN, and those worked out from another; and a
    // Wall or Capstone Border, which follows a colour the theme has while
    // it has none of its own
    colorGroups() {
      const has = (key) => key in this.theme.colors;
      if (!this.advanced) {
        return [
          {
            id: "colors",
            label: this.$t("Colors"),
            icon: "color",
            keys: PRIMARY_COLOR_IDS.filter(has),
          },
        ];
      }
      const shown = (key) =>
        has(key) || (key in COLOR_FALLBACKS && has(COLOR_FALLBACKS[key]));
      const elsewhere = [
        ...HIDDEN_COLOR_IDS,
        ...RING_COLOR_IDS,
        ...PTN_COLOR_KEYS,
        ...COLOR_GROUPS.flatMap((group) => group.keys),
      ];
      const others = Object.keys(this.theme.colors).filter(
        (key) => !elsewhere.includes(key)
      );
      return COLOR_GROUPS.map((group, index) => ({
        ...group,
        label: this.$t(group.label),
        keys: group.keys.filter(shown).concat(index === 0 ? others : []),
      }));
    },
    // The sections, as the contents list them
    sections() {
      return [
        { id: "theme", label: this.$t("Theme"), icon: "color" },
        { id: "style", label: this.$t("Style"), icon: "board_style" },
        ...this.colorGroups.map(({ id, label, icon }) => ({ id, label, icon })),
        {
          id: "rings",
          label: this.$t("Rings"),
          icon: "ring1",
          icon2: "ring2",
        },
        { id: "ptn", label: this.$t("PTN"), icon: "text" },
      ];
    },
    // The PTN colours the theme leaves to be picked for their surfaces
    ptnAuto() {
      return autoPtnKeys(this.theme);
    },
    // Each surface PTN is drawn on, with its colours
    ptnSurfaces() {
      return PTN_SURFACE_IDS.map((surface) => ({
        id: surface,
        label: this.$t("theme.ptnOn" + surface),
        color: ptnSurfaceColor(this.theme, surface),
        colors: PTN_ROLE_IDS.map((role) => {
          const key = ptnColorKey(role, surface);
          return {
            key,
            label: this.$t("theme." + ptnColorKey(role, "")),
            sample: PTN_SAMPLES[role],
            auto: this.ptnAuto.includes(key),
          };
        }),
      }));
    },
    isValid() {
      return (
        this.isValidName(this.theme.name) && this.isUniqueID(this.theme.name)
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
      }));
    },
    // The hues of the theme's harmonies, offered in each colour picker
    harmonyHues() {
      return harmonyHues(this.theme);
    },
    canShare() {
      return this.$store.state.nativeSharing;
    },
    hasMyMaterials() {
      return hasMaterials(this.$store.state.ui.board3DMaterials);
    },
    hasThemeMaterials() {
      return hasMaterials(this.theme.materials);
    },
    lightingOptions() {
      return [
        { label: this.$t("None"), value: null },
        ...LIGHTING_PRESETS.map((value) => ({
          label: this.$t(LIGHTING_LABELS[value]),
          value,
        })),
      ];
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
    // The theme being edited, as the board shows it: this editor's copy
    // to change, sent back by `preview`
    init() {
      this.theme = cloneDeep(this.$store.state.ui.theme);
      // (the theme as this editor last saw it drawn)
      this.sent = cloneDeep(this.theme);
      this.initialThemeID = this.theme.id;
      this.updatePalette();
    },
    // (the theme chosen is drawn, and so has every colour: ui/SET_THEME's
    // computeMissing)
    selectTheme(themeID) {
      const success = () => {
        this.initialThemeID = themeID;
        this.$store.dispatch("themeEditor/SELECT", themeID);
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
      return themeID(name);
    },
    invertRings() {
      let colors = {};
      for (let i = 0; i < this.theme.rings; i++) {
        colors[`ring${i + 1}`] =
          this.theme.colors[`ring${this.theme.rings - i}`];
      }
      // Object.keys(colors).forEach((key) =>
      //   this.$set(this.theme.colors, key, colors[key])
      // );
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
      // The PTN colours left to be picked follow the surfaces they're on;
      // one that's set stays as set
      const auto = autoPtnKeys(this.theme).filter((ptnKey) => ptnKey !== key);
      const derived = this.derivedKeys().filter((k) => k !== key);
      // (a Wall or Capstone Border given a colour of its own)
      this.$set(this.theme.colors, key, value);
      computeFrom(this.theme, key, false, this.advanced);
      // With harmonies, the derived colours follow the primary colour's hue
      if (this.theme.harmonies) {
        deriveColors(this.theme, derived);
      }
      pickPtnColors(this.theme, auto);
      this.updatePalette();
      this.preview();
    }, 100),
    // The derived colours that follow the theme: every one, or, in Manual
    // Mode, where each can be set, those that are still as derived
    derivedKeys() {
      return this.advanced
        ? autoDerivedKeys(this.theme)
        : autoDerivedKeys({ ...this.theme, colors: this.primaryColors() });
    },
    primaryColors() {
      const primary = {};
      PRIMARY_COLOR_IDS.forEach((key) => {
        if (key in this.theme.colors) {
          primary[key] = this.theme.colors[key];
        }
      });
      return primary;
    },
    // The colours left to the theme are derived and picked again for the
    // harmonies
    setHarmonies(harmonies) {
      const auto = autoPtnKeys(this.theme);
      const derived = this.derivedKeys();
      if (harmonies && harmonies.length) {
        this.$set(this.theme, "harmonies", harmonies);
      } else {
        this.$delete(this.theme, "harmonies");
      }
      deriveColors(this.theme, derived);
      pickPtnColors(this.theme, auto);
      this.updatePalette();
      this.preview();
    },
    // Back to the colour picked for its surface
    resetPtnColor(key) {
      this.theme.colors[key] = autoPtnColors(this.theme)[key];
      this.updatePalette();
      this.preview();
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
      this.theme = computeMissing(normalizeThemeMaterials(theme));
      this.preview();
    },
    // The theme's materials: a copy of mine
    useMyMaterials() {
      this.$set(
        this.theme,
        "materials",
        normalizeMaterialSet(cloneDeep(this.$store.state.ui.board3DMaterials))
      );
      this.preview();
    },
    // The theme's materials gone: mine show
    removeMaterials() {
      this.$delete(this.theme, "materials");
      this.preview();
    },
    // The theme's lighting: a preset, or none (the Lighting setting's
    // Theme's then draws Indoor)
    setLighting(lighting) {
      if (lighting) {
        this.$set(this.theme, "lighting", lighting);
      } else {
        this.$delete(this.theme, "lighting");
      }
      this.preview();
    },
    reset() {
      this.prompt({
        title: this.$t("Confirm"),
        message: this.$t("confirm.resetTheme"),
        // (the materials editor's unsaved changes left to it)
        success: () => {
          this.theme = withKeys(
            cloneDeep(this.initialTheme),
            this.$store.getters["themeEditor/keysOf"]("materials"),
            this.theme
          );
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
    // The theme changed elsewhere (the materials editor, or saved): this
    // editor's copy follows. The same theme: only what changed there, so
    // what is typed here and not yet drawn (its name) stays
    follow(theme) {
      if (!isEqual(theme, this.sent) && !isEqual(theme, this.theme)) {
        if (this.sent && theme.id === this.theme.id) {
          this.theme = withKeys(
            cloneDeep(this.theme),
            changedKeys(this.sent, theme),
            theme
          );
        } else {
          this.theme = cloneDeep(theme);
        }
        this.sent = cloneDeep(theme);
        this.initialThemeID = theme.id;
        this.updatePalette();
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
    // Closed as its Cancel closes it
    close() {
      this.$refs.dialog.$refs.dialog.hide();
    },
    card() {
      return this.$refs.dialog && this.$refs.dialog.$refs.content;
    },
  },
  watch: {
    // The theme changed elsewhere (follow)
    "$store.state.ui.theme": "follow",
    // Manual Mode changes the sections
    advanced() {
      this.$nextTick(this.updateCurrentSection);
    },
  },
  created() {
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
};
</script>

<style lang="scss">
// As tall as a large dialog, and at least as wide as its sections and
// their contents docked beside them (wider with the header, maximized, or
// as a sheet across the foot of a phone's screen): shorter where the
// window (Quasar's cap on a dialog) or the sheet is, its sections
// scrolling inside it
.theme-config-layout {
  flex: 1 1 700px;
  height: 700px;
  min-height: 0;
  max-width: 100%;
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
