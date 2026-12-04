importScripts("./tak_checker.js");

const { is_tak } = wasm_bindgen;

// Buffer messages that arrive before wasm is ready
const pending = [];
let ready = false;

self.onmessage = ({ data }) => {
  if (ready) {
    handleMessage(data);
  } else {
    pending.push(data);
  }
};

function handleMessage({ tps, size, counts }) {
  try {
    // Each player's starting flats and capstones, where the game sets its own
    const tak = counts ? is_tak(tps, size, ...counts) : is_tak(tps, size);
    self.postMessage({ tak });
  } catch (e) {
    self.postMessage({ error: String(e) });
  }
}

// Object form, not a bare path: wasm-bindgen deprecated positional args
// to the init function and warns on every load otherwise.
wasm_bindgen({ module_or_path: "./tak_checker_bg.wasm" }).then(() => {
  ready = true;
  self.postMessage({ ready: true });
  for (const data of pending) {
    handleMessage(data);
  }
  pending.length = 0;
});
