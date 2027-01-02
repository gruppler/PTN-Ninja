<script>
// The text of a Discord message with its formatting, drawn from nodes alone so
// that no HTML from a message reaches the page

import { chatNodes } from "../../utils/chatMarkup";
import { loadChatParser } from "../../utils/chatParser";

import { format } from "date-fns";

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

const SPOILER = "||";
const MASK = "▮▮▮▮";

// Whether the text has other marks, which can change which of the spoilers' go
// together, or one that goes with no other, as when it was cut short
const isAmbiguous = (text) =>
  /[`\\<>#*_~[]|https?:\/\//i.test(text) ||
  text.split(SPOILER).length % 2 === 0;

// Text without its spoilers, for when it can't be parsed. Where it isn't clear
// which marks go together, all from the first on is hidden
const maskSpoilers = (text) => {
  const start = text.indexOf(SPOILER);
  if (start < 0) {
    return text;
  }
  return isAmbiguous(text)
    ? text.slice(0, start) + MASK
    : text.replace(/\|\|[^]+?\|\|/g, MASK);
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
    };
  },
  methods: {
    async parse() {
      const { content } = this.message;
      this.shownSpoilers = [];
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
      let text = String(this.message.text || "");
      if (content && content.includes(SPOILER)) {
        text = this.isUnparsed ? maskSpoilers(text) : "…";
      }
      return splitLinks(text).map(({ url, text }) =>
        url ? this.drawLink(h, url, [url]) : text
      );
    },
    drawNodes(h, nodes, path = "") {
      return nodes.map((node, i) =>
        // A code block has ended its line already
        node.type === "break" && i && nodes[i - 1].type === "codeBlock"
          ? null
          : this.drawNode(h, node, `${path}/${i}`)
      );
    },
    drawNode(h, node, path) {
      const { type, children } = node;
      if (ELEMENTS[type]) {
        return h(
          ELEMENTS[type],
          { class: `chat-${type}` },
          this.drawNodes(h, children, path)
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
            this.drawNodes(h, children, path),
            node.url
          );
        case "spoiler":
          return this.drawSpoiler(h, children, path);
        default:
          return this.plainText(node);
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
    drawSpoiler(h, children, path) {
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
            this.drawNodes(h, children, path)
          ),
        ]
      );
    },
    // What a node without an element of its own reads
    plainText({ type, text, id, name, date }) {
      const { users, roles, channels } = this.message.mentions;
      switch (type) {
        case "break":
          return "\n";
        case "user":
          return users[id] ? `@${users[id]}` : `<@${id}>`;
        case "role":
          return roles[id] ? `@${roles[id]}` : `<@&${id}>`;
        case "channel":
          return channels[id] ? `#${channels[id]}` : `<#${id}>`;
        case "everyone":
        case "here":
          return `@${type}`;
        case "emoji":
          return `:${name}:`;
        case "time":
          return format(date, this.$t("format.date-time-full"));
        default:
          return text || "";
      }
    },
  },
  watch: {
    "message.content": { handler: "parse", immediate: true },
  },
  render(h) {
    return h(
      "div",
      { class: "chat-text" },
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
