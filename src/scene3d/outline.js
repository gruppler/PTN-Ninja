// three.js: the last move's outline, with Highlight Last Move set to Pieces.
// Each outlined piece is drawn again as an inverted hull: its own shape,
// pushed OUTLINE_WIDTH out along its normals, back faces only, unlit, in the
// theme's primary colour. The piece hides the hull's far side wherever it
// covers it, so what shows is a line round its silhouette, from any angle.
//
// Every outlined piece is outlined whole, as the 2D board rings each piece:
// all the way round what shows of it, its bottom too, whether it rests on
// the board, on a piece not outlined or on another outlined one. So there is
// a line between two outlined pieces, one on the other, and a capstone on an
// outlined flat has a line round its foot over the flat's top as well as the
// flat's own. Where one lies on another, the upper piece's bottom line lies
// over the top of the lower piece's side, and the upper piece hides the
// lower one's line where it covers it.
//
// A hull reaches below its piece's base, round its foot, where the board or
// the piece under it would hide it: what lies below the base is drawn where
// its line of sight crosses the plane BASE_LIFT over the base, at the same
// place on the screen but in front of what the piece rests on, on the board
// round the footprint or over the top of the side of the piece under it.
// So the line round the silhouette goes on, as wide, down the sides and
// along the bottom, over the contact shade. A piece in the air, lifted or
// landing has its hull brought up to where it rests or will rest (scene.js
// writeOutlines).
//
// Before, the hull of an outlined piece resting on another outlined piece
// was cut off just under its base so that no line showed between them: but
// what was left of it under the base, a sliver of the rounded bottom edge's
// hull lying in the groove between the two pieces' rounded edges, faced away
// from a camera above it and showed there as a broken line one pixel wide
// (and round a capstone's foot), and faced a camera low down, which culled
// it, so that from low down there was no line at all.
//
// One instanced mesh for each piece shape (a flat's, which a wall shares,
// and a capstone's), sharing the pieces' vertices (hullOf), with one
// material. The base each instance's hull is brought up to is its instance
// colour's red. The hull casts and takes no shadow, and takes no picks
// (pick.js picks from the layout).
import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  InstancedBufferAttribute,
  InstancedMesh,
  ShaderMaterial,
  Vector3,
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
// The base of a hull that is not brought up to one
const NO_BASE = -1e6;
// How high over the base's plane what lies below it is drawn, in squares,
// from every angle: clear of the board's and the lower piece's depth, and of
// what lies on the squares (the board style's shapes, INSET_LIFT, and the
// square marks over them, highlights.js)
const BASE_LIFT = 3 * INSET_LIFT;

// A piece's geometry as its hull: the same vertices, each with how far and
// which way it is pushed out (`push`, a length of OUTLINE_WIDTH a unit). A
// vertex's own normal is for shading: where faces meet at an angle (a
// capstone's foot, and the edge between its foot and its side) it can lean
// to one of them, and pushed along it the hull would lie nearer than the
// width to the other, the line drawn thinner there (or flared, past it). So
// each vertex is pushed along the mean of its faces' normals, as far as
// takes each face it is on out by the width (a mitre).
const hullOf = (geometry) => {
  const position = geometry.getAttribute("position");
  const index = geometry.getIndex();
  const count = index ? index.count : position.count;
  const at = (i) => (index ? index.getX(i) : i);
  // The faces' normals at each place a vertex is (vertices are repeated
  // where the faces' shading differs)
  const key = (i) =>
    [position.getX(i), position.getY(i), position.getZ(i)]
      .map((v) => v.toFixed(5))
      .join();
  const faces = new Map();
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  for (let i = 0; i < count; i += 3) {
    const corners = [at(i), at(i + 1), at(i + 2)];
    a.fromBufferAttribute(position, corners[0]);
    b.fromBufferAttribute(position, corners[1]);
    c.fromBufferAttribute(position, corners[2]);
    const face = c.sub(b).cross(a.sub(b));
    if (face.lengthSq() < 1e-14) {
      continue;
    }
    face.normalize();
    new Set(corners.map(key)).forEach((place) => {
      const list = faces.get(place) || [];
      list.push(face.clone());
      faces.set(place, list);
    });
  }
  const push = new Float32Array(position.count * 3);
  const mean = new Vector3();
  for (let i = 0; i < position.count; i++) {
    const list = faces.get(key(i)) || [];
    mean.set(0, 0, 0);
    list.forEach((face) => mean.add(face));
    mean.normalize();
    const nearest = Math.min(1, ...list.map((face) => mean.dot(face)));
    mean.divideScalar(Math.max(nearest, 0.5)).toArray(push, i * 3);
  }
  const hull = new BufferGeometry();
  hull.setAttribute("position", position);
  hull.setAttribute("normal", geometry.getAttribute("normal"));
  hull.setAttribute("push", new BufferAttribute(push, 3));
  if (index) {
    hull.setIndex(index);
  }
  return hull;
};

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
      attribute vec3 push;
      void main() {
        vec3 pushed = position + push * uWidth;
        vec4 world = modelMatrix * instanceMatrix * vec4(pushed, 1.0);
        // Below the base: drawn where its line of sight crosses the plane
        // uLift over the base, at the same place on the screen
        float base = instanceColor.r;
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
      void main() {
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
  const geometries = { box: hullOf(flat), cap: hullOf(cap) };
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
    // `matrixOf(piece)`, its hull below `baseOf(piece)`, a height or null,
    // brought up to it
    write(pieces, matrixOf, baseOf = () => null) {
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
          const base = baseOf(piece);
          mesh.instanceColor.setXYZ(i, base === null ? NO_BASE : base, 0, 0);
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
        scene.remove(mesh);
        mesh.dispose();
      });
      // (their vertices are the pieces' too, which the scene frees)
      Object.values(geometries).forEach((geometry) => geometry.dispose());
      material.dispose();
    },
  };
}
