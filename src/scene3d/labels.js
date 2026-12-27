// three.js: the coordinates on the frame. Each band of the frame that carries
// them (the one under the board and the one beside it) is a transparent plane
// laid on the frame's top, with the text drawn on a 2D canvas as its map. The
// planes receive shadows and cast none.
import {
  CanvasTexture,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  SRGBColorSpace,
} from "three";
import { letterInk, lineBaseline } from "../utils/letterInk";
import { LIP } from "./dimensions";
import { litShader } from "./lights";

// The canvas's pixels per square, and the most it has along a side
const PX_PER_UNIT = 256;
const MAX_PX = 4096;

// The bands of the frame under the board (under the panel in the vertical
// layout, or between the board and the panel where there is a gap between
// them) and beside it, as rects in squares
function bands(layout, between = Boolean(layout.gap)) {
  const half = layout.size / 2;
  return [
    between
      ? { x0: -half, z0: half, x1: half, z1: half + layout.gap }
      : { x0: -half, z0: layout.hole.z1, x1: half, z1: layout.frame.z1 },
    { x0: layout.frame.x0, z0: -half, x1: -half, z1: half },
  ];
}

// The rect of `bands` that holds a label, or -1
const bandOf = (rects, { x, z }) =>
  rects.findIndex(
    (r) => x >= r.x0 - 1e-6 && x <= r.x1 && z >= r.z0 && z <= r.z1 + 1e-6
  );

function makePlane(rect) {
  const width = rect.x1 - rect.x0;
  const depth = rect.z1 - rect.z0;
  const scale = Math.min(PX_PER_UNIT, MAX_PX / Math.max(width, depth));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(depth * scale));
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  const mesh = new Mesh(
    new PlaneGeometry(width, depth).rotateX(-Math.PI / 2),
    new MeshStandardMaterial({
      map,
      transparent: true,
      roughness: 0.6,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    })
  );
  mesh.material.onBeforeCompile = litShader;
  mesh.position.set(
    (rect.x0 + rect.x1) / 2,
    LIP + 0.0015,
    (rect.z0 + rect.z1) / 2
  );
  mesh.receiveShadow = true;
  mesh.userData = { canvas, rect, scale };
  return mesh;
}

function disposePlane(mesh) {
  mesh.geometry.dispose();
  mesh.material.map.dispose();
  mesh.material.dispose();
  // Lets the browser free the canvas's pixels
  mesh.userData.canvas.width = 0;
  mesh.userData.canvas.height = 0;
}

// A label that is centred on its column (a file's letter under the board)
// is painted with its ink's middle on its `z`: its baseline half the height
// of a letter with an ascender under it (utils/letterInk.js), as
// Board.vue's .x-axis sets the letters between the board and the reserve.
// One beside the board, with the middle of its line on its `z`, as the page
// sets the 2D board's .y-axis. The text is drawn at its size in the canvas's
// own pixels, not scaled up from a fraction of one: Firefox measures a font
// in whole pixels, and would set it far off.
function paint(mesh, labels, { color, family, em }) {
  const { canvas, rect, scale } = mesh.userData;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const px = em * scale;
  ctx.font = `400 ${px}px ${family}`;
  ctx.fillStyle = color;
  ctx.textBaseline = "alphabetic";
  const ink = (letterInk(family) / 2) * px;
  const line = lineBaseline(family) * px;
  labels.forEach((label) => {
    ctx.textAlign = label.align;
    ctx.fillText(
      label.text,
      (label.x - rect.x0) * scale,
      (label.z - rect.z0) * scale + (label.align === "center" ? ink : line)
    );
  });
  mesh.material.map.needsUpdate = true;
}

// The labels' planes, added to and removed from `parent`. `invalidate` asks
// the scene for a frame.
export function createLabels(parent, invalidate) {
  let planes = [];
  let key = null;
  let drawn = 0;
  // How many times the planes have been made
  let built = 0;
  let disposed = false;
  // Which call to `set` a pending font load belongs to
  let generation = 0;
  // The layout the planes were made for
  let shownLayout = null;
  // A plane of one pixel, never drawn, there as long as the layer is: its
  // material holds the planes' program (theirs are alike, so three.js makes
  // one for all), which is so made with the scene's others (precompile,
  // and behind the first frame), and kept while no plane is shown; else
  // the frame that first showed the labels, or showed them again, made it
  const keeper = makePlane({
    x0: 0,
    z0: 0,
    x1: 1 / PX_PER_UNIT,
    z1: 1 / PX_PER_UNIT,
  });
  keeper.visible = false;
  parent.add(keeper);

  const clear = () => {
    planes.forEach((mesh) => {
      parent.remove(mesh);
      disposePlane(mesh);
    });
    planes = [];
    drawn = 0;
  };

  return {
    // Draws `labels` (from layout.frameLabels) on the frame of `layout`, once
    // now and once more when the font has loaded. Nothing happens if nothing
    // changed.
    set(layout, labels, { color, font, em }) {
      if (disposed || !layout) {
        return;
      }
      const rects = labels.length ? bands(layout) : [];
      const next = JSON.stringify([rects, labels, color, font, em]);
      if (next === key) {
        return;
      }
      key = next;
      generation++;
      clear();
      shownLayout = layout;
      if (!labels.length) {
        invalidate();
        return;
      }
      const style = { color, family: font, em };
      const face = `400 ${em}px ${font}`;
      const groups = rects.map(() => []);
      labels.forEach((label) => {
        const i = bandOf(rects, label);
        if (i >= 0) {
          groups[i].push(label);
        }
      });
      planes = rects.map(makePlane);
      built++;
      planes.forEach((mesh) => parent.add(mesh));
      const draw = () => {
        planes.forEach((mesh, i) => {
          mesh.userData.labels = groups[i];
          paint(mesh, groups[i], style);
        });
        drawn = groups.reduce((sum, group) => sum + group.length, 0);
        invalidate();
      };
      draw();
      // The font may still be loading: draw again once it has
      const fonts = typeof document !== "undefined" && document.fonts;
      if (fonts && !fonts.check(face)) {
        const mine = generation;
        fonts.load(face).then(
          () => {
            if (!disposed && mine === generation) {
              draw();
            }
          },
          () => {}
        );
      }
    },

    // The coordinates as they are while the layout they were made for is
    // drawn as `drawn` (the gap between the board and the panel, the frame
    // beside the board and under it, easing to the layout's or away from
    // it), `opacity` shown: each band's labels in the middle of the band as
    // drawn, as the 2D board's x-axis is centred in its row (Board.vue),
    // and cut to it, so that none is ever drawn past the frame's edge, or
    // over the board and the panel. Only uniforms, the planes' transforms
    // and their maps' change: no program is made.
    show(drawn, opacity = 1) {
      const layout = shownLayout;
      if (!layout || !drawn || !planes.length) {
        return;
      }
      const now = bands(drawn, Boolean(layout.gap));
      planes.forEach((mesh, i) => {
        const { rect } = mesh.userData;
        const band = now[i];
        // The letters' band opens down the frame (z), the numbers' across
        // it (x); a plane's map runs up its v as the plane runs down z
        const [lo, hi, along, turn] =
          i === 0 ? ["z0", "z1", "z", "y"] : ["x0", "x1", "x", "x"];
        const whole = rect[hi] - rect[lo];
        const open = Math.max(0, band[hi] - band[lo]);
        const share = whole > 0 ? Math.min(1, open / whole) : 1;
        const { map } = mesh.material;
        mesh.position[along] = (band[lo] + band[hi]) / 2;
        mesh.scale[along] = Math.max(share, 1e-6);
        map.repeat[turn] = share;
        map.offset[turn] = (1 - share) / 2;
        mesh.material.opacity = opacity;
        mesh.visible = opacity > 0 && share > 0;
        mesh.userData.shown = share;
      });
      invalidate();
    },

    // Each band of coordinates as drawn: [{ opacity, x0, z0, x1, z1 }],
    // the letters' first
    shown() {
      return planes.map((mesh) => {
        const { rect } = mesh.userData;
        const w = ((rect.x1 - rect.x0) * mesh.scale.x) / 2;
        const d = ((rect.z1 - rect.z0) * mesh.scale.z) / 2;
        return {
          opacity: mesh.visible ? mesh.material.opacity : 0,
          x0: mesh.position.x - w,
          z0: mesh.position.z - d,
          x1: mesh.position.x + w,
          z1: mesh.position.z + d,
        };
      });
    },

    // The letters' band between the board and the panel as drawn, or null:
    // { opacity, z0, z1 }
    gapBand() {
      const layout = shownLayout;
      if (!layout || !layout.gap || !planes.length) {
        return null;
      }
      const mesh = planes[0];
      const { rect } = mesh.userData;
      const depth = (rect.z1 - rect.z0) * mesh.scale.z;
      return {
        opacity: mesh.visible ? mesh.material.opacity : 0,
        z0: mesh.position.z - depth / 2,
        z1: mesh.position.z + depth / 2,
      };
    },

    // What is painted of each label, as drawn now (at rest: its band whole):
    // [{ text, x0, z0, x1, z1 }], the box of its ink in squares (the pixels
    // at least half covered), read from the planes' canvases (for the
    // tests: it reads pixels back)
    ink() {
      const list = [];
      planes.forEach((mesh) => {
        const { canvas, rect, scale, labels: drawn = [] } = mesh.userData;
        const ctx = canvas.getContext("2d");
        const left = mesh.position.x - (rect.x1 - rect.x0) / 2;
        const top = mesh.position.z - (rect.z1 - rect.z0) / 2;
        drawn.forEach((label) => {
          // (a letter's column of the band, or a number's row of it)
          const across = label.align === "center";
          const px = (v) => Math.round(v * scale);
          const x = across ? Math.max(0, px(label.x - 0.5 - rect.x0)) : 0;
          const y = across ? 0 : Math.max(0, px(label.z - 0.5 - rect.z0));
          const w = across ? px(1) : canvas.width;
          const h = across ? canvas.height : px(1);
          const width = Math.min(w, canvas.width - x);
          const height = Math.min(h, canvas.height - y);
          if (width < 1 || height < 1) return;
          const { data } = ctx.getImageData(x, y, width, height);
          let x0 = width;
          let x1 = -1;
          let y0 = height;
          let y1 = -1;
          for (let j = 0; j < height; j++) {
            for (let i = 0; i < width; i++) {
              if (data[4 * (j * width + i) + 3] >= 128) {
                if (i < x0) x0 = i;
                if (i > x1) x1 = i;
                if (j < y0) y0 = j;
                if (j > y1) y1 = j;
              }
            }
          }
          if (x1 < 0) return;
          list.push({
            text: label.text,
            x0: left + (x + x0) / scale,
            z0: top + (y + y0) / scale,
            x1: left + (x + x1 + 1) / scale,
            z1: top + (y + y1 + 1) / scale,
          });
        });
      });
      return list;
    },

    count() {
      return drawn;
    },

    builds() {
      return built;
    },

    dispose() {
      disposed = true;
      clear();
      parent.remove(keeper);
      disposePlane(keeper);
    },
  };
}
