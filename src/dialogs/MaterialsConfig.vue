<template>
  <small-dialog
    :value="true"
    @before-hide="restore"
    :content-class="{
      seethrough,
      disablePointerEvents,
      'materials-config non-selectable': true,
    }"
    no-backdrop-dismiss
    v-bind="$attrs"
  >
    <template v-slot:header>
      <dialog-header icon="materials" :title="$t('Materials')">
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
        </template>
      </dialog-header>
    </template>

    <q-list class="materials-config-list">
      <MaterialEditor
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
        <q-btn @click="reset" :label="$t('Reset')" flat />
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
import { emptyMaterialSet, normalizeMaterialSet } from "../utils/materials";
import { qualityTier } from "../utils/quality";
import {
  isUniqueThemeName,
  isValidThemeName,
  themeID,
  withSavedTheme,
} from "../utils/themeNames";

// How often a change reaches the store, and with it the board behind
const THROTTLE = 50;

export default {
  name: "MaterialsConfig",
  components: { MaterialEditor },
  data() {
    const theme = cloneDeep(this.$store.state.ui.theme);
    return {
      maxNameLength: MAX_THEME_NAME_LENGTH,
      // The working copies: what the editor shows, ahead of the store
      materials: normalizeMaterialSet(this.$store.state.ui.board3DMaterials),
      theme,
      initialTheme: cloneDeep(theme),
      name: "",
      seethrough: false,
      disablePointerEvents: false,
    };
  },
  computed: {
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
  },
  watch: {
    // A change from elsewhere (not one this dialog sent)
    stored(stored) {
      if (!isEqual(stored, this.sent) && !isEqual(stored, this.materials)) {
        this.materials = normalizeMaterialSet(stored);
      }
    },
  },
  created() {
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
    // The working theme drawn; a custom one kept at once, in its place
    showTheme() {
      this.$store.commit("ui/SET_THEME", this.theme);
      if (!this.theme.isBuiltIn) {
        const theme = cloneDeep(this.theme);
        this.$store.dispatch("ui/SET_UI", [
          "themes",
          this.$store.state.ui.themes.map((other) =>
            other.id === theme.id ? theme : other
          ),
        ]);
        this.initialTheme = cloneDeep(theme);
      }
    },
    // The built-in theme's changes saved as a theme of your own, and chosen
    save() {
      if (!this.isValid) {
        return;
      }
      this.sendTheme.flush();
      const themes = withSavedTheme(this.$store.state.ui.themes, {
        ...this.theme,
        name: this.name,
      });
      this.theme = cloneDeep(themes[0]);
      this.initialTheme = cloneDeep(this.theme);
      this.$store.dispatch("ui/SET_UI", ["themes", themes]);
      this.$store.dispatch("ui/SET_UI", ["themeID", themeID(this.name)]);
    },
    reset() {
      this.prompt({
        title: this.$t("Confirm"),
        message: this.$t("confirm.resetMaterials"),
        success: () => this.setMaterials(emptyMaterialSet()),
      });
    },
    // On the way out: every change sent, and a built-in theme's colours
    // put back unless saved
    restore() {
      if (this.restored) {
        return;
      }
      this.restored = true;
      this.sendMaterials.flush();
      if (this.theme.isBuiltIn) {
        this.sendTheme.cancel();
        if (this.unsaved) {
          this.$store.commit("ui/SET_THEME", this.initialTheme);
        }
      } else {
        this.sendTheme.flush();
      }
    },
  },
};
</script>

<style lang="scss">
.materials-config-list {
  width: 340px;
  max-width: 100%;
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
