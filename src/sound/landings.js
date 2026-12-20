import TPS from "../Game/PTN/TPS";

const pieceKind = (specialPiece) =>
  specialPiece === "C" ? "cap" : specialPiece === "S" ? "wall" : "flat";

const cellAt = (grid, square) =>
  grid[Number(square.slice(1)) - 1]["abcdefgh".indexOf(square[0])];

// How many of a player's flats (walls among them) and capstones are on the
// board in a position
const playedOf = (grid, player) => {
  let flat = 0;
  let cap = 0;
  grid.forEach((row) =>
    row.forEach((cell) => {
      if (cell === "x") return;
      const pieces = cell.replace(/[SC]$/, "");
      const mine = Array.from(pieces).filter((c) => c === String(player));
      if (cell.endsWith("C") && pieces.endsWith(String(player))) {
        cap++;
        flat += mine.length - 1;
      } else {
        flat += mine.length;
      }
    })
  );
  return { flat, cap };
};

/**
 * The sound a ply makes taken back: a spread's pieces land together again on
 * the square they left, named for the one on top, and on a stack if anything
 * lies under them there. A placement's piece goes back to its player's
 * reserve, lying flat if it was a wall: with `reserve.piled` (the 2.5D and 3D
 * boards, which pile each player's flats, and their capstones, in piles of
 * the board's size, the last to be played lowest) onto the pieces under it
 * in its pile, if any; otherwise onto the panel.
 * @param {object} ply A ply as the store exposes it
 * @param {{piled: boolean, size: number, counts: {flat: number, cap: number}}} [reserve]
 *   The player's reserve: whether it's piled, the board's size, and how many
 *   flats and capstones the player has in all
 * @returns {{name: string, player: 1|2}[]}
 */
export const returnOf = (ply, reserve) => {
  const { grid } = new TPS(ply.tpsBefore);
  if (!ply.direction) {
    const name = ply.specialPiece === "C" ? "cap" : "flat";
    const player = ply.color;
    if (!reserve || !reserve.piled || !reserve.counts) {
      return [{ name, player }];
    }
    // Its place in its pile: the pieces after it in its player's order wait
    // under it, the pile's lowest slot first
    const index = playedOf(grid, player)[name];
    const slot = reserve.counts[name] - index - 1;
    return [{ name: slot % reserve.size > 0 ? name + "Stack" : name, player }];
  }
  const origin = cellAt(grid, ply.squares[0]);
  const count = Array.from(ply.distribution, Number).reduce((a, b) => a + b, 0);
  const flats = origin.replace(/[SC]$/, "");
  const name = pieceKind(origin.slice(-1));
  return [
    {
      name: flats.length > count ? name + "Stack" : name,
      player: Number(flats[flats.length - 1]),
    },
  ];
};

/**
 * The sounds a ply makes, in the order its pieces land.
 * @param {object} ply A ply as the store exposes it
 * @returns {{name: string, player: 1|2}[]}
 */
export const landingsOf = (ply) => {
  if (!ply.direction) {
    return [{ name: pieceKind(ply.specialPiece), player: ply.color }];
  }

  const { grid } = new TPS(ply.tpsBefore);
  const origin = cellAt(grid, ply.squares[0]);
  const drops = Array.from(ply.distribution, Number);
  const carried = origin
    .replace(/[SC]$/, "")
    .slice(-drops.reduce((a, b) => a + b, 0));
  const topKind = pieceKind(origin.slice(-1));

  let start = 0;
  return drops.map((count, i) => {
    const player = Number(carried[start + count - 1]);
    start += count;
    const isLast = i === drops.length - 1;
    if (isLast && ply.wallSmash) {
      return { name: "smash", player };
    }
    const name = isLast ? topKind : "flat";
    const occupied = cellAt(grid, ply.squares[i + 1]) !== "x";
    return { name: occupied ? name + "Stack" : name, player };
  });
};
