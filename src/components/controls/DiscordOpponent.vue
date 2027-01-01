<template>
  <q-select
    ref="select"
    class="discord-opponent"
    :value="value"
    @input="pick"
    @input-value="onText"
    @focus="isFocused = true"
    @blur="onBlur"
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

// Who to challenge: a Discord id, chosen by name among the Discord accounts
// that have a profile. Null is anyone: the game is put up for someone to take.
// With text typed, that takes picking it, or its name in full: Tab and Enter pick
// the member of that name instead, or else the first that matches.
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
      }, this.highlight);
    },
    isAnyone(text) {
      return text.trim().toLowerCase() === this.$t("Anyone").toLowerCase();
    },
    // Highlight what Tab and Enter pick for the text typed. With none, it's
    // who's chosen, which the field does itself
    highlight() {
      const { select } = this.$refs;
      if (!select || !select.menu || !this.search) {
        return;
      }
      const name = this.search.toLowerCase();
      const indexOf = (isMeant) => this.options.findIndex(isMeant);
      let index;
      if (this.isAnyone(name)) {
        index = indexOf(({ id }) => !id);
      } else {
        // Whoever has just that name, before those with a longer one
        index = indexOf((option) => option.name.trim().toLowerCase() === name);
        if (index < 0) {
          index = indexOf(({ id }) => id);
        }
      }
      select.setOptionIndex(index);
    },
    // The pointer highlights an option, but not Anyone with text typed: the list
    // opens under it
    optionEvents({ opt, itemEvents }) {
      return opt.id || !this.search ? itemEvents : { click: itemEvents.click };
    },
    pick(id) {
      this.unpicked = "";
      this.$emit("input", id);
    },
    onBlur() {
      this.isFocused = false;
      if (this.isAnyone(this.unpicked)) {
        this.pick(null);
      }
    },
    // The text was typed, or set by the field: to the option picked or stepped
    // to, and back to who's chosen once it's left. Left with a name that wasn't
    // picked, it keeps that instead, so that nobody is taken to be meant who
    // wasn't
    onText(text) {
      const name = text.trim().toLowerCase();
      if (name && name !== this.selectedName.toLowerCase()) {
        this.unpicked = text;
      } else if (this.unpicked && !this.isFocused) {
        const { unpicked } = this;
        this.$nextTick(() => {
          this.$refs.select?.updateInputValue(unpicked, true);
        });
      } else {
        this.unpicked = "";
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
    // They can arrive with text typed already
    profiles() {
      this.$nextTick(this.highlight);
    },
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
