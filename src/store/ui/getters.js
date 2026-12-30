import Vue from "vue";
import { compressToEncodedURIComponent } from "lz-string";
import { cloneDeep, isString, omit, sortBy } from "lodash";
import { THEMES, themeForExport } from "../../themes";
import { notifyError } from "../../utilities";
import { i18n } from "../../boot/i18n";
import { GIF_URL, PNG_URL, SHORTENER_SERVICE } from "../../constants";
import { getBoardView } from "../../utils/boardView";
import { imageLinkQuery, imageOptions } from "../../utils/imageExport";
import { resolveMaterials, shownMaterialSet } from "../../utils/materials";
import { spotlightAmount, surroundings } from "../../utils/lighting";
import { annotationSwatchColors } from "../../utils/annotations";
import { embedUIDefaults } from "./state";
import { isMirrored } from "../../Game/online";

THEMES.forEach((theme) => {
  theme.name = i18n.t("theme." + theme.id);
});
Object.freeze(THEMES);

export const themes = (state) => {
  return sortBy([...THEMES, ...state.themes], "name");
};

// The 3D view's materials, resolved for every part: the set the Materials
// dialog edits while it is open, else the set that shows
export const materials = (state, getters, rootState) =>
  resolveMaterials(
    shownMaterialSet(
      state,
      rootState.themeEditor && rootState.themeEditor.materialsTarget
    )
  );

export const theme = (state, getters) => (id) => {
  if (!id) {
    id = state.themeID;
  }
  return getters.themes.find((theme) => theme.id === id);
};

export const isValidSquare = (state) => (square) => {
  const game = Vue.prototype.$game;
  if (game) {
    // A click on a wall crushes it with the capstone, however many pieces are
    // still held: the rest drop first
    return game.board.isValidSquare(square, true, state.disableStoneCycling);
  }
};

export const nextNeighbor = () => () => {
  const game = Vue.prototype.$game;
  if (game) {
    const square = game.board.getNextNeighbor();
    if (square) {
      return square.static.coord;
    }
  }
};

export const playerIcon =
  () =>
  (player, isPrivate = false) => {
    switch (player) {
      case 1:
        return isPrivate ? "player1_private" : "player1";
      case 2:
        return isPrivate ? "player2_private" : "player2";
      case 0:
        return isPrivate ? "online_private" : "online";
      case "random":
        return "random";
      case "tie":
        return isPrivate ? "players_private" : "players";
    }
  };

// The icon of an online game: Discord's for a game mirrored from there that
// the viewer holds no seat in, both players' for one they play against
// themselves, else their seat's
export const onlineGameIcon = (state, getters) => (game) => {
  const config = (game && game.config) || {};
  if ((isMirrored(game) || isMirrored(config)) && !config.player) {
    return "discord";
  }
  const ids = config.discordIds;
  return config.player && Array.isArray(ids) && ids[0] && ids[0] === ids[1]
    ? getters.playerIcon("tie")
    : getters.playerIcon(config.player, config.isPrivate);
};

export const gif_filename =
  () =>
  ({ name, min, max }) => {
    return `${name} - ${min + 1}-${max}.gif`;
  };

export const gif_url = () => (options) => {
  // A copy, since the dialog renders from the same options
  options = { ...options };
  // Theme
  if (options.theme && !isString(options.theme)) {
    options.theme = JSON.stringify(themeForExport(options.theme));
  }

  if (options.suggestions && !isString(options.suggestions)) {
    options.suggestions = JSON.stringify(options.suggestions);
  }

  if (options.suggestionsByFrame && !isString(options.suggestionsByFrame)) {
    options.suggestionsByFrame = JSON.stringify(options.suggestionsByFrame);
  }

  ["arrows", "highlighter", "highlighterByFrame", "arrowsByFrame"].forEach(
    (key) => {
      if (options[key] && !isString(options[key])) {
        options[key] = JSON.stringify(options[key]);
      }
    }
  );

  const params = [];
  Object.keys(options).forEach((key) =>
    params.push(`${key}=${encodeURIComponent(options[key])}`)
  );

  return GIF_URL + "?" + params.join("&");
};

export const pngFilename =
  () =>
  ({ name, plyID, plyIsDone }) => {
    return `${name} - ${plyID}${plyIsDone ? "" : "-"}.png`;
  };

export const imageFilename =
  () =>
  ({ name, plyID, plyIsDone, svg }) => {
    const ext = svg ? ".svg" : ".png";
    return `${name} - ${plyID}${plyIsDone ? "" : "-"}${ext}`;
  };

export const evalGraphFilename =
  () =>
  ({ name }) => {
    return `${name} - eval-graph.png`;
  };

export const png_url = (state, getters, rootState, rootGetters) => () => {
  const { name, position } = rootState.game;
  return (
    PNG_URL +
    "?" +
    imageLinkQuery(
      imageOptions({ state: rootState, getters: rootGetters }),
      getters.pngFilename({
        name,
        plyID: position.plyID,
        plyIsDone: position.plyIsDone,
      })
    )
  );
};

const urlEncode = (url) => {
  return encodeURIComponent(url).replace(
    /([()])/g,
    (char) => "%" + char.charCodeAt(0).toString(16)
  );
};

export const url =
  (state, getters) =>
  (game, options = {}) => {
    if (!game) {
      return "";
    }
    if (game.config.isOnline) {
      const isPrivate =
        "isPrivate" in game.config
          ? game.config.isPrivate
          : game.config.collection === "gamesPrivate";
      return `${location.origin}/${isPrivate ? "p" : "g"}/${game.config.id}`;
    }
    options = cloneDeep(options);

    const origin = location.origin + "/";
    const ptn =
      "names" in options && !options.names
        ? game.toString({ tags: omit(game.tags, ["player1", "player2"]) })
        : game.ptn;
    let url = compressToEncodedURIComponent(ptn);
    const params = {};

    if ("name" in options) {
      params.name = options.name
        ? compressToEncodedURIComponent(options.name)
        : "";
    } else if (game.name) {
      params.name = compressToEncodedURIComponent(game.name);
    }

    if (options.origin) {
      url = origin + url;
    }

    if (options.state) {
      if (options.state === true) {
        options.state = game.board;
      }
      if (options.state.targetBranch) {
        params.targetBranch = compressToEncodedURIComponent(
          options.state.targetBranch
        );
      }
      if (options.state.plyIndex >= 0) {
        params.ply = options.state.plyIndex;
        if (options.state.plyIsDone) {
          params.ply += "!";
        }
      }
    }

    if (options.ui) {
      if (options.ui.themeID) {
        let theme = getters.theme(options.ui.themeID) || state.theme;
        if (theme.isBuiltIn) {
          theme = theme.id;
        } else {
          theme = JSON.stringify(themeForExport(theme));
        }
        delete options.ui.themeID;
        options.ui.theme = compressToEncodedURIComponent(theme);
      }
      if (options.disableText) {
        delete options.showText;
      }
      if (options.disablePTN) {
        delete options.showPTN;
        delete options.showMove;
        delete options.showAllBranches;
        delete options.disablePTNTools;
      }
      if (options.disableBoard) {
        delete options.disableStoneCycling;
      }
      if (options.disableNavigation) {
        delete options.disableUndo;
        delete options.showControls;
        delete options.showPlayButton;
        delete options.playSpeed;
        delete options.showScrubber;
      }
      if (!options.showControls) {
        delete options.showPlayButton;
        delete options.playSpeed;
      }
      if (!options.turnIndicator) {
        delete options.includeNames;
        delete options.flatCounts;
        if (!options.verticalLayout) {
          delete options.evalText;
          delete options.moveNumber;
        }
      }
      if (!options.unplayedPieces) {
        delete options.verticalLayout;
        delete options.verticalLayoutAuto;
        delete options.verticalLayoutStyle;
      }
      if (!options.moveNumber) {
        delete options.evalText;
      }
      if (!options.verticalLayout) {
        delete options.verticalLayoutAuto;
        delete options.verticalLayoutStyle;
      }
      Object.keys(options.ui).forEach((key) => {
        const value = options.ui[key];
        const initial =
          key in embedUIDefaults ? embedUIDefaults[key] : state.defaults[key];
        if (key in state.defaults && value !== initial) {
          params[key] = value;
        }
      });
    }

    if (Object.keys(params).length) {
      url +=
        "&" +
        Object.keys(params)
          .map((key) => key + "=" + urlEncode(params[key]))
          .join("&");
    }
    return url;
  };

export const urlUnshort = () => async (id) => {
  try {
    const response = await fetch(SHORTENER_SERVICE + "?id=" + id);
    if (!response.ok) {
      const json = await response.json();
      if (json && json.message) {
        return notifyError(json.message);
      } else {
        return notifyError("HTTP-Error: " + response.status);
      }
    }
    return await response.json();
  } catch (error) {
    notifyError(error);
    return null;
  }
};

export const boardView = (state) => getBoardView(state);

// The table in the 3D scene under the Spotlight setting's amount
// (utils/lighting.js surroundings): whether the controls the page floats
// over it are light, as on a dark background (`dark`), and its colour as
// drawn under them (`table`). The theme's own outside the 3D view, and
// until a scene draws.
export const sceneSurround = (state) =>
  surroundings(
    state.theme,
    getBoardView(state) === "3d" && state.tierDrawn
      ? spotlightAmount(state.board3DSpotlight)
      : null
  );
// Whether the controls floated over the board's space (the board's buttons,
// the current move's, the analysis toolbar's) are light: the one answer
// they all read. What lies on the board's own frame (the move number, the
// clocks) keeps the theme's own (secondaryDark).
export const overSceneDark = (state, getters) => getters.sceneSurround.dark;

// Whether the file letters lie between the board and the reserve under it,
// for a board laid out vertically or not (`vertical`): with the reserve
// shown and the large coordinates (Craig, 2026-12-05), as TPS-Ninja's
// getReserveGap has it. Board.vue's container (labels-between) and
// Piece.vue's reserve (--reserve-gap) both ask it.
// Whether the 2D board lays the reserve under it as the 3D board does
// (Vertical Layout Style: Full): the panel as deep, the gap between the
// board and the panel as tall, each player's pieces in a line of their own.
// The 2.5D board always does (Craig, 2026-12-10: its gap "should be the
// same as 3d's and 2d's in full mode"). Board.vue's layout and Piece.vue's
// reserve both ask it.
export const fullLayout = (state, getters) =>
  state.verticalLayoutStyle === "full" || getters.boardView === "2.5d";

export const labelsBetween = (state) => (vertical) =>
  Boolean(
    vertical &&
      state.unplayedPieces &&
      state.axisLabels &&
      !state.axisLabelsSmall
  );

// The annotation swatches' colors, and the one each mode draws in: its
// selected swatch's
export const annotationColors = (state) =>
  annotationSwatchColors(state.annotationColors, state.theme.colors);

export const highlighterColor = (state, getters) =>
  getters.annotationColors[state.highlighterSwatch];

export const arrowColor = (state, getters) =>
  getters.annotationColors[state.arrowSwatch];
