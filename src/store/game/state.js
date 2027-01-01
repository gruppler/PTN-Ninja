export default {
  init: false,
  name: "",
  error: null,
  board: null,
  comments: null,
  config: null,
  ptnUI: { branchPointOverrides: {} },
  history: null,
  historyIndex: 0,
  list: [],
  position: null,
  ptn: null,
  selected: null,
  editingTPS: undefined,
  // The annotation modes, one on at a time: the Highlighter and Arrows
  highlighterEnabled: false,
  arrowsEnabled: false,
  // The current position's highlights and arrows while a stroke is being
  // drawn ({ squares, arrows }), saved with the game when it ends
  annotationDraft: null,
  // The changes made in the annotation modes since one was turned on
  // ([{ plyID, before, after }]), for its own undo and redo
  annotationHistory: [],
  annotationHistoryIndex: 0,
  // The game's stored annotations (by line key) when annotating began,
  // to record what closing it changed
  annotationSessionStart: null,
  hlSquares: [],
  hoveredSquare: null,
  evaluation: null,
  evaluationWDL: null,
  analyzedPositions: {},
};
