# Richer Discord Chat in PTN Ninja — Design

Follows plan 5 (`docs/superpowers/plans/2026-12-30-discord-chat.md`), which
mirrors a game thread's chat as plain text and lets a signed-in Discord account
post in it. Requested by the owner on 2026-12-30.

## Intent

The Chat tab should read like the thread it mirrors, and let someone who lives
in PTN Ninja do the ordinary things they'd do to their own messages in Discord.

Two parts, each shippable alone:

- **Part 1 — Reading:** formatting, mentions, custom emoji, and what a reply is
  replying to.
- **Part 2 — Acting:** editing and deleting your own messages, and reacting,
  from PTN Ninja.

## Goals

1. A message with Discord formatting looks formatted: bold, italic, underline,
   strikethrough, inline code, code blocks, block quotes, spoilers, headings,
   lists, masked links.
2. A mention of a person, role or channel shows as a named chip, not as an id
   or bare text. A custom emoji shows as its image.
3. A reply shows one line of the message it answers, and pressing it scrolls to
   that message when it's in the list.
4. From PTN Ninja, you can edit and delete the messages you sent from PTN
   Ninja, and add or remove a reaction on any message.
5. Reactions made in Discord show in PTN Ninja with their counts.

## Non-goals

- Inline images, video, stickers and link embeds. Attachments stay links (and
  their links may stop working; that's a separate problem).
- Replying to a specific message from PTN Ninja (see "What Discord won't
  allow").
- A typing indicator, unread markers and notifications (plan 6).
- Mention autocomplete and custom-emoji entry when writing in PTN Ninja.
- Backfilling formatting onto messages already mirrored as plain text.

## Anti-goals

- No raw HTML from a message ever reaches the page. Formatting is drawn from a
  parsed tree, never with `v-html`.
- Nothing typed in PTN Ninja can ping anyone. That rule from plan 5 stands for
  edits too.
- Nobody can change or delete a message that isn't theirs, whatever they send
  to the request queue.
- The chat keeps PTN Ninja's look and themes. It doesn't imitate Discord's.

## What Discord won't allow

These shape Part 2 and aren't ours to change.

- **A bot can't edit someone else's message.** takBot can edit only what was
  posted through its own webhook, which is exactly the messages sent from PTN
  Ninja. A message you typed in Discord can't be edited from PTN Ninja.
- **A bot can't react as you.** There's no permission that lets an app add a
  reaction under a user's name. A reaction made from PTN Ninja is added by
  takBot, so Discord shows it as takBot's, once per emoji however many PTN
  Ninja users chose it. PTN Ninja itself knows who they were and shows them.
- **A webhook message can't be a real reply.** So replying from PTN Ninja is
  left out rather than faked with a quoted line.
- **Deleting someone's Discord-typed message needs Manage Messages.** takBot
  doesn't have it on the main server and the owner doesn't control that
  server's roles.

## Approaches

**Rendering formatting**

1. _Store Discord's raw text and parse it in PTN Ninja_ with an existing
   Discord-markdown parser that returns a tree, drawn with a render function.
   The stored text stays what Discord has; rendering can improve later without
   re-mirroring. **Chosen.**
2. _Parse in takBot and store the tree._ One parser, but every display fix
   needs old messages rewritten, and documents grow.
3. _Adopt a Discord message component library._ They're built for mock or
   static messages, bring Discord's styling, and Vue 2 support is doubtful.

**Acting on messages**

1. _New request types that takBot carries out_, as moves and chat already
   work. **Chosen**: one queue, one place that decides who may do what.
2. _Have PTN Ninja call Discord with the user's own token._ Needs broader
   sign-in permissions, a stored token per user, and still can't react or edit
   through any scope Discord offers.

## Part 1 — Reading

### What takBot stores

A chat document keeps every field it has now, and gains:

- `content` — the message's raw text as Discord holds it (formatting marks,
  `<@id>`, `<@&id>`, `<#id>`, `<:name:id>` tokens intact), cut at 4,000
  characters as `text` is. Attachment links are appended as now.
- `mentions` — only what `content` refers to:
  `{ users: { id: name }, roles: { id: name }, channels: { id: name } }`, with
  names as the server shows them when the message is stored (a member's
  display name). Empty maps are left out.
- `replyTo` — for a reply: `{ id, discordId, name, text }`, where `text` is the
  first 120 characters of the answered message's plain text, or
  `{ id, gone: true }` when it can't be fetched.

`text` (the plain version) stays, for notifications, search, and messages no
parser understands. Edits rewrite `content`, `mentions` and `text` together.

Catch-up after a restart stores the same fields. Messages mirrored before this
ships have no `content` and show their `text` as now **(my call: no backfill)**.

### What PTN Ninja shows

- `content`, when present, is parsed into a tree and drawn by a small render
  component: one case per node type, unknown node types drawn as their plain
  text. Links keep today's rule (`http`/`https` only, new tab,
  `noopener noreferrer`); a masked link shows its label and reveals the address
  on hover.
- A spoiler is hidden until pressed. A code block scrolls sideways instead of
  wrapping. Headings are drawn as bold text, not page headings.
- A user mention is a chip with the stored name; your own is highlighted. Role
  and channel mentions are chips too. `@everyone` and `@here` are plain
  emphasised text. An id with no stored name shows as "@unknown".
- A custom emoji is its image from Discord's emoji address by id (animated
  ones as GIF), sized to the text, with `:name:` as its alt text and fallback.
  A message of only emoji draws them larger, as Discord does.
- A reply shows a one-line strip above the message: the answered author's name
  and `replyTo.text`, or "Original message was deleted". Pressing it scrolls
  to and briefly highlights that message if it's in the list.

**The parser** is a library chosen during planning, after checking it's
maintained, returns a tree (not HTML), handles Discord's rules (not
CommonMark's) and adds little to the bundle. It's loaded only with the Chat
tab. If none passes, formatting is cut to a small hand-written subset (bold,
italic, code, quotes, spoilers, links) **(my call)**.

## Part 2 — Acting

### Editing and deleting

- Only on a message whose `via` says it was sent from PTN Ninja and whose
  `discordId` is yours. Those messages get a menu (press and hold, or a button
  on hover): Edit, Delete.
- **Edit** puts the message's text in the input with a "Editing" strip and a
  Cancel; Enter sends, Escape cancels. Same 2,000-character limit.
- **Delete** asks once ("Delete this message? It's removed from Discord
  too.").
- Requests: `chatEdit` with payload `{ messageId, text }`, and `chatDelete`
  with `{ messageId }`. `gameId` is the game, as for `chat`.
- takBot checks, in this order: the chat document exists and belongs to that
  game; its `discordId` is the requester's; it was sent through the webhook;
  the member may still post there (the same `mayPost` as sending). Then it
  edits or deletes through the webhook, with mentions switched off. The mirror
  follows from Discord's own edit and delete events, as for any message.
- Refusals: `"Message unavailable"` (gone, or not that game's),
  `"Not your message"`, `"Can't be changed here"` (typed in Discord),
  plus sending's existing ones.
- Rate limit: edits and deletes share sending's limit **(my call)**.
- A message you typed in Discord shows no Edit, and no Delete
  **(my call: until takBot is given Manage Messages somewhere, offering Delete
  would only ever fail on the main server)**.

### Reactions

**Showing them.** takBot listens for reactions in game channels and keeps on
each chat document:

`reactions: [{ key, name, id, animated, count, ptn: [discordId, …] }]`

- `key` is the emoji's id for a custom one, or the character itself.
- `count` is Discord's count, less takBot's own reaction.
- `ptn` is who reacted from PTN Ninja.
- What PTN Ninja shows per emoji is `count + ptn.length`, and it's "yours"
  when your id is in `ptn`.

A reaction you made in Discord itself counts, but isn't marked as yours in PTN
Ninja **(my call: tracking every Discord reactor per message isn't worth the
writes)**.

Reactions sit under the message as small chips: emoji and number, yours
outlined. Hovering a chip with PTN Ninja reactors lists their names.

**Making them.** Pressing a chip toggles yours. An "add reaction" button opens
a small picker of common emoji; any emoji already on the message can be added
by pressing its chip. Custom emoji can be added only by pressing an existing
chip.

- Request: `react` with `{ messageId, emoji, on }`, where `emoji` is a `key`
  and `on` is true to add, false to remove.
- takBot records the requester in `ptn` (or removes them), and makes sure its
  own reaction is on the message while `ptn` isn't empty, and off when it is.
- Anyone who may post in the thread may react, on any mirrored message of that
  game.
- Refusals: `"Message unavailable"`, `"Emoji unavailable"` (a custom emoji
  takBot can't use), plus sending's.
- Limits: 20 different emoji per message as Discord allows; one reaction
  request per second per person **(my call)**.

**What people in Discord see:** takBot's reaction, once per emoji. They can't
see which PTN Ninja users chose it. This is the limit described above; the
owner decides whether that's acceptable or reactions from PTN Ninja should be
left out.

### What takBot needs

- The reactions intent, and partial messages and reactions, so reactions on
  older messages arrive. Neither is a privileged intent.
- Add Reactions and Use External Emojis in game channels (it very likely has
  the first already).
- No new permission for edits and deletes: a webhook manages its own messages.

## Rules and limits

- `chat` documents stay written only by takBot. The three new request types are
  added to the request rule with exact payload keys and sizes
  (`messageId` up to 32 characters, `text` 1 to 2,000, `emoji` up to 64, `on`
  Boolean).
- A chat document's size is bounded: `content` 4,000, `mentions` at most 50
  entries, `reactions` at most 20 emoji with `ptn` at most 50 ids each.

## Decisions

The owner's (2026-12-30): build formatting, mentions, emoji and reply context;
and editing, deleting and reacting from PTN Ninja.

Mine, marked above: no backfill; fall back to a hand-written subset if no
parser passes; edit and delete only for messages sent from PTN Ninja; edits
and deletes share sending's rate limit; Discord-side reactors aren't tracked
individually; reaction limits.

## Open questions for the owner

1. **Reactions from PTN Ninja show in Discord as takBot's.** Acceptable, or
   leave reacting out and only show Discord's reactions?
2. **Deleting a message you typed in Discord:** leave it out (as designed), or
   offer it wherever takBot has Manage Messages?
3. **Order:** Part 1 then Part 2 as two plans, after seeks and before
   notifications?

## Left to the builder

- The parser library, the render component's structure, and chip styling.
- The emoji picker's contents and layout.
- How the message menu opens on touch and with a mouse.

## Verification

- A message using every formatting mark renders each one, and a message
  containing `<script>` or an `onerror` attribute shows as text.
- A mention of a member shows their name; one of the reader shows highlighted;
  a custom emoji shows its image and falls back to `:name:` when it fails.
- A reply shows its strip; the strip of a deleted original says so.
- Editing a PTN Ninja message changes it in Discord and in both apps, marked
  edited; a typed `@everyone` in an edit pings nobody.
- A request to edit or delete someone else's message, or a Discord-typed one,
  is refused with the right reason and changes nothing.
- Two PTN Ninja users react with the same emoji: Discord shows takBot's one
  reaction, PTN Ninja shows 2; when both remove it, it's gone from both.
- A reaction made in Discord appears in PTN Ninja within a few seconds, and
  survives a takBot restart.
