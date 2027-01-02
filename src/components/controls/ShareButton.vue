<template>
  <q-btn
    icon="share"
    v-bind="$attrs"
    @click="noMenu ? share() : null"
    @click.right.prevent="share()"
    v-shortkey="isTextSelected ? null : hotkeys"
    @shortkey="shortkey"
  >
    <hint>{{ $t("Share") }}</hint>
    <q-menu v-if="!noMenu" transition-show="none" transition-hide="none" square>
      <q-list>
        <template v-for="(item, i) in actions">
          <q-separator v-if="!item.label" :key="i" />
          <q-item
            v-else
            clickable
            v-close-popup="!item.children"
            @click="
              item.disable || item.children
                ? null
                : item.action && item.action()
            "
            :disable="item.disable"
            :key="item.id"
          >
            <q-item-section class="fg-inherit" side>
              <q-icon :name="item.icon" />
            </q-item-section>
            <q-item-section>{{ item.label }}</q-item-section>
            <template v-if="item.children">
              <q-item-section side>
                <q-icon name="forward" />
              </q-item-section>
              <q-menu
                auto-close
                anchor="top end"
                self="top start"
                transition-show="none"
                transition-hide="none"
                square
              >
                <template v-for="(child, j) in item.children">
                  <q-separator v-if="!child.label" :key="j" />
                  <q-item
                    v-else
                    clickable
                    @click="
                      child.disable ? null : child.action && child.action()
                    "
                    :disable="child.disable"
                    :key="child.id"
                  >
                    <q-item-section side>
                      <q-icon :name="child.icon" />
                    </q-item-section>
                    <q-item-section>{{ child.label }}</q-item-section>
                  </q-item>
                </template>
              </q-menu>
            </template>
          </q-item>
        </template>
      </q-list>
    </q-menu>
  </q-btn>
</template>

<script>
import { HOTKEYS } from "../../keymap";
import { useTextSelection } from "@vueuse/core";
const selection = useTextSelection();

import { sortBy } from "lodash";

export default {
  name: "ShareButton",
  props: {
    "no-menu": Boolean,
  },
  data() {
    return {
      bottomSheet: false,
      hotkeys: HOTKEYS.SHARING,
    };
  },
  computed: {
    isTextSelected() {
      return Boolean(selection.text.value);
    },
    isOngoingOnlineGame() {
      return (
        this.$store.state.game.config &&
        this.$store.state.game.config.isOnline &&
        !this.$store.getters["online/hasEnded"]
      );
    },
    // Nothing with a locked game's moves or position is shared: only its link
    isLocked() {
      return this.$store.getters["online/isLocked"];
    },
    bottomSheetActions() {
      return this.actions.map((action) => {
        if (!action.children) {
          return {
            ...action,
            classes: action.disable ? "text-grey-6 disabled" : undefined,
          };
        }

        return {
          ...action,
          children: action.children.map((child) => ({
            ...child,
            classes: child.disable ? "text-grey-6 disabled" : undefined,
          })),
        };
      });
    },
    actions() {
      const copyActions = [
        {
          id: "url",
          label: this.$t("Full Link"),
          icon: "url",
          action: async () => await this.shareText("url", true),
        },
      ];

      const generateActions = [];

      const onlineActions = [];

      if (this.$store.state.game.board.ply && !this.isLocked) {
        copyActions.push({
          id: "ply",
          label: this.$t("Ply"),
          icon: "ply",
          action: async () => await this.shareText("ply"),
        });
      }

      if (!this.isLocked) {
        copyActions.push(
          {
            id: "tps",
            label: this.$t("TPS"),
            icon: "board",
            action: async () => await this.shareText("tps"),
            disable: this.isOngoingOnlineGame,
          },
          {
            id: "moves",
            label: this.$t("Moves"),
            icon: "moves",
            action: async () => await this.shareText("moves"),
            disable: this.isOngoingOnlineGame,
          },
          {
            id: "ptn",
            label: this.$t("PTN"),
            icon: "text",
            action: async () => await this.shareText("ptn"),
            disable: this.isOngoingOnlineGame,
          }
        );
      }

      if (!this.$store.state.ui.embed) {
        onlineActions.push({
          id: "playOnline",
          label: this.$t("Play Online"),
          icon: "players",
          action: this.playOnline,
        });
      }
      if (
        !this.$store.state.ui.embed &&
        !this.$store.state.game.config.isOnline
      ) {
        generateActions.push(
          {
            id: "embed",
            label: this.$t("Embed"),
            icon: "embed",
            action: this.embed,
          },
          {
            id: "eval-graph",
            label: this.$t("Evaluation Graph"),
            icon: "eval_graph",
            action: this.evalGraph,
          },
          {
            id: "gif",
            label: "GIF",
            icon: "gif",
            action: this.gif,
          },
          {
            id: "png",
            label: this.$t("Image"),
            icon: "png",
            action: this.png,
          },
          {
            id: "urlShort",
            label: this.$t("Short Link"),
            icon: "url_short",
            action: async () => await this.shareText("urlShort", true),
          }
        );
      }

      if (!this.isLocked) {
        generateActions.push({
          id: "download",
          label: this.$t("PTN File"),
          icon: "file",
          action: this.shareFile,
        });
      }
      generateActions.push({
        id: "qrcode",
        label: this.$t("QR Code"),
        icon: "qrcode",
        action: this.qrCode,
      });

      const actions = [
        {
          id: "copy",
          label: this.$t("Copy"),
          icon: "copy",
          children: sortBy(copyActions, "label"),
        },
        {
          id: "generate",
          label: this.$t("Generate"),
          icon: "generate",
          children: sortBy(generateActions, "label"),
        },
      ];

      if (onlineActions.length) {
        actions.push({
          id: "online",
          label: this.$t("Online"),
          icon: "online",
          children: sortBy(onlineActions, "label"),
        });
      }

      actions.forEach((option) => {
        option.action = () => {
          this.share(option.children, option.label);
        };
      });

      const discordUrl = this.$store.getters["online/discordUrl"];
      if (discordUrl) {
        actions.push({
          id: "discord",
          label: this.$t("Open in Discord"),
          icon: "discord",
          action: () => window.open(discordUrl, "_blank", "noopener"),
        });
      }
      if (this.$store.getters["online/canRematch"]) {
        actions.push({
          id: "rematch",
          label: this.$t("Rematch"),
          icon: "round",
          // (REMATCH shows why it failed)
          action: () => this.$store.dispatch("online/REMATCH").catch(() => {}),
        });
      }
      if (this.$store.getters["online/canFollowUp"]) {
        actions.push({
          id: "new-discord-game",
          label: this.$t("New Game"),
          icon: "add",
          action: this.newDiscordGame,
        });
      }

      return actions;
    },
  },
  methods: {
    async shortkey({ srcKey }) {
      switch (srcKey) {
        case "exportImage":
          this.$store.dispatch("game/EXPORT_PNG");
          break;
        case "exportPTN":
          this.shareFile();
          break;
        case "shareCopy":
          this.share(
            this.actions.find((a) => a.id === "copy")?.children,
            this.$t("Copy")
          );
          break;
        case "shareGenerate":
          this.share(
            this.actions.find((a) => a.id === "generate")?.children,
            this.$t("Generate")
          );
          break;
        case "shareTPS":
          await this.shareText("tps");
          break;
        case "sharePTN":
          await this.shareText("ptn");
          break;
        case "shareURL":
          await this.shareText("url");
          break;
      }
    },
    async shareText(type) {
      // (the hotkeys come here too)
      if (this.isLocked && type !== "url") {
        return;
      }
      let output;
      switch (type) {
        case "url":
          output = {
            title: this.$game.config.isOnline
              ? "URL"
              : this.$t("Link to Position"),
            text: this.$store.getters["ui/url"](this.$game, {
              origin: true,
              state: true,
            }),
          };
          break;
        case "urlShort":
          output = {
            title: this.$t("Link to Position"),
            text: await this.$store.dispatch("ui/GET_SHORT_URL", {
              game: this.$game,
              options: {
                state: true,
              },
            }),
          };
          break;
        case "ply":
          output = {
            title: this.$game.board.ply.toString(),
            text: this.$game.board.ply.toString(),
          };
          break;
        case "tps":
          output = {
            title: this.$t("TPS"),
            text: this.$game.editingTPS || this.$game.board.getTPS(),
          };
          break;
        case "moves":
          output = {
            title: this.$t("Moves"),
            text: this.$game.moveText(this.$store.state.showAllBranches, true),
          };
          break;
        case "ptn":
          output = {
            title: this.$t("PTN"),
            text: this.$game.ptn,
          };
          break;
      }
      if (output && output.text) {
        this.$store.dispatch("ui/SHARE", output);
      }
    },
    shareFile() {
      this.$store.dispatch("ui/EXPORT_PTN");
    },
    embed() {
      this.$router.push({ name: "embed" });
    },
    gif() {
      this.$router.push({ name: "gif" });
    },
    png() {
      this.$router.push({ name: "image" });
    },
    evalGraph() {
      this.$router.push({ name: "eval-graph" });
    },
    playOnline() {
      this.$router.push({
        name: "add",
        params: { tab: "online", type: "discord", filter: "new" },
      });
    },
    // Against the same opponent in the same thread, with other settings
    newDiscordGame() {
      this.$router.push({
        name: "add",
        params: { tab: "online", type: "discord", filter: "new" },
        query: { after: this.$store.state.game.config.id },
      });
    },
    qrCode() {
      this.$router.push({ name: "qr" });
    },
    hideShareBottomSheet() {
      const bottomSheet = this.bottomSheet;
      this.bottomSheet = false;

      if (bottomSheet && typeof bottomSheet.hide === "function") {
        try {
          bottomSheet.hide();
        } catch (error) {
          // ignore
        }
      }
    },
    openShareBottomSheet(actions, label) {
      const bottomSheet = this.$q
        .bottomSheet({
          grid: true,
          class: "non-selectable",
          message: label || this.$t("Share"),
          actions,
        })
        .onOk((item) => {
          if (!item.disable && item.action) {
            item.action();
          }
        })
        .onDismiss(() => {
          if (this.bottomSheet === bottomSheet) {
            this.bottomSheet = false;
          }
        });

      this.bottomSheet = bottomSheet;
    },
    share(actions, label) {
      if (Array.isArray(actions)) {
        this.hideShareBottomSheet();
        this.openShareBottomSheet(actions, label);
      } else if (this.bottomSheet) {
        this.hideShareBottomSheet();
      } else {
        this.openShareBottomSheet(this.bottomSheetActions, this.$t("Share"));
      }
    },
  },
};
</script>
