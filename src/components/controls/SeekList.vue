<template>
  <q-table
    class="seek-list game-list-table"
    :class="{ cards: !tableView }"
    table-class="dim"
    :columns="columns"
    :data="rows"
    row-key="id"
    :visible-columns="visibleColumns"
    :pagination.sync="pagination"
    color="primary"
    hide-pagination
    flat
    square
  >
    <template v-slot:header-cell="props">
      <q-th :props="props">
        <q-icon
          v-if="props.col.icon"
          :name="props.col.icon"
          class="q-mr-xs"
          :class="props.col.iconClass"
          size="xs"
        />
        <span>{{ props.col.label }}</span>
      </q-th>
    </template>

    <template v-slot:body="props">
      <!-- Not a game: nothing to open or to tick -->
      <q-tr :props="props" class="seek-row non-selectable" no-hover>
        <template v-if="tableView">
          <q-td v-for="col in props.cols" :key="col.name" :props="props">
            <div v-if="col.name === 'poster'" class="row items-center no-wrap">
              <PlayerAvatar
                :value="props.row.name"
                :src="props.row.avatar"
                size="md"
                class="q-mr-sm"
                style="font-size: 32px"
              />
              <q-icon :name="props.row.colorIcon" size="sm" left>
                <hint>{{ props.row.colorLabel }}</hint>
              </q-icon>
              {{ props.row.name }}
            </div>

            <GameThumbnail
              v-else-if="col.name === 'start' && props.row.config.tps"
              :tps="props.row.config.tps"
              :config="props.row.config"
              class="rounded-borders"
            />

            <template v-else-if="col.name === 'rules'">
              <GameRules
                :komi="props.row.config.komi"
                :opening="props.row.config.opening"
                class="items-center"
              />
              <div v-for="text in props.row.extras" :key="text">{{ text }}</div>
            </template>

            <div
              v-else-if="col.name === 'uiOptions'"
              class="row q-gutter-sm justify-center"
            >
              <q-icon
                v-for="o in props.row.uiOptions"
                :key="o.key"
                :name="o.icon"
                size="sm"
              >
                <hint>{{ $t(o.label) }}</hint>
              </q-icon>
            </div>

            <relative-time
              v-else-if="col.name === 'createdAt'"
              :value="col.value"
            />

            <template v-else-if="col.name === 'action'">
              <q-btn
                v-if="isKnown"
                v-bind="buttonFor(props.row, $q.screen.xs)"
                @click="act(props.row)"
                unelevated
              />
            </template>

            <template v-else>{{ col.value }}</template>
          </q-td>
        </template>

        <td v-else :colspan="visibleColumns.length">
          <div class="seek-card">
            <PlayerAvatar
              :value="props.row.name"
              :src="props.row.avatar"
              size="lg"
              style="font-size: 38px"
            />
            <GameSelectorOption
              class="seek-offer q-pa-none"
              :option="props.row"
              no-thumbnail
            >
              <template v-slot:title>
                <q-item-label class="game-selector-player fg-inherit">
                  <q-icon :name="props.row.colorIcon">
                    <hint>{{ props.row.colorLabel }}</hint>
                  </q-icon>
                  <span class="ellipsis" :title="props.row.name">{{
                    props.row.name
                  }}</span>
                </q-item-label>
              </template>
              <template v-slot:details>
                <div
                  v-for="text in props.row.extras"
                  :key="text"
                  class="text-no-wrap"
                >
                  {{ text }}
                </div>
                <GameThumbnail
                  v-if="props.row.config.tps"
                  :tps="props.row.config.tps"
                  :config="props.row.config"
                  class="rounded-borders"
                />
              </template>
            </GameSelectorOption>
            <q-btn
              v-if="isKnown"
              v-bind="buttonFor(props.row)"
              @click="act(props.row)"
              unelevated
            />
          </div>
        </td>
      </q-tr>
    </template>

    <template v-slot:no-data>
      <GameListMessage :is-empty="loaded" :text="$t('hint.noOpenGames')" />
    </template>
  </q-table>
</template>

<script>
import GameListMessage from "./GameListMessage.vue";
import GameRules from "./GameRules.vue";
import GameSelectorOption from "./GameSelectorOption.vue";
import GameThumbnail from "./GameThumbnail.vue";
import PlayerAvatar from "../general/PlayerAvatar.vue";
import account from "../../mixins/account";

import { hasArrived } from "./GameTable.vue";
import { pieceCounts } from "../../Game/base";
import { uiOptions } from "../../dialogs/GameInfo";
import { without } from "lodash";

const DAY = 864e5;
// What a seek that doesn't say has
const DEFAULT_SIZE = 6;
const DEFAULT_REMINDER = DAY;

/**
 * The games put up in Discord for anyone to take (seeks), as cards or as a
 * table, like GameTable. Each row has a button: to join it, to cancel it if
 * it's the viewer's own, or to sign in.
 */
export default {
  name: "SeekList",
  mixins: [account],
  components: {
    GameListMessage,
    GameRules,
    GameSelectorOption,
    GameThumbnail,
    PlayerAvatar,
  },
  props: {
    // A table with a column for each detail, instead of a card for each seek
    tableView: Boolean,
  },
  data() {
    return {
      isListening: false,
      // The list has arrived since it was last listened to, or failed to
      loaded: false,
      failed: false,
      // Rows are in the store's order
      pagination: { rowsPerPage: 0, sortBy: null },
      columns: [
        {
          name: "poster",
          label: this.$t("Player Name"),
          icon: "account",
          field: "name",
          align: "left",
        },
        {
          name: "start",
          label: this.$t("Starting Position"),
          icon: "board",
          align: "center",
        },
        {
          name: "size",
          label: this.$t("Size"),
          icon: "size",
          iconClass: "flip-vertical",
          field: ({ config }) => config.size,
          format: (size) => size + "x" + size,
          align: "center",
        },
        {
          name: "rules",
          label: this.$t("Rules"),
          icon: "komi",
          align: "center",
        },
        {
          name: "uiOptions",
          label: this.$t("UI Options"),
          icon: "ui",
          align: "center",
        },
        {
          name: "createdAt",
          label: this.$t("DateTime"),
          icon: "date_time",
          field: "createdAt",
          align: "center",
        },
        {
          name: "action",
          align: "right",
          classes: "seek-action",
          headerClasses: "seek-action",
        },
      ],
    };
  },
  computed: {
    discordId() {
      return this.$store.state.online.user?.discordId || null;
    },
    joiningSeek() {
      return this.$store.state.online.joiningSeek;
    },
    cancellingSeek() {
      return this.$store.state.online.cancellingSeek;
    },
    seeks() {
      return this.$store.getters["online/openSeeks"];
    },
    rows() {
      return this.seeks.map(({ id, name, avatar, createdAt, ...seek }) => {
        const params = seek.params || {};
        const config = {
          ...params,
          // (a starting position has a size of its own)
          size: params.tps
            ? params.tps.split("/").length
            : params.size || DEFAULT_SIZE,
          // Allowed unless it's refused
          scratchboard: params.scratchboard !== false,
        };
        return {
          id,
          name,
          avatar,
          createdAt,
          config,
          isMine: Boolean(this.discordId) && seek.discordId === this.discordId,
          // The poster's color
          ...this.colorOf(params.color),
          extras: [...this.pieceTexts(config), ...this.reminderTexts(config)],
          uiOptions: uiOptions.filter(({ key }) => config[key]),
        };
      });
    },
    loading() {
      return this.isListening && !this.loaded && !this.failed;
    },
    visibleColumns() {
      const columns = this.columns.map(({ name }) => name);
      return this.rows.some(({ config }) => config.tps)
        ? columns
        : without(columns, "start");
    },
  },
  methods: {
    // Listen to the seeks while they're shown
    start() {
      if (this.isListening) {
        return;
      }
      this.isListening = true;
      this.loaded = false;
      this.failed = false;
      this.$store.dispatch("online/LISTEN_SEEKS", {
        next: (seeks, metadata) => {
          if (hasArrived(seeks, metadata)) {
            this.loaded = true;
          }
        },
        error: (error) => {
          this.failed = true;
          this.notifyError(error);
        },
      });
    },
    stop() {
      if (this.question) {
        this.question.hide();
      }
      if (this.isListening) {
        this.isListening = false;
        this.$store.dispatch("online/UNLISTEN_SEEKS");
      }
    },
    colorOf(color) {
      const [player, label] = {
        white: [1, "Player1"],
        black: [2, "Player2"],
      }[color] || ["random", "Random"];
      return {
        colorIcon: this.$store.getters["ui/playerIcon"](player),
        colorLabel: this.$t(label),
      };
    },
    // The piece counts that aren't the board size's own, said once if they're
    // the same for both players
    pieceTexts(config) {
      return [
        ["flats", "Flats", "flat"],
        ["caps", "Caps", "cap"],
      ].flatMap(([key, label, type]) => {
        const standard = pieceCounts[config.size]?.[type];
        const counts = [1, 2].map(
          (player) => config[key + player] ?? config[key] ?? standard
        );
        if (counts[0] === counts[1]) {
          return counts[0] === standard
            ? []
            : [`${this.$t(label)}: ${counts[0]}`];
        }
        return counts.map((n, i) => `${this.$t(label + (i + 1))}: ${n}`);
      });
    },
    reminderTexts({ inactiveInterval = DEFAULT_REMINDER }) {
      if (inactiveInterval === DEFAULT_REMINDER) {
        return [];
      }
      const interval =
        inactiveInterval > 0
          ? this.$tc("x days", Math.round(inactiveInterval / DAY))
          : this.$t("Never");
      return [`${this.$t("Reminder")}: ${interval}`];
    },
    buttonFor({ id, isMine }, isIconOnly) {
      if (!this.discordId) {
        const label = this.$t("Sign in with Discord");
        return {
          class: "seek-button seek-sign-in text-textDark",
          color: "primary",
          icon: "discord",
          label: isIconOnly ? undefined : label,
          "aria-label": label,
        };
      }
      return isMine
        ? {
            class: "seek-button seek-cancel",
            label: this.$t("Cancel"),
            outline: true,
            loading: this.cancellingSeek === id,
            disable: Boolean(this.cancellingSeek),
          }
        : {
            class: "seek-button seek-join",
            color: "primary",
            label: this.$t("Join"),
            loading: this.joiningSeek === id,
            disable: Boolean(this.joiningSeek),
          };
    },
    act(seek) {
      if (!this.discordId) {
        this.signInWithDiscord();
      } else if (seek.isMine) {
        this.confirm(
          this.$t("Cancel Open Game"),
          this.$t("confirm.cancelSeek"),
          () => this.ask("CANCEL_SEEK", seek.id)
        );
      } else {
        this.confirm(
          this.$t("Join"),
          this.$t("confirm.joinSeek", { name: seek.name }),
          () => this.ask("JOIN_SEEK", seek.id)
        );
      }
    },
    // takBot does these in Discord at once, and a started game can't be taken
    // back. The question goes with the list
    confirm(title, message, onOk) {
      this.question = this.$q
        .dialog({
          title,
          message,
          color: "primary",
          cancel: true,
          persistent: true,
        })
        .onOk(onOk)
        .onDismiss(() => {
          this.question = null;
        });
    },
    // (AddGame closes once a joined game has started)
    async ask(action, id) {
      try {
        // It may have been taken or cancelled as the question was asked
        if (!this.seeks.some((seek) => seek.id === id)) {
          throw new Error("Seek unavailable");
        }
        await this.$store.dispatch(`online/${action}`, id);
      } catch (error) {
        this.notifyError(error);
      }
    },
  },
  created() {
    this.question = null;
    this.start();
  },
  // (kept alive while the dialog is on its other tab)
  activated() {
    this.start();
  },
  deactivated() {
    this.stop();
  },
  beforeDestroy() {
    this.stop();
  },
  watch: {
    loading: {
      handler(loading) {
        this.$emit("update:loading", loading);
      },
      immediate: true,
    },
  },
};
</script>

<style lang="scss">
.seek-list {
  // On a narrow screen a wide button goes under the offer
  .seek-card {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 8px 12px;
  }
  .seek-offer {
    flex: 1 1 130px;
    min-width: 0;
  }

  // In reach however wide the table is
  .seek-action {
    position: sticky;
    right: 0;
    background-color: var(--q-color-ui);
  }
  thead tr th.seek-action {
    z-index: 2;
  }

  @media (max-width: $breakpoint-xs-max) {
    .seek-button {
      min-width: 44px;
      min-height: 44px;
    }
  }
}
</style>
