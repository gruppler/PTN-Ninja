export default function () {
  return {
    initialized: false,
    currentGame: null,
    listeners: {},
    playerGames: {},
    gamesPrivate: {},
    gamesPublic: {},
    // One bucket per list query: a game leaving one query (e.g. an open game
    // that is joined) must not remove it from the others
    gamesOpen: {},
    gamesOngoing: {},
    gamesRecent: {},
    gamesMinePublic: {},
    gamesMinePrivate: {},
    // Open games reserved for the user, who hasn't joined yet
    gamesInvitedPublic: {},
    gamesInvitedPrivate: {},
    // Games played in Discord by the account linked to the user
    gamesMineDiscord: {},
    // The open games followed while they aren't the current one
    gamesBackground: {},
    gamesPrivate_branches: {},
    gamesPublic_branches: {},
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
    user: null,
  };
}
