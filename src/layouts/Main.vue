<template>
  <q-layout
    v-if="gameExists"
    class="non-selectable"
    view="lHr LpR lFr"
    v-shortkey="miscHotkeys"
    @shortkey="miscShortkey"
  >
    <q-header elevated class="bg-ui">
      <q-toolbar class="q-pa-none">
        <!-- Left Drawer Toggle -->
        <q-btn
          icon="moves"
          @click="showPTN = !showPTN"
          :color="showPTN ? 'primary' : ''"
          stretch
          flat
        >
          <hint>{{ $t(showPTN ? "Hide PTN" : "Show PTN") }}</hint>
        </q-btn>

        <!-- Game Selector -->
        <GameSelector ref="gameSelector" />

        <!-- Main Menu -->
        <MainMenu
          @info="info"
          @edit="edit"
          @duplicate="duplicate"
          @share="share"
          @settings="settings"
          @help="help"
          @check-updates="checkForUpdates"
          @changelog="changelog"
        />

        <!-- Right Drawer Toggle -->
        <q-btn
          icon="analysis"
          @click.left="showText = !showText"
          @click.right.prevent="notifyNotes = !notifyNotes"
          :color="showText ? 'primary' : ''"
          stretch
          flat
        >
          <hint>{{ $t(showText ? "Hide Analysis" : "Show Analysis") }}</hint>
        </q-btn>
      </q-toolbar>
    </q-header>

    <q-page-container
      class="bg-bg"
      v-shortkey="hotkeys.UI"
      @shortkey="uiShortkey"
    >
      <q-page
        v-shortkey="hotkeys.DIALOGS"
        @shortkey="dialogShortkey"
        class="overflow-hidden"
      >
        <Board />
        <BoardToggles v-if="!isDialogShowing" />
        <q-page-sticky position="bottom" :offset="[0, 0]">
          <CurrentMove style="margin-right: 65px" />
        </q-page-sticky>
        <q-page-sticky position="bottom-right" :offset="[18, 18]">
          <q-btn
            id="fab"
            color="primary"
            :text-color="
              $store.state.ui.theme.primaryDark ? 'textLight' : 'textDark'
            "
            icon="add"
            @click="addGame"
            @click.right.prevent="switchGame"
            :padding="fabPadding"
            round
          />
          <hint>{{ $t("Add Game") }}</hint>
        </q-page-sticky>
        <q-page-sticky
          ref="notificationContainerTopLeft"
          position="top-left"
          @click="clickNotification"
        />
        <q-page-sticky
          ref="notificationContainerTopRight"
          position="top-right"
          @click="clickNotification"
        />
        <q-page-sticky
          ref="notificationContainerBottomLeft"
          position="bottom-left"
          @click="clickNotification"
        />
        <q-page-sticky
          ref="notificationContainerBottomRight"
          position="bottom-right"
          @click="clickNotification"
        />
        <q-page-sticky
          ref="notificationContainerLeft"
          position="left"
          @click="clickNotification"
        />
        <q-page-sticky
          ref="notificationContainerRight"
          position="right"
          @click="clickNotification"
        />
      </q-page>
    </q-page-container>

    <q-drawer
      id="left-drawer"
      ref="leftDrawer"
      v-model="showPTN"
      side="left"
      :width="leftWidth"
      :breakpoint="leftBreakpoint"
      @on-layout="docked.left = $event"
      :no-swipe-open="!Platform.is.mobile"
      :no-swipe-close="!Platform.is.mobile || $store.state.ui.plyPreviewActive"
      persistent
    >
      <div class="absolute-fit column">
        <PTN-Tools ref="tools">
          <ShareButton ref="shareButton" flat stretch />
        </PTN-Tools>
        <div class="col-grow relative-position">
          <PTN ref="ptn" class="absolute-fit" recess />
        </div>
      </div>
      <div class="gt-xs absolute-fit inset-shadow no-pointer-events" />
      <!-- The drawer's edge, dragged to make it wider or narrower -->
      <div
        v-if="docked.left && canResizeDrawers"
        v-touch-pan.horizontal.prevent.mouse.preserveCursor="
          (event) => resizeDrawer('left', event)
        "
        @dblclick="resetDrawerWidth('left')"
        class="drawer-resize-handle"
      >
        <hint>{{ $t("hint.resizeDrawer") }}</hint>
      </div>
    </q-drawer>

    <q-drawer
      id="right-drawer"
      ref="rightDrawer"
      v-model="showText"
      side="right"
      :width="rightWidth"
      :breakpoint="rightBreakpoint"
      @on-layout="docked.right = $event"
      :no-swipe-open="!Platform.is.mobile"
      :no-swipe-close="!Platform.is.mobile || $store.state.ui.plyPreviewActive"
      persistent
    >
      <div class="absolute-fit column">
        <q-tabs
          class="bg-ui text-weight-medium"
          :value="textTab"
          @input="showTextTab"
          active-color="primary"
          indicator-color="primary"
          align="justify"
          inline-label
        >
          <q-tab v-if="hasAnalysis" name="openings">
            <div class="row no-wrap items-center">
              <q-icon name="opening" class="q-tab__icon" />
              <smooth-reflow width-only>
                <span
                  v-if="textTab === 'openings' && $q.screen.gt.xs"
                  class="q-tab__label q-ml-sm"
                  >{{ $t("Openings") }}</span
                >
              </smooth-reflow>
            </div>
          </q-tab>
          <q-tab v-if="hasAnalysis" name="engines">
            <div class="row no-wrap items-center">
              <q-icon name="engine" class="q-tab__icon" />
              <smooth-reflow width-only>
                <span
                  v-if="textTab === 'engines' && $q.screen.gt.xs"
                  class="q-tab__label q-ml-sm"
                  >{{ $t("Engines") }}</span
                >
              </smooth-reflow>
            </div>
          </q-tab>
          <q-tab name="notes">
            <div class="row no-wrap items-center">
              <q-icon name="save" class="q-tab__icon" />
              <smooth-reflow width-only>
                <span
                  v-if="textTab === 'notes' && $q.screen.gt.xs"
                  class="q-tab__label q-ml-sm"
                  >{{ $t("Saved") }}</span
                >
              </smooth-reflow>
            </div>
          </q-tab>
          <q-tab v-if="hasChat" name="chat">
            <div class="row no-wrap items-center">
              <q-icon name="chat" class="q-tab__icon" />
              <span
                v-if="textTab === 'chat' && $q.screen.gt.xs"
                class="q-tab__label q-ml-sm"
                >{{ $t("Chat") }}</span
              >
            </div>
          </q-tab>
        </q-tabs>
        <div
          v-if="textTab !== 'chat'"
          class="row items-center justify-between bg-ui q-pl-sm"
          style="height: 34px"
        >
          <div
            class="text-caption text-no-wrap q-pl-xs"
            :class="
              $store.state.ui.theme.isDark ? 'text-textLight' : 'text-textDark'
            "
            style="opacity: 0.7"
          >
            <template v-if="textTab === 'openings'">
              <q-skeleton
                v-if="openingStatsLoading"
                width="10em"
                height="1em"
                animation="wave"
                :dark="$store.state.ui.theme.isDark"
                class="inline-block"
                style="vertical-align: middle; border-radius: 3px"
              />
              <template v-else>{{ tabStatsOpenings }}</template>
            </template>
            <template v-else-if="textTab === 'engines'">
              {{ tabStatsEngines }}
            </template>
            <template v-else-if="textTab === 'notes'">
              {{ tabStatsNotes }}
            </template>
          </div>
          <div class="row items-center no-wrap self-stretch">
            <OpeningsFilterIcons
              v-if="textTab === 'openings'"
              class="q-mr-sm"
            />

            <template v-if="textTab === 'engines'">
              <q-btn
                @click="setAllEnginesCollapsed(false)"
                icon="more"
                :color="$store.state.ui.theme.isDark ? 'textLight' : 'textDark'"
                flat
                dense
                stretch
                class="q-px-sm"
              >
                <hint>{{ $t("Expand All") }}</hint>
              </q-btn>
              <q-btn
                @click="setAllEnginesCollapsed(true)"
                icon="less"
                :color="$store.state.ui.theme.isDark ? 'textLight' : 'textDark'"
                flat
                dense
                stretch
                class="q-px-sm"
              >
                <hint>{{ $t("Collapse All") }}</hint>
              </q-btn>
            </template>

            <q-btn
              v-if="textTab !== 'notes'"
              @click="showTabSettings = !showTabSettings"
              @contextmenu.prevent="openTabSettings"
              icon="settings"
              :color="
                showTabSettings
                  ? 'primary'
                  : $store.state.ui.theme.isDark
                  ? 'textLight'
                  : 'textDark'
              "
              flat
              dense
              stretch
              class="q-px-sm"
            />
          </div>
        </div>
        <div style="max-height: 50vh; overflow-y: auto">
          <smooth-reflow class="bg-ui" height-only>
            <q-separator v-if="showTabSettings && hasTabSettings" />
            <OpeningsSettings
              v-if="showTabSettings && textTab === 'openings'"
            />
            <EnginesSettings v-if="showTabSettings && textTab === 'engines'" />
          </smooth-reflow>
        </div>
        <q-tab-panels
          class="col-grow bg-transparent"
          :value="textTab"
          keep-alive
          animated
        >
          <q-tab-panel v-if="hasAnalysis" name="openings">
            <Openings ref="openings" class="fit" recess />
          </q-tab-panel>
          <q-tab-panel v-if="hasAnalysis" name="engines">
            <Analysis ref="analysis" class="fit" recess />
          </q-tab-panel>
          <q-tab-panel name="notes">
            <Notes ref="notes" class="fit" recess />
          </q-tab-panel>
          <q-tab-panel v-if="hasChat" name="chat">
            <Chat ref="chat" class="fit" recess />
          </q-tab-panel>
        </q-tab-panels>
      </div>
      <OpeningExplorer
        v-if="hasAnalysis && textTab !== 'openings'"
        v-show="false"
      />
      <div class="gt-xs absolute-fit inset-shadow no-pointer-events" />
      <!-- The drawer's edge, dragged to make it wider or narrower -->
      <div
        v-if="docked.right && canResizeDrawers"
        v-touch-pan.horizontal.prevent.mouse.preserveCursor="
          (event) => resizeDrawer('right', event)
        "
        @dblclick="resetDrawerWidth('right')"
        class="drawer-resize-handle"
      >
        <hint>{{ $t("hint.resizeDrawer") }}</hint>
      </div>
    </q-drawer>

    <q-footer class="bg-panel">
      <q-resize-observer @resize="liftNotifications" />
      <ToolbarAnalysis v-if="hasAnalysis && $q.screen.height >= singleWidth" />

      <div class="relative-position">
        <Scrubber />

        <q-toolbar
          v-show="isAnnotating || isEditingTPS || $store.state.ui.showControls"
          class="footer-toolbar bg-ui"
        >
          <AnnotationControls
            v-if="isAnnotating"
            class="justify-around items-center"
            style="width: 100%; max-width: 660px; margin: 0 auto"
          />
          <PieceSelector
            v-else-if="isEditingTPS"
            class="justify-around items-center"
            style="width: 100%; max-width: 500px; margin: 0 auto"
          />
          <NavControls ref="playControls" v-else />
        </q-toolbar>
      </div>
    </q-footer>

    <router-view ref="dialog" go-back no-route-dismiss />

    <ErrorNotifications :errors="errors" />
    <GameNotifications ref="gameNotifications" />
    <NoteNotifications ref="noteNotifications" />
    <PlyTooltipProvider />
  </q-layout>
  <q-dialog v-else-if="gamesInitialized" :value="true" persistent>
    No Game
  </q-dialog>
  <q-inner-loading v-else showing />
</template>

<script>
// Essentials:
import Board from "../components/board/Board";
import CurrentMove from "../components/board/CurrentMove";
import PTN from "../components/drawers/PTN";
import Notes from "../components/drawers/Notes";
import Analysis from "../components/drawers/Analysis";
import Openings from "../components/drawers/Openings";
import OpeningExplorer from "../components/drawers/OpeningExplorer";
import OpeningsSettings from "../components/drawers/OpeningsSettings";
import EnginesSettings from "../components/drawers/EnginesSettings";

// Notifications:
import ErrorNotifications from "../components/notify/ErrorNotifications";
import GameNotifications from "../components/notify/GameNotifications";
import NoteNotifications from "../components/notify/NoteNotifications";
import PlyTooltipProvider from "../components/global/PlyTooltipProvider";

// Controls:
import NavControls from "../components/controls/NavControls";
import Scrubber from "../components/controls/Scrubber";
import PTNTools from "../components/controls/PTNTools";
import BoardToggles from "../components/controls/BoardToggles";
import ShareButton from "../components/controls/ShareButton";
import ToolbarAnalysis from "../components/board/ToolbarAnalysis";

// Excluded from Embed layout:
// import onlineStore from "../store/online";
import analysisStore from "../store/analysis";
import GameSelector from "../components/controls/GameSelector";
import MainMenu from "../components/controls/MainMenu";
import AnnotationControls from "../components/controls/AnnotationControls";
import PieceSelector from "../components/controls/PieceSelector";
import Chat from "../components/drawers/Chat";
import OpeningsFilterIcons from "../components/drawers/OpeningsFilterIcons";

import Game from "../Game";
import { HOTKEYS } from "../keymap";
import { isModalRoute } from "../utils/seamlessDialogs";
import { shouldShowChangelogAfterUpdate } from "../utils/changelog";
import {
  canResizeDrawers,
  drawerBreakpoint,
  drawerWidth,
  fitDraggedWidth,
  followsDrag,
  resetWidth,
} from "../utils/drawerWidth";

import { Platform } from "quasar";
import drawersToWidth from "./drawersToWidth";

// The ui setting with each drawer's width, null for the automatic one
const DRAWER_WIDTHS = { left: "leftDrawerWidth", right: "rightDrawerWidth" };

export default {
  name: "MainLayout",
  mixins: [drawersToWidth],
  components: {
    Board,
    CurrentMove,
    PTN,
    Notes,
    Analysis,
    Openings,
    OpeningExplorer,
    OpeningsSettings,
    OpeningsFilterIcons,
    EnginesSettings,
    PlyTooltipProvider,
    ErrorNotifications,
    GameNotifications,
    NoteNotifications,
    NavControls,
    Scrubber,
    PTNTools,
    BoardToggles,
    ShareButton,
    Chat,
    ToolbarAnalysis,
    GameSelector,
    MainMenu,
    AnnotationControls,
    PieceSelector,
  },
  props: ["ptn", "state", "name", "gameID"],
  data() {
    return {
      Platform,
      errors: [],
      hotkeys: HOTKEYS,
      singleWidth: this.$q.screen.sizes.sm,
      // Whether each drawer is open beside the board, not over it
      docked: { left: false, right: false },
      // The drawer whose edge is being dragged: { side, start, width }
      dragged: null,
      showTabSettings: false,
      changelogChecked: false,
    };
  },
  computed: {
    hasTabSettings() {
      return this.textTab === "openings" || this.textTab === "engines";
    },
    gamesInitialized() {
      return this.$store.state.game.init;
    },
    gameExists() {
      return Boolean(this.$store.state.game.name);
    },
    isOnline() {
      return this.gameExists ? this.$store.state.game.config.isOnline : false;
    },
    // Mirrors the Edit PTN button's disabled state in PTNTools. While a
    // PlayTak game is being followed its synced mainline is protected, so the
    // dialog has nothing it can safely edit; canEditCurrentPTN goes back to
    // true once MARK_PLAYTAK_ENDED clears playtakLive at the end of the game.
    canEditPTN() {
      return (
        this.gameExists &&
        !this.isOnline &&
        this.$store.getters["game/canEditCurrentPTN"]
      );
    },
    hasAnalysis() {
      return !this.isOnline;
      // TODO: Allow for ended games and spectators? And online analyses.
    },
    hasChat() {
      return (
        this.isOnline ||
        (this.$store.state.game.comments &&
          Object.keys(this.$store.state.game.comments.chatlog).length)
      );
    },
    showPTN: {
      get() {
        return this.$store.state.ui.showPTN;
      },
      set(value) {
        this.$store.dispatch("ui/SET_UI", ["showPTN", value]);
      },
    },
    showText: {
      get() {
        return this.$store.state.ui.showText;
      },
      set(value) {
        this.$store.dispatch("ui/SET_UI", ["showText", value]);
      },
    },
    textTab: {
      get() {
        let tab = this.$store.state.ui.textTab;
        if (tab === "chat" && !this.hasChat) {
          tab = "openings";
        }
        if ((tab === "openings" || tab === "engines") && !this.hasAnalysis) {
          tab = this.hasChat ? "chat" : "notes";
        }
        return tab;
      },
      set(value) {
        this.$store.dispatch("ui/SET_UI", ["textTab", value]);
      },
    },
    notifyNotes: {
      get() {
        return this.$store.state.ui.notifyNotes;
      },
      set(value) {
        this.$store.dispatch("ui/SET_UI", ["notifyNotes", value]);
      },
    },
    isAnnotating() {
      return this.$store.getters["game/isAnnotating"];
    },
    miscHotkeys() {
      return {
        ...HOTKEYS.MISC,
        clearAnnotations: HOTKEYS.ANNOTATIONS.clearAnnotations,
      };
    },
    isEditingTPS() {
      return this.$store.state.game.editingTPS !== undefined;
    },
    disabledOptions() {
      return this.$store.getters["game/disabledOptions"];
    },
    isDialogShowing() {
      return isModalRoute(this.$route);
    },
    games() {
      return this.$store.state.game.list;
    },
    user() {
      return null;
      // return this.$store.state.online.user;
    },
    player() {
      return this.user
        ? this.$store.getters["online/playerFromUID"](this.user.uid)
        : 0;
    },
    isAnonymous() {
      return !this.user || this.user.isAnonymous;
    },
    openingStatsLoading() {
      const stats = this.$store.state.analysis.openingStats;
      return stats && stats.loading;
    },
    tabStatsOpenings() {
      const stats = this.$store.state.analysis.openingStats;
      if (!stats || !stats.available || stats.loading) return "";
      const gamesStr = this.$tc("analysis.n_games", stats.totalGames, {
        count: this.$n(stats.totalGames, "n0"),
      });
      const movesStr = this.$tc("analysis.n_moves", stats.moveCount, {
        count: this.$n(stats.moveCount, "n0"),
      });
      return `${gamesStr} · ${movesStr}`;
    },
    tabStatsEngines() {
      const analysis = this.$store.state.analysis;
      const activeBots = analysis.activeBots || [];
      const gameTps = this.$store.getters["game/gameTpsSet"];
      const uniqueTps = new Set();
      for (const botId of activeBots) {
        const positions = analysis.botPositions[botId];
        if (positions) {
          for (const tps of Object.keys(positions)) {
            if (gameTps.has(tps)) uniqueTps.add(tps);
          }
        }
      }
      return this.$tc("analysis.n_positions", uniqueTps.size, {
        count: this.$n(uniqueTps.size, "n0"),
      });
    },
    tabStatsNotes() {
      const game = this.$store.state.game;
      const notes = game && game.comments && game.comments.notes;
      let savedPositions = 0;
      let userNoteCount = 0;
      if (notes) {
        for (const plyID in notes) {
          const noteList = notes[plyID];
          let hasAnalysis = false;
          let hasUserNote = false;
          for (const note of noteList) {
            if (
              note.evaluation !== null ||
              note.pv !== null ||
              note.pvAfter !== null
            ) {
              hasAnalysis = true;
            } else if (
              note.clock1 === null &&
              note.clock2 === null &&
              !note.annotation
            ) {
              // Clock-only comments are filtered out of the notes display, so
              // they must not be counted here either.
              hasUserNote = true;
            }
          }
          if (hasAnalysis) savedPositions++;
          if (hasUserNote) userNoteCount++;
        }
      }
      const posStr = this.$tc("analysis.n_positions", savedPositions, {
        count: this.$n(savedPositions, "n0"),
      });
      const noteStr = this.$tc("n_notes", userNoteCount, {
        count: this.$n(userNoteCount, "n0"),
      });
      return `${noteStr} \u00b7 ${posStr}`;
    },
    panelWidth() {
      const largeWidth = 1600;
      let width = 300;
      if (this.$q.screen.width > largeWidth) {
        width += (this.$q.screen.width - largeWidth) / 4;
      }
      return Math.min(width, 400);
    },
    canResizeDrawers() {
      return canResizeDrawers(this.$q.screen.width);
    },
    leftWidth() {
      return this.widthOfDrawer("left");
    },
    rightWidth() {
      return this.widthOfDrawer("right");
    },
    leftBreakpoint() {
      return drawerBreakpoint(this.leftWidth, this.widthAcrossFrom("left"));
    },
    rightBreakpoint() {
      return drawerBreakpoint(this.rightWidth, this.widthAcrossFrom("right"));
    },
    fabPadding() {
      const boardSpace = this.$store.state.ui.boardSpace;
      const boardSize = this.$store.state.ui.boardSize;
      const marginX = (boardSpace.width - boardSize.width) / 2 - 36;
      const marginY = (boardSpace.height - boardSize.height) / 2 - 36;
      const minBoard = Math.min(boardSize.width, boardSize.height);
      const minPadding = Math.max(0, 32 * (1 - Math.min(1, 250 / minBoard)));
      return Math.min(32, Math.max(minPadding, marginX, marginY)) / 2 + "px";
    },
  },
  methods: {
    widthOfDrawer(side) {
      if (this.dragged && this.dragged.side === side) {
        return this.dragged.width;
      }
      return drawerWidth(
        this.$store.state.ui[DRAWER_WIDTHS[side]],
        this.panelWidth,
        this.$q.screen.width
      );
    },
    // The width of the drawer across from `side`, or null if it is closed
    widthAcrossFrom(side) {
      return side === "left"
        ? this.showText
          ? this.rightWidth
          : null
        : this.showPTN
        ? this.leftWidth
        : null;
    },
    // A drawer's edge dragged: it follows the pointer, and the width where
    // it is let go is kept
    resizeDrawer(side, { isFirst, isFinal, offset }) {
      if (!followsDrag(this.dragged, side, isFirst)) {
        return;
      }
      const isLeft = side === "left";
      if (isFirst) {
        const width = isLeft ? this.leftWidth : this.rightWidth;
        this.dragged = { side, start: width, width };
        // (the pointer leaves the edge, which has this cursor, at the limits)
        document.documentElement.style.cursor = "col-resize";
      }
      this.dragged.width = fitDraggedWidth(
        this.dragged.start + (isLeft ? offset.x : -offset.x),
        this.$q.screen.width,
        this.widthAcrossFrom(side)
      );
      if (isFinal) {
        document.documentElement.style.cursor = "";
        this.$store.dispatch("ui/SET_UI", [
          DRAWER_WIDTHS[side],
          this.dragged.width,
        ]);
        this.dragged = null;
      }
    },
    // Back to the automatic width, or as near as keeps the drawers open
    resetDrawerWidth(side) {
      this.$store.dispatch("ui/SET_UI", [
        DRAWER_WIDTHS[side],
        resetWidth(
          this.panelWidth,
          this.$q.screen.width,
          this.widthAcrossFrom(side)
        ),
      ]);
    },
    // Keep the bottom toasts clear of the footer, whatever its height
    liftNotifications({ height }) {
      document.documentElement.style.setProperty(
        "--footer-height",
        height + "px"
      );
    },
    // Right-clicking the tab's settings button opens its Settings section
    openTabSettings() {
      const sections = {
        openings: ["analysis", "openingDatabase"],
        engines: ["analysis", "suggestions"],
        notes: ["notifications"],
      };
      const target = sections[this.textTab];
      if (target) {
        this.$openSettings(...target);
      }
    },
    setAllEnginesCollapsed(collapsed) {
      this.$store.dispatch("analysis/SET_ALL_BOTS_COLLAPSED", collapsed);
    },

    async init() {
      if (this.gamesInitialized) {
        await this.getGame();

        if (!this.gameID) {
          if (!this.games.length) {
            await this.$store.dispatch("game/ADD_GAME", {
              ptn: this.$game.toString(),
              name: this.$game.name,
              state: this.$game.minState,
              config: this.$game.config,
            });
          }
        }

        const lists = document.querySelectorAll(
          ".q-notifications .q-notifications__list"
        );
        for (const list of lists) {
          if (list.classList.contains("q-notifications__list--top")) {
            if (list.classList.contains("items-start")) {
              list.style.display = "flex";
              list.classList.remove("fixed");
              this.$refs.notificationContainerTopLeft.$el.appendChild(list);
            } else if (list.classList.contains("items-end")) {
              list.style.display = "flex";
              list.classList.remove("fixed");
              this.$refs.notificationContainerTopRight.$el.appendChild(list);
            }
          } else if (list.classList.contains("q-notifications__list--bottom")) {
            if (list.classList.contains("items-start")) {
              list.style.display = "flex";
              list.classList.remove("fixed");
              this.$refs.notificationContainerBottomLeft.$el.appendChild(list);
            } else if (list.classList.contains("items-end")) {
              list.style.display = "flex";
              list.classList.remove("fixed");
              this.$refs.notificationContainerBottomRight.$el.appendChild(list);
            }
          } else if (list.classList.contains("q-notifications__list--center")) {
            if (list.classList.contains("items-start")) {
              list.style.display = "flex";
              list.classList.remove("fixed");
              this.$refs.notificationContainerLeft.$el.appendChild(list);
            } else if (list.classList.contains("items-end")) {
              list.style.display = "flex";
              list.classList.remove("fixed");
              this.$refs.notificationContainerRight.$el.appendChild(list);
            }
          }
        }

        this.maybeShowChangelog();
      }
    },
    clickNotification(event) {
      if (
        !event.target.closest("a") &&
        event.target.closest(".q-notification.note")
      ) {
        this.showText = true;
        this.textTab = "notes";
        this.$store.dispatch("ui/SET_UI", [
          "analysisSections",
          { ...this.$store.state.ui.analysisSections, positionNotes: true },
        ]);
      } else if (
        event.target.matches(".q-notification.game") ||
        event.target.matches(".q-notification.game .q-notification__message") ||
        event.target.matches(".q-notification.game .q-notification__icon")
      ) {
        this.$refs.gameNotifications.$refs.notifications.hide();
      }
    },
    newGame() {
      const game = new Game({
        player1: this.$store.state.ui.player1,
        player2: this.$store.state.ui.player2,
        tags: { size: this.$store.state.ui.size },
      });
      return game;
    },
    async getGame() {
      let game;
      this.errors = [];

      const _handleError = (error) => {
        const name = game ? game.name : "";
        game = this.newGame();
        if (name) {
          game.name = name;
        }
        if (this.$te(`error["${error.message}"]`)) {
          this.errors.push(this.$t(`error["${error.message}"]`));
        } else {
          console.error(error);
        }
      };

      const _loadPrevious = () => {
        if (this.$store.state.game.list && this.$store.state.game.list.length) {
          try {
            game = this.$store.state.game.list[0];
            game = new Game(game);
          } catch (error) {
            _handleError(error);
          }
        }
      };

      if (this.ptn) {
        try {
          // Add game from URL
          let name = this.name;
          if (!this.name) {
            // If name isn't provided, parse the game to get a name
            game = new Game({ ptn: this.ptn, state: this.state });
            name = game.name;
          }
          const index = this.$store.state.game.list.findIndex(
            (g) => g.name === name
          );
          if (index < 0 || this.$store.state.ui.openDuplicate !== "replace") {
            // Open as a new game
            if (!game) {
              // If it hasn't been parsed yet, do it now
              game = new Game({ ptn: this.ptn, name, state: this.state });
            }
            if (game) {
              await this.$store.dispatch("game/ADD_GAME", game);
              this.$router.replace("/");
            }
          } else {
            // Replace an existing game
            if (!game) {
              // If it hasn't been parsed yet, do it now
              game = new Game({ ptn: this.ptn, name, state: this.state });
            }
            game = await this.$store.dispatch("game/REPLACE_GAME", {
              index,
              ptn: this.ptn,
              gameState: this.state,
            });
            this.$router.replace("/");
          }
        } catch (error) {
          _handleError(error);
          _loadPrevious();
        }
      } else {
        _loadPrevious();
      }
      if (!game) {
        game = this.newGame();
      }
      game.warnings.forEach((warning) => this.notifyWarning(warning));

      if (process.env.DEV) {
        window.main = this;
        window.game = game;
      }
      this.$store.dispatch("game/SET_GAME", game);
    },
    undo() {
      return this.$store.dispatch("game/UNDO_OR_UNDRAW");
    },
    redo() {
      return this.$store.dispatch("game/REDO_OR_REDRAW");
    },
    uiShortkey({ srcKey }) {
      if (this.disabledOptions.includes(srcKey)) {
        return;
      }
      if (srcKey === "toggleAnalysisVisuals") {
        this.$store.dispatch("ui/TOGGLE_ANALYSIS_VISUALIZATIONS");
        return;
      }
      this.$store.dispatch("ui/TOGGLE_UI", srcKey);
    },
    dialogShortkey({ srcKey }) {
      switch (srcKey) {
        case "embedGame":
          if (this.$route.name !== "embed") {
            this.$router.push({ name: "embed" });
          } else {
            this.$refs.dialog.$children[0].hide();
          }
          break;
        case "configGIF":
          if (this.$route.name !== "gif") {
            this.$router.push({ name: "gif" });
          } else {
            this.$refs.dialog.$children[0].hide();
          }
          break;
        case "configImage":
          if (this.$route.name !== "image") {
            this.$router.push({ name: "image" });
          } else {
            this.$refs.dialog.$children[0].hide();
          }
          break;
        case "gameInfo":
          if (this.$route.name !== "info-view") {
            this.$router.push({ name: "info-view" });
          } else {
            this.$refs.dialog.$children[0].hide();
          }
          break;
        case "editGame":
          if (this.$route.name !== "info-edit") {
            this.$router.push({ name: "info-edit" });
          } else {
            this.$refs.dialog.$children[0].hide();
          }
          break;
        case "editPTN":
          if (this.$route.name !== "edit") {
            if (this.canEditPTN) {
              this.$router.push({ name: "edit" });
            }
          } else {
            this.$refs.dialog.$children[0].hide();
          }
          break;
        case "help":
          // focusSearch, not in the path: Help focuses its search field when
          // opened this way, but not from a link or a click
          if (this.$route.name !== "help") {
            this.$router.push({
              name: "help",
              params: { section: "usage", focusSearch: true },
            });
          } else if (this.$route.params.section !== "usage") {
            this.$router.replace({
              name: "help",
              params: { section: "usage", focusSearch: true },
            });
          } else if (!this.$refs.dialog.isSearchFocused()) {
            // Open on that tab already: back to its search field, and
            // closed if that's where the reader already is
            this.$refs.dialog.focusSearch();
          } else {
            this.$refs.dialog.$children[0].hide();
          }
          break;
        case "hotkeys":
          // focusSearch, not in the path: Help focuses its search field when
          // opened this way, but not from a link or a click
          if (this.$route.name !== "help") {
            this.$router.push({
              name: "help",
              params: { section: "hotkeys", focusSearch: true },
            });
          } else if (this.$route.params.section !== "hotkeys") {
            this.$router.replace({
              name: "help",
              params: { section: "hotkeys", focusSearch: true },
            });
          } else if (!this.$refs.dialog.isSearchFocused()) {
            // Open on that tab already: back to its search field, and
            // closed if that's where the reader already is
            this.$refs.dialog.focusSearch();
          } else {
            this.$refs.dialog.$children[0].hide();
          }
          break;
        case "loadGame":
          if (this.$route.name !== "add") {
            this.$router.push({
              name: "add",
              params: { tab: "load" },
            });
          } else if (this.$route.params.tab !== "load") {
            this.$router.replace({
              name: "add",
              params: { tab: "load" },
            });
          } else {
            this.$refs.dialog.$children[0].hide();
          }
          break;
        case "loadOnlineGame":
          if (this.$route.name !== "add") {
            this.$router.push({
              name: "add",
              params: { tab: "load", type: "online" },
            });
          } else if (
            this.$route.params.tab !== "load" ||
            !this.$route.params.online
          ) {
            this.$router.replace({
              name: "add",
              params: { tab: "load", type: "online" },
            });
          } else {
            this.$refs.dialog.$children[0].hide();
          }
          break;
        case "newGame":
          if (this.$route.name !== "add") {
            this.$router.push({
              name: "add",
              params: { tab: "new" },
            });
          } else if (this.$route.params.tab !== "new") {
            this.$router.replace({
              name: "add",
              params: { tab: "new" },
            });
          } else {
            this.$refs.dialog.$children[0].hide();
          }
          break;
        case "online":
          if (this.$route.name !== "online") {
            this.$router.push({ name: "online" });
          } else {
            this.$refs.dialog.$children[0].hide();
          }
          break;
        case "preferences":
        case "settings":
          if (this.$route.name !== "settings") {
            this.$router.push({
              name: "settings",
              params: { category: "search" },
            });
          } else {
            this.$refs.dialog.$children[0].hide();
          }
          break;
        case "theme":
          // (the editors' own: opened beside the materials editor, shown
          // if a narrow screen hides it, or closed)
          if (this.$refs.dialog && this.$refs.dialog.toggleEditor) {
            this.$refs.dialog.toggleEditor("theme");
          } else {
            this.$router.push({ name: "theme" });
          }
          break;
        case "materials":
          // (as the theme hotkey: opened beside the theme editor, shown if
          // a narrow screen hides it, or closed)
          if (this.$refs.dialog && this.$refs.dialog.toggleEditor) {
            this.$refs.dialog.toggleEditor("materials");
          } else {
            this.$router.push({ name: "materials" });
          }
          break;
      }
    },
    miscShortkey({ srcKey }) {
      switch (srcKey) {
        case "clearAnnotations":
          this.$store.dispatch("game/CLEAR_ANNOTATIONS_OR_CLOSE");
          break;
        case "focusGame":
          this.$refs.gameSelector.$refs.select.showPopup();
          break;
        case "searchGames":
          this.$refs.gameSelector.toggleSearch(true);
          break;
        case "previousGame":
          if (this.$store.state.game.list.length > 1) {
            this.$refs.gameSelector.select(1);
          }
          break;
        case "toggleText":
          let tabs = [];
          if (this.hasAnalysis) {
            tabs.push("openings", "engines");
          }
          tabs.push("notes");
          if (this.hasChat) {
            tabs.push("chat");
          }
          this.textTab = tabs[(tabs.indexOf(this.textTab) + 1) % tabs.length];
          break;
        case "game/UNDO":
          this.undo();
          break;
        case "game/REDO":
          this.redo();
          break;
        case "game/IMPORT_FROM_CLIPBOARD":
        case "ui/OPEN":
          this.$store.dispatch(srcKey);
          break;
      }
    },
    addGame() {
      this.$router.push({ name: "add", params: { tab: "load" } });
    },
    account() {
      if (this.isAnonymous) {
        this.$router.push({ name: "login" });
      } else {
        this.$router.push({ name: "account" });
      }
    },
    info() {
      this.$router.push({ name: "info-view" });
    },
    edit() {
      this.$router.push({ name: "info-edit" });
    },
    duplicate() {
      this.$store.dispatch("game/ADD_GAME", this.$game);
    },
    share() {
      this.$refs.shareButton.share();
    },
    settings() {
      this.$router.push({ name: "settings" });
    },
    help() {
      this.$router.push({ name: "help", params: { section: "usage" } });
    },
    changelog() {
      this.$router.push({ name: "changelog" });
    },
    // Open the changelog once per load when the app has updated since the
    // user last read it. Called at the end of init(), by which point getGame()
    // has already replaced a shared game URL with "/", so the push can't
    // discard one. Only from the board route itself: dialog paths are
    // absolute, so pushing one over a deep link would drop that URL, and
    // pushing rather than replacing leaves the dialog's go-back close landing
    // back where the app started.
    maybeShowChangelog() {
      if (this.changelogChecked) {
        return;
      }
      this.changelogChecked = true;
      if (this.$route.name !== "local") {
        return;
      }
      if (
        shouldShowChangelogAfterUpdate({
          showAfterUpdate: this.$store.state.ui.showChangelogAfterUpdate,
        })
      ) {
        this.changelog();
      }
    },
    async checkForUpdates() {
      // In the theme's colors, like the notification that an update is ready
      const notifyResult = (message, icon) =>
        this.notify({ message, icon, position: "top-right", timeout: 5e3 });

      if (!navigator.serviceWorker) {
        return notifyResult(this.$t("error.updateCheckUnsupported"), "error");
      }

      // Held open for the duration of the check; the outcome replaces it.
      const dismissProgress = this.notify({
        message: this.$t("hint.checkingForUpdates"),
        icon: "update",
        position: "top-right",
        timeout: 0,
      });

      try {
        const registration = await navigator.serviceWorker.getRegistration();
        if (!registration) {
          return notifyResult(this.$t("error.updateCheckUnsupported"), "error");
        }

        await registration.update();

        // A new worker downloading or already waiting means an update was
        // found; register-service-worker's updated() hook announces it, so
        // stay quiet here and only speak up when there's nothing new.
        if (!registration.installing && !registration.waiting) {
          notifyResult(this.$t("success.upToDate"), "success");
        }
      } catch (error) {
        console.error("Update check failed:", error);
        notifyResult(this.$t("error.updateCheckFailed"), "error");
      } finally {
        dismissProgress();
      }
    },
    switchGame() {
      if (this.$store.state.game.list.length > 1) {
        this.$refs.gameSelector.select(1);
      }
    },
    showTextTab(value) {
      if (value !== this.textTab) {
        this.showTabSettings = false;
      }
      this.textTab = value;
    },
    openFiles(event) {
      this.nop(event);
      this.$store.dispatch("game/OPEN_FILES", event.dataTransfer.files);
    },
    nop(event) {
      event.stopPropagation();
      event.preventDefault();
    },
  },
  watch: {
    gamesInitialized() {
      this.init();
    },
    // game() {
    //   this.$store.dispatch("online/LISTEN_CURRENT_GAME");
    // },
    user(user, oldUser) {
      if (
        this.isOnline &&
        user &&
        (!oldUser || user.uid !== oldUser.uid) &&
        !this.$store.getters["online/playerFromUID"](user.uid) &&
        this.$store.getters["online/openPlayer"]
      ) {
        this.$router.push({ name: "join" });
      }
    },
    hasChat(hasChat) {
      if (!hasChat && this.textTab === "chat") {
        this.textTab = "notes";
      }
    },
  },
  beforeCreate() {
    // Load online functionality
    // if (process.env.DEV && this.$store.state.online) {
    //   this.$store.unregisterModule("online");
    // }
    // this.$store.registerModule("online", onlineStore);

    // Load analysis functionality
    if (process.env.DEV && this.$store.state.analysis) {
      this.$store.unregisterModule("analysis");
    }
    this.$store.registerModule("analysis", analysisStore);
    this.$store.commit("analysis/SET_BOT", this.$store.state.analysis.botID);

    // Redirect hash URLs
    if (location.hash.length && !this.$q.platform.is.electron) {
      const url = location.hash.substring(1);
      location.hash = "";
      this.$router.replace(url);
      location.reload();
      return;
    }

    // Initialize
    // this.$store.dispatch("online/INIT").then(() => {
    //   if (this.gameID) {
    //     // Check that the game is not already open
    //     const index = this.$store.state.game.list.findIndex(
    //       (game) => game.config.id === this.gameID
    //     );
    //     if (index >= 0) {
    //       this.$store.dispatch("game/SELECT_GAME", index);
    //     } else {
    //       // Add online game from URL
    //       this.$store
    //         .dispatch("online/LOAD_GAME", this.gameID)
    //         .then(() => {
    //           this.$router.replace("/");
    //         })
    //         .catch((error) => {
    //           this.notifyError(error);
    //         });
    //     }
    //   }
    // });
  },
  mounted() {
    this.init();

    // Listen for dropped files
    if (window.File && window.FileReader && window.FileList && window.Blob) {
      window.addEventListener("drop", this.openFiles, true);
      window.addEventListener("dragover", this.nop, true);
      window.addEventListener("dragleave", this.nop, true);
    }
  },
  beforeDestroy() {
    window.removeEventListener("drop", this.openFiles);
    window.removeEventListener("dragover", this.nop);
    window.removeEventListener("dragleave", this.nop);
  },
};
</script>

<style lang="scss">
#left-drawer,
#right-drawer {
  .q-drawer {
    background: var(--q-color-panel);
    // Everything in a drawer sits on `panel`, not `ui`.
    @include surface-tint(panelDark);
    .q-drawer__content {
      overflow: hidden;
    }
  }
  .drawer-resize-handle {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 6px;
    cursor: col-resize;
    // Above the scrollbars of Notes and Analysis
    z-index: 4;
  }
}

#left-drawer .drawer-resize-handle {
  right: 0;
  // Narrower, to leave most of the PTN's scrollbar (10px) to grab
  width: 4px;
}

#right-drawer .drawer-resize-handle {
  left: 0;
}

#right-drawer {
  .q-tabs {
    height: $toolbar-min-height;
  }
  .q-tab-panel {
    padding: 0;
  }
}

#fab .q-btn__wrapper {
  transition: padding $generic-hover-transition;
}
</style>
