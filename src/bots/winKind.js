// How a line an engine has as a forced win ends the game, read off the line
// itself: by road, on flats, or drawn.
//
// A line that ends in a road isn't always a road win. A road is forced only if
// the loser couldn't have stopped it. If they could have, but only to lose on
// flats to the winner's next move, the road is there because of the flat win
// (a gaelet), not the other way round. That the winner had a flat win too
// doesn't matter: a road nothing stops is a road win, even with the last piece
// or on the last square.
//
// Nor does it matter that the loser could have ended the game on flats
// themselves, with their last piece or on the last square. That loses on the
// spot, sooner than the road, so it's no defense, and the Tinuë Solver doesn't
// count it as one either.
//
// So every move the loser had is tried in place of their last one, whether
// that one let the road through or made it for the winner. The line counts as
// a flat win if any of them leaves the winner no road at once and loses on
// flats to the winner's next move.
//
// It's a reading of the end of one line, not a proof: an earlier defense
// could still have turned the road into a flat win.
//
// tps-ninja's Board plays the line, and the tak checker's wasm tries the
// moves (`is_gaelet`, in the `tak-checker` crate). The page loads its own copy
// of it, apart from the tak annotator's worker: a score needs its answer at
// once, which takes a few milliseconds at most. The app loads it at startup; an
// embed, where no engine runs, only once its host sends a score that needs it.

import { Board } from "tps-ninja/src/Board.js";
import { Ply } from "tps-ninja/src/Ply.js";

/* global wasm_bindgen */

let isGaelet = null;
let failed = false;
let loading = null;

/**
 * Load the tak checker, once.
 *
 * @returns {Promise<void>} once it's loaded, or can't be
 */
export function loadWinKind() {
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/tak-checker/tak_checker.js";
      script.onload = resolve;
      script.onerror = () => reject(new Error("Couldn't load the tak checker"));
      document.head.appendChild(script);
    })
      .then(() =>
        wasm_bindgen({ module_or_path: "/tak-checker/tak_checker_bg.wasm" })
      )
      .then(() => {
        isGaelet = wasm_bindgen.is_gaelet;
      })
      .catch((error) => {
        console.error(error);
        failed = true;
      });
  }
  return loading;
}

// The load under way, if there is one
export const winKindLoading = () => (isWinKindReady() ? null : loading);

// Whether a road's kind can be told yet, or never will be. Until then a line
// that ends in a road is taken for a road win.
export const isWinKindReady = () => failed || !!isGaelet;

// `komi` in flats; `pieceCounts` as [flats1, caps1, flats2, caps2] for a game
// that sets its own
const boardOptions = (tps, { komi, pieceCounts } = {}) => {
  const options = { tps };
  if (komi) {
    options.komi = komi;
  }
  if (pieceCounts) {
    [options.flats1, options.caps1, options.flats2, options.caps2] =
      pieceCounts;
  }
  return options;
};

// "R", "F" or "D", and the winner, of a game that has ended
const ending = (board) => {
  switch (board.result) {
    case "R-0":
      return { kind: "R", winner: 1 };
    case "0-R":
      return { kind: "R", winner: 2 };
    case "F-0":
      return { kind: "F", winner: 1 };
    case "0-F":
      return { kind: "F", winner: 2 };
    case "1/2-1/2":
      return { kind: "D", winner: 0 };
    default:
      return null;
  }
};

/**
 * @param {string} rootTps - the position the line starts from
 * @param {string[]} pv - the line's plies
 * @param {{ komi?: number, pieceCounts?: number[] }} [options]
 * @returns {"R"|"F"|"D"|null} null for a line that doesn't end the game, or
 *   can't be played
 */
export function lineWinKind(rootTps, pv, options = {}) {
  if (!rootTps || !Array.isArray(pv) || !pv.length) {
    return null;
  }
  try {
    const board = new Board(boardOptions(rootTps, options));
    if (board.errors.length) {
      return null;
    }
    // The position before each player's last move
    const before = {};
    for (const move of pv) {
      const text = String(move || "").trim();
      if (!text) continue;
      before[board.player] = board.getTPS();
      board.doPly(new Ply(text));
      if (board.isGameEnd) {
        break;
      }
    }
    const end = ending(board);
    if (!end) {
      return null;
    }
    if (end.kind === "R") {
      // Without a move of the loser's, nothing was forced: a road played at
      // once is a road, whatever else was there
      const tps = before[end.winner === 1 ? 2 : 1];
      if (!isWinKindReady()) {
        loadWinKind();
      } else if (tps && isGaelet) {
        const { komi = 0, pieceCounts = [] } = options;
        if (isGaelet(tps, board.size, komi, ...pieceCounts)) {
          return "F";
        }
      }
    }
    return end.kind;
  } catch (error) {
    // Partial info lines often carry moves that can't be played
    return null;
  }
}

/**
 * An analysis from an embed's host, with each solved score that doesn't say
 * how the game ends (W5) given the kind of win its line shows (R5 or F5). One
 * whose line stops short of the end is left as it is.
 *
 * @param {object} analysis - as SET_ANALYSIS takes it
 * @param {string} tps - the position it's for
 * @param {{ komi?: number, pieceCounts?: number[] }} [options]
 */
export function withWinKinds(analysis, tps, options) {
  const labeled = (item) => {
    if (!item || !/^[WL]\d*$/.test(item.scoreText)) return item;
    const pv = Array.isArray(item.pv)
      ? item.pv
      : String(item.pv || "").split(/\s+/);
    const kind = lineWinKind(tps, pv, options);
    return kind ? { ...item, scoreText: kind + item.scoreText.slice(1) } : item;
  };
  const result = labeled(analysis);
  return result && Array.isArray(result.suggestions)
    ? { ...result, suggestions: result.suggestions.map(labeled) }
    : result;
}
