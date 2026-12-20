// three.js: the shapes of the pieces and the frame. See layout.js for the
// world's coordinates.
import {
  BufferAttribute,
  BufferGeometry,
  ExtrudeGeometry,
  LatheGeometry,
  Path,
  PlaneGeometry,
  Shape,
  ShapeGeometry,
  Vector2,
  Vector3,
} from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import {
  CAP_DIAMETER,
  CAP_FOOT,
  CAP_HEIGHT,
  CAP_RADIUS,
  FLAT_RADIUS,
  FLAT_SIZE,
  FLAT_THICKNESS,
  FRAME_BEVEL,
  FRAME_CORNER,
  FRAME_DEPTH,
  LIP,
} from "./dimensions";

// A flat, centered on its middle; a wall is the same piece stood on edge
export function flatGeometry() {
  return new RoundedBoxGeometry(
    FLAT_SIZE,
    FLAT_THICKNESS,
    FLAT_SIZE,
    4,
    FLAT_RADIUS
  );
}

// A piece's sides alone: `geometry` without the triangles that lie wholly
// on its faces, as materials.js tells faces from sides (half way round the
// rounding from a face), sharing its attributes. "box" for a flat (centered
// on its middle), "cylinder" for a capstone (base at the origin).
export function sidesOf(geometry, shape) {
  const position = geometry.getAttribute("position");
  const onFace = (i) => {
    const y = position.getY(i);
    return shape === "cylinder"
      ? CAP_HEIGHT - y < 0.75 * CAP_RADIUS || y < 1e-4
      : FLAT_THICKNESS / 2 - Math.abs(y) < 0.75 * FLAT_RADIUS;
  };
  const index = geometry.getIndex();
  const count = index ? index.count : position.count;
  const at = (i) => (index ? index.getX(i) : i);
  const kept = [];
  for (let i = 0; i < count; i += 3) {
    const corners = [at(i), at(i + 1), at(i + 2)];
    if (!corners.every(onFace)) {
      kept.push(...corners);
    }
  }
  const sides = new BufferGeometry();
  Object.entries(geometry.attributes).forEach(([name, attribute]) =>
    sides.setAttribute(name, attribute)
  );
  sides.setIndex(kept);
  return sides;
}

// A capstone, with its base at the origin
export function capGeometry() {
  const r = CAP_DIAMETER / 2;
  const h = CAP_HEIGHT;
  const c = CAP_RADIUS;
  const points = [
    new Vector2(0, 0),
    new Vector2(r - CAP_FOOT, 0),
    new Vector2(r, CAP_FOOT),
  ];
  for (let i = 0; i <= 8; i++) {
    const t = (i / 8) * (Math.PI / 2);
    points.push(new Vector2(r - c + Math.cos(t) * c, h - c + Math.sin(t) * c));
  }
  points.push(new Vector2(0, h));
  return new LatheGeometry(points, 48);
}

// A plane of the given size lying at y = 0, facing up
export function flatPlane(width, depth) {
  return new PlaneGeometry(width, depth).rotateX(-Math.PI / 2);
}

// The shape a board style insets on each square: a flat rounded square of
// side 1 - 2 * inset and corner radius `radius`, centered on the origin and
// facing up. Its corners are circular arcs, as CSS's border-radius draws them,
// so a radius of half the side is a circle and a radius of 0 a plain square.
export function insetGeometry({ inset, radius }) {
  // Half a square or more would turn the shape inside out: keep a sliver
  const h = Math.max(0.5 - inset, 0.001);
  const r = Math.min(Math.max(radius, 0), h);
  const shape = new Shape();
  if (r > 0) {
    shape.moveTo(-h + r, -h);
    shape.absarc(h - r, -h + r, r, -Math.PI / 2, 0);
    shape.absarc(h - r, h - r, r, 0, Math.PI / 2);
    shape.absarc(-h + r, h - r, r, Math.PI / 2, Math.PI);
    shape.absarc(-h + r, -h + r, r, Math.PI, (3 * Math.PI) / 2);
  } else {
    shape.moveTo(-h, -h);
    shape.lineTo(h, -h);
    shape.lineTo(h, h);
    shape.lineTo(-h, h);
  }
  shape.closePath();
  // The shape's y becomes -z, so it faces up once laid flat
  return new ShapeGeometry(shape, 16).rotateX(-Math.PI / 2);
}

// The outline of a rect in a shape's plane, where the shape's y is -z so
// that it comes out right once laid flat. `radii` rounds each corner:
// [x0z0, x1z0, x1z1, x0z1].
function outline(path, { x0, z0, x1, z1 }, [r00, r10, r11, r01]) {
  path.moveTo(x0 + r01, -z1);
  path.lineTo(x1 - r11, -z1);
  path.quadraticCurveTo(x1, -z1, x1, -z1 + r11);
  path.lineTo(x1, -z0 - r10);
  path.quadraticCurveTo(x1, -z0, x1 - r10, -z0);
  path.lineTo(x0 + r00, -z0);
  path.quadraticCurveTo(x0, -z0, x0, -z0 - r00);
  path.lineTo(x0, -z1 + r01);
  path.quadraticCurveTo(x0, -z1, x0 + r01, -z1);
  return path;
}

// How far apart two faces' normals may be, in radians, and still be shaded as
// one rounded surface: more than a bevel segment's or a rounded corner's
// step, less than a corner's right angle
const CREASE = (45 * Math.PI) / 180;

// The normals of a non-indexed geometry with rounded edges (an extrusion's
// bevels and rounded corners) shaded smoothly, its flat faces and its sharp
// creases crisp. A face lying flat (a cap, facing straight up or down) keeps
// its own normal; so does a wall (facing straight across), but for the
// walls beside it within CREASE, round a rounded corner. A rounding face
// between them takes, at each corner, the normal of the flat faces or walls
// it meets there within CREASE, so that it meets them without a crease, as a
// round edge meets the faces it rounds; elsewhere, the mean of the rounding
// faces there within CREASE.
function smoothBevels(geometry) {
  const position = geometry.getAttribute("position");
  const count = position.count;
  const faces = count / 3;
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const normals = [];
  const kinds = [];
  for (let f = 0; f < faces; f++) {
    a.fromBufferAttribute(position, 3 * f);
    b.fromBufferAttribute(position, 3 * f + 1);
    c.fromBufferAttribute(position, 3 * f + 2);
    const n = new Vector3()
      .subVectors(c, b)
      .cross(new Vector3().subVectors(a, b))
      .normalize();
    normals.push(n);
    kinds.push(
      Math.abs(n.y) > 1 - 1e-6 ? "cap" : Math.abs(n.y) < 1e-6 ? "wall" : "round"
    );
  }
  // The faces at each point
  const key = (i) =>
    [position.getX(i), position.getY(i), position.getZ(i)]
      .map((v) => Math.round(v * 1e4))
      .join(",");
  const at = new Map();
  for (let i = 0; i < count; i++) {
    const k = key(i);
    if (!at.has(k)) at.set(k, []);
    at.get(k).push(Math.floor(i / 3));
  }
  const cos = Math.cos(CREASE);
  const mean = (list) =>
    list.reduce((sum, f) => sum.add(normals[f]), new Vector3()).normalize();
  const result = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const f = Math.floor(i / 3);
    const n = normals[f];
    const near = at.get(key(i)).filter((g) => normals[g].dot(n) > cos);
    let normal = n;
    if (kinds[f] === "wall") {
      normal = mean(near.filter((g) => kinds[g] === "wall"));
    } else if (kinds[f] === "round") {
      const flat = near.filter((g) => kinds[g] !== "round");
      normal = mean(flat.length ? flat : near);
    }
    result[3 * i] = normal.x;
    result[3 * i + 1] = normal.y;
    result[3 * i + 2] = normal.z;
  }
  geometry.setAttribute("normal", new BufferAttribute(result, 3));
  return geometry;
}

// The frame around board and panel, its top at y = LIP. With a gap between
// the board and the panel under it (the layout's `gap`), the frame lies
// there too: the board and the panel are holes of their own, the panel's
// corners all rounded, as the 2D board's.
export function frameGeometry(layout) {
  const { frame, hole } = layout;
  const corner = Math.min(
    FRAME_CORNER,
    (frame.x1 - frame.x0) / 2,
    (frame.z1 - frame.z0) / 2
  );
  const shape = outline(new Shape(), frame, [corner, corner, corner, corner]);
  // The panel's outer corners are rounded as the 2D board rounds them: on
  // the right, or, in the vertical layout, at the bottom
  const { panel, vertical } = layout;
  const r = panel
    ? Math.min(
        layout.panelRadius,
        vertical ? (panel.z1 - panel.z0) / 2 : (panel.x1 - panel.x0) / 2,
        vertical ? (hole.x1 - hole.x0) / 2 : (hole.z1 - hole.z0) / 2
      )
    : 0;
  // Below its bevel, the frame's walls stand FRAME_BEVEL out from its
  // outline (ExtrudeGeometry's bevelSize): into each hole. The reserve's
  // piles reach the panel's edges, so round the panel the outline lies that
  // much outside it (its top's edge that much back from the panel), and the
  // walls stand at the panel's edges, never in a pile. Where the panel
  // joins the board, its far edge; the piles keep clear of its sides.
  const b = FRAME_BEVEL;
  if (layout.gap) {
    const half = layout.size / 2;
    shape.holes.push(
      outline(
        new Path(),
        { x0: -half, z0: -half, x1: half, z1: half },
        [0, 0, 0, 0]
      ),
      outline(
        new Path(),
        {
          x0: panel.x0 - b,
          z0: panel.z0 - b,
          x1: panel.x1 + b,
          z1: panel.z1 + b,
        },
        [r + b, r + b, r + b, r + b]
      )
    );
  } else if (panel) {
    shape.holes.push(
      outline(
        new Path(),
        vertical ? { ...hole, z1: hole.z1 + b } : { ...hole, x1: hole.x1 + b },
        vertical ? [0, 0, r + b, r + b] : [0, r + b, r + b, 0]
      )
    );
  } else {
    shape.holes.push(outline(new Path(), hole, [0, 0, 0, 0]));
  }
  const geometry = new ExtrudeGeometry(shape, {
    depth: FRAME_DEPTH,
    bevelEnabled: true,
    bevelSize: FRAME_BEVEL,
    bevelThickness: FRAME_BEVEL,
    bevelSegments: 3,
    curveSegments: 8,
  });
  // The extrusion runs from -bevel to depth + bevel; lay it flat with its
  // top at LIP
  // Its bevels and rounded corners shaded as round, not as their facets
  return smoothBevels(
    geometry
      .rotateX(-Math.PI / 2)
      .translate(0, LIP - FRAME_DEPTH - FRAME_BEVEL, 0)
  );
}
