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
  GLASS_FAR,
  GLASS_FAR_SIDE,
  glassMaterial,
  glassPatchMaterial,
  hookGeometry,
  hookMaterial,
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
// `pieces` and `surfaces` (lists) at the tier's octaves, layers and bump:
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
  const detail = {
    octaves: quality.octaves,
    layers: quality.layers,
    fineBump: quality.fineBump,
  };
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
  const detail = {
    octaves: quality.octaves,
    layers: quality.layers,
    fineBump: quality.fineBump,
  };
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
// and before the switch stops waiting for them (and compiles them as it
// applies the tier, as it would without parallel compiles)
export const SPINNER_AFTER = 150;
export const COMPILE_TIMEOUT = 5000;
// How long (ms) the scene must have been quiet (tierChange's `quiet`) for a
// tier to be applied; and how long a change may wait for that, where its
// programs are ready, before it takes any rest instead
export const QUIET_MS = 300;
export const STARVE_MS = 10000;

// Changes of the Quality tier, each applied where it can't be seen or felt:
// `want(tier)` asks for one, the latest taking over from any before it
// (and none if it is the tier in use).
//
// The scene is free when it is at rest (`atRest()`: nothing animates,
// waits to, or drives the view) and the user is doing nothing with it
// (`busy()` false: no drag, zoom, resize or scrubbing, no hotkey or slider
// held); quiet when it is free and not stepping through the game either
// (`stepping()` false: no Play, no Backward or Forward held); and at a
// quiet rest once it has been quiet for QUIET_MS. Nothing is done in a
// frame: a task after the frame (and, in a rest, after the rest's first
// frame has been presented) looks again and acts.
//
// With parallel compiles (`parallel()`), the tier's programs are compiled
// (`compile(tier)`, compileTier's, or null) at the first rest the user is
// doing nothing in (free), while the scene goes on drawing at the tier in
// use, and the tier is applied (`apply(tier)`, in one task) at the first
// quiet rest once they are ready; or, after STARVE_MS of waiting (Play, or
// steps that never pause long enough), at the first free rest of any
// length. The spinner (`onCompiling(true)`, then false) shows once a
// compile has gone on for SPINNER_AFTER, at a quiet rest only.
//
// Without them (`parallel()` false), compiling holds up the page's thread:
// nothing is done before a quiet rest, where the spinner is shown and
// painted (two frames) before the tier is compiled and applied, in one
// task; a rest that ends meanwhile takes the spinner away, and the next
// quiet rest starts again. Never the spinner for a tier compiled before
// (one applied, or in use when a change was asked for), whose programs
// three.js keeps with the materials: compiled and applied at once.
//
// `settled()` is said as the scene settles (which a quiet rest starts
// from); `cancel()` drops a change waiting (the scene lost, left or let
// go); `forget()` counts no tier as compiled before (the materials made
// anew: a theme or materials given, a context restored); `pending()` says
// if one is. For tests, `useClock(now)` times all of it by `now()` in place
// of performance.now (null: by that again).
export function createTierChange({
  inUse,
  atRest,
  busy = () => false,
  stepping = () => false,
  compile,
  parallel,
  apply,
  onCompiling,
}) {
  let job = null;
  // The tiers whose programs have been compiled
  const known = new Set();
  let spinning = false;
  let frame = null;
  let task = null;
  let clock = null;
  const now = () => (clock ? clock() : performance.now());
  // Since when the scene has been quiet (as last looked), or null
  let quietSince = null;
  // Whether a frame has been presented since the rest began, and the frame
  // asked for to say so
  let landed = false;
  let mark = null;
  const unland = () => {
    landed = false;
    if (mark !== null) {
      cancelAnimationFrame(mark);
      mark = null;
    }
  };
  // (a frame asked for now comes after the one being drawn, or last
  // drawn, has been presented)
  const land = () => {
    if (landed || mark !== null) return;
    mark = requestAnimationFrame(() => {
      mark = null;
      landed = true;
    });
  };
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
    spin(false);
  };
  const swap = () => {
    const { tier, compiled } = job;
    job = null;
    known.add(tier);
    try {
      apply(tier);
    } finally {
      if (compiled) compiled.dispose();
      spin(false);
    }
  };
  const start = (t) => {
    job.started = true;
    let compiled = null;
    try {
      compiled = compile(job.tier);
    } catch (error) {
      console.warn(error);
    }
    job.compiled = compiled;
    if (compiled && !compiled.fresh) {
      job.phase = "ready";
    } else if (!compiled || !parallel()) {
      // Compiled as it is applied
      job.phase = "sync";
    } else {
      job.phase = "compiling";
      job.start = t;
      const mine = job;
      compiled.ready.then(() => {
        if (job === mine && mine.phase === "compiling") {
          mine.phase = "ready";
        }
      });
    }
  };
  // In a task after a frame: looks, and acts
  const step = () => {
    task = null;
    if (!job) {
      spin(false);
      return;
    }
    const t = now();
    const free = atRest() && !busy();
    const still = free && !stepping();
    if (free) {
      land();
    } else {
      unland();
    }
    if (!still) {
      quietSince = null;
    } else if (quietSince === null) {
      quietSince = t;
    }
    const quiet = still && landed && t - quietSince >= QUIET_MS;
    const starved = free && landed && parallel() && t - job.since >= STARVE_MS;
    if (job.phase === "waiting") {
      if (!(parallel() ? free && landed : quiet)) return;
      if (parallel() || known.has(job.tier)) {
        start(t);
      } else {
        // Compiled behind the spinner, once it has been painted
        job.phase = "sync";
      }
    }
    if (job.phase === "compiling") {
      const waited = t - job.start;
      if (waited < COMPILE_TIMEOUT) {
        // (not over a board that moves, or that the user is moving)
        if (!still) spin(false);
        else if (quiet && waited >= SPINNER_AFTER) spin(true);
        return;
      }
      // Taking too long: compiled as it is applied
      job.phase = "sync";
    }
    if (job.phase === "ready") {
      if (quiet || starved) {
        swap();
      } else {
        spin(false);
      }
      return;
    }
    if (job.phase === "sync") {
      if (!quiet) {
        spin(false);
        return;
      }
      job.phase = "painting";
      job.frames = 0;
      spin(true);
      return;
    }
    // Painting the spinner: once it has been, if still quiet, compiled (if
    // it isn't yet) and applied
    if (!quiet) {
      job.phase = job.started ? "sync" : "waiting";
      spin(false);
      return;
    }
    if (job.frames < 2) return;
    if (!job.started) start(t);
    swap();
  };
  const loop = () => {
    frame = null;
    if (!job) return;
    if (job.phase === "painting") job.frames++;
    if (task === null) task = setTimeout(step, 0);
    frame = requestAnimationFrame(loop);
  };
  const stop = () => {
    if (frame !== null) {
      cancelAnimationFrame(frame);
      frame = null;
    }
    if (task !== null) {
      clearTimeout(task);
      task = null;
    }
    unland();
  };
  return {
    want(tier) {
      if (job && job.tier === tier) return;
      drop();
      if (tier === inUse()) {
        stop();
        return;
      }
      known.add(inUse());
      job = {
        tier,
        phase: "waiting",
        since: now(),
        compiled: null,
        started: false,
      };
      quietSince = null;
      unland();
      if (frame === null) frame = requestAnimationFrame(loop);
    },
    settled() {
      quietSince = null;
      unland();
    },
    cancel() {
      drop();
      stop();
    },
    forget() {
      known.clear();
    },
    pending: () => job !== null,
    useClock(next) {
      clock = next || null;
    },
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
// `flatSides` are the pieces' geometries; `stack`, `edgeBand`, `glass` and
// `look` the uniforms every piece material shares; `noShadow` what a piece that
// casts no shadow draws into the shadow maps. And for each glass mode
// (QUALITY's `glass`, glass.js), what else it draws: at "fake", a glass
// piece's material, its far glass and its far side (as the
// shadow maps draw them too: under VSM, all that takes shadows); at
// "screen", those, its patch and the frame copy's hook. (Not the places of
// the nearest glass, drawn from a scene of their own: glass.js
// createGlassIds compile.) Returns {
// variants (precompile's, every tier's), glass
// ({ fake, screen }: the variants a tier at that mode adds),
// variantsAt (tier): those a tier needs, materials (for applyTier),
// dispose }.
export function pieceVariants({
  flat,
  cap,
  flatSides,
  stack,
  edgeBand,
  glass = {},
  look,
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
      aGlassStack: new InstancedBufferAttribute(new Float32Array(2), 2),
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
          look,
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
    const fake = [
      {
        ...piece,
        material: keep(glassMaterial(seeThrough)),
        receiveShadow: true,
        depth: seeThroughDepth,
      },
      // (its far glass, glass.js GLASS_FAR: its program the glass's, but
      // its depth that of a piece that casts no shadow)
      {
        geometry,
        color: true,
        material: keep(glassMaterial(seeThrough, GLASS_FAR)),
        receiveShadow: true,
        depth: noShadow,
      },
      // (its far side, glass.js GLASS_FAR_SIDE: back faces. The shadow
      // maps draw it with `noShadow` turned to its side, and three.js
      // makes that material's program anew only as the next mesh it draws
      // has instance colours where the last had none, or the reverse,
      // with the side it has then. So a faded piece is drawn once more
      // before it, without them: the far side is then drawn as in a scene
      // where a faded mesh comes before a glass mesh's far side.)
      { geometry, material: faded, receiveShadow: true, depth: noShadow },
      {
        geometry,
        color: true,
        material: keep(glassMaterial(seeThrough, GLASS_FAR_SIDE)),
        receiveShadow: true,
        depth: noShadow,
      },
    ];
    glassVariants.fake.push(...fake);
    glassVariants.screen.push(...fake, {
      geometry,
      color: true,
      material: keep(glassPatchMaterial(seeThrough)),
    });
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
  glassVariants.screen.push({
    geometry: hook,
    material: keep(hookMaterial()),
  });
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

// The last ≤ 60 frame intervals (ms) drawn while pieces moved: `begin(now)`
// as pieces start to move, and `frame(now, moving)` for each frame drawn,
// at `now` in real milliseconds (not the scene's clock, which Animation
// Speed and slow motion scale). An interval is taken between two frames in
// a row that both moved, and up to the frame that ends a move (the first
// that doesn't): from the last frame that moved, or, where none did, from
// the move's start. So a device that draws a whole move in one frame is
// timed too. `clear()` forgets them.
export const FRAME_INTERVALS = 60;
export function createFrameTimer() {
  // The last frame that moved, and the start of a move no frame has yet
  let last = null;
  let began = null;
  let list = [];
  const take = (interval) => {
    list.push(interval);
    if (list.length > FRAME_INTERVALS) {
      list = list.slice(-FRAME_INTERVALS);
    }
  };
  return {
    begin(now) {
      if (last === null && began === null) began = now;
    },
    frame(now, moving) {
      if (last !== null) {
        take(now - last);
      } else if (began !== null && !moving) {
        take(now - began);
      }
      began = null;
      last = moving ? now : null;
    },
    intervals: () => [...list],
    clear() {
      list = [];
      last = null;
      began = null;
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
