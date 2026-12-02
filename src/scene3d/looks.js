// What each part of the scene looks like: its theme colour (theme.js
// sceneTheme's) and its material (the store's ui/materials, utils/
// materials.js resolveMaterials's), as each piece and surface material is
// set from them. A part is glass exactly when its colour is see-through
// (slotLook), whatever its material.
import { compositeColors } from "../themes";
import { drawnBorder, drawnLaying, slotLook } from "../utils/materials";
import { GLASS_FROST_COVER, GLASS_FROST_WHITE } from "./textures";
import {
  setPieceBorder,
  setPieceColors,
  setPieceMaterials,
  setSurfaceMaterials,
} from "./materials";

// Frost as a see-through drawing shows it, with uniforms only: the colour
// towards white by GLASS_FROST_WHITE · frost · (1 − alpha), the alpha
// towards 1 by GLASS_FROST_COVER · frost · (1 − alpha) (in textures.js,
// which the shaders that draw it in place of this read too)
export { GLASS_FROST_COVER, GLASS_FROST_WHITE };

// An alpha to 4 places, as theme.js has them
const round = (alpha) => Math.round(alpha * 10000) / 10000;

export function lowFrost(color, alpha, frost) {
  const k = (1 - alpha) * (frost || 0);
  if (!(k > 0)) {
    return { color, alpha };
  }
  return {
    color: compositeColors(color, "#ffffff", GLASS_FROST_WHITE * k),
    alpha: round(alpha + GLASS_FROST_COVER * k),
  };
}

const KINDS = ["flat", "wall", "cap"];
const OPAQUE = {
  flat: 1,
  wall: 1,
  special: 1,
  flatRim: 1,
  wallRim: 1,
  specialRim: 1,
};

// One kind of a player's pieces: its colours as setPieceColors takes them,
// and each part's Look, whether it is glass and its frost, and how its rim
// is drawn (`border`, drawnBorder's). `fill` is the
// part the border is laid over; a see-through border shows it, and so takes
// its Look (at the rim's own alpha).
const kindLook = (
  { faceColor, faceAlpha, face },
  edgeOf,
  rimOf,
  rimWidth,
  border
) => {
  const [edgeColor, edgeAlpha, edge] = edgeOf;
  const [rimColor, rimAlpha, borderSlot, borderAlpha, fill] = rimOf;
  const rim =
    borderAlpha < 1
      ? { ...fill, alpha: rimAlpha, frost: rimAlpha < 1 ? fill.frost : 0 }
      : slotLook(borderSlot, rimAlpha);
  const glass = (look) => look.texture === "glass";
  return {
    color: faceColor,
    rim: rimColor,
    rimWidth,
    border,
    edge: edgeColor,
    alpha: { face: faceAlpha, edge: edgeAlpha, rim: rimAlpha },
    materials: { face, edge, border: rim },
    glass: { face: glass(face), edge: glass(edge), rim: glass(rim) },
    frost: { face: face.frost, edge: edge.frost, rim: rim.frost },
  };
};

// Each player's flat, wall and cap: setPieceColors' argument as today's
// colours give it ({ color, rim, rimWidth, edge, alpha: { face, edge, rim }
// }), `border` (how its rim is drawn: its flat's material's border for a
// flat and a wall, its own for a capstone, as drawnBorder has it),
// `materials: { face, edge, border }` (Looks from slotLook), `glass` and
// `frost`, each { face, edge, rim }. A flat's and a wall's faces are the
// flat slot at the flat colour's alpha, their edges flatEdge at the Wall
// colour's, their rim flatBorder over the flat's fill (a flat's) or the
// wall's (a wall's); a capstone's faces and edges the cap slot at the
// Capstone colour's alpha, its rim capBorder (the Capstone Border) over the
// Capstone fill.
export function pieceLooks(theme, resolved) {
  const out = {};
  [1, 2].forEach((player) => {
    const colors = theme.pieces[player];
    const alpha = { ...OPAQUE, ...(colors.alpha || {}) };
    const alphaOf = (list) =>
      list && list[player] !== undefined ? list[player] : 1;
    const borderAlpha = alphaOf(theme.borderAlpha);
    const capBorderAlpha = alphaOf(theme.capBorderAlpha || theme.borderAlpha);
    const slots = resolved.pieces[player];
    const flatFace = {
      faceColor: colors.flat,
      faceAlpha: alpha.flat,
      face: slotLook(slots.flat, alpha.flat),
    };
    const flatEdge = [
      colors.wall,
      alpha.wall,
      slotLook(slots.flatEdge, alpha.wall),
    ];
    const cap = slotLook(slots.cap, alpha.special);
    const flatBorder = drawnBorder(slots.flat.border, "flat");
    const capBorder = drawnBorder(slots.cap.border, "cap");
    out[player] = {
      flat: kindLook(
        flatFace,
        flatEdge,
        [
          colors.flatRim,
          alpha.flatRim,
          slots.flatBorder,
          borderAlpha,
          flatFace.face,
        ],
        theme.rimWidth,
        flatBorder
      ),
      wall: kindLook(
        flatFace,
        flatEdge,
        [
          colors.wallRim,
          alpha.wallRim,
          slots.flatBorder,
          borderAlpha,
          flatEdge[2],
        ],
        theme.rimWidth,
        flatBorder
      ),
      cap: kindLook(
        { faceColor: colors.special, faceAlpha: alpha.special, face: cap },
        [colors.special, alpha.special, cap],
        [
          colors.specialRim,
          alpha.specialRim,
          slots.capBorder,
          capBorderAlpha,
          cap,
        ],
        theme.rimWidth,
        capBorder
      ),
    };
  });
  return out;
}

const SURFACE_OPAQUE = { board1: 1, board2: 1, panel: 1, frame: 1 };

// Which slot a square's layer takes, `layer` "shape" or "ground". Its shape
// (with no board style, the whole square, drawn as its ground) takes its
// square's: board2 on a checkered theme's dark squares, board1 elsewhere. On
// a styled board its ground, the colour between the shapes, takes the slot
// that colour comes from (theme.js sceneTheme's grounds): board2 under a
// light square, board1 under a checkered theme's dark one. A ring square is
// its square: its ring is a tint, colour alone. `square` is layout.squares's.
export function squareSlot(square, theme, layer = "shape") {
  const dark = Boolean(theme.checker && square.dark);
  if (layer === "ground" && theme.squareShape) {
    return dark ? "board1" : "board2";
  }
  return dark ? "board2" : "board1";
}

// How a square's layer lays its pattern: its slot's (squareSlot's)
// material's Layout, Angle, Rings and Ring Angle (utils/materials.js
// LAYING_FIELDS), so that a One Piece ground runs on unbroken under the
// shapes; null (layout.squarePattern's default) where it has none.
export function squareLaying(square, theme, looks, layer = "shape") {
  const look = looks[squareSlot(square, theme, layer)];
  if (!look || !look.layout) {
    return null;
  }
  const { layout, angle, rings, ringAngle } = look;
  return { layout, angle, rings, ringAngle };
}

// Each surface's Look: board1, board2, panel and frame at their own colour's
// alpha (surfaceAlpha); and the scene theme's surface colours, glass ones
// with lowFrost's colour (a glass surface is drawn opaque, as today's
// composite, at its slot's own roughness: setSurfaceMaterials)
export function surfaceLooks(theme, resolved) {
  const alpha = { ...SURFACE_OPAQUE, ...(theme.surfaceAlpha || {}) };
  // (each laid as it is drawn: a part of texture Painted keeps its way of
  // laying a pattern, unread, for a texture chosen again)
  const look = (slot) => ({
    ...slotLook(resolved[slot], alpha[slot]),
    ...drawnLaying(resolved[slot], slot === "frame"),
  });
  const looks = {
    board1: look("board1"),
    board2: look("board2"),
    panel: look("panel"),
    frame: look("frame"),
  };
  const frosted = (color, slot) =>
    looks[slot].texture === "glass"
      ? lowFrost(color, alpha[slot], looks[slot].frost).color
      : color;
  // Each layer's colours, the light square's and the dark square's, each
  // frosted by its own slot (squareSlot's)
  const layerColors = (list, layer) =>
    list.map((c, k) => frosted(c, squareSlot({ dark: k === 1 }, theme, layer)));
  const rings = theme.rings || null;
  const ringColors = (name, layer) => {
    const out = {};
    Object.entries((rings && rings[name]) || {}).forEach(
      ([ring, list]) => (out[ring] = layerColors(list, layer))
    );
    return out;
  };
  return {
    looks,
    colors: {
      frame: frosted(theme.frame, "frame"),
      panel: frosted(theme.panel, "panel"),
      squares: layerColors(theme.squares, "shape"),
      grounds: layerColors(theme.grounds, "ground"),
      rings: rings && {
        ...rings,
        squares: ringColors("squares", "shape"),
        grounds: ringColors("grounds", "ground"),
      },
    },
  };
}

// What decides whether a material is see-through and how much of it: once
// any changes, the shadow maps are drawn again
const drawnKey = (alpha, glass) => JSON.stringify([alpha, glass]);

// Sets every piece and surface material from the theme and the materials:
// their colours (a glass piece's at Low through lowFrost) and their slots'
// uniforms. `pieces` are the solid pieces' materials, keyed player and kind
// ("1flat"), `surfaces` the surfaces' by slot: { board, panel, frame }, each
// a list. With `lowGlass` (the Low tier's: QUALITY's glass "today"), a glass
// piece is drawn as today's see-through piece, its frost by lowFrost;
// without, its slots are glass, which glass.js's materials draw, frost and
// all. Returns { glassChanged: whether any alpha drawn or any mesh's glass
// changed since this was last called with it, pieces: pieceLooks' as
// applied (after lowFrost, at Low), surfaces: surfaceLooks' }.
export function applyLooks(
  { pieces, surfaces },
  theme,
  resolved,
  { lowGlass = true } = {}
) {
  let glassChanged = false;
  const looked = pieceLooks(theme, resolved);
  [1, 2].forEach((player) =>
    KINDS.forEach((kind) => {
      const look = looked[player][kind];
      // (at Medium and High the glass's shader draws its frost)
      const frosted = (color, alpha, frost) =>
        lowGlass ? lowFrost(color, alpha, frost) : { color, alpha };
      const face = frosted(look.color, look.alpha.face, look.frost.face);
      const edge = frosted(look.edge, look.alpha.edge, look.frost.edge);
      const rim = frosted(look.rim, look.alpha.rim, look.frost.rim);
      Object.assign(look, {
        color: face.color,
        edge: edge.color,
        rim: rim.color,
        alpha: { face: face.alpha, edge: edge.alpha, rim: rim.alpha },
      });
      const material = pieces[player + kind];
      if (!material) {
        return;
      }
      setPieceColors(material, look);
      setPieceMaterials(material, look.materials, { lowGlass });
      setPieceBorder(material, look.border);
      const key = drawnKey(look.alpha, look.glass);
      if (material.userData.drawn !== key) {
        glassChanged = glassChanged || material.userData.drawn !== undefined;
        material.userData.drawn = key;
      }
    })
  );
  const surfaced = surfaceLooks(theme, resolved);
  const { looks, colors } = surfaced;
  const color = { frame: colors.frame, panel: colors.panel };
  Object.entries(surfaces || {}).forEach(([slot, list]) =>
    list.forEach((material) => {
      if (color[slot]) {
        material.color.set(color[slot]);
      }
      setSurfaceMaterials(
        material,
        slot === "board" ? [looks.board1, looks.board2] : [looks[slot]]
      );
      // A glass surface is drawn opaque: only an alpha it is drawn at counts
      const key = drawnKey(material.transparent ? material.opacity : 1, null);
      if (material.userData.drawn !== key) {
        glassChanged = glassChanged || material.userData.drawn !== undefined;
        material.userData.drawn = key;
      }
    })
  );
  return { glassChanged, pieces: looked, surfaces: surfaced };
}
