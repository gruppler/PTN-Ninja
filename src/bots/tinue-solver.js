import Vue from "vue";
import Bot from "./bot";
import store from "../store";
import Ply, { pliesEqual } from "../Game/PTN/Ply";
import {
  sweepPosition,
  streamSearchPosition,
  proveTinue,
  listWinners,
  scorePosition,
  analyzeDefenses,
  findTinueOrigin,
  getCached,
  preload as preloadSolver,
  cancelAll as cancelAllSolver,
  clearAllCaches,
  SCOPE_FULL,
  SCOPE_TAK_CHAIN,
} from "./tinue-annotator";

// A per-move verdict that could ONLY have come from a warm TT entry.
//
// Only Wins with plies > 1 qualify. TT-stored win plies are always >= 1, so
// verdicts derived from the TT in score_moves are always >= 2; a
// Win{plies:1} instead comes from the immediate-road check on the move's
// resulting position, and says nothing about whether a deeper forced road
// exists here — only "this move creates a road right now". The regular
// search finds those trivially, so they don't justify the fast path.
//
// Loss entries are excluded for the same reason as in buildScoredBundle:
// they mark an attacker suicide, not a winning move.
const isWarmWin = (s) => s.kind === "win" && (s.plies || 0) > 1;

// Mutations the user plays a move through: a click on the board, a drag, or
// a ply entered as text.
const PLAYED_MUTATIONS = new Set([
  "game/SELECT_SQUARE",
  "game/SELECT_PIECE",
  "game/SELECT_DROP_PIECES",
  "game/INSERT_PLY",
  "game/INSERT_PLY_INTERACTIVE",
]);
const countWarmWins = (arr) => arr.filter(isWarmWin).length;

// How many defenses of a lost position are listed
const DEFENSES_SHOWN = 3;

// score_moves never labels a whole position, which is why nothing here reads
// a defender's prospects out of it. Even a completed proof leaves most moves
// at the position after its winning move `unknown` — a scoped search only
// visits replies that answer the road threat, so the ones that lose to it on
// the spot are never stored, and a 5-ply proof of one 6x6 position labelled 4
// moves out of 187. Whatever it does label is then evicted by later searches.
// `analyzeDefenses` searches instead of reading, and answers both questions
// the TT cannot: whether the position is lost, and how each reply fails.

// The "Tinuë Solver" analysis engine. Built on the syntaks engine by Ciekce
// (https://github.com/Ciekce/syntaks) — see the Tinuë Solver entry in usage.md
// for full attribution.
export default class TinueSolverBot extends Bot {
  constructor(options = {}) {
    super({
      id: "tinue-solver",
      icon: "annotate_tinue",
      label: "analysis.engines.tinue-solver",
      description: "analysis.engines_description.tinue-solver",
      isInteractive: true,
      sizeHalfKomis: { 5: [0], 6: [0], 7: [0] },
      // It reports a verdict, not an evaluation, so there is nothing to
      // normalize and no evaluation marks to set thresholds for. That leaves
      // the Edit Engine dialog empty, so it isn't offered.
      // (runsInTab: it runs in a worker in this tab,
      // store/analysis/localEngine.js)
      meta: { hideNormalization: true, noEditDialog: true, runsInTab: true },
      settings: {
        limitTypes: ["depth", "nodes"],
        // Depth 11 proves ~97% of the 6x6 tinues in the labelled PlayTak
        // corpus (~92% across all sizes). Depth 3 reaches only 31%.
        depth: 11,
        // Per-position ceiling, sized to the 6x6 knee: 10k nodes resolves
        // 87% of 6x6 positions, 50k resolves 91.5%, and 500k adds 0.5
        // beyond that — the rest is a tail no budget clears. Its real job
        // is turning a runaway position into "aborted here, moving on"
        // rather than a sweep that stops dead on one ply.
        nodes: 50000,
        // When true, every tinue the engine proves at a ply's tpsBefore
        // is reflected as a `"` annotation on that ply. UI exposes this
        // toggle in the bot settings drawer.
        autoMarkTinue: true,
        // When true, a search that proves no tak-chain tinue goes on to search
        // every move. Off by default: non-tak tinues are rare, and the wider
        // search costs far more than the tak-chain one. See searchPosition.
        findNonTakTinue: false,
      },
      // Tinuë depth is always odd: an attacker-to-move position needs
      // an attacker→defender→...→attacker road sequence. Min 3 so we
      // skip the trivial 1-ply "just complete a road" case (auto-mark
      // ignores 1-ply anyway). Step 2 keeps the spinner on odd values.
      limitTypes: {
        depth: { min: 3, max: 99, step: 2 },
        nodes: { min: 1, max: 1e8, step: 1e3 },
      },
      // Must be declared here, not assigned later: Vue can't observe a
      // key added to state after construction. `tinueVerdict` holds the
      // outcome of a search that proved nothing, which produces no
      // suggestions and so would otherwise leave the drawer
      // indistinguishable from idle. `tinueOrigin` is the in-progress walk
      // (spinner + examined count); `tinueOrigins` is where finished walks
      // land, keyed by every position they answer for.
      state: { tinueVerdict: null, tinueOrigin: null, tinueOrigins: {} },
      ...options,
    });

    this.preload();
    this.watchPlayedMoves();
  }

  // Playing a new move out of a position this engine has already answered
  // analyzes the position it leads to, as though Analyze Position had been
  // clicked. Inside a solved tree that is instant, and from saved results it
  // is the search the saved results cannot answer.
  //
  // Only a move that adds a ply counts: replaying an existing one is
  // navigation, and a search that nobody asked for is not free.
  watchPlayedMoves() {
    let plyCount = 0;
    store.subscribe((mutation, state) => {
      const plies = state.game.ptn && state.game.ptn.allPlies;
      const count = plies ? plies.length : 0;
      const added = count === plyCount + 1;
      plyCount = count;
      if (added && PLAYED_MUTATIONS.has(mutation.type)) {
        Promise.resolve().then(() => this.onMovePlayed(plies[count - 1]));
      }
    });
  }

  async onMovePlayed(ply) {
    // The analysis module isn't registered in embeds
    if (
      !ply ||
      !store.state.analysis ||
      store.state.analysis.botID !== this.id ||
      !this.hasAnsweredBefore(ply)
    ) {
      return;
    }
    await this.markPlayedPly(ply);
    if (this.isAnalyzePositionAvailable) {
      this.analyzeCurrentPosition().catch(() => {});
    }
  }

  // The `"` on a ply says the position it was played from was a tinue and the
  // ply is one of its winning moves, so it comes from the position before the
  // move, not the one the move leads to. That position was answered before,
  // from the table or from saved results, but the move did not exist then.
  // Asking again is a cache hit inside a solved tree, and a bounded search
  // where only the saved results survive.
  async markPlayedPly(ply) {
    const size = this.game.config && this.game.config.size;
    if (!this.settings.autoMarkTinue || !size || this.isAnalysisHidden) return;
    try {
      const result = await sweepPosition(ply.tpsBefore, size, {
        maxPlies: Number(this.settings.depth) || 9,
        maxNodes: Number(this.settings.nodes) || 0,
        scope: SCOPE_TAK_CHAIN,
      });
      if (result && result.tinue) {
        this.maybeAnnotate(
          ply.tpsBefore,
          ply.id,
          result.winningFirstMoves ||
            (result.pv && result.pv.length ? [result.pv[0]] : []),
          result.plies
        );
      }
    } catch (error) {
      // A cancelled search leaves the move unmarked, which is no worse than
      // before it was played
    }
  }

  // Whether the position a ply was played from already has a result from
  // this engine: searched this session, or saved to the game's notes.
  hasAnsweredBefore(ply) {
    if (
      getCached(ply.tpsBefore, SCOPE_TAK_CHAIN) ||
      this.positions[ply.tpsBefore]
    ) {
      return true;
    }
    const game = Vue.prototype.$game;
    const instance = game && game.plies[ply.id];
    const parent = instance && instance.prevPly;
    const notes = parent && this.game.comments.notes[parent.id];
    return !!(notes && notes.some((note) => note.botName === this.savedName));
  }

  preload() {
    try {
      if (!preloadSolver()) return false;
      this.setState({ isReady: true });
      return true;
    } catch (error) {
      console.error("Failed to preload tinue-solver (wasm):", error);
      return false;
    }
  }

  reset() {
    this.setState({ isReady: false });
    super.reset();
    this.preload();
  }

  // Komi is irrelevant to tinue search (forced road completion ignores
  // flat counts). Skip the base-class clamp so games with unusual komi
  // don't get the "unsupported komi" warning on every analyze.
  getSupportedHalfKomi() {
    return this.halfKomi;
  }

  // Trace the current tinue back to the earliest position from which a
  // forced win already existed. Records the result without moving the
  // board; navigating there is the caller's choice.
  //
  // Works for wins that were *missed* in game, which is much of the point:
  // the walk solves each position, so a forced win the attacker overlooked
  // is found exactly like one they took.
  //
  // The result is one continuous win: from the origin onward the attacker
  // had a forced win at every turn and the defender was lost after every
  // move the attacker played, whether or not it was the quickest one. A win
  // thrown away and handed back later starts over at the later blunder.
  async findOrigin(plyID) {
    if (plyID == null || !this.game || this.isAnalysisHidden) {
      return null;
    }
    // The walk needs a Ply *instance*: it follows `parent` backward, which
    // the ply outputs in `position.ply` and `ptn.allPlies` do not carry.
    // Instances live on the Game object, reached the way the store getters
    // and mutations reach it — note that is not the same object as
    // `this.game`, which is the Vuex game state.
    const game = Vue.prototype.$game;
    const startPly = game && game.plies[plyID];
    if (!startPly || !startPly.tpsBefore) {
      return null;
    }
    const size = this.game.config && this.game.config.size;
    if (!size) {
      return null;
    }

    this.setState({ tinueOrigin: { searching: true, examined: 0 } });

    const options = {
      maxPlies: Number(this.settings.depth) || 9,
      maxNodes: Number(this.settings.nodes) || 0,
      // The origin is scope-relative, so it is traced under the same scope
      // the sweep marks with. A tak-chain walk answers "when did the tak-chain
      // win become forced".
      scope: SCOPE_TAK_CHAIN,
    };

    // The walk steps a full turn at a time from an attacker-to-move
    // position, and the solver searches from the side to move — so starting
    // it on the losing player's turn traces the loser's forced wins, finds
    // none, and reports this position as its own origin. The attacker of a
    // lost position moved one ply ago; that is where the chain is.
    const lost = await this.lostReport(
      startPly.tpsBefore,
      size,
      plyID,
      options
    );
    const anchor = lost ? startPly.prevPly : startPly;
    if (!anchor || !anchor.tpsBefore) {
      this.setState({ tinueOrigin: null });
      return null;
    }

    let result;
    try {
      result = await findTinueOrigin(anchor, size, options, ({ examined }) =>
        this.setState({ tinueOrigin: { searching: true, examined } })
      );
    } catch (error) {
      this.setState({ tinueOrigin: null });
      this.onError(error);
      return null;
    }

    if (!result) {
      this.setState({ tinueOrigin: null });
      return null;
    }

    // Recorded against every position the walk answers for — the span it
    // proved, plus the position the user ran it from (which may be the
    // defender-to-move position the anchor stepped back off of; the anchor
    // probe is what establishes that it belongs to the same forced win).
    // Not against the origin: the drawer shows the trace under the same
    // condition it shows that position's results, and navigating there is
    // the list item's job — running the search should not move the board
    // out from under the user.
    //
    // `status` applies to the whole span for the same reason the origin
    // does: an `unknown` boundary means "no later than this" for every
    // position on the chain, never a bare origin for the early ones.
    //
    // `plyTps` travels with it so the drawer can confirm the recorded plyID
    // still means what it meant — ply ids are per-game, and this map
    // outlives a game switch.
    const entry = {
      status: result.status,
      examined: result.examined,
      scope: result.scope,
      plyID: result.originPly.id,
      plyIsDone: result.originPlyIsDone,
      plyTps: result.originPly.tpsBefore,
    };
    const tinueOrigins = { ...this.state.tinueOrigins };
    for (const tps of [startPly.tpsBefore, ...result.span]) {
      tinueOrigins[tps] = entry;
    }
    this.setState({ tinueOrigins, tinueOrigin: null });

    return result;
  }

  // Everything derived from the solver's proofs, dropped together: the JS
  // result cache, the worker's TT, and the origin spans traced out of them.
  // An origin outliving the proof it came from is the same staleness the
  // scope-keyed cache exists to prevent.
  async clearCaches() {
    this.setState({ tinueOrigins: {}, tinueOrigin: null, tinueVerdict: null });
    await clearAllCaches();
  }

  // Whether this is interactive mode's own search: the one that keeps
  // working on the position until the user navigates away, and so has no
  // budget to keep to.
  isInteractiveSearch() {
    return (
      this.state.isInteractiveEnabled &&
      !this.state.isAnalyzingGame &&
      !this.state.isAnalyzingBranch
    );
  }

  // The wasm solve is synchronous in the worker — we don't get mid-search
  // progress, so reporting nps: 0 while running is misleading. Null it out
  // at search start; storeResults still computes the real nps from time +
  // nodes once the search completes.
  onSearchStart(state = {}) {
    super.onSearchStart({ ...state, nps: null, tinueVerdict: null });
  }

  // When marking a ply with `"`, Definition 3 of the formal Tinuë spec
  // requires the position BEFORE the ply to be in odd-ply Tinuë and the
  // played move to match a Tinuë sequence. The engine reports ALL root
  // attacker moves that win at the same depth via `winningFirstMoves`;
  // we mark any played ply that matches any of those winners.
  maybeAnnotate(tps, _plyID, winningFirstMoves, plies) {
    if (!this.settings.autoMarkTinue || this.isAnalysisHidden) return;
    if (!Array.isArray(winningFirstMoves) || winningFirstMoves.length === 0)
      return;
    // A 1-ply "Tinuë" is just the side-to-move completing a road on
    // their next ply — that's a regular road win, not a tinue in the
    // PTN-annotation sense. Only mark `"` for forced sequences that
    // actually require defender plies.
    if (plies <= 1) return;
    const game = this.game;
    if (!game || !game.ptn || !game.ptn.allPlies) return;
    // The analyze flow calls searchPosition for both each ply's
    // tpsBefore and tpsAfter, with the same plyID for both, so we can't
    // rely on plyID alone to identify the "preceding" relationship.
    // Find every ply (across branches) whose tpsBefore equals this
    // position, and mark the ones whose first move matches ANY of the
    // engine's reported winning first moves. game.ptn.allPlies entries
    // are ply outputs (plain objects), not Ply instances — use the
    // standalone pliesEqual which accepts both shapes plus PTN strings.
    const allPlies = game.ptn.allPlies;
    for (let i = 0; i < allPlies.length; i++) {
      const ply = allPlies[i];
      if (!ply || ply.tpsBefore !== tps) continue;
      let matches = false;
      for (let j = 0; j < winningFirstMoves.length; j++) {
        if (pliesEqual(ply, winningFirstMoves[j])) {
          matches = true;
          break;
        }
      }
      if (!matches) continue;
      store.commit("game/ADD_TINUE_ANNOTATION", ply.id);
    }
  }

  // The moves played from `tps`, in any branch, as bare PTN: no marks.
  playedMoves(tps) {
    const game = this.game;
    const plies = game && game.ptn && game.ptn.allPlies;
    if (!plies) return [];
    const moves = new Set();
    for (const ply of plies) {
      if (ply && ply.tpsBefore === tps && ply.text) {
        moves.add(String(ply.text).replace(/[?!'"*]+$/, ""));
      }
    }
    return [...moves];
  }

  // Always sweep back-to-front, whatever the "Analyze backward" setting:
  // late positions are usually simpler and prove fast on their own, then
  // their TT entries seed the searches at earlier positions. The base Bot
  // orders the plies (main branch first, then sub-branches, for a full game)
  // and lets the board follow the sweep backward.
  //
  // A live PlayTak game is the exception: like every engine, it sweeps
  // forward from the start so the sweep can hand off to the interactive lock
  // on the newest move.
  analyzesBackward() {
    const config = store.state.game && store.state.game.config;
    if (config && config.playtakLive) {
      return super.analyzesBackward();
    }
    return true;
  }

  // Tinue results are 0 / +100 / -100 — they don't carry the cp resolution
  // that drives ?/!/!! marks for evaluative engines, and feeding them into
  // the eval-mark calculation produces nonsense (every transition into or
  // out of a tinue position would look like a blunder/brilliancy). The
  // tinue mark `"` is the sole evaluative mark this engine contributes.
  calculateEvalMark() {
    return null;
  }

  // The base dedupeResultsByPly trims to this many entries; default is 1
  // when no MultiPV option is declared, which would collapse our N-winner
  // fan-out down to just the primary. The wasm `collect_root_winners`
  // already enumerates ALL winning first moves at the proven depth, so
  // declare the framework cap at 8 (matches the bot.js internal ceiling)
  // and let it surface every one. We don't expose this as a user-tunable
  // setting because the search always enumerates the same set.
  getConfiguredMultiPvCount() {
    return 8;
  }

  // Convert a tinue-annotator result into the `{tps, suggestions}` bundle
  // shape that `storeResults` expects. Returns null when there's no tinue
  // to report (no_tinue / aborted). Shared between the streaming
  // progress callback and the final return value so the engine drawer
  // gets identical formatting for partial and final results.
  buildResultBundle(tps, result, time, initialPlayer) {
    if (!result || !result.tinue) return null;
    // Per Grimm 2024 Definition 3: a position is in n-ply Tinuë when
    // some side can force a road win in n turns. The wasm engine reports
    // plies from a search where attacker = stm, so the absolute winner
    // is always the side to move at this TPS.
    const winnerPlayer = initialPlayer;
    const evaluation = winnerPlayer === 1 ? 100 : -100;
    const rawCp = winnerPlayer === 1 ? 10000 : -10000;
    // Emit one suggestion per winning first move so the results panel
    // shows every alternative. The primary PV gets the engine's full
    // continuation; alternates only have their first move (the engine
    // collected the set of winners but didn't compute full PVs for them
    // — see `collect_root_winners` in the Rust side).
    const winners =
      Array.isArray(result.winningFirstMoves) &&
      result.winningFirstMoves.length > 0
        ? result.winningFirstMoves
        : result.pv && result.pv.length
        ? [result.pv[0]]
        : [];
    const primaryFirstMove =
      result.pv && result.pv.length ? result.pv[0] : null;
    // Display mate distance in *moves*, not plies — matches the W/L/R
    // convention used by other TEI engines (and by chess puzzle culture
    // generally). `result.plies` is always odd for a tinue (attacker plays
    // the last move), so (plies + 1) / 2 is exact. The `depth` field
    // stays in plies to match how search depth is reported elsewhere.
    const moves = (result.plies + 1) >> 1;
    const suggestions = winners.map((winner) => {
      const isPrimary = winner === primaryFirstMove;
      return {
        // A copy: storing a result takes its pv apart, and the same result
        // is shown again as more winners join it
        pv: isPrimary ? result.pv.slice() : [winner],
        time,
        // A bound is not a depth searched, and leaving it out lets the exact
        // result replace this one: results for the same first move are kept
        // by depth, and the shortest line is never deeper than the bound.
        depth: result.bounded ? null : result.plies,
        // Node count is the full search budget — attribute it only to the
        // primary so summed engine-drawer node totals stay sane.
        nodes: isPrimary ? result.nodes : 0,
        evaluation,
        rawCp,
        // Tinue is by definition a forced road win, so use the R prefix. A
        // win proven without its shortest line found says "at most".
        scoreText: result.bounded ? `R≤${moves}` : `R${moves}`,
      };
    });
    return { tps, suggestions };
  }

  // Convert a per-move score_moves table into the `{tps, suggestions}`
  // bundle shape that `storeResults` expects. Each suggestion's eval is
  // pinned to the attacker's color (so the eval bar fills toward the
  // winning side regardless of stm), and the score label uses the
  // absolute-winner-coloured `R<moves>` convention rather than the
  // stm-relative W/L. Returns null if no move has a Win-equivalent
  // verdict against this attacker — caller falls through to a fresh
  // search.
  //
  // `scores` is the array returned by `scorePosition` (an entry per
  // legal move, each tagged with `kind` and optional `plies`/`searched`).
  // `attackerP1` flags whose perspective the scores were computed from.
  buildScoredBundle(tps, scores, attackerP1, time) {
    if (!Array.isArray(scores) || scores.length === 0) return null;
    const winnerPlayer = attackerP1 ? 1 : 2;
    const evaluation = winnerPlayer === 1 ? 100 : -100;
    const rawCp = winnerPlayer === 1 ? 10000 : -10000;

    // Only `Win` is a "this move wins for the attacker" verdict.
    //
    // `Loss { plies: 1 }` means the move played from *this* position creates
    // an opponent road and no mover road — i.e. a suicide for the player to
    // move. Per score_moves's Rust logic, Loss is emitted only when stm ==
    // attacker; the defender-side analogue (defender suicides into the
    // attacker's road) is emitted as `Win` from the attacker's perspective.
    // So Loss entries never represent winning moves for the attacker and
    // must not be rendered as suggestions in this bundle.
    //
    // NoWin/Flat/Unknown are also dropped — none of them establish a
    // forced-road win for the attacker.
    //
    // `plies` counts from *before* the move, so `Win { plies: 1 }` is a road
    // that exists the moment the move is played. Whose blunder that is
    // depends on who is to move:
    //
    //   attacker to move — the attacker completed their own road. A genuine
    //     winning move, and the fastest one possible.
    //   defender to move — the defender handed the road over, which
    //     score_moves reports as a Win because it scores from the attacker's
    //     side. That is a suicide, not a defense.
    //
    // score_moves derives those from the board alone, never touching the TT,
    // so they turn up in *every* position where the defender has a losing
    // spread available — including positions with no tinue at all. That is
    // why `isWarmWin` refuses to count them as evidence the TT is warm here.
    const defenderToMove =
      (Number(String(tps).split(" ")[1]) === 1) !== !!attackerP1;
    const winning = scores.filter(
      (s) => s.kind === "win" && !(defenderToMove && (s.plies || 0) <= 1)
    );
    if (winning.length === 0) return null;

    // Sort by plies ascending — shortest forced sequences first so the
    // primary suggestion is the fastest mate (or the move that hands
    // the road soonest). For defender-to-move positions this places
    // the weakest defense at the top; the UI can reverse if desired,
    // but matching "fastest win" semantics aligns with how the engine
    // already orders results elsewhere.
    winning.sort((a, b) => (a.plies || 0) - (b.plies || 0));

    const suggestions = winning.map((s) => ({
      pv: [s.move],
      time,
      depth: s.plies,
      // No fresh search ran — node count belongs to the original solve
      // that warmed the TT. Reporting 0 here keeps engine-drawer node
      // totals honest.
      nodes: 0,
      evaluation,
      rawCp,
      // Display in moves (see comment in buildResultBundle). `s.plies` is
      // odd when the attacker is to move and even when the defender is
      // (their move is the extra ply), so rounding up converts either to
      // whole attacker moves.
      scoreText: `R${(s.plies + 1) >> 1}`,
    }));
    return { tps, suggestions };
  }

  // Pure TT probe from both sides. Returns the bundle for whichever side the
  // TT can answer for, or null. The fast path in searchPosition, so
  // navigating inside an already-proven tinue subtree fills the results
  // panel without a fresh search.
  //
  // The two sides need different evidence:
  //
  //   attacker to move — one proven winning move IS the answer, since one
  //     is all they need.
  //   defender to move — one proven losing move says nothing about the
  //     position. The claim being made there is "you are lost", which comes
  //     from lostReport searching the replies, not from counting entries.
  //
  // The defender branch is gated on a previous position already proven, so
  // this path never starts a search for a position with no known win behind
  // it. When it does fire it searches the replies, which is worth doing
  // here: it replaces a full search of the losing side's own prospects,
  // which is the expensive direction and answers a question nobody asked.
  async tryScoreShortCircuit(tps, size, t0, plyID, options) {
    // score_moves reads verdicts out of the TT namespace belonging to the
    // scope it is given, so this must probe the scope that populated the
    // TT. Every search starts tak-chain, so that namespace is asked first. A
    // non-tak search writes its own, and only runs where tak-chain came back
    // empty, so it is asked second and only when non-tak searches are on.
    const stmIsP1 = Number(String(tps).split(" ")[1]) === 1;
    let stmScores;
    try {
      stmScores = await scorePosition(tps, size, stmIsP1, SCOPE_TAK_CHAIN);
      if (!countWarmWins(stmScores) && this.settings.findNonTakTinue) {
        stmScores = await scorePosition(tps, size, stmIsP1, SCOPE_FULL);
      }
    } catch (e) {
      return null;
    }
    if (countWarmWins(stmScores) > 0) {
      const time = Math.round(performance.now() - t0);
      const bundle = this.buildScoredBundle(tps, stmScores, stmIsP1, time);
      // A search marks the winning ply as it proves it, so answering from the
      // table has to as well, or exploring a solved tree leaves the moves
      // played in it unmarked. The suggestions are sorted shortest first, and
      // only the shortest are the tinue's winning first moves.
      if (bundle) {
        const shortest = bundle.suggestions[0].depth;
        this.maybeAnnotate(
          tps,
          plyID,
          bundle.suggestions
            .filter((suggestion) => suggestion.depth === shortest)
            .map((suggestion) => suggestion.pv[0]),
          shortest
        );
      }
      return bundle;
    }
    // Asked in the scope the previous position was proven in, and with no
    // depth limit of its own: a proof search's win can run past the Depth
    // limit, and every reply to it is already in the table.
    const scopes = this.settings.findNonTakTinue
      ? [SCOPE_TAK_CHAIN, SCOPE_FULL]
      : [SCOPE_TAK_CHAIN];
    for (const scope of scopes) {
      const lost = await this.lostReport(
        tps,
        size,
        plyID,
        { ...options, maxPlies: 99, scope },
        true
      );
      if (lost) {
        return this.buildDefenseBundle(
          tps,
          lost,
          Math.round(performance.now() - t0)
        );
      }
    }
    return null;
  }

  async searchPosition(size, halfKomi, tps, plyID) {
    const initialPlayer = Number(String(tps).split(" ")[1]);

    // Sweep mode (analyze branch / game) uses the persistent-TT sweep
    // path: each position's search is short, so streaming overhead
    // wouldn't buy anything. Single-position analyses (manual or
    // interactive) stream per-depth via solve_at_depth so the user sees
    // shallow results first and watches the engine deepen.
    const isSweep = !!(
      this.state.isAnalyzingGame || this.state.isAnalyzingBranch
    );
    const isInteractive = this.isInteractiveSearch();
    // The Find Non-tak Tinuës setting: go on to search every move where the
    // tak-chain search proves nothing.
    //
    // It is never searched *instead* of tak-chain, because under a budget
    // searching every move finds FEWER tinues than searching only tak
    // threats. Over 120 6x6 positions at depth 9 with a 500k cap, tak-chain
    // resolved 100% and proved 17 tinues at a 47ms median; full resolved
    // 24%, aborted on 91, and proved 14 — losing three that tak-chain had
    // proved in under 2k nodes. Widening the move set widens the tree
    // faster than it finds the win. So tak-chain always goes first, and the
    // setting only decides whether its "nothing here" is the last word.
    const findQuiet = !!this.settings.findNonTakTinue;

    // Every search starts tak-chain.
    const scope = SCOPE_TAK_CHAIN;
    // The limits bound a single position so one runaway can't stall a whole
    // sweep. Interactive mode ignores them, since it runs until the user
    // navigates away — unless a non-tak search is to follow, where they are
    // what ends the tak-chain phase and hands off: unbounded, tak-chain would
    // never finish on a hard position (a dense 6x6 can spend 9 minutes on
    // depth 13 alone) and the non-tak search would never start. Nothing is
    // lost by capping it there, because the non-tak phase searches every
    // legal move at unbounded depth and so subsumes a deeper tak-chain search.
    const unbounded = isInteractive && !findQuiet;
    const maxPlies = Number(this.settings.depth) || 9;
    const maxNodes = Number(this.settings.nodes) || 0;
    // What the tak-chain phase runs to, as attacker and then as defender
    const searchOptions = unbounded
      ? { maxPlies: 99, maxNodes: 0, scope }
      : { maxPlies, maxNodes, scope };

    // Fast path: rebuild the panel out of the TT when it already holds the
    // answer, so navigating inside a proven tinue subtree costs nothing.
    // Skipped during sweeps, which must run the real search at every
    // position — the annotations come from its pv, not from the TT.
    if (!isSweep) {
      const t0fast = performance.now();
      const fastBundle = await this.tryScoreShortCircuit(
        tps,
        size,
        t0fast,
        plyID,
        searchOptions
      );
      if (fastBundle && fastBundle.suggestions.length > 0) {
        this.inheritOrigin(tps, plyID);
        this.onSend({ kind: "score", tps, size });
        this.onReceive({
          tps,
          time: Math.round(performance.now() - t0fast),
          tinue: true,
          plies: fastBundle.suggestions[0].depth,
          nodes: 0,
          fromCache: true,
        });
        return fastBundle;
      }
    }

    // A sweep lists every winning first move it has the budget for, and
    // marks the played move if it is one of them. Named here, the played
    // moves are checked first, so the budget cannot be what costs them
    // their mark.
    const tryFirst = isSweep ? this.playedMoves(tps) : [];

    const request = {
      kind: isSweep ? "sweep" : "stream",
      tps,
      size,
      max_plies: searchOptions.maxPlies,
      max_nodes: searchOptions.maxNodes,
      scope,
      ...(tryFirst.length ? { try_first: tryFirst.join(" ") } : {}),
    };
    if (!unbounded) {
      this.onSend(request);
    }

    const t0 = performance.now();

    // Per-depth completion. Updates visible engine state so the toolbar
    // ticks (time/nodes/nps) and the user sees the engine deepening even
    // when intermediate depths return no_tinue. Pushes a provisional
    // result if a tinue was found at this depth; subsequent deeper
    // iterations may refine the multipv winners list as
    // `collect_root_winners` finds more.
    //
    // Takes the phase's scope so a streamed no_tinue can be labelled
    // honestly: under tak-chain scope it means "no tak-chain tinue", which is
    // the weaker claim.
    const onDepth = (phaseScope) => (partial) => {
      const t = Math.round(performance.now() - t0);
      const partialNodes = Number(partial.nodes) || 0;
      const nps = t > 0 ? partialNodes / (t / 1000) : null;
      this.setState({
        time: t,
        nodes: partialNodes,
        nps,
      });
      this.onReceive({
        tps,
        time: t,
        depthCompleted: partial.depth,
        scope: phaseScope,
        ...(partial.tinue
          ? {
              tinue: true,
              plies: partial.plies,
              nodes: partial.nodes,
            }
          : {
              tinue: false,
              aborted: !!partial.aborted,
              searchedPlies: partial.depthSearched,
              nodes: partial.nodes,
            }),
      });
      const partialBundle = this.buildResultBundle(
        tps,
        partial,
        t,
        initialPlayer
      );
      if (partialBundle) {
        this.storeResults(partialBundle);
      }
    };

    let result;
    let resultScope = scope;
    let lostBundle = null;
    let lostIn = 0;
    // Prove a win exists in `phaseScope` by df-pn, show it, then look for
    // the shortest line up to `exactPlies` (or the proof's bound, where that
    // is less). Returns the exact result where one was found, the proof where
    // not, a completed "no tinue at any depth", or null when the budget ran
    // out first.
    //
    // `ask` is the proof alone, shown when found, and can be held to a win
    // of at most `within` plies.
    const ask = async (phaseScope, nodes, within) => {
      this.onSend({
        kind: "prove",
        tps,
        size,
        max_nodes: nodes,
        scope: phaseScope,
        ...(within ? { within } : {}),
      });
      const proof = await proveTinue(
        tps,
        size,
        { maxNodes: nodes, scope: phaseScope, within },
        ({ nodes }) => {
          const t = Math.round(performance.now() - t0);
          this.setState({
            time: t,
            nodes,
            nps: t > 0 ? nodes / (t / 1000) : null,
          });
        }
      );
      if (!proof.tinue) {
        return proof.aborted ? null : proof;
      }

      // Show it now: the exact length can take far longer to find.
      const provenAt = Math.round(performance.now() - t0);
      this.onReceive({
        tps,
        time: provenAt,
        scope: phaseScope,
        tinue: true,
        bounded: true,
        plies: proof.plies,
        nodes: proof.nodes,
      });
      // A copy of the line: storing a result takes its pv apart
      const provisional = this.buildResultBundle(
        tps,
        { ...proof, pv: proof.pv.slice() },
        provenAt,
        initialPlayer
      );
      if (provisional) {
        this.storeResults(provisional);
      }
      return proof;
    };

    // Shorten a win by asking for one two plies shorter until there is
    // none, at which point it is the shortest and no longer just a bound.
    // Where the budget runs out first, the last one found stands as it is.
    //
    // By the proof search rather than by deepening up to the bound: on a
    // win ten plies or more away that deepening runs for minutes, and over
    // every move it also fills the solver's table with its own work, pushing
    // out the proof that the positions further along the line are read from.
    const shorten = async (win, phaseScope, nodes) => {
      let best = win;
      while (best.plies > 1) {
        const shorter = await ask(phaseScope, nodes, best.plies - 2);
        if (!shorter) {
          return best;
        }
        if (!shorter.tinue) {
          break;
        }
        best = shorter;
      }
      return { ...best, bounded: false };
    };

    const prove = async (phaseScope, nodes, andShorten) => {
      const proof = await ask(phaseScope, nodes);
      return proof && proof.tinue && andShorten
        ? shorten(proof, phaseScope, nodes)
        : proof;
    };

    try {
      if (unbounded) {
        // No limits: a proof search over tak chains follows the forcing
        // lines to whatever depth they run, where deepening a ply at a time
        // would spend minutes short of a win 15 plies away. It ends with a
        // win or with no tak chain left to try.
        result = (await prove(scope, 0, true)) || {
          tinue: false,
          aborted: true,
          depthSearched: null,
          nodes: 0,
        };
      } else {
        result = isSweep
          ? await sweepPosition(tps, size, {
              maxPlies,
              maxNodes,
              scope,
              tryFirst,
            })
          : await streamSearchPosition(
              tps,
              size,
              searchOptions,
              onDepth(scope)
            );

        // Nothing within the limits: the same proof search, for the deep
        // wins the limits put out of reach. A sweep asks it only where the
        // node limit cut the search short, which is where such wins hide;
        // asking it of every quiet position would cost far more than the
        // sweep itself.
        //
        // A search that completed has already ruled out everything up to
        // the Depth limit, so there is no shorter line left to look for.
        if (!result.tinue && (!isSweep || result.aborted)) {
          const proven = await prove(scope, maxNodes, !!result.aborted);
          if (proven && proven.tinue) {
            result = proven;
          }
        }
      }

      // The search answers only "does the side to move have a forced win?".
      // A no there leaves the other question open, and on the losing
      // player's turn that one is the whole point.
      const empty = result && !result.tinue && !result.aborted;
      // A sweep asks only where the previous position was a tinue, which it
      // has searched anyway, or where there is no previous position. A single
      // position is asked every time, even after a search the node limit cut
      // short: it is the position the user is looking at, and the opponent's
      // forced win is as much its answer as the mover's.
      //
      // Interactive mode with no non-tak search to follow has no limits in
      // either direction: the attacker's tak chains are searched until there
      // are none left, then the defender's.
      if (isSweep ? empty : result && !result.tinue) {
        const lost = await this.lostReport(
          tps,
          size,
          plyID,
          searchOptions,
          false,
          !isSweep
        );
        if (lost) {
          // Plies from here, always even — the reply spends one and the
          // attacker's road lands on a ply of their own.
          lostIn = lost.plies >> 1;
          lostBundle = this.buildDefenseBundle(
            tps,
            lost,
            Math.round(performance.now() - t0)
          );
        }
      }

      // After a tak-chain search that found nothing. A tak-chain tinue is
      // handled below: it is usually the shortest win, but not always.
      //
      // In a sweep that search must also have completed: one the node limit
      // cut short means the non-tak search, held to the same limit, has no
      // hope there either. Interactive mode's non-tak search has no limit,
      // so it goes ahead regardless.
      //
      // A position proven lost skips it too, and not just to save time:
      // the opponent's forced win refutes every line the side to move has,
      // non-tak ones included, so there is nothing left for a wider move set
      // to find.
      const nothingFound = isInteractive ? result && !result.tinue : empty;
      if (findQuiet && nothingFound && !lostIn) {
        // Interactive mode's non-tak search has no budget. The others keep to
        // the node limit; the first pass has no depth to limit.
        const quietNodes = isInteractive ? 0 : maxNodes;

        // First whether a win exists at all, by df-pn: it answers far
        // sooner than deepening over every move. Then the shortest line.
        const found = await prove(SCOPE_FULL, quietNodes, true);
        if (found) {
          // A win, or every move searched to the end: no tinue at any depth.
          result = found;
          resultScope = SCOPE_FULL;
        }
        // A non-tak search that ran out of budget proved nothing, and the
        // tak-chain search's completed "no tak-chain tinue" is the better answer.
      } else if (findQuiet && !isSweep && result.tinue) {
        // A tak-chain tinue is not always the shortest win: a quiet move in
        // the middle of a line can save plies a chain of threats cannot. So
        // a win is asked for over every move, two plies shorter each time
        // one is found, until there is none shorter or the budget runs out.
        // Not in a sweep, where this would be asked of every tinue in the
        // game.
        if (result.plies > 3) {
          const shortest = await shorten(
            result,
            SCOPE_FULL,
            isInteractive ? 0 : maxNodes
          );
          if (shortest.plies < result.plies) {
            resultScope = SCOPE_FULL;
          }
          // A bound that nothing over any move beats is the exact length
          if (shortest.plies < result.plies || !shortest.bounded) {
            result = shortest;
          }
        }
      }
    } catch (error) {
      // Cancellation propagates as "tinue-solver: cancelled" — suppress the
      // error toast for that path; the user initiated it.
      const message = String(error && error.message ? error.message : error);
      if (!/cancelled/i.test(message)) {
        this.onError(error);
      }
      return null;
    }
    const time = Math.round(performance.now() - t0);

    this.onReceive({
      tps,
      time,
      // The scope that produced this verdict. A `no_tinue` under tak-chain
      // scope only rules out tak-chain tinues, so the UI must not render
      // it as a bare "no tinue".
      scope: resultScope,
      ...(result.tinue
        ? { tinue: true, plies: result.plies, nodes: result.nodes }
        : {
            tinue: false,
            aborted: !!result.aborted,
            searchedPlies: result.depthSearched,
            nodes: result.nodes,
          }),
    });

    // Record the verdict so a "none found" outcome is visible. Carries the
    // scope, because tak-chain-empty and non-tak-empty are different claims.
    //
    // `lostIn` outranks the rest of it: on a proven-lost position "no tinuë"
    // is a true statement about the side to move that reads as though the
    // position were fine. It is also the only channel a short win reaches
    // the drawer through, since the TT holds no labelled defenses to list
    // when the road is one move away.
    if (!isSweep) {
      this.setState({
        tinueVerdict: {
          tps,
          tinue: !!result.tinue,
          lostIn,
          scope: resultScope,
          aborted: !!result.aborted,
          searchedPlies: result.depthSearched || null,
        },
      });
    }

    if (result.tinue || lostIn) {
      this.inheritOrigin(tps, plyID);
    }

    if (result.tinue) {
      // A single position's search stops at its first winning move, so the
      // answer is not held up. Shown here, it is followed by the others:
      // every other first move is asked whether it wins as quickly, the
      // played ones first, and each that does joins the list as it is
      // confirmed. Within the node limit, or for as long as the user stays
      // in interactive mode. A sweep lists them as part of its own search,
      // and a win proven without its shortest line has no length to match.
      if (!isSweep && !result.bounded) {
        const winners =
          result.winningFirstMoves && result.winningFirstMoves.length
            ? result.winningFirstMoves
            : result.pv && result.pv.length
            ? [result.pv[0]]
            : [];
        result.winningFirstMoves = winners;
        const show = () => {
          const bundle = this.buildResultBundle(
            tps,
            result,
            time,
            initialPlayer
          );
          if (bundle) {
            this.storeResults(bundle);
          }
        };
        show();
        // Marked as each is found, not at the end: leaving the position
        // ends the listing, and must not cost the moves already found
        // their marks.
        this.maybeAnnotate(tps, plyID, winners, result.plies);
        const listRequest = {
          kind: "winners",
          tps,
          size,
          depth: result.plies,
          max_nodes: isInteractive ? 0 : maxNodes,
          scope: resultScope,
        };
        this.onSend(listRequest);
        try {
          await listWinners(
            tps,
            size,
            {
              depth: result.plies,
              maxNodes: listRequest.max_nodes,
              scope: resultScope,
              known: winners.slice(),
              tryFirst: this.playedMoves(tps),
            },
            (move) => {
              winners.push(move);
              show();
              this.maybeAnnotate(tps, plyID, [move], result.plies);
            }
          );
        } catch (error) {
          // Cancelled by navigating away: what was found stays listed
          const message = String(
            error && error.message ? error.message : error
          );
          if (!/cancelled/i.test(message)) {
            this.onError(error);
          }
          return null;
        }
      }

      this.maybeAnnotate(
        tps,
        plyID,
        result.winningFirstMoves ||
          (result.pv && result.pv.length ? [result.pv[0]] : []),
        result.plies
      );
      return this.buildResultBundle(tps, result, time, initialPlayer);
    }

    // Proven lost: the defenses and how long each survives, which is the
    // answer the losing player's turn actually has.
    if (lostBundle) {
      return lostBundle;
    }

    // NB: returning null instead of an empty-suggestions object intentionally
    // skips storeResults — storing [] would later trip getPositionsToAnalyze
    // on this.positions[tps][0].hash. Per-position cache state is tracked by
    // tinue-annotator's JS cache instead. The engine log captures the run
    // via onSend/onReceive above so the user can still see we searched.
    return null;
  }

  // "The side to move has no forced win" and "the side to move is lost" are
  // different claims, and only the second is worth anything on the losing
  // player's turn — it is what carries the defenses and how long each holds.
  //
  // Settled by searching every reply, which is what makes it a proof. The
  // gate in front of it is what keeps that affordable: the previous position
  // being a tinue. Where it is not, nobody has a forced win here to lose to,
  // and the replies are not worth searching.
  //
  // The gate is deliberately weaker than "the move played was a winning one".
  // A win the attacker had and did not take often survives their blunder at
  // greater distance — the corpus position where black missed a mate-in-2 and
  // white was still lost in 3 is exactly that — and only searching the replies
  // finds it.
  //
  // `cachedOnly` restricts the gate to a previous position already proven, for
  // the path that must not start a search of its own.
  //
  // Returns `{ plies, defenses }` with `plies` counted from here, or null when
  // the position is not proven lost.
  //
  // `anyPosition` drops the gate, for a single position the user asked about.
  async lostReport(
    tps,
    size,
    plyID,
    options,
    cachedOnly = false,
    anyPosition = false
  ) {
    // A position nothing was played into (a game set up from a TPS, say) has
    // no previous position to ask, so it is checked like a single one.
    const gated = !anyPosition && (cachedOnly || this.approachTo(tps, plyID));
    if (
      gated &&
      !(await this.cameFromTinue(tps, size, plyID, options, cachedOnly))
    ) {
      return null;
    }

    const attackerP1 = Number(String(tps).split(" ")[1]) !== 1;
    this.onSend({
      kind: "defenses",
      tps,
      size,
      attacker_p1: attackerP1,
      max_plies: options.maxPlies,
      max_nodes: options.maxNodes,
      scope: options.scope,
    });
    const t0 = performance.now();
    let report;
    try {
      report = await analyzeDefenses(tps, size, attackerP1, options);
    } catch (e) {
      return null;
    }
    this.onReceive({
      tps,
      time: Math.round(performance.now() - t0),
      tinue: !!report.lost,
      plies: report.plies,
      nodes: report.nodes,
    });
    if (!report.lost) return null;
    return report;
  }

  // The gate in front of a sweep's lostReport: whether the position `tps` was
  // reached from is a tinue.
  async cameFromTinue(tps, size, plyID, options, cachedOnly) {
    const approach = this.approachTo(tps, plyID);
    if (!approach) {
      return false;
    }
    const { parentTps } = approach;
    // sweepPosition consults the same cache and re-searches an entry that
    // was aborted or too shallow, so it is the one to call whenever a search
    // is allowed; getCached is only for the path that forbids one.
    let parentResult = cachedOnly ? getCached(parentTps, options.scope) : null;
    if (!parentResult) {
      if (cachedOnly) {
        return false;
      }
      this.onSend({
        kind: "sweep",
        tps: parentTps,
        size,
        max_plies: options.maxPlies,
        max_nodes: options.maxNodes,
        scope: options.scope,
      });
      try {
        // Plain sweep rather than the streaming path: this proves a position
        // the user is not looking at, and must not drive the per-depth
        // progress display for the one they are.
        parentResult = await sweepPosition(parentTps, size, options);
      } catch (e) {
        return false;
      }
    }
    return !!parentResult.tinue;
  }

  // The defenses of a lost position worth showing: the three that hold out
  // longest, each with the line that beats it.
  //
  // Most replies to a forced win lose to the same move, so the list takes
  // one reply per winning answer. Three replies that all fall to one move
  // would say less than three that each make the attacker find another.
  buildDefenseBundle(tps, report, time) {
    const attackerP1 = Number(String(tps).split(" ")[1]) !== 1;
    const loses = report.defenses.filter((d) => d.kind === "loses");
    if (!loses.length) {
      return null;
    }
    const byPlies = (a, b) => (b.plies || 0) - (a.plies || 0);
    const bestPerAnswer = new Map();
    for (const d of loses.slice().sort(byPlies)) {
      const answer = d.pv && d.pv.length > 1 ? d.pv[1] : d.move;
      if (!bestPerAnswer.has(answer)) {
        bestPerAnswer.set(answer, d);
      }
    }
    const suggestions = [...bestPerAnswer.values()]
      .sort(byPlies)
      .slice(0, DEFENSES_SHOWN)
      .map((d) => ({
        pv: d.pv && d.pv.length ? d.pv.slice() : [d.move],
        time,
        depth: d.plies,
        nodes: 0,
        evaluation: attackerP1 ? 100 : -100,
        rawCp: attackerP1 ? 10000 : -10000,
        scoreText: `R${(d.plies + 1) >> 1}`,
      }));
    return { tps, suggestions };
  }

  // A position one ply deeper into a forced win has the same origin as the
  // one it came from: a walk from either traverses the same parents and
  // stops at the same boundary. Carrying the record forward is what keeps
  // the origin visible while exploring a proven line, instead of demanding
  // a fresh trace at every position in it.
  //
  // Sound only because of where this is called from — positions established
  // as part of the win, either a tinue for the side to move or proven lost.
  // A move that leaves the win reaches neither, so the record never travels
  // past the line it was proven for.
  inheritOrigin(tps, plyID) {
    const origins = this.state.tinueOrigins;
    if (!origins || origins[tps]) {
      return;
    }
    const approach = this.approachTo(tps, plyID);
    const inherited = approach && origins[approach.parentTps];
    if (inherited) {
      this.setState({ tinueOrigins: { ...origins, [tps]: inherited } });
    }
  }

  // The ply that reached `tps` and the position it was played from, or null
  // when there is none (start of game, or a position analyzed outside a
  // game).
  //
  // The analyze flow searches both a ply's tpsBefore and its tpsAfter under
  // the same plyID, so which of the two `tps` is decides which ply reached
  // it: its own for tpsAfter, the previous one for tpsBefore.
  approachTo(tps, plyID) {
    if (plyID == null) {
      return null;
    }
    const game = Vue.prototype.$game;
    const ply = game && game.plies && game.plies[plyID];
    if (!ply) {
      return null;
    }
    const reached =
      ply.tpsAfter === tps ? ply : ply.tpsBefore === tps ? ply.prevPly : null;
    return reached && reached.tpsBefore
      ? { ply: reached, parentTps: reached.tpsBefore }
      : null;
  }

  // The worker runs one request at a time and can't be pre-empted, so a
  // search on a position the interactive target has moved off would hold
  // it (interactive searches have no node limit) and keep reporting its stats as
  // though they were the new position's. Cancel it before starting the next.
  async analyzeInteractive() {
    const searching = this._interactiveSearchTPS;
    if (
      this.state.isRunning &&
      searching &&
      searching !== this.interactiveTPS
    ) {
      this._interactiveSearchTPS = null;
      await cancelAllSolver();
    }
    return super.analyzeInteractive();
  }

  // The walk back to a win's origin isn't a search of the base class's
  stopAll() {
    if (this.state.tinueOrigin) {
      this.terminate();
    }
    super.stopAll();
  }

  async terminate(state) {
    try {
      await cancelAllSolver();
      this.onTerminate(state);
    } catch (error) {
      this.onError(error);
    }
  }
}
