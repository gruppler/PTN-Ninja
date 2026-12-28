<template>
  <span
    class="ptn ply"
    :class="{
      selected: isSelected,
      other: !isInBranch,
      unsent: isUnsent,
      unsynced: isUnsynced,
      'off-record': isUnsent || isUnsynced,
    }"
    v-if="ply"
    :data-ply-id="ply.id"
    :data-tps-after="tpsAfterValue || undefined"
    :data-tps="tps || undefined"
    :data-plies="pliesJson || undefined"
    :data-ply-text="ply.text"
    :data-note="userNoteHtml || undefined"
    :data-annotations="annotationsJson || undefined"
  >
    <q-chip
      @click="select(ply, isSelected ? !isDone : true)"
      :color="ply.color === 1 ? 'player1' : 'player2'"
      :dark="theme[`player${ply.color}Dark`]"
      :outline="!isDone"
      :clickable="!noClick"
      v-ripple="false"
      :key="ply.id"
      square
      dense
      v-on="$listeners"
    >
      <span class="ply" :class="'color' + ply.color">
        <span class="pieceCount" v-if="displayPieceCount">{{
          displayPieceCount
        }}</span>
        <span class="specialPiece" v-if="ply.specialPiece">{{
          ply.specialPiece
        }}</span>
        <span class="square">{{ ply.column + ply.row }}</span>
        <span class="direction" v-if="ply.direction">{{ ply.direction }}</span>
        <span class="distribution" v-if="ply.minDistribution">{{
          ply.minDistribution
        }}</span>
        <span class="wallSmash" v-if="ply.wallSmash">{{ ply.wallSmash }}</span>
        <span class="evaluation" v-if="displayEvaluation">{{
          displayEvaluation
        }}</span>

        <slot />
      </span>
      <q-btn
        v-if="!noBranches && showBranchButton"
        @click.stop="handleBranchButton"
        :icon="
          inlineBranches
            ? isCollapsed
              ? 'arrow_drop_down'
              : 'arrow_drop_up'
            : 'arrow_drop_down'
        "
        size="md"
        flat
        dense
      >
        <BranchMenu
          v-if="!inlineBranches && hasBranches"
          @select="selectBranch"
          :branches="branches"
          v-model="menu"
        />
      </q-btn>
      <q-badge
        v-if="hasUserNotes || annotationsJson"
        class="note-badge"
        floating
      />
    </q-chip>
    <q-btn
      v-if="isSendFailed"
      class="send-failed"
      @click.stop="retrySend"
      icon="send_failed"
      color="negative"
      size="sm"
      flat
      dense
      round
    >
      <hint>{{ $t("Retry") }}</hint>
    </q-btn>
    <Result
      v-if="displayResult && !noResult"
      :result="displayResult"
      :done="isDone"
      @click.left.prevent.native="select(ply, isSelected ? !isDone : true)"
      @click.right.prevent.native="select(ply, false)"
      clickable
    />
  </span>
</template>

<script>
import BranchMenu from "../controls/BranchMenu";
import Result from "./Result";

import { isBoolean } from "lodash";
import { USER_NOTE_PREFIX } from "../../Game/PTN/Comment";
import inlineMarkdown from "../../utils/inlineMarkdown";
import { computePlyEvalSuffix } from "../../utils/evalDisplaySource";

import settled from "../../mixins/settled";

// What follows the position, or changes with any of the game's plies
const SETTLED = {
  isBranchParent() {
    if (!this.hasBranches) {
      return false;
    }
    const first =
      this.branches && this.branches.length ? this.branches[0] : null;
    return Boolean(first && first.id === this.ply.id);
  },
  // In a live PlayTak game, any ply that isn't one of the synced main-line
  // plies is a scratch move, not one that has been played: on the main
  // line past the live position, or in any branch
  isUnsynced() {
    const config = this.$store.state.game.config;
    if (!this.ply || !config || !config.playtakLive || !config.playtakID) {
      return false;
    }
    // Depend on the count so this updates as live moves arrive
    const synced = config.playtakSyncedMainline;
    const ply = this.ply;
    if (ply.text === "--" || synced === undefined) {
      return false;
    }
    const stored = this.ptn.allPlies[ply.id];
    if (!stored || stored.text !== ply.text) {
      return false;
    }
    return !this.$store.getters["game/isProtectedMainlinePly"](ply.id);
  },
  isSelected() {
    return isBoolean(this.selected)
      ? this.selected
      : Boolean(this.ply) && this.position.plyID === this.ply.id;
  },
  isInBranch() {
    return Boolean(this.ply) && this.branchPlyIDs.has(this.ply.id);
  },
  isDone() {
    return isBoolean(this.done)
      ? this.done
      : !this.ply
      ? false
      : this.position.plyID === this.ply.id
      ? this.position.plyIsDone
      : this.isInBranch && this.position.plyIndex > this.ply.index;
  },
  displayEvaluation() {
    if (!this.ply) return null;

    // In embed mode the analysis module isn't registered; fall back to the
    // pure helper which still renders tak/tinue and manual ?/! marks.
    const getSuffix = this.$store.getters["analysis/plyEvalSuffix"];
    const suffix = getSuffix
      ? getSuffix(this.ply)
      : computePlyEvalSuffix(this.ply, {});
    return suffix || null;
  },
};

export default {
  name: "Ply",
  components: { BranchMenu, Result },
  inject: {
    branchUI: {
      default: null,
    },
  },
  props: {
    ply: Object,
    inlineBranches: Boolean,
    noBranches: Boolean,
    noClick: Boolean,
    noResult: Boolean,
    tpsAfter: {
      type: String,
      default: null,
    },
    tps: {
      type: String,
      default: null,
    },
    plies: {
      type: Array,
      default: null,
    },
    done: {
      type: Boolean,
      default: null,
    },
    selected: {
      type: Boolean,
      default: null,
    },
  },
  data() {
    return {
      menu: false,
    };
  },
  mixins: [settled(SETTLED)],
  computed: {
    tpsAfterValue() {
      return this.tpsAfter || this.ply.tpsAfter;
    },
    pliesJson() {
      return this.plies ? JSON.stringify(this.plies) : null;
    },
    theme() {
      return this.$store.state.ui.theme;
    },
    showAllBranches() {
      return this.$store.state.ui.showAllBranches;
    },
    position() {
      return this.$store.state.game.position;
    },
    ptn() {
      return this.$store.state.game.ptn;
    },
    branches() {
      return Object.freeze(
        this.ply.branches.map((id) => this.ptn.allPlies[id])
      );
    },
    hasBranches() {
      return Boolean(
        this.ply && this.ply.branches && this.ply.branches.length > 1
      );
    },
    showBranchButton() {
      if (!this.hasBranches) {
        return false;
      }
      return this.inlineBranches ? this.isBranchParent : true;
    },
    useBranchMenu() {
      return !this.inlineBranches;
    },
    isCollapsed() {
      if (!this.inlineBranches) {
        return false;
      }
      if (!this.branchUI || !this.branchUI.isExpanded) {
        return true;
      }
      return !this.branchUI.isExpanded(this.ply);
    },
    branchPlyIDs() {
      const plies = this.ptn.branchPlies;
      const ids = new Set();
      for (let i = 0; i < plies.length; i++) {
        ids.add(plies[i].id);
      }
      return ids;
    },
    // A ply of an online game that isn't on the server
    isUnsent() {
      const config = this.$store.state.game.config;
      if (
        !config ||
        !config.isOnline ||
        !this.$store.state.online ||
        !this.$store.getters["online/isCurrentGame"]
      ) {
        return false;
      }
      // Only the current game's own plies, not previews of other positions
      const gamePly = this.ptn.allPlies[this.ply.id];
      return Boolean(
        !this.tps &&
          !this.plies &&
          gamePly &&
          gamePly.text === this.ply.text &&
          !this.$store.getters["online/isSyncedPly"](this.ply.id)
      );
    },
    // My next move, which the server refused
    isSendFailed() {
      if (!this.isUnsent) {
        return false;
      }
      const unsentPly = this.$store.getters["online/unsentPly"];
      return Boolean(
        unsentPly &&
          unsentPly.id === this.ply.id &&
          this.$store.getters["online/sendStatus"](
            this.$store.getters["online/syncedPlyCount"]
          ) === "failed"
      );
    },
    // A ply's own result, or the server's result of an ended online game on
    // its last main-line ply, which is where a resignation shows
    displayResult() {
      if (this.ply.result) {
        return this.ply.result.text;
      }
      if (
        this.tps ||
        this.plies ||
        !this.$store.getters["online/isCurrentGame"]
      ) {
        return "";
      }
      const result = this.$store.getters["online/result"];
      const ids = this.$store.getters["online/syncedPlyIDs"];
      return result && ids.length && ids[ids.length - 1] === this.ply.id
        ? result
        : "";
    },
    userNotes() {
      const allNotes = this.$store.state.game.comments.notes;
      const notes = allNotes[this.ply.id];
      if (!notes) return [];
      return notes.filter(
        (n) =>
          n.evaluation === null &&
          n.pv === null &&
          n.pvAfter === null &&
          n.clock1 === null &&
          n.clock2 === null &&
          !n.annotation
      );
    },
    hasUserNotes() {
      return this.userNotes.length > 0;
    },
    // The highlights and arrows drawn on the position after this ply, as
    // JSON for the ply preview, or null
    annotationsJson() {
      const annotations = this.$store.state.game.comments.annotations;
      const annotation = annotations && annotations[this.ply.id];
      if (!annotation) return null;
      const { squares, arrows } = annotation;
      return Object.keys(squares).length || arrows.length
        ? JSON.stringify({ squares, arrows })
        : null;
    },
    userNoteText() {
      return this.userNotes
        .map((n) =>
          n.message.startsWith(USER_NOTE_PREFIX)
            ? n.message.slice(USER_NOTE_PREFIX.length)
            : n.message
        )
        .join("\n");
    },
    userNoteHtml() {
      if (!this.hasUserNotes) return null;
      return inlineMarkdown(this.userNoteText);
    },
    displayPieceCount() {
      if (
        this.ply &&
        !this.ply.minPieceCount &&
        this.ply.player === 1 &&
        this.ply.linenum &&
        this.ply.linenum.number === 1 &&
        this.$store.state.game.config.openingDoubleBlackStack
      ) {
        return "2";
      }
      return this.ply ? this.ply.minPieceCount : null;
    },
  },
  methods: {
    select(ply, isDone = this.position.plyIsDone) {
      if (this.noClick || this.$store.state.ui.disableNavigation) {
        return;
      }
      this.$store.dispatch("game/GO_TO_PLY", { plyID: ply.id, isDone });
    },
    retrySend() {
      this.$store.dispatch("online/SEND_PLY");
    },
    selectBranch(ply) {
      if (!this.$store.state.ui.disableNavigation) {
        this.$store.dispatch("game/SET_TARGET", ply);
      }
    },
    handleBranchButton() {
      if (this.inlineBranches) {
        this.toggleCollapse();
      }
    },
    toggleCollapse() {
      if (!this.branchUI || !this.branchUI.toggle) {
        return;
      }
      this.branchUI.toggle(this.ply);
    },
    captureFocus(event) {
      console.log(event);
    },
  },
  watch: {
    menu(isOpen) {
      this.$store.commit("ui/SET_BRANCH_MENU_OPEN", isOpen);
    },
  },
};
</script>

<style lang="scss">
.ptn.ply {
  display: inline-flex;
  vertical-align: middle;
  flex-direction: row;
  align-items: center;

  // Not (yet) in the game's record: unsent online moves and PlayTak
  // scratch moves. Dimmed like plies off the current line.
  &.off-record .q-chip {
    opacity: 0.5;
  }
}

.q-chip {
  font-size: inherit;
  &:not(.q-chip--outline) {
    border: 1px solid;
    &.bg-player1 {
      border-color: var(--q-color-player1);
    }
    &.bg-player2 {
      border-color: var(--q-color-player2);
    }
  }
  .ptn.ply.selected & {
    box-shadow: 0 0 0 2px var(--q-color-primary);
    body.desktop &.q-chip--clickable:focus {
      box-shadow: $shadow-1, 0 0 0 2px var(--q-color-primary);
    }
  }
  .q-btn {
    margin-right: -0.7em;
  }
}

.ply {
  font-family: "Source Code Pro";
  font-weight: bold;

  .note-badge {
    top: -3px;
  }

  // Each part in the theme's colour for it on the chip's surface: a played
  // ply's is its player's colour, any other the panel (utils/ptnColors.js)
  $parts: (
    "pieceCount": "Count",
    "specialPiece": "Special",
    "direction": "Count",
    "distribution": "Drops",
    "wallSmash": "Special",
    "evaluation": "Special",
  );
  .q-chip {
    @each $part, $role in $parts {
      .#{$part} {
        color: var(--q-color-ptn#{$role}Panel);
      }
    }
    @each $player in (1, 2) {
      &.bg-player#{$player} {
        @each $part, $role in $parts {
          .#{$part} {
            color: var(--q-color-ptn#{$role}#{$player});
          }
        }
      }
    }

    // Not played yet, the square in its player's colour on the panel, with
    // a glow of the other text colour so it reads on any panel; as wide as
    // the theme has it, and none at 0
    &.q-chip--outline {
      $blur: calc(var(--ptn-shadow) * 1em);
      body.ptnShadow.player1Dark & .ply.color1 .square,
      body.ptnShadow.player2Dark & .ply.color2 .square {
        text-shadow: 0 0 $blur var(--q-color-textLight);
      }
      body.ptnShadow:not(.player1Dark) & .ply.color1 .square,
      body.ptnShadow:not(.player2Dark) & .ply.color2 .square {
        text-shadow: 0 0 $blur var(--q-color-textDark);
      }
    }
  }
}
</style>
