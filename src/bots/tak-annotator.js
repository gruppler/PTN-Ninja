/**
 * Lightweight wrapper around the tak-checker Web Worker.
 *
 * Every size goes through this worker's `is_tak`, never the Tinuë Solver.
 * The solver answers the same question, but it is one worker thread serving
 * the engine drawer as well, and a deep search there holds it for the whole
 * search — its wasm loop is fully synchronous, so a queued 1-ply query
 * cannot be serviced until the search ends. Annotation is on the critical
 * path of every insert, including live PlayTak moves, so it gets a thread
 * that nothing else can occupy.
 *
 * The checker is the solver's road-in-one scan built to stand alone: a few
 * tens of kilobytes with no tables, for boards of 3 to 8. Its source is the
 * `tak-checker` crate in the syntaks fork the solver is built from.
 */

import store from "../store";
import Ply, { pliesEqual } from "../Game/PTN/Ply";
import { lineWinKind } from "./winKind";

const workerUrl = new URL(
  "/tak-checker/tak-checker.worker.js",
  import.meta.url
);

// The board sizes the checker covers: all of them
export const TAK_SIZES = Object.freeze([3, 4, 5, 6, 7, 8]);

// Each player's starting flats and capstones, for a game that sets its own
export function pieceCounts() {
  const config = store.state.game && store.state.game.config;
  const counts = config && config.pieceCounts;
  if (!counts || !counts[1] || !counts[2]) return undefined;
  return [counts[1].flat, counts[1].cap, counts[2].flat, counts[2].cap];
}

let worker = null;
let isReady = false;
const queue = [];

// An embed (the app in an iframe) never loads a wasm build, as with the
// engines' own workers
const embedded = window !== window.parent;

function ensureWorker() {
  if (worker) return;
  if (embedded)
    throw new Error("The tak annotator isn't available in an embed");

  worker = new Worker(workerUrl);

  worker.onerror = (error) => {
    console.error("Tak annotator worker error:", error);
    worker = null;
    isReady = false;
    // Reject all pending work
    for (const { reject } of queue.splice(0)) {
      reject(error);
    }
  };

  worker.onmessage = ({ data }) => {
    if (data.ready) {
      isReady = true;
      return;
    }
    const next = queue.shift();
    if (!next) return;
    if (data.error) {
      next.reject(new Error(data.error));
    } else {
      next.resolve(data);
    }
    dispatchNext();
  };
}

function dispatchNext() {
  if (queue.length && queue[0].dispatched) return;
  if (!queue.length) return;
  const item = queue[0];
  item.dispatched = true;
  worker.postMessage(item.request);
}

// Whether marking moves would be help the viewer isn't allowed: an automatic
// mark says what analysis would (game/hidesAnalysis)
const isHidden = () => Boolean(store.getters["game/hidesAnalysis"]);

/**
 * Query whether a single position is in tak (immediate road-win threat).
 *
 * @param {string} tps - TPS string of the position *after* the move being annotated
 * @param {number} size - Board size (3 to 8)
 * @returns {Promise<{ tak: boolean }>}
 */
export function checkPosition(tps, size) {
  if (isHidden()) {
    return Promise.reject(new Error("This game doesn't allow analysis yet"));
  }
  ensureWorker();
  return new Promise((resolve, reject) => {
    queue.push({
      request: { tps, size, counts: pieceCounts() },
      resolve,
      reject,
    });
    if (queue.length === 1) dispatchNext();
  });
}

/**
 * Spawn the worker so its wasm is loaded before the first check needs it.
 *
 * Worth doing whenever auto-annotation is on: the first check otherwise
 * pays the whole init, and with a deadline on the pre-check that means the
 * first ply of a session can go unmarked. Idempotent.
 */
export function preload() {
  if (!embedded) ensureWorker();
}

// A pre-check sits on the critical path of an insert: the ply cannot be
// committed until it answers, and for a live PlayTak move that means the
// whole follow queue waits behind it (flushPlaytakFollowQueue awaits each
// APPEND_PLY while holding its `flushing` mutex, and nothing else re-drives
// the queue). Waiting is fine — it is what keeps the mark in the same
// history entry as the insert — but only for a check that is going to
// answer.
//
// Owning the worker outright is what makes that true in the normal case;
// this is the failsafe for the rest: a worker that died, or one whose wasm
// is still initializing. It sits far above a real check (~344 µs) and well
// below the point where a spectator would read the board as stuck. The ply
// is inserted unmarked when it lapses.
const PRE_CHECK_TIMEOUT_MS = 500;

function withPreCheckDeadline(promise) {
  return Promise.race([
    promise,
    new Promise((resolve) =>
      setTimeout(() => resolve(null), PRE_CHECK_TIMEOUT_MS)
    ),
  ]);
}

let annotationCancelToken = null;

// Query `plies` one at a time and commit the verdict for exactly those.
//
// `cancelToken` is optional: a whole-game sweep passes one so a newer sweep
// can supersede it, while a targeted run has nothing worth superseding and
// nothing to supersede. The two can safely overlap because the commit only
// touches the plies it names — see SET_TAK_ANNOTATIONS.
async function annotateTakMarks(game, plies, cancelToken, onProgress) {
  const size = game.config && game.config.size;
  const total = plies.length;
  let done = 0;
  const plyIDs = new Set();
  const takPlyIDs = new Set();

  for (const ply of plies) {
    if (cancelToken && cancelToken.cancelled) break;

    let result;
    try {
      result = await checkPosition(ply.tpsAfter, size);
    } catch (e) {
      done++;
      onProgress?.({ done, total });
      continue;
    }

    if (cancelToken && cancelToken.cancelled) break;

    plyIDs.add(ply.id);
    if (result.tak) {
      takPlyIDs.add(ply.id);
    }

    done++;
    onProgress?.({ done, total });
  }

  if (cancelToken && cancelToken.cancelled) {
    return;
  }

  store.commit("game/SET_TAK_ANNOTATIONS", { plyIDs, takPlyIDs });
}

/**
 * Mark all plies in `game` with tak (') where applicable.
 * Replaces any existing tak mark; preserves !, ?, and tinue (") marks.
 *
 * @param {object} game - the Game instance (Vue.prototype.$game / this.$game in components)
 * @param {function} [onProgress] - Called with { done, total } after each position
 * @returns {Promise<void>} Resolves when done or cancelled
 */
export async function annotateGame(game, onProgress) {
  if (annotationCancelToken) {
    annotationCancelToken.cancelled = true;
  }
  const cancelToken = { cancelled: false };
  annotationCancelToken = cancelToken;

  ensureWorker();

  const plies = game.plies.filter((ply) => ply && ply.tpsAfter);
  await annotateTakMarks(game, plies, cancelToken, onProgress);

  if (cancelToken === annotationCancelToken) {
    annotationCancelToken = null;
  }
}

/**
 * Mark just `plies` — the ones a caller has newly added — and leave every
 * other ply's mark alone.
 *
 * Appending a few live moves does not warrant re-querying the solver once
 * per ply already in the game, which is what annotateGame costs. It sweeps
 * everything because it has to establish the full picture the mark set
 * describes; a caller that knows exactly which plies are new does not.
 *
 * Deliberately outside the cancel token. A whole-game sweep and a targeted
 * run examine disjoint plies here (the sweep predates the appended ones),
 * so neither should cancel the other — cancelling the sweep would leave
 * the game's existing plies unmarked.
 *
 * @param {object} game
 * @param {Array<object>} plies - Ply instances to check
 * @returns {Promise<void>}
 */
export async function annotatePlies(game, plies) {
  if (!game || !plies || !plies.length) return;
  const size = game.config && game.config.size;
  if (!TAK_SIZES.includes(size)) return;

  ensureWorker();

  const checkable = plies.filter((ply) => ply && ply.tpsAfter);
  if (!checkable.length) return;

  await annotateTakMarks(game, checkable, null);
}

/** Cancel any in-progress annotation. */
export function cancelAnnotation() {
  if (annotationCancelToken) {
    annotationCancelToken.cancelled = true;
    annotationCancelToken = null;
  }
}

/**
 * Simulate a sequence of plies from the current board state, capturing
 * the resulting TPS after each one. All simulations are undone before
 * this function returns, so the board is left unchanged.
 *
 * Exported so that `game/SIMULATE_TPS_AFTER` can run it inside a Vuex
 * mutation — board._doMoveset can incidentally call dirtyPly /
 * updatePTNOutput (e.g. wallSmash auto-correction), which would trip
 * strict mode if invoked from an async context outside a commit.
 *
 * Returns `null` if the board isn't available, or an array of objects
 * `{ plyText, tpsBefore, tpsAfter, roads? }` — one entry per successfully-simulated ply.
 * Simulation stops on the first ply that fails to parse/apply, and
 * earlier entries remain in the array.
 */
export function simulateTpsAfterSequence(game, plies, options = {}) {
  if (!game || !game.board) return null;
  const board = game.board;

  let player = board.turn;
  // The number a TPS carries, which is not board.number once a ply has
  // been played
  let number = Number(board.getTPS().split(" ")[2]) || board.number;
  // Opening swap applies only during move 1 of a standard game. Use
  // isFirstMove (which also considers piece counts for TPS-start games)
  // to decide if we're entering simulation mid-opening.
  let inOpeningSwap = board.isFirstMove && game.openingSwap;

  const appliedSteps = []; // for cleanup in reverse
  const captured = [];

  try {
    for (let i = 0; i < plies.length; i++) {
      const raw = plies[i];
      const plyText =
        typeof raw === "string"
          ? raw
          : raw && typeof raw.text === "string"
          ? raw.text
          : null;
      if (!plyText) break;

      const color = inOpeningSwap ? (player === 1 ? 2 : 1) : player;

      let parsed;
      try {
        parsed = Ply.parse(plyText, {
          id: game.plies.length + i,
          player,
          color,
        });
      } catch (e) {
        break;
      }
      if (!parsed || !parsed.isValid()) break;

      let moveset;
      try {
        moveset = parsed.toMoveset();
      } catch (e) {
        break;
      }
      if (!moveset || !moveset.length || moveset[0].errors) break;

      let tpsBefore;
      try {
        tpsBefore = board.getTPS(player, number);
        board._doMoveset(moveset, parsed.color, parsed);
      } catch (e) {
        break;
      }
      appliedSteps.push({ color: parsed.color, parsed });

      const nextPlayer = player === 1 ? 2 : 1;
      const nextNumber = player === 2 ? number + 1 : number;
      let tpsAfter;
      try {
        tpsAfter = board.getTPS(nextPlayer, nextNumber);
      } catch (e) {
        break;
      }
      const entry = { plyText, tpsBefore, tpsAfter };
      if (options.trackRoads) {
        // Which colors have a road, for telling a road win from a flat win
        board.updateSquareConnections();
        const roads = board.findRoads();
        entry.roads = { 1: !!roads[1].length, 2: !!roads[2].length };
      }
      captured.push(entry);

      // Opening ends as soon as we leave move 1.
      if (nextNumber > 1) inOpeningSwap = false;

      player = nextPlayer;
      number = nextNumber;
    }
  } finally {
    for (let i = appliedSteps.length - 1; i >= 0; i--) {
      const step = appliedSteps[i];
      try {
        // Rebuild the moveset: the trial do may have marked the ply as a
        // smash, and only a moveset made after that restores the wall
        board._undoMoveset(step.parsed.toMoveset(), step.color, step.parsed);
      } catch (e) {
        console.error("Failed to undo simulated moveset", e);
      }
    }
    if (options.trackRoads) {
      // Put back the connections the roads were found with
      board.updateSquareConnections();
    }
  }

  return captured;
}

// Run the simulation through a Vuex mutation so writes board._doMoveset
// makes (wallSmash auto-correction → dirtyPly / updatePTNOutput) land
// inside a _withCommit context.
function simulateInMutation(plies, options = {}) {
  const payload = { plies, trackRoads: !!options.trackRoads };
  store.commit("game/SIMULATE_TPS_AFTER", payload);
  return payload.captured;
}

/**
 * Pre-check a sequence of plies for tak by simulating them forward from
 * the current board state. Used for bulk insert so marks can be baked
 * into the insertion's single history entry.
 *
 * Returns an array of booleans the same length as `plies`. Entries that
 * failed to simulate, already had eval marks, or came back as non-tak
 * are `false`.
 *
 * @param {object} game
 * @param {Array<string|Ply>} plies
 * @returns {Promise<boolean[]>}
 */
export async function checkPliesForTak(game, plies) {
  const result = new Array(plies.length).fill(false);
  if (!game || !plies.length) return result;
  const size = game.config && game.config.size;
  if (!TAK_SIZES.includes(size)) return result;

  const captured = simulateInMutation(plies);
  if (!captured || !captured.length) return result;

  // Fire all checks in parallel; the worker queue serializes dispatch.
  // The engine lines are played on the board now, while it is still where
  // the sequence started
  const tinues = captured.map(({ plyText, tpsBefore }, i) => {
    if (/['"]/.test(plyText)) return false;
    return isEngineRoadWin(tpsBefore, plyText, (line) => {
      const played = simulateInMutation(
        captured
          .slice(0, i)
          .map((entry) => entry.plyText)
          .concat(line),
        { trackRoads: true }
      );
      return played && played.length === i + line.length
        ? played.slice(i)
        : null;
    });
  });
  const checks = captured.map(({ plyText, tpsAfter }, i) => {
    if (/['"]/.test(plyText)) return Promise.resolve(false);
    return checkPosition(tpsAfter, size)
      .then((r) => autoMark(tinues[i], r && r.tak))
      .catch(() => autoMark(tinues[i], false));
  });

  const flags = await withPreCheckDeadline(Promise.all(checks));
  if (!flags) return result;
  for (let i = 0; i < flags.length; i++) {
    result[i] = flags[i];
  }
  return result;
}

// The line an engine has that plays `plyText` out of the position `tpsBefore`
// and proves it a win, as ply texts starting with `plyText`, or null. A win
// is a solved score: a mate or solved score from an engine, which is a W, or
// the R it becomes once the line shows it's a road win, or a Tinuë Solver
// result, which is an R too. A win share of 100 is not one: engines report
// that for positions they only rate as won, and the mark claims a forced win.
// A win on flats (F) isn't what's marked either. Both the engines' live
// results and the ones saved in the game's notes count.
export function forcedWinLine(tpsBefore, plyText) {
  if (!tpsBefore || !plyText) return null;
  const player = Number(String(tpsBefore).split(" ")[1]);
  if (player !== 1 && player !== 2) return null;
  const provesWin = (suggestion) =>
    !!suggestion &&
    !!suggestion.ply &&
    pliesEqual(suggestion.ply, plyText) &&
    typeof suggestion.scoreText === "string" &&
    /^[WR]\d*$/.test(suggestion.scoreText);
  const lineOf = (suggestion) => [
    plyText,
    ...(suggestion.followingPlies || []).map((ply) =>
      typeof ply === "string" ? ply : ply.text
    ),
  ];

  const botPositions = store.state.analysis.botPositions || {};
  for (const positions of Object.values(botPositions)) {
    const suggestions = positions && positions[tpsBefore];
    const found = Array.isArray(suggestions) && suggestions.find(provesWin);
    if (found) return lineOf(found);
  }

  const getSuggestions = store.getters["game/suggestions"];
  const saved = getSuggestions ? getSuggestions(tpsBefore) : null;
  const found = Array.isArray(saved) && saved.find(provesWin);
  return found ? lineOf(found) : null;
}

// Whether an engine has `plyText` as a forced win by road, as opposed to a
// forced win on flats. That is what the line says: playing it out from the
// position before the move has to leave the mover with a road, so a line that
// stops short of one is not counted.
//
// `simulate(plies)` plays plies forward from the position before the move and
// returns their captured states with roads, or null. When the board already
// has the move on it, `currentRoads()` says which colors have a road there and
// the line is played from after the move.
function isEngineRoadWin(tpsBefore, plyText, simulate, currentRoads = null) {
  const line = forcedWinLine(tpsBefore, plyText);
  if (!line) return false;
  const [player, number] = String(tpsBefore).split(" ").slice(1).map(Number);
  // Colors are swapped in the opening, and no engine line is trusted there
  if (!(number >= 2)) return false;

  // A move that wins on the spot is the win itself, not a way into one
  if (line.length < 2) return false;
  // Nor is a road that only a flat win forces (a gaelet): an older result,
  // or another engine's, can have such a line down as a road
  const config = (store.state.game && store.state.game.config) || {};
  const kind = lineWinKind(tpsBefore, line, {
    komi: Number(config.komi) || 0,
    pieceCounts: pieceCounts(),
  });
  if (kind && kind !== "R") return false;
  // Nor is one that ends the game by any road, which leaves nothing to force
  if (currentRoads) {
    const roads = currentRoads();
    if (roads[1] || roads[2]) return false;
  }

  const toPlay = currentRoads ? line.slice(1) : line;
  const captured = simulate(toPlay);
  if (!captured || captured.length !== toPlay.length) return false;
  // A tinue ends in the mover's road, and only there: a road before the end
  // of the line, either player's, means the game was already over
  for (let i = 0; i < captured.length; i++) {
    const roads = captured[i].roads;
    if (!roads) return false;
    if (i < captured.length - 1 ? roads[1] || roads[2] : !roads[player]) {
      return false;
    }
  }
  return true;
}

// The mark a new ply earns: tinue when an engine has it as a forced road win,
// otherwise tak when it leaves the opponent in tak. None where analysis is
// hidden, not even the tinue that saved results would show
const autoMark = (isTinue, isTak) =>
  !isHidden() && (isTinue ? "tinue" : !!isTak);

/**
 * Pre-check whether applying `plyInput` at the current board state puts
 * the opponent in tak. Used to annotate a new move before the mutation
 * runs, so the tak mark can be included in the same history entry.
 *
 * Returns false if auto-annotation doesn't apply (ply already has tak or
 * tinue, unsupported board size, simulation fails).
 *
 * When `isAlreadyDone` is true, the ply's moveset has already been
 * applied to the board (interactive stack moves via ix.js do this during
 * the drag). In that case we must NOT re-simulate — doing so would
 * double-apply the moveset and corrupt the board. Instead, read the
 * post-move TPS directly from the live board.
 *
 * @param {object} game - Game instance
 * @param {string|Ply} plyInput - ply text or Ply instance
 * @param {{ isAlreadyDone?: boolean }} [options]
 * @returns {Promise<boolean|"tinue">} "tinue" when an engine has the move as
 *   a forced win, true for tak
 */
export async function checkPlyForTak(game, plyInput, options = {}) {
  if (!game || !plyInput) return false;
  const size = game.config && game.config.size;
  if (!TAK_SIZES.includes(size)) return false;

  let plyText;
  if (typeof plyInput === "string") {
    plyText = plyInput;
  } else if (plyInput && typeof plyInput.text === "string") {
    if (
      plyInput.evaluation &&
      (plyInput.evaluation.tak || plyInput.evaluation.tinue)
    ) {
      return false;
    }
    plyText = plyInput.text;
  } else {
    return false;
  }

  if (/['"]/.test(plyText)) return false;

  let tpsBefore = null;
  let tpsAfter;
  let isTinue = false;
  if (options.isAlreadyDone) {
    // Board is already at the post-move state; derive tpsAfter directly.
    // board.turn/number still reflect the acting player (interactive
    // stack moves don't flip turn/number until _insertPly commits).
    const board = game.board;
    if (!board) return false;
    const nextPlayer = board.turn === 1 ? 2 : 1;
    const nextNumber = board.turn === 2 ? board.number + 1 : board.number;
    try {
      tpsAfter = board.getTPS(nextPlayer, nextNumber);
    } catch (e) {
      return false;
    }
    // The board has already moved, so the position before is the one the
    // previous ply left
    const previous = board.ply;
    tpsBefore = previous && board.plyIsDone ? previous.tpsAfter : null;
    const roads = () => {
      board.updateSquareConnections();
      const found = board.findRoads();
      return { 1: !!found[1].length, 2: !!found[2].length };
    };
    isTinue = isEngineRoadWin(
      tpsBefore,
      plyText,
      (line) => simulateInMutation(line, { trackRoads: true }),
      roads
    );
  } else {
    const captured = simulateInMutation([plyText]);
    if (!captured || !captured.length) return false;
    tpsBefore = captured[0].tpsBefore;
    tpsAfter = captured[0].tpsAfter;
    isTinue = isEngineRoadWin(tpsBefore, plyText, (line) =>
      simulateInMutation(line, { trackRoads: true })
    );
  }

  try {
    const result = await withPreCheckDeadline(checkPosition(tpsAfter, size));
    return autoMark(isTinue, result && result.tak);
  } catch (e) {
    return autoMark(isTinue, false);
  }
}

/**
 * Pre-check whether `plyInput` puts the opponent in tak when appended at
 * the APPEND_PLY anchor — the playtak synced frontier when `liveSync` is
 * present, otherwise the end of the main branch. Independent of the
 * user's current board position, so the tak mark can be baked into the
 * same APPEND_PLY mutation that inserts the ply regardless of whether
 * the caller is local/embed or playtak live sync.
 *
 * @param {object} game
 * @param {string|Ply} plyInput
 * @param {{ playtakID?: string, syncedMainlineCount?: number } | null} [liveSync]
 * @returns {Promise<boolean>}
 */
export async function checkAppendPlyForTak(game, plyInput, liveSync = null) {
  if (!game || !plyInput) return false;
  const size = game.config && game.config.size;
  if (!TAK_SIZES.includes(size)) return false;

  let plyText;
  if (typeof plyInput === "string") {
    plyText = plyInput;
  } else if (plyInput && typeof plyInput.text === "string") {
    if (
      plyInput.evaluation &&
      (plyInput.evaluation.tak || plyInput.evaluation.tinue)
    ) {
      return false;
    }
    plyText = plyInput.text;
  } else {
    return false;
  }

  if (/['"]/.test(plyText)) return false;

  const payload = { plyText, liveSync };
  store.commit("game/SIMULATE_APPEND_TPS_AFTER", payload);
  const captured = payload.captured;
  if (!captured || !captured.length) return false;

  const isTinue = isEngineRoadWin(captured[0].tpsBefore, plyText, (line) => {
    const lined = { plyText: line, liveSync, trackRoads: true };
    store.commit("game/SIMULATE_APPEND_TPS_AFTER", lined);
    return lined.captured;
  });

  try {
    const result = await withPreCheckDeadline(
      checkPosition(captured[0].tpsAfter, size)
    );
    return autoMark(isTinue, result && result.tak);
  } catch (e) {
    return autoMark(isTinue, false);
  }
}

// Auto-annotation never runs on online games: their plies belong to the
// server, and marking a Tak mid-game would hint at threats.
export function isAutoAnnotateEnabled(ui, game) {
  return Boolean(
    ui && ui.autoAnnotateTak && !(game && game.config && game.config.isOnline)
  );
}

export { isReady };
