// How the image viewer zooms, and what it takes for a swipe

// The image fits the stage at the least of these
export const MIN_SCALE = 1;
export const MAX_SCALE = 8;
export const ZOOM_STEP = 1.5;
export const DOUBLE_CLICK_SCALE = 2.5;

// How far a swipe must go sideways to change the image
export const SWIPE_DISTANCE = 60;

// An image's transform zoomed to `next`, or as near as it may be, with what's
// under `point` left where it is. The point and the translation are measured
// from the stage's centre, where the image is at its least scale
export const zoomTo = ({ scale, x, y }, next, point) => {
  next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, next));
  if (next === MIN_SCALE) {
    return { scale: MIN_SCALE, x: 0, y: 0 };
  }
  const ratio = next / scale;
  return {
    scale: next,
    x: point.x - ratio * (point.x - x),
    y: point.y - ratio * (point.y - y),
  };
};

// An image's transform after two fingers went `from` one distance apart and
// centre `to` another: moved with the centre, and zoomed about it by the spread
export const pinchTo = ({ scale, x, y }, from, to) =>
  zoomTo(
    {
      scale,
      x: x + to.centre.x - from.centre.x,
      y: y + to.centre.y - from.centre.y,
    },
    (scale * to.distance) / from.distance,
    to.centre
  );

// How many images on a finger that moved this far goes: 1, -1, or 0 if it was
// too short or too steep to be a swipe
export const swipeStep = (dx, dy) =>
  Math.abs(dx) < SWIPE_DISTANCE || Math.abs(dx) <= 2 * Math.abs(dy)
    ? 0
    : dx < 0
    ? 1
    : -1;
