import { LocalStorage } from "quasar";
import { cloneDeep, defaults, forEach, sortBy } from "lodash";
import { bots, botListOptions } from "../../bots";
import CustomTeiBot from "../../bots/custom-tei";

const defaultBotID = "tiltak";

const botList = [...botListOptions];

const defaultState = {
  activeBots: [],
  botList,
  customBots: {},
  botID: defaultBotID, // Used for ToolbarAnalysis and other eval bars
  savedBotName: null, // Bot name for saved results selection (null = "Other"/unnamed)
  preferSavedResults: true, // Whether to show saved results over bot analysis
  analysisSource: "openings", // Board overlay data source: "openings", "engines", or "saved"
  botSettings: {}, // Per-bot settings (persisted)
  // Persisted per-bot meta overrides (e.g. evalMarkThresholds for built-in bots)
  botMetaOverrides: {},
  // Per-bot reactive state (keyed by botID)
  botLogs: {},
  botMetas: {},
  botPositions: {},
  botStates: {},
  // Collapsed state for engine sections (keyed by bot name/label)
  collapsedBots: {},
  // Global settings
  showEvalMarks: true,
  evalType: "advantage",
  pvLimit: 30,
  pvsToSave: 8,
  saveSearchStats: true,
  showFullPVs: false,
  // Expanded PV rows keyed by engine key then PV index
  expandSuggestionPVs: {},
  showContinuation: true,
  analyzeBackward: true, // Analyze Game/Branch sweep from the end to the start
  autoSaveEachPosition: false,
  dbSettings: {
    includeBotGames: false,
    openGamesInNewTab: false,
    player1: [],
    player2: [],
    minRating: null,
    komi: [],
    maxSuggestedMoves: 5,
    maxTopGames: 5,
    tournament: null,
    minDate: null,
    maxDate: null,
  },
  currentOpeningMoves: [],
  openingPositions: {},
  openingStats: {
    totalGames: 0,
    moveCount: 0,
    available: false,
    dbMinRating: 0,
  },
};
forEach(bots, (bot, id) => {
  defaultState.botSettings[id] = cloneDeep(bot.settings);
});

const state = {
  defaults: defaultState,
  ...cloneDeep(defaultState),
  hoveredOverlayPlyText: null,
};

// Load from LocalStorage
const load = (key, initial) => {
  if (!LocalStorage.has(key)) return initial;
  const value = LocalStorage.getItem(key);
  // Quasar LocalStorage converts null to the string "null"; restore it
  if (value === "null" && initial === null) return null;
  return value;
};

if (!LocalStorage.isEmpty()) {
  for (let key in defaultState) {
    state[key] = load(key, state[key]);
  }
}

// A setting added to a built-in engine since its settings were stored
forEach(bots, (bot, id) => {
  if (state.botSettings[id]) {
    defaults(state.botSettings[id], defaultState.botSettings[id]);
  }
});

// Create custom bots
Object.values(state.customBots).forEach((bot) => {
  bots[bot.id] = new CustomTeiBot(bot.id, bot.meta);
  if (!(bot.id in state.botSettings)) {
    state.botSettings[bot.id] = cloneDeep(bots[bot.id].settings);
  } else {
    defaults(state.botSettings[bot.id], bots[bot.id].settings);
  }
});
// Add to botList

Object.values(state.customBots).forEach(({ id }) =>
  state.botList.push(bots[id].listOption)
);
state.botList = sortBy(state.botList, ["label", "value"]);

// Fall back to default bot if selected doesn't exist
if (!bots[state.botID]) {
  state.botID = defaultBotID;
}

// Overwrite default bot settings
forEach(bots, (bot, id) => {
  Object.defineProperty(bot, "settings", {
    get() {
      return state.botSettings[id];
    },
  });
});

// Apply persisted per-bot meta overrides (e.g. evalMarkThresholds for
// built-in bots that aren't persisted via customBots)
if (state.botMetaOverrides && typeof state.botMetaOverrides === "object") {
  forEach(state.botMetaOverrides, (overrides, id) => {
    if (!bots[id] || !overrides || typeof overrides !== "object") return;
    bots[id].meta = { ...bots[id].meta, ...cloneDeep(overrides) };
  });
}

// Backward compatibility
defaults(state, defaultState);
// Auto-save was once two settings, after each position and on search
// completion, and before that one named autoSaveAfterSearch. Either of the
// older ones being on means auto-save is on.
["autoSaveOnSearchComplete", "autoSaveAfterSearch"].forEach((key) => {
  if (!LocalStorage.has(key)) return;
  if (LocalStorage.getItem(key) === true) {
    state.autoSaveEachPosition = true;
    LocalStorage.set("autoSaveEachPosition", true);
  }
  LocalStorage.remove(key);
});
// Legacy global evalMarkThresholds has been moved to per-engine meta
delete state.evalMarkThresholds;
if (
  !state.expandSuggestionPVs ||
  typeof state.expandSuggestionPVs !== "object" ||
  Array.isArray(state.expandSuggestionPVs)
) {
  state.expandSuggestionPVs = {};
}
// Migrate old index-based collapsedBots to empty (will be repopulated by name)
if (
  state.collapsedBots &&
  typeof Object.keys(state.collapsedBots)[0] === "string"
) {
  // Check if keys look like indices (numeric strings)
  const keys = Object.keys(state.collapsedBots);
  if (keys.length > 0 && keys.every((k) => /^\d+$/.test(k))) {
    // Old format - reset to empty
    state.collapsedBots = {};
  }
}
// Remove deprecated collapsedSavedBots
delete state.collapsedSavedBots;
defaults(state.dbSettings, defaultState.dbSettings);
defaults(state.botSettings, defaultState.botSettings);
Object.keys(defaultState.botSettings).forEach((bot) => {
  defaults(state.botSettings[bot], defaultState.botSettings[bot]);
});

// Migrate renamed engine ids so users keep their selection/settings.
// "syntaks" was renamed to "tinue-solver". The id has since been given to
// the Syntaks engine, so this only applies once.
const renamedBots = LocalStorage.has("renamedSyntaksBot")
  ? {}
  : { syntaks: "tinue-solver" };
try {
  LocalStorage.set("renamedSyntaksBot", true);
} catch (e) {}
forEach(renamedBots, (newId, oldId) => {
  if (Array.isArray(state.activeBots)) {
    state.activeBots = state.activeBots.map((id) =>
      id === oldId ? newId : id
    );
  }
  ["botSettings", "botMetaOverrides"].forEach((key) => {
    if (state[key] && state[key][oldId] !== undefined) {
      state[key][newId] = state[key][newId] ?? state[key][oldId];
      // The old id may belong to a different engine by now
      if (!bots[oldId]) delete state[key][oldId];
    }
  });
  if (state.botID === oldId) state.botID = newId;
});

if (state.activeBots.length === 0) {
  const defaults = ["tiltak", "syntaks-cloud", "tinue-solver"].filter(
    (id) => bots[id]
  );
  if (defaults.length) {
    state.activeBots = defaults;
    state.analysisSource = "engines";
    try {
      LocalStorage.set("activeBots", state.activeBots);
      LocalStorage.set("analysisSource", "engines");
    } catch (e) {}
  }
}

// Initialize per-bot state for all active bots
state.activeBots.forEach((botId) => {
  if (botId && bots[botId]) {
    const bot = bots[botId];
    bot.activate();
    if (!state.botLogs[botId]) {
      state.botLogs[botId] = cloneDeep(bot.log);
    }
    if (!state.botMetas[botId]) {
      state.botMetas[botId] = cloneDeep(bot.meta);
    }
    if (!state.botStates[botId]) {
      state.botStates[botId] = cloneDeep(bot.state);
    }
    if (!state.botPositions[botId]) {
      state.botPositions[botId] = cloneDeep(bot.positions);
    }
  }
});

// The selected bot is about to be used too, active or not
if (bots[state.botID]) bots[state.botID].activate();

export default state;
