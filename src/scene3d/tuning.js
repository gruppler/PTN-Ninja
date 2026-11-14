// The developer's tuning of the 3D scene's light and shade: whether it is on,
// and the values saved for it. Plain: no three.js. Not a user setting: it is
// on only with `?tune3d` in the page's URL or `tune3d` in localStorage, so
// that it works in a production build too.
//
// The lights' values (ambient, environment, key and fill lamps) are ratios:
// every light is scaled together so that a bare face looking up reads at its
// theme colour from straight above (lights.js's lightNormal), so a slider
// changes the balance and the shadows' contrast, not the level from above.

// Where the panel keeps its values, as JSON
export const TUNING_STORE = "tune3d-values";

const storage = () => {
  try {
    return window.localStorage;
  } catch (error) {
    return null;
  }
};

export function tuningEnabled() {
  try {
    if (new URLSearchParams(window.location.search).has("tune3d")) {
      return true;
    }
    const store = storage();
    return Boolean(store && store.getItem("tune3d") !== null);
  } catch (error) {
    return false;
  }
}

// The values saved, or {}
export function storedTuning() {
  try {
    const values = JSON.parse(storage().getItem(TUNING_STORE));
    return values && typeof values === "object" ? values : {};
  } catch (error) {
    return {};
  }
}

// Saves `values`, or forgets them with null
export function storeTuning(values) {
  try {
    if (values) {
      storage().setItem(TUNING_STORE, JSON.stringify(values));
    } else {
      storage().removeItem(TUNING_STORE);
    }
  } catch (error) {
    // Not saved: the values still apply until the page is left
  }
}
