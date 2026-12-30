// The notes that go with a move to takBot. This file imports nothing, so that
// the unit tests can load it.

// A note as it can follow a move: on one line, with nothing that would end its
// braces
export const toPlyNote = (note) =>
  String(note)
    .replace(/\{/g, "(")
    .replace(/\}/g, ")")
    .replace(/\s+/g, " ")
    .trim();

// A move followed by as many of its notes, in order, as fit: takBot reads
// `a1 {note}`, and a request holds at most `limit` characters
export const plyWithNotes = (text, notes = [], limit = 500) => {
  let result = text;
  for (const note of notes.map(toPlyNote).filter(Boolean)) {
    const next = `${result} {${note}}`;
    if (next.length > limit) {
      break;
    }
    result = next;
  }
  return result;
};
