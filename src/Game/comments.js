import Comment, {
  formatAnnotation,
  parseAnnotation,
  setBotName,
} from "./PTN/Comment";
import Evaluation from "./PTN/Evaluation";
import Ply, { pliesEqual } from "./PTN/Ply";
import { toPlyNote } from "./plyNotes";
import { inverseBoardTransform } from "../utils/boardTransform";

import { isFunction, omit } from "lodash";

// The plies of a game's main line, without placeholders
const getMainline = (game) =>
  game.plies.filter((ply) => ply && !ply.branch && ply.text !== "--");

// Whether a note says what a server's note does. One written here may have line
// breaks or braces, which it went to the server without
const isSameNote = (note, serverNote) =>
  note.isUserNote === serverNote.isUserNote &&
  (note.isUserNote
    ? toPlyNote(note.displayMessage) === toPlyNote(serverNote.displayMessage)
    : note.message === serverNote.message);

const isEmptyAnnotation = (annotation) =>
  !annotation ||
  (!Object.keys(annotation.squares || {}).length &&
    !(annotation.arrows || []).length);

const freezeAnnotation = ({ squares = {}, arrows = [] }) =>
  Object.freeze({
    squares: Object.freeze({ ...squares }),
    arrows: Object.freeze(arrows.map((arrow) => Object.freeze({ ...arrow }))),
  });

const plainAnnotation = ({ squares, arrows }) => ({
  squares: { ...squares },
  arrows: arrows.map((arrow) => ({ ...arrow })),
});

// Stored annotations with the `index` side (0 before, 1 after) of each of
// `changes` ({ [key]: [before, after] }) applied
const applyAnnotationChanges = (stored, changes, index) => {
  const result = { ...stored };
  Object.keys(changes).forEach((key) => {
    const value = changes[key][index];
    if (value) {
      result[key] = value;
    } else {
      delete result[key];
    }
  });
  return result;
};

export default class GameComments {
  // Detect PV format from existing comments
  // Returns "new" if any comment uses pv> format
  // Returns "old" if any comment uses pv format (without >)
  // Returns null if no PV comments exist (will use new format for new analysis)
  get pvFormat() {
    for (const plyID in this.notes) {
      for (const note of this.notes[plyID]) {
        if (note.pvAfter !== null) {
          return "new";
        }
        if (note.pv !== null) {
          return "old";
        }
      }
    }
    return null;
  }

  getMoveComments(move) {
    let comments = [];
    if (move.ply1 && "id" in move.ply1) {
      comments[0] = (this.notes[move.ply1.id] || []).concat(
        this.chatlog[move.ply1.id] || []
      );
    }
    if (move.ply2 && "id" in move.ply2) {
      comments[1] = (this.notes[move.ply2.id] || []).concat(
        this.chatlog[move.ply2.id] || []
      );
    }
    return comments;
  }

  _addComment(type, message, plyID) {
    message = Comment.parse("{" + message + "}");
    if (plyID === undefined) {
      plyID =
        this.board.plyIndex <= 0 && !this.board.plyIsDone
          ? -1
          : this.board.plyID;
    } else if (!(plyID in this.plies) && Number(plyID) !== -1) {
      throw "Invalid plyID";
    }
    if (!this[type][plyID]) {
      // First comment
      this[type] = Object.assign({ [plyID]: [message] }, this[type]);
    } else {
      // Another comment
      this[type][plyID].push(message);
    }
    this.board.dirtyComment(type, plyID);
    return message;
  }

  addComment(type, message, plyID) {
    message = this._addComment(type, message, plyID);
    this._updatePTN(true);
    this.board.updateCommentsOutput();
    return message;
  }

  addComments(type, messages) {
    const isEvaluation = /^[?!'"]+$/;
    const isReplacement = /^!r(\d+):/;
    for (const plyID in messages) {
      messages[plyID].forEach((message) => {
        if (isEvaluation.test(message)) {
          this._setEvaluation(plyID, message);
        } else {
          if (isReplacement.test(message)) {
            let index = message.match(isReplacement)[1];
            message = message.substring(index.length + 3);
            this._replaceComment(type, plyID, index, message);
          } else {
            this._addComment(type, message, plyID);
          }
        }
      });
    }
    this._updatePTN(true);
    this.board.updateCommentsOutput();
    this.board.updatePTNOutput();
    this.board.updatePositionOutput();
  }

  _replaceComment(type, plyID, index, message) {
    if (this[type][plyID] && this[type][plyID][index]) {
      this[type][plyID][index].message = message;
      this.board.dirtyComment(type, plyID);
      return true;
    }
    return false;
  }

  editComment(type, plyID, index, message) {
    if (this._replaceComment(type, plyID, index, message)) {
      this._updatePTN(true);
      this.board.updateCommentsOutput();
      return this[type][plyID][index];
    }
    return null;
  }

  removeComment(type, plyID, index) {
    if (this[type][plyID]) {
      if (this[type][plyID].length > 1) {
        this[type][plyID].splice(index, 1);
      } else {
        this[type] = omit(this[type], plyID);
      }
      this._updatePTN(true);
      this.board.dirtyComment(type, plyID);
      this.board.updateCommentsOutput();
    }
  }

  removePlyComments(plyID) {
    if (plyID in this.annotationsByPly) {
      // Kept by its line, should the ply come back
      this.annotationsElsewhere[this._annotationKey(plyID)] =
        this.annotationsByPly[plyID];
      this.annotationsByPly = Object.freeze(omit(this.annotationsByPly, plyID));
      this.board.updateCommentsOutput();
    }
    if (this.notes[plyID]) {
      this.notes = omit(this.notes, plyID);
      this.board.dirtyComment("notes", plyID);
      this.board.updateCommentsOutput();
    }
  }

  removeAllComments(type, filter) {
    const _remove = (type) => {
      const ids = Object.keys(this[type]);
      if (ids.length) {
        if (isFunction(filter)) {
          let hasRemoved = false;
          ids.forEach((id) => {
            let comments = this[type][id];
            const toRemove = comments.filter((comment) => filter(comment, id));
            if (toRemove.length) {
              comments = comments.filter((c) => !toRemove.includes(c));
              if (comments.length === 0) {
                this[type] = omit(this[type], id);
              } else {
                this[type][id] = comments;
              }
              this.board.dirtyComment(type, id);
              hasRemoved = true;
            }
          });
          return hasRemoved;
        } else {
          ids.forEach((id) => {
            this.board.dirtyComment(type, id);
          });
          this[type] = {};
          return true;
        }
      }
      return false;
    };
    if (type) {
      if (_remove(type)) {
        this._updatePTN(true);
        this.board.updateCommentsOutput();
      }
    } else {
      if (["notes", "chatlog"].some(_remove)) {
        this._updatePTN(true);
        this.board.updateCommentsOutput();
      }
    }
  }

  addChatMessage(message, plyID) {
    return this.addComment("chatlog", message, plyID);
  }

  editChatMessage(plyID, index, message) {
    return this.editComment("chatlog", plyID, index, message);
  }

  removeChatMessage(plyID, index) {
    return this.removeComment("chatlog", plyID, index);
  }

  addNote(message, plyID) {
    return this.addComment("notes", message, plyID);
  }

  addNotes(messages) {
    return this.addComments("notes", messages);
  }

  // Batch remove specific notes and add new ones in a single undo entry.
  // removals: array of { plyID, index } to remove (processed in reverse index order per ply)
  // additions: { [plyID]: [message, ...] } to add
  replaceNotes(removals, additions) {
    // Group removals by plyID and sort indices descending so splicing is safe
    const byPly = {};
    for (const { plyID, index } of removals) {
      (byPly[plyID] || (byPly[plyID] = [])).push(index);
    }
    for (const plyID in byPly) {
      const indices = byPly[plyID].sort((a, b) => b - a);
      for (const idx of indices) {
        if (this.notes[plyID]) {
          if (this.notes[plyID].length > 1) {
            this.notes[plyID].splice(idx, 1);
          } else {
            this.notes = omit(this.notes, plyID);
          }
          this.board.dirtyComment("notes", plyID);
        }
      }
    }
    // Add new notes
    if (additions) {
      const isEvaluation = /^[?!'"]+$/;
      const isReplacement = /^!r(\d+):/;
      for (const plyID in additions) {
        additions[plyID].forEach((message) => {
          if (isEvaluation.test(message)) {
            this._setEvaluation(plyID, message);
          } else {
            if (isReplacement.test(message)) {
              let index = message.match(isReplacement)[1];
              message = message.substring(index.length + 3);
              this._replaceComment("notes", plyID, index, message);
            } else {
              this._addComment("notes", message, plyID);
            }
          }
        });
      }
    }
    this._updatePTN(true);
    this.board.updateCommentsOutput();
    this.board.updatePTNOutput();
    this.board.updatePositionOutput();
  }

  setNotes(plyID, messages) {
    // Clear existing notes for this ply and set new ones
    this.removePlyComments(plyID);
    if (messages && messages.length) {
      messages.forEach((message) => {
        this._addComment("notes", message, plyID);
      });
    }
    this._updatePTN(true);
    this.board.updateCommentsOutput();
  }

  // Add the notes a live game's server has for plies of the main line
  // ({ [plyID]: messages }), before any the user made on them. They aren't
  // the user's to undo: rather than recording a change, add them to the PTNs
  // in the undo history as well, wherever those have the same moves.
  addServerNotes(notes) {
    const mainline = getMainline(this);
    this._addServerNotes(mainline, notes);
    this._updatePTN();
    this.board.updateCommentsOutput();

    // One entry's PTN after is mostly the next one's PTN before
    const updated = {};
    const update = (ptn) => {
      if (ptn && !(ptn in updated)) {
        updated[ptn] = ptn;
        try {
          const game = new this.constructor({ ptn });
          if (game._addServerNotes(mainline, notes)) {
            game._updatePTN();
            updated[ptn] = game.ptn;
          }
        } catch (error) {
          console.error(error);
        }
      }
      return ptn && updated[ptn];
    };
    this.history.forEach((entry, i) => {
      this.history[i] = Object.freeze({
        ...entry,
        beforePTN: update(entry.beforePTN),
        afterPTN: update(entry.afterPTN),
      });
    });
  }

  // Add `notes`, by the IDs of the plies of `mainline`, to the same moves of
  // this game's main line. Returns whether any were added.
  _addServerNotes(mainline, notes) {
    const plies = getMainline(this);
    let hasAdded = false;
    for (let i = 0; i < mainline.length; i++) {
      if (!plies[i] || !pliesEqual(plies[i], mainline[i])) {
        break;
      }
      const messages = notes[mainline[i].id];
      if (!messages) {
        continue;
      }
      const { id } = plies[i];
      const own = [...(this.notes[id] || [])];
      this.notes = omit(this.notes, id);
      // The move may have some of them already: those sent with it from here,
      // or brought back by redoing it after the server took it back. Those are
      // kept as they're written here, in the server's order
      messages.forEach((message) => {
        const added = this._addComment("notes", message, id);
        const index = own.findIndex((note) => isSameNote(note, added));
        if (index >= 0) {
          const notes = this.notes[id];
          notes[notes.length - 1] = own.splice(index, 1)[0];
        }
      });
      this.notes[id].push(...own);
      hasAdded = true;
    }
    return hasAdded;
  }

  // The moves leading to a ply, joined by spaces ("" for the position before
  // the first ply). Annotations are stored by this key, which stays the same
  // when the game is parsed again and its plies get new ids.
  _annotationKey(plyID) {
    const texts = [];
    let ply = plyID >= 0 ? this.plies[plyID] : null;
    while (ply) {
      texts.unshift(ply.toString(true));
      ply = ply.parent;
    }
    return texts.join(" ");
  }

  // The drawn annotations of the game, by line key ({ [key]: { squares,
  // arrows } }), as they're stored with the game
  get annotations() {
    const result = { ...this.annotationsElsewhere };
    Object.keys(this.annotationsByPly).forEach((plyID) => {
      const { squares, arrows } = this.annotationsByPly[plyID];
      result[this._annotationKey(Number(plyID))] = {
        squares: { ...squares },
        arrows: arrows.map((arrow) => ({ ...arrow })),
      };
    });
    return result;
  }

  // Sets annotationsByPly from the stored annotations (by line key), or, when
  // the game has none stored, from the annotation notes in its PTN. Those of
  // lines the game doesn't have are kept for when it does again, as after
  // undoing the removal of a ply.
  _loadAnnotations(stored) {
    const byPly = {};
    const elsewhere = {};
    if (stored === undefined || stored === null) {
      Object.keys(this.notes).forEach((plyID) => {
        const note = this.notes[plyID].find((note) => note.isAnnotation);
        if (note && !isEmptyAnnotation(note.annotation)) {
          byPly[plyID] = note.annotation;
        }
      });
    } else {
      const keys = { "": -1 };
      this.plies.forEach((ply) => {
        if (ply) {
          keys[this._annotationKey(ply.id)] = ply.id;
        }
      });
      Object.keys(stored).forEach((key) => {
        if (isEmptyAnnotation(stored[key])) {
          return;
        }
        if (key in keys) {
          byPly[keys[key]] = freezeAnnotation(stored[key]);
        } else {
          elsewhere[key] = stored[key];
        }
      });
    }
    this.annotationsByPly = Object.freeze(byPly);
    this.annotationsElsewhere = elsewhere;
  }

  // Stored annotations (by line key; the game's unless given) as `transform`
  // turns them
  _transformAnnotations(transform, stored = this.annotations) {
    const mapCoord = (coord) =>
      String(Ply.parse(coord).transform(this.size, transform));
    const mapText = (text) =>
      Ply.parse(Ply.parse(text).transform(this.size, transform)).toString(true);
    const result = {};
    Object.keys(stored).forEach((key) => {
      const { squares, arrows } = stored[key];
      const newSquares = {};
      Object.keys(squares).forEach((coord) => {
        newSquares[mapCoord(coord)] = squares[coord];
      });
      result[key ? key.split(" ").map(mapText).join(" ") : ""] = {
        squares: newSquares,
        arrows: arrows.map(({ from, to, color }) => ({
          from: mapCoord(from),
          to: mapCoord(to),
          color,
        })),
      };
    });
    return result;
  }

  // The annotation notes in the PTN, by line key ({ [key]: message })
  _noteAnnotations() {
    const result = {};
    Object.keys(this.notes).forEach((plyID) => {
      const note = this.notes[plyID].find((note) => note.isAnnotation);
      if (note) {
        result[this._annotationKey(Number(plyID))] = note.message;
      }
    });
    return result;
  }

  // Parses the game again from `params`, as an edit to its PTN does, and
  // takes in the annotation notes the edit added, changed or removed.
  // Returns those changes, as { [key]: [before, after] } (null for none),
  // for undo and redo, or null when there are none.
  _initKeepingNoteAnnotations(params) {
    const notesBefore = this._noteAnnotations();
    const stored = this.annotations;
    this.init({ ...params, annotations: stored });
    const notesAfter = this._noteAnnotations();
    const changes = {};
    Object.keys({ ...notesBefore, ...notesAfter }).forEach((key) => {
      if (notesBefore[key] === notesAfter[key]) {
        return;
      }
      const parsed = notesAfter[key] ? parseAnnotation(notesAfter[key]) : null;
      changes[key] = [
        stored[key] || null,
        isEmptyAnnotation(parsed) ? null : plainAnnotation(parsed),
      ];
    });
    if (!Object.keys(changes).length) {
      return null;
    }
    this._loadAnnotations(applyAnnotationChanges(stored, changes, 1));
    this.board.updateCommentsOutput();
    return changes;
  }

  // The stored annotations as undoing (or redoing) a history entry leaves
  // them: turned back with the board, or with the changes an edit of their
  // notes made taken back. Others drawn since stay as they are.
  _annotationsForHistory(entry, isUndo) {
    let stored = this.annotations;
    const meta = entry.meta && entry.meta.annotations;
    if (!meta) {
      return stored;
    }
    if (meta.transform) {
      stored = this._transformAnnotations(
        isUndo ? inverseBoardTransform(meta.transform) : meta.transform,
        stored
      );
    }
    if (meta.changes) {
      stored = applyAnnotationChanges(stored, meta.changes, isUndo ? 0 : 1);
    }
    return stored;
  }

  // Replaces the drawn annotations of a position (by its ply id, -1 before
  // the first ply) with `annotations` ({ squares, arrows }). They're kept
  // with the game, not in its PTN, so this isn't a change to undo.
  setAnnotations(plyID, annotations) {
    plyID = Number(plyID);
    if (!(plyID in this.plies) && plyID !== -1) {
      throw "Invalid plyID";
    }
    if (isEmptyAnnotation(annotations)) {
      if (!(plyID in this.annotationsByPly)) {
        return;
      }
      this.annotationsByPly = Object.freeze(omit(this.annotationsByPly, plyID));
    } else {
      this.annotationsByPly = Object.freeze({
        ...this.annotationsByPly,
        [plyID]: freezeAnnotation(annotations),
      });
    }
    this.board.updateCommentsOutput();
  }

  // Writes the drawn annotations into the PTN as annotation notes, replacing
  // any there already, as one undoable change, with `meta` for its history
  saveAnnotationsToNotes(meta) {
    let changed = false;
    const plyIDs = new Set(
      Object.keys(this.notes)
        .filter((plyID) => this.notes[plyID].some((note) => note.isAnnotation))
        .concat(Object.keys(this.annotationsByPly))
    );
    plyIDs.forEach((plyID) => {
      const message = formatAnnotation(this.annotationsByPly[plyID]);
      const notes = this.notes[plyID] ? this.notes[plyID].concat() : [];
      const index = notes.findIndex((note) => note.isAnnotation);
      if (index >= 0 && message && notes[index].message === message) {
        return;
      }
      if (message) {
        const note = Comment.parse("{" + message + "}");
        if (index >= 0) {
          notes[index] = note;
        } else {
          notes.push(note);
        }
      } else {
        notes.splice(index, 1);
      }
      if (notes.length) {
        this.notes = { ...this.notes, [plyID]: notes };
      } else {
        this.notes = omit(this.notes, plyID);
      }
      this.board.dirtyComment("notes", plyID);
      changed = true;
    });
    if (changed) {
      this._updatePTN(true, meta);
      this.board.updateCommentsOutput();
    }
    return changed;
  }

  editNote(plyID, index, message) {
    return this.editComment("notes", plyID, index, message);
  }

  removeNote(plyID, index) {
    return this.removeComment("notes", plyID, index);
  }

  removeNotes(filter) {
    return this.removeAllComments("notes", filter);
  }

  // Set the engine name of every note matching `filter` to `name` (an empty
  // name removes it) as one undoable change, with `meta` on its history
  // entry. Every note is kept. Returns the number of notes changed.
  setNotesBotName(filter, name, meta) {
    let changed = 0;
    Object.keys(this.notes).forEach((plyID) => {
      let plyChanged = false;
      this.notes[plyID].forEach((note) => {
        if (!filter(note, plyID)) {
          return;
        }
        const message = setBotName(note.message, name);
        if (message !== note.message) {
          note.message = message;
          plyChanged = true;
          changed++;
        }
      });
      if (plyChanged) {
        this.board.dirtyComment("notes", plyID);
      }
    });
    if (changed) {
      this._updatePTN(true, meta);
      this.board.updateCommentsOutput();
    }
    return changed;
  }

  // Remove analysis note for a specific suggestion
  // For old format notes that have both eval and pv, we edit to remove just the pv
  removeAnalysisNote(source) {
    const { plyID, noteIndex, format } = source;
    const notes = this.notes[plyID];
    if (!notes || !notes[noteIndex]) {
      return;
    }

    const note = notes[noteIndex];

    // Check if this note has both evaluation and pv (old format combined)
    // In this case, we should edit the note to remove just the pv, keeping the eval
    if (format === "pv" && note.evaluation !== null && note.pv !== null) {
      // Extract everything before "pv " or "pv=" to keep the eval portion
      const pvIndex = note.message.search(/\bpv(?![>])\s*[=\s]/i);
      if (pvIndex > 0) {
        const newMessage = note.message
          .substring(0, pvIndex)
          .replace(/,\s*$/, "")
          .trim();
        if (newMessage) {
          note.message = newMessage;
          this.board.dirtyComment("notes", plyID);
        } else {
          // Nothing left, delete the whole note
          if (notes.length > 1) {
            notes.splice(noteIndex, 1);
          } else {
            this.notes = omit(this.notes, plyID);
          }
          this.board.dirtyComment("notes", plyID);
        }
      } else {
        // pv is at the start or couldn't find it, delete the whole note
        if (notes.length > 1) {
          notes.splice(noteIndex, 1);
        } else {
          this.notes = omit(this.notes, plyID);
        }
        this.board.dirtyComment("notes", plyID);
      }
    } else {
      // For new format (pvAfter) or notes without combined eval+pv, just delete
      if (notes.length > 1) {
        notes.splice(noteIndex, 1);
      } else {
        this.notes = omit(this.notes, plyID);
      }
      this.board.dirtyComment("notes", plyID);
    }

    // For old format PV notes, also find and handle the eval note on the previous ply
    // The eval for this position is on the ply whose tpsAfter matches this ply's tpsBefore
    if (format === "pv") {
      const ply = this.plies[Number(plyID)];
      if (ply && ply.tpsBefore) {
        const tps = ply.tpsBefore;
        // Find the ply whose tpsAfter matches this position's TPS
        // OR for initial position, ply 0 where tpsBefore matches
        let evalPlyID = null;
        for (let i = 0; i < this.plies.length; i++) {
          const p = this.plies[i];
          if (!p) continue;
          if (p.tpsAfter === tps || (p.id === 0 && p.tpsBefore === tps)) {
            evalPlyID = p.id;
            break;
          }
        }
        if (evalPlyID !== null && this.notes[evalPlyID]) {
          const evalNotes = this.notes[evalPlyID];
          const evalNoteIndex = evalNotes.findIndex(
            (n) => n.evaluation !== null
          );
          if (evalNoteIndex !== -1) {
            const evalNote = evalNotes[evalNoteIndex];
            // If this eval note also has a pv, edit to keep just the pv
            if (evalNote.pv !== null) {
              // Extract everything from "pv " onwards to keep the pv portion
              const pvIndex = evalNote.message.search(/\bpv(?![>])\s*[=\s]/i);
              if (pvIndex >= 0) {
                const newEvalMessage = evalNote.message
                  .substring(pvIndex)
                  .trim();
                if (newEvalMessage) {
                  evalNote.message = newEvalMessage;
                  this.board.dirtyComment("notes", evalPlyID);
                } else {
                  // Nothing left, delete the whole note
                  if (evalNotes.length > 1) {
                    evalNotes.splice(evalNoteIndex, 1);
                  } else {
                    this.notes = omit(this.notes, evalPlyID);
                  }
                  this.board.dirtyComment("notes", evalPlyID);
                }
              } else {
                // Couldn't find pv, delete the whole note
                if (evalNotes.length > 1) {
                  evalNotes.splice(evalNoteIndex, 1);
                } else {
                  this.notes = omit(this.notes, evalPlyID);
                }
                this.board.dirtyComment("notes", evalPlyID);
              }
            } else {
              // No pv, just delete the eval note
              if (evalNotes.length > 1) {
                evalNotes.splice(evalNoteIndex, 1);
              } else {
                this.notes = omit(this.notes, evalPlyID);
              }
              this.board.dirtyComment("notes", evalPlyID);
            }
          }
        }
      }
    }

    this._updatePTN(true);
    this.board.updateCommentsOutput();
  }

  removeEvalMarks() {
    let changed = false;
    for (let i = 0; i < this.plies.length; i++) {
      const ply = this.plies[i];
      if (!ply || !ply.evaluation) continue;
      if (
        ply.evaluation.tak ||
        ply.evaluation.tinue ||
        ply.evaluation["?"] ||
        ply.evaluation["!"]
      ) {
        ply.evaluation = null;
        this.board.dirtyPly(ply.id);
        changed = true;
      }
    }
    if (changed) {
      this._updatePTN(true);
      this.board.updatePTNOutput();
      this.board.updatePositionOutput();
    }
    return changed;
  }

  _setEvaluation(plyID, notation) {
    const ply = this.plies[plyID];
    if (!ply) {
      throw "Invalid plyID";
    }
    if (ply.evaluation) {
      if (ply.evaluation.tinue && !/''|"/.test(notation)) {
        notation += '"';
      } else if (ply.evaluation.tak && !notation.includes("'")) {
        notation += "'";
      }
    }
    ply.evaluation = Evaluation.parse(notation);
    this.board.dirtyPly(ply.id);
  }

  toggleEvaluation(type, double = false) {
    const ply = this.board.ply;
    const types = { tak: "'", tinue: '"', "?": "?", "!": "!" };
    if (!ply) {
      return false;
    }
    if (!ply.evaluation) {
      if (!(type in types)) {
        return false;
      }
      ply.evaluation = Evaluation.parse(
        types[type] + (double ? types[type] : "")
      );
    } else {
      switch (type) {
        case "tak":
          if (ply.evaluation.tak) {
            ply.evaluation = Evaluation.parse(
              ply.evaluation.text.replace(/[']/g, "")
            );
          } else {
            ply.evaluation = Evaluation.parse(
              ply.evaluation.text.replace(/['"]/g, "") + "'"
            );
          }
          break;
        case "tinue":
          if (ply.evaluation.tinue) {
            ply.evaluation = Evaluation.parse(
              ply.evaluation.text.replace(/['"]/g, "")
            );
          } else {
            ply.evaluation = Evaluation.parse(
              ply.evaluation.text.replace(/[']/g, "") + '"'
            );
          }
          break;
        case "?":
        case "!":
          if (!double && ply.evaluation[type]) {
            ply.evaluation = Evaluation.parse(
              ply.evaluation.text.replace(new RegExp(`[${type}]`, "g"), "")
            );
          } else {
            ply.evaluation = Evaluation.parse(
              double
                ? ply.evaluation.isDouble(type)
                  ? ply.evaluation.text.replace(type + type, type)
                  : ply.evaluation.text.includes(type)
                  ? ply.evaluation.text.replace(type, type + type)
                  : ply.evaluation.text + type + type
                : ply.evaluation.text + type
            );
          }
          break;
        default:
          return false;
      }
    }
    this._updatePTN(true);
    this.board.dirtyPly(ply.id);
    this.board.updatePTNOutput();
    this.board.updatePositionOutput();
  }
}
