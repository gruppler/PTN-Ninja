import { Dark } from "quasar";
import { cloneDeep, forEach, isBoolean } from "lodash";
import { computeMissing } from "../../themes";
import { withPieceColors } from "../../utils/pieceColors";
import { deepFreeze, postMessage } from "../../utilities";

export const SET_THEME = (state, theme) => {
  theme = cloneDeep(theme);
  computeMissing(theme);

  state.theme = cloneDeep(theme);
  Dark.set(theme.isDark);
  window.themeColor.content = theme.colors.accent;
  // (a Wall or Capstone Border the theme has none of drawn in the colour
  // it follows)
  forEach(withPieceColors(theme.colors), (color, key) => {
    document.body.style.setProperty("--q-color-" + key, color);
  });
  forEach(theme.vars, (value, key) => {
    document.body.style.setProperty("--" + key, value);
  });
  // At 0, no text shadow at all on the squares of plies not played yet
  document.body.classList[theme.vars["ptn-shadow"] > 0 ? "add" : "remove"](
    "ptnShadow"
  );
  forEach(theme, (value, key) => {
    if (isBoolean(value)) {
      document.body.classList[value ? "add" : "remove"](key);
    }
  });
};

export const SET_UI = (state, [key, value]) => {
  // From an embed's host, which may know the old Orthographic switch: it's a
  // perspective of 0 now
  if (key === "orthographic") {
    if (value) {
      state.perspective = 0;
    }
    return;
  }
  if (key in state.defaults) {
    state[key] = cloneDeep(value);
    postMessage("SET_UI", { [key]: value });
  }
};

export const SET_COLLAPSE_BRANCH_REQUEST = (state, request) => {
  state.collapseBranchRequest = cloneDeep(request);
};

export const SET_EXPAND_BRANCH_REQUEST = (state, request) => {
  state.expandBranchRequest = cloneDeep(request);
};

// `disabled` is the options the embed's URL disabled. The embed clears its URL
// once loaded, so they are kept here.
export const SET_EMBED_GAME = (state, disabled = []) => {
  state.embed = true;
  state.embedDisabled = disabled;
};

export const SET_SCRUBBING = (state, phase) => {
  state.scrubbing = phase === "start";
};

export const SET_PLAYING = (state, playing) => {
  state.playing = playing;
};

export const SET_SLIDING = (state, sliding) => {
  state.sliding = sliding;
};

// The Quality tier the 3D scene draws at, null without a scene
export const SET_TIER_DRAWN = (state, tier) => {
  state.tierDrawn = tier || null;
};

// Whether this browser can draw the 3D scene
export const SET_WEBGL = (state, drawable) => {
  state.webGL = drawable;
};

export const SET_TRANSFORM_HELD = (state, held) => {
  state.transformHeld = held;
};

export const SET_PLY_PREVIEW_ACTIVE = (state, active) => {
  state.plyPreviewActive = active;
};

export const SET_BRANCH_MENU_OPEN = (state, open) => {
  state.branchMenuOpen = open;
};

export const SET_THUMBNAIL = (state, { id, options, url }) => {
  state.thumbnails[id] = deepFreeze({ options: cloneDeep(options), url });
};

export const SET_SHORT_LINK = (state, { hash, url }) => {
  state.shortLinks[hash] = url;
};
