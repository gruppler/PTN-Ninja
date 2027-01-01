export default function () {
  return {
    initialized: false,
    currentGame: null,
    listeners: {},
    gamesPublic: {},
    // One bucket per list query: a game leaving one query must not remove it
    // from the others
    gamesOngoing: {},
    gamesRecent: {},
    // Games played in Discord by the account linked to the user
    gamesMineDiscord: {},
    // The open games followed while they aren't the current one
    gamesBackground: {},
    gamesPublic_branches: {},
    // Games put up in Discord for anyone to take, by id: the open ones of the
    // app's server, while they're listened to
    seeks: {},
    // And those the user's Discord account put up, on any server: open, or
    // joined in the last hour or two (`status`)
    mySeeks: {},
    analyses: {},
    analyses_branches: {},
    puzzles: {},
    // Send status of the current game's moves, by main-line ply index:
    // "sending" | "failed"
    sendStatus: {},
    // The Discord chat of the current game, if it's mirrored: { gameId,
    // messages, isSynced }, oldest first
    chat: null,
    // Discord avatar URLs by Discord id, null for an account without one
    avatars: {},
    // Whether takBot is being asked for a new game, until it opens or fails
    isStartingDiscordGame: false,
    // The account signed in. Null is nobody, once `initialized`: until then it
    // isn't known who
    user: null,
  };
}
