<template>
  <!-- Sample PTN on each surface it's drawn on, in the theme's colours: plies
       played by either player, plies not played, and results. Markup as
       Ply.vue's, for its styles, without a ply behind it. -->
  <div class="ptn-preview" aria-hidden="true">
    <div class="ptn-preview-panel bg-panel">
      <div v-for="row in rows" :key="row.id" :data-ptn-preview="row.id">
        <span v-for="(ply, i) in row.plies" :key="i" class="ptn ply">
          <q-chip
            :color="'player' + ply.player"
            :dark="theme[`player${ply.player}Dark`]"
            :outline="Boolean(row.outline)"
            square
            dense
          >
            <span class="ply" :class="'color' + ply.player">
              <span v-for="(part, j) in ply.parts" :key="j" :class="part[0]">{{
                part[1]
              }}</span>
            </span>
          </q-chip>
        </span>
        <Result
          v-for="result in row.results"
          :key="result"
          :result="result"
          :done="!row.outline"
        />
      </div>
    </div>
  </div>
</template>

<script>
import Result from "./Result";

// 3c3>12*' and Sd4!, between them every part with a colour of its own
const SPREAD = [
  ["pieceCount", "3"],
  ["square", "c3"],
  ["direction", ">"],
  ["distribution", "12"],
  ["wallSmash", "*"],
  ["evaluation", "'"],
];
const WALL = [
  ["specialPiece", "S"],
  ["square", "d4"],
  ["evaluation", "!"],
];

export default {
  name: "PtnPreview",
  components: { Result },
  computed: {
    theme() {
      return this.$store.state.ui.theme;
    },
    rows() {
      const plies = (player) => [
        { player, parts: SPREAD },
        { player, parts: WALL },
      ];
      return [
        { id: "1", plies: plies(1), results: ["R-0", "F-0"] },
        { id: "2", plies: plies(2), results: ["0-R", "0-F"] },
        {
          id: "Panel",
          outline: true,
          plies: [plies(1)[0], plies(2)[1]],
          results: ["R-0", "0-F"],
        },
      ];
    },
  },
};
</script>

<style lang="scss">
.ptn-preview {
  // The panel shows the background through it
  background-color: var(--q-color-bg);
  .ptn-preview-panel {
    padding: 8px 12px;
  }
}
</style>
