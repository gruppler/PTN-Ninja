// A Discord message's text as the nodes the chat draws. They're PTN Ninja's
// own, so that nothing else depends on the parser's.

// How many levels of nodes there can be, so that a crafted message can't make
// the page recurse without end
const MAX_DEPTH = 10;

const MAX_ONLY_EMOJI = 27;

const SPOILER = "||";
const MASK = "▮▮▮▮";

// Whether the text may have a spoiler in it
export const hasSpoiler = (text) => text.includes(SPOILER);

// Whether the text has other marks, which can change which of the spoilers' go
// together, or one that goes with no other, as when it was cut short
const isAmbiguous = (text) =>
  /[`\\<>#*_~[]|https?:\/\//i.test(text) ||
  text.split(SPOILER).length % 2 === 0;

// Text without its spoilers, for when they can't be drawn as such. Where it
// isn't clear which marks go together, all from the first on is hidden
export const maskSpoilers = (text) => {
  const start = text.indexOf(SPOILER);
  if (start < 0) {
    return text;
  }
  return isAmbiguous(text)
    ? text.slice(0, start) + MASK
    : text.replace(/\|\|[^]+?\|\|/g, MASK);
};

const CONTAINERS = {
  strong: "bold",
  em: "italic",
  underline: "underline",
  strikethrough: "strike",
  spoiler: "spoiler",
  blockQuote: "quote",
  heading: "heading",
};

const isLink = ({ type }) =>
  type === "link" || type === "autolink" || type === "url";

// The parser keeps no source, so this writes a node's again, but for what a
// spoiler hides
const SOURCES = {
  strong: (content) => `**${content}**`,
  em: (content) => `*${content}*`,
  underline: (content) => `__${content}__`,
  strikethrough: (content) => `~~${content}~~`,
  spoiler: () => MASK,
  blockQuote: (content) => content.replace(/^(?=[^])/gm, "> "),
  heading: (content, { level }) => `${"#".repeat(level)} ${content}\n`,
  inlineCode: (content) => `\`${content}\``,
  codeBlock: (content, { lang }) => `\`\`\`${lang}\n${content}\n\`\`\``,
  link: (content, { target }) => `[${content}](${target})`,
  autolink: (_, { target }) => `<${target}>`,
  url: (_, { target }) => target,
  br: () => "\n",
  user: (_, { id }) => `<@${id}>`,
  role: (_, { id }) => `<@&${id}>`,
  channel: (_, { id }) => `<#${id}>`,
  everyone: () => "@everyone",
  here: () => "@here",
  emoji: (_, { animated, name, id }) =>
    `<${animated ? "a" : ""}:${name}:${id}>`,
  timestamp: (_, { timestamp, format }) =>
    `<t:${timestamp}${format ? `:${format}` : ""}>`,
};

const sourceOf = (node) => {
  const content = Array.isArray(node.content)
    ? node.content.map(sourceOf).join("")
    : node.content;
  const source = SOURCES[node.type]
    ? SOURCES[node.type](content, node)
    : content;
  if (typeof source !== "string") {
    throw new Error(`Unknown chat markup: ${node.type}`);
  }
  return source;
};

const DOMAIN = /^(?:[^.]+\.)+(?:[a-z]{2,}|xn--[a-z\d-]+)\.?$/;
// Names of files, which look like domains but whose endings none has
const FILE = /\.(?:gif|html?|jpe?g|js|json|pdf|png|ptn|tps|txt|webp)$/;

// The text that nodes show, with a space for each that isn't text
const labelOf = (nodes) =>
  nodes
    .map(({ text, children }) => (children ? labelOf(children) : text ?? " "))
    .join("");

// Whether a link's label is an address, with or without its scheme, and the link
// goes to another. A site alone may stand for any address on it
const isMisleading = (label, target) => {
  // Without the characters that don't show
  label = label.replace(/\p{Cf}/gu, "").trim();
  if (!label || /\s/.test(label)) {
    return false;
  }
  const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(label);
  let shown;
  try {
    shown = new URL(hasScheme ? label : `https://${label}`);
  } catch (error) {
    return hasScheme;
  }
  const { hostname, username } = shown;
  if (
    !hasScheme &&
    (username || !DOMAIN.test(hostname) || FILE.test(hostname))
  ) {
    return false;
  }
  let real;
  try {
    real = new URL(target);
  } catch (error) {
    return true;
  }
  const pathOf = ({ pathname, search, hash }) => pathname + search + hash;
  return (
    shown.host !== real.host ||
    username !== real.username ||
    (pathOf(shown) !== "/" && pathOf(shown) !== pathOf(real))
  );
};

const toNode = (node, depth, inLink) => {
  const { type, content, id } = node;
  const children = () => toNodes(content, depth + 1, inLink || isLink(node));
  if (CONTAINERS[type]) {
    return { type: CONTAINERS[type], children: children() };
  }
  if (isLink(node) && /^https?:\/\//i.test(node.target)) {
    return { type: "link", url: node.target, children: children() };
  }
  switch (type) {
    case "inlineCode":
      return { type: "code", text: content };
    case "codeBlock":
      return { type: "codeBlock", text: content, lang: node.lang };
    case "user":
    case "role":
    case "channel":
      return { type, id };
    case "everyone":
    case "here":
      return { type };
    case "emoji":
      return { type, id, name: node.name, animated: node.animated };
    case "timestamp": {
      const date = new Date(node.timestamp * 1000);
      if (!isNaN(date)) {
        return { type: "time", date };
      }
      break;
    }
    case "br":
      return { type: "break" };
  }
  return { type: "text", text: sourceOf(node) };
};

// The nodes at `depth`, with neighbouring texts joined
const toNodes = (parsed, depth, inLink) => {
  if (depth >= MAX_DEPTH) {
    return [{ type: "text", text: parsed.map(sourceOf).join("") }];
  }
  const nodes = [];
  const add = (node) => {
    const last = nodes[nodes.length - 1];
    if (node.type === "text" && last && last.type === "text") {
      last.text += node.text;
    } else {
      nodes.push(node);
    }
  };
  parsed.forEach((node) => {
    if (inLink && isLink(node)) {
      // A link can't hold another
      toNodes(node.content, depth, inLink).forEach(add);
    } else {
      const made = toNode(node, depth, inLink);
      if (
        node.type === "link" &&
        made.type === "link" &&
        isMisleading(labelOf(made.children), made.url)
      ) {
        // As it's written, like Discord, but with any spoiler in it hidden
        add({ type: "text", text: "[" });
        made.children.forEach(add);
        add({ type: "text", text: `](${made.url})` });
      } else {
        add(made);
      }
    }
  });
  return nodes;
};

// `content` as nodes, where `parse` is what loadChatParser resolves to:
//   { type: "text", text }
//   { type: "bold" | "italic" | "underline" | "strike" | "spoiler" | "quote" |
//     "heading", children }
//   { type: "code", text } and { type: "codeBlock", text, lang }
//   { type: "link", url, children }, to http and https alone, and never with
//     another address as its label
//   { type: "user" | "role" | "channel", id }, { type: "everyone" | "here" }
//   { type: "emoji", id, name, animated }, for Discord's custom emoji
//   { type: "time", date }
//   { type: "break" }
// Anything else is text, as is all of it if it can't be parsed. A spoiler in
// such text is masked
export const chatNodes = (content, parse) => {
  try {
    return toNodes(parse(content), 1, false);
  } catch (error) {
    return [{ type: "text", text: maskSpoilers(content) }];
  }
};

// A flag, a keycap, or a picture with its variations and those joined to it
const EMOJI =
  /\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?[\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*/gu;

// Whether a message is a few emoji and nothing else, which are drawn larger
export const isOnlyEmoji = (nodes) => {
  let count = 0;
  for (const { type, text } of nodes) {
    if (type === "emoji") {
      count++;
    } else if (type === "text") {
      const rest = text.replace(EMOJI, () => {
        count++;
        return "";
      });
      if (rest.trim()) {
        return false;
      }
    } else if (type !== "break") {
      return false;
    }
  }
  return count > 0 && count <= MAX_ONLY_EMOJI;
};
