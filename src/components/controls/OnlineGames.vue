<template>
  <div class="online-games game-list-body column no-wrap">
    <div class="online-header bg-accent relative-position">
      <q-toolbar class="q-px-none">
        <q-btn-toggle
          class="online-place no-border-radius"
          :value="place"
          @input="$emit('update:place', $event)"
          :options="places"
          :ripple="false"
          toggle-color="primary"
          no-caps
          unelevated
          stretch
        />

        <q-space />

        <q-btn
          v-if="isDiscord"
          @click="$emit('new')"
          class="online-new"
          icon="add"
          :label="$q.screen.xs ? undefined : $t('New Game')"
          :aria-label="$t('New Game')"
          stretch
          flat
        >
          <hint v-if="$q.screen.xs">{{ $t("New Game") }}</hint>
        </q-btn>

        <q-btn
          @click="$emit('update:tableView', !tableView)"
          class="game-list-view"
          :icon="tableView ? 'list' : 'table'"
          stretch
          flat
        >
          <hint>{{ $t(tableView ? "List View" : "Table View") }}</hint>
        </q-btn>
      </q-toolbar>

      <!-- (a short screen's room is for the list) -->
      <div v-if="isTall" class="online-about text-caption q-px-md q-py-sm">
        {{ $t(isDiscord ? "hint.discordGames" : "hint.playtakGames") }}
      </div>

      <q-btn-toggle
        class="game-list-tabs no-border-radius"
        :value="currentFilter"
        @input="$emit('update:filter', $event)"
        :options="tabs"
        :ripple="false"
        :stack="isTall"
        toggle-color="primary"
        spread
        unelevated
      />

      <q-linear-progress
        v-show="isLoading"
        class="game-list-progress"
        track-color="transparent"
        indeterminate
      />
    </div>

    <GameTable
      v-if="isDiscord"
      v-model="selected"
      :filter="currentFilter"
      :pick-default="!validFilter"
      :table-view="tableView"
      @update:loading="isLoading = $event"
      @default-filter="setDefaultFilter"
    />
    <PlayTakGames
      v-else
      v-model="selected"
      :filter="currentFilter"
      :table-view="tableView"
      @update:loading="isLoading = $event"
      @submit="open"
    />
  </div>
</template>

<script>
import GameTable from "./GameTable";
import PlayTakGames from "./PlayTakGames";
import resting from "../../utils/restingHeight";

/**
 * The games played online, in the place chosen, as cards or as a table. Only
 * the list scrolls, and only it changes between cards and table.
 *
 * The list's own q-table has the class `game-list-table`, and `cards` when
 * it isn't shown as a table.
 */
export default {
  name: "OnlineGames",
  components: { GameTable, PlayTakGames },
  props: {
    // .sync: "discord" or "playtak"
    place: String,
    // .sync: which of its games, if that's been chosen
    filter: String,
    // .sync: a table with a column for each detail
    tableView: Boolean,
  },
  data() {
    return {
      isLoading: false,
      // The games to open
      selected: [],
    };
  },
  computed: {
    isDiscord() {
      return this.place !== "playtak";
    },
    places() {
      return [
        { value: "discord", icon: "discord", label: this.$t("Discord") },
        { value: "playtak", icon: "playtak", label: this.$t("PlayTak") },
      ];
    },
    // Mine is for a Discord account, which has games of its own
    hasMine() {
      return Boolean(
        this.isDiscord && this.$store.state.online.user?.discordId
      );
    },
    tabs() {
      return [
        ...(this.hasMine
          ? [{ value: "mine", icon: "account", label: this.$t("Mine") }]
          : []),
        { value: "ongoing", icon: "ongoing", label: this.$t("Ongoing") },
        { value: "recent", icon: "recent", label: this.$t("Recent") },
      ];
    },
    // The filter chosen, if there is such a one. Mine stands until it's known
    // whether there is one
    validFilter() {
      return this.tabs.some((tab) => tab.value === this.filter) ||
        (this.isDiscord &&
          this.filter === "mine" &&
          !this.$store.getters["online/isKnown"])
        ? this.filter
        : null;
    },
    currentFilter() {
      return this.validFilter || "ongoing";
    },
    // Tall enough to say what the place is, and to stack the tabs' icons on
    // their labels
    isTall() {
      return resting.height > 400;
    },
  },
  watch: {
    place() {
      this.selected = [];
    },
    selected: {
      handler(selected) {
        this.$emit("update:selectedCount", selected.length);
      },
      immediate: true,
    },
  },
  methods: {
    setDefaultFilter(filter) {
      if (!this.validFilter) {
        this.$emit("update:filter", filter);
      }
    },
    open() {
      if (this.selected.length) {
        this.$emit("open", this.selected);
      }
    },
  },
};
</script>

<style lang="scss">
// Not as tall as all its rows as it slides away from a dialog that has shrunk
.online-games {
  max-height: 100vh;
}

.game-list-progress {
  position: absolute;
  height: 2px;
  bottom: 0;
}

.game-list-body {
  flex: 1 1 auto;
  min-height: 0;
}

.game-list-table {
  // Sized by flex rather than `height: 100%`, which iOS Safari does not
  // reliably resolve through a `min-height: 0` flex ancestor.
  flex: 1 1 auto;
  min-height: 0;

  .q-table__middle {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    background-color: var(--q-color-ui);
    -webkit-overflow-scrolling: touch;
  }

  thead tr th {
    position: sticky;
    top: 0;
    z-index: 1;
    background-color: var(--q-color-ui);
    // Rules between the column headers, and one line under the row, in the
    // theme's own separator color: a fixed one is invisible in half of them
    border-color: $separator-color;
    border-left-width: 1px;
    box-shadow: 0 1px 0 0 $separator-color;
    &:first-child {
      border-left-width: 0;
    }
    .body--dark & {
      border-color: $separator-dark-color;
      box-shadow: 0 1px 0 0 $separator-dark-color;
    }
  }

  tr.active *,
  tr.selected * {
    color: var(--q-color-primary);
  }

  &.cards {
    thead {
      display: none;
    }
    // As wide as the dialog: long names wrap instead of widening the list
    .q-table {
      table-layout: fixed;
    }
    td {
      white-space: normal;
      overflow-wrap: anywhere;
    }
  }
}
</style>
