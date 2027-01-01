<template>
  <div class="online-games game-list-body column no-wrap">
    <div
      class="online-header bg-accent"
      :class="{ 'game-list-header': isDiscord }"
    >
      <q-toolbar class="q-px-none">
        <q-btn-toggle
          class="online-place no-border-radius"
          :value="place"
          @input="$emit('update:place', $event)"
          :options="places"
          :ripple="false"
          toggle-color="primary"
          :padding="placePadding"
          no-caps
          unelevated
          stretch
        >
          <template v-for="{ slot, name } in places" v-slot:[slot]>
            <hint v-if="isNarrow" :key="slot">{{ name }}</hint>
          </template>
        </q-btn-toggle>

        <q-space />

        <q-btn
          v-if="isDiscord"
          @click="$emit('new')"
          class="online-new"
          :padding="buttonPadding"
          icon="add"
          :label="$q.screen.xs ? undefined : $t('New Game')"
          :aria-label="$t('New Game')"
          stretch
          flat
        >
          <hint v-if="$q.screen.xs">{{ $t("New Game") }}</hint>
        </q-btn>

        <q-btn
          v-if="!isSeeks"
          @click="toggleSelecting"
          class="online-select"
          :padding="buttonPadding"
          :class="{ 'text-primary': selecting }"
          icon="select_multiple"
          :aria-label="$t('Select Several')"
          :aria-pressed="String(selecting)"
          stretch
          flat
        >
          <hint>{{ $t("Select Several") }}</hint>
        </q-btn>

        <q-btn
          @click="$emit('update:tableView', !tableView)"
          class="game-list-view"
          :padding="buttonPadding"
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
        v-show="isLoading || isOpening"
        class="game-list-progress"
        track-color="transparent"
        indeterminate
      />
    </div>

    <SeekList
      v-if="isSeeks"
      :table-view="tableView"
      @update:loading="isLoading = $event"
    />
    <GameTable
      v-else-if="isDiscord"
      :filter="currentFilter"
      :pick-default="!validFilter"
      :table-view="tableView"
      :selecting.sync="selecting"
      :selected-ids="selected"
      @open="$emit('open', [$event.config.id])"
      @select="select($event.config.id)"
      @listed="keepListed"
      @update:loading="isLoading = $event"
      @default-filter="setDefaultFilter"
    />
    <PlayTakGames
      v-else
      ref="playtak"
      :filter="currentFilter"
      :table-view="tableView"
      :selecting.sync="selecting"
      :selected-ids="selected"
      @open="$emit('open', $event)"
      @select="select"
      @listed="keepListed"
      @update:loading="isLoading = $event"
    />
  </div>
</template>

<script>
import GameTable from "./GameTable";
import PlayTakGames from "./PlayTakGames";
import SeekList from "./SeekList";
import resting from "../../utils/restingHeight";

/**
 * The games played online, in the place chosen, as cards or as a table. Only
 * the list scrolls, and only it changes between cards and table.
 *
 * The list's own q-table has the class `game-list-table`, and `cards` when
 * it isn't shown as a table.
 *
 * `open` gives the games to open: Discord's by their ids, PlayTak's as
 * PlayTakGames gives them. A click on a row opens one; while selecting, it
 * ticks rows, which `openSelected` opens together.
 *
 * Discord's Open filter lists seeks instead: no games, so none to open or tick.
 */
export default {
  name: "OnlineGames",
  components: { GameTable, PlayTakGames, SeekList },
  props: {
    // .sync: "discord" or "playtak"
    place: String,
    // .sync: which of its games, if that's been chosen
    filter: String,
    // .sync: a table with a column for each detail
    tableView: Boolean,
    // A game is being opened
    isOpening: Boolean,
  },
  data() {
    return {
      isLoading: false,
      // A click ticks a row instead of opening it
      selecting: false,
      // The ids of the ticked games, the last ticked last
      selected: [],
    };
  },
  computed: {
    isDiscord() {
      return this.place !== "playtak";
    },
    places() {
      return [
        { value: "discord", name: this.$t("Discord") },
        { value: "playtak", name: this.$t("PlayTak") },
      ].map(({ value, name }) => ({
        value,
        name,
        slot: value,
        icon: value,
        label: this.isNarrow ? undefined : name,
        attrs: { "aria-label": name },
      }));
    },
    // Too narrow for the places' names beside buttons large enough to tap
    isNarrow() {
      return this.$q.screen.width < 360;
    },
    // As wide as the other buttons without the names
    placePadding() {
      return this.$q.screen.xs && !this.isNarrow ? "xs sm" : this.buttonPadding;
    },
    // 48px wide with their icon
    buttonPadding() {
      return this.$q.screen.xs ? "xs 12px" : undefined;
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
        ...(this.isDiscord
          ? [{ value: "open", icon: "players", label: this.$t("Open") }]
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
    // Games put up for anyone to take are listed, not games being played
    isSeeks() {
      return this.isDiscord && this.currentFilter === "open";
    },
    // (those ticked in the other filters stay so, for when they're shown again)
    openableCount() {
      return this.isSeeks ? 0 : this.selected.length;
    },
    // Tall enough to say what the place is, and to stack the tabs' icons on
    // their labels
    isTall() {
      return resting.height > 400;
    },
  },
  watch: {
    place() {
      this.endSelecting();
    },
    // PlayTak's ongoing and finished games are opened differently, so can't be
    // opened together
    currentFilter() {
      if (!this.isDiscord) {
        this.endSelecting();
      }
    },
    openableCount: {
      handler(count) {
        this.$emit("update:selectedCount", count);
      },
      immediate: true,
    },
  },
  created() {
    // The filter each ticked game was ticked in, by its id
    this.tickedIn = {};
  },
  methods: {
    setDefaultFilter(filter) {
      if (!this.validFilter) {
        this.$emit("update:filter", filter);
      }
    },
    endSelecting() {
      this.selecting = false;
      this.selected = [];
    },
    toggleSelecting() {
      if (this.selecting) {
        this.endSelecting();
      } else {
        this.selecting = true;
      }
    },
    // Tick or untick a game
    select(id) {
      if (this.selected.includes(id)) {
        this.untick([id]);
      } else {
        this.tickedIn[id] = this.currentFilter;
        this.selected.push(id);
      }
    },
    // Unticking the last one ends selecting
    untick(ids) {
      const kept = this.selected.filter((id) => !ids.includes(id));
      if (kept.length === this.selected.length) {
        return;
      }
      if (kept.length) {
        this.selected = kept;
      } else {
        this.endSelecting();
      }
    },
    // A game that has left the list it was ticked in can't be seen or unticked
    // there, so it isn't kept
    keepListed(ids) {
      this.untick(
        this.selected.filter(
          (id) => this.tickedIn[id] === this.currentFilter && !ids.includes(id)
        )
      );
    },
    // The one ticked last becomes the current game
    openSelected() {
      if (!this.selected.length) {
        return;
      }
      if (this.isDiscord) {
        // Opened in turn, so the last is the one shown
        this.$emit("open", [...this.selected]);
      } else {
        // PlayTak's are loaded together, and the first is shown
        this.$refs.playtak.open([...this.selected].reverse());
      }
    },
  },
};
</script>

<style lang="scss">
// Not as tall as all its rows as it slides away from a dialog that has shrunk
.online-games {
  max-height: 100vh;
  // The layers below are the list's own, under the dialog's header and footer
  isolation: isolate;
}

// (over PlayTak's own rows, which its shadow would otherwise fall across)
.online-header {
  position: relative;
  z-index: 4;
}

// The last of what stays put above the list: it casts the shadow that the
// dialog's own header does, over what's stuck to the top of the list
.game-list-header {
  position: relative;
  box-shadow: $shadow-3;
  &:not(.online-header) {
    z-index: 3;
  }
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

  // What the list says when it's empty (GameListMessage), over its middle
  .q-table__bottom--nodata {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    justify-content: center;
    padding: 48px 16px 16px;
    border-top: 0;
    font-size: inherit;
    text-align: center;
    pointer-events: none;
  }

  tr.active *,
  tr.selected * {
    color: var(--q-color-primary);
  }

  &.cards {
    thead {
      display: none;
    }
    .q-table__bottom--nodata {
      padding-top: 16px;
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
