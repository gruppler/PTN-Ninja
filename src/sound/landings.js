import TPS from "../Game/PTN/TPS";

const pieceKind = (specialPiece) =>
  specialPiece === "C" ? "cap" : specialPiece === "S" ? "wall" : "flat";

const cellAt = (grid, square) =>
  grid[Number(square.slice(1)) - 1]["abcdefgh".indexOf(square[0])];

// The piece `depth` from the top of a square's stack, as { player, kind }
// (a wall or a capstone only on top), or null where there is none. A player
// the stack doesn't say is 0.
const pieceAt = (cell, depth = 0) => {
  if (!cell || cell === "x") {
    return null;
  }
  const special = /[SC]$/.test(cell) ? cell.slice(-1) : "";
  const owners = special ? cell.slice(0, -1) : cell;
  const owner = owners[owners.length - 1 - depth];
  if (owner === undefined) {
    return null;
  }
  return {
    player: owner === "1" ? 1 : owner === "2" ? 2 : 0,
    kind: depth ? "flat" : pieceKind(special),
  };
};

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
 * The sounds a ply makes taken back, in the order its pieces land. A spread's
 * land on the square they left, those of each square it dropped on together:
 * the nearest's first, which lay lowest, each group named for the one on top,
 * and on a stack if anything lies under it there. A placement's piece goes
 * back to its player's reserve, lying flat if it was a wall: with
 * `reserve.piled` (the 2.5D and 3D boards, which pile each player's flats,
 * and their capstones, in piles of the board's size, the last to be played
 * lowest) onto the pieces under it in its pile, if any; otherwise onto the
 * panel.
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
  const drops = Array.from(ply.distribution, Number);
  const owners = origin.replace(/[SC]$/, "");
  let height = owners.length - drops.reduce((a, b) => a + b, 0);
  return drops.map((count, i) => {
    const name = i === drops.length - 1 ? pieceKind(origin.slice(-1)) : "flat";
    const onStack = height > 0;
    height += count;
    return {
      name: onStack ? name + "Stack" : name,
      player: Number(owners[height - 1]),
    };
  });
};

/**
 * The sounds a ply makes, in the order its pieces land: each one's name,
 * the player whose piece lands, the square it lands on, and what was on top
 * of that square before the move, `under` (null for the board). A smash
 * also says what lies `below` the wall it flattens (null for the board).
 * @param {object} ply A ply as the store exposes it
 * @returns {{name: string, player: 1|2, square: string,
 *   under: ?{player: number, kind: string},
 *   below?: ?{player: number, kind: string}}[]}
 */
export const landingsOf = (ply) => {
  if (!ply.direction) {
    return [
      {
        name: pieceKind(ply.specialPiece),
        player: ply.color,
        square: ply.squares[0],
        under: null,
      },
    ];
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
    const square = ply.squares[i + 1];
    const cell = cellAt(grid, square);
    const under = pieceAt(cell);
    if (isLast && ply.wallSmash) {
      return { name: "smash", player, square, under, below: pieceAt(cell, 1) };
    }
    const name = isLast ? topKind : "flat";
    return { name: under ? name + "Stack" : name, player, square, under };
  });
};

// A square's pieces from the bottom up, as their players, and the kind of the
// one on top
const stackOf = (cell) => {
  if (!cell || cell === "x") {
    return { owners: "", kind: "flat" };
  }
  const special = /[SC]$/.test(cell) ? cell.slice(-1) : "";
  return {
    owners: special ? cell.slice(0, -1) : cell,
    kind: pieceKind(special),
  };
};

/**
 * What lands in a jump of several plies, by what differs between the two
 * positions: one landing for each square that gained pieces, on what is
 * still there beneath them, and one for each piece back in its reserve
 * (without a `square`). The moves between are left out, as the board
 * leaves them out: every piece goes straight to where it ends up.
 * @param {string} tpsBefore
 * @param {string} tpsAfter
 * @returns {{name: string, player: 1|2, square?: string,
 *   under?: ?{player: number, kind: string}}[]}
 */
export const changesOf = (tpsBefore, tpsAfter) => {
  const before = new TPS(tpsBefore).grid;
  const after = new TPS(tpsAfter).grid;
  if (before.length !== after.length) {
    return [];
  }
  const landings = [];
  after.forEach((row, y) =>
    row.forEach((cell, x) => {
      const was = stackOf(before[y][x]).owners;
      const { owners, kind } = stackOf(cell);
      let kept = 0;
      while (kept < owners.length && owners[kept] === was[kept]) kept++;
      if (kept === owners.length) return;
      landings.push({
        name: kept ? kind + "Stack" : kind,
        player: Number(owners[owners.length - 1]),
        square: "abcdefgh"[x] + (y + 1),
        under: kept ? { player: Number(owners[kept - 1]), kind: "flat" } : null,
      });
    })
  );
  [1, 2].forEach((player) => {
    const [had, has] = [playedOf(before, player), playedOf(after, player)];
    ["flat", "cap"].forEach((name) => {
      for (let i = has[name]; i < had[name]; i++) {
        landings.push({ name, player });
      }
    });
  });
  return landings;
};

/**
 * At most `most` of `items`, as different from each other as they come: one
 * of each kind (`keyOf`) in turn, till there are enough
 */
export const varied = (items, most, keyOf) => {
  const kinds = new Map();
  items.forEach((item) => {
    const key = keyOf(item);
    kinds.set(key, [...(kinds.get(key) || []), item]);
  });
  const groups = [...kinds.values()];
  const chosen = [];
  for (let i = 0; chosen.length < Math.min(most, items.length); i++) {
    groups.forEach((group) => {
      if (i < group.length && chosen.length < most) chosen.push(group[i]);
    });
  }
  return chosen;
};
