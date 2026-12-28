import { SAMPLE_RATE, SOUNDS, synth, tuneVoicing } from "./clack";
import { soundWorker, synthInWorker, voiceWorker } from "../workers/sound";

// A request made while this many landings are still to come is dropped
const MAX_PENDING = 8;
// How long to wait for a suspended context to start, in ms
const RESUME_TIMEOUT = 250;
const HISTORY_LENGTH = 50;
// How many of each sound, in each material, are kept made and ready to play
const POOL_SIZE = 2;
// The longest a refill waits for the page to be idle, in ms
const IDLE_TIMEOUT = 1000;
// A sound not made ahead is made in the worker only when there is time for
// the worker to make it, and for it to be made here after all should the
// worker be late: else it is made here at once, while it is asked for, as
// it always was. The time to make it here is kept aside for that, twice
// over and at least MIN_MARGIN seconds, and TIMER_SLACK seconds more for the
// rest of the move's work (its commit, Vue, the board), which holds the
// main thread after the sound is asked for.
const MIN_MARGIN = 0.06;
const TIMER_SLACK = 0.05;
// Before any sound has been timed, making one is taken to take this long,
// in seconds (so the worker is then asked only with 0.29 s and more to spare)
const UNMEASURED = 0.08;
// A sound ready to start only after its start time has passed by more than
// this, in seconds (about two of the audio thread's 128-sample blocks), is
// dropped: a landing's sound never plays late. Where the context's clock
// moves once per audio callback (10 to 20 ms on some systems), it can trail
// the sound being played, and a start that passes may still be that late.
const LATE_TOLERANCE = 0.005;
// A sound due to start within this many seconds is left where it is when
// its landing is retimed: the audio thread may have it under way already
const RETIME_MARGIN = 0.01;
// Where, in seconds from now, a sound being made is put while it is
// suspended: far past any landing
const SUSPEND_FAR = 3600;

const defaultFactory = () => new AudioContext({ sampleRate: SAMPLE_RATE });

let factory = defaultFactory;
let master = null;
let unavailable = false;
let seed = 0;
// Start times, on the context's clock, of the landings that may still be ahead
let pending = [];
// The sounds started ahead of their time, which may still be ahead, each
// { context, samples, node, start, request }: what retime and hold move
let upcoming = [];
// The sounds being made, still to start, each { start, request,
// move(start), cancel() }
const making = new Set();
// The plays held (play's `held`), each { seq, requests, volume, context,
// asked (on the context's clock), claimed }, and the timer that releases
// those not claimed
let held = [];
let heldTimer = null;
// The landings suspend has held and resume or dropSuspended not yet taken (each
// suspend's list), which retime moves with the rest
const suspendedNow = new Set();
// Landings waiting for a suspended context to start, each until the time, on
// performance.now()'s clock, it would be too late to play
let waiting = [];
// Sounds made ahead of need, by name and by the materials that meet (the
// piece's, and where given what it lands on and what is beneath that). Making one takes 10 to 40
// ms, too long to do on the main thread while a move is being made: they are
// made in a worker (workers/sound.js), one at a time so that a sound wanted
// now waits behind one of them at most, or in idle time where there is no
// worker.
let pools = new Map();
let refilling = false;
// Counts the changes that make a sound made ahead, but not yet back from the
// worker, unwanted: numbers changed, or a new context
let epoch = 0;
// How long making a sound takes, in seconds, by name and material: `here`
// on the main thread, `worker` in the worker. Each rises at once with a
// slower sound and falls back slowly.
const timing = { here: new Map(), worker: new Map() };
// The time, in seconds, the sounds asked of the worker and not yet back are
// expected to take
let queued = 0;
// The timers of sounds to be made here should the worker's come too late
const fallbacks = new Set();
// No sound is made ahead before this time, on performance.now()'s clock: the
// sound tuning panel's sliders are still moving
let quietUntil = 0;
// Who is told of each sound asked for (onPlay)
const hearers = new Set();
// Whether every landing of a kind sounds the same (the foley dashboard's
// "hold seed"), with this seed and no wander in pitch or level
let oneSeed = false;
const HELD_SEED = 3;
// How many times as long a smash's wall takes to fall (player.spread)
let spread = 1;

export const player = {
  context: null,
  // Each request played: { name, material, at (s after it was asked),
  // played, seq (play's count when it was asked), start (on the context's
  // clock, once scheduled, moved with it) }
  history: [],
  // How many times play has been asked (hold picks sounds by it)
  played: 0,
  // How many sounds have been made, and where: `here` on the main thread
  // (`late` of them because the worker's wouldn't have come in time),
  // `worker` in the worker (those kept or played); and how many were
  // `dropped` because they were ready only after their time
  made: { here: 0, late: 0, worker: 0, dropped: 0 },

  /**
   * Sound each of the given sounds, `gap` seconds apart, after `delay` seconds.
   * @param {{name: string, material?: string, surface?: string,
   *   beneath?: string}[]} sounds each with the material of its piece, of
   *   what it lands on, and (a smash) of what lies under that
   * `held`: not scheduled until a change of the pieces claims the play
   * (claim) and releases it, or until the next tick: the 3D board may make
   * its move wait, and its landings with it (BoardScene).
   * @param {{delay?: number, gap?: number, volume?: number, held?: boolean}} [options]
   */
  play(sounds, { delay = 0, gap = 0, volume = 1, held: hold = false } = {}) {
    // (one there is no such sound for is reported, and not played)
    const unknown = sounds.filter(({ name }) => !SOUNDS[name]);
    if (unknown.length) {
      console.error(
        new Error(
          `No sound ${unknown.map(({ name }) => `"${name}"`).join(", ")}`
        )
      );
      sounds = sounds.filter(({ name }) => SOUNDS[name]);
    }
    const seq = ++player.played;
    const requests = sounds.map(
      ({ name, material = "stone", surface, beneath }, i) => ({
        name,
        material,
        surface,
        beneath,
        at: delay + i * gap,
        played: false,
        seq,
      })
    );
    player.history.push(...requests);
    player.history.splice(0, player.history.length - HISTORY_LENGTH);
    hearers.forEach((hearer) => hearer(requests));

    const context = getContext();
    if (!context) {
      return;
    }

    const now = context.currentTime;
    pending = pending.filter((time) => time > now);
    const asked = performance.now();
    waiting = waiting.filter((landing) => landing.until > asked);
    if (pending.length + waiting.length >= MAX_PENDING) {
      return;
    }

    if (context.state === "running") {
      if (hold) {
        held.push({
          seq,
          requests,
          volume,
          context,
          asked: now,
          claimed: false,
        });
        if (heldTimer === null) heldTimer = setTimeout(releaseUnclaimed, 0);
        return;
      }
      schedule(context, requests, 0, volume);
      return;
    }

    // Audio only starts after the person has touched the page. A move made
    // before then is not heard, and is never played late.
    const landings = requests.map(() => ({ until: asked + RESUME_TIMEOUT }));
    waiting.push(...landings);
    const stopWaiting = () => {
      waiting = waiting.filter((landing) => !landings.includes(landing));
    };
    Promise.resolve(context.resume())
      .then(() => {
        stopWaiting();
        const waited = performance.now() - asked;
        if (waited <= RESUME_TIMEOUT && context === player.context) {
          schedule(context, requests, waited / 1000, volume);
        }
      })
      .catch(stopWaiting);
  },

  /**
   * Every landing still to come comes `stretch` times as far from now (the
   * 3D board's clock has slowed down, 2, or sped up, 0.5): the sounds of
   * those landings, scheduled or still being made, move with them. A sound
   * already playing, or about to, stays.
   * @param {number} stretch
   */
  retime(stretch) {
    const context = player.context;
    if (!context || !(stretch > 0) || stretch === 1) {
      return;
    }
    const now = context.currentTime;
    const due = now + RETIME_MARGIN;
    const moved = (time) => (time > due ? now + (time - now) * stretch : time);
    pending = pending.map(moved);
    // (held: one claimed waits for its move, whose whole way is retimed; one
    // not claimed yet, from now on its way)
    held.forEach((play) =>
      play.requests.forEach((request) => {
        request.at = play.claimed
          ? request.at * stretch
          : now - play.asked + (play.asked + request.at - now) * stretch;
      })
    );
    upcoming = upcoming.filter((sound) => sound.start > now);
    upcoming.forEach((sound) => {
      if (
        sound.start <= due ||
        sound.context !== context ||
        typeof sound.node.stop !== "function"
      ) {
        return;
      }
      // Never heard where it was: started again where its landing is now
      sound.node.stop();
      sound.start = moved(sound.start);
      if (sound.request) sound.request.start = sound.start;
      sound.node = source(context, sound.samples);
      sound.node.start(sound.start);
    });
    making.forEach((sound) => {
      if (sound.start > due) {
        sound.move(moved(sound.start));
        if (sound.request) sound.request.start = sound.start;
      }
    });
    // (suspended: as far ahead as they were, at the new speed)
    suspendedNow.forEach((suspended) => {
      suspended.forEach((entry) => (entry.left *= stretch));
      suspended.setBack *= stretch;
    });
  },

  /**
   * The plays held (play's `held`) numbered after `after` up to `upTo`
   * (`played` then), taken for a change of the pieces: release or drop them
   * then; any not taken is released on the next tick, as it was asked.
   * @param {{after: number, upTo: number}} plays
   * @returns {object[]} what release and drop take
   */
  claim({ after, upTo }) {
    const claimed = held.filter(
      (play) => !play.claimed && play.seq > after && play.seq <= upTo
    );
    claimed.forEach((play) => (play.claimed = true));
    return claimed;
  },

  /**
   * The held plays `plays` (claim's) sound: as they were asked, or, `late`,
   * as long after now as they were asked for after their play (their move
   * starts now)
   * @param {object[]} plays
   * @param {{late?: boolean}} [options]
   */
  release(plays, { late = false } = {}) {
    plays.forEach((play) => {
      if (!held.includes(play)) return;
      held = held.filter((other) => other !== play);
      const context = player.context;
      if (context !== play.context) return;
      const now = context.currentTime;
      pending = pending.filter((time) => time > now);
      if (pending.length + waiting.length >= MAX_PENDING) return;
      schedule(
        context,
        play.requests,
        late ? 0 : now - play.asked,
        play.volume
      );
    });
  },

  /**
   * The held plays `plays` (claim's), or every one with null, are never
   * heard: their move was not seen (the 3D board left, or its context lost)
   * @param {object[]|null} plays
   */
  drop(plays = null) {
    held = plays ? held.filter((play) => !plays.includes(play)) : [];
  },

  /**
   * Every landing still ahead waits, unheard, until resume: the 3D board's
   * clock stands still (a frame held while programs are made, or a move's
   * own work), and its pieces in the air with it, `setBack` seconds behind
   * where it was. A landing asked for meanwhile waits with them, from the
   * clock as it stands.
   * @param {number} [setBack]
   * @returns {object[]} what resume takes
   */
  suspend(setBack = 0) {
    const suspended = [];
    suspended.setBack = setBack;
    suspendedNow.add(suspended);
    const context = player.context;
    if (!context) return suspended;
    const now = context.currentTime;
    const due = now + RETIME_MARGIN;
    upcoming = upcoming.filter((sound) => {
      if (
        sound.start <= due ||
        sound.context !== context ||
        typeof sound.node.stop !== "function"
      ) {
        return true;
      }
      sound.node.stop();
      suspended.push({ sound, left: sound.start - now, context });
      return false;
    });
    making.forEach((slot) => {
      if (slot.start <= due) return;
      suspended.push({ slot, left: slot.start - now, context });
      slot.move(now + SUSPEND_FAR);
    });
    return suspended;
  },

  /**
   * The landings `suspend` held sound as long from now as they were from
   * then, and `back` seconds more: the clock goes on (from that much before
   * where it stood still)
   * @param {object[]} suspended
   * @param {number} [back]
   */
  resume(suspended, back = 0) {
    suspendedNow.delete(suspended);
    const context = player.context;
    suspended.forEach(({ sound, slot, left, context: was }) => {
      if (was !== context) return;
      const start = context.currentTime + left + back;
      if (slot) {
        if (slot.request) slot.request.start = start;
        if (making.has(slot)) {
          slot.move(start);
          return;
        }
        // (made meanwhile: started then, where it was put; started again)
        upcoming.forEach((up) => {
          if (!slot.request || up.request !== slot.request) return;
          up.node.stop();
          up.start = start;
          up.node = source(context, up.samples);
          up.node.start(start);
        });
        return;
      }
      if (sound.request) sound.request.start = start;
      sound.start = start;
      sound.node = source(context, sound.samples);
      sound.node.start(start);
      upcoming.push(sound);
    });
  },

  /**
   * The landings `suspend` held are never heard: their pieces were put down
   * unseen (the 3D board left, its context lost, or let go)
   * @param {object[]} suspended
   */
  dropSuspended(suspended) {
    suspendedNow.delete(suspended);
    suspended.forEach(({ slot }) => {
      // (a sound started ahead was stopped as it was suspended)
      if (!slot) return;
      if (making.has(slot)) {
        slot.cancel();
        return;
      }
      // (made meanwhile: started where it was put, far off; stopped)
      upcoming = upcoming.filter((up) => {
        if (!slot.request || up.request !== slot.request) return true;
        up.node.stop();
        return false;
      });
    });
  },

  /**
   * Make each sound in the given material ahead of need, in idle time. Makes
   * no context.
   */
  prime(material = "stone") {
    Object.keys(SOUNDS).forEach((name) => poolOf({ name, material }));
    refill();
  },

  /**
   * Make ahead of need, in idle time, each sound the looks in use can make
   * (sound/surfaces.js's looksInUse), and keep no longer those of looks no
   * longer in use: a flat or a wall of `flats`, or a capstone of `caps`, on
   * a square of `boards` or on a flat of `flats`; and a capstone of `caps`
   * flattening a wall of `flats` on either. Makes no context.
   * @param {{flats: string[], caps: string[], boards: string[]}} looks
   */
  primeLooks({ flats = [], caps = [], boards = [] } = {}) {
    const wanted = [];
    const pieces = [
      ["flat", flats],
      ["wall", flats],
      ["cap", caps],
    ];
    pieces.forEach(([name, materials]) =>
      materials.forEach((material) => {
        boards.forEach((surface) => wanted.push({ name, material, surface }));
        flats.forEach((surface) =>
          wanted.push({ name: name + "Stack", material, surface })
        );
      })
    );
    caps.forEach((material) =>
      flats.forEach((surface) =>
        [...boards, ...flats].forEach((beneath) =>
          wanted.push({ name: "smash", material, surface, beneath })
        )
      )
    );
    const keys = new Set(wanted.map(keyOf));
    pools.forEach((pool, key) => {
      if (pool.looks && !keys.has(key)) pools.delete(key);
    });
    wanted.forEach((sound) => (poolOf(sound).looks = true));
    refill();
  },

  /**
   * Drop the sounds made ahead in the given materials (all with null), whose
   * numbers have changed, and make them again in idle time once `wait` ms
   * have passed with no other change. Until then, any played is made then.
   */
  forget(materials = null, { wait = 0 } = {}) {
    pools.forEach((pool) => {
      if (
        !materials ||
        [pool.material, pool.surface, pool.beneath].some((material) =>
          materials.includes(material)
        )
      ) {
        pool.samples = [];
      }
    });
    epoch++;
    quietUntil = Math.max(quietUntil, performance.now() + wait);
    refill();
  },

  /**
   * Make every sound with `voicing`, a whole one as voicing.json is (the
   * foley dashboard's), or the file's own with null, here and in the
   * worker: those made ahead are dropped, and made again once `wait` ms
   * have passed with no other change
   */
  tuneVoicing(voicing, { wait = 0 } = {}) {
    tuneVoicing(voicing);
    voiceWorker(voicing);
    player.forget(null, { wait });
  },

  /**
   * The board's animations take `stretch` times as long from now on (slow
   * motion over Animation Speed): a smash's slap comes that many times as
   * long after its knock, as its wall falls. Those made ahead are dropped.
   */
  spread(stretch) {
    const next = stretch > 0 ? stretch : 1;
    if (next === spread) return;
    spread = next;
    pools.forEach((pool) => {
      if (SOUNDS[pool.name] && SOUNDS[pool.name].parts) pool.samples = [];
    });
    epoch++;
    refill();
  },

  /**
   * Calls `hearer` with the sounds asked for, each time any are (the
   * foley dashboard's, which follows the moves made). Returns what stops
   * that.
   */
  onPlay(hearer) {
    hearers.add(hearer);
    return () => hearers.delete(hearer);
  },

  /**
   * Make every landing of a kind sound the same from now on, or each its
   * own again: so that a change to its numbers is heard against the same
   * sound (the foley dashboard's)
   */
  hold(on) {
    if (oneSeed !== Boolean(on)) {
      oneSeed = Boolean(on);
      player.forget(null);
    }
  },

  /**
   * The samples of `synth(name, options)`, made in the worker as soon as it
   * can, or here where there is no worker
   * @returns {Promise<Float32Array>}
   */
  makeSound(name, options) {
    return soon({ name, options });
  },

  /**
   * Make each of the given sounds, as makeSound, and play them as
   * playSamples does: the sound tuning panel's auditions. The context is
   * started now, while the click that asks is being handled.
   * @param {{name: string, options: Object}[]} list
   * @param {{gap?: number, volume?: number}} [options]
   */
  playSounds(list, options) {
    player.unlock();
    Promise.all(list.map(soon))
      .then((samples) => player.playSamples(samples, options))
      .catch((error) => console.error(error));
  },

  /**
   * Play the given samples now, `gap` seconds apart, whatever the app's
   * sound setting: the sound tuning panel's auditions
   * @param {Float32Array[]} list
   * @param {{gap?: number, volume?: number}} [options]
   */
  playSamples(list, { gap = 0, volume = 1 } = {}) {
    const context = getContext();
    if (!context) {
      return;
    }
    const start = () => {
      master.gain.value = volume;
      const now = context.currentTime + 0.02;
      list.forEach((samples, i) =>
        source(context, samples).start(now + i * gap)
      );
    };
    if (context.state === "running") {
      start();
    } else {
      Promise.resolve(context.resume())
        .then(start)
        .catch(() => {});
    }
  },

  /**
   * How many of a sound, in a material (and on a surface, with what is
   * beneath it, where given), are made and ready to play
   */
  ready(name, material = "stone", surface, beneath) {
    const pool = pools.get(keyOf({ name, material, surface, beneath }));
    return pool ? pool.samples.length : 0;
  },

  /**
   * Make the context and start it, if it isn't running. Browsers that start
   * audio only while a gesture is being handled need this called then.
   */
  unlock() {
    const context = getContext();
    if (!context || context.state === "running") {
      return;
    }
    try {
      Promise.resolve(context.resume()).catch(() => {});
    } catch (error) {
      // Nothing to do: the next gesture tries again
    }
  },

  /**
   * Replace the way the context is made, or restore the default with null.
   * The current context is closed and forgotten, as are the sounds made
   * ahead, so that a test starts from nothing.
   */
  setContextFactory(newFactory) {
    const old = player.context;
    factory = newFactory || defaultFactory;
    player.context = null;
    master = null;
    unavailable = false;
    pending = [];
    upcoming = [];
    making.clear();
    waiting = [];
    held = [];
    clearTimeout(heldTimer);
    heldTimer = null;
    suspendedNow.clear();
    pools = new Map();
    epoch++;
    quietUntil = 0;
    fallbacks.forEach(clearTimeout);
    fallbacks.clear();
    if (old && typeof old.close === "function") {
      Promise.resolve(old.close()).catch(() => {});
    }
  },
};

// The held plays no change of the pieces claimed: as they were asked
function releaseUnclaimed() {
  heldTimer = null;
  player.release(held.filter((play) => !play.claimed));
}

function getContext() {
  if (player.context || unavailable) {
    return player.context;
  }
  try {
    const context = factory();
    master = context.createGain();
    master.connect(context.destination);
    player.context = context;
  } catch (error) {
    unavailable = true;
  }
  return player.context;
}

// What tells one sound's pool, and the time it takes to make, from
// another's: its name and the materials that meet in it
const keyOf = ({ name, material, surface, beneath }) =>
  [name, material, surface || "", beneath || ""].join("|");

// The pool of a sound in its materials, which is kept full from now on
function poolOf({ name, material, surface, beneath }) {
  const key = keyOf({ name, material, surface, beneath });
  if (!pools.has(key)) {
    pools.set(key, { name, material, surface, beneath, samples: [] });
  }
  return pools.get(key);
}

// Each sound is made with its own seed and its own wander in pitch and level,
// and is played once, so no two landings are alike
const recipe = ({ name, material, surface, beneath }) => ({
  name,
  options: {
    seed: oneSeed ? HELD_SEED : ++seed,
    pitch: oneSeed ? 1 : 0.94 + Math.random() * 0.12,
    level: oneSeed ? 0 : (Math.random() * 2 - 1) * 1.8,
    material,
    surface,
    beneath,
    // (a smash's wall falls as fast as the board's animations run)
    ...(SOUNDS[name] && SOUNDS[name].parts && spread !== 1 && { spread }),
  },
});

// The key of a sound to be made (recipe's, or an audition's)
const keyOfSound = ({ name, options }) => keyOf({ name, ...options });

function measure(where, key, seconds) {
  const map = timing[where];
  const last = map.get(key);
  map.set(
    key,
    last === undefined ? seconds : Math.max(seconds, last * 0.8 + seconds * 0.2)
  );
}

// How long a sound is expected to take to make, in seconds: as timed, or as
// the slowest timed, or null before any is
function expected(where, key) {
  const map = timing[where];
  if (map.has(key)) {
    return map.get(key);
  }
  return map.size ? Math.max(...map.values()) : null;
}

// A sound made now, on the main thread
function makeHere({ name, options }) {
  player.made.here++;
  const begun = performance.now();
  const samples = synth(name, options);
  measure(
    "here",
    keyOfSound({ name, options }),
    (performance.now() - begun) / 1000
  );
  return samples;
}

// A sound made in the worker
function makeThere({ name, options }) {
  const key = keyOfSound({ name, options });
  const cost = expected("worker", key) || expected("here", key) || UNMEASURED;
  queued += cost;
  const settle = () => {
    queued = Math.max(0, queued - cost);
  };
  return synthInWorker(name, options, cost * 1000).then(
    ({ samples, ms }) => {
      settle();
      if (ms >= 0) {
        measure("worker", key, ms / 1000);
      }
      return samples;
    },
    (error) => {
      settle();
      throw error;
    }
  );
}

// A sound made in the worker, or here if it can't be
const soon = (sound) =>
  makeThere(sound).then(
    (samples) => {
      player.made.worker++;
      return samples;
    },
    () => makeHere(sound)
  );

// A sound made ahead, if there is one
function take(sound) {
  const samples = poolOf(sound).samples.shift();
  refill();
  return samples;
}

const whenIdle = (callback) =>
  typeof requestIdleCallback === "function"
    ? requestIdleCallback(callback, { timeout: IDLE_TIMEOUT })
    : setTimeout(callback, 0);

// Make one sound at a time, in the worker or else in each idle moment, until
// every pool is full again
function refill() {
  if (refilling) {
    return;
  }
  refilling = true;
  // A failure leaves the pools as they are until the next refill
  const safely = () => {
    try {
      refillOne();
    } catch (error) {
      refilling = false;
      console.error(error);
    }
  };
  whenIdle(safely);
  function refillOne() {
    const quiet = quietUntil - performance.now();
    if (quiet > 0) {
      setTimeout(() => whenIdle(safely), quiet);
      return;
    }
    const pool = [...pools.values()].find(
      ({ samples }) => samples.length < POOL_SIZE
    );
    if (!pool) {
      refilling = false;
      return;
    }
    const sound = recipe(pool);
    if (!soundWorker()) {
      pool.samples.push(makeHere(sound));
      whenIdle(safely);
      return;
    }
    // Kept only if nothing has made it unwanted while it was being made
    const asked = epoch;
    makeThere(sound).then(
      (samples) => {
        if (asked === epoch) {
          player.made.worker++;
          pool.samples.push(samples);
        }
        safely();
      },
      () => whenIdle(safely)
    );
  }
}

// A source of `samples`, connected to the master gain
function source(context, samples) {
  const buffer = context.createBuffer(1, samples.length, SAMPLE_RATE);
  buffer.copyToChannel(samples, 0);
  const node = context.createBufferSource();
  node.buffer = buffer;
  node.connect(master);
  return node;
}

// Starts `samples` at `start`, where retime can find it while it is ahead
// (`request`, the history's, as asked)
function startAt(context, samples, start, request = null) {
  const node = source(context, samples);
  node.start(start);
  const now = context.currentTime;
  upcoming = upcoming.filter((sound) => sound.start > now);
  if (start > now) {
    upcoming.push({ context, samples, node, start, request });
  }
}

// The landings suspend holds now (its latest list, not yet resumed or
// dropped), or null
function suspension() {
  let last = null;
  suspendedNow.forEach((suspended) => (last = suspended));
  return last;
}

// A landing scheduled while the 3D board's clock stands still (`suspended`,
// suspend's) waits with the rest: its piece sets off from the clock as it
// stands, `setBack` behind where the landings held were timed from
function holdWith(suspended, context, request) {
  const now = context.currentTime;
  const due = now + RETIME_MARGIN;
  const left = (start) => start - now - suspended.setBack;
  upcoming = upcoming.filter((sound) => {
    if (
      sound.request !== request ||
      sound.start <= due ||
      typeof sound.node.stop !== "function"
    ) {
      return true;
    }
    sound.node.stop();
    suspended.push({ sound, left: left(sound.start), context });
    return false;
  });
  making.forEach((slot) => {
    if (slot.request !== request || slot.start <= due) return;
    suspended.push({ slot, left: left(slot.start), context });
    slot.move(now + SUSPEND_FAR);
  });
}

function schedule(context, requests, elapsed, volume) {
  master.gain.value = volume;
  const suspended = suspension();
  for (const request of requests) {
    const ahead = Math.max(0, request.at - elapsed);
    const start = context.currentTime + ahead;
    const samples = take(request);
    request.start = start;
    if (samples) {
      startAt(context, samples, start, request);
    } else {
      makeInTime(context, recipe(request), start, ahead, request);
    }
    if (suspended) holdWith(suspended, context, request);
    pending.push(start);
    request.played = true;
  }
}

// A sound not made ahead, to start at `start`, `ahead` seconds from now. It
// is made here at once, as it always was, unless the worker can make it with
// time to spare (see MIN_MARGIN). Then a timer makes it here after all if
// the worker's hasn't come by the time that takes; if the timer itself comes
// too late for that (the main thread was held), the sound is left to the
// worker's. It plays once whichever way, at `start`, and is dropped if it is
// ready only after that.
function makeInTime(context, sound, start, ahead, request = null) {
  const key = keyOfSound(sound);
  const here = expected("here", key) || expected("worker", key);
  const there = expected("worker", key) || here;
  const margin = Math.max(MIN_MARGIN, 2 * (here || UNMEASURED)) + TIMER_SLACK;
  const needs = queued + (there || UNMEASURED) + margin;
  // A hidden page's timers are held back, by seconds: its sound is made now,
  // in time, rather than risk playing it late or dropping it, and there is
  // nothing on screen for the work to hold up
  const hidden = typeof document !== "undefined" && document.hidden;
  if (hidden || ahead < needs || !soundWorker()) {
    // (a failure is reported, never thrown: this can run in a timer, or in
    // a move's commit)
    let samples;
    try {
      samples = makeHere(sound);
    } catch (error) {
      console.error(error);
      return;
    }
    startAt(context, samples, start, request);
    return;
  }
  let done = false;
  // Its start, which retime may move, and with it the fallback's timer
  const slot = {
    start,
    request,
    move(next) {
      slot.start = next;
      clearTimeout(timer);
      fallbacks.delete(timer);
      const left = next - context.currentTime;
      timer = setTimeout(fallback, Math.max(0, left - margin) * 1000);
      fallbacks.add(timer);
    },
  };
  const finish = () => {
    done = true;
    clearTimeout(timer);
    fallbacks.delete(timer);
    making.delete(slot);
  };
  // (never heard: player.dropSuspended's)
  slot.cancel = finish;
  // Whether the sound is still wanted: not if its context is gone, nor if
  // its time has passed, when it is dropped
  const wanted = () => {
    if (context !== player.context) {
      return false;
    }
    if (context.currentTime > slot.start + LATE_TOLERANCE) {
      player.made.dropped++;
      return false;
    }
    return true;
  };
  const play = (samples) => {
    if (!wanted()) return;
    // Outside the move's commit now, but reported as a failure there is
    // (boot/sound.js): logged, never thrown
    try {
      startAt(context, samples, slot.start, slot.request);
    } catch (error) {
      console.error(error);
    }
  };
  const fromWorker = (samples) => {
    if (done) return;
    finish();
    if (!wanted()) return;
    player.made.worker++;
    play(samples);
  };
  // The worker failed: made here, if there is still time
  const instead = () => {
    if (done) return;
    finish();
    if (!wanted()) return;
    player.made.late++;
    let samples;
    try {
      samples = makeHere(sound);
    } catch (error) {
      console.error(error);
      return;
    }
    play(samples);
  };
  // The worker is late: made here, unless there is no longer the time to,
  // when the worker's is waited for (a failure comes to `instead` in the
  // end: the worker is given up when it stops answering). A retime that
  // moves the start sets this timer again.
  const fallback = () => {
    if (done) return;
    const now = context.currentTime;
    const takes =
      expected("here", key) || expected("worker", key) || UNMEASURED;
    if (
      context === player.context &&
      now <= slot.start + LATE_TOLERANCE &&
      now + takes > slot.start + LATE_TOLERANCE
    ) {
      clearTimeout(timer);
      fallbacks.delete(timer);
      return;
    }
    instead();
  };
  let timer = setTimeout(fallback, Math.max(0, ahead - margin) * 1000);
  fallbacks.add(timer);
  making.add(slot);
  makeThere(sound).then(fromWorker, instead);
}
