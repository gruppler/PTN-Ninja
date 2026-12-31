<template>
  <!-- A plain q-avatar box, with the image as its own child: round for a
       picture, and square for an identicon -->
  <div
    v-if="value || imageURL"
    class="q-avatar player-avatar"
    :class="{ 'rounded-borders q-avatar--square': !imageURL }"
    v-on="$listeners"
  >
    <img
      :key="imageURL || icon"
      :width="pixels"
      :height="pixels"
      :crossorigin="imageURL ? 'anonymous' : null"
      :src="imageURL || icon"
      @error="onError"
      alt=""
    />
  </div>
</template>

<script>
import Identicon from "identicon.js";
import sha1 from "sha1";
import { isNumber } from "lodash";

const SIZES = {
  xs: 18,
  sm: 24,
  md: 32,
  lg: 38,
  xl: 46,
};

export default {
  name: "PlayerAvatar",
  props: {
    value: String,
    // Shows this Discord account's avatar, if it's known and loads, instead of
    // the identicon
    discordId: String,
    // Or this URL, where the avatar's is already known
    src: String,
    size: {
      type: [Number, String],
      default: 48,
    },
  },
  data() {
    return {
      failedURL: null,
    };
  },
  computed: {
    url() {
      if (this.src) {
        return this.src;
      }
      return this.discordId
        ? this.$store.state.online.avatars[this.discordId]
        : null;
    },
    imageURL() {
      return this.url && this.url !== this.failedURL ? this.url : null;
    },
    isUnknown() {
      return Boolean(this.discordId) && this.url === undefined;
    },
    pixels() {
      return isNumber(this.size) ? this.size : SIZES[this.size] || SIZES.md;
    },
    icon() {
      if (!this.value) {
        return null;
      }
      const data = new Identicon(sha1(this.value.trim().toLowerCase()), {
        background: [0, 0, 0, 192],
        size: this.pixels,
      }).toString();
      return `data:image/png;base64,${data}`;
    },
  },
  watch: {
    // Also when the same component comes to show someone else
    discordId: "load",
    isUnknown: "load",
  },
  methods: {
    onError() {
      this.failedURL = this.imageURL;
      this.$emit("error");
    },
    load() {
      if (this.isUnknown) {
        this.$store.dispatch("online/LOAD_AVATAR", this.discordId);
      }
    },
  },
  created() {
    this.load();
  },
};
</script>

<style lang="scss">
.player-avatar svg {
  width: 100%;
  height: 100%;
}
</style>
