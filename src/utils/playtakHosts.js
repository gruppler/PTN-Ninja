// The PlayTak servers this build talks to.
//
// PlayTak's live API answers only the sites it knows, and the staging sites
// (with their preview channels) aren't among them. They take past games from
// the beta API, which answers any site; its games are its own, so an ID there
// may be another game than on the live server.
const STAGING = /^ptn-ninja-(staging|dev)(--|\.)/;

export function playtakHosts({ hostname = "", beta = false } = {}) {
  const betaAPI = beta || STAGING.test(hostname);
  return {
    ws: beta ? "beta.playtak.com" : "playtak.com",
    api: betaAPI ? "api.beta.playtak.com" : "api.playtak.com",
    // Whether an ID is the same game on both
    sameGames: Boolean(beta) === betaAPI,
  };
}
