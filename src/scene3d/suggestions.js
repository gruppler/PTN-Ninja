// three.js: the suggested moves on the board (suggestionShapes.js's shapes):
// each stack move's arrow, a round tube along its arcs with a flat head
// where it ends and where it leaves, as long and as wide as the 2D arrow's,
// which faces the eye and points the way it does as the eye sees it, and
// its counts on round badges; and each suggested placement's small piece.
// The arrows drawn in Arrows are drawn here too, as arrows with no counts
// and no head where they leave, in their own colours (suggestionShapes.js
// annotationShapes): the board shows them or the suggestions, never both
// (utils/suggestions.js), and they cost no programs of their own.
//
// They are drawn marks, not things on the table: unlit, in the theme's flat
// colours with the pieces' border colour round them, casting and taking no
// shadow. A piece nearer the eye hides them as it hides anything behind it.
//
// One mesh, there from the start with nothing to draw, so that the scene's
// precompile compiles its programs and no suggestion ever does. Its parts:
//   - the small pieces and the arrows' tubes, their near sides only, in one
//     flat colour;
//   - the heads, the border drawn in the shader from how far a point is
//     from the head's edges;
//   - the solids' inverted hulls in the border colour, their outline;
//   - the badges: discs that turn to face the eye, each with its digit (or
//     a bare digit, in a head).
// It is drawn a suggestion at a time, each its depth before its colour, so
// that each is one shape however its parts overlap: a faint arrow's line
// under its own badge is not seen through it, nor is the badge doubled
// over it.
//
// They are blended by their alpha over everything of the board, the pieces
// and the last move's outline, by render order. Unlike the squares' marks
// (highlights.js) they write
// depth, and are drawn strongest first under a strict depth test, arrows
// and pieces in one order (suggestionShapes.js drawOrder), each one's depth
// a little nearer the eye than the next weaker's: where two cross the
// stronger shows, a weaker one in front of it blended over it, never
// cutting it away, and a faint one fades as one shape, its far side never
// showing through its near side.
//
// A badge is part of its arrow, as its head is. Against the board and the
// pieces its depth is pulled BADGE_PULL toward the eye, so that the stack
// or the head it lies on does not cut it, while a stack in front still
// hides it; and its own arrow's line is kept off it in the stencil, so
// that the line never crosses its digit. Against every other arrow its
// depth is its own, as its heads' is: where an earlier suggestion has
// marked its colour in the stencil, the badge is in sight only where it is
// nearer the eye than that; and once its arrow is drawn, its own depth is
// written in place of the pulled, for the later ones. So depth decides
// between arrows, the stronger winning only where two lie within RANK_PULL,
// exactly as for heads. The marks are bits of their own (EARLIER_MARK,
// BADGE_MARK, DISC_MARK), which High's glass, the stencil's other user,
// never sets and never finds set: a last pass over everything drawn takes
// them away again, and puts the badges' pulled depth back where they are
// drawn, for what is drawn after. With no stencil buffer, a badge lies
// over any arrow within BADGE_PULL behind it, an arrow's line nearer the
// eye than its badge may cross it, and a later arrow may show through a
// stack where a hidden badge lies.
//
// A change fades over the squares' marks' FADE_DURATION: a suggestion that
// stays eases to its new strength, one that goes eases out and is then
// dropped. The scene runs `step` in its frame loop meanwhile.
// The order, though, changes at once: where two suggestions overlap and
// their strengths cross (an arrow and a placement, as two arrows), the
// one in front of the other goes from blended over it to cutting it, or
// back, in one frame. At the crossing they are as strong as each other,
// so the change is slight.
import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CustomBlending,
  DoubleSide,
  FrontSide,
  Float32BufferAttribute,
  Group,
  AlwaysDepth,
  AlwaysStencilFunc,
  EqualStencilFunc,
  KeepStencilOp,
  NotEqualStencilFunc,
  ReplaceStencilOp,
  ZeroStencilOp,
  LessDepth,
  LessEqualDepth,
  LinearFilter,
  Matrix4,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  Quaternion,
  ShaderMaterial,
  SrcAlphaFactor,
  Vector3,
} from "three";
import { parseHexRgba } from "../themes";
import { FLAT_THICKNESS, WALL_YAW } from "./dimensions";
import { capGeometry, flatGeometry } from "./geometry";
import { FADE_DURATION } from "./highlights";
import { hullOf } from "./outline";
import { BADGE_SIZE, arcAt, arcTangent, drawOrder } from "./suggestionShapes";
import { DIMMED, PLACEMENT_OUTLINE } from "../utils/suggestions";

// Among the see-through things (`transparent`, which three.js draws after
// every opaque thing), after the glass (to 0.95, glass.js), the see-through
// pieces (1) and the last move's outline (1.2, outline.js), which a faint
// arrow then shows through as it shows the piece; before the faded pieces
// (1.5) and the stack counts (2). The mesh takes 1.22, and the pass that
// takes its stencil mark away 1.235.
export const SUGGESTION_ORDER = 1.22;
// How far a hovered suggestion's fellows fade (utils/suggestions.js, which
// the 2D overlay shares)
export { DIMMED };
// How much nearer the eye each suggestion's depth is than the next
// weaker's, in squares
const RANK_PULL = 0.002;
// How many steps a tube takes along each arc, and how many sides it has
const TUBE_STEPS = 16;
const TUBE_SIDES = 10;
// How many of its first steps are cut at the base of the head it leaves
const CUT_STEPS = 4;
// The rings, pole to pole, of the ball where two arcs meet
const BALL_STEPS = 6;
// How far behind the head it leaves its hull lies along those steps, as a
// share of the hull's radius, so that the head hides it there by a margin:
// the head lies through the line's middle, and a hull of TUBE_SIDES sides
// reaches up to sin(π / TUBE_SIDES), 0.31, of its radius in front of that,
// and the arc's bulge over the head's length up to 0.006 more, which is a
// quarter of the radius of the narrowest arrow's hull
const CUT_SINK = 0.75;
// How far toward the eye a badge's depth is pulled, in squares, against
// the stack or the head it lies on and its own arrow
export const BADGE_PULL = 0.15;
// The stencil's bits: where a suggestion drawn before has its depth
// (EARLIER_MARK), where the one being drawn has a badge in sight
// (BADGE_MARK), and where any badge is drawn (DISC_MARK)
const EARLIER_MARK = 0x80;
const BADGE_MARK = 0x40;
const DISC_MARK = 0x20;
const MARKS = EARLIER_MARK | BADGE_MARK | DISC_MARK;
// How a material uses them (three.js tests and writes the stencil only
// where `stencilWrite` is set): drawn where (stencil & `mask`) compares by
// `func` with (`ref` & `mask`); where drawn, `op` on the bits `write`
// (Replace sets them as `ref` has them); `fail` where the stencil's test
// fails, `zfail` where the depth's does
const stencil = (
  material,
  {
    func = AlwaysStencilFunc,
    ref = 0,
    mask = 0,
    write = 0,
    op = KeepStencilOp,
    fail = KeepStencilOp,
    zfail = KeepStencilOp,
  } = {}
) => {
  material.stencilWrite = true;
  material.stencilRef = ref;
  material.stencilFuncMask = mask;
  material.stencilFunc = func;
  material.stencilWriteMask = write;
  material.stencilFail = fail;
  material.stencilZFail = zfail;
  material.stencilZPass = op;
  return material;
};
// A badge's border, as a share of its radius, and the digits' atlas: ten
// cells in a row
const BADGE_BORDER = 0.14;
const CELL_PX = 64;
const DIGITS = "0123456789";
// How much darker a small capstone's sides are than its top, so that its
// shape reads without light
const SIDE_SHADE = 0.3;
// How much of the border colour tints a flat's and a wall's narrow edges
const EDGE_TINT = 0.15;
// How short a head may look, of its length, when it points toward the eye
// or away: 0.6 of it, so never shorter than 0.6 of its width
const HEAD_MIN = 0.6;
// What a head's point is, for the shader
const HEAD_CORNER = 1;
const HEAD_TIP = 2;
// How far over the board a small piece's outline floats
const FLOAT = 0.002;
// Farther than any point is from an edge: no border there
const NO_EDGE = 1e3;

const colorOf = (hex) => {
  const { r, g, b } = parseHexRgba(hex || "#808080");
  return new Color().setRGB(r / 255, g / 255, b / 255, "srgb");
};

const blended = (material) => {
  material.transparent = true;
  material.blending = CustomBlending;
  material.blendSrc = SrcAlphaFactor;
  material.blendDst = OneMinusSrcAlphaFactor;
  // (the alpha too, as `over` has it: the main canvas's stays 1, and the
  // front canvas, clear where the board is, takes theirs)
  material.blendSrcAlpha = OneFactor;
  material.blendDstAlpha = OneMinusSrcAlphaFactor;
  material.toneMapped = false;
  return material;
};

// Ribbons, heads, small pieces and their hulls: `fill` inside, `border`
// within `rim` of the nearest of up to three edges (`edges`: how far from
// each)
const strokeMaterial = (side) =>
  blended(
    new ShaderMaterial({
      side,
      depthFunc: LessDepth,
      vertexShader: `
        attribute vec3 fill;
        attribute vec3 border;
        attribute vec3 edges;
        attribute float rim;
        attribute float alpha;
        attribute vec3 along;
        attribute float across;
        attribute float pull;
        attribute float head;
        attribute vec3 foot;
        attribute float clip;
        varying float vClip;
        varying vec2 vJoin;
        varying vec3 vFill;
        varying vec3 vBorder;
        varying vec3 vEdges;
        varying float vRim;
        varying float vAlpha;
        void main() {
          vFill = fill;
          vBorder = border;
          vEdges = edges;
          vRim = rim;
          vAlpha = alpha;
          vec4 eye = modelViewMatrix * vec4(position, 1.0);
          // The line where it leaves: nothing of it shows behind the base
          // of the head there ("foot" its middle, "along" the way to its
          // tip), as the eye sees that base, nor in the base's border
          // ("clip" wide). How far before that line this point is, in a
          // measure that runs straight across the view.
          vClip = 1.0;
          // A head the line runs into: how far to the side of its middle
          // line this point is, and half the line's width ("foot"'s first
          // two, which a head has no other use for)
          vJoin = head > 0.5 ? foot.xy : vec2(0.0);
          if (clip != 0.0) {
            vec3 base = (modelViewMatrix * vec4(foot, 1.0)).xyz;
            vec3 way = mat3(modelViewMatrix) * along;
            vec3 toEye = -normalize(base);
            vec3 seen = way - toEye * dot(way, toEye);
            float span = length(seen);
            vec3 pointing = span > 1e-4 ? seen / span : vec3(0.0, 1.0, 0.0);
            // (or, "clip" below nothing, nothing of it before that line:
            // the line's border, where it runs into the head it ends in)
            float ahead = dot(eye.xyz, pointing);
            vClip = clip > 0.0 ? ahead - clip * eye.z / base.z : -ahead;
          }
          // A ribbon's or a head's point: "across" to the side of its line,
          // which heads "along", as the eye sees it, so that it faces the
          // eye from wherever it is seen
          if (head > 0.5) {
            // A head's point: this is its base's middle, "along" the way
            // from there to its tip. It lies as the eye sees it: its tip
            // the way the head points across the view (no nearer its base
            // than HEAD_MIN of its length, however it points toward the
            // eye or away), its base's corners to either side of that
            vec3 way = mat3(modelViewMatrix) * along;
            vec3 toEye = -normalize(eye.xyz);
            float deep = dot(way, toEye);
            vec3 seen = way - toEye * deep;
            float span = length(seen);
            vec3 pointing = span > 1e-4 ? seen / span : vec3(0.0, 1.0, 0.0);
            if (head > 1.5) {
              eye.xyz += pointing * max(span, length(way) * ${HEAD_MIN.toFixed(
                3
              )}) + toEye * deep;
            } else {
              eye.xyz += cross(pointing, toEye) * across;
            }
          } else if (across != 0.0) {
            vec3 side = cross(mat3(modelViewMatrix) * along, -normalize(eye.xyz));
            float length_ = length(side);
            side = length_ > 1e-4 ? side / length_ : vec3(1.0, 0.0, 0.0);
            eye.xyz += side * across;
          }
          gl_Position = projectionMatrix * eye;
          // Its depth, as if it were "pull" nearer the eye: the stronger of
          // two suggestions that meet lies over the other (or, "pull" below
          // nothing, farther: the hull within the head it leaves)
          if (pull != 0.0) {
            vec4 near = projectionMatrix * (eye + vec4(0.0, 0.0, pull, 0.0));
            gl_Position.z = near.z / near.w * gl_Position.w;
          }
        }
      `,
      fragmentShader: `
        varying vec3 vFill;
        varying vec3 vBorder;
        varying vec3 vEdges;
        varying float vRim;
        varying float vAlpha;
        varying float vClip;
        varying vec2 vJoin;
        void main() {
          if (vAlpha < 0.004 || vClip < 0.0) discard;
          // Where the line runs into a head, across the line's width, the
          // head's base has no border: the two are one shape there
          float aside = abs(vJoin.x);
          float blur = max(fwidth(aside), 1e-6);
          float joined =
            vJoin.y <= 0.0 ? 0.0 : 1.0 - smoothstep(vJoin.y - blur * 0.5, vJoin.y + blur * 0.5, aside);
          float d = min(vEdges.x, min(vEdges.y, vEdges.z + joined));
          float w = max(fwidth(d), 1e-6);
          float inside = smoothstep(vRim - w * 0.5, vRim + w * 0.5, d);
          gl_FragColor = vec4(mix(vBorder, vFill, inside), vAlpha);
          #include <colorspace_fragment>
        }
      `,
    })
  );

// The badges: a disc about `position` that faces the eye, `corner` its
// corner in [-1, 1]², `size` its radius in squares; a bare count its digit
// alone, where it is more than half ink. Each step draws them at their own
// depth (`pull` nearer the eye, their arrow's, as its line and heads are)
// or `pulled` BADGE_PULL nearer:
//   - `ahead`: where an earlier suggestion has its depth, in front of it at
//     their own: marked in sight, and the earlier one's mark taken off, so
//     that `depth` reaches them there too;
//   - `depth`: where no earlier one has its depth (or `ahead` took its mark
//     off), pulled, in front of what is there (the stack or head it lies
//     on, if no nearer than that): marked in sight, and pulled depth
//     written, which its own heads and line are then drawn against;
//   - `colour`: where marked in sight, its colour, marking that it is
//     drawn;
//   - `settle`, `nearest`: where marked in sight, its own depth written
//     instead of the pulled, the nearest's of its arrow's: so the later
//     suggestions find it where it is, as they find a head;
//   - `release`: its mark taken off again, wherever it is;
//   - `restore`: once all are drawn, its pulled depth again where a badge is
//     drawn (what is drawn after the suggestions finds it as before), and
//     every mark taken off.
const BADGE_STEPS = {
  ahead: {
    depthFunc: LessDepth,
    stencil: {
      func: NotEqualStencilFunc,
      ref: BADGE_MARK,
      mask: EARLIER_MARK,
      write: EARLIER_MARK | BADGE_MARK,
      op: ReplaceStencilOp,
    },
  },
  depth: {
    pulled: true,
    depthWrite: true,
    depthFunc: LessDepth,
    stencil: {
      func: EqualStencilFunc,
      ref: BADGE_MARK,
      mask: EARLIER_MARK,
      write: BADGE_MARK,
      op: ReplaceStencilOp,
    },
  },
  colour: {
    pulled: true,
    colour: true,
    depthFunc: LessEqualDepth,
    stencil: {
      func: EqualStencilFunc,
      ref: MARKS,
      mask: BADGE_MARK,
      write: EARLIER_MARK | DISC_MARK,
      op: ReplaceStencilOp,
    },
  },
  settle: {
    depthWrite: true,
    depthFunc: AlwaysDepth,
    stencil: { func: EqualStencilFunc, ref: BADGE_MARK, mask: BADGE_MARK },
  },
  nearest: {
    depthWrite: true,
    depthFunc: LessDepth,
    stencil: { func: EqualStencilFunc, ref: BADGE_MARK, mask: BADGE_MARK },
  },
  release: {
    depthTest: false,
    stencil: { write: BADGE_MARK, op: ZeroStencilOp },
  },
  restore: {
    pulled: true,
    depthWrite: true,
    depthFunc: LessDepth,
    stencil: {
      func: EqualStencilFunc,
      ref: DISC_MARK,
      mask: DISC_MARK,
      write: MARKS,
      op: ZeroStencilOp,
      fail: ZeroStencilOp,
      zfail: ZeroStencilOp,
    },
  },
};
const badgeMaterial = (atlas, step) => {
  const how = BADGE_STEPS[step];
  const material = stencil(
    blended(
      new ShaderMaterial({
        uniforms: {
          atlas: { value: atlas },
          pulled: { value: how.pulled ? 1 : 0 },
        },
        depthWrite: Boolean(how.depthWrite),
        colorWrite: Boolean(how.colour),
        vertexShader: `
        uniform float pulled;
        attribute vec2 corner;
        attribute float size;
        attribute float cell;
        attribute float bare;
        attribute vec3 fill;
        attribute vec3 border;
        attribute vec3 ink;
        attribute float alpha;
        attribute float pull;
        varying vec2 vCorner;
        varying float vCell;
        varying float vBare;
        varying vec3 vFill;
        varying vec3 vBorder;
        varying vec3 vInk;
        varying float vAlpha;
        void main() {
          vBare = bare;
          vCorner = corner;
          vCell = cell;
          vFill = fill;
          vBorder = border;
          vInk = ink;
          vAlpha = alpha;
          vec4 eye = modelViewMatrix * vec4(position, 1.0);
          eye.xy += corner * size;
          gl_Position = projectionMatrix * eye;
          // Its depth, as if it were nearer the eye: pulled, or as its
          // arrow's line and heads are
          float by = pulled > 0.5 ? ${BADGE_PULL.toFixed(3)} : pull;
          vec4 near = projectionMatrix * (eye + vec4(0.0, 0.0, by, 0.0));
          gl_Position.z = near.z / near.w * gl_Position.w;
        }
      `,
        fragmentShader: `
        uniform sampler2D atlas;
        varying vec2 vCorner;
        varying float vCell;
        varying float vBare;
        varying vec3 vFill;
        varying vec3 vBorder;
        varying vec3 vInk;
        varying float vAlpha;
        void main() {
          float r = length(vCorner);
          float w = max(fwidth(r), 1e-6);
          float disc = 1.0 - smoothstep(1.0 - w, 1.0, r);
          // (a bare count is its digit alone, as the 2D arrow's head has it)
          if (vAlpha * disc < 0.004) discard;
          float inside = 1.0 - smoothstep(${(1 - BADGE_BORDER).toFixed(
            3
          )} - w * 0.5, ${(1 - BADGE_BORDER).toFixed(3)} + w * 0.5, r);
          vec2 uv = vec2((vCell + vCorner.x * 0.5 + 0.5) / ${DIGITS.length.toFixed(
            1
          )}, vCorner.y * 0.5 + 0.5);
          float text = texture2D(atlas, uv).a * inside;
          vec3 color = mix(mix(vBorder, vFill, inside), vInk, max(text, vBare));
          float shown = mix(disc, text, vBare);
          if (vAlpha * shown < 0.004 || (vBare > 0.5 && text < 0.5)) discard;
          gl_FragColor = vec4(color, vAlpha * shown);
          #include <colorspace_fragment>
        }
      `,
      })
    ),
    how.stencil
  );
  material.depthFunc = how.depthFunc || LessEqualDepth;
  // (`release` reaches every badge, in sight or not)
  material.depthTest = how.depthTest !== false;
  return material;
};

// The digits, white on nothing, ten cells in a row
function drawAtlas(canvas, font) {
  canvas.width = CELL_PX * DIGITS.length;
  canvas.height = CELL_PX;
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#fff";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = `700 ${Math.round(CELL_PX * 0.72)}px ${font || "sans-serif"}`;
  DIGITS.split("").forEach((digit, i) => {
    const metrics = context.measureText(digit);
    // Centred by the ink, not the line box
    const up = metrics.actualBoundingBoxAscent || 0;
    const down = metrics.actualBoundingBoxDescent || 0;
    context.fillText(digit, CELL_PX * (i + 0.5), CELL_PX / 2 + (up - down) / 2);
  });
}

// What a list of shapes needs of the theme: by player, { flat, wall, cap,
// border, capBorder, text } (hex), and `rim`, the border's width in squares
const PLACEHOLDER = {
  flat: "#cccccc",
  wall: "#cccccc",
  cap: "#cccccc",
  border: "#444444",
  capBorder: "#444444",
  text: "#000000",
};

// How many numbers each attribute holds a vertex (3 where not here)
const SIZES = {
  corner: 2,
  size: 1,
  cell: 1,
  bare: 1,
  rim: 1,
  alpha: 1,
  across: 1,
  pull: 1,
  head: 1,
  clip: 1,
};
// The fewest vertices (or indices) a geometry has room for
const ROOM = 4096;
const NOWHERE = { x: 0, y: 0, z: 0 };
const UP = new Vector3(0, 1, 0);
const ON_SIDE = new Vector3(1, 0, 0);
const ON_EDGE = new Quaternion().setFromAxisAngle(
  new Vector3(0, 0, 1),
  Math.PI / 2
);

export function createSuggestions(parent, invalidate = () => {}) {
  const group = new Group();
  parent.add(group);
  const canvas = document.createElement("canvas");
  let atlasFont = null;
  drawAtlas(canvas, null);
  const atlas = new CanvasTexture(canvas);
  atlas.minFilter = LinearFilter;
  atlas.generateMipmaps = false;

  const make = (material, order) => {
    const mesh = new Mesh(new BufferGeometry(), material);
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    // Nothing to draw yet, but there to be compiled
    mesh.geometry.setAttribute(
      "position",
      new Float32BufferAttribute(new Float32Array(9), 3)
    );
    mesh.geometry.setDrawRange(0, 0);
    group.add(mesh);
    return mesh;
  };
  // The solids (near sides), the heads ("strokes", both sides), the hulls
  // (far sides) and the badges are one mesh, drawn a suggestion at a time,
  // strongest first (one that goes keeps its place until it is gone): first
  // its depth alone, then its colour where that depth is its own, so that
  // each is blended over what is behind it once, as one shape, however its
  // parts overlap (a faint arrow's line over its own head, its badge over
  // its line). Its colour marks where it is drawn (EARLIER_MARK), so that
  // a later one's badges know whose depth they find there.
  //
  // Its badges' depth comes first, marking where they are in sight
  // (BADGE_MARK): against an earlier suggestion at their own depth, as its
  // heads are; against the board and the pieces pulled. Its heads' depth
  // takes that mark away where a head is nearer the eye than a badge, which
  // it then covers as a piece would; and its line and hulls are kept off
  // the mark, depth and colour, so that its line never crosses its badge,
  // however near the eye it passes. Once it is drawn, its badges' depth is
  // their own again (`settle`, `nearest`) and their mark taken away.
  const SIDES = { pieces: FrontSide, strokes: DoubleSide, hulls: BackSide };
  const PARTS = ["pieces", "strokes", "hulls", "badges"];
  // What a suggestion's group draws, in order: [part, step]
  const STEPS = [
    ["badges", "ahead"],
    ["badges", "depth"],
    ["strokes", "depth"],
    ["pieces", "depth"],
    ["hulls", "depth"],
    ["badges", "colour"],
    ["pieces", "colour"],
    ["strokes", "colour"],
    ["hulls", "colour"],
    ["badges", "settle"],
    ["badges", "nearest"],
    ["badges", "release"],
  ];
  // A part's material in a step, or in the pass after them all that takes
  // the marks away again (`clear`)
  const material = (name, step) => {
    if (name === "badges") {
      return badgeMaterial(atlas, step === "clear" ? "restore" : step);
    }
    const shape = strokeMaterial(SIDES[name]);
    const head = name === "strokes";
    if (step === "depth") {
      shape.colorWrite = false;
      stencil(
        shape,
        head
          ? { write: BADGE_MARK, op: ZeroStencilOp }
          : { func: EqualStencilFunc, mask: BADGE_MARK }
      );
    } else if (step === "colour") {
      shape.depthFunc = LessEqualDepth;
      const mark = { ref: EARLIER_MARK, write: EARLIER_MARK };
      stencil(shape, {
        ...mark,
        op: ReplaceStencilOp,
        ...(head ? {} : { func: EqualStencilFunc, mask: BADGE_MARK }),
      });
    } else {
      shape.colorWrite = false;
      shape.depthWrite = false;
      shape.depthTest = false;
      stencil(shape, { write: MARKS, op: ZeroStencilOp });
    }
    return shape;
  };
  const drawn = make(
    STEPS.map(([name, step]) => material(name, step)),
    SUGGESTION_ORDER
  );
  // Everything drawn again, each part as one, taking the marks away (and
  // the badges' depth pulled again): a geometry of its own, sharing the
  // drawn one's attributes, for its own groups
  const clears = make(
    PARTS.map((name) => material(name, "clear")),
    SUGGESTION_ORDER + 0.015
  );
  const ATTRIBUTES = [
    "fill",
    "border",
    "alpha",
    // the strokes'
    "edges",
    "rim",
    "along",
    "across",
    "pull",
    "head",
    "foot",
    "clip",
    // the badges'
    "corner",
    "size",
    "cell",
    "bare",
    "ink",
  ];
  // A build writes straight into the geometry's arrays. The geometry holds
  // its parts one after another, each with room of its own: `base` its
  // first vertex in the geometry, `room` how many it has room for, `count`
  // how many this build has written; per attribute a view of its stretch of
  // the geometry's array, and the vertices whose numbers this build changed
  // ([first, last], none where first > last), which alone are sent to the
  // GPU. (A part leaves the attributes it has no use for as they are.)
  const part = (min) => ({ min, base: 0, room: 0, count: 0, dirty: {} });
  const stroke = part(64);
  const solid = part(ROOM);
  const outline = part(ROOM);
  const badge = part(64);
  // The parts in the geometry's order (PARTS)
  const sheet = {
    names: ["position", ...ATTRIBUTES],
    parts: [solid, stroke, outline, badge],
    geometry: null,
    fresh: false,
  };
  const NONE = () => [Infinity, -Infinity];
  const clean = (data, names) =>
    names.forEach((name) => (data.dirty[name] = NONE()));
  // How many BufferGeometries this has made, the first, empty one too
  let geometriesMade = 0;
  // A new geometry, its parts with room for `rooms` vertices, what this
  // build has written of each kept: sent whole on its first use, nothing in
  // it drawn yet
  const layOut = (rooms) => {
    geometriesMade++;
    const total = Math.max(
      rooms.reduce((sum, room) => sum + room, 0),
      1
    );
    const geometry = new BufferGeometry();
    sheet.names.forEach((name) => {
      const n = SIZES[name] || 3;
      const array = new Float32Array(total * n);
      geometry.setAttribute(name, new BufferAttribute(array, n));
      let base = 0;
      sheet.parts.forEach((data, i) => {
        const view = array.subarray(base * n, (base + rooms[i]) * n);
        if (data[name] && data.count) {
          view.set(data[name].subarray(0, data.count * n));
        }
        data[name] = view;
        base += rooms[i];
      });
    });
    let base = 0;
    sheet.parts.forEach((data, i) => {
      data.base = base;
      data.room = rooms[i];
      base += rooms[i];
      clean(data, sheet.names);
    });
    geometry.setDrawRange(0, 0);
    const shared = new BufferGeometry();
    sheet.names.forEach((name) =>
      shared.setAttribute(name, geometry.getAttribute(name))
    );
    shared.setDrawRange(0, 0);
    drawn.geometry.dispose();
    clears.geometry.dispose();
    drawn.geometry = geometry;
    clears.geometry = shared;
    sheet.geometry = geometry;
    sheet.fresh = true;
  };
  // Room for at least `n`, in steps that each double it
  const roomFor = (data, n) =>
    Math.max(data.min, 2 ** Math.ceil(Math.log2(n || 1)));
  // Room in `data` for `n` vertices at least
  const roomUp = (data, n) =>
    layOut(sheet.parts.map((p) => (p === data ? roomFor(p, n) : p.room)));
  // The first geometry, nothing to draw, but there to be compiled
  layOut([1, 1, 1, 1]);
  // Has what each attribute's stretch changed sent, unless the geometry is
  // new this build (sent whole)
  const send = () => {
    const { geometry } = sheet;
    sheet.names.forEach((name) => {
      const attribute = geometry.getAttribute(name);
      const n = attribute.itemSize;
      sheet.parts.forEach((data) => {
        const [first, last] = data.dirty[name];
        if (first <= last && !sheet.fresh) {
          attribute.addUpdateRange(
            (data.base + first) * n,
            (last - first + 1) * n
          );
          attribute.needsUpdate = true;
        }
      });
    });
    sheet.parts.forEach((data) => clean(data, sheet.names));
    sheet.fresh = false;
  };
  // Notes vertex `i` in a stretch of changed ones
  const touch = (range, i) => {
    if (i < range[0]) range[0] = i;
    if (i > range[1]) range[1] = i;
  };
  // Write vertex `i`'s numbers into `a`, as its floats; whether they changed
  const set1 = (a, i, x) => {
    const fx = Math.fround(x);
    if (a[i] === fx) return false;
    a[i] = fx;
    return true;
  };
  const set2 = (a, i, x, y) => {
    const k = i * 2;
    const fx = Math.fround(x);
    const fy = Math.fround(y);
    if (a[k] === fx && a[k + 1] === fy) return false;
    a[k] = fx;
    a[k + 1] = fy;
    return true;
  };
  const set3 = (a, i, x, y, z) => {
    const k = i * 3;
    const fx = Math.fround(x);
    const fy = Math.fround(y);
    const fz = Math.fround(z);
    if (a[k] === fx && a[k + 1] === fy && a[k + 2] === fz) return false;
    a[k] = fx;
    a[k + 1] = fy;
    a[k + 2] = fz;
    return true;
  };
  // The next vertex of `data`, room made for it
  const next = (data) => {
    if (data.count >= data.room) {
      roomUp(data, data.count + 1);
    }
    return data.count++;
  };
  [drawn, clears].forEach((mesh) => (mesh.visible = false));

  // The small pieces' shapes, and their hulls' pushes
  const plain = (geometry) =>
    geometry.index ? geometry.toNonIndexed() : geometry;
  const base = {
    flat: plain(flatGeometry()),
    cap: plain(capGeometry()),
  };
  const hull = {
    flat: plain(hullOf(flatGeometry())),
    cap: plain(hullOf(capGeometry())),
  };

  // The shapes last given, and those on their way out, by key
  let shapes = { arrows: [], pieces: [] };
  let leaving = [];
  // All of them in the order they are drawn: those given in theirs, each
  // that goes where it was, after the one drawn before it then
  let sequence = [];
  const ordered = (before) => {
    const order = [...keysOf(shapes)];
    leaving
      .map((shape) => ({
        shape,
        at: before.findIndex((b) => b.key === shape.key),
      }))
      .sort((a, b) => a.at - b.at)
      .forEach(({ shape, at }) => {
        let after = -1;
        for (let i = at - 1; i >= 0 && after < 0; i--) {
          after = order.findIndex((o) => o.key === before[i].key);
        }
        order.splice(after + 1, 0, shape);
      });
    return order;
  };
  let colors = { 1: PLACEHOLDER, 2: PLACEHOLDER };
  let rim = 0.0065;
  // Each key's fade: { opacity, to, at (when it was last moved on), live
  // (whether its shape was live when last given) }
  const fades = new Map();
  // Where each key's alphas are in each mesh: { mesh: [first, count] }
  let ranges = new Map();
  let lastNow = 0;

  // (a drawn arrow's `alpha` its colour's own)
  const target = (shape) =>
    shape.gone
      ? 0
      : shape.strength *
        (shape.alpha === undefined ? 1 : shape.alpha) *
        (shape.dimmed ? DIMMED : 1);

  // The meshes' geometry, from the shapes given and those leaving
  const build = () => {
    [stroke, solid, outline, badge].forEach((data) => (data.count = 0));
    ranges = new Map();
    const count = { arrows: 0, pieces: 0, badges: 0 };
    const vertex = (
      data,
      p,
      fill,
      border,
      edges,
      alpha,
      along = NOWHERE,
      across = 0,
      pull = 0,
      head = 0,
      foot = NOWHERE,
      clip = 0
    ) => {
      const i = next(data);
      const changed = data.dirty;
      if (set3(data.position, i, p.x, p.y, p.z)) touch(changed.position, i);
      if (set3(data.fill, i, fill.r, fill.g, fill.b)) touch(changed.fill, i);
      if (set3(data.border, i, border.r, border.g, border.b)) {
        touch(changed.border, i);
      }
      if (set3(data.edges, i, edges[0], edges[1], edges[2])) {
        touch(changed.edges, i);
      }
      if (set1(data.rim, i, rim)) touch(changed.rim, i);
      if (set1(data.alpha, i, alpha)) touch(changed.alpha, i);
      if (set3(data.along, i, along.x, along.y, along.z)) {
        touch(changed.along, i);
      }
      if (set1(data.across, i, across)) touch(changed.across, i);
      if (set1(data.pull, i, pull)) touch(changed.pull, i);
      if (set1(data.head, i, head)) touch(changed.head, i);
      if (set3(data.foot, i, foot.x, foot.y, foot.z)) touch(changed.foot, i);
      if (set1(data.clip, i, clip)) touch(changed.clip, i);
    };
    const span = (key, name, data, from) => {
      const range = ranges.get(key) || {};
      range[name] = [from, data.count - from];
      ranges.set(key, range);
    };
    const all = sequence;
    // Each one's depth pulled toward the eye by its place in the order, the
    // first the nearest, where two meet: arrow or piece alike
    const rank = new Map(all.map((shape, i) => [shape, i]));
    const pullOf = (shape) => (all.length - rank.get(shape)) * RANK_PULL;

    const arrowsDrawn = all.filter((shape) => shape.arcs);
    arrowsDrawn.forEach((arrow) => {
      // (a drawn arrow in its own colours, a suggestion in its player's)
      const player = colors[arrow.color] || PLACEHOLDER;
      const fill = colorOf(arrow.fill || player.flat);
      const border = colorOf(arrow.border || player.border);
      const alpha = fades.get(arrow.key).opacity;
      const from = stroke.count;
      const pull = pullOf(arrow);
      const none = [NO_EDGE, NO_EDGE, NO_EDGE];
      // Its line: a round tube along the arcs in the one colour, and its
      // hull, the border's width out all round. Round, so that it is the
      // same from every side. Its arcs stand in the upright plane along
      // the move, so each ring is drawn about the level line across it.
      const side = { x: arrow.head.way.z, y: 0, z: -arrow.head.way.x };
      // Where it leaves, it begins at the base of the head there, inside
      // that base's border, wherever it is seen from (the shader's work:
      // its first steps are cut at that line)
      const leaves = arrow.tail && {
        foot: arrow.tail.base,
        way: {
          x: arrow.tail.tip.x - arrow.tail.base.x,
          y: arrow.tail.tip.y - arrow.tail.base.y,
          z: arrow.tail.tip.z - arrow.tail.base.z,
        },
      };
      // Where it ends, its border stops at the base of the head there, as
      // the eye sees that base: within the head, the line and the head are
      // one shape (the shader's work again, on its last steps)
      const ends = {
        foot: arrow.head.base,
        way: {
          x: arrow.head.tip.x - arrow.head.base.x,
          y: arrow.head.tip.y - arrow.head.base.y,
          z: arrow.head.tip.z - arrow.head.base.z,
        },
      };
      // A ball about `centre`, its rings across `axis` as the tube's are
      const ball = (data, centre, axis, radius, point) => {
        const up = {
          x: axis.y * side.z - axis.z * side.y,
          y: axis.z * side.x - axis.x * side.z,
          z: axis.x * side.y - axis.y * side.x,
        };
        const rings = [];
        for (let i = 0; i <= BALL_STEPS; i++) {
          const angle = (i / BALL_STEPS) * Math.PI;
          const out = -Math.cos(angle) * radius;
          const wide = Math.sin(angle) * radius;
          const ring = [];
          for (let j = 0; j <= TUBE_SIDES; j++) {
            const turn = (j / TUBE_SIDES) * Math.PI * 2;
            const c = Math.cos(turn) * wide;
            const u = Math.sin(turn) * wide;
            ring.push({
              x: centre.x + axis.x * out + side.x * c + up.x * u,
              y: centre.y + axis.y * out + side.y * c + up.y * u,
              z: centre.z + axis.z * out + side.z * c + up.z * u,
            });
          }
          rings.push(ring);
        }
        for (let i = 0; i < BALL_STEPS; i++) {
          const here = rings[i];
          const next = rings[i + 1];
          for (let j = 0; j < TUBE_SIDES; j++) {
            point(here[j]);
            point(here[j + 1]);
            point(next[j]);
            point(here[j + 1]);
            point(next[j + 1]);
            point(next[j]);
          }
        }
      };
      const tube = (data, radius, beyond, color, border = false) => {
        const stop = (p) =>
          vertex(
            data,
            p,
            color,
            color,
            none,
            alpha,
            ends.way,
            0,
            pull,
            0,
            ends.foot,
            -1
          );
        const final = arrow.arcs.length - 1;
        const free = (p) =>
          vertex(data, p, color, color, none, alpha, NOWHERE, 0, pull);
        // (the hull's farther than the head there, which alone hides it)
        const sunk = border ? pull - radius * CUT_SINK : pull;
        const cut = (p) =>
          vertex(
            data,
            p,
            color,
            color,
            none,
            alpha,
            leaves.way,
            0,
            sunk,
            0,
            leaves.foot,
            rim
          );
        arrow.arcs.forEach((arc, n) => {
          let point = free;
          const rings = [];
          for (let i = 0; i <= TUBE_STEPS; i++) {
            const t = i / TUBE_STEPS;
            const along = arcTangent(arc, t);
            const middle = arcAt(arc, t);
            // (its two ends `beyond` where the arcs' are; where two arcs
            // meet, a ball joins them instead)
            const out =
              i === 0 && n === 0
                ? -beyond
                : i === TUBE_STEPS && n === final
                ? beyond
                : 0;
            const centre = {
              x: middle.x + along.x * out,
              y: middle.y + along.y * out,
              z: middle.z + along.z * out,
            };
            // Across the ring, at right angles to `side` and the arc
            const up = {
              x: along.y * side.z - along.z * side.y,
              y: along.z * side.x - along.x * side.z,
              z: along.x * side.y - along.y * side.x,
            };
            const ring = [];
            for (let j = 0; j <= TUBE_SIDES; j++) {
              const turn = (j / TUBE_SIDES) * Math.PI * 2;
              const c = Math.cos(turn) * radius;
              const u = Math.sin(turn) * radius;
              ring.push({
                x: centre.x + side.x * c + up.x * u,
                y: centre.y + side.y * c + up.y * u,
                z: centre.z + side.z * c + up.z * u,
              });
            }
            rings.push({ centre, ring });
          }
          for (let i = 0; i < TUBE_STEPS; i++) {
            point =
              leaves && n === 0 && i < CUT_STEPS
                ? cut
                : border && n === final && i >= TUBE_STEPS - CUT_STEPS
                ? stop
                : free;
            const here = rings[i].ring;
            const next = rings[i + 1].ring;
            for (let j = 0; j < TUBE_SIDES; j++) {
              point(here[j]);
              point(here[j + 1]);
              point(next[j]);
              point(here[j + 1]);
              point(next[j + 1]);
              point(next[j]);
            }
          }
          // Its two ends, closed
          const first = rings[0];
          const last = rings[TUBE_STEPS];
          for (let j = 0; j < TUBE_SIDES; j++) {
            if (n === 0) {
              point = leaves ? cut : free;
              point(first.centre);
              point(first.ring[j + 1]);
              point(first.ring[j]);
            }
            if (n === final) {
              point = border ? stop : free;
              point(last.centre);
              point(last.ring[j]);
              point(last.ring[j + 1]);
            }
          }
          // Where it meets the next arc, a ball as wide as the tube, so that
          // the two turn as one line: their ends would else cross there,
          // and the hull's show through the line
          if (n < final) {
            ball(data, arcAt(arc, 1), arcTangent(arc, 1), radius, free);
          }
        });
      };
      const tubeFrom = solid.count;
      tube(solid, arrow.width / 2, 0, fill);
      span(arrow.key, "pieces", solid, tubeFrom);
      const hullFrom = outline.count;
      tube(outline, arrow.width / 2 + rim, rim, border, true);
      span(arrow.key, "hulls", outline, hullFrom);
      // The heads, where it ends and where it leaves, each through the
      // middle of the tube, which so lies over its tip as the 2D arrow's
      // line does: a triangle from its
      // base's two corners to its tip, turned to face the eye and pointing
      // the way the head does as the eye sees it, never squashed shorter
      // than HEAD_MIN of its length (the shader's work: each point is the
      // base's middle, with the way to the tip). Each point by how far it
      // is from the side opposite it, for the border.
      [arrow.head, arrow.tail].filter(Boolean).forEach((end) => {
        // (the line runs into the head where it ends, through its base;
        // out of the one where it leaves, over its tip)
        const joins = end === arrow.head ? arrow.width / 2 : 0;
        const { tip, base: foot, halfWidth } = end;
        const way = {
          x: tip.x - foot.x,
          y: tip.y - foot.y,
          z: tip.z - foot.z,
        };
        const length = Math.hypot(way.x, way.y, way.z) || 1;
        const wide = halfWidth + rim;
        const slant = Math.hypot(length, wide) || 1;
        // The tip's height over the base, a corner's over the far slant
        const overBase = length;
        const overSlant = (2 * wide * length) / slant;
        const put = (across, edges, part) =>
          vertex(
            stroke,
            foot,
            fill,
            border,
            edges,
            alpha,
            way,
            across,
            pull,
            part,
            { x: across, y: joins, z: 0 }
          );
        put(wide, [overSlant, 0, 0], HEAD_CORNER);
        put(-wide, [0, overSlant, 0], HEAD_CORNER);
        put(0, [0, 0, overBase], HEAD_TIP);
      });
      span(arrow.key, "strokes", stroke, from);
      count.arrows += arrow.gone ? 0 : 1;

      const first = badge.count;
      arrow.badges.forEach(({ x, y, z, text, color, inHead }) => {
        const of = colors[color] || PLACEHOLDER;
        const disc = colorOf(of.flat);
        const edge = colorOf(of.border);
        const ink = colorOf(of.text);
        const cell = Math.max(0, DIGITS.indexOf(String(text).slice(-1)));
        // (two triangles)
        [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, -1],
          [1, 1],
          [-1, 1],
        ].forEach(([cx, cy]) => {
          const i = next(badge);
          const changed = badge.dirty;
          if (set3(badge.position, i, x, y, z)) touch(changed.position, i);
          if (set2(badge.corner, i, cx, cy)) touch(changed.corner, i);
          if (set1(badge.size, i, BADGE_SIZE / 2)) touch(changed.size, i);
          if (set1(badge.cell, i, cell)) touch(changed.cell, i);
          // The last drop's count lies bare in the head
          if (set1(badge.bare, i, inHead ? 1 : 0)) touch(changed.bare, i);
          if (set3(badge.fill, i, disc.r, disc.g, disc.b)) {
            touch(changed.fill, i);
          }
          if (set3(badge.border, i, edge.r, edge.g, edge.b)) {
            touch(changed.border, i);
          }
          if (set3(badge.ink, i, ink.r, ink.g, ink.b)) touch(changed.ink, i);
          if (set1(badge.alpha, i, alpha)) touch(changed.alpha, i);
          if (set1(badge.pull, i, pull)) touch(changed.pull, i);
        });
        count.badges += arrow.gone ? 0 : 1;
      });
      span(arrow.key, "badges", badge, first);
    });

    const matrix = new Matrix4();
    const shade = new Color();
    const point = new Vector3();
    const normal = new Vector3();
    all
      .filter((shape) => shape.kind)
      .forEach((piece) => {
        const player = colors[piece.color] || PLACEHOLDER;
        const isCap = piece.kind === "cap";
        // A flat and a wall in the flat colour, a capstone in its own,
        // their sides tinted a little so that their shape reads
        const fill = colorOf(isCap ? player.cap : player.flat);
        const border = colorOf(isCap ? player.capBorder : player.border);
        // (a capstone's sides are shaded, as light from above leaves them:
        // tinted with its border, which may be lighter than it, they would
        // read as a wide border on one side of it)
        const sides = isCap
          ? fill.clone().multiplyScalar(1 - SIDE_SHADE)
          : fill.clone().lerp(border, EDGE_TINT);
        const alpha = fades.get(piece.key).opacity;
        const pull = pullOf(piece);
        // A flat lies with its base on the board; a wall is the flat stood
        // on edge on its diagonal; a capstone's base is at its origin
        const turn = new Quaternion();
        let lift = 0;
        if (piece.kind === "wall") {
          // (as the scene stands a wall on the board: on its edge, then
          // turned)
          turn
            .setFromAxisAngle(UP, WALL_YAW[piece.color] || 0)
            .multiply(ON_EDGE);
          lift = 0.25;
        } else if (piece.kind === "flat") {
          lift = FLAT_THICKNESS / 2;
        }
        // (over the board by its outline's width, which would else be
        // under it)
        matrix.compose(
          new Vector3(
            piece.x,
            piece.y + lift * piece.scale + rim + PLACEMENT_OUTLINE + FLOAT,
            piece.z
          ),
          turn,
          new Vector3(piece.scale, piece.scale, piece.scale)
        );
        const shape = isCap ? base.cap : base.flat;
        const positions = shape.getAttribute("position");
        const normals = shape.getAttribute("normal");
        const from = solid.count;
        for (let i = 0; i < positions.count; i++) {
          point.fromBufferAttribute(positions, i).applyMatrix4(matrix);
          normal.fromBufferAttribute(normals, i);
          // A capstone's top in the fill, a flat's and a wall's faces (the
          // flat's top and bottom as it lies)
          const face = isCap
            ? Math.max(0, Math.min(1, normal.y))
            : Math.min(1, Math.abs(normal.y));
          vertex(
            solid,
            point,
            shade.copy(sides).lerp(fill, face),
            border,
            [NO_EDGE, NO_EDGE, NO_EDGE],
            alpha,
            NOWHERE,
            0,
            pull
          );
        }
        span(piece.key, "pieces", solid, from);
        // Its hull: each vertex pushed out by the border's width
        const shell = isCap ? hull.cap : hull.flat;
        const at = shell.getAttribute("position");
        const push = shell.getAttribute("push");
        const first = outline.count;
        for (let i = 0; i < at.count; i++) {
          point.fromBufferAttribute(at, i).applyMatrix4(matrix);
          normal
            .fromBufferAttribute(push, i)
            .applyQuaternion(turn)
            .multiplyScalar(rim);
          point.add(normal);
          vertex(
            outline,
            point,
            border,
            border,
            [0, 0, 0],
            alpha,
            NOWHERE,
            0,
            pull
          );
        }
        // TRIAL: and a second, wider, in the theme's primary colour, which
        // shows outside the first
        if (PLACEMENT_OUTLINE && colors.primary) {
          const primary = colorOf(String(colors.primary).slice(0, 7));
          for (let i = 0; i < at.count; i++) {
            point.fromBufferAttribute(at, i).applyMatrix4(matrix);
            normal
              .fromBufferAttribute(push, i)
              .applyQuaternion(turn)
              .multiplyScalar(rim + PLACEMENT_OUTLINE);
            point.add(normal);
            vertex(
              outline,
              point,
              primary,
              primary,
              [0, 0, 0],
              alpha,
              NOWHERE,
              0,
              pull
            );
          }
        }
        span(piece.key, "hulls", outline, first);
        count.pieces += piece.gone ? 0 : 1;
      });

    // The four parts in one geometry, one after another, each in its
    // stretch, and each suggestion's stretches of them as groups, in the
    // order of STEPS; the marks' clearing each part's whole stretch at once.
    // Only what changed is sent on (an engine's next update moves its
    // arrows' and pieces' sizes, not what they are).
    const parts = {
      pieces: solid,
      strokes: stroke,
      hulls: outline,
      badges: badge,
    };
    offsets = {};
    PARTS.forEach((name) => (offsets[name] = parts[name].base));
    const geometry = drawn.geometry;
    send();
    geometry.setDrawRange(0, badge.base + badge.count);
    geometry.clearGroups();
    all.forEach((shape) => {
      const range = ranges.get(shape.key) || {};
      STEPS.forEach(([name], i) => {
        if (range[name] && range[name][1]) {
          geometry.addGroup(
            parts[name].base + range[name][0],
            range[name][1],
            i
          );
        }
      });
    });
    const shared = clears.geometry;
    shared.setDrawRange(0, badge.base + badge.count);
    shared.clearGroups();
    PARTS.forEach((name, i) => {
      if (parts[name].count) {
        shared.addGroup(parts[name].base, parts[name].count, i);
      }
    });
    // With nothing to draw, not drawn at all (no draw call), though still
    // compiled with the scene
    drawn.visible = clears.visible =
      solid.count + stroke.count + outline.count + badge.count > 0;
    shownCount = count;
  };
  let shownCount = { arrows: 0, pieces: 0, badges: 0 };
  // Where each part begins in the one geometry
  let offsets = { pieces: 0, strokes: 0, hulls: 0, badges: 0 };

  // Writes each key's opacity into its vertices
  const writeAlphas = () => {
    ranges.forEach((range, key) => {
      const fade = fades.get(key);
      if (!fade) {
        return;
      }
      const opacity = Math.fround(fade.opacity);
      Object.keys(range).forEach((name) => {
        const [first, count] = range[name];
        const from = first + (offsets[name] || 0);
        const attribute = drawn.geometry.getAttribute("alpha");
        // (only those that changed sent on)
        if (count && attribute.array[from] !== opacity) {
          attribute.array.fill(opacity, from, from + count);
          attribute.addUpdateRange(from, count);
          attribute.needsUpdate = true;
        }
      });
    });
  };

  // Arrows and pieces together, strongest first, a hovered one first of all
  const keysOf = (list) => drawOrder(list);

  return {
    // The shapes to show (suggestionShapes's { arrows, pieces }). `colors`:
    // by player, { flat, wall, cap, border, capBorder, text }; `rim` the
    // border's width in squares; `font` the badges' font family. With
    // `animate`, a change fades from `now` (the scene's clock). Returns
    // whether anything is fading.
    set(
      next,
      { animate = false, now = 0, colors: theme, rim: width, font } = {}
    ) {
      // (the same again is skipped by the scene, before it asks for a frame)
      if (theme) {
        colors = theme;
      }
      if (width !== undefined) {
        rim = width;
      }
      if (font !== undefined && font !== atlasFont) {
        atlasFont = font;
        drawAtlas(canvas, font);
        atlas.needsUpdate = true;
      }
      const given = {
        arrows: (next && next.arrows) || [],
        pieces: (next && next.pieces) || [],
      };
      const staying = new Set(keysOf(given).map((shape) => shape.key));
      // The arrow being drawn (`live`) follows the pointer, as the 2D
      // board's does: it comes at its strength at once, and goes at once.
      // Where one given anew has the `id` of one that goes (the arrow being
      // drawn let go and saved, or drawn over a saved one in another
      // colour, or that drawing given up), and either is live, the new one
      // takes the old one's place as it is, with no fade either way.
      const arriving = new Map();
      keysOf(given).forEach((shape) => {
        if (shape.id && !fades.has(shape.key)) {
          arriving.set(shape.id, shape);
        }
      });
      const handed = new Map();
      // Those shown that are not given go, as they were last shown
      const before = sequence;
      leaving = [];
      before.forEach((shape) => {
        if (
          staying.has(shape.key) ||
          leaving.some((l) => l.key === shape.key)
        ) {
          return;
        }
        const heir = shape.id ? arriving.get(shape.id) : null;
        if (shape.live || (heir && heir.live)) {
          if (heir && !heir.live && !handed.has(heir.key)) {
            handed.set(heir.key, fades.get(shape.key));
          }
          fades.delete(shape.key);
          return;
        }
        leaving.push({ ...shape, gone: true });
      });
      shapes = given;
      lastNow = now;
      let fading = false;
      [...keysOf(shapes), ...leaving].forEach((shape) => {
        const to = target(shape);
        const fade = fades.get(shape.key) ||
          handed.get(shape.key) || { opacity: shape.live ? to : 0 };
        // A live one changes at once, and so does one that was live a moment
        // ago: a saved arrow dims at once while one drawn over it would take
        // it away, and comes back at once when the drawing moves off it
        if (!animate || shape.live || fade.live) {
          fade.opacity = to;
        }
        fade.live = Boolean(shape.live);
        // It goes on toward wherever it is now to go, at the same pace: a
        // running engine gives the same ones again and again, their
        // strengths moving, far sooner than a fade lasts, and a fade begun
        // anew each time would never get under way
        if (fade.to === undefined || fade.opacity === fade.to) {
          fade.at = now;
        }
        fade.to = to;
        fades.set(shape.key, fade);
        fading = fading || fade.opacity !== to;
      });
      if (!animate) {
        leaving.forEach((shape) => fades.delete(shape.key));
        leaving = [];
      }
      sequence = ordered(before);
      build();
      invalidate();
      return fading;
    },

    // Moves the fades on to `now`; whether they are all done
    step(now) {
      lastNow = now;
      let done = true;
      fades.forEach((fade) => {
        if (fade.opacity === fade.to) {
          return;
        }
        // Toward where it is going, at the pace that takes FADE_DURATION
        // from nothing to whole
        const reach = Math.max(now - fade.at, 0) / FADE_DURATION;
        fade.at = now;
        const left = fade.to - fade.opacity;
        fade.opacity =
          Math.abs(left) <= reach
            ? fade.to
            : fade.opacity + Math.sign(left) * reach;
        done = done && fade.opacity === fade.to;
      });
      const gone = leaving.filter(
        (shape) => fades.get(shape.key).opacity === 0
      );
      if (gone.length) {
        leaving = leaving.filter((shape) => !gone.includes(shape));
        sequence = sequence.filter((shape) => !gone.includes(shape));
        gone.forEach((shape) => fades.delete(shape.key));
        build();
      } else {
        writeAlphas();
      }
      invalidate();
      return done;
    },

    // Hidden while the board turns, as the marks printed on it are
    setShown(shown) {
      if (group.visible !== Boolean(shown)) {
        group.visible = Boolean(shown);
      }
    },

    // The shapes last given
    shapes: () => shapes,
    // How many of each are shown (those on their way out apart)
    count: () => ({ ...shownCount }),
    // How many geometries it has made, its first, empty ones too: one
    // more only where a build needs more room than it has
    geometries: () => geometriesMade,
    // Each one drawn, in the order it is drawn: its key, its opacity now
    // and where that is going
    state: () =>
      sequence.map((shape) => {
        const fade = fades.get(shape.key);
        return { key: shape.key, opacity: fade.opacity, target: fade.to };
      }),
    now: () => lastNow,
    group,

    dispose() {
      parent.remove(group);
      drawn.geometry.dispose();
      clears.geometry.dispose();
      drawn.material.forEach((material) => material.dispose());
      clears.material.forEach((material) => material.dispose());
      atlas.dispose();
      base.flat.dispose();
      base.cap.dispose();
      hull.flat.dispose();
      hull.cap.dispose();
    },
  };
}
