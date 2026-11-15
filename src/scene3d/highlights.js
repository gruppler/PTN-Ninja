// three.js: the marks laid on the squares, as the 2D board's .hl layers are
// (Square.vue): the last move (`current`), the selection, hover and
// suggestions (`player`) and the highlighter's (`highlighter`), each a layer
// of its own, stacked in that order as the DOM stacks them. Each layer is one
// instanced mesh, one instance per square, in the board style's shape (the
// whole square for a blank style), lying a hair above the squares' shapes.
// They are lit as the board is, so a tint reads as a tint of the lit square,
// and blended over it, each instance with its colour and opacity.
//
// They are not `transparent`: three.js draws those after everything opaque,
// whatever their render order, and so over the board's printed marks and
// contact shades, which are drawn among the opaque meshes. Blended as the
// printed marks are (counts.js), they sort among the opaque meshes by render
// order: after the board (0) and the pieces, before the printed marks (0.5)
// and the contact shades (0.75); HIGHLIGHT_ORDER and the two after it. They
// write no depth, so whatever is drawn after them, the see-through pieces
// too (0.9 and up), shows them through, and they are hidden under whatever
// opaque is on them.
//
// A change of opacity or colour fades over FADE_DURATION with the board's
// easing, as Square.vue's .hl transition does; the scene runs `step` in its
// frame loop meanwhile.
import {
  Color,
  CustomBlending,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  OneFactor,
  OneMinusSrcAlphaFactor,
  SrcAlphaFactor,
  ZeroFactor,
} from "three";
import { parseHexRgba } from "../themes";
import { INSET_LIFT } from "./dimensions";
import { flatPlane, insetGeometry } from "./geometry";
import { noShadowMaterial, surfaceMaterial } from "./materials";
import { ease } from "./motion";

// The layers, bottom up, as Square.vue stacks its .hl layers
export const LAYERS = ["current", "player", "highlighter"];
// The first layer's render order; each next one is drawn after it
export const HIGHLIGHT_ORDER = 0.2;
const ORDER_STEP = 0.1;
// $transition-duration, in seconds
export const FADE_DURATION = 0.3;
// How far above the squares' shapes the marks lie
const LIFT = INSET_LIFT * 2;

// A colour as `{ color, alpha }`: the hex's own alpha apart
const split = (hex) => {
  const { r, g, b, a } = parseHexRgba(hex);
  return {
    color: new Color().setRGB(r / 255, g / 255, b / 255, "srgb"),
    alpha: a,
  };
};

// A lit surface blended over what is drawn, whose instances each have their
// colour (instanceColor) and opacity (the `instanceOpacity` attribute). Not
// `transparent` (see above): blended over what is drawn by its alpha, the
// frame's alpha kept, as the printed marks are.
const layerMaterial = () => {
  const material = surfaceMaterial("#ffffff", 0.8);
  const lit = material.onBeforeCompile;
  material.transparent = false;
  material.blending = CustomBlending;
  material.blendSrc = SrcAlphaFactor;
  material.blendDst = OneMinusSrcAlphaFactor;
  material.blendSrcAlpha = ZeroFactor;
  material.blendDstAlpha = OneFactor;
  material.depthWrite = false;
  // On the squares' shapes, which lie just below
  material.polygonOffset = true;
  material.polygonOffsetFactor = -1;
  material.polygonOffsetUnits = -2;
  material.onBeforeCompile = (shader) => {
    lit(shader);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute float instanceOpacity;\nvarying float vInstanceOpacity;"
      )
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvInstanceOpacity = instanceOpacity;"
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nvarying float vInstanceOpacity;"
      )
      .replace(
        "#include <color_fragment>",
        "#include <color_fragment>\ndiffuseColor.a *= vInstanceOpacity;"
      );
  };
  return material;
};

export function createHighlights(parent) {
  const materials = LAYERS.map(layerMaterial);
  // Under VSM, a mesh that receives shadows is drawn into the lamps' shadow
  // maps: these draw nothing there
  const noShadow = noShadowMaterial();
  let geometry = flatPlane(1, 1);
  let shape = null;
  let squares = [];
  let meshes = [];
  // Per layer, per square (by squares' index): what is shown now, what it
  // fades from and to, and when that fade started; each { color, opacity }
  let shown = [];
  // What `write` last drew, flip fade and all, per layer and square
  let drawn = [];
  let from = [];
  let to = [];
  let start = [];
  // While the board flips: what each place showed before it, per layer and
  // square, and how far the marks have come from that (setPlaceFade)
  let placeFrom = null;
  let placeFade = 1;
  // The clock's time of the last step
  let lastNow = 0;
  const matrix = new Matrix4();
  const blank = () => ({ color: new Color(1, 1, 1), opacity: 0 });

  const removeMeshes = () => {
    meshes.forEach((mesh) => {
      parent.remove(mesh);
      mesh.geometry.dispose();
      mesh.dispose();
    });
    meshes = [];
  };

  // The meshes for this many squares, made anew
  const build = () => {
    removeMeshes();
    if (!squares.length) {
      return;
    }
    meshes = LAYERS.map((layer, i) => {
      // Each layer reads its own opacities, so has its own copy of the shape
      const own = geometry.clone();
      own.setAttribute(
        "instanceOpacity",
        new InstancedBufferAttribute(new Float32Array(squares.length), 1)
      );
      const mesh = new InstancedMesh(own, materials[i], squares.length);
      mesh.instanceColor = new InstancedBufferAttribute(
        new Float32Array(squares.length * 3),
        3
      );
      mesh.renderOrder = HIGHLIGHT_ORDER + ORDER_STEP * i;
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      mesh.customDepthMaterial = noShadow;
      mesh.frustumCulled = false;
      mesh.visible = false;
      parent.add(mesh);
      return mesh;
    });
    place();
  };

  const place = () => {
    meshes.forEach((mesh) => {
      squares.forEach((square, i) => {
        mesh.setMatrixAt(i, matrix.makeTranslation(square.x, LIFT, square.z));
      });
      mesh.instanceMatrix.needsUpdate = true;
    });
  };

  const scratch = new Color();
  // Writes what is shown now into the meshes
  const write = () => {
    if (drawn.length !== LAYERS.length || drawn[0].length !== squares.length) {
      drawn = LAYERS.map(() => squares.map(blank));
    }
    meshes.forEach((mesh, l) => {
      const opacity = mesh.geometry.getAttribute("instanceOpacity");
      let any = false;
      squares.forEach((square, i) => {
        let { color, opacity: alpha } = shown[l][i];
        scratch.copy(color);
        const before = placeFrom && placeFrom[l][i];
        if (before && placeFade < 1) {
          // Toward the colour of whichever shows, as a CSS transition of
          // both colour and opacity reads
          const a = before.opacity > 0 ? before.color : scratch;
          const b = alpha > 0 ? scratch : before.color;
          scratch.lerpColors(a, b, placeFade);
          alpha = before.opacity + (alpha - before.opacity) * placeFade;
        }
        mesh.setColorAt(i, scratch);
        opacity.setX(i, alpha);
        drawn[l][i].color.copy(scratch);
        drawn[l][i].opacity = alpha;
        any = any || alpha > 0;
      });
      opacity.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
      mesh.visible = any;
    });
  };

  // Where a fade is at `now`
  const advance = (now) => {
    let finished = true;
    LAYERS.forEach((layer, l) => {
      squares.forEach((square, i) => {
        if (start[l][i] === null) {
          return;
        }
        const t = (now - start[l][i]) / FADE_DURATION;
        const a = from[l][i];
        const b = to[l][i];
        const s = shown[l][i];
        if (t >= 1) {
          s.color.copy(b.color);
          s.opacity = b.opacity;
          start[l][i] = null;
          return;
        }
        finished = false;
        const k = ease(Math.max(t, 0));
        // A mark coming or going keeps its colour while its opacity fades
        s.color.lerpColors(
          a.opacity > 0 ? a.color : b.color,
          b.opacity > 0 ? b.color : a.color,
          k
        );
        s.opacity = a.opacity + (b.opacity - a.opacity) * k;
      });
    });
    return finished;
  };

  return {
    // The squares, layout.squares's: where each lies. A square that moves
    // takes its marks with it; with `byPlace`, as the board flips, each
    // place starts from what it showed before, and setPlaceFade fades it
    // from there to its square's marks.
    setSquares(next, { byPlace = false } = {}) {
      let before = null;
      if (byPlace && squares.length === next.length) {
        const where = ({ x, z }) => `${x},${z}`;
        const at = new Map(squares.map((square, i) => [where(square), i]));
        const from = next.map((square) => at.get(where(square)));
        if (from.every((i) => i !== undefined)) {
          // As drawn: part-way through a flip, where that flip has them
          before = LAYERS.map((layer, l) =>
            from.map((i) => {
              const s = (drawn[l] && drawn[l][i]) || shown[l][i];
              return { color: s.color.clone(), opacity: s.opacity };
            })
          );
        }
      }
      // Each square keeps its marks, by coord
      const old = new Map(squares.map((square, i) => [square.coord, i]));
      const keep = (list) =>
        LAYERS.map((layer, l) =>
          next.map((square) => {
            const i = old.get(square.coord);
            return i === undefined ? null : list[l][i];
          })
        );
      const sameCount = squares.length === next.length;
      shown = keep(shown).map((layer) => layer.map((s) => s || blank()));
      from = keep(from).map((layer) => layer.map((s) => s || blank()));
      to = keep(to).map((layer) => layer.map((s) => s || blank()));
      start = keep(start);
      squares = next;
      placeFrom = before;
      placeFade = before ? 0 : 1;
      if (!sameCount || !meshes.length) {
        build();
      } else {
        place();
      }
      write();
    },

    // How far the marks have come from what each place showed before a
    // flip, 0 to 1, eased; 1 ends it
    setPlaceFade(fade) {
      if (!placeFrom) {
        return;
      }
      placeFade = fade;
      if (fade >= 1) {
        placeFrom = null;
        placeFade = 1;
      }
      write();
    },

    // The board style's shape (theme.squareShape), or null for the whole
    // square
    setShape(next) {
      if (
        (next === null && shape === null) ||
        (next &&
          shape &&
          next.inset === shape.inset &&
          next.radius === shape.radius)
      ) {
        return;
      }
      shape = next ? { ...next } : null;
      geometry.dispose();
      geometry = shape ? insetGeometry(shape) : flatPlane(1, 1);
      build();
      write();
    },

    // The marks, squareMarks's, by coord: `current` an opacity, in
    // `primary`'s colour, `player` and `highlighter` { color, opacity }.
    // With `animate`, each change fades from what is shown, from `now` (the
    // scene's clock); without it, it is shown at once. Returns whether
    // anything changed.
    set(marks, { animate = false, primary = "#000000", now = lastNow } = {}) {
      const index = new Map(squares.map((square, i) => [square.coord, i]));
      const wanted = LAYERS.map(() => squares.map(() => null));
      Object.keys(marks || {}).forEach((coord) => {
        const i = index.get(coord);
        if (i === undefined) {
          return;
        }
        const mark = marks[coord];
        LAYERS.forEach((layer, l) => {
          const value = mark[layer];
          if (value === undefined || value === null) {
            return;
          }
          const { color, opacity } =
            layer === "current" ? { color: primary, opacity: value } : value;
          const parsed = split(color);
          wanted[l][i] = {
            color: parsed.color,
            opacity: opacity * parsed.alpha,
          };
        });
      });
      let changed = false;
      LAYERS.forEach((layer, l) => {
        squares.forEach((square, i) => {
          const next = wanted[l][i] || {
            color: to[l][i].color.clone(),
            opacity: 0,
          };
          const target = to[l][i];
          if (
            next.opacity === target.opacity &&
            (next.opacity === 0 || next.color.equals(target.color))
          ) {
            return;
          }
          changed = true;
          to[l][i] = next;
          if (animate) {
            const s = shown[l][i];
            from[l][i] = { color: s.color.clone(), opacity: s.opacity };
            start[l][i] = now;
          } else {
            shown[l][i] = { color: next.color.clone(), opacity: next.opacity };
            start[l][i] = null;
          }
        });
      });
      if (changed) {
        write();
      }
      return changed;
    },

    // Shows the fades at `now`, the scene's clock in seconds; returns
    // whether they have all ended. Infinity ends them.
    step(now) {
      if (Number.isFinite(now)) {
        lastNow = now;
      }
      const finished = advance(now);
      write();
      return finished;
    },

    // The marks shown: the squares' layers with any opacity
    count() {
      let count = 0;
      meshes.forEach((mesh) => {
        const opacity = mesh.geometry.getAttribute("instanceOpacity");
        for (let i = 0; i < squares.length; i++) {
          if (opacity.getX(i) > 0) {
            count++;
          }
        }
      });
      return count;
    },

    dispose() {
      removeMeshes();
      geometry.dispose();
      materials.forEach((material) => material.dispose());
      noShadow.dispose();
    },
  };
}
