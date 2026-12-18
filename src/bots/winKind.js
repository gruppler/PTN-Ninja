// How a line an engine has as a forced win ends the game, read off the line
// itself: by road, on flats, or drawn.
//
// A line that ends in a road isn't always a road win. When the game is about
// to end on flats and the winner is ahead on them, the loser has nothing
// better than a move that lets a road through, or the winner simply takes a
// road instead of the last flat: the road is there because of the flat win
// (a gaelet), not the other way round. So a road at the end of a longer line
// counts as a flat win when the flat win was right there:
//
//   - the winning move also ends the game on flats, in the winner's favor;
//   - the winner could have placed a piece instead and won on flats; or
//   - the loser's last move was the only way to put off that flat win: any
//     flat they placed instead would have lost on flats at once, or on the
//     winner's next placement.
//
// Uses tps-ninja's Board, the model the thumbnails use, so playing out a few
// moves doesn't take a whole Game.

import { Board } from "tps-ninja/src/Board.js";
import { Ply } from "tps-ninja/src/Ply.js";

const COLUMNS = "abcdefgh";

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

const emptySquares = (board) => {
  const empty = [];
  board.squares.forEach((row, y) =>
    row.forEach((square, x) => {
      if (!square.pieces.length) {
        empty.push(COLUMNS[x] + (y + 1));
      }
    })
  );
  return empty;
};

// The pieces a player has left to place, as { flat, cap, total }
const reserve = (board, player) => {
  const flat =
    board.pieceCounts[player].flat - board.pieces.played[player].flat.length;
  const cap =
    board.pieceCounts[player].cap - board.pieces.played[player].cap.length;
  return { flat, cap, total: flat + cap };
};

// Who is ahead on flats, komi included, or 0
const flatLeader = (board) =>
  board.flats[0] === board.flats[1]
    ? 0
    : board.flats[0] > board.flats[1]
    ? 1
    : 2;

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

// The board after placing a piece of the mover's on `square`: a flat, or
// their capstone if that's all they have. Null if it can't be played.
const afterPlacement = (tps, square, options) => {
  try {
    const board = new Board(boardOptions(tps, options));
    const left = reserve(board, board.player);
    if (!left.total) {
      return null;
    }
    board.doPly(new Ply((left.flat ? "" : "C") + square));
    return board;
  } catch (error) {
    return null;
  }
};

// How `winner`, to move, can win at once by placing a piece: { road, flats }
const winsByPlacing = (tps, winner, options) => {
  const wins = { road: false, flats: false };
  let board;
  try {
    board = new Board(boardOptions(tps, options));
  } catch (error) {
    return wins;
  }
  if (board.errors.length || board.isGameEnd || board.player !== winner) {
    return wins;
  }
  emptySquares(board).forEach((square) => {
    const after = afterPlacement(tps, square, options);
    const end = after && ending(after);
    if (end && end.winner === winner) {
      wins[end.kind === "R" ? "road" : "flats"] = true;
    }
  });
  return wins;
};

// Whether the loser, to move, only puts off a flat loss by not placing a
// flat: every flat they could place loses, at once or to a piece the winner
// places next, and at least one of them loses on flats alone, with no road
// for the winner to take instead
const placingLosesOnFlats = (tps, winner, options) => {
  let board;
  try {
    board = new Board(boardOptions(tps, options));
  } catch (error) {
    return false;
  }
  if (board.errors.length || board.isGameEnd || board.player === winner) {
    return false;
  }
  const empty = emptySquares(board);
  // Nothing ends on flats within two placements otherwise
  if (
    !empty.length ||
    (empty.length > 2 &&
      reserve(board, 1).total > 1 &&
      reserve(board, 2).total > 1)
  ) {
    return false;
  }
  let onFlatsAlone = false;
  const allLose = empty.every((square) => {
    const after = afterPlacement(tps, square, options);
    if (!after) {
      return false;
    }
    const end = ending(after);
    if (end) {
      onFlatsAlone = onFlatsAlone || end.kind === "F";
      return end.winner === winner;
    }
    const wins = winsByPlacing(after.getTPS(), winner, options);
    onFlatsAlone = onFlatsAlone || (wins.flats && !wins.road);
    return wins.flats || wins.road;
  });
  return allLose && onFlatsAlone;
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
    // The positions before each of the last two plies played
    let before = null;
    let beforeThat = null;
    let played = 0;
    for (const move of pv) {
      const text = String(move || "").trim();
      if (!text) continue;
      beforeThat = before;
      before = board.getTPS();
      board.doPly(new Ply(text));
      played++;
      if (board.isGameEnd) {
        break;
      }
    }
    const end = ending(board);
    if (!end) {
      return null;
    }
    if (end.kind !== "R" || played < 2) {
      // A road played at once is a road, whatever else was there
      return end.kind;
    }
    const { winner } = end;
    const endsOnFlats =
      !emptySquares(board).length ||
      !reserve(board, 1).total ||
      !reserve(board, 2).total;
    if (
      (endsOnFlats && flatLeader(board) === winner) ||
      winsByPlacing(before, winner, options).flats ||
      placingLosesOnFlats(beforeThat, winner, options)
    ) {
      return "F";
    }
    return "R";
  } catch (error) {
    // Partial info lines often carry moves that can't be played
    return null;
  }
}
