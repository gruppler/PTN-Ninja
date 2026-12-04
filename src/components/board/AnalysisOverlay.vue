<template>
  <!-- Each suggestion is a layer of its own, which fades in and out as the
       suggestion comes and goes, as on the 3D board -->
  <transition-group
    tag="div"
    name="analysis-fade"
    class="analysis-overlay-wrap"
    :class="{ 'analysis-overlay-wrap-3d': board3D, hidden }"
    :style="dimming ? { '--dimmed': DIMMED } : null"
  >
    <svg
      v-for="layer in vizLayers"
      :key="layer.key"
      class="analysis-overlay no-pointer-events"
      :class="{ dimmed: layer.dimmed }"
      :viewBox="`0 0 ${boardSize} ${boardSize}`"
      :style="layer.style"
    >
      <template v-for="(el, i) in layer.elements">
        <rect
          v-if="el.shape === 'flat'"
          :key="'v' + i"
          :x="el.x"
          :y="el.y"
          :width="el.w"
          :height="el.h"
          :rx="el.rx"
          :class="el.classes"
          :opacity="el.opacity"
          :stroke-width="el.strokeWidth"
        />
        <circle
          v-if="el.shape === 'cap'"
          :key="'v' + i"
          :cx="el.cx"
          :cy="el.cy"
          :r="el.r"
          :class="el.classes"
          :opacity="el.opacity"
          :stroke-width="el.strokeWidth"
        />
        <rect
          v-if="el.shape === 'wall'"
          :key="'v' + i"
          :x="el.x"
          :y="el.y"
          :width="el.w"
          :height="el.h"
          :rx="el.rx"
          :class="el.classes"
          :transform="el.transform"
          :opacity="el.opacity"
          :stroke-width="el.strokeWidth"
        />
        <g v-if="el.shape === 'arrow'" :key="'v' + i" :opacity="el.opacity">
          <line
            :x1="el.x1"
            :y1="el.y1"
            :x2="el.x2"
            :y2="el.y2"
            :class="el.borderClass"
            :stroke-width="el.borderStrokeWidth"
            stroke-linecap="round"
          />
          <!-- Where it leaves, under the arrowhead: on a short arrow its
               tip reaches into the arrowhead, which covers it -->
          <g v-for="(drop, di) in el.drops" :key="'d' + di">
            <polygon
              v-if="drop.isPickup"
              :points="drop.bgPoints"
              :class="[el.headClass, el.headBorderClass]"
              :stroke-width="el.headBorderWidth"
            />
          </g>
          <polygon
            :points="el.headPoints"
            :class="[el.headClass, el.headBorderClass]"
            :stroke-width="el.headBorderWidth"
          />
          <line
            :x1="el.x1"
            :y1="el.y1"
            :x2="el.x2"
            :y2="el.y2"
            :class="el.classes"
            :stroke-width="el.strokeWidth"
            stroke-linecap="round"
          />
          <!-- The drops' discs over the line, which would else cross one
               in another colour -->
          <g v-for="(drop, di) in el.drops" :key="'c' + di">
            <circle
              v-if="!drop.inHead && !drop.isPickup"
              :cx="drop.cx"
              :cy="drop.cy"
              :r="drop.r"
              :class="['head-p' + drop.color, 'head-border-p' + drop.color]"
              :stroke-width="el.headBorderWidth"
            />
          </g>
          <g v-for="(drop, di) in el.drops" :key="'t' + di">
            <text
              v-if="drop.count !== null"
              :x="drop.cx"
              :y="drop.cy"
              :font-size="drop.fontSize"
              :class="['drop-count', 'drop-count-p' + drop.color]"
              text-anchor="middle"
              :dominant-baseline="dropCountDominantBaseline"
              :alignment-baseline="dropCountAlignmentBaseline"
            >
              {{ drop.count }}
            </text>
          </g>
        </g>
      </template>
    </svg>
  </transition-group>
</template>

<script>
import { transformCoord } from "src/utils/boardTransform";
import {
  DIMMED,
  PLACEMENT_OUTLINE,
  arrowLanes,
  dropColors,
  laneOffset,
  sizeOf,
  suggestedMoves,
  suggestionsHidden,
} from "../../utils/suggestions";

export default {
  name: "AnalysisOverlay",
  created() {
    this.DIMMED = DIMMED;
  },
  computed: {
    active() {
      return this.$store.state.ui.showAnalysisBoard;
    },
    board3D() {
      return this.$store.state.ui.board3D;
    },
    // Faded out while pieces are in the hand
    hidden() {
      return suggestionsHidden(this.$store.state);
    },
    boardSquares() {
      return this.$store.state.game.board.squares;
    },
    boardPieces() {
      return this.$store.state.game.board.pieces;
    },
    boardSize() {
      return this.$store.state.game.config.size;
    },
    analysisState() {
      return this.$store.state.analysis || {};
    },
    tps() {
      return this.$store.state.game.position.tps;
    },
    turn() {
      return this.$store.state.game.position.turn;
    },
    transform() {
      return this.$store.state.ui.boardTransform;
    },
    hoveredOverlayPlyText() {
      return this.analysisState.hoveredOverlayPlyText || null;
    },
    isFirefox() {
      if (typeof navigator === "undefined") return false;
      const ua = navigator.userAgent || "";
      return /firefox/i.test(ua) && !/seamonkey/i.test(ua);
    },
    dropCountDominantBaseline() {
      return this.isFirefox ? "central" : "middle";
    },
    dropCountAlignmentBaseline() {
      return this.isFirefox ? null : "middle";
    },
    pieceBorderWidth() {
      const theme = this.$store.state.ui.theme;
      const v = theme && theme.vars && theme.vars["piece-border-width"];
      return (v != null ? Number(v) : 1) * 0.013 * 0.5;
    },
    // The suggested moves shown, by the rules shared with the 3D board
    moves() {
      return suggestedMoves({
        state: this.$store.state,
        getters: this.$store.getters,
      });
    },
    vizLayers() {
      if (this.moves.length === 0) return [];

      const layers = [];

      const placements = this.moves.filter((m) => m.isPlacement);
      const movements = this.moves.filter((m) => m.isMovement);

      // Placement layer (no Z offset needed)
      if (placements.length > 0) {
        const placementGroups = {};
        placements.forEach((m) => {
          const coord = m.ply.column + m.ply.row;
          if (!placementGroups[coord]) placementGroups[coord] = [];
          placementGroups[coord].push(m);
        });

        for (const coord in placementGroups) {
          const group = placementGroups[coord];
          const center = this.coordToSvg(coord);
          const offsets = this.getGroupOffsets(group.length);
          const scale = 0.75;

          group.forEach((m, i) => {
            const elements = [];
            const el = this.createStoneElement(m, center, offsets[i], scale);
            // TRIAL: outlined in the primary colour, outside its border:
            // a ring wholly outside the piece, which is see-through when
            // the suggestion is faint and would show an outline under it
            if (PLACEMENT_OUTLINE) {
              const out = (el.strokeWidth + PLACEMENT_OUTLINE) / 2;
              elements.push({
                ...el,
                ...(el.shape === "cap"
                  ? { r: el.r + out }
                  : {
                      x: el.x - out,
                      y: el.y - out,
                      w: el.w + out * 2,
                      h: el.h + out * 2,
                      rx: el.rx + out,
                    }),
                classes: "placement-outline",
                strokeWidth: PLACEMENT_OUTLINE,
              });
            }
            elements.push(el);
            layers.push({
              key: "p:" + m.ply.text,
              ply: m.ply.text,
              elements,
              style: {},
            });
          });
        }
      }

      // Group arrows that share any edge in the same direction
      const arrowGroupMap = arrowLanes(movements);

      const hoveredPlyText = this.hoveredOverlayPlyText;
      const orderedMovements = hoveredPlyText
        ? [
            ...movements.filter((m) => m.ply.text !== hoveredPlyText),
            ...movements.filter((m) => m.ply.text === hoveredPlyText),
          ]
        : movements;

      orderedMovements.forEach((m) => {
        const groupInfo = arrowGroupMap.get(m);
        const index = groupInfo ? groupInfo.index : 0;
        const groupSize = groupInfo ? groupInfo.groupSize : 1;
        const el = this.createArrowElement(m, index, groupSize);
        if (!el) return;

        let style = {};
        if (this.board3D && m.ply.squares) {
          let maxHeight = 0;
          m.ply.squares.forEach((coord) => {
            const sq = this.boardSquares[coord];
            if (sq && sq.pieces) {
              maxHeight = Math.max(maxHeight, sq.pieces.length);
            }
          });
          if (maxHeight > 0) {
            const z = (maxHeight - 1) / 5 + 0.15;
            style = {
              transform: `translateZ(calc(var(--square-size) * ${z}))`,
            };
          }
        }
        if (hoveredPlyText && m.ply.text === hoveredPlyText) {
          style = {
            ...style,
            zIndex: 1,
          };
        }
        layers.push({
          key: "a:" + m.ply.text,
          ply: m.ply.text,
          elements: [el],
          style,
        });
      });

      // While a suggestion drawn here is hovered, the others show at DIMMED
      // of their strength (as on the 3D board: a hovered ply with no layer
      // dims none)
      const named =
        !!hoveredPlyText &&
        layers.some((layer) => layer.ply === hoveredPlyText);
      layers.forEach(
        (layer) => (layer.dimmed = named && layer.ply !== hoveredPlyText)
      );

      return layers;
    },
    // Whether any layer is dimmed now
    dimming() {
      return this.vizLayers.some((layer) => layer.dimmed);
    },
  },
  methods: {
    coordToSvg(coord) {
      const s = this.boardSize;

      const { x, y } = transformCoord(coord, s, this.transform);

      return { x: x + 0.5, y: s - 0.5 - y };
    },

    getGroupOffsets(count) {
      if (count === 1) return [{ dx: 0, dy: 0 }];

      const perRow = 2;
      const spacing = 0.34;
      const offsets = [];
      const rows = Math.ceil(count / perRow);
      const totalHeight = (rows - 1) * spacing;

      for (let i = 0; i < count; i++) {
        const row = Math.floor(i / perRow);
        const itemsInRow = Math.min(perRow, count - row * perRow);
        const col = i % perRow;
        const rowWidth = (itemsInRow - 1) * spacing;
        const dx = -rowWidth / 2 + col * spacing;
        const dy = -totalHeight / 2 + row * spacing;
        offsets.push({ dx, dy });
      }
      return offsets;
    },

    createStoneElement(move, center, offset, scale) {
      const cx = center.x + offset.dx;
      const cy = center.y + offset.dy;
      const p = move.color;
      const strengthScale = sizeOf(move);
      const visualScale = scale * strengthScale;

      const sw = this.pieceBorderWidth;

      if (move.kind === "cap") {
        const r = 0.17 * visualScale;
        return {
          shape: "cap",
          cx,
          cy,
          r,
          classes: "cap-p" + p,
          opacity: move.strength,
          strokeWidth: sw,
        };
      } else if (move.kind === "wall") {
        const w = 0.1 * visualScale;
        const h = 0.35 * visualScale;
        return {
          shape: "wall",
          x: cx - w / 2,
          y: cy - h / 2,
          w,
          h,
          rx: w * 0.15,
          classes: "wall-p" + p,
          transform: `rotate(${p === 1 ? -45 : 45}, ${cx}, ${cy})`,
          opacity: move.strength,
          strokeWidth: sw,
        };
      } else {
        const sz = 0.35 * visualScale;
        return {
          shape: "flat",
          x: cx - sz / 2,
          y: cy - sz / 2,
          w: sz,
          h: sz,
          rx: sz * 0.12,
          classes: "stone-p" + p,
          opacity: move.strength,
          strokeWidth: sw,
        };
      }
    },

    createArrowElement(move, indexInGroup, groupSize) {
      const ply = move.ply;
      const squares = ply.squares;
      if (!squares || squares.length < 2) return null;
      const strengthScale = sizeOf(move);

      const from = this.coordToSvg(squares[0]);
      const to = this.coordToSvg(squares[squares.length - 1]);
      const p = move.color;

      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const len = Math.sqrt(dx * dx + dy * dy);
      if (len === 0) return null;

      const ndx = dx / len;
      const ndy = dy / len;

      // Perpendicular offset for grouped arrows
      const perpOffset = laneOffset({ index: indexInGroup, groupSize });
      // World-consistent perpendicular so opposite directions do not collapse
      const isVertical = Math.abs(dy) > Math.abs(dx);
      const px = isVertical ? 1 : 0;
      const py = isVertical ? 0 : 1;
      const ox = px * perpOffset;
      const oy = py * perpOffset;

      const startShorten = 0.3;
      const endShorten = 0.15;
      const headLen = 0.2;
      const headHalf = 0.1;
      const borderWidth = this.pieceBorderWidth;
      const strokeWidth = 0.08 * strengthScale;
      const borderStrokeWidth = strokeWidth + borderWidth * 2;
      const shaftStartInset = 0.05;
      const pickup = parseInt(ply.pieceCount, 10) || 1;

      // Determine if this arrow is vertical on screen (after board transform)
      const isVerticalOnScreen = Math.abs(dy) > Math.abs(dx);
      let bottomOffset = 0;

      if (isVerticalOnScreen && !this.board3D) {
        // Find which square is visually lower in SVG coordinates
        // SVG y increases downward, so larger y = lower on screen
        const fromIsBottom = from.y > to.y;
        const bottomSquare = fromIsBottom
          ? squares[0]
          : squares[squares.length - 1];
        const sq = this.boardSquares[bottomSquare];
        if (sq && sq.pieces && sq.pieces.length > 0) {
          const SPACING = 0.07; // 7% of square size
          const stackHeight = sq.pieces.length;
          const topRef = sq.piece || sq.pieces[stackHeight - 1];
          const topPiece =
            typeof topRef === "string" ? this.boardPieces[topRef] : topRef;
          const topIsWall =
            !!topPiece &&
            (topPiece.isStanding ||
              topPiece.typeCode === "S" ||
              topPiece.type === "wall");
          // Stacks taller than boardSize overflow (top piece clamps at boardSize-1 levels).
          const effectiveTop = Math.min(stackHeight - 1, this.boardSize - 1);
          // Wall stacks are lowered by one SPACING in 2D, so subtract it.
          let offset = SPACING * effectiveTop;
          if (topIsWall && stackHeight > 1) {
            offset -= SPACING;
          }
          bottomOffset = offset;
        }
      }

      // Tip of the arrowhead
      const tipX = to.x - ndx * endShorten + ox;
      const tipY = to.y - ndy * endShorten + oy;
      // Base center of the arrowhead
      let baseX = tipX - ndx * headLen;
      let baseY = tipY - ndy * headLen;

      // Compute final arrowhead tip position early for drop count calculation
      let finalTipX = tipX;
      let finalTipY = tipY;
      let sourceAdvance = startShorten;

      // Line stops at arrowhead base
      // For vertical arrows, shorten from bottom side by the stack height offset
      let x1 = from.x + ndx * (startShorten + shaftStartInset) + ox;
      let y1 = from.y + ndy * (startShorten + shaftStartInset) + oy;
      let x2 = baseX;
      let y2 = baseY;

      if (isVerticalOnScreen && !this.board3D && bottomOffset > 0) {
        // Apply additional offset to the bottom-most endpoint
        // SVG y increases downward, so larger y = visually lower
        // If from.y > to.y: from is lower on screen, arrow points up, offset at source
        // If from.y < to.y: to is lower on screen, arrow points down, offset at destination
        if (from.y > to.y) {
          // Arrow points up, from is lower - offset the source end
          sourceAdvance = startShorten + bottomOffset;
          x1 = from.x + ndx * (sourceAdvance + shaftStartInset) + ox;
          y1 = from.y + ndy * (sourceAdvance + shaftStartInset) + oy;
        } else {
          // Arrow points down, to is lower - offset the destination end
          const adjustedEndShorten = endShorten + bottomOffset;
          finalTipX = to.x - ndx * adjustedEndShorten + ox;
          finalTipY = to.y - ndy * adjustedEndShorten + oy;
          baseX = finalTipX - ndx * headLen;
          baseY = finalTipY - ndy * headLen;
          x2 = baseX;
          y2 = baseY;
        }
      }

      // (a line that would begin past the arrowhead's base begins at it)
      if ((x2 - x1) * ndx + (y2 - y1) * ndy < 0) {
        x1 = x2;
        y1 = y2;
      }

      // Arrowhead wing points (perpendicular to direction)
      const lx = baseX + px * headHalf;
      const ly = baseY + py * headHalf;
      const rx = baseX - px * headHalf;
      const ry = baseY - py * headHalf;

      // Compute drop count indicators
      const drops = [];
      // Each drop's count is in the colour of the piece that ends up on top
      // there; the count picked up, in the mover's
      const colors = dropColors(ply, this.$store.state.game.board);
      const dist = ply.distribution;
      const isWholeStack = dist && dist.length === 1;
      const r = 0.08;
      const fontSize = 0.1;

      if (dist && squares.length > 1) {
        // Check if we should show pickup count
        const sourceCoord = squares[0];
        const sourceSq = this.boardSquares[sourceCoord];
        const sourceHeight =
          sourceSq && sourceSq.pieces ? sourceSq.pieces.length : 0;
        const showPickup = pickup > 1 || sourceHeight > 1;

        // Pickup arrowhead background (always shown)
        // Shift center forward so it doesn't overlap the stack
        const pCx = from.x + ox + ndx * (sourceAdvance + 0.03);
        const pCy = from.y + oy + ndy * (sourceAdvance + 0.03);
        const pLen = 0.2;
        const pHalf = 0.1;
        const pTipX = pCx + ndx * pLen * 0.6;
        const pTipY = pCy + ndy * pLen * 0.6;
        const pBackX = pCx - ndx * pLen * 0.4;
        const pBackY = pCy - ndy * pLen * 0.4;
        const plx = pBackX + px * pHalf;
        const ply2 = pBackY + py * pHalf;
        const prx = pBackX - px * pHalf;
        const pry = pBackY - py * pHalf;
        // Text position closer to base (1/3 from base)
        const tCx = pBackX + (pTipX - pBackX) * 0.3;
        const tCy = pBackY + (pTipY - pBackY) * 0.3;
        drops.push({
          cx: tCx,
          cy: tCy,
          r,
          fontSize,
          count: showPickup ? pickup : null,
          color: p,
          isPickup: true,
          bgPoints: `${pTipX},${pTipY} ${plx},${ply2} ${prx},${pry}`,
        });

        if (!isWholeStack) {
          // Intermediate drop counts (not the last one)
          for (let si = 1; si < squares.length - 1; si++) {
            const count = parseInt(dist[si - 1], 10);
            if (isNaN(count)) continue;
            const sq = this.coordToSvg(squares[si]);
            const sqToX1x = sq.x - (from.x + ox);
            const sqToX1y = sq.y - (from.y + oy);
            const proj = sqToX1x * ndx + sqToX1y * ndy;
            const cx = from.x + ox + ndx * proj;
            const cy = from.y + oy + ndy * proj;
            drops.push({
              cx,
              cy,
              r,
              fontSize,
              count,
              color: colors[si - 1] || p,
            });
          }
          // Final drop count inside arrowhead (no circle)
          const lastCount = parseInt(dist[dist.length - 1], 10);
          if (!isNaN(lastCount)) {
            // Closer to base of arrowhead (1/3 from base)
            const hcx = baseX + (finalTipX - baseX) * 0.3;
            const hcy = baseY + (finalTipY - baseY) * 0.3;
            drops.push({
              cx: hcx,
              cy: hcy,
              r,
              fontSize,
              count: lastCount,
              color: colors[dist.length - 1] || p,
              inHead: true,
            });
          }
        }
      }

      return {
        shape: "arrow",
        x1,
        y1,
        x2,
        y2,
        headPoints: `${finalTipX},${finalTipY} ${lx},${ly} ${rx},${ry}`,
        headClass: "head-p" + p,
        headBorderClass: "head-border-p" + p,
        borderClass: "arrow-border-p" + p,
        classes: "arrow-p" + p,
        strokeWidth,
        borderStrokeWidth,
        headBorderWidth: borderWidth,
        opacity: move.strength,
        drops,
      };
    },
  },
};
</script>

<style lang="scss">
.analysis-overlay-wrap {
  pointer-events: none;
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  z-index: 2;
}
.analysis-overlay-wrap-3d {
  transform-style: preserve-3d;
}
.analysis-overlay {
  pointer-events: none;
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  // Faded out while pieces are in the hand: each layer, not the wrap, whose
  // opacity would flatten the 2.5D board's layers onto the board meanwhile
  transition: opacity $transition-duration $transition-easing;
  .analysis-overlay-wrap.hidden & {
    opacity: 0;
  }
  // While another suggestion is hovered, easing as the 3D board's do
  &.dimmed {
    opacity: var(--dimmed);
  }
  &.analysis-fade-enter,
  &.analysis-fade-leave-to {
    opacity: 0;
  }
  .board-container.no-animations & {
    transition: none;
  }

  .placement-outline {
    fill: none;
    stroke: var(--q-color-primary);
    stroke-linejoin: round;
  }
  .stone-p1 {
    fill: var(--q-color-player1flatOpaque);
    stroke: var(--q-color-player1border);
  }
  .stone-p2 {
    fill: var(--q-color-player2flatOpaque);
    stroke: var(--q-color-player2border);
  }
  .wall-p1 {
    fill: var(--q-color-player1wall);
    stroke: var(--q-color-player1border);
  }
  .wall-p2 {
    fill: var(--q-color-player2wall);
    stroke: var(--q-color-player2border);
  }
  .cap-p1 {
    fill: var(--q-color-player1special);
    stroke: var(--q-color-player1capborder);
  }
  .cap-p2 {
    fill: var(--q-color-player2special);
    stroke: var(--q-color-player2capborder);
  }
  .arrow-p1 {
    stroke: var(--q-color-player1flatOpaque);
  }
  .arrow-p2 {
    stroke: var(--q-color-player2flatOpaque);
  }
  .arrow-border-p1 {
    stroke: var(--q-color-player1border);
  }
  .arrow-border-p2 {
    stroke: var(--q-color-player2border);
  }
  .head-p1 {
    fill: var(--q-color-player1flatOpaque);
  }
  .head-p2 {
    fill: var(--q-color-player2flatOpaque);
  }
  .head-border-p1 {
    stroke: var(--q-color-player1border);
    stroke-linejoin: round;
  }
  .head-border-p2 {
    stroke: var(--q-color-player2border);
    stroke-linejoin: round;
  }
  .drop-count {
    font-family: sans-serif;
    font-weight: 700;
  }
  .drop-count-p1 {
    fill: var(--q-color-textDark);
    body.player1FlatDark & {
      fill: var(--q-color-textLight);
    }
  }
  .drop-count-p2 {
    fill: var(--q-color-textDark);
    body.player2FlatDark & {
      fill: var(--q-color-textLight);
    }
  }
}
</style>
