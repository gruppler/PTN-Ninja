<template>
  <component v-bind="$attrs" v-on="$listeners" :is="tag">
    <slot />
  </component>
</template>

<script>
import smoothReflow from "vue-smooth-reflow";
import { defaults } from "lodash";

const OFFSETS = { width: "offsetWidth", height: "offsetHeight" };

// The library measures the element before each update, which makes the browser
// lay the page out again for each one of these updated together. This takes
// the size it was last drawn at instead, and measures it only afterwards,
// when one layout does for all.
function rememberSize(smooth, size) {
  const { setBeforeValues, doSmoothReflow } = smooth;
  let before = null;

  smooth.setBeforeValues = function () {
    const { width, height, shown } = size();
    // Not drawn yet, or hidden, or already easing: as the library does
    before =
      this.$smoothEl && this.state === "INACTIVE" && shown
        ? { width, height }
        : null;
    if (!before) {
      setBeforeValues.call(this);
    }
  };

  smooth.doSmoothReflow = function (...args) {
    const el = this.$smoothEl;
    if (before && el && this.state === "INACTIVE") {
      const changed = this.properties.some(
        (name) => Math.abs(el[OFFSETS[name]] - before[name]) >= 1
      );
      if (!changed) {
        return;
      }
      const { transition, overflowX, overflowY } =
        window.getComputedStyle(el) || {};
      Object.assign(this, {
        computedTransition: transition,
        overflowX,
        overflowY,
      });
      // The library compares sizes as they appear, so within a dialog that is
      // still growing into place they are scaled
      const rect = el.getBoundingClientRect();
      const seen = (name) =>
        before[name] * (rect[name] / el[OFFSETS[name]] || 1);
      this.beforeRect = { width: seen("width"), height: seen("height") };
    }
    before = null;
    doSmoothReflow.apply(this, args);
  };
}

export default {
  name: "smooth-reflow",
  mixins: [smoothReflow],
  props: {
    tag: {
      type: String,
      default: "div",
    },
    options: Object,
    "height-only": Boolean,
    "width-only": Boolean,
  },
  mounted() {
    this.$smoothReflow(
      defaults(this.options, {
        property: this.heightOnly
          ? "height"
          : this.widthOnly
          ? "width"
          : ["width", "height"],
        transition: "0.3s cubic-bezier(.25, .8, .5, 1)",
      })
    );

    if (!window.ResizeObserver || !this.$el.getBoundingClientRect) {
      return;
    }
    const size = { width: 0, height: 0, shown: false };
    this.sizeObserver = new ResizeObserver((entries) => {
      const { borderBoxSize } = entries[entries.length - 1];
      const box = borderBoxSize && (borderBoxSize[0] || borderBoxSize);
      size.width = box ? box.inlineSize : 0;
      size.height = box ? box.blockSize : 0;
      // An empty one can be shown at no size at all
      size.shown = Boolean(box) && this.$el.getClientRects().length > 0;
    });
    this.sizeObserver.observe(this.$el, { box: "border-box" });
    rememberSize(this._smoothElements[0], () => size);
  },
  beforeDestroy() {
    if (this.sizeObserver) {
      this.sizeObserver.disconnect();
    }
  },
};
</script>
