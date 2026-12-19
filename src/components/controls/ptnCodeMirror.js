// The PTN editor's CodeMirror wrapper. PTNEditor.vue loads this module only
// when the editor opens, so CodeMirror stays out of the scripts the page
// loads at the start.

import { EditorState, StateEffect, StateField } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  drawSelection,
  keymap,
} from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  redo,
  redoDepth,
  undo,
  undoDepth,
} from "@codemirror/commands";

import { tokenize } from "../../utils/ptnTokens";

const setOpeningSwap = StateEffect.define();

const markFor = {};
const mark = (className) =>
  markFor[className] ||
  (markFor[className] = Decoration.mark({ class: className }));

// What the tokenizer found in the text, and the marks that colour it
function analyse(text, openingSwap) {
  const { tokens, plies, notes } = tokenize(text, { openingSwap });
  // Plies first: with equal starts the sort keeps this order, and the ply
  // must be the outer element around its first token
  const ranges = [
    ...plies.map(({ from, to, color }) =>
      mark(`ptn-ply ptn-ply${color}`).range(from, to)
    ),
    ...tokens.map(({ from, to, type }) => mark(`ptn-${type}`).range(from, to)),
  ];
  return { tokens, plies, notes, decorations: Decoration.set(ranges, true) };
}

export function createEditor({
  parent,
  doc = "",
  openingSwap = true,
  hideNotes = false,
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
    provide: (field) =>
      EditorView.decorations.from(field, (v) => v.decorations),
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
    drawSelection(),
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

  const stored = { hideNotes };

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
      stored.hideNotes = Boolean(value);
    },
    undo: () => undo(view),
    redo: () => redo(view),
  };
}
