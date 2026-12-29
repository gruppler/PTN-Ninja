<template>
  <q-inner-loading showing />
</template>

<script>
import onlineStore from "../store/online";

export default {
  name: "PageDiscordAuth",
  async mounted() {
    // Discord answers with a code and state, or an error and state
    const { code, state, error } = this.$route.query;
    let path = "/";
    try {
      const { result, name, returnTo } = await this.$store.dispatch(
        "online/DISCORD_FINISH",
        { code: error ? undefined : code, state }
      );
      path = name === null ? "/choose-name" : returnTo;
      this.notifySuccess(
        result === "signedIn" ? "discordSignedIn" : "discordConnected"
      );
    } catch (error) {
      path = error.returnTo || path;
      if (error.message === "Discord sign-in cancelled") {
        this.notify(this.$t(`error["${error.message}"]`), { timeout: 5e3 });
      } else {
        this.notifyError(error);
      }
    }
    this.$router.replace(path);
  },
  beforeCreate() {
    if (!this.$store.state.online) {
      this.$store.registerModule("online", onlineStore);
    }
  },
};
</script>
