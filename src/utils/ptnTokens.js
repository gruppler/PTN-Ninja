// A PTN tokenizer for the editor: one pass, sticky regexes, no imports.
// Mirrors the parser's rules (src/Game/PTN/*.js, src/Game/base.js).

const TAG = /\[(\s*)([^\s"\]]+)(\s*)("(?:[^"\\]|\\.)*")(\s*)\]/y;
const RESULT = /(1\/2|[01RF])\s*-\s*(1\/2|[01RF])/y;
const LINENUM = /(?:[\d-]+(?:\.+|\/))*\d+\.+/y;
const NOP = /[*.-]+/y;
const PLY = /(\d)?([CS])?([a-h][1-8])(?:([<>+-])([1-8]+)?(\*)?)?/iy;
const EVALUATION = /[?!'"]+/y;
const NOTE_META = /(?:@[^"}:]+:)?(?:[0-9]+:)?/y;

const RESULT_TYPES = {
  R: "resultRoad",
  F: "resultFlat",
  1: "resultWin",
  0: "resultLoss",
  "1/2": "resultDraw",
};

// The parser's rule for a branch name (src/Game/base.js): a note after a blank
// line, once the game has a ply, and followed directly by a line number
const startsBlankLine = (text, pos) => {
  let breaks = 0;
  let i = pos - 1;
  while (i >= 0 && isSpace(text.charCodeAt(i))) {
    const c = text.charCodeAt(i);
    if (c === 10) {
      breaks++;
      if (text.charCodeAt(i - 1) === 13) i--;
    } else if (c === 13) {
      breaks++;
    }
    i--;
  }
  return breaks >= 2 && i >= 0;
};
const isBranchName = (text, pos, end) => {
  if (!startsBlankLine(text, pos)) return false;
  let next = end;
  while (next < text.length && isSpace(text.charCodeAt(next))) next++;
  LINENUM.lastIndex = next;
  return LINENUM.test(text);
};

const isSpace = (c) =>
  c === 32 || (c >= 9 && c <= 13) || c === 160 || c === 0xfeff;

export function tokenize(text, { openingSwap = true } = {}) {
  const tokens = [];
  const plies = [];
  const notes = [];
  const length = text.length;

  let swap = openingSwap;
  let moveNumber = null; // null: no line number seen yet
  let slot = 0;
  let hasMoveText = false;
  let pliesSeen = 0; // in this game, passes included

  const push = (from, to, type) => {
    if (to > from) tokens.push({ from, to, type });
  };

  // Take the next slot and return the ply's colour
  const takeSlot = () => {
    slot++;
    if (slot > 2) {
      moveNumber = (moveNumber ?? 1) + 1;
      slot = 1;
    }
    const swapped = swap && (moveNumber ?? 1) === 1;
    return swapped ? 3 - slot : slot;
  };

  let pos = 0;
  while (pos < length) {
    const c = text.charCodeAt(pos);
    if (isSpace(c)) {
      pos++;
      continue;
    }

    // Note
    if (c === 123) {
      hasMoveText = true;
      const close = text.indexOf("}", pos + 1);
      const innerEnd = close < 0 ? length : close;
      const end = close < 0 ? length : close + 1;
      notes.push({
        from: pos,
        to: end,
        inner: { from: pos + 1, to: innerEnd },
        kind: "analysis",
      });
      const note = notes[notes.length - 1];
      push(pos, pos + 1, "brace");

      NOTE_META.lastIndex = pos + 1;
      const metaEnd = pos + 1 + NOTE_META.exec(text)[0].length;
      push(pos + 1, metaEnd, "noteMeta");

      let bodyStart = metaEnd;
      while (bodyStart < innerEnd && isSpace(text.charCodeAt(bodyStart))) {
        bodyStart++;
      }
      let bodyEnd = innerEnd;
      while (bodyEnd > bodyStart && isSpace(text.charCodeAt(bodyEnd - 1))) {
        bodyEnd--;
      }
      if (text.charCodeAt(bodyStart) === 42) {
        note.kind = "user";
        push(bodyStart, bodyEnd, "userNote");
      } else {
        if (close >= 0 && pliesSeen && isBranchName(text, pos, end)) {
          note.kind = "branch";
          push(bodyStart, bodyEnd, "branchName");
        } else {
          if (text.startsWith("draw:", bodyStart)) note.kind = "draw";
          push(bodyStart, bodyEnd, "note");
        }
      }
      if (close >= 0) push(close, close + 1, "brace");
      pos = end;
      continue;
    }

    // Tag
    if (c === 91) {
      TAG.lastIndex = pos;
      const m = TAG.exec(text);
      if (m) {
        if (hasMoveText) {
          swap = openingSwap;
          moveNumber = null;
          slot = 0;
          hasMoveText = false;
          pliesSeen = 0;
        }
        const nameStart = pos + 1 + m[1].length;
        const valueStart = nameStart + m[2].length + m[3].length;
        const valueEnd = valueStart + m[4].length;
        push(pos, pos + 1, "tagBracket");
        push(nameStart, nameStart + m[2].length, "tagName");
        push(valueStart, valueEnd, "tagValue");
        push(pos + m[0].length - 1, pos + m[0].length, "tagBracket");
        if (
          m[2].toLowerCase() === "opening" &&
          m[4].toLowerCase().includes("no-swap")
        ) {
          swap = false;
        }
        pos += m[0].length;
        continue;
      }
    } else {
      // Result
      RESULT.lastIndex = pos;
      let m = RESULT.exec(text);
      if (m) {
        hasMoveText = true;
        const left = pos;
        const leftEnd = left + m[1].length;
        const rightEnd = pos + m[0].length;
        const rightStart = rightEnd - m[2].length;
        push(left, leftEnd, RESULT_TYPES[m[1]]);
        push(
          leftEnd + (text.indexOf("-", leftEnd) - leftEnd),
          text.indexOf("-", leftEnd) + 1,
          "resultDash"
        );
        push(rightStart, rightEnd, RESULT_TYPES[m[2]]);
        pos = rightEnd;
        continue;
      }

      // Line number
      LINENUM.lastIndex = pos;
      m = LINENUM.exec(text);
      if (m) {
        hasMoveText = true;
        const end = pos + m[0].length;
        let digitsEnd = end;
        while (text.charCodeAt(digitsEnd - 1) === 46) digitsEnd--;
        let digitsStart = digitsEnd;
        while (
          digitsStart > pos &&
          text.charCodeAt(digitsStart - 1) >= 48 &&
          text.charCodeAt(digitsStart - 1) <= 57
        ) {
          digitsStart--;
        }
        moveNumber = parseInt(text.slice(digitsStart, digitsEnd), 10);
        slot = 0;
        push(pos, end, "linenum");
        pos = end;
        continue;
      }

      // Pass
      NOP.lastIndex = pos;
      m = NOP.exec(text);
      if (m) {
        hasMoveText = true;
        takeSlot();
        pliesSeen++;
        push(pos, pos + m[0].length, "nop");
        pos += m[0].length;
        continue;
      }

      // Ply
      PLY.lastIndex = pos;
      m = PLY.exec(text);
      if (m) {
        let end = pos + m[0].length;
        EVALUATION.lastIndex = end;
        const evaluation = EVALUATION.exec(text);
        const evalEnd = evaluation ? end + evaluation[0].length : end;
        const next = text.charCodeAt(evalEnd);
        if (evalEnd >= length || isSpace(next) || next === 123) {
          hasMoveText = true;
          let p = pos;
          const part = (value, type) => {
            if (value) {
              push(p, p + value.length, type);
              p += value.length;
            }
          };
          part(m[1], "count");
          part(m[2], "special");
          part(m[3], "square");
          part(m[4], "direction");
          part(m[5], "drops");
          part(m[6], "wallSmash");
          if (evaluation) push(end, evalEnd, "evaluation");
          pliesSeen++;
          plies.push({ from: pos, to: evalEnd, color: takeSlot() });
          pos = evalEnd;
          continue;
        }
      }
    }

    // Anything else: the run up to the next whitespace, "{" or "["
    let end = pos + 1;
    while (end < length) {
      const e = text.charCodeAt(end);
      if (isSpace(e) || e === 123 || e === 91) break;
      end++;
    }
    hasMoveText = true;
    push(pos, end, "invalid");
    pos = end;
  }

  return { tokens, plies, notes };
}

export default tokenize;
