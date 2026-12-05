<template>
  <small-dialog
    ref="dialog"
    :value="true"
    @before-hide="beforeHide"
    @hide="$emit('hide')"
    :content-class="{
      seethrough,
      disablePointerEvents,
      'theme-config non-selectable': true,
    }"
    :position="bottom ? 'bottom' : 'standard'"
    :no-backdrop-dismiss="!isSaved || seethrough"
    seamless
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
        </template>
      </dialog-header>
    </template>

    <q-list class="theme-config-list">
      <ThemeSelector
        :value="initialThemeID"
        @input="selectTheme"
        filled
        square
      />

      <q-separator />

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

      <!-- Style -->
      <q-expansion-item
        group="theme"
        icon="board_style"
        :label="$t('Style')"
        expand-separator
      >
        <q-list>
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
        </q-list>
      </q-expansion-item>

      <q-expansion-item
        group="theme"
        icon="color"
        :label="$t('Colors')"
        expand-separator
      >
        <q-list>
          <q-item tag="label" v-ripple>
            <q-item-section>
              <q-item-label>{{ $t("Manual Mode") }}</q-item-label>
            </q-item-section>
            <q-item-section side>
              <q-toggle v-model="advanced" />
            </q-item-section>
          </q-item>

          <smooth-reflow>
            <!-- A colour that follows another while it has none of its
                 own (a Wall, a Capstone Border) shows that one's, with a
                 link; once it has its own, the link button makes it
                 follow again -->
            <q-input
              ref="colorInputs"
              v-for="(color, key) in colors"
              :key="key"
              :data-theme-color="key"
              :data-follows="follows(key) ? fallbackOf(key) : null"
              :label="$t('theme.' + key)"
              :value="color"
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
                  :value="color"
                  :palette="palette"
                  @input="setColor(key, $event)"
                  @before-show="hide(true)"
                  @before-hide="unhide"
                  round
                />
              </template>
            </q-input>
          </smooth-reflow>
        </q-list>
      </q-expansion-item>

      <q-expansion-item group="theme" expand-separator>
        <template v-slot:header>
          <q-item-section avatar>
            <q-icon name="ring1" />
            <q-icon name="ring2" class="absolute" />
          </q-item-section>
          <q-item-section>
            <q-item-label>{{ $t("Rings") }}</q-item-label>
          </q-item-section>
        </template>
        <q-list>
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
        </q-list>
      </q-expansion-item>

      <q-separator />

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
    </q-list>

    <template v-slot:footer>
      <q-separator />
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

import { cloneDeep, debounce, isEqual, omit, pick, throttle } from "lodash";
import {
  BOARD_STYLES,
  PRIMARY_COLOR_IDS,
  HIDDEN_COLOR_IDS,
  MAX_THEME_NAME_LENGTH,
  computeFrom,
  normalizeThemeMaterials,
  themeForExport,
} from "../themes";
import { hasMaterials, normalizeMaterialSet } from "../utils/materials";
import {
  COLOR_FALLBACKS,
  followsFallback,
  pieceColor,
} from "../utils/pieceColors";
import { changedKeys, withKeys } from "../utils/themeKeys";
import {
  isUniqueThemeName,
  isValidThemeName,
  themeID,
} from "../utils/themeNames";

export default {
  name: "ThemeConfig",
  components: { ImportButton, ThemeSelector, ColorPicker },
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
    // The colours shown, in order; in Manual Mode each player's piece
    // colours read Flat, Wall, Capstone, Border, Capstone Border, a Wall
    // or Capstone Border with none of its own showing the colour it
    // follows
    colors() {
      const colors = omit(
        this.advanced
          ? this.theme.colors
          : pick(this.theme.colors, PRIMARY_COLOR_IDS),
        HIDDEN_COLOR_IDS.concat(["ring1", "ring2", "ring3", "ring4"])
      );
      if (!this.advanced) {
        return colors;
      }
      const shown = {};
      const followers = Object.keys(COLOR_FALLBACKS);
      const add = (key) =>
        (shown[key] = pieceColor(this.theme.colors, key) || "");
      Object.keys(colors).forEach((key) => {
        if (followers.includes(key)) {
          return;
        }
        const follower = followers.find(
          (other) => COLOR_FALLBACKS[other] === key
        );
        // (a Wall before its Capstone colour, a Capstone Border after its
        // Border)
        if (follower && /wall$/.test(follower)) {
          add(follower);
        }
        shown[key] = colors[key];
        if (follower && !/wall$/.test(follower)) {
          add(follower);
        }
      });
      return shown;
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
    canShare() {
      return this.$store.state.nativeSharing;
    },
    hasMyMaterials() {
      return hasMaterials(this.$store.state.ui.board3DMaterials);
    },
    hasThemeMaterials() {
      return hasMaterials(this.theme.materials);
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
    // The theme being edited, as the board shows it: this editor's copy
    // to change, sent back by `preview`
    init() {
      this.theme = cloneDeep(this.$store.state.ui.theme);
      // (the theme as this editor last saw it drawn)
      this.sent = cloneDeep(this.theme);
      this.initialThemeID = this.theme.id;
      this.updatePalette();
    },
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
      // (a Wall or Capstone Border given a colour of its own)
      this.$set(this.theme.colors, key, value);
      computeFrom(this.theme, key, false, this.advanced);
      this.updatePalette();
      this.preview();
    }, 100),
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
      // (its 3D materials repaired, or dropped, as any import does)
      this.theme = normalizeThemeMaterials(theme);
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
    this.restore();
    this.$store.dispatch("themeEditor/CLOSE", "theme");
  },
};
</script>

<style lang="scss">
.theme-config-list {
  width: 320px;
  max-width: 100%;
  // (maximized, or a sheet across the foot of a phone's screen)
  .q-dialog__inner--maximized &,
  .q-dialog__inner--bottom & {
    width: 100%;
  }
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
}
</style>
