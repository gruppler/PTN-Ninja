// three.js: the stack counts that lie on their stacks. One instanced mesh of
// flat quads, each lying on its piece's top face and reading upright from the
// front, over an atlas of the counts drawn on a 2D canvas: a cell for each
// distinct text and color. Unlit, so the count reads as the theme's text
// color whatever the lights; it casts and receives no shadow.
import {
  CanvasTexture,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  Quaternion,
  SRGBColorSpace,
  Vector3,
} from "three";
import { flatPlane } from "./geometry";

// The atlas's side and its cells' side, in px: 256 cells
const ATLAS_PX = 1024;
const CELL_PX = 64;
const PER_ROW = ATLAS_PX / CELL_PX;
const CELLS = PER_ROW * PER_ROW;
// The text's size in a cell, in px: two digits fit across
const FONT_PX = 40;
// How far a count lies above its piece's top face, in squares
export const COUNT_LIFT = 0.002;

// The cell's place in the atlas, as a uv offset and size
const cellUV = (cell) => [
  (cell % PER_ROW) / PER_ROW,
  1 - (Math.floor(cell / PER_ROW) + 1) / PER_ROW,
  1 / PER_ROW,
];

// The counts' quads, added to and removed from `parent`. `invalidate` asks
// the scene for a frame.
export function createCounts(parent, invalidate) {
  const canvas = document.createElement("canvas");
  canvas.width = ATLAS_PX;
  canvas.height = ATLAS_PX;
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  const material = new MeshBasicMaterial({
    map,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });
  // Each quad shows its own cell of the atlas
  material.onBeforeCompile = (shader) => {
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

  let mesh = null;
  let list = [];
  let style = null;
  let key = null;
  let positions = new Map();
  // The cell of each "dark|text" drawn in the atlas
  let cells = new Map();
  let disposed = false;
  // Which call to `set` a pending font load belongs to
  let generation = 0;

  const matrix = new Matrix4();
  const position = new Vector3();
  const scale = new Vector3();
  const quaternion = new Quaternion();

  const cellKey = ({ text, dark }) => `${dark ? 1 : 0}|${text}`;

  const font = () => `400 ${FONT_PX}px ${style.font}`;

  const paintCell = (cell, { text, dark }) => {
    const ctx = canvas.getContext("2d");
    const x = (cell % PER_ROW) * CELL_PX;
    const y = Math.floor(cell / PER_ROW) * CELL_PX;
    ctx.clearRect(x, y, CELL_PX, CELL_PX);
    ctx.font = font();
    ctx.fillStyle = dark ? style.light : style.dark;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x + CELL_PX / 2, y + CELL_PX / 2, CELL_PX);
  };

  // Every cell drawn again, as for a font that has now loaded
  const repaint = () => {
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, ATLAS_PX, ATLAS_PX);
    cells.forEach((cell, name) => {
      const split = name.indexOf("|");
      paintCell(cell, {
        dark: name.slice(0, split) === "1",
        text: name.slice(split + 1),
      });
    });
    map.needsUpdate = true;
  };

  // A cell for each count in `list`, drawn if it isn't yet; when the atlas
  // is full, it starts over with only these
  const reserveCells = () => {
    const missing = list.filter((entry) => !cells.has(cellKey(entry)));
    if (!missing.length) {
      return;
    }
    if (cells.size + missing.length > CELLS) {
      cells = new Map();
      canvas.getContext("2d").clearRect(0, 0, ATLAS_PX, ATLAS_PX);
      list.forEach((entry) => {
        if (!cells.has(cellKey(entry)) && cells.size < CELLS) {
          cells.set(cellKey(entry), cells.size);
          paintCell(cells.size - 1, entry);
        }
      });
    } else {
      missing.forEach((entry) => {
        if (!cells.has(cellKey(entry))) {
          cells.set(cellKey(entry), cells.size);
          paintCell(cells.size - 1, entry);
        }
      });
    }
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
    mesh.receiveShadow = false;
    // After the contact shades, which lie under the pieces
    mesh.renderOrder = 2;
    parent.add(mesh);
  };

  // Lays each count of `list` that has a position on its piece
  const layOut = () => {
    if (!style) {
      return;
    }
    const side = (style.size * CELL_PX) / FONT_PX;
    const shown = list.filter((entry) => positions.has(entry.pieceId));
    if (!shown.length) {
      if (mesh) {
        mesh.count = 0;
        mesh.visible = false;
      }
      return;
    }
    reserve(shown.length);
    const atlas = mesh.geometry.getAttribute("atlasCell");
    shown.forEach((entry, i) => {
      const at = positions.get(entry.pieceId);
      const s = side * (at.scale === undefined ? 1 : at.scale);
      position.set(at.x, at.top + COUNT_LIFT, at.z);
      scale.set(s, 1, s);
      mesh.setMatrixAt(i, matrix.compose(position, quaternion, scale));
      atlas.setXYZ(i, ...cellUV(cells.get(cellKey(entry))));
    });
    atlas.needsUpdate = true;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.count = shown.length;
    mesh.visible = true;
  };

  return {
    // The counts to show, [{ pieceId, text, dark }], in `style`: { font (a
    // CSS font-family), light and dark (the text on a dark piece and on a
    // light one), size (the text's height in squares) }. Nothing happens if
    // nothing changed.
    set(next, nextStyle) {
      if (disposed) {
        return;
      }
      const nextKey = JSON.stringify([next, nextStyle]);
      if (nextKey === key) {
        return;
      }
      key = nextKey;
      const restyled =
        !style ||
        style.font !== nextStyle.font ||
        style.light !== nextStyle.light ||
        style.dark !== nextStyle.dark;
      list = next.map((entry) => ({ ...entry }));
      style = { ...nextStyle };
      if (restyled) {
        cells = new Map();
        canvas.getContext("2d").clearRect(0, 0, ATLAS_PX, ATLAS_PX);
      }
      reserveCells();
      layOut();
      invalidate();
      if (!restyled) {
        return;
      }
      // The font may still be loading: draw again once it has
      generation++;
      const fonts = typeof document !== "undefined" && document.fonts;
      if (fonts && !fonts.check(font())) {
        const mine = generation;
        fonts.load(font()).then(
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

    // Where the pieces are: a Map of pieceId → { x, top, z, scale }, `top`
    // the height of its top face. The caller asks for the frame.
    place(next) {
      if (disposed) {
        return;
      }
      positions = next;
      layOut();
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
