<template>
  <div>
    <!-- Common Openings -->
    <q-expansion-item
      v-if="dbMoves"
      v-model="dbMovesExpanded"
      header-class="bg-accent"
      expand-icon-class="fg-inherit"
    >
      <template v-slot:header>
        <q-item-section avatar>
          <q-btn
            @click.stop="selectOpenings"
            :color="isOpeningsSelected ? 'primary' : ''"
            :text-color="
              $store.state.ui.theme.accentDark ? 'textLight' : 'textDark'
            "
            style="margin-left: -4px"
            dense
            round
            glossy
          >
            <q-icon name="playtak" />
            <hint>{{ $t("Select Common Openings") }}</hint>
          </q-btn>
        </q-item-section>
        <q-item-section>
          <q-item-label>{{ $t("analysis.Database Moves") }}</q-item-label>
        </q-item-section>
        <q-item-section class="fg-inherit" side>
          <q-btn
            @click.stop="toggleDBSettings"
            @contextmenu.stop.prevent="
              $openSettings('analysis', 'openingDatabase')
            "
            icon="settings"
            :color="showDBSettings ? 'primary' : ''"
            dense
            round
            flat
          />
        </q-item-section>
      </template>

      <recess>
        <smooth-reflow height-only class="bg-panel-opaque">
          <template v-if="showDBSettings">
            <!-- Max Suggestions -->
            <q-input
              v-model.number="dbSettings.maxSuggestedMoves"
              :label="$t('analysis.maxSuggestedMoves')"
              type="number"
              min="1"
              max="20"
              step="1"
              item-aligned
              filled
              :dark="$store.state.ui.theme.panelDark"
            >
              <template v-slot:prepend>
                <q-icon name="moves" />
              </template>
            </q-input>

            <q-separator :dark="$store.state.ui.theme.panelDark" />
          </template>
        </smooth-reflow>
      </recess>

      <recess>
        <smooth-reflow class="relative-position">
          <!-- Messages with placeholders behind them -->
          <template
            v-if="
              dbError ||
              !databases ||
              !databases.length ||
              noMatchingDatabase ||
              isBeyondOpeningDB ||
              !dbMoves.length
            "
          >
            <AnalysisItemPlaceholder
              v-for="i in dbSettings.maxSuggestedMoves"
              :key="'placeholder-' + i"
              :show-continuation="false"
              static
            />
            <q-item
              v-if="dbError || !databases"
              class="opening-db-error text-grey-1 bg-negative absolute-center full-width"
              dark
            >
              <q-item-section avatar>
                <q-icon name="error" />
              </q-item-section>
              <q-item-section>{{ dbError }}</q-item-section>
              <q-item-section side>
                <q-btn
                  @click="retry"
                  :label="$t('Retry')"
                  :loading="loadingDBMoves"
                  text-color="grey-1"
                  flat
                  dense
                  no-caps
                />
              </q-item-section>
            </q-item>
            <q-item
              v-else-if="!databases.length"
              class="flex-center text-center absolute-center full-width"
              :class="textClass"
            >
              {{ $t("analysis.database.loading") }}
            </q-item>
            <q-item
              v-else-if="noMatchingDatabase"
              class="flex-center text-center absolute-center full-width"
              :class="textClass"
            >
              {{ $t("analysis.database.notFound") }}
            </q-item>
            <q-item
              v-else-if="isBeyondOpeningDB"
              class="flex-center text-center absolute-center full-width"
              :class="textClass"
            >
              {{ $t("analysis.database.beyondRange") }}
            </q-item>
            <q-item
              v-else
              class="flex-center text-center absolute-center full-width"
              :class="textClass"
            >
              {{ loadingDBMoves ? "" : $t("analysis.database.newPosition") }}
            </q-item>
          </template>
          <!-- Actual results with filler placeholders -->
          <template v-else>
            <AnalysisItem
              v-for="(move, i) in dbMoves.slice(
                0,
                dbSettings.maxSuggestedMoves
              )"
              :key="i"
              :ply="move.ply"
              :evaluation="move.evaluation"
              :wdl="move.wdl"
              :count="move.totalGames"
              count-label="analysis.n_games"
              show-wdl-bars
              :player1-number="$n(move.wins1, 'n0')"
              :middle-number="move.draws ? $n(move.draws, 'n0') : null"
              :player2-number="$n(move.wins2, 'n0')"
              :player-numbers-tooltip="winsTooltip(move)"
              :done-count="isMovePlayed(move) ? 1 : 0"
            />
            <AnalysisItemPlaceholder
              v-for="i in dbMovesFillerCount"
              :key="'filler-' + i"
              :show-continuation="false"
              static
            />
          </template>
          <q-inner-loading
            :showing="loadingDBMoves || loadingDBs"
            :dark="$store.state.ui.theme.panelDark"
            :color="textColor"
          />
        </smooth-reflow>
      </recess>
    </q-expansion-item>

    <q-separator :dark="$store.state.ui.theme.panelDark" />

    <!-- Top Games -->
    <q-expansion-item
      v-if="dbGames"
      v-model="dbGamesExpanded"
      header-class="bg-accent"
      expand-icon-class="fg-inherit"
    >
      <template v-slot:header>
        <q-item-section avatar>
          <q-icon name="top_games" />
        </q-item-section>
        <q-item-section>
          <q-item-label>
            {{ $t("analysis.Top Games from Position") }}
          </q-item-label>
        </q-item-section>
        <q-item-section class="fg-inherit" side>
          <q-btn
            @click.stop="toggleTopGamesSettings"
            @contextmenu.stop.prevent="
              $openSettings('analysis', 'openingDatabase')
            "
            icon="settings"
            :color="showTopGamesSettings ? 'primary' : ''"
            dense
            round
            flat
          />
        </q-item-section>
      </template>

      <recess>
        <smooth-reflow height-only class="bg-panel-opaque">
          <template v-if="showTopGamesSettings">
            <!-- Open in New Tab -->
            <q-item
              tag="label"
              :class="[
                $store.state.ui.theme.panelDark
                  ? 'text-textLight'
                  : 'text-textDark',
              ]"
              clickable
              v-ripple
            >
              <q-item-section avatar>
                <q-icon name="open_in_new" />
              </q-item-section>
              <q-item-section>
                <q-item-label>
                  {{ $t("analysis.openGamesInNewTab") }}
                </q-item-label>
              </q-item-section>
              <q-item-section side>
                <q-toggle
                  v-model="dbSettings.openGamesInNewTab"
                  :dark="$store.state.ui.theme.panelDark"
                />
              </q-item-section>
            </q-item>

            <!-- Max Top Games -->
            <q-input
              v-model.number="dbSettings.maxTopGames"
              :label="$t('analysis.maxTopGames')"
              type="number"
              min="1"
              max="10"
              step="1"
              item-aligned
              filled
              :dark="$store.state.ui.theme.panelDark"
            >
              <template v-slot:prepend>
                <q-icon name="top_games" />
              </template>
            </q-input>
            <q-separator :dark="$store.state.ui.theme.panelDark" />
          </template>
        </smooth-reflow>
      </recess>

      <recess>
        <smooth-reflow class="relative-position">
          <!-- Messages with placeholders behind them -->
          <template
            v-if="
              dbError ||
              !databases ||
              !databases.length ||
              noMatchingDatabase ||
              isBeyondOpeningDB ||
              !dbGames.length
            "
          >
            <DatabaseGamePlaceholder
              v-for="i in maxTopGames"
              :key="'placeholder-' + i"
              static
            />
            <q-item
              v-if="dbError || !databases"
              class="opening-db-error text-grey-1 bg-negative absolute-center full-width"
              dark
            >
              <q-item-section avatar>
                <q-icon name="error" />
              </q-item-section>
              <q-item-section>{{ dbError }}</q-item-section>
              <q-item-section side>
                <q-btn
                  @click="retry"
                  :label="$t('Retry')"
                  :loading="loadingDBMoves"
                  text-color="grey-1"
                  flat
                  dense
                  no-caps
                />
              </q-item-section>
            </q-item>
            <q-item
              v-else-if="!databases.length"
              class="flex-center text-center absolute-center full-width"
              :class="textClass"
            >
              {{ $t("analysis.database.loading") }}
            </q-item>
            <q-item
              v-else-if="noMatchingDatabase"
              class="flex-center text-center absolute-center full-width"
              :class="textClass"
            >
              {{ $t("analysis.database.notFound") }}
            </q-item>
            <q-item
              v-else-if="isBeyondOpeningDB"
              class="flex-center text-center absolute-center full-width"
              :class="textClass"
            >
              {{ $t("analysis.database.beyondRange") }}
            </q-item>
            <q-item
              v-else
              class="flex-center text-center absolute-center full-width"
              :class="textClass"
            >
              {{ loadingDBMoves ? "" : $t("analysis.database.newPosition") }}
            </q-item>
          </template>
          <!-- Actual results with filler placeholders -->
          <template v-else>
            <DatabaseGame
              v-for="(game, i) in dbGames.slice(0, maxTopGames)"
              :key="i"
              :playtak-id="game.playtakId"
              :player1="game.player1"
              :player2="game.player2"
              :rating1="game.rating1"
              :rating2="game.rating2"
              :result="game.result"
              :date="game.date"
              :komi="game.komi"
              :tournament="game.tournament"
              :dark="$store.state.ui.theme.panelDark"
              :next-move="game.nextMove"
            />
            <DatabaseGamePlaceholder
              v-for="i in dbGamesFillerCount"
              :key="'filler-' + i"
              static
            />
          </template>
          <q-inner-loading
            :showing="loadingDBMoves || loadingDBs"
            :dark="$store.state.ui.theme.panelDark"
            :color="textColor"
          />
        </smooth-reflow>
      </recess>
    </q-expansion-item>
  </div>
</template>

<script>
import AnalysisItem from "../analysis/AnalysisItem";
import AnalysisItemPlaceholder from "../analysis/AnalysisItemPlaceholder";
import DatabaseGame from "../analysis/DatabaseGame";
import DatabaseGamePlaceholder from "../analysis/DatabaseGamePlaceholder";
import Ply, { atoi, pliesEqual, annotateLine } from "../../Game/PTN/Ply";
import { deepFreeze, timestampToDate } from "../../utilities";
import renderWhileShown from "../../mixins/renderWhileShown";
import { isArray, omit } from "lodash";
import hashObject from "object-hash";

import { OPENING_DB_API } from "../../constants";
import { checkResponse, describeFetchError } from "../../utils/fetchError";
const openingsEndpoint = `${OPENING_DB_API}/opening`;
// Without `openings=all` the server lists the standard-opening databases only
const databasesEndpoint = `${OPENING_DB_API}/databases?openings=all`;

// More first moves than there are once those that mirror or turn into each
// other are counted as one, which the server does: 10 on an 8x8 board
const NO_EDGE_MOVES = 20;

// Whether a flat placed as `ptn` lies on an edge of the board
const isEdge = (ptn, size) => {
  const [x, y] = atoi(ptn);
  return x === 0 || y === 0 || x === size - 1 || y === size - 1;
};

export default {
  name: "OpeningExplorer",
  components: {
    AnalysisItem,
    AnalysisItemPlaceholder,
    DatabaseGame,
    DatabaseGamePlaceholder,
  },
  props: {
    recess: Boolean,
  },
  mixins: [renderWhileShown((vm) => vm.isPanelVisible)],
  data() {
    return {
      loadingDBMoves: false,
      showDBSettings: false,
      showTopGamesSettings: false,
      dbPositions: {},
      dbMoves: [],
      dbGames: [],
      /**
       * List of available databases that can be queried by their index
       * @type { {include_bot_games: bool, min_rating: number, size: number, opening?: string}[]? }
       */
      databases: [],
      // What went wrong reaching the database, shown in place of results
      dbError: null,
      dbSettings: { ...this.$store.state.analysis.dbSettings },
      dbSettingsHash: this.hashDBSettings(
        this.$store.state.analysis.dbSettings
      ),
      dbMovesExpanded: this.$store.state.ui.analysisSections.dbMoves,
      dbGamesExpanded: this.$store.state.ui.analysisSections.dbGames,
    };
  },
  computed: {
    isOffline() {
      return this.$store.state.ui.offline;
    },
    isOpeningsSelected() {
      return this.$store.state.analysis.analysisSource === "openings";
    },
    isPanelVisible() {
      return (
        this.$store.state.ui.showText &&
        this.$store.state.ui.textTab === "openings"
      );
    },
    isDBMovesVisible() {
      return (
        this.isPanelVisible && (this.dbMovesExpanded || this.dbGamesExpanded)
      );
    },
    shouldLoadData() {
      return this.isDBMovesVisible || this.isOpeningsSelected;
    },
    showAllBranches() {
      return this.$store.state.ui.showAllBranches;
    },
    loadingDBs() {
      return this.databases && !this.databases.length;
    },
    game() {
      return this.$store.state.game;
    },
    tps() {
      return this.$store.state.game.position.tps;
    },
    isGameEnd() {
      return (
        this.$store.state.game.position.isGameEnd &&
        !this.$store.state.game.position.isGameEndDefault
      );
    },
    dbPosition() {
      return this.dbPositions[this.tps] || null;
    },
    /**
     * The opening whose databases hold games like the current one. Each
     * opening the server knows has databases of its own, because its games
     * begin differently; every other opening starts like a standard game.
     */
    dbOpening() {
      if (this.game.config.openingDoubleBlackStack) {
        return "double black stack";
      }
      return this.game.config.openingNoEdge ? "no-edge swap" : "swap";
    },
    // Player 1's first move in a no-edge swap opening
    isNoEdgePlacement() {
      const { isFirstMove, turn } = this.game.position;
      return this.game.config.openingNoEdge && isFirstMove && turn === 1;
    },
    /**
     * Select the ID of the database to use for the current board size, opening and search filters
     * @returns The ID of the best matching DB, `null` if there isn't any.
     * board-size, opening and include-bot-games are hard filters, min-rating is soft.
     */
    databaseIdToQuery() {
      if (!this.databases || !this.databases.length) {
        return null;
      }

      const dbsOfOpening = (wanted) =>
        this.databases.filter(
          ({ size, opening }) =>
            size == this.game.config.size && (opening || "swap") === wanted
        );
      let dbsOfCorrectSize = dbsOfOpening(this.dbOpening);
      if (!dbsOfCorrectSize.length && this.dbOpening === "no-edge swap") {
        // After a first flat off the edge, the positions are a standard
        // game's: only the first moves differ (see isNoEdgePlacement)
        dbsOfCorrectSize = dbsOfOpening("swap");
      }
      const dbsMatchingBotFilter = dbsOfCorrectSize.filter(
        ({ include_bot_games }) =>
          include_bot_games || !this.dbSettings.includeBotGames
      );

      if (!dbsMatchingBotFilter.length) {
        return null;
      }
      const bestMatchingDb = dbsMatchingBotFilter.reduce(
        (a, b) => (a.min_rating < b.min_rating ? a : b),
        dbsMatchingBotFilter[0]
      );

      return this.databases.indexOf(bestMatchingDb);
    },
    noMatchingDatabase() {
      return this.databaseIdToQuery === null;
    },
    plyIndex() {
      return this.$store.state.game.position.plyIndex;
    },
    isBeyondOpeningDB() {
      const config = this.$store.state.game.config;
      const tpsOffset =
        (config.firstMoveNumber - 1) * 2 + (config.firstPlayer - 1);
      return tpsOffset + this.plyIndex >= 8;
    },
    textColor() {
      return this.$store.state.ui.theme.panelDark ? "textLight" : "textDark";
    },
    textClass() {
      return "text-" + this.textColor;
    },
    maxTopGames() {
      return this.dbSettings.maxTopGames || 4;
    },
    dbMovesFillerCount() {
      const shown = Math.min(
        this.dbMoves.length,
        this.dbSettings.maxSuggestedMoves
      );
      return Math.max(0, this.dbSettings.maxSuggestedMoves - shown);
    },
    visibleDBMoves() {
      return this.dbMoves.slice(0, this.dbSettings.maxSuggestedMoves);
    },
    dbGamesFillerCount() {
      const shown = Math.min(this.dbGames.length, this.maxTopGames);
      return Math.max(0, this.maxTopGames - shown);
    },
    nextPlayedPly() {
      const position = this.$store.state.game.position;
      const branchPlies = this.$store.state.game.ptn.branchPlies;
      if (
        position.plyIndex === 0 &&
        !position.plyIsDone &&
        branchPlies.length > 0
      ) {
        return branchPlies[0];
      }
      if (!position.ply) return null;
      const currentIndex = position.ply.index;
      return branchPlies.find((p) => p.index === currentIndex + 1) || null;
    },
  },
  methods: {
    selectOpenings() {
      this.$store.dispatch("analysis/SELECT_OPENINGS");
    },
    toggleDBSettings() {
      this.showDBSettings = !this.showDBSettings;
      // Expand panel with settings if the panel was collapsed
      if (this.showDBSettings) {
        this.dbMovesExpanded = true;
      }
    },
    toggleTopGamesSettings() {
      this.showTopGamesSettings = !this.showTopGamesSettings;
      // Expand panel with settings if the panel was collapsed
      if (this.showTopGamesSettings) {
        this.dbGamesExpanded = true;
      }
    },
    // The opening is part of the hash: positions are cached by TPS, and the
    // empty board is the same TPS in every opening. Read from the store
    // because data() calls this before the computed properties exist.
    hashDBSettings(settings) {
      const hashed = omit(settings, "maxSuggestedMoves");
      if (this.$store.state.game.config.openingDoubleBlackStack) {
        hashed.opening = "double black stack";
      } else if (this.$store.state.game.config.openingNoEdge) {
        hashed.opening = "no-edge swap";
      }
      return hashObject(hashed);
    },

    // Rebuild the store's openingPositions map from the component's local
    // dbPositions cache for the current dbSettingsHash. Called when filters
    // change so that eval bars for other positions in the PTN panel reflect
    // cached moves for the current filters (or nothing if uncached).
    rebuildOpeningPositionsFromCache() {
      const hash = this.dbSettingsHash;
      const max = Math.max(1, parseInt(this.dbSettings.maxSuggestedMoves) || 1);
      const positions = {};
      for (const tps in this.dbPositions) {
        const entry = this.dbPositions[tps] && this.dbPositions[tps][hash];
        if (entry && entry.dbMoves) {
          positions[tps] = entry.dbMoves.slice(0, max);
        }
      }
      this.$store.commit("analysis/REPLACE_OPENING_POSITIONS", positions);
    },

    winsTooltip(move) {
      const gameCount = move.totalGames;
      const percentageString = (count) => this.$n(count / gameCount, "percent");

      return `${this.$t("Player1")} – ${this.$n(move.wins1)} ${this.$tc(
        "analysis.wins",
        move.wins1
      )} – ${percentageString(move.wins1)}\n${this.$t("Player2")} – ${this.$n(
        move.wins2
      )} ${this.$tc("analysis.wins", move.wins2)} – ${percentageString(
        move.wins2
      )}\n${this.$n(move.draws)} ${this.$tc(
        "analysis.draws",
        move.draws
      )} – ${percentageString(move.draws)}`;
    },

    isMovePlayed(move) {
      // Compare the move to the next ply in the current line
      // Uses the computed nextPlayedPly for reactivity on branch changes
      return (
        this.nextPlayedPly !== null && pliesEqual(move.ply, this.nextPlayedPly)
      );
    },

    /** Queries `tps` position.
     * @returns Explored moves and their winning probability (`evaluation`).
     * The suggested move with the highest `visits` should be played, ignoring `evaluation`.
     */
    async init() {
      if (!this.isOffline) {
        // Load databases
        if (!this.databases.length) {
          try {
            const response = checkResponse(await fetch(databasesEndpoint));
            this.databases = await response.json();
            this.dbError = null;
          } catch (error) {
            this.databases = null;
            this.setDBError(error);
          }
        }
      }
    },

    async queryDBPosition() {
      // (nothing is looked up while analysis is unavailable)
      if (this.isOffline || this.$store.getters["game/hidesAnalysis"]) {
        this.loadingDBMoves = false;
        return;
      }
      if (this.isBeyondOpeningDB) {
        this.loadingDBMoves = false;
        this.$store.commit("analysis/SET_OPENING_STATS", {
          totalGames: 0,
          moveCount: 0,
          available: false,
        });
        return;
      }
      const databaseId = this.databaseIdToQuery;
      if (databaseId === null) {
        this.loadingDBMoves = false;
        this.$store.commit("analysis/SET_OPENING_STATS", {
          totalGames: 0,
          moveCount: 0,
          available: false,
        });
        return;
      }
      const currentMax = Math.max(
        1,
        parseInt(this.dbSettings.maxSuggestedMoves) || 1
      );
      const cached = this.dbPosition && this.dbPosition[this.dbSettingsHash];
      if (cached) {
        const cachedMax =
          cached.settings && cached.settings.max_suggested_moves;
        const cachedCount = (cached.dbMoves || []).length;
        // Skip refetch unless the cached request was capped below what we
        // now want AND the backend actually hit that cap (i.e. there may
        // be more moves available).
        if (
          cachedMax == null ||
          cachedMax >= currentMax ||
          cachedCount < cachedMax
        ) {
          this.loadingDBMoves = false;
          return;
        }
      }

      try {
        this.loadingDBMoves = true;
        this.$store.commit("analysis/SET_OPENING_STATS", {
          totalGames: 0,
          moveCount: 0,
          available: true,
          loading: true,
        });

        const player = this.game.position.turn;
        const color = this.game.position.color;
        const size = this.game.config.size;
        const tps = this.tps;
        const uriEncodedTps = encodeURIComponent(tps);

        // DB Settings
        const min_rating =
          this.dbSettings.minRating === null
            ? 0
            : parseInt(this.dbSettings.minRating);
        const komi =
          this.dbSettings.komi === null
            ? null
            : parseFloat(this.dbSettings.komi);
        // Standard games mostly open on an edge, so ask for enough moves to
        // have some left without those
        const withoutEdges = this.isNoEdgePlacement;
        const max_suggested_moves = withoutEdges
          ? Math.max(currentMax, NO_EDGE_MOVES)
          : currentMax;
        const settings = {
          include_bot_games: this.dbSettings.includeBotGames,
          tournament: this.dbSettings.tournament,
          white: this.dbSettings.player1 || null,
          black: this.dbSettings.player2 || null,
          min_date: this.dbSettings.minDate,
          max_date: this.dbSettings.maxDate,
          min_rating,
          komi,
          max_suggested_moves,
        };

        const response = await fetch(
          `${openingsEndpoint}/${databaseId}/${uriEncodedTps}`,
          {
            method: "POST",
            mode: "cors",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify(settings),
          }
        );
        checkResponse(response);
        const data = await response.json();
        if (withoutEdges) {
          data.moves = data.moves.filter(({ ptn }) => !isEdge(ptn, size));
          data.games = (data.games || []).filter(
            (game) => game.next_move && !isEdge(game.next_move, size)
          );
        }

        const dbMoves = deepFreeze(
          data.moves.map((move, id) => {
            let ply = new Ply(move.ptn, { id: null, player, color });
            annotateLine([ply], tps);
            let wins1 = move.white;
            let wins2 = move.black;
            let draws = move.draw;
            let totalGames = wins1 + wins2 + draws;
            let evaluation =
              totalGames > 0
                ? ((wins1 + draws * 0.5) / totalGames) * 200 - 100
                : null;
            const wdl =
              totalGames > 0
                ? { player1: wins1, draw: draws, player2: wins2 }
                : null;
            return {
              id,
              ply,
              evaluation,
              wdl,
              totalGames,
              wins1,
              wins2,
              draws,
            };
          })
        );

        const dbGames = deepFreeze(
          (data.games || []).map((game) => ({
            playtakId: game.playtak_id,
            player1: game.white.name,
            player2: game.black.name,
            rating1: game.white.rating,
            rating2: game.black.rating,
            result: game.result,
            date: timestampToDate(game.date),
            komi: game.komi,
            tournament: game.tournament,
            nextMove: game.next_move,
          }))
        );

        this.$set(this.dbPositions, tps, {
          ...(this.dbPositions[tps] || {}),
          [this.dbSettingsHash]: { dbMoves, dbGames, settings: data.settings },
        });
        this.dbError = null;
      } catch (error) {
        this.setDBError(error);
      } finally {
        this.loadingDBMoves = false;
      }
    },
    setDBError(error) {
      console.error("Opening database:", error);
      this.dbError = describeFetchError(
        this.$i18n,
        this.$t("analysis.database.source"),
        error
      );
    },
    // Try again: the database list if it never loaded, then the position
    async retry() {
      this.dbError = null;
      if (!this.databases) {
        this.databases = [];
      }
      await this.init();
      if (!this.dbError && this.shouldLoadData) {
        this.queryDBPosition();
      }
    },
  },

  async mounted() {
    await this.init();
    // wait for databases to load before querying the position
    if (this.shouldLoadData && !this.isOffline) {
      this.queryDBPosition();
    }
  },

  watch: {
    async isOffline(isOffline) {
      if (!isOffline && (this.isPanelVisible || this.isOpeningsSelected)) {
        if (!this.databases || !this.databases.length) {
          await this.init();
        }
        if (this.shouldLoadData) {
          this.queryDBPosition();
        }
      }
    },
    async isPanelVisible(isPanelVisible) {
      if (isPanelVisible) {
        if (!this.databases || !this.databases.length) {
          await this.init();
        }
        if (this.shouldLoadData && !this.isOffline) {
          this.queryDBPosition();
        }
      }
    },
    async shouldLoadData(shouldLoad) {
      if (shouldLoad && !this.isOffline) {
        if (!this.databases || !this.databases.length) {
          await this.init();
        }
        this.queryDBPosition();
      }
    },
    tps() {
      // Reset to cached data for new position, or clear if not cached yet
      const position = this.dbPosition;
      if (position && this.dbSettingsHash in position) {
        this.dbMoves = position[this.dbSettingsHash].dbMoves || [];
        this.dbGames = position[this.dbSettingsHash].dbGames || [];
        this.$store.commit("analysis/SET_OPENING_STATS", {
          ...this.$store.state.analysis.openingStats,
          dbMinRating: position[this.dbSettingsHash].settings.min_rating || 0,
        });
      } else {
        // Flag that a fetch is about to happen so the dbMoves watcher
        // doesn't prematurely clear the loading state
        const willFetch =
          this.shouldLoadData &&
          !this.isOffline &&
          !this.isBeyondOpeningDB &&
          this.databaseIdToQuery !== null;
        if (willFetch) {
          this.loadingDBMoves = true;
        }
        this.dbMoves = [];
        this.dbGames = [];
      }
      if (this.shouldLoadData && !this.isOffline) {
        this.queryDBPosition();
      }
    },
    dbPosition(position) {
      if (position && this.dbSettingsHash in position) {
        this.dbMoves = position[this.dbSettingsHash].dbMoves || [];
        this.dbGames = position[this.dbSettingsHash].dbGames || [];
        this.$store.commit("analysis/SET_OPENING_STATS", {
          ...this.$store.state.analysis.openingStats,
          dbMinRating: position[this.dbSettingsHash].settings.min_rating || 0,
        });
      }
    },
    dbSettingsHash(hash) {
      if (this.dbPosition && hash in this.dbPosition) {
        this.dbMoves = this.dbPosition[hash].dbMoves || [];
        this.dbGames = this.dbPosition[hash].dbGames || [];
        this.$store.commit("analysis/SET_OPENING_STATS", {
          ...this.$store.state.analysis.openingStats,
          dbMinRating: this.dbPosition[hash].settings.min_rating || 0,
        });
      }
      // Replace openingPositions so eval bars for other plies reflect the
      // new filter (cached results only, no fetch). Entries for positions
      // that haven't been loaded under the current filter are dropped.
      this.rebuildOpeningPositionsFromCache();
    },
    visibleDBMoves(moves) {
      // Keep the board overlay in sync with the visible move list, including
      // when maxSuggestedMoves changes without dbMoves itself changing.
      this.$store.commit("analysis/SET_OPENING_MOVES", {
        tps: this.tps,
        moves,
      });
    },
    dbMoves(moves) {
      // Don't clear loading state when moves are reset to empty during fetch
      if (moves.length === 0 && this.loadingDBMoves) {
        return;
      }
      const totalGames = moves.reduce((sum, m) => sum + m.totalGames, 0);
      const moveCount = moves.length;
      this.$store.commit("analysis/SET_OPENING_STATS", {
        totalGames,
        moveCount,
        available: !this.isBeyondOpeningDB && !this.noMatchingDatabase,
      });
    },
    isBeyondOpeningDB(beyond) {
      if (beyond) {
        this.$store.commit("analysis/SET_OPENING_STATS", {
          totalGames: 0,
          moveCount: 0,
          available: false,
        });
      }
    },
    noMatchingDatabase(noMatch) {
      if (noMatch) {
        this.$store.commit("analysis/SET_OPENING_STATS", {
          totalGames: 0,
          moveCount: 0,
          available: false,
        });
      }
    },
    dbMovesExpanded(value) {
      const sections = { ...this.$store.state.ui.analysisSections };
      if (sections.dbMoves !== value) {
        sections.dbMoves = value;
        this.$store.dispatch("ui/SET_UI", ["analysisSections", sections]);
      }
    },
    dbGamesExpanded(value) {
      const sections = { ...this.$store.state.ui.analysisSections };
      if (sections.dbGames !== value) {
        sections.dbGames = value;
        this.$store.dispatch("ui/SET_UI", ["analysisSections", sections]);
      }
    },
    "$store.state.ui.analysisSections.dbMoves"(value) {
      if (this.dbMovesExpanded !== value) {
        this.dbMovesExpanded = value;
      }
    },
    "$store.state.ui.analysisSections.dbGames"(value) {
      if (this.dbGamesExpanded !== value) {
        this.dbGamesExpanded = value;
      }
    },
    dbOpening() {
      this.dbSettingsHash = this.hashDBSettings(this.dbSettings);
      if (!this.isOffline) {
        this.queryDBPosition();
      }
    },
    dbSettings: {
      handler(settings) {
        this.$store.dispatch("analysis/SET", ["dbSettings", settings]);
        this.dbSettingsHash = this.hashDBSettings(settings);
        if (!this.isOffline) {
          this.queryDBPosition();
        }
      },
      deep: true,
    },
    "$store.state.analysis.dbSettings": {
      handler(value) {
        const changed = Object.keys(value).some(
          (key) =>
            JSON.stringify(value[key]) !== JSON.stringify(this.dbSettings[key])
        );
        if (changed) {
          this.dbSettings = { ...value };
        }
      },
      deep: true,
    },
  },
};
</script>
