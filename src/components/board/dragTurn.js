// How a left-button or one-finger press on the tilted boards (3D and 2.5D)
// is told apart: a tap, or a drag that turns the board (Board.vue's drag*).
// A drifting tap taken for a turn costs more than a short turn taken for a
// tap, so the rules lean toward the tap.
import { storedTuning, tuningEnabled } from "../../scene3d/tuning";

// How far a press may move, in CSS px, and still be a tap: a finger's
// further than a mouse's or a pen's
export const SLOP_TOUCH = 10;
export const SLOP_MOUSE = 5;
// A flick: a press that ends within its band (its slop times this factor),
// in less than FLICK_MS from its start, is still a tap. A finger's band ends
// where the browser stops sending a touch's click; a mouse's and a pen's at
// twice their slop.
export const FLICK_MS = 150;
export const FLICK_BAND_TOUCH = 1.5;
export const FLICK_BAND_MOUSE = 2;

// The rules in use: as above, or with `?tune3d` the values saved under
// dragSlopTouch, dragSlopMouse, dragFlickMs, dragFlickBandTouch and
// dragFlickBandMouse (tuning.js's store), for trying others
export function dragRules() {
  const rules = {
    touch: SLOP_TOUCH,
    mouse: SLOP_MOUSE,
    flick: FLICK_MS,
    bandTouch: FLICK_BAND_TOUCH,
    bandMouse: FLICK_BAND_MOUSE,
  };
  if (tuningEnabled()) {
    const tuned = storedTuning();
    [
      ["touch", "dragSlopTouch"],
      ["mouse", "dragSlopMouse"],
      ["flick", "dragFlickMs"],
      ["bandTouch", "dragFlickBandTouch"],
      ["bandMouse", "dragFlickBandMouse"],
    ].forEach(([rule, key]) => {
      const value = tuned[key];
      if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
        rules[rule] = value;
      }
    });
  }
  return rules;
}

// The slop for a pointer of `pointerType` ("touch", "mouse" or "pen")
export const slopFor = (rules, pointerType) =>
  pointerType === "touch" ? rules.touch : rules.mouse;

// The flick band's factor for a pointer of `pointerType`
export const bandFor = (rules, pointerType) =>
  pointerType === "touch" ? rules.bandTouch : rules.bandMouse;

// What a press is so far, from the farthest it has been from where it began
// (`farthest`, in CSS px) and how long it has lasted (`elapsed`, in ms):
// "tap" while it stays within the slop; "flick" while it may yet be a quick
// flick (within `band` times the slop), a tap if let go now; "turn" once it
// can be neither, for good
export function pressState({ farthest, elapsed, slop, flick, band = 2 }) {
  if (farthest <= slop) {
    return "tap";
  }
  if (farthest <= band * slop && elapsed < flick) {
    return "flick";
  }
  return "turn";
}

// Which way a drag turns the board: 1 as the near edge follows the
// pointer, -1 for a drag begun above the axis on screen (`start.y` above
// `axis.y`), where the far edge follows it, as a turntable turned by hand.
// Only where the board has a far side to grab (`farSide`); fixed for the
// whole drag by where it began.
export const turnSign = (start, axis, farSide) =>
  farSide && start && axis && start.y < axis.y ? -1 : 1;

// A drag's `offset` in px as it turns the board, by `sign` (turnSign): from
// the far side, both ways reversed, sideways (the turn) and up and down
// (the tilt), so that the edge grabbed follows the pointer both ways
export const turnOffset = (offset, sign) => ({
  x: sign * offset.x,
  y: sign * offset.y,
});
