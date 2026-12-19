// Unit tests for the PTN tokenizer behind the editor. Run: yarn test:unit
import { test } from "node:test";
import assert from "node:assert/strict";

import { tokenize } from "../../src/utils/ptnTokens.js";

const types = (text, options) =>
  tokenize(text, options).tokens.map((t) => [text.slice(t.from, t.to), t.type]);

test("a stack move splits into its parts", () => {
  assert.deepEqual(types("3c4-12*"), [
    ["3", "count"],
    ["c4", "square"],
    ["-", "direction"],
    ["12", "drops"],
    ["*", "wallSmash"],
  ]);
});
test("a placement with a special piece and a mark", () => {
  assert.deepEqual(types("Sb3'"), [
    ["S", "special"],
    ["b3", "square"],
    ["'", "evaluation"],
  ]);
  assert.deepEqual(tokenize("1. a1 Sb3'").plies[1], {
    from: 6,
    to: 10,
    color: 1,
  });
});
test("line numbers, passes and results", () => {
  assert.deepEqual(types("12. -- a1 R-0"), [
    ["12.", "linenum"],
    ["--", "nop"],
    ["a1", "square"],
    ["R", "resultRoad"],
    ["-", "resultDash"],
    ["0", "resultLoss"],
  ]);
  assert.deepEqual(
    types("1/2-1/2").map((t) => t[1]),
    ["resultDraw", "resultDash", "resultDraw"]
  );
});
test("header tags", () => {
  assert.deepEqual(types('[Size "6"]'), [
    ["[", "tagBracket"],
    ["Size", "tagName"],
    ['"6"', "tagValue"],
    ["]", "tagBracket"],
  ]);
});
test("what the parser would reject is invalid", () => {
  assert.deepEqual(types("1. a1 xyz a9 b2"), [
    ["1.", "linenum"],
    ["a1", "square"],
    ["xyz", "invalid"],
    ["a9", "invalid"],
    ["b2", "square"],
  ]);
});
test("ply colours follow the opening swap", () => {
  const colors = (text, options) =>
    tokenize(text, options).plies.map((p) => p.color);
  assert.deepEqual(colors("1. a1 f6 2. c3 d4"), [2, 1, 1, 2]);
  assert.deepEqual(
    colors("1. a1 f6 2. c3 d4", { openingSwap: false }),
    [1, 2, 1, 2]
  );
  assert.deepEqual(colors('[Opening "no-swap"]\n1. a1 f6'), [1, 2]);
  assert.deepEqual(colors("5. -- c3 6. d4"), [2, 1]);
  assert.deepEqual(colors("a1 f6 c3 d4"), [2, 1, 1, 2]);
});
test("a new game's header starts the colours over", () => {
  const text = '[Opening "no-swap"]\n1. a1 f6\n\n[Size "5"]\n1. a1 b1';
  assert.deepEqual(
    tokenize(text).plies.map((p) => p.color),
    [1, 2, 2, 1]
  );
});
test("notes: analysis, a person's, drawn", () => {
  const text =
    "1. a1 {+0.4 pv> f6 c3} f6 {* good} {draw: c3=#8bc34a} {@2:15: hi}";
  const { notes, tokens } = tokenize(text);
  assert.deepEqual(
    notes.map((n) => n.kind),
    ["analysis", "user", "draw", "analysis"]
  );
  assert.deepEqual(notes[0], {
    from: 6,
    to: 22,
    inner: { from: 7, to: 21 },
    kind: "analysis",
  });
  assert.equal(tokens.filter((t) => t.type === "userNote").length, 1);
  assert.equal(
    text.slice(
      ...Object.values(tokens.find((t) => t.type === "noteMeta")).slice(0, 2)
    ),
    "@2:15:"
  );
  // plies inside notes aren't plies
  assert.equal(tokenize(text).plies.length, 2);
});
test("an unclosed note runs to the end, across lines", () => {
  const text = "1. a1 {never\nclosed 2. b2";
  const { notes, plies } = tokenize(text);
  assert.deepEqual(notes, [
    {
      from: 6,
      to: text.length,
      inner: { from: 7, to: text.length },
      kind: "analysis",
    },
  ]);
  assert.equal(plies.length, 1);
});
test("tokens are in order and never overlap", () => {
  const { tokens } = tokenize(
    '[Size "6"]\n\n1. a1 {x} Cb2?! 2. 2b2>11 xyz F-0 }{ ['
  );
  tokens.forEach((t, i) => {
    assert.ok(t.to > t.from);
    if (i) assert.ok(t.from >= tokens[i - 1].to);
  });
});
test("a large game tokenizes quickly", () => {
  const text =
    "1. a1 {+0.4/12 pv> f6 c3 d4 c4 d3 Cd2 1234 nodes} f6 {-0.2 pv> c3 d4}\n".repeat(
      3000
    );
  assert.ok(text.length > 200000);
  const start = performance.now();
  tokenize(text);
  assert.ok(performance.now() - start < 200);
});
test("a note on its own after a blank line, before a line number, is a branch name", () => {
  const text = "1. a1 b2\n\n{my branch}\n1. c3";
  const { notes, tokens } = tokenize(text);
  assert.equal(notes[0].kind, "branch");
  assert.ok(
    tokens.some(
      (t) => t.type === "branchName" && text.slice(t.from, t.to) === "my branch"
    )
  );
  assert.equal(
    tokenize("1. a1 b2\r\n\r\n{b}\r\n1. c3").notes[0].kind,
    "branch"
  );
});
test("a note mid-line, or without a blank line or a line number, stays analysis", () => {
  assert.equal(tokenize("1. a1 {x} b2").notes[0].kind, "analysis");
  assert.equal(tokenize("1. a1 b2\n{x}\n1. c3").notes[0].kind, "analysis");
  assert.equal(tokenize("1. a1 b2\n\n{x} c3").notes[0].kind, "analysis");
  // Before any ply it is a comment too
  assert.equal(tokenize("\n\n{x}\n1. a1").notes[0].kind, "analysis");
});
test("an unclosed note runs to the next } or the end", () => {
  const text = "1. a1 {x 2. b2 {y} c3";
  const { notes, plies } = tokenize(text);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].from, 6);
  assert.equal(notes[0].to, text.indexOf("}") + 1);
  assert.equal(
    text.slice(notes[0].inner.from, notes[0].inner.to),
    "x 2. b2 {y"
  );
  assert.equal(plies.length, 2); // a1 and c3
});
