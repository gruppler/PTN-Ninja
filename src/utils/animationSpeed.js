// Animation Speed (ui.animationSpeed): how many times as fast every board
// animation runs, on every view, from 0.25 to 2; the pieces' sounds wait for
// their landings as much less (boot/sound.js). The 2D and 2.5D boards take
// it as the CSS custom property --animation-speed, which divides their
// transitions' durations (Board.vue sets it); the 3D scene's clock runs that
// many times as fast (BoardScene.vue).

// The speed the stored value asks for, 1 if it isn't a speed at all
export const animationSpeedOf = (ui) => {
  const speed = Number(ui && ui.animationSpeed);
  return Number.isFinite(speed) && speed > 0 ? speed : 1;
};

// A speed as Settings shows it: 1×, 0.25×
export const formatSpeed = (speed) => `${speed}×`;
