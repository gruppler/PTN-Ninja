// Whether an engine that runs in this tab is at work (the analysis store's
// localEngineRunning getter): one whose meta says it runs here, in a worker
// (`runsInTab`, the wasm engines and the Tinuë Solver; not TEI or Tiltak
// Cloud, reached over the network), analysing (`isRunning`) or, for the
// Tinuë Solver, searching for a tinuë's origin. Its work loads the device as
// the board draws. Plain code, with no imports, for the tests to call.
export const localEngineRunning = (state) => {
  const states = (state && state.botStates) || {};
  const metas = (state && state.botMetas) || {};
  return Object.keys(states).some((botID) => {
    const botState = states[botID];
    const meta = metas[botID];
    if (!botState || !meta || !meta.runsInTab) return false;
    return Boolean(
      botState.isRunning ||
        (botState.tinueOrigin && botState.tinueOrigin.searching)
    );
  });
};
