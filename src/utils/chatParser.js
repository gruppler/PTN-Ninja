// Discord's Markdown parser, which only the chat needs, so it's fetched when a
// chat first shows

// [label](address "title"), where the label may hold one pair of brackets and
// the address one of parentheses. The library's own pattern takes exponential
// time on some short messages, which freezes the page; in this one, no two
// alternatives start alike. Like Discord, it only knows links to web pages
const LINK =
  /^\[((?:\\[^]|[^[\]\\]|\[[^[\]]*\])+)\]\(\s*<?(https?:\/\/(?:[^\s()<>]|\([^\s()<>]*\))+)>?(?:\s+"([^"]*)")?\s*\)/i;

// ```lang, a new line and the code, or the code alone. The library's pattern can
// split a run of newlines between four parts of itself, so that a fence nobody
// closes freezes the page
const CODE_BLOCK = /^```(?:([a-z0-9_+\-.#]+)\n)?([^]+?)```/i;

// The library's patterns want ids of at least 17 digits. takBot finds names for
// ids of any length
const IDS = {
  user: /^<@!?(\d+)>/,
  role: /^<@&(\d+)>/,
  channel: /^<#(\d+)>/,
  emoji: /^<(a)?:(\w{2,32}):(\d+)>/,
};

// Left as they're written
const PLAIN = ["guildNavigation", "slashCommand", "subtext", "twemoji"];

const createParser = ({ SimpleMarkdown, rulesExtended }) => {
  const rules = {
    ...rulesExtended,
    link: {
      ...rulesExtended.link,
      match: (source) => LINK.exec(source),
    },
    codeBlock: {
      ...rulesExtended.codeBlock,
      match: (source) => CODE_BLOCK.exec(source),
      parse: ([, lang, code]) => ({
        lang: lang || "",
        content: code.replace(/^\n+/, "").replace(/\n+$/, ""),
      }),
    },
  };
  Object.keys(IDS).forEach((type) => {
    rules[type] = {
      ...rules[type],
      match: (source) => IDS[type].exec(source),
    };
  });
  PLAIN.forEach((type) => delete rules[type]);
  // Before any rule runs, this turns each tab into four spaces
  const parse = SimpleMarkdown.parserFor(rules);
  return (content) => parse(content, { inline: true });
};

let parser = null;

// Resolves to a function that parses a message's text into a tree. A failed
// fetch is tried again at the next call
export const loadChatParser = () => {
  if (!parser) {
    parser = import(
      /* webpackChunkName: "chat-parser" */ "discord-markdown-parser"
    ).then(createParser);
    parser.catch(() => {
      parser = null;
    });
  }
  return parser;
};
