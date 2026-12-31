<template>
  <q-btn
    v-shortkey="branchControls"
    @shortkey.native="branchKey"
    :disable="isDisabled"
    :color="fg"
    icon="branch"
    v-bind="$attrs"
    v-ripple="false"
  >
    <BranchMenu
      ref="branchMenu"
      v-model="branchMenu"
      @select="selectBranch"
      :branches="branches"
      selected-played
    />
    <hint v-if="branches.length >= 2 && !plyInProgress">
      {{ $tc("Branches", branches.length) }}
    </hint>
  </q-btn>
</template>

<script>
import BranchMenu from "./BranchMenu";

import { pick } from "lodash";
import { HOTKEYS } from "../../keymap";

const BRANCH_KEYS = [
  "branchMenu",
  "prevBranch",
  "nextBranch",
  "parentBranch",
  "lastChildBranch",
  "parentMainBranch",
];

export default {
  name: "BranchMenuButton",
  components: { BranchMenu },
  data() {
    return {
      branchMenu: false,
      branchControls: pick(HOTKEYS.CONTROLS, BRANCH_KEYS),
    };
  },
  computed: {
    branches() {
      return this.$store.state.game.ptn.branchMenu;
    },
    fg() {
      return this.$store.state.ui.theme.isDark ? "textLight" : "textDark";
    },
    plyInProgress() {
      return this.$store.state.game.selected.pieces.length !== 0;
    },
    isDisabled() {
      return this.branches.length < 2 || this.plyInProgress;
    },
    branchIndex() {
      return this.$refs.branchMenu ? this.$refs.branchMenu.selected : 0;
    },
  },
  methods: {
    selectBranch(ply) {
      this.$store.dispatch("game/SET_TARGET", ply);
      this.$store.dispatch("game/GO_TO_PLY", { plyID: ply.id, isDone: true });
    },
    branchKey({ srcKey }) {
      // Without branches there may still be a main line to go back to
      if (
        this.isDisabled &&
        (srcKey !== "parentMainBranch" || this.plyInProgress)
      ) {
        return;
      }
      if (srcKey === "branchMenu") {
        this.branchMenu = !this.branchMenu;
        return;
      }
      switch (srcKey) {
        case "prevBranch":
        case "nextBranch":
        case "parentBranch":
        case "lastChildBranch":
        case "parentMainBranch":
          this[srcKey]();
          break;
      }
    },
    parentBranch() {
      this.$store.dispatch("game/PARENT_BRANCH");
    },
    lastChildBranch() {
      this.$store.dispatch("game/LAST_CHILD_BRANCH");
    },
    parentMainBranch() {
      this.$store.dispatch("game/PARENT_MAIN_BRANCH");
    },
    prevBranch() {
      if (this.branchMenu && this.branches.length && this.branchIndex > 0) {
        const targetPly = this.branches[this.branchIndex - 1];
        this.selectBranch(targetPly);
        return;
      }
      this.$store.dispatch("game/PREV_BRANCH");
    },
    nextBranch() {
      if (
        this.branchMenu &&
        this.branches.length &&
        this.branchIndex < this.branches.length - 1
      ) {
        const targetPly = this.branches[this.branchIndex + 1];
        this.selectBranch(targetPly);
        return;
      }
      this.$store.dispatch("game/NEXT_BRANCH");
    },
  },
};
</script>
