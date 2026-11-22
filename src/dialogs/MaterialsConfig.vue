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
                $t("hint.builtInColors")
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
        <!-- Back to no materials of your own; or, when the theme has
             some, to a copy of the theme's, to start from -->
        <q-btn
          v-if="!themeHasMaterials"
          @click="reset(false)"
          :label="$t('Reset')"
          flat
        />
        <q-btn v-else :label="$t('Reset')" icon-right="arrow_drop_down" flat>
          <q-menu auto-close>
            <q-list>
              <q-item @click="reset(true)" clickable>
                <q-item-section>
                  {{ $t("Reset to the Theme's Materials") }}
                </q-item-section>
              </q-item>
              <q-item @click="reset(false)" clickable>
                <q-item-section>{{ $t("Reset to Defaults") }}</q-item-section>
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
import { MAX_THEME_NAME_LENGTH, computeFrom } from "../themes";
import {
  alphaChanges,
  emptyMaterialSet,
  hasMaterials,
  normalizeMaterialSet,
} from "../utils/materials";
import { qualityTier } from "../utils/quality";
import { isUniqueThemeName, isValidThemeName } from "../utils/themeNames";

// How often a change reaches the store, and with it the board behind
const THROTTLE = 50;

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
    const theme = cloneDeep(this.$store.state.ui.theme);
    return {
      maxNameLength: MAX_THEME_NAME_LENGTH,
      // The working copies: what the editor shows, ahead of the store
      materials: normalizeMaterialSet(this.$store.state.ui.board3DMaterials),
      theme,
      // Its colours as the editor found them: what Reset puts back on a
      // theme of your own
      openedColors: cloneDeep(theme.colors),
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
    // On a phone held upright, the editor at the foot of the screen, the
    // board above it
    bottom() {
      return this.$q.screen.width < this.$q.screen.sizes.sm;
    },
    lowQuality() {
      return qualityTier(this.$store.state.ui) === "low";
    },
    // A built-in theme's colours changed here and not yet saved
    unsaved() {
      return (
        Boolean(this.theme.isBuiltIn) && !isEqual(this.theme, this.initialTheme)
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
  },
  watch: {
    // The theme changed elsewhere (the theme editor, or saved): this
    // editor's copy follows; another theme, and Reset's colours for a
    // theme of your own are its, as it is now
    "$store.state.ui.theme"(theme) {
      if (!isEqual(theme, this.sentTheme) && !isEqual(theme, this.theme)) {
        if (theme.id !== this.theme.id) {
          this.openedColors = cloneDeep(theme.colors);
        }
        this.theme = cloneDeep(theme);
      }
    },
    // A change from elsewhere (not one this dialog sent)
    stored(stored) {
      if (!isEqual(stored, this.sent) && !isEqual(stored, this.materials)) {
        this.materials = normalizeMaterialSet(stored);
      }
    },
  },
  created() {
    this.$store.dispatch("themeEditor/OPEN", "materials");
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
    setMaterials(materials) {
      this.materials = materials;
      this.sendMaterials();
    },
    // Colour writes (Glass and Opacity), as Manual Mode makes them
    setColors(changes) {
      Object.entries(changes).forEach(([key, value]) => {
        this.$set(this.theme.colors, key, value);
        computeFrom(this.theme, key, false, true);
      });
      this.sendTheme();
    },
    // The working theme drawn; on a custom one, this editor's changes kept
    // at once, in its place (themeEditor/PREVIEW)
    showTheme() {
      this.$store.dispatch("themeEditor/PREVIEW", {
        editor: "materials",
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
    // Your materials cleared, or (`fromTheme`) a copy of the theme's; and
    // the see-through Glass and Opacity gave the colours put back (a
    // built-in theme's as it is built, else as they were when the editor
    // opened), both drawn in one frame
    reset(fromTheme) {
      this.prompt({
        title: this.$t("Confirm"),
        message: this.$t("confirm.resetMaterials"),
        success: () => {
          const builtIn =
            this.theme.isBuiltIn &&
            this.$store.getters["ui/theme"](this.theme.id);
          this.setMaterials(
            fromTheme
              ? normalizeMaterialSet(cloneDeep(this.theme.materials))
              : emptyMaterialSet()
          );
          const colors = alphaChanges(
            this.theme.colors,
            builtIn ? builtIn.colors : this.openedColors
          );
          if (Object.keys(colors).length) {
            this.setColors(colors);
          }
          this.sendMaterials.flush();
          this.sendTheme.flush();
        },
      });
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
  width: 360px;
  max-width: 100%;
  .q-dialog__inner--maximized & {
    width: 100%;
    flex: 1 1 auto;
  }
  // (a sheet across the foot of a phone's screen: its whole width)
  .q-dialog__inner--bottom & {
    width: 100%;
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
