import Comment from "./PTN/Comment";
import Evaluation from "./PTN/Evaluation";
import Linenum from "./PTN/Linenum";
import Move from "./PTN/Move";
import Nop from "./PTN/Nop";
import Ply from "./PTN/Ply";
import Result from "./PTN/Result";
import Tag from "./PTN/Tag";

import { each, map, omit, pick, zipObject } from "lodash";
import { parseTPS } from "tps-ninja/src/Board.js";

export { plyWithNotes } from "./plyNotes";

export const getPlayer = (game, uid) => {
  return game && game.config && game.config.players
    ? game.config.players.indexOf(uid) + 1
    : 0;
};

// Whether a game is one that takBot mirrors from Discord, by the `source` of
// its document, or of the local game's config. No PTN Ninja account is seated
// in it, and only the bot writes it: its empty seats aren't open, and everyone
// here watches.
export const isMirrored = (game) => Boolean(game && game.source === "takbot");

// Whether a local game's config is that of a mirrored game that forbids help and
// is still being played: until it ends there's no scratchboard, no analysis,
// and no way to take it elsewhere. Only an explicit `scratchboard: false`
// forbids help
export const isLockedConfig = (config) =>
  Boolean(
    config &&
      config.isOnline &&
      isMirrored(config) &&
      config.scratchboard === false &&
      !config.hasEnded
  );

// The seat of a Discord account in a mirrored game: 1 or 2, 0 if it isn't
// playing, or null if the config doesn't say who plays
export const getDiscordSeat = (config, discordId) =>
  config && Array.isArray(config.discordIds)
    ? config.discordIds.indexOf(discordId) + 1
    : null;

// Whose move it is in a position: 1 or 2, or 0 if there's none to read
export const turnOf = (tps) => (tps ? parseTPS(tps).player : 0);

// The user's seat in a mirrored game, by their Discord account: 1 or 2, or 0.
// Playing against oneself, it's the side to move (`turn`)
export const seatFor = (config, user, turn) => {
  const id = user && user.discordId;
  const seat = (id && getDiscordSeat(config, id)) || 0;
  return seat && config.discordIds[0] === config.discordIds[1]
    ? turn || seat
    : seat;
};

// Whether such a game is locked to this user: to everyone but a Discord account
// known not to be playing it. The one rule for the current game and any other
export const isLockedFor = (config, user) =>
  isLockedConfig(config) &&
  !(user && user.discordId && getDiscordSeat(config, user.discordId) === 0);

// What a local game's config has because it's a copy of an online game: which
// one, who's in it, and how far it's synced
const ONLINE_CONFIG = [
  "id",
  "collection",
  "path",
  "source",
  "isOnline",
  "isOpen",
  "isPrivate",
  "hasEnded",
  "players",
  "player",
  "playerNames",
  "playerSeat",
  "discordIds",
  "reservedFor",
  "syncedMainline",
  "seen",
  "unseen",
];

// The config for a duplicate of a game: a plain local one, even if the game is
// online. A local game's own config comes back the same.
export const getLocalConfig = (config) =>
  config && config.isOnline ? omit(config, ONLINE_CONFIG) : { ...config };

// An online game's config with what's new in it since it was last on screen: a
// number of moves, true for another change, or nothing
export const withUnseen = (config, unseen) => ({
  ...omit(config, "unseen"),
  ...(unseen ? { unseen } : {}),
});

export default class GameOnline {
  getPlayerFromUID(uid) {
    return getPlayer(this, uid);
  }

  get openPlayer() {
    return this.config.players ? this.config.players.indexOf(null) + 1 : 1;
  }

  // Data
  get data() {
    return {
      name: this.name,
      tags: this.jsonTags,
      config: this.jsonConfig,
      state: this.jsonState,
      notes: this.jsonNotes,
    };
  }

  set data(json) {
    this.init(json);
  }

  // Uppercase versions for consistency with CREATE_GAME action
  get JSONState() {
    return this.jsonState;
  }

  get JSONTags() {
    return this.jsonTags;
  }

  // Config
  get jsonConfig() {
    const config = pick(this.config, [
      "size",
      "komi",
      "opening",
      "openingSwap",
      "pieceCounts",
      "isOnline",

      // Online only:
      "id",
      "isOpen",
      "isPrivate",
      "players",
      "player",
      "type",
      "scratchboard",
      "showRoads",
      "flatCounts",
      "stackCounts",
    ]);
    if (!this.config.hasCustomPieceCount) {
      config.pieceCounts = null;
    }
    return config;
  }

  // Whether the official game (root branch) has ended with a result
  // This is different from hasEnded which checks any branch
  get isGameOver() {
    return this.plies.findIndex((ply) => !ply.branch && ply.result) >= 0;
  }

  // State
  get jsonState() {
    return {
      hasEnded: this.isGameOver, // Use isGameOver for online state
      branch: this.board.branch,
      plyIndex: this.board.ply ? this.board.ply.index : 0,
      plyIsDone: this.board.plyIsDone,
      tps: this.board.tps,
      ply: this.board.ply ? this.board.ply.toString(true) : null,
    };
  }

  // Tags
  get jsonTags() {
    let tags = zipObject(
      Object.keys(this.tags),
      map(this.tags, (tag) => tag.output.text || tag.output)
    );
    if (tags.date) {
      tags.date = Tag.toDate(tags.date, tags.time);
    }
    delete tags.time;
    return tags;
  }

  set jsonTags(json) {
    json = { ...json };
    if (json.date) {
      const date = new Date(
        json.date.seconds ? json.date.seconds * 1e3 : json.date
      );
      json.time = Tag.timeFromDate(date);
      json.date = Tag.dateFromDate(date);
    }
    let tags = {};
    each(json, (value, key) => {
      const tag = new Tag(false, key, value);
      tags[tag.key.toLowerCase()] = tag;
    });
    this.tags = tags;
  }

  // Branches
  get jsonBranches() {
    return map(this.branches, (ply, name) => ({
      parent: ply.branches.parent ? ply.branches.parent.dataID : null,
      name,
      player: ply.player,
      plies: ply.branchPlies.map((ply) => ply.data),
      uid: ply.uid,
      createdAt: ply.createdAt,
      updatedAt: ply.updatedAt,
    }));
  }

  set jsonBranches(branches) {
    if (!branches || !Array.isArray(branches)) {
      return;
    }
    // Parse branches from Firestore format
    // Each branch has: { parent, name, player, plies, uid, createdAt, updatedAt }
    branches.forEach((branchData) => {
      if (!branchData.plies || !Array.isArray(branchData.plies)) {
        return;
      }
      // TODO: Reconstruct branch tree and plies
      // This requires parsing each ply and linking to parent branches
      // Will be completed when implementing full branch management
    });
  }

  get jsonBranch() {
    const name = this.board.branch;
    const ply = this.branches[name];
    return {
      parent: ply.branches.parent ? ply.branches.parent.dataID : null,
      name,
      player: ply.player,
      plies: ply.branchPlies.map((ply) => ply.data),
      uid: ply.uid,
      createdAt: ply.createdAt,
      updatedAt: ply.updatedAt,
    };
  }

  set jsonBranch(branch) {
    if (!branch || !branch.plies) {
      return;
    }
    // Parse single branch from Firestore format
    // TODO: Implement ply parsing and branch reconstruction
    // This will be completed when implementing full branch management
  }

  get jsonNotes() {
    return (this.notes[-1] || []).map((note) => note.contents);
  }

  set jsonNotes(notes) {
    this.addNotes({ "-1": notes });
  }

  // parseJSONPly(ply, player, color, branch) {
  //   if (!ply) {
  //     return null;
  //   } else if (ply.isNop) {
  //     return new Nop();
  //   } else if (Ply.test(ply.text)) {
  //     ply = Ply.parse(ply.text, {
  //       id: this.plies.length,
  //       player,
  //       color,
  //       evaluation: ply.evaluation
  //         ? Evaluation.parse(ply.evaluation)
  //         : undefined,
  //       result: ply.result ? Result.parse(ply.result) : undefined,
  //     });
  //     this.plies.push(ply);
  //     if (!(branch in this.branches)) {
  //       this.branches[branch] = ply;
  //     }
  //     return ply;
  //   } else {
  //     throw new Error("Invalid PTN format");
  //   }
  // }

  // Chat
  get jsonPlayerChat() {
    // Return player chat messages for current ply
    const plyID = (this.board && this.board.ply && this.board.ply.id) || -1;
    return (this.chatlog[plyID] || [])
      .filter((comment) => comment.player !== null)
      .map((comment) => ({
        text: comment.text,
        player: comment.player,
        uid: comment.uid,
        createdAt: comment.createdAt,
        updatedAt: comment.updatedAt,
      }));
  }

  set jsonPlayerChat(messages) {
    if (!messages || !Array.isArray(messages)) {
      return;
    }
    // Parse player chat messages from Firestore
    // Messages have: { text, uid, createdAt, updatedAt }
    // TODO: Convert to Comment objects and add to chatlog
  }

  get jsonSpectatorChat() {
    // Return spectator chat messages (player === null)
    const plyID = (this.board && this.board.ply && this.board.ply.id) || -1;
    return (this.chatlog[plyID] || [])
      .filter((comment) => comment.player === null)
      .map((comment) => ({
        text: comment.text,
        uid: comment.uid,
        createdAt: comment.createdAt,
        updatedAt: comment.updatedAt,
      }));
  }

  set jsonSpectatorChat(messages) {
    if (!messages || !Array.isArray(messages)) {
      return;
    }
    // Parse spectator chat messages from Firestore
    // Messages have: { text, uid, createdAt, updatedAt }
    // TODO: Convert to Comment objects and add to chatlog
  }

  // parseJSONComments(comments, plyID) {
  //   comments.forEach((comment) => {
  //     comment = Comment.parse(`{${comment}}`);
  //     const log = comment.player === null ? "notes" : "chatlog";
  //     if (!this[log][plyID]) {
  //       this[log][plyID] = [];
  //     }
  //     this[log][plyID].push(comment);
  //   });
  // }
}
