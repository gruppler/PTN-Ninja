<template>
  <small-dialog ref="dialog" :value="true" v-bind="$attrs">
    <template v-slot:header>
      <dialog-header>
        <template v-slot:icon>
          <PlayerAvatar
            :value="username"
            :discord-id="user && user.discordId"
          />
        </template>
        {{ $t("Account") }}
      </dialog-header>
    </template>

    <q-card>
      <q-card-section class="q-gutter-md q-pb-none">
        <q-input v-model="username" :label="$t('Player Name')" readonly filled>
          <template v-slot:prepend>
            <q-icon name="account" />
          </template>
        </q-input>
        <q-input
          v-if="user && user.discordId"
          :value="user.discordName"
          :label="$t('Discord')"
          :hint="user.hasPassword ? undefined : $t('hint.addPasswordFirst')"
          readonly
          filled
        >
          <template v-slot:prepend>
            <q-icon name="discord" />
          </template>
          <template v-slot:append>
            <q-btn
              @click="disconnectDiscord"
              :label="$t('Disconnect')"
              :loading="disconnecting"
              :disable="!user.hasPassword"
              color="primary"
              flat
              dense
            />
          </template>
        </q-input>
        <!-- Wrapped: a full-width child of a gutter overflows it -->
        <div v-else>
          <q-btn
            @click="connectDiscord"
            :label="$t('Connect Discord')"
            icon="discord"
            color="primary"
            class="full-width text-textDark"
          />
        </div>

        <div v-if="!hasPassword" class="text-subtitle1">
          {{ $t("Add an email and password") }}
        </div>
        <q-input
          v-model="email"
          ref="email"
          key="email"
          type="email"
          autocomplete="email"
          :label="$t('Email Address')"
          @keyup.enter.prevent="submit"
          hide-bottom-space
          filled
        >
          <template v-slot:prepend>
            <q-icon name="email" />
          </template>
        </q-input>
        <q-input
          v-model="password"
          ref="password"
          key="password"
          :type="showPassword ? 'text' : 'password'"
          autocomplete="new-password"
          :label="$t(hasPassword ? 'New Password' : 'Password')"
          @keyup.enter.prevent="submit"
          hide-bottom-space
          filled
        >
          <template v-slot:prepend>
            <q-icon name="password" />
          </template>
          <template v-slot:append>
            <q-icon
              :name="showPassword ? 'visibility' : 'visibility_off'"
              @click="showPassword = !showPassword"
              class="q-field__focusable-action"
            />
          </template>
        </q-input>

        <smooth-reflow>
          <q-btn
            v-if="user && user.email && !user.emailVerified"
            @click="verify"
            :label="$t('Verify Email Address')"
            icon="email"
            :loading="verifying"
            color="primary"
            class="full-width q-mb-md text-textDark"
          />
        </smooth-reflow>
      </q-card-section>
    </q-card>

    <template v-slot:footer>
      <q-separator />

      <message-output
        :error="error"
        :success="success"
        content-class="q-mt-md q-mx-md"
      />

      <q-card-actions align="right">
        <q-btn
          @click="logOut"
          :label="$t('Log Out')"
          :loading="loggingOut"
          color="primary"
          flat
        />
        <div class="col-grow" />
        <q-btn :label="$t('Cancel')" color="primary" flat v-close-popup />
        <q-btn
          @click="submit"
          :label="$t('OK')"
          :loading="submitting"
          :disable="!canSubmit"
          color="primary"
          flat
        />
      </q-card-actions>
    </template>
  </small-dialog>
</template>

<script>
import PlayerAvatar from "../components/general/PlayerAvatar";

export default {
  name: "Account",
  components: { PlayerAvatar },
  data() {
    return {
      loggingOut: false,
      verifying: false,
      submitting: false,
      disconnecting: false,
      error: "",
      success: "",
      email: "",
      password: "",
      showPassword: false,
    };
  },
  computed: {
    user() {
      return this.$store.state.online.user;
    },
    username() {
      return this.user ? this.user.displayName : "";
    },
    hasPassword() {
      return !this.user || this.user.hasPassword;
    },
    // An email and a password are added together
    canSubmit() {
      return this.hasPassword || !this.email === !this.password;
    },
  },
  methods: {
    close() {
      this.$refs.dialog.hide();
    },
    async logOut() {
      this.loggingOut = true;
      try {
        await this.$store.dispatch("online/LOG_OUT");
        this.loggingOut = false;
      } catch (error) {
        this.error = error;
        console.error(error);
      }
      this.loggingOut = false;
    },
    verify() {
      this.verifying = true;
      this.$store
        .dispatch("online/VERIFY")
        .then(() => {
          this.verifying = false;
          this.success = "verifyEmailSent";
        })
        .catch((error) => {
          this.verifying = false;
          this.error = error;
        });
    },
    connectDiscord() {
      this.$store
        .dispatch("online/DISCORD_START", { returnTo: "/account" })
        .catch(this.notifyError);
    },
    async disconnectDiscord() {
      this.disconnecting = true;
      this.error = "";
      try {
        await this.$store.dispatch("online/DISCORD_DISCONNECT");
        this.notifySuccess("discordDisconnected");
      } catch (error) {
        this.error = error;
        console.error(error);
      }
      this.disconnecting = false;
    },
    // Guests log in, and an account with no player name chooses one
    checkUser() {
      if (!this.user) {
        return;
      }
      if (this.user.isAnonymous) {
        this.$router.replace({ name: "login" });
      } else if (!this.user.displayName) {
        this.$router.replace({ name: "choose-name" });
      }
    },
    submit() {
      if (!this.canSubmit) {
        return;
      }
      const changed = this.hasPassword
        ? this.email !== this.user.email || this.password
        : this.password;
      if (changed) {
        this.submitting = true;
        const action = this.hasPassword
          ? "online/UPDATE_ACCOUNT"
          : "online/ADD_PASSWORD";
        this.$store
          .dispatch(action, {
            email: this.email,
            password: this.password,
          })
          .then(() => {
            this.submitting = false;
            this.close();
          })
          .catch((error) => {
            this.submitting = false;
            this.error = error;
            console.error(error);
          });
      } else {
        this.close();
      }
    },
  },
  watch: {
    user(user) {
      this.email = (user && user.email) || "";
      this.checkUser();
    },
  },
  mounted() {
    this.email = (this.user && this.user.email) || "";
    this.password = "";
    this.error = "";
    this.success = "";
    this.loggingOut = false;
    this.verifying = false;
    this.submitting = false;
    this.disconnecting = false;
    this.checkUser();
  },
};
</script>
