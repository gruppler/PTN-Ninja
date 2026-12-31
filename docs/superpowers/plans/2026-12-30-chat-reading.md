# Richer Discord Chat, Part 1: Reading — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show a Discord game's chat in PTN Ninja with its formatting, mentions, custom emoji, and what each reply answers.

**Architecture:** takBot stores each message's raw Discord text beside the plain text it stores today, with the names its mentions refer to and a one-line excerpt of the message a reply answers. PTN Ninja parses the raw text into a tree with `discord-markdown-parser`, turns that into its own small node format in a pure module, and draws it with a render-function component. No HTML from a message is ever inserted.

**Tech Stack:** takBot — Node 18 CommonJS, discord.js 14.28, `node:test`, Firestore Admin SDK. PTN Ninja — Vue 2, Quasar 1.22, Vuex 3, Firebase JS SDK v8, Playwright, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-30-discord-chat-richer-design.md` (Part 1)

**Repositories:** Task 1 is in `/home/gruppler/Projects/takBot-mirror` (branch `mirror`). Tasks 2–6 are in `/home/gruppler/Projects/PTN-Ninja-online` (branch `online`).

**Starts after:** the seeks plan. Task 1 touches nothing seeks touches and may run alongside it.

## Global Constraints

- No raw HTML from a message reaches the page: no `v-html`, no `innerHTML`, no `domProps.innerHTML`. Everything is drawn from nodes.
- A link is followed only when its address starts `http://` or `https://`; it opens in a new tab with `rel="noopener noreferrer"`.
- `text` (the plain version) stays on every chat document and keeps its meaning.
- Messages mirrored before this ships have no `content` and are shown from `text`, exactly as today. No backfill.
- A chat document stays bounded: `content` at most 4,000 characters; `mentions` at most 50 entries across its three maps; `replyTo.text` at most 120 characters.
- The chat keeps PTN Ninja's themes: colours come from the theme's variables, never Discord's palette.
- takBot: tests under Node 18 only — `PATH=~/.nvm/versions/node/v18.20.5/bin:$PATH npm test` and `… npm run test:firestore`. Never read `auth.json`, `deploy.env`, `mirror.json` or key files.
- PTN Ninja: `CLAUDE.md` (Vuex only for a `Game`; i18n in its category, alphabetical; prettier; never edit `src/changelog.json`). The changelog is touched only in Task 6, after the owner approves the wording. Unit tests need Node 22; online e2e runs against the dev server on 8082 and the emulators the controller keeps running.
- No `Co-Authored-By` trailer. Commit locally; never push; never deploy.

## Decisions this plan builds in

The owner's (2026-12-30): the design, and this order.

Mine, to confirm or override:

1. **The parser is `discord-markdown-parser`** (1.3.1 when checked: returns a tree, no dependencies, Discord's own rule set). Task 2 starts by proving it builds in this project and measuring what it adds; if it fails either, Task 2 writes the small hand-made subset the design names instead, behind the same interface.
2. **PTN Ninja has its own node format**, made from the parser's tree in one pure module, so the component never depends on the library's node names.
3. **A reply to a message sent from PTN Ninja** shows that message's stored name; its `discordId` is taken from the stored chat document when there is one.
4. **Nesting deeper than 10 levels is flattened to text**, so a crafted message can't make the page recurse without end.
5. **Timestamps (`<t:…>`) are drawn as a local date and time**; slash-command and guild-navigation mentions are drawn as plain text.

## Review Focus

1. A message whose text is `<img src=x onerror=alert(1)>` or `[x](javascript:alert(1))`: shown as text, with no element or link made from it. (Tasks 2, 3)
2. A message edited in Discord to add a mention: the name appears, not an id. (Task 1)
3. A 4,000-character message of nested quotes and spoilers: drawn, without the tab freezing. (Task 2)
4. An old message with no `content`: looks exactly as it did before. (Task 3)
5. A custom emoji whose image fails to load: its `:name:` shows instead. (Task 4)

---

### Task 1: takBot stores what was really written

**Files:**

- Modify: `mirror/chat.js`, `mirror/store.js`, `README.md`
- Test: `test/mirror-chat.test.js`, `test/firestore/chat-store.test.js`

**Interfaces:**

- Produces: `richOf(msg)` in `mirror/chat.js` → `{ content, mentions }`. `content` is `msg.content` with attachment addresses appended one per line (as `storedText` does), trimmed and cut at 4,000. `mentions` is `{ users, roles, channels }`, each a map of id → name, holding only ids that appear in `content` as `<@id>`, `<@!id>`, `<@&id>` or `<#id>`; a user's name is their display name in the server, else their username; empty maps are left out, and `mentions` itself is left out when all are empty. At most 50 entries in all, in the order they appear.
- Produces: `replyOf(msg)` → a promise of `null` when the message isn't a reply, `{ id, gone: true }` when the answered message can't be fetched, else `{ id, discordId, name, text }` with `text` the first 120 characters of the answered message's `storedText`, `discordId` null for a webhook author unless the store holds that message.
- Produces: every chat document written by `onCreate`, catch-up and `record` carries `content`, and `mentions` and `replyTo` when they apply. `record` (a message sent from PTN Ninja) stores its text as `content` and no `mentions`.
- Produces: `store.editChat(id, { text, content, mentions, editedAt })` replaces all four; a `mentions` of `undefined` deletes the field.
- Consumes: `storedText`, `chatText`, `authorOf`, `create`, `caughtUp`, `onUpdate`.

- [ ] **Step 1: Write the failing tests** in `test/mirror-chat.test.js`:
  - "a message keeps its raw text and the names it mentions" — content `**hi** <@1> and <#9> <:tak:5>` with a member "Alice" (id 1) and a channel "games" (id 9): `content` is that string unchanged; `mentions` is `{ users: { 1: "Alice" }, channels: { 9: "games" } }`; `text` is what it is today.
  - "only what the text refers to is kept" — a mentioned user absent from `content` (a reply ping) isn't in `mentions`.
  - "a message with no mentions has no mentions field".
  - "an edit replaces the raw text and the names with it" — `store.editChat` is called with all four fields.
  - "a reply says what it answers" — `replyTo` is `{ id, discordId, name, text }` with `text` cut at 120.
  - "a reply to a message that's gone says so" — `fetchReference` rejects: `{ id, gone: true }`.
  - "caught-up messages carry the same fields".
  - "a message sent from PTN Ninja stores its text as content".
  - `test/firestore/chat-store.test.js`: "an edit replaces the text, content and mentions, and drops mentions when there are none".
- [ ] **Step 2: Run** both suites. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** `replyOf` is awaited inside the document promise `create` already builds, so the message is still read before the handler returns and a slow fetch delays only its own write.
- [ ] **Step 4: Document** the three fields in `README.md`'s chat section.
- [ ] **Step 5: Run** both suites. Expected: PASS.
- [ ] **Step 6: Commit** — "Store a chat message's raw text, mentions and reply".

### Task 2: A chat message as nodes

**Files:**

- Modify: `package.json`, `yarn.lock`, `src/store/online/actions.js`
- Create: `src/utils/chatMarkup.js`, `tests/unit/chatMarkup.test.mjs`
- Test: `tests/e2e-online/chat.spec.js`

**Interfaces:**

- Produces: `chatMessage(doc)` in `actions.js` also returns `content` (string or null), `mentions` (`{ users, roles, channels }`, each an object, empty when absent) and `replyTo` (object or null).
- Produces: `chatNodes(content, parse)` in `src/utils/chatMarkup.js` — pure, importing nothing from Vue or the parser; `parse` is the parser's function, passed in. Returns an array of nodes, each one of:
  - `{ type: "text", text }`
  - `{ type: "bold" | "italic" | "underline" | "strike" | "spoiler" | "quote" | "heading", children }`
  - `{ type: "code", text }` and `{ type: "codeBlock", text, lang }`
  - `{ type: "link", url, children }` — only for `http:`/`https:`; any other address becomes a `text` node of the original source
  - `{ type: "user" | "role" | "channel", id }`, `{ type: "everyone" }`, `{ type: "here" }`
  - `{ type: "emoji", id, name, animated }` (custom) — a Unicode emoji stays text
  - `{ type: "time", date }` (a `Date`)
  - `{ type: "break" }`
    Anything else the parser returns becomes `text` of its source. Below depth 10, children are flattened to one `text` node. If `parse` throws, the result is one `text` node of the whole content.
- Produces: `isOnlyEmoji(nodes)` — true when the nodes are 1 to 27 emoji (custom nodes or Unicode emoji in text) and whitespace, nothing else.
- Produces: `loadChatParser()` in `src/utils/chatMarkup.js`'s sibling `src/utils/chatParser.js` — a dynamic `import()` of the library, resolving to its `parse`, so it is fetched only when a Chat tab first shows.

- [ ] **Step 1: Prove the library** — add `discord-markdown-parser`, build (`yarn build` to a scratch folder, or the dev server compiling a temporary import), and record in the report: whether it compiles under this project's webpack and Babel settings, and the size of the chunk it adds. If it doesn't compile, or adds more than 60 kB gzipped, stop using it: write `parse` by hand in `src/utils/chatParser.js` for bold, italic, underline, strikethrough, inline code, code blocks, block quotes, spoilers, links, mentions and custom emoji, returning the same node format, and say so in the report.
- [ ] **Step 2: Write the failing unit tests** in `tests/unit/chatMarkup.test.mjs`, with the real parser:
  - "plain text is one text node".
  - "each mark becomes its node" — `**a** *b* __c__ ~~d~~ ||e|| \`f\`` gives bold, italic, underline, strike, spoiler, code in that order.
  - "a quote and a code block" — `> hi` and a fenced block with `js`.
  - "mentions and custom emoji carry their ids" — `<@1> <@&2> <#3> <:tak:5> <a:spin:6> @everyone`.
  - "a link is kept only for http and https" — `[x](https://a.b)` is a link; `[x](javascript:alert(1))` and `<img src=x onerror=alert(1)>` are text containing exactly those characters.
  - "deep nesting is flattened" — eleven nested quotes: no node deeper than 10.
  - "a parser that throws gives the text back".
  - "only emoji" — `<:tak:5> 🙂` is; `hi 🙂` isn't; 28 emoji aren't.
- [ ] **Step 3: Run** `yarn -s test:unit`. Expected: FAIL (module missing).
- [ ] **Step 4: Implement** the two modules and the three new fields in `chatMessage`.
- [ ] **Step 5: Write and run** one e2e test in `chat.spec.js`: "a message's raw text, mentions and reply reach the store" — seed a chat document with all three; `state.online.chat` holds them.
- [ ] **Step 6: Run** `yarn lint`, the unit tests, `chat.spec.js`. Expected: PASS.
- [ ] **Step 7: Commit** — "Read a chat message's formatting into nodes".

### Task 3: Draw formatting

**Files:**

- Create: `src/components/chat/ChatText.vue`
- Modify: `src/components/drawers/DiscordChat.vue`, `src/i18n/en-us/index.js`
- Test: `tests/e2e-online/chat.spec.js`

**Interfaces:**

- Consumes: `chatNodes`, `isOnlyEmoji`, `loadChatParser`.
- Produces: `ChatText.vue` — props `message` (a store chat message) and `user-id` (the reader's Discord id, or null). A render-function component. With no `content`, or until the parser has loaded, it draws today's output: the text with bare links. Root class `chat-text`; node classes `chat-bold`, `chat-italic`, `chat-underline`, `chat-strike`, `chat-code`, `chat-code-block`, `chat-quote`, `chat-heading`, `chat-spoiler` (plus `chat-spoiler--shown` once pressed), `chat-link`.
- Produces: a spoiler is a button-like span (`role="button"`, `tabindex="0"`, `aria-label` = `$t("Spoiler")`) that reveals on click, Enter or Space and stays revealed. A code block scrolls sideways. A heading is bold text at the message's size. A masked link shows its label, with the address as its `title`.
- Produces: `DiscordChat.vue` uses `<ChatText>` where it now draws `message.parts`; the bare-link splitting moves into `ChatText` for the no-`content` case.

- [ ] **Step 1: Write the failing tests** in `chat.spec.js`:
  - "formatting is drawn" — one message with every mark: an element of each class exists with the right text.
  - "a spoiler hides until pressed, with a click or the keyboard".
  - "a code block keeps its line breaks and doesn't wrap" — `white-space` is `pre`; `scrollWidth > clientWidth` for a long line.
  - "a masked link shows its label and goes to its address in a new tab".
  - "markup in a message stays text" — the two hostile messages from the Review Focus: `.chat-text` contains no `img` and no `a`, and its text equals the source; `page.on("dialog")` never fires.
  - "a message from before formatting looks as it did" — no `content`: the same text and bare link as today's test of links asserts.
- [ ] **Step 2: Run** the spec. Expected: FAIL.
- [ ] **Step 3: Implement.** The render function maps one node type to one element; an unknown type draws its text.
- [ ] **Step 4: Run** `yarn lint` and `chat.spec.js` whole. Expected: PASS, including every existing chat test.
- [ ] **Step 5: Commit** — "Show formatting in a Discord game's chat".

### Task 4: Mentions and custom emoji

**Files:**

- Modify: `src/components/chat/ChatText.vue`, `src/i18n/en-us/index.js`
- Test: `tests/e2e-online/chat.spec.js`

**Interfaces:**

- Produces: a `user`, `role` or `channel` node is a span `.chat-mention` reading `@name`, `@name` or `#name` from `message.mentions`; an id with no name reads `$t("unknownMention")` = "@unknown". A user mention of `user-id` also has `.chat-mention--me`. `everyone` and `here` are `.chat-mention` reading `@everyone` and `@here`.
- Produces: an `emoji` node is `<img class="chat-emoji">` from `https://cdn.discordapp.com/emojis/<id>.webp?size=48` (`.gif` when animated), `alt` and `title` `:name:`, `loading="lazy"`; on its `error` event it is replaced by the text `:name:`. When `isOnlyEmoji`, the root also has `chat-text--jumbo` and the images ask for `size=96`.
- Produces: a `time` node is the date and time in the reader's locale, with the full date as its `title`.

- [ ] **Step 1: Write the failing tests:**
  - "a mention shows the name it was stored with" — user, role and channel.
  - "a mention of me stands out; someone else's doesn't".
  - "a mention with no stored name reads @unknown".
  - "a custom emoji is its image, with its name as the alt text" — `src` ends `/emojis/5.webp?size=48`; an animated one ends `.gif?size=48`.
  - "an emoji that fails to load falls back to its name" — route the CDN address to a 404; `.chat-text` contains `:tak:` and no `img`.
  - "a message of only emoji is drawn larger".
- [ ] **Step 2: Run** the spec. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `yarn lint` and `chat.spec.js`. Expected: PASS.
- [ ] **Step 5: Commit** — "Show mentions and custom emoji in chat".

### Task 5: What a reply answers

**Files:**

- Create: `src/components/chat/ChatReply.vue`
- Modify: `src/components/drawers/DiscordChat.vue`, `src/i18n/en-us/index.js`
- Test: `tests/e2e-online/chat.spec.js`

**Interfaces:**

- Produces: `ChatReply.vue` — prop `reply` (`message.replyTo`); emits `jump(id)`. Root `.chat-reply`, one line, cut with an ellipsis: the answered author's name in bold and `reply.text`; or `$t("hint.replyGone")` = "Original message was deleted" when `reply.gone`. It is a button when the answered message is in the list (`role="button"`, `tabindex="0"`), plain text otherwise.
- Produces: `DiscordChat.vue` draws it above a message with `replyTo`. Each message element has `data-chat-id`. On `jump`, the list scrolls that message to the middle and gives it `.chat-highlight` for 1.5 s; "stay at the end" is suspended for that scroll, as when the reader scrolls up.
- Produces: a message with `replyTo` always starts its own bubble group, so the strip belongs to one message.

- [ ] **Step 1: Write the failing tests:**
  - "a reply shows who and what it answers".
  - "a reply to a deleted message says so".
  - "pressing the strip scrolls to the answered message and marks it" — 40 messages; the first is out of view before and in view after, with `.chat-highlight`, which is gone 2 s later.
  - "a new message arriving doesn't pull the list back down after a jump".
  - "the strip of a message that isn't loaded can't be pressed".
- [ ] **Step 2: Run** the spec. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `yarn lint` and `chat.spec.js` whole. Expected: PASS.
- [ ] **Step 5: Commit** — "Show what a chat reply answers".

### Task 6: Changelog and the whole suite

**Files:**

- Modify: `changelog/unreleased/takbot-games.json` (the chat feature is unreleased, so its line is edited rather than a file added)

- [ ] **Step 1: Stop and show the owner the wording.** Proposed change to the chat line: "Chat with a Discord game's thread from the Chat tab, with Discord's formatting, mentions, emoji and replies shown, and send a move's notes along with it." Commit nothing until it's approved.
- [ ] **Step 2: Run** `yarn changelog:check`, `yarn lint`, the unit tests, `cd functions && npm test`, the whole `e2e-online` folder, and takBot's two suites. Expected: all pass.
- [ ] **Step 3: Check the spec's Verification list**, the Part 1 lines, one by one.
- [ ] **Step 4: Commit** — "Say that chat shows Discord's formatting".

---

## Rollout (the owner's steps)

1. Push `online`, then `mirror`, then `cd /home/gruppler/Projects/takBot-mirror && scripts/deploy.sh staging mirror`. No new permission, intent, rule or index.
2. In a staging thread, send one message with bold, a spoiler, a mention of yourself, a custom emoji, and a reply to it. Check each in PTN Ninja's Chat tab.
3. Messages sent before the deploy stay plain; that's expected.

## Not in this plan

- Editing, deleting and reacting (Part 2: `2026-12-30-chat-acting.md`).
- Inline images, stickers, embeds; syntax colouring in code blocks.
- Mention autocomplete and custom-emoji entry when writing.
