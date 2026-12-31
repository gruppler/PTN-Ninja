<template>
  <q-btn
    icon="menu_vertical"
    @click.stop.prevent
    @click.right.prevent.stop
    :dense="$q.screen.lt.md"
    stretch
    flat
  >
    <q-menu transition-show="none" transition-hide="none" auto-close square>
      <q-list>
        <!-- <q-item @click="$emit('share')" clickable>
          <q-item-section side>
            <q-icon name="share" />
          </q-item-section>
          <q-item-section>
            <q-item-label>
              {{ $t("Share") }}
            </q-item-label>
          </q-item-section>
        </q-item> -->
        <q-item @click="$emit('info')" clickable>
          <q-item-section side>
            <q-icon name="info" />
          </q-item-section>
          <q-item-section>
            <q-item-label>
              {{ $t("View Game Info") }}
            </q-item-label>
          </q-item-section>
        </q-item>
        <q-item @click="$emit('edit')" clickable>
          <q-item-section side>
            <q-icon name="edit" />
          </q-item-section>
          <q-item-section>
            <q-item-label>
              {{ $t("Edit Game") }}
            </q-item-label>
          </q-item-section>
        </q-item>
        <q-item
          @click="canDuplicate && $emit('duplicate')"
          :disable="!canDuplicate"
          clickable
        >
          <hint v-if="isLocked">{{ $t("hint.gameLocked") }}</hint>
          <q-item-section side>
            <q-icon name="copy" />
          </q-item-section>
          <q-item-section>
            <q-item-label>
              {{ $t("Duplicate") }}
            </q-item-label>
          </q-item-section>
        </q-item>
        <q-separator />
        <q-item @click="$emit('account')" clickable>
          <q-item-section side>
            <PlayerAvatar
              v-if="hasAvatar"
              :value="user.displayName || user.discordName"
              :discord-id="user.discordId"
              size="sm"
              style="font-size: 24px"
              @error="loadedURL = null"
            />
            <q-icon v-else name="account" />
          </q-item-section>
          <q-item-section>
            <q-item-label>
              {{ $t("Account") }}
            </q-item-label>
          </q-item-section>
        </q-item>
        <q-item @click="$emit('settings')" clickable>
          <q-item-section side>
            <q-icon name="settings" />
          </q-item-section>
          <q-item-section>
            <q-item-label>
              {{ $t("Settings") }}
            </q-item-label>
          </q-item-section>
        </q-item>
        <q-separator />
        <q-item @click="$emit('help')" clickable>
          <q-item-section side>
            <q-icon name="help" />
          </q-item-section>
          <q-item-section>
            <q-item-label>
              {{ $t("Help") }}
            </q-item-label>
          </q-item-section>
        </q-item>
        <q-item @click="$emit('check-updates')" clickable>
          <q-item-section side>
            <q-icon name="update" />
          </q-item-section>
          <q-item-section>
            <q-item-label>
              {{ $t("Check for updates") }}
            </q-item-label>
          </q-item-section>
        </q-item>
        <q-item @click="$emit('changelog')" clickable>
          <q-item-section side>
            <q-icon name="changelog" />
          </q-item-section>
          <q-item-section>
            <q-item-label>
              {{ $t("Changelog") }}
            </q-item-label>
            <q-item-label caption>
              {{ $t("Version {version}", { version: appVersion }) }}
            </q-item-label>
          </q-item-section>
          <q-item-section v-if="hasUnseenChangelog" side>
            <q-badge color="primary" rounded />
          </q-item-section>
        </q-item>
      </q-list>
    </q-menu>
  </q-btn>
</template>

<script>
import PlayerAvatar from "../general/PlayerAvatar";

import {
  getShownVersion,
  getLastSeenVersion,
  hasUnseenChanges,
} from "../../utils/changelog";

export default {
  name: "MainMenu",
  components: { PlayerAvatar },
  data() {
    return {
      // The picture that has loaded, and so can be shown at once
      loadedURL: null,
    };
  },
  computed: {
    user() {
      return this.$store.state.online.user;
    },
    // The signed-in Discord account's picture: a URL, null if it has none, or
    // undefined until it's known
    avatar() {
      return this.user && this.user.discordId
        ? this.$store.state.online.avatars[this.user.discordId]
        : null;
    },
    hasAvatar() {
      return Boolean(this.avatar) && this.avatar === this.loadedURL;
    },
    canDuplicate() {
      return this.$store.getters["game/canDuplicate"];
    },
    isLocked() {
      return this.$store.getters["online/isLocked"];
    },
    appVersion() {
      return getShownVersion();
    },
    // Live rather than session-pinned: unlike the dialog's split, the badge
    // should clear as soon as the changelog is opened.
    hasUnseenChangelog() {
      return hasUnseenChanges({ lastSeenVersion: getLastSeenVersion() });
    },
  },
  methods: {
    loadAvatar() {
      if (this.avatar === undefined) {
        this.$store.dispatch("online/LOAD_AVATAR", this.user.discordId);
      } else if (this.avatar && !this.hasAvatar) {
        const url = this.avatar;
        const image = new Image();
        // As PlayerAvatar asks for it, so that it's cached for it
        image.crossOrigin = "anonymous";
        image.onload = () => {
          if (url === this.avatar) {
            this.loadedURL = url;
          }
        };
        image.src = url;
      }
    },
  },
  watch: {
    // Loaded before the menu is opened, so the item doesn't change in it. Also
    // when someone else signs in
    avatar: "loadAvatar",
    "user.discordId": "loadAvatar",
  },
  created() {
    this.loadAvatar();
  },
};
</script>
