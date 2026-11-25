// @ts-check
const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");

/**
 * The app calls the game's pieces "pieces" (a flat, a wall, a capstone),
 * never "stones", so that "Stone" is free to name a material.
 */

const messages = require("../../src/i18n/en-us/index.js").default;
const usage = fs.readFileSync(
  path.join(__dirname, "../../src/i18n/en-us/usage.md"),
  "utf8"
);

const STONE = /\bstones?\b/i;
const withoutCapstones = (text) => text.replace(/[Cc]apstone/g, "");

// Every string value under `node`, with its path, skipping `skip` at the top
function strings(node, skip = [], at = []) {
  if (typeof node === "string") {
    return [[at.join("."), node]];
  }
  if (!node || typeof node !== "object") {
    return [];
  }
  return Object.keys(node)
    .filter((key) => !(at.length === 0 && skip.includes(key)))
    .flatMap((key) => strings(node[key], skip, at.concat(key)));
}

// The help text without its "### Materials" section, which names a texture
// Stone; the section runs to the next heading of level 3 or above
function usageWithoutMaterials() {
  const lines = usage.split("\n");
  const kept = [];
  let skipping = false;
  for (const line of lines) {
    const heading = line.match(/^(#{1,6})\s/);
    if (heading && heading[1].length <= 3) {
      skipping = /^###\s+Materials\s*$/.test(line);
    }
    if (!skipping) {
      kept.push(line);
    }
  }
  return kept.join("\n");
}

test("no text calls a piece a stone", () => {
  const found = strings(messages, ["materials"]).filter(([, text]) =>
    STONE.test(withoutCapstones(text))
  );
  expect(found).toEqual([]);

  const helpLines = withoutCapstones(usageWithoutMaterials())
    .split("\n")
    .filter((line) => STONE.test(line));
  expect(helpLines).toEqual([]);
});

test("the renamed labels exist", () => {
  expect(messages["Disable Piece Cycling"]).toBe("Disable Piece Cycling");
  expect(messages["Piece Border Width"]).toBe("Piece Border Width");
  expect(messages.theme.player1flat).toBe("Player 1 Flat");
  expect(messages.error["Invalid flats"]).toBe("Invalid flat count");
  expect(messages["Disable Stone Cycling"]).toBeUndefined();
  expect(messages["Stone Border Width"]).toBeUndefined();
});

// The piece colours: a theme's Capstone colour (stored as player{n}special),
// its Wall and Capstone Border; "Special" names none of them
test("no text calls a piece colour special", () => {
  const found = strings(messages).filter(([, text]) =>
    /\bspecial\b/i.test(text)
  );
  expect(found).toEqual([]);
  expect(usage.split("\n").filter((line) => /\bspecial\b/i.test(line))).toEqual(
    []
  );
  [1, 2].forEach((n) => {
    expect(messages.theme[`player${n}flat`]).toBe(`Player ${n} Flat`);
    expect(messages.theme[`player${n}wall`]).toBe(`Player ${n} Wall`);
    expect(messages.theme[`player${n}special`]).toBe(`Player ${n} Capstone`);
    expect(messages.theme[`player${n}border`]).toBe(`Player ${n} Border`);
    expect(messages.theme[`player${n}capborder`]).toBe(
      `Player ${n} Capstone Border`
    );
  });
});
