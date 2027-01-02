<template>
  <!-- A mouse press doesn't take the focus, and the hotkeys with it, from the
  game -->
  <div
    v-if="isLoaded && !reply.gone"
    class="chat-reply chat-reply--loaded"
    role="button"
    tabindex="0"
    data-own-keys
    @mousedown.prevent
    @click="jump"
    @keydown.enter.prevent="jump"
    @keydown.space.prevent="jump"
  >
    <strong>{{ reply.name }}</strong> {{ text }}
  </div>
  <div v-else-if="reply.gone" class="chat-reply">
    {{ $t("hint.replyGone") }}
  </div>
  <div v-else class="chat-reply">
    <strong>{{ reply.name }}</strong> {{ text }}
  </div>
</template>

<script>
// One line of the message that a Discord message answers

import { maskSpoilers } from "../../utils/chatMarkup";

export default {
  name: "ChatReply",
  props: {
    // A chat message's `replyTo`
    reply: { type: Object, required: true },
    // Whether the answered message is in the list, to jump to
    isLoaded: Boolean,
  },
  computed: {
    text() {
      return maskSpoilers(this.reply.text || "");
    },
  },
  methods: {
    jump() {
      this.$emit("jump", this.reply.id);
    },
  },
};
</script>

<style lang="scss">
.chat-reply {
  margin-bottom: 4px;
  padding-left: 6px;
  border: 0 solid currentColor;
  border-left-width: 2px;
  font-size: 0.85em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  opacity: 0.75;
  &--loaded {
    cursor: pointer;
    &:hover,
    &:focus-visible {
      opacity: 1;
    }
    &:focus-visible {
      outline: 2px solid var(--q-color-primary);
      outline-offset: 2px;
    }
  }
}
</style>
