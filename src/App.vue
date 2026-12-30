<template>
  <div id="q-app" class="absolute-fit no-scroll">
    <router-view ref="layout" />
    <ViewportDebug v-if="viewportDebug" />
  </div>
</template>

<script>
import ICONS from "./icons";
import { postMessage, withoutEcho } from "./utilities";
import { isEqual, isString } from "lodash";
import { preload as preloadTakAnnotator } from "./bots/tak-annotator";
import { loadWinKind } from "./bots/winKind";
import Game from "./Game";

const _playtakSvgReq = require("./assets/playtak.svg");
const PLAYTAK_SVG =
  typeof _playtakSvgReq === "string"
    ? _playtakSvgReq
    : _playtakSvgReq.default || _playtakSvgReq;

// The SELECTION an embed starts with, which isn't sent
const NOTHING_SELECTED = {
  holding: 0,
  squares: [],
  moveset: [],
  dropped: [],
  piece: null,
};

// Whether a key press is one of `hostKeys`, each a `key` ("q", in either
// case) or a `code` ("KeyQ"). Ctrl, Alt and Meta make it another shortcut.
const isHostKey = ({ key, code, ctrlKey, altKey, metaKey }, hostKeys) => {
  if (!key || ctrlKey || altKey || metaKey) {
    return false;
  }
  const keys = isString(hostKeys) ? hostKeys.split(",") : hostKeys;
  return (
    Array.isArray(keys) &&
    keys.some(
      (hostKey) =>
        String(hostKey) === code ||
        String(hostKey).toLowerCase() === key.toLowerCase()
    )
  );
};

export default {
  name: "App",
  components: {
    // The keyboard's measures, with ?vvdebug only (loaded only then)
    ViewportDebug: () => import("./components/general/ViewportDebug.vue"),
  },
  data() {
    return {
      viewportDebug: new URLSearchParams(window.location.search).has("vvdebug"),
    };
  },
  created() {
    if (process.env.DEV) {
      window.app = this;
      window.Game = Game;
    }

    // Handle virtual keyboard
    if ("visualViewport" in window) {
      window.visualViewport.addEventListener("resize", (event) => {
        document.body.style.setProperty(
          "--vvh",
          window.visualViewport.height + "px"
        );
        this.$nextTick(() => {
          const selection = window.getSelection();
          if (
            selection &&
            selection.focusNode &&
            selection.focusNode.scrollIntoViewIfNeeded
          ) {
            selection.focusNode.scrollIntoViewIfNeeded();
          }
        });
      });
    }

    // Initialize local DB
    this.$store.dispatch("game/INIT");

    // Load the tak annotator's wasm up front when auto-annotation is on.
    // Its checks are deadline-bound on the insert path, so leaving init to
    // the first one costs that ply its mark.
    if (this.$store.state.ui.autoAnnotateTak) {
      preloadTakAnnotator();
    }
    // Likewise what tells a road win from a flat win, for the first score. An
    // embed waits for a score that needs it.
    if (!this.$store.state.ui.embed) {
      loadWinKind();
    }

    // Map icons
    this.$q.iconMapFn = (name) => {
      if (name === "playtak") {
        return { icon: `img:${PLAYTAK_SVG}` };
      }
      const icon = ICONS[name];
      if (icon !== undefined) {
        return { icon };
      }
    };

    // Load theme
    this.$store.dispatch("ui/SET_THEME", this.$store.state.ui.themeID);

    // Embed API Listeners
    const runAction = (data) => {
      switch (data.action) {
        case "SET_NAME":
          this.$refs.layout.title = data.value;
          this.$store.commit("game/SET_NAME", { newName: data.value });
          break;
        case "PLAY":
          if (this.$refs.layout.$refs.playControls) {
            this.$refs.layout.$refs.playControls.play();
          }
          break;
        case "PAUSE":
          if (this.$refs.layout.$refs.playControls) {
            this.$refs.layout.$refs.playControls.pause();
          }
          break;
        case "PLAY_PAUSE":
          if (this.$refs.layout.$refs.playControls) {
            this.$refs.layout.$refs.playControls.playpause();
          }
          break;
        case "SET_UI":
          if (isString(data.value)) {
            data.value = JSON.parse(data.value);
          }
          return Promise.all(
            Object.keys(data.value).map((key) =>
              this.$store.dispatch("ui/SET_UI", [key, data.value[key]])
            )
          );
        case "SHOW_NAMES":
          this.$refs.layout.showNames = data.value;
          break;
        case "SET_GAME_TIME": {
          const payload = {
            ...(data.value || {}),
          };
          const localNow = performance.now();
          if (payload.lastTimeUpdateWall !== undefined) {
            // Translate a shared wall-clock timestamp (Date.now() in the sender)
            // into this iframe's performance.now() reference frame. This
            // compensates for postMessage transit delay so the countdown stays
            // in sync with the sender's clock.
            const elapsedWall = Date.now() - payload.lastTimeUpdateWall;
            payload.lastTimeUpdate = localNow - elapsedWall;
            delete payload.lastTimeUpdateWall;
          } else if (payload.lastTimeUpdate === undefined) {
            payload.lastTimeUpdate = localNow;
          }
          return this.$store.dispatch("game/SET_GAME_TIME", payload);
        }
        case "SET_GAME_TIMER_TURN":
          return this.$store.dispatch("game/SET_GAME_TIMER_TURN", data.value);
        case "SET_TIMER_LIVE":
          return this.$store.dispatch("game/SET_TIMER_LIVE", data.value);
        case "SET_GAME":
        case "SET_CURRENT_PTN":
        case "SET_PLAYER":
        case "DELETE_PLY":
        case "DELETE_BRANCH":
        case "APPLY_TRANSFORM":
          return this.$store.dispatch("game/" + data.action, data.value);
        case "HIGHLIGHT_SQUARES":
        case "SET_EVAL":
        case "SET_ANALYSIS":
        case "SELECT_SQUARE":
        case "SELECT_PIECE":
        case "APPEND_PLY":
        case "INSERT_PLY":
        case "INSERT_PLIES":
        case "PREV":
        case "NEXT":
        case "SET_TARGET":
        case "GO_TO_PLY":
        case "PROMOTE_BRANCH":
        case "MAKE_BRANCH_MAIN":
        case "RENAME_BRANCH":
        case "TOGGLE_EVALUATION":
        case "EDIT_NOTE":
        case "ADD_NOTE":
        case "ADD_NOTES":
        case "SET_NOTES":
        case "REMOVE_NOTE":
          return this.$store.dispatch("game/" + data.action, data.value || {});
        case "FIRST":
        case "LAST":
        case "PREV_BRANCH":
        case "NEXT_BRANCH":
        case "PARENT_BRANCH":
        case "PARENT_MAIN_BRANCH":
        case "LAST_CHILD_BRANCH":
        case "UNDO":
        case "REDO":
        case "TRIM_BRANCHES":
        case "TRIM_TO_BOARD":
        case "TRIM_TO_PLY":
        case "CANCEL_MOVE":
          return this.$store.dispatch("game/" + data.action);
        case "TOGGLE_UI":
        case "NOTIFY":
        case "NOTIFY_ERROR":
        case "NOTIFY_SUCCESS":
        case "NOTIFY_WARNING":
        case "NOTIFY_HINT":
        case "DISMISS_NOTIFY":
          return this.$store.dispatch("ui/" + data.action, data.value);
        case "ROTATE_180":
        case "ROTATE_LEFT":
        case "ROTATE_RIGHT":
        case "FLIP_HORIZONTAL":
        case "FLIP_VERTICAL":
        case "RESET_TRANSFORM":
          return this.$store.dispatch("ui/" + data.action);
        case "GET_THEME":
          // The theme on the board, which an inline theme from SET_UI or the
          // URL may not be among the saved themes
          postMessage("GET_THEME", this.$store.state.ui.theme);
          break;
        case "GET_THEMES":
          postMessage("GET_THEMES", this.$store.getters["ui/themes"]);
          break;
        case "GET_URL":
          postMessage(
            "GET_URL",
            this.$store.getters["ui/url"](this.$game, {
              name: this.$game.name,
              origin: true,
              state: true,
            })
          );
          break;
        default:
          if (data.action) {
            throw `Invalid action: "${data.action}"`;
          }
      }
    };
    const handleMessage = ({ data, source }) => {
      if (source === window) {
        return;
      }
      if (this.$store.state.ui.echoHostCommands) {
        runAction(data);
      } else {
        // The host knows what it sent: it is told only what happens at the
        // board
        withoutEcho(() => runAction(data));
      }
    };
    if (process.env.DEV) {
      window.removeEventListener("message", handleMessage);
    }
    window.addEventListener("message", handleMessage);

    // Watch offline status
    this.$store.dispatch("ui/SET_UI", ["offline", !navigator.onLine]);
    window.addEventListener("online", () =>
      this.$store.dispatch("ui/SET_UI", ["offline", false])
    );
    window.addEventListener("offline", () =>
      this.$store.dispatch("ui/SET_UI", ["offline", true])
    );

    // Forward unhandled keyboard events to parent window.
    // Keys are "unhandled" when vue-shortkey didn't match them
    // (e.g. navigation keys when disableNavigation is true,
    //  because NavControls and its v-shortkey bindings are not rendered).
    const isTyping = ({ target }) =>
      ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
      target.isContentEditable;
    const forwardKey = (event) =>
      postMessage("UNHANDLED_KEY", {
        key: event.key,
        code: event.code,
        keyCode: event.keyCode,
        shiftKey: event.shiftKey,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
        repeat: event.repeat,
      });
    const forwardUnhandledKey = (event) => {
      if (isTyping(event)) return;
      if (event.defaultPrevented) return;
      // Esc closes an open menu
      if (event.key === "Escape" && document.querySelector(".q-menu")) return;
      // The board may have used the press that a held Esc or Enter repeats
      if (event.repeat && ["Escape", "Enter"].includes(event.key)) return;
      forwardKey(event);
    };
    if (process.env.DEV) {
      window.removeEventListener("keydown", forwardUnhandledKey);
    }
    window.addEventListener("keydown", forwardUnhandledKey);

    // The keys an embed's host has claimed go straight to it, before
    // vue-shortkey (which listens on the document) can take them
    const forwardHostKey = (event) => {
      const { embed, hostKeys } = this.$store.state.ui;
      if (!embed || !isHostKey(event, hostKeys) || isTyping(event)) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      forwardKey(event);
    };
    window.addEventListener("keydown", forwardHostKey, true);
  },
  watch: {
    "$store.state.game.position": {
      handler(position) {
        if (!position) {
          return;
        }

        position = {
          ...position,
          move: position.move ? position.move.linenum.number : null,
          ply: position.ply ? position.ply.text : null,
          prevPly: position.prevPly ? position.prevPly.text : null,
          nextPly: position.nextPly ? position.nextPly.text : null,
          flats: this.$store.state.game.board.flats,
        };

        postMessage("GAME_STATE", position);
      },
      deep: true,
    },
    "$store.state.game.hoveredSquare"(square) {
      if (this.$store.state.ui.embed) {
        postMessage("HOVER_SQUARE", square || null);
      }
    },
    "$store.state.game.selected": {
      handler(selected) {
        if (!this.$store.state.ui.embed) {
          return;
        }
        const firstPiece = selected.pieces[0];
        const moveset = selected.moveset.concat();
        const selection = {
          holding: selected.pieces.length,
          squares: selected.squares.map((square) => square.static.coord),
          moveset,
          dropped: moveset.slice(1),
          // A piece from the reserve has no square yet
          piece:
            firstPiece && !firstPiece.square
              ? firstPiece.isStanding
                ? "wall"
                : firstPiece.type
              : null,
        };

        // The watcher also fires on load and when only other fields of the
        // pieces or squares change
        if (isEqual(selection, this.lastSelection || NOTHING_SELECTED)) {
          return;
        }
        this.lastSelection = selection;
        postMessage("SELECTION", selection);
      },
      deep: true,
    },
  },
};
</script>
