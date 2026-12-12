<template>
  <q-btn
    :style="{
      background: $attrs.flat !== undefined ? '' : color,
      color: $attrs.flat !== undefined ? color : iconColor,
    }"
    :icon="icon"
    v-bind="$attrs"
  >
    <q-menu
      ref="popup"
      transition-show="none"
      transition-hide="none"
      anchor="center left"
      self="center right"
      max-height="calc(100vh - 16px)"
      v-on="popupListeners"
      v-bind="$attrs"
      @show="show"
    >
      <div class="color-picker bg-accent">
        <q-item v-if="label" class="label bg-accent" dense>
          <q-item-section
            class="fg-inherit"
            v-touch-pan.prevent.mouse="move"
            style="cursor: move"
            side
          >
            <q-icon name="color" />
          </q-item-section>
          <q-item-section
            v-touch-pan.prevent.mouse="move"
            style="cursor: move"
            header
          >
            <q-item-label class="text-subtitle1">{{ label }}</q-item-label>
          </q-item-section>
          <q-item-section side>
            <q-btn @click="reset" icon="undo" dense flat />
          </q-item-section>
        </q-item>
        <OklchPicker
          :value="color"
          @input="color = $event"
          :palette="palette"
          :harmony-hues="harmonyHues"
          :harmony-colors="harmonyColors"
        />
      </div>
    </q-menu>

    <slot />
  </q-btn>
</template>

<script>
import { isFunction, omit } from "lodash";
import { isDark } from "src/themes";
import OklchPicker from "./OklchPicker";

export default {
  name: "ColorPicker",
  components: { OklchPicker },
  props: {
    value: String,
    label: String,
    icon: String,
    // Colours to pick from, and the harmony's hues and colours to offer
    // (OklchPicker)
    palette: Array,
    harmonyHues: Array,
    harmonyColors: Array,
  },
  data() {
    return {
      position: {},
      initialColor: null,
      initialPosition: null,
      $menu: null,
    };
  },
  computed: {
    color: {
      get() {
        return this.value;
      },
      set(value) {
        this.$emit("input", value);
      },
    },
    iconColor() {
      const themeColors = this.$store.state.ui.theme.colors;
      return isDark(this.color) ? themeColors.textLight : themeColors.textDark;
    },
    popupListeners() {
      return omit(this.$listeners, "input");
    },
  },
  methods: {
    show() {
      this.$menu = this.$refs.popup.$children[0].$el;
      this.position = {
        left: parseInt(this.$menu.style.left),
        top: parseInt(this.$menu.style.top),
      };
      if (isFunction(this.$listeners.show)) {
        this.show(...arguments);
      }
    },
    move(event) {
      if (event.isFirst) {
        this.initialPosition = { ...this.position };
      }
      this.position.left = this.initialPosition.left + event.offset.x;
      this.position.top = this.initialPosition.top + event.offset.y;
      this.$menu.style.left = this.position.left + "px";
      this.$menu.style.top = this.position.top + "px";
      if (event.isFinal) {
        this.initialPosition = null;
      }
    },
    reset() {
      this.color = this.initialColor;
    },
  },
  mounted() {
    this.initialColor = this.color;
  },
};
</script>

<style lang="scss">
.color-picker {
  position: relative;
  // As wide as the picker: a long title wraps
  width: 280px;
  max-width: 100%;
  .label {
    position: sticky;
    top: 0;
    z-index: 1;
  }
}
</style>
