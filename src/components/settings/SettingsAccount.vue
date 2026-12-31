<template>
  <q-list>
    <q-item :to="accountRoute" clickable v-ripple>
      <q-item-section avatar>
        <q-icon name="account" />
      </q-item-section>
      <q-item-section>
        <q-item-label>
          {{ name }}
        </q-item-label>
        <q-item-label v-if="isKnown" caption>
          {{ isSignedIn ? $t("Account") : $t("Log In") }}
        </q-item-label>
      </q-item-section>
      <q-item-section side>
        <q-icon name="forward" />
      </q-item-section>
    </q-item>
  </q-list>
</template>

<script>
import account from "../../mixins/account";

export default {
  name: "SettingsAccount",
  mixins: [account],
  computed: {
    user() {
      return this.$store.state.online.user;
    },
    name() {
      if (this.isKnown && !this.isSignedIn) {
        return this.$t("settings.notSignedIn");
      }
      const { displayName, email } = this.user || {};
      return displayName || email || this.$t("Account");
    },
  },
};
</script>
