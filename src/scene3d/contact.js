// three.js: the contact shade, which darkens what a piece stands on right
// where it touches it. One instanced decal for every resting piece: a rounded
// rectangle the size of the piece's footprint that fades to nothing
// CONTACT_SPREAD beyond its edge. It multiplies the colour already drawn, so
// it only darkens and never tints. A shade under a piece of the same
// footprint is hidden by that piece, and a shade on a piece stops at that
// piece's edge rather than spreading into the air beside it.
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
import { flatPlane } from "./geometry";

// How much darker the footprint's edge is drawn: the blend multiplies the
// sRGB-encoded values in the framebuffer by one minus this. It is meant to be
// about as subtle as the 2D board's drop shadow under a piece: Craig found
// 0.55 over 0.12 of a square much too dark, 0.28, 0.2 and 0.1 over 0.08
// still too dark, and the lamps' shadow alone too pale.
export const CONTACT_STRENGTH = 0.07;
// Squares from the edge to nothing
export const CONTACT_SPREAD = 0.08;

// What nothing below a piece limits a shade to: far more than any spread
const UNSUPPORTED = 1000;

// The distance from a rounded rectangle centered on the origin, with these
// half sizes and corner radius, negative inside it
const ROUNDED_RECT = /* glsl */ `
  float roundedRect(vec2 p, vec2 extent, float radius) {
    vec2 q = abs(p) - (extent - radius);
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
  }
`;

const vertexShader = /* glsl */ `
  attribute vec3 footprint;
  attribute vec4 support;
  uniform float spread;
  varying vec2 local;
  varying vec2 offset;
  varying vec3 shape;
  varying vec3 below;
  void main() {
    // The unit plane runs from -0.5 to 0.5; the instance's scale stretches it
    // over the footprint and the spread on every side
    local = position.xz * 2.0 * (footprint.xy + spread);
    // The same point in the frame of the piece below, turned by its yaw
    vec4 world = instanceMatrix * vec4(position, 1.0);
    vec2 o = world.xz - instanceMatrix[3].xz;
    float c = cos(support.w);
    float s = sin(support.w);
    offset = vec2(o.x * c - o.y * s, o.x * s + o.y * c);
    shape = footprint;
    below = support.xyz;
    gl_Position = projectionMatrix * modelViewMatrix * world;
  }
`;

const fragmentShader = /* glsl */ `
  uniform float strength;
  uniform float spread;
  varying vec2 local;
  varying vec2 offset;
  varying vec3 shape;
  varying vec3 below;
  ${ROUNDED_RECT}
  void main() {
    float d = roundedRect(local, shape.xy, shape.z);
    float shade = 1.0 - strength * (1.0 - smoothstep(0.0, spread, d));
    // Nothing past the edge of the piece below
    if (roundedRect(offset, below.xy, below.z) > 0.0) {
      shade = 1.0;
    }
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
    [
      ["footprint", 3],
      ["support", 4],
    ].forEach(([name, size]) =>
      geometry.setAttribute(
        name,
        new InstancedBufferAttribute(new Float32Array(capacity * size), size)
      )
    );
    mesh = new InstancedMesh(geometry, material, capacity);
    mesh.userData.capacity = capacity;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    // After the opaque meshes, so there is something to darken
    mesh.renderOrder = 1;
    parent.add(mesh);
  };

  return {
    // `shades` from layout.contactShades; a support may have a `yaw`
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
      const support = mesh.geometry.getAttribute("support");
      shades.forEach((shade, i) => {
        position.set(shade.x, shade.y, shade.z);
        quaternion.setFromAxisAngle(Y, shade.yaw || 0);
        scale.set(shade.width + 2 * spread, 1, shade.depth + 2 * spread);
        mesh.setMatrixAt(i, matrix.compose(position, quaternion, scale));
        footprint.setXYZ(i, shade.width / 2, shade.depth / 2, shade.radius);
        const below = shade.support;
        if (below) {
          support.setXYZW(
            i,
            below.width / 2,
            below.depth / 2,
            below.radius,
            below.yaw || 0
          );
        } else {
          support.setXYZW(i, UNSUPPORTED, UNSUPPORTED, 0, 0);
        }
      });
      footprint.needsUpdate = true;
      support.needsUpdate = true;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.count = shades.length;
      mesh.visible = true;
    },

    // How dark the shades are and how far they spread (CONTACT_STRENGTH and
    // CONTACT_SPREAD by default), and what they are now
    setLook({ strength = CONTACT_STRENGTH, spread: next = CONTACT_SPREAD }) {
      material.uniforms.strength.value = strength;
      material.uniforms.spread.value = next;
      if (next !== spread) {
        spread = next;
        this.set(last);
      }
    },
    look() {
      return {
        strength: material.uniforms.strength.value,
        spread: material.uniforms.spread.value,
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
