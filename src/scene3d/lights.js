// three.js: the lamps over the board. They are fixed to the board, which never
// moves, so a tilt (which only moves the camera) never changes a shadow.
//
// Only the lamps and the hemisphere light light a surface: the room
// environment (scene.js) only reflects. Its light comes from fixed places
// round the room, brightest from the left and the front, while the lamps
// hang over the board: lighting by it, a stack's face turned to its own
// shadow could be its brightest. What it gave a face looking up, the
// hemisphere gives instead, from above, evenly round every piece. Each lit
// material of the scene takes litShader in its onBeforeCompile: that, and
// soft lamps (softLamps).
import {
  Group,
  HemisphereLight,
  Mesh,
  MeshPhysicalMaterial,
  OrthographicCamera,
  PlaneGeometry,
  FloatType,
  Scene,
  ShaderChunk,
  SpotLight,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
} from "three";
import { isEqual } from "lodash";
import {
  FALLOFF,
  FALLOFF_RADIUS,
  FALLOFF_POWER,
  FALLOFF_FLOOR,
  FALLOFF_TABLE,
} from "../utils/lighting";

const MAPS_INCLUDE = "#include <lights_fragment_maps>";
const ROOM_DIFFUSE = "iblIrradiance += getIBLIrradiance( geometryNormal );";

// A lit material's shader (onBeforeCompile's) without the room
// environment's diffuse light: its reflections stay. Throws if three.js no
// longer has the code this takes out, which would bring that light back.
export function withoutRoomLight(shader) {
  const chunk = ShaderChunk.lights_fragment_maps;
  if (!shader.fragmentShader.includes(MAPS_INCLUDE)) {
    throw new Error(
      `scene3d: the lit material's shader has no ${MAPS_INCLUDE} to take the room's diffuse light out of`
    );
  }
  if (!chunk.includes(ROOM_DIFFUSE)) {
    throw new Error(
      `scene3d: three.js's lights_fragment_maps no longer has "${ROOM_DIFFUSE}"`
    );
  }
  shader.fragmentShader = shader.fragmentShader.replace(
    MAPS_INCLUDE,
    chunk.replace(ROOM_DIFFUSE, "")
  );
}

// To three.js a lamp is a point, whose highlight is a hot spot: on a dark
// top in the middle of the board, under the key lamp, it lifted the colour
// about 7 levels, and on a glossy top it is a pin-prick. The lamps give every
// specular lobe they light a size (α = roughness², H the lamps' height
// (lampScale), d the distance to the lamp):
// - the base layer: α' = min(1, LAMP_SPREAD × H / d + LAMP_GAIN × α);
// - the clearcoat: α' = min(1, α + LAMP_SPREAD × H / d).
// No energy normalisation; the environment's reflections are untouched.
// LAMP_SPREAD alone makes the lamp a disc instead of a point, so that a
// glossy top shows a lamp-sized highlight, not a dot; LAMP_GAIN widens a
// rougher lobe in proportion, so that the default roughness's highlight no
// longer lifts a dark top from above, while roughness 0, 0.25 and 1 still
// read apart. Measured on the GPU at full quality, classic, 1600 x 1200 (see
// board-3d's "from straight above, an opaque flat's top is its colour" and
// board-3d-materials' "roughness changes a piece" and "a glossy top shows the
// lamp as a disc, not a dot"):
// - from above, the lamps' lift on black's flat and capstone on d3 of a 6x6,
//   in linear light, at most 0.0044 and 0.0035 (bound 0.006; at LAMP_GAIN
//   1.6 and 1.8, or LAMP_SPREAD 0.04, the capstone read 0.0053, a level
//   from it);
// - at TILT, the brightest row of white's flat on d1 at roughness 0, 0.25
//   and 1: 238.5, 215.3 and 210.6 levels (23.2 and 27.9 apart; as points,
//   238.0, 239.4 and 210.6);
// - at roughness 0 its brightest pixel 240.5, and 237.5 on c3 of a 5x5
//   from above (as points, 255 at TILT; at LAMP_SPREAD 0.04 too, and 228.6
//   at 0.08, a wash with no lamp in it), and no pixel a level above the
//   median of the 5x5 round it.
export const LAMP_SPREAD = 0.06;
export const LAMP_GAIN = 2;
// The tuning panel's Lamp softness (scene.js TUNING_DEFAULTS.lampSoftness):
// it scales LAMP_SPREAD, and takes LAMP_GAIN to 1 as it goes to 0, where the
// lamps are three.js's points
export const LAMP_SOFTNESS = 1;

// The lamps' cone: its half-angle, which also sets the field of each lamp's
// shadow camera, and how far inside its edge the squares must lie, so that
// every square is in each lamp's full light (see updateLights)
const LAMP_ANGLE = 0.62;
const LAMP_EDGE = 0.02;
// Its tangent, as the shadow test's reach has always had it (to six places)
const LAMP_TAN = Number(Math.tan(LAMP_ANGLE).toFixed(6));

// The pool of light (the Spot lighting, lighting.js): everything a lit
// material shows, its own light (emissive) too, is dimmed by its distance r
// from the middle of the squares in the board's plane, whatever its height,
// so that a piece is as bright as the square it stands on:
//   1 − FALLOFF × (1 − (floor + (1 − floor) × exp(−(r / R)^power)))
// R is FALLOFF_RADIUS of half the board's width (so the pool is as wide on
// a board of any size), `power` FALLOFF_POWER and `floor` FALLOFF_FLOOR,
// what is left far out. Fitted to Craig's Playtak board renders
// (task-30-vignette-reference.jpg) against the Aaron theme from above:
// their squares' brightness over the scene's, by r, on boards of 3 to 8. At
// FALLOFF 0 (the default) the factor is 1 exactly, and nothing changes.
// Uniforms: the same programs at any value. A piece in flight or a board in
// its turn passes through the pool as it moves; nothing else moves it.
// (the values are utils/lighting.js's, which the page reads without three.js)
// The table takes FALLOFF_TABLE of the pool (all of it: it goes on dimming
// outward from the board). Everything outside the squares (the frame, the
// panel and the unplayed pieces on it, the table) may be dimmed further for
// the theme (a look's tableDim, utils/lighting.js surroundings's `dim`), so
// that what the page lays over it can be read: by plan position, like the
// pool, from the squares' edge outward over SURROUND_BAND of a square, so
// that the squares and the pieces on them are as the pool alone leaves
// them, and a piece on its way to or from the panel passes through it.
// The squares' edge is the square part of the board's as it lies now: it
// turns with it (setPoolTurn), so that a turning board's corners, and the
// pieces riding on them, keep their light over the frame.
export { FALLOFF, FALLOFF_RADIUS, FALLOFF_POWER, FALLOFF_FLOOR, FALLOFF_TABLE };

// The uniforms softLamps gives every lit material: the lamps' spread and
// gain at the softness in use (setLightLook), and H (lampScale) of the layout
// the lamps hang over (updateLights). One set for the page, which has one
// scene at a time: a second scene on the page (an export of another size,
// say) would share them, and the H of whichever updateLights ran last.
const LAMP_UNIFORMS = {
  uLampSpread: { value: LAMP_SPREAD * LAMP_SOFTNESS },
  uLampGain: { value: LAMP_GAIN },
  uLampHeight: { value: 1 },
  // The tangent of the key lamp's cone's half-angle (pcfShadows's
  // shadowReach): LAMP_TAN where it hangs in its rig's place, less as it
  // is taken farther off (keyPlace)
  uKeyTan: { value: LAMP_TAN },
  // The pool of light (FALLOFF): how much of it there is, 1 over its
  // radius in squares, its power and its floor
  uLampFall: { value: new Vector4(0, 1, FALLOFF_POWER, FALLOFF_FLOOR) },
  // (and how much of it the table takes, FALLOFF_TABLE, how much further
  // all that lies outside the squares is dimmed, a look's tableDim, and
  // half the squares' width, where that begins)
  uTableFall: { value: new Vector3(FALLOFF_TABLE, 1, 1) },
  // The square part of the board's turn about y now, as [cos, sin]: where
  // the surroundings' further dimming begins turns with it
  uBodyTurn: { value: new Vector2(1, 0) },
};
let softness = LAMP_SOFTNESS;
const setLampSoftness = (value) => {
  softness = value;
  LAMP_UNIFORMS.uLampSpread.value = LAMP_SPREAD * value;
  LAMP_UNIFORMS.uLampGain.value =
    1 + (LAMP_GAIN - 1) * Math.min(1, Math.max(0, value));
};

const PARS_INCLUDE = "#include <lights_pars_begin>";
const PHYSICAL_INCLUDE = "#include <lights_physical_pars_fragment>";
const BEGIN_INCLUDE = "#include <lights_fragment_begin>";
// In lights_fragment_begin's spot-light loop: where each lamp's light is
// worked out, and the lamp is known
const SPOT_INFO =
  "getSpotLightInfo( spotLight, geometryPosition, directLight );";
const SPOT_INFO_HEAD =
  "void getSpotLightInfo( const in SpotLight spotLight, const in vec3 geometryPosition, out IncidentLight light )";
const DIRECT = "void RE_Direct_Physical(";
// RE_Direct_Physical's two specular lobes: the base layer's and the
// clearcoat's
const LOBES = [
  ["BRDF_GGX( directLight.direction,", "BRDF_GGX_Lamp( directLight.direction,"],
  [
    "BRDF_GGX_Clearcoat( directLight.direction,",
    "BRDF_GGX_ClearcoatLamp( directLight.direction,",
  ],
];

// After lights_pars_begin: each spot lamp of the loop, as its light is
// worked out, sets how much it widens the lobes it lights (lampSpread). The
// scene's only direct lights are its spot lamps: point lights, earlier in the
// loop, would take 0, and a directional light, after it, the last spot
// lamp's spread.
const SOFT_SPOT = /* glsl */ `
  uniform float uLampSpread;
  uniform float uLampGain;
  uniform float uLampHeight;
  float lampSpread = 0.0;
  #if NUM_SPOT_LIGHTS > 0
    void softSpotLightInfo( const in SpotLight spotLight, const in vec3 geometryPosition, out IncidentLight light ) {
      getSpotLightInfo( spotLight, geometryPosition, light );
      lampSpread = uLampSpread * uLampHeight
        / max( length( spotLight.position - geometryPosition ), 1e-4 );
    }
    #define getSpotLightInfo softSpotLightInfo
  #endif
`;

// Before RE_Direct_Physical: its lobes, widened by lampSpread
const SOFT_LOBES = /* glsl */ `
  vec3 BRDF_GGX_Lamp( const in vec3 lightDir, const in vec3 viewDir, const in vec3 normal, const in PhysicalMaterial material ) {
    PhysicalMaterial lamp = material;
    lamp.roughness = sqrt( min( 1.0, lampSpread + uLampGain * pow2( max( material.roughness, 0.045 ) ) ) );
    return BRDF_GGX( lightDir, viewDir, normal, lamp );
  }
  #ifdef USE_CLEARCOAT
    vec3 BRDF_GGX_ClearcoatLamp( const in vec3 lightDir, const in vec3 viewDir, const in vec3 normal, const in PhysicalMaterial material ) {
      PhysicalMaterial lamp = material;
      lamp.clearcoatRoughness = sqrt( min( 1.0, pow2( max( material.clearcoatRoughness, 0.045 ) ) + lampSpread ) );
      return BRDF_GGX_Clearcoat( lightDir, viewDir, normal, lamp );
    }
  #endif
`;

// A lit material's shader (onBeforeCompile's) with soft lamps: each spot
// lamp widens the specular lobes it lights by LAMP_SPREAD and LAMP_GAIN as
// above. The loop of lights_fragment_begin gets each lamp's spread where
// its light is worked out, and RE_Direct_Physical's two lobes take it; the
// normal they light is the shader's own (bumped, where a texture bumps it).
// Throws if three.js no longer has the code this changes, which would leave
// the lamps sharp unseen.
export function softLamps(shader) {
  const missing = (what) => {
    throw new Error(`scene3d: soft lamps: ${what}`);
  };
  [PARS_INCLUDE, PHYSICAL_INCLUDE, BEGIN_INCLUDE].forEach((include) => {
    if (!shader.fragmentShader.includes(include)) {
      missing(`the lit material's shader has no ${include}`);
    }
  });
  if (!ShaderChunk.lights_pars_begin.includes(SPOT_INFO_HEAD)) {
    missing("three.js's lights_pars_begin has no getSpotLightInfo");
  }
  if (!ShaderChunk.lights_fragment_begin.includes(SPOT_INFO)) {
    missing("three.js's spot-light loop no longer calls getSpotLightInfo");
  }
  const physical = ShaderChunk.lights_physical_pars_fragment;
  const start = physical.indexOf(DIRECT);
  const end = start < 0 ? -1 : physical.indexOf("\n}\n", start);
  if (end < 0) {
    missing(
      "three.js's lights_physical_pars_fragment has no RE_Direct_Physical"
    );
  }
  let direct = physical.slice(start, end);
  LOBES.forEach(([call, lamp]) => {
    if (!direct.includes(call)) {
      missing(`three.js's RE_Direct_Physical no longer calls ${call}`);
    }
    direct = direct.split(call).join(lamp);
  });
  Object.assign(shader.uniforms, LAMP_UNIFORMS);
  shader.fragmentShader = shader.fragmentShader
    .replace(PARS_INCLUDE, () => `${PARS_INCLUDE}\n${SOFT_SPOT}`)
    .replace(
      PHYSICAL_INCLUDE,
      () => physical.slice(0, start) + SOFT_LOBES + direct + physical.slice(end)
    );
}

const OPAQUE_INCLUDE = "#include <opaque_fragment>";
// Before <opaque_fragment> (or what a material puts in its place: glass):
// the pool of light (FALLOFF), on all the light the fragment gives off. The
// fragment's place in the world is worked out from its place in the view
// (no varying of its own): arithmetic only, no texture read.
const POOL = /* glsl */ `
  {
    vec3 lampFallAt = cameraPosition - vViewPosition * mat3( viewMatrix );
    vec2 lampFallOn = vec2( uBodyTurn.x * lampFallAt.x - uBodyTurn.y * lampFallAt.z, uBodyTurn.y * lampFallAt.x + uBodyTurn.x * lampFallAt.z );
    float lampFallOut = smoothstep( uTableFall.z, uTableFall.z + SURROUND_BAND, max( abs( lampFallOn.x ), abs( lampFallOn.y ) ) );
    float lampFallPool = uLampFall.w + ( 1.0 - uLampFall.w ) * exp( - pow( length( lampFallAt.xz ) * uLampFall.y, uLampFall.z ) );
    outgoingLight *= mix( 1.0, POOL_FLOORED * mix( 1.0, uTableFall.y, lampFallOut ), POOL_AMOUNT );
  }
`;
// How wide the step from the squares' light to their surroundings' is, in
// squares (the frame's inner edge)
const SURROUND_BAND = 0.15;
// How much of the pool a material takes: all of it, or the table's share
const POOL_WHOLE = "uLampFall.x";
const POOL_TABLE = "uLampFall.x * uTableFall.x";
// What stands outside the squares (the frame, the panel and the unplayed
// pieces on it) keeps at least SURROUND_FLOOR of its light, so that the dark
// pieces in the panel's outer row can still be told from the panel: the pool
// alone left them 0.10 to 0.13 on a 6x6. Less than the pool leaves the
// middle of a corner square (0.27), so the frame is never brighter than the
// squares beside it. It comes in with the surroundings' band, so a piece on
// its way to the panel passes through it. Not the table, which goes on
// dimming outward.
export const SURROUND_FLOOR = 0.2;
const POOL_LIFTED = `mix( lampFallPool, max( lampFallPool, ${SURROUND_FLOOR.toFixed(
  2
)} ), lampFallOut )`;
const POOL_PLAIN = "lampFallPool";
// A lit material's shader (onBeforeCompile's) in the pool of light. Throws
// if three.js no longer has the code this changes, which would leave a part
// of the scene out of the pool unseen.
export function pooledLight(shader, amount = POOL_WHOLE) {
  if (!shader.fragmentShader.includes(OPAQUE_INCLUDE)) {
    throw new Error(
      `scene3d: the lit material's shader has no ${OPAQUE_INCLUDE} to put the pool of light before`
    );
  }
  if (!shader.fragmentShader.includes("varying vec3 vViewPosition;")) {
    throw new Error(
      "scene3d: the lit material's shader has no vViewPosition to place the pool of light by"
    );
  }
  shader.fragmentShader = shader.fragmentShader
    .replace(
      PARS_INCLUDE,
      () =>
        `${PARS_INCLUDE}\nuniform vec4 uLampFall;\nuniform vec3 uTableFall;\nuniform vec2 uBodyTurn;`
    )
    .replace(
      OPAQUE_INCLUDE,
      () =>
        `${POOL.replace("POOL_AMOUNT", amount)
          .replace(
            "POOL_FLOORED",
            amount === POOL_TABLE ? POOL_PLAIN : POOL_LIFTED
          )
          .replace(
            /SURROUND_BAND/g,
            SURROUND_BAND.toFixed(2)
          )}\n${OPAQUE_INCLUDE}`
    );
}

// withoutRoomLight(shader), softLamps(shader), then pooledLight(shader):
// every lit material's onBeforeCompile calls it (pieces, surfaces, the
// table, highlights through surfaceMaterial, counts, labels)
export function litShader(shader) {
  withoutRoomLight(shader);
  softLamps(shader);
  pooledLight(shader);
}
// litShader for the table, which takes FALLOFF_TABLE of the pool
export function litTableShader(shader) {
  withoutRoomLight(shader);
  softLamps(shader);
  pooledLight(shader, POOL_TABLE);
}

// The lamps' softness in use (LAMP_SOFTNESS by default; setLightLook sets it)
export const lampSoftness = () => softness;

// The lamps' brightness. Set by measurement, with no tone mapping, the
// pieces' specular at PIECE_SPECULAR and the board's and frame's at
// SURFACE_SPECULAR 0.10 (both in materials.js), on a 6x6 board in the Soft
// rig: the tops of a classic white flat (#cfd8dc) on d3 and black flat
// (#546e7a) on f6 read (207, 216, 220) and (85, 109, 120) from straight
// above, and (207, 216, 220) and (83, 108, 119) tilted to [0, 0.65].
export const LIGHT_SCALE = 0.39;

const WHITE = "#ffffff";

// The soft rig's lamp in the middle and each lamp of the ring around it, as
// fractions of the power (see RIGS), before the light is normalised (see
// lightNormal): Craig's tuning
export const KEY_LAMP = 8;
export const FILL_LAMPS = 1;
// The hemisphere light's intensity: the shadowless fill, to which the
// environment's light from above is added (see setLightLook)
export const AMBIENT = 0.7;
// How soft the lamps' shadows are (the tuning panel's Softness), in texels
// of each lamp's map at Medium's size (tiers.js SOFTNESS_SIZE): the disc
// each shadow test takes its taps over (pcfShadows) is SHADOW_SPREAD times
// as wide
export const SHADOW_RADIUS = 4;
// The most it may be: the tuning panel's limit
export const SHADOW_RADIUS_MAX = 12;
// The lamps' shadows are three.js's PCF: each shadow test compares the
// surface's depth with the map's at taps over a disc (a Vogel disc, the
// hardware's 2 x 2 compare at each), and the share of them it passes is
// its light. Each tap is a plain depth test, so a point is shaded by what
// lies between it and the lamp, never lit by what lies below it or past
// it (a variance map's two moments, which three.js's VSM keeps, mixed the
// two: task 32's reserve pile lightened inside a tall pile's soft edge,
// task 35's shadow hard and stepped on a raised piece's top).
// The disc's radius is the softness times SHADOW_SPREAD, in texels, so that
// a shadow's edge on the board is as wide as the VSM blur's was at the same
// softness (task 36: 10% to 90% across a flat's shadow 0.15 over the board,
// at Softness 4, Low/Medium/High 0.089/0.083/0.080 of a square, against
// VSM's 0.089/0.094/0.082). Its taps lie still (no turn by pixel, as
// three.js's), so a penumbra shows no grain and nothing crawls as the view
// moves; there are SHADOW_TAP_DENSITY per texel of softness for the key
// lamp (fewer, 2, drew a wall's soft edge in steps of a sixth of its
// depth) and FILL_TAP_DENSITY for each fill lamp, which gives an eighth of
// its light: its steps twice as coarse, but each an eighth as deep, and
// frames measured within 2 levels of four (task 36 fix 2); at
// least SHADOW_TAPS_MIN and at most SHADOW_TAPS_MAX: as the tier's map
// grows, and the softness with it in texels, so do the taps (at the
// default, Low and Medium 16 for the key lamp and 8 for each fill, 48 in
// all; High 32 and 16, 96), and nothing is compiled when either changes. A
// fill lamp's test is told it is one by its radius, given negative
// (fillTaps).
const SHADOW_SPREAD = 0.75;
const SHADOW_TAP_DENSITY = 4;
const FILL_TAP_DENSITY = 2;
const SHADOW_TAPS_MIN = 4;
const SHADOW_TAPS_MAX = 32;
// Three.js's vogelDiskSample(i, n, 0) is sqrt((i + 0.5) / n) along the
// angle i times the golden angle. Each tap's direction is the last one's
// turned by the golden angle (GOLDEN_TURN, a constant), its length sqrt(i +
// 0.5) times the 1 / sqrt(n) all of a test's taps share: the same points,
// with one sqrt and no sin or cos a tap (task 36 fix 1). The loop runs to
// the test's own count, not to SHADOW_TAPS_MAX with a break: unrolled 32
// times in each lamp's test of every lit program, as a constant bound with
// a table of the points let the driver do, the first frame's compile took
// about five times as long (task 36 fix 2: entering 3D 11 to 15 s, from
// 2.2 s). Each tap reads the map with textureLod at level 0, which is what
// texture reads there (a shadow map has no mipmaps): texture asks for
// gradients, which a loop whose length is a uniform may not take on
// ANGLE's D3D11 back end (Chrome and Firefox on Windows: it cannot unroll
// the loop, X3511, and no lit program compiles) (task 36 fix 3).
const GOLDEN_ANGLE = 2.399963229728653;
const GOLDEN_TURN = [
  Math.cos(GOLDEN_ANGLE),
  Math.sin(GOLDEN_ANGLE),
  -Math.sin(GOLDEN_ANGLE),
  Math.cos(GOLDEN_ANGLE),
]
  .map((v) => v.toFixed(9))
  .join(", ");
// How far a surface is taken toward its lamp along its normal before its
// shadow test (three.js's normalBias), in texels of its lamp's map at the
// board, so the same share of a texel at every tier, and how far nearer the
// lamp its depth is taken (bias, of the map's 0 to 1). Measured: no acne on
// the board, flats, walls, a capstone's dome or stacks' sides at any
// tier's map size, and no light under a piece's foot.
const SHADOW_NORMAL_BIAS = 1.5;
const SHADOW_BIAS = -0.0002;
// Each surface is also taken out along its normal by the disc's reach (its
// radius and SHADOW_FOOT more texels, the hardware compare's own reach) in
// the world, times the sine of the angle between its normal and its lamp's
// ray (pcfShadows's shadowReach, in the vertex shader). A face the lamp
// lights at a slant otherwise has taps over its own piece beyond its edge:
// a flat's end face reads its own top, which lies behind the face's plane
// and so can shade none of its light (task 36 fix 1: an end face up to 5
// levels darker at Softness 4 and 10 at 12, a capstone's side 4 and 8).
// Taken out by r·sinθ, every tap of a disc of reach r lies in front of the
// surface's tangent plane, where a convex piece has nothing; a face looking
// at its lamp (the board under the key lamp) is hardly moved, so a shadow
// stays at a piece's foot.
const SHADOW_FOOT = 1;
// three.js's PCF test, as pcfShadows changes it: from its taps' turn to
// their sum
const PCF_HEAD =
  "float getShadow( sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {";
const PCF_TAPS_START =
  "float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;";
const PCF_TAPS_END = ") * 0.2;";
const PCF_RADIUS = "vec2 radius = shadowRadius * texelSize;";
// What the taps take from three.js's test besides: its result, the map's
// texel and the point tested
const PCF_NEEDS = [
  "float shadow = 1.0;",
  "vec2 texelSize = vec2( 1.0 ) / shadowMapSize;",
  "shadowCoord.xyz /= shadowCoord.w;",
];
const PCF_MARK = "SHADOW_TAPS_MAX";
const PCF_TAPS = /* glsl */ `
        float shadowTaps = clamp( ceil( ( shadowRadius < 0.0 ? ${FILL_TAP_DENSITY.toFixed(
          1
        )} : ${SHADOW_TAP_DENSITY.toFixed(
  1
)} ) * abs( shadowRadius ) ), ${SHADOW_TAPS_MIN.toFixed(
  1
)}, ${SHADOW_TAPS_MAX.toFixed(1)} );
        int taps = int( shadowTaps );
        float tapScale = inversesqrt( shadowTaps );
        vec2 tapTurn = vec2( 1.0, 0.0 );
        shadow = 0.0;
        for ( int i = 0; i < taps; i ++ ) {
          shadow += textureLod( shadowMap, vec3( shadowCoord.xy + tapTurn * ( sqrt( float( i ) + 0.5 ) * tapScale ) * radius, shadowCoord.z ), 0.0 );
          tapTurn = mat2( ${GOLDEN_TURN} ) * tapTurn;
        }
        shadow /= shadowTaps; // ${PCF_MARK}`;
// The spot lamps' normal offset in three.js's shadow coordinates (vertex
// shader), as pcfShadows adds shadowReach to it
const REACH_BIAS =
  "shadowWorldPosition.xyz += shadowWorldNormal * spotLightShadows[ i ].shadowNormalBias;";
// (the first lamp is the key lamp, whose cone narrows as it is taken
// farther off: uKeyTan; the others keep LAMP_TAN)
const REACH_BIAS_WITH = `shadowWorldPosition.xyz += shadowWorldNormal * ( spotLightShadows[ i ].shadowNormalBias + shadowReach( spotLightMatrix[ i ], worldPosition.xyz, shadowWorldNormal, spotLightShadows[ i ].shadowRadius, spotLightShadows[ i ].shadowMapSize.x, ( UNROLLED_LOOP_INDEX == 0 ? uKeyTan : ${LAMP_TAN.toFixed(
  6
)} ) ) );`;
const REACH_PARS_AFTER =
  "uniform SpotLightShadow spotLightShadows[ NUM_SPOT_LIGHT_SHADOWS ];";
// How far out along its normal `n` a point `p` is taken for its lamp (whose
// shadow matrix is `m`) beyond three.js's normalBias: the reach of the
// disc of taps in the world there, times the sine of the angle between the
// normal and the lamp's ray (see SHADOW_FOOT). In the map's 0 to 1, a step
// along the normal moves the point by `along`, a step across the ray by
// `across`, and their ratio is that sine (at most 1: off the lamp's axis
// `across` is a little under its value there).
const reachFunction = () => /* glsl */ `
		uniform float uKeyTan;
		float shadowReach( mat4 m, vec3 p, vec3 n, float radius, float mapSize, float lampTan ) {
			vec4 at = m * vec4( p, 1.0 );
			vec4 step = m * vec4( n, 0.0 );
			vec2 along = ( step.xy - at.xy / at.w * step.w ) / at.w;
			float across = 0.5 / ( lampTan * at.w );
			float reach = ( abs( radius ) * ${SHADOW_SPREAD.toFixed(
        4
      )} + ${SHADOW_FOOT.toFixed(1)} ) / mapSize / across;
			return reach * min( length( along ) / across, 1.0 ); // ${PCF_MARK}
		}`;
// Whether three.js's PCF test is already pcfShadows's: read from its text, so
// that a second evaluation of this module (a hot reload) finds it as it is
export const shadowsTapped = ({ chunks = ShaderChunk } = {}) =>
  chunks.shadowmap_pars_fragment.includes(`// ${PCF_MARK}`) &&
  String(chunks.shadowmap_pars_vertex).includes(`// ${PCF_MARK}`);
// Gives three.js's PCF shadow test (for spot lamps and directional lights,
// in shadowmap_pars_fragment) still taps, as many as SHADOW_TAP_DENSITY
// gives (above). Once, before any program is compiled (createScene calls
// it); then, finding it done, nothing. True if done. If three.js no longer
// has the code it changes, it changes nothing, warns, and gives false: the
// lamps' shadows are three.js's own PCF (five taps turned by pixel), and the
// board still draws.
export function pcfShadows({ chunks = ShaderChunk } = {}) {
  if (shadowsTapped({ chunks })) {
    return true;
  }
  const text = chunks.shadowmap_pars_fragment;
  const head = text.indexOf(PCF_HEAD);
  const start = head < 0 ? -1 : text.indexOf(PCF_TAPS_START, head);
  const end = start < 0 ? -1 : text.indexOf(PCF_TAPS_END, start);
  const radius = head < 0 ? -1 : text.indexOf(PCF_RADIUS, head);
  const vertex = String(chunks.shadowmap_vertex);
  const vertexPars = String(chunks.shadowmap_pars_vertex);
  if (
    text.split(PCF_HEAD).length !== 2 ||
    end < 0 ||
    radius < 0 ||
    radius > start ||
    PCF_NEEDS.some((need) => {
      const at = text.indexOf(need, head);
      return at < 0 || at > start;
    }) ||
    vertex.split(REACH_BIAS).length !== 2 ||
    vertexPars.split(REACH_PARS_AFTER).length !== 2
  ) {
    console.warn(
      "scene3d: three.js's PCF shadow test is not as lights.js knows it: its own taps are used (lights.js)"
    );
    return false;
  }
  chunks.shadowmap_pars_fragment =
    text.slice(0, radius) +
    `vec2 radius = abs( shadowRadius ) * ${SHADOW_SPREAD.toFixed(
      4
    )} * texelSize;` +
    text.slice(radius + PCF_RADIUS.length, start) +
    PCF_TAPS +
    text.slice(end + PCF_TAPS_END.length);
  chunks.shadowmap_pars_vertex = vertexPars.replace(
    REACH_PARS_AFTER,
    REACH_PARS_AFTER + reachFunction()
  );
  chunks.shadowmap_vertex = vertex.replace(REACH_BIAS, REACH_BIAS_WITH);
  return true;
}

// What casts a shadow draws itself into the lamps' maps on its own side
// (its material's shadowSide, or its side), as it did under VSM. three.js's
// PCF maps draw the side opposite, the back faces, which keeps a lit face
// from its own depth where a closed solid's back lies well behind it; but
// the pieces are open at the bottom, where they stand on the board, so a
// lamp's ray down through a piece's middle met no back face, and the board
// round its foot, its taps reaching under the piece, was lit (no shadow
// out from a capstone at Low and Medium). The bias keeps the front faces
// from shadowing themselves. Each mesh that casts takes it (castFront):
// three.js calls it as it draws the mesh into a map, after it has set the
// depth material's side.
const drawFront = (
  renderer,
  object,
  camera,
  shadowCamera,
  geometry,
  depthMaterial,
  group
) => {
  const material =
    group && Array.isArray(object.material)
      ? object.material[group.materialIndex]
      : object.material;
  depthMaterial.side =
    material.shadowSide !== null ? material.shadowSide : material.side;
};
export const castFront = (mesh) => {
  mesh.onBeforeShadow = drawFront;
  return mesh;
};

// How dark a cast shadow is: three.js's shadow intensity, the share of a
// lamp's light that a shadow takes away
export const SHADOW_STRENGTH = 1;

// Each lamp, as fractions of the lamp height H and the power: where it hangs
// (x and z off the squares' center, and its height) and how bright it is
const RIGS = {
  single: [{ dx: 0, dz: 0, height: 1, intensity: 3.47, full: true }],
  soft: [
    { dx: 0, dz: 0, height: 1, intensity: KEY_LAMP, full: true },
    ...[
      [1, 1],
      [-1, 1],
      [-1, -1],
      [1, -1],
    ].map(([sx, sz]) => ({
      dx: sx * 0.217,
      dz: sz * 0.217,
      height: 0.958,
      intensity: FILL_LAMPS,
      full: false,
    })),
  ],
};

// The light the theme's colours were measured under (see LIGHT_SCALE): the
// level that every look is brought to (lightNormal)
const REFERENCE_LOOK = Object.freeze({
  ambient: 0.2,
  environment: 0.3,
  keyLamp: 1.32,
  fillLamps: 0.569,
});
// The room environment's (scene.js) light on a face looking up, per unit of
// its intensity, in the hemisphere light's units: measureRoomUp's, a grey
// square with no specular in the environment alone against the hemisphere
// alone (5.10 on the GPU, 5.12 in software). A test measures it again.
export const ROOM_UP = 5.1;

const lookValue = (look, key, fallback) =>
  look && Number.isFinite(look[key]) ? look[key] : fallback;

// The light on a face looking up at the board's middle, in the hemisphere
// light's units, for `look` (as setLightLook takes it, with `environment`
// the environment's intensity): each lamp's intensity over the square of its
// distance, by the cosine of its angle from straight above (each lamp aims
// at the middle, so its cone takes nothing there), the hemisphere's sky and
// the room's light from above. The lamps' light does not fall with distance
// (see updateLights): each gives every face looking up what it gives the
// middle, by the cosine of its angle, so the middle stands for the board.
export function lightLevel(look = {}, rig = "soft") {
  const { key, fill, hemisphere } = lightLevels(look, rig);
  return key + fill + hemisphere;
}
// lightLevel's parts: the key lamp's, the fill lamps' and the hemisphere's
// (with the room's light from above). A key lamp taken from its rig's place
// (keyPlace) gives a face looking up the cosine of its own angle.
function lightLevels(look = {}, rig = "soft") {
  const key = lookValue(look, "keyLamp", KEY_LAMP) / KEY_LAMP;
  const fill = lookValue(look, "fillLamps", FILL_LAMPS) / FILL_LAMPS;
  const place = keyPlace(look);
  const levels = { key: 0, fill: 0 };
  (RIGS[rig] || RIGS.soft).forEach((lamp) => {
    const d2 = lamp.dx * lamp.dx + lamp.dz * lamp.dz + lamp.height ** 2;
    const reach =
      lamp.full && place
        ? LIGHT_SCALE * place.direction[1]
        : (LIGHT_SCALE * lamp.height) / Math.pow(d2, 1.5);
    levels[lamp.full ? "key" : "fill"] +=
      lamp.intensity * (lamp.full ? key : fill) * reach;
  });
  return {
    ...levels,
    hemisphere:
      lookValue(look, "ambient", AMBIENT) +
      lookValue(look, "environment", 0) * ROOM_UP,
  };
}

// Where the key lamp is, as a look gives it (keyElevation, keyAzimuth,
// keyDistance: the Outdoor lighting's sun, lighting.js): `direction`, a unit
// vector from the squares' middle toward it, KEY_ELEVATION degrees over the
// board and KEY_AZIMUTH degrees round from the front (+z) toward the left
// (−x), as the relief light's are (textures.js), and `distance`, in the
// rig's own (H, lampScale); or null where it hangs in its rig's place,
// overhead at distance 1, as it always has. Farther off, its rays are nearer
// parallel and its cone narrower by as much (its light and its shadow map
// reach as far across the board as before), so its shadows lie the same
// way all over the board: at KEY_DISTANCE 6 its rays' directions differ by
// at most 5 degrees across a board (33 as it hangs in its rig).
export const KEY_ELEVATION = 90;
export const KEY_AZIMUTH = 0;
export const KEY_DISTANCE = 1;
// How warm the key lamp's light is, 0 (white) to 1 (KEY_WARM): the
// hemisphere's sky turns as much cooler as keeps a face looking up, lit by
// both, the white it was (setLightLook), so a shadow is cooler and the
// theme's colours from above are their own
export const KEY_WARMTH = 0;
const KEY_WARM = [1, 0.9, 0.74];
const KEY_ELEVATION_MIN = 10;
function keyPlace(look) {
  const elevation = Math.min(
    90,
    Math.max(KEY_ELEVATION_MIN, lookValue(look, "keyElevation", KEY_ELEVATION))
  );
  const distance = Math.max(1, lookValue(look, "keyDistance", KEY_DISTANCE));
  if (elevation === 90 && distance === 1) {
    return null;
  }
  const tilt = ((90 - elevation) * Math.PI) / 180;
  const azimuth = (lookValue(look, "keyAzimuth", KEY_AZIMUTH) * Math.PI) / 180;
  return {
    direction: [
      -Math.sin(azimuth) * Math.sin(tilt),
      Math.cos(tilt),
      Math.cos(azimuth) * Math.sin(tilt),
    ],
    distance,
  };
}

// What every light of `look` is scaled by, so that a face looking up and
// lit by everything reads as under REFERENCE_LOOK: the values set the
// lights' balance and the shadows' contrast, never the level from above.
// The level is always the soft rig's under REFERENCE_LOOK, whatever `rig`
// is: the single rig is brought to it too, as its lamp was set to match.
export function lightNormal(look = {}, rig = "soft") {
  const level = lightLevel(look, rig);
  return level > 0 ? lightLevel(REFERENCE_LOOK, "soft") / level : 1;
}

// `rig` is "single" (one lamp) or "soft" (a lamp and a ring of four around
// it, whose shadows overlap into one soft edge). The group holds the lamps,
// their targets and the fill light; `updateLights` hangs them over `layout`.
// `look` may override AMBIENT, KEY_LAMP, FILL_LAMPS, SHADOW_STRENGTH,
// SHADOW_RADIUS and LAMP_SOFTNESS (as ambient, keyLamp, fillLamps,
// shadowStrength, shadowRadius and lampSoftness), where the key lamp is and
// how warm (keyElevation, keyAzimuth, keyDistance, keyWarmth: keyPlace) and
// the pool of light (falloff, falloffRadius, falloffPower, falloffFloor:
// FALLOFF), and give the environment's intensity (environment), which the
// level counts: see setLightLook. `radiusScale` scales every lamp's softness
// (setShadowSize).
export function createLights(
  layout,
  { rig = "soft", shadowSize = 1024, radiusScale = 1, look = {} } = {}
) {
  const group = new Group();
  group.userData.rig = rig;
  group.userData.radiusScale = radiusScale;
  (RIGS[rig] || RIGS.soft).forEach((lamp) => {
    // No decay: see updateLights
    const light = new SpotLight(WHITE, 0, 0, LAMP_ANGLE, 1, 0);
    light.castShadow = true;
    light.shadow.bias = SHADOW_BIAS;
    light.userData.lamp = lamp;
    group.add(light, light.target);
  });
  setShadowSize(group, shadowSize, radiusScale);
  const hemisphere = new HemisphereLight(WHITE, "#444444", AMBIENT);
  hemisphere.userData.ambient = true;
  group.add(hemisphere);
  setLightLook(group, look);
  updateLights(group, layout);
  return group;
}

// Sets the lights' brightness and shadows from `look` (see createLights),
// the defaults for what it leaves out, every light scaled by lightNormal. A
// key or fill lamp's value scales the rig's lamps of that kind as it scales
// the soft rig's.
export function setLightLook(group, look = {}) {
  const value = (key, fallback) => lookValue(look, key, fallback);
  const key = value("keyLamp", KEY_LAMP) / KEY_LAMP;
  const fill = value("fillLamps", FILL_LAMPS) / FILL_LAMPS;
  const normal = lightNormal(look, group.userData.rig);
  group.userData.scale = { key, fill, normal };
  setLampSoftness(value("lampSoftness", LAMP_SOFTNESS));
  LAMP_UNIFORMS.uTableFall.value.x = Math.min(
    1,
    value("falloffTable", FALLOFF_TABLE)
  );
  LAMP_UNIFORMS.uTableFall.value.y = Math.min(1, value("tableDim", 1));
  group.userData.fall = {
    amount: Math.min(1, value("falloff", FALLOFF)),
    radius: Math.max(0.05, value("falloffRadius", FALLOFF_RADIUS)),
    power: Math.max(0.1, value("falloffPower", FALLOFF_POWER)),
    floor: Math.min(1, value("falloffFloor", FALLOFF_FLOOR)),
  };
  setFalloff(group);
  // The key lamp's warmth, and the sky's coolness that makes up for it on a
  // face looking up: (key × its colour + fill + hemisphere × the sky's) is
  // (key + fill + hemisphere) of white
  const warmth = Math.min(1, value("keyWarmth", KEY_WARMTH));
  const levels = lightLevels(look, group.userData.rig);
  const keyColor = KEY_WARM.map((c) => 1 + (c - 1) * warmth);
  const skyColor = keyColor.map((c) =>
    warmth > 0 && levels.hemisphere > 0
      ? 1 + (levels.key * (1 - c)) / levels.hemisphere
      : 1
  );
  const place = keyPlace(look);
  const moved = !isEqual(place, group.userData.place || null);
  group.userData.place = place;
  // A fill lamp that gives no light has no shadow to draw
  group.userData.fillOff = fill === 0;
  stillLamps(group);
  group.children.forEach((light) => {
    if (light.userData.ambient) {
      // With what the environment no longer lights (see above)
      light.intensity =
        (value("ambient", AMBIENT) + value("environment", 0) * ROOM_UP) *
        normal;
      group.userData.ambient = value("ambient", AMBIENT);
      light.color.setRGB(...skyColor);
    } else if (light.userData.lamp) {
      if (light.userData.lamp.full) {
        light.color.setRGB(...keyColor);
      }
      light.shadow.intensity = value("shadowStrength", SHADOW_STRENGTH);
      group.userData.softness = Math.min(
        value("shadowRadius", SHADOW_RADIUS),
        SHADOW_RADIUS_MAX
      );
      softenLamp(group, light);
      if (light.userData.power) {
        light.intensity = lampIntensity(group, light);
      }
    }
  });
  // The key lamp hung in its new place
  if (moved && group.userData.layout) {
    updateLights(group, group.userData.layout);
  }
}

// The pool of light's uniforms, for the look and the board's size in use
const setFalloff = (group) => {
  const { amount, radius, power, floor } = group.userData.fall || {
    amount: FALLOFF,
    radius: FALLOFF_RADIUS,
    power: FALLOFF_POWER,
    floor: FALLOFF_FLOOR,
  };
  const half = (group.userData.layout ? group.userData.layout.size : 2) / 2;
  LAMP_UNIFORMS.uLampFall.value.set(amount, 1 / (radius * half), power, floor);
  LAMP_UNIFORMS.uTableFall.value.z = half;
};
// The pool of light's uniforms and the key lamp's cone, as the shaders have
// them now: [amount, 1 / radius, power, floor], [the table's share, the
// surroundings' further dimming, half the squares' width], the tangent
// The square part of the board turned by `yaw` about y (its rotation.y; 0
// at rest): the surroundings' further dimming begins at its edge as it lies
export const setPoolTurn = (yaw) => {
  LAMP_UNIFORMS.uBodyTurn.value.set(Math.cos(yaw), Math.sin(yaw));
};
export const poolUniforms = () => ({
  turn: LAMP_UNIFORMS.uBodyTurn.value.toArray(),
  fall: LAMP_UNIFORMS.uLampFall.value.toArray(),
  table: LAMP_UNIFORMS.uTableFall.value.toArray(),
  keyTan: LAMP_UNIFORMS.uKeyTan.value,
});
// What the pool of light leaves of the table far out (1 with no pool)
export const falloffFar = (group) => {
  const { amount, floor } = (group && group.userData.fall) || {
    amount: 0,
    floor: 1,
  };
  const { x: share, y: dim } = LAMP_UNIFORMS.uTableFall.value;
  return 1 - amount * share * (1 - floor * dim);
};

// A fill lamp's shadow test takes FILL_TAP_DENSITY taps a texel where the
// key lamp's takes SHADOW_TAP_DENSITY: it is told so by its radius, given
// negative (three.js passes it on as it is; its PCF uses it for nothing
// else). -1 for a fill lamp, 1 for the key lamp.
const fillTaps = (light) =>
  light.userData.lamp && !light.userData.lamp.full ? -1 : 1;
// A lamp's softness: the softness in use (setLightLook's shadowRadius) times
// the group's radiusScale (setShadowSize), in texels of its map (a fill
// lamp's given negative: fillTaps); and its normal bias, SHADOW_NORMAL_BIAS
// of its map's texels at the board
const softenLamp = (group, light) => {
  const softness =
    group.userData.softness === undefined
      ? SHADOW_RADIUS
      : group.userData.softness;
  light.shadow.radius =
    fillTaps(light) * softness * (group.userData.radiusScale || 1);
  const distance = light.position.length() || 1;
  // (in texels of its map at Medium's size, so the same at every tier)
  const texel =
    (2 * distance * Math.tan(light.angle) * (group.userData.radiusScale || 1)) /
    light.shadow.mapSize.x;
  light.shadow.normalBias = SHADOW_NORMAL_BIAS * texel;
};

// Every lamp's shadow map size: the key lamp's `size`, the fill lamps' half
// of it (never under 256); and every lamp's softness `radiusScale` times
// the softness (setLightLook's shadowRadius, or `softness` when given), so
// that a larger map's shadows are as soft across the board (tiers.js). A map of another
// size is made again as it is next drawn.
export function setShadowSize(group, size, radiusScale = 1, softness) {
  group.userData.radiusScale = radiusScale;
  if (softness !== undefined) {
    group.userData.softness = Math.min(softness, SHADOW_RADIUS_MAX);
  }
  const half = Math.max(256, size / 2);
  group.children.forEach((light) => {
    if (!light.userData.lamp) {
      return;
    }
    const mapSize = light.userData.lamp.full ? size : half;
    light.shadow.mapSize.set(mapSize, mapSize);
    softenLamp(group, light);
  });
}

// Each lamp's shadow map size, softness and whether its map is drawn when the
// shadows are (three.js's shadow.autoUpdate), the key lamp first
export const lampShadows = (group) =>
  group.children
    .filter((light) => light.userData.lamp)
    .map((light) => ({
      mapSize: light.shadow.mapSize.x,
      radius: Math.abs(light.shadow.radius),
      autoUpdate: light.shadow.autoUpdate,
    }));

// Freezes the fill lamps' maps (shadow.autoUpdate false) while `frozen`,
// and asks one redraw of each (needsUpdate) as they thaw; returns whether
// any thawed. The key lamp's are left alone. Never touches castShadow (a
// change of castShadow recompiles every lit program).
export function freezeLamps(group, frozen) {
  group.userData.frozen = Boolean(frozen);
  return stillLamps(group);
}
// The fill lamps' maps left as they are while frozen (freezeLamps) or while
// the fill lamps give no light (setLightLook: the Outdoor lighting), and
// drawn again once neither; returns whether any was
function stillLamps(group) {
  const still = group.userData.frozen || group.userData.fillOff;
  let thawed = false;
  group.children.forEach((light) => {
    const { lamp } = light.userData;
    if (!lamp || lamp.full) {
      return;
    }
    if (still) {
      light.shadow.autoUpdate = false;
    } else if (!light.shadow.autoUpdate) {
      light.shadow.autoUpdate = true;
      light.shadow.needsUpdate = true;
      thawed = true;
    }
  });
  return thawed;
}

const lampIntensity = (group, light) => {
  const { lamp, power } = light.userData;
  const { key, fill, normal } = group.userData.scale;
  return lamp.intensity * power * (lamp.full ? key : fill) * normal;
};

// What every light is scaled by now: lightNormal of the look last set
export const lightScale = (group) => group.userData.scale.normal;

// What the lights are set to, as setLightLook takes it: read from the
// lights, less the scale they share
export function lightLook(group) {
  const look = { lampSoftness: lampSoftness() };
  const normal = lightScale(group);
  group.children.forEach((light) => {
    if (light.userData.ambient) {
      look.ambient = group.userData.ambient;
    } else if (light.userData.lamp && light.userData.power) {
      const { lamp, power } = light.userData;
      const scale = light.intensity / (lamp.intensity * power * normal);
      if (lamp.full) {
        look.keyLamp = KEY_LAMP * scale;
        look.shadowStrength = light.shadow.intensity;
        look.shadowRadius =
          Math.abs(light.shadow.radius) / (group.userData.radiusScale || 1);
      } else {
        look.fillLamps = FILL_LAMPS * scale;
      }
    }
  });
  return look;
}

// The widest angle, from the axis of a lamp at `position` aimed at the
// squares' middle, to a corner of the squares of a board of `size`. The
// squares are inside a cone round that axis if their corners are.
const widestAngle = (position, size) => {
  const [px, py, pz] = position;
  const axis = Math.hypot(px, py, pz);
  const half = size / 2;
  return Math.max(
    ...[
      [-half, -half],
      [half, -half],
      [half, half],
      [-half, half],
    ].map(([x, z]) => {
      const dx = x - px;
      const dz = z - pz;
      const d = Math.hypot(dx, py, dz);
      const cos = (-px * dx + py * py - pz * dz) / (axis * d);
      return Math.acos(Math.min(1, cos));
    })
  );
};

// Hangs the lamps over `layout`'s board: their places, aims, cones,
// brightness and shadow depth ranges. Their shadow maps are kept.
//
// The 2D board is flat colour, and from straight above each square of the
// 3D board must be its theme's colour too, wherever it is. So the lamps hang
// over the squares' middle (the origin), not over the middle of the whole
// board (layout.center, the view's pivot), which the reserves and the header
// pull to the right and up. Their light falls toward the board's edges only
// by the cosine of its angle: each lamp's cone gives all the squares its full
// light, and fades only past them, over the frame and the table, and the
// lamps' light does not fall with distance (decay 0), each lamp's intensity
// being what it gave the middle at its distance. Across a board, falling
// with distance took as much again as the angle does.
// The height the lamps are measured by, H, for a layout: the prototype's
// board, 12 high, scaled to this one
const lampScale = ({ bounds }) =>
  (2.24 * Math.hypot(bounds.x1 - bounds.x0, bounds.z1 - bounds.z0)) / 2;
// Each lamp's shadow camera's depth range, in H: one that only just holds
// the scene keeps this kind of shadow map from ringing where a piece meets
// the board
const SHADOW_NEAR = 0.667;
const SHADOW_FAR = 1.42;
// Where a lamp hangs over a board measured by H
const lampPosition = (lamp, H) => [lamp.dx * H, lamp.height * H, lamp.dz * H];

// How far the key lamp's shadow camera's near plane is from the lamp, in
// squares, with its ceiling (shadowCeilings) `raise` higher: the plane lies
// across the lamp's aim, so it rises as it comes nearer by its aim's slope
const keyNear = (lamp, H, raise) => {
  const p = lampPosition(lamp, H);
  const down = p[1] / Math.hypot(...p);
  return Math.max(0.05 * H, SHADOW_NEAR * H - raise * down);
};

// The corners of `layout`'s hole (its squares and reserve)
const holeCorners = (hole) => [
  [hole.x0, hole.z0],
  [hole.x1, hole.z0],
  [hole.x0, hole.z1],
  [hole.x1, hole.z1],
];

// The lowest that the near plane of the shadow camera of `lamp`, `near` from
// it, comes over `layout`'s squares and reserve (its hole), in squares: the
// plane lies across the lamp's aim, so over a rectangle it is lowest at a
// corner
const ceilingUnder = (lamp, layout, near) => {
  const { hole } = layout;
  const p = lampPosition(lamp, lampScale(layout));
  const length = Math.hypot(...p);
  const a = p.map((v) => -v / length);
  // Where the plane (q − p)·a = near crosses the vertical through (x, z)
  return Math.min(
    ...holeCorners(hole).map(
      ([x, z]) => p[1] + (near - (x - p[0]) * a[0] - (z - p[2]) * a[2]) / a[1]
    )
  );
};
// The key lamp of the rig `lamp` belongs to
const keyOf = (lamp) =>
  (Object.values(RIGS).find((rig) => rig.includes(lamp)) || RIGS.soft)[0];

// A fill lamp's shadow near plane: the largest that keeps every point over the
// hole (the squares and reserve) up to the key lamp's ceiling at `raise`
// beyond it; the key lamp's stays keyNear's. At SHADOW_NEAR, a fill lamp's
// plane, tilted across the board, came lower than the key lamp's over the
// far side of the hole, and cut its shadow off a tall stack's top there:
// the stack's shadow lost the fill lamps' share of its soft edge.
export function nearFor(lamp, layout, raise = 0) {
  const H = lampScale(layout);
  const key = keyOf(lamp);
  const keyPlane = keyNear(key, H, raise);
  if (lamp === key) {
    return keyPlane;
  }
  const top = ceilingUnder(key, layout, keyPlane);
  const p = lampPosition(lamp, H);
  const length = Math.hypot(...p);
  const a = p.map((v) => -v / length);
  return Math.max(
    0.05 * H,
    Math.min(
      ...holeCorners(layout.hole).map(
        ([x, z]) => (x - p[0]) * a[0] + (top - p[1]) * a[1] + (z - p[2]) * a[2]
      )
    )
  );
}

export function updateLights(group, layout) {
  const { size } = layout;
  const H = lampScale(layout);
  const raise = group.userData.raise || 0;
  group.userData.layout = layout;
  LAMP_UNIFORMS.uLampHeight.value = H;
  setFalloff(group);
  group.children.forEach((light) => {
    const lamp = light.userData.lamp;
    if (!lamp) {
      return;
    }
    // The key lamp taken from its rig's place (keyPlace), or null
    const place = (lamp.full && group.userData.place) || null;
    const position = place
      ? place.direction.map((v) => v * place.distance * H)
      : lampPosition(lamp, H);
    light.position.set(...position);
    light.target.position.set(0, 0, 0);
    light.angle = place
      ? Math.atan(Math.tan(LAMP_ANGLE) / place.distance)
      : LAMP_ANGLE;
    if (lamp.full) {
      LAMP_UNIFORMS.uKeyTan.value = place ? Math.tan(light.angle) : LAMP_TAN;
    }
    light.penumbra = Math.min(
      1,
      Math.max(0, 1 - (widestAngle(position, size) + LAMP_EDGE) / light.angle)
    );
    light.userData.power = place
      ? LIGHT_SCALE
      : LIGHT_SCALE /
        (lamp.dx * lamp.dx + lamp.dz * lamp.dz + lamp.height ** 2);
    light.intensity = lampIntensity(group, light);
    const range = place ? placedRange(lamp, position, layout, raise) : null;
    light.shadow.camera.near = range
      ? range.near
      : nearFor(lamp, layout, raise);
    light.shadow.camera.far = range ? range.far : SHADOW_FAR * H;
    light.shadow.camera.updateProjectionMatrix();
    softenLamp(group, light);
  });
}

// How far past the layout, in squares, and how far under the board, a key
// lamp taken from its rig's place still draws shadows: on the table round
// the frame
const PLACED_REACH = 3;
const PLACED_DEPTH = 1.5;
// The shadow camera's depth range for a key lamp at `position`, taken from
// its rig's place (keyPlace): near enough to hold everything over the
// squares and reserve up to the ceiling the key lamp has in its rig's
// place (so shadowCeilings holds wherever it is), and far enough for the
// table PLACED_REACH round the layout
function placedRange(lamp, position, layout, raise) {
  const H = lampScale(layout);
  const top = ceilingUnder(lamp, layout, keyNear(lamp, H, raise));
  const length = Math.hypot(...position);
  const a = position.map((v) => -v / length);
  const along = (x, y, z) =>
    (x - position[0]) * a[0] +
    (y - position[1]) * a[1] +
    (z - position[2]) * a[2];
  const { bounds } = layout;
  return {
    near: Math.max(
      0.05 * H,
      Math.min(...holeCorners(layout.hole).map(([x, z]) => along(x, top, z)))
    ),
    far: Math.max(
      ...holeCorners({
        x0: bounds.x0 - PLACED_REACH,
        z0: bounds.z0 - PLACED_REACH,
        x1: bounds.x1 + PLACED_REACH,
        z1: bounds.z1 + PLACED_REACH,
      }).map(([x, z]) => along(x, -PLACED_DEPTH, z))
    ),
  };
}

// The height, in squares, under which anything over `layout`'s squares and
// reserve still lies beyond the near planes of the lamps' shadow cameras
// (updateLights' depth ranges, nearFor's), and so casts their shadows: the
// lowest those planes come over that area, for the key lamp and for every
// lamp of the rig. With `raise`, the key lamp's raised by that much, and the
// fill lamps' with it (raiseKeyShadow).
export function shadowCeilings(layout, rig = "soft", raise = 0) {
  const lamps = RIGS[rig] || RIGS.soft;
  const under = (lamp) =>
    ceilingUnder(lamp, layout, nearFor(lamp, layout, raise));
  return {
    key: under(lamps[0]),
    all: Math.min(...lamps.map((lamp) => under(lamp))),
  };
}

// Raises the key lamp's shadow camera's ceiling (shadowCeilings's key) by
// `raise` squares, and the fill lamps' with it (nearFor), or brings them
// back with 0: while the board turns or flips lifted, so that a tall stack
// on it stays in every lamp's shadow camera. Their depth ranges are then a
// little deeper, only for so long.
export function raiseKeyShadow(group, layout, raise = 0) {
  if ((group.userData.raise || 0) === raise) {
    return false;
  }
  group.userData.raise = raise;
  updateLights(group, layout);
  return true;
}

// Frees the lamps' shadow maps
export function disposeLights(group) {
  group.traverse((object) => {
    if (object.isLight) {
      object.dispose();
    }
  });
}

// The light the lamps and the hemisphere put on a face looking up at
// `point` ([x, y, z]), unshadowed, as three.js lights it: each lamp's
// intensity over its distance to the power of its decay, by the cosine of
// its angle from straight above and its cone's falloff, and the hemisphere's
// sky
export function lightOn(group, [x, y, z]) {
  let sum = 0;
  group.children.forEach((light) => {
    if (light.userData.ambient) {
      sum += light.intensity;
    } else if (light.isSpotLight) {
      const lx = light.position.x - x;
      const ly = light.position.y - y;
      const lz = light.position.z - z;
      const d = Math.hypot(lx, ly, lz);
      const ax = light.position.x - light.target.position.x;
      const ay = light.position.y - light.target.position.y;
      const az = light.position.z - light.target.position.z;
      const angle =
        (lx * ax + ly * ay + lz * az) / (d * Math.hypot(ax, ay, az));
      const cone = Math.cos(light.angle);
      const inner = Math.cos(light.angle * (1 - light.penumbra));
      const t = Math.min(Math.max((angle - cone) / (inner - cone), 0), 1);
      const spot = t * t * (3 - 2 * t);
      sum +=
        (light.intensity * spot * Math.max(ly / d, 0)) /
        Math.pow(d, light.decay);
    }
  });
  return sum;
}

// The room environment's light on a face looking up, against the
// hemisphere light's at intensity 1: what ROOM_UP holds, measured by
// `renderer` on a grey square with no specular, lit by `environment` (a
// PMREM texture) alone and then by the hemisphere alone. For tests.
export function measureRoomUp(renderer, environment) {
  const target = new WebGLRenderTarget(1, 1, { type: FloatType });
  const scene = new Scene();
  const material = new MeshPhysicalMaterial({
    color: "#808080",
    roughness: 1,
    metalness: 0,
  });
  material.specularIntensity = 0;
  const plane = new Mesh(
    new PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    material
  );
  scene.add(plane);
  const camera = new OrthographicCamera(-0.1, 0.1, 0.1, -0.1, 0.1, 10);
  camera.position.set(0, 1, 0);
  camera.lookAt(0, 0, 0);
  const pixel = new Float32Array(4);
  const read = () => {
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, 1, 1, pixel);
    renderer.setRenderTarget(previous);
    return pixel[0];
  };
  scene.environment = environment;
  scene.environmentIntensity = 1;
  const room = read();
  scene.environment = null;
  const hemisphere = new HemisphereLight("#ffffff", "#000000", 1);
  scene.add(hemisphere);
  const sky = read();
  hemisphere.dispose();
  plane.geometry.dispose();
  material.dispose();
  target.dispose();
  return room / sky;
}
