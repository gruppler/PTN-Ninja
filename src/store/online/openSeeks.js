// The open games (seeks) this device has seen a Discord account have up, and
// hasn't yet learned the end of: their ids by Discord id. They're kept across
// reloads, and read anew each time, as another tab may have changed them
import { LocalStorage } from "quasar";

const KEY = "openSeeks";

const read = () => LocalStorage.getItem(KEY) || {};

const write = (discordId, ids) => {
  const { [discordId]: previous, ...seeks } = read();
  if (ids.length) {
    seeks[discordId] = ids;
  }
  try {
    LocalStorage.set(KEY, seeks);
  } catch (error) {
    // (full: nothing will be said of this one)
    console.error("Couldn't remember the open games:", error);
  }
};

export const rememberedSeeks = (discordId) => read()[discordId] || [];

export const rememberSeek = (discordId, id) => {
  const ids = rememberedSeeks(discordId);
  if (!ids.includes(id)) {
    write(discordId, [...ids, id]);
  }
};

// Returns whether it was remembered, which it is for only one who asks
export const forgetSeek = (discordId, id) => {
  const ids = rememberedSeeks(discordId);
  if (!ids.includes(id)) {
    return false;
  }
  write(
    discordId,
    ids.filter((other) => other !== id)
  );
  return true;
};
