// three.js: a Quality tier (utils/quality.js QUALITY's) applied to the
// scene: the drawing buffer's resolution, the lamps' shadow maps, how many
// octaves the textures add up and whether the sheen's and clearcoat's
// layers are compiled in; the programs a tier needs, compiled before they
// are drawn; the moving frames' timing, which Auto judges; and the fill
// lamps' maps, left as they are while pieces move, for the developer.
import {
  BackSide,
  DoubleSide,
  FrontSide,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Mesh,
  MeshDepthMaterial,
  Vector4,
  WebGLRenderTarget,
} from "three";
import { QUALITY } from "../utils/quality";
import {
  GLASS_TWIN,
  glassMaterial,
  glassPatchMaterial,
  glassSides,
  hookGeometry,
  hookMaterial,
} from "./glass";
import { castFront, freezeLamps, setShadowSize } from "./lights";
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
// lamp's map: Medium's. Every tier softens its shadows by the softness times
// its map size over this, so that they are as soft in the scene.
export const SOFTNESS_SIZE = 1024;

// Every lamp's map size and shadow.radius for a tier: radius = the tuning
// softness × shadowSize / SOFTNESS_SIZE, so softness in the scene does not
// change with the tier (lights.js SHADOW_RADIUS 4 is Medium's), and the
// shadow test's taps with it (lights.js pcfShadows). With it, the
// renderer's pixel ratio (the tier's cap on the device's, or `pixelRatio`
// where given), and every material of
// `pieces` and `surfaces` (lists) at the tier's octaves, layers and bump:
// recompiled, if they change, as they are next drawn (or precompiled).
// `shadowSize`, where given, is the key lamp's map in place of the tier's
// (tests' cheap scenes): the softness is still the tier's. `lights` may be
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
      castFront(mesh);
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

// A copy of `material` that three.js makes the same program for
const copyMaterial = (material) => {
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
  made.customProgramCacheKey = material.customProgramCacheKey;
  return made;
};

// The side three.js's PCF shadow maps draw a material's depth on (its
// WebGLShadowMap's), before the mesh's onBeforeShadow (lights.js castFront)
// has its say
const SHADOW_SIDE = {
  [FrontSide]: BackSide,
  [BackSide]: FrontSide,
  [DoubleSide]: DoubleSide,
};
// How often (ms) a compile under way is looked at, and for how long (ms)
// at most each look makes programs or reads them (a slice of the page's
// thread, between which it answers)
const READY_POLL_MS = 16;
const SLICE_MS = 20;
// A wait between frames (ms) that shows; and how many programs may compile
// at once at most
const SLOW_FRAME_MS = 100;
const MAX_AT_ONCE = 8;
// The layer (three.js's Layers) `warm` draws in, which nothing else uses
const WARM_LAYER = 31;
const NOTHING = () => {};
// What `warm` draws for the passes (prepareTier's warmPasses)
const PASSES = { passes: true };

// The programs `precompile` makes, made the same way but not waited for:
// with KHR_parallel_shader_compile, the browser compiles them off the page's
// thread, and `ready` resolves (true) once each of them can be drawn with
// at once, then (where they were) precompile and the frame after it draw
// with them, compiling nothing. Made in the real scene with its lights
// (renderer.compile), a few at a time (in slices of SLICE_MS), for the
// canvas: every mesh of `scene` and one mesh for each of `variants`; and as
// the shadow maps draw (into a render target): each mesh that casts a
// shadow, and each of the variants that does, with its depth material, or,
// where it has none, a material alike to three.js's own (which takes the
// program made for it). `extra()` makes any more and gives their materials
// (glass.js prepare: the places of the nearest glass). `before`, where
// given, { make, then }, goes first: the programs `make()` makes (it gives
// their materials), and `then()` once they are ready (scene.js: the
// environment, which every lit program is made for). Once all are ready,
// each is read as three.js reads it as it first draws with it (its
// uniforms, which wait for the browser's answer: never while a compile is
// under way, which the answer waits for), a few at a time. The programs a
// change made meanwhile asks for (a tier set, a theme given) are made too,
// before `ready`: the set is made again once all of it is ready, until it
// asks for nothing new. `onProgress(done, total)` is told the steps of
// the set (the meshes and variants, their shadows, `extra`) whose
// programs are ready, as that changes (while `before`'s compile, none done
// of one). With `split`, `ready` resolves once the programs a frame would
// draw with now are ready, and the rest are made behind it ("the
// background"), in `rank(object)` order (lowest first, the variants last),
// beginning none while `busy()` (the scene animates: a compile can hold up
// the page's frames), until `settled`; and none while a frame waits for
// what it asked for, which `wake()` asks for a frame for once it is made.
// Each thing they are made for is then drawn once, a frame at a time
// (`warm`, which `wake()` asks a frame for), before `settled`.
// `passes()` gives what a frame draws besides the scene, in a scene and
// target of its own (glass.js's places), each `{ object, compile }` (its
// programs made as that pass makes them): a frame waits for theirs too.
// `warmPasses`, where given, { materials (), draw () } draws theirs once:
// `materials()` gives the materials a pass draws with, and `draw()` draws
// each once, as precompile does, and gives those it drew.
// `delay` (ms, for tests only) holds each program "not ready" that long
// after it is first seen; `fail` (for tests only), "first" or
// "background" (or a function giving it, read as they are made), throws
// there. Returns { ready (→
// true, false once cancelled, or "failed"), settled (likewise, once the
// background is done), drawable (shown) (each frame: → { hold, hide }),
// canStart (objects) (whether a move drawing them may start), warm ()
// (each frame drawn, before it is: → whether the shadow maps were drawn),
// pause (), resume (), pending (), fresh (), cancel (stops looking: `ready`
// resolves false), dispose (lets the stand-ins go; after precompile, whose
// meshes then hold the programs, or after cancel) }.
export function prepareTier(
  renderer,
  scene,
  camera,
  {
    variants = [],
    extra = () => [],
    before = null,
    onProgress = () => {},
    split = false,
    busy = () => false,
    wake = () => {},
    passes = () => [],
    warmPasses = null,
    rank = () => 0,
    delay = 0,
    fail = null,
  }
) {
  const made = [];
  const meshes = [];
  const keep = (mesh, color) => {
    if (color) {
      mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(3), 3);
    }
    mesh.frustumCulled = false;
    meshes.push(mesh);
    return mesh;
  };
  // `compile` (for the canvas, or for a render target as the shadow maps)
  const into = new WebGLRenderTarget(1, 1);
  const compile = (object, shadows = false) => {
    const target = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(shadows ? into : null);
      return renderer.compile(object, camera, scene);
    } finally {
      renderer.setRenderTarget(target);
    }
  };
  // `object` drawn into the shadow maps, as three.js's WebGLShadowMap sets
  // it up: with its depth material, or one alike to three.js's own
  const shadows = new Map();
  const shadowOf = (object) => {
    const material = Array.isArray(object.material)
      ? object.material[0]
      : object.material;
    const kept = shadows.get(object);
    if (
      kept &&
      kept.material === material &&
      kept.depth === object.customDepthMaterial
    ) {
      return [kept.copy];
    }
    const copy = object.customDepthMaterial
      ? copyMaterial(object.customDepthMaterial)
      : new MeshDepthMaterial();
    made.push(copy);
    copy.visible = material.visible;
    copy.wireframe = material.wireframe;
    copy.side =
      material.shadowSide !== null
        ? material.shadowSide
        : SHADOW_SIDE[material.side];
    copy.alphaMap = material.alphaMap;
    copy.alphaTest =
      material.alphaToCoverage === true ? 0.5 : material.alphaTest;
    copy.map = material.map;
    copy.clipShadows = material.clipShadows;
    copy.clippingPlanes = material.clippingPlanes;
    copy.clipIntersection = material.clipIntersection;
    copy.displacementMap = material.displacementMap;
    copy.displacementScale = material.displacementScale;
    copy.displacementBias = material.displacementBias;
    object.onBeforeShadow(
      renderer,
      object,
      camera,
      camera,
      object.geometry,
      copy,
      null
    );
    shadows.set(object, {
      material,
      depth: object.customDepthMaterial,
      copy,
    });
    return compile(
      keep(
        object.isInstancedMesh
          ? new InstancedMesh(object.geometry, copy, 1)
          : new Mesh(object.geometry, copy),
        object.isInstancedMesh && object.instanceColor !== null
      ),
      true
    );
  };
  // Whether a frame draws `object`, as far as it can be told before: it and
  // all it lies in are visible, and, instanced, it has instances
  const drawn = (object) => {
    if (!(object.isMesh || object.isLine || object.isPoints)) return false;
    if (object.isInstancedMesh && object.count === 0) return false;
    for (let at = object; at; at = at.parent) {
      if (!at.visible) return false;
    }
    return true;
  };
  // The steps that make every program, each { run (giving the materials it
  // made them for), warm (what draws with them, for `warm`, or null) }: the
  // likeliest needed first (`rank`), the variants last
  const steps = (drawnOnly = false) => {
    const list = [];
    scene.traverse((object) => {
      if (
        drawnOnly
          ? drawn(object)
          : object.isMesh || object.isLine || object.isPoints
      ) {
        const at = drawnOnly ? 0 : rank(object);
        list.push({ at, run: () => compile(object), warm: object });
        if (object.isMesh && object.castShadow) {
          list.push({ at, run: () => shadowOf(object), warm: object });
        }
      }
    });
    (drawnOnly ? [] : variants).forEach(
      ({ material, geometry, color, castShadow, depth }) => {
        const mesh = keep(new InstancedMesh(geometry, material, 1), color);
        mesh.castShadow = Boolean(castShadow);
        castFront(mesh);
        if (depth) mesh.customDepthMaterial = depth;
        list.push({ at: Infinity, run: () => compile(mesh), warm: mesh });
        if (castShadow) {
          list.push({ at: Infinity, run: () => shadowOf(mesh), warm: mesh });
        }
      }
    );
    list.push({ at: -Infinity, run: extra, warm: warmPasses ? PASSES : null });
    return list
      .map((step, i) => ({ ...step, i }))
      .sort((a, b) => (a.at === b.at ? a.i - b.i : a.at < b.at ? -1 : 1))
      .map(({ run, warm }) => ({ run, warm }));
  };
  const programsOf = (materials) => {
    const programs = new Set();
    materials.forEach((material) => {
      const properties = renderer.properties.get(material);
      if (properties && properties.programs) {
        properties.programs.forEach((program) => programs.add(program));
      }
    });
    return programs;
  };
  // Whether three.js has let `program` go (deleted it: its material was
  // changed again before it was ready, and nothing else draws with it):
  // nothing waits for it, nor reads it
  const gone = (program) => program.program === undefined;
  // Whether `program` can be drawn with without waiting for its compile
  // (and, for tests, `delay` has passed since it was first seen)
  const seen = new Map();
  const isReady = (program) => {
    if (gone(program)) return true;
    if (!program.isReady()) return false;
    if (!delay) return true;
    if (!seen.has(program)) seen.set(program, performance.now());
    return performance.now() - seen.get(program) >= delay;
  };
  let stopped = false;
  let paused = false;
  let timer = null;
  let told = null;
  let finish;
  let finishAll;
  const ready = new Promise((resolve) => (finish = resolve));
  const settled = new Promise((resolve) => (finishAll = resolve));
  // Whether the first set is ready (split), and whether `ready` has
  // resolved; whether the last frame was held, or left anything out, for
  // want of programs (drawable); and whether a frame has been asked for
  // (`wake`) now that they are made, and not yet drawn: no more are begun
  // meanwhile, so that what it waits for is next
  let first = !split;
  let readied = false;
  let waiting = false;
  let woken = false;
  // Whether any program behind the first set had to be made
  let fresh = false;
  // What draws with the programs made behind the first frame, each to be
  // drawn once (`warm`), in the order they were made; the programs drawn
  // with so far (or by the frames: the first set's); and whether a frame
  // has been asked for to draw the next
  const toWarm = [];
  const warmed = new Set();
  let warmAsked = false;
  // The animation frames since the last was drawn once; and whether the
  // passes' were made in the first set
  let sinceWarm = Infinity;
  let firstPasses = false;
  // The programs of the steps with nothing of the scene's to draw (`extra`)
  // in the first set: the first frame need not draw them
  const unshown = new Set();
  // The programs a shadow `object` casts is drawn with
  const shadowPrograms = (object) => {
    const materials = [];
    object.traverse((it) => {
      const shadow = shadows.get(it);
      if (it.isMesh && it.castShadow && shadow) materials.push(shadow.copy);
    });
    return programsOf(materials);
  };
  // The programs drawing `object` uses: its own and all in it, for the
  // canvas and, where they cast one, for the shadow maps (PASSES: the
  // passes' own)
  const programsDrawnBy = (object) => {
    if (object === PASSES) return programsOf([...warmPasses.materials()]);
    const materials = [];
    object.traverse((it) => {
      if (!(it.isMesh || it.isLine || it.isPoints)) return;
      materials.push(
        ...(Array.isArray(it.material) ? it.material : [it.material])
      );
      const shadow = shadows.get(it);
      if (it.isMesh && it.castShadow && shadow) materials.push(shadow.copy);
    });
    return programsOf(materials);
  };
  // Whether something is still to be drawn once: what is first in line,
  // past what has nothing left to draw for the first time
  const drawnOnce = (object) =>
    [...programsDrawnBy(object)].every(
      (program) => gone(program) || warmed.has(program)
    );
  const warmable = () => {
    while (toWarm.length && drawnOnce(toWarm[0])) toWarm.shift();
    return toWarm.length > 0;
  };
  // (a variant's first, as soon as it is made: the pieces' looks no frame
  // has drawn yet, which can cost the most)
  const queueWarm = (object) => {
    if (toWarm.includes(object) || drawnOnce(object)) return;
    if (meshes.includes(object)) {
      const at = toWarm.findIndex((it) => !meshes.includes(it));
      toWarm.splice(at < 0 ? toWarm.length : at, 0, object);
    } else {
      toWarm.push(object);
    }
  };
  const end = (done) => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    timer = null;
    cancelAnimationFrame(frame);
    finish(done);
    finishAll(done);
  };
  // The programs read as they are first drawn with
  const read = new Set();
  // How many programs may compile at once: one, and more while the page
  // goes on drawing frames as they do. Some browsers (ANGLE on OpenGL)
  // compile on the thread that also puts the page on the screen, which
  // then shows nothing new until the compile is done: one at a time, it
  // shows a frame between any two programs.
  let limit = 1;
  // The longest time (ms) between two frames while programs compiled
  let gap = 0;
  let lastFrame = null;
  let frame = null;
  const tick = (now) => {
    if (lastFrame !== null) gap = Math.max(gap, now - lastFrame);
    lastFrame = now;
    sinceWarm++;
    frame = requestAnimationFrame(tick);
  };
  // A round: its steps left and their count, its programs, those still
  // compiling, and, once they are ready, `then`; `again` whether it makes
  // the set again to see that nothing new is asked for
  const roundOf = (list, then, again = false) => ({
    list,
    steps: list.length,
    programs: new Set(),
    pending: new Set(),
    since: null,
    then,
    again,
  });
  let round = before
    ? roundOf([{ run: before.make, warm: null }], before.then)
    : roundOf(steps(split), null);
  // The programs a frame or a move asked for (made by `need`), still
  // compiling
  const asked = new Set();
  // Whether anything still compiles (reading a program waits for all of it)
  const compiling = () => {
    asked.forEach((program) => isReady(program) && asked.delete(program));
    return round.pending.size + asked.size > 0;
  };
  const tell = () => {
    if (round.again || (split && first)) return;
    // (the environment's, first, as none done of what is to come)
    const done = round.then
      ? 0
      : round.steps - round.list.length - (round.pending.size ? 1 : 0);
    const total = round.then ? 1 : round.steps;
    if (!told || told.done !== done || told.total !== total) {
      told = { done, total };
      onProgress(done, total);
    }
  };
  const look = () => {
    timer = null;
    if (stopped || paused) return;
    try {
      const failing = typeof fail === "function" ? fail() : fail;
      if (failing && failing === (readied ? "background" : "first")) {
        throw new Error(`prepareTier: failed in the ${fail} set (a test's)`);
      }
      const begun = performance.now();
      const left = () => performance.now() - begun < SLICE_MS;
      round.pending.forEach((program) => {
        if (isReady(program)) round.pending.delete(program);
      });
      if (!round.pending.size && round.since !== null) {
        // (no frame missed while they compiled: more at once; behind the
        // first frame, one at a time, so that a move waits for one at most)
        limit = readied
          ? 1
          : gap < SLOW_FRAME_MS &&
            performance.now() - round.since > SLOW_FRAME_MS
          ? Math.min(limit * 2, MAX_AT_ONCE)
          : gap < SLOW_FRAME_MS
          ? limit
          : 1;
        round.since = null;
      }
      // A frame that waited has what it waited for: one more, to draw it
      // (nothing else may ask for one, at rest)
      if (waiting && !compiling()) {
        waiting = false;
        woken = true;
        wake();
      }
      // (behind the first frame, nothing new while the scene animates, nor
      // while a frame or a move waits for what it asked for)
      const held = () => waiting || woken || (readied && busy());
      while (
        round.list.length &&
        round.pending.size < (readied ? 1 : limit) &&
        !held() &&
        left()
      ) {
        const step = round.list.shift();
        const programs = programsOf(step.run());
        // (behind the first frame: drawn once each, by `warm`)
        if (readied && step.warm) queueWarm(step.warm);
        if (!readied && (!step.warm || step.warm === PASSES)) {
          programs.forEach((program) => unshown.add(program));
          if (step.warm === PASSES) firstPasses = true;
        }
        programs.forEach((program) => {
          if (round.programs.has(program)) return;
          round.programs.add(program);
          if (!isReady(program)) {
            round.pending.add(program);
            if (first && split) fresh = true;
            if (round.since === null) {
              round.since = performance.now();
              gap = 0;
              lastFrame = null;
            }
          }
        });
      }
      tell();
      // (a frame for the next to be drawn once, where none is under way)
      if (
        readied &&
        !warmAsked &&
        !held() &&
        !compiling() &&
        warmable() &&
        [...programsDrawnBy(toWarm[0])].every(isReady)
      ) {
        warmAsked = true;
        wake();
      }
      if (!round.list.length && !round.pending.size && !held()) {
        if (round.again && [...round.programs].every((p) => read.has(p))) {
          // (once what is left has been drawn once, and the frame after the
          // last of it has come: its cost is the background's)
          if (!warmable() && sinceWarm >= 2) {
            end(true);
            return;
          }
          timer = setTimeout(look, READY_POLL_MS);
          return;
        }
        const unread = [...round.programs].filter((p) => !read.has(p));
        while (unread.length && !compiling() && left()) {
          const program = unread.shift();
          read.add(program);
          if (!gone(program)) program.getUniforms();
        }
        if (!unread.length) {
          if (round.then) {
            round.then();
            round = roundOf(steps(!first), null);
          } else if (!first) {
            // The first set ready: the first frame may be drawn; the rest
            // go on behind it
            first = true;
            readied = true;
            // (the first frame draws these: what it shows, not the passes'
            // or `extra`'s, which it may not; those are drawn once behind it)
            round.programs.forEach(
              (program) => !unshown.has(program) && warmed.add(program)
            );
            if (firstPasses) queueWarm(PASSES);
            finish(true);
            round = roundOf(steps(), null);
          } else {
            // (once more after the last: whatever was changed meanwhile
            // asks for nothing new)
            round = roundOf(steps(), null, true);
          }
        }
      }
    } catch (error) {
      console.warn(error);
      end("failed");
      return;
    }
    timer = setTimeout(look, READY_POLL_MS);
  };
  frame = requestAnimationFrame(tick);
  look();
  // The programs `object` is drawn with, and its shadow: made now if they
  // are new (a material changed, a mesh drawn for the first time; a mesh not
  // shown yet, made as if it were)
  const need = (object, make = (it) => compile(it)) => {
    const programs = new Set();
    const take = (materials) =>
      materials.forEach((material) => {
        const properties = renderer.properties.get(material);
        if (properties && properties.currentProgram) {
          programs.add(properties.currentProgram);
        }
      });
    const materials = Array.isArray(object.material)
      ? object.material
      : [object.material];
    const changed = materials.some((material) => {
      const properties = renderer.properties.get(material);
      return (
        !properties.programs ||
        !properties.programs.size ||
        properties.version !== material.version
      );
    });
    if (changed) {
      const visible = object.visible;
      object.visible = true;
      try {
        take([...make(object)]);
      } finally {
        object.visible = visible;
      }
    } else {
      take(materials);
    }
    if (object.isMesh && object.castShadow) take([...shadowOf(object)]);
    programs.forEach((program) => {
      if (!isReady(program) && !round.pending.has(program)) asked.add(program);
    });
    return programs;
  };
  // Whether `programs` are all ready, and read: read now where nothing else
  // compiles (reading one waits for every compile under way)
  const usable = (programs) => {
    const list = [...programs];
    if (list.some((program) => !isReady(program))) return false;
    const unread = list.filter((program) => !read.has(program));
    if (unread.length && compiling()) return false;
    unread.forEach((program) => {
      read.add(program);
      if (!gone(program)) program.getUniforms();
    });
    return true;
  };
  // For the frame about to be drawn: whether to hold it (not drawn: what
  // it draws with, shown in the last frame drawn (`shown`, a Set; null for
  // the first frame, whose all counts as shown), has no program ready, as
  // after a material changed), what to leave out of it (`hide`: what it
  // would show for the first time, until it can be), and what it draws
  // (`drawing`)
  const drawable = (shown) => {
    const hide = [];
    const drawing = [];
    let hold = false;
    if (stopped) return { hold, hide, drawing };
    scene.traverseVisible((object) => {
      if (!drawn(object)) return;
      if (usable(need(object))) {
        drawing.push(object);
      } else if (!shown || shown.has(object)) {
        hold = true;
      } else {
        hide.push(object);
      }
    });
    // (a pass of its own is drawn whole, or the frame waits)
    passes().forEach(({ object, compile }) => {
      if (!usable(need(object, compile))) hold = true;
    });
    waiting = hold || hide.length > 0;
    woken = false;
    warmAsked = false;
    return { hold, hide, drawing };
  };
  // Whether a move drawing `objects` (at any time on its way) may start:
  // their programs ready and read, and no compile under way, which may hold
  // up its frames (some browsers show none while one runs). Until then,
  // theirs are made first.
  const canStart = (objects) => {
    if (stopped) return true;
    const all = objects.every((object) => usable(need(object)));
    return all && !compiling();
  };
  // Draws what is first in line once, into the canvas's corner pixel, for
  // the frame about to be drawn (which then draws over it), with its shadow
  // where it casts one (into the shadow maps, which that frame must then
  // draw again): the first draw with a program can cost the driver more
  // than making it did (ANGLE on OpenGL, a page's scene made again: its
  // compile put off to then), and so it comes one at a time, as it is made,
  // not all in precompile's draw once the background ends. Nothing while
  // anything animates or compiles, or where its programs are not ready.
  // True if the shadow maps were drawn.
  const warm = () => {
    if (stopped || paused || !readied || busy() || compiling()) return false;
    if (!warmable()) return false;
    const object = toWarm[0];
    const programs = programsDrawnBy(object);
    if (!usable(programs)) return false;
    toWarm.shift();
    warmAsked = false;
    sinceWarm = 0;
    if (object === PASSES) {
      warmPasses.draw().forEach((material) => {
        const { currentProgram } = renderer.properties.get(material);
        if (currentProgram) warmed.add(currentProgram);
      });
      return false;
    }
    const inScene = (it) => {
      for (let at = it; at; at = at.parent) if (at === scene) return true;
      return false;
    };
    if (object.parent && !inScene(object)) return false;
    // (each thing changed, put back as it was in reverse order)
    const undo = [];
    const set = (target, key, value) => {
      const own = Object.prototype.hasOwnProperty.call(target, key);
      const was = target[key];
      if (was === value) return;
      target[key] = value;
      undo.push(() => {
        if (own) target[key] = was;
        else delete target[key];
      });
    };
    const layer = (it) => {
      if (it.layers.isEnabled(WARM_LAYER)) return;
      it.layers.enable(WARM_LAYER);
      undo.push(() => it.layers.disable(WARM_LAYER));
    };
    const mask = camera.layers.mask;
    const target = renderer.getRenderTarget();
    const scissor = new Vector4();
    renderer.getScissor(scissor);
    const scissorTest = renderer.getScissorTest();
    const shadowUpdate = renderer.shadowMap.needsUpdate;
    // (its shadow only where it has a program not yet drawn, and a lamp
    // draws its map)
    let shadow = [...shadowPrograms(object)].some(
      (program) => !gone(program) && !warmed.has(program)
    );
    let lamps = false;
    try {
      if (!object.parent) {
        scene.add(object);
        undo.push(() => scene.remove(object));
      }
      // The lamps as a frame has them (a lamp's map left to be drawn, as
      // when frozen, left so), and only `object`, shown, as it was made (its
      // hooks left out: they would draw more)
      scene.traverseVisible((it) => {
        if (!it.isLight || !it.layers.test(camera.layers)) return;
        layer(it);
        if (it.castShadow && it.shadow) {
          lamps = lamps || it.shadow.autoUpdate || it.shadow.needsUpdate;
        }
        if (it.shadow) {
          const { shadow: map } = it;
          const needs = map.needsUpdate;
          undo.push(() => (map.needsUpdate = needs));
        }
      });
      for (let at = object.parent; at && at !== scene; at = at.parent) {
        set(at, "visible", true);
      }
      object.traverse((it) => {
        layer(it);
        set(it, "visible", true);
        set(it, "frustumCulled", false);
        set(it, "onBeforeRender", NOTHING);
        set(it, "onAfterRender", NOTHING);
        if (
          it.isInstancedMesh &&
          it.count === 0 &&
          it.instanceMatrix.count > 0
        ) {
          set(it, "count", 1);
        }
      });
      shadow = shadow && lamps;
      camera.layers.set(WARM_LAYER);
      renderer.setRenderTarget(null);
      renderer.setScissorTest(true);
      renderer.setScissor(0, 0, 1, 1);
      renderer.shadowMap.needsUpdate = shadow;
      renderer.render(scene, camera);
      // (what it drew with: not every program its materials have, which
      // may be another mesh's, as a variant's)
      object.traverse((it) => {
        if (!(it.isMesh || it.isLine || it.isPoints)) return;
        (Array.isArray(it.material) ? it.material : [it.material]).forEach(
          (material) => {
            const { currentProgram } = renderer.properties.get(material);
            if (currentProgram) warmed.add(currentProgram);
          }
        );
      });
      if (shadow) {
        shadowPrograms(object).forEach((program) => warmed.add(program));
      }
    } finally {
      camera.layers.mask = mask;
      renderer.shadowMap.needsUpdate = shadowUpdate;
      renderer.setScissor(scissor);
      renderer.setScissorTest(scissorTest);
      renderer.setRenderTarget(target);
      undo.reverse().forEach((put) => put());
    }
    return shadow;
  };
  return {
    ready,
    settled,
    drawable,
    canStart,
    warm,
    // Stops making programs, and every timer, until resume: what is under
    // way finishes in the browser
    pause() {
      if (stopped || paused) return;
      paused = true;
      clearTimeout(timer);
      timer = null;
      cancelAnimationFrame(frame);
      frame = null;
      lastFrame = null;
    },
    resume() {
      if (stopped || !paused) return;
      paused = false;
      frame = requestAnimationFrame(tick);
      look();
    },
    // Whether the programs past the first set are still being made, and
    // whether any of them had to be
    pending: () => !stopped,
    fresh: () => fresh,
    cancel: () => end(false),
    dispose() {
      end(false);
      into.dispose();
      meshes.forEach((mesh) => mesh.isInstancedMesh && mesh.dispose());
      made.forEach((material) => material.dispose());
      meshes.length = 0;
      made.length = 0;
    },
  };
}

// The programs `tier` needs, compiled while the scene goes on drawing at the
// tier in use (renderer.compileAsync: off the page's thread where the
// browser has KHR_parallel_shader_compile). Compiled for copies of the
// materials at `tier`, never the scene's own, which stay as they are drawn:
// a copy of each of `variants`' (precompile's) materials, and of each of
// `surfaces` on every mesh of `scene` that has one; and, as the shadow maps
// draw them (into a render target), of the variants' depth materials. A
// copy whose shader and settings are alike shares its program with the
// material it copies, which takes it when the tier is applied.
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
    const made = copyMaterial(material);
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
  // (on its material's side: lights.js castFront)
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
// piece's material, its far glass and its far side; at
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
      // (its far glass and far side, glass.js GLASS_TWIN: both sides in
      // one draw; it casts no shadow, so the shadow maps, which draw what
      // casts alone, make no program for it)
      {
        geometry,
        color: true,
        material: keep(glassMaterial(seeThrough, GLASS_TWIN)),
        receiveShadow: true,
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
        material: keep(glassSides(innerSideMaterial(opaque))),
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
// timed too. `skip(ms)` leaves a held frame's wait out; `clear()` forgets
// them.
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
    // Leaves `ms` out of the interval under way (a frame held that long)
    skip(ms) {
      if (last !== null) last += ms;
      if (began !== null) began += ms;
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
