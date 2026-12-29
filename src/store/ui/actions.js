import Vue from "vue";
import JSZip from "jszip";
import { postMessage } from "../../utilities";

import {
  copyToClipboard,
  exportFile,
  Loading,
  LocalStorage,
  Dialog,
} from "quasar";
import {
  prompt,
  notify,
  notifyError,
  notifySuccess,
  notifyWarning,
  notifyHint,
} from "../../utilities";
import { THEMES, parseImportedTheme, stripAutoPtnColors } from "../../themes";
import { storedUI } from "../../utils/materials";
import { themeID } from "../../utils/themeNames";
import { preload as preloadTakAnnotator } from "../../bots/tak-annotator";
import { isLockedFor } from "../../Game/online";
import { SHORTENER_SERVICE } from "../../constants";
import { i18n } from "../../boot/i18n";
import {
  cloneDeep,
  isArray,
  isFunction,
  isObject,
  isString,
  pick,
} from "lodash";
import { TPStoPNG } from "tps-ninja/src/TPStoPNG.js";
import {
  isThumbnailWorkerSupported,
  renderThumbnailInWorker,
} from "../../workers/thumbnail";
import hashObject from "object-hash";

// Thumbnail generation queue for batched/deferred rendering.
// thumbnailWaiters coalesces concurrent requests for the same image (keyed by
// the options hash) so a given board is rendered at most once, even if the
// prefetch and the visible GameThumbnail ask for it near-simultaneously.
let thumbnailQueue = [];
let thumbnailProcessing = false;
const THUMBNAIL_BATCH_DELAY = 10; // ms between batches
const thumbnailWaiters = new Map(); // id -> [{ resolve, reject }]

function settleThumbnail(id, error, url) {
  const waiters = thumbnailWaiters.get(id);
  if (!waiters) return;
  thumbnailWaiters.delete(id);
  waiters.forEach(({ resolve, reject }) => {
    if (error) {
      reject(error);
    } else {
      resolve(url);
    }
  });
}

// Render a single board to a PNG object URL, off the main thread when the
// worker is supported, falling back to synchronous main-thread rendering.
function renderThumbnail(options) {
  if (isThumbnailWorkerSupported()) {
    return renderThumbnailInWorker(options)
      .then((blob) => URL.createObjectURL(blob))
      .catch(() => renderThumbnailOnMainThread(options));
  }
  return renderThumbnailOnMainThread(options);
}

function renderThumbnailOnMainThread(options) {
  return new Promise((resolve, reject) => {
    try {
      TPStoPNG(options).toBlob((blob) => {
        resolve(URL.createObjectURL(blob));
      }, "image/png");
    } catch (error) {
      reject(error);
    }
  });
}

// Render one queued board and settle its waiters. Shared by the idle-batched
// background queue and the immediate priority path.
function renderQueueItem({ options, id, commit }) {
  return renderThumbnail(options)
    .then((url) => {
      commit("SET_THUMBNAIL", { id, options, url });
      settleThumbnail(id, null, url);
    })
    .catch((error) => {
      settleThumbnail(id, error);
    });
}

function processThumbnailQueue() {
  if (thumbnailProcessing || thumbnailQueue.length === 0) return;

  thumbnailProcessing = true;

  // Use requestIdleCallback if available, otherwise requestAnimationFrame
  const scheduleWork =
    typeof requestIdleCallback !== "undefined"
      ? (cb) => requestIdleCallback(cb, { timeout: 100 })
      : requestAnimationFrame;

  scheduleWork(() => {
    const batch = thumbnailQueue.splice(0, 3); // Process up to 3 at a time

    batch.forEach(renderQueueItem);

    thumbnailProcessing = false;

    // Continue processing if more items in queue
    if (thumbnailQueue.length > 0) {
      setTimeout(processThumbnailQueue, THUMBNAIL_BATCH_DELAY);
    }
  });
}

export const SET_THEME = ({ state, getters, commit, rootState }, theme) => {
  if (isString(theme)) {
    theme = getters.theme(theme);
  }
  if (!theme) {
    theme = getters.theme() || THEMES.find((t) => t.id === "classic");
  }
  if (!state.embed) {
    try {
      LocalStorage.set("theme", storedUI("theme", theme));
      if (theme.id) {
        LocalStorage.set("themeID", theme.id);
      }
    } catch (error) {
      if (error.code === 22) {
        error = "localstorageFull";
      }
      notifyError(error);
    }
  }
  commit("SET_THEME", theme);
  // Keep themeID naming the theme on the board, however it was set (the
  // themeID setting, SET_UI theme, or an embed's &theme= URL param)
  if (theme.id && theme.id !== state.themeID) {
    commit("SET_UI", ["themeID", theme.id]);
  }
  // A theme chosen with the theme or materials editor open (the board's
  // menu, Import Theme, the editors' own choice or Save): what closing them
  // puts back from now on, and what they change from here. (Their previews
  // commit the mutation, not this.)
  if (rootState.themeEditor && rootState.themeEditor.editors.length) {
    commit("themeEditor/SET_INITIAL_THEME", state.theme, { root: true });
    commit("themeEditor/RESTART_SESSIONS", state.theme, { root: true });
  }
};

// Adds theme code to the saved themes, under a name that isn't taken, and
// returns the new theme. Throws an Error if the code isn't a theme.
export const IMPORT_THEME = ({ state, getters, dispatch }, json) => {
  const theme = parseImportedTheme(json, getters.themes);
  // Saved without the PTN colours left to be picked, so they keep up with
  // how they're picked, as the theme editor saves them
  dispatch("SET_UI", [
    "themes",
    [stripAutoPtnColors(theme), ...cloneDeep(state.themes)],
  ]);
  return theme;
};

// Gives a theme of your own another name, and the id that goes with it, in
// the saved themes, the theme on the board (as drawn, unsaved changes and
// all) and the image and embed settings that use it
export const RENAME_THEME = ({ state, commit, dispatch }, { id, name }) => {
  const newID = themeID(name);
  const rename = (theme) => ({ ...cloneDeep(theme), id: newID, name });
  dispatch("SET_UI", [
    "themes",
    state.themes.map((theme) => (theme.id === id ? rename(theme) : theme)),
  ]);
  const renameConfig = (config) => ({
    ...config,
    themeID: newID,
    ...(config.theme ? { theme: rename(config.theme) } : {}),
  });
  ["gifConfig", "pngConfig"].forEach((key) => {
    if (state[key] && state[key].themeID === id) {
      dispatch("SET_UI", [key, renameConfig(state[key])]);
    }
  });
  const { embedConfig } = state;
  if (embedConfig && embedConfig.ui && embedConfig.ui.themeID === id) {
    dispatch("SET_UI", [
      "embedConfig",
      { ...embedConfig, ui: renameConfig(embedConfig.ui) },
    ]);
  }
  if (state.themeID === id) {
    if (!state.embed) {
      try {
        LocalStorage.set("themeID", newID);
      } catch (error) {
        notifyError(error.code === 22 ? "localstorageFull" : error);
      }
    }
    // (committed, not dispatched: SET_THEME would put the saved theme on the
    // board, in place of what the editors have drawn)
    commit("SET_UI", ["themeID", newID]);
    commit("SET_THEME", rename(state.theme));
  }
};

export const SET_UI = (
  { state, commit, dispatch, rootState },
  [key, value]
) => {
  if (key in state.defaults) {
    if (!state.embed) {
      try {
        LocalStorage.set(key, storedUI(key, value));
      } catch (error) {
        if (error.code === 22) {
          error = "localstorageFull";
        }
        notifyError(error);
      }
    }
    commit("SET_UI", [key, value]);
    if (key === "themeID" || key === "theme") {
      dispatch("SET_THEME", value);
    }
    if (key === "autoAnnotateTak" && value) {
      // Load the annotator's wasm now rather than on the first ply, whose
      // check would otherwise lapse its deadline waiting for init.
      preloadTakAnnotator();
    }
    // Set preferSavedResults and analysisSource based on tab selection
    if (key === "textTab") {
      if (value === "notes") {
        dispatch("analysis/SYNC_SAVED_ENGINE_TO_CURRENT", null, { root: true });
      } else if (value === "engines") {
        dispatch("analysis/SYNC_ENGINE_TO_SAVED", null, { root: true });
      } else if (value === "openings") {
        dispatch("analysis/SET", ["analysisSource", "openings"], {
          root: true,
        });
      }
      // Persist the selected tab as part of the per-game analysis selection.
      if (rootState.analysis && !state.embed) {
        dispatch("analysis/SCHEDULE_PERSIST_SELECTION_TO_GAME", null, {
          root: true,
        });
      }
    }
  }
};

export const TOGGLE_ANALYSIS_VISUALIZATIONS = ({
  state,
  dispatch,
  rootState,
}) => {
  const analysisShowEvalMarks =
    rootState.analysis && rootState.analysis.showEvalMarks;
  const isOn =
    state.showAnalysisBoard || state.showEval || analysisShowEvalMarks;
  dispatch("SET_ANALYSIS_VISUALIZATIONS", !isOn);
};

// Turn all of the analysis overlays on or off together
export const SET_ANALYSIS_VISUALIZATIONS = ({ dispatch, rootState }, value) => {
  dispatch("SET_UI", ["showAnalysisBoard", value]);
  dispatch("SET_UI", ["showEval", value]);
  if (rootState.analysis) {
    dispatch("analysis/SET", ["showEvalMarks", value], { root: true });
  }
};

export const TOGGLE_UI = ({ state, commit }, key) => {
  if (key in state.defaults) {
    if (!state.embed) {
      try {
        LocalStorage.set(key, !state[key]);
      } catch (error) {
        if (error.code === 22) {
          error = "localstorageFull";
        }
        notifyError(error);
      }
    }
    commit("SET_UI", [key, !state[key]]);
  }
};

export const PROMPT = (context, options) => {
  return prompt(options);
};

function formatNotifyArguments(options) {
  if (isObject(options)) {
    options = [
      options.message || undefined,
      pick(options, [
        "timeout",
        "position",
        "actions",
        "group",
        "caption",
        "icon",
      ]),
    ];
    if (options[1].actions) {
      options[1].actions.forEach((action) => {
        if (!action.handler && action.action) {
          action.handler = () => postMessage(action.action, action.value);
        }
      });
    }
  } else {
    options = [options];
  }
  return options;
}

// Dismiss functions of notifications that were given an id by the embed API
const notifications = new Map();

function notifyWithId(notifier, options) {
  const id = isObject(options) ? options.id : undefined;
  const args = formatNotifyArguments(options);
  if (id === undefined || id === null) {
    return notifier(...args);
  }
  DISMISS_NOTIFY(null, { id });
  const onDismiss = () => {
    if (notifications.get(id) === dismiss) {
      notifications.delete(id);
    }
  };
  const dismiss = notifier(args[0], { ...args[1], onDismiss });
  notifications.set(id, dismiss);
  return dismiss;
}

export const NOTIFY = (context, options) => {
  return notifyWithId(notify, options);
};

export const NOTIFY_ERROR = (context, options) => {
  return notifyWithId(notifyError, options);
};

export const NOTIFY_SUCCESS = (context, options) => {
  return notifyWithId(notifySuccess, options);
};

export const NOTIFY_WARNING = (context, options) => {
  return notifyWithId(notifyWarning, options);
};

export const NOTIFY_HINT = (context, options) => {
  return notifyWithId(notifyHint, options);
};

export const DISMISS_NOTIFY = (context, value) => {
  // `value` comes from embedding pages, so it may be null or not an object
  const id = value?.id;
  const dismiss = notifications.get(id);
  if (dismiss) {
    notifications.delete(id);
    dismiss();
  }
};

export const WITHOUT_BOARD_ANIM = ({ commit, state }, action) => {
  if (state.animateBoard) {
    commit("SET_UI", ["animateBoard", false]);
    Vue.nextTick(async () => {
      try {
        await action();
      } finally {
        Vue.nextTick(() => {
          commit("SET_UI", ["animateBoard", true]);
        });
      }
    });
  } else {
    action();
  }
};

export const EXPORT_PTN = ({ dispatch, rootGetters, rootState }, games) => {
  if (!games) {
    games = [Vue.prototype.$game];
  } else if (!isArray(games)) {
    games = [games];
  }

  // A locked game's moves stay here
  games = games.filter((game) =>
    game === Vue.prototype.$game || game === rootState.game.list[0]
      ? !rootGetters["online/isLocked"]
      : !isLockedFor(game.config, rootState.online && rootState.online.user)
  );
  if (!games.length) {
    return;
  }

  return dispatch(
    "DOWNLOAD_FILES",
    games.map(
      (game) =>
        new File([game.ptn], game.name + ".ptn", {
          type: "text/plain",
        })
    )
  );
};

export const OPEN = function (context, callback) {
  let input = document.createElement("INPUT");
  input.type = "file";
  // input.accept = ".ptn,.txt";
  input.multiple = true;
  input.hidden = true;
  input.addEventListener("input", (event) => {
    this.dispatch("game/OPEN_FILES", event.target.files);
    if (callback && isFunction(callback)) {
      callback();
    }
  });
  input.click();
};

export const DOWNLOAD_FILES = async ({ dispatch, getters }, files) => {
  let success = false;
  if (!isArray(files)) {
    success = exportFile(files.name, files);
  } else if (files.length === 1) {
    success = exportFile(files[0].name, files[0]);
  } else {
    let zip = new JSZip();
    files.forEach((file) => {
      zip.file(file.name.replace(/[\/\\]/g, "-"), file);
    });
    let zipFile = await zip.generateAsync({
      type: JSZip.support.uint8array ? "uint8array" : "string",
    });
    success = exportFile("ptn.zip", zipFile);
  }

  if (!success) {
    dispatch("NOTIFY_ERROR", "Unable to download");
  }
};

export const COPY = async function ({ dispatch }, { text, title }) {
  try {
    await copyToClipboard(text);
    dispatch("NOTIFY", {
      icon: "copy",
      message: i18n.t(title ? "success.copiedItem" : "success.copied", {
        item: title,
      }),
      timeout: 1000,
    });
  } catch (error) {
    Dialog.create({
      class: "bg-ui",
      color: "primary",
      prompt: {
        model: text,
        filled: true,
        type: text && text.includes("\n") ? "textarea" : "text",
      },
      cancel: false,
    });
  }
};

export const PASTE = function ({ dispatch }) {
  if (
    !(
      navigator &&
      navigator.clipboard &&
      isFunction(navigator.clipboard.readText)
    )
  ) {
    dispatch("NOTIFY_ERROR", "Unable to read clipboard");
    return "";
  }
  return navigator.clipboard.readText();
};

export const SHARE = function ({ dispatch, state }, { text, title }) {
  if (navigator.canShare && state.nativeSharing) {
    navigator.share({ text, title }).catch((error) => {
      console.error(error);
      if (!/canceled|abort/i.test(error)) {
        dispatch("COPY", { text, title });
      }
    });
  } else {
    dispatch("COPY", { text, title });
  }
};

export const RESET_TRANSFORM = ({ dispatch }) => {
  dispatch("SET_UI", ["boardTransform", [0, 0]]);
};

export const ROTATE_180 = ({ dispatch, state }) => {
  const t = state.boardTransform;
  dispatch("SET_UI", ["boardTransform", [(t[0] + 2) % 4, t[1]]]);
};

export const ROTATE_LEFT = ({ dispatch, state }) => {
  const t = state.boardTransform;
  dispatch("SET_UI", ["boardTransform", [(t[0] + 3 - 2 * t[1]) % 4, t[1]]]);
};

export const ROTATE_RIGHT = ({ dispatch, state }) => {
  const t = state.boardTransform;
  dispatch("SET_UI", ["boardTransform", [(t[0] + 1 + 2 * t[1]) % 4, t[1]]]);
};

export const FLIP_HORIZONTAL = ({ dispatch, state }) => {
  const t = state.boardTransform;
  dispatch("SET_UI", ["boardTransform", [t[0], t[1] ^ 1]]);
};

export const FLIP_VERTICAL = ({ dispatch, state }) => {
  const t = state.boardTransform;
  dispatch("SET_UI", ["boardTransform", [(t[0] + 2) % 4, t[1] ^ 1]]);
};

const THUMBNAIL_CONFIG = Object.freeze({
  font: "Roboto",
  imageSize: "xs",
  axisLabels: false,
  turnIndicator: false,
  unplayedPieces: false,
  padding: false,
  bgAlpha: 0,
});

export const GET_THUMBNAIL = ({ commit, state }, rawOptions) => {
  // `priority` only controls scheduling (immediate vs idle-batched render);
  // keep it out of the hashed options so it doesn't affect the cache id (and
  // matches an unprioritized request for the same board).
  const { priority, ...optionOverrides } = rawOptions || {};
  return new Promise((resolve, reject) => {
    const options = {
      theme: state.theme,
      showRoads: state.showRoads,
      stackCounts: state.stackCounts,
      // The last move highlighted as on the board: its squares, its
      // pieces, both or neither
      hlSquares: Boolean(state.highlightSquares),
      hlPieces: Boolean(state.highlightPieces),
      hideFlatWinHighlights: !state.flatWinHighlights,
      transform: state.boardTransform,
      ...THUMBNAIL_CONFIG,
      ...optionOverrides,
    };
    const id = hashObject(options);
    const existing = state.thumbnails[id];
    if (existing) {
      resolve(existing.url);
      return;
    }

    // Coalesce with an already-queued/in-flight render of the same board.
    const waiters = thumbnailWaiters.get(id);
    if (waiters) {
      waiters.push({ resolve, reject });
      // A priority request for a board still sitting in the idle-batched queue:
      // pull it out and render it now instead of letting it wait for idle.
      if (priority) {
        const queuedIndex = thumbnailQueue.findIndex((q) => q.id === id);
        if (queuedIndex !== -1) {
          renderQueueItem(thumbnailQueue.splice(queuedIndex, 1)[0]);
        }
      }
      return;
    }
    thumbnailWaiters.set(id, [{ resolve, reject }]);

    // Priority requests (the ply currently hovered/visible) render immediately
    // rather than joining the background queue. That queue is drained via
    // requestIdleCallback, which on mobile can sit for up to its 100ms timeout
    // while the main thread is busy with the touch interaction — long enough to
    // make the first PV preview feel sluggish even though it was "prioritized".
    const item = { options, id, commit };
    if (priority) {
      renderQueueItem(item);
    } else {
      thumbnailQueue.push(item);
      processThumbnailQueue();
    }
  });
};

export const GET_SHORT_URL = async (
  { commit, getters, state },
  { game, options }
) => {
  if (!game) {
    return "";
  }
  if (game.config.isOnline) {
    // An online game's link is already short
    return getters.url(game);
  }
  options = cloneDeep(options);

  const ptn = game.ptn;
  const params = {};

  if ("name" in options) {
    params.name = options.name || "";
  } else if (game.name) {
    params.name = game.name;
  }

  if (options.state) {
    if (options.state === true) {
      options.state = game.board;
    }
    if (options.state.targetBranch) {
      params.targetBranch = options.state.targetBranch;
    }
    if (options.state.plyIndex >= 0) {
      params.ply = String(options.state.plyIndex);
      if (options.state.plyIsDone) {
        params.ply += "!";
      }
    }
  }

  try {
    const data = { ptn, params };
    const hash = hashObject(data);
    if (hash in state.shortLinks) {
      return state.shortLinks[hash];
    }
    Loading.show();
    const response = await fetch(SHORTENER_SERVICE, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      mode: "cors",
      body: JSON.stringify(data),
    });
    if (!response.ok) {
      const json = await response.json();
      if (json && json.message) {
        return notifyError(json.message);
      } else {
        return notifyError("HTTP-Error: " + response.status);
      }
    }
    Loading.hide();
    const url = await response.text();
    commit("SET_SHORT_LINK", { hash, url });
    return url;
  } catch (error) {
    Loading.hide();
    notifyError(error);
    return false;
  }
};
