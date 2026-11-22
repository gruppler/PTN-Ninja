// three.js: text lying flat in the scene, over an atlas of glyphs drawn on a
// 2D canvas: a cell for each distinct text and color, and one instanced mesh
// of flat quads, each reading upright from the front, for all of a layer's
// texts. Two layers use it:
// - the stack counts that lie on their stacks (createCounts): unlit, so a
//   count reads as the theme's text color whatever the lights, casting and
//   receiving no shadow;
// - the marks printed on the board (createMarks): the coordinates in the
//   board and the stack counts in a square's corner, lit like the frame's
//   coordinates (labels.js), with the shadows and the contact shades on them,
//   and hidden by whatever stands in front of them.
import {
  CanvasTexture,
  CustomBlending,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
  Quaternion,
  SRGBColorSpace,
  SrcAlphaFactor,
  Vector3,
  ZeroFactor,
} from "three";
import { INSET_LIFT } from "./dimensions";
import { flatPlane } from "./geometry";
import { litShader } from "./lights";

// The atlas's side and its cells' side, in px: 256 cells
const ATLAS_PX = 1024;
const CELL_PX = 64;
const PER_ROW = ATLAS_PX / CELL_PX;
const CELLS = PER_ROW * PER_ROW;
// The text's size in a cell, in px: two digits fit across
const FONT_PX = 40;
// How far a count lies above its piece's top face, in squares
export const COUNT_LIFT = 0.002;
// How high a mark lies on the board: just over the board style's shapes
export const MARK_LIFT = INSET_LIFT + 0.001;

// The cell's place in the atlas, as a uv offset and size
const cellUV = (cell) => [
  (cell % PER_ROW) / PER_ROW,
  1 - (Math.floor(cell / PER_ROW) + 1) / PER_ROW,
  1 / PER_ROW,
];

// Each quad shows its own cell of the atlas
const showCell = (shader) => {
  shader.vertexShader = shader.vertexShader
    .replace(
      "#include <common>",
      "#include <common>\nattribute vec3 atlasCell;"
    )
    .replace(
      "#include <uv_vertex>",
      "#include <uv_vertex>\nvMapUv = atlasCell.xy + vMapUv * atlasCell.z;"
    );
};

// A layer of texts, added to and removed from `parent`; `invalidate` asks the
// scene for a frame. `lit`: lit and shadowed, drawn among the opaque meshes
// (blended, but sorted by `renderOrder` with them, so that what multiplies
// the board's colour, the contact shades, comes after it); else unlit and
// see-through.
function glyphLayer(parent, invalidate, { lit, renderOrder: order }) {
  let renderOrder = order;
  const canvas = document.createElement("canvas");
  canvas.width = ATLAS_PX;
  canvas.height = ATLAS_PX;
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  const common = {
    map,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  };
  const material = lit
    ? new MeshStandardMaterial({
        ...common,
        roughness: 0.6,
        // Over what is drawn, by the text's alpha; the frame's alpha kept
        blending: CustomBlending,
        blendSrc: SrcAlphaFactor,
        blendDst: OneMinusSrcAlphaFactor,
        blendSrcAlpha: ZeroFactor,
        blendDstAlpha: OneFactor,
      })
    : new MeshBasicMaterial({ ...common, transparent: true });
  material.onBeforeCompile = lit
    ? (shader) => {
        litShader(shader);
        showCell(shader);
      }
    : showCell;

  let mesh = null;
  let font = null;
  let shown = true;
  // The cell of each "color|text" drawn in the atlas
  let cells = new Map();
  let disposed = false;
  // Which font a pending load belongs to
  let generation = 0;

  const matrix = new Matrix4();
  const position = new Vector3();
  const scale = new Vector3();
  const quaternion = new Quaternion();

  const cellKey = ({ text, color }) => `${color}|${text}`;

  // Centred in the cell as CSS centres a line of text in its line box: the
  // font's ascent and descent about the middle
  const paintCell = (cell, { text, color }) => {
    const ctx = canvas.getContext("2d");
    const x = (cell % PER_ROW) * CELL_PX;
    const y = Math.floor(cell / PER_ROW) * CELL_PX;
    ctx.clearRect(x, y, CELL_PX, CELL_PX);
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = "center";
    const metrics = ctx.measureText(text);
    const ascent = metrics.fontBoundingBoxAscent;
    const descent = metrics.fontBoundingBoxDescent;
    if (Number.isFinite(ascent) && Number.isFinite(descent)) {
      ctx.textBaseline = "alphabetic";
      ctx.fillText(
        text,
        x + CELL_PX / 2,
        y + CELL_PX / 2 + (ascent - descent) / 2,
        CELL_PX
      );
    } else {
      ctx.textBaseline = "middle";
      ctx.fillText(text, x + CELL_PX / 2, y + CELL_PX / 2, CELL_PX);
    }
  };

  const clearAtlas = () => {
    cells = new Map();
    canvas.getContext("2d").clearRect(0, 0, ATLAS_PX, ATLAS_PX);
  };

  // Every cell drawn again, as for a font that has now loaded
  const repaint = () => {
    canvas.getContext("2d").clearRect(0, 0, ATLAS_PX, ATLAS_PX);
    cells.forEach((cell, name) => {
      const split = name.indexOf("|");
      paintCell(cell, {
        color: name.slice(0, split),
        text: name.slice(split + 1),
      });
    });
    map.needsUpdate = true;
  };

  // A cell for each of `items`, drawn if it isn't yet; when the atlas is
  // full, it starts over with only these
  const reserveCells = (items) => {
    const missing = items.filter((item) => !cells.has(cellKey(item)));
    if (!missing.length) {
      return;
    }
    if (cells.size + missing.length > CELLS) {
      clearAtlas();
    }
    (cells.size ? missing : items).forEach((item) => {
      if (!cells.has(cellKey(item)) && cells.size < CELLS) {
        cells.set(cellKey(item), cells.size);
        paintCell(cells.size - 1, item);
      }
    });
    map.needsUpdate = true;
  };

  const remove = () => {
    if (mesh) {
      parent.remove(mesh);
      mesh.dispose();
      mesh.geometry.dispose();
      mesh = null;
    }
  };

  // Makes a mesh with room for `count` quads, keeping the one there if it
  // has room. It grows in powers of two.
  const reserve = (count) => {
    if (mesh && mesh.userData.capacity >= count) {
      return;
    }
    const capacity = Math.pow(2, Math.ceil(Math.log2(count)));
    remove();
    const geometry = flatPlane(1, 1);
    geometry.setAttribute(
      "atlasCell",
      new InstancedBufferAttribute(new Float32Array(capacity * 3), 3)
    );
    mesh = new InstancedMesh(geometry, material, capacity);
    mesh.userData.capacity = capacity;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = lit;
    mesh.renderOrder = renderOrder;
    parent.add(mesh);
  };

  return {
    // The font, `family` a CSS font-family. A new one draws the atlas
    // again, and again once it has loaded.
    setFont(family) {
      const next = `400 ${FONT_PX}px ${family}`;
      if (disposed || next === font) {
        return;
      }
      font = next;
      clearAtlas();
      generation++;
      const fonts = typeof document !== "undefined" && document.fonts;
      if (fonts && !fonts.check(font)) {
        const mine = generation;
        fonts.load(font).then(
          () => {
            if (!disposed && mine === generation) {
              repaint();
              invalidate();
            }
          },
          () => {}
        );
      }
    },

    // Lays `items`, [{ text, color, x, y, z, size }], each centred on its
    // point, `size` the text's height in squares. The caller asks for the
    // frame.
    draw(items) {
      if (disposed || !font) {
        return;
      }
      if (!items.length) {
        if (mesh) {
          mesh.count = 0;
          mesh.visible = false;
        }
        return;
      }
      reserveCells(items);
      reserve(items.length);
      const atlas = mesh.geometry.getAttribute("atlasCell");
      items.forEach((item, i) => {
        const side = (item.size * CELL_PX) / FONT_PX;
        position.set(item.x, item.y, item.z);
        scale.set(side, 1, side);
        mesh.setMatrixAt(i, matrix.compose(position, quaternion, scale));
        atlas.setXYZ(i, ...cellUV(cells.get(cellKey(item))));
      });
      atlas.needsUpdate = true;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.count = items.length;
      mesh.visible = shown;
    },

    // The render order the texts are drawn at
    setRenderOrder(value) {
      renderOrder = value;
      if (mesh) {
        mesh.renderOrder = value;
      }
    },

    // Whether the texts are drawn at all. The caller asks for the frame.
    setShown(value) {
      shown = Boolean(value);
      if (mesh) {
        mesh.visible = shown && mesh.count > 0;
      }
    },

    count() {
      return mesh && mesh.visible ? mesh.count : 0;
    },

    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      remove();
      map.dispose();
      material.dispose();
      // Lets the browser free the canvas's pixels
      canvas.width = 0;
      canvas.height = 0;
    },
  };
}

// The stack counts that lie on their stacks, added to and removed from
// `parent`. `invalidate` asks the scene for a frame.
export function createCounts(parent, invalidate) {
  // After the contact shades, which lie under the pieces
  const layer = glyphLayer(parent, invalidate, { lit: false, renderOrder: 2 });
  let list = [];
  let style = null;
  let key = null;
  let positions = new Map();

  // Lays each count of `list` that has a position on its piece
  const layOut = () => {
    if (!style) {
      return;
    }
    layer.draw(
      list
        .filter((entry) => positions.has(entry.pieceId))
        .map((entry) => {
          const at = positions.get(entry.pieceId);
          return {
            text: entry.text,
            color: entry.dark ? style.light : style.dark,
            x: at.x,
            y: at.top + COUNT_LIFT,
            z: at.z,
            size: style.size * (at.scale === undefined ? 1 : at.scale),
          };
        })
    );
  };

  return {
    // The counts to show, [{ pieceId, text, dark }], in `style`: { font (a
    // CSS font-family), light and dark (the text on a dark piece and on a
    // light one), size (the text's height in squares) }. Nothing happens if
    // nothing changed.
    set(next, nextStyle) {
      const nextKey = JSON.stringify([next, nextStyle]);
      if (nextKey === key) {
        return;
      }
      key = nextKey;
      list = next.map((entry) => ({ ...entry }));
      style = { ...nextStyle };
      layer.setFont(style.font);
      layOut();
      invalidate();
    },

    // Where the pieces are: a Map of pieceId → { x, top, z, scale }, `top`
    // the height of its top face. The caller asks for the frame.
    place(next) {
      positions = next;
      layOut();
    },

    count: () => layer.count(),
    // Drawn at render order `value`, or back at their own (2) without one
    setRenderOrder: (value = 2) => layer.setRenderOrder(value),
    dispose: () => layer.dispose(),
  };
}

// The marks printed on the board, added to and removed from `parent`.
// `invalidate` asks the scene for a frame.
export function createMarks(parent, invalidate) {
  // After the opaque meshes they lie on, before the contact shades (0.75)
  const layer = glyphLayer(parent, invalidate, {
    lit: true,
    renderOrder: 0.5,
  });
  let key = null;

  return {
    // The marks, [{ text, color, x, z }] (layout.boardMarks's), centred on
    // (x, z), in `style`: { font (a CSS font-family), size (the text's height
    // in squares) }. Nothing happens if nothing changed.
    set(list, { font, size }) {
      const nextKey = JSON.stringify([list, font, size]);
      if (nextKey === key) {
        return;
      }
      key = nextKey;
      layer.setFont(font);
      layer.draw(
        list.map(({ text, color, x, z }) => ({
          text,
          color,
          x,
          y: MARK_LIFT,
          z,
          size,
        }))
      );
      invalidate();
    },

    // Whether they are drawn: not while the board turns. The caller asks
    // for the frame.
    setShown: (shown) => layer.setShown(shown),
    count: () => layer.count(),
    dispose: () => layer.dispose(),
  };
}
