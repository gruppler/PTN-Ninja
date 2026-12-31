<template>
  <!-- Nothing but a name or logging out leaves it -->
  <small-dialog
    ref="dialog"
    :value="true"
    content-class="non-selectable"
    width="320px"
    v-bind="$attrs"
    persistent
  >
    <template v-slot:header>
      <dialog-header no-close-btn>
        <template v-slot:icon>
          <PlayerAvatar
            v-if="playerName"
            :value="playerName"
            :discord-id="user && user.discordId"
          />
          <q-icon v-else name="account" size="md" />
        </template>
        {{ $t("Choose a name") }}
      </dialog-header>
    </template>

    <q-card>
      <q-card-section>
        <q-input
          v-model="playerName"
          ref="playerName"
          :label="$t('Player Name')"
          :rules="[validateNameFormat, validateNameUniqueness]"
          :hint="$t('hint.playerNamePublic')"
          @keyup.enter.prevent="submit"
          autofocus
          filled
        >
          <template v-slot:prepend>
            <q-icon name="account" />
          </template>
        </q-input>

        <message-output :error="error" content-class="q-mt-md" />
      </q-card-section>
    </q-card>

    <template v-slot:footer>
      <q-separator />

      <q-card-actions align="right">
        <q-btn
          @click="logOut"
          :label="$t('Log Out')"
          :loading="loggingOut"
          color="primary"
          flat
        />
        <div class="col-grow" />
        <q-btn
          @click="submit"
          :label="$t('OK')"
          :loading="submitting"
          :disable="validateNameFormat(playerName) !== true"
          color="primary"
          flat
        />
      </q-card-actions>
    </template>
  </small-dialog>
</template>

<script>
import PlayerAvatar from "../components/general/PlayerAvatar";

import { formats } from "../Game/PTN/Tag";
import account from "../mixins/account";
import inAppPath from "../utils/inAppPath";

const MIN_NAME_LENGTH = 3;
const MAX_NAME_LENGTH = 100;

export default {
  name: "ChooseName",
  components: { PlayerAvatar },
  mixins: [account],
  data() {
    return {
      error: "",
      playerName: "",
      loggingOut: false,
      submitting: false,
    };
  },
  computed: {
    user() {
      return this.$store.state.online.user;
    },
    // Where to go once named
    returnTo() {
      return inAppPath(this.$route.query.returnTo, "/account");
    },
    // Log In if nobody is signed in, and a named account has nothing to choose
    redirect() {
      if (!this.isKnown) {
        return null;
      }
      if (!this.isSignedIn) {
        return { name: "login" };
      }
      return this.user.displayName ? this.returnTo : null;
    },
  },
  methods: {
    // The server's rules (isValidName in functions/lib/identity.js)
    validateNameFormat(value) {
      value = value.trim();
      return (
        (value.length >= MIN_NAME_LENGTH &&
          value.length <= MAX_NAME_LENGTH &&
          formats.player1.test(value) &&
          !value.includes("/") &&
          !/^__.*__$/.test(value)) ||
        this.$t("error['Invalid player name']")
      );
    },
    // Only advice: the server decides, and lets an account finish claiming a
    // name it already holds
    validateNameUniqueness(value) {
      return this.$store
        .dispatch("online/USER_EXISTS", value.trim())
        .then((exists) => !exists || this.$t("error['Player exists']"));
    },
    followRedirect() {
      // (submitting goes on by itself)
      if (this.redirect && !this.submitting) {
        this.$router.replace(this.redirect);
      }
    },
    async submit() {
      if (
        this.submitting ||
        this.validateNameFormat(this.playerName) !== true
      ) {
        return;
      }
      this.error = "";
      this.submitting = true;
      try {
        await this.$store.dispatch("online/CLAIM_NAME", this.playerName.trim());
        this.$router.replace(this.returnTo);
      } catch (error) {
        this.error = error;
        console.error(error);
        this.submitting = false;
      }
    },
    async logOut() {
      this.loggingOut = true;
      try {
        await this.$store.dispatch("online/LOG_OUT");
      } catch (error) {
        this.error = error;
        console.error(error);
      }
      this.loggingOut = false;
    },
  },
  watch: {
    redirect: "followRedirect",
  },
  mounted() {
    this.followRedirect();
  },
};
</script>
