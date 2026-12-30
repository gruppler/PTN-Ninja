// Unit tests for the notes that go with a move to takBot. Run: yarn test:unit
import { test } from "node:test";
import assert from "node:assert/strict";

import { plyWithNotes } from "../../src/Game/plyNotes.js";

test("notes follow the move, with no braces or line breaks of their own", () => {
  assert.equal(
    plyWithNotes("a1'", ["nice", "a {b}\nc"]),
    "a1' {nice} {a (b) c}"
  );
});

test("a move without notes is the move alone", () => {
  assert.equal(plyWithNotes("a1", []), "a1");
  assert.equal(plyWithNotes("a1"), "a1");
});

test("an empty note is skipped", () => {
  assert.equal(plyWithNotes("a1", ["", " \n ", " ok "]), "a1 {ok}");
});

test("a note that would pass the limit is left out, with those after it", () => {
  // "a1 {" and "}" around 495 characters make 500
  const fits = "x".repeat(495);
  assert.equal(plyWithNotes("a1", [fits]), `a1 {${fits}}`);
  assert.equal(plyWithNotes("a1", [fits + "x", "short"]), "a1");
  assert.equal(plyWithNotes("a1", ["one", fits, "two"]), "a1 {one}");
  assert.equal(plyWithNotes("a1", ["one", "two"], 9), "a1 {one}");
});
