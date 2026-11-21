// The developer's tuning of the piece sounds, by ear: whether it is on, the
// values saved for it, and how they reach the synth. Not a user setting: it
// is on only with `?tunesound` in the page's URL or `tunesound` in
// localStorage, so that it works in a production build too. The panel
// itself (components/board/SoundTuning.vue) is a chunk of its own.
//
// The values kept: each material's own numbers that differ from MATERIALS
// (clack.js), and the masters, a pitch multiplier and a tilt offset applied
// to every material on top of its own.
//   { materials: { wood: { tilt: 1.5 } }, master: { pitch: 1.1 },
//     selected: "wood", forAll: false, position: { left, top } }
import { MATERIALS, tuneMaterials } from "./clack";
import { player } from "./player";

// Where the panel keeps its values, as JSON
export const SOUND_TUNING_STORE = "tunesound-values";

// A material's numbers the panel tunes, with their ranges, and what each is
// when a material leaves it out
export const FIELDS = [
  { key: "pitch", label: "Pitch", min: 0.5, max: 2, step: 0.01, none: 1 },
  { key: "tilt", label: "Tilt (dB/oct)", min: -8, max: 8, step: 0.1, none: 0 },
  { key: "length", label: "Length", min: 0.2, max: 2.5, step: 0.01, none: 1 },
  { key: "contact", label: "Contact", min: 0.2, max: 4, step: 0.05, none: 1 },
  { key: "level", label: "Level (dB)", min: -12, max: 6, step: 0.5, none: 0 },
];

// The masters, on top of every material's own
export const MASTERS = [
  {
    key: "pitch",
    label: "Master pitch",
    min: 0.5,
    max: 2,
    step: 0.01,
    none: 1,
  },
  {
    key: "tilt",
    label: "Master tilt (dB/oct)",
    min: -8,
    max: 8,
    step: 0.1,
    none: 0,
  },
];

const storage = () => {
  try {
    return window.localStorage;
  } catch (error) {
    return null;
  }
};

export function soundTuningEnabled() {
  try {
    if (new URLSearchParams(window.location.search).has("tunesound")) {
      return true;
    }
    const store = storage();
    return Boolean(store && store.getItem("tunesound") !== null);
  } catch (error) {
    return false;
  }
}

// A number within a field's range, or undefined
const within = (value, { min, max }) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : undefined;

// The numbers of `values` that fit `fields`, each within its range
const numbersOf = (values, fields) => {
  const out = {};
  if (values && typeof values === "object") {
    fields.forEach((field) => {
      const value = within(values[field.key], field);
      if (value !== undefined) out[field.key] = value;
    });
  }
  return out;
};

// The values saved, cleaned up: always { materials, master, selected, forAll }
export function storedSoundTuning() {
  let saved = null;
  try {
    saved = JSON.parse(storage().getItem(SOUND_TUNING_STORE));
  } catch (error) {
    saved = null;
  }
  if (!saved || typeof saved !== "object") saved = {};
  const materials = {};
  Object.keys(MATERIALS).forEach((name) => {
    const numbers = numbersOf(saved.materials && saved.materials[name], FIELDS);
    if (Object.keys(numbers).length) materials[name] = numbers;
  });
  const position =
    saved.position &&
    Number.isFinite(saved.position.left) &&
    Number.isFinite(saved.position.top)
      ? { left: saved.position.left, top: saved.position.top }
      : null;
  return {
    materials,
    master: numbersOf(saved.master, MASTERS),
    selected: saved.selected in MATERIALS ? saved.selected : "none",
    forAll: saved.forAll === true,
    open: saved.open !== false,
    position,
  };
}

// Saves `values`, or forgets them with null
export function storeSoundTuning(values) {
  try {
    if (values) {
      storage().setItem(SOUND_TUNING_STORE, JSON.stringify(values));
    } else {
      storage().removeItem(SOUND_TUNING_STORE);
    }
  } catch (error) {
    // Not saved: the values still apply until the page is left
  }
}

// Whether any material's numbers or a master differ from the code's
const changesSound = ({ materials = {}, master = {} }) =>
  Object.keys(master).some(
    (key) => master[key] !== MASTERS.find((m) => m.key === key).none
  ) ||
  Object.keys(materials).some((name) =>
    Object.keys(materials[name]).some((key) => {
      const field = FIELDS.find((f) => f.key === key);
      const code = MATERIALS[name][key];
      return materials[name][key] !== (code === undefined ? field.none : code);
    })
  );

// Rounds away the float noise of folding the masters in
const tidy = (value) => +value.toFixed(6);

// Every material's numbers as the synth is to use them: the code's, with the
// panel's own over them and the masters folded in. A level is given only if
// the code or the panel gives one.
export function tunedMaterials({ materials = {}, master = {} }) {
  const pitch = master.pitch === undefined ? 1 : master.pitch;
  const tilt = master.tilt === undefined ? 0 : master.tilt;
  const out = {};
  Object.keys(MATERIALS).forEach((name) => {
    const numbers = { ...MATERIALS[name], ...(materials[name] || {}) };
    numbers.pitch = tidy(numbers.pitch * pitch);
    numbers.tilt = tidy(numbers.tilt + tilt);
    out[name] = numbers;
  });
  return out;
}

// Makes the synth and the player use `values`: the code's own numbers,
// untouched, when nothing differs from them
export function applySoundTuning(values) {
  tuneMaterials(changesSound(values) ? tunedMaterials(values) : null);
  player.useMaterial(values.forAll ? values.selected : null);
}
