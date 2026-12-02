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

  test("slow steps down at once, and stays at Low", () => {
    const down = autoQuality(fresh(), slow);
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
    expect(autoQuality(fresh("low"), slow)).toMatchObject({
      tier: "low",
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
    expect(autoQuality(trial, slow)).toMatchObject({
      tier: "medium",
      refused: ["high"],
      trial: false,
      remember: "medium",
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
    expect(autoQuality(fresh("high"), slow)).toMatchObject({
      tier: "medium",
      refused: [],
      remember: "medium",
    });
  });
});
