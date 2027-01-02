<template>
  <div
    class="chat-reply"
    :class="{ 'chat-reply--loaded': canJump }"
    :role="canJump ? 'button' : null"
    :tabindex="canJump ? 0 : null"
    :data-own-keys="canJump ? '' : null"
    @mousedown="leaveFocus"
    @click="jump"
    @keydown.enter="jump"
    @keydown.space="jump"
  >
    <template v-if="reply.gone">{{ $t("hint.replyGone") }}</template>
    <template v-else>
      <span class="screen-reader-only" v-text="`${$t('Replying to')} `" />
      <strong>{{ reply.name }}</strong> {{ text }}
    </template>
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
    canJump() {
      return this.isLoaded && !this.reply.gone;
    },
    text() {
      return maskSpoilers(this.reply.text || "");
    },
  },
  methods: {
    // A mouse press doesn't take the focus, and the hotkeys with it, from the
    // game
    leaveFocus(event) {
      if (this.canJump) {
        event.preventDefault();
      }
    },
    jump(event) {
      if (this.canJump) {
        event.preventDefault();
        this.$emit("jump", this.reply.id);
      }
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
