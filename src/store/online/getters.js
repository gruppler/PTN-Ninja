import Vue from "vue";
import { pick, sortBy } from "lodash";
import {
  getDiscordSeat,
  isLockedFor,
  isMirrored as isMirroredGame,
  seatFor,
  turnOf,
} from "../../Game/online";

// Whether it's known yet who is signed in, if anyone. Until then nothing should
// say that nobody is
export const isKnown = (state) => state.initialized;

export const isSignedIn = (state) => Boolean(state.user);

export const currentState = (state) =>
  (state.currentGame &&
    state.currentGame.game &&
    state.currentGame.game.state) ||
  null;

export const hasEnded = (state, getters) =>
  !!(getters.currentState && getters.currentState.hasEnded);

// The server's result of the current game once it has ended
export const result = (state, getters) =>
  (getters.hasEnded && getters.currentState.result) || "";

// Whether the current game is mirrored from takBot: only the bot writes it.
// Until its document arrives, or if it never does, the local game's config says
export const isMirrored = (state, getters, rootState) =>
  isMirroredGame(
    (state.currentGame && state.currentGame.game) || rootState.game.config
  );

// Whether the current game is a mirrored one that forbids help, hasn't ended
// and locks this user out (isLockedFor): no moves or edits, no analysis, and
// nothing that takes it elsewhere. Its document decides once it's here; until
// then, or without it, the local game's config does
export const isLocked = (state, getters, rootState) => {
  const config = rootState.game.config;
  if (!config || !config.isOnline) {
    return false;
  }
  const game = getters.isCurrentGame ? state.currentGame.game : null;
  if (!game) {
    return isLockedFor(config, state.user);
  }
  return isLockedFor(
    {
      isOnline: true,
      source: game.source,
      scratchboard: game.config && game.config.scratchboard,
      discordIds: game.config && game.config.discordIds,
      hasEnded: getters.hasEnded || config.hasEnded,
    },
    state.user
  );
};

// The current game's Discord thread, if takBot says it has one that's still
// there. Null until its document arrives
export const discordUrl = (state, getters) => {
  const discord = getters.isCurrentGame && state.currentGame.game?.discord;
  return discord && discord.exists === true
    ? `https://discord.com/channels/${discord.guildId}/${discord.channelId}`
    : null;
};

export const chatMessages = (state) => state.chat?.messages || [];

// The game that took over the current game's Discord thread, or null
export const nextGameId = (state, getters) =>
  (getters.isCurrentGame && state.currentGame.game?.discord?.nextGameId) ||
  null;

// Whether the user can post in the current game's thread through takBot: it's
// there, no other game has taken it over, and they have a Discord account
export const canChat = (state, getters) =>
  Boolean(
    getters.isMirrored &&
      state.user?.discordId &&
      getters.discordUrl &&
      !getters.nextGameId
  );

// The seat of the user's Discord account in the current game (seatFor), known
// once its document is here
export const mySeat = (state, getters) => {
  const game = state.currentGame && state.currentGame.game;
  return getters.isCurrentGame && game
    ? seatFor(
        game.config,
        state.user,
        turnOf(getters.currentState && getters.currentState.tps)
      )
    : 0;
};

export const player = (state, getters) => getters.mySeat;

// The seat of the user's Discord account in the current game, or 0: unlike
// mySeat, not the side to move when they hold both
export const discordSeat = (state, getters) => {
  const id = state.user && state.user.discordId;
  const ids =
    getters.isCurrentGame && state.currentGame.game?.config?.discordIds;
  return id && ids ? ids.indexOf(id) + 1 : 0;
};

// Whether the user may be one of the current game's players by their Discord
// account: it isn't yet known who the user is, or their Discord account has a
// seat, or nothing says who plays. The document says, or without it the local
// game's config
export const mayBeDiscordPlayer = (state, getters, rootState) => {
  if (!getters.isKnown) {
    return true;
  }
  const discordId = state.user?.discordId;
  const game = getters.isCurrentGame && state.currentGame.game;
  return Boolean(
    discordId &&
      getDiscordSeat(game ? game.config : rootState.game.config, discordId) !==
        0
  );
};

export const syncedPlyCount = (state) => {
  const root = state.currentGame && state.currentGame.root;
  return root && root.plies ? root.plies.length : 0;
};

// An online game's info is takBot's
export const canEdit = () => (game) => !game.config.isOnline;

export const isPlayer = (state, getters) => Boolean(getters.mySeat);

export const isMyTurn = (state, getters) => {
  if (!getters.currentState || !getters.mySeat || getters.hasEnded) {
    return false;
  }
  const tps = getters.currentState.tps;
  return turnOf(tps) === getters.mySeat;
};

// Whether the user is playing the current mirrored game, and can act in it
export const canAct = (state, getters) =>
  Boolean(getters.isMirrored && getters.mySeat && !getters.hasEnded);

// Whether the user can ask takBot for another game in the current one's thread:
// they played this mirrored game, it has ended, and its thread is still there
export const canFollowUp = (state, getters) =>
  Boolean(
    getters.isMirrored &&
      getters.hasEnded &&
      getters.discordUrl &&
      getters.discordSeat
  );

// Whether they can ask for a rematch: that's of the thread's latest game
export const canRematch = (state, getters) =>
  getters.canFollowUp && !getters.nextGameId;

// The tags a new game can take from a finished one
const SETUP_TAGS = [
  "komi",
  "opening",
  "flats",
  "caps",
  "flats1",
  "caps1",
  "flats2",
  "caps2",
];

// What another game in the current game's Discord thread starts from, or null
// if the user can't ask for one: the finished game, the user's opponent in it
// (themselves, if they played both seats), and the options it says it had.
// takBot doesn't mirror its reminder, and a starting position isn't repeated
export const followUp = (state, getters) => {
  if (!getters.canFollowUp) {
    return null;
  }
  const { id, game } = state.currentGame;
  const { discordIds, playerNames, size } = game.config;
  const opponent = 2 - getters.discordSeat;
  if (!discordIds[opponent]) {
    return null;
  }
  return {
    id,
    discordId: state.user.discordId,
    opponentId: discordIds[opponent],
    opponentName: playerNames?.[opponent] || "",
    tags: { size, ...pick(game.tags, SETUP_TAGS) },
    config: pick(game.config, [
      "scratchboard",
      "showRoads",
      "flatCounts",
      "stackCounts",
    ]),
  };
};

// Whether the user holds both seats of the mirrored game they're playing
export const playsBothSeats = (state, getters) => {
  if (!getters.canAct) {
    return false;
  }
  const [id1, id2] = state.currentGame.game.config.discordIds;
  return id1 === id2;
};

// Whether takBot would take back my last move in a mirrored game: it was mine,
// so the opponent hasn't answered it, and none of mine is waiting to be sent.
// Playing both seats, the last move is always mine
export const canUndoMove = (state, getters) => {
  if (!getters.canAct || getters.unsentPly || !getters.syncedPlyCount) {
    return false;
  }
  return getters.playsBothSeats || !getters.isMyTurn;
};

// Who has a draw offer standing in a mirrored game I'm playing: "mine",
// "theirs" or null
export const drawOffer = (state, getters) => {
  const seat = getters.canAct && getters.currentState?.drawOffer;
  if (!seat) {
    return null;
  }
  return seat === getters.mySeat ? "mine" : "theirs";
};

// Whether the local game is the online game the store follows
const isCurrentOnlineGame = (state, rootState) => {
  const config = rootState.game.config;
  return Boolean(
    config &&
      config.isOnline &&
      state.currentGame &&
      config.id === state.currentGame.id
  );
};

export const isCurrentGame = (state, getters, rootState) =>
  isCurrentOnlineGame(state, rootState);

const plyList = (plies) =>
  Array.isArray(plies) ? plies.filter((ply) => ply && ply.text !== "--") : [];

// IDs of the local main-line plies that are on the server, in order
export const syncedPlyIDs = (state, getters, rootState) => {
  const config = rootState.game.config;
  if (!isCurrentOnlineGame(state, rootState)) {
    return [];
  }
  // The plies the local game has synced; normally the server's count
  let count = Math.min(
    getters.syncedPlyCount,
    Math.max(0, parseInt(config.syncedMainline, 10) || 0)
  );
  const ids = [];
  const plies = rootState.game.ptn.allPlies;
  if (!Array.isArray(plies)) {
    return ids;
  }
  for (let i = 0; i < plies.length && count; i++) {
    const ply = plies[i];
    if (!ply || ply.branch) {
      continue;
    }
    ids.push(ply.id);
    if (ply.text !== "--") {
      count--;
    }
  }
  return Object.freeze(ids);
};

// Whether a local ply is on the server
export const isSyncedPly = (state, getters) => {
  const ids = new Set(getters.syncedPlyIDs);
  return (plyID) => ids.has(plyID);
};

// The first ply past the server's main line on the current line, if it's
// mine to send
export const unsentPly = (state, getters, rootState) => {
  if (!isCurrentOnlineGame(state, rootState) || !getters.mySeat) {
    return null;
  }
  const synced = getters.syncedPlyCount;
  const localSynced =
    Math.max(0, parseInt(rootState.game.config.syncedMainline, 10)) || 0;
  if (localSynced !== synced) {
    // The local game hasn't caught up with the server
    return null;
  }
  const line = plyList(rootState.game.ptn.branchPlies);
  if (line.length <= synced || (synced && line[synced - 1].branch)) {
    return null;
  }
  const ply = line[synced];
  return ply.player === getters.mySeat ? ply : null;
};

// The last ply of the current line, if it isn't on the server
export const lastUnsentPly = (state, getters, rootState) => {
  if (!isCurrentOnlineGame(state, rootState)) {
    return null;
  }
  const line = plyList(rootState.game.ptn.branchPlies);
  const ply = line[line.length - 1];
  return ply && !getters.isSyncedPly(ply.id) ? ply : null;
};

// Whether the board shows the end of the server's main line
export const isAtSyncedFrontier = (state, getters, rootState) => {
  const position = rootState.game.position;
  const ids = getters.syncedPlyIDs;
  const lastID = ids.length ? ids[ids.length - 1] : null;
  const prevID = position.prevPly ? position.prevPly.id : null;
  if (lastID === null) {
    return !position.ply || (!position.plyIsDone && prevID === null);
  }
  return position.plyIsDone
    ? position.plyID === lastID
    : prevID === lastID && !!position.ply;
};

// Whether the board refuses input: everywhere in a locked game, with or without
// its document, unless the user is playing it (canAct); at the end of an ended
// game's main line; otherwise, without a scratchboard, a player may only play
// their next move, and nothing further until it's sent
export const blocksInput = (state, getters, rootState) => {
  if (getters.isLocked && !getters.canAct) {
    return true;
  }
  if (!isCurrentOnlineGame(state, rootState)) {
    return false;
  }
  // Once the game has ended its main line is final, but analysis is open
  // everywhere else
  if (getters.hasEnded) {
    return getters.isAtSyncedFrontier;
  }
  if (!getters.mySeat || rootState.game.config.scratchboard) {
    return false;
  }
  return (
    !!getters.unsentPly || !getters.isMyTurn || !getters.isAtSyncedFrontier
  );
};

// Send status of the move at a main-line ply index, if that move is still my
// next move: a status never carries over to a different move
export const sendStatus = (state, getters) => (plyIndex) => {
  const entry = state.sendStatus[plyIndex];
  const ply = getters.unsentPly;
  return entry &&
    ply &&
    plyIndex === getters.syncedPlyCount &&
    entry.plyID === ply.id &&
    entry.text === ply.text
    ? entry.status
    : null;
};

// Whether a move is on its way, whichever line is being viewed
export const isSending = (state) =>
  Object.values(state.sendStatus).some(({ status }) => status === "sending");

// My next move, if it's waiting to be sent: not one being sent
export const heldPly = (state, getters) =>
  getters.unsentPly &&
  getters.isMyTurn &&
  getters.sendStatus(getters.syncedPlyCount) !== "sending"
    ? getters.unsentPly
    : null;

// The open seeks: the user's own first, then the newest first. The user's own is
// among them even when there are too many to list them all
export const openSeeks = (state, getters) => {
  const discordId = state.user?.discordId;
  const { mySeek } = getters;
  const seeks = mySeek ? { [mySeek.id]: mySeek, ...state.seeks } : state.seeks;
  return sortBy(Object.values(seeks), [
    (seek) => (discordId && seek.discordId === discordId ? 0 : 1),
    (seek) => -seek.createdAt,
  ]);
};

// The user's open seek, or null: takBot allows each player one
export const mySeek = (state) =>
  Object.values(state.mySeeks).find(({ status }) => status === "open") || null;

// How many open games are followed while they aren't the current one
const MAX_BACKGROUND_GAMES = 10;

// The open online games to follow in the background: those opened last that,
// when they were last on screen, hadn't ended. None until it's known who's
// signed in, if anyone: they're followed as that user (`uid`), and anew as
// another
export const backgroundGames = (state, getters, rootState) =>
  getters.isKnown
    ? rootState.game.list
        .map(({ config }) => config)
        .filter(
          (config) =>
            config &&
            config.isOnline &&
            config.id &&
            !config.hasEnded &&
            // (no game is loaded yet as the app starts)
            config.id !== (rootState.game.config && rootState.game.config.id)
        )
        .slice(0, MAX_BACKGROUND_GAMES)
        .map(({ id }) => ({ id, uid: state.user?.uid || null }))
    : [];
