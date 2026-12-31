<template>
  <GameListDialog
    ref="dialog"
    :value="true"
    icon="discord"
    :title="$tc('Discord Game', 2)"
    :tabs="tabs"
    :tab.sync="filter"
    :table-view.sync="tableView"
    :list-loading="listLoading"
    :loading="loading"
    :selected-count="selectedGames.length"
    :error="error"
    @ok="ok"
    no-backdrop-dismiss
    v-bind="$attrs"
  >
    <template v-slot:buttons>
      <q-btn icon="add" @click="add" dense flat>
        <hint>{{ $t("Create") }}</hint>
      </q-btn>
    </template>

    <template v-slot:toolbar>
      <AccountBtn stretch flat />
    </template>

    <GameTable
      v-model="selectedGames"
      :filter="filter"
      :pick-default="!routeFilter"
      :table-view="tableView"
      @update:filter="filter = $event"
      @update:loading="listLoading = $event"
      @default-filter="setDefaultFilter"
    />
  </GameListDialog>
</template>

<script>
import AccountBtn from "../components/general/AccountBtn.vue";
import GameListDialog from "../components/general/GameListDialog.vue";
import GameTable from "../components/controls/GameTable";
import { openOnlineGame } from "../utilities";

export default {
  name: "LoadOnline",
  components: { AccountBtn, GameListDialog, GameTable },
  data() {
    return {
      loading: false,
      listLoading: false,
      error: "",
      selectedGames: [],
    };
  },
  computed: {
    // Mine is for a Discord account, which has games of its own
    hasMine() {
      return Boolean(this.$store.state.online.user?.discordId);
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
    // The tab in the route, if it names one. Mine stands until it's known
    // whether there is one
    routeFilter() {
      const filter = this.$route.params.filter;
      return this.tabs.some((tab) => tab.value === filter) ||
        (filter === "mine" && !this.$store.getters["online/isKnown"])
        ? filter
        : null;
    },
    filter: {
      get() {
        return this.routeFilter || "ongoing";
      },
      set(filter) {
        this.setRoute({ filter });
      },
    },
    tableView: {
      get() {
        return !!this.$route.params.view;
      },
      set(tableView) {
        this.setRoute({ tableView });
      },
    },
  },
  methods: {
    setRoute({ filter = this.filter, tableView = this.tableView }) {
      this.$router
        .replace({
          params: { filter, view: tableView ? "table" : undefined },
        })
        // (ListSelect says which tab was picked twice)
        .catch(() => {});
    },
    setDefaultFilter(filter) {
      if (!this.routeFilter) {
        this.filter = filter;
      }
    },
    add() {
      this.$router.replace({
        name: "add",
        params: { tab: "online", type: "discord", filter: "new" },
      });
    },
    close() {
      this.$refs.dialog.hide();
    },
    async ok() {
      this.loading = true;
      for (const game of this.selectedGames) {
        try {
          await openOnlineGame({ id: game.config.id });
        } catch (error) {
          this.notifyError(error);
        }
      }
      this.loading = false;

      this.selectedGames = [];
      this.close();
    },
  },
};
</script>
