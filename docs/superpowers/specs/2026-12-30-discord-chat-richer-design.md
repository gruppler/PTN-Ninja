# Richer Discord Chat in PTN Ninja — Design

Follows plan 5 (`docs/superpowers/plans/2026-12-30-discord-chat.md`), which
mirrors a game thread's chat as plain text and lets a signed-in Discord account
post in it. Requested by the owner on 2026-12-30. Inline images and the viewer
were added at the owner's request on 2026-12-31.

## Intent

The Chat tab should read like the thread it mirrors, and let someone who lives
in PTN Ninja do the ordinary things they'd do to their own messages in Discord.

Two parts, each shippable alone:

- **Part 1 — Reading:** formatting, mentions, custom emoji, what a reply is
  replying to, and images.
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
6. An image attached to a message shows in the chat, still shows after
   Discord's own link to it has expired, and opens in a viewer that zooms, pans
   and steps through the thread's images.

## Non-goals

- Video, stickers, link embeds and other files. Attachments that aren't images
  stay links, and those links stop working after about a day.
- Sending images from PTN Ninja.
- Copying the images of messages mirrored before this ships. They keep their
  links, which may be dead.
- Smaller copies for the chat. A thumbnail is the full image drawn small.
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

**Keeping images**

1. _takBot copies each image into our Firebase Storage_ as it mirrors the
   message, and the message holds that address. **Chosen** (the owner's).
2. _Keep Discord's link._ It carries a signature that expires after about a
   day, so every image would break.
3. _Ask Discord for a fresh link when someone looks._ Needs a function that
   calls Discord for every reader, and shows nothing once the thread is gone.

**The image viewer**

1. _Port Northern Approach's_ `src/dialogs/ImageViewer.vue`. **Chosen** (the
   owner's). It has no dependencies beyond Quasar.
2. _Add a gallery library._ More to load, and a second look to theme.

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
  `{ id, gone: true }` when it can't be fetched. When the answered message has
  images, their addresses are left out of `text`; if that leaves nothing, it's
  the first image's file name **(my call)**.
- `images` — the message's images, in order; left out when there are none:
  `[{ id, name, contentType, width, height, spoiler, link, url }]`
  - `id` is Discord's attachment id; `name` is the file name, cut at 200
    characters; `width` and `height` are in pixels, as Discord gives them.
  - `spoiler` is true when the sender hid the image behind a spoiler.
  - `link` is Discord's own address, which expires.
  - `url` is our copy's address, or null until there is one. An image with a
    null `url` is shown as a link.

An image's address is in `images`, so it isn't also appended to `content`. It
stays in `text`, whose meaning doesn't change.

`text` (the plain version) stays, for notifications, search, and messages no
parser understands. Edits rewrite `content`, `mentions` and `text` together.

Catch-up after a restart stores the same fields, and copies the images of what
it stores. Messages mirrored before this ships have no `content` and show their
`text` as now **(my call: no backfill)**.

### Copying images

**Which.** An attachment is an image when its content type is PNG, JPEG, GIF,
WebP or AVIF: the ones every browser draws. SVG is left out because it can
carry scripts, and HEIC because most browsers can't show it **(my call)**. It
must also have a width and height, be at most 8 MB, and be among the message's
first 10 images. Anything else stays a link in `content`, as now.

**Where.** `<prefix>chat/<gameId>/<messageId>/<attachmentId>` in the project's
bucket, where `<prefix>` is the mirror's `collectionPrefix` (`staging_` or
nothing). A message's images share a folder, and so do a game's. The address
stored in `url` is Firebase's plain download address for that path, with no
token in it.

**When.** The message is written first, with every `url` null, so copying never
holds up the message. Then takBot copies its images, one at a time across the
whole bot, straight from Discord to the bucket without holding a whole image in
memory, and fills in each `url` as it lands. Until then the reader sees a link,
usually for a second or two.

**Edits and deletions.**

- An edit that removes an attachment deletes our copy of it. The images that
  stay keep theirs.
- Attachments are compared by id, never by address, because Discord can sign
  the same attachment's address anew.
- Deleting a message in Discord deletes its copies, and removing a cancelled
  game removes those of its whole chat.
- If the message or attachment goes while its image is being copied, takBot
  finds it has nowhere to put the address and deletes the copy.

**When it goes wrong.**

- A failed copy is tried three times in all, after 5 seconds and then a minute.
  Discord refusing the address, or the image turning out larger than 8 MB,
  isn't retried. The image then stays a link.
- A failure is logged with the message's id, the image's id and a short reason.
  Discord's address is never logged, as it holds a signature.
- A restart between a message being written and its images being copied leaves
  them as links. Nothing goes back for them **(my call)**.
- A failed deletion is retried until takBot stops. One lost to a restart, or a
  message deleted while takBot is down, leaves its copies behind, as such a
  message itself is left behind today.

Copying is on only when `mirror.json` names a `storageBucket`. Without one,
attachments stay links in `content`, so takBot can ship before the bucket is
ready.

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
- An image is a thumbnail under the message's text, or on its own when there is
  no text: at most 320 by 240 pixels, never enlarged, in its own proportions.
  Its space is reserved from the stored width and height, so nothing moves as
  images arrive. It loads only as it comes near the visible part of the list,
  and its alt text is the file name.
- An image with no `url`, or whose `url` fails to load, is a link named after
  the file.
- A spoiler image is covered until pressed, like spoiler text. The next press
  opens it **(my call)**.

The site is served with `Cross-Origin-Embedder-Policy: require-corp`, for the
engines. A picture from another site is blocked under it unless it's asked for
with `crossorigin="anonymous"`, as avatars already are. Our images need it, and
so do custom emoji.

### The image viewer

Pressing a thumbnail opens the viewer on that image, over the whole window.

Ported from Northern Approach:

- the image fitted to the window, or at its own size if it's smaller;
- zoom from 1× to 8×: wheel, pinch, the buttons, `+` and `-`; `0` or the
  percentage resets; double-click zooms to the spot and back;
- drag to pan when zoomed in;
- previous and next, by button, arrow key or a sideways swipe, wrapping at the
  ends, with "3 / 12" in the bar;
- the file name, full screen on or off (remembered), open in a new tab, close.

The gallery is every image of ours in the messages the chat has loaded (the
latest 200), oldest first. It leaves out images that failed to load and spoilers
not yet uncovered. It follows the chat while open: a new image joins the end,
and the one on screen stays put. If that one is deleted, the nearest takes its
place, and the viewer closes when none are left.

Different here:

- **The viewer hears keys before the game does.** PTN Ninja's hotkeys take the
  arrow keys, Escape and others ahead of everything on the page, so a straight
  port would step through the game's moves behind the viewer. While it's open,
  no key reaches the board.
- **It's part of the Chat tab, not a page address.** Northern Approach opens it
  through a route with the image list in the address. The Chat tab lives at the
  game's own address, which its dialogs' addresses replace.

Left out:

- _The Back button closing it_, which came with the route.
- _A smaller picture first, then the original._ There's only one copy of each
  image here.
- _`imageGallery.js` finding images by searching the page._ The list comes from
  the messages.
- _Opening a single image with no list._ A list of one does the same.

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
see which PTN Ninja users chose it. This is the limit described above, and the owner has accepted it.

### What takBot needs

- The reactions intent, and partial messages and reactions, so reactions on
  older messages arrive. Neither is a privileged intent.
- Add Reactions and Use External Emojis in game channels (it very likely has
  the first already).
- No new permission for edits and deletes: a webhook manages its own messages.

## Rules and limits

- `storage.rules`, new to the project: anyone may get a file under
  `chat/` or `staging_chat/`, as anyone may read the chat; nobody may list
  files; no client may write or delete. takBot's service account isn't held to
  these rules. Everything else in the bucket is closed to clients.
- `chat` documents stay written only by takBot. The three new request types are
  added to the request rule with exact payload keys and sizes
  (`messageId` up to 32 characters, `text` 1 to 2,000, `emoji` up to 64, `on`
  Boolean).
- A chat document's size is bounded: `content` 4,000, `mentions` at most 50
  entries, `images` at most 10, `reactions` at most 20 emoji with `ptn` at most
  50 ids each.
- An image is at most 8 MB, checked against the size Discord gives and again as
  it's copied.

## What images cost

- **Money.** The buckets are `ptn-ninja.firebasestorage.app` (production) and
  `ptn-ninja-staging` (staging). If they're in `us-central1`, `us-east1` or
  `us-west1`, 5 GB stored and 100 GB downloaded a month are at no charge;
  beyond that it's roughly $0.03 per GB stored a month and $0.12 per GB
  downloaded. A hundred 2 MB images a month is 2.4 GB a year. Downloads matter
  more: one reader scrolling past fifty such images fetches 100 MB.
- **What keeps downloads down.** Images off screen aren't fetched, and a browser
  keeps each one for a year. Only the reader's own browser may keep it, so a
  deleted image isn't served from a shared cache.
- **If it's not enough,** the next step is a smaller copy for the chat, with the
  original only in the viewer.
- **takBot's host** has little memory, so images are streamed one at a time and
  the Storage library is loaded only when it's first needed: by the first image,
  or at startup to clear a cancelled game's folder.

## Rollout

The owner's steps; the plan has them in full.

1. Check that both buckets, `ptn-ninja-staging` (staging) and
   `ptn-ninja.firebasestorage.app` (production), are linked to Firebase. They
   are, as of 2026-12-31.
2. Look at what each holds and at its present rules, which ours replace.
3. Let the `takbot-mirror` service account create, delete and list files in both.
4. Push `online`, whose deploy publishes the storage rules.
5. Check that an image's answer has `access-control-allow-origin`, and if not set
   a GET-only CORS configuration on both buckets. Without it every image falls
   back to a link.
6. Add `storageBucket` to the host's `mirror.json`, then deploy takBot.

## Decisions

The owner's (2026-12-30): build formatting, mentions, emoji and reply context;
and editing, deleting and reacting from PTN Ninja. Reactions
made from PTN Ninja showing in Discord as takBot's are fine. Deleting a message
typed in Discord is left out.

The owner's (2026-12-31): images show in the chat, takBot keeps a copy of each
in our own storage, and pressing one opens a viewer ported from Northern
Approach.

Mine, marked above: no backfill; fall back to a hand-written subset if no
parser passes; edit and delete only for messages sent from PTN Ninja; edits
and deletes share sending's rate limit; Discord-side reactors aren't tracked
individually; reaction limits. For images: which types count; 8 MB and 10 per
message; no second attempt after a restart; spoiler images stay covered;
a reply to a bare image names the file.

## Open question for the owner

**Order:** Part 1 then Part 2 as two plans, after seeks and before
notifications?

## Left to the builder

- The parser library, the render component's structure, and chip styling.
- How thumbnails sit side by side when a message has several.
- The emoji picker's contents and layout.
- How the message menu opens on touch and with a mouse.

## Verification

- A message using every formatting mark renders each one, and a message
  containing `<script>` or an `onerror` attribute shows as text.
- A mention of a member shows their name; one of the reader shows highlighted;
  a custom emoji shows its image and falls back to `:name:` when it fails.
- A reply shows its strip; the strip of a deleted original says so.
- An image posted in Discord shows in PTN Ninja, and still shows two days later.
  The list doesn't move as it loads.
- Deleting that message in Discord removes the file from the bucket; so does
  editing one image out of a message, for that image only.
- With copying made to fail, the message still arrives, with a link, and the log
  holds no Discord address.
- The viewer zooms, pans, steps through the thread's images and closes on
  Escape, and the game's position hasn't changed.
- Editing a PTN Ninja message changes it in Discord and in both apps, marked
  edited; a typed `@everyone` in an edit pings nobody.
- A request to edit or delete someone else's message, or a Discord-typed one,
  is refused with the right reason and changes nothing.
- Two PTN Ninja users react with the same emoji: Discord shows takBot's one
  reaction, PTN Ninja shows 2; when both remove it, it's gone from both.
- A reaction made in Discord appears in PTN Ninja within a few seconds, and
  survives a takBot restart.
