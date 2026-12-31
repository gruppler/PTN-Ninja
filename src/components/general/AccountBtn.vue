<template>
  <q-btn :to="accountRoute" v-bind="$attrs" :no-caps="isSignedIn">
    <template v-if="isSignedIn">
      <PlayerAvatar
        :value="user.displayName"
        :discord-id="user.discordId"
        size="md"
        class="on-left"
      />
      <span class="ellipsis">{{ user.displayName }}</span>
      <hint>{{ $t("Account") }}</hint>
    </template>
    <template v-else>
      <q-icon name="account" left />
      {{ $t(isKnown ? "Log In" : "Account") }}
    </template>
  </q-btn>
</template>

<script>
import PlayerAvatar from "./PlayerAvatar";

import account from "../../mixins/account";

export default {
  name: "AccountBtn",
  components: { PlayerAvatar },
  mixins: [account],
  computed: {
    user() {
      return this.$store.state.online.user;
    },
  },
};
</script>
