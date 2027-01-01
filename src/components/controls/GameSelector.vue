<template>
  <div class="game-selector no-wrap">
    <q-select
      ref="select"
      v-if="games.length"
      class="text-subtitle1 no-wrap"
      :value="0"
      :options="showSearch ? filteredGames : games"
      :use-input="showSearch"
      :input-debounce="150"
      @blur="showSearch = false"
      @filter="search"
      @input="select"
      @keydown.esc="$refs.select.blur"
      @keydown.delete="showSearch ? null : close($refs.select.optionIndex)"
      :hide-dropdown-icon="$q.screen.lt.sm"
      behavior="menu"
      popup-content-class="game-selector-options"
      transition-show="none"
      transition-hide="none"
      :virtual-scroll-item-size="60"
      emit-value
      filled
      dense
    >
      <template v-slot:selected>
        <span>{{ showSearch ? "" : name }}</span>
      </template>

      <template v-slot:prepend>
        <q-btn
          :label="games.length"
          @click.stop.prevent
          class="text-subtitle2 q-pa-sm"
          dense
          flat
        >
          <hint>{{ $t("Manage Games") }}</hint>
          <q-menu
            transition-show="none"
            transition-hide="none"
            auto-close
            square
          >
            <q-list>
              <q-item
                clickable
                @click="$router.push({ name: 'close' })"
                :disable="games.length < 2"
              >
                <q-item-section side>
                  <q-icon name="close_multiple" />
                </q-item-section>
                <q-item-section>{{ $t("Close") }}...</q-item-section>
              </q-item>
              <q-item clickable @click="$router.push({ name: 'download' })">
                <q-item-section side>
                  <q-icon name="download" />
                </q-item-section>
                <q-item-section>{{ $t("Download") }}...</q-item-section>
              </q-item>
            </q-list>
          </q-menu>
        </q-btn>

        <q-separator vertical class="q-mr-sm" />

        <q-btn
          v-if="showStatusIcon && !isPlaytakConnectedSelected"
          :icon="icon"
          :color="statusIconColor"
          :style="
            isPlaytakSelected && !isPlaytakConnected ? 'opacity: 0.4' : ''
          "
          @click.stop.prevent="statusIconClick"
          :loading="isPlaytakConnecting"
          dense
          flat
        >
          <hint v-if="statusIconHint">{{ statusIconHint }}</hint>
        </q-btn>
        <q-icon
          v-else-if="showStatusIcon"
          :name="icon"
          :color="statusIconColor"
          class="q-mx-sm"
          size="sm"
        />
      </template>

      <template v-slot:option="scope">
        <GameSelectorOption
          :key="scope.opt.key"
          :option="scope.opt"
          :show-source="hasOnlineGames"
          :show-close="games.length > 1"
          @close="close"
          v-bind="scope.itemProps"
          v-on="scope.itemEvents"
        />
      </template>

      <template v-slot:append>
        <div class="row q-gutter-sm">
          <q-badge
            v-if="unseenCount"
            :text-color="primaryFG"
            :label="unseenCount"
            class="q-mr-sm"
          />
          <q-icon
            name="search"
            @click.stop="toggleSearch()"
            class="q-field__focusable-action q-mr-sm"
            :color="showSearch ? 'primary' : ''"
          >
            <hint>{{ $t("Search") }}</hint>
          </q-icon>
          <slot />
        </div>
      </template>
    </q-select>
  </div>
</template>

<script>
import GameSelectorOption from "./GameSelectorOption";
import account from "../../mixins/account";
import {
  getListedGameDetails,
  getListedGameTags,
} from "../../utils/onlineGame";
import {
  getPlaytakConnectionState,
  getPlaytakIDFromGame,
  isPlaytakGameMainlineEnded,
  getPlaytakResultFromGame,
  getPlaytakStatusColor,
} from "../../store/game/playtak";

import Fuse from "fuse.js";
import { isEqual } from "lodash";
const fuseOptions = {
  keys: ["name", "players"],
  threshold: 0.25,
  ignoreLocation: true,
};

export default {
  name: "GameSelector",
  components: { GameSelectorOption },
  mixins: [account],
  data() {
    return {
      showSearch: false,
      dirtyIndex: false,
      filteredGames: null,
      query: "",
      index: null,
      playtakConnectionState: getPlaytakConnectionState(),
      isPlaytakConnecting: false,
    };
  },
  computed: {
    config() {
      return this.$store.state.game.config;
    },
    // What's shown of each online game in place of its name. Apart from `games`,
    // as moving through a game doesn't change it
    gameTags() {
      return this.$store.state.game.list.map(getListedGameTags);
    },
    gameDetails() {
      return this.$store.state.game.list.map(getListedGameDetails);
    },
    games() {
      const { gamesBackground = {} } = this.$store.state.online || {};
      return this.$store.state.game.list.map((game, index) => {
        const tags = this.gameTags[index];
        const playtakID = getPlaytakIDFromGame(game);
        const config = game.config || {};
        // As it was last on screen, or as it is now if that's since changed
        const updatedAt = Math.max(
          (config.seen && config.seen.updatedAt) || 0,
          Number((gamesBackground[config.id] || {}).updatedAt) || 0
        );
        return {
          key: (game.config && game.config.id) || game.name,
          label: tags ? "" : game.name,
          tags: tags || this.gameDetails[index],
          value: index,
          config: game.config,
          state: game.state,
          editingTPS: game.editingTPS,
          updatedAt: updatedAt || null,
          playtakID,
          playtakResult: playtakID ? getPlaytakResultFromGame(game) : "",
          playtakFinished: playtakID ? isPlaytakGameMainlineEnded(game) : false,
        };
      });
    },
    // What a search looks through: every game's name, and an online game's
    // players, as it's shown by
    searchList() {
      return this.$store.state.game.list.map(({ name }, index) => ({
        name,
        players: this.playersOf(index),
      }));
    },
    hasOnlineGames() {
      return this.games.some((game) => {
        const config = game && game.config;
        return !!((config && config.id) || (game && game.playtakID));
      });
    },
    selectedPlaytakID() {
      const game = this.$store.state.game;
      return game ? getPlaytakIDFromGame(game) : "";
    },
    selectedPlaytakResult() {
      const game = this.$store.state.game;
      if (!game || !this.selectedPlaytakID) {
        return "";
      }
      return getPlaytakResultFromGame(game);
    },
    selectedPlaytakFinished() {
      const game = this.$store.state.game;
      if (!game || !this.selectedPlaytakID) {
        return false;
      }
      return isPlaytakGameMainlineEnded(game);
    },
    isPlaytakSelected() {
      return !!this.selectedPlaytakID && !this.selectedPlaytakFinished;
    },
    isPlaytakConnected() {
      return (
        this.playtakConnectionState.follow ||
        this.playtakConnectionState.ongoing
      );
    },
    showStatusIcon() {
      return this.config.isOnline || this.isPlaytakSelected;
    },
    isPlaytakConnectedSelected() {
      return this.isPlaytakSelected && this.isPlaytakConnected;
    },
    statusIconHint() {
      if (this.isPlaytakSelected && !this.isPlaytakConnected) {
        return this.$t("Reconnect");
      }
      return "";
    },
    icon() {
      if (this.isPlaytakSelected) {
        return "playtak";
      }
      if (this.config.isOnline) {
        return this.$store.getters["ui/onlineGameIcon"]({
          config: this.config,
        });
      } else {
        return "file";
      }
    },
    statusIconColor() {
      if (this.isPlaytakSelected) {
        return getPlaytakStatusColor({
          playtakID: this.selectedPlaytakID,
          playtakResult: this.selectedPlaytakResult,
          finished: this.selectedPlaytakFinished,
          connected: this.isPlaytakConnected,
        });
      }
      return null;
    },
    name() {
      return this.playersOf(0) || this.games[0].label;
    },
    primaryFG() {
      return this.$store.state.ui.theme.primaryDark ? "textLight" : "textDark";
    },
    unseenCount() {
      return this.games.filter((game) => game.config?.unseen).length;
    },
  },
  methods: {
    // "Player 1 vs Player 2" for an online game, or nothing for a local one
    playersOf(index) {
      const tags = this.gameTags[index];
      return tags
        ? this.$t("vs", { player1: tags.player1, player2: tags.player2 })
        : "";
    },
    account() {
      this.$router.push(this.accountRoute);
    },
    statusIconClick() {
      if (this.isPlaytakSelected && !this.isPlaytakConnected) {
        this.isPlaytakConnecting = true;
        const game = this.$game;
        this.$store
          .dispatch("game/FOLLOW_PLAYTAK_GAME", {
            id: this.selectedPlaytakID,
            state: game ? game.minState : null,
          })
          .catch((error) => this.notifyError(error, { position: "top-left" }))
          .finally(() => (this.isPlaytakConnecting = false));
      } else if (this.config.isOnline) {
        this.account(); // TODO: Decide what should actually happen here
      }
    },
    select(index) {
      this.showSearch = false;
      this.$store.dispatch("game/SELECT_GAME", { index });
      this.$emit("input", this.$store.state.game.list[0]);
    },
    close(index) {
      let filteredIndex = -1;
      if (this.showSearch && this.index) {
        filteredIndex = this.filteredGames.findIndex(
          (game) => game.value === index
        );
        this.filteredGames.forEach((option) => {
          if (option.value > index) {
            option.value -= 1;
          }
        });
        if (filteredIndex >= 0) {
          this.filteredGames.splice(filteredIndex, 1);
          this.$refs.select.refresh(filteredIndex);
          this.$refs.select.setOptionIndex(filteredIndex);
        }
      }
      this.$store.dispatch("game/REMOVE_GAME", index);
    },
    toggleSearch(focusInput = false) {
      this.showSearch = !this.showSearch;
      if (this.showSearch) {
        this.$refs.select.inputValue = this.query;
        if (focusInput) {
          this.$nextTick(() => {
            this.$refs.select.focus();
            this.$refs.select.showPopup();
          });
        }
      }
    },
    search(query, update) {
      this.query = query;
      update(
        () => this.updateFiltered(),
        (ref) => {
          if (query.trim() !== "" && ref.options.length > 0) {
            this.$nextTick(() => {
              ref.refresh(-1);
              ref.setOptionIndex(-1);
            });
          }
        }
      );
    },
    updateIndex() {
      if (!this.index) {
        this.index = new Fuse(this.searchList, fuseOptions);
      } else {
        this.index.setCollection(this.searchList);
      }
      this.dirtyIndex = false;
    },
    updateFiltered() {
      this.filteredGames = this.index
        .search(this.query)
        .map((result) => this.games[result.refIndex]);
    },
  },
  watch: {
    searchList(list, oldList) {
      if (isEqual(list, oldList)) {
        // Something else about the games changed, like a move being made
        return;
      }
      if (this.showSearch) {
        this.dirtyIndex = true;
      } else {
        this.updateIndex();
      }
    },
    showSearch(showSearch) {
      if (showSearch) {
        // The games as they are now
        this.updateFiltered();
      } else if (this.dirtyIndex) {
        this.updateIndex();
      }
      this.$refs.select.refresh(-1);
    },
  },
  mounted() {
    this.updateIndex();
  },
};
</script>

<style lang="scss">
.game-selector {
  width: 100%;
  max-width: 60em;
  min-width: 0;
  margin: 0 auto;
  .q-field--filled .q-field__control {
    padding-left: 0;
    @media (max-width: $breakpoint-xs-max) {
      padding-right: 0;
    }
  }

  .q-field__native {
    span {
      text-overflow: ellipsis;
      white-space: nowrap;
      overflow: hidden;
      @media (max-width: $breakpoint-xs-max) {
        font-size: 0.85em;
      }
    }

    .no-outline {
      position: absolute;
    }
  }
  .q-badge {
    align-self: center;
    padding: 5px;
    font-weight: bold;
  }
}

.game-selector-options {
  .q-badge {
    padding: 4px;
  }
}
</style>
