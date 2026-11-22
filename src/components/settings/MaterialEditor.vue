<template>
  <div class="material-editor">
    <!-- The slot: everything, a piece's part (each player's while they
         differ), the board's, or the frame -->
    <div data-material-slot>
      <q-select
        :value="selected"
        @input="select"
        :options="slotOptions"
        :display-value="selectedLabel"
        :dark="dark"
        behavior="menu"
        transition-show="none"
        transition-hide="none"
        map-options
        emit-value
        filled
        square
      >
        <template v-slot:prepend>
          <q-icon name="materials" />
        </template>
        <template v-slot:option="scope">
          <q-item-label
            v-if="scope.opt.header"
            class="material-slot-header"
            header
          >
            {{ scope.opt.label }}
          </q-item-label>
          <q-item
            v-else
            v-bind="scope.itemProps"
            v-on="scope.itemEvents"
            :data-slot-option="scope.opt.value"
            :class="{ 'material-slot-own': scope.opt.own }"
            dense
          >
            <q-item-section>
              <q-item-label>{{ scope.opt.label }}</q-item-label>
              <q-item-label caption>{{ scope.opt.caption }}</q-item-label>
            </q-item-section>
          </q-item>
        </template>
      </q-select>
    </div>

    <!-- Where its material comes from, and the way back for one of its own -->
    <q-item class="material-source" :dark="dark" dense>
      <q-item-section>
        <q-item-label caption>{{ captionOf(source) }}</q-item-label>
      </q-item-section>
      <q-item-section v-if="source === 'own'" side>
        <q-btn
          data-material-use
          :label="useLabel"
          @click="clear"
          icon="undo"
          no-caps
          flat
          dense
        />
      </q-item-section>
    </q-item>

    <smooth-reflow class="material-fields" height-only>
      <setting-row :entry="allEntries.texture" :dark="dark" />
      <q-item
        v-if="sharedText"
        data-material-shared
        class="material-shared"
        :dark="dark"
        dense
      >
        <q-item-section>
          <q-item-label caption>{{ sharedText }}</q-item-label>
        </q-item-section>
      </q-item>
      <setting-row
        v-for="entry in fieldEntries"
        :key="entry.id"
        :entry="entry"
        :dark="dark"
      />
    </smooth-reflow>

    <q-separator :dark="dark" />

    <!-- The players' pieces: the same, or each their own -->
    <setting-row :entry="syncEntry" :dark="dark" />
    <smooth-reflow height-only>
      <q-item v-if="!sync" class="material-copy" :dark="dark">
        <q-item-section>
          <div class="row no-wrap q-gutter-sm">
            <q-btn
              v-for="[from, to] in copies"
              :key="from"
              :data-material-copy="`${from}-${to}`"
              :aria-label="$t(`Copy Player ${from} to Player ${to}`)"
              :label="`${from} → ${to}`"
              @click="copy(from, to)"
              icon="copy"
              class="col"
              no-caps
              outline
            >
              <hint>{{ $t(`Copy Player ${from} to Player ${to}`) }}</hint>
            </q-btn>
          </div>
        </q-item-section>
      </q-item>
    </smooth-reflow>
  </div>
</template>

<script>
import { cloneDeep, intersection } from "lodash";
import {
  BOARD_SLOTS,
  DEFAULTS,
  FIELDS,
  PIECE_SLOTS,
  SLOT_GROUP,
  copyPlayer,
  normalizeMaterial,
  normalizeMaterialSet,
  setSlot,
  setSync,
  slotAlpha,
  slotColorChanges,
  slotColors,
  slotSource,
} from "../../utils/materials";
import { configScope, localEntry } from "../../settings/scope";

// Brushed Metal's suggestion, for a slot at its defaults
const METAL = { metalness: 1, roughness: 0.35 };
// The slider fields, in the order they are shown
const TEXTURED_FIELDS = [
  "pattern",
  "uniqueness",
  "roughness",
  "metalness",
  "sheen",
  "clearcoat",
  "bump",
];
const NEED_TEXTURE = ["pattern", "uniqueness", "bump"];
const LAYERS = ["sheen", "clearcoat"];
const BORDERS = ["flatBorder", "capBorder"];
// What may be glass: all but the rings
const GLASS_SLOTS = [...PIECE_SLOTS, ...BOARD_SLOTS].filter(
  (slot) => slot !== "rings"
);
const round = (value) => Math.round(value * 100) / 100;

export default {
  name: "MaterialEditor",
  // The rows below read and write this editor's material, not the store
  provide() {
    const editor = this;
    const scope = { hotkeys: false };
    [
      "rootState",
      "disabledOptions",
      "byId",
      "childrenOf",
      "entriesIn",
      "set",
    ].forEach(
      (name) => (scope[name] = (...args) => editor.fieldScope[name](...args))
    );
    return { settingsScope: scope };
  },
  props: {
    // A MaterialSet
    value: Object,
    // The theme's colours
    colors: Object,
    checker: Boolean,
    dark: { type: Boolean, default: null },
    lowQuality: Boolean,
  },
  data() {
    return { selected: "all" };
  },
  computed: {
    set() {
      return normalizeMaterialSet(this.value);
    },
    sync() {
      return this.set.players.sync;
    },
    // The slot chosen and its player (1 with sync on, or for none)
    slot() {
      return this.selected.split(":")[0];
    },
    player() {
      return Number(this.selected.split(":")[1]) || 1;
    },
    colorOptions() {
      return { player: this.player, sync: this.sync, checker: this.checker };
    },
    slotOptions() {
      const option = (slot, player) => {
        const source = slotSource(this.set, slot, player || 1);
        return {
          value: player ? `${slot}:${player}` : slot,
          label: this.labelOf(slot),
          caption: this.captionOf(source),
          own: source === "own",
        };
      };
      const header = (label) => ({
        value: "header:" + label,
        label,
        header: true,
        disable: true,
      });
      const pieces = (player) =>
        PIECE_SLOTS.map((slot) => option(slot, player));
      return [
        option("all"),
        ...(this.sync
          ? [header(this.$t("Pieces")), ...pieces()]
          : [1, 2].flatMap((n) => [
              header(this.$t("materials.player", { n })),
              ...pieces(n),
            ])),
        header(this.$t("materials.board")),
        ...BOARD_SLOTS.filter((slot) => slot !== "frame").map((slot) =>
          option(slot)
        ),
        header(this.$t("materials.frame")),
        option("frame"),
      ];
    },
    selectedLabel() {
      const label = this.labelOf(this.slot);
      return !this.sync && PIECE_SLOTS.includes(this.slot)
        ? `${this.$t("materials.player", { n: this.player })}: ${label}`
        : label;
    },
    source() {
      return slotSource(this.set, this.slot, this.player);
    },
    // What clearing it would give it
    useLabel() {
      const cleared = setSlot(this.set, this.slot, this.player, null);
      const source = slotSource(cleared, this.slot, this.player);
      return source === "square"
        ? this.$t("materials.useSquares")
        : this.$t("materials.use", { name: this.sourceName(source) });
    },
    // The slot's material, as it is drawn: its own or what it takes
    material() {
      return this.materialOf(this.slot, this.player);
    },
    defaults() {
      return DEFAULTS[SLOT_GROUP[this.slot]] || DEFAULTS.piece;
    },
    alpha() {
      return slotAlpha(this.colors, this.slot, this.colorOptions);
    },
    isGlass() {
      return GLASS_SLOTS.concat("all").includes(this.slot) && this.alpha < 1;
    },
    // The other slots whose colour its Glass and Opacity change
    shared() {
      if (this.slot === "all") {
        return [];
      }
      const keys = slotColors(this.slot, this.colorOptions);
      return GLASS_SLOTS.filter(
        (slot) =>
          slot !== this.slot &&
          intersection(keys, slotColors(slot, this.colorOptions)).length
      );
    },
    // Under the texture: what else its Glass changes, or, for Everything,
    // what its Glass leaves alone
    sharedText() {
      if (this.slot === "all") {
        return this.$t("hint.glassEverything");
      }
      return this.isGlass && this.shared.length
        ? this.$t("materials.shared", {
            slots: this.shared.map((slot) => this.labelOf(slot)).join(", "),
          })
        : "";
    },
    // The rows' view of the material: { material: values, editor: what
    // the rows' rules read }
    fieldState() {
      return {
        material: {
          ...this.material,
          texture: this.isGlass ? "glass" : this.material.texture,
          opacity: round(this.alpha),
          sync: this.sync,
        },
        editor: {
          lowQuality: this.lowQuality,
          border: BORDERS.includes(this.slot),
        },
      };
    },
    allEntries() {
      const slider = (field, fields = {}) =>
        localEntry("material:" + field, {
          label: "materials.fields." + field,
          control: "slider",
          min: 0,
          max: 1,
          step: 0.05,
          format: (value) => String(round(value)),
          set: (dispatch, value) => this.setField(field, value),
          ...fields,
        });
      const textures = ["none", "stone", "wood", "metal"].concat(
        this.slot === "rings" ? [] : ["glass"]
      );
      return {
        texture: localEntry("material:texture", {
          label: "materials.fields.texture",
          control: "select",
          dropdown: true,
          options: textures.map((value) => ({
            label: "materials.textures." + value,
            value,
          })),
          set: (dispatch, value) => this.setTexture(value),
        }),
        opacity: slider("opacity", {
          min: 0.05,
          max: 0.95,
          set: (dispatch, value) => this.setOpacity(value),
        }),
        frost: slider("frost", {
          disabledWhen: (state) => state.editor.border,
          disabledHint: "hint.borderFrost",
        }),
        ...Object.fromEntries(
          TEXTURED_FIELDS.map((field) => [
            field,
            slider(field, {
              ...(NEED_TEXTURE.includes(field)
                ? {
                    disabledWhen: (state) => state.material.texture === "none",
                    disabledHint: "hint.materialNeedsTexture",
                  }
                : {}),
              ...(LAYERS.includes(field)
                ? {
                    disabledWhen: (state) => state.editor.lowQuality,
                    disabledHint: "hint.notAtLowQuality",
                  }
                : {}),
            }),
          ])
        ),
        sync: localEntry("material:sync", {
          label: "Same Materials for Both Players",
          set: (dispatch, value) => this.setSync(value),
        }),
      };
    },
    // Under the texture; under Glass, its opacity and frost alone
    fieldEntries() {
      const fields = this.isGlass ? ["opacity", "frost"] : TEXTURED_FIELDS;
      return fields.map((field) => this.allEntries[field]);
    },
    syncEntry() {
      return this.allEntries.sync;
    },
    fieldScope() {
      return configScope({
        state: () => this.fieldState,
        ids: [],
        local: Object.values(this.allEntries),
      });
    },
    copies() {
      return [
        [1, 2],
        [2, 1],
      ];
    },
  },
  watch: {
    // A piece's slot is the players' together, or player 1's
    sync(sync) {
      if (PIECE_SLOTS.includes(this.slot)) {
        this.selected = sync ? this.slot : `${this.slot}:1`;
      }
    },
  },
  created() {
    if (!this.sync && PIECE_SLOTS.includes(this.slot)) {
      this.selected = `${this.slot}:1`;
    }
  },
  methods: {
    select(value) {
      this.selected = value;
    },
    labelOf(slot) {
      return this.$t("materials." + (slot === "all" ? "everything" : slot));
    },
    // A source by name: a slot's label, or Default
    sourceName(source) {
      return source === "default"
        ? this.$t("materials.default")
        : this.labelOf(source);
    },
    captionOf(source) {
      switch (source) {
        case "own":
          return this.$t("materials.own");
        case "default":
          return this.$t("materials.default");
        case "square":
          return this.$t("materials.squares");
        default:
          return this.$t("materials.uses", { name: this.sourceName(source) });
      }
    },
    // A slot's material as it is drawn: its own, its nearest parent's, or
    // its defaults; all's over its defaults. Rings without their own show
    // the light squares'.
    materialOf(slot, player) {
      const source = slotSource(this.set, slot, player);
      const at = source === "own" ? slot : source;
      const defaults = cloneDeep(DEFAULTS[SLOT_GROUP[slot]] || DEFAULTS.piece);
      if (at === "all") {
        return { ...defaults, ...cloneDeep(this.set.all) };
      }
      if (at === "square") {
        return this.materialOf("board1", player);
      }
      if (at === "default") {
        return defaults;
      }
      const own = PIECE_SLOTS.includes(at)
        ? this.set.players[this.sync ? 1 : player][at]
        : this.set[at];
      return normalizeMaterial(own, SLOT_GROUP[at]) || defaults;
    },
    // The slot made its own with `changes`; all's keeps only what is set
    write(changes) {
      const material =
        this.slot === "all"
          ? { ...(this.set.all || {}), ...changes }
          : { ...this.material, ...changes };
      this.$emit("input", setSlot(this.set, this.slot, this.player, material));
    },
    setField(field, value) {
      if (FIELDS.includes(field)) {
        this.write({ [field]: value });
      }
    },
    // Glass writes the colour alone; another texture makes it opaque again
    // and the slot its own
    setTexture(texture) {
      if (texture === "glass") {
        this.emitColors(
          slotColorChanges(this.colors, this.slot, this.colorOptions, "glass")
        );
        return;
      }
      if (this.isGlass) {
        this.emitColors(
          slotColorChanges(this.colors, this.slot, this.colorOptions, 1)
        );
      }
      const changes = { texture };
      if (
        texture === "metal" &&
        this.material.metalness === this.defaults.metalness &&
        this.material.roughness === this.defaults.roughness
      ) {
        Object.assign(changes, METAL);
      }
      this.write(changes);
    },
    setOpacity(alpha) {
      this.emitColors(
        slotColorChanges(this.colors, this.slot, this.colorOptions, alpha)
      );
    },
    emitColors(changes) {
      if (Object.keys(changes).length) {
        this.$emit("colors", changes);
      }
    },
    clear() {
      this.$emit("input", setSlot(this.set, this.slot, this.player, null));
    },
    setSync(on) {
      this.$emit("input", setSync(this.set, on));
    },
    copy(from, to) {
      this.$emit("input", copyPlayer(this.set, from, to));
    },
  },
};
</script>

<style lang="scss">
.material-editor {
  .material-source {
    min-height: 0;
  }
  .material-shared {
    min-height: 0;
    padding-top: 0;
  }
}
.material-slot-header {
  padding-top: 8px;
  padding-bottom: 4px;
}
.material-slot-own .q-item__label--caption {
  color: var(--q-color-primary);
}
</style>
