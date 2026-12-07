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
      </div>

      <!-- Colors: the few the rest follow, or, in Manual Mode, every one in
           its group; the pieces and the board have sections either way -->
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
        <!-- What shapes the board and the pieces, with their colours -->
        <template v-if="group.id === 'board'">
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
        <template v-if="group.id === 'pieces'">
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
        <q-input
          v-for="key in group.keys"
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
              :label-value="Math.round(100 * theme.vars['rings-opacity']) + '%'"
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
              :min="0"
              :max="1"
              :step="0.01"
              :label-value="Math.round(100 * theme.vars['ptn-shadow']) + '%'"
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
  autoDerivedKeys,
  computeFrom,
  computeMissing,
  deriveColors,
  stripAutoPtnColors,
  themeForExport,
} from "../themes";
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

const MAX_NAME_LENGTH = 16;

// Manual Mode's colours, by section, in the order shown. A colour a theme
// has that none of them lists is shown with the interface's.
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
    id: "pieces",
    label: "Pieces",
    icon: "flats1",
    keys: [1, 2].flatMap((player) =>
      ["", "road", "flat", "special", "border"].map(
        (part) => `player${player}${part}`
      )
    ),
  },
  {
    id: "board",
    label: "Board",
    icon: "board",
    keys: ["board1", "board2", "board3"],
  },
];
const RING_COLOR_IDS = ["ring1", "ring2", "ring3", "ring4"];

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
    // The colours shown as plain fields, by section: the few the rest
    // follow, or, in Manual Mode, every one the theme has, but those shown
    // with the rings or as PTN, and those worked out from another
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
          // The pieces' and the board's sections, for what shapes them
          ...COLOR_GROUPS.filter(({ id }) => id !== "interface").map(
            (group) => ({ ...group, label: this.$t(group.label), keys: [] })
          ),
        ];
      }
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
        keys: group.keys.filter(has).concat(index === 0 ? others : []),
      }));
    },
    // The sections, as the contents list them
    sections() {
      return [
        { id: "theme", label: this.$t("Theme"), icon: "color" },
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
    isSaved() {
      return isEqual(this.theme, this.initialTheme);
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
    init() {
      this.theme = cloneDeep(this.$store.state.ui.theme);
      this.initialTheme = cloneDeep(this.theme);
      this.initialThemeID = this.initialTheme.id;
      this.updatePalette();
    },
    selectTheme(themeID) {
      const success = () => {
        // A theme saved before it had every colour gets the rest
        this.theme = computeMissing(
          cloneDeep(this.$store.getters["ui/theme"](themeID))
        );
        this.initialTheme = cloneDeep(this.theme);
        this.initialThemeID = this.initialTheme.id;
        this.updatePalette();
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
      // Object.keys(colors).forEach((key) =>
      //   this.$set(this.theme.colors, key, colors[key])
      // );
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
      // The PTN colours left to be picked follow the surfaces they're on;
      // one that's set stays as set
      const auto = autoPtnKeys(this.theme).filter((ptnKey) => ptnKey !== key);
      const derived = this.derivedKeys().filter((k) => k !== key);
      this.theme.colors[key] = value;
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
      this.theme = computeMissing(theme);
      this.preview();
    },
    reset() {
      this.prompt({
        title: this.$t("Confirm"),
        message: this.$t("confirm.resetTheme"),
        success: () => {
          this.theme = cloneDeep(this.initialTheme);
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
    // Manual Mode changes the sections
    advanced() {
      this.$nextTick(this.updateCurrentSection);
    },
  },
};
</script>

<style lang="scss">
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
