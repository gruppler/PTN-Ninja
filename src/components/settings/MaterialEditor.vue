<template>
  <div
    class="material-editor"
    :class="{ 'material-editor--wide': wide }"
    :data-material-layout="wide ? 'wide' : 'narrow'"
  >
    <q-resize-observer @resize="resize" />
    <!-- One reflow for every change of height: the page's and the
         fields' (nested, two would fight) -->
    <smooth-reflow class="material-pages" height-only>
      <div class="material-columns">
        <!-- The parts, each with its material: tapped, its editor -->
        <transition :name="transition">
          <q-list
            v-if="wide || !chosen"
            key="parts"
            class="material-parts"
            tabindex="-1"
            :dark="dark"
          >
            <template v-for="item in listItems">
              <q-item-label
                v-if="item.header"
                :key="item.key"
                :class="item.sub ? 'material-subgroup' : 'material-group'"
                header
              >
                {{ item.label }}
              </q-item-label>
              <!-- The players' pieces: the same, or each their own -->
              <setting-row
                v-else-if="item.sync"
                :key="item.key"
                :entry="syncEntry"
                :dark="dark"
              />
              <div v-else-if="item.copy" :key="item.key">
                <div v-if="!sync" class="material-copy row no-wrap q-px-sm">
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
                    flat
                  >
                    <hint>{{ $t(`Copy Player ${from} to Player ${to}`) }}</hint>
                  </q-btn>
                </div>
              </div>
              <q-item
                v-else
                :key="item.key"
                :data-material-part="item.key"
                :active="wide && shown === item.key"
                active-class="material-part--active"
                :dark="dark"
                @click="open(item.key)"
                clickable
              >
                <q-item-section avatar>
                  <div
                    class="material-swatch"
                    :class="`material-swatch--${item.look}`"
                    :style="{ backgroundColor: item.color }"
                  />
                </q-item-section>
                <q-item-section>
                  <q-item-label>{{ item.label }}</q-item-label>
                  <q-item-label caption>
                    <span data-material-look>{{ item.lookName }}</span>
                    ·
                    <span
                      data-material-source
                      :class="{ 'material-own': item.own }"
                      >{{ item.caption }}</span
                    >
                  </q-item-label>
                </q-item-section>
                <q-item-section v-if="!wide" side>
                  <q-icon name="forward" />
                </q-item-section>
              </q-item>
            </template>
            <!-- (under the parts: what the dialog adds there, its Import) -->
            <slot name="parts-foot" />
          </q-list>
        </transition>

        <!-- The part's material -->
        <transition :name="transition">
          <div
            v-if="shown"
            :key="wide ? 'part' : shown"
            class="material-part"
            tabindex="-1"
            :data-material-editing="shown"
          >
            <!-- Its name (beside the list; else in the dialog's header),
                 where its material comes from, and the way back for one of
                 its own -->
            <q-item class="material-source" :dark="dark" dense>
              <q-item-section>
                <q-item-label v-if="wide" class="material-part-name">
                  {{ partLabel(shown) }}
                </q-item-label>
                <q-item-label caption data-material-part-source>
                  {{ captionOf(source) }}
                </q-item-label>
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

            <!-- The other parts with the same material: changed with it,
                 or (off) this one alone -->
            <q-item
              v-if="linked.length"
              data-material-linked
              :dark="dark"
              tag="label"
              v-ripple
            >
              <q-item-section>
                <q-item-label>
                  {{ $tc("materials.linked", linked.length) }}
                </q-item-label>
                <q-item-label caption>{{ linkedNames }}</q-item-label>
              </q-item-section>
              <q-item-section side>
                <q-toggle :value="linkOn" @input="setLinkOn" :dark="dark" />
              </q-item-section>
            </q-item>

            <!-- Its texture, from swatches -->
            <div
              class="material-textures"
              role="radiogroup"
              :aria-label="$t('materials.fields.texture')"
              @keydown="tileKey"
            >
              <q-btn
                v-for="texture in textures"
                :key="texture"
                class="material-texture"
                :class="{ 'material-texture--chosen': texture === look }"
                role="radio"
                :aria-checked="String(texture === look)"
                :tabindex="texture === look ? 0 : -1"
                :data-texture="texture"
                @click="setTexture(texture)"
                no-caps
                flat
              >
                <div class="column items-center no-wrap full-width">
                  <div
                    class="material-swatch"
                    :class="`material-swatch--${texture}`"
                    :style="{ backgroundColor: swatchColor(texture) }"
                  />
                  <div class="material-texture-label">
                    {{ $t("materials.textures." + texture) }}
                  </div>
                </div>
              </q-btn>
            </div>

            <!-- A piece's border: the piece's own, whatever its texture -->
            <setting-row v-if="borderEntry" :entry="borderEntry" :dark="dark" />

            <div class="material-fields">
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
              <template v-for="entry in fieldEntries">
                <!-- Scale, and Scale Y and Z under it while they are
                     apart, with the link between them on Scale's label line
                     (the sliders keep the card's width) -->
                <div
                  v-if="entry.id === 'material:scale'"
                  :key="entry.id"
                  class="material-scale"
                >
                  <setting-row :entry="entry" :dark="dark" />
                  <template v-if="!scaleLinked">
                    <setting-row
                      v-for="field in ['scaleY', 'scaleZ']"
                      :key="field"
                      :entry="allEntries[field]"
                      :dark="dark"
                    />
                  </template>
                  <q-btn
                    data-material-scale-link
                    class="material-scale-link"
                    :icon="scaleLinked ? 'scale_linked' : 'scale_unlinked'"
                    :aria-label="$t('materials.sameScale')"
                    :aria-pressed="String(scaleLinked)"
                    :color="scaleLinked ? 'primary' : null"
                    @click="linkScale(!scaleLinked)"
                    flat
                    round
                    dense
                  >
                    <hint>{{ $t("materials.sameScale") }}</hint>
                  </q-btn>
                </div>
                <setting-row
                  v-else
                  :key="entry.id"
                  :entry="entry"
                  :dark="dark"
                />
              </template>
              <!-- Back to its look's own numbers -->
              <q-item class="material-reset-look" :dark="dark" dense>
                <q-item-section>
                  <q-btn
                    data-material-reset-look
                    class="self-start"
                    :label="resetLabel"
                    :disable="lookIsDefault"
                    @click="resetLook"
                    icon="undo"
                    no-caps
                    flat
                    dense
                  />
                </q-item-section>
              </q-item>
            </div>
          </div>
        </transition>
      </div>
    </smooth-reflow>
  </div>
</template>

<script>
import { intersection, isEqual, pick } from "lodash";
import {
  BOARD_SLOTS,
  BORDERED_SLOTS,
  BORDERS,
  CAP_BORDERS,
  DEFAULT_BORDER,
  FIELDS,
  FIELD_ORDER,
  FRAME_LAYOUTS,
  GLASS_SLOTS,
  LAYING_FIELDS,
  LAYOUTS,
  MAX_RINGS,
  ORIENTED_SLOTS,
  PIECE_SLOTS,
  SLOT_GROUP,
  collapse,
  copyPlayer,
  drawnBorder,
  isSeamless,
  normalizeMaterialSet,
  partsColorChanges,
  setSlot,
  setSync,
  slotAlpha,
  slotColors,
  slotMaterial,
  slotSource,
  TEXTURES,
  WOOD_FIELDS,
  textureDefaults,
} from "../../utils/materials";
import { pieceColor } from "../../utils/pieceColors";
import { boardSideColors } from "../../scene3d/theme";
import { configScope, localEntry } from "../../settings/scope";

// The fields, every one that applies shown at once, in FIELD_ORDER
// (utils/materials.js). Pattern is shown as Contrast: how strongly the
// texture's pattern shows (on wood, its colour variation too:
// utils/materials.js FIELDS). How the pattern is laid (LAYING_FIELDS: the
// board squares' and the frame's alone) is a row of buttons for Layout,
// and sliders; the rest are sliders (Scale Y and Z, apart from Scale,
// shown with it: the template; Frost is glass's, under its Opacity). No
// Metalness: the texture decides it, utils/materials.js textureMetalness.
// Wood's own (utils/materials.js WOOD_FIELDS), its Cavity, is shown for wood
// alone, and off while Bump, which scales it, is 0.
// The pattern's own: not shown without a texture
const PATTERN_FIELDS = ["scale", "pattern", ...LAYING_FIELDS];
// The fields an edit writes besides FIELDS
const PATTERN_WAYS = ["scaleY", "scaleZ", ...LAYING_FIELDS];
// A piece's own, for any texture (Everything's, Flats' and Capstones')
const PIECE_WAYS = ["border"];
// What choosing a texture keeps of the part's (Reset alone puts them
// back): its border and how it lays its pattern
const KEPT_WAYS = ["border", ...LAYING_FIELDS];
// Each border part, by the piece whose border it draws: not offered where
// that piece's border is None
const BORDER_OF = { flatBorder: "flat", capBorder: "cap" };
// Which layouts a slot lays its pattern by: the board's squares' parts'
// (LAYOUTS, with an angle and rings) or the frame's own (FRAME_LAYOUTS,
// with an angle for One Piece); none for any other part
const layoutsOf = (slot) =>
  ORIENTED_SLOTS.includes(slot)
    ? LAYOUTS
    : slot === "frame"
    ? FRAME_LAYOUTS
    : null;
// Which of LAYING_FIELDS a slot shows for its material: every one on the
// squares, Ring Angle only once there are rings; the frame's Layout, and
// its Angle for One Piece
const layingShown = (slot, material) => {
  if (ORIENTED_SLOTS.includes(slot)) {
    return LAYING_FIELDS.filter(
      (field) => field !== "ringAngle" || material.rings > 0
    );
  }
  if (slot === "frame") {
    return isSeamless(material.layout) ? ["layout", "angle"] : ["layout"];
  }
  return [];
};
// An angle as shown: in degrees
const degrees = (value) => `${Math.round(value)}°`;
// Scale's other two ways, apart from it
const SCALE_WAYS = ["scaleY", "scaleZ"];
const NEED_TEXTURE = ["uniqueness", "bump"];
const LAYERS = ["sheen", "clearcoat"];
// The border parts
const BORDER_SLOTS = ["flatBorder", "capBorder"];
// The editor beside the parts, at least this wide (px): else one page at a
// time
const WIDE = 600;
const round = (value) => Math.round(value * 100) / 100;
// How a page change eases the dialog's height: as smooth-reflow does
const PAGE_MS = 300;
const PAGE_EASE = `${PAGE_MS}ms cubic-bezier(0.25, 0.8, 0.5, 1)`;
// The user's own scrolling, which ends the list's being kept in place
const FOLLOW_ENDS = ["wheel", "touchstart", "pointerdown", "keydown"];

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
    // Whether the theme's board style lays a shape on each square, on a
    // ground drawn in the dark squares' colour (Dark Squares then draws the
    // ground; with neither this nor `checker`, it draws nothing and is not
    // offered)
    shaped: Boolean,
    dark: { type: Boolean, default: null },
    lowQuality: Boolean,
    // The part open ("flat", "flat:2" while the players differ, …), or
    // null for the list of parts: the route's. A row tapped emits `open`
    // (the part, and whether it replaces what is shown rather than going
    // over it).
    part: String,
  },
  data() {
    return {
      width: 0,
      transition: "material-forward",
      // Whether an edit changes the other parts with the same material
      // too (on each time the dialog opens), and which they are: decided
      // when a part is opened or the toggle turned on, never mid-drag
      linkOn: true,
      linked: [],
    };
  },
  computed: {
    // Whether the open part has a material of its own
    ownsShown() {
      return Boolean(this.shown) && this.owns(this.shown);
    },
    set() {
      return normalizeMaterialSet(this.value);
    },
    sync() {
      return this.set.players.sync;
    },
    wide() {
      return this.width >= WIDE;
    },
    // The part asked for, if there is one: a piece's for both players
    // while they are the same, player 1's while they differ
    // (a border's part where the piece's border is None: the piece's)
    chosen() {
      let [slot, player] = (this.part || "").split(":");
      if (PIECE_SLOTS.includes(slot)) {
        player = player === "2" ? 2 : 1;
        if (!this.offered(slot, player)) {
          slot = BORDER_OF[slot];
        }
        return this.sync ? slot : `${slot}:${player}`;
      }
      return slot === "all" || this.boardSlots.includes(slot) ? slot : null;
    },
    // The board's parts offered: Dark Squares only where it draws something
    boardSlots() {
      return BOARD_SLOTS.filter(
        (slot) => slot !== "board2" || this.checker || this.shaped
      );
    },
    // The part whose editor shows: beside the list, Everything until one
    // is chosen
    shown() {
      return this.chosen || (this.wide ? "all" : null);
    },
    // Its slot and player (1 with sync on, or for none)
    slot() {
      return (this.shown || "all").split(":")[0];
    },
    player() {
      return Number((this.shown || "all").split(":")[1]) || 1;
    },
    // In the dialog's header while a part's page is shown alone
    title() {
      return this.chosen && !this.wide ? this.partLabel(this.chosen) : null;
    },
    linkedNames() {
      return this.linked.map((part) => this.partLabel(part)).join(", ");
    },
    // Every part's key in the list but Everything
    partKeys() {
      const pieces = this.sync
        ? this.pieceSlots(1)
        : [1, 2].flatMap((n) =>
            this.pieceSlots(n).map((slot) => `${slot}:${n}`)
          );
      return [...pieces, ...this.boardSlots];
    },
    // The list: headers, the players' rows and each part
    listItems() {
      const header = (label, sub = false) => ({
        key: "header:" + label,
        header: true,
        sub,
        label,
      });
      const pieces = (player) =>
        this.pieceSlots(player || 1).map((slot) => this.partItem(slot, player));
      return [
        this.partItem("all"),
        header(this.$t("Pieces")),
        { key: "sync", sync: true },
        { key: "copy", copy: true },
        ...(this.sync
          ? pieces()
          : [1, 2].flatMap((n) => [
              header(this.$t("materials.player", { n }), true),
              ...pieces(n),
            ])),
        header(this.$t("materials.board")),
        ...this.boardSlots
          .filter((slot) => slot !== "frame")
          .map((slot) => this.partItem(slot)),
        header(this.$t("materials.frame")),
        this.partItem("frame"),
      ];
    },
    colorOptions() {
      return this.colorOptionsOf(this.player);
    },
    source() {
      return slotSource(this.set, this.slot, this.player);
    },
    // What clearing it would give it
    useLabel() {
      const cleared = setSlot(this.set, this.slot, this.player, null);
      const source = slotSource(cleared, this.slot, this.player);
      return this.$t("materials.use", { name: this.sourceName(source) });
    },
    // The slot's material, as it is drawn: its own or what it takes
    material() {
      return this.materialOf(this.slot, this.player);
    },
    group() {
      return SLOT_GROUP[this.slot] || "piece";
    },
    // Whether it shows its look's own numbers (textureDefaults'; glass's:
    // half see-through, unfrosted), which Reset puts back
    lookIsDefault() {
      if (this.isGlass) {
        return round(this.alpha) === 0.5 && this.material.frost === 0;
      }
      // (Everything's: its texture alone, its border Ring, as Reset leaves
      // it)
      if (this.slot === "all") {
        return Object.entries(this.set.all || {}).every(
          ([field, value]) =>
            field === "texture" ||
            (field === "border" && value === DEFAULT_BORDER)
        );
      }
      const look = textureDefaults(this.material.texture, this.group);
      return (
        [...FIELDS, ...PATTERN_WAYS, ...PIECE_WAYS].every(
          (field) => field === "frost" || this.material[field] === look[field]
        ) &&
        WOOD_FIELDS.every(
          (field) => (this.material[field] || 0) === (look[field] || 0)
        )
      );
    },
    // What its reset puts back: Glass's Opacity and Frost (it stays Glass),
    // or its texture's numbers and a border of Ring
    resetLabel() {
      if (this.isGlass) {
        return this.$t("materials.resetGlass");
      }
      return this.look === "none"
        ? this.$t("Reset to Defaults")
        : this.$t("materials.resetLook", {
            texture: this.$t("materials.textures." + this.look),
          });
    },
    alpha() {
      return slotAlpha(this.colors, this.slot, this.colorOptions);
    },
    isGlass() {
      return this.glassAt(this.slot, this.player);
    },
    // What it shows: its texture, or glass
    look() {
      return this.isGlass ? "glass" : this.material.texture;
    },
    // (Glass for the pieces' parts alone: the board's, panel's and
    // frame's colours are for blending, never glass)
    textures() {
      return GLASS_SLOTS.includes(this.slot)
        ? TEXTURES.concat(["glass"])
        : TEXTURES;
    },
    // Whether Scale is the pattern's every way (no Scale Y or Z of its own)
    scaleLinked() {
      return SCALE_WAYS.every(
        (field) => typeof this.material[field] !== "number"
      );
    },
    // The other slots whose colour its Glass and Opacity change
    shared() {
      if (this.slot === "all") {
        return [];
      }
      const keys = slotColors(this.slot, this.colorOptions);
      return PIECE_SLOTS.filter(
        (slot) =>
          slot !== this.slot &&
          intersection(keys, slotColors(slot, this.colorOptions)).length
      );
    },
    // Under the textures: what else its Glass changes, or, for Everything,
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
          // (Scale Y and Z as Scale where they have none of their own)
          ...Object.fromEntries(
            SCALE_WAYS.map((field) => [
              field,
              typeof this.material[field] === "number"
                ? this.material[field]
                : this.material.scale,
            ])
          ),
          // (wood's own, absent at 0)
          ...Object.fromEntries(
            WOOD_FIELDS.map((field) => [field, this.material[field] || 0])
          ),
          texture: this.look,
          // (as it is drawn: a capstone holds no Edge)
          border: drawnBorder(this.material.border, this.slot),
          opacity: round(this.alpha),
          sync: this.sync,
        },
        editor: {
          lowQuality: this.lowQuality,
          border: BORDER_SLOTS.includes(this.slot),
          // (a One Piece board's squares, or frame, are one pattern:
          // Uniqueness unread; but with rings, whose corners are each their
          // own cut and read it)
          seamless:
            Boolean(layoutsOf(this.slot)) &&
            isSeamless(this.material.layout) &&
            !(ORIENTED_SLOTS.includes(this.slot) && this.material.rings > 0),
        },
      };
    },
    allEntries() {
      const slider = (field, fields = {}) =>
        localEntry("material:" + field, {
          label: "materials.fields." + field,
          control: "slider",
          inline: true,
          min: 0,
          max: 1,
          step: 0.05,
          format: (value) => String(round(value)),
          set: (dispatch, value) => this.setField(field, value),
          ...fields,
        });
      return {
        opacity: slider("opacity", {
          min: 0.05,
          max: 0.95,
          set: (dispatch, value) => this.setOpacity(value),
        }),
        frost: slider("frost", {
          disabledWhen: (state) => state.editor.border,
          disabledHint: "hint.borderFrost",
        }),
        border: localEntry("material:border", {
          label: "materials.fields.border",
          control: "select",
          options: (this.slot === "cap" ? CAP_BORDERS : BORDERS).map(
            (value) => ({ label: "materials.borders." + value, value })
          ),
          set: (dispatch, value) => this.setField("border", value),
        }),
        // (a row of buttons, each with its picture: three for the squares,
        // two for the frame)
        layout: localEntry("material:layout", {
          label: "materials.fields.layout",
          control: "select",
          options: (layoutsOf(this.slot) || LAYOUTS).map((value) => ({
            label: "materials.layouts." + value,
            value,
            icon: "layout_" + value,
          })),
          set: (dispatch, value) => this.setField("layout", value),
        }),
        angle: slider("angle", {
          min: 0,
          max: 165,
          step: 15,
          format: degrees,
        }),
        rings: slider("rings", {
          min: 0,
          max: MAX_RINGS,
          step: 1,
          format: (value) =>
            value === 0
              ? this.$t("Off")
              : value >= MAX_RINGS
              ? this.$t("materials.allRings")
              : String(value),
        }),
        ringAngle: slider("ringAngle", {
          min: 0,
          max: 165,
          step: 15,
          format: degrees,
        }),
        scaleY: slider("scaleY"),
        scaleZ: slider("scaleZ"),
        ...Object.fromEntries(
          FIELD_ORDER.filter((field) => !LAYING_FIELDS.includes(field)).map(
            (field) => [
              field,
              slider(field, {
                // (Scale X while Scale Y is apart from it)
                ...(field === "scale" && !this.scaleLinked
                  ? { label: "materials.fields.scaleX" }
                  : {}),
                ...(NEED_TEXTURE.includes(field)
                  ? {
                      disabledWhen: (state) =>
                        state.material.texture === "none" ||
                        (field === "uniqueness" && state.editor.seamless),
                      disabledHint: (state) =>
                        state.material.texture === "none"
                          ? "hint.materialNeedsTexture"
                          : "hint.seamlessUniqueness",
                    }
                  : {}),
                // (Cavity: in hundredths, off while Bump is 0)
                ...(field === "cavity"
                  ? {
                      step: 0.01,
                      disabledWhen: (state) => state.material.bump === 0,
                      disabledHint: "hint.cavityNeedsBump",
                    }
                  : {}),
                // (still edited at Low, where they aren't drawn: a warning)
                ...(LAYERS.includes(field)
                  ? {
                      warningWhen: (state) => state.editor.lowQuality,
                      warningHint: "hint.notAtLowQuality",
                    }
                  : {}),
              }),
            ]
          )
        ),
        sync: localEntry("material:sync", {
          label: "Same Materials for Both Players",
          set: (dispatch, value) => this.setSync(value),
        }),
      };
    },
    // Every field that applies, in FIELD_ORDER; under Glass, its opacity
    // and frost alone
    fieldEntries() {
      const fields = this.isGlass
        ? ["opacity", "frost"]
        : FIELD_ORDER.filter(
            (field) =>
              (this.look !== "none" || !PATTERN_FIELDS.includes(field)) &&
              (this.look === "wood" || !WOOD_FIELDS.includes(field)) &&
              (!LAYING_FIELDS.includes(field) ||
                layingShown(this.slot, this.material).includes(field))
          );
      return fields.map((field) => this.allEntries[field]);
    },
    // Everything's, Flats' and Capstones', whatever the texture
    borderEntry() {
      return BORDERED_SLOTS.includes(this.slot) ? this.allEntries.border : null;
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
  mounted() {
    // Whether a page change came from the keyboard, for where focus goes
    window.addEventListener("keydown", this.keyed, true);
    window.addEventListener("pointerdown", this.pointed, true);
  },
  beforeDestroy() {
    clearTimeout(this.easing);
    cancelAnimationFrame(this.scrolling);
    this.stopFollowing();
    window.removeEventListener("keydown", this.keyed, true);
    window.removeEventListener("pointerdown", this.pointed, true);
  },
  watch: {
    // A piece's part is the players' together, or player 1's: the route
    // follows what is shown
    chosen(chosen, was) {
      if (chosen && this.part !== chosen) {
        this.$emit("open", chosen, true);
      }
      if (this.wide) {
        this.transition = "material-fade";
      } else if (Boolean(chosen) !== Boolean(was)) {
        this.turnPage(chosen ? "material-forward" : "material-back");
        this.focusPage(chosen ? null : was);
      }
    },
    title: {
      handler(title) {
        this.$emit("page", title);
      },
      immediate: true,
    },
    shown: {
      handler() {
        this.relink();
      },
      immediate: true,
    },
    // The open part back to taking its material from elsewhere ("Use …"):
    // linked to none, so the next edit makes it its own alone. (A part
    // made its own by an edit stays linked to none until it is opened
    // again: never mid-drag.)
    ownsShown(owns) {
      if (!owns) {
        this.linked = [];
      }
    },
    // A set from elsewhere (Reset, a copy between players): the parts
    // with the same material found again
    value(value) {
      if (value !== this.emitted) {
        this.relink();
      }
    },
  },
  methods: {
    // The other parts that own a material equal to the open part's own:
    // none while it takes its material from elsewhere (an edit then makes
    // it its own, alone), and, with the players apart, none of the other
    // player's
    relink() {
      this.linked =
        this.shown && this.slot !== "all" && this.owns(this.shown)
          ? this.partKeys.filter(
              (part) =>
                part !== this.shown &&
                this.owns(part) &&
                this.samePlayer(part, this.shown) &&
                this.sameAs(part)
            )
          : [];
    },
    // (turned on: the parts with its material found again)
    setLinkOn(on) {
      this.linkOn = on;
      if (on) {
        this.relink();
      }
    },
    // Whether a piece slot is offered for `player`: a border's part only
    // where its piece's border is not None (its material kept meanwhile)
    offered(slot, player) {
      const piece = BORDER_OF[slot];
      return (
        !piece ||
        drawnBorder(this.materialOf(piece, player).border, piece) !== "none"
      );
    },
    pieceSlots(player) {
      return PIECE_SLOTS.filter((slot) => this.offered(slot, player));
    },
    // Whether a part has a material of its own
    owns(part) {
      const [slot, p] = part.split(":");
      return slotSource(this.set, slot, Number(p) || 1) === "own";
    },
    // Whether two parts are one player's, or either is the board's (with
    // the players together, no part is a player's)
    samePlayer(part, other) {
      const p = part.split(":")[1];
      const q = other.split(":")[1];
      return !p || !q || p === q;
    },
    // A part's look as compared: its material, whether it is glass, and
    // how see-through
    lookOf(part) {
      const [slot, p] = part.split(":");
      const player = Number(p) || 1;
      const glass = this.glassAt(slot, player);
      const material = this.materialOf(slot, player);
      return {
        ...material,
        frost: glass ? material.frost : 0,
        glass,
        alpha: glass
          ? round(slotAlpha(this.colors, slot, this.colorOptionsOf(player)))
          : 1,
      };
    },
    // (How the pattern is laid counts only between two parts that lay it
    // the same ways, two of the board's squares' parts: any other part
    // keeps its own, or the default, and draws none)
    sameAs(part) {
      const look = this.lookOf(part);
      const shown = this.lookOf(this.shown);
      const ways = [part, this.shown].map((key) =>
        layoutsOf(key.split(":")[0])
      );
      if (!ways[0] || ways[0] !== ways[1]) {
        LAYING_FIELDS.forEach((field) => {
          delete look[field];
          delete shown[field];
        });
      }
      // (and Border between two parts that hold one: Everything's, Flats'
      // and Capstones')
      if (
        ![part, this.shown].every((key) =>
          BORDERED_SLOTS.includes(key.split(":")[0])
        )
      ) {
        delete look.border;
        delete shown.border;
      }
      return isEqual(look, shown);
    },
    // The parts an edit goes to: this one and, with the toggle on, the
    // others with its material
    targets() {
      return [this.shown, ...(this.linkOn ? this.linked : [])];
    },
    emitSet(set) {
      this.emitted = set;
      this.$emit("input", set);
    },
    resize({ width }) {
      const wide = width >= WIDE;
      if (wide !== this.wide) {
        // (one layout for the other: no page slides in)
        this.transition = "material-fade";
      }
      this.width = width;
    },
    keyed() {
      this.byKeyboard = true;
    },
    pointed() {
      this.byKeyboard = false;
    },
    // Focus on the page that turned in, never lost to the page's body: from
    // the keyboard, on the back arrow going in and on the part's row coming
    // back (`from`), where the next key is wanted; else on the page itself,
    // which shows no ring. Only when focus was in the editor already: a
    // page turned by Back, with focus on the board, leaves it there.
    focusPage(from) {
      // (as the page turns, before what had focus may be gone with it)
      const focused = document.activeElement;
      const had = Boolean(
        this.$el &&
          focused &&
          focused.closest(".q-dialog") === this.$el.closest(".q-dialog")
      );
      this.$nextTick(() => {
        if (!this.$el || !had) {
          return;
        }
        const card = this.$el.closest(".dialog-content");
        let target = null;
        if (this.byKeyboard && card) {
          target = from
            ? this.$el.querySelector(`[data-material-part="${from}"]`)
            : card.querySelector("[data-material-back]");
        }
        if (!target) {
          target = this.$el.querySelector(
            from ? ".material-parts" : ".material-part"
          );
        }
        if (target) {
          target.focus({ preventScroll: true });
        }
      });
    },
    // The list's scroll, kept where it was as the dialog eases, till the
    // user scrolls it
    stopFollowing() {
      cancelAnimationFrame(this.scrolling);
      if (this.followScroller) {
        FOLLOW_ENDS.forEach((type) =>
          this.followScroller.removeEventListener(type, this.stopFollowing)
        );
        this.followScroller = null;
      }
    },
    // A part's page; or, beside the list, its editor
    open(part) {
      this.$emit("open", part, this.wide);
    },
    // One page for the other (the route's part changed, before it is
    // drawn), the dialog easing to its new height. The dialog scrolls a
    // page taller than it may be, and the reflow inside would then change
    // its height only in the last few frames: so its own height is eased,
    // from what it shows to what it will. Back on the list, it is scrolled
    // where it was.
    turnPage(transition) {
      const scroller = this.$el && this.$el.closest(".dialog-content");
      const pages = this.$el && this.$el.querySelector(".material-pages");
      const from = scroller ? scroller.offsetHeight : 0;
      this.transition = transition;
      if (!scroller || !pages) {
        return;
      }
      const back = transition === "material-back";
      if (!back) {
        this.listTop = scroller.scrollTop;
      }
      scroller.scrollTo({ top: 0 });
      clearTimeout(this.easing);
      cancelAnimationFrame(this.scrolling);
      this.$nextTick(() => {
        if (back && this.listTop) {
          // (in each frame while the dialog's height eases to the list's,
          // as far as it lets it scroll)
          const top = this.listTop;
          const end = performance.now() + PAGE_MS + 100;
          const follow = () => {
            scroller.scrollTop = top;
            if (performance.now() < end) {
              this.scrolling = requestAnimationFrame(follow);
            } else {
              this.stopFollowing();
            }
          };
          this.stopFollowing();
          this.followScroller = scroller;
          FOLLOW_ENDS.forEach((type) =>
            scroller.addEventListener(type, this.stopFollowing, {
              passive: true,
            })
          );
          follow();
        }
        // (a sheet whose header was dragged to a height keeps it)
        if (scroller.hasAttribute("data-sheet-sized")) {
          return;
        }
        const columns = pages.firstElementChild;
        const cap = parseFloat(getComputedStyle(scroller).maxHeight);
        let to =
          scroller.offsetHeight - pages.offsetHeight + columns.offsetHeight;
        if (cap > 0) {
          to = Math.min(to, cap);
        }
        if (Math.abs(to - from) < 1) {
          return;
        }
        scroller.style.transition = "none";
        scroller.style.height = from + "px";
        // (the start taken before the end is given)
        scroller.getBoundingClientRect();
        scroller.style.transition = `height ${PAGE_EASE}`;
        scroller.style.height = to + "px";
        this.easing = setTimeout(() => {
          scroller.style.transition = "";
          scroller.style.height = "";
        }, PAGE_MS + 50);
      });
    },
    labelOf(slot) {
      return this.$t("materials." + (slot === "all" ? "everything" : slot));
    },
    // A part's name, with its player while they differ
    partLabel(part) {
      const [slot, player] = part.split(":");
      const label = this.labelOf(slot);
      return player
        ? `${this.$t("materials.player", { n: player })}: ${label}`
        : label;
    },
    partItem(slot, player) {
      const source = slotSource(this.set, slot, player || 1);
      const look = this.glassAt(slot, player || 1)
        ? "glass"
        : this.materialOf(slot, player || 1).texture;
      return {
        key: player ? `${slot}:${player}` : slot,
        label: this.labelOf(slot),
        caption: this.captionOf(source),
        own: source === "own",
        look,
        lookName: this.$t("materials.textures." + look),
        color: this.colorOf(slot, player || 1, look === "glass"),
      };
    },
    // A slot's colour, as a swatch shows it: see-through only as glass; a
    // board-side part's (never glass) as 2D and 3D show it, its colour
    // laid over what 2D draws beneath it
    colorOf(slot, player, glass = false) {
      if (!GLASS_SLOTS.includes(slot)) {
        const shown = boardSideColors(this.colors, this.shaped);
        return {
          board: shown.light,
          board1: shown.light,
          board2: shown.dark,
          panel: shown.panel,
          frame: shown.frame,
        }[slot];
      }
      const keys = slotColors(slot, this.colorOptionsOf(player));
      // (a Wall or Capstone Border with none of its own: the colour it
      // follows)
      const color = pieceColor(this.colors, keys[0]) || "#888888";
      return glass ? color : color.slice(0, 7);
    },
    // The open part's colour, as `texture` would show it
    swatchColor(texture) {
      const color = this.colorOf(this.slot, this.player, true);
      if (texture !== "glass") {
        return color.slice(0, 7);
      }
      return color.length > 7 ? color : color + "80";
    },
    glassAt(slot, player) {
      return (
        GLASS_SLOTS.includes(slot) &&
        slotAlpha(this.colors, slot, this.colorOptionsOf(player)) < 1
      );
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
        default:
          return this.$t("materials.uses", { name: this.sourceName(source) });
      }
    },
    // A slot's material as it is drawn (utils/materials.js slotMaterial,
    // the scene's and the sounds' rule)
    materialOf(slot, player) {
      return slotMaterial(this.set, slot, player);
    },
    // What utils/materials.js slotColors needs to know of the theme and the
    // players, for `player`'s part
    colorOptionsOf(player) {
      return {
        player,
        sync: this.sync,
        checker: this.checker,
        shaped: this.shaped,
      };
    },
    // The slot made its own with `changes` (and the parts with its
    // material, with the toggle on); all's keeps only what is set. Every
    // part the same again: Everything's alone.
    write(changes) {
      if (this.slot === "all") {
        const material = { ...(this.set.all || {}), ...changes };
        this.emitSet(setSlot(this.set, "all", this.player, material));
        return;
      }
      const material = { ...this.material, ...changes };
      let set = this.set;
      this.targets().forEach((part) => {
        const [slot, p] = part.split(":");
        const player = Number(p) || 1;
        // (a part that lays its pattern other ways than this one keeps its
        // own way of laying it)
        const ways = layoutsOf(slot);
        set = setSlot(
          set,
          slot,
          player,
          ways && ways !== layoutsOf(this.slot)
            ? {
                ...material,
                ...pick(this.materialOf(slot, player), LAYING_FIELDS),
              }
            : material
        );
      });
      this.emitSet(collapse(set));
    },
    setField(field, value) {
      if (
        FIELDS.includes(field) ||
        WOOD_FIELDS.includes(field) ||
        PATTERN_WAYS.includes(field) ||
        PIECE_WAYS.includes(field)
      ) {
        this.write({ [field]: value });
      }
    },
    // Scale every way (Scale Y and Z dropped), or apart: Y and Z from
    // Scale's
    linkScale(linked) {
      this.write(
        Object.fromEntries(
          SCALE_WAYS.map((field) => [
            field,
            linked ? null : this.material.scale,
          ])
        )
      );
    },
    // Glass writes the colour alone; another texture makes it opaque again
    // and the slot its own
    setTexture(texture) {
      if (texture === "glass") {
        this.emitColors(this.colorChanges("glass"));
        return;
      }
      if (this.isGlass) {
        this.emitColors(this.colorChanges(1));
      }
      this.setLook(texture);
    },
    // The texture with its own look, whatever the slot had: all's is the
    // texture alone, each part taking its own kind's look. Chosen (`keep`),
    // a texture never changes the part's border (the piece's) or how it
    // lays its pattern: both are kept. Reset puts them back too: Ring, and
    // the slot's own way of laying it.
    setLook(texture, { keep = true } = {}) {
      const kept = keep && this.set.all ? this.set.all.border : undefined;
      if (this.slot === "all") {
        const all = { texture };
        if (kept) {
          all.border = kept;
        }
        this.emitSet(setSlot(this.set, "all", this.player, all));
      } else {
        const look = textureDefaults(texture, this.group);
        // (no look has wood's own fields: each at 0, which is not stored,
        // or the part's would outlive its look)
        WOOD_FIELDS.forEach((field) => {
          if (!(field in look)) {
            look[field] = 0;
          }
        });
        if (keep) {
          KEPT_WAYS.forEach((field) => delete look[field]);
        }
        this.write(look);
      }
    },
    // The arrow keys on the tiles: the next texture, or the one before,
    // chosen and focused (one tab stop, the chosen tile's)
    tileKey(event) {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[
        event.key
      ];
      if (!step) {
        return;
      }
      event.preventDefault();
      const at = this.textures.indexOf(this.look);
      const next =
        this.textures[
          (at + step + this.textures.length) % this.textures.length
        ];
      this.setTexture(next);
      this.$nextTick(() => {
        const tile = this.$el.querySelector(
          `.material-textures [data-texture="${next}"]`
        );
        if (tile) {
          tile.focus();
        }
      });
    },
    // Back to its look's own numbers
    resetLook() {
      if (this.isGlass) {
        if (round(this.alpha) !== 0.5) {
          this.setOpacity(0.5);
        }
        if (this.material.frost !== 0) {
          this.write({ frost: 0 });
        }
        return;
      }
      this.setLook(this.material.texture, { keep: false });
    },
    setOpacity(alpha) {
      this.emitColors(this.colorChanges(alpha));
    },
    // The colour writes for an alpha (or "glass"): the open part's, and
    // those of the parts an edit goes to, as one edit (a part it writes is
    // never pinned back by another's change: partsColorChanges)
    colorChanges(alpha) {
      const parts = this.slot === "all" ? [this.shown] : this.targets();
      return partsColorChanges(
        this.colors,
        parts.map((part) => {
          const [slot, p] = part.split(":");
          return [slot, { ...this.colorOptions, player: Number(p) || 1 }];
        }),
        alpha
      );
    },
    emitColors(changes) {
      if (Object.keys(changes).length) {
        this.$emit("colors", changes);
      }
    },
    clear() {
      this.emitSet(setSlot(this.set, this.slot, this.player, null));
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
  // (focus is put on a page as it turns in: no ring for that)
  .material-parts:focus,
  .material-part:focus {
    outline: none;
  }
  .material-columns {
    position: relative;
    // (a page sliding in or out never scrolls the dialog sideways)
    overflow-x: clip;
  }
  .material-part-name {
    font-size: 1.1rem;
    padding-top: 4px;
  }
  // Beside each other, the two columns are the row's height, and the row
  // fills the space the dialog gives the editor (MaterialsConfig's list, a
  // column), so that the separator, the parts' right border, runs to the
  // bottom of the dialog's content however short either column is. (It
  // followed the parts' own height before, the row's items aligned to its
  // start, and the row its content's height.)
  &.material-editor--wide {
    flex: 1 0 auto;
    display: flex;
    flex-direction: column;
    .material-pages {
      flex: 1 0 auto;
      display: flex;
      flex-direction: column;
    }
    .material-columns {
      flex: 1 0 auto;
      display: flex;
    }
  }
  .material-parts {
    min-width: 0;
  }
  &.material-editor--wide .material-parts {
    flex: 0 0 300px;
    max-width: 40%;
    border-right: 1px solid rgba(128, 128, 128, 0.3);
  }
  .material-part {
    min-width: 0;
  }
  &.material-editor--wide .material-part {
    flex: 1 1 auto;
  }
  .material-part--active {
    color: var(--q-color-primary);
    background: rgba(128, 128, 128, 0.15);
  }
  .material-group {
    padding-top: 12px;
    padding-bottom: 4px;
  }
  .material-subgroup {
    padding-top: 8px;
    padding-bottom: 0;
    font-size: 0.75rem;
  }
  .material-own {
    color: var(--q-color-primary);
  }
  .material-source {
    min-height: 0;
  }
  .material-shared {
    min-height: 0;
    padding-top: 0;
  }
  .material-textures {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(64px, 1fr));
    gap: 4px;
    padding: 4px 12px 8px;
  }
  .material-texture {
    min-height: 72px;
    padding: 4px;
    border-radius: 8px;
    box-shadow: inset 0 0 0 2px transparent;
    &.material-texture--chosen {
      color: var(--q-color-primary);
      box-shadow: inset 0 0 0 2px var(--q-color-primary);
    }
    .q-btn__content {
      width: 100%;
    }
  }
  .material-texture-label {
    font-size: 0.75rem;
    line-height: 1.2;
    padding-top: 4px;
    text-align: center;
  }
  .material-copy {
    gap: 8px;
  }
  .material-scale {
    position: relative;
    // (Scale's value clear of the link)
    > .setting-row:first-child .setting-slider-head {
      padding-right: 36px;
    }
  }
  .material-scale-link {
    position: absolute;
    top: 4px;
    right: 12px;
  }
}

// A material's look in a square: its colour, and a hint of its texture
.material-swatch {
  position: relative;
  width: 32px;
  height: 32px;
  border-radius: 6px;
  box-shadow: inset 0 0 0 1px rgba(128, 128, 128, 0.5);
  background-clip: padding-box;
  &::after {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: inherit;
  }
  &.material-swatch--stone::after {
    background-image: radial-gradient(
        circle at 30% 35%,
        rgba(0, 0, 0, 0.25) 0 2px,
        transparent 3px
      ),
      radial-gradient(
        circle at 70% 60%,
        rgba(255, 255, 255, 0.3) 0 2px,
        transparent 3px
      ),
      radial-gradient(
        circle at 45% 80%,
        rgba(0, 0, 0, 0.2) 0 1px,
        transparent 2px
      ),
      linear-gradient(135deg, rgba(255, 255, 255, 0.15), rgba(0, 0, 0, 0.15));
  }
  &.material-swatch--wood::after {
    background-image: repeating-linear-gradient(
      100deg,
      rgba(0, 0, 0, 0.18) 0 2px,
      transparent 2px 7px
    );
  }
  &.material-swatch--metal::after {
    background-image: repeating-linear-gradient(
        0deg,
        rgba(255, 255, 255, 0.12) 0 1px,
        transparent 1px 3px
      ),
      linear-gradient(
        135deg,
        rgba(255, 255, 255, 0.35),
        rgba(0, 0, 0, 0.2) 60%,
        rgba(255, 255, 255, 0.2)
      );
  }
  // See-through: a checkerboard under its colour
  &.material-swatch--glass {
    background-image: linear-gradient(
        45deg,
        rgba(128, 128, 128, 0.5) 25%,
        transparent 25% 75%,
        rgba(128, 128, 128, 0.5) 75%
      ),
      linear-gradient(
        45deg,
        rgba(128, 128, 128, 0.5) 25%,
        transparent 25% 75%,
        rgba(128, 128, 128, 0.5) 75%
      );
    background-size: 12px 12px;
    background-position: 0 0, 6px 6px;
    &::after {
      background: linear-gradient(
        135deg,
        rgba(255, 255, 255, 0.45),
        transparent 45%
      );
    }
  }
}

// The pages' slide, one way and back
.material-forward-enter-active,
.material-forward-leave-active,
.material-back-enter-active,
.material-back-leave-active,
.material-fade-enter-active,
.material-fade-leave-active {
  transition: transform 0.3s cubic-bezier(0.25, 0.8, 0.5, 1),
    opacity 0.3s cubic-bezier(0.25, 0.8, 0.5, 1);
}
.material-forward-leave-active,
.material-back-leave-active,
.material-fade-leave-active {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
}
.material-editor--wide .material-fade-leave-active {
  left: auto;
  width: 0;
  overflow: hidden;
}
.material-forward-enter,
.material-back-leave-to {
  transform: translateX(48px);
  opacity: 0;
}
.material-forward-leave-to,
.material-back-enter {
  transform: translateX(-48px);
  opacity: 0;
}
.material-fade-enter,
.material-fade-leave-to {
  opacity: 0;
}
</style>
