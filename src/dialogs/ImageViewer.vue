<template>
  <q-dialog
    :value="value"
    content-class="image-viewer"
    :maximized="maximized"
    :aria-label="current && current.title"
    @input="$emit('input', $event)"
    @before-show="listen"
    @hide="unlisten"
    square
  >
    <div class="viewer column no-wrap bg-ui">
      <div class="row no-wrap items-center q-px-sm q-py-xs bg-accent">
        <div class="col ellipsis text-subtitle2" data-test="viewer-title">
          {{ current && current.title }}
        </div>
        <div
          v-if="isGallery"
          class="viewer-position text-no-wrap q-px-sm text-caption"
        >
          {{ index + 1 }} / {{ images.length }}
        </div>
        <!-- Enter and Space on a button aren't the game's (boot/shortkey) -->
        <q-btn
          class="viewer-zoom-out"
          @click="zoomBy(1 / ZOOM_STEP)"
          icon="zoom_out"
          :aria-label="$t('Zoom Out')"
          :disable="scale <= MIN_SCALE"
          data-own-keys
          dense
          flat
        >
          <hint>{{ $t("Zoom Out") }}</hint>
        </q-btn>
        <q-btn
          class="viewer-zoom-level"
          @click="reset"
          :label="percentage"
          :aria-label="`${percentage}, ${$t('Reset Zoom')}`"
          data-own-keys
          dense
          flat
          no-caps
        >
          <hint>{{ $t("Reset Zoom") }}</hint>
        </q-btn>
        <q-btn
          class="viewer-zoom-in"
          @click="zoomBy(ZOOM_STEP)"
          icon="zoom_in"
          :aria-label="$t('Zoom In')"
          :disable="scale >= MAX_SCALE"
          data-own-keys
          dense
          flat
        >
          <hint>{{ $t("Zoom In") }}</hint>
        </q-btn>
        <q-btn
          class="viewer-fullscreen"
          @click="maximized = !maximized"
          :icon="maximized ? 'fullscreen_exit' : 'fullscreen'"
          :aria-label="$t(maximized ? 'Un-Maximize' : 'Maximize')"
          data-own-keys
          dense
          flat
        >
          <hint>{{ $t(maximized ? "Un-Maximize" : "Maximize") }}</hint>
        </q-btn>
        <q-btn
          v-if="current"
          class="viewer-open"
          type="a"
          :href="current.src"
          target="_blank"
          rel="noopener noreferrer"
          icon="open_in_new"
          :aria-label="$t('Open')"
          data-own-keys
          dense
          flat
        >
          <hint>{{ $t("Open") }}</hint>
        </q-btn>
        <q-btn
          class="viewer-close"
          @click="close"
          icon="close"
          :aria-label="$t('Close')"
          data-own-keys
          dense
          flat
        >
          <hint>{{ $t("Close") }}</hint>
        </q-btn>
      </div>

      <!-- Wheel or pinch to zoom, drag to pan, double-click to zoom in or out;
      swipe (unzoomed) or the arrows to go between images -->
      <div
        ref="stage"
        class="viewer-stage col"
        :class="{ zoomed: scale > MIN_SCALE, panning: isPanning }"
        @wheel.prevent="onWheel"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @lostpointercapture="onPointerUp"
        @dblclick="onDoubleClick"
      >
        <!-- With a key, so that the image before isn't shown as this one loads,
        and with its address last, as setting it is what loads it -->
        <img
          v-if="current"
          :key="current.src"
          class="viewer-image"
          :style="{ transform: `translate(${x}px, ${y}px) scale(${scale})` }"
          :alt="current.title"
          crossorigin="anonymous"
          referrerpolicy="no-referrer"
          draggable="false"
          :src="current.src"
          @error="onError"
        />
        <template v-if="isGallery">
          <q-btn
            class="viewer-prev bg-accent"
            @click="go(-1)"
            @pointerdown.native.stop
            @dblclick.native.stop
            icon="backward"
            :aria-label="$t('Previous')"
            data-own-keys
            round
            unelevated
          >
            <hint>{{ $t("Previous") }}</hint>
          </q-btn>
          <q-btn
            class="viewer-next bg-accent"
            @click="go(1)"
            @pointerdown.native.stop
            @dblclick.native.stop
            icon="forward"
            :aria-label="$t('Next')"
            data-own-keys
            round
            unelevated
          >
            <hint>{{ $t("Next") }}</hint>
          </q-btn>
        </template>
      </div>
    </div>
  </q-dialog>
</template>

<script>
// A chat's images, one at a time, to zoom and to step through

import {
  loadMaximizedPreference,
  saveMaximizedPreference,
} from "../utils/dialogMaximizePreference";
import {
  DOUBLE_CLICK_SCALE,
  MAX_SCALE,
  MIN_SCALE,
  ZOOM_STEP,
  pinchTo,
  swipeStep,
  zoomTo,
} from "../utils/imageZoom";

// Full screen until it's turned off, which is remembered
const MAXIMIZED_KEY = "ImageViewer";

const CENTRE = { x: 0, y: 0 };

export default {
  name: "ImageViewer",
  props: {
    value: Boolean,
    // What there is to show, from galleryOf
    images: { type: Array, required: true },
    // The id of the image to open at
    start: String,
  },
  data() {
    return {
      // The image shown, and its place. The id is what's followed as images
      // come and go
      shownID: null,
      index: 0,
      maximized: loadMaximizedPreference(MAXIMIZED_KEY) ?? true,
      // The image's transform: fitted to the stage at scale 1, and moved this
      // far from its centre
      scale: MIN_SCALE,
      x: 0,
      y: 0,
      isPanning: false,
      MIN_SCALE,
      MAX_SCALE,
      ZOOM_STEP,
    };
  },
  computed: {
    // Null once there are none
    current() {
      return this.images[this.index] || null;
    },
    isGallery() {
      return this.images.length > 1;
    },
    percentage() {
      return `${Math.round(this.scale * 100)}%`;
    },
  },
  watch: {
    value: {
      immediate: true,
      handler(isOpen) {
        if (isOpen) {
          this.display(Math.max(0, this.indexOf(this.start)));
        }
      },
    },
    images(images) {
      if (!this.value) {
        return;
      }
      if (!images.length) {
        this.close();
        return;
      }
      const index = this.indexOf(this.shownID);
      if (index < 0) {
        this.display(Math.min(this.index, images.length - 1));
      } else {
        this.index = index;
      }
    },
    maximized(maximized) {
      saveMaximizedPreference(MAXIMIZED_KEY, maximized);
    },
  },
  methods: {
    indexOf(id) {
      return this.images.findIndex((image) => image.id === id);
    },
    display(index) {
      this.index = index;
      this.shownID = this.current && this.current.id;
      this.swipeStart = null;
      this.reset();
    },
    // Steps through the images, round the ends
    go(step) {
      const count = this.images.length;
      if (count > 1) {
        this.display((this.index + step + count) % count);
      }
    },
    close() {
      this.$emit("input", false);
    },
    // Unless it's from the image before, which was still loading
    onError({ target }) {
      if (this.current && target.getAttribute("src") === this.current.src) {
        this.$emit("broken", this.current.id);
      }
    },
    reset() {
      this.scale = MIN_SCALE;
      this.x = 0;
      this.y = 0;
    },
    // A point's offset from the stage's centre
    fromCentre({ x, y }) {
      const { left, top, width, height } =
        this.$refs.stage.getBoundingClientRect();
      return { x: x - (left + width / 2), y: y - (top + height / 2) };
    },
    zoomTo(scale, point = CENTRE) {
      Object.assign(this, zoomTo(this, scale, point));
    },
    zoomBy(factor, point) {
      this.zoomTo(this.scale * factor, point);
    },
    onWheel(event) {
      this.zoomBy(Math.exp(-event.deltaY * 0.002), this.fromCentre(event));
    },
    onDoubleClick(event) {
      if (this.scale > MIN_SCALE) {
        this.reset();
      } else {
        this.zoomTo(DOUBLE_CLICK_SCALE, this.fromCentre(event));
      }
    },
    // On the window, in its capture phase: vue-shortkey listens on the document
    // in the same, and would take these keys for the game
    listen() {
      this.pointers.clear();
      this.pinch = null;
      this.isPanning = false;
      window.addEventListener("keydown", this.onKeydown, true);
    },
    unlisten() {
      window.removeEventListener("keydown", this.onKeydown, true);
    },
    // Escape closes this as it goes down. Its repeats aren't the game's either,
    // for as long as it's held, which may be longer than closing takes
    holdEscape() {
      window.addEventListener("keydown", this.onEscapeHeld, true);
      window.addEventListener("keyup", this.releaseEscape, true);
      window.addEventListener("blur", this.releaseEscape);
    },
    onEscapeHeld(event) {
      if (event.key === "Escape") {
        if (event.repeat) {
          event.stopImmediatePropagation();
        } else {
          // Pressed again, so it was let go unheard
          this.releaseEscape(event);
        }
      }
    },
    releaseEscape({ type, key }) {
      if (type !== "keyup" || key === "Escape") {
        this.stopHoldingEscape();
      }
    },
    stopHoldingEscape() {
      window.removeEventListener("keydown", this.onEscapeHeld, true);
      window.removeEventListener("keyup", this.releaseEscape, true);
      window.removeEventListener("blur", this.releaseEscape);
    },
    // No key reaches the game. One with a modifier does nothing here, but may
    // be the browser's, so what it does there isn't prevented
    onKeydown(event) {
      const { key, target } = event;
      if (
        key === "Tab" ||
        // A button's own. After a click, what has focus is within the button,
        // which vue-shortkey wouldn't leave alone
        ((key === "Enter" || key === " ") &&
          target.matches(".image-viewer [data-own-keys]")) ||
        // That of a menu opened over this (boot/shortkey)
        (key === "Escape" && document.querySelector(".q-menu"))
      ) {
        return;
      }
      event.stopImmediatePropagation();
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      const action = {
        ArrowLeft: () => this.go(-1),
        ArrowRight: () => this.go(1),
        "+": () => this.zoomBy(ZOOM_STEP),
        "=": () => this.zoomBy(ZOOM_STEP),
        "-": () => this.zoomBy(1 / ZOOM_STEP),
        0: this.reset,
        Escape: () => {
          this.close();
          this.holdEscape();
        },
      }[key];
      if (action) {
        event.preventDefault();
        action();
      }
    },
    pinchState() {
      const [a, b] = [...this.pointers.values()];
      return {
        distance: Math.hypot(a.x - b.x, a.y - b.y),
        centre: this.fromCentre({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }),
      };
    },
    // After a finger or the mouse's button goes down or up
    pointersChanged() {
      this.isPanning = this.pointers.size > 0;
      this.pinch = this.pointers.size === 2 ? this.pinchState() : null;
    },
    onPointerDown(event) {
      if (event.button > 0) {
        return;
      }
      const point = { x: event.clientX, y: event.clientY };
      event.currentTarget.setPointerCapture(event.pointerId);
      this.pointers.set(event.pointerId, point);
      this.pointersChanged();
      // A swipe is one finger, start to finish, on an unzoomed image
      this.swipeStart =
        this.pointers.size === 1 && this.scale === MIN_SCALE ? point : null;
    },
    onPointerMove(event) {
      const last = this.pointers.get(event.pointerId);
      if (!last) {
        return;
      }
      if (event.pointerType === "mouse" && !event.buttons) {
        // Its button was let go unheard
        this.onPointerUp(event);
        return;
      }
      const point = { x: event.clientX, y: event.clientY };
      this.pointers.set(event.pointerId, point);
      if (this.pinch) {
        const pinch = this.pinchState();
        Object.assign(this, pinchTo(this, this.pinch, pinch));
        this.pinch = pinch;
      } else if (this.pointers.size === 1 && this.scale > MIN_SCALE) {
        this.x += point.x - last.x;
        this.y += point.y - last.y;
      }
    },
    onPointerUp(event) {
      if (!this.pointers.delete(event.pointerId)) {
        return;
      }
      this.pointersChanged();
      const start = this.swipeStart;
      this.swipeStart = null;
      if (start && event.type === "pointerup" && this.scale === MIN_SCALE) {
        const step = swipeStep(
          event.clientX - start.x,
          event.clientY - start.y
        );
        if (step) {
          this.go(step);
        }
      }
    },
  },
  beforeCreate() {
    // Not in data, where Vue 2 doesn't see into a Map: each finger or button
    // that's down, by its id, the spread and centre of two, and where a swipe
    // began
    this.pointers = new Map();
    this.pinch = null;
    this.swipeStart = null;
  },
  // Quasar's dialog drops what it was waiting to do, as to say that it's hidden
  deactivated() {
    this.unlisten();
    this.stopHoldingEscape();
  },
  beforeDestroy() {
    this.unlisten();
    this.stopHoldingEscape();
  },
};
</script>

<style lang="scss">
.image-viewer {
  // The same size whatever the image, so that the buttons stay put
  .q-dialog__inner--minimized > .viewer {
    width: 900px;
    max-width: 95vw;
    height: 700px;
  }
  .viewer-zoom-level {
    min-width: 4em;
  }
  .viewer-stage {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 0;
    overflow: hidden;
    touch-action: none;
    user-select: none;
    &.zoomed {
      cursor: grab;
    }
    &.zoomed.panning {
      cursor: grabbing;
    }
  }
  // Over the image's edges, so a phone keeps the whole width for it
  .viewer-prev,
  .viewer-next {
    position: absolute;
    top: 50%;
    transform: translateY(-50%);
    z-index: 1;
  }
  .viewer-prev {
    left: 8px;
  }
  .viewer-next {
    right: 8px;
  }
  .viewer-image {
    --check: color-mix(in srgb, currentColor 8%, transparent);
    display: block;
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    // No will-change hint on the transform: it freezes the image's raster at
    // its fitted size, so zooming scales that bitmap. Without it the browser
    // rasterizes the image again at the zoomed scale
    transform-origin: center;
    // A chequered ground, where the image is transparent
    background-image: repeating-conic-gradient(
      var(--check) 0 25%,
      transparent 0 50%
    );
    background-size: 32px 32px;
  }
}
</style>
