<template>
  <q-page-sticky :position="position" :offset="offset">
    <div
      :class="[
        'board-toggles',
        'q-gutter-sm',
        toggleLayout === 'column' ? 'q-pt-sm column' : 'q-pl-sm row',
      ]"
    >
      <FullscreenToggle
        @contextmenu.prevent
        :target="fullscreenTarget"
        class="dimmed-btn"
        v-ripple="false"
        :color="fg"
        :size="size"
        flat
        round
      />

      <q-btn
        v-if="shown.includes('prefs')"
        @contextmenu.prevent="$openSettings('board')"
        icon="settings"
        class="dimmed-btn board-prefs-btn"
        v-ripple="false"
        :color="fg"
        :size="size"
        flat
        round
      >
        <hint>{{ $t("Board Preferences") }}</hint>

        <q-menu transition-show="none" transition-hide="none" square>
          <!-- The menu is as wide as its open section. A section that
               closes only stops taking up width when its own slide ends, so
               the width follows that as well as each change -->
          <smooth-reflow width-only :options="menuReflow">
            <q-list class="board-menu">
              <setting-row
                :entry="themeEntry"
                :dark="$store.state.ui.theme.accentDark"
                flush
              />

              <q-separator />

              <settings-section
                v-for="s in sections"
                :key="s.key"
                :category="s.category"
                :section="s.section"
                :ids="s.ids"
                :omit="s.omit"
                :title="s.title && $t(s.title)"
                :dark="$store.state.ui.theme.accentDark"
                :open="Boolean(boardMenuSections[s.key])"
                @update:open="setSectionOpen(s.key, $event)"
                collapsible
              />

              <template v-if="!isEmbedded">
                <q-separator />
                <settings-link category="board" />
              </template>
            </q-list>
          </smooth-reflow>
        </q-menu>
      </q-btn>

      <!-- Shows what it switches to: 2D, or the tilted view used last, as
           its hotkey does. A right-click or long-press switches to the other
           tilted view -->
      <q-btn
        v-if="shown.includes('3d')"
        @contextmenu.prevent="swapTiltedView"
        @click="toggleBoard3D"
        :icon="board3D ? '2d' : '3d'"
        :disable="board3DState.disabled"
        class="dimmed-btn board-3d-btn"
        v-ripple="false"
        :color="fg"
        :size="size"
        flat
        round
      >
        <hint @before-show="askWebGL">
          {{ $t(board3DTarget) }}
          <div v-if="hotkeys.UI.board3D">
            {{ $t("Hotkey") }}: {{ hotkeysFormatted.UI.board3D }}
          </div>
          <div v-if="$store.state.ui.webGL !== false">
            {{ $t("hint.rightClick", { action: $t(otherTiltedTarget) }) }}
          </div>
        </hint>
      </q-btn>

      <q-btn
        v-if="shown.includes('transform')"
        @contextmenu.prevent="resetTransform"
        direction="down"
        icon="rotate_180"
        class="dimmed-btn board-transform-btn"
        v-ripple="false"
        :color="fg"
        :size="size"
        flat
        round
        v-shortkey="hotkeys.TRANSFORMS"
        @shortkey="transformHotkey"
      >
        <hint>{{ $t("Transform Board") }}</hint>

        <q-menu transition-show="none" transition-hide="none" auto-close square>
          <q-list>
            <q-item @click="rotate180" clickable v-ripple>
              <q-item-section side>
                <q-icon name="rotate_180" />
              </q-item-section>
              <q-item-section>
                <q-item-label>{{ $t("Rotate 180") }}</q-item-label>
              </q-item-section>
              <hint v-if="hotkeys.TRANSFORMS.rotate180">
                {{ $t("Hotkey") }}: {{ hotkeysFormatted.TRANSFORMS.rotate180 }}
              </hint>
            </q-item>
            <q-item @click="rotateLeft" clickable v-ripple>
              <q-item-section side>
                <q-icon name="rotate_left" />
              </q-item-section>
              <q-item-section>
                <q-item-label>{{ $t("Rotate Left") }}</q-item-label>
              </q-item-section>
              <hint v-if="hotkeys.TRANSFORMS.rotateLeft">
                {{ $t("Hotkey") }}: {{ hotkeysFormatted.TRANSFORMS.rotateLeft }}
              </hint>
            </q-item>
            <q-item @click="rotateRight" clickable v-ripple>
              <q-item-section side>
                <q-icon name="rotate_right" />
              </q-item-section>
              <q-item-section>
                <q-item-label>{{ $t("Rotate Right") }}</q-item-label>
              </q-item-section>
              <hint v-if="hotkeys.TRANSFORMS.rotateRight">
                {{ $t("Hotkey") }}:
                {{ hotkeysFormatted.TRANSFORMS.rotateRight }}
              </hint>
            </q-item>
            <q-item @click="flipHorizontal" clickable v-ripple>
              <q-item-section side>
                <q-icon name="flip_horizontal" />
              </q-item-section>
              <q-item-section>
                <q-item-label>{{ $t("Flip Horizontally") }}</q-item-label>
              </q-item-section>
              <hint v-if="hotkeys.TRANSFORMS.flipHorizontal">
                {{ $t("Hotkey") }}:
                {{ hotkeysFormatted.TRANSFORMS.flipHorizontal }}
              </hint>
            </q-item>
            <q-item @click="flipVertical" clickable v-ripple>
              <q-item-section side>
                <q-icon name="flip_vertical" />
              </q-item-section>
              <q-item-section>
                <q-item-label>{{ $t("Flip Vertically") }}</q-item-label>
              </q-item-section>
              <hint v-if="hotkeys.TRANSFORMS.flipVertical">
                {{ $t("Hotkey") }}:
                {{ hotkeysFormatted.TRANSFORMS.flipVertical }}
              </hint>
            </q-item>
            <q-separator />
            <q-item
              @click="resetTransform"
              :disable="!isTransformed"
              clickable
              v-ripple
            >
              <q-item-section side>
                <q-icon name="close" />
              </q-item-section>
              <q-item-section>
                <q-item-label>{{ $t("Reset") }}</q-item-label>
              </q-item-section>
              <hint v-if="hotkeys.TRANSFORMS.resetTransform">
                {{ $t("Hotkey") }}:
                {{ hotkeysFormatted.TRANSFORMS.resetTransform }}
              </hint>
            </q-item>
            <q-item
              @click="applyTransform"
              :disable="!isTransformed"
              clickable
              v-ripple
            >
              <q-item-section side>
                <q-icon name="apply" />
              </q-item-section>
              <q-item-section>
                <q-item-label>{{ $t("Apply") }}</q-item-label>
              </q-item-section>
              <hint v-if="hotkeys.TRANSFORMS.applyTransform">
                {{ $t("Hotkey") }}:
                {{ hotkeysFormatted.TRANSFORMS.applyTransform }}
              </hint>
            </q-item>
          </q-list>
        </q-menu>
      </q-btn>

      <!-- Shows the mode that's on, or the one it opens. A right-click or
           long-press switches to the other -->
      <q-btn
        v-if="shown.includes('highlighter')"
        @contextmenu.prevent="switchAnnotationMode"
        @click="toggleAnnotating"
        @shortkey="annotationHotkey"
        v-shortkey="annotationHotkeys"
        :icon="annotationMode === 'arrow' ? 'arrows' : 'highlighter'"
        class="annotate-btn"
        :class="{ 'dimmed-btn': !isAnnotating }"
        v-ripple="false"
        :color="isAnnotating ? '' : fg"
        :style="{ color: isAnnotating ? annotationColor : '' }"
        :size="size"
        flat
        round
      >
        <hint>
          {{ $t("Annotate") }}
          <div v-if="hotkeys.ANNOTATIONS.highlighter">
            {{ $t("Toggle Highlighter") }}:
            {{ hotkeysFormatted.ANNOTATIONS.highlighter }}
          </div>
          <div v-if="hotkeys.ANNOTATIONS.arrows">
            {{ $t("Toggle Arrows") }}:
            {{ hotkeysFormatted.ANNOTATIONS.arrows }}
          </div>
          <div>
            {{
              $t("hint.rightClick", {
                action: $t(
                  annotationMode === "arrow"
                    ? "Switch to Highlighter"
                    : "Switch to Arrows"
                ),
              })
            }}
          </div>
        </hint>
      </q-btn>
    </div>
  </q-page-sticky>
</template>

<script>
import FullscreenToggle from "./FullscreenToggle";
import SettingsLink from "../settings/SettingsLink";

import { HOTKEYS, HOTKEYS_FORMATTED } from "../../keymap";
import { byId } from "../../settings/registry";
import { boardViewFlags } from "../../utils/boardView";
import {
  board3DState,
  fullscreenCapable,
  shownBoardToggles,
} from "./boardToggles";

// The board menu's sections, in order
const SECTIONS = [
  { key: "onBoard", category: "board", section: "onBoard" },
  { key: "aroundBoard", category: "board", section: "aroundBoard" },
  {
    key: "analysis",
    category: "analysis",
    section: "onBoard",
    ids: [
      "ui:showToolbarAnalysis",
      "action:analysisVisuals",
      "ui:showAnalysisBoard",
      "ui:showEval",
    ],
    title: "settings.categories.analysis",
  },
  { key: "view", category: "board", section: "view" },
  { key: "scene3d", category: "board", section: "scene3d" },
  { key: "sound", category: "board", section: "sound" },
];

// The hotkeys that turn or flip the board: held down, the 3D board's change
// of Quality tier waits till they are let go
const HELD_TRANSFORMS = [
  "rotate180",
  "rotateLeft",
  "rotateRight",
  "flipHorizontal",
  "flipVertical",
];
// Cmd on a Mac, the Windows key elsewhere ("OS" in older Firefox): a Mac
// sends no keyup for a key let go while Cmd is down
const META = ["Meta", "OS"];

export default {
  name: "BoardToggles",
  created() {
    // Not data: the template never shows them
    this.lastKeydown = null;
    this.heldKey = null;
  },
  mounted() {
    window.addEventListener("keydown", this.onKeydown, true);
    window.addEventListener("keyup", this.onKeyup, true);
  },
  beforeDestroy() {
    window.removeEventListener("keydown", this.onKeydown, true);
    window.removeEventListener("keyup", this.onKeyup, true);
    this.releaseKey();
  },
  components: { FullscreenToggle, SettingsLink },
  props: ["fullscreenTarget"],
  data() {
    return {
      hotkeys: HOTKEYS,
      hotkeysFormatted: HOTKEYS_FORMATTED,
      menuReflow: {
        transitionEvent: {
          selector: ".q-expansion-item__content",
          propertyName: "height",
        },
      },
      themeEntry: byId("ui:themeID"),
    };
  },
  computed: {
    sections() {
      return this.$store.getters["game/hidesAnalysis"]
        ? SECTIONS.filter(({ key }) => key !== "analysis")
        : SECTIONS;
    },
    isEmbedded() {
      return this.$store.state.ui.embed;
    },
    // The buttons shown, which the board makes room for too
    shown() {
      return shownBoardToggles(
        this.$store.state,
        this.$store.getters["game/disabledOptions"],
        fullscreenCapable(this.$q)
      );
    },
    board3D() {
      return this.$store.state.ui.board3D;
    },
    // The view the 3D button switches to: 2D from a tilted view, or else
    // the tilted view used last (utils/boardView.js), but 2.5D where the
    // browser can't draw the 3D scene, as the board then shows
    board3DTarget() {
      const { board25D, webGL } = this.$store.state.ui;
      return this.board3D
        ? "2D Board"
        : board25D || webGL === false
        ? "2.5D Board"
        : "3D Board";
    },
    // What a right-click switches to: the tilted view not used last
    otherTiltedTarget() {
      return this.$store.state.ui.board25D ? "3D Board" : "2.5D Board";
    },
    // As the Board View row's
    board3DState() {
      return board3DState(
        this.$store.state,
        this.$store.getters["game/disabledOptions"]
      );
    },
    // One button for annotating, in the color of the mode that's on; H and
    // A open the Highlighter and Arrows
    isAnnotating() {
      return this.$store.getters["game/isAnnotating"];
    },
    // The mode that's on, or the one the button opens: the one used last
    annotationMode() {
      return (
        this.$store.getters["game/annotationMode"] ||
        this.$store.state.ui.lastAnnotationMode
      );
    },
    annotationColor() {
      const ui = this.$store.state.ui;
      return (
        (this.$store.state.game.arrowsEnabled
          ? ui.arrowColor
          : ui.highlighterColor) || ui.theme.colors.primary
      );
    },
    annotationHotkeys() {
      const { highlighter, arrows } = this.hotkeys.ANNOTATIONS;
      return { highlighter, arrows };
    },
    boardMenuSections() {
      return this.$store.state.ui.boardMenuSections;
    },
    fg() {
      return this.$store.getters["ui/overSceneDark"] ? "textLight" : "textDark";
    },
    size() {
      return this.$store.state.ui.isSmallToggles ? "sm" : "md";
    },
    toggleLayout() {
      return this.$store.state.ui.toggleLayout;
    },
    position() {
      return "top-left";
    },
    offset() {
      return [0, 0];
    },
    boardTransform() {
      return this.$store.state.ui.boardTransform;
    },
    isTransformed() {
      return Boolean(this.boardTransform[0] || this.boardTransform[1]);
    },
  },
  methods: {
    // One section at a time: opening one closes the rest
    setSectionOpen(key, open) {
      const sections = {};
      this.sections.forEach((section) => {
        sections[section.key] = open && section.key === key;
      });
      this.$store.dispatch("ui/SET_UI", ["boardMenuSections", sections]);
    },
    // Before the 3D button's hint first shows: whether this browser can
    // make a WebGL 2 context, the 3D scene's (the context let go at once)
    askWebGL() {
      if (this.$store.state.ui.webGL !== null) {
        return;
      }
      let context = null;
      try {
        context = document.createElement("canvas").getContext("webgl2");
      } catch (error) {
        context = null;
      }
      if (context) {
        const lose = context.getExtension("WEBGL_lose_context");
        if (lose) lose.loseContext();
      }
      this.$store.commit("ui/SET_WEBGL", Boolean(context));
    },
    resetTransform() {
      this.$store.dispatch("ui/RESET_TRANSFORM");
    },
    applyTransform() {
      this.$store.dispatch("game/APPLY_TRANSFORM", this.boardTransform);
    },
    rotate180() {
      this.$store.dispatch("ui/ROTATE_180");
    },
    rotateLeft() {
      this.$store.dispatch("ui/ROTATE_LEFT");
    },
    rotateRight() {
      this.$store.dispatch("ui/ROTATE_RIGHT");
    },
    flipHorizontal() {
      this.$store.dispatch("ui/FLIP_HORIZONTAL");
    },
    flipVertical() {
      this.$store.dispatch("ui/FLIP_VERTICAL");
    },
    transformHotkey({ srcKey }) {
      this[srcKey]();
      if (HELD_TRANSFORMS.includes(srcKey) && this.lastKeydown) {
        this.holdKey(this.lastKeydown);
      }
    },
    // A transform's hotkey held down, from its keydown till its keyup (or
    // a sign the keyup may never come: Cmd, focus lost, the page hidden)
    holdKey({ key, code }) {
      if (!this.heldKey) {
        window.addEventListener("blur", this.releaseKey);
        document.addEventListener("visibilitychange", this.releaseKey);
        this.$store.commit("ui/SET_TRANSFORM_HELD", true);
      }
      this.heldKey = { key, code };
    },
    releaseKey() {
      if (this.heldKey) {
        this.heldKey = null;
        window.removeEventListener("blur", this.releaseKey);
        document.removeEventListener("visibilitychange", this.releaseKey);
        this.$store.commit("ui/SET_TRANSFORM_HELD", false);
      }
    },
    // The latest keydown, seen before vue-shortkey handles it, for its
    // `key` and `code`, which the shortkey event does not carry
    onKeydown(event) {
      this.lastKeydown = { key: event.key, code: event.code };
      if (this.heldKey && META.includes(event.key)) {
        this.releaseKey();
      }
    },
    onKeyup(event) {
      const held = this.heldKey;
      if (
        held &&
        (event.key === held.key ||
          (held.code && event.code === held.code) ||
          META.includes(event.key))
      ) {
        this.releaseKey();
      }
    },
    // As the D hotkey does
    toggleBoard3D() {
      this.$store.dispatch("ui/TOGGLE_UI", "board3D");
    },
    // A right-click or long-press: the tilted view not used last, from 2D
    // as well, unless the browser can't draw the 3D scene (the board then
    // shows 2.5D for both)
    swapTiltedView() {
      if (this.board3DState.disabled) {
        return;
      }
      this.askWebGL();
      if (this.$store.state.ui.webGL === false) {
        return;
      }
      const view = this.$store.state.ui.board25D ? "3d" : "2.5d";
      Object.entries(boardViewFlags(view)).forEach((flag) =>
        this.$store.dispatch("ui/SET_UI", flag)
      );
    },
    // Opens the mode used last, or closes the one that's on
    toggleAnnotating() {
      this.$store.dispatch("game/TOGGLE_ANNOTATING");
    },
    // A right-click or long-press: the other mode, opened if none is on, as
    // the 3D button's opens the other tilted view
    switchAnnotationMode() {
      this.$store.dispatch(
        "game/SET_ANNOTATION_MODE",
        this.annotationMode === "arrow" ? "highlight" : "arrow"
      );
    },
    // H and A: the key of the mode that's on closes it, the other's switches
    annotationHotkey({ srcKey }) {
      const state = this.$store.state.game;
      if (srcKey === "highlighter") {
        this.$store.dispatch(
          "game/SET_HIGHLIGHTER_ENABLED",
          !state.highlighterEnabled
        );
      } else if (srcKey === "arrows") {
        this.$store.dispatch("game/SET_ARROWS_ENABLED", !state.arrowsEnabled);
      }
    },
  },
};
</script>
