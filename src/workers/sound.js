import SoundWorker from "worker-loader?name=js/sound.worker.js!./sound.worker.js";

// The worker that makes the piece sounds (sound.worker.js), started the first
// time a sound is to be made and kept from then on: it is small, idle costs
// nothing, and starting it again would put its load time on the next sound.
// Where it can't be made or fails to load (no Worker, a CSP, a file: embed),
// it is never tried again and the player makes every sound itself.

// A worker that has answered nothing for HANG_FACTOR times the time the
// sound it is making is expected to take, and at least HANG_MIN ms, has hung
// (an endless loop, or killed without an error event): it is given up as if
// it had failed. Before its first answer it may still be loading, and has
// LOAD_LIMIT ms.
const HANG_FACTOR = 10;
const HANG_MIN = 2000;
const LOAD_LIMIT = 15000;
// A watchdog timer this late, in ms, ran after the page itself was held up:
// an answer may be waiting behind it, so the worker is given its time again
const HELD_UP = 50;

let worker = null;
let unavailable = false;
let requestID = 0;
// Requests not yet answered, in the order the worker makes them
const pending = new Map();
// The foley dashboard's voicing, given to a worker as soon as it starts
let voiced = null;
let answered = false;
// When the worker began on the oldest request: its asking, or the last answer
let since = 0;
let watchdog = null;

function fail() {
  unavailable = true;
  clearTimeout(watchdog);
  watchdog = null;
  if (worker) {
    worker.terminate();
    worker = null;
  }
  const requests = [...pending.values()];
  pending.clear();
  requests.forEach(({ reject }) => reject(new Error("No sound worker")));
}

/**
 * The worker, started now if it hasn't been, or null where there can be none
 */
export function soundWorker() {
  if (worker || unavailable) {
    return worker;
  }
  if (typeof Worker === "undefined") {
    unavailable = true;
    return null;
  }
  try {
    worker = new SoundWorker();
  } catch (error) {
    unavailable = true;
    return null;
  }
  worker.onmessage = ({ data }) => {
    const request = pending.get(data && data.id);
    if (!request) {
      return;
    }
    pending.delete(data.id);
    answered = true;
    since = performance.now();
    watch();
    if (data.samples) {
      request.resolve({ samples: data.samples, ms: data.ms });
    } else {
      request.reject(new Error(data.error || "No sound made"));
    }
  };
  // A script that fails to load, or a worker that throws outside a request
  worker.onerror = (event) => {
    if (event && typeof event.preventDefault === "function") {
      event.preventDefault();
    }
    fail();
  };
  worker.onmessageerror = fail;
  if (voiced) {
    worker.postMessage({ type: "voicing", voicing: voiced });
  }
  return worker;
}

// Give the oldest request its time, and the worker up if it takes longer
function watch() {
  clearTimeout(watchdog);
  watchdog = null;
  if (!worker || !pending.size) {
    return;
  }
  const [oldest] = pending.values();
  const due =
    since +
    (answered ? Math.max(HANG_MIN, HANG_FACTOR * oldest.expected) : LOAD_LIMIT);
  watchdog = setTimeout(() => {
    watchdog = null;
    const now = performance.now();
    if (now - due > HELD_UP) {
      since = now;
      watch();
    } else {
      fail();
    }
  }, Math.max(0, due - performance.now()));
}

/**
 * The samples of `synth(name, options)`, made in the worker, and the time
 * it took to make them there. Rejects where there is no worker, or it fails.
 * @param {number} [expected] ms it is expected to take, for the watchdog
 * @returns {Promise<{samples: Float32Array, ms: number}>}
 */
export function synthInWorker(name, options, expected = 0) {
  const active = soundWorker();
  if (!active) {
    return Promise.reject(new Error("No sound worker"));
  }
  const id = ++requestID;
  return new Promise((resolve, reject) => {
    if (!pending.size) {
      since = performance.now();
    }
    pending.set(id, { resolve, reject, expected });
    active.postMessage({ id, type: "synth", name, options });
    if (!watchdog) {
      watch();
    }
  });
}

/**
 * Give the worker a whole voicing to make every sound with (clack.js's
 * tuneVoicing), or the file's own with null. A worker started later is
 * given it too.
 */
export function voiceWorker(voicing) {
  voiced = voicing || null;
  if (worker) {
    worker.postMessage({ type: "voicing", voicing: voiced });
  }
}
