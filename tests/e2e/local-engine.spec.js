// @ts-check
// Whether an engine runs in this tab (src/store/analysis/localEngine.js,
// the store's analysis/localEngineRunning): what Auto quality leaves
// unjudged. Plain code, no page.
const { test, expect } = require("@playwright/test");
const {
  localEngineRunning,
} = require("../../src/store/analysis/localEngine.js");

// The store's analysis state with `bots` ({ id: [meta, botState] })
const stateOf = (bots) => ({
  botMetas: Object.fromEntries(
    Object.entries(bots).map(([id, [meta]]) => [id, meta])
  ),
  botStates: Object.fromEntries(
    Object.entries(bots).map(([id, [, botState]]) => [id, botState])
  ),
});
// The metas as the engines give them: Tiltak Cloud's, a network engine's
// without requiresConnect; a wasm engine's; TEI's
const CLOUD = { requiresConnect: false, concurrency: 10 };
const WASM = { requiresConnect: false, runsInTab: true };
const TEI = { requiresConnect: true };

test("an engine in a worker in this tab counts while it runs", () => {
  expect(
    localEngineRunning(stateOf({ syntaks: [WASM, { isRunning: true }] }))
  ).toBe(true);
  expect(
    localEngineRunning(stateOf({ syntaks: [WASM, { isRunning: false }] }))
  ).toBe(false);
});

test("Tiltak Cloud and TEI running do not count", () => {
  expect(
    localEngineRunning(
      stateOf({
        "tiltak-cloud": [CLOUD, { isRunning: true }],
        tei: [TEI, { isRunning: true }],
        syntaks: [WASM, { isRunning: false }],
      })
    )
  ).toBe(false);
  expect(
    localEngineRunning(
      stateOf({
        "tiltak-cloud": [CLOUD, { isRunning: true }],
        syntaks: [WASM, { isRunning: true }],
      })
    )
  ).toBe(true);
});

test("an engine with no meta in the store does not count", () => {
  expect(
    localEngineRunning({ botMetas: {}, botStates: { x: { isRunning: true } } })
  ).toBe(false);
  expect(localEngineRunning({})).toBe(false);
});

test("the Tinuë Solver's origin search counts while it searches", () => {
  expect(
    localEngineRunning(
      stateOf({
        "tinue-solver": [
          WASM,
          { isRunning: false, tinueOrigin: { searching: true, examined: 3 } },
        ],
      })
    )
  ).toBe(true);
  expect(
    localEngineRunning(
      stateOf({
        "tinue-solver": [
          WASM,
          { isRunning: false, tinueOrigin: { searching: false } },
        ],
      })
    )
  ).toBe(false);
});
