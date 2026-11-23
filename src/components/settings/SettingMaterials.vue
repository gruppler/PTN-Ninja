<template>
  <div class="setting-materials">
    <q-item :disable="disable" :dark="dark">
      <q-item-section>
        <q-item-label>{{ $t(entry.label) }}</q-item-label>
        <q-item-label v-for="caption in captions" :key="caption" caption>
          {{ caption }}
        </q-item-label>
      </q-item-section>
    </q-item>
    <!-- The editor: a list item, as Import Theme is (ImportButton). Not in
         an embed, which offers no theme editor either -->
    <q-item
      v-if="!ui.embed"
      data-edit-materials
      @click="$router.push({ name: 'materials' })"
      :disable="disable"
      :dark="dark"
      v-ripple
      clickable
    >
      <q-item-section avatar>
        <q-icon name="materials" />
      </q-item-section>
      <q-item-section>
        <q-item-label>{{ $t("Edit Materials") }}</q-item-label>
      </q-item-section>
    </q-item>
  </div>
</template>

<script>
import { getBoardView } from "../../utils/boardView";
import { hasMaterials } from "../../utils/materials";

// Settings › Board › 3D › Materials: the editor (whose Reset offers the
// theme's materials, when it has some, to start from)
export default {
  name: "SettingMaterials",
  props: {
    entry: { type: Object, required: true },
    disable: Boolean,
    // On a surface with its own background (the board's menu)
    dark: { type: Boolean, default: null },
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
};
</script>
