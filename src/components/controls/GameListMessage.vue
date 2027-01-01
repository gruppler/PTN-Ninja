<template>
  <div v-if="error" class="text-negative">{{ error }}</div>
  <div v-else-if="isEmpty" class="text-grey">{{ text || $t("No Games") }}</div>
</template>

<script>
/**
 * What a list of online games says when it has no rows: that there are none,
 * or what went wrong. For the q-table's `no-data` slot, which `game-list-table`
 * (OnlineGames.vue) lays over the middle of the list.
 */
export default {
  name: "GameListMessage",
  props: {
    // The list has loaded, and there are no games in it
    isEmpty: Boolean,
    error: String,
    // What to say of there being none, if not the usual
    text: String,
  },
};
</script>
