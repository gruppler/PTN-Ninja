<template>
  <div
    class="scene-tuning"
    @pointerdown.stop
    @mousedown.stop
    @touchstart.stop
    @click.stop
    @wheel.stop
    @keydown.stop
    @contextmenu.stop
  >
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
      <div class="scene-tuning-actions">
        <button type="button" class="scene-tuning-reset" @click="reset">
          Reset
        </button>
        <button type="button" class="scene-tuning-copy" @click="copy">
          {{ copied ? "Copied" : "Copy" }}
        </button>
      </div>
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
  { key: "ambient", label: "Ambient (hemisphere)", max: 1, step: 0.01 },
  { key: "environment", label: "Ambient (environment)", max: 1, step: 0.01 },
  { key: "keyLamp", label: "Key lamp", max: 4, step: 0.01 },
  { key: "fillLamps", label: "Fill lamps", max: 2, step: 0.01 },
  { key: "shadowStrength", label: "Shadow strength", max: 1, step: 0.01 },
  // Up to lights.js's SHADOW_RADIUS_MAX
  { key: "shadowRadius", label: "Shadow softness", max: 12, step: 0.5 },
  { key: "contactStrength", label: "Board contact", max: 0.5, step: 0.005 },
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
].map((slider) => ({ min: 0, ...slider }));

export default {
  name: "SceneTuning",
  props: {
    // The scene's TUNING_DEFAULTS, and the values it starts with
    defaults: Object,
    initial: Object,
    // Gives the scene a full set of values
    apply: Function,
  },
  data() {
    return {
      open: true,
      copied: false,
      values: { ...this.defaults, ...this.initial },
      sliders: SLIDERS,
    };
  },
  methods: {
    shown(key) {
      const value = this.values[key];
      return Number.isFinite(value) ? +value.toFixed(4) : "";
    },
    set(key, value) {
      this.values = { ...this.values, [key]: Number(value) };
      this.apply(this.values);
      // Only what differs from the defaults is kept
      const changed = {};
      Object.keys(this.values).forEach((name) => {
        if (this.values[name] !== this.defaults[name]) {
          changed[name] = this.values[name];
        }
      });
      storeTuning(Object.keys(changed).length ? changed : null);
    },
    reset() {
      this.values = { ...this.defaults };
      this.apply(this.values);
      storeTuning(null);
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
  max-height: calc(100% - 16px);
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
  .scene-tuning-value {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .scene-tuning-actions {
    display: flex;
    gap: 6px;
    justify-content: flex-end;
    padding: 4px 0;
  }
}
</style>
