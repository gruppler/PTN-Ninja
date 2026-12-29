<template>
  <!-- index.template.html reloads a page that has no q-layout 10s after load,
  which would break off a slow sign-in -->
  <q-layout>
    <q-page-container>
      <q-page>
        <q-inner-loading showing />
      </q-page>
    </q-page-container>
  </q-layout>
</template>

<script>
import onlineStore from "../store/online";
import inAppPath from "../utils/inAppPath";

export default {
  name: "PageDiscordAuth",
  async mounted() {
    // Discord answers with a code and state, or an error and state
    const { code, state, error } = this.$route.query;
    let path = "/";
    try {
      const { result, name, returnTo } = await this.$store.dispatch(
        "online/DISCORD_FINISH",
        { code, state, error }
      );
      path =
        name === null
          ? { path: "/choose-name", query: { returnTo } }
          : inAppPath(returnTo, path);
      this.notifySuccess(
        result === "signedIn" ? "discordSignedIn" : "discordConnected"
      );
    } catch (error) {
      path = inAppPath(error.returnTo, path);
      if (error.message === "Discord sign-in cancelled") {
        this.notify(this.$t(`error["${error.message}"]`), { timeout: 5e3 });
      } else {
        this.notifyError(error);
      }
    }
    // Dialogs close by going back, and behind this page is Discord's: put
    // the board there, and open any dialog on top of it
    await this.$router.replace("/").catch(() => {});
    if (path !== "/") {
      this.$router.push(path).catch(() => {});
    }
  },
  beforeCreate() {
    if (!this.$store.state.online) {
      this.$store.registerModule("online", onlineStore);
    }
  },
};
</script>
