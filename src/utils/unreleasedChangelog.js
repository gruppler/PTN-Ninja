// Turns the waiting entries in changelog/unreleased/ into one release, the way
// `yarn changelog:collect` (scripts/changelog.mjs, combineEntries) will: the
// largest bump among the entries sets the next version, and the changes run
// added → changed → fixed → removed. Kept free of Vue and webpack so it can be
// unit tested with plain Node.

export const BUMPS = ["patch", "minor", "major"];
const CHANGE_ORDER = ["added", "changed", "fixed", "removed"];

function parseVersion(version) {
  return String(version || "0")
    .split(".")
    .map((segment) => parseInt(segment, 10) || 0);
}

export function bumpVersion(current, type) {
  const [major = 0, minor = 0, patch = 0] = parseVersion(current);
  if (type === "major") return `${major + 1}.0.0`;
  if (type === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

// Largest bump among the entries; anything unrecognized counts as patch.
export function largestBump(entries) {
  return entries.reduce((largest, entry) => {
    const bump = String((entry && entry.bump) || "").toLowerCase();
    return BUMPS.indexOf(bump) > BUMPS.indexOf(largest) ? bump : largest;
  }, "patch");
}

// One release from the entries, or null when none wait. `entries` are in the
// order they should list in (the collect script uses the order they landed in
// git, which the browser can't see, so callers pass them sorted by name).
// `currentVersion` is the running version, which package.json and therefore
// the collect script start from.
export function buildUnreleasedRelease(entries, currentVersion) {
  const valid = (entries || []).filter(
    (entry) => entry && Array.isArray(entry.changes) && entry.changes.length
  );
  if (!valid.length) return null;
  const rank = (change) => {
    const index = CHANGE_ORDER.indexOf(change.type);
    return index === -1 ? CHANGE_ORDER.length : index;
  };
  const bump = largestBump(valid);
  return {
    version: bumpVersion(currentVersion, bump),
    bump,
    unreleased: true,
    changes: valid
      .flatMap((entry) => entry.changes)
      .filter((change) => change && change.description)
      .map((change) => ({ type: change.type, description: change.description }))
      // Array.prototype.sort is stable, so each type keeps the entries' order.
      .sort((a, b) => rank(a) - rank(b)),
  };
}
