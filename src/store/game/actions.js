import Vue from "vue";
import { Loading, Platform } from "quasar";
import { i18n } from "../../boot/i18n";
import { compact, isEmpty, isEqual, isString, throttle } from "lodash";
import {
  notifyError,
  notifyHint,
  notifyWarning,
  notifyUndo,
} from "../../utilities";
import { TPStoPNG } from "tps-ninja/src/TPStoPNG.js";
import { TPStoSVGString } from "tps-ninja/src/TPStoSVG.js";
import { imageOptions } from "../../utils/imageExport";
import { getSyncedMainlinePlyIDs } from "../../bots/liveFollow";
import { openLocalDB, getGameKey } from "./db";
import { ensureStoragePersistence } from "../../utils/storagePersistence";
import Game from "../../Game";
import { getLocalConfig, isMirrored, withUnseen } from "../../Game/online";
import TPS from "../../Game/PTN/TPS";
import { sanitizeBotName, stripClockTags } from "../../Game/PTN/Comment";
import Ply from "../../Game/PTN/Ply";
import Linenum from "../../Game/PTN/Linenum";
import Tag from "../../Game/PTN/Tag";
import router from "../../router";
import { parseURLparams } from "../../router/routes";
import {
  fetchPlaytakOngoingGames,
  followPlaytakGame,
  mergeEndedPlaytakGame,
  formatPlaytakClockTag,
  getPlaytakFollowSessionID,
  getPlaytakIDFromGame,
  isPlaytakGameMainlineEnded,
  isPlaytakFollowSessionActive,
  PLAYTAK_API_BASE_URL,
  PLAYTAK_API_HAS_LIVE_GAMES,
  PLAYTAK_START_TIMEOUT_ERROR,
  resyncPlaytakGame,
  stopPlaytakOngoingGamesSession,
  stopPlaytakFollowSession,
} from "./playtak";
import {
  annotateGame as annotateGameTak,
  annotatePlies as annotatePliesTak,
  checkPliesForTak,
  checkPlyForTak,
  checkAppendPlyForTak,
  isAutoAnnotateEnabled,
  pieceCounts,
  TAK_SIZES,
} from "../../bots/tak-annotator";
import { winKindLoading, withWinKinds } from "../../bots/winKind";

let gamesDB;

const isHtmlResponseText = (text) => {
  const trimmed = String(text || "").trim();
  return /^<!doctype html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed);
};

const parseJsonSafe = (text) => {
  try {
    return JSON.parse(text);
  } catch (error) {
    return null;
  }
};

const scheduleNotesSaveCurrentGame = throttle(
  (dispatch) => {
    dispatch("SAVE_CURRENT_GAME", true);
  },
  1000,
  { leading: false, trailing: true }
);

const saveCurrentGameForNotes = (dispatch, immediate = false) => {
  if (immediate) {
    scheduleNotesSaveCurrentGame.cancel();
    dispatch("SAVE_CURRENT_GAME", true);
    return;
  }
  scheduleNotesSaveCurrentGame(dispatch);
};

// Whether the current game is locked (see online/isLocked), so nobody but the
// server may change it. Undefined in embeds, which have no online module
const isLocked = (rootGetters) => Boolean(rootGetters["online/isLocked"]);

// Every move of a game's PTN and the branch it's in, without the notes and
// marks
const movesOf = (ptn) =>
  new Game({ ptn }).plies.map((ply) => ply && [ply.branch, ply.text]);

// Whether undoing or redoing to `ptn` would change a locked game's moves. Its
// notes are still the viewer's to undo
const isLockedChange = (rootGetters, ptn) =>
  Boolean(
    ptn &&
      isLocked(rootGetters) &&
      !isEqual(movesOf(ptn), movesOf(Vue.prototype.$game.ptn))
  );

const preservesProtectedMainlineForBranchMutation = (game, mutation, arg) => {
  if (!game || !game.getProtectedMainlinePlies().length) {
    return true;
  }

  const candidate = new Game({
    ptn: game.ptn,
    state: game.minState,
    config: game.config,
  });
  mutation(candidate, arg);
  return game.preservesProtectedMainline(candidate.ptn);
};

const getPlayTakLoadedPTN = (text) => {
  if (!isString(text)) {
    return "";
  }

  const value = text.trim();
  if (!/^https?:\/\/(?:(?:www|beta)\.)?playtak\.com\/?/i.test(value)) {
    return "";
  }

  try {
    const url = new URL(value);
    const load = url.searchParams.get("load");
    return load ? load.replace(/\r\n/g, "\n").trim() : "";
  } catch (error) {
    return "";
  }
};

export const INIT = function ({ commit, state }) {
  if (!Platform.within.iframe) {
    openLocalDB()
      .then(async (db) => {
        gamesDB = db;
        const games = (await db.getAllFromIndex("games", "lastSeen")).reverse();
        commit("INIT", games);
        if (games.length) {
          // Existing users already have games worth protecting, so ask on the
          // first load rather than waiting for them to open another game.
          ensureStoragePersistence();
        }
      })
      .catch(notifyError);
  }
};

const isPrivateOnlineGame = (config) =>
  "isPrivate" in config
    ? Boolean(config.isPrivate)
    : config.collection === "gamesPrivate";

export const SET_GAME = function ({ commit, dispatch }, game) {
  // If a follow session is active for a different PlayTak game (or for any
  // game when the new active game is not playtakLive), stop it now so the
  // auto-follow check below can start a fresh session for the incoming
  // game. Compare by playtak id rather than gameName because gameName is
  // populated only after Observe arrives — between SET_GAME and Observe,
  // a switch to another playtakLive game would otherwise see a "running"
  // session and silently skip auto-follow, leaving the new game without a
  // live connection until the user clicks Reconnect.
  const activeSessionID = getPlaytakFollowSessionID();
  if (activeSessionID) {
    const newGamePlaytakID = parseInt(
      String((game && game.config && game.config.playtakID) || "").trim(),
      10
    );
    if (
      !Number.isFinite(newGamePlaytakID) ||
      newGamePlaytakID !== activeSessionID
    ) {
      dispatch("STOP_PLAYTAK_FOLLOW");
    }
  }

  const title = game.name + " — " + i18n.t("app_title");
  const previousConfig = this.state.game.config;
  const hadUnseen = Boolean(game.config && game.config.unseen);
  commit("SET_GAME", game);
  if (hadUnseen) {
    dispatch("SAVE_CURRENT_GAME", false);
  }

  // Stop listening to the previous online game, and listen to this one once
  // signed in (online/INIT listens to it otherwise)
  const config = this.state.game.config;
  const onlineID = config && config.isOnline ? config.id : null;
  if (
    previousConfig &&
    previousConfig.isOnline &&
    previousConfig.id &&
    previousConfig.id !== onlineID
  ) {
    this.dispatch("online/UNLISTEN_GAME", previousConfig.id);
  }
  if (onlineID && this.state.online && this.state.online.user) {
    this.dispatch("online/LISTEN_GAME", {
      id: onlineID,
      isPrivate: isPrivateOnlineGame(config),
    });
  }

  if (this.state.analysis) {
    // Drop any pending analysis-selection writes from the previously-loaded
    // game so they don't clobber the new game's stored selection. The restore
    // action itself falls back to the default (preferSavedResults=true +
    // SYNC_SAVED_ENGINE) when the stored selection is missing or no longer
    // valid (e.g. references an engine that has been deleted).
    this.dispatch("analysis/CANCEL_PENDING_ANALYSIS_SELECTION_PERSIST");
    const savedSelection =
      Vue.prototype.$game &&
      Vue.prototype.$game.config &&
      Vue.prototype.$game.config.analysis;
    this.dispatch("analysis/RESTORE_ANALYSIS_SELECTION", savedSelection);
  }

  const currentGame = Vue.prototype.$game;
  const playtakID =
    currentGame && currentGame.config
      ? String(currentGame.config.playtakID || "").trim()
      : "";
  const playtakLive = Boolean(
    currentGame && currentGame.config && currentGame.config.playtakLive
  );
  if (playtakID && playtakLive) {
    if (
      !isPlaytakGameMainlineEnded(currentGame) &&
      !isPlaytakFollowSessionActive()
    ) {
      dispatch("FOLLOW_PLAYTAK_GAME", {
        id: playtakID,
        state: currentGame ? currentGame.minState : null,
      }).catch((error) => {
        // An ended game has been dealt with; anything else (a slow or
        // dropped connection) is worth another try
        if (!isGameDoesNotExist(error)) {
          resyncPlaytakGame(playtakID, dispatch);
        }
      });
    } else if (isPlaytakGameMainlineEnded(currentGame)) {
      commit("MARK_PLAYTAK_ENDED");
    }
  }
  setTimeout(() => (document.title = title), 200);
};

const isGameDoesNotExist = (error) =>
  error === "Game does not exist" ||
  (error && error.message === "Game does not exist");

// A game can be stored without being in the list, and adding over its name
// fails with a ConstraintError. Rename the game to a name that is free in the
// database and add it again.
const addToDB = async (getters, newGame, additionalNames = []) => {
  try {
    await gamesDB.add("games", newGame);
  } catch (error) {
    if (!error || error.name !== "ConstraintError") {
      throw error;
    }
    const keys = await gamesDB.getAllKeys("games");
    newGame.name = getters.uniqueName(newGame.name, false, [
      ...keys,
      ...additionalNames,
    ]);
    // A local game's key is its name
    newGame.key = getGameKey(newGame);
    await gamesDB.add("games", newGame);
  }
};

export const ADD_GAME = async function (
  { commit, dispatch, getters, state },
  game
) {
  const newGame = { lastSeen: game.lastSeen || new Date() };
  newGame.name = getters.uniqueName(game.name);
  newGame.ptn = game.ptn;
  if (game.board || game.state) {
    newGame.state = game.minState || game.state;
  }
  if (game.config) {
    newGame.config = game.config;
    if (game.config.isOnline) {
      delete newGame.ptn;
      // For online games, copy tags since there's no PTN
      if (game.tags) {
        newGame.tags = game.jsonTags || game.tags;
      }
    }
  }
  if (game.history) {
    newGame.history = game.history;
    newGame.historyIndex = game.historyIndex;
  }
  if (game.editingTPS !== undefined) {
    newGame.editingTPS = game.editingTPS;
  }
  if (game.highlighterSquares !== undefined) {
    newGame.highlighterSquares = game.highlighterSquares;
  }
  if (game.annotations !== undefined) {
    newGame.annotations = game.annotations;
  }

  // Set database key (online id or name)
  newGame.key = getGameKey(newGame);

  try {
    Loading.show();
    // For online games, use put() to overwrite any existing entry with the same ID
    // For local games, add under a free name
    if (newGame.config && newGame.config.isOnline) {
      await gamesDB.put("games", newGame);
    } else {
      await addToDB(getters, newGame);
    }
  } catch (error) {
    Loading.hide();
    notifyError(error);
    return;
  }

  // Skip the very first game of an empty session: Main.vue auto-creates a
  // starter game during init, and asking there would put a permission prompt
  // in front of a first-time visitor before they have done anything. A game
  // loaded from a URL is likewise deferred, and gets picked up by INIT on the
  // next load, once there is something in the database worth keeping.
  if (state.list.length) {
    ensureStoragePersistence();
  }

  return new Promise((resolve) => {
    setTimeout(async () => {
      await dispatch("SET_GAME", newGame);
      this.dispatch("ui/WITHOUT_BOARD_ANIM", () => {
        commit("ADD_GAME", newGame);
        Loading.hide();
        resolve();
      });
    }, 200);
  });
};

export const ADD_GAMES = async function (
  { commit, dispatch, getters, state },
  { games, index }
) {
  const now = new Date().getTime();
  const additionalNames = [];
  for (let i = 0; i < games.length; i++) {
    const game = games[i];
    const uniqueGameName = getters.uniqueName(
      game.name,
      false,
      additionalNames
    );
    additionalNames.push(uniqueGameName);
    game.name = uniqueGameName;
    const newGame = {
      name: uniqueGameName,
      ptn: game.ptn,
      lastSeen: game.lastSeen || new Date(now - i),
    };
    if (game.board || game.state) {
      newGame.state = game.minState || game.state;
    }
    if (game.config) {
      newGame.config = game.config;
      if (game.config.isOnline) {
        delete newGame.ptn;
      }
    }
    if (game.history) {
      newGame.history = game.history;
      newGame.historyIndex = game.historyIndex;
    }
    if (game.editingTPS !== undefined) {
      newGame.editingTPS = game.editingTPS;
    }

    // Set database key (online id or name)
    newGame.key = getGameKey(newGame);

    try {
      await addToDB(getters, newGame, additionalNames);
      if (newGame.name !== uniqueGameName) {
        additionalNames.push(newGame.name);
        game.name = newGame.name;
      }
    } catch (error) {
      notifyError(error);
      games.length = i;
      break;
    }
  }
  if (games.length) {
    ensureStoragePersistence();
    commit("ADD_GAMES", { games, index });
    if (!index) {
      this.dispatch("ui/WITHOUT_BOARD_ANIM", () => {
        dispatch("SET_GAME", state.list[0]);
      });
    }
  }
};

export const IMPORT_FROM_CLIPBOARD = async function ({ dispatch, getters }) {
  let ptn;
  try {
    ptn = await this.dispatch("ui/PASTE");
  } catch (error) {
    console.error(error);
  }
  let games = [];
  if (ptn) {
    ptn = ptn.trim();

    const loadedPTN = getPlayTakLoadedPTN(ptn);
    if (loadedPTN) {
      ptn = loadedPTN;
    }

    if (/^\d+$/.test(ptn)) {
      // PlayTak game ID
      router.push({
        name: "add",
        params: { tab: "load", type: "playtak" },
      });
      return false;
    } else if (/^https:\/\/ptn.ninja\/.+/.test(ptn)) {
      // PTN Ninja url
      let route = router.match(ptn.substring(17));
      if (route && route.name === "localGame") {
        if (route.params.id) {
          Loading.show();
          const data = await this.getters["ui/urlUnshort"](route.params.id);
          if (!data) {
            Loading.hide();
            return false;
          }
          route = {
            name: "localGame",
            params: {
              ptn: data.ptn,
              state: data.params,
            },
          };
        }
        if (!isEmpty(route.params)) {
          try {
            const params = parseURLparams(route);
            games[0] = new Game(params);
            await dispatch("ADD_GAME", games[0]);
            return true;
          } catch (error) {
            console.error(error);
            return false;
          }
        }
      }
    } else if (Game.validate(ptn, true, true) === true) {
      // PTN
      games = Game.split(ptn);
      games = games.map((ptn, i) => {
        const game = new Game({ ptn });
        if (games.length > 1) {
          game.name += " - " + i18n.tc("Game x", i + 1);
        }
        game.name = getters.uniqueName(game.name);
        return game;
      });
    } else if (Ply.test(ptn) || Linenum.test(ptn)) {
      // Plies
      dispatch("INSERT_PLIES", { plies: ptn });
      return true;
    } else {
      // TPS
      let tps = new TPS(ptn);
      if (tps.isValid) {
        tps = tps.text;
        games[0] = new Game({ tags: { tps } });
      } else {
        // JSON
        try {
          let tags = JSON.parse(ptn);
          games[0] = new Game({ tags });
        } catch (error) {}
      }
      if (games[0]) {
        games[0].name = getters.uniqueName(games[0].name);
      }
    }
  }
  if (ptn && games && games.length) {
    await dispatch("ADD_GAMES", { games });
    return true;
  } else {
    router.push({ name: "add", params: { tab: "load", type: "ptn" } });
    return false;
  }
};

export const REPLACE_GAME = function (
  { commit, dispatch, getters, rootGetters, state },
  { index, ptn, gameState }
) {
  if (index < 0) {
    throw new Error("Cannot replace a game that is not open");
  }
  if (index > 0) {
    // If game isn't current, select it
    dispatch("SELECT_GAME", { index, immediate: true });
  }

  // Clone the current game, overriding state with gameState
  const game = new Game({
    ...state.list[0],
    state: gameState || state.list[0].state,
  });

  if (game.ptn !== ptn) {
    if (isLocked(rootGetters) || !game.preservesProtectedMainline(ptn)) {
      notifyWarning("editSyncedMainline");
      return game;
    }

    if (!gameState) {
      gameState = game.minState;
    }
    game.replacePTN(ptn, gameState);
    commit("SET_GAME", game);
    dispatch("SAVE_CURRENT_GAME", true);

    Vue.nextTick(() => {
      notifyUndo({
        message: i18n.t("success.replacedExistingGame"),
        handler: () => {
          dispatch("UNDO", game);
        },
        options: {
          actions: getters.canDuplicate
            ? [
                {
                  icon: "open_in_new",
                  label: i18n.t("Duplicate"),
                  color: "primary",
                  handler: () => {
                    // The copy is made as it's dispatched, before the undo.
                    // Undo is for the current game, so if another has been
                    // opened since, this one stays replaced
                    const isCurrent = Vue.prototype.$game === game;
                    dispatch("DUPLICATE_GAME", game);
                    if (isCurrent) {
                      dispatch("UNDO", game);
                    }
                  },
                },
              ]
            : [],
        },
      });
    });
  } else {
    commit("SET_GAME", game);
    commit("SAVE_STATE", { game, gameState });
    dispatch("SAVE_CURRENT_GAME_STATE");
  }
  return game;
};

// Add a copy of a game, by default the current one, as a local one, unless it's
// an online game that's still being played (game/canDuplicate). Every way of
// duplicating a game comes through here
export const DUPLICATE_GAME = function (
  { dispatch, getters },
  game = Vue.prototype.$game
) {
  const isAllowed =
    game === Vue.prototype.$game
      ? getters.canDuplicate
      : !game.config.isOnline || game.config.hasEnded;
  if (!isAllowed) {
    return;
  }
  return dispatch("ADD_GAME", {
    ...game,
    // Getters, which the spread leaves out
    state: game.minState,
    annotations: game.annotations,
    config: getLocalConfig(game.config),
    // Not shared: each goes on to record its own changes
    history: game.history.concat(),
  });
};

// The current game's document is gone from the server. If it's a mirrored game
// that was still being played, it was ended in Discord: keep what's here as a
// local game, in place of the online one, and say so. Any other game is left as
// it is
export const KEEP_ENDED_GAME = async function (
  { commit, dispatch, getters, state },
  id
) {
  const isCurrent = () => {
    const game = Vue.prototype.$game;
    const listed = state.list[0];
    return Boolean(
      game &&
        listed &&
        [game.config, listed.config].every(
          (config) =>
            config &&
            config.id === id &&
            config.isOnline &&
            isMirrored(config) &&
            !config.hasEnded
        )
    );
  };
  if (!isCurrent()) {
    return;
  }

  // A local game is stored by its name, which a stored game that isn't in the
  // list may have. If the online game's record is gone, another tab has done
  // this already, and the record with this name is the same game
  const keys = await gamesDB.getAllKeys("games");
  if (!isCurrent()) {
    return;
  }
  const name = getters.uniqueName(
    Vue.prototype.$game.name,
    true,
    keys.includes(id) ? keys : []
  );
  commit("MAKE_GAME_LOCAL", name);
  dispatch("online/UNLISTEN_GAME", id, { root: true });
  notifyHint("gameEndedInDiscord", { icon: "discord" });

  // Only once the new record is there does the old one go
  dispatch("SAVE_CURRENT_GAME", true);
  if (await gamesDB.getKey("games", name)) {
    await gamesDB.delete("games", id);
  }
};

export const REMOVE_GAME = async function (
  { commit, dispatch, state, getters },
  index
) {
  const game = state.list[index];
  if (!game) {
    new Error(`Invalid index: ${index}`);
  }

  // If removing an online game, unlisten from it
  if (game.config && game.config.isOnline) {
    this.dispatch("online/UNLISTEN_GAME", game.config.id);
  }

  try {
    await gamesDB.delete("games", getGameKey(game));
  } catch (error) {
    notifyError(error);
  }

  const finish = () => {
    commit("REMOVE_GAME", index);
    Vue.nextTick(() => {
      if (index === 0) {
        dispatch("SET_GAME", state.list[0]);
      }
      const icon = game.config.isOnline
        ? this.getters["ui/onlineGameIcon"](game)
        : "file";
      notifyUndo({
        icon,
        message: i18n.t("Game x closed", { game: game.name }),
        handler: () => {
          if (index === 0) {
            Loading.show();
            setTimeout(() => {
              this.dispatch("ui/WITHOUT_BOARD_ANIM", async () => {
                await dispatch("ADD_GAMES", { games: [game], index });
                Loading.hide();
              });
            }, 200);
          } else {
            dispatch("ADD_GAMES", { games: [game], index });
          }
        },
      });
    });
  };

  if (index === 0) {
    Loading.show();
    setTimeout(() => {
      this.dispatch("ui/WITHOUT_BOARD_ANIM", () => {
        finish();
        Loading.hide();
      });
    }, 200);
  } else {
    finish();
  }
};

// Close a game by its online ID without showing undo notification
export const CLOSE_GAME_BY_ID = async function (
  { commit, dispatch, state },
  gameId
) {
  const index = state.list.findIndex((g) => g.config && g.config.id === gameId);

  if (index < 0) {
    return; // Game not found in list, nothing to close
  }

  const game = state.list[index];

  // If closing an online game, unlisten from it
  if (game.config && game.config.isOnline) {
    this.dispatch("online/UNLISTEN_GAME", game.config.id);
  }

  try {
    await gamesDB.delete("games", getGameKey(game));
  } catch (error) {
    // Ignore errors when deleting from local DB
  }

  commit("REMOVE_GAME", index);
  Vue.nextTick(() => {
    if (index === 0) {
      dispatch("SET_GAME", state.list[0]);
    }
  });
};

export const REMOVE_MULTIPLE_GAMES = async function (
  { commit, dispatch, state },
  { start, count }
) {
  const games = state.list.slice(start, start + count);
  const keys = games.map((game) => getGameKey(game));

  // Check if any of the games being removed are online games
  // and if the current game (index 0) is among them
  const currentGame = state.list[0];
  if (
    currentGame &&
    games.includes(currentGame) &&
    currentGame.config &&
    currentGame.config.isOnline
  ) {
    this.dispatch("online/UNLISTEN_GAME", currentGame.config.id);
  }

  try {
    await Promise.all(keys.map((key) => gamesDB.delete("games", key)));
  } catch (error) {
    notifyError(error);
  }

  const finish = () => {
    commit("REMOVE_MULTIPLE_GAMES", { start, count });
    Vue.nextTick(() => {
      if (start === 0) {
        dispatch("SET_GAME", state.list[0]);
      }
      notifyUndo({
        icon: "close_multiple",
        message: i18n.tc("success.closedMultipleGames", count),
        handler: () => {
          if (start === 0) {
            Loading.show();
            setTimeout(() => {
              this.dispatch("ui/WITHOUT_BOARD_ANIM", () => {
                dispatch("ADD_GAMES", { games, index: start });
                Loading.hide();
              });
            }, 200);
          } else {
            dispatch("ADD_GAMES", { games, index: start });
          }
        },
      });
    });
  };

  if (start === 0) {
    Loading.show();
    setTimeout(() => {
      this.dispatch("ui/WITHOUT_BOARD_ANIM", () => {
        finish();
        Loading.hide();
      });
    }, 200);
  } else {
    finish();
  }
};

export const EXPORT_PNG = function ({ state }) {
  const game = state;
  const options = imageOptions(this);

  const filename = this.getters["ui/imageFilename"]({
    name: game.name,
    plyID: game.position.plyID,
    plyIsDone: game.position.plyIsDone,
    svg: options.svgFormat,
  });

  if (options.svgFormat) {
    const svgString = TPStoSVGString(options);
    const blob = new Blob([svgString], { type: "image/svg+xml" });
    this.dispatch(
      "ui/DOWNLOAD_FILES",
      new File([blob], filename, { type: "image/svg+xml" })
    );
  } else {
    TPStoPNG(options).toBlob((blob) => {
      this.dispatch(
        "ui/DOWNLOAD_FILES",
        new File([blob], filename, { type: "image/png" })
      );
    });
  }
};

export const OPEN_FILES = async function ({ dispatch, state }, files) {
  return new Promise((resolve) => {
    const games = [];
    let count = 0;
    const finish = () => {
      if (--count === 0) {
        Loading.hide();
        dispatch("ADD_GAMES", { games, index: 0 });
        resolve;
      }
    };

    const onInit = (game) => {
      games.push(game);
      finish();
    };

    const parseGame = (ptn, name) => {
      const onError = (error, plyID) => {
        console.warn(
          `Encountered an error in "${name}" at plyID:`,
          plyID,
          error
        );
        notifyError(`${name}: ${error.message}`);
        finish();
      };

      const index = state.list.findIndex((g) => g.name === name);
      if (index < 0 || this.state.ui.openDuplicate !== "replace") {
        try {
          new Game({
            ptn,
            name,
            onError,
            onInit,
          });
        } catch (error) {
          console.error("Invalid game:", name, error);
        }
      } else {
        dispatch("REPLACE_GAME", { index, ptn });
        finish();
      }
    };

    files = Array.from(files);
    files = files.filter((file) => file && /(\.ptn|\.txt)+$/i.test(file.name));
    if (!files.length) {
      return false;
    }

    Loading.show();
    setTimeout(() => {
      count = files.length;
      files.forEach((file) => {
        let reader = new FileReader();
        reader.onload = (event) => {
          const name = file.name.replace(/(\.ptn|\.txt)+$/, "");
          const games = Game.split(event.target.result);
          games.forEach((ptn, i) => {
            parseGame(
              ptn,
              games.length > 1 ? name + " - " + i18n.tc("Game x", i + 1) : name
            );
          });
        };
        reader.onerror = notifyError;
        reader.readAsText(file);
      });
    }, 200);
  });
};

export async function FETCH_PLAYTAK_GAME({}, { id, state = null }) {
  const response = await fetch(
    `${PLAYTAK_API_BASE_URL}/games-history/ptn/${id}`
  );
  if (response && response.ok) {
    const ptn = await response.text();
    if (isHtmlResponseText(ptn)) {
      throw "Unexpected PlayTak API response";
    }
    let game = new Game({ ptn, state });
    const idStr = String(id);
    if (idStr && game.tag("playtakid") !== idStr) {
      game.setTags({ playtakid: idStr }, false, true);
      // Its default name includes the ID
      game.setName();
    }
    return game;
  } else {
    if (response) {
      if (response.status === 404) {
        throw "Game does not exist";
      } else {
        const responseText = await response.text().catch(() => "");
        if (isHtmlResponseText(responseText)) {
          throw "Unexpected PlayTak API response";
        }
        const errorData = parseJsonSafe(responseText);
        throw errorData && errorData.message ? errorData.message : "unknown";
      }
    } else {
      throw "unknown";
    }
  }
}

export async function FETCH_PLAYTAK_ONGOING_GAMES() {
  return fetchPlaytakOngoingGames();
}

export const STOP_PLAYTAK_ONGOING_GAMES = function () {
  stopPlaytakOngoingGamesSession();
};

export async function FETCH_PLAYTAK_PAST_GAMES(
  {},
  { page = 0, limit = 25, player = "", gameType = "" } = {}
) {
  const requestPastGames = async (params) => {
    const response = await fetch(
      `${PLAYTAK_API_BASE_URL}/games-history?${params}`
    );

    if (response && response.ok) {
      const responseText = await response.text().catch(() => "");
      if (isHtmlResponseText(responseText)) {
        throw "Unexpected PlayTak API response";
      }
      const data = parseJsonSafe(responseText);
      if (data !== null) {
        return data;
      }
      throw "Unexpected PlayTak API response";
    }

    if (response) {
      const responseText = await response.text().catch(() => "");
      if (isHtmlResponseText(responseText)) {
        throw "Unexpected PlayTak API response";
      }
      const errorData = parseJsonSafe(responseText);
      throw errorData && errorData.message ? errorData.message : "unknown";
    }

    throw "unknown";
  };

  const params = new URLSearchParams({
    sort: "id",
    order: "DESC",
    skip: String(
      Math.max(0, parseInt(page, 10) || 0) * (parseInt(limit, 10) || 25)
    ),
    limit: String(limit),
  });

  const playerFilter = String(player || "").trim();
  if (playerFilter) {
    params.set("player_white", playerFilter);
    params.set("mirror", "true");
  }

  const typeFilter = String(gameType || "").trim();
  const normalizedType =
    typeFilter === "Tournament"
      ? "tournament"
      : typeFilter === "Unrated"
      ? "unrated"
      : typeFilter === "Normal"
      ? "normal"
      : "";
  if (normalizedType) {
    params.set("type", normalizedType);
  }

  const paramsWithoutType = new URLSearchParams(params.toString());
  paramsWithoutType.delete("type");

  try {
    return await requestPastGames(params);
  } catch (error) {
    if (params.has("type")) {
      try {
        return await requestPastGames(paramsWithoutType);
      } catch (retryError) {
        error = retryError;
      }
    }

    throw error;
  }
}

import { OPENING_DB_API } from "../../constants";
import { HTTPError, describeFetchError } from "../../utils/fetchError";

export async function FETCH_TAKEXPLORER_GAME({}, { id, state = null }) {
  const source = i18n.t("analysis.database.source");
  let response;
  try {
    response = await fetch(`${OPENING_DB_API}/game/${id}`);
  } catch (error) {
    throw describeFetchError(i18n, source, error);
  }
  if (response && response.ok) {
    const text = await response.text();
    const ptn = JSON.parse(text).ptn;
    let game = new Game({ ptn, state });
    const idStr = String(id);
    if (idStr && game.tag("playtakid") !== idStr) {
      game.setTags({ playtakid: idStr }, false, true);
      // Its default name includes the ID
      game.setName();
    }
    return game;
  } else {
    if (response) {
      if (response.status === 404) {
        throw "Game does not exist";
      } else {
        const errorData = await response.json().catch(() => null);
        throw errorData && errorData.message
          ? errorData.message
          : describeFetchError(i18n, source, new HTTPError(response.status));
      }
    } else {
      throw "unknown";
    }
  }
}

export const ADD_TAKEXPLORER_GAME = async function (
  { dispatch },
  { id, state }
) {
  try {
    const game = await dispatch("FETCH_TAKEXPLORER_GAME", { id, state });
    game.warnings.forEach((warning) => notifyWarning(warning));
    dispatch("ADD_GAME", game);
  } catch (error) {
    notifyError(error);
    throw error;
  }
};

export const OPEN_TAKEXPLORER_GAME = async function (
  { dispatch },
  { id, state }
) {
  try {
    const game = await dispatch("FETCH_TAKEXPLORER_GAME", { id, state });
    game.warnings.forEach((warning) => notifyWarning(warning));
    window.open(
      this.getters["ui/url"](game, {
        name: game.name,
        origin: true,
        state: true,
      }),
      "_blank"
    );
  } catch (error) {
    notifyError(error);
    throw error;
  }
};

export const FOLLOW_PLAYTAK_GAME = async function (
  { commit, dispatch, state: gameState },
  // `resyncCount` is set when this is a reconnect rather than a fresh
  // follow, and carries the consecutive-failure count that paces the
  // backoff so it isn't restarted by going through the action.
  { id, state = null, resyncCount = 0 }
) {
  try {
    return await followPlaytakGame({
      id,
      state,
      dispatch,
      rootDispatch: this.dispatch.bind(this),
      notifyWarning,
      resyncCount,
    });
  } catch (error) {
    const msg = error && error.message ? error.message : error;
    // PlayTak answers an Observe of a game that has ended with an error at
    // best, and often not at all, so a follow that timed out or was dropped
    // before it started may be an ended game as well as a slow connection.
    // Only "Game does not exist" is proof; the others are settled by the
    // history API, which only has the game once it has ended, and are
    // retried when it doesn't.
    const provenEnded = msg === "Game does not exist";
    if (
      provenEnded ||
      msg === PLAYTAK_START_TIMEOUT_ERROR ||
      msg === "Disconnected from PlayTak"
    ) {
      const currentGame = Vue.prototype.$game;
      if (
        currentGame &&
        String(currentGame.config?.playtakID || "") === String(id)
      ) {
        // The game has ended since this local copy was last synced
        // (PlayTak returns "Game does not exist" once an Observe
        // target is no longer ongoing). Pull the final PTN from the
        // history API so any moves we missed while the tab was closed
        // — plus the Result tag — get filled in, then freeze with
        // clearTimes=true since the cached clocks are stale and we
        // have no way to recover the final values.
        let backfillGame = null;
        try {
          // (on staging the API's game with this ID may be another one)
          const finalGame = PLAYTAK_API_HAS_LIVE_GAMES
            ? await dispatch("FETCH_PLAYTAK_GAME", { id })
            : null;
          if (finalGame && finalGame.ptn) {
            // Prefer merging the missed moves into the game as it stands,
            // so analysis and recorded clocks survive.
            if (await mergeEndedPlaytakGame(dispatch, id, finalGame)) {
              commit("MARK_PLAYTAK_ENDED", { clearTimes: true });
              dispatch("SAVE_CURRENT_GAME", true);
              return;
            }
            // Diverged from the server: build the replacement off a clone of the current slot
            // (mirrors REPLACE_GAME). Mutating Vue.prototype.$game
            // directly trips Vuex strict-mode because the game object
            // is registered in reactive state. Keep the viewer's
            // current plyIndex rather than jumping to the start.
            const currentSlot = gameState.list[0] || {};
            const preservedState = state || currentGame.minState;
            backfillGame = new Game({
              ...currentSlot,
              state: preservedState,
            });
            backfillGame.replacePTN(finalGame.ptn, preservedState);
          }
        } catch (fetchError) {
          // History API may not have this id yet; fall back to the
          // cached PTN and just mark ended.
          console.warn(
            "Could not fetch final PTN for ended PlayTak game:",
            fetchError
          );
        }
        if (backfillGame) {
          // Install the backfilled game first so MARK_PLAYTAK_ENDED
          // operates on the new config, then persist the combined
          // result to IndexedDB so the next refresh sees both the
          // backfilled PTN and the cleared clocks.
          commit("SET_GAME", backfillGame);
          commit("MARK_PLAYTAK_ENDED", { clearTimes: true });
          dispatch("SAVE_CURRENT_GAME", true);
          // Treat this as a successful load rather than a follow
          // error so callers (e.g. ADD_PLAYTAK_GAME) don't surface
          // an error toast.
          return;
        }
        if (provenEnded) {
          commit("MARK_PLAYTAK_ENDED");
        }
      }
    }
    throw error;
  }
};

export const STOP_PLAYTAK_FOLLOW = function () {
  stopPlaytakFollowSession();
};

export const ADD_PLAYTAK_GAME = async function ({ dispatch }, { id, state }) {
  try {
    dispatch("STOP_PLAYTAK_FOLLOW");
    const game = await dispatch("FETCH_PLAYTAK_GAME", { id, state });
    game.warnings.forEach((warning) => notifyWarning(warning));
    dispatch("ADD_GAME", game);
  } catch (error) {
    if (
      error === "Game does not exist" ||
      (error && error.message === "Game does not exist")
    ) {
      try {
        await dispatch("FOLLOW_PLAYTAK_GAME", { id, state });
        return;
      } catch (followError) {
        notifyError(followError);
        throw followError;
      }
    }

    notifyError(error);
    throw error;
  }
};

export const ADD_PLAYTAK_GAMES = async function (
  { commit, dispatch, state },
  { ids = [], state: boardState = null, ongoing = false, meta = {} } = {}
) {
  const targetIDs = (Array.isArray(ids) ? ids : [ids])
    .map((id) => String(id || "").trim())
    .filter((id) => /^\d+$/.test(id))
    .filter((id, index, array) => array.indexOf(id) === index);

  if (!targetIDs.length) {
    return 0;
  }

  const metaForID = (id) => {
    if (!meta || typeof meta !== "object") return null;
    return meta[id] || meta[String(id)] || null;
  };

  // Build a placeholder Game from PlayTak list metadata for an ongoing id
  // the history API can't serve (it returns "Game does not exist" until
  // the game ends). Mirrors the initial tag/config shape that
  // followPlaytakGame sets up on the Observe response, so the subsequent
  // FOLLOW_PLAYTAK_GAME call can attach to the already-loaded game in
  // place instead of creating a duplicate entry.
  const buildPlaceholderOngoingGame = (id, info) => {
    if (!info || !info.player1 || !info.player2 || !info.size) {
      return null;
    }
    const tags = {
      ...Tag.now(),
      site: "PlayTak.com",
      event: "Online Play",
      player1: info.player1,
      player2: info.player2,
      size: info.size,
      komi: (Number(info.komiHalf) || 0) / 2,
      flats: info.flats,
      caps: info.caps,
    };
    // Double black stack changes how the first ply is written ("2a1"), so the
    // tag has to be on the game before any move is applied. Only set when it
    // differs from the default, which Game.base supplies.
    if (info.opening && info.opening !== "swap") {
      tags.opening = info.opening;
    }
    if (Number(info.rating1) > 0) {
      tags.rating1 = info.rating1;
    }
    if (Number(info.rating2) > 0) {
      tags.rating2 = info.rating2;
    }
    const clockValue = formatPlaytakClockTag({
      time: info.time,
      increment: info.increment,
      extraMove: info.extraMove,
      extraTime: info.extraTime,
      scaleIncrement: info.scaleIncrement,
    });
    if (clockValue) {
      tags.clock = clockValue;
    }
    try {
      return new Game({
        tags,
        state: boardState,
        config: {
          playtakID: String(id),
          playtakLive: true,
          playtakSyncedMainline: 0,
        },
      });
    } catch (error) {
      console.warn(error);
      return null;
    }
  };

  dispatch("STOP_PLAYTAK_FOLLOW");

  const results = await Promise.all(
    targetIDs.map(async (id) => {
      if (ongoing && metaForID(id)) return { id };
      try {
        const game = await dispatch("FETCH_PLAYTAK_GAME", {
          id,
          state: boardState,
        });
        return { id, game };
      } catch (error) {
        return { id, error };
      }
    })
  );

  // Reconcile fetched results in the order the user selected so that the
  // first selected id lands at state.list[0] and becomes the active game.
  // Entries with neither a fetched game nor placeholder are dropped here
  // (unexpected errors are also surfaced below).
  const resultsByID = new Map();
  for (const result of results) {
    if (result && result.id) {
      resultsByID.set(String(result.id), result);
    }
  }

  const games = [];
  const followableIDs = [];

  for (const id of targetIDs) {
    const result = resultsByID.get(id);
    if (result && result.game) {
      result.game.warnings.forEach((warning) => notifyWarning(warning));
      games.push(result.game);
      if (ongoing) {
        followableIDs.push(id);
      }
      continue;
    }

    const error = result && result.error;
    const isAbsent =
      error === "Game does not exist" ||
      (error && error.message === "Game does not exist");

    // For an ongoing game the history PTN is only a shortcut — the follow
    // session replays every move anyway — so any failure to fetch or parse it
    // falls back to the placeholder rather than refusing to open the game.
    // Log the unexpected ones: "Game does not exist" is the normal answer for
    // a game still in progress, but anything else means the endpoint served
    // something we could not read, which is worth seeing rather than silently
    // recovering from.
    if (ongoing && error && !isAbsent) {
      console.warn(
        `PlayTak history PTN for ongoing game ${id} could not be used; ` +
          `falling back to live sync.`,
        error
      );
    }

    const isMissing = ongoing || isAbsent;

    if (isMissing) {
      if (ongoing) {
        const placeholder = buildPlaceholderOngoingGame(id, metaForID(id));
        if (placeholder) {
          placeholder.warnings.forEach((warning) => notifyWarning(warning));
          games.push(placeholder);
          followableIDs.push(id);
          continue;
        }
        // No meta available — fall back to a single FOLLOW attempt below.
        followableIDs.push(id);
      }
      continue;
    }

    if (error) {
      notifyError(error);
    }
  }

  // For ongoing follows, reuse any existing library entry for the same
  // PlayTakID rather than adding a duplicate (mirrors the previous
  // ongoing-only behavior). Past-game imports still allow duplicates.
  // ADD_GAMES below activates state.list[0] and dispatches SET_GAME —
  // same title update path as any other import — and we explicitly
  // re-activate the first selected id afterwards if it was an existing
  // entry.
  const gamesToAdd = [];
  const existingByID = new Map();

  for (const game of games) {
    const gameID = getPlaytakIDFromGame(game);
    const existingIndex =
      ongoing && gameID
        ? state.list.findIndex((g) => getPlaytakIDFromGame(g) === gameID)
        : -1;
    if (existingIndex >= 0) {
      existingByID.set(gameID, state.list[existingIndex]);
      continue;
    }
    gamesToAdd.push(game);
  }

  const firstSelectedID = targetIDs[0];
  const firstSelectedExisting = firstSelectedID
    ? existingByID.get(firstSelectedID)
    : null;

  if (gamesToAdd.length) {
    await dispatch("ADD_GAMES", { games: gamesToAdd });
  }

  // Make the first selected id the active game so the window title and
  // live-follow attachment both target the user's primary selection.
  // ADD_GAMES already activates state.list[0] (the first newly added
  // game), so we only need to override when the first selection was
  // already in the library or when nothing new was added at all.
  if (firstSelectedExisting) {
    await dispatch("SET_GAME", firstSelectedExisting);
  } else if (!gamesToAdd.length && existingByID.size) {
    const fallback = existingByID.values().next().value;
    if (fallback) {
      await dispatch("SET_GAME", fallback);
    }
  }

  const loadedCount = gamesToAdd.length + existingByID.size;

  if (ongoing) {
    // PlayTak lists the game as ongoing, so a copy we hold that was marked
    // ended without a result (a reconnect that failed) is live again.
    // Otherwise the follow below wouldn't attach to it and would start a
    // new copy, leaving the analysis on this one behind.
    const activeGame = Vue.prototype.$game;
    if (
      activeGame &&
      targetIDs.includes(getPlaytakIDFromGame(activeGame)) &&
      !isPlaytakFollowSessionActive()
    ) {
      commit("REVIVE_PLAYTAK_LIVE");
    }

    // SET_GAME auto-starts a follow session whenever the active game is
    // playtakLive and not ended (see SET_GAME above), so when we've
    // activated a playtakLive entry via ADD_GAMES or SET_GAME above, the
    // follow is already in flight. Issuing a second explicit FOLLOW
    // here would race and tear down the in-flight WebSocket, which
    // PlayTak sees as a failed connection ("Could not connect to
    // PlayTak"). Only follow explicitly when nothing was activated
    // (e.g. no meta available to build a placeholder).
    if (isPlaytakFollowSessionActive()) {
      return loadedCount || 1;
    }

    const followID = followableIDs[0] || firstSelectedID;
    if (followID) {
      try {
        await dispatch("FOLLOW_PLAYTAK_GAME", {
          id: followID,
          state: boardState,
        });
        return loadedCount || 1;
      } catch (followError) {
        notifyError(followError);
        return loadedCount;
      }
    }
    return loadedCount;
  }

  return loadedCount;
};

export const OPEN_PLAYTAK_GAME = async function ({ dispatch }, { id, state }) {
  try {
    const game = await dispatch("FETCH_PLAYTAK_GAME", { id, state });
    game.warnings.forEach((warning) => notifyWarning(warning));
    window.open(
      this.getters["ui/url"](game, {
        name: game.name,
        origin: true,
        state: true,
      }),
      "_blank"
    );
  } catch (error) {
    notifyError(error);
    throw error;
  }
};

export const RENAME_CURRENT_GAME = function ({ commit, dispatch }, newName) {
  const oldName = Vue.prototype.$game.name;
  if (oldName === newName) {
    return;
  }
  commit("RENAME_CURRENT_GAME", newName);
  dispatch("SET_NAME", { oldName, newName });
  setTimeout(() => {
    document.title = newName + " — " + i18n.t("app_title");
  }, 200);
};

export const SET_CURRENT_PTN = function (
  { commit, dispatch, rootGetters },
  ptn
) {
  if (isLocked(rootGetters)) {
    return;
  }
  const game = Vue.prototype.$game;
  if (game && !game.preservesProtectedMainline(ptn)) {
    notifyWarning("editSyncedMainline");
    return;
  }

  commit("SET_CURRENT_PTN", ptn);
  dispatch("SAVE_CURRENT_GAME", true);
};

export const SAVE_CURRENT_GAME = function ({ commit }, rebuildState) {
  const game = Vue.prototype.$game;
  if (game && !this.state.ui.embed) {
    try {
      gamesDB.put("games", {
        key: getGameKey(game),
        name: game.name,
        ptn: game.ptn,
        state: game.minState,
        config: game.config,
        ptnUI: this.state.game.ptnUI,
        editingTPS: game.editingTPS,
        highlighterEnabled: game.highlighterEnabled,
        arrowsEnabled: game.arrowsEnabled,
        annotations: game.annotations,
        history: game.history,
        historyIndex: game.historyIndex,
        lastSeen: new Date(),
      });
    } catch (error) {
      notifyError(error);
    }
  }
  if (rebuildState) {
    commit("SAVE_CURRENT_GAME");
  }
};

export const SET_BRANCH_POINT_OVERRIDES = async function (
  { commit, state, dispatch },
  overrides
) {
  commit("SET_BRANCH_POINT_OVERRIDES", overrides);
  if (this.state.ui.embed) {
    return;
  }
  const game = { ...state.list[0] };
  // The games in the list don't have the key they're stored by
  game.key = getGameKey(game);
  try {
    game.ptnUI = {
      ...(game.ptnUI || {}),
      branchPointOverrides: overrides || {},
    };
    await gamesDB.put("games", game);
  } catch (error) {
    notifyError(error);
  }
  // Ensure ptnUI is saved to the main game object as well
  dispatch("SAVE_CURRENT_GAME", false);
  // Also update the in-memory Game object's ptnUI
  if (Vue.prototype.$game) {
    Vue.prototype.$game.ptnUI = {
      ...(Vue.prototype.$game.ptnUI || {}),
      branchPointOverrides: overrides || {},
    };
  }
};

export const SAVE_CURRENT_GAME_STATE = throttle(function ({
  commit,
  dispatch,
}) {
  dispatch("SAVE_CURRENT_GAME", false);
  commit("SAVE_CURRENT_GAME_STATE");
},
300);

export const SET_NAME = async function (
  { commit, getters },
  { oldName, newName }
) {
  if (oldName === newName) {
    return;
  }
  if (!this.state.ui.embed) {
    try {
      const currentGame = Vue.prototype.$game;
      const oldKey =
        currentGame.config && currentGame.config.id
          ? currentGame.config.id
          : oldName;
      const game = await gamesDB.get("games", oldKey);
      if (!game) {
        throw new Error("Game not found: " + oldKey);
      }
      game.name = getters.uniqueName(newName, true);
      // For local games, key changes with name; for online games, key stays the same
      if (!game.config || !game.config.id) {
        game.key = game.name;
        await gamesDB.put("games", game);
        await gamesDB.delete("games", oldKey);
      } else {
        await gamesDB.put("games", game);
      }
    } catch (error) {
      notifyError(error);
    }
  }
  commit("SET_NAME", { oldName, newName });
};

export const SET_TAGS = function ({ commit, dispatch, rootGetters }, tags) {
  if (isLocked(rootGetters)) {
    return;
  }
  this.dispatch("ui/WITHOUT_BOARD_ANIM", () => {
    commit("SET_TAGS", tags);
    dispatch("SAVE_CURRENT_GAME", true);
  });
};

export const SET_PLAYTAK_LIVE_CONFIG = function ({ commit }, payload) {
  commit("SET_PLAYTAK_LIVE_CONFIG", payload);
};

export const SET_GAME_TIMER_TURN = function ({ commit }, turn) {
  commit("SET_GAME_TIMER_TURN", turn);
};

export const SET_GAME_TIME = function ({ commit }, payload) {
  commit("SET_GAME_TIME", payload);
};

export const SET_TIMER_LIVE = function ({ commit }, live) {
  commit("SET_TIMER_LIVE", live);
};

export const MARK_PLAYTAK_ENDED = function (
  { commit },
  { clearTimes = false } = {}
) {
  commit("MARK_PLAYTAK_ENDED", { clearTimes });
};

export const SET_PLAYTAK_LAST_MAINLINE_RESULT = function (
  { commit, dispatch },
  result
) {
  this.dispatch("ui/WITHOUT_BOARD_ANIM", () => {
    commit("SET_PLAYTAK_LAST_MAINLINE_RESULT", result);
    dispatch("SAVE_CURRENT_GAME", true);
  });
};

// Whether a game is in the list of games yet. A new game is the current one
// a moment before ADD_GAME lists it (with the config it has by then), and
// until it does there is no listed game to save to.
const isListed = (state, game) => state.list.some((g) => g.name === game.name);

export const SET_PLAYER = function ({ commit, state }, player) {
  const game = Vue.prototype.$game;
  if (!game) {
    return;
  }
  player = Number(player) || null;
  const config = { ...game.config, player };
  Object.assign(game.config, config);
  if (!this.state.ui.embed && isListed(state, game)) {
    commit("SAVE_CONFIG", { game, config });
  }
};

// Persist the analysis selection (source, botID, savedBotName,
// preferSavedResults) into the current game's config so it is restored when
// the game is loaded again. Called (throttled) from analysis/SET.
export const SAVE_ANALYSIS_SELECTION = function (
  { commit, dispatch, state },
  selection
) {
  const game = Vue.prototype.$game;
  if (!game || this.state.ui.embed) {
    return;
  }
  const analysis = {
    source: selection && selection.source,
    botID: selection && selection.botID,
    savedBotName:
      selection && "savedBotName" in selection ? selection.savedBotName : null,
    preferSavedResults: !!(selection && selection.preferSavedResults),
    collapsedBots:
      selection &&
      selection.collapsedBots &&
      typeof selection.collapsedBots === "object"
        ? { ...selection.collapsedBots }
        : {},
    textTab:
      selection && typeof selection.textTab === "string"
        ? selection.textTab
        : null,
  };
  const config = { ...game.config, analysis };
  Object.assign(game.config, config);
  if (!isListed(state, game)) {
    return;
  }
  commit("SAVE_CONFIG", { game, config });
  dispatch("SAVE_CURRENT_GAME", false);
};

export const APPLY_TRANSFORM = function (
  { commit, dispatch, rootGetters },
  transform
) {
  if (isLocked(rootGetters)) {
    return;
  }
  this.dispatch("ui/WITHOUT_BOARD_ANIM", () => {
    commit("APPLY_TRANSFORM", transform);
    this.dispatch("ui/RESET_TRANSFORM");
    dispatch("SAVE_CURRENT_GAME", true);
  });
};

// Set what's new in an open online game that isn't the current one: a number of
// moves, true for any other change, or nothing
export const SET_UNSEEN = async function ({ commit, state }, { id, unseen }) {
  const { config } = state.list.find((game) => game.config?.id === id) || {};
  if (!config || (config.unseen || false) === (unseen || false)) {
    return;
  }
  commit("SET_UNSEEN", { id, unseen });
  try {
    // All at once, so as not to undo a change to the record in between
    const { store, done } = gamesDB.transaction("games", "readwrite");
    const record = await store.get(id);
    if (record) {
      await store.put({ ...record, config: withUnseen(record.config, unseen) });
    }
    await done;
  } catch (error) {
    // Not worth a notice: it's found out again when the game is followed next
    console.error(error);
  }
};

export const SELECT_GAME = function (
  { commit, dispatch, state },
  { index, immediate }
) {
  try {
    const game = { ...state.list[index] };
    game.lastSeen = new Date();
    // Add the key for IndexedDB
    game.key = getGameKey(game);

    if (immediate) {
      commit("SELECT_GAME", index);
    } else {
      Loading.show();
      setTimeout(() => {
        this.dispatch("ui/WITHOUT_BOARD_ANIM", async () => {
          commit("SELECT_GAME", index);
          await dispatch("SET_GAME", state.list[0]);
          dispatch("SAVE_CURRENT_GAME", false);
          Loading.hide();
        });
      }, 200);
    }
    return gamesDB.put("games", game);
  } catch (error) {
    notifyError(error);
  }
};

// Saves one annotation field of the current game to the database
const saveCurrentGameAnnotation = async (state, values) => {
  if (!state.list[0]) {
    return;
  }
  const game = { ...state.list[0], ...values };
  game.key = getGameKey(game);
  if (!game.lastSeen) {
    // Games are listed via the lastSeen index; a record without it
    // is skipped on load, which would orphan the game.
    game.lastSeen = new Date();
  }
  try {
    await gamesDB.put("games", game);
  } catch (error) {
    notifyError(error);
  }
};

// The annotation mode that's on: "highlight" (the Highlighter), "arrow"
// (Arrows) or null. One is on at a time, and switching between them keeps
// the session going, with its undo history. Closing it in a game whose PTN
// has annotation notes writes the annotations there, as one change to the
// game for the session.
export const SET_ANNOTATION_MODE = async (
  { commit, dispatch, getters, rootState, state },
  mode
) => {
  mode = mode === "highlight" || mode === "arrow" ? mode : null;
  if (
    !mode &&
    getters.isAnnotating &&
    getters.hasNoteAnnotations &&
    getters.annotationsOutOfSync
  ) {
    commit("SYNC_ANNOTATIONS_TO_NOTES");
    dispatch("SAVE_CURRENT_GAME", true);
  }
  commit("SET_ANNOTATION_MODE", mode);
  if (mode && rootState.ui.lastAnnotationMode !== mode) {
    // The board's button opens it next time
    dispatch("ui/SET_UI", ["lastAnnotationMode", mode], { root: true });
  }
  await saveCurrentGameAnnotation(state, {
    highlighterEnabled: state.highlighterEnabled,
    arrowsEnabled: state.arrowsEnabled,
  });
};

// Turning the Highlighter on turns Arrows off, and the other way round.
// Turning one off that isn't on does nothing.
export const SET_HIGHLIGHTER_ENABLED = ({ dispatch, state }, enabled) => {
  if (enabled || state.highlighterEnabled) {
    return dispatch("SET_ANNOTATION_MODE", enabled ? "highlight" : null);
  }
};

export const SET_ARROWS_ENABLED = ({ dispatch, state }, enabled) => {
  if (enabled || state.arrowsEnabled) {
    return dispatch("SET_ANNOTATION_MODE", enabled ? "arrow" : null);
  }
};

// The board's annotation button: closes the mode that's on, or opens the
// one used last (the Highlighter, the first time)
export const TOGGLE_ANNOTATING = ({ dispatch, getters, rootState }) =>
  dispatch(
    "SET_ANNOTATION_MODE",
    getters.isAnnotating
      ? null
      : rootState.ui.lastAnnotationMode === "arrow"
      ? "arrow"
      : "highlight"
  );

// The stroke being drawn, shown in place of the position's annotations until
// it's saved, or null
export const SET_ANNOTATION_DRAFT = ({ commit }, draft) => {
  commit("SET_ANNOTATION_DRAFT", draft);
};

// Saves the highlights and arrows of a position (the current one unless
// plyID is given) with the game, and ends any stroke being drawn. The change
// goes into the annotation undo history, not the game's: annotations aren't
// in the PTN until they're saved to its notes.
export const SET_POSITION_ANNOTATIONS = (
  { commit, dispatch, getters },
  { plyID, squares = {}, arrows = [], record = true }
) => {
  if (plyID === undefined) {
    plyID = getters.positionPlyID;
  }
  const before = getters.plyAnnotations(plyID);
  commit("SET_POSITION_ANNOTATIONS", { plyID, squares, arrows });
  commit("SET_ANNOTATION_DRAFT", null);
  const after = getters.plyAnnotations(plyID);
  if (record && before !== after) {
    commit("RECORD_ANNOTATION_CHANGE", { plyID, before, after });
  }
  dispatch("SAVE_CURRENT_GAME", true);
};

// Shows the position of an annotation change, then sets its annotations
const applyAnnotationChange = (dispatch, getters, plyID, annotations) => {
  if (getters.positionPlyID !== plyID) {
    if (plyID < 0) {
      dispatch("FIRST");
    } else {
      dispatch("GO_TO_PLY", { plyID, isDone: true });
    }
  }
  dispatch("SET_POSITION_ANNOTATIONS", {
    plyID,
    squares: annotations.squares,
    arrows: annotations.arrows,
    record: false,
  });
};

export const UNDO_ANNOTATION = ({ commit, dispatch, getters, state }) => {
  if (!getters.canUndoAnnotation) {
    return false;
  }
  const index = state.annotationHistoryIndex - 1;
  const { plyID, before } = state.annotationHistory[index];
  commit("SET_ANNOTATION_HISTORY_INDEX", index);
  try {
    applyAnnotationChange(dispatch, getters, plyID, before);
  } catch (error) {
    notifyError(error);
  }
  return true;
};

export const REDO_ANNOTATION = ({ commit, dispatch, getters, state }) => {
  if (!getters.canRedoAnnotation) {
    return false;
  }
  const index = state.annotationHistoryIndex;
  const { plyID, after } = state.annotationHistory[index];
  commit("SET_ANNOTATION_HISTORY_INDEX", index + 1);
  try {
    applyAnnotationChange(dispatch, getters, plyID, after);
  } catch (error) {
    notifyError(error);
  }
  return true;
};

// What the undo and redo buttons and hotkeys do: annotating, undo and redo
// its strokes; otherwise, changes to the game
export const UNDO_OR_UNDRAW = ({ dispatch, getters }) =>
  dispatch(getters.isAnnotating ? "UNDO_ANNOTATION" : "UNDO");

export const REDO_OR_REDRAW = ({ dispatch, getters }) =>
  dispatch(getters.isAnnotating ? "REDO_ANNOTATION" : "REDO");

// Writes the drawn annotations into the PTN as notes, as one undoable change
export const SAVE_ANNOTATIONS_TO_NOTES = ({ commit, dispatch }) => {
  commit("SAVE_ANNOTATIONS_TO_NOTES");
  dispatch("SAVE_CURRENT_GAME", true);
};

// Removes the current position's highlights and arrows
export const CLEAR_ANNOTATIONS = ({ dispatch, getters }) => {
  const { squares, arrows } = getters.positionAnnotations;
  if (Object.keys(squares).length || arrows.length) {
    dispatch("SET_POSITION_ANNOTATIONS", {});
  }
};

// What the Clear button, Esc and C do in the annotation mode: remove the
// current position's annotations, or close the mode if it has none. Outside
// the mode they do nothing, so a stray C never erases hidden annotations.
export const CLEAR_ANNOTATIONS_OR_CLOSE = ({ dispatch, getters }) => {
  if (!getters.isAnnotating) {
    return;
  }
  const { squares, arrows } = getters.positionAnnotations;
  if (Object.keys(squares).length || arrows.length) {
    dispatch("CLEAR_ANNOTATIONS");
    return;
  }
  dispatch("SET_ANNOTATION_MODE", null);
};

export const HIGHLIGHT_SQUARES = function ({ commit }, args) {
  if (Array.isArray(args)) {
    commit("HIGHLIGHT_SQUARES", { squares: args });
  } else {
    commit("HIGHLIGHT_SQUARES", args || {});
  }
};

export const HOVER_SQUARE = function ({ commit }, args) {
  commit("HOVER_SQUARE", args);
};

export const SET_EVAL = function ({ commit }, args) {
  commit("SET_EVAL", args);
};

export const SET_ANALYSIS = function ({ commit, state }, args) {
  const tps = (args && args.tps) || state.position.tps;
  const options = {
    komi: Number(state.config.komi) || 0,
    pieceCounts: pieceCounts(),
  };
  const analysis = withWinKinds(args, tps, options);
  commit("SET_ANALYSIS", analysis);

  // The first score to need the tak checker loads it, and is labeled again
  // once it's there, unless something else has replaced it
  const loading = winKindLoading();
  if (loading) {
    loading.then(() => {
      if (state.analyzedPositions[tps] === analysis) {
        commit("SET_ANALYSIS", { ...withWinKinds(args, tps, options), tps });
      }
    });
  }
};

// Whether selecting a square would cycle the stone type of a ply, replacing it
const wouldCyclePly = (square, plyID) => {
  const board = Vue.prototype.$game && Vue.prototype.$game.board;
  if (
    !board ||
    !board.ply ||
    board.ply.id !== plyID ||
    !board.plyIsDone ||
    board.selected.pieces.length
  ) {
    return false;
  }
  square = board.getSquare(square);
  let piece = square && square.piece;
  if (isString(piece)) {
    piece = board.getPiece(piece);
  }
  return Boolean(piece && piece.ply === board.ply);
};

// Whether the current game's lock keeps this user from moving: a locked mirrored
// game still takes its players' own moves (online/blocksInput says which)
const isLockedToMoves = (rootGetters) =>
  isLocked(rootGetters) && !rootGetters["online/canAct"];

// An online player's board accepts only what can still be sent: changing the
// stone type of the move waiting to be sent (a square that would cycle it) is
// allowed, unless it's on its way
const isOnlineInputBlocked = (rootState, rootGetters, square = null) => {
  if (isLockedToMoves(rootGetters)) {
    return true;
  }
  const config = rootState.game.config;
  if (
    !config ||
    !config.isOnline ||
    !rootState.online ||
    rootState.game.editingTPS !== undefined
  ) {
    return false;
  }
  const unsentPly = rootGetters["online/unsentPly"];
  if (square && unsentPly && wouldCyclePly(square, unsentPly.id)) {
    const plyIndex = rootGetters["online/syncedPlyCount"];
    return rootGetters["online/sendStatus"](plyIndex) === "sending";
  }
  return rootGetters["online/blocksInput"];
};

// An online player's unsent next move, before they act
const getUnsentPly = (rootState, rootGetters) => {
  const config = rootState.game.config;
  if (!config || !config.isOnline || !rootState.online) {
    return null;
  }
  const ply = rootGetters["online/unsentPly"];
  return ply ? { id: ply.id, text: ply.text } : null;
};

// Auto-send the ply an online player just completed
const sendCompletedPly = (dispatch, rootState, previous) => {
  const config = rootState.game.config;
  if (config && config.isOnline && rootState.online) {
    dispatch("online/SEND_COMPLETED_PLY", previous, { root: true });
  }
};

export const SELECT_SQUARE = function (
  { commit, dispatch, rootState, rootGetters },
  args
) {
  if (isOnlineInputBlocked(rootState, rootGetters, args.square)) {
    return;
  }
  const previous = getUnsentPly(rootState, rootGetters);
  commit("SELECT_SQUARE", args);
  dispatch("SAVE_CURRENT_GAME", true);
  sendCompletedPly(dispatch, rootState, previous);
};

export const SELECT_DROP_PIECES = function (
  { commit, dispatch, rootState, rootGetters },
  args
) {
  if (isOnlineInputBlocked(rootState, rootGetters, args.square)) {
    return;
  }
  const previous = getUnsentPly(rootState, rootGetters);
  commit("SELECT_DROP_PIECES", args);
  dispatch("SAVE_CURRENT_GAME", true);
  sendCompletedPly(dispatch, rootState, previous);
};

export const SELECT_PIECE = function (
  { commit, rootState, rootGetters },
  args
) {
  // In a locked game, a piece is picked up only when it could be played
  if (isLocked(rootGetters) && isOnlineInputBlocked(rootState, rootGetters)) {
    return;
  }
  commit("SELECT_PIECE", args);
};

export const CANCEL_MOVE = function ({ commit }) {
  commit("CANCEL_MOVE");
};

export const DELETE_PLY = function (
  { commit, dispatch, rootGetters },
  payload
) {
  const fromServer = Boolean(payload && payload.fromServer);
  // (the server's moves stay protected below)
  if (!fromServer && isLockedToMoves(rootGetters)) {
    return;
  }
  const playtakLive =
    payload && typeof payload === "object" ? payload.playtakLive : null;
  const rawPlyID =
    payload && typeof payload === "object" ? payload.plyID : payload;
  const plyID = parseInt(rawPlyID, 10);
  if (!Number.isFinite(plyID)) {
    return;
  }

  const game = Vue.prototype.$game;
  if (!fromServer && game && game.isProtectedMainlinePly(plyID)) {
    notifyWarning("deleteSyncedMoves");
    return;
  }

  // A server's removal also says how much of the main line stays synced
  const liveSync =
    payload && typeof payload === "object" ? payload.liveSync : null;
  commit("DELETE_PLY", { plyID, fromServer, playtakLive, liveSync });
  dispatch("SAVE_CURRENT_GAME", true);
};

// Pre-check whether an interactively-inserted ply creates a tak threat,
// so the mark can be baked into the same history entry. Only activates
// when the user has auto-annotate-tak enabled.
const preCheckTakMark = async (rootState, ply) => {
  if (!isAutoAnnotateEnabled(rootState.ui, Vue.prototype.$game)) return false;
  const game = Vue.prototype.$game;
  if (!game) return false;
  try {
    return await checkPlyForTak(game, ply);
  } catch (e) {
    return false;
  }
};

export const APPEND_PLY = async function (
  { commit, dispatch, rootState, rootGetters },
  payload
) {
  // Preserve legacy shapes: raw string/Ply or { ply, liveSync }, where
  // `playtakLive` is accepted as an alias of `liveSync`
  const isObj = payload && typeof payload === "object" && "ply" in payload;
  const ply = isObj ? payload.ply : payload;
  const liveSync = isObj ? payload.liveSync || payload.playtakLive : null;
  if (!liveSync && isLocked(rootGetters)) {
    return;
  }
  // Burst-drain callers (e.g. the PlayTak initial-burst drain inside
  // ui/WITHOUT_BOARD_ANIM) opt out of the per-ply tak pre-check: the
  // wasm-worker round-trip on every iteration yields long enough for
  // Vue to flush intermediate renders, which defeats the batching the
  // burst drain relies on. Callers that set this flag should run a
  // single annotateGameTak sweep after the drain instead.
  const skipTakPreCheck = isObj ? !!payload.skipTakPreCheck : false;

  // Pre-check the tak mark so it can be baked into the same APPEND_PLY
  // mutation that inserts the ply (no separate mutation / history entry).
  // checkAppendPlyForTak picks the right anchor: the playtak synced
  // frontier when `liveSync` is set, otherwise the end of the main branch
  // (matching game.appendPly's goToEndOfMainBranch). This keeps the mark
  // correct regardless of where the user is currently navigated and
  // covers embed-driven APPEND_PLY too.
  let takMark = false;
  if (
    !skipTakPreCheck &&
    isAutoAnnotateEnabled(rootState.ui, Vue.prototype.$game)
  ) {
    const game = Vue.prototype.$game;
    if (game) {
      try {
        takMark = await checkAppendPlyForTak(game, ply, liveSync);
      } catch (e) {
        takMark = false;
      }
    }
  }

  if (liveSync) {
    commit("APPEND_PLY", { ...payload, takMark });
  } else {
    commit("APPEND_PLY", { ply, takMark });
  }
  dispatch("SAVE_CURRENT_GAME", true);
};

// Append a run of plies in one commit and one save. Used for the PlayTak
// historical burst and an online game's server main line, where dispatching
// APPEND_PLY per ply let Vue flush its scheduler between plies and re-walk
// the ply tree each time.
//
// No tak pre-check: the per-ply wasm round-trip is itself a yield point, which
// is the thing this action exists to avoid. Callers run a single
// ANNOTATE_CURRENT_GAME_TAK sweep afterwards instead.
export const APPEND_PLIES = function (
  { commit, dispatch, rootGetters },
  payload
) {
  const plies = compact(payload && payload.plies);
  if (!plies.length) {
    return;
  }
  const liveSync = payload.liveSync || payload.playtakLive || null;
  if (!liveSync && isLocked(rootGetters)) {
    return;
  }
  commit("APPEND_PLIES", { plies, liveSync });
  dispatch("SAVE_CURRENT_GAME", true);
};

export const INSERT_PLY = async function (
  { commit, dispatch, rootState, rootGetters },
  ply
) {
  if (isOnlineInputBlocked(rootState, rootGetters)) {
    return;
  }
  const takMark = await preCheckTakMark(rootState, ply);
  const previous = getUnsentPly(rootState, rootGetters);
  commit("INSERT_PLY", takMark ? { ply, takMark } : ply);
  dispatch("EXPAND_TO_CURRENT_PLY");
  dispatch("SAVE_CURRENT_GAME", true);
  sendCompletedPly(dispatch, rootState, previous);
};

export const INSERT_PLIES = async function (
  { commit, dispatch, rootState, rootGetters },
  { plies, prev }
) {
  // A locked game's players move on the board, one move at a time: a list of
  // moves could play out a line, or start a branch from an earlier position
  if (isLocked(rootGetters) || isOnlineInputBlocked(rootState, rootGetters)) {
    return;
  }
  if (isString(plies)) {
    plies = plies.split(/\s+/);
  }
  plies = compact(plies);

  let takMarks = null;
  // Pre-check when plies form a clean sequence from the current board
  // state. If a leading linenum/Nop is present, fall back to a post-commit
  // sweep since the insertion starts from a different position.
  if (
    isAutoAnnotateEnabled(rootState.ui, Vue.prototype.$game) &&
    plies.length &&
    !Linenum.test(plies[0])
  ) {
    const game = Vue.prototype.$game;
    if (game) {
      try {
        const flags = await checkPliesForTak(game, plies);
        if (flags.some(Boolean)) {
          takMarks = flags;
        }
      } catch (e) {
        takMarks = null;
      }
    }
  }

  const previous = getUnsentPly(rootState, rootGetters);
  commit("INSERT_PLIES", { plies, prev, takMarks });
  dispatch("EXPAND_TO_CURRENT_PLY");
  dispatch("SAVE_CURRENT_GAME", true);
  sendCompletedPly(dispatch, rootState, previous);

  // If we couldn't pre-check (leading linenum/Nop path), fall back to a
  // full-game sweep so marks still land.
  if (!takMarks && isAutoAnnotateEnabled(rootState.ui, Vue.prototype.$game)) {
    const game = Vue.prototype.$game;
    if (game) annotateGameTak(game).catch(() => {});
  }
};

// Run a single auto-tak annotation sweep over the currently-mounted game.
// No-ops if autoAnnotateTak is off or the game's size isn't supported.
// Fire-and-forget — the resulting SET_TAK_ANNOTATIONS commit can land
// asynchronously. Used by callers that bulk-inserted plies with the
// per-ply pre-check skipped (e.g. PlayTak historical-burst drain).
export const ANNOTATE_CURRENT_GAME_TAK = function ({ rootState }) {
  if (!isAutoAnnotateEnabled(rootState.ui, Vue.prototype.$game)) return;
  const game = Vue.prototype.$game;
  if (!game) return;
  const size = game.config && game.config.size;
  if (!TAK_SIZES.includes(size)) return;
  annotateGameTak(game).catch(() => {});
};

// Annotate only the plies a caller just added. For a bulk append the whole
// game is not what changed, and ANNOTATE_CURRENT_GAME_TAK would spend one
// solver round-trip per ply already present to discover that. Same
// fire-and-forget contract.
export const ANNOTATE_PLIES_TAK = function ({ rootState }, plies) {
  if (!isAutoAnnotateEnabled(rootState.ui, Vue.prototype.$game)) return;
  const game = Vue.prototype.$game;
  if (!game || !plies || !plies.length) return;
  annotatePliesTak(game, plies).catch(() => {});
};

export const DELETE_BRANCH = function (
  { commit, dispatch, rootGetters },
  branch
) {
  if (isLocked(rootGetters)) {
    return;
  }
  commit("DELETE_BRANCH", branch);
  dispatch("SAVE_CURRENT_GAME", true);
};

export const UNDO = function ({ commit, dispatch, rootGetters }) {
  const game = Vue.prototype.$game;
  if (
    game &&
    game.canUndo &&
    isLockedChange(rootGetters, game.history[game.historyIndex - 1].beforePTN)
  ) {
    return;
  }
  if (game && game.getProtectedMainlinePlies().length && game.canUndo) {
    const undoEntry = game.history[game.historyIndex - 1];
    const undoPTN = undoEntry && undoEntry.beforePTN;
    if (undoPTN && !game.preservesProtectedMainline(undoPTN)) {
      notifyWarning("undoSyncedMainline");
      return;
    }
  }

  const entry = game && game.canUndo && game.history[game.historyIndex - 1];
  this.dispatch("ui/WITHOUT_BOARD_ANIM", () => {
    commit("UNDO");
    dispatch("SAVE_CURRENT_GAME", true);
    followSavedBotName.call(this, entry, "after", "before");
    reopenAnnotate(dispatch, entry, true);
  });
};

export const REDO = function ({ commit, dispatch, rootGetters }) {
  const game = Vue.prototype.$game;
  if (
    game &&
    game.canRedo &&
    isLockedChange(rootGetters, game.history[game.historyIndex].afterPTN)
  ) {
    return;
  }
  const entry = game && game.canRedo && game.history[game.historyIndex];
  this.dispatch("ui/WITHOUT_BOARD_ANIM", () => {
    commit("REDO");
    dispatch("SAVE_CURRENT_GAME", true);
    followSavedBotName.call(this, entry, "before", "after");
    reopenAnnotate(dispatch, entry, false);
  });
};

export const TRIM_BRANCHES = function ({ commit, dispatch, getters }) {
  if (!getters.canTrimBranches) {
    return;
  }
  this.dispatch("ui/WITHOUT_BOARD_ANIM", () => {
    commit("TRIM_BRANCHES");
    dispatch("SAVE_CURRENT_GAME", true);
  });
};

export const TRIM_TO_BOARD = function ({
  commit,
  dispatch,
  getters,
  rootGetters,
}) {
  if (isLocked(rootGetters)) {
    return;
  }
  if (!getters.canTrimToBoard) {
    notifyWarning("trimToBoard");
    return;
  }

  this.dispatch("ui/WITHOUT_BOARD_ANIM", () => {
    commit("TRIM_TO_BOARD");
    dispatch("SAVE_CURRENT_GAME", true);
  });
};

export const TRIM_TO_PLY = function ({
  commit,
  dispatch,
  getters,
  rootGetters,
}) {
  if (isLocked(rootGetters)) {
    return;
  }
  if (!getters.canTrimToPly) {
    notifyWarning("trimToPly");
    return;
  }

  this.dispatch("ui/WITHOUT_BOARD_ANIM", () => {
    commit("TRIM_TO_PLY");
    dispatch("SAVE_CURRENT_GAME", true);
  });
};

export const FIRST = function ({ commit, dispatch, state }) {
  commit("FIRST");
  dispatch("SAVE_CURRENT_GAME_STATE");
  return !state.error;
};

export const LAST = function ({ commit, dispatch, state }) {
  commit("LAST");
  dispatch("SAVE_CURRENT_GAME_STATE");
  return !state.error;
};

// `quiet`: a step passed over without being shown, which makes no sound
// (boot/sound.js)
export const PREV = function (
  { commit, dispatch, state },
  { half, times, quiet }
) {
  commit("PREV", { half, times, quiet });
  dispatch("SAVE_CURRENT_GAME_STATE");
  return !state.error;
};

export const NEXT = function (
  { commit, dispatch, state },
  { half, times, quiet }
) {
  commit("NEXT", { half, times, quiet });
  dispatch("SAVE_CURRENT_GAME_STATE");
  return !state.error;
};

export const SET_TARGET = function ({ commit, dispatch, state }, ply) {
  commit("SET_TARGET", ply);
  dispatch("SAVE_CURRENT_GAME_STATE");
  return !state.error;
};

export const GO_TO_PLY = function (
  { commit, dispatch, state },
  { plyID, isDone, quiet }
) {
  commit("GO_TO_PLY", { plyID, isDone, quiet });
  dispatch("SAVE_CURRENT_GAME_STATE");
  return !state.error;
};

// Branch navigation helpers
const selectBranchPly = function (dispatch, ply) {
  dispatch("SET_TARGET", ply);
  dispatch("GO_TO_PLY", { plyID: ply.id, isDone: true });
};

const canInlineExpand = function (uiState) {
  return uiState.showPTN && uiState.inlineBranches && uiState.showAllBranches;
};

// Inserting a ply can land on a branch (e.g. playing a move that already
// exists as a sibling), which leaves it hidden if a branch point on its path
// is collapsed. Expand them all so the current ply stays visible, as branch
// navigation does.
export const EXPAND_TO_CURRENT_PLY = function ({ state, dispatch }) {
  if (!canInlineExpand(this.state.ui)) {
    return;
  }
  const game = Vue.prototype.$game;
  const ply = game && game.board.ply;
  if (!ply || !ply.branch) {
    return;
  }
  const overrides = (state.ptnUI && state.ptnUI.branchPointOverrides) || {};
  const expanded = {};
  const names = ply.branch.split("/");
  for (let i = 1; i <= names.length; i++) {
    const branchRoot = game.branches[names.slice(0, i).join("/")];
    if (
      !branchRoot ||
      !branchRoot.branches ||
      branchRoot.branches.length <= 1
    ) {
      continue;
    }
    const branchPoint = branchRoot.branches[0];
    if (
      branchPoint &&
      branchPoint.id !== branchRoot.id &&
      overrides[branchPoint.id] !== true
    ) {
      expanded[branchPoint.id] = true;
    }
  }
  if (!isEmpty(expanded)) {
    dispatch("SET_BRANCH_POINT_OVERRIDES", { ...overrides, ...expanded });
  }
};

export const PREV_BRANCH = function ({ state, dispatch }) {
  const ptn = state.ptn;
  const positionPly = state.position && state.position.ply;
  if (!ptn || !ptn.allPlies || !positionPly) {
    return;
  }

  // Check if current ply is a branch point (has child branches)
  const isParentPly =
    positionPly.branches &&
    positionPly.branches.length > 1 &&
    positionPly.branches[0] === positionPly.id;

  if (isParentPly) {
    // On parent ply - collapse in inline mode only
    if (canInlineExpand(this.state.ui)) {
      this.commit("ui/SET_COLLAPSE_BRANCH_REQUEST", {
        plyID: positionPly.id,
        nonce: Date.now(),
      });
      return;
    }
  }

  // Only navigate siblings/parent when at the first ply of the branch
  if (!positionPly.branch) {
    return;
  }

  const branchRoot = ptn.branches && ptn.branches[positionPly.branch];
  if (!branchRoot || positionPly.id !== branchRoot.id) {
    return;
  }

  const siblings = branchRoot.branches;
  const hasSiblings = siblings && siblings.length > 1;

  if (hasSiblings) {
    const currentIndex = siblings.indexOf(branchRoot.id);
    if (currentIndex > 1) {
      const prevSiblingPly = ptn.allPlies[siblings[currentIndex - 1]];
      if (prevSiblingPly) {
        selectBranchPly(dispatch, prevSiblingPly);
        return;
      }
    } else if (currentIndex >= 0) {
      const branchPointPly = ptn.allPlies[siblings[0]];
      if (branchPointPly) {
        selectBranchPly(dispatch, branchPointPly);
        return;
      }
    }
  }

  // No siblings - compute parent branch from branch name and go to its branch point
  if (positionPly.branch) {
    const parentBranchName = positionPly.branch
      .split("/")
      .slice(0, -1)
      .join("/");
    const parentBranchRoot = ptn.branches && ptn.branches[parentBranchName];
    const parentSiblings = parentBranchRoot && parentBranchRoot.branches;
    if (parentSiblings && parentSiblings.length > 0) {
      const parentBranchPointPly = ptn.allPlies[parentSiblings[0]];
      if (parentBranchPointPly) {
        selectBranchPly(dispatch, parentBranchPointPly);
        return;
      }
    }
  }
};

export const NEXT_BRANCH = function ({ state, dispatch }) {
  const ptn = state.ptn;
  const positionPly = state.position && state.position.ply;
  if (!ptn || !ptn.allPlies || !positionPly) {
    return;
  }

  // Check if current ply is a branch point (has child branches)
  const isParentPly =
    positionPly.branches &&
    positionPly.branches.length > 1 &&
    positionPly.branches[0] === positionPly.id;

  if (isParentPly) {
    // On parent ply - select first child branch
    const firstChildPly = ptn.allPlies[positionPly.branches[1]];
    if (firstChildPly) {
      if (canInlineExpand(this.state.ui)) {
        const currentOverrides =
          (state.ptnUI && state.ptnUI.branchPointOverrides) || {};
        if (currentOverrides[positionPly.id] !== true) {
          dispatch("SET_BRANCH_POINT_OVERRIDES", {
            ...currentOverrides,
            [positionPly.id]: true,
          });
        }
      }
      selectBranchPly(dispatch, firstChildPly);
      return;
    }
  }

  // Get branch root (first ply of current branch) to find siblings
  const branchRoot = ptn.branches && ptn.branches[positionPly.branch];
  if (!branchRoot || positionPly.id !== branchRoot.id) {
    return;
  }

  const siblings = branchRoot.branches;
  const hasSiblings = siblings && siblings.length > 1;

  if (hasSiblings) {
    const currentIndex = siblings.indexOf(branchRoot.id);
    if (currentIndex >= 0 && currentIndex < siblings.length - 1) {
      const nextSiblingPly = ptn.allPlies[siblings[currentIndex + 1]];
      if (nextSiblingPly) {
        selectBranchPly(dispatch, nextSiblingPly);
        return;
      }
    }
  }
};

export const PARENT_BRANCH = function ({ state, dispatch }) {
  const ptn = state.ptn;
  const positionPly = state.position && state.position.ply;
  if (!ptn || !ptn.allPlies || !positionPly || !positionPly.branch) {
    return;
  }

  const branchRoot = ptn.branches && ptn.branches[positionPly.branch];
  const parentID =
    branchRoot && branchRoot.branches && branchRoot.branches.length
      ? branchRoot.branches[0]
      : null;
  const parentPly = parentID != null ? ptn.allPlies[parentID] : null;
  if (parentPly) {
    selectBranchPly(dispatch, parentPly);
  }
};

export const PARENT_MAIN_BRANCH = function ({ state, dispatch, getters }) {
  const ptn = state.ptn;
  const positionPly = state.position && state.position.ply;
  if (!ptn || !ptn.allPlies || !positionPly) {
    return;
  }

  // On the main line of a live game, past what has been played: back to the
  // latest move played
  if (!positionPly.branch) {
    const config = state.config;
    if (
      !config ||
      !config.playtakLive ||
      !config.playtakID ||
      getters.isProtectedMainlinePly(positionPly.id)
    ) {
      return;
    }
    const synced = Number(config.playtakSyncedMainline) || 0;
    const ids = synced ? getSyncedMainlinePlyIDs(ptn.allPlies, config) : null;
    if (ids && ids.length) {
      selectBranchPly(dispatch, ptn.allPlies[ids[ids.length - 1]]);
    } else {
      dispatch("FIRST");
    }
    return;
  }

  let current = positionPly;
  while (current && current.branch) {
    const branchRoot = ptn.branches && ptn.branches[current.branch];
    const parentID =
      branchRoot && branchRoot.branches && branchRoot.branches.length
        ? branchRoot.branches[0]
        : null;
    const parentPly = parentID != null ? ptn.allPlies[parentID] : null;
    if (!parentPly) {
      return;
    }
    if (!parentPly.branch) {
      selectBranchPly(dispatch, parentPly);
      return;
    }
    current = parentPly;
  }
};

export const LAST_CHILD_BRANCH = function ({ state, dispatch }) {
  const ptn = state.ptn;
  const positionPly = state.position && state.position.ply;
  if (!ptn || !ptn.allPlies || !positionPly) {
    return;
  }

  const isParentPly =
    positionPly.branches &&
    positionPly.branches.length > 1 &&
    positionPly.branches[0] === positionPly.id;
  if (!isParentPly) {
    return;
  }

  const childID = positionPly.branches[positionPly.branches.length - 1];
  const childPly = childID != null ? ptn.allPlies[childID] : null;
  if (!childPly) {
    return;
  }

  if (canInlineExpand(this.state.ui)) {
    const currentOverrides =
      (state.ptnUI && state.ptnUI.branchPointOverrides) || {};
    if (currentOverrides[positionPly.id] !== true) {
      dispatch("SET_BRANCH_POINT_OVERRIDES", {
        ...currentOverrides,
        [positionPly.id]: true,
      });
    }
  }

  selectBranchPly(dispatch, childPly);
};

export const EDIT_TPS = async function ({ commit, rootGetters, state }, tps) {
  // (undefined leaves the editing mode)
  if (tps !== undefined && isLocked(rootGetters)) {
    return;
  }
  const game = { ...state.list[0] };
  try {
    game.editingTPS = tps;
    game.key = getGameKey(game);
    await gamesDB.put("games", game);
  } catch (error) {
    notifyError(error);
  }
  commit("EDIT_TPS", tps);
};

export const SAVE_TPS = function ({ commit, dispatch, rootGetters }, tps) {
  if (isLocked(rootGetters)) {
    return;
  }
  this.dispatch("ui/WITHOUT_BOARD_ANIM", () => {
    commit("SAVE_TPS", tps);
    dispatch("SAVE_CURRENT_GAME", true);
  });
};

export const PROMOTE_BRANCH = function (
  { commit, dispatch, rootGetters },
  args
) {
  if (isLocked(rootGetters)) {
    return;
  }
  const game = Vue.prototype.$game;
  if (
    !preservesProtectedMainlineForBranchMutation(
      game,
      (candidate, branch) => candidate.promoteBranch(branch),
      args
    )
  ) {
    notifyWarning("editSyncedMainline");
    return;
  }

  commit("PROMOTE_BRANCH", args);
  dispatch("SAVE_CURRENT_GAME", true);
};

export const MAKE_BRANCH_MAIN = function (
  { commit, dispatch, rootGetters },
  args
) {
  if (isLocked(rootGetters)) {
    return;
  }
  const game = Vue.prototype.$game;
  if (
    !preservesProtectedMainlineForBranchMutation(
      game,
      // Check the recursive Make Main that the MAKE_BRANCH_MAIN mutation runs
      (candidate, branch) => candidate.makeBranchMain(branch, true),
      args
    )
  ) {
    notifyWarning("editSyncedMainline");
    return;
  }

  commit("MAKE_BRANCH_MAIN", args);
  dispatch("SAVE_CURRENT_GAME", true);
};

export const RENAME_BRANCH = function (
  { commit, dispatch, rootGetters },
  args
) {
  if (isLocked(rootGetters)) {
    return;
  }
  commit("RENAME_BRANCH", args);
  dispatch("SAVE_CURRENT_GAME", true);
};

export const TOGGLE_EVALUATION = (
  { commit, dispatch, rootGetters },
  { type, double }
) => {
  if (isLocked(rootGetters)) {
    return;
  }
  commit("TOGGLE_EVALUATION", { type, double });
  dispatch("SAVE_CURRENT_GAME", true);
};

export const REMOVE_EVAL_MARKS = ({ commit, dispatch, rootGetters }) => {
  if (isLocked(rootGetters)) {
    return;
  }
  commit("REMOVE_EVAL_MARKS");
  dispatch("SAVE_CURRENT_GAME", true);
};

export const EDIT_NOTE = ({ commit, dispatch }, { plyID, index, message }) => {
  commit("EDIT_NOTE", { plyID, index, message });
  dispatch("SAVE_CURRENT_GAME", true);
};

export const ADD_NOTE = ({ commit, dispatch }, { message, plyID }) => {
  commit("ADD_NOTE", { message, plyID });
  dispatch("SAVE_CURRENT_GAME", true);
};

// Format remaining milliseconds as a PTN clock note value: "M:SS" or
// "H:MM:SS", with zero-padded minutes/seconds. Sub-second precision is kept as
// trimmed decimal seconds (e.g. "0:08.34") only under a minute, where the timer
// displays tenths/hundredths; at/above a minute the decimals are never shown,
// so we round to whole seconds to keep the notes clean.
function formatClockNoteValue(ms) {
  const totalMs = Math.max(0, Math.round(ms));
  const totalSeconds = Math.floor(totalMs / 1000);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const pad = (n) => (n < 10 ? "0" + n : "" + n);
  let secStr = pad(s);
  if (totalMs < 60000) {
    const frac = totalMs % 1000;
    if (frac) {
      secStr += "." + String(frac).padStart(3, "0").replace(/0+$/, "");
    }
  }
  return h > 0 ? `${h}:${pad(m)}:${secStr}` : `${m}:${secStr}`;
}

// Record the remaining clock for the player who just moved as a note on their
// ply (used while spectating a PlayTak game). Upserts: if a clock note for that
// player already exists on the ply it is updated in place (so a corrected
// post-increment value replaces an earlier pre-increment one).
export const SET_PLAYTAK_CLOCK_NOTE = (
  { commit, dispatch },
  { plyID, player, ms }
) => {
  const game = Vue.prototype.$game;
  if (
    !game ||
    plyID === undefined ||
    plyID === null ||
    (player !== 1 && player !== 2) ||
    !Number.isFinite(ms) ||
    ms < 0
  ) {
    return;
  }
  const key = "clock" + player;
  const message = `${key}:${formatClockNoteValue(ms)}`;
  // Notes live directly on the Game (GameComments is aggregated into it), not
  // under a `comments` property — reading `game.comments.notes` here silently
  // defeated the upsert and appended a duplicate note on every update.
  const existing = game.notes && game.notes[plyID];
  const index = existing
    ? existing.findIndex((note) => note && note[key] != null)
    : -1;
  if (index >= 0) {
    if (existing[index].message === message) {
      return;
    }
    commit("EDIT_NOTE", { plyID, index, message });
  } else {
    commit("ADD_NOTE", { message, plyID });
  }
  dispatch("SAVE_CURRENT_GAME", true);
};

// Remove the clock readings on a ply, as for one the players have taken
// back. A note that says anything else keeps the rest.
export const REMOVE_PLAYTAK_CLOCK_NOTES = ({ commit, dispatch }, plyID) => {
  const game = Vue.prototype.$game;
  const notes = game && game.notes && game.notes[plyID];
  if (!notes) {
    return;
  }
  const indices = notes
    .map((note, index) =>
      note && (note.clock1 != null || note.clock2 != null) ? index : -1
    )
    .filter((index) => index >= 0);
  if (!indices.length) {
    return;
  }
  // From the last, so the earlier indices still hold
  indices.reverse().forEach((index) => {
    const message = stripClockTags(notes[index].message);
    if (message) {
      commit("EDIT_NOTE", { plyID, index, message });
    } else {
      commit("REMOVE_NOTE", { plyID, index });
    }
  });
  dispatch("SAVE_CURRENT_GAME", true);
};

export const ADD_NOTES = ({ commit, dispatch }, payload) => {
  const messages =
    payload && payload.messages !== undefined ? payload.messages : payload;
  const immediateSave = !!(payload && payload.immediateSave);
  commit("ADD_NOTES", messages);
  saveCurrentGameForNotes(dispatch, immediateSave);
};

export const REPLACE_NOTES = (
  { commit, dispatch },
  { removals, additions, immediateSave = false }
) => {
  commit("REPLACE_NOTES", { removals, additions });
  saveCurrentGameForNotes(dispatch, immediateSave);
};

export const SET_NOTES = ({ commit, dispatch }, { plyID, messages }) => {
  commit("SET_NOTES", { plyID, messages });
  dispatch("SAVE_CURRENT_GAME", true);
};

// The notes that came with a live game's moves ({ [plyID]: messages }). Like
// the moves (APPEND_PLIES with `liveSync`), they aren't the user's to undo.
export const ADD_SERVER_NOTES = ({ commit, dispatch }, notes) => {
  commit("ADD_SERVER_NOTES", notes);
  dispatch("SAVE_CURRENT_GAME", true);
};

export const REMOVE_NOTE = ({ commit, dispatch }, { plyID, index }) => {
  commit("REMOVE_NOTE", { plyID, index });
  dispatch("SAVE_CURRENT_GAME", true);
};

export const REMOVE_ANALYSIS_NOTE = ({ commit, dispatch }, source) => {
  commit("REMOVE_ANALYSIS_NOTE", source);
  dispatch("SAVE_CURRENT_GAME", true);
};

export const REMOVE_POSITION_NOTES = ({ commit, dispatch }, plyID) => {
  commit("REMOVE_POSITION_NOTES", plyID);
  dispatch("SAVE_CURRENT_GAME", true);
};

export const REMOVE_POSITION_USER_NOTES = ({ commit, dispatch }, plyID) => {
  commit("REMOVE_POSITION_USER_NOTES", plyID);
  dispatch("SAVE_CURRENT_GAME", true);
};

export const REMOVE_ALL_USER_NOTES = function ({ commit, dispatch }) {
  commit("REMOVE_ALL_USER_NOTES");
  dispatch("SAVE_CURRENT_GAME", true);
};

export const REMOVE_NOTES = function ({ commit, dispatch }) {
  commit("REMOVE_NOTES");
  dispatch("SAVE_CURRENT_GAME", true);
};

export const REMOVE_ANALYSIS_NOTES = function ({ commit, dispatch }) {
  commit("REMOVE_ANALYSIS_NOTES");
  dispatch("SAVE_CURRENT_GAME", true);
};

export const REMOVE_POSITION_ANALYSIS_NOTES = function (
  { commit, dispatch },
  tps
) {
  commit("REMOVE_POSITION_ANALYSIS_NOTES", tps);
  dispatch("SAVE_CURRENT_GAME", true);
};

export const REMOVE_BOT_ANALYSIS_NOTES = function (
  { commit, dispatch },
  botName
) {
  commit("REMOVE_BOT_ANALYSIS_NOTES", botName);
  dispatch("SAVE_CURRENT_GAME", true);
};

// Rename the engine of saved results in the current game: oldName null is the
// unnamed "Other" group, and an empty newName moves the results there.
// Returns whether anything changed. The caller confirms merges.
export const RENAME_BOT_ANALYSIS_NOTES = function (
  { commit, dispatch },
  { oldName, newName }
) {
  const game = Vue.prototype.$game;
  oldName = oldName || null;
  newName = sanitizeBotName(newName) || null;
  if (!game || oldName === newName) {
    return false;
  }
  const ptn = game.ptn;
  // When the selection follows the rename, the history entry records it so
  // UNDO and REDO can move it back and forth (see followSavedBotName)
  const follows = this.state.analysis.savedBotName === oldName;
  const meta = follows
    ? { savedBotName: { before: oldName, after: newName } }
    : undefined;
  commit("RENAME_BOT_ANALYSIS_NOTES", { oldName, newName, meta });
  if (game.ptn === ptn) {
    return false;
  }
  dispatch("SAVE_CURRENT_GAME", true);
  if (follows) {
    // Persists the selection to the game's config too
    dispatch("analysis/SET", ["savedBotName", newName], { root: true });
  }
  return true;
};

// After UNDO of an annotation session's change to the PTN, open the mode
// it was made in to show the annotations it took back; after REDO, close
// it again
const reopenAnnotate = (dispatch, entry, isUndo) => {
  const meta = entry && entry.meta && entry.meta.annotations;
  if (meta && meta.reopen) {
    const mode = meta.reopen === "arrow" ? "arrow" : "highlight";
    dispatch("SET_ANNOTATION_MODE", isUndo ? mode : null);
  }
};

// After UNDO or REDO of `entry`, move the saved-results selection from one
// side of a recorded rename to the other, if it's still where that change
// left it
const followSavedBotName = function (entry, from, to) {
  const change = entry && entry.meta && entry.meta.savedBotName;
  if (change && this.state.analysis.savedBotName === change[from]) {
    // Persists the selection to the game's config too
    this.dispatch("analysis/SET", ["savedBotName", change[to]]);
  }
};

export const REMOVE_POSITION_BOT_ANALYSIS_NOTES = function (
  { commit, dispatch },
  { tps, botName }
) {
  commit("REMOVE_POSITION_BOT_ANALYSIS_NOTES", { tps, botName });
  dispatch("SAVE_CURRENT_GAME", true);
};
