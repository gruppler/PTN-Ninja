// The PTN editor's CodeMirror wrapper. PTNEditor.vue loads this module only
// when the editor opens, so CodeMirror stays out of the scripts the page
// loads at the start.

import { EditorState, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, keymap } from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  isolateHistory,
  redo,
  redoDepth,
  undo,
  undoDepth,
} from "@codemirror/commands";

import { tokenize } from "../../utils/ptnTokens";

const setOpeningSwap = StateEffect.define();
const setHideNotes = StateEffect.define();

// What stands in for a note that is hidden: the braces stay, this replaces
// what is between them. Pressing it opens the note by moving the cursor in.
class FoldWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM(view) {
    const span = document.createElement("span");
    span.className = "ptn-fold";
    span.textContent = "…";
    span.addEventListener("mousedown", (event) => {
      event.preventDefault();
      const pos = view.posAtDOM(span);
      view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
      view.focus();
    });
    return span;
  }
  ignoreEvent() {
    return true;
  }
}
const foldDecoration = Decoration.replace({ widget: new FoldWidget() });

// The notes to draw as `…`: analysis and draw notes, except one the cursor
// is in or the selection touches
function foldedNotes(state, notes) {
  const { from, to, head, empty } = state.selection.main;
  const ranges = [];
  for (const { from: start, to: end, inner, kind } of notes) {
    if ((kind !== "analysis" && kind !== "draw") || inner.from >= inner.to) {
      continue;
    }
    const cursorIn = head >= inner.from && head <= inner.to;
    const selected = !empty && from < end && to > start;
    if (!cursorIn && !selected) {
      ranges.push(foldDecoration.range(inner.from, inner.to));
    }
  }
  return Decoration.set(ranges, true);
}

const markFor = {};
const mark = (className) =>
  markFor[className] ||
  (markFor[className] = Decoration.mark({ class: className }));

// What the tokenizer found in the text, and the marks that colour it
function analyse(text, openingSwap) {
  const { tokens, plies, notes } = tokenize(text, { openingSwap });
  return {
    tokens,
    plies,
    notes,
    tokenMarks: Decoration.set(
      tokens.map(({ from, to, type }) => mark(`ptn-${type}`).range(from, to)),
      true
    ),
    plyMarks: Decoration.set(
      plies.map(({ from, to, color }) =>
        mark(`ptn-ply ptn-ply${color}`).range(from, to)
      ),
      true
    ),
  };
}

export function createEditor({
  parent,
  doc = "",
  openingSwap = true,
  hideNotes = true,
  onChange = () => {},
  onSave = () => {},
  onHistory = () => {},
}) {
  // The tokenizer's result, kept in the state for whatever reads the notes
  const analysis = StateField.define({
    create: (state) => analyse(state.doc.toString(), openingSwap),
    update(value, transaction) {
      const effect = transaction.effects.find((e) => e.is(setOpeningSwap));
      return transaction.docChanged || effect
        ? analyse(transaction.newDoc.toString(), openingSwap)
        : value;
    },
    // Two sets, the plies' after the tokens': the later one's elements are
    // the outer ones, even around a ply that is a single token. In one set
    // that ply would be inside its token, and drawn in two when added to.
    provide: (field) => [
      EditorView.decorations.from(field, (v) => v.tokenMarks),
      EditorView.decorations.from(field, (v) => v.plyMarks),
    ],
  });

  // Whether hidden notes are folded, and the folds that follow from it
  let hideNotesNow = hideNotes;
  const hideField = StateField.define({
    create: () => hideNotesNow,
    update(value, transaction) {
      const effect = transaction.effects.find((e) => e.is(setHideNotes));
      return effect ? effect.value : value;
    },
  });
  const folds = StateField.define({
    create: (state) =>
      state.field(hideField)
        ? foldedNotes(state, state.field(analysis).notes)
        : Decoration.none,
    update(value, transaction) {
      const state = transaction.state;
      return transaction.docChanged ||
        transaction.selection ||
        transaction.effects.some(
          (e) => e.is(setHideNotes) || e.is(setOpeningSwap)
        )
        ? state.field(hideField)
          ? foldedNotes(state, state.field(analysis).notes)
          : Decoration.none
        : value;
    },
    provide: (field) => [
      EditorView.decorations.from(field),
      EditorView.atomicRanges.of((view) => view.state.field(field)),
    ],
  });

  let lastHistory = { canUndo: false, canRedo: false };
  const reportHistory = (state) => {
    const next = {
      canUndo: undoDepth(state) > 0,
      canRedo: redoDepth(state) > 0,
    };
    if (
      next.canUndo !== lastHistory.canUndo ||
      next.canRedo !== lastHistory.canRedo
    ) {
      lastHistory = next;
      onHistory(next);
    }
  };

  const extensions = [
    history(),
    EditorView.lineWrapping,
    keymap.of([
      {
        key: "Mod-Enter",
        run: () => {
          onSave();
          return true;
        },
      },
      ...defaultKeymap,
      ...historyKeymap,
    ]),
    EditorView.contentAttributes.of({
      autocapitalize: "off",
      autocorrect: "off",
      spellcheck: "false",
    }),
    analysis,
    hideField,
    folds,
    EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        onChange(update.state.doc.toString());
      }
      reportHistory(update.state);
    }),
  ];

  const view = new EditorView({
    parent,
    state: EditorState.create({ doc, extensions }),
  });

  return {
    // Replace the text and forget the undo history
    load(text) {
      view.setState(EditorState.create({ doc: text, extensions }));
      reportHistory(view.state);
    },
    // Replace the text as one undoable step
    replace(text) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: text },
        // Typed text just before must not merge into the same undo step
        annotations: isolateHistory.of("full"),
      });
    },
    getText: () => view.state.doc.toString(),
    focus: () => view.focus(),
    destroy: () => view.destroy(),
    setOpeningSwap(value) {
      value = Boolean(value);
      if (value !== openingSwap) {
        openingSwap = value;
        view.dispatch({ effects: setOpeningSwap.of(value) });
      }
    },
    setHideNotes(value) {
      hideNotesNow = Boolean(value);
      view.dispatch({ effects: setHideNotes.of(hideNotesNow) });
    },
    undo: () => undo(view),
    redo: () => redo(view),
  };
}
