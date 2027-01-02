// Unit tests for how a Discord message's text becomes the nodes the chat
// draws, with the real parser. Run: yarn test:unit
import { test } from "node:test";
import assert from "node:assert/strict";

import { chatNodes, isOnlyEmoji } from "../../src/utils/chatMarkup.js";
import { loadChatParser } from "../../src/utils/chatParser.js";

const parse = await loadChatParser();
const MASK = "▮▮▮▮";
const nodes = (content) => chatNodes(content, parse);
const text = (text) => ({ type: "text", text });

const depth = (nodes) =>
  Math.max(0, ...nodes.map(({ children }) => 1 + depth(children || [])));

/** All the text of these nodes, for checking that none is lost */
const allText = (nodes) =>
  nodes.map((node) => node.text ?? allText(node.children || [])).join("");

test("plain text is one text node", () => {
  for (const content of ["Hello, you: that's 1. a5 (good)!", "a \\* b_c 🙂"]) {
    assert.deepEqual(nodes(content), [text(content.replace("\\", ""))]);
  }
  assert.deepEqual(nodes(""), []);
});

test("each mark becomes its node", () => {
  const marked = nodes("**a** *b* __c__ ~~d~~ ||e|| `f`");
  assert.deepEqual(
    marked.filter(({ type }) => type !== "text"),
    [
      { type: "bold", children: [text("a")] },
      { type: "italic", children: [text("b")] },
      { type: "underline", children: [text("c")] },
      { type: "strike", children: [text("d")] },
      { type: "spoiler", children: [text("e")] },
      { type: "code", text: "f" },
    ]
  );
  assert.deepEqual(nodes("***a***"), [
    { type: "italic", children: [{ type: "bold", children: [text("a")] }] },
  ]);
});

test("a heading and line breaks", () => {
  assert.deepEqual(nodes("## Hi\none\ntwo"), [
    { type: "heading", children: [text("Hi")] },
    text("one"),
    { type: "break" },
    text("two"),
  ]);
});

test("a quote and a code block", () => {
  assert.deepEqual(nodes("> hi"), [{ type: "quote", children: [text("hi")] }]);
  assert.deepEqual(nodes("```js\nlet a;\n  **b**\n```"), [
    { type: "codeBlock", text: "let a;\n  **b**", lang: "js" },
  ]);
});

test("a code block's first line is its language only if it's one word", () => {
  for (const [content, lang, code] of [
    ["```js\nlet a;\n```", "js", "let a;"],
    ["```C++\n\n\n  a\n\nb\n\n```", "C++", "  a\n\nb"],
    ["```\nlet a;\nb\n```", "", "let a;\nb"],
    ["```one line```", "", "one line"],
    ["```let a;\nlet b;\n```", "", "let a;\nlet b;"],
    // With no code after it, a language is the code
    ["```js\n```", "", "js"],
    ["```js```", "", "js"],
  ]) {
    assert.deepEqual(nodes(content), [{ type: "codeBlock", text: code, lang }]);
  }
  assert.deepEqual(nodes("a\n```js\nb\n```\nc"), [
    text("a"),
    { type: "break" },
    { type: "codeBlock", text: "b", lang: "js" },
    { type: "break" },
    text("c"),
  ]);
  assert.deepEqual(nodes("```js\nb"), [
    text("```js"),
    { type: "break" },
    text("b"),
  ]);
});

test("mentions and custom emoji carry their ids", () => {
  const ids = nodes("<@1> <@&2> <#3> <:tak:5> <a:spin:6> @everyone");
  assert.deepEqual(
    ids.filter(({ type }) => type !== "text"),
    [
      { type: "user", id: "1" },
      { type: "role", id: "2" },
      { type: "channel", id: "3" },
      { type: "emoji", id: "5", name: "tak", animated: false },
      { type: "emoji", id: "6", name: "spin", animated: true },
      { type: "everyone" },
    ]
  );
  assert.deepEqual(nodes("<@!123456789012345678>@here"), [
    { type: "user", id: "123456789012345678" },
    { type: "here" },
  ]);
});

test("a timestamp is a date, unless there's no such date", () => {
  assert.deepEqual(nodes("<t:1700000000:R>"), [
    { type: "time", date: new Date(1700000000000) },
  ]);
  const never = "<t:99999999999999:R>";
  assert.deepEqual(nodes(never), [text(never)]);
});

test("what has no node of its own stays as it was written", () => {
  for (const content of [
    "</play now:123456789012345678>",
    "<123456789012345678:customize>",
    "-# small",
    "- one",
    "¯\\_(ツ)_/¯",
  ]) {
    assert.deepEqual(nodes(content), [text(content)]);
  }
});

test("a link is kept only for http and https", () => {
  assert.deepEqual(nodes("[x](https://a.b)"), [
    { type: "link", url: "https://a.b", children: [text("x")] },
  ]);
  assert.deepEqual(nodes('[**x**](<http://a.b/c_(d)> "title")'), [
    {
      type: "link",
      url: "http://a.b/c_(d)",
      children: [{ type: "bold", children: [text("x")] }],
    },
  ]);
  for (const content of ["https://a.b/c", "<https://a.b/c>"]) {
    assert.deepEqual(nodes(content), [
      { type: "link", url: "https://a.b/c", children: [text("https://a.b/c")] },
    ]);
  }
  for (const content of [
    "[x](javascript:alert(1))",
    "[x](data:text/html,y)",
    "[x](//a.b)",
    "<javascript:/alert(1)>",
    "<img src=x onerror=alert(1)>",
  ]) {
    assert.deepEqual(nodes(content), [text(content)]);
  }
});

test("a parser's link to any other address is text", () => {
  const children = [{ type: "strong", content: [parsedText("x")] }];
  for (const [type, source] of [
    ["link", "[**x**](javascript:alert(1))"],
    ["autolink", "<javascript:alert(1)>"],
    ["url", "javascript:alert(1)"],
  ]) {
    const target = "javascript:alert(1)";
    assert.deepEqual(
      chatNodes(source, () => [{ type, target, content: children }]),
      [text(source)]
    );
  }
});

test("a link's label holds no other link", () => {
  assert.deepEqual(nodes("[see https://c.d](https://a.b)"), [
    { type: "link", url: "https://a.b", children: [text("see https://c.d")] },
  ]);
});

test("a link labelled with another address is its source", () => {
  for (const [label, target] of [
    ["https://ptn.ninja", "https://elsewhere.example"],
    ["http://ptn.ninja/a", "https://ptn.ninja/b"],
    ["https://ptn.ninja@elsewhere.example", "https://elsewhere.example"],
    ["https://", "https://elsewhere.example"],
    ["ptn.ninja", "https://elsewhere.example"],
    ["PTN.ninja/a?b", "https://elsewhere.example/a?b"],
    ["ptn.ninja", "https://ptn.ninja@elsewhere.example"],
    ["ptn.ninja", "https://ptn.ninja.elsewhere.example"],
    ["ptn\u200b.ninja", "https://elsewhere.example"],
  ]) {
    const source = `[${label}](${target})`;
    assert.deepEqual(nodes(source), [text(source)]);
  }
  // Its formatting stays, and so a spoiler hides what it did
  assert.deepEqual(nodes("a [||ptn.ninja||](https://b.example) c"), [
    text("a ["),
    { type: "spoiler", children: [text("ptn.ninja")] },
    text("](https://b.example) c"),
  ]);
});

test("a link labelled with its own address, or with none, is a link", () => {
  for (const [label, url] of [
    ["https://ptn.ninja/a", "https://ptn.ninja/a"],
    ["ptn.ninja/a", "https://ptn.ninja/a"],
    ["PTN.Ninja", "https://ptn.ninja"],
    ["ptn.ninja", "https://ptn.ninja/a?b=c"],
    ["the site", "https://ptn.ninja"],
    ["1.a5", "https://ptn.ninja"],
    ["v3.10", "https://ptn.ninja"],
    ["Wait...what", "https://ptn.ninja"],
    ["game.ptn", "https://ptn.ninja"],
    ["me@ptn.ninja", "https://elsewhere.example"],
  ]) {
    assert.deepEqual(nodes(`[${label}](${url})`), [
      { type: "link", url, children: [text(label)] },
    ]);
  }
});

test("deep nesting is flattened", () => {
  const quotes = nodes("> ".repeat(11) + "deep");
  assert.ok(depth(quotes) <= 10);
  assert.match(allText(quotes), /deep$/);

  // Discord's quotes don't nest, so the parser never returns this
  let tree = [parsedText("deep")];
  for (let i = 0; i < 11; i++) {
    tree = [{ type: "blockQuote", content: tree }];
  }
  const flattened = chatNodes("", () => tree);
  assert.equal(depth(flattened), 10);
  assert.match(allText(flattened), /deep$/);
});

test("a parser that throws gives the text back", () => {
  const content = "**a** <@1>";
  const thrower = () => {
    throw new Error("No rule");
  };
  assert.deepEqual(chatNodes(content, thrower), [text(content)]);
  assert.deepEqual(
    chatNodes(content, () => [{ type: "unheardOf" }]),
    [text(content)]
  );
});

test("a spoiler that can't be drawn as one is masked", () => {
  // Nested past the limit
  let tree = [
    parsedText("a "),
    { type: "spoiler", content: [{ type: "em", content: [parsedText("b")] }] },
    parsedText(" c"),
  ];
  for (let i = 0; i < 11; i++) {
    tree = [{ type: "strong", content: tree }];
  }
  assert.equal(allText(chatNodes("", () => tree)), `****a ${MASK} c****`);

  // In the label of a link that's only text
  const link = {
    type: "link",
    target: "javascript:alert(1)",
    content: [{ type: "spoiler", content: [parsedText("b")] }],
  };
  assert.deepEqual(
    chatNodes("", () => [link]),
    [text(`[${MASK}](javascript:alert(1))`)]
  );

  // In a message that can't be parsed
  const thrower = () => {
    throw new Error("No rule");
  };
  for (const [content, masked] of [
    ["a ||b|| c ||d|| e", `a ${MASK} c ${MASK} e`],
    ["a ||b", `a ${MASK}`],
    ["a **||** ||b|| **||**", `a **${MASK}`],
  ]) {
    assert.deepEqual(chatNodes(content, thrower), [text(masked)]);
  }
});

test("a hostile message takes no time", () => {
  const fill = (part) => part.repeat(4000 / part.length);
  for (const content of [
    "[x](" + "(\\)".repeat(1000),
    "[x](https://a" + "(\\)".repeat(1000),
    fill("[x]("),
    fill("[a](b"),
    fill("[x](https://a"),
    fill("[[a]"),
    fill("> ||"),
    fill("||**__~~"),
    "> " + fill("||**__~~a"),
    fill("**"),
    fill("_"),
    fill("a"),
    "```a" + "\n".repeat(400) + "x",
    "```a" + "\n".repeat(3990) + "x",
    "```" + "\n".repeat(3990),
    "```a" + "\nb".repeat(1900) + "\n".repeat(100),
    "```" + "\n".repeat(3990) + "```",
    fill("\n"),
    fill("> \n"),
    fill("> a\n"),
    fill("```\n"),
    fill("```a\n"),
    fill("# \n"),
  ]) {
    const start = performance.now();
    nodes(content);
    const elapsed = performance.now() - start;
    assert.ok(
      elapsed < 1000,
      `${JSON.stringify(content.slice(0, 20))}… took ${elapsed} ms`
    );
  }
});

test("only emoji", () => {
  const only = (content) => isOnlyEmoji(nodes(content));
  for (const content of [
    "<:tak:5> 🙂",
    "👨‍👩‍👧 👍🏽 ❤️\n🇫🇷 1️⃣",
    "🙂".repeat(27),
    "<:tak:5>".repeat(27),
  ]) {
    assert.equal(only(content), true, content);
  }
  for (const content of [
    "hi 🙂",
    "12",
    "",
    " ",
    "**🙂**",
    "🙂 <@1>",
    "🙂".repeat(28),
    "<:tak:5>".repeat(14) + "🙂".repeat(14),
  ]) {
    assert.equal(only(content), false, content);
  }
});

/** A text node as the parser writes it */
function parsedText(content) {
  return { type: "text", content };
}
