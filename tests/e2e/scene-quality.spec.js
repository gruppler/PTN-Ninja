// @ts-check
// Quality (src/utils/quality.js): the tier in use, and Auto's checks, as
// plain code, no page
const { test, expect } = require("@playwright/test");
const {
  AUTO,
  QUALITY,
  autoQuality,
  judge,
  qualityTier,
} = require("../../src/utils/quality.js");

test("the tiers", () => {
  expect(Object.keys(QUALITY)).toEqual(["low", "medium", "high"]);
  expect(QUALITY.medium).toEqual({
    pixelRatio: 1.5,
    octaves: 3,
    shadowSize: 1024,
    layers: true,
    glass: "fake",
    // (the bump shaded pixel by pixel: task 32)
    fineBump: true,
  });
  expect(AUTO.minIntervals).toBe(30);
});

test("the tier in use", () => {
  expect(
    qualityTier({ board3DQuality: "auto", board3DAutoQuality: null })
  ).toBe("medium");
  expect(
    qualityTier({ board3DQuality: "auto", board3DAutoQuality: "low" })
  ).toBe("low");
  expect(
    qualityTier({ board3DQuality: "auto", board3DAutoQuality: "low" }, "high")
  ).toBe("high");
  expect(
    qualityTier({ board3DQuality: "high", board3DAutoQuality: "low" })
  ).toBe("high");
  expect(
    qualityTier({ board3DQuality: "high", board3DAutoQuality: "low" }, "low")
  ).toBe("high");
});

const repeat = (n, value) => new Array(n).fill(value);

test("a check judges whether moving frames keep pace", () => {
  expect(judge(repeat(30, 16.7))).toBe("fast");
  expect(judge(repeat(30, 8.3))).toBe("fast");
  expect(judge([...repeat(27, 16.7), ...repeat(3, 33.4)])).toBe("fast");
  expect(judge([...repeat(16, 16.7), ...repeat(14, 33.4)])).toBe("between");
  expect(judge(repeat(30, 20))).toBe("between");
  expect(judge(repeat(30, 30))).toBe("slow");
  expect(judge(repeat(29, 30))).toBe(null);
});

test.describe("Auto's step", () => {
  const fast = repeat(30, 16.7);
  const slow = repeat(30, 30);
  const mid = repeat(30, 20);
  const fresh = (tier = "medium") => ({
    tier,
    streak: 0,
    trial: false,
    refused: [],
  });
  // Each check in turn from `state`: the last result
  const run = (state, checks) =>
    checks.reduce((s, intervals) => autoQuality(s, intervals), state);

  test("two slow checks in a row step down, and Low stays", () => {
    const one = autoQuality(fresh(), slow);
    expect(one).toMatchObject({ tier: "medium", remember: null });
    expect(one.verdict).toBe("slow");
    const down = autoQuality(one, slow);
    expect(down).toMatchObject({ tier: "low", remember: "low" });
    expect(down.verdict).toBe("slow");
    const few = autoQuality(fresh(), repeat(29, 30));
    expect(few).toMatchObject({
      tier: "medium",
      streak: 0,
      trial: false,
      refused: [],
      remember: null,
    });
    expect(few.verdict).toBe(null);
    expect(run(fresh("low"), [slow, slow])).toMatchObject({
      tier: "low",
      remember: null,
    });
  });

  test("one slow check between others steps nothing down", () => {
    expect(run(fresh(), [slow, mid, slow])).toMatchObject({
      tier: "medium",
      remember: null,
    });
    expect(run(fresh(), [slow, fast, slow])).toMatchObject({
      tier: "medium",
      remember: null,
    });
  });

  test("three fast checks step up, on trial", () => {
    const one = autoQuality(fresh(), fast);
    expect(one).toMatchObject({ tier: "medium", streak: 1, remember: null });
    const two = autoQuality(one, fast);
    expect(two).toMatchObject({ tier: "medium", streak: 2, remember: null });
    const three = autoQuality(two, fast);
    expect(three).toMatchObject({
      tier: "high",
      streak: 0,
      trial: true,
      remember: null,
    });
  });

  test("a check between starts the count again", () => {
    expect(run(fresh(), [fast, fast, mid, fast])).toMatchObject({
      tier: "medium",
      streak: 1,
    });
  });

  test("a trial kept is remembered; one failed is refused", () => {
    const trial = run(fresh(), [fast, fast, fast]);
    expect(autoQuality(trial, mid)).toMatchObject({
      tier: "high",
      trial: false,
      remember: "high",
    });
    expect(run(trial, [slow, slow])).toMatchObject({
      tier: "medium",
      refused: ["high"],
      trial: false,
      remember: "medium",
    });
  });

  test("a trial steps back down only after AUTO.slowChecks slow checks in a row", () => {
    const trial = run(fresh(), [fast, fast, fast]);
    // Each slow check short of AUTO.slowChecks leaves the trial open
    let state = trial;
    for (let i = 1; i < AUTO.slowChecks; i++) {
      state = autoQuality(state, slow);
      expect(state).toMatchObject({
        tier: "high",
        trial: true,
        refused: [],
        slow: i,
        remember: null,
      });
      expect(state.verdict).toBe("slow");
    }
    expect(autoQuality(state, slow)).toMatchObject({
      tier: "medium",
      trial: false,
      refused: ["high"],
      slow: 0,
      remember: "medium",
    });
    const one = autoQuality(trial, slow);
    // (one slow check, a brief stall, then one that is not: the trial holds)
    expect(autoQuality(one, mid)).toMatchObject({
      tier: "high",
      trial: false,
      refused: [],
      slow: 0,
      remember: "high",
    });
  });

  test("a refused tier is not tried again", () => {
    const state = { ...fresh(), refused: ["high"] };
    expect(run(state, [fast, fast, fast])).toMatchObject({
      tier: "medium",
      remember: null,
    });
  });

  test("from Low, up to Medium on trial, then kept", () => {
    const trial = run(fresh("low"), [fast, fast, fast]);
    expect(trial).toMatchObject({ tier: "medium", trial: true });
    expect(autoQuality(trial, mid)).toMatchObject({ remember: "medium" });
  });

  test("slow at a tier held steps down without refusing it", () => {
    expect(run(fresh("high"), [slow, slow])).toMatchObject({
      tier: "medium",
      refused: [],
      remember: "medium",
    });
  });
});

test.describe("Auto settles", () => {
  const fast = repeat(30, 16.7);
  const slow = repeat(30, 30);
  const mid = repeat(30, 20);
  const fresh = (tier = "medium") => ({
    tier,
    streak: 0,
    trial: false,
    refused: [],
  });
  const run = (state, checks) =>
    checks.reduce((s, intervals) => autoQuality(s, intervals), state);
  const settled = (tier = "medium") =>
    run(fresh(tier), repeat(AUTO.settleChecks, mid));

  test("after AUTO.settleChecks checks with a verdict", () => {
    expect(AUTO.settleChecks).toBe(5);
    expect(AUTO.slowChecks).toBe(2);
    const four = run(fresh(), repeat(AUTO.settleChecks - 1, mid));
    expect(four).toMatchObject({ settled: false, checks: 4 });
    // (too few intervals: no verdict, not counted)
    const unjudged = run(four, repeat(3, repeat(29, 20)));
    expect(unjudged).toMatchObject({ settled: false, checks: 4 });
    expect(autoQuality(four, mid)).toMatchObject({ settled: true, checks: 5 });
  });

  test("once settled, slow checks step nothing down", () => {
    const after = run(settled(), repeat(20, slow));
    expect(after).toMatchObject({
      tier: "medium",
      remember: null,
      settled: true,
    });
    expect(after.verdict).toBe("slow");
  });

  test("once settled, fast checks step nothing up", () => {
    const after = run(settled("low"), repeat(20, fast));
    expect(after).toMatchObject({
      tier: "low",
      trial: false,
      remember: null,
      settled: true,
    });
  });

  test("while settling, slow checks still step down", () => {
    const down = run(fresh(), [mid, mid, mid, slow, slow]);
    expect(down).toMatchObject({ tier: "low", remember: "low", settled: true });
    // (one slow check as settling ends steps nothing down)
    expect(run(fresh(), [mid, mid, mid, mid, slow, slow])).toMatchObject({
      tier: "medium",
      remember: null,
    });
  });

  test("a trial open as settling ends is decided by the checks after it", () => {
    const trial = run(fresh(), [mid, mid, fast, fast, fast]);
    expect(trial).toMatchObject({ tier: "high", trial: true, settled: true });
    expect(autoQuality(trial, mid)).toMatchObject({
      tier: "high",
      trial: false,
      remember: "high",
    });
    expect(autoQuality(trial, slow)).toMatchObject({
      tier: "high",
      trial: true,
      remember: null,
      settled: true,
    });
    const failed = run(trial, [slow, slow]);
    expect(failed).toMatchObject({
      tier: "medium",
      trial: false,
      refused: ["high"],
      remember: "medium",
    });
    expect(run(failed, repeat(5, fast))).toMatchObject({
      tier: "medium",
      trial: false,
      remember: null,
    });
    expect(run(failed, repeat(5, slow))).toMatchObject({
      tier: "medium",
      remember: null,
    });
  });
});

test.describe("Auto with an engine in the tab", () => {
  const fast = repeat(30, 16.7);
  const slow = repeat(30, 30);
  const mid = repeat(30, 20);
  const fresh = (tier = "medium") => ({
    tier,
    streak: 0,
    trial: false,
    refused: [],
  });
  const run = (state, checks) =>
    checks.reduce((s, intervals) => autoQuality(s, intervals), state);
  // A check set aside because an engine runs in the tab
  const aside = (state, intervals = slow) =>
    autoQuality(state, intervals, { engine: true });

  test("a check set aside judges nothing", () => {
    const one = aside(fresh());
    expect(one).toMatchObject({
      tier: "medium",
      streak: 0,
      trial: false,
      refused: [],
      slow: 0,
      checks: 1,
      settled: false,
      remember: null,
      verdict: null,
      engine: true,
    });
    // (nor parts two slow checks, nor ends a trial or a run of fast ones)
    expect(aside(aside(fresh()), fast)).toMatchObject({ streak: 0 });
    expect(autoQuality(aside(autoQuality(fresh(), slow)), slow)).toMatchObject({
      tier: "low",
      remember: "low",
    });
    const trial = run(fresh(), [fast, fast, fast]);
    expect(aside(trial)).toMatchObject({ tier: "high", trial: true });
    expect(run(aside(run(fresh(), [fast, fast])), [fast])).toMatchObject({
      tier: "high",
      trial: true,
    });
  });

  test("checks set aside count toward settling", () => {
    let state = fresh();
    for (let i = 1; i <= AUTO.settleChecks; i++) {
      state = aside(state);
      expect(state).toMatchObject({
        tier: "medium",
        checks: i,
        settled: i >= AUTO.settleChecks,
        remember: null,
      });
    }
    // Settled on the tier it started on: a later run of slow checks, or of
    // fast ones, changes nothing
    expect(run(state, repeat(20, slow))).toMatchObject({
      tier: "medium",
      trial: false,
      remember: null,
      settled: true,
    });
    expect(run(state, repeat(20, fast))).toMatchObject({
      tier: "medium",
      trial: false,
      remember: null,
      settled: true,
    });
    // Some set aside, the rest judged: five in all
    const mixed = run(aside(aside(fresh())), [mid, mid, mid]);
    expect(mixed).toMatchObject({ checks: 5, settled: true });
    expect(run(mixed, [slow, slow])).toMatchObject({
      tier: "medium",
      remember: null,
    });
  });

  test("a check set aside counts only with as many moving frames as a verdict needs", () => {
    const short = repeat(AUTO.minIntervals - 1, 30);
    const full = repeat(AUTO.minIntervals, 30);
    let state = fresh();
    for (let i = 0; i < 2 * AUTO.settleChecks; i++) {
      state = aside(state, short);
      expect(state).toMatchObject({
        tier: "medium",
        checks: 0,
        settled: false,
        verdict: null,
        engine: true,
      });
    }
    expect(aside(fresh(), [])).toMatchObject({ checks: 0, engine: true });
    for (let i = 1; i <= AUTO.settleChecks; i++) {
      state = aside(state, full);
      expect(state).toMatchObject({
        checks: i,
        settled: i >= AUTO.settleChecks,
        engine: true,
      });
    }
    // (not settled after the short ones: slow checks step down after them)
    expect(
      run(aside(aside(fresh(), short), short), [slow, slow])
    ).toMatchObject({ tier: "low", remember: "low", checks: 2 });
  });
});
