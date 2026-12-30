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
      <AccountBtn :login-text="$t('Guest')" stretch flat />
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
      tabs: [
        { value: "mine", icon: "account", label: this.$t("Mine") },
        { value: "ongoing", icon: "ongoing", label: this.$t("Ongoing") },
        { value: "recent", icon: "recent", label: this.$t("Recent") },
      ],
    };
  },
  computed: {
    // The tab in the route, if it names one
    routeFilter() {
      const filter = this.$route.params.filter;
      return this.tabs.some((tab) => tab.value === filter) ? filter : null;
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
        params: { tab: "new", type: "discord" },
      });
    },
    close() {
      this.$refs.dialog.hide();
    },
    async ok() {
      this.loading = true;
      // Only the game left open (the last one) is offered to join
      let offerJoin = false;
      for (const game of this.selectedGames) {
        try {
          offerJoin = await openOnlineGame({
            id: game.config.id,
            isPrivate: game.config.isPrivate,
          });
        } catch (error) {
          offerJoin = false;
          this.notifyError(error);
        }
      }
      this.loading = false;

      this.selectedGames = [];
      if (offerJoin) {
        // Leave this dialog without going back, then show the prompt
        await this.$router.replace("/").catch(() => {});
        this.$router.push({ name: "join" });
      } else {
        this.close();
      }
    },
  },
};
</script>
