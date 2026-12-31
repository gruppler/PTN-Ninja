<template>
  <div class="play-controls absolute-fit justify-center">
    <div
      class="row no-wrap items-center full-height"
      :class="compact ? 'full-width' : 'justify-around'"
    >
      <q-btn
        @touchstart="vibrate"
        @click="first"
        @shortkey="first"
        v-shortkey="hotkeys.first"
        stretch
        flat
        :class="{ col: compact }"
        :color="fg"
        v-ripple="false"
        :disable="isFirst || plyInProgress"
        icon="first"
      >
        <hint v-if="!isFirst && !plyInProgress">
          {{ $t("Beginning") }}
        </hint>
      </q-btn>
      <q-btn
        @touchstart="vibrate"
        @pointerdown="press('prev', $event)"
        @click="click('prev', false)"
        @contextmenu="contextmenu('prev', $event)"
        @shortkey="hotkey('prev', $event)"
        v-shortkey="{
          whole: hotkeys.prev,
          half: hotkeys.prevHalf,
        }"
        class="nav-hold"
        stretch
        flat
        :class="{ col: compact }"
        :color="fg"
        v-ripple="false"
        :disable="isFirst || plyInProgress"
        icon="backward"
      >
        <hint v-if="!isFirst && !plyInProgress">
          {{ $t("Backward") }}
        </hint>
      </q-btn>
      <q-btn
        v-if="showPlayButton"
        @touchstart="vibrate"
        @click="playpause"
        @shortkey="playpause"
        v-shortkey="hotkeys.playpause"
        round
        v-ripple="false"
        color="primary"
        :text-color="primaryFG"
        :disable="!position.ply || plyInProgress"
        :icon="isPlaying ? 'pause' : 'play'"
      >
        <hint v-if="position.ply && !plyInProgress">
          {{ $t("Play/Pause") }}
        </hint>
      </q-btn>
      <q-btn
        @touchstart="vibrate"
        @pointerdown="press('next', $event)"
        @click="click('next', false)"
        @contextmenu="contextmenu('next', $event)"
        @shortkey="hotkey('next', $event)"
        v-shortkey="{
          whole: hotkeys.next,
          half: hotkeys.nextHalf,
        }"
        class="nav-hold"
        stretch
        flat
        :class="{ col: compact }"
        :color="fg"
        v-ripple="false"
        :disable="isLast || plyInProgress"
        icon="forward"
      >
        <hint v-if="!isLast && !plyInProgress">
          {{ $t("Forward") }}
        </hint>
      </q-btn>
      <q-btn
        @touchstart="vibrate"
        @click="last"
        @shortkey="last"
        v-shortkey="hotkeys.last"
        stretch
        flat
        :class="{ col: compact }"
        :color="fg"
        v-ripple="false"
        :disable="isLast || plyInProgress"
        icon="last"
      >
        <hint v-if="!isLast && !plyInProgress">
          {{ $t("End") }}
        </hint>
      </q-btn>
      <q-separator v-if="!$store.state.ui.disableUndo" vertical />
      <q-btn
        v-if="!$store.state.ui.disableUndo"
        @touchstart="vibrate"
        @click="$store.dispatch('game/UNDO_OR_UNDRAW')"
        stretch
        flat
        :color="fg"
        v-ripple="false"
        :disable="!canUndo"
        icon="undo"
      >
        <hint v-if="canUndo">{{ $t("Undo") }}</hint>
      </q-btn>
      <q-btn
        v-if="!$store.state.ui.disableUndo"
        @touchstart="vibrate"
        @click="$store.dispatch('game/REDO_OR_REDRAW')"
        stretch
        flat
        :color="fg"
        v-ripple="false"
        :disable="!canRedo"
        icon="redo"
      >
        <hint v-if="canRedo">{{ $t("Redo") }}</hint>
      </q-btn>
    </div>
  </div>
</template>

<script>
import holdToStep from "../../mixins/holdToStep";
import { HOTKEYS } from "../../keymap";

export default {
  name: "NavControls",
  mixins: [holdToStep],
  props: {
    compact: {
      type: Boolean,
      default: false,
    },
  },
  data() {
    return {
      isPlaying: false,
      timer: null,
      timestamp: null,
      hotkeys: HOTKEYS.CONTROLS,
    };
  },
  computed: {
    isBoardDisabled() {
      return this.$store.state.ui.disableBoard;
    },
    fg() {
      return this.$store.state.ui.theme.isDark ? "textLight" : "textDark";
    },
    primaryFG() {
      return this.$store.state.ui.theme.primaryDark ? "textLight" : "textDark";
    },
    // Annotating, its own undo and redo
    canUndo() {
      if (this.isBoardDisabled) {
        return false;
      }
      return this.$store.getters["game/isAnnotating"]
        ? this.$store.getters["game/canUndoAnnotation"]
        : this.$store.state.game.historyIndex > 0;
    },
    canRedo() {
      if (this.isBoardDisabled) {
        return false;
      }
      return this.$store.getters["game/isAnnotating"]
        ? this.$store.getters["game/canRedoAnnotation"]
        : this.$store.state.game.historyIndex <
            this.$store.state.game.history.length;
    },
    showPlayButton() {
      return !this.compact && this.$store.state.ui.showPlayButton;
    },
    // For holdToStep: Play steps by itself
    isStepping() {
      return this.isPlaying;
    },
    isOngoingOnlineGame() {
      return (
        this.$store.state.game.config &&
        this.$store.state.game.config.isOnline &&
        !this.$store.getters["online/hasEnded"]
      );
    },
    isPlayer() {
      return this.$store.getters["online/isPlayer"];
    },
    scratchboardEnabled() {
      return (
        this.$store.state.game.config &&
        this.$store.state.game.config.scratchboard
      );
    },
  },
  methods: {
    play() {
      if (!this.isLast) {
        this.stopHold();
        this.isPlaying = true;
        this.next(true);
      }
    },
    pause() {
      if (this.isPlaying) {
        clearTimeout(this.timer);
        this.isPlaying = false;
      }
    },
    playpause() {
      if (this.isPlaying) {
        this.pause();
      } else {
        this.play();
      }
    },
    first() {
      if (!this.isFirst) {
        this.$store.dispatch("game/FIRST");
      }
    },
    restartPlayTimer() {
      if (this.isPlaying) {
        clearTimeout(this.timer);
        this.timer = setTimeout(this.next, this.interval);
        this.timestamp = new Date().getTime();
      }
    },
    prev(half = false) {
      this.restartPlayTimer();
      if (!this.isFirst) {
        this.$store.dispatch("game/PREV", { half: half === true, times: 1 });
      }
    },
    next(half = false) {
      this.restartPlayTimer();
      if (this.$store.state.game.error) {
        this.pause();
        return false;
      }
      if (!this.isLast) {
        this.$store.dispatch("game/NEXT", {
          half: this.isPlaying || half === true,
          times: 1,
        });
        if (this.isLast && this.isPlaying) {
          this.pause();
        }
      }
    },
    last() {
      if (!this.isLast) {
        this.$store.dispatch("game/LAST");
        if (this.isPlaying) {
          this.pause();
        }
      }
    },

    vibrate() {
      if (this.$store.state.ui.hapticNavControls && navigator.vibrate) {
        navigator.vibrate(2);
      }
    },
  },
  watch: {
    // Make playback respond immediately to speed changes
    "$store.state.ui.playSpeed"() {
      let now = new Date().getTime();

      if (this.isPlaying) {
        let nextFrame = this.timestamp + this.interval;
        if (nextFrame < now) {
          this.next();
        } else {
          clearTimeout(this.timer);
          this.timer = setTimeout(this.next, nextFrame - now);
        }
      }
    },
  },
  beforeDestroy() {
    this.pause();
  },
};
</script>

<style lang="scss">
.play-controls {
  .q-btn.disabled {
    opacity: 0.3 !important;
  }

  .row {
    max-width: 500px;
    margin: 0 auto;
  }
}
</style>
