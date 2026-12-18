// The evaluation bar's arithmetic, shared by WdlBar.vue and the 3D board's
// bar (scene3d/evalBar.js). Plain: no Vue.

export const toFiniteNumber = (value) => {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

export const clampPercent = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return 0;
  }
  return Math.max(0, Math.min(100, number));
};

// The three shares as percentages of their sum, or null with none
export function normalizedWdl(wdl) {
  const player1 = clampPercent(wdl && wdl.player1);
  const draw = clampPercent(wdl && wdl.draw);
  const player2 = clampPercent(wdl && wdl.player2);
  const total = player1 + draw + player2;
  if (total <= 0) {
    return null;
  }
  const normalizedPlayer1 = (100 * player1) / total;
  const normalizedDraw = (100 * draw) / total;
  return {
    player1: normalizedPlayer1,
    draw: normalizedDraw,
    player2: Math.max(0, 100 - normalizedPlayer1 - normalizedDraw),
  };
}

// Player 1's standing, 0 to 100 (50 is even): from the shares, or else from
// the evaluation; null with neither
export function player1Percent(normalized, evaluation) {
  if (normalized) {
    return clampPercent(normalized.player1 + normalized.draw / 2);
  }
  const evalValue = toFiniteNumber(evaluation);
  if (evalValue !== null) {
    return clampPercent((100 + evalValue) / 2);
  }
  return null;
}

// The single bar: how far ahead the leader is, 0 to 100, and who leads
// ("p1" or "p2"; null when even or unknown)
export function singleSegment(normalized, evaluation) {
  const percent = player1Percent(normalized, evaluation);
  const magnitude =
    percent === null
      ? 0
      : Math.max(0, Math.min(100, Math.abs(percent - 50) * 2));
  return {
    magnitude,
    winner:
      percent === null || magnitude <= 0 ? null : percent > 50 ? "p1" : "p2",
  };
}

// The segment the bar's middle lies in, which sets the midpoint marker's
// colour: by the order the segments are seen in (`reverse` turns it)
export function midpointSegment(normalized, mode, reverse) {
  if (mode !== "wdl") {
    return "draw";
  }
  if (!normalized) {
    return reverse ? "p1" : "p2";
  }
  const values = {
    p1: clampPercent(normalized.player1),
    draw: clampPercent(normalized.draw),
    p2: clampPercent(normalized.player2),
  };
  const visualOrder = reverse ? ["p2", "draw", "p1"] : ["p1", "draw", "p2"];

  const midpoint = 50;
  let cumulative = 0;
  for (let i = 0; i < visualOrder.length; i++) {
    const key = visualOrder[i];
    const segmentSize = values[key] || 0;
    cumulative += segmentSize;
    if (segmentSize > 0 && midpoint <= cumulative) {
      return key;
    }
  }

  return visualOrder[visualOrder.length - 1];
}

// The bar as a whole: its segments from the end player 1's share starts at
// (the single bar's only end), each { key ("p1", "draw" or "p2"), size (0 to
// 100) }, and its midpoint marker ({ at: 50, segment }, in "wdl" mode), or
// null where there is nothing to draw. `reverse` is WdlBar's: whether that
// end is drawn last (it only tells which segment the marker lies in).
export function wdlBar({ wdl, evaluation, mode, reverse = false }) {
  const normalized = normalizedWdl(wdl);
  if (mode === "wdl") {
    if (!normalized) {
      return null;
    }
    return {
      segments: [
        { key: "p1", size: normalized.player1 },
        { key: "draw", size: normalized.draw },
        { key: "p2", size: normalized.player2 },
      ],
      marker: { at: 50, segment: midpointSegment(normalized, mode, reverse) },
    };
  }
  const { magnitude, winner } = singleSegment(normalized, evaluation);
  if (!winner) {
    return null;
  }
  return { segments: [{ key: winner, size: magnitude }], marker: null };
}
