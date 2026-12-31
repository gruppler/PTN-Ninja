import { formatAnnotation } from "../../Game/PTN/Comment";
import Vue from "vue";
import { Platform } from "quasar";
import { findLastIndex } from "lodash";
import { parseURLparams } from "../../router/routes";
import router from "../../router";
import { parsePV } from "../../utilities";
import { normalizeWDL } from "../../bots/wdl";
import { bothPlayersHaveFlats } from "../../Game/PTN/TPS";
import { getLiveSuggestionInSavedMode } from "../../utils/evalDisplaySource";
import { flatWinOrder as orderOfFlats } from "../../utils/flatWinOrder";
import { roadOrder as orderOfRoad } from "../../utils/roadOrder";
// Mirrors Game#hasProtectedMainline
import { getLiveFrontierPlace, getMainlinePlies } from "../../bots/liveFollow";
const hasProtectedMainlineInState = (state) =>
  Boolean(
    state.config &&
      (state.config.isOnline ||
        (state.config.playtakLive && state.config.playtakID))
  );

export const uniqueName =
  (state) =>
  (name, ignoreFirst = false, additionalNames = []) => {
    const names = state.list.slice(1 * ignoreFirst).map((game) => game.name);
    if (additionalNames.length) {
      names.push(...additionalNames);
    }
    while (names.includes(name)) {
      if (/\(\d+\)$/.test(name)) {
        name = name.replace(/\((\d+)\)$/, (match, number) => {
          number = parseInt(number, 10) + 1;
          return `(${number})`;
        });
      } else {
        name += " (1)";
      }
    }
    return name;
  };

// The display options an online game turns off for everyone until it ends:
// their toggles are disabled, and the board shows none of them whatever the
// viewer's own setting is
export const forcedOff = (state, getters, rootState, rootGetters) => {
  const config = state.config || {};
  if (!config.isOnline || config.hasEnded || rootGetters["online/hasEnded"]) {
    return [];
  }
  return ["flatCounts", "stackCounts", "showRoads", "scratchboard"].filter(
    (key) => !config[key]
  );
};

export const disabledOptions = (state, getters, rootState, rootGetters) => {
  const game = Vue.prototype.$game;
  const disabled = [
    ...rootState.ui.embedDisabled,
    ...Object.keys(parseURLparams(router.currentRoute).state),
  ];
  if (game && game.config.disableFlatCounts) {
    disabled.push("flatCounts");
  }
  if (game && game.config.disableShowRoads) {
    disabled.push("showRoads");
  }
  if (Platform.within.iframe) {
    disabled.push("highlighterEnabled");
  }
  disabled.push(...getters.forcedOff);
  if (!navigator.canShare) {
    disabled.push("nativeSharing");
  }
  return disabled;
};

// Whether the current game is an online one that hasn't ended, by its document
// or, without it, the local game's config
const isOngoingOnline = (state, rootGetters) => {
  const config = state.config || {};
  return Boolean(
    config.isOnline &&
      !config.hasEnded &&
      !(rootGetters["online/isCurrentGame"] && rootGetters["online/hasEnded"])
  );
};

// Whether analysis is unavailable in the current game. An online game hides it
// until it ends from its players, and from anyone it's locked to
// (online/isLocked); others watching may analyze it. Everything that analyzes,
// or shows what engines or openings say about a position (wherever that was
// found out), goes by this, automatic tak and tinue marks included. Showing
// annotations, notes and the marks moves already have doesn't
export const hidesAnalysis = (state, getters, rootState, rootGetters) =>
  isOngoingOnline(state, rootGetters) &&
  Boolean(
    rootGetters["online/isLocked"] || rootGetters["online/mayBeDiscordPlayer"]
  );

// Whether the current game can be duplicated: any local game, and an online one
// once it has ended
export const canDuplicate = (state, getters, rootState, rootGetters) =>
  !isOngoingOnline(state, rootGetters);

export const currentBranchIndex = (state) => {
  const branches = state.ptn.branchMenu;
  const index = findLastIndex(
    branches,
    (ply) =>
      state.ptn.branchPlies.find((p) => p.id === ply.id) &&
      ply.id <= state.position.plyID
  );
  return index >= 0 ? index : 0;
};

// How many of the pieces on top of each square belong to the current ply:
// the ones it moved there, or the ones it's about to move from there if it
// hasn't been done yet
export const plyPieceCounts = (state) => {
  const counts = {};
  const { ply, plyIsDone } = state.position;
  if (!ply) {
    return counts;
  }
  if (!ply.direction) {
    // A placement fills an empty square, so everything on it was placed (two
    // pieces, in a double black stack opening). Until it's done, the piece
    // isn't on the board at all.
    if (plyIsDone) {
      counts[ply.squares[0]] = Infinity;
    }
  } else if (plyIsDone) {
    ply.distribution.split("").forEach((count, i) => {
      counts[ply.squares[i + 1]] = Number(count);
    });
  } else {
    counts[ply.squares[0]] = Number(ply.pieceCount);
  }
  return counts;
};

// The pieces the current ply is about to take from a reserve, if it's a
// placement that hasn't been done yet: the next of their color and type in
// line, which the board plays in order of their index. Two, for a double
// black stack opening.
export const plyReservePieces = (state) => {
  const { ply, plyIsDone, isFirstMove } = state.position;
  if (!ply || ply.direction || plyIsDone || !state.board) {
    return null;
  }
  const type = ply.specialPiece === "C" ? "cap" : "flat";
  const played = state.board.piecesPlayed[ply.color];
  if (!played) {
    return null;
  }
  const next = played[type];
  const isDBS =
    state.config &&
    state.config.openingDoubleBlackStack &&
    ply.player === 1 &&
    isFirstMove;
  return {
    color: ply.color,
    type,
    indices: isDBS ? [next, next + 1] : [next],
  };
};

// The order a completed road lights up in, or null (utils/roadOrder.js)
export const roadOrder = (state) =>
  state.board && state.board.squares ? orderOfRoad(state) : null;

// The order a flat win's squares light up in, or null (utils/flatWinOrder.js)
export const flatWinOrder = (state) =>
  state.board && state.board.squares ? orderOfFlats(state) : null;

// Whether an annotation mode (the Highlighter or Arrows) is on
export const isAnnotating = (state) =>
  Boolean(state.highlighterEnabled || state.arrowsEnabled);

// The annotation mode that's on: "highlight", "arrow" or null
export const annotationMode = (state) =>
  state.highlighterEnabled ? "highlight" : state.arrowsEnabled ? "arrow" : null;

// The ply whose annotations are the board's: the ply that
// made the position on the board, or -1 for the position before the first.
// Unlike a note, an annotation belongs to the position drawn on, so the
// position before an unplayed ply has the previous ply's annotations, and
// a ply's preview (the position after it) shows its own.
export const positionPlyID = (state) => {
  const boardPly = state.position && state.position.boardPly;
  return boardPly && boardPly.isDone ? boardPly.id : -1;
};

const NO_ANNOTATIONS = Object.freeze({
  squares: Object.freeze({}),
  arrows: Object.freeze([]),
});

// The highlights and arrows saved with the position a ply made (or with the
// first position, for -1)
export const plyAnnotations = (state) => (plyID) => {
  const annotations = state.comments && state.comments.annotations;
  return (annotations && annotations[plyID]) || NO_ANNOTATIONS;
};

// Whether any position of the game has highlights or arrows
export const hasAnnotations = (state) =>
  Boolean(
    state.comments &&
      state.comments.annotations &&
      Object.keys(state.comments.annotations).length
  );

// Whether the PTN has annotation notes, which closing an annotation mode
// keeps in step with the annotations
export const hasNoteAnnotations = (state) =>
  Boolean(
    state.comments &&
      Object.values(state.comments.notes).some((notes) =>
        notes.some((note) => note.annotation)
      )
  );

// Whether the PTN's annotation notes differ from the annotations
export const annotationsOutOfSync = (state) => {
  const comments = state.comments;
  if (!comments) {
    return false;
  }
  const annotations = comments.annotations || {};
  const plyIDs = new Set(
    Object.keys(annotations).concat(Object.keys(comments.notes))
  );
  return [...plyIDs].some((plyID) => {
    const notes = comments.notes[plyID];
    const note = notes && notes.find((note) => note.annotation);
    return (
      formatAnnotation(annotations[plyID]) !==
      (note ? formatAnnotation(note.annotation) : null)
    );
  });
};

// The annotation modes' own undo and redo, for the strokes drawn since one
// was turned on
export const canUndoAnnotation = (state) => state.annotationHistoryIndex > 0;

export const canRedoAnnotation = (state) =>
  state.annotationHistoryIndex < state.annotationHistory.length;

// The highlights and arrows saved with the current position
export const positionAnnotations = (state, getters) =>
  getters.plyAnnotations(getters.positionPlyID);

// What the board shows: only in the annotation mode, the stroke being drawn
// or the position's saved annotations
export const visibleHighlighterSquares = (state, getters) =>
  !getters.isAnnotating
    ? NO_ANNOTATIONS.squares
    : state.annotationDraft
    ? state.annotationDraft.squares
    : getters.positionAnnotations.squares;

export const visibleHighlighterArrows = (state, getters) =>
  !getters.isAnnotating
    ? NO_ANNOTATIONS.arrows
    : state.annotationDraft
    ? state.annotationDraft.arrows
    : getters.positionAnnotations.arrows;

// Analysis visuals are hidden while annotating, so the two never overlap
export const annotationsActive = (state, getters) => getters.isAnnotating;

export const hasProtectedMainline = (state) =>
  Vue.prototype.$game
    ? Vue.prototype.$game.hasProtectedMainline()
    : hasProtectedMainlineInState(state);

// Consult the reactive config before $game, as canEditCurrentPTN does, so
// Vuex doesn't cache the first value
const canTrim = (state, getters, rootState, rootGetters) => {
  // An ongoing online game starts where the server has it start, even before
  // there are any moves to protect
  if (isOngoingOnline(state, rootGetters)) {
    return false;
  }
  if (!hasProtectedMainlineInState(state)) {
    return true;
  }
  return Vue.prototype.$game
    ? !Vue.prototype.$game.getProtectedMainlinePlies().length
    : false;
};
export const canTrimToBoard = canTrim;
export const canTrimToPly = canTrim;

// How many main-line plies an online or live game's server owns. Mirrors
// Game#syncedMainlineCount
const syncedCountInState = (state) => {
  const { isOnline, syncedMainline, playtakSyncedMainline } = state.config;
  const count = parseInt(isOnline ? syncedMainline : playtakSyncedMainline, 10);
  // With no count, an online game has synced nothing, and all of a PlayTak
  // game's main line is protected
  return Number.isFinite(count) ? Math.max(0, count) : isOnline ? 0 : Infinity;
};

// Whether an online or live game has anything besides the moves really played:
// branches, or the viewer's own moves past them on the main line. Mirrors
// Game#trimBranches
const hasOwnMoves = (state) => {
  const plies = (state.ptn && state.ptn.allPlies) || [];
  if (plies.some((ply) => ply && ply.branch)) {
    return true;
  }
  return getMainlinePlies(plies).length > syncedCountInState(state);
};

// The moves really played in an online or live game, as main-line plies. Read
// from state, so it follows moves as they arrive. Null for any other game
export const playedMainlinePlies = (state) =>
  hasProtectedMainlineInState(state)
    ? getMainlinePlies(state.ptn && state.ptn.allPlies).slice(
        0,
        syncedCountInState(state)
      )
    : null;

// Whether there's a main line to return to: from a branch, and from past the
// moves played on the main line of an online or live game
export const canReturnToMain = (state, getters) => {
  const { ply, plyIsDone } = state.position || {};
  if (!ply) {
    return false;
  }
  if (ply.branch) {
    return true;
  }
  const played = getters.playedMainlinePlies;
  return (
    Boolean(played) &&
    getLiveFrontierPlace(
      getMainlinePlies(state.ptn && state.ptn.allPlies),
      played.length,
      ply.id,
      plyIsDone
    ) === "ahead"
  );
};

// Whether the branches can be trimmed. Not from a locked game, nor while a move
// is being sent: trimming gives plies new IDs, and the move is known by its ID
// if the server refuses it
export const canTrimBranches = (state, getters, rootState, rootGetters) =>
  !rootGetters["online/isLocked"] &&
  !(rootGetters["online/isCurrentGame"] && rootGetters["online/isSending"]) &&
  (!hasProtectedMainlineInState(state) || hasOwnMoves(state));

export const canDeleteBranch = (state) => (branch) => {
  if (!hasProtectedMainline(state)) {
    return true;
  }
  return Boolean(branch && String(branch).trim());
};

export const protectedMainlinePlyIDs = (state) =>
  Vue.prototype.$game ? Vue.prototype.$game.getProtectedMainlinePlyIDs() : [];

export const isProtectedMainlinePly = (state, getters) => (plyID) => {
  if (Vue.prototype.$game) {
    return Vue.prototype.$game.isProtectedMainlinePly(plyID);
  }

  const parsedPlyID = parseInt(plyID, 10);
  if (!Number.isFinite(parsedPlyID)) {
    return false;
  }
  return getters.protectedMainlinePlyIDs.includes(parsedPlyID);
};

export const canEditCurrentPTN = (state) => {
  // Consult the reactive config before $game. Vue.prototype.$game is a plain
  // assignment (SET_GAME), so a getter that reads only it registers no
  // dependency and Vuex caches the first value for the life of the store —
  // the Edit PTN button stayed disabled after a followed PlayTak game ended.
  // state.config mirrors game.config on every path that changes it.
  if (!hasProtectedMainlineInState(state)) {
    return true;
  }
  return Vue.prototype.$game
    ? !Vue.prototype.$game.getProtectedMainlinePlies().length
    : false;
};

export const precedingPlies =
  (state) =>
  (plyID, isDone = false) => {
    const game = Vue.prototype.$game;
    if (!game) {
      return [];
    }
    const ply = game.plies[plyID];
    if (!ply) {
      return [];
    }
    const branch = ply.branch;
    // Precompute ancestor branch map for O(1) per-ply filtering
    const ancestorMaxIndex = {};
    if (branch in game.branches) {
      const visited = new Set();
      let curBranch = branch;
      while (curBranch in game.branches && !visited.has(curBranch)) {
        visited.add(curBranch);
        const firstPly = game.branches[curBranch];
        if (!firstPly || !firstPly.branches || !firstPly.branches[0]) break;
        const branchPoint = firstPly.branches[0];
        const parentBranch = branchPoint.branch;
        if (parentBranch === curBranch) break;
        ancestorMaxIndex[parentBranch] = branchPoint.index;
        curBranch = parentBranch;
      }
    }
    const inBranch = (p) => {
      if (p.branch === branch) return true;
      if (p.branch in ancestorMaxIndex) {
        return p.index < ancestorMaxIndex[p.branch];
      }
      return false;
    };
    return game.plies
      .slice(0, plyID + 1 * isDone)
      .filter((p) => p && inBranch(p))
      .map((p) => state.ptn.allPlies[p.id]);
  };

export const prevTPS = (state) =>
  state.position.plyIsDone
    ? state.position.ply.tpsBefore
    : state.position.prevPly
    ? state.position.prevPly.tpsBefore
    : null;

// Set of all TPS positions in the current game (for filtering engine results)
export const gameTpsSet = (state) => {
  const set = new Set();
  const allPlies = state.ptn && state.ptn.allPlies;
  if (allPlies) {
    for (const ply of allPlies) {
      if (!ply) continue;
      if (ply.tpsBefore) set.add(ply.tpsBefore);
      if (ply.tpsAfter) set.add(ply.tpsAfter);
    }
  }
  return set;
};

// Index mapping TPS strings to ply IDs that have notes, for O(1) lookup
export const tpsNoteIndex = (state) => {
  const afterIndex = {};
  const beforeIndex = {};
  const allPlies = state.ptn.allPlies;
  const notes = state.comments.notes;
  for (const id in notes) {
    const ply = allPlies[id];
    if (!ply) continue;
    if (ply.tpsAfter) {
      if (!afterIndex[ply.tpsAfter]) afterIndex[ply.tpsAfter] = [];
      afterIndex[ply.tpsAfter].push(id);
    }
    if (ply.tpsBefore) {
      if (!beforeIndex[ply.tpsBefore]) beforeIndex[ply.tpsBefore] = [];
      beforeIndex[ply.tpsBefore].push(id);
    }
  }
  return { afterIndex, beforeIndex };
};

export const suggestions =
  (state, getters) =>
  (tps, context = {}) => {
    if (!tps || getters.hidesAnalysis) {
      return [];
    }

    const contextPreferredPlyID =
      context &&
      context.preferredPlyID !== undefined &&
      context.preferredPlyID !== null
        ? String(context.preferredPlyID)
        : null;
    const currentPositionPreferredPlyID =
      state.position &&
      state.position.tps === tps &&
      state.position.boardPly &&
      state.position.boardPly.id !== undefined &&
      state.position.boardPly.id !== null
        ? String(state.position.boardPly.id)
        : null;
    const preferredPlyID =
      contextPreferredPlyID || currentPositionPreferredPlyID;
    const prioritizePreferredPlyID = (ids = []) => {
      if (!preferredPlyID || !ids || ids.length < 2) {
        return ids;
      }
      const preferred = [];
      const others = [];
      for (let i = 0; i < ids.length; i++) {
        if (String(ids[i]) === preferredPlyID) {
          preferred.push(ids[i]);
        } else {
          others.push(ids[i]);
        }
      }
      return preferred.length ? preferred.concat(others) : ids;
    };

    const results = [];
    let evalData = null;
    const hasEvalPayload = (note) =>
      !!note &&
      (note.evaluation !== null ||
        note.wdl !== null ||
        note.rawCp !== null ||
        note.scoreText !== null);
    // Detect result-inferred eval notes (e.g., {+1} from game result)
    // These have only an evaluation value with no engine-quality data
    const isResultInferredNote = (note, plyID) => {
      const ply = state.ptn.allPlies[plyID];
      if (!ply || !ply.result || ply.result.type === "1") return false;
      return (
        note.depth === null &&
        note.rawCp === null &&
        note.wdl === null &&
        note.nodes === null &&
        note.scoreText === null &&
        note.pv === null &&
        note.pvAfter === null
      );
    };
    const { afterIndex, beforeIndex } = getters.tpsNoteIndex;

    // Check if this is the initial position (tps matches first ply's tpsBefore)
    // Also handle case where there are no plies (empty game with starting TPS)
    const firstPly = state.ptn.allPlies[0];
    const hasNoPlies = !state.ptn.allPlies || state.ptn.allPlies.length === 0;
    const isInitialPosition =
      (firstPly && firstPly.tpsBefore === tps) || hasNoPlies;

    // First, check ply -1 for initial position analysis
    if (isInitialPosition && state.comments.notes[-1]) {
      const notes = state.comments.notes[-1];
      const note = notes.find((n) => hasEvalPayload(n));
      if (note) {
        evalData = {
          evaluation: note.evaluation,
          wdl: note.wdl,
          rawCp: note.rawCp,
          scoreText: note.scoreText,
          evalMark: note.evalMark,
          depth: note.depth,
          nodes: note.nodes,
          visits: note.visits,
          time: note.ms,
          botName: note.botName,
        };
      }
    }

    // Then, find evaluation data (from ply whose tpsAfter matches tps)
    if (!evalData) {
      const matchingIDs = prioritizePreferredPlyID(afterIndex[tps]);
      if (matchingIDs) {
        for (let i = 0; i < matchingIDs.length; i++) {
          const id = matchingIDs[i];
          const notes = state.comments.notes[id];
          if (!notes) continue;
          const note = notes.find(
            (n) => hasEvalPayload(n) && !isResultInferredNote(n, id)
          );
          if (note) {
            evalData = {
              evaluation: note.evaluation,
              wdl: note.wdl,
              rawCp: note.rawCp,
              scoreText: note.scoreText,
              evalMark: note.evalMark,
              depth: note.depth,
              nodes: note.nodes,
              visits: note.visits,
              time: note.ms,
              botName: note.botName,
            };
            break;
          }
        }
      }
    }

    // Check ply -1 for PVs in new format (initial position)
    if (isInitialPosition && state.comments.notes[-1]) {
      const notes = state.comments.notes[-1];
      // Parse TPS to get player and move number: "board player moveNumber"
      const tpsParts = tps.split(" ");
      const tpsPlayer = tpsParts.length >= 2 ? Number(tpsParts[1]) : 1;
      const tpsMoveNumber = tpsParts.length >= 3 ? Number(tpsParts[2]) : 1;
      // Opening swap: on move 1 when both players haven't placed flats yet
      const isFirstMove = tpsMoveNumber === 1 && !bothPlayersHaveFlats(tps);
      const tpsColor =
        state.config.openingSwap && isFirstMove
          ? tpsPlayer === 1
            ? 2
            : 1
          : tpsPlayer;
      for (const note of notes) {
        if (note.pvAfter !== null) {
          const noteIndex = notes.indexOf(note);
          for (let pvIndex = 0; pvIndex < note.pvAfter.length; pvIndex++) {
            const pvArray = note.pvAfter[pvIndex];
            const pv = parsePV(tpsPlayer, tpsColor, pvArray, tps);
            const suggestion = {
              ply: pv.splice(0, 1)[0],
              followingPlies: pv,
              evaluation: note.evaluation !== null ? note.evaluation : null,
              wdl: note.wdl !== null ? note.wdl : null,
              rawCp: note.rawCp !== null ? note.rawCp : null,
              scoreText: note.scoreText !== null ? note.scoreText : null,
              evalMark: note.evalMark !== null ? note.evalMark : null,
              depth: note.depth !== null ? note.depth : null,
              nodes: note.nodes !== null ? note.nodes : null,
              visits: note.visits !== null ? note.visits : null,
              time: note.ms !== null ? note.ms : null,
              botName: note.botName !== null ? note.botName : null,
              fromNotes: true,
              source: { plyID: -1, noteIndex, pvIndex, format: "pvAfter" },
            };
            results.push(suggestion);
          }
        }
      }
    }

    // Find all PVs in new format (pvAfter on ply whose tpsAfter matches tps)
    const afterIDs = prioritizePreferredPlyID(afterIndex[tps]);
    if (afterIDs) {
      for (let i = 0; i < afterIDs.length; i++) {
        const id = afterIDs[i];
        const notes = state.comments.notes[id];
        const ply = state.ptn.allPlies[id];
        if (!notes || !ply) continue;
        // Find all notes with pvAfter (new format)
        for (const note of notes) {
          if (note.pvAfter !== null) {
            // Determine player/color for the position after this ply
            const nextPlayer = ply.player === 1 ? 2 : 1;
            // Parse TPS to get move number for opening swap check
            const tpsParts = tps.split(" ");
            const tpsMoveNumber =
              tpsParts.length >= 3 ? Number(tpsParts[2]) : 1;
            const isFirstMove =
              tpsMoveNumber === 1 && !bothPlayersHaveFlats(tps);
            const nextColor =
              state.config.openingSwap && isFirstMove
                ? nextPlayer === 1
                  ? 2
                  : 1
                : nextPlayer;
            // Each note.pvAfter can contain multiple PV arrays
            const noteIndex = notes.indexOf(note);
            for (let pvIndex = 0; pvIndex < note.pvAfter.length; pvIndex++) {
              const pvArray = note.pvAfter[pvIndex];
              const pv = parsePV(nextPlayer, nextColor, pvArray, tps);
              const suggestion = {
                ply: pv.splice(0, 1)[0],
                followingPlies: pv,
                // New format: eval/stats are in the same comment
                evaluation: note.evaluation !== null ? note.evaluation : null,
                wdl: note.wdl !== null ? note.wdl : null,
                rawCp: note.rawCp !== null ? note.rawCp : null,
                scoreText: note.scoreText !== null ? note.scoreText : null,
                evalMark: note.evalMark !== null ? note.evalMark : null,
                depth: note.depth !== null ? note.depth : null,
                nodes: note.nodes !== null ? note.nodes : null,
                visits: note.visits !== null ? note.visits : null,
                time: note.ms !== null ? note.ms : null,
                botName: note.botName !== null ? note.botName : null,
                fromNotes: true,
                // Source tracking for deletion
                source: { plyID: id, noteIndex, pvIndex, format: "pvAfter" },
              };
              results.push(suggestion);
            }
          }
        }
      }
    }

    // Check ply -1 for PVs in old format (initial position)
    if (isInitialPosition && state.comments.notes[-1]) {
      const notes = state.comments.notes[-1];
      // Parse TPS to get player and move number: "board player moveNumber"
      const tpsPartsOld = tps.split(" ");
      const tpsPlayerOld = tpsPartsOld.length >= 2 ? Number(tpsPartsOld[1]) : 1;
      const tpsMoveNumberOld =
        tpsPartsOld.length >= 3 ? Number(tpsPartsOld[2]) : 1;
      // Opening swap: on move 1 when both players haven't placed flats yet
      const isFirstMoveOld =
        tpsMoveNumberOld === 1 && !bothPlayersHaveFlats(tps);
      const tpsColorOld =
        state.config.openingSwap && isFirstMoveOld
          ? tpsPlayerOld === 1
            ? 2
            : 1
          : tpsPlayerOld;
      for (const note of notes) {
        if (note.pv !== null) {
          const noteIndex = notes.indexOf(note);
          for (let pvIndex = 0; pvIndex < note.pv.length; pvIndex++) {
            const pvArray = note.pv[pvIndex];
            const pv = parsePV(tpsPlayerOld, tpsColorOld, pvArray, tps);
            const suggestion = {
              ply: pv.splice(0, 1)[0],
              followingPlies: pv,
              evaluation: evalData ? evalData.evaluation : null,
              wdl: evalData ? evalData.wdl : null,
              rawCp: evalData ? evalData.rawCp : null,
              scoreText: evalData ? evalData.scoreText : null,
              evalMark: note.evalMark !== null ? note.evalMark : null,
              depth: evalData ? evalData.depth : null,
              nodes: evalData ? evalData.nodes : null,
              visits: evalData ? evalData.visits : null,
              time: evalData ? evalData.time : null,
              botName: evalData ? evalData.botName : null,
              fromNotes: true,
              source: { plyID: -1, noteIndex, pvIndex, format: "pv" },
            };
            results.push(suggestion);
          }
        }
      }
    }

    // Find all PVs in old format (pv on ply whose tpsBefore matches tps)
    const beforeIDs = prioritizePreferredPlyID(beforeIndex[tps]);
    if (beforeIDs) {
      for (let i = 0; i < beforeIDs.length; i++) {
        const id = beforeIDs[i];
        const notes = state.comments.notes[id];
        const ply = state.ptn.allPlies[id];
        if (!notes || !ply) continue;
        // Find all notes with pv (old format)
        for (const note of notes) {
          if (note.pv !== null) {
            // Each note.pv can contain multiple PV arrays
            const noteIndex = notes.indexOf(note);
            for (let pvIndex = 0; pvIndex < note.pv.length; pvIndex++) {
              const pvArray = note.pv[pvIndex];
              const pv = parsePV(ply.player, ply.color, pvArray, tps);
              const suggestion = {
                ply: pv.splice(0, 1)[0],
                followingPlies: pv,
                // Old format: eval is from separate comment
                evaluation: evalData ? evalData.evaluation : null,
                wdl: evalData ? evalData.wdl : null,
                rawCp: evalData ? evalData.rawCp : null,
                scoreText: evalData ? evalData.scoreText : null,
                evalMark: note.evalMark !== null ? note.evalMark : null,
                depth: evalData ? evalData.depth : null,
                nodes: evalData ? evalData.nodes : null,
                visits: evalData ? evalData.visits : null,
                time: evalData ? evalData.time : null,
                botName: evalData ? evalData.botName : null,
                fromNotes: true,
                // Source tracking for deletion
                source: { plyID: id, noteIndex, pvIndex, format: "pv" },
              };
              results.push(suggestion);
            }
          }
        }
      }
    }

    // If no PVs found but we have eval data, return a single suggestion with just eval
    if (results.length === 0 && evalData) {
      results.push({
        ply: null,
        followingPlies: [],
        evaluation: evalData.evaluation,
        wdl: evalData.wdl || null,
        rawCp: evalData.rawCp ?? null,
        scoreText: evalData.scoreText || null,
        evalMark: evalData.evalMark || null,
        depth: evalData.depth,
        nodes: evalData.nodes,
        visits: evalData.visits,
        time: evalData.time,
        botName: evalData.botName,
        fromNotes: true,
      });
    }

    return results;
  };

// Convenience getter that returns the first suggestion or null
export const suggestion =
  (state, getters) =>
  (tps, context = {}) => {
    const all = getters.suggestions(tps, context);
    return all.length > 0 ? all[0] : null;
  };

// Get evaluation for a TPS based on preferSavedResults and savedBotName/botID
export const evaluationForTps =
  (state, getters, rootState) =>
  (tps, context = {}) => {
    // (results from other games are known by their position alone)
    if (!tps || getters.hidesAnalysis) return null;

    const analysis = rootState.analysis;
    if (!analysis) {
      const suggestions = getters.suggestions(tps, context);
      return suggestions.length > 0 && suggestions[0].evaluation != null
        ? suggestions[0].evaluation
        : null;
    }
    if (analysis.analysisSource === "openings") {
      const openingMoves =
        analysis.openingPositions?.[tps] ||
        (tps === state.position.tps ? analysis.currentOpeningMoves || [] : []);
      const topMove = openingMoves.find(
        (move) =>
          move &&
          Number(move.totalGames) > 0 &&
          normalizeWDL(move.wdl, move.evaluation) !== null
      );
      if (topMove) {
        return topMove.evaluation ?? null;
      }
      return null;
    }

    const liveSuggestion = getLiveSuggestionInSavedMode(analysis, tps);
    if (liveSuggestion && liveSuggestion.evaluation != null) {
      return liveSuggestion.evaluation;
    }

    if (analysis.preferSavedResults) {
      // Get evaluation from saved suggestions filtered by savedBotName
      const savedBotName = analysis.savedBotName;
      const allSuggestions = getters.suggestions(tps, context);
      const filtered =
        savedBotName === null
          ? allSuggestions.filter((s) => !s.botName)
          : allSuggestions.filter((s) => s.botName === savedBotName);
      if (filtered.length > 0 && filtered[0].evaluation != null) {
        return filtered[0].evaluation;
      }
      return null;
    }

    // Get evaluation from selected bot's unsaved results
    const botID = analysis.botID;
    if (analysis.botPositions && botID) {
      const botPositions = analysis.botPositions[botID];
      if (botPositions && botPositions[tps]?.[0]) {
        return botPositions[tps][0].evaluation ?? null;
      }
    }
    return null;
  };

// Get WDL percentages for a TPS based on preferSavedResults and savedBotName/botID
export const wdlForTps =
  (state, getters, rootState) =>
  (tps, context = {}) => {
    // (results from other games are known by their position alone)
    if (!tps || getters.hidesAnalysis) return null;

    const analysis = rootState.analysis;
    if (!analysis) {
      const suggestions = getters.suggestions(tps, context);
      if (suggestions.length > 0) {
        return normalizeWDL(suggestions[0].wdl, suggestions[0].evaluation);
      }
      return null;
    }
    if (analysis.analysisSource === "openings") {
      const openingMoves =
        analysis.openingPositions?.[tps] ||
        (tps === state.position.tps ? analysis.currentOpeningMoves || [] : []);
      const topMove = openingMoves.find(
        (move) =>
          move &&
          Number(move.totalGames) > 0 &&
          normalizeWDL(move.wdl, move.evaluation) !== null
      );
      if (topMove) {
        return normalizeWDL(topMove.wdl, topMove.evaluation);
      }
      return null;
    }

    const normalizeSuggestion = (suggestion) => {
      if (!suggestion) {
        return null;
      }
      return normalizeWDL(suggestion.wdl, suggestion.evaluation);
    };

    const liveSuggestion = getLiveSuggestionInSavedMode(analysis, tps);
    const liveWdl = normalizeSuggestion(liveSuggestion);
    if (liveWdl !== null) {
      return liveWdl;
    }

    if (analysis.preferSavedResults) {
      const savedBotName = analysis.savedBotName;
      const allSuggestions = getters.suggestions(tps, context);
      const filtered =
        savedBotName === null
          ? allSuggestions.filter((s) => !s.botName)
          : allSuggestions.filter((s) => s.botName === savedBotName);
      return normalizeSuggestion(filtered[0] || null);
    }

    const botID = analysis.botID;
    if (analysis.botPositions && botID) {
      const botPositions = analysis.botPositions[botID];
      if (botPositions && botPositions[tps]?.[0]) {
        return normalizeSuggestion(botPositions[tps][0]);
      }
    }
    return null;
  };

// Where the board is against the position the players of a live PlayTak game
// have reached: "at" it (the last move played, done, or the start before any),
// "ahead" on the main line among the spectator's own moves past it, "behind"
// it on the main line, or "elsewhere" in a branch. Null for a game that isn't
// live.
// Reads the synced count from state, so it follows live moves as they arrive.
export const liveFrontierPlace = (state) => {
  if (!hasProtectedMainlineInState(state) || !state.position || !state.ptn) {
    return null;
  }
  const mainline = getMainlinePlies(state.ptn.allPlies);
  const configured = parseInt(state.config.playtakSyncedMainline, 10);
  const synced = Number.isFinite(configured)
    ? Math.min(Math.max(0, configured), mainline.length)
    : mainline.length;
  const { ply, plyIsDone } = state.position;
  return getLiveFrontierPlace(mainline, synced, ply && ply.id, plyIsDone);
};

export const isAtLiveFrontier = (state, getters) =>
  getters.liveFrontierPlace === "at";

export const isAheadOfLiveFrontier = (state, getters) =>
  getters.liveFrontierPlace === "ahead";

// Whether the game carries any per-ply clock notes (stored while spectating a
// PlayTak game). Used to decide whether to show the clock during review.
export const hasClockNotes = (state) => {
  const notes = state.comments && state.comments.notes;
  if (!notes) {
    return false;
  }
  for (const id in notes) {
    const plyNotes = notes[id];
    if (
      plyNotes &&
      plyNotes.some((n) => n && (n.clock1 != null || n.clock2 != null))
    ) {
      return true;
    }
  }
  return false;
};

// Remaining clock (ms) for each player at the current board position, derived
// from per-ply clock notes. Returns the most recent clock value at or before
// the current ply for each player, falling back to the time-control initial
// (parsed from the Clock tag) until a player has a recorded clock.
export const reviewClock = (state, getters) => {
  if (!getters.hasClockNotes) {
    return null;
  }
  const game = Vue.prototype.$game;
  const notes = state.comments && state.comments.notes;
  const position = state.position;
  if (!game || !notes || !position) {
    return null;
  }

  // A clock note on ply N reflects the time after ply N is played, so include
  // the current ply only when it is done.
  const effectiveIndex = position.plyIsDone
    ? position.plyIndex
    : position.plyIndex - 1;

  let time1 = null;
  let time2 = null;
  let best1 = -1;
  let best2 = -1;
  if (effectiveIndex >= 0) {
    for (const ply of game.plies) {
      if (!ply || ply.branch !== "" || ply.index > effectiveIndex) {
        continue;
      }
      const plyNotes = notes[ply.id];
      if (!plyNotes) {
        continue;
      }
      for (const note of plyNotes) {
        if (note.clock1 != null && ply.index > best1) {
          time1 = note.clock1;
          best1 = ply.index;
        }
        if (note.clock2 != null && ply.index > best2) {
          time2 = note.clock2;
          best2 = ply.index;
        }
      }
    }
  }

  // Until a player has a recorded clock, show the time-control initial.
  const initial = parseClockTagInitialMs(
    typeof game.tag === "function" ? game.tag("clock") : null
  );
  if (time1 === null) {
    time1 = initial;
  }
  if (time2 === null) {
    time2 = initial;
  }
  return { time1, time2 };
};

// Parse the leading "M:SS" (or "H:MM:SS") of a PTN Clock tag into milliseconds.
function parseClockTagInitialMs(clock) {
  if (!clock || typeof clock !== "string") {
    return null;
  }
  const match = clock.trim().match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?/);
  if (!match) {
    return null;
  }
  const a = parseInt(match[1], 10);
  const b = parseInt(match[2], 10);
  const c = match[3] != null ? parseInt(match[3], 10) : null;
  const seconds = c != null ? (a * 60 + b) * 60 + c : a * 60 + b;
  return seconds * 1000;
}
