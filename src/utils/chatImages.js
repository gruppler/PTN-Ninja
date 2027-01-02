// The images posted with a Discord message, which takBot keeps copies of

// The box a thumbnail fits in, and the least room there is to press one
const MAX_WIDTH = 320;
const MAX_HEIGHT = 240;
const MIN_SIDE = 48;

// How large a box an image gets in the chat, in whole pixels: that of the image
// within the limits, never enlarged, but with room to press a small one
export const thumbSize = ({ width, height }) => {
  const scale = Math.min(1, MAX_WIDTH / width, MAX_HEIGHT / height);
  const side = (length) => Math.max(MIN_SIDE, Math.round(length * scale));
  return { width: side(width), height: side(height) };
};

// Where to fetch an image from, or null if there's no copy of it to fetch
export const sourceOf = ({ url }) => (/^https:\/\//i.test(url) ? url : null);

// A message's plain text without the lines that are only an image's address
export const textWithoutImages = ({ text, images }) => {
  const links = images.map(({ link }) => link);
  return String(text || "")
    .split("\n")
    .filter((line) => !links.includes(line))
    .join("\n");
};
