<template>
  <small-dialog
    ref="dialog"
    :value="true"
    storage-key="DownloadGames"
    v-bind="$attrs"
  >
    <template v-slot:header>
      <dialog-header icon="download">{{ $t("Download") }}...</dialog-header>
    </template>

    <q-card style="width: 400px; max-width: 100%; overflow-x: hidden">
      <q-card-section>
        <q-range
          v-model="range"
          :min="0"
          :max="max"
          :step="1"
          :left-label-value="games[range.min]"
          :right-label-value="games[range.max]"
          style="max-height: calc(100vh - 196px)"
          label-always
          vertical
          markers
          snap
        />
        <div v-if="hasLocked" class="text-caption q-mt-md">
          {{ $t("hint.gameLocked") }}
        </div>
      </q-card-section>
    </q-card>

    <template v-slot:footer>
      <q-card-actions align="right">
        <div class="q-pl-md">
          {{ $tc("n_games", count) }}
        </div>
        <div class="col-grow" />
        <q-btn :label="$t('Cancel')" color="primary" flat v-close-popup />
        <q-btn
          :label="$t('OK')"
          @click="submit"
          :disable="!count"
          color="primary"
          flat
        />
      </q-card-actions>
    </template>
  </small-dialog>
</template>

<script>
import { isLockedFor } from "../Game/online";

export default {
  name: "CloseGames",
  data() {
    return {
      range: {
        min: 0,
        max: this.$store.state.game.list.length - 1,
      },
      min: 0,
    };
  },
  computed: {
    games() {
      return this.$store.state.game.list.map((game) => game.name);
    },
    max() {
      return this.games.length - 1;
    },
    // The chosen games, without the locked ones (see ui/EXPORT_PTN)
    chosen() {
      return this.$store.state.game.list.slice(
        this.range.min,
        this.range.max + 1
      );
    },
    unlocked() {
      const user = this.$store.state.online?.user;
      return this.chosen.filter((game) => !isLockedFor(game.config, user));
    },
    hasLocked() {
      return this.unlocked.length < this.chosen.length;
    },
    count() {
      return this.unlocked.length;
    },
  },
  methods: {
    close() {
      this.$refs.dialog.hide();
    },
    submit() {
      const games = this.unlocked;
      this.prompt({
        title: this.$t("Confirm"),
        message: this.$tc("confirm.downloadMultipleGames", games.length),
        success: () => {
          this.$store.dispatch("ui/EXPORT_PTN", games);
          this.close();
        },
      });
    },
  },
};
</script>
