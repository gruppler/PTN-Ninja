// three.js: the suggested moves on the board (suggestionShapes.js's shapes):
// each stack move's arrow, a round tube along its arcs with a flat head
// where it ends and where it leaves, as long and as wide as the 2D arrow's,
// which faces the eye and points the way it does as the eye sees it, and
// its counts on round badges; and each suggested placement's small piece.
//
// They are drawn marks, not things on the table: unlit, in the theme's flat
// colours with the pieces' border colour round them, casting and taking no
// shadow. A piece nearer the eye hides them as it hides anything behind it.
//
// The meshes are there from the start with nothing to draw, so that the
// scene's precompile compiles their programs and no suggestion ever does:
//   - the shapes: the small pieces and the arrows' tubes, their near sides
//     only, in one flat colour; the heads, the border drawn in the shader
//     from how far a point is from the head's edges; and the solids'
//     inverted hulls in the border colour, their outline. One mesh, drawn a
//     suggestion at a time, its depth before its colour, so that each is
//     one shape however its parts overlap;
//   - the badges: discs that turn to face the eye, each with its digit.
//
// They are blended by their alpha over everything of the board, the pieces
// and the last move's outline, by render order. Unlike the squares' marks
// (highlights.js) they write
// depth, and are drawn strongest first under a strict depth test, each
// arrow's depth a little nearer the eye than the next weaker's: where two
// cross the stronger shows, and a faint one fades as one shape, its far
// side never showing through its near side.
//
// No arrow covers or cuts a badge, and a stack in front still hides it: the
// badges are first drawn into the stencil alone, where the pieces leave them
// in sight; the strokes are not drawn where that mark is; and the badges are
// then drawn there, taking their mark away again (it is a bit of its own,
// BADGE_MARK, which High's glass, the stencil's other user, never sets and
// never finds set). A head is no line, though: one nearer the eye than a
// badge covers it as a piece would, so the heads take the mark away where
// they lie before it, ahead of the strokes. With no stencil buffer, an
// arrow nearer the eye may cover a badge. A badge's depth is pulled BADGE_PULL toward the eye, so
// that the stack or the head it lies on does not cut it.
//
// A change fades over the squares' marks' FADE_DURATION: a suggestion that
// stays eases to its new strength, one that goes eases out and is then
// dropped. The scene runs `step` in its frame loop meanwhile.
import {
  BackSide,
  BufferGeometry,
  CanvasTexture,
  Color,
  CustomBlending,
  DoubleSide,
  FrontSide,
  EqualStencilFunc,
  Float32BufferAttribute,
  Group,
  Uint32BufferAttribute,
  AlwaysStencilFunc,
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
import { BADGE_SIZE, arcAt, arcTangent } from "./suggestionShapes";
import { DIMMED, PLACEMENT_OUTLINE } from "../utils/suggestions";

// Among the see-through things (`transparent`, which three.js draws after
// every opaque thing), after the glass (to 0.95, glass.js), the see-through
// pieces (1) and the last move's outline (1.2, outline.js), which a faint
// arrow then shows through as it shows the piece; before the faded pieces
// (1.5) and the stack counts (2). The five meshes take 1.21 to 1.235.
export const SUGGESTION_ORDER = 1.22;
// How far a hovered suggestion's fellows fade (utils/suggestions.js, which
// the 2D overlay shares)
export { DIMMED };
// How much nearer the eye each arrow's depth is than the next weaker's, in
// squares
const RANK_PULL = 0.002;
// How many steps a tube takes along each arc, and how many sides it has
const TUBE_STEPS = 16;
const TUBE_SIDES = 10;
// How many of its first steps are cut at the base of the head it leaves
const CUT_STEPS = 4;
// How far toward the eye a badge's depth is pulled, in squares
export const BADGE_PULL = 0.15;
// The stencil's bit that marks where a badge shows
const BADGE_MARK = 0x80;
// How a material uses that bit: the badges' mask sets it ("mark"), the
// heads take it away where they are nearer the eye ("unmark"), the strokes
// are kept off it ("avoid"), the badges are drawn on it ("on": all of them,
// so that where two overlap their depths settle which shows), and a last
// pass over the badges takes it away again ("clear")
const stencil = (material, use) => {
  material.stencilWrite = true;
  material.stencilRef = BADGE_MARK;
  material.stencilFuncMask = BADGE_MARK;
  material.stencilWriteMask = use === "avoid" || use === "on" ? 0 : BADGE_MARK;
  material.stencilFunc = {
    mark: AlwaysStencilFunc,
    avoid: NotEqualStencilFunc,
    on: EqualStencilFunc,
    clear: AlwaysStencilFunc,
    unmark: AlwaysStencilFunc,
  }[use];
  const op = {
    mark: KeepStencilOp,
    avoid: KeepStencilOp,
    on: KeepStencilOp,
    clear: ZeroStencilOp,
    unmark: KeepStencilOp,
  }[use];
  material.stencilFail = op;
  material.stencilZFail = op;
  material.stencilZPass =
    use === "mark" ? ReplaceStencilOp : use === "unmark" ? ZeroStencilOp : op;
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
  stencil(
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
          // two arrows that cross lies over the other
          if (pull > 0.0) {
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
    ),
    "avoid"
  );

// The badges: a disc about `position` that faces the eye, `corner` its
// corner in [-1, 1]², `size` its radius in squares. As the `mask`, the discs
// alone into the stencil (a bare count's digit).
const badgeMaterial = (atlas, pass = "on") => {
  const mask = pass !== "on";
  const material = stencil(
    blended(
      new ShaderMaterial({
        uniforms: { atlas: { value: atlas }, mask: { value: mask ? 1 : 0 } },
        // (the mask writes the badges' depth, so that of two that overlap
        // the nearer alone is drawn, whichever comes first, and a faint
        // arrow's badges are one layer as its shapes are)
        depthWrite: pass === "mark",
        colorWrite: !mask,
        vertexShader: `
        attribute vec2 corner;
        attribute float size;
        attribute float cell;
        attribute float bare;
        attribute vec3 fill;
        attribute vec3 border;
        attribute vec3 ink;
        attribute float alpha;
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
          // Its depth, as if it were nearer the eye
          vec4 near = projectionMatrix * (eye + vec4(0.0, 0.0, ${BADGE_PULL.toFixed(
            3
          )}, 0.0));
          gl_Position.z = near.z / near.w * gl_Position.w;
        }
      `,
        fragmentShader: `
        uniform sampler2D atlas;
        uniform float mask;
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
          if (vAlpha * shown < 0.004) discard;
          if (mask > 0.5 && (vBare > 0.5 ? text < 0.5 : r > 1.0)) discard;
          gl_FragColor = vec4(color, vAlpha * shown);
          #include <colorspace_fragment>
        }
      `,
      })
    ),
    pass
  );
  // (the pass that takes the mark away reaches every badge, in sight or not)
  material.depthTest = pass !== "clear";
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
  const masks = make(badgeMaterial(atlas, "mark"), SUGGESTION_ORDER - 0.01);
  // The solids (near sides), the ribbons (both) and the hulls (far sides)
  // are one mesh, drawn a suggestion at a time: first its depth alone, then
  // its colour where that depth is its own, so that each is blended over
  // what is behind it once, as one shape, however its parts overlap (a
  // faint arrow's ribbon over its own head)
  const SIDES = [FrontSide, DoubleSide, BackSide];
  const PARTS = ["pieces", "strokes", "hulls"];
  const drawn = make(
    [
      ...SIDES.map((side) => {
        const material = strokeMaterial(side);
        material.colorWrite = false;
        return material;
      }),
      ...SIDES.map((side) => {
        const material = strokeMaterial(side);
        material.depthFunc = LessEqualDepth;
        return material;
      }),
    ],
    SUGGESTION_ORDER
  );
  // The heads alone (the strokes' part of that mesh's geometry, which this
  // one draws too), into the stencil alone, after the badges' masks and
  // their depth: where a head is nearer the eye than a badge, the badge's
  // mark goes, and the head is then drawn there
  const unmarks = make(
    PARTS.flatMap(() => PARTS).map((part) => {
      const material = stencil(strokeMaterial(DoubleSide), "unmark");
      material.colorWrite = false;
      material.depthWrite = false;
      material.visible = part === "strokes";
      return material;
    }),
    SUGGESTION_ORDER - 0.005
  );
  const badges = make(badgeMaterial(atlas), SUGGESTION_ORDER + 0.015);
  const clears = make(badgeMaterial(atlas, "clear"), SUGGESTION_ORDER + 0.018);
  const EMPTY = {
    strokes: [
      "fill",
      "border",
      "edges",
      "rim",
      "alpha",
      "along",
      "across",
      "pull",
      "head",
      "foot",
      "clip",
    ],
    badges: [
      "corner",
      "size",
      "cell",
      "bare",
      "fill",
      "border",
      "ink",
      "alpha",
    ],
  };
  // The vertices a build writes, by attribute (`names` and position), kept
  // from one build to the next: `count` written, room for `room`
  const writer = (names) => ({
    count: 0,
    room: 0,
    names: ["position", ...names],
  });
  // Room for `n` vertices at least, what is written kept
  const roomUp = (data, n) => {
    const room = Math.max(64, data.room * 2, n);
    data.names.forEach((name) => {
      const size = SIZES[name] || 3;
      const array = new Float32Array(room * size);
      if (data[name]) {
        array.set(data[name].subarray(0, data.count * size));
      }
      data[name] = array;
    });
    data.room = room;
  };
  // What is written of one attribute, for writeInto
  const written = (data, name) => ({
    array: data[name] || [],
    length: data.count * (SIZES[name] || 3),
  });
  // How many BufferGeometries this has made, the first, empty ones too
  let geometriesMade = 0;
  // A geometry of `names` (and position) for `vertices` vertices, its
  // index for `indices` if any, nothing in it drawn yet
  const geometryFor = (names, vertices, indices = 0) => {
    geometriesMade++;
    const geometry = new BufferGeometry();
    ["position", ...names].forEach((name) => {
      const n = SIZES[name] || 3;
      geometry.setAttribute(
        name,
        new Float32BufferAttribute(new Float32Array(vertices * n), n)
      );
    });
    if (indices) {
      geometry.setIndex(new Uint32BufferAttribute(new Uint32Array(indices), 1));
    }
    geometry.setDrawRange(0, 0);
    return geometry;
  };
  // Room for at least `n`, in steps that each double it
  const roomFor = (n) => Math.max(ROOM, 2 ** Math.ceil(Math.log2(n || 1)));
  // Writes `sources` (lists of numbers, one after another) into
  // `attribute`, and has only what changed sent to the GPU
  const writeInto = (attribute, sources, fresh) => {
    const target = attribute.array;
    let first = -1;
    let last = -1;
    let at = 0;
    sources.forEach(({ array, length }) => {
      for (let i = 0; i < length; i++, at++) {
        const value = array[i];
        if (target[at] !== value) {
          target[at] = value;
          if (first < 0) first = at;
          last = at;
        }
      }
    });
    if (first >= 0 && !fresh) {
      attribute.addUpdateRange(first, last - first + 1);
      attribute.needsUpdate = true;
    }
  };

  // Those the builds write, and the badges' index
  const stroke = writer(EMPTY.strokes);
  const solid = writer(EMPTY.strokes);
  const outline = writer(EMPTY.strokes);
  const badge = writer(EMPTY.badges);
  const badgeIndex = [];
  // (nothing to draw at first, but there to be compiled)
  const blankOf = (names) => geometryFor(names, 3);
  const setGeometry = (mesh, geometry) => {
    mesh.geometry.dispose();
    mesh.geometry = geometry;
  };
  setGeometry(drawn, blankOf(EMPTY.strokes));
  unmarks.geometry.dispose();
  unmarks.geometry = drawn.geometry;
  setGeometry(badges, blankOf(EMPTY.badges));
  // (the mask draws the badges' own geometry)
  masks.geometry.dispose();
  masks.geometry = badges.geometry;
  clears.geometry.dispose();
  clears.geometry = badges.geometry;
  [masks, unmarks, drawn, badges, clears].forEach(
    (mesh) => (mesh.visible = false)
  );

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
  let colors = { 1: PLACEHOLDER, 2: PLACEHOLDER };
  let rim = 0.0065;
  // Each key's fade: { opacity, to, at (when it was last moved on) }
  const fades = new Map();
  // Where each key's alphas are in each mesh: { mesh: [first, count] }
  let ranges = new Map();
  let lastNow = 0;
  // What set was last given, as JSON (shapes and look)
  let lastSignature = null;

  const target = (shape) =>
    shape.gone ? 0 : shape.strength * (shape.dimmed ? DIMMED : 1);

  // The meshes' geometry, from the shapes given and those leaving
  const build = () => {
    [stroke, solid, outline, badge].forEach((data) => (data.count = 0));
    badgeIndex.length = 0;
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
      if (data.count >= data.room) {
        roomUp(data, data.count + 1);
      }
      const i = data.count++;
      const i3 = i * 3;
      data.position[i3] = p.x;
      data.position[i3 + 1] = p.y;
      data.position[i3 + 2] = p.z;
      data.fill[i3] = fill.r;
      data.fill[i3 + 1] = fill.g;
      data.fill[i3 + 2] = fill.b;
      data.border[i3] = border.r;
      data.border[i3 + 1] = border.g;
      data.border[i3 + 2] = border.b;
      data.edges[i3] = edges[0];
      data.edges[i3 + 1] = edges[1];
      data.edges[i3 + 2] = edges[2];
      data.rim[i] = rim;
      data.alpha[i] = alpha;
      data.along[i3] = along.x;
      data.along[i3 + 1] = along.y;
      data.along[i3 + 2] = along.z;
      data.across[i] = across;
      data.pull[i] = pull;
      data.head[i] = head;
      data.foot[i3] = foot.x;
      data.foot[i3 + 1] = foot.y;
      data.foot[i3 + 2] = foot.z;
      data.clip[i] = clip;
    };
    const span = (key, name, data, from) => {
      const range = ranges.get(key) || {};
      range[name] = [from, data.count - from];
      ranges.set(key, range);
    };
    const all = [...shapes.arrows, ...shapes.pieces, ...leaving];

    const arrowsDrawn = all.filter((shape) => shape.arcs);
    arrowsDrawn.forEach((arrow, rank) => {
      const player = colors[arrow.color] || PLACEHOLDER;
      const fill = colorOf(player.flat);
      const border = colorOf(player.border);
      const alpha = fades.get(arrow.key).opacity;
      const from = stroke.count;
      // The first is the nearest the eye, where two cross
      const pull = (arrowsDrawn.length - rank) * RANK_PULL;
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
            pull,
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
            // (its ends `beyond` where the arc's are)
            const out = i === 0 ? -beyond : i === TUBE_STEPS ? beyond : 0;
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
            point = leaves && n === 0 ? cut : free;
            point(first.centre);
            point(first.ring[j + 1]);
            point(first.ring[j]);
            point = border && n === final ? stop : free;
            point(last.centre);
            point(last.ring[j]);
            point(last.ring[j + 1]);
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
        const at = badge.count;
        [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ].forEach(([cx, cy]) => {
          if (badge.count >= badge.room) {
            roomUp(badge, badge.count + 1);
          }
          const i = badge.count++;
          badge.position.set([x, y, z], i * 3);
          badge.corner.set([cx, cy], i * 2);
          badge.size[i] = BADGE_SIZE / 2;
          badge.cell[i] = cell;
          // The last drop's count lies bare in the head
          badge.bare[i] = inHead ? 1 : 0;
          badge.fill.set([disc.r, disc.g, disc.b], i * 3);
          badge.border.set([edge.r, edge.g, edge.b], i * 3);
          badge.ink.set([ink.r, ink.g, ink.b], i * 3);
          badge.alpha[i] = alpha;
        });
        badgeIndex.push(at, at + 1, at + 2, at, at + 2, at + 3);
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
            alpha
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
          vertex(outline, point, border, border, [0, 0, 0], alpha);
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
            vertex(outline, point, primary, primary, [0, 0, 0], alpha);
          }
        }
        span(piece.key, "hulls", outline, first);
        count.pieces += piece.gone ? 0 : 1;
      });

    // The three parts in one geometry, one after another, and each
    // suggestion's stretches of them as groups: its depth, then its colour.
    // Written into the geometry there is, where it has room, only what
    // changed sent on (an engine's next update moves its arrows' and
    // pieces' sizes, not what they are); a larger one made where it has not.
    const parts = { pieces: solid, strokes: stroke, hulls: outline };
    offsets = {};
    let before = 0;
    PARTS.forEach((part) => {
      offsets[part] = before;
      before += parts[part].count;
    });
    let geometry = drawn.geometry;
    let fresh = false;
    if (before > geometry.getAttribute("position").count) {
      geometry = geometryFor(EMPTY.strokes, roomFor(before));
      setGeometry(drawn, geometry);
      unmarks.geometry = geometry;
      fresh = true;
    }
    ["position", ...EMPTY.strokes].forEach((name) =>
      writeInto(
        geometry.getAttribute(name),
        PARTS.map((part) => written(parts[part], name)),
        fresh
      )
    );
    geometry.setDrawRange(0, before);
    geometry.clearGroups();
    all.forEach((shape) => {
      const range = ranges.get(shape.key) || {};
      [0, PARTS.length].forEach((pass) =>
        PARTS.forEach((part, i) => {
          if (range[part] && range[part][1]) {
            geometry.addGroup(
              offsets[part] + range[part][0],
              range[part][1],
              pass + i
            );
          }
        })
      );
    });
    let badgeGeometry = badges.geometry;
    let freshBadges = false;
    if (
      badge.count > badgeGeometry.getAttribute("position").count ||
      !badgeGeometry.index ||
      badgeIndex.length > badgeGeometry.index.count
    ) {
      badgeGeometry = geometryFor(
        EMPTY.badges,
        roomFor(badge.count),
        roomFor(badgeIndex.length)
      );
      setGeometry(badges, badgeGeometry);
      masks.geometry = badgeGeometry;
      clears.geometry = badgeGeometry;
      freshBadges = true;
    }
    ["position", ...EMPTY.badges].forEach((name) =>
      writeInto(
        badgeGeometry.getAttribute(name),
        [written(badge, name)],
        freshBadges
      )
    );
    writeInto(
      badgeGeometry.index,
      [{ array: badgeIndex, length: badgeIndex.length }],
      freshBadges
    );
    badgeGeometry.setDrawRange(0, badgeIndex.length);
    // With nothing to draw, not drawn at all (no draw call), though still
    // compiled with the scene
    drawn.visible = before > 0;
    badges.visible = masks.visible = clears.visible = badge.count > 0;
    unmarks.visible = drawn.visible && badges.visible;
    shownCount = count;
  };
  let shownCount = { arrows: 0, pieces: 0, badges: 0 };
  // Where each part begins in the one geometry
  let offsets = {};

  // Writes each key's opacity into its vertices
  const writeAlphas = () => {
    const meshes = { pieces: drawn, strokes: drawn, hulls: drawn, badges };
    ranges.forEach((range, key) => {
      const fade = fades.get(key);
      if (!fade) {
        return;
      }
      const opacity = Math.fround(fade.opacity);
      Object.keys(range).forEach((name) => {
        const [first, count] = range[name];
        const from = first + (offsets[name] || 0);
        const attribute = meshes[name].geometry.getAttribute("alpha");
        // (only those that changed sent on)
        if (count && attribute.array[from] !== opacity) {
          attribute.array.fill(opacity, from, from + count);
          attribute.addUpdateRange(from, count);
          attribute.needsUpdate = true;
        }
      });
    });
  };

  const keysOf = (list) => [...list.arrows, ...list.pieces];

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
      // The same as shown, with the same look: nothing to do (a running
      // engine gives the same ones again as it searches on). Not where a
      // change that is not animated would end fades under way.
      const signature = JSON.stringify([
        (next && next.arrows) || [],
        (next && next.pieces) || [],
        theme || colors,
        width === undefined ? rim : width,
        font === undefined ? atlasFont : font,
      ]);
      const still = () =>
        [...fades.values()].every((fade) => fade.opacity === fade.to);
      if (
        signature === lastSignature &&
        (animate || (!leaving.length && still()))
      ) {
        return !still();
      }
      lastSignature = signature;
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
      // Those shown that are not given go, as they were last shown
      const before = [...keysOf(shapes), ...leaving];
      leaving = [];
      before.forEach((shape) => {
        if (
          !staying.has(shape.key) &&
          !leaving.some((l) => l.key === shape.key)
        ) {
          leaving.push({ ...shape, gone: true });
        }
      });
      shapes = given;
      lastNow = now;
      let fading = false;
      [...keysOf(shapes), ...leaving].forEach((shape) => {
        const to = target(shape);
        const fade = fades.get(shape.key) || { opacity: 0 };
        if (!animate) {
          fade.opacity = to;
        }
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
    // Each one drawn: its key, its opacity now and where that is going
    state: () =>
      [...keysOf(shapes), ...leaving].map((shape) => {
        const fade = fades.get(shape.key);
        return { key: shape.key, opacity: fade.opacity, target: fade.to };
      }),
    now: () => lastNow,
    group,

    dispose() {
      parent.remove(group);
      drawn.geometry.dispose();
      drawn.material.forEach((material) => material.dispose());
      unmarks.material.forEach((material) => material.dispose());
      badges.geometry.dispose();
      badges.material.dispose();
      masks.material.dispose();
      clears.material.dispose();
      atlas.dispose();
      base.flat.dispose();
      base.cap.dispose();
      hull.flat.dispose();
      hull.cap.dispose();
    },
  };
}
