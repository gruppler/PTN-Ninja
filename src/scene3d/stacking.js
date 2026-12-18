// Stacking: the played pieces sit a little askew on each other, as if set
// down by hand. Plain functions: no GPU and no three.js in here.

// A piece's (or a square's) seed, from its id: the 32-bit FNV-1a hash of the
// id as a string, over 2^32, so in [0, 1). The same id always has the same
// seed, so that a texture stays with its piece wherever it goes.
export const pieceSeed = (id) => {
  const text = String(id);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash / 4294967296;
};

// How far a played piece may sit off its square's centre, in squares (the
// radius of a disc), and turn from its yaw, in radians either way (4°), at
// stacking 1. With these, a flat (the widest footprint turned) reaches at
// most 0.2969 from its square's centre along each axis, its box's half
// width, 0.25 (cos + sin) of 4°, and the offset: so pieces of neighbouring
// squares keep 0.40 apart, whatever stands or lies there.
export const JITTER_OFFSET = 0.03;
export const JITTER_YAW = 0.07;

// A number in [0, 1) for the piece `id` and the salt `salt`: its seed
// (pieceSeed's) mixed with the salt by murmur3's finalizer, so that each
// salt's number is unrelated to the others'
const seeded = (id, salt) => {
  let h = (Math.floor(pieceSeed(id) * 4294967296) ^ salt) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
};
const SALT_R = 0x9e3779b9;
const SALT_ANGLE = 0x7f4a7c15;
const SALT_YAW = 0x2545f491;

// A played piece's offset and turn at `stacking` (0 to 1): (dx, dz) =
// stacking × JITTER_OFFSET × (r cos θ, r sin θ), yaw = stacking ×
// JITTER_YAW × (2u − 1), with r = √hash (so spread evenly over the disc),
// θ and u from the piece's seed, each with its own salt. The same for an
// id wherever it is: a piece keeps its place on its stack as it goes.
export function jitter(id, stacking) {
  if (!stacking) {
    return { dx: 0, dz: 0, yaw: 0 };
  }
  const r = Math.sqrt(seeded(id, SALT_R)) * stacking * JITTER_OFFSET;
  const angle = 2 * Math.PI * seeded(id, SALT_ANGLE);
  return {
    dx: r * Math.cos(angle),
    dz: r * Math.sin(angle),
    yaw: stacking * JITTER_YAW * (2 * seeded(id, SALT_YAW) - 1),
  };
}

// Which stack a placement (layout.pieceTransforms') belongs to: its square,
// with "/mini" for a mini piece's pile beside the stack, for a played
// piece; for an unplayed one, where it waits, its x and z to 3 places (the
// pieces of one reserve pile share them, sitting squarely)
export function stackKey(placement) {
  if (placement.square) {
    return placement.mini ? placement.square + "/mini" : placement.square;
  }
  return `${placement.x.toFixed(3)},${placement.z.toFixed(3)}`;
}

// Where a placement would be with no offset of its own (pieceTransforms'
// `askew`): the middle of its stack, for a piece at rest
export function unjittered({ x, z, askew }) {
  return askew ? { x: x - askew.dx, z: z - askew.dz } : { x, z };
}
