// three.js: the shapes of the pieces and the frame. See layout.js for the
// world's coordinates.
import {
  ExtrudeGeometry,
  LatheGeometry,
  Path,
  PlaneGeometry,
  Shape,
  ShapeGeometry,
  Vector2,
} from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import {
  CAP_DIAMETER,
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

// The small chamfer around a capstone's base
const CAP_FOOT = 0.02;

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

// The frame around board and panel, its top at y = LIP
export function frameGeometry(layout) {
  const { frame, hole } = layout;
  const corner = Math.min(
    FRAME_CORNER,
    (frame.x1 - frame.x0) / 2,
    (frame.z1 - frame.z0) / 2
  );
  const shape = outline(new Shape(), frame, [corner, corner, corner, corner]);
  // The panel's corners are rounded as the 2D board rounds them
  const r = layout.panel
    ? Math.min(
        layout.panelRadius,
        (layout.panel.x1 - layout.panel.x0) / 2,
        (hole.z1 - hole.z0) / 2
      )
    : 0;
  shape.holes.push(outline(new Path(), hole, [0, r, r, 0]));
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
  return geometry
    .rotateX(-Math.PI / 2)
    .translate(0, LIP - FRAME_DEPTH - FRAME_BEVEL, 0);
}
