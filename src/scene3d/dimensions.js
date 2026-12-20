// Sizes of the pieces and the frame, in squares. No imports.

// The 2D stone: its width and depth
export const FLAT_SIZE = 0.5;
// How tall a flat is, and so the step of every stack
export const FLAT_THICKNESS = 0.1875;
// The rounding of a flat's edges, and of a wall's width
export const FLAT_RADIUS = 0.05;
// How far selected pieces rise: a stack in hand, or the next piece chosen
// from the reserve (the 2.5D board lifts them 0.6)
export const SELECTED_LIFT = 3 * FLAT_THICKNESS;

// A capstone's width
export const CAP_DIAMETER = 0.5;
// A capstone's height, and the step of the capstones standing on each other
export const CAP_HEIGHT = 0.5;
// The rounding of a capstone's top
export const CAP_RADIUS = 0.05;
// The small chamfer round a capstone's base: it touches what it stands on
// this much inside its outline
export const CAP_FOOT = 0.02;

// How far a piece's top is above its base
export const PIECE_HEIGHT = { flat: 0.1875, wall: 0.5, cap: 0.5 };

// A wall's turn about the vertical: player 1 leans \, player 2 leans /
export const WALL_YAW = { 1: Math.PI / 4, 2: -Math.PI / 4 };

// How far the board style's shapes sit above the squares' ground
export const INSET_LIFT = 0.001;

// How thick the square part of the board is, below its surface: seen only
// while it is lifted to turn, when it rises out of a well this deep
export const BODY_THICKNESS = 0.1;

// How far the board's surface stands above the frame's inner edge
export const LIP = 0.05;
// How deep the frame is, below the board's surface
export const FRAME_DEPTH = 0.3;
// The radius of the frame's outer corners
export const FRAME_CORNER = 0.16;
// The bevel on the frame's edges
export const FRAME_BEVEL = 0.025;

// The widest the frame grows around the container, in squares
export const FRAME_MARGIN = 0.3;
// The space in pixels the frame always leaves between itself and the
// space's edges
export const FRAME_GAP_PX = 6;
