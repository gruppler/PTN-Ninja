// What signing in, and playing online, may ask of the user first
export default {
  methods: {
    // Signing in to another account leaves a guest's private games behind. A
    // registered account that connects Discord stays signed in
    confirmLeavingGames(proceed) {
      const { user, gamesPrivate } = this.$store.state.online;
      if (user && user.isAnonymous && Object.values(gamesPrivate).length) {
        this.prompt({
          title: this.$t("confirm.logInTitle"),
          message: this.$t("confirm.logInMessage"),
          ok: this.$t("confirm.logInOK"),
          cancel: this.$t("Cancel"),
          success: proceed,
        });
      } else {
        proceed();
      }
    },
    // Sign in with Discord, then come back to `returnTo`
    signInWithDiscord(returnTo = this.$route.fullPath) {
      this.confirmLeavingGames(() =>
        this.$store
          .dispatch("online/DISCORD_START", { returnTo })
          .catch(this.notifyError)
      );
    },
    // An account that signed in with Discord may have no player name, which
    // joining a game needs. If so, go and choose one, then come back here
    sendToChooseName() {
      const { user } = this.$store.state.online;
      if (!user || user.isAnonymous || user.displayName) {
        return false;
      }
      this.$router.replace({
        name: "choose-name",
        query: { returnTo: this.$route.fullPath },
      });
      return true;
    },
  },
};
