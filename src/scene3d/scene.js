// three.js: the scene, which owns the renderer, the scene graph and when a
// frame is drawn. A frame is drawn only when a setter or `invalidate` asks
// for one, or by `render`, except while something animates: then a frame
// loop draws every frame until the last animation ends. The shadow maps are
// redrawn only when a piece, the layout or the theme changes; while pieces
// move, in every frame, however slow: a frame that kept the last frame's
// shadows would show a piece coming down under its own shadow from where it
// was, and a piece leaving a stack still shadowing the one it left.
//
// The view can be driven too (`drive`): a step its owner gives, run at the
// start of every frame the loop draws, which sets the camera (and whatever
// else must move with it) for that frame, until it says it is done.
//
// With a front canvas (`setFront`), each frame is drawn twice: first only the
// pieces and what lies on them, on a transparent clear, copied to the front
// canvas, which lies above the DOM over the board; then the whole scene.
// The surfaces still write depth in the first pass, so they hide what they
// would hide, and the contact shades on the board, which multiply the colour
// beneath them, leave the transparent clear as it is. While the board turns,
// the square part of it, lifted with its pieces, is drawn in the first pass
// too: it is one thing, in front of the interface or not at all. The faded
// pieces (see `setPieces`), which are see-through, are drawn in the first
// pass only, over everything under them, so that they show once.
//
// A see-through piece (faded, or of a see-through theme color) is drawn
// twice: first its depth alone, then its colors depth-tested against that,
// so that at each pixel only the nearest see-through surface is blended over
// what is behind (the board and the opaque pieces), whatever the view: never
// a see-through piece's own far side, nor one see-through piece through
// another.
import {
  BoxGeometry,
  Color,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  NoToneMapping,
  OrthographicCamera,
  PMREMGenerator,
  PerspectiveCamera,
  Quaternion,
  Scene,
  Vector2,
  Vector3,
  PCFShadowMap,
  WebGLRenderer,
} from "three";
import { isEqual } from "lodash";
import { PIECE_TRANSITION } from "../boot/sound";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import {
  CAP_SHADE,
  CONTACT_FEATHER,
  CONTACT_SPREAD,
  CONTACT_STRENGTH,
  createContactShade,
  underShare,
} from "./contact";
import { COUNT_LIFT, createCounts, createMarks } from "./counts";
import {
  BODY_THICKNESS,
  CAP_DIAMETER,
  FLAT_SIZE,
  FLAT_THICKNESS,
  FRAME_DEPTH,
  INSET_LIFT,
  LIP,
  PIECE_HEIGHT,
  SELECTED_LIFT,
} from "./dimensions";
import {
  capGeometry,
  flatGeometry,
  sidesOf,
  flatPlane,
  frameGeometry,
  insetGeometry,
} from "./geometry";
import { FADE_DURATION, createHighlights, createRoads } from "./highlights";
// ANALYSIS-3D: the suggested moves and the evaluation bar
import { createEvalBar } from "./evalBar";
import { createSuggestions } from "./suggestions";
// ANALYSIS-3D: end
import { createLabels } from "./labels";
import { OUTLINE_WIDTH, createOutlines } from "./outline";
import {
  carryYaws,
  composeTurns,
  contactShades,
  onBoard,
  patternFrame,
  pieceSeed,
  shownRing,
  squarePattern,
  squares as boardSquares,
  turnLift,
  turnNeed,
  layoutForm,
  layoutsApart,
  mixForms,
  withForm,
  withDepth,
  withGap,
} from "./layout";
import { applyLooks, squareLaying, squareSlot } from "./looks";
import {
  FADED,
  GLASS_REFLECTION,
  GLASS_SHADOW,
  createGlassLayer,
  glassShine,
  glassSides,
  glassUniforms,
} from "./glass";
import {
  emptyMaterialSet,
  isSeamless,
  resolveMaterials,
} from "../utils/materials";
import {
  RELIEF_AZIMUTH,
  RELIEF_ELEVATION,
  RELIEF_LIGHT,
  CAVITY,
  SHEEN_ROUGHNESS,
  SKY_FOCUS,
  SKY_LIGHT,
  WOOD_CONTRAST_MAX,
  WOOD_SHADE,
  afterChunk,
  replaceChunk,
} from "./textures";
import {
  AMBIENT,
  FILL_LAMPS,
  KEY_LAMP,
  SHADOW_RADIUS,
  SHADOW_STRENGTH,
  castFront,
  createLights,
  disposeLights,
  lampShadows,
  lightLook,
  lightNormal,
  lightOn,
  lightScale,
  measureRoomUp,
  ROOM_UP,
  setLightLook,
  falloffFar,
  poolUniforms,
  FALLOFF,
  FALLOFF_RADIUS,
  FALLOFF_POWER,
  FALLOFF_FLOOR,
  raiseKeyShadow,
  shadowCeilings,
  updateLights,
  pcfShadows,
  LAMP_SOFTNESS,
  litShader,
} from "./lights";
import {
  EDGE_BAND,
  FADED_OPACITY,
  fadedPieceMaterial,
  freeInstancedGeometry,
  innerSideMaterial,
  instancedGeometry,
  lookTuning,
  nearSurfaceMaterial,
  noShadowMaterial,
  pieceMaterial,
  seeThroughShadowMaterial,
  setLookTuning,
  setStackContact,
  setSurfaceRails,
  setSurfaceSeamless,
  stackContact,
  STACK_CONTACT_FADE,
  STACK_CONTACT_FEATHER,
  STACK_CONTACT_SOFTEN,
  STACK_SOLID,
  STACK_CONTACT_REACH,
  STACK_CONTACT_STRENGTH,
  STACK_FOOTPRINTS,
  STACK_KINDS,
  STACK_OUTLINES,
  surfaceMaterial,
} from "./materials";
import {
  TURN_DURATION,
  bodyAt,
  ease,
  flipAt,
  motionEnd,
  motionsFor,
  nudgeOf,
  panelShare,
  placementAt,
  planFlip,
  planTurn,
  planTurnOn,
  samePose,
  standingTop,
  turnAt,
} from "./motion";
import { stackKey } from "./stacking";
import { spotlightAmount } from "../utils/lighting";
import {
  SOFTNESS_SIZE,
  applyTier,
  compileTier,
  createFrameTimer,
  freezeFillShadows,
  pieceVariants,
  precompile as precompileTier,
  prepareTier,
} from "./tiers";
import { QUALITY } from "../utils/quality";

const TABLE_SIZE = 400;
// From and to how far from the board's centre the table fades into the clear
// colour: beyond what any view but a low one shows, and done before its edge
const TABLE_FADE = [40, TABLE_SIZE / 2 - 10];
// The table: the page's background colour just beside the frame, past its
// shadow, and this much of it (of its linear value) where the lamps no
// longer reach, toward the view's edges, and in the clear colour beyond
const TABLE_NEAR = 0.6;
const TABLE_EDGE = 0.8;
const KINDS = ["flat", "wall", "cap"];
// A frame, in seconds, as the clock is held a frame on from the picture
// (holdClock)
const FRAME_SECONDS = 1 / 60;
// The frames' pace: the middle (the lower of two) of the last
// FRAME_GAPS_KEPT gaps between the loop's frames, however long (a slow
// device's frames are all long; one held up by work is outvoted), and no
// less than FRAME_SECONDS. It is known once PACE_GAPS gaps tell it, in a
// loop. A held clock goes on by a frame at that pace, no more than
// FRAME_STEP_MAX seconds (FRAME_SECONDS while it is not known: one of the
// first gaps may be work), nor than the shorter of the last two gaps
// (frames that speed up are followed at once, though the frame a hold
// began in was slow with its work; the pace takes a few frames to tell it),
// though no less than FRAME_SECONDS (a frame drawn soon after a late one
// is no pace)
const FRAME_GAPS_KEPT = 5;
const PACE_GAPS = 3;
const FRAME_STEP_MAX = 8 * FRAME_SECONDS;
// A stall in the frames (catchUp): a gap more than STALL_FRAMES times the
// frames' pace, and more than STALL_FLOOR seconds (frames that slow
// suddenly, as when the background's compiles begin, are slow frames, not
// stalls, before the pace tells it); and, while the pace is not known (the
// loop just begun), no less than STALL_UNKNOWN seconds
const STALL_FRAMES = 3;
const STALL_FLOOR = 0.1;
const STALL_UNKNOWN = 0.25;
// How soon (s, as they pass) a landing's sound is too near to move
// (player.js's RETIME_MARGIN): catchUp sets the clock back past none
// sooner
const SOUNDED_MARGIN = 0.01;
// How often (ms) a move waiting for its programs, with nothing else moving,
// is looked at to see whether it may start
const WAIT_POLL_MS = 50;
// (the faded pieces' meshes' keys end in FADED, glass.js's)
// How near a piece's base must be to another's top, in squares, to lie on it
const STACK_TOLERANCE = 0.01;
// How far into each other two pieces' footprints reach, in squares, where
// the lower one is wholly a floor under the upper (airUnder)
const AIR_EASE = 0.1;
// How many of the places a piece rested last, or was going to, its motion
// keeps, through motions taken over one after another (scene.js restsLeft)
const RESTS_KEPT = 3;
// Half the width of a piece's footprint, about as wide whatever its yaw or
// stance
const halfWidth = ({ kind, scale = 1 }) =>
  ((kind === "cap" ? CAP_DIAMETER : FLAT_SIZE) / 2) * scale;
const PLACEHOLDER = "#808080";
// The materials until setMaterials gives some: every slot unset, today's look
const NO_MATERIALS = resolveMaterials(emptyMaterialSet());
// The slots of the board's squares' material (aSquare's second value)
const SQUARE_SLOTS = { board1: 0, board2: 1 };
// How much the environment lights the scene: its reflections, and as much
// light from above as it gives a face looking up, by the hemisphere light
// (lights.js)
const ENVIRONMENT = 0.3;
// How tall the pieces are drawn, of their own height, where the scene lies as
// the 2D board does (squash)
const FLAT_HEIGHT = 0.12;
// How far under the key lamp's shadow camera's near plane a piece in flight
// keeps its top, in squares
const SHADOW_ROOM = 0.05;

// How the panel under the board (the vertical layout) is turned from the
// one beside it: a quarter turn clockwise from above, which takes the side
// beside the board (its own -x) to the side under it (the room's -z), and
// its far side to the far side
const PANEL_TURN = -Math.PI / 2;
// Gaps under the board no further apart than this, in px, are one gap
// measured twice (layout.js settled's, then the board's own)
const GAP_SAME_PX = 0.05;

// Layouts drawn no further apart than this, in px (layout.js
// layoutsApart), are one layout measured twice: as the large coordinates
// are turned on or off, with the board's size taken ahead, and again once
// the board under the canvas has been measured with it
const LAYOUT_SAME_PX = 1.5;

// The scene's light and shade, as the tuning panel (SceneTuning.vue, for the
// developer only) sets them with setTuning: Craig's tuning of 2026-11-25,
// each read from the one constant that holds it. The lamps'
// brightness as fractions of their power (lights.js) and their softness
// (lights.js LAMP_SOFTNESS, set on every lit material), the shadow's strength
// (three.js's shadow intensity: the share of a lamp's light a shadow takes
// away) and softness, the contact shade on the board (contact.js) and the stack
// contact (materials.js), each with its strength, its reach and the width of
// the soft ramp at its edge; and how wide the band a border of Edge adds
// to a flat's narrow faces is, as a share of the ring's (materials.js
// EDGE_BAND); and how strongly glass pieces reflect the environment, at
// Medium and High (glass.js GLASS_REFLECTION), and how much of their shine
// (the lamps' highlights and that reflection) shows, as a share of what the
// camera's tilt shows (glass.js glassShine). And task 21's prototypes, for
// Craig to judge, each off at its default but the relief light (on since
// task 35): the relief light's strength and its elevation and azimuth, in
// degrees (textures.js RELIEF_LIGHT); the cavity's strength (CAVITY); the
// sheen layer's roughness (at SHEEN_ROUGHNESS, 0.15 since task 36); and how
// far a capstone's shade on the board is measured as a flat's (contact.js
// CAP_SHADE). Then, live (the
// scene draws with them), wood's light and dark as a share of its colour
// variation and its colour variation at Contrast 1 (textures.js WOOD_SHADE
// and WOOD_CONTRAST_MAX), for Craig to tune. And a prototype again, off:
// the sky light's radiance and how tight its lobe is (SKY_LIGHT,
// SKY_FOCUS). Then the pool of light (lights.js FALLOFF and its radius,
// power and floor): none of it here; the
// Spotlight setting is its amount (setSpotlight).
export const TUNING_DEFAULTS = Object.freeze({
  ambient: AMBIENT,
  environment: ENVIRONMENT,
  keyLamp: KEY_LAMP,
  fillLamps: FILL_LAMPS,
  lampSoftness: LAMP_SOFTNESS,
  shadowStrength: SHADOW_STRENGTH,
  shadowRadius: SHADOW_RADIUS,
  contactStrength: CONTACT_STRENGTH,
  contactSpread: CONTACT_SPREAD,
  contactFeather: CONTACT_FEATHER,
  stackStrength: STACK_CONTACT_STRENGTH,
  stackReach: STACK_CONTACT_REACH,
  stackFeather: STACK_CONTACT_FEATHER,
  stackSoften: STACK_CONTACT_SOFTEN,
  stackFade: STACK_CONTACT_FADE,
  edgeBand: EDGE_BAND,
  glassReflection: GLASS_REFLECTION,
  glassShine: 1,
  reliefLight: RELIEF_LIGHT,
  reliefElevation: RELIEF_ELEVATION,
  reliefAzimuth: RELIEF_AZIMUTH,
  cavity: CAVITY,
  sheenRoughness: SHEEN_ROUGHNESS,
  capBoardShade: CAP_SHADE,
  woodShade: WOOD_SHADE,
  woodContrastMax: WOOD_CONTRAST_MAX,
  skyLight: SKY_LIGHT,
  skyFocus: SKY_FOCUS,
  falloff: FALLOFF,
  falloffRadius: FALLOFF_RADIUS,
  falloffPower: FALLOFF_POWER,
  falloffFloor: FALLOFF_FLOOR,
});
// A flat and a wall are the same piece, lying or standing: both have the
// player's flat color on their broad faces and the wall color on their edges
// (so from above a flat shows the flat color and a wall its edge in the wall
// color, as the 2D board draws them). Each has its own border color, as in
// 2D: a flat's the flat border, a wall's the wall border, in the same place.
// A capstone is the wall color all over.

// The tuning of how relief is drawn (task 21's prototypes) as setTuning
// takes it, read from the scene's `look` (materials.js lookTuning)
const lookOf = (look) => {
  const [x, y, z, strength] = look.uReliefLight.value.toArray();
  const degrees = (radians) => (radians * 180) / Math.PI;
  return {
    reliefLight: strength,
    reliefElevation: degrees(Math.asin(Math.min(1, Math.max(-1, y)))),
    reliefAzimuth: (degrees(Math.atan2(-x, z)) + 360) % 360,
    cavity: look.uCavity.value,
    sheenRoughness: look.uSheenRoughness.value,
    woodShade: look.uWood.value.x,
    woodContrastMax: look.uWood.value.y,
    skyLight: look.uSky.value.x,
    skyFocus: look.uSky.value.y,
  };
};

// The scene's WebGL 2 context on `canvas`, made as the scene makes it (the
// first call's attributes are the context's), or null: with alpha, for the
// front pass's transparent clear (the whole frame clears opaque and stays
// so), and a stencil (High's glass marks where opaque sides lie, glass.js).
// BoardScene asks for it before the scene, to know whether the browser
// compiles in parallel (KHR_parallel_shader_compile).
export function sceneContext(canvas, { antialias = true } = {}) {
  return canvas.getContext("webgl2", {
    antialias,
    alpha: true,
    stencil: true,
    powerPreference: "high-performance",
  });
}

// One scene per page: the lamps' uniforms (lights.js LAMP_UNIFORMS: their
// softness and height) are shared by every scene on it, so a second scene
// (an export render of another size, say) would take the last one's.
export function createScene(
  canvas,
  {
    // The Quality tier (utils/quality.js QUALITY's) to draw at; setQuality
    // changes it
    quality = "medium",
    // Where given, these hold whatever the tier: the drawing buffer's pixel
    // ratio, and the key lamp's shadow map size (tests' cheap scenes)
    pixelRatio = null,
    shadowSize = null,
    rig = "soft",
    // For tests only, cheaper drawing: no multisampling
    antialias = true,
    // For tests only, false: prepare makes every program before the first
    // frame, none behind it (as before the first frame was split off)
    split = true,
    // For tests only: each program made behind the first frame is taken as
    // not ready for this long (ms) after it is first seen; and "first" or
    // "background", where making them fails (tiers.js prepareTier: a value,
    // or a function read as they are made)
    programDelay = 0,
    prepareFails = null,
    // For tests only: how long (ms) the page's thread is held as the
    // programs made behind the first frame settle, as precompile, or the
    // frame after a failure, can hold it; read then
    settleStall = () => 0,
    // For tests only: each frame is held (not drawn) while this says so, as
    // one whose programs are not ready
    holdFrames = () => false,
    // For tests only: how late (seconds) each arc that takes over a piece in
    // flight sets off, where it can (motion.js motionsFor's `late`); read
    // as motions start
    lateSetOff = () => 0,
    onContextLost,
    onContextRestored,
    // Called when the last animation ends
    onSettled,
    // Called when the pieces' motions just started wait for programs still
    // being made behind the first frame (they stay where they are until
    // then), and when they start, with how long (ms) they waited; or, where
    // they end unseen (the scene left, its context lost, or let go), that;
    // or, where a change cut them before they started (a turn, a step of
    // the wheel, another game, another move taking their pieces over), that
    onMoveWaits,
    onMoveStarts,
    onMoveDropped,
    onMoveCut,
    // Called when the clock stands still with a frame held for programs
    // still being made (true), and when it goes on (false, and how far, in
    // seconds as they pass, it was set back to the picture as it stopped,
    // and whether what it held is seen: not where the scene was left, its
    // context lost, or it was let go)
    onClockHeld,
  } = {}
) {
  // (the lamps' shadow test's taps: before anything is compiled)
  pcfShadows();
  const context = sceneContext(canvas, { antialias });
  if (!context) {
    return null;
  }

  const renderer = new WebGLRenderer({
    canvas,
    context,
    antialias,
    alpha: true,
    stencil: true,
    powerPreference: "high-performance",
  });
  // The tier in use (setQuality), as QUALITY names it
  let tier = QUALITY[quality] ? quality : "medium";
  renderer.setPixelRatio(
    pixelRatio === null
      ? Math.min(window.devicePixelRatio || 1, QUALITY[tier].pixelRatio)
      : pixelRatio
  );
  renderer.toneMapping = NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const scene = new Scene();
  let environment = null;
  // The room and the generator a draft of the environment was made with
  // (draftEnvironment), kept, with the programs they hold, until the
  // environment is made; or null
  let environmentDraft = null;
  const dropDraft = () => {
    if (environmentDraft) {
      environmentDraft.generator.dispose();
      environmentDraft.room.dispose();
      environmentDraft = null;
    }
  };
  const makeEnvironment = () => {
    if (environment) {
      environment.dispose();
    }
    const generator = new PMREMGenerator(renderer);
    const room = environmentDraft
      ? environmentDraft.room
      : new RoomEnvironment();
    environment = generator.fromScene(room, 0.04);
    scene.environment = environment.texture;
    if (environmentDraft) {
      environmentDraft.generator.dispose();
      environmentDraft = null;
    }
    room.dispose();
    generator.dispose();
  };
  // The programs the environment is made with, made but not waited for:
  // the room and the generator's passes as makeEnvironment draws them, each
  // draw only compiled (renderer.compile), into the targets it would draw
  // into. Returns their materials (none once the environment is made).
  const draftEnvironment = () => {
    if (environment) {
      return new Set();
    }
    if (!environmentDraft) {
      const materials = new Set();
      const dry = new Proxy(renderer, {
        get(target, key) {
          if (key === "render") {
            return (object, view) =>
              target.compile(object, view).forEach((m) => materials.add(m));
          }
          const value = target[key];
          return typeof value === "function" ? value.bind(target) : value;
        },
        set(target, key, value) {
          target[key] = value;
          return true;
        },
      });
      const room = new RoomEnvironment();
      const generator = new PMREMGenerator(dry);
      generator.fromScene(room, 0.04).dispose();
      environmentDraft = { room, generator, materials };
    }
    return environmentDraft.materials;
  };
  // The environment is made before the first frame: by prepare where the
  // browser compiles in parallel, its programs compiled off the page's
  // thread first, else by precompile
  const parallel = renderer.extensions.has("KHR_parallel_shader_compile");

  const perspectiveCamera = new PerspectiveCamera(30, 1, 0.5, 200);
  const orthographicCamera = new OrthographicCamera(-1, 1, 1, -1, 1, 400);
  let camera = perspectiveCamera;

  // The tuning panel's prototypes of how relief is drawn (materials.js
  // lookTuning), which every textured material shares
  const look = lookTuning();

  // Surfaces
  // The table has no material; the others take theirs from their slots
  // (looks.js applyLooks)
  const textured = { textured: true, layers: true, look };
  const tableMaterial = surfaceMaterial(PLACEHOLDER, 0.9);
  const frameMaterial = surfaceMaterial(PLACEHOLDER, 0.6, {
    ...textured,
    group: "frame",
    railScales: true,
  });
  const panelMaterial = surfaceMaterial(PLACEHOLDER, 0.8, {
    ...textured,
    group: "panel",
  });
  // The squares take their colors from instance colors: the ground from
  // `grounds`, and the board style's shape on it from `squares`; and their
  // slots from aSquare: board1 or board2
  const squaresTextured = { ...textured, slots: 2 };
  const boardMaterial = surfaceMaterial("#ffffff", 0.8, squaresTextured);
  const insetMaterial = surfaceMaterial("#ffffff", 0.8, squaresTextured);
  // The sides and underside of the square part of the board, in the frame's
  // colour
  const slabMaterial = surfaceMaterial(PLACEHOLDER, 0.6, {
    ...textured,
    group: "frame",
    railScales: true,
  });
  // The surfaces' materials by the slot they take
  const surfaceSlots = {
    board: [boardMaterial, insetMaterial],
    panel: [panelMaterial],
    frame: [frameMaterial, slabMaterial],
  };
  // What the front pass draws in depth only, but for the body's while it
  // turns
  const surfaces = [
    tableMaterial,
    frameMaterial,
    panelMaterial,
    boardMaterial,
    insetMaterial,
    slabMaterial,
  ];
  const bodyMaterials = [boardMaterial, insetMaterial, slabMaterial];
  const clearColor = new Color(PLACEHOLDER);
  // The page's background colour, which the table is lit to read as
  const tableColor = new Color(PLACEHOLDER);

  // Far out, the table fades into the clear colour, so that seen nearly
  // edge-on, the lowest tilt with the strongest perspective, where the view
  // reaches its edge or the horizon past it, no line shows where it ends.
  // Nearer the board it is as it was. Blended before the output's colour
  // space, as the clear colour is given. The changed shader gives the table
  // a program of its own, not shared with the frame and the other surfaces
  // (compiled once; it costs no draw calls).
  tableMaterial.onBeforeCompile = (shader) => {
    litShader(shader);
    shader.uniforms.tableFadeColor = { value: clearColor };
    shader.vertexShader = afterChunk(
      afterChunk(shader.vertexShader, "common", "varying vec2 vTableOffset;"),
      "begin_vertex",
      "vTableOffset = position.xz;"
    );
    shader.fragmentShader = replaceChunk(
      afterChunk(
        shader.fragmentShader,
        "common",
        "uniform vec3 tableFadeColor;\nvarying vec2 vTableOffset;"
      ),
      "colorspace_fragment",
      `gl_FragColor.rgb = mix(gl_FragColor.rgb, tableFadeColor, smoothstep(${TABLE_FADE[0].toFixed(
        1
      )}, ${TABLE_FADE[1].toFixed(
        1
      )}, length(vTableOffset)));\n#include <colorspace_fragment>`
    );
  };
  const table = new Mesh(flatPlane(TABLE_SIZE, TABLE_SIZE), tableMaterial);
  table.position.y = LIP - FRAME_DEPTH;
  table.receiveShadow = true;
  scene.add(table);

  // The square part of the board: the squares' ground and the board style's
  // shapes on it. At rest it lies as it is; a turn lifts and turns it, and
  // then it shows its thickness, the slab under the squares, and the floor
  // of the well it lies in. They are drawn only while it turns.
  const body = new Group();
  scene.add(body);
  let slab = null;
  let well = null;
  let wellSize = 0;
  const removeWell = () => {
    if (slab) {
      body.remove(slab);
      slab.geometry.dispose();
      scene.remove(well);
      well.geometry.dispose();
    }
    slab = null;
    well = null;
    wellSize = 0;
  };
  // The slab and the well's floor for a board of this size
  const makeWell = (size) => {
    if (slab && wellSize === size) {
      return;
    }
    removeWell();
    const box = new BoxGeometry(size, BODY_THICKNESS, size).translate(
      0,
      -BODY_THICKNESS / 2,
      0
    );
    // Without its top, which the squares are: the third of its faces
    const top = box.groups[2];
    const index = Array.from(box.index.array);
    index.splice(top.start, top.count);
    box.setIndex(index);
    box.clearGroups();
    // (its sides' grain along each side)
    setSurfaceRails(slabMaterial, {
      x0: -size / 2,
      z0: -size / 2,
      x1: size / 2,
      z1: size / 2,
    });
    slab = new Mesh(box, slabMaterial);
    slab.castShadow = true;
    castFront(slab);
    slab.receiveShadow = true;
    slab.visible = false;
    body.add(slab);
    well = new Mesh(flatPlane(size, size), frameMaterial);
    well.position.y = -BODY_THICKNESS;
    well.receiveShadow = true;
    well.visible = false;
    scene.add(well);
    wellSize = size;
  };

  let frame = null;
  let panel = null;
  let lights = null;
  let board = null;
  // The board style's shapes, one per square, or null for a blank style
  let insets = null;
  let squareShape = null;
  let squareList = [];
  let squareColors = [PLACEHOLDER, PLACEHOLDER];
  let groundColors = [PLACEHOLDER, PLACEHOLDER];
  // The theme's rings (theme.sceneTheme's `rings`): none until it is given
  const NO_RINGS = { count: 0, fromCenter: false, squares: {}, grounds: {} };
  let rings = NO_RINGS;
  // The theme (theme.sceneTheme's) and the materials (the store's
  // ui/materials) as last given, and what applyLooks made of them, for the
  // snapshot: { pieces, surfaces }
  let sceneColors = null;
  let resolved = NO_MATERIALS;
  let looksShown = null;
  // Each square's layers' slots (looks.squareSlot's), by layer ("ground",
  // "shape") and squareList's index
  const squareSlots = { ground: [], shape: [] };
  // Each square's ground and shape colors as drawn, by squareList's index;
  // during a turn, what each place showed before it ({ ground, inset }), and
  // how far the colors have come from that
  let groundShown = [];
  let insetShown = [];
  let fadeFrom = null;
  let fade = 1;
  // While a flip's cross-fade is short of its middle, each place keeps the
  // square that lay there before (its yaw, seed and slot: its pattern), by
  // squareList's index, so that no pattern changes until it has faded out;
  // null otherwise
  let heldSquares = null;
  // The squares whose patterns are drawn, by squareList's index
  const patternSquares = () => heldSquares || squareList;
  let layout = null;

  // The table's colours for the lights and the layout: part lit, for the
  // frame's shadow and a gentle fall toward the edges, part its own (its
  // emissive colour), so that it reads as the page's background beside the
  // frame and TABLE_EDGE of it where only the hemisphere lights it, which is
  // also the clear colour it fades into far out
  const lightTable = (shown = layout) => {
    let lit = 1;
    let own = 0;
    let edge = 1;
    if (lights && shown) {
      const { frame, center } = shown;
      const y = LIP - FRAME_DEPTH;
      const x = (frame.x0 + frame.x1) / 2;
      const z = (frame.z0 + frame.z1) / 2;
      // Under the lamps, which hang over the squares' middle (lights.js)
      const top = lightOn(lights, [0, 0, 0]);
      const near =
        [
          [frame.x0 - TABLE_NEAR, y, z],
          [frame.x1 + TABLE_NEAR, y, z],
          [x, y, frame.z0 - TABLE_NEAR],
          [x, y, frame.z1 + TABLE_NEAR],
        ].reduce((sum, point) => sum + lightOn(lights, point), 0) /
        (4 * top);
      const far =
        lightOn(lights, [center.x + TABLE_FADE[0], y, center.z]) / top;
      // lit × near + own = 1, lit × far + own = TABLE_EDGE
      lit = near > far ? (1 - TABLE_EDGE) / (near - far) : 0;
      own = Math.max(0, 1 - lit * near);
      edge = lit * far + own;
    }
    tableMaterial.color.copy(tableColor).multiplyScalar(lit);
    tableMaterial.emissive.copy(tableColor).multiplyScalar(own);
    // (far out, in the pool of light, the table is as dark as the pool
    // leaves it, and so is what it fades into)
    clearColor.copy(tableColor).multiplyScalar(edge * falloffFar(lights));
    renderer.setClearColor(clearColor, 1);
  };

  // The light and shade in use: the defaults with the spotlight's amount
  // (setSpotlight), and what setTuning last gave over them
  let tuning = { ...TUNING_DEFAULTS };
  // How much spotlight (lighting.js: the pool of light's amount, 0 to 1),
  // and what setTuning last gave (only what it named). None until it is
  // given, as `tuning` has it: not the setting's default.
  let spotlight = 0;
  let tuned = {};
  // The light and shade the spotlight and setTuning's values ask for
  const tuningWanted = () => ({
    ...TUNING_DEFAULTS,
    ...tuned,
    // (none where the scene lies as the 2D board does, or is as plain as
    // the 2.5D one: setFlatness, setPlain)
    falloff:
      (tuned.falloff === undefined ? spotlight : tuned.falloff) *
      (1 - Math.max(flatness, plainness)),
  });
  // The environment's intensity, scaled as the lights are (lights.js's
  // lightNormal), which count it in the level
  const lightEnvironment = () => {
    scene.environmentIntensity =
      tuning.environment * (lights ? lightScale(lights) : lightNormal(tuning));
  };
  lightEnvironment();

  // The pieces as last given (their targets), sorted by id, and each as it
  // is drawn now, by id: the target itself when the piece is at rest
  let placed = [];
  let shown = new Map();
  // The pieces a move put off whole places that were not drawn before it
  // (unplayed pieces hidden: none waited in the reserve), by id: not drawn
  // until it starts (takeOver), as they would not be had it not waited
  let unshown = new Set();
  // (placed, less those)
  const drawnPlaced = () =>
    unshown.size ? placed.filter((piece) => !unshown.has(piece.id)) : placed;
  // Whether a piece has been moved since its matrix was last written
  let piecesMoved = false;
  // While the board turns, the pieces riding it as they were before it
  // turned, and where the body is: { from, angle, lift }; else null
  let ride = null;
  // The pieces in motion
  let moving = 0;
  // The pieces' own motions (motionsFor's), by id, each with its `from` and
  // `to` and the clock's `start`; those under way (past their delay), and of
  // those, the ones in the air or tipping over, which touch nothing
  let motions = new Map();
  const underWay = new Set();
  const flying = new Set();
  // The pieces that go see-through as buried only once the piece burying
  // them lands: when, on the clock, by id
  const fadeLater = new Map();
  // The end times of the last change's arcs and drops onto the board
  // (landings())
  let landingTimes = [];
  // How high the top of a piece in flight may rise and still cast the key
  // lamp's shadow (lights.shadowCeilings), less SHADOW_ROOM; no limit until
  // there is a layout
  let ceiling = Infinity;
  // The stack counts as last given, and where each piece's top face is
  let countList = [];
  // The layout's gap the pieces were last placed for (null before any)
  let piecesGap = null;
  // Rewritten in place in each frame a piece moves
  const tops = new Map();
  // The marks printed on the board as last given
  let markList = [];
  // The marks laid on the squares (marks.squareMarks's) as last given, and
  // the colour of their `current` layer
  let squareMarkList = {};
  let squarePrimary = PLACEHOLDER;
  // The roads on the squares (marks.roadMarks's) as last given
  let roadList = {};
  // Pieces: one instanced mesh per player and kind, and one more of each for
  // the faded pieces (keyed with FADED), see-through, which cast no shadow
  // and, like 2.5D's, show what is behind them
  const flat = flatGeometry();
  const cap = capGeometry();
  // A flat's (and a wall's) sides alone, for the opaque sides of a
  // see-through one. A capstone has none: its faces and its side are always
  // the same colour, so never one see-through and the other not.
  const flatSides = sidesOf(flat, "box");
  const materials = {};
  const fadedMaterials = {};
  // Each piece material's near-surface pass (nearSurfaceMaterial), keyed as
  // the meshes are, and the meshes it is drawn with: one for each piece
  // mesh, sharing its instances, drawn just before it while it is
  // see-through
  const nearMaterials = {};
  const nearMeshes = {};
  // What each solid piece material's mesh draws into the lamps' shadow maps
  // while it is see-through (seeThroughShadowMaterial)
  const shadowMaterials = {};
  // The opaque sides, outside and in, of each flat's and wall's material,
  // and its mesh, drawn while its faces are see-through and its sides not
  // (innerSideMaterial), keyed as the meshes are
  const innerMaterials = {};
  const innerMeshes = {};
  // What the pieces that cast no shadow draw into the lamps' shadow maps
  // while they receive one: nothing (the faded pieces, the opaque sides)
  const noShadow = noShadowMaterial();
  // How much of a faded piece shows (setFadedOpacity)
  let fadedOpacity = FADED_OPACITY;
  const meshes = {};
  // The stack contact's uniforms, which every piece material shares
  const stack = stackContact();
  // The width of Edge's band (TUNING_DEFAULTS.edgeBand), which every piece
  // material shares
  const edgeBand = { value: EDGE_BAND };
  // The glass's uniforms (glass.js glassUniforms), which every piece
  // material shares
  const glassShared = glassUniforms();
  [1, 2].forEach((color) => {
    KINDS.forEach((kind) => {
      const material = pieceMaterial({
        color: PLACEHOLDER,
        rim: PLACEHOLDER,
        rimWidth: 0,
        shape: kind === "cap" ? "cylinder" : "box",
        stack,
        edgeBand,
        glass: glassShared,
        look,
      });
      materials[color + kind] = material;
      fadedMaterials[color + kind] = fadedPieceMaterial(material);
      nearMaterials[color + kind] = nearSurfaceMaterial(material);
      shadowMaterials[color + kind] = seeThroughShadowMaterial(material);
      if (kind !== "cap") {
        innerMaterials[color + kind] = glassSides(innerSideMaterial(material));
      }
      nearMaterials[color + kind + FADED] = nearSurfaceMaterial(
        fadedMaterials[color + kind]
      );
    });
  });

  // Stand-ins for every way a piece is drawn, which precompile compiles
  // (tiers.js pieceVariants), kept while the scene lasts
  const standIns = pieceVariants({
    flat,
    cap,
    flatSides,
    stack,
    edgeBand,
    glass: glassShared,
    look,
    noShadow,
  });
  // Glass pieces at Medium and High (glass.js): their materials, and High's
  // patches and frame copy
  const glass = createGlassLayer(scene, renderer, {
    materials,
    uniforms: glassShared,
    clock: () => clock(),
    later: (at, then) => later(at, then),
  });
  glass.setMode(QUALITY[tier].glass);
  // Every piece material, the stand-ins' and the glass's too, and every
  // textured surface's, as a tier sets them (tiers.js applyTier)
  const tierPieces = () => [
    ...glass.materials(),
    ...Object.values(materials),
    ...Object.values(fadedMaterials),
    ...Object.values(nearMaterials),
    ...Object.values(shadowMaterials),
    ...Object.values(innerMaterials),
    ...standIns.materials,
  ];
  const tierSurfaces = surfaces.filter((material) => material.userData.layered);
  // The moving frames' intervals, for Auto (tiers.js createFrameTimer)
  const frameTimer = createFrameTimer();
  // Pieces set off: for the frame timer, in real time
  const movesBegin = () => {
    if (moving > 0) frameTimer.begin(performance.now());
  };
  // Whether the fill lamps' shadow maps are drawn in frames where pieces
  // move (setFillShadowsMoving, the developer's switch)
  let fillShadowsMoving = true;
  // The last tier applied by setQuality (stats().tierSwitch)
  let tierSwitch = null;
  // Every material as the tier draws it, before anything is compiled
  applyTier(tier, {
    renderer: null,
    lights: null,
    pieces: tierPieces(),
    surfaces: tierSurfaces,
  });

  // The front canvas and its 2D context, or null
  let front = null;
  let frontContext = null;

  // Frames
  let pending = null;
  // The running animations, each { step(now) → finished, finish() }; one of
  // a turn has the `turn` it was started for
  let animations = [];
  // What waits for the turns under way to end, to be shown turning on from
  // there: { turn, last, squares, pieces, pieceCounts }, with `turn` every
  // waiting turn as one (composeTurns'), `last` the last of them, and the
  // squares and pieces as they will be; or null
  let queued = null;
  // How the last turn given is shown, decide's: { turn, how }, or null
  let decision = null;
  // The view's step, step(now) → finished, or null; and whether it is
  // running, when the camera it sets asks for no frame of its own
  let driver = null;
  let stepping = false;
  // The animations' clock, in seconds, running timeScale times as fast: the
  // scale asked for (setTimeScale, for looks and tests) times Animation
  // Speed (setSpeed) over the developer's slow motion (setSlowMotion), each
  // kept as given
  let askedScale = 1;
  let speed = 1;
  let slowMotion = 1;
  let timeScale = 1;
  // While a frame is held for programs still being made (an edit's: what it
  // showed needs a new one), the clock stands still with the picture, so
  // that nothing that moves jumps once it is drawn: when it stood still
  // (performance.now()), or null; the clock as the last frame drawn had it
  // (or null); and how far (s, as they pass) the clock was set back to it
  // as it stood still (the edit's own work, and its compile, can keep the
  // frame that holds from coming for a while)
  let clockHeldAt = null;
  let drawnClock = null;
  let clockBack = 0;
  // Whether the clock goes on as the next frame begins: the frame the hold
  // ended in was drawn at the held clock, its cost (the first in a new look)
  // none of the clock's
  let goOnNext = false;
  // The real time (s) between the last few frames drawn, and when the last
  // was: a frame's step on the clock, where a hold sets it (frameStep), is
  // as long as the frames are, so that edits made every frame (a slider
  // dragged) slow nothing that moves
  const frameGaps = [];
  let lastDrawnAt = null;
  const framePace = () => {
    if (!frameGaps.length) return FRAME_SECONDS;
    const sorted = [...frameGaps].sort((a, b) => a - b);
    return Math.max(FRAME_SECONDS, sorted[Math.floor((sorted.length - 1) / 2)]);
  };
  const frameStep = () =>
    frameGaps.length < PACE_GAPS
      ? FRAME_SECONDS
      : Math.min(
          FRAME_STEP_MAX,
          framePace(),
          Math.max(FRAME_SECONDS, Math.min(...frameGaps.slice(-2)))
        );
  // The latest clock read for anything (a frame's step, a motion, a turn or
  // an easing started from it): a hold never sets the clock back past it (a
  // motion ended there is over, and one started there would stand still)
  let given = -Infinity;
  // The clock's rate changed from where it is now, so that nothing drawn
  // jumps
  const rescale = () => {
    clockBase = clockNow();
    clockStart = performance.now();
    const was = timeScale;
    timeScale = (askedScale * speed) / slowMotion;
    // (held: as far set back on the clock, at the new rate)
    if (clockHeldAt !== null && timeScale > 0) {
      clockBack *= was / timeScale;
    }
  };
  let clockBase = 0;
  let clockStart = performance.now();
  const clockNow = () =>
    clockHeldAt !== null
      ? clockBase
      : clockBase + ((performance.now() - clockStart) / 1000) * timeScale;
  // (as given to what reads it)
  const clock = () => {
    const now = clockNow();
    if (now > given) given = now;
    return now;
  };
  // The latest landing on the clock after `from` that the clock, at `at`,
  // may not be set back past, or null: one no later than SOUNDED_MARGIN on
  // from `at`, its sound, timed on the audio thread, heard as it came or too
  // near to move, the piece seen landed with it; but not a waiting move's,
  // its sounds waiting with it, unheard
  const landingSince = (from, at) => {
    const sounded = at + SOUNDED_MARGIN * timeScale;
    const waiting = new Set(waitingMove ? waitingMove.motions : []);
    let latest = null;
    motions.forEach((motion) => {
      if (
        (motion.kind !== "arc" && motion.kind !== "drop") ||
        !(motion.to && motion.to.square) ||
        waiting.has(motion)
      ) {
        return;
      }
      const lands = motion.start + motion.delay + motion.duration;
      if (
        lands <= sounded &&
        lands > from &&
        (latest === null || lands > latest)
      ) {
        latest = lands;
      }
    });
    return latest;
  };
  // When the last of the pieces on their way to a square is down, on the
  // clock, or null
  const lastLanding = () => {
    let latest = null;
    motions.forEach(({ to, start, delay, duration }) => {
      if (to && to.square) {
        latest = Math.max(latest, start + delay + duration);
      }
    });
    return latest;
  };
  // The clock stands still; with `landed`, as a move begins, never back past
  // a landing since the picture (landingSince): a piece that landed unseen
  // sets off from its landing, not from where it was last drawn
  const holdClock = (landed = false) => {
    if (clockHeldAt !== null) return;
    const at = clockNow();
    // (a frame on from the picture, as the frames are drawn now, though
    // that is a little ahead of now: a hold every frame, a slider dragged,
    // then moves what flies on a frame in each, evenly; and never back past
    // what was read)
    clockBase =
      drawnClock === null
        ? at
        : Math.max(Math.min(given, at), drawnClock + frameStep() * timeScale);
    const landing = landed ? landingSince(clockBase, at) : null;
    if (landing !== null) clockBase = Math.min(landing, at);
    clockBack = timeScale > 0 ? (at - clockBase) / timeScale : 0;
    counts.clockSetBack += Math.max(0, clockBack) * 1000;
    clockHeldAt = performance.now();
    if (onClockHeld) onClockHeld(true, clockBack);
  };
  // The clock goes on from where it stands, `ahead` (in seconds as they
  // pass) on from it; not `seen`, where what it held ended unseen (the scene
  // left, its context lost, or let go: the landings it put off are not heard)
  const goOn = (ahead = 0, seen = true) => {
    goOnNext = false;
    clockBase += ahead * timeScale;
    clockStart = performance.now();
    counts.clockHeld += clockStart - clockHeldAt + (clockBack - ahead) * 1000;
    clockHeldAt = null;
    if (onClockHeld) onClockHeld(false, clockBack - ahead, seen);
    clockBack = 0;
  };
  const resumeClock = (seen = true) => {
    if (clockHeldAt === null) return;
    goOn(0, seen);
  };
  // Whether the frame loop asked for the next frame, and when the last
  // frame read the clock
  let loopAsked = false;
  let frameReadAt = null;
  // The frame loop ended, or the frames stopped (3D left, the context
  // lost): its pace is not the next loop's, nor is the time until it
  // begins a gap between frames, or a stall
  const loopEnded = () => {
    frameGaps.length = 0;
    lastDrawnAt = null;
    loopAsked = false;
    frameReadAt = null;
  };
  // While programs are made behind the first frame, a frame can take long
  // to draw (a program it needs made as it is drawn), or the frames stop
  // coming for a while though nothing on the page's thread holds them up
  // (some browsers make a program on the thread that puts the page on the
  // screen). The picture stood still meanwhile, from where the last frame
  // read the clock: what is in flight does too, the clock set back by all
  // but a frame of the wait, and the landings ahead with it, as a hold
  // would have had them
  const catchUp = () => {
    if (
      !loopAsked ||
      frameReadAt === null ||
      clockHeldAt !== null ||
      !background ||
      !animations.length ||
      timeScale <= 0
    ) {
      return;
    }
    // (a gap that stands out from the frames' pace: slow frames, one after
    // another, are no stall, nor is a frame late now and then)
    const pace = framePace();
    const gap = (performance.now() - frameReadAt) / 1000;
    const stall = Math.max(
      STALL_FRAMES * pace,
      frameGaps.length < PACE_GAPS ? STALL_UNKNOWN : STALL_FLOOR
    );
    if (!(gap > stall)) return;
    const at = clockNow();
    let late = Math.min(
      gap - pace,
      // (never back past what was read)
      (at - given) / timeScale
    );
    // (nor past a landing in the stall)
    const landing = landingSince(at - late * timeScale, at);
    if (landing !== null) late = (at - landing) / timeScale;
    if (!(late > 0)) return;
    clockStart += late * 1000;
    counts.clockHeld += late * 1000;
    counts.clockSetBack += late * 1000;
    if (onClockHeld) {
      onClockHeld(true, 0);
      onClockHeld(false, late);
    }
  };
  // Calls `then` once the clock has reached `at` (in seconds), timed in
  // real time as the clock runs now, and timed again if it has not by
  // then; one at a time: the next takes its place, and null calls none.
  // (For what must end though no frame is drawn: glass.js's textures,
  // let go of a while after no glass is in view.) None while the clock
  // stands still: the next frame asks again.
  let laterTimer = null;
  const later = (at, then) => {
    if (laterTimer !== null) {
      clearTimeout(laterTimer);
      laterTimer = null;
    }
    if (at === null || !(timeScale > 0)) {
      return;
    }
    laterTimer = setTimeout(() => {
      laterTimer = null;
      if (clockNow() >= at) {
        then();
      } else {
        later(at, then);
      }
    }, Math.max(0, ((at - clockNow()) * 1000) / timeScale));
  };
  let paused = false;
  let lost = false;
  let disposed = false;
  let shadowsDirty = true;
  // The programs past what the first frame drew, made behind it (prepare's,
  // tiers.js prepareTier), none begun while anything animates. Until they
  // are all made, a move whose pieces need one not ready waits for it
  // (waitingMove); a frame leaves out what it would show for the first time
  // until its programs are ready, and is held (not drawn) where what it
  // showed before needs a new one; precompile waits for them.
  let background = null;
  // When a frame was first held, of those held since the last drawn, or null
  let heldSince = null;
  // What the last frame drawn drew (prepareTier's drawable)
  let shownLast = new Set();
  // How many frames were drawn as the scene was last shown (prepare, a
  // return to 3D): nothing is begun behind the first it draws then
  let shownFrom = 0;
  // The pieces' motions waiting for their programs: { motions, fades (ids
  // of fadeLater's), objects (what they draw on their way), clockAt (the
  // clock they were last moved on to), since (performance.now()) }, or null
  let waitingMove = null;
  // Whether precompile is owed once the scene is shown again (the
  // background ended while it was paused)
  let precompileOwed = false;
  // precompile's
  const precompileAll = () => {
    if (disposed || lost || !lights) {
      return;
    }
    if (!environment) {
      makeEnvironment();
    }
    const before = programCount();
    precompileTier(renderer, scene, camera, standIns.variantsAt(tier));
    // (and the places of the nearest glass, from a scene of their own)
    glass.precompile(camera);
    counts.precompiled += programCount() - before;
    shadowsDirty = true;
  };
  // The waiting move's motions moved on to start at `now` (the clock), so
  // that its pieces stay where they are
  const holdWaiting = (now) => {
    const delta = now - waitingMove.clockAt;
    if (delta !== 0) {
      waitingMove.motions.forEach((motion) => (motion.start += delta));
      waitingMove.fades.forEach((id) => {
        if (fadeLater.has(id)) fadeLater.set(id, fadeLater.get(id) + delta);
      });
    }
    waitingMove.clockAt = now;
  };
  // The waiting move's owner hears that it may wait (its landings' sounds
  // wait with it, until it starts), once, as the move is given: whether it
  // waits is known only at a frame, by when another setPieces may have come
  const tellWaiting = () => {
    if (waitingMove.told) return;
    waitingMove.told = true;
    if (onMoveWaits) onMoveWaits();
  };
  // Whether the waiting move may start at this frame: what it draws ready,
  // nothing compiling under it, and nothing the frame would show held or
  // left out for want of its program
  const mayStart = () => {
    if (!background) return true;
    if (!background.canStart(waitingMove.objects)) return false;
    // (nor in a frame that will be held: it starts in one that is drawn)
    const { hold, hide } = background.drawable(shownLast);
    return !hold && hide.length === 0;
  };
  // The waiting move starts from `now`, its landings' sounds with it
  // ("started"); or it ends where it is going, unseen, and they are not
  // heard ("dropped"); or a change has cut it, its motions ended or taken
  // over before it started ("cut"), and they sound as an unanimated move's
  const startWaiting = (now, end = "started") => {
    holdWaiting(now);
    const { since, told, delayed, deferred } = waitingMove;
    const waited = performance.now() - since;
    waitingMove = null;
    if (deferred && end === "started") {
      takeOver(now, deferred);
    } else if (deferred && end === "dropped") {
      // (where it was going, with nothing on the way)
      unshown = new Set();
      stopMotions();
      shown = new Map(placed.map((piece) => [piece.id, piece]));
      piecesMoved = true;
    }
    if (end === "cut") {
      // (the change that cut it places them)
      unshown = new Set();
      piecesMoved = true;
      if (told && onMoveCut) onMoveCut();
      return;
    }
    counts.moveStartedAt = performance.now();
    if (delayed) {
      counts.waitedMoves++;
      counts.longestWait = Math.max(counts.longestWait, waited);
      movesBegin();
    }
    if (told && end === "started" && onMoveStarts) onMoveStarts(waited);
    if (told && end === "dropped" && onMoveDropped) onMoveDropped();
  };
  // The waiting move, where none of its motions is still under way (a
  // change ended them, or took their pieces over), or where it was put off
  // whole (`deferred`) and a change other than a move came, is cut
  const cutWaiting = (now) => {
    if (
      waitingMove &&
      (waitingMove.deferred ||
        !waitingMove.motions.some(
          (motion) => motions.get(motion.id) === motion
        ))
    ) {
      startWaiting(now, "cut");
    }
  };
  // The order the background makes programs in, likeliest needed first
  // (prepareTier's rank): the pieces of every kind and colour and what a
  // move shows (its squares' and outline's marks, the shades), then the
  // see-through pieces' near and inner surfaces, then the faded pieces',
  // then the suggestions' and the evaluation bar's
  const backgroundRank = (object) => {
    const within = (group) => {
      for (let at = object; at; at = at.parent) {
        if (at === group) return true;
      }
      return false;
    };
    if (within(suggestions.group) || within(evalBar.mesh)) return 3;
    const key = Object.keys(meshes).find((name) => meshes[name] === object);
    if (key !== undefined) return key.endsWith(FADED) ? 2 : 0;
    if (
      Object.values(nearMeshes).includes(object) ||
      Object.values(innerMeshes).includes(object)
    ) {
      return 1;
    }
    return 0;
  };
  // (`seen`: whether a move waiting for it is seen as it starts. Seen, a
  // clock held stays held for the next frame, the first in the new look,
  // which is drawn at it: it goes on as the frame after begins. Unseen, it
  // goes on now.)
  const dropBackground = (seen = true) => {
    const prepared = background;
    background = null;
    heldSince = null;
    if (!seen) resumeClock(false);
    else if (clockHeldAt !== null) invalidate();
    if (waitingMove) startWaiting(clock(), seen ? "started" : "dropped");
    if (prepared) prepared.dispose();
  };
  const lightsState = () => {
    const shown = Object.values(meshes).find(
      (mesh) => mesh.visible && mesh.material.isMeshStandardMaterial
    );
    const state = shown && renderer.properties.get(shown.material);
    return state && state.lightsStateVersion !== undefined
      ? state.lightsStateVersion
      : null;
  };
  const programCount = () =>
    renderer.info.programs ? renderer.info.programs.length : 0;
  const counts = {
    frames: 0,
    // The shader programs made in frames drawn while pieces moved
    movingPrograms: 0,
    // The programs made in frames drawn after the first, and the frames
    // held for programs being made behind it
    framePrograms: 0,
    heldFrames: 0,
    // The programs precompile made (after the first frame's were made off
    // the page's thread, it should find none)
    precompiled: 0,
    // The moves that waited for their programs, the longest wait (ms), and
    // when the last move started (performance.now()), or null
    waitedMoves: 0,
    longestWait: 0,
    moveStartedAt: null,
    // When the first frame was drawn (performance.now()), or null
    firstFrameAt: null,
    // How long (ms) the clock has stood still with frames held, and how far
    // (ms, as they pass) it was set back as it stopped
    clockHeld: 0,
    clockSetBack: 0,
    // What the last frame drawn left out, shown for the first time while
    // its programs were still being made, and how many frames left any out
    leftOut: 0,
    leftOutFrames: 0,
    shadowFrames: 0,
    // The frame whose shadows were drawn last
    lastShadowFrame: 0,
    calls: 0,
    triangles: 0,
    layouts: 0,
    // How many times the squares' slots (aSquare) were written
    squareSlotWrites: 0,
    lampsBuilt: 0,
    // The pieces in the last frame drawn, and how many of them were faded
    pieces: 0,
    faded: 0,
    // The contact shades in the last frame drawn
    contacts: 0,
    // The stack counts in the last frame drawn
    counts: 0,
    // The marks on the board in the last frame drawn
    marks: 0,
    // The squares' marks (highlights.js) in the last frame drawn, one for
    // each layer of each square that shows
    highlights: 0,
    // The road segments (highlights.js createRoads) in the last frame drawn
    roads: 0,
    // The frames drawn with a front pass
    frontFrames: 0,
    // The draw calls of the last front pass, 0 without one
    frontCalls: 0,
    // The see-through meshes whose near surface the last frame drew first
    nearSurfaces: 0,
    // The see-through meshes whose sides' insides the last frame drew
    innerSides: 0,
    // The last move's outline meshes (outline.js) the last frame drew
    outlines: 0,
  };

  const clearFront = () => {
    if (frontContext) {
      frontContext.clearRect(0, 0, front.width, front.height);
    }
  };

  // The front canvas has the drawing buffer's size
  const sizeFront = () => {
    if (!front) {
      return;
    }
    if (front.width !== canvas.width || front.height !== canvas.height) {
      front.width = canvas.width;
      front.height = canvas.height;
    }
  };

  // Whether the drawing buffer has the stencil buffer asked for (High's
  // glass marks where opaque sides lie in it, glass.js)
  const stencilled = Boolean(
    (renderer.getContext().getContextAttributes() || {}).stencil
  );
  // The opaque sides of see-through pieces shown (glass.inFront)
  const drawnInnerSides = () =>
    Object.values(innerMeshes).filter((mesh) => mesh.visible);

  // Only the pieces and what lies on them, copied to the front canvas
  const drawFront = () => {
    renderer.setClearColor(clearColor, 0);
    // While the board turns, all of it is in front: it is one thing
    surfaces.forEach(
      (material) =>
        (material.colorWrite =
          Boolean(ride) && bodyMaterials.includes(material))
    );
    labelGroup.visible = false;
    // The marks on the squares belong to the board too: in front only while
    // it turns, with it
    highlightGroup.visible = Boolean(ride);
    // The evaluation bar is the panel's, which is never in front: drawn
    // here, with no panel under it, it would show through whatever
    // see-through thing lies over it (a faint suggestion's arrow, lighter
    // where it crosses the bar)
    const barShown = evalBar.mesh.visible;
    evalBar.mesh.visible = false;
    // The glass behind glass (glass.js), and High's hook and patches as
    // this pass draws them: from a copy of this pass, under the nearest
    // glass, so that what this pass draws behind a glass piece (the opaque
    // pieces, the farther glass; while the board turns, the board too) is
    // seen through it bent, as the main pass's patches show the board, and
    // not also straight
    // (but see-through pieces' opaque sides are drawn by the glass's hooks
    // (glass.js), with the far glass or over the patches: among the opaque
    // things they write nothing, but are still drawn there, so that three
    // uploads their buffers before the hooks draw them directly)
    // (and only with a stencil buffer, which marks where they lie: without
    // one, they are drawn among the opaque things as ever, and the patches
    // over them bend them)
    const glassInFront = glass.patchesShown().length > 0;
    const again = glassInFront && stencilled ? drawnInnerSides() : [];
    const muted = [...new Set(again.map((mesh) => mesh.material))];
    muted.forEach((material) => {
      material.colorWrite = false;
      material.depthWrite = false;
    });
    glass.drawIds(camera);
    glass.inFront(true, again);
    try {
      renderer.render(scene, camera);
      counts.frontCalls = renderer.info.render.calls;
    } finally {
      glass.inFront(false);
      muted.forEach((material) => {
        material.colorWrite = true;
        material.depthWrite = true;
      });
      // Whatever happens, the whole frame keeps its board
      surfaces.forEach((material) => (material.colorWrite = true));
      labelGroup.visible = true;
      highlightGroup.visible = true;
      evalBar.mesh.visible = barShown;
      renderer.setClearColor(clearColor, 1);
    }
    frontContext.globalCompositeOperation = "copy";
    frontContext.drawImage(canvas, 0, 0);
    counts.frontFrames++;
  };

  // While the board turns or flips, the key lamp's shadow camera reaches as
  // much higher as the turn lifts it (lights.raiseKeyShadow), and back once
  // it ends, so that a tall stack on the lifted board keeps its shadow. It
  // reaches higher too where a piece stands over its usual reach (`ceiling`),
  // as a stack of more than 13 flats does on 4x4, however the board is.
  const raiseShadows = () => {
    if (!lights || !layout) {
      return;
    }
    let raise = Math.max(0, ...animations.map((a) => a.raise || 0));
    tops.forEach(({ top }) => {
      raise = Math.max(raise, top - ceiling);
    });
    if (raiseKeyShadow(lights, layout, raise)) {
      shadowsDirty = true;
    }
  };

  // `looped`: drawn by the frame loop, at its pace (not drawNow's, which
  // draws at once)
  const draw = (looped = false) => {
    if (lost || disposed) {
      return;
    }
    let settled = false;
    // (the frame after the one a hold ended in: a frame on from it)
    if (goOnNext) goOn(frameStep());
    if (looped) catchUp();
    loopAsked = false;
    const now = clock();
    frameReadAt = performance.now();
    // A move waiting for its programs starts once they are ready, from
    // where its pieces stand; until then they stand there
    if (waitingMove) {
      if (mayStart()) {
        startWaiting(now);
      } else {
        waitingMove.delayed = true;
        holdWaiting(now);
      }
    }
    // (an ease of the layout taken over from the 2D board starts by the
    // loop's frames, startOf: before the view's step reads how far it is)
    if (looped) {
      if (formEase) startOf(formEase, now);
      if (gapEase) startOf(gapEase, now);
    }
    if (driver) {
      stepping = true;
      try {
        if (driver(now)) {
          driver = null;
        }
      } finally {
        stepping = false;
      }
    }
    if (animations.length) {
      animations = animations.filter((animation) => !animation.step(now));
      if (!animations.length && queued) {
        startQueued();
      }
      settled = !animations.length && !waitingMove;
    }
    writeMoved();
    // ANALYSIS-3D
    stepSuggestions(now);
    // ANALYSIS-3D: end
    raiseShadows();
    // Auto's timing, in real time, of the frame loop's frames only (a frame
    // drawn at once between two of them would add an interval of next to
    // nothing); and, with the developer's switch off, the fill lamps' maps
    // left as they are while pieces move, drawn again once they settle
    if (looped && heldSince === null) {
      frameTimer.frame(performance.now(), moving > 0 && !waitingMove);
    }
    if (freezeFillShadows(lights, !fillShadowsMoving && moving > 0)) {
      shadowsDirty = true;
    }
    // The marks on the board name the squares as they are at rest: none
    // while the board turns or flips, or waits to
    marks.setShown(!turning());
    // ANALYSIS-3D: nor the suggestions
    suggestions.setShown(!turning());
    // ANALYSIS-3D: end
    showNear();
    // Glass's shine, as much as the camera's tilt shows (glass.js), and none
    // where the scene is plain
    glassShared.uGlassShine.value =
      tuning.glassShine * glassShine(camera) * (1 - plainness);
    // While programs are made behind the first frame: what this frame would
    // show for the first time left out until its programs are ready; held
    // (not drawn) where what was shown needs a new one, as after a material
    // changed, or the first frame does. (The scene goes on: nothing that
    // moves is held with it.)
    const {
      hold,
      hide: unready,
      drawing,
    } = background
      ? background.drawable(counts.frames > 0 ? shownLast : null)
      : { hold: false, hide: [], drawing: null };
    if (hold || holdFrames()) {
      if (heldSince === null) heldSince = performance.now();
      // (the clock with it, where programs are made: not for the tests'
      // holdFrames, which hold every frame)
      if (hold) holdClock();
      counts.heldFrames++;
      // (what it would have left out, drawn: nothing is shown new)
      counts.leftOut = unready.length;
      invalidate();
      if (settled && onSettled) {
        onSettled();
      }
      return;
    }
    if (heldSince !== null) {
      // (the held frames' wait isn't the frames' own: Auto leaves it out)
      frameTimer.skip(performance.now() - heldSince);
      heldSince = null;
    }
    // (held for a frame or an edit: drawn at the held clock, which goes on
    // as the next frame begins)
    if (clockHeldAt !== null) goOnNext = true;
    drawnClock = now;
    // (the loop's frames: one drawn at once besides them is no gap, nor is
    // the time at rest before the loop began)
    if (looped) {
      const drawnAt = performance.now();
      const gap = lastDrawnAt === null ? null : (drawnAt - lastDrawnAt) / 1000;
      if (gap !== null) {
        frameGaps.push(gap);
        if (frameGaps.length > FRAME_GAPS_KEPT) frameGaps.shift();
      }
      lastDrawnAt = drawnAt;
    }
    unready.forEach((object) => (object.visible = false));
    counts.leftOut = unready.length;
    if (unready.length) counts.leftOutFrames++;
    shownLast = drawing ? new Set(drawing) : new Set();
    if (shadowsDirty) {
      // In every frame anything has moved in, however slow the frames
      renderer.shadowMap.needsUpdate = true;
      shadowsDirty = false;
      counts.shadowFrames++;
      counts.lastShadowFrame = counts.frames + 1;
    }
    // The programs made in this frame, if pieces move in it
    const programsBefore = programCount();
    // (at rest, what was made behind the first frame drawn once, one thing
    // at a time, under this frame: its shadow too, which this frame then
    // draws over)
    if (background && background.warm()) {
      renderer.shadowMap.needsUpdate = true;
    }
    // The first render updates the shadow maps, if they need it
    if (frontContext) {
      drawFront();
    } else {
      counts.frontCalls = 0;
    }
    // The faded pieces, and those of a see-through theme color, are
    // see-through: drawn twice, in front and here, they would show twice as
    // strong. With a front canvas they are drawn there only, over the
    // interface and the whole frame under it, glass at every tier too, the
    // glass behind glass with it (glass.js).
    const hidden = frontContext
      ? Object.keys(meshes)
          .filter(
            (key) => meshes[key].material.transparent && meshes[key].visible
          )
          // (and the inside of their sides, which shows only through them:
          // in front, they cover it whole)
          .flatMap((key) =>
            [meshes[key], nearMeshes[key], innerMeshes[key]].filter(
              (mesh) => mesh && mesh.visible
            )
          )
          // (and the last move's outline, which goes with its pieces: where
          // they are see-through, only their depth there keeps it a line
          // round them)
          .concat(outlines.visible(), glass.frontOnly())
          // ANALYSIS-3D: and the suggestions, see-through as they fade and
          // where they are weak
          .concat(suggestions.group.visible ? [suggestions.group] : [])
      : [];
    hidden.forEach((mesh) => (mesh.visible = false));
    // (the stack counts stay at their own order, 2, after High's frame copy
    // (glass.js): a count is never in what glass refracts, so a count seen
    // through glass is not drawn there at High; it would otherwise show as
    // a refracted ghost under a glass stack's own count, and change at a
    // turn's ends, whose front pass copies no counts)
    // (without a front canvas, this pass draws the glass, as the pass with
    // the glass does)
    if (!frontContext) glass.drawIds(camera);
    glass.inFront(!frontContext);
    try {
      renderer.render(scene, camera);
    } finally {
      glass.inFront(false);
      hidden.forEach((mesh) => (mesh.visible = true));
      unready.forEach((object) => (object.visible = true));
    }
    if (moving > 0) {
      counts.movingPrograms += programCount() - programsBefore;
    }
    // (in a frame after the first, on the page's thread)
    if (counts.frames > 0) {
      counts.framePrograms += programCount() - programsBefore;
    } else {
      counts.firstFrameAt = performance.now();
    }
    counts.frames++;
    counts.pieces = Object.values(meshes).reduce(
      (sum, mesh) => sum + (mesh.visible ? mesh.count : 0),
      0
    );
    counts.faded = Object.keys(meshes).reduce(
      (sum, key) =>
        sum +
        (key.endsWith(FADED) && meshes[key].visible ? meshes[key].count : 0),
      0
    );
    counts.contacts = contact.count();
    counts.counts = stackCounts.count();
    counts.marks = marks.count();
    counts.highlights = highlights.count();
    counts.roads = roads.count();
    // ANALYSIS-3D
    counts.suggestions = suggestions.count();
    // ANALYSIS-3D: end
    counts.outlines = outlines.count();
    counts.calls = renderer.info.render.calls;
    counts.triangles = renderer.info.render.triangles;
    // (no next frame comes where nothing moves: on from here)
    if (goOnNext && !looping()) resumeClock();
    if (settled && onSettled) {
      onSettled();
    }
  };

  const cancel = () => {
    if (pending !== null) {
      cancelAnimationFrame(pending);
      pending = null;
    }
  };

  // Whether the frame loop runs: while something animates or the view moves
  const busy = () =>
    (animations.length > 0 || driver !== null || waitingMove !== null) && !lost;
  // Whether the frame loop runs: while something animates or the view
  // moves. A move waiting for its programs with nothing else moving draws
  // no frame of an unchanged picture: whether it may start is looked at
  // every WAIT_POLL_MS (and the background's wake gives a frame for what a
  // frame waited for), and a frame is drawn once it may.
  const looping = () => {
    if (lost) return false;
    if (driver !== null) return true;
    if (!waitingMove) return animations.length > 0;
    // (the waiting move's own motions and fades stand still)
    const own = new Set(waitingMove.motions);
    const fades = new Set(waitingMove.fades);
    return (
      animations.some((animation) => animation !== pieceMotion) ||
      [...motions.values()].some((motion) => !own.has(motion)) ||
      [...fadeLater.keys()].some((id) => !fades.has(id))
    );
  };
  let waitPoll = null;
  const pollWaiting = () => {
    if (waitPoll !== null || !waitingMove || looping()) return;
    waitPoll = setTimeout(() => {
      waitPoll = null;
      if (!waitingMove || paused || disposed || lost || looping()) return;
      if (!background || background.canStart(waitingMove.objects)) {
        invalidate();
      } else {
        pollWaiting();
      }
    }, WAIT_POLL_MS);
  };
  // (a frame drawn: the next, while the loop runs; else, the loop ended, a
  // look at the move waiting, if one does)
  const loopOn = () => {
    if (looping()) {
      invalidate();
      loopAsked = true;
    } else {
      loopEnded();
      pollWaiting();
    }
  };

  // Whether nothing animates or waits to, and the view is not driven
  const atRest = () => !animations.length && driver === null && queued === null;

  // Asks for a frame. While something animates, this is the frame loop:
  // each frame asks for the next until the last animation has ended.
  const invalidate = () => {
    if (paused || disposed || stepping || pending !== null) {
      return;
    }
    pending = requestAnimationFrame(() => {
      pending = null;
      draw(true);
      loopOn();
    });
  };

  // Draws a frame now. (An ease taken over from the 2D board, which starts
  // with the first frame of the loop that draws it, does not start here:
  // startOf.)
  let drawingNow = false;
  const drawNow = () => {
    cancel();
    drawingNow = true;
    try {
      draw();
    } finally {
      drawingNow = false;
    }
    loopOn();
  };

  // Draws a frame now, or, while the frame loop runs, leaves it to the loop's
  // next frame, so that no frame is drawn twice
  const render = () => {
    if (busy()) {
      invalidate();
    } else {
      drawNow();
    }
  };

  // Ends the animations of every turn at once, with everything where it
  // ends, and puts what waited for them where it belongs. Returns whether
  // there were any.
  const finishTurns = () => {
    const ended = animations.filter((animation) => animation.turn);
    const waiting = queued;
    if (!ended.length && !waiting) {
      return false;
    }
    animations = animations.filter((animation) => !ended.includes(animation));
    ended.forEach((animation) => animation.finish());
    queued = null;
    decision = null;
    if (waiting && waiting.squares) {
      api.setSquares(waiting.squares);
    }
    if (waiting && waiting.pieces) {
      api.setPieces(waiting.pieces, waiting.pieceCounts, {
        rode: waiting.turn,
      });
    }
    writeMoved();
    return true;
  };
  // As finishTurns, and says so if nothing animates now
  const finishTurnsAndSettle = () => {
    if (finishTurns() && !animations.length && onSettled) {
      onSettled();
    }
  };

  // Whether a turn is under way or waits to be
  const turning = () =>
    queued !== null || animations.some((animation) => animation.turn);

  // How a change of the squares or the pieces for `turn` (layout.boardTurn's,
  // or null) is shown, the same for both of a turn's: "fresh", animated from
  // the board at rest; "on", a turn taking over from the turn under way, from
  // where it has the board; "queue", once the turns under way have ended,
  // turning on from there; or "snap", at once, with every turn ended. A flip
  // is never taken over: it, or a turn during it, waits.
  const decide = (turn, animate) => {
    if (turn && decision && decision.turn === turn) {
      return decision.how;
    }
    let how = "snap";
    if (turn && animate && !paused && !lost) {
      const running = animations.filter((animation) => animation.turn);
      if (queued) {
        how = "queue";
      } else if (!running.length) {
        how = "fresh";
      } else if (
        turn.kind === "turn" &&
        running.every((animation) => animation.turn.kind === "turn")
      ) {
        how = "on";
      } else {
        how = "queue";
      }
    }
    if (turn) {
      decision = { turn, how };
    }
    return how;
  };
  // Keeps `turn`'s change to show once the turns under way have ended, as
  // one turn with any already waiting
  const enqueue = (turn) => {
    if (!queued) {
      queued = { turn, last: turn };
    } else if (queued.last !== turn) {
      queued.turn = composeTurns(queued.turn, turn);
      queued.last = turn;
    }
    return queued;
  };
  // Starts what waited for the turns that have just ended
  const startQueued = () => {
    const { turn, squares, pieces, pieceCounts } = queued;
    queued = null;
    decision = null;
    if (squares) {
      api.setSquares(squares, { turn, animate: true });
    }
    if (pieces) {
      api.setPieces(pieces, pieceCounts, { turn, animate: true });
    }
  };
  // Whether two objects have the same fields, each the same thing
  const sameFields = (a, b, same) => {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => same(a[key], b[key]))
    );
  };
  const plain = (value) =>
    Boolean(value) && Object.getPrototypeOf(value) === Object.prototype;
  // Whether two fields are the same: the same thing, or plain objects with
  // the same fields (a piece's `askew`, made anew each time it is placed)
  const sameField = (a, b) =>
    a === b || (plain(a) && plain(b) && sameFields(a, b, (x, y) => x === y));
  // Whether two lists hold the same things: objects with the same fields
  const sameList = (a, b) =>
    a.length === b.length &&
    a.every((item, i) => sameFields(item, b[i], sameField));
  const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

  // Context loss
  const contextLost = (event) => {
    if (disposed) {
      return;
    }
    event.preventDefault();
    lost = true;
    cancel();
    loopEnded();
    dropBackground(false);
    clearFront();
    // Its owner hears of the loss, not of the turn's end
    finishTurns();
    if (onContextLost) {
      onContextLost();
    }
  };
  const contextRestored = () => {
    if (disposed) {
      return;
    }
    lost = false;
    dropDraft();
    makeEnvironment();
    glass.restore();
    shadowsDirty = true;
    if (onContextRestored) {
      onContextRestored();
    }
    invalidate();
  };
  canvas.addEventListener("webglcontextlost", contextLost);
  canvas.addEventListener("webglcontextrestored", contextRestored);

  // The coordinates on the frame and the marks on the board, which the front
  // pass hides: they belong to the board, not the pieces
  const labelGroup = new Group();
  scene.add(labelGroup);
  const labels = createLabels(labelGroup, invalidate);
  const marks = createMarks(labelGroup, invalidate);
  const contact = createContactShade(scene);
  const stackCounts = createCounts(scene, invalidate);
  // The marks on the squares, which lie on the board and turn with it
  const highlightGroup = new Group();
  body.add(highlightGroup);
  const highlights = createHighlights(highlightGroup);
  // The roads, over the squares' marks, lie on the board too
  const roads = createRoads(highlightGroup);
  // ANALYSIS-3D: the suggested moves (suggestions.js): on the board, turning
  // with it, and drawn with the pieces in the front pass too
  const suggestions = createSuggestions(body, () => invalidate());
  // Those given and not yet shown ({ shapes, options }), whether the ones
  // shown were taken away to wait for them, and whether any fade now. Their
  // fades are stepped apart from `animations`: an engine gives new ones
  // again and again, and a turn of the board that waits for the animations
  // to end must not wait for those.
  // The evaluation bar on the panel (evalBar.js), and whether it moves now
  // (its threshold measured in the pixels the camera draws now)
  const drawnSize = new Vector2();
  const evalBar = createEvalBar(
    scene,
    () => invalidate(),
    (a, b) => {
      camera.updateMatrixWorld();
      a.project(camera);
      b.project(camera);
      renderer.getDrawingBufferSize(drawnSize);
      return Math.hypot(
        ((a.x - b.x) * drawnSize.x) / 2,
        ((a.y - b.y) * drawnSize.y) / 2
      );
    }
  );
  let evalBarMoving = false;
  let suggestionsPending = null;
  // The last given, as JSON: the same again asks for nothing
  let suggestionsGiven = null;
  let suggestionsHeld = false;
  let suggestionsFading = false;
  const showSuggestions = (shapes, { animate, colors, rim, font }) => {
    suggestionsFading = suggestions.set(shapes, {
      animate: animate && !paused && !lost,
      now: clock(),
      colors,
      rim,
      font,
    });
  };
  // In each frame: the suggestions given are shown once no piece moves
  // (those shown before fade out meanwhile, so that no piece flies through
  // an arrow), and their fades move on
  const stepSuggestions = (now) => {
    if (suggestionsPending) {
      const { shapes, options } = suggestionsPending;
      if (moving > 0 && options.animate && !paused && !lost) {
        if (!suggestionsHeld) {
          suggestionsHeld = true;
          showSuggestions({ arrows: [], pieces: [] }, options);
        }
      } else {
        suggestionsPending = null;
        suggestionsHeld = false;
        showSuggestions(shapes, options);
      }
    }
    if (suggestionsFading) {
      suggestionsFading = !suggestions.step(now);
    }
    if (evalBarMoving) {
      evalBarMoving = !evalBar.step(now);
    }
    if (suggestionsPending) {
      invalidate();
    }
  };
  // ANALYSIS-3D: end
  // The last move's outline round its pieces (setOutlined), and their ids
  const outlines = createOutlines(scene, { flat, cap });
  let outlinedIds = new Set();
  // How much of each piece's outline shows, by id, while any does:
  // { share, from, to, start }, on its way from `from` to `to` since `start`
  // (null at rest); and whether one has changed since they were written
  const outlineShares = new Map();
  let outlinesMoved = false;

  // Each piece's and square's seed (layout.pieceSeed), by id
  const seeds = new Map();
  const seedOf = (id) => {
    if (!seeds.has(id)) {
      seeds.set(id, pieceSeed(id));
    }
    return seeds.get(id);
  };
  // A geometry of the board's squares with their aSquare, aSquareFrame and
  // aSquareAngle (its own: they are freed with the geometry)
  const squaresGeometry = (geometry, count) => {
    [
      ["aSquare", 4],
      ["aSquareFrame", 4],
      ["aSquareAngle", 1],
    ].forEach(([name, size]) =>
      geometry.setAttribute(
        name,
        new InstancedBufferAttribute(new Float32Array(count * size), size)
      )
    );
    return geometry;
  };

  // Every piece's and surface's colours and materials from the theme and
  // the materials last given (looks.js applyLooks), and the squares'
  // colours to lay; returns whether any alpha drawn or any glass changed
  const applyAll = () => {
    const applied = applyLooks(
      { pieces: materials, surfaces: surfaceSlots },
      sceneColors,
      resolved,
      { lowGlass: QUALITY[tier].glass === "today" }
    );
    looksShown = { pieces: applied.pieces, surfaces: applied.surfaces.looks };
    const colors = applied.surfaces.colors;
    squareColors = colors.squares;
    groundColors = colors.grounds;
    rings = colors.rings || NO_RINGS;
    return applied.glassChanged;
  };

  const removeMesh = (mesh) => {
    if (mesh) {
      scene.remove(mesh);
      mesh.geometry.dispose();
    }
    return null;
  };

  const tint = new Color();
  // Each square's color in a layer, `name` "ground" or "inset", into `shown`:
  // the theme's, tinted by its ring's, or part-way to it from what its place
  // showed before
  const colorLayer = (mesh, colors, ringColors, name, shown) => {
    const size = Math.round(Math.sqrt(squareList.length));
    squareList.forEach((square, i) => {
      const ring = shownRing(square.ring, size, rings);
      tint.set((ringColors[ring] || colors)[square.dark ? 1 : 0]);
      const from = fadeFrom && fadeFrom[i];
      if (from && fade < 1) {
        tint.lerpColors(from[name], tint, fade);
      }
      shown[i] = (shown[i] || new Color()).copy(tint);
      if (mesh) {
        mesh.setColorAt(i, tint);
      }
    });
    shown.length = squareList.length;
    if (mesh && mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
  };
  // Each square's slot and seed, in its aSquare on the ground and the shape,
  // each its own layer's slot (looks.js squareSlot: on a styled board the
  // ground's is the slot its colour comes from, the shape's its square's):
  // on a new theme, new materials or new squares, never in a fade's frames.
  // Through a flip's cross-fade, its third value is the layer's slot in the
  // square on the other side of the fade (the new one while the old is
  // held, the old one after), whose roughness, metalness, sheen and
  // clearcoat its own ease into and out of (colorSquares' uMatBlend), so
  // that they never jump. Its fourth is the angle its pattern runs at in its
  // own frame, and its aSquareFrame its mirror and its place in a One
  // Piece pattern, by its layer's slot's Layout, Angle, Rings and Ring
  // Angle (layout.js squarePattern, patternFrame), as its pattern is
  // (through a flip the square drawn changes, and its frame with it, where
  // the pattern is faded out); and its aSquareAngle the angle by which its
  // Scale X, Y and Z are laid on the board's axes (squarePattern's
  // boardAngle: a One Piece inside's angle on the board, else 0, its scales
  // turned with its pattern: textures.js surfaceAt).
  const slotSquares = () => {
    counts.squareSlotWrites++;
    const size = Math.round(Math.sqrt(squareList.length));
    const given = Boolean(sceneColors && looksShown);
    const slotOf = (layer) => (square) =>
      given ? squareSlot(square, sceneColors, layer) : "board1";
    const frameOf = (layer) => (square) => {
      const laying = given
        ? squareLaying(square, sceneColors, looksShown.surfaces, layer)
        : null;
      const { angle, seamless, boardAngle } = squarePattern(
        laying,
        square.file,
        square.rank,
        size
      );
      return {
        ...patternFrame(angle, square, size, seamless),
        seamless,
        angle: boardAngle,
      };
    };
    const others = heldSquares
      ? squareList
      : fadeFrom
      ? fadeFrom.map(({ square }) => square)
      : null;
    [
      ["ground", board],
      ["shape", insets],
    ].forEach(([layer, mesh]) => {
      const slots = patternSquares().map(slotOf(layer));
      const frames = patternSquares().map(frameOf(layer));
      squareSlots[layer] = slots;
      const blendSlots = others ? others.map(slotOf(layer)) : slots;
      const attribute = mesh && mesh.geometry.getAttribute("aSquare");
      const frame = mesh && mesh.geometry.getAttribute("aSquareFrame");
      const angles = mesh && mesh.geometry.getAttribute("aSquareAngle");
      if (!attribute || !frame || !angles) {
        return;
      }
      patternSquares().forEach((square, i) => {
        const { turn, mirror, place, seamless, angle } = frames[i];
        attribute.setXYZW(
          i,
          seedOf(square.coord),
          SQUARE_SLOTS[slots[i]] || 0,
          SQUARE_SLOTS[blendSlots[i]] || 0,
          turn
        );
        frame.setXYZW(i, mirror, place[0], place[1], seamless ? 1 : 0);
        angles.setX(i, angle);
      });
      attribute.needsUpdate = true;
      frame.needsUpdate = true;
      angles.needsUpdate = true;
    });
    writeSeamless();
  };
  // The frame laid One Piece (its material's layout): one pattern over
  // it, fixed to the frame itself, as the board lies unturned (Craig,
  // 2026-11-29: "Frame shouldn't change when board is transformed"): at 0
  // along the room's x, left to right from White's seat, its scales on the
  // room's axes (materials.js setSurfaceSeamless); null along its rails.
  // The board's sides (the body's, which turns with the squares) take the
  // same in the body's own frame, riding it as it turns. Neither turns,
  // flips or fades with the board.
  const UNTURNED = boardSquares({ size: 1, transform: [0, 0] })[0];
  const seamlessOf = () => {
    const look = looksShown && looksShown.surfaces.frame;
    if (!look || !isSeamless(look.layout)) {
      return null;
    }
    // (at its angle in the room, as an unturned board's One Piece square
    // at that angle: within (−90°, 90°])
    const { angle } = squarePattern(
      { layout: "each", angle: look.angle },
      0,
      0,
      1
    );
    const { turn, mirror } = patternFrame(angle, UNTURNED, 1, true);
    return { yaw: 0, mirror, turn, angle };
  };
  const writeSeamless = () => {
    const seamless = seamlessOf();
    setSurfaceSeamless(slabMaterial, seamless);
    setSurfaceSeamless(frameMaterial, seamless);
  };
  const colorSquares = () => {
    colorLayer(board, groundColors, rings.grounds, "ground", groundShown);
    colorLayer(insets, squareColors, rings.squares, "inset", insetShown);
    // The squares' marks fade by place as their colours do
    highlights.setPlaceFade(fadeFrom ? fade : 1);
    roads.setPlaceFade(fadeFrom ? fade : 1);
    // and their patterns fade out and back over the cross-fade, gone at its
    // middle, where each place's changes to its new square's: never seen to
    // jump
    if (heldSquares && (!fadeFrom || fade >= 0.5)) {
      heldSquares = null;
      placeSquares();
      slotSquares();
    }
    const strength = fadeFrom ? Math.abs(2 * fade - 1) : 1;
    // How far each square's numbers have eased to the other side's: as far
    // as its colour, from the held square's toward the new one's, then from
    // the old one's (its third slot now) back to its own
    const blend = fadeFrom ? (heldSquares ? fade : 1 - fade) : 0;
    [boardMaterial, insetMaterial].forEach((material) => {
      const { uniforms } = material.userData;
      uniforms.uMatFade.value = strength;
      if (uniforms.uMatBlend) {
        uniforms.uMatBlend.value = blend;
      }
    });
  };

  const removeInsets = () => {
    if (insets) {
      body.remove(insets);
      insets.dispose();
      insets.geometry.dispose();
    }
    return null;
  };

  const matrix = new Matrix4();
  const position = new Vector3();
  const quaternion = new Quaternion();
  const standing = new Quaternion();
  const sized = new Vector3(1, 1, 1);
  const Y = new Vector3(0, 1, 0);
  const Z = new Vector3(0, 0, 1);
  const onEdge = new Quaternion().setFromAxisAngle(Z, Math.PI / 2);

  // A square's matrix (layout.squares's), `y` above the board: turned by its
  // yaw, the board's turns, which its shape doesn't show but its texture does
  const squareMatrix = ({ x, z, yaw = 0 }, y) => {
    position.set(x, y, z);
    return matrix.makeRotationY(yaw).setPosition(position);
  };

  // Lays the board style's shapes on squareList, one above each square's
  // ground, making their mesh anew when the number of squares changes; with a
  // blank style there are none
  const placeInsets = () => {
    if (!squareShape || !squareList.length) {
      insets = removeInsets();
      return;
    }
    if (!insets || insets.instanceMatrix.count !== squareList.length) {
      insets = removeInsets();
      insets = new InstancedMesh(
        squaresGeometry(insetGeometry(squareShape), squareList.length),
        insetMaterial,
        squareList.length
      );
      insets.frustumCulled = false;
      insets.receiveShadow = true;
      body.add(insets);
    }
    patternSquares().forEach((square, i) =>
      insets.setMatrixAt(i, squareMatrix(square, INSET_LIFT))
    );
    insets.instanceMatrix.needsUpdate = true;
  };
  // The ground's and the shapes' matrices, by the squares whose patterns
  // are drawn (each place's, so the same place either way)
  const placeSquares = () => {
    if (board) {
      patternSquares().forEach((square, i) =>
        board.setMatrixAt(i, squareMatrix(square, 0))
      );
      board.instanceMatrix.needsUpdate = true;
    }
    placeInsets();
  };

  // How near the pieces are drawn to where the 2D board has them, from 0
  // (where they are placed) to 1, and where it has them, by id
  // (layout.flatPlaces)
  let flatness = 0;
  let flatPlaces = new Map();
  // How plain the scene is drawn, from 0 to 1: as the 2D and 2.5D boards are,
  // with no materials, pool of light or disorder (setPlain)
  let plainness = 0;
  // How tall everything on the board is drawn, as a share: the 2D board's
  // pieces have next to no height, which can't be seen from straight above
  // but by the shadows, that would lie long beside a capstone
  const squash = () => 1 - (1 - FLAT_HEIGHT) * flatness;
  // A placement's matrix: `scale` (default 1) scales the piece about its base
  // A flat or wall part-way through standing up or lying down (`stand`, from
  // 0 lying to 1 standing) is turned on its edge as far, resting on its base
  const pieceMatrix = ({ kind, x, y, z, yaw, scale = 1, stand }) => {
    quaternion.setFromAxisAngle(Y, yaw || 0);
    if (stand !== undefined && kind !== "cap") {
      position.set(x, y + (standingTop(stand) / 2) * scale, z);
      quaternion.multiply(standing.setFromAxisAngle(Z, (stand * Math.PI) / 2));
    } else if (kind === "flat") {
      position.set(x, y + (FLAT_THICKNESS / 2) * scale, z);
    } else if (kind === "wall") {
      position.set(x, y + (FLAT_SIZE / 2) * scale, z);
      quaternion.multiply(standing.copy(onEdge));
    } else {
      position.set(x, y, z);
    }
    matrix.compose(position, quaternion, sized.setScalar(scale));
    // (squashed onto the board, whatever way it is turned: squash)
    const tall = squash();
    if (tall !== 1) {
      for (let i = 1; i < 16; i += 4) matrix.elements[i] *= tall;
    }
    return matrix;
  };

  // writePieces's scratch, emptied and filled again in each call: the
  // pieces of each mesh, and what lies on each piece
  const groups = {};
  const above = new Map();
  // And, of the pieces on their way to or from where they rest, over it:
  // how near each is to it (1 there, none SELECTED_LIFT or more above it)
  // and the height it rests on there, by id; the piece each of those lies
  // on as it will rest (or rested), where it is not on it yet, by that
  // lower piece's id; and each one's board shade's placement, kept by id
  const nearness = new Map();
  const floors = new Map();
  const nearlyOn = new Map();
  const contactOf = new Map();
  const shadePlaces = new Map();
  // How much air lies under each piece as drawn, by id: between it and what
  // it is over, and under that, down to the board (airUnder); for glass,
  // which tells a stack from a piece in the air over it by this
  const airOf = new Map();
  // What lies on the piece `id` as last written, touching it or coming down
  // to it (or going up from it); and how dark its stack contact is: as the
  // piece on it is solid, and as near as that is to lying on it
  const stackedOn = (id) => above.get(id) || nearlyOn.get(id);
  const stackContactOf = (id, upper) =>
    solidity(upper) * (above.has(id) ? 1 : contactOf.get(id));
  // Writes the pieces of the mesh `key` (groups[key], in that order) into it,
  // with what lies on each
  const writeMesh = (key) => {
    const mesh = meshes[key];
    const list = groups[key] || [];
    const count = Math.min(list.length, mesh.userData.capacity);
    for (let i = 0; i < count; i++) {
      mesh.setMatrixAt(i, pieceMatrix(list[i]));
    }
    mesh.count = count;
    mesh.visible = count > 0;
    mesh.instanceMatrix.needsUpdate = true;
    // Each piece's seed, and how far what lies on it is off its middle, in
    // the room, as drawn (the piece above's x and z less its own): set
    // askew on it (stacking), or moving on or off it
    const aPiece = mesh.geometry.getAttribute("aPiece");
    for (let i = 0; i < count; i++) {
      const piece = list[i];
      const upper = stackedOn(piece.id);
      aPiece.setXYZ(
        i,
        seedOf(piece.id),
        upper ? upper.x - piece.x : 0,
        upper ? upper.z - piece.z : 0
      );
    }
    aPiece.needsUpdate = true;
    // And for glass (glass.js), a glass mesh's alone (none at Low): the air
    // under it, and how near what lies on it is to lying on it (1 at rest,
    // fading to none SELECTED_LIFT over)
    if (glass.isGlass(key)) {
      const aGlassStack = mesh.geometry.getAttribute("aGlassStack");
      for (let i = 0; i < count; i++) {
        const id = list[i].id;
        aGlassStack.setXY(
          i,
          airOf.get(id) || 0,
          above.has(id) ? 1 : contactOf.get(id) || 0
        );
      }
      aGlassStack.needsUpdate = true;
      // (whether any of them, a face or a border of its own opaque,
      // carries a piece whose base is glass, lying on it or near to:
      // glass.js draws their tops under it, GLASS_SOLID_UNDER)
      const { uFaceAlpha, uEdgeAlpha } = materials[key].userData.uniforms;
      mesh.userData.glassUnder =
        (uFaceAlpha.value >= 1 || uEdgeAlpha.value >= 1) &&
        list.slice(0, count).some((piece) => {
          const upper = stackedOn(piece.id);
          return (
            Boolean(upper) &&
            solidity(upper) < 0.999 &&
            (above.has(piece.id) || contactOf.get(piece.id) > 0)
          );
        });
    }
    if (mesh.instanceColor) {
      for (let i = 0; i < count; i++) {
        const piece = list[i];
        const upper = stackedOn(piece.id);
        // A mini piece's on a mini piece is as much smaller (0 for 1)
        const scale = upper && upper.scale !== undefined ? upper.scale : 1;
        mesh.instanceColor.setXYZ(
          i,
          upper
            ? STACK_KINDS[upper.kind] -
                STACK_SOLID * (1 - stackContactOf(piece.id, upper))
            : 0,
          upper ? upper.yaw || 0 : 0,
          scale === 1 ? 0 : scale
        );
      }
      mesh.instanceColor.needsUpdate = true;
    }
  };

  // The order the see-through meshes are drawn in, after the opaque things
  // (0, with the opaque sides of see-through pieces among them), the board's
  // marks (0.5, marks.js) and the contact shades (0.75, contact.js): each
  // see-through mesh's near surface just before it (0.9 and 1.4), those of a
  // see-through theme color (1) first, then the faded pieces (1.5). So a
  // see-through piece shows the board and the opaque things behind it, and
  // hides any see-through surface behind it; a faded piece is hidden by a
  // see-through one in front of it. The last move's outline (1.2,
  // outline.js) comes between: after the see-through pieces, whose near
  // surfaces hide its far side behind them, and before the faded ones, which
  // it hides only where its line lies in front of them. All come before the
  // stack counts (2, counts.js), which lie on top of the stacks and so are
  // never dimmed by them; but a count behind a faded pile, seen through it,
  // is hidden by the pile's near surface, as a see-through piece behind it
  // would be.
  // Opaque meshes keep three.js's own order.
  const orderSeeThrough = () => {
    // Which meshes are glass, and their materials (glass.js); the pieces
    // written again when that changes (a glass mesh's hold what its glass
    // tells a stack by, writeMesh)
    if (
      glass.update(
        { meshes, nearMeshes, innerMeshes },
        looksShown ? looksShown.pieces : null
      )
    ) {
      piecesMoved = true;
    }
    Object.keys(meshes).forEach((key) => {
      const mesh = meshes[key];
      const faded = key.endsWith(FADED);
      mesh.renderOrder = !mesh.material.transparent ? 0 : faded ? 1.5 : 1;
      nearMeshes[key].renderOrder = mesh.renderOrder - 0.1;
      // A see-through piece's shadow is as dark as it is solid, and a faded
      // one casts none
      mesh.customDepthMaterial = faded
        ? noShadow
        : mesh.material.transparent
        ? shadowMaterials[key]
        : undefined;
    });
  };

  // How solid a piece is, as its contact shades are dark: the alpha of
  // the surface it rests on (a wall's side, a flat's or a capstone's face),
  // 1 for an opaque piece; glass's, at Medium and High, GLASS_SHADOW of that
  const solidity = ({ color, kind }) => {
    const material = materials[color + kind];
    if (!material || !material.transparent) {
      return 1;
    }
    const { uFaceAlpha, uEdgeAlpha } = material.userData.uniforms;
    const alpha = kind === "wall" ? uEdgeAlpha.value : uFaceAlpha.value;
    return alpha < 1 && glass.isGlass(color + kind)
      ? alpha * GLASS_SHADOW
      : alpha;
  };

  // How dark a piece's contact shade is under it, inside its footprint
  // (contact.js CONTACT_UNDER): as round it, but for a see-through piece's
  // (by its alpha, contact.js underShare: no step where it turns opaque)
  const underOf = ({ color, kind }, opacity) => {
    const material = materials[color + kind];
    if (!material || !material.transparent) {
      return opacity;
    }
    const { uFaceAlpha, uEdgeAlpha } = material.userData.uniforms;
    const alpha = kind === "wall" ? uEdgeAlpha.value : uFaceAlpha.value;
    return opacity * underShare(alpha);
  };

  // Each near-surface mesh is drawn with its mesh, with as many pieces, while
  // that is see-through; and so are a solid flat's or wall's opaque sides
  // while its faces are see-through and its sides are not
  const showNear = () => {
    counts.nearSurfaces = 0;
    counts.innerSides = 0;
    Object.keys(meshes).forEach((key) => {
      const mesh = meshes[key];
      const near = nearMeshes[key];
      near.count = mesh.count;
      near.visible = mesh.visible && mesh.material.transparent;
      counts.nearSurfaces += near.visible ? 1 : 0;
      // (A see-through side is drawn from outside only, nearest surface
      // first, as the faces are)
      const inner = innerMeshes[key];
      if (inner) {
        const { uFaceAlpha, uEdgeAlpha } = mesh.material.userData.uniforms;
        inner.count = mesh.count;
        inner.visible =
          near.visible && uEdgeAlpha.value >= 1 && uFaceAlpha.value < 1;
        counts.innerSides += inner.visible ? 1 : 0;
      }
    });
    // and the glass's twins and patches with them
    glass.sync(camera);
  };

  // Where each outlined piece's hull was brought up to as last written, by
  // id: writeOutlines's { y, onPiece }, or null
  const outlineBases = new Map();

  // The last move's outline, round its pieces as drawn (`drawn`, placed's,
  // and whether each is drawn `faded`): but a faded one, which is never one
  // of them (a move carries at most the board's size of a stack, and only
  // the pieces under those fade). Each piece is outlined whole, its hull
  // brought up to what it rests on (outline.js): its own base at rest, or
  // on another piece in hand; the top of what is left under it as the
  // lowest in hand rises; where it will rest as it comes down to it in the
  // air, or on the piece it is carried on, where both fly as one, or is
  // just leaving, less than the line's width over it. Whether
  // that is a piece's top or the board's surface is told from the stack (or
  // the pieces drawn together), not from its height: while the board turns,
  // it and the pieces on it are lifted together.
  const writeOutlines = (drawn, faded) => {
    const held = new Set();
    above.forEach((upper) => held.add(upper.id));
    const lifted = new Set();
    placed.forEach((piece) => piece.lifted && lifted.add(piece.id));
    // Each stack's place (stacking.stackKey): its pieces sit askew on it
    const where = stackKey;
    // The top of what stays in each place, lifted pieces and those in the
    // air left out
    const left = new Map();
    drawn.forEach((piece) => {
      if (!lifted.has(piece.id) && !flying.has(piece.id)) {
        const top = piece.y + PIECE_HEIGHT[piece.kind] * (piece.scale || 1);
        left.set(where(piece), Math.max(left.get(where(piece)) || 0, top));
      }
    });
    // Whether the piece in the air lies on another piece as drawn: its base
    // on that one's top, or over it by less than the line's width, so that
    // the hull's part below its base would lie inside it (as a stack's pieces
    // landing on one square fly, or as one leaves the piece under it), their
    // footprints overlapping
    const onAnother = (piece) => {
      const reach = halfWidth(piece);
      for (let i = 0; i < drawn.length; i++) {
        const other = drawn[i];
        if (other === piece || faded[i]) {
          continue;
        }
        const over =
          piece.y - other.y - PIECE_HEIGHT[other.kind] * (other.scale || 1);
        const near = reach + halfWidth(other);
        if (
          over > -STACK_TOLERANCE &&
          over <= OUTLINE_WIDTH &&
          Math.abs(other.x - piece.x) < near &&
          Math.abs(other.z - piece.z) < near
        ) {
          return true;
        }
      }
      return false;
    };
    // The board's surface, lifted with the pieces on it while it turns
    const board = ride ? ride.lift : 0;
    outlineBases.clear();
    const baseOf = (piece) => {
      const rest = restOf(piece);
      const base = rest && flatness ? { ...rest, y: rest.y * squash() } : rest;
      outlineBases.set(piece.id, base);
      return base;
    };
    const restOf = (piece) => {
      if (flying.has(piece.id)) {
        // On another piece, carried on it or just leaving it: on it, as on
        // a piece at rest
        if (onAnother(piece)) {
          return { y: piece.y, onPiece: true };
        }
        // Else where it will rest, so that its bottom line is there as it
        // lands; no higher than it is, on its way up from lower down
        const motion = motions.get(piece.id);
        if (!motion || !motion.to) {
          return null;
        }
        const to = motion.to;
        return {
          y: Math.min(to.y, piece.y),
          onPiece: placed.some(
            (other) =>
              other.id !== piece.id &&
              where(other) === where(to) &&
              other.y < to.y - STACK_TOLERANCE
          ),
        };
      }
      if (lifted.has(piece.id) && !held.has(piece.id)) {
        return left.has(where(piece))
          ? { y: left.get(where(piece)), onPiece: true }
          : { y: board, onPiece: false };
      }
      // On another piece (above's), or on the board
      return { y: piece.y, onPiece: held.has(piece.id) };
    };
    outlines.write(
      drawn.filter((piece, i) => !faded[i] && outlineShares.has(piece.id)),
      pieceMatrix,
      baseOf,
      (piece) => outlineShares.get(piece.id).share
    );
  };

  // The outlines alone, round the pieces as they are drawn now
  const writeOutlinesNow = () => {
    const list = drawnPlaced();
    writeOutlines(
      list.map((piece) => drawnAt(shown.get(piece.id) || piece)),
      list.map((piece) => Boolean(piece.faded) && !fadeLater.has(piece.id))
    );
  };
  // Fades the outlines as far as they are at `now`; returns whether they are
  // all where they are going
  const fadeOutlines = (now) => {
    let ended = true;
    outlineShares.forEach((line, id) => {
      if (line.start === null) return;
      const t = (now - line.start) / FADE_DURATION;
      line.share =
        t >= 1
          ? line.to
          : line.from + (line.to - line.from) * ease(Math.max(t, 0));
      if (t < 1) {
        ended = false;
        return;
      }
      line.start = null;
      if (!line.to) outlineShares.delete(id);
    });
    outlinesMoved = true;
    return ended;
  };

  // A placement for the board shade of `piece`, as it is drawn now: one
  // kept for its id, written over
  const shadePlace = (piece) => {
    let place = shadePlaces.get(piece.id);
    if (!place) {
      place = {};
      shadePlaces.set(piece.id, place);
    }
    place.stand = undefined;
    place.scale = undefined;
    place.yaw = undefined;
    place.faded = undefined;
    return Object.assign(place, piece);
  };
  // Whether `a` (a placement) is drawn over `b`'s place, their footprints
  // overlapping
  // (`overlap`: how far into each other they reach, in squares)
  const overlap = (a, b) => {
    const near = halfWidth(a) + halfWidth(b);
    return Math.min(near - Math.abs(a.x - b.x), near - Math.abs(a.z - b.z));
  };
  const overlaps = (a, b) => overlap(a, b) > 0;
  // What a piece rests on at `place`: below it by SELECTED_LIFT if lifted
  const floorOf = (place) => place.y - (place.lifted ? SELECTED_LIFT : 0);
  // How near `piece` (as drawn) is to resting at `place`, a placement it
  // goes to or comes from, if drawn over it: 1 on what it rests on there,
  // to 0 SELECTED_LIFT above that; 0 if not over it, or if it is in the air
  const nearTo = (piece, place) =>
    place && !place.air && overlaps(piece, place)
      ? 1 - (piece.y - floorOf(place)) / SELECTED_LIFT
      : 0;
  // Whether `a` and `b` (placements where pieces rest) are in the same
  // place: of one stack (stacking.stackKey), each piece perhaps askew on it
  const samePlace = (a, b) => stackKey(a) === stackKey(b);
  // How far a flat or wall (a placement) stands: 0 lying, 1 standing
  const standOf = (piece) =>
    piece.stand !== undefined ? piece.stand : piece.kind === "wall" ? 1 : 0;
  // How high the top of `piece` (a placement as drawn) is: as it stands, if
  // it is part-way through standing up or lying down
  const topOf = (piece) =>
    piece.y +
    (piece.kind === "cap"
      ? PIECE_HEIGHT.cap
      : piece.stand !== undefined
      ? standingTop(piece.stand)
      : PIECE_HEIGHT[piece.kind]) *
      (piece.scale || 1);
  // Where the piece `i` (of placed) rests or goes to rest: where it is
  // placed (`k` 0), and, if it moves, each of its `rests` (from 1 on)
  const restAt = (i, k) =>
    k ? motions.get(placed[i].id).rests[k - 1] : placed[i];
  const restCount = (i) => {
    const motion = motions.get(placed[i].id);
    return motion ? 1 + motion.rests.length : 1;
  };
  // Whether the piece `upper` rests, or goes to or rested, on `lower` (both
  // indices of placed): one of its places is one of `lower`'s, on its top
  const restsOn = (upper, lower) => {
    const ups = restCount(upper);
    const downs = restCount(lower);
    for (let u = 0; u < ups; u++) {
      const up = restAt(upper, u);
      for (let d = 0; !up.air && d < downs; d++) {
        const down = restAt(lower, d);
        if (
          samePlace(up, down) &&
          Math.abs(
            down.y + (down.scale || 1) * PIECE_HEIGHT[down.kind] - up.y
          ) < STACK_TOLERANCE
        ) {
          return true;
        }
      }
    }
    return false;
  };
  // The pieces under way (motions'), each drawn over where it will rest or
  // where it rested or would have come to rest (its `to`, or one of its
  // `rests`, restsLeft's, where that is not in the air, nor at `to`'s place,
  // where `to` is what it rests on): shaded as near as it is to resting
  // there, by its height over what it rests on there: whole on it, fading
  // to none SELECTED_LIFT above it, where a chosen piece is lifted to. So a
  // piece landing, coming down in place, is shaded more as it comes down,
  // one taking off or rising less as it goes up, and one away from both,
  // none. On the board (or the table) that is its contact shade, drawn under
  // it. (A piece tucked into a mini pile, which goes round its stack, is
  // not.) Fills nearness and floors.
  // And the stack contacts of the pieces that rest (or rested, or will
  // rest) one on another, where one of them is under way: as near as the
  // upper is drawn to the lower's top, whatever either is doing (whole
  // touching, so pieces carried together keep it; none SELECTED_LIFT over,
  // or as it slides off the side), and as flat as the lower lies (none while a wall stands, as one a
  // capstone flattens). Fills nearlyOn and contactOf.
  const gradeNear = (drawn, faded) => {
    nearness.clear();
    floors.clear();
    nearlyOn.clear();
    contactOf.clear();
    const going = [];
    for (let i = 0; i < drawn.length; i++) {
      const piece = drawn[i];
      const id = piece.id;
      const motion = piece === placed[i] ? null : motions.get(id);
      if (!motion || !underWay.has(id) || motion.tuck || faded[i]) {
        continue;
      }
      going.push(i);
      let near = nearTo(piece, motion.to);
      let end = motion.to;
      const rests = motion.rests;
      for (let k = 0; k < rests.length; k++) {
        const away = samePlace(rests[k], motion.to)
          ? 0
          : nearTo(piece, rests[k]);
        if (away > near) {
          near = away;
          end = rests[k];
        }
      }
      if (near > 0) {
        nearness.set(id, Math.min(near, 1));
        floors.set(id, floorOf(end));
      }
    }
    // Each pair with one of them under way, `upper` drawn over `lower`
    const grade = (upper, lower) => {
      const piece = drawn[upper];
      const under = drawn[lower];
      if (
        upper === lower ||
        faded[upper] ||
        faded[lower] ||
        above.has(under.id) ||
        piece.y <= under.y ||
        !overlaps(piece, under)
      ) {
        return;
      }
      // How far it is from lying on it: up over its top, or out to the side
      // over the outer half of their overlap (to SELECTED_LIFT at its edge),
      // whichever is more
      const near = halfWidth(piece) + halfWidth(under);
      const off = Math.max(
        Math.abs(piece.x - under.x),
        Math.abs(piece.z - under.z)
      );
      const gap = Math.max(
        0,
        piece.y - topOf(under),
        SELECTED_LIFT * ((2 * off) / near - 1)
      );
      const flat = under.kind === "cap" ? 1 : 1 - standOf(under);
      const contact = flat * (1 - gap / SELECTED_LIFT);
      if (
        contact > 0 &&
        contact > (contactOf.get(under.id) || 0) &&
        restsOn(upper, lower)
      ) {
        contactOf.set(under.id, Math.min(contact, 1));
        nearlyOn.set(under.id, piece);
      }
    };
    for (let g = 0; g < going.length; g++) {
      for (let j = 0; j < drawn.length; j++) {
        grade(going[g], j);
        grade(j, going[g]);
      }
    }
  };

  // The air under each piece as drawn: the gap between it and the highest
  // piece under it it lies over, plus that one's air; over none, its
  // height. (A faded piece is a floor as any other: a stack's buried
  // pieces hold up the rest of it.) So the pieces of a stack at rest have none,
  // a piece lifted, carried or coming down over a stack (and those on it)
  // the gap between them, smoothly as it moves: a piece under it counts
  // as much as their footprints lie over each other, from none where they
  // meet to whole AIR_EASE of a square in (a piece flying low over a
  // stack, or a mini piece going in beside another, starts to lie over it
  // well within what glass.js takes for one stack, where a floor taken at
  // once showed as the glass under it changing in one frame).
  // Fills airOf; nothing while no mesh is glass (none is at Low).
  const airUnder = (drawn) => {
    airOf.clear();
    if (!glass.hasGlass()) {
      return;
    }
    const order = drawn
      .map((piece, i) => i)
      .sort((a, b) => drawn[a].y - drawn[b].y);
    // (the floors from the lowest top up, so that the highest counts last)
    const byTop = order
      .slice()
      .sort((a, b) => topOf(drawn[a]) - topOf(drawn[b]));
    order.forEach((i) => {
      const piece = drawn[i];
      let air = Math.max(0, piece.y);
      for (let m = 0; m < byTop.length; m++) {
        const lower = drawn[byTop[m]];
        const top = topOf(lower);
        if (top > piece.y + STACK_TOLERANCE) {
          break;
        }
        const over = byTop[m] === i ? 0 : overlap(piece, lower);
        if (over > 0) {
          const t = Math.min(1, over / AIR_EASE);
          air +=
            t *
            t *
            (3 - 2 * t) *
            (Math.max(0, piece.y - top) + (airOf.get(lower.id) || 0) - air);
        }
      }
      airOf.set(piece.id, air);
    });
  };

  // The contact shades as last set
  let shadesShown = [];
  // Writes every piece as drawn now into its mesh, with the contact shades of
  // the pieces at rest and the counts on the pieces where they are drawn
  // `piece` (a placement as it would be drawn) that near to its 2D place;
  // and an unplayed one never off a panel under the board that is drawn
  // shallower than the 3D board's, on its way from or to the 2D board's
  const drawnAt = (piece) => {
    const depth = piece.square ? null : depthShown();
    // (squarely stacked where the scene is plain, but where it is on its way
    // to the piece's 2D place, which is so already)
    const squarely =
      piece.askew && plainness > flatness
        ? (plainness - flatness) / (1 - flatness)
        : 0;
    if (!flatness && !squarely && depth === null) return piece;
    const drawn = { ...piece };
    if (squarely) {
      drawn.x -= piece.askew.dx * squarely;
      drawn.z -= piece.askew.dz * squarely;
      drawn.yaw = (piece.yaw || 0) - piece.askew.yaw * squarely;
    }
    const to = flatness ? flatPlaces.get(piece.id) : null;
    if (to) {
      const mix = (a, b) => a + (b - a) * flatness;
      const shift = piece.square ? 0 : panelShift();
      const scale = piece.scale === undefined ? 1 : piece.scale;
      drawn.x = mix(drawn.x, to.x);
      drawn.y = mix(piece.y, to.y);
      drawn.z = mix(drawn.z, to.z + shift);
      if (scale !== to.scale) drawn.scale = mix(scale, to.scale);
    }
    // (squarely, where it sits askew on its stack)
    if (flatness && piece.askew) {
      drawn.yaw =
        (piece.yaw || 0) - piece.askew.yaw * Math.max(flatness, plainness);
    }
    if (depth !== null && !motions.has(piece.id)) {
      drawn.z = Math.min(drawn.z, layout.panel.z0 + panelShift() + depth - 0.5);
    }
    return drawn;
  };
  const writePieces = () => {
    Object.values(groups).forEach((group) => (group.length = 0));
    above.clear();
    const list = drawnPlaced();
    const drawn = list.map((piece) => drawnAt(shown.get(piece.id) || piece));
    // (what lies on what, and on the board, is told by where they are
    // placed, however near their 2D places they are drawn)
    const placedAt = list.map((piece) => shown.get(piece.id) || piece);
    // Faded or not as placed, but for a piece being buried, which fades as
    // its burier lands
    const faded = list.map(
      (piece) => Boolean(piece.faded) && !fadeLater.has(piece.id)
    );
    // A piece keeps it all the way to its place
    drawn.forEach((piece, i) => {
      const key = piece.color + piece.kind + (faded[i] ? FADED : "");
      (groups[key] = groups[key] || []).push(piece);
    });
    // What lies on each solid piece as drawn: the solid piece whose base is
    // its top, in the same place. A lifted piece (layout.pieceTransforms)
    // lies on none it has left, only on another lifted one, on its way up
    // and down too. A piece in the air touches nothing.
    // (A stack is told by its square, stacking.stackKey, not where its
    // pieces are drawn: each may sit askew on it)
    const columns = {};
    const lifted = new Set();
    drawn.forEach((piece, i) => {
      if (!faded[i] && !flying.has(piece.id)) {
        const where = stackKey(piece);
        (columns[where] = columns[where] || []).push(i);
      }
      if (list[i].lifted) {
        lifted.add(piece.id);
      }
    });
    Object.values(columns).forEach((column) =>
      column.forEach((i) => {
        const lower = placedAt[i];
        const top = lower.y + PIECE_HEIGHT[lower.kind] * (lower.scale || 1);
        const upper = column.find(
          (j) =>
            Math.abs(placedAt[j].y - top) < STACK_TOLERANCE &&
            lifted.has(list[j].id) === lifted.has(lower.id)
        );
        if (upper !== undefined) {
          above.set(lower.id, drawn[upper]);
        }
      })
    );
    gradeNear(drawn, faded);
    airUnder(drawn);
    Object.keys(meshes).forEach(writeMesh);
    writeOutlines(drawn, faded);
    // On the board, the pieces at rest: where they belong, or waiting to
    // start for their place (a wall that falls when a capstone lands); and
    // those on their way, near where they rest, graded (gradeNear), each
    // drawn as it stands now
    const resting = [];
    drawn.forEach((piece, i) => {
      const id = piece.id;
      let shade =
        placedAt[i] === list[i] || (motions.has(id) && !underWay.has(id))
          ? piece
          : null;
      if (!shade && nearness.has(id) && floors.get(id) <= STACK_TOLERANCE) {
        shade = shadePlace(piece);
        shade.y = Math.min(floors.get(id), 0);
      }
      if (shade && piece !== placedAt[i]) {
        // (as high as it is placed: its shade goes with it to its 2D place)
        shade = shade === piece ? shadePlace(piece) : shade;
        shade.y = placedAt[i].y;
      }
      if (shade && shade.faded && !faded[i]) {
        shade = shade === piece ? shadePlace(piece) : shade;
        shade.faded = false;
      }
      if (shade) {
        resting.push(shade);
      }
    });
    const shades = contactShades(resting);
    const byId = new Map(resting.map((piece) => [piece.id, piece]));
    shades.forEach((shade) => {
      shade.opacity =
        solidity(byId.get(shade.id)) *
        (nearness.has(shade.id) ? nearness.get(shade.id) : 1);
      shade.under = underOf(byId.get(shade.id), shade.opacity);
    });
    if (ride) {
      // The shades of the pieces riding the board, as they lay before it
      // turned, carried with it: each turned with its piece
      const cos = Math.cos(ride.angle);
      const sin = Math.sin(ride.angle);
      const from = new Map(ride.from.map((piece) => [piece.id, piece]));
      contactShades(ride.from).forEach((shade) => {
        const piece = shown.get(shade.id);
        const opacity = solidity(from.get(shade.id));
        shades.push({
          ...shade,
          opacity,
          under: underOf(from.get(shade.id), opacity),
          x: shade.x * cos - shade.z * sin,
          y: shade.y + ride.lift,
          z: shade.x * sin + shade.z * cos,
          yaw: piece ? piece.yaw || 0 : shade.yaw - ride.angle,
        });
      });
    }
    contact.set(shades);
    shadesShown = shades;
    tops.clear();
    drawn.forEach(({ id, kind, x, y, z, scale = 1 }) =>
      tops.set(id, {
        x,
        top: (y + PIECE_HEIGHT[kind] * scale) * squash(),
        z,
        scale,
      })
    );
    stackCounts.place(tops);
  };
  // Writes the pieces if any has moved, and has the shadows follow
  const writeMoved = () => {
    if (piecesMoved) {
      piecesMoved = false;
      writePieces();
      shadowsDirty = true;
    } else if (outlinesMoved) {
      writeOutlinesNow();
    }
    outlinesMoved = false;
  };

  // The size of the board given to setSquares
  const boardSize = () => Math.round(Math.sqrt(squareList.length));

  // Moves `movers` ([{ from, to }]) to their places across the mirror of a
  // flip, all at once from now, over `still`, the board's pieces that stay
  const startFlip = (turn, movers, still) => {
    const start = clock();
    const plan = planFlip(movers, still, boardSize(), turn.normal);
    moving = movers.length;
    movesBegin();
    // The highest the movers are lifted, for the key lamp's shadow
    const raise = Math.max(
      0,
      ...[...plan.paths.values()].map((path) => path.lift || 0)
    );
    // The squares' colours fade over the whole flip
    animations.forEach((animation) => {
      if (animation.turn === turn && animation.fade) {
        animation.duration = plan.duration;
      }
    });
    const place = (t) => {
      movers.forEach(({ from, to }) =>
        shown.set(to.id, flipAt(from, to, plan, t))
      );
      piecesMoved = true;
    };
    animations.push({
      turn,
      raise,
      step(now) {
        const t = (now - start) / plan.duration;
        place(t);
        if (t >= 1) {
          moving = 0;
          return true;
        }
        return false;
      },
      finish() {
        place(1);
        moving = 0;
      },
    });
  };

  // While the gap under the board eases (easeGap), the panel is drawn off
  // where the layout has it, and so is what lies on it: by panelShift(),
  // in z. A piece at rest in the reserve takes all of it (shiftReserve).
  // A motion's piece takes its `panel` share (motion.js panelShare): what
  // it took where it set off (`panel.from`: all of it from the reserve,
  // none from the board), going over to all of it if it ends in the
  // reserve, or to none if it ends on the board, by the share of its time
  // gone by. A motion going on in the reserve as the layout's gap changed
  // (startMotions) is placed anew, its path moved over by that share of the
  // change (motion.js nudgeOf, `panel`), so that it is drawn where it was
  // and lands on its new place; a motion that takes it over goes on with
  // that path (`prior`). So each sets off from where it is drawn and lands
  // where the panel has it then, never off it.
  const panelShift = () => (layout && gapEase ? gapShown - layout.gap : 0);
  // The placement on `motion`'s path at `elapsed`, as drawn on the panel
  const onPanel = (motion, placement, elapsed) => {
    const shift = panelShift() * panelShare(motion, elapsed);
    return shift ? { ...placement, z: placement.z + shift } : placement;
  };
  // Each motion's piece on its path as placeMoving last found it, by id:
  // [placement, elapsed], for shiftReserve to draw on the panel again
  const paths = new Map();

  // Where each piece with a motion is drawn at `now`: `from` until its delay
  // is over (or, going on meanwhile with the motion it took over from, on
  // that one's way), then on its path (motion.placementAt), and where it belongs
  // once it is there, its motion over. The pieces are written again (and
  // the shadows redrawn) only if one is drawn anywhere else than it was.
  const placeMoving = (now) => {
    const wasUnderWay = underWay.size;
    const fading = fadeLater.size;
    underWay.clear();
    flying.clear();
    let changed = false;
    const show = (id, placement) => {
      if (shown.get(id) !== placement) {
        shown.set(id, placement);
        changed = true;
      }
    };
    paths.clear();
    motions.forEach((motion, id) => {
      const elapsed = now - motion.start;
      if (elapsed >= motionEnd(motion)) {
        show(id, onPanel(motion, motion.to, Infinity));
        motions.delete(id);
        changed = true;
        return;
      }
      if (elapsed > motion.delay || motion.prior) {
        underWay.add(id);
        if (motion.kind !== "lift") {
          flying.add(id);
        }
      }
      const placement = placementAt(motion, elapsed);
      paths.set(id, [placement, elapsed]);
      show(id, onPanel(motion, placement, elapsed));
    });
    fadeLater.forEach((at, id) => at <= now && fadeLater.delete(id));
    moving = motions.size;
    if (changed || underWay.size !== wasUnderWay || fadeLater.size !== fading) {
      piecesMoved = true;
    }
  };
  const pieceMotion = {
    pieces: true,
    step(now) {
      placeMoving(now);
      return !motions.size;
    },
    finish() {
      placeMoving(Infinity);
    },
  };
  // Ends the pieces' motions where they are drawn; returns them
  const stopMotions = () => {
    const stopped = motions;
    animations = animations.filter((animation) => animation !== pieceMotion);
    motions = new Map();
    paths.clear();
    underWay.clear();
    flying.clear();
    fadeLater.clear();
    moving = 0;
    return stopped;
  };
  // How fast the piece of a motion under way moves at `now`, by the clock,
  // in squares a second: [x, y, z], or null while it waits where it is or
  // once it is there (one that waits going on with the motion it took over
  // from moves meanwhile)
  const velocityOf = (motion, now) => {
    const elapsed = now - motion.start;
    const delay = motion.prior ? 0 : motion.delay || 0;
    const step = 1e-3;
    if (elapsed - step <= delay || elapsed >= motionEnd(motion)) {
      return null;
    }
    const a = placementAt(motion, elapsed - step);
    const b = placementAt(motion, elapsed);
    return [(b.x - a.x) / step, (b.y - a.y) / step, (b.z - a.z) / step];
  };
  // The places a piece setting off from `from` (where it is drawn) rested
  // last, or would have come to rest: `from` itself, if it was not under way
  // (`old`, the motion it had, if any); else, newest first, where that
  // motion was taking it, if it had set off, and where it had rested before
  // that one (its `rests`). Never where a motion has it drawn on its way,
  // which is no floor. At most RESTS_KEPT, each once.
  const restsLeft = (old, from, now) => {
    if (!old) {
      return from ? [from] : [];
    }
    const earlier = old.rests || [];
    const setOff = now - old.start > (old.delay || 0) || Boolean(old.prior);
    const rests = [];
    (setOff ? [old.to, ...earlier] : earlier).forEach((rest) => {
      if (
        rest &&
        rests.length < RESTS_KEPT &&
        !rests.some(
          (kept) =>
            samePlace(kept, rest) &&
            Math.abs(floorOf(kept) - floorOf(rest)) < 1e-6
        )
      ) {
        rests.push(rest);
      }
    });
    return rests;
  };
  // Starts the motions that take each piece from where it is drawn
  // (`before`, by id) to where it is placed now. A piece whose place has not
  // changed since it was last placed (`was`, by id) goes on with the motion
  // it had (`running`, by id), and the new ones clear it. A piece buried as
  // another lands on its stack fades as that one lands. Gives the end times
  // of the arcs onto the board started, and of the pieces dropped from the
  // hand as it moves on (motion.motionsFor's "drop"). `now` is the clock as
  // setPieces read it, once: a motion it found under way is still under way.
  // Whether the piece of `old`, a motion under way that lands with its
  // sound, last placed at `last`, now placed at `to`, is only set down a
  // hair off where it was going: in the same square, of the same kind, at
  // the same height and size, a little across or turned (Stacking)
  const nudges = (old, last, to) =>
    (old.kind === "arc" || old.kind === "drop") &&
    Boolean(to.square) &&
    last.square === to.square &&
    last.kind === to.kind &&
    last.y === to.y &&
    last.scale === to.scale &&
    Boolean(last.mini) === Boolean(to.mini) &&
    Boolean(last.lifted) === Boolean(to.lifted) &&
    Boolean(last.faded) === Boolean(to.faded) &&
    Math.hypot(to.x - last.x, to.z - last.z) < 0.1;
  // (the motions it started last, and whether any of them took over a
  // piece in flight)
  let started = [];
  let tookFlight = false;
  // The faded looks (ids) the last setPieces put off until a landing
  let startedFades = [];
  const startMotions = (before, was, running, jump, together, now) => {
    tookFlight = false;
    const drawn = [];
    const keep = new Map();
    // Where each piece sets off, as its path has it (the panel's shift
    // taken off), and the share of that shift it has there, by id
    const sets = new Map();
    const shift = panelShift();
    placed.forEach((to) => {
      const old = running.get(to.id);
      const last = was.get(to.id);
      // A motion going on in the reserve, or into it, whose piece is
      // placed only as far off as the layout's gap has changed since: it
      // goes on as it was, moved over to its new place by its share of the
      // panel's offset (motion.js nudgeOf, `panel`), and is drawn where it
      // was (onPanel)
      const gapMoved =
        old &&
        last &&
        !old.to.square &&
        !to.square &&
        !last.square &&
        piecesGap !== null &&
        Math.abs(to.z - last.z - ((layout.gap || 0) - piecesGap)) < 1e-9 &&
        sameList([{ ...last, z: 0 }], [{ ...to, z: 0 }]);
      const moved = gapMoved && to.z !== last.z;
      const same =
        old && last && !moved && (gapMoved || sameList([last], [to]));
      // A piece landing with its sound, set down a hair off where it was
      // going (Stacking changed while it flies), goes on as it was and
      // lands when it would have, moved over on the way (motion.js nudgeOf;
      // one already down goes over as any piece at rest does)
      const nudged = moved
        ? nudgeOf(old, to, now - old.start, true)
        : old && last && !same && nudges(old, last, to)
        ? nudgeOf(old, to, now - old.start)
        : null;
      const kept = same || Boolean(nudged);
      if (before.has(to.id)) {
        // Where it is drawn, less what the panel's shift adds there: where
        // a motion from there sets off, taking the share it has
        // (`panel.from`: all at rest in the reserve)
        const share = old
          ? panelShare(old, now - old.start)
          : to.square || !last || last.square
          ? 0
          : 1;
        const at = before.get(to.id);
        let from = shift && share ? { ...at, z: at.z - shift * share } : at;
        // (at rest on the panel and going nowhere else: there)
        if (
          from !== at &&
          Math.abs(from.z - to.z) < 1e-9 &&
          samePose({ ...from, z: to.z }, to)
        ) {
          from = to;
        }
        sets.set(to.id, [from, share]);
        // A piece whose motion this one takes over from goes on at the
        // speed it had there, and may go on with that motion a while
        // (`prior`, as far as it has gone) before it sets off on the new one
        const velocity = old && !kept ? velocityOf(old, now) : null;
        if (velocity) tookFlight = true;
        drawn.push(
          velocity
            ? {
                ...from,
                velocity,
                prior: { ...old, elapsed: now - old.start },
              }
            : from
        );
      }
      if (same) {
        old.to = to;
        keep.set(to.id, { ...old, elapsed: now - old.start });
        motions.set(to.id, old);
      } else if (nudged) {
        keep.set(to.id, { ...nudged, elapsed: now - old.start });
        motions.set(to.id, nudged);
      }
    });
    const fresh = motionsFor(drawn, placed, {
      animate: true,
      keep,
      ceiling,
      jump,
      together,
      late: lateSetOff(),
    });
    const landings = [];
    started = [];
    startedFades = [];
    fresh.forEach((motion) => {
      const to = placed.find((piece) => piece.id === motion.id);
      const [from, share] = sets.get(motion.id) || [before.get(motion.id), 0];
      const set = {
        ...motion,
        from,
        to,
        panel: { from: share },
        rests: restsLeft(running.get(motion.id), from, now),
        start: now,
      };
      motions.set(motion.id, set);
      started.push(set);
      if ((motion.kind === "arc" || motion.kind === "drop") && to.square) {
        landings.push(motion.delay + motion.duration);
      }
    });
    placed.forEach((to) => {
      const last = was.get(to.id);
      if (!to.faded || !last || last.faded) {
        return;
      }
      let lands = 0;
      motions.forEach((motion) => {
        if (
          (motion.kind === "arc" || motion.kind === "drop") &&
          motion.to.square === to.square
        ) {
          lands = Math.max(
            lands,
            motion.start + motion.delay + motion.duration
          );
        }
      });
      if (lands > now) {
        fadeLater.set(to.id, lands);
        startedFades.push(to.id);
      }
    });
    if (motions.size) {
      animations.push(pieceMotion);
      placeMoving(now);
      movesBegin();
    }
    return [...new Set(landings.map((t) => Math.round(t * 1e9) / 1e9))].sort(
      (a, b) => a - b
    );
  };

  // The move put off (waitForPrograms's `deferred`) starts from `now`: from
  // where its pieces are drawn, those still in flight at the speed they
  // have, as setPieces would have started it then
  const takeOver = (now, { was, jump, together }) => {
    unshown = new Set();
    if (motions.size) placeMoving(now);
    // (the faded looks put off for the motions it takes over, kept)
    const fading = new Map(fadeLater);
    const before = new Map(shown);
    const running = stopMotions();
    const landings = startMotions(before, was, running, jump, together, now);
    fading.forEach((until, id) => {
      if (!fadeLater.has(id)) fadeLater.set(id, until);
    });
    landingTimes =
      timeScale > 0 ? landings.map((t) => t / timeScale) : landings;
    piecesMoved = true;
  };

  // While programs are made behind the first frame: whether the motions
  // just started (`started`, at `now` on the clock) wait for theirs. The
  // meshes the pieces as placed now are drawn with, on their way and once
  // there (of each piece's kinds from and to, faded or not as placed), have
  // their programs made first; until those are ready, and no compile under
  // way would hold up the frames, the pieces stay where they are and the
  // motions start no sooner (draw: startWaiting), whole. A move that takes
  // over a piece in flight (`velocity`, `prior` or not) is put off whole
  // instead: nothing in the air stands still, so its pieces go on with the
  // motions they had (`running`, by id, and the faded looks they put off,
  // `fading`), from where they are drawn (`before`, by id), and it starts
  // from wherever they are, or have landed, once its programs are ready
  // (takeOver: `was`, `jump` and `together`, as setPieces had them).
  const waitForPrograms = (now, deferral) => {
    if (!started.length) return;
    const at = performance.now();
    if (!background) {
      // (a move put off is in what was just started)
      if (waitingMove) waitingMove.deferred = null;
      if (waitingMove) startWaiting(now);
      counts.moveStartedAt = at;
      return;
    }
    const keys = new Set();
    started.forEach(({ from, to }) => {
      if (from) keys.add(from.color + from.kind + (to.faded ? FADED : ""));
    });
    placed.forEach((piece) =>
      keys.add(piece.color + piece.kind + (piece.faded ? FADED : ""))
    );
    const objects = [];
    keys.forEach((key) => {
      const mesh = meshes[key];
      if (!mesh) return;
      objects.push(mesh);
      if (mesh.material.transparent) {
        [nearMeshes[key], innerMeshes[key]].forEach(
          (more) => more && objects.push(more)
        );
      }
    });
    let deferred = null;
    if (tookFlight) {
      stopMotions();
      deferral.running.forEach((motion, id) => motions.set(id, motion));
      deferral.fading.forEach((until, id) => fadeLater.set(id, until));
      // (a piece not drawn before it, not drawn until it starts)
      shown = new Map(
        placed
          .filter((piece) => deferral.before.has(piece.id))
          .map((piece) => [piece.id, deferral.before.get(piece.id)])
      );
      unshown = new Set(
        placed
          .filter((piece) => !deferral.before.has(piece.id))
          .map((piece) => piece.id)
      );
      if (motions.size) {
        animations.push(pieceMotion);
        placeMoving(now);
      }
      landingTimes = [];
      started = [];
      startedFades = [];
      const { was, jump, together } = deferral;
      deferred = { was, jump, together };
    }
    const earlier = waitingMove
      ? waitingMove.motions.filter(
          (motion) => motions.get(motion.id) === motion
        )
      : [];
    // (to the next frame, which knows what else the move shows: its
    // squares' marks, given after it)
    waitingMove = {
      motions: [...earlier, ...started],
      // (its own: a fade under way for a move that did not wait is not
      // put off with these)
      fades: [
        ...new Set([
          ...(waitingMove ? waitingMove.fades : []),
          ...startedFades,
        ]),
      ],
      objects,
      deferred,
      clockAt: now,
      since: waitingMove ? waitingMove.since : at,
      told: false,
      delayed: waitingMove ? waitingMove.delayed : false,
    };
    if (!background.canStart(objects)) waitingMove.delayed = true;
    tellWaiting();
  };

  // Lifts and turns the square part of the board for a `turn`, from now,
  // with its pieces, `riders` ([{ from, to }]), which setPieces gives it.
  // The squares lie where the turn leaves them, the same picture turned (see
  // layout.squares): the body is turned back by what is left of the turn.
  // Its lift is worked out from the pieces beside the board, which a turn
  // leaves where they are. A turn while another runs takes over from it,
  // from the board as that one has it now (planTurnOn).
  const startTurn = (turn) => {
    const running = animations.find((animation) => animation.riders);
    if (running && running.turn === turn) {
      return running;
    }
    const start = clock();
    const size = boardSize();
    makeWell(size);
    const beside = placed.filter((piece) => !onBoard(size, piece));
    const lift = turnLift(size, beside);
    const need = turnNeed(size, beside);
    let plan;
    if (running) {
      const t = running.now();
      running.refresh();
      plan = planTurnOn(running.plan, t, turn.angle, lift, need);
      animations = animations.filter((animation) => animation !== running);
    } else {
      plan = planTurn(turn.angle, lift, need);
    }
    const animation = {
      turn,
      plan,
      // Its highest, for the key lamp's shadow
      raise: plan.lift,
      riders: [],
      step(now) {
        const t = (now - start) / plan.duration;
        pose(t);
        return t >= 1;
      },
      finish() {
        pose(1);
      },
      // How far through it is now, short of its end
      now() {
        return Math.min((clock() - start) / plan.duration, 1 - 1e-9);
      },
      // Places the body and its riders where they are now
      refresh() {
        pose(this.now());
      },
    };
    const pose = (t) => {
      const done = t >= 1;
      const { angle, lift } = bodyAt(plan, t);
      // [x, z] turned by a is three.js's yaw of −a
      body.rotation.y = done ? 0 : plan.angle - angle;
      body.position.y = done ? 0 : lift;
      // While it is up, it casts its shadow on what is below it
      if (board) {
        board.castShadow = !done;
      }
      slab.visible = !done;
      well.visible = !done;
      animation.riders.forEach(({ from, to }) =>
        shown.set(to.id, turnAt(from, to, plan, t))
      );
      ride = done
        ? null
        : { from: animation.riders.map(({ from }) => from), angle, lift };
      moving = done ? 0 : animation.riders.length;
      piecesMoved = true;
      shadowsDirty = true;
    };
    animations.push(animation);
    pose(0);
    movesBegin();
    return animation;
  };

  // Cross-fades the squares' colors, by place, from `from`, from now
  const startSquareFade = (turn, from) => {
    const start = clock();
    fadeFrom = from;
    fade = 0;
    const end = () => {
      fadeFrom = null;
      fade = 1;
      colorSquares();
    };
    animations.push({
      turn,
      fade: true,
      // A flip sets this to its own
      duration: TURN_DURATION,
      step(now) {
        const t = (now - start) / this.duration;
        if (t >= 1) {
          end();
          return true;
        }
        fade = ease(t);
        colorSquares();
        return false;
      },
      finish: end,
    });
  };

  // One square's layer as the snapshot shows it, from `mesh` (the ground's
  // or the shapes'), its `material` and its `slots` (squareSlots'): its slot;
  // its roughness, metalness, sheen and clearcoat as the shader takes them
  // (its slot's, eased toward its third slot's); its pattern's strength
  // (Contrast), how much finer it is drawn along it and across (Scale's, Scale
  // Y's and Z's), its slot's, the angle it runs at and its frame (aSquare's
  // and aSquareFrame's: never eased, changed with the slot where the
  // pattern is faded out); its seed; and its frame apart: its own z mirrored
  // (−1) or not, then turned by patternTurn (from x toward z), and on a
  // Seamless board where its middle lies in the one pattern (patternPlace,
  // in squares)
  const layerShot = (mesh, material, slots, i) => {
    const aSquare = mesh.geometry.getAttribute("aSquare");
    const frame = mesh.geometry.getAttribute("aSquareFrame");
    const { uMatA, uMatB, uMatC, uMatBlend } = material.userData.uniforms;
    const slot = Math.round(aSquare.getY(i));
    const own = uMatB.value[slot];
    const other = uMatB.value[Math.round(aSquare.getZ(i))];
    const blend = uMatBlend ? uMatBlend.value : 0;
    return {
      material: slots[i] || "board1",
      numbers: ["x", "y", "z", "w"].map(
        (c) => own[c] + (other[c] - own[c]) * blend
      ),
      pattern: [
        uMatA.value[slot].y,
        ...["x", "z", "w"].map((c) => uMatC.value[slot][c]),
        aSquare.getW(i),
        frame.getX(i),
        frame.getY(i),
        frame.getZ(i),
        frame.getW(i),
      ],
      patternSeed: aSquare.getX(i),
      patternTurn: aSquare.getW(i),
      patternMirror: frame.getX(i),
      patternPlace: [frame.getY(i), frame.getZ(i)],
      seamless: frame.getW(i) > 0.5,
    };
  };

  // The gap between the board and the panel under it as drawn (the
  // layout's `gap` but while it eases to it), and its easing: { from, to,
  // start, animation, t, floor } or null
  let gapShown = 0;
  let gapEase = null;
  // The rest of the layout as drawn while it eases to the layout's, as the
  // large coordinates are turned on or off (setLayout's `animate`): how far
  // the frame and the container reach past the hole (layout.js layoutForm),
  // from where they were drawn as it began (`from`) to the layout's, over
  // PIECE_TRANSITION and the board's easing, as the gap. { from, start, t,
  // id, animation } or null. Nothing solid changes size: the board, the
  // panel and the pieces are so many squares all the while, and the px a
  // square is drawn in ease with it (BoardScene's camera, by layoutEase).
  let formEase = null;
  let formEases = 0;
  // The coordinates on the frame coming or going with that ease (setLabels'
  // `fade`): { from, to, waiting }, their opacity going from `from` to `to`
  // as the ease goes, `waiting` until it has begun; or null, and they are
  // shown. `labelsGone` is what they are cleared with once they have gone.
  let labelFade = null;
  let labelsGone = null;

  // How deep the panel is drawn while that ease takes it from the 2D
  // board's (easeLayoutFrom's `depth`, formEase.depth: the 2D board's
  // shallower panel, Vertical Layout Style: Compact) to the layout's, in
  // squares; null where it is the layout's
  const depthShown = () => {
    if (!formEase || formEase.depth === null || !layout || !layout.panel) {
      return null;
    }
    const own = layout.panel.z1 - layout.panel.z0;
    return formEase.depth + (own - formEase.depth) * ease(formEase.t);
  };
  // The frame's and the container's reach as drawn
  const formShown = () =>
    formEase
      ? mixForms(formEase.from, layoutForm(layout), ease(formEase.t))
      : layoutForm(layout);
  // The layout as drawn: the gap as it is drawn, and the rest of it
  const shownLayout = () => {
    let drawn = withGap(layout, gapShown);
    const depth = depthShown();
    if (depth !== null) drawn = withDepth(drawn, depth);
    return formEase ? withForm(drawn, formShown()) : drawn;
  };
  // How far a toggle of the large coordinates has eased, from 0 to 1 by the
  // board's easing, or null with none under way (the gap taken over from
  // the 2D board, easeGapFrom's, is none)
  const easeShare = () =>
    formEase
      ? ease(formEase.t)
      : gapEase && !gapEase.takeover
      ? ease(gapEase.t)
      : null;
  // How much the coordinates on the frame are shown
  const labelsOpacity = () => {
    if (!labelFade) {
      return 1;
    }
    if (labelFade.waiting) {
      return labelFade.from;
    }
    const share = easeShare();
    return share === null
      ? labelFade.to
      : labelFade.from + (labelFade.to - labelFade.from) * share;
  };

  // The frame, the panel, the evaluation bar on it, the table and the lamps
  // for `shown`, the layout as drawn
  const shapeLayout = (shown) => {
    frame = removeMesh(frame);
    frame = new Mesh(frameGeometry(shown), frameMaterial);
    // Four rails round the hole, each with its grain along it: round the
    // board's, where the frame lies between it and the panel (the
    // layout's gap), the near rail taking in the frame round the panel
    const half = shown.size / 2;
    setSurfaceRails(
      frameMaterial,
      shown.gap ? { x0: -half, z0: -half, x1: half, z1: half } : shown.hole,
      shown.frame
    );
    frame.castShadow = true;
    castFront(frame);
    frame.receiveShadow = true;
    scene.add(frame);

    // ANALYSIS-3D: the evaluation bar lies on the panel
    evalBar.setPanel(shown.panel, shown.vertical, shown.unit);
    // ANALYSIS-3D: end
    panel = removeMesh(panel);
    if (shown.panel) {
      const { x0, z0, x1, z1 } = shown.panel;
      // Beside the board, its length along z; under it (vertical), the
      // same panel turned a quarter turn (PANEL_TURN), material and all:
      // in its own frame it is always across in x and along in z, so that
      // its grain, its Scale X, Y and Z, its stone and its planks turn
      // with it. Its rails lie each side of its middle line, along it.
      const vertical = Boolean(shown.vertical);
      const across = vertical ? z1 - z0 : x1 - x0;
      const along = vertical ? x1 - x0 : z1 - z0;
      panel = new Mesh(flatPlane(across, along), panelMaterial);
      panel.rotation.y = vertical ? PANEL_TURN : 0;
      const w = across / 2;
      const d = along / 2;
      setSurfaceRails(
        panelMaterial,
        { x0: 0, z0: -d, x1: 0, z1: d },
        { x0: -w, z0: -d, x1: w, z1: d }
      );
      panel.position.set((x0 + x1) / 2, 0, (z0 + z1) / 2);
      panel.receiveShadow = true;
      scene.add(panel);
    }

    table.position.x = shown.center.x;
    table.position.z = shown.center.z;

    // The lamps and their shadow maps are made once, then only moved
    if (lights) {
      updateLights(lights, shown);
    } else {
      lights = createLights(shown, {
        rig,
        shadowSize: shadowSize === null ? QUALITY[tier].shadowSize : shadowSize,
        radiusScale: QUALITY[tier].shadowSize / SOFTNESS_SIZE,
        look: tuning,
      });
      counts.lampsBuilt++;
      scene.add(lights);
      lightEnvironment();
    }
    lightTable(shown);
    labels.show(shown, labelsOpacity());
    shadowsDirty = true;
  };

  // The reserve's pieces at rest, drawn on the panel as it is drawn: as far
  // from where they are placed (for the layout's gap) as the gap drawn is
  // from it; and each piece in motion where its path has it, with its share
  // of that (onPanel)
  const shiftReserve = () => {
    const shift = panelShift();
    paths.forEach(([placement, elapsed], id) => {
      const motion = motions.get(id);
      const drawn = motion ? onPanel(motion, placement, elapsed) : null;
      if (drawn && shown.get(id) !== drawn) {
        shown.set(id, drawn);
        piecesMoved = true;
      }
    });
    // (and on a panel drawn shallower or deeper than the layout's: drawnAt)
    if (formEase && formEase.depth !== null) piecesMoved = true;
    placed.forEach((piece) => {
      if (piece.square || motions.has(piece.id)) {
        return;
      }
      const z = piece.z + shift;
      const moved = z !== piece.z;
      const drawn = moved ? { ...piece, z } : piece;
      const was = shown.get(piece.id);
      if (!was || was.z !== drawn.z || (!moved && was !== piece)) {
        shown.set(piece.id, drawn);
        piecesMoved = true;
      }
    });
  };

  // The coordinates that came or went with an ease are there, or gone,
  // once none is under way; a fade that waited for one that never began
  // (`waited`) ends so too
  const settleLabels = (waited = false) => {
    if (!labelFade || (labelFade.waiting && !waited) || easeShare() !== null) {
      return;
    }
    const gone = labelFade.to === 0;
    labelFade = null;
    if (gone && labelsGone) {
      const { color, font, em } = labelsGone;
      labelsGone = null;
      labels.set(layout, [], { color, font, em });
    } else if (layout) {
      labels.show(shownLayout(), 1);
    }
  };

  // When an ease of the layout (formEase, gapEase) started: for one taken
  // over from the 2D board (its `start` null), a frame before the second
  // frame of the loop that steps it, so that it goes on from the 2D board's
  // last frame however long the scene took to show. The loop's first frame
  // draws it where it starts, as does a frame drawn at once before that
  // (drawNow): that first frame is the one the scene is shown again in,
  // and can take a few frames' time to reach the screen after its step
  // (some 60 to 370 ms, measured), which a clock started in it would have
  // run through by the next.
  const startOf = (easing, now) => {
    if (easing.start === null) {
      if (drawingNow) {
        return now;
      }
      if (easing.first === undefined || now <= easing.first) {
        easing.first = now;
        return now;
      }
      easing.start =
        now - Math.min(now - easing.first, FRAME_SECONDS * timeScale);
    }
    return easing.start;
  };

  // The rest of the layout's ease is `now` on its way (the gap's ease
  // shapes the layout with it, whichever steps first)
  const tickForm = (now) => {
    if (formEase) {
      formEase.t = Math.min(
        (now - startOf(formEase, now)) / PIECE_TRANSITION,
        1
      );
    }
  };

  // The frame and the container ease from `from` (their reach as drawn) to
  // the layout's, over PIECE_TRANSITION and the board's easing, from now
  // (`held`: from the first frame drawn with it, not from now: taken over
  // from the 2D board, whose last frame it goes on from)
  const easeForm = (from, held = false) => {
    const animation = formEase
      ? formEase.animation
      : {
          gap: true,
          step(now) {
            if ((now - startOf(formEase, now)) / PIECE_TRANSITION >= 1) {
              endFormEase();
              return true;
            }
            tickForm(now);
            // (with the gap easing too, its step shapes the layout)
            if (!gapEase) {
              shapeLayout(shownLayout());
              if (formEase.depth !== null) shiftReserve();
            }
            return false;
          },
          finish: () => endFormEase(),
        };
    // (coordinates coming or going with one cut short go on from what
    // they show)
    if (labelFade && !labelFade.waiting) {
      labelFade.from = labelsOpacity();
    }
    // (and a panel eased from the 2D board's depth, from the depth drawn)
    formEase = {
      from,
      start: held ? null : clock(),
      t: 0,
      id: ++formEases,
      animation,
      depth: depthShown(),
    };
    if (labelFade) {
      labelFade.waiting = false;
    }
    if (!animations.includes(animation)) {
      animations.push(animation);
    }
  };

  // The frame and the container are the layout's, at once; and drawn so,
  // unless `reshape` is false (setLayout's, which shapes it itself)
  const endFormEase = (reshape = true) => {
    const easing = formEase;
    formEase = null;
    if (easing) {
      animations = animations.filter((a) => a !== easing.animation);
      if (layout && reshape) shapeLayout(shownLayout());
      if (easing.depth !== null) shiftReserve();
      settleLabels();
      invalidate();
    }
  };

  // The gap drawn eases from where it is drawn to the layout's, over
  // PIECE_TRANSITION and the board's easing, from now. With `takeover`, it
  // is the scene taking the gap over from the 2D board (easeGapFrom), no
  // toggle of the coordinates: they stay shown all the while.
  const easeGap = (takeover = false) => {
    const animation = gapEase
      ? gapEase.animation
      : {
          gap: true,
          step(now) {
            const t = (now - startOf(gapEase, now)) / PIECE_TRANSITION;
            if (t >= 1) {
              endGapEase();
              return true;
            }
            gapEase.t = t;
            tickForm(now);
            gapShown = gapEase.from + (layout.gap - gapEase.from) * ease(t);
            shapeLayout(shownLayout());
            shiftReserve();
            return false;
          },
          finish: () => endGapEase(),
        };
    gapEase = {
      from: gapShown,
      to: layout.gap,
      // (taken over: from the first frame drawn with it)
      start: takeover ? null : clock(),
      animation,
      t: 0,
      takeover,
    };
    if (labelFade && !takeover) {
      labelFade.waiting = false;
    }
    if (!animations.includes(animation)) {
      animations.push(animation);
    }
  };

  // The gap drawn is the layout's, at once; and drawn so, unless `reshape`
  // is false (setLayout's, which shapes it itself)
  const endGapEase = (reshape = true) => {
    const easing = gapEase;
    gapEase = null;
    if (easing) {
      animations = animations.filter((a) => a !== easing.animation);
    }
    const was = gapShown;
    gapShown = layout ? layout.gap || 0 : 0;
    if (easing || was !== gapShown) {
      if (layout && reshape) shapeLayout(shownLayout());
      shiftReserve();
      settleLabels();
      invalidate();
    }
  };

  // Lights and shades the scene with `next` (a whole set, as TUNING_DEFAULTS
  // has them), and draws a frame, the shadows too where their softness
  // changed
  const showTuning = (next) => {
    // Another softness: a frame, with the shadow maps drawn again as
    // before (the maps are the same under PCF; only the test reads them
    // wider)
    if (next.shadowRadius !== tuning.shadowRadius) {
      shadowsDirty = true;
    }
    tuning = next;
    if (lights) {
      setLightLook(lights, tuning);
    }
    lightEnvironment();
    lightTable();
    contact.setLook({
      strength: tuning.contactStrength,
      spread: tuning.contactSpread,
      feather: tuning.contactFeather,
      cap: tuning.capBoardShade,
    });
    setStackContact(stack, {
      strength: tuning.stackStrength,
      reach: tuning.stackReach,
      feather: tuning.stackFeather,
      soften: tuning.stackSoften,
      fade: tuning.stackFade,
    });
    edgeBand.value = tuning.edgeBand;
    glassShared.uGlassReflection.value = tuning.glassReflection;
    setLookTuning(look, tuning);
    invalidate();
  };
  const api = {
    // Sizes the drawing buffer for a canvas of this CSS size, but leaves the
    // canvas's style alone: its owner sizes it. readPixel takes CSS px, so it
    // relies on the canvas really being this size.
    setSize(width, height) {
      if (disposed) {
        return;
      }
      renderer.setSize(width, height, false);
      sizeFront();
      invalidate();
    },

    // With `animate`, a change of the gap alone between the board and the
    // panel under it (the layout's `gap`, the large coordinates' row) eases
    // over PIECE_TRANSITION, as the 2D board's row does (Board.vue's
    // --reserve-gap-row): the panel, the reserve on it, the frame, the
    // letters between them and what lies under them (easeGap). So does the
    // rest of a layout of the same shape (the board's size, the panel where
    // it was), with it: the frame's and the container's reach (easeForm),
    // and, by layoutEase, the px it is drawn in. Any other change, or none
    // animated, is there at once.
    setLayout(next, { animate = false } = {}) {
      if (disposed) {
        return;
      }
      if (!next) {
        return;
      }
      // A turn under way ends only for a layout that changes something (a
      // resize can measure the board again and find it as it was)
      if (!isEqual(next, layout)) {
        finishTurnsAndSettle();
      }
      const was = layout;
      // (how deep the panel under the board is drawn till now)
      const deep =
        was && was.vertical && was.panel
          ? depthShown() === null
            ? was.panel.z1 - was.panel.z0
            : depthShown()
          : null;
      // (the frame's and the container's reach as drawn till now)
      const reach = was ? formShown() : null;
      layout = next;
      counts.layouts++;
      const sameShape =
        was &&
        was.size === next.size &&
        Boolean(was.vertical) === Boolean(next.vertical) &&
        Boolean(was.panel) === Boolean(next.panel);
      const apart = sameShape ? layoutsApart(was, next) : Infinity;
      if (formEase && apart <= LAYOUT_SAME_PX && !paused && !lost) {
        // (the same layout measured again: the ease under way goes on to it)
      } else if (
        animate &&
        sameShape &&
        apart > LAYOUT_SAME_PX &&
        !paused &&
        !lost
      ) {
        easeForm(reach);
        // (between the 2D board's panel under the board and the 3D one's,
        // Vertical Layout Style: Compact)
        const own = next.panel ? next.panel.z1 - next.panel.z0 : 0;
        formEase.depth =
          deep !== null && Math.abs(deep - own) * next.unit > LAYOUT_SAME_PX
            ? deep
            : null;
        piecesMoved = true;
      } else {
        endFormEase(false);
      }
      const gapOnly =
        was &&
        was.vertical &&
        next.vertical &&
        Boolean(was.panel && next.panel) &&
        was.size === next.size;
      const goesOn =
        gapOnly &&
        gapEase &&
        (Math.abs(was.gap - next.gap) * next.unit <= GAP_SAME_PX ||
          (gapEase.takeover && !animate));
      if (goesOn && !paused && !lost) {
        // (the same gap measured again, as the board under the canvas
        // takes it, eased or not: the ease under way goes on to it; so
        // does one that took the gap over from the 2D board, easeGapFrom's,
        // while that board is measured with what it is given)
      } else if (
        !gapOnly ||
        !animate ||
        paused ||
        lost ||
        gapShown === next.gap
      ) {
        endGapEase(false);
      } else if (
        !gapEase ||
        Math.abs(was.gap - next.gap) * next.unit > GAP_SAME_PX
      ) {
        // (the same gap measured again, as the board under the canvas
        // takes it, is no new ease: the one under way goes on to it)
        easeGap();
      }
      // (coordinates told to come or go with an ease that has not begun)
      settleLabels(true);
      shapeLayout(shownLayout());
      ceiling = shadowCeilings(layout, rig).key - SHADOW_ROOM;

      // The coordinates wait for setLabels: the list they have was made for
      // the last layout
      shadowsDirty = true;
      invalidate();
    },

    // The coordinates on the frame: `list` from layout.frameLabels (or []) for
    // the layout last given, `font` a CSS font-family, `em` in squares. A new
    // layout leaves them for this to draw, with a list made for it. They cast
    // no shadow, so the shadow maps are left alone.
    // With `fade`, they come or go with the ease of the layout that a
    // toggle of them begins (setLayout's `animate`), their opacity following
    // it from its first frame, from what they show now: turned off, they
    // stay till it ends; turned on again meanwhile, they go on from there.
    setLabels(list, { color, font, em, fade = false }) {
      if (disposed) {
        return;
      }
      const style = { color, font, em };
      const there = labels.count() > 0;
      const going = Boolean(labelFade) && labelFade.to === 0;
      if (!list || !list.length) {
        if (fade && !paused && there) {
          if (!going) {
            labelFade = { from: labelsOpacity(), to: 0, waiting: true };
          }
          labelsGone = style;
        } else {
          labelFade = null;
          labelsGone = null;
          labels.set(layout, [], style);
        }
      } else {
        const from = there ? labelsOpacity() : 0;
        labelsGone = null;
        labels.set(layout, list, style);
        if (!fade || paused) {
          labelFade = null;
        } else if (going || !there) {
          labelFade = { from, to: 1, waiting: true };
        }
      }
      if (layout) {
        labels.show(shownLayout(), labelsOpacity());
      }
    },

    // The stack counts that lie on their stacks: `list` is [{ pieceId, text,
    // dark }]; `font` a CSS font-family; `light` and `dark` the text on a
    // dark piece and on a light one; `size` the text's height in squares.
    // They cast no shadow, so the shadow maps are left alone, and nothing is
    // drawn if nothing changed.
    setCounts(list, style) {
      if (disposed) {
        return;
      }
      countList = (list || []).map(({ pieceId, text, dark }) => ({
        pieceId,
        text,
        dark,
      }));
      const { font, light, dark, size } = style;
      stackCounts.set(countList, { font, light, dark, size });
    },

    // The marks printed on the board: `list` from layout.boardMarks, `font`
    // a CSS font-family, `size` the text's height in squares. Hidden while
    // the board turns (see draw). They cast no shadow, so the shadow maps are
    // left alone, and nothing is drawn if nothing changed.
    setMarks(list, { font, size }) {
      if (disposed) {
        return;
      }
      markList = (list || []).map(({ coord, kind, text, x, z, color }) => ({
        coord,
        kind,
        text,
        x,
        z,
        color,
      }));
      marks.set(markList, { font, size });
    },

    // The marks laid on the squares: `list` is marks.squareMarks's, by
    // coord; `primary` the colour of their `current` layer. With `animate`,
    // each change fades over highlights.FADE_DURATION, in the frame loop.
    // A flat win's squares light up by `order` (utils/flatWinOrder.js), once
    // the pieces on their way to the board are down.
    // They cast no shadow, so the shadow maps are left alone.
    setSquareMarks(
      list,
      { animate = false, primary = PLACEHOLDER, order = null } = {}
    ) {
      if (disposed) {
        return;
      }
      squareMarkList = JSON.parse(JSON.stringify(list || {}));
      squarePrimary = primary;
      const fading = animate && !paused && !lost;
      const changed = highlights.set(squareMarkList, {
        animate: fading,
        primary,
        now: clock(),
        order,
      });
      if (!changed) {
        return;
      }
      if (fading && !animations.some((animation) => animation.highlights)) {
        animations.push({
          highlights: true,
          step: (now) => highlights.step(now, lastLanding()),
          finish: () => highlights.step(Infinity),
        });
      }
      invalidate();
    },

    // ANALYSIS-3D: the suggested moves: `shapes` is
    // suggestionShapes.suggestionShapes's; `colors`, `rim` and `font` as
    // suggestions.js's set takes them. With `animate`, each change fades
    // over highlights.FADE_DURATION, in the frame loop. They cast no shadow.
    setSuggestions(shapes, { animate = false, colors, rim, font } = {}) {
      if (disposed) {
        return;
      }
      // (none given, with none shown or to come: nothing to draw, and no
      // frame after the one in which the pieces came to rest)
      const none =
        !shapes ||
        !((shapes.arrows || []).length + (shapes.pieces || []).length);
      if (none && !suggestionsPending && !suggestions.state().length) {
        suggestionsGiven = null;
        return;
      }
      // (the same as last given, shown already: a running engine gives
      // them again as it searches on)
      const given = JSON.stringify({
        shapes: shapes || {},
        options: { animate, colors, rim, font },
      });
      if (given === suggestionsGiven && !suggestionsPending) {
        return;
      }
      suggestionsGiven = given;
      // Shown by the next frame (stepSuggestions), which knows whether the
      // change that brought them moves pieces too
      suggestionsPending = JSON.parse(given);
      invalidate();
    },

    // The evaluation bar: `bar` is utils/wdlBar.js wdlBar's, or null for
    // none; `colors` { p1, draw, p2, marker }. With `animate`, a change
    // slides and fades in the frame loop. It casts no shadow.
    setEvalBar(bar, { animate = false, colors } = {}) {
      if (disposed) {
        return;
      }
      // (it asks for a frame itself, where anything changes)
      evalBarMoving = evalBar.set(
        bar ? JSON.parse(JSON.stringify(bar)) : null,
        {
          animate: animate && !paused && !lost,
          now: clock(),
          colors,
        }
      );
    },
    // ANALYSIS-3D: end

    // The square highlights' and roads' fades end where they are going, as
    // the 2D board's finishAnimations snaps their transitions
    finishMarks() {
      if (disposed) {
        return;
      }
      // ANALYSIS-3D: the suggestions' too
      if (suggestionsFading) {
        suggestionsFading = false;
        suggestions.step(Infinity);
        invalidate();
      }
      if (evalBarMoving) {
        evalBarMoving = false;
        evalBar.step(Infinity);
        invalidate();
      }
      // ANALYSIS-3D: end
      const marking = animations.filter(
        (animation) =>
          animation.highlights || animation.roads || animation.outlines
      );
      if (!marking.length) {
        return;
      }
      animations = animations.filter(
        (animation) => !marking.includes(animation)
      );
      marking.forEach((animation) => animation.finish());
      render();
    },

    // The last move's pieces, outlined in `primary` (outline.js): `ids`, the
    // pieces' ids (moveHighlight.plyPieceIds'), none for none. The outline
    // goes with each piece wherever it is drawn, in the air too. With
    // `animate`, each fades in or out over highlights.FADE_DURATION, as the
    // squares' marks do.
    setOutlined(ids, { animate = false, primary = PLACEHOLDER } = {}) {
      if (disposed) {
        return;
      }
      outlines.setColor(primary);
      outlinedIds = new Set(ids || []);
      const fading = animate && !paused && !lost;
      const now = clock();
      new Set([...outlineShares.keys(), ...outlinedIds]).forEach((id) => {
        const line = outlineShares.get(id) || { share: 0, to: 0, start: null };
        const to = outlinedIds.has(id) ? 1 : 0;
        if (line.to !== to) {
          Object.assign(line, { from: line.share, to, start: now });
        }
        outlineShares.set(id, line);
      });
      if (!fading) {
        fadeOutlines(Infinity);
      } else if (
        [...outlineShares.values()].some(({ start }) => start !== null) &&
        !animations.some((animation) => animation.outlines)
      ) {
        animations.push({
          outlines: true,
          step: fadeOutlines,
          finish: () => fadeOutlines(Infinity),
        });
      }
      writeOutlinesNow();
      invalidate();
    },

    // The roads on the squares: `list` is marks.roadMarks's, by coord.
    // With `animate`, each change fades over highlights.FADE_DURATION along
    // the 2D board's road curves, in the frame loop. They cast no shadow.
    // A completed road lights up by `order` (utils/roadOrder.js), once the
    // pieces on their way to the board are down
    setRoads(list, { animate = false, order = null } = {}) {
      if (disposed) {
        return;
      }
      roadList = JSON.parse(JSON.stringify(list || {}));
      const fading = animate && !paused && !lost;
      const changed = roads.set(roadList, {
        animate: fading,
        now: clock(),
        order,
      });
      if (!changed) {
        return;
      }
      if (fading && !animations.some((animation) => animation.roads)) {
        animations.push({
          roads: true,
          step: (now) => roads.step(now, lastLanding()),
          finish: () => roads.step(Infinity),
        });
      }
      invalidate();
    },

    // How much of a faded piece shows, 0 to 1: a frame, no new shadows, as
    // the faded pieces cast none
    setFadedOpacity(opacity) {
      if (disposed) {
        return;
      }
      const value = Number(opacity);
      fadedOpacity = Number.isFinite(value)
        ? Math.min(Math.max(value, 0), 1)
        : FADED_OPACITY;
      Object.values(fadedMaterials).forEach(
        (material) => (material.opacity = fadedOpacity)
      );
      invalidate();
    },

    // The light and shade: `values` as TUNING_DEFAULTS has them, any left
    // out at its default (the pool's amount: the spotlight's). Draws one
    // frame.
    setTuning(values = {}) {
      if (disposed) {
        return;
      }
      tuned = {};
      Object.keys(TUNING_DEFAULTS).forEach((key) => {
        const value = values && values[key];
        if (typeof value === "number" && Number.isFinite(value)) {
          tuned[key] = Math.max(0, value);
        }
      });
      showTuning(tuningWanted());
    },

    // How much spotlight (lighting.js: 0, none, the lighting as it is
    // without, to 1), with setTuning's values over it. Shown at once: it
    // follows the hand on the slider. Uniforms only: no program is compiled
    // and no shadow map made again.
    setSpotlight(amount) {
      if (disposed) {
        return;
      }
      const next = spotlightAmount(amount);
      if (next === spotlight) {
        return;
      }
      spotlight = next;
      showTuning(tuningWanted());
    },

    // How much spotlight (setSpotlight's)
    spotlight: () => spotlight,

    // For a test: draws the stack contact with its overhang (materials.js
    // STACK_FRAGMENT) or, `on` false, as it was without it. Draws one frame.
    setStackOverhang(on) {
      if (disposed) {
        return;
      }
      stack.uStackOverhang.value = on ? 1 : 0;
      invalidate();
    },

    // The light and shade in use, as setTuning takes them, read from the
    // scene's lights and materials
    tuning() {
      const shade = contact.look();
      return {
        ...tuning,
        ...(lights ? lightLook(lights) : {}),
        environment:
          scene.environmentIntensity /
          (lights ? lightScale(lights) : lightNormal(tuning)),
        contactStrength: shade.strength,
        contactSpread: shade.spread,
        contactFeather: shade.feather,
        capBoardShade: shade.cap,
        stackStrength: stack.uStackStrength.value,
        stackReach: stack.uStackReach.value,
        stackFeather: stack.uStackFeather.value,
        stackSoften: stack.uStackSoften.value,
        stackFade: stack.uStackFade.value,
        edgeBand: edgeBand.value,
        glassReflection: glassShared.uGlassReflection.value,
        ...lookOf(look),
      };
    },

    setTheme(theme) {
      if (disposed) {
        return;
      }
      tableColor.set(theme.table);
      lightTable();
      // The pieces' and surfaces' colours and materials (looks.js)
      sceneColors = theme;
      applyAll();
      orderSeeThrough();
      // Their shades and stack contacts as solid as they are now
      piecesMoved = true;
      const shape = theme.squareShape;
      if (
        !shape ||
        !squareShape ||
        shape.inset !== squareShape.inset ||
        shape.radius !== squareShape.radius
      ) {
        insets = removeInsets();
      }
      squareShape = shape ? { ...shape } : null;
      placeInsets();
      highlights.setShape(squareShape);
      slotSquares();
      colorSquares();
      shadowsDirty = true;
      invalidate();
    },

    // The materials, as the store's ui/materials resolves them
    // (utils/materials.js resolveMaterials), or null for none: uniforms
    // alone, and one frame; the shadow maps are drawn again only if an alpha
    // drawn changed (frost, at Low), which applyLooks says
    setMaterials(next) {
      if (disposed) {
        return;
      }
      resolved = next || NO_MATERIALS;
      // Without a theme yet, setTheme brings them in
      if (!sceneColors) {
        return;
      }
      const glassChanged = applyAll();
      slotSquares();
      colorSquares();
      // (which pieces are glass, and their order)
      orderSeeThrough();
      if (glassChanged) {
        piecesMoved = true;
        shadowsDirty = true;
      }
      invalidate();
    },

    // With `animate` and a `turn` (layout.boardTurn), each place's colors
    // cross-fade from what it showed to what it shows now, or, for a turn of
    // the board, the board turns. A turn while another runs takes over from
    // it, or waits for it (see decide). Without a turn, the same squares
    // again change nothing, and other squares end every turn at once.
    setSquares(squares, { turn = null, animate = false } = {}) {
      if (disposed) {
        return;
      }
      const how = decide(turn, animate);
      if (how === "queue") {
        enqueue(turn).squares = squares;
        return;
      }
      if (
        !turn &&
        turning() &&
        sameList(squares, (queued && queued.squares) || squareList)
      ) {
        return;
      }
      const cut = how === "snap" && finishTurns();
      const where = ({ x, z }) => `${x},${z}`;
      const before = new Map(
        squareList.map((square, i) => [
          where(square),
          {
            ground: groundShown[i].clone(),
            inset: insetShown[i].clone(),
            square: patternSquares()[i],
          },
        ])
      );
      if (!board || board.instanceMatrix.count !== squares.length) {
        if (board) {
          body.remove(board);
          board.dispose();
          board.geometry.dispose();
        }
        board = new InstancedMesh(
          squaresGeometry(flatPlane(1, 1), squares.length),
          boardMaterial,
          squares.length
        );
        board.frustumCulled = false;
        board.receiveShadow = true;
        // (it casts while the board is up in a turn)
        castFront(board);
        body.add(board);
      }
      squareList = squares;
      // A flip's cross-fade: from what each place showed
      const from =
        (how === "fresh" || how === "on") && turn.kind !== "turn"
          ? squares.map((square) => before.get(where(square)))
          : null;
      const fading = Boolean(from && from.every(Boolean));
      heldSquares = fading ? from.map(({ square }) => square) : null;
      placeSquares();
      // The squares' marks go with their squares; as the board flips, each
      // place's fade from what it showed, as its colours
      highlights.setSquares(squares, {
        byPlace: (how === "fresh" || how === "on") && turn.kind !== "turn",
      });
      highlights.set(squareMarkList, { primary: squarePrimary });
      roads.setSquares(squares, {
        byPlace: (how === "fresh" || how === "on") && turn.kind !== "turn",
      });
      roads.set(roadList);
      fadeFrom = null;
      fade = 1;
      if ((how === "fresh" || how === "on") && turn.kind === "turn") {
        startTurn(turn);
      } else if (fading) {
        startSquareFade(turn, from);
      }
      slotSquares();
      colorSquares();
      if (cut && !animations.length && onSettled) {
        onSettled();
      }
      invalidate();
    },

    // With `animate` and a `turn` (layout.boardTurn), the pieces whose
    // placement has changed follow it from where they are drawn: those on the
    // board, since the reserve's don't change; a turn while another runs
    // takes over from it, or waits for it, as setSquares's. Without a turn,
    // the same pieces again change nothing while a turn runs; anything else
    // ends every turn at once, and then, with `animate`, each piece goes from
    // where it is drawn to its place as motion.motionsFor says (an arc to
    // another square), or, without, is there at once. The sounds are not
    // played from here: the arcs are timed by the constants motion.js shares
    // with boot/sound.js (PIECE_TRANSITION, DROP_GAP), and landings() is
    // there for the test that checks the two agree.
    // In the air a piece touches nothing: no contact shade under it, no stack
    // contact to or from it. A piece placed `faded` (layout.pieceTransforms)
    // is drawn see-through, casts no shadow, and has no contact shade, nor
    // holds one up. With `jump` (a change of more than one ply), the pieces
    // in the air pass each other freely, as on the 2D board, and clear only
    // what stands still. With `together` (a move made by taps called back),
    // every arc lands at once, as its one sound (motion.motionsFor's). With
    // `finish` (a new position stepped to by the wheel, as the 2D board's
    // finishAnimations has it), the pieces' motions first end where they
    // were going, as for a turn, and what comes now starts from there;
    // without (any other change: a step by a button or hotkey, a ply
    // played, a move being made by taps, its hand moving on mid-way), from
    // where they are drawn.
    // Each flat and capstone keeps the yaw it had, but for a turn it rides
    // (layout.carryYaws): its pattern never spins or jumps. With `forget`
    // (another game), none is kept: each takes the one given. `rode` is a
    // turn the pieces were placed for that is already over (finishTurns's).
    setPieces(
      pieces,
      pieceCounts,
      {
        turn = null,
        animate = false,
        jump = false,
        together = false,
        finish = false,
        forget = false,
        rode = null,
      } = {}
    ) {
      if (disposed) {
        return;
      }
      const how = decide(turn, animate);
      if (how === "queue") {
        Object.assign(enqueue(turn), { pieces, pieceCounts });
        return;
      }
      // (shown again, unless a move put off whole keeps them back again)
      if (unshown.size) {
        unshown = new Set();
        piecesMoved = true;
      }
      // (carried from the pieces as placed: after finishTurns, if it runs,
      // whose queued pieces ride the turn they waited for)
      const carried = () =>
        carryYaws(
          pieces,
          new Map(forget ? [] : placed.map((piece) => [piece.id, piece])),
          turn || rode
        )
          .map((piece) => ({ ...piece }))
          .sort(byId);
      if (
        !turn &&
        turning() &&
        (queued && queued.pieces
          ? sameList(
              pieces.map((piece) => ({ ...piece })).sort(byId),
              queued.pieces.map((piece) => ({ ...piece })).sort(byId)
            )
          : sameList(carried(), placed))
      ) {
        return;
      }
      const cut = how === "snap" && finishTurns();
      const next = carried();
      // Whether any piece is placed anew
      const changed = !sameList(next, placed);
      // The pieces' own motions end where they are drawn: what comes now
      // starts from there. A turn or flip first puts them where they land
      // (and fades what they bury), as a move during a turn first ends it:
      // nothing rides the board in the air. So does a new position.
      // Otherwise they are first brought to where they are now, which may
      // be past the last frame drawn (this change's own work comes between):
      // a motion that has ended since is over, its piece where it landed,
      // never sent off again from where that frame drew it on its way.
      // (The clock is read once for both: a motion that ended between two
      // readings would be neither landed here nor under way there.)
      const now = clock();
      if (turn || finish) {
        pieceMotion.finish();
      } else if (motions.size) {
        placeMoving(now);
      }
      // (and the faded looks put off until a landing, which a move put off
      // whole keeps: waitForPrograms)
      const fading = new Map(fadeLater);
      const running = stopMotions();
      const groups = {};
      pieces.forEach((piece) => {
        const key = piece.color + piece.kind;
        (groups[key] = groups[key] || []).push(piece);
      });
      Object.keys(materials).forEach((key) => {
        const color = Number(key[0]);
        const kind = key.slice(1);
        const list = groups[key] || [];
        const counts = (pieceCounts && pieceCounts[color]) || {};
        // The faded mesh holds as many, so that it is rarely made again
        const capacity = Math.max(
          (kind === "cap" ? counts.cap : counts.flat) || 0,
          list.length
        );
        [false, true].forEach((faded) => {
          const name = key + (faded ? FADED : "");
          let mesh = meshes[name];
          if (mesh && mesh.userData.capacity === capacity) {
            return;
          }
          if (mesh) {
            scene.remove(mesh, nearMeshes[name]);
            mesh.dispose();
            nearMeshes[name].dispose();
            freeInstancedGeometry(mesh.geometry);
            if (innerMeshes[name]) {
              scene.remove(innerMeshes[name]);
              innerMeshes[name].dispose();
              // (its aPiece and aGlassStack are the mesh's, freed with it)
              freeInstancedGeometry(innerMeshes[name].geometry, []);
            }
          }
          // Its own geometry, sharing the piece's, with each piece's seed
          const aPiece = new InstancedBufferAttribute(
            new Float32Array(capacity * 3),
            3
          );
          // and what glass tells a stack by (glass.js)
          const aGlassStack = new InstancedBufferAttribute(
            new Float32Array(capacity * 2),
            2
          );
          mesh = new InstancedMesh(
            instancedGeometry(kind === "cap" ? cap : flat, {
              aPiece,
              aGlassStack,
            }),
            (faded ? fadedMaterials : materials)[key],
            capacity
          );
          mesh.userData.capacity = capacity;
          if (!faded) {
            // What lies on each piece, for its stack contact (materials.js)
            mesh.instanceColor = new InstancedBufferAttribute(
              new Float32Array(capacity * 3),
              3
            );
          }
          mesh.castShadow = !faded;
          castFront(mesh);
          mesh.receiveShadow = true;
          mesh.frustumCulled = false;
          meshes[name] = mesh;
          // Its near surface: the same pieces, from its own attributes, so
          // the same shader program; casting no shadow of its own
          const near = new InstancedMesh(
            mesh.geometry,
            nearMaterials[name],
            capacity
          );
          near.instanceMatrix = mesh.instanceMatrix;
          near.instanceColor = mesh.instanceColor;
          // (the mesh itself casts its shadows)
          near.receiveShadow = false;
          near.frustumCulled = false;
          near.visible = false;
          nearMeshes[name] = near;
          scene.add(mesh, near);
          if (innerMaterials[name]) {
            // Its opaque sides, drawn with the opaque things, taking the
            // lamps' shadows outside (innerSideMaterial) as the mesh does,
            // and casting none: the mesh casts them
            const inner = new InstancedMesh(
              instancedGeometry(flatSides, { aPiece, aGlassStack }),
              innerMaterials[name],
              capacity
            );
            inner.instanceMatrix = mesh.instanceMatrix;
            inner.instanceColor = mesh.instanceColor;
            inner.receiveShadow = true;
            inner.customDepthMaterial = noShadow;
            inner.frustumCulled = false;
            inner.visible = false;
            innerMeshes[name] = inner;
            scene.add(inner);
          }
        });
      });
      orderSeeThrough();
      // A turn taking over has the pieces where they are now, first
      const turned =
        (how === "fresh" || how === "on") && turn.kind === "turn"
          ? startTurn(turn)
          : null;
      const before = shown;
      // The pieces as they were last placed, by id: as they were before a
      // move put off whole (waitForPrograms), whose motions this one starts
      // with its own
      const waited = waitingMove;
      const was =
        waited && waited.deferred
          ? waited.deferred.was
          : new Map(placed.map((piece) => [piece.id, piece]));
      placed = next;
      shown = new Map(placed.map((piece) => [piece.id, piece]));
      if (turned) {
        // Every piece on the board rides it, the one at its centre too: from
        // where it is, less the lift the board starts from
        const size = boardSize();
        const lift = turned.plan.start || 0;
        const riders = [];
        placed.forEach((to) => {
          const from = before.get(to.id);
          if (from && onBoard(size, to)) {
            riders.push({ from: { ...from, y: from.y - lift }, to });
          }
        });
        turned.riders = riders;
        turned.refresh();
      } else if (how === "fresh") {
        const size = boardSize();
        const movers = [];
        const still = [];
        // A piece on the mirror line stays where it is; every piece keeps
        // its yaw (layout.carryYaws)
        placed.forEach((to) => {
          const from = before.get(to.id);
          if (
            from &&
            (from.x !== to.x ||
              from.y !== to.y ||
              from.z !== to.z ||
              from.kind !== to.kind)
          ) {
            movers.push({ from, to });
            shown.set(to.id, from);
          } else if (onBoard(size, to)) {
            still.push(to);
          }
        });
        if (movers.length) {
          startFlip(turn, movers, still);
        }
      } else if (!turn && animate && !paused && !lost) {
        // Each piece goes from where it is drawn to its place: in an arc to
        // another square, timed to land with its sound; straight within its
        // square or reserve slot; turning on its edge to stand up or lie down
        const landings = startMotions(
          before,
          was,
          running,
          jump,
          together,
          now
        );
        if (changed) {
          // In seconds as they pass, as the sounds are timed: the clock's
          // run slower or faster (setTimeScale)
          landingTimes =
            timeScale > 0 ? landings.map((t) => t / timeScale) : landings;
        }
        if (waitingMove && !waitingMove.deferred) cutWaiting(now);
        waitForPrograms(now, {
          before,
          was,
          running,
          fading,
          jump,
          together,
        });
      } else if (changed) {
        landingTimes = [];
      }
      // (a move still waiting whose motions this change ended: a turn or a
      // flip lands them, as a step of the wheel does, and an unanimated
      // change, another game's too, puts the pieces where they are placed)
      if (waitingMove === waited) cutWaiting(now);
      piecesGap = layout ? layout.gap || 0 : null;
      // (on the panel as it is drawn, while the gap under the board eases)
      if (gapEase) shiftReserve();
      piecesMoved = true;
      writeMoved();
      if (cut && !animations.length && onSettled) {
        onSettled();
      }
      invalidate();
    },

    // Where the 2D board has each piece, by id (layout.flatPlaces)
    setFlatPlaces(places) {
      if (disposed) {
        return;
      }
      flatPlaces = places;
      if (flatness) {
        piecesMoved = true;
        invalidate();
      }
    },

    // How near the pieces are drawn to those places: 0 none, 1 there, with
    // no pool of light, which the 2D board has none of
    setFlatness(value) {
      if (disposed || value === flatness) {
        return;
      }
      flatness = value;
      piecesMoved = true;
      // Uniforms only, as setSpotlight's
      if (tuningWanted().falloff !== tuning.falloff) {
        showTuning(tuningWanted());
      }
      invalidate();
    },

    // How plain the scene is drawn: 0 as it is, 1 as the 2D and 2.5D boards
    // are, every material matte paint (textures.js uMatPlain), with no pool of
    // light, and the pieces stacked squarely. Uniforms only, as setSpotlight's.
    setPlain(value) {
      if (disposed || value === plainness) {
        return;
      }
      plainness = value;
      look.uMatPlain.value = value;
      // (only a piece set askew moves, so without one the shadows stay)
      if (placed.some((piece) => piece.askew)) piecesMoved = true;
      if (tuningWanted().falloff !== tuning.falloff) {
        showTuning(tuningWanted());
      }
      invalidate();
    },

    setCamera(view) {
      if (disposed) {
        return;
      }
      if (view.orthographic) {
        const h = view.halfHeight;
        const w = h * view.aspect;
        Object.assign(orthographicCamera, {
          left: -w,
          right: w,
          top: h,
          bottom: -h,
        });
        camera = orthographicCamera;
      } else {
        perspectiveCamera.fov = view.fov;
        perspectiveCamera.aspect = view.aspect;
        camera = perspectiveCamera;
      }
      camera.near = view.near;
      camera.far = view.far;
      camera.position.fromArray(view.position);
      camera.quaternion.fromArray(view.quaternion);
      camera.updateProjectionMatrix();
      invalidate();
    },

    // Has `step(now)`, with now the animations' clock in seconds, run at the
    // start of every frame drawn, before anything moves or is drawn, until it
    // returns true; the frame loop runs meanwhile. The step sets the camera
    // for the frame it starts. A new step replaces the last; null stops it.
    drive(step) {
      if (disposed) {
        return;
      }
      driver = step || null;
      if (driver) {
        invalidate();
      }
    },

    setPaused(value) {
      if (disposed) {
        return;
      }
      paused = Boolean(value);
      if (paused) {
        cancel();
        loopEnded();
        driver = null;
        clearFront();
        // Its owner knows it has left: no piece waits mid-way to be seen,
        // nor a mark half faded
        finishTurns();
        const ended = animations;
        animations = [];
        ended.forEach((animation) => animation.finish());
        if (waitingMove) startWaiting(clock(), "dropped");
        resumeClock(false);
        // Nothing is made behind the first frame while it is left
        if (background) background.pause();
      } else {
        shownFrom = counts.frames;
        if (background) background.resume();
        if (precompileOwed) {
          precompileOwed = false;
          precompileAll();
        }
        invalidate();
      }
    },

    // A 2D canvas above the DOM over the board, for the pieces to be drawn
    // on too, or null for none. The scene sizes its drawing buffer; its CSS
    // size is its owner's.
    setFront(canvas2d) {
      if (disposed) {
        return;
      }
      if (canvas2d === front) {
        return;
      }
      clearFront();
      front = canvas2d || null;
      frontContext = front ? front.getContext("2d") : null;
      sizeFront();
      invalidate();
    },

    invalidate,
    render,
    // Draws a frame now, whatever is under way: the view's step included
    drawNow,

    // The gap drawn under the board, in squares
    gapShown: () => gapShown,

    // How far a toggle of the large coordinates has eased, from 0 to 1, or
    // null with none under way; how much the coordinates on the frame are
    // shown meanwhile; and the layout as drawn (its frame's and
    // container's reach, and its gap, on their way)
    easeShare: () => easeShare(),
    labelsOpacity: () => labelsOpacity(),
    layoutShown: () => (layout ? shownLayout() : null),

    // The ease of the layout under way at `now` (the animations' clock), as
    // the large coordinates are turned on or off: { id, share }, `share`
    // how far it has gone, from 0 to 1 by the board's easing, and `id`
    // another for each ease begun; or null. What is drawn in px (the
    // camera, the DOM over the canvas) eases by it, from where it was
    // drawn as the ease began.
    layoutEase(now = clock()) {
      return formEase
        ? {
            id: formEase.id,
            share: ease(
              Math.min(
                Math.max(
                  formEase.start === null
                    ? 0
                    : (now - formEase.start) / PIECE_TRANSITION,
                  0
                ),
                1
              )
            ),
          }
        : null;
    },

    // The gap under the board is drawn as `from` (squares) from now, and
    // eases to the layout's from there, the letters in it shown all the
    // while: the scene taking over from a board that showed the gap so, with
    // its letters. Paused (not shown), or where the two are the same, the
    // layout's at once.
    easeGapFrom(from) {
      if (disposed || lost || !layout || !layout.vertical || !layout.panel) {
        return;
      }
      endGapEase(false);
      if (!paused && Math.abs(from - layout.gap) * layout.unit > GAP_SAME_PX) {
        gapShown = from;
        easeGap(true);
      }
      shapeLayout(shownLayout());
      shiftReserve();
      shadowsDirty = true;
      invalidate();
    },

    // The scene, just shown, takes a toggle of the large coordinates over
    // from the 2D board, which was easing with it: an ease of the layout
    // begins from now (layoutEase), for what is drawn in px to ease by from
    // where the 2D board had it, the layout itself as it is; and the
    // coordinates on the frame, if any, go on to all from `open` shown.
    // Coordinates that were going in 2D (`leaving`: { layout, list, color,
    // font, em }, the layout as it is with them, layout.withLabels, and
    // setLabels' list and style for it) are made here, `open` shown on a
    // frame as far on its way from that layout's, and go on to none with
    // the ease, as those turned off in 3D do; their planes' program is the
    // labels' own (labels.js's keeper), so none is made.
    // A panel under the board that the 2D board had shallower (`depth`, in
    // squares: Vertical Layout Style, Compact) is drawn so, and eases to
    // the layout's with the rest, what lies on it and under it with it.
    // Its id, or null with none begun.
    easeLayoutFrom({ open, leaving = null, depth = null }) {
      if (disposed || lost || paused || !layout) {
        return null;
      }
      const going = Boolean(leaving) && leaving.list.length > 0 && open > 0;
      easeForm(
        going
          ? mixForms(layoutForm(layout), layoutForm(leaving.layout), open)
          : formShown(),
        true
      );
      if (depth !== null && layout.vertical && layout.panel) {
        formEase.depth = depth;
        shapeLayout(shownLayout());
        shiftReserve();
      }
      if (going) {
        const { layout: made, list, ...style } = leaving;
        labels.set(made, list, style);
        labelFade = { from: Math.min(open, 1), to: 0, waiting: false };
        labelsGone = style;
      } else if (labels.count() > 0 && open !== null && open < 1) {
        labelFade = { from: open, to: 1, waiting: false };
      }
      labels.show(shownLayout(), labelsOpacity());
      invalidate();
      return formEase.id;
    },

    // The animations' clock now, in seconds, as `drive`'s step is given it
    now: clock,
    // Whether the clock stands still, a frame held for its programs
    waiting: () => clockHeldAt !== null,

    // The end times, in seconds from its start, of the arcs (and drops from
    // the hand) onto the board that the last change of the pieces started,
    // distinct and ascending: when each lands, in seconds as they pass (at a
    // time scale of 0.5, twice its arc's length). [] when it started none.
    landings() {
      return [...landingTimes];
    },

    // Time runs k times as fast for the animations, for looks and tests
    setTimeScale(k) {
      askedScale = k;
      rescale();
    },

    // Every animation takes `factor` times as long, whatever setTimeScale
    // asks for (scene3d/slowMotion.js, the tuning panel's)
    setSlowMotion(factor) {
      slowMotion = factor > 0 ? factor : 1;
      rescale();
    },

    // Every animation runs `k` times as fast (Animation Speed), with
    // whatever setTimeScale and setSlowMotion ask for: what is under way
    // carries on from where it is drawn, at the new rate
    setSpeed(k) {
      speed = k > 0 ? k : 1;
      rescale();
    },

    // Draws at Quality tier `tier` (utils/quality.js QUALITY's): its
    // resolution, shadow maps and their softness, textures' octaves and layers
    // (one recompile, as the next frame or precompile draws), and its glass
    // mode (glass.js); the shadows drawn again, and one frame
    setQuality(next) {
      if (disposed || !QUALITY[next]) {
        return;
      }
      // (what was made behind the first frame was for the tier before:
      // precompile, after this, makes the rest)
      dropBackground();
      tier = next;
      glass.setMode(QUALITY[tier].glass);
      if (sceneColors) {
        // (frost drawn by lowFrost at Low only)
        applyAll();
      }
      orderSeeThrough();
      piecesMoved = true;
      applyTier(tier, {
        renderer,
        lights,
        pieces: tierPieces(),
        surfaces: tierSurfaces,
        softness: tuning.shadowRadius,
        pixelRatio,
        shadowSize,
      });
      sizeFront();
      frameTimer.clear();
      shadowsDirty = true;
      // Where it was applied: the frame drawn last, and whether anything
      // moved, animated or waited to
      tierSwitch = { tier, frame: counts.frames, atRest: atRest() };
      invalidate();
    },

    // The tier in use
    quality: () => tier,

    // Whether nothing moves, animates or waits to, and the view is not
    // driven: where a tier can be applied unseen
    atRest: () => atRest(),

    // Compiles the programs `next` needs, while the scene draws on at the
    // tier in use (tiers.js compileTier: { fresh, ready, dispose }); null
    // while the context is lost or there are no lamps yet
    compileQuality(next) {
      if (disposed || lost || !lights || !QUALITY[next]) {
        return null;
      }
      return compileTier(renderer, scene, camera, {
        tier: next,
        variants: standIns.variantsAt(next),
        surfaces: tierSurfaces,
      });
    },

    // Whether programs compile off the page's thread
    // (KHR_parallel_shader_compile)
    parallelCompile: () => parallel,

    // Makes every program precompile makes at the tier in use, off the
    // page's thread (tiers.js prepareTier: { ready, cancel, dispose }), for
    // precompile and the frame after it to find ready: before the first
    // frame. Null without parallel compiles, while the context is lost or
    // before there are lamps (precompile then compiles them itself).
    // `onProgress(done, total)` is told how many are ready; `busy()`, whether
    // its owner's view is being moved (dragged, pinched): no compile is
    // begun behind the first frame meanwhile, as while anything animates.
    prepare(onProgress, { busy: moved = () => false } = {}) {
      if (disposed || lost || !lights || !parallel) {
        return null;
      }
      dropBackground();
      shownFrom = counts.frames;
      const prepared = prepareTier(renderer, scene, camera, {
        split,
        variants: standIns.variantsAt(tier),
        extra: () => glass.prepare(camera),
        // (the environment first, made once its programs are ready)
        before: environment
          ? null
          : { make: draftEnvironment, then: makeEnvironment },
        onProgress,
        // (behind the first frame: none begun before it is drawn, while
        // anything animates, or while a move waits)
        busy: () =>
          counts.frames === shownFrom ||
          busy() ||
          waitingMove !== null ||
          moved(),
        // (a frame for what one left out, or held, once it can be drawn)
        wake: invalidate,
        // (and the places of the nearest glass, drawn into their own target)
        passes: () => glass.passObjects(camera),
        // (each drawn once behind the first frame as precompile draws it)
        warmPasses: {
          materials: () => glass.idMaterials(),
          draw: () => glass.precompile(camera),
        },
        rank: backgroundRank,
        delay: programDelay,
        fail: prepareFails,
      });
      // Once the first frame's are ready, the rest are the scene's to wait
      // for; precompile follows them
      prepared.ready.then((done) => {
        if (done !== true || !split || disposed || lost) {
          return;
        }
        background = prepared;
        if (paused) prepared.pause();
        prepared.settled.then((all) => {
          if (background !== prepared) {
            return;
          }
          background = null;
          heldSince = null;
          // (a clock held stays held: the next frame, the first in the new
          // look, is drawn at it, and it goes on as the frame after begins)
          if (waitingMove) startWaiting(clock());
          const stall = settleStall();
          if (stall > 0) {
            const until = performance.now() + stall;
            while (performance.now() < until);
          }
          // Then precompile, where any had to be made (on a return to 3D
          // none was, and it would only draw the shadows again). It finds
          // them all made, and each drawn once (warm). Not while 3D is
          // left, but once it is shown again. Where making them failed,
          // what a frame needs is made as it needs it, as without the
          // background.
          if (all === true && prepared.fresh() && !lost && !disposed) {
            if (paused) {
              precompileOwed = true;
            } else {
              precompileAll();
              drawNow();
            }
          }
          prepared.dispose();
          // (a frame, for what was left out)
          invalidate();
        });
      });
      return {
        ready: prepared.ready,
        cancel: prepared.cancel,
        // (once the first frame is drawn, the scene lets it go)
        dispose: () => {
          if (background !== prepared) prepared.dispose();
        },
      };
    },

    // Whether programs are still being made behind the first frame
    preparing: () => Boolean(background),

    // An edit begins (a setting changed: its work, and the programs it may
    // need, can hold up the next frame for longer than a landing is away).
    // While anything moves with programs still made behind it, the clock
    // stands still from here until a frame is drawn, and the landings ahead
    // with it (onClockHeld), so that none is heard before its piece lands.
    editing() {
      if (disposed || lost || paused || !background || moving === 0) {
        return;
      }
      holdClock();
      invalidate();
    },

    // A change of the game that may give pieces begins (its commit's work,
    // the save's and setPieces', holds the page's thread, the picture
    // frozen with it). While a piece is in flight, the clock stands still
    // from here until a frame is drawn, and the landings ahead with it, as
    // for an edit: what flies steps on from where it was drawn, and the
    // move given starts from there; but never back past a landing since the
    // picture, as a stall's catchUp: a piece that landed unseen in the
    // meantime stays landed, and the move given starts it from its landing.
    givingPieces() {
      if (disposed || lost || paused || moving === 0) {
        return;
      }
      holdClock(true);
      invalidate();
    },

    // Compiles every program a piece or surface can take at the tier in use
    // (tiers.js precompile), so that none is compiled while something moves:
    // before the first frame, and after setQuality. Draw a frame at once
    // after it (drawNow): it leaves the canvas and the shadow maps drawn for
    // it alone. Nothing while the context is lost or there are no lamps yet.
    // While programs are still being made behind the first frame
    // (prepare's), once they are.
    precompile() {
      if (!background) precompileAll();
    },

    // The intervals, in real milliseconds, between the last (up to 60)
    // frames drawn while pieces moved, oldest first; and forgetting them
    motionIntervals() {
      return frameTimer.intervals();
    },
    clearMotionIntervals() {
      frameTimer.clear();
    },

    // The developer's switch (not a setting, not saved, on by default): off,
    // the fill lamps' shadow maps are left as they are in frames where
    // pieces move (the key lamp's are drawn), and drawn again once they
    // settle
    setFillShadowsMoving(on) {
      fillShadowsMoving = Boolean(on);
      if (fillShadowsMoving && freezeFillShadows(lights, false)) {
        shadowsDirty = true;
        invalidate();
      }
    },
    fillShadowsMoving: () => fillShadowsMoving,

    // Where the piece `id` is drawn now, from its own mesh's corners as its
    // matrix places them: { bottom, top }, its lowest and highest points;
    // null if no such piece is placed
    drawnExtent(id) {
      const piece = placed.find((p) => p.id === id);
      if (!piece) {
        return null;
      }
      const drawn = drawnAt(shown.get(id) || piece);
      const corners = (drawn.kind === "cap" ? cap : flat).getAttribute(
        "position"
      );
      const place = pieceMatrix(drawn);
      const corner = new Vector3();
      let bottom = Infinity;
      let top = -Infinity;
      for (let i = 0; i < corners.count; i++) {
        corner.fromBufferAttribute(corners, i).applyMatrix4(place);
        bottom = Math.min(bottom, corner.y);
        top = Math.max(top, corner.y);
      }
      return { bottom, top };
    },

    // The ink of each coordinate on the frame as drawn (labels.js ink),
    // for the tests
    labelInk() {
      return labels.ink();
    },

    // The pieces as drawn now, sorted by id: every field each placement was
    // given, and its scale; the air under each, for glass; the number of
    // contact shades, and each shade; the stack counts on
    // the pieces, where each lies; the marks on the board, and the marks on
    // the squares (setSquareMarks's `list`) and the roads (setRoads's), as
    // given; the road segments shown, where each is drawn; the ids of the
    // pieces outlined (setOutlined), sorted; each square's
    // ground and shape as drawn (where it lies at rest); the pieces in
    // motion; and,
    // only while the board turns, the `body`: { angle, lift }
    snapshot() {
      return {
        pieces: drawnPlaced().map((piece) => {
          const drawn = drawnAt(shown.get(piece.id) || piece);
          return {
            ...drawn,
            scale: drawn.scale === undefined ? 1 : drawn.scale,
          };
        }),
        // The air under each piece as last written (airUnder), by id:
        // none while no piece is glass
        air: Object.fromEntries(airOf),
        contacts: contact.count(),
        // Each stack contact: the id of the piece it darkens and of the
        // piece on it (touching it, or coming down to it or going up from
        // it), and how dark it is, from 0 to 1
        stackContacts: placed
          .filter((piece) => stackedOn(piece.id))
          .map(({ id }) => {
            const upper = stackedOn(id);
            return {
              id,
              upper: upper.id,
              opacity: stackContactOf(id, upper),
            };
          }),
        // What each piece a stack contact darkens is given of the piece on
        // it: its kind, where its middle is, its yaw, and, scaled with a
        // mini piece, its outline, which the contact is measured from
        // across the top (materials.js STACK_OUTLINES), and its reach over
        // the rounded edge, for an overhang (STACK_FOOTPRINTS)
        stackFootprints: placed
          .filter((piece) => stackedOn(piece.id))
          .map(({ id }) => {
            const upper = stackedOn(id);
            const scale = upper.scale === undefined ? 1 : upper.scale;
            const sized = ({ width, depth, radius }) => ({
              width: width * scale,
              depth: depth * scale,
              radius: radius * scale,
            });
            return {
              id,
              upper: upper.id,
              kind: upper.kind,
              x: upper.x,
              z: upper.z,
              yaw: upper.yaw || 0,
              outline: sized(STACK_OUTLINES[upper.kind]),
              reach: sized(STACK_FOOTPRINTS[upper.kind]),
            };
          }),
        // Each contact shade: its piece's id, its size and how dark it is
        shades: shadesShown.map(({ id, width, depth, opacity }) => ({
          id,
          width,
          depth,
          opacity: opacity === undefined ? 1 : opacity,
        })),
        counts: countList
          .filter(({ pieceId }) => tops.has(pieceId))
          .map(({ pieceId, text }) => {
            const { x, top, z } = tops.get(pieceId);
            return { pieceId, text, x, y: top + COUNT_LIFT, z };
          }),
        marks: markList.map((mark) => ({ ...mark })),
        squareMarks: JSON.parse(JSON.stringify(squareMarkList)),
        squareMarksDrawn: highlights.state(),
        roads: JSON.parse(JSON.stringify(roadList)),
        roadSegments: roads.segments(),
        // ANALYSIS-3D: the suggested moves as last given, and each one
        // drawn: its key, its opacity now and where that is going
        suggestions: suggestions.shapes(),
        suggestionState: suggestions.state(),
        suggestionsWaiting: Boolean(suggestionsPending),
        // The evaluation bar as drawn (evalBar.js state), or null, and
        // whether it slides or fades now
        evalBar: evalBar.state(),
        evalBarMoving: evalBar.moving(),
        // ANALYSIS-3D: end
        // Whether a frame is asked for and not yet drawn, and whether the
        // frame loop runs (something animates, or the view is driven)
        frameRequested: pending !== null,
        looping: looping(),
        // Each outlined piece's hull as last written: its id, the height
        // below which it is brought up (null for none) and how far over
        // that (outline.js's PIECE_LIFT on a piece, BASE_LIFT on the board,
        // as it set it)
        outlineBases: [...outlineBases].map(([id, base]) => ({
          id,
          base: base ? base.y : null,
          lift: outlines.liftOf(id),
        })),
        // How plain the scene is drawn (setPlain), and how much of each
        // outline shows, by id
        plain: plainness,
        outlineShares: Object.fromEntries(
          [...outlineShares].map(([id, { share }]) => [id, share])
        ),
        // The ids of the pieces outlined now, sorted
        outlined: placed
          .filter((piece) => outlinedIds.has(piece.id) && !piece.faded)
          .map((piece) => piece.id),
        // The square part of the board as it lies: its turn about y and
        // its lift (0 and 0 at rest)
        bodyLies: { yaw: body.rotation.y, lift: body.position.y },
        // The panel's pattern frame: its turn about y (PANEL_TURN under
        // the board, 0 beside it), and its rails' inside and outside
        // (materials.js setSurfaceRails), in its own position; null with
        // no panel
        panelYaw: panel ? panel.rotation.y : null,
        panelRails: panel
          ? (([a, b]) => ({
              inner: { x0: a.x, z0: a.y, x1: a.z, z1: a.w },
              outer: { x0: b.x, z0: b.y, x1: b.z, z1: b.w },
            }))(panelMaterial.userData.uniforms.uMatRails.value)
          : null,
        // Each square: its place and colour, and its ground's material and
        // pattern (layerShot's; with no style, the whole square's), and its
        // shape's, or null with no style
        squares: squareList.map(({ coord, x, z, dark }, i) => {
          board.getMatrixAt(i, matrix);
          const e = matrix.elements;
          return {
            coord,
            x,
            z,
            dark: Boolean(dark),
            color: "#" + groundShown[i].getHexString(),
            ...layerShot(board, boardMaterial, squareSlots.ground, i),
            patternYaw: Math.atan2(e[8], e[0]),
            shape: insets
              ? layerShot(insets, insetMaterial, squareSlots.shape, i)
              : null,
          };
        }),
        // How strongly the squares' patterns show, from 0 to 1: less only
        // while a flip cross-fades their colours
        squarePattern: boardMaterial.userData.uniforms.uMatFade.value,
        // Each piece's and surface's look as applied (looks.js applyLooks):
        // { pieces: pieceLooks's, after lowFrost, surfaces: surfaceLooks's
        // looks }
        looks: looksShown ? JSON.parse(JSON.stringify(looksShown)) : null,
        // How each solid piece material draws its rim, keyed player and kind
        // ("1flat"): its uRimOn (materials.js setPieceBorder: 0 none, 1
        // ring, 2 edge)
        borders: Object.fromEntries(
          Object.entries(materials).map(([key, material]) => [
            key,
            material.userData.uniforms.uRimOn.value,
          ])
        ),
        moving,
        // The motions the last change of the pieces started: { id, kind,
        // delay, prior } (`prior`: whether it took over a piece in flight)
        started: started.map(({ id, kind, delay, prior }) => ({
          id,
          kind,
          delay: delay || 0,
          prior: Boolean(prior),
        })),
        // The gap between the board and the panel under it as drawn (the
        // layout's but while it eases to it), and the panel as drawn there
        // (null with none), in squares
        gap: gapShown,
        panel: layout && layout.panel ? shownLayout().panel : null,
        // The letters' band in that gap as drawn (labels.js gapBand): {
        // opacity, z0, z1 }, or null with none
        letters: labels.gapBand(),
        // Each band of coordinates on the frame as drawn (labels.js shown),
        // the letters' first
        labelBands: labels.shown(),
        // While the board turns, how far it has turned and how high it is
        ...(ride ? { body: { angle: ride.angle, lift: ride.lift } } : {}),
      };
    },

    // How far the panel, and the reserve on it, is drawn from where the
    // layout has it, in z, in squares: none but while the gap under the
    // board eases
    panelOffset() {
      return panelShift();
    },

    stats() {
      return {
        ...counts,
        // The shader programs made so far
        programs: renderer.info.programs ? renderer.info.programs.length : 0,
        // Whether programs are still being made behind the first frame
        background: Boolean(background),
        // A held clock's step on (ms): the frames' pace now, and the gaps
        // (ms) between the frame loop's last frames it is taken from
        frameStep: frameStep() * 1000,
        frameGaps: frameGaps.map((gap) => gap * 1000),
        // The clock as the last frame drawn had it (s), or null
        clockDrawn: drawnClock,
        // three.js's count of the geometries and textures it holds
        memory: { ...renderer.info.memory },
        // ANALYSIS-3D: the geometries the suggestions have made
        suggestionGeometries: suggestions.geometries(),
        // The state of the lamps the pieces' first lit material shown was
        // last set up for, as three.js numbers it (it sets up every lit
        // program again where this changes), or null
        lightsState: lightsState(),
        // The tier in use and what it sets (pixelRatio as drawn)
        quality: {
          tier,
          ...QUALITY[tier],
          pixelRatio: renderer.getPixelRatio(),
        },
        // Each lamp's shadow map size, softness, and whether its map is drawn
        // with the shadows, the key lamp first
        lamps: lights ? lampShadows(lights) : [],
        // The pool of light's uniforms (lights.js poolUniforms)
        pool: poolUniforms(),
        moving,
        animating: animations.length > 0,
        // The last tier setQuality applied: { tier, frame (the frame drawn
        // last), atRest (atRest's then) }, or null
        tierSwitch,
        // Whether the square highlights, roads or outlines fade now
        fading: animations.some(
          (animation) =>
            animation.highlights || animation.roads || animation.outlines
        ),
        // How much higher the key lamp's shadow reaches now, while the board
        // turns or flips, or over a very tall stack (raiseShadows)
        shadowRaise: lights ? lights.userData.raise || 0 : 0,
        // Whether the board turns or flips, or a turn waits to
        turning: turning(),
        // Whether the view is being driven
        driving: driver !== null,
        labels: labels.count(),
        labelBuilds: labels.builds(),
        insets: insets ? insets.count : 0,
        fadedOpacity,
        // How many piece meshes draw their see-through shadow
        // (seeThroughShadowMaterial) into the lamps' shadow maps
        seeThroughShadows: Object.values(meshes).filter(
          (mesh) =>
            mesh.visible &&
            Object.values(shadowMaterials).includes(mesh.customDepthMaterial)
        ).length,
        // How many of the solid pieces' materials are see-through, by the
        // theme's colors
        seeThrough: Object.values(materials).filter(
          (material) => material.transparent
        ).length,
        // Glass pieces (glass.js): the mode drawn, the glass meshes shown,
        // and the bytes of High's frame copy; and how much of its shine the
        // last frame showed (glass.js glassShine)
        glass: { ...glass.stats(), shine: glassShared.uGlassShine.value },
      };
    },

    // The room environment's light on a face looking up against the
    // hemisphere's, measured now and as lights.js assumes it (ROOM_UP), for
    // tests; null while the context is lost
    roomUp() {
      if (disposed || lost) {
        return null;
      }
      if (!environment) {
        makeEnvironment();
      }
      return {
        measured: measureRoomUp(renderer, environment.texture),
        assumed: ROOM_UP,
      };
    },

    // [r, g, b] at CSS px (x, y), drawn afresh; null while the context is lost
    readPixel(x, y) {
      if (disposed || lost) {
        return null;
      }
      drawNow();
      const gl = renderer.getContext();
      const ratio = renderer.getPixelRatio();
      const pixel = new Uint8Array(4);
      renderer.setRenderTarget(null);
      gl.readPixels(
        Math.floor(x * ratio),
        gl.drawingBufferHeight - 1 - Math.floor(y * ratio),
        1,
        1,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        pixel
      );
      return [pixel[0], pixel[1], pixel[2]];
    },

    // [[r, g, b, a], …] of the CSS px from (x, y), `width` by `height`, row
    // by row from the top, drawn afresh; null while the context is lost
    readPixels(x, y, width, height) {
      if (disposed || lost) {
        return null;
      }
      drawNow();
      const gl = renderer.getContext();
      const ratio = renderer.getPixelRatio();
      const w = Math.round(width * ratio);
      const h = Math.round(height * ratio);
      const data = new Uint8Array(w * h * 4);
      renderer.setRenderTarget(null);
      gl.readPixels(
        Math.floor(x * ratio),
        gl.drawingBufferHeight - Math.floor(y * ratio) - h,
        w,
        h,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        data
      );
      const pixels = [];
      for (let row = h - 1; row >= 0; row--) {
        for (let col = 0; col < w; col++) {
          const i = (row * w + col) * 4;
          pixels.push([data[i], data[i + 1], data[i + 2], data[i + 3]]);
        }
      }
      return pixels;
    },

    // Frees everything and cancels a pending frame. After this every setter
    // does nothing. The WebGL context lives as long as the canvas does, unless
    // `releaseContext` lets it go now, for a canvas that is going away.
    dispose({ releaseContext = false } = {}) {
      if (disposed) {
        return;
      }
      cancel();
      clearFront();
      dropBackground(false);
      animations = [];
      driver = null;
      front = null;
      frontContext = null;
      disposed = true;
      canvas.removeEventListener("webglcontextlost", contextLost);
      canvas.removeEventListener("webglcontextrestored", contextRestored);
      labels.dispose();
      marks.dispose();
      highlights.dispose();
      roads.dispose();
      // ANALYSIS-3D
      suggestions.dispose();
      evalBar.dispose();
      // ANALYSIS-3D: end
      outlines.dispose();
      contact.dispose();
      stackCounts.dispose();
      Object.values(meshes).forEach((mesh) => mesh.dispose());
      Object.values(nearMeshes).forEach((mesh) => mesh.dispose());
      Object.values(innerMeshes).forEach((mesh) => mesh.dispose());
      Object.keys(meshes).forEach((name) => {
        freeInstancedGeometry(meshes[name].geometry);
        if (innerMeshes[name]) {
          freeInstancedGeometry(innerMeshes[name].geometry, []);
        }
      });
      if (board) {
        board.dispose();
        board.geometry.dispose();
      }
      insets = removeInsets();
      removeWell();
      [frame, panel, table].forEach((mesh) => mesh && mesh.geometry.dispose());
      if (lights) {
        disposeLights(lights);
      }
      standIns.dispose();
      glass.dispose();
      flat.dispose();
      cap.dispose();
      flatSides.dispose();
      [
        ...Object.values(materials),
        ...Object.values(fadedMaterials),
        ...Object.values(nearMaterials),
        ...Object.values(shadowMaterials),
        ...Object.values(innerMaterials),
        noShadow,
        ...surfaces,
      ].forEach((material) => material.dispose());
      dropDraft();
      if (environment) {
        environment.dispose();
      }
      renderer.dispose();
      // The listeners are gone, so the loss this causes reaches no one
      if (releaseContext) {
        renderer.forceContextLoss();
      }
    },
  };
  return api;
}
