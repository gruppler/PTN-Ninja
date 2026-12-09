// three.js: the contact shade, which darkens what a piece stands on right
// where it touches it. One instanced decal for every resting piece: a rounded
// rectangle the size of the piece's footprint that fades to nothing
// CONTACT_SPREAD beyond its edge, over the last CONTACT_FEATHER of that. It multiplies the colour already drawn, so
// it only darkens and never tints. Only a stack's bottom piece has one, on
// the board or the table: a piece on another has the stack contact
// (materials.js). A see-through piece's shade is as dark as the piece is
// solid: its `opacity`, its fill's alpha (1, the whole shade, by default);
// and under it, over its footprint, where only the board seen through it
// shows, as dark as its `under` (its opacity by default): see CONTACT_UNDER.
import {
  AddEquation,
  CustomBlending,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  OneFactor,
  Quaternion,
  ShaderMaterial,
  SrcColorFactor,
  Vector3,
  ZeroFactor,
} from "three";
import { CAP_FOOT, FLAT_RADIUS } from "./dimensions";
import { flatPlane } from "./geometry";

// How much darker the footprint's edge is drawn: the blend multiplies the
// sRGB-encoded values in the framebuffer by one minus this, as far out as
// its ramp lets it. Craig's tuning (in the tuning panel, with the lamps and
// the stack contact, 2026-11-25): full strength, tight round the piece.
export const CONTACT_STRENGTH = 1;
// Squares from the edge to nothing
export const CONTACT_SPREAD = 0.04;
// How wide the soft ramp at the shade's outer boundary is, inward from it, in
// squares: 0 is a hard edge; the spread, a ramp from the footprint's edge;
// wider than the spread, a ramp that starts under the piece, so that the
// footprint's edge is already part-way out
export const CONTACT_FEATHER = 0.15;
// How dark the shade under a see-through piece is over its footprint, as a
// share of its opacity: none, so that the board seen through it from
// straight above is the 2D board's colour, as the 2D board draws no shade
// under a see-through piece (the shade round its edge, as dark as the piece
// is solid, shows it standing on the board). It holds over the whole
// footprint, out to the edge of its flat top, and turns to the shade round
// it across the piece's rounded edge (CONTACT_UNDER_RAMP). (At 0.25, the
// board under classic's flat at #cfd8dc80 read 4 levels darker from above.)
export const CONTACT_UNDER = 0;
// From this alpha up to 1 a see-through piece's shade under it darkens to
// the whole of its opacity (underShare), so that it follows the alpha with
// no step where a piece turns opaque or see-through
export const CONTACT_UNDER_FROM = 0.9;
// How wide the turn from the shade under a see-through piece to the shade
// round it is, inward from the footprint's edge, in squares: the pieces'
// edge rounding (dimensions.js FLAT_RADIUS and CAP_RADIUS)
export const CONTACT_UNDER_RAMP = FLAT_RADIUS;

// The capstone's shade measured as a flat's and a wall's are (a prototype,
// the tuning panel's only, task 21): 0, as it always was, to 1. A flat or a
// wall touches the board FLAT_RADIUS inside its footprint's edge, under its
// rounded foot; a capstone CAP_FOOT inside, under its chamfer, so its
// shade's darkest part lies hidden under the chamfer, where a flat's and a
// wall's shows from low down under its foot. At 1, under a capstone's
// footprint (and only there: from straight above, the capstone hides all
// of it) the distance is stretched by FLAT_RADIUS / CAP_FOOT, so that its
// shade is as dark where it touches, and over the band under its chamfer,
// as a flat's is where it touches and under its foot; outside its
// footprint it is as it was. Only an opaque piece's (a see-through one's
// board shows through it from above).
export const CAP_SHADE = 0;
export const capStretch = (share) =>
  1 + Math.min(Math.max(share, 0), 1) * (FLAT_RADIUS / CAP_FOOT - 1);

// How dark a piece's shade under it is, as a share of its opacity, at the
// alpha `alpha` of the surface it rests on: CONTACT_UNDER up to
// CONTACT_UNDER_FROM, then smoothly to 1 at 1 (an opaque piece's whole)
export function underShare(alpha) {
  if (alpha >= 1) {
    return 1;
  }
  const t = Math.max(
    0,
    (alpha - CONTACT_UNDER_FROM) / (1 - CONTACT_UNDER_FROM)
  );
  return CONTACT_UNDER + (1 - CONTACT_UNDER) * t * t * (3 - 2 * t);
}

// The distance from a rounded rectangle centered on the origin, with these
// half sizes and corner radius, negative inside it
const ROUNDED_RECT = /* glsl */ `
  float roundedRect(vec2 p, vec2 extent, float radius) {
    vec2 q = abs(p) - (extent - radius);
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
  }
`;

const vertexShader = /* glsl */ `
  attribute vec4 footprint;
  attribute float under;
  uniform float spread;
  varying vec2 local;
  varying vec3 shape;
  varying float solid;
  varying float solidUnder;
  void main() {
    // The unit plane runs from -0.5 to 0.5; the instance's scale stretches it
    // over the footprint and the spread on every side
    local = position.xz * 2.0 * (footprint.xy + spread);
    shape = footprint.xyz;
    solid = footprint.w;
    solidUnder = under;
    gl_Position =
      projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform float strength;
  uniform float spread;
  uniform float feather;
  uniform float capStretch;
  varying vec2 local;
  varying vec3 shape;
  varying float solid;
  varying float solidUnder;
  ${ROUNDED_RECT}
  void main() {
    float d = roundedRect(local, shape.xy, shape.z);
    // At least a pixel wide, so that a hard edge is still smooth
    float fw = fwidth(d);
    float ramp = max(feather, fw);
    // As solid as under it over its footprint, turning to as solid as round
    // it across its rounded edge (the same, and untouched, for an opaque
    // piece)
    float dark = solidUnder == solid
      ? solid
      : mix(
        solidUnder,
        solid,
        smoothstep(
          -max(${CONTACT_UNDER_RAMP.toFixed(4)}, fw),
          0.0,
          d
        )
      );
    // (a round footprint, a capstone's, stretched under it: CAP_SHADE)
    float dShade = d < 0.0
      && solidUnder == solid
      && shape.z >= min(shape.x, shape.y) - 0.0001
      ? d * capStretch
      : d;
    float shade =
      1.0 - strength * dark * (1.0 - smoothstep(spread - ramp, spread, dShade));
    gl_FragColor = vec4(vec3(shade), 1.0);
  }
`;

export function createContactShade(parent) {
  const material = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      strength: { value: CONTACT_STRENGTH },
      spread: { value: CONTACT_SPREAD },
      feather: { value: CONTACT_FEATHER },
      capStretch: { value: capStretch(CAP_SHADE) },
    },
    // dst = dst × srcColor; the alpha already drawn is left alone
    blending: CustomBlending,
    blendEquation: AddEquation,
    blendSrc: ZeroFactor,
    blendDst: SrcColorFactor,
    blendEquationAlpha: AddEquation,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: OneFactor,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });

  let mesh = null;
  // The shades as last set, and how far each spreads
  let last = [];
  let spread = CONTACT_SPREAD;
  // CAP_SHADE's share, as last set
  let capShare = CAP_SHADE;
  const matrix = new Matrix4();
  const position = new Vector3();
  const quaternion = new Quaternion();
  const scale = new Vector3();
  const Y = new Vector3(0, 1, 0);

  const remove = () => {
    if (mesh) {
      parent.remove(mesh);
      mesh.dispose();
      mesh.geometry.dispose();
      mesh = null;
    }
  };

  // Makes a mesh with room for `count` shades, keeping the one there if it
  // has room. It grows in powers of two, so a piece more is seldom a rebuild.
  const reserve = (count) => {
    if (mesh && mesh.userData.capacity >= count) {
      return;
    }
    const capacity = Math.pow(2, Math.ceil(Math.log2(count)));
    remove();
    const geometry = flatPlane(1, 1);
    geometry.setAttribute(
      "footprint",
      new InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
    );
    geometry.setAttribute(
      "under",
      new InstancedBufferAttribute(new Float32Array(capacity), 1)
    );
    mesh = new InstancedMesh(geometry, material, capacity);
    mesh.userData.capacity = capacity;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    // After the opaque meshes, so there is something to darken, and the
    // board marks (0.5, counts.js) that lie on them; before the see-through
    // pieces (1 and 1.5, scene.js), so they darken what shows through them
    mesh.renderOrder = 0.75;
    parent.add(mesh);
  };
  // There from the first, with nothing to draw, so that its program is
  // made with the scene's others (precompile, and behind the first frame)
  // and not in the frame that first shows a piece
  reserve(1);
  mesh.count = 0;
  mesh.visible = false;

  return {
    // `shades` from layout.contactShades
    set(shades) {
      last = shades;
      if (!shades.length) {
        if (mesh) {
          mesh.count = 0;
          mesh.visible = false;
        }
        return;
      }
      reserve(shades.length);
      const footprint = mesh.geometry.getAttribute("footprint");
      const under = mesh.geometry.getAttribute("under");
      shades.forEach((shade, i) => {
        position.set(shade.x, shade.y, shade.z);
        quaternion.setFromAxisAngle(Y, shade.yaw || 0);
        scale.set(shade.width + 2 * spread, 1, shade.depth + 2 * spread);
        mesh.setMatrixAt(i, matrix.compose(position, quaternion, scale));
        const opacity = shade.opacity === undefined ? 1 : shade.opacity;
        footprint.setXYZW(
          i,
          shade.width / 2,
          shade.depth / 2,
          shade.radius,
          opacity
        );
        under.setX(i, shade.under === undefined ? opacity : shade.under);
      });
      footprint.needsUpdate = true;
      under.needsUpdate = true;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.count = shades.length;
      mesh.visible = true;
    },

    // How dark the shades are, how far they spread and how soft their edge
    // is (CONTACT_STRENGTH, CONTACT_SPREAD and CONTACT_FEATHER by default),
    // and how far a capstone's is measured as a flat's (CAP_SHADE), and
    // what they are now
    setLook({
      strength = CONTACT_STRENGTH,
      spread: next = CONTACT_SPREAD,
      feather = CONTACT_FEATHER,
      cap = CAP_SHADE,
    }) {
      material.uniforms.strength.value = strength;
      material.uniforms.spread.value = next;
      material.uniforms.feather.value = feather;
      material.uniforms.capStretch.value = capStretch(cap);
      capShare = Math.min(Math.max(cap, 0), 1);
      if (next !== spread) {
        spread = next;
        this.set(last);
      }
    },
    look() {
      return {
        strength: material.uniforms.strength.value,
        spread: material.uniforms.spread.value,
        feather: material.uniforms.feather.value,
        cap: capShare,
      };
    },

    // The shades drawn
    count() {
      return mesh && mesh.visible ? mesh.count : 0;
    },

    dispose() {
      remove();
      material.dispose();
    },
  };
}
