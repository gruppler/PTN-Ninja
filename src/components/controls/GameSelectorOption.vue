<template>
  <q-item
    class="game-selector-option non-selectable"
    v-bind="$attrs"
    v-on="$listeners"
  >
    <q-item-section v-if="!noThumbnail" side>
      <div class="relative-position">
        <GameThumbnail
          v-if="thumbnail"
          v-bind="thumbnail"
          :config="option.config"
          :height="44"
          :width="44"
          class="rounded-borders"
        />
        <div v-else class="game-selector-no-board" />
        <q-badge
          v-if="unseen"
          :text-color="primaryFG"
          :label="unseen"
          floating
        />
      </div>
    </q-item-section>
    <q-item-section class="fg-inherit">
      <div class="game-selector-text">
        <!-- Who plays, and when they last did -->
        <div class="game-selector-line">
          <span
            v-if="opponent"
            class="game-selector-dot"
            :class="'is-player' + opponent"
            :title="$t('Player' + opponent)"
          />
          <div class="game-selector-title ellipsis" :title="title">
            {{ title }}
          </div>
          <div class="game-selector-time">
            <relative-time v-if="datetime" :value="datetime" short />
          </div>
        </div>
        <!-- What they play, how it ended, and where it's from -->
        <div class="game-selector-line">
          <div class="game-selector-details ellipsis" :title="details">
            {{ details }}
          </div>
          <Result v-if="result" :result="result" />
          <div v-if="showSource" class="game-selector-source">
            <q-icon
              v-if="icon"
              :name="icon"
              :color="iconColor"
              :class="{ 'is-offline': isPlaytakOffline }"
            />
          </div>
        </div>
      </div>
    </q-item-section>
    <q-item-section
      v-if="showClose || $scopedSlots.action"
      class="game-selector-action fg-inherit"
      side
    >
      <slot name="action">
        <q-btn @click.stop="close" icon="close" flat dense />
      </slot>
    </q-item-section>
  </q-item>
</template>

<style lang="scss">
// The height of its board, its two lines, or its button on a phone
$row-height: 44px;

.game-selector-option {
  // (GameSelector's `virtual-scroll-item-size` is this and the padding)
  height: $row-height + 16px;
  .game-list-table & {
    height: $row-height;
    min-height: 0;
  }

  .q-item__section--side {
    padding-right: 12px;
  }
  .game-selector-action {
    padding: 0 0 0 8px;
  }

  // (its section would let it grow past the edge)
  .game-selector-text {
    width: 100%;
  }
  .game-selector-line {
    display: flex;
    align-items: center;
    column-gap: 8px;
    height: $row-height / 2;
    line-height: $row-height / 2;
  }
  .game-selector-title,
  .game-selector-details {
    flex: 1 1 0;
    min-width: 0;
  }
  .game-selector-details,
  .game-selector-time {
    font-size: 13px;
  }

  // The color that the opponent plays
  .game-selector-dot {
    flex: none;
    width: 12px;
    height: 12px;
    border: 1px solid;
    border-radius: 50%;
    &.is-player1 {
      background-color: var(--q-color-player1);
    }
    &.is-player2 {
      background-color: var(--q-color-player2);
    }
  }

  // Both lines' ends keep their places, whatever a game has to put there
  .game-selector-time {
    flex: none;
    width: 34px;
    text-align: right;
  }
  .game-selector-source {
    flex: none;
    display: flex;
    width: 18px;
    font-size: 18px;
    .is-offline {
      opacity: 0.4;
    }
  }
  .result {
    flex: none;
    margin: 0;
    font-size: 12px;
    line-height: 18px;
    height: 18px;
    .player1,
    .player2 {
      padding-top: 0;
      padding-bottom: 0;
    }
  }

  // (the Game Selector's list is narrower than the screen)
  .game-selector-options & {
    @media (max-width: $breakpoint-xs-max) {
      padding-left: 8px;
      padding-right: 4px;
      .game-selector-action {
        padding-left: 4px;
      }
    }
  }

  .game-selector-no-board {
    width: $row-height;
    height: $row-height;
  }
  .game-thumbnail {
    border: 1px solid;
    border-color: var(--q-color-bg);
  }
}
</style>

<script>
import GameThumbnail from "./GameThumbnail";
import Result from "../PTN/Result";

import ResultTag from "../../Game/PTN/Result";
import {
  getPlaytakConnectionState,
  getPlaytakStatusColor,
  normalizePlaytakResult,
} from "../../store/game/playtak";

/**
 * A game as a row of a list: who plays and when they last did, over what they
 * play, how it ended and where it's from. Each is on one line, so every row is
 * as tall as the next. An `action` slot takes the place of the close button.
 *
 * The option is known by its `label` if it has one, or else by the players in
 * its `tags`: only the opponent, if `config.player` is the viewer's seat.
 * `details` are any more texts for the second line.
 */
export default {
  name: "GameSelectorOption",
  components: { GameThumbnail, Result },
  props: {
    option: Object,
    // Leave room for where each game is from
    showSource: Boolean,
    showClose: Boolean,
    // For lists whose games have no board to show
    noThumbnail: Boolean,
  },
  data() {
    return {
      playtakConnectionState: getPlaytakConnectionState(),
    };
  },
  computed: {
    config() {
      return this.option.config || {};
    },
    tags() {
      return this.option.tags || {};
    },
    thumbnail() {
      const { editingTPS, state } = this.option;
      if (editingTPS) {
        return { tps: editingTPS };
      }
      return state && state.tps
        ? { tps: state.tps, hl: state.ply, plyIsDone: state.plyIsDone }
        : null;
    },
    // The player that isn't the viewer: 1 or 2, or 0 in a game that the viewer
    // watches, or plays against themselves
    opponent() {
      const { player, discordIds: ids } = this.config;
      const playsBoth = Array.isArray(ids) && ids[0] && ids[0] === ids[1];
      return !this.option.label && player && !playsBoth ? 3 - player : 0;
    },
    title() {
      if (this.option.label) {
        return this.option.label;
      }
      const [player1, player2] = [1, 2].map((player) =>
        [this.tags["player" + player] || "?", this.tags["rating" + player]]
          .filter(Boolean)
          .join(" ")
      );
      return this.opponent
        ? [player1, player2][this.opponent - 1]
        : this.$t("vs", { player1, player2 });
    },
    details() {
      const size = this.config.size || this.tags.size;
      const komi = this.tags.komi || this.config.komi;
      return [
        size && `${size}x${size}`,
        komi && String(komi) !== "0" && this.$t("gameRow.komi", { komi }),
        this.tags.clock,
        ...(this.option.details || []),
      ]
        .filter(Boolean)
        .join(" · ");
    },
    // None if it's still played, which PlayTak writes as 0-0
    result() {
      const { result } = this.tags;
      if (!result || typeof result !== "string") {
        return result || null;
      }
      try {
        return /^\s*0\s*-\s*0/.test(result) ? null : ResultTag.parse(result);
      } catch (error) {
        return null;
      }
    },
    // When the last move was made, as far as the list knows
    datetime() {
      return this.option.updatedAt || this.tags.date || this.option.createdAt;
    },
    playtakID() {
      return String(
        this.config.playtakID || this.option.playtakID || ""
      ).trim();
    },
    isPlaytakConnected() {
      return (
        this.playtakConnectionState.follow ||
        this.playtakConnectionState.ongoing
      );
    },
    isPlaytakOffline() {
      return (
        Boolean(this.playtakID) &&
        !this.option.playtakFinished &&
        !this.isPlaytakConnected
      );
    },
    icon() {
      if (this.playtakID) {
        return "playtak";
      }
      // (as a game without a seat has it, since a seat has an icon of its own)
      return this.config.isOnline
        ? this.$store.getters["ui/onlineGameIcon"]({
            ...this.option,
            config: { ...this.config, player: 0 },
          })
        : null;
    },
    iconColor() {
      if (this.playtakID) {
        return getPlaytakStatusColor({
          playtakID: this.playtakID,
          playtakResult: normalizePlaytakResult(this.option.playtakResult),
          finished: Boolean(this.option.playtakFinished),
          connected: this.isPlaytakConnected,
        });
      }
      return this.option.value === 0 ? "primary" : null;
    },
    // How many new moves there are, or that something else changed
    unseen() {
      const { unseen } = this.config;
      return unseen === true ? "!" : unseen;
    },
    primaryFG() {
      return this.$store.state.ui.theme.primaryDark ? "textLight" : "textDark";
    },
  },
  methods: {
    close() {
      this.$emit("close", this.option.value);
    },
  },
};
</script>
