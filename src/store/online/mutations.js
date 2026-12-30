import Vue from "vue";
import { isEmpty } from "lodash";
import { deepFreeze } from "../../utilities";
export { SET, REMOVE, LISTEN, UNLISTEN } from "../../utilities";

export const INIT = (state) => {
  state.initialized = true;
};

export const SET_CURRENT_GAME = (state, payload) => {
  const previousID = state.currentGame && state.currentGame.id;
  const previousRoot = state.currentGame && state.currentGame.root;
  const previousSynced =
    previousRoot && previousRoot.plies ? previousRoot.plies.length : 0;
  state.currentGame = payload ? deepFreeze(payload) : null;

  // Forget the send status of another game's moves, and of moves the
  // server's main line has reached
  if (!payload || payload.id !== previousID) {
    state.sendStatus = {};
    return;
  }
  const synced =
    payload.root && payload.root.plies ? payload.root.plies.length : 0;
  // The main line got shorter (an accepted takeback): the indexes belong to
  // other moves now
  if (synced < previousSynced) {
    state.sendStatus = {};
    return;
  }
  Object.keys(state.sendStatus).forEach((plyIndex) => {
    if (Number(plyIndex) < synced) {
      Vue.delete(state.sendStatus, plyIndex);
    }
  });
};

export const CLEAR_CURRENT_GAME = (state) => {
  state.currentGame = null;
  state.sendStatus = {};
};

// The status of sending a move ({ plyID, text }) at a main-line ply index
export const SET_SEND_STATUS = (state, { plyIndex, plyID, text, status }) => {
  if (status) {
    Vue.set(state.sendStatus, plyIndex, Object.freeze({ plyID, text, status }));
  } else {
    Vue.delete(state.sendStatus, plyIndex);
  }
};

export const SET_USER = (state, user) => {
  const previousUid = state.user?.uid;
  const previousDiscordId = state.user?.discordId;
  state.user = !user || isEmpty(user) ? null : Object.freeze({ ...user });
  // These belong to the Discord account, which the same user can change
  if (state.user?.discordId !== previousDiscordId) {
    state.gamesMineDiscord = {};
    // Read their avatars again: connecting is what writes a profile
    [previousDiscordId, state.user?.discordId].forEach(
      (id) => id && Vue.delete(state.avatars, id)
    );
  }
  // The same account read again keeps what was loaded for it
  if (state.user?.uid === previousUid) {
    return;
  }
  state.playerGames = {};
  state.gamesPrivate = {};
  state.gamesMinePublic = {};
  state.gamesMinePrivate = {};
  state.gamesInvitedPublic = {};
  state.gamesInvitedPrivate = {};
};

export const SET_PLAYER_GAME = (state, game) => {
  Vue.set(state.playerGames, game.config.id, game);
  if (game.config.isPrivate) {
    Vue.set(state.gamesPrivate, game.config.id, game);
  }
};

export const REMOVE_PLAYER_GAME = (state, id) => {
  Vue.delete(state.playerGames, id);
  Vue.delete(state.gamesPrivate, id);
};

export const SET_PUBLIC_GAME = (state, game) => {
  Vue.set(state.gamesPublic, game.config.id, game);
};

export const REMOVE_PUBLIC_GAME = (state, id) => {
  Vue.delete(state.playerGames, id);
  Vue.delete(state.gamesPublic, id);
};

// A game's Discord chat ({ gameId, messages, isSynced }), or null
export const SET_CHAT = (state, chat) => {
  state.chat = chat ? deepFreeze(chat) : null;
};

// Avatar URLs, or null, by Discord id
export const SET_AVATARS = (state, avatars) => {
  Object.entries(avatars).forEach(([id, url]) => {
    Vue.set(state.avatars, id, url);
  });
};

export const SET_STARTING_DISCORD_GAME = (state, isStarting) => {
  state.isStartingDiscordGame = isStarting;
};

// Empty a list's bucket, e.g. before its listener is recreated: a new
// snapshot never reports docs that left the query while it was unlistened
export const CLEAR_LIST = (state, stateKey) => {
  state[stateKey] = {};
};
