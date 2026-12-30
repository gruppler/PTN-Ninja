<template>
  <small-dialog
    ref="dialog"
    :value="true"
    content-class="non-selectable"
    v-bind="$attrs"
  >
    <template v-slot:header>
      <q-tabs
        v-model="tab"
        active-color="primary"
        indicator-color="primary"
        align="justify"
      >
        <q-tab name="load" :label="$t('Load Game')" />
        <q-tab name="new" :label="$t('New Game')" />
      </q-tabs>
    </template>

    <q-card>
      <smooth-reflow>
        <q-tab-panels v-model="tab" keep-alive animated>
          <q-tab-panel name="load" class="q-pa-none">
            <q-list separator>
              <!-- Clipboard -->
              <q-item @click="clipboard" clickable v-ripple>
                <q-item-section avatar>
                  <q-icon name="clipboard" />
                </q-item-section>
                <q-item-section>{{ $t("Clipboard") }}</q-item-section>
              </q-item>

              <!-- Files -->
              <q-item
                @click="$store.dispatch('ui/OPEN', close)"
                clickable
                v-ripple
              >
                <q-item-section avatar>
                  <q-icon name="browse_fs" />
                </q-item-section>
                <q-item-section>{{ $t("Files") }}</q-item-section>
              </q-item>

              <!-- Discord and online games -->
              <q-item :to="{ name: 'load-online' }" replace clickable v-ripple>
                <q-item-section avatar>
                  <q-icon name="discord" />
                </q-item-section>
                <q-item-section>{{ $tc("Discord Game", 1) }}</q-item-section>
              </q-item>

              <!-- PlayTak Game -->
              <q-item @click="playTak" clickable v-ripple>
                <q-item-section avatar>
                  <q-icon name="playtak" />
                </q-item-section>
                <q-item-section>{{ $tc("PlayTak Game") }}</q-item-section>
              </q-item>
            </q-list>
          </q-tab-panel>

          <q-tab-panel name="new" class="q-pa-none">
            <q-card-section class="q-pa-none">
              <q-btn-toggle
                class="highlight q-mx-md q-mt-md"
                v-model="type"
                :options="types"
                :ripple="false"
                spread
                dense
              />

              <GameInfo
                v-show="type === 'local'"
                ref="localInfo"
                class="q-pa-md"
                :values="tags"
                :show-all="showAll"
                @submit="createGame($event)"
                tps-edit
                tps-current-btn
              />

              <!-- Discord: its own inputs, kept once shown -->
              <div
                v-if="discordShown"
                v-show="type === 'discord'"
                class="discord-game"
              >
                <!-- Signed in to Discord: choose who, and how -->
                <template v-if="isConnected">
                  <q-list class="q-mt-sm">
                    <q-item>
                      <q-item-section>
                        <DiscordOpponent v-model="opponentId" />
                      </q-item-section>
                    </q-item>

                    <q-item>
                      <q-item-section>
                        <q-btn-toggle
                          class="highlight"
                          v-model="config.color"
                          :options="colors"
                          :ripple="false"
                          spread
                          dense
                          stack
                        />
                      </q-item-section>
                    </q-item>
                  </q-list>

                  <GameInfo
                    ref="discordInfo"
                    class="q-pa-md"
                    :values="discordValues"
                    :show-all="showAll"
                    :komi-min="-4.5"
                    :komi-max="4.5"
                    @validate="isDiscordInfoValid = $event"
                    @submit="startDiscordGame($event)"
                    hide-missing
                    keep-entries
                    tps-current-btn
                  />

                  <div class="q-px-md q-pb-md">
                    <q-select
                      v-model="config.inactiveInterval"
                      :options="reminders"
                      :label="$t('Reminder')"
                      behavior="menu"
                      transition-show="none"
                      transition-hide="none"
                      map-options
                      emit-value
                      filled
                    >
                      <template v-slot:prepend>
                        <q-icon name="time" />
                      </template>
                    </q-select>
                  </div>

                  <!-- Game assists -->
                  <q-expansion-item expand-separator>
                    <template v-slot:header>
                      <q-item-section avatar>
                        <q-icon name="ui" />
                      </q-item-section>
                      <q-item-section>
                        <q-item-label>{{ $t("UI Options") }}</q-item-label>
                      </q-item-section>
                      <q-item-section v-if="uiOptionsEnabled.length" side>
                        <div class="row justify-end q-gutter-xs fg-inherit">
                          <q-icon
                            v-for="o in uiOptionsEnabled"
                            :key="o.key"
                            :name="o.icon"
                            color="primary"
                            size="sm"
                          >
                            <hint>{{ $t(o.label) }}</hint>
                          </q-icon>
                        </div>
                      </q-item-section>
                    </template>
                    <q-item
                      v-for="option in uiOptions"
                      :key="option.key"
                      :class="{ 'text-primary': config[option.key] }"
                      tag="label"
                      v-ripple
                    >
                      <q-item-section class="fg-inherit" side>
                        <q-icon :name="option.icon" />
                      </q-item-section>
                      <q-item-section>
                        <q-item-label>{{ $t(option.label) }}</q-item-label>
                        <q-item-label
                          v-if="option.hint"
                          class="fg-inherit"
                          caption
                          >{{ $t(option.hint) }}</q-item-label
                        >
                      </q-item-section>
                      <q-item-section side>
                        <q-toggle v-model="config[option.key]" />
                      </q-item-section>
                    </q-item>
                  </q-expansion-item>
                </template>

                <!-- Otherwise, sign in first -->
                <div v-else class="column q-gutter-y-md q-pa-md">
                  <div>{{ $t("hint.discordGameSignIn") }}</div>
                  <q-btn
                    @click="signInWithDiscord"
                    :label="$t('Sign in with Discord')"
                    icon="discord"
                    color="primary"
                    class="text-textDark"
                  />
                </div>
              </div>
            </q-card-section>
            <q-inner-loading :showing="isNewDiscord && isStarting" />
          </q-tab-panel>
        </q-tab-panels>
      </smooth-reflow>
    </q-card>

    <template v-slot:footer>
      <q-separator />
      <q-card-actions align="right">
        <MoreToggle v-show="tab === 'new'" v-model="showAll" />
        <div class="col-grow" />
        <q-btn :label="$t('Cancel')" color="primary" flat v-close-popup />
        <q-btn
          :label="isNewDiscord ? $t('Create') : $t('OK')"
          @click="ok"
          :disable="
            tab === 'load' || (isNewDiscord && (!opponentId || isStarting))
          "
          :loading="isNewDiscord && isStarting"
          :flat="!isNewDiscord || !canStart"
          color="primary"
        />
      </q-card-actions>
    </template>

    <EditPTN
      v-model="showPTN"
      :ptn="ptn"
      @submit="clipboardCreate"
      no-route-dismiss
    />

    <PlayTakGameID
      v-model="showPlayTakID"
      @submit="close"
      no-route-dismiss
      go-back
    />

    <PlayTakGame
      v-model="showPlayTak"
      @submit="close"
      no-route-dismiss
      go-back
    />
  </small-dialog>
</template>

<script>
import GameInfo from "../components/controls/GameInfo";
import DiscordOpponent from "../components/controls/DiscordOpponent";
import EditPTN from "../dialogs/EditPTN.vue";
import PlayTakGame from "../dialogs/PlayTakGame.vue";
import PlayTakGameID from "../dialogs/PlayTakGameID.vue";
// import GameTable from "../components/controls/GameTable";
import MoreToggle from "../components/controls/MoreToggle.vue";

import Game from "../Game";
import account from "../mixins/account";
import { uiOptions } from "./GameInfo";
import { cloneDeep, pick } from "lodash";

// The setup tags a Discord game can be started with, and which are numbers
const DISCORD_TAGS = {
  size: true,
  tps: false,
  komi: true,
  opening: false,
  flats: true,
  caps: true,
  flats1: true,
  caps1: true,
  flats2: true,
  caps2: true,
};
// takBot's komi range
const DISCORD_KOMI_MAX = 4.5;
const DAY = 864e5;

export default {
  name: "AddGame",
  mixins: [account],
  components: {
    GameInfo,
    DiscordOpponent,
    EditPTN,
    PlayTakGame,
    PlayTakGameID,
    /* GameTable, */
    MoreToggle,
  },
  data() {
    const { size, komi } = this.$store.state.ui;
    const discordValues = {
      ...Object.fromEntries(Object.keys(DISCORD_TAGS).map((key) => [key, ""])),
      size: String(size),
      komi: Math.abs(komi) <= DISCORD_KOMI_MAX ? Number(komi) : 0,
    };

    return {
      config: cloneDeep(this.$store.state.ui.discordConfig),
      uiOptions,
      opponentId: null,
      discordValues,
      discordShown: this.$route.params.type === "discord",
      isDiscordInfoValid: false,
      tags: {
        player1: this.$store.state.ui.player1,
        player2: this.$store.state.ui.player2,
        size: String(this.$store.state.ui.size),
        komi: Number(this.$store.state.ui.komi),
        site: this.$t("site_name"),
      },
      ptn: "",
      showAll: false,
    };
  },
  computed: {
    tab: {
      get() {
        return this.$route.params.tab || "new";
      },
      set(tab) {
        this.$router.replace({ params: { tab } });
      },
    },
    // Which kind of new game: "local" or "discord"
    type: {
      get() {
        return this.$route.params.type === "discord" ? "discord" : "local";
      },
      set(type) {
        this.$router.replace({
          params: {
            tab: "new",
            type: type === "local" ? undefined : type,
          },
        });
      },
    },
    types() {
      return [
        { label: this.$t("Local"), value: "local" },
        { label: this.$t("Discord"), value: "discord" },
      ];
    },
    isNewDiscord() {
      return this.tab === "new" && this.type === "discord";
    },
    user() {
      return this.$store.state.online.user;
    },
    // A Discord game being started, even by a dialog closed since
    isStarting() {
      return this.$store.state.online.isStartingDiscordGame;
    },
    isConnected() {
      return Boolean(this.user && this.user.discordId);
    },
    colors() {
      return [
        { label: this.$t("Player1"), icon: this.playerIcon(1), value: "white" },
        { label: this.$t("Player2"), icon: this.playerIcon(2), value: "black" },
        { label: this.$t("Random"), icon: "random", value: "random" },
      ];
    },
    reminders() {
      return [
        ...[1, 2, 3, 7].map((n) => ({
          label: this.$tc("x days", n),
          value: n * DAY,
        })),
        { label: this.$t("Never"), value: -1 },
      ];
    },
    uiOptionsEnabled() {
      return this.uiOptions.filter((option) => this.config[option.key]);
    },
    canStart() {
      return Boolean(
        this.isConnected && this.opponentId && this.isDiscordInfoValid
      );
    },
    showPTN: {
      get() {
        return this.$route.params.type === "ptn";
      },
      set(show) {
        if (!show && this.showPTN) {
          this.$router.back();
        } else if (show && !this.showPTN) {
          this.$router.push({ params: { type: show ? "ptn" : null } });
        }
      },
    },
    showPlayTak: {
      get() {
        return this.$route.params.type === "playtak-game";
      },
      set(show) {
        if (!show && this.showPlayTak) {
          this.$router.back();
        } else if (show && !this.showPlayTak) {
          this.$router.push({
            params: { type: show ? "playtak-game" : null },
          });
        }
      },
    },
    showPlayTakID: {
      get() {
        return this.$route.params.type === "playtak";
      },
      set(show) {
        if (!show && this.showPlayTakID) {
          this.$router.back();
        } else if (show && !this.showPlayTakID) {
          this.$router.push({ params: { type: show ? "playtak" : null } });
        }
      },
    },
    size: {
      get() {
        return this.$store.state.ui.size;
      },
      set(value) {
        this.tags.size = value;
        this.$store.dispatch("ui/SET_UI", ["size", value || ""]);
      },
    },
    komi: {
      get() {
        return this.$store.state.ui.komi;
      },
      set(value) {
        this.tags.komi = value;
        this.$store.dispatch("ui/SET_UI", ["komi", Number(value) || 0]);
      },
    },
    player1: {
      get() {
        return this.$store.state.ui.player1;
      },
      set(value) {
        this.tags.player1 = value;
        this.$store.dispatch("ui/SET_UI", ["player1", value || ""]);
      },
    },
    player2: {
      get() {
        return this.$store.state.ui.player2;
      },
      set(value) {
        this.tags.player2 = value;
        this.$store.dispatch("ui/SET_UI", ["player2", value || ""]);
      },
    },
  },
  methods: {
    close() {
      this.$refs.dialog.hide();
    },
    playerIcon(player) {
      return this.$store.getters["ui/playerIcon"](player);
    },
    async clipboard() {
      const success = await this.$store.dispatch("game/IMPORT_FROM_CLIPBOARD");
      if (success) {
        this.close();
      }
    },
    async clipboardCreate(ptn) {
      const games = Game.split(ptn);

      const _createGame = (ptn, i) => {
        try {
          const game = new Game({ ptn });
          game.warnings.forEach((warning) => {
            console.log(i, warning);
            this.notifyWarning(warning);
          });
          if (games.length > 1) {
            game.name += " - " + this.$tc("Game x", i + 1);
          }
          games[i] = game;
        } catch (error) {
          console.error(error);
        }
      };

      if (games) {
        games.forEach(_createGame);
      } else {
        _createGame(ptn);
      }

      await this.$store.dispatch("game/ADD_GAMES", { games });
      this.close();
    },
    playTak() {
      this.showPlayTak = true;
    },
    createGame({ name, tags, editTPS }) {
      this.player1 = tags.player1;
      this.player2 = tags.player2;
      this.size = tags.size;
      this.komi = tags.komi;

      let game;
      try {
        game = new Game({ name, tags });
      } catch (error) {
        console.error(error);
      }

      game.warnings.forEach((warning) => this.notifyWarning(warning));

      this.$store.dispatch("game/ADD_GAME", game).then(() => {
        if (editTPS) {
          this.$store.dispatch("ui/SET_UI", [
            "selectedPiece",
            { color: 1, type: "F" },
          ]);
          this.$store.dispatch("ui/SET_UI", ["firstMoveNumber", 1]);
          return this.$store.dispatch("game/EDIT_TPS", "");
        } else {
          this.close();
        }
      });
    },
    async startDiscordGame({ tags }) {
      if (!this.canStart || this.isStarting) {
        return;
      }
      const payload = { opponentId: this.opponentId, ...this.config };
      Object.entries(DISCORD_TAGS).forEach(([key, isNumber]) => {
        const value = String(tags[key] ?? "").trim();
        if (value) {
          payload[key] = isNumber ? Number(value) : value;
        }
      });
      this.size = tags.size;
      this.komi = tags.komi;

      try {
        await this.followDiscordStart(
          pick(payload, [
            "opponentId",
            "color",
            "inactiveInterval",
            "scratchboard",
            "showRoads",
            "flatCounts",
            "stackCounts",
            ...Object.keys(DISCORD_TAGS),
          ])
        );
      } catch (error) {
        this.notifyError(error);
      }
    },
    // Wait for the Discord game being started, and close once takBot has, or
    // very likely has, made it: asking again would make a second thread
    async followDiscordStart(payload) {
      const close = () => {
        if (!this._isDestroyed) {
          this.close();
        }
      };
      try {
        await this.$store.dispatch("online/START_DISCORD_GAME", payload);
        close();
      } catch (error) {
        if (["takBot delayed", "Game not arrived"].includes(error.message)) {
          close();
        }
        throw error;
      }
    },
    signInWithDiscord() {
      this.confirmLeavingGames(() =>
        this.$store
          .dispatch("online/DISCORD_START", {
            returnTo: "/add/new/discord",
          })
          .catch(this.notifyError)
      );
    },
    ok() {
      if (this.tab === "new") {
        const info =
          this.type === "discord"
            ? this.$refs.discordInfo
            : this.$refs.localInfo;
        if (info) {
          info.submit();
        }
      }
    },
  },
  created() {
    // Reopened while a game is being started: end as the dialog that asked
    // does, which shows the error
    if (this.isStarting && this.isNewDiscord) {
      this.followDiscordStart().catch(() => {});
    }
  },
  watch: {
    type(type) {
      if (type === "discord") {
        this.discordShown = true;
      }
    },
    config: {
      handler(config) {
        this.$store.dispatch("ui/SET_UI", ["discordConfig", cloneDeep(config)]);
      },
      deep: true,
    },
  },
};
</script>
