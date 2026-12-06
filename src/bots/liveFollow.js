// Pure helpers for following the end of a line: the main line of a game
// (live or not) or any of its branches. Kept free of
// store and bot references so the rules live in one place and the bot,
// its store watcher and the sweep all agree on what "the live frontier" is.

// The main line's plies, in the order the game holds them (by ID), without
// a placeholder for a first move skipped. One rule for every reader of "the
// main line" in a live game: the store's getters, the PlayTak sync and the
// bot.
export function getMainlinePlies(plies) {
  return (plies || []).filter((p) => p && !p.branch && p.text !== "--");
}

// Where a board stands against the position the players of a live game have
// reached, given the main line and how many of its plies they have played:
// "at" it, "ahead" among the spectator's own moves past it, "behind" it, or
// "elsewhere" in a branch. The position after a ply is the ply, done, or the
// next ply, not done, so either one is "at" the last synced ply; with no ply
// (the start), the board is "at" it only before the first move.
export function getLiveFrontierPlace(mainline, synced, plyID, plyIsDone) {
  if (plyID === null || plyID === undefined) {
    return synced ? "behind" : "at";
  }
  const index = mainline.findIndex((p) => p.id === plyID);
  if (index < 0) {
    return "elsewhere";
  }
  const reached = plyIsDone ? index + 1 : index;
  return reached === synced ? "at" : reached > synced ? "ahead" : "behind";
}

// Main-line ply IDs in order. For live PlayTak games the main line is
// capped to the server-synced count, so speculative spectator moves at the
// tip are never treated as a player's move. Returns null when there is
// nothing to follow: no plies, or fewer main-line plies than the cap.
export function getSyncedMainlinePlyIDs(plies, config) {
  if (!plies || !plies.length) return null;
  const syncedCap =
    config && config.playtakLive
      ? Math.max(0, parseInt(config.playtakSyncedMainline, 10) || 0)
      : Infinity;
  const ids = [];
  for (let i = 0; i < plies.length; i++) {
    const p = plies[i];
    if (p && !p.branch && p.text !== "--") {
      ids.push(p.id);
      if (ids.length >= syncedCap) break;
    }
  }
  if (syncedCap !== Infinity && ids.length < syncedCap) return null;
  return ids;
}

// The ply IDs of one branch's own line, in order: the main line (capped as
// above) for no branch, otherwise the plies that belong to the named branch.
// Returns null when there is nothing to follow.
export function getLinePlyIDs(plies, config, branch) {
  if (!branch) return getSyncedMainlinePlyIDs(plies, config);
  if (!plies || !plies.length) return null;
  const ids = [];
  for (let i = 0; i < plies.length; i++) {
    const p = plies[i];
    if (p && p.branch === branch && p.text !== "--") {
      ids.push(p.id);
    }
  }
  return ids.length ? ids : null;
}

// A key that changes whenever the last ply of any line does: its ID and its
// position, since a deleted ply's ID can be reused by a different move.
export function getLineTipsKey(plies, config) {
  if (!plies || !plies.length) return null;
  const tips = {};
  for (let i = 0; i < plies.length; i++) {
    const p = plies[i];
    if (p && p.branch && p.text !== "--") {
      tips[p.branch] = p;
    }
  }
  const mainline = getSyncedMainlinePlyIDs(plies, config);
  if (mainline && mainline.length) {
    tips[""] = plies[mainline[mainline.length - 1]];
  }
  const keys = Object.keys(tips);
  if (!keys.length) return null;
  return keys
    .sort()
    .map((branch) => {
      const p = tips[branch];
      return `${branch}\t${p ? p.id : ""}:${p ? p.tpsAfter : ""}`;
    })
    .join("\n");
}

// The plies of a line a following lock still has to visit: everything after
// `anchorID` up to and including `endID`. One watcher callback can cover
// several plies (a reconnect burst), so this fills the gap rather than
// trusting that plies arrive one at a time.
export function getPlyIDsToQueue(mainlineIDs, anchorID, endID) {
  const endIndex = mainlineIDs.indexOf(endID);
  if (endIndex < 0) return [];
  const anchorIndex = anchorID == null ? -1 : mainlineIDs.indexOf(anchorID);
  if (anchorIndex < 0) return [endID];
  return mainlineIDs.slice(anchorIndex + 1, endIndex + 1);
}

// A following lock moves on when something is waiting and the current
// position is done with: it has had its minimum search, or the engine has
// stopped on its own and nothing more is coming for it.
export function shouldAdvanceLiveLock({
  queueLength,
  engineIdle,
  meetsMinimum,
}) {
  return queueLength > 0 && (engineIdle || meetsMinimum);
}
