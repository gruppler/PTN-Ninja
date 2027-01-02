# Richer Discord Chat, Part 1: Reading — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show a Discord game's chat in PTN Ninja with its formatting, mentions, custom emoji, images, and what each reply answers.

**Architecture:** takBot stores each message's raw Discord text beside the plain text it stores today, with the names its mentions refer to and a one-line excerpt of the message a reply answers. PTN Ninja parses the raw text into a tree with `discord-markdown-parser`, turns that into its own small node format in a pure module, and draws it with a render-function component. No HTML from a message is ever inserted. takBot also copies each attached image into Firebase Storage, after the message is mirrored, and fills its address into the chat document; PTN Ninja draws those as thumbnails and opens them in a viewer ported from Northern Approach.

**Tech Stack:** takBot — Node 18 CommonJS, discord.js 14.28, `node:test`, Firestore and Storage Admin SDK. PTN Ninja — Vue 2, Quasar 1.22, Vuex 3, Firebase JS SDK v8, Playwright, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-30-discord-chat-richer-design.md` (Part 1)

**Repositories:** Tasks 1–2 are in `/home/gruppler/Projects/takBot-mirror` (branch `mirror`). Tasks 3–10 are in `/home/gruppler/Projects/PTN-Ninja-online` (branch `online`). The viewer's source, read only, is `/home/gruppler/Projects/Northern-Approach/src/dialogs/ImageViewer.vue`.

**Starts after:** the seeks plan. Task 1 touches nothing seeks touches and may run alongside it. Task 2 changes `mirror/index.js` and `mirror/config.js`; if the seeks plan changes them too, run it after.

## Global Constraints

- No raw HTML from a message reaches the page: no `v-html`, no `innerHTML`, no `domProps.innerHTML`. Everything is drawn from nodes.
- A link is followed only when its address starts `http://` or `https://`; it opens in a new tab with `rel="noopener noreferrer"`.
- `text` (the plain version) stays on every chat document and keeps its meaning.
- Messages mirrored before this ships have no `content` and are shown from `text`, exactly as today. No backfill.
- A chat document stays bounded: `content` at most 4,000 characters; `mentions` at most 50 entries across its three maps; `replyTo.text` at most 120 characters; `images` at most 10 entries, each `name` at most 200 characters.
- An image is an attachment whose content type is `image/png`, `image/jpeg`, `image/gif`, `image/webp` or `image/avif`, with a width and height, of at most 8 MB (8 × 1024 × 1024 bytes), among the message's first 10. Every other attachment stays a link.
- Nothing about images delays or fails a message's own mirroring. An image that can't be copied stays a link.
- Discord's attachment addresses hold a signature: no log line or error carries one.
- Every image from another site (chat images, custom emoji) is an `<img crossorigin="anonymous">`. The site and the dev server send `Cross-Origin-Embedder-Policy: require-corp`, which blocks it otherwise.
- No test calls Discord or real storage: the bot's tests pass in a fake `fetch` and a fake bucket, and the app's tests answer image addresses with `page.route`.
- The chat keeps PTN Ninja's themes: colours come from the theme's variables, never Discord's palette.
- takBot: tests under Node 18 only — `PATH=~/.nvm/versions/node/v18.20.5/bin:$PATH npm test` and `… npm run test:firestore`. Never read `auth.json`, `deploy.env`, `mirror.json` or key files. Never change IAM, a bucket or a deployed rule.
- PTN Ninja: `CLAUDE.md` (Vuex only for a `Game`; i18n in its category, alphabetical; prettier; never edit `src/changelog.json`). The changelog is touched only in Task 10, after the owner approves the wording. Unit tests need Node 22; online e2e runs against the dev server on 8082 and the emulators the controller keeps running.
- No `Co-Authored-By` trailer. Commit locally; never push; never deploy.

## Decisions this plan builds in

The owner's (2026-12-30): the design, and this order. (2026-12-31): images show in the chat from copies takBot keeps in our storage, with the viewer ported from Northern Approach.

Mine, to confirm or override:

1. **The parser is `discord-markdown-parser`** (1.3.1 when checked: returns a tree, no dependencies, Discord's own rule set). Task 3 starts by proving it builds in this project and measuring what it adds; if it fails either, Task 3 writes the small hand-made subset the design names instead, behind the same interface.
2. **PTN Ninja has its own node format**, made from the parser's tree in one pure module, so the component never depends on the library's node names.
3. **A reply to a message sent from PTN Ninja** shows that message's stored name; its `discordId` is taken from the stored chat document when there is one.
4. **Nesting deeper than 10 levels is flattened to text**, so a crafted message can't make the page recurse without end.
5. **Timestamps (`<t:…>`) are drawn as a local date and time**; slash-command and guild-navigation mentions are drawn as plain text.
6. **Images are copied after the message is written**, one at a time across the bot, streamed rather than held in memory. A copy is tried three times in all (after 5 s, then 60 s), and not again after a restart.
7. **The path is `<prefix>chat/<gameId>/<messageId>/<attachmentId>`**, so a message's files, or a game's, go together.
8. **`storageBucket` in `mirror.json` turns copying on.** Left out, attachments stay links as today, so takBot can be deployed before the bucket is ready.
9. **A spoiler image is covered until pressed**, and is left out of the viewer until then.
10. **The viewer belongs to the Chat tab**, not to an address: a dialog's address would replace the game's.
11. **Storage rules are deployed through a target in `.firebaserc`**, which spares the CI account a lookup it may have no permission for.

## Review Focus

1. A message whose text is `<img src=x onerror=alert(1)>` or `[x](javascript:alert(1))`: shown as text, with no element or link made from it. (Tasks 3, 4)
2. A message edited in Discord to add a mention: the name appears, not an id. (Task 1)
3. A 4,000-character message of nested quotes and spoilers: drawn, without the tab freezing. (Task 3)
4. An old message with no `content`: looks exactly as it did before. (Task 4)
5. A custom emoji whose image fails to load: its `:name:` shows instead. (Task 5)
6. A message deleted, or an image edited out, while that image is being copied: no file is left in the bucket. (Task 2)
7. A removal asked for with an empty game or message id: refused, and nothing is deleted. (Task 2)
8. A failed copy: the message is mirrored, its image is a link, and the log has no Discord address. (Task 2)
9. Arrow keys, Space and Escape with the viewer open: the game's position doesn't change. (Task 9)
10. `yarn emulate` after `firebase.json` gains storage: the Storage emulator doesn't take Auth's port 9199, which is its default. (Task 7)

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

### Task 2: takBot copies a message's images

**Files:**

- Create: `mirror/images.js`, `mirror/bucket.js`, `test/mirror-images.test.js`, `test/mirror-bucket.test.js`
- Modify: `mirror/chat.js`, `mirror/store.js`, `mirror/config.js`, `mirror/index.js`, `mirror.json.template`, `README.md`
- Test: `test/mirror-chat.test.js`, `test/mirror-config.test.js`, `test/mirror-sync.test.js`, `test/firestore/chat-store.test.js`

**Interfaces:**

- Consumes: `richOf`, `replyOf`, `createQueue`, `onUpdate`, `write`, `remove`, `store.editChat`, `store.deleteChat`, `syncGame`.
- Produces: config option `storageBucket` (a non-empty string, or null; default null). Null, or `chat: false`, means no image is copied and nothing in this task changes what is stored.
- Produces: in `mirror/images.js`, `MAX_IMAGE_BYTES` = 8388608, `MAX_IMAGES` = 10, `IMAGE_TYPES` (the five in Global Constraints), and `imagesOf(msg)` → an array of `{ id, name, contentType, width, height, spoiler, link, url: null }` in attachment order. `contentType` is compared lower-case and without its parameters. `link` is the attachment's `url`.
- Produces: `imagePath(prefix, { gameId, messageId, imageId })` → `<prefix>chat/<gameId>/<messageId>/<imageId>`.
- Produces: `openBucket(config, { getBucket })` in `mirror/bucket.js` → null without a `storageBucket`, else an object with:

  - `put(path, stream, { contentType })` → a promise; writes with `resumable: false` and `metadata: { contentType, cacheControl: "private, max-age=31536000, immutable" }`.
  - `remove(path)` → a promise; a file that isn't there is success.
  - `removeAll(folder)` → a promise; rejects, deleting nothing, unless `folder` ends in `/`, has no empty segment before that, and names at least a collection and a game.
  - `addressOf(path)` → `https://firebasestorage.googleapis.com/v0/b/<bucket>/o/<encodeURIComponent(path)>?alt=media`.

  `getBucket` is for tests; by default it loads `firebase-admin/storage` at the first use, with the app `mirror/store.js` made.

- Produces: `createImages({ store, bucket, prefix, onError, fetch, setTimeout })` → `{ copy, remove, removeMessage, removeGame, idle, stop }`; none of the first four throws or returns anything to wait for:
  - `copy({ id, gameId, images })` copies each image whose `url` is null, one image at a time across all messages: `fetch(link)` with a 30 s limit, streamed into `bucket.put` through a check that fails past `MAX_IMAGE_BYTES`, then `store.setImageUrl`. When that answers false, the file is removed again. A newer `copy` for the same message replaces a waiting one.
  - Tried three times in all, after 5 s and 60 s. An HTTP 4xx answer or too many bytes isn't retried.
  - `remove({ id, gameId, imageIds })`, `removeMessage({ id, gameId })` and `removeGame(gameId)` are retried on the queue's usual delays until takBot stops. Each path or folder has its own queue key, so one removal never replaces another.
  - A failure is reported as a new error reading `Image copy failed: message <id>, image <id>: <reason>` or `Image removal failed: <path>: <reason>`, where the reason is `HTTP <status>`, `too large`, `timed out`, or the error's `code` or `name`; never its message, cause or address.
- Produces: `store.setImageUrl(id, imageId, url)` — a transaction setting that entry's `url`; false, with nothing written, when the message or the entry isn't stored.
- Produces: `store.editChat(id, { text, content, mentions, images, editedAt })` — `images` undefined leaves the field alone; an array replaces it, each entry keeping the stored `url` of the same `id`, and an empty array deletes the field. Resolves false when the message isn't stored, else `{ removed, missing }`: the ids of dropped images that had a `url`, and the entries now stored without one. The existing test that expects `true` is changed to expect this.
- Produces: `store.deleteChat(ids)` → `[{ id, gameId }]` for the deleted messages that had `images`, read and deleted in one transaction per message.
- Produces: with copying on, every chat document from `onCreate` and catch-up has `images` when `imagesOf(msg)` isn't empty; `richOf` leaves those images' addresses out of `content`; `text` is unchanged. `content` may then be `""`. `replyOf`'s `text` leaves them out too, and is the first image's `name` when nothing else is left.
- Produces: `onUpdate` takes an update for an edit when the message's words or its set of attachment ids changed, not when only an attachment's address did.
- Produces: in `chat.js`, `images.copy` is called only once the message's own write has landed (for a caught-up message, only when `createChat` answered true); after an edit, `images.remove` with `removed` and `images.copy` with `missing`; after a deletion, `images.removeMessage` for each message `deleteChat` returned. `chat.idle()` and catch-up's wait between pages include `images.idle()`; `chat.stop()` stops it.
- Produces: `syncGame` calls `images.removeGame(gameId)` after `store.deleteGame(gameId)`.

- [ ] **Step 1: Write the failing tests.** The fake bucket keeps a `Map` of path → `{ bytes, contentType }`; the fake `fetch` returns a `Response` over given bytes and records what it was asked for.
  - `mirror-images.test.js`:
    - "an image is told by its type, size and dimensions" — PNG, JPEG, GIF, WebP, AVIF and `image/PNG; x=y` are; `image/svg+xml`, `image/heic`, `video/mp4`, a missing type, a null width, and 8388609 bytes aren't; 8388608 bytes is.
    - "only the first ten images are taken" — of 12, the first 10 ids, in order.
    - "a copy lands at its path and its address is stored" — path `staging_chat/g1/1000/5`; `setImageUrl` called with `("1000", "5", "https://firebasestorage.googleapis.com/v0/b/b/o/staging_chat%2Fg1%2F1000%2F5?alt=media")`.
    - "images are copied one at a time" — two messages of two images: never two fetches open at once.
    - "a message deleted during the copy leaves no file" — `setImageUrl` answers false: the bucket is empty.
    - "a failed copy is tried three times, then left" — `fetch` rejects: 3 calls, delays 5000 and 60000, `setImageUrl` never called, one image's failure doesn't stop the next.
    - "a refusal isn't retried" — a 404: 1 call.
    - "an image larger than it said is given up" — 8388609 bytes streamed: no file, 1 call, reason `too large`.
    - "no report holds Discord's address" — the link is `https://cdn.discordapp.com/x.png?hm=SECRET` and the error's message and cause contain it: no reported message, stack or property contains `SECRET` or `cdn.discordapp.com`.
    - "two removals for one message both happen".
    - "after stop, nothing more is fetched".
  - `mirror-bucket.test.js`:
    - "a file is written with its type, for the reader's browser alone to keep" — the exact options above.
    - "removing a file that's gone is no error" — code 404 resolves; code 403 rejects.
    - "a folder is removed by its whole name" — `deleteFiles` called with `{ prefix: "chat/g1/1000/", force: true }`.
    - "a folder without a name is refused" — `""`, `"/"`, `"chat/"`, `"chat/g1"`, `"chat//"` and `"chat/g1//"` reject and `deleteFiles` isn't called.
    - "without a storageBucket there's no bucket".
  - `mirror-chat.test.js`:
    - "an image is stored beside the text, not in it" — `look` with a PNG and a PDF: `content` is `look` and the PDF's address; `images` has the PNG with `url: null`; `text` has both addresses.
    - "a message of only an image has empty content".
    - "the message is written though its image can't be copied".
    - "copying waits for the message's write" — the first write fails: no `copy` until the retry lands.
    - "an edit that removes an image removes its file, and keeps the other's address".
    - "a new signature on the same attachment is no edit" — only `?hm=` differs: `editChat` isn't called.
    - "deleting a message removes its files; one with no images asks for nothing".
    - "a caught-up message's images are copied; one already stored isn't copied again".
    - "a reply to a bare image names the file" — `replyTo.text` is `board.png`.
    - "without a bucket, attachments are stored as they were" — no `images`; both addresses in `content`.
  - `mirror-config.test.js`: `storageBucket` defaults to null; a number and `""` are refused.
  - `mirror-sync.test.js`: "a cancelled game's images go with its chat" — `removeGame` called with its id.
  - `firestore/chat-store.test.js`: `setImageUrl` on a stored entry, a missing entry and a missing message; `editChat` keeping, dropping and clearing images, and leaving them alone when `images` is undefined; `deleteChat` returning only messages that had images.
- [ ] **Step 2: Run** both suites. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Document** `images` in `README.md`'s chat section, with what is copied, what stays a link and what a restart can leave behind; and `storageBucket` in its options and in `mirror.json.template` (as `null`), saying that the service account needs the Storage Object User role on that bucket.
- [ ] **Step 5: Run** both suites. Expected: PASS, with no other existing test changed.
- [ ] **Step 6: Commit** — "Keep a copy of the images in a game's chat".

### Task 3: A chat message as nodes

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

### Task 4: Draw formatting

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

### Task 5: Mentions and custom emoji

**Files:**

- Modify: `src/components/chat/ChatText.vue`, `src/i18n/en-us/index.js`
- Test: `tests/e2e-online/chat.spec.js`

**Interfaces:**

- Produces: a `user`, `role` or `channel` node is a span `.chat-mention` reading `@name`, `@name` or `#name` from `message.mentions`; an id with no name reads `$t("unknownMention")` = "@unknown". A user mention of `user-id` also has `.chat-mention--me`. `everyone` and `here` are `.chat-mention` reading `@everyone` and `@here`.
- Produces: an `emoji` node is `<img class="chat-emoji">` from `https://cdn.discordapp.com/emojis/<id>.webp?size=48` (`.gif` when animated), with `crossorigin="anonymous"`, `alt` and `title` `:name:`, `loading="lazy"`; on its `error` event it is replaced by the text `:name:`. When `isOnlyEmoji`, the root also has `chat-text--jumbo` and the images ask for `size=96`.
- Produces: a `time` node is the date and time in the reader's locale, with the full date as its `title`.

- [ ] **Step 1: Write the failing tests:**
  - "a mention shows the name it was stored with" — user, role and channel.
  - "a mention of me stands out; someone else's doesn't".
  - "a mention with no stored name reads @unknown".
  - "a custom emoji is its image, with its name as the alt text" — `src` ends `/emojis/5.webp?size=48`; an animated one ends `.gif?size=48`; `crossorigin` is `anonymous`.
  - "an emoji that fails to load falls back to its name" — route the CDN address to a 404; `.chat-text` contains `:tak:` and no `img`.
  - "a message of only emoji is drawn larger".
- [ ] **Step 2: Run** the spec. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `yarn lint` and `chat.spec.js`. Expected: PASS.
- [ ] **Step 5: Commit** — "Show mentions and custom emoji in chat".

### Task 6: What a reply answers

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

### Task 7: Storage rules

**Files:**

- Create: `storage.rules`, `functions/test/storage-rules.test.js`
- Modify: `firebase.json`, `.firebaserc`, `firebase.test.json`, `functions/package.json`, `functions/test/helpers.js`, `package.json`, `.github/workflows/deploy.yml`

**Interfaces:**

- Produces: `storage.rules` — `get` is allowed to anyone at `chat/{gameId}/{messageId}/{imageId}` and `staging_chat/{gameId}/{messageId}/{imageId}`; `list` and `write` there, and everything elsewhere, are refused.
- Produces: `firebase.json` gains `"storage": [{ "target": "chat", "rules": "storage.rules" }]` and `emulators.storage.port` = 4987; `.firebaserc` gains `targets["ptn-ninja"].storage.chat` = `["ptn-ninja.firebasestorage.app", "ptn-ninja-staging"]`. The port must be set: a `storage` section makes `yarn emulate` start that emulator, whose default, 9199, is Auth's here. `emulate:kill` gains 4987.
- Produces: `firebase.test.json` gains `"storage": { "rules": "storage.rules" }` and `emulators.storage.port` = 4981; the functions' `test` script runs `--only firestore,auth,storage`.
- Produces: `storageRulesEnv()` in `functions/test/helpers.js`, as `rulesEnv()` is for Firestore.
- Produces: a workflow step "Deploy Storage rules", for `online` only, after the functions and before the site: `npx firebase deploy --project ptn-ninja --only storage --non-interactive`. The workflow's opening comment names the storage rules among what only `online` deploys. `deploy:rules` in `package.json` becomes `firebase deploy --only firestore:rules,storage`.

- [ ] **Step 1: Write the failing tests** in `storage-rules.test.js`, seeding files with the rules off:
  - "anyone can get a chat image, signed in or not" — under both prefixes.
  - "nobody can list them" — `chat/g1/1000` and `chat`.
  - "nobody can write, replace or delete one" — signed out, and signed in with a Discord id.
  - "nothing else in the bucket can be read" — `other/file`, `chat/file`, `chat/g1/1000/5/more`.
- [ ] **Step 2: Run** `cd functions && npm test`. Expected: FAIL. The first run downloads the emulator's rules runtime.
- [ ] **Step 3: Write the rules and the configuration.** Don't restart emulators the controller is running; tell the controller that `firebase.json` changed.
- [ ] **Step 4: Run** `cd functions && npm test`. Expected: PASS, every Firestore test included.
- [ ] **Step 5: Commit** — "Let anyone see a chat image, and only takBot store one".

### Task 8: Images in the chat

**Files:**

- Create: `src/components/chat/ChatImages.vue`, `src/utils/chatImages.js`, `tests/unit/chatImages.test.mjs`
- Modify: `src/store/online/actions.js`, `src/components/drawers/DiscordChat.vue`, `src/components/chat/ChatText.vue`, `src/i18n/en-us/index.js`, `tests/e2e-online/helpers.js`
- Test: `tests/e2e-online/chat.spec.js`

**Interfaces:**

- Produces: `chatMessage(doc)` also returns `images`: an array of `{ id, name, contentType, width, height, spoiler, link, url }`, empty when absent.
- Produces: in `src/utils/chatImages.js`, pure:
  - `thumbSize({ width, height })` → `{ width, height }`, whole pixels: the image fitted within 320 × 240 and never enlarged, then the box widened to at least 48 on each side.
  - `textWithoutImages(message)` → `message.text` without the lines that are exactly one of its images' `link`.
- Produces: `ChatImages.vue` — props `images` and `revealed` (an object of image id → true); emits `open(id)`, `reveal(id)` and `broken(id)`. Root `.chat-images`. Each image with a `url` is a `<button class="chat-image">` holding `<img crossorigin="anonymous" loading="lazy">` with `src` = `url` and `alt` = `name`. The button's box is `thumbSize` wide, at most the bubble's width, and keeps that shape before the image loads; the image is drawn whole inside it (`object-fit: contain`).
- Produces: an image with no `url`, or after its `error` event, is `<a class="chat-image-link">` reading `name`, to `link` or `url` respectively, under the plan's rule for links. A changed `url` is tried afresh.
- Produces: a `spoiler` image not in `revealed` has `.chat-image--spoiler`, is covered, isn't fetched, and is labelled `$t("Spoiler")`; pressing it emits `reveal`, not `open`.
- Produces: `DiscordChat.vue` draws `<ChatImages>` under the message's text, and keeps `revealed` and `broken` for as long as the game is open. A message whose `content` is `""` draws no `ChatText`. Until the parser has loaded, `ChatText` draws `textWithoutImages(message)`.
- Produces: `seedChat` in `helpers.js` also takes `content`, `mentions`, `replyTo` and `images`, leaving out what isn't given.

- [ ] **Step 1: Write the failing unit tests:**
  - "a thumbnail fits its box and is never enlarged" — 1600 × 1200 → 320 × 240; 1000 × 2000 → 120 × 240; 100 × 50 → 100 × 50.
  - "a sliver can still be pressed" — 20 × 2000 → 48 × 240.
  - "the plain text leaves out the images' addresses, and only those".
- [ ] **Step 2: Write the failing e2e tests,** each answering the image's address with `page.route` (a PNG, with `access-control-allow-origin: *`):
  - "an image shows under its message, named for its file" — `naturalWidth` is over 0, `alt` is the name, `crossorigin` is `anonymous`, and the text doesn't show its address.
  - "a message of only an image has no empty text".
  - "the list doesn't move as an image loads" — hold the answer: the scroll height before and after is the same, and the list is still at its end.
  - "an image far up the list isn't fetched until it's scrolled to" — 60 messages, the first with an image.
  - "an image not copied yet is a link, and becomes an image when it is" — `url` null, then set.
  - "an image that fails to load becomes a link" — a 404.
  - "a spoiler image is covered, and isn't fetched, until it's pressed".
  - "a message from before images keeps its link".
- [ ] **Step 3: Run** the unit tests and the spec. Expected: FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run** `yarn lint`, the unit tests and `chat.spec.js` whole. Expected: PASS.
- [ ] **Step 6: Commit** — "Show images in a Discord game's chat".

### Task 9: The image viewer

**Files:**

- Create: `src/dialogs/ImageViewer.vue`, `src/utils/imageZoom.js`, `tests/unit/imageZoom.test.mjs`
- Modify: `src/utils/chatImages.js`, `tests/unit/chatImages.test.mjs`, `src/components/drawers/DiscordChat.vue`, `src/icons.js`, `src/i18n/en-us/index.js`
- Test: `tests/e2e-online/chat.spec.js`

**Interfaces:**

- Consumes: `open(id)` from `ChatImages.vue`, `revealed`, `broken`, `online/chatMessages`, `loadMaximizedPreference` and `saveMaximizedPreference` from `src/utils/dialogMaximizePreference.js`.
- Produces: `galleryOf(messages, { revealed, broken })` in `chatImages.js` → `[{ id, src, title }]` in the chat's order: images with a `url`, not in `broken`, and not a spoiler outside `revealed`.
- Produces: in `src/utils/imageZoom.js`, pure: `MIN_SCALE` = 1, `MAX_SCALE` = 8, `ZOOM_STEP` = 1.5, `DOUBLE_CLICK_SCALE` = 2.5, `SWIPE_DISTANCE` = 60; `zoomTo({ scale, x, y }, next, point)` → `{ scale, x, y }`, clamped, keeping what's under `point` (measured from the stage's centre) where it is, and centred again at `MIN_SCALE`; `swipeStep(dx, dy)` → 1, -1 or 0, needing `SWIPE_DISTANCE` sideways and more than twice as far sideways as up or down.
- Produces: `ImageViewer.vue` — props `value` (Boolean, for `v-model`), `images` (from `galleryOf`) and `start` (an image id). A `q-dialog` with `content-class="image-viewer"`. It tracks the image shown by id. When that one leaves `images`, the one now at its place is shown, or the last; when none are left it closes. A new image shown starts unzoomed.
- Produces: classes `viewer-image`, `viewer-position` ("2 / 3", absent for one image), `viewer-prev`, `viewer-next` (absent for one image), `viewer-zoom-out`, `viewer-zoom-level`, `viewer-zoom-in`, `viewer-fullscreen`, `viewer-open`, `viewer-close`. Open is a link to `src` in a new tab with `rel="noopener noreferrer"`. The image has `crossorigin="anonymous"` and `alt` = `title`. Full screen is on unless turned off, kept under the key `ImageViewer`.
- Produces: keys, heard by a `keydown` listener on `window` in the capture phase, added on show and removed on hide and destroy: ArrowLeft, ArrowRight, `+`, `=`, `-`, `0`, and Escape (close). `vue-shortkey` listens on `document` in the capture phase and stops what it handles, so a later listener, Quasar's own Escape included, hears nothing. Every key without Ctrl, Meta or Alt is stopped there with `stopImmediatePropagation`, handled or not, except Tab, and Enter and Space on one of the viewer's buttons, which carry `data-own-keys` so `vue-shortkey` leaves them alone.
- Produces: icons `zoom_in`, `zoom_out` in `src/icons.js`; the port uses `open_in_new`, `backward` and `forward` where Northern Approach has `open_external`, `chevron_left` and `chevron_right`. Strings `Next`, `Previous`, `Reset Zoom`, `Zoom In`, `Zoom Out`; `hint` where Northern Approach has `tooltip`.

- [ ] **Step 1: Write the failing unit tests:**
  - "zooming keeps the point under the pointer" — from `{ 1, 0, 0 }` to 2 about `{ 100, 50 }` → `{ 2, -100, -50 }`.
  - "zoom stops at 1 and 8, and 1 is centred".
  - "a swipe is long and sideways" — `(-60, 0)` → 1; `(60, 29)` → -1; `(59, 0)`, `(60, 30)` and `(0, 200)` → 0.
  - "the gallery is what can be shown, in the chat's order" — one each of copied, not copied, broken, covered spoiler and uncovered spoiler: the first and last.
- [ ] **Step 2: Write the failing e2e tests,** with three images in two messages:
  - "pressing an image opens it in the viewer, at its place" — the second: "2 / 3", and its name.
  - "the buttons and arrow keys step through the thread's images, round the ends".
  - "the wheel, the buttons and a double-click zoom; dragging pans; the percentage resets" — read from `.viewer-image`'s transform.
  - "Escape closes it, and the game hasn't moved" — a game with moves: after ArrowLeft, ArrowRight, Space and Escape, `state.game.position` is what it was.
  - "typing a hotkey's letter does nothing to the game or its dialogs".
  - "after it closes, the arrow keys move through the game again".
  - "one image has no arrows or place".
  - "an image arriving doesn't change the one shown; that one deleted shows its neighbour; the last deleted closes it".
  - "a covered spoiler isn't in the gallery until it's uncovered".
  - "full screen is remembered".
- [ ] **Step 3: Run** the unit tests and the spec. Expected: FAIL.
- [ ] **Step 4: Port the viewer.** Vue 2 differs in three ways that matter: a `Map` or `Set` in `data` isn't reactive, so the pointers are kept outside `data` with a Boolean for "panning"; `beforeUnmount` is `beforeDestroy`; and `q-dialog` takes `value` and `content-class`. Leave out the route, `original` and the separate `src` and `title` props. Keep the source's note on not giving the transform a `will-change`.
- [ ] **Step 5: Run** `yarn lint`, the unit tests and `chat.spec.js` whole. Expected: PASS.
- [ ] **Step 6: Commit** — "Open a chat image in a viewer".

### Task 10: Changelog and the whole suite

**Files:**

- Modify: `changelog/unreleased/takbot-games.json` (the chat feature is unreleased, so its line is edited rather than a file added)

- [ ] **Step 1: Stop and show the owner the wording.** Proposed change to the chat line: "Chat with a Discord game's thread from the Chat tab, with Discord's formatting, mentions, emoji, replies and images shown, and send a move's notes along with it." The file's `deploy` note also gains `storage`: `firebase deploy --only functions,firestore,storage`. Commit nothing until it's approved.
- [ ] **Step 2: Run** `yarn changelog:check`, `yarn lint`, the unit tests, `cd functions && npm test`, the whole `e2e-online` folder, and takBot's two suites. Expected: all pass.
- [ ] **Step 3: Check the spec's Verification list**, the Part 1 lines, one by one.
- [ ] **Step 4: Commit** — "Say that chat shows Discord's formatting and images".

---

## Rollout (the owner's steps)

Agents never do these: they change permissions, a bucket or what's deployed.

There are two buckets, as in `.firebaserc`: `ptn-ninja-staging` for staging and `ptn-ninja.firebasestorage.app` for production.

1. **Check that both buckets are linked to Firebase.** Done on 2026-12-31: `https://firebasestorage.googleapis.com/v0/b/<bucket>/o/none?alt=media` answers 403 for each. (A 412, "A required service account is missing necessary permissions", would mean that one isn't.)
2. **Look before the rules change.** In the console, see what each bucket already holds and its present rules. Ours replace them and close everything outside `chat/` and `staging_chat/` to clients. Nothing else in this repository uses either bucket.
3. **Let takBot write.** Give the `takbot-mirror` service account the Storage Object User role (`roles/storage.objectUser`) on `ptn-ninja-staging` and `ptn-ninja.firebasestorage.app` only, not on the project. Storage Object Creator isn't enough: takBot also deletes, and must list a folder to delete it.
4. **Push `online`.** CI deploys the storage rules in their own step, then the site. The CI account already deploys Firestore's rules, and storage rules should need nothing more; if that step is refused, give it Firebase Rules Admin (`roles/firebaserules.admin`) and run the workflow again.
5. **Check that a browser may show the images.** The site sends `Cross-Origin-Embedder-Policy: require-corp` and the images are `crossorigin="anonymous"`, so without an `access-control-allow-origin` header every image falls back to a link. The 403s in step 1 don't show what an image's own answer carries.
   - Fetch one real copied image: `curl -s -o /dev/null -D - -H 'Origin: https://dev.ptn.ninja' '<its address>'`. Look for a 200 with `access-control-allow-origin`. Until takBot has copied one, an image uploaded in the console as `staging_chat/check/1/1` stands in for it, at `https://firebasestorage.googleapis.com/v0/b/ptn-ninja-staging/o/staging_chat%2Fcheck%2F1%2F1?alt=media`; delete it afterwards. Check again with the first image takBot copies (step 8).
   - If the header is absent, save this as `cors.json`: `[{ "origin": ["*"], "method": ["GET"], "maxAgeSeconds": 3600 }]`. Any origin will do, as the rules make the images public. Set it on both buckets, then fetch the image again: `gcloud storage buckets update gs://ptn-ninja-staging --cors-file=cors.json` and `gcloud storage buckets update gs://ptn-ninja.firebasestorage.app --cors-file=cors.json`.
6. **Push `mirror`,** add `"storageBucket": "ptn-ninja-staging"` to the staging host's `mirror.json`, then `cd /home/gruppler/Projects/takBot-mirror && scripts/deploy.sh staging mirror`. No new Discord permission, intent or Firestore index.
7. In a staging thread, send one message with bold, a spoiler, a mention of yourself, a custom emoji, and a reply to it. Check each in PTN Ninja's Chat tab.
8. Send two images in one message, one of them a spoiler. Check both, and the viewer. Edit one out and see its file go from `staging_chat/` in the console; delete the message and see the other go. Look at an image again two days later.
9. Watch the staging host's memory from takBot's start, not only after the first image. Either can load the Storage library: at startup takBot clears the image folder of each cancelled game that a channel still names, and memory rises then. Taking `storageBucket` out and restarting takBot turns copying off.
10. Messages sent before the deploy stay plain, and their images stay links; that's expected. Production's `mirror.json` takes `"storageBucket": "ptn-ninja.firebasestorage.app"` when takBot is released there.

## Not in this plan

- Editing, deleting and reacting (Part 2: `2026-12-30-chat-acting.md`).
- Video, stickers, embeds; syntax colouring in code blocks.
- Sending images from PTN Ninja; smaller copies for thumbnails; copying the images of messages already mirrored.
- Mention autocomplete and custom-emoji entry when writing.
