import Vue from "vue";
import changelog from "../changelog.json";
import { buildUnreleasedRelease } from "./unreleasedChangelog";

// Current app version, injected at build time from package.json via
// quasar.conf.js (buildEnv.APP_VERSION). Falls back to INITIAL_VERSION so the app
// never crashes if the env var is somehow missing.
export const INITIAL_VERSION = "3.5.5";
export const APP_VERSION = process.env.APP_VERSION || INITIAL_VERSION;

// Visual metadata for each change type (icon + Quasar color), keyed by the
// `type` field stored on each change entry. Mirrors the Keep a Changelog
// vocabulary.
export const CHANGE_TYPES = {
  added: { label: "Added", icon: "add" },
  changed: { label: "Changed", icon: "edit" },
  fixed: { label: "Fixed", icon: "bug" },
  removed: { label: "Removed", icon: "delete" },
};

// Parse a dotted version string ("1.2.3") into a numeric array. Non-numeric
// segments become 0 so comparisons never throw.
export function parseVersion(version) {
  return String(version || "0")
    .split(".")
    .map((segment) => parseInt(segment, 10) || 0);
}

// Compare two version strings. Returns -1 if a < b, 1 if a > b, 0 if equal.
export function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  const length = Math.max(pa.length, pb.length);
  for (let i = 0; i < length; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) {
      return diff < 0 ? -1 : 1;
    }
  }
  return 0;
}

// True when `version` is strictly newer than `sinceVersion`. A missing
// `sinceVersion` (first-ever load) treats every release as new.
export function isVersionNewerThan(version, sinceVersion) {
  if (!sinceVersion) return true;
  return compareVersions(version, sinceVersion) > 0;
}

// All releases, newest first, defensively normalized.
export function getReleases() {
  const releases = (changelog && changelog.releases) || [];
  return [...releases].sort((a, b) => compareVersions(b.version, a.version));
}

// The entries waiting in changelog/unreleased/, shown as one release at the top
// of What's New. Bundled only when SHOW_UNRELEASED is set at build time (on the
// dev server and in debug builds, see quasar.conf.js): the build swaps
// process.env.SHOW_UNRELEASED for a literal, so a release build sees
// `if (false)` and webpack never adds the require.context or the files.
const unreleasedState = Vue.observable({ entries: [] });

if (process.env.SHOW_UNRELEASED) {
  const loadUnreleased = () => {
    const context = require.context(
      "../../changelog/unreleased",
      false,
      /\.json$/
    );
    unreleasedState.entries = context
      .keys()
      .sort()
      .map((key) => context(key));
    return context;
  };
  const context = loadUnreleased();
  // The dev server re-runs this when an entry is added, edited or removed, and
  // the reactive state carries the change into the open dialog.
  if (module.hot) {
    module.hot.accept(context.id, loadUnreleased);
  }
}

// The unreleased entries as one release labelled with the version the next
// collect would give them, or null. Kept out of getReleases()/getChangelog()
// so the menu badge and the after-update popup only ever see real releases.
export function getUnreleasedRelease() {
  return buildUnreleasedRelease(unreleasedState.entries, APP_VERSION);
}

// The version to show and report: with the unreleased changes in the build,
// the one they will be released as. APP_VERSION stays what is recorded as
// seen, so that the release still counts as new.
export function getShownVersion() {
  const unreleased = getUnreleasedRelease();
  return unreleased ? unreleased.version : APP_VERSION;
}

export const LAST_SEEN_STORAGE_KEY = "changelog.lastSeenVersion";

// getItem returns null for a missing key rather than throwing. A default
// parameter only fills in for undefined, so that null used to reach
// isVersionNewerThan, which reads a falsy `sinceVersion` as "never seen
// anything" and marked every release new. Anything falsy means no record,
// which INITIAL_VERSION is the floor for.
function resolveLastSeenVersion(lastSeenVersion) {
  return lastSeenVersion || INITIAL_VERSION;
}

// What storage says right now. Reactive, so marking a version seen clears the
// menu badge without waiting for something else to re-render.
const storedState = Vue.observable({ lastSeenVersion: null });
let storedLoaded = false;

export function getLastSeenVersion() {
  if (!storedLoaded) {
    storedLoaded = true;
    try {
      storedState.lastSeenVersion = window.localStorage.getItem(
        LAST_SEEN_STORAGE_KEY
      );
    } catch {
      storedState.lastSeenVersion = null;
    }
  }
  return resolveLastSeenVersion(storedState.lastSeenVersion);
}

// What storage said when this page loaded, held for the session.
//
// The changelog dialog marks the running version as seen the moment it opens,
// so reading storage again on a later open would collapse the "New since your
// last update" split while the user is still reading it. Pinning the value
// per page load keeps the split until a refresh, which is the point at which
// the user has genuinely moved on from the release.
let sessionLastSeenVersion = null;

export function getSessionLastSeenVersion() {
  if (sessionLastSeenVersion === null) {
    sessionLastSeenVersion = getLastSeenVersion();
  }
  return sessionLastSeenVersion;
}

// Record the running version as seen. Pins the session value first, so the
// caller that triggered this still sees the pre-update split.
export function markVersionSeen() {
  getSessionLastSeenVersion();
  storedState.lastSeenVersion = APP_VERSION;
  try {
    window.localStorage.setItem(LAST_SEEN_STORAGE_KEY, APP_VERSION);
  } catch {
    // Ignore: storage is a nicety, not critical.
  }
}

// True once any version has been recorded as seen. A fresh install has no
// record, which is why INITIAL_VERSION stands in as the floor everywhere else.
export function hasSeenAnyVersion() {
  getLastSeenVersion();
  return Boolean(storedState.lastSeenVersion);
}

// Build the changelog, annotating each release with `isNew` (unseen relative
// to `lastSeenVersion`).
export function getChangelog({ lastSeenVersion } = {}) {
  const since = resolveLastSeenVersion(lastSeenVersion);
  return getReleases().map((release) => ({
    ...release,
    isNew: isVersionNewerThan(release.version, since),
  }));
}

// True when there is at least one unseen release. Drives the auto-open dialog
// and the menu badge.
export function hasUnseenChanges({ lastSeenVersion } = {}) {
  return getChangelog({ lastSeenVersion }).some((release) => release.isNew);
}

// Whether this load followed an update whose notes the user hasn't seen.
// Called once on startup, with the ui/showChangelogAfterUpdate preference.
export function shouldShowChangelogAfterUpdate({ showAfterUpdate } = {}) {
  if (!hasSeenAnyVersion()) {
    // Nothing to compare against, so record the running version rather than
    // greeting a first-time visitor with a changelog. The next update is then
    // the first one that can open it.
    markVersionSeen();
    return false;
  }
  // The watermark is deliberately left alone while the preference is off, so
  // the menu badge still reports what's unread.
  return (
    Boolean(showAfterUpdate) &&
    hasUnseenChanges({ lastSeenVersion: getLastSeenVersion() })
  );
}
