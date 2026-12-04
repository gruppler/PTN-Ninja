// Which suggested moves the board shows, and how strongly: the rules the 2D
// board's analysis overlay (AnalysisOverlay.vue) and the 3D board's
// (scene3d/suggestionShapes.js) share. Plain: no Vue. `state` is the store's
// root state and `getters` its root getters, so that whoever calls this from
// a computed property tracks what it reads.
import { parseAnalyzedSuggestions } from "../utilities";
import { bots } from "../bots";

// Whether `candidate` is the better result for the same move: the one
// searched further, or else the one with the stronger evaluation
function isSuperior(candidate, existing) {
  const cNodes = candidate.nodes != null ? candidate.nodes : null;
  const eNodes = existing.nodes != null ? existing.nodes : null;
  const cDepth = candidate.depth != null ? candidate.depth : null;
  const eDepth = existing.depth != null ? existing.depth : null;

  // If we can compare by nodes or depth, use that
  if (cNodes !== null && eNodes !== null && cNodes !== eNodes) {
    return cNodes > eNodes;
  }
  if (cDepth !== null && eDepth !== null && cDepth !== eDepth) {
    return cDepth > eDepth;
  }

  // Fall back to higher absolute eval
  const cEval =
    candidate.evaluation != null ? Math.abs(candidate.evaluation) : null;
  const eEval =
    existing.evaluation != null ? Math.abs(existing.evaluation) : null;
  if (cEval !== null && eEval !== null) {
    return cEval > eEval;
  }
  return false;
}

// The kind of piece a ply places
export function kindOf(ply) {
  if (ply.specialPiece === "C") return "cap";
  if (ply.specialPiece === "S") return "wall";
  return "flat";
}

// Where the suggestions come from: the embed's host, or the analysis
// panel's tab
function sourceOf(state) {
  if (state.ui.embed) return "embed";
  return (state.analysis || {}).analysisSource || "openings";
}

// The suggestions for the position shown, as their source gives them
function rawMoves({ state, getters }) {
  const tps = state.game.position.tps;
  const turn = state.game.position.turn;
  if (!state.ui.showAnalysisBoard) return [];

  // In embed mode the `analysis` Vuex module isn't registered; fall back to
  // positions pushed by the host via SET_ANALYSIS (or inline PTN eval).
  if (!state.analysis) {
    const ap = state.game.analyzedPositions[tps];
    if (ap && ap.suggestions && ap.suggestions.length) {
      const color = state.game.position.color;
      return parseAnalyzedSuggestions(ap.suggestions, turn, color, tps);
    }
    return getters["game/suggestions"](tps) || [];
  }

  const analysis = state.analysis;
  switch (sourceOf(state)) {
    case "openings":
      return analysis.currentOpeningMoves || [];
    case "engines": {
      const botID = analysis.botID;
      if (!botID) return [];
      const positions = analysis.botPositions?.[botID];
      return positions ? positions[tps] || [] : [];
    }
    case "saved": {
      const allSuggestions = getters["game/suggestions"](tps);
      const savedBotName = analysis.savedBotName;
      const activeBots = analysis.activeBots || [];
      let resolvedBotID = analysis.botID;
      if (savedBotName) {
        for (const id of activeBots) {
          const bot = bots[id];
          if (bot && bot.label === savedBotName) {
            resolvedBotID = id;
            break;
          }
        }
      }

      const livePositions = resolvedBotID
        ? analysis.botPositions?.[resolvedBotID]
        : null;
      const liveSuggestions = livePositions ? livePositions[tps] || [] : [];

      const botState = resolvedBotID
        ? analysis.botStates?.[resolvedBotID]
        : null;
      const showLiveSuggestions = !!(
        botState &&
        botState.isRunning &&
        botState.tps === tps
      );

      if (showLiveSuggestions) {
        return liveSuggestions;
      }

      if (!allSuggestions || allSuggestions.length === 0) {
        return liveSuggestions;
      }

      const savedSuggestions =
        savedBotName === null
          ? allSuggestions.filter((s) => !s.botName)
          : allSuggestions.filter((s) => s.botName === savedBotName);

      return savedSuggestions.length > 0 ? savedSuggestions : liveSuggestions;
    }
    default:
      return [];
  }
}

// Each move's evaluation as the player to move sees it, 0 to 200
function subjectiveEvals(moves, source, turn) {
  const isOpenings = source === "openings";
  return moves.map((m) => {
    if (isOpenings) {
      if (!m.totalGames || m.totalGames === 0) return 100;
      const wins = turn === 1 ? m.wins1 : m.wins2;
      const draws = m.draws || 0;
      return ((wins + draws * 0.5) / m.totalGames) * 200;
    }
    if (m.evaluation === null || m.evaluation === undefined) return null;
    return turn === 1 ? 100 + m.evaluation : 100 - m.evaluation;
  });
}

// Each move's opacity
function strengthsOf(moves, source, turn) {
  const DEFAULT_OPACITY = 1.0;
  const MIN_OPACITY = 0.2;

  if (moves.length === 0) return [];
  if (moves.length === 1) return [DEFAULT_OPACITY];

  // For openings, opacity is based on commonality (totalGames) of each
  // move relative to the previous one, with a bounded step-down.
  if (source === "openings") {
    const MAX_OPACITY_DIFF = 0.15;
    const opacities = [];
    let prevOpacity = DEFAULT_OPACITY;
    let prevCommonality = null;
    for (let i = 0; i < moves.length; i++) {
      const commonality = Number(moves[i].totalGames) || 0;
      if (i === 0) {
        opacities.push(DEFAULT_OPACITY);
        prevCommonality = commonality;
        continue;
      }
      let opacity;
      if (!prevCommonality) {
        opacity = MIN_OPACITY;
      } else {
        const rel = commonality / prevCommonality;
        opacity = Math.max(prevOpacity * rel, prevOpacity - MAX_OPACITY_DIFF);
      }
      opacity = Math.min(DEFAULT_OPACITY, Math.max(MIN_OPACITY, opacity));
      opacities.push(opacity);
      prevOpacity = opacity;
      prevCommonality = commonality;
    }
    return opacities;
  }

  // For engines, opacity is an exponential of the subjective eval
  // relative to the best move: 0.2 + 0.8 * e^(K * (x - B) / B).
  // Each move depends only on itself and the best move, so adding
  // or removing the weakest move does not shift other moves.
  const K = 4;
  const subjEvals = subjectiveEvals(moves, source, turn);
  const B = subjEvals[0];
  if (B === null || B === 0) {
    return moves.map(() => DEFAULT_OPACITY);
  }
  return subjEvals.map((x, i) => {
    if (i === 0) return DEFAULT_OPACITY;
    if (x === null) return MIN_OPACITY;
    const opacity = MIN_OPACITY + 0.8 * Math.exp((K * (x - B)) / B);
    return Math.min(DEFAULT_OPACITY, Math.max(MIN_OPACITY, opacity));
  });
}

// Each move's size, or null where it follows from its opacity
// (strengthScale)
function scalesOf(moves, source, turn) {
  const MIN_SCALE = 0.5;
  const MAX_SCALE = 1.0;
  const K = 5;

  if (moves.length === 0) return [];
  if (moves.length === 1) return [MAX_SCALE];

  // For openings, size derives from opacity via strengthScale.
  // Returning null lets the element renderers fall back to that.
  if (source === "openings") {
    return moves.map(() => null);
  }

  // For engines, scale uses the same exponential shape as opacity but
  // with its own K and floor: MIN_SCALE + (1 - MIN_SCALE) * e^(K*(x-B)/B).
  const subjEvals = subjectiveEvals(moves, source, turn);
  const B = subjEvals[0];
  if (B === null || B === 0) {
    return moves.map(() => MAX_SCALE);
  }
  return subjEvals.map((x, i) => {
    if (i === 0) return MAX_SCALE;
    if (x === null) return MIN_SCALE;
    const scale =
      MIN_SCALE + (MAX_SCALE - MIN_SCALE) * Math.exp((K * (x - B)) / B);
    return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
  });
}

// The size that goes with an opacity, where a move has no size of its own
export function strengthScale(strength) {
  const minOpacity = 0.2;
  const maxOpacity = 1.0;
  const minScale = 0.55;
  const maxScale = 1.0;
  const clamped = Math.min(maxOpacity, Math.max(minOpacity, strength));
  const t = (clamped - minOpacity) / (maxOpacity - minOpacity);
  const eased = t * t;
  return minScale + (maxScale - minScale) * eased;
}

// A move's size: its own, or the one that goes with its opacity
export const sizeOf = (move) =>
  move.scale === null || move.scale === undefined
    ? strengthScale(move.strength)
    : move.scale;

// The suggested moves the board shows for the position shown, best first:
// [{ ply, strength (its opacity), scale (its size, or null: see sizeOf),
// isPlacement, isMovement, kind ("flat", "wall" or "cap": what a placement
// places), color }]. None with Visualize Suggestions off.
export function suggestedMoves({ state, getters }) {
  const validMoves = rawMoves({ state, getters }).filter((m) => m && m.ply);
  if (validMoves.length === 0) return [];
  const source = sourceOf(state);
  const turn = state.game.position.turn;

  // Deduplicate by ply text, keeping the superior result
  const seen = {};
  const deduped = [];
  for (const m of validMoves) {
    const key = m.ply.text;
    if (key in seen) {
      const existing = deduped[seen[key]];
      if (isSuperior(m, existing)) {
        deduped[seen[key]] = m;
      }
    } else {
      seen[key] = deduped.length;
      deduped.push(m);
    }
  }

  const strengths = strengthsOf(deduped, source, turn);
  const scales = scalesOf(deduped, source, turn);

  return deduped.map((m, i) => ({
    ply: m.ply,
    strength: strengths[i],
    scale: scales[i],
    isPlacement: !m.ply.movement,
    isMovement: !!m.ply.movement,
    kind: kindOf(m.ply),
    color: m.ply.color,
  }));
}

// Whether the suggestions are hidden for now: while pieces are in the hand
// (a selection lifted off its stack, or a stack being moved)
export const suggestionsHidden = (state) =>
  state.game.selected.pieces.length > 0;

// For a stack move, the player whose piece ends up on top of what is
// dropped on each square after the first, in order. The pieces carried are
// the source's top `ply.pieceCount`, dealt out from the bottom by
// `ply.distribution`. `board` is the store's state.game.board. None for a
// placement, or where the source holds fewer pieces than the move carries.
export function dropColors(ply, board) {
  if (!ply.movement || !ply.squares || ply.squares.length < 2) {
    return [];
  }
  const source = board.squares[ply.squares[0]];
  const count = parseInt(ply.pieceCount, 10) || 1;
  if (!source || !source.pieces || source.pieces.length < count) {
    return [];
  }
  const carried = source.pieces.slice(-count).map((id) => {
    const piece = typeof id === "string" ? board.pieces[id] : id;
    return piece ? piece.color : ply.color;
  });
  const drops = String(ply.distribution || count)
    .split("")
    .map((n) => parseInt(n, 10));
  const colors = [];
  let dropped = 0;
  for (const drop of drops) {
    dropped += drop;
    if (!(drop > 0) || dropped > count) {
      return [];
    }
    colors.push(carried[dropped - 1]);
  }
  return colors;
}

// TRIAL (Boris): a suggested placement outlined in the theme's primary
// colour, as the last move's piece is; how wide, in squares. 0 for none.
export const PLACEMENT_OUTLINE = 0.015;

// How far a hovered suggestion's fellows fade, on every board: this much of
// their strength
export const DIMMED = 0.2;

// Which lane each stack move's arrow takes, so that arrows along the same
// squares lie side by side: a Map from each of `movements` to { index (its
// lane), groupSize (how many share its busiest step) }. Arrows share a lane
// group when they run along the same axis over any step between the same two
// squares.
export function arrowLanes(movements) {
  const result = new Map();
  const edgesOf = (ply) => {
    const squares = ply.squares || [];
    const edges = new Set();
    for (let i = 0; i < squares.length - 1; i++) {
      const a = squares[i];
      const b = squares[i + 1];
      edges.add(a < b ? a + "-" + b : b + "-" + a);
    }
    return edges;
  };
  const byAxis = {};
  movements.forEach((m) => {
    const dir = m.ply.direction || "";
    const axis = dir === ">" || dir === "<" ? "h" : "v";
    if (!byAxis[axis]) byAxis[axis] = [];
    byAxis[axis].push(m);
  });
  for (const axis in byAxis) {
    const axisArrows = byAxis[axis];
    const edgeSets = axisArrows.map((m) => edgesOf(m.ply));
    const edgeToArrows = {};
    axisArrows.forEach((_, i) => {
      for (const e of edgeSets[i]) {
        if (!edgeToArrows[e]) edgeToArrows[e] = [];
        edgeToArrows[e].push(i);
      }
    });
    // Greedy lane assignment
    const lane = new Array(axisArrows.length).fill(-1);
    for (let i = 0; i < axisArrows.length; i++) {
      const usedLanes = new Set();
      for (const e of edgeSets[i]) {
        for (const j of edgeToArrows[e]) {
          if (j !== i && lane[j] >= 0) usedLanes.add(lane[j]);
        }
      }
      let l = 0;
      while (usedLanes.has(l)) l++;
      lane[i] = l;
    }
    for (let i = 0; i < axisArrows.length; i++) {
      let maxOnEdge = 1;
      for (const e of edgeSets[i]) {
        maxOnEdge = Math.max(maxOnEdge, edgeToArrows[e].length);
      }
      result.set(axisArrows[i], { index: lane[i], groupSize: maxOnEdge });
    }
  }
  return result;
}

// How far apart two lanes lie, in squares, and how far to the side of its
// squares' middles an arrow in lane `index` of `groupSize` lies
export const LANE_SPACING = 0.22;
export const laneOffset = ({ index, groupSize }) =>
  groupSize > 1 ? (-(groupSize - 1) / 2 + index) * LANE_SPACING : 0;
