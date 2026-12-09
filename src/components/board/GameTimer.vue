<template>
  <div class="game-timer-container" :class="{ inline }">
    <span
      v-if="showPlayer1 && time1"
      class="game-time player1"
      :class="{ hurrytime: isHurryTime(time1Raw) }"
    >
      {{ time1[0]
      }}<span v-if="time1[1] !== undefined" class="game-time-decimal"
        >.{{ time1[1] }}</span
      >
    </span>
    <span
      v-if="showPlayer2 && time2"
      class="game-time player2"
      :class="{ hurrytime: isHurryTime(time2Raw) }"
    >
      {{ time2[0]
      }}<span v-if="time2[1] !== undefined" class="game-time-decimal"
        >.{{ time2[1] }}</span
      >
    </span>
  </div>
</template>

<script>
export default {
  name: "GameTimer",
  props: {
    // If set, only renders the specified player's clock. When null (default),
    // renders both players in a flex row (as in the standard board header).
    player: { type: Number, default: null },
    // Renders without the full-width container styling, so the component can
    // be embedded inside other layouts (e.g. the turn indicator).
    inline: Boolean,
  },
  data() {
    return {
      currentTime: performance.now(),
      animationFrameId: null,
    };
  },
  computed: {
    showPlayer1() {
      return this.player === null || this.player === 1;
    },
    showPlayer2() {
      return this.player === null || this.player === 2;
    },
    time1RawBase() {
      return this.$store.state.game.config?.gameTime1;
    },
    time2RawBase() {
      return this.$store.state.game.config?.gameTime2;
    },
    lastTimeUpdate() {
      return this.$store.state.game.config?.gameLastTimeUpdate;
    },
    timerTurn() {
      return this.$store.state.game.config?.gameTimerTurn;
    },
    isGameLive() {
      return (
        this.$store.state.game.config?.playtakLive === true ||
        this.$store.state.game.config?.timerLive === true
      );
    },
    isPlayer1Turn() {
      return this.timerTurn === 1;
    },
    isPlaytakLive() {
      const config = this.$store.state.game.config;
      return config?.playtakLive === true && Boolean(config.playtakID);
    },
    // The board is at the live edge when it's on the position the players
    // have reached. Only there does the live clock tick; scrubbing back during
    // an ongoing game shows the stored per-ply clocks instead. In a PlayTak
    // game that's the last move played, which a spectator's own moves may
    // follow; a game the embed API times runs to the end of the main branch.
    isAtLiveEdge() {
      if (this.isPlaytakLive) {
        return this.$store.getters["game/isAtLiveFrontier"];
      }
      return this.$store.state.game.position?.isAtEndOfMainBranch === true;
    },
    // Among a spectator's own moves past the live position, not reached yet:
    // the clocks hold their last live readings
    isAheadOfLiveEdge() {
      return (
        this.isPlaytakLive && this.$store.getters["game/isAheadOfLiveFrontier"]
      );
    },
    showLiveClock() {
      return this.isGameLive && this.isAtLiveEdge;
    },
    // The server holds both clocks fixed until the first move is played, but a
    // Time update arrives on Observe — so a spectator's active clock would tick
    // down locally on a not-yet-started game. Freeze until the players have
    // made a move: a synced one, not one the spectator played ahead.
    // (Mirrors playtak-ui's move_count === 0 guard.)
    hasStarted() {
      // Only PlayTak holds the clocks until the first move. A host page that
      // drives the timer through the embed API (SET_GAME_TIME/SET_TIMER_LIVE),
      // such as an engine tournament, runs the first player's clock at once.
      const config = this.$store.state.game.config;
      if (config?.playtakLive !== true) {
        return true;
      }
      if (config.playtakSyncedMainline !== undefined) {
        return Number(config.playtakSyncedMainline) > 0;
      }
      const plies = this.$store.state.game.ptn?.allPlies;
      return !!(plies && plies.length > 0);
    },
    // Only run the tick loop when the live clock is shown and the game has
    // actually started.
    shouldTick() {
      return this.showLiveClock && this.hasStarted;
    },
    // Per-ply clocks from notes, used whenever we're not showing the live clock
    // (reviewing, or scrubbed back during an ongoing game).
    reviewClock() {
      return this.$store.getters["game/reviewClock"];
    },
    time1Raw() {
      if (this.showLiveClock) {
        if (this.time1RawBase === undefined || this.time1RawBase === null)
          return null;
        if (this.isPlayer1Turn && this.lastTimeUpdate && this.hasStarted) {
          return Math.max(
            this.time1RawBase - (this.currentTime - this.lastTimeUpdate),
            0
          );
        }
        return this.time1RawBase;
      }
      if (this.isAheadOfLiveEdge && this.time1RawBase != null) {
        return this.time1RawBase;
      }
      if (this.reviewClock && this.reviewClock.time1 != null) {
        return this.reviewClock.time1;
      }
      return this.time1RawBase === undefined ? null : this.time1RawBase;
    },
    time2Raw() {
      if (this.showLiveClock) {
        if (this.time2RawBase === undefined || this.time2RawBase === null)
          return null;
        if (!this.isPlayer1Turn && this.lastTimeUpdate && this.hasStarted) {
          return Math.max(
            this.time2RawBase - (this.currentTime - this.lastTimeUpdate),
            0
          );
        }
        return this.time2RawBase;
      }
      if (this.isAheadOfLiveEdge && this.time2RawBase != null) {
        return this.time2RawBase;
      }
      if (this.reviewClock && this.reviewClock.time2 != null) {
        return this.reviewClock.time2;
      }
      return this.time2RawBase === undefined ? null : this.time2RawBase;
    },
    time1() {
      return this.formatTime(this.time1Raw);
    },
    time2() {
      return this.formatTime(this.time2Raw);
    },
  },
  mounted() {
    if (this.shouldTick) {
      this.startTimer();
    }
  },
  beforeDestroy() {
    this.stopTimer();
  },
  watch: {
    shouldTick(tick) {
      if (tick) {
        this.startTimer();
      } else {
        this.stopTimer();
      }
    },
  },
  methods: {
    startTimer() {
      this.stopTimer();
      const tick = () => {
        this.currentTime = performance.now();
        this.animationFrameId = requestAnimationFrame(tick);
      };
      this.animationFrameId = requestAnimationFrame(tick);
    },
    stopTimer() {
      if (this.animationFrameId) {
        cancelAnimationFrame(this.animationFrameId);
        this.animationFrameId = null;
      }
    },
    isHurryTime(time) {
      return time !== null && time <= 10000;
    },
    formatTime(time) {
      if (time === null) return null;
      if (time <= 0) return ["0:00"];
      const getZero = (t) => (t < 10 ? "0" + t : t);
      if (time > 59900) {
        const st = Math.ceil(time / 1000);
        return [Math.floor(st / 60) + ":" + getZero(st % 60)];
      } else {
        const dst = Math.ceil(time / 100);
        return [getZero(Math.floor(dst / 10)), dst % 10];
      }
    },
  },
};
</script>

<style lang="scss">
.game-timer-container {
  grid-column-start: 2;
  grid-row-start: 1;
  z-index: 1;

  .board-container.horizontal.show-unplayed-pieces.show-move-number:not(
      .show-turn-indicator
    )
    & {
    grid-row-start: 2;
  }

  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  pointer-events: none;
  height: 1.75em;
  line-height: 1.75em;

  .game-time {
    // Same pill treatment as the inline variant inside the turn indicator —
    // a subtle themed wash behind the digits. Here the clocks sit above the
    // board rather than on a player-colored bar, so the wash flips with
    // body.overSceneDark (the theme's secondaryDark, or the 3D lighting's
    // where it dims the table; Board's) instead of body.playerNDark, fading
    // as the lighting does.
    display: inline-flex;
    align-items: center;
    align-self: center;
    line-height: 1;
    padding: 0.15em 0.3em;
    font-size: 1.1em;
    font-family: "Source Code Pro";
    font-weight: bold;
    color: var(--q-color-textDark);
    text-shadow: 0 0.05em 0.1em var(--q-color-textLight);
    border-radius: 0.2em;
    background-color: rgba(0, 0, 0, 0.13);
    transition: color 0.3s, text-shadow 0.3s, background-color 0.3s;

    body.overSceneDark & {
      color: var(--q-color-textLight);
      text-shadow: 0 0.05em 0.1em var(--q-color-textDark);
      background-color: rgba(255, 255, 255, 0.15);
    }
    // (app.scss, body.overSceneShade)
    body.overSceneShade & {
      text-shadow: 0 0.05em 0.1em var(--q-color-textDark),
        0 0 0.25em rgba(0, 0, 0, 0.7);
    }

    &.hurrytime {
      color: var(--q-color-negative);
    }
  }
  .game-time-decimal {
    font-size: 70%;
  }

  // Inline variant: no grid placement or full-width flex; just a span-like
  // container that inherits sizing from its parent (e.g. the turn indicator).
  // Inherits color from the parent so the player bars' player1Dark /
  // player2Dark contrast logic applies. These rules come last so they win
  // over the default + overSceneDark rules above regardless of source
  // order/specificity ties.
  &.inline .game-time,
  body.overSceneDark &.inline .game-time {
    // Pill hugs the text on all sides (padding gives visible space around
    // the digits horizontally and leaves a neat gap above/below inside the
    // player bar). `align-self: center` overrides the parent flex's
    // flex-end alignment so the pill sits centered vertically.
    display: inline-flex;
    align-items: center;
    align-self: center;
    line-height: 1;
    padding: 0.15em 0.3em;
    font-size: 1em;
    color: inherit;
    text-shadow: none;
    // Subtle pill behind the time digits, matching the .komi overlay idiom:
    // a low-opacity black wash that flips to white when the player bar is
    // dark. This way the clock sits on top of the themed player color
    // without needing its own color variable.
    border-radius: 0.2em;
    background-color: rgba(0, 0, 0, 0.13);
  }
  &.inline .game-time.player1 {
    body.player1Dark & {
      background-color: rgba(255, 255, 255, 0.15);
    }
  }
  &.inline .game-time.player2 {
    body.player2Dark & {
      background-color: rgba(255, 255, 255, 0.15);
    }
  }
}
</style>
