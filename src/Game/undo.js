import { isEqual } from "lodash";

const maxHistoryLength = 5;

export default class GameUndo {
  get canUndo() {
    return this.historyIndex > 0;
  }

  get canRedo() {
    return this.historyIndex < this.history.length;
  }

  undo() {
    if (!this.canUndo) {
      return false;
    }
    const history = this.history[--this.historyIndex];
    if (history.beforePTN) {
      this.init({
        ...this.params,
        ptn: history.beforePTN,
        state: history.state,
        ptnUI: this.ptnUI,
        annotations: this._annotationsForHistory(history, true),
      });
    }
    this.board.updateOutput();
    return true;
  }

  redo() {
    if (!this.canRedo) {
      return false;
    }
    const history = this.history[this.historyIndex++];
    if (history.afterPTN) {
      this.init({
        ...this.params,
        ptn: history.afterPTN,
        state: history.afterState || history.state,
        ptnUI: this.ptnUI,
        annotations: this._annotationsForHistory(history, false),
      });
    }
    this.board.updateOutput();
    return true;
  }

  // `meta` is stored on the history entry, for the store to act on when the
  // change is undone or redone
  recordChange(mutate, meta) {
    const before = {
      state: this.minState,
      ptn: this.ptn,
      name: this.name,
      config: this.config,
      history: this.history.concat(),
      historyIndex: this.historyIndex,
      ptnUI: this.ptnUI,
    };
    let result;
    try {
      result = mutate.call(this);
    } catch (error) {
      // Never leave a half-applied change behind
      this.init(before);
      this.board.updateOutput();
      throw error;
    }
    if (before.ptn !== this.ptn) {
      this.history.length = this.historyIndex;
      let historyEntry = {
        state: before.state,
        afterState: isEqual(before.state, this.minState)
          ? undefined
          : this.minState,
        beforePTN: before.ptn,
        afterPTN: this.ptn,
      };
      // Empty when the change had nothing to note
      if (meta && Object.keys(meta).length) {
        historyEntry.meta = meta;
      }
      this.history.push(Object.freeze(historyEntry));
      this.historyIndex++;
      if (this.history.length > maxHistoryLength) {
        this.history.shift();
        this.historyIndex = this.history.length;
      }
    }
    return result;
  }

  clearHistory() {
    this.history.length = this.historyIndex = 0;
  }
}
