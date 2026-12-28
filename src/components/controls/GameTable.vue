<template>
  <q-table
    ref="table"
    class="game-table"
    :class="{ fullscreen }"
    table-class="dim"
    :columns="columns"
    :data="games"
    :row-key="(row) => row.config.id"
    :visible-columns="visibleColumns"
    :fullscreen.sync="fullscreen"
    :pagination.sync="pagination"
    :selection="selectionMode || 'multiple'"
    :selected.sync="selected"
    :virtual-scroll="games.length > 50"
    :virtual-scroll-sticky-size-start="75"
    color="primary"
    no-route-fullscreen-exit
    :hide-bottom="!fullscreen"
    v-on="$listeners"
    v-bind="$attrs"
  >
    <template v-slot:top>
      <div class="column fit overflow-hidden relative-position">
        <q-toolbar class="q-px-none">
          <!-- Account -->
          <AccountBtn :login-text="$t('Guest')" stretch flat />

          <q-space />

          <!-- View Options -->
          <q-btn
            @click="fullscreen = !fullscreen"
            :icon="fullscreen ? 'list' : 'table'"
            stretch
            flat
          >
            <hint>{{ $t(fullscreen ? "List View" : "Table View") }}</hint>
          </q-btn>

          <template v-if="fullscreen">
            <slot name="fullscreen-header" />
          </template>
        </q-toolbar>

        <!-- Filter -->
        <q-btn-toggle
          v-if="$q.screen.width >= 440"
          class="highlight no-border-radius justify-center"
          v-model="filter"
          :options="filterOptions"
          :ripple="false"
          stack
        />
        <ListSelect
          v-else
          v-model="filter"
          :options="filterOptions"
          filled
          square
        />

        <q-linear-progress
          v-show="loading"
          class="table-progress"
          track-color="transparent"
          indeterminate
        />
      </div>
    </template>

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
        <template v-if="fullscreen">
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
                <q-icon
                  :name="col.value.isRandom ? 'random' : playerIcon(1)"
                  size="sm"
                  left
                >
                  <hint>{{
                    $t(col.value.isRandom ? "Random" : "Player1")
                  }}</hint>
                </q-icon>
                {{ col.value.player1 }}
              </div>
              <div v-if="col.value.player2">
                <q-icon
                  :name="col.value.isRandom ? 'random' : playerIcon(2)"
                  size="sm"
                  left
                >
                  <hint>{{
                    $t(col.value.isRandom ? "Random" : "Player2")
                  }}</hint>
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

            <template v-else-if="col.name === 'close'">
              <q-btn
                v-if="col.value"
                @click.stop="close(props.row)"
                icon="close"
                flat
                dense
              />
            </template>

            <template v-else>{{ col.value }}</template>
          </q-td>
        </template>
        <td v-else style="max-width: 100vw" :colspan="visibleColumns.length">
          <GameSelectorOption
            class="q-pa-none"
            :option="props.row"
            :show-close="canClose(props.row)"
            @close="close(props.row)"
          />
        </td>
      </q-tr>
    </template>

    <template v-slot:bottom v-if="fullscreen">
      <slot name="fullscreen-footer" />
    </template>
  </q-table>
</template>

<script>
import AccountBtn from "../general/AccountBtn.vue";
import GameRules from "./GameRules.vue";
import GameSelectorOption from "./GameSelectorOption.vue";
import GameThumbnail from "./GameThumbnail.vue";
import ListSelect from "./ListSelect.vue";
import Result from "../PTN/Result";

import { isMirrored } from "../../Game/online";
import { uiOptions } from "../../dialogs/GameInfo";
import { compact, sortBy, uniqBy, without } from "lodash";

const MAX_SELECTED = Infinity;
const FILTERS = ["mine", "ongoing", "recent"];
const LIMIT = 50;
const CREATED = { sortBy: "createdAt", descending: true };
const UPDATED = { sortBy: "updatedAt", descending: true };

export default {
  name: "GameTable",
  components: {
    AccountBtn,
    GameRules,
    GameSelectorOption,
    GameThumbnail,
    ListSelect,
    Result,
  },
  props: ["value", "selection-mode"],
  data() {
    return {
      error: "",
      loading: false,
      listeners: [],
      hasMyGames: false,
      pickFilter: false,
      myListeners: [],
      // Rows are ordered by the "games" computed property
      pagination: {
        rowsPerPage: 0,
        sortBy: null,
      },
      filterOptions: [
        {
          value: "mine",
          icon: "account",
          label: this.$t("Mine"),
        },
        {
          value: "ongoing",
          icon: "ongoing",
          label: this.$t("Ongoing"),
        },
        {
          value: "recent",
          icon: "recent",
          label: this.$t("Recent"),
        },
      ],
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
            let isRandom = game.config.playerSeat === "random";
            return {
              label: isRandom ? "?" : this.roleText(game.config.player),
              icon: this.playerIcon(
                isRandom ? "random" : game.config.player,
                game.config.isPrivate
              ),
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
            isRandom:
              game.config.isOnline &&
              game.config.isOpen &&
              game.config.playerSeat === "random",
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
        {
          name: "close",
          field: this.canClose,
          align: "center",
        },
      ],
    };
  },
  computed: {
    filter: {
      get() {
        const filter = this.$route.params.filter;
        return FILTERS.includes(filter) ? filter : this.defaultFilter;
      },
      set(filter) {
        this.$router.replace({
          params: {
            filter,
            fullscreen: this.fullscreen ? "fullscreen" : undefined,
          },
        });
      },
    },
    user() {
      return this.$store.state.online.user;
    },
    fullscreen: {
      get() {
        return !!this.$route.params.fullscreen;
      },
      set(value) {
        if (value) {
          if (!this.$route.params.fullscreen) {
            this.$router.replace({
              params: { filter: this.filter, fullscreen: "table" },
            });
          }
        } else {
          if (this.$route.params.fullscreen) {
            this.$router.replace({
              params: { filter: this.filter, fullscreen: undefined },
            });
          }
        }
      },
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
    // Every game the user is seated in or invited to, from both collections
    myGames() {
      const uid = this.user && this.user.uid;
      if (!uid) {
        return [];
      }
      const {
        gamesMinePublic,
        gamesMinePrivate,
        gamesInvitedPublic,
        gamesInvitedPrivate,
      } = this.$store.state.online;
      // A game being joined can be in both its seated and invited lists
      return uniqBy(
        [
          ...Object.values(gamesMinePublic),
          ...Object.values(gamesMinePrivate),
          ...Object.values(gamesInvitedPublic),
          ...Object.values(gamesInvitedPrivate),
        ].filter(
          (game) =>
            (game.config.players || []).includes(uid) ||
            game.config.reservedFor === uid
        ),
        (game) => game.config.id
      );
    },
    games() {
      const hasEnded = (game) => !!(game.state && game.state.hasEnded);
      const time = (game, key) => (game[key] ? +new Date(game[key]) : 0);
      const { gamesOpen, gamesOngoing, gamesRecent } = this.$store.state.online;
      let source;
      switch (this.filter) {
        case "mine":
          source = this.myGames;
          break;
        case "ongoing":
          // Both lists are limited, and a busy list of games being played
          // could leave out a game that waits for an opponent
          source = uniqBy(
            [...Object.values(gamesOpen), ...Object.values(gamesOngoing)],
            (game) => game.config.id
          );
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
          // Games waiting for an opponent first, newest first; then the
          // games being played, by their latest move
          return sortBy(
            games.filter((game) => !hasEnded(game)),
            [
              (game) => (game.config.isOpen ? 0 : 1),
              (game) =>
                -time(game, game.config.isOpen ? "createdAt" : "updatedAt"),
            ]
          );
        case "recent":
          games = games.filter((game) => hasEnded(game));
          break;
      }
      return sortBy(games, (game) => -time(game, "updatedAt"));
    },
    // The first list shown: Mine if the user has any games, otherwise Ongoing
    defaultFilter() {
      return this.hasMyGames ? "mine" : "ongoing";
    },
    activeGameIDs() {
      return compact(this.$store.state.game.list.map((game) => game.config.id));
    },
    visibleColumns() {
      let columns = this.columns.map((col) => col.name);
      if (this.filter !== "ongoing") {
        columns = without(columns, "close");
      }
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
      const loaded = new Set();
      let total = 4;
      const settle = () => {
        if (this.pickFilter && !this.$route.params.filter) {
          if (this.myGames.length || loaded.size >= total) {
            this.pickFilter = false;
            this.hasMyGames = this.myGames.length > 0;
            this.$router.replace({
              params: {
                filter: this.defaultFilter,
                fullscreen: this.fullscreen ? "fullscreen" : undefined,
              },
            });
          }
        }
      };
      this.myListeners = await this.$store.dispatch("online/LISTEN_MY_GAMES", {
        next: (query, queries) => {
          total = queries;
          loaded.add(query);
          settle();
        },
        error: (error) => {
          loaded.add("error" + loaded.size);
          settle();
          this.$store.dispatch("ui/NOTIFY_ERROR", error);
        },
      });
    },
    unlistenMine() {
      this.myListeners.forEach((listener) => {
        this.$store.dispatch("online/UNLISTEN", listener);
      });
      this.myListeners = [];
    },
    playerIcon(player, isPrivate) {
      return this.$store.getters["ui/playerIcon"](player, isPrivate);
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
    focusSearch() {
      if (this.$q.screen.lt.md) {
        this.fullscreen = true;
        this.$nextTick(this.$refs.search.focus);
      }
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
    canClose(game) {
      return (
        !isMirrored(game) &&
        game.config.isOpen &&
        !!this.user &&
        game.createdBy === this.user.uid
      );
    },
    close(game) {
      this.prompt({
        title: this.$t("Confirm"),
        message: this.$t("confirm.removeGame"),
        success: () => {
          this.$store.dispatch("online/REMOVE_GAME", game);
        },
      });
    },
  },
  async created() {
    this.loading = true;
    const hasFilter = FILTERS.includes(this.$route.params.filter);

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

      // Open
      await this.$store.dispatch("online/LISTEN_PUBLIC_GAMES", {
        listenerPath: "publicGames/open",
        stateKey: "gamesOpen",
        where: ["config.isOpen", "==", true],
        pagination: CREATED,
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
    this.pickFilter = !hasFilter;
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
    "user.uid"(uid) {
      if (!uid) {
        // Signed out: no games of mine
        this.hasMyGames = false;
        this.unlistenMine();
        if (this.$route.params.filter === "mine") {
          this.filter = "ongoing";
        }
        return;
      }
      this.listenMine();
    },
  },
};
</script>

<style lang="scss">
$header: 64px;

.game-table {
  thead {
    display: none;
  }
  &.fullscreen thead {
    display: table-header-group;
  }

  thead tr:first-child > th:first-child,
  tbody tr > td:first-child {
    display: none;
  }

  tr.active *,
  tr.selected * {
    color: var(--q-color-primary);
  }

  .q-table__top {
    padding: 0;
  }
  &:not(.fullscreen) .q-table__top {
    box-shadow: $shadow-2;
  }
  .q-table__middle {
    height: 100%;
  }

  .q-table__top,
  .q-table__bottom,
  thead tr:first-child th {
    background-color: var(--q-color-ui);
  }

  thead th:first-child {
    position: sticky;
    top: 0;
    z-index: 1;
  }
  .q-linear-progress.table-progress {
    position: absolute;
    height: 2px;
    bottom: 0;
  }
}
</style>
