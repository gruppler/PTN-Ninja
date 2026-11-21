// three.js: a Quality tier (utils/quality.js QUALITY's) applied to the
// scene: the drawing buffer's resolution, the lamps' shadow maps, how many
// octaves the textures add up and whether the sheen's and clearcoat's
// layers are compiled in; the programs a tier needs, compiled before they
// are drawn; the moving frames' timing, which Auto judges; and the fill
// lamps' maps, left as they are while pieces move, for the developer.
import { Group, InstancedBufferAttribute, InstancedMesh, Vector4 } from "three";
import { QUALITY } from "../utils/quality";
import { freezeLamps, setShadowSize } from "./lights";
import {
  fadedPieceMaterial,
  freeInstancedGeometry,
  innerSideMaterial,
  instancedGeometry,
  nearSurfaceMaterial,
  pieceMaterial,
  seeThroughShadowMaterial,
  setMaterialDetail,
  setPieceColors,
} from "./materials";

// The shadow map size at which the tuning's softness (lights.js
// SHADOW_RADIUS, the tuning panel's shadowRadius) is in texels of the key
// lamp's map: Medium's. Every tier blurs its maps by the softness times its
// map size over this, so that its shadows are as soft in the scene.
export const SOFTNESS_SIZE = 1024;

// Every lamp's map size and shadow.radius for a tier: radius = the tuning
// softness × shadowSize / SOFTNESS_SIZE, so softness in the scene does not
// change with the tier (lights.js SHADOW_RADIUS 4 is Medium's); blurSamples
// from the scaled radius. With it, the renderer's pixel ratio (the tier's
// cap on the device's, or `pixelRatio` where given), and every material of
// `pieces` and `surfaces` (lists) at the tier's octaves and layers:
// recompiled, if they change, as they are next drawn (or precompiled).
// `shadowSize`, where given, is the key lamp's map in place of the tier's
// (tests' cheap scenes): the blur is still the tier's. `lights` may be
// null, before there are any. Returns the tier's settings.
export function applyTier(
  tier,
  {
    renderer,
    lights,
    pieces = [],
    surfaces = [],
    softness,
    pixelRatio = null,
    shadowSize = null,
  }
) {
  const quality = QUALITY[tier] || QUALITY.medium;
  const ratio =
    pixelRatio === null
      ? Math.min(window.devicePixelRatio || 1, quality.pixelRatio)
      : pixelRatio;
  if (renderer && renderer.getPixelRatio() !== ratio) {
    renderer.setPixelRatio(ratio);
  }
  if (lights) {
    setShadowSize(
      lights,
      shadowSize === null ? quality.shadowSize : shadowSize,
      quality.shadowSize / SOFTNESS_SIZE,
      softness
    );
  }
  const detail = { octaves: quality.octaves, layers: quality.layers };
  [...pieces, ...surfaces].forEach((material) =>
    setMaterialDetail(material, detail)
  );
  return quality;
}

// Compiles, in the real scene with its lights (renderer.compile), every
// program a piece or surface can take at this tier: `variants` lists each
// way a piece can be drawn, { material, geometry, color, castShadow,
// receiveShadow, depth } (color: whether the mesh has instance colours;
// depth: its customDepthMaterial), one throwaway mesh per variant, and the
// surfaces are the scene's own. Then one frame of all of it is drawn into a
// single pixel, with the shadow maps, for the programs the shadow maps draw
// with and the canvas's own variants of the rest: whoever calls this draws
// the frame again at once (and the shadow maps with it), so that nothing of
// it is ever seen.
export function precompile(renderer, scene, camera, variants) {
  const group = new Group();
  const meshes = variants.map(
    ({ material, geometry, color, castShadow, receiveShadow, depth }) => {
      const mesh = new InstancedMesh(geometry, material, 1);
      if (color) {
        mesh.instanceColor = new InstancedBufferAttribute(
          new Float32Array(3),
          3
        );
      }
      mesh.castShadow = Boolean(castShadow);
      mesh.receiveShadow = Boolean(receiveShadow);
      if (depth) {
        mesh.customDepthMaterial = depth;
      }
      mesh.frustumCulled = false;
      group.add(mesh);
      return mesh;
    }
  );
  scene.add(group);
  const scissor = new Vector4();
  renderer.getScissor(scissor);
  const scissorTest = renderer.getScissorTest();
  const target = renderer.getRenderTarget();
  try {
    renderer.compile(scene, camera);
    renderer.setRenderTarget(null);
    renderer.setScissorTest(true);
    renderer.setScissor(0, 0, 1, 1);
    renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
  } finally {
    renderer.setScissor(scissor);
    renderer.setScissorTest(scissorTest);
    renderer.setRenderTarget(target);
    scene.remove(group);
    meshes.forEach((mesh) => mesh.dispose());
  }
}

// Stand-ins for every way a piece is drawn, for precompile: for a flat (and
// wall) and a capstone, its material opaque and see-through (the latter
// with its see-through shadow), its near surfaces, solid and faded, its
// faded twin, and a flat's inner sides, each with the instance colours and
// shadows the scene's own meshes have. Programs are shared by materials
// whose shaders and settings are alike, so the stand-ins' programs are the
// scene's pieces'; they are kept as long as the scene, so that those
// programs are never let go of while it lasts. `flat`, `cap` and
// `flatSides` are the pieces' geometries; `stack` and `edgeBand` the
// uniforms every piece material shares; `noShadow` what a piece that casts
// no shadow draws into the shadow maps. Returns { variants (precompile's),
// materials (for applyTier), dispose }.
export function pieceVariants({
  flat,
  cap,
  flatSides,
  stack,
  edgeBand,
  noShadow,
}) {
  const materials = [];
  const geometries = [];
  const variants = [];
  const keep = (material) => {
    materials.push(material);
    return material;
  };
  const geometryOf = (base) => {
    const geometry = instancedGeometry(base, {
      aPiece: new InstancedBufferAttribute(new Float32Array(3), 3),
    });
    geometries.push(geometry);
    return geometry;
  };
  [
    ["box", flat],
    ["cylinder", cap],
  ].forEach(([shape, base]) => {
    const make = () =>
      keep(
        pieceMaterial({
          color: "#808080",
          rim: "#808080",
          rimWidth: 0,
          shape,
          stack,
          edgeBand,
        })
      );
    const opaque = make();
    const seeThrough = make();
    setPieceColors(seeThrough, {
      color: "#808080",
      rim: "#808080",
      rimWidth: 0,
      alpha: { face: 0.5, edge: 0.5, rim: 0.5 },
    });
    const faded = keep(fadedPieceMaterial(opaque));
    const geometry = geometryOf(base);
    const piece = { geometry, color: true, castShadow: true };
    variants.push(
      { ...piece, material: opaque, receiveShadow: true },
      {
        ...piece,
        material: seeThrough,
        receiveShadow: true,
        depth: keep(seeThroughShadowMaterial(seeThrough)),
      },
      { geometry, color: true, material: keep(nearSurfaceMaterial(opaque)) },
      {
        geometry,
        material: faded,
        receiveShadow: true,
        depth: noShadow,
      },
      { geometry, material: keep(nearSurfaceMaterial(faded)) }
    );
    if (shape === "box") {
      variants.push({
        geometry: geometryOf(flatSides),
        color: true,
        material: keep(innerSideMaterial(opaque)),
        receiveShadow: true,
        depth: noShadow,
      });
    }
  });
  return {
    variants,
    materials,
    dispose() {
      materials.forEach((material) => material.dispose());
      geometries.forEach((geometry) => freeInstancedGeometry(geometry));
    },
  };
}

// The last ≤ 60 frame intervals (ms) drawn while pieces moved: `frame(now,
// moving)` for each frame drawn, at `now` in real milliseconds (not the
// scene's clock, which Animation Speed and slow motion scale); an interval
// is taken between two frames in a row that both moved. `clear()` forgets
// them.
export const FRAME_INTERVALS = 60;
export function createFrameTimer() {
  let last = null;
  let list = [];
  return {
    frame(now, moving) {
      if (!moving) {
        last = null;
        return;
      }
      if (last !== null) {
        list.push(now - last);
        if (list.length > FRAME_INTERVALS) {
          list = list.slice(-FRAME_INTERVALS);
        }
      }
      last = now;
    },
    intervals: () => [...list],
    clear() {
      list = [];
      last = null;
    },
  };
}

// Freezes the fill lamps' maps (shadow.autoUpdate false) while `frozen`, and
// asks one redraw (needsUpdate) when they thaw; returns whether they did.
// Never touches castShadow (a change of castShadow recompiles every lit
// program)
export function freezeFillShadows(lights, frozen) {
  return lights ? freezeLamps(lights, frozen) : false;
}
