// Synthesized "clacks": the sounds of pieces landing. No recordings are used.
//
// A clack as a struck object actually sounds: not a few ringing tones but
// dozens of resonances crowded together, all set off at once and dying within
// a few milliseconds, the high ones soonest, followed by the piece chattering
// as it settles.
//
// A sound is described by a table of third-octave bands (how loud each is and
// how fast it dies) and a list of hits (when, and how loud).

export const SAMPLE_RATE = 44100;

function rng(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The tables are measured from a clack test: stone pieces set down on an oak
// table, and on each other. Each is [band Hz, level dB, ms to fall 20 dB],
// averaged over the impacts of its kind in the clip with the room's
// background taken out. What the clip shows a clack to be: a broad hump from
// 1 to 4 kHz, each band gone in about 10 ms, and three or four after-taps
// over the next 40 ms as the piece rocks flat. Piece on piece is brighter
// than piece on wood, and taps again almost at once.
//   hits: [milliseconds, dB]      contact: ms the surfaces press together
//
// Every number lives in voicing.json, the file the foley dashboard exports:
//   sounds: each base sound's table (`bands`, or `from` another sound's, a
//     step or more up the scale: the clip has no wall), its hits, contact
//     and gain; what it was measured as, `of` a piece's material `on` a
//     surface's; `clip` if it is from the phone clip; and `surfaceShare`,
//     how much of the surface is heard in it (0 to 1)
//   smash: a capstone flattening a wall: the capstone lands on it, and it
//     slaps flat `flattenTime` seconds later, as the 3D board's wall lies
//     flat that long after the capstone lands on it (scene3d/motion.js)
//   recording: the clip was recorded on a phone, whose microphone thins a
//     sound out: it hears little below a few hundred hertz and favors the
//     range speech needs. Played back as measured, a clack is tinny. This
//     puts back what the phone left out, as dB added to a band by its
//     measured frequency: `low`, how much body to restore at the bottom,
//     fading out above `lowHz`; `tilt`, dB per octave around 1 kHz, duller
//     when negative
//   bounce: how much softer the hits after the first are than it: `tilt`,
//     dB per octave above 500 Hz; `contact`, a multiplier on how long the
//     surfaces touch
//   materials: each material's numbers as the `piece` that lands and as the
//     `surface` struck. The measurement is of stone, on a phone: tuned by
//     ear since, stone is lower and rounder than it measured, as a heavy
//     piece is. The others are guesses at how the same pieces would differ.
//     Wood is softer, so duller and rounder. Metal is harder, so brighter
//     and sharper, but a small piece pressed against a board is damped by
//     it and can't ring: it lasts barely longer than stone. "none" (no
//     texture) is stone on a table under a tablecloth, a little duller,
//     shorter and quieter. Glass is higher than metal and brighter, ringing
//     a little longer than stone, with a harder contact than stone.
//       pitch: multiplier on every frequency; tilt: dB per octave, brighter
//       when positive; length: multiplier on every decay; contact:
//       multiplier on how long the surfaces touch; level: dB added to the
//       sound's own (none if absent)
//   pairs: a sound of its own for one meeting, "sound|piece|surface":
//     { bands, hits, contact, gain, clip }, used as it is
import DATA from "./voicing.json";

// What the phone left out of a band measured at `hz`, in dB
// (by the voicing in force: tuneVoicing)
const restored = (hz, recording = voicing.recording) =>
  recording.low / (1 + (hz / recording.lowHz) ** 2) +
  recording.tilt * Math.log2(hz / 1000);

const frozen = (value) => {
  if (value && typeof value === "object") {
    Object.values(value).forEach(frozen);
    Object.freeze(value);
  }
  return value;
};
export const VOICING = frozen(DATA);

// The same table a step or more up the scale, ringing for a different time:
// for the sounds the clip has no example of
const shifted = (bands, steps, length) =>
  bands.map((b, i) => [
    b[0],
    bands[Math.max(0, i - steps)][1] - (i < steps ? 6 * (steps - i) : 0),
    b[2] * length,
  ]);

/**
 * A base sound's table in `given`, a voicing: its own, or the one it is
 * made `from`
 */
export const tableOf = (given, name) => {
  const sound = given.sounds[name];
  const from = sound.from;
  return from
    ? shifted(given.sounds[from.sound].bands, from.steps, from.length)
    : sound.bands;
};

// A voicing's sounds as the synth uses them, each base sound with its own
// table, and the smash
export const soundsOf = (voicing) => {
  const sounds = {};
  Object.keys(voicing.sounds).forEach((name) => {
    const sound = voicing.sounds[name];
    const from = sound.from;
    sounds[name] = {
      ...sound,
      bands: from
        ? shifted(voicing.sounds[from.sound].bands, from.steps, from.length)
        : sound.bands,
    };
  });
  const smash = voicing.smash;
  sounds.smash = {
    parts: smash.parts.map((part) => ({
      ...part,
      at: part.at === undefined ? smash.flattenTime * 1000 : part.at,
    })),
    gain: smash.gain,
  };
  return sounds;
};

export const SOUNDS = soundsOf(VOICING);

// How long a wall a capstone flattens takes to fall flat, in seconds: the
// smash's slap comes this long after its knock
export const FLATTEN_TIME = VOICING.smash.flattenTime;

// Each material's numbers as the piece that lands
const piecesOf = (voicing) => {
  const materials = {};
  Object.keys(voicing.materials).forEach((name) => {
    materials[name] = voicing.materials[name].piece;
  });
  return materials;
};
export const MATERIALS = piecesOf(VOICING);

// The voicing in force and its sounds: the file's, unless the foley
// dashboard has given another (tuneVoicing)
let voicing = VOICING;
let sounds = SOUNDS;
export function tuneVoicing(given) {
  voicing = given || VOICING;
  sounds = given ? soundsOf(given) : SOUNDS;
}

// (as the voicing in force has it, which the foley dashboard may change:
// what the 3D board's wall falls by, scene3d/motion.js)
export const flattenTime = () => voicing.smash.flattenTime;

// A material's numbers as a piece, as the synth uses them
export const materialValues = (material) =>
  voicing.materials[material] && voicing.materials[material].piece;

// A sound of a pair's own takes no material's numbers
const AS_MADE = Object.freeze({ pitch: 1, tilt: 0, length: 1, contact: 1 });

/**
 * A base sound as a piece of `material` makes it landing on `surface`: its
 * table, hits, contact and gain, whether the phone clip's correction
 * applies, and the numbers the two materials make of it. A pair's own sound
 * where the voicing has one. With no surface, one the voicing does not
 * know, or the one the sound was measured on, the piece's numbers alone.
 * @param {string} name - a base sound (a key of SOUNDS other than "smash")
 * @param {string} material - of the piece that lands
 * @param {string} [surface] - the material of what it lands on
 */
export function voiceOf(name, material, surface) {
  return voiceIn(voicing, sounds, name, material, surface);
}

/**
 * As voiceOf, by `given`, a voicing, whether or not it is the one in force
 * (the foley dashboard's measuring, which tries voicings out). `table` is
 * soundsOf(given), where the caller has it.
 */
export function voiceIn(given, table, name, material, surface) {
  const voicing = given;
  const sound = (table || soundsOf(given))[name];
  const pair = surface && voicing.pairs[`${name}|${material}|${surface}`];
  if (pair) {
    return {
      bands: pair.bands,
      hits: pair.hits,
      contact: pair.contact,
      gain: pair.gain,
      clip: Boolean(pair.clip),
      numbers: AS_MADE,
    };
  }
  const piece =
    voicing.materials[material] && voicing.materials[material].piece;
  const voice = {
    bands: sound.bands,
    hits: sound.hits,
    contact: sound.contact,
    gain: sound.gain,
    clip: Boolean(sound.clip),
    numbers: piece,
  };
  const struck = surface && voicing.materials[surface];
  const measured = voicing.materials[sound.on];
  const share = sound.surfaceShare === undefined ? 1 : sound.surfaceShare;
  if (!struck || !measured || surface === sound.on || !share) {
    return voice;
  }
  // The surface's numbers count as they differ from those of the surface
  // the sound was measured on
  const on = struck.surface;
  const was = measured.surface;
  voice.numbers = {
    pitch: piece.pitch * (on.pitch / was.pitch) ** share,
    tilt: piece.tilt + share * (on.tilt - was.tilt),
    length: piece.length * (on.length / was.length) ** share,
    contact: piece.contact * (on.contact / was.contact) ** share,
    level: (piece.level || 0) + share * ((on.level || 0) - (was.level || 0)),
  };
  return voice;
}

/**
 * A base sound as a piece of `material` makes it on `surface` with the
 * voicing in force, as a pair's own sound: the two materials' numbers
 * worked into its table, contact and gain, so that it sounds nearly as it
 * did (each band's tilt is taken at its middle)
 */
export function soundAsMade(name, material, surface) {
  const voice = voiceOf(name, material, surface);
  const m = voice.numbers;
  const round = (value) => +value.toFixed(2);
  return {
    bands: voice.bands.map(([hz, db, ms]) => [
      round(hz * m.pitch),
      round(db + m.tilt * Math.log2((hz * m.pitch) / 1000)),
      round(ms * m.length),
    ]),
    hits: voice.hits.map((hit) => [...hit]),
    contact: round(voice.contact * m.contact),
    gain: round(voice.gain + (m.level || 0)),
    clip: voice.clip,
  };
}

// The most resonances a band gets, and the fewest
const DENSITY = 5;
const FILL = 3;

/**
 * The samples of a named sound, mono at SAMPLE_RATE.
 * @param {string} name - a key of SOUNDS
 * @param {Object} [options]
 * @param {number} [options.seed] - the same seed makes the same sound
 * @param {number} [options.pitch] - multiplies every frequency, on top of the
 *   material's own
 * @param {number} [options.level] - dB
 * @param {string} [options.material] - a key of MATERIALS
 * @param {Object} [options.numbers] - the material's numbers to use instead
 *   of its own (materialValues), whatever the surface
 * @param {string} [options.surface] - the material of what the piece lands
 *   on (a key of MATERIALS): a board's square, or the piece beneath. None,
 *   or one unknown, sounds as the sound was measured.
 * @param {string} [options.beneath] - for a smash, the material of what
 *   lies under the wall (`surface` is the wall's)
 * @param {number} [options.spread] - for a smash, how many times as long
 *   its wall takes to fall (the board's animations slowed down, 2, or sped
 *   up, 0.5): its later parts come that many times as late
 * @returns {Float32Array}
 */
export function synth(
  name,
  {
    seed = 1,
    pitch = 1,
    level = 0,
    material = "stone",
    numbers,
    surface,
    beneath,
    spread = 1,
  } = {}
) {
  const sound = sounds[name];
  const SR = SAMPLE_RATE;

  if (sound.parts) {
    // The first part is the piece landing on `surface`; the rest are that
    // surface, a piece itself, on what is beneath it. With no surface
    // known, every part is the landing piece's.
    const known = Boolean(surface && voicing.materials[surface]);
    const m = numbers || materialValues(material);
    const parts = sound.parts.map((p, i) => ({
      ...p,
      at: p.at * (spread > 0 ? spread : 1),
      data: synth(p.sound, {
        seed: seed + i * 7919,
        pitch,
        level: 0,
        material: known && i ? surface : material,
        numbers,
        surface: known ? (i ? beneath : surface) : undefined,
      }),
    }));
    const out = new Float32Array(
      Math.max(
        ...parts.map((p) => Math.round((p.at / 1000) * SR) + p.data.length)
      )
    );
    parts.forEach((p) => {
      const start = Math.round((p.at / 1000) * SR),
        g = 10 ** (p.db / 20);
      for (let i = 0; i < p.data.length; i++) out[start + i] += p.data[i] * g;
    });
    return finish(out, (sound.gain || 0) + level + (m.level || 0));
  }

  const voice = voiceOf(name, material, surface);
  return render(
    numbers
      ? {
          bands: sound.bands,
          hits: sound.hits,
          contact: sound.contact,
          gain: sound.gain,
          clip: Boolean(sound.clip),
          numbers,
        }
      : voice,
    { seed, pitch, level }
  );
}

/**
 * The samples of `voice`, a sound as voiceOf or voiceIn gives it (or any
 * { bands, hits, contact, gain, clip, numbers }, with the `recording`
 * correction of its voicing where that is not the one in force): what the
 * foley dashboard measures a recording against
 * @param {Object} voice
 * @param {{seed?: number, pitch?: number, level?: number}} [options]
 * @returns {Float32Array}
 */
export const synthVoice = (voice, { seed = 1, pitch = 1, level = 0 } = {}) =>
  render(voice, { seed, pitch, level });

function render(voice, { seed, pitch, level }) {
  const SR = SAMPLE_RATE;
  const { bands, hits, contact, gain, clip } = voice;
  const m = voice.numbers;
  const rand = rng(seed);
  const freq = pitch * m.pitch;
  const longest = Math.max(...bands.map((b) => b[2])) * m.length;
  const lastHit = Math.max(...hits.map((h) => h[0]));
  const out = new Float32Array(
    Math.ceil(((lastHit * 1.2 + longest * 4) / 1000 + 0.01) * SR)
  );

  const firstAttack = Math.max(0.02, (contact ?? 0.6) * m.contact) / 3000; // seconds
  // The hits after the first are softer than it, by the voicing's `bounce`
  // { tilt, contact }: `tilt` dB an octave above 500 Hz, and a contact
  // `contact` times as long. A piece settling touches down far slower than
  // it landed, so it has less of the click in it; struck as hard each time,
  // the bounces of so short a sound are heard as a crackle.
  const bounce = voicing.bounce || {};
  const ring = (start, f, amp, t20, attack) => {
    if (f > SR * 0.45 || amp < 1e-4) return;
    const tau = ((t20 * m.length) / 1000 / Math.LN10) * (0.7 + rand() * 0.6); // seconds to fall by e
    // Every resonance starts from rest, as a struck object does: starting
    // mid-swing would add a click that isn't in the sound
    const w = (2 * Math.PI * f) / SR,
      phase = rand() < 0.5 ? 0 : Math.PI,
      k = Math.exp(-1 / (tau * SR));
    const n = Math.min(
      out.length - start,
      Math.ceil((tau * 9 + attack * 3) * SR)
    );
    // Contact isn't instant: the two surfaces press together for a moment,
    // so each resonance swells before it dies. A longer contact (softer
    // material, heavier piece) gives a rounder, duller sound.
    const ka = Math.exp(-1 / (attack * SR));
    let env = amp,
      rise = 1;
    for (let i = 0; i < n; i++) {
      const swell = 1 - rise;
      out[start + i] += env * swell * swell * Math.sin(w * i + phase);
      env *= k;
      rise *= ka;
    }
  };

  hits.forEach(([ms, db], h) => {
    const start = Math.round(
      ((ms * (h ? 0.85 + rand() * 0.3 : 1)) / 1000) * SR
    );
    const hit = 10 ** (db / 20);
    const attack = firstAttack * (h ? bounce.contact || 1 : 1);
    const soften = (f) =>
      h && bounce.tilt ? Math.min(0, bounce.tilt * Math.log2(f / 500)) : 0;
    bands.forEach(([f0, bandLevel, t20]) => {
      // A real impact sets off so many resonances that its spectrum is
      // nearly continuous. One tone per band leaves peaks and valleys the
      // ear takes for pitch, so each band gets several, spread evenly
      // across it; a band that rings on gets more.
      // (EXPERIMENT, foley-dashboard: a voicing may ask for more, as
      // `density: { most, fewest }`, to hear whether the few a band gets
      // are what sounds grainy. The file has none, and sounds as it did.)
      const density = voicing.density || {};
      const count = Math.max(
        density.fewest || FILL,
        Math.min(density.most || DENSITY, Math.round((t20 * m.length) / 12))
      );
      for (let i = 0; i < count; i++) {
        const f = f0 * 2 ** (((i + rand()) / count - 0.5) / 3) * freq;
        // A band's level is its share of the energy, so a resonance that
        // dies sooner starts louder to carry the same amount
        ring(
          start,
          f,
          (hit *
            10 **
              ((bandLevel +
                (clip ? restored(f0, voice.recording) : 0) +
                m.tilt * Math.log2(f / 1000) +
                soften(f)) /
                20) *
            (0.6 + rand() * 0.8)) /
            Math.sqrt(t20 * m.length * count),
          t20,
          attack
        );
      }
    });
  });
  return finish(out, (gain || 0) + level + (m.level || 0));
}

// Normalize to a fixed peak, then apply the level
function finish(out, db) {
  for (let i = 0; i < 8 && i < out.length; i++) out[i] *= i / 8; // no step at the very start
  let peak = 1e-9;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  const g = (0.8 / peak) * 10 ** (db / 20);
  for (let i = 0; i < out.length; i++) out[i] *= g;
  return out;
}
