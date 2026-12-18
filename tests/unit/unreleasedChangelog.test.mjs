// Unit tests for the What's New "Unreleased" release. Run: yarn test:unit
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  bumpVersion,
  largestBump,
  buildUnreleasedRelease,
} from "../../src/utils/unreleasedChangelog.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

const entry = (bump, ...changes) => ({
  bump,
  changes: changes.map(([type, description]) => ({ type, description })),
});

test("bumpVersion matches the collect script", () => {
  assert.equal(bumpVersion("3.8.2", "patch"), "3.8.3");
  assert.equal(bumpVersion("3.8.2", "minor"), "3.9.0");
  assert.equal(bumpVersion("3.8.2", "major"), "4.0.0");
  assert.equal(bumpVersion("3.8", "patch"), "3.8.1");
});

test("largestBump picks the biggest, defaulting to patch", () => {
  assert.equal(largestBump([]), "patch");
  assert.equal(largestBump([{ bump: "patch" }, { bump: "minor" }]), "minor");
  assert.equal(
    largestBump([{ bump: "minor" }, { bump: "MAJOR" }, { bump: "patch" }]),
    "major"
  );
  assert.equal(largestBump([{ bump: "huge" }, {}]), "patch");
});

test("no entries means no release", () => {
  assert.equal(buildUnreleasedRelease([], "3.8.2"), null);
  assert.equal(buildUnreleasedRelease(undefined, "3.8.2"), null);
  assert.equal(buildUnreleasedRelease([{ bump: "minor" }], "3.8.2"), null);
});

test("entries merge into one release at the next version", () => {
  const release = buildUnreleasedRelease(
    [
      entry("patch", ["fixed", "Fix A"], ["added", "Add B"]),
      entry("minor", ["removed", "Drop C"], ["changed", "Tweak D"]),
      entry("patch", ["added", "Add E"], ["fixed", "Fix F"]),
    ],
    "3.8.2"
  );
  assert.deepEqual(release, {
    version: "3.9.0",
    bump: "minor",
    unreleased: true,
    changes: [
      { type: "added", description: "Add B" },
      { type: "added", description: "Add E" },
      { type: "changed", description: "Tweak D" },
      { type: "fixed", description: "Fix A" },
      { type: "fixed", description: "Fix F" },
      { type: "removed", description: "Drop C" },
    ],
  });
});

test("the waiting entry files all build into a release", () => {
  const dir = join(root, "changelog/unreleased");
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort();
  const entries = files.map((name) =>
    JSON.parse(readFileSync(join(dir, name), "utf-8"))
  );
  const release = buildUnreleasedRelease(entries, "1.0.0");
  if (!files.length) {
    assert.equal(release, null);
    return;
  }
  const total = entries.reduce((sum, e) => sum + e.changes.length, 0);
  assert.equal(release.changes.length, total);
  assert.match(release.version, /^\d+\.\d+\.\d+$/);
});
