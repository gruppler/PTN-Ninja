// three.js: a Quality tier (utils/quality.js QUALITY's) applied to the
// scene: the drawing buffer's resolution, the lamps' shadow maps, how many
// octaves the textures add up and whether the sheen's and clearcoat's
// layers are compiled in; the programs a tier needs, compiled before they
// are drawn; the moving frames' timing, which Auto judges; and the fill
// lamps' maps, left as they are while pieces move, for the developer.
import {
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Mesh,
  Vector4,
  WebGLRenderTarget,
} from "three";
import { QUALITY } from "../utils/quality";
import {
  glassBackMaterial,
  glassMaterial,
  hookGeometry,
  hookMaterial,
  standInMaterial,
} from "./glass";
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

// The programs `tier` needs, compiled while the scene goes on drawing at the
// tier in use (renderer.compileAsync: off the page's thread where the
// browser has KHR_parallel_shader_compile). Compiled for copies of the
// materials at `tier`, never the scene's own, which stay as they are drawn:
// a copy of each of `variants`' (precompile's) materials, and of each of
// `surfaces` on every mesh of `scene` that has one; and, as the shadow maps
// draw them (into a render target), of the variants' depth materials. (Not
// the VSM blur's two small programs at High's samples, which three.js makes
// from its own copy of their shaders, and so compiles as the tier is
// applied.) A copy whose shader and settings are alike shares its program
// with the material it copies, which takes it when the tier is applied.
// Returns { fresh (whether any program had to be made), ready (resolves once
// they can be drawn without waiting), dispose (lets the copies go: after the
// tier is applied, which then holds their programs, or in its place) }.
export function compileTier(
  renderer,
  scene,
  camera,
  { tier, variants = [], surfaces = [] }
) {
  const quality = QUALITY[tier] || QUALITY.medium;
  const detail = { octaves: quality.octaves, layers: quality.layers };
  const copies = new Map();
  const others = [];
  const copy = (material) => {
    // (not its userData through JSON, as clone would: its uniforms hold
    // textures)
    const userData = material.userData;
    material.userData = {};
    let made;
    try {
      made = material.clone();
    } finally {
      material.userData = userData;
    }
    made.userData = { ...userData };
    // (clone sets three.js's own defines, and leaves out the shader's
    // changes, which are its program's key too)
    made.defines = { ...material.defines };
    made.onBeforeCompile = material.onBeforeCompile;
    setMaterialDetail(made, detail);
    return made;
  };
  const copyOf = (material) => {
    if (!copies.has(material)) {
      copies.set(material, copy(material));
    }
    return copies.get(material);
  };
  const group = new Group();
  const meshes = [];
  const add = (mesh, color) => {
    if (color) {
      mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(3), 3);
    }
    meshes.push(mesh);
    group.add(mesh);
  };
  variants.forEach(({ material, geometry, color }) =>
    add(new InstancedMesh(geometry, copyOf(material), 1), color)
  );
  const textured = new Set(surfaces);
  scene.traverse((object) => {
    if (!object.isMesh || !textured.has(object.material)) return;
    if (object.isInstancedMesh) {
      add(
        new InstancedMesh(object.geometry, copyOf(object.material), 1),
        object.instanceColor !== null
      );
    } else {
      add(new Mesh(object.geometry, copyOf(object.material)));
    }
  });
  // The shadow maps' pass: each variant's depth material as it draws it
  // (VSM: on its material's side)
  const pass = new Group();
  variants.forEach(({ material, geometry, color, castShadow, depth }) => {
    if (!castShadow || !depth) return;
    const made = copy(depth);
    made.side =
      material.shadowSide !== null ? material.shadowSide : material.side;
    others.push(made);
    const mesh = new InstancedMesh(geometry, made, 1);
    if (color) {
      mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(3), 3);
    }
    meshes.push(mesh);
    pass.add(mesh);
  });
  const dispose = () => {
    meshes.forEach((mesh) => mesh.isInstancedMesh && mesh.dispose());
    copies.forEach((made) => made.dispose());
    others.forEach((made) => made.dispose());
  };
  const programs = () =>
    renderer.info.programs ? renderer.info.programs.length : 0;
  const before = programs();
  let ready;
  const target = renderer.getRenderTarget();
  const into = new WebGLRenderTarget(1, 1);
  try {
    // (the scene's lamps, which the programs are made for)
    const drawn = renderer.compileAsync(group, camera, scene);
    // (into a render target, as the shadow maps are drawn)
    renderer.setRenderTarget(into);
    const shadows = renderer.compileAsync(pass, camera, scene);
    ready = Promise.all([drawn, shadows]);
  } catch (error) {
    dispose();
    throw error;
  } finally {
    renderer.setRenderTarget(target);
    into.dispose();
  }
  return { fresh: programs() > before, ready, dispose };
}

// How long (ms) a tier's programs may compile before the spinner shows,
// and before the switch stops waiting for them and applies the tier at once
// (behind the spinner, which shows by then)
export const SPINNER_AFTER = 150;
export const COMPILE_TIMEOUT = 5000;

// Changes of the Quality tier, each applied where it can't be seen or felt:
// `want(tier)` asks for one, the latest taking over from any before it
// (and none if it is the tier in use). It waits for the scene to be at rest
// (`atRest()`), then compiles the tier's programs (`compile(tier)`,
// compileTier's, or null) while the scene goes on drawing at the tier in
// use; once they are ready and the scene is at rest, `apply(tier)` draws it,
// in one task. A move that starts meanwhile is drawn at the tier in use,
// and the tier is applied when it is at rest again: at the first rest after
// the programs are ready, however short, since `settled()` (said as the
// scene settles) applies it before anything that comes after. The spinner
// (`onCompiling(true)`, then false) shows only once a compile has gone on
// for SPINNER_AFTER; where programs compile on the page's thread
// (`parallel()` false), the first use of new ones does, so the spinner is
// painted before that; never for programs already made. `cancel()` drops a
// change waiting (the scene lost, left or let go); `pending()` says if one
// is.
export function createTierChange({
  inUse,
  atRest,
  compile,
  parallel,
  apply,
  onCompiling,
}) {
  let job = null;
  let spinning = false;
  let frame = null;
  const spin = (on) => {
    if (spinning !== on) {
      spinning = on;
      onCompiling(on);
    }
  };
  const drop = () => {
    if (job && job.compiled) {
      job.compiled.dispose();
    }
    job = null;
  };
  const swap = () => {
    const { tier, compiled } = job;
    job = null;
    try {
      apply(tier);
    } finally {
      if (compiled) compiled.dispose();
      spin(false);
    }
  };
  // `tick`: from an animation frame, which a spinner shown before a
  // compile on the page's thread waits two of, to be painted
  const step = (tick = false) => {
    if (!job) {
      spin(false);
      return;
    }
    const now = performance.now();
    if (job.phase === "waiting") {
      if (!atRest()) return;
      try {
        job.compiled = compile(job.tier);
      } catch (error) {
        console.warn(error);
        job.compiled = null;
      }
      job.start = now;
      if (!job.compiled || !job.compiled.fresh) {
        job.phase = "ready";
      } else if (!parallel()) {
        job.phase = "painting";
        job.frames = 0;
        spin(true);
        return;
      } else {
        job.phase = "compiling";
        const mine = job;
        mine.compiled.ready.then(() => {
          if (job === mine && mine.phase === "compiling") {
            mine.phase = "ready";
            step();
          }
        });
      }
    }
    if (job.phase === "compiling") {
      const waited = now - job.start;
      if (waited < COMPILE_TIMEOUT) {
        if (waited >= SPINNER_AFTER) spin(true);
        return;
      }
      // Taking too long: compiled as it is applied, behind the spinner
      job.phase = "ready";
      job.painted = true;
    }
    if (job.phase === "painting") {
      if (tick) job.frames++;
      if (job.frames < 2) return;
      job.phase = "ready";
      job.painted = true;
    }
    if (!atRest()) {
      // The programs are ready: the spinner goes, unless they are compiled
      // as the tier is applied
      if (!job.painted) spin(false);
      return;
    }
    swap();
  };
  const loop = () => {
    frame = null;
    step(true);
    if (job) frame = requestAnimationFrame(loop);
  };
  const run = () => {
    step();
    if (job && frame === null) frame = requestAnimationFrame(loop);
  };
  return {
    want(tier) {
      if (job && job.tier === tier) return;
      drop();
      if (tier !== inUse()) {
        job = { tier, phase: "waiting", painted: false };
      }
      run();
    },
    settled() {
      if (job) Promise.resolve().then(run);
    },
    cancel() {
      drop();
      if (frame !== null) {
        cancelAnimationFrame(frame);
        frame = null;
      }
      spin(false);
    },
    pending: () => job !== null,
  };
}

// Stand-ins for every way a piece is drawn, for precompile: for a flat (and
// wall) and a capstone, its material opaque and see-through (the latter
// with its see-through shadow), its near surfaces, solid and faded, its
// faded twin, and a flat's inner sides, each with the instance colours and
// shadows the scene's own meshes have. Programs are shared by materials
// whose shaders and settings are alike, so the stand-ins' programs are the
// scene's pieces'; they are kept as long as the scene, so that those
// programs are never let go of while it lasts. `flat`, `cap` and
// `flatSides` are the pieces' geometries; `stack`, `edgeBand` and `glass`
// the uniforms every piece material shares; `noShadow` what a piece that
// casts no shadow draws into the shadow maps. And for each glass mode
// (QUALITY's `glass`, glass.js), what else it draws: at "fake", a glass
// piece's material, its far faces and its stand-in; at "screen", those and
// the frame copy's hook. Returns { variants (precompile's, every tier's),
// glass ({ fake, screen }: the variants a tier at that mode adds),
// variantsAt (tier): those a tier needs, materials (for applyTier),
// dispose }.
export function pieceVariants({
  flat,
  cap,
  flatSides,
  stack,
  edgeBand,
  glass = {},
  noShadow,
}) {
  const materials = [];
  const geometries = [];
  const variants = [];
  const glassVariants = { fake: [], screen: [] };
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
          glass,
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
    const seeThroughDepth = keep(seeThroughShadowMaterial(seeThrough));
    const faded = keep(fadedPieceMaterial(opaque));
    const geometry = geometryOf(base);
    const piece = { geometry, color: true, castShadow: true };
    variants.push(
      { ...piece, material: opaque, receiveShadow: true },
      {
        ...piece,
        material: seeThrough,
        receiveShadow: true,
        depth: seeThroughDepth,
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
    const standIn = keep(standInMaterial());
    ["fake", "screen"].forEach((mode) =>
      glassVariants[mode].push(
        {
          ...piece,
          material: keep(glassMaterial(seeThrough, mode)),
          receiveShadow: true,
          depth: seeThroughDepth,
        },
        {
          geometry,
          color: true,
          material: keep(glassBackMaterial(seeThrough, mode)),
          receiveShadow: true,
          depth: noShadow,
        },
        {
          ...piece,
          material: standIn,
          depth: seeThroughDepth,
        }
      )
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
  const hook = hookGeometry();
  geometries.push(hook);
  glassVariants.screen.push({ geometry: hook, material: keep(hookMaterial()) });
  return {
    variants,
    glass: glassVariants,
    variantsAt: (tier) => [
      ...variants,
      ...(glassVariants[(QUALITY[tier] || QUALITY.medium).glass] || []),
    ],
    materials,
    dispose() {
      materials.forEach((material) => material.dispose());
      geometries.forEach((geometry) =>
        geometry === hook ? hook.dispose() : freeInstancedGeometry(geometry)
      );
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
