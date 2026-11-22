<template>
  <q-item class="setting-materials" :disable="disable">
    <q-item-section>
      <q-item-label>{{ $t(entry.label) }}</q-item-label>
      <q-item-label v-for="caption in captions" :key="caption" caption>
        {{ caption }}
      </q-item-label>
      <div class="setting-materials-buttons">
        <q-btn
          @click="$router.push({ name: 'materials' })"
          :label="$t('Edit Materials')"
          :disable="disable"
          icon="edit"
          no-caps
          outline
          dense
        />
        <q-btn
          @click="copyTheme"
          :label="$t('Copy the Theme\'s Materials')"
          :disable="disable || !themeHasMaterials"
          icon="copy"
          no-caps
          outline
          dense
        />
      </div>
    </q-item-section>
  </q-item>
</template>

<script>
import { cloneDeep } from "lodash";
import { getBoardView } from "../../utils/boardView";
import { hasMaterials, normalizeMaterialSet } from "../../utils/materials";

// Settings › Board › 3D › Materials: the editor, and the theme's materials
// to start from
export default {
  name: "SettingMaterials",
  props: {
    entry: { type: Object, required: true },
    disable: Boolean,
  },
  computed: {
    ui() {
      return this.$store.state.ui;
    },
    themeMaterials() {
      return this.ui.theme && this.ui.theme.materials;
    },
    themeHasMaterials() {
      return hasMaterials(this.themeMaterials);
    },
    captions() {
      const captions = [];
      if (this.themeHasMaterials && !this.ui.board3DMaterialsOverTheme) {
        captions.push(this.$t("hint.materialsFromTheme"));
      }
      if (getBoardView(this.ui) !== "3d") {
        captions.push(this.$t("hint.materialsIn3D"));
      }
      return captions;
    },
  },
  methods: {
    copyTheme() {
      this.$store.dispatch("ui/SET_UI", [
        "board3DMaterials",
        normalizeMaterialSet(cloneDeep(this.themeMaterials)),
      ]);
    },
  },
};
</script>

<style lang="scss">
.setting-materials-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 8px;
  .q-btn {
    flex: 1 1 auto;
  }
}
</style>
