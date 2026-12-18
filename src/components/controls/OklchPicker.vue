<template>
  <!-- Picks a colour by lightness, chroma and hue (OKLCH), where equal steps
  look equal: every lightness and chroma of the hue to pick from, then the
  hue, how opaque, each as a number, the hex, and colours to start from. -->
  <div class="oklch-picker" :class="{ 'oklch-picker--dark': dark }">
    <div
      ref="plane"
      class="oklch-plane"
      tabindex="0"
      role="application"
      :aria-label="$t('Lightness') + ', ' + $t('Chroma')"
      @pointerdown="planeDown"
      @pointermove="planeMove"
      @pointerup="planeUp"
      @pointercancel="planeUp"
      @keydown="planeKey"
    >
      <canvas ref="canvas" :width="planeWidth" :height="planeHeight" />
      <div class="oklch-thumb" :style="thumbStyle" />
    </div>

    <div class="oklch-track" :style="{ background: hueGradient }">
      <q-slider
        class="oklch-hue"
        :value="Math.round(h)"
        @input="setHue"
        :min="0"
        :max="360"
        :step="1"
        :aria-label="$t('Hue')"
        :style="{ '--oklch-thumb': thumbColor }"
      />
    </div>

    <div class="oklch-track oklch-track--alpha">
      <div class="oklch-track-fill" :style="{ background: alphaGradient }" />
      <q-slider
        class="oklch-alpha"
        :value="Math.round(a * 100)"
        @input="setAlpha($event / 100)"
        :min="0"
        :max="100"
        :step="1"
        :aria-label="$t('Opacity')"
        :style="{ '--oklch-thumb': thumbColor }"
      />
    </div>

    <div class="oklch-fields row no-wrap q-gutter-x-xs">
      <q-input
        v-for="field in fields"
        :key="field.id"
        class="col"
        :data-oklch="field.id"
        :value="field.value"
        @input="field.set"
        :label="field.label"
        :aria-label="field.name"
        type="number"
        :min="field.min"
        :max="field.max"
        :step="field.step"
        :dark="dark"
        dense
        filled
      >
        <hint>{{ field.name }}</hint>
      </q-input>
    </div>

    <q-input
      class="oklch-hex"
      data-oklch="hex"
      :value="hexText"
      @input="setHex"
      :error="hexError"
      :aria-label="$t('Color')"
      :dark="dark"
      hide-bottom-space
      no-error-icon
      dense
      filled
    >
      <template v-slot:prepend>
        <div class="oklch-swatch"><div :style="{ background: hex }" /></div>
      </template>
    </q-input>

    <!-- The harmony: its colours, as its option shows them, and this
         colour's lightness and chroma at each of its hues (but for a grey,
         which has none to turn) -->
    <div v-if="harmonyColorSwatches.length || harmonySwatches.length">
      <div class="oklch-caption">{{ $t("Harmony") }}</div>
      <div
        v-if="harmonyColorSwatches.length"
        class="oklch-swatches"
        data-harmony-colors
      >
        <button
          v-for="swatch in harmonyColorSwatches"
          :key="swatch.hex"
          type="button"
          class="oklch-swatch-btn oklch-swatch-btn--round"
          :class="{ current: swatch.current }"
          :style="{ background: swatch.hex }"
          :aria-label="swatch.hex"
          @click="setColor(swatch.hex)"
        />
      </div>
      <div
        v-if="harmonySwatches.length"
        class="oklch-swatches oklch-hues"
        data-harmonies
      >
        <button
          v-for="swatch in harmonySwatches"
          :key="swatch.hue"
          type="button"
          class="oklch-swatch-btn oklch-swatch-btn--round"
          :class="{ current: swatch.current }"
          :style="{ background: swatch.hex }"
          :aria-label="$t('Hue') + ' ' + swatch.hue + '°'"
          @click="setHue(swatch.hue)"
        />
      </div>
    </div>

    <div v-if="swatches.length" class="oklch-swatches oklch-palette">
      <button
        v-for="color in swatches"
        :key="color"
        type="button"
        class="oklch-swatch-btn"
        :style="{ '--swatch': color }"
        :aria-label="color"
        @click="setHex(color)"
      />
    </div>
  </div>
</template>

<script>
import {
  MAX_CHROMA,
  alphaOf,
  clipChroma,
  fromOklch,
  hueDelta,
  opaque,
  paintHuePlane,
  toOklch,
} from "../../utils/oklch";

const HEX = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

// Less chroma than this has no hue to speak of
const GREY = 0.04;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export default {
  name: "OklchPicker",
  props: {
    // Hex, with or without alpha
    value: String,
    // Colours to pick from, as hex
    palette: Array,
    // Hues to offer, in degrees: those of the theme's colour harmony
    harmonyHues: Array,
    // Colours to offer, as hex: the harmony's own
    harmonyColors: Array,
  },
  data() {
    return {
      l: 0.5,
      c: 0,
      h: 0,
      a: 1,
      // What was last sent out, and what's typed for the hex until it's one
      emitted: null,
      typedHex: null,
      planeWidth: 256,
      planeHeight: 140,
      dragging: false,
      frame: null,
    };
  },
  computed: {
    dark() {
      return this.$store.state.ui.theme.accentDark;
    },
    hex() {
      return fromOklch({ l: this.l, c: this.c, h: this.h }, this.a);
    },
    hexText() {
      return this.typedHex === null ? this.hex : this.typedHex;
    },
    hexError() {
      return this.typedHex !== null && !HEX.test(this.typedHex.trim());
    },
    // The sliders' thumbs are the colour picked, opaque
    thumbColor() {
      return opaque(this.hex);
    },
    thumbStyle() {
      return {
        left: (clamp(this.c / MAX_CHROMA, 0, 1) * 100).toFixed(2) + "%",
        top: ((1 - this.l) * 100).toFixed(2) + "%",
        background: opaque(this.hex),
      };
    },
    // Every hue, at a lightness and chroma all of them have
    hueGradient() {
      const stops = [];
      for (let h = 0; h <= 360; h += 15) {
        stops.push(fromOklch({ l: 0.72, c: 0.13, h }));
      }
      return `linear-gradient(to right, ${stops.join(", ")})`;
    },
    alphaGradient() {
      return `linear-gradient(to right, transparent, ${opaque(this.hex)})`;
    },
    fields() {
      return [
        {
          id: "l",
          label: "L",
          name: this.$t("Lightness"),
          value: Math.round(this.l * 100),
          min: 0,
          max: 100,
          step: 1,
          set: (value) =>
            this.setNumber(value, (n) =>
              this.set({ l: clamp(n, 0, 100) / 100 })
            ),
        },
        {
          id: "c",
          label: "C",
          name: this.$t("Chroma"),
          value: Math.round(this.c * 1000) / 1000,
          min: 0,
          max: 0.4,
          step: 0.005,
          set: (value) =>
            this.setNumber(value, (n) => this.set({ c: clamp(n, 0, 0.4) })),
        },
        {
          id: "h",
          label: "H",
          name: this.$t("Hue"),
          value: Math.round(this.h),
          min: 0,
          max: 360,
          step: 1,
          set: (value) => this.setNumber(value, (n) => this.setHue(n)),
        },
        {
          id: "a",
          label: "A",
          name: this.$t("Opacity"),
          value: Math.round(this.a * 100),
          min: 0,
          max: 100,
          step: 1,
          set: (value) =>
            this.setNumber(value, (n) => this.setAlpha(clamp(n, 0, 100) / 100)),
        },
      ];
    },
    harmonyColorSwatches() {
      return (this.harmonyColors || []).map((hex) => {
        const color = toOklch(hex);
        return {
          hex,
          current:
            Math.abs(color.l - this.l) < 0.005 &&
            Math.abs(color.c - this.c) < 0.002 &&
            Math.abs(hueDelta(color.h, this.h)) < 1,
        };
      });
    },
    // A grey has no hue to turn: they'd all be the same grey. A colour as
    // light and as vivid as the harmony's own colours would repeat them.
    harmonySwatches() {
      if (this.c < GREY) {
        return [];
      }
      const own = this.harmonyColors && this.harmonyColors[0];
      if (own) {
        const { l, c } = toOklch(own);
        if (Math.abs(l - this.l) < 0.01 && Math.abs(c - this.c) < 0.01) {
          return [];
        }
      }
      return (this.harmonyHues || []).map((hue) => ({
        hue,
        hex: fromOklch({ l: this.l, c: this.c, h: hue }),
        current: Math.abs(hueDelta(hue, this.h)) < 1,
      }));
    },
    swatches() {
      const seen = {};
      return (this.palette || []).filter((color) => {
        if (typeof color !== "string" || !HEX.test(color)) {
          return false;
        }
        const key = color.toLowerCase();
        if (seen[key]) {
          return false;
        }
        seen[key] = true;
        return true;
      });
    },
  },
  methods: {
    // Take a colour from outside
    read(hex) {
      if (typeof hex !== "string" || !HEX.test(hex.trim())) {
        return false;
      }
      hex = hex.trim();
      if (hex[0] !== "#") {
        hex = "#" + hex;
      }
      const color = toOklch(opaque(hex));
      this.l = clamp(color.l, 0, 1);
      this.c = color.c;
      // A grey has no hue of its own: it keeps the one it was given
      if (color.c > 0.002) {
        this.h = color.h;
      }
      this.a = alphaOf(hex);
      return true;
    },
    // Change part of the colour, and send it out
    set(changes) {
      Object.assign(this, changes);
      // No more vivid than a screen shows at this lightness and hue
      this.c = clipChroma({ l: this.l, c: this.c, h: this.h });
      this.typedHex = null;
      this.send();
    },
    send() {
      this.emitted = this.hex;
      this.$emit("input", this.hex);
    },
    setNumber(value, apply) {
      const number = parseFloat(value);
      if (Number.isFinite(number)) {
        apply(number);
      }
    },
    setHue(hue) {
      this.set({ h: ((hue % 360) + 360) % 360 });
    },
    // A colour offered, at this colour's opacity
    setColor(hex) {
      const { l, c, h } = toOklch(opaque(hex));
      this.set({ l, c, h });
    },
    setAlpha(a) {
      this.set({ a });
    },
    setHex(text) {
      this.typedHex = text;
      if (this.read(text || "")) {
        this.send();
        // As typed, until it's left
        if (HEX.test(text.trim()) && text.trim().toLowerCase() === this.hex) {
          this.typedHex = null;
        }
      }
    },

    // The lightness and chroma under a pointer
    planeAt(event) {
      const rect = this.$refs.plane.getBoundingClientRect();
      return {
        c: clamp((event.clientX - rect.left) / rect.width, 0, 1) * MAX_CHROMA,
        l: 1 - clamp((event.clientY - rect.top) / rect.height, 0, 1),
      };
    },
    planeDown(event) {
      this.dragging = true;
      this.$refs.plane.setPointerCapture(event.pointerId);
      this.set(this.planeAt(event));
    },
    planeMove(event) {
      if (this.dragging) {
        this.set(this.planeAt(event));
      }
    },
    planeUp() {
      this.dragging = false;
    },
    planeKey(event) {
      const step = event.shiftKey ? 5 : 1;
      const moves = {
        ArrowUp: { l: this.l + 0.01 * step },
        ArrowDown: { l: this.l - 0.01 * step },
        ArrowRight: { c: this.c + 0.005 * step },
        ArrowLeft: { c: this.c - 0.005 * step },
      };
      const move = moves[event.key];
      if (!move) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if ("l" in move) {
        move.l = clamp(move.l, 0, 1);
      } else {
        move.c = clamp(move.c, 0, MAX_CHROMA);
      }
      this.set(move);
    },

    // Draw the hue's lightnesses and chromas, once a frame at most
    paint() {
      if (this.frame !== null) {
        return;
      }
      this.frame = requestAnimationFrame(() => {
        this.frame = null;
        const canvas = this.$refs.canvas;
        const context = canvas && canvas.getContext("2d");
        if (!context) {
          return;
        }
        const image = context.createImageData(
          this.planeWidth,
          this.planeHeight
        );
        context.putImageData(paintHuePlane(image, this.h), 0, 0);
      });
    },
  },
  watch: {
    value: {
      handler(value) {
        if (
          typeof value === "string" &&
          value.toLowerCase() !== (this.emitted || "").toLowerCase()
        ) {
          this.read(value);
          this.typedHex = null;
        }
      },
      immediate: true,
    },
    h() {
      this.paint();
    },
  },
  mounted() {
    this.paint();
  },
  beforeDestroy() {
    if (this.frame !== null) {
      cancelAnimationFrame(this.frame);
    }
  },
};
</script>

<style lang="scss">
.oklch-picker {
  $checker: repeating-conic-gradient(#999 0% 25%, #ccc 0% 50%) 50% / 12px 12px;

  width: 280px;
  max-width: 100%;
  padding: 10px 12px;
  box-sizing: border-box;
  color: var(--q-color-textDark);
  &.oklch-picker--dark {
    color: var(--q-color-textLight);
  }

  > * + * {
    margin-top: 8px;
  }

  .oklch-plane {
    position: relative;
    height: 140px;
    border-radius: $generic-border-radius;
    // What no screen shows is left dark
    background: #1a1a1a;
    cursor: crosshair;
    touch-action: none;
    outline: none;
    &:focus-visible {
      box-shadow: 0 0 0 2px var(--q-color-primary);
    }
    canvas {
      display: block;
      width: 100%;
      height: 100%;
      border-radius: inherit;
    }
  }

  .oklch-thumb {
    position: absolute;
    width: 16px;
    height: 16px;
    margin: -8px 0 0 -8px;
    border-radius: 50%;
    border: 2px solid #fff;
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.6), $shadow-2;
    pointer-events: none;
  }

  .oklch-track {
    position: relative;
    height: 16px;
    border-radius: 8px;
    &.oklch-track--alpha {
      background: $checker;
    }
    .oklch-track-fill {
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      border-radius: inherit;
    }
    .q-slider {
      position: absolute;
      top: 50%;
      left: 8px;
      right: 8px;
      width: auto;
      transform: translateY(-50%);
    }
    .q-slider__track-container {
      background: transparent;
    }
    .q-slider__track {
      background: transparent;
      // The slider's own colour: the one picked
      color: var(--oklch-thumb, #fff);
    }
    .q-slider__inner {
      background: transparent;
    }
    .q-slider__thumb {
      color: var(--oklch-thumb, #fff);
      // Ringed in white, then dark, to show on any colour under it
      filter: drop-shadow(0 0 1px #fff) drop-shadow(0 0 1px #fff)
        drop-shadow(0 0 1px rgba(0, 0, 0, 0.9));
    }
  }

  .oklch-fields .q-field__native {
    padding-left: 0;
    padding-right: 0;
    // No room for spinners
    -moz-appearance: textfield;
    &::-webkit-outer-spin-button,
    &::-webkit-inner-spin-button {
      -webkit-appearance: none;
      margin: 0;
    }
  }
  .oklch-fields .q-field__control {
    padding: 0 8px;
  }

  .oklch-hex .q-field__native {
    font-family: "Source Code Pro", monospace;
  }

  .oklch-swatch {
    width: 24px;
    height: 24px;
    border-radius: 50%;
    overflow: hidden;
    background: $checker;
    > div {
      width: 100%;
      height: 100%;
    }
  }

  .oklch-swatches {
    display: flex;
    flex-wrap: wrap;
    gap: 3px;
  }
  .oklch-caption {
    font-size: 0.75em;
    opacity: 0.7;
    margin-bottom: 2px;
  }
  // This colour at the harmony's hues: smaller than its own colours
  .oklch-hues {
    margin-top: 4px;
    .oklch-swatch-btn--round {
      width: 16px;
      height: 16px;
    }
  }
  .oklch-swatch-btn {
    width: 18px;
    height: 18px;
    padding: 0;
    border: 1px solid rgba(128, 128, 128, 0.6);
    border-radius: 3px;
    cursor: pointer;
    background: linear-gradient(var(--swatch), var(--swatch)), $checker;
    &.oklch-swatch-btn--round {
      width: 22px;
      height: 22px;
      border-radius: 50%;
    }
    &.current {
      box-shadow: 0 0 0 2px var(--q-color-primary);
    }
    &:focus-visible {
      outline: 2px solid var(--q-color-primary);
      outline-offset: 1px;
    }
  }
}
</style>
