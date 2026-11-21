// Makes the piece sounds (sound/clack.js) off the main thread, where making
// one takes 10 to 40 ms. The page asks (workers/sound.js); each sound's
// samples go back transferred, not copied.
import { synth, tuneMaterials } from "../sound/clack";

self.onmessage = ({ data }) => {
  const { id, type } = data || {};
  if (type === "tune") {
    // The sound tuning panel's numbers, in force for every sound asked after
    tuneMaterials(data.materials);
    return;
  }
  if (type !== "synth" || !id) {
    return;
  }
  try {
    const samples = synth(data.name, data.options);
    self.postMessage({ id, samples }, [samples.buffer]);
  } catch (error) {
    self.postMessage({
      id,
      error: error && error.message ? error.message : String(error),
    });
  }
};
