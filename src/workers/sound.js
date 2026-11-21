import SoundWorker from "worker-loader?name=js/sound.worker.js!./sound.worker.js";

// The worker that makes the piece sounds (sound.worker.js), started the first
// time a sound is to be made and kept from then on: it is small, idle costs
// nothing, and starting it again would put its load time on the next sound.
// Where it can't be made or fails to load (no Worker, a CSP, a file: embed),
// it is never tried again and the player makes every sound itself.

let worker = null;
let unavailable = false;
let requestID = 0;
const pending = new Map();
// The sound tuning panel's numbers, given to a worker as soon as it starts
let tuned = null;

function fail() {
  unavailable = true;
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
    if (data.samples) {
      request.resolve(data.samples);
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
  if (tuned) {
    worker.postMessage({ type: "tune", materials: tuned });
  }
  return worker;
}

/**
 * The samples of `synth(name, options)`, made in the worker. Rejects where
 * there is no worker, or it fails.
 * @returns {Promise<Float32Array>}
 */
export function synthInWorker(name, options) {
  const active = soundWorker();
  if (!active) {
    return Promise.reject(new Error("No sound worker"));
  }
  const id = ++requestID;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    active.postMessage({ id, type: "synth", name, options });
  });
}

/**
 * Give the worker the sound tuning panel's numbers (clack.js's
 * tuneMaterials), now if it runs, else when it starts
 */
export function tuneWorker(materials) {
  tuned = materials || null;
  if (worker) {
    worker.postMessage({ type: "tune", materials: tuned });
  }
}
