<template>
  <small-dialog
    ref="dialog"
    :value="true"
    :content-class="['non-selectable', 'add-game', { 'is-listing': isListing }]"
    :large="isListing"
    :leave="leave"
    @before-hide="isClosing = true"
    v-bind="$attrs"
  >
    <template v-slot:header>
      <q-tabs
        v-model="tab"
        active-color="primary"
        indicator-color="primary"
        align="justify"
        inline-label
      >
        <q-tab name="local" icon="local" :label="$t('Local')" />
        <q-tab name="online" icon="online" :label="$t('Online')" />
      </q-tabs>
    </template>

    <q-card class="add-game-body">
      <smooth-reflow>
        <q-tab-panels v-model="tab" class="add-game-panels" keep-alive animated>
          <q-tab-panel name="local" class="add-game-local q-pa-none">
            <q-list separator>
              <!-- Clipboard -->
              <q-item
                class="add-clipboard"
                @click="clipboard"
                clickable
                v-ripple
              >
                <q-item-section avatar>
                  <q-icon name="clipboard" />
                </q-item-section>
                <q-item-section>{{ $t("Clipboard") }}</q-item-section>
              </q-item>

              <!-- Files -->
              <q-item
                class="add-files"
                @click="$store.dispatch('ui/OPEN', close)"
                clickable
                v-ripple
              >
                <q-item-section avatar>
                  <q-icon name="browse_fs" />
                </q-item-section>
                <q-item-section>{{ $t("Files") }}</q-item-section>
              </q-item>
            </q-list>
            <q-separator />

            <div>
              <GameInfo
                ref="localInfo"
                class="q-pa-md"
                :values="tags"
                :show-all="showAll"
                @submit="createGame($event)"
                tps-edit
                tps-current-btn
              />
            </div>
          </q-tab-panel>

          <q-tab-panel name="online" class="add-game-online q-pa-none">
            <OnlineGames
              v-if="!isDiscordForm"
              ref="onlineGames"
              :place.sync="place"
              :filter.sync="listFilter"
              :table-view.sync="tableView"
              :selected-count.sync="selectedCount"
              :is-opening="isOpening"
              @open="openGames"
              @new="showDiscordForm"
            />

            <q-card-section v-else class="q-pa-none">
              <q-btn
                class="online-back"
                @click="showList"
                icon="arrow_back"
                :label="$t('Back')"
                stretch
                flat
              />
              <q-separator />

              <!-- Discord: a new game there -->
              <div class="discord-game relative-position">
                <!-- Signed in to Discord: choose who, and how -->
                <template v-if="isConnected">
                  <q-list class="q-mt-sm">
                    <q-item>
                      <q-item-section>
                        <DiscordOpponent
                          v-if="followed"
                          :key="followed.id"
                          :value="followed.opponentId"
                          :name="followed.opponentName"
                          readonly
                        />
                        <DiscordOpponent
                          v-else
                          key="new"
                          v-model="opponentId"
                          @validate="isOpponentValid = $event"
                        />
                        <q-item-label
                          v-if="followed"
                          class="same-thread q-mt-sm"
                          caption
                        >
                          {{ $t("hint.sameThread") }}
                        </q-item-label>
                        <q-item-label
                          v-else-if="!opponentId && isOpponentValid"
                          class="seek-public q-mt-sm"
                          caption
                        >
                          {{ $t("hint.seekPublic") }}
                        </q-item-label>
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
                    :key="followed ? followed.id : 'new'"
                    class="q-pa-md"
                    :values="followed ? followedValues : discordValues"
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
                <div v-else-if="isKnown" class="column q-gutter-y-md q-pa-md">
                  <div>{{ $t("hint.discordGameSignIn") }}</div>
                  <q-btn
                    @click="signInWithDiscord('/add/online/discord/new')"
                    :label="$t('Sign in with Discord')"
                    icon="discord"
                    color="primary"
                    class="text-textDark"
                  />
                </div>

                <q-inner-loading :showing="isStarting || isAwaitingFollowed" />
              </div>
            </q-card-section>
          </q-tab-panel>
        </q-tab-panels>
      </smooth-reflow>
    </q-card>

    <template v-slot:footer>
      <q-separator />
      <q-card-actions align="right">
        <MoreToggle v-if="hasForm" v-model="showAll" />
        <div class="col-grow" />
        <q-btn :label="$t('Cancel')" color="primary" flat v-close-popup />
        <q-btn
          v-if="isListing && selectedCount"
          class="online-open"
          :label="$t('Open n', { n: selectedCount })"
          @click="$refs.onlineGames.openSelected()"
          :loading="isOpening"
          color="primary"
        />
        <q-btn
          v-else-if="hasForm"
          :label="$t('Create')"
          @click="create"
          :disable="
            isOnline && (isStarting || isAwaitingFollowed || !hasOpponent)
          "
          :loading="isOnline && isStarting"
          :flat="!isOnline || !canStart"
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
  </small-dialog>
</template>

<script>
import GameInfo from "../components/controls/GameInfo";
import DiscordOpponent from "../components/controls/DiscordOpponent";
import EditPTN from "../dialogs/EditPTN.vue";
import OnlineGames from "../components/controls/OnlineGames.vue";
import MoreToggle from "../components/controls/MoreToggle.vue";

import Game from "../Game";
import account from "../mixins/account";
import { uiOptions } from "./GameInfo";
import { openOnlineGame } from "../utilities";
import { getDiscordSeat, isMirrored } from "../Game/online";
import { cloneDeep, mapValues, pick } from "lodash";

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
const NO_DISCORD_VALUES = Object.fromEntries(
  Object.keys(DISCORD_TAGS).map((key) => [key, ""])
);
// takBot's komi range
const DISCORD_KOMI_MAX = 4.5;
const DAY = 864e5;
const PLACES = ["discord", "playtak"];
// How long going back may take before there is taken to be nothing to go to
const BACK_TIMEOUT = 1000;

export default {
  name: "AddGame",
  mixins: [account],
  components: {
    GameInfo,
    DiscordOpponent,
    EditPTN,
    MoreToggle,
    OnlineGames,
  },
  data() {
    const { size, komi } = this.$store.state.ui;
    const discordValues = {
      ...NO_DISCORD_VALUES,
      size: String(size),
      komi: Math.abs(komi) <= DISCORD_KOMI_MAX ? Number(komi) : 0,
    };

    return {
      config: cloneDeep(this.$store.state.ui.discordConfig),
      uiOptions,
      // Null is anyone
      opponentId: null,
      // Not while a name is typed that isn't anyone picked
      isOpponentValid: true,
      discordValues,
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
      // Which of each place's games were listed last
      filters: { discord: undefined, playtak: undefined },
      // The Discord form was shown, not the list, when last on Online
      wasDiscordForm: false,
      // The game it was to follow, then (see after)
      wasAfter: null,
      // The finished game whose thread the new one is for (online/followUp), kept
      // as it was when the form opened on it
      followed: null,
      selectedCount: 0,
      isOpening: false,
      // Closed, and on the way back to what's before it
      isLeaving: false,
      // On its way out of sight, before that (isLeaving)
      isClosing: false,
      // On the way back from the PTN editor to the dialog
      isReturning: false,
    };
  },
  computed: {
    // The tab in the route, or the one used last
    tab: {
      get() {
        const { tab } = this.$route.params;
        return ["local", "online"].includes(tab)
          ? tab
          : this.$store.state.ui.addGameTab;
      },
      set(tab) {
        if (tab === "online") {
          this.showOnline(
            this.place,
            this.isDiscordForm ? "new" : this.listFilter,
            this.after
          );
        } else {
          this.replaceParams(tab);
        }
      },
    },
    isOnline() {
      return this.tab === "online";
    },
    // Discord or PlayTak: the one in the route, or the one used last
    place: {
      get() {
        const { type } = this.$route.params;
        return this.isOnline && PLACES.includes(type)
          ? type
          : this.$store.state.ui.onlinePlace;
      },
      set(place) {
        this.showOnline(place, this.filters[place]);
      },
    },
    // The Online tab shows the form for a new Discord game, not the list
    isDiscordForm() {
      return this.isOnline
        ? this.place === "discord" && this.$route.params.filter === "new"
        : this.wasDiscordForm;
    },
    // The finished game that the address names for the form to follow. Anyone can
    // write one there, so it counts for nothing until it's found to be the
    // user's to use (followTarget)
    after() {
      if (!this.isOnline) {
        return this.wasAfter;
      }
      const { after } = this.$route.query;
      return this.isDiscordForm && after && typeof after === "string"
        ? after
        : null;
    },
    // That game, if it's the one on the board and the user can follow it. Once
    // found it stands, whatever is on the board by the time the form is sent
    followTarget() {
      const { after, followed } = this;
      if (!after) {
        return null;
      }
      if (
        followed &&
        followed.id === after &&
        followed.discordId === this.user?.discordId
      ) {
        return followed;
      }
      const game = this.$store.getters["online/followUp"];
      return game && game.id === after ? game : null;
    },
    // It looks to be the user's to follow, but its document isn't here yet, as
    // after a reload: until then the form would be for anyone
    isAwaitingFollowed() {
      const { config } = this.$store.state.game;
      const { currentGame } = this.$store.state.online;
      return Boolean(
        this.after &&
          !this.followed &&
          config?.id === this.after &&
          isMirrored(config) &&
          config.hasEnded &&
          getDiscordSeat(config, this.user?.discordId) &&
          !(currentGame?.id === this.after && currentGame.game)
      );
    },
    // (as text, so that no capstones isn't taken for no answer)
    followedValues() {
      const { komi, ...tags } = this.followed.tags;
      // The same for both players is one number, as the form shows it
      ["caps", "flats"].forEach((key) => {
        const [count, other] = [tags[key + 1], tags[key + 2]].map(String);
        if (key + 1 in tags && count === other) {
          tags[key] = count;
          delete tags[key + 1];
          delete tags[key + 2];
        }
      });
      return {
        ...NO_DISCORD_VALUES,
        ...mapValues(tags, String),
        komi: Number(komi) || 0,
      };
    },
    isListing() {
      return this.isOnline && !this.isDiscordForm;
    },
    // Which of the place's games are listed, if that's been chosen
    listFilter: {
      get() {
        const { filter } = this.$route.params;
        return this.isOnline && filter && filter !== "new"
          ? filter
          : this.filters[this.place];
      },
      set(filter) {
        if (this.isListing) {
          this.showOnline(this.place, filter);
        } else {
          this.filters[this.place] = filter;
        }
      },
    },
    // A table with a column for each detail, instead of a card for each game
    tableView: {
      get() {
        return this.$store.state.ui.onlineTableView;
      },
      set(tableView) {
        this.$store.dispatch("ui/SET_UI", ["onlineTableView", tableView]);
      },
    },
    // There is a form to fill in: not until signed in to Discord, for its own
    hasForm() {
      return !this.isOnline || (this.isDiscordForm && this.isConnected);
    },
    user() {
      return this.$store.state.online.user;
    },
    // A Discord game being started, even by a dialog closed since
    isStarting() {
      return this.$store.state.online.isStartingDiscordGame;
    },
    // The open Discord game being joined, by this dialog or one closed since
    joiningSeek() {
      return this.$store.state.online.joiningSeek;
    },
    currentGameId() {
      return this.$store.state.game.config?.id;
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
    // It's settled who the game is for, if only that it's for anyone
    hasOpponent() {
      return Boolean(this.followed) || this.isOpponentValid;
    },
    canStart() {
      return this.isConnected && this.isDiscordInfoValid && this.hasOpponent;
    },
    showPTN: {
      get() {
        return this.tab === "local" && this.$route.params.type === "ptn";
      },
      set(show) {
        if (!show && this.showPTN && !this.isLeaving) {
          this.isReturning = true;
          this.$router.back();
        } else if (show && !this.showPTN) {
          this.pushParams("local", "ptn");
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
    // Closed: back to where it was opened. More than one history entry may be
    // its own (a pasted PlayTak ID adds one, whoever pasted it), so it goes on
    // back from each it lands on (the $route watcher): it's hidden by now, and
    // mustn't stay at its own address.
    leave() {
      if (!this.isLeaving) {
        this.isLeaving = true;
        if (!this.isReturning) {
          this.stepBack();
        }
      }
    },
    stepBack() {
      clearTimeout(this.backTimer);
      this.backTimer = setTimeout(() => {
        // Nothing before it: it was opened by its address
        this.$router.replace("/").catch(() => {});
      }, BACK_TIMEOUT);
      this.$router.back();
    },
    pushParams(tab, type, filter) {
      this.$router.push({ params: { tab, type, filter } });
    },
    replaceParams(tab, type, filter, after) {
      this.$router
        .replace({
          params: { tab, type, filter },
          query: after ? { after } : {},
        })
        // (ListSelect says which tab was picked twice)
        .catch(() => {});
    },
    showOnline(place, filter, after) {
      this.replaceParams("online", place, filter, after);
    },
    // Fill the form in for a game that follows `game`, or for any other
    follow(game) {
      this.followed = game;
      this.config = {
        ...cloneDeep(this.$store.state.ui.discordConfig),
        ...(game && game.config),
      };
    },
    showDiscordForm() {
      this.showOnline("discord", "new");
    },
    showList() {
      this.showOnline("discord", this.filters.discord);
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
    openGames(games) {
      return this.place === "playtak"
        ? this.openPlayTakGames(games)
        : this.openDiscordGames(games);
    },
    async openDiscordGames(ids) {
      if (this.isOpening) {
        return;
      }
      this.isOpening = true;
      for (const id of ids) {
        try {
          await openOnlineGame({ id });
        } catch (error) {
          this.notifyError(error);
        }
      }
      this.isOpening = false;
      // (unless it was closed meanwhile)
      if (!this._isDestroyed) {
        this.close();
      }
    },
    openPlayTakGames(games) {
      // (asked twice, as by a double click)
      if (this.isLeaving) {
        return;
      }
      const ids = games.map(({ id }) => id);
      // What the list says of those in it
      const meta = {};
      games.forEach(({ id, ...info }) => {
        if (Object.keys(info).length) {
          meta[id] = info;
        }
      });
      const ongoing = this.listFilter !== "recent";

      // Close the dialog *before* dispatching the load. Dialog close pops a
      // router history entry, which on some platforms causes the window
      // manager to refresh the title bar from a stale cache, visibly
      // reverting the new game's name even though `document.title` is
      // correct. Closing first ensures the title update inside
      // ADD_PLAYTAK_GAMES → SET_GAME happens after the navigation settles.
      this.close();
      return this.$store.dispatch("game/ADD_PLAYTAK_GAMES", {
        ids,
        ongoing,
        meta,
      });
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
      if (!this.canStart || this.isStarting || this.isAwaitingFollowed) {
        return;
      }
      const { followed } = this;
      const payload = { ...this.config };
      const opponentId = followed ? followed.opponentId : this.opponentId;
      if (opponentId) {
        payload.opponentId = opponentId;
      }
      if (followed) {
        payload.gameId = followed.id;
      }
      Object.entries(DISCORD_TAGS).forEach(([key, isNumber]) => {
        const value = String(tags[key] ?? "").trim();
        if (value) {
          payload[key] = isNumber ? Number(value) : value;
        }
      });
      // (one game's settings, changed for the next, aren't what's usual)
      if (!followed) {
        this.size = tags.size;
        this.komi = tags.komi;
      }

      try {
        const seek = await this.followDiscordStart(
          this.$store.dispatch(
            "online/START_DISCORD_GAME",
            pick(payload, [
              "gameId",
              "opponentId",
              "color",
              "inactiveInterval",
              "scratchboard",
              "showRoads",
              "flatCounts",
              "stackCounts",
              ...Object.keys(DISCORD_TAGS),
            ])
          )
        );
        if (seek && seek.listed === false) {
          this.notifyHint("seekNotListed", { classes: "large-actions" });
        } else if (seek && !this.isShowingDiscord()) {
          // Closed or elsewhere meanwhile, so nothing else says it was posted
          this.confirmSeekPosted();
        }
      } catch (error) {
        const isSecond =
          error.message === "You already have an open game" &&
          this.$store.getters["online/mySeek"];
        this.notifyError(error, isSecond ? this.openGamesNotice() : undefined);
      }
    },
    confirmSeekPosted() {
      this.notifySuccess("seekPosted", this.openGamesNotice());
    },
    // The options of a notice that offers to show the open games. (The dialog
    // that shows it may be gone by the time it's answered)
    openGamesNotice() {
      const router = this.$router;
      return {
        classes: "large-actions",
        timeout: 1e4,
        actions: [
          {
            label: this.$t("Open Games"),
            color: "textLight",
            handler: () => {
              const location = {
                name: "add",
                params: { tab: "online", type: "discord", filter: "open" },
              };
              const method =
                router.currentRoute.name === "add" ? "replace" : "push";
              router[method](location).catch(() => {});
            },
          },
          { icon: "close", color: "textLight" },
        ],
      };
    },
    // Wait for the Discord game being started (`start`), and close once takBot
    // has, or very likely has, made it: asking again would make a second
    // thread. One put up for anyone to take is shown in the list instead
    async followDiscordStart(start) {
      const close = () => {
        if (!this._isDestroyed) {
          this.close();
        }
      };
      try {
        const seek = await start;
        if (seek === null) {
          // None was under way
          return seek;
        }
        if (seek && seek.listed !== false) {
          this.showSeeks();
        } else {
          close();
        }
        return seek;
      } catch (error) {
        if (["takBot delayed", "Game not arrived"].includes(error.message)) {
          close();
        } else if (error.message === "takBot delayed post") {
          // No game to look for: the list says whether it was posted
          this.showSeeks();
        }
        throw error;
      }
    },
    // Wait for the open game being joined (`join`), and close the list of them
    // once takBot has started it. Anything else shown by then stays
    async followJoin(join) {
      try {
        await join;
      } catch (error) {
        if (error.message !== "Game not arrived") {
          return;
        }
      }
      if (!this._isDestroyed && this.isListing && this.place === "discord") {
        this.close();
      }
    },
    isShowingDiscord() {
      return (
        !this.isClosing &&
        !this._isDestroyed &&
        this.isOnline &&
        this.place === "discord"
      );
    },
    // The list of open games, now or for when Discord's games are next shown
    showSeeks() {
      if (this.isClosing || this._isDestroyed) {
        return;
      }
      this.wasDiscordForm = false;
      if (this.isShowingDiscord()) {
        this.showOnline("discord", "open");
      } else {
        this.filters.discord = "open";
      }
    },
    create() {
      const info = this.isOnline
        ? this.$refs.discordInfo
        : this.$refs.localInfo;
      if (info) {
        info.submit();
      }
    },
  },
  created() {
    // The tab used last goes in the address, so that Back returns to it
    if (!this.$route.params.tab) {
      this.replaceParams(this.tab);
    }
  },
  beforeDestroy() {
    clearTimeout(this.backTimer);
  },
  watch: {
    // (what it passes on its way back isn't what was used last)
    tab: {
      handler(tab) {
        if (!this.isLeaving) {
          this.$store.dispatch("ui/SET_UI", ["addGameTab", tab]);
        }
      },
      immediate: true,
    },
    place: {
      handler(place) {
        if (!this.isLeaving) {
          this.$store.dispatch("ui/SET_UI", ["onlinePlace", place]);
        }
      },
      immediate: true,
    },
    $route: {
      handler({ name }) {
        this.isReturning = false;
        if (this.isLeaving) {
          if (name === "add") {
            this.stepBack();
          }
          return;
        }
        // What the Online tab shows, for when it's shown again
        if (this.isOnline) {
          this.wasDiscordForm = this.isDiscordForm;
          this.wasAfter = this.after;
          this.filters[this.place] = this.listFilter;
        }
      },
      immediate: true,
    },
    followTarget: {
      handler(game) {
        if (game !== this.followed) {
          this.follow(game);
        }
      },
      immediate: true,
    },
    // Shown while a game is being started: end as the dialog that asked does,
    // which shows the error
    isDiscordForm: {
      handler(isDiscordForm) {
        if (isDiscordForm && this.isStarting) {
          this.followDiscordStart(
            this.$store.dispatch("online/FOLLOW_DISCORD_START")
          ).catch(() => {});
        }
      },
      immediate: true,
    },
    // (It's the same request: the list that asked shows its error)
    joiningSeek: {
      handler(id) {
        if (id) {
          this.followJoin(this.$store.dispatch("online/JOIN_SEEK", id));
        }
      },
      immediate: true,
    },
    // Opened from a notice while Discord's games are listed: show it. (Games
    // opened from the list close the dialog once they all have, and one ended in
    // Discord stays on the board as a local game, without an id)
    currentGameId(id) {
      if (id && this.isListing && this.place === "discord" && !this.isOpening) {
        this.close();
      }
    },
    config: {
      handler(config) {
        // (another game's settings aren't the user's own)
        if (!this.followed) {
          this.$store.dispatch("ui/SET_UI", [
            "discordConfig",
            cloneDeep(config),
          ]);
        }
      },
      deep: true,
    },
  },
};
</script>

<style lang="scss">
// The list fills the dialog and scrolls inside it, under a header that stays
// put. Sized by flex rather than `height: 100%`, which iOS Safari does not
// reliably resolve through a `min-height: 0` flex ancestor.
.add-game.is-listing {
  .dialog-content {
    overflow: hidden;
  }
  .add-game-body,
  .add-game-body > div,
  .add-game-panels,
  .add-game-panels > .q-panel,
  .add-game-online {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-height: 0;
  }
  .add-game-panels > .q-panel,
  .add-game-online {
    overflow: hidden;
  }
}
</style>
