<template>
  <q-item
    class="theme-selector-option non-selectable"
    v-bind="$attrs"
    v-on="$listeners"
  >
    <q-item-section thumbnail>
      <GameThumbnail
        :width="size.width"
        :height="size.height"
        :tps="game.position.tps"
        :hl="game.position.ply ? game.position.ply.text : null"
        :plyIsDone="game.position.plyIsDone"
        :config="config"
        class="rounded-borders"
      />
    </q-item-section>
    <q-item-section>
      <q-item-label class="theme-selector-name">{{ theme.name }}</q-item-label>
      <q-item-label
        v-if="details"
        class="theme-selector-materials"
        caption
        lines="2"
      >
        {{ details }}
      </q-item-label>
    </q-item-section>
    <q-item-section class="fg-inherit" side>
      <q-btn
        v-if="!theme.isBuiltIn && !isCurrent"
        @click.stop="remove"
        icon="delete"
        flat
        dense
      />
    </q-item-section>
  </q-item>
</template>

<script>
import GameThumbnail from "./GameThumbnail";

import { BOARD_STYLES } from "../../themes";
import { themeTextures } from "../../utils/materials";
import { LIGHTING_LABELS, lightingPreset } from "../../utils/lighting";

const width = 85;
export const heights = {
  3: width * 0.7105263157894737,
  4: width * 0.782608695652174,
  5: width * 0.8333333333333334,
  6: width * 0.8709677419354839,
  7: width * 0.907563025210084,
  8: width * 0.9230769230769231,
};

const thumbnailConfig = {
  axisLabels: true,
  turnIndicator: true,
  unplayedPieces: true,
  padding: true,
  bgAlpha: 1,
};

export default {
  name: "ThemeSelectorOption",
  components: { GameThumbnail },
  props: {
    option: Object,
    isCurrent: Boolean,
  },
  data() {
    return {};
  },
  computed: {
    theme() {
      return this.option.theme;
    },
    game() {
      return this.$store.state.game;
    },
    // The textures of the theme's own materials, each once, the board's
    // first, then the pieces' (utils/materials.js themeTextures); none for a
    // theme without materials of its own, whatever mine are. The theme on
    // the board as it is drawn, with the editors' changes to it not yet kept
    // (the Materials dialog's to its own materials among them; its changes
    // to mine are not the theme's)
    materials() {
      const { ui } = this.$store.state;
      const current = Boolean(ui.theme) && ui.theme.id === this.theme.id;
      const theme = current ? ui.theme : this.theme;
      const style = theme.boardStyle;
      return themeTextures(theme, {
        checker: Boolean(theme.boardChecker),
        // (a styled board draws its dark squares' colour as the ground,
        // as the Materials dialog's `shaped`)
        shaped: style !== "blank" && BOARD_STYLES.includes(style),
      })
        .map((texture) => this.$t("materials.textures." + texture))
        .join(", ");
    },
    // The theme's own lighting preset's name (utils/lighting.js), Indoor too
    // where it names it; none for a theme that names none. The theme on the
    // board as it is drawn, as `materials`.
    lighting() {
      const { ui } = this.$store.state;
      const current = Boolean(ui.theme) && ui.theme.id === this.theme.id;
      const preset = lightingPreset((current ? ui.theme : this.theme).lighting);
      return preset ? this.$t(LIGHTING_LABELS[preset]) : "";
    },
    // Under the name: the textures, then the lighting
    details() {
      return [this.materials, this.lighting].filter(Boolean).join(" · ");
    },
    config() {
      return { ...this.game.config, ...thumbnailConfig, theme: this.theme };
    },
    size() {
      return {
        width,
        height: heights[this.game.config.size],
      };
    },
  },
  methods: {
    remove() {
      if (this.isCurrent) {
        return;
      }
      return this.$emit("remove", this.option.value);
    },
  },
};
</script>
