<template>
  <q-item
    class="game-selector-option non-selectable"
    v-bind="$attrs"
    v-on="$listeners"
  >
    <q-item-section v-if="!noThumbnail" side>
      <div class="relative-position">
        <GameThumbnail
          v-if="option.editingTPS"
          :tps="option.editingTPS"
          :config="option.config"
          class="rounded-borders"
        />
        <GameThumbnail
          v-else-if="option.state.tps"
          :tps="option.state.tps"
          :hl="option.state.ply"
          :plyIsDone="option.state.plyIsDone"
          :config="option.config"
          class="rounded-borders"
        />
        <div v-else style="width: 60px; height: 60px" />
        <q-badge
          v-if="hasBadge"
          :text-color="primaryFG"
          :label="unseen"
          floating
        />
      </div>
    </q-item-section>
    <q-item-section class="fg-inherit">
      <div class="game-selector-text">
        <div class="game-selector-names">
          <!-- Where the game is from, at the start of the title -->
          <q-icon
            v-if="hasIcon"
            :name="icon"
            :color="iconColor"
            class="game-selector-source"
            :class="{ 'is-offline': isPlaytakOption && !isPlaytakConnected }"
          />
          <div class="game-selector-title">
            <slot name="title" />
            <q-item-label v-if="option.label">{{ option.label }}</q-item-label>
            <template v-if="option.tags">
              <q-item-label
                v-if="option.tags.player1"
                class="game-selector-player fg-inherit"
              >
                <q-icon name="player1">
                  <hint>{{ $t("Player1") }}</hint>
                </q-icon>
                <span class="ellipsis" :title="option.tags.player1">{{
                  option.tags.player1
                }}</span>
                <span
                  v-if="showRatings && option.tags.rating1"
                  class="text-bold"
                >
                  {{ option.tags.rating1 }}
                </span>
              </q-item-label>
              <q-item-label
                v-if="option.tags.player2"
                class="game-selector-player fg-inherit"
              >
                <q-icon name="player2">
                  <hint>{{ $t("Player2") }}</hint>
                </q-icon>
                <span class="ellipsis" :title="option.tags.player2">{{
                  option.tags.player2
                }}</span>
                <span
                  v-if="showRatings && option.tags.rating2"
                  class="text-bold"
                >
                  {{ option.tags.rating2 }}
                </span>
              </q-item-label>
            </template>
            <q-item-label v-if="datetime" class="q-pt-xs fg-inherit">
              <relative-time :value="datetime" class="fg-inherit" />
            </q-item-label>
          </div>
        </div>
        <div class="game-selector-details">
          <div class="game-selector-rules">
            <GameRules :komi="komi" :opening="opening" inline />
            <span class="text-bold">
              {{ option.config.size || option.tags.size }}x{{
                option.config.size || option.tags.size
              }}
            </span>
          </div>
          <slot name="details" />
          <div v-if="uiOptions.length" class="game-selector-ui-options">
            <q-icon v-for="o in uiOptions" :key="o.key" :name="o.icon">
              <hint>{{ $t(o.label) }}</hint>
            </q-icon>
          </div>
          <Result
            v-if="option.tags && option.tags.result"
            :result="option.tags.result"
          />
        </div>
      </div>
    </q-item-section>
    <q-item-section v-if="showClose" class="fg-inherit" side>
      <q-btn @click.stop="close" icon="close" flat dense />
    </q-item-section>
  </q-item>
</template>

<style lang="scss">
.game-selector-option {
  // A file's name without spaces, on a narrow screen
  .q-item__label {
    overflow-wrap: anywhere;
  }
  .game-selector-text {
    // (its section would let it grow past the edge)
    width: 100%;
    display: flex;
    align-items: center;
    column-gap: 16px;
  }
  .game-selector-names {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    align-items: flex-start;
    column-gap: 4px;
  }
  .game-selector-title {
    flex: 1 1 auto;
    min-width: 0;
  }
  .game-selector-source {
    flex: none;
    height: 1.2em;
    &.is-offline {
      opacity: 0.4;
    }
  }
  // On one line, its name cut short if need be
  .game-selector-player {
    display: flex;
    align-items: center;
    column-gap: 4px;
    .q-icon,
    .text-bold {
      flex: none;
    }
  }
  .game-selector-details {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
  }
  .game-selector-rules,
  .game-selector-ui-options {
    display: flex;
    align-items: center;
    gap: 4px 8px;
  }
  .game-selector-ui-options {
    margin-top: 4px;
    column-gap: 4px;
  }

  // On a phone the details go under the names, on as many lines as they need,
  // unless both fit side by side
  @media (max-width: $breakpoint-xs-max) {
    .game-selector-text {
      flex-wrap: wrap;
      row-gap: 4px;
    }
    .game-selector-names {
      flex-basis: auto;
      max-width: 100%;
    }
    .game-selector-details {
      flex-flow: row wrap;
      align-items: center;
      max-width: 100%;
      gap: 4px 8px;
      .result,
      .game-selector-ui-options {
        margin: 0;
      }
    }
    .relative-time {
      white-space: normal !important;
    }
    // (its parts flow with the other details)
    .game-selector-rules {
      display: contents;
    }
    .game-rules {
      flex-wrap: wrap;
    }
  }

  // (the Game Selector's list is narrower than the screen)
  .game-selector-options & {
    @media (max-width: $breakpoint-xs-max) {
      padding-left: 8px;
      padding-right: 4px;
      .q-item__section--side {
        padding-right: 8px;
      }
      .q-item__section--main ~ .q-item__section--side {
        padding: 0;
      }
    }
  }

  .game-thumbnail {
    border: 1px solid;
    border-color: var(--q-color-bg);
  }
}
</style>

<script>
import GameThumbnail from "./GameThumbnail";
import GameRules from "./GameRules";
import Result from "../PTN/Result";

import { uiOptions } from "../../dialogs/GameInfo";
import {
  getPlaytakConnectionState,
  getPlaytakStatusColor,
  normalizePlaytakResult,
} from "../../store/game/playtak";

export default {
  name: "GameSelectorOption",
  components: { GameRules, GameThumbnail, Result },
  props: {
    option: Object,
    showIcon: Boolean,
    showClose: Boolean,
    showRatings: Boolean,
    // For lists whose games have no board to show
    noThumbnail: Boolean,
  },
  data() {
    return {
      playtakConnectionState: getPlaytakConnectionState(),
    };
  },
  computed: {
    playtakID() {
      const game = this.option;
      const config = game && game.config;
      return String(
        (config && config.playtakID) || (game && game.playtakID) || ""
      ).trim();
    },
    playtakResult() {
      const game = this.option;
      return normalizePlaytakResult(game && game.playtakResult);
    },
    playtakFinished() {
      const game = this.option;
      return !!(game && game.playtakFinished);
    },
    isPlaytakOption() {
      return !!this.playtakID && !this.playtakFinished;
    },
    isPlaytakConnected() {
      return (
        this.playtakConnectionState.follow ||
        this.playtakConnectionState.ongoing
      );
    },
    icon() {
      let game = this.option;
      if (this.isPlaytakOption) {
        return "playtak";
      }
      if (game.config.isOnline) {
        return this.$store.getters["ui/onlineGameIcon"](game);
      } else {
        return null;
      }
    },
    hasIcon() {
      return this.showIcon && Boolean(this.icon);
    },
    hasBadge() {
      return this.hasIcon && Boolean(this.unseen);
    },
    // How many new moves there are, or that something else changed
    unseen() {
      const unseen = this.option.config.unseen;
      return unseen === true ? "!" : unseen;
    },
    primaryFG() {
      return this.$store.state.ui.theme.primaryDark ? "textLight" : "textDark";
    },
    komi() {
      return (
        (this.option.tags && this.option.tags.komi) ||
        (this.option.config && this.option.config.komi)
      );
    },
    opening() {
      return (
        (this.option.tags && this.option.tags.opening) ||
        (this.option.config && this.option.config.opening)
      );
    },
    datetime() {
      return (
        (this.option.tags && this.option.tags.date) ||
        this.option.updatedAt ||
        this.option.createdAt
      );
    },
    uiOptions() {
      return this.option.config
        ? uiOptions.filter((o) => this.option.config[o.key])
        : [];
    },
    iconColor() {
      if (this.isPlaytakOption) {
        return getPlaytakStatusColor({
          playtakID: this.playtakID,
          playtakResult: this.playtakResult,
          finished: this.playtakFinished,
          connected: this.isPlaytakConnected,
        });
      }
      return this.option.value === 0 ? "primary" : null;
    },
    isLastGame() {
      return this.$store.state.game.list.length === 1;
    },
  },
  methods: {
    close() {
      if (this.showClose) {
        this.$emit("close", this.option.value);
      }
    },
  },
};
</script>
