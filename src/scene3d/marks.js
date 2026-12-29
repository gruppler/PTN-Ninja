// What the board marks, from the store's state. Plain: no three.js, no Vue.

// The count shown on the square at `coord`, as a string, or "": ported from
// Piece.vue's stackCount and Square.vue's cornerStackCount, which agree
function countOn(square, coord, game, showAll) {
  if (!showAll && !square.isSelected && game.hoveredSquare !== coord) {
    return "";
  }
  // During a move, the count of pieces still in hand
  const selected = game.selected.squares;
  if (
    square.isSelected &&
    selected.length > 0 &&
    coord === selected[selected.length - 1].static.coord
  ) {
    const moveset = game.selected.moveset;
    if (selected.length === 1) {
      // On the move's first square, what is left to drop
      const picked = moveset[0] || 0;
      const dropped = moveset.slice(1).reduce((sum, n) => sum + n, 0);
      const remaining = picked - dropped;
      return remaining > 0 ? String(remaining) : "";
    }
    // On a later square, what is dropped there
    const dropCount = moveset[selected.length - 1];
    return dropCount > 0 ? String(dropCount) : "";
  }
  const count = square.pieces.length;
  return count > 1 ? String(count) : "";
}

// The stack counts: `ui` and `game` are the store's state.ui and state.game,
// `disabled` is getters["game/disabledOptions"]. Centred counts lie on the
// stack's top piece, `dark` telling whether that piece is dark in the theme;
// corner counts sit in the square's corner. Each list is sorted by coord.
export function stackCounts({ ui, game, disabled }) {
  const centered = [];
  const corner = [];
  if (disabled && disabled.includes("stackCounts")) {
    return { centered, corner };
  }
  const useCenter = Boolean(
    ui.centerStackCounts || (ui.axisLabels && ui.axisLabelsSmall)
  );
  const theme = ui.theme || {};
  const { board } = game;
  Object.keys(board.squares)
    .sort()
    .forEach((coord) => {
      const square = board.squares[coord];
      const pieces = square.pieces;
      if (!pieces.length) {
        return;
      }
      const text = countOn(square, coord, game, ui.stackCounts);
      if (!text) {
        return;
      }
      const pieceId = pieces[pieces.length - 1];
      if (useCenter) {
        const piece = board.pieces[pieceId];
        // (the colour under it: a capstone's, a wall's or a flat's)
        const kind = piece.isCapstone
          ? "Special"
          : piece.isStanding
          ? "Wall"
          : "Flat";
        centered.push({
          coord,
          pieceId,
          text,
          dark: theme[`player${piece.color}${kind}Dark`],
        });
      } else {
        corner.push({ coord, text });
      }
    });
  return { centered, corner };
}

// The marks Square.vue lays on each square, ported from its classes and the
// styles that give its .hl.current, .hl.player and .hl.highlighter layers
// their colour and opacity. `ui` and `game` are the store's state.ui and
// state.game; `hover` is Board's sceneHoverState, { coord, valid }, the
// square under the mouse and whether it takes a tap (2D's valid:hover);
// `highlights` the store's game/visibleHighlighterSquares, the colour of each
// highlighted square, as Square.vue's are.
// Returns { [coord]: { current?: opacity, player?: { color, opacity },
// highlighter?: { color, opacity } } }, colours as the theme gives them, with
// a square that shows nothing left out, and a layer that shows nothing too.
export function squareMarks({ ui, game, hover, highlights }) {
  const colors = (ui.theme && ui.theme.colors) || {};
  const { board, position } = game;
  const ply = position.ply;
  // The board container's classes
  const highlightSquares = Boolean(ui.highlightSquares);
  // (either annotation mode, as the 2D board's .annotating)
  const highlighter = Boolean(game.highlighterEnabled || game.arrowsEnabled);
  const turn =
    game.editingTPS !== undefined ? ui.selectedPiece.color : position.turn;
  const piecesSelected = game.selected.pieces.length > 0;
  const hlSquares = game.hlSquares || [];
  const highlighterSquares = highlights || {};
  const selected = game.selected.squares;
  const road = (color) => colors[`player${color}road`];
  const result = {};
  Object.keys(board.squares)
    .sort()
    .forEach((coord) => {
      const square = board.squares[coord];
      const piece = square.piece ? board.pieces[square.piece] : null;
      // The square's classes
      const eog = Boolean(position.isGameEnd);
      const flatwin = Boolean(
        ui.flatWinHighlights &&
          piece &&
          !piece.typeCode &&
          position.isGameEndFlats
      );
      const current = Boolean(
        !highlighter && ply && ply.squares.includes(coord)
      );
      const suggestion =
        !highlighter && hlSquares.length > 0 && hlSquares.includes(coord);
      const isSelected = Boolean(square.isSelected);
      let primary = false;
      if (isSelected) {
        primary = selected.length > 1 && selected[0].static.coord === coord;
      } else if (suggestion) {
        primary = hlSquares[0] === coord;
      } else if (current) {
        const isDestination =
          ply.squares.length === 1 || ply.squares[0] !== coord;
        primary = position.plyIsDone ? isDestination : !isDestination;
      }
      const placed = Boolean(
        piece &&
          piece.ply &&
          ply &&
          piece.ply === ply.id &&
          !(game.config.openingSwap && position.isFirstMove)
      );
      const highlighted = coord in highlighterSquares;
      const validHover =
        !highlighter && Boolean(hover) && hover.coord === coord && hover.valid;

      const marks = {};

      // .hl.current
      if (highlightSquares && current) {
        marks.current = primary ? 0.75 : 0.4;
      }

      // .hl.player: its opacity from the rule CSS applies, by specificity
      // and then by order in the file
      let opacity = 0;
      if (validHover) {
        opacity = 0.35;
      } else if (highlightSquares && suggestion && primary) {
        opacity = 0.8;
      } else if (highlightSquares && suggestion) {
        opacity = 0.4;
      } else if (isSelected && primary) {
        opacity = 0.25;
      } else if (flatwin) {
        opacity = 0.4;
      } else if (isSelected) {
        opacity = 0.5;
      }
      if (opacity > 0) {
        let color = road(turn);
        if (eog && piece) {
          color = road(piece.color);
        } else if (placed && !eog && !piecesSelected) {
          color = road(turn === 1 ? 2 : 1);
        }
        marks.player = { color, opacity };
      }

      // .hl.highlighter
      if (highlighted) {
        marks.highlighter = {
          color: highlighterSquares[coord] || ui.highlighterColor,
          opacity: 0.75,
        };
      }

      if (Object.keys(marks).length) {
        result[coord] = marks;
      }
    });
  return result;
}

// The road segments Square.vue draws on each square (its .road element),
// ported from its showRoads, showRoadSegments and the classes that light
// them: a centre, a third of the square, and an arm toward each side, `n`
// and `e` on every square, `s` and `w` only on the south and west edges (the
// neighbour's `n` or `e` arm covers the others). An arm reaches a third into
// the neighbour, or stays in the square on that edge (`edges`). Each is an
// opacity: 0.2 where the square's piece connects that way, 0.8 where it is
// part of a road, 0 where not drawn; in the road colour of the square's top
// piece's player. `connections` is whether the square shows its connections
// (2D's .connected classes, Road Connections on), whose rules fade a segment
// in on the road-in curve; a completed road shown with them off fades in on
// road-out. `ui` and `game` are the store's state.ui and state.game;
// `forcedOff` is getters["game/forcedOff"].
// Returns { [coord]: { color, center, n, e, s, w, edges: { n, e },
// connections } }, a square that shows nothing left out.
export function roadMarks({ ui, game, forcedOff }) {
  const colors = (ui.theme && ui.theme.colors) || {};
  const { board, position, config } = game;
  const showRoads = Boolean(
    !(config && config.disableRoads) &&
      !(forcedOff && forcedOff.includes("showRoads")) &&
      ui.showRoads &&
      !position.isGameEndFlats
  );
  const eog = Boolean(position.isGameEnd);
  const result = {};
  Object.keys(board.squares)
    .sort()
    .forEach((coord) => {
      const square = board.squares[coord];
      const piece = square.piece ? board.pieces[square.piece] : null;
      const edges = square.static.edges;
      const connected = square.connected || {};
      const roads = square.roads || {};
      const road = roads.length > 0;
      const showSegments = showRoads || (eog && road);
      if (!showSegments || !piece) {
        return;
      }
      // The arms 2D draws: n and e always, s and w on their edges; with no
      // side, the centre
      const drawn = { N: true, E: true, S: edges.S, W: edges.W };
      const opacity = (side) => {
        if (side && !drawn[side]) {
          return 0;
        }
        const isRoad = side ? roads[side] : road;
        const isConnected = side ? connected[side] : connected.length > 0;
        if (isRoad) {
          return 0.8;
        }
        return showRoads && isConnected ? 0.2 : 0;
      };
      const mark = {
        color: colors[`player${piece.color}road`],
        center: opacity(),
        n: opacity("N"),
        e: opacity("E"),
        s: opacity("S"),
        w: opacity("W"),
        edges: { n: Boolean(edges.N), e: Boolean(edges.E) },
        connections: showRoads,
      };
      if (mark.center || mark.n || mark.e || mark.s || mark.w) {
        result[coord] = mark;
      }
    });
  return result;
}
