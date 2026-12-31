<template>
  <div class="playtak-games game-list-body column no-wrap">
    <div class="game-list-header">
      <div class="row items-center no-wrap bg-accent">
        <q-input
          ref="input"
          class="col q-pa-sm"
          v-model="gameID"
          @keyup.enter.capture.prevent="submit"
          :label="$t('PlayTak Game ID')"
          :rules="[!gameID?.length || validateGameID]"
          :autofocus="!$q.platform.is.mobile"
          hide-bottom-space
          clearable
          filled
          dense
          :dark="$store.state.ui.theme.accentDark"
        >
          <template v-slot:append>
            <q-icon
              @click="clipboard"
              name="clipboard"
              class="q-field__focusable-action"
              right
            />
          </template>
        </q-input>

        <q-btn
          class="playtak-id-open q-mr-xs"
          @click="submit"
          :label="$t('Open')"
          :disable="!typedIDs.length"
          :flat="!typedIDs.length"
          color="primary"
          no-caps
        />

        <q-btn
          icon="open_in_new"
          class="q-mr-sm"
          @click="openPlayTakGamesPage"
          dense
          flat
        >
          <hint>{{ $tc("PlayTak Game", 2) }}</hint>
        </q-btn>
      </div>

      <q-card-section v-if="isRecent" class="q-pa-sm">
        <div class="row items-center no-wrap q-col-gutter-sm">
          <div class="col">
            <q-input
              v-model="pastPlayerFilter"
              debounce="300"
              :label="$t('Player Name')"
              clearable
              hide-bottom-space
              filled
              dense
            >
              <template v-slot:prepend>
                <q-icon name="search" />
              </template>
            </q-input>
          </div>

          <div class="col playtak-type-filter">
            <q-select
              v-model="pastGameTypeFilter"
              :label="$t('Type')"
              :options="pastGameTypeOptions"
              behavior="menu"
              transition-show="none"
              transition-hide="none"
              emit-value
              map-options
              clearable
              hide-bottom-space
              filled
              dense
            />
          </div>
        </div>
      </q-card-section>
    </div>

    <PlayTakGameTable
      :games="games"
      :selected-ids="selectedIds"
      :selecting="selecting"
      :table-view="tableView"
      :show-date="isRecent"
      :show-result="isRecent"
      :show-load-more-placeholder="isRecent && pastGamesHasMore"
      :error="listError"
      :is-empty="loaded[filter] && !listLoading"
      @open="open([normalizeGameID($event.id)])"
      @select="$emit('select', normalizeGameID($event.id))"
      @update:selecting="$emit('update:selecting', $event)"
      @reach-end="handleTableReachEnd"
    />

    <div v-if="listError && games.length" class="text-negative q-px-md q-py-sm">
      {{ listError }}
    </div>
  </div>
</template>

<script>
import PlayTakGameTable from "./PlayTakGameTable.vue";
import { PLAYTAK_GAMES_URL } from "../../store/game/playtak";

/**
 * PlayTak's games: its game ID field, the filters of its finished games, and
 * the list, kept up to date while it's on screen.
 *
 * `open` gives the games to open: each its `id`, with what the list says of
 * it if it's listed. While selecting, `select` gives the id of a row ticked or
 * unticked. `listed` gives the ids in the list whenever it changes.
 */
export default {
  name: "PlayTakGames",
  components: {
    PlayTakGameTable,
  },
  props: {
    // Which games: "ongoing" or "recent"
    filter: String,
    // A table with a column for each detail, instead of a card for each game
    tableView: Boolean,
    // .sync: a click ticks a row instead of opening it
    selecting: Boolean,
    // The ids of the ticked games
    selectedIds: Array,
  },
  data() {
    return {
      isShown: false,
      listLoading: false,
      listError: "",
      // Which lists have arrived, for their current filters
      loaded: { ongoing: false, recent: false },
      gameID: "",
      ongoingGames: [],
      pastGames: [],
      pastGamesPage: 0,
      pastGamesHasMore: true,
      autoRefreshTimer: null,
      pendingReload: false,
    };
  },
  computed: {
    isRecent() {
      return this.filter === "recent";
    },
    games() {
      return this.isRecent ? this.pastGames : this.ongoingGames;
    },
    pastPlayerFilter: {
      get() {
        return String(this.$store.state.ui.playtakPlayerFilter || "");
      },
      set(value) {
        this.$store.dispatch("ui/SET_UI", ["playtakPlayerFilter", value || ""]);
      },
    },
    pastGameTypeFilter: {
      get() {
        return String(this.$store.state.ui.playtakGameTypeFilter || "");
      },
      set(value) {
        this.$store.dispatch("ui/SET_UI", [
          "playtakGameTypeFilter",
          String(value || "").trim(),
        ]);
      },
    },
    pastPlayerFilterQuery() {
      return String(this.pastPlayerFilter || "").trim();
    },
    pastGameTypeFilterQuery() {
      const value = String(this.pastGameTypeFilter || "").trim();
      if (value === "Tournament") {
        return "Tournament";
      }
      if (value === "Unrated") {
        return "Unrated";
      }
      if (value === "Normal") {
        return "Normal";
      }

      return "";
    },
    pastGameTypeFilterCode() {
      if (this.pastGameTypeFilterQuery === "Tournament") {
        return "T";
      }
      if (this.pastGameTypeFilterQuery === "Unrated") {
        return "U";
      }
      if (this.pastGameTypeFilterQuery === "Normal") {
        return "N";
      }
      return "";
    },
    pastFiltersQueryKey() {
      return `${this.pastPlayerFilterQuery}|${this.pastGameTypeFilterQuery}`;
    },
    pastGameTypeOptions() {
      return [
        { label: this.$t("Normal"), value: "Normal" },
        { label: this.$t("Unrated"), value: "Unrated" },
        { label: this.$t("Tournament"), value: "Tournament" },
      ];
    },
    typedIDs() {
      return this.parseGameIDs(this.gameID);
    },
  },
  watch: {
    games(games) {
      this.$emit(
        "listed",
        games.map((game) => this.normalizeGameID(game.id))
      );
    },
    listLoading: {
      handler(loading) {
        this.$emit("update:loading", loading);
      },
      immediate: true,
    },
    isRecent() {
      if (this.isShown) {
        this.showList();
      }
    },
    pastFiltersQueryKey(value, previousValue) {
      if (value === previousValue) {
        return;
      }

      this.pastGames = [];
      this.pastGamesPage = 0;
      this.pastGamesHasMore = true;
      this.loaded.recent = false;

      if (!this.isRecent) {
        return;
      }

      if (this.listLoading) {
        this.pendingReload = true;
        return;
      }

      this.fetchPastGames();
    },
  },
  created() {
    // Pasting an ID anywhere outside a field leads here
    this.unsubscribePaste = this.$store.subscribeAction({
      after: ({ type }) => {
        if (type === "game/IMPORT_FROM_CLIPBOARD") {
          this.pasteGameIDs({ replace: true });
        }
      },
    });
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
    this.unsubscribePaste();
    this.stop();
  },
  methods: {
    // Keep the list up to date while it's shown
    start() {
      if (this.isShown) {
        return;
      }
      this.isShown = true;
      this.showList();
      this.pasteGameIDs();
    },
    stop() {
      this.isShown = false;
      this.stopAutoRefresh();
      this.$store.dispatch("game/STOP_PLAYTAK_ONGOING_GAMES");
    },
    showList() {
      if (this.isRecent) {
        this.$store.dispatch("game/STOP_PLAYTAK_ONGOING_GAMES");
      }
      if (this.listLoading) {
        this.pendingReload = true;
      } else {
        this.fetchList();
      }
      this.startAutoRefresh();
    },
    fetchList() {
      return this.isRecent ? this.fetchPastGames() : this.fetchOngoingGames();
    },
    // What was asked for while another list was loading
    reloadIfPending() {
      if (this.pendingReload && !this.listLoading && this.isShown) {
        this.pendingReload = false;
        this.fetchList();
      }
    },
    validateGameID(value) {
      return /^\d+(?:[\s,;]+\d+)*$/.test((value || "").trim());
    },
    parseGameIDs(value) {
      const text = String(value || "").trim();
      if (!text) {
        return [];
      }

      return text
        .split(/[\s,;]+/)
        .map((token) => this.normalizeGameID(token))
        .filter((id) => !!id)
        .filter((id, index, array) => array.indexOf(id) === index);
    },
    formatGameIDs(ids) {
      return (Array.isArray(ids) ? ids : []).join(", ");
    },
    firstFiniteNumber(...values) {
      for (const value of values) {
        if (value === null || value === undefined || value === "") {
          continue;
        }
        const numberValue = Number(value);
        if (Number.isFinite(numberValue)) {
          return numberValue;
        }
      }
      return 0;
    },
    toBooleanFlag(value) {
      if (typeof value === "boolean") {
        return value;
      }
      if (typeof value === "number") {
        return value !== 0;
      }
      const text = String(value || "")
        .trim()
        .toLowerCase();
      return text === "1" || text === "true" || text === "yes";
    },
    resolvePastGameType(game) {
      const code = String(
        game.type || game.game_type || game.gametype || game.gameType || ""
      )
        .trim()
        .toUpperCase();
      if (code === "T" || code === "U" || code === "N") {
        return code;
      }

      if (
        this.toBooleanFlag(
          game.tournament || game.is_tournament || game.tournament_game
        )
      ) {
        return "T";
      }

      const unrated =
        this.toBooleanFlag(game.unrated || game.is_unrated) ||
        (game.rated !== undefined && !this.toBooleanFlag(game.rated));
      return unrated ? "U" : "N";
    },
    normalizeResultText(value) {
      const text = String(value || "")
        .replace(/½/g, "1/2")
        .trim();
      if (!text) {
        return "";
      }

      return /^([01RF]|1\/2)\s*-\s*([01RF]|1\/2)$/.test(text)
        ? text.replace(/\s/g, "")
        : "";
    },
    resolvePastGameResult(game) {
      const direct = [
        game.result,
        game.result_text,
        game.resultText,
        game.game_result,
        game.ptn_result,
        game.ptnResult,
      ]
        .map((value) => this.normalizeResultText(value))
        .find((value) => !!value);
      if (direct) {
        return direct;
      }

      const winner = Number(game.winner || game.winner_id || game.winnerId);
      if (winner === 1) {
        return "1-0";
      }
      if (winner === 2) {
        return "0-1";
      }
      if (
        this.toBooleanFlag(game.draw || game.is_draw || game.tied) ||
        String(game.winner || "").toLowerCase() === "draw"
      ) {
        return "1/2-1/2";
      }

      return "";
    },
    isPastGameOngoing(game, resolvedResult = "") {
      if (resolvedResult === "0-0") {
        return true;
      }

      const flags = [
        game.ongoing,
        game.is_ongoing,
        game.isOngoing,
        game.game_ongoing,
        game.gameOngoing,
      ];
      if (flags.some((value) => this.toBooleanFlag(value))) {
        return true;
      }

      const hasEndedFlags = [game.has_ended, game.hasEnded, game.ended];
      if (
        hasEndedFlags.some((value) =>
          value !== undefined ? !this.toBooleanFlag(value) : false
        )
      ) {
        return true;
      }

      return false;
    },
    normalizePastGames(items) {
      return (Array.isArray(items) ? items : [])
        .map((game) => {
          const result = this.resolvePastGameResult(game);
          if (this.isPastGameOngoing(game, result)) {
            return null;
          }

          return {
            id: Number(game.id) || 0,
            player1: game.player_white,
            player2: game.player_black,
            size: Number(game.size) || 0,
            time: Number(game.timertime) || 0,
            increment: Number(game.timerinc) || 0,
            komiHalf: Number(game.komi) || 0,
            rating1: this.firstFiniteNumber(
              game.rating1,
              game.player1rating,
              game.player_white_rating,
              game.rating_white,
              game.white_rating,
              game.white && game.white.rating
            ),
            rating2: this.firstFiniteNumber(
              game.rating2,
              game.player2rating,
              game.player_black_rating,
              game.rating_black,
              game.black_rating,
              game.black && game.black.rating
            ),
            extraMove: this.firstFiniteNumber(
              game.timeraddmove,
              game.timer_add_move,
              game.extra_move,
              game.extraMove,
              game.extraat
            ),
            extraTime: this.firstFiniteNumber(
              game.timeradd,
              game.timer_add,
              game.extra_time,
              game.extraTime,
              game.extratime
            ),
            tournament: this.toBooleanFlag(
              game.tournament || game.is_tournament || game.tournament_game
            ),
            unrated:
              this.toBooleanFlag(game.unrated || game.is_unrated) ||
              (game.rated !== undefined && !this.toBooleanFlag(game.rated)),
            type: this.resolvePastGameType(game),
            // The history API exposes these as JSON, but its PTN rendering
            // drops the increment scaling from the Clock tag, so the row is
            // the only place a loaded past game can learn about it.
            scaleIncrement: this.toBooleanFlag(
              game.increment_scales !== undefined
                ? game.increment_scales
                : game.incrementScales
            ),
            opening: String(game.opening || ""),
            result,
            date: game.date || null,
          };
        })
        .filter((game) => !!game);
    },
    normalizeGameID(value) {
      const text = String(value || "").trim();
      if (!/^\d+$/.test(text)) {
        return "";
      }
      return String(Number(text));
    },
    // Open these games, with what the list says of those in it
    open(ids) {
      const meta = this.buildMetaForIDs(ids);
      this.$emit(
        "open",
        ids.map((id) => ({ id, ...meta[id] }))
      );
    },
    // Open the IDs in the field: the listed ones first, in the list's order
    submit() {
      if (!this.typedIDs.length) {
        return;
      }
      const typed = new Set(this.typedIDs);
      const listed = this.games
        .map((game) => this.normalizeGameID(game && game.id))
        .filter((id) => typed.has(id));
      const others = this.typedIDs.filter((id) => !listed.includes(id));
      this.open([...listed, ...others]);
    },
    openPlayTakGamesPage() {
      window.open(PLAYTAK_GAMES_URL, "_blank", "noopener");
    },
    handleTableReachEnd() {
      if (!this.isRecent || this.listLoading || !this.pastGamesHasMore) {
        return;
      }

      this.fetchPastGames({ append: true });
    },
    stopAutoRefresh() {
      if (this.autoRefreshTimer) {
        clearTimeout(this.autoRefreshTimer);
        this.autoRefreshTimer = null;
      }
    },
    scheduleAutoRefresh(delayMs) {
      this.stopAutoRefresh();
      this.autoRefreshTimer = setTimeout(() => {
        this.refreshCurrentTabInBackground();
      }, delayMs);
    },
    startAutoRefresh() {
      this.scheduleAutoRefresh(this.isRecent ? 15000 : 6000);
    },
    async refreshCurrentTabInBackground() {
      if (!this.listLoading) {
        if (!this.isRecent) {
          await this.fetchOngoingGames({ silent: true });
        } else if (this.pastGamesPage <= 1) {
          await this.fetchPastGames({ silent: true });
        }
      }

      // (unless it was hidden meanwhile)
      if (this.isShown) {
        this.startAutoRefresh();
      }
    },
    async fetchOngoingGames({ silent = false } = {}) {
      if (!silent) {
        this.listLoading = true;
      }
      this.listError = "";
      try {
        const games = await this.$store.dispatch(
          "game/FETCH_PLAYTAK_ONGOING_GAMES"
        );
        this.ongoingGames = Array.isArray(games) ? games : [];
        this.loaded.ongoing = true;
      } catch (error) {
        this.loaded.ongoing = false;
        this.listError = String(error && error.message ? error.message : error);
      } finally {
        if (!silent) {
          this.listLoading = false;
        }

        this.reloadIfPending();
      }
    },
    async fetchPastGames({ silent = false, append = false } = {}) {
      if (append && (!this.pastGamesHasMore || this.listLoading)) {
        return;
      }

      if (!silent) {
        this.listLoading = true;
      }
      this.listError = "";

      const filters = this.pastFiltersQueryKey;
      const limit = 20;
      const nextPage = append ? this.pastGamesPage + 1 : 0;

      try {
        const data = await this.$store.dispatch(
          "game/FETCH_PLAYTAK_PAST_GAMES",
          {
            page: nextPage,
            limit,
            player: this.pastPlayerFilterQuery,
            gameType: this.pastGameTypeFilterQuery,
          }
        );
        let rawItems = [];
        if (Array.isArray(data)) {
          rawItems = data;
        } else if (Array.isArray(data && data.items)) {
          rawItems = data.items;
        } else if (Array.isArray(data && data.games)) {
          rawItems = data.games;
        }
        const normalizedItems = this.normalizePastGames(rawItems).sort(
          (a, b) => b.id - a.id
        );
        // A refresh asked for before the filters changed is of no use
        if (silent && filters !== this.pastFiltersQueryKey) {
          return;
        }
        const rawCount = rawItems.length;
        const items = this.pastGameTypeFilterQuery
          ? normalizedItems.filter(
              (game) =>
                String(game.type || "").toUpperCase() ===
                this.pastGameTypeFilterCode
            )
          : normalizedItems;

        this.loaded.recent = true;
        // A refresh of the first page adds to what's loaded, keeping what has
        // moved past that page
        if (append || silent) {
          const fetched = new Set(items.map((game) => game.id));
          this.pastGames = [
            ...items,
            ...this.pastGames.filter((game) => !fetched.has(game.id)),
          ].sort((a, b) => b.id - a.id);
        } else {
          this.pastGames = items;
        }

        // (a refresh leaves it at the last page loaded)
        if (silent && this.pastGamesPage > 0) {
          return;
        }
        if (!append) {
          this.pastGamesPage = rawCount > 0 ? 0 : -1;
        } else if (rawCount > 0) {
          this.pastGamesPage = nextPage;
        }
        this.pastGamesHasMore = rawCount >= limit;
      } catch (error) {
        this.loaded.recent = false;
        this.listError = String(error && error.message ? error.message : error);
      } finally {
        if (!silent) {
          this.listLoading = false;
        }

        this.reloadIfPending();
      }
    },
    async clipboard() {
      try {
        this.gameID = await this.$store.dispatch("ui/PASTE");
        this.gameID = this.formatGameIDs(this.parseGameIDs(this.gameID));
      } catch (error) {
        console.error(error);
      }
    },
    buildMetaForIDs(ids) {
      // Capture the fields shown in the ongoing/past table (players, size,
      // komi, flats, caps, ratings, and time-control) so ADD_PLAYTAK_GAMES
      // can build a placeholder Game for ongoing IDs that the history API
      // can't return (they're still ongoing) and encode the Clock tag. Only
      // entries for the IDs asked for are returned.
      const meta = {};
      if (!Array.isArray(ids) || !ids.length) {
        return meta;
      }
      const idSet = new Set(ids.map((id) => String(id)));
      const sources = [this.ongoingGames, this.pastGames];
      for (const list of sources) {
        if (!Array.isArray(list)) continue;
        for (const game of list) {
          if (!game) continue;
          const id = String(this.normalizeGameID(game.id));
          if (!id || !idSet.has(id) || meta[id]) continue;
          meta[id] = {
            player1: String(game.player1 || ""),
            player2: String(game.player2 || ""),
            size: Number(game.size) || 0,
            komiHalf: Number(game.komiHalf) || 0,
            flats: Number(game.flats) || 0,
            caps: Number(game.caps) || 0,
            rating1: Number(game.rating1) || 0,
            rating2: Number(game.rating2) || 0,
            time: Number(game.time) || 0,
            increment: Number(game.increment) || 0,
            extraMove: Number(game.extraMove) || 0,
            extraTime: Number(game.extraTime) || 0,
            // Protocol 4. The opening decides how the first ply is written,
            // so it has to reach the placeholder before any move is applied,
            // and the increment scaling is only knowable from the list — the
            // history API's Clock tag renders it as a plain "+1".
            scaleIncrement: Boolean(game.scaleIncrement),
            opening: String(game.opening || ""),
          };
        }
      }
      return meta;
    },
    // Take game IDs from the clipboard, if that's what it holds: over what's in
    // the field only when they were pasted on purpose
    async pasteGameIDs({ replace = false } = {}) {
      try {
        const text = await this.$store.dispatch("ui/PASTE");
        if (this.validateGameID(text) && (replace || !this.gameID)) {
          this.gameID = this.formatGameIDs(this.parseGameIDs(text));
          // So that Enter opens them. The field itself is focused: q-input's
          // own focus() waits for as long as Quasar thinks a dialog or tooltip
          // is opening, which can be for good once the + button's hint has
          // been cut short
          if (this.$refs.input && !this.$q.platform.is.mobile) {
            this.$refs.input.$refs.input.focus({ preventScroll: true });
          }
        }
      } catch (error) {
        console.error(error);
      }
    },
  },
};
</script>

<style lang="scss">
.playtak-type-filter {
  min-width: 10rem;
}
</style>
