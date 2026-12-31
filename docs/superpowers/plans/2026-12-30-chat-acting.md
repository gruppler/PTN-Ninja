# Richer Discord Chat, Part 2: Acting — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From PTN Ninja, edit and delete the chat messages you sent from PTN Ninja, see Discord's reactions, and add or remove your own.

**Architecture:** Three new request types (`chatEdit`, `chatDelete`, `react`) that takBot carries out, as it already does moves and chat. Edits and deletions go through the webhook that posted the message. takBot mirrors each message's reactions onto its chat document, and keeps there who reacted from PTN Ninja; its own single Discord reaction per emoji stands for all of them.

**Tech Stack:** takBot — Node 18 CommonJS, discord.js 14.28, `node:test`, Firestore Admin SDK. PTN Ninja — Vue 2, Quasar 1.22, Vuex 3, Firebase JS SDK v8, Firestore rules, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-30-discord-chat-richer-design.md` (Part 2)

**Repositories:** Tasks 1–4 are in `/home/gruppler/Projects/takBot-mirror` (branch `mirror`). Tasks 5–9 are in `/home/gruppler/Projects/PTN-Ninja-online` (branch `online`).

**Starts after:** Part 1 (`2026-12-30-chat-reading.md`), whose `ChatText.vue`, `content` field and emoji drawing this builds on.

## Global Constraints

- Nobody changes or deletes a message that isn't theirs: takBot checks the stored message's `discordId` against the request's, whatever the client sent.
- Only a message sent from PTN Ninja (`via: "app"`) can be edited or deleted from PTN Ninja. A message typed in Discord offers neither (the owner's decision).
- Nothing typed in PTN Ninja pings anyone: every webhook send and edit carries `allowedMentions: { parse: [] }`.
- A webhook's address holds its token: an error from any webhook call is reported with only its `message`, `code` and `status`.
- A reaction from PTN Ninja is takBot's reaction in Discord, once per emoji (the owner accepted this).
- A request document keeps its shape: `type, uid, discordId, gameId, payload, createdAt, status`. Reasons takBot gives are exact strings, each worded in PTN Ninja under `error[...]`. New: `"Message unavailable"`, `"Not your message"`, `"Can't be changed here"`, `"Emoji unavailable"`.
- A chat document stays bounded: at most 20 emoji in `reactions`, at most 50 ids in each `ptn`.
- takBot: tests under Node 18 only — `PATH=~/.nvm/versions/node/v18.20.5/bin:$PATH npm test` and `… npm run test:firestore`. Never read `auth.json`, `deploy.env`, `mirror.json` or key files.
- PTN Ninja: `CLAUDE.md`. The changelog is touched only in Task 9, after the owner approves the wording.
- No `Co-Authored-By` trailer. Commit locally; never push; never deploy.

## Decisions this plan builds in

The owner's (2026-12-30): edit, delete and react from PTN Ninja; reactions as takBot's are fine; no deleting of Discord-typed messages.

Mine, to confirm or override:

1. **Edits and deletes count against sending's rate limit** (5 in 15 seconds, shared with chat).
2. **Reacting has its own limit**: one request a second per account, `"Slow down"` beyond it.
3. **Who reacted in Discord isn't tracked**, only how many. A reaction you made in Discord itself counts but isn't shown as yours in PTN Ninja.
4. **takBot writes the mirror itself after a webhook edit.** Its gateway handler ignores webhook messages on purpose, so it can't rely on the edit event.
5. **The picker offers 24 common emoji**, fixed in the code; anything else is added by pressing a chip that's already on the message.
6. **A reaction switch `reactions` in `mirror.json`** (default `true`) turns the listening and the `react` request off together.

## Review Focus

1. A `chatEdit` or `chatDelete` naming someone else's message, or one typed in Discord: refused with the right reason, nothing changed in Discord or the mirror. (Task 2)
2. An edit typed with `@everyone`: nobody is pinged. (Task 1)
3. Two PTN Ninja users react with the same emoji at the same instant: takBot's one reaction is there, both are in `ptn`; both remove it at once: it's gone and `ptn` is empty. (Task 4)
4. takBot restarts: reactions made while it was down are right after catch-up, and `ptn` isn't lost. (Task 3)
5. Editing while a newer message arrives, or switching games mid-edit: the draft goes to the right message or is dropped, never to another game. (Task 7)

---

## Part A — takBot

### Task 1: Edit and delete through the webhook

**Files:**

- Modify: `mirror/webhook.js`, `mirror/chat.js`
- Test: `test/mirror-webhook.test.js`, `test/mirror-chat.test.js`

**Interfaces:**

- Produces: `editAs({ client, channel, messageId, text })` → the edited message; `deleteAs({ client, channel, messageId })`. Both use the channel's webhook as `postAs` does (the thread's parent, `threadId` for a thread), retry once when the webhook is gone (code 10015), and an edit carries `allowedMentions: { parse: [] }`.
- Produces: `safeError(err)` exported from `mirror/webhook.js` → `Object.assign(new Error(err.message), { code: err.code, status: err.status })`; `mirror/requests.js`'s existing inline version is replaced by it.
- Produces: `chat.amend(msg, gameId)` — for a message takBot edited through the webhook: rewrites that chat document's `text`, `content`, `mentions` and `editedAt` (now), through the same queue key as the message, so it follows any write still waiting.

- [ ] **Step 1: Write the failing tests:**
  - "an edit goes through the thread's parent webhook, with mentions off" — `editMessage` called with the id, `{ content, threadId, allowedMentions: { parse: [] } }`.
  - "a delete goes through it too".
  - "a webhook that's gone is found again, once".
  - "a failed edit's error carries no address" — `safeError` of an error with a `url` holding a token has neither.
  - "an amended message is rewritten in the mirror, after its first write".
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** — "Edit and delete a webhook's messages".

### Task 2: `chatEdit` and `chatDelete` requests

**Files:**

- Modify: `mirror/requests.js`, `mirror/store.js`, `README.md`
- Test: `test/mirror-requests.test.js`, `test/firestore/requests.test.js`

**Interfaces:**

- Consumes: `editAs`, `deleteAs`, `safeError`, `chat.amend`, `mayPost`, `limits.admitChat`.
- Produces: `store.chatMessage(id)` → the chat document's data, or null.
- Produces: payloads — `chatEdit`: exactly `{ messageId, text }`, `messageId` a string of digits up to 32, `text` 1 to 2,000 after trimming; `chatDelete`: exactly `{ messageId }`. `gameId` is required, as for `chat`.
- Produces: checks, in this order, each refusing with its reason: chat mirroring on (`"Chat unavailable"`); the stored message exists and its `gameId` is the request's (`"Message unavailable"`); its `discordId` is the request's (`"Not your message"`); its `via` is `"app"` (`"Can't be changed here"`); `mayPost` (`"Not allowed to post"`); the rate limit (`"Slow down"`). Then the webhook call; Discord saying the message is unknown (10008) is `"Message unavailable"`; any other failure is reported through `safeError` and refused `"Chat unavailable"`.
- Produces: after an edit, `chat.amend`; after a delete, the stored message is removed (the gateway's delete event also does it; doing it here means the request's `done` implies the mirror is right).
- Produces: both wait in the channel's line of work, as `chat` does.

- [ ] **Step 1: Write the failing tests** in `mirror-requests.test.js`:
  - "an edit of my own PTN Ninja message changes it in Discord and the mirror".
  - "a delete removes it from both".
  - "someone else's message: Not your message, and nothing is called" — for both types.
  - "a message typed in Discord: Can't be changed here".
  - "a message of another game, or one that's gone: Message unavailable".
  - "a timed-out member can't edit: Not allowed to post".
  - "edits and deletes share chat's limit: the sixth in 15 seconds is Slow down".
  - "an empty or too-long edit is Invalid request".
  - "Discord no longer has the message: Message unavailable, and the mirror's copy is removed".
  - `firestore/requests.test.js`: an edit and a delete end to end.
- [ ] **Step 2: Run** both suites. Expected: FAIL.
- [ ] **Step 3: Implement**, and list the two requests and four reasons in `README.md`.
- [ ] **Step 4: Run** both suites. Expected: PASS.
- [ ] **Step 5: Commit** — "Edit and delete chat by request".

### Task 3: Mirror reactions

**Files:**

- Modify: `bot.js`, `mirror/chat.js`, `mirror/store.js`, `mirror/config.js`, `mirror/index.js`, `mirror.json.template`, `README.md`
- Test: `test/mirror-chat.test.js`, `test/mirror-config.test.js`, `test/firestore/chat-store.test.js`

**Interfaces:**

- Produces: the client asks for `GatewayIntentBits.GuildMessageReactions` and `Partials.Message`, `Partials.Reaction`; `bot.js` hands `MessageReactionAdd`, `MessageReactionRemove`, `MessageReactionRemoveAll` and `MessageReactionRemoveEmoji` to the mirror. The existing message handlers must still ignore a partial message as they do now.
- Produces: config option `reactions` (Boolean, default `true`).
- Produces: a chat document's `reactions`: an array of `{ key, name, id, animated, count, ptn }`, in the order first seen. `key` is a custom emoji's id, or the Unicode emoji itself; `id` is null for Unicode; `count` is Discord's count less one when takBot itself reacted; `ptn` is the Discord ids who reacted from PTN Ninja (kept by Task 4, `[]` until then). An entry with `count` 0 and an empty `ptn` is removed; an empty array is stored as an absent field.
- Produces: `store.setReactionCount(id, emoji, count)` — a transaction that sets one entry's `count` (creating it with `ptn: []`, capped at 20 entries), keeping every `ptn`; false when the message isn't stored. `store.setReactionCounts(id, entries)` — replaces all counts at once (for catch-up and remove-all), keeping every `ptn`.
- Produces: `chat.onReaction(reaction)` — for a message of a channel with a game: fetches the reaction when partial, then `setReactionCount` with its present count; queued under the message's id, so it follows the message's own write, and repeated events for one message and emoji collapse to the newest. `chat.onReactionsCleared(msg, emoji?)`.
- Produces: catch-up stores `reactions` for each message it writes, and for messages already stored it refreshes counts from what it fetched.

- [ ] **Step 1: Write the failing tests:**
  - "a reaction added in Discord is counted on its message" — Unicode and custom.
  - "takBot's own reaction isn't counted".
  - "the last one removed takes the emoji off; with someone from PTN Ninja still on it, it stays at 0".
  - "a reaction on a message that isn't mirrored, or in a channel with no game, writes nothing".
  - "a reaction to an old, uncached message is fetched and counted" (partial).
  - "clearing all reactions, or one emoji, is mirrored; ptn is kept".
  - "catch-up brings the counts up to date and keeps ptn".
  - "a 21st emoji is left out".
  - `mirror-config.test.js`: `reactions` defaults to true; a non-Boolean is refused.
  - `firestore/chat-store.test.js`: the two store methods, including two counts set at once for different emoji both landing.
- [ ] **Step 2: Run** both suites. Expected: FAIL.
- [ ] **Step 3: Implement**, and document the field and the option.
- [ ] **Step 4: Run** both suites. Expected: PASS, with every existing chat test unchanged.
- [ ] **Step 5: Commit** — "Mirror a chat message's reactions".

### Task 4: The `react` request

**Files:**

- Modify: `mirror/requests.js`, `mirror/store.js`, `mirror/chat.js`, `README.md`
- Test: `test/mirror-requests.test.js`, `test/firestore/requests.test.js`

**Interfaces:**

- Produces: payload exactly `{ messageId, emoji, on }` — `messageId` as above; `emoji` a string of 1 to 64 characters (a custom emoji's id, or a Unicode emoji); `on` a Boolean.
- Produces: `store.setPtnReaction(id, emoji, discordId, on)` — a transaction that adds or removes the id in that entry's `ptn` (creating the entry with `count: 0`; at most 50 ids; at most 20 entries) and resolves `{ found, size }`: whether the message is stored, and how many are in `ptn` afterwards. `emoji` here is `{ key, name, id, animated }`.
- Produces: checks, in order: `config.reactions` and chat on (`"Chat unavailable"`); the stored message exists in that game (`"Message unavailable"`); `mayPost` (`"Not allowed to post"`); one a second per account (`"Slow down"`); the emoji is Unicode, or a custom emoji takBot can use — known to `client.emojis`, or already on the message (`"Emoji unavailable"`).
- Produces: then `setPtnReaction`; then, in the message's line of work so two requests can't cross: when `size` is 1 after an add, takBot reacts in Discord; when `size` is 0 after a remove, it removes its reaction. Discord refusing the emoji (10014) undoes the `ptn` change and is `"Emoji unavailable"`; the message unknown (10008) is `"Message unavailable"`.
- Produces: an add when already in `ptn`, or a remove when not, is `done` and changes nothing.

- [ ] **Step 1: Write the failing tests:**
  - "the first reaction from PTN Ninja makes takBot react; the second only joins ptn".
  - "the last one leaving removes takBot's reaction; an earlier one doesn't".
  - "two at the same instant, on and off, end with Discord and ptn agreeing" — run each pair concurrently, in both orders.
  - "reacting twice is done once".
  - "a custom emoji takBot can't use: Emoji unavailable, and ptn is as it was".
  - "a message of another game: Message unavailable".
  - "a timed-out member can't react".
  - "a second reaction within a second: Slow down".
  - "with reactions off: Chat unavailable".
  - `firestore/requests.test.js`: react and un-react end to end; the document's `reactions` is right after each.
- [ ] **Step 2: Run** both suites. Expected: FAIL.
- [ ] **Step 3: Implement**, and document the request.
- [ ] **Step 4: Run** both suites. Expected: PASS.
- [ ] **Step 5: Commit** — "React to chat by request".

---

## Part B — PTN Ninja

### Task 5: Rules

**Files:**

- Modify: `firestore.rules`, `functions/test/rules.test.js`

**Interfaces:**

- Produces: request types `chatEdit` (payload keys exactly `messageId`, `text`: a string of 1 to 32, a string of 1 to 2,000), `chatDelete` (exactly `messageId`), `react` (exactly `messageId`, `emoji`, `on`: strings of 1 to 32 and 1 to 64, and a Boolean). Each needs a `gameId`, as `chat` does. Nothing else about requests or `chat` documents changes.

- [ ] **Step 1: Write the failing tests:** each type is accepted with a right payload from a Discord account; and refused with a missing key, an extra key, a wrong type, an over-long value, or no `gameId`; and refused from an account with no Discord id.
- [ ] **Step 2: Run** `cd functions && npm test`. Expected: FAIL.
- [ ] **Step 3: Change the rules.**
- [ ] **Step 4: Run** `cd functions && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** — "Let a Discord account ask to edit, delete and react".

### Task 6: The store

**Files:**

- Modify: `src/store/online/actions.js`, `src/store/online/getters.js`, `src/i18n/en-us/index.js`, `tests/e2e-online/helpers.js`
- Test: `tests/e2e-online/chat.spec.js`

**Interfaces:**

- Produces: `chatMessage(doc)` also returns `reactions`: an array of `{ key, name, id, animated, count, ptn }` (empty when absent).
- Produces: actions `EDIT_CHAT({ id, text })`, `DELETE_CHAT(id)`, `REACT({ id, emoji, on })` — each a `REQUEST` for the current game, rejecting as `SEND_CHAT` does. `REACT` for one message and emoji is one at a time: a second while the first is unanswered is dropped.
- Produces: getter `chatReactions` — a function of a message returning `[{ key, name, id, animated, total, isMine, names }]`, where `total` is `count + ptn.length`, `isMine` is the user's Discord id being in `ptn`, and `names` are the display names of `ptn` members that the chat's messages or the game's players make known, in order.
- Produces: getter `canEditChat` — a function of a message: `canChat`, and the message's `via` is `"app"`, and its `discordId` is the user's.
- Produces: `error` strings — "Message unavailable": "That message is gone."; "Not your message": "That isn't your message."; "Can't be changed here": "Messages sent in Discord can only be changed there."; "Emoji unavailable": "takBot can't use that emoji."
- Produces, in helpers: takBot's stand-in answers the three requests, changing the seeded chat documents as takBot would.

- [ ] **Step 1: Write the failing tests:** "a message's reactions reach the store, with totals and mine"; "an edit asks takBot and the message changes when it answers"; "a delete asks takBot and the message leaves"; "a refused edit says why and changes nothing"; "reacting asks once, however fast it's pressed"; "only my own PTN Ninja messages can be edited".
- [ ] **Step 2: Run** the spec. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `yarn lint` and `chat.spec.js`. Expected: PASS.
- [ ] **Step 5: Commit** — "Ask takBot to edit, delete and react".

### Task 7: Edit and delete in the Chat tab

**Files:**

- Create: `src/components/chat/ChatMessageMenu.vue`
- Modify: `src/components/drawers/DiscordChat.vue`, `src/icons.js`, `src/i18n/en-us/index.js`
- Test: `tests/e2e-online/chat.spec.js`

**Interfaces:**

- Consumes: `canEditChat`, `EDIT_CHAT`, `DELETE_CHAT`.
- Produces: `ChatMessageMenu.vue` — a `q-menu` for one message, opened by a right-click or a press held 500 ms on the message, and by a `.chat-menu-btn` button shown on hover (and always on touch screens). Items, each only when it applies: `.chat-edit` (`$t("Edit")`), `.chat-delete` (`$t("Delete")`), `.chat-react` (`$t("Add Reaction")`, used by Task 8). A message with no items has no button and opens no menu.
- Produces: editing — the input holds the message's text, a strip above it (`.chat-editing`) reads `$t("Editing")` with a Cancel button; Enter sends `EDIT_CHAT` and leaves editing when takBot answers; Escape or Cancel restores whatever draft was there before. An unchanged or empty text sends nothing and leaves editing. A refusal shows its reason and stays in editing.
- Produces: the message being edited has `.chat-message--editing`. If it is deleted or the game changes while editing, editing ends and the earlier draft returns.
- Produces: deleting asks `$t("confirm.deleteChat")` = "Delete this message? It's removed from Discord too." and then dispatches `DELETE_CHAT`; the message is dimmed (`.chat-message--leaving`) until it goes.

- [ ] **Step 1: Write the failing tests:**
  - "my PTN Ninja message offers Edit and Delete; my Discord message and other people's don't".
  - "editing fills the input, and Enter changes the message, marked edited".
  - "Escape gives back the draft I was writing".
  - "an unchanged edit sends nothing".
  - "a refused edit says why and keeps my text".
  - "deleting asks first; cancelling keeps the message".
  - "switching games while editing drops the edit and never sends it".
  - "a held press opens the menu on a touch screen and doesn't select text".
- [ ] **Step 2: Run** the spec. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `yarn lint` and `chat.spec.js` whole. Expected: PASS.
- [ ] **Step 5: Commit** — "Edit and delete your chat messages".

### Task 8: Reactions in the Chat tab

**Files:**

- Create: `src/components/chat/ChatReactions.vue`, `src/components/chat/EmojiPicker.vue`
- Modify: `src/components/drawers/DiscordChat.vue`, `src/components/chat/ChatMessageMenu.vue`, `src/i18n/en-us/index.js`
- Test: `tests/e2e-online/chat.spec.js`

**Interfaces:**

- Consumes: `chatReactions`, `REACT`, `canChat`, Part 1's emoji image drawing.
- Produces: `ChatReactions.vue` — prop `message`. A row of chips under the message (`.chat-reaction`, plus `.chat-reaction--mine`): the emoji (Unicode as text, custom as its image, falling back to `:name:`) and `total`. Pressing a chip dispatches `REACT` with `on: !isMine`; the chip shows it's working until the store changes. A hint on a chip lists `names` when there are any. Signed out or unable to chat, chips are shown and can't be pressed.
- Produces: `EmojiPicker.vue` — emits `pick(emoji)`; a grid of 24 Unicode emoji (`.emoji-option`), fixed in the component: 👍 👎 😄 🎉 😕 ❤️ 🚀 👀 😂 😮 😢 😡 🙏 👏 🔥 💯 ✅ ❌ 🤔 😅 😎 🤝 ⭐ 🏆.
- Produces: the menu's `.chat-react`, and a `.chat-reaction-add` chip at the end of a message's row when it has any reactions, open the picker; picking dispatches `REACT` with `on: true`. Both are absent when the reader can't chat, and when the message already has 20 emoji and the picked one isn't among them.

- [ ] **Step 1: Write the failing tests:**
  - "Discord's reactions show under the message with their counts".
  - "a reaction from PTN Ninja adds to the count and is marked mine".
  - "pressing a chip adds mine; pressing again removes it".
  - "the picker adds an emoji that wasn't there".
  - "a custom emoji chip shows its image and can be joined".
  - "hovering shows who reacted from PTN Ninja".
  - "signed out, reactions show and can't be pressed, and there's no add button".
  - "a refused reaction says why and the chip returns to what it was".
- [ ] **Step 2: Run** the spec. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `yarn lint` and `chat.spec.js` whole. Expected: PASS.
- [ ] **Step 5: Commit** — "Show and add reactions in chat".

### Task 9: Changelog and the whole suite

**Files:**

- Modify: `changelog/unreleased/takbot-games.json`, or create `changelog/unreleased/chat-actions.json` if the chat feature has been released by then

- [ ] **Step 1: Stop and show the owner the wording.** Proposed: "Edit or delete the chat messages you sent from PTN Ninja, and react to any message in a Discord game's chat." Commit nothing until it's approved.
- [ ] **Step 2: Run** `yarn changelog:check`, `yarn lint`, the unit tests, `cd functions && npm test`, the whole `e2e-online` folder, and takBot's two suites. Expected: all pass.
- [ ] **Step 3: Check the spec's Verification list**, the Part 2 lines, one by one.
- [ ] **Step 4: Commit** — "Add the changelog entry for chat edits and reactions".

---

## Rollout (the owner's steps)

1. In the Discord developer portal nothing changes: the reactions intent isn't a privileged one.
2. On each server, takBot's role needs **Add Reactions** and **Use External Emojis** in the game channels. Without the first, reacting from PTN Ninja is refused; showing Discord's reactions still works.
3. Push `online` (CI deploys the rules), then `mirror`, then `cd /home/gruppler/Projects/takBot-mirror && scripts/deploy.sh staging mirror`.
4. On staging, with two accounts: edit and delete a message sent from PTN Ninja; confirm a Discord-typed message offers neither; react from Discord and see it in PTN Ninja; react from both PTN Ninja accounts with the same emoji and see takBot's one reaction in Discord and a count of 2 in PTN Ninja; remove both.

## Not in this plan

- Deleting a message typed in Discord; editing one (Discord doesn't allow it).
- Replying to a specific message from PTN Ninja.
- Showing who reacted in Discord; a full emoji picker or custom emoji entry.
- Notifications for reactions (plan 6 decides).
