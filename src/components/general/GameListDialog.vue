<template>
  <large-dialog
    ref="dialog"
    content-class="game-list-dialog"
    width="800px"
    v-bind="$attrs"
    v-on="$listeners"
  >
    <template v-slot:header>
      <dialog-header :icon="icon" :title="title">
        <template v-slot:buttons>
          <slot name="buttons" />
        </template>
      </dialog-header>

      <q-btn-toggle
        v-if="$q.screen.width >= 440"
        class="game-list-tabs highlight no-border-radius"
        :value="tab"
        @input="$emit('update:tab', $event)"
        :options="tabs"
        :ripple="false"
        :stack="isTall"
        spread
        flat
      />
      <ListSelect
        v-else
        class="game-list-tabs"
        :value="tab"
        @input="$emit('update:tab', $event)"
        :options="tabs"
        :dark="$store.state.ui.theme.accentDark"
        filled
        square
      />

      <q-toolbar class="q-px-none">
        <slot name="toolbar" />

        <q-space />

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

      <q-linear-progress
        v-show="listLoading"
        class="game-list-progress"
        track-color="transparent"
        indeterminate
      />
    </template>

    <div class="game-list-body bg-ui fit column no-wrap">
      <slot />
    </div>

    <template v-slot:footer>
      <q-separator />

      <message-output :error="error" />

      <q-card-actions align="right">
        <div v-if="selectedCount">
          {{ $tc("n_games", selectedCount) }}
        </div>
        <q-space />
        <q-btn :label="$t('Cancel')" color="primary" flat v-close-popup />
        <q-btn
          @click="$emit('ok')"
          :label="$t('OK')"
          :loading="loading"
          :disable="!selectedCount"
          :flat="!selectedCount"
          color="primary"
        />
      </q-card-actions>
    </template>
  </large-dialog>
</template>

<script>
import ListSelect from "../controls/ListSelect.vue";
import resting from "../../utils/restingHeight";

/**
 * A dialog that lists games to open, as cards or as a table: a title bar,
 * tabs, a toolbar, the list, and a footer. Only the list (the default slot)
 * changes between cards and table, so nothing else moves.
 *
 * The list's own q-table has the class `game-list-table`, and `cards` when
 * it isn't shown as a table.
 */
export default {
  name: "GameListDialog",
  components: { ListSelect },
  props: {
    icon: String,
    title: String,
    // [{ value, icon, label }]
    tabs: Array,
    // .sync
    tab: String,
    // .sync
    tableView: Boolean,
    // The list is loading
    listLoading: Boolean,
    // The selected games are being opened
    loading: Boolean,
    selectedCount: Number,
    error: String,
  },
  computed: {
    // Tall enough to stack the tabs' icons on their labels
    isTall() {
      return resting.height > 400;
    },
  },
  methods: {
    hide() {
      this.$refs.dialog.hide();
    },
  },
};
</script>

<style lang="scss">
.game-list-dialog {
  // The list scrolls inside the dialog's page, under a header that stays put
  .q-layout {
    > .absolute-full > .scroll {
      height: 100%;
      overflow: hidden;
    }

    &,
    .q-page-container {
      position: absolute;
      top: 0;
      bottom: 0;
      left: 0;
      right: 0;
    }
  }

  .q-page-container {
    display: flex;
    overflow: hidden !important;
  }

  .game-list-progress {
    position: absolute;
    height: 2px;
    bottom: 0;
  }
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
