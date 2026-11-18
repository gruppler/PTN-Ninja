// three.js: the last move's outline, with Highlight Last Move set to Pieces.
// Each outlined piece is drawn again as an inverted hull: its own shape,
// pushed OUTLINE_WIDTH out along its normals, back faces only, unlit, in the
// theme's primary colour. The piece hides the hull's far side wherever it
// covers it, so what shows is a line round its silhouette, from any angle.
//
// The outlined pieces of one column (a stack, or the stack in hand) are
// outlined together, as one shape, closed at the bottom: the lowest one's
// hull is whole, and the hull of each one that rests on another outlined
// piece is cut off at its own base, so that no line shows between two of
// them. The lowest one's hull reaches below its base, round its foot, where
// the board or the piece under it would hide it: what lies below its base
// is drawn where its line of sight crosses the base's plane (just in front
// of it), on the board round the footprint or over the top of the piece's
// side under it, so that the line round the silhouette goes on, as wide,
// down the sides and along the bottom, over the contact shade. Where a
// piece's side faces the camera its silhouette is its bottom edge, which
// the board hid before: the line thinned to nothing down the sides, and
// there was none along the bottom. A piece in the air is outlined whole.
//
// One instanced mesh for each piece shape (a flat's, which a wall shares,
// and a capstone's), sharing the pieces' geometry, with one material. Each
// instance's cut-off height is its instance colour's red, and the base its
// hull is brought up to, its green. The hull casts and takes no shadow, and
// takes no picks (pick.js picks from the layout).
import {
  BackSide,
  Color,
  InstancedBufferAttribute,
  InstancedMesh,
  ShaderMaterial,
} from "three";
import { INSET_LIFT } from "./dimensions";

// How far out the hull is pushed, in squares
export const OUTLINE_WIDTH = 0.025;
// The order it is drawn in (scene.js orderSeeThrough): after the see-through
// pieces (their near surfaces 0.9, their colours 1), whose depth then hides
// the hull's far side behind them, so that it stays a line round them
// rather than filling them; before the faded pieces (1.4, 1.5) and the stack
// counts (2). It writes depth only where it shows, the line round the piece
// (elsewhere the piece in front of the hull hides it), so that a faded pile
// or a count behind the line is hidden by it, not drawn over it; a faded or
// see-through piece in front of it is drawn over it, as over anything.
export const OUTLINE_ORDER = 1.2;
// How far below a piece's base its hull is cut, so that the base's own edge
// keeps its line
const CLIP_BELOW = 0.002;
// The cut of a hull that is not cut, and the base of one that is not
// brought up to one
const WHOLE = -1e6;
// How high over the base's plane what lies below it is drawn, in squares,
// from every angle: clear of the board's and the lower piece's depth, and of
// what lies on the squares (the board style's shapes, INSET_LIFT, and the
// square marks over them, highlights.js)
const BASE_LIFT = 3 * INSET_LIFT;

const outlineMaterial = (color) =>
  new ShaderMaterial({
    uniforms: {
      uColor: { value: color },
      uWidth: { value: OUTLINE_WIDTH },
      uLift: { value: BASE_LIFT },
    },
    vertexShader: /* glsl */ `
      uniform float uWidth;
      uniform float uLift;
      varying float vY;
      varying float vClip;
      void main() {
        vec3 pushed = position + normalize(normal) * uWidth;
        vec4 world = modelMatrix * instanceMatrix * vec4(pushed, 1.0);
        vY = world.y;
        vClip = instanceColor.r;
        // Below the base: drawn where its line of sight crosses the plane
        // uLift over the base, at the same place on the screen
        float base = instanceColor.g;
        vec3 p = world.xyz;
        vec3 sight = isOrthographic
          ? -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2])
          : normalize(p - cameraPosition);
        if (p.y < base + uLift && sight.y < -1e-4) {
          p -= sight * ((base + uLift - p.y) / -sight.y);
        }
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vY;
      varying float vClip;
      void main() {
        if (vY < vClip) discard;
        gl_FragColor = vec4(uColor, 1.0);
        #include <colorspace_fragment>
      }
    `,
    side: BackSide,
    // Among the see-through things, to be drawn after them (OUTLINE_ORDER),
    // though it is opaque
    transparent: true,
    depthWrite: true,
  });

// `scene` to add the meshes to; `flat` and `cap`, the pieces' geometries
export function createOutlines(scene, { flat, cap }) {
  const color = new Color();
  const material = outlineMaterial(color);
  // By shape: "box" (flats and walls) and "cap"
  const meshes = {};
  const geometries = { box: flat, cap };
  let shown = 0;

  // The shape's mesh, holding at least `count`, made anew only to hold more
  const meshFor = (shape, count) => {
    const old = meshes[shape];
    if (old && old.userData.capacity >= count) {
      return old;
    }
    if (old) {
      scene.remove(old);
      old.dispose();
    }
    const capacity = Math.max(8, count * 2);
    const mesh = new InstancedMesh(geometries[shape], material, capacity);
    mesh.userData.capacity = capacity;
    mesh.instanceColor = new InstancedBufferAttribute(
      new Float32Array(capacity * 3),
      3
    );
    mesh.renderOrder = OUTLINE_ORDER;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    mesh.visible = false;
    meshes[shape] = mesh;
    scene.add(mesh);
    return mesh;
  };

  return {
    setColor(hex) {
      // (an alpha, if the theme gives one, is the line's own: it is opaque)
      color.set(String(hex).slice(0, 7));
    },
    // Outlines `pieces` (placements, as drawn), each drawn with
    // `matrixOf(piece)` and cut off just under `cutOf(piece)`, a height, or
    // whole where that is null; a whole one's hull below `baseOf(piece)`, a
    // height or null, is brought up to it
    write(pieces, matrixOf, cutOf, baseOf = () => null) {
      shown = 0;
      Object.keys(geometries).forEach((shape) => {
        const list = pieces.filter(
          (piece) => (piece.kind === "cap") === (shape === "cap")
        );
        if (!list.length && !meshes[shape]) {
          return;
        }
        const mesh = meshFor(shape, list.length);
        list.forEach((piece, i) => {
          mesh.setMatrixAt(i, matrixOf(piece));
          const cut = cutOf(piece);
          const clip = cut === null ? WHOLE : cut - CLIP_BELOW;
          const base = cut === null ? baseOf(piece) : null;
          mesh.instanceColor.setXYZ(i, clip, base === null ? WHOLE : base, 0);
        });
        mesh.count = list.length;
        mesh.visible = list.length > 0;
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor.needsUpdate = true;
        shown += mesh.visible ? 1 : 0;
      });
    },
    // The meshes drawn now
    visible() {
      return Object.values(meshes).filter((mesh) => mesh.visible);
    },
    // How many meshes are drawn now: a draw call each
    count() {
      return shown;
    },
    dispose() {
      Object.values(meshes).forEach((mesh) => {
        // (the geometry is the pieces': the scene frees it)
        scene.remove(mesh);
        mesh.dispose();
      });
      material.dispose();
    },
  };
}
