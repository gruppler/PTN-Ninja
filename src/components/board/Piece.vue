<template>
  <div
    class="piece"
    :class="{ crossing }"
    @transitionend="transitionEnded"
    @transitioncancel="releaseCancelled"
    :style="{
      '--x': x,
      '--y': y,
      '--z': z,
      '--reserve-y': reserveY,
      zIndex: shownZIndex,
    }"
  >
    <div
      @click.left="select()"
      @click.right.prevent="select(true)"
      ref="stone"
      class="stone"
      :class="{
        ['p' + piece.color]: true,
        C: piece.isCapstone,
        S: piece.isStanding,
        overflow: piece.z < overflow,
        unplayed: !square,
        firstSelected,
        immovable,
        'fade-buried': buried === 'fade',
        'mini-buried': buried === 'mini',
        selectable,
        ply: isPlyPiece,
        'instant-radius': instantRadius,
      }"
    />
    <!-- Always there, hidden unless the piece is the ply's, so that it takes
         the stone's shape as the stone does: a reserve flat played as a
         wall stands up on its way, ring and all, rather than leaving the
         reserve as a wall -->
    <div
      class="stone ring"
      :class="{
        ['p' + piece.color]: true,
        C: piece.isCapstone,
        S: piece.isStanding,
        'ring-hidden': !isPlyPiece,
      }"
    />
    <span
      v-if="stackCount && useCenterStackCounts"
      class="stack-count"
      :style="{ color: stackCountTextColor }"
    >
      {{ stackCount }}
    </span>
  </div>
</template>

<script>
import { last } from "lodash";
import { pieceIsSelectable, selectReservePiece } from "./boardInput";
import {
  isPlyPiece as plyPieceRule,
  isPlyReservePiece,
} from "../../utils/moveHighlight";
import { animationSpeedOf } from "../../utils/animationSpeed";

const SELECTED_GAP = 3;

// The longest a piece moving lower keeps its old z-index, in case its move's
// transition never ends, at 1× (Animation Speed)
const Z_INDEX_HOLD = 1000;

// The z-index between one piece of a stack and the next
const Z_INDEX_LEVEL = 1000;

// The z-index of a piece on its way between the reserve and the board, over
// any stack
const Z_INDEX_FLIGHT = 100 * Z_INDEX_LEVEL;
const SPACING = 7;
// How far above the one before it, in pieces, the tilted board draws a
// buried piece it draws as 2D does: enough to keep them in order
const MINI_DEPTH = 0.05;

export default {
  name: "Piece",
  props: {
    id: String,
    // Whether the board is tilted (Board's)
    board3D: Boolean,
  },
  data() {
    return {
      instantRadius: false,
      heldZIndex: null,
      // On its way between the reserve and the board (see reserveY)
      crossing: false,
    };
  },
  computed: {
    game() {
      return this.$store.state.game || {};
    },
    board() {
      return this.game.board;
    },
    config() {
      return this.game.config || {};
    },
    stackColor() {
      if (this.config.openingSwap && this.piece.type !== "cap") {
        if (this.id === "1f1" || this.id === "2f1") {
          return this.piece.color === 1 ? 2 : 1;
        }
        if (this.config.openingDoubleBlackStack && this.id === "2f2") {
          return 1;
        }
      }
      return this.piece.color;
    },
    stackIndex() {
      if (this.config.openingDoubleBlackStack && this.piece.type !== "cap") {
        if (this.piece.color === 1 && this.stackColor === 1) {
          // Shift white's own pieces up by 1 to make room for the 2 DBS pieces
          // (index 0 became stackColor 2, so index 1 is the first here, offset to 2)
          return this.piece.index + 1;
        }
        if (this.piece.color === 2 && this.stackColor === 2) {
          // Shift black's remaining pieces up by 1 to leave a gap of 2
          // after the swap piece at position 0
          return this.piece.index + 1;
        }
      }
      return this.piece.index;
    },
    pieceCounts() {
      return this.config.pieceCounts[this.stackColor];
    },
    dbsExtra() {
      // In DBS mode, own-color pieces are shifted by +1 in stackIndex,
      // so the maximum stackIndex reaches total (instead of total - 1).
      // Adding +1 to numerator and denominator rescales positions so that
      // the bottom piece sits at the baseline without overflow.
      return this.config.openingDoubleBlackStack ? 1 : 0;
    },
    piece() {
      return this.board.pieces[this.id];
    },
    square() {
      return this.piece.square ? this.board.squares[this.piece.square] : null;
    },
    immovable() {
      return this.square ? this.piece.isImmovable : false;
    },
    selectable() {
      return pieceIsSelectable(this, this.id);
    },
    overflow() {
      return this.square
        ? Math.max(0, this.square.pieces.length - 10 - this.config.size)
        : 0;
    },
    isSelected() {
      return this.piece.isSelected;
    },
    firstSelected() {
      return (
        this.isSelected && this.piece.id === this.game.selected.pieces[0].id
      );
    },
    // How the tilted views draw the pieces buried past the carry limit
    buried() {
      return this.$store.state.ui.board3DBuried;
    },
    // Whether the tilted board draws this piece as the 2D board does, small
    // beside its stack
    mini() {
      return this.board3D && this.immovable && this.buried === "mini";
    },
    // How many of this piece's stack are buried, with "mini": the pieces on
    // them start from the board, as in 2D
    buriedBelow() {
      return this.board3D && this.buried === "mini" && !this.immovable
        ? Math.max(0, this.square.pieces.length - this.config.size)
        : 0;
    },
    // Whether this piece belongs to the current ply, when those are being
    // highlighted. Each such piece wears a ring of its own, on top of it:
    // on the board, or in the reserve for a placement not yet done.
    isPlyPiece() {
      if (!this.$store.state.ui.highlightPieces) {
        return false;
      }
      if (!this.square) {
        return (
          this.$store.state.ui.unplayedPieces &&
          isPlyReservePiece(
            this.piece,
            this.$store.getters["game/plyReservePieces"]
          )
        );
      }
      return plyPieceRule(
        this.piece,
        this.square.pieces.length,
        this.$store.getters["game/plyPieceCounts"]
      );
    },
    ringedShape() {
      return this.isPlyPiece + ":" + this.piece.isStanding;
    },
    stackCounts() {
      return this.$store.state.ui.stackCounts;
    },
    centerStackCounts() {
      return this.$store.state.ui.centerStackCounts;
    },
    useCenterStackCounts() {
      return (
        this.centerStackCounts ||
        (this.$store.state.ui.axisLabels &&
          this.$store.state.ui.axisLabelsSmall)
      );
    },
    disableStackCounts() {
      const disabled = this.$store.getters["game/disabledOptions"];
      return disabled && disabled.includes("stackCounts");
    },
    isTopPiece() {
      return this.square && this.piece.z === this.square.pieces.length - 1;
    },
    isSquareHovered() {
      return this.square && this.game.hoveredSquare === this.piece.square;
    },
    stackCount() {
      if (!this.square || this.disableStackCounts) return "";
      if (
        !this.stackCounts &&
        !this.square.isSelected &&
        !this.isSquareHovered
      ) {
        return "";
      }
      if (!this.isTopPiece) return "";
      // During a move, show the count of pieces still in hand
      const selectedSquares = this.game.selected.squares;
      if (
        this.square.isSelected &&
        selectedSquares.length > 0 &&
        this.piece.square === last(selectedSquares).static.coord
      ) {
        const moveset = this.game.selected.moveset;
        if (selectedSquares.length === 1) {
          // On the original square, show remaining count
          const picked = moveset[0] || 0;
          const dropped = moveset.slice(1).reduce((sum, n) => sum + n, 0);
          const remaining = picked - dropped;
          return remaining > 0 ? remaining : "";
        } else {
          // On a subsequent square, show the drop count for this square
          const dropCount = moveset[selectedSquares.length - 1];
          return dropCount > 0 ? dropCount : "";
        }
      }
      const count = this.square.pieces.length;
      return count > 1 ? count : "";
    },
    stackCountTextColor() {
      const theme = this.$store.state.ui.theme || {};
      // (the colour under it: a capstone's, a wall's or a flat's)
      const darknessKey = `player${this.piece.color}${
        this.piece.isCapstone
          ? "Special"
          : this.piece.isStanding
          ? "Wall"
          : "Flat"
      }Dark`;
      return theme[darknessKey]
        ? "var(--q-color-textLight)"
        : "var(--q-color-textDark)";
    },
    isVertical() {
      return this.$store.state.ui.isVertical;
    },
    // Whether the reserve under the board lies below the large coordinates'
    // row (Board.vue's labelsBetween), that row's height (--reserve-gap)
    // further down, as layout.js's unplayedPlace puts it
    reserveGap() {
      return this.$store.getters["ui/labelsBetween"](this.isVertical);
    },
    // How much further down than its place (y) a reserve piece under the
    // board lies: the gap (its `translate`, apart from its transform). It
    // goes with the gap's row: easing with it while the large coordinates
    // are turned on or off (Board.vue's .gap-easing), else at once, never
    // easing after a row that has jumped; and on its way between the
    // reserve and the board (`crossing`), with its move.
    reserveY() {
      return this.isVertical && this.reserveGap && !this.square
        ? "var(--reserve-gap)"
        : "0px";
    },
    onBoard() {
      return Boolean(this.square);
    },
    transform() {
      return this.$store.state.ui.boardTransform;
    },
    row() {
      if (!this.square) {
        return null;
      }
      let row = this.piece[this.transform[0] % 2 ? "x" : "y"];
      if (this.transform[0] === 1 || this.transform[0] === 2) {
        row = this.config.size - row - 1;
      }
      return row;
    },
    col() {
      if (!this.square) {
        return null;
      }
      let col = this.piece[this.transform[0] % 2 ? "y" : "x"];
      let rotation = (this.transform[0] + 2 * this.transform[1]) % 4;
      if (rotation === 2 || rotation === 3) {
        col = this.config.size - col - 1;
      }
      return col;
    },
    x() {
      let x;
      if (this.square) {
        // Played piece
        x = 100 * this.col;
      } else {
        // Unplayed piece
        return this.unplayedX;
      }
      return x + "%";
    },
    // In the tilted view, how far along its player's column (or row) of
    // piles the piece's pile is, from 0 (its first pile) to 1 (its
    // capstones): each player's flats in piles of the board's size
    pileAlong() {
      if (this.piece.isCapstone) {
        return 1;
      }
      const groupSize = this.config.size;
      const groupIndex = Math.floor(
        (this.pieceCounts[this.piece.type] -
          this.stackIndex -
          1 +
          this.dbsExtra) /
          groupSize
      );
      const totalGroups =
        Math.ceil((this.pieceCounts.flat + this.dbsExtra) / groupSize) -
        1 * !this.pieceCounts.cap;
      return groupIndex / (totalGroups || 1);
    },
    // Whether the 2D board lays the reserve under it as the 3D board does
    // (Vertical Layout Style: Full; the store's ui/fullLayout)
    fullLayout() {
      return this.$store.getters["ui/fullLayout"];
    },
    // On the 2D board, how far along its player's line the piece lies, from
    // 0 (the first to be played) to 1 (its last capstone)
    lineAlong() {
      let n = this.pieceCounts.total - this.stackIndex - 1 + this.dbsExtra;
      if (!this.piece.isCapstone) {
        n -= this.pieceCounts.cap;
      }
      return n / (this.pieceCounts.total - 1 + this.dbsExtra);
    },
    unplayedX() {
      let x;
      if (this.isVertical && this.board3D) {
        // Vertical Layout, tilted: the horizontal layout's two columns
        // laid as two rows across the panel, each player's piles from the
        // left to its capstones at the right
        x = 100 * (this.config.size - 1) * this.pileAlong;
      } else if (this.isVertical && this.fullLayout) {
        // Vertical Layout, Full: the horizontal layout's two columns laid
        // as two rows across the panel, where the tilted views have their
        // piles, each player's pieces from the left to its capstones at
        // the right
        x = 100 * (this.config.size - 1) * this.lineAlong;
      } else if (this.isVertical) {
        // Vertical Layout
        const spacing = -0.125;
        x = this.config.size / 2 - 1 - spacing;
        // 2D
        if (this.piece.isCapstone) {
          x *= this.pieceCounts.total - this.stackIndex - 1 + this.dbsExtra;
        } else {
          x *=
            this.pieceCounts.total -
            this.stackIndex -
            this.pieceCounts.cap -
            1 +
            this.dbsExtra;
        }
        x /= this.pieceCounts.total - 1 + this.dbsExtra;
        if (this.stackColor === 1) {
          x = this.config.size / 2 - 1 - x - spacing;
        } else {
          x = this.config.size / 2 + x + spacing;
        }
        x *= 100;
      } else {
        // Horizontal Layout
        x = 100 * this.config.size + 75 * (this.stackColor === 2);
      }
      return x + "%";
    },
    y() {
      let y;
      if (this.square) {
        // Played piece
        y = 100 * this.row;
        if (!this.board3D || this.mini) {
          // 2D, or a buried piece the tilted board draws as 2D does
          y += this.stackOffset(this.piece);
        }
      } else {
        // Unplayed piece
        return this.unplayedY;
      }
      return -y + "%";
    },
    unplayedY() {
      let y;
      if (this.isVertical && this.board3D) {
        // Vertical Layout, tilted: player 1's row by the board, player 2's
        // in front of it, as far apart and as far from the panel's edges
        // as the horizontal layout's columns (and the gap, reserveY)
        y = 100 + 75 * (this.stackColor === 2);
      } else if (this.isVertical && this.fullLayout) {
        // Vertical Layout, Full: the same two rows (and the gap, reserveY)
        y = 100 + 75 * (this.stackColor === 2);
        if (this.isSelected) {
          y -= SPACING * SELECTED_GAP;
        }
      } else if (this.isVertical) {
        // Vertical Layout (and the gap, reserveY)
        y = 100;
        if (this.isSelected) {
          y -= SPACING * SELECTED_GAP;
        }
      } else {
        // Horizontal Layout
        y = 1 - this.config.size;
        if (this.board3D) {
          // 3D
          y *= 100 * this.pileAlong;
        } else {
          // 2D
          if (this.piece.isCapstone) {
            y *= this.pieceCounts.total - this.stackIndex - 1 + this.dbsExtra;
          } else {
            y *=
              this.pieceCounts.total -
              this.stackIndex -
              this.pieceCounts.cap -
              1 +
              this.dbsExtra;
          }
          y /= this.pieceCounts.total - 1 + this.dbsExtra;
          y *= 100;
          if (this.isSelected) {
            y -= SPACING * SELECTED_GAP;
          }
        }
      }
      return y + "%";
    },
    // Depth in fifths of an em: the 2.5D board translates by it, and the 2D
    // board stacks pieces in the same order by z-index (as the 2.5D board
    // does while they rise from one height, coming from 2D)
    z() {
      return this.depth / 5 + "em";
    },
    zIndex() {
      return Math.round(this.depth * Z_INDEX_LEVEL) + Z_INDEX_LEVEL;
    },
    zKey() {
      return this.zIndex + ":" + Number(Boolean(this.square));
    },
    shownZIndex() {
      return this.heldZIndex === null ? this.zIndex : this.heldZIndex;
    },
    depth() {
      let z;
      if (this.square) {
        z = this.piece.z + this.isSelected * SELECTED_GAP;
        if (!this.board3D) {
          // 2D
          if (this.piece.isImmovable) {
            z -= this.overflow;
          }
        } else if (this.mini) {
          // Lying on the board, each a little over the one before
          z = (this.piece.z - this.overflow) * MINI_DEPTH;
        } else {
          z -= this.buriedBelow;
        }
      } else {
        // Unplayed piece
        return this.unplayedZ;
      }
      return z || 0.0005;
    },
    unplayedZ() {
      let z;
      if (this.board3D) {
        // 3D: in piles of the board's size, in either layout
        z =
          (this.pieceCounts[this.piece.type] -
            this.stackIndex -
            1 +
            (this.piece.isCapstone ? 0 : this.dbsExtra)) %
          this.config.size;
        if (
          this.dbsExtra &&
          !this.piece.isCapstone &&
          this.stackColor === 2 &&
          this.stackIndex === 0
        ) {
          // The flat lent to player 2 has two empty places under it (where
          // the double stack would be): it rests on what's below them
          z -= Math.min(z, 2);
        }
      } else {
        // 2D
        z = (this.pieceCounts.total - this.stackIndex) / this.pieceCounts.total;
        if (this.piece.type !== "cap") {
          z -= this.pieceCounts.cap;
        }
        if (this.stackColor === 1) {
          z += 1;
        } else {
          z += this.config.size - 1;
        }
      }
      if (this.isSelected) {
        z += SELECTED_GAP;
      }
      return z;
    },
  },
  watch: {
    // While a piece moves, its z-index is the one that suits the trip rather
    // than the one it will rest at:
    // - between the reserve and the board, it passes over every stack;
    // - to a lower place, it stays just under its old level, so it leaves over
    //   the stack it was on, and, when other pieces land on top of it, just
    //   over its new level, so it arrives under them.
    // A piece moving higher takes the new z-index at once, to arrive over its
    // stack. The key holds the z-index and whether the piece is on the board.
    zKey(key, previousKey) {
      const [zIndex, placed] = key.split(":").map(Number);
      const [previous, wasPlaced] = previousKey.split(":").map(Number);
      // Measured against what is shown, since a move can change the z-index
      // more than once before the piece arrives
      const shown = this.heldZIndex === null ? previous : this.heldZIndex;
      let held = null;
      if (!this.board3D && this.$store.state.ui.animateBoard) {
        if (placed !== wasPlaced) {
          held = Z_INDEX_FLIGHT;
        } else if (shown === Z_INDEX_FLIGHT) {
          held = shown;
        } else if (zIndex < shown) {
          held = shown - (this.heldZIndex === null ? Z_INDEX_LEVEL / 2 : 0);
          if (placed && !this.isTopPiece) {
            held = Math.min(held, zIndex + Z_INDEX_LEVEL / 2);
          }
          held = Math.max(held, zIndex);
        }
      }
      clearTimeout(this.zIndexTimer);
      this.heldZIndex = held;
      if (held !== null) {
        // Let go when the piece arrives. The timer is for a move with no
        // transition to end; it runs long because the board can take a while
        // to render the move, and the transition only starts then.
        this.zIndexTimer = setTimeout(
          this.releaseZIndex,
          Z_INDEX_HOLD / animationSpeedOf(this.$store.state.ui)
        );
        // Sent back before its slide began, it has nowhere to go
        this.$nextTick(() => {
          if (this.heldZIndex !== null && !this.isSliding()) {
            this.releaseZIndex();
          }
        });
      }
    },
    // Between the reserve and the board, its share of the gap under the
    // board (reserveY) eases with its move, until that ends; with none run
    // (the board's animations off, scrubbing, finishing), not at all, once
    // the move has been rendered. (The timer is for a transition that ends
    // without its end being reported.)
    onBoard() {
      this.crossing = true;
      clearTimeout(this.crossTimer);
      this.crossTimer = setTimeout(
        () => (this.crossing = false),
        Z_INDEX_HOLD / animationSpeedOf(this.$store.state.ui)
      );
      this.$nextTick(() => {
        if (
          this.crossing &&
          this.$el.getAnimations &&
          !this.$el
            .getAnimations()
            .some((animation) => animation.transitionProperty === "translate")
        ) {
          clearTimeout(this.crossTimer);
          this.crossing = false;
        }
      });
    },
    // A piece takes the ring's corners while it wears one. Those come and go
    // at once, as the ring does, rather than easing like a wall flattening,
    // so the corners skip their transition unless the piece changes shape.
    ringedShape(shape, previous) {
      const [ringed, standing] = shape.split(":");
      const [wasRinged, wasStanding] = previous.split(":");
      if (ringed !== wasRinged && standing === wasStanding) {
        this.instantRadius = true;
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            this.instantRadius = false;
          })
        );
      }
    },
  },
  beforeDestroy() {
    clearTimeout(this.zIndexTimer);
    clearTimeout(this.crossTimer);
  },
  methods: {
    // A slide cut short by the next position (Board's finishAnimations)
    // reports a cancel, not an end, and reports it late: by then the piece
    // may be sliding again for the new position, holding its place above
    // the others for that. Let go only if it isn't.
    releaseCancelled(event) {
      if (
        event.target !== this.$el ||
        event.propertyName !== "transform" ||
        (this.$el.getAnimations && this.isSliding())
      ) {
        return;
      }
      this.releaseZIndex();
    },
    // Whether it is on its way to its place (or may be, where the browser
    // can't tell)
    isSliding() {
      return (
        !this.$el.getAnimations ||
        this.$el
          .getAnimations()
          .some(
            (animation) =>
              animation.transitionProperty === "transform" &&
              animation.playState === "running"
          )
      );
    },
    transitionEnded(event) {
      this.releaseZIndex(event);
      if (event.target === this.$el && event.propertyName === "translate") {
        clearTimeout(this.crossTimer);
        this.crossing = false;
      }
    },
    releaseZIndex(event) {
      if (
        event &&
        (event.target !== this.$el || event.propertyName !== "transform")
      ) {
        return;
      }
      clearTimeout(this.zIndexTimer);
      this.heldZIndex = null;
    },
    // How far up its square the 2D board draws a piece of this piece's stack,
    // as a percentage of the square
    stackOffset(piece) {
      const pieces = this.square.pieces;
      let y = SPACING * (piece.z + piece.isSelected * SELECTED_GAP);
      if (
        pieces.length > this.config.size &&
        piece.z >= pieces.length - this.config.size
      ) {
        y -= SPACING * (pieces.length - this.config.size);
      }
      if (piece.isStanding && pieces.length > 1) {
        y -= SPACING;
      }
      if (piece.isImmovable) {
        y -= SPACING * this.overflow;
      }
      return y;
    },
    select(alt = false) {
      selectReservePiece(this, this.id, alt);
    },
  },
};
</script>

<style lang="scss">
// Registered so the stone's colors still animate, now that they're drawn as
// a background and an inset shadow rather than background-color and
// border-color
@property --stone-fill {
  syntax: "<color>";
  inherits: false;
  initial-value: transparent;
}
@property --stone-stroke {
  syntax: "<color>";
  inherits: false;
  initial-value: transparent;
}

.piece {
  position: absolute;
  bottom: 0;
  left: 0;
  will-change: transform, translate;
  // A 2D translate except on the 3D board, which needs the height. Firefox
  // splits a 3D-transformed piece where its render tiles meet and snaps each
  // part on its own, so redrawing one tile (a square's highlight fading
  // nearby) left a 1px gap through the piece until the next full redraw.
  transform: translate(var(--x), var(--y));
  .board-space.board-3D & {
    transform: translate3d(var(--x), var(--y), var(--z));
  }
  // On its way to lying flat, from 2.5D (Board's flatten), its height eases
  // down to a hair over the board: the pieces keep their order, and none is
  // so near that it changes size as the perspective goes
  .board-space.board-depth:not(.board-3D) & {
    transform: translate3d(var(--x), var(--y), calc(0.2px + var(--z) * 0.01));
  }
  // (a reserve piece's share of the gap under the board: see reserveY)
  translate: 0 var(--reserve-y);
  transition-duration: $board-transition-duration;
  transition-timing-function: $transition-easing;
  transition-property: transform, opacity;
  &.crossing,
  .board-container.gap-easing &,
  .board-container.gap-settling & {
    transition-property: transform, opacity, translate;
  }

  .stone {
    --stroke-width: calc(var(--piece-border-width) * 0.013em);
    --shadow-y: calc(var(--stroke-width) / 2 + 0.02em);
    --shadow-blur: calc(var(--stroke-width) + 0.03em);
    --shadow-y-selected: 0.2em;
    --shadow-blur-selected: 0.1em;
    position: absolute;
    bottom: 0;
    left: 0;
    width: 50%;
    height: 50%;
    margin: 25%;
    box-sizing: border-box;
    // The outline is an inset shadow over the fill, which covers the whole
    // box: a see-through fill shows the board, not the outline's color, and a
    // see-through outline shows the fill. Firefox draws real border corners
    // separately from the edges, thinner than them on some screens, so the
    // fill shows at the corners.
    --stroke: inset 0 0 0 var(--stroke-width) var(--stone-stroke);
    border-radius: 10%;
    // The fill stops half a pixel short of the edge. Where it shared the
    // edge with the outline or the ring over it, a hair of it blended in
    // around them.
    padding: 0.5px;
    background: var(--stone-fill) content-box;
    will-change: transform, box-shadow;
    transition-duration: $board-transition-duration;
    transition-timing-function: $transition-easing;
    transition-property: opacity, transform, width, height, left, border-radius,
      --stone-fill, --stone-stroke, box-shadow;
    &.instant-radius {
      transition-property: opacity, transform, width, height, left, --stone-fill,
        --stone-stroke, box-shadow;
    }

    box-shadow: var(--stroke),
      0 var(--shadow-y) var(--shadow-blur) var(--q-color-umbra);
    &.firstSelected {
      box-shadow: var(--stroke),
        0 var(--shadow-y) var(--shadow-blur) var(--q-color-umbra),
        0 var(--shadow-y-selected) var(--shadow-blur-selected)
          var(--q-color-umbra);
    }

    &.p1 {
      --stone-fill: var(--q-color-player1flat);
      --stone-stroke: var(--q-color-player1border);
    }
    &.p2 {
      --stone-fill: var(--q-color-player2flat);
      --stone-stroke: var(--q-color-player2border);
    }

    &.S {
      width: 18.75%;
      left: 15%;
      border-radius: 27%/10%;

      --offset-factor: 0.78;
      &.p1 {
        --stone-fill: var(--q-color-player1wall);
        transform: rotate(-45deg);
        box-shadow: var(--stroke),
          calc(var(--shadow-y) * -1 * var(--offset-factor))
            calc(var(--shadow-y) * var(--offset-factor)) var(--shadow-blur)
            var(--q-color-umbra);
        &.firstSelected {
          box-shadow: var(--stroke),
            calc(var(--shadow-y) * -1 * var(--offset-factor))
              calc(var(--shadow-y) * var(--offset-factor)) var(--shadow-blur)
              var(--q-color-umbra),
            calc(var(--shadow-y-selected) * -1 * var(--offset-factor))
              calc(var(--shadow-y-selected) * var(--offset-factor))
              var(--shadow-blur-selected) var(--q-color-umbra);
        }
      }
      &.p2 {
        --stone-fill: var(--q-color-player2wall);
        transform: rotate(45deg);
        box-shadow: var(--stroke),
          calc(var(--shadow-y) * var(--offset-factor))
            calc(var(--shadow-y) * var(--offset-factor)) var(--shadow-blur)
            var(--q-color-umbra);
        &.firstSelected {
          box-shadow: var(--stroke),
            calc(var(--shadow-y) * var(--offset-factor))
              calc(var(--shadow-y) * var(--offset-factor)) var(--shadow-blur)
              var(--q-color-umbra),
            calc(var(--shadow-y-selected) * var(--offset-factor))
              calc(var(--shadow-y-selected) * var(--offset-factor))
              var(--shadow-blur-selected) var(--q-color-umbra);
        }
      }
    }
    &.C {
      border-radius: 50%;
      &.p1 {
        --stone-fill: var(--q-color-player1special);
        --stone-stroke: var(--q-color-player1capborder);
      }
      &.p2 {
        --stone-fill: var(--q-color-player2special);
        --stone-stroke: var(--q-color-player2capborder);
      }
    }

    .board-space:not(.board-3D) &.immovable,
    .board-space.board-3D &.immovable.mini-buried {
      bottom: 0;
      left: 50%;
      width: 15%;
      height: 8%;
      border-radius: 15%/30%;
    }

    .board-space.board-3D &.immovable.fade-buried {
      opacity: var(--fade-buried-opacity, 0.6);
    }

    &.selectable {
      pointer-events: all;
      cursor: pointer;
    }

    &.unplayed {
      .board-container:not(.show-unplayed-pieces) & {
        pointer-events: none;
        opacity: 0;
      }
    }

    &.overflow {
      opacity: 0;
    }

    // The ring on a piece of the current ply: its border, in the ring's
    // color. A theme that draws no border gets the thinnest one. It's drawn
    // over the piece in its shape, at its edge, with the fill inside it.
    &.ply,
    &.ring {
      --ring-width: max(var(--stroke-width), 0.013em);
      // The corners are concentric, from the fill's. The piece under the ring
      // takes the ring's outer corners, so that none of it shows past them.
      --fill-corner: max(0px, 0.05em - var(--ring-width));
      --ring-corner: calc(var(--fill-corner) + var(--ring-width));
    }
    // But leaving a third of a standing stone
    &.ply.S,
    &.ring.S {
      --ring-width: min(max(var(--stroke-width), 0.013em), 0.0625em);
    }
    &.ply:not(.C),
    &.ring:not(.C) {
      border-radius: var(--ring-corner);
    }
    // The piece under the ring is outlined in the ring's color, so that the
    // hair of its edge that blends in around the ring isn't its own outline's
    &.ply:not(.ring) {
      --stone-stroke: var(--q-color-primary);
    }
    // The ring is an inset shadow of the one box, over its fill. An inner
    // box of its own would snap to the pixel grid apart from it, thickening
    // the ring on one side and thinning it on the other.
    &.ring,
    &.ring.S.p1,
    &.ring.S.p2 {
      box-shadow: inset 0 0 0 var(--ring-width) var(--q-color-primary);
      pointer-events: none;
    }
    // Shown and hidden at once, as the ring always was; only its shape
    // eases, with the stone's. Hidden, it claims no layer of its own.
    &.ring {
      transition-property: transform, width, height, left, border-radius,
        --stone-fill, --stone-stroke, box-shadow;
    }
    &.ring-hidden {
      visibility: hidden;
      will-change: auto;
    }
  }

  .stack-count {
    position: absolute;
    bottom: 25%;
    left: 0;
    right: 0;
    height: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: min(0.15em, 15px);
    line-height: 1;
    pointer-events: none;
    color: var(--q-color-textDark);
  }
}
</style>
