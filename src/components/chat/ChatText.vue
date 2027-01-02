<script>
// The text of a Discord message with its formatting, drawn from nodes alone so
// that no HTML from a message reaches the page

import {
  chatNodes,
  hasSpoiler,
  isOnlyEmoji,
  maskSpoilers,
} from "../../utils/chatMarkup";
import { textWithoutImages } from "../../utils/chatImages";
import { loadChatParser } from "../../utils/chatParser";

const URL_PATTERN = /(https?:\/\/[^\s<>"]+)/i;
const PUNCTUATION = /["'.,:;!?\]}]/;

const countOf = (text, char) => text.split(char).length - 1;

// A URL without the punctuation that ends a sentence around it. A closing
// bracket is the URL's if it closes one of the URL's own
const trimURL = (url) => {
  let end = url.length;
  while (
    PUNCTUATION.test(url[end - 1]) ||
    (url[end - 1] === ")" &&
      countOf(url.slice(0, end), ")") > countOf(url.slice(0, end), "("))
  ) {
    end--;
  }
  return url.slice(0, end);
};

// Text as the parts that are URLs and the parts between them
const splitLinks = (text) => {
  const parts = [];
  let plain = "";
  text.split(URL_PATTERN).forEach((part, i) => {
    const url = i % 2 ? trimURL(part) : "";
    // Not a scheme with nothing after it
    if (/^https?:\/\/./i.test(url)) {
      parts.push({ text: plain }, { url });
      plain = part.slice(url.length);
    } else {
      plain += part;
    }
  });
  parts.push({ text: plain });
  return parts.filter((part) => part.url || part.text);
};

// The nodes that only put an element around their children
const ELEMENTS = {
  bold: "strong",
  italic: "em",
  underline: "u",
  strike: "s",
  quote: "blockquote",
  heading: "div",
};

// What comes before each kind of mention's name, and where the message has the
// names
const MENTIONS = {
  user: { prefix: "@", names: "users" },
  role: { prefix: "@", names: "roles" },
  channel: { prefix: "#", names: "channels" },
};

const BLOCKS = ["quote", "heading", "codeBlock"];

const hasBlock = (nodes) =>
  nodes.some(
    ({ type, children }) =>
      BLOCKS.includes(type) || (children && hasBlock(children))
  );

export default {
  name: "ChatText",
  props: {
    // One of the store's chat messages
    message: { type: Object, required: true },
    // The reader's Discord id
    userId: { type: String, default: null },
  },
  data() {
    return {
      // The message's content, parsed, or null to draw its plain text
      nodes: null,
      // Whether the parser couldn't be loaded
      isUnparsed: false,
      // Where in the nodes the spoilers are that have been pressed
      shownSpoilers: [],
      // The ids of the emoji whose images couldn't be loaded
      failedEmoji: [],
    };
  },
  computed: {
    isJumbo() {
      return (
        Boolean(this.nodes) &&
        // Whose names are drawn instead
        !this.failedEmoji.length &&
        isOnlyEmoji(this.nodes)
      );
    },
  },
  methods: {
    async parse() {
      const { content } = this.message;
      this.shownSpoilers = [];
      this.failedEmoji = [];
      if (!content) {
        this.nodes = null;
        return;
      }
      let parser;
      try {
        parser = await loadChatParser();
      } catch (error) {
        // The plain text will do
        console.warn(error);
        this.isUnparsed = true;
        return;
      }
      if (content === this.message.content) {
        this.nodes = Object.freeze(chatNodes(content, parser));
      }
    },
    // The message before it's parsed, which never shows a spoiler
    drawPlain(h) {
      const { content } = this.message;
      let text = textWithoutImages(this.message);
      if (content && hasSpoiler(content)) {
        text = this.isUnparsed ? maskSpoilers(text) : "…";
      }
      return splitLinks(text).map(({ url, text }) =>
        url ? this.drawLink(h, url, [url]) : text
      );
    },
    // `isHidden` is whether they're in a spoiler that hasn't been pressed
    drawNodes(h, nodes, path = "", isHidden = false) {
      return nodes.map((node, i) =>
        // A code block has ended its line already
        node.type === "break" && i && nodes[i - 1].type === "codeBlock"
          ? null
          : this.drawNode(h, node, `${path}/${i}`, isHidden)
      );
    },
    drawNode(h, node, path, isHidden) {
      const { type, children } = node;
      if (ELEMENTS[type]) {
        return h(
          ELEMENTS[type],
          { class: `chat-${type}` },
          this.drawNodes(h, children, path, isHidden)
        );
      }
      switch (type) {
        case "code":
          return h("code", { class: "chat-code" }, [node.text]);
        case "codeBlock":
          return h("pre", { class: "chat-code-block" }, [node.text]);
        case "link":
          return this.drawLink(
            h,
            node.url,
            this.drawNodes(h, children, path, isHidden),
            node.url
          );
        case "spoiler":
          return this.drawSpoiler(h, children, path, isHidden);
        case "user":
        case "role":
        case "channel":
        case "everyone":
        case "here":
          return this.drawMention(h, node);
        case "emoji":
          return this.drawEmoji(h, node, path, isHidden);
        case "time":
          return this.drawTime(h, node.date);
        case "break":
          return "\n";
        default:
          return node.text || "";
      }
    },
    drawLink(h, href, children, title) {
      return h(
        "a",
        {
          class: "chat-link",
          attrs: { href, title, target: "_blank", rel: "noopener noreferrer" },
        },
        children
      );
    },
    drawMention(h, { type, id }) {
      let text = `@${type}`;
      if (MENTIONS[type]) {
        const { prefix, names } = MENTIONS[type];
        const name = this.message.mentions[names][id];
        text = name ? prefix + name : this.$t("unknownMention");
      }
      const isMe = type === "user" && id === this.userId;
      return h(
        "span",
        { class: { "chat-mention": true, "chat-mention--me": isMe } },
        [text]
      );
    },
    drawEmoji(h, { id, name, animated }, path, isHidden) {
      const text = `:${name}:`;
      if (this.failedEmoji.includes(id)) {
        return text;
      }
      if (isHidden) {
        // Its place, so that nothing is asked for before it's shown
        return h("span", { class: "chat-emoji" });
      }
      const file = `${id}.${animated ? "gif" : "webp"}`;
      const size = this.isJumbo ? 96 : 48;
      return h("img", {
        // So that an error is never that of the emoji that was here before
        key: `${path}:${id}`,
        class: "chat-emoji",
        attrs: {
          alt: text,
          title: text,
          crossorigin: "anonymous",
          referrerpolicy: "no-referrer",
          loading: "lazy",
          // Last, as setting it is what loads it
          src: `https://cdn.discordapp.com/emojis/${file}?size=${size}`,
        },
        on: { error: () => this.failedEmoji.push(id) },
      });
    },
    // In the reader's locale and time zone
    drawTime(h, date) {
      const inFull = { dateStyle: "full", timeStyle: "short" };
      return h(
        "time",
        {
          attrs: {
            datetime: date.toISOString(),
            title: date.toLocaleString([], inFull),
          },
        },
        [
          date.toLocaleString([], {
            dateStyle: "medium",
            timeStyle: "short",
          }),
        ]
      );
    },
    drawSpoiler(h, children, path, isHidden) {
      const isShown = this.shownSpoilers.includes(path);
      const show = () => this.shownSpoilers.push(path);
      return h(
        "span",
        {
          class: {
            "chat-spoiler": true,
            "chat-spoiler--shown": isShown,
            "chat-spoiler--block": hasBlock(children),
          },
          attrs: isShown
            ? // Still focusable, so that showing it doesn't lose the focus
              { tabindex: "-1" }
            : {
                role: "button",
                tabindex: "0",
                "aria-label": this.$t("Spoiler"),
                // Enter and Space aren't the game's hotkeys (boot/shortkey)
                "data-own-keys": "",
              },
          on: isShown
            ? {}
            : {
                click: (event) => {
                  // Not followed, if it's in a link's label
                  event.preventDefault();
                  show();
                },
                keydown: (event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    show();
                  }
                },
              },
        },
        // Hidden by its own element, so that its links can't be pressed
        [
          h(
            "span",
            { class: "chat-spoiler-content" },
            this.drawNodes(h, children, path, isHidden || !isShown)
          ),
        ]
      );
    },
  },
  watch: {
    "message.content": { handler: "parse", immediate: true },
  },
  render(h) {
    return h(
      "div",
      { class: { "chat-text": true, "chat-text--jumbo": this.isJumbo } },
      this.nodes ? this.drawNodes(h, this.nodes) : this.drawPlain(h)
    );
  },
};
</script>

<style lang="scss">
.chat-text {
  // What follows it goes on from its last line
  display: inline;
  white-space: pre-wrap;
  word-break: break-word;
  &--jumbo {
    font-size: 2em;
    line-height: 1.4;
  }
}
.chat-link {
  color: inherit;
}
.chat-heading {
  font-weight: bold;
}
.chat-quote {
  margin: 0;
  padding: 0 0 0 8px;
  border: 0 solid currentColor;
  border-left-width: 3px;
  font-size: inherit;
}
.chat-code,
.chat-code-block {
  font-family: "Source Code Pro", monospace;
  font-size: 0.9em;
  border-radius: $generic-border-radius;
  background: var(--q-color-panelOpaque);
  color: var(--q-color-textDark);
  body.panelDark & {
    color: var(--q-color-textLight);
  }
}
.chat-code {
  padding: 1px 4px;
}
.chat-code-block {
  margin: 4px 0;
  padding: 4px 8px;
  white-space: pre;
  word-break: normal;
  overflow-x: auto;
}
.chat-mention {
  padding: 0 2px;
  border-radius: $generic-border-radius;
  box-decoration-break: clone;
  background: color-mix(in srgb, currentColor 15%, transparent);
  &--me {
    background: var(--q-color-primary);
    color: var(--q-color-textDark);
    body.primaryDark & {
      color: var(--q-color-textLight);
    }
  }
}
// Of a fixed size, so that nothing moves once it loads
.chat-emoji {
  display: inline-block;
  width: 1.375em;
  height: 1.375em;
  object-fit: contain;
  vertical-align: middle;
}
.chat-spoiler {
  border-radius: $generic-border-radius;
  &--block {
    display: inline-block;
    max-width: 100%;
    vertical-align: top;
  }
  &:not(.chat-spoiler--shown) {
    background: currentColor;
    cursor: pointer;
    > .chat-spoiler-content {
      visibility: hidden;
    }
    &:focus-visible {
      outline: 2px solid var(--q-color-primary);
      outline-offset: 2px;
    }
  }
}
</style>
