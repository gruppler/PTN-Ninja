<template>
  <q-select
    ref="select"
    class="discord-opponent"
    :value="unpicked ? undefined : value"
    @input="pick"
    @input-value="onText"
    @focus="isFocused = true"
    @blur="isFocused = false"
    :error="Boolean(unpicked) && !isFocused"
    :error-message="$t('error[\'Choose a name from the list\']')"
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
    hide-bottom-space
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
      <q-item v-bind="scope.itemProps" v-on="optionEvents(scope)">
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
import { pick } from "lodash";

// Who to challenge: a Discord id, chosen by name among the Discord accounts
// that have a profile. Null is anyone: the game is put up for someone to take.
// With text typed, that takes picking it: the field has no value meanwhile, so
// that no option is highlighted, for Tab or Enter to pick, until it's stepped to.
// When `readonly`, it's only shown, by the `name` given. It emits `validate` with
// whether its text is who's chosen: a name typed and not picked isn't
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
      // The text typed, until an option is picked
      search: "",
      // The text, if it isn't the name of who's chosen
      unpicked: "",
      isFocused: false,
      loading: false,
    };
  },
  computed: {
    // Anyone, unless someone is being searched for, then everyone, the user
    // first: takBot lets a player play against themselves
    opponents() {
      if (this.readonly) {
        return [this.selected];
      }
      const { user } = this.$store.state.online;
      const isMe = ({ id }) => id === (user && user.discordId);
      const anyone = { id: null, name: this.$t("Anyone") };
      const members = [
        ...this.profiles.filter(isMe),
        ...this.profiles.filter((profile) => !isMe(profile)),
      ];
      return this.search ? [...members, anyone] : [anyone, ...members];
    },
    options() {
      const search = this.search.toLowerCase();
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
    selectedName() {
      // (an id until the profiles are here)
      return this.selected?.name || this.value || this.$t("Anyone");
    },
  },
  methods: {
    filter(search, update) {
      update(() => {
        this.search = search.trim();
        // (its name typed in full, at once)
        if (this.search && !this.value && !this.unpicked) {
          this.unpicked = search;
        }
      });
    },
    // The pointer highlights an option, but not Anyone with text typed: the list
    // opens under it
    optionEvents({ opt, itemEvents }) {
      return opt.id || !this.search ? itemEvents : pick(itemEvents, "click");
    },
    pick(id) {
      this.unpicked = "";
      this.search = "";
      this.$emit("input", id);
    },
    // The text was typed, or set by the field: to the option picked or stepped
    // to, and back to who's chosen once it's left. Left with a name that wasn't
    // picked, it keeps that instead, so that nobody is taken to be meant who
    // wasn't. Nor is anyone, by their text alone, once some was typed
    onText(text) {
      const name = text.trim().toLowerCase();
      const isChosen =
        name === this.selectedName.toLowerCase() &&
        Boolean(this.value || !this.search);
      if (name && !isChosen) {
        this.unpicked = text;
      } else if (this.unpicked && !this.isFocused) {
        const { unpicked } = this;
        this.$nextTick(() => {
          this.$refs.select?.updateInputValue(unpicked, true);
        });
      } else {
        this.unpicked = "";
        if (!name) {
          this.search = "";
        }
      }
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
  watch: {
    unpicked: {
      handler(unpicked) {
        this.$emit("validate", !unpicked);
      },
      immediate: true,
    },
  },
};
</script>

<style lang="scss">
.discord-opponent {
  // Its input would make it wider than the form on a narrow screen
  max-width: 100%;
}
</style>
