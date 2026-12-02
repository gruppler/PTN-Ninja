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
  ShaderLib,
  SpotLight,
  WebGLRenderTarget,
} from "three";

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

// The uniforms softLamps gives every lit material: the lamps' spread and
// gain at the softness in use (setLightLook), and H (lampScale) of the layout
// the lamps hang over (updateLights). One set for the page, which has one
// scene at a time: a second scene on the page (an export of another size,
// say) would share them, and the H of whichever updateLights ran last.
const LAMP_UNIFORMS = {
  uLampSpread: { value: LAMP_SPREAD * LAMP_SOFTNESS },
  uLampGain: { value: LAMP_GAIN },
  uLampHeight: { value: 1 },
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

// withoutRoomLight(shader) then softLamps(shader): every lit material's
// onBeforeCompile calls it (pieces, surfaces, the table, highlights through
// surfaceMaterial, counts, labels)
export function litShader(shader) {
  withoutRoomLight(shader);
  softLamps(shader);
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
// How far the lamps' shadow maps are blurred (VSM), in texels of each map
export const SHADOW_RADIUS = 4;
// The most it may be blurred: the tuning panel's limit
export const SHADOW_RADIUS_MAX = 12;
// What the lamps' shadow maps hold, in place of each surface's depth from
// the lamp: its height, warped (shadowWarp), falling as the height grows. A
// VSM map keeps only the mean and spread of the depths its blur gathers
// round a point, and a shadow from them (Chebyshev's bound) is exact where
// they are of two depths, a piece over what it stands on, but too light
// where they are of three: under a short pile's shadow, within a tall
// one's soft edge, the tall pile's far nearer depths spread the depths so
// much that the short pile's shadow read 6 to 10 levels lighter than alone
// (task 32, a reserve flat beside a full pile). Warped so, the depths a
// little above a surface lie nearly as far from it as those much higher,
// and shadows of two piles only darken each other; a shadow of two depths
// is as it was. The lamps hang over everything, so along each of their
// rays the height falls as the depth grows, and the map's depth test still
// finds what is nearest.
// The warp is (1 + SHADOW_WARP × height / SHADOW_WARP_POWER) to the power
// −SHADOW_WARP_POWER: near the board as exp(−SHADOW_WARP × height) (task
// 32's), falling 3 times as fast as the height grows, but higher up more
// slowly (task 35): exp(−3 · height) fell below what the maps' half floats
// hold as normal numbers (6.1e−5) at 2.9 squares, and their spread under
// a shadow below three's fixed floor on it well before (the receiver's
// warped height sets that floor now: warpShadows). This one is 1.5e−4 at
// 5.4 squares, the highest a lamp's shadow camera reaches (a turn's lift
// over the tallest pile shown); the half floats hold it to 1 part in 2000
// all the way, and over the lift (SHADOW_LIFT) it falls 16 times that up
// there, 60 times at the board. Below the board (to the table) it runs on straight, so that the
// map's 0 to 1 holds every height.
const SHADOW_WARP = 3;
const SHADOW_WARP_POWER = 6;
// The lowest height the warp holds apart, under the board: the table's
// (LIP − FRAME_DEPTH, −0.25) and some room. Anything lower is as far as the
// map's clear value.
const SHADOW_FLOOR = -0.5;
// How far a surface is taken up toward the lamps before its shadow test, in
// squares: more than the half floats' rounding of its warped height (some
// 0.0002 of a square at the board, 0.0006 at 5.4), and too little to lift
// a shadow visibly off the piece casting it (the map's depths once took a
// bias of 0.0015 of a lamp's range, about 0.015 of a square at the board).
const SHADOW_LIFT = 0.01;
// The lamps' shadow bias where three.js's shaders could not be warped
// (warpShadows), as before task 32: three steps of the maps' half floats
// at the far end of a lamp's range, which kept a bare board from being
// shadowed by its own rounding
const SHADOW_BIAS = -0.0015;
// What the warp divides by, so that the table's height (SHADOW_FLOOR) is 1:
// the warped height at the board is its inverse
const SHADOW_WARP_BOARD = 1 - SHADOW_WARP * SHADOW_FLOOR;
// The warp, in GLSL: a height to the map's depth, 0 to 1, falling as the
// height grows
const SHADOW_WARP_GLSL = /* glsl */ `
  float shadowWarp(float height) {
    float k = ${SHADOW_WARP.toFixed(4)};
    float n = ${SHADOW_WARP_POWER.toFixed(4)};
    float d = height >= 0.0 ? pow(1.0 + k * height / n, -n) : 1.0 - k * height;
    return clamp(d / ${SHADOW_WARP_BOARD.toFixed(4)}, 0.0, 1.0);
  }
`;
// three.js's code that this changes, in the chunks it changes, each found
// exactly once
const DEPTH_VARYING = "varying vec2 vHighPrecisionZW;";
const DEPTH_VERTEX_END = "vHighPrecisionZW = gl_Position.zw;";
const DEPTH_FRAGMENT_END = "#include <logdepthbuf_fragment>";
const COORDS_VARYING = "varying vec4 vSpotLightCoord[ NUM_SPOT_LIGHT_COORDS ];";
const VSM_START = "#elif defined( SHADOWMAP_TYPE_VSM )";
// (the VSM test's last line, before the next kind's)
const VSM_END = "return mix( 1.0, shadow, shadowIntensity );";
const VSM_FRUSTUM = "bool frustumTest = inFrustum && shadowCoord.z <= 1.0;";
const VSM_FLOOR = "variance = max( variance, 0.0000001 );";
const VSM_VARIANCE = "float variance = distribution.y * distribution.y;";
const VSM_DEPTHS = [
  "step( mean, shadowCoord.z )",
  "step( shadowCoord.z, mean )",
  "float d = shadowCoord.z - mean;",
];
const once = (text, part, where) => {
  if (text.split(part).length !== 2) {
    throw new Error(
      `scene3d: shadow warp: three.js's ${where} has no single "${part}"`
    );
  }
};
// Whether three.js's shaders (`lib`, ShaderLib; `chunks`, ShaderChunk) are
// already warped (warpShadows): read from their text, so that a second
// evaluation of this module (a hot reload) finds them as they are
const WARPED_MARK = "float shadowWarp(";
export const shadowsWarped = ({ lib = ShaderLib, chunks = ShaderChunk } = {}) =>
  lib.depth.fragmentShader.includes(WARPED_MARK) &&
  chunks.shadowmap_pars_fragment.includes(WARPED_MARK);
// Makes three.js's shadow maps hold the warped height (SHADOW_WARP) and its
// spot lamps' VSM shadow test compare each surface's warped height, lifted
// by SHADOW_LIFT, in place of their depths: in the depth material every
// shadow map is drawn with (three's own, or a piece's customDepthMaterial,
// all MeshDepthMaterials), and in the shadow chunks every material that
// takes shadows includes. Once, before any of them is compiled (createScene
// calls it); then, finding them warped, nothing. True if they are warped.
// If three.js no longer has the code it changes, it changes nothing, warns,
// and gives false: the lamps then take the depth bias they took before
// (createLights, SHADOW_BIAS), and shadows are drawn as before task 32,
// rather than the maps and the tests left apart or the 3D board lost.
export function warpShadows({ lib = ShaderLib, chunks = ShaderChunk } = {}) {
  if (shadowsWarped({ lib, chunks })) {
    return true;
  }
  try {
    patchShadows(lib, chunks);
    return true;
  } catch (error) {
    console.warn(
      `${error.message}: shadows drawn unwarped, as before (lights.js)`
    );
    return false;
  }
}
// warpShadows' changes, each needle checked before any is made: throws,
// changing nothing, if one is missing
function patchShadows(ShaderLib, ShaderChunk) {
  const depth = ShaderLib.depth;
  once(depth.vertexShader, DEPTH_VARYING, "depth vertex shader");
  once(depth.vertexShader, DEPTH_VERTEX_END, "depth vertex shader");
  once(depth.fragmentShader, DEPTH_VARYING, "depth fragment shader");
  once(depth.fragmentShader, DEPTH_FRAGMENT_END, "depth fragment shader");
  const parsVertex = ShaderChunk.shadowmap_pars_vertex;
  const vertex = ShaderChunk.shadowmap_vertex;
  const parsFragment = ShaderChunk.shadowmap_pars_fragment;
  once(parsVertex, COORDS_VARYING, "shadowmap_pars_vertex");
  once(parsFragment, COORDS_VARYING, "shadowmap_pars_fragment");
  once(parsFragment, VSM_START, "shadowmap_pars_fragment");
  const start = parsFragment.indexOf(VSM_START);
  const end = parsFragment.indexOf(VSM_END, start);
  if (end < 0) {
    throw new Error(
      `scene3d: shadow warp: three.js's VSM shadow test has no "${VSM_END}"`
    );
  }
  let vsm = parsFragment.slice(start, end);
  once(vsm, VSM_FRUSTUM, "VSM shadow test");
  VSM_DEPTHS.forEach((part) => once(vsm, part, "VSM shadow test"));
  once(vsm, VSM_FLOOR, "VSM shadow test");
  once(vsm, VSM_VARIANCE, "VSM shadow test");
  // (where the lamps have no coordinates, which this scene never draws, the
  // test is three's)
  vsm = vsm.replace(
    VSM_FRUSTUM,
    `${VSM_FRUSTUM}
      float shadowFar = 1.0;
      #if NUM_SPOT_LIGHT_COORDS > 0
        float shadowDepth = shadowWarp(vShadowHeight + ${SHADOW_LIFT.toFixed(
          4
        )});
      #else
        float shadowDepth = shadowCoord.z;
      #endif`
  );
  // A piece's top over the board, with the board within the blur round
  // its edge: the warp puts the board far below a raised top, and a little
  // of it raised the mean past the top's own height, so that VSM's test
  // took the top as lit there, a hard, stepped edge to a shadow that is
  // soft on the board (task 35). Taking the depths round it as of three
  // heights, the top's own, the board's (known: shadowWarp(0); or the
  // table's, 1, for what lies no higher than the frame, which the table
  // lies beside) and whatever covers it
  // (taken as far above, 0, which reads as little of it as can be), the
  // mean and spread give how much of the blur is lit: where VSM's bound is
  // lighter than that, that. With no board in the blur it is never darker
  // than VSM's (whose bound is then exact); with no cover, it is lit.
  vsm = vsm.replace(
    VSM_VARIANCE,
    `${VSM_VARIANCE}
      #if NUM_SPOT_LIGHT_COORDS > 0
        float farW = mix(
          1.0,
          shadowWarp(0.0),
          smoothstep(0.08, 0.15, vShadowHeight)
        );
        float farSecond = variance + mean * mean;
        float farShare = max(
          (farSecond - shadowDepth * mean)
            / (farW * max(farW - shadowDepth, 0.0001)),
          0.0
        );
        float nearShare = (mean - farShare * farW) / shadowDepth;
        shadowFar = clamp(nearShare + farShare, 0.0, 1.0);
      #endif`
  );
  vsm += "shadow = min( shadow, shadowFar );\n";
  VSM_DEPTHS.forEach((part) => {
    vsm = vsm.replace(part, part.replace("shadowCoord.z", "shadowDepth"));
  });
  // (three's floor on the spread, 1e−7, is for depths: here it is that at
  // the board and falls with the square of the surface's own warped
  // height, so that higher up, where the heights are all small numbers, a
  // covered surface still reads as covered)
  vsm = vsm.replace(
    VSM_FLOOR,
    `float shadowScale = shadowDepth * ${SHADOW_WARP_BOARD.toFixed(4)};
      variance = max( variance, 0.0000001 * shadowScale * shadowScale );`
  );

  depth.vertexShader = depth.vertexShader
    .replace(DEPTH_VARYING, `${DEPTH_VARYING}\nvarying float vShadowHeight;`)
    .replace(
      DEPTH_VERTEX_END,
      `${DEPTH_VERTEX_END}
      vec4 shadowWorld = vec4( transformed, 1.0 );
      #ifdef USE_BATCHING
        shadowWorld = batchingMatrix * shadowWorld;
      #endif
      #ifdef USE_INSTANCING
        shadowWorld = instanceMatrix * shadowWorld;
      #endif
      vShadowHeight = ( modelMatrix * shadowWorld ).y;`
    );
  depth.fragmentShader = depth.fragmentShader
    .replace(
      DEPTH_VARYING,
      `${DEPTH_VARYING}\nvarying float vShadowHeight;\n${SHADOW_WARP_GLSL}`
    )
    .replace(
      DEPTH_FRAGMENT_END,
      `${DEPTH_FRAGMENT_END}\ngl_FragDepth = shadowWarp( vShadowHeight );`
    );
  ShaderChunk.shadowmap_pars_vertex = parsVertex.replace(
    COORDS_VARYING,
    `${COORDS_VARYING}\nvarying float vShadowHeight;`
  );
  ShaderChunk.shadowmap_vertex = `${vertex}
    #if NUM_SPOT_LIGHT_COORDS > 0
      vShadowHeight = worldPosition.y;
    #endif`;
  ShaderChunk.shadowmap_pars_fragment =
    parsFragment
      .slice(0, start)
      .replace(
        COORDS_VARYING,
        `${COORDS_VARYING}\nvarying float vShadowHeight;`
      ) +
    vsm.replace(VSM_START, `${VSM_START}\n${SHADOW_WARP_GLSL}`) +
    parsFragment.slice(end);
}

// How many samples the VSM blur takes across its width: a texel apart or
// closer, so that a wide blur shows no bands, and never fewer than three.js's
// default for this rig (12)
const blurSamples = (radius) => Math.max(12, Math.ceil(2 * radius) + 1);
// How dark a cast shadow is: three.js's shadow intensity, the share of a
// lamp's light that a shadow takes away
export const SHADOW_STRENGTH = 1;

// The lamps' cone: its half-angle, which also sets the field of each lamp's
// shadow camera, and how far inside its edge the squares must lie, so that
// every square is in each lamp's full light (see updateLights)
const LAMP_ANGLE = 0.62;
const LAMP_EDGE = 0.02;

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
  const key = lookValue(look, "keyLamp", KEY_LAMP) / KEY_LAMP;
  const fill = lookValue(look, "fillLamps", FILL_LAMPS) / FILL_LAMPS;
  const lamps = (RIGS[rig] || RIGS.soft).reduce((sum, lamp) => {
    const d2 = lamp.dx * lamp.dx + lamp.dz * lamp.dz + lamp.height ** 2;
    const reach = (LIGHT_SCALE * lamp.height) / Math.pow(d2, 1.5);
    return sum + lamp.intensity * (lamp.full ? key : fill) * reach;
  }, 0);
  return (
    lamps +
    lookValue(look, "ambient", AMBIENT) +
    lookValue(look, "environment", 0) * ROOM_UP
  );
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
// shadowStrength, shadowRadius and lampSoftness), and give the
// environment's intensity (environment), which the level counts: see
// setLightLook. `shadowSamples`, for tests only, takes that many samples
// across the blur, in place of blurSamples's. `radiusScale` scales every
// lamp's blur (setShadowSize).
export function createLights(
  layout,
  {
    rig = "soft",
    shadowSize = 1024,
    radiusScale = 1,
    look = {},
    shadowSamples = null,
  } = {}
) {
  const group = new Group();
  group.userData.rig = rig;
  group.userData.samples = shadowSamples;
  group.userData.radiusScale = radiusScale;
  (RIGS[rig] || RIGS.soft).forEach((lamp) => {
    // No decay: see updateLights
    const light = new SpotLight(WHITE, 0, 0, LAMP_ANGLE, 1, 0);
    light.castShadow = true;
    // (none where the maps hold warped heights: the lift replaces it)
    light.shadow.bias = shadowsWarped() ? 0 : SHADOW_BIAS;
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
  group.children.forEach((light) => {
    if (light.userData.ambient) {
      // With what the environment no longer lights (see above)
      light.intensity =
        (value("ambient", AMBIENT) + value("environment", 0) * ROOM_UP) *
        normal;
      group.userData.ambient = value("ambient", AMBIENT);
    } else if (light.userData.lamp) {
      light.shadow.intensity = value("shadowStrength", SHADOW_STRENGTH);
      group.userData.softness = Math.min(
        value("shadowRadius", SHADOW_RADIUS),
        SHADOW_RADIUS_MAX
      );
      blurLamp(group, light);
      if (light.userData.power) {
        light.intensity = lampIntensity(group, light);
      }
    }
  });
}

// A lamp's blur: the softness in use (setLightLook's shadowRadius) times the
// group's radiusScale (setShadowSize), in texels of its map
const blurLamp = (group, light) => {
  const softness =
    group.userData.softness === undefined
      ? SHADOW_RADIUS
      : group.userData.softness;
  const radius = softness * (group.userData.radiusScale || 1);
  light.shadow.radius = radius;
  light.shadow.blurSamples = group.userData.samples || blurSamples(radius);
};

// Every lamp's shadow map size: the key lamp's `size`, the fill lamps' half
// of it (never under 256); and every lamp's blur `radiusScale` times the
// softness (setLightLook's shadowRadius, or `softness` when given), so that
// a larger map blurs as far across the board (tiers.js). A map of another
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
    blurLamp(group, light);
  });
}

// Each lamp's shadow map size, blur and whether its map is drawn when the
// shadows are (three.js's shadow.autoUpdate), the key lamp first
export const lampShadows = (group) =>
  group.children
    .filter((light) => light.userData.lamp)
    .map((light) => ({
      mapSize: light.shadow.mapSize.x,
      radius: light.shadow.radius,
      autoUpdate: light.shadow.autoUpdate,
    }));

// Freezes the fill lamps' maps (shadow.autoUpdate false) while `frozen`,
// and asks one redraw of each (needsUpdate) as they thaw; returns whether
// any thawed. The key lamp's are left alone. Never touches castShadow (a
// change of castShadow recompiles every lit program).
export function freezeLamps(group, frozen) {
  let thawed = false;
  group.children.forEach((light) => {
    const { lamp } = light.userData;
    if (!lamp || lamp.full) {
      return;
    }
    if (frozen) {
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
          light.shadow.radius / (group.userData.radiusScale || 1);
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
  LAMP_UNIFORMS.uLampHeight.value = H;
  group.children.forEach((light) => {
    const lamp = light.userData.lamp;
    if (!lamp) {
      return;
    }
    const position = lampPosition(lamp, H);
    light.position.set(...position);
    light.target.position.set(0, 0, 0);
    light.penumbra = Math.min(
      1,
      Math.max(0, 1 - (widestAngle(position, size) + LAMP_EDGE) / light.angle)
    );
    light.userData.power =
      LIGHT_SCALE / (lamp.dx * lamp.dx + lamp.dz * lamp.dz + lamp.height ** 2);
    light.intensity = lampIntensity(group, light);
    light.shadow.camera.near = nearFor(lamp, layout, raise);
    light.shadow.camera.far = SHADOW_FAR * H;
    light.shadow.camera.updateProjectionMatrix();
  });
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
