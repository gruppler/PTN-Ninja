// Signing in, from wherever it's offered
export default {
  methods: {
    // Sign in with Discord, then come back to `returnTo`
    signInWithDiscord(returnTo = this.$route.fullPath) {
      this.$store
        .dispatch("online/DISCORD_START", { returnTo })
        .catch(this.notifyError);
    },
  },
};
