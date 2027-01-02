<template>
  <div class="chat-images">
    <template v-for="image in images">
      <!-- A mouse press doesn't take the focus, and the hotkeys with it, from the
      game. Nor are Enter and Space the game's hotkeys (boot/shortkey) -->
      <button
        v-if="isCovered(image) || isShown(image)"
        :key="image.id"
        type="button"
        class="chat-image"
        :class="{ 'chat-image--spoiler': isCovered(image) }"
        :style="boxOf(image)"
        data-own-keys
        @mousedown.prevent
        @click="press(image)"
      >
        <template v-if="isCovered(image)">{{ $t("Spoiler") }}</template>
        <!-- With a key, so that an error is never that of the address before, and
        with its address last, as setting it is what loads it -->
        <img
          v-else
          :key="image.url"
          :alt="image.name"
          crossorigin="anonymous"
          referrerpolicy="no-referrer"
          loading="lazy"
          :src="image.url"
          @load="report('loaded', image)"
          @error="report('broken', image)"
        />
      </button>
      <a
        v-else
        :key="image.id"
        class="chat-image-link"
        :href="linkOf(image)"
        target="_blank"
        rel="noopener noreferrer"
        >{{ image.name }}</a
      >
    </template>
  </div>
</template>

<script>
// The images of a Discord message, each as a thumbnail, or as a link while
// there's no copy of it to show

import { sourceOf, thumbSize } from "../../utils/chatImages";

export default {
  name: "ChatImages",
  props: {
    // A chat message's `images`
    images: { type: Array, required: true },
    // The spoilers that have been uncovered: true by image id
    revealed: { type: Object, required: true },
    // Those that couldn't be loaded from where they are now: true by image id
    broken: { type: Object, required: true },
  },
  methods: {
    isCovered({ id, spoiler }) {
      return Boolean(spoiler && !this.revealed[id]);
    },
    isShown(image) {
      return Boolean(sourceOf(image) && !this.broken[image.id]);
    },
    // At most as wide as the bubble, in the same shape
    boxOf(image) {
      const { width, height } = thumbSize(image);
      return { width: `${width}px`, aspectRatio: `${width} / ${height}` };
    },
    // Null, and so no link, unless it's to http or https
    linkOf(image) {
      const href = sourceOf(image) || image.link;
      return /^https?:\/\//i.test(href) ? href : null;
    },
    press(image) {
      this.$emit(this.isCovered(image) ? "reveal" : "open", image.id);
    },
    // Say that an image was `loaded` or is `broken`, unless it was replaced or
    // removed as it was loading
    report(event, { id, url }) {
      if (this.images.some((image) => image.id === id && image.url === url)) {
        this.$emit(event, id);
      }
    },
  },
};
</script>

<style lang="scss">
.chat-images {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  .chat-text ~ & {
    margin-top: 4px;
  }
}
.chat-image {
  display: block;
  max-width: 100%;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: $generic-border-radius;
  overflow: hidden;
  background: color-mix(in srgb, currentColor 15%, transparent);
  color: inherit;
  font: inherit;
  cursor: pointer;
  &:focus-visible {
    outline: 2px solid var(--q-color-primary);
    outline-offset: 2px;
  }
  > img {
    display: block;
    width: 100%;
    height: 100%;
    // Never enlarged to fill the least room there is to press it
    object-fit: scale-down;
  }
  &--spoiler {
    background: color-mix(in srgb, currentColor 30%, transparent);
    font-size: 0.75rem;
  }
}
.chat-image-link {
  max-width: 100%;
  color: inherit;
  word-break: break-word;
}
</style>
