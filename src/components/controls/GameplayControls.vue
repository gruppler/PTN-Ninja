<template>
  <div class="gameplay-controls absolute-fit justify-center">
    <div class="row no-wrap justify-evenly items-center full-height">
      <q-btn-group class="evaluation-buttons" stretch flat>
        <!-- First Button -->
        <q-btn
          @touchstart="vibrate"
          @click="first"
          @shortkey="first"
          v-shortkey="navHotkeys.first"
          v-ripple="false"
          :disable="isFirst || plyInProgress"
          icon="first"
        >
          <hint v-if="!isFirst && !plyInProgress">
            {{ $t("Beginning") }}
          </hint>
        </q-btn>

        <!-- Backward Button -->
        <q-btn
          @touchstart="vibrate"
          @pointerdown="press('prev', $event)"
          @click="click('prev', false)"
          @contextmenu="contextmenu('prev', $event)"
          @shortkey="hotkey('prev', $event)"
          v-shortkey="{
            whole: navHotkeys.prev,
            half: navHotkeys.prevHalf,
          }"
          class="nav-hold"
          v-ripple="false"
          :disable="isFirst || plyInProgress"
          icon="backward"
        >
          <hint v-if="!isFirst && !plyInProgress">
            {{ $t("Backward") }}
          </hint>
        </q-btn>

        <!-- Forward Button -->
        <q-btn
          @touchstart="vibrate"
          @pointerdown="press('next', $event)"
          @click="click('next', false)"
          @contextmenu="contextmenu('next', $event)"
          @shortkey="hotkey('next', $event)"
          v-shortkey="{
            whole: navHotkeys.next,
            half: navHotkeys.nextHalf,
          }"
          class="nav-hold"
          v-ripple="false"
          :disable="isLast || plyInProgress"
          icon="forward"
        >
          <hint v-if="!isLast && !plyInProgress">
            {{ $t("Forward") }}
          </hint>
        </q-btn>

        <!-- Last Button -->
        <q-btn
          @touchstart="vibrate"
          @click="last"
          @shortkey="last"
          v-shortkey="navHotkeys.last"
          v-ripple="false"
          :disable="isLast || plyInProgress"
          icon="last"
        >
          <hint v-if="!isLast && !plyInProgress">
            {{ $t("End") }}
          </hint>
        </q-btn>

        <q-separator vertical />

        <!-- Undo Button: removes the last unsent ply. With none, takBot
             takes back my last sent move, once confirmed, without asking the
             opponent. -->
        <q-btn
          class="undo-button"
          @touchstart="vibrate"
          @click="undoOrAskTakbot"
          @shortkey="undo"
          v-shortkey="hotkeys.undo"
          v-ripple="false"
          :disable="!canUndo && !canUndoSent"
          :loading="busy === 'undo'"
          icon="undo"
        >
          <hint v-if="canUndo || canUndoSent">
            {{ $t("Undo") }}
          </hint>
        </q-btn>

        <!-- Draw Button: offers a draw. It's lit while an offer is pending:
             it then withdraws mine, or accepts the opponent's, which can't
             be declined. Each is confirmed first. -->
        <q-btn
          class="draw-button"
          :class="{
            'request-pending': drawOffer === 'mine',
            'opponent-request': drawOffer === 'theirs',
          }"
          @touchstart="vibrate"
          @click="draw"
          v-ripple="false"
          :disable="!canDraw"
          :loading="busy === 'draw'"
          :color="drawOffer ? 'primary' : undefined"
          icon="draw"
        >
          <hint v-if="drawOffer === 'mine'">
            {{ $t("Withdraw Draw Offer") }}
          </hint>
          <hint v-else-if="drawOffer === 'theirs'">
            {{ $t("Accept Draw") }}
          </hint>
          <hint v-else-if="canDraw">
            {{ $t("Offer Draw") }}
          </hint>
        </q-btn>

        <!-- Resign Button -->
        <q-btn
          @touchstart="vibrate"
          class="resign-button"
          @click="resign"
          v-ripple="false"
          :disable="!canResign"
          :loading="busy === 'resign'"
          icon="resign"
        >
          <hint v-if="canResign">
            {{ $t("Resign") }}
          </hint>
        </q-btn>

        <q-separator vertical />

        <!-- Send Button: sends the move that is waiting, and is lit while
             one is. Otherwise it switches Auto-send on or off, as does a
             right-click or long-press, and its icon says which it is. -->
        <q-btn
          class="submit-button"
          :class="{
            'can-send': canSubmit,
            sending: isSending,
            'auto-send-mode': isAutoSend,
          }"
          @touchstart="touchSend"
          @click="sendOrToggle"
          @contextmenu.prevent="toggleSendMode(true)"
          v-ripple="false"
          :loading="isSending"
          :color="canSubmit || isSending ? 'primary' : undefined"
          :text-color="
            !canSubmit && !isSending && isAutoSend ? 'primary' : undefined
          "
          :icon="sendIcon"
        >
          <hint v-if="isSending">{{ $t("Sending") }}</hint>
          <hint v-else-if="canSubmit">{{ $t("Send Move") }}</hint>
          <hint v-else>
            {{ $t("Auto-send") }}: {{ $t(isAutoSend ? "On" : "Off") }}
          </hint>
        </q-btn>
      </q-btn-group>
    </div>
  </div>
</template>

<script>
import { mapState, mapGetters } from "vuex";
import holdToStep from "../../mixins/holdToStep";
import { HOTKEYS } from "../../keymap";

export default {
  name: "GameplayControls",
  mixins: [holdToStep],
  data() {
    return {
      hotkeys: {
        undo: HOTKEYS.MISC["game/UNDO"],
      },
      navHotkeys: HOTKEYS.CONTROLS,
      // The type of the request to takBot ("undo", "draw" or "resign") being
      // made, until the game reflects it
      busy: null,
    };
  },
  computed: {
    hasEnded() {
      return this.$store.getters["online/hasEnded"];
    },
    ...mapState({
      isBoardDisabled: (state) => state.ui.disableBoard,
      sendMode: (state) => state.ui.onlineSendMode,
    }),
    ...mapGetters({
      isMyTurn: "online/isMyTurn",
      unsentPly: "online/unsentPly",
      heldPly: "online/heldPly",
      lastUnsentPly: "online/lastUnsentPly",
      syncedPlyCount: "online/syncedPlyCount",
      canAct: "online/canAct",
      canUndoMove: "online/canUndoMove",
      playsBothSeats: "online/playsBothSeats",
      drawOffer: "online/drawOffer",
    }),
    // A move to send, or else how the next one will go: by itself, or held
    // until it's sent by hand
    sendIcon() {
      if (this.canSubmit || this.isSending) {
        return "send";
      }
      return this.isAutoSend ? "auto_send" : "send_later";
    },
    isAutoSend() {
      return this.sendMode !== "submit";
    },
    // Send status of my next move
    status() {
      return this.$store.getters["online/sendStatus"](this.syncedPlyCount);
    },
    isSending() {
      return Boolean(this.unsentPly && this.status === "sending");
    },
    canSubmit() {
      return Boolean(this.heldPly);
    },
    // A player, until the game ends
    canResign() {
      return this.canAct && !this.busy;
    },
    // Offer a draw, withdraw my offer, or accept theirs
    canDraw() {
      return this.canAct && !this.busy;
    },
    // Whether takBot can be asked to take back my last move: only with no
    // unsent move left to undo
    canUndoSent() {
      return Boolean(
        !this.busy &&
          this.canUndoMove &&
          !this.isBoardDisabled &&
          !this.lastUnsentPly &&
          !this.plyInProgress
      );
    },
    canUndo() {
      return Boolean(
        this.lastUnsentPly &&
          !this.plyInProgress &&
          !this.isBoardDisabled &&
          !(
            this.isSending &&
            this.unsentPly &&
            this.lastUnsentPly.id === this.unsentPly.id
          )
      );
    },
  },
  methods: {
    vibrate() {
      if (this.$store.state.ui.hapticNavControls && navigator.vibrate) {
        navigator.vibrate(2);
      }
    },
    first() {
      if (!this.isFirst) {
        this.$store.dispatch("game/FIRST");
      }
    },
    last() {
      if (!this.isLast) {
        this.$store.dispatch("game/LAST");
      }
    },
    undo() {
      if (this.canUndo) {
        this.$store.dispatch("game/DELETE_PLY", this.lastUnsentPly.id);
      }
    },
    undoOrAskTakbot() {
      if (this.canUndo) {
        this.undo();
      } else if (this.canUndoSent) {
        const count = this.syncedPlyCount;
        this.confirm("Undo", "confirm.undoMove", () => {
          // The opponent may have answered the move since then
          if (this.canUndoSent && this.syncedPlyCount === count) {
            this.askTakbot("undo", "UNDO_MOVE");
          }
        });
      }
    },
    draw() {
      if (!this.canDraw) {
        return;
      }
      if (this.drawOffer === "theirs") {
        this.confirm("Accept Draw", "confirm.acceptDraw", () => {
          // A move since then has ended the offer
          if (this.drawOffer === "theirs") {
            this.askTakbot("draw", "OFFER_DRAW");
          }
        });
      } else if (this.drawOffer === "mine") {
        this.confirm("Withdraw Draw Offer", "confirm.withdrawDraw", () => {
          // It may have been accepted or ended since then, and asking again
          // would make a new offer
          if (this.drawOffer === "mine") {
            this.askTakbot("draw", "OFFER_DRAW");
          }
        });
      } else if (this.playsBothSeats) {
        // takBot ends the game at once
        this.confirm("Offer Draw", "confirm.acceptDraw", () =>
          this.askTakbot("draw", "OFFER_DRAW")
        );
      } else {
        this.confirm("Offer Draw", "confirm.offerDraw", () => {
          // If the opponent has offered one since then, this would accept it
          if (this.canDraw && !this.drawOffer) {
            this.askTakbot("draw", "OFFER_DRAW");
          }
        });
      }
    },
    // Ask takBot to act. The button of the request's type is busy until takBot
    // has answered and the game shows what that request does, which can arrive
    // a moment later. Other changes, like a move by the opponent, leave it busy
    async askTakbot(type, action) {
      if (this.busy) {
        return;
      }
      const count = this.syncedPlyCount;
      const isWithdrawing = type === "draw" && this.drawOffer === "mine";
      const isReflected = () =>
        this.hasEnded ||
        (type === "draw" && (this.drawOffer === "mine") !== isWithdrawing) ||
        (type === "undo" && this.syncedPlyCount < count);
      clearTimeout(this.busyTimer);
      this.busy = type;
      try {
        await this.$store.dispatch(`online/${action}`);
      } catch (error) {
        // Shown by the action
        this.settle();
        return;
      }
      if (isReflected()) {
        this.settle();
      } else {
        this.isReflected = isReflected;
        this.busyTimer = setTimeout(this.settle, 5000);
      }
    },
    settle() {
      clearTimeout(this.busyTimer);
      this.isReflected = null;
      this.busy = null;
    },
    // Settle an answered request to takBot once the game shows its outcome
    checkOutcome() {
      if (this.isReflected && this.isReflected()) {
        this.settle();
      }
    },
    // `onOk` acts only on the game on screen as the question was asked
    confirm(title, message, onOk) {
      const id = this.$store.state.game.config.id;
      this.$q
        .dialog({
          title: this.$t(title),
          message: this.$t(message),
          color: "primary",
          cancel: true,
          persistent: true,
        })
        .onOk(() => {
          if (this.$store.state.game.config.id === id) {
            onOk();
          }
        });
    },
    resign() {
      if (this.canResign) {
        this.confirm("Resign", "confirm.resign", () =>
          this.askTakbot("resign", "RESIGN")
        );
      }
    },
    // Switch Auto-send on or off, saying which it now is
    toggleSendMode(isContextMenu) {
      if (isContextMenu === true && Date.now() - this.sendTouched < 2000) {
        // A long-press can end in a click; don't let it switch back or send
        clearTimeout(this.toggledTimer);
        this.justToggled = true;
        this.toggledTimer = setTimeout(() => {
          this.justToggled = false;
        }, 1000);
      }
      const isAutoSend = !this.isAutoSend;
      this.$store.dispatch("ui/SET_UI", [
        "onlineSendMode",
        isAutoSend ? "auto" : "submit",
      ]);
      this.$store.dispatch("ui/NOTIFY", {
        id: "send-mode",
        icon: isAutoSend ? "auto_send" : "send_later",
        message: `${this.$t("Auto-send")}: ${this.$t(
          isAutoSend ? "On" : "Off"
        )}`,
        caption: this.$t(isAutoSend ? "hint.autoSendOn" : "hint.autoSendOff"),
        timeout: 2500,
      });
    },
    submit() {
      if (this.canSubmit) {
        this.$store.dispatch("online/SEND_PLY");
      }
    },
    touchSend() {
      this.sendTouched = Date.now();
      this.vibrate();
    },
    sendOrToggle() {
      if (this.justToggled) {
        return;
      }
      if (this.canSubmit) {
        this.submit();
      } else if (!this.isSending) {
        this.toggleSendMode();
      }
    },
  },
  watch: {
    hasEnded() {
      this.checkOutcome();
    },
    drawOffer() {
      this.checkOutcome();
    },
    syncedPlyCount() {
      this.checkOutcome();
    },
  },
  beforeDestroy() {
    clearTimeout(this.busyTimer);
    clearTimeout(this.toggledTimer);
  },
};
</script>

<style lang="scss">
.gameplay-controls {
  .q-btn.disabled {
    opacity: 0.3 !important;
  }

  .row {
    max-width: 500px;
    margin: 0 auto;
  }

  // Every button shares the width, so none is pushed off a narrow screen
  .q-btn-group {
    width: 100%;
  }
  .q-btn {
    flex: 1 1 0;
    min-width: 0;
    padding-left: 0;
    padding-right: 0;
  }
}
</style>
