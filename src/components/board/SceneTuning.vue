<template>
  <div class="scene-tuning" @click.stop>
    <div class="scene-tuning-head">
      <button
        type="button"
        class="scene-tuning-toggle"
        :aria-expanded="String(open)"
        @click="open = !open"
      >
        {{ open ? "▾" : "▸" }} 3D light and shade
      </button>
    </div>
    <div v-show="open" class="scene-tuning-body">
      <label
        v-for="slider in sliders"
        :key="slider.key"
        class="scene-tuning-row"
      >
        <span class="scene-tuning-label">{{ slider.label }}</span>
        <input
          type="range"
          :name="slider.key"
          :min="slider.min"
          :max="slider.max"
          :step="slider.step"
          :value="values[slider.key]"
          @input="set(slider.key, $event.target.value)"
        />
        <span class="scene-tuning-value">{{ shown(slider.key) }}</span>
      </label>
      <label class="scene-tuning-check">
        <input
          type="checkbox"
          name="slowMotion"
          :checked="slowMotion"
          @change="toggleSlow($event.target.checked)"
        />
        Slow motion (2x)
      </label>
      <label class="scene-tuning-check">
        <input
          type="checkbox"
          name="oldMotion"
          :checked="old"
          @change="toggleOld($event.target.checked)"
        />
        Old motion
      </label>
      <label class="scene-tuning-check">
        <input
          type="checkbox"
          name="fillShadowsMoving"
          :checked="fillMoving"
          @change="toggleFillMoving($event.target.checked)"
        />
        Fill shadows while moving
      </label>
      <div v-if="quality" class="scene-tuning-quality">{{ qualityText }}</div>
      <div class="scene-tuning-actions">
        <button type="button" class="scene-tuning-reset" @click="reset">
          Reset
        </button>
        <button type="button" class="scene-tuning-copy" @click="copy">
          {{ copied ? "Copied" : "Copy" }}
        </button>
        <button type="button" class="scene-tuning-import" @click="importValues">
          Import
        </button>
      </div>
      <div v-if="pasting" class="scene-tuning-paste">
        <textarea
          v-model="pasted"
          rows="4"
          placeholder="Paste the values copied from this panel"
        />
        <button type="button" class="scene-tuning-apply" @click="applyPasted">
          Apply
        </button>
      </div>
      <div v-if="message" class="scene-tuning-message">{{ message }}</div>
    </div>
  </div>
</template>

<script>
// The developer's panel for tuning the 3D scene's light and shade, to find
// good defaults; not a user setting. Shown only with `?tune3d` in the URL or
// `tune3d` in localStorage (scene3d/tuning.js). Its English labels are for
// the developer only, so they are not i18n strings.
import { storeTuning } from "../../scene3d/tuning";

const SLIDERS = [
  { key: "ambient", label: "Ambient (hemisphere)", max: 2, step: 0.01 },
  {
    key: "environment",
    label: "Environment (fill, reflections)",
    max: 1,
    step: 0.01,
  },
  { key: "keyLamp", label: "Key lamp", max: 16, step: 0.01 },
  { key: "fillLamps", label: "Fill lamps", max: 2, step: 0.01 },
  // How big the lamps are (lights.js LAMP_SOFTNESS: at 1 they widen the
  // highlight by LAMP_SPREAD and LAMP_GAIN, at 0 they are points)
  { key: "lampSoftness", label: "Lamp softness", max: 2, step: 0.01 },
  { key: "shadowStrength", label: "Shadow strength", max: 1, step: 0.01 },
  // Up to lights.js's SHADOW_RADIUS_MAX
  { key: "shadowRadius", label: "Shadow softness", max: 12, step: 0.5 },
  { key: "contactStrength", label: "Board contact", max: 1, step: 0.005 },
  {
    key: "contactSpread",
    label: "Board contact spread",
    max: 0.3,
    step: 0.005,
  },
  {
    key: "contactFeather",
    label: "Board contact feather",
    max: 0.3,
    step: 0.005,
  },
  { key: "stackStrength", label: "Stack contact", max: 1, step: 0.01 },
  { key: "stackReach", label: "Stack contact reach", max: 0.2, step: 0.005 },
  {
    key: "stackFeather",
    label: "Stack contact feather",
    max: 0.2,
    step: 0.005,
  },
  // How much softer and fainter the stack contact grows below the piece on
  // it (materials.js STACK_CONTACT_SOFTEN and STACK_CONTACT_FADE)
  {
    key: "stackSoften",
    label: "Stack contact softening",
    max: 20,
    step: 0.5,
  },
  {
    key: "stackFade",
    label: "Stack contact fading",
    max: 1,
    step: 0.01,
  },
  // How wide the band a border of Edge adds to a flat's narrow faces is, as
  // a share of the ring's (materials.js EDGE_BAND)
  {
    key: "edgeBand",
    label: "Edge border width",
    min: 0.05,
    max: 1,
    step: 0.05,
  },
  // How strongly glass pieces reflect the environment at Medium and High, as
  // a share of three.js's (glass.js GLASS_REFLECTION)
  {
    key: "glassReflection",
    label: "Glass reflection",
    max: 3,
    step: 0.05,
  },
  // How much of glass's shine (the lamps' highlights and the environment's
  // reflection on it) shows, as a share of what the camera's tilt shows
  // (glass.js glassShine: none from straight above)
  {
    key: "glassShine",
    label: "Glass shine",
    max: 2,
    step: 0.05,
  },
  // Task 21's prototypes, off by default but the relief light (on since
  // task 35). The relief light (textures.js RELIEF_LIGHT): a raking light
  // that lights only what the bump changes, its strength and its
  // direction, in degrees over the board and round from the front toward
  // the left
  { key: "reliefLight", label: "Relief light", max: 3, step: 0.05 },
  {
    key: "reliefElevation",
    label: "Relief light elevation",
    max: 90,
    step: 1,
  },
  { key: "reliefAzimuth", label: "Relief light azimuth", max: 360, step: 5 },
  // The cavity (textures.js CAVITY): the colour darker in the relief's low
  // places and lighter on its high ones
  { key: "cavity", label: "Cavity", max: 1, step: 0.01 },
  // The sheen layer's roughness (textures.js SHEEN_ROUGHNESS): lower keeps
  // the sheen to the rims
  {
    key: "sheenRoughness",
    label: "Sheen layer roughness",
    min: 0.05,
    max: 1,
    step: 0.05,
  },
  // A capstone's shade on the board measured as a flat's (contact.js
  // CAP_SHADE): 0 as it was, 1 the variant
  {
    key: "capBoardShade",
    label: "Capstone board shade as a flat's",
    max: 1,
    step: 0.05,
  },
  // Wood's Contrast (live, not a prototype): its light and dark as a share
  // of its colour variation, and its colour variation at Contrast 1
  // (textures.js WOOD_SHADE and WOOD_CONTRAST_MAX; under 1 / WOOD_VARY_C,
  // where a band's hue would flip)
  { key: "woodShade", label: "Wood light and dark", max: 1, step: 0.01 },
  {
    key: "woodContrastMax",
    label: "Wood Contrast at 1",
    max: 3.3,
    step: 0.05,
  },
  // A prototype, off by default: the sky light (textures.js SKY_LIGHT), a
  // broad light overhead that surfaces reflect, so that a metal reads its
  // colour from above; its radiance and how tight its lobe is
  { key: "skyLight", label: "Sky light", max: 3, step: 0.05 },
  { key: "skyFocus", label: "Sky light focus", min: 0.5, max: 16, step: 0.5 },
  // What the lighting presets set besides (utils/lighting.js). The key
  // lamp's place (lights.js keyPlace): degrees over the board (90 overhead),
  // degrees round from the front toward the left, and how far off, in its
  // rig's own height (1 as it hangs indoors; a sun far off); and how warm
  // its light is, the sky as much cooler (lights.js KEY_WARMTH)
  {
    key: "keyElevation",
    label: "Key lamp elevation",
    min: 10,
    max: 90,
    step: 1,
  },
  { key: "keyAzimuth", label: "Key lamp azimuth", max: 360, step: 5 },
  {
    key: "keyDistance",
    label: "Key lamp distance",
    min: 1,
    max: 12,
    step: 0.25,
  },
  { key: "keyWarmth", label: "Key lamp warmth", max: 1, step: 0.05 },
  // The pool of light (lights.js FALLOFF): how much of it, its radius as a
  // share of half the board's width, how sharply it falls, what is left
  // far out, and how much of it the table takes
  { key: "falloff", label: "Pool of light", max: 1, step: 0.05 },
  { key: "falloffRadius", label: "Pool radius", min: 0.3, max: 3, step: 0.05 },
  { key: "falloffPower", label: "Pool power", min: 0.5, max: 6, step: 0.1 },
  { key: "falloffFloor", label: "Pool floor", max: 1, step: 0.01 },
  { key: "falloffTable", label: "Pool on the table", max: 1, step: 0.05 },
].map((slider) => ({ min: 0, ...slider }));

// What the panel keeps from the board: everything the board or the app would
// take from a press, a wheel or a key inside it. Stopped at the window, before
// any listener of the board's (some listen in the capture phase); a click is
// left to the panel's own buttons and stopped as it bubbles out.
const BLOCKED = [
  "pointerdown",
  "mousedown",
  "auxclick",
  "touchstart",
  "touchmove",
  "wheel",
  "keydown",
  "contextmenu",
  "gesturestart",
];

export default {
  name: "SceneTuning",
  props: {
    // The light and shade of the lighting preset in use (the scene's
    // TUNING_DEFAULTS with the preset's own, utils/lighting.js), and the
    // values that differ from it to start with
    defaults: Object,
    initial: Object,
    // Gives the scene the values that differ from the preset's
    apply: Function,
    // Whether every 3D animation takes twice as long (scene3d/slowMotion.js),
    // and what turns that on or off: for the page, not saved
    slow: Boolean,
    setSlow: Function,
    // Whether the pieces move as they did before they took the 2D board's
    // curve (scene3d/motion.js's setOldMotion), to compare the two: for the
    // page, not saved
    oldMotion: Boolean,
    setOldMotion: Function,
    // The Quality tier asked for and the tier applied, and Auto's last
    // check (BoardScene's qualityReadout: { tier, applied, median, p75,
    // period, verdict }), kept up to date by the board
    quality: Object,
    // Whether the fill lamps' shadow maps are drawn while pieces move
    // (the scene's setFillShadowsMoving), and what sets it: for the page,
    // not saved
    fillShadowsMoving: { type: Boolean, default: true },
    setFillShadowsMoving: Function,
  },
  data() {
    return {
      open: true,
      copied: false,
      pasting: false,
      pasted: "",
      message: "",
      values: { ...this.defaults, ...this.initial },
      sliders: SLIDERS,
      slowMotion: this.slow,
      old: this.oldMotion,
      fillMoving: this.fillShadowsMoving,
    };
  },
  computed: {
    // "Quality <tier>, drawn <tier> · moving median <ms>, p75 <ms>, period
    // <ms> · <verdict>", in milliseconds, "–" for what no check has measured
    // yet
    qualityText() {
      const { tier, applied, median, p75, period, verdict } = this.quality;
      const ms = (value) => (Number.isFinite(value) ? value.toFixed(1) : "–");
      return `Quality ${tier || "–"}, drawn ${
        applied || "–"
      } · moving median ${ms(median)}, p75 ${ms(p75)}, period ${ms(period)} · ${
        verdict || "–"
      }`;
    },
  },
  watch: {
    // Another lighting preset: its values, with what was changed kept over
    // them (the scene keeps those too)
    defaults(defaults, previous) {
      this.values = { ...defaults, ...this.changed(previous) };
    },
  },
  mounted() {
    this.block = (event) => {
      if (this.$el.contains(event.target)) {
        event.stopPropagation();
      }
    };
    BLOCKED.forEach((type) =>
      window.addEventListener(type, this.block, { capture: true })
    );
  },
  beforeDestroy() {
    BLOCKED.forEach((type) =>
      window.removeEventListener(type, this.block, { capture: true })
    );
  },
  methods: {
    toggleFillMoving(on) {
      this.fillMoving = on;
      if (this.setFillShadowsMoving) {
        this.setFillShadowsMoving(on);
      }
    },
    toggleOld(on) {
      this.old = on;
      if (this.setOldMotion) {
        this.setOldMotion(on);
      }
    },
    toggleSlow(on) {
      this.slowMotion = on;
      if (this.setSlow) {
        this.setSlow(on);
      }
    },
    shown(key) {
      const value = this.values[key];
      return Number.isFinite(value) ? +value.toFixed(4) : "";
    },
    set(key, value) {
      this.setAll({ ...this.values, [key]: Number(value) });
    },
    // What differs from `defaults` in the values shown
    changed(defaults = this.defaults) {
      const changed = {};
      Object.keys(this.values).forEach((name) => {
        if (this.values[name] !== defaults[name]) {
          changed[name] = this.values[name];
        }
      });
      return changed;
    },
    // Applies and saves a full set of values: only what differs from the
    // lighting preset's is given and kept, so that it lies over whichever
    // preset is chosen
    setAll(values) {
      this.values = values;
      const changed = this.changed();
      this.apply(changed);
      storeTuning(Object.keys(changed).length ? changed : null);
    },
    reset() {
      this.values = { ...this.defaults };
      this.apply({});
      storeTuning(null);
      this.message = "";
    },
    // Values from the clipboard, or, where it can't be read, from a box to
    // paste them into
    async importValues() {
      this.message = "";
      let text = null;
      try {
        text = await navigator.clipboard.readText();
      } catch (error) {
        text = null;
      }
      if (typeof text === "string" && text.trim()) {
        this.take(text);
      } else {
        this.pasting = true;
      }
    },
    applyPasted() {
      if (this.take(this.pasted)) {
        this.pasting = false;
        this.pasted = "";
      }
    },
    // Takes the sliders' values from JSON text: numbers only, each brought
    // within its slider, anything else left out. Bad JSON changes nothing.
    take(text) {
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch (error) {
        parsed = null;
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        this.message = "Not tuning values: paste the JSON that Copy gives.";
        return false;
      }
      const next = { ...this.values };
      let count = 0;
      this.sliders.forEach(({ key, min, max }) => {
        const value = parsed[key];
        if (typeof value === "number" && Number.isFinite(value)) {
          next[key] = Math.min(max, Math.max(min, value));
          count++;
        }
      });
      if (!count) {
        this.message = "No tuning values found in that JSON.";
        return false;
      }
      this.setAll(next);
      this.message = `Imported ${count} value${count === 1 ? "" : "s"}.`;
      return true;
    },
    async copy() {
      try {
        await navigator.clipboard.writeText(
          JSON.stringify(this.values, null, 2)
        );
        this.copied = true;
        setTimeout(() => (this.copied = false), 1500);
      } catch (error) {
        // eslint-disable-next-line no-console
        console.log(JSON.stringify(this.values, null, 2));
      }
    },
  },
};
</script>

<style lang="scss">
.scene-tuning {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 3;
  max-width: calc(100% - 16px);
  // (clear of the page's floating button in the bottom right corner, which
  // would cover its last rows)
  max-height: calc(100% - 80px);
  overflow: auto;
  padding: 4px 8px;
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.75);
  color: #fff;
  font: 12px/1.4 sans-serif;
  pointer-events: auto;
  button {
    font: inherit;
    color: inherit;
    background: rgba(255, 255, 255, 0.15);
    border: 0;
    border-radius: 3px;
    padding: 2px 8px;
    cursor: pointer;
  }
  .scene-tuning-toggle {
    background: none;
    padding: 2px 0;
  }
  .scene-tuning-row {
    display: grid;
    grid-template-columns: 11em 8em 3.5em;
    align-items: center;
    gap: 6px;
  }
  .scene-tuning-check {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 0 0;
  }
  .scene-tuning-value {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .scene-tuning-paste {
    display: flex;
    gap: 6px;
    align-items: flex-end;
    textarea {
      flex: 1;
      font: 11px/1.3 monospace;
    }
  }
  .scene-tuning-quality {
    padding: 4px 0 0;
    font-variant-numeric: tabular-nums;
  }
  .scene-tuning-message {
    padding: 2px 0;
    color: #ffd54f;
  }
  .scene-tuning-actions {
    display: flex;
    gap: 6px;
    justify-content: flex-end;
    padding: 4px 0;
  }
}
</style>
