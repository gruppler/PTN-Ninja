import { toDate } from "../Game/PTN/Tag";
import { getPlaytakIDFromGame } from "../store/game/playtak";

// One tag at the start of a PTN
const TAG = /^\s*\[\s*(\w+)\s*"([^"]*)"\s*\]/;

const textOf = (value) =>
  value === null || value === undefined
    ? ""
    : String(value.valueText ?? value.text ?? value);

const parseHeader = (ptn) => {
  const texts = {};
  let match;
  while ((match = ptn.match(TAG))) {
    texts[match[1].toLowerCase()] = match[2];
    ptn = ptn.slice(match[0].length);
  }
  return texts;
};

// Each listed game's last read header ({ ptn, texts }), as a change to one game
// has them all looked at again
const headers = new WeakMap();

// A listed game's tags as text, by their lowercase names. They're read from its
// PTN's header, which is kept up to date, or else are those it was listed with
const getTags = (game) => {
  const { ptn, tags } = game;
  if (typeof ptn === "string" && ptn) {
    let header = headers.get(game);
    if (!header || header.ptn !== ptn) {
      header = { ptn, texts: parseHeader(ptn) };
      headers.set(game, header);
    }
    return header.texts;
  }
  const texts = {};
  Object.entries(tags || {}).forEach(([key, value]) => {
    texts[key.toLowerCase()] = textOf(value);
  });
  return texts;
};

const getDate = ({ date, time }) => {
  const value = toDate(date, time);
  return value && !Number.isNaN(value.getTime()) ? value : null;
};

// What the tables of online games say of a game, in place of its name, as the
// tags of a GameSelectorOption
export const gameCardTags = ({ player1, player2, ...tags }) => ({
  ...tags,
  player1: player1 || "?",
  player2: player2 || "?",
});

// What any open game's row says besides who plays, as the tags of a
// GameSelectorOption
export const getListedGameDetails = (game) => {
  const tags = getTags(game);
  return {
    size: tags.size,
    komi: tags.komi,
    clock: tags.clock,
    result: tags.result,
    date: getDate(tags),
  };
};

// The same for an open game, as it's listed in the store. Null for a local
// game, or one with no players to know it by: these go by their names
export const getListedGameTags = (game) => {
  if (!(game.config && game.config.isOnline) && !getPlaytakIDFromGame(game)) {
    return null;
  }
  const tags = getTags(game);
  const [player1, player2] = [tags.player1, tags.player2].map((name) =>
    name === "?" ? "" : name
  );
  if (!player1 && !player2) {
    return null;
  }
  return gameCardTags({
    player1,
    player2,
    rating1: Number(tags.rating1) || null,
    rating2: Number(tags.rating2) || null,
    opening: tags.opening,
    ...getListedGameDetails(game),
  });
};
