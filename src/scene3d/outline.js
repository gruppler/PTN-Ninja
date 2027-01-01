// three.js: the last move's outline, with Highlight Pieces on.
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
// its line of sight crosses a plane just over the base (BASE_LIFT on the
// board, PIECE_LIFT on a piece), at the same place on the screen but in
// front of what the piece rests on, on the board round the footprint or
// over the top of the side of the piece under it.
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
// colour's red, and how far over it, its green; how much of the line shows, as
// it fades in or out, its blue. The hull casts and takes no
// shadow, and takes no picks (pick.js picks from the layout).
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
export const BASE_LIFT = 3 * INSET_LIFT;
// The same over a piece's top, where nothing lies: as little as keeps clear
// of its depth, since the line covers whatever of the piece's own foot lies
// under it (a capstone's foot, seen low down, is that much more lined)
export const PIECE_LIFT = INSET_LIFT;

// The shortest push that takes each of the planes with unit normals
// `normals` out by at least 1 (the true mitre where they meet): the
// shortest of those that meet one, two or three of them exactly and clear
// the rest
const mitre = (normals) => {
  const fits = (p) => normals.every((n) => p.dot(n) > 1 - 1e-6);
  let best = null;
  const offer = (p) => {
    if (p && fits(p) && (!best || p.lengthSq() < best.lengthSq())) {
      best = p;
    }
  };
  normals.forEach((n1, i) => {
    offer(n1.clone());
    normals.slice(i + 1).forEach((n2, j) => {
      const d = n1.dot(n2);
      offer(
        n1
          .clone()
          .add(n2)
          .divideScalar(1 + d)
      );
      normals.slice(i + j + 2).forEach((n3) => {
        // p · n1 = p · n2 = p · n3 = 1
        const cross = new Vector3().crossVectors(n2, n3);
        const det = n1.dot(cross);
        if (Math.abs(det) > 1e-9) {
          offer(
            cross
              .add(new Vector3().crossVectors(n3, n1))
              .add(new Vector3().crossVectors(n1, n2))
              .divideScalar(det)
          );
        }
      });
    });
  });
  return best || new Vector3();
};

// A piece's geometry as its hull: the same vertices, each with how far and
// which way it is pushed out (`push`, a length of OUTLINE_WIDTH a unit), so
// that every face it is on lies out by the width exactly (a mitre): a
// vertex's own normal is for shading, and where faces meet at an angle (a
// capstone's foot, and the edge between its foot and its side) it leans to
// one of them, and pushed along it the hull would lie nearer than the width
// to the other, the line drawn thinner there. The faces at a vertex are
// counted once each, however many triangles they have there, so that none
// draws the push its way. Copies of a vertex (where the faces' shading
// differs, and along a capstone's seam) are pushed alike, so that the hull
// stays closed.
export const hullOf = (geometry) => {
  const position = geometry.getAttribute("position");
  const index = geometry.getIndex();
  const count = index ? index.count : position.count;
  const at = (i) => (index ? index.getX(i) : i);
  // Where a vertex is, to 1e-5 (a seam's x of -2e-17 is 0, as its copy's
  // is)
  const key = (i) =>
    [position.getX(i), position.getY(i), position.getZ(i)]
      .map((v) => `${Math.round(v * 1e5) || 0}`)
      .join();
  // The faces' distinct normals at each place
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
      if (!list.some((other) => other.dot(face) > 1 - 1e-6)) {
        list.push(face.clone());
      }
      faces.set(place, list);
    });
  }
  const pushes = new Map();
  const push = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const place = key(i);
    if (!pushes.has(place)) {
      pushes.set(place, mitre(faces.get(place) || []));
    }
    pushes.get(place).toArray(push, i * 3);
  }
  const hull = new BufferGeometry();
  hull.setAttribute("position", position);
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
    },
    vertexShader: /* glsl */ `
      uniform float uWidth;
      attribute vec3 push;
      varying float vShare;
      void main() {
        vShare = instanceColor.b;
        vec3 pushed = position + push * uWidth;
        vec4 world = modelMatrix * instanceMatrix * vec4(pushed, 1.0);
        // Below the base: drawn where its line of sight crosses the plane
        // just over the base, at the same place on the screen
        float base = instanceColor.r;
        float lift = instanceColor.g;
        vec3 p = world.xyz;
        vec3 sight = isOrthographic
          ? -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2])
          : normalize(p - cameraPosition);
        if (p.y < base + lift && sight.y < -1e-4) {
          p -= sight * ((base + lift - p.y) / -sight.y);
        }
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vShare;
      void main() {
        gl_FragColor = vec4(uColor, vShare);
        #include <colorspace_fragment>
      }
    `,
    side: BackSide,
    // Among the see-through things, to be drawn after them (OUTLINE_ORDER),
    // though it is opaque but while it fades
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
  // How far over its base each piece's hull was brought up as last written
  // (PIECE_LIFT or BASE_LIFT), by id
  const lifts = new Map();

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
  // Both there from the first, with nothing to draw, so that their program
  // is made with the scene's others (precompile, and behind the first
  // frame) and not in the frame that first outlines a piece
  Object.keys(geometries).forEach((shape) => {
    meshFor(shape, 0).count = 0;
  });

  return {
    setColor(hex) {
      // (an alpha, if the theme gives one, is the line's own: it is opaque)
      color.set(String(hex).slice(0, 7));
    },
    // Outlines `pieces` (placements, as drawn), each drawn with
    // `matrixOf(piece)`, its hull below the base `baseOf(piece)` gives
    // brought up to it: { y, onPiece }, its height and whether it is a
    // piece's top (or else the board's surface), or null for none; and
    // `shareOf(piece)`, how much of its line shows, from 0 to 1
    write(pieces, matrixOf, baseOf = () => null, shareOf = () => 1) {
      shown = 0;
      lifts.clear();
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
          const lift = base && base.onPiece ? PIECE_LIFT : BASE_LIFT;
          if (base) {
            lifts.set(piece.id, lift);
          }
          mesh.instanceColor.setXYZ(
            i,
            base ? base.y : NO_BASE,
            lift,
            shareOf(piece)
          );
        });
        mesh.count = list.length;
        mesh.visible = list.length > 0;
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor.needsUpdate = true;
        shown += mesh.visible ? 1 : 0;
      });
    },
    // How far over its base the hull of the piece `id` was brought up as
    // last written: PIECE_LIFT on a piece, BASE_LIFT on the board; null if
    // it has no base, or was not written
    liftOf(id) {
      return lifts.has(id) ? lifts.get(id) : null;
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
