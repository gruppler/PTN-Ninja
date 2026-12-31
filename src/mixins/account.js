// Who is signed in, and signing in from wherever it's offered
export default {
  computed: {
    // Until this is true, nobody being signed in only means it's not known yet
    isKnown() {
      return this.$store.getters["online/isKnown"];
    },
    isSignedIn() {
      return this.$store.getters["online/isSignedIn"];
    },
    // Account goes on to Log In itself, once it's known that nobody's signed in
    accountRoute() {
      return { name: this.isKnown && !this.isSignedIn ? "login" : "account" };
    },
  },
  methods: {
    // Sign in with Discord, then come back to `returnTo`
    signInWithDiscord(returnTo = this.$route.fullPath) {
      this.$store
        .dispatch("online/DISCORD_START", { returnTo })
        .catch(this.notifyError);
    },
  },
};
