// Quality (ui.board3DQuality): how finely the 3D view is drawn, Low, Medium
// or High, or Auto, which picks one by how smoothly pieces move on this
// device in its first checks of a session, then keeps it for the session,
// and remembers it for the next (ui.board3DAutoQuality). Plain code:
// scene3d/tiers.js applies a tier to the scene, BoardScene.vue runs Auto.

// pixelRatio caps min(devicePixelRatio, pixelRatio); shadowSize is the key
// lamp's map, the fill lamps' half (never under 256); layers: sheen and
// clearcoat compiled; glass: how glass pieces are drawn ("today", "fake",
// "screen": scene3d/glass.js); fineBump: a texture's bump shaded from its
// height taken again in each pixel (scene3d/textures.js TEX_FINE_BUMP),
// smooth close up, for two more takes of the texture where it has a bump;
// else from the height's screen derivatives, in blocks of 2 x 2 pixels.
// Shadows are redrawn in every moving frame at every tier. Low draws
// Medium's shadow maps (task 36 fix 1): under the lamps' depth-compare
// shadows a larger map costs only its depth draw, and with the same maps a
// change between Low and Medium changes no shadow (Low's 512 changed 0.1%
// of the frame by more than 6 levels, at piece rims and stack seams).
export const QUALITY = {
  low: {
    pixelRatio: 1,
    octaves: 2,
    shadowSize: 1024,
    layers: false,
    glass: "today",
    fineBump: false,
  },
  medium: {
    pixelRatio: 1.5,
    octaves: 3,
    shadowSize: 1024,
    layers: true,
    glass: "fake",
    fineBump: true,
  },
  high: {
    pixelRatio: 2,
    octaves: 4,
    shadowSize: 2048,
    layers: true,
    glass: "screen",
    fineBump: true,
  },
};

// The tiers from lowest to highest
export const TIERS = ["low", "medium", "high"];

const isTier = (tier) => TIERS.includes(tier);

// Auto's thresholds, provisional (no device numbers are coming):
//   slowMs: a check is slow when the median moving interval is above it;
//   keepPace: fast when the 75th percentile is at most keepPace × the period
//     (the 10th percentile), and periodMax: the period at most this;
//   checks: fast checks in a row before stepping up; slowChecks: slow
//     checks in a row before stepping down, a tier on trial too (one slow
//     check, a brief stall, drops nothing); minIntervals: fewer change
//     nothing;
//   settleChecks: the checks, from the session's start of Auto, with a
//     verdict, or set aside while an engine runs in the tab with as many
//     moving frames as a verdict needs, after which it has settled and
//     changes nothing more that session (a trial still open then is
//     decided by the checks after)
export const AUTO = {
  slowMs: 25,
  keepPace: 1.2,
  periodMax: 17.5,
  checks: 3,
  slowChecks: 2,
  minIntervals: 30,
  settleChecks: 5,
};

// The tier in use: board3DQuality unless "auto"; then `pinned` (the test
// hook's tier) if given, else board3DAutoQuality, else "medium"
export function qualityTier(ui, pinned = null) {
  const chosen = ui && ui.board3DQuality;
  if (chosen !== "auto" && isTier(chosen)) {
    return chosen;
  }
  if (isTier(pinned)) {
    return pinned;
  }
  const remembered = ui && ui.board3DAutoQuality;
  return isTier(remembered) ? remembered : "medium";
}

// The q-th quantile of sorted values, linearly between neighbours
const quantile = (sorted, q) => {
  const at = q * (sorted.length - 1);
  const below = Math.floor(at);
  const above = Math.min(below + 1, sorted.length - 1);
  return sorted[below] + (sorted[above] - sorted[below]) * (at - below);
};

// How the moving frames' intervals (ms) went: their median, 75th
// percentile and period (10th percentile), null for none, and the verdict,
// null for fewer than AUTO.minIntervals
export function measure(intervals) {
  const list = (intervals || []).filter((value) => Number.isFinite(value));
  if (!list.length) {
    return { median: null, p75: null, period: null, verdict: null };
  }
  const sorted = [...list].sort((a, b) => a - b);
  const median = quantile(sorted, 0.5);
  const p75 = quantile(sorted, 0.75);
  const period = quantile(sorted, 0.1);
  if (list.length < AUTO.minIntervals) {
    return { median, p75, period, verdict: null };
  }
  let verdict = "between";
  if (median > AUTO.slowMs) {
    verdict = "slow";
  } else if (p75 <= AUTO.keepPace * period && period <= AUTO.periodMax) {
    verdict = "fast";
  }
  return { median, p75, period, verdict };
}

// "slow" | "fast" | "between" | null (too few)
export function judge(intervals) {
  return measure(intervals).verdict;
}

// Whether there are as many moving frames' intervals as a verdict needs
export function enough(intervals) {
  const list = (intervals || []).filter((value) => Number.isFinite(value));
  return list.length >= AUTO.minIntervals;
}

// One check of Auto, after a move settles; pure. state = { tier, streak,
// trial, refused, slow, checks } (slow and checks 0 where not given).
// While settling (fewer than AUTO.settleChecks checks): slow: streak 0,
// slow + 1, and at AUTO.slowChecks one tier down (stay at Low), slow 0,
// trial false, and the tier left, if on trial, joins `refused`; one slow
// check steps nothing down, on trial or not, and leaves a trial open. Fast:
// streak + 1; at AUTO.checks, when the next tier up exists and is not
// refused: step up, streak 0, trial true. Between: streak 0. A check that
// is not slow ends a trial, and sets slow to 0. Settled: nothing changes,
// but a trial still open is decided as above.
// A check counts toward settling when it has a verdict, or is set aside
// (`engine` true: BoardScene's, while an engine runs in the tab or the
// first after one ran) with as many intervals as a verdict needs (enough):
// that judges nothing, but counts all the same, so a session that
// analyses from its start settles on the tier it started on. ("In a row"
// counts the checks with a verdict only: one with too few intervals, or
// one set aside, comes between two slow checks without parting them, nor
// ends a trial or a run of fast ones.) `remember`: the tier to store, or null (a tier stepped down to;
// one stepped up to when its trial ends without being slow). `settled`:
// whether Auto has settled for the session, after this check.
export function autoQuality(state, intervals, { engine = false } = {}) {
  const verdict = engine ? null : judge(intervals);
  let { tier, streak, trial } = state;
  let slow = state.slow || 0;
  let checks = state.checks || 0;
  const refused = [...(state.refused || [])];
  let remember = null;
  const result = () => ({
    tier,
    streak,
    trial,
    refused,
    slow,
    checks,
    settled: checks >= AUTO.settleChecks,
    remember,
    verdict,
    ...(engine ? { engine: true } : {}),
  });
  const settled = checks >= AUTO.settleChecks;
  if (engine) {
    if (!settled && enough(intervals)) checks += 1;
    return result();
  }
  if (verdict === null || (settled && !trial)) {
    return result();
  }
  if (!settled) checks += 1;
  const index = TIERS.indexOf(tier);
  if (verdict === "slow") {
    slow += 1;
    streak = 0;
    if (slow >= AUTO.slowChecks) {
      if (trial && !refused.includes(tier)) refused.push(tier);
      if (index > 0) {
        tier = TIERS[index - 1];
        remember = tier;
      }
      slow = 0;
      trial = false;
    }
    return result();
  }
  slow = 0;
  if (trial) {
    trial = false;
    remember = tier;
  }
  if (settled) {
    return result();
  }
  if (verdict === "fast") {
    streak += 1;
    const up = TIERS[index + 1];
    if (streak >= AUTO.checks && up && !refused.includes(up)) {
      tier = up;
      streak = 0;
      trial = true;
    }
  } else {
    streak = 0;
  }
  return result();
}
