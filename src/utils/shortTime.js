const SECOND = 1e3;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const YEAR = 365 * DAY;

/**
 * How long ago a date was, in the largest unit there's a whole one of: "now"
 * (less than a minute, or a date yet to come), "minutes", "hours", "days" or
 * "years", and how many. Null without a date.
 */
export const shortTimeSince = (date, now = Date.now()) => {
  const time = date === null || date === undefined ? NaN : Number(date);
  if (Number.isNaN(time)) {
    return null;
  }
  const elapsed = now - time;
  for (const [unit, length] of [
    ["years", YEAR],
    ["days", DAY],
    ["hours", HOUR],
    ["minutes", MINUTE],
  ]) {
    if (elapsed >= length) {
      return { unit, n: Math.floor(elapsed / length) };
    }
  }
  return { unit: "now", n: 0 };
};
