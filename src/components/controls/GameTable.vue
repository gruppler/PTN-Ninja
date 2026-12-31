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
    :selection="selectionMode || 'multiple'"
    :selected.sync="selected"
    :virtual-scroll="games.length > 50"
    :virtual-scroll-sticky-size-start="tableView ? 48 : 0"
    color="primary"
    hide-bottom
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
        @click="select(props.row)"
        class="non-selectable"
        :class="{
          active: props.row.isActive,
        }"
        :no-hover="props.row.isActive"
        :key="props.row.id"
      >
        <td><!-- Hidden checkbox --></td>
        <template v-if="tableView">
          <q-td v-for="col in props.cols" :key="col.name" :props="props">
            <template v-if="col.name === 'thumbnail'">
              <GameThumbnail v-bind="col.value" class="rounded-borders" />
            </template>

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
          <GameSelectorOption class="q-pa-none" :option="props.row" />
        </td>
      </q-tr>
    </template>
  </q-table>
</template>

<script>
import GameRules from "./GameRules.vue";
import GameSelectorOption from "./GameSelectorOption.vue";
import GameThumbnail from "./GameThumbnail.vue";
import Result from "../PTN/Result";

import { seatFor, turnOf } from "../../Game/online";
import { uiOptions } from "../../dialogs/GameInfo";
import { compact, sortBy, without } from "lodash";

const MAX_SELECTED = Infinity;
const LIMIT = 50;
const UPDATED = { sortBy: "updatedAt", descending: true };

export default {
  name: "GameTable",
  components: {
    GameRules,
    GameSelectorOption,
    GameThumbnail,
    Result,
  },
  props: {
    value: Array,
    selectionMode: String,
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
      loading: false,
      listeners: [],
      pickFilter: false,
      myListeners: [],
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
    maxSelected() {
      return this.selectionMode === "single" ? 1 : MAX_SELECTED;
    },
    selected: {
      get() {
        return this.value;
      },
      set(value) {
        this.$emit("input", value);
      },
    },
    // Whose games Mine lists
    myKey() {
      const { uid, discordId } = this.user || {};
      return uid ? `${uid}:${discordId || ""}` : "";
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
    // Listen to my games, and pick the default filter from the first results
    async listenMine() {
      this.unlistenMine();
      if (!this.user) {
        return;
      }
      // Only a Discord account has games of its own to wait for
      let loaded = !this.user.discordId;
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
      this.myListeners = await this.$store.dispatch("online/LISTEN_MY_GAMES", {
        limit: LIMIT,
        next: (query) => {
          loaded = loaded || query === "discord";
          settle();
        },
        error: (error) => {
          loaded = true;
          settle();
          this.$store.dispatch("ui/NOTIFY_ERROR", error);
        },
      });
      settle();
    },
    unlistenMine() {
      this.myListeners.forEach((listener) => {
        this.$store.dispatch("online/UNLISTEN", listener);
      });
      this.myListeners = [];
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
    select(game) {
      if (game.isActive) {
        return;
      }

      const index = this.selected.findIndex(
        (g) => g.config.id === game.config.id
      );
      if (index >= 0) {
        this.selected.splice(index, 1);
      } else {
        this.selected.unshift(game);
        if (this.selected.length > this.maxSelected) {
          this.selected.splice(this.maxSelected);
        }
      }
    },
    isActive(game) {
      return this.activeGameIDs.includes(game.config.id);
    },
  },
  async created() {
    this.loading = true;
    const pickFilter = this.pickDefault;

    const next = () => {
      this.loading = false;
    };
    const error = (error) => {
      this.$store.dispatch("ui/NOTIFY_ERROR", error);
    };

    this.listeners.push(
      // Recent
      await this.$store.dispatch("online/LISTEN_PUBLIC_GAMES", {
        listenerPath: "publicGames/recent",
        stateKey: "gamesRecent",
        where: ["state.hasEnded", "==", true],
        pagination: UPDATED,
        limit: LIMIT,
        next,
        error,
      }),

      // Ongoing
      await this.$store.dispatch("online/LISTEN_PUBLIC_GAMES", {
        listenerPath: "publicGames/ongoing",
        stateKey: "gamesOngoing",
        where: ["state.hasEnded", "==", false],
        pagination: UPDATED,
        limit: LIMIT,
        next,
        error,
      })
    );
    this.pickFilter = pickFilter;
    await this.listenMine();
  },
  beforeDestroy() {
    // Unlisten
    this.listeners.forEach((listener) => {
      this.$store.dispatch("online/UNLISTEN", listener);
    });
    this.unlistenMine();
  },
  watch: {
    loading: {
      handler(loading) {
        this.$emit("update:loading", loading);
      },
      immediate: true,
    },
    myKey(key) {
      if (!key) {
        // Signed out: no games of mine
        this.unlistenMine();
        if (this.filter === "mine") {
          this.$emit("update:filter", "ongoing");
        }
        return;
      }
      this.listenMine();
    },
  },
};
</script>

<style lang="scss">
.game-table {
  // The hidden checkbox
  thead tr:first-child > th:first-child,
  tbody tr > td:first-child {
    display: none;
  }
}
</style>
