// three.js: the board's evaluation bar, as the fill of the unplayed-pieces
// panel, under the unplayed pieces: what the 2D board's WdlBar draws there
// (utils/wdlBar.js's segments), lying on the panel. Player 1's share starts
// at the end of the panel the 2D bar starts it at: the near end of a panel
// beside the board (its bottom on the 2D board), the left end of one under
// it.
//
// It is lit as the squares' marks are (highlights.js layerMaterial, whose
// program it shares, so it compiles nothing of its own): a tint of the
// panel, on which the unplayed pieces' shadows fall. One instanced mesh:
// the three segments and the midpoint marker.
//
// A change slides over SLIDE_DURATION, as the 2D bar's transition; the bar
// coming or going fades over the marks' FADE_DURATION. The scene runs
// `step` in its frame loop meanwhile. A change that moves no edge of the bar
// by STILL_PIXELS is not shown, so that a running engine's evaluation,
// creeping, lets the frame loop stop, animated or not; and one that comes
// while the bar slides sends it on from where it is, by the time that slide
// ends.
import {
  Color,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Quaternion,
  Vector3,
} from "three";
import { parseHexRgba } from "../themes";
import { INSET_LIFT } from "./dimensions";
import { flatPlane } from "./geometry";
import { FADE_DURATION, HIGHLIGHT_ORDER, layerMaterial } from "./highlights";
import { noShadowMaterial } from "./materials";
import { ease, easeView } from "./motion";

// The segments, from the end player 1's starts at
export const SLOTS = ["p1", "draw", "p2"];
// WdlBar's segmentOpacity and markerOpacity
export const SEGMENT_OPACITY = 0.3;
export const MARKER_OPACITY = 0.35;
// The 2D bar's transition ($generic-hover-transition: 0.3s on easeView's
// curve), in seconds
export const SLIDE_DURATION = 0.3;
// How far an edge may stay from where it is going, in the pixels drawn (as
// the camera shows the panel: tilted, in perspective, zoomed): under half of
// one, a change no one could see
export const STILL_PIXELS = 0.5;
// The least time a slide sent on takes, in seconds
const LEAST_SLIDE = SLIDE_DURATION / 2;
// How far above the panel it lies
const LIFT = INSET_LIFT * 2;
const MARKER = SLOTS.length;

const colorOf = (hex) => {
  const { r, g, b } = parseHexRgba(hex || "#808080");
  return new Color().setRGB(r / 255, g / 255, b / 255, "srgb");
};

// `pixelsBetween(a, b)`: how many pixels apart the camera draws two points
// of `parent` (Vector3s) now, or null to take every change
export function createEvalBar(
  parent,
  invalidate = () => {},
  pixelsBetween = null
) {
  const geometry = flatPlane(1, 1);
  geometry.setAttribute(
    "instanceOpacity",
    new InstancedBufferAttribute(new Float32Array(MARKER + 1), 1)
  );
  const material = layerMaterial();
  const noShadow = noShadowMaterial();
  const mesh = new InstancedMesh(geometry, material, MARKER + 1);
  mesh.instanceColor = new InstancedBufferAttribute(
    new Float32Array((MARKER + 1) * 3),
    3
  );
  mesh.renderOrder = HIGHLIGHT_ORDER;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.customDepthMaterial = noShadow;
  mesh.frustumCulled = false;
  mesh.visible = false;
  parent.add(mesh);

  // The panel's box ({ x0, z0, x1, z1 }), whether it lies under the board,
  // and a pixel in squares (the marker's width)
  let box = null;
  let vertical = false;
  let pixel = 0.01;
  // Each segment's ends along the panel, 0 to 1: now, and where they slide
  // from and to
  const blank = () => ({ now: [0, 0], from: [0, 0], to: [0, 0] });
  const slots = SLOTS.map(blank);
  // The whole bar's opacity
  const fade = { now: 0, from: 0, to: 0 };
  let marker = null;
  let colors = {};
  // Where the segments' ends were last asked to go, shown or not
  let latest = null;
  let slideStart = 0;
  let slideEnd = 0;
  let fadeStart = 0;

  const matrix = new Matrix4();
  const upright = new Quaternion();
  const write = () => {
    const opacity = geometry.getAttribute("instanceOpacity");
    const shown = Boolean(box) && fade.now > 0;
    mesh.visible = shown;
    if (!shown) {
      invalidate();
      return;
    }
    const { x0, z0, x1, z1 } = box;
    // A stretch of the panel from `a` to `b` along it
    const place = (i, a, b) => {
      const length = Math.max(b - a, 0);
      if (vertical) {
        const width = x1 - x0;
        matrix.compose(
          new Vector3(x0 + ((a + b) / 2) * width, LIFT, (z0 + z1) / 2),
          upright,
          new Vector3(length * width, 1, z1 - z0)
        );
      } else {
        const depth = z1 - z0;
        matrix.compose(
          new Vector3((x0 + x1) / 2, LIFT, z1 - ((a + b) / 2) * depth),
          upright,
          new Vector3(x1 - x0, 1, length * depth)
        );
      }
      mesh.setMatrixAt(i, matrix);
      return length;
    };
    SLOTS.forEach((key, i) => {
      const [a, b] = slots[i].now;
      const length = place(i, a, b);
      mesh.setColorAt(i, colorOf(colors[key]));
      opacity.setX(i, length > 0 ? SEGMENT_OPACITY * fade.now : 0);
    });
    // The midpoint marker: a line a pixel wide across the middle
    const along = vertical ? box.x1 - box.x0 : box.z1 - box.z0;
    const half = along > 0 ? pixel / along / 2 : 0;
    place(MARKER, 0.5 - half, 0.5 + half);
    mesh.setColorAt(MARKER, colorOf(colors.marker));
    opacity.setX(MARKER, marker ? MARKER_OPACITY * fade.now : 0);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    opacity.needsUpdate = true;
    invalidate();
  };

  const slotsStill = () =>
    slots.every(
      (slot) => slot.now[0] === slot.to[0] && slot.now[1] === slot.to[1]
    );
  const still = () => fade.now === fade.to && slotsStill();

  // Each segment's ends along the panel, 0 to 1, as `bar` has them
  const targets = (bar) => {
    let at = 0;
    return SLOTS.map((key) => {
      const segment = bar.segments.find((s) => s.key === key);
      const size = segment ? Math.max(segment.size, 0) / 100 : 0;
      const ends = [Math.min(at, 1), Math.min(at + size, 1)];
      at += size;
      return ends;
    });
  };
  // The point `at` (0 to 1) along the panel, on the bar
  const pointAt = (at, target) => {
    const { x0, z0, x1, z1 } = box;
    return vertical
      ? target.set(x0 + at * (x1 - x0), LIFT, (z0 + z1) / 2)
      : target.set((x0 + x1) / 2, LIFT, z1 - at * (z1 - z0));
  };
  const a = new Vector3();
  const b = new Vector3();
  // Whether an end at `from` sent to `to` moves by STILL_PIXELS as drawn
  // (with no panel or camera to measure by, any change does)
  const shows = (from, to) => {
    if (from === to) {
      return false;
    }
    if (!box || !pixelsBetween) {
      return true;
    }
    const pixels = pixelsBetween(pointAt(from, a), pointAt(to, b));
    return !(pixels < STILL_PIXELS);
  };
  // The segments where the slide has them at `now`
  const advance = (now) => {
    const span = slideEnd - slideStart;
    const slide =
      span > 0 ? Math.min(Math.max((now - slideStart) / span, 0), 1) : 1;
    const s = slide >= 1 ? 1 : easeView(slide);
    slots.forEach((slot) => {
      slot.now =
        s >= 1
          ? [...slot.to]
          : [0, 1].map((i) => slot.from[i] + (slot.to[i] - slot.from[i]) * s);
    });
  };

  return {
    // (for the scene, which leaves it out of its front pass)
    mesh,

    // Whether it slides or fades now
    moving: () => !still(),

    // Where the panel is (the layout's `panel`, or null for none), whether
    // it lies under the board, and how many pixels a square is
    setPanel(panel, under, squarePixels) {
      box = panel ? { ...panel } : null;
      vertical = Boolean(under);
      pixel = squarePixels > 0 ? 1 / squarePixels : 0.01;
      // (a change too small to show before is where it is going now, the
      // bar drawn anew anyway)
      if (latest && still()) {
        slots.forEach((slot, i) => {
          slot.to = [...latest[i]];
          slot.now = [...latest[i]];
          slot.from = [...latest[i]];
        });
      }
      write();
    },

    // The bar to show (utils/wdlBar.js wdlBar's, or null for none). `colors`
    // is { p1, draw, p2, marker } (hex). With `animate`, a change slides
    // and fades from `now` (the scene's clock). Returns whether it moves.
    set(bar, { animate = false, now = 0, colors: theme } = {}) {
      const wasShown = fade.to > 0;
      // (a fade already on its way there goes on)
      const to = bar ? 1 : 0;
      const kept = wasShown && Boolean(bar);
      const sliding = animate && kept;
      // Where each segment is to go, and whether that is far enough from
      // where it goes now to show
      const ends = bar ? targets(bar) : null;
      latest = ends;
      // (not animated, a slide under way ends now, at the new ends)
      const moves =
        !kept ||
        (!animate && !slotsStill()) ||
        ends.some((end, i) =>
          [0, 1].some((j) => shows(slots[i].to[j], end[j]))
        );
      if (
        kept &&
        !moves &&
        // (nor a fade under way)
        (animate || fade.now === fade.to) &&
        fade.to === to &&
        JSON.stringify(bar.marker || null) === JSON.stringify(marker) &&
        (!theme || JSON.stringify(theme) === JSON.stringify(colors))
      ) {
        // Nothing that would show: no slide, no write, no frame
        return !still();
      }
      if (theme) {
        colors = theme;
      }
      if (!animate || fade.to !== to) {
        fade.from = fade.now;
        fade.to = to;
        fadeStart = now;
      }
      if (bar) {
        marker = bar.marker ? { ...bar.marker } : null;
        if (moves) {
          // A slide under way is sent on from where it is now, to end when
          // it would have (but taking LEAST_SLIDE at least); else one begins
          const running = sliding && now < slideEnd && !slotsStill();
          if (running) {
            advance(now);
          }
          slots.forEach((slot, i) => {
            slot.to = ends[i];
            // One that comes into sight is where it is going at once
            if (!animate || !wasShown) {
              slot.now = [...ends[i]];
            }
            slot.from = [...slot.now];
          });
          slideEnd = running
            ? Math.max(slideEnd, now + LEAST_SLIDE)
            : now + SLIDE_DURATION;
          slideStart = now;
        }
      }
      if (!animate) {
        fade.now = fade.to;
      }
      write();
      return !still();
    },

    // Moves the slide and the fade on to `now`; whether they are done
    step(now) {
      advance(now);
      const t = Math.min(Math.max((now - fadeStart) / FADE_DURATION, 0), 1);
      fade.now = t >= 1 ? fade.to : fade.from + (fade.to - fade.from) * ease(t);
      write();
      return still();
    },

    // What is drawn: { box, vertical, opacity, segments: [{ key, from, to }]
    // (those with any length, from the end player 1's starts at), marker:
    // { at, segment } or null }; null with no bar
    state() {
      if (!box || (fade.now === 0 && fade.to === 0)) {
        return null;
      }
      return {
        box: { ...box },
        vertical,
        opacity: fade.now,
        segments: SLOTS.map((key, i) => ({
          key,
          from: slots[i].now[0],
          to: slots[i].now[1],
        })).filter(({ from, to }) => to - from > 1e-9),
        marker: marker
          ? { at: marker.at / 100, segment: marker.segment }
          : null,
      };
    },

    dispose() {
      parent.remove(mesh);
      geometry.dispose();
      material.dispose();
      noShadow.dispose();
      mesh.dispose();
    },
  };
}
