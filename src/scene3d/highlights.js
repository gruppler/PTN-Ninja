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
  Quaternion,
  SrcAlphaFactor,
  Vector3,
  ZeroFactor,
} from "three";
import { FLATS_EASING, FLATS_LIGHT, FLATS_SWEEP } from "../utils/flatWinOrder";
import { ROAD_LIGHT, ROAD_SWEEP } from "../utils/roadOrder";
import { parseHexRgba } from "../themes";
import { INSET_LIFT } from "./dimensions";
import { flatPlane, insetGeometry } from "./geometry";
import { noShadowMaterial, surfaceMaterial } from "./materials";
import { ease } from "./motion";

// The layers, bottom up, as Square.vue stacks its .hl layers
export const LAYERS = ["current", "player", "highlighter"];
const PLAYER = LAYERS.indexOf("player");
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
// (ANALYSIS-3D: exported for the evaluation bar, evalBar.js)
export const layerMaterial = () => {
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
  // What these draw into the lamps' shadow maps, should they cast: nothing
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
  // For the squares of a flat win yet to light up, by coord, how long after
  // the ripple's own start (`flatsAt`: their player layer's `start` is none
  // till then); and those lighting up now
  let flatsWait = new Map();
  let flatsLit = new Set();
  let flatsAt = null;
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

  // Where a fade is at `now`; `landing`: when the last piece on its way is
  // down, or null
  const advance = (now, landing) => {
    let finished = true;
    if (flatsAt !== null) {
      // (a move can be put off, its landing with it: followed till it comes)
      if (landing !== null) flatsAt = landing;
      if (now >= flatsAt) {
        squares.forEach(({ coord }, i) => {
          if (flatsWait.has(coord)) {
            start[PLAYER][i] = flatsAt + flatsWait.get(coord);
            flatsLit.add(coord);
          }
        });
        flatsWait.clear();
        flatsAt = null;
      } else {
        finished = false;
      }
    }
    LAYERS.forEach((layer, l) => {
      squares.forEach((square, i) => {
        if (start[l][i] === null) {
          return;
        }
        const lit = l === PLAYER && flatsLit.has(square.coord);
        const t = (now - start[l][i]) / (lit ? FLATS_LIGHT : FADE_DURATION);
        const a = from[l][i];
        const b = to[l][i];
        const s = shown[l][i];
        if (t >= 1) {
          s.color.copy(b.color);
          s.opacity = b.opacity;
          start[l][i] = null;
          if (lit) flatsLit.delete(square.coord);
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
        // (a flat win's flashes past where it is going)
        const reach = lit ? flatsEase(Math.max(t, 0)) : k;
        s.opacity = Math.min(
          Math.max(a.opacity + (b.opacity - a.opacity) * reach, 0),
          1
        );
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
    // scene's clock); without it, it is shown at once. A flat win's squares
    // light up by `order` (utils/flatWinOrder.js), where given. Returns
    // whether anything changed.
    set(
      marks,
      { animate = false, primary = "#000000", now = lastNow, order = null } = {}
    ) {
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
          if (l === PLAYER) {
            flatsWait.delete(square.coord);
            flatsLit.delete(square.coord);
          }
          if (animate) {
            const s = shown[l][i];
            from[l][i] = { color: s.color.clone(), opacity: s.opacity };
            start[l][i] = now;
            if (
              l === PLAYER &&
              order &&
              square.coord in order &&
              next.opacity > 0
            ) {
              flatsWait.set(square.coord, order[square.coord] * FLATS_SWEEP);
              start[l][i] = null;
              flatsAt = now;
            }
          } else {
            shown[l][i] = { color: next.color.clone(), opacity: next.opacity };
            start[l][i] = null;
          }
        });
      });
      if (!flatsWait.size) flatsAt = null;
      if (changed) {
        write();
      }
      return changed;
    },

    // Shows the fades at `now`, the scene's clock in seconds; returns
    // whether they have all ended. Infinity ends them. `landing`: when the
    // last piece on its way to the board is down, or null: a flat win waits
    // for it.
    step(now, landing = null) {
      if (Number.isFinite(now)) {
        lastNow = now;
      }
      const finished = advance(now, landing);
      write();
      return finished;
    },

    // The marks as drawn, by coord: each layer's opacity, where it has any
    state() {
      const list = {};
      squares.forEach(({ coord }, i) =>
        LAYERS.forEach((layer, l) => {
          const mark = drawn[l] && drawn[l][i];
          if (mark && mark.opacity > 0) {
            list[coord] = { ...list[coord], [layer]: mark.opacity };
          }
        })
      );
      return list;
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

// Roads: Square.vue's .road segments, one more layer over the marks above.
// Each square has a centre, a third of the square, and arms toward its
// sides, each its own rectangle, as each is its own element in 2D: `n` and
// `e` reach a third into the neighbour on that side (or stop at the board's
// edge), `s` and `w`, on the south and west edges only, stay in the square.
// So no two overlap: an arm meets its neighbour's centre edge to edge. Laid
// out by the board's sides as the squares lie, drawn after the highlight
// layers and before the printed marks, blended as they are. A change fades
// over FADE_DURATION along Square.vue's road curves: in, cubic-bezier(1, 0,
// 0.5, 0), to a segment shown on a square showing its connections (Road
// Connections on: 2D's .connected rules carry that curve); out,
// cubic-bezier(0, 1, 0.5, 1), to none, or to a completed road's segment
// shown with Road Connections off. A completed road, though, lights up part
// by part (utils/roadOrder.js) once the last piece is down, each over
// ROAD_LIGHT on the board's easing, and one shown with Road Connections off
// leaves on that easing, all at once, as Square.vue's do.
export const ROAD_ORDER = 0.45;
const PARTS = ["center", "n", "e", "s", "w"];
const FILES = "abcdefghijklmnopqrstuvwxyz";

// A CSS cubic-bezier timing function: the curve's progress at time x, 0 to 1
export const cubicBezier = (x1, y1, x2, y2) => {
  const at = (a, b, s) =>
    3 * a * s * (1 - s) * (1 - s) + 3 * b * s * s * (1 - s) + s * s * s;
  return (x) => {
    if (x <= 0) {
      return 0;
    }
    if (x >= 1) {
      return 1;
    }
    // x(s) rises with s for control points' x in [0, 1]: halve toward it
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (at(x1, x2, mid) < x) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return at(y1, y2, (lo + hi) / 2);
  };
};
// $transition-easing-road-in and -out
export const roadIn = cubicBezier(1, 0, 0.5, 0);
export const roadOut = cubicBezier(0, 1, 0.5, 1);
// A flat win's squares': $flats-easing
const flatsEase = cubicBezier(...FLATS_EASING);

// The board's sides as the squares lie: [dx, dz] toward the next file (E)
// and rank (N) under the transform they were laid out by
const sidesOf = (squares) => {
  const at = new Map(squares.map((square) => [square.coord, square]));
  const a1 = at.get("a1");
  const b1 = at.get("b1");
  const a2 = at.get("a2");
  return {
    E: [b1.x - a1.x, b1.z - a1.z],
    N: [a2.x - a1.x, a2.z - a1.z],
  };
};

// The rectangles of each square's segments, where each lies: { coord,
// part, x, z, sx, sz }, in [u, v] (east, north) from the square's centre
// mapped by the board's sides
const segmentsOf = (squares) => {
  if (squares.length < 4) {
    return [];
  }
  const size = Math.round(Math.sqrt(squares.length));
  const { E, N } = sidesOf(squares);
  const sixth = 1 / 6;
  const list = [];
  squares.forEach((square) => {
    const file = FILES.indexOf(square.coord[0]);
    const rank = Number(square.coord.slice(1)) - 1;
    const reach = (edge) => (edge ? 0.5 : 0.5 + 1 / 3);
    // [u0, u1, v0, v1] of each part this square draws
    const parts = {
      center: [-sixth, sixth, -sixth, sixth],
      n: [-sixth, sixth, sixth, reach(rank === size - 1)],
      e: [sixth, reach(file === size - 1), -sixth, sixth],
    };
    if (rank === 0) {
      parts.s = [-sixth, sixth, -0.5, -sixth];
    }
    if (file === 0) {
      parts.w = [-0.5, -sixth, -sixth, sixth];
    }
    PARTS.forEach((part) => {
      if (!parts[part]) {
        return;
      }
      const [u0, u1, v0, v1] = parts[part];
      const u = (u0 + u1) / 2;
      const v = (v0 + v1) / 2;
      const wu = u1 - u0;
      const wv = v1 - v0;
      list.push({
        coord: square.coord,
        part,
        x: square.x + u * E[0] + v * N[0],
        z: square.z + u * E[1] + v * N[1],
        sx: Math.abs(E[0]) * wu + Math.abs(N[0]) * wv,
        sz: Math.abs(E[1]) * wu + Math.abs(N[1]) * wv,
      });
    });
  });
  return list;
};

export function createRoads(parent) {
  const material = layerMaterial();
  const noShadow = noShadowMaterial();
  const plane = flatPlane(1, 1);
  let mesh = null;
  // The roads' program, there to be made with the scene's others: the mesh
  // itself is made at the first road, and a program first met in a frame is
  // compiled in it. One like it, with nothing to draw, for as long as the
  // layer lasts
  const keeper = new InstancedMesh(plane.clone(), material, 1);
  keeper.geometry.setAttribute(
    "instanceOpacity",
    new InstancedBufferAttribute(new Float32Array(1), 1)
  );
  keeper.instanceColor = new InstancedBufferAttribute(new Float32Array(3), 3);
  keeper.renderOrder = ROAD_ORDER;
  keeper.receiveShadow = true;
  keeper.castShadow = false;
  keeper.customDepthMaterial = noShadow;
  keeper.frustumCulled = false;
  keeper.count = 0;
  keeper.visible = false;
  parent.add(keeper);
  // The segments (segmentsOf) and, per segment, what is shown now, what it
  // fades from and to, by which curve, from when; and what `write` last drew
  let segments = [];
  let shown = [];
  let from = [];
  let to = [];
  let curve = [];
  let start = [];
  let drawn = [];
  // Per segment, how long its fade takes; and, for one of a completed road
  // yet to light up, how long after the road's own start (`roadAt`: `start`
  // is none till then); and whether it was shown with no connections
  let length = [];
  let wait = [];
  let alone = [];
  let roadAt = null;
  // While the board flips: what each place showed before it, per segment,
  // and how far the roads have come from that (setPlaceFade)
  let placeFrom = null;
  let placeFade = 1;
  let lastNow = 0;
  const matrix = new Matrix4();
  const blank = () => ({ color: new Color(1, 1, 1), opacity: 0 });
  const key = ({ coord, part }) => `${coord}:${part}`;
  // Where a segment lies: the same place under every turn and flip
  const where = ({ x, z, sx, sz }) =>
    [x, z, sx, sz].map((n) => Math.round(n * 6)).join(",");

  const removeMesh = () => {
    if (mesh) {
      parent.remove(mesh);
      mesh.geometry.dispose();
      mesh.dispose();
      mesh = null;
    }
  };

  const build = () => {
    removeMesh();
    if (!segments.length) {
      return;
    }
    const geometry = plane.clone();
    geometry.setAttribute(
      "instanceOpacity",
      new InstancedBufferAttribute(new Float32Array(segments.length), 1)
    );
    mesh = new InstancedMesh(geometry, material, segments.length);
    mesh.instanceColor = new InstancedBufferAttribute(
      new Float32Array(segments.length * 3),
      3
    );
    mesh.renderOrder = ROAD_ORDER;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.customDepthMaterial = noShadow;
    mesh.frustumCulled = false;
    mesh.visible = false;
    parent.add(mesh);
  };

  const place = () => {
    if (!mesh) {
      return;
    }
    segments.forEach(({ x, z, sx, sz }, i) => {
      matrix.makeScale(sx, 1, sz).setPosition(x, LIFT, z);
      mesh.setMatrixAt(i, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  };

  const scratch = new Color();
  const write = () => {
    if (drawn.length !== segments.length) {
      drawn = segments.map(blank);
    }
    if (!mesh) {
      return;
    }
    const opacity = mesh.geometry.getAttribute("instanceOpacity");
    let any = false;
    segments.forEach((segment, i) => {
      let { color, opacity: alpha } = shown[i];
      scratch.copy(color);
      const before = placeFrom && placeFrom[i];
      if (before && placeFade < 1) {
        const a = before.opacity > 0 ? before.color : scratch;
        const b = alpha > 0 ? scratch : before.color;
        scratch.lerpColors(a, b, placeFade);
        alpha = before.opacity + (alpha - before.opacity) * placeFade;
      }
      mesh.setColorAt(i, scratch);
      opacity.setX(i, alpha);
      drawn[i].color.copy(scratch);
      drawn[i].opacity = alpha;
      any = any || alpha > 0;
    });
    opacity.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    mesh.visible = any;
  };

  // `landing`: when the last piece on its way is down, or null
  const advance = (now, landing) => {
    let finished = true;
    if (roadAt !== null) {
      // (a move can be put off, its landing with it: followed till it comes)
      if (landing !== null) roadAt = landing;
      if (now >= roadAt) {
        wait.forEach((after, i) => {
          if (after === null) return;
          start[i] = roadAt + after;
          wait[i] = null;
        });
        roadAt = null;
      } else {
        finished = false;
      }
    }
    segments.forEach((segment, i) => {
      if (start[i] === null) {
        return;
      }
      const t = (now - start[i]) / length[i];
      const a = from[i];
      const b = to[i];
      const s = shown[i];
      if (t >= 1) {
        s.color.copy(b.color);
        s.opacity = b.opacity;
        start[i] = null;
        return;
      }
      finished = false;
      const k = curve[i](Math.max(t, 0));
      // A segment coming or going keeps its colour while its opacity fades
      s.color.lerpColors(
        a.opacity > 0 ? a.color : b.color,
        b.opacity > 0 ? b.color : a.color,
        k
      );
      s.opacity = a.opacity + (b.opacity - a.opacity) * k;
    });
    return finished;
  };

  return {
    // The squares, layout.squares's, as highlights.setSquares takes them
    setSquares(next, { byPlace = false } = {}) {
      const nextSegments = segmentsOf(next);
      let before = null;
      if (byPlace && segments.length === nextSegments.length) {
        const at = new Map(segments.map((segment, i) => [where(segment), i]));
        const places = nextSegments.map((segment) => at.get(where(segment)));
        if (places.every((i) => i !== undefined)) {
          // As drawn: part-way through a flip, where that flip has them
          before = places.map((i) => {
            const s = drawn[i] || shown[i];
            return { color: s.color.clone(), opacity: s.opacity };
          });
        }
      }
      // Each segment keeps its values, by square and part
      const old = new Map(segments.map((segment, i) => [key(segment), i]));
      const keep = (list, fill) =>
        nextSegments.map((segment) => {
          const i = old.get(key(segment));
          return i === undefined ? fill() : list[i];
        });
      const sameCount = segments.length === nextSegments.length;
      shown = keep(shown, blank);
      from = keep(from, blank);
      to = keep(to, blank);
      curve = keep(curve, () => roadIn);
      start = keep(start, () => null);
      length = keep(length, () => FADE_DURATION);
      wait = keep(wait, () => null);
      alone = keep(alone, () => false);
      segments = nextSegments;
      placeFrom = before;
      placeFade = before ? 0 : 1;
      if (!sameCount || !mesh) {
        build();
      }
      place();
      write();
    },

    // As highlights.setPlaceFade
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

    // The roads, marks.roadMarks's, by coord. With `animate`, each change
    // fades from what is shown, from `now`; without it, it is shown at once.
    // A completed road's segments light up by `order` (utils/roadOrder.js),
    // where given. Returns whether anything changed.
    set(roads, { animate = false, now = lastNow, order = null } = {}) {
      let changed = false;
      segments.forEach((segment, i) => {
        const mark = roads && roads[segment.coord];
        let next;
        if (mark && mark[segment.part] > 0) {
          const parsed = split(mark.color);
          next = {
            color: parsed.color,
            opacity: mark[segment.part] * parsed.alpha,
          };
        } else {
          next = { color: to[i].color.clone(), opacity: 0 };
        }
        const target = to[i];
        if (
          next.opacity === target.opacity &&
          (next.opacity === 0 || next.color.equals(target.color))
        ) {
          return;
        }
        changed = true;
        to[i] = next;
        wait[i] = null;
        const parts = order && order[segment.coord];
        const at =
          parts && next.opacity > 0
            ? parts[
                segment.part === "center"
                  ? "center"
                  : segment.part.toUpperCase()
              ]
            : undefined;
        if (animate) {
          const s = shown[i];
          from[i] = { color: s.color.clone(), opacity: s.opacity };
          // As CSS, by the curve of the state it goes to
          if (at !== undefined) {
            curve[i] = ease;
            length[i] = ROAD_LIGHT;
            wait[i] = at * ROAD_SWEEP;
            start[i] = null;
            roadAt = now;
          } else {
            curve[i] =
              next.opacity > 0 && mark.connections
                ? roadIn
                : alone[i]
                ? ease
                : roadOut;
            length[i] = FADE_DURATION;
            start[i] = now;
          }
        } else {
          shown[i] = { color: next.color.clone(), opacity: next.opacity };
          start[i] = null;
        }
        if (next.opacity > 0) alone[i] = !mark.connections;
      });
      if (wait.every((after) => after === null)) roadAt = null;
      if (changed) {
        write();
      }
      return changed;
    },

    // As highlights.step; `landing`, when the last piece on its way to the
    // board is down, or null: a completed road waits for it
    step(now, landing = null) {
      if (Number.isFinite(now)) {
        lastNow = now;
      }
      const finished = advance(now, landing);
      write();
      return finished;
    },

    // The segments shown, as drawn: { coord, part, x, z, sx, sz, opacity },
    // each where its instance lies on the board and its size there
    segments() {
      if (!mesh) {
        return [];
      }
      const opacity = mesh.geometry.getAttribute("instanceOpacity");
      const position = new Vector3();
      const quaternion = new Quaternion();
      const scale = new Vector3();
      const list = [];
      segments.forEach(({ coord, part }, i) => {
        const alpha = opacity.getX(i);
        if (alpha > 0) {
          mesh.getMatrixAt(i, matrix);
          matrix.decompose(position, quaternion, scale);
          list.push({
            coord,
            part,
            x: position.x,
            z: position.z,
            sx: scale.x,
            sz: scale.z,
            opacity: alpha,
          });
        }
      });
      return list;
    },

    // The segments shown
    count() {
      if (!mesh) {
        return 0;
      }
      const opacity = mesh.geometry.getAttribute("instanceOpacity");
      let count = 0;
      for (let i = 0; i < segments.length; i++) {
        if (opacity.getX(i) > 0) {
          count++;
        }
      }
      return count;
    },

    dispose() {
      removeMesh();
      parent.remove(keeper);
      keeper.geometry.dispose();
      keeper.dispose();
      plane.dispose();
      material.dispose();
      noShadow.dispose();
    },
  };
}
