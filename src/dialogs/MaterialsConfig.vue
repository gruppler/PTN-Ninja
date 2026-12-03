<template>
  <small-dialog
    ref="dialog"
    :value="true"
    @before-hide="beforeHide"
    @hide="$emit('hide')"
    :content-class="{
      seethrough,
      disablePointerEvents,
      'materials-config non-selectable': true,
    }"
    :position="bottom ? 'bottom' : 'standard'"
    no-backdrop-dismiss
    seamless
    ease-maximized
    v-bind="$attrs"
  >
    <template v-slot:header>
      <dialog-header icon="materials" :title="page || $t('Materials')">
        <!-- A part's page: the way back to the list -->
        <template v-if="page" v-slot:avatar>
          <q-btn
            data-material-back
            icon="arrow_back"
            :aria-label="$t('Back')"
            @click="back"
            dense
            flat
            round
          >
            <hint>{{ $t("Back") }}</hint>
          </q-btn>
        </template>
        <template v-slot:buttons>
          <!-- The theme editor: opened beside this one on a wide
               screen, in its place on a narrow one; open, brought to the
               front, or shown if a narrow screen hides it. Never closed
               (Editors.vue showOther) -->
          <q-btn
            data-editor-other
            icon="color"
            :aria-label="$t('Theme')"
            :color="otherOpen ? 'primary' : null"
            @click="$emit('other')"
            dense
            flat
          >
            <hint>{{ $t("Theme") }}</hint>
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

    <q-list class="materials-config-list">
      <!-- Whose materials are edited: mine, or the theme's own -->
      <div class="materials-target q-pa-sm">
        <q-btn-toggle
          :value="target"
          @input="setTarget"
          :options="targets"
          class="full-width"
          toggle-color="primary"
          :toggle-text-color="theme.primaryDark ? 'textLight' : 'textDark'"
          spread
          no-caps
          unelevated
          dense
        />
      </div>
      <!-- The set edited is not the one that shows once this closes -->
      <smooth-reflow height-only>
        <q-item v-if="shownHint" data-material-shown tag="label" dense>
          <q-item-section>
            <q-item-label caption>{{ shownHint }}</q-item-label>
          </q-item-section>
          <q-item-section v-if="offerSwitch" side>
            <q-toggle
              v-model="overTheme"
              :aria-label="$t('Use My Materials Over the Theme\'s')"
            >
              <hint>{{ $t("Use My Materials Over the Theme's") }}</hint>
            </q-toggle>
          </q-item-section>
        </q-item>
      </smooth-reflow>
      <q-separator />
      <MaterialEditor
        ref="editor"
        :part="part"
        @open="openPart"
        @page="page = $event"
        :value="materials"
        @input="setMaterials"
        :colors="theme.colors"
        @colors="setColors"
        :checker="Boolean(theme.boardChecker)"
        :shaped="shaped"
        :low-quality="lowQuality"
      />
    </q-list>

    <template v-slot:footer>
      <!-- Glass on a built-in theme: its colours kept only as a theme of
           your own -->
      <smooth-reflow height-only>
        <div v-if="unsaved" data-material-save class="materials-save">
          <q-separator />
          <q-item dense>
            <q-item-section>
              <q-item-label caption>{{
                $t(
                  target === "theme"
                    ? "hint.builtInMaterials"
                    : "hint.builtInColors"
                )
              }}</q-item-label>
            </q-item-section>
          </q-item>
          <div class="row no-wrap items-center q-px-sm q-pb-sm">
            <q-input
              class="col"
              :label="$t('Name')"
              v-model.trim="name"
              :maxlength="maxNameLength"
              :error="Boolean(name) && !isValid"
              hide-bottom-space
              dense
              filled
            />
            <q-btn
              class="q-ml-sm"
              @click="save"
              :label="$t('Save')"
              :disable="!isValid"
              color="primary"
              :text-color="theme.primaryDark ? 'textLight' : 'textDark'"
            />
          </div>
        </div>
      </smooth-reflow>
      <q-separator />
      <q-card-actions align="right">
        <!-- Mine: back to none of my own; or, when the theme has some, to
             a copy of the theme's, to start from. The theme's: back to them
             as they were, to a copy of mine, or to none -->
        <q-btn
          v-if="resets.length < 2"
          @click="reset(resets[0].to)"
          :label="$t('Reset')"
          flat
        />
        <q-btn v-else :label="$t('Reset')" icon-right="arrow_drop_down" flat>
          <q-menu auto-close>
            <q-list>
              <q-item
                v-for="item in resets"
                :key="item.to"
                @click="reset(item.to)"
                :disable="item.disable"
                clickable
              >
                <q-item-section>{{ $t(item.label) }}</q-item-section>
              </q-item>
            </q-list>
          </q-menu>
        </q-btn>
        <div class="col-grow" />
        <q-btn :label="$t('Close')" color="primary" flat v-close-popup />
      </q-card-actions>
    </template>
  </small-dialog>
</template>

<script>
import MaterialEditor from "../components/settings/MaterialEditor";

import { cloneDeep, isEqual, throttle } from "lodash";
import { BOARD_STYLES, MAX_THEME_NAME_LENGTH, computeFrom } from "../themes";
import {
  alphaChanges,
  emptyMaterialSet,
  hasMaterials,
  normalMaterialTarget,
  normalizeMaterialSet,
} from "../utils/materials";
import { COLOR_FALLBACKS } from "../utils/pieceColors";
import { qualityTier } from "../utils/quality";
import { isUniqueThemeName, isValidThemeName } from "../utils/themeNames";

// How often a change reaches the store, and with it the board behind
const THROTTLE = 50;

// `theme`'s materials as saved (or built), whatever is drawn
const savedMaterialsOf = (store, theme) => {
  const saved = store.getters["ui/theme"](theme.id);
  return saved ? cloneDeep(saved.materials) : undefined;
};

export default {
  name: "MaterialsConfig",
  components: { MaterialEditor },
  props: {
    // Whether the theme editor is open too
    otherOpen: Boolean,
    // Whether the open part's page was pushed over the list's in the
    // history (Editors.vue keeps it): Back, and the back arrow, return to
    // the list
    partPushed: Boolean,
  },
  data() {
    const { ui, themeEditor } = this.$store.state;
    const theme = cloneDeep(ui.theme);
    // Shown again after a narrow screen hid it, or closed it in the theme
    // editor's place: the set it was editing. Else, opened from the theme
    // editor, or with the theme's materials the ones that show: the
    // theme's; else mine
    const target =
      themeEditor.materialsChoice ||
      (themeEditor.editors.includes("theme") ||
      normalMaterialTarget(ui) === "theme"
        ? "theme"
        : "mine");
    return {
      maxNameLength: MAX_THEME_NAME_LENGTH,
      // Whose materials are edited: "mine" (ui.board3DMaterials) or
      // "theme" (the theme's own, ui.theme.materials)
      target,
      // The working copies: what the editor shows, ahead of the store
      materials: normalizeMaterialSet(
        target === "theme" ? theme.materials : ui.board3DMaterials
      ),
      theme,
      // Its colours as the editor found them: what Reset puts back on a
      // theme of your own
      openedColors: cloneDeep(theme.colors),
      // Its materials as saved when the editor opened (or as built): what
      // Reset to the Saved Materials puts back, whatever is kept since
      savedMaterials: savedMaterialsOf(this.$store, theme),
      name: "",
      // The part whose page is shown alone, by name, or null
      page: null,
      seethrough: false,
      disablePointerEvents: false,
    };
  },
  computed: {
    // The theme as closing puts it back: one for both editors (store/
    // themeEditor.js)
    initialTheme() {
      return this.$store.state.themeEditor.initialTheme || this.theme;
    },
    // Whether the board style lays a shape on each square (every style but
    // blank, as the scene draws them: scene3d/theme.js SQUARE_SHAPES), its
    // ground in the dark squares' colour
    shaped() {
      const style = this.theme.boardStyle;
      return style !== "blank" && BOARD_STYLES.includes(style);
    },
    // On a phone held upright, the editor at the foot of the screen, the
    // board above it
    bottom() {
      return this.$q.screen.width < this.$q.screen.sizes.sm;
    },
    // The tier the board is drawn at (Auto's may be ahead of the one
    // stored); without a scene, the one stored
    lowQuality() {
      const { ui } = this.$store.state;
      return (ui.tierDrawn || qualityTier(ui)) === "low";
    },
    // A built-in theme's colours changed here and not yet saved (its
    // materials compared as sets: a built-in theme's are written short)
    unsaved() {
      const comparable = (theme) => ({
        ...theme,
        materials: normalizeMaterialSet(theme.materials),
      });
      return (
        Boolean(this.theme.isBuiltIn) &&
        !isEqual(comparable(this.theme), comparable(this.initialTheme))
      );
    },
    isValid() {
      return (
        isValidThemeName(this.name) &&
        isUniqueThemeName(
          this.name,
          this.theme,
          this.$store.getters["ui/themes"],
          !this.unsaved
        )
      );
    },
    stored() {
      return this.$store.state.ui.board3DMaterials;
    },
    // The part open, from the route ("flat", "flat:2", …), or null
    part() {
      return this.$route.params.part || null;
    },
    themeHasMaterials() {
      return hasMaterials(this.theme.materials);
    },
    targets() {
      return [
        {
          label: this.$t("My Materials"),
          value: "mine",
          attrs: { "data-material-target": "mine" },
        },
        {
          label: this.$t("This Theme's"),
          value: "theme",
          attrs: { "data-material-target": "theme" },
        },
      ];
    },
    // Whose materials show once this closes
    normalTarget() {
      return normalMaterialTarget(this.$store.state.ui);
    },
    // Why the set edited is not the one that shows once this closes
    shownHint() {
      if (this.target === this.normalTarget) {
        return "";
      }
      if (this.target === "mine") {
        return this.$t("hint.materialsThemeShown");
      }
      return this.$t(
        this.themeHasMaterials
          ? "hint.materialsMineShown"
          : "hint.materialsNone"
      );
    },
    // The switch that would show the set edited, when it would
    offerSwitch() {
      return this.target === "mine" || this.themeHasMaterials;
    },
    overTheme: {
      get() {
        return this.$store.state.ui.board3DMaterialsOverTheme;
      },
      set(value) {
        this.$store.dispatch("ui/SET_UI", ["board3DMaterialsOverTheme", value]);
      },
    },
    // Reset's choices for the set edited
    resets() {
      if (this.target === "theme") {
        return [
          hasMaterials(this.savedMaterials) && {
            to: "saved",
            label: "Reset to the Saved Materials",
            // (off while it would change nothing)
            disable:
              isEqual(
                normalizeMaterialSet(this.theme.materials),
                normalizeMaterialSet(this.savedMaterials)
              ) && !Object.keys(this.colorsBack()).length,
          },
          hasMaterials(this.stored) && {
            to: "mine",
            label: "Reset to My Materials",
          },
          { to: "none", label: "Reset to No Materials" },
        ].filter(Boolean);
      }
      return [
        this.themeHasMaterials && {
          to: "theme",
          label: "Reset to the Theme's Materials",
        },
        { to: "none", label: "Reset to Defaults" },
      ].filter(Boolean);
    },
  },
  watch: {
    // The theme changed elsewhere (the theme editor, or saved): this
    // editor's copy follows; another theme, and Reset's colours for a
    // theme of your own are its, as it is now
    "$store.state.ui.theme"(theme) {
      if (!isEqual(theme, this.sentTheme) && !isEqual(theme, this.theme)) {
        if (theme.id !== this.theme.id) {
          this.openedColors = cloneDeep(theme.colors);
          this.savedMaterials = savedMaterialsOf(this.$store, theme);
        }
        this.theme = cloneDeep(theme);
        // (the theme's materials, edited here: as the theme has them now)
        if (this.target === "theme") {
          const materials = normalizeMaterialSet(theme.materials);
          if (!isEqual(materials, this.materials)) {
            this.materials = materials;
          }
        }
      }
    },
    // A slider let go: the drag's changes to a theme of your own kept
    // (themeEditor/PREVIEW draws each step, and keeps them as it ends)
    "$store.state.ui.sliding"(sliding) {
      if (!sliding) {
        this.sendTheme.flush();
        this.$store.dispatch("themeEditor/KEEP_DEFERRED");
      }
    },
    // A change from elsewhere (not one this dialog sent)
    stored(stored) {
      if (
        this.target === "mine" &&
        !isEqual(stored, this.sent) &&
        !isEqual(stored, this.materials)
      ) {
        this.materials = normalizeMaterialSet(stored);
      }
    },
  },
  created() {
    this.$store.dispatch("themeEditor/OPEN", "materials");
    this.$store.dispatch("themeEditor/TARGET", this.target);
    this.sent = this.stored;
    this.restored = false;
    this.sendMaterials = throttle(() => {
      this.sent = cloneDeep(this.materials);
      this.$store.dispatch("ui/SET_UI", ["board3DMaterials", this.sent]);
    }, THROTTLE);
    this.sendTheme = throttle(this.showTheme, THROTTLE);
  },
  beforeDestroy() {
    this.restore();
    this.$store.dispatch("themeEditor/TARGET", null);
    this.$store.dispatch("themeEditor/CLOSE", "materials");
  },
  methods: {
    // A part opened: on a page of its own, over the list in the history
    // (Back returns to the list); beside the list or in its place
    // (`replace`), in the list's place
    openPart(part, replace) {
      if (part === this.part) {
        return;
      }
      // (the route showing this editor, alone or with the theme editor)
      const route = {
        name: this.$route.name,
        params: { part: part || undefined },
      };
      if (replace || !part) {
        this.$router.replace(route);
      } else {
        this.$router.push(route);
      }
    },
    // From a part's page to the list, as Back does
    back() {
      if (this.partPushed) {
        this.$router.back();
      } else {
        this.openPart(null, true);
      }
    },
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
    // The other set edited: what is on its way sent first; the board shows
    // the set edited
    setTarget(target) {
      if (target === this.target) {
        return;
      }
      this.sendMaterials.flush();
      this.sendTheme.flush();
      this.target = target;
      this.materials = normalizeMaterialSet(
        target === "theme" ? this.theme.materials : this.stored
      );
      this.$store.dispatch("themeEditor/TARGET", target);
    },
    // Mine, to the store; the theme's, into the theme (none left: none at
    // all), drawn and kept as its colours are
    setMaterials(materials) {
      this.materials = materials;
      if (this.target === "theme") {
        if (hasMaterials(materials)) {
          this.$set(this.theme, "materials", cloneDeep(materials));
        } else {
          this.$delete(this.theme, "materials");
        }
        this.queueTheme();
      } else {
        this.sendMaterials();
      }
    },
    // Colour writes (Glass and Opacity), as Manual Mode makes them; null
    // takes a Wall or Capstone Border's own colour away, to follow its
    // fallback again
    setColors(changes) {
      Object.entries(changes).forEach(([key, value]) => {
        if (value === null) {
          this.$delete(this.theme.colors, key);
          computeFrom(this.theme, COLOR_FALLBACKS[key], false, true);
        } else {
          this.$set(this.theme.colors, key, value);
          computeFrom(this.theme, key, false, true);
        }
      });
      this.queueTheme();
    },
    // Whose change an edit of the theme is, as it is made: editing the
    // theme's materials with the theme editor open (not closing, nor
    // closed in this one's place), that editor's; else this one's
    editorNow() {
      const { editors, sessions } = this.$store.state.themeEditor;
      const session = sessions.theme;
      return this.target === "theme" &&
        editors.includes("theme") &&
        session &&
        !session.done &&
        (!session.keep || session.hidden)
        ? "theme"
        : "materials";
    },
    // An edit of the theme, on its way (throttled), counted as the editors
    // were when it was made: one made another's sends what waits first
    queueTheme() {
      const editor = this.editorNow();
      if (this.pendingEditor && this.pendingEditor !== editor) {
        this.sendTheme.flush();
      }
      this.pendingEditor = editor;
      this.sendTheme();
    },
    // Everything on its way sent now (the theme editor saving)
    flush() {
      this.sendMaterials.flush();
      this.sendTheme.flush();
    },
    // The working theme drawn; on a custom one, this editor's changes kept
    // at once, in its place (themeEditor/PREVIEW). Editing the theme's
    // materials with the theme editor open: that editor's changes, kept by
    // its Save, taken back by its Cancel (editorNow, as each was made)
    showTheme() {
      const editor = this.pendingEditor || this.editorNow();
      this.pendingEditor = null;
      this.$store.dispatch("themeEditor/PREVIEW", {
        editor,
        theme: this.theme,
      });
      this.sentTheme = cloneDeep(this.$store.state.ui.theme);
    },
    // The built-in theme's changes saved as a theme of your own, and chosen
    save() {
      if (!this.isValid) {
        return;
      }
      this.sendTheme.flush();
      this.$store.dispatch("themeEditor/SAVE", {
        ...this.theme,
        name: this.name,
      });
    },
    // The set edited reset `to`: "none"; "theme", a copy of the theme's;
    // "mine", a copy of mine; "saved", the theme's as saved when the editor
    // opened. And the see-through Glass and Opacity gave the colours put back
    // (a built-in theme's as it is built, else as they were when the editor
    // opened), both drawn in one frame
    reset(to) {
      this.prompt({
        title: this.$t("Confirm"),
        message: this.$t("confirm.resetMaterials"),
        success: () => {
          const from = {
            theme: this.theme.materials,
            mine: this.stored,
            saved: this.savedMaterials,
          }[to];
          this.setMaterials(
            from ? normalizeMaterialSet(cloneDeep(from)) : emptyMaterialSet()
          );
          const colors = this.colorsBack();
          if (Object.keys(colors).length) {
            this.setColors(colors);
          }
          this.sendMaterials.flush();
          this.sendTheme.flush();
        },
      });
    },
    // The colours Reset puts back (Glass's and Opacity's changes): a
    // built-in theme's as it is built, else as they were when the editor
    // opened
    colorsBack() {
      const builtIn =
        this.theme.isBuiltIn && this.$store.getters["ui/theme"](this.theme.id);
      return alphaChanges(
        this.theme.colors,
        builtIn ? builtIn.colors : this.openedColors
      );
    },
    // Closing: every change sent, then (`closing`) what goes back decided
    beforeHide() {
      this.restore();
      this.$emit("closing");
    },
    // On the way out: every change sent. What is put back (a built-in
    // theme's unsaved colours) is decided as the editor goes
    // (themeEditor/LEAVE and CLOSE), with the theme editor's changes in
    // mind.
    restore() {
      if (this.restored) {
        return;
      }
      this.restored = true;
      this.sendMaterials.flush();
      this.sendTheme.flush();
      this.$store.dispatch("themeEditor/KEEP_DEFERRED");
    },
    // Closed as its Close closes it
    close() {
      this.$refs.dialog.$refs.dialog.hide();
    },
    card() {
      return this.$refs.dialog && this.$refs.dialog.$refs.content;
    },
  },
};
</script>

<style lang="scss">
.materials-config-list {
  // (a column: the editor, beside the list of parts, fills what is left,
  // MaterialEditor)
  display: flex;
  flex-direction: column;
  width: 360px;
  max-width: 100%;
  // (room for the parts beside the editor: MaterialEditor's two columns)
  @media (min-width: 1400px) {
    width: 660px;
  }
  .q-dialog__inner--maximized & {
    width: 100%;
    flex: 1 1 auto;
  }
  // (a sheet across the foot of a phone's screen: its whole width)
  .q-dialog__inner--bottom & {
    width: 100%;
  }
}
// The save row is as wide as the card, and never widens it: its hint wraps
.materials-save {
  width: 0;
  min-width: 100%;
}
// (over the cap on a dialog not maximized, app.scss: both columns fit)
@media (min-width: 1400px) {
  body
    .q-dialog.materials-config
    .q-dialog__inner--minimized
    > .dialog-content {
    max-width: 700px;
  }
}
// At the foot of a phone's screen: the board shows above it, and takes
// its taps (the dialog is seamless); maximized, the whole screen. Over
// Quasar's own cap for a phone's browser
// (body.platform-android .q-dialog__inner--minimized > div)
body
  .q-dialog.materials-config
  .q-dialog__inner--minimized.q-dialog__inner--bottom
  > .dialog-content {
  max-height: 60vh;
}
.q-dialog.materials-config {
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
