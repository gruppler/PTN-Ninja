<template>
  <q-select
    class="discord-opponent"
    :value="value"
    @input="$emit('input', $event)"
    :options="options"
    :label="$t('Opponent')"
    :loading="loading"
    :readonly="readonly"
    :hide-dropdown-icon="readonly"
    @filter="filter"
    option-value="id"
    option-label="name"
    input-debounce="0"
    behavior="menu"
    transition-show="none"
    transition-hide="none"
    emit-value
    map-options
    use-input
    fill-input
    hide-selected
    filled
  >
    <template v-slot:prepend>
      <PlayerAvatar
        v-if="selected"
        :value="selected.name"
        :discord-id="selected.id"
        size="sm"
        style="font-size: 24px"
      />
      <q-icon v-else name="players" class="q-mx-xs" />
    </template>

    <template v-slot:no-option>
      <q-item>
        <q-item-section>{{ $t("analysis.noResults") }}</q-item-section>
      </q-item>
    </template>

    <template v-slot:option="scope">
      <q-item v-bind="scope.itemProps" v-on="scope.itemEvents">
        <q-item-section avatar>
          <q-icon v-if="!scope.opt.id" name="players" size="md" />
          <PlayerAvatar
            v-else
            :value="scope.opt.name"
            :discord-id="scope.opt.id"
            size="md"
            style="font-size: 32px"
          />
        </q-item-section>
        <q-item-section>
          <q-item-label>{{ scope.opt.name }}</q-item-label>
        </q-item-section>
      </q-item>
    </template>
  </q-select>
</template>

<script>
import PlayerAvatar from "../general/PlayerAvatar";

// Who to challenge: a Discord id, chosen by name among the Discord accounts
// that have a profile. Null is anyone: the game is put up for someone to take.
// When `readonly`, it's only shown, by the `name` given
export default {
  name: "DiscordOpponent",
  components: { PlayerAvatar },
  props: {
    value: String,
    name: String,
    readonly: Boolean,
  },
  data() {
    return {
      profiles: [],
      search: "",
      loading: false,
    };
  },
  computed: {
    // Anyone, then everyone, the user first: takBot lets a player play against
    // themselves
    opponents() {
      if (this.readonly) {
        return [this.selected];
      }
      const { user } = this.$store.state.online;
      const isMe = ({ id }) => id === (user && user.discordId);
      return [
        { id: null, name: this.$t("Anyone") },
        ...this.profiles.filter(isMe),
        ...this.profiles.filter((profile) => !isMe(profile)),
      ];
    },
    options() {
      const search = this.search.trim().toLowerCase();
      return this.opponents.filter(({ name }) =>
        name.toLowerCase().includes(search)
      );
    },
    selected() {
      if (this.readonly) {
        return { id: this.value, name: this.name || this.value };
      }
      return this.profiles.find(({ id }) => id === this.value) || null;
    },
  },
  methods: {
    filter(search, update) {
      update(() => {
        this.search = search;
      });
    },
  },
  async created() {
    if (this.readonly) {
      return;
    }
    this.loading = true;
    try {
      this.profiles = await this.$store.dispatch("online/LOAD_PROFILES");
    } catch (error) {
      this.notifyError(error);
    } finally {
      this.loading = false;
    }
  },
};
</script>

<style lang="scss">
.discord-opponent {
  // Its input would make it wider than the form on a narrow screen
  max-width: 100%;
}
</style>
