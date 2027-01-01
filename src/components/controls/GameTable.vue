<template>
  <q-table
    ref="table"
    class="game-table game-list-table"
    :class="{ cards: !tableView }"
    table-class="dim"
    :columns="columns"
    :data="games"
    :row-key="(row) => row.config.id"
    :visible-columns="visibleColumns"
    :pagination.sync="pagination"
    :virtual-scroll="games.length > 50"
    :virtual-scroll-sticky-size-start="tableView ? 48 : 0"
    color="primary"
    hide-pagination
    flat
    square
    v-on="$listeners"
    v-bind="$attrs"
  >
    <template v-slot:header-cell="props">
      <q-th :props="props">
        <q-icon
          v-if="props.col.icon"
          :name="props.col.icon"
          :class="{
            'q-mr-xs': props.col.label,
            [props.col.iconClass]: true,
          }"
          size="xs"
        />
        <span>
          {{ props.col.label }}
        </span>
      </q-th>
    </template>

    <template v-slot:body="props">
      <q-tr
        :props="props"
        tabindex="0"
        @click.native="rowClick(props.row, $event)"
        @keydown.native.enter.prevent="rowEnter(props.row, $event)"
        @keydown.native.space="rowSpace(props.row, $event)"
        :aria-selected="selecting ? String(isSelected(props.row)) : null"
        :data-own-keys="selecting ? '' : null"
        @pointerdown.native="rowPress(props.row, $event)"
        @contextmenu.native="rowContextmenu(props.row, $event)"
        class="non-selectable"
        :class="{
          active: props.row.isActive,
          selected: isSelected(props.row),
          'cursor-pointer': !(selecting && props.row.isActive),
        }"
        :no-hover="selecting && props.row.isActive"
        :key="props.row.id"
      >
        <template v-if="tableView">
          <q-td v-for="col in props.cols" :key="col.name" :props="props">
            <div
              v-if="col.name === 'thumbnail'"
              class="row items-center no-wrap"
            >
              <q-checkbox
                v-if="selecting"
                :value="isSelected(props.row)"
                :disable="props.row.isActive"
                class="no-pointer-events q-mr-sm"
                tabindex="-1"
                dense
              />
              <GameThumbnail v-bind="col.value" class="rounded-borders" />
            </div>

            <template v-else-if="col.name === 'role'">
              <q-icon v-if="col.value" :name="col.value.icon" size="md">
                <hint>{{ col.value.label }}</hint>
              </q-icon>
            </template>

            <template v-else-if="col.name === 'players'">
              <div v-if="col.value.player1">
                <q-icon :name="playerIcon(1)" size="sm" left>
                  <hint>{{ $t("Player1") }}</hint>
                </q-icon>
                {{ col.value.player1 }}
              </div>
              <div v-if="col.value.player2">
                <q-icon :name="playerIcon(2)" size="sm" left>
                  <hint>{{ $t("Player2") }}</hint>
                </q-icon>
                {{ col.value.player2 }}
              </div>
            </template>

            <template v-else-if="col.name === 'uiOptions'">
              <div class="row q-gutter-sm justify-center">
                <q-icon
                  v-for="o in col.value"
                  :key="o.key"
                  :name="o.icon"
                  size="sm"
                >
                  <hint>{{ $t(o.label) }}</hint>
                </q-icon>
              </div>
            </template>

            <template v-else-if="col.name === 'rules'">
              <GameRules v-bind="col.value" class="items-center" />
            </template>

            <template v-else-if="col.name === 'createdAt'">
              <relative-time :value="col.value" />
            </template>

            <template v-else-if="col.name === 'result'">
              <Result :result="col.value" />
            </template>

            <template v-else>{{ col.value }}</template>
          </q-td>
        </template>
        <td v-else :colspan="visibleColumns.length">
          <div class="row items-center no-wrap">
            <q-checkbox
              v-if="selecting"
              :value="isSelected(props.row)"
              :disable="props.row.isActive"
              class="no-pointer-events q-mr-sm"
              tabindex="-1"
              dense
            />
            <GameSelectorOption
              class="col q-pa-none"
              :option="cardOption(props.row)"
              show-source
            />
          </div>
        </td>
      </q-tr>
    </template>

    <template v-slot:no-data>
      <GameListMessage :is-empty="loaded[filter]" />
    </template>
  </q-table>
</template>

<script>
import GameListMessage from "./GameListMessage.vue";
import GameRules from "./GameRules.vue";
import GameSelectorOption from "./GameSelectorOption.vue";
import GameThumbnail from "./GameThumbnail.vue";
import Result from "../PTN/Result";
import rowPicking from "../../mixins/rowPicking";

import { seatFor, turnOf } from "../../Game/online";
import { uiOptions } from "../../dialogs/GameInfo";
import { compact, sortBy, without } from "lodash";

const LIMIT = 50;
const UPDATED = { sortBy: "updatedAt", descending: true };
// The keys of what it listens to in state.online.listeners
const PUBLIC_LISTENERS = ["publicGames/recent", "publicGames/ongoing"];
const MY_LISTENER = "myGames/discord";

// Whether these games are what the list holds. Offline, it's empty unless it was
// read before, which says nothing of what the server has
export const hasArrived = (games, { fromCache } = {}) =>
  !fromCache || Object.keys(games).length > 0;

export default {
  name: "GameTable",
  mixins: [rowPicking],
  components: {
    GameListMessage,
    GameRules,
    GameSelectorOption,
    GameThumbnail,
    Result,
  },
  props: {
    // The ids of the ticked games
    selectedIds: Array,
    // Which games: "mine", "ongoing" or "recent"
    filter: String,
    // Say which list to show first (`default-filter`), once it's known
    pickDefault: Boolean,
    // A table with a column for each detail, instead of a card for each game
    tableView: Boolean,
  },
  data() {
    return {
      error: "",
      isListening: false,
      pickFilter: false,
      // Which lists have arrived since they were last listened to
      loaded: { mine: false, ongoing: false, recent: false },
      // Which lists' listeners have failed since then
      failed: { mine: false, ongoing: false, recent: false },
      // Rows are ordered by the "games" computed property
      pagination: {
        rowsPerPage: 0,
        sortBy: null,
      },
      uiOptions,
      columns: [
        {
          name: "thumbnail",
          field: (game) => ({
            tps: game.state.tps,
            hl: game.state.ply,
            plyIsDone: game.state.plyIsDone,
            config: game.config,
          }),
          align: "left",
        },
        {
          name: "role",
          label: this.$t("Role"),
          icon: "account",
          field: (game) => {
            const seat = this.seatOf(game);
            const ids = game.config.discordIds || [];
            return {
              label:
                seat && ids[0] && ids[0] === ids[1]
                  ? this.$t("Both Players")
                  : this.roleText(seat),
              icon: this.$store.getters["ui/onlineGameIcon"]({
                ...game,
                config: { ...game.config, player: seat },
              }),
            };
          },
          align: "center",
        },
        {
          name: "name",
          label: this.$t("Name"),
          icon: "file",
          align: "left",
        },
        {
          name: "players",
          label: this.$t("Players"),
          icon: "players",
          field: (game) => ({
            player1: game.tags.player1,
            player2: game.tags.player2,
          }),
          align: "left",
        },
        {
          name: "size",
          label: this.$t("Size"),
          icon: "size",
          iconClass: "flip-vertical",
          field: (game) => game.tags.size,
          format: (size) => size + "x" + size,
          align: "center",
        },
        {
          name: "rules",
          label: this.$t("Rules"),
          icon: "komi",
          field: (game) => ({
            komi: game.tags.komi || (game.config && game.config.komi),
            opening: game.tags.opening || (game.config && game.config.opening),
          }),
          align: "center",
        },
        {
          name: "uiOptions",
          label: this.$t("UI Options"),
          icon: "ui",
          field: "uiOptions",
          align: "center",
        },
        {
          name: "createdAt",
          label: this.$t("DateTime"),
          icon: "date_time",
          field: "createdAt",
          align: "center",
        },
        {
          name: "result",
          label: this.$t("Result"),
          icon: "result",
          field: (game) => game.tags.result,
          align: "center",
        },
      ],
    };
  },
  computed: {
    user() {
      return this.$store.state.online.user;
    },
    isKnown() {
      return this.$store.getters["online/isKnown"];
    },
    // Whose games Mine lists, once that's known
    myKey() {
      const { uid, discordId } = this.user || {};
      return this.isKnown ? `${uid || ""}:${discordId || ""}` : "";
    },
    // The games the user's Discord account plays in
    myGames() {
      const { discordId } = this.user || {};
      return discordId
        ? Object.values(this.$store.state.online.gamesMineDiscord).filter(
            (game) => (game.config.discordIds || []).includes(discordId)
          )
        : [];
    },
    games() {
      const hasEnded = (game) => !!(game.state && game.state.hasEnded);
      const time = (game, key) => (game[key] ? +new Date(game[key]) : 0);
      const { gamesOngoing, gamesRecent } = this.$store.state.online;
      let source;
      switch (this.filter) {
        case "mine":
          source = this.myGames;
          break;
        case "ongoing":
          source = Object.values(gamesOngoing);
          break;
        default:
          source = Object.values(gamesRecent);
      }
      let games = source.map((game) => ({
        ...game,
        value: game.config.id,
        isActive: this.isActive(game),
        uiOptions: uiOptions.filter((o) => game.config[o.key]),
      }));

      switch (this.filter) {
        case "mine":
          // Ongoing first, then newest first
          return sortBy(games, [
            (game) => (hasEnded(game) ? 1 : 0),
            (game) => -time(game, "updatedAt"),
          ]);
        case "ongoing":
          games = games.filter((game) => !hasEnded(game));
          break;
        case "recent":
          games = games.filter((game) => hasEnded(game));
          break;
      }
      return sortBy(games, (game) => -time(game, "updatedAt"));
    },
    // Whether the chosen list is still waited for
    loading() {
      return (
        this.isListening &&
        !this.loaded[this.filter] &&
        !this.failed[this.filter]
      );
    },
    // The ids of the games in the list, once it has arrived
    listedIDs() {
      return this.loaded[this.filter]
        ? this.games.map((game) => game.config.id)
        : null;
    },
    activeGameIDs() {
      return compact(this.$store.state.game.list.map((game) => game.config.id));
    },
    visibleColumns() {
      let columns = this.columns.map((col) => col.name);
      columns = without(columns, "name");
      if (this.filter === "ongoing") {
        columns = without(columns, "result");
      }
      return columns;
    },
  },
  methods: {
    // Listen to the lists while they're shown
    start() {
      if (this.isListening) {
        return;
      }
      this.isListening = true;
      this.pickFilter = this.pickDefault;
      this.loaded.ongoing = false;
      this.loaded.recent = false;
      this.failed.ongoing = false;
      this.failed.recent = false;
      this.listenPublic("recent", "gamesRecent", true);
      this.listenPublic("ongoing", "gamesOngoing", false);
      this.listenMine();
    },
    stop() {
      this.isListening = false;
      [...PUBLIC_LISTENERS, MY_LISTENER].forEach((path) => {
        this.$store.dispatch("online/UNLISTEN", path);
      });
    },
    listenPublic(name, stateKey, hasEnded) {
      return this.$store.dispatch("online/LISTEN_PUBLIC_GAMES", {
        listenerPath: `publicGames/${name}`,
        stateKey,
        where: ["state.hasEnded", "==", hasEnded],
        pagination: UPDATED,
        limit: LIMIT,
        next: (games, metadata) => {
          if (hasArrived(games, metadata)) {
            this.loaded[name] = true;
          }
        },
        error: (error) => {
          this.failed[name] = true;
          this.$store.dispatch("ui/NOTIFY_ERROR", error);
        },
      });
    },
    // Listen to my games, and pick the default filter from the first results
    async listenMine() {
      this.$store.dispatch("online/UNLISTEN", MY_LISTENER);
      this.loaded.mine = false;
      this.failed.mine = false;
      if (!this.isListening || !this.isKnown) {
        return;
      }
      // Only a Discord account has games of its own to wait for
      let loaded = !(this.user && this.user.discordId);
      const settle = () => {
        if (this.pickFilter && (this.myGames.length || loaded)) {
          this.pickFilter = false;
          // The first list shown: Mine if the user has any games
          this.$emit(
            "default-filter",
            this.myGames.length ? "mine" : "ongoing"
          );
        }
      };
      await this.$store.dispatch("online/LISTEN_MY_GAMES", {
        limit: LIMIT,
        next: (games, metadata) => {
          if (hasArrived(games, metadata)) {
            this.loaded.mine = true;
            loaded = true;
            settle();
          }
        },
        error: (error) => {
          this.failed.mine = true;
          loaded = true;
          settle();
          this.$store.dispatch("ui/NOTIFY_ERROR", error);
        },
      });
      settle();
    },
    playerIcon(player) {
      return this.$store.getters["ui/playerIcon"](player);
    },
    // The viewer's seat in a listed game. It's by their Discord account, which
    // the list's own data knows nothing of
    seatOf(game) {
      return seatFor(
        game.config,
        this.user,
        turnOf(game.state && game.state.tps)
      );
    },
    // A game as GameSelectorOption shows it
    cardOption(game) {
      const { player1, player2 } = game.tags;
      return {
        ...game,
        label: player1 || player2 ? "" : game.name,
        config: { ...game.config, player: this.seatOf(game), isOnline: true },
      };
    },
    roleText(player) {
      return player !== undefined
        ? this.$t(
            {
              1: "Player1",
              2: "Player2",
              0: "Spectator",
            }["" + player] || ""
          )
        : "";
    },
    // A game already open can't be ticked
    canPick(game) {
      return !game.isActive;
    },
    isSelected(game) {
      return (
        Boolean(this.selectedIds) && this.selectedIds.includes(game.config.id)
      );
    },
    isActive(game) {
      return this.activeGameIDs.includes(game.config.id);
    },
  },
  created() {
    this.start();
  },
  // (kept alive while the dialog is on its other tab)
  activated() {
    this.start();
  },
  deactivated() {
    this.stop();
  },
  beforeDestroy() {
    this.stop();
  },
  watch: {
    loading: {
      handler(loading) {
        this.$emit("update:loading", loading);
      },
      immediate: true,
    },
    myKey: "listenMine",
    listedIDs(ids) {
      if (ids) {
        this.$emit("listed", ids);
      }
    },
  },
};
</script>
