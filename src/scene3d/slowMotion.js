// The developer's slow motion for the 3D board (the tuning panel's "Slow
// motion (2x)", SceneTuning.vue): every 3D animation takes SLOW_MOTION times
// as long, and the sounds of the pieces wait as long for their landings
// (boot/sound.js). Not a user setting, and not saved: it lasts until the page
// is left. Plain: no three.js, so that boot/sound.js can read it.

export const SLOW_MOTION = 2;

let factor = 1;
let shown = false;
const listeners = new Set();

// How many times as long the 3D board's animations take now: 1, or
// SLOW_MOTION
export const motionFactor = () => factor;

// How many times as long the pieces' sounds wait for their landings: the
// factor while the 3D scene shows (setSceneShown), else 1
export const soundFactor = () => (shown ? factor : 1);

// Whether the 3D scene shows now (setSceneShown)
export const sceneShown = () => shown;

// Whether the 3D scene shows now (BoardScene's `showing`)
export function setSceneShown(on) {
  shown = Boolean(on);
}

// Whether the 3D scene may make a move wait to start (its programs still
// being made behind its first frame): BoardScene's, or none
let preparing = null;
export function setScenePreparing(check) {
  preparing = check || null;
}

// Whether the pieces' sounds are held until the 3D scene says when its move
// starts (boot/sound.js, BoardScene): while it shows and may make a move
// wait
export const sceneHoldsSounds = () =>
  shown && preparing !== null && Boolean(preparing());

export function setSlowMotion(on) {
  const next = on ? SLOW_MOTION : 1;
  if (next !== factor) {
    factor = next;
    listeners.forEach((listener) => listener(factor));
  }
}

// Calls `listener` with the factor whenever it changes; returns what stops
// that
export function onSlowMotion(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
